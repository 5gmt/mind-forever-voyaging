import { createHash } from "node:crypto";
import { constants, createReadStream, createWriteStream } from "node:fs";
import {
  appendFile,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";
import { createGunzip, createGzip } from "node:zlib";
import {
  assertIdentityMatchesExpected,
  assertIndependentExpectedIdentityPath,
  assertPartHeaderIdentityMatches,
  assertSafeToken,
  buildPartHeaderIdentity,
  diagnosticMode,
  diagnosticProvenanceFileName,
  hasControlChar,
  isPlainObject,
  loadDiagnosticProvenance,
  resolveTraceTierSpec,
  validateDiagnosticIdentity,
  validateExpectedIdentity,
  validatePartHeaderIdentity,
} from "./identity.mjs";
import {
  assertValidDiagnosticReportShape,
  diagnosticReportFileName,
  diagnosticReportSchema,
  diagnosticVerdicts,
  evaluateDiagnosticReport,
  loadDiagnosticReport,
  notAcceptanceReason,
  packOutcomes,
  playwrightStatuses,
  refCheckOutcomes,
  reportPhases,
  testOutcomes,
  uploadOutcomes,
} from "./reporter.mjs";
import { diagnosticStateSchema, maxTier1StateBytes } from "./state-capture.mjs";
import {
  assertSafeArtifactFileName,
  justifyOuterZipOverhead,
  screenZipEocd,
  verifyAndExtractSingleFileZip,
} from "./zip.mjs";

export const MiB = 1024 * 1024;
export const diagnosticEvidenceSchema = "ci-diagnostic-evidence-v1";
export const diagnosticPartHeaderSchema = "ci-diagnostic-part-header-v1";
export const maxPartHeaderBytes = 2560;

export const tierOrder = Object.freeze([
  "tier1-triage",
  "tier2-bounded-trace",
  "tier3-full-trace",
  "other-attachments",
]);
export const packableTiers = Object.freeze(["tier1-triage", "tier2-bounded-trace"]);
export const tierSlugs = Object.freeze({
  "tier1-triage": "triage",
  "tier2-bounded-trace": "bounded",
  "tier3-full-trace": "trace",
  "other-attachments": "attachments",
});

export const remoteProfileLimits = Object.freeze({
  maxTier1PayloadBytes: 16 * MiB,
  maxTotalPayloadBytes: 44 * MiB,
  maxFinalIndexBytes: 1 * MiB,
  maxParts: 3,
  maxIndexArtifacts: 1,
  maxOuterZipOverheadPerArtifactBytes: 1 * MiB,
  maxReservedTransportBytes: 49 * MiB,
  maxActualZipTotalBytes: 50 * MiB,
  retentionDays: 1,
});

const sha256Pattern = /^[a-f0-9]{64}$/;
const apiDigestPattern = /^sha256:([a-f0-9]{64})$/;
const positiveIntStringPattern = /^[1-9]\d*$/;
const signalPattern = /^SIG[A-Z0-9]+$/;
const allowedPackPolicies = new Set(["tier1-only", "tier1+bounded"]);
const allowedStepOutcomes = new Set(["success", "failure", "cancelled", "skipped"]);
const requiredLimitKeys = [
  "maxTier1PayloadBytes",
  "maxTotalPayloadBytes",
  "maxPartBytes",
  "maxFinalIndexBytes",
  "maxParts",
  "maxIndexArtifacts",
  "maxOuterZipOverheadPerArtifactBytes",
  "maxReservedTransportBytes",
  "maxActualZipTotalBytes",
  "retentionDays",
];

function isWithinOrEqualPath(candidatePath, rootPath) {
  const rel = relative(rootPath, candidatePath);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

export function safeDiagnosticPath(value, label = "diagnostic path") {
  if (
    typeof value !== "string" ||
    !value ||
    hasControlChar(value) ||
    value.includes("\\") ||
    value.includes(":") ||
    value.startsWith("/")
  ) {
    throw new Error(`Unsafe ${label}: ${String(value)}`);
  }
  const segments = value.split("/");
  if (segments.some(segment => !segment || segment === "." || segment === "..")) {
    throw new Error(`Unsafe ${label} segments: ${value}`);
  }
  return value;
}

export function safePartBasename(value, label = "part file") {
  return assertSafeArtifactFileName(value, label);
}

export function resolveEffectiveLimits(overrides = {}) {
  if (overrides !== undefined && overrides !== null && !isPlainObject(overrides)) {
    throw new Error("Diagnostic limits overrides must be a plain object");
  }
  const cfg = overrides ?? {};
  const allowedKeys = new Set(requiredLimitKeys);
  for (const key of Object.keys(cfg)) {
    if (!allowedKeys.has(key)) {
      throw new Error(`Unknown diagnostic limit override: ${key}`);
    }
  }
  if (cfg.maxIndexArtifacts !== undefined && cfg.maxIndexArtifacts !== remoteProfileLimits.maxIndexArtifacts) {
    throw new Error(`Invalid maxIndexArtifacts: must strictly be ${remoteProfileLimits.maxIndexArtifacts}`);
  }
  if (cfg.retentionDays !== undefined && cfg.retentionDays !== remoteProfileLimits.retentionDays) {
    throw new Error(`Invalid retentionDays: must strictly be ${remoteProfileLimits.retentionDays}`);
  }

  const pickInt = (key, min, max, fallback) => {
    const val = cfg[key] === undefined ? fallback : cfg[key];
    if (!Number.isSafeInteger(val) || val < min || val > max) {
      throw new Error(`Invalid ${key}: must be an integer in [${min}, ${max}], got ${String(val)}`);
    }
    return val;
  };

  const maxTier1PayloadBytes = pickInt(
    "maxTier1PayloadBytes",
    1024,
    remoteProfileLimits.maxTier1PayloadBytes,
    remoteProfileLimits.maxTier1PayloadBytes,
  );
  const maxTotalPayloadBytes = pickInt(
    "maxTotalPayloadBytes",
    1024,
    remoteProfileLimits.maxTotalPayloadBytes,
    remoteProfileLimits.maxTotalPayloadBytes,
  );
  if (maxTier1PayloadBytes > maxTotalPayloadBytes) {
    throw new Error(
      `maxTier1PayloadBytes (${maxTier1PayloadBytes}) cannot exceed maxTotalPayloadBytes (${maxTotalPayloadBytes})`,
    );
  }
  const maxPartBytes = pickInt("maxPartBytes", 1024, maxTotalPayloadBytes, maxTotalPayloadBytes);
  const maxFinalIndexBytes = pickInt(
    "maxFinalIndexBytes",
    512,
    remoteProfileLimits.maxFinalIndexBytes,
    remoteProfileLimits.maxFinalIndexBytes,
  );
  const maxParts = pickInt("maxParts", 1, remoteProfileLimits.maxParts, remoteProfileLimits.maxParts);
  const maxOuterZipOverheadPerArtifactBytes = pickInt(
    "maxOuterZipOverheadPerArtifactBytes",
    256,
    remoteProfileLimits.maxOuterZipOverheadPerArtifactBytes,
    remoteProfileLimits.maxOuterZipOverheadPerArtifactBytes,
  );
  const maxActualZipTotalBytes = pickInt(
    "maxActualZipTotalBytes",
    2048,
    remoteProfileLimits.maxActualZipTotalBytes,
    remoteProfileLimits.maxActualZipTotalBytes,
  );
  const maxReservedTransportBytes = pickInt(
    "maxReservedTransportBytes",
    1024,
    remoteProfileLimits.maxReservedTransportBytes,
    remoteProfileLimits.maxReservedTransportBytes,
  );
  if (maxReservedTransportBytes >= maxActualZipTotalBytes) {
    throw new Error(
      `maxReservedTransportBytes (${maxReservedTransportBytes}) must be strictly less than maxActualZipTotalBytes (${maxActualZipTotalBytes})`,
    );
  }

  return Object.freeze({
    maxTier1PayloadBytes,
    maxTotalPayloadBytes,
    maxPartBytes,
    maxFinalIndexBytes,
    maxParts,
    maxIndexArtifacts: remoteProfileLimits.maxIndexArtifacts,
    maxOuterZipOverheadPerArtifactBytes,
    maxReservedTransportBytes,
    maxActualZipTotalBytes,
    retentionDays: remoteProfileLimits.retentionDays,
  });
}

function reconcileDiagnosticLimits(manifestLimits, callerLimitOverrides) {
  if (!isPlainObject(manifestLimits)) {
    throw new Error("Diagnostic manifest missing required limits object");
  }
  for (const key of requiredLimitKeys) {
    if (!Object.hasOwn(manifestLimits, key)) {
      throw new Error(`Diagnostic manifest.limits missing required key: ${key}`);
    }
  }
  const declaredLimits = resolveEffectiveLimits(manifestLimits);
  const callerLimits = resolveEffectiveLimits(callerLimitOverrides);
  const maxTotalPayloadBytes = Math.min(declaredLimits.maxTotalPayloadBytes, callerLimits.maxTotalPayloadBytes);
  const maxTier1PayloadBytes = Math.min(
    declaredLimits.maxTier1PayloadBytes,
    callerLimits.maxTier1PayloadBytes,
    maxTotalPayloadBytes,
  );
  const maxPartBytes = Math.min(declaredLimits.maxPartBytes, callerLimits.maxPartBytes, maxTotalPayloadBytes);
  const maxFinalIndexBytes = Math.min(declaredLimits.maxFinalIndexBytes, callerLimits.maxFinalIndexBytes);
  const maxParts = Math.min(declaredLimits.maxParts, callerLimits.maxParts);
  const maxOuterZipOverheadPerArtifactBytes = Math.min(
    declaredLimits.maxOuterZipOverheadPerArtifactBytes,
    callerLimits.maxOuterZipOverheadPerArtifactBytes,
  );
  const maxReservedTransportBytes = Math.min(
    declaredLimits.maxReservedTransportBytes,
    callerLimits.maxReservedTransportBytes,
  );
  const maxActualZipTotalBytes = Math.min(
    declaredLimits.maxActualZipTotalBytes,
    callerLimits.maxActualZipTotalBytes,
  );
  if (maxReservedTransportBytes >= maxActualZipTotalBytes) {
    throw new Error(
      `Reconciled reserved limit (${maxReservedTransportBytes}) must be < actual ZIP limit (${maxActualZipTotalBytes})`,
    );
  }
  return {
    declaredLimits,
    callerLimits,
    effectiveLimits: Object.freeze({
      maxTier1PayloadBytes,
      maxTotalPayloadBytes,
      maxPartBytes,
      maxFinalIndexBytes,
      maxParts,
      maxIndexArtifacts: remoteProfileLimits.maxIndexArtifacts,
      maxOuterZipOverheadPerArtifactBytes,
      maxReservedTransportBytes,
      maxActualZipTotalBytes,
      retentionDays: remoteProfileLimits.retentionDays,
    }),
  };
}

function artifactRunPrefix(identity) {
  const runToken = String(identity.runId)
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, "-")
    .slice(0, 48);
  const digest8 = identity.selectionDigest.slice(0, 8);
  return `diag-${runToken}-${identity.runAttempt}-${digest8}`;
}

export function expectedIndexArtifactName(identity) {
  validateDiagnosticIdentity(identity, "identity");
  return assertSafeArtifactFileName(`${artifactRunPrefix(identity)}-index`, "index artifact name");
}

export function expectedPartArtifactName(identity, tier, partSlot) {
  validateDiagnosticIdentity(identity, "identity");
  if (!packableTiers.includes(tier)) {
    throw new Error(`Invalid packable tier for part artifact: ${String(tier)}`);
  }
  if (!Number.isSafeInteger(partSlot) || partSlot < 1 || partSlot > remoteProfileLimits.maxParts) {
    throw new Error(`Invalid diagnostic part slot: ${String(partSlot)}`);
  }
  const slug = tierSlugs[tier];
  const nn = String(partSlot).padStart(2, "0");
  return assertSafeArtifactFileName(`${artifactRunPrefix(identity)}-${slug}-${nn}`, "part artifact name");
}

export function shouldCompressDiagnosticPath(path) {
  return !/\.(?:zip|png|webm|jpe?g|webp|gz|br|zst)$/i.test(path);
}

function isTraceOrArchiveOrVideo(path, contentType = "") {
  const lowerPath = path.toLowerCase();
  const lowerType = String(contentType ?? "").toLowerCase();
  return (
    lowerPath.endsWith(".zip") ||
    lowerPath.endsWith(".webm") ||
    lowerType === "application/zip" ||
    lowerType.startsWith("video/")
  );
}

function isAttachmentCopyPath(path) {
  const segments = path.split("/");
  return segments.includes("attachments") || segments.includes("data");
}

function extractCheckpointStemFromBase(fileName) {
  const testFailedMatch = /^test-failed-(.+)\.(?:json|png|txt)$/i.exec(fileName);
  if (testFailedMatch) {
    const stem = testFailedMatch[1];
    return /^\d+$/.test(stem) ? null : stem;
  }
  if (/^(?:error-context\.md|diagnostic-state[^/]*\.json|[^/]+-runtime-observations\.json)$/i.test(fileName)) {
    return null;
  }
  const axMatch = /^(.+)-accessibility\.txt$/i.exec(fileName);
  if (axMatch) return axMatch[1];
  const checkpointMatch = /^(.+)\.(?:json|png|txt)$/i.exec(fileName);
  if (checkpointMatch) return checkpointMatch[1];
  return null;
}

export function collectFailedTriageContext(report, diskPaths = []) {
  const failedCaseDirs = new Set();
  const failedAttachmentPaths = new Set();
  const failedCheckpointStemsByDir = new Map();
  const rootCheckpointStems = new Set();

  const addStem = (caseDir, stem) => {
    if (!stem) return;
    if (!caseDir) {
      rootCheckpointStems.add(stem);
      return;
    }
    if (!failedCheckpointStemsByDir.has(caseDir)) {
      failedCheckpointStemsByDir.set(caseDir, new Set());
    }
    failedCheckpointStemsByDir.get(caseDir).add(stem);
  };

  for (const result of report?.results ?? []) {
    const isFailed =
      result?.status !== "passed" ||
      result?.expectedStatus !== "passed" ||
      (Array.isArray(result?.errors) && result.errors.length > 0);
    if (!isFailed) continue;

    let lastCheckpointStem = null;
    let lastCheckpointDir = null;
    for (const attachment of result.attachments ?? []) {
      const attPath = typeof attachment?.path === "string" ? attachment.path : "";
      if (!attPath) continue;
      safeDiagnosticPath(attPath, "report attachment path");
      const slash = attPath.indexOf("/");
      const caseDir = slash > 0 ? attPath.slice(0, slash) : null;
      if (caseDir) failedCaseDirs.add(caseDir);

      if (isTraceOrArchiveOrVideo(attPath, attachment.contentType)) continue;

      const base = basename(attPath);
      const name = String(attachment.name ?? "");
      const testFailedMatch = /^test-failed-(.+)\.(?:json|png|txt)$/i.exec(base);
      if (testFailedMatch) {
        failedAttachmentPaths.add(attPath);
        if (!/^\d+$/.test(testFailedMatch[1])) {
          addStem(caseDir, testFailedMatch[1]);
        }
        continue;
      }
      if (
        /^(?:error-context\.md|diagnostic-state[^/]*\.json|[^/]+-runtime-observations\.json|[^/]+-accessibility\.txt)$/i.test(base) ||
        /(?:test-failed-|runtime-observations|diagnostic-state|error-context|accessibility)/i.test(name)
      ) {
        failedAttachmentPaths.add(attPath);
      }

      if (!isAttachmentCopyPath(attPath)) {
        const stem = extractCheckpointStemFromBase(base);
        if (stem) {
          lastCheckpointStem = stem;
          lastCheckpointDir = caseDir;
        }
      }
    }
    if (lastCheckpointStem) {
      addStem(lastCheckpointDir, lastCheckpointStem);
    }
  }

  for (const relPath of diskPaths) {
    const slash = relPath.indexOf("/");
    if (slash <= 0) continue;
    const caseDir = relPath.slice(0, slash);
    const rest = relPath.slice(slash + 1);
    if (
      !rest.includes("/") &&
      /^(?:test-failed-[^/]+\.(?:json|png|txt)|error-context\.md|diagnostic-state[^/]*\.json)$/i.test(rest)
    ) {
      failedCaseDirs.add(caseDir);
      const match = /^test-failed-(.+)\.(?:json|png|txt)$/i.exec(rest);
      if (match && !/^\d+$/.test(match[1])) {
        addStem(caseDir, match[1]);
      }
    }
  }

  return {
    failedCaseDirs,
    failedAttachmentPaths,
    failedCheckpointStemsByDir,
    rootCheckpointStems,
  };
}

function classifySingleFilePass1(filePath, context, traceTier) {
  if (filePath === diagnosticProvenanceFileName || filePath === diagnosticReportFileName) {
    return "tier1-triage";
  }

  const base = basename(filePath);
  const slash = filePath.indexOf("/");
  const caseDir = slash > 0 ? filePath.slice(0, slash) : null;

  // Hard Tier-1 boundary: no archive/trace (.zip) or video (.webm) can EVER enter Tier-1.
  if (filePath.toLowerCase().endsWith(".zip")) {
    if (/(?:^|\/)(?:trace-(?:lite|screens)|bounded-trace)\.zip$/i.test(filePath)) {
      return "tier2-bounded-trace";
    }
    if (/(?:^|\/)trace\.zip$/i.test(filePath)) {
      return traceTier === "tier2-lite" || traceTier === "tier2-screens"
        ? "tier2-bounded-trace"
        : "tier3-full-trace";
    }
    return "tier3-full-trace";
  }
  if (filePath.toLowerCase().endsWith(".webm")) {
    return "tier3-full-trace";
  }

  // Named failure triage files anywhere in a test case dir or root.
  if (
    /^(?:error-context\.md|test-failed-[^/]+\.(?:json|png|txt)|diagnostic-state[^/]*\.json)$/i.test(base) &&
    !isAttachmentCopyPath(filePath)
  ) {
    return "tier1-triage";
  }

  if (context.failedAttachmentPaths.has(filePath)) {
    return "tier1-triage";
  }

  const inFailedDir = caseDir !== null && context.failedCaseDirs.has(caseDir);
  if ((inFailedDir || caseDir === null) && !isAttachmentCopyPath(filePath)) {
    if (/^(?:[^/]+-runtime-observations\.json|[^/]+-accessibility\.txt)$/i.test(base)) {
      return "tier1-triage";
    }
    const stems = caseDir ? context.failedCheckpointStemsByDir.get(caseDir) : context.rootCheckpointStems;
    if (stems && stems.size > 0) {
      const stem = extractCheckpointStemFromBase(base);
      if (stem && stems.has(stem)) {
        return "tier1-triage";
      }
    }
  }

  return "other-attachments";
}

export function classifyDiagnosticFiles(files, report, identity) {
  validateDiagnosticIdentity(identity, "identity");
  const tierSpec = resolveTraceTierSpec(identity.traceTier);
  if (!allowedPackPolicies.has(tierSpec.packPolicy)) {
    throw new Error(`Unsupported diagnostic packPolicy for D2: ${tierSpec.packPolicy}`);
  }

  const diskPaths = files.map(file => file.path);
  const context = collectFailedTriageContext(report, diskPaths);
  const tier1HashesByScope = new Map();
  const tier2ZipHashesByScope = new Map();

  const scopeKeyFor = filePath => {
    const slash = filePath.indexOf("/");
    return slash > 0 ? filePath.slice(0, slash) : "";
  };

  const pass1 = files.map(file => {
    const tier = classifySingleFilePass1(file.path, context, identity.traceTier);
    const scope = scopeKeyFor(file.path);
    if (tier === "tier1-triage" && !isTraceOrArchiveOrVideo(file.path)) {
      if (!tier1HashesByScope.has(scope)) tier1HashesByScope.set(scope, new Set());
      tier1HashesByScope.get(scope).add(file.sha256);
    } else if (tier === "tier2-bounded-trace" && file.path.toLowerCase().endsWith(".zip")) {
      if (!tier2ZipHashesByScope.has(scope)) tier2ZipHashesByScope.set(scope, new Set());
      tier2ZipHashesByScope.get(scope).add(file.sha256);
    }
    return { ...file, tier };
  });

  // Pass 2: promote hashed Playwright attachment copies sharing identical content in the same case dir
  // (or root attachments/) to the corresponding tier, keeping trace/video strictly excluded from Tier-1.
  return pass1.map(file => {
    if (file.tier !== "other-attachments") return file;
    const scope = scopeKeyFor(file.path);
    if (
      !isTraceOrArchiveOrVideo(file.path) &&
      (isAttachmentCopyPath(file.path) || context.failedAttachmentPaths.has(file.path))
    ) {
      const scopeHashes = tier1HashesByScope.get(scope);
      const rootHashes = tier1HashesByScope.get("");
      if (scopeHashes?.has(file.sha256) || (scope === "attachments" && [...tier1HashesByScope.values()].some(s => s.has(file.sha256))) || rootHashes?.has(file.sha256)) {
        return { ...file, tier: "tier1-triage" };
      }
    }
    if (file.path.toLowerCase().endsWith(".zip") && isAttachmentCopyPath(file.path)) {
      const scopeHashes = tier2ZipHashesByScope.get(scope);
      if (scopeHashes?.has(file.sha256)) {
        return { ...file, tier: "tier2-bounded-trace" };
      }
    }
    return file;
  });
}

export function tierAllowedByPackPolicy(tier, packPolicy) {
  if (!allowedPackPolicies.has(packPolicy)) {
    throw new Error(`Unsupported diagnostic packPolicy: ${String(packPolicy)}`);
  }
  if (tier === "tier1-triage") return true;
  if (tier === "tier2-bounded-trace") return packPolicy === "tier1+bounded";
  return false;
}

async function digestRegularFile(filePath, label = "file") {
  const info = await lstat(filePath);
  if (!info.isFile()) {
    throw new Error(`Unsupported or symlinked ${label}: ${filePath}`);
  }
  const hash = createHash("sha256");
  let size = 0;
  for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk);
    size += chunk.length;
  }
  return { size, sha256: hash.digest("hex") };
}

