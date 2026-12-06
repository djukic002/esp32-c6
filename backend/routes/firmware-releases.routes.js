const express = require("express");
const multer = require("multer");
const path = require("node:path");
const fs = require("node:fs/promises");
const { createHash, randomUUID } = require("node:crypto");
const { createFirmwareVersion, listFirmwareVersions, getFirmwareVersion } = require("../services/firmware.service");
const { validateFirmwareImage } = require("../services/firmware-image");

const router = express.Router();
const artifactDirectory = path.join(__dirname, "..", "firmware", "releases");
const maxFirmwareBytes = Number(process.env.FIRMWARE_MAX_BYTES ?? 0x1e0000);
const maxReleaseNotesBytes = 4096;
if (!Number.isInteger(maxFirmwareBytes) || maxFirmwareBytes < 1 || maxFirmwareBytes > 0x7fffffff) {
    throw new Error("FIRMWARE_MAX_BYTES must be a positive PostgreSQL integer");
}

// SemVer 2.0.0, including prerelease and build metadata.
const semver = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-(?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*))*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const storageKeyPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.bin$/;
const parseUpload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: maxFirmwareBytes + 1,
        files: 1,
        fields: 2,
        parts: 4,
        fieldSize: maxReleaseNotesBytes + 1,
        fieldNameSize: 32
    }
}).single("firmware");

function readUpload(req, res, next) {
    if (!req.is("multipart/form-data")) {
        return res.status(415).json({ error: "Use multipart/form-data" });
    }
    parseUpload(req, res, error => {
        if (!error) {
            return next();
        }
        if (error.code === "LIMIT_FILE_SIZE") {
            return res.status(413).json({ error: `Firmware exceeds ${maxFirmwareBytes} bytes` });
        }
        return res.status(400).json({ error: "Invalid multipart upload. Send firmware, version, and optional releaseNotes" });
    });
}

async function removeArtifact(filePath, storageKey) {
    try {
        await fs.rm(filePath, { force: true });
    } catch (error) {
        console.error("Could not remove unpublished firmware artifact:", storageKey, error.code);
    }
}

router.post("/", readUpload, async (req, res) => {
    const { version, releaseNotes } = req.body;
    if (Object.keys(req.body).some(key => key !== "version" && key !== "releaseNotes") ||
        typeof version !== "string" || version.length > 128 || version.trim() !== version || !semver.test(version) ||
        (releaseNotes !== undefined && (typeof releaseNotes !== "string" || releaseNotes.includes("\0") ||
            Buffer.byteLength(releaseNotes) > maxReleaseNotesBytes))) {
        return res.status(400).json({ error: "Provide one valid SemVer version (up to 128 characters) and optional releaseNotes text" });
    }
    if (!req.file?.size || path.extname(req.file.originalname).toLowerCase() !== ".bin") {
        return res.status(400).json({ error: "A non-empty firmware .bin file is required" });
    }
    const image = req.file.buffer;
    if (image.length > maxFirmwareBytes) {
        return res.status(413).json({ error: `Firmware exceeds ${maxFirmwareBytes} bytes` });
    }
    const validationError = validateFirmwareImage(image);
    if (validationError) {
        return res.status(422).json({ error: validationError });
    }

    const storageKey = `${randomUUID()}.bin`;
    const filePath = path.join(artifactDirectory, storageKey);
    const sha256 = createHash("sha256").update(image).digest("hex");
    let artifactCreated = false;
    try {
        await fs.mkdir(artifactDirectory, { recursive: true, mode: 0o700 });
        const file = await fs.open(filePath, "wx", 0o600);
        artifactCreated = true;
        try {
            await file.writeFile(image);
            await file.sync();
        } finally {
            await file.close();
        }
    } catch (error) {
        if (artifactCreated) {
            await removeArtifact(filePath, storageKey);
        }
        console.error("Could not store firmware artifact:", error.code);
        return res.status(500).json({ error: "Could not store firmware artifact" });
    }

    let release;
    try {
        release = await createFirmwareVersion({
            version,
            storageKey,
            sizeBytes: image.length,
            sha256,
            description: releaseNotes
        });
    } catch (error) {
        // A lost connection can hide a committed INSERT. Keep the binary for reconciliation.
        const connectionRefused = ["ECONNREFUSED", "ENOTFOUND"].includes(error.code);
        const insertRejected = error.severity === "ERROR" && error.code &&
            !error.code.startsWith("08") && error.code !== "40003";
        if (connectionRefused || insertRejected) {
            await removeArtifact(filePath, storageKey);
        } else {
            console.error("Firmware publication needs reconciliation:", storageKey);
        }
        if (error.code === "23505" && error.constraint === "firmware_versions_version_key") {
            return res.status(409).json({ error: "Firmware version already exists" });
        }
        console.error("Could not publish firmware release:", error.code);
        return res.status(500).json({ error: "Could not publish firmware release" });
    }
    return res.location(`${req.baseUrl}/${release.id}`).status(201).json(release);
});

router.get("/", async (req, res) => {
    try {
        return res.json(await listFirmwareVersions());
    } catch (error) {
        console.error("Could not list firmware releases:", error.code);
        return res.status(500).json({ error: "Could not list firmware releases" });
    }
});

router.param("id", async (req, res, next, value) => {
    const id = Number(value);
    if (!Number.isInteger(id) || id < 1 || id > 0x7fffffff || String(id) !== value) {
        return res.status(400).json({ error: "Invalid firmware release ID" });
    }
    try {
        req.firmwareRelease = await getFirmwareVersion(id);
    } catch (error) {
        console.error("Could not read firmware release:", error.code);
        return res.status(500).json({ error: "Could not read firmware release" });
    }
    if (!req.firmwareRelease) {
        return res.status(404).json({ error: "Firmware release not found" });
    }
    return next();
});

router.get("/:id", (req, res) => res.json(req.firmwareRelease));

router.get("/:id/download", async (req, res, next) => {
    const { id, storage_key: storageKey, size_bytes: sizeBytes } = req.firmwareRelease;
    if (storageKey.length !== 40 || !storageKeyPattern.test(storageKey)) {
        console.error("Invalid firmware storage key for release:", id);
        return res.status(500).json({ error: "Firmware artifact is unavailable" });
    }
    const filePath = path.join(artifactDirectory, storageKey);
    try {
        const file = await fs.lstat(filePath);
        if (!file.isFile() || file.size !== sizeBytes) {
            console.error("Firmware artifact does not match metadata for release:", id);
            return res.status(500).json({ error: "Firmware artifact is unavailable" });
        }
    } catch (error) {
        console.error("Could not locate firmware artifact for release:", id, error.code);
        return res.status(error.code === "ENOENT" ? 404 : 500).json({ error: "Firmware artifact is unavailable" });
    }
    return res.download(filePath, `firmware-${id}.bin`, error => {
        if (error) {
            if (res.headersSent) {
                return next(error);
            }
            console.error("Firmware download failed for release:", id, error.code);
            return res.status(error.code === "ENOENT" ? 404 : 500).json({ error: "Firmware artifact is unavailable" });
        }
    });
});

module.exports = router;
