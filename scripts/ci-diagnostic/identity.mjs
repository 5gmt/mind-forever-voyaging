import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { isSha, targetBranch } from "../ci-reviewed-ref.mjs";

export const diagnosticIdentitySchema = "ci-diagnostic-identity-v1";
export const diagnosticMode = "diagnostic-only";
export const diagnosticProvenanceFileName = "ci-diagnostic-provenance.json";
export const maxPartHeaderIdentityBytes = 2048;

export const executionTypes = new Set(["local", "remote"]);
export const selectorModes = new Set(["case", "group", "mixed"]);
export const forbiddenRemoteWorkflowPaths = new Set([
  ".github/workflows/ci.yml",
  ".github/workflows/ci-fast.yml",
]);

export const traceTierSpecs = Object.freeze({
  tier1: Object.freeze({
    traceTier: "tier1",
    packPolicy: "tier1-only",
    playwrightTrace: "off",
    remoteAllowed: true,
  }),
  "tier2-lite": Object.freeze({
    traceTier: "tier2-lite",
    packPolicy: "tier1+bounded",
    playwrightTrace: Object.freeze({
      mode: "retain-on-failure",
      screenshots: false,
      snapshots: false,
      sources: true,
      attachments: false,
    }),
    remoteAllowed: false,
  }),
  "tier2-screens": Object.freeze({
    traceTier: "tier2-screens",
    packPolicy: "tier1+bounded",
    playwrightTrace: Object.freeze({
      mode: "retain-on-failure",
      screenshots: true,
      snapshots: false,
      sources: true,
      attachments: false,
    }),
    remoteAllowed: false,
  }),
});

export const requiredIdentityKeys = Object.freeze([
  "schema",
  "mode",
  "acceptanceEligible",
  "repository",
  "head",
  "base",
  "actualCheckout",
  "baseIncluded",
  "worktreeDirty",
  "dirtyOptIn",
  "executionType",
  "runId",
  "runAttempt",
  "workflowRef",
  "workflowPath",
  "selectorMode",
  "selectedIds",
  "selectionCount",
  "selectionDigest",
  "traceTier",
  "packPolicy",
]);

export const requiredPartHeaderIdentityKeys = Object.freeze(
  requiredIdentityKeys.filter(key => key !== "selectedIds"),
);

const sha256HexPattern = /^[a-f0-9]{64}$/;
const repositoryPattern = /^[\w.-]+\/[\w.-]+$/;
const remoteRunIdPattern = /^[1-9]\d*$/;
const localRunIdPattern = /^local-[a-z0-9][a-z0-9._-]{0,63}$/;
const runAttemptPattern = /^[1-9]\d*$/;
const workflowPathPattern = /^\.github\/workflows\/[A-Za-z0-9._-]+\.ya?ml$/;

