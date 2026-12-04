import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { copyFile, lstat, mkdir, open, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { createGunzip, createGzip } from "node:zlib";
import { safePath } from "../ci-evidence.mjs";
import { evaluateDiagnosticReport } from "./reporter.mjs";

export const diagnosticEvidenceSchema = "diagnostic-tiered-v1";
export const payloadLimit = 192 * 1024 * 1024;
export const triagePartLimit = 16 * 1024 * 1024;
export const archiveLimit = 256 * 1024 * 1024;
export const indexLimit = 16 * 1024 * 1024;
export const maxParts = 9;
export const tierOrder = ["tier1-triage", "tier2-bounded-trace", "tier3-full-trace", "other-attachments"];
export const tierSlugs = {
  "tier1-triage": "triage",
  "tier2-bounded-trace": "bounded",
  "tier3-full-trace": "trace",
  "other-attachments": "attachments",
};
export const packPolicies = new Set(["tier1-only", "tier1+bounded", "all"]);
const identityKeys = ["repository", "commit", "base", "runId", "runAttempt", "scope", "mode", "acceptanceEligible"];
const shaPattern = /^[a-f0-9]{64}$/;

class PartLimitError extends Error {}

export function validateDiagnosticIdentity(identity) {
  if (!identity || typeof identity !== "object") throw new Error("Missing diagnostic identity");
  for (const key of ["repository", "commit", "base", "runId", "runAttempt", "scope", "mode"]) {
    if (typeof identity[key] !== "string" || !identity[key]) throw new Error(`Missing diagnostic identity: ${key}`);
  }
  if (!/^[a-f0-9]{40}$/.test(identity.commit) || !/^[a-f0-9]{40}$/.test(identity.base) ||
      !/^\d+$/.test(identity.runId) || !/^\d+$/.test(identity.runAttempt) ||
      !/^[a-z0-9-]+$/.test(identity.scope) || !/^[\w.-]+\/[\w.-]+$/.test(identity.repository)) {
    throw new Error("Invalid diagnostic identity format");
  }
  if (identity.mode !== "diagnostic-only") throw new Error("Diagnostic evidence must set mode=diagnostic-only");
  if (identity.acceptanceEligible !== false) throw new Error("Diagnostic evidence must set acceptanceEligible=false");
}

export function classifyDiagnosticTier(path, { traceTier = "tier3-full" } = {}) {
  if (/^(?:ci-diagnostic-provenance|ci-diagnostic-report|ci-provenance|ci-test-report|\.last-run)\.json$/.test(path)) {
    return "tier1-triage";
  }
  if (/(?:^|\/)(?:error-context\.md|test-failed-.*\.png|(?:diagnostic-state|failure-state|reading-trace).*\.json|transit-prefix.*\.json|(?:last|failure)-[^/]+\.(?:json|png|txt))$/.test(path)) {
    return "tier1-triage";
  }
  if (/(?:^|\/)(?:trace-(?:lite|screens|chunk|phase|bounded)|bounded-trace|phase-trace)\.zip$/.test(path)) {
    return "tier2-bounded-trace";
  }
  if (/(?:^|\/)trace\.zip$/.test(path)) {
    return ["tier2-lite", "tier2-screens", "tier2-chunk", "tier2-restart"].includes(traceTier)
      ? "tier2-bounded-trace"
      : "tier3-full-trace";
  }
  if (/\.webm$/i.test(path)) {
    return "tier3-full-trace";
  }
  return "other-attachments";
}

export function tierAllowedByPolicy(tier, policy) {
  if (!packPolicies.has(policy)) throw new Error(`Unsupported diagnostic pack policy: ${policy}`);
  if (policy === "tier1-only") return tier === "tier1-triage";
  if (policy === "tier1+bounded") return tier === "tier1-triage" || tier === "tier2-bounded-trace";
  return true;
}

export function shouldCompressPath(path) {
  return !/\.(?:zip|png|webm|jpe?g|webp|gz|br|zst)$/i.test(path);
}

export async function inspectZipIntegrity(filePath) {
  const info = await lstat(filePath);
  if (info.size < 22) {
    return { checked: true, validEocd: false, entryCount: null, note: "File smaller than minimum 22-byte ZIP EOCD" };
  }
  const tailSize = Math.min(info.size, 65557);
  const offsetFromStart = info.size - tailSize;
  const buffer = Buffer.alloc(tailSize);
  const fh = await open(filePath, "r");
  try {
    await fh.read(buffer, 0, tailSize, offsetFromStart);
  } finally {
    await fh.close();
  }
  for (let i = buffer.length - 22; i >= 0; i--) {
    if (buffer[i] === 0x50 && buffer[i + 1] === 0x4b && buffer[i + 2] === 0x05 && buffer[i + 3] === 0x06) {
      const commentLen = buffer.readUInt16LE(i + 20);
      if (i + 22 + commentLen === buffer.length) {
        const entryCount = buffer.readUInt16LE(i + 10);
        const cdSize = buffer.readUInt32LE(i + 12);
        const cdOffset = buffer.readUInt32LE(i + 16);
        const eocdAbsoluteOffset = offsetFromStart + i;
        if (cdOffset + cdSize <= eocdAbsoluteOffset) {
          return { checked: true, validEocd: true, entryCount, note: null };
        }
        return { checked: true, validEocd: false, entryCount, note: "ZIP central directory bounds exceed file EOCD offset" };
      }
    }
  }
  return { checked: true, validEocd: false, entryCount: null, note: "Missing ZIP End of Central Directory (likely truncated during teardown)" };
}

async function digestFile(path) {
  const stat = await lstat(path);
  if (!stat.isFile()) throw new Error(`Not a regular file: ${path}`);
  const hash = createHash("sha256");
  let size = 0;
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk);
    size += chunk.length;
  }
  return { sha256: hash.digest("hex"), size };
}

