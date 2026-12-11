import assert from "node:assert/strict";
import test from "node:test";
import { fullRunTitle } from "../../scripts/ci-readiness.mjs";
import { groups } from "../../scripts/ci-e2e.mjs";
import { loadPolicyFromFile, parseStrictIsoUtc } from "../../scripts/ci-dispatch/contract.mjs";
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
  verifyRunIdentityForSlot,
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
  const submittedAt = overrides.reviewSubmittedAt ?? "2026-12-10T09:50:00Z";
  return {
    policyDigest,
    now: overrides.now ?? "2026-12-10T10:00:00Z",
    invocationId: overrides.invocationId ?? "inv-1",
    controllerRunId: 50001,
    controllerRunAttempt: overrides.controllerRunAttempt ?? 1,
    controllerSourceSha: BASE,
    commentId: overrides.commentId ?? 90001,
    reviewId: overrides.reviewId ?? 7001001,
    reviewBodyDigest: overrides.reviewBodyDigest ?? "1".repeat(64),
    reviewSubmittedAtMs: parseStrictIsoUtc(submittedAt, "reviewSubmittedAt"),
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
    repository: Object.prototype.hasOwnProperty.call(overrides, "repository")
      ? overrides.repository
      : { id: policy.repository_id, full_name: policy.repository },
    path: overrides.path ?? policy.workflow_path,
    event: overrides.event ?? "workflow_dispatch",
    head_sha: overrides.head_sha ?? HEAD,
    head_branch: overrides.head_branch ?? "feat/story-copy",
    display_title: overrides.display_title ?? fullRunTitle(HEAD, BASE),
    status: overrides.status ?? "completed",
    conclusion: overrides.conclusion ?? "failure",
    run_attempt: overrides.run_attempt ?? 1,
    run_started_at: overrides.run_started_at ?? "2026-12-10T10:01:00Z",
    updated_at: overrides.updated_at === undefined ? "2026-12-10T10:25:00Z" : overrides.updated_at,
    html_url: `https://github.com/${policy.repository}/actions/runs/${overrides.id ?? 88001}`,
  };
}

function makePassingFullJobs(runAttempt = 1) {
  return ["changes", "verify", ...groups.map(g => `browser-e2e (${g})`), "ci-gate"]
    .map(name => ({ name, conclusion: "success", run_attempt: runAttempt }));
}

