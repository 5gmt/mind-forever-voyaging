import assert from "node:assert/strict";
import test from "node:test";
import { fullRunTitle } from "../../scripts/ci-readiness.mjs";
import { groups } from "../../scripts/ci-e2e.mjs";
import { loadPolicyFromFile } from "../../scripts/ci-dispatch/contract.mjs";
import {
  assertControllerAttemptAllowed,
  classifyReinvocationSafety,
  consumeApprovalAndReserve,
  createDisabledLedger,
  disableLedger,
  enableLedger,
  evaluateExistingRunsGate,
  normalizeTuple,
  parseLedgerJson,
  reconcileActiveSlotTerminalState,
  recordDispatchConfirmed,
  recordDispatchUncertain,
  serializeLedger,
  tupleKey,
  validateLedger,
} from "../../scripts/ci-dispatch/state.mjs";

const { policy, policyDigest } = loadPolicyFromFile();
const HEAD = "a".repeat(40);
const BASE = "b".repeat(40);
const OTHER_HEAD = "c".repeat(40);
const TUPLE = normalizeTuple({
  repository: policy.repository,
  repositoryId: policy.repository_id,
  pr: 160,
  head: HEAD,
  base: BASE,
  mode: policy.mode,
});
const TKEY = tupleKey(TUPLE);

function makeEnabledLedger(pilotRestriction = null) {
  const disabled = createDisabledLedger({
    policy,
    policyDigest,
    adoptedSourceSha: BASE,
    now: "2026-12-10T09:00:00Z",
  });
  return enableLedger(disabled, policy, {
    policyDigest,
    adoptedSourceSha: BASE,
    now: "2026-12-10T09:30:00Z",
    pilotRestriction,
  });
}

function makeConsumeArgs(overrides = {}) {
  return {
    policyDigest,
    now: "2026-12-10T10:00:00Z",
    invocationId: overrides.invocationId ?? "inv-1",
    controllerRunId: 50001,
    controllerRunAttempt: overrides.controllerRunAttempt ?? 1,
    controllerSourceSha: BASE,
    commentId: 90001,
    reviewId: overrides.reviewId ?? 7001001,
    reviewBodyDigest: overrides.reviewBodyDigest ?? "1".repeat(64),
    approval: {
      ...(overrides.previousRunId !== undefined ? { previous_run_id: overrides.previousRunId } : {}),
    },
    tuple: overrides.tuple ?? TUPLE,
    headRef: overrides.headRef ?? "feat/story-copy",
    postInputs: {
      ref: overrides.headRef ?? "feat/story-copy",
      inputs: { head_sha: (overrides.tuple ?? TUPLE).head, base_sha: BASE, save_evidence: "false" },
    },
    latestVisibleRun: overrides.latestVisibleRun ?? null,
  };
}

function makeVerifiedRun(overrides = {}) {
  return {
    id: overrides.id ?? 88001,
    repository: overrides.repository ?? { id: policy.repository_id, full_name: policy.repository },
    path: overrides.path ?? policy.workflow_path,
    event: overrides.event ?? "workflow_dispatch",
    head_sha: overrides.head_sha ?? HEAD,
    head_branch: overrides.head_branch ?? "feat/story-copy",
    display_title: overrides.display_title ?? fullRunTitle(HEAD, BASE),
    status: overrides.status ?? "completed",
    conclusion: overrides.conclusion ?? "failure",
    run_attempt: overrides.run_attempt ?? 1,
    run_started_at: overrides.run_started_at ?? "2026-12-10T10:01:00Z",
    html_url: `https://github.com/${policy.repository}/actions/runs/${overrides.id ?? 88001}`,
  };
}

function makePassingFullJobs(runAttempt = 1) {
  return ["changes", "verify", ...groups.map(g => `browser-e2e (${g})`), "ci-gate"]
    .map(name => ({ name, conclusion: "success", run_attempt: runAttempt }));
}

