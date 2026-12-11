import { evaluateRun, fullRunTitle, latestRun } from "../ci-readiness.mjs";
import { isSha } from "../ci-reviewed-ref.mjs";
import {
  EXPECTED_MODE,
  isNonEmptyAsciiString,
  isPositiveSafeInteger,
  isSha256,
  parseStrictIsoUtc,
  parseStrictJsonObject,
  sanitizeBoundedReason,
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
const TERMINAL_NON_SUCCESS_STATUSES = new Set([
  "terminal-failure",
  "terminal-cancelled",
  "terminal-other",
]);
const TERMINAL_STATUSES = new Set(["terminal-success", ...TERMINAL_NON_SUCCESS_STATUSES]);
const TUPLE_STATUSES = new Set([...ACTIVE_SLOT_STATUSES, ...TERMINAL_STATUSES]);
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

const LEDGER_TOP_KEYS = new Set([
  "schema",
  "repository",
  "repository_id",
  "activation",
  "active_slot",
  "consumed_reviews",
  "tuples",
  "invocations",
]);
const ACTIVATION_KEYS = new Set([
  "status",
  "generation",
  "policy_digest",
  "adopted_source_sha",
  "enabled_at",
  "disabled_at",
  "pilot_restriction",
]);
const ACTIVE_SLOT_KEYS = new Set([
  "invocation_id",
  "tuple_key",
  "review_id",
  "pr",
  "head",
  "base",
  "head_ref",
  "mode",
  "status",
  "known_run_id",
  "known_run_attempt",
  "reserved_at",
  "post_started_at",
  "post_finished_at",
  "unresolved_reason",
]);
const CONSUMED_REVIEW_KEYS = new Set([
  "review_id",
  "body_digest",
  "tuple_key",
  "pr",
  "head",
  "base",
  "mode",
  "invocation_id",
  "comment_id",
  "consumed_at",
  "controller_run_id",
  "controller_run_attempt",
  "controller_source_sha",
  "dispatch_status",
  "known_run_id",
  "known_run_attempt",
  "unresolved_reason",
]);
const TUPLE_OBJ_KEYS = new Set([
  "repository",
  "repository_id",
  "pr",
  "head",
  "base",
  "mode",
]);
const TUPLE_ENTRY_KEYS = new Set([
  "tuple",
  "status",
  "active_invocation_id",
  "latest_review_id",
  "latest_run_id",
  "latest_run_attempt",
  "latest_run_conclusion",
  "latest_run_started_at",
  "latest_run_completed_at",
  "unresolved_reason",
  "history",
]);
const TUPLE_HISTORY_KEYS = new Set([
  "invocation_id",
  "review_id",
  "comment_id",
  "reserved_at",
  "previous_run_id",
]);
const INVOCATION_KEYS = new Set([
  "invocation_id",
  "controller_run_id",
  "controller_run_attempt",
  "controller_source_sha",
  "comment_id",
  "review_id",
  "review_body_digest",
  "tuple_key",
  "activation_generation",
  "post_inputs",
  "post_window",
  "status",
  "known_run_id",
  "known_run_attempt",
  "terminal_conclusion",
  "terminal_run_started_at",
  "terminal_completed_at",
  "unresolved_reason",
  "audit_notes",
]);

function assertExactObjectKeys(obj, allowedKeys, label) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    throw new Error(`${label} must be an object`);
  }
  const keys = Object.keys(obj);
  for (const key of keys) {
    if (!allowedKeys.has(key)) throw new Error(`Unexpected key ${JSON.stringify(key)} in ${label}`);
  }
  for (const key of allowedKeys) {
    if (!Object.prototype.hasOwnProperty.call(obj, key)) {
      throw new Error(`Missing required key ${JSON.stringify(key)} in ${label}`);
    }
  }
}

export function conclusionToTupleStatus(conclusion) {
  if (conclusion === "success") return "terminal-success";
  if (conclusion === "cancelled") return "terminal-cancelled";
  if (conclusion === "failure" || conclusion === "timed_out" || conclusion === "startup_failure") {
    return "terminal-failure";
  }
  return "terminal-other";
}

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

function validatePostInputs(postInputs, expectedTuple, label) {
  assertExactObjectKeys(postInputs, new Set(["ref", "inputs"]), `${label}.post_inputs`);
  if (!isNonEmptyAsciiString(postInputs.ref, 256) || postInputs.ref.startsWith("/") || postInputs.ref.includes("..") || /\s/.test(postInputs.ref)) {
    throw new Error(`${label}.post_inputs.ref is invalid`);
  }
  assertExactObjectKeys(postInputs.inputs, new Set(["head_sha", "base_sha", "save_evidence"]), `${label}.post_inputs.inputs`);
  if (postInputs.inputs.head_sha !== expectedTuple.head) {
    throw new Error(`${label}.post_inputs.inputs.head_sha does not match tuple head`);
  }
  if (postInputs.inputs.base_sha !== expectedTuple.base) {
    throw new Error(`${label}.post_inputs.inputs.base_sha does not match tuple base`);
  }
  if (postInputs.inputs.save_evidence !== "false") {
    throw new Error(`${label}.post_inputs.inputs.save_evidence must be "false"`);
  }
}

function validatePostWindow(win, label) {
  assertExactObjectKeys(win, new Set(["started_at", "finished_at"]), `${label}.post_window`);
  const startMs = win.started_at === null ? null : parseStrictIsoUtc(win.started_at, `${label}.post_window.started_at`);
  const endMs = win.finished_at === null ? null : parseStrictIsoUtc(win.finished_at, `${label}.post_window.finished_at`);
  if ((startMs === null) !== (endMs === null)) {
    throw new Error(`${label}.post_window must have both started_at and finished_at set or both null`);
  }
  if (startMs !== null && endMs < startMs) {
    throw new Error(`${label}.post_window.finished_at precedes started_at`);
  }
}

