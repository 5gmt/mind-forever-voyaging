import { evaluateRun, fullRunTitle, latestRun } from "../ci-readiness.mjs";
import { isSha } from "../ci-reviewed-ref.mjs";
import {
  EXPECTED_MODE,
  isNonEmptyAsciiString,
  isPositiveSafeInteger,
  isSha256,
  parseStrictIsoUtc,
  parseStrictJsonObject,
} from "./contract.mjs";

export const LEDGER_SCHEMA = "ci-dispatch-ledger-v1";
const MAX_LEDGER_JSON_BYTES = 1024 * 1024;
const SECRET_KEY_RE = /(?:token|secret|password|authorization|cookie|bearer|private_key|api_key)/i;

const ACTIVATION_STATUSES = new Set(["disabled", "enabled"]);
const ACTIVE_SLOT_STATUSES = new Set([
  "reserved-pre-dispatch",
  "dispatched-known-run",
  "dispatch-uncertain",
]);
const TUPLE_STATUSES = new Set([
  "reserved-pre-dispatch",
  "dispatched-known-run",
  "dispatch-uncertain",
  "terminal-success",
  "terminal-failure",
  "terminal-cancelled",
  "terminal-other",
]);
const TERMINAL_RUN_CONCLUSIONS = new Set([
  "success",
  "failure",
  "cancelled",
  "timed_out",
  "action_required",
  "startup_failure",
  "stale",
  "neutral",
  "skipped",
]);

export function normalizeTuple({ repository, repositoryId, pr, head, base, mode = EXPECTED_MODE }) {
  if (typeof repository !== "string" || repository.length === 0) throw new Error("Invalid tuple repository");
  if (!isPositiveSafeInteger(repositoryId)) throw new Error("Invalid tuple repositoryId");
  if (!isPositiveSafeInteger(pr)) throw new Error("Invalid tuple pr");
  if (!isSha(head) || !isSha(base)) throw new Error("Invalid tuple head/base SHA");
  if (mode !== EXPECTED_MODE) throw new Error(`Unsupported tuple mode: ${String(mode)}`);
  return {
    repository,
    repository_id: repositoryId,
    pr,
    head,
    base,
    mode,
  };
}

export function tupleKey(tuple) {
  return `${tuple.repository}#${tuple.pr}@${tuple.head}/${tuple.base}:${tuple.mode}`;
}

function assertNoSecretKeys(value, path = "$") {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) assertNoSecretKeys(value[i], `${path}[${i}]`);
    return;
  }
  for (const [k, v] of Object.entries(value)) {
    if (SECRET_KEY_RE.test(k)) {
      throw new Error(`Forbidden secret-like field in ledger at ${path}.${k}`);
    }
    assertNoSecretKeys(v, `${path}.${k}`);
  }
}

function validatePilotRestriction(pilot) {
  if (pilot === null) return;
  if (!pilot || typeof pilot !== "object" || Array.isArray(pilot)) {
    throw new Error("activation.pilot_restriction must be null or an object");
  }
  const allowed = new Set(["pr", "review_id", "head", "base", "mode"]);
  for (const key of Object.keys(pilot)) {
    if (!allowed.has(key)) throw new Error(`Unexpected key ${key} in pilot_restriction`);
  }
  if (!isPositiveSafeInteger(pilot.pr)) throw new Error("pilot_restriction.pr must be a positive integer");
  if (pilot.review_id !== undefined && !isPositiveSafeInteger(pilot.review_id)) {
    throw new Error("pilot_restriction.review_id must be a positive integer when present");
  }
  if (pilot.head !== undefined && !isSha(pilot.head)) {
    throw new Error("pilot_restriction.head must be a 40-character lowercase SHA when present");
  }
  if (pilot.base !== undefined && !isSha(pilot.base)) {
    throw new Error("pilot_restriction.base must be a 40-character lowercase SHA when present");
  }
  if (pilot.mode !== undefined && pilot.mode !== EXPECTED_MODE) {
    throw new Error(`pilot_restriction.mode must be ${EXPECTED_MODE} when present`);
  }
}

