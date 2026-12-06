import { createHash } from "node:crypto";
import {
  appendFileSync,
  createReadStream,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statfsSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import {
  assertIdentityMatchesExpected,
  assertIndependentExpectedIdentityPath,
  assertSafeToken,
  diagnosticProvenanceFileName,
  hasControlChar,
  isPlainObject,
  loadDiagnosticProvenance,
  validateExpectedIdentity,
  verifyRemoteGitRef,
} from "./identity.mjs";
import {
  diagnosticReportFileName,
  evaluateDiagnosticReport,
  loadDiagnosticReport,
} from "./reporter.mjs";
import {
  buildDiagnosticIdentity,
  defaultDiagnosticGlobalTimeoutMs,
  parseRunnerArgs,
} from "./runner.mjs";
import {
  buildPlaywrightFilterArgs,
  listInventory,
  resolveSelection,
  verifyExactExecutionPlan,
} from "./selector.mjs";
import {
  diagnosticEvidenceSchema,
  finalizeDiagnosticUploads,
  packDiagnosticEvidence,
  remoteProfileLimits,
} from "./evidence.mjs";

export const diagnosticWorkflowPath = ".github/workflows/ci-diagnostic.yml";
export const diagnosticWorkflowName = "CI diagnostic";
export const diagnosticJobId = "diagnostic-e2e";
export const diagnosticJobTimeoutMinutes = 20;
export const diagnosticInstallChromiumTimeoutMinutes = 5;
export const diagnosticBrowserStepTimeoutMinutes = 12;
export const diagnosticPlaywrightGlobalTimeoutMs = defaultDiagnosticGlobalTimeoutMs;
export const diagnosticUnobservedMarginMs = 60 * 1000;
export const diagnosticStepTransitionReserveMs = 5 * 1000;
export const diagnosticOperationalJobBudgetMs =
  diagnosticJobTimeoutMinutes * 60 * 1000 - diagnosticUnobservedMarginMs;
export const diagnosticMinFreeDiskMarginBytes = 128 * 1024 * 1024;
export const diagnosticMaxUploadSlots = remoteProfileLimits.maxParts;
export const diagnosticAllowedSlotKeys = Object.freeze(["part_01", "part_02", "part_03"]);

const defaultSubprocessTimeouts = {
  browser_gate: { softSec: 3, killAfterSec: 2 },
  pack: { softSec: 18, killAfterSec: 2 },
  gate_part_02: { softSec: 3, killAfterSec: 2 },
  gate_part_03: { softSec: 3, killAfterSec: 2 },
  finalize: { softSec: 13, killAfterSec: 2 },
  end_ref: { softSec: 13, killAfterSec: 2 },
  summary: { softSec: 8, killAfterSec: 2 },
};

export function deriveDiagnosticStagePolicy({
  stepTransitionReserveMs = diagnosticStepTransitionReserveMs,
  browserStepTimeoutMs = diagnosticBrowserStepTimeoutMinutes * 60 * 1000,
  externalUploadTimeoutMinutes = 1,
  subprocessTimeout = defaultSubprocessTimeouts,
} = {}) {
  const tr = parseNonNegativeSafeInt(stepTransitionReserveMs, "stepTransitionReserveMs");
  const browserMs = parsePositiveTimestampMs(browserStepTimeoutMs, "browserStepTimeoutMs");
  const extUploadMin = parsePositiveTimestampMs(externalUploadTimeoutMinutes, "externalUploadTimeoutMinutes");
  const extUploadMs = extUploadMin * 60 * 1000;

  if (!isPlainObject(subprocessTimeout)) {
    throw new Error("subprocessTimeout must be a plain object");
  }

  const localCeilings = {};
  const normalizedSubprocessTimeout = {};
  for (const key of Object.keys(defaultSubprocessTimeouts)) {
    const spec = subprocessTimeout[key];
    if (!isPlainObject(spec)) {
      throw new Error(`Missing subprocessTimeout.${key}`);
    }
    const softSec = parsePositiveTimestampMs(spec.softSec, `subprocessTimeout.${key}.softSec`);
    const killAfterSec = parsePositiveTimestampMs(spec.killAfterSec, `subprocessTimeout.${key}.killAfterSec`);
    const ceilingMs = (softSec + killAfterSec) * 1000;
    if (ceilingMs > 60_000) {
      throw new Error(
        `subprocessTimeout.${key} total (${ceilingMs}ms) must not exceed its 1-minute YAML timeout`,
      );
    }
    localCeilings[key] = ceilingMs;
    normalizedSubprocessTimeout[key] = Object.freeze({ softSec, killAfterSec, ceilingMs });
  }

  const enforcedCeilingMs = Object.freeze({
    browser: browserMs,
    browser_gate: localCeilings.browser_gate,
    pack: localCeilings.pack,
    part_01: extUploadMs,
    gate_part_02: localCeilings.gate_part_02,
    part_02: extUploadMs,
    gate_part_03: localCeilings.gate_part_03,
    part_03: extUploadMs,
    finalize: localCeilings.finalize,
    upload_index: extUploadMs,
    end_ref: localCeilings.end_ref,
    summary: localCeilings.summary,
  });

  // Derive required operational remaining budget strictly bottom-up from enforced ceilings.
  const summaryReq = enforcedCeilingMs.summary;
  const endRefReq = enforcedCeilingMs.end_ref + tr + summaryReq;
  const essentialTailReserveMs = tr + endRefReq;
  const uploadIndexReq = tr + enforcedCeilingMs.upload_index + tr + endRefReq;
  const finalizeReq = enforcedCeilingMs.finalize + uploadIndexReq;
  const part03Req = enforcedCeilingMs.gate_part_03 + tr + enforcedCeilingMs.part_03 + tr + finalizeReq;
  const part02Req =
    enforcedCeilingMs.gate_part_02 +
    tr +
    enforcedCeilingMs.part_02 +
    tr +
    enforcedCeilingMs.gate_part_03 +
    tr +
    finalizeReq;
  const part01Req =
    tr +
    enforcedCeilingMs.part_01 +
    tr +
    enforcedCeilingMs.gate_part_02 +
    tr +
    finalizeReq;
  const packReq = enforcedCeilingMs.pack + part01Req;
  const postBrowserReserveMs = tr + packReq;
  const browserReq = enforcedCeilingMs.browser + postBrowserReserveMs;
  const prepareToBrowserReserveMs = tr;
  const prepareRequiredRemainingMs = prepareToBrowserReserveMs + browserReq;

  return Object.freeze({
    stepTimeoutMinutes: Object.freeze({
      pack: 1,
      part_01: extUploadMin,
      gate_part_02: 1,
      part_02: extUploadMin,
      gate_part_03: 1,
      part_03: extUploadMin,
      finalize: 1,
      upload_index: extUploadMin,
      end_ref: 1,
      summary: 1,
    }),
    subprocessTimeout: Object.freeze(normalizedSubprocessTimeout),
    enforcedCeilingMs,
    stepTransitionReserveMs: tr,
    essentialTailReserveMs,
    postBrowserReserveMs,
    prepareToBrowserReserveMs,
    prepareRequiredRemainingMs,
    requiredRemainingMs: Object.freeze({
      browser: browserReq,
      pack: packReq,
      part_01: part01Req,
      part_02: part02Req,
      part_03: part03Req,
      finalize: finalizeReq,
      upload_index: uploadIndexReq,
      end_ref: endRefReq,
      summary: summaryReq,
    }),
  });
}

export const diagnosticStagePolicy = deriveDiagnosticStagePolicy();
export const diagnosticPostBrowserReserveMs = diagnosticStagePolicy.postBrowserReserveMs;
export const diagnosticPrepareToBrowserReserveMs = diagnosticStagePolicy.prepareToBrowserReserveMs;
export const diagnosticEssentialTailReserveMs = diagnosticStagePolicy.essentialTailReserveMs;
export const diagnosticMaxSetupBudgetMs =
  diagnosticOperationalJobBudgetMs - diagnosticStagePolicy.prepareRequiredRemainingMs;

const trackedPhases = new Set(["bootstrapNpm", "npmCi", "installChromium", "browser"]);
const outputKeyPattern = /^[A-Za-z_][A-Za-z0-9_]*$/;
const positiveIntStringPattern = /^[1-9]\d*$/;
const sha256HexPattern = /^[a-f0-9]{64}$/;
const globCharPattern = /[*?[\]]/;

function sanitizeSingleLineError(error, fallback = "Diagnostic workflow error") {
  const raw = String(error?.message ?? error ?? "");
  let clean = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    clean += hasControlChar(ch) ? " " : ch;
  }
  const trimmed = clean.replace(/\s+/g, " ").trim();
  return trimmed || fallback;
}

function isWithinOrEqualPath(candidatePath, rootPath) {
  const rel = relative(rootPath, candidatePath);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function resolveDiagRoot(diagRootArg, env = process.env) {
  if (diagRootArg !== undefined) {
    return resolve(assertSafeToken(diagRootArg, "--diag-root"));
  }
  if (env.DIAG_ROOT) {
    return resolve(assertSafeToken(env.DIAG_ROOT, "DIAG_ROOT"));
  }
  if (env.RUNNER_TEMP && env.GITHUB_RUN_ID && env.GITHUB_RUN_ATTEMPT) {
    const runnerTemp = assertSafeToken(env.RUNNER_TEMP, "RUNNER_TEMP");
    const runId = assertSafeToken(env.GITHUB_RUN_ID, "GITHUB_RUN_ID");
    const runAttempt = assertSafeToken(env.GITHUB_RUN_ATTEMPT, "GITHUB_RUN_ATTEMPT");
    return resolve(join(runnerTemp, `amfv-ci-diagnostic-${runId}-${runAttempt}`));
  }
  throw new Error("Missing --diag-root or DIAG_ROOT");
}

function statePaths(diagRoot) {
  const root = resolve(diagRoot);
  const stateDir = join(root, "state");
  return {
    root,
    stateDir,
    resultsDir: join(root, "results"),
    packDir: join(root, "pack"),
    jobStartFile: join(stateDir, "job-start.json"),
    timingFile: join(stateDir, "timing.json"),
    budgetFile: join(stateDir, "budget.json"),
    expectedIdentityFile: join(stateDir, "expected-identity.json"),
    packMetaFile: join(stateDir, "pack-meta.json"),
    finalizeMetaFile: join(stateDir, "finalize-meta.json"),
  };
}

function readJsonIfExists(filePath) {
  if (!existsSync(filePath)) {
    return { exists: false, data: null, error: null };
  }
  try {
    const stat = lstatSync(filePath);
    if (!stat.isFile()) {
      return { exists: true, data: null, error: `Not a regular file: ${filePath}` };
    }
    return { exists: true, data: JSON.parse(readFileSync(filePath, "utf8")), error: null };
  } catch (error) {
    return { exists: true, data: null, error: sanitizeSingleLineError(error, `Malformed JSON at ${filePath}`) };
  }
}

function writeJsonAtomic(filePath, value) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(value, null, 2) + "\n", "utf8");
  renameSync(tmpPath, filePath);
}

export function writeGithubOutputs(filePath, record) {
  if (!filePath) return;
  assertSafeToken(filePath, "GITHUB_OUTPUT");
  if (!isPlainObject(record)) {
    throw new Error("GitHub outputs record must be a plain object");
  }
  const lines = [];
  for (const [key, rawValue] of Object.entries(record)) {
    if (!outputKeyPattern.test(key)) {
      throw new Error(`Invalid GitHub output key: ${key}`);
    }
    const value = rawValue === null || rawValue === undefined ? "" : String(rawValue);
    if (value !== "" && hasControlChar(value)) {
      throw new Error(`GitHub output ${key} contains forbidden control or newline characters`);
    }
    lines.push(`${key}=${value}`);
  }
  if (lines.length > 0) {
    mkdirSync(dirname(filePath), { recursive: true });
    appendFileSync(filePath, `${lines.join("\n")}\n`, "utf8");
  }
}

export function sampleFilesystemDisk(targetPath) {
  try {
    const resolved = resolve(targetPath);
    const stats = statfsSync(resolved);
    return {
      path: resolved,
      availableBytes: Number(stats.bavail) * Number(stats.bsize),
      freeBytes: Number(stats.bfree) * Number(stats.bsize),
      totalBytes: Number(stats.blocks) * Number(stats.bsize),
      sampledAtIso: new Date().toISOString(),
      note: "point-in-time filesystem sample; NOT OS-wide peak disk",
    };
  } catch {
    return null;
  }
}

function parsePositiveTimestampMs(value, label) {
  const num = typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value.trim()) : value;
  if (typeof num !== "number" || !Number.isSafeInteger(num) || num <= 0) {
    throw new Error(`Invalid ${label}: must be a positive integer epoch ms`);
  }
  return num;
}

function resolveJobStartMs(diagRoot, explicitJobStartMs, env = process.env) {
  if (explicitJobStartMs !== undefined && explicitJobStartMs !== null) {
    return parsePositiveTimestampMs(explicitJobStartMs, "jobStartMs");
  }
  if (env.DIAG_JOB_START_MS) {
    return parsePositiveTimestampMs(env.DIAG_JOB_START_MS, "DIAG_JOB_START_MS");
  }
  const paths = statePaths(diagRoot);
  const jobStartRecord = readJsonIfExists(paths.jobStartFile);
  if (jobStartRecord.data && Number.isSafeInteger(jobStartRecord.data.jobStartMs) && jobStartRecord.data.jobStartMs > 0) {
    return jobStartRecord.data.jobStartMs;
  }
  const timingRecord = readJsonIfExists(paths.timingFile);
  if (timingRecord.data && Number.isSafeInteger(timingRecord.data.jobStartMs) && timingRecord.data.jobStartMs > 0) {
    return timingRecord.data.jobStartMs;
  }
  throw new Error("Missing job start timestamp (expected jobStartMs, DIAG_JOB_START_MS, or state/job-start.json)");
}

function loadOrInitTiming(diagRoot, jobStartMs = null) {
  const paths = statePaths(diagRoot);
  const existing = readJsonIfExists(paths.timingFile);
  if (existing.data && isPlainObject(existing.data)) {
    if (jobStartMs !== null && existing.data.jobStartMs === null) {
      existing.data.jobStartMs = jobStartMs;
    }
    return existing.data;
  }
  return {
    schema: "ci-diagnostic-workflow-timing-v1",
    jobStartMs,
    startRef: { status: "not-run", startedAtMs: null, endedAtMs: null, durationMs: null, error: null },
    endRef: { status: "not-run", startedAtMs: null, endedAtMs: null, durationMs: null, error: null },
    phases: {
      bootstrapNpm: { startedAtMs: null, endedAtMs: null, durationMs: null, exitCode: null },
      npmCi: { startedAtMs: null, endedAtMs: null, durationMs: null, exitCode: null },
      installChromium: { startedAtMs: null, endedAtMs: null, durationMs: null, exitCode: null },
      prepare: { startedAtMs: null, endedAtMs: null, durationMs: null, exitCode: null },
      browser: { startedAtMs: null, endedAtMs: null, durationMs: null, exitCode: null },
      pack: { startedAtMs: null, endedAtMs: null, durationMs: null, exitCode: null },
      finalize: { startedAtMs: null, endedAtMs: null, durationMs: null, exitCode: null },
    },
    checkoutAndNodeEstimatedMs: null,
    payloadUploadEstimatedMs: null,
    indexUploadEstimatedMs: null,
    diskSamples: {},
  };
}

function parseNonNegativeSafeInt(value, label) {
  const num = typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value.trim()) : value;
  if (typeof num !== "number" || !Number.isSafeInteger(num) || num < 0) {
    throw new Error(`Invalid ${label}: must be a non-negative safe integer`);
  }
  return num;
}

function sha256FileStream(filePath) {
  return new Promise((resolvePromise, rejectPromise) => {
    const hash = createHash("sha256");
    let size = 0;
    const stream = createReadStream(filePath);
    stream.on("data", chunk => {
      size += chunk.length;
      hash.update(chunk);
    });
    stream.on("error", rejectPromise);
    stream.on("end", () => {
      resolvePromise({ sha256: hash.digest("hex"), size });
    });
  });
}

function updateBudgetState(diagRoot, patchFn) {
  const paths = statePaths(diagRoot);
  const existing = readJsonIfExists(paths.budgetFile);
  if (existing.error) {
    return null;
  }
  const base = existing.data && isPlainObject(existing.data) ? existing.data : {};
  const next = patchFn({
    ...base,
    postBrowser: isPlainObject(base.postBrowser) ? { ...base.postBrowser } : {},
  });
  writeJsonAtomic(paths.budgetFile, next);
  return next;
}

