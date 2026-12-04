import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { copyFile, lstat, mkdir, open, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { createGunzip, createGzip } from "node:zlib";
import { completeReport } from "./ci-e2e-reporter.mjs";

export const payloadLimit = 192 * 1024 * 1024;
export const archiveLimit = 256 * 1024 * 1024;
export const indexLimit = 16 * 1024 * 1024;
export const maxParts = 9; // Reserve the tenth artifact for the index, including on failure.
const identityKeys = ["repository", "commit", "base", "runId", "runAttempt", "group"];
const shaPattern = /^[a-f0-9]{64}$/;

export function validateIdentity(identity) {
  for (const key of identityKeys) if (typeof identity?.[key] !== "string" || !identity[key]) throw new Error(`Missing identity: ${key}`);
  if (!/^[a-f0-9]{40}$/.test(identity.commit) || !/^[a-f0-9]{40}$/.test(identity.base) ||
      !/^\d+$/.test(identity.runId) || !/^\d+$/.test(identity.runAttempt) ||
      !/^[a-z0-9-]+$/.test(identity.group) || !/^[\w.-]+\/[\w.-]+$/.test(identity.repository)) throw new Error("Invalid evidence identity");
}
export function safePath(path) {
  if (typeof path !== "string" || !path || path.includes("\\") || path.includes("\0") ||
      path.includes(":") || path.split("/").some(p => !p || p === "." || p === "..")) throw new Error(`Unsafe evidence path: ${path}`);
  return path;
}
async function regularFile(path) {
  if (!(await lstat(path)).isFile()) throw new Error(`Not a regular file: ${path}`);
}
export async function digestFile(path) {
  await regularFile(path);
  const hash = createHash("sha256");
  let size = 0;
  for await (const chunk of createReadStream(path)) { hash.update(chunk); size += chunk.length; }
  return { sha256: hash.digest("hex"), size };
}
export async function saveIndex(dir, manifest) {
  let json = JSON.stringify(manifest, null, 2) + "\n";
  if (Buffer.byteLength(json) > indexLimit) {
    // Preserve a small, explicit failure index. Never advertise a truncated inventory as complete.
    Object.assign(manifest, { packComplete: false, testComplete: false, uploadComplete: false,
      indexOverflow: true, report: null, entries: [], objects: [],
      errors: ["Evidence index exceeds 16 MiB; inventory omitted, this is not acceptance evidence"] });
    json = JSON.stringify(manifest, null, 2) + "\n";
  }
  await writeFile(join(dir, "manifest.json.tmp"), json);
  await rename(join(dir, "manifest.json.tmp"), join(dir, "manifest.json"));
}
function kindOf(path) {
  const diagnostic = /(?:^|\/)(?:trace\.zip|error-context\.md|test-failed-.*\.png|test-failed-[^/]+\.json|video\.webm)$/.test(path)
    || /\.webm$/.test(path);
  return diagnostic ? "diagnostic" : "acceptance";
}
async function inventory(root, sub = "") {
  const files = [];
  for (const dirent of (await readdir(join(root, sub), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    const path = safePath(sub ? `${sub}/${dirent.name}` : dirent.name);
    if (dirent.isDirectory()) files.push(...await inventory(root, path));
    else if (dirent.isFile()) files.push({ path, kind: kindOf(path), ...await digestFile(join(root, path)) });
    else throw new Error(`Unsupported evidence entry: ${path}`);
  }
  return files;
}

// One gzip stream per distinct file, concatenated into size-bounded binary parts.
// Slices (part, offset, length) let even one very large trace span several artifacts.
export async function packEvidence(source, dest, identity, { limit = payloadLimit, partCount = maxParts } = {}) {
  validateIdentity(identity);
  if (!Number.isSafeInteger(limit) || limit < 1024 || limit > payloadLimit || !Number.isInteger(partCount) || partCount < 1 || partCount > maxParts) throw new Error("Invalid packing limits");
  source = resolve(source); dest = resolve(dest);
  if (dest === source || dest.startsWith(source + "/")) throw new Error("Bundle must be outside source");
  await mkdir(dest); // Never reuse an earlier execution's bundle.
  const manifest = { schema: 1, identity, packComplete: false, testComplete: false, uploadComplete: false,
    errors: [], report: null, entries: [], objects: [], parts: [], totals: {} };
  let handle;
  let part;
  const finishPart = async () => {
    if (!handle) return;
    await handle.close(); handle = undefined;
    Object.assign(part, await digestFile(join(dest, part.file)));
  };
  try {
    await saveIndex(dest, manifest);
    manifest.entries = await inventory(source);
    try { manifest.report = JSON.parse(await readFile(join(source, "ci-test-report.json"), "utf8")); }
    catch (error) { manifest.errors.push(`Missing or unreadable test report: ${error}`); }
    manifest.testComplete = completeReport(manifest.report);
    const provenance = JSON.parse(await readFile(join(source, "ci-provenance.json"), "utf8"));
    for (const key of identityKeys) if (provenance[key] !== identity[key]) throw new Error(`Provenance mismatch: ${key}`);
    const paths = new Set(manifest.entries.map(e => e.path));
    for (const result of manifest.report?.results ?? []) {
      for (const attachment of result.attachments ?? []) {
        if (!paths.has(attachment.path)) manifest.errors.push(`Missing attachment: ${attachment.path}`);
      }
    }
    const unique = new Map();
    for (const entry of manifest.entries) {
      entry.object = `${entry.kind}-${entry.sha256}`;
      if (!unique.has(entry.object)) unique.set(entry.object, entry);
    }
    manifest.totals = { files: manifest.entries.length, uniqueFiles: unique.size,
      originalBytes: manifest.entries.reduce((n, e) => n + e.size, 0),
      uniqueBytes: [...unique.values()].reduce((n, e) => n + e.size, 0) };
    // Diagnostics get uploaded first if a later acceptance payload exceeds the bound.
    for (const entry of [...unique.values()].sort((a, b) => b.kind.localeCompare(a.kind))) {
      const object = { id: entry.object, sha256: entry.sha256, size: entry.size, kind: entry.kind, slices: [] };
      const input = createReadStream(join(source, entry.path));
      const compressed = input.pipe(createGzip());
      input.on("error", error => compressed.destroy(error));
      const observed = createHash("sha256"); let observedSize = 0;
      input.on("data", chunk => { observed.update(chunk); observedSize += chunk.length; });
      try {
        for await (const chunk of compressed) {
          let offset = 0;
          while (offset < chunk.length) {
            if (!handle || part.size === limit || part.kind !== entry.kind) {
              await finishPart();
              if (manifest.parts.length >= partCount) throw new Error(`Evidence exceeds ${partCount} payload parts; no files silently omitted`);
              const number = String(manifest.parts.length + 1).padStart(2, "0");
              const name = `playwright-${identity.group}-${identity.runId}-${identity.runAttempt}-${entry.kind}-${number}`;
              part = { name, file: `${name}.bin`, kind: entry.kind, size: 0, uploaded: false };
              handle = await open(join(dest, part.file), "wx");
              manifest.parts.push(part);
              // A run-specific header makes identical data from another attempt distinguishable.
              const header = Buffer.from(JSON.stringify({ schema: 1, identity, part: name }) + "\n");
              if (header.length >= limit) throw new Error("Part limit smaller than header");
              await handle.writeFile(header); part.size = header.length;
            }
            const length = Math.min(chunk.length - offset, limit - part.size);
            await handle.writeFile(chunk.subarray(offset, offset + length));
            const last = object.slices.at(-1);
            if (last?.part === part.name) last.length += length;
            else object.slices.push({ part: part.name, offset: part.size, length });
            part.size += length; offset += length;
          }
        }
      } finally { input.destroy(); compressed.destroy(); }
      if (observedSize !== entry.size || observed.digest("hex") !== entry.sha256) throw new Error(`Evidence changed during packing: ${entry.path}`);
      manifest.objects.push(object);
    }
    await finishPart();
    manifest.totals.payloadBytes = manifest.parts.reduce((n, p) => n + p.size, 0);
    manifest.packComplete = true;
  } catch (error) {
    manifest.errors.push(String(error));
  } finally {
    await finishPart();
    await saveIndex(dest, manifest);
  }
  return manifest;
}

// Finalize once all bounded upload steps have run, even when one failed.
// The pinned action returns artifact ID/digest; the actual ZIP size is checked at audit.
export function evidenceStatus(manifest) {
  const uploaded = manifest.parts.filter(part => part.uploaded === true).length;
  return `tests=${manifest.testComplete ? "passed" : "not accepted"}; packing=${manifest.packComplete ? "complete" : "incomplete"}; payload uploads=${uploaded}/${manifest.parts.length}`;
}

export async function recordUploads(dir, manifest, results) {
  for (const [i, part] of manifest.parts.entries()) {
    const step = results[`part_${String(i + 1).padStart(2, "0")}`];
    const id = step?.outputs?.["artifact-id"], digest = step?.outputs?.["artifact-digest"];
    part.uploaded = step?.outcome === "success" && /^\d+$/.test(id ?? "") && shaPattern.test(digest ?? "");
    if (part.uploaded) part.receipt = { id, digest };
    else manifest.errors.push(`Missing or failed upload: ${part.name}`);
  }
  manifest.uploadComplete = manifest.packComplete && manifest.parts.length > 0 && manifest.parts.every(p => p.uploaded);
  await saveIndex(dir, manifest);
  if (!manifest.uploadComplete || !manifest.testComplete || manifest.errors.length) {
    throw new Error(`Evidence incomplete: ${evidenceStatus(manifest)}. ${manifest.errors.join("; ") || "Test report did not satisfy acceptance"}. Inspect index and browser logs.`);
  }
}

function completeBundle(manifest) {
  return manifest.packComplete === true && manifest.uploadComplete === true && manifest.testComplete === true &&
    !manifest.indexOverflow && Array.isArray(manifest.errors) && manifest.errors.length === 0 && completeReport(manifest.report);
}
function uniqueInventory(items, key, label) {
  if (!Array.isArray(items)) throw new Error(`Invalid ${label} inventory`);
  const result = new Map(items.map(item => [item?.[key], item]));
  if (result.size !== items.length || [...result.keys()].some(k => typeof k !== "string" || !k)) throw new Error(`Duplicate or invalid ${label}`);
  return result;
}
function checkStrictInventory(manifest, paths, objects, parts, usedObjects, usedParts) {
  for (const path of ["ci-provenance.json", "ci-test-report.json"]) {
    if (!paths.has(path)) throw new Error(`Missing required metadata: ${path}`);
  }
  for (const result of manifest.report.results) {
    if (!Array.isArray(result.attachments)) throw new Error("Invalid report attachments");
    for (const attachment of result.attachments) {
      if (!paths.has(safePath(attachment.path))) throw new Error(`Missing reported attachment: ${attachment.path}`);
    }
  }
  if (usedObjects.size !== objects.size) throw new Error("Orphaned evidence object");
  if (usedParts.size !== parts.size) throw new Error("Orphaned payload part");
  if (!parts.size || parts.size > maxParts || new Set([...parts.values()].map(p => p.file)).size !== parts.size) throw new Error("Invalid payload count or duplicate file");
  const totals = { files: paths.size, uniqueFiles: objects.size,
    originalBytes: [...paths.values()].reduce((n, e) => n + e.size, 0),
    uniqueBytes: [...objects.values()].reduce((n, o) => n + o.size, 0),
    payloadBytes: [...parts.values()].reduce((n, p) => n + p.size, 0) };
  for (const [key, value] of Object.entries(totals)) {
    if (!Number.isSafeInteger(value) || manifest.totals?.[key] !== value) throw new Error(`Inventory total mismatch: ${key}`);
  }
}
async function payloadStart(path, part, identity) {
  const file = await open(path, "r");
  try {
    const header = Buffer.alloc(Math.min(part.size, 4096));
    const { bytesRead } = await file.read(header, 0, header.length, 0);
    const end = header.subarray(0, bytesRead).indexOf(10);
    if (end < 0) throw new Error("Missing payload header");
    const parsed = JSON.parse(header.subarray(0, end).toString("utf8"));
    if (parsed.schema !== 1 || parsed.part !== part.name || !isDeepStrictEqual(parsed.identity, identity)) throw new Error("Payload header mismatch");
    return end + 1;
  } finally { await file.close(); }
}

export async function restoreEvidence(indexPath, partsDir, output, expected, { diagnostic = false, paths: selection = [] } = {}) {
  validateIdentity(expected);
  if (!Array.isArray(selection) || new Set(selection).size !== selection.length || (selection.length && !diagnostic)) throw new Error("Exact paths require diagnostic mode and cannot repeat");
  selection.forEach(safePath);
  const index = await readFile(indexPath);
  if (index.length > indexLimit) throw new Error("Evidence index exceeds limit");
  const manifest = JSON.parse(index);
  if (manifest.schema !== 1) throw new Error("Unsupported evidence schema");
  for (const key of identityKeys) if (manifest.identity?.[key] !== expected[key]) throw new Error(`Identity mismatch: ${key}`);
  if (!diagnostic && !completeBundle(manifest)) throw new Error("Not complete acceptance evidence");
  const paths = uniqueInventory(manifest.entries, "path", "evidence path");
  const objects = uniqueInventory(manifest.objects, "id", "objects");
  const parts = uniqueInventory(manifest.parts, "name", "parts");
  const entries = selection.length ? selection.map(path => {
    const entry = paths.get(path);
    if (!entry || entry.kind !== "diagnostic") throw new Error(`Missing selected diagnostic path: ${path}`);
    return entry;
  }) : manifest.entries.filter(e => !diagnostic || e.kind === "diagnostic");
  if (!entries.length) throw new Error("No matching evidence files");
  const usedObjects = new Set(), needed = new Set(), ranges = new Map();
  for (const entry of entries) {
    safePath(entry.path);
    const object = objects.get(entry.object);
    if (!object || !["acceptance", "diagnostic"].includes(entry.kind) || kindOf(entry.path) !== entry.kind ||
        !shaPattern.test(entry.sha256) || object.id !== `${entry.kind}-${entry.sha256}` || object.sha256 !== entry.sha256 ||
        object.size !== entry.size || object.kind !== entry.kind || !Number.isSafeInteger(entry.size) || entry.size < 0 ||
        !Array.isArray(object.slices) || !object.slices.length) throw new Error("Invalid evidence object");
    if (usedObjects.has(object.id)) continue; // Deduplicated paths share the same physical byte ranges.
    usedObjects.add(object.id);
    for (const slice of object.slices) {
      const part = parts.get(slice.part);
      if (!part || part.uploaded !== true || !/^[1-9]\d*$/.test(part.receipt?.id ?? "") || !shaPattern.test(part.receipt?.digest ?? "") || part.kind !== object.kind || !shaPattern.test(part.sha256) || !Number.isSafeInteger(part.size) || part.size <= 0 || part.size > payloadLimit ||
          !Number.isSafeInteger(slice.offset) || slice.offset < 0 || !Number.isSafeInteger(slice.length) || slice.length <= 0 || slice.offset + slice.length > part.size) throw new Error("Missing or invalid payload part");
      safePath(part.file);
      if (basename(part.file) !== part.file) throw new Error("Part file must be a basename");
      needed.add(part.name);
      if (!ranges.has(part.name)) ranges.set(part.name, []);
      ranges.get(part.name).push(slice);
    }
  }
  if (!diagnostic) checkStrictInventory(manifest, paths, objects, parts, usedObjects, needed);
  // Full mode covers every declared object/part; diagnostic mode covers only explicit selection.
  for (const name of needed) {
    const part = parts.get(name), path = join(partsDir, part.file);
    const actual = await digestFile(path);
    if (actual.sha256 !== part.sha256 || actual.size !== part.size) throw new Error(`Corrupt or mixed payload: ${name}`);
    let end = await payloadStart(path, part, manifest.identity);
    for (const slice of ranges.get(name).sort((a, b) => a.offset - b.offset)) {
      if (slice.offset < end || (!diagnostic && slice.offset !== end)) throw new Error("Overlapping or unreferenced payload bytes");
      end = slice.offset + slice.length;
    }
    if (!diagnostic && end !== part.size) throw new Error("Unreferenced payload bytes");
  }
  await mkdir(output); // Refuse existing directories, including symlinks, to prevent mixed runs.
  try {
    const restored = new Map();
    for (const entry of entries) {
      const target = join(output, entry.path);
      await mkdir(dirname(target), { recursive: true });
      if (restored.has(entry.object)) { await copyFile(restored.get(entry.object), target); continue; }
      const object = objects.get(entry.object);
      async function* slices() {
        for (const slice of object.slices) yield* createReadStream(join(partsDir, parts.get(slice.part).file), { start: slice.offset, end: slice.offset + slice.length - 1 });
      }
      const hash = createHash("sha256"); let size = 0;
      const verify = new Transform({ transform(chunk, encoding, callback) {
        size += chunk.length;
        if (size > entry.size) { callback(new Error("Expanded data exceeds declared size")); return; }
        hash.update(chunk); callback(null, chunk);
      } });
      await pipeline(Readable.from(slices()), createGunzip(), verify, createWriteStream(target, { flags: "wx" }));
      if (size !== entry.size || hash.digest("hex") !== entry.sha256) throw new Error(`Restored file hash mismatch: ${entry.path}`);
      restored.set(entry.object, target);
    }
    if (!diagnostic) {
      const provenance = JSON.parse(await readFile(join(output, "ci-provenance.json"), "utf8"));
      if (!isDeepStrictEqual(provenance, manifest.identity)) throw new Error("Restored provenance mismatch");
      const report = JSON.parse(await readFile(join(output, "ci-test-report.json"), "utf8"));
      if (!isDeepStrictEqual(report, manifest.report)) throw new Error("Restored report mismatch");
    }
  } catch (error) { await rm(output, { recursive: true, force: true }); throw error; }
  return { files: entries.length, diagnostic, partial: diagnostic, selectedPaths: entries.map(e => e.path), fullInventoryVerified: !diagnostic,
    bundleStatus: { packComplete: manifest.packComplete, testComplete: manifest.testComplete,
      uploadComplete: manifest.uploadComplete, errors: manifest.errors }, identity: manifest.identity };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, index, parts, output, identity, ...options] = process.argv.slice(2);
  const usage = "Usage: node scripts/ci-evidence.mjs restore INDEX PARTS_DIR NEW_OUTPUT_DIR EXPECTED_IDENTITY_JSON [--diagnostic [--path EXACT_PATH ...]]";
  if (command !== "restore" || !identity) throw new Error(usage);
  let diagnostic = false;
  const paths = [];
  for (let i = 0; i < options.length; i++) {
    if (options[i] === "--diagnostic" && !diagnostic) diagnostic = true;
    else if (options[i] === "--path" && options[i + 1] && !options[i + 1].startsWith("--")) paths.push(options[++i]);
    else throw new Error(usage);
  }
  console.log(JSON.stringify(await restoreEvidence(index, parts, output, JSON.parse(await readFile(identity, "utf8")), { diagnostic, paths }), null, 2));
}