export function validateLedger(ledger, policy) {
  if (!ledger || typeof ledger !== "object" || Array.isArray(ledger)) {
    throw new Error("Ledger must be a JSON object");
  }
  assertNoSecretKeys(ledger);

  const requiredTop = [
    "schema",
    "repository",
    "repository_id",
    "activation",
    "active_slot",
    "consumed_reviews",
    "tuples",
    "invocations",
  ];
  const allowedTop = new Set(requiredTop);
  for (const key of Object.keys(ledger)) {
    if (!allowedTop.has(key)) throw new Error(`Unexpected ledger top-level key: ${key}`);
  }
  for (const key of requiredTop) {
    if (!Object.prototype.hasOwnProperty.call(ledger, key)) {
      throw new Error(`Missing ledger top-level key: ${key}`);
    }
  }

  if (ledger.schema !== LEDGER_SCHEMA) throw new Error(`Unsupported ledger schema: ${String(ledger.schema)}`);
  if (ledger.repository !== policy.repository || ledger.repository_id !== policy.repository_id) {
    throw new Error("Ledger repository identity does not match policy");
  }

  const act = ledger.activation;
  if (!act || typeof act !== "object" || Array.isArray(act)) throw new Error("Invalid ledger.activation");
  if (!ACTIVATION_STATUSES.has(act.status)) throw new Error(`Unknown ledger activation status: ${String(act.status)}`);
  if (!Number.isSafeInteger(act.generation) || act.generation < 0) {
    throw new Error("ledger.activation.generation must be a non-negative integer");
  }
  if (!isSha256(act.policy_digest)) throw new Error("Invalid ledger.activation.policy_digest");
  if (!isSha(act.adopted_source_sha)) throw new Error("Invalid ledger.activation.adopted_source_sha");
  if (act.enabled_at !== null) parseStrictIsoUtc(act.enabled_at, "activation.enabled_at");
  if (act.disabled_at !== null) parseStrictIsoUtc(act.disabled_at, "activation.disabled_at");
  if (act.status === "enabled" && act.enabled_at === null) {
    throw new Error("Enabled ledger must record activation.enabled_at");
  }
  validatePilotRestriction(act.pilot_restriction ?? null);

  for (const mapName of ["consumed_reviews", "tuples", "invocations"]) {
    const val = ledger[mapName];
    if (!val || typeof val !== "object" || Array.isArray(val)) {
      throw new Error(`ledger.${mapName} must be an object map`);
    }
  }

  for (const [revKey, entry] of Object.entries(ledger.consumed_reviews)) {
    if (!/^[1-9][0-9]{0,18}$/.test(revKey)) throw new Error(`Invalid consumed_reviews key: ${revKey}`);
    if (!entry || typeof entry !== "object") throw new Error(`Invalid consumed_reviews entry for ${revKey}`);
    if (String(entry.review_id) !== revKey) throw new Error(`consumed_reviews key mismatch for ${revKey}`);
    if (!isSha256(entry.body_digest)) throw new Error(`Invalid body_digest in consumed_reviews[${revKey}]`);
    if (typeof entry.tuple_key !== "string" || !ledger.tuples[entry.tuple_key]) {
      throw new Error(`consumed_reviews[${revKey}] references missing tuple`);
    }
    if (typeof entry.invocation_id !== "string" || !ledger.invocations[entry.invocation_id]) {
      throw new Error(`consumed_reviews[${revKey}] references missing invocation`);
    }
  }

  for (const [key, entry] of Object.entries(ledger.tuples)) {
    if (!entry || typeof entry !== "object" || !TUPLE_STATUSES.has(entry.status)) {
      throw new Error(`Invalid tuple status for ${key}`);
    }
    if (!entry.tuple || tupleKey(entry.tuple) !== key) {
      throw new Error(`Tuple key mismatch for ${key}`);
    }
  }

  for (const [invId, inv] of Object.entries(ledger.invocations)) {
    if (!inv || typeof inv !== "object" || inv.invocation_id !== invId) {
      throw new Error(`Invalid invocation entry ${invId}`);
    }
    if (!isPositiveSafeInteger(inv.controller_run_id) || !isPositiveSafeInteger(inv.controller_run_attempt)) {
      throw new Error(`Invalid controller run metadata in invocation ${invId}`);
    }
    if (!isSha(inv.controller_source_sha)) {
      throw new Error(`Invalid controller_source_sha in invocation ${invId}`);
    }
  }

  if (ledger.active_slot !== null) {
    const slot = ledger.active_slot;
    if (!slot || typeof slot !== "object" || Array.isArray(slot)) {
      throw new Error("Invalid ledger.active_slot");
    }
    if (!ACTIVE_SLOT_STATUSES.has(slot.status)) {
      throw new Error(`Unknown active_slot.status: ${String(slot.status)}`);
    }
    if (!ledger.invocations[slot.invocation_id]) {
      throw new Error("active_slot references missing invocation");
    }
    if (!ledger.tuples[slot.tuple_key]) {
      throw new Error("active_slot references missing tuple");
    }
    if (!ledger.consumed_reviews[String(slot.review_id)]) {
      throw new Error("active_slot references unconsumed review");
    }
    if (!isSha(slot.head) || !isSha(slot.base) || !isNonEmptyAsciiString(slot.head_ref, 256)) {
      throw new Error("active_slot has invalid head/base/head_ref");
    }
    if (slot.status === "dispatched-known-run" && !isPositiveSafeInteger(slot.known_run_id)) {
      throw new Error("dispatched-known-run active_slot must record known_run_id");
    }
  }

  return ledger;
}