/**
 * Strictly validates the entire ledger schema and enforces bidirectional
 * referential closure across active_slot, invocations, consumed_reviews,
 * tuples, and tuple histories. Never repairs, expires, or clears corruption.
 */
export function validateLedger(ledger, policy) {
  assertExactObjectKeys(ledger, LEDGER_TOP_KEYS, "ledger");
  assertNoSecretKeys(ledger);

  if (ledger.schema !== LEDGER_SCHEMA) throw new Error(`Unsupported ledger schema: ${String(ledger.schema)}`);
  if (ledger.repository !== policy.repository || ledger.repository_id !== policy.repository_id) {
    throw new Error("Ledger repository identity does not match policy");
  }

  const act = ledger.activation;
  assertExactObjectKeys(act, ACTIVATION_KEYS, "ledger.activation");
  if (!ACTIVATION_STATUSES.has(act.status)) throw new Error(`Unknown ledger activation status: ${String(act.status)}`);
  if (!Number.isSafeInteger(act.generation) || act.generation < 0) {
    throw new Error("ledger.activation.generation must be a non-negative integer");
  }
  if (!isSha256(act.policy_digest)) throw new Error("Invalid ledger.activation.policy_digest");
  if (!isSha(act.adopted_source_sha)) throw new Error("Invalid ledger.activation.adopted_source_sha");
  if (act.enabled_at !== null) parseStrictIsoUtc(act.enabled_at, "activation.enabled_at");
  if (act.disabled_at !== null) parseStrictIsoUtc(act.disabled_at, "activation.disabled_at");
  if (act.status === "enabled" && (act.enabled_at === null || act.disabled_at !== null)) {
    throw new Error("Enabled ledger must have enabled_at set and disabled_at null");
  }
  if (act.status === "disabled" && act.disabled_at === null) {
    throw new Error("Disabled ledger must record activation.disabled_at");
  }
  validatePilotRestriction(act.pilot_restriction);

  for (const mapName of ["consumed_reviews", "tuples", "invocations"]) {
    const val = ledger[mapName];
    if (!val || typeof val !== "object" || Array.isArray(val)) {
      throw new Error(`ledger.${mapName} must be an object map`);
    }
  }

  // 1. Validate all tuple entries structurally and check history uniqueness.
  const activeTupleKeys = [];
  for (const [tKey, entry] of Object.entries(ledger.tuples)) {
    assertExactObjectKeys(entry, TUPLE_ENTRY_KEYS, `tuples[${tKey}]`);
    assertExactObjectKeys(entry.tuple, TUPLE_OBJ_KEYS, `tuples[${tKey}].tuple`);
    const normalized = normalizeTuple({
      repository: entry.tuple.repository,
      repositoryId: entry.tuple.repository_id,
      pr: entry.tuple.pr,
      head: entry.tuple.head,
      base: entry.tuple.base,
      mode: entry.tuple.mode,
    });
    if (normalized.repository !== policy.repository || normalized.repository_id !== policy.repository_id || normalized.mode !== policy.mode) {
      throw new Error(`tuples[${tKey}].tuple violates repository/mode policy`);
    }
    if (tupleKey(normalized) !== tKey) throw new Error(`Tuple key mismatch for ${tKey}`);
    if (!TUPLE_STATUSES.has(entry.status)) throw new Error(`Invalid tuple status for ${tKey}: ${String(entry.status)}`);
    if (!isPositiveSafeInteger(entry.latest_review_id)) throw new Error(`Invalid latest_review_id in tuples[${tKey}]`);
    if (!Array.isArray(entry.history) || entry.history.length === 0) {
      throw new Error(`tuples[${tKey}].history must be a non-empty array`);
    }

    const histInvIds = new Set();
    const histRevIds = new Set();
    for (let i = 0; i < entry.history.length; i++) {
      const h = entry.history[i];
      assertExactObjectKeys(h, TUPLE_HISTORY_KEYS, `tuples[${tKey}].history[${i}]`);
      if (!isNonEmptyAsciiString(h.invocation_id, 128)) throw new Error(`Invalid invocation_id in tuples[${tKey}].history[${i}]`);
      if (!isPositiveSafeInteger(h.review_id)) throw new Error(`Invalid review_id in tuples[${tKey}].history[${i}]`);
      if (!isPositiveSafeInteger(h.comment_id)) throw new Error(`Invalid comment_id in tuples[${tKey}].history[${i}]`);
      parseStrictIsoUtc(h.reserved_at, `tuples[${tKey}].history[${i}].reserved_at`);
      if (h.previous_run_id !== null && !isPositiveSafeInteger(h.previous_run_id)) {
        throw new Error(`Invalid previous_run_id in tuples[${tKey}].history[${i}]`);
      }
      if (histInvIds.has(h.invocation_id)) throw new Error(`Duplicate invocation_id ${h.invocation_id} in tuples[${tKey}].history`);
      if (histRevIds.has(h.review_id)) throw new Error(`Duplicate review_id ${h.review_id} in tuples[${tKey}].history`);
      histInvIds.add(h.invocation_id);
      histRevIds.add(h.review_id);

      // History -> invocation & consumed_review bidirectional closure.
      const inv = ledger.invocations[h.invocation_id];
      if (!inv) throw new Error(`tuples[${tKey}].history[${i}] references missing invocation ${h.invocation_id}`);
      if (inv.tuple_key !== tKey || inv.review_id !== h.review_id || inv.comment_id !== h.comment_id) {
        throw new Error(`tuples[${tKey}].history[${i}] disagrees with invocation ${h.invocation_id}`);
      }
      const consumed = ledger.consumed_reviews[String(h.review_id)];
      if (!consumed) throw new Error(`tuples[${tKey}].history[${i}] references missing consumed review ${h.review_id}`);
      if (consumed.invocation_id !== h.invocation_id || consumed.tuple_key !== tKey) {
        throw new Error(`tuples[${tKey}].history[${i}] disagrees with consumed_reviews[${h.review_id}]`);
      }
      // All prior history items before the latest must be terminal non-success.
      if (i < entry.history.length - 1 && !TERMINAL_NON_SUCCESS_STATUSES.has(inv.status)) {
        throw new Error(`Non-latest history invocation ${h.invocation_id} in tuples[${tKey}] has invalid status ${inv.status}`);
      }
    }

    const lastHist = entry.history[entry.history.length - 1];
    const lastInv = ledger.invocations[lastHist.invocation_id];
    if (entry.latest_review_id !== lastHist.review_id) {
      throw new Error(`tuples[${tKey}].latest_review_id does not match last history review`);
    }
    if (entry.status !== lastInv.status) {
      throw new Error(`tuples[${tKey}].status (${entry.status}) disagrees with latest invocation status (${lastInv.status})`);
    }

    if (ACTIVE_SLOT_STATUSES.has(entry.status)) {
      activeTupleKeys.push(tKey);
      if (entry.active_invocation_id !== lastHist.invocation_id) {
        throw new Error(`Active tuple ${tKey} active_invocation_id must match latest invocation ${lastHist.invocation_id}`);
      }
      if (entry.unresolved_reason !== lastInv.unresolved_reason) {
        throw new Error(`Active tuple ${tKey} unresolved_reason disagrees with invocation`);
      }
    } else {
      if (entry.active_invocation_id !== null) {
        throw new Error(`Terminal tuple ${tKey} must have active_invocation_id=null`);
      }
      if (entry.unresolved_reason !== null) {
        throw new Error(`Terminal tuple ${tKey} must have unresolved_reason=null`);
      }
      if (!isPositiveSafeInteger(entry.latest_run_id) || entry.latest_run_id !== lastInv.known_run_id) {
        throw new Error(`Terminal tuple ${tKey} latest_run_id disagrees with latest invocation`);
      }
      if (!isPositiveSafeInteger(entry.latest_run_attempt) || entry.latest_run_attempt !== lastInv.known_run_attempt) {
        throw new Error(`Terminal tuple ${tKey} latest_run_attempt disagrees with latest invocation`);
      }
      if (!TERMINAL_RUN_CONCLUSIONS.has(entry.latest_run_conclusion) || entry.latest_run_conclusion !== lastInv.terminal_conclusion) {
        throw new Error(`Terminal tuple ${tKey} latest_run_conclusion invalid or disagrees with invocation`);
      }
      if (conclusionToTupleStatus(entry.latest_run_conclusion) !== entry.status) {
        throw new Error(`Terminal tuple ${tKey} status ${entry.status} contradicts conclusion ${entry.latest_run_conclusion}`);
      }
      if (entry.latest_run_started_at !== lastInv.terminal_run_started_at || entry.latest_run_completed_at !== lastInv.terminal_completed_at) {
        throw new Error(`Terminal tuple ${tKey} timestamps disagree with invocation`);
      }
      const startMs = parseStrictIsoUtc(entry.latest_run_started_at, `tuples[${tKey}].latest_run_started_at`);
      const doneMs = parseStrictIsoUtc(entry.latest_run_completed_at, `tuples[${tKey}].latest_run_completed_at`);
      if (doneMs < startMs) throw new Error(`Terminal tuple ${tKey} latest_run_completed_at precedes started_at`);
    }
  }

  // 2. Validate every invocation and bidirectional links to consumed_reviews and tuples.
  const activeInvocationIds = [];
  const invocationReviewsSeen = new Set();
  for (const [invId, inv] of Object.entries(ledger.invocations)) {
    assertExactObjectKeys(inv, INVOCATION_KEYS, `invocations[${invId}]`);
    if (!isNonEmptyAsciiString(invId, 128) || inv.invocation_id !== invId) {
      throw new Error(`Invalid invocation key/id ${invId}`);
    }
    if (!isPositiveSafeInteger(inv.controller_run_id)) throw new Error(`Invalid controller_run_id in invocations[${invId}]`);
    if (inv.controller_run_attempt !== 1) {
      throw new Error(`invocations[${invId}].controller_run_attempt must be 1 (got ${String(inv.controller_run_attempt)})`);
    }
    if (!isSha(inv.controller_source_sha)) throw new Error(`Invalid controller_source_sha in invocations[${invId}]`);
    if (!isPositiveSafeInteger(inv.comment_id)) throw new Error(`Invalid comment_id in invocations[${invId}]`);
    if (!isPositiveSafeInteger(inv.review_id)) throw new Error(`Invalid review_id in invocations[${invId}]`);
    if (!isSha256(inv.review_body_digest)) throw new Error(`Invalid review_body_digest in invocations[${invId}]`);
    if (invocationReviewsSeen.has(inv.review_id)) {
      throw new Error(`Multiple invocations reference the same review_id ${inv.review_id}`);
    }
    invocationReviewsSeen.add(inv.review_id);

    if (!Number.isSafeInteger(inv.activation_generation) || inv.activation_generation < 0 || inv.activation_generation > act.generation) {
      throw new Error(`invocations[${invId}].activation_generation out of range`);
    }
    if (!TUPLE_STATUSES.has(inv.status)) throw new Error(`Invalid status in invocations[${invId}]: ${String(inv.status)}`);

    const tupleEntry = ledger.tuples[inv.tuple_key];
    if (!tupleEntry) throw new Error(`invocations[${invId}] references missing tuple ${inv.tuple_key}`);
    const histMatches = tupleEntry.history.filter(h => h.invocation_id === invId);
    if (histMatches.length !== 1) {
      throw new Error(`invocations[${invId}] must appear exactly once in tuples[${inv.tuple_key}].history`);
    }

    validatePostInputs(inv.post_inputs, tupleEntry.tuple, `invocations[${invId}]`);
    validatePostWindow(inv.post_window, `invocations[${invId}]`);

    if (!Array.isArray(inv.audit_notes) || inv.audit_notes.length === 0) {
      throw new Error(`invocations[${invId}].audit_notes must be a non-empty array`);
    }
    for (let i = 0; i < inv.audit_notes.length; i++) {
      const note = inv.audit_notes[i];
      if (!note || typeof note !== "object" || Array.isArray(note)) {
        throw new Error(`Invalid audit_note at invocations[${invId}].audit_notes[${i}]`);
      }
      parseStrictIsoUtc(note.at, `invocations[${invId}].audit_notes[${i}].at`);
      if (!isNonEmptyAsciiString(note.event, 128)) {
        throw new Error(`Invalid audit_note event at invocations[${invId}].audit_notes[${i}]`);
      }
    }

    // Status-specific field invariants.
    if (inv.status === "reserved-pre-dispatch") {
      if (inv.known_run_id !== null || inv.known_run_attempt !== null) {
        throw new Error(`reserved-pre-dispatch invocation ${invId} must have null known_run_id/attempt`);
      }
      if (inv.post_window.started_at !== null || inv.post_window.finished_at !== null) {
        throw new Error(`reserved-pre-dispatch invocation ${invId} must have null post_window`);
      }
      if (!isNonEmptyAsciiString(inv.unresolved_reason, 256)) {
        throw new Error(`reserved-pre-dispatch invocation ${invId} requires unresolved_reason`);
      }
      if (inv.terminal_conclusion !== null || inv.terminal_run_started_at !== null || inv.terminal_completed_at !== null) {
        throw new Error(`reserved-pre-dispatch invocation ${invId} must have null terminal fields`);
      }
    } else if (inv.status === "dispatched-known-run") {
      if (!isPositiveSafeInteger(inv.known_run_id) || !isPositiveSafeInteger(inv.known_run_attempt)) {
        throw new Error(`dispatched-known-run invocation ${invId} requires positive known_run_id and known_run_attempt`);
      }
      if (inv.post_window.started_at === null || inv.post_window.finished_at === null) {
        throw new Error(`dispatched-known-run invocation ${invId} requires post_window timestamps`);
      }
      if (inv.unresolved_reason !== null) {
        throw new Error(`dispatched-known-run invocation ${invId} must have unresolved_reason=null`);
      }
      if (inv.terminal_conclusion !== null || inv.terminal_run_started_at !== null || inv.terminal_completed_at !== null) {
        throw new Error(`dispatched-known-run invocation ${invId} must have null terminal fields`);
      }
    } else if (inv.status === "dispatch-uncertain") {
      const hasRunId = inv.known_run_id !== null;
      const hasAttempt = inv.known_run_attempt !== null;
      if (hasRunId !== hasAttempt) {
        throw new Error(`dispatch-uncertain invocation ${invId} must set or clear known_run_id and known_run_attempt together`);
      }
      if (hasRunId && (!isPositiveSafeInteger(inv.known_run_id) || !isPositiveSafeInteger(inv.known_run_attempt))) {
        throw new Error(`dispatch-uncertain invocation ${invId} has invalid known_run_id/attempt`);
      }
      if (!isNonEmptyAsciiString(inv.unresolved_reason, 256)) {
        throw new Error(`dispatch-uncertain invocation ${invId} requires unresolved_reason`);
      }
      if (inv.terminal_conclusion !== null || inv.terminal_run_started_at !== null || inv.terminal_completed_at !== null) {
        throw new Error(`dispatch-uncertain invocation ${invId} must have null terminal fields`);
      }
    } else {
      // terminal-*
      if (!isPositiveSafeInteger(inv.known_run_id) || !isPositiveSafeInteger(inv.known_run_attempt)) {
        throw new Error(`Terminal invocation ${invId} requires positive known_run_id and known_run_attempt`);
      }
      if (inv.unresolved_reason !== null) throw new Error(`Terminal invocation ${invId} must have unresolved_reason=null`);
      if (!TERMINAL_RUN_CONCLUSIONS.has(inv.terminal_conclusion) || conclusionToTupleStatus(inv.terminal_conclusion) !== inv.status) {
        throw new Error(`Terminal invocation ${invId} status/conclusion mismatch`);
      }
      const startMs = parseStrictIsoUtc(inv.terminal_run_started_at, `invocations[${invId}].terminal_run_started_at`);
      const doneMs = parseStrictIsoUtc(inv.terminal_completed_at, `invocations[${invId}].terminal_completed_at`);
      if (doneMs < startMs) throw new Error(`Terminal invocation ${invId} completed_at precedes started_at`);
    }

    if (ACTIVE_SLOT_STATUSES.has(inv.status)) activeInvocationIds.push(invId);

    // Bidirectional closure: invocation MUST have matching consumed_reviews entry.
    const consumed = ledger.consumed_reviews[String(inv.review_id)];
    if (!consumed) {
      throw new Error(`Invocation ${invId} references missing consumed_reviews[${inv.review_id}]`);
    }
    if (
      consumed.invocation_id !== invId ||
      consumed.body_digest !== inv.review_body_digest ||
      consumed.tuple_key !== inv.tuple_key ||
      consumed.comment_id !== inv.comment_id ||
      consumed.controller_run_id !== inv.controller_run_id ||
      consumed.controller_run_attempt !== inv.controller_run_attempt ||
      consumed.controller_source_sha !== inv.controller_source_sha ||
      consumed.dispatch_status !== inv.status ||
      consumed.known_run_id !== inv.known_run_id ||
      consumed.known_run_attempt !== inv.known_run_attempt ||
      consumed.unresolved_reason !== inv.unresolved_reason
    ) {
      throw new Error(`Invocation ${invId} disagrees with consumed_reviews[${inv.review_id}]`);
    }
  }

  // 3. Validate every consumed_reviews entry and link back to invocation & tuple.
  const activeConsumedReviewKeys = [];
  for (const [revKey, entry] of Object.entries(ledger.consumed_reviews)) {
    if (!/^[1-9][0-9]{0,18}$/.test(revKey)) throw new Error(`Invalid consumed_reviews key: ${revKey}`);
    assertExactObjectKeys(entry, CONSUMED_REVIEW_KEYS, `consumed_reviews[${revKey}]`);
    if (!isPositiveSafeInteger(entry.review_id) || String(entry.review_id) !== revKey) {
      throw new Error(`consumed_reviews key mismatch for ${revKey}`);
    }
    if (!isSha256(entry.body_digest)) throw new Error(`Invalid body_digest in consumed_reviews[${revKey}]`);
    parseStrictIsoUtc(entry.consumed_at, `consumed_reviews[${revKey}].consumed_at`);

    const tupleEntry = ledger.tuples[entry.tuple_key];
    if (!tupleEntry) throw new Error(`consumed_reviews[${revKey}] references missing tuple`);
    if (
      entry.pr !== tupleEntry.tuple.pr ||
      entry.head !== tupleEntry.tuple.head ||
      entry.base !== tupleEntry.tuple.base ||
      entry.mode !== tupleEntry.tuple.mode
    ) {
      throw new Error(`consumed_reviews[${revKey}] tuple fields disagree with tuples[${entry.tuple_key}]`);
    }
    const inv = ledger.invocations[entry.invocation_id];
    if (!inv || inv.review_id !== entry.review_id) {
      throw new Error(`consumed_reviews[${revKey}] references missing or mismatched invocation`);
    }
    if (ACTIVE_SLOT_STATUSES.has(entry.dispatch_status)) activeConsumedReviewKeys.push(revKey);
  }

  // 4. Global 1-to-1 biconditional closure: active/unresolved records <-> active_slot.
  if (ledger.active_slot === null) {
    if (activeInvocationIds.length > 0 || activeTupleKeys.length > 0 || activeConsumedReviewKeys.length > 0) {
      throw new Error(
        `Ledger corruption: active_slot is null while active/unresolved records exist (invocations=${activeInvocationIds.join(",")}, tuples=${activeTupleKeys.join(",")})`,
      );
    }
  } else {
    const slot = ledger.active_slot;
    assertExactObjectKeys(slot, ACTIVE_SLOT_KEYS, "ledger.active_slot");
    if (!ACTIVE_SLOT_STATUSES.has(slot.status)) {
      throw new Error(`Unknown active_slot.status: ${String(slot.status)}`);
    }
    parseStrictIsoUtc(slot.reserved_at, "active_slot.reserved_at");
    if (activeInvocationIds.length !== 1 || activeTupleKeys.length !== 1 || activeConsumedReviewKeys.length !== 1) {
      throw new Error(
        `Ledger corruption: active_slot requires exactly one active invocation/tuple/consumed_review (found ${activeInvocationIds.length}/${activeTupleKeys.length}/${activeConsumedReviewKeys.length})`,
      );
    }
    const inv = ledger.invocations[slot.invocation_id];
    const tupleEntry = ledger.tuples[slot.tuple_key];
    const consumed = ledger.consumed_reviews[String(slot.review_id)];
    if (!inv || !tupleEntry || !consumed) {
      throw new Error("active_slot references missing invocation, tuple, or consumed review");
    }
    if (
      activeInvocationIds[0] !== slot.invocation_id ||
      activeTupleKeys[0] !== slot.tuple_key ||
      activeConsumedReviewKeys[0] !== String(slot.review_id)
    ) {
      throw new Error("active_slot does not match the unique active invocation/tuple/consumed_review");
    }
    if (
      slot.pr !== tupleEntry.tuple.pr ||
      slot.head !== tupleEntry.tuple.head ||
      slot.base !== tupleEntry.tuple.base ||
      slot.mode !== tupleEntry.tuple.mode ||
      slot.head_ref !== inv.post_inputs.ref ||
      slot.review_id !== inv.review_id ||
      slot.status !== inv.status ||
      slot.known_run_id !== inv.known_run_id ||
      slot.known_run_attempt !== inv.known_run_attempt ||
      slot.post_started_at !== inv.post_window.started_at ||
      slot.post_finished_at !== inv.post_window.finished_at ||
      slot.unresolved_reason !== inv.unresolved_reason
    ) {
      throw new Error("active_slot fields disagree with referenced invocation/tuple");
    }
    if (slot.status === "dispatched-known-run" && (!isPositiveSafeInteger(slot.known_run_id) || !isPositiveSafeInteger(slot.known_run_attempt))) {
      throw new Error("dispatched-known-run active_slot requires positive known_run_id and known_run_attempt");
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
 * Verifies complete workflow run identity against a reserved slot before
 * trusting initial dispatch confirmation (`requireInitialAttemptOne: true`,
 * requiring run_attempt === 1) or terminal slot release (requiring exact match
 * with slot.known_run_attempt). Requires explicit repository.id and
 * repository.full_name on every verified run.
 */
export function verifyRunIdentityForSlot(run, slot, policy, { requireInitialAttemptOne = false } = {}) {
  if (!run || typeof run !== "object") {
    return { ok: false, code: "run-missing", reason: "Run object missing" };
  }
  if (!isPositiveSafeInteger(run.id) || run.id !== slot.known_run_id) {
    return { ok: false, code: "run-id-mismatch", reason: `Run ID ${String(run.id)} does not match slot known_run_id ${String(slot.known_run_id)}` };
  }
  if (run.repository?.id !== policy.repository_id) {
    return { ok: false, code: "run-repo-id-mismatch", reason: "Run repository.id is missing or does not match policy" };
  }
  if (run.repository?.full_name !== policy.repository) {
    return { ok: false, code: "run-repo-name-mismatch", reason: "Run repository.full_name is missing or does not match policy" };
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
  if (requireInitialAttemptOne) {
    if (run.run_attempt !== 1) {
      return { ok: false, code: "run-initial-attempt-mismatch", reason: `Initial dispatch verification requires run_attempt=1 (got ${run.run_attempt})` };
    }
  } else {
    if (!isPositiveSafeInteger(slot.known_run_attempt)) {
      return { ok: false, code: "slot-attempt-missing", reason: "Reserved known slot is missing valid known_run_attempt" };
    }
    if (run.run_attempt !== slot.known_run_attempt) {
      return { ok: false, code: "run-attempt-mismatch", reason: `Run attempt ${run.run_attempt} does not match expected ${slot.known_run_attempt}` };
    }
  }
  return { ok: true };
}

/**
 * Extracts conservative terminal run timestamps (run_started_at and updated_at
 * as terminal completion boundary — never created_at/start time alone).
 */
function parseTerminalRunTimestamps(run) {
  let startedAtMs;
  let completedAtMs;
  try {
    startedAtMs = parseStrictIsoUtc(run.run_started_at, "run.run_started_at");
    completedAtMs = parseStrictIsoUtc(run.updated_at, "run.updated_at");
  } catch (error) {
    return { ok: false, code: "missing-terminal-timestamp", reason: error.message };
  }
  if (completedAtMs < startedAtMs) {
    return { ok: false, code: "inconsistent-terminal-timestamp", reason: "Run updated_at precedes run_started_at" };
  }
  return {
    ok: true,
    startedAt: run.run_started_at,
    startedAtMs,
    completedAt: run.updated_at,
    completedAtMs,
  };
}

/**
 * Releases active_slot ONLY when GET confirms the exact verified run reached a
 * terminal completed state with valid timestamps. 404, incomplete fetch,
 * non-terminal state, identity mismatch, or elapsed time NEVER release the
 * slot. Consumption history is kept permanently.
 */
export function reconcileActiveSlotTerminalState(ledger, policy, { fetchedRun, fetchError, now }) {
  validateLedger(ledger, policy);
  parseStrictIsoUtc(now, "now");

  if (ledger.active_slot === null) {
    return { ok: true, changed: false, released: false, ledger };
  }
  const slot = ledger.active_slot;
  if (slot.status !== "dispatched-known-run" || !isPositiveSafeInteger(slot.known_run_id) || !isPositiveSafeInteger(slot.known_run_attempt)) {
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
      reason: sanitizeBoundedReason(`Cannot confirm terminal state of run ${slot.known_run_id}: ${fetchError ?? "run not found (404/empty)"}`),
      ledger,
    };
  }

  const identityCheck = verifyRunIdentityForSlot(fetchedRun, slot, policy, { requireInitialAttemptOne: false });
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

  const ts = parseTerminalRunTimestamps(fetchedRun);
  if (!ts.ok) {
    return {
      ok: false,
      changed: false,
      released: false,
      code: ts.code,
      reason: `Refusing to release slot for run ${slot.known_run_id}: ${ts.reason}`,
      ledger,
    };
  }

  const next = structuredClone(ledger);
  next.active_slot = null;

  const tupleStatus = conclusionToTupleStatus(fetchedRun.conclusion);

  const tupleEntry = next.tuples[slot.tuple_key];
  tupleEntry.status = tupleStatus;
  tupleEntry.active_invocation_id = null;
  tupleEntry.latest_run_id = fetchedRun.id;
  tupleEntry.latest_run_attempt = fetchedRun.run_attempt;
  tupleEntry.latest_run_conclusion = fetchedRun.conclusion;
  tupleEntry.latest_run_started_at = ts.startedAt;
  tupleEntry.latest_run_completed_at = ts.completedAt;
  tupleEntry.unresolved_reason = null;

  const inv = next.invocations[slot.invocation_id];
  inv.status = tupleStatus;
  inv.known_run_id = fetchedRun.id;
  inv.known_run_attempt = fetchedRun.run_attempt;
  inv.terminal_conclusion = fetchedRun.conclusion;
  inv.terminal_run_started_at = ts.startedAt;
  inv.terminal_completed_at = ts.completedAt;
  inv.unresolved_reason = null;
  inv.audit_notes.push({
    at: now,
    event: "slot-released-terminal-verified",
    run_id: fetchedRun.id,
    run_attempt: fetchedRun.run_attempt,
    conclusion: fetchedRun.conclusion,
    completed_at: ts.completedAt,
  });

  // Consumed review record remains permanent; only status metadata updates.
  const consumed = next.consumed_reviews[String(slot.review_id)];
  consumed.dispatch_status = tupleStatus;
  consumed.known_run_id = fetchedRun.id;
  consumed.known_run_attempt = fetchedRun.run_attempt;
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
 * Checks visible GitHub Full CI runs across the repository using the same
 * latest-run selection semantics as scripts/ci-readiness.mjs:
 * - Rejects incomplete listings.
 * - Rejects if ANY Full CI run in the repo is non-terminal (busy).
 * - Selects latest run for (workflow_path, head_sha, workflow_dispatch) BEFORE
 *   filtering display_title, rejecting conservatively if a later same-head run
 *   has a mismatched base/title.
 * - Rejects redundant dispatch if latest run passes ci-readiness evaluateRun,
 *   and fails closed if a completed success has incomplete/inconsistent jobs.
 * - Never falls back from a later failure to an older success.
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

  const fullRuns = [];
  let observedWorkflowId = null;
  for (const r of visibleFullRuns) {
    if (!r || typeof r !== "object" || Array.isArray(r)) {
      return {
        ok: false,
        code: "malformed-run-entry",
        reason: "Visible workflow runs listing contains a non-object entry",
      };
    }
    if (
      !isPositiveSafeInteger(r.id) ||
      typeof r.status !== "string" || r.status.length === 0 ||
      typeof r.path !== "string" || r.path.length === 0 ||
      typeof r.event !== "string" || r.event.length === 0 ||
      !isSha(r.head_sha) ||
      !isPositiveSafeInteger(r.run_attempt)
    ) {
      return {
        ok: false,
        code: "malformed-run-entry",
        reason: "Visible workflow run entry is missing required id, status, path, event, head_sha, or run_attempt",
      };
    }
    if (r.path !== policy.workflow_path) {
      return {
        ok: false,
        code: "unexpected-workflow-run-path",
        reason: `Dedicated Full workflow runs listing contained unexpected workflow path for run ${r.id}`,
      };
    }
    if (r.workflow_id !== undefined) {
      if (!isPositiveSafeInteger(r.workflow_id)) {
        return {
          ok: false,
          code: "malformed-run-entry",
          reason: `Visible workflow run ${r.id} has invalid workflow_id`,
        };
      }
      if (observedWorkflowId === null) {
        observedWorkflowId = r.workflow_id;
      } else if (r.workflow_id !== observedWorkflowId) {
        return {
          ok: false,
          code: "inconsistent-workflow-id",
          reason: `Dedicated Full workflow runs listing returned conflicting workflow_id values (${observedWorkflowId} vs ${r.workflow_id})`,
        };
      }
    }
    if (r.repository !== undefined) {
      if (
        !r.repository ||
        typeof r.repository !== "object" ||
        r.repository.id !== policy.repository_id ||
        r.repository.full_name !== policy.repository
      ) {
        return {
          ok: false,
          code: "run-repository-mismatch",
          reason: `Visible workflow run ${r.id} repository metadata does not match policy`,
        };
      }
    }
    fullRuns.push(r);
  }

  const nonTerminal = fullRuns.filter(r => r.status !== "completed");
  if (nonTerminal.length > 0) {
    return {
      ok: false,
      code: "busy-existing-full-run",
      reason: `Another Full CI run is currently non-terminal (run IDs: ${nonTerminal.map(r => r.id).join(", ")})`,
      activeRunIds: nonTerminal.map(r => r.id),
    };
  }

  // Match scripts/ci-readiness.mjs selection set: workflow + head_sha + workflow_dispatch.
  const headRuns = fullRuns.filter(r =>
    r.head_sha === tuple.head &&
    r.event === "workflow_dispatch",
  );
  for (const r of headRuns) {
    try {
      parseStrictIsoUtc(r.run_started_at, "run.run_started_at");
    } catch {
      return { ok: false, code: "ambiguous-run-history", reason: `Visible Full run ${r.id} lacks valid run_started_at` };
    }
  }

  const latest = latestRun(headRuns);
  if (!latest) {
    return { ok: true, latestVisibleRun: null };
  }

  const expectedTitle = fullRunTitle(tuple.head, tuple.base);
  if (latest.display_title !== expectedTitle) {
    return {
      ok: false,
      code: "ambiguous-same-head-run-title",
      reason: `Latest Full run ${latest.id} for head ${tuple.head.slice(0, 7)} targets a different base/title`,
      existingRunId: latest.id,
    };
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
    // Completed success with incomplete/inconsistent jobs is neither clean success nor permission for implicit retry.
    return {
      ok: false,
      code: "ambiguous-completed-success-run",
      reason: `Latest Full CI run ${latest.id} concluded success but failed readiness job verification (${readiness.reason})`,
      existingRunId: latest.id,
    };
  }

  const ts = parseTerminalRunTimestamps(latest);
  if (!ts.ok) {
    return {
      ok: false,
      code: ts.code,
      reason: `Latest terminal Full run ${latest.id} lacks verifiable completion timestamp: ${ts.reason}`,
    };
  }

  return {
    ok: true,
    latestVisibleRun: {
      id: latest.id,
      run_attempt: latest.run_attempt,
      conclusion: latest.conclusion,
      run_started_at: ts.startedAt,
      completed_at: ts.completedAt,
    },
  };
}

/**
 * Selects the latest prior terminal non-success run across the ledger and
 * visible Actions runs using the exact shared `latestRun` ordering
 * (`run_started_at` then `id`, NEVER numeric Math.max) and validates that:
 * 1. `approval.previous_run_id` matches that exact latest terminal run ID.
 * 2. The approval review was submitted strictly AFTER that run's conservative
 *    terminal completion timestamp (`submittedAtMs > priorCompletedAtMs`).
 */
export function checkPriorTerminalReapproval({
  existingTuple,
  latestVisibleRun,
  approval,
  reviewSubmittedAtMs,
}) {
  const candidates = [];

  if (existingTuple && existingTuple.latest_run_id !== null && TERMINAL_NON_SUCCESS_STATUSES.has(existingTuple.status)) {
    if (!existingTuple.latest_run_started_at || !existingTuple.latest_run_completed_at) {
      return { ok: false, code: "inconsistent-prior-run-history", reason: "Ledger terminal tuple is missing started/completed timestamps" };
    }
    candidates.push({
      source: "ledger",
      id: existingTuple.latest_run_id,
      run_attempt: existingTuple.latest_run_attempt,
      run_started_at: existingTuple.latest_run_started_at,
      completed_at: existingTuple.latest_run_completed_at,
    });
  }

  if (latestVisibleRun && isPositiveSafeInteger(latestVisibleRun.id) && latestVisibleRun.conclusion !== "success") {
    if (!latestVisibleRun.run_started_at || !latestVisibleRun.completed_at) {
      return { ok: false, code: "inconsistent-prior-run-history", reason: "Visible terminal run is missing started/completed timestamps" };
    }
    candidates.push({
      source: "visible",
      id: latestVisibleRun.id,
      run_attempt: latestVisibleRun.run_attempt,
      run_started_at: latestVisibleRun.run_started_at,
      completed_at: latestVisibleRun.completed_at,
    });
  }

  if (candidates.length === 0) {
    if (approval.previous_run_id !== undefined) {
      return {
        ok: false,
        code: "unexpected-previous-run-id",
        reason: `Approval supplied previous_run_id (${approval.previous_run_id}) with no prior terminal non-success run for this tuple`,
      };
    }
    return { ok: true, priorRun: null };
  }

  // Pick actual latest using shared readiness ordering (run_started_at desc, then id desc).
  const latestPrior = latestRun(candidates);
  let priorCompletedAtMs;
  try {
    priorCompletedAtMs = parseStrictIsoUtc(latestPrior.completed_at, "priorRun.completed_at");
    for (const c of candidates) {
      const cCompleted = parseStrictIsoUtc(c.completed_at, "candidate.completed_at");
      if (c.id === latestPrior.id && cCompleted > priorCompletedAtMs) {
        priorCompletedAtMs = cCompleted;
      }
    }
  } catch (error) {
    return { ok: false, code: "inconsistent-prior-run-history", reason: error.message };
  }

  if (approval.previous_run_id === undefined) {
    return {
      ok: false,
      code: "previous-run-id-required",
      reason: `Re-approval for tuple after terminal run ${latestPrior.id} must specify matching previous_run_id`,
    };
  }
  if (approval.previous_run_id !== latestPrior.id) {
    return {
      ok: false,
      code: "previous-run-id-mismatch",
      reason: `Approval previous_run_id (${approval.previous_run_id}) does not match latest terminal run (${latestPrior.id})`,
    };
  }
  if (!Number.isFinite(reviewSubmittedAtMs) || reviewSubmittedAtMs <= priorCompletedAtMs) {
    return {
      ok: false,
      code: "approval-predates-prior-run-completion",
      reason: `Re-approval review must be submitted strictly after prior terminal run ${latestPrior.id} completed`,
    };
  }

  return { ok: true, priorRun: latestPrior, priorCompletedAtMs };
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
  reviewSubmittedAtMs,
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

  const priorCheck = checkPriorTerminalReapproval({
    existingTuple,
    latestVisibleRun,
    approval,
    reviewSubmittedAtMs,
  });
  if (!priorCheck.ok) return priorCheck;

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
    terminal_conclusion: null,
    terminal_run_started_at: null,
    terminal_completed_at: null,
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
    known_run_attempt: null,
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
    latest_run_started_at: existingTuple?.latest_run_started_at ?? null,
    latest_run_completed_at: existingTuple?.latest_run_completed_at ?? null,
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
    priorRun: priorCheck.priorRun,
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
  if (identityVerified && runAttempt !== 1) {
    throw new Error(`Initial verified dispatch confirmation must record runAttempt=1 (got ${runAttempt})`);
  }

  const inv = ledger.invocations[invocationId];
  if (!inv) throw new Error(`Unknown invocation ${invocationId}`);
  if (!ledger.active_slot || ledger.active_slot.invocation_id !== invocationId) {
    throw new Error(`Invocation ${invocationId} does not hold active_slot`);
  }

  const next = structuredClone(ledger);
  const nextStatus = identityVerified ? "dispatched-known-run" : "dispatch-uncertain";
  const reason = identityVerified ? null : sanitizeBoundedReason(identityError ?? "dispatched-run-identity-unverified");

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
  consumed.known_run_attempt = runAttempt;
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
  const boundedReason = sanitizeBoundedReason(reason);
  if (boundedReason.length === 0) throw new Error("Uncertain dispatch requires a reason");

  const inv = ledger.invocations[invocationId];
  if (!inv) throw new Error(`Unknown invocation ${invocationId}`);
  if (!ledger.active_slot || ledger.active_slot.invocation_id !== invocationId) {
    throw new Error(`Invocation ${invocationId} does not hold active_slot`);
  }

  const next = structuredClone(ledger);
  next.active_slot.status = "dispatch-uncertain";
  next.active_slot.post_started_at = postStartedAt;
  next.active_slot.post_finished_at = postFinishedAt;
  next.active_slot.unresolved_reason = boundedReason;

  const nextInv = next.invocations[invocationId];
  nextInv.status = "dispatch-uncertain";
  nextInv.post_window = { started_at: postStartedAt, finished_at: postFinishedAt };
  nextInv.unresolved_reason = boundedReason;
  nextInv.audit_notes.push({
    at: now,
    event: "dispatch-uncertain",
    reason: boundedReason,
    candidate_run_ids: [...candidateRunIds],
    candidate_count: candidateRunIds.length,
    attribution: "unattributed-manual-recovery-required",
  });

  const tupleEntry = next.tuples[nextInv.tuple_key];
  tupleEntry.status = "dispatch-uncertain";
  tupleEntry.unresolved_reason = boundedReason;

  const consumed = next.consumed_reviews[String(nextInv.review_id)];
  consumed.dispatch_status = "dispatch-uncertain";
  consumed.unresolved_reason = boundedReason;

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
    reason: sanitizeBoundedReason(reason),
    candidate_run_ids: [...candidateRunIds],
    candidate_count: candidateRunIds.length,
  });
  return validateLedger(next, policy);
}