test("ledger validation enforces schema, rejects secrets/corruption, and disableLedger preserves reservations and history", () => {
  const disabled = createDisabledLedger({
    policy,
    policyDigest,
    adoptedSourceSha: BASE,
    now: "2026-12-10T09:00:00Z",
  });
  const text = serializeLedger(disabled, policy);
  assert.deepEqual(parseLedgerJson(text, policy), disabled);

  // Disabled ledger refuses consumption.
  assert.equal(consumeApprovalAndReserve(disabled, policy, makeConsumeArgs()).code, "controller-disabled");

  // Unknown activation status, secret fields, and dangling slot references fail closed.
  const badStatus = structuredClone(disabled);
  badStatus.activation.status = "paused";
  assert.throws(() => validateLedger(badStatus, policy), /Unknown ledger activation status/);

  const withSecret = structuredClone(disabled);
  withSecret.invocations.x = { token: "ghs_leak" };
  assert.throws(() => validateLedger(withSecret, policy), /Forbidden secret-like field/);

  const danglingSlot = structuredClone(disabled);
  danglingSlot.active_slot = {
    invocation_id: "missing",
    tuple_key: TKEY,
    review_id: 1,
    pr: 160,
    head: HEAD,
    base: BASE,
    head_ref: "feat/x",
    mode: policy.mode,
    status: "reserved-pre-dispatch",
    known_run_id: null,
  };
  assert.throws(() => validateLedger(danglingSlot, policy), /missing invocation/);

  // disableLedger increments generation and keeps active_slot & consumed_reviews intact.
  const enabled = makeEnabledLedger();
  const reserved = consumeApprovalAndReserve(enabled, policy, makeConsumeArgs()).ledger;
  const stopped = disableLedger(reserved, policy, { now: "2026-12-10T10:05:00Z" });
  assert.equal(stopped.activation.status, "disabled");
  assert.equal(stopped.activation.generation, enabled.activation.generation + 1);
  assert.equal(stopped.active_slot.invocation_id, "inv-1");
  assert.ok(stopped.consumed_reviews["7001001"]);
});

