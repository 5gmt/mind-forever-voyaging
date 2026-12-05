import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { lstat, open, readFile, rm, writeFile } from "node:fs/promises";
import { basename } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { crc32 as zlibCrc32, createInflateRaw, deflateRawSync } from "node:zlib";
import { hasControlChar } from "./identity.mjs";

export const maxSafeArtifactFileNameBytes = 128;
export const safeArtifactFileNamePattern = /^[a-z0-9][a-z0-9._-]{0,127}$/;
export const defaultMaxOuterZipOverheadBytes = 1024 * 1024;
export const defaultMaxZipEntries = 10_000;

const lfhSignature = 0x04034b50;
const cdfhSignature = 0x02014b50;
const eocdSignature = 0x06054b50;
const zip64LocatorSignature = 0x07064b50;
const zip64EocdSignature = 0x06064b50;

export function assertSafeZipEntryPath(entryPath, label = "ZIP entry path") {
  if (
    typeof entryPath !== "string" ||
    !entryPath ||
    hasControlChar(entryPath) ||
    entryPath.includes("\\") ||
    entryPath.includes(":") ||
    entryPath.startsWith("/")
  ) {
    throw new Error(`Unsafe ${label}: ${String(entryPath)}`);
  }
  const segments = entryPath.split("/");
  if (segments.some(segment => !segment || segment === "." || segment === "..")) {
    throw new Error(`Unsafe ${label} segments: ${entryPath}`);
  }
  return entryPath;
}

export function assertSafeArtifactFileName(fileName, label = "artifact file name") {
  if (
    typeof fileName !== "string" ||
    hasControlChar(fileName) ||
    basename(fileName) !== fileName ||
    Buffer.byteLength(fileName, "utf8") > maxSafeArtifactFileNameBytes ||
    !safeArtifactFileNamePattern.test(fileName)
  ) {
    throw new Error(`Unsafe ${label}: ${String(fileName)}`);
  }
  return fileName;
}

export function justifyOuterZipOverhead(
  fileName,
  rawBytes,
  { compressionLevel = 0, maxOverheadBytes = defaultMaxOuterZipOverheadBytes } = {},
) {
  assertSafeArtifactFileName(fileName, "outer ZIP entry name");
  if (!Number.isSafeInteger(rawBytes) || rawBytes < 0) {
    throw new Error(`Invalid rawBytes for outer ZIP overhead check: ${String(rawBytes)}`);
  }
  if (!Number.isSafeInteger(maxOverheadBytes) || maxOverheadBytes <= 0) {
    throw new Error(`Invalid maxOverheadBytes: ${String(maxOverheadBytes)}`);
  }
  if (compressionLevel !== 0) {
    return {
      justified: false,
      fileName,
      rawBytes,
      compressionLevel,
      upperBoundBytes: null,
      maxOverheadBytes,
      marginBytes: null,
      reason: `Unsupported outer ZIP compressionLevel=${String(compressionLevel)}; single-file STORE (compressionLevel=0) is required`,
    };
  }
  const nameLen = Buffer.byteLength(fileName, "utf8");
  const localHeaderBound = 30 + nameLen + 128; // Fixed LFH + name + generous extra field allowance
  const dataDescriptorBound = 24; // Optional ZIP64 data descriptor
  const centralHeaderBound = 46 + nameLen + 128; // Fixed CDFH + name + extra field allowance
  const eocdAndZip64Bound = 56 + 20 + 22; // ZIP64 EOCD + ZIP64 locator + EOCD
  const archiverSafetyMargin = 1024;
  const upperBoundBytes =
    localHeaderBound +
    dataDescriptorBound +
    centralHeaderBound +
    eocdAndZip64Bound +
    archiverSafetyMargin;
  const justified = upperBoundBytes <= maxOverheadBytes;
  return {
    justified,
    fileName,
    rawBytes,
    compressionLevel,
    upperBoundBytes,
    maxOverheadBytes,
    marginBytes: maxOverheadBytes - upperBoundBytes,
    reason: justified
      ? null
      : `Single-file STORE ZIP overhead upper bound (${upperBoundBytes} B) exceeds allowed ${maxOverheadBytes} B`,
  };
}