export function parseLedgerJson(rawText, policy) {
  const parsed = parseStrictJsonObject(rawText, { maxBytes: MAX_LEDGER_JSON_BYTES });
  return validateLedger(parsed, policy);
}

export function serializeLedger(ledger, policy) {
  validateLedger(ledger, policy);
  return `${JSON.stringify(ledger, null, 2)}\n`;
}

export function createDisabledLedger({ policy, policyDigest, adoptedSourceSha, now }) {
  if (!isSha256(policyDigest)) throw new Error("Invalid policyDigest");
  if (!isSha(adoptedSourceSha)) throw new Error("Invalid adoptedSourceSha");
  parseStrictIsoUtc(now, "now");
  const ledger = {
    schema: LEDGER_SCHEMA,
    repository: policy.repository,
    repository_id: policy.repository_id,
    activation: {
      status: "disabled",
      generation: 0,
      policy_digest: policyDigest,
      adopted_source_sha: adoptedSourceSha,
      enabled_at: null,
      disabled_at: now,
      pilot_restriction: null,
    },
    active_slot: null,
    consumed_reviews: {},
    tuples: {},
    invocations: {},
  };
  return validateLedger(ledger, policy);
}

export function enableLedger(ledger, policy, { policyDigest, adoptedSourceSha, now, pilotRestriction = null }) {
  validateLedger(ledger, policy);
  if (!isSha256(policyDigest)) throw new Error("Invalid policyDigest");
  if (!isSha(adoptedSourceSha)) throw new Error("Invalid adoptedSourceSha");
  parseStrictIsoUtc(now, "now");
  validatePilotRestriction(pilotRestriction);
  const next = structuredClone(ledger);
  next.activation = {
    status: "enabled",
    generation: next.activation.generation + 1,
    policy_digest: policyDigest,
    adopted_source_sha: adoptedSourceSha,
    enabled_at: now,
    disabled_at: null,
    pilot_restriction: pilotRestriction ? structuredClone(pilotRestriction) : null,
  };
  return validateLedger(next, policy);
}

export function disableLedger(ledger, policy, { now }) {
  validateLedger(ledger, policy);
  parseStrictIsoUtc(now, "now");
  const next = structuredClone(ledger);
  // Preserve active_slot, consumed_reviews, tuples, and invocations intact.
  next.activation = {
    ...next.activation,
    status: "disabled",
    generation: next.activation.generation + 1,
    disabled_at: now,
  };
  return validateLedger(next, policy);
}

export function assertControllerAttemptAllowed(controllerRunAttempt) {
  if (controllerRunAttempt !== 1) {
    return {
      ok: false,
      code: "controller-rerun-not-allowed",
      reason: `Controller run_attempt=${String(controllerRunAttempt)} is forbidden from dispatching (only attempt 1 may dispatch)`,
    };
  }
  return { ok: true };
}

/**
 * Verifies full workflow run identity against a reserved slot before trusting
 * the run as dispatched confirmation or using its terminal status to release
 * the repo-wide automatic Full slot.
 */
