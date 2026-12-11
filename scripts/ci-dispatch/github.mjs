import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fullRunTitle, latestRun } from "../ci-readiness.mjs";
import { isSha } from "../ci-reviewed-ref.mjs";
import {
  EXPECTED_API_BASE_URL,
  EXPECTED_API_VERSION,
  diffImmutableGitTrees,
  isPositiveSafeInteger,
  parseDispatchComment,
  parseRawGitDiffTreeZ,
  parseStrictIsoUtc,
  parseStrictJson,
  sanitizeBoundedReason,
  verifyApprovalAndRequest,
  verifyCurrentPrSnapshot,
} from "./contract.mjs";
import {
  assertControllerAttemptAllowed,
  checkPriorTerminalReapproval,
  consumeApprovalAndReserve,
  createDisabledLedger,
  evaluateExistingRunsGate,
  normalizeTuple,
  parseLedgerJson,
  reconcileActiveSlotTerminalState,
  recordAuditObservation,
  recordDispatchConfirmed,
  recordDispatchUncertain,
  serializeLedger,
  tupleKey,
  verifyRunIdentityForSlot,
} from "./state.mjs";

const MAX_REVIEW_PAGES = 10;
const MAX_FILE_PAGES = 30;
const MAX_RUN_PAGES = 5;
const MAX_JOB_PAGES = 5;
const DEFAULT_MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
const MAX_STREAM_CANCEL_WAIT_MS = 250;
const CANDIDATE_WINDOW_LEAD_MS = 60_000;
const CANDIDATE_WINDOW_LAG_MS = 300_000;

/**
 * Maps arbitrary transport/runtime errors to controlled, fixed ASCII reason
 * codes safe for persistent ledger storage (never persisting raw exception
 * text or untrusted HTTP response bodies).
 */
export function classifySafeErrorReason(error, fallbackCode = "transport-error") {
  if (!error || typeof error !== "object") return fallbackCode;
  if (typeof error.reasonCode === "string" && /^[a-z0-9][a-z0-9._:-]{0,63}$/.test(error.reasonCode)) {
    return error.reasonCode;
  }
  if (error.deadlineExceeded) return "reconcile-deadline-exceeded";
  if (error.bodyLimitExceeded) return "response-body-limit-exceeded";
  if (error.redirectRejected) return Number.isInteger(error.status) ? `redirect-rejected-${error.status}` : "redirect-rejected";
  if (Number.isInteger(error.status)) return `http-status-${error.status}`;
  if (error.name === "AbortError" || error.timedOut) return "request-timeout";
  if (error.networkError) return "network-transport-error";
  return fallbackCode;
}

function hasNextLink(linkHeader) {
  return typeof linkHeader === "string" && /<[^>]+>;\s*rel="next"/.test(linkHeader);
}

function assertFixedApiUrl(baseUrl, path) {
  if (baseUrl !== EXPECTED_API_BASE_URL) {
    throw new Error(`Refusing non-canonical API base URL: ${baseUrl}`);
  }
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") || path.includes("://")) {
    throw new Error(`Refusing unsafe API path: ${String(path)}`);
  }
  const url = new URL(path, baseUrl);
  if (url.origin !== EXPECTED_API_BASE_URL) {
    throw new Error(`Resolved URL escaped fixed API origin: ${url.origin}`);
  }
  return url.toString();
}

/**
 * Reads response body while holding the active AbortSignal timeout and enforcing
 * a hard byte ceiling so slow or unbounded response bodies cannot escape budget.
 * Stream cancellation on overflow is bounded and abort-aware.
 */
async function readResponseTextBounded(response, maxBytes, signal) {
  if (signal?.aborted) {
    const err = signal.reason instanceof Error ? signal.reason : new Error("Request aborted");
    err.timedOut = true;
    err.reasonCode = "request-timeout";
    throw err;
  }

  const raceAbort = promise => new Promise((resolve, reject) => {
    const onAbort = () => {
      const err = signal.reason instanceof Error ? signal.reason : new Error("Request timed out during body read");
      err.timedOut = true;
      err.reasonCode = "request-timeout";
      reject(err);
    };
    if (signal?.aborted) return onAbort();
    signal?.addEventListener("abort", onAbort, { once: true });
    promise.then(
      val => { signal?.removeEventListener("abort", onAbort); resolve(val); },
      err => { signal?.removeEventListener("abort", onAbort); reject(err); },
    );
  });

  if (response.body && typeof response.body.getReader === "function") {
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
          // Best-effort, bounded, abort-aware stream cancel so an overflowing/stalled body cannot hang.
          let cancelTimer = null;
          try {
            const cancelDone = Promise.resolve().then(() => reader.cancel()).catch(() => {});
            const cancelCap = new Promise(resolve => {
              cancelTimer = setTimeout(resolve, MAX_STREAM_CANCEL_WAIT_MS);
              cancelTimer.unref?.();
            });
            await raceAbort(Promise.race([cancelDone, cancelCap])).catch(() => {});
          } finally {
            if (cancelTimer !== null) clearTimeout(cancelTimer);
          }
          const err = new Error(`Response body exceeded maximum ${maxBytes} bytes`);
          err.bodyLimitExceeded = true;
          err.reasonCode = "response-body-limit-exceeded";
          throw err;
        }
        chunks.push(buf);
      }
      return Buffer.concat(chunks, total).toString("utf8");
    } finally {
      try { reader.releaseLock(); } catch { /* Lock already released. */ }
    }
  }

  const text = await raceAbort(response.text());
  if (Buffer.byteLength(text, "utf8") > maxBytes) {
    const err = new Error(`Response body exceeded maximum ${maxBytes} bytes`);
    err.bodyLimitExceeded = true;
    err.reasonCode = "response-body-limit-exceeded";
    throw err;
  }
  return text;
}

/**
 * Reads an immutable raw Git diff between exact (baseSha, headSha) directly
 * from Git objects (`git diff-tree -r --raw --no-renames -z`) without checking
 * out or executing any PR code.
 */
export function readImmutableGitDiff({ gitDir, baseSha, headSha }) {
  if (!isSha(baseSha) || !isSha(headSha)) {
    return { ok: false, complete: false, code: "invalid-diff-shas", reason: "Invalid baseSha or headSha" };
  }
  const rawOutput = execFileSync(
    "git",
    ["--git-dir", gitDir, "diff-tree", "-r", "--raw", "--no-renames", "-z", baseSha, headSha],
    { encoding: "utf8", maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] },
  );
  return parseRawGitDiffTreeZ({ baseSha, headSha, rawOutput });
}