test("pilot restriction, permanent consumption, previous_run_id re-approval, and unresolved-state blocking", () => {
  const pilotLedger = makeEnabledLedger({ pr: 160, review_id: 7001001, head: HEAD, base: BASE, mode: policy.mode });
  assert.equal(
    consumeApprovalAndReserve(pilotLedger, policy, makeConsumeArgs({ reviewId: 7001002 })).code,
    "pilot-restriction-mismatch",
  );
  assert.equal(
    consumeApprovalAndReserve(pilotLedger, policy, makeConsumeArgs({
      tuple: normalizeTuple({ repository: policy.repository, repositoryId: policy.repository_id, pr: 161, head: HEAD, base: BASE }),
    })).code,
    "pilot-restriction-mismatch",
  );
  assert.equal(consumeApprovalAndReserve(pilotLedger, policy, makeConsumeArgs()).ok, true);

  // Unexpected previous_run_id when no prior failure exists.
  const enabled = makeEnabledLedger();
  assert.equal(consumeApprovalAndReserve(enabled, policy, makeConsumeArgs({ previousRunId: 88001 })).code, "unexpected-previous-run-id");

  // Controller attempt != 1 is always forbidden from dispatching.
  assert.equal(assertControllerAttemptAllowed(2).ok, false);
  assert.equal(consumeApprovalAndReserve(enabled, policy, makeConsumeArgs({ controllerRunAttempt: 2 })).code, "controller-rerun-not-allowed");

  // Complete a full cycle ending in failure, then verify re-approval contract.
  const step1 = consumeApprovalAndReserve(enabled, policy, makeConsumeArgs());
  assert.equal(step1.ok, true);
  const step2 = recordDispatchConfirmed(step1.ledger, policy, {
    invocationId: "inv-1",
    runId: 88001,
    runAttempt: 1,
    postStartedAt: "2026-12-10T10:00:01Z",
    postFinishedAt: "2026-12-10T10:00:02Z",
    now: "2026-12-10T10:00:03Z",
    identityVerified: true,
  });
  const step3 = reconcileActiveSlotTerminalState(step2, policy, {
    fetchedRun: makeVerifiedRun({ id: 88001, status: "completed", conclusion: "failure" }),
    now: "2026-12-10T10:30:00Z",
  });
  assert.equal(step3.ok, true);
  assert.equal(step3.released, true);
  assert.equal(step3.ledger.active_slot, null);
  // Original review remains permanently consumed even after failure and slot release!
  assert.equal(
    consumeApprovalAndReserve(step3.ledger, policy, makeConsumeArgs({
      invocationId: "inv-2",
      reviewId: 7001001,
      reviewBodyDigest: "2".repeat(64), // Even if review body was edited!
      previousRunId: 88001,
    })).code,
    "approval-already-consumed",
  );
  // New review without previous_run_id or with wrong previous_run_id is rejected.
  assert.equal(
    consumeApprovalAndReserve(step3.ledger, policy, makeConsumeArgs({ invocationId: "inv-2", reviewId: 7001002 })).code,
    "previous-run-id-required",
  );
  assert.equal(
    consumeApprovalAndReserve(step3.ledger, policy, makeConsumeArgs({ invocationId: "inv-2", reviewId: 7001002, previousRunId: 99999 })).code,
    "previous-run-id-mismatch",
  );
  // New review with exact previous_run_id=88001 succeeds!
  const step4 = consumeApprovalAndReserve(step3.ledger, policy, makeConsumeArgs({
    invocationId: "inv-2",
    reviewId: 7001002,
    previousRunId: 88001,
  }));
  assert.equal(step4.ok, true);

  // Uncertain dispatch keeps slot held and cannot be cleared by a new approval.
  const uncertain = recordDispatchUncertain(step4.ledger, policy, {
    invocationId: "inv-2",
    postStartedAt: "2026-12-10T10:31:00Z",
    postFinishedAt: "2026-12-10T10:31:15Z",
    now: "2026-12-10T10:32:00Z",
    reason: "post-timeout",
    candidateRunIds: [88002],
  });
  assert.equal(
    consumeApprovalAndReserve(uncertain, policy, makeConsumeArgs({ invocationId: "inv-3", reviewId: 7001003, previousRunId: 88001 })).code,
    "slot-busy-or-unresolved",
  );
});

test("terminal slot release requires verified run identity; 404, mismatch, non-terminal, and elapsed time never release", () => {
  const enabled = makeEnabledLedger();
  const reserved = consumeApprovalAndReserve(enabled, policy, makeConsumeArgs()).ledger;
  // Unsent reserved-pre-dispatch cannot be auto-released even hours later.
  assert.equal(
    reconcileActiveSlotTerminalState(reserved, policy, {
      fetchedRun: makeVerifiedRun(),
      now: "2026-12-12T00:00:00Z",
    }).code,
    "unresolved-active-slot",
  );

  const dispatched = recordDispatchConfirmed(reserved, policy, {
    invocationId: "inv-1",
    runId: 88001,
    runAttempt: 1,
    postStartedAt: "2026-12-10T10:00:01Z",
    postFinishedAt: "2026-12-10T10:00:02Z",
    now: "2026-12-10T10:00:03Z",
    identityVerified: true,
  });

  // 404 / fetch error never releases.
  assert.equal(
    reconcileActiveSlotTerminalState(dispatched, policy, {
      fetchedRun: null,
      fetchError: "run-not-found-404",
      now: "2026-12-12T00:00:00Z",
    }).code,
    "known-run-get-failed",
  );
  // In-progress run never releases.
  assert.equal(
    reconcileActiveSlotTerminalState(dispatched, policy, {
      fetchedRun: makeVerifiedRun({ status: "in_progress", conclusion: null }),
      now: "2026-12-10T10:20:00Z",
    }).code,
    "known-run-still-active",
  );
  // Any run identity mismatch refuses release.
  for (const badField of [
    { id: 88002 },
    { path: ".github/workflows/ci-fast.yml" },
    { event: "pull_request" },
    { head_sha: OTHER_HEAD },
    { head_branch: "other-branch" },
    { display_title: fullRunTitle(HEAD, OTHER_HEAD) },
    { run_attempt: 2 },
  ]) {
    const res = reconcileActiveSlotTerminalState(dispatched, policy, {
      fetchedRun: makeVerifiedRun(badField),
      now: "2026-12-10T10:30:00Z",
    });
    assert.equal(res.ok, false, JSON.stringify(badField));
    assert.equal(res.released, false, JSON.stringify(badField));
  }
});