export function verifyRunIdentityForSlot(run, slot, policy) {
  if (!run || typeof run !== "object") {
    return { ok: false, code: "run-missing", reason: "Run object missing" };
  }
  if (!isPositiveSafeInteger(run.id) || run.id !== slot.known_run_id) {
    return { ok: false, code: "run-id-mismatch", reason: `Run ID ${String(run.id)} does not match slot known_run_id ${String(slot.known_run_id)}` };
  }
  if (run.repository?.id !== undefined && run.repository.id !== policy.repository_id) {
    return { ok: false, code: "run-repo-id-mismatch", reason: "Run repository.id does not match policy" };
  }
  if (run.repository?.full_name !== undefined && run.repository.full_name !== policy.repository) {
    return { ok: false, code: "run-repo-name-mismatch", reason: "Run repository.full_name does not match policy" };
  }
  if (run.path !== policy.workflow_path) {
    return { ok: false, code: "run-workflow-mismatch", reason: `Run workflow path ${String(run.path)} does not match ${policy.workflow_path}` };
  }
  if (run.event !== "workflow_dispatch") {
    return { ok: false, code: "run-event-mismatch", reason: `Run event ${String(run.event)} is not workflow_dispatch` };
  }
  if (run.head_sha !== slot.head) {
    return { ok: false, code: "run-head-mismatch", reason: "Run head_sha does not match reserved head" };
  }
  if (run.head_branch !== slot.head_ref) {
    return { ok: false, code: "run-branch-mismatch", reason: `Run head_branch ${String(run.head_branch)} does not match ${slot.head_ref}` };
  }
  const expectedTitle = fullRunTitle(slot.head, slot.base);
  if (run.display_title !== expectedTitle) {
    return { ok: false, code: "run-title-mismatch", reason: `Run display_title does not match ${expectedTitle}` };
  }
  if (!isPositiveSafeInteger(run.run_attempt)) {
    return { ok: false, code: "run-attempt-invalid", reason: "Run run_attempt is missing or invalid" };
  }
  if (slot.known_run_attempt !== null && slot.known_run_attempt !== undefined && run.run_attempt !== slot.known_run_attempt) {
    return { ok: false, code: "run-attempt-mismatch", reason: `Run attempt ${run.run_attempt} does not match expected ${slot.known_run_attempt}` };
  }
  return { ok: true };
}

/**
 * Releases active_slot ONLY when GET confirms the exact verified run reached a
 * terminal completed state. 404, incomplete fetch, non-terminal state, identity
 * mismatch, or elapsed time NEVER release the slot. Consumption history is kept.
 */
export function reconcileActiveSlotTerminalState(ledger, policy, { fetchedRun, fetchError, now }) {
  validateLedger(ledger, policy);
  parseStrictIsoUtc(now, "now");

  if (ledger.active_slot === null) {
    return { ok: true, changed: false, released: false, ledger };
  }
  const slot = ledger.active_slot;
  if (slot.status !== "dispatched-known-run" || !isPositiveSafeInteger(slot.known_run_id)) {
    return {
      ok: false,
      changed: false,
      released: false,
      code: "unresolved-active-slot",
      reason: `Active slot ${slot.invocation_id} is ${slot.status}; manual recovery required before any new dispatch`,
      ledger,
    };
  }
  if (fetchError || !fetchedRun) {
    return {
      ok: false,
      changed: false,
      released: false,
      code: "known-run-get-failed",
      reason: `Cannot confirm terminal state of run ${slot.known_run_id}: ${fetchError ?? "run not found (404/empty)"}`,
      ledger,
    };
  }

  const identityCheck = verifyRunIdentityForSlot(fetchedRun, slot, policy);
  if (!identityCheck.ok) {
    return {
      ok: false,
      changed: false,
      released: false,
      code: identityCheck.code,
      reason: `Refusing to release slot for run ${slot.known_run_id}: ${identityCheck.reason}`,
      ledger,
    };
  }

  if (fetchedRun.status !== "completed") {
    return {
      ok: false,
      changed: false,
      released: false,
      code: "known-run-still-active",
      reason: `Known run ${slot.known_run_id} is still ${String(fetchedRun.status)}`,
      ledger,
    };
  }
  if (!TERMINAL_RUN_CONCLUSIONS.has(fetchedRun.conclusion)) {
    return {
      ok: false,
      changed: false,
      released: false,
      code: "unknown-run-conclusion",
      reason: `Known run ${slot.known_run_id} has unrecognized conclusion ${String(fetchedRun.conclusion)}`,
      ledger,
    };
  }

  const next = structuredClone(ledger);
  next.active_slot = null;

  const tupleStatus = fetchedRun.conclusion === "success"
    ? "terminal-success"
    : fetchedRun.conclusion === "cancelled"
      ? "terminal-cancelled"
      : fetchedRun.conclusion === "failure" || fetchedRun.conclusion === "timed_out" || fetchedRun.conclusion === "startup_failure"
        ? "terminal-failure"
        : "terminal-other";

  const tupleEntry = next.tuples[slot.tuple_key];
  tupleEntry.status = tupleStatus;
  tupleEntry.active_invocation_id = null;
  tupleEntry.latest_run_id = fetchedRun.id;
  tupleEntry.latest_run_attempt = fetchedRun.run_attempt;
  tupleEntry.latest_run_conclusion = fetchedRun.conclusion;
  tupleEntry.unresolved_reason = null;

  const inv = next.invocations[slot.invocation_id];
  inv.status = tupleStatus;
  inv.known_run_id = fetchedRun.id;
  inv.known_run_attempt = fetchedRun.run_attempt;
  inv.unresolved_reason = null;
  inv.audit_notes.push({
    at: now,
    event: "slot-released-terminal-verified",
    run_id: fetchedRun.id,
    run_attempt: fetchedRun.run_attempt,
    conclusion: fetchedRun.conclusion,
  });

  // Consumed review record remains permanent; only status metadata updates.
  const consumed = next.consumed_reviews[String(slot.review_id)];
  consumed.dispatch_status = tupleStatus;
  consumed.known_run_id = fetchedRun.id;
  consumed.unresolved_reason = null;

  return {
    ok: true,
    changed: true,
    released: true,
    conclusion: fetchedRun.conclusion,
    ledger: validateLedger(next, policy),
  };
}

