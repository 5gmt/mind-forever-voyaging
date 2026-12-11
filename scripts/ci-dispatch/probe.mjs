#!/usr/bin/env node
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isSha } from "../ci-reviewed-ref.mjs";
import {
  EXPECTED_API_BASE_URL,
  EXPECTED_API_VERSION,
  isPositiveSafeInteger,
  loadPolicyFromFile,
  parseStrictJson,
  sha256Hex,
} from "./contract.mjs";
import {
  createDisabledLedger,
  parseLedgerJson,
  serializeLedger,
} from "./state.mjs";
import {
  classifySafeErrorReason,
  createGitHubDispatchClient,
} from "./github.mjs";
import { verifyTrustedCheckout } from "./cli.mjs";

export const EXPECTED_PROBE_WORKFLOW_PATH = ".github/workflows/ci-dispatch-probe.yml";
export const FIXTURE_STATE_BRANCH = "ci-dispatch-probe-158";
export const FIXTURE_STATE_REF = `refs/heads/${FIXTURE_STATE_BRANCH}`;
export const FIXTURE_STATE_FILE = "dispatch-ledger.json";

// Fixed read-only permission-probe targets (historical merged CI-control PR #160 & its Full run).
// These are read-only API fixtures only, never automatic-dispatch candidates.
export const READ_PROBE_PR = 160;
export const READ_PROBE_BASE_SHA = "7632f8e94564eca70bbb7feac4b6b02f1f27c6df";
export const READ_PROBE_HEAD_SHA = "e03bd602d1a7d3d15bbba3668780b6df2815f365";
export const READ_PROBE_REVIEW_ID = 6294280866;
export const READ_PROBE_FULL_RUN_ID = 48726702144;
export const READ_PROBE_FULL_RUN_ATTEMPT = 1;

export const MAX_MUTATION_REQUESTS = 12;
export const MAX_GET_REQUESTS = 128;
export const PROBE_OPERATIONAL_BUDGET_MS = 90_000;
export const PROBE_PER_REQUEST_TIMEOUT_MS = 12_000;
export const DEFAULT_PROBE_MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
export const MAX_MUTATION_RESPONSE_BYTES = 1024 * 1024;
const MAX_STREAM_CANCEL_WAIT_MS = 250;
const DECIMAL_INT_RE = /^[1-9][0-9]{0,15}$/;
const KNOWN_HTTP_METHODS = new Set(["GET", "POST", "PATCH", "PUT", "DELETE", "HEAD", "OPTIONS"]);

function parsePositiveDecimalEnv(value) {
  if (typeof value !== "string" || !DECIMAL_INT_RE.test(value)) return null;
  const n = Number(value);
  return isPositiveSafeInteger(n) ? n : null;
}

function sanitizeShaOrNull(value) {
  return isSha(value) ? value : null;
}

function sanitizeAuditMethod(rawMethod) {
  const upper = String(rawMethod ?? "GET").toUpperCase();
  return KNOWN_HTTP_METHODS.has(upper) ? upper : "OTHER";
}

function assertExactKeys(obj, expectedKeys) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return false;
  const keys = Object.keys(obj);
  if (keys.length !== expectedKeys.length) return false;
  for (const k of expectedKeys) {
    if (!Object.prototype.hasOwnProperty.call(obj, k)) return false;
  }
  return true;
}

function makeGuardError(code, message, extra = {}) {
  const err = new Error(message);
  err.reasonCode = code;
  Object.assign(err, extra);
  return err;
}

function toAbortError(signal, fallbackCode, fallbackMessage) {
  const reason = signal?.reason;
  if (reason instanceof Error) {
    if (!reason.reasonCode) reason.reasonCode = fallbackCode;
    if (reason.timedOut === undefined) reason.timedOut = true;
    return reason;
  }
  return makeGuardError(fallbackCode, fallbackMessage, { timedOut: true });
}

/**
 * Reads a Fetch Response body under an active AbortSignal and hard byte cap so
 * delayed headers, stalled streams, or oversized payloads cannot escape the
 * probe's per-request or absolute operational deadline.
 */
export async function readProbeResponseBounded(response, maxBytes, signal, { onOverflow = null } = {}) {
  if (signal?.aborted) {
    throw toAbortError(signal, "request-timeout", "Probe request aborted before body read");
  }

  const raceAbort = promise => new Promise((resolvePromise, rejectPromise) => {
    const onAbort = () => {
      rejectPromise(toAbortError(signal, "request-timeout", "Probe request timed out during body read"));
    };
    if (signal?.aborted) return onAbort();
    signal?.addEventListener("abort", onAbort, { once: true });
    promise.then(
      val => { signal?.removeEventListener("abort", onAbort); resolvePromise(val); },
      err => { signal?.removeEventListener("abort", onAbort); rejectPromise(err); },
    );
  });

  if (response?.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await raceAbort(reader.read());
        if (done) break;
        const buf = Buffer.from(value);
        total += buf.byteLength;
        if (total > maxBytes) {
          if (typeof onOverflow === "function") {
            try { onOverflow(); } catch { /* Best-effort abort notification. */ }
          }
          let cancelTimer = null;
          try {
            const cancelDone = Promise.resolve().then(() => reader.cancel()).catch(() => {});
            const cancelCap = new Promise(resolveCap => {
              cancelTimer = setTimeout(resolveCap, MAX_STREAM_CANCEL_WAIT_MS);
            });
            await raceAbort(Promise.race([cancelDone, cancelCap])).catch(() => {});
          } finally {
            if (cancelTimer !== null) clearTimeout(cancelTimer);
          }
          throw makeGuardError("response-body-limit-exceeded", `Probe response body exceeded maximum ${maxBytes} bytes`, {
            bodyLimitExceeded: true,
          });
        }
        chunks.push(buf);
      }
      return Buffer.concat(chunks, total).toString("utf8");
    } catch (error) {
      if (!error?.bodyLimitExceeded) {
        // Best-effort bounded stream cancel when aborted/timed out so stalled streams are torn down promptly.
        let cancelTimer = null;
        try {
          const cancelDone = Promise.resolve().then(() => reader.cancel()).catch(() => {});
          const cancelCap = new Promise(resolveCap => {
            cancelTimer = setTimeout(resolveCap, MAX_STREAM_CANCEL_WAIT_MS);
          });
          await Promise.race([cancelDone, cancelCap]);
        } finally {
          if (cancelTimer !== null) clearTimeout(cancelTimer);
        }
      }
      throw error;
    } finally {
      try { reader.releaseLock(); } catch { /* Lock already released. */ }
    }
  }

  const text = await raceAbort(response.text());
  if (Buffer.byteLength(text, "utf8") > maxBytes) {
    if (typeof onOverflow === "function") {
      try { onOverflow(); } catch { /* Best-effort abort notification. */ }
    }
    throw makeGuardError("response-body-limit-exceeded", `Probe response body exceeded maximum ${maxBytes} bytes`, {
      bodyLimitExceeded: true,
    });
  }
  return text;
}

/**
 * Builds the isolated fixture policy from the trusted production policy without
 * modifying `.github/ci-dispatch-policy.json` on disk. Only `state_branch` is
 * replaced with the fixed probe fixture branch.
 */
export function buildFixturePolicy(productionPolicy) {
  const fixturePolicy = {
    ...structuredClone(productionPolicy),
    state_branch: FIXTURE_STATE_BRANCH,
    state_file: FIXTURE_STATE_FILE,
  };
  const fixturePolicyDigest = sha256Hex(Buffer.from(JSON.stringify(fixturePolicy), "utf8"));
  return { fixturePolicy, fixturePolicyDigest };
}

/**
 * Strictly validates the GitHub Actions workflow_dispatch environment for the
 * isolated C1-4 API probe. Requires attempt === 1 before any mutation.
 */