async function statRegularFile(filePath, label = "file") {
  const info = await lstat(filePath);
  if (!info.isFile()) {
    throw new Error(`${label} is not a regular file (symlinks disallowed): ${filePath}`);
  }
  return info;
}

async function digestRegularFile(filePath) {
  await statRegularFile(filePath, "ZIP file");
  const hash = createHash("sha256");
  let size = 0;
  for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk);
    size += chunk.length;
  }
  return { size, sha256: hash.digest("hex") };
}

function readUInt64Safe(buf, offset, label) {
  const big = buf.readBigUInt64LE(offset);
  if (big > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error(`${label} exceeds MAX_SAFE_INTEGER`);
  }
  return Number(big);
}

function parseZip64ExtraField(extraBuf, {
  needUncompressed = false,
  needCompressed = false,
  needOffset = false,
  needDisk = false,
} = {}) {
  let cursor = 0;
  while (cursor + 4 <= extraBuf.length) {
    const headerId = extraBuf.readUInt16LE(cursor);
    const dataSize = extraBuf.readUInt16LE(cursor + 2);
    cursor += 4;
    if (cursor + dataSize > extraBuf.length) {
      throw new Error("Truncated ZIP extra field");
    }
    if (headerId === 0x0001) {
      let inner = 0;
      const result = {};
      if (needUncompressed) {
        if (inner + 8 > dataSize) throw new Error("Missing ZIP64 uncompressedSize in extra field");
        result.uncompressedSize = readUInt64Safe(extraBuf, cursor + inner, "ZIP64 uncompressedSize");
        inner += 8;
      }
      if (needCompressed) {
        if (inner + 8 > dataSize) throw new Error("Missing ZIP64 compressedSize in extra field");
        result.compressedSize = readUInt64Safe(extraBuf, cursor + inner, "ZIP64 compressedSize");
        inner += 8;
      }
      if (needOffset) {
        if (inner + 8 > dataSize) throw new Error("Missing ZIP64 localHeaderOffset in extra field");
        result.localHeaderOffset = readUInt64Safe(extraBuf, cursor + inner, "ZIP64 localHeaderOffset");
        inner += 8;
      }
      if (needDisk) {
        if (inner + 4 > dataSize) throw new Error("Missing ZIP64 diskStart in extra field");
        result.diskStart = extraBuf.readUInt32LE(cursor + inner);
      }
      return result;
    }
    cursor += dataSize;
  }
  return null;
}

async function readZipRange(handle, offset, length, label = "ZIP structure") {
  if (length === 0) return Buffer.alloc(0);
  const buf = Buffer.alloc(length);
  const { bytesRead } = await handle.read(buf, 0, length, offset);
  if (bytesRead !== length) {
    throw new Error(`Truncated ${label}: expected ${length} bytes at ${offset}, got ${bytesRead}`);
  }
  return buf;
}