async function collectSourceFiles(root, sub = "") {
  const dirPath = join(root, sub);
  const dirents = (await readdir(dirPath, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
  const files = [];
  for (const dirent of dirents) {
    const relPath = safeDiagnosticPath(sub ? `${sub}/${dirent.name}` : dirent.name, "source entry");
    const absPath = join(root, relPath);
    const stat = await lstat(absPath);
    if (stat.isSymbolicLink()) {
      throw new Error(`Symlink disallowed in diagnostic source: ${relPath}`);
    }
    if (stat.isDirectory()) {
      files.push(...(await collectSourceFiles(root, relPath)));
    } else if (stat.isFile()) {
      const { size, sha256 } = await digestRegularFile(absPath, "diagnostic source file");
      files.push({ path: relPath, size, sha256 });
    } else {
      throw new Error(`Unsupported non-regular file in diagnostic source: ${relPath}`);
    }
  }
  return files;
}

function tier1Priority(filePath) {
  if (filePath === diagnosticProvenanceFileName) return 0;
  if (filePath === diagnosticReportFileName) return 1;
  if (/(?:^|\/)error-context\.md$/i.test(filePath)) return 2;
  if (/(?:^|\/)diagnostic-state[^/]*\.json$/i.test(filePath)) return 3;
  if (/(?:^|\/)[^/]+-runtime-observations\.json$/i.test(filePath)) return 4;
  if (/(?:^|\/)test-failed-[^/]+\.(?:json|txt)$/i.test(filePath)) return 5;
  if (/(?:^|\/)[^/]+-accessibility\.txt$/i.test(filePath)) return 6;
  if (/(?:^|\/)test-failed-[^/]+\.png$/i.test(filePath)) return 7;
  if (!isAttachmentCopyPath(filePath)) return 8;
  return 9;
}

function recomputeManifestTotals(manifest, limits, { preserveObserved = false } = {}) {
  const prevObservedFiles = manifest.totals?.observedFiles ?? 0;
  const prevObservedBytes = manifest.totals?.observedBytes ?? 0;
  const entries = manifest.entries ?? [];
  const objects = manifest.objects ?? [];
  const parts = manifest.parts ?? [];
  const omitted = manifest.omitted ?? [];
  const missing = manifest.missing ?? [];

  const tier1PayloadBytes = parts.filter(p => p.tier === "tier1-triage").reduce((sum, p) => sum + p.size, 0);
  const tier2PayloadBytes = parts.filter(p => p.tier === "tier2-bounded-trace").reduce((sum, p) => sum + p.size, 0);
  const payloadBytes = tier1PayloadBytes + tier2PayloadBytes;
  const reservedOuterZipOverheadBytes =
    (parts.length + 1) * limits.maxOuterZipOverheadPerArtifactBytes;
  const reservedTransportBytes =
    payloadBytes + limits.maxFinalIndexBytes + reservedOuterZipOverheadBytes;

  manifest.totals = {
    observedFiles: preserveObserved
      ? prevObservedFiles
      : entries.length + omitted.length,
    observedBytes: preserveObserved
      ? prevObservedBytes
      : entries.reduce((sum, e) => sum + e.size, 0) + omitted.reduce((sum, o) => sum + o.size, 0),
    packedFiles: entries.length,
    uniquePackedFiles: objects.length,
    packedOriginalBytes: entries.reduce((sum, e) => sum + e.size, 0),
    tier1PayloadBytes,
    tier2PayloadBytes,
    payloadBytes,
    omittedFiles: omitted.length,
    missingFiles: missing.length,
    reservedFinalIndexBytes: limits.maxFinalIndexBytes,
    reservedOuterZipOverheadBytes,
    reservedTransportBytes,
    maxActualZipTotalBytes: limits.maxActualZipTotalBytes,
    actualZipBytes: manifest.totals?.actualZipBytes ?? null,
  };
}

export async function saveBoundedDiagnosticIndex(
  destDir,
  manifest,
  limits,
  { reserveReceiptHeadroom = false } = {},
) {
  const reservedHeadroom = reserveReceiptHeadroom
    ? Math.min((manifest.parts?.length ?? 0) * 512 + 512, Math.floor(limits.maxFinalIndexBytes * 0.25))
    : 0;
  const allowedBytes = Math.max(0, limits.maxFinalIndexBytes - reservedHeadroom);

  const serialize = obj => JSON.stringify(obj, null, 2) + "\n";
  const serializeCompact = obj => JSON.stringify(obj) + "\n";

  let json = serialize(manifest);
  if (Buffer.byteLength(json, "utf8") <= allowedBytes) {
    const tmpPath = join(destDir, "manifest.json.tmp");
    const finalPath = join(destDir, "manifest.json");
    await writeFile(tmpPath, json, "utf8");
    await rename(tmpPath, finalPath);
    return {
      indexPath: finalPath,
      bytes: Buffer.byteLength(json, "utf8"),
      sha256: createHash("sha256").update(json, "utf8").digest("hex"),
      truncated: Boolean(manifest.indexTruncated),
      overflow: Boolean(manifest.indexOverflow),
    };
  }

  // Budget exceeded: preserve mandatory identity + verification metadata + receipts + Tier-1 salvage first.
  const msg = `Diagnostic index exceeds ${limits.maxFinalIndexBytes} bytes (reserved headroom=${reservedHeadroom}, allowed=${allowedBytes})`;
  if (!manifest.errors.includes(msg)) manifest.errors.push(msg);
  manifest.packComplete = false;
  manifest.uploadComplete = false;
  manifest.budgetExceeded = true;
  manifest.indexTruncated = true;
  manifest.truncatedInventoryOmitted = true;
  manifest.partial = true;

  // Shed non-essential diagnostic annotations while keeping Tier-1 entries/objects for salvage.
  manifest.eocdScreening = [];
  manifest.captureDiagnostics = [];
  manifest.omitted = [];
  manifest.missing = [];
  if (manifest.reportSummary && Array.isArray(manifest.reportSummary.reportedAttachments)) {
    manifest.reportSummary = { ...manifest.reportSummary, reportedAttachments: [] };
  }
  const tier1Entries = (manifest.entries ?? []).filter(e => e.tier === "tier1-triage");
  const tier1ObjectIds = new Set(tier1Entries.map(e => e.object));
  manifest.entries = tier1Entries;
  manifest.objects = (manifest.objects ?? []).filter(o => tier1ObjectIds.has(o.id));

  if (reserveReceiptHeadroom) {
    // Pre-upload: discard dropped Tier-2 part files so orphaned parts are never emitted for upload.
    const referencedParts = new Set();
    for (const obj of manifest.objects) {
      for (const sl of obj.slices ?? []) {
        referencedParts.add(sl.part);
      }
    }
    const keptParts = [];
    for (const part of manifest.parts ?? []) {
      if (part.tier === "tier1-triage" && referencedParts.has(part.name)) {
        keptParts.push(part);
      } else {
        await rm(join(destDir, part.file), { force: true }).catch(() => {});
      }
    }
    manifest.parts = keptParts;
  }

  recomputeManifestTotals(manifest, limits, { preserveObserved: true });
  manifest.outcomes = {
    ...manifest.outcomes,
    pack: manifest.parts?.length ? "incomplete" : "failed",
    upload: reserveReceiptHeadroom
      ? manifest.outcomes?.upload ?? "not-run"
      : manifest.parts?.some(p => p.uploaded)
        ? "incomplete"
        : "failed",
  };
  if (reserveReceiptHeadroom) {
    manifest.uploadAllowed =
      manifest.parts.length > 0 &&
      manifest.entries.length > 0 &&
      manifest.totals.reservedTransportBytes <= limits.maxReservedTransportBytes &&
      manifest.totals.reservedTransportBytes < limits.maxActualZipTotalBytes;
  } else if (manifest.entries.length === 0) {
    manifest.uploadAllowed = false;
  }

  json = serialize(manifest);
  if (Buffer.byteLength(json, "utf8") > allowedBytes) {
    json = serializeCompact(manifest);
  }

  // If even Tier-1 inventory exceeds budget (or zero Tier-1 entries fit), emit explicit non-restorable overflow index.
  if (Buffer.byteLength(json, "utf8") > allowedBytes || manifest.entries.length === 0) {
    manifest.indexOverflow = true;
    manifest.uploadAllowed = false;
    manifest.packComplete = false;
    manifest.uploadComplete = false;
    manifest.partial = true;
    manifest.entries = [];
    manifest.objects = [];
    if (reserveReceiptHeadroom) {
      for (const part of manifest.parts ?? []) {
        await rm(join(destDir, part.file), { force: true }).catch(() => {});
      }
      manifest.parts = [];
      manifest.outcomes = { ...manifest.outcomes, pack: "failed", upload: "not-run" };
    }
    recomputeManifestTotals(manifest, limits, { preserveObserved: true });
    manifest.errors = [msg, ...manifest.errors.slice(0, 4).map(err => String(err).slice(0, 200))];
    json = serialize(manifest);
    if (Buffer.byteLength(json, "utf8") > allowedBytes) {
      json = serializeCompact(manifest);
    }
    if (Buffer.byteLength(json, "utf8") > allowedBytes) {
      manifest.errors = [msg.slice(0, 160)];
      json = serializeCompact(manifest);
    }
  }

  const finalBytes = Buffer.byteLength(json, "utf8");
  if (finalBytes > allowedBytes) {
    manifest.uploadAllowed = false;
    throw new Error(
      `Diagnostic index (${finalBytes} B) cannot fit within allowed index bytes (${allowedBytes} B, maxFinalIndexBytes=${limits.maxFinalIndexBytes} B, reservedHeadroom=${reservedHeadroom} B)`,
    );
  }

  const tmpPath = join(destDir, "manifest.json.tmp");
  const finalPath = join(destDir, "manifest.json");
  await writeFile(tmpPath, json, "utf8");
  await rename(tmpPath, finalPath);
  return {
    indexPath: finalPath,
    bytes: finalBytes,
    sha256: createHash("sha256").update(json, "utf8").digest("hex"),
    truncated: true,
    overflow: Boolean(manifest.indexOverflow),
  };
}

export function buildDiagnosticUploadOutputs(destDir, manifest, { cwd = process.cwd() } = {}) {
  const resolvedDest = resolve(destDir);
  const outputs = {};
  const uploadable = manifest?.uploadAllowed === true && manifest?.indexOverflow !== true;
  const parts = uploadable ? manifest?.parts ?? [] : [];
  if (parts.length > remoteProfileLimits.maxParts) {
    throw new Error(`Manifest part count (${parts.length}) exceeds maxParts (${remoteProfileLimits.maxParts})`);
  }

  const seenNames = new Set();
  const seenFiles = new Set();
  for (let slot = 1; slot <= remoteProfileLimits.maxParts; slot++) {
    const key = `part_${String(slot).padStart(2, "0")}`;
    const part = parts[slot - 1];
    if (!part) {
      outputs[`${key}_name`] = "";
      outputs[`${key}_file`] = "";
      outputs[`${key}_path`] = "";
      outputs[`${key}_tier`] = "";
      outputs[`${key}_sha256`] = "";
      outputs[`${key}_size`] = "0";
      continue;
    }
    if (part.slot !== slot) {
      throw new Error(`Part slot sequence error: expected ${slot}, got ${String(part.slot)}`);
    }
    assertSafeArtifactFileName(part.name, `${key} name`);
    const safeFile = safePartBasename(part.file, `${key} file`);
    if (safeFile !== `${part.name}.bin`) {
      throw new Error(`Part file (${safeFile}) must exactly equal ${part.name}.bin`);
    }
    if (seenNames.has(part.name) || seenFiles.has(safeFile)) {
      throw new Error(`Duplicate part artifact name/file: ${part.name}`);
    }
    seenNames.add(part.name);
    seenFiles.add(safeFile);
    if (/[*?[\]]/.test(safeFile)) {
      throw new Error(`Glob characters forbidden in upload output path: ${safeFile}`);
    }
    const absFile = join(resolvedDest, safeFile);
    const relPath = relative(resolve(cwd), absFile).split("\\").join("/");
    const exactPath = relPath && !relPath.startsWith("..") && !isAbsolute(relPath) ? relPath : absFile;
    if (/[*?[\]]/.test(exactPath)) {
      throw new Error(`Glob characters forbidden in upload output path: ${exactPath}`);
    }

    outputs[`${key}_name`] = part.name;
    outputs[`${key}_file`] = safeFile;
    outputs[`${key}_path`] = exactPath;
    outputs[`${key}_tier`] = part.tier;
    outputs[`${key}_sha256`] = part.sha256;
    outputs[`${key}_size`] = String(part.size);
  }

  const indexName = assertSafeArtifactFileName(manifest.indexArtifact?.name, "index artifact name");
  if (seenNames.has(indexName)) {
    throw new Error(`Index artifact name collides with part name: ${indexName}`);
  }
  const absIndex = join(resolvedDest, "manifest.json");
  const relIndex = relative(resolve(cwd), absIndex).split("\\").join("/");
  const exactIndexPath = relIndex && !relIndex.startsWith("..") && !isAbsolute(relIndex) ? relIndex : absIndex;

  outputs.part_count = String(parts.length);
  outputs.upload_allowed = uploadable && parts.length > 0 ? "true" : "false";
  outputs.index_name = indexName;
  outputs.index_file = "manifest.json";
  outputs.index_path = exactIndexPath;

  return outputs;
}

export async function packDiagnosticEvidence(sourceDir, destDir, expectedIdentity, options = {}) {
  if (options.packPolicy !== undefined || options.traceTier !== undefined) {
    throw new Error(
      "Cannot specify independent packPolicy or traceTier to packer; traceTier in expectedIdentity uniquely determines packPolicy",
    );
  }

  const limits = resolveEffectiveLimits(options.limits);
  validateDiagnosticIdentity(expectedIdentity, "expectedIdentity");
  const tierSpec = resolveTraceTierSpec(expectedIdentity.traceTier);
  if (!allowedPackPolicies.has(tierSpec.packPolicy)) {
    throw new Error(`Unsupported diagnostic packPolicy for D2: ${tierSpec.packPolicy}`);
  }

  assertSafeToken(sourceDir, "sourceDir");
  assertSafeToken(destDir, "destDir");
  const resolvedSource = resolve(sourceDir);
  const resolvedDest = resolve(destDir);

  const sourceStat = await lstat(resolvedSource);
  if (!sourceStat.isDirectory()) {
    throw new Error(`Diagnostic sourceDir is not a regular directory: ${resolvedSource}`);
  }
  const realSource = await realpath(resolvedSource);
  if (isWithinOrEqualPath(resolvedDest, resolvedSource) || isWithinOrEqualPath(resolvedSource, resolvedDest)) {
    throw new Error("Diagnostic pack destDir and sourceDir must be disjoint");
  }
  const realDestParent = await realpath(dirname(resolvedDest)).catch(() => null);
  if (realDestParent && isWithinOrEqualPath(join(realDestParent, basename(resolvedDest)), realSource)) {
    throw new Error("Diagnostic pack destDir cannot resolve inside sourceDir");
  }

  const provenancePath = join(resolvedSource, diagnosticProvenanceFileName);
  const reportPath = join(resolvedSource, diagnosticReportFileName);

  const provenanceDigest = await digestRegularFile(provenancePath, "diagnostic provenance");
  const provenance = loadDiagnosticProvenance(provenancePath);
  assertIdentityMatchesExpected(provenance, expectedIdentity, {
    requiredExecutionType: expectedIdentity.executionType,
  });

  const reportDigest = await digestRegularFile(reportPath, "diagnostic report");
  const report = loadDiagnosticReport(reportPath, {
    expectedIdentity,
    requiredExecutionType: expectedIdentity.executionType,
    verifyStoredVerdict: true,
  });
  assertIdentityMatchesExpected(report.identity, provenance, {
    requiredExecutionType: expectedIdentity.executionType,
  });
  const reportEval = evaluateDiagnosticReport(report, {
    expectedIdentity,
    requiredExecutionType: expectedIdentity.executionType,
    verifyStoredVerdict: true,
  });

  const indexArtifactName = expectedIndexArtifactName(expectedIdentity);
  const indexOverheadCheck = justifyOuterZipOverhead("manifest.json", limits.maxFinalIndexBytes, {
    compressionLevel: 0,
    maxOverheadBytes: limits.maxOuterZipOverheadPerArtifactBytes,
  });

  const reportedAttachments = [];
  for (const res of report.results) {
    for (const att of res.attachments ?? []) {
      safeDiagnosticPath(att.path, "report attachment path");
      reportedAttachments.push({
        name: att.name,
        path: att.path,
        contentType: att.contentType,
      });
    }
  }

  await mkdir(resolvedDest); // Never reuse an existing output directory.
  const tempStageDir = await mkdtemp(join(tmpdir(), "amfv-diag-stage-"));

  const manifest = {
    schema: diagnosticEvidenceSchema,
    mode: diagnosticMode,
    acceptanceEligible: false,
    notAcceptanceReason,
    identity: expectedIdentity,
    limits,
    policy: tierSpec.packPolicy,
    traceTier: tierSpec.traceTier,
    reportSummary: {
      schema: report.schema,
      reportPhase: report.reportPhase,
      verdict: reportEval.verdict,
      testOutcome: reportEval.testOutcome,
      playwrightStatus: report.playwrightStatus,
      refCheck: report.outcomes.refCheck,
      exitStatus: report.outcomes.exitStatus,
      signal: report.outcomes.signal,
      provenanceSha256: provenanceDigest.sha256,
      reportSha256: reportDigest.sha256,
      expectedCount: report.expected.length,
      resultCount: report.results.length,
      attachmentScope: "path-backed-only",
      reportedAttachments,
    },
    indexArtifact: {
      name: indexArtifactName,
      file: "manifest.json",
      retentionDays: limits.retentionDays,
      receiptEmbedded: false,
      overheadJustification: {
        justified: indexOverheadCheck.justified,
        compressionLevel: indexOverheadCheck.compressionLevel,
        upperBoundBytes: indexOverheadCheck.upperBoundBytes,
        maxOverheadBytes: indexOverheadCheck.maxOverheadBytes,
        marginBytes: indexOverheadCheck.marginBytes,
      },
    },
    outcomes: {
      test: reportEval.testOutcome,
      verdict: reportEval.verdict,
      reportPhase: report.reportPhase,
      refCheck: report.outcomes.refCheck,
      pack: "incomplete",
      upload: "not-run",
    },
    packComplete: false,
    testComplete: reportEval.verdict === "diagnostic-passed",
    uploadComplete: false,
    uploadAllowed: false,
    partial: false,
    budgetExceeded: false,
    indexTruncated: false,
    indexOverflow: false,
    truncatedInventoryOmitted: false,
    errors: [],
    entries: [],
    objects: [],
    parts: [],
    omitted: [],
    missing: [],
    eocdScreening: [],
    captureDiagnostics: [],
    totals: {
      observedFiles: 0,
      observedBytes: 0,
      packedFiles: 0,
      uniquePackedFiles: 0,
      packedOriginalBytes: 0,
      tier1PayloadBytes: 0,
      tier2PayloadBytes: 0,
      payloadBytes: 0,
      omittedFiles: 0,
      missingFiles: 0,
      reservedFinalIndexBytes: limits.maxFinalIndexBytes,
      reservedOuterZipOverheadBytes: limits.maxOuterZipOverheadPerArtifactBytes,
      reservedTransportBytes: limits.maxFinalIndexBytes + limits.maxOuterZipOverheadPerArtifactBytes,
      maxActualZipTotalBytes: limits.maxActualZipTotalBytes,
      actualZipBytes: null,
    },
  };

  let activeHandle = null;
  let activePart = null;

  const closeActivePart = async () => {
    if (!activeHandle) return;
    await activeHandle.close();
    activeHandle = null;
    const { size, sha256 } = await digestRegularFile(join(resolvedDest, activePart.file), "packed part");
    activePart.size = size;
    activePart.sha256 = sha256;
    const check = justifyOuterZipOverhead(activePart.file, activePart.size, {
      compressionLevel: 0,
      maxOverheadBytes: limits.maxOuterZipOverheadPerArtifactBytes,
    });
    activePart.outerZipOverheadUpperBoundBytes = check.upperBoundBytes;
    if (!check.justified) {
      throw new Error(check.reason ?? `Cannot justify outer ZIP overhead for ${activePart.file}`);
    }
    activePart = null;
  };

  try {
    if (!indexOverheadCheck.justified) {
      throw new Error(indexOverheadCheck.reason ?? "Cannot justify outer ZIP overhead for manifest.json");
    }

    const diskFiles = await collectSourceFiles(resolvedSource);
    const classified = classifyDiagnosticFiles(diskFiles, report, expectedIdentity);
    const diskSet = new Set(classified.map(file => file.path));

    for (const att of reportedAttachments) {
      if (!diskSet.has(att.path)) {
        manifest.missing.push({ path: att.path, reason: "missing-on-disk" });
        manifest.errors.push(`Missing reported attachment on disk: ${att.path}`);
      }
    }

    // Screen bounded ZIP traces (explicitly screeningOnly=true, fullCrcVerified=false) and capture-state files.
    for (const file of classified) {
      if (file.tier === "tier2-bounded-trace" && file.path.toLowerCase().endsWith(".zip")) {
        const screening = await screenZipEocd(join(resolvedSource, file.path));
        manifest.eocdScreening.push({ path: file.path, tier: file.tier, ...screening });
        if (!screening.validEocd) {
          manifest.errors.push(`Invalid EOCD screening on bounded trace ${file.path}: ${screening.note}`);
        }
      } else if (file.tier === "tier1-triage" && /(?:^|\/)diagnostic-state[^/]*\.json$/i.test(file.path)) {
        if (file.size > maxTier1StateBytes) {
          manifest.captureDiagnostics.push({
            path: file.path,
            bytes: file.size,
            maxBytes: maxTier1StateBytes,
            oversized: true,
            captureStatus: "oversized",
            parseError: `Exceeds ${maxTier1StateBytes} byte Tier-1 state cap`,
          });
        } else {
          try {
            const parsedState = JSON.parse(await readFile(join(resolvedSource, file.path), "utf8"));
            if (!isPlainObject(parsedState) || parsedState.schema !== diagnosticStateSchema) {
              manifest.captureDiagnostics.push({
                path: file.path,
                bytes: file.size,
                schema: parsedState?.schema ?? null,
                malformed: true,
                captureStatus: "malformed",
                parseError: `Expected schema ${diagnosticStateSchema}, got ${String(parsedState?.schema ?? null)}`,
              });
            } else {
              const captureStatus = parsedState.captureTimedOut
                ? "timeout"
                : parsedState.domCaptureError
                  ? "capture-error"
                  : parsedState.truncated
                    ? "partial-or-trimmed"
                    : "ok";
              manifest.captureDiagnostics.push({
                path: file.path,
                bytes: file.size,
                schema: parsedState.schema,
                captureStatus,
                truncated: Boolean(parsedState.truncated),
                captureTimedOut: Boolean(parsedState.captureTimedOut),
                domCaptureError: parsedState.domCaptureError ?? null,
                availability: parsedState.availability ?? null,
                omittedFields: Array.isArray(parsedState.omittedFields) ? parsedState.omittedFields.slice(0, 32) : [],
              });
            }
          } catch (error) {
            manifest.captureDiagnostics.push({
              path: file.path,
              bytes: file.size,
              malformed: true,
              captureStatus: "malformed",
              parseError: error.message,
            });
          }
        }
      }
    }

    const policyIncluded = [];
    for (const file of classified) {
      if (tierAllowedByPackPolicy(file.tier, tierSpec.packPolicy)) {
        policyIncluded.push(file);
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

    // Group unique objects by (tier, sha256) and order Tier-1 strictly before Tier-2.
    const uniqueObjects = new Map();
    for (const file of policyIncluded) {
      if (file.tier === "tier1-triage" && isTraceOrArchiveOrVideo(file.path)) {
        throw new Error(`Invariant violation: archive/video cannot enter tier1-triage (${file.path})`);
      }
      const objectId = `${file.tier}:${file.sha256}`;
      if (!uniqueObjects.has(objectId)) {
        uniqueObjects.set(objectId, {
          id: objectId,
          tier: file.tier,
          sha256: file.sha256,
          size: file.size,
          encoding: shouldCompressDiagnosticPath(file.path) ? "gzip" : "identity",
          entries: [file],
        });
      } else {
        uniqueObjects.get(objectId).entries.push(file);
      }
    }

    const sortedObjects = [...uniqueObjects.values()].sort((a, b) => {
      if (a.tier !== b.tier) {
        return a.tier === "tier1-triage" ? -1 : 1;
      }
      if (a.tier === "tier1-triage") {
        const pa = Math.min(...a.entries.map(e => tier1Priority(e.path)));
        const pb = Math.min(...b.entries.map(e => tier1Priority(e.path)));
        if (pa !== pb) return pa - pb;
      }
      return a.entries[0].path.localeCompare(b.entries[0].path);
    });

    const headerIdentity = buildPartHeaderIdentity(expectedIdentity);
    let tier1Bytes = 0;
    let tier2Bytes = 0;
    let totalPayloadBytes = 0;
    let stopTier1 = false;
    let stopAllPacking = false;
    let stageSeq = 0;

    for (const candidate of sortedObjects) {
      if (stopAllPacking || (candidate.tier === "tier1-triage" && stopTier1)) {
        for (const entry of candidate.entries) {
          manifest.omitted.push({
            path: entry.path,
            tier: entry.tier,
            size: entry.size,
            sha256: entry.sha256,
            reason: "truncated-budget",
          });
        }
        continue;
      }

      const sourceEntry = candidate.entries[0];
      const stageFile = join(tempStageDir, `stage-${stageSeq++}.bin`);
      try {
        const input = createReadStream(join(resolvedSource, sourceEntry.path));
        const observedHash = createHash("sha256");
        let observedSize = 0;
        input.on("data", chunk => {
          observedHash.update(chunk);
          observedSize += chunk.length;
        });
        const compressedStages = [input];
        if (candidate.encoding === "gzip") {
          const gzip = createGzip();
          input.on("error", err => gzip.destroy(err));
          compressedStages.push(gzip);
        }
        compressedStages.push(createWriteStream(stageFile, { flags: "wx" }));
        await pipeline(compressedStages);

        if (observedSize !== sourceEntry.size || observedHash.digest("hex") !== sourceEntry.sha256) {
          throw new Error(`Diagnostic file changed during packing: ${sourceEntry.path}`);
        }
        const stagedStat = await lstat(stageFile);
        const compressedSize = stagedStat.size;

        // Atomic simulation BEFORE touching committed parts to guarantee no half-written object on overflow.
        const simParts = manifest.parts.map(p => ({ ...p }));
        let simActive = activePart ? simParts[simParts.length - 1] : null;
        let simTier1 = tier1Bytes;
        let simTotal = totalPayloadBytes;
        let remaining = compressedSize;
        let budgetFailReason = null;

        const allocateZeroByteSliceIfNeeded = compressedSize === 0;
        let zeroPlaced = false;

        while (remaining > 0 || (allocateZeroByteSliceIfNeeded && !zeroPlaced)) {
          if (!simActive || simActive.tier !== candidate.tier || simActive.size >= limits.maxPartBytes) {
            const nextSlot = simParts.length + 1;
            if (nextSlot > limits.maxParts) {
              budgetFailReason = `Payload exceeds maxParts=${limits.maxParts}`;
              break;
            }
            const partName = expectedPartArtifactName(expectedIdentity, candidate.tier, nextSlot);
            const partFile = `${partName}.bin`;
            const headerBuf = Buffer.from(
              JSON.stringify({
                schema: diagnosticPartHeaderSchema,
                mode: diagnosticMode,
                acceptanceEligible: false,
                part: partName,
                slot: nextSlot,
                tier: candidate.tier,
                identity: headerIdentity,
              }) + "\n",
              "utf8",
            );
            if (headerBuf.length > maxPartHeaderBytes) {
              throw new Error(`Part header exceeds ${maxPartHeaderBytes} bytes (${headerBuf.length})`);
            }
            if (headerBuf.length >= limits.maxPartBytes) {
              budgetFailReason = `Part limit (${limits.maxPartBytes}) smaller than part header (${headerBuf.length})`;
              break;
            }
            const newSimPart = {
              slot: nextSlot,
              name: partName,
              file: partFile,
              tier: candidate.tier,
              headerBytes: headerBuf.length,
              size: headerBuf.length,
            };
            simParts.push(newSimPart);
            simActive = newSimPart;
            simTotal += headerBuf.length;
            if (candidate.tier === "tier1-triage") simTier1 += headerBuf.length;
          }

          const availableInPart = limits.maxPartBytes - simActive.size;
          const take = compressedSize === 0 ? 0 : Math.min(remaining, availableInPart);
          simActive.size += take;
          simTotal += take;
          if (candidate.tier === "tier1-triage") simTier1 += take;
          remaining -= take;
          zeroPlaced = true;
        }

        if (!budgetFailReason) {
          if (simTier1 > limits.maxTier1PayloadBytes) {
            budgetFailReason = `Tier-1 payload (${simTier1} B) exceeds maxTier1PayloadBytes (${limits.maxTier1PayloadBytes} B)`;
          } else if (simTotal > limits.maxTotalPayloadBytes) {
            budgetFailReason = `Total payload (${simTotal} B) exceeds maxTotalPayloadBytes (${limits.maxTotalPayloadBytes} B)`;
          } else {
            const reservedTransport =
              simTotal +
              limits.maxFinalIndexBytes +
              (simParts.length + 1) * limits.maxOuterZipOverheadPerArtifactBytes;
            if (reservedTransport > limits.maxReservedTransportBytes || reservedTransport >= limits.maxActualZipTotalBytes) {
              budgetFailReason = `Reserved transport (${reservedTransport} B) exceeds budget (reserved<=${limits.maxReservedTransportBytes} B, actualZip<${limits.maxActualZipTotalBytes} B)`;
            } else {
              for (const sp of simParts) {
                const check = justifyOuterZipOverhead(sp.file, sp.size, {
                  compressionLevel: 0,
                  maxOverheadBytes: limits.maxOuterZipOverheadPerArtifactBytes,
                });
                if (!check.justified) {
                  budgetFailReason = check.reason;
                  break;
                }
              }
            }
          }
        }

        if (budgetFailReason) {
          manifest.budgetExceeded = true;
          manifest.errors.push(
            `Budget limit reached before packing ${sourceEntry.path} (${candidate.tier}): ${budgetFailReason}`,
          );
          for (const entry of candidate.entries) {
            manifest.omitted.push({
              path: entry.path,
              tier: entry.tier,
              size: entry.size,
              sha256: entry.sha256,
              reason: "truncated-budget",
            });
          }
          if (candidate.tier === "tier1-triage") {
            stopTier1 = true;
          } else {
            stopAllPacking = true;
          }
          if (simParts.length > limits.maxParts) {
            stopAllPacking = true;
          }
          continue;
        }

        // Simulation passed: commit staged compressed object bytes into actual part files.
        const slices = [];
        let readPos = 0;
        let zeroWritten = false;
        const stageHandle = await open(stageFile, "r");
        try {
          while (readPos < compressedSize || (compressedSize === 0 && !zeroWritten)) {
            if (!activePart || activePart.tier !== candidate.tier || activePart.size >= limits.maxPartBytes) {
              await closeActivePart();
              const slot = manifest.parts.length + 1;
              const partName = expectedPartArtifactName(expectedIdentity, candidate.tier, slot);
              const partFile = `${partName}.bin`;
              const headerBuf = Buffer.from(
                JSON.stringify({
                  schema: diagnosticPartHeaderSchema,
                  mode: diagnosticMode,
                  acceptanceEligible: false,
                  part: partName,
                  slot,
                  tier: candidate.tier,
                  identity: headerIdentity,
                }) + "\n",
                "utf8",
              );
              activePart = {
                slot,
                name: partName,
                file: partFile,
                tier: candidate.tier,
                headerBytes: headerBuf.length,
                size: headerBuf.length,
                sha256: null,
                uploaded: false,
                uploadStatus: "not-uploaded",
                receipt: null,
                outerZipOverheadUpperBoundBytes: null,
              };
              activeHandle = await open(join(resolvedDest, partFile), "wx");
              await activeHandle.write(headerBuf, 0, headerBuf.length, 0);
              manifest.parts.push(activePart);
              totalPayloadBytes += headerBuf.length;
              if (candidate.tier === "tier1-triage") tier1Bytes += headerBuf.length;
              else tier2Bytes += headerBuf.length;
            }

            if (compressedSize === 0) {
              slices.push({ part: activePart.name, offset: activePart.size, length: 0 });
              zeroWritten = true;
              continue;
            }

            const toWrite = Math.min(compressedSize - readPos, limits.maxPartBytes - activePart.size);
            const sliceOffset = activePart.size;
            const chunkBuf = Buffer.alloc(Math.min(toWrite, 1024 * 1024));
            let written = 0;
            while (written < toWrite) {
              const stepBytes = Math.min(chunkBuf.length, toWrite - written);
              const { bytesRead } = await stageHandle.read(chunkBuf, 0, stepBytes, readPos + written);
              if (bytesRead !== stepBytes) {
                throw new Error(`Unexpected short read on staged object for ${sourceEntry.path}`);
              }
              await activeHandle.write(chunkBuf, 0, stepBytes, activePart.size);
              activePart.size += stepBytes;
              written += stepBytes;
            }
            slices.push({ part: activePart.name, offset: sliceOffset, length: toWrite });
            readPos += toWrite;
            totalPayloadBytes += toWrite;
            if (candidate.tier === "tier1-triage") tier1Bytes += toWrite;
            else tier2Bytes += toWrite;
          }
        } finally {
          await stageHandle.close();
        }

        manifest.objects.push({
          id: candidate.id,
          tier: candidate.tier,
          sha256: candidate.sha256,
          size: candidate.size,
          encoding: candidate.encoding,
          compressedSize,
          slices,
        });
        for (const entry of candidate.entries) {
          manifest.entries.push({
            path: entry.path,
            tier: entry.tier,
            sha256: entry.sha256,
            size: entry.size,
            object: candidate.id,
          });
        }
      } finally {
        // Delete each completed/rejected staged object immediately instead of holding all objects on disk.
        await rm(stageFile, { force: true }).catch(() => {});
      }
    }

    await closeActivePart();

    const reservedOuterZipOverheadBytes =
      (manifest.parts.length + 1) * limits.maxOuterZipOverheadPerArtifactBytes;
    const reservedTransportBytes =
      totalPayloadBytes + limits.maxFinalIndexBytes + reservedOuterZipOverheadBytes;

    manifest.totals = {
      observedFiles: classified.length,
      observedBytes: classified.reduce((n, f) => n + f.size, 0),
      packedFiles: manifest.entries.length,
      uniquePackedFiles: manifest.objects.length,
      packedOriginalBytes: manifest.entries.reduce((n, e) => n + e.size, 0),
      tier1PayloadBytes: tier1Bytes,
      tier2PayloadBytes: tier2Bytes,
      payloadBytes: totalPayloadBytes,
      omittedFiles: manifest.omitted.length,
      missingFiles: manifest.missing.length,
      reservedFinalIndexBytes: limits.maxFinalIndexBytes,
      reservedOuterZipOverheadBytes,
      reservedTransportBytes,
      maxActualZipTotalBytes: limits.maxActualZipTotalBytes,
      actualZipBytes: null,
    };

    const hasBudgetFailure = manifest.budgetExceeded || manifest.omitted.some(o => o.reason === "truncated-budget");
    const hasMissing = manifest.missing.length > 0;
    const hasInvalidEocd = manifest.eocdScreening.some(e => !e.validEocd);
    const hasParts = manifest.parts.length > 0 && manifest.parts.length <= limits.maxParts;
    const withinReserved =
      reservedTransportBytes <= limits.maxReservedTransportBytes &&
      reservedTransportBytes < limits.maxActualZipTotalBytes;

    if (!withinReserved) {
      manifest.budgetExceeded = true;
      manifest.errors.push(`Reserved transport (${reservedTransportBytes} B) violates < ${limits.maxActualZipTotalBytes} B`);
    }

    manifest.packComplete =
      hasParts &&
      !hasBudgetFailure &&
      !hasMissing &&
      !hasInvalidEocd &&
      withinReserved &&
      manifest.errors.length === 0;
    manifest.uploadAllowed = hasParts && withinReserved && manifest.parts.length <= limits.maxParts;
    manifest.partial = manifest.omitted.length > 0 || !manifest.packComplete;
    manifest.outcomes.pack = manifest.packComplete
      ? "complete"
      : manifest.parts.length > 0
        ? "incomplete"
        : "failed";
  } catch (error) {
    await closeActivePart().catch(() => {});
    manifest.errors.push(error?.message ?? String(error));
    manifest.packComplete = false;
    manifest.partial = true;
    manifest.uploadAllowed = false;
    manifest.outcomes.pack = manifest.parts.length > 0 ? "incomplete" : "failed";
    recomputeManifestTotals(manifest, limits);
  } finally {
    await rm(tempStageDir, { recursive: true, force: true }).catch(() => {});
  }

  // Enforce bounded index limit BEFORE first upload, reserving receipt headroom.
  const indexMeta = await saveBoundedDiagnosticIndex(resolvedDest, manifest, limits, {
    reserveReceiptHeadroom: true,
  });

  // Verify no stray .bin files exist beyond manifest.parts.
  const destEntries = await readdir(resolvedDest);
  const expectedFiles = new Set(["manifest.json", ...manifest.parts.map(p => p.file)]);
  for (const name of destEntries) {
    if (!expectedFiles.has(name)) {
      throw new Error(`Unexpected extra file in diagnostic pack output: ${name}`);
    }
  }

  return {
    manifest,
    indexPath: indexMeta.indexPath,
    indexBytes: indexMeta.bytes,
    indexSha256: indexMeta.sha256,
    outputs: buildDiagnosticUploadOutputs(resolvedDest, manifest),
  };
}

function hasBrowserOutcomeContradiction(verdict, browserOutcome) {
  if (browserOutcome === undefined) return false;
  if (browserOutcome === "success") return verdict !== "diagnostic-passed";
  return verdict === "diagnostic-passed";
}

function isManifestUploadFinalized(manifest) {
  const hasPartReceipts =
    Array.isArray(manifest?.parts) &&
    manifest.parts.some(
      p => isPlainObject(p) && (p.uploaded === true || (p.receipt !== null && p.receipt !== undefined)),
    );
  return (
    manifest?.uploadComplete === true ||
    (typeof manifest?.outcomes?.upload === "string" && manifest.outcomes.upload !== "not-run") ||
    hasPartReceipts
  );
}

function deriveExpectedTestComplete(verdict, outcomes, { requireBrowserOutcome = false } = {}) {
  if (verdict !== "diagnostic-passed") return false;
  if (requireBrowserOutcome) return outcomes?.browserOutcome === "success";
  return outcomes?.browserOutcome === undefined || outcomes.browserOutcome === "success";
}

export function diagnosticEvidenceStatus(manifest) {
  const uploaded = (manifest?.parts ?? []).filter(p => p.uploaded === true).length;
  const total = (manifest?.parts ?? []).length;
  const parts = [
    `verdict=${manifest?.reportSummary?.verdict ?? "unknown"}`,
    `test=${manifest?.outcomes?.test ?? "unknown"}`,
  ];
  if (manifest?.outcomes?.browserOutcome !== undefined) {
    parts.push(`browser=${manifest.outcomes.browserOutcome}`);
  }
  if (hasBrowserOutcomeContradiction(manifest?.reportSummary?.verdict, manifest?.outcomes?.browserOutcome)) {
    parts.push("contradiction=browser-vs-report");
  }
  parts.push(`pack=${manifest?.outcomes?.pack ?? "unknown"}`);
  parts.push(`upload=${uploaded}/${total}`);
  return parts.join("; ");
}

async function readPackedEntryBuffer(partsDir, entry, objectMap, partMap) {
  const object = objectMap.get(entry.object);
  if (!object || object.sha256 !== entry.sha256 || object.size !== entry.size || object.tier !== entry.tier) {
    throw new Error(`Invalid object reference for packed entry ${entry.path}`);
  }
  async function* sliceStream() {
    for (const slice of object.slices) {
      if (slice.length === 0) continue;
      const partFile = partMap.get(slice.part).file;
      yield* createReadStream(join(partsDir, partFile), {
        start: slice.offset,
        end: slice.offset + slice.length - 1,
      });
    }
  }
  const chunks = [];
  let totalBytes = 0;
  const sha = createHash("sha256");
  const collector = new Transform({
    transform(chunk, _encoding, callback) {
      totalBytes += chunk.length;
      if (totalBytes > entry.size) {
        callback(new Error(`Packed entry ${entry.path} exceeds declared size (${entry.size} B)`));
        return;
      }
      sha.update(chunk);
      chunks.push(chunk);
      callback();
    },
  });
  const stages = [Readable.from(sliceStream())];
  if (object.encoding === "gzip") {
    stages.push(createGunzip());
  }
  stages.push(collector);
  collector.resume();
  await pipeline(stages);
  if (totalBytes !== entry.size || sha.digest("hex") !== entry.sha256) {
    throw new Error(`Packed entry size/SHA-256 mismatch for ${entry.path}`);
  }
  return Buffer.concat(chunks);
}

function assertReportAttachmentListMatches(actualAttachments, summaryAttachments) {
  if (!Array.isArray(summaryAttachments) || actualAttachments.length !== summaryAttachments.length) {
    throw new Error(
      `Manifest reportSummary.reportedAttachments count (${summaryAttachments?.length}) mismatches restored report (${actualAttachments.length})`,
    );
  }
  for (let i = 0; i < actualAttachments.length; i++) {
    const a = actualAttachments[i];
    const b = summaryAttachments[i];
    if (!b || a.path !== b.path || a.name !== b.name || a.contentType !== b.contentType) {
      throw new Error(`Manifest reportSummary.reportedAttachments[${i}] mismatches restored report (${a.path})`);
    }
  }
}

function assertReportMatchesManifestSummary(reportObj, reportEval, manifest) {
  const summary = manifest.reportSummary;
  if (
    summary.schema !== reportObj.schema ||
    summary.reportPhase !== reportObj.reportPhase ||
    summary.verdict !== reportEval.verdict ||
    summary.testOutcome !== reportEval.testOutcome ||
    summary.playwrightStatus !== reportObj.playwrightStatus ||
    summary.refCheck !== reportObj.outcomes.refCheck ||
    summary.exitStatus !== reportObj.outcomes.exitStatus ||
    summary.signal !== reportObj.outcomes.signal ||
    summary.expectedCount !== reportObj.expected.length ||
    summary.resultCount !== reportObj.results.length
  ) {
    throw new Error("Diagnostic report fields mismatch manifest.reportSummary");
  }

  if (
    manifest.outcomes.verdict !== reportEval.verdict ||
    manifest.outcomes.test !== reportEval.testOutcome ||
    manifest.outcomes.reportPhase !== reportObj.reportPhase ||
    manifest.outcomes.refCheck !== reportObj.outcomes.refCheck
  ) {
    throw new Error("Diagnostic report outcomes mismatch manifest.outcomes");
  }

  const requireBrowserOutcome =
    manifest.identity.executionType === "remote" && isManifestUploadFinalized(manifest);
  const expectedTestComplete = deriveExpectedTestComplete(reportEval.verdict, manifest.outcomes, {
    requireBrowserOutcome,
  });
  if (manifest.testComplete !== expectedTestComplete) {
    throw new Error(
      `Diagnostic manifest testComplete (${manifest.testComplete}) contradicts verified report (${expectedTestComplete})`,
    );
  }
}

function verifyReportAndAttachmentClosure({
  provenanceObj,
  provenanceSha256,
  reportObj,
  reportSha256,
  manifest,
  expectedIdentity,
  entryMap,
  omittedMap,
  missingMap,
  checkAttachmentClosure,
}) {
  validateDiagnosticIdentity(provenanceObj, "restored.provenance");
  assertIdentityMatchesExpected(provenanceObj, expectedIdentity, {
    requiredExecutionType: expectedIdentity.executionType,
  });
  if (manifest.reportSummary.provenanceSha256 !== provenanceSha256) {
    throw new Error("Diagnostic provenance SHA-256 mismatches manifest.reportSummary.provenanceSha256");
  }

  assertValidDiagnosticReportShape(reportObj);
  assertIdentityMatchesExpected(reportObj.identity, expectedIdentity, {
    requiredExecutionType: expectedIdentity.executionType,
  });
  assertIdentityMatchesExpected(reportObj.identity, provenanceObj, {
    requiredExecutionType: expectedIdentity.executionType,
  });
  if (manifest.reportSummary.reportSha256 !== reportSha256) {
    throw new Error("Diagnostic report SHA-256 mismatches manifest.reportSummary.reportSha256");
  }

  const reportEval = evaluateDiagnosticReport(reportObj, {
    expectedIdentity,
    requiredExecutionType: expectedIdentity.executionType,
    verifyStoredVerdict: true,
  });

  assertReportMatchesManifestSummary(reportObj, reportEval, manifest);

  const actualAttachments = [];
  for (const res of reportObj.results) {
    for (const att of res.attachments ?? []) {
      safeDiagnosticPath(att.path, "restored report attachment path");
      actualAttachments.push({
        name: att.name,
        path: att.path,
        contentType: att.contentType,
      });
    }
  }

  let reportAttachmentClosureVerified = false;
  if (checkAttachmentClosure) {
    assertReportAttachmentListMatches(actualAttachments, manifest.reportSummary.reportedAttachments);
    for (const att of actualAttachments) {
      if (!entryMap.has(att.path) && !omittedMap.has(att.path) && !missingMap.has(att.path)) {
        throw new Error(`Reported attachment missing from diagnostic manifest inventory: ${att.path}`);
      }
    }

    const tierSpec = resolveTraceTierSpec(manifest.identity.traceTier);
    const allObserved = [
      ...manifest.entries.map(e => ({ path: e.path, size: e.size, sha256: e.sha256, declaredTier: e.tier, packed: true })),
      ...manifest.omitted.map(o => ({ path: o.path, size: o.size, sha256: o.sha256, declaredTier: o.tier, reason: o.reason, packed: false })),
    ];
    const reclassified = classifyDiagnosticFiles(
      allObserved.map(f => ({ path: f.path, size: f.size, sha256: f.sha256 })),
      reportObj,
      manifest.identity,
    );
    for (let i = 0; i < reclassified.length; i++) {
      const actualTier = reclassified[i].tier;
      const item = allObserved[i];
      if (actualTier !== item.declaredTier) {
        throw new Error(
          `Diagnostic tier mismatch for ${item.path}: manifest declares ${item.declaredTier}, classification requires ${actualTier}`,
        );
      }
      if (!item.packed && item.reason === "omitted-by-policy" && tierAllowedByPackPolicy(actualTier, tierSpec.packPolicy)) {
        throw new Error(
          `Forbidden omitted-by-policy on required ${actualTier} file: ${item.path}`,
        );
      }
    }
    reportAttachmentClosureVerified = true;
  }

  return {
    report: reportObj,
    evaluation: reportEval,
    actualAttachments,
    reportAttachmentClosureVerified,
  };
}

export async function finalizeDiagnosticUploads(
  packDir,
  uploadResults,
  { expectedIdentity, limits: limitOverrides, browserOutcome } = {},
) {
  if (expectedIdentity === undefined) {
    throw new Error("finalizeDiagnosticUploads requires an explicit expectedIdentity");
  }
  validateExpectedIdentity(expectedIdentity);

  if (browserOutcome !== undefined && !allowedStepOutcomes.has(browserOutcome)) {
    throw new Error(
      `Invalid browserOutcome: expected one of [${[...allowedStepOutcomes].join(", ")}], got ${String(browserOutcome)}`,
    );
  }
  if (expectedIdentity.executionType === "remote" && browserOutcome === undefined) {
    throw new Error("Remote diagnostic finalization requires explicit browserOutcome");
  }

  const callerLimits = resolveEffectiveLimits(limitOverrides);
  const resolvedPack = resolve(packDir);
  const manifestPath = join(resolvedPack, "manifest.json");
  const indexDigest = await digestRegularFile(manifestPath, "diagnostic manifest");
  if (indexDigest.size > callerLimits.maxFinalIndexBytes) {
    throw new Error(
      `Diagnostic index size (${indexDigest.size}) exceeds caller maxFinalIndexBytes (${callerLimits.maxFinalIndexBytes})`,
    );
  }
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));

  const { declaredLimits, effectiveLimits, entryMap, objectMap, partMap, omittedMap, missingMap } =
    validateManifestShapeAndInventory(manifest, expectedIdentity, {
      callerLimitOverrides: limitOverrides,
      allowEmptyPartsOnFailure: true,
      allowOverflowIndex: true,
      requireRemoteBrowserOutcome: false,
    });

  // Verify every declared part file on disk matches manifest digest/size, header identity, and byte coverage.
  for (const part of manifest.parts) {
    const partPath = join(resolvedPack, part.file);
    const actual = await digestRegularFile(partPath, `packed part ${part.name}`);
    if (actual.sha256 !== part.sha256 || actual.size !== part.size) {
      throw new Error(`Corrupt or mismatched on-disk payload part ${part.name}`);
    }
    const headerEnd = await verifyPartHeader(partPath, part, expectedIdentity);
    if (!manifest.indexTruncated || (!manifest.indexOverflow && part.tier === "tier1-triage")) {
      verifyDeclaredPartSliceCoverage(manifest, part.name, part.size, headerEnd);
    }
  }

  // Re-verify packed provenance and report on disk so tampered manifest verdicts/totals cannot pass finalize.
  const hasPackedProv = entryMap.has(diagnosticProvenanceFileName);
  const hasPackedRep = entryMap.has(diagnosticReportFileName);
  if (manifest.packComplete === true && (!hasPackedProv || !hasPackedRep)) {
    throw new Error("packComplete manifest is missing packed provenance or report");
  }
  if (hasPackedProv && hasPackedRep) {
    const provEntry = entryMap.get(diagnosticProvenanceFileName);
    const repEntry = entryMap.get(diagnosticReportFileName);
    const provBuf = await readPackedEntryBuffer(resolvedPack, provEntry, objectMap, partMap);
    const repBuf = await readPackedEntryBuffer(resolvedPack, repEntry, objectMap, partMap);
    const provenanceObj = JSON.parse(provBuf.toString("utf8"));
    const reportObj = JSON.parse(repBuf.toString("utf8"));
    verifyReportAndAttachmentClosure({
      provenanceObj,
      provenanceSha256: provEntry.sha256,
      reportObj,
      reportSha256: repEntry.sha256,
      manifest,
      expectedIdentity,
      entryMap,
      omittedMap,
      missingMap,
      checkAttachmentClosure: !manifest.indexTruncated,
    });
  } else if (hasPackedProv || hasPackedRep) {
    throw new Error("Manifest packs only one of provenance/report without the other");
  }

  if (!isPlainObject(uploadResults)) {
    throw new Error("uploadResults must be a plain object keyed by part_01..part_03");
  }

  const parts = manifest.parts;
  const expectedSlots = new Set(parts.map((_, idx) => `part_${String(idx + 1).padStart(2, "0")}`));
  for (const [slotKey, stepVal] of Object.entries(uploadResults)) {
    const slotMatch = /^part_(\d{2})$/.exec(slotKey);
    if (slotMatch) {
      const slotNumber = Number.parseInt(slotMatch[1], 10);
      if (slotNumber < 1 || slotNumber > remoteProfileLimits.maxParts) {
        throw new Error(
          `Unexpected uploaded slot beyond maxParts=${remoteProfileLimits.maxParts}: ${slotKey}`,
        );
      }
      if (!isPlainObject(stepVal)) {
        throw new Error(`uploadResults[${slotKey}] must be a plain object`);
      }
      if (stepVal.outcome !== undefined && !allowedStepOutcomes.has(stepVal.outcome)) {
        throw new Error(`Invalid upload outcome for ${slotKey}: ${String(stepVal.outcome)}`);
      }
      if (!expectedSlots.has(slotKey)) {
        const hasOutputs = isPlainObject(stepVal.outputs) && Object.keys(stepVal.outputs).length > 0;
        if (stepVal.outcome !== "skipped" || hasOutputs) {
          throw new Error(`Unexpected uploaded slot beyond manifest parts: ${slotKey}`);
        }
      }
      continue;
    }
    throw new Error(`Invalid upload slot key in uploadResults: ${slotKey}`);
  }

  if (!manifest.uploadAllowed || manifest.indexOverflow) {
    for (const [slotKey, stepVal] of Object.entries(uploadResults)) {
      if (stepVal?.outcome === "success") {
        throw new Error(
          `Cannot record successful upload for ${slotKey} when manifest.uploadAllowed is false or indexOverflow is true`,
        );
      }
    }
  }

  const seenArtifactIds = new Set();
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const slotKey = `part_${String(i + 1).padStart(2, "0")}`;
    const step = uploadResults[slotKey];
    const id = step?.outputs?.["artifact-id"];
    const digest = step?.outputs?.["artifact-digest"];
    const stepOutcome = step?.outcome;

    const validReceipt =
      stepOutcome === "success" &&
      typeof id === "string" &&
      positiveIntStringPattern.test(id) &&
      typeof digest === "string" &&
      sha256Pattern.test(digest);

    if (validReceipt) {
      if (seenArtifactIds.has(id)) {
        part.uploaded = false;
        part.uploadStatus = "failed";
        part.receipt = null;
        manifest.errors.push(`Duplicate artifact-id in upload receipt for ${part.name}: ${id}`);
      } else {
        seenArtifactIds.add(id);
        part.uploaded = true;
        part.uploadStatus = "uploaded";
        part.receipt = { artifactId: id, digest };
      }
    } else {
      part.uploaded = false;
      part.uploadStatus = stepOutcome === undefined || stepOutcome === "skipped" ? "not-uploaded" : "failed";
      part.receipt = null;
      manifest.errors.push(`Missing or failed upload for ${part.name} (${slotKey}: outcome=${String(stepOutcome)})`);
    }
  }

  if (browserOutcome !== undefined) {
    manifest.outcomes.browserOutcome = browserOutcome;
    if (hasBrowserOutcomeContradiction(manifest.reportSummary.verdict, browserOutcome)) {
      if (browserOutcome === "success") {
        manifest.errors.push(
          `Contradictory browserOutcome=success for non-passing diagnostic report (${manifest.reportSummary.verdict})`,
        );
      } else {
        manifest.errors.push(`Contradictory browser step outcome: ${browserOutcome}`);
      }
    }
    manifest.testComplete = deriveExpectedTestComplete(manifest.reportSummary.verdict, manifest.outcomes, {
      requireBrowserOutcome: expectedIdentity.executionType === "remote",
    });
  }

  const browserContradiction = hasBrowserOutcomeContradiction(
    manifest.reportSummary.verdict,
    manifest.outcomes.browserOutcome,
  );
  const allPartsUploaded = parts.length > 0 && parts.every(p => p.uploaded === true);
  manifest.uploadComplete =
    manifest.packComplete === true &&
    allPartsUploaded &&
    !manifest.budgetExceeded &&
    !manifest.indexOverflow &&
    !manifest.indexTruncated &&
    !browserContradiction &&
    manifest.errors.length === 0;
  manifest.outcomes.upload =
    parts.length === 0
      ? "not-run"
      : allPartsUploaded && !manifest.indexTruncated && !manifest.indexOverflow
        ? "complete"
        : parts.some(p => p.uploaded)
          ? "incomplete"
          : "failed";

  // Check reserved transport bounds against effective reconciled limits after finalization.
  const payloadBytes = parts.reduce((sum, p) => sum + p.size, 0);
  for (const activeLim of [declaredLimits, effectiveLimits]) {
    const reservedTransport =
      payloadBytes +
      activeLim.maxFinalIndexBytes +
      (parts.length + 1) * activeLim.maxOuterZipOverheadPerArtifactBytes;
    if (reservedTransport > activeLim.maxReservedTransportBytes || reservedTransport >= activeLim.maxActualZipTotalBytes) {
      manifest.budgetExceeded = true;
      manifest.packComplete = false;
      manifest.outcomes.pack = parts.length > 0 ? "incomplete" : "failed";
      manifest.uploadComplete = false;
      manifest.errors.push(`Post-finalize reserved transport (${reservedTransport} B) exceeds limit`);
      break;
    }
  }

  manifest.partial =
    manifest.omitted.length > 0 ||
    manifest.missing.length > 0 ||
    !manifest.packComplete ||
    !manifest.uploadComplete ||
    manifest.budgetExceeded ||
    manifest.indexTruncated ||
    manifest.indexOverflow ||
    browserContradiction ||
    manifest.errors.length > 0;

  // Re-check final index size AFTER receipts & error lines are added (without extra headroom now).
  const indexMeta = await saveBoundedDiagnosticIndex(resolvedPack, manifest, effectiveLimits, {
    reserveReceiptHeadroom: false,
  });

  const ok =
    manifest.testComplete === true &&
    manifest.packComplete === true &&
    manifest.uploadComplete === true &&
    manifest.uploadAllowed === true &&
    !manifest.budgetExceeded &&
    !manifest.indexTruncated &&
    !manifest.indexOverflow &&
    manifest.missing.length === 0 &&
    !manifest.omitted.some(o => o.reason !== "omitted-by-policy") &&
    manifest.errors.length === 0;

  return {
    ok,
    manifest,
    indexPath: indexMeta.indexPath,
    indexBytes: indexMeta.bytes,
    indexSha256: indexMeta.sha256,
    statusSummary: diagnosticEvidenceStatus(manifest),
  };
}

function validateApiArtifacts(apiMetadata, expectedIdentity) {
  const list = Array.isArray(apiMetadata) ? apiMetadata : apiMetadata?.artifacts;
  if (!Array.isArray(list)) {
    throw new Error("External API metadata must be an array or { artifacts: [...] }");
  }
  const byId = new Map();
  const byName = new Map();
  const expectedRunId = Number(expectedIdentity.runId);
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!isPlainObject(item)) {
      throw new Error(`API artifact entry #${i} must be an object`);
    }
    if (!Number.isSafeInteger(item.id) || item.id <= 0) {
      throw new Error(`Invalid API artifact id at #${i}: ${String(item.id)}`);
    }
    const name = assertSafeArtifactFileName(item.name, `API artifact[${i}].name`);
    if (!Number.isSafeInteger(item.size_in_bytes) || item.size_in_bytes < 0) {
      throw new Error(`Invalid API artifact size_in_bytes for ${name}`);
    }
    const match = typeof item.digest === "string" ? apiDigestPattern.exec(item.digest) : null;
    if (!match) {
      throw new Error(`Missing or invalid API artifact digest for ${name}: ${String(item.digest)}`);
    }
    if (item.expired === true) {
      throw new Error(`API artifact ${name} is expired`);
    }
    if (!isPlainObject(item.workflow_run) || item.workflow_run.id !== expectedRunId) {
      throw new Error(
        `API artifact ${name} workflow_run.id (${String(item.workflow_run?.id)}) does not match expected runId (${expectedRunId})`,
      );
    }
    if (typeof item.workflow_run.head_sha !== "string" || item.workflow_run.head_sha !== expectedIdentity.head) {
      throw new Error(
        `API artifact ${name} workflow_run.head_sha (${String(item.workflow_run.head_sha)}) does not match expected head (${expectedIdentity.head})`,
      );
    }
    if (byId.has(item.id)) throw new Error(`Duplicate API artifact id: ${item.id}`);
    if (byName.has(name)) throw new Error(`Duplicate API artifact name: ${name}`);
    byId.set(item.id, { ...item, sha256Hex: match[1] });
    byName.set(name, { ...item, sha256Hex: match[1] });
  }
  return { byId, byName };
}