export function validateProbeEnvironment({ env, productionPolicy }) {
  if (!env || typeof env !== "object") {
    return { ok: false, code: "missing-actions-env", reason: "Workflow environment is missing" };
  }
  if (env.GITHUB_ACTIONS !== "true") {
    return { ok: false, code: "not-github-actions", reason: "Probe must run inside GitHub Actions" };
  }
  if (env.GITHUB_EVENT_NAME !== "workflow_dispatch") {
    return { ok: false, code: "unexpected-event-name", reason: "Probe accepts workflow_dispatch events only" };
  }
  if (env.GITHUB_REPOSITORY !== productionPolicy.repository) {
    return { ok: false, code: "env-repository-mismatch", reason: "GITHUB_REPOSITORY does not match policy" };
  }
  if (env.GITHUB_REPOSITORY_ID !== String(productionPolicy.repository_id)) {
    return { ok: false, code: "env-repository-id-mismatch", reason: "GITHUB_REPOSITORY_ID does not match policy" };
  }
  const expectedRef = `refs/heads/${productionPolicy.target_branch}`;
  if (env.GITHUB_REF !== expectedRef) {
    return { ok: false, code: "env-ref-mismatch", reason: "GITHUB_REF does not match trusted default target branch" };
  }
  const expectedWorkflowRef = `${productionPolicy.repository}/${EXPECTED_PROBE_WORKFLOW_PATH}@${expectedRef}`;
  if (env.GITHUB_WORKFLOW_REF !== expectedWorkflowRef) {
    return { ok: false, code: "env-workflow-ref-mismatch", reason: "GITHUB_WORKFLOW_REF does not match trusted default-branch probe workflow" };
  }
  const trustedDefaultSha = env.GITHUB_SHA;
  if (!isSha(trustedDefaultSha)) {
    return { ok: false, code: "env-sha-invalid", reason: "GITHUB_SHA is missing or invalid" };
  }
  const workflowSha = env.GITHUB_WORKFLOW_SHA;
  if (!isSha(workflowSha)) {
    return { ok: false, code: "env-workflow-sha-invalid", reason: "GITHUB_WORKFLOW_SHA is missing or invalid" };
  }
  if (workflowSha !== trustedDefaultSha) {
    return { ok: false, code: "env-workflow-sha-mismatch", reason: "GITHUB_WORKFLOW_SHA does not match GITHUB_SHA" };
  }
  const expectedSourceSha = env.EXPECTED_SOURCE_SHA;
  if (!isSha(expectedSourceSha)) {
    return { ok: false, code: "expected-source-sha-invalid", reason: "expected_source_sha input is missing or invalid" };
  }
  if (expectedSourceSha !== trustedDefaultSha) {
    return { ok: false, code: "expected-source-sha-mismatch", reason: "expected_source_sha input does not match trusted default GITHUB_SHA" };
  }
  const runId = parsePositiveDecimalEnv(env.GITHUB_RUN_ID);
  const runAttempt = parsePositiveDecimalEnv(env.GITHUB_RUN_ATTEMPT);
  if (!runId || !runAttempt) {
    return { ok: false, code: "env-run-id-invalid", reason: "GITHUB_RUN_ID or GITHUB_RUN_ATTEMPT is missing or invalid" };
  }
  if (runAttempt !== 1) {
    return {
      ok: false,
      code: "probe-rerun-not-allowed",
      reason: "Probe workflow_dispatch must run on attempt 1 only; reruns stop before any write",
    };
  }
  return {
    ok: true,
    trustedDefaultSha,
    workflowSha,
    expectedSourceSha,
    runId,
    runAttempt,
  };
}

function isAllowedGetPath(pathname, search, { repoPrefix, targetBranch, collaboratorLogin, workflowFile }) {
  const encTarget = targetBranch.split("/").map(encodeURIComponent).join("/");
  const encFixture = FIXTURE_STATE_BRANCH.split("/").map(encodeURIComponent).join("/");
  const encCollab = encodeURIComponent(collaboratorLogin);
  const encWorkflowFile = encodeURIComponent(workflowFile);

  const exactNoQuery = new Set([
    `${repoPrefix}/git/ref/heads/${encFixture}`,
    `${repoPrefix}/git/ref/heads/${encTarget}`,
    `${repoPrefix}/pulls/${READ_PROBE_PR}`,
    `${repoPrefix}/compare/${READ_PROBE_BASE_SHA}...${READ_PROBE_HEAD_SHA}`,
    `${repoPrefix}/collaborators/${encCollab}/permission`,
    `${repoPrefix}/actions/runs/${READ_PROBE_FULL_RUN_ID}`,
  ]);
  if (exactNoQuery.has(pathname) && search === "") return true;

  const escapedRepoPrefix = repoPrefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (
    new RegExp(`^${escapedRepoPrefix}/git/(commits|blobs)/[0-9a-f]{40}$`).test(pathname) &&
    search === ""
  ) {
    return true;
  }
  if (
    new RegExp(`^${escapedRepoPrefix}/git/trees/[0-9a-f]{40}$`).test(pathname) &&
    (search === "" || search === "?recursive=1")
  ) {
    return true;
  }

  const paginatedPaths = new Set([
    `${repoPrefix}/pulls/${READ_PROBE_PR}/reviews`,
    `${repoPrefix}/pulls/${READ_PROBE_PR}/files`,
    `${repoPrefix}/actions/workflows/${encWorkflowFile}/runs`,
    `${repoPrefix}/actions/runs/${READ_PROBE_FULL_RUN_ID}/attempts/${READ_PROBE_FULL_RUN_ATTEMPT}/jobs`,
  ]);
  if (paginatedPaths.has(pathname)) {
    if (search === "") return true;
    return /^\?per_page=100&page=[1-9][0-9]{0,2}$/.test(search);
  }
  return false;
}

/**
 * Transport-layer allowlist, mutation-body validator, end-to-end bounded
 * response reader, shared request-budget enforcer, shared absolute-deadline
 * guard, unresolved-422 verification gate, and uncertain-mutation halt latch.
 *
 * Enforces method, URL, mutation body, fixed fixture ref, single-file data-only
 * tree, root/sole-parent S commit ancestry, and force===false across BOTH
 * sequential setup and concurrent sibling CAS operations.
 *
 * Note: Already-in-flight network requests cannot be undone retroactively; once
 * an uncertain outcome or pending 422 verification occurs, all SUBSEQUENT
 * outgoing mutations are blocked (or gated until 422 conflict is confirmed).
 */