async function parseZipDirectory(handle, fileSize) {
  if (fileSize < 22) {
    throw new Error("ZIP smaller than minimum 22-byte EOCD");
  }
  const tailSize = Math.min(fileSize, 65_557);
  const tailOffset = fileSize - tailSize;
  const tail = await readZipRange(handle, tailOffset, tailSize, "ZIP EOCD tail");

  let eocdIndex = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === eocdSignature) {
      const commentLen = tail.readUInt16LE(i + 20);
      if (i + 22 + commentLen === tail.length) {
        eocdIndex = i;
        break;
      }
    }
  }
  if (eocdIndex < 0) {
    throw new Error("Missing or malformed ZIP EOCD record");
  }

  const eocdAbsoluteOffset = tailOffset + eocdIndex;
  const diskNumber = tail.readUInt16LE(eocdIndex + 4);
  const startDisk = tail.readUInt16LE(eocdIndex + 6);
  const diskEntries = tail.readUInt16LE(eocdIndex + 8);
  const totalEntries = tail.readUInt16LE(eocdIndex + 10);
  const rawCdSize = tail.readUInt32LE(eocdIndex + 12);
  const rawCdOffset = tail.readUInt32LE(eocdIndex + 16);

  const needsZip64 =
    diskNumber === 0xffff ||
    startDisk === 0xffff ||
    diskEntries === 0xffff ||
    totalEntries === 0xffff ||
    rawCdSize === 0xffffffff ||
    rawCdOffset === 0xffffffff;

  let entryCount = totalEntries;
  let cdSize = rawCdSize;
  let cdOffset = rawCdOffset;
  let cdEndLimit = eocdAbsoluteOffset;
  let isZip64 = false;

  if (needsZip64) {
    if (eocdAbsoluteOffset < 20) {
      throw new Error("Missing ZIP64 EOCD locator");
    }
    const locBuf = await readZipRange(handle, eocdAbsoluteOffset - 20, 20, "ZIP64 EOCD locator");
    if (locBuf.readUInt32LE(0) !== zip64LocatorSignature) {
      throw new Error("Invalid ZIP64 EOCD locator signature");
    }
    const locDisk = locBuf.readUInt32LE(4);
    const zip64EocdOffset = readUInt64Safe(locBuf, 8, "ZIP64 EOCD offset");
    const totalDisks = locBuf.readUInt32LE(16);
    if (locDisk !== 0 || totalDisks !== 1) {
      throw new Error("Multi-disk ZIP64 archives are not supported");
    }
    if (zip64EocdOffset + 56 > eocdAbsoluteOffset - 20) {
      throw new Error("ZIP64 EOCD offset overlaps locator/EOCD");
    }
    const z64 = await readZipRange(handle, zip64EocdOffset, 56, "ZIP64 EOCD record");
    if (z64.readUInt32LE(0) !== zip64EocdSignature) {
      throw new Error("Invalid ZIP64 EOCD record signature");
    }
    const z64Disk = z64.readUInt32LE(16);
    const z64StartDisk = z64.readUInt32LE(20);
    const z64DiskEntries = readUInt64Safe(z64, 24, "ZIP64 disk entries");
    const z64TotalEntries = readUInt64Safe(z64, 32, "ZIP64 total entries");
    if (z64Disk !== 0 || z64StartDisk !== 0 || z64DiskEntries !== z64TotalEntries) {
      throw new Error("Multi-disk ZIP64 archives are not supported");
    }
    entryCount = z64TotalEntries;
    cdSize = readUInt64Safe(z64, 40, "ZIP64 central directory size");
    cdOffset = readUInt64Safe(z64, 48, "ZIP64 central directory offset");
    cdEndLimit = zip64EocdOffset;
    isZip64 = true;
  } else {
    if (diskNumber !== 0 || startDisk !== 0 || diskEntries !== totalEntries) {
      throw new Error("Multi-disk ZIP archives are not supported");
    }
  }

  if (cdOffset + cdSize > cdEndLimit) {
    throw new Error("ZIP central directory bounds exceed EOCD offset");
  }

  return { entryCount, cdSize, cdOffset, eocdAbsoluteOffset, cdEndLimit, isZip64 };
}

// Screening check for ZIP End of Central Directory (EOCD) and Central Directory bounds.
// Explicitly NOT a substitute for full ZIP entry CRC-32 verification.
export async function screenZipEocd(filePath) {
  const info = await statRegularFile(filePath, "ZIP file");
  if (info.size < 22) {
    return {
      screeningOnly: true,
      fullCrcVerified: false,
      validEocd: false,
      entryCount: null,
      note: "File smaller than minimum 22-byte ZIP EOCD",
    };
  }
  const handle = await open(filePath, "r");
  try {
    const parsed = await parseZipDirectory(handle, info.size);
    return {
      screeningOnly: true,
      fullCrcVerified: false,
      validEocd: true,
      entryCount: parsed.entryCount,
      note: null,
    };
  } catch (error) {
    return {
      screeningOnly: true,
      fullCrcVerified: false,
      validEocd: false,
      entryCount: null,
      note: error.message,
    };
  } finally {
    await handle.close();
  }
}

