import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fullRunTitle } from "../../scripts/ci-readiness.mjs";
import { groups } from "../../scripts/ci-e2e.mjs";
import {
  diffImmutableGitTrees,
  formatApprovalBlock,
  formatCancellationBlock,
  formatDispatchCommand,
  loadPolicyFromFile,
} from "../../scripts/ci-dispatch/contract.mjs";
import {
  classifyReinvocationSafety,
  disableLedger,
  enableLedger,
  normalizeTuple,
  parseLedgerJson,
  serializeLedger,
  tupleKey,
} from "../../scripts/ci-dispatch/state.mjs";
import {
  createBareGitLedgerStore,
  createGitHubDispatchClient,
  runDispatchController,
} from "../../scripts/ci-dispatch/github.mjs";

const { policy, policyDigest } = loadPolicyFromFile();
const BASE = "b".repeat(40);
const HEAD_1 = "a".repeat(40);
const HEAD_2 = "d".repeat(40);
const BLOB_OLD = "1".repeat(40);
const BLOB_NEW = "2".repeat(40);

function makePassingFullJobs(runAttempt = 1) {
  return ["changes", "verify", ...groups.map(g => `browser-e2e (${g})`), "ci-gate"]
    .map(name => ({ name, conclusion: "success", run_attempt: runAttempt }));
}

function makeRealRestFile(filename, sha = BLOB_NEW, status = "modified") {
  // Exact GitHub REST /pulls/{pr}/files shape — NO artificial mode/type fields.
  return {
    sha,
    filename,
    status,
    additions: 1,
    deletions: 1,
    changes: 2,
    blob_url: `https://github.com/5gmt/mind-forever-voyaging/blob/${HEAD_1}/${filename}`,
    raw_url: `https://github.com/5gmt/mind-forever-voyaging/raw/${HEAD_1}/${filename}`,
    contents_url: `https://api.github.com/repos/5gmt/mind-forever-voyaging/contents/${filename}`,
    patch: "@@ -1 +1 @@\n+updated",
  };
}

function makeDefaultImmutableDiff(baseSha, headSha, filename = "app/localization.ts", sha = BLOB_NEW) {
  return diffImmutableGitTrees({
    baseSha,
    headSha,
    baseTree: [{ path: filename, mode: "100644", type: "blob", sha: BLOB_OLD }],
    headTree: [{ path: filename, mode: "100644", type: "blob", sha }],
    baseTruncated: false,
    headTruncated: false,
  });
}

function setupBareLedger(t) {
  const bareRepoDir = mkdtempSync(join(tmpdir(), "amfv-dispatch-bare-"));
  t.after(() => rmSync(bareRepoDir, { recursive: true, force: true }));
  execFileSync("git", ["init", "--bare", "--quiet", bareRepoDir], { stdio: "ignore" });
  const store = createBareGitLedgerStore({ bareRepoDir, policy });
  const init = store.initDisabledLedger({
    policyDigest,
    adoptedSourceSha: BASE,
    now: "2026-12-10T09:00:00Z",
  });
  const enabled = enableLedger(init.ledger, policy, {
    policyDigest,
    adoptedSourceSha: BASE,
    now: "2026-12-10T09:30:00Z",
  });
  return {
    bareRepoDir,
    store,
    async enable() {
      const cas = await store.compareAndSwapLedger({
        expectedParentSha: init.commitSha,
        nextLedger: enabled,
        message: "test: enable ledger",
      });
      assert.equal(cas.ok, true);
      return cas.commitSha;
    },
  };
}

function makeApprovalReview({ pr, head, reviewId, submittedAt = "2026-12-10T10:00:00Z", expiresAt = "2026-12-11T09:00:00Z", previousRunId }) {
  const block = formatApprovalBlock({
    repositoryId: policy.repository_id,
    pr,
    head,
    base: BASE,
    baseRef: policy.target_branch,
    policyDigest,
    expiresAt,
    previousRunId,
  });
  const body = `Gate approval for PR #${pr}\n\n${block}\n`;
  const { digest, command } = formatDispatchCommand({ reviewId, reviewBody: body });
  return {
    review: {
      id: reviewId,
      state: "COMMENTED",
      commit_id: head,
      submitted_at: submittedAt,
      author_association: "OWNER",
      user: { login: "reviewer" },
      body,
    },
    commentEvent: {
      action: "created",
      issue: { number: pr, pull_request: {} },
      comment: {
        id: reviewId + 1000,
        body: command,
        created_at: "2026-12-10T11:00:00Z",
        author_association: "OWNER",
        user: { login: "coordinator" },
      },
    },
    digest,
    command,
  };
}

