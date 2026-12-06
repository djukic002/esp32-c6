const { createHash } = require("node:crypto");

// ESP-IDF application image format (little endian).
const IMAGE_HEADER_SIZE = 24;
const SEGMENT_HEADER_SIZE = 8;
const APP_DESCRIPTOR_SIZE = 256;
const ESP32_C6_CHIP_ID = 0x000d;
const APP_DESCRIPTOR_MAGIC = 0xabcd5432;

function validateFirmwareImage(image) {
    if (image.length < IMAGE_HEADER_SIZE || image[0] !== 0xe9) {
        return "Expected a standalone ESP application image";
    }
    if (image.readUInt16LE(12) !== ESP32_C6_CHIP_ID) {
        return "Firmware image does not target ESP32-C6";
    }

    const segmentCount = image[1];
    const hasDigest = image[23];
    if (segmentCount < 1 || segmentCount > 16 || hasDigest > 1) {
        return "Invalid ESP image header";
    }

    let offset = IMAGE_HEADER_SIZE;
    let checksum = 0xef;
    for (let segment = 0; segment < segmentCount; segment++) {
        if (offset + SEGMENT_HEADER_SIZE > image.length) {
            return "Truncated ESP segment header";
        }
        const length = image.readUInt32LE(offset + 4);
        offset += SEGMENT_HEADER_SIZE;
        const end = offset + length;
        if (end > image.length || length % 4 !== 0) {
            return "Invalid ESP segment length";
        }
        if (segment === 0 && (
            length < APP_DESCRIPTOR_SIZE || image.readUInt32LE(offset) !== APP_DESCRIPTOR_MAGIC
        )) {
            return "ESP application descriptor is missing. Export the sketch application binary";
        }
        for (; offset < end; offset++) {
            checksum ^= image[offset];
        }
    }

    // The checksum is the last byte of the next 16-byte boundary.
    const checksumOffset = Math.ceil((offset + 1) / 16) * 16 - 1;
    const imageEnd = checksumOffset + 1;
    if (image.length !== imageEnd + (hasDigest ? 32 : 0)) {
        return "Unexpected ESP image length. Merged, padded, and signed images are unsupported";
    }
    if (image[checksumOffset] !== checksum) {
        return "ESP image checksum does not match";
    }
    if (hasDigest) {
        const digest = createHash("sha256").update(image.subarray(0, imageEnd)).digest();
        if (!digest.equals(image.subarray(imageEnd))) {
            return "ESP image digest does not match";
        }
    }
    return null;
}

module.exports = { validateFirmwareImage };