function parseCentralDirectoryEntries(cdBuf, entryCount, cdOffset, maxEntries) {
  if (entryCount > maxEntries) {
    throw new Error(`ZIP entry count (${entryCount}) exceeds limit (${maxEntries})`);
  }
  const entries = [];
  const seenNames = new Set();
  let cursor = 0;

  for (let i = 0; i < entryCount; i++) {
    if (cursor + 46 > cdBuf.length) {
      throw new Error(`Truncated central directory entry #${i}`);
    }
    if (cdBuf.readUInt32LE(cursor) !== cdfhSignature) {
      throw new Error(`Invalid central directory header signature at entry #${i}`);
    }
    const flags = cdBuf.readUInt16LE(cursor + 8);
    const method = cdBuf.readUInt16LE(cursor + 10);
    const crc32 = cdBuf.readUInt32LE(cursor + 16);
    let compressedSize = cdBuf.readUInt32LE(cursor + 20);
    let uncompressedSize = cdBuf.readUInt32LE(cursor + 24);
    const fileNameLen = cdBuf.readUInt16LE(cursor + 28);
    const extraLen = cdBuf.readUInt16LE(cursor + 30);
    const commentLen = cdBuf.readUInt16LE(cursor + 32);
    let diskStart = cdBuf.readUInt16LE(cursor + 34);
    let localHeaderOffset = cdBuf.readUInt32LE(cursor + 42);

    const recordEnd = cursor + 46 + fileNameLen + extraLen + commentLen;
    if (recordEnd > cdBuf.length) {
      throw new Error(`Central directory entry #${i} exceeds central directory size`);
    }
    if (flags & 0x01) {
      throw new Error(`Encrypted ZIP entries are unsupported (entry #${i})`);
    }
    if (method !== 0 && method !== 8) {
      throw new Error(`Unsupported ZIP compression method ${method} at entry #${i}`);
    }

    const name = assertSafeZipEntryPath(
      cdBuf.subarray(cursor + 46, cursor + 46 + fileNameLen).toString("utf8"),
      `ZIP entry #${i} name`,
    );
    if (seenNames.has(name)) {
      throw new Error(`Duplicate ZIP entry name: ${name}`);
    }
    seenNames.add(name);

    const extraBuf = cdBuf.subarray(cursor + 46 + fileNameLen, cursor + 46 + fileNameLen + extraLen);
    if (
      uncompressedSize === 0xffffffff ||
      compressedSize === 0xffffffff ||
      localHeaderOffset === 0xffffffff ||
      diskStart === 0xffff
    ) {
      const z64 = parseZip64ExtraField(extraBuf, {
        needUncompressed: uncompressedSize === 0xffffffff,
        needCompressed: compressedSize === 0xffffffff,
        needOffset: localHeaderOffset === 0xffffffff,
        needDisk: diskStart === 0xffff,
      });
      if (!z64) {
        throw new Error(`Missing ZIP64 extra field for ${name}`);
      }
      if (z64.uncompressedSize !== undefined) uncompressedSize = z64.uncompressedSize;
      if (z64.compressedSize !== undefined) compressedSize = z64.compressedSize;
      if (z64.localHeaderOffset !== undefined) localHeaderOffset = z64.localHeaderOffset;
      if (z64.diskStart !== undefined) diskStart = z64.diskStart;
    }

    if (diskStart !== 0) {
      throw new Error(`Multi-disk ZIP entry unsupported: ${name}`);
    }
    if (method === 0 && compressedSize !== uncompressedSize) {
      throw new Error(`STORE ZIP entry size mismatch in directory for ${name}`);
    }
    if (localHeaderOffset < 0 || localHeaderOffset + 30 > cdOffset) {
      throw new Error(`ZIP entry local header offset out of bounds for ${name}`);
    }

    entries.push({
      name,
      flags,
      method,
      crc32: crc32 >>> 0,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });
    cursor = recordEnd;
  }

  if (cursor !== cdBuf.length) {
    throw new Error(`Central directory size mismatch: consumed ${cursor} of ${cdBuf.length} bytes`);
  }
  return entries;
}