function makeMockGitHub({
  prs,
  reviewsByPr,
  filesByPr,
  immutableDiffByKey = {},
  runs = [],
  jobsByRunId = {},
  targetSha = BASE,
  branchShaByRef = {},
  onGetImmutableDiff,
  dispatchHandler,
  getRunHandler,
  listRunsHandler,
}) {
  let dispatchCalls = 0;
  let nextRunId = 990001;
  let currentTargetSha = targetSha;
  const dispatchedInputs = [];

  return {
    get dispatchCalls() { return dispatchCalls; },
    dispatchedInputs,
    runs,
    setTargetSha(nextSha) { currentTargetSha = nextSha; },
    setBranchSha(ref, nextSha) { branchShaByRef[ref] = nextSha; },
    async getTargetBranchSha() { return currentTargetSha; },
    async getBranchSha(branchName) {
      if (branchName === policy.target_branch) return currentTargetSha;
      if (Object.prototype.hasOwnProperty.call(branchShaByRef, branchName)) return branchShaByRef[branchName];
      const matchingPr = Object.values(prs).find(p => p.head?.ref === branchName);
      if (matchingPr) return matchingPr.head.sha;
      throw new Error(`Unknown branch ref ${branchName}`);
    },
    async getPullRequest(prNumber) { return structuredClone(prs[prNumber]); },
    async isBaseIncluded() { return true; },
    async getImmutableDiff(baseSha, headSha) {
      if (onGetImmutableDiff) await onGetImmutableDiff({ baseSha, headSha });
      const key = `${baseSha}..${headSha}`;
      if (immutableDiffByKey[key]) return structuredClone(immutableDiffByKey[key]);
      // Derive from the matching PR's regular file entry by default.
      const pr = Object.values(prs).find(p => p.head.sha === headSha);
      const firstFile = pr ? filesByPr[pr.number]?.[0] : null;
      return makeDefaultImmutableDiff(baseSha, headSha, firstFile?.filename ?? "app/localization.ts", firstFile?.sha ?? BLOB_NEW);
    },
    async listPullRequestReviews(prNumber) { return { reviews: structuredClone(reviewsByPr[prNumber] ?? []), complete: true }; },
    async listPullRequestFiles(prNumber) { return { files: structuredClone(filesByPr[prNumber] ?? []), complete: true }; },
    async getUserRepositoryPermission() { return "admin"; },
    async listFullWorkflowRuns(opts) {
      if (listRunsHandler) return listRunsHandler(opts);
      return { runs: structuredClone(runs), complete: true };
    },
    async listWorkflowRunAttemptJobs(runId) {
      return { jobs: structuredClone(jobsByRunId[runId] ?? []), complete: true };
    },
    async getWorkflowRun(runId) {
      if (getRunHandler) return getRunHandler(runId);
      const found = runs.find(r => r.id === runId);
      if (!found) return { ok: false, status: 404, run: null, error: "run-not-found-404" };
      return { ok: true, status: 200, run: structuredClone(found), error: null };
    },
    async dispatchWorkflow(payload) {
      dispatchCalls += 1;
      dispatchedInputs.push(structuredClone(payload));
      if (dispatchHandler) return dispatchHandler(payload, dispatchCalls);
      const runId = nextRunId++;
      runs.push({
        id: runId,
        repository: { id: policy.repository_id, full_name: policy.repository },
        path: policy.workflow_path,
        event: "workflow_dispatch",
        head_sha: payload.inputs.head_sha,
        head_branch: payload.ref,
        display_title: fullRunTitle(payload.inputs.head_sha, payload.inputs.base_sha),
        status: "queued",
        conclusion: null,
        run_attempt: 1,
        created_at: "2026-12-10T11:01:00Z",
        run_started_at: "2026-12-10T11:01:05Z",
        updated_at: "2026-12-10T11:01:05Z",
      });
      return {
        ok: true,
        status: 200,
        workflowRunId: runId,
        runUrl: `https://api.github.com/repos/${policy.repository}/actions/runs/${runId}`,
        htmlUrl: `https://github.com/${policy.repository}/actions/runs/${runId}`,
      };
    },
  };
}

function makePr(number, head, ref) {
  return {
    number,
    state: "open",
    draft: true,
    mergeable: true,
    changed_files: 1,
    base: { ref: policy.target_branch, sha: BASE, repo: { id: policy.repository_id, full_name: policy.repository } },
    head: { ref, sha: head, repo: { id: policy.repository_id, full_name: policy.repository } },
  };
}

function createTwoWayBarrier() {
  let arrived = 0;
  let releaseAll;
  const gate = new Promise(resolve => { releaseAll = resolve; });
  return async () => {
    arrived += 1;
    if (arrived === 2) releaseAll();
    await gate;
  };
}

test("bare Git sibling-commit non-force CAS allows exactly 1 POST for concurrent same-review, different-review same-tuple, and cross-PR races", async t => {
  const scenarios = [
    {
      name: "same review concurrent requests",
      setup() {
        const rev = makeApprovalReview({ pr: 160, head: HEAD_1, reviewId: 7101 });
        return {
          prs: { 160: makePr(160, HEAD_1, "feat/pr-160") },
          reviewsByPr: { 160: [rev.review] },
          filesByPr: { 160: [makeRealRestFile("app/localization.ts")] },
          eventA: rev.commentEvent,
          eventB: { ...rev.commentEvent, comment: { ...rev.commentEvent.comment, id: 8102 } },
        };
      },
    },
    {
      name: "different reviews for the same tuple",
      setup() {
        const revA = makeApprovalReview({ pr: 160, head: HEAD_1, reviewId: 7201 });
        const revB = makeApprovalReview({ pr: 160, head: HEAD_1, reviewId: 7202 });
        return {
          prs: { 160: makePr(160, HEAD_1, "feat/pr-160") },
          reviewsByPr: { 160: [revA.review, revB.review] },
          filesByPr: { 160: [makeRealRestFile("app/localization.ts")] },
          eventA: revA.commentEvent,
          eventB: revB.commentEvent,
        };
      },
    },
    {
      name: "different PRs racing for single repository-wide automatic Full slot",
      setup() {
        const revA = makeApprovalReview({ pr: 160, head: HEAD_1, reviewId: 7301 });
        const revB = makeApprovalReview({ pr: 161, head: HEAD_2, reviewId: 7302 });
        return {
          prs: {
            160: makePr(160, HEAD_1, "feat/pr-160"),
            161: makePr(161, HEAD_2, "feat/pr-161"),
          },
          reviewsByPr: { 160: [revA.review], 161: [revB.review] },
          filesByPr: {
            160: [makeRealRestFile("app/localization.ts")],
            161: [makeRealRestFile("app/page.tsx")],
          },
          eventA: revA.commentEvent,
          eventB: revB.commentEvent,
        };
      },
    },
  ];

  for (const scenario of scenarios) {
    const { store, enable } = setupBareLedger(t);
    await enable();
    const s = scenario.setup();
    const github = makeMockGitHub(s);
    const barrier = createTwoWayBarrier();
    const observedParents = [];
    let firstAttemptBarrierUsed = 0;

    const makeHook = () => async ({ parentSha, commitSha }) => {
      observedParents.push({ parentSha, commitSha });
      if (firstAttemptBarrierUsed < 2) {
        firstAttemptBarrierUsed += 1;
        await barrier();
      }
    };

    const [resA, resB] = await Promise.all([
      runDispatchController({
        policy, policyDigest, trustedDefaultSha: BASE,
        controllerRunId: 51001, controllerRunAttempt: 1, controllerSourceSha: BASE,
        invocationId: `inv-a-${scenario.name}`, commentEvent: s.eventA,
        github, ledgerStore: store, now: () => "2026-12-10T11:01:00Z",
        hooks: { onBeforeConsumeRefUpdate: makeHook() },
      }),
      runDispatchController({
        policy, policyDigest, trustedDefaultSha: BASE,
        controllerRunId: 51002, controllerRunAttempt: 1, controllerSourceSha: BASE,
        invocationId: `inv-b-${scenario.name}`, commentEvent: s.eventB,
        github, ledgerStore: store, now: () => "2026-12-10T11:01:00Z",
        hooks: { onBeforeConsumeRefUpdate: makeHook() },
      }),
    ]);

    assert.equal(observedParents[0].parentSha, observedParents[1].parentSha, scenario.name);
    assert.notEqual(observedParents[0].commitSha, observedParents[1].commitSha, scenario.name);
    assert.equal(github.dispatchCalls, 1, scenario.name);
    assert.equal(resA.postCount + resB.postCount, 1, scenario.name);
    const winners = [resA, resB].filter(r => r.ok);
    const losers = [resA, resB].filter(r => !r.ok);
    assert.equal(winners.length, 1, scenario.name);
    assert.equal(losers.length, 1, scenario.name);
    assert.equal(winners[0].code, "dispatched-verified", scenario.name);
    assert.equal(winners[0].ciPassed, false, scenario.name);
    assert.equal(winners[0].mergeApproved, false, scenario.name);
    assert.equal(losers[0].postCount, 0, scenario.name);

    const finalLedger = store.readLedger().ledger;
    if (scenario.name.includes("different PRs")) {
      assert.equal(Object.keys(finalLedger.consumed_reviews).length, 1);
    }
  }
});