export function evaluateSetupBudget({
  jobStartMs,
  nowMs = Date.now(),
  jobTimeoutMs = diagnosticJobTimeoutMinutes * 60 * 1000,
  unobservedMarginMs = diagnosticUnobservedMarginMs,
  browserStepTimeoutMs = diagnosticBrowserStepTimeoutMinutes * 60 * 1000,
  postBrowserReserveMs = diagnosticPostBrowserReserveMs,
  prepareToBrowserReserveMs = diagnosticPrepareToBrowserReserveMs,
} = {}) {
  const start = parsePositiveTimestampMs(jobStartMs, "jobStartMs");
  const now = parsePositiveTimestampMs(nowMs, "nowMs");
  const jobBudget = parsePositiveTimestampMs(jobTimeoutMs, "jobTimeoutMs");
  const margin = parseNonNegativeSafeInt(unobservedMarginMs, "unobservedMarginMs");
  const browserBudget = parsePositiveTimestampMs(browserStepTimeoutMs, "browserStepTimeoutMs");
  const reserve = parsePositiveTimestampMs(postBrowserReserveMs, "postBrowserReserveMs");
  const prepareReserve = parseNonNegativeSafeInt(prepareToBrowserReserveMs, "prepareToBrowserReserveMs");

  const operationalJobBudgetMs = jobBudget - margin;
  const requiredRemainingMs = prepareReserve + browserBudget + reserve;
  if (operationalJobBudgetMs <= requiredRemainingMs) {
    throw new Error(
      `Invalid budget configuration: operationalJobBudgetMs (${operationalJobBudgetMs} = ${jobBudget} - ${margin}) must exceed prepareToBrowserReserveMs + browserStepTimeoutMs + postBrowserReserveMs (${requiredRemainingMs})`,
    );
  }
  if (now < start - 1000) {
    throw new Error(`Invalid clock reading: nowMs (${now}) precedes jobStartMs (${start})`);
  }

  const elapsedSinceJobStartMs = Math.max(0, now - start);
  const maxSetupBudgetMs = operationalJobBudgetMs - requiredRemainingMs;
  const remainingOperationalMs = Math.max(0, operationalJobBudgetMs - elapsedSinceJobStartMs);
  const remainingRawJobMs = Math.max(0, jobBudget - elapsedSinceJobStartMs);
  const headroomMs = remainingOperationalMs - requiredRemainingMs;
  const allowed = remainingOperationalMs >= requiredRemainingMs;
  const status = allowed ? "complete" : "setup-incomplete";
  const reason = allowed
    ? null
    : `Elapsed ${elapsedSinceJobStartMs}ms since job_start leaves ${remainingOperationalMs}ms operational budget (after ${margin}ms unobserved init/transition margin from ${jobBudget}ms hard job limit), below required ${requiredRemainingMs}ms (${prepareReserve}ms prepare-to-browser transition + ${browserBudget}ms browser step + ${reserve}ms post-browser reserve)`;

  return {
    allowed,
    status,
    jobStartMs: start,
    nowMs: now,
    jobTimeoutMs: jobBudget,
    unobservedMarginMs: margin,
    operationalJobBudgetMs,
    prepareToBrowserReserveMs: prepareReserve,
    browserStepTimeoutMs: browserBudget,
    postBrowserReserveMs: reserve,
    maxSetupBudgetMs,
    requiredRemainingMs,
    setupElapsedMs: elapsedSinceJobStartMs,
    elapsedSinceJobStartMs,
    remainingOperationalMs,
    remainingRawJobMs,
    remainingJobMs: remainingOperationalMs,
    headroomMs,
    clockBasis: "first-user-step-interval-excludes-runner-init",
    reason,
  };
}

export function evaluateStageBudget({
  stage,
  jobStartMs,
  nowMs = Date.now(),
  jobTimeoutMs = diagnosticJobTimeoutMinutes * 60 * 1000,
  unobservedMarginMs = diagnosticUnobservedMarginMs,
  stagePolicy = diagnosticStagePolicy,
} = {}) {
  const requiredMap = stagePolicy?.requiredRemainingMs;
  if (!isPlainObject(requiredMap) || !Object.hasOwn(requiredMap, stage)) {
    throw new Error(`Unknown diagnostic stage for budget evaluation: ${String(stage)}`);
  }
  const start = parsePositiveTimestampMs(jobStartMs, "jobStartMs");
  const now = parsePositiveTimestampMs(nowMs, "nowMs");
  const jobBudget = parsePositiveTimestampMs(jobTimeoutMs, "jobTimeoutMs");
  const margin = parseNonNegativeSafeInt(unobservedMarginMs, "unobservedMarginMs");
  const operationalJobBudgetMs = jobBudget - margin;
  if (operationalJobBudgetMs <= 0) {
    throw new Error(`Invalid operationalJobBudgetMs (${operationalJobBudgetMs})`);
  }
  if (now < start - 1000) {
    throw new Error(`Invalid clock reading: nowMs (${now}) precedes jobStartMs (${start})`);
  }

  const requiredRemainingMs = parseNonNegativeSafeInt(requiredMap[stage], `stagePolicy.requiredRemainingMs.${stage}`);
  const enforcedCeilingMs = stagePolicy?.enforcedCeilingMs?.[stage] ?? null;
  const stepTransitionReserveMs = stagePolicy?.stepTransitionReserveMs ?? null;
  const stepTimeoutMinutes =
    stage === "browser"
      ? diagnosticBrowserStepTimeoutMinutes
      : (stagePolicy?.stepTimeoutMinutes?.[stage] ?? null);
  const elapsedSinceJobStartMs = Math.max(0, now - start);
  const remainingOperationalMs = Math.max(0, operationalJobBudgetMs - elapsedSinceJobStartMs);
  const remainingRawJobMs = Math.max(0, jobBudget - elapsedSinceJobStartMs);
  const headroomMs = remainingOperationalMs - requiredRemainingMs;
  const allowed = remainingOperationalMs >= requiredRemainingMs;
  const status = allowed ? "admitted" : "budget-incomplete";
  const reason = allowed
    ? null
    : `Stage ${stage} skipped (budget-incomplete): elapsed ${elapsedSinceJobStartMs}ms since job_start leaves ${remainingOperationalMs}ms operational budget (after ${margin}ms margin from ${jobBudget}ms hard limit), below required ${requiredRemainingMs}ms`;

  return {
    stage,
    allowed,
    status,
    jobStartMs: start,
    nowMs: now,
    jobTimeoutMs: jobBudget,
    unobservedMarginMs: margin,
    operationalJobBudgetMs,
    stepTimeoutMinutes,
    enforcedCeilingMs,
    stepTransitionReserveMs,
    elapsedSinceJobStartMs,
    remainingOperationalMs,
    remainingRawJobMs,
    requiredRemainingMs,
    headroomMs,
    clockBasis: "first-user-step-interval-excludes-runner-init",
    reason,
  };
}

export function measureDirectorySourceBytes(dirPath) {
  const resolved = resolve(dirPath);
  if (!existsSync(resolved)) {
    return { path: resolved, exists: false, totalBytes: 0, fileCount: 0, symlinkSkippedCount: 0 };
  }
  const rootStat = lstatSync(resolved);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    return {
      path: resolved,
      exists: true,
      totalBytes: rootStat.isFile() ? rootStat.size : 0,
      fileCount: rootStat.isFile() ? 1 : 0,
      symlinkSkippedCount: rootStat.isSymbolicLink() ? 1 : 0,
    };
  }
  let totalBytes = 0;
  let fileCount = 0;
  let symlinkSkippedCount = 0;
  const stack = [resolved];
  while (stack.length > 0) {
    const current = stack.pop();
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const fullPath = join(current, entry.name);
      const stat = lstatSync(fullPath);
      if (stat.isSymbolicLink()) {
        symlinkSkippedCount++;
        continue;
      }
      if (stat.isDirectory()) {
        stack.push(fullPath);
      } else if (stat.isFile()) {
        fileCount++;
        totalBytes += stat.size;
      }
    }
  }
  return { path: resolved, exists: true, totalBytes, fileCount, symlinkSkippedCount };
}