async function resolveLocalDataRanges(handle, entries, cdOffset) {
  const ranges = [];
  for (const entry of entries) {
    const lfh = await readZipRange(handle, entry.localHeaderOffset, 30, `LFH for ${entry.name}`);
    if (lfh.readUInt32LE(0) !== lfhSignature) {
      throw new Error(`Invalid local file header signature for ${entry.name}`);
    }
    const lfhFlags = lfh.readUInt16LE(6);
    const lfhMethod = lfh.readUInt16LE(8);
    const lfhCrc = lfh.readUInt32LE(14) >>> 0;
    let lfhCompressed = lfh.readUInt32LE(18);
    let lfhUncompressed = lfh.readUInt32LE(22);
    const lfhNameLen = lfh.readUInt16LE(26);
    const lfhExtraLen = lfh.readUInt16LE(28);

    if (lfhMethod !== entry.method || (lfhFlags & 0x01) !== 0) {
      throw new Error(`Local header method/encryption mismatch for ${entry.name}`);
    }
    const lfhRestOffset = entry.localHeaderOffset + 30;
    const dataStart = lfhRestOffset + lfhNameLen + lfhExtraLen;
    if (dataStart > cdOffset) {
      throw new Error(`Local header exceeds central directory offset for ${entry.name}`);
    }
    const lfhRest = await readZipRange(handle, lfhRestOffset, lfhNameLen + lfhExtraLen, `LFH metadata for ${entry.name}`);
    const lfhName = lfhRest.subarray(0, lfhNameLen).toString("utf8");
    if (lfhName !== entry.name) {
      throw new Error(`Local header filename mismatch: expected ${entry.name}, got ${lfhName}`);
    }

    if ((lfhFlags & 0x08) === 0) {
      const lfhExtra = lfhRest.subarray(lfhNameLen);
      if (lfhUncompressed === 0xffffffff || lfhCompressed === 0xffffffff) {
        const z64 = parseZip64ExtraField(lfhExtra, {
          needUncompressed: lfhUncompressed === 0xffffffff,
          needCompressed: lfhCompressed === 0xffffffff,
        });
        if (!z64) throw new Error(`Missing ZIP64 extra field in local header for ${entry.name}`);
        if (z64.uncompressedSize !== undefined) lfhUncompressed = z64.uncompressedSize;
        if (z64.compressedSize !== undefined) lfhCompressed = z64.compressedSize;
      }
      if (lfhCrc !== entry.crc32 || lfhCompressed !== entry.compressedSize || lfhUncompressed !== entry.uncompressedSize) {
        throw new Error(`Local header CRC/size mismatch against central directory for ${entry.name}`);
      }
    }

    const dataEnd = dataStart + entry.compressedSize;
    if (dataEnd > cdOffset) {
      throw new Error(`Compressed entry data exceeds central directory offset for ${entry.name}`);
    }
    ranges.push({
      ...entry,
      dataStart,
      dataEnd,
      spanStart: entry.localHeaderOffset,
      spanEnd: dataEnd,
    });
  }

  const sorted = [...ranges].sort((a, b) => a.spanStart - b.spanStart);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].spanStart < sorted[i - 1].spanEnd) {
      throw new Error(`Overlapping ZIP entry byte ranges: ${sorted[i - 1].name} and ${sorted[i].name}`);
    }
  }
  return ranges;
}

