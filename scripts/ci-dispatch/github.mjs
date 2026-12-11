import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fullRunTitle } from "../ci-readiness.mjs";
import { isSha } from "../ci-reviewed-ref.mjs";
import {
  EXPECTED_API_BASE_URL,
  EXPECTED_API_VERSION,
  isPositiveSafeInteger,
  parseDispatchComment,
  parseStrictIsoUtc,
  parseStrictJson,
  verifyApprovalAndRequest,
} from "./contract.mjs";
import {
  assertControllerAttemptAllowed,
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
const CANDIDATE_WINDOW_LEAD_MS = 60_000;
const CANDIDATE_WINDOW_LAG_MS = 300_000;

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

export function createGitHubDispatchClient({
  policy,
  token,
  fetchImpl = fetch,
  requestTimeoutMs = 15_000,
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

  async function apiRequest(method, path, { body = undefined, allowStatuses = [200] } = {}) {
    const url = assertFixedApiUrl(policy.api_base_url, path);
    const headers = {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": policy.api_version,
      "User-Agent": "amfv-ci-dispatch-controller",
    };
    if (body !== undefined) headers["Content-Type"] = "application/json";

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error(`Request timed out after ${requestTimeoutMs}ms`)), requestTimeoutMs);
    let response;
    try {
      // Never follow redirects automatically so Authorization headers cannot leak to other hosts.
      response = await fetchImpl(url, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        redirect: "manual",
        signal: controller.signal,
      });
    } catch (error) {
      const err = new Error(`GitHub ${method} ${path} network/timeout error: ${error.message}`);
      err.networkError = true;
      err.uncertain = true;
      throw err;
    } finally {
      clearTimeout(timer);
    }

    if (response.status >= 300 && response.status < 400) {
      const err = new Error(`GitHub ${method} ${path} rejected HTTP redirect (${response.status})`);
      err.redirectRejected = true;
      err.status = response.status;
      err.uncertain = method !== "GET";
      throw err;
    }

    const text = await response.text();
    let json = null;
    if (text.length > 0) {
      try {
        json = parseStrictJson(text, { maxBytes: 4 * 1024 * 1024, maxDepth: 32 });
      } catch {
        json = null;
      }
    }

    if (!allowStatuses.includes(response.status)) {
      const err = new Error(`GitHub ${method} ${path} failed with HTTP ${response.status}`);
      err.status = response.status;
      err.body = json ?? text.slice(0, 500);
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

  async function paginateArray(path, maxPages) {
    const items = [];
    for (let page = 1; page <= maxPages; page++) {
      const sep = path.includes("?") ? "&" : "?";
      const res = await apiRequest("GET", `${path}${sep}per_page=100&page=${page}`);
      if (!Array.isArray(res.json)) {
        return { items, complete: false, reason: `Expected array response for ${path}` };
      }
      items.push(...res.json);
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

  async function paginateKeyed(path, key, maxPages) {
    const items = [];
    for (let page = 1; page <= maxPages; page++) {
      const sep = path.includes("?") ? "&" : "?";
      const res = await apiRequest("GET", `${path}${sep}per_page=100&page=${page}`);
      const pageItems = res.json?.[key];
      const totalCount = res.json?.total_count;
      if (!Array.isArray(pageItems) || !Number.isInteger(totalCount) || totalCount < 0) {
        return { items, complete: false, reason: `Malformed paged response for ${path}` };
      }
      items.push(...pageItems);
      if (items.length >= totalCount) return { items, complete: true };
      if (pageItems.length === 0) return { items, complete: false, reason: `Incomplete pagination for ${path}` };
    }
    return { items, complete: false, reason: `Pagination cap (${maxPages} pages) reached for ${path}` };
  }

  return {
    async getPullRequest(prNumber) {
      if (!isPositiveSafeInteger(prNumber)) throw new Error("Invalid PR number");
      const res = await apiRequest("GET", `${repoPrefix}/pulls/${prNumber}`);
      return res.json;
    },

    async getTargetBranchSha() {
      const encoded = policy.target_branch.split("/").map(encodeURIComponent).join("/");
      const res = await apiRequest("GET", `${repoPrefix}/git/ref/heads/${encoded}`);
      const sha = res.json?.object?.sha;
      if (!isSha(sha)) throw new Error("Invalid target branch SHA from GitHub API");
      return sha;
    },

    async isBaseIncluded(baseSha, headSha) {
      if (!isSha(baseSha) || !isSha(headSha)) throw new Error("Invalid SHA for ancestry compare");
      const res = await apiRequest("GET", `${repoPrefix}/compare/${baseSha}...${headSha}`);
      return (res.json?.status === "ahead" || res.json?.status === "identical") && res.json?.behind_by === 0;
    },

    async listPullRequestReviews(prNumber) {
      if (!isPositiveSafeInteger(prNumber)) throw new Error("Invalid PR number");
      const res = await paginateArray(`${repoPrefix}/pulls/${prNumber}/reviews`, MAX_REVIEW_PAGES);
      return { reviews: res.items, complete: res.complete, reason: res.reason ?? null };
    },

    async listPullRequestFiles(prNumber) {
      if (!isPositiveSafeInteger(prNumber)) throw new Error("Invalid PR number");
      const res = await paginateArray(`${repoPrefix}/pulls/${prNumber}/files`, MAX_FILE_PAGES);
      return { files: res.items, complete: res.complete, reason: res.reason ?? null };
    },

    async getUserRepositoryPermission(login) {
      if (typeof login !== "string" || !/^[A-Za-z0-9-]+(?:\[bot\])?$/.test(login)) {
        return "none";
      }
      const res = await apiRequest(
        "GET",
        `${repoPrefix}/collaborators/${encodeURIComponent(login)}/permission`,
        { allowStatuses: [200, 404] },
      );
      if (res.status === 404) return "none";
      return typeof res.json?.permission === "string" ? res.json.permission : "none";
    },

    async listFullWorkflowRuns() {
      const res = await paginateKeyed(
        `${repoPrefix}/actions/workflows/${encodeURIComponent(workflowFile)}/runs`,
        "workflow_runs",
        MAX_RUN_PAGES,
      );
      return { runs: res.items, complete: res.complete, reason: res.reason ?? null };
    },

    async getWorkflowRun(runId) {
      if (!isPositiveSafeInteger(runId)) throw new Error("Invalid workflow run ID");
      const res = await apiRequest("GET", `${repoPrefix}/actions/runs/${runId}`, { allowStatuses: [200, 404] });
      if (res.status === 404) return { ok: false, status: 404, run: null, error: "run-not-found-404" };
      return { ok: true, status: 200, run: res.json, error: null };
    },

    async listWorkflowRunAttemptJobs(runId, runAttempt) {
      if (!isPositiveSafeInteger(runId) || !isPositiveSafeInteger(runAttempt)) {
        throw new Error("Invalid runId or runAttempt");
      }
      const res = await paginateKeyed(
        `${repoPrefix}/actions/runs/${runId}/attempts/${runAttempt}/jobs`,
        "jobs",
        MAX_JOB_PAGES,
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
      // Explicitly verify return_run_details is NOT sent under API 2026-03-10.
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
    async readLedger() {
      const encoded = policy.state_branch.split("/").map(encodeURIComponent).join("/");
      const refRes = await apiRequest("GET", `${repoPrefix}/git/ref/heads/${encoded}`);
      const commitSha = refRes.json?.object?.sha;
      if (!isSha(commitSha)) throw new Error("State branch ref did not return a valid commit SHA");

      const commitRes = await apiRequest("GET", `${repoPrefix}/git/commits/${commitSha}`);
      const treeSha = commitRes.json?.tree?.sha;
      if (!isSha(treeSha)) throw new Error("State branch commit missing tree SHA");

      const treeRes = await apiRequest("GET", `${repoPrefix}/git/trees/${treeSha}`);
      if (treeRes.json?.truncated === true || !Array.isArray(treeRes.json?.tree)) {
        throw new Error("State branch tree is missing or truncated");
      }
      if (treeRes.json.tree.length !== 1) {
        throw new Error(`State branch must contain exactly one data file (found ${treeRes.json.tree.length})`);
      }
      const entry = treeRes.json.tree[0];
      if (entry.path !== policy.state_file || entry.type !== "blob" || entry.mode !== "100644" || !isSha(entry.sha)) {
        throw new Error("State branch tree violates data-only single-file contract");
      }

      const blobRes = await apiRequest("GET", `${repoPrefix}/git/blobs/${entry.sha}`);
      if (blobRes.json?.encoding !== "base64" || typeof blobRes.json?.content !== "string") {
        throw new Error("State branch blob missing base64 content");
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
      try {
        await apiRequest(
          "PATCH",
          `${repoPrefix}/git/refs/heads/${encoded}`,
          { body: { sha: newCommitSha, force: false }, allowStatuses: [200] },
        );
        return { ok: true, commitSha: newCommitSha, conflict: false, uncertain: false };
      } catch (error) {
        if (error.status === 422) {
          return { ok: false, commitSha: null, conflict: true, uncertain: false, error: error.message };
        }
        return { ok: false, commitSha: null, conflict: false, uncertain: true, error: error.message };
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
          return { ok: false, commitSha: null, conflict: true, uncertain: false, error: stderr.trim() };
        }
        return { ok: false, commitSha: null, conflict: false, uncertain: true, error: stderr.trim() };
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

/**
 * Executes the guarded at-most-once Full CI dispatch controller flow.
 * Separates approval verification, atomic ledger consumption/reservation,
 * pre-POST re-verification, single POST execution, and post-POST run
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
}) {
  let postCount = 0;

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
    reason,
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
    persistError,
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

  // Helper to fetch and verify all live GitHub state needed for eligibility.
  async function loadAndVerifySnapshot(activationEnabledAt) {
    const prNumber = commentEvent?.issue?.number;
    const commenterLogin = commentEvent?.comment?.user?.login;

    const currentTargetSha = await github.getTargetBranchSha();
    const pullRequest = await github.getPullRequest(prNumber);
    const [baseIncluded, reviewsRes, filesRes, commenterPerm] = await Promise.all([
      isSha(pullRequest?.base?.sha) && isSha(pullRequest?.head?.sha)
        ? github.isBaseIncluded(pullRequest.base.sha, pullRequest.head.sha)
        : Promise.resolve(false),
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
      return buildResult({
        ok: false,
        code: "ledger-unreadable",
        reason: `Failed to read/validate state branch ledger: ${error.message}`,
        nextManualAction: "Stop and audit state branch before any dispatch; never reinitialize blindly.",
      });
    }

    if (currentLedger.activation.status !== "enabled") {
      return buildResult({
        ok: false,
        code: "controller-disabled",
        reason: `Controller activation is ${currentLedger.activation.status}`,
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
        fetchError = error.message;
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
            reason: `Uncertain ref update while releasing terminal slot: ${releaseCas.error}`,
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
        reason: `Failed to fetch PR/review/diff metadata: ${error.message}`,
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

    // Check visible Full CI runs across the repo (busy check + ci-readiness acceptance check).
    let runsRes;
    try {
      runsRes = await github.listFullWorkflowRuns();
    } catch (error) {
      return buildResult({
        ok: false,
        code: "runs-list-fetch-failed",
        reason: `Failed to list Full CI runs: ${error.message}`,
        nextManualAction: "Inspect GitHub Actions API availability; approval was not consumed.",
      });
    }

    const expectedTitle = fullRunTitle(tuple.head, tuple.base);
    const matchingSuccessCandidate = (runsRes.runs ?? [])
      .filter(r =>
        r &&
        r.path === policy.workflow_path &&
        r.event === "workflow_dispatch" &&
        r.head_sha === tuple.head &&
        r.display_title === expectedTitle,
      )
      .sort((a, b) => (Date.parse(b.run_started_at ?? b.created_at ?? 0) - Date.parse(a.run_started_at ?? a.created_at ?? 0)) || b.id - a.id)[0];

    let jobsRes = { jobs: [], complete: true };
    if (matchingSuccessCandidate && matchingSuccessCandidate.status === "completed" && matchingSuccessCandidate.conclusion === "success") {
      try {
        jobsRes = await github.listWorkflowRunAttemptJobs(
          matchingSuccessCandidate.id,
          matchingSuccessCandidate.run_attempt,
        );
      } catch {
        jobsRes = { jobs: [], complete: false };
      }
    }

    const existingRunsGate = evaluateExistingRunsGate({
      policy,
      tuple,
      prNumber: snapshot.pullRequest.number,
      visibleFullRuns: runsRes.runs,
      runsComplete: runsRes.complete,
      latestTupleRunJobs: jobsRes.jobs,
      jobsComplete: jobsRes.complete,
    });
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

    const casRes = await ledgerStore.compareAndSwapLedger({
      expectedParentSha: currentCommitSha,
      nextLedger: reserveRes.ledger,
      message: `ci-dispatch: consume review ${v.review.id} for PR #${tuple.pr} (${invocationId})`,
      onBeforeRefUpdate: hooks.onBeforeConsumeRefUpdate,
    });

    if (casRes.ok) {
      consumedState = {
        commitSha: casRes.commitSha,
        ledger: reserveRes.ledger,
        activationGeneration: reserveRes.activationGeneration,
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

  // Rule 2: Pre-POST re-verification (never revert consumption on failure!).
  let prePostError = null;
  try {
    const latestLedgerRes = await ledgerStore.readLedger();
    if (
      latestLedgerRes.ledger.activation.status !== "enabled" ||
      latestLedgerRes.ledger.activation.generation !== consumedState.activationGeneration ||
      latestLedgerRes.ledger.activation.policy_digest !== policyDigest ||
      latestLedgerRes.ledger.active_slot?.invocation_id !== invocationId
    ) {
      prePostError = {
        code: "pre-post-activation-or-slot-changed",
        reason: "Controller activation status/generation/policy or active slot changed before POST",
      };
    } else {
      consumedState.commitSha = latestLedgerRes.commitSha;
      consumedState.ledger = latestLedgerRes.ledger;
      const recheck = await loadAndVerifySnapshot(latestLedgerRes.ledger.activation.enabled_at);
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
    }
  } catch (error) {
    prePostError = {
      code: "pre-post-recheck-failed",
      reason: `Pre-POST re-verification error: ${error.message}`,
    };
  }

  if (prePostError) {
    // Keep consumption permanent and mark slot uncertain/aborted for explicit recovery audit.
    let persistError = null;
    try {
      const updated = recordDispatchUncertain(consumedState.ledger, policy, {
        invocationId,
        postStartedAt: null,
        postFinishedAt: null,
        now: now(),
        reason: `${prePostError.code}: ${prePostError.reason}`,
        candidateRunIds: [],
      });
      const note = recordAuditObservation(updated, policy, {
        invocationId,
        now: now(),
        event: "aborted-before-post-zero-dispatches",
        reason: prePostError.reason,
      });
      const cas = await ledgerStore.compareAndSwapLedger({
        expectedParentSha: consumedState.commitSha,
        nextLedger: note,
        message: `ci-dispatch: abort before POST (${prePostError.code})`,
      });
      if (cas.ok) consumedState.commitSha = cas.commitSha;
      else persistError = cas.error ?? "pre-post-abort-cas-failed";
    } catch (error) {
      persistError = error.message;
    }

    return buildResult({
      ok: false,
      code: prePostError.code,
      reason: prePostError.reason,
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
    dispatchResponse = await github.dispatchWorkflow(consumedState.verification.postInputs);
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

  // Case A: Dispatch returned HTTP 200 with workflow_run_id -> verify run identity via GET.
  if (dispatchResponse?.ok) {
    const runId = dispatchResponse.workflowRunId;
    let identityVerified = false;
    let identityError = null;
    let verifiedAttempt = 1;

    try {
      const getRes = await github.getWorkflowRun(runId);
      if (!getRes.ok || !getRes.run) {
        identityError = getRes.error ?? "run-get-failed";
      } else {
        const slotExpected = {
          known_run_id: runId,
          known_run_attempt: null,
          head: consumedState.tuple.head,
          base: consumedState.tuple.base,
          head_ref: consumedState.verification.headRef,
        };
        const idCheck = verifyRunIdentityForSlot(getRes.run, slotExpected, policy);
        if (idCheck.ok) {
          identityVerified = true;
          verifiedAttempt = getRes.run.run_attempt;
        } else {
          identityError = `${idCheck.code}: ${idCheck.reason}`;
        }
      }
    } catch (error) {
      identityError = `run-get-error: ${error.message}`;
    }

    const updatedLedger = recordDispatchConfirmed(consumedState.ledger, policy, {
      invocationId,
      runId,
      runAttempt: verifiedAttempt,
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
      else persistError = persistCas.error ?? "persist-cas-failed";
    } catch (error) {
      persistError = error.message;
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
          ? `Dispatched Full CI run ${runId} (attempt ${verifiedAttempt}) and verified run identity`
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
  // NEVER auto-retry POST and NEVER auto-attribute even a single candidate run!
  const reconcileDeadlineMs = postFinishedAtMs + policy.max_reconcile_seconds * 1000;
  let candidateRunIds = [];
  let reconcileNote = dispatchError?.message ?? "dispatch-failed";

  try {
    let attempts = 0;
    const maxPolls = reconcilePollIntervalMs > 0 ? 30 : 1;
    while (attempts < maxPolls) {
      attempts += 1;
      const listRes = await github.listFullWorkflowRuns();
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
      const currentMs = parseStrictIsoUtc(now(), "now");
      if (currentMs + reconcilePollIntervalMs > reconcileDeadlineMs) break;
      await sleep(reconcilePollIntervalMs);
    }
  } catch (error) {
    reconcileNote = `${reconcileNote}; reconcile GET error: ${error.message}`;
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
    else persistError = persistCas.error ?? "uncertain-persist-cas-failed";
  } catch (error) {
    persistError = error.message;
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