test("fault injection preserves permanent consumption, zero retries, and fail-closed isolation across crashes, timeouts, 404, persist failures, corrupt ledger, and reruns", async t => {
  // 1. Crash BEFORE consume -> 0 POST, ledger confirms unconsumed.
  {
    const { store, enable } = setupBareLedger(t);
    await enable();
    const rev = makeApprovalReview({ pr: 160, head: HEAD_1, reviewId: 7401 });
    const github = makeMockGitHub({
      prs: { 160: makePr(160, HEAD_1, "feat/pr-160") },
      reviewsByPr: { 160: [rev.review] },
      filesByPr: { 160: [makeRealRestFile("app/localization.ts")] },
    });
    await assert.rejects(
      () => runDispatchController({
        policy, policyDigest, trustedDefaultSha: BASE,
        controllerRunId: 52001, controllerRunAttempt: 1, controllerSourceSha: BASE,
        invocationId: "inv-crash-pre", commentEvent: rev.commentEvent,
        github, ledgerStore: store, now: () => "2026-12-10T11:01:00Z",
        hooks: { beforeConsume: async () => { throw new Error("simulated pre-consume crash"); } },
      }),
      /pre-consume crash/,
    );
    assert.equal(github.dispatchCalls, 0);
    const safety = classifyReinvocationSafety(store.readLedger().ledger, policy, {
      reviewId: 7401,
      tupleKey: tupleKey(normalizeTuple({ repository: policy.repository, repositoryId: policy.repository_id, pr: 160, head: HEAD_1, base: BASE })),
    });
    assert.equal(safety.safeToReRequest, true);
  }

  // 2. Crash AFTER consume, BEFORE POST -> 0 POST; redelivery sends 0 POSTs.
  //    Also verify P1-B counterexample: corrupting active_slot=null causes 0 POST even for a DIFFERENT PR!
  {
    const { store, enable } = setupBareLedger(t);
    await enable();
    const rev = makeApprovalReview({ pr: 160, head: HEAD_1, reviewId: 7402 });
    const revOtherPr = makeApprovalReview({ pr: 161, head: HEAD_2, reviewId: 7499 });
    const github = makeMockGitHub({
      prs: { 160: makePr(160, HEAD_1, "feat/pr-160"), 161: makePr(161, HEAD_2, "feat/pr-161") },
      reviewsByPr: { 160: [rev.review], 161: [revOtherPr.review] },
      filesByPr: { 160: [makeRealRestFile("app/localization.ts")], 161: [makeRealRestFile("app/page.tsx")] },
    });
    await assert.rejects(
      () => runDispatchController({
        policy, policyDigest, trustedDefaultSha: BASE,
        controllerRunId: 52002, controllerRunAttempt: 1, controllerSourceSha: BASE,
        invocationId: "inv-crash-post-consume", commentEvent: rev.commentEvent,
        github, ledgerStore: store, now: () => "2026-12-10T11:01:00Z",
        hooks: { afterConsumeBeforePost: async () => { throw new Error("simulated crash after consume"); } },
      }),
      /crash after consume/,
    );
    assert.equal(github.dispatchCalls, 0);
    const ledgerAfterCrash = store.readLedger().ledger;
    assert.ok(ledgerAfterCrash.consumed_reviews["7402"]);
    assert.equal(ledgerAfterCrash.active_slot.status, "reserved-pre-dispatch");

    const redelivery = await runDispatchController({
      policy, policyDigest, trustedDefaultSha: BASE,
      controllerRunId: 52003, controllerRunAttempt: 1, controllerSourceSha: BASE,
      invocationId: "inv-redelivery", commentEvent: rev.commentEvent,
      github, ledgerStore: store, now: () => "2026-12-10T11:02:00Z",
    });
    assert.equal(redelivery.code, "unresolved-active-slot");
    assert.equal(redelivery.postCount, 0);

    // P1-B Counterexample: corrupt ledger with active_slot=null while reserved tuple/invocation exists -> 0 POST even for PR #161!
    const corruptRaw = JSON.parse(serializeLedger(ledgerAfterCrash, policy));
    corruptRaw.active_slot = null;
    const corruptJson = JSON.stringify(corruptRaw);
    const corruptStore = {
      readLedger() {
        return { commitSha: BASE, ledger: parseLedgerJson(corruptJson, policy) };
      },
      compareAndSwapLedger() { throw new Error("should not write"); },
    };
    const otherPrRes = await runDispatchController({
      policy, policyDigest, trustedDefaultSha: BASE,
      controllerRunId: 52099, controllerRunAttempt: 1, controllerSourceSha: BASE,
      invocationId: "inv-other-pr-corrupt", commentEvent: revOtherPr.commentEvent,
      github, ledgerStore: corruptStore, now: () => "2026-12-10T11:03:00Z",
    });
    assert.equal(otherPrRes.code, "ledger-unreadable");
    assert.equal(otherPrRes.postCount, 0);
    assert.equal(github.dispatchCalls, 0);
  }

  // 3. Uncertain CAS ref update -> 0 POST!
  {
    const { store, enable } = setupBareLedger(t);
    await enable();
    const rev = makeApprovalReview({ pr: 160, head: HEAD_1, reviewId: 7403 });
    const github = makeMockGitHub({
      prs: { 160: makePr(160, HEAD_1, "feat/pr-160") },
      reviewsByPr: { 160: [rev.review] },
      filesByPr: { 160: [makeRealRestFile("app/localization.ts")] },
    });
    const uncertainStore = {
      readLedger: () => store.readLedger(),
      async compareAndSwapLedger() { return { ok: false, commitSha: null, conflict: false, uncertain: true, error: "502 bad gateway" }; },
    };
    const res = await runDispatchController({
      policy, policyDigest, trustedDefaultSha: BASE,
      controllerRunId: 52004, controllerRunAttempt: 1, controllerSourceSha: BASE,
      invocationId: "inv-uncertain-cas", commentEvent: rev.commentEvent,
      github, ledgerStore: uncertainStore, now: () => "2026-12-10T11:01:00Z",
    });
    assert.equal(res.code, "cas-update-uncertain");
    assert.equal(res.postCount, 0);
    assert.equal(github.dispatchCalls, 0);
  }

  // 4. POST timeout / 5xx with 0, 1, and 2 candidate runs -> 0 retries, never auto-attributes even 1 candidate, honors reconcile deadline!
  for (const candidateCount of [0, 1, 2]) {
    const { store, enable } = setupBareLedger(t);
    await enable();
    const rev = makeApprovalReview({ pr: 160, head: HEAD_1, reviewId: 7500 + candidateCount });
    const postRuns = [];
    const github = makeMockGitHub({
      prs: { 160: makePr(160, HEAD_1, "feat/pr-160") },
      reviewsByPr: { 160: [rev.review] },
      filesByPr: { 160: [makeRealRestFile("app/localization.ts")] },
      runs: postRuns,
      dispatchHandler: async () => {
        for (let k = 0; k < candidateCount; k++) {
          postRuns.push({
            id: 95000 + k,
            repository: { id: policy.repository_id, full_name: policy.repository },
            path: policy.workflow_path,
            event: "workflow_dispatch",
            head_sha: HEAD_1,
            head_branch: "feat/pr-160",
            display_title: fullRunTitle(HEAD_1, BASE),
            status: "queued",
            conclusion: null,
            run_attempt: 1,
            created_at: "2026-12-10T11:01:05Z",
          });
        }
        const err = new Error("HTTP 504 Gateway Timeout");
        err.status = 504;
        err.uncertain = true;
        throw err;
      },
    });

    const res = await runDispatchController({
      policy, policyDigest, trustedDefaultSha: BASE,
      controllerRunId: 52100 + candidateCount, controllerRunAttempt: 1, controllerSourceSha: BASE,
      invocationId: `inv-uncertain-${candidateCount}`, commentEvent: rev.commentEvent,
      github, ledgerStore: store, now: () => "2026-12-10T11:01:00Z",
    });
    assert.equal(res.ok, false);
    assert.equal(res.code, "dispatch-uncertain");
    assert.equal(res.postCount, 1);
    assert.equal(github.dispatchCalls, 1);
    assert.equal(res.candidateRunIds.length, candidateCount);
    assert.equal(
      res.runVerification,
      candidateCount === 0
        ? "no-candidates-not-proven-unsent"
        : candidateCount === 1
          ? "single-candidate-unattributed"
          : "multiple-candidates-conflict",
    );
    const saved = store.readLedger().ledger;
    assert.equal(saved.active_slot.status, "dispatch-uncertain");
    assert.equal(saved.active_slot.known_run_id, null);
  }

  // 5. POST 200 followed by GET 404, missing repo, or attempt=2 -> isolated, 0 retries, slot held.
  for (const [label, getRunHandler] of [
    ["404", async () => ({ ok: false, status: 404, run: null, error: "run-not-found-404" })],
    ["missing repo", async runId => ({
      ok: true, status: 200, error: null,
      run: { id: runId, path: policy.workflow_path, event: "workflow_dispatch", head_sha: HEAD_1, head_branch: "feat/pr-160", display_title: fullRunTitle(HEAD_1, BASE), status: "queued", conclusion: null, run_attempt: 1 },
    })],
    ["initial attempt=2", async runId => ({
      ok: true, status: 200, error: null,
      run: { id: runId, repository: { id: policy.repository_id, full_name: policy.repository }, path: policy.workflow_path, event: "workflow_dispatch", head_sha: HEAD_1, head_branch: "feat/pr-160", display_title: fullRunTitle(HEAD_1, BASE), status: "queued", conclusion: null, run_attempt: 2 },
    })],
  ]) {
    const { store, enable } = setupBareLedger(t);
    await enable();
    const rev = makeApprovalReview({ pr: 160, head: HEAD_1, reviewId: 7601 });
    const github = makeMockGitHub({
      prs: { 160: makePr(160, HEAD_1, "feat/pr-160") },
      reviewsByPr: { 160: [rev.review] },
      filesByPr: { 160: [makeRealRestFile("app/localization.ts")] },
      getRunHandler,
    });
    const res = await runDispatchController({
      policy, policyDigest, trustedDefaultSha: BASE,
      controllerRunId: 52201, controllerRunAttempt: 1, controllerSourceSha: BASE,
      invocationId: `inv-get-${label}`, commentEvent: rev.commentEvent,
      github, ledgerStore: store, now: () => "2026-12-10T11:01:00Z",
    });
    assert.equal(res.ok, false, label);
    assert.equal(res.code, "dispatched-run-unverified", label);
    assert.equal(res.postCount, 1, label);
    assert.equal(store.readLedger().ledger.active_slot.status, "dispatch-uncertain", label);
  }

  // 6. Result persistence failure after POST -> consumption + reserved slot intact; 0 retries.
  {
    const { store, enable } = setupBareLedger(t);
    await enable();
    const rev = makeApprovalReview({ pr: 160, head: HEAD_1, reviewId: 7602 });
    const github = makeMockGitHub({
      prs: { 160: makePr(160, HEAD_1, "feat/pr-160") },
      reviewsByPr: { 160: [rev.review] },
      filesByPr: { 160: [makeRealRestFile("app/localization.ts")] },
    });
    let casCalls = 0;
    const flakyStore = {
      readLedger: () => store.readLedger(),
      async compareAndSwapLedger(args) {
        casCalls += 1;
        if (casCalls === 1) return store.compareAndSwapLedger(args);
        return { ok: false, commitSha: null, conflict: false, uncertain: true, error: "simulated post-dispatch save failure" };
      },
    };
    const res = await runDispatchController({
      policy, policyDigest, trustedDefaultSha: BASE,
      controllerRunId: 52202, controllerRunAttempt: 1, controllerSourceSha: BASE,
      invocationId: "inv-save-fail", commentEvent: rev.commentEvent,
      github, ledgerStore: flakyStore, now: () => "2026-12-10T11:01:00Z",
    });
    assert.equal(res.ok, false);
    assert.equal(res.code, "dispatch-succeeded-persist-failed");
    assert.equal(res.postCount, 1);
    assert.ok(store.readLedger().ledger.consumed_reviews["7602"]);
    assert.equal(store.readLedger().ledger.active_slot.status, "reserved-pre-dispatch");
  }

  // 7. Controller rerun (run_attempt != 1) MUST NEVER POST even when ledger has NO consumption!
  {
    const { store, enable } = setupBareLedger(t);
    await enable();
    const rev = makeApprovalReview({ pr: 160, head: HEAD_1, reviewId: 7603 });
    const github = makeMockGitHub({
      prs: { 160: makePr(160, HEAD_1, "feat/pr-160") },
      reviewsByPr: { 160: [rev.review] },
      filesByPr: { 160: [makeRealRestFile("app/localization.ts")] },
    });
    const res = await runDispatchController({
      policy, policyDigest, trustedDefaultSha: BASE,
      controllerRunId: 52203, controllerRunAttempt: 2, controllerSourceSha: BASE,
      invocationId: "inv-rerun", commentEvent: rev.commentEvent,
      github, ledgerStore: store, now: () => "2026-12-10T11:01:00Z",
    });
    assert.equal(res.code, "controller-rerun-not-allowed");
    assert.equal(res.postCount, 0);
    assert.equal(github.dispatchCalls, 0);
    assert.equal(store.readLedger().ledger.active_slot, null);
  }
});