export function isPlainObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function hasControlChar(value) {
  if (typeof value !== "string") return true;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export function assertSafeToken(value, label) {
  if (typeof value !== "string" || !value.trim() || value.trim() !== value || hasControlChar(value)) {
    throw new Error(`Invalid ${label}: must be a non-empty trimmed string without control characters`);
  }
  return value;
}

export function resolveTraceTierSpec(traceTier) {
  if (typeof traceTier !== "string" || !Object.hasOwn(traceTierSpecs, traceTier)) {
    throw new Error(`Unknown diagnostic traceTier: ${String(traceTier)}`);
  }
  return traceTierSpecs[traceTier];
}

export function validateSelectedIds(selectedIds) {
  if (!Array.isArray(selectedIds) || selectedIds.length === 0) {
    throw new Error("Diagnostic identity requires non-empty selectedIds array");
  }
  const seen = new Set();
  for (let i = 0; i < selectedIds.length; i++) {
    const id = assertSafeToken(selectedIds[i], `selectedIds[${i}]`);
    if (seen.has(id)) {
      throw new Error(`Duplicate diagnostic selectedId: ${id}`);
    }
    seen.add(id);
  }
  return selectedIds;
}

export function computeSelectionDigest(selectedIds) {
  validateSelectedIds(selectedIds);
  const canonical = JSON.stringify([...selectedIds].sort());
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

function assertExactKeys(obj, expectedKeys, label) {
  if (!isPlainObject(obj)) {
    throw new Error(`${label} must be a plain object`);
  }
  const actualKeys = Object.keys(obj);
  const expectedSet = new Set(expectedKeys);
  for (const key of expectedKeys) {
    if (!Object.hasOwn(obj, key)) {
      throw new Error(`${label} missing required key: ${key}`);
    }
  }
  for (const key of actualKeys) {
    if (!expectedSet.has(key)) {
      throw new Error(`${label} contains unexpected key: ${key}`);
    }
  }
}

function assertStrictSha(value, label) {
  if (typeof value !== "string" || !isSha(value)) {
    throw new Error(`${label} must be a full 40-character lowercase non-zero SHA`);
  }
}

export function assertValidWorkflowRef(workflowRef, label = "workflowRef") {
  assertSafeToken(workflowRef, label);
  if (!workflowRef.startsWith("refs/heads/")) {
    throw new Error(`${label} must start with refs/heads/`);
  }
  const branch = workflowRef.slice("refs/heads/".length);
  if (!branch || branch.startsWith("/") || branch.endsWith("/") || branch.includes("//") ||
      branch.includes("..") || /\s/.test(branch)) {
    throw new Error(`Invalid branch in ${label}: ${workflowRef}`);
  }
  return workflowRef;
}

export function assertValidRemoteWorkflowPath(workflowPath, label = "workflowPath") {
  assertSafeToken(workflowPath, label);
  if (!workflowPathPattern.test(workflowPath)) {
    throw new Error(`Invalid ${label}: must match .github/workflows/<file>.yml`);
  }
  if (forbiddenRemoteWorkflowPaths.has(workflowPath)) {
    throw new Error(`Forbidden ${label}: diagnostic execution cannot masquerade as ${workflowPath}`);
  }
  return workflowPath;
}

const githubWorkflowRefPattern = /^([\w.-]+\/[\w.-]+)\/(\.github\/workflows\/[A-Za-z0-9._-]+\.ya?ml)@(refs\/heads\/[^\s@]+)$/;

export function parseGitHubWorkflowRef(workflowRefEnv) {
  assertSafeToken(workflowRefEnv, "GITHUB_WORKFLOW_REF");
  const match = githubWorkflowRefPattern.exec(workflowRefEnv);
  if (!match) {
    throw new Error(
      `Invalid GITHUB_WORKFLOW_REF: expected <owner>/<repo>/.github/workflows/<file>.yml@refs/heads/<branch>, got ${workflowRefEnv}`,
    );
  }
  const [, repository, workflowPath, workflowRef] = match;
  if (!repositoryPattern.test(repository)) {
    throw new Error(`Invalid repository in GITHUB_WORKFLOW_REF: ${repository}`);
  }
  assertValidRemoteWorkflowPath(workflowPath, "GITHUB_WORKFLOW_REF workflowPath");
  assertValidWorkflowRef(workflowRef, "GITHUB_WORKFLOW_REF workflowRef");
  return { repository, workflowPath, workflowRef };
}

export function extractGitHubActionsContext(env = process.env) {
  if (env?.GITHUB_ACTIONS !== "true") {
    throw new Error("Remote diagnostic context requires GITHUB_ACTIONS=true");
  }
  if (env.GITHUB_EVENT_NAME !== "workflow_dispatch") {
    throw new Error(`Remote diagnostic context requires GITHUB_EVENT_NAME=workflow_dispatch (got ${String(env.GITHUB_EVENT_NAME)})`);
  }
  const repository = env.GITHUB_REPOSITORY;
  if (typeof repository !== "string" || !repositoryPattern.test(repository)) {
    throw new Error(`Invalid GITHUB_REPOSITORY in remote context: ${String(repository)}`);
  }
  const githubSha = env.GITHUB_SHA;
  const reviewedHead = env.REVIEWED_HEAD;
  const reviewedBase = env.REVIEWED_BASE;
  assertStrictSha(githubSha, "GITHUB_SHA");
  assertStrictSha(reviewedHead, "REVIEWED_HEAD");
  assertStrictSha(reviewedBase, "REVIEWED_BASE");
  if (reviewedHead !== githubSha) {
    throw new Error(`REVIEWED_HEAD (${reviewedHead}) does not match GITHUB_SHA (${githubSha})`);
  }
  const workflowRef = assertValidWorkflowRef(env.GITHUB_REF, "GITHUB_REF");
  const parsedWorkflowRef = parseGitHubWorkflowRef(env.GITHUB_WORKFLOW_REF);
  if (parsedWorkflowRef.repository !== repository) {
    throw new Error(
      `GITHUB_WORKFLOW_REF repository (${parsedWorkflowRef.repository}) does not match GITHUB_REPOSITORY (${repository})`,
    );
  }
  if (parsedWorkflowRef.workflowRef !== workflowRef) {
    throw new Error(
      `GITHUB_WORKFLOW_REF ref (${parsedWorkflowRef.workflowRef}) does not match GITHUB_REF (${workflowRef})`,
    );
  }
  if (env.DIAGNOSTIC_WORKFLOW_PATH !== undefined && env.DIAGNOSTIC_WORKFLOW_PATH !== parsedWorkflowRef.workflowPath) {
    throw new Error(
      `DIAGNOSTIC_WORKFLOW_PATH (${String(env.DIAGNOSTIC_WORKFLOW_PATH)}) does not match GITHUB_WORKFLOW_REF (${parsedWorkflowRef.workflowPath})`,
    );
  }
  const runId = env.GITHUB_RUN_ID;
  const runAttempt = env.GITHUB_RUN_ATTEMPT;
  if (typeof runId !== "string" || !remoteRunIdPattern.test(runId)) {
    throw new Error(`Invalid GITHUB_RUN_ID in remote context: ${String(runId)}`);
  }
  if (typeof runAttempt !== "string" || !runAttemptPattern.test(runAttempt)) {
    throw new Error(`Invalid GITHUB_RUN_ATTEMPT in remote context: ${String(runAttempt)}`);
  }
  return {
    event: "workflow_dispatch",
    repository,
    githubSha,
    reviewedHead,
    reviewedBase,
    workflowRef,
    workflowPath: parsedWorkflowRef.workflowPath,
    runId,
    runAttempt,
  };
}

export function assertOriginMatchesRepository(originUrl, repository, { allowLocalRemote = false } = {}) {
  assertSafeToken(originUrl, "originUrl");
  if (typeof repository !== "string" || !repositoryPattern.test(repository)) {
    throw new Error(`Invalid repository for origin check: ${String(repository)}`);
  }
  const allowedRemoteUrls = new Set([
    `https://github.com/${repository}`,
    `https://github.com/${repository}.git`,
    `git@github.com:${repository}.git`,
    `ssh://git@github.com/${repository}.git`,
  ]);
  if (allowedRemoteUrls.has(originUrl)) {
    return originUrl;
  }
  const hasNetworkOrScheme = /^(?:[a-z][a-z0-9+.-]*:\/\/|git@)/i.test(originUrl);
  if (allowLocalRemote && !hasNetworkOrScheme) {
    return originUrl;
  }
  throw new Error(`Git origin (${originUrl}) does not match expected repository ${repository}`);
}

function validateCommonIdentityFields(identity, label) {
  if (identity.schema !== diagnosticIdentitySchema) {
    throw new Error(`${label}.schema must equal ${diagnosticIdentitySchema}`);
  }
  if (identity.mode !== diagnosticMode) {
    throw new Error(`${label}.mode must equal ${diagnosticMode}`);
  }
  if (identity.acceptanceEligible !== false) {
    throw new Error(`${label}.acceptanceEligible must strictly be false`);
  }
  if (typeof identity.repository !== "string" || !repositoryPattern.test(identity.repository)) {
    throw new Error(`${label}.repository must match owner/repo`);
  }
  assertStrictSha(identity.head, `${label}.head`);
  assertStrictSha(identity.base, `${label}.base`);
  assertStrictSha(identity.actualCheckout, `${label}.actualCheckout`);
  if (identity.actualCheckout !== identity.head) {
    throw new Error(`${label}.actualCheckout (${identity.actualCheckout}) must equal head (${identity.head})`);
  }
  for (const flag of ["baseIncluded", "worktreeDirty", "dirtyOptIn"]) {
    if (typeof identity[flag] !== "boolean") {
      throw new Error(`${label}.${flag} must be a boolean`);
    }
  }
  if (typeof identity.executionType !== "string" || !executionTypes.has(identity.executionType)) {
    throw new Error(`${label}.executionType must be 'local' or 'remote'`);
  }
  if (typeof identity.runAttempt !== "string" || !runAttemptPattern.test(identity.runAttempt)) {
    throw new Error(`${label}.runAttempt must be a positive integer string`);
  }
  if (typeof identity.selectorMode !== "string" || !selectorModes.has(identity.selectorMode)) {
    throw new Error(`${label}.selectorMode must be 'case', 'group', or 'mixed'`);
  }

  const tierSpec = resolveTraceTierSpec(identity.traceTier);
  if (typeof identity.packPolicy !== "string" || identity.packPolicy !== tierSpec.packPolicy) {
    throw new Error(
      `${label}.packPolicy (${String(identity.packPolicy)}) does not match traceTier ${identity.traceTier} (expected ${tierSpec.packPolicy})`,
    );
  }

  if (identity.executionType === "remote") {
    if (identity.worktreeDirty !== false) {
      throw new Error(`${label}: remote diagnostic execution requires clean checkout (worktreeDirty=false)`);
    }
    if (identity.dirtyOptIn !== false) {
      throw new Error(`${label}: remote diagnostic execution forbids dirtyOptIn=true`);
    }
    if (identity.baseIncluded !== true) {
      throw new Error(`${label}: remote diagnostic execution requires baseIncluded=true`);
    }
    if (!tierSpec.remoteAllowed) {
      throw new Error(`${label}: remote diagnostic execution initially allows only tier1 (got ${identity.traceTier})`);
    }
    if (identity.selectorMode !== "case") {
      throw new Error(`${label}: remote diagnostic execution initially allows only single-case selectorMode (got ${identity.selectorMode})`);
    }
    if (identity.selectionCount !== 1) {
      throw new Error(`${label}: remote diagnostic execution initially requires selectionCount=1 (got ${String(identity.selectionCount)})`);
    }
    if (typeof identity.runId !== "string" || !remoteRunIdPattern.test(identity.runId)) {
      throw new Error(`${label}.runId for remote execution must be a positive numeric string`);
    }
    assertValidWorkflowRef(identity.workflowRef, `${label}.workflowRef`);
    assertValidRemoteWorkflowPath(identity.workflowPath, `${label}.workflowPath`);
  } else {
    if (typeof identity.runId !== "string" || !localRunIdPattern.test(identity.runId)) {
      throw new Error(`${label}.runId for local execution must match local-<token> (cannot spoof remote numeric runId)`);
    }
    if (identity.workflowRef !== null) {
      throw new Error(`${label}.workflowRef must be null for local execution`);
    }
    if (identity.workflowPath !== null) {
      throw new Error(`${label}.workflowPath must be null for local execution`);
    }
    if (identity.worktreeDirty === true && identity.dirtyOptIn !== true) {
      throw new Error(`${label}: dirty local diagnostic run requires explicit dirtyOptIn=true`);
    }
  }
}

export function validateDiagnosticIdentity(identity, label = "identity") {
  assertExactKeys(identity, requiredIdentityKeys, label);
  validateCommonIdentityFields(identity, label);
  validateSelectedIds(identity.selectedIds);
  if (!Number.isSafeInteger(identity.selectionCount) || identity.selectionCount !== identity.selectedIds.length) {
    throw new Error(`${label}.selectionCount must equal selectedIds.length`);
  }
  if (typeof identity.selectionDigest !== "string" || !sha256HexPattern.test(identity.selectionDigest)) {
    throw new Error(`${label}.selectionDigest must be a 64-character lowercase SHA-256 hex digest`);
  }
  const expectedDigest = computeSelectionDigest(identity.selectedIds);
  if (identity.selectionDigest !== expectedDigest) {
    throw new Error(`${label}.selectionDigest mismatch (expected ${expectedDigest}, got ${identity.selectionDigest})`);
  }
  return identity;
}

export function validateExpectedIdentity(expected, { requiredExecutionType } = {}) {
  validateDiagnosticIdentity(expected, "expectedIdentity");
  if (requiredExecutionType !== undefined) {
    if (typeof requiredExecutionType !== "string" || !executionTypes.has(requiredExecutionType)) {
      throw new Error(`Invalid requiredExecutionType: ${String(requiredExecutionType)}`);
    }
    if (expected.executionType !== requiredExecutionType) {
      throw new Error(
        `expectedIdentity.executionType (${expected.executionType}) does not match required ${requiredExecutionType}`,
      );
    }
  }
  return expected;
}

export function assertIdentityMatchesExpected(actual, expected, { requiredExecutionType } = {}) {
  validateExpectedIdentity(expected, { requiredExecutionType });
  validateDiagnosticIdentity(actual, "actualIdentity");
  if (requiredExecutionType !== undefined && actual.executionType !== requiredExecutionType) {
    throw new Error(
      `actualIdentity.executionType (${actual.executionType}) does not match required ${requiredExecutionType}`,
    );
  }
  for (const key of requiredIdentityKeys) {
    if (key === "selectedIds") {
      const actualSorted = [...actual.selectedIds].sort();
      const expectedSorted = [...expected.selectedIds].sort();
      if (!isDeepStrictEqual(actualSorted, expectedSorted)) {
        throw new Error("Identity mismatch: selectedIds");
      }
      continue;
    }
    if (actual[key] !== expected[key]) {
      throw new Error(`Identity mismatch on ${key}: expected ${JSON.stringify(expected[key])}, got ${JSON.stringify(actual[key])}`);
    }
  }
  return true;
}

function isSameOrContainedPath(candidatePath, rootPath) {
  const rel = relative(rootPath, candidatePath);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function deepestExistingRealpath(targetPath) {
  const resolved = resolve(targetPath);
  const missingSegments = [];
  let cursor = resolved;
  while (true) {
    try {
      const real = realpathSync(cursor);
      return missingSegments.length ? join(real, ...missingSegments.reverse()) : real;
    } catch {
      const parent = dirname(cursor);
      if (parent === cursor) return resolved;
      missingSegments.push(basename(cursor));
      cursor = parent;
    }
  }
}

export function assertIndependentExpectedIdentityPath(expectedPath, artifactRoot) {
  assertSafeToken(expectedPath, "expectedIdentityPath");
  assertSafeToken(artifactRoot, "artifactRoot");
  const resolvedExpected = resolve(expectedPath);
  const resolvedRoot = resolve(artifactRoot);
  if (isSameOrContainedPath(resolvedExpected, resolvedRoot)) {
    throw new Error(
      `Expected identity path (${resolvedExpected}) must be independent of artifact directory (${resolvedRoot})`,
    );
  }
  const realExpected = deepestExistingRealpath(resolvedExpected);
  const realRoot = deepestExistingRealpath(resolvedRoot);
  if (isSameOrContainedPath(realExpected, realRoot)) {
    throw new Error(
      `Expected identity realpath (${realExpected}) must be independent of artifact directory (${realRoot})`,
    );
  }
}

export function loadDiagnosticProvenance(dirOrFile) {
  assertSafeToken(dirOrFile, "provenancePath");
  const resolved = resolve(dirOrFile);
  let targetPath = resolved;
  const stat = lstatSync(resolved);
  if (stat.isDirectory()) {
    targetPath = join(resolved, diagnosticProvenanceFileName);
    lstatSync(targetPath);
  } else if (!stat.isFile()) {
    throw new Error(`Diagnostic provenance path is not a regular file: ${targetPath}`);
  }
  if (!lstatSync(targetPath).isFile()) {
    throw new Error(`Diagnostic provenance path is not a regular file: ${targetPath}`);
  }
  const raw = readFileSync(targetPath, "utf8");
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Corrupt diagnostic provenance JSON at ${targetPath}: ${error.message}`);
  }
  return validateDiagnosticIdentity(parsed, "provenance");
}

export function buildPartHeaderIdentity(identity) {
  validateDiagnosticIdentity(identity, "identity");
  const headerIdentity = {};
  for (const key of requiredPartHeaderIdentityKeys) {
    headerIdentity[key] = identity[key];
  }
  const serializedBytes = Buffer.byteLength(JSON.stringify(headerIdentity), "utf8");
  if (serializedBytes > maxPartHeaderIdentityBytes) {
    throw new Error(`Part header identity exceeds ${maxPartHeaderIdentityBytes} bytes (${serializedBytes} bytes)`);
  }
  return headerIdentity;
}

export function validatePartHeaderIdentity(headerIdentity, label = "partHeaderIdentity") {
  assertExactKeys(headerIdentity, requiredPartHeaderIdentityKeys, label);
  validateCommonIdentityFields(headerIdentity, label);
  if (!Number.isSafeInteger(headerIdentity.selectionCount) || headerIdentity.selectionCount < 1) {
    throw new Error(`${label}.selectionCount must be a positive safe integer`);
  }
  if (typeof headerIdentity.selectionDigest !== "string" || !sha256HexPattern.test(headerIdentity.selectionDigest)) {
    throw new Error(`${label}.selectionDigest must be a 64-character lowercase SHA-256 hex digest`);
  }
  const serializedBytes = Buffer.byteLength(JSON.stringify(headerIdentity), "utf8");
  if (serializedBytes > maxPartHeaderIdentityBytes) {
    throw new Error(`${label} exceeds ${maxPartHeaderIdentityBytes} bytes (${serializedBytes} bytes)`);
  }
  return headerIdentity;
}

export function assertPartHeaderIdentityMatches(headerIdentity, fullExpectedIdentity, { requiredExecutionType } = {}) {
  validatePartHeaderIdentity(headerIdentity, "partHeaderIdentity");
  validateExpectedIdentity(fullExpectedIdentity, { requiredExecutionType });
  if (requiredExecutionType !== undefined && headerIdentity.executionType !== requiredExecutionType) {
    throw new Error(
      `partHeaderIdentity.executionType (${headerIdentity.executionType}) does not match required ${requiredExecutionType}`,
    );
  }
  const expectedHeader = buildPartHeaderIdentity(fullExpectedIdentity);
  for (const key of requiredPartHeaderIdentityKeys) {
    if (headerIdentity[key] !== expectedHeader[key]) {
      throw new Error(
        `Part header identity mismatch on ${key}: expected ${JSON.stringify(expectedHeader[key])}, got ${JSON.stringify(headerIdentity[key])}`,
      );
    }
  }
  return true;
}

export function inspectGitState({ cwd = process.cwd(), requestedBase } = {}) {
  const git = (...args) =>
    execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const actualHead = git("rev-parse", "HEAD");
  let base = requestedBase;
  if (!base) {
    try {
      base = git("rev-parse", `origin/${targetBranch}`);
    } catch {
      base = git("rev-parse", targetBranch);
    }
  }
  let baseIncluded = false;
  if (typeof base === "string" && isSha(base) && isSha(actualHead)) {
    try {
      git("merge-base", "--is-ancestor", base, actualHead);
      baseIncluded = true;
    } catch {
      baseIncluded = false;
    }
  }
  const porcelain = execFileSync("git", ["status", "--porcelain"], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return {
    actualHead,
    base,
    baseIncluded,
    worktreeDirty: porcelain.trim().length > 0,
  };
}

export function assertDiagnosticRemoteRef({
  event,
  head,
  base,
  actualCheckout,
  currentHead,
  currentBase,
  baseIncluded,
  worktreeDirty,
  workflowRef,
  workflowPath,
}) {
  if (event !== "workflow_dispatch") {
    throw new Error("Remote diagnostic execution requires workflow_dispatch");
  }
  assertStrictSha(head, "head");
  assertStrictSha(base, "base");
  assertStrictSha(actualCheckout, "actualCheckout");
  assertStrictSha(currentHead, "currentHead");
  assertStrictSha(currentBase, "currentBase");
  if (actualCheckout !== head || currentHead !== head) {
    throw new Error("Diagnostic head changed or does not match checked out commit");
  }
  if (currentBase !== base || baseIncluded !== true) {
    throw new Error("Diagnostic base changed or is not an ancestor of head");
  }
  if (worktreeDirty !== false) {
    throw new Error("Remote diagnostic execution requires a clean git worktree");
  }
  assertValidWorkflowRef(workflowRef, "workflowRef");
  assertValidRemoteWorkflowPath(workflowPath, "workflowPath");
}

export function verifyRemoteGitRef({
  env = process.env,
  cwd = process.cwd(),
  head,
  base,
  repository,
  runId,
  runAttempt,
  workflowRef,
  workflowPath,
  allowLocalRemote = false,
} = {}) {
  const actions = extractGitHubActionsContext(env);
  if (head !== undefined && head !== actions.reviewedHead) {
    throw new Error(`Requested remote head (${String(head)}) does not match Actions context (${actions.reviewedHead})`);
  }
  if (base !== undefined && base !== actions.reviewedBase) {
    throw new Error(`Requested remote base (${String(base)}) does not match Actions context (${actions.reviewedBase})`);
  }
  if (repository !== undefined && repository !== actions.repository) {
    throw new Error(`Requested repository (${String(repository)}) does not match Actions context (${actions.repository})`);
  }
  if (runId !== undefined && String(runId) !== actions.runId) {
    throw new Error(`Requested runId (${String(runId)}) does not match Actions context (${actions.runId})`);
  }
  if (runAttempt !== undefined && String(runAttempt) !== actions.runAttempt) {
    throw new Error(`Requested runAttempt (${String(runAttempt)}) does not match Actions context (${actions.runAttempt})`);
  }
  if (workflowRef !== undefined && workflowRef !== actions.workflowRef) {
    throw new Error(`Requested workflowRef (${String(workflowRef)}) does not match Actions context (${actions.workflowRef})`);
  }
  if (workflowPath !== undefined && workflowPath !== actions.workflowPath) {
    throw new Error(`Requested workflowPath (${String(workflowPath)}) does not match Actions context (${actions.workflowPath})`);
  }

  const git = (...args) =>
    execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const originUrl = git("remote", "get-url", "origin");
  assertOriginMatchesRepository(originUrl, actions.repository, { allowLocalRemote });

  const remoteSha = ref => git("ls-remote", "--exit-code", "origin", ref).split(/\s+/)[0];
  const gitState = inspectGitState({ cwd, requestedBase: actions.reviewedBase });

  assertDiagnosticRemoteRef({
    event: actions.event,
    head: actions.reviewedHead,
    base: actions.reviewedBase,
    actualCheckout: gitState.actualHead,
    currentHead: remoteSha(actions.workflowRef),
    currentBase: remoteSha(`refs/heads/${targetBranch}`),
    baseIncluded: gitState.baseIncluded,
    worktreeDirty: gitState.worktreeDirty,
    workflowRef: actions.workflowRef,
    workflowPath: actions.workflowPath,
  });

  return { ...gitState, actions };
}

export function generateLocalRunId() {
  return `local-${Date.now()}-${process.pid}-${randomBytes(4).toString("hex")}`;
}