export function createGitHubDispatchClient({
  policy,
  token,
  fetchImpl = fetch,
  requestTimeoutMs = 15_000,
  maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
  clockMs = () => Date.now(),
}) {
  if (!token || typeof token !== "string") {
    throw new Error("GitHub client requires a non-empty token");
  }
  if (policy.api_base_url !== EXPECTED_API_BASE_URL) {
    throw new Error(`Unsupported API base URL in policy: ${policy.api_base_url}`);
  }
  if (policy.api_version !== EXPECTED_API_VERSION) {
    throw new Error(`Unsupported API version in policy: ${policy.api_version}`);
  }
  const workflowFile = policy.workflow_path.split("/").pop();
  const repoPrefix = `/repos/${policy.repository}`;

  async function apiRequest(method, path, { body = undefined, allowStatuses = [200], deadlineMs = null } = {}) {
    let effectiveTimeoutMs = requestTimeoutMs;
    if (deadlineMs !== null) {
      const remaining = deadlineMs - clockMs();
      if (remaining <= 0) {
        const err = new Error(`GitHub ${method} ${path} skipped: reconciliation deadline exhausted`);
        err.deadlineExceeded = true;
        err.reasonCode = "reconcile-deadline-exceeded";
        err.uncertain = method !== "GET";
        throw err;
      }
      effectiveTimeoutMs = Math.min(requestTimeoutMs, remaining);
    }

    const url = assertFixedApiUrl(policy.api_base_url, path);
    const headers = {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": policy.api_version,
      "User-Agent": "amfv-ci-dispatch-controller",
    };
    if (body !== undefined) headers["Content-Type"] = "application/json";

    const controller = new AbortController();
    const timer = setTimeout(() => {
      const timeoutErr = new Error(`Request timed out after ${effectiveTimeoutMs}ms`);
      timeoutErr.timedOut = true;
      timeoutErr.reasonCode = "request-timeout";
      controller.abort(timeoutErr);
    }, effectiveTimeoutMs);

    let response;
    let text;
    try {
      // Never follow redirects automatically so Authorization headers cannot leak to other hosts.
      response = await fetchImpl(url, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        redirect: "manual",
        signal: controller.signal,
      });

      if (response.status >= 300 && response.status < 400) {
        const err = new Error(`GitHub ${method} ${path} rejected HTTP redirect (${response.status})`);
        err.redirectRejected = true;
        err.status = response.status;
        err.reasonCode = `redirect-rejected-${response.status}`;
        err.uncertain = method !== "GET";
        throw err;
      }

      // Hold the per-request timeout through the ENTIRE body read and enforce byte cap.
      text = await readResponseTextBounded(response, maxResponseBytes, controller.signal);
    } catch (error) {
      if (error.redirectRejected) throw error;
      const reasonCode = error.bodyLimitExceeded
        ? "response-body-limit-exceeded"
        : (error.timedOut || controller.signal.aborted)
          ? "request-timeout"
          : "network-transport-error";
      const safeDetail = reasonCode === "response-body-limit-exceeded"
        ? `response body exceeded maximum ${maxResponseBytes} bytes`
        : reasonCode === "request-timeout"
          ? `request timed out after ${effectiveTimeoutMs}ms`
          : "network transport error";
      const err = new Error(`GitHub ${method} ${path} failed (${reasonCode}: ${safeDetail})`);
      err.networkError = true;
      err.timedOut = Boolean(error.timedOut || controller.signal.aborted);
      err.bodyLimitExceeded = Boolean(error.bodyLimitExceeded);
      err.reasonCode = reasonCode;
      err.uncertain = true;
      throw err;
    } finally {
      clearTimeout(timer);
    }

    let json = null;
    if (text.length > 0) {
      try {
        json = parseStrictJson(text, { maxBytes: maxResponseBytes, maxDepth: 32 });
      } catch {
        json = null;
      }
    }

    if (!allowStatuses.includes(response.status)) {
      const err = new Error(`GitHub ${method} ${path} failed with HTTP ${response.status}`);
      err.status = response.status;
      err.reasonCode = `http-status-${response.status}`;
      err.uncertain = method !== "GET" && response.status >= 500;
      throw err;
    }

    return {
      status: response.status,
      headers: response.headers,
      json,
      text,
    };
  }

  async function paginateArray(path, maxPages, { uniqueKey = null, deadlineMs = null } = {}) {
    const items = [];
    const seen = new Set();
    for (let page = 1; page <= maxPages; page++) {
      const sep = path.includes("?") ? "&" : "?";
      const res = await apiRequest("GET", `${path}${sep}per_page=100&page=${page}`, { deadlineMs });
      if (!Array.isArray(res.json)) {
        return { items, complete: false, reason: `Expected array response for ${path}` };
      }
      for (const item of res.json) {
        if (!item || typeof item !== "object" || Array.isArray(item)) {
          return { items, complete: false, reason: `Malformed item in ${path}` };
        }
        if (uniqueKey) {
          const k = item[uniqueKey];
          if (k === undefined || k === null || seen.has(k)) {
            return { items, complete: false, reason: `Missing or duplicate ${uniqueKey} in ${path}` };
          }
          seen.add(k);
        }
        items.push(item);
      }
      const next = hasNextLink(res.headers?.get?.("link"));
      if (!next && res.json.length < 100) {
        return { items, complete: true };
      }
      if (page === maxPages && (next || res.json.length === 100)) {
        return { items, complete: false, reason: `Pagination cap (${maxPages} pages) reached for ${path}` };
      }
    }
    return { items, complete: false, reason: "Pagination loop exhausted" };
  }

  async function paginateKeyed(path, key, maxPages, { deadlineMs = null } = {}) {
    const items = [];
    const seenIds = new Set();
    let expectedTotal = null;
    for (let page = 1; page <= maxPages; page++) {
      const sep = path.includes("?") ? "&" : "?";
      const res = await apiRequest("GET", `${path}${sep}per_page=100&page=${page}`, { deadlineMs });
      const pageItems = res.json?.[key];
      const totalCount = res.json?.total_count;
      if (!Array.isArray(pageItems) || !Number.isInteger(totalCount) || totalCount < 0) {
        return { items, complete: false, reason: `Malformed paged response for ${path}` };
      }
      if (expectedTotal === null) {
        expectedTotal = totalCount;
      } else if (totalCount !== expectedTotal) {
        return { items, complete: false, reason: `total_count drifted during pagination of ${path} (${expectedTotal} -> ${totalCount})` };
      }
      for (const item of pageItems) {
        if (!item || typeof item !== "object" || !isPositiveSafeInteger(item.id)) {
          return { items, complete: false, reason: `Malformed entry without positive integer id in ${path}` };
        }
        if (seenIds.has(item.id)) {
          return { items, complete: false, reason: `Duplicate id ${item.id} observed during pagination of ${path}` };
        }
        seenIds.add(item.id);
        items.push(item);
      }
      const next = hasNextLink(res.headers?.get?.("link"));
      if (items.length === expectedTotal && !next) {
        return { items, complete: true };
      }
      if (items.length > expectedTotal) {
        return { items, complete: false, reason: `Fetched item count (${items.length}) exceeded total_count (${expectedTotal}) for ${path}` };
      }
      if (pageItems.length === 0) {
        return { items, complete: false, reason: `Incomplete pagination for ${path} (${items.length}/${expectedTotal})` };
      }
    }
    return { items, complete: false, reason: `Pagination cap (${maxPages} pages) reached for ${path}` };
  }

  return {
    async getPullRequest(prNumber, opts = {}) {
      if (!isPositiveSafeInteger(prNumber)) throw new Error("Invalid PR number");
      const res = await apiRequest("GET", `${repoPrefix}/pulls/${prNumber}`, opts);
      return res.json;
    },

    async getBranchSha(branchName, opts = {}) {
      if (typeof branchName !== "string" || branchName.length === 0 || branchName.includes("..")) {
        throw new Error("Invalid branch name");
      }
      const encoded = branchName.split("/").map(encodeURIComponent).join("/");
      const res = await apiRequest("GET", `${repoPrefix}/git/ref/heads/${encoded}`, opts);
      const returnedRef = res.json?.ref;
      const objectType = res.json?.object?.type;
      const sha = res.json?.object?.sha;
      if (returnedRef !== `refs/heads/${branchName}`) {
        const err = new Error("Branch ref response identity mismatch from GitHub API");
        err.reasonCode = "branch-ref-identity-mismatch";
        throw err;
      }
      if (objectType !== "commit") {
        const err = new Error("Branch ref response object type must be commit");
        err.reasonCode = "branch-ref-non-commit";
        throw err;
      }
      if (!isSha(sha)) {
        const err = new Error("Invalid branch SHA from GitHub API");
        err.reasonCode = "invalid-branch-sha";
        throw err;
      }
      return sha;
    },

    async getTargetBranchSha(opts = {}) {
      return this.getBranchSha(policy.target_branch, opts);
    },

    async isBaseIncluded(baseSha, headSha, opts = {}) {
      if (!isSha(baseSha) || !isSha(headSha)) throw new Error("Invalid SHA for ancestry compare");
      const res = await apiRequest("GET", `${repoPrefix}/compare/${baseSha}...${headSha}`, opts);
      return (res.json?.status === "ahead" || res.json?.status === "identical") && res.json?.behind_by === 0;
    },

    /**
     * Fetches the two immutable Git trees for exact (baseSha, headSha) and
     * computes a complete mode-preserving diff. Verifies returned commit/tree
     * SHAs against requested objects, array shape, and explicit truncated===false.
     */
    async getImmutableDiff(baseSha, headSha, opts = {}) {
      if (!isSha(baseSha) || !isSha(headSha)) {
        return { ok: false, complete: false, code: "invalid-diff-shas", reason: "Invalid baseSha or headSha" };
      }
      const [baseCommitRes, headCommitRes] = await Promise.all([
        apiRequest("GET", `${repoPrefix}/git/commits/${baseSha}`, opts),
        apiRequest("GET", `${repoPrefix}/git/commits/${headSha}`, opts),
      ]);
      if (baseCommitRes.json?.sha !== baseSha || headCommitRes.json?.sha !== headSha) {
        return {
          ok: false,
          complete: false,
          code: "commit-identity-mismatch",
          reason: "Returned Git commit SHA did not match requested immutable base/head SHA",
        };
      }
      const baseTreeSha = baseCommitRes.json?.tree?.sha;
      const headTreeSha = headCommitRes.json?.tree?.sha;
      if (!isSha(baseTreeSha) || !isSha(headTreeSha)) {
        return { ok: false, complete: false, code: "invalid-tree", reason: "Commit tree SHA missing from GitHub API" };
      }
      const [baseTreeRes, headTreeRes] = await Promise.all([
        apiRequest("GET", `${repoPrefix}/git/trees/${baseTreeSha}?recursive=1`, opts),
        apiRequest("GET", `${repoPrefix}/git/trees/${headTreeSha}?recursive=1`, opts),
      ]);
      if (baseTreeRes.json?.sha !== baseTreeSha || headTreeRes.json?.sha !== headTreeSha) {
        return {
          ok: false,
          complete: false,
          code: "tree-identity-mismatch",
          reason: "Returned Git tree SHA did not match requested commit tree SHA",
        };
      }
      if (!Array.isArray(baseTreeRes.json?.tree) || !Array.isArray(headTreeRes.json?.tree)) {
        return {
          ok: false,
          complete: false,
          code: "invalid-tree",
          reason: "Git tree response did not contain a valid tree array",
        };
      }
      if (baseTreeRes.json?.truncated !== false || headTreeRes.json?.truncated !== false) {
        return {
          ok: false,
          complete: false,
          code: "truncated-tree",
          reason: "Git tree response truncated flag was not explicitly false; failing closed",
        };
      }
      return diffImmutableGitTrees({
        baseSha,
        headSha,
        baseTree: baseTreeRes.json.tree,
        headTree: headTreeRes.json.tree,
        baseTruncated: false,
        headTruncated: false,
      });
    },

    async listPullRequestReviews(prNumber, opts = {}) {
      if (!isPositiveSafeInteger(prNumber)) throw new Error("Invalid PR number");
      const res = await paginateArray(`${repoPrefix}/pulls/${prNumber}/reviews`, MAX_REVIEW_PAGES, {
        uniqueKey: "id",
        deadlineMs: opts.deadlineMs ?? null,
      });
      return { reviews: res.items, complete: res.complete, reason: res.reason ?? null };
    },

    async listPullRequestFiles(prNumber, opts = {}) {
      if (!isPositiveSafeInteger(prNumber)) throw new Error("Invalid PR number");
      const res = await paginateArray(`${repoPrefix}/pulls/${prNumber}/files`, MAX_FILE_PAGES, {
        uniqueKey: "filename",
        deadlineMs: opts.deadlineMs ?? null,
      });
      return { files: res.items, complete: res.complete, reason: res.reason ?? null };
    },

    async getUserRepositoryPermission(login, opts = {}) {
      if (typeof login !== "string" || !/^[A-Za-z0-9-]+(?:\[bot\])?$/.test(login)) {
        return "none";
      }
      const res = await apiRequest(
        "GET",
        `${repoPrefix}/collaborators/${encodeURIComponent(login)}/permission`,
        { allowStatuses: [200, 404], deadlineMs: opts.deadlineMs ?? null },
      );
      if (res.status === 404) return "none";
      return typeof res.json?.permission === "string" ? res.json.permission : "none";
    },

    async listFullWorkflowRuns(opts = {}) {
      const res = await paginateKeyed(
        `${repoPrefix}/actions/workflows/${encodeURIComponent(workflowFile)}/runs`,
        "workflow_runs",
        MAX_RUN_PAGES,
        { deadlineMs: opts.deadlineMs ?? null },
      );
      return { runs: res.items, complete: res.complete, reason: res.reason ?? null };
    },

    async getWorkflowRun(runId, opts = {}) {
      if (!isPositiveSafeInteger(runId)) throw new Error("Invalid workflow run ID");
      const res = await apiRequest("GET", `${repoPrefix}/actions/runs/${runId}`, {
        allowStatuses: [200, 404],
        deadlineMs: opts.deadlineMs ?? null,
      });
      if (res.status === 404) return { ok: false, status: 404, run: null, error: "run-not-found-404" };
      return { ok: true, status: 200, run: res.json, error: null };
    },

    async listWorkflowRunAttemptJobs(runId, runAttempt, opts = {}) {
      if (!isPositiveSafeInteger(runId) || !isPositiveSafeInteger(runAttempt)) {
        throw new Error("Invalid runId or runAttempt");
      }
      const res = await paginateKeyed(
        `${repoPrefix}/actions/runs/${runId}/attempts/${runAttempt}/jobs`,
        "jobs",
        MAX_JOB_PAGES,
        { deadlineMs: opts.deadlineMs ?? null },
      );
      return { jobs: res.items, complete: res.complete, reason: res.reason ?? null };
    },

    /**
     * Issues exactly ONE workflow_dispatch POST using API 2026-03-10.
     * Never sends `return_run_details`, never retries, never follows redirects.
     */
    async dispatchWorkflow({ ref, inputs }) {
      if (typeof ref !== "string" || ref.length === 0) throw new Error("dispatchWorkflow requires ref");
      if (!isSha(inputs?.head_sha) || !isSha(inputs?.base_sha)) {
        throw new Error("dispatchWorkflow requires full 40-char head_sha and base_sha");
      }
      if (inputs?.save_evidence !== "false" && inputs?.save_evidence !== false) {
        throw new Error("C1 dispatchWorkflow requires save_evidence=false");
      }
      const payload = {
        ref,
        inputs: {
          head_sha: inputs.head_sha,
          base_sha: inputs.base_sha,
          save_evidence: "false",
        },
      };
      const res = await apiRequest(
        "POST",
        `${repoPrefix}/actions/workflows/${encodeURIComponent(workflowFile)}/dispatches`,
        { body: payload, allowStatuses: [200] },
      );
      const runId = res.json?.workflow_run_id;
      const runUrl = res.json?.run_url;
      const htmlUrl = res.json?.html_url;
      const expectedRunUrl = `${EXPECTED_API_BASE_URL}${repoPrefix}/actions/runs/${runId}`;
      const expectedHtmlPrefix = `https://github.com/${policy.repository}/actions/runs/${runId}`;
      if (
        !isPositiveSafeInteger(runId) ||
        runUrl !== expectedRunUrl ||
        typeof htmlUrl !== "string" ||
        !htmlUrl.startsWith(expectedHtmlPrefix)
      ) {
        const err = new Error("Dispatch HTTP 200 response lacked valid workflow_run_id/run_url/html_url");
        err.uncertain = true;
        throw err;
      }
      return {
        ok: true,
        status: 200,
        workflowRunId: runId,
        runUrl,
        htmlUrl,
      };
    },

    // Git Data API methods for non-force fast-forward CAS on the data-only state branch.
    async readLedger(opts = {}) {
      const encoded = policy.state_branch.split("/").map(encodeURIComponent).join("/");
      const refRes = await apiRequest("GET", `${repoPrefix}/git/ref/heads/${encoded}`, {
        ...opts,
        allowStatuses: [200, 404],
      });
      if (refRes.status === 404) {
        const err = new Error(`State branch ${policy.state_branch} is uninitialized (HTTP 404)`);
        err.stateUninitialized = true;
        err.status = 404;
        err.reasonCode = "state-branch-uninitialized";
        throw err;
      }
      if (refRes.json?.ref !== `refs/heads/${policy.state_branch}` || refRes.json?.object?.type !== "commit") {
        const err = new Error("State branch ref response identity/type mismatch");
        err.reasonCode = "state-ref-identity-mismatch";
        throw err;
      }
      const commitSha = refRes.json?.object?.sha;
      if (!isSha(commitSha)) {
        const err = new Error("State branch ref did not return a valid commit SHA");
        err.reasonCode = "state-ref-invalid-sha";
        throw err;
      }

      const commitRes = await apiRequest("GET", `${repoPrefix}/git/commits/${commitSha}`, opts);
      if (commitRes.json?.sha !== commitSha) {
        const err = new Error("State branch commit SHA identity mismatch");
        err.reasonCode = "state-commit-identity-mismatch";
        throw err;
      }
      const treeSha = commitRes.json?.tree?.sha;
      if (!isSha(treeSha)) {
        const err = new Error("State branch commit missing tree SHA");
        err.reasonCode = "state-commit-missing-tree";
        throw err;
      }

      const treeRes = await apiRequest("GET", `${repoPrefix}/git/trees/${treeSha}`, opts);
      if (treeRes.json?.sha !== treeSha || treeRes.json?.truncated !== false || !Array.isArray(treeRes.json?.tree)) {
        const err = new Error("State branch tree is missing, mismatched, or truncated");
        err.reasonCode = "state-tree-invalid";
        throw err;
      }
      if (treeRes.json.tree.length !== 1) {
        const err = new Error(`State branch must contain exactly one data file (found ${treeRes.json.tree.length})`);
        err.reasonCode = "state-tree-not-single-file";
        throw err;
      }
      const entry = treeRes.json.tree[0];
      if (entry.path !== policy.state_file || entry.type !== "blob" || entry.mode !== "100644" || !isSha(entry.sha)) {
        const err = new Error("State branch tree violates data-only single-file contract");
        err.reasonCode = "state-tree-contract-violation";
        throw err;
      }

      const blobRes = await apiRequest("GET", `${repoPrefix}/git/blobs/${entry.sha}`, opts);
      if (blobRes.json?.sha !== entry.sha || blobRes.json?.encoding !== "base64" || typeof blobRes.json?.content !== "string") {
        const err = new Error("State branch blob missing valid SHA or base64 content");
        err.reasonCode = "state-blob-invalid";
        throw err;
      }
      const rawText = Buffer.from(blobRes.json.content.replace(/\n/g, ""), "base64").toString("utf8");
      const ledger = parseLedgerJson(rawText, policy);
      return { commitSha, ledger };
    },

    async compareAndSwapLedger({ expectedParentSha, nextLedger, message }) {
      if (!isSha(expectedParentSha)) throw new Error("expectedParentSha must be a valid 40-char SHA");
      const serialized = serializeLedger(nextLedger, policy);
      const blobRes = await apiRequest(
        "POST",
        `${repoPrefix}/git/blobs`,
        { body: { content: serialized, encoding: "utf-8" }, allowStatuses: [201] },
      );
      const blobSha = blobRes.json?.sha;
      if (!isSha(blobSha)) throw new Error("Failed to create ledger blob");

      // Omit base_tree so the state branch remains strictly single-file data-only.
      const treeRes = await apiRequest(
        "POST",
        `${repoPrefix}/git/trees`,
        {
          body: {
            tree: [{ path: policy.state_file, mode: "100644", type: "blob", sha: blobSha }],
          },
          allowStatuses: [201],
        },
      );
      const treeSha = treeRes.json?.sha;
      if (!isSha(treeSha)) throw new Error("Failed to create ledger tree");

      const commitRes = await apiRequest(
        "POST",
        `${repoPrefix}/git/commits`,
        {
          body: {
            message,
            tree: treeSha,
            parents: [expectedParentSha],
          },
          allowStatuses: [201],
        },
      );
      const newCommitSha = commitRes.json?.sha;
      if (!isSha(newCommitSha)) throw new Error("Failed to create ledger commit");

      const encoded = policy.state_branch.split("/").map(encodeURIComponent).join("/");
      const expectedRef = `refs/heads/${policy.state_branch}`;
      try {
        const patchRes = await apiRequest(
          "PATCH",
          `${repoPrefix}/git/refs/heads/${encoded}`,
          { body: { sha: newCommitSha, force: false }, allowStatuses: [200] },
        );
        // Verify returned ref and SHA match the requested commit; treat malformed 200 as uncertain.
        if (patchRes.json?.ref !== expectedRef || patchRes.json?.object?.sha !== newCommitSha) {
          return {
            ok: false,
            commitSha: null,
            conflict: false,
            uncertain: true,
            error: "PATCH ref returned malformed or mismatched ref/SHA",
          };
        }
        return { ok: true, commitSha: newCommitSha, conflict: false, uncertain: false };
      } catch (error) {
        if (error.status === 422) {
          // Only classify HTTP 422 as a confirmed non-fast-forward conflict if the branch actually advanced.
          try {
            const currentRefRes = await apiRequest("GET", `${repoPrefix}/git/ref/heads/${encoded}`);
            const currentSha = currentRefRes.json?.object?.sha;
            if (isSha(currentSha) && currentSha !== expectedParentSha) {
              return {
                ok: false,
                commitSha: null,
                conflict: true,
                uncertain: false,
                error: "Ref advanced before non-fast-forward update",
              };
            }
          } catch {
            /* Failed verification of branch advancement stays uncertain. */
          }
          return {
            ok: false,
            commitSha: null,
            conflict: false,
            uncertain: true,
            error: "HTTP 422 on ref PATCH without confirmed branch advancement",
          };
        }
        return {
          ok: false,
          commitSha: null,
          conflict: false,
          uncertain: true,
          error: sanitizeBoundedReason(error.message),
        };
      }
    },
  };
}