function deepestExistingSampleTarget(targetPath) {
  let cursor = resolve(targetPath);
  while (!existsSync(cursor)) {
    const parent = dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
  return cursor;
}

export function evaluatePackScratchSpace({
  resultsDir,
  packTargetPath,
  limits = remoteProfileLimits,
  minFreeDiskMarginBytes = diagnosticMinFreeDiskMarginBytes,
  diskSampleOverride,
} = {}) {
  const margin = parseNonNegativeSafeInt(minFreeDiskMarginBytes, "minFreeDiskMarginBytes");
  const maxTotalPayload = parsePositiveTimestampMs(
    limits?.maxTotalPayloadBytes ?? remoteProfileLimits.maxTotalPayloadBytes,
    "limits.maxTotalPayloadBytes",
  );
  const maxFinalIndex = parsePositiveTimestampMs(
    limits?.maxFinalIndexBytes ?? remoteProfileLimits.maxFinalIndexBytes,
    "limits.maxFinalIndexBytes",
  );

  const source = measureDirectorySourceBytes(resultsDir);
  const estimatedScratchBytes = Math.min(source.totalBytes, maxTotalPayload) * 2 + maxFinalIndex * 2;
  const requiredAvailableBytes = estimatedScratchBytes + margin;

  const sample =
    diskSampleOverride !== undefined
      ? diskSampleOverride
      : sampleFilesystemDisk(deepestExistingSampleTarget(packTargetPath));
  const validSample =
    isPlainObject(sample) &&
    typeof sample.availableBytes === "number" &&
    Number.isFinite(sample.availableBytes) &&
    sample.availableBytes >= 0;

  const note = "point-in-time preflight filesystem sample; NOT OS-wide peak disk and NOT an ENOSPC solution";

  if (!validSample) {
    return {
      allowed: false,
      status: "scratch-check-unavailable",
      source,
      estimatedScratchBytes,
      minFreeDiskMarginBytes: margin,
      requiredAvailableBytes,
      availableBytes: null,
      diskSample: null,
      note,
      reason: "Preflight pack scratch disk sample unavailable (failing closed)",
    };
  }

  const allowed = sample.availableBytes >= requiredAvailableBytes;
  const status = allowed ? "ok" : "insufficient-disk";
  const reason = allowed
    ? null
    : `Preflight pack scratch check failed: available ${sample.availableBytes} B < required ${requiredAvailableBytes} B (estimatedScratch=${estimatedScratchBytes} B + safetyMargin=${margin} B)`;

  return {
    allowed,
    status,
    source,
    estimatedScratchBytes,
    minFreeDiskMarginBytes: margin,
    requiredAvailableBytes,
    availableBytes: sample.availableBytes,
    diskSample: sample,
    note,
    reason,
  };
}

export function extractDiagnosticUploadResults(stepsObj) {
  if (!isPlainObject(stepsObj)) {
    throw new Error("stepsObj must be a plain object");
  }
  const allowedSet = new Set(diagnosticAllowedSlotKeys);
  for (const key of Object.keys(stepsObj)) {
    if (key.startsWith("part_") && !allowedSet.has(key)) {
      throw new Error(`Unexpected upload slot key beyond maxParts=${diagnosticMaxUploadSlots}: ${key}`);
    }
  }
  const uploadResults = {};
  for (const slotKey of diagnosticAllowedSlotKeys) {
    if (!Object.hasOwn(stepsObj, slotKey)) continue;
    const step = stepsObj[slotKey];
    if (!isPlainObject(step)) {
      throw new Error(`Upload step ${slotKey} must be a plain object`);
    }
    if (step.outputs !== undefined && !isPlainObject(step.outputs)) {
      throw new Error(`Upload step ${slotKey}.outputs must be a plain object`);
    }
    uploadResults[slotKey] = {
      outcome: step.outcome,
      outputs: step.outputs ?? {},
    };
  }
  return uploadResults;
}

export async function verifyExactUploadSlots(packDir, manifest, outputs, { cwd = process.cwd() } = {}) {
  if (!isPlainObject(manifest)) {
    throw new Error("Diagnostic manifest must be a plain object");
  }
  if (!isPlainObject(outputs)) {
    throw new Error("Diagnostic upload outputs must be a plain object");
  }
  if (
    manifest.identity?.executionType !== "remote" ||
    manifest.identity?.traceTier !== "tier1" ||
    manifest.traceTier !== "tier1" ||
    manifest.policy !== "tier1-only"
  ) {
    throw new Error("Remote diagnostic upload slots allow only traceTier=tier1 and packPolicy=tier1-only");
  }
  const parts = manifest.parts;
  if (!Array.isArray(parts)) {
    throw new Error("Diagnostic manifest.parts must be an array");
  }
  if (parts.length > diagnosticMaxUploadSlots) {
    throw new Error(`Diagnostic manifest part count (${parts.length}) exceeds maxParts=${diagnosticMaxUploadSlots}`);
  }
  for (const part of parts) {
    if (part?.tier !== "tier1-triage") {
      throw new Error(`Remote Tier-1 upload forbids non-Tier-1 part ${String(part?.name)} (${String(part?.tier)})`);
    }
  }

  const resolvedPack = resolve(packDir);
  const resolvedCwd = resolve(cwd);
  const expectedFiles = new Set(["manifest.json", ...parts.map(part => part.file)]);
  for (const diskEntry of readdirSync(resolvedPack)) {
    if (!expectedFiles.has(diskEntry)) {
      throw new Error(`Unexpected stray file in diagnostic pack directory: ${diskEntry}`);
    }
  }

  const expectedUploadAllowed = manifest.uploadAllowed === true && manifest.indexOverflow !== true && parts.length > 0;
  if (outputs.upload_allowed !== String(expectedUploadAllowed)) {
    throw new Error(`Output upload_allowed (${outputs.upload_allowed}) mismatches manifest state (${expectedUploadAllowed})`);
  }

  if (expectedUploadAllowed) {
    if (
      manifest.totals?.reservedTransportBytes > manifest.limits?.maxReservedTransportBytes ||
      manifest.totals?.reservedTransportBytes >= manifest.limits?.maxActualZipTotalBytes
    ) {
      throw new Error("Diagnostic bundle exceeds <50 MiB reserved transport budget");
    }
    if (outputs.part_count !== String(parts.length)) {
      throw new Error(`Output part_count (${outputs.part_count}) mismatches manifest parts (${parts.length})`);
    }
  } else if (outputs.part_count !== "0") {
    throw new Error(`Output part_count (${outputs.part_count}) must be 0 when upload_allowed=false`);
  }

  const seenNames = new Set();
  const seenFiles = new Set();
  const seenResolvedPaths = new Set();

  for (let slot = 1; slot <= diagnosticMaxUploadSlots; slot++) {
    const key = `part_${String(slot).padStart(2, "0")}`;
    const isActive = expectedUploadAllowed && slot <= parts.length;
    const outName = outputs[`${key}_name`];
    const outFile = outputs[`${key}_file`];
    const outPath = outputs[`${key}_path`];
    const outTier = outputs[`${key}_tier`];
    const outSha256 = outputs[`${key}_sha256`];
    const outSize = outputs[`${key}_size`];

    if (!isActive) {
      if (
        outName !== "" ||
        outFile !== "" ||
        outPath !== "" ||
        outTier !== "" ||
        (outSha256 !== "" && outSha256 !== undefined) ||
        (outSize !== "0" && outSize !== "")
      ) {
        throw new Error(`Inactive upload slot ${key} must be empty`);
      }
      continue;
    }

    const part = parts[slot - 1];
    if (part.slot !== slot) {
      throw new Error(`Part slot mismatch at ${key}: expected ${slot}, got ${String(part.slot)}`);
    }
    if (outName !== part.name || outFile !== part.file || outFile !== `${part.name}.bin`) {
      throw new Error(`Upload slot ${key} artifact name/file mismatch (${outName} / ${outFile})`);
    }
    if (outTier !== "tier1-triage" || outSha256 !== part.sha256 || outSize !== String(part.size)) {
      throw new Error(`Upload slot ${key} tier/sha256/size mismatch (${outTier} / ${outSha256} / ${outSize})`);
    }
    assertSafeToken(outPath, `${key}_path`);
    if (globCharPattern.test(outPath)) {
      throw new Error(`Glob characters forbidden in upload path ${key}_path: ${outPath}`);
    }
    const resolvedPartPath = isAbsolute(outPath) ? resolve(outPath) : resolve(resolvedCwd, outPath);
    const expectedPartPath = join(resolvedPack, part.file);
    if (resolvedPartPath !== expectedPartPath) {
      throw new Error(`Upload slot ${key}_path (${resolvedPartPath}) does not resolve to ${expectedPartPath}`);
    }
    if (seenNames.has(outName) || seenFiles.has(outFile) || seenResolvedPaths.has(resolvedPartPath)) {
      throw new Error(`Duplicate upload slot target at ${key}: ${outName}`);
    }
    const stat = lstatSync(resolvedPartPath);
    if (!stat.isFile() || stat.size !== part.size) {
      throw new Error(`Upload slot ${key} target is not a matching regular file: ${resolvedPartPath}`);
    }
    const actualDigest = await sha256FileStream(resolvedPartPath);
    if (actualDigest.size !== part.size || actualDigest.sha256 !== part.sha256) {
      throw new Error(
        `Upload slot ${key} file digest mismatch on disk (${actualDigest.sha256} vs ${part.sha256})`,
      );
    }
    seenNames.add(outName);
    seenFiles.add(outFile);
    seenResolvedPaths.add(resolvedPartPath);
  }

  const indexName = outputs.index_name;
  const indexFile = outputs.index_file;
  const indexPath = outputs.index_path;
  if (indexName !== manifest.indexArtifact?.name || indexFile !== "manifest.json") {
    throw new Error(`Index output metadata mismatch (${indexName} / ${indexFile})`);
  }
  if (seenNames.has(indexName) || seenFiles.has(indexFile)) {
    throw new Error(`Index artifact collides with payload slot (${indexName})`);
  }
  assertSafeToken(indexPath, "index_path");
  if (globCharPattern.test(indexPath)) {
    throw new Error(`Glob characters forbidden in index_path: ${indexPath}`);
  }
  const resolvedIndexPath = isAbsolute(indexPath) ? resolve(indexPath) : resolve(resolvedCwd, indexPath);
  const expectedIndexPath = join(resolvedPack, "manifest.json");
  if (resolvedIndexPath !== expectedIndexPath || seenResolvedPaths.has(resolvedIndexPath)) {
    throw new Error(`index_path (${resolvedIndexPath}) does not resolve cleanly to ${expectedIndexPath}`);
  }
  const indexStat = lstatSync(resolvedIndexPath);
  if (!indexStat.isFile() || indexStat.size > manifest.limits.maxFinalIndexBytes) {
    throw new Error(`Diagnostic index file is missing, non-regular, or exceeds ${manifest.limits.maxFinalIndexBytes} bytes`);
  }

  return {
    ok: true,
    uploadAllowed: expectedUploadAllowed,
    partCount: expectedUploadAllowed ? parts.length : 0,
    indexPath: resolvedIndexPath,
  };
}

export function runStartRef({
  env = process.env,
  cwd = process.cwd(),
  diagRoot,
  jobStartMs,
  caseSelector,
  nowMs,
  allowLocalRemote = false,
} = {}) {
  const root = resolveDiagRoot(diagRoot, env);
  if (isWithinOrEqualPath(root, resolve(cwd))) {
    throw new Error(`Diagnostic root (${root}) must be outside workspace (${resolve(cwd)}) to keep git worktree clean`);
  }
  const paths = statePaths(root);
  const hasExplicitNow = nowMs !== undefined;
  const startMs = parsePositiveTimestampMs(nowMs ?? Date.now(), "nowMs");
  let resolvedJobStartMs = null;
  try {
    resolvedJobStartMs = resolveJobStartMs(root, jobStartMs, env);
  } catch {
    resolvedJobStartMs = null;
  }

  const timing = loadOrInitTiming(root, resolvedJobStartMs);
  timing.startRef.startedAtMs = startMs;
  if (resolvedJobStartMs !== null) {
    timing.checkoutAndNodeEstimatedMs = Math.max(0, startMs - resolvedJobStartMs);
  }
  const disk = sampleFilesystemDisk(root);
  if (disk) timing.diskSamples.startRef = disk;

  try {
    const tier = env.DIAGNOSTIC_TRACE_TIER ?? "tier1";
    if (tier !== "tier1") {
      throw new Error(`Remote diagnostic workflow fixes traceTier=tier1 (got ${tier})`);
    }
    assertSafeToken(caseSelector ?? env.DIAGNOSTIC_CASE_SELECTOR, "case_selector");
    const gitState = verifyRemoteGitRef({
      env,
      cwd,
      workflowPath: diagnosticWorkflowPath,
      allowLocalRemote,
    });
    const endMs = hasExplicitNow ? startMs : Math.max(startMs, Date.now());
    timing.startRef = {
      status: "passed",
      startedAtMs: startMs,
      endedAtMs: endMs,
      durationMs: Math.max(0, endMs - startMs),
      error: null,
    };
    writeJsonAtomic(paths.timingFile, timing);
    return { ok: true, exitCode: 0, timing, gitState };
  } catch (error) {
    const msg = sanitizeSingleLineError(error, "Remote ref start verification failed");
    const endMs = hasExplicitNow ? startMs : Math.max(startMs, Date.now());
    timing.startRef = {
      status: "failed",
      startedAtMs: startMs,
      endedAtMs: endMs,
      durationMs: Math.max(0, endMs - startMs),
      error: msg,
    };
    writeJsonAtomic(paths.timingFile, timing);
    return { ok: false, exitCode: 1, timing, error: msg };
  }
}

export function markPhase({
  diagRoot,
  env = process.env,
  phase,
  edge,
  exitCode = null,
  nowMs = Date.now(),
} = {}) {
  if (!trackedPhases.has(phase)) {
    throw new Error(`Unknown tracked phase: ${String(phase)}`);
  }
  if (edge !== "start" && edge !== "end") {
    throw new Error(`Invalid phase edge: ${String(edge)} (expected 'start' or 'end')`);
  }
  const root = resolveDiagRoot(diagRoot, env);
  const paths = statePaths(root);
  let resolvedJobStartMs = null;
  try {
    resolvedJobStartMs = resolveJobStartMs(root, undefined, env);
  } catch {
    resolvedJobStartMs = null;
  }
  const timing = loadOrInitTiming(root, resolvedJobStartMs);
  const timestamp = parsePositiveTimestampMs(nowMs, "nowMs");
  const entry = timing.phases[phase];

  if (edge === "start") {
    entry.startedAtMs = timestamp;
    entry.endedAtMs = null;
    entry.durationMs = null;
    entry.exitCode = null;
  } else {
    entry.endedAtMs = timestamp;
    if (Number.isSafeInteger(entry.startedAtMs) && entry.startedAtMs > 0 && timestamp >= entry.startedAtMs) {
      entry.durationMs = timestamp - entry.startedAtMs;
    } else {
      entry.durationMs = null;
    }
    if (exitCode !== null && exitCode !== undefined) {
      const code = Number(exitCode);
      if (!Number.isSafeInteger(code) || code < 0) {
        throw new Error(`Invalid phase exitCode: ${String(exitCode)}`);
      }
      entry.exitCode = code;
    }
  }
  writeJsonAtomic(paths.timingFile, timing);
  return timing;
}

export function runPrepare({
  env = process.env,
  cwd = process.cwd(),
  diagRoot,
  jobStartMs,
  caseSelector,
  nowMs,
  allowLocalRemote = false,
  githubOutputPath,
  inventoryOverride,
  jobTimeoutMs = diagnosticJobTimeoutMinutes * 60 * 1000,
  unobservedMarginMs = diagnosticUnobservedMarginMs,
  browserStepTimeoutMs = diagnosticBrowserStepTimeoutMinutes * 60 * 1000,
  postBrowserReserveMs = diagnosticPostBrowserReserveMs,
  prepareToBrowserReserveMs = diagnosticPrepareToBrowserReserveMs,
} = {}) {
  const startedAtMs = parsePositiveTimestampMs(nowMs ?? Date.now(), "nowMs");
  const root = resolveDiagRoot(diagRoot, env);
  if (isWithinOrEqualPath(root, resolve(cwd))) {
    throw new Error(`Diagnostic root (${root}) must be outside workspace (${resolve(cwd)}) to keep git worktree clean`);
  }
  const paths = statePaths(root);
  const resolvedJobStartMs = resolveJobStartMs(root, jobStartMs, env);
  const timing = loadOrInitTiming(root, resolvedJobStartMs);
  timing.phases.prepare.startedAtMs = startedAtMs;

  const failPrepare = (budget, errorMsg) => {
    const endedAtMs = nowMs !== undefined ? startedAtMs : Math.max(startedAtMs, Date.now());
    timing.phases.prepare.endedAtMs = endedAtMs;
    timing.phases.prepare.durationMs = Math.max(0, endedAtMs - startedAtMs);
    timing.phases.prepare.exitCode = 1;
    const disk = sampleFilesystemDisk(root);
    if (disk) timing.diskSamples.prepare = disk;
    writeJsonAtomic(paths.timingFile, timing);
    const budgetRecord = {
      ...budget,
      browserAllowed: false,
      browserGate: null,
      postBrowser: {},
      scratchGuard: null,
      error: errorMsg ?? budget.reason,
    };
    writeJsonAtomic(paths.budgetFile, budgetRecord);
    writeGithubOutputs(githubOutputPath, {
      browser_allowed: "false",
      setup_status: budget.status,
      expected_identity_path: "",
      results_dir: paths.resultsDir,
      pack_dir: paths.packDir,
      selected_id: "",
      selection_digest: "",
    });
    return { ok: false, exitCode: 1, budget: budgetRecord, error: errorMsg ?? budget.reason };
  };

  const preBudget = evaluateSetupBudget({
    jobStartMs: resolvedJobStartMs,
    nowMs: startedAtMs,
    jobTimeoutMs,
    unobservedMarginMs,
    browserStepTimeoutMs,
    postBrowserReserveMs,
    prepareToBrowserReserveMs,
  });
  if (!preBudget.allowed) {
    return failPrepare(preBudget, preBudget.reason);
  }

  try {
    const tier = env.DIAGNOSTIC_TRACE_TIER ?? "tier1";
    if (tier !== "tier1") {
      throw new Error(`Remote diagnostic workflow fixes traceTier=tier1 (got ${tier})`);
    }
    const selector = assertSafeToken(caseSelector, "case_selector");
    const gitInfo = verifyRemoteGitRef({
      env,
      cwd,
      workflowPath: diagnosticWorkflowPath,
      allowLocalRemote,
    });

    const inventory = inventoryOverride ?? listInventory({ cwd, configPath: "playwright.config.ts" });
    const selection = resolveSelection(inventory, { cases: [selector] });
    if (selection.mode !== "case" || selection.selectedIds.length !== 1) {
      throw new Error(`Remote diagnostic workflow requires single-case selection (got ${selection.mode}/${selection.selectedIds.length})`);
    }
    const filterArgs = buildPlaywrightFilterArgs(selection.selectedTests, inventory.rootDir, inventory.tests);
    if (!inventoryOverride) {
      const verifiedInventory = listInventory({ cwd, configPath: "playwright.config.ts", filters: filterArgs });
      verifyExactExecutionPlan(selection.selectedTests, verifiedInventory);
    }

    const opts = parseRunnerArgs(
      [
        "--case",
        selector,
        "--trace-tier",
        "tier1",
        "--global-timeout-ms",
        String(diagnosticPlaywrightGlobalTimeoutMs),
      ],
      env,
    );
    const expectedIdentity = validateExpectedIdentity(
      buildDiagnosticIdentity(opts, selection, { gitInfo, env, cwd }),
      { requiredExecutionType: "remote" },
    );

    const postNowMs = nowMs !== undefined ? startedAtMs : Math.max(startedAtMs, Date.now());
    const postBudget = evaluateSetupBudget({
      jobStartMs: resolvedJobStartMs,
      nowMs: postNowMs,
      jobTimeoutMs,
      unobservedMarginMs,
      browserStepTimeoutMs,
      postBrowserReserveMs,
      prepareToBrowserReserveMs,
    });
    if (!postBudget.allowed) {
      return failPrepare(postBudget, postBudget.reason);
    }

    assertIndependentExpectedIdentityPath(paths.expectedIdentityFile, paths.resultsDir);
    assertIndependentExpectedIdentityPath(paths.expectedIdentityFile, paths.packDir);
    writeJsonAtomic(paths.expectedIdentityFile, expectedIdentity);

    timing.phases.prepare.endedAtMs = postNowMs;
    timing.phases.prepare.durationMs = Math.max(0, postNowMs - startedAtMs);
    timing.phases.prepare.exitCode = 0;
    const disk = sampleFilesystemDisk(root);
    if (disk) timing.diskSamples.prepare = disk;
    writeJsonAtomic(paths.timingFile, timing);

    const budgetRecord = {
      ...postBudget,
      browserAllowed: true,
      browserGate: null,
      postBrowser: {},
      scratchGuard: null,
      error: null,
    };
    writeJsonAtomic(paths.budgetFile, budgetRecord);

    writeGithubOutputs(githubOutputPath, {
      browser_allowed: "true",
      setup_status: "complete",
      expected_identity_path: paths.expectedIdentityFile,
      results_dir: paths.resultsDir,
      pack_dir: paths.packDir,
      selected_id: expectedIdentity.selectedIds[0],
      selection_digest: expectedIdentity.selectionDigest,
    });

    return {
      ok: true,
      exitCode: 0,
      budget: budgetRecord,
      expectedIdentity,
      expectedIdentityPath: paths.expectedIdentityFile,
      resultsDir: paths.resultsDir,
      packDir: paths.packDir,
    };
  } catch (error) {
    const msg = sanitizeSingleLineError(error, "Diagnostic prepare failed");
    const errNowMs = nowMs !== undefined ? startedAtMs : Math.max(startedAtMs, Date.now());
    const budget = evaluateSetupBudget({
      jobStartMs: resolvedJobStartMs,
      nowMs: errNowMs,
      jobTimeoutMs,
      unobservedMarginMs,
      browserStepTimeoutMs,
      postBrowserReserveMs,
      prepareToBrowserReserveMs,
    });
    return failPrepare({ ...budget, status: budget.allowed ? "failed" : "setup-incomplete" }, msg);
  }
}

function emptyPackOutputs() {
  const outputs = {};
  for (let slot = 1; slot <= diagnosticMaxUploadSlots; slot++) {
    const key = `part_${String(slot).padStart(2, "0")}`;
    outputs[`${key}_name`] = "";
    outputs[`${key}_file`] = "";
    outputs[`${key}_path`] = "";
    outputs[`${key}_tier`] = "";
    outputs[`${key}_sha256`] = "";
    outputs[`${key}_size`] = "0";
  }
  outputs.part_count = "0";
  outputs.upload_allowed = "false";
  outputs.part_01_allowed = "false";
  outputs.part_01_budget_status = "not-evaluated";
  outputs.index_name = "";
  outputs.index_file = "";
  outputs.index_path = "";
  return outputs;
}

export async function runPack({
  env = process.env,
  cwd = process.cwd(),
  diagRoot,
  resultsDir,
  packDir,
  expectedIdentityPath,
  githubOutputPath,
  limits,
  jobStartMs,
  nowMs,
  postPackNowMs,
  jobTimeoutMs = diagnosticJobTimeoutMinutes * 60 * 1000,
  unobservedMarginMs = diagnosticUnobservedMarginMs,
  stagePolicy = diagnosticStagePolicy,
  minFreeDiskMarginBytes = diagnosticMinFreeDiskMarginBytes,
  diskSampleOverride,
} = {}) {
  const startedAtMs = parsePositiveTimestampMs(nowMs ?? Date.now(), "nowMs");
  const root = resolveDiagRoot(diagRoot, env);
  const paths = statePaths(root);
  const resolvedResults = resolve(resultsDir ?? paths.resultsDir);
  const resolvedPack = resolve(packDir ?? paths.packDir);
  const resolvedExpectedPath = resolve(expectedIdentityPath ?? paths.expectedIdentityFile);

  const timing = loadOrInitTiming(root);
  timing.phases.pack.startedAtMs = startedAtMs;

  try {
    const resolvedJobStartMs = resolveJobStartMs(root, jobStartMs, env);
    if (timing.jobStartMs === null) {
      timing.jobStartMs = resolvedJobStartMs;
    }

    const packBudget = evaluateStageBudget({
      stage: "pack",
      jobStartMs: resolvedJobStartMs,
      nowMs: startedAtMs,
      jobTimeoutMs,
      unobservedMarginMs,
      stagePolicy,
    });
    updateBudgetState(root, prev => ({
      ...prev,
      postBrowser: {
        ...prev.postBrowser,
        pack: packBudget,
      },
    }));

    if (!packBudget.allowed) {
      const endedAtMs = nowMs !== undefined ? startedAtMs : Math.max(startedAtMs, Date.now());
      timing.phases.pack.endedAtMs = endedAtMs;
      timing.phases.pack.durationMs = Math.max(0, endedAtMs - startedAtMs);
      timing.phases.pack.exitCode = 1;
      const disk = sampleFilesystemDisk(root);
      if (disk) timing.diskSamples.pack = disk;
      writeJsonAtomic(paths.timingFile, timing);

      const fallbackOutputs = {
        ...emptyPackOutputs(),
        part_01_allowed: "false",
        part_01_budget_status: "budget-incomplete",
      };
      writeJsonAtomic(paths.packMetaFile, {
        packStatus: "budget-incomplete",
        packComplete: false,
        uploadAllowed: false,
        part01Allowed: false,
        part01BudgetStatus: "budget-incomplete",
        outputs: fallbackOutputs,
        errors: [packBudget.reason],
      });
      writeGithubOutputs(githubOutputPath, {
        ...fallbackOutputs,
        pack_complete: "false",
        pack_status: "budget-incomplete",
      });
      return {
        ok: false,
        exitCode: 1,
        budgetStatus: "budget-incomplete",
        error: packBudget.reason,
        outputs: fallbackOutputs,
      };
    }

    const scratchGuard = evaluatePackScratchSpace({
      resultsDir: resolvedResults,
      packTargetPath: resolvedPack,
      limits: limits ?? remoteProfileLimits,
      minFreeDiskMarginBytes,
      diskSampleOverride,
    });
    updateBudgetState(root, prev => ({
      ...prev,
      scratchGuard,
    }));
    if (scratchGuard.diskSample) {
      timing.diskSamples.pack = scratchGuard.diskSample;
    } else {
      const disk = sampleFilesystemDisk(root);
      if (disk) timing.diskSamples.pack = disk;
    }

    if (!scratchGuard.allowed) {
      const endedAtMs = nowMs !== undefined ? startedAtMs : Math.max(startedAtMs, Date.now());
      timing.phases.pack.endedAtMs = endedAtMs;
      timing.phases.pack.durationMs = Math.max(0, endedAtMs - startedAtMs);
      timing.phases.pack.exitCode = 1;
      writeJsonAtomic(paths.timingFile, timing);

      const fallbackOutputs = emptyPackOutputs();
      writeJsonAtomic(paths.packMetaFile, {
        packStatus: scratchGuard.status,
        packComplete: false,
        uploadAllowed: false,
        part01Allowed: false,
        part01BudgetStatus: "not-evaluated",
        scratchGuard,
        outputs: fallbackOutputs,
        errors: [scratchGuard.reason],
      });
      writeGithubOutputs(githubOutputPath, {
        ...fallbackOutputs,
        pack_complete: "false",
        pack_status: scratchGuard.status,
      });
      return {
        ok: false,
        exitCode: 1,
        budgetStatus: scratchGuard.status,
        scratchGuard,
        error: scratchGuard.reason,
        outputs: fallbackOutputs,
      };
    }

    assertIndependentExpectedIdentityPath(resolvedExpectedPath, resolvedResults);
    assertIndependentExpectedIdentityPath(resolvedExpectedPath, resolvedPack);
    const expectedIdentity = validateExpectedIdentity(
      JSON.parse(readFileSync(resolvedExpectedPath, "utf8")),
      { requiredExecutionType: "remote" },
    );

    const packed = await packDiagnosticEvidence(resolvedResults, resolvedPack, expectedIdentity, { limits });
    const slotCheck = await verifyExactUploadSlots(resolvedPack, packed.manifest, packed.outputs, { cwd });
    const endedAtMs =
      postPackNowMs !== undefined
        ? parsePositiveTimestampMs(postPackNowMs, "postPackNowMs")
        : nowMs !== undefined
          ? startedAtMs
          : Math.max(startedAtMs, Date.now());

    const part01Budget = evaluateStageBudget({
      stage: "part_01",
      jobStartMs: resolvedJobStartMs,
      nowMs: endedAtMs,
      jobTimeoutMs,
      unobservedMarginMs,
      stagePolicy,
    });
    updateBudgetState(root, prev => ({
      ...prev,
      postBrowser: {
        ...prev.postBrowser,
        part_01: part01Budget,
      },
    }));

    const part01Allowed = packed.manifest.uploadAllowed === true && part01Budget.allowed === true;
    const packErrors = [...packed.manifest.errors];
    if (packed.manifest.uploadAllowed === true && !part01Budget.allowed && part01Budget.reason) {
      packErrors.push(part01Budget.reason);
    }
    const uniquePackedOriginalBytes = Array.isArray(packed.manifest.objects)
      ? packed.manifest.objects.reduce(
          (sum, obj) => sum + (typeof obj?.size === "number" && Number.isFinite(obj.size) ? obj.size : 0),
          0,
        )
      : null;

    timing.phases.pack.endedAtMs = endedAtMs;
    timing.phases.pack.durationMs = Math.max(0, endedAtMs - startedAtMs);
    const packOk =
      packed.manifest.packComplete === true &&
      packErrors.length === 0 &&
      (!packed.manifest.uploadAllowed || part01Allowed);
    timing.phases.pack.exitCode = packOk ? 0 : 1;
    const postDisk = sampleFilesystemDisk(root);
    if (postDisk) timing.diskSamples.pack = postDisk;
    writeJsonAtomic(paths.timingFile, timing);

    const stepOutputs = {
      ...packed.outputs,
      part_01_allowed: String(part01Allowed),
      part_01_budget_status: part01Budget.status,
    };

    const meta = {
      packStatus: packed.manifest.outcomes.pack,
      packComplete: packed.manifest.packComplete,
      uploadAllowed: packed.manifest.uploadAllowed,
      part01Allowed,
      part01BudgetStatus: part01Budget.status,
      indexBytes: packed.indexBytes,
      indexSha256: packed.indexSha256,
      totals: {
        ...packed.manifest.totals,
        uniquePackedOriginalBytes,
      },
      outputs: stepOutputs,
      slotCheck,
      errors: packErrors,
    };
    writeJsonAtomic(paths.packMetaFile, meta);

    writeGithubOutputs(githubOutputPath, {
      ...stepOutputs,
      pack_complete: String(packed.manifest.packComplete),
      pack_status: packed.manifest.outcomes.pack,
    });

    return {
      ok: packOk,
      exitCode: packOk ? 0 : 1,
      budgetStatus: part01Budget.status,
      part01Allowed,
      scratchGuard,
      manifest: packed.manifest,
      outputs: stepOutputs,
      indexPath: packed.indexPath,
      indexBytes: packed.indexBytes,
      indexSha256: packed.indexSha256,
    };
  } catch (error) {
    const msg = sanitizeSingleLineError(error, "Diagnostic evidence pack failed");
    const endedAtMs =
      postPackNowMs !== undefined
        ? parsePositiveTimestampMs(postPackNowMs, "postPackNowMs")
        : nowMs !== undefined
          ? startedAtMs
          : Math.max(startedAtMs, Date.now());
    timing.phases.pack.endedAtMs = endedAtMs;
    timing.phases.pack.durationMs = Math.max(0, endedAtMs - startedAtMs);
    timing.phases.pack.exitCode = 1;
    const disk = sampleFilesystemDisk(root);
    if (disk) timing.diskSamples.pack = disk;
    writeJsonAtomic(paths.timingFile, timing);

    const fallbackOutputs = emptyPackOutputs();
    writeJsonAtomic(paths.packMetaFile, {
      packStatus: "failed",
      packComplete: false,
      uploadAllowed: false,
      part01Allowed: false,
      part01BudgetStatus: "not-evaluated",
      outputs: fallbackOutputs,
      errors: [msg],
    });
    writeGithubOutputs(githubOutputPath, {
      ...fallbackOutputs,
      pack_complete: "false",
      pack_status: "failed",
    });

    return { ok: false, exitCode: 1, error: msg, outputs: fallbackOutputs };
  }
}

export function runStageGate({
  stage,
  env = process.env,
  diagRoot,
  jobStartMs,
  nowMs = Date.now(),
  githubOutputPath,
  jobTimeoutMs = diagnosticJobTimeoutMinutes * 60 * 1000,
  unobservedMarginMs = diagnosticUnobservedMarginMs,
  stagePolicy = diagnosticStagePolicy,
} = {}) {
  if (stage !== "browser" && stage !== "part_02" && stage !== "part_03") {
    throw new Error(`Stage gate supports only 'browser', 'part_02', or 'part_03' (got ${String(stage)})`);
  }
  const root = resolveDiagRoot(diagRoot, env);
  try {
    const resolvedJobStartMs = resolveJobStartMs(root, jobStartMs, env);
    const decision = evaluateStageBudget({
      stage,
      jobStartMs: resolvedJobStartMs,
      nowMs,
      jobTimeoutMs,
      unobservedMarginMs,
      stagePolicy,
    });
    updateBudgetState(root, prev =>
      stage === "browser"
        ? {
            ...prev,
            browserGate: decision,
          }
        : {
            ...prev,
            postBrowser: {
              ...prev.postBrowser,
              [stage]: decision,
            },
          },
    );
    writeGithubOutputs(githubOutputPath, {
      allowed: String(decision.allowed),
      status: decision.status,
      remaining_operational_ms: String(decision.remainingOperationalMs),
      required_remaining_ms: String(decision.requiredRemainingMs),
    });
    return { ok: decision.allowed, exitCode: decision.allowed ? 0 : 1, decision };
  } catch (error) {
    const msg = sanitizeSingleLineError(error, `Stage gate ${stage} failed`);
    const failedDecision = {
      stage,
      allowed: false,
      status: "failed",
      reason: msg,
    };
    updateBudgetState(root, prev =>
      stage === "browser"
        ? {
            ...prev,
            browserGate: failedDecision,
          }
        : {
            ...prev,
            postBrowser: {
              ...prev.postBrowser,
              [stage]: failedDecision,
            },
          },
    );
    writeGithubOutputs(githubOutputPath, {
      allowed: "false",
      status: "failed",
      remaining_operational_ms: "",
      required_remaining_ms: "",
    });
    return { ok: false, exitCode: 1, decision: failedDecision, error: msg };
  }
}

export async function runFinalize({
  env = process.env,
  diagRoot,
  packDir,
  expectedIdentityPath,
  browserOutcome,
  stepsObj,
  githubOutputPath,
  limits,
  jobStartMs,
  nowMs,
  postFinalizeNowMs,
  jobTimeoutMs = diagnosticJobTimeoutMinutes * 60 * 1000,
  unobservedMarginMs = diagnosticUnobservedMarginMs,
  stagePolicy = diagnosticStagePolicy,
} = {}) {
  const startedAtMs = parsePositiveTimestampMs(nowMs ?? Date.now(), "nowMs");
  const root = resolveDiagRoot(diagRoot, env);
  const paths = statePaths(root);
  const resolvedPack = resolve(packDir ?? paths.packDir);
  const resolvedExpectedPath = resolve(expectedIdentityPath ?? paths.expectedIdentityFile);

  const timing = loadOrInitTiming(root);
  timing.phases.finalize.startedAtMs = startedAtMs;

  try {
    const resolvedJobStartMs = resolveJobStartMs(root, jobStartMs, env);
    if (timing.jobStartMs === null) {
      timing.jobStartMs = resolvedJobStartMs;
    }

    const finalizeBudget = evaluateStageBudget({
      stage: "finalize",
      jobStartMs: resolvedJobStartMs,
      nowMs: startedAtMs,
      jobTimeoutMs,
      unobservedMarginMs,
      stagePolicy,
    });
    updateBudgetState(root, prev => ({
      ...prev,
      postBrowser: {
        ...prev.postBrowser,
        finalize: finalizeBudget,
      },
    }));

    if (!finalizeBudget.allowed) {
      const skippedIndexBudget = evaluateStageBudget({
        stage: "upload_index",
        jobStartMs: resolvedJobStartMs,
        nowMs: startedAtMs,
        jobTimeoutMs,
        unobservedMarginMs,
        stagePolicy,
      });
      updateBudgetState(root, prev => ({
        ...prev,
        postBrowser: {
          ...prev.postBrowser,
          upload_index: { ...skippedIndexBudget, allowed: false, status: "budget-incomplete" },
        },
      }));

      const endedAtMs = nowMs !== undefined ? startedAtMs : Math.max(startedAtMs, Date.now());
      timing.phases.finalize.endedAtMs = endedAtMs;
      timing.phases.finalize.durationMs = Math.max(0, endedAtMs - startedAtMs);
      timing.phases.finalize.exitCode = 1;
      const disk = sampleFilesystemDisk(root);
      if (disk) timing.diskSamples.finalize = disk;
      writeJsonAtomic(paths.timingFile, timing);

      writeJsonAtomic(paths.finalizeMetaFile, {
        status: "budget-incomplete",
        ok: false,
        indexReady: false,
        indexUploadBudgetStatus: "budget-incomplete",
        errors: [finalizeBudget.reason],
      });
      writeGithubOutputs(githubOutputPath, {
        index_ready: "false",
        finalize_ok: "false",
        upload_complete: "false",
        test_complete: "false",
        pack_complete: "false",
        index_upload_budget_status: "budget-incomplete",
      });
      return {
        ok: false,
        exitCode: 1,
        indexReady: false,
        budgetStatus: "budget-incomplete",
        error: finalizeBudget.reason,
      };
    }

    assertIndependentExpectedIdentityPath(resolvedExpectedPath, resolvedPack);
    const expectedIdentity = validateExpectedIdentity(
      JSON.parse(readFileSync(resolvedExpectedPath, "utf8")),
      { requiredExecutionType: "remote" },
    );

    const parsedSteps = stepsObj !== undefined ? stepsObj : JSON.parse(env.STEPS_JSON || "{}");
    const uploadResults = extractDiagnosticUploadResults(parsedSteps);
    const anySlotAttempted = Object.values(uploadResults).some(
      step => step.outcome === "success" || step.outcome === "failure",
    );
    if (anySlotAttempted && Number.isSafeInteger(timing.phases.pack.endedAtMs)) {
      timing.payloadUploadEstimatedMs = Math.max(0, startedAtMs - timing.phases.pack.endedAtMs);
    }

    const resolvedBrowserOutcome = browserOutcome ?? env.BROWSER_OUTCOME;
    const result = await finalizeDiagnosticUploads(resolvedPack, uploadResults, {
      expectedIdentity,
      browserOutcome: resolvedBrowserOutcome,
      limits,
    });

    const manifestPath = join(resolvedPack, "manifest.json");
    const indexStat = lstatSync(manifestPath);
    if (!indexStat.isFile() || indexStat.size > result.manifest.limits.maxFinalIndexBytes) {
      throw new Error(`Finalized manifest.json missing or exceeds ${result.manifest.limits.maxFinalIndexBytes} bytes`);
    }

    const endedAtMs =
      postFinalizeNowMs !== undefined
        ? parsePositiveTimestampMs(postFinalizeNowMs, "postFinalizeNowMs")
        : nowMs !== undefined
          ? startedAtMs
          : Math.max(startedAtMs, Date.now());

    const indexBudget = evaluateStageBudget({
      stage: "upload_index",
      jobStartMs: resolvedJobStartMs,
      nowMs: endedAtMs,
      jobTimeoutMs,
      unobservedMarginMs,
      stagePolicy,
    });
    updateBudgetState(root, prev => ({
      ...prev,
      postBrowser: {
        ...prev.postBrowser,
        upload_index: indexBudget,
      },
    }));

    timing.phases.finalize.endedAtMs = endedAtMs;
    timing.phases.finalize.durationMs = Math.max(0, endedAtMs - startedAtMs);
    const disk = sampleFilesystemDisk(root);
    if (disk) timing.diskSamples.finalize = disk;

    if (!indexBudget.allowed) {
      timing.phases.finalize.exitCode = 1;
      writeJsonAtomic(paths.timingFile, timing);

      const combinedErrors = [...result.manifest.errors];
      if (indexBudget.reason && !combinedErrors.includes(indexBudget.reason)) {
        combinedErrors.push(indexBudget.reason);
      }
      const finalizeMeta = {
        status: "budget-incomplete",
        ok: false,
        indexReady: false,
        indexUploadBudgetStatus: "budget-incomplete",
        statusSummary: result.statusSummary,
        indexBytes: result.indexBytes,
        indexSha256: result.indexSha256,
        outcomes: result.manifest.outcomes,
        testComplete: result.manifest.testComplete,
        packComplete: result.manifest.packComplete,
        uploadComplete: result.manifest.uploadComplete,
        errors: combinedErrors,
      };
      writeJsonAtomic(paths.finalizeMetaFile, finalizeMeta);
      writeGithubOutputs(githubOutputPath, {
        index_ready: "false",
        finalize_ok: "false",
        upload_complete: String(result.manifest.uploadComplete),
        test_complete: String(result.manifest.testComplete),
        pack_complete: String(result.manifest.packComplete),
        index_upload_budget_status: "budget-incomplete",
      });
      return {
        ok: false,
        exitCode: 1,
        indexReady: false,
        budgetStatus: "budget-incomplete",
        error: indexBudget.reason,
        result,
      };
    }

    timing.phases.finalize.exitCode = result.ok ? 0 : 1;
    writeJsonAtomic(paths.timingFile, timing);

    const finalizeMeta = {
      status: result.ok ? "success" : "failed",
      ok: result.ok,
      indexReady: true,
      indexUploadBudgetStatus: "admitted",
      statusSummary: result.statusSummary,
      indexBytes: result.indexBytes,
      indexSha256: result.indexSha256,
      outcomes: result.manifest.outcomes,
      testComplete: result.manifest.testComplete,
      packComplete: result.manifest.packComplete,
      uploadComplete: result.manifest.uploadComplete,
      errors: result.manifest.errors,
    };
    writeJsonAtomic(paths.finalizeMetaFile, finalizeMeta);

    writeGithubOutputs(githubOutputPath, {
      index_ready: "true",
      finalize_ok: String(result.ok),
      upload_complete: String(result.manifest.uploadComplete),
      test_complete: String(result.manifest.testComplete),
      pack_complete: String(result.manifest.packComplete),
      index_upload_budget_status: "admitted",
    });

    return {
      ok: result.ok,
      exitCode: result.ok ? 0 : 1,
      indexReady: true,
      result,
    };
  } catch (error) {
    const msg = sanitizeSingleLineError(error, "Diagnostic finalize failed");
    const endedAtMs =
      postFinalizeNowMs !== undefined
        ? parsePositiveTimestampMs(postFinalizeNowMs, "postFinalizeNowMs")
        : nowMs !== undefined
          ? startedAtMs
          : Math.max(startedAtMs, Date.now());
    timing.phases.finalize.endedAtMs = endedAtMs;
    timing.phases.finalize.durationMs = Math.max(0, endedAtMs - startedAtMs);
    timing.phases.finalize.exitCode = 1;
    const disk = sampleFilesystemDisk(root);
    if (disk) timing.diskSamples.finalize = disk;
    writeJsonAtomic(paths.timingFile, timing);

    writeJsonAtomic(paths.finalizeMetaFile, {
      status: "failed",
      ok: false,
      indexReady: false,
      indexUploadBudgetStatus: "not-evaluated",
      errors: [msg],
    });
    writeGithubOutputs(githubOutputPath, {
      index_ready: "false",
      finalize_ok: "false",
      upload_complete: "false",
      test_complete: "false",
      pack_complete: "false",
      index_upload_budget_status: "not-evaluated",
    });

    return { ok: false, exitCode: 1, indexReady: false, error: msg };
  }
}

export function runEndRef({
  env = process.env,
  cwd = process.cwd(),
  diagRoot,
  uploadIndexOutcome,
  allowLocalRemote = false,
  jobStartMs,
  nowMs,
  jobTimeoutMs = diagnosticJobTimeoutMinutes * 60 * 1000,
  unobservedMarginMs = diagnosticUnobservedMarginMs,
  stagePolicy = diagnosticStagePolicy,
} = {}) {
  const hasExplicitNow = nowMs !== undefined;
  const startedAtMs = parsePositiveTimestampMs(nowMs ?? Date.now(), "nowMs");
  const root = resolveDiagRoot(diagRoot, env);
  const paths = statePaths(root);
  const timing = loadOrInitTiming(root);
  timing.endRef.startedAtMs = startedAtMs;

  const idxOutcome = uploadIndexOutcome ?? env.UPLOAD_INDEX_OUTCOME;
  if (
    (idxOutcome === "success" || idxOutcome === "failure") &&
    Number.isSafeInteger(timing.phases.finalize.endedAtMs)
  ) {
    timing.indexUploadEstimatedMs = Math.max(0, startedAtMs - timing.phases.finalize.endedAtMs);
  }
  const disk = sampleFilesystemDisk(root);
  if (disk) timing.diskSamples.endRef = disk;

  try {
    const resolvedJobStartMs = resolveJobStartMs(root, jobStartMs, env);
    if (timing.jobStartMs === null) {
      timing.jobStartMs = resolvedJobStartMs;
    }

    const endRefBudget = evaluateStageBudget({
      stage: "end_ref",
      jobStartMs: resolvedJobStartMs,
      nowMs: startedAtMs,
      jobTimeoutMs,
      unobservedMarginMs,
      stagePolicy,
    });
    updateBudgetState(root, prev => ({
      ...prev,
      postBrowser: {
        ...prev.postBrowser,
        end_ref: endRefBudget,
      },
    }));

    if (!endRefBudget.allowed) {
      const endedAtMs = hasExplicitNow ? startedAtMs : Math.max(startedAtMs, Date.now());
      timing.endRef = {
        status: "budget-incomplete",
        startedAtMs,
        endedAtMs,
        durationMs: Math.max(0, endedAtMs - startedAtMs),
        error: endRefBudget.reason,
      };
      writeJsonAtomic(paths.timingFile, timing);
      return {
        ok: false,
        exitCode: 1,
        budgetStatus: "budget-incomplete",
        timing,
        error: endRefBudget.reason,
      };
    }

    verifyRemoteGitRef({
      env,
      cwd,
      workflowPath: diagnosticWorkflowPath,
      allowLocalRemote,
    });
    const endedAtMs = hasExplicitNow ? startedAtMs : Math.max(startedAtMs, Date.now());
    timing.endRef = {
      status: "passed",
      startedAtMs,
      endedAtMs,
      durationMs: Math.max(0, endedAtMs - startedAtMs),
      error: null,
    };
    writeJsonAtomic(paths.timingFile, timing);
    return { ok: true, exitCode: 0, timing };
  } catch (error) {
    const msg = sanitizeSingleLineError(error, "Remote ref end verification failed");
    const endedAtMs = hasExplicitNow ? startedAtMs : Math.max(startedAtMs, Date.now());
    timing.endRef = {
      status: "failed",
      startedAtMs,
      endedAtMs,
      durationMs: Math.max(0, endedAtMs - startedAtMs),
      error: msg,
    };
    writeJsonAtomic(paths.timingFile, timing);
    return { ok: false, exitCode: 1, timing, error: msg };
  }
}

export function buildDiagnosticSummary({
  env = process.env,
  diagRoot,
  stepsObj,
  jobStatus,
  caseSelector,
  nowMs,
  jobTimeoutMs = diagnosticJobTimeoutMinutes * 60 * 1000,
  unobservedMarginMs = diagnosticUnobservedMarginMs,
  stagePolicy = diagnosticStagePolicy,
} = {}) {
  const root = resolveDiagRoot(diagRoot, env);
  const paths = statePaths(root);
  const steps = stepsObj !== undefined ? stepsObj : JSON.parse(env.STEPS_JSON || "{}");
  const resolvedJobStatus = jobStatus ?? env.JOB_STATUS ?? "unknown";
  const resolvedCaseSelector = caseSelector ?? env.DIAGNOSTIC_CASE_SELECTOR ?? null;
  const resolvedNowMs =
    nowMs !== undefined && nowMs !== null
      ? parsePositiveTimestampMs(nowMs, "nowMs")
      : Date.now();

  const timingRes = readJsonIfExists(paths.timingFile);
  const budgetRes = readJsonIfExists(paths.budgetFile);
  const expectedIdentityRes = readJsonIfExists(paths.expectedIdentityFile);
  const packMetaRes = readJsonIfExists(paths.packMetaFile);
  const finalizeMetaRes = readJsonIfExists(paths.finalizeMetaFile);
  const manifestFilePath = join(paths.packDir, "manifest.json");
  const manifestRes = readJsonIfExists(manifestFilePath);

  const timing = timingRes.data && isPlainObject(timingRes.data) ? timingRes.data : null;
  const budget = budgetRes.data && isPlainObject(budgetRes.data) ? budgetRes.data : null;
  const packMeta = packMetaRes.data && isPlainObject(packMetaRes.data) ? packMetaRes.data : null;
  const finalizeMeta = finalizeMetaRes.data && isPlainObject(finalizeMetaRes.data) ? finalizeMetaRes.data : null;

  const errors = [];
  const pushError = msg => {
    if (typeof msg === "string" && msg && !errors.includes(msg)) {
      errors.push(msg);
    }
  };

  const checkStateFile = (res, name) => {
    if (res.error) {
      const msg = `Corrupt ${name} state file: ${res.error}`;
      pushError(msg);
      return { status: "corrupt", error: msg };
    }
    if (res.exists && !isPlainObject(res.data)) {
      const msg = `Invalid ${name} state file: must be a plain JSON object`;
      pushError(msg);
      return { status: "invalid", error: msg };
    }
    return { status: res.exists ? "present" : "missing", error: null };
  };

  const timingState = checkStateFile(timingRes, "timing.json");
  const budgetState = checkStateFile(budgetRes, "budget.json");
  const expectedIdentityState = checkStateFile(expectedIdentityRes, "expected-identity.json");
  const packMetaState = checkStateFile(packMetaRes, "pack-meta.json");
  const finalizeMetaState = checkStateFile(finalizeMetaRes, "finalize-meta.json");
  const manifestState = checkStateFile(manifestRes, "manifest.json");

  let resolvedSummaryJobStartMs = null;
  try {
    resolvedSummaryJobStartMs = resolveJobStartMs(root, timing?.jobStartMs ?? undefined, env);
  } catch {
    resolvedSummaryJobStartMs = null;
  }

  let summaryBudget = null;
  if (resolvedSummaryJobStartMs !== null) {
    try {
      summaryBudget = evaluateStageBudget({
        stage: "summary",
        jobStartMs: resolvedSummaryJobStartMs,
        nowMs: resolvedNowMs,
        jobTimeoutMs,
        unobservedMarginMs,
        stagePolicy,
      });
      if (!summaryBudget.allowed && summaryBudget.reason) {
        pushError(summaryBudget.reason);
      }
    } catch (error) {
      const msg = sanitizeSingleLineError(error, "Summary budget evaluation failed");
      summaryBudget = { stage: "summary", allowed: false, status: "budget-error", reason: msg };
      pushError(msg);
    }
  }

  const reportFilePath = join(paths.resultsDir, diagnosticReportFileName);
  const provenanceFilePath = join(paths.resultsDir, diagnosticProvenanceFileName);
  const reportExists = existsSync(reportFilePath);
  const provenanceExists = existsSync(provenanceFilePath);
  const manifestExists = existsSync(manifestFilePath);

  const prepareSucceeded = steps.prepare?.outcome === "success";
  const browserBlockedByBudget = budget?.browserGate?.allowed === false;
  if (browserBlockedByBudget && budget?.browserGate?.reason) {
    pushError(budget.browserGate.reason);
  }
  const browserStarted =
    !browserBlockedByBudget &&
    Boolean(steps.browser && !["skipped", "not-run"].includes(steps.browser.outcome));
  const packAttempted = Boolean(steps.pack && !["skipped", "not-run"].includes(steps.pack.outcome));
  const finalizeAttempted = Boolean(steps.finalize && !["skipped", "not-run"].includes(steps.finalize.outcome));

  const expectedIdentityNeeded =
    prepareSucceeded ||
    browserStarted ||
    packAttempted ||
    finalizeAttempted ||
    reportExists ||
    provenanceExists ||
    manifestExists ||
    expectedIdentityRes.exists;

  let validExpectedIdentity = null;
  let expectedIdentityVerif = { status: "not-applicable", verified: false, reason: null };
  if (expectedIdentityNeeded) {
    if (expectedIdentityRes.error || (expectedIdentityRes.exists && !isPlainObject(expectedIdentityRes.data))) {
      expectedIdentityVerif = {
        status: expectedIdentityRes.error ? "corrupt" : "invalid",
        verified: false,
        reason: expectedIdentityState.error,
      };
    } else if (!expectedIdentityRes.exists) {
      const reason = "Missing independent expected-identity.json for executed diagnostic workflow";
      expectedIdentityVerif = { status: "missing", verified: false, reason };
      pushError(reason);
    } else {
      try {
        validExpectedIdentity = validateExpectedIdentity(expectedIdentityRes.data, {
          requiredExecutionType: "remote",
        });
        expectedIdentityVerif = { status: "verified", verified: true, reason: null };
      } catch (error) {
        const reason = sanitizeSingleLineError(error, "Invalid expected-identity.json");
        expectedIdentityVerif = { status: "invalid", verified: false, reason };
        pushError(`Invalid expected-identity.json: ${reason}`);
      }
    }
  }

  const reportNeeded = browserStarted || reportExists || provenanceExists;
  let trustedReport = null;
  let trustedEvaluation = null;
  let actualProvenanceSha256 = null;
  let actualReportSha256 = null;
  let reportVerif = {
    status: "not-applicable",
    verified: false,
    reportPhase: null,
    reason: null,
    rawObserved: null,
  };

  if (reportNeeded) {
    const rawReportRead = readJsonIfExists(reportFilePath);
    let rawObserved = null;
    if (rawReportRead.exists) {
      if (isPlainObject(rawReportRead.data)) {
        rawObserved = {
          trusted: false,
          reportPhase: typeof rawReportRead.data.reportPhase === "string" ? rawReportRead.data.reportPhase : null,
          verdict: typeof rawReportRead.data.verdict === "string" ? rawReportRead.data.verdict : null,
          testOutcome:
            typeof rawReportRead.data.outcomes?.test === "string" ? rawReportRead.data.outcomes.test : null,
          playwrightStatus:
            typeof rawReportRead.data.playwrightStatus === "string" ? rawReportRead.data.playwrightStatus : null,
        };
      } else if (rawReportRead.error) {
        rawObserved = { trusted: false, parseError: rawReportRead.error };
      }
    }

    if (!validExpectedIdentity) {
      const status = reportExists || provenanceExists ? "unverified" : "unavailable";
      const reason = "Cannot verify diagnostic report without valid independent expected-identity.json";
      reportVerif = { status, verified: false, reportPhase: null, reason, rawObserved };
      pushError(reason);
    } else if (!reportExists) {
      const reason = "Diagnostic report ci-diagnostic-report.json is missing";
      reportVerif = { status: "unavailable", verified: false, reportPhase: null, reason, rawObserved: null };
      pushError(reason);
    } else if (!provenanceExists) {
      const reason = "Diagnostic provenance ci-diagnostic-provenance.json is missing";
      reportVerif = { status: "unverified", verified: false, reportPhase: null, reason, rawObserved };
      pushError(reason);
    } else {
      try {
        const prov = loadDiagnosticProvenance(paths.resultsDir);
        assertIdentityMatchesExpected(prov, validExpectedIdentity, { requiredExecutionType: "remote" });
        const loaded = loadDiagnosticReport(paths.resultsDir, {
          expectedIdentity: validExpectedIdentity,
          requiredExecutionType: "remote",
          verifyStoredVerdict: true,
        });
        assertIdentityMatchesExpected(loaded.identity, prov, { requiredExecutionType: "remote" });
        const evaluation = evaluateDiagnosticReport(loaded, {
          expectedIdentity: validExpectedIdentity,
          requiredExecutionType: "remote",
          verifyStoredVerdict: loaded.reportPhase === "finalized",
        });
        trustedReport = loaded;
        trustedEvaluation = evaluation;
        actualProvenanceSha256 = createHash("sha256").update(readFileSync(provenanceFilePath)).digest("hex");
        actualReportSha256 = createHash("sha256").update(readFileSync(reportFilePath)).digest("hex");
        reportVerif = {
          status: loaded.reportPhase === "finalized" ? "verified-finalized" : "verified-provisional",
          verified: true,
          reportPhase: loaded.reportPhase,
          reason:
            loaded.reportPhase === "provisional"
              ? "Report is provisional (runner did not finalize)"
              : null,
          rawObserved: null,
        };
      } catch (error) {
        const reason = sanitizeSingleLineError(error, "Diagnostic report verification failed");
        reportVerif = {
          status: "unverified",
          verified: false,
          reportPhase: null,
          reason,
          rawObserved,
        };
        pushError(`Diagnostic report unverified: ${reason}`);
      }
    }
  }

  const finalizedManifestExpected =
    steps.finalize?.outcome === "success" ||
    steps.upload_index?.outcome === "success" ||
    finalizeMetaState.error !== null ||
    finalizeMeta?.indexReady === true ||
    finalizeMeta?.status === "success" ||
    (finalizeMeta !== null &&
      (typeof finalizeMeta.indexSha256 === "string" || typeof finalizeMeta.indexBytes === "number"));

  const manifestNeeded = manifestExists || packAttempted || finalizeAttempted;
  let verifiedManifest = null;
  let manifestVerif = {
    status: "not-applicable",
    phase: null,
    verified: false,
    checksumSource: null,
    bytes: null,
    sha256: null,
    reason: null,
  };

  if (manifestNeeded) {
    const expectedPhase = finalizedManifestExpected ? "finalized" : "pre-upload";
    const expectedChecksumSource = finalizedManifestExpected ? "finalize-meta" : "pack-meta";
    if (!validExpectedIdentity) {
      const status = manifestExists ? "unverified" : "unavailable";
      const reason = "Cannot verify diagnostic manifest without valid independent expected-identity.json";
      manifestVerif = {
        status,
        phase: manifestExists ? expectedPhase : null,
        verified: false,
        checksumSource: null,
        bytes: null,
        sha256: null,
        reason,
      };
      if (manifestExists) {
        pushError(reason);
      }
    } else if (manifestRes.error || (manifestRes.exists && !isPlainObject(manifestRes.data))) {
      manifestVerif = {
        status: "unverified",
        phase: expectedPhase,
        verified: false,
        checksumSource: null,
        bytes: null,
        sha256: null,
        reason: manifestState.error ?? "Diagnostic manifest.json malformed",
      };
    } else if (!manifestRes.exists) {
      const reason = "Diagnostic manifest.json is missing";
      manifestVerif = {
        status: "unavailable",
        phase: null,
        verified: false,
        checksumSource: null,
        bytes: null,
        sha256: null,
        reason,
      };
      if (steps.pack?.outcome === "success" || steps.finalize?.outcome === "success") {
        pushError(reason);
      }
    } else {
      let actualManifestBytes = null;
      let actualManifestSha256 = null;
      try {
        const manifestStat = lstatSync(manifestFilePath);
        if (!manifestStat.isFile()) {
          throw new Error("Diagnostic manifest.json is not a regular file");
        }
        const rawManifestBytes = readFileSync(manifestFilePath);
        actualManifestBytes = rawManifestBytes.length;
        actualManifestSha256 = createHash("sha256").update(rawManifestBytes).digest("hex");

        const m = manifestRes.data;
        if (
          m.schema !== diagnosticEvidenceSchema ||
          m.mode !== "diagnostic-only" ||
          m.acceptanceEligible !== false ||
          m.traceTier !== "tier1" ||
          m.policy !== "tier1-only"
        ) {
          throw new Error("manifest schema, mode, acceptanceEligible, traceTier, or policy mismatch");
        }
        assertIdentityMatchesExpected(m.identity, validExpectedIdentity, { requiredExecutionType: "remote" });
        if (
          !isPlainObject(m.totals) ||
          !isPlainObject(m.limits) ||
          !isPlainObject(m.reportSummary) ||
          !isPlainObject(m.outcomes) ||
          !Array.isArray(m.parts) ||
          !Array.isArray(m.objects) ||
          typeof m.packComplete !== "boolean" ||
          typeof m.testComplete !== "boolean" ||
          typeof m.uploadComplete !== "boolean" ||
          !isPlainObject(m.indexArtifact) ||
          m.indexArtifact.receiptEmbedded !== false ||
          Object.hasOwn(m.indexArtifact, "receipt")
        ) {
          throw new Error("manifest missing required structural fields or self-embeds receipt");
        }

        const expectedChecksumObj = finalizedManifestExpected ? finalizeMeta : packMeta;
        const expectedSha256 = expectedChecksumObj?.indexSha256;
        const expectedBytes = expectedChecksumObj?.indexBytes;
        if (
          typeof expectedSha256 !== "string" ||
          !sha256HexPattern.test(expectedSha256) ||
          typeof expectedBytes !== "number" ||
          !Number.isSafeInteger(expectedBytes) ||
          expectedBytes <= 0
        ) {
          throw new Error(
            `Missing valid ${expectedChecksumSource} indexSha256/indexBytes for ${expectedPhase} manifest verification`,
          );
        }
        if (actualManifestSha256 !== expectedSha256 || actualManifestBytes !== expectedBytes) {
          throw new Error(
            `${expectedPhase} manifest.json byte/SHA-256 mismatch (${actualManifestBytes}B/${actualManifestSha256} vs ${expectedBytes}B/${expectedSha256})`,
          );
        }
        if (
          !finalizedManifestExpected &&
          m.parts.some(p => p?.uploaded === true || p?.receipt != null)
        ) {
          throw new Error("Pre-upload manifest cannot claim uploaded=true or finalized upload receipts");
        }

        verifiedManifest = m;
        manifestVerif = {
          status: finalizedManifestExpected ? "verified-finalized" : "verified-pre-upload",
          phase: expectedPhase,
          verified: true,
          checksumSource: expectedChecksumSource,
          bytes: actualManifestBytes,
          sha256: actualManifestSha256,
          reason: finalizedManifestExpected
            ? null
            : "Pre-upload manifest only (not finalized with upload receipts)",
        };
      } catch (error) {
        const reason = sanitizeSingleLineError(error, "Diagnostic manifest verification failed");
        manifestVerif = {
          status: "unverified",
          phase: expectedPhase,
          verified: false,
          checksumSource: expectedChecksumSource,
          bytes: actualManifestBytes,
          sha256: actualManifestSha256,
          reason,
        };
        pushError(`Diagnostic manifest unverified: ${reason}`);
      }
    }
  }

  const crossCheckReasons = [];
  const pushCrossCheck = reason => {
    if (!crossCheckReasons.includes(reason)) {
      crossCheckReasons.push(reason);
    }
    pushError(reason);
  };

  if (trustedReport && trustedEvaluation && verifiedManifest) {
    const rs = verifiedManifest.reportSummary;
    const mo = verifiedManifest.outcomes;
    if (rs.reportPhase !== trustedReport.reportPhase || mo.reportPhase !== trustedReport.reportPhase) {
      pushCrossCheck(
        `Manifest reportPhase (${String(rs.reportPhase)}/${String(mo.reportPhase)}) contradicts verified report (${trustedReport.reportPhase})`,
      );
    }
    if (rs.verdict !== trustedEvaluation.verdict || mo.verdict !== trustedEvaluation.verdict) {
      pushCrossCheck(
        `Manifest verdict (${String(rs.verdict)}/${String(mo.verdict)}) contradicts verified report (${trustedEvaluation.verdict})`,
      );
    }
    if (rs.testOutcome !== trustedEvaluation.testOutcome || mo.test !== trustedEvaluation.testOutcome) {
      pushCrossCheck(
        `Manifest testOutcome (${String(rs.testOutcome)}/${String(mo.test)}) contradicts verified report (${trustedEvaluation.testOutcome})`,
      );
    }
    if (rs.refCheck !== trustedReport.outcomes.refCheck || mo.refCheck !== trustedReport.outcomes.refCheck) {
      pushCrossCheck(
        `Manifest refCheck (${String(rs.refCheck)}/${String(mo.refCheck)}) contradicts verified report (${trustedReport.outcomes.refCheck})`,
      );
    }
    if (actualProvenanceSha256 && rs.provenanceSha256 !== actualProvenanceSha256) {
      pushCrossCheck("Manifest reportSummary.provenanceSha256 mismatches verified on-disk provenance");
    }
    if (actualReportSha256 && rs.reportSha256 !== actualReportSha256) {
      pushCrossCheck("Manifest reportSummary.reportSha256 mismatches verified on-disk report");
    }
  } else if (!trustedReport && verifiedManifest) {
    pushCrossCheck("Manifest reportSummary cannot be trusted while on-disk report is unverified");
  }

  const browserStepOutcome = steps.browser?.outcome;
  if (browserBlockedByBudget) {
    if (browserStepOutcome === "success") {
      pushCrossCheck("browser step succeeded while browserGate rejected admission");
    }
    if (reportExists || provenanceExists || Number.isSafeInteger(timing?.phases?.browser?.exitCode)) {
      pushCrossCheck("browser outputs exist even though browserGate rejected admission");
    }
  } else if (browserStepOutcome === "success") {
    if (reportVerif.status !== "verified-finalized") {
      pushCrossCheck(`Browser step succeeded but report verification status is ${reportVerif.status}`);
    } else if (trustedEvaluation?.verdict !== "diagnostic-passed") {
      pushCrossCheck(`Browser step succeeded but verified report verdict is ${String(trustedEvaluation?.verdict)}`);
    }
    if (typeof timing?.phases?.browser?.exitCode === "number" && timing.phases.browser.exitCode !== 0) {
      pushCrossCheck(
        `browser step outcome (success) contradicts stale timing.phases.browser.exitCode=${timing.phases.browser.exitCode}`,
      );
    }
  } else if (browserStepOutcome === "failure") {
    if (trustedEvaluation?.verdict === "diagnostic-passed") {
      pushCrossCheck("Browser step failed while verified report claimed diagnostic-passed");
    }
    if (timing?.phases?.browser?.exitCode === 0) {
      pushCrossCheck("browser step outcome (failure) contradicts stale timing.phases.browser.exitCode=0");
    }
  }
  if (
    verifiedManifest?.outcomes?.browserOutcome !== undefined &&
    browserStepOutcome &&
    browserStepOutcome !== "not-run" &&
    verifiedManifest.outcomes.browserOutcome !== browserStepOutcome
  ) {
    pushCrossCheck(
      `Manifest outcomes.browserOutcome (${verifiedManifest.outcomes.browserOutcome}) contradicts steps.browser.outcome (${browserStepOutcome})`,
    );
  }

  const seenSuccessfulArtifactIds = new Map();
  const partReceiptDiagnostics = [];
  for (let slotIdx = 0; slotIdx < diagnosticAllowedSlotKeys.length; slotIdx++) {
    const slotKey = diagnosticAllowedSlotKeys[slotIdx];
    const slotStep = steps[slotKey] ?? null;
    const slotOutcome = slotStep?.outcome;
    const part = verifiedManifest?.parts?.[slotIdx] ?? null;

    const stepArtifactId =
      typeof slotStep?.outputs?.["artifact-id"] === "string" ? slotStep.outputs["artifact-id"] : null;
    const stepDigest =
      typeof slotStep?.outputs?.["artifact-digest"] === "string" ? slotStep.outputs["artifact-digest"] : null;
    const stepReceiptValid = Boolean(
      stepArtifactId &&
        positiveIntStringPattern.test(stepArtifactId) &&
        stepDigest &&
        sha256HexPattern.test(stepDigest),
    );
    const manifestArtifactId = typeof part?.receipt?.artifactId === "string" ? part.receipt.artifactId : null;
    const manifestDigest = typeof part?.receipt?.digest === "string" ? part.receipt.digest : null;
    const manifestReceiptValid = Boolean(
      manifestArtifactId &&
        positiveIntStringPattern.test(manifestArtifactId) &&
        manifestDigest &&
        sha256HexPattern.test(manifestDigest),
    );

    let duplicateCollision = false;
    let receiptMatched = null;
    if (slotOutcome === "success") {
      if (!stepReceiptValid) {
        receiptMatched = false;
        pushCrossCheck(`${slotKey} step succeeded but output artifact-id/artifact-digest is missing or invalid`);
      } else if (seenSuccessfulArtifactIds.has(stepArtifactId)) {
        duplicateCollision = true;
        receiptMatched = false;
        pushCrossCheck(
          `${slotKey} output artifact-id (${stepArtifactId}) collides with ${seenSuccessfulArtifactIds.get(stepArtifactId)}`,
        );
      } else {
        seenSuccessfulArtifactIds.set(stepArtifactId, slotKey);
      }

      if (manifestVerif.status === "verified-finalized") {
        if (!part) {
          receiptMatched = false;
          pushCrossCheck(`${slotKey} step succeeded but finalized manifest has no part at slot ${slotIdx + 1}`);
        } else if (part.uploaded !== true || !manifestReceiptValid) {
          receiptMatched = false;
          pushCrossCheck(`${slotKey} step succeeded but finalized manifest part receipt is missing or incomplete`);
        } else if (!stepReceiptValid || manifestArtifactId !== stepArtifactId || manifestDigest !== stepDigest) {
          receiptMatched = false;
          pushCrossCheck(
            `${slotKey} step receipt (${String(stepArtifactId)}/${String(stepDigest)}) mismatches finalized manifest receipt (${manifestArtifactId}/${manifestDigest})`,
          );
        } else if (!duplicateCollision) {
          receiptMatched = true;
        }
      }
    } else {
      if (part?.uploaded === true) {
        receiptMatched = false;
        pushCrossCheck(`${slotKey} step outcome (${slotOutcome ?? "missing"}) contradicts stale manifest part uploaded=true`);
      }
      if (manifestVerif.status === "verified-finalized" && part?.uploaded === true && !manifestReceiptValid) {
        receiptMatched = false;
        pushCrossCheck(`Finalized manifest part ${part.name ?? slotKey} claims uploaded=true without valid receipt`);
      }
    }

    partReceiptDiagnostics.push({
      slotKey,
      part,
      slotStep,
      slotOutcome,
      stepArtifactId,
      stepDigest,
      stepReceiptValid,
      manifestArtifactId,
      manifestDigest,
      manifestReceiptValid,
      receiptMatched,
    });
  }

  if (steps.start_ref?.outcome === "success") {
    if (timing?.startRef?.status !== "passed") {
      pushCrossCheck(
        `start_ref step succeeded but state timing.startRef.status is ${String(timing?.startRef?.status ?? "missing")}`,
      );
    }
  } else if (
    (steps.start_ref?.outcome === "failure" ||
      steps.start_ref?.outcome === "cancelled" ||
      steps.start_ref?.outcome === "skipped") &&
    timing?.startRef?.status === "passed"
  ) {
    pushCrossCheck(`start_ref step outcome (${steps.start_ref.outcome}) contradicts stale timing.startRef.status=passed`);
  }

  if (steps.prepare?.outcome === "success") {
    if (!validExpectedIdentity || budget?.status !== "complete" || budget?.browserAllowed !== true) {
      pushCrossCheck("prepare step succeeded but expected-identity or budget state is missing or incomplete");
    }
  } else if (
    (steps.prepare?.outcome === "failure" ||
      steps.prepare?.outcome === "cancelled" ||
      steps.prepare?.outcome === "skipped") &&
    budget?.status === "complete"
  ) {
    pushCrossCheck(`prepare step outcome (${steps.prepare.outcome}) contradicts stale budget.status=complete`);
  }

  if (steps.pack?.outcome === "success") {
    if (!verifiedManifest || packMeta?.packComplete !== true || verifiedManifest.packComplete !== true) {
      pushCrossCheck("pack step succeeded but verified pack/manifest state is incomplete or missing");
    }
    if (budget?.postBrowser?.part_01?.allowed === false) {
      pushCrossCheck("pack step succeeded while postBrowser.part_01 budget gate rejected upload");
    }
  } else if (
    steps.pack?.outcome === "failure" ||
    steps.pack?.outcome === "cancelled" ||
    steps.pack?.outcome === "skipped"
  ) {
    const validPart01Block =
      steps.pack?.outcome === "failure" &&
      (budget?.postBrowser?.part_01?.status === "budget-incomplete" ||
        packMeta?.part01BudgetStatus === "budget-incomplete");
    if ((packMeta?.packComplete === true || verifiedManifest?.packComplete === true) && !validPart01Block) {
      pushCrossCheck(`pack step outcome (${steps.pack.outcome}) contradicts stale packComplete=true`);
    }
  }

  if (steps.finalize?.outcome === "success") {
    if (
      finalizeMeta?.status !== "success" ||
      finalizeMeta?.indexReady !== true ||
      manifestVerif.status !== "verified-finalized" ||
      verifiedManifest?.uploadComplete !== true
    ) {
      pushCrossCheck("finalize step succeeded but finalize-meta or verified finalized manifest uploadComplete is missing/false");
    }
  } else if (
    (steps.finalize?.outcome === "failure" ||
      steps.finalize?.outcome === "cancelled" ||
      steps.finalize?.outcome === "skipped") &&
    (finalizeMeta?.status === "success" || finalizeMeta?.ok === true)
  ) {
    pushCrossCheck(`finalize step outcome (${steps.finalize.outcome}) contradicts stale finalize-meta status=success`);
  }

  const uploadIndexArtifactId =
    typeof steps.upload_index?.outputs?.["artifact-id"] === "string"
      ? steps.upload_index.outputs["artifact-id"]
      : null;
  const uploadIndexDigest =
    typeof steps.upload_index?.outputs?.["artifact-digest"] === "string"
      ? steps.upload_index.outputs["artifact-digest"]
      : null;
  const uploadIndexReceiptSyntaxValid = Boolean(
    uploadIndexArtifactId &&
      positiveIntStringPattern.test(uploadIndexArtifactId) &&
      uploadIndexDigest &&
      sha256HexPattern.test(uploadIndexDigest),
  );
  let uploadIndexReceiptValid = null;
  if (steps.upload_index?.outcome === "success") {
    let indexReceiptOk = true;
    if (finalizeMeta?.indexReady !== true) {
      indexReceiptOk = false;
      pushCrossCheck("upload_index step succeeded but finalize-meta indexReady is not true");
    }
    if (manifestVerif.status !== "verified-finalized") {
      indexReceiptOk = false;
      pushCrossCheck(`upload_index step succeeded but manifest verification status is ${manifestVerif.status}`);
    }
    if (!uploadIndexReceiptSyntaxValid) {
      indexReceiptOk = false;
      pushCrossCheck("upload_index step succeeded but output artifact-id/artifact-digest is missing or invalid");
    } else if (seenSuccessfulArtifactIds.has(uploadIndexArtifactId)) {
      indexReceiptOk = false;
      pushCrossCheck(
        `upload_index output artifact-id (${uploadIndexArtifactId}) collides with ${seenSuccessfulArtifactIds.get(uploadIndexArtifactId)}`,
      );
    } else {
      seenSuccessfulArtifactIds.set(uploadIndexArtifactId, "upload_index");
    }
    uploadIndexReceiptValid = indexReceiptOk;
  } else if (steps.upload_index?.outcome === "failure") {
    uploadIndexReceiptValid = false;
  }

  if (steps.end_ref?.outcome === "success") {
    if (timing?.endRef?.status !== "passed") {
      pushCrossCheck(
        `end_ref step succeeded but state timing.endRef.status is ${String(timing?.endRef?.status ?? "missing")}`,
      );
    }
  } else if (
    (steps.end_ref?.outcome === "failure" ||
      steps.end_ref?.outcome === "cancelled" ||
      steps.end_ref?.outcome === "skipped") &&
    timing?.endRef?.status === "passed"
  ) {
    pushCrossCheck(`end_ref step outcome (${steps.end_ref.outcome}) contradicts stale timing.endRef.status=passed`);
  }

  const cancelled =
    resolvedJobStatus === "cancelled" ||
    Object.values(steps).some(step => isPlainObject(step) && step.outcome === "cancelled");

  let refStart = "not-run";
  if (steps.start_ref?.outcome === "cancelled") {
    refStart = "cancelled";
  } else if (steps.start_ref?.outcome === "failure") {
    refStart = "failed";
  } else if (steps.start_ref?.outcome === "skipped") {
    refStart = "skipped";
  } else if (steps.start_ref?.outcome === "success") {
    refStart = timing?.startRef?.status === "passed" ? "passed" : timing?.startRef?.status ?? "unavailable";
  } else if (timing?.startRef?.status && timing.startRef.status !== "not-run") {
    refStart = timing.startRef.status;
  }

  const setupSteps = [steps.bootstrap_npm, steps.npm_ci, steps.install_chromium, steps.prepare].filter(Boolean);
  let setup = "not-run";
  if (setupSteps.some(step => step.outcome === "cancelled")) {
    setup = "cancelled";
  } else if (budget?.status === "setup-incomplete") {
    setup = "setup-incomplete";
  } else if (setupSteps.some(step => step.outcome === "failure") || budget?.status === "failed") {
    setup = "failed";
  } else if (setupSteps.length > 0 && setupSteps.every(step => step.outcome === "skipped")) {
    setup = "skipped";
  } else if (steps.prepare?.outcome === "success") {
    setup =
      budget?.status === "complete" && validExpectedIdentity && !budgetState.error && !timingState.error
        ? "complete"
        : "unverified";
  } else if (!steps.prepare && budget?.status === "complete" && validExpectedIdentity) {
    setup = "complete";
  }

  let browserStep =
    steps.browser?.outcome ??
    (timing?.phases?.browser?.exitCode === 0
      ? "success"
      : timing?.phases?.browser?.exitCode != null
        ? "failure"
        : "not-run");
  if (browserBlockedByBudget && (browserStep === "failure" || browserStep === "skipped")) {
    browserStep = "budget-incomplete";
  }

  const reportPhase = trustedReport ? trustedReport.reportPhase : null;
  const reportVerdict = trustedEvaluation
    ? trustedEvaluation.verdict
    : reportNeeded
      ? reportVerif.status
      : null;
  const testOutcome = trustedEvaluation
    ? trustedEvaluation.testOutcome
    : reportNeeded
      ? reportVerif.status
      : null;
  const runnerRefCheck = trustedReport
    ? trustedReport.outcomes.refCheck
    : reportNeeded
      ? reportVerif.status
      : null;

  let pack = "not-run";
  if (steps.pack?.outcome === "cancelled") {
    pack = "cancelled";
  } else if (steps.pack?.outcome === "skipped") {
    pack = "skipped";
  } else if (
    budget?.postBrowser?.pack?.status === "budget-incomplete" ||
    packMeta?.packStatus === "budget-incomplete"
  ) {
    pack = "budget-incomplete";
  } else if (
    packMeta?.packStatus === "insufficient-disk" ||
    packMeta?.packStatus === "scratch-check-unavailable"
  ) {
    pack = packMeta.packStatus;
  } else if (steps.pack?.outcome === "failure") {
    pack =
      verifiedManifest?.packComplete === true && packMeta?.part01BudgetStatus === "budget-incomplete"
        ? verifiedManifest.outcomes.pack
        : "failed";
  } else if (steps.pack?.outcome === "success") {
    pack = verifiedManifest?.outcomes?.pack ?? (manifestVerif.status === "unverified" ? "unverified" : "unavailable");
  } else if (verifiedManifest?.outcomes?.pack) {
    pack = verifiedManifest.outcomes.pack;
  }

  const slotSteps = diagnosticAllowedSlotKeys.map(k => steps[k]).filter(Boolean);
  let payloadUpload = "not-run";
  if (slotSteps.some(step => step.outcome === "cancelled")) {
    payloadUpload = "cancelled";
  } else if (slotSteps.some(step => step.outcome === "failure")) {
    const hasConfirmedUploadedPart =
      slotSteps.some(step => step.outcome === "success") ||
      (verifiedManifest?.parts?.some((p, idx) => {
        if (p.uploaded !== true) {
          return false;
        }
        const slotOutcome = steps[diagnosticAllowedSlotKeys[idx]]?.outcome;
        return slotOutcome !== "failure" && slotOutcome !== "cancelled" && slotOutcome !== "skipped";
      }) ??
        false);
    payloadUpload = hasConfirmedUploadedPart ? "incomplete" : "failed";
  } else if (
    budget?.postBrowser?.part_01?.status === "budget-incomplete" &&
    slotSteps.every(step => step.outcome === "skipped")
  ) {
    payloadUpload = "budget-incomplete";
  } else if (
    finalizeMeta?.indexReady === true &&
    finalizeMeta?.status === "success" &&
    verifiedManifest?.outcomes?.upload
  ) {
    payloadUpload = verifiedManifest.outcomes.upload;
  } else if (verifiedManifest?.outcomes?.upload && verifiedManifest.outcomes.upload !== "not-run") {
    payloadUpload = verifiedManifest.outcomes.upload;
  } else if (slotSteps.some(step => step.outcome === "success")) {
    payloadUpload = "incomplete";
  } else if (steps.part_01?.outcome === "skipped" && packMeta?.outputs?.upload_allowed === "false") {
    payloadUpload = "not-run";
  }

  let finalize = "not-run";
  if (steps.finalize?.outcome === "cancelled") {
    finalize = "cancelled";
  } else if (steps.finalize?.outcome === "skipped") {
    finalize = "skipped";
  } else if (finalizeMeta?.status === "budget-incomplete") {
    finalize = "budget-incomplete";
  } else if (steps.finalize?.outcome === "failure") {
    finalize = "failed";
  } else if (steps.finalize?.outcome === "success") {
    finalize =
      finalizeMeta?.status === "success" &&
      finalizeMeta?.indexReady === true &&
      manifestVerif.status === "verified-finalized"
        ? "success"
        : "unverified";
  } else if (finalizeMeta?.status) {
    finalize = finalizeMeta.status;
  }

  let indexUpload = steps.upload_index?.outcome ?? "not-run";
  if (
    indexUpload === "skipped" &&
    (budget?.postBrowser?.upload_index?.status === "budget-incomplete" ||
      finalizeMeta?.status === "budget-incomplete")
  ) {
    indexUpload = "budget-incomplete";
  }

  let refEnd = "not-run";
  if (steps.end_ref?.outcome === "cancelled") {
    refEnd = "cancelled";
  } else if (steps.end_ref?.outcome === "skipped") {
    refEnd = "skipped";
  } else if (timing?.endRef?.status === "budget-incomplete") {
    refEnd = "budget-incomplete";
  } else if (steps.end_ref?.outcome === "failure") {
    refEnd = "failed";
  } else if (steps.end_ref?.outcome === "success") {
    refEnd = timing?.endRef?.status === "passed" ? "passed" : timing?.endRef?.status ?? "unavailable";
  } else if (timing?.endRef?.status && timing.endRef.status !== "not-run") {
    refEnd = timing.endRef.status;
  }

  const outcomes = {
    refStart,
    setup,
    browserStep,
    reportPhase,
    reportVerdict,
    testOutcome,
    runnerRefCheck,
    pack,
    payloadUpload,
    finalize,
    indexUpload,
    refEnd,
  };

  const uploadSlots = {
    parts: partReceiptDiagnostics.map(diag => {
      const { slotKey, part, slotStep, stepArtifactId, stepDigest, stepReceiptValid, manifestArtifactId, manifestDigest, receiptMatched } =
        diag;
      let authorArtifactId = null;
      let authorDigest = null;
      if (receiptMatched === true) {
        authorArtifactId = manifestArtifactId;
        authorDigest = manifestDigest;
      } else if (receiptMatched === null && manifestVerif.status !== "verified-finalized" && stepReceiptValid) {
        authorArtifactId = stepArtifactId;
        authorDigest = stepDigest;
      } else if (receiptMatched === null && part?.receipt?.artifactId && part?.receipt?.digest) {
        authorArtifactId = part.receipt.artifactId;
        authorDigest = part.receipt.digest;
      }
      return {
        slot: slotKey,
        name: part?.name ?? (packMeta?.outputs?.[`${slotKey}_name`] || null),
        tier: part?.tier ?? (packMeta?.outputs?.[`${slotKey}_tier`] || null),
        sizeBytes: part?.size ?? null,
        stepOutcome: slotStep?.outcome ?? "not-run",
        budgetStatus: budget?.postBrowser?.[slotKey]?.status ?? null,
        uploadStatus: part?.uploadStatus ?? "not-uploaded",
        receiptMatched,
        stepArtifactId,
        stepDigest,
        manifestArtifactId,
        manifestDigest,
        artifactId: authorArtifactId,
        digest: authorDigest,
      };
    }),
    index: {
      name: verifiedManifest?.indexArtifact?.name ?? (packMeta?.outputs?.index_name || null),
      bytes: verifiedManifest ? manifestVerif.bytes : null,
      stepOutcome: indexUpload,
      budgetStatus:
        budget?.postBrowser?.upload_index?.status ?? finalizeMeta?.indexUploadBudgetStatus ?? null,
      receiptValid: uploadIndexReceiptValid,
      artifactId: uploadIndexReceiptSyntaxValid ? uploadIndexArtifactId : null,
      digest: uploadIndexReceiptSyntaxValid ? uploadIndexDigest : null,
      receiptEmbedded: false,
      note: "External workflow step output only (NOT embedded in manifest.json); M1 verifies independently via GitHub API",
    },
  };

  const firstResult =
    trustedReport && Array.isArray(trustedReport.results) && trustedReport.results.length > 0
      ? trustedReport.results[0]
      : null;
  const startRefMs = timing?.startRef?.durationMs ?? null;
  const bootstrapNpmMs = timing?.phases?.bootstrapNpm?.durationMs ?? null;
  const npmCiMs = timing?.phases?.npmCi?.durationMs ?? null;
  const installChromiumMs = timing?.phases?.installChromium?.durationMs ?? null;
  const prepareMs = timing?.phases?.prepare?.durationMs ?? null;
  const setupPhaseDurations = [startRefMs, bootstrapNpmMs, npmCiMs, installChromiumMs, prepareMs];
  const setupMeasuredTotalMs = setupPhaseDurations.every(v => typeof v === "number")
    ? setupPhaseDurations.reduce((a, b) => a + b, 0)
    : null;
  const firstUserStepToPrepareEndMs =
    typeof budget?.elapsedSinceJobStartMs === "number"
      ? budget.elapsedSinceJobStartMs
      : typeof budget?.setupElapsedMs === "number"
        ? budget.setupElapsedMs
        : null;
  const checkoutAndNodeMs = timing?.checkoutAndNodeEstimatedMs ?? null;
  const setupInterStepGapsMs =
    typeof firstUserStepToPrepareEndMs === "number" &&
    typeof checkoutAndNodeMs === "number" &&
    typeof setupMeasuredTotalMs === "number"
      ? Math.max(0, firstUserStepToPrepareEndMs - checkoutAndNodeMs - setupMeasuredTotalMs)
      : null;

  const browserStepWallMs = timing?.phases?.browser?.durationMs ?? null;
  const playwrightRunMs = trustedReport?.durationMs ?? null;
  const browserWrapperOverheadMs =
    typeof browserStepWallMs === "number" && typeof playwrightRunMs === "number"
      ? Math.max(0, Math.round(browserStepWallMs - playwrightRunMs))
      : null;

  const timings = {
    measured: {
      startRefMs,
      bootstrapNpmMs,
      npmCiMs,
      installChromiumMs,
      prepareMs,
      setupMeasuredTotalMs,
      firstUserStepToPrepareEndMs,
      browserStepWallMs,
      playwrightRunMs,
      caseDurationMs: firstResult?.durationMs ?? null,
      caseTimeoutMs: firstResult?.timeoutMs ?? null,
      beforeHooksMs: firstResult?.beforeHooksMs ?? null,
      afterHooksMs: firstResult?.afterHooksMs ?? null,
      workerCleanupMs: firstResult?.workerCleanupMs ?? null,
      packMs: timing?.phases?.pack?.durationMs ?? null,
      finalizeMs: timing?.phases?.finalize?.durationMs ?? null,
      endRefMs: timing?.endRef?.durationMs ?? null,
    },
    estimatedBySubtraction: {
      checkoutAndNodeMs,
      setupInterStepGapsMs,
      testBodyMs: firstResult?.testBodyMs ?? null,
      browserWrapperOverheadMs,
      payloadUploadWindowMs: timing?.payloadUploadEstimatedMs ?? null,
      indexUploadWindowMs: timing?.indexUploadEstimatedMs ?? null,
    },
    unmeasured: {
      runnerJobInitMs: null,
      wholeJobElapsedMs: null,
      aptVsChromiumDownloadSplitMs: null,
      downloadMs: null,
      restoreMs: null,
      actualZipBytes: null,
      osPeakDiskBytes: null,
      billingMinutes: null,
      freeTierQuotaRemaining: null,
    },
  };

  const uniquePackedOriginalBytes = verifiedManifest
    ? verifiedManifest.objects.reduce(
        (sum, obj) => sum + (typeof obj?.size === "number" && Number.isFinite(obj.size) ? obj.size : 0),
        0,
      )
    : null;

  const bytes = {
    observedFiles: verifiedManifest?.totals?.observedFiles ?? null,
    observedBytes: verifiedManifest?.totals?.observedBytes ?? null,
    packedFiles: verifiedManifest?.totals?.packedFiles ?? null,
    uniquePackedFiles: verifiedManifest?.totals?.uniquePackedFiles ?? null,
    packedOriginalBytes: verifiedManifest?.totals?.packedOriginalBytes ?? null,
    uniquePackedOriginalBytes,
    tier1PayloadBytes: verifiedManifest?.totals?.tier1PayloadBytes ?? null,
    payloadBytes: verifiedManifest?.totals?.payloadBytes ?? null,
    indexBytes: verifiedManifest ? manifestVerif.bytes : null,
    reservedTransportBytes: verifiedManifest?.totals?.reservedTransportBytes ?? null,
    maxActualZipTotalBytes:
      verifiedManifest?.totals?.maxActualZipTotalBytes ?? remoteProfileLimits.maxActualZipTotalBytes,
    actualZipBytes: null,
  };

  for (const src of [
    timing?.startRef?.error,
    budget?.error,
    ...(Array.isArray(packMeta?.errors) ? packMeta.errors : []),
    ...(Array.isArray(finalizeMeta?.errors) ? finalizeMeta.errors : []),
    ...(Array.isArray(verifiedManifest?.errors) ? verifiedManifest.errors : []),
    trustedReport?.outcomes?.refCheckError,
    timing?.endRef?.error,
  ]) {
    pushError(src);
  }

  const metadataVerification = {
    ok:
      (expectedIdentityVerif.status === "verified" || expectedIdentityVerif.status === "not-applicable") &&
      (reportVerif.status === "verified-finalized" ||
        reportVerif.status === "verified-provisional" ||
        reportVerif.status === "not-applicable") &&
      (manifestVerif.status === "verified-finalized" ||
        manifestVerif.status === "verified-pre-upload" ||
        manifestVerif.status === "not-applicable") &&
      crossCheckReasons.length === 0 &&
      !timingState.error &&
      !budgetState.error &&
      !packMetaState.error &&
      !finalizeMetaState.error &&
      !manifestState.error &&
      !expectedIdentityState.error,
    expectedIdentity: expectedIdentityVerif,
    report: reportVerif,
    manifest: manifestVerif,
    crossCheck: {
      ok: crossCheckReasons.length === 0,
      reasons: crossCheckReasons,
    },
    stateFiles: {
      timing: timingState.status,
      budget: budgetState.status,
      expectedIdentity: expectedIdentityState.status,
      packMeta: packMetaState.status,
      finalizeMeta: finalizeMetaState.status,
      manifest: manifestState.status,
    },
  };

  const notes = [
    "Diagnostic run only (acceptanceEligible=false); never promotes to Full CI or ci-readiness.",
    "Elapsed times from job_start (such as firstUserStepToPrepareEndMs) include inter-step gaps within that interval, while excluding unobserved pre-job_start runner initialization and post-summary teardown (wholeJobElapsedMs=null).",
    "Download/restore/actualZipBytes/OS peak disk/billing remain unmeasured here; index receipt is external workflow output (receiptEmbedded=false).",
    "Bounded best-effort budget control inside 19m operational envelope; hard cancel, runner stalls beyond 60s margin, or missing manifest.json does not guarantee verified remote salvage.",
  ];

  const overallHealthy =
    !cancelled &&
    resolvedJobStatus !== "failure" &&
    resolvedJobStatus !== "cancelled" &&
    (!summaryBudget || summaryBudget.allowed === true) &&
    budget?.browserGate?.allowed !== false &&
    metadataVerification.ok &&
    reportVerif.status === "verified-finalized" &&
    manifestVerif.status === "verified-finalized" &&
    outcomes.refStart === "passed" &&
    outcomes.setup === "complete" &&
    outcomes.browserStep === "success" &&
    outcomes.reportPhase === "finalized" &&
    outcomes.reportVerdict === "diagnostic-passed" &&
    outcomes.testOutcome === "passed" &&
    outcomes.runnerRefCheck === "passed" &&
    outcomes.pack === "complete" &&
    outcomes.payloadUpload === "complete" &&
    outcomes.finalize === "success" &&
    outcomes.indexUpload === "success" &&
    uploadSlots.index.receiptValid === true &&
    outcomes.refEnd === "passed" &&
    verifiedManifest?.uploadComplete === true &&
    verifiedManifest?.testComplete === true &&
    verifiedManifest?.packComplete === true &&
    !verifiedManifest?.budgetExceeded &&
    !verifiedManifest?.indexTruncated &&
    !verifiedManifest?.indexOverflow &&
    errors.length === 0;

  const mergedPostBrowser = {
    ...(isPlainObject(budget?.postBrowser) ? budget.postBrowser : {}),
    ...(summaryBudget ? { summary: summaryBudget } : {}),
  };

  return {
    schema: "ci-diagnostic-workflow-summary-v1",
    mode: "diagnostic-only",
    acceptanceEligible: false,
    jobStatus: resolvedJobStatus,
    cancelled,
    overallHealthy,
    caseSelector: resolvedCaseSelector,
    selectedId: validExpectedIdentity?.selectedIds?.[0] ?? null,
    selectionDigest: validExpectedIdentity?.selectionDigest ?? null,
    head: validExpectedIdentity?.head ?? env.REVIEWED_HEAD ?? null,
    base: validExpectedIdentity?.base ?? env.REVIEWED_BASE ?? null,
    runId: validExpectedIdentity?.runId ?? env.GITHUB_RUN_ID ?? null,
    runAttempt: validExpectedIdentity?.runAttempt ?? env.GITHUB_RUN_ATTEMPT ?? null,
    metadataVerification,
    outcomes,
    budget:
      budget || summaryBudget
        ? {
            status: budget?.status ?? null,
            browserAllowed: budget?.browserAllowed ?? null,
            setupElapsedMs: budget?.setupElapsedMs ?? null,
            remainingJobMs: budget?.remainingJobMs ?? null,
            requiredRemainingMs: budget?.requiredRemainingMs ?? null,
            headroomMs: budget?.headroomMs ?? null,
            reason: budget?.reason ?? null,
            setup:
              budget && budget.status !== undefined
                ? {
                    status: budget.status,
                    browserAllowed: budget.browserAllowed ?? null,
                    elapsedSinceJobStartMs: budget.elapsedSinceJobStartMs ?? budget.setupElapsedMs ?? null,
                    maxSetupBudgetMs: budget.maxSetupBudgetMs ?? null,
                    unobservedMarginMs: budget.unobservedMarginMs ?? null,
                    operationalJobBudgetMs: budget.operationalJobBudgetMs ?? null,
                    remainingOperationalMs: budget.remainingOperationalMs ?? budget.remainingJobMs ?? null,
                    requiredRemainingMs: budget.requiredRemainingMs ?? null,
                    headroomMs: budget.headroomMs ?? null,
                    clockBasis: budget.clockBasis ?? null,
                    reason: budget.reason ?? null,
                  }
                : null,
            browserGate: isPlainObject(budget?.browserGate) ? budget.browserGate : null,
            postBrowser: mergedPostBrowser,
            scratchGuard: isPlainObject(budget?.scratchGuard) ? budget.scratchGuard : null,
          }
        : null,
    uploadSlots,
    timings,
    bytes,
    diskSamples: timing?.diskSamples ?? {},
    errors,
    notes,
  };
}

function fmtMs(value) {
  return typeof value === "number" ? `${(value / 1000).toFixed(2)}s (${value}ms)` : "null (unmeasured)";
}

function fmtBytes(value) {
  return typeof value === "number" ? `${value} B` : "null (unmeasured)";
}

export function renderDiagnosticSummaryMarkdown(summary) {
  const o = summary.outcomes;
  const mv = summary.metadataVerification;
  const m = summary.timings.measured;
  const est = summary.timings.estimatedBySubtraction;
  const lines = [
    "## Diagnostic Workflow Summary (`diagnostic-only`, `acceptanceEligible: false`)",
    "",
    `- Job status: \`${summary.jobStatus}\` | Cancelled: \`${summary.cancelled}\` | Overall healthy: \`${summary.overallHealthy}\``,
    `- Case: \`${summary.caseSelector ?? "unknown"}\` | Selected ID: \`${summary.selectedId ?? "unresolved"}\``,
    `- Head / Base: \`${summary.head ?? "unknown"}\` / \`${summary.base ?? "unknown"}\``,
    "",
    "### Metadata Verification",
    `- Verified overall: \`${mv.ok}\` | expectedIdentity: \`${mv.expectedIdentity.status}\` | report: \`${mv.report.status}\` | manifest: \`${mv.manifest.status}\` (phase: \`${mv.manifest.phase ?? "null"}\`) | crossCheck: \`${mv.crossCheck.ok}\``,
    "",
    "### Phase Outcomes",
    "| Ref start | Setup | Browser step | Report verdict | Test | Runner ref | Pack | Payload upload | Finalize | Index upload | Ref end |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    `| \`${o.refStart}\` | \`${o.setup}\` | \`${o.browserStep}\` | \`${o.reportVerdict ?? "null"}\` | \`${o.testOutcome ?? "null"}\` | \`${o.runnerRefCheck ?? "null"}\` | \`${o.pack}\` | \`${o.payloadUpload}\` | \`${o.finalize}\` | \`${o.indexUpload}\` | \`${o.refEnd}\` |`,
    "",
    "### Timings (Measured vs Subtraction-Estimated vs Unmeasured)",
    "| Kind | Metric | Value |",
    "| --- | --- | --- |",
    `| Measured | start-ref | ${fmtMs(m.startRefMs)} |`,
    `| Measured | bootstrap-npm | ${fmtMs(m.bootstrapNpmMs)} |`,
    `| Measured | npm ci | ${fmtMs(m.npmCiMs)} |`,
    `| Measured | install chromium+deps | ${fmtMs(m.installChromiumMs)} |`,
    `| Measured | prepare | ${fmtMs(m.prepareMs)} |`,
    `| Measured | setup phases total (bracketed) | ${fmtMs(m.setupMeasuredTotalMs)} |`,
    `| Measured | first-user-step to prepare end (includes inter-step gaps; excludes runner init) | ${fmtMs(m.firstUserStepToPrepareEndMs)} |`,
    `| Measured | browser step wall | ${fmtMs(m.browserStepWallMs)} |`,
    `| Measured | Playwright total | ${fmtMs(m.playwrightRunMs)} |`,
    `| Measured | case total / beforeHooks / afterHooks / workerCleanup | ${fmtMs(m.caseDurationMs)} / ${fmtMs(m.beforeHooksMs)} / ${fmtMs(m.afterHooksMs)} / ${fmtMs(m.workerCleanupMs)} |`,
    `| Measured | pack / finalize / end-ref | ${fmtMs(m.packMs)} / ${fmtMs(m.finalizeMs)} / ${fmtMs(m.endRefMs)} |`,
    `| Est (subtraction) | checkout + node init | ${fmtMs(est.checkoutAndNodeMs)} |`,
    `| Est (subtraction) | setup inter-step gaps | ${fmtMs(est.setupInterStepGapsMs)} |`,
    `| Est (subtraction) | test body (total - before - after) | ${fmtMs(est.testBodyMs)} |`,
    `| Est (subtraction) | wrapper overhead (browser wall - Playwright) | ${fmtMs(est.browserWrapperOverheadMs)} |`,
    `| Est (subtraction) | payload upload window / index upload window | ${fmtMs(est.payloadUploadWindowMs)} / ${fmtMs(est.indexUploadWindowMs)} |`,
    "| Unmeasured | runner init / wholeJobElapsed / apt-vs-browser split / download / restore / actual ZIP / OS peak disk / billing / quota | `null` (external or uninstrumented) |",
    "",
    "### Post-Browser Budget & Scratch Guard",
    `- Setup clock basis: \`${summary.budget?.setup?.clockBasis ?? "unrecorded"}\` | Browser gate: \`${summary.budget?.browserGate?.status ?? "not-recorded"}\` | Post-browser gates: ${
      Object.keys(summary.budget?.postBrowser ?? {}).length > 0
        ? Object.entries(summary.budget.postBrowser)
            .map(([k, v]) => `\`${k}=${v?.status ?? "unknown"}\``)
            .join(", ")
        : "`none`"
    }`,
    `- Preflight scratch guard: \`${summary.budget?.scratchGuard?.status ?? "not-evaluated"}\`${
      summary.budget?.scratchGuard?.note ? ` (${summary.budget.scratchGuard.note})` : ""
    }`,
    "",
    "### Bounded Upload & Bytes",
    `- Observed: ${fmtBytes(summary.bytes.observedBytes)} | Packed original: ${fmtBytes(summary.bytes.packedOriginalBytes)} | Unique packed original: ${fmtBytes(summary.bytes.uniquePackedOriginalBytes)} | Unique packed files: ${summary.bytes.uniquePackedFiles ?? "null"} | Tier-1 payload: ${fmtBytes(summary.bytes.tier1PayloadBytes)} | Index: ${fmtBytes(summary.bytes.indexBytes)} | Reserved transport: ${fmtBytes(summary.bytes.reservedTransportBytes)} / limit < ${fmtBytes(summary.bytes.maxActualZipTotalBytes)} | Actual remote ZIP total: ${fmtBytes(summary.bytes.actualZipBytes)}`,
    ...summary.uploadSlots.parts.map(
      p => `- ${p.slot}: name=\`${p.name ?? ""}\`, step=\`${p.stepOutcome}\`, budget=\`${p.budgetStatus ?? "not-evaluated"}\`, status=\`${p.uploadStatus}\`, receiptMatched=\`${String(p.receiptMatched)}\`, size=${fmtBytes(p.sizeBytes)}, id=\`${p.artifactId ?? ""}\``,
    ),
    `- index: name=\`${summary.uploadSlots.index.name ?? ""}\`, step=\`${summary.uploadSlots.index.stepOutcome}\`, budget=\`${summary.uploadSlots.index.budgetStatus ?? "not-evaluated"}\`, receiptValid=\`${String(summary.uploadSlots.index.receiptValid)}\`, bytes=${fmtBytes(summary.uploadSlots.index.bytes)}, id=\`${summary.uploadSlots.index.artifactId ?? ""}\`, digest=\`${summary.uploadSlots.index.digest ?? ""}\`, receiptEmbedded=false`,
  ];
  if (summary.errors.length > 0) {
    lines.push("", "### Errors", ...summary.errors.map(err => `- ${err}`));
  }
  lines.push("", ...summary.notes.map(note => `> ${note}`), "");
  return lines.join("\n");
}