export function createGuardedProbeFetch({
  productionPolicy,
  fixturePolicy,
  fetchImpl = fetch,
  deadlineMs,
  perRequestTimeoutMs = PROBE_PER_REQUEST_TIMEOUT_MS,
  maxGetRequests = MAX_GET_REQUESTS,
  maxMutationRequests = MAX_MUTATION_REQUESTS,
  maxGetResponseBytes = DEFAULT_PROBE_MAX_RESPONSE_BYTES,
  maxMutationResponseBytes = MAX_MUTATION_RESPONSE_BYTES,
  clockMs = () => Date.now(),
}) {
  const repoPrefix = `/repos/${productionPolicy.repository}`;
  const collaboratorLogin = productionPolicy.repository.split("/")[0];
  const workflowFile = productionPolicy.workflow_path.split("/").pop();
  const encFixture = FIXTURE_STATE_BRANCH.split("/").map(encodeURIComponent).join("/");
  const fixtureRefGetPath = `${repoPrefix}/git/ref/heads/${encFixture}`;
  const prodStateBranch = productionPolicy.state_branch;

  const allowedBlobShas = new Set();
  const allowedTreeShas = new Set();
  const allowedCommitShas = new Set();
  const parentByCommitSha = new Map();
  const createdCasCommitShas = [];
  const auditLog = [];
  const cached422GetResults = [];

  let rootCommitSha = null;
  let fixtureRefCreated = false;
  let getCount = 0;
  let mutationCount = 0;
  let workflowDispatchAttempts = 0;
  let productionStateWrites = 0;
  let forbiddenRequestsBlocked = 0;
  let mutationsHalted = false;
  let haltReason = null;
  const pending422Verifications = new Set();
  let seq = 0;

  function latchHalt(reasonCode) {
    if (!mutationsHalted) {
      mutationsHalted = true;
      haltReason = reasonCode;
    }
  }

  function recordAudit({ method, path, status, requestId = null, ok, decision }) {
    seq += 1;
    auditLog.push({
      seq,
      method: sanitizeAuditMethod(method),
      path,
      status,
      requestId: typeof requestId === "string" && /^[A-Za-z0-9:._-]{1,80}$/.test(requestId) ? requestId : null,
      ok,
      decision,
    });
  }

  async function executeBoundedFetch({ url, init, maxBytes, isMutation }) {
    const remainingMs = deadlineMs - clockMs();
    if (remainingMs <= 0) {
      throw makeGuardError("probe-deadline-exceeded", "Probe shared absolute deadline exceeded", {
        deadlineExceeded: true,
        timedOut: true,
        uncertain: isMutation,
      });
    }
    const effectiveTimeoutMs = Math.max(1, Math.min(perRequestTimeoutMs, remainingMs));
    const deadlineIsBinding = remainingMs <= perRequestTimeoutMs;

    const boundController = new AbortController();
    const callerSignal = init?.signal ?? null;
    const onCallerAbort = () => boundController.abort(callerSignal.reason);
    if (callerSignal) {
      if (callerSignal.aborted) boundController.abort(callerSignal.reason);
      else callerSignal.addEventListener("abort", onCallerAbort, { once: true });
    }

    const effectiveTimer = setTimeout(() => {
      const code = deadlineIsBinding ? "probe-deadline-exceeded" : "request-timeout";
      const err = makeGuardError(code, `Probe request exceeded ${effectiveTimeoutMs}ms effective timeout`, {
        timedOut: true,
        deadlineExceeded: deadlineIsBinding,
        uncertain: isMutation,
      });
      boundController.abort(err);
    }, effectiveTimeoutMs);

    try {
      const res = await fetchImpl(url, {
        ...init,
        redirect: "manual",
        signal: boundController.signal,
      });
      const requestId = res.headers?.get?.("x-github-request-id") ?? null;
      if (res.status >= 300 && res.status < 400) {
        throw makeGuardError(`redirect-rejected-${res.status}`, `Probe rejected HTTP redirect (${res.status})`, {
          redirectRejected: true,
          status: res.status,
          requestId,
          uncertain: isMutation,
        });
      }
      const text = await readProbeResponseBounded(res, maxBytes, boundController.signal, {
        onOverflow: () => {
          boundController.abort(makeGuardError("response-body-limit-exceeded", "Probe response body cap exceeded", {
            bodyLimitExceeded: true,
          }));
        },
      });
      if (clockMs() > deadlineMs) {
        throw makeGuardError("probe-deadline-exceeded", "Probe shared absolute deadline exceeded upon response completion", {
          deadlineExceeded: true,
          timedOut: true,
          requestId,
          uncertain: isMutation,
        });
      }
      return { status: res.status, headers: res.headers, text, requestId };
    } finally {
      clearTimeout(effectiveTimer);
      if (callerSignal) callerSignal.removeEventListener("abort", onCallerAbort);
    }
  }

  function validateMutationBody(method, pathname, rawBody) {
    if (typeof rawBody !== "string" || rawBody.length === 0) {
      return { ok: false, code: "probe-mutation-body-missing" };
    }
    let parsed;
    try {
      parsed = parseStrictJson(rawBody, { maxBytes: MAX_MUTATION_RESPONSE_BYTES, maxDepth: 24 });
    } catch {
      return { ok: false, code: "probe-mutation-body-invalid-json" };
    }

    if (method === "POST" && pathname === `${repoPrefix}/git/blobs`) {
      if (!assertExactKeys(parsed, ["content", "encoding"]) || parsed.encoding !== "utf-8" || typeof parsed.content !== "string") {
        return { ok: false, code: "probe-blob-body-invalid" };
      }
      let ledger;
      try {
        ledger = parseLedgerJson(parsed.content, fixturePolicy);
      } catch {
        return { ok: false, code: "probe-blob-ledger-invalid" };
      }
      if (
        ledger.activation.status !== "disabled" ||
        ledger.active_slot !== null ||
        Object.keys(ledger.consumed_reviews).length !== 0 ||
        Object.keys(ledger.tuples).length !== 0 ||
        Object.keys(ledger.invocations).length !== 0
      ) {
        return { ok: false, code: "probe-blob-ledger-not-empty-disabled" };
      }
      return { ok: true, kind: "blob" };
    }

    if (method === "POST" && pathname === `${repoPrefix}/git/trees`) {
      if (!assertExactKeys(parsed, ["tree"]) || !Array.isArray(parsed.tree) || parsed.tree.length !== 1) {
        return { ok: false, code: "probe-tree-body-invalid" };
      }
      const entry = parsed.tree[0];
      if (
        !assertExactKeys(entry, ["path", "mode", "type", "sha"]) ||
        entry.path !== FIXTURE_STATE_FILE ||
        entry.mode !== "100644" ||
        entry.type !== "blob" ||
        !isSha(entry.sha) ||
        !allowedBlobShas.has(entry.sha)
      ) {
        return { ok: false, code: "probe-tree-entry-disallowed" };
      }
      return { ok: true, kind: "tree" };
    }

    if (method === "POST" && pathname === `${repoPrefix}/git/commits`) {
      if (
        !assertExactKeys(parsed, ["message", "tree", "parents"]) ||
        typeof parsed.message !== "string" ||
        parsed.message.length === 0 ||
        parsed.message.length > 200 ||
        !isSha(parsed.tree) ||
        !allowedTreeShas.has(parsed.tree) ||
        !Array.isArray(parsed.parents)
      ) {
        return { ok: false, code: "probe-commit-body-invalid" };
      }
      if (rootCommitSha === null) {
        if (parsed.parents.length !== 0) {
          return { ok: false, code: "probe-root-commit-must-be-orphan" };
        }
        return { ok: true, kind: "root-commit", parentSha: null };
      }
      if (parsed.parents.length !== 1 || parsed.parents[0] !== rootCommitSha) {
        return { ok: false, code: "probe-cas-commit-parent-mismatch" };
      }
      return { ok: true, kind: "cas-commit", parentSha: rootCommitSha };
    }

    if (method === "POST" && pathname === `${repoPrefix}/git/refs`) {
      if (!assertExactKeys(parsed, ["ref", "sha"])) {
        return { ok: false, code: "probe-ref-create-body-invalid" };
      }
      if (parsed.ref === `refs/heads/${prodStateBranch}`) {
        productionStateWrites += 1;
        return { ok: false, code: "probe-production-state-write-blocked" };
      }
      if (parsed.ref !== FIXTURE_STATE_REF) {
        return { ok: false, code: "probe-ref-create-disallowed-target" };
      }
      if (rootCommitSha === null || fixtureRefCreated || parsed.sha !== rootCommitSha) {
        return { ok: false, code: "probe-ref-create-sha-mismatch" };
      }
      return { ok: true, kind: "ref-create", targetSha: parsed.sha };
    }

    if (method === "PATCH" && pathname === `${repoPrefix}/git/refs/heads/${encFixture}`) {
      if (!assertExactKeys(parsed, ["sha", "force"])) {
        return { ok: false, code: "probe-ref-patch-body-invalid" };
      }
      if (parsed.force !== false) {
        return { ok: false, code: "probe-ref-patch-force-not-false" };
      }
      if (
        !fixtureRefCreated ||
        !isSha(parsed.sha) ||
        parsed.sha === rootCommitSha ||
        !allowedCommitShas.has(parsed.sha) ||
        parentByCommitSha.get(parsed.sha) !== rootCommitSha
      ) {
        return { ok: false, code: "probe-ref-patch-sha-disallowed" };
      }
      return { ok: true, kind: "ref-patch", targetSha: parsed.sha };
    }

    return { ok: false, code: "probe-mutation-endpoint-disallowed" };
  }

  /**
   * Performs a single bounded read-only GET of the fixture ref when PATCH
   * returns HTTP 422, BEFORE releasing any waiting sibling mutation.
   * - If ref is confirmed to have advanced past rootCommitSha: genuine sibling
   *   conflict; cache result so production client's immediate GET reuses it.
   * - Otherwise (still at rootCommitSha, non-200, malformed JSON, timeout,
   *   or budget exhaustion): latch mutationsHalted immediately so no subsequent
   *   outgoing mutation can be issued!
   */
  function start422Verification(patchHeaders) {
    // Handle exhausted GET budget or expired deadline synchronously without publishing a pending gate.
    if (deadlineMs - clockMs() <= 0) {
      latchHalt("probe-deadline-exceeded");
      const deadlineErr = makeGuardError("probe-deadline-exceeded", "Probe shared absolute deadline exceeded before 422 verification", {
        deadlineExceeded: true,
        timedOut: true,
      });
      recordAudit({ method: "GET", path: fixtureRefGetPath, status: 0, ok: false, decision: "uncertain:verify-422-deadline-exceeded" });
      cached422GetResults.push({ ok: false, error: deadlineErr });
      return Promise.resolve();
    }
    if (getCount + 1 > maxGetRequests) {
      latchHalt("probe-ref-patch-422-verify-budget-exhausted");
      const budgetErr = makeGuardError("probe-get-budget-exceeded", `Probe GET request cap (${maxGetRequests}) exceeded during 422 verification`);
      recordAudit({ method: "GET", path: fixtureRefGetPath, status: 0, ok: false, decision: "uncertain:verify-422-get-budget-exceeded" });
      cached422GetResults.push({ ok: false, error: budgetErr });
      return Promise.resolve();
    }

    const verifyHeaders = {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": EXPECTED_API_VERSION,
      "User-Agent": "amfv-ci-dispatch-probe",
    };
    const authHeader = patchHeaders && typeof patchHeaders === "object"
      ? (patchHeaders.Authorization ?? patchHeaders.authorization ?? null)
      : null;
    if (typeof authHeader === "string" && authHeader.length > 0) {
      verifyHeaders.Authorization = authHeader;
    }

    getCount += 1;
    let settled = false;
    let promise;
    promise = (async () => {
      try {
        const vRes = await executeBoundedFetch({
          url: `${EXPECTED_API_BASE_URL}${fixtureRefGetPath}`,
          init: { method: "GET", headers: verifyHeaders },
          maxBytes: maxGetResponseBytes,
          isMutation: false,
        });
        let vJson = null;
        if (vRes.text.length > 0) {
          try {
            vJson = parseStrictJson(vRes.text, { maxBytes: maxGetResponseBytes, maxDepth: 24 });
          } catch {
            vJson = null;
          }
        }
        const confirmedAdvanced = (
          vRes.status === 200 &&
          vJson?.ref === FIXTURE_STATE_REF &&
          vJson?.object?.type === "commit" &&
          isSha(vJson?.object?.sha) &&
          vJson.object.sha !== rootCommitSha
        );
        if (confirmedAdvanced) {
          recordAudit({
            method: "GET",
            path: fixtureRefGetPath,
            status: vRes.status,
            requestId: vRes.requestId,
            ok: true,
            decision: "verify-422:confirmed-conflict",
          });
        } else {
          latchHalt("probe-ref-patch-422-unconfirmed");
          recordAudit({
            method: "GET",
            path: fixtureRefGetPath,
            status: vRes.status,
            requestId: vRes.requestId,
            ok: false,
            decision: "uncertain:verify-422-unconfirmed-halt",
          });
        }
        cached422GetResults.push({
          ok: true,
          status: vRes.status,
          headers: vRes.headers,
          text: vRes.text,
          requestId: vRes.requestId,
        });
      } catch (error) {
        latchHalt("probe-ref-patch-422-verify-failed");
        recordAudit({
          method: "GET",
          path: fixtureRefGetPath,
          status: Number.isInteger(error?.status) ? error.status : 0,
          requestId: error?.requestId ?? null,
          ok: false,
          decision: `uncertain:verify-422-error:${classifySafeErrorReason(error, "verify-error")}`,
        });
        cached422GetResults.push({ ok: false, error });
      } finally {
        settled = true;
        pending422Verifications.delete(promise);
      }
    })();

    if (!settled) {
      pending422Verifications.add(promise);
    }
    return promise;
  }

  async function waitForPending422Verification(auditMethod) {
    while (!mutationsHalted && pending422Verifications.size > 0) {
      const waitRemaining = deadlineMs - clockMs();
      if (waitRemaining <= 0) {
        latchHalt("probe-deadline-exceeded");
        recordAudit({ method: auditMethod, path: "<blocked:deadline-exceeded>", status: 0, ok: false, decision: "blocked:probe-deadline-exceeded" });
        throw makeGuardError("probe-deadline-exceeded", "Probe shared absolute deadline exceeded while awaiting 422 verification", {
          deadlineExceeded: true,
          timedOut: true,
          uncertain: true,
        });
      }
      const batch = [...pending422Verifications];
      let waitTimer = null;
      try {
        await Promise.race([
          Promise.all(batch),
          new Promise((_, rejectWait) => {
            waitTimer = setTimeout(() => {
              latchHalt("probe-deadline-exceeded");
              recordAudit({ method: auditMethod, path: "<blocked:deadline-exceeded>", status: 0, ok: false, decision: "blocked:probe-deadline-exceeded" });
              rejectWait(makeGuardError("probe-deadline-exceeded", "Probe deadline expired while awaiting 422 verification", {
                deadlineExceeded: true,
                timedOut: true,
                uncertain: true,
              }));
            }, waitRemaining);
          }),
        ]);
      } finally {
        if (waitTimer !== null) clearTimeout(waitTimer);
      }
    }
  }

  async function guardedFetch(urlInput, init = {}) {
    const rawMethod = String(init.method ?? "GET").toUpperCase();
    const auditMethod = sanitizeAuditMethod(rawMethod);
    let parsedUrl;
    try {
      parsedUrl = new URL(String(urlInput));
    } catch {
      forbiddenRequestsBlocked += 1;
      latchHalt("probe-invalid-url");
      recordAudit({ method: auditMethod, path: "<blocked:invalid-url>", status: 0, ok: false, decision: "blocked:probe-invalid-url" });
      throw makeGuardError("probe-invalid-url", "Blocked invalid URL in probe transport");
    }

    if (parsedUrl.origin !== EXPECTED_API_BASE_URL) {
      forbiddenRequestsBlocked += 1;
      latchHalt("probe-origin-disallowed");
      recordAudit({ method: auditMethod, path: "<blocked:disallowed-origin>", status: 0, ok: false, decision: "blocked:probe-origin-disallowed" });
      throw makeGuardError("probe-origin-disallowed", "Blocked non-canonical API origin in probe transport");
    }

    // Explicitly detect and count prohibited workflow dispatch or production state-branch writes.
    if (/\/actions\/workflows\/[^/]+\/dispatches$/.test(parsedUrl.pathname)) {
      workflowDispatchAttempts += 1;
      forbiddenRequestsBlocked += 1;
      latchHalt("probe-workflow-dispatch-blocked");
      recordAudit({ method: auditMethod, path: "<blocked:workflow-dispatch>", status: 0, ok: false, decision: "blocked:probe-workflow-dispatch-blocked" });
      throw makeGuardError("probe-workflow-dispatch-blocked", "Probe strictly forbids /dispatches calls");
    }
    if (rawMethod !== "GET" && parsedUrl.pathname.includes(prodStateBranch)) {
      productionStateWrites += 1;
      forbiddenRequestsBlocked += 1;
      latchHalt("probe-production-state-write-blocked");
      recordAudit({ method: auditMethod, path: "<blocked:production-state-write>", status: 0, ok: false, decision: "blocked:probe-production-state-write-blocked" });
      throw makeGuardError("probe-production-state-write-blocked", "Probe strictly forbids writes to production ci-dispatch-state");
    }

    // Reject DELETE, PUT, and any method other than GET / POST / PATCH.
    if (rawMethod !== "GET" && rawMethod !== "POST" && rawMethod !== "PATCH") {
      forbiddenRequestsBlocked += 1;
      latchHalt("probe-method-disallowed");
      recordAudit({ method: auditMethod, path: "<blocked:disallowed-method>", status: 0, ok: false, decision: "blocked:probe-method-disallowed" });
      throw makeGuardError("probe-method-disallowed", "Probe strictly forbids disallowed HTTP method");
    }

    if (rawMethod === "GET") {
      if (!isAllowedGetPath(parsedUrl.pathname, parsedUrl.search, {
        repoPrefix,
        targetBranch: productionPolicy.target_branch,
        collaboratorLogin,
        workflowFile,
      })) {
        forbiddenRequestsBlocked += 1;
        recordAudit({ method: "GET", path: "<blocked:disallowed-get-path>", status: 0, ok: false, decision: "blocked:probe-get-path-disallowed" });
        throw makeGuardError("probe-get-path-disallowed", "Probe blocked disallowed GET path");
      }

      const pathWithQuery = `${parsedUrl.pathname}${parsedUrl.search}`;

      // Reuse the guard's bounded 422-verification GET result when production client
      // immediately inspects the fixture ref after HTTP 422, avoiding a redundant GET.
      if (parsedUrl.pathname === fixtureRefGetPath && parsedUrl.search === "" && cached422GetResults.length > 0) {
        const cached = cached422GetResults.shift();
        if (!cached.ok) {
          recordAudit({ method: "GET", path: pathWithQuery, status: 0, ok: false, decision: "reused:verify-422-get-error" });
          throw cached.error;
        }
        recordAudit({
          method: "GET",
          path: pathWithQuery,
          status: cached.status,
          requestId: cached.requestId,
          ok: cached.status >= 200 && cached.status < 300,
          decision: "reused:verify-422-get",
        });
        return {
          status: cached.status,
          headers: cached.headers,
          async text() { return cached.text; },
        };
      }

      if (deadlineMs - clockMs() <= 0) {
        recordAudit({ method: "GET", path: pathWithQuery, status: 0, ok: false, decision: "blocked:probe-deadline-exceeded" });
        throw makeGuardError("probe-deadline-exceeded", "Probe shared absolute deadline exceeded", {
          deadlineExceeded: true,
          timedOut: true,
        });
      }
      if (getCount + 1 > maxGetRequests) {
        recordAudit({ method: "GET", path: pathWithQuery, status: 0, ok: false, decision: "blocked:probe-get-budget-exceeded" });
        throw makeGuardError("probe-get-budget-exceeded", `Probe GET request cap (${maxGetRequests}) exceeded`);
      }
      getCount += 1;

      try {
        const res = await executeBoundedFetch({
          url: parsedUrl.toString(),
          init,
          maxBytes: maxGetResponseBytes,
          isMutation: false,
        });
        recordAudit({
          method: "GET",
          path: pathWithQuery,
          status: res.status,
          requestId: res.requestId,
          ok: res.status >= 200 && res.status < 300,
          decision: "allowed:get",
        });
        return {
          status: res.status,
          headers: res.headers,
          async text() { return res.text; },
        };
      } catch (error) {
        recordAudit({
          method: "GET",
          path: pathWithQuery,
          status: Number.isInteger(error?.status) ? error.status : 0,
          requestId: error?.requestId ?? null,
          ok: false,
          decision: `error:get:${classifySafeErrorReason(error, "get-transport")}`,
        });
        throw error;
      }
    }

    // Mutation path: fail immediately if already halted; otherwise wait for any pending 422
    // verification and recheck synchronously at admission before any outgoing mutation.
    if (mutationsHalted) {
      recordAudit({ method: auditMethod, path: "<blocked:mutations-halted>", status: 0, ok: false, decision: `blocked:mutations-halted:${haltReason}` });
      throw makeGuardError("probe-mutations-halted", `Probe halted further mutations after ${haltReason}`, { uncertain: true });
    }
    while (!mutationsHalted && pending422Verifications.size > 0) {
      await waitForPending422Verification(auditMethod);
    }
    if (mutationsHalted) {
      recordAudit({ method: auditMethod, path: "<blocked:mutations-halted>", status: 0, ok: false, decision: `blocked:mutations-halted:${haltReason}` });
      throw makeGuardError("probe-mutations-halted", `Probe halted further mutations after ${haltReason}`, { uncertain: true });
    }
    if (parsedUrl.search !== "") {
      forbiddenRequestsBlocked += 1;
      latchHalt("probe-mutation-query-disallowed");
      recordAudit({ method: auditMethod, path: "<blocked:disallowed-mutation-query>", status: 0, ok: false, decision: "blocked:probe-mutation-query-disallowed" });
      throw makeGuardError("probe-mutation-query-disallowed", "Probe forbids query strings on mutating requests");
    }

    const bodyCheck = validateMutationBody(rawMethod, parsedUrl.pathname, init.body);
    if (!bodyCheck.ok) {
      forbiddenRequestsBlocked += 1;
      latchHalt(bodyCheck.code);
      recordAudit({ method: auditMethod, path: `<blocked:${bodyCheck.code}>`, status: 0, ok: false, decision: `blocked:${bodyCheck.code}` });
      throw makeGuardError(bodyCheck.code, `Probe blocked disallowed mutation (${bodyCheck.code})`);
    }

    const allowedMutationPath = parsedUrl.pathname;
    if (deadlineMs - clockMs() <= 0) {
      latchHalt("probe-deadline-exceeded");
      recordAudit({ method: auditMethod, path: allowedMutationPath, status: 0, ok: false, decision: "blocked:probe-deadline-exceeded" });
      throw makeGuardError("probe-deadline-exceeded", "Probe shared absolute deadline exceeded", {
        deadlineExceeded: true,
        timedOut: true,
        uncertain: true,
      });
    }
    if (mutationCount + 1 > maxMutationRequests) {
      latchHalt("probe-mutation-budget-exceeded");
      recordAudit({ method: auditMethod, path: allowedMutationPath, status: 0, ok: false, decision: "blocked:probe-mutation-budget-exceeded" });
      throw makeGuardError("probe-mutation-budget-exceeded", `Probe mutation request cap (${maxMutationRequests}) exceeded`, { uncertain: true });
    }
    mutationCount += 1;

    let res;
    try {
      res = await executeBoundedFetch({
        url: parsedUrl.toString(),
        init,
        maxBytes: maxMutationResponseBytes,
        isMutation: true,
      });
    } catch (error) {
      const code = classifySafeErrorReason(error, "transport-error");
      latchHalt(`probe-mutation-${code}`);
      recordAudit({
        method: auditMethod,
        path: allowedMutationPath,
        status: Number.isInteger(error?.status) ? error.status : 0,
        requestId: error?.requestId ?? null,
        ok: false,
        decision: `uncertain:mutation:${code}`,
      });
      throw error;
    }

    let parsedRes = null;
    if (res.text.length > 0) {
      try {
        parsedRes = parseStrictJson(res.text, { maxBytes: maxMutationResponseBytes, maxDepth: 24 });
      } catch {
        parsedRes = null;
      }
    }

    if (bodyCheck.kind === "blob") {
      if (res.status === 201 && isSha(parsedRes?.sha)) {
        allowedBlobShas.add(parsedRes.sha);
        recordAudit({ method: auditMethod, path: allowedMutationPath, status: res.status, requestId: res.requestId, ok: true, decision: "allowed:blob-created" });
      } else {
        latchHalt(`probe-blob-unexpected-status-${res.status}`);
        recordAudit({ method: auditMethod, path: allowedMutationPath, status: res.status, requestId: res.requestId, ok: false, decision: "uncertain:blob-response" });
      }
    } else if (bodyCheck.kind === "tree") {
      if (res.status === 201 && isSha(parsedRes?.sha)) {
        allowedTreeShas.add(parsedRes.sha);
        recordAudit({ method: auditMethod, path: allowedMutationPath, status: res.status, requestId: res.requestId, ok: true, decision: "allowed:tree-created" });
      } else {
        latchHalt(`probe-tree-unexpected-status-${res.status}`);
        recordAudit({ method: auditMethod, path: allowedMutationPath, status: res.status, requestId: res.requestId, ok: false, decision: "uncertain:tree-response" });
      }
    } else if (bodyCheck.kind === "root-commit") {
      if (res.status === 201 && isSha(parsedRes?.sha)) {
        rootCommitSha = parsedRes.sha;
        allowedCommitShas.add(parsedRes.sha);
        parentByCommitSha.set(parsedRes.sha, null);
        recordAudit({ method: auditMethod, path: allowedMutationPath, status: res.status, requestId: res.requestId, ok: true, decision: "allowed:root-commit-created" });
      } else {
        latchHalt(`probe-root-commit-unexpected-status-${res.status}`);
        recordAudit({ method: auditMethod, path: allowedMutationPath, status: res.status, requestId: res.requestId, ok: false, decision: "uncertain:root-commit-response" });
      }
    } else if (bodyCheck.kind === "cas-commit") {
      if (res.status === 201 && isSha(parsedRes?.sha)) {
        allowedCommitShas.add(parsedRes.sha);
        parentByCommitSha.set(parsedRes.sha, bodyCheck.parentSha);
        createdCasCommitShas.push(parsedRes.sha);
        recordAudit({ method: auditMethod, path: allowedMutationPath, status: res.status, requestId: res.requestId, ok: true, decision: "allowed:cas-commit-created" });
      } else {
        latchHalt(`probe-cas-commit-unexpected-status-${res.status}`);
        recordAudit({ method: auditMethod, path: allowedMutationPath, status: res.status, requestId: res.requestId, ok: false, decision: "uncertain:cas-commit-response" });
      }
    } else if (bodyCheck.kind === "ref-create") {
      if (res.status === 201 && parsedRes?.ref === FIXTURE_STATE_REF && parsedRes?.object?.sha === bodyCheck.targetSha) {
        fixtureRefCreated = true;
        recordAudit({ method: auditMethod, path: allowedMutationPath, status: res.status, requestId: res.requestId, ok: true, decision: "allowed:fixture-ref-created" });
      } else {
        latchHalt(`probe-ref-create-unexpected-status-${res.status}`);
        recordAudit({ method: auditMethod, path: allowedMutationPath, status: res.status, requestId: res.requestId, ok: false, decision: "uncertain:ref-create-response" });
      }
    } else if (bodyCheck.kind === "ref-patch") {
      if (res.status === 200 && parsedRes?.ref === FIXTURE_STATE_REF && parsedRes?.object?.sha === bodyCheck.targetSha) {
        recordAudit({ method: auditMethod, path: allowedMutationPath, status: res.status, requestId: res.requestId, ok: true, decision: "allowed:fixture-ref-patched" });
      } else if (res.status === 422) {
        // Gate all waiting/subsequent sibling mutations until bounded GET confirms whether ref advanced.
        recordAudit({ method: auditMethod, path: allowedMutationPath, status: res.status, requestId: res.requestId, ok: false, decision: "observed:fixture-ref-patch-422" });
        const verifyPromise = start422Verification(init.headers);
        await verifyPromise;
      } else {
        // Any 409, 5xx, malformed 200, or other status is uncertain: halt ALL subsequent mutations immediately.
        latchHalt(`probe-ref-patch-uncertain-status-${res.status}`);
        recordAudit({ method: auditMethod, path: allowedMutationPath, status: res.status, requestId: res.requestId, ok: false, decision: `uncertain:ref-patch-status-${res.status}` });
      }
    }

    return {
      status: res.status,
      headers: res.headers,
      async text() { return res.text; },
    };
  }

  return {
    guardedFetch,
    clearCached422Gets() {
      cached422GetResults.length = 0;
    },
    getSnapshot() {
      return {
        getCount,
        maxGetRequests,
        mutationCount,
        maxMutationRequests,
        workflowDispatchAttempts,
        productionStateWrites,
        forbiddenRequestsBlocked,
        mutationsHalted,
        haltReason,
        rootCommitSha,
        fixtureRefCreated,
        createdBlobShas: [...allowedBlobShas],
        createdTreeShas: [...allowedTreeShas],
        createdCasCommitShas: [...createdCasCommitShas],
        auditLog: [...auditLog],
      };
    },
  };
}