/**
 * Local bare-Git ledger store implementing real Git sibling-commit non-force
 * fast-forward CAS (`git push` without `--force`) for offline concurrency tests.
 * Performs zero network I/O.
 */
export function createBareGitLedgerStore({ bareRepoDir, policy }) {
  const refName = `refs/heads/${policy.state_branch}`;
  const gitBare = (args, input = undefined) => execFileSync("git", ["--git-dir", bareRepoDir, ...args], {
    input,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  }).trim();

  function buildCommitInScratch(parentSha, serializedLedger, message) {
    const scratch = mkdtempSync(join(tmpdir(), "amfv-dispatch-cas-"));
    const gitScratch = (args, input = undefined) => execFileSync("git", args, {
      cwd: scratch,
      input,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "ci-dispatch-test",
        GIT_AUTHOR_EMAIL: "ci-dispatch@example.invalid",
        GIT_COMMITTER_NAME: "ci-dispatch-test",
        GIT_COMMITTER_EMAIL: "ci-dispatch@example.invalid",
      },
      stdio: ["pipe", "pipe", "pipe"],
    }).trim();

    try {
      gitScratch(["init", "--quiet"]);
      gitScratch(["remote", "add", "origin", bareRepoDir]);
      if (parentSha) {
        gitScratch(["fetch", "--quiet", "origin", refName]);
      }
      const blobSha = gitScratch(["hash-object", "-w", "--stdin"], serializedLedger);
      const treeSha = gitScratch(["mktree"], `100644 blob ${blobSha}\t${policy.state_file}\n`);
      const commitArgs = parentSha
        ? ["commit-tree", treeSha, "-p", parentSha, "-m", message]
        : ["commit-tree", treeSha, "-m", message];
      const commitSha = gitScratch(commitArgs);
      return { scratch, commitSha };
    } catch (error) {
      rmSync(scratch, { recursive: true, force: true });
      throw error;
    }
  }

  return {
    initDisabledLedger({ policyDigest, adoptedSourceSha, now }) {
      const ledger = createDisabledLedger({ policy, policyDigest, adoptedSourceSha, now });
      const serialized = serializeLedger(ledger, policy);
      const { scratch, commitSha } = buildCommitInScratch(null, serialized, "chore(ci-dispatch): initialize disabled ledger");
      try {
        execFileSync("git", ["push", "--quiet", "origin", `${commitSha}:${refName}`], {
          cwd: scratch,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
        });
      } finally {
        rmSync(scratch, { recursive: true, force: true });
      }
      return { commitSha, ledger };
    },

    readLedger() {
      const commitSha = gitBare(["rev-parse", "--verify", "--quiet", refName]);
      if (!isSha(commitSha)) throw new Error(`State branch ${refName} is missing`);
      const treeLines = gitBare(["ls-tree", "-r", commitSha]).split("\n").filter(Boolean);
      if (treeLines.length !== 1) {
        throw new Error(`State branch must contain exactly one data file (found ${treeLines.length})`);
      }
      const match = /^100644 blob ([0-9a-f]{40})\t(.+)$/.exec(treeLines[0]);
      if (!match || match[2] !== policy.state_file) {
        throw new Error(`State branch tree entry violates data-only single-file contract: ${treeLines[0]}`);
      }
      const rawText = gitBare(["cat-file", "-p", match[1]]);
      const ledger = parseLedgerJson(rawText, policy);
      return { commitSha, ledger };
    },

    async compareAndSwapLedger({ expectedParentSha, nextLedger, message, onBeforeRefUpdate }) {
      if (!isSha(expectedParentSha)) throw new Error("expectedParentSha must be a 40-char SHA");
      const serialized = serializeLedger(nextLedger, policy);
      const { scratch, commitSha } = buildCommitInScratch(expectedParentSha, serialized, message);
      try {
        if (onBeforeRefUpdate) {
          await onBeforeRefUpdate({ parentSha: expectedParentSha, commitSha });
        }
        // Non-force push: real Git rejects sibling commits with non-fast-forward.
        execFileSync("git", ["push", "origin", `${commitSha}:${refName}`], {
          cwd: scratch,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
        });
        return { ok: true, commitSha, conflict: false, uncertain: false };
      } catch (error) {
        const stderr = String(error.stderr ?? error.message ?? "");
        if (/non-fast-forward|fetch first|rejected/i.test(stderr)) {
          return { ok: false, commitSha: null, conflict: true, uncertain: false, error: sanitizeBoundedReason(stderr) };
        }
        return { ok: false, commitSha: null, conflict: false, uncertain: true, error: sanitizeBoundedReason(stderr) };
      } finally {
        rmSync(scratch, { recursive: true, force: true });
      }
    },
  };
}

