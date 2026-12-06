import {
  appendFileSync,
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
  assertIndependentExpectedIdentityPath,
  assertSafeToken,
  hasControlChar,
  isPlainObject,
  validateExpectedIdentity,
  verifyRemoteGitRef,
} from "./identity.mjs";
import { diagnosticReportFileName, loadDiagnosticReport } from "./reporter.mjs";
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
export const diagnosticPostBrowserReserveMs = 3 * 60 * 1000;
export const diagnosticMaxSetupBudgetMs =
  (diagnosticJobTimeoutMinutes - diagnosticBrowserStepTimeoutMinutes) * 60 * 1000 -
  diagnosticPostBrowserReserveMs;
export const diagnosticMaxUploadSlots = remoteProfileLimits.maxParts;
export const diagnosticAllowedSlotKeys = Object.freeze(["part_01", "part_02", "part_03"]);

const trackedPhases = new Set(["bootstrapNpm", "npmCi", "installChromium", "browser"]);
const outputKeyPattern = /^[A-Za-z_][A-Za-z0-9_]*$/;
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

export function evaluateSetupBudget({
  jobStartMs,
  nowMs = Date.now(),
  jobTimeoutMs = diagnosticJobTimeoutMinutes * 60 * 1000,
  browserStepTimeoutMs = diagnosticBrowserStepTimeoutMinutes * 60 * 1000,
  postBrowserReserveMs = diagnosticPostBrowserReserveMs,
} = {}) {
  const start = parsePositiveTimestampMs(jobStartMs, "jobStartMs");
  const now = parsePositiveTimestampMs(nowMs, "nowMs");
  const jobBudget = parsePositiveTimestampMs(jobTimeoutMs, "jobTimeoutMs");
  const browserBudget = parsePositiveTimestampMs(browserStepTimeoutMs, "browserStepTimeoutMs");
  const reserve = parsePositiveTimestampMs(postBrowserReserveMs, "postBrowserReserveMs");

  const requiredRemainingMs = browserBudget + reserve;
  if (jobBudget <= requiredRemainingMs) {
    throw new Error(
      `Invalid budget configuration: jobTimeoutMs (${jobBudget}) must exceed browserStepTimeoutMs + postBrowserReserveMs (${requiredRemainingMs})`,
    );
  }
  if (now < start - 1000) {
    throw new Error(`Invalid clock reading: nowMs (${now}) precedes jobStartMs (${start})`);
  }

  const setupElapsedMs = Math.max(0, now - start);
  const maxSetupBudgetMs = jobBudget - requiredRemainingMs;
  const remainingJobMs = Math.max(0, jobBudget - setupElapsedMs);
  const headroomMs = remainingJobMs - requiredRemainingMs;
  const allowed = remainingJobMs >= requiredRemainingMs;
  const status = allowed ? "complete" : "setup-incomplete";
  const reason = allowed
    ? null
    : `Setup elapsed ${setupElapsedMs}ms leaves ${remainingJobMs}ms remaining in ${jobBudget}ms job budget, below required ${requiredRemainingMs}ms (${browserBudget}ms browser step + ${reserve}ms post-browser finalization reserve)`;

  return {
    allowed,
    status,
    jobStartMs: start,
    nowMs: now,
    jobTimeoutMs: jobBudget,
    browserStepTimeoutMs: browserBudget,
    postBrowserReserveMs: reserve,
    maxSetupBudgetMs,
    requiredRemainingMs,
    setupElapsedMs,
    remainingJobMs,
    headroomMs,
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

export function verifyExactUploadSlots(packDir, manifest, outputs, { cwd = process.cwd() } = {}) {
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
  browserStepTimeoutMs = diagnosticBrowserStepTimeoutMinutes * 60 * 1000,
  postBrowserReserveMs = diagnosticPostBrowserReserveMs,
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
    browserStepTimeoutMs,
    postBrowserReserveMs,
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
      browserStepTimeoutMs,
      postBrowserReserveMs,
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

    const budgetRecord = { ...postBudget, browserAllowed: true, error: null };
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
      browserStepTimeoutMs,
      postBrowserReserveMs,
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
} = {}) {
  const startedAtMs = Date.now();
  const root = resolveDiagRoot(diagRoot, env);
  const paths = statePaths(root);
  const resolvedResults = resolve(resultsDir ?? paths.resultsDir);
  const resolvedPack = resolve(packDir ?? paths.packDir);
  const resolvedExpectedPath = resolve(expectedIdentityPath ?? paths.expectedIdentityFile);

  const timing = loadOrInitTiming(root);
  timing.phases.pack.startedAtMs = startedAtMs;

  try {
    assertIndependentExpectedIdentityPath(resolvedExpectedPath, resolvedResults);
    assertIndependentExpectedIdentityPath(resolvedExpectedPath, resolvedPack);
    const expectedIdentity = validateExpectedIdentity(
      JSON.parse(readFileSync(resolvedExpectedPath, "utf8")),
      { requiredExecutionType: "remote" },
    );

    const packed = await packDiagnosticEvidence(resolvedResults, resolvedPack, expectedIdentity, { limits });
    const slotCheck = verifyExactUploadSlots(resolvedPack, packed.manifest, packed.outputs, { cwd });
    const endedAtMs = Math.max(startedAtMs, Date.now());

    timing.phases.pack.endedAtMs = endedAtMs;
    timing.phases.pack.durationMs = Math.max(0, endedAtMs - startedAtMs);
    const packOk = packed.manifest.packComplete === true && packed.manifest.errors.length === 0;
    timing.phases.pack.exitCode = packOk ? 0 : 1;
    const disk = sampleFilesystemDisk(root);
    if (disk) timing.diskSamples.pack = disk;
    writeJsonAtomic(paths.timingFile, timing);

    const meta = {
      packStatus: packed.manifest.outcomes.pack,
      packComplete: packed.manifest.packComplete,
      uploadAllowed: packed.manifest.uploadAllowed,
      indexBytes: packed.indexBytes,
      indexSha256: packed.indexSha256,
      totals: packed.manifest.totals,
      outputs: packed.outputs,
      slotCheck,
      errors: packed.manifest.errors,
    };
    writeJsonAtomic(paths.packMetaFile, meta);

    writeGithubOutputs(githubOutputPath, {
      ...packed.outputs,
      pack_complete: String(packed.manifest.packComplete),
      pack_status: packed.manifest.outcomes.pack,
    });

    return {
      ok: packOk,
      exitCode: packOk ? 0 : 1,
      manifest: packed.manifest,
      outputs: packed.outputs,
      indexPath: packed.indexPath,
      indexBytes: packed.indexBytes,
      indexSha256: packed.indexSha256,
    };
  } catch (error) {
    const msg = sanitizeSingleLineError(error, "Diagnostic evidence pack failed");
    const endedAtMs = Math.max(startedAtMs, Date.now());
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

export async function runFinalize({
  env = process.env,
  diagRoot,
  packDir,
  expectedIdentityPath,
  browserOutcome,
  stepsObj,
  githubOutputPath,
  limits,
} = {}) {
  const startedAtMs = Date.now();
  const root = resolveDiagRoot(diagRoot, env);
  const paths = statePaths(root);
  const resolvedPack = resolve(packDir ?? paths.packDir);
  const resolvedExpectedPath = resolve(expectedIdentityPath ?? paths.expectedIdentityFile);

  const timing = loadOrInitTiming(root);
  timing.phases.finalize.startedAtMs = startedAtMs;

  try {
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

    const endedAtMs = Math.max(startedAtMs, Date.now());
    timing.phases.finalize.endedAtMs = endedAtMs;
    timing.phases.finalize.durationMs = Math.max(0, endedAtMs - startedAtMs);
    timing.phases.finalize.exitCode = result.ok ? 0 : 1;
    const disk = sampleFilesystemDisk(root);
    if (disk) timing.diskSamples.finalize = disk;
    writeJsonAtomic(paths.timingFile, timing);

    const finalizeMeta = {
      status: result.ok ? "success" : "failed",
      ok: result.ok,
      indexReady: true,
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
    });

    return {
      ok: result.ok,
      exitCode: result.ok ? 0 : 1,
      indexReady: true,
      result,
    };
  } catch (error) {
    const msg = sanitizeSingleLineError(error, "Diagnostic finalize failed");
    const endedAtMs = Math.max(startedAtMs, Date.now());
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
      errors: [msg],
    });
    writeGithubOutputs(githubOutputPath, {
      index_ready: "false",
      finalize_ok: "false",
      upload_complete: "false",
      test_complete: "false",
      pack_complete: "false",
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
} = {}) {
  const startedAtMs = Date.now();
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
    verifyRemoteGitRef({
      env,
      cwd,
      workflowPath: diagnosticWorkflowPath,
      allowLocalRemote,
    });
    const endedAtMs = Math.max(startedAtMs, Date.now());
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
    const endedAtMs = Math.max(startedAtMs, Date.now());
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
} = {}) {
  const root = resolveDiagRoot(diagRoot, env);
  const paths = statePaths(root);
  const steps = stepsObj !== undefined ? stepsObj : JSON.parse(env.STEPS_JSON || "{}");
  const resolvedJobStatus = jobStatus ?? env.JOB_STATUS ?? "unknown";
  const resolvedCaseSelector = caseSelector ?? env.DIAGNOSTIC_CASE_SELECTOR ?? null;

  const timing = readJsonIfExists(paths.timingFile).data;
  const budget = readJsonIfExists(paths.budgetFile).data;
  const expectedIdentity = readJsonIfExists(paths.expectedIdentityFile).data;
  const packMeta = readJsonIfExists(paths.packMetaFile).data;
  const finalizeMeta = readJsonIfExists(paths.finalizeMetaFile).data;
  const manifest = readJsonIfExists(join(paths.packDir, "manifest.json")).data;

  let report = null;
  if (existsSync(join(paths.resultsDir, diagnosticReportFileName))) {
    try {
      report = loadDiagnosticReport(paths.resultsDir, {
        expectedIdentity: expectedIdentity ?? undefined,
        requiredExecutionType: "remote",
        verifyStoredVerdict: false,
      });
    } catch {
      report = readJsonIfExists(join(paths.resultsDir, diagnosticReportFileName)).data;
    }
  }

  const cancelled =
    resolvedJobStatus === "cancelled" ||
    Object.values(steps).some(step => isPlainObject(step) && step.outcome === "cancelled");

  const refStart =
    steps.start_ref?.outcome === "cancelled"
      ? "cancelled"
      : timing?.startRef?.status && timing.startRef.status !== "not-run"
        ? timing.startRef.status
        : steps.start_ref?.outcome === "success"
          ? "passed"
          : steps.start_ref?.outcome === "failure"
            ? "failed"
            : "not-run";

  const setupSteps = [steps.bootstrap_npm, steps.npm_ci, steps.install_chromium, steps.prepare].filter(Boolean);
  let setup = "not-run";
  if (budget?.status === "setup-incomplete") {
    setup = "setup-incomplete";
  } else if (setupSteps.some(step => step.outcome === "cancelled")) {
    setup = "cancelled";
  } else if (setupSteps.some(step => step.outcome === "failure") || budget?.status === "failed") {
    setup = "failed";
  } else if (budget?.status === "complete" && (steps.prepare?.outcome === "success" || !steps.prepare)) {
    setup = "complete";
  }

  const browserStep =
    steps.browser?.outcome ??
    (timing?.phases?.browser?.exitCode === 0
      ? "success"
      : timing?.phases?.browser?.exitCode != null
        ? "failure"
        : "not-run");

  const reportPhase = report?.reportPhase ?? manifest?.reportSummary?.reportPhase ?? null;
  const reportVerdict = report?.verdict ?? manifest?.reportSummary?.verdict ?? null;
  const testOutcome = report?.outcomes?.test ?? manifest?.outcomes?.test ?? null;
  const runnerRefCheck = report?.outcomes?.refCheck ?? manifest?.outcomes?.refCheck ?? null;

  const pack =
    steps.pack?.outcome === "cancelled"
      ? "cancelled"
      : manifest?.outcomes?.pack ??
        packMeta?.packStatus ??
        (steps.pack?.outcome === "failure"
          ? "failed"
          : steps.pack?.outcome === "success"
            ? "complete"
            : steps.pack?.outcome ?? "not-run");

  const slotSteps = diagnosticAllowedSlotKeys.map(k => steps[k]).filter(Boolean);
  let payloadUpload = "not-run";
  if (slotSteps.some(step => step.outcome === "cancelled")) {
    payloadUpload = "cancelled";
  } else if (finalizeMeta?.indexReady === true && finalizeMeta?.outcomes?.upload) {
    payloadUpload = finalizeMeta.outcomes.upload;
  } else if (manifest?.outcomes?.upload && manifest.outcomes.upload !== "not-run") {
    payloadUpload = manifest.outcomes.upload;
  } else if (slotSteps.some(step => step.outcome === "failure")) {
    payloadUpload = slotSteps.some(step => step.outcome === "success") ? "incomplete" : "failed";
  } else if (slotSteps.some(step => step.outcome === "success")) {
    payloadUpload = "incomplete";
  } else if (steps.part_01?.outcome === "skipped" && packMeta?.outputs?.upload_allowed === "false") {
    payloadUpload = "not-run";
  }

  const finalize =
    steps.finalize?.outcome === "cancelled"
      ? "cancelled"
      : finalizeMeta?.status ?? steps.finalize?.outcome ?? "not-run";

  const indexUpload = steps.upload_index?.outcome ?? "not-run";

  const refEnd =
    steps.end_ref?.outcome === "cancelled"
      ? "cancelled"
      : timing?.endRef?.status && timing.endRef.status !== "not-run"
        ? timing.endRef.status
        : steps.end_ref?.outcome === "failure"
          ? "failed"
          : steps.end_ref?.outcome ?? "not-run";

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
    parts: diagnosticAllowedSlotKeys.map((slotKey, idx) => {
      const part = manifest?.parts?.[idx] ?? null;
      const step = steps[slotKey] ?? null;
      return {
        slot: slotKey,
        name: part?.name ?? (packMeta?.outputs?.[`${slotKey}_name`] || null),
        tier: part?.tier ?? (packMeta?.outputs?.[`${slotKey}_tier`] || null),
        sizeBytes: part?.size ?? null,
        stepOutcome: step?.outcome ?? "not-run",
        uploadStatus: part?.uploadStatus ?? "not-uploaded",
        artifactId: part?.receipt?.artifactId ?? step?.outputs?.["artifact-id"] ?? null,
        digest: part?.receipt?.digest ?? step?.outputs?.["artifact-digest"] ?? null,
      };
    }),
    index: {
      name: manifest?.indexArtifact?.name ?? (packMeta?.outputs?.index_name || null),
      bytes: finalizeMeta?.indexBytes ?? packMeta?.indexBytes ?? null,
      stepOutcome: indexUpload,
      receiptEmbedded: false,
    },
  };

  const firstResult = Array.isArray(report?.results) && report.results.length > 0 ? report.results[0] : null;
  const startRefMs = timing?.startRef?.durationMs ?? null;
  const bootstrapNpmMs = timing?.phases?.bootstrapNpm?.durationMs ?? null;
  const npmCiMs = timing?.phases?.npmCi?.durationMs ?? null;
  const installChromiumMs = timing?.phases?.installChromium?.durationMs ?? null;
  const prepareMs = timing?.phases?.prepare?.durationMs ?? null;
  const setupPhaseDurations = [startRefMs, bootstrapNpmMs, npmCiMs, installChromiumMs, prepareMs];
  const setupMeasuredTotalMs = setupPhaseDurations.every(v => typeof v === "number")
    ? setupPhaseDurations.reduce((a, b) => a + b, 0)
    : null;
  const browserStepWallMs = timing?.phases?.browser?.durationMs ?? null;
  const playwrightRunMs = report?.durationMs ?? null;
  const browserWrapperOverheadMs =
    typeof browserStepWallMs === "number" && typeof playwrightRunMs === "number"
      ? Math.max(0, Math.round(browserStepWallMs - playwrightRunMs))
      : null;

  const timings = {
    measured: {
      startRefMs: timing?.startRef?.durationMs ?? null,
      bootstrapNpmMs,
      npmCiMs,
      installChromiumMs,
      prepareMs,
      setupMeasuredTotalMs,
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
      checkoutAndNodeMs: timing?.checkoutAndNodeEstimatedMs ?? null,
      setupElapsedSinceJobStartMs: budget?.setupElapsedMs ?? null,
      testBodyMs: firstResult?.testBodyMs ?? null,
      browserWrapperOverheadMs,
      payloadUploadWindowMs: timing?.payloadUploadEstimatedMs ?? null,
      indexUploadWindowMs: timing?.indexUploadEstimatedMs ?? null,
    },
    unmeasured: {
      runnerJobInitMs: null,
      aptVsChromiumDownloadSplitMs: null,
      downloadMs: null,
      restoreMs: null,
      actualZipBytes: null,
      osPeakDiskBytes: null,
      billingMinutes: null,
      freeTierQuotaRemaining: null,
    },
  };

  const bytes = {
    observedBytes: manifest?.totals?.observedBytes ?? packMeta?.totals?.observedBytes ?? null,
    packedOriginalBytes: manifest?.totals?.packedOriginalBytes ?? packMeta?.totals?.packedOriginalBytes ?? null,
    tier1PayloadBytes: manifest?.totals?.tier1PayloadBytes ?? packMeta?.totals?.tier1PayloadBytes ?? null,
    payloadBytes: manifest?.totals?.payloadBytes ?? packMeta?.totals?.payloadBytes ?? null,
    indexBytes: finalizeMeta?.indexBytes ?? packMeta?.indexBytes ?? null,
    reservedTransportBytes:
      manifest?.totals?.reservedTransportBytes ?? packMeta?.totals?.reservedTransportBytes ?? null,
    maxActualZipTotalBytes:
      manifest?.totals?.maxActualZipTotalBytes ?? remoteProfileLimits.maxActualZipTotalBytes,
    actualZipBytes: null,
  };

  const errors = [];
  for (const src of [
    timing?.startRef?.error,
    budget?.error,
    ...(packMeta?.errors ?? []),
    ...(finalizeMeta?.errors ?? []),
    ...(manifest?.errors ?? []),
    report?.outcomes?.refCheckError,
    timing?.endRef?.error,
  ]) {
    if (typeof src === "string" && src && !errors.includes(src)) {
      errors.push(src);
    }
  }

  const notes = [
    "Diagnostic run only (acceptanceEligible=false); never promotes to Full CI or ci-readiness.",
    "Subtraction estimates are marked explicitly; download/restore/actualZipBytes/OS peak disk/billing remain unmeasured here.",
    "Hard cancel or missing/un-uploaded manifest.json does not guarantee verified remote salvage.",
  ];

  const overallHealthy =
    !cancelled &&
    resolvedJobStatus !== "failure" &&
    resolvedJobStatus !== "cancelled" &&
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
    outcomes.refEnd === "passed" &&
    manifest?.uploadComplete === true &&
    manifest?.testComplete === true &&
    manifest?.packComplete === true &&
    !manifest?.budgetExceeded &&
    !manifest?.indexTruncated &&
    !manifest?.indexOverflow &&
    errors.length === 0;

  return {
    schema: "ci-diagnostic-workflow-summary-v1",
    mode: "diagnostic-only",
    acceptanceEligible: false,
    jobStatus: resolvedJobStatus,
    cancelled,
    overallHealthy,
    caseSelector: resolvedCaseSelector,
    selectedId: expectedIdentity?.selectedIds?.[0] ?? null,
    selectionDigest: expectedIdentity?.selectionDigest ?? null,
    head: expectedIdentity?.head ?? env.REVIEWED_HEAD ?? null,
    base: expectedIdentity?.base ?? env.REVIEWED_BASE ?? null,
    runId: expectedIdentity?.runId ?? env.GITHUB_RUN_ID ?? null,
    runAttempt: expectedIdentity?.runAttempt ?? env.GITHUB_RUN_ATTEMPT ?? null,
    outcomes,
    budget: budget
      ? {
          status: budget.status,
          browserAllowed: budget.browserAllowed,
          setupElapsedMs: budget.setupElapsedMs,
          remainingJobMs: budget.remainingJobMs,
          requiredRemainingMs: budget.requiredRemainingMs,
          headroomMs: budget.headroomMs,
          reason: budget.reason,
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
  const m = summary.timings.measured;
  const est = summary.timings.estimatedBySubtraction;
  const lines = [
    "## Diagnostic Workflow Summary (`diagnostic-only`, `acceptanceEligible: false`)",
    "",
    `- Job status: \`${summary.jobStatus}\` | Cancelled: \`${summary.cancelled}\` | Overall healthy: \`${summary.overallHealthy}\``,
    `- Case: \`${summary.caseSelector ?? "unknown"}\` | Selected ID: \`${summary.selectedId ?? "unresolved"}\``,
    `- Head / Base: \`${summary.head ?? "unknown"}\` / \`${summary.base ?? "unknown"}\``,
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
    `| Measured | setup phases total | ${fmtMs(m.setupMeasuredTotalMs)} |`,
    `| Measured | browser step wall | ${fmtMs(m.browserStepWallMs)} |`,
    `| Measured | Playwright total | ${fmtMs(m.playwrightRunMs)} |`,
    `| Measured | case total / beforeHooks / afterHooks / workerCleanup | ${fmtMs(m.caseDurationMs)} / ${fmtMs(m.beforeHooksMs)} / ${fmtMs(m.afterHooksMs)} / ${fmtMs(m.workerCleanupMs)} |`,
    `| Measured | pack / finalize / end-ref | ${fmtMs(m.packMs)} / ${fmtMs(m.finalizeMs)} / ${fmtMs(m.endRefMs)} |`,
    `| Est (subtraction) | checkout + node init | ${fmtMs(est.checkoutAndNodeMs)} |`,
    `| Est (subtraction) | setup elapsed since job start | ${fmtMs(est.setupElapsedSinceJobStartMs)} |`,
    `| Est (subtraction) | test body (total - before - after) | ${fmtMs(est.testBodyMs)} |`,
    `| Est (subtraction) | wrapper overhead (browser wall - Playwright) | ${fmtMs(est.browserWrapperOverheadMs)} |`,
    `| Est (subtraction) | payload upload window / index upload window | ${fmtMs(est.payloadUploadWindowMs)} / ${fmtMs(est.indexUploadWindowMs)} |`,
    "| Unmeasured | runner init / apt-vs-browser split / download / restore / actual ZIP / OS peak disk / billing / quota | `null` (external or uninstrumented) |",
    "",
    "### Bounded Upload & Bytes",
    `- Observed: ${fmtBytes(summary.bytes.observedBytes)} | Packed original: ${fmtBytes(summary.bytes.packedOriginalBytes)} | Tier-1 payload: ${fmtBytes(summary.bytes.tier1PayloadBytes)} | Index: ${fmtBytes(summary.bytes.indexBytes)} | Reserved transport: ${fmtBytes(summary.bytes.reservedTransportBytes)} / limit < ${fmtBytes(summary.bytes.maxActualZipTotalBytes)} | Actual remote ZIP total: ${fmtBytes(summary.bytes.actualZipBytes)}`,
    ...summary.uploadSlots.parts.map(
      p => `- ${p.slot}: name=\`${p.name ?? ""}\`, step=\`${p.stepOutcome}\`, status=\`${p.uploadStatus}\`, size=${fmtBytes(p.sizeBytes)}, id=\`${p.artifactId ?? ""}\``,
    ),
    `- index: name=\`${summary.uploadSlots.index.name ?? ""}\`, step=\`${summary.uploadSlots.index.stepOutcome}\`, bytes=${fmtBytes(summary.uploadSlots.index.bytes)}, receiptEmbedded=false`,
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
    else if (flag === "--phase") opts.phase = take();
    else if (flag === "--edge") opts.edge = take();
    else if (flag === "--exit-code") opts.exitCode = take();
    else if (flag === "--results-dir") opts.resultsDir = take();
    else if (flag === "--pack-dir") opts.packDir = take();
    else if (flag === "--expected-identity") opts.expectedIdentityPath = take();
    else if (flag === "--browser-outcome") opts.browserOutcome = take();
    else if (flag === "--upload-index-outcome") opts.uploadIndexOutcome = take();
    else if (flag === "--job-status") opts.jobStatus = take();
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
      resultsDir: opts.resultsDir,
      packDir: opts.packDir,
      expectedIdentityPath: opts.expectedIdentityPath,
      githubOutputPath,
    });
    return { exitCode: res.exitCode, payload: { ok: res.ok, outputs: res.outputs, error: res.error ?? null } };
  }
  if (command === "finalize") {
    const res = await runFinalize({
      env,
      diagRoot: opts.diagRoot,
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
    });
    if (env.GITHUB_STEP_SUMMARY) {
      appendFileSync(env.GITHUB_STEP_SUMMARY, renderDiagnosticSummaryMarkdown(summary), "utf8");
    }
    const failClosed = summary.jobStatus === "success" && !summary.overallHealthy;
    return { exitCode: failClosed ? 1 : 0, payload: summary };
  }

  throw new Error("Usage: workflow-action.mjs <start-ref|mark|prepare|pack|finalize|end-ref|summary> ...");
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