async function createOrphanFixtureRoot({
  guardedFetch,
  productionPolicy,
  fixturePolicy,
  token,
  rootLedger,
  progress,
}) {
  const repoPrefix = `/repos/${productionPolicy.repository}`;
  const serialized = serializeLedger(rootLedger, fixturePolicy);
  progress.rootLedgerSha256 = sha256Hex(Buffer.from(serialized, "utf8"));

  async function postJson(path, body) {
    const res = await guardedFetch(`${EXPECTED_API_BASE_URL}${path}`, {
      method: "POST",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": EXPECTED_API_VERSION,
        "Content-Type": "application/json",
        "User-Agent": "amfv-ci-dispatch-probe",
      },
      body: JSON.stringify(body),
      redirect: "manual",
    });
    const text = await res.text();
    let json = null;
    if (text.length > 0) {
      try {
        json = parseStrictJson(text, { maxBytes: MAX_MUTATION_RESPONSE_BYTES, maxDepth: 24 });
      } catch {
        json = null;
      }
    }
    if (res.status !== 201) {
      throw makeGuardError(`http-status-${res.status}`, `Probe POST ${path} failed with HTTP ${res.status}`, {
        status: res.status,
        uncertain: true,
      });
    }
    return json;
  }

  const blob = await postJson(`${repoPrefix}/git/blobs`, { content: serialized, encoding: "utf-8" });
  if (!isSha(blob?.sha)) throw makeGuardError("probe-root-blob-invalid", "Root blob creation returned invalid SHA");
  progress.rootBlobSha = blob.sha;

  const tree = await postJson(`${repoPrefix}/git/trees`, {
    tree: [{ path: FIXTURE_STATE_FILE, mode: "100644", type: "blob", sha: blob.sha }],
  });
  if (!isSha(tree?.sha)) throw makeGuardError("probe-root-tree-invalid", "Root tree creation returned invalid SHA");
  progress.rootTreeSha = tree.sha;

  const commit = await postJson(`${repoPrefix}/git/commits`, {
    message: "ci-dispatch-probe: initialize isolated disabled fixture root S",
    tree: tree.sha,
    parents: [],
  });
  if (!isSha(commit?.sha)) throw makeGuardError("probe-root-commit-invalid", "Root commit creation returned invalid SHA");
  progress.rootCommitSha = commit.sha;

  const ref = await postJson(`${repoPrefix}/git/refs`, {
    ref: FIXTURE_STATE_REF,
    sha: commit.sha,
  });
  if (ref?.ref !== FIXTURE_STATE_REF || ref?.object?.sha !== commit.sha) {
    throw makeGuardError("probe-root-ref-invalid", "Fixture ref creation returned mismatched ref/SHA", { uncertain: true });
  }
  progress.rootRefCreated = true;

  return progress;
}