test("post-consumption revalidation catches busy/new-success/new-failure runs, disable during recheck, expiry at final admission, and supports terminal release into previous_run_id re-dispatch", async t => {
  // P1-C: Test EVERY post-consumption mutation window -> 0 POST, permanent consumption!
  const mutations = [
    "head-moved",
    "pr-closed",
    "revoked",
    "review-edited",
    "manual-run-busy",
    "run-became-accepted-success",
    "newer-failed-run-superseded",
    "malformed-run-during-pre-post",
    "empty-commit-during-second-snapshot",
    "pr-closed-during-final-runs",
    "target-advanced-during-final-runs",
    "head-branch-ref-moved-during-final-runs",
    "disabled-during-recheck",
    "expired-at-final-admission",
  ];
  for (const mutation of mutations) {
    const { store, enable } = setupBareLedger(t);
    await enable();
    const rev = makeApprovalReview({ pr: 160, head: HEAD_1, reviewId: 7701, expiresAt: "2026-12-10T11:05:00Z" });
    const prs = { 160: makePr(160, HEAD_1, "feat/pr-160") };
    const reviewsByPr = { 160: [rev.review] };
    const runs = [];
    const jobsByRunId = {};
    let currentTime = "2026-12-10T11:01:00Z";
    let diffCalls = 0;
    let listRunsCalls = 0;
    const github = makeMockGitHub({
      prs,
      reviewsByPr,
      filesByPr: { 160: [makeRealRestFile("app/localization.ts")] },
      runs,
      jobsByRunId,
      onGetImmutableDiff: async () => {
        diffCalls += 1;
        // Concrete P1-C race: DURING the second snapshot's getImmutableDiff (AFTER getPullRequest returned old HEAD_1),
        // an empty commit advances PR head & branch ref to HEAD_2 while the diff/REST files remain identical!
        if (mutation === "empty-commit-during-second-snapshot" && diffCalls === 2) {
          prs[160].head.sha = HEAD_2;
          github.setBranchSha("feat/pr-160", HEAD_2);
        }
      },
      listRunsHandler: async () => {
        listRunsCalls += 1;
        // Concrete P1-C races: PR closes, target advances, or live head branch ref moves DURING final runs lookup!
        if (listRunsCalls === 2) {
          if (mutation === "pr-closed-during-final-runs") {
            prs[160].state = "closed";
          }
          if (mutation === "target-advanced-during-final-runs") {
            github.setTargetSha(HEAD_2);
          }
          if (mutation === "head-branch-ref-moved-during-final-runs") {
            github.setBranchSha("feat/pr-160", HEAD_2);
          }
        }
        return { runs: structuredClone(runs), complete: true };
      },
    });

    const res = await runDispatchController({
      policy, policyDigest, trustedDefaultSha: BASE,
      controllerRunId: 53001, controllerRunAttempt: 1, controllerSourceSha: BASE,
      invocationId: `inv-prepost-${mutation}`, commentEvent: rev.commentEvent,
      github, ledgerStore: store, now: () => currentTime,
      hooks: {
        afterConsumeBeforePost: async () => {
          if (mutation === "head-moved") prs[160].head.sha = HEAD_2;
          if (mutation === "pr-closed") prs[160].state = "closed";
          if (mutation === "review-edited") reviewsByPr[160][0].body += " edited";
          if (mutation === "revoked") {
            reviewsByPr[160].push({
              id: 7799,
              state: "COMMENTED",
              commit_id: HEAD_1,
              submitted_at: "2026-12-10T11:00:50Z",
              author_association: "OWNER",
              user: { login: "reviewer" },
              body: formatCancellationBlock({ repositoryId: policy.repository_id, pr: 160, targetReviewId: 7701 }),
            });
          }
          if (mutation === "manual-run-busy") {
            runs.push({
              id: 98001,
              repository: { id: policy.repository_id, full_name: policy.repository },
              path: policy.workflow_path,
              event: "workflow_dispatch",
              head_sha: HEAD_2,
              head_branch: "feat/other",
              display_title: fullRunTitle(HEAD_2, BASE),
              status: "in_progress",
              conclusion: null,
              run_attempt: 1,
              run_started_at: "2026-12-10T11:00:30Z",
            });
          }
          if (mutation === "malformed-run-during-pre-post") {
            runs.push({
              id: 98009,
              // Missing path and status: must fail closed, never be filtered away!
              event: "workflow_dispatch",
              head_sha: HEAD_2,
              run_attempt: 1,
            });
          }
          if (mutation === "run-became-accepted-success") {
            runs.push({
              id: 98002,
              repository: { id: policy.repository_id, full_name: policy.repository },
              path: policy.workflow_path,
              event: "workflow_dispatch",
              head_sha: HEAD_1,
              head_branch: "feat/pr-160",
              display_title: fullRunTitle(HEAD_1, BASE),
              status: "completed",
              conclusion: "success",
              run_attempt: 1,
              run_started_at: "2026-12-10T10:30:00Z",
              updated_at: "2026-12-10T11:00:55Z",
            });
            jobsByRunId[98002] = makePassingFullJobs(1);
          }
          if (mutation === "newer-failed-run-superseded") {
            runs.push({
              id: 98003,
              repository: { id: policy.repository_id, full_name: policy.repository },
              path: policy.workflow_path,
              event: "workflow_dispatch",
              head_sha: HEAD_1,
              head_branch: "feat/pr-160",
              display_title: fullRunTitle(HEAD_1, BASE),
              status: "completed",
              conclusion: "failure",
              run_attempt: 1,
              run_started_at: "2026-12-10T10:30:00Z",
              updated_at: "2026-12-10T11:00:55Z",
            });
          }
        },
        afterPrePostChecksBeforeFinalLedgerRead: async ({ commitSha, ledger }) => {
          if (mutation === "disabled-during-recheck") {
            // Operator disables AFTER slow PR/review/runs rechecks, right before final ledger check!
            const stopped = disableLedger(ledger, policy, { now: "2026-12-10T11:01:30Z" });
            const cas = await store.compareAndSwapLedger({ expectedParentSha: commitSha, nextLedger: stopped, message: "operator disable during recheck" });
            assert.equal(cas.ok, true);
          }
          if (mutation === "expired-at-final-admission") {
            // Clock crosses expires_at AFTER snapshot verification, right before final admission!
            currentTime = "2026-12-10T11:05:00Z";
          }
        },
      },
    });

    assert.equal(res.ok, false, mutation);
    assert.equal(res.postCount, 0, mutation);
    assert.equal(github.dispatchCalls, 0, mutation);
    assert.equal(res.consumptionDecision, "consumed-permanent", mutation);
    assert.ok(store.readLedger().ledger.consumed_reviews["7701"], mutation);
  }

  // Verified terminal failure releases slot while keeping old review consumed, allowing explicit post-completion previous_run_id re-approval.
  {
    const { store, enable } = setupBareLedger(t);
    await enable();
    const rev1 = makeApprovalReview({ pr: 160, head: HEAD_1, reviewId: 7710 });
    const reviewsByPr = { 160: [rev1.review] };
    const github = makeMockGitHub({
      prs: { 160: makePr(160, HEAD_1, "feat/pr-160") },
      reviewsByPr,
      filesByPr: { 160: [makeRealRestFile("app/localization.ts")] },
    });
    const first = await runDispatchController({
      policy, policyDigest, trustedDefaultSha: BASE,
      controllerRunId: 53010, controllerRunAttempt: 1, controllerSourceSha: BASE,
      invocationId: "inv-first-run", commentEvent: rev1.commentEvent,
      github, ledgerStore: store, now: () => "2026-12-10T11:01:00Z",
    });
    assert.equal(first.ok, true);
    const failedRunId = first.runId;

    // Mark first run completed with failure at 11:25Z.
    github.runs[0].status = "completed";
    github.runs[0].conclusion = "failure";
    github.runs[0].updated_at = "2026-12-10T11:25:00Z";

    // New explicit approval submitted AFTER 11:25Z referencing exact previous_run_id.
    const block2 = formatApprovalBlock({
      repositoryId: policy.repository_id,
      pr: 160,
      head: HEAD_1,
      base: BASE,
      baseRef: policy.target_branch,
      policyDigest,
      expiresAt: "2026-12-11T09:00:00Z",
      previousRunId: failedRunId,
    });
    const body2 = `Re-approval after diagnosing run ${failedRunId}\n\n${block2}\n`;
    const { command: cmd2 } = formatDispatchCommand({ reviewId: 7711, reviewBody: body2 });
    reviewsByPr[160].push({
      id: 7711,
      state: "COMMENTED",
      commit_id: HEAD_1,
      submitted_at: "2026-12-10T12:00:00Z",
      author_association: "OWNER",
      user: { login: "reviewer" },
      body: body2,
    });
    const event2 = {
      action: "created",
      issue: { number: 160, pull_request: {} },
      comment: {
        id: 8711,
        body: cmd2,
        created_at: "2026-12-10T12:05:00Z",
        author_association: "OWNER",
        user: { login: "coordinator" },
      },
    };
    const second = await runDispatchController({
      policy, policyDigest, trustedDefaultSha: BASE,
      controllerRunId: 53011, controllerRunAttempt: 1, controllerSourceSha: BASE,
      invocationId: "inv-second-run", commentEvent: event2,
      github, ledgerStore: store, now: () => "2026-12-10T12:06:00Z",
    });
    assert.equal(second.ok, true);
    assert.equal(second.postCount, 1);
    assert.notEqual(second.runId, failedRunId);
    const finalLedger = store.readLedger().ledger;
    assert.ok(finalLedger.consumed_reviews["7710"]);
    assert.ok(finalLedger.consumed_reviews["7711"]);
    assert.equal(finalLedger.active_slot.known_run_id, second.runId);
    assert.equal(finalLedger.active_slot.known_run_attempt, 1);
  }
});