/**
 * Checks visible GitHub Full CI runs across the repository:
 * - Rejects if the listing was incomplete.
 * - Rejects if ANY Full CI run in the repo is non-terminal (busy).
 * - Uses scripts/ci-readiness.mjs (`latestRun` + `evaluateRun`) to reject
 *   redundant dispatch when the latest run for this exact head/base already
 *   satisfies Full acceptance (without falling back from a later failure to an
 *   older success).
 */
export function evaluateExistingRunsGate({
  policy,
  tuple,
  prNumber,
  visibleFullRuns,
  runsComplete,
  latestTupleRunJobs,
  jobsComplete,
}) {
  if (runsComplete !== true || !Array.isArray(visibleFullRuns)) {
    return {
      ok: false,
      code: "incomplete-runs-list",
      reason: "Full CI workflow runs listing was incomplete",
    };
  }

  const fullRuns = visibleFullRuns.filter(r => r && r.path === policy.workflow_path);
  const nonTerminal = fullRuns.filter(r => r.status !== "completed");
  if (nonTerminal.length > 0) {
    return {
      ok: false,
      code: "busy-existing-full-run",
      reason: `Another Full CI run is currently non-terminal (${nonTerminal.map(r => `${r.id}:${r.status}`).join(", ")})`,
      activeRunIds: nonTerminal.map(r => r.id),
    };
  }

  const expectedTitle = fullRunTitle(tuple.head, tuple.base);
  const matching = fullRuns.filter(r =>
    r.head_sha === tuple.head &&
    r.event === "workflow_dispatch" &&
    r.display_title === expectedTitle,
  );
  const latest = latestRun(matching);
  if (!latest) {
    return { ok: true, latestVisibleRun: null };
  }

  if (latest.conclusion === "success") {
    if (jobsComplete !== true || !Array.isArray(latestTupleRunJobs)) {
      return {
        ok: false,
        code: "incomplete-run-jobs",
        reason: `Could not fetch complete jobs for latest successful Full run ${latest.id}`,
      };
    }
    const readiness = evaluateRun(latest, latestTupleRunJobs, {
      head: tuple.head,
      base: tuple.base,
      scope: "full",
      full: true,
      prNumber,
    });
    if (readiness.ready) {
      return {
        ok: false,
        code: "already-accepted-full-run",
        reason: `Latest Full CI run ${latest.id} already satisfies readiness acceptance for this head/base`,
        existingRunId: latest.id,
      };
    }
  }

  return {
    ok: true,
    latestVisibleRun: {
      id: latest.id,
      run_attempt: latest.run_attempt,
      conclusion: latest.conclusion,
    },
  };
}

/**
 * Classifies whether a re-request after an earlier controller cancellation or
 * interruption is safe based strictly on the persistent ledger:
 * - Pre-consumption cancel (ledger proves active_slot=null, review unconsumed,
 *   tuple not active/unresolved) -> unconsumed-confirmed.
 * - Post-consumption or uncertain state -> blocked.
 * - Unreadable/corrupt ledger -> blocked.
 */
export function classifyReinvocationSafety(ledger, policy, { reviewId, tupleKey: tKey }) {
  try {
    validateLedger(ledger, policy);
  } catch (error) {
    return {
      safeToReRequest: false,
      classification: "unknown-ledger-blocked",
      reason: `Ledger unreadable or invalid: ${error.message}`,
    };
  }
  if (ledger.consumed_reviews[String(reviewId)]) {
    return {
      safeToReRequest: false,
      classification: "consumed-review-blocked",
      reason: `Review ${reviewId} is already permanently consumed in ledger`,
    };
  }
  if (ledger.active_slot !== null) {
    return {
      safeToReRequest: false,
      classification: "active-or-unresolved-slot-blocked",
      reason: `Active slot ${ledger.active_slot.invocation_id} is ${ledger.active_slot.status}`,
    };
  }
  const tupleEntry = ledger.tuples[tKey];
  if (tupleEntry && ACTIVE_SLOT_STATUSES.has(tupleEntry.status)) {
    return {
      safeToReRequest: false,
      classification: "tuple-unresolved-blocked",
      reason: `Tuple ${tKey} is ${tupleEntry.status}`,
    };
  }
  return {
    safeToReRequest: true,
    classification: "unconsumed-confirmed",
    reason: "Ledger confirms review is unconsumed and no active or unresolved reservation exists",
  };
}