async function fetchCommitParents({ guardedFetch, productionPolicy, token, commitSha }) {
  const repoPrefix = `/repos/${productionPolicy.repository}`;
  let res;
  try {
    res = await guardedFetch(`${EXPECTED_API_BASE_URL}${repoPrefix}/git/commits/${commitSha}`, {
      method: "GET",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": EXPECTED_API_VERSION,
        "User-Agent": "amfv-ci-dispatch-probe",
      },
      redirect: "manual",
    });
  } catch (error) {
    return { ok: false, code: classifySafeErrorReason(error, "commit-get-error"), parents: null };
  }
  if (res.status !== 200) {
    return { ok: false, code: `http-status-${res.status}`, parents: null };
  }
  const text = await res.text();
  let json = null;
  try {
    json = parseStrictJson(text, { maxBytes: DEFAULT_PROBE_MAX_RESPONSE_BYTES, maxDepth: 24 });
  } catch {
    return { ok: false, code: "invalid-commit-json", parents: null };
  }
  if (json?.sha !== commitSha || !Array.isArray(json?.parents)) {
    return { ok: false, code: "commit-identity-mismatch", parents: null };
  }
  const parentShas = json.parents.map(p => p?.sha);
  if (!parentShas.every(isSha)) {
    return { ok: false, code: "invalid-parent-sha", parents: null };
  }
  return { ok: true, code: "ok", parents: parentShas };
}

