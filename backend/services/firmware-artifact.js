const path = require("node:path");

const artifactDirectory = path.join(__dirname, "..", "firmware", "releases");
const storageKeyPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.bin$/;
const semver = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-(?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*))*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

function getArtifactPath(storageKey) {
    if (typeof storageKey !== "string" || storageKey.length !== 40 || !storageKeyPattern.test(storageKey)) {
        return null;
    }
    return path.join(artifactDirectory, storageKey);
}

function isFirmwareVersion(version) {
    return typeof version === "string" && version.length <= 128 &&
        version.trim() === version && semver.test(version);
}

function isFirmwareVersionId(id) {
    return Number.isInteger(id) && id >= 1 && id <= 0x7fffffff;
}

module.exports = { artifactDirectory, getArtifactPath, isFirmwareVersion, isFirmwareVersionId };