function verifyDeclaredPartSliceCoverage(manifest, partName, partSize, headerEnd) {
  const allPartSlices = [];
  for (const obj of manifest.objects) {
    for (const sl of obj.slices ?? []) {
      if (sl.part === partName) allPartSlices.push(sl);
    }
  }
  if (allPartSlices.length === 0) {
    throw new Error(`Unreferenced declared part in manifest (no object slices): ${partName}`);
  }
  const sortedAll = [...allPartSlices].sort((a, b) => a.offset - b.offset);
  let fullCursor = headerEnd;
  for (const slice of sortedAll) {
    if (slice.offset < fullCursor) {
      throw new Error(`Overlapping payload byte ranges in ${partName}`);
    }
    if (slice.offset !== fullCursor) {
      throw new Error(`Gap/unreferenced payload bytes in ${partName} at offset ${fullCursor}..${slice.offset}`);
    }
    fullCursor = slice.offset + slice.length;
  }
  if (fullCursor !== partSize) {
    throw new Error(`Unreferenced trailing payload bytes in ${partName}: ${fullCursor} != ${partSize}`);
  }
}

function validateManifestShapeAndInventory(
  manifest,
  expectedIdentity,
  {
    callerLimitOverrides,
    allowEmptyPartsOnFailure = false,
    allowOverflowIndex = false,
    requireRemoteBrowserOutcome = false,
  } = {},
) {
  if (!isPlainObject(manifest)) {
    throw new Error("Diagnostic manifest must be a plain object");
  }
  if (manifest.schema !== diagnosticEvidenceSchema) {
    throw new Error(`Unsupported diagnostic manifest schema: ${String(manifest.schema)}`);
  }
  if (manifest.mode !== diagnosticMode) {
    throw new Error(`Diagnostic manifest mode must equal ${diagnosticMode}`);
  }
  if (manifest.acceptanceEligible !== false || manifest.notAcceptanceReason !== notAcceptanceReason) {
    throw new Error("Diagnostic manifest acceptanceEligible must strictly be false");
  }
  validateDiagnosticIdentity(manifest.identity, "manifest.identity");
  assertIdentityMatchesExpected(manifest.identity, expectedIdentity, {
    requiredExecutionType: expectedIdentity.executionType,
  });
  const tierSpec = resolveTraceTierSpec(manifest.identity.traceTier);
  if (manifest.traceTier !== tierSpec.traceTier || manifest.policy !== tierSpec.packPolicy) {
    throw new Error(
      `Diagnostic manifest traceTier/policy (${String(manifest.traceTier)}/${String(manifest.policy)}) mismatch identity (${tierSpec.traceTier}/${tierSpec.packPolicy})`,
    );
  }

  const { declaredLimits, effectiveLimits } = reconcileDiagnosticLimits(manifest.limits, callerLimitOverrides);

  for (const flagKey of [
    "packComplete",
    "testComplete",
    "uploadComplete",
    "uploadAllowed",
    "partial",
    "budgetExceeded",
    "indexTruncated",
    "indexOverflow",
    "truncatedInventoryOmitted",
  ]) {
    if (typeof manifest[flagKey] !== "boolean") {
      throw new Error(`Diagnostic manifest missing boolean flag: ${flagKey}`);
    }
  }
  if (!Array.isArray(manifest.errors) || manifest.errors.some(e => typeof e !== "string")) {
    throw new Error("Diagnostic manifest.errors must be an array of strings");
  }

  const indexOh = justifyOuterZipOverhead("manifest.json", declaredLimits.maxFinalIndexBytes, {
    compressionLevel: 0,
    maxOverheadBytes: effectiveLimits.maxOuterZipOverheadPerArtifactBytes,
  });
  if (!indexOh.justified) {
    throw new Error(indexOh.reason ?? "Cannot justify outer ZIP overhead for manifest.json");
  }
  if (
    !isPlainObject(manifest.indexArtifact) ||
    manifest.indexArtifact.receiptEmbedded !== false ||
    Object.hasOwn(manifest.indexArtifact, "receipt") ||
    manifest.indexArtifact.name !== expectedIndexArtifactName(expectedIdentity) ||
    manifest.indexArtifact.file !== "manifest.json" ||
    manifest.indexArtifact.retentionDays !== effectiveLimits.retentionDays
  ) {
    throw new Error("Diagnostic manifest indexArtifact metadata invalid or self-embeds receipt");
  }

  const summary = manifest.reportSummary;
  if (
    !isPlainObject(summary) ||
    summary.schema !== diagnosticReportSchema ||
    typeof summary.reportPhase !== "string" ||
    !reportPhases.has(summary.reportPhase) ||
    typeof summary.verdict !== "string" ||
    !diagnosticVerdicts.has(summary.verdict) ||
    typeof summary.testOutcome !== "string" ||
    !testOutcomes.has(summary.testOutcome) ||
    typeof summary.playwrightStatus !== "string" ||
    !playwrightStatuses.has(summary.playwrightStatus) ||
    typeof summary.refCheck !== "string" ||
    !refCheckOutcomes.has(summary.refCheck) ||
    (summary.exitStatus !== null && (!Number.isSafeInteger(summary.exitStatus) || summary.exitStatus < 0)) ||
    (summary.signal !== null && (typeof summary.signal !== "string" || !signalPattern.test(summary.signal))) ||
    typeof summary.provenanceSha256 !== "string" ||
    !sha256Pattern.test(summary.provenanceSha256) ||
    typeof summary.reportSha256 !== "string" ||
    !sha256Pattern.test(summary.reportSha256) ||
    !Number.isSafeInteger(summary.expectedCount) ||
    summary.expectedCount < 0 ||
    !Number.isSafeInteger(summary.resultCount) ||
    summary.resultCount < 0 ||
    summary.attachmentScope !== "path-backed-only" ||
    !Array.isArray(summary.reportedAttachments)
  ) {
    throw new Error("Diagnostic manifest reportSummary missing or malformed verification metadata");
  }
  for (let i = 0; i < summary.reportedAttachments.length; i++) {
    const att = summary.reportedAttachments[i];
    if (
      !isPlainObject(att) ||
      typeof att.name !== "string" ||
      typeof att.contentType !== "string" ||
      typeof att.path !== "string"
    ) {
      throw new Error(`Invalid manifest.reportSummary.reportedAttachments[${i}]`);
    }
    safeDiagnosticPath(att.path, `reportSummary.reportedAttachments[${i}].path`);
  }

  const outcomes = manifest.outcomes;
  if (
    !isPlainObject(outcomes) ||
    typeof outcomes.test !== "string" ||
    !testOutcomes.has(outcomes.test) ||
    typeof outcomes.verdict !== "string" ||
    !diagnosticVerdicts.has(outcomes.verdict) ||
    typeof outcomes.reportPhase !== "string" ||
    !reportPhases.has(outcomes.reportPhase) ||
    typeof outcomes.refCheck !== "string" ||
    !refCheckOutcomes.has(outcomes.refCheck) ||
    typeof outcomes.pack !== "string" ||
    !packOutcomes.has(outcomes.pack) ||
    typeof outcomes.upload !== "string" ||
    !uploadOutcomes.has(outcomes.upload) ||
    (outcomes.browserOutcome !== undefined &&
      (typeof outcomes.browserOutcome !== "string" || !allowedStepOutcomes.has(outcomes.browserOutcome)))
  ) {
    throw new Error("Diagnostic manifest.outcomes invalid or missing typed fields");
  }
  if (
    outcomes.verdict !== summary.verdict ||
    outcomes.test !== summary.testOutcome ||
    outcomes.reportPhase !== summary.reportPhase ||
    outcomes.refCheck !== summary.refCheck
  ) {
    throw new Error("Diagnostic manifest.outcomes contradicts manifest.reportSummary");
  }
  const uploadFinalized = isManifestUploadFinalized(manifest);
  const mustHaveRemoteBrowserOutcome =
    expectedIdentity.executionType === "remote" && (requireRemoteBrowserOutcome || uploadFinalized);
  if (mustHaveRemoteBrowserOutcome && outcomes.browserOutcome === undefined) {
    throw new Error(
      "Remote finalized or receipt-bearing diagnostic manifest requires explicit outcomes.browserOutcome",
    );
  }
  const derivedTestComplete = deriveExpectedTestComplete(summary.verdict, outcomes, {
    requireBrowserOutcome: mustHaveRemoteBrowserOutcome,
  });
  if (manifest.testComplete !== derivedTestComplete) {
    throw new Error(
      `Diagnostic manifest testComplete (${manifest.testComplete}) contradicts outcomes/verdict (${derivedTestComplete})`,
    );
  }
  const browserContradiction = hasBrowserOutcomeContradiction(summary.verdict, outcomes.browserOutcome);
  if (browserContradiction) {
    if (manifest.uploadComplete !== false) {
      throw new Error(
        "Diagnostic manifest cannot claim uploadComplete=true when browserOutcome contradicts report verdict",
      );
    }
    if (manifest.partial !== true) {
      throw new Error("Diagnostic manifest must mark partial=true when browserOutcome contradicts report verdict");
    }
    if (manifest.errors.length === 0) {
      throw new Error("Diagnostic manifest with contradictory browserOutcome must record a non-empty error");
    }
  }

  if (!Array.isArray(manifest.entries) || !Array.isArray(manifest.objects) || !Array.isArray(manifest.parts)) {
    throw new Error("Diagnostic manifest missing entries, objects, or parts arrays");
  }
  if (!Array.isArray(manifest.omitted) || !Array.isArray(manifest.missing)) {
    throw new Error("Diagnostic manifest missing omitted or missing arrays");
  }

  if (manifest.indexOverflow) {
    if (!allowOverflowIndex) {
      throw new Error("Cannot restore from an overflowed diagnostic index (inventory omitted)");
    }
    if (
      manifest.packComplete !== false ||
      manifest.uploadComplete !== false ||
      manifest.uploadAllowed !== false ||
      manifest.indexTruncated !== true ||
      manifest.budgetExceeded !== true ||
      manifest.partial !== true ||
      manifest.entries.length !== 0 ||
      manifest.objects.length !== 0
    ) {
      throw new Error("Diagnostic manifest indexOverflow state has inconsistent flags or non-empty inventory");
    }
  }
  if (manifest.indexTruncated) {
    if (
      manifest.packComplete !== false ||
      manifest.uploadComplete !== false ||
      manifest.budgetExceeded !== true ||
      manifest.partial !== true ||
      manifest.truncatedInventoryOmitted !== true
    ) {
      throw new Error("Diagnostic manifest indexTruncated state has inconsistent flags");
    }
  }

  if (manifest.parts.length === 0) {
    if (!allowEmptyPartsOnFailure || manifest.packComplete || manifest.uploadAllowed || manifest.uploadComplete) {
      throw new Error(`Diagnostic manifest part count (${manifest.parts.length}) invalid`);
    }
  } else if (manifest.parts.length > effectiveLimits.maxParts) {
    throw new Error(
      `Diagnostic manifest part count (${manifest.parts.length}) exceeds effective maxParts (${effectiveLimits.maxParts})`,
    );
  }

  const entryMap = new Map();
  for (const entry of manifest.entries) {
    if (!isPlainObject(entry)) throw new Error("Invalid manifest entry");
    safeDiagnosticPath(entry.path, "manifest entry path");
    if (entryMap.has(entry.path)) throw new Error(`Duplicate manifest entry path: ${entry.path}`);
    if (!packableTiers.includes(entry.tier) || !tierAllowedByPackPolicy(entry.tier, tierSpec.packPolicy)) {
      throw new Error(`Forbidden entry tier in diagnostic manifest: ${String(entry.tier)} (${entry.path})`);
    }
    if (entry.tier === "tier1-triage" && isTraceOrArchiveOrVideo(entry.path)) {
      throw new Error(`Forbidden trace/video in tier1-triage: ${entry.path}`);
    }
    if (typeof entry.sha256 !== "string" || !sha256Pattern.test(entry.sha256)) {
      throw new Error(`Invalid entry sha256 for ${entry.path}`);
    }
    if (!Number.isSafeInteger(entry.size) || entry.size < 0) {
      throw new Error(`Invalid entry size for ${entry.path}`);
    }
    if (typeof entry.object !== "string" || entry.object !== `${entry.tier}:${entry.sha256}`) {
      throw new Error(`Invalid entry object reference for ${entry.path}`);
    }
    entryMap.set(entry.path, entry);
  }

  const objectMap = new Map();
  for (const object of manifest.objects) {
    if (!isPlainObject(object) || typeof object.id !== "string" || !object.id) {
      throw new Error("Invalid manifest object");
    }
    if (objectMap.has(object.id)) throw new Error(`Duplicate manifest object id: ${object.id}`);
    if (!packableTiers.includes(object.tier) || !tierAllowedByPackPolicy(object.tier, tierSpec.packPolicy)) {
      throw new Error(`Forbidden object tier: ${String(object.tier)}`);
    }
    if (typeof object.sha256 !== "string" || !sha256Pattern.test(object.sha256)) {
      throw new Error(`Invalid object sha256: ${object.id}`);
    }
    if (object.id !== `${object.tier}:${object.sha256}`) {
      throw new Error(`Object id mismatch: ${object.id}`);
    }
    if (!Number.isSafeInteger(object.size) || object.size < 0) {
      throw new Error(`Invalid object size: ${object.id}`);
    }
    if (object.encoding !== "gzip" && object.encoding !== "identity") {
      throw new Error(`Invalid object encoding: ${String(object.encoding)}`);
    }
    if (!Number.isSafeInteger(object.compressedSize) || object.compressedSize < 0) {
      throw new Error(`Invalid object compressedSize: ${object.id}`);
    }
    if (object.encoding === "identity" && object.compressedSize !== object.size) {
      throw new Error(`Identity object compressedSize (${object.compressedSize}) != size (${object.size}): ${object.id}`);
    }
    if (!Array.isArray(object.slices) || object.slices.length === 0) {
      throw new Error(`Object missing slices: ${object.id}`);
    }
    objectMap.set(object.id, object);
  }

  const referencedObjectIds = new Set();
  for (const entry of manifest.entries) {
    const object = objectMap.get(entry.object);
    if (!object || object.sha256 !== entry.sha256 || object.size !== entry.size || object.tier !== entry.tier) {
      throw new Error(`Invalid or missing object reference for entry ${entry.path}: ${entry.object}`);
    }
    referencedObjectIds.add(object.id);
  }
  for (const objectId of objectMap.keys()) {
    if (!referencedObjectIds.has(objectId)) {
      throw new Error(`Orphan object in manifest not referenced by any entry: ${objectId}`);
    }
  }

  const partMap = new Map();
  const seenFiles = new Set();
  const seenSlots = new Set();
  const seenReceiptIds = new Set();
  for (let i = 0; i < manifest.parts.length; i++) {
    const part = manifest.parts[i];
    if (!isPlainObject(part)) throw new Error("Invalid manifest part");
    const name = assertSafeArtifactFileName(part.name, "manifest part name");
    const file = safePartBasename(part.file, "manifest part file");
    if (file !== `${name}.bin`) {
      throw new Error(`Manifest part file (${file}) does not match part name (${name})`);
    }
    if (partMap.has(name) || seenFiles.has(file)) {
      throw new Error(`Duplicate manifest part name or file: ${name}`);
    }
    if (!Number.isSafeInteger(part.slot) || part.slot !== i + 1 || seenSlots.has(part.slot)) {
      throw new Error(`Invalid manifest part slot sequence at ${name}: ${String(part.slot)}`);
    }
    if (!packableTiers.includes(part.tier) || !tierAllowedByPackPolicy(part.tier, tierSpec.packPolicy)) {
      throw new Error(`Forbidden part tier: ${String(part.tier)}`);
    }
    const expectedName = expectedPartArtifactName(expectedIdentity, part.tier, part.slot);
    if (name !== expectedName) {
      throw new Error(`Manifest part name (${name}) does not match expected (${expectedName})`);
    }
    if (typeof part.sha256 !== "string" || !sha256Pattern.test(part.sha256)) {
      throw new Error(`Invalid part sha256 for ${name}`);
    }
    if (!Number.isSafeInteger(part.size) || part.size <= 0 || part.size > effectiveLimits.maxPartBytes) {
      throw new Error(`Invalid part size for ${name}: ${String(part.size)} (maxPartBytes=${effectiveLimits.maxPartBytes})`);
    }
    if (!Number.isSafeInteger(part.headerBytes) || part.headerBytes <= 0 || part.headerBytes > maxPartHeaderBytes || part.headerBytes > part.size) {
      throw new Error(`Invalid part headerBytes for ${name}`);
    }
    const recomputedOh = justifyOuterZipOverhead(file, part.size, {
      compressionLevel: 0,
      maxOverheadBytes: effectiveLimits.maxOuterZipOverheadPerArtifactBytes,
    });
    if (!recomputedOh.justified) {
      throw new Error(recomputedOh.reason ?? `Cannot justify outer ZIP overhead for ${file}`);
    }
    if (part.outerZipOverheadUpperBoundBytes !== recomputedOh.upperBoundBytes) {
      throw new Error(
        `Part outerZipOverheadUpperBoundBytes (${String(part.outerZipOverheadUpperBoundBytes)}) mismatches recomputed APPNOTE bound (${recomputedOh.upperBoundBytes}) for ${name}`,
      );
    }
    if (typeof part.uploaded !== "boolean") {
      throw new Error(`Part uploaded flag must be boolean for ${name}`);
    }
    if (part.uploaded === true) {
      if (part.uploadStatus !== "uploaded") {
        throw new Error(`Part uploadStatus must be 'uploaded' when uploaded=true for ${name}`);
      }
      const rid = part.receipt?.artifactId;
      const rdig = part.receipt?.digest;
      if (typeof rid !== "string" || !positiveIntStringPattern.test(rid) || typeof rdig !== "string" || !sha256Pattern.test(rdig)) {
        throw new Error(`Malformed upload receipt for ${name}`);
      }
      if (seenReceiptIds.has(rid)) {
        throw new Error(`Duplicate upload receipt artifactId: ${rid}`);
      }
      seenReceiptIds.add(rid);
    } else if (part.receipt !== null && part.receipt !== undefined) {
      throw new Error(`Unuploaded part ${name} cannot carry a receipt`);
    }
    seenSlots.add(part.slot);
    seenFiles.add(file);
    partMap.set(name, { ...part, recomputedOverheadUpperBoundBytes: recomputedOh.upperBoundBytes });
  }

  // Validate object <-> part slices, compressedSize = sum(slices), and complete contiguous coverage of all declared parts.
  for (const object of manifest.objects) {
    let sliceTotal = 0;
    for (const slice of object.slices) {
      if (!isPlainObject(slice) || typeof slice.part !== "string") {
        throw new Error(`Invalid slice in object ${object.id}`);
      }
      const part = partMap.get(slice.part);
      if (!part || part.tier !== object.tier) {
        throw new Error(`Missing or mismatched tier part ${slice.part} for object ${object.id}`);
      }
      if (
        !Number.isSafeInteger(slice.offset) ||
        slice.offset < part.headerBytes ||
        !Number.isSafeInteger(slice.length) ||
        slice.length < 0 ||
        slice.offset + slice.length > part.size
      ) {
        throw new Error(`Slice bounds out of range in ${part.name} for object ${object.id}`);
      }
      sliceTotal += slice.length;
    }
    if (sliceTotal !== object.compressedSize) {
      throw new Error(
        `Object compressedSize (${object.compressedSize}) does not equal sum of slice lengths (${sliceTotal}) for ${object.id}`,
      );
    }
  }
  for (const part of manifest.parts) {
    if (!manifest.indexTruncated || (!manifest.indexOverflow && part.tier === "tier1-triage")) {
      verifyDeclaredPartSliceCoverage(manifest, part.name, part.size, part.headerBytes);
    }
  }

  const omittedMap = new Map();
  for (let i = 0; i < manifest.omitted.length; i++) {
    const om = manifest.omitted[i];
    if (!isPlainObject(om)) throw new Error(`Invalid manifest.omitted[${i}]`);
    safeDiagnosticPath(om.path, `manifest.omitted[${i}].path`);
    if (entryMap.has(om.path)) throw new Error(`Path appears in both entries and omitted: ${om.path}`);
    if (omittedMap.has(om.path)) throw new Error(`Duplicate omitted path: ${om.path}`);
    if (!tierOrder.includes(om.tier)) throw new Error(`Invalid omitted tier for ${om.path}: ${String(om.tier)}`);
    if (!Number.isSafeInteger(om.size) || om.size < 0) throw new Error(`Invalid omitted size for ${om.path}`);
    if (typeof om.sha256 !== "string" || !sha256Pattern.test(om.sha256)) {
      throw new Error(`Invalid omitted sha256 for ${om.path}`);
    }
    if (om.reason === "omitted-by-policy") {
      if (tierAllowedByPackPolicy(om.tier, tierSpec.packPolicy)) {
        throw new Error(`Forbidden omitted-by-policy for allowed tier ${om.tier}: ${om.path}`);
      }
    } else if (om.reason === "truncated-budget") {
      if (!tierAllowedByPackPolicy(om.tier, tierSpec.packPolicy) || !manifest.budgetExceeded || manifest.packComplete) {
        throw new Error(`Invalid truncated-budget omission metadata for ${om.path}`);
      }
    } else {
      throw new Error(`Invalid omission reason for ${om.path}: ${String(om.reason)}`);
    }
    omittedMap.set(om.path, om);
  }

  const missingMap = new Map();
  for (let i = 0; i < manifest.missing.length; i++) {
    const miss = manifest.missing[i];
    if (!isPlainObject(miss)) throw new Error(`Invalid manifest.missing[${i}]`);
    safeDiagnosticPath(miss.path, `manifest.missing[${i}].path`);
    if (entryMap.has(miss.path) || omittedMap.has(miss.path) || missingMap.has(miss.path)) {
      throw new Error(`Duplicate or conflicting missing path: ${miss.path}`);
    }
    if (miss.reason !== "missing-on-disk") {
      throw new Error(`Invalid missing reason for ${miss.path}: ${String(miss.reason)}`);
    }
    missingMap.set(miss.path, miss);
  }

  if (!manifest.indexTruncated) {
    for (const att of summary.reportedAttachments) {
      if (!entryMap.has(att.path) && !omittedMap.has(att.path) && !missingMap.has(att.path)) {
        throw new Error(`Reported attachment missing from manifest inventory closure: ${att.path}`);
      }
    }
  }

  const tier1PartBytes = manifest.parts
    .filter(p => p.tier === "tier1-triage")
    .reduce((sum, p) => sum + p.size, 0);
  const tier2PartBytes = manifest.parts
    .filter(p => p.tier === "tier2-bounded-trace")
    .reduce((sum, p) => sum + p.size, 0);
  const totalPartBytes = tier1PartBytes + tier2PartBytes;
  if (tier1PartBytes > effectiveLimits.maxTier1PayloadBytes) {
    throw new Error(`Manifest Tier-1 parts (${tier1PartBytes} B) exceed limit (${effectiveLimits.maxTier1PayloadBytes} B)`);
  }
  if (totalPartBytes > effectiveLimits.maxTotalPayloadBytes) {
    throw new Error(`Manifest total parts (${totalPartBytes} B) exceed limit (${effectiveLimits.maxTotalPayloadBytes} B)`);
  }

  // Validate manifest.totals against actual recomputed inventory and declared limits.
  const totals = manifest.totals;
  if (!isPlainObject(totals)) throw new Error("Diagnostic manifest missing totals object");
  const expectedPackedOriginalBytes = manifest.entries.reduce((s, e) => s + e.size, 0);
  const expectedOmittedBytes = manifest.omitted.reduce((s, o) => s + o.size, 0);
  const expectedReservedOverhead = (manifest.parts.length + 1) * declaredLimits.maxOuterZipOverheadPerArtifactBytes;
  const expectedReservedTransport = totalPartBytes + declaredLimits.maxFinalIndexBytes + expectedReservedOverhead;
  if (
    totals.packedFiles !== manifest.entries.length ||
    totals.uniquePackedFiles !== manifest.objects.length ||
    totals.packedOriginalBytes !== expectedPackedOriginalBytes ||
    totals.tier1PayloadBytes !== tier1PartBytes ||
    totals.tier2PayloadBytes !== tier2PartBytes ||
    totals.payloadBytes !== totalPartBytes ||
    totals.omittedFiles !== manifest.omitted.length ||
    totals.missingFiles !== manifest.missing.length ||
    totals.reservedFinalIndexBytes !== declaredLimits.maxFinalIndexBytes ||
    totals.reservedOuterZipOverheadBytes !== expectedReservedOverhead ||
    totals.reservedTransportBytes !== expectedReservedTransport ||
    totals.maxActualZipTotalBytes !== declaredLimits.maxActualZipTotalBytes ||
    !Number.isSafeInteger(totals.observedFiles) ||
    !Number.isSafeInteger(totals.observedBytes)
  ) {
    throw new Error("Diagnostic manifest.totals mismatch recomputed inventory or limits");
  }
  if (!manifest.indexTruncated) {
    if (
      totals.observedFiles !== manifest.entries.length + manifest.omitted.length ||
      totals.observedBytes !== expectedPackedOriginalBytes + expectedOmittedBytes
    ) {
      throw new Error("Diagnostic manifest.totals observed counts mismatch entries + omitted");
    }
  } else if (
    totals.observedFiles < manifest.entries.length + manifest.omitted.length ||
    totals.observedBytes < expectedPackedOriginalBytes + expectedOmittedBytes
  ) {
    throw new Error("Diagnostic manifest.totals observed counts smaller than packed + omitted");
  }

  // Enforce effective reconciled reservation bounds whenever pack/upload claims readiness.
  const effectiveReservedOverhead = (manifest.parts.length + 1) * effectiveLimits.maxOuterZipOverheadPerArtifactBytes;
  const effectiveReservedTransport = totalPartBytes + effectiveLimits.maxFinalIndexBytes + effectiveReservedOverhead;
  if (manifest.packComplete || manifest.uploadAllowed || manifest.uploadComplete) {
    if (
      effectiveReservedTransport > effectiveLimits.maxReservedTransportBytes ||
      effectiveReservedTransport >= effectiveLimits.maxActualZipTotalBytes
    ) {
      throw new Error(
        `Manifest reserved transport (${effectiveReservedTransport} B) violates effective limits (reserved<=${effectiveLimits.maxReservedTransportBytes}, actual<${effectiveLimits.maxActualZipTotalBytes})`,
      );
    }
  }
  if (manifest.packComplete) {
    if (
      manifest.parts.length === 0 ||
      manifest.budgetExceeded ||
      manifest.missing.length > 0 ||
      manifest.omitted.some(o => o.reason !== "omitted-by-policy") ||
      manifest.outcomes.pack !== "complete" ||
      (!manifest.uploadComplete && manifest.outcomes.upload === "not-run" && manifest.errors.length > 0)
    ) {
      throw new Error("Diagnostic manifest claims packComplete=true despite incomplete/error state");
    }
  }
  if (manifest.uploadComplete) {
    if (
      !manifest.packComplete ||
      !manifest.parts.every(p => p.uploaded === true) ||
      manifest.outcomes.upload !== "complete" ||
      hasBrowserOutcomeContradiction(manifest.reportSummary.verdict, manifest.outcomes.browserOutcome) ||
      manifest.errors.length > 0
    ) {
      throw new Error("Diagnostic manifest claims uploadComplete=true despite incomplete pack or part upload");
    }
  }
  if (manifest.outcomes.upload === "complete") {
    if (manifest.parts.length === 0 || !manifest.parts.every(p => p.uploaded === true)) {
      throw new Error("Diagnostic manifest claims outcomes.upload='complete' despite missing part uploads");
    }
  }

  return { declaredLimits, effectiveLimits, entryMap, objectMap, partMap, omittedMap, missingMap };
}