async function reconcileFinalFixtureState({ fixtureClient, fixturePolicy, deadlineMs, clockMs }) {
  if (deadlineMs - clockMs() <= 0) {
    return {
      finalFixtureState: "unknown",
      finalRefSha: null,
      finalLedgerSha256: null,
      finalReadError: "probe-deadline-exceeded",
    };
  }
  try {
    const finalRead = await fixtureClient.readLedger({ deadlineMs });
    return {
      finalFixtureState: "exists",
      finalRefSha: finalRead.commitSha,
      finalLedgerSha256: sha256Hex(Buffer.from(serializeLedger(finalRead.ledger, fixturePolicy), "utf8")),
      finalReadError: null,
    };
  } catch (error) {
    if (error?.stateUninitialized) {
      return {
        finalFixtureState: "not-found-404",
        finalRefSha: null,
        finalLedgerSha256: null,
        finalReadError: null,
      };
    }
    return {
      finalFixtureState: "unknown",
      finalRefSha: null,
      finalLedgerSha256: null,
      finalReadError: classifySafeErrorReason(error, "final-readback-error"),
    };
  }
}

/**
 * Formats sanitized Markdown summary for GITHUB_STEP_SUMMARY (no tokens,
 * headers, raw events, unvalidated env values, or unrelated review text).
 */
