import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fullRunTitle } from "../../scripts/ci-readiness.mjs";
import {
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

function makeApprovalReview({ pr, head, reviewId, submittedAt = "2026-12-10T10:00:00Z", expiresAt = "2026-12-11T09:00:00Z" }) {
  const block = formatApprovalBlock({
    repositoryId: policy.repository_id,
    pr,
    head,
    base: BASE,
    baseRef: policy.target_branch,
    policyDigest,
    expiresAt,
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
  runs = [],
  dispatchHandler,
  getRunHandler,
}) {
  let dispatchCalls = 0;
  let nextRunId = 990001;
  const dispatchedInputs = [];

  return {
    get dispatchCalls() { return dispatchCalls; },
    dispatchedInputs,
    runs,
    async getTargetBranchSha() { return BASE; },
    async getPullRequest(prNumber) { return structuredClone(prs[prNumber]); },
    async isBaseIncluded() { return true; },
    async listPullRequestReviews(prNumber) { return { reviews: structuredClone(reviewsByPr[prNumber] ?? []), complete: true }; },
    async listPullRequestFiles(prNumber) { return { files: structuredClone(filesByPr[prNumber] ?? []), complete: true }; },
    async getUserRepositoryPermission() { return "admin"; },
    async listFullWorkflowRuns() { return { runs: structuredClone(runs), complete: true }; },
    async listWorkflowRunAttemptJobs() { return { jobs: [], complete: true }; },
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
          filesByPr: { 160: [{ filename: "app/localization.ts", status: "modified", mode: "100644" }] },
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
          filesByPr: { 160: [{ filename: "app/localization.ts", status: "modified", mode: "100644" }] },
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
            160: [{ filename: "app/localization.ts", status: "modified", mode: "100644" }],
            161: [{ filename: "app/page.tsx", status: "modified", mode: "100644" }],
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
        policy,
        policyDigest,
        trustedDefaultSha: BASE,
        controllerRunId: 51001,
        controllerRunAttempt: 1,
        controllerSourceSha: BASE,
        invocationId: `inv-a-${scenario.name}`,
        commentEvent: s.eventA,
        github,
        ledgerStore: store,
        now: () => "2026-12-10T11:01:00Z",
        hooks: { onBeforeConsumeRefUpdate: makeHook() },
      }),
      runDispatchController({
        policy,
        policyDigest,
        trustedDefaultSha: BASE,
        controllerRunId: 51002,
        controllerRunAttempt: 1,
        controllerSourceSha: BASE,
        invocationId: `inv-b-${scenario.name}`,
        commentEvent: s.eventB,
        github,
        ledgerStore: store,
        now: () => "2026-12-10T11:01:00Z",
        hooks: { onBeforeConsumeRefUpdate: makeHook() },
      }),
    ]);

    // Confirm both workers built true sibling commits from the exact same parent S.
    assert.equal(observedParents[0].parentSha, observedParents[1].parentSha, scenario.name);
    assert.notEqual(observedParents[0].commitSha, observedParents[1].commitSha, scenario.name);

    // Exactly one winner dispatched once; loser dispatched 0 times.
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

    // For cross-PR race, losing PR's review must remain unconsumed (busy rejection without consumption).
    const finalLedger = store.readLedger().ledger;
    if (scenario.name.includes("different PRs")) {
      assert.equal(Object.keys(finalLedger.consumed_reviews).length, 1);
    }
  }
});