async function verifyPartHeader(partPath, part, expectedIdentity) {
  const handle = await open(partPath, "r");
  try {
    const readLen = Math.min(part.size, maxPartHeaderBytes + 64);
    const buf = Buffer.alloc(readLen);
    const { bytesRead } = await handle.read(buf, 0, readLen, 0);
    const newlineIndex = buf.subarray(0, bytesRead).indexOf(0x0a);
    if (newlineIndex < 0 || newlineIndex + 1 > maxPartHeaderBytes) {
      throw new Error(`Missing or oversized part header in ${part.name}`);
    }
    const header = JSON.parse(buf.subarray(0, newlineIndex).toString("utf8"));
    const expectedKeys = ["schema", "mode", "acceptanceEligible", "part", "slot", "tier", "identity"];
    if (!isPlainObject(header) || Object.keys(header).length !== expectedKeys.length) {
      throw new Error(`Invalid part header keys in ${part.name}`);
    }
    for (const key of expectedKeys) {
      if (!Object.hasOwn(header, key)) throw new Error(`Part header missing key ${key} in ${part.name}`);
    }
    if (header.schema !== diagnosticPartHeaderSchema) {
      throw new Error(`Invalid part header schema in ${part.name}: ${String(header.schema)}`);
    }
    if (header.mode !== diagnosticMode || header.acceptanceEligible !== false) {
      throw new Error(`Invalid diagnostic mode/acceptanceEligible in part header ${part.name}`);
    }
    if (header.part !== part.name || header.slot !== part.slot || header.tier !== part.tier) {
      throw new Error(`Part header metadata mismatch in ${part.name}`);
    }
    if (newlineIndex + 1 !== part.headerBytes) {
      throw new Error(`Part header byte length mismatch in ${part.name}`);
    }
    validatePartHeaderIdentity(header.identity, `${part.name}.header.identity`);
    assertPartHeaderIdentityMatches(header.identity, expectedIdentity, {
      requiredExecutionType: expectedIdentity.executionType,
    });
    return newlineIndex + 1;
  } finally {
    await handle.close();
  }
}