test("ledger validation enforces strict bidirectional closure across reserved, uncertain, known, and terminal serialized states", () => {
  const disabled = createDisabledLedger({
    policy,
    policyDigest,
    adoptedSourceSha: BASE,
    now: "2026-12-10T09:00:00Z",
  });
  const text = serializeLedger(disabled, policy);
  assert.deepEqual(parseLedgerJson(text, policy), disabled);
  assert.equal(consumeApprovalAndReserve(disabled, policy, makeConsumeArgs()).code, "controller-disabled");

  // Build legitimate states across all 4 lifecycle phases.
  const enabled = makeEnabledLedger();
  const reserved = consumeApprovalAndReserve(enabled, policy, makeConsumeArgs()).ledger;
  const known = recordDispatchConfirmed(reserved, policy, {
    invocationId: "inv-1",
    runId: 88001,
    runAttempt: 1,
    postStartedAt: "2026-12-10T10:00:01Z",
    postFinishedAt: "2026-12-10T10:00:02Z",
    now: "2026-12-10T10:00:03Z",
    identityVerified: true,
  });
  const uncertain = recordDispatchUncertain(reserved, policy, {
    invocationId: "inv-1",
    postStartedAt: "2026-12-10T10:00:01Z",
    postFinishedAt: "2026-12-10T10:00:10Z",
    now: "2026-12-10T10:00:11Z",
    reason: "timeout",
    candidateRunIds: [],
  });
  const terminal = reconcileActiveSlotTerminalState(known, policy, {
    fetchedRun: makeVerifiedRun({ id: 88001, status: "completed", conclusion: "failure" }),
    now: "2026-12-10T10:30:00Z",
  }).ledger;

  // All four legitimate serialized states round-trip cleanly.
  for (const state of [reserved, known, uncertain, terminal]) {
    assert.deepEqual(parseLedgerJson(serializeLedger(state, policy), policy), state);
  }

  // P1-B Counterexample 1: set active_slot=null while leaving reserved/uncertain/known records intact -> MUST REJECT!
  for (const activeState of [reserved, known, uncertain]) {
    const mutated = JSON.parse(serializeLedger(activeState, policy));
    mutated.active_slot = null;
    assert.throws(() => parseLedgerJson(JSON.stringify(mutated), policy), /active_slot is null while active\/unresolved/);
  }

  // P1-B Counterexample 2: delete consumed_reviews entry from terminal state while leaving history/invocation -> MUST REJECT!
  {
    const mutated = JSON.parse(serializeLedger(terminal, policy));
    delete mutated.consumed_reviews["7001001"];
    assert.throws(() => parseLedgerJson(JSON.stringify(mutated), policy), /missing consumed/);
  }

  // Single-field corruption mutations across serialized states must all throw:
  const mutations = [
    ["unknown activation status", () => { const m = structuredClone(disabled); m.activation.status = "paused"; return m; }],
    ["secret-like key", () => { const m = structuredClone(disabled); m.invocations.x = { token: "ghs_leak" }; return m; }],
    ["mismatched slot head", () => { const m = structuredClone(reserved); m.active_slot.head = OTHER_HEAD; return m; }],
    ["mismatched slot review_id", () => { const m = structuredClone(reserved); m.active_slot.review_id = 9999; return m; }],
    ["missing known_run_attempt on known slot", () => { const m = structuredClone(known); m.active_slot.known_run_attempt = null; return m; }],
    ["mismatched known_run_attempt on invocation vs slot", () => { const m = structuredClone(known); m.invocations["inv-1"].known_run_attempt = 2; return m; }],
    ["contradictory tuple vs invocation status", () => { const m = structuredClone(known); m.tuples[TKEY].status = "reserved-pre-dispatch"; return m; }],
    ["contradictory terminal conclusion vs status", () => { const m = structuredClone(terminal); m.tuples[TKEY].latest_run_conclusion = "success"; return m; }],
    ["mismatched post_inputs head_sha", () => { const m = structuredClone(reserved); m.invocations["inv-1"].post_inputs.inputs.head_sha = OTHER_HEAD; return m; }],
    ["generation exceeds ledger activation generation", () => { const m = structuredClone(reserved); m.invocations["inv-1"].activation_generation = 99; return m; }],
    ["mismatched consumed_reviews digest", () => { const m = structuredClone(reserved); m.consumed_reviews["7001001"].body_digest = "9".repeat(64); return m; }],
    ["terminal missing completed_at", () => { const m = structuredClone(terminal); m.tuples[TKEY].latest_run_completed_at = null; return m; }],
    ["disabled ledger with enabled_at=null and status=enabled", () => { const m = structuredClone(disabled); m.activation.status = "enabled"; return m; }],
  ];
  for (const [label, build] of mutations) {
    assert.throws(() => validateLedger(build(), policy), label);
  }

  // disableLedger increments generation and keeps active_slot & consumed_reviews intact.
  const stopped = disableLedger(reserved, policy, { now: "2026-12-10T10:05:00Z" });
  assert.equal(stopped.activation.status, "disabled");
  assert.equal(stopped.activation.generation, enabled.activation.generation + 1);
  assert.equal(stopped.active_slot.invocation_id, "inv-1");
  assert.ok(stopped.consumed_reviews["7001001"]);
});