/**
 * Atomically produces the next ledger snapshot that consumes the approval
 * review, reserves the normalized tuple and repo-wide automatic Full slot, and
 * records the live invocation metadata. Does NOT perform any network I/O.
 */
export function consumeApprovalAndReserve(ledger, policy, {
  policyDigest,
  now,
  invocationId,
  controllerRunId,
  controllerRunAttempt,
  controllerSourceSha,
  commentId,
  reviewId,
  reviewBodyDigest,
  approval,
  tuple,
  headRef,
  postInputs,
  latestVisibleRun = null,
}) {
  validateLedger(ledger, policy);
  parseStrictIsoUtc(now, "now");

  const attemptCheck = assertControllerAttemptAllowed(controllerRunAttempt);
  if (!attemptCheck.ok) return attemptCheck;

  if (ledger.activation.status !== "enabled") {
    return {
      ok: false,
      code: "controller-disabled",
      reason: `Controller activation status is ${ledger.activation.status}`,
    };
  }
  if (ledger.activation.policy_digest !== policyDigest) {
    return {
      ok: false,
      code: "activation-policy-mismatch",
      reason: "Ledger activation policy_digest does not match current default-branch policy",
    };
  }

  const pilot = ledger.activation.pilot_restriction;
  if (pilot !== null) {
    if (
      tuple.pr !== pilot.pr ||
      (pilot.review_id !== undefined && reviewId !== pilot.review_id) ||
      (pilot.head !== undefined && tuple.head !== pilot.head) ||
      (pilot.base !== undefined && tuple.base !== pilot.base) ||
      (pilot.mode !== undefined && tuple.mode !== pilot.mode)
    ) {
      return {
        ok: false,
        code: "pilot-restriction-mismatch",
        reason: "Request does not match active pilot_restriction boundary",
      };
    }
  }

  const revKey = String(reviewId);
  if (ledger.consumed_reviews[revKey]) {
    return {
      ok: false,
      code: "approval-already-consumed",
      reason: `Approval review ${revKey} has already been consumed`,
    };
  }

  if (ledger.active_slot !== null) {
    return {
      ok: false,
      code: "slot-busy-or-unresolved",
      reason: `Repository automatic Full slot is occupied (${ledger.active_slot.status}, invocation=${ledger.active_slot.invocation_id})`,
    };
  }

  if (ledger.invocations[invocationId]) {
    return {
      ok: false,
      code: "duplicate-invocation-id",
      reason: `Invocation ID ${invocationId} already exists in ledger`,
    };
  }

  const tKey = tupleKey(tuple);
  const existingTuple = ledger.tuples[tKey];
  if (existingTuple) {
    if (ACTIVE_SLOT_STATUSES.has(existingTuple.status)) {
      return {
        ok: false,
        code: "tuple-active-or-unresolved",
        reason: `Tuple ${tKey} is ${existingTuple.status}; new approval cannot override unresolved state`,
      };
    }
    if (existingTuple.status === "terminal-success") {
      return {
        ok: false,
        code: "tuple-already-succeeded",
        reason: `Tuple ${tKey} already has a recorded terminal success (run ${String(existingTuple.latest_run_id)})`,
      };
    }
  }

  // Determine if a prior terminal non-success run requires conditional previous_run_id.
  const latestVisibleTerminalId =
    latestVisibleRun && isPositiveSafeInteger(latestVisibleRun.id) && latestVisibleRun.conclusion !== "success"
      ? latestVisibleRun.id
      : null;
  const ledgerTerminalId =
    existingTuple && isPositiveSafeInteger(existingTuple.latest_run_id)
      ? existingTuple.latest_run_id
      : null;
  const priorTerminalRunId =
    latestVisibleTerminalId !== null && ledgerTerminalId !== null
      ? Math.max(latestVisibleTerminalId, ledgerTerminalId)
      : (latestVisibleTerminalId ?? ledgerTerminalId);

  if (priorTerminalRunId !== null) {
    if (approval.previous_run_id === undefined) {
      return {
        ok: false,
        code: "previous-run-id-required",
        reason: `Re-approval for tuple after terminal run ${priorTerminalRunId} must specify matching previous_run_id`,
      };
    }
    if (approval.previous_run_id !== priorTerminalRunId) {
      return {
        ok: false,
        code: "previous-run-id-mismatch",
        reason: `Approval previous_run_id (${approval.previous_run_id}) does not match latest terminal run (${priorTerminalRunId})`,
      };
    }
  } else if (approval.previous_run_id !== undefined) {
    return {
      ok: false,
      code: "unexpected-previous-run-id",
      reason: `Approval supplied previous_run_id (${approval.previous_run_id}) with no prior terminal non-success run for this tuple`,
    };
  }

  const next = structuredClone(ledger);

  next.invocations[invocationId] = {
    invocation_id: invocationId,
    controller_run_id: controllerRunId,
    controller_run_attempt: controllerRunAttempt,
    controller_source_sha: controllerSourceSha,
    comment_id: commentId,
    review_id: reviewId,
    review_body_digest: reviewBodyDigest,
    tuple_key: tKey,
    activation_generation: ledger.activation.generation,
    post_inputs: structuredClone(postInputs),
    post_window: {
      started_at: null,
      finished_at: null,
    },
    status: "reserved-pre-dispatch",
    known_run_id: null,
    known_run_attempt: null,
    unresolved_reason: "awaiting-dispatch-post",
    audit_notes: [
      {
        at: now,
        event: "consumed-and-reserved",
        review_id: reviewId,
        comment_id: commentId,
      },
    ],
  };

  next.consumed_reviews[revKey] = {
    review_id: reviewId,
    body_digest: reviewBodyDigest,
    tuple_key: tKey,
    pr: tuple.pr,
    head: tuple.head,
    base: tuple.base,
    mode: tuple.mode,
    invocation_id: invocationId,
    comment_id: commentId,
    consumed_at: now,
    controller_run_id: controllerRunId,
    controller_run_attempt: controllerRunAttempt,
    controller_source_sha: controllerSourceSha,
    dispatch_status: "reserved-pre-dispatch",
    known_run_id: null,
    unresolved_reason: "awaiting-dispatch-post",
  };

  const prevHistory = existingTuple?.history ?? [];
  next.tuples[tKey] = {
    tuple: structuredClone(tuple),
    status: "reserved-pre-dispatch",
    active_invocation_id: invocationId,
    latest_review_id: reviewId,
    latest_run_id: existingTuple?.latest_run_id ?? null,
    latest_run_attempt: existingTuple?.latest_run_attempt ?? null,
    latest_run_conclusion: existingTuple?.latest_run_conclusion ?? null,
    unresolved_reason: "awaiting-dispatch-post",
    history: [
      ...prevHistory,
      {
        invocation_id: invocationId,
        review_id: reviewId,
        comment_id: commentId,
        reserved_at: now,
        previous_run_id: approval.previous_run_id ?? null,
      },
    ],
  };

  next.active_slot = {
    invocation_id: invocationId,
    tuple_key: tKey,
    review_id: reviewId,
    pr: tuple.pr,
    head: tuple.head,
    base: tuple.base,
    head_ref: headRef,
    mode: tuple.mode,
    status: "reserved-pre-dispatch",
    known_run_id: null,
    known_run_attempt: null,
    reserved_at: now,
    post_started_at: null,
    post_finished_at: null,
    unresolved_reason: "awaiting-dispatch-post",
  };

  return {
    ok: true,
    tupleKey: tKey,
    activationGeneration: ledger.activation.generation,
    ledger: validateLedger(next, policy),
  };
}