test("evaluateExistingRunsGate blocks repo-wide busy runs, reuses ci-readiness acceptance, and refuses fallback to older success", () => {
  // Busy run on another PR or old head blocks dispatch.
  assert.equal(
    evaluateExistingRunsGate({
      policy,
      tuple: TUPLE,
      prNumber: 160,
      visibleFullRuns: [makeVerifiedRun({ id: 90001, head_sha: OTHER_HEAD, status: "in_progress", conclusion: null })],
      runsComplete: true,
      latestTupleRunJobs: [],
      jobsComplete: true,
    }).code,
    "busy-existing-full-run",
  );

  // Incomplete runs list fails closed.
  assert.equal(
    evaluateExistingRunsGate({
      policy,
      tuple: TUPLE,
      prNumber: 160,
      visibleFullRuns: [],
      runsComplete: false,
      latestTupleRunJobs: [],
      jobsComplete: true,
    }).code,
    "incomplete-runs-list",
  );

  // Latest run already passes scripts/ci-readiness.mjs -> redundant dispatch rejected.
  const passingRun = makeVerifiedRun({ id: 88010, status: "completed", conclusion: "success" });
  assert.equal(
    evaluateExistingRunsGate({
      policy,
      tuple: TUPLE,
      prNumber: 160,
      visibleFullRuns: [passingRun],
      runsComplete: true,
      latestTupleRunJobs: makePassingFullJobs(1),
      jobsComplete: true,
    }).code,
    "already-accepted-full-run",
  );

  // Older success + newer failure -> NEVER falls back to older success; exposes latest failed run ID!
  const laterFailedRun = makeVerifiedRun({
    id: 88011,
    status: "completed",
    conclusion: "failure",
    run_started_at: "2026-12-10T11:00:00Z",
  });
  const gate = evaluateExistingRunsGate({
    policy,
    tuple: TUPLE,
    prNumber: 160,
    visibleFullRuns: [passingRun, laterFailedRun],
    runsComplete: true,
    latestTupleRunJobs: makePassingFullJobs(1),
    jobsComplete: true,
  });
  assert.equal(gate.ok, true);
  assert.equal(gate.latestVisibleRun.id, 88011);
  assert.equal(gate.latestVisibleRun.conclusion, "failure");
});

test("classifyReinvocationSafety distinguishes pre-consumption cancellation from post-consumption uncertainty", () => {
  const enabled = makeEnabledLedger();
  // Controller cancelled by single-pending replacement BEFORE CAS commit: ledger proves unconsumed.
  const preCancel = classifyReinvocationSafety(enabled, policy, { reviewId: 7001001, tupleKey: TKEY });
  assert.equal(preCancel.safeToReRequest, true);
  assert.equal(preCancel.classification, "unconsumed-confirmed");

  // Controller interrupted AFTER CAS consumption: re-request MUST be blocked!
  const postConsume = consumeApprovalAndReserve(enabled, policy, makeConsumeArgs()).ledger;
  assert.equal(classifyReinvocationSafety(postConsume, policy, { reviewId: 7001001, tupleKey: TKEY }).safeToReRequest, false);
  assert.equal(classifyReinvocationSafety(postConsume, policy, { reviewId: 7001002, tupleKey: TKEY }).safeToReRequest, false);

  // Unreadable/corrupt ledger: fail closed (never assume unconsumed).
  assert.equal(classifyReinvocationSafety(null, policy, { reviewId: 7001001, tupleKey: TKEY }).classification, "unknown-ledger-blocked");
});
