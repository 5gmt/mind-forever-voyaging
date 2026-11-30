import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { copyFile, lstat, mkdir, open, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";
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
  return /(?:^|\/)(?:trace\.zip|error-context\.md|test-failed-.*\.png|video\.webm)$/.test(path) || /\.webm$/.test(path) ? "diagnostic" : "acceptance";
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
  if (!manifest.uploadComplete || !manifest.testComplete || manifest.errors.length) throw new Error("Evidence incomplete; inspect index and job logs");
}

export async function restoreEvidence(indexPath, partsDir, output, expected, { diagnostic = false } = {}) {
  validateIdentity(expected);
  const manifest = JSON.parse(await readFile(indexPath, "utf8"));
  if (manifest.schema !== 1) throw new Error("Unsupported evidence schema");
  for (const key of identityKeys) if (manifest.identity?.[key] !== expected[key]) throw new Error(`Identity mismatch: ${key}`);
  if (!diagnostic && (!manifest.packComplete || !manifest.uploadComplete || !manifest.testComplete || !completeReport(manifest.report) || manifest.errors.length)) throw new Error("Not complete acceptance evidence");
  const entries = manifest.entries.filter(e => !diagnostic || e.kind === "diagnostic");
  if (!entries.length) throw new Error("No matching evidence files");
  const objects = new Map(manifest.objects.map(o => [o.id, o]));
  const parts = new Map(manifest.parts.map(p => [p.name, p]));
  if (objects.size !== manifest.objects.length || parts.size !== manifest.parts.length) throw new Error("Duplicate objects or parts");
  const paths = new Set(); const needed = new Set();
  for (const entry of entries) {
    safePath(entry.path);
    if (paths.has(entry.path)) throw new Error("Duplicate evidence path");
    paths.add(entry.path);
    const object = objects.get(entry.object);
    if (!object || !shaPattern.test(entry.sha256) || object.sha256 !== entry.sha256 || object.size !== entry.size || object.kind !== entry.kind || !Number.isSafeInteger(entry.size) || entry.size < 0 || !object.slices.length) throw new Error("Invalid evidence object");
    for (const slice of object.slices) {
      const part = parts.get(slice.part);
      if (!part || !part.uploaded || part.kind !== object.kind || !shaPattern.test(part.sha256) || !Number.isSafeInteger(part.size) || part.size <= 0 || part.size > payloadLimit ||
          !Number.isSafeInteger(slice.offset) || slice.offset < 0 || !Number.isSafeInteger(slice.length) || slice.length <= 0 || slice.offset + slice.length > part.size) throw new Error("Missing or invalid payload part");
      safePath(part.file);
      if (basename(part.file) !== part.file) throw new Error("Part file must be a basename");
      needed.add(part.name);
    }
  }
  // Verify all required payload bytes before creating the restoration directory.
  for (const name of needed) {
    const part = parts.get(name);
    const actual = await digestFile(join(partsDir, part.file));
    if (actual.sha256 !== part.sha256 || actual.size !== part.size) throw new Error(`Corrupt or mixed payload: ${name}`);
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
  } catch (error) { await rm(output, { recursive: true, force: true }); throw error; }
  return { files: entries.length, diagnostic, identity: manifest.identity };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, index, parts, output, identity, mode] = process.argv.slice(2);
  if (command !== "restore" || !identity || (mode && mode !== "--diagnostic")) throw new Error("Usage: node scripts/ci-evidence.mjs restore INDEX PARTS_DIR NEW_OUTPUT_DIR EXPECTED_IDENTITY_JSON [--diagnostic]");
  console.log(await restoreEvidence(index, parts, output, JSON.parse(await readFile(identity, "utf8")), { diagnostic: mode === "--diagnostic" }));
}