function parseCliOpts(args) {
  const opts = {};
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    const next = args[i + 1];
    const take = () => {
      if (next === undefined) throw new Error(`Missing value for ${flag}`);
      i++;
      return next;
    };
    if (flag === "--diag-root") opts.diagRoot = take();
    else if (flag === "--job-start-ms") opts.jobStartMs = take();
    else if (flag === "--case") opts.caseSelector = take();
    else if (flag === "--stage") opts.stage = take();
    else if (flag === "--phase") opts.phase = take();
    else if (flag === "--edge") opts.edge = take();
    else if (flag === "--exit-code") opts.exitCode = take();
    else if (flag === "--results-dir") opts.resultsDir = take();
    else if (flag === "--pack-dir") opts.packDir = take();
    else if (flag === "--expected-identity") opts.expectedIdentityPath = take();
    else if (flag === "--browser-outcome") opts.browserOutcome = take();
    else if (flag === "--upload-index-outcome") opts.uploadIndexOutcome = take();
    else if (flag === "--job-status") opts.jobStatus = take();
    else if (flag === "--now-ms") opts.nowMs = take();
    else if (flag === "--github-output") opts.githubOutputPath = take();
    else throw new Error(`Unknown workflow-action option: ${flag}`);
  }
  return opts;
}

export async function runWorkflowActionCli(argv, env = process.env) {
  const [command, ...rest] = argv;
  const opts = parseCliOpts(rest);
  const githubOutputPath = opts.githubOutputPath ?? env.GITHUB_OUTPUT;

  if (command === "start-ref") {
    const res = runStartRef({
      env,
      diagRoot: opts.diagRoot,
      jobStartMs: opts.jobStartMs,
      caseSelector: opts.caseSelector ?? env.DIAGNOSTIC_CASE_SELECTOR,
    });
    return { exitCode: res.exitCode, payload: { ok: res.ok, startRef: res.timing.startRef } };
  }
  if (command === "mark") {
    const timing = markPhase({
      env,
      diagRoot: opts.diagRoot,
      phase: opts.phase,
      edge: opts.edge,
      exitCode: opts.exitCode,
    });
    return { exitCode: 0, payload: { ok: true, phase: opts.phase, timing: timing.phases[opts.phase] } };
  }
  if (command === "prepare") {
    const res = runPrepare({
      env,
      diagRoot: opts.diagRoot,
      jobStartMs: opts.jobStartMs,
      caseSelector: opts.caseSelector ?? env.DIAGNOSTIC_CASE_SELECTOR,
      githubOutputPath,
    });
    return { exitCode: res.exitCode, payload: { ok: res.ok, budget: res.budget, error: res.error ?? null } };
  }
  if (command === "pack") {
    const res = await runPack({
      env,
      diagRoot: opts.diagRoot,
      jobStartMs: opts.jobStartMs,
      resultsDir: opts.resultsDir,
      packDir: opts.packDir,
      expectedIdentityPath: opts.expectedIdentityPath,
      githubOutputPath,
    });
    return { exitCode: res.exitCode, payload: { ok: res.ok, outputs: res.outputs, error: res.error ?? null } };
  }
  if (command === "gate") {
    const res = runStageGate({
      stage: opts.stage,
      env,
      diagRoot: opts.diagRoot,
      jobStartMs: opts.jobStartMs,
      githubOutputPath,
    });
    return { exitCode: res.exitCode, payload: { ok: res.ok, decision: res.decision, error: res.error ?? null } };
  }
  if (command === "finalize") {
    const res = await runFinalize({
      env,
      diagRoot: opts.diagRoot,
      jobStartMs: opts.jobStartMs,
      packDir: opts.packDir,
      expectedIdentityPath: opts.expectedIdentityPath,
      browserOutcome: opts.browserOutcome,
      githubOutputPath,
    });
    return {
      exitCode: res.exitCode,
      payload: { ok: res.ok, indexReady: res.indexReady, error: res.error ?? null },
    };
  }
  if (command === "end-ref") {
    const res = runEndRef({
      env,
      diagRoot: opts.diagRoot,
      jobStartMs: opts.jobStartMs,
      uploadIndexOutcome: opts.uploadIndexOutcome,
    });
    return { exitCode: res.exitCode, payload: { ok: res.ok, endRef: res.timing.endRef } };
  }
  if (command === "summary") {
    const summary = buildDiagnosticSummary({
      env,
      diagRoot: opts.diagRoot,
      jobStatus: opts.jobStatus,
      caseSelector: opts.caseSelector,
      nowMs: opts.nowMs,
    });
    if (env.GITHUB_STEP_SUMMARY) {
      appendFileSync(env.GITHUB_STEP_SUMMARY, renderDiagnosticSummaryMarkdown(summary), "utf8");
    }
    const failClosed = summary.jobStatus === "success" && !summary.overallHealthy;
    return { exitCode: failClosed ? 1 : 0, payload: summary };
  }

  throw new Error("Usage: workflow-action.mjs <start-ref|mark|prepare|pack|gate|finalize|end-ref|summary> ...");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await runWorkflowActionCli(process.argv.slice(2));
    console.log(JSON.stringify(result.payload, null, 2));
    if (result.exitCode !== 0) {
      process.exitCode = result.exitCode;
    }
  } catch (error) {
    console.error(error?.message ?? String(error));
    process.exitCode = 1;
  }
}