async function verifyAndOptionallyExtractEntry(zipPath, range, { destFilePath = null, maxUncompressedBytes } = {}) {
  if (maxUncompressedBytes !== undefined && range.uncompressedSize > maxUncompressedBytes) {
    throw new Error(`ZIP entry ${range.name} uncompressed size (${range.uncompressedSize}) exceeds limit (${maxUncompressedBytes})`);
  }

  const sourceStream =
    range.compressedSize === 0
      ? Readable.from([Buffer.alloc(0)])
      : createReadStream(zipPath, { start: range.dataStart, end: range.dataEnd - 1 });

  let actualCrc = 0;
  let actualSize = 0;
  const sha = createHash("sha256");

  const verifier = new Transform({
    transform(chunk, _encoding, callback) {
      actualSize += chunk.length;
      if (actualSize > range.uncompressedSize) {
        callback(new Error(`ZIP entry ${range.name} expanded data exceeds declared uncompressed size (${range.uncompressedSize})`));
        return;
      }
      if (maxUncompressedBytes !== undefined && actualSize > maxUncompressedBytes) {
        callback(new Error(`ZIP entry ${range.name} expanded data exceeds maxUncompressedBytes (${maxUncompressedBytes})`));
        return;
      }
      actualCrc = zlibCrc32(chunk, actualCrc);
      sha.update(chunk);
      callback(null, chunk);
    },
  });

  const stages = [sourceStream];
  if (range.method === 8) {
    stages.push(createInflateRaw());
  }
  stages.push(verifier);
  if (destFilePath) {
    stages.push(createWriteStream(destFilePath, { flags: "wx" }));
  } else {
    verifier.resume();
  }

  await pipeline(stages);

  if (actualSize !== range.uncompressedSize) {
    throw new Error(`ZIP entry ${range.name} size mismatch: expected ${range.uncompressedSize}, got ${actualSize}`);
  }
  if ((actualCrc >>> 0) !== (range.crc32 >>> 0)) {
    throw new Error(
      `ZIP entry ${range.name} CRC-32 mismatch: expected ${(range.crc32 >>> 0).toString(16).padStart(8, "0")}, got ${(actualCrc >>> 0).toString(16).padStart(8, "0")}`,
    );
  }

  return {
    name: range.name,
    method: range.method,
    compressedSize: range.compressedSize,
    uncompressedSize: actualSize,
    crc32: actualCrc >>> 0,
    sha256: sha.digest("hex"),
  };
}

export async function verifyZipCrc(
  zipPath,
  { maxUncompressedBytes, maxEntries = defaultMaxZipEntries } = {},
) {
  const { size: zipSize, sha256: zipSha256 } = await digestRegularFile(zipPath);
  const handle = await open(zipPath, "r");
  let ranges;
  let dirInfo;
  try {
    dirInfo = await parseZipDirectory(handle, zipSize);
    const cdBuf = await readZipRange(handle, dirInfo.cdOffset, dirInfo.cdSize, "central directory");
    const entries = parseCentralDirectoryEntries(cdBuf, dirInfo.entryCount, dirInfo.cdOffset, maxEntries);
    ranges = await resolveLocalDataRanges(handle, entries, dirInfo.cdOffset);
  } finally {
    await handle.close();
  }

  const verifiedEntries = [];
  for (const range of ranges) {
    verifiedEntries.push(await verifyAndOptionallyExtractEntry(zipPath, range, { maxUncompressedBytes }));
  }

  return {
    fullCrcVerified: true,
    screeningOnly: false,
    zipSize,
    zipSha256,
    entryCount: verifiedEntries.length,
    entries: verifiedEntries,
  };
}

export async function verifyAndExtractSingleFileZip(
  zipPath,
  destFilePath,
  { expectedFileName, expectedSha256, maxZipBytes, maxUncompressedBytes } = {},
) {
  assertSafeArtifactFileName(expectedFileName, "expected ZIP entry filename");
  const { size: zipSize, sha256: zipSha256 } = await digestRegularFile(zipPath);
  if (maxZipBytes !== undefined && zipSize > maxZipBytes) {
    throw new Error(`Outer ZIP size (${zipSize}) exceeds maximum (${maxZipBytes})`);
  }

  const handle = await open(zipPath, "r");
  let ranges;
  try {
    const dirInfo = await parseZipDirectory(handle, zipSize);
    if (dirInfo.entryCount !== 1) {
      throw new Error(`Expected single-file ZIP with 1 entry, found ${dirInfo.entryCount}`);
    }
    const cdBuf = await readZipRange(handle, dirInfo.cdOffset, dirInfo.cdSize, "central directory");
    const entries = parseCentralDirectoryEntries(cdBuf, dirInfo.entryCount, dirInfo.cdOffset, 1);
    if (entries[0].name !== expectedFileName) {
      throw new Error(`ZIP entry name mismatch: expected ${expectedFileName}, got ${entries[0].name}`);
    }
    ranges = await resolveLocalDataRanges(handle, entries, dirInfo.cdOffset);
  } finally {
    await handle.close();
  }

  try {
    const verified = await verifyAndOptionallyExtractEntry(zipPath, ranges[0], {
      destFilePath,
      maxUncompressedBytes,
    });
    if (expectedSha256 !== undefined && verified.sha256 !== expectedSha256) {
      throw new Error(`Extracted ${expectedFileName} SHA-256 mismatch: expected ${expectedSha256}, got ${verified.sha256}`);
    }
    return {
      fullCrcVerified: true,
      screeningOnly: false,
      zipSize,
      zipSha256,
      entryName: verified.name,
      uncompressedSize: verified.uncompressedSize,
      sha256: verified.sha256,
      crc32: verified.crc32,
    };
  } catch (error) {
    if (error?.code !== "EEXIST") {
      await rm(destFilePath, { force: true }).catch(() => {});
    }
    throw error;
  }
}