test("GitHub REST client enforces fixed origin, API 2026-03-10, redirect/204/body-timeout/byte-cap/drift guards, reconcile deadline, and verified 422/200 ref CAS", async t => {
  const makeResponse = (status, body, headers = {}) => ({
    status,
    headers: { get: k => headers[k.toLowerCase()] ?? null },
    text: async () => (body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body)),
  });

  // 1. Exact POST payload/headers/API version and absence of return_run_details.
  const requests = [];
  const client = createGitHubDispatchClient({
    policy,
    token: "test-ephemeral-token",
    fetchImpl: async (url, init) => {
      requests.push({ url, init });
      if (url.endsWith("/actions/workflows/ci.yml/dispatches")) {
        return makeResponse(200, {
          workflow_run_id: 991234,
          run_url: "https://api.github.com/repos/5gmt/mind-forever-voyaging/actions/runs/991234",
          html_url: "https://github.com/5gmt/mind-forever-voyaging/actions/runs/991234",
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
  });
  const dispatchRes = await client.dispatchWorkflow({
    ref: "feat/story-copy",
    inputs: { head_sha: HEAD_1, base_sha: BASE, save_evidence: "false" },
  });
  assert.equal(dispatchRes.ok, true);
  assert.equal(dispatchRes.workflowRunId, 991234);
  assert.equal(requests[0].init.redirect, "manual");
  assert.equal(requests[0].init.headers["X-GitHub-Api-Version"], "2026-03-10");
  const sentBody = JSON.parse(requests[0].init.body);
  assert.equal(Object.prototype.hasOwnProperty.call(sentBody, "return_run_details"), false);

  // 2. Rejects HTTP 302 redirect, HTTP 204, and HTTP 500 with 0 retries.
  const redirectClient = createGitHubDispatchClient({
    policy, token: "tok", fetchImpl: async () => makeResponse(302, "", { location: "https://evil.example" }),
  });
  await assert.rejects(
    () => redirectClient.dispatchWorkflow({ ref: "feat/x", inputs: { head_sha: HEAD_1, base_sha: BASE, save_evidence: "false" } }),
    err => err.redirectRejected === true,
  );

  let post500Count = 0;
  const fail500Client = createGitHubDispatchClient({
    policy, token: "tok", fetchImpl: async () => { post500Count += 1; return makeResponse(500, { message: "err" }); },
  });
  await assert.rejects(
    () => fail500Client.dispatchWorkflow({ ref: "feat/x", inputs: { head_sha: HEAD_1, base_sha: BASE, save_evidence: "false" } }),
    err => err.status === 500 && err.uncertain === true,
  );
  assert.equal(post500Count, 1);

  let post204Count = 0;
  const fail204Client = createGitHubDispatchClient({
    policy, token: "tok", fetchImpl: async () => { post204Count += 1; return makeResponse(204); },
  });
  await assert.rejects(
    () => fail204Client.dispatchWorkflow({ ref: "feat/x", inputs: { head_sha: HEAD_1, base_sha: BASE, save_evidence: "false" } }),
    err => err.status === 204,
  );
  assert.equal(post204Count, 1);

  // 3. P2: Timeout held through response body read AND response byte cap enforced!
  const slowBodyClient = createGitHubDispatchClient({
    policy,
    token: "tok",
    requestTimeoutMs: 40,
    fetchImpl: async () => ({
      status: 200,
      headers: { get: () => null },
      text: () => new Promise(resolve => { setTimeout(() => resolve("{}"), 500); }),
    }),
  });
  await assert.rejects(() => slowBodyClient.getTargetBranchSha(), /timed out/i);

  const oversizedBodyClient = createGitHubDispatchClient({
    policy,
    token: "tok",
    maxResponseBytes: 64,
    fetchImpl: async () => makeResponse(200, "x".repeat(200)),
  });
  await assert.rejects(() => oversizedBodyClient.getTargetBranchSha(), /exceeded maximum 64 bytes/);

  // 4. P2: paginateKeyed rejects total_count drift and duplicate run IDs; respects deadlineMs.
  let driftPage = 0;
  const driftClient = createGitHubDispatchClient({
    policy,
    token: "tok",
    fetchImpl: async () => {
      driftPage += 1;
      if (driftPage === 1) {
        return makeResponse(200, { total_count: 2, workflow_runs: [{ id: 1 }] }, { link: '<https://api.github.com/?page=2>; rel="next"' });
      }
      return makeResponse(200, { total_count: 3, workflow_runs: [{ id: 2 }] });
    },
  });
  const driftRes = await driftClient.listFullWorkflowRuns();
  assert.equal(driftRes.complete, false);
  assert.match(driftRes.reason, /total_count drifted/);

  const dupRunClient = createGitHubDispatchClient({
    policy,
    token: "tok",
    fetchImpl: async () => makeResponse(200, { total_count: 2, workflow_runs: [{ id: 1 }, { id: 1 }] }),
  });
  assert.equal((await dupRunClient.listFullWorkflowRuns()).complete, false);

  let expiredFetches = 0;
  const deadlineClient = createGitHubDispatchClient({
    policy,
    token: "tok",
    clockMs: () => 2000,
    fetchImpl: async () => { expiredFetches += 1; return makeResponse(200, { total_count: 0, workflow_runs: [] }); },
  });
  await assert.rejects(() => deadlineClient.listFullWorkflowRuns({ deadlineMs: 1500 }), /deadline exhausted/);
  assert.equal(expiredFetches, 0);

  // 5. P2: Reconcile loop respects absolute deadlineMs and never sleeps/polls past it!
  {
    const { store, enable } = setupBareLedger(t);
    await enable();
    const rev = makeApprovalReview({ pr: 160, head: HEAD_1, reviewId: 7890 });
    let clock = Date.parse("2026-12-10T11:01:00Z");
    const sleptMs = [];
    let reconcileListCalls = 0;
    const github = makeMockGitHub({
      prs: { 160: makePr(160, HEAD_1, "feat/pr-160") },
      reviewsByPr: { 160: [rev.review] },
      filesByPr: { 160: [makeRealRestFile("app/localization.ts")] },
      dispatchHandler: async () => {
        clock += 5000;
        const err = new Error("POST timeout");
        err.uncertain = true;
        throw err;
      },
      listRunsHandler: async opts => {
        if (opts?.deadlineMs !== undefined) {
          reconcileListCalls += 1;
          clock += 200_000; // Advance past 300s deadline after 2nd poll!
        }
        return { runs: [], complete: true };
      },
    });
    const res = await runDispatchController({
      policy, policyDigest, trustedDefaultSha: BASE,
      controllerRunId: 53999, controllerRunAttempt: 1, controllerSourceSha: BASE,
      invocationId: "inv-reconcile-deadline", commentEvent: rev.commentEvent,
      github, ledgerStore: store,
      now: () => new Date(clock).toISOString(),
      reconcilePollIntervalMs: 120_000,
      sleep: async ms => { sleptMs.push(ms); clock += ms; },
    });
    assert.equal(res.code, "dispatch-uncertain");
    assert.equal(reconcileListCalls, 1);
    assert.ok(sleptMs.every(ms => ms <= 100_000)); // Clamped to remaining deadline!
  }

  // 6. P2: Git Data API CAS verifies 422 branch advancement and 200 returned ref SHA!
  const sampleLedger = enableLedger(
    {
      schema: "ci-dispatch-ledger-v1",
      repository: policy.repository,
      repository_id: policy.repository_id,
      activation: {
        status: "disabled",
        generation: 0,
        policy_digest: policyDigest,
        adopted_source_sha: BASE,
        enabled_at: null,
        disabled_at: "2026-12-10T09:00:00Z",
        pilot_restriction: null,
      },
      active_slot: null,
      consumed_reviews: {},
      tuples: {},
      invocations: {},
    },
    policy,
    { policyDigest, adoptedSourceSha: BASE, now: "2026-12-10T09:30:00Z" },
  );
  const newSha = "3".repeat(40);
  for (const [label, patchStatus, patchBody, refGetSha, expectedConflict, expectedUncertain] of [
    ["422 with advanced ref -> confirmed conflict", 422, { message: "not ff" }, HEAD_2, true, false],
    ["422 without ref advancement -> uncertain (no retry)", 422, { message: "other validation error" }, BASE, false, true],
    ["200 with mismatched returned SHA -> uncertain", 200, { ref: "refs/heads/ci-dispatch-state", object: { sha: HEAD_2 } }, BASE, false, true],
    ["200 with exact returned ref/SHA -> ok", 200, { ref: "refs/heads/ci-dispatch-state", object: { sha: newSha } }, BASE, false, false],
  ]) {
    const casClient = createGitHubDispatchClient({
      policy,
      token: "tok",
      fetchImpl: async (url, init) => {
        if (url.endsWith("/git/blobs")) return makeResponse(201, { sha: "1".repeat(40) });
        if (url.endsWith("/git/trees")) return makeResponse(201, { sha: "2".repeat(40) });
        if (url.endsWith("/git/commits")) return makeResponse(201, { sha: newSha });
        if (url.endsWith("/git/refs/heads/ci-dispatch-state") && init.method === "PATCH") return makeResponse(patchStatus, patchBody);
        if (url.endsWith("/git/ref/heads/ci-dispatch-state") && init.method === "GET") return makeResponse(200, { object: { sha: refGetSha } });
        throw new Error(`Unexpected ${init.method} ${url}`);
      },
    });
    const res = await casClient.compareAndSwapLedger({ expectedParentSha: BASE, nextLedger: sampleLedger, message: "test" });
    assert.equal(res.conflict, expectedConflict, label);
    assert.equal(res.uncertain, expectedUncertain, label);
    assert.equal(res.ok, !expectedConflict && !expectedUncertain, label);
  }

  // 7. P1-A residual: real client getImmutableDiff requires explicit truncated===false, commit/tree SHA identity, and tree array shape.
  const baseTreeSha = "7".repeat(40);
  const headTreeSha = "8".repeat(40);
  const wrongSha = "9".repeat(40);
  const makeImmutableClient = ({
    baseCommit = { sha: BASE, tree: { sha: baseTreeSha } },
    headCommit = { sha: HEAD_1, tree: { sha: headTreeSha } },
    baseTree = { sha: baseTreeSha, truncated: false, tree: [{ path: "app/localization.ts", mode: "100644", type: "blob", sha: BLOB_OLD }] },
    headTree = { sha: headTreeSha, truncated: false, tree: [{ path: "app/localization.ts", mode: "100644", type: "blob", sha: BLOB_NEW }] },
  } = {}) => createGitHubDispatchClient({
    policy,
    token: "tok",
    fetchImpl: async url => {
      if (url.endsWith(`/git/commits/${BASE}`)) return makeResponse(200, baseCommit);
      if (url.endsWith(`/git/commits/${HEAD_1}`)) return makeResponse(200, headCommit);
      if (url.endsWith(`/git/trees/${baseTreeSha}?recursive=1`)) return makeResponse(200, baseTree);
      if (url.endsWith(`/git/trees/${headTreeSha}?recursive=1`)) return makeResponse(200, headTree);
      throw new Error(`Unexpected URL ${url}`);
    },
  });

  // Valid immutable client response passes.
  assert.equal((await makeImmutableClient().getImmutableDiff(BASE, HEAD_1)).ok, true);
  // Missing / null / non-boolean truncated -> fail closed.
  assert.equal((await makeImmutableClient({ headTree: { sha: headTreeSha, tree: [] } }).getImmutableDiff(BASE, HEAD_1)).code, "truncated-tree");
  assert.equal((await makeImmutableClient({ baseTree: { sha: baseTreeSha, truncated: null, tree: [] } }).getImmutableDiff(BASE, HEAD_1)).code, "truncated-tree");
  assert.equal((await makeImmutableClient({ headTree: { sha: headTreeSha, truncated: "false", tree: [] } }).getImmutableDiff(BASE, HEAD_1)).code, "truncated-tree");
  // Mismatched returned commit SHA -> fail closed.
  assert.equal((await makeImmutableClient({ headCommit: { sha: wrongSha, tree: { sha: headTreeSha } } }).getImmutableDiff(BASE, HEAD_1)).code, "commit-identity-mismatch");
  // Mismatched returned tree SHA -> fail closed.
  assert.equal((await makeImmutableClient({ headTree: { sha: wrongSha, truncated: false, tree: [] } }).getImmutableDiff(BASE, HEAD_1)).code, "tree-identity-mismatch");
  // Non-array tree -> fail closed.
  assert.equal((await makeImmutableClient({ headTree: { sha: headTreeSha, truncated: false, tree: { invalid: true } } }).getImmutableDiff(BASE, HEAD_1)).code, "invalid-tree");

  // 8. P2 residual: stalled reader.cancel() on response overflow finishes within bounded cap (does not hang).
  const stalledCancelClient = createGitHubDispatchClient({
    policy,
    token: "tok",
    requestTimeoutMs: 5000,
    maxResponseBytes: 16,
    fetchImpl: async () => ({
      status: 200,
      headers: { get: () => null },
      body: {
        getReader() {
          return {
            async read() { return { done: false, value: Buffer.from("x".repeat(64)) }; },
            cancel() { return new Promise(() => {}); }, // Never resolves!
            releaseLock() {},
          };
        },
      },
    }),
  });
  const tStart = Date.now();
  await assert.rejects(() => stalledCancelClient.getTargetBranchSha(), /exceeded maximum 16 bytes/);
  assert.ok(Date.now() - tStart < 1500, "overflow with stalled reader.cancel() must return promptly");

  // 9. P2 residual: raw transport error text / secret-like content is NEVER persisted into the ledger.
  {
    const { store, enable } = setupBareLedger(t);
    await enable();
    const rev = makeApprovalReview({ pr: 160, head: HEAD_1, reviewId: 7895 });
    const github = makeMockGitHub({
      prs: { 160: makePr(160, HEAD_1, "feat/pr-160") },
      reviewsByPr: { 160: [rev.review] },
      filesByPr: { 160: [makeRealRestFile("app/localization.ts")] },
      dispatchHandler: async () => {
        const err = new Error("transport leak Bearer ghs_secret_token_never_persist raw body");
        err.networkError = true;
        err.uncertain = true;
        throw err;
      },
    });
    const res = await runDispatchController({
      policy, policyDigest, trustedDefaultSha: BASE,
      controllerRunId: 53998, controllerRunAttempt: 1, controllerSourceSha: BASE,
      invocationId: "inv-safe-error-persist", commentEvent: rev.commentEvent,
      github, ledgerStore: store, now: () => "2026-12-10T11:01:00Z",
    });
    assert.equal(res.code, "dispatch-uncertain");
    const persistedJson = JSON.stringify(store.readLedger().ledger);
    assert.equal(persistedJson.includes("ghs_secret_token_never_persist"), false);
    assert.equal(persistedJson.includes("Bearer"), false);
    assert.equal(persistedJson.includes("network-transport-error"), true);
  }
});