function findCandidateRuns({ runs, policy, tuple, headRef, postStartedAtMs, postFinishedAtMs }) {
  const expectedTitle = fullRunTitle(tuple.head, tuple.base);
  const windowStart = postStartedAtMs - CANDIDATE_WINDOW_LEAD_MS;
  const windowEnd = postFinishedAtMs + CANDIDATE_WINDOW_LAG_MS;
  return runs
    .filter(r => {
      if (!r || r.path !== policy.workflow_path || r.event !== "workflow_dispatch") return false;
      if (r.head_sha !== tuple.head || r.head_branch !== headRef || r.display_title !== expectedTitle) return false;
      const created = r.created_at ? Date.parse(r.created_at) : NaN;
      if (!Number.isFinite(created)) return false;
      return created >= windowStart && created <= windowEnd;
    })
    .map(r => r.id)
    .filter(isPositiveSafeInteger);
}

async function fetchRunsGateState({ github, policy, tuple, prNumber }) {
  const runsRes = await github.listFullWorkflowRuns();
  const rawRuns = Array.isArray(runsRes.runs) ? runsRes.runs : [];
  const fullRuns = rawRuns.filter(r => r && typeof r === "object" && r.path === policy.workflow_path);
  const headRuns = fullRuns.filter(r => r.head_sha === tuple.head && r.event === "workflow_dispatch");
  const validTimedHeadRuns = headRuns.filter(
    r => isPositiveSafeInteger(r.id) && isPositiveSafeInteger(r.run_attempt) && r.run_started_at && !Number.isNaN(Date.parse(r.run_started_at)),
  );
  const latestHeadRun = latestRun(validTimedHeadRuns);
  const expectedTitle = fullRunTitle(tuple.head, tuple.base);

  let jobsRes = { jobs: [], complete: true };
  if (
    latestHeadRun &&
    latestHeadRun.display_title === expectedTitle &&
    latestHeadRun.status === "completed" &&
    latestHeadRun.conclusion === "success"
  ) {
    try {
      jobsRes = await github.listWorkflowRunAttemptJobs(latestHeadRun.id, latestHeadRun.run_attempt);
    } catch {
      jobsRes = { jobs: [], complete: false };
    }
  }

  return evaluateExistingRunsGate({
    policy,
    tuple,
    prNumber,
    visibleFullRuns: runsRes.runs,
    runsComplete: runsRes.complete,
    latestTupleRunJobs: jobsRes.jobs,
    jobsComplete: jobsRes.complete,
  });
}