test("pilot restriction, permanent consumption, latestRun previous_run_id re-approval after completion, and unresolved-state blocking", () => {
  const pilotLedger = makeEnabledLedger({ pr: 160, review_id: 7001001, head: HEAD, base: BASE, mode: policy.mode });
  assert.equal(consumeApprovalAndReserve(pilotLedger, policy, makeConsumeArgs({ reviewId: 7001002 })).code, "pilot-restriction-mismatch");
  assert.equal(
    consumeApprovalAndReserve(pilotLedger, policy, makeConsumeArgs({
      tuple: normalizeTuple({ repository: policy.repository, repositoryId: policy.repository_id, pr: 161, head: HEAD, base: BASE }),
    })).code,
    "pilot-restriction-mismatch",
  );
  assert.equal(consumeApprovalAndReserve(pilotLedger, policy, makeConsumeArgs()).ok, true);

  const enabled = makeEnabledLedger();
  assert.equal(consumeApprovalAndReserve(enabled, policy, makeConsumeArgs({ previousRunId: 88001 })).code, "unexpected-previous-run-id");
  assert.equal(assertControllerAttemptAllowed(2).ok, false);
  assert.equal(consumeApprovalAndReserve(enabled, policy, makeConsumeArgs({ controllerRunAttempt: 2 })).code, "controller-rerun-not-allowed");

  // Run 88001 starts 10:01Z, finishes failure 10:25Z.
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
    fetchedRun: makeVerifiedRun({ id: 88001, status: "completed", conclusion: "failure", run_started_at: "2026-12-10T10:01:00Z", updated_at: "2026-12-10T10:25:00Z" }),
    now: "2026-12-10T10:30:00Z",
  });
  assert.equal(step3.ok, true);
  assert.equal(step3.released, true);

  // Consumed review remains permanent even if body edited.
  assert.equal(
    consumeApprovalAndReserve(step3.ledger, policy, makeConsumeArgs({
      invocationId: "inv-2",
      reviewId: 7001001,
      reviewBodyDigest: "2".repeat(64),
      reviewSubmittedAt: "2026-12-10T10:26:00Z",
      previousRunId: 88001,
    })).code,
    "approval-already-consumed",
  );

  // Missing or mismatched previous_run_id rejected.
  assert.equal(
    consumeApprovalAndReserve(step3.ledger, policy, makeConsumeArgs({
      invocationId: "inv-2",
      reviewId: 7001002,
      reviewSubmittedAt: "2026-12-10T10:26:00Z",
    })).code,
    "previous-run-id-required",
  );
  assert.equal(
    consumeApprovalAndReserve(step3.ledger, policy, makeConsumeArgs({
      invocationId: "inv-2",
      reviewId: 7001002,
      reviewSubmittedAt: "2026-12-10T10:26:00Z",
      previousRunId: 99999,
    })).code,
    "previous-run-id-mismatch",
  );

  // P1-C: Pre-failure approval (submitted BEFORE or AT 10:25Z completion) MUST BE REJECTED!
  assert.equal(
    consumeApprovalAndReserve(step3.ledger, policy, makeConsumeArgs({
      invocationId: "inv-2",
      reviewId: 7001002,
      reviewSubmittedAt: "2026-12-10T10:25:00Z",
      previousRunId: 88001,
    })).code,
    "approval-predates-prior-run-completion",
  );

  // P1-C: Older lower-ID run (87000) rerun LATER (11:00Z -> 11:20Z) supersedes higher-ID 88001 (10:01Z -> 10:25Z)!
  const laterLowerIdVisible = {
    id: 87000,
    run_attempt: 2,
    conclusion: "failure",
    run_started_at: "2026-12-10T11:00:00Z",
    completed_at: "2026-12-10T11:20:00Z",
  };
  assert.equal(
    consumeApprovalAndReserve(step3.ledger, policy, makeConsumeArgs({
      invocationId: "inv-2",
      reviewId: 7001002,
      reviewSubmittedAt: "2026-12-10T11:25:00Z",
      previousRunId: 88001, // Stale higher ID!
      latestVisibleRun: laterLowerIdVisible,
    })).code,
    "previous-run-id-mismatch",
  );
  assert.equal(
    consumeApprovalAndReserve(step3.ledger, policy, makeConsumeArgs({
      invocationId: "inv-2",
      reviewId: 7001002,
      reviewSubmittedAt: "2026-12-10T11:25:00Z",
      previousRunId: 87000, // Exact latest by run_started_at!
      latestVisibleRun: laterLowerIdVisible,
    })).ok,
    true,
  );

  // Normal post-failure approval submitted after 10:25Z succeeds.
  const step4 = consumeApprovalAndReserve(step3.ledger, policy, makeConsumeArgs({
    invocationId: "inv-2",
    reviewId: 7001002,
    reviewSubmittedAt: "2026-12-10T10:26:00Z",
    previousRunId: 88001,
  }));
  assert.equal(step4.ok, true);

  // Uncertain dispatch keeps slot held; new approval cannot override unresolved state.
  const uncertain = recordDispatchUncertain(step4.ledger, policy, {
    invocationId: "inv-2",
    postStartedAt: "2026-12-10T10:31:00Z",
    postFinishedAt: "2026-12-10T10:31:15Z",
    now: "2026-12-10T10:32:00Z",
    reason: "post-timeout",
    candidateRunIds: [88002],
  });
  assert.equal(
    consumeApprovalAndReserve(uncertain, policy, makeConsumeArgs({
      invocationId: "inv-3",
      reviewId: 7001003,
      reviewSubmittedAt: "2026-12-10T10:35:00Z",
      previousRunId: 88001,
    })).code,
    "slot-busy-or-unresolved",
  );
});