export async function restoreDiagnosticEvidence({
  indexPath,
  partsDir,
  zipsDir,
  indexZipPath,
  apiMetadata,
  outputDir,
  expectedIdentity,
  tiers = [],
  paths = [],
  allowLocalUnuploaded = false,
  limits: limitOverrides,
}) {
  const callerLimits = resolveEffectiveLimits(limitOverrides);
  validateExpectedIdentity(expectedIdentity);

  const isRemote = expectedIdentity.executionType === "remote";
  if (isRemote && allowLocalUnuploaded) {
    throw new Error("Remote diagnostic restore forbids allowLocalUnuploaded bypass");
  }
  if (isRemote && (!zipsDir || !apiMetadata)) {
    throw new Error("Remote diagnostic restore requires zipsDir and external apiMetadata (cannot bypass ZIP/CRC/API verification)");
  }

  assertSafeToken(outputDir, "outputDir");
  const resolvedOutput = resolve(outputDir);

  if (!Array.isArray(tiers) || new Set(tiers).size !== tiers.length) {
    throw new Error("tiers must be an array of unique tier names");
  }
  for (const tier of tiers) {
    if (!packableTiers.includes(tier)) {
      throw new Error(`Unsupported diagnostic restore tier: ${String(tier)}`);
    }
  }
  if (!Array.isArray(paths) || new Set(paths).size !== paths.length) {
    throw new Error("paths must be an array of unique exact relative paths");
  }
  for (const p of paths) {
    safeDiagnosticPath(p, "restore path selector");
    if (/[*?[\]]/.test(p)) {
      throw new Error(`Wildcard/glob patterns are forbidden in --path selector: ${p}`);
    }
  }

  let workingPartsDir = partsDir ? resolve(partsDir) : null;
  let workingIndexPath = indexPath ? resolve(indexPath) : null;
  let tempExtractDir = null;
  const zipVerification = {
    verified: false,
    fullCrcVerified: false,
    actualZipBytes: null,
    indexZip: null,
    partZips: [],
  };

  try {
    if (zipsDir !== undefined) {
      if (!apiMetadata) {
        throw new Error("ZIP-backed diagnostic restore requires external apiMetadata");
      }
      const resolvedZipsDir = resolve(zipsDir);
      if (isWithinOrEqualPath(resolvedOutput, resolvedZipsDir)) {
        throw new Error("outputDir cannot be inside zipsDir");
      }

      const api = validateApiArtifacts(apiMetadata, expectedIdentity);
      const expectedIndexName = expectedIndexArtifactName(expectedIdentity);
      const apiIndex = api.byName.get(expectedIndexName);
      if (!apiIndex) {
        throw new Error(`Missing index artifact ${expectedIndexName} in external API metadata`);
      }

      tempExtractDir = await mkdtemp(join(tmpdir(), "amfv-diag-restore-"));
      const resolvedIndexZip = resolve(indexZipPath ?? join(resolvedZipsDir, `${expectedIndexName}.zip`));
      const indexZipDigest = await digestRegularFile(resolvedIndexZip, "index ZIP");
      if (indexZipDigest.size !== apiIndex.size_in_bytes) {
        throw new Error(
          `Index ZIP size (${indexZipDigest.size}) mismatches API size_in_bytes (${apiIndex.size_in_bytes})`,
        );
      }
      if (indexZipDigest.sha256 !== apiIndex.sha256Hex) {
        throw new Error(
          `Index ZIP SHA-256 (${indexZipDigest.sha256}) mismatches API digest (${apiIndex.sha256Hex})`,
        );
      }

      const initialIndexOh = justifyOuterZipOverhead("manifest.json", callerLimits.maxFinalIndexBytes, {
        compressionLevel: 0,
        maxOverheadBytes: callerLimits.maxOuterZipOverheadPerArtifactBytes,
      });
      if (!initialIndexOh.justified) {
        throw new Error(initialIndexOh.reason ?? "Cannot justify index ZIP overhead");
      }

      const extractedManifestPath = join(tempExtractDir, "manifest.json");
      const indexZipRes = await verifyAndExtractSingleFileZip(resolvedIndexZip, extractedManifestPath, {
        expectedFileName: "manifest.json",
        maxZipBytes: callerLimits.maxFinalIndexBytes + initialIndexOh.upperBoundBytes,
        maxUncompressedBytes: callerLimits.maxFinalIndexBytes,
      });

      zipVerification.indexZip = {
        artifactId: apiIndex.id,
        name: apiIndex.name,
        zipSize: indexZipRes.zipSize,
        zipSha256: indexZipRes.zipSha256,
        uncompressedSize: indexZipRes.uncompressedSize,
        entryCrc32: indexZipRes.crc32,
        fullCrcVerified: true,
      };
      workingIndexPath = extractedManifestPath;
      workingPartsDir = tempExtractDir;
    } else {
      if (!workingIndexPath || !workingPartsDir) {
        throw new Error("Local diagnostic restore requires both indexPath and partsDir");
      }
      if (isWithinOrEqualPath(resolvedOutput, workingPartsDir)) {
        throw new Error("outputDir cannot be inside partsDir");
      }
    }

    const indexDigest = await digestRegularFile(workingIndexPath, "diagnostic index");
    if (indexDigest.size > callerLimits.maxFinalIndexBytes) {
      throw new Error(`Diagnostic index size (${indexDigest.size}) exceeds limit (${callerLimits.maxFinalIndexBytes})`);
    }
    const manifest = JSON.parse(await readFile(workingIndexPath, "utf8"));
    const { effectiveLimits, entryMap, objectMap, partMap, omittedMap, missingMap } =
      validateManifestShapeAndInventory(manifest, expectedIdentity, {
        callerLimitOverrides: limitOverrides,
        allowEmptyPartsOnFailure: false,
        allowOverflowIndex: false,
        requireRemoteBrowserOutcome: !allowLocalUnuploaded,
      });

    if (indexDigest.size > effectiveLimits.maxFinalIndexBytes) {
      throw new Error(
        `Diagnostic index size (${indexDigest.size}) exceeds effective maxFinalIndexBytes (${effectiveLimits.maxFinalIndexBytes})`,
      );
    }
    if (zipVerification.indexZip) {
      const reconciledIndexOh = justifyOuterZipOverhead("manifest.json", effectiveLimits.maxFinalIndexBytes, {
        compressionLevel: 0,
        maxOverheadBytes: effectiveLimits.maxOuterZipOverheadPerArtifactBytes,
      });
      if (!reconciledIndexOh.justified) {
        throw new Error(reconciledIndexOh.reason ?? "Cannot justify reconciled index ZIP overhead");
      }
      const maxIndexZipBytes = indexDigest.size + reconciledIndexOh.upperBoundBytes;
      if (zipVerification.indexZip.zipSize > maxIndexZipBytes) {
        throw new Error(
          `Index ZIP size (${zipVerification.indexZip.zipSize}) exceeds recomputed APPNOTE bound (${maxIndexZipBytes})`,
        );
      }
    }

    const isSubsetRestore = paths.length > 0 || tiers.length > 0;
    if (!isSubsetRestore) {
      if (
        manifest.packComplete !== true ||
        (!allowLocalUnuploaded && manifest.uploadComplete !== true) ||
        manifest.budgetExceeded ||
        manifest.indexTruncated ||
        manifest.missing.length > 0 ||
        manifest.errors.length > 0 ||
        manifest.omitted.some(o => o.reason !== "omitted-by-policy")
      ) {
        throw new Error("Full diagnostic bundle restore rejected: pack or upload is incomplete or has errors/budget omissions");
      }
    }

    let selectedEntries;
    if (paths.length > 0) {
      selectedEntries = paths.map(p => {
        const entry = entryMap.get(p);
        if (!entry) {
          throw new Error(`Missing selected diagnostic path in manifest: ${p}`);
        }
        if (tiers.length > 0 && !tiers.includes(entry.tier)) {
          throw new Error(`Selected path ${p} (${entry.tier}) is outside requested tiers [${tiers.join(", ")}]`);
        }
        return entry;
      });
    } else if (tiers.length > 0) {
      const selectedTierSet = new Set(tiers);
      for (const o of manifest.omitted) {
        if (selectedTierSet.has(o.tier) && o.reason === "truncated-budget") {
          throw new Error(`Requested tier ${o.tier} suffered budget truncation (${o.path})`);
        }
      }
      for (const miss of manifest.missing) {
        if (selectedTierSet.has("tier1-triage")) {
          throw new Error(`Requested tier1-triage has missing attachment on disk: ${miss.path}`);
        }
      }
      selectedEntries = manifest.entries.filter(entry => selectedTierSet.has(entry.tier));
      if (!selectedEntries.length) {
        throw new Error(`No entries available in manifest for requested tiers: ${tiers.join(", ")}`);
      }
    } else {
      selectedEntries = [...manifest.entries];
      if (!selectedEntries.length) {
        throw new Error("Manifest contains no entries to restore");
      }
    }

    if (paths.length === 0 && (tiers.length === 0 || tiers.includes("tier1-triage"))) {
      if (!entryMap.has(diagnosticProvenanceFileName) || !entryMap.has(diagnosticReportFileName)) {
        throw new Error("Tier-1 diagnostic bundle must contain ci-diagnostic-provenance.json and ci-diagnostic-report.json");
      }
    }

    const neededObjects = new Set();
    const neededPartNames = new Set();
    const selectedSlicesByPart = new Map();

    for (const entry of selectedEntries) {
      const object = objectMap.get(entry.object);
      if (!object || object.sha256 !== entry.sha256 || object.size !== entry.size || object.tier !== entry.tier) {
        throw new Error(`Invalid object reference for ${entry.path}`);
      }
      if (neededObjects.has(object.id)) continue;
      neededObjects.add(object.id);

      for (const slice of object.slices) {
        const part = partMap.get(slice.part);
        if (!allowLocalUnuploaded && part.uploaded !== true) {
          throw new Error(`Needed part ${part.name} was not uploaded (receipt missing or upload failed)`);
        }
        neededPartNames.add(part.name);
        if (!selectedSlicesByPart.has(part.name)) selectedSlicesByPart.set(part.name, []);
        selectedSlicesByPart.get(part.name).push(slice);
      }
    }

    if (!isSubsetRestore) {
      if (neededObjects.size !== manifest.objects.length || neededPartNames.size !== manifest.parts.length) {
        throw new Error(
          `Full restore coverage incomplete: objects=${neededObjects.size}/${manifest.objects.length}, parts=${neededPartNames.size}/${manifest.parts.length}`,
        );
      }
    }

    // If ZIP-backed / remote, verify API metadata and extract + CRC-32 verify every needed part ZIP,
    // and check total bundle ZIP size < effectiveLimits.maxActualZipTotalBytes (< 50 MiB).
    if (zipsDir !== undefined) {
      const resolvedZipsDir = resolve(zipsDir);
      const api = validateApiArtifacts(apiMetadata, expectedIdentity);
      const expectedIndexName = expectedIndexArtifactName(expectedIdentity);
      const apiIndex = api.byName.get(expectedIndexName);

      // Sum all declared artifacts of this bundle present in API metadata to reject >= 50 MiB bundles.
      let totalBundleZipBytes = apiIndex.size_in_bytes;
      for (const part of manifest.parts) {
        const apiCandidate = api.byName.get(part.name);
        if (apiCandidate) {
          totalBundleZipBytes += apiCandidate.size_in_bytes;
        } else if (!isSubsetRestore) {
          throw new Error(`Missing API metadata for declared part ${part.name} during full restore`);
        }
      }
      if (totalBundleZipBytes >= effectiveLimits.maxActualZipTotalBytes) {
        throw new Error(
          `Actual bundle ZIP total (${totalBundleZipBytes} B) violates < ${effectiveLimits.maxActualZipTotalBytes} B limit`,
        );
      }

      for (const partName of neededPartNames) {
        const part = partMap.get(partName);
        if (part.uploaded !== true || !part.receipt) {
          throw new Error(`Part ${partName} has no valid upload receipt`);
        }
        const apiPart = api.byId.get(Number(part.receipt.artifactId));
        if (!apiPart) {
          throw new Error(`Missing API metadata for part ${partName} (artifactId=${part.receipt.artifactId})`);
        }
        if (apiPart.name !== part.name) {
          throw new Error(`API artifact name (${apiPart.name}) mismatches part name (${part.name})`);
        }
        if (apiPart.sha256Hex !== part.receipt.digest) {
          throw new Error(`API digest (${apiPart.sha256Hex}) mismatches receipt digest (${part.receipt.digest}) for ${partName}`);
        }
        // Recompute APPNOTE overhead bound rather than trusting manifest.part.outerZipOverheadUpperBoundBytes.
        const maxPartZipBytes = part.size + part.recomputedOverheadUpperBoundBytes;
        if (apiPart.size_in_bytes > maxPartZipBytes) {
          throw new Error(
            `API ZIP size (${apiPart.size_in_bytes}) exceeds justified APPNOTE bound (${maxPartZipBytes}) for ${partName}`,
          );
        }

        const partZipPath = join(resolvedZipsDir, `${part.name}.zip`);
        const partZipDigest = await digestRegularFile(partZipPath, `part ZIP ${part.name}`);
        if (partZipDigest.size !== apiPart.size_in_bytes || partZipDigest.sha256 !== apiPart.sha256Hex) {
          throw new Error(`Downloaded part ZIP ${part.name}.zip fails API size/digest verification`);
        }

        const extractedPartPath = join(workingPartsDir, part.file);
        const partZipRes = await verifyAndExtractSingleFileZip(partZipPath, extractedPartPath, {
          expectedFileName: part.file,
          expectedSha256: part.sha256,
          maxZipBytes: maxPartZipBytes,
          maxUncompressedBytes: part.size,
        });
        zipVerification.partZips.push({
          artifactId: apiPart.id,
          name: apiPart.name,
          zipSize: partZipRes.zipSize,
          zipSha256: partZipRes.zipSha256,
          entryCrc32: partZipRes.crc32,
          fullCrcVerified: true,
        });
      }
      zipVerification.verified = true;
      zipVerification.fullCrcVerified = true;
      zipVerification.actualZipBytes =
        zipVerification.indexZip.zipSize +
        zipVerification.partZips.reduce((sum, item) => sum + item.zipSize, 0);
    }

    // Verify needed part files (.bin), headers, and byte ranges.
    for (const partName of neededPartNames) {
      const part = partMap.get(partName);
      const partPath = join(workingPartsDir, part.file);
      const actual = await digestRegularFile(partPath, `part ${partName}`);
      if (actual.sha256 !== part.sha256 || actual.size !== part.size) {
        throw new Error(`Corrupt or mismatched payload part ${partName}`);
      }
      const headerEnd = await verifyPartHeader(partPath, part, expectedIdentity);

      if (!manifest.indexTruncated || part.tier === "tier1-triage") {
        verifyDeclaredPartSliceCoverage(manifest, partName, part.size, headerEnd);
      }

      const selectedSlices = selectedSlicesByPart.get(partName);
      const sortedSelected = [...selectedSlices].sort((a, b) => a.offset - b.offset);
      let cursor = headerEnd;
      for (const slice of sortedSelected) {
        if (slice.offset < cursor) {
          throw new Error(`Overlapping selected payload byte ranges in ${partName}`);
        }
        cursor = slice.offset + slice.length;
      }
    }

    // Create fresh output directory (EEXIST fails immediately without deleting existing data).
    await mkdir(resolvedOutput);
    const realOutput = await realpath(resolvedOutput);

    let metadataVerification = {
      provenanceVerified: false,
      reportVerified: false,
      reportAttachmentClosureVerified: false,
      attachmentScope: "path-backed-only",
      status: "unavailable-not-selected",
      note: "Diagnostic provenance/report were not selected; report-level verification was not performed",
    };
    let verifiedReportMeta = null;

    try {
      const restoredByObject = new Map();
      for (const entry of selectedEntries) {
        const target = join(resolvedOutput, entry.path);
        await mkdir(dirname(target), { recursive: true });
        const realTargetDir = await realpath(dirname(target));
        if (!isWithinOrEqualPath(realTargetDir, realOutput)) {
          throw new Error(`Restored path escapes output directory: ${entry.path}`);
        }

        if (restoredByObject.has(entry.object)) {
          await copyFile(restoredByObject.get(entry.object), target, constants.COPYFILE_EXCL);
          continue;
        }

        const object = objectMap.get(entry.object);
        async function* sliceStream() {
          for (const slice of object.slices) {
            if (slice.length === 0) continue;
            const partFile = partMap.get(slice.part).file;
            yield* createReadStream(join(workingPartsDir, partFile), {
              start: slice.offset,
              end: slice.offset + slice.length - 1,
            });
          }
        }

        const sha = createHash("sha256");
        let bytesWritten = 0;
        const verifier = new Transform({
          transform(chunk, _encoding, callback) {
            bytesWritten += chunk.length;
            if (bytesWritten > entry.size) {
              callback(new Error(`Expanded data exceeds declared size for ${entry.path}`));
              return;
            }
            sha.update(chunk);
            callback(null, chunk);
          },
        });

        const stages = [Readable.from(sliceStream())];
        if (object.encoding === "gzip") {
          stages.push(createGunzip());
        }
        stages.push(verifier, createWriteStream(target, { flags: "wx" }));
        await pipeline(stages);

        if (bytesWritten !== entry.size || sha.digest("hex") !== entry.sha256) {
          throw new Error(`Restored file size/hash mismatch for ${entry.path}`);
        }
        restoredByObject.set(entry.object, target);
      }

      const provEntry = selectedEntries.find(e => e.path === diagnosticProvenanceFileName);
      const repEntry = selectedEntries.find(e => e.path === diagnosticReportFileName);

      if (provEntry && repEntry) {
        const provPath = join(resolvedOutput, diagnosticProvenanceFileName);
        const repPath = join(resolvedOutput, diagnosticReportFileName);
        const provDigest = await digestRegularFile(provPath, "restored provenance");
        const repDigest = await digestRegularFile(repPath, "restored report");
        const provenanceObj = loadDiagnosticProvenance(provPath);
        const reportObj = loadDiagnosticReport(repPath, {
          expectedIdentity,
          requiredExecutionType: expectedIdentity.executionType,
          verifyStoredVerdict: true,
        });
        verifiedReportMeta = verifyReportAndAttachmentClosure({
          provenanceObj,
          provenanceSha256: provDigest.sha256,
          reportObj,
          reportSha256: repDigest.sha256,
          manifest,
          expectedIdentity,
          entryMap,
          omittedMap,
          missingMap,
          checkAttachmentClosure: !manifest.indexTruncated,
        });
        metadataVerification = {
          provenanceVerified: true,
          reportVerified: true,
          reportAttachmentClosureVerified: verifiedReportMeta.reportAttachmentClosureVerified,
          attachmentScope: "path-backed-only",
          status: verifiedReportMeta.reportAttachmentClosureVerified
            ? "verified"
            : "partial-truncated-index",
          note: verifiedReportMeta.reportAttachmentClosureVerified
            ? null
            : "Index was truncated before upload; report verdict/outcomes verified, full attachment closure unavailable",
        };
      } else if (provEntry) {
        const provPath = join(resolvedOutput, diagnosticProvenanceFileName);
        const provDigest = await digestRegularFile(provPath, "restored provenance");
        if (provDigest.sha256 !== manifest.reportSummary.provenanceSha256) {
          throw new Error("Restored diagnostic provenance SHA-256 mismatches manifest.reportSummary.provenanceSha256");
        }
        const restoredProv = loadDiagnosticProvenance(provPath);
        assertIdentityMatchesExpected(restoredProv, expectedIdentity, {
          requiredExecutionType: expectedIdentity.executionType,
        });
        metadataVerification = {
          provenanceVerified: true,
          reportVerified: false,
          reportAttachmentClosureVerified: false,
          attachmentScope: "path-backed-only",
          status: "partial-metadata-only",
          note: "Diagnostic report was not selected; report-level verification was not performed",
        };
      } else if (repEntry) {
        const repPath = join(resolvedOutput, diagnosticReportFileName);
        const repDigest = await digestRegularFile(repPath, "restored report");
        if (repDigest.sha256 !== manifest.reportSummary.reportSha256) {
          throw new Error("Restored diagnostic report SHA-256 mismatches manifest.reportSummary.reportSha256");
        }
        const restoredReport = loadDiagnosticReport(repPath, {
          expectedIdentity,
          requiredExecutionType: expectedIdentity.executionType,
          verifyStoredVerdict: true,
        });
        const restoredEval = evaluateDiagnosticReport(restoredReport, {
          expectedIdentity,
          requiredExecutionType: expectedIdentity.executionType,
          verifyStoredVerdict: true,
        });
        assertReportMatchesManifestSummary(restoredReport, restoredEval, manifest);
        verifiedReportMeta = { report: restoredReport, evaluation: restoredEval };
        metadataVerification = {
          provenanceVerified: false,
          reportVerified: true,
          reportAttachmentClosureVerified: false,
          attachmentScope: "path-backed-only",
          status: "partial-metadata-only",
          note: "Diagnostic provenance was not selected; full provenance cross-check was not performed",
        };
      }
    } catch (error) {
      await rm(resolvedOutput, { recursive: true, force: true }).catch(() => {});
      throw error;
    }

    const unselectedIncomplete =
      !manifest.packComplete ||
      !manifest.uploadComplete ||
      manifest.budgetExceeded ||
      manifest.indexTruncated ||
      manifest.missing.length > 0 ||
      manifest.omitted.length > 0 ||
      manifest.errors.length > 0;

    const partial =
      isSubsetRestore ||
      manifest.omitted.length > 0 ||
      manifest.missing.length > 0 ||
      !manifest.packComplete ||
      !manifest.uploadComplete ||
      manifest.errors.length > 0;

    const verifiedVerdict = verifiedReportMeta ? verifiedReportMeta.evaluation.verdict : manifest.outcomes.verdict;
    const requireBrowserOutcome =
      expectedIdentity.executionType === "remote" && (!allowLocalUnuploaded || isManifestUploadFinalized(manifest));
    const verifiedTestComplete = verifiedReportMeta
      ? deriveExpectedTestComplete(verifiedReportMeta.evaluation.verdict, manifest.outcomes, { requireBrowserOutcome })
      : manifest.testComplete;
    const browserOutcomeContradiction = hasBrowserOutcomeContradiction(
      verifiedVerdict,
      manifest.outcomes.browserOutcome,
    );

    return {
      diagnosticOnly: true,
      acceptanceEligible: false,
      notAcceptanceReason,
      fullInventoryVerified: false,
      partial,
      unselectedIncomplete,
      files: selectedEntries.length,
      restoredTiers: [...new Set(selectedEntries.map(e => e.tier))],
      selectedPaths: selectedEntries.map(e => e.path),
      omitted: manifest.omitted,
      missing: manifest.missing,
      zipVerification,
      metadataVerification,
      bundleStatus: {
        source: verifiedReportMeta ? "verified-restored-report" : "manifest-unverified-report",
        verdict: verifiedReportMeta ? verifiedReportMeta.evaluation.verdict : manifest.outcomes.verdict,
        testOutcome: verifiedReportMeta ? verifiedReportMeta.evaluation.testOutcome : manifest.outcomes.test,
        reportPhase: verifiedReportMeta ? verifiedReportMeta.report.reportPhase : manifest.outcomes.reportPhase,
        refCheck: verifiedReportMeta ? verifiedReportMeta.report.outcomes.refCheck : manifest.outcomes.refCheck,
        exitStatus: verifiedReportMeta ? verifiedReportMeta.report.outcomes.exitStatus : manifest.reportSummary.exitStatus,
        signal: verifiedReportMeta ? verifiedReportMeta.report.outcomes.signal : manifest.reportSummary.signal,
        browserOutcome: manifest.outcomes.browserOutcome ?? null,
        browserOutcomeContradiction,
        packOutcome: manifest.outcomes.pack,
        uploadOutcome: manifest.outcomes.upload,
        packComplete: manifest.packComplete,
        testComplete: verifiedTestComplete,
        uploadComplete: manifest.uploadComplete,
        budgetExceeded: manifest.budgetExceeded,
        indexTruncated: manifest.indexTruncated,
        indexOverflow: manifest.indexOverflow,
        policy: manifest.policy,
        traceTier: manifest.traceTier,
        errors: manifest.errors,
      },
      identity: manifest.identity,
    };
  } finally {
    if (tempExtractDir) {
      await rm(tempExtractDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

export async function restoreRemoteDiagnosticBundle({
  zipsDir,
  indexZipPath,
  apiMetadata,
  outputDir,
  expectedIdentity,
  tiers = [],
  paths = [],
  limits,
}) {
  validateExpectedIdentity(expectedIdentity, { requiredExecutionType: "remote" });
  return restoreDiagnosticEvidence({
    zipsDir,
    indexZipPath,
    apiMetadata,
    outputDir,
    expectedIdentity,
    tiers,
    paths,
    allowLocalUnuploaded: false,
    limits,
  });
}

function parseOptionalIntFlag(raw, flag) {
  const num = Number(raw);
  if (!Number.isSafeInteger(num) || num <= 0) {
    throw new Error(`Invalid integer value for ${flag}: ${String(raw)}`);
  }
  return num;
}

export async function runDiagnosticEvidenceCli(argv, env = process.env) {
  const [command, ...rest] = argv;
  if (command === "pack") {
    const [source, dest, identityPath, ...opts] = rest;
    if (!source || !dest || !identityPath || source.startsWith("--") || dest.startsWith("--") || identityPath.startsWith("--")) {
      throw new Error(
        "Usage: evidence.mjs pack SOURCE DEST EXPECTED_IDENTITY_JSON [--github-output FILE] [--max-tier1-bytes N] [--max-total-bytes N] [--max-part-bytes N] [--max-index-bytes N] [--max-parts N]",
      );
    }
    let githubOutput = env.GITHUB_OUTPUT;
    const limitsOverride = {};
    for (let i = 0; i < opts.length; i++) {
      const flag = opts[i];
      const next = opts[i + 1];
      if (flag === "--github-output" && next) {
        githubOutput = next;
        i++;
      } else if (flag === "--max-tier1-bytes" && next) {
        limitsOverride.maxTier1PayloadBytes = parseOptionalIntFlag(next, flag);
        i++;
      } else if (flag === "--max-total-bytes" && next) {
        limitsOverride.maxTotalPayloadBytes = parseOptionalIntFlag(next, flag);
        i++;
      } else if (flag === "--max-part-bytes" && next) {
        limitsOverride.maxPartBytes = parseOptionalIntFlag(next, flag);
        i++;
      } else if (flag === "--max-index-bytes" && next) {
        limitsOverride.maxFinalIndexBytes = parseOptionalIntFlag(next, flag);
        i++;
      } else if (flag === "--max-parts" && next) {
        limitsOverride.maxParts = parseOptionalIntFlag(next, flag);
        i++;
      } else {
        throw new Error(`Unknown pack option: ${flag}`);
      }
    }

    const expectedIdentity = JSON.parse(await readFile(resolve(identityPath), "utf8"));
    const result = await packDiagnosticEvidence(source, dest, expectedIdentity, {
      limits: Object.keys(limitsOverride).length ? limitsOverride : undefined,
    });

    if (githubOutput) {
      const lines = Object.entries(result.outputs).map(([k, v]) => `${k}=${v}`);
      await appendFile(githubOutput, lines.join("\n") + "\n", "utf8");
    }

    return {
      exitCode: result.manifest.packComplete && result.manifest.errors.length === 0 ? 0 : 1,
      payload: {
        diagnosticOnly: true,
        acceptanceEligible: false,
        packComplete: result.manifest.packComplete,
        testComplete: result.manifest.testComplete,
        uploadAllowed: result.manifest.uploadAllowed,
        budgetExceeded: result.manifest.budgetExceeded,
        partial: result.manifest.partial,
        outcomes: result.manifest.outcomes,
        totals: result.manifest.totals,
        parts: result.manifest.parts.map(p => ({ slot: p.slot, name: p.name, tier: p.tier, size: p.size })),
        outputs: result.outputs,
        errors: result.manifest.errors,
      },
    };
  }

  if (command === "finalize") {
    const [packDir, ...opts] = rest;
    if (!packDir || packDir.startsWith("--")) {
      throw new Error(
        "Usage: evidence.mjs finalize PACK_DIR --expected-identity FILE [--upload-results FILE] [--browser-outcome STR] [--github-step-summary FILE]",
      );
    }
    let expectedIdentityPath;
    let uploadResultsPath;
    let browserOutcome = env.BROWSER_OUTCOME;
    let stepSummaryPath = env.GITHUB_STEP_SUMMARY;
    for (let i = 0; i < opts.length; i++) {
      const flag = opts[i];
      const next = opts[i + 1];
      if (flag === "--expected-identity" && next) {
        expectedIdentityPath = next;
        i++;
      } else if (flag === "--upload-results" && next) {
        uploadResultsPath = next;
        i++;
      } else if (flag === "--browser-outcome" && next) {
        browserOutcome = next;
        i++;
      } else if (flag === "--github-step-summary" && next) {
        stepSummaryPath = next;
        i++;
      } else {
        throw new Error(`Unknown finalize option: ${flag}`);
      }
    }

    if (!expectedIdentityPath) {
      throw new Error("Usage: evidence.mjs finalize PACK_DIR --expected-identity FILE [--upload-results FILE] [--browser-outcome STR] [--github-step-summary FILE]");
    }
    assertIndependentExpectedIdentityPath(expectedIdentityPath, resolve(packDir));

    const expectedIdentity = JSON.parse(await readFile(resolve(expectedIdentityPath), "utf8"));
    const uploadResults = uploadResultsPath
      ? JSON.parse(await readFile(resolve(uploadResultsPath), "utf8"))
      : env.UPLOAD_RESULTS
        ? JSON.parse(env.UPLOAD_RESULTS)
        : {};

    const result = await finalizeDiagnosticUploads(packDir, uploadResults, {
      expectedIdentity,
      browserOutcome,
    });

    if (stepSummaryPath) {
      const totals = result.manifest.totals;
      const lines = [
        "### Diagnostic Evidence Bundle (NOT Full Acceptance)",
        "",
        result.statusSummary,
        "",
        `Files: packed ${totals.packedFiles}/${totals.observedFiles}, omitted ${totals.omittedFiles}, missing ${totals.missingFiles}.`,
        `Payload bytes: ${totals.payloadBytes} (Tier-1: ${totals.tier1PayloadBytes}), parts: ${result.manifest.parts.length}/${result.manifest.limits.maxParts}, index bytes: ${result.indexBytes}.`,
        "",
        ...result.manifest.errors.map(err => `- ${String(err).replaceAll("\n", " ")}`),
        "",
      ];
      await appendFile(stepSummaryPath, lines.join("\n"), "utf8");
    }

    return {
      exitCode: result.ok ? 0 : 1,
      payload: {
        ok: result.ok,
        diagnosticOnly: true,
        acceptanceEligible: false,
        statusSummary: result.statusSummary,
        indexBytes: result.indexBytes,
        indexSha256: result.indexSha256,
        outcomes: result.manifest.outcomes,
        packComplete: result.manifest.packComplete,
        testComplete: result.manifest.testComplete,
        uploadComplete: result.manifest.uploadComplete,
        budgetExceeded: result.manifest.budgetExceeded,
        indexTruncated: result.manifest.indexTruncated,
        indexOverflow: result.manifest.indexOverflow,
        errors: result.manifest.errors,
      },
    };
  }

  if (command === "restore") {
    let expectedIdentityPath;
    let outputDir;
    let indexPath;
    let partsDir;
    let zipsDir;
    let indexZipPath;
    let apiMetadataPath;
    let allowLocalUnuploaded = false;
    const tiers = [];
    const paths = [];

    for (let i = 0; i < rest.length; i++) {
      const flag = rest[i];
      const next = rest[i + 1];
      if (flag === "--expected-identity" && next) {
        expectedIdentityPath = next;
        i++;
      } else if (flag === "--output" && next) {
        outputDir = next;
        i++;
      } else if (flag === "--index" && next) {
        indexPath = next;
        i++;
      } else if (flag === "--parts-dir" && next) {
        partsDir = next;
        i++;
      } else if (flag === "--zips-dir" && next) {
        zipsDir = next;
        i++;
      } else if (flag === "--index-zip" && next) {
        indexZipPath = next;
        i++;
      } else if (flag === "--api-metadata" && next) {
        apiMetadataPath = next;
        i++;
      } else if (flag === "--tier" && next) {
        tiers.push(next);
        i++;
      } else if (flag === "--path" && next) {
        paths.push(next);
        i++;
      } else if (flag === "--allow-local-unuploaded") {
        allowLocalUnuploaded = true;
      } else {
        throw new Error(`Unknown or incomplete restore option: ${flag}`);
      }
    }

    if (!expectedIdentityPath || !outputDir) {
      throw new Error(
        "Usage: evidence.mjs restore --expected-identity FILE --output NEW_DIR (--zips-dir DIR --api-metadata FILE [--index-zip FILE] | --index FILE --parts-dir DIR [--allow-local-unuploaded]) [--tier TIER ...] [--path EXACT_PATH ...]",
      );
    }

    const artifactRootForCheck = zipsDir ?? partsDir ?? dirname(resolve(indexPath ?? "."));
    assertIndependentExpectedIdentityPath(expectedIdentityPath, artifactRootForCheck);
    if (indexPath) {
      assertIndependentExpectedIdentityPath(expectedIdentityPath, dirname(resolve(indexPath)));
    }

    const expectedIdentity = JSON.parse(await readFile(resolve(expectedIdentityPath), "utf8"));
    const apiMetadata = apiMetadataPath ? JSON.parse(await readFile(resolve(apiMetadataPath), "utf8")) : undefined;

    const restored = await restoreDiagnosticEvidence({
      indexPath,
      partsDir,
      zipsDir,
      indexZipPath,
      apiMetadata,
      outputDir,
      expectedIdentity,
      tiers,
      paths,
      allowLocalUnuploaded,
    });
    return { exitCode: 0, payload: restored };
  }

  throw new Error("Usage: evidence.mjs <pack|finalize|restore> ...");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await runDiagnosticEvidenceCli(process.argv.slice(2));
    console.log(JSON.stringify(result.payload, null, 2));
    if (result.exitCode !== 0) {
      process.exitCode = result.exitCode;
    }
  } catch (error) {
    console.error(error?.message ?? String(error));
    process.exitCode = 1;
  }
}