test("fault injection preserves permanent consumption, zero retries, and fail-closed isolation across crashes, timeouts, 404, persist failures, and reruns", async t => {
  // 1. Crash BEFORE consume -> 0 POST, ledger confirms unconsumed (safe to re-request).
  {
    const { store, enable } = setupBareLedger(t);
    await enable();
    const rev = makeApprovalReview({ pr: 160, head: HEAD_1, reviewId: 7401 });
    const github = makeMockGitHub({
      prs: { 160: makePr(160, HEAD_1, "feat/pr-160") },
      reviewsByPr: { 160: [rev.review] },
      filesByPr: { 160: [{ filename: "app/localization.ts", status: "modified", mode: "100644" }] },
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

  // 2. Crash AFTER consume, BEFORE POST -> 0 POST (at-most-once allows 0 runs); redelivery sends 0 POSTs.
  {
    const { store, enable } = setupBareLedger(t);
    await enable();
    const rev = makeApprovalReview({ pr: 160, head: HEAD_1, reviewId: 7402 });
    const github = makeMockGitHub({
      prs: { 160: makePr(160, HEAD_1, "feat/pr-160") },
      reviewsByPr: { 160: [rev.review] },
      filesByPr: { 160: [{ filename: "app/localization.ts", status: "modified", mode: "100644" }] },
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

    // Redelivery must NOT dispatch!
    const redelivery = await runDispatchController({
      policy, policyDigest, trustedDefaultSha: BASE,
      controllerRunId: 52003, controllerRunAttempt: 1, controllerSourceSha: BASE,
      invocationId: "inv-redelivery", commentEvent: rev.commentEvent,
      github, ledgerStore: store, now: () => "2026-12-10T11:02:00Z",
    });
    assert.equal(redelivery.ok, false);
    assert.equal(redelivery.code, "unresolved-active-slot");
    assert.equal(redelivery.postCount, 0);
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
      filesByPr: { 160: [{ filename: "app/localization.ts", status: "modified", mode: "100644" }] },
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

  // 4. Pre-POST invalidation (revocation or disable between consume and POST) -> 0 POST, consumption stays permanent!
  {
    const { store, enable } = setupBareLedger(t);
    await enable();
    const rev = makeApprovalReview({ pr: 160, head: HEAD_1, reviewId: 7404 });
    const reviewsByPr = { 160: [rev.review] };
    const github = makeMockGitHub({
      prs: { 160: makePr(160, HEAD_1, "feat/pr-160") },
      reviewsByPr,
      filesByPr: { 160: [{ filename: "app/localization.ts", status: "modified", mode: "100644" }] },
    });
    const res = await runDispatchController({
      policy, policyDigest, trustedDefaultSha: BASE,
      controllerRunId: 52005, controllerRunAttempt: 1, controllerSourceSha: BASE,
      invocationId: "inv-pre-post-revoked", commentEvent: rev.commentEvent,
      github, ledgerStore: store, now: () => "2026-12-10T11:01:00Z",
      hooks: {
        afterConsumeBeforePost: async () => {
          reviewsByPr[160].push({
            id: 7405,
            state: "COMMENTED",
            commit_id: HEAD_1,
            submitted_at: "2026-12-10T11:00:50Z",
            author_association: "OWNER",
            user: { login: "reviewer" },
            body: formatCancellationBlock({ repositoryId: policy.repository_id, pr: 160, targetReviewId: 7404 }),
          });
        },
      },
    });
    assert.equal(res.ok, false);
    assert.equal(res.code, "pre-post-approval-revoked");
    assert.equal(res.postCount, 0);
    assert.equal(github.dispatchCalls, 0);
    // Consumption MUST stay permanent, never reverted.
    assert.ok(store.readLedger().ledger.consumed_reviews["7404"]);
  }

  // 4b. Disabling ledger (bumping generation) between consume and POST -> 0 POST!
  {
    const { store, enable } = setupBareLedger(t);
    await enable();
    const rev = makeApprovalReview({ pr: 160, head: HEAD_1, reviewId: 7406 });
    const github = makeMockGitHub({
      prs: { 160: makePr(160, HEAD_1, "feat/pr-160") },
      reviewsByPr: { 160: [rev.review] },
      filesByPr: { 160: [{ filename: "app/localization.ts", status: "modified", mode: "100644" }] },
    });
    const res = await runDispatchController({
      policy, policyDigest, trustedDefaultSha: BASE,
      controllerRunId: 52006, controllerRunAttempt: 1, controllerSourceSha: BASE,
      invocationId: "inv-pre-post-disabled", commentEvent: rev.commentEvent,
      github, ledgerStore: store, now: () => "2026-12-10T11:01:00Z",
      hooks: {
        afterConsumeBeforePost: async ({ commitSha, ledger }) => {
          const stopped = disableLedger(ledger, policy, { now: "2026-12-10T11:01:01Z" });
          const cas = await store.compareAndSwapLedger({ expectedParentSha: commitSha, nextLedger: stopped, message: "operator disable" });
          assert.equal(cas.ok, true);
        },
      },
    });
    assert.equal(res.code, "pre-post-activation-or-slot-changed");
    assert.equal(res.postCount, 0);
    assert.equal(github.dispatchCalls, 0);
  }

  // 5. POST timeout / 5xx with 0, 1, and 2 candidate runs -> 0 retries, never auto-attributes even 1 candidate!
  for (const candidateCount of [0, 1, 2]) {
    const { store, enable } = setupBareLedger(t);
    await enable();
    const rev = makeApprovalReview({ pr: 160, head: HEAD_1, reviewId: 7500 + candidateCount });
    const postRuns = [];
    const github = makeMockGitHub({
      prs: { 160: makePr(160, HEAD_1, "feat/pr-160") },
      reviewsByPr: { 160: [rev.review] },
      filesByPr: { 160: [{ filename: "app/localization.ts", status: "modified", mode: "100644" }] },
      runs: postRuns,
      dispatchHandler: async () => {
        for (let k = 0; k < candidateCount; k++) {
          postRuns.push({
            id: 95000 + k,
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

  // 6. POST 200 followed by GET 404 -> isolated, 0 retries, slot held.
  {
    const { store, enable } = setupBareLedger(t);
    await enable();
    const rev = makeApprovalReview({ pr: 160, head: HEAD_1, reviewId: 7601 });
    const github = makeMockGitHub({
      prs: { 160: makePr(160, HEAD_1, "feat/pr-160") },
      reviewsByPr: { 160: [rev.review] },
      filesByPr: { 160: [{ filename: "app/localization.ts", status: "modified", mode: "100644" }] },
      getRunHandler: async () => ({ ok: false, status: 404, run: null, error: "run-not-found-404" }),
    });
    const res = await runDispatchController({
      policy, policyDigest, trustedDefaultSha: BASE,
      controllerRunId: 52201, controllerRunAttempt: 1, controllerSourceSha: BASE,
      invocationId: "inv-get-404", commentEvent: rev.commentEvent,
      github, ledgerStore: store, now: () => "2026-12-10T11:01:00Z",
    });
    assert.equal(res.ok, false);
    assert.equal(res.code, "dispatched-run-unverified");
    assert.equal(res.postCount, 1);
    assert.equal(github.dispatchCalls, 1);
    assert.equal(store.readLedger().ledger.active_slot.status, "dispatch-uncertain");
  }

  // 7. Result persistence failure after POST -> consumption + reserved slot still intact; next invocation gets 0 POSTs.
  {
    const { store, enable } = setupBareLedger(t);
    await enable();
    const rev = makeApprovalReview({ pr: 160, head: HEAD_1, reviewId: 7602 });
    const github = makeMockGitHub({
      prs: { 160: makePr(160, HEAD_1, "feat/pr-160") },
      reviewsByPr: { 160: [rev.review] },
      filesByPr: { 160: [{ filename: "app/localization.ts", status: "modified", mode: "100644" }] },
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

  // 8. Controller rerun (run_attempt != 1) MUST NEVER POST even when ledger has NO consumption!
  {
    const { store, enable } = setupBareLedger(t);
    await enable();
    const rev = makeApprovalReview({ pr: 160, head: HEAD_1, reviewId: 7603 });
    const github = makeMockGitHub({
      prs: { 160: makePr(160, HEAD_1, "feat/pr-160") },
      reviewsByPr: { 160: [rev.review] },
      filesByPr: { 160: [{ filename: "app/localization.ts", status: "modified", mode: "100644" }] },
    });
    const res = await runDispatchController({
      policy, policyDigest, trustedDefaultSha: BASE,
      controllerRunId: 52203, controllerRunAttempt: 2, controllerSourceSha: BASE,
      invocationId: "inv-rerun", commentEvent: rev.commentEvent,
      github, ledgerStore: store, now: () => "2026-12-10T11:01:00Z",
    });
    assert.equal(res.ok, false);
    assert.equal(res.code, "controller-rerun-not-allowed");
    assert.equal(res.postCount, 0);
    assert.equal(github.dispatchCalls, 0);
    assert.equal(store.readLedger().ledger.active_slot, null);
  }
});

test("GitHub REST client enforces fixed API origin, API 2026-03-10 without return_run_details, redirect rejection, zero POST retries, and non-force CAS", async () => {
  const requests = [];
  const makeResponse = (status, body, headers = {}) => ({
    status,
    headers: { get: k => headers[k.toLowerCase()] ?? null },
    text: async () => (body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body)),
  });

  // 1. Verify exact POST payload/headers/API version and absence of return_run_details.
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
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "https://api.github.com/repos/5gmt/mind-forever-voyaging/actions/workflows/ci.yml/dispatches");
  assert.equal(requests[0].init.method, "POST");
  assert.equal(requests[0].init.redirect, "manual");
  assert.equal(requests[0].init.headers["X-GitHub-Api-Version"], "2026-03-10");
  const sentBody = JSON.parse(requests[0].init.body);
  assert.deepEqual(sentBody, {
    ref: "feat/story-copy",
    inputs: { head_sha: HEAD_1, base_sha: BASE, save_evidence: "false" },
  });
  assert.equal(Object.prototype.hasOwnProperty.call(sentBody, "return_run_details"), false);

  // 2. Rejects HTTP 302 redirect so token can never be forwarded to another host.
  const redirectClient = createGitHubDispatchClient({
    policy,
    token: "test-ephemeral-token",
    fetchImpl: async () => makeResponse(302, "", { location: "https://attacker.example/steal" }),
  });
  await assert.rejects(
    () => redirectClient.dispatchWorkflow({ ref: "feat/x", inputs: { head_sha: HEAD_1, base_sha: BASE, save_evidence: "false" } }),
    err => err.redirectRejected === true,
  );

  // 3. Zero automatic retries on HTTP 500 POST.
  let postAttempts = 0;
  const failingClient = createGitHubDispatchClient({
    policy,
    token: "test-ephemeral-token",
    fetchImpl: async () => {
      postAttempts += 1;
      return makeResponse(500, { message: "Internal Server Error" });
    },
  });
  await assert.rejects(
    () => failingClient.dispatchWorkflow({ ref: "feat/x", inputs: { head_sha: HEAD_1, base_sha: BASE, save_evidence: "false" } }),
    err => err.status === 500 && err.uncertain === true,
  );
  assert.equal(postAttempts, 1);

  // 4. Git Data API CAS sends parents:[S], force:false, NO base_tree, and distinguishes 422 conflict from 500 uncertain.
  for (const patchStatus of [422, 500]) {
    const casRequests = [];
    const casClient = createGitHubDispatchClient({
      policy,
      token: "test-ephemeral-token",
      fetchImpl: async (url, init) => {
        casRequests.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : null });
        if (url.endsWith("/git/blobs")) return makeResponse(201, { sha: "1".repeat(40) });
        if (url.endsWith("/git/trees")) return makeResponse(201, { sha: "2".repeat(40) });
        if (url.endsWith("/git/commits")) return makeResponse(201, { sha: "3".repeat(40) });
        if (url.endsWith("/git/refs/heads/ci-dispatch-state")) return makeResponse(patchStatus, { message: "Update is not a fast forward" });
        throw new Error(`Unexpected URL: ${url}`);
      },
    });
    const ledger = enableLedger(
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
    const casRes = await casClient.compareAndSwapLedger({
      expectedParentSha: BASE,
      nextLedger: ledger,
      message: "test cas",
    });
    const treeReq = casRequests.find(r => r.url.endsWith("/git/trees"));
    const commitReq = casRequests.find(r => r.url.endsWith("/git/commits"));
    const patchReq = casRequests.find(r => r.url.endsWith("/git/refs/heads/ci-dispatch-state"));
    assert.equal(Object.prototype.hasOwnProperty.call(treeReq.body, "base_tree"), false);
    assert.deepEqual(commitReq.body.parents, [BASE]);
    assert.equal(patchReq.body.force, false);
    assert.equal(casRes.ok, false);
    assert.equal(casRes.conflict, patchStatus === 422);
    assert.equal(casRes.uncertain, patchStatus === 500);
  }

  // 5. Rejects HTTP 204 (legacy empty response) without retrying.
  let count204 = 0;
  const client204 = createGitHubDispatchClient({
    policy,
    token: "test-ephemeral-token",
    fetchImpl: async () => {
      count204 += 1;
      return makeResponse(204);
    },
  });
  await assert.rejects(
    () => client204.dispatchWorkflow({ ref: "feat/x", inputs: { head_sha: HEAD_1, base_sha: BASE, save_evidence: "false" } }),
    err => err.status === 204,
  );
  assert.equal(count204, 1);

  // 6. Git Data API readLedger rejects non-data-only trees (multiple files or executable mode).
  const badTreeClient = createGitHubDispatchClient({
    policy,
    token: "test-ephemeral-token",
    fetchImpl: async url => {
      if (url.endsWith("/git/ref/heads/ci-dispatch-state")) return makeResponse(200, { object: { sha: "1".repeat(40) } });
      if (url.endsWith(`/git/commits/${"1".repeat(40)}`)) return makeResponse(200, { tree: { sha: "2".repeat(40) } });
      if (url.endsWith(`/git/trees/${"2".repeat(40)}`)) {
        return makeResponse(200, {
          truncated: false,
          tree: [{ path: policy.state_file, mode: "100755", type: "blob", sha: "3".repeat(40) }],
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
  });
  await assert.rejects(() => badTreeClient.readLedger(), /data-only single-file contract/);
});

test("controller enforces pre-POST head/base/close/expiry/edit rechecks, POST-200 identity mismatch isolation, and terminal release into previous_run_id re-dispatch", async t => {
  // 1. Pre-POST head movement, PR close, approval expiry, and review edit all abort with 0 POST and keep consumption permanent.
  for (const mutation of ["head-moved", "pr-closed", "expired", "review-edited"]) {
    const { store, enable } = setupBareLedger(t);
    await enable();
    const rev = makeApprovalReview({ pr: 160, head: HEAD_1, reviewId: 7701, expiresAt: "2026-12-10T11:05:00Z" });
    const prs = { 160: makePr(160, HEAD_1, "feat/pr-160") };
    const reviewsByPr = { 160: [rev.review] };
    let currentTime = "2026-12-10T11:01:00Z";
    const github = makeMockGitHub({
      prs,
      reviewsByPr,
      filesByPr: { 160: [{ filename: "app/localization.ts", status: "modified", mode: "100644" }] },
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
          if (mutation === "expired") currentTime = "2026-12-10T11:05:00Z";
          if (mutation === "review-edited") reviewsByPr[160][0].body += " edited";
        },
      },
    });
    assert.equal(res.ok, false, mutation);
    assert.equal(res.postCount, 0, mutation);
    assert.equal(github.dispatchCalls, 0, mutation);
    assert.equal(res.consumptionDecision, "consumed-permanent", mutation);
    assert.ok(store.readLedger().ledger.consumed_reviews["7701"], mutation);
  }

  // 2. POST 200 followed by GET returning mismatched run identity -> isolated, 0 retries, slot held.
  {
    const { store, enable } = setupBareLedger(t);
    await enable();
    const rev = makeApprovalReview({ pr: 160, head: HEAD_1, reviewId: 7702 });
    const github = makeMockGitHub({
      prs: { 160: makePr(160, HEAD_1, "feat/pr-160") },
      reviewsByPr: { 160: [rev.review] },
      filesByPr: { 160: [{ filename: "app/localization.ts", status: "modified", mode: "100644" }] },
      getRunHandler: async runId => ({
        ok: true,
        status: 200,
        run: {
          id: runId,
          repository: { id: policy.repository_id, full_name: policy.repository },
          path: policy.workflow_path,
          event: "workflow_dispatch",
          head_sha: HEAD_2, // Mismatched head!
          head_branch: "feat/pr-160",
          display_title: fullRunTitle(HEAD_1, BASE),
          status: "queued",
          conclusion: null,
          run_attempt: 1,
        },
        error: null,
      }),
    });
    const res = await runDispatchController({
      policy, policyDigest, trustedDefaultSha: BASE,
      controllerRunId: 53002, controllerRunAttempt: 1, controllerSourceSha: BASE,
      invocationId: "inv-id-mismatch", commentEvent: rev.commentEvent,
      github, ledgerStore: store, now: () => "2026-12-10T11:01:00Z",
    });
    assert.equal(res.ok, false);
    assert.equal(res.code, "dispatched-run-unverified");
    assert.equal(res.runVerification, "unverified-isolated");
    assert.equal(res.postCount, 1);
    assert.equal(store.readLedger().ledger.active_slot.status, "dispatch-uncertain");
  }

  // 3. Verified terminal failure releases slot while keeping old review consumed, allowing explicit previous_run_id re-approval.
  {
    const { store, enable } = setupBareLedger(t);
    await enable();
    const rev1 = makeApprovalReview({ pr: 160, head: HEAD_1, reviewId: 7710 });
    const reviewsByPr = { 160: [rev1.review] };
    const github = makeMockGitHub({
      prs: { 160: makePr(160, HEAD_1, "feat/pr-160") },
      reviewsByPr,
      filesByPr: { 160: [{ filename: "app/localization.ts", status: "modified", mode: "100644" }] },
    });
    const first = await runDispatchController({
      policy, policyDigest, trustedDefaultSha: BASE,
      controllerRunId: 53010, controllerRunAttempt: 1, controllerSourceSha: BASE,
      invocationId: "inv-first-run", commentEvent: rev1.commentEvent,
      github, ledgerStore: store, now: () => "2026-12-10T11:01:00Z",
    });
    assert.equal(first.ok, true);
    const failedRunId = first.runId;

    // Mark first run completed with failure.
    github.runs[0].status = "completed";
    github.runs[0].conclusion = "failure";

    // New explicit approval referencing exact previous_run_id.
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
  }
});