test("run identity verification requires repository fields, initial attempt=1, and terminal timestamps before slot release", () => {
  const enabled = makeEnabledLedger();
  const reserved = consumeApprovalAndReserve(enabled, policy, makeConsumeArgs()).ledger;
  assert.equal(
    reconcileActiveSlotTerminalState(reserved, policy, {
      fetchedRun: makeVerifiedRun(),
      now: "2026-12-12T00:00:00Z",
    }).code,
    "unresolved-active-slot",
  );

  // P1-B: Initial confirmation MUST require run_attempt === 1 AND explicit repository.id + repository.full_name!
  const initialSlot = { known_run_id: 88001, known_run_attempt: 1, head: HEAD, base: BASE, head_ref: "feat/story-copy" };
  assert.equal(
    verifyRunIdentityForSlot(makeVerifiedRun({ run_attempt: 2 }), initialSlot, policy, { requireInitialAttemptOne: true }).code,
    "run-initial-attempt-mismatch",
  );
  assert.equal(
    verifyRunIdentityForSlot(makeVerifiedRun({ repository: undefined }), initialSlot, policy, { requireInitialAttemptOne: true }).code,
    "run-repo-id-mismatch",
  );
  assert.equal(
    verifyRunIdentityForSlot(makeVerifiedRun({ repository: { id: policy.repository_id } }), initialSlot, policy, { requireInitialAttemptOne: true }).code,
    "run-repo-name-mismatch",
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

  // 404, non-terminal, missing repository, missing/inconsistent terminal timestamps, or identity mismatch never release.
  assert.equal(
    reconcileActiveSlotTerminalState(dispatched, policy, {
      fetchedRun: null,
      fetchError: "run-not-found-404",
      now: "2026-12-12T00:00:00Z",
    }).code,
    "known-run-get-failed",
  );
  assert.equal(
    reconcileActiveSlotTerminalState(dispatched, policy, {
      fetchedRun: makeVerifiedRun({ status: "in_progress", conclusion: null }),
      now: "2026-12-10T10:20:00Z",
    }).code,
    "known-run-still-active",
  );
  for (const badField of [
    { id: 88002 },
    { repository: null },
    { repository: { id: policy.repository_id } },
    { path: ".github/workflows/ci-fast.yml" },
    { event: "pull_request" },
    { head_sha: OTHER_HEAD },
    { head_branch: "other-branch" },
    { display_title: fullRunTitle(HEAD, OTHER_HEAD) },
    { run_attempt: 2 },
    { updated_at: null },
    { updated_at: "2026-12-10T10:00:00Z" }, // updated_at < run_started_at (10:01Z)
  ]) {
    const res = reconcileActiveSlotTerminalState(dispatched, policy, {
      fetchedRun: makeVerifiedRun(badField),
      now: "2026-12-10T10:30:00Z",
    });
    assert.equal(res.ok, false, JSON.stringify(badField));
    assert.equal(res.released, false, JSON.stringify(badField));
  }
});

test("evaluateExistingRunsGate matches readiness ordering, blocks ambiguous same-head titles and broken successes, and never falls back to older success", () => {
  // Busy run on another PR/head blocks dispatch.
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
  const passingRun = makeVerifiedRun({ id: 88010, status: "completed", conclusion: "success", run_started_at: "2026-12-10T10:01:00Z", updated_at: "2026-12-10T10:25:00Z" });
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

  // P1-C: Completed success with incomplete/inconsistent jobs -> fail closed (NOT implicit retry permission!).
  assert.equal(
    evaluateExistingRunsGate({
      policy,
      tuple: TUPLE,
      prNumber: 160,
      visibleFullRuns: [passingRun],
      runsComplete: true,
      latestTupleRunJobs: makePassingFullJobs(1).slice(1), // Missing changes job!
      jobsComplete: true,
    }).code,
    "ambiguous-completed-success-run",
  );

  // P1-C: Later same-head run targeting a different base/title -> conservatively rejected!
  const laterWrongBase = makeVerifiedRun({
    id: 88015,
    status: "completed",
    conclusion: "failure",
    display_title: fullRunTitle(HEAD, OTHER_HEAD),
    run_started_at: "2026-12-10T11:30:00Z",
    updated_at: "2026-12-10T11:45:00Z",
  });
  assert.equal(
    evaluateExistingRunsGate({
      policy,
      tuple: TUPLE,
      prNumber: 160,
      visibleFullRuns: [passingRun, laterWrongBase],
      runsComplete: true,
      latestTupleRunJobs: makePassingFullJobs(1),
      jobsComplete: true,
    }).code,
    "ambiguous-same-head-run-title",
  );

  // P1-C: Older lower-ID run rerun LATER than a newer higher-ID success -> selects the rerun failure (no fallback to older success)!
  const lowerIdLaterRerun = makeVerifiedRun({
    id: 88005,
    run_attempt: 2,
    status: "completed",
    conclusion: "failure",
    run_started_at: "2026-12-10T12:00:00Z",
    updated_at: "2026-12-10T12:20:00Z",
  });
  const gate = evaluateExistingRunsGate({
    policy,
    tuple: TUPLE,
    prNumber: 160,
    visibleFullRuns: [passingRun, lowerIdLaterRerun],
    runsComplete: true,
    latestTupleRunJobs: makePassingFullJobs(1),
    jobsComplete: true,
  });
  assert.equal(gate.ok, true);
  assert.equal(gate.latestVisibleRun.id, 88005);
  assert.equal(gate.latestVisibleRun.completed_at, "2026-12-10T12:20:00Z");

  // P1-C residual: Malformed run listing entries (missing path/status/id/event/head_sha/run_attempt or wrong repo) must fail closed, never be silently filtered away!
  const malformedEntries = [
    null,
    "not-an-object",
    { ...makeVerifiedRun({ status: "in_progress", conclusion: null }), path: undefined },
    makeVerifiedRun({ status: "", conclusion: null }),
    makeVerifiedRun({ id: 0, status: "in_progress", conclusion: null }),
    makeVerifiedRun({ event: "", status: "in_progress", conclusion: null }),
    makeVerifiedRun({ head_sha: "not-a-sha", status: "in_progress", conclusion: null }),
    makeVerifiedRun({ run_attempt: 0, status: "in_progress", conclusion: null }),
  ];
  for (const badEntry of malformedEntries) {
    assert.equal(
      evaluateExistingRunsGate({
        policy,
        tuple: TUPLE,
        prNumber: 160,
        visibleFullRuns: [badEntry],
        runsComplete: true,
        latestTupleRunJobs: [],
        jobsComplete: true,
      }).code,
      "malformed-run-entry",
    );
  }
  assert.equal(
    evaluateExistingRunsGate({
      policy,
      tuple: TUPLE,
      prNumber: 160,
      visibleFullRuns: [makeVerifiedRun({ repository: { id: 999999, full_name: "other/repo" } })],
      runsComplete: true,
      latestTupleRunJobs: [],
      jobsComplete: true,
    }).code,
    "run-repository-mismatch",
  );
});

test("classifyReinvocationSafety distinguishes pre-consumption cancellation from post-consumption uncertainty", () => {
  const enabled = makeEnabledLedger();
  const preCancel = classifyReinvocationSafety(enabled, policy, { reviewId: 7001001, tupleKey: TKEY });
  assert.equal(preCancel.safeToReRequest, true);
  assert.equal(preCancel.classification, "unconsumed-confirmed");

  const postConsume = consumeApprovalAndReserve(enabled, policy, makeConsumeArgs()).ledger;
  assert.equal(classifyReinvocationSafety(postConsume, policy, { reviewId: 7001001, tupleKey: TKEY }).safeToReRequest, false);
  assert.equal(classifyReinvocationSafety(postConsume, policy, { reviewId: 7001002, tupleKey: TKEY }).safeToReRequest, false);
  assert.equal(classifyReinvocationSafety(null, policy, { reviewId: 7001001, tupleKey: TKEY }).classification, "unknown-ledger-blocked");
});