export function recordDispatchConfirmed(ledger, policy, {
  invocationId,
  runId,
  runAttempt = 1,
  postStartedAt,
  postFinishedAt,
  now,
  identityVerified,
  identityError = null,
}) {
  validateLedger(ledger, policy);
  parseStrictIsoUtc(postStartedAt, "postStartedAt");
  parseStrictIsoUtc(postFinishedAt, "postFinishedAt");
  parseStrictIsoUtc(now, "now");
  if (!isPositiveSafeInteger(runId)) throw new Error("runId must be a positive integer");
  if (!isPositiveSafeInteger(runAttempt)) throw new Error("runAttempt must be a positive integer");

  const inv = ledger.invocations[invocationId];
  if (!inv) throw new Error(`Unknown invocation ${invocationId}`);
  if (!ledger.active_slot || ledger.active_slot.invocation_id !== invocationId) {
    throw new Error(`Invocation ${invocationId} does not hold active_slot`);
  }

  const next = structuredClone(ledger);
  const nextStatus = identityVerified ? "dispatched-known-run" : "dispatch-uncertain";
  const reason = identityVerified ? null : (identityError ?? "dispatched-run-identity-unverified");

  next.active_slot.status = nextStatus;
  next.active_slot.known_run_id = runId;
  next.active_slot.known_run_attempt = runAttempt;
  next.active_slot.post_started_at = postStartedAt;
  next.active_slot.post_finished_at = postFinishedAt;
  next.active_slot.unresolved_reason = reason;

  const nextInv = next.invocations[invocationId];
  nextInv.status = nextStatus;
  nextInv.known_run_id = runId;
  nextInv.known_run_attempt = runAttempt;
  nextInv.post_window = { started_at: postStartedAt, finished_at: postFinishedAt };
  nextInv.unresolved_reason = reason;
  nextInv.audit_notes.push({
    at: now,
    event: identityVerified ? "dispatch-confirmed-verified" : "dispatch-returned-run-id-unverified",
    run_id: runId,
    run_attempt: runAttempt,
    reason,
  });

  const tupleEntry = next.tuples[nextInv.tuple_key];
  tupleEntry.status = nextStatus;
  tupleEntry.latest_run_id = identityVerified ? runId : tupleEntry.latest_run_id;
  tupleEntry.latest_run_attempt = identityVerified ? runAttempt : tupleEntry.latest_run_attempt;
  tupleEntry.unresolved_reason = reason;

  const consumed = next.consumed_reviews[String(nextInv.review_id)];
  consumed.dispatch_status = nextStatus;
  consumed.known_run_id = runId;
  consumed.unresolved_reason = reason;

  return validateLedger(next, policy);
}