export function formatProbeSummary(report) {
  const g = report.guardCounters ?? {};
  const cas = report.cas ?? {};
  const safeExpectedSha = sanitizeShaOrNull(report.expectedSourceSha) ?? "unknown";
  const safeWorkflowSha = sanitizeShaOrNull(report.workflowSha) ?? "unknown";
  const safeProdDigest = typeof report.productionPolicyDigest === "string" && /^[0-9a-f]{64}$/.test(report.productionPolicyDigest)
    ? report.productionPolicyDigest
    : "unknown";
  const safeFixDigest = typeof report.fixturePolicyDigest === "string" && /^[0-9a-f]{64}$/.test(report.fixturePolicyDigest)
    ? report.fixturePolicyDigest
    : "unknown";

  const lines = [
    "## C1-4 Isolated API & CAS Probe (#158)",
    "",
    "| Field | Value |",
    "| --- | --- |",
    `| Overall result | \`${report.ok ? "PASS" : "FAIL"}\` (\`${report.code}\`) |`,
    `| Trusted source SHA | \`${safeExpectedSha}\` |`,
    `| Workflow SHA | \`${safeWorkflowSha}\` |`,
    `| Production policy SHA-256 | \`${safeProdDigest}\` |`,
    `| Fixture policy SHA-256 | \`${safeFixDigest}\` |`,
    `| Fixture ref | \`${FIXTURE_STATE_REF}\` (retained as audit evidence; never auto-deleted) |`,
    `| Root commit S | \`${sanitizeShaOrNull(cas.rootCommitSha) ?? "none"}\` (zero parents verified: \`${String(cas.rootZeroParentsVerified ?? false)}\`) |`,
    `| Winner / Loser | \`${cas.winner ?? "none"}\` / \`${cas.loser ?? "none"}\` |`,
    `| Final fixture state | \`${cas.finalFixtureState ?? "unknown"}\` |`,
    `| Final fixture ref SHA | \`${sanitizeShaOrNull(cas.finalRefSha) ?? "none"}\` |`,
    `| Final fixture ledger SHA-256 | \`${typeof cas.finalLedgerSha256 === "string" && /^[0-9a-f]{64}$/.test(cas.finalLedgerSha256) ? cas.finalLedgerSha256 : "none"}\` |`,
    `| Sole parent S verified | \`${String(cas.soleParentVerified ?? false)}\` |`,
    `| GET / Mutation count | \`${g.getCount ?? 0}/${g.maxGetRequests ?? MAX_GET_REQUESTS}\` GET, \`${g.mutationCount ?? 0}/${g.maxMutationRequests ?? MAX_MUTATION_REQUESTS}\` mutation |`,
    `| Workflow dispatch attempts | \`${g.workflowDispatchAttempts ?? 0}\` (must be 0) |`,
    `| Production state writes | \`${g.productionStateWrites ?? 0}\` (must be 0) |`,
    `| Forbidden requests blocked | \`${g.forbiddenRequestsBlocked ?? 0}\` |`,
    `| Mutations halted | \`${String(g.mutationsHalted ?? false)}\` (${g.haltReason ?? "none"}) |`,
    "",
  ];
  if (report.readProbes) {
    lines.push("### Read-only permission probes", "", "| Probe | OK | Detail |", "| --- | --- | --- |");
    for (const [name, p] of Object.entries(report.readProbes)) {
      lines.push(`| \`${name}\` | \`${String(p.ok)}\` | \`${p.detail}\` |`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

/**
 * Runs the bounded, isolated C1-4 API permission and concurrent non-force CAS
 * probe. Never dispatches workflows, never writes to production
 * `ci-dispatch-state`, and never deletes/resets the fixture ref.
 */
export async function runDispatchProbe({
  env = process.env,
  repoRoot = process.cwd(),
  fetchImpl = fetch,
  verifyCheckout = verifyTrustedCheckout,
  clockMs = () => Date.now(),
  operationalBudgetMs = PROBE_OPERATIONAL_BUDGET_MS,
  perRequestTimeoutMs = PROBE_PER_REQUEST_TIMEOUT_MS,
  maxGetRequests = MAX_GET_REQUESTS,
  maxMutationRequests = MAX_MUTATION_REQUESTS,
  maxGetResponseBytes = DEFAULT_PROBE_MAX_RESPONSE_BYTES,
  maxMutationResponseBytes = MAX_MUTATION_RESPONSE_BYTES,
  writeSummary = (text, summaryPath) => {
    if (summaryPath) appendFileSync(summaryPath, `${text}\n`, "utf8");
  },
} = {}) {
  const startMs = clockMs();
  const deadlineMs = startMs + operationalBudgetMs;

  const finalize = report => {
    const summaryMarkdown = formatProbeSummary(report);
    try {
      if (typeof writeSummary === "function") {
        writeSummary(summaryMarkdown, env?.GITHUB_STEP_SUMMARY ?? null);
      }
    } catch {
      /* Summary write failure never masks probe failure. */
    }
    return {
      exitCode: report.ok === true ? 0 : 1,
      report,
      summaryMarkdown,
    };
  };

  // 1. Load trusted production policy raw bytes (never modified).
  let loadedProduction;
  try {
    loadedProduction = loadPolicyFromFile(resolve(repoRoot, ".github/ci-dispatch-policy.json"));
  } catch {
    return finalize({
      ok: false,
      code: "trusted-policy-invalid",
      expectedSourceSha: null,
      workflowSha: null,
      readProbes: null,
      cas: null,
      guardCounters: null,
      requestLog: [],
    });
  }
  const { policy: productionPolicy, policyDigest: productionPolicyDigest } = loadedProduction;
  const { fixturePolicy, fixturePolicyDigest } = buildFixturePolicy(productionPolicy);

  // 2. Validate Actions workflow_dispatch environment (requires attempt === 1).
  // Never echo unvalidated env strings into stdout JSON or summary.
  const envCheck = validateProbeEnvironment({ env, productionPolicy });
  if (!envCheck.ok) {
    return finalize({
      ok: false,
      code: envCheck.code,
      expectedSourceSha: sanitizeShaOrNull(env?.EXPECTED_SOURCE_SHA),
      workflowSha: sanitizeShaOrNull(env?.GITHUB_WORKFLOW_SHA),
      productionPolicyDigest,
      fixturePolicyDigest,
      readProbes: null,
      cas: null,
      guardCounters: null,
      requestLog: [],
    });
  }

  // 3. Verify clean trusted checkout at exact expected_source_sha.
  const checkoutCheck = verifyCheckout({ repoRoot, expectedSha: envCheck.expectedSourceSha });
  if (!checkoutCheck.ok) {
    return finalize({
      ok: false,
      code: checkoutCheck.code,
      expectedSourceSha: envCheck.expectedSourceSha,
      workflowSha: envCheck.workflowSha,
      productionPolicyDigest,
      fixturePolicyDigest,
      readProbes: null,
      cas: null,
      guardCounters: null,
      requestLog: [],
    });
  }
  if (!checkoutCheck.workflowCancelInProgressFalse) {
    return finalize({
      ok: false,
      code: "legacy-full-concurrency-config",
      expectedSourceSha: envCheck.expectedSourceSha,
      workflowSha: envCheck.workflowSha,
      productionPolicyDigest,
      fixturePolicyDigest,
      readProbes: null,
      cas: null,
      guardCounters: null,
      requestLog: [],
    });
  }

  const token = env?.GITHUB_TOKEN;
  if (typeof token !== "string" || token.trim().length === 0) {
    return finalize({
      ok: false,
      code: "missing-github-token",
      expectedSourceSha: envCheck.expectedSourceSha,
      workflowSha: envCheck.workflowSha,
      productionPolicyDigest,
      fixturePolicyDigest,
      readProbes: null,
      cas: null,
      guardCounters: null,
      requestLog: [],
    });
  }

  // 4. Wrap fetchImpl with strict transport-layer allowlist, body validator, bounded body reader,
  //    shared budget, shared absolute deadline, and unresolved-422 verification gate.
  const guard = createGuardedProbeFetch({
    productionPolicy,
    fixturePolicy,
    fetchImpl,
    deadlineMs,
    perRequestTimeoutMs,
    maxGetRequests,
    maxMutationRequests,
    maxGetResponseBytes,
    maxMutationResponseBytes,
    clockMs,
  });

  const fixtureClient = createGitHubDispatchClient({
    policy: fixturePolicy,
    token,
    fetchImpl: guard.guardedFetch,
    requestTimeoutMs: perRequestTimeoutMs,
    maxResponseBytes: maxGetResponseBytes,
    clockMs,
  });

  const makeReport = (ok, code, { readProbes = null, cas = null } = {}) => {
    const snap = guard.getSnapshot();
    return {
      ok,
      code,
      expectedSourceSha: envCheck.expectedSourceSha,
      workflowSha: envCheck.workflowSha,
      runId: envCheck.runId,
      runAttempt: envCheck.runAttempt,
      productionPolicyDigest,
      fixturePolicyDigest,
      fixtureRef: FIXTURE_STATE_REF,
      readProbes,
      cas,
      guardCounters: {
        getCount: snap.getCount,
        maxGetRequests: snap.maxGetRequests,
        mutationCount: snap.mutationCount,
        maxMutationRequests: snap.maxMutationRequests,
        workflowDispatchAttempts: snap.workflowDispatchAttempts,
        productionStateWrites: snap.productionStateWrites,
        forbiddenRequestsBlocked: snap.forbiddenRequestsBlocked,
        mutationsHalted: snap.mutationsHalted,
        haltReason: snap.haltReason,
      },
      requestLog: snap.auditLog,
    };
  };

  const buildPartialCas = (rootProgress, overrides = {}) => {
    const snap = guard.getSnapshot();
    return {
      rootBlobSha: rootProgress.rootBlobSha,
      rootTreeSha: rootProgress.rootTreeSha,
      rootCommitSha: rootProgress.rootCommitSha ?? snap.rootCommitSha,
      rootLedgerSha256: rootProgress.rootLedgerSha256,
      rootZeroParentsVerified: false,
      createdBlobShas: snap.createdBlobShas,
      createdTreeShas: snap.createdTreeShas,
      createdCasCommitShas: snap.createdCasCommitShas,
      candidateA: null,
      candidateB: null,
      winner: null,
      loser: null,
      finalFixtureState: "unknown",
      finalRefSha: null,
      finalLedgerSha256: null,
      soleParentVerified: false,
      finalReadError: null,
      ...overrides,
    };
  };

  // 5. Verify live default branch matches expectedSourceSha & execute complete read-only permission probes.
  const readProbes = {};
  try {
    const targetSha = await fixtureClient.getTargetBranchSha({ deadlineMs });
    readProbes.targetBranchRef = {
      ok: targetSha === envCheck.expectedSourceSha,
      detail: targetSha === envCheck.expectedSourceSha ? "exact-match" : "target-sha-mismatch",
    };
    if (!readProbes.targetBranchRef.ok) {
      return finalize(makeReport(false, "target-branch-sha-mismatch", { readProbes }));
    }

    const pr = await fixtureClient.getPullRequest(READ_PROBE_PR, { deadlineMs });
    readProbes.pullRequest = {
      ok: pr?.number === READ_PROBE_PR && pr?.base?.repo?.id === productionPolicy.repository_id,
      detail: pr?.number === READ_PROBE_PR ? `pr=${READ_PROBE_PR}` : "pr-mismatch",
    };

    const baseIncluded = await fixtureClient.isBaseIncluded(READ_PROBE_BASE_SHA, READ_PROBE_HEAD_SHA, { deadlineMs });
    readProbes.ancestryCompare = {
      ok: baseIncluded === true,
      detail: baseIncluded === true ? "base-included" : "not-included",
    };

    const diffRes = await fixtureClient.getImmutableDiff(READ_PROBE_BASE_SHA, READ_PROBE_HEAD_SHA, { deadlineMs });
    readProbes.immutableTreeDiff = {
      ok: Boolean(diffRes?.ok && diffRes?.complete && Array.isArray(diffRes.entries) && diffRes.entries.length > 0),
      detail: diffRes?.complete ? `entries=${diffRes.entries?.length ?? 0}` : `incomplete:${diffRes?.code ?? "unknown"}`,
    };

    const reviewsRes = await fixtureClient.listPullRequestReviews(READ_PROBE_PR, { deadlineMs });
    const hasExpectedReview = reviewsRes.complete && reviewsRes.reviews.some(r => r?.id === READ_PROBE_REVIEW_ID);
    readProbes.pullRequestReviews = {
      ok: hasExpectedReview,
      detail: reviewsRes.complete ? `count=${reviewsRes.reviews.length};found=${hasExpectedReview}` : "incomplete",
    };

    const filesRes = await fixtureClient.listPullRequestFiles(READ_PROBE_PR, { deadlineMs });
    readProbes.pullRequestFiles = {
      ok: filesRes.complete && filesRes.files.length > 0,
      detail: filesRes.complete ? `count=${filesRes.files.length}` : "incomplete",
    };

    const collabLogin = productionPolicy.repository.split("/")[0];
    const perm = await fixtureClient.getUserRepositoryPermission(collabLogin, { deadlineMs });
    readProbes.collaboratorPermission = {
      ok: productionPolicy.allowed_repository_permissions.includes(perm),
      detail: `permission=${typeof perm === "string" && /^[a-z]+$/.test(perm) ? perm : "unknown"}`,
    };

    const workflowRunsRes = await fixtureClient.listFullWorkflowRuns({ deadlineMs });
    const hasExpectedRunInList = workflowRunsRes.complete && workflowRunsRes.runs.some(r => r?.id === READ_PROBE_FULL_RUN_ID);
    readProbes.workflowRunsList = {
      ok: hasExpectedRunInList,
      detail: workflowRunsRes.complete ? `count=${workflowRunsRes.runs.length};found=${hasExpectedRunInList}` : "incomplete",
    };

    const runRes = await fixtureClient.getWorkflowRun(READ_PROBE_FULL_RUN_ID, { deadlineMs });
    readProbes.workflowRun = {
      ok: runRes.ok && runRes.run?.id === READ_PROBE_FULL_RUN_ID && runRes.run?.path === productionPolicy.workflow_path,
      detail: runRes.ok ? `run=${READ_PROBE_FULL_RUN_ID}` : `error=${runRes.error ?? "get-failed"}`,
    };

    const jobsRes = await fixtureClient.listWorkflowRunAttemptJobs(READ_PROBE_FULL_RUN_ID, READ_PROBE_FULL_RUN_ATTEMPT, { deadlineMs });
    readProbes.workflowRunJobs = {
      ok: jobsRes.complete && jobsRes.jobs.length > 0,
      detail: jobsRes.complete ? `count=${jobsRes.jobs.length}` : "incomplete",
    };
  } catch (error) {
    return finalize(makeReport(false, `read-probe-failed:${classifySafeErrorReason(error, "read-error")}`, { readProbes }));
  }

  if (Object.values(readProbes).some(p => !p.ok)) {
    return finalize(makeReport(false, "read-permission-probe-failed", { readProbes }));
  }
  if (clockMs() > deadlineMs) {
    return finalize(makeReport(false, "probe-deadline-exceeded", { readProbes }));
  }

  // 6. Confirm fixture ref does NOT already exist (never delete, reset, or rename if present!).
  try {
    const existing = await fixtureClient.readLedger({ deadlineMs });
    const existingHash = sha256Hex(Buffer.from(serializeLedger(existing.ledger, fixturePolicy), "utf8"));
    return finalize(makeReport(false, "fixture-ref-already-exists", {
      readProbes,
      cas: buildPartialCas(
        { rootBlobSha: null, rootTreeSha: null, rootCommitSha: null, rootLedgerSha256: null },
        { finalFixtureState: "exists", finalRefSha: existing.commitSha, finalLedgerSha256: existingHash },
      ),
    }));
  } catch (error) {
    if (!error?.stateUninitialized) {
      return finalize(makeReport(false, `fixture-preflight-failed:${classifySafeErrorReason(error, "preflight-error")}`, { readProbes }));
    }
  }

  // 7. Create orphan root commit S (parents: []) and fixture ref refs/heads/ci-dispatch-probe-158.
  const baseTsMs = clockMs();
  const rootNow = new Date(baseTsMs).toISOString();
  const rootLedger = createDisabledLedger({
    policy: fixturePolicy,
    policyDigest: fixturePolicyDigest,
    adoptedSourceSha: envCheck.expectedSourceSha,
    now: rootNow,
  });

  const rootProgress = {
    rootBlobSha: null,
    rootTreeSha: null,
    rootCommitSha: null,
    rootLedgerSha256: null,
    rootRefCreated: false,
  };

  try {
    await createOrphanFixtureRoot({
      guardedFetch: guard.guardedFetch,
      productionPolicy,
      fixturePolicy,
      token,
      rootLedger,
      progress: rootProgress,
    });
  } catch (error) {
    // Preserve all observed root object SHAs and perform bounded read-only reconciliation (no retry/DELETE).
    const reconciled = await reconcileFinalFixtureState({ fixtureClient, fixturePolicy, deadlineMs, clockMs });
    return finalize(makeReport(false, `fixture-root-create-failed:${classifySafeErrorReason(error, "root-create-error")}`, {
      readProbes,
      cas: buildPartialCas(rootProgress, reconciled),
    }));
  }

  // Read back S using existing client.readLedger and verify zero parents via Git Commit API.
  let rootZeroParentsVerified = false;
  try {
    const readRoot = await fixtureClient.readLedger({ deadlineMs });
    const readRootHash = sha256Hex(Buffer.from(serializeLedger(readRoot.ledger, fixturePolicy), "utf8"));
    if (readRoot.commitSha !== rootProgress.rootCommitSha || readRootHash !== rootProgress.rootLedgerSha256) {
      return finalize(makeReport(false, "fixture-root-readback-mismatch", {
        readProbes,
        cas: buildPartialCas(rootProgress, {
          finalFixtureState: "exists",
          finalRefSha: readRoot.commitSha,
          finalLedgerSha256: readRootHash,
        }),
      }));
    }

    const rootParentCheck = await fetchCommitParents({
      guardedFetch: guard.guardedFetch,
      productionPolicy,
      token,
      commitSha: rootProgress.rootCommitSha,
    });
    if (!rootParentCheck.ok || rootParentCheck.parents.length !== 0) {
      return finalize(makeReport(false, rootParentCheck.ok ? "fixture-root-not-orphan" : `fixture-root-parent-check-failed:${rootParentCheck.code}`, {
        readProbes,
        cas: buildPartialCas(rootProgress, {
          finalFixtureState: "exists",
          finalRefSha: readRoot.commitSha,
          finalLedgerSha256: readRootHash,
        }),
      }));
    }
    rootZeroParentsVerified = true;
  } catch (error) {
    const reconciled = await reconcileFinalFixtureState({ fixtureClient, fixturePolicy, deadlineMs, clockMs });
    return finalize(makeReport(false, `fixture-root-readback-failed:${classifySafeErrorReason(error, "readback-error")}`, {
      readProbes,
      cas: buildPartialCas(rootProgress, reconciled),
    }));
  }

  if (clockMs() > deadlineMs) {
    const reconciled = await reconcileFinalFixtureState({ fixtureClient, fixturePolicy, deadlineMs, clockMs });
    return finalize(makeReport(false, "probe-deadline-exceeded", {
      readProbes,
      cas: buildPartialCas(rootProgress, { rootZeroParentsVerified, ...reconciled }),
    }));
  }

  // 8. Construct two distinct independent disabled ledgers A and B from S, and run concurrent CAS.
  const ledgerA = createDisabledLedger({
    policy: fixturePolicy,
    policyDigest: fixturePolicyDigest,
    adoptedSourceSha: envCheck.expectedSourceSha,
    now: new Date(baseTsMs + 1000).toISOString(),
  });
  const ledgerB = createDisabledLedger({
    policy: fixturePolicy,
    policyDigest: fixturePolicyDigest,
    adoptedSourceSha: envCheck.expectedSourceSha,
    now: new Date(baseTsMs + 2000).toISOString(),
  });
  const ledgerASha256 = sha256Hex(Buffer.from(serializeLedger(ledgerA, fixturePolicy), "utf8"));
  const ledgerBSha256 = sha256Hex(Buffer.from(serializeLedger(ledgerB, fixturePolicy), "utf8"));

  const [settledA, settledB] = await Promise.allSettled([
    fixtureClient.compareAndSwapLedger({
      expectedParentSha: rootProgress.rootCommitSha,
      nextLedger: ledgerA,
      message: "ci-dispatch-probe: concurrent sibling candidate A",
    }),
    fixtureClient.compareAndSwapLedger({
      expectedParentSha: rootProgress.rootCommitSha,
      nextLedger: ledgerB,
      message: "ci-dispatch-probe: concurrent sibling candidate B",
    }),
  ]);
  // Ensure post-CAS final reconciliation always performs a fresh live GET.
  guard.clearCached422Gets();

  const summarizeCandidate = settled => {
    if (settled.status === "rejected") {
      return {
        ok: false,
        conflict: false,
        uncertain: true,
        commitSha: null,
        errorCode: classifySafeErrorReason(settled.reason, "cas-rejected"),
      };
    }
    const v = settled.value;
    return {
      ok: Boolean(v?.ok),
      conflict: Boolean(v?.conflict),
      uncertain: Boolean(v?.uncertain),
      commitSha: isSha(v?.commitSha) ? v.commitSha : null,
      errorCode: v?.ok ? null : (v?.conflict ? "confirmed-conflict" : "uncertain-cas-outcome"),
    };
  };

  const candA = summarizeCandidate(settledA);
  const candB = summarizeCandidate(settledB);

  // Bounded read-only final ref reconciliation (even on failure/uncertainty, never retry/DELETE).
  const reconciled = await reconcileFinalFixtureState({ fixtureClient, fixturePolicy, deadlineMs, clockMs });
  const casSummary = buildPartialCas(rootProgress, {
    rootZeroParentsVerified,
    candidateA: candA,
    candidateB: candB,
    ...reconciled,
  });

  // Fail closed on any uncertain outcome, both-succeeded, or both-failed.
  if (candA.uncertain || candB.uncertain) {
    return finalize(makeReport(false, "cas-outcome-uncertain", { readProbes, cas: casSummary }));
  }
  if (candA.ok && candB.ok) {
    return finalize(makeReport(false, "cas-atomicity-violation-both-succeeded", { readProbes, cas: casSummary }));
  }
  if (!candA.ok && !candB.ok) {
    return finalize(makeReport(false, "cas-both-failed", { readProbes, cas: casSummary }));
  }

  const winnerName = candA.ok ? "A" : "B";
  const loserName = candA.ok ? "B" : "A";
  const winner = candA.ok ? candA : candB;
  const loser = candA.ok ? candB : candA;
  const expectedWinnerLedgerSha256 = candA.ok ? ledgerASha256 : ledgerBSha256;
  casSummary.winner = winnerName;
  casSummary.loser = loserName;

  if (!loser.conflict || loser.uncertain) {
    return finalize(makeReport(false, "cas-loser-not-confirmed-conflict", { readProbes, cas: casSummary }));
  }

  // Verify candidate commits are distinct, neither equals S, and winner is among them.
  const createdCommits = guard.getSnapshot().createdCasCommitShas;
  if (createdCommits.length !== 2 || !createdCommits.includes(winner.commitSha)) {
    return finalize(makeReport(false, "cas-candidate-commit-count-mismatch", { readProbes, cas: casSummary }));
  }
  if (createdCommits[0] === createdCommits[1] || createdCommits.includes(rootProgress.rootCommitSha)) {
    return finalize(makeReport(false, "cas-candidate-commits-not-distinct", { readProbes, cas: casSummary }));
  }

  if (
    casSummary.finalReadError ||
    casSummary.finalFixtureState !== "exists" ||
    casSummary.finalRefSha !== winner.commitSha ||
    casSummary.finalLedgerSha256 !== expectedWinnerLedgerSha256
  ) {
    return finalize(makeReport(false, "cas-final-ref-mismatch", { readProbes, cas: casSummary }));
  }

  // Verify via Git Commit API that BOTH candidate commits have sole parent S.
  for (const commitSha of createdCommits) {
    const parentCheck = await fetchCommitParents({
      guardedFetch: guard.guardedFetch,
      productionPolicy,
      token,
      commitSha,
    });
    if (!parentCheck.ok) {
      return finalize(makeReport(false, `cas-sole-parent-read-failed:${parentCheck.code}`, { readProbes, cas: casSummary }));
    }
    if (parentCheck.parents.length !== 1 || parentCheck.parents[0] !== rootProgress.rootCommitSha) {
      return finalize(makeReport(false, "cas-sole-parent-verification-failed", { readProbes, cas: casSummary }));
    }
  }
  casSummary.soleParentVerified = true;

  // Final absolute deadline and transport invariant checks before declaring PASS.
  if (clockMs() > deadlineMs) {
    return finalize(makeReport(false, "probe-deadline-exceeded", { readProbes, cas: casSummary }));
  }
  const finalSnap = guard.getSnapshot();
  if (
    finalSnap.workflowDispatchAttempts !== 0 ||
    finalSnap.productionStateWrites !== 0 ||
    finalSnap.forbiddenRequestsBlocked !== 0 ||
    finalSnap.mutationsHalted
  ) {
    return finalize(makeReport(false, "probe-transport-invariant-violated", { readProbes, cas: casSummary }));
  }

  return finalize(makeReport(true, "probe-passed", { readProbes, cas: casSummary }));
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  runDispatchProbe().then(({ exitCode, report }) => {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    process.exitCode = exitCode;
  });
}