/**
 * Executes the guarded at-most-once Full CI dispatch controller flow.
 * Separates approval verification, atomic ledger consumption/reservation,
 * post-consumption revalidation (including visible runs + final ledger read +
 * fresh clock right before POST), single POST execution, and post-POST run
 * verification without ever auto-retrying POST or elevating dispatch to CI pass.
 */
export async function runDispatchController({
  policy,
  policyDigest,
  trustedDefaultSha,
  controllerRunId,
  controllerRunAttempt,
  controllerSourceSha,
  invocationId,
  commentEvent,
  github,
  ledgerStore,
  now = () => new Date().toISOString(),
  sleep = async () => {},
  reconcilePollIntervalMs = 0,
  workflowCancelInProgressFalse = true,
  hooks = {},
  observed = null,
}) {
  let postCount = 0;
  const track = observed && typeof observed === "object" ? observed : {};

  const buildResult = ({
    ok,
    code,
    reason,
    approvalDecision = "rejected",
    consumptionDecision = "not-consumed",
    dispatchDecision = "not-dispatched",
    runVerification = "not-applicable",
    nextManualAction = "Inspect rejection details before taking any manual action.",
    runId = null,
    candidateRunIds = [],
    ledgerCommitSha = null,
    persistError = null,
  }) => ({
    ok,
    code,
    reason: sanitizeBoundedReason(reason),
    approvalDecision,
    consumptionDecision,
    dispatchDecision,
    runVerification,
    ciPassed: false, // Dispatch success is NEVER elevated to CI pass or merge approval.
    mergeApproved: false,
    nextManualAction,
    postCount,
    runId,
    candidateRunIds,
    ledgerCommitSha,
    persistError: persistError ? sanitizeBoundedReason(persistError) : null,
  });

  // Rule 1: Controller rerun (run_attempt != 1) can NEVER POST, even if ledger has no consumption.
  const attemptCheck = assertControllerAttemptAllowed(controllerRunAttempt);
  if (!attemptCheck.ok) {
    let auditNote = null;
    try {
      const current = await ledgerStore.readLedger();
      if (current.ledger.active_slot) {
        auditNote = `active_slot=${current.ledger.active_slot.status}`;
      }
    } catch {
      /* Read-only audit best effort on rerun block. */
    }
    return buildResult({
      ok: false,
      code: attemptCheck.code,
      reason: auditNote ? `${attemptCheck.reason} (${auditNote})` : attemptCheck.reason,
      nextManualAction: "Do not rerun controller to gain dispatch permission; inspect ledger and issue a fresh request only if ledger confirms unconsumed.",
    });
  }

  // Rule 1b: Reject non-matching or non-created comments before touching ledger or GitHub APIs.
  const initialCommand = parseDispatchComment(commentEvent);
  if (!initialCommand.ok) {
    return buildResult({
      ok: false,
      code: initialCommand.code,
      reason: initialCommand.reason,
      nextManualAction: "No action needed for non-dispatch comments; use exact '/amfv full run review=<id> digest=<sha256>' format for approved requests.",
    });
  }

  async function loadAndVerifySnapshot(activationEnabledAt) {
    const prNumber = commentEvent?.issue?.number;
    const commenterLogin = commentEvent?.comment?.user?.login;

    const currentTargetSha = await github.getTargetBranchSha();
    const pullRequest = await github.getPullRequest(prNumber);
    const hasValidShas = isSha(pullRequest?.base?.sha) && isSha(pullRequest?.head?.sha);
    const [baseIncluded, immutableDiff, reviewsRes, filesRes, commenterPerm] = await Promise.all([
      hasValidShas ? github.isBaseIncluded(pullRequest.base.sha, pullRequest.head.sha) : Promise.resolve(false),
      hasValidShas
        ? github.getImmutableDiff(pullRequest.base.sha, pullRequest.head.sha)
        : Promise.resolve({ ok: false, complete: false, code: "invalid-pr-shas", reason: "PR SHAs invalid" }),
      github.listPullRequestReviews(prNumber),
      github.listPullRequestFiles(prNumber),
      github.getUserRepositoryPermission(commenterLogin),
    ]);

    const reviewerLogins = new Set(
      (reviewsRes.reviews ?? [])
        .map(r => r?.user?.login)
        .filter(login => typeof login === "string" && login.length > 0),
    );
    const reviewPermissionsByLogin = {};
    for (const login of reviewerLogins) {
      reviewPermissionsByLogin[login] = login === commenterLogin
        ? commenterPerm
        : await github.getUserRepositoryPermission(login);
    }

    const verification = verifyApprovalAndRequest({
      policy,
      policyDigest,
      trustedDefaultSha,
      currentTargetSha,
      now: now(),
      activationEnabledAt,
      commentEvent,
      commenterPermission: commenterPerm,
      pullRequest,
      baseIncluded,
      reviews: reviewsRes.reviews,
      reviewsComplete: reviewsRes.complete,
      reviewPermissionsByLogin,
      immutableDiff,
      files: filesRes.files,
      filesComplete: filesRes.complete,
      workflowCancelInProgressFalse,
    });

    return { verification, pullRequest, currentTargetSha };
  }

  let consumedState = null;

  // Bounded CAS loop: every conflict re-reads ledger and re-verifies ALL preconditions from scratch.
  for (let casAttempt = 1; casAttempt <= policy.max_cas_attempts; casAttempt++) {
    let currentCommitSha;
    let currentLedger;
    try {
      const readRes = await ledgerStore.readLedger();
      currentCommitSha = readRes.commitSha;
      currentLedger = readRes.ledger;
    } catch (error) {
      if (error?.stateUninitialized) {
        return buildResult({
          ok: false,
          code: "state-branch-uninitialized",
          reason: `State branch ${policy.state_branch} is uninitialized; controller stops fail-closed without creating refs`,
          nextManualAction: "Keep controller disabled until C1-4 explicitly initializes the data-only state branch; use manual workflow_dispatch.",
        });
      }
      const safeCode = classifySafeErrorReason(error, "ledger-unreadable");
      return buildResult({
        ok: false,
        code: "ledger-unreadable",
        reason: `Failed to read/validate state branch ledger (${safeCode})`,
        nextManualAction: "Stop and audit state branch before any dispatch; never reinitialize blindly.",
      });
    }

    if (currentLedger.activation.status !== "enabled") {
      return buildResult({
        ok: false,
        code: "controller-disabled",
        reason: "Controller activation status is disabled",
        nextManualAction: "Controller is disabled; use manual workflow_dispatch if Full CI is needed.",
      });
    }

    // If an active slot exists, only release when GET proves verified terminal state.
    if (currentLedger.active_slot !== null) {
      const slot = currentLedger.active_slot;
      if (slot.status !== "dispatched-known-run") {
        return buildResult({
          ok: false,
          code: "unresolved-active-slot",
          reason: `Active slot ${slot.invocation_id} is ${slot.status}; manual recovery required`,
          nextManualAction: "Perform read-only reconciliation and explicit recovery decision before re-enabling.",
        });
      }
      let fetchedRun = null;
      let fetchError = null;
      try {
        const runRes = await github.getWorkflowRun(slot.known_run_id);
        if (runRes.ok) fetchedRun = runRes.run;
        else fetchError = runRes.error;
      } catch (error) {
        fetchError = classifySafeErrorReason(error, "run-get-transport-error");
      }
      const recon = reconcileActiveSlotTerminalState(currentLedger, policy, {
        fetchedRun,
        fetchError,
        now: now(),
      });
      if (!recon.ok) {
        return buildResult({
          ok: false,
          code: recon.code,
          reason: recon.reason,
          nextManualAction: "Wait for active Full run to complete or investigate run identity/GET failure.",
        });
      }
      if (recon.released) {
        const releaseCas = await ledgerStore.compareAndSwapLedger({
          expectedParentSha: currentCommitSha,
          nextLedger: recon.ledger,
          message: `ci-dispatch: release terminal slot for run ${slot.known_run_id}`,
        });
        if (!releaseCas.ok) {
          if (releaseCas.conflict) continue;
          return buildResult({
            ok: false,
            code: "slot-release-cas-uncertain",
            reason: "Uncertain ref update while releasing terminal slot",
            nextManualAction: "Inspect state branch commit history before retrying.",
          });
        }
        currentCommitSha = releaseCas.commitSha;
        currentLedger = recon.ledger;
      }
    }

    let snapshot;
    try {
      snapshot = await loadAndVerifySnapshot(currentLedger.activation.enabled_at);
    } catch (error) {
      return buildResult({
        ok: false,
        code: "github-verification-fetch-failed",
        reason: `Failed to fetch PR/review/diff metadata (${classifySafeErrorReason(error, "github-fetch-error")})`,
        nextManualAction: "Inspect GitHub API availability; approval was not consumed.",
      });
    }

    if (!snapshot.verification.ok) {
      return buildResult({
        ok: false,
        code: snapshot.verification.code,
        reason: snapshot.verification.reason,
        nextManualAction: "Fix approval/PR eligibility issue or use manual workflow_dispatch if excluded.",
      });
    }

    const v = snapshot.verification;
    const tuple = normalizeTuple({
      repository: policy.repository,
      repositoryId: policy.repository_id,
      pr: snapshot.pullRequest.number,
      head: snapshot.pullRequest.head.sha,
      base: snapshot.currentTargetSha,
      mode: policy.mode,
    });

    let existingRunsGate;
    try {
      existingRunsGate = await fetchRunsGateState({
        github,
        policy,
        tuple,
        prNumber: snapshot.pullRequest.number,
      });
    } catch (error) {
      return buildResult({
        ok: false,
        code: "runs-list-fetch-failed",
        reason: `Failed to list Full CI runs (${classifySafeErrorReason(error, "runs-list-error")})`,
        nextManualAction: "Inspect GitHub Actions API availability; approval was not consumed.",
      });
    }

    if (!existingRunsGate.ok) {
      return buildResult({
        ok: false,
        code: existingRunsGate.code,
        reason: existingRunsGate.reason,
        approvalDecision: "approved",
        nextManualAction: existingRunsGate.code === "already-accepted-full-run"
          ? "Run scripts/ci-readiness.mjs on the existing Full CI run."
          : "Wait for active Full CI run(s) to finish before requesting dispatch.",
      });
    }

    const reserveRes = consumeApprovalAndReserve(currentLedger, policy, {
      policyDigest,
      now: now(),
      invocationId,
      controllerRunId,
      controllerRunAttempt,
      controllerSourceSha,
      commentId: v.command.commentId,
      reviewId: v.review.id,
      reviewBodyDigest: v.review.bodyDigest,
      reviewSubmittedAtMs: v.review.submittedAtMs,
      approval: v.approval,
      tuple,
      headRef: v.headRef,
      postInputs: v.postInputs,
      latestVisibleRun: existingRunsGate.latestVisibleRun,
    });
    if (!reserveRes.ok) {
      return buildResult({
        ok: false,
        code: reserveRes.code,
        reason: reserveRes.reason,
        approvalDecision: "approved",
        nextManualAction: "Inspect ledger status; approval was not consumed by this invocation.",
      });
    }

    if (hooks.beforeConsume) {
      await hooks.beforeConsume({
        casAttempt,
        expectedParentSha: currentCommitSha,
        nextLedger: reserveRes.ledger,
      });
    }

    track.casAttempted = true;
    const casRes = await ledgerStore.compareAndSwapLedger({
      expectedParentSha: currentCommitSha,
      nextLedger: reserveRes.ledger,
      message: `ci-dispatch: consume review ${v.review.id} for PR #${tuple.pr} (${invocationId})`,
      onBeforeRefUpdate: hooks.onBeforeConsumeRefUpdate,
    });

    if (casRes.ok) {
      track.consumptionConfirmed = true;
      track.ledgerCommitSha = casRes.commitSha;
      consumedState = {
        commitSha: casRes.commitSha,
        ledger: reserveRes.ledger,
        priorLedgerTuple: currentLedger.tuples[tupleKey(tuple)] ?? null,
        activationGeneration: reserveRes.activationGeneration,
        activationEnabledAt: currentLedger.activation.enabled_at,
        verification: v,
        tuple,
      };
      break;
    }

    if (casRes.conflict) {
      if (casAttempt < policy.max_cas_attempts) continue;
      return buildResult({
        ok: false,
        code: "cas-conflict-exhausted",
        reason: `Ledger CAS conflict persisted across ${policy.max_cas_attempts} attempts`,
        approvalDecision: "approved",
        nextManualAction: "Inspect state branch to confirm whether another invocation consumed the approval.",
      });
    }

    // Uncertain CAS update response: STOP immediately with 0 POST!
    return buildResult({
      ok: false,
      code: "cas-update-uncertain",
      reason: `Ledger ref update outcome uncertain: ${casRes.error ?? "unknown error"}`,
      approvalDecision: "approved",
      consumptionDecision: "uncertain",
      nextManualAction: "Audit state branch manually; do not auto-retry dispatch.",
    });
  }

  if (!consumedState) {
    return buildResult({
      ok: false,
      code: "cas-not-confirmed",
      reason: "Ledger consumption was not confirmed",
    });
  }

  if (hooks.afterConsumeBeforePost) {
    await hooks.afterConsumeBeforePost({
      commitSha: consumedState.commitSha,
      ledger: consumedState.ledger,
      invocationId,
    });
  }

  // Rule 2: Post-consumption full revalidation (PR/review/diff, visible runs, prior terminal run,
  // compact final target+PR+head-branch ref check, AND final ledger slot/invocation binding +
  // fresh clock check immediately before POST). Never revert consumption on failure!
  let prePostError = null;
  const expectedTupleKey = tupleKey(consumedState.tuple);
  try {
    // 2a. Re-fetch PR, target SHA, immutable diff, reviews, permissions, cancellation.
    const recheck = await loadAndVerifySnapshot(consumedState.activationEnabledAt);
    if (!recheck.verification.ok) {
      prePostError = {
        code: `pre-post-${recheck.verification.code}`,
        reason: `Pre-POST re-verification failed: ${recheck.verification.reason}`,
      };
    } else if (
      recheck.pullRequest.head.sha !== consumedState.tuple.head ||
      recheck.currentTargetSha !== consumedState.tuple.base ||
      recheck.verification.headRef !== consumedState.verification.headRef
    ) {
      prePostError = {
        code: "pre-post-tuple-moved",
        reason: "PR head/base/ref moved between consumption and POST",
      };
    }

    // 2b. Re-check repo-wide visible Full runs + latest relevant run/attempt + prior terminal binding!
    if (!prePostError) {
      const freshRunsGate = await fetchRunsGateState({
        github,
        policy,
        tuple: consumedState.tuple,
        prNumber: consumedState.tuple.pr,
      });
      if (!freshRunsGate.ok) {
        prePostError = {
          code: `pre-post-${freshRunsGate.code}`,
          reason: `Pre-POST visible runs recheck failed: ${freshRunsGate.reason}`,
        };
      } else {
        const freshPriorCheck = checkPriorTerminalReapproval({
          existingTuple: consumedState.priorLedgerTuple,
          latestVisibleRun: freshRunsGate.latestVisibleRun,
          approval: consumedState.verification.approval,
          reviewSubmittedAtMs: consumedState.verification.review.submittedAtMs,
        });
        if (!freshPriorCheck.ok) {
          prePostError = {
            code: `pre-post-${freshPriorCheck.code}`,
            reason: `Pre-POST prior run binding changed: ${freshPriorCheck.reason}`,
          };
        }
      }
    }

    if (hooks.afterPrePostRunsBeforeFinalRefRead) {
      await hooks.afterPrePostRunsBeforeFinalRefRead({
        commitSha: consumedState.commitSha,
        ledger: consumedState.ledger,
        invocationId,
      });
    }

    // 2c. Compact final read-only ref + PR check AFTER slow snapshot/runs reads to catch
    // empty-commit head advance, PR close/unmergeable, or target advance during revalidation.
    if (!prePostError) {
      const [finalTargetSha, finalPr, finalHeadBranchSha] = await Promise.all([
        github.getTargetBranchSha(),
        github.getPullRequest(consumedState.tuple.pr),
        github.getBranchSha(consumedState.verification.headRef),
      ]);
      const finalRefCheck = verifyCurrentPrSnapshot({
        policy,
        trustedDefaultSha,
        currentTargetSha: finalTargetSha,
        pullRequest: finalPr,
        currentHeadBranchSha: finalHeadBranchSha,
        expectedPrNumber: consumedState.tuple.pr,
        expectedHead: consumedState.tuple.head,
        expectedBase: consumedState.tuple.base,
        expectedHeadRef: consumedState.verification.headRef,
      });
      if (!finalRefCheck.ok) {
        prePostError = {
          code: `pre-post-final-${finalRefCheck.code}`,
          reason: `Pre-POST final ref/PR check failed: ${finalRefCheck.reason}`,
        };
      }
    }

    if (hooks.afterPrePostChecksBeforeFinalLedgerRead) {
      await hooks.afterPrePostChecksBeforeFinalLedgerRead({
        commitSha: consumedState.commitSha,
        ledger: consumedState.ledger,
        invocationId,
      });
    }

    // 2d. Final admission gate IMMEDIATELY before POST: re-read ledger, bind exact slot +
    // invocation identity/tuple/digest/post_inputs, and check fresh clock!
    if (!prePostError) {
      const finalLedgerRes = await ledgerStore.readLedger();
      consumedState.commitSha = finalLedgerRes.commitSha;
      consumedState.ledger = finalLedgerRes.ledger;
      const slot = finalLedgerRes.ledger.active_slot;
      const inv = finalLedgerRes.ledger.invocations?.[invocationId];
      const consumed = finalLedgerRes.ledger.consumed_reviews?.[String(consumedState.verification.review.id)];
      const expectedInputs = consumedState.verification.postInputs;
      const slotAndInvocationMatch =
        finalLedgerRes.ledger.activation.status === "enabled" &&
        finalLedgerRes.ledger.activation.generation === consumedState.activationGeneration &&
        finalLedgerRes.ledger.activation.policy_digest === policyDigest &&
        slot !== null &&
        slot.invocation_id === invocationId &&
        slot.status === "reserved-pre-dispatch" &&
        slot.tuple_key === expectedTupleKey &&
        slot.review_id === consumedState.verification.review.id &&
        slot.pr === consumedState.tuple.pr &&
        slot.head === consumedState.tuple.head &&
        slot.base === consumedState.tuple.base &&
        slot.head_ref === consumedState.verification.headRef &&
        slot.mode === policy.mode &&
        inv !== undefined &&
        inv.status === "reserved-pre-dispatch" &&
        inv.tuple_key === expectedTupleKey &&
        inv.review_id === consumedState.verification.review.id &&
        inv.review_body_digest === consumedState.verification.review.bodyDigest &&
        inv.activation_generation === consumedState.activationGeneration &&
        inv.post_inputs?.ref === expectedInputs.ref &&
        inv.post_inputs?.inputs?.head_sha === expectedInputs.inputs.head_sha &&
        inv.post_inputs?.inputs?.base_sha === expectedInputs.inputs.base_sha &&
        inv.post_inputs?.inputs?.save_evidence === expectedInputs.inputs.save_evidence &&
        consumed !== undefined &&
        consumed.invocation_id === invocationId &&
        consumed.tuple_key === expectedTupleKey &&
        consumed.body_digest === consumedState.verification.review.bodyDigest &&
        consumed.dispatch_status === "reserved-pre-dispatch";

      if (!slotAndInvocationMatch) {
        prePostError = {
          code: "pre-post-activation-or-slot-changed",
          reason: "Controller activation status/generation/policy or active slot/invocation identity changed before POST",
        };
      } else {
        const finalNowMs = parseStrictIsoUtc(now(), "now");
        if (finalNowMs >= consumedState.verification.expiresAtMs) {
          prePostError = {
            code: "pre-post-approval-expired",
            reason: "Approval expired before final POST admission",
          };
        } else if (consumedState.verification.command.createdAtMs > finalNowMs) {
          prePostError = {
            code: "pre-post-comment-in-future",
            reason: "Comment timestamp exceeds current clock at final POST admission",
          };
        }
      }
    }
  } catch (error) {
    prePostError = {
      code: "pre-post-recheck-failed",
      reason: `Pre-POST re-verification error: ${classifySafeErrorReason(error, "recheck-transport-error")}`,
    };
  }

  if (prePostError) {
    // Keep consumption permanent and mark slot uncertain/aborted for explicit recovery audit.
    let persistError = null;
    try {
      const latestForAbort = await ledgerStore.readLedger();
      if (latestForAbort.ledger.active_slot?.invocation_id === invocationId) {
        const updated = recordDispatchUncertain(latestForAbort.ledger, policy, {
          invocationId,
          postStartedAt: null,
          postFinishedAt: null,
          now: now(),
          reason: prePostError.code,
          candidateRunIds: [],
        });
        const note = recordAuditObservation(updated, policy, {
          invocationId,
          now: now(),
          event: "aborted-before-post-zero-dispatches",
          reason: prePostError.code,
        });
        const cas = await ledgerStore.compareAndSwapLedger({
          expectedParentSha: latestForAbort.commitSha,
          nextLedger: note,
          message: `ci-dispatch: abort before POST (${prePostError.code})`,
        });
        if (cas.ok) consumedState.commitSha = cas.commitSha;
        else persistError = cas.conflict ? "pre-post-abort-cas-conflict" : "pre-post-abort-cas-failed";
      }
    } catch (error) {
      persistError = classifySafeErrorReason(error, "pre-post-abort-persist-error");
    }

    return buildResult({
      ok: false,
      code: prePostError.code,
      reason: prePostError.code,
      approvalDecision: "revoked-or-invalidated-before-post",
      consumptionDecision: "consumed-permanent",
      dispatchDecision: "aborted-before-post",
      runVerification: "not-dispatched",
      nextManualAction: "Approval remains permanently consumed with 0 POSTs; confirm no run started and resolve reservation via recovery procedure.",
      ledgerCommitSha: consumedState.commitSha,
      persistError,
    });
  }

  if (hooks.beforePost) {
    await hooks.beforePost({
      invocationId,
      postInputs: consumedState.verification.postInputs,
    });
  }

  // Rule 3: Single POST execution (NO automatic retry).
  const postStartedAt = now();
  const postStartedAtMs = parseStrictIsoUtc(postStartedAt, "postStartedAt");
  let dispatchResponse = null;
  let dispatchError = null;
  try {
    postCount += 1;
    track.postAttempted = true;
    track.postCount = postCount;
    dispatchResponse = await github.dispatchWorkflow(consumedState.verification.postInputs);
    if (dispatchResponse?.ok && isPositiveSafeInteger(dispatchResponse.workflowRunId)) {
      track.runId = dispatchResponse.workflowRunId;
    }
  } catch (error) {
    dispatchError = error;
  }
  const postFinishedAt = now();
  const postFinishedAtMs = parseStrictIsoUtc(postFinishedAt, "postFinishedAt");

  if (hooks.afterPostBeforePersist) {
    await hooks.afterPostBeforePersist({
      invocationId,
      postCount,
      dispatchResponse,
      dispatchError,
    });
  }

  // Case A: Dispatch returned HTTP 200 with workflow_run_id -> verify full identity + attempt=1 via GET.
  if (dispatchResponse?.ok) {
    const runId = dispatchResponse.workflowRunId;
    let identityVerified = false;
    let identityError = null;
    let recordedAttempt = 1;

    try {
      const getRes = await github.getWorkflowRun(runId);
      if (!getRes.ok || !getRes.run) {
        identityError = getRes.error ?? "run-get-failed";
      } else {
        const slotExpected = {
          known_run_id: runId,
          known_run_attempt: 1,
          head: consumedState.tuple.head,
          base: consumedState.tuple.base,
          head_ref: consumedState.verification.headRef,
        };
        const idCheck = verifyRunIdentityForSlot(getRes.run, slotExpected, policy, { requireInitialAttemptOne: true });
        if (idCheck.ok) {
          identityVerified = true;
          recordedAttempt = 1;
        } else {
          identityError = idCheck.code;
          if (isPositiveSafeInteger(getRes.run.run_attempt)) recordedAttempt = getRes.run.run_attempt;
        }
      }
    } catch (error) {
      identityError = `run-get-error:${classifySafeErrorReason(error, "run-get-transport-error")}`;
    }

    const updatedLedger = recordDispatchConfirmed(consumedState.ledger, policy, {
      invocationId,
      runId,
      runAttempt: recordedAttempt,
      postStartedAt,
      postFinishedAt,
      now: now(),
      identityVerified,
      identityError,
    });

    let persistError = null;
    let finalCommitSha = consumedState.commitSha;
    try {
      const persistCas = await ledgerStore.compareAndSwapLedger({
        expectedParentSha: consumedState.commitSha,
        nextLedger: updatedLedger,
        message: `ci-dispatch: record run ${runId} (${identityVerified ? "verified" : "unverified"})`,
      });
      if (persistCas.ok) finalCommitSha = persistCas.commitSha;
      else persistError = persistCas.conflict ? "persist-cas-conflict" : "persist-cas-failed";
    } catch (error) {
      persistError = classifySafeErrorReason(error, "persist-cas-error");
    }

    if (hooks.afterPersist) {
      await hooks.afterPersist({ invocationId, runId, persistError, finalCommitSha });
    }

    return buildResult({
      ok: identityVerified && !persistError,
      code: persistError
        ? "dispatch-succeeded-persist-failed"
        : identityVerified
          ? "dispatched-verified"
          : "dispatched-run-unverified",
      reason: persistError
        ? `Dispatch returned run ${runId} but ledger persistence failed: ${persistError}`
        : identityVerified
          ? `Dispatched Full CI run ${runId} (attempt ${recordedAttempt}) and verified run identity`
          : `Dispatch returned run ${runId} but GET verification failed: ${identityError}`,
      approvalDecision: "approved",
      consumptionDecision: "consumed-permanent",
      dispatchDecision: "dispatched-once",
      runVerification: identityVerified ? "verified-identity" : "unverified-isolated",
      nextManualAction: identityVerified && !persistError
        ? `Monitor Full CI run ${runId} and evaluate with scripts/ci-readiness.mjs --pr ${consumedState.tuple.pr} after completion.`
        : `Do NOT auto-retry dispatch; inspect run ${runId} and state branch manually.`,
      runId,
      ledgerCommitSha: finalCommitSha,
      persistError,
    });
  }

  // Case B: Dispatch failed / timed out / 5xx / malformed -> bounded read-only GET reconcile ONLY.
  // Enforce absolute reconcileDeadlineMs before starting every GET and before every sleep.
  // NEVER auto-retry POST and NEVER auto-attribute even a single candidate run!
  const reconcileDeadlineMs = postFinishedAtMs + policy.max_reconcile_seconds * 1000;
  let candidateRunIds = [];
  let reconcileNote = classifySafeErrorReason(dispatchError, "dispatch-failed");

  try {
    let attempts = 0;
    const maxPolls = reconcilePollIntervalMs > 0 ? 30 : 1;
    while (attempts < maxPolls) {
      const beforePollMs = parseStrictIsoUtc(now(), "now");
      if (beforePollMs >= reconcileDeadlineMs) {
        reconcileNote = `${reconcileNote};reconcile-deadline-reached`;
        break;
      }
      attempts += 1;
      const listRes = await github.listFullWorkflowRuns({ deadlineMs: reconcileDeadlineMs });
      if (listRes.complete && Array.isArray(listRes.runs)) {
        candidateRunIds = findCandidateRuns({
          runs: listRes.runs,
          policy,
          tuple: consumedState.tuple,
          headRef: consumedState.verification.headRef,
          postStartedAtMs,
          postFinishedAtMs,
        });
      }
      if (candidateRunIds.length > 0 || reconcilePollIntervalMs <= 0) break;
      const afterPollMs = parseStrictIsoUtc(now(), "now");
      const remainingMs = reconcileDeadlineMs - afterPollMs;
      if (remainingMs <= 0) break;
      await sleep(Math.min(reconcilePollIntervalMs, remainingMs));
    }
  } catch (error) {
    reconcileNote = `${reconcileNote};reconcile-get:${classifySafeErrorReason(error, "reconcile-get-error")}`;
  }

  const uncertainLedger = recordDispatchUncertain(consumedState.ledger, policy, {
    invocationId,
    postStartedAt,
    postFinishedAt,
    now: now(),
    reason: reconcileNote,
    candidateRunIds,
  });

  let persistError = null;
  let finalCommitSha = consumedState.commitSha;
  try {
    const persistCas = await ledgerStore.compareAndSwapLedger({
      expectedParentSha: consumedState.commitSha,
      nextLedger: uncertainLedger,
      message: `ci-dispatch: record uncertain dispatch (${tupleKey(consumedState.tuple)})`,
    });
    if (persistCas.ok) finalCommitSha = persistCas.commitSha;
    else persistError = persistCas.conflict ? "uncertain-persist-cas-conflict" : "uncertain-persist-cas-failed";
  } catch (error) {
    persistError = classifySafeErrorReason(error, "uncertain-persist-error");
  }

  return buildResult({
    ok: false,
    code: "dispatch-uncertain",
    reason: `Dispatch outcome uncertain (${reconcileNote}); observed ${candidateRunIds.length} unattributed candidate run(s)`,
    approvalDecision: "approved",
    consumptionDecision: "consumed-permanent",
    dispatchDecision: "uncertain-no-retry",
    runVerification: candidateRunIds.length === 0
      ? "no-candidates-not-proven-unsent"
      : candidateRunIds.length === 1
        ? "single-candidate-unattributed"
        : "multiple-candidates-conflict",
    nextManualAction: "Keep reservation held; recovery role must inspect controller completion, candidate runs, and manual actions before any resolution.",
    candidateRunIds,
    ledgerCommitSha: finalCommitSha,
    persistError,
  });
}