export function recordDispatchUncertain(ledger, policy, {
  invocationId,
  postStartedAt = null,
  postFinishedAt = null,
  now,
  reason,
  candidateRunIds = [],
}) {
  validateLedger(ledger, policy);
  if (postStartedAt !== null) parseStrictIsoUtc(postStartedAt, "postStartedAt");
  if (postFinishedAt !== null) parseStrictIsoUtc(postFinishedAt, "postFinishedAt");
  parseStrictIsoUtc(now, "now");
  if (typeof reason !== "string" || reason.length === 0) throw new Error("Uncertain dispatch requires a reason");

  const inv = ledger.invocations[invocationId];
  if (!inv) throw new Error(`Unknown invocation ${invocationId}`);
  if (!ledger.active_slot || ledger.active_slot.invocation_id !== invocationId) {
    throw new Error(`Invocation ${invocationId} does not hold active_slot`);
  }

  const next = structuredClone(ledger);
  next.active_slot.status = "dispatch-uncertain";
  next.active_slot.post_started_at = postStartedAt;
  next.active_slot.post_finished_at = postFinishedAt;
  next.active_slot.unresolved_reason = reason;

  const nextInv = next.invocations[invocationId];
  nextInv.status = "dispatch-uncertain";
  nextInv.post_window = { started_at: postStartedAt, finished_at: postFinishedAt };
  nextInv.unresolved_reason = reason;
  nextInv.audit_notes.push({
    at: now,
    event: "dispatch-uncertain",
    reason,
    candidate_run_ids: [...candidateRunIds],
    candidate_count: candidateRunIds.length,
    attribution: "unattributed-manual-recovery-required",
  });

  const tupleEntry = next.tuples[nextInv.tuple_key];
  tupleEntry.status = "dispatch-uncertain";
  tupleEntry.unresolved_reason = reason;

  const consumed = next.consumed_reviews[String(nextInv.review_id)];
  consumed.dispatch_status = "dispatch-uncertain";
  consumed.unresolved_reason = reason;

  return validateLedger(next, policy);
}

export function recordAuditObservation(ledger, policy, {
  invocationId,
  now,
  event,
  reason,
  candidateRunIds = [],
}) {
  validateLedger(ledger, policy);
  parseStrictIsoUtc(now, "now");
  const inv = ledger.invocations[invocationId];
  if (!inv) throw new Error(`Unknown invocation ${invocationId}`);
  const next = structuredClone(ledger);
  next.invocations[invocationId].audit_notes.push({
    at: now,
    event,
    reason,
    candidate_run_ids: [...candidateRunIds],
    candidate_count: candidateRunIds.length,
  });
  return validateLedger(next, policy);
}