async function inventorySource(root, { sub = "", traceTier = "tier3-full" } = {}) {
  const files = [];
  for (const dirent of (await readdir(join(root, sub), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    const relPath = safePath(sub ? `${sub}/${dirent.name}` : dirent.name);
    const absPath = join(root, relPath);
    if (dirent.isDirectory()) {
      files.push(...await inventorySource(root, { sub: relPath, traceTier }));
    } else if (dirent.isFile()) {
      const digest = await digestFile(absPath);
      const tier = classifyDiagnosticTier(relPath, { traceTier });
      const zipIntegrity = /\.zip$/i.test(relPath) ? await inspectZipIntegrity(absPath) : undefined;
      files.push({ path: relPath, tier, ...digest, ...(zipIntegrity ? { zipIntegrity } : {}) });
    } else {
      throw new Error(`Unsupported diagnostic evidence entry: ${relPath}`);
    }
  }
  return files;
}

export async function saveDiagnosticIndex(dir, manifest) {
  let json = JSON.stringify(manifest, null, 2) + "\n";
  if (Buffer.byteLength(json) > indexLimit) {
    Object.assign(manifest, {
      packComplete: false,
      uploadComplete: false,
      truncated: true,
      indexOverflow: true,
      report: null,
      entries: [],
      objects: [],
      omitted: [],
      errors: ["Diagnostic evidence index exceeds 16 MiB; inventory omitted"],
    });
    json = JSON.stringify(manifest, null, 2) + "\n";
  }
  await writeFile(join(dir, "manifest.json.tmp"), json);
  await rename(join(dir, "manifest.json.tmp"), join(dir, "manifest.json"));
}

function buildTierSummary(entries, omitted, parts) {
  const summary = {};
  for (const tier of tierOrder) {
    const packedEntries = entries.filter(entry => entry.tier === tier);
    const omittedEntries = omitted.filter(entry => entry.tier === tier);
    const tierParts = parts.filter(part => part.tier === tier);
    const uniquePacked = new Map(packedEntries.map(entry => [entry.object, entry.size]));
    const originalBytes = packedEntries.reduce((sum, entry) => sum + entry.size, 0);
    const uniqueBytes = [...uniquePacked.values()].reduce((sum, sz) => sum + sz, 0);
    const packedBytes = tierParts.reduce((sum, part) => sum + part.size, 0);
    const omittedBytes = omittedEntries.reduce((sum, entry) => sum + entry.size, 0);
    let status = "empty";
    if (packedEntries.length && !omittedEntries.length) status = "complete";
    else if (packedEntries.length && omittedEntries.length) status = "partial";
    else if (!packedEntries.length && omittedEntries.length) status = "omitted";
    summary[tier] = {
      status,
      files: packedEntries.length,
      uniqueFiles: uniquePacked.size,
      originalBytes,
      uniqueBytes,
      packedBytes,
      omittedFiles: omittedEntries.length,
      omittedBytes,
      parts: tierParts.length,
    };
  }
  return summary;
}

export async function packDiagnosticEvidence(source, dest, identity, {
  policy = "tier1+bounded",
  traceTier: explicitTraceTier,
  limit = payloadLimit,
  triageLimit = triagePartLimit,
  partCount = maxParts,
} = {}) {
  validateDiagnosticIdentity(identity);
  if (!packPolicies.has(policy)) throw new Error(`Unsupported diagnostic pack policy: ${policy}`);
  if (!Number.isSafeInteger(limit) || limit < 1024 || limit > payloadLimit ||
      !Number.isSafeInteger(triageLimit) || triageLimit < 1024 || triageLimit > payloadLimit ||
      !Number.isInteger(partCount) || partCount < 1 || partCount > maxParts) {
    throw new Error("Invalid diagnostic packing limits");
  }

  source = resolve(source);
  dest = resolve(dest);
  if (dest === source || dest.startsWith(source + "/")) throw new Error("Diagnostic bundle must be outside source");
  await mkdir(dest);

  const manifest = {
    schema: diagnosticEvidenceSchema,
    mode: "diagnostic-only",
    acceptanceEligible: false,
    partial: true,
    policy,
    traceTier: explicitTraceTier ?? "tier3-full",
    identity,
    packComplete: false,
    testComplete: false,
    uploadComplete: false,
    truncated: false,
    errors: [],
    missing: [],
    zipWarnings: [],
    report: null,
    diagnosticEvaluation: null,
    entries: [],
    omitted: [],
    objects: [],
    parts: [],
    tierSummary: {},
    totals: {},
  };

  let handle;
  let part;
  const finishPart = async () => {
    if (!handle) return;
    await handle.close();
    handle = undefined;
    Object.assign(part, await digestFile(join(dest, part.file)));
  };

  try {
    await saveDiagnosticIndex(dest, manifest);

    let provenanceLoaded = false;
    let detectedTraceTier = explicitTraceTier ?? "tier3-full";
    for (const provPath of ["ci-diagnostic-provenance.json", "ci-provenance.json"]) {
      try {
        const prov = JSON.parse(await readFile(join(source, provPath), "utf8"));
        for (const key of ["repository", "commit", "base", "runId", "runAttempt"]) {
          if (prov[key] !== identity[key]) throw new Error(`Provenance mismatch in ${provPath}: ${key}`);
        }
        if (!explicitTraceTier && typeof prov.traceTier === "string" && prov.traceTier) {
          detectedTraceTier = prov.traceTier;
        }
        provenanceLoaded = true;
        break;
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    }
    if (!provenanceLoaded) manifest.errors.push("Missing provenance file (ci-diagnostic-provenance.json or ci-provenance.json)");
    manifest.traceTier = detectedTraceTier;

    const allFiles = await inventorySource(source, { traceTier: detectedTraceTier });
    for (const file of allFiles) {
      if (file.zipIntegrity && !file.zipIntegrity.validEocd) {
        manifest.zipWarnings.push({ path: file.path, size: file.size, note: file.zipIntegrity.note });
      }
    }

    let reportFile = "ci-diagnostic-report.json";
    try {
      manifest.report = JSON.parse(await readFile(join(source, reportFile), "utf8"));
      manifest.diagnosticEvaluation = evaluateDiagnosticReport(manifest.report);
    } catch {
      try {
        reportFile = "ci-test-report.json";
        manifest.report = JSON.parse(await readFile(join(source, reportFile), "utf8"));
      } catch (error) {
        manifest.errors.push(`Missing or unreadable diagnostic test report: ${error}`);
      }
    }

    const observedPaths = new Set(allFiles.map(file => file.path));
    for (const result of manifest.report?.results ?? []) {
      for (const attachment of result.attachments ?? []) {
        if (!observedPaths.has(attachment.path)) {
          manifest.missing.push(attachment.path);
          manifest.errors.push(`Missing reported attachment: ${attachment.path}`);
        }
      }
    }

    const selectedEntries = [];
    for (const file of allFiles) {
      if (tierAllowedByPolicy(file.tier, policy)) {
        file.object = `${file.tier}-${file.sha256}`;
        selectedEntries.push(file);
      } else {
        manifest.omitted.push({
          path: file.path,
          tier: file.tier,
          size: file.size,
          sha256: file.sha256,
          reason: "omitted-by-policy",
        });
      }
    }

    // Sort selected entries deterministically by strict tier priority, then path.
    selectedEntries.sort((a, b) => {
      const tierDiff = tierOrder.indexOf(a.tier) - tierOrder.indexOf(b.tier);
      return tierDiff !== 0 ? tierDiff : a.path.localeCompare(b.path);
    });

    const unique = new Map();
    for (const entry of selectedEntries) {
      if (!unique.has(entry.object)) unique.set(entry.object, entry);
    }

    const completedObjects = new Set();
    let overflowError = null;
    for (const entry of unique.values()) {
      const compress = shouldCompressPath(entry.path);
      const encoding = compress ? "gzip" : "identity";
      const object = {
        id: entry.object,
        sha256: entry.sha256,
        size: entry.size,
        tier: entry.tier,
        encoding,
        slices: [],
      };
      const tierLimit = entry.tier === "tier1-triage" ? triageLimit : limit;
      const input = createReadStream(join(source, entry.path));
      const payloadStream = compress ? input.pipe(createGzip()) : input;
      if (compress) input.on("error", error => payloadStream.destroy(error));
      const observed = createHash("sha256");
      let observedSize = 0;
      input.on("data", chunk => {
        observed.update(chunk);
        observedSize += chunk.length;
      });

      try {
        for await (const chunk of payloadStream) {
          let offset = 0;
          while (offset < chunk.length) {
            if (!handle || part.size >= tierLimit || part.tier !== entry.tier) {
              await finishPart();
              if (manifest.parts.length >= partCount) {
                throw new PartLimitError(`Diagnostic evidence exceeds ${partCount} payload parts while packing ${entry.path}`);
              }
              const number = String(manifest.parts.length + 1).padStart(2, "0");
              const slug = tierSlugs[entry.tier];
              const name = `diag-${identity.scope}-${identity.runId}-${identity.runAttempt}-${slug}-${number}`;
              part = {
                name,
                file: `${name}.bin`,
                tier: entry.tier,
                limit: tierLimit,
                size: 0,
                uploaded: false,
              };
              handle = await open(join(dest, part.file), "wx");
              manifest.parts.push(part);
              const header = Buffer.from(JSON.stringify({
                schema: diagnosticEvidenceSchema,
                mode: "diagnostic-only",
                acceptanceEligible: false,
                identity,
                tier: entry.tier,
                part: name,
              }) + "\n");
              if (header.length >= tierLimit) throw new Error("Diagnostic part limit smaller than header");
              await handle.writeFile(header);
              part.size = header.length;
            }
            const length = Math.min(chunk.length - offset, tierLimit - part.size);
            await handle.writeFile(chunk.subarray(offset, offset + length));
            const last = object.slices.at(-1);
            if (last?.part === part.name) last.length += length;
            else object.slices.push({ part: part.name, offset: part.size, length });
            part.size += length;
            offset += length;
          }
        }
        if (observedSize !== entry.size || observed.digest("hex") !== entry.sha256) {
          throw new Error(`Diagnostic evidence changed during packing: ${entry.path}`);
        }
        manifest.objects.push(object);
        completedObjects.add(object.id);
      } catch (error) {
        if (error instanceof PartLimitError) {
          overflowError = error;
          manifest.truncated = true;
          manifest.errors.push(error.message);
          break;
        }
        throw error;
      } finally {
        input.destroy();
        if (compress) payloadStream.destroy();
      }
    }

    await finishPart();

    for (const entry of selectedEntries) {
      if (completedObjects.has(entry.object)) {
        manifest.entries.push(entry);
      } else {
        manifest.omitted.push({
          path: entry.path,
          tier: entry.tier,
          size: entry.size,
          sha256: entry.sha256,
          reason: overflowError ? "truncated-part-limit" : "pack-incomplete",
        });
      }
    }

    manifest.tierSummary = buildTierSummary(manifest.entries, manifest.omitted, manifest.parts);
    manifest.totals = {
      observedFiles: allFiles.length,
      observedBytes: allFiles.reduce((n, f) => n + f.size, 0),
      packedFiles: manifest.entries.length,
      uniquePackedFiles: completedObjects.size,
      packedOriginalBytes: manifest.entries.reduce((n, e) => n + e.size, 0),
      packedUniqueBytes: [...unique.values()].filter(e => completedObjects.has(e.object)).reduce((n, e) => n + e.size, 0),
      payloadBytes: manifest.parts.reduce((n, p) => n + p.size, 0),
      omittedFiles: manifest.omitted.length,
      omittedBytes: manifest.omitted.reduce((n, e) => n + e.size, 0),
    };
    manifest.packComplete = !overflowError;
  } catch (error) {
    manifest.errors.push(String(error));
  } finally {
    await finishPart();
    await saveDiagnosticIndex(dest, manifest);
  }
  return manifest;
}

export function diagnosticEvidenceStatus(manifest) {
  const uploaded = manifest.parts.filter(part => part.uploaded === true).length;
  const verdict = manifest.diagnosticEvaluation?.verdict ?? "unknown";
  return `mode=diagnostic-only; acceptanceEligible=false; verdict=${verdict}; packing=${manifest.packComplete ? "complete" : manifest.truncated ? "truncated" : "incomplete"}; payload uploads=${uploaded}/${manifest.parts.length}`;
}

export async function recordDiagnosticUploads(dir, manifest, results) {
  for (const [i, part] of manifest.parts.entries()) {
    const step = results[`part_${String(i + 1).padStart(2, "0")}`];
    const id = step?.outputs?.["artifact-id"];
    const digest = step?.outputs?.["artifact-digest"];
    part.uploaded = step?.outcome === "success" && /^\d+$/.test(id ?? "") && shaPattern.test(digest ?? "");
    if (part.uploaded) part.receipt = { id, digest };
    else manifest.errors.push(`Missing or failed diagnostic upload: ${part.name}`);
  }
  manifest.uploadComplete = manifest.packComplete &&
    (manifest.parts.length === 0 || manifest.parts.every(part => part.uploaded === true));
  await saveDiagnosticIndex(dir, manifest);
  if (!manifest.uploadComplete || manifest.errors.length) {
    throw new Error(`Diagnostic evidence incomplete: ${diagnosticEvidenceStatus(manifest)}. ${manifest.errors.join("; ")}`);
  }
}

async function diagnosticPayloadStart(path, part, identity) {
  const file = await open(path, "r");
  try {
    const header = Buffer.alloc(Math.min(part.size, 4096));
    const { bytesRead } = await file.read(header, 0, header.length, 0);
    const end = header.subarray(0, bytesRead).indexOf(10);
    if (end < 0) throw new Error(`Missing diagnostic payload header: ${part.name}`);
    const parsed = JSON.parse(header.subarray(0, end).toString("utf8"));
    if (parsed.schema !== diagnosticEvidenceSchema ||
        parsed.mode !== "diagnostic-only" ||
        parsed.acceptanceEligible !== false ||
        parsed.part !== part.name ||
        parsed.tier !== part.tier ||
        !isDeepStrictEqual(parsed.identity, identity)) {
      throw new Error(`Diagnostic payload header mismatch: ${part.name}`);
    }
    return end + 1;
  } finally {
    await file.close();
  }
}

export async function restoreDiagnosticEvidence(indexPath, partsDir, output, expected, {
  tiers = [],
  paths: selection = [],
  requireUploadReceipts = true,
} = {}) {
  validateDiagnosticIdentity(expected);
  if (!Array.isArray(tiers) || new Set(tiers).size !== tiers.length) {
    throw new Error("Tiers filter must be an array without duplicates");
  }
  for (const tier of tiers) {
    if (!tierOrder.includes(tier)) throw new Error(`Unknown diagnostic tier: ${tier}`);
  }
  if (!Array.isArray(selection) || new Set(selection).size !== selection.length) {
    throw new Error("Diagnostic path selection cannot repeat");
  }
  selection.forEach(safePath);

  const indexBytes = await readFile(indexPath);
  if (indexBytes.length > indexLimit) throw new Error("Diagnostic index exceeds 16 MiB limit");
  const manifest = JSON.parse(indexBytes);
  if (manifest.schema !== diagnosticEvidenceSchema) throw new Error(`Unsupported diagnostic evidence schema: ${manifest.schema}`);
  if (manifest.mode !== "diagnostic-only" || manifest.acceptanceEligible !== false) {
    throw new Error("Diagnostic index failed non-acceptance assertion");
  }
  for (const key of identityKeys) {
    if (!isDeepStrictEqual(manifest.identity?.[key], expected[key])) {
      throw new Error(`Diagnostic identity mismatch: ${key}`);
    }
  }

  const uniqueDiagnosticInventory = (items, key, label) => {
    if (!Array.isArray(items)) throw new Error(`Invalid diagnostic ${label} inventory`);
    const result = new Map();
    for (const item of items) {
      const k = item?.[key];
      if (typeof k !== "string" || !k || result.has(k)) {
        throw new Error(`Duplicate or invalid diagnostic ${label}: ${String(k)}`);
      }
      result.set(k, item);
    }
    return result;
  };

  const entryMap = uniqueDiagnosticInventory(manifest.entries, "path", "entry path");
  const omittedMap = new Map((manifest.omitted ?? []).map(item => [item.path, item]));
  const objectMap = uniqueDiagnosticInventory(manifest.objects, "id", "object");
  const partMap = uniqueDiagnosticInventory(manifest.parts, "name", "part");

  let targetEntries;
  if (selection.length) {
    targetEntries = selection.map(relPath => {
      const entry = entryMap.get(relPath);
      if (entry) {
        if (tiers.length && !tiers.includes(entry.tier)) {
          throw new Error(`Selected path ${relPath} is in tier ${entry.tier}, outside requested tiers [${tiers.join(", ")}]`);
        }
        return entry;
      }
      const omitted = omittedMap.get(relPath);
      if (omitted) throw new Error(`Selected path was omitted or truncated (${omitted.reason}): ${relPath}`);
      throw new Error(`Missing selected diagnostic path: ${relPath}`);
    });
  } else if (tiers.length) {
    for (const tier of tiers) {
      const summary = manifest.tierSummary?.[tier];
      if (summary?.status === "partial" || summary?.status === "omitted") {
        throw new Error(`Requested tier ${tier} is ${summary.status} (omittedFiles=${summary.omittedFiles}, omittedBytes=${summary.omittedBytes})`);
      }
    }
    targetEntries = manifest.entries.filter(entry => tiers.includes(entry.tier));
    if (!targetEntries.length) {
      throw new Error(`No diagnostic files present for tiers [${tiers.join(", ")}]`);
    }
  } else {
    targetEntries = [...manifest.entries];
    if (!targetEntries.length) throw new Error("No packed diagnostic files found in index");
  }

  const neededObjects = new Set();
  const neededParts = new Set();
  const partRanges = new Map();

  for (const entry of targetEntries) {
    safePath(entry.path);
    const object = objectMap.get(entry.object);
    if (!object || !tierOrder.includes(entry.tier) ||
        !shaPattern.test(entry.sha256) || object.id !== `${entry.tier}-${entry.sha256}` ||
        object.sha256 !== entry.sha256 || object.size !== entry.size || object.tier !== entry.tier ||
        !["gzip", "identity"].includes(object.encoding) ||
        !Number.isSafeInteger(entry.size) || entry.size < 0 ||
        !Array.isArray(object.slices) || !object.slices.length) {
      throw new Error(`Invalid diagnostic evidence object: ${entry.path}`);
    }
    if (neededObjects.has(object.id)) continue;
    neededObjects.add(object.id);
    for (const slice of object.slices) {
      const part = partMap.get(slice.part);
      if (!part || part.tier !== object.tier || !shaPattern.test(part.sha256) ||
          !Number.isSafeInteger(part.size) || part.size <= 0 || part.size > payloadLimit ||
          !Number.isSafeInteger(slice.offset) || slice.offset < 0 ||
          !Number.isSafeInteger(slice.length) || slice.length <= 0 ||
          slice.offset + slice.length > part.size) {
        throw new Error(`Missing or invalid diagnostic payload part: ${slice.part}`);
      }
      if (requireUploadReceipts && (part.uploaded !== true || !/^[1-9]\d*$/.test(part.receipt?.id ?? "") || !shaPattern.test(part.receipt?.digest ?? ""))) {
        throw new Error(`Missing or unverified upload receipt for diagnostic part: ${part.name}`);
      }
      safePath(part.file);
      if (basename(part.file) !== part.file) throw new Error("Diagnostic part file must be a basename");
      neededParts.add(part.name);
      if (!partRanges.has(part.name)) partRanges.set(part.name, []);
      partRanges.get(part.name).push(slice);
    }
  }

  for (const partName of neededParts) {
    const part = partMap.get(partName);
    const partPath = join(partsDir, part.file);
    const actual = await digestFile(partPath);
    if (actual.sha256 !== part.sha256 || actual.size !== part.size) {
      throw new Error(`Corrupt or mixed diagnostic payload: ${partName}`);
    }
    let end = await diagnosticPayloadStart(partPath, part, manifest.identity);
    for (const slice of partRanges.get(partName).sort((a, b) => a.offset - b.offset)) {
      if (slice.offset < end) throw new Error(`Overlapping payload bytes in ${partName}`);
      end = slice.offset + slice.length;
    }
  }

  await mkdir(output); // Refuse existing directory to avoid cross-run mixing.
  try {
    const restored = new Map();
    for (const entry of targetEntries) {
      const target = join(output, entry.path);
      await mkdir(dirname(target), { recursive: true });
      if (restored.has(entry.object)) {
        await copyFile(restored.get(entry.object), target);
        continue;
      }
      const object = objectMap.get(entry.object);
      async function* slices() {
        for (const slice of object.slices) {
          yield* createReadStream(join(partsDir, partMap.get(slice.part).file), {
            start: slice.offset,
            end: slice.offset + slice.length - 1,
          });
        }
      }
      const hash = createHash("sha256");
      let size = 0;
      const verify = new Transform({
        transform(chunk, _enc, callback) {
          size += chunk.length;
          if (size > entry.size) {
            callback(new Error(`Expanded data exceeds declared size for ${entry.path}`));
            return;
          }
          hash.update(chunk);
          callback(null, chunk);
        },
      });
      const stages = [Readable.from(slices())];
      if (object.encoding === "gzip") stages.push(createGunzip());
      stages.push(verify, createWriteStream(target, { flags: "wx" }));
      await pipeline(stages);
      if (size !== entry.size || hash.digest("hex") !== entry.sha256) {
        throw new Error(`Restored diagnostic file hash mismatch: ${entry.path}`);
      }
      restored.set(entry.object, target);
    }
  } catch (error) {
    await rm(output, { recursive: true, force: true });
    throw error;
  }

  return {
    diagnostic: true,
    partial: true,
    acceptanceEligible: false,
    fullInventoryVerified: false,
    files: targetEntries.length,
    restoredTiers: [...new Set(targetEntries.map(entry => entry.tier))],
    selectedPaths: targetEntries.map(entry => entry.path),
    omittedCount: (manifest.omitted ?? []).length,
    missingCount: (manifest.missing ?? []).length,
    truncated: Boolean(manifest.truncated),
    zipWarnings: manifest.zipWarnings ?? [],
    bundleStatus: {
      packComplete: manifest.packComplete,
      testComplete: manifest.testComplete,
      uploadComplete: manifest.uploadComplete,
      truncated: manifest.truncated,
      policy: manifest.policy,
      errors: manifest.errors,
    },
    identity: manifest.identity,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, ...rest] = process.argv.slice(2);
  if (command === "pack") {
    const [source, dest, identityPath, ...opts] = rest;
    if (!source || !dest || !identityPath) throw new Error("Usage: evidence.mjs pack SOURCE DEST IDENTITY_JSON [--policy tier1-only|tier1+bounded|all]");
    let policy = "tier1+bounded";
    for (let i = 0; i < opts.length; i++) {
      if (opts[i] === "--policy" && opts[i + 1]) policy = opts[++i];
      else throw new Error(`Unknown pack option: ${opts[i]}`);
    }
    const identity = JSON.parse(await readFile(identityPath, "utf8"));
    const manifest = await packDiagnosticEvidence(source, dest, identity, { policy });
    console.log(JSON.stringify({
      diagnostic: true,
      acceptanceEligible: false,
      partial: manifest.partial,
      policy: manifest.policy,
      packComplete: manifest.packComplete,
      truncated: manifest.truncated,
      totals: manifest.totals,
      tierSummary: manifest.tierSummary,
      parts: manifest.parts.map(p => ({ name: p.name, tier: p.tier, size: p.size })),
      zipWarnings: manifest.zipWarnings,
      errors: manifest.errors,
    }, null, 2));
  } else if (command === "restore") {
    const [index, partsDir, output, identityPath, ...opts] = rest;
    if (!index || !partsDir || !output || !identityPath) {
      throw new Error("Usage: evidence.mjs restore INDEX PARTS_DIR OUTPUT_DIR IDENTITY_JSON [--tier TIER ...] [--path EXACT_PATH ...] [--allow-local-unuploaded]");
    }
    const tiers = [];
    const paths = [];
    let requireUploadReceipts = true;
    for (let i = 0; i < opts.length; i++) {
      if (opts[i] === "--tier" && opts[i + 1] && !opts[i + 1].startsWith("--")) tiers.push(opts[++i]);
      else if (opts[i] === "--path" && opts[i + 1] && !opts[i + 1].startsWith("--")) paths.push(opts[++i]);
      else if (opts[i] === "--allow-local-unuploaded") requireUploadReceipts = false;
      else throw new Error(`Unknown restore option: ${opts[i]}`);
    }
    const identity = JSON.parse(await readFile(identityPath, "utf8"));
    const res = await restoreDiagnosticEvidence(index, partsDir, output, identity, { tiers, paths, requireUploadReceipts });
    console.log(JSON.stringify(res, null, 2));
  } else {
    throw new Error("Usage: evidence.mjs <pack|restore> ...");
  }
}