export async function createSingleFileZip(inputPath, outputZipPath, entryName, { method = 0 } = {}) {
  assertSafeArtifactFileName(entryName, "ZIP entry name");
  if (method !== 0 && method !== 8) {
    throw new Error(`Unsupported ZIP creation method: ${String(method)}`);
  }
  await statRegularFile(inputPath, "ZIP input file");
  const raw = await readFile(inputPath);
  if (raw.length > 0xffffffff) {
    throw new Error("Input exceeds 32-bit ZIP helper bound");
  }
  const crc = zlibCrc32(raw) >>> 0;
  const payload = method === 8 ? deflateRawSync(raw) : raw;
  const nameBuf = Buffer.from(entryName, "utf8");

  const lfh = Buffer.alloc(30 + nameBuf.length);
  lfh.writeUInt32LE(lfhSignature, 0);
  lfh.writeUInt16LE(20, 4); // version needed 2.0
  lfh.writeUInt16LE(0x0800, 6); // UTF-8 flag
  lfh.writeUInt16LE(method, 8);
  lfh.writeUInt16LE(0, 10);
  lfh.writeUInt16LE(0x5421, 12);
  lfh.writeUInt32LE(crc, 14);
  lfh.writeUInt32LE(payload.length, 18);
  lfh.writeUInt32LE(raw.length, 22);
  lfh.writeUInt16LE(nameBuf.length, 26);
  lfh.writeUInt16LE(0, 28);
  nameBuf.copy(lfh, 30);

  const cdOffset = lfh.length + payload.length;
  const cdfh = Buffer.alloc(46 + nameBuf.length);
  cdfh.writeUInt32LE(cdfhSignature, 0);
  cdfh.writeUInt16LE(20, 4); // version made by
  cdfh.writeUInt16LE(20, 6); // version needed
  cdfh.writeUInt16LE(0x0800, 8); // UTF-8 flag
  cdfh.writeUInt16LE(method, 10);
  cdfh.writeUInt16LE(0, 12);
  cdfh.writeUInt16LE(0x5421, 14);
  cdfh.writeUInt32LE(crc, 16);
  cdfh.writeUInt32LE(payload.length, 20);
  cdfh.writeUInt32LE(raw.length, 24);
  cdfh.writeUInt16LE(nameBuf.length, 28);
  cdfh.writeUInt16LE(0, 30);
  cdfh.writeUInt16LE(0, 32);
  cdfh.writeUInt16LE(0, 34);
  cdfh.writeUInt16LE(0, 36);
  cdfh.writeUInt32LE(0, 38);
  cdfh.writeUInt32LE(0, 42); // local header offset
  nameBuf.copy(cdfh, 46);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(eocdSignature, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cdfh.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);
  eocd.writeUInt16LE(0, 20);

  const zipBytes = Buffer.concat([lfh, payload, cdfh, eocd]);
  await writeFile(outputZipPath, zipBytes, { flag: "wx" });
  const zipSha256 = createHash("sha256").update(zipBytes).digest("hex");
  return {
    zipPath: outputZipPath,
    zipSize: zipBytes.length,
    zipSha256,
    uncompressedSize: raw.length,
    compressedSize: payload.length,
    crc32: crc,
    method,
    overheadBytes: zipBytes.length - raw.length,
  };
}
