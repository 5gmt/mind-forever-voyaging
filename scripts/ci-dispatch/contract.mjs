import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { classifyPaths } from "../ci-scope.mjs";
import { isSha } from "../ci-reviewed-ref.mjs";

export const POLICY_SCHEMA = "ci-dispatch-policy-v1";
export const APPROVAL_SCHEMA = "ci-dispatch-approval-v1";
export const CANCELLATION_SCHEMA = "ci-dispatch-approval-cancel-v1";
export const APPROVAL_DECISION = "authorize-full-once";
export const CANCELLATION_DECISION = "revoke-approval";
export const APPROVAL_MARKER_START = "<!-- amfv-ci-approval:v1";
export const CANCELLATION_MARKER_START = "<!-- amfv-ci-approval-cancel:v1";
export const MARKER_END = "-->";
export const EXPECTED_MODE = "full-no-evidence-v1";
export const EXPECTED_API_BASE_URL = "https://api.github.com";
export const EXPECTED_API_VERSION = "2026-03-10";

const MAX_APPROVAL_JSON_BYTES = 8192;
const MAX_POLICY_JSON_BYTES = 32768;
const MAX_JSON_DEPTH = 16;
const SHA256_RE = /^[0-9a-f]{64}$/;
const COMMAND_RE = /^\/amfv full run review=([1-9][0-9]{0,18}) digest=([0-9a-f]{64})$/;
const ISO_UTC_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const POLICY_KEYS = new Set([
  "schema",
  "repository",
  "repository_id",
  "target_branch",
  "workflow_path",
  "state_branch",
  "state_file",
  "api_base_url",
  "api_version",
  "mode",
  "save_evidence",
  "max_approval_age_hours",
  "max_dispatches_per_approval",
  "max_concurrent_auto_full_runs",
  "max_cas_attempts",
  "max_reconcile_seconds",
  "allowed_review_states",
  "allowed_author_associations",
  "allowed_repository_permissions",
  "excluded_paths",
]);

const APPROVAL_REQUIRED_KEYS = [
  "schema",
  "decision",
  "repository_id",
  "pr",
  "head",
  "base",
  "base_ref",
  "mode",
  "policy_digest",
  "expires_at",
  "evidence_required",
  "max_dispatches",
];
const APPROVAL_ALLOWED_KEYS = new Set([...APPROVAL_REQUIRED_KEYS, "previous_run_id"]);

const CANCELLATION_REQUIRED_KEYS = [
  "schema",
  "decision",
  "repository_id",
  "pr",
  "target_review_id",
];
const CANCELLATION_ALLOWED_KEYS = new Set([...CANCELLATION_REQUIRED_KEYS, "reason"]);

export function sha256Hex(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), "utf8");
  return createHash("sha256").update(buf).digest("hex");
}

export function isSha256(value) {
  return typeof value === "string" && SHA256_RE.test(value);
}

export function isPositiveSafeInteger(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
}

export function isNonEmptyAsciiString(value, maxLength = 256) {
  if (typeof value !== "string" || value.length === 0 || value.length > maxLength) return false;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code > 0x7e) return false;
  }
  return true;
}

/**
 * Strict RFC 8259 JSON parser that rejects duplicate object keys (including
 * Unicode-escaped duplicates), prototype-pollution keys, excess depth, and
 * trailing tokens.
 */
export function parseStrictJson(text, { maxBytes = MAX_POLICY_JSON_BYTES, maxDepth = MAX_JSON_DEPTH } = {}) {
  if (typeof text !== "string") throw new Error("JSON input must be a string");
  if (Buffer.byteLength(text, "utf8") > maxBytes) {
    throw new Error(`JSON payload exceeds maximum size of ${maxBytes} bytes`);
  }

  let i = 0;
  const len = text.length;

  function skipWs() {
    while (i < len) {
      const ch = text.charCodeAt(i);
      if (ch === 0x20 || ch === 0x09 || ch === 0x0a || ch === 0x0d) {
        i++;
      } else {
        break;
      }
    }
  }

  function parseString() {
    if (text[i] !== "\"") throw new Error(`Expected string at offset ${i}`);
    const start = i;
    i++;
    while (i < len) {
      const ch = text.charCodeAt(i);
      if (ch === 0x22) { // "
        i++;
        return JSON.parse(text.slice(start, i));
      }
      if (ch < 0x20) throw new Error(`Unescaped control character in string at offset ${i}`);
      if (ch === 0x5c) { // \
        i++;
        if (i >= len) throw new Error("Unterminated escape sequence in JSON string");
        const esc = text[i];
        if (esc === "u") {
          const hex = text.slice(i + 1, i + 5);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
            throw new Error(`Invalid Unicode escape at offset ${i}`);
          }
          i += 5;
        } else if ("\"\\/bfnrt".includes(esc)) {
          i++;
        } else {
          throw new Error(`Invalid escape character \\${esc} at offset ${i}`);
        }
      } else {
        i++;
      }
    }
    throw new Error("Unterminated JSON string");
  }

  function parseNumber() {
    const slice = text.slice(i);
    const match = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/.exec(slice);
    if (!match) throw new Error(`Invalid number at offset ${i}`);
    i += match[0].length;
    const num = Number(match[0]);
    if (!Number.isFinite(num)) throw new Error(`Non-finite number at offset ${i}`);
    return num;
  }

  function parseValue(depth) {
    if (depth > maxDepth) throw new Error(`JSON nesting exceeds max depth ${maxDepth}`);
    skipWs();
    if (i >= len) throw new Error("Unexpected end of JSON input");
    const ch = text[i];
    if (ch === "{") return parseObject(depth + 1);
    if (ch === "[") return parseArray(depth + 1);
    if (ch === "\"") return parseString();
    if (ch === "t") {
      if (text.startsWith("true", i)) { i += 4; return true; }
      throw new Error(`Invalid token at offset ${i}`);
    }
    if (ch === "f") {
      if (text.startsWith("false", i)) { i += 5; return false; }
      throw new Error(`Invalid token at offset ${i}`);
    }
    if (ch === "n") {
      if (text.startsWith("null", i)) { i += 4; return null; }
      throw new Error(`Invalid token at offset ${i}`);
    }
    if (ch === "-" || (ch >= "0" && ch <= "9")) return parseNumber();
    throw new Error(`Unexpected token ${JSON.stringify(ch)} at offset ${i}`);
  }

  function parseArray(depth) {
    i++; // [
    const arr = [];
    skipWs();
    if (text[i] === "]") { i++; return arr; }
    while (true) {
      arr.push(parseValue(depth));
      skipWs();
      if (text[i] === ",") { i++; continue; }
      if (text[i] === "]") { i++; return arr; }
      throw new Error(`Expected ',' or ']' in array at offset ${i}`);
    }
  }

  function parseObject(depth) {
    i++; // {
    const obj = {};
    const seen = new Set();
    skipWs();
    if (text[i] === "}") { i++; return obj; }
    while (true) {
      skipWs();
      if (text[i] !== "\"") throw new Error(`Expected object key at offset ${i}`);
      const key = parseString();
      if (FORBIDDEN_KEYS.has(key)) throw new Error(`Forbidden JSON object key: ${key}`);
      if (seen.has(key)) throw new Error(`Duplicate JSON object key: ${key}`);
      seen.add(key);
      skipWs();
      if (text[i] !== ":") throw new Error(`Expected ':' after key ${JSON.stringify(key)} at offset ${i}`);
      i++;
      obj[key] = parseValue(depth);
      skipWs();
      if (text[i] === ",") { i++; continue; }
      if (text[i] === "}") { i++; return obj; }
      throw new Error(`Expected ',' or '}' in object at offset ${i}`);
    }
  }

  const value = parseValue(0);
  skipWs();
  if (i !== len) throw new Error(`Unexpected trailing JSON content at offset ${i}`);
  return value;
}

export function parseStrictJsonObject(text, options) {
  const value = parseStrictJson(text, options);
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Expected a JSON object");
  }
  return value;
}

export function parseStrictIsoUtc(value, label = "timestamp") {
  if (typeof value !== "string") throw new Error(`${label} must be an ISO-8601 UTC string`);
  const match = ISO_UTC_RE.exec(value);
  if (!match) throw new Error(`${label} must match YYYY-MM-DDTHH:MM:SS(.sss)Z`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const ms = match[7] ? Number(match[7].padEnd(3, "0")) : 0;
  const epochMs = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  const d = new Date(epochMs);
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() + 1 !== month ||
    d.getUTCDate() !== day ||
    d.getUTCHours() !== hour ||
    d.getUTCMinutes() !== minute ||
    d.getUTCSeconds() !== second ||
    d.getUTCMilliseconds() !== ms
  ) {
    throw new Error(`${label} is not a valid calendar UTC timestamp`);
  }
  return epochMs;
}

function assertExactKeys(obj, requiredKeys, allowedKeys, label) {
  const keys = Object.keys(obj);
  for (const key of keys) {
    if (!allowedKeys.has(key)) throw new Error(`Unexpected key ${JSON.stringify(key)} in ${label}`);
  }
  for (const key of requiredKeys) {
    if (!Object.prototype.hasOwnProperty.call(obj, key)) {
      throw new Error(`Missing required key ${JSON.stringify(key)} in ${label}`);
    }
  }
}

export function computePolicyDigest(rawPolicyBytes) {
  const buf = Buffer.isBuffer(rawPolicyBytes) ? rawPolicyBytes : Buffer.from(rawPolicyBytes, "utf8");
  return sha256Hex(buf);
}

export function computeReviewBodyDigest(body) {
  if (typeof body !== "string") throw new Error("Review body must be a string");
  return sha256Hex(Buffer.from(body, "utf8"));
}

export function parsePolicyBytes(rawBytes) {
  const buf = Buffer.isBuffer(rawBytes) ? rawBytes : Buffer.from(rawBytes, "utf8");
  const digest = computePolicyDigest(buf);
  const policy = parseStrictJsonObject(buf.toString("utf8"), { maxBytes: MAX_POLICY_JSON_BYTES });
  assertExactKeys(policy, [...POLICY_KEYS], POLICY_KEYS, "policy");

  if (policy.schema !== POLICY_SCHEMA) throw new Error(`Unsupported policy schema: ${policy.schema}`);
  if (typeof policy.repository !== "string" || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(policy.repository)) {
    throw new Error("Invalid policy repository");
  }
  if (!isPositiveSafeInteger(policy.repository_id)) throw new Error("Invalid policy repository_id");
  if (!isNonEmptyAsciiString(policy.target_branch, 128) || policy.target_branch.includes("..")) {
    throw new Error("Invalid policy target_branch");
  }
  if (policy.workflow_path !== ".github/workflows/ci.yml") {
    throw new Error(`Unsupported policy workflow_path: ${policy.workflow_path}`);
  }
  if (typeof policy.state_branch !== "string" || !/^[a-z0-9][a-z0-9/_-]{0,63}$/.test(policy.state_branch) || policy.state_branch.includes("..")) {
    throw new Error("Invalid policy state_branch");
  }
  if (typeof policy.state_file !== "string" || !/^[a-z0-9][a-z0-9._-]{0,63}\.json$/.test(policy.state_file)) {
    throw new Error("Invalid policy state_file");
  }
  if (policy.api_base_url !== EXPECTED_API_BASE_URL) {
    throw new Error(`Unsupported policy api_base_url: ${policy.api_base_url}`);
  }
  if (policy.api_version !== EXPECTED_API_VERSION) {
    throw new Error(`Unsupported policy api_version: ${policy.api_version}`);
  }
  if (policy.mode !== EXPECTED_MODE) throw new Error(`Unsupported policy mode: ${policy.mode}`);
  if (policy.save_evidence !== false) throw new Error("C1 policy requires save_evidence=false");
  if (!isPositiveSafeInteger(policy.max_approval_age_hours) || policy.max_approval_age_hours > 24) {
    throw new Error("policy max_approval_age_hours must be an integer between 1 and 24");
  }
  if (policy.max_dispatches_per_approval !== 1) throw new Error("C1 policy requires max_dispatches_per_approval=1");
  if (policy.max_concurrent_auto_full_runs !== 1) throw new Error("C1 policy requires max_concurrent_auto_full_runs=1");
  if (!isPositiveSafeInteger(policy.max_cas_attempts) || policy.max_cas_attempts > 10) {
    throw new Error("policy max_cas_attempts must be an integer between 1 and 10");
  }
  if (!isPositiveSafeInteger(policy.max_reconcile_seconds) || policy.max_reconcile_seconds > 300) {
    throw new Error("policy max_reconcile_seconds must be an integer between 1 and 300");
  }

  const assertStringList = (arr, allowed, name) => {
    if (!Array.isArray(arr) || arr.length === 0) throw new Error(`policy ${name} must be a non-empty array`);
    const seen = new Set();
    for (const item of arr) {
      if (typeof item !== "string" || (allowed && !allowed.has(item)) || seen.has(item)) {
        throw new Error(`Invalid item ${JSON.stringify(item)} in policy ${name}`);
      }
      seen.add(item);
    }
  };
  assertStringList(policy.allowed_review_states, new Set(["COMMENTED", "APPROVED"]), "allowed_review_states");
  assertStringList(policy.allowed_author_associations, new Set(["OWNER", "MEMBER", "COLLABORATOR"]), "allowed_author_associations");
  assertStringList(policy.allowed_repository_permissions, new Set(["admin", "maintain", "write"]), "allowed_repository_permissions");
  assertStringList(policy.excluded_paths, null, "excluded_paths");
  for (const pattern of policy.excluded_paths) {
    if (!isNonEmptyAsciiString(pattern, 256) || pattern.startsWith("/") || pattern.includes("\\") || pattern.includes("..")) {
      throw new Error(`Invalid excluded_paths pattern: ${pattern}`);
    }
  }

  return { policy, policyDigest: digest };
}

export function loadPolicyFromFile(filePath = new URL("../../.github/ci-dispatch-policy.json", import.meta.url)) {
  const rawBytes = readFileSync(filePath);
  return parsePolicyBytes(rawBytes);
}

/**
 * Extracts dedicated marker blocks from a review body while ignoring anything
 * inside Markdown fenced code blocks or blockquotes. Rejects malformed or
 * unclosed markers outside code fences/blockquotes.
 */
function extractMarkerBlocks(body, { targetKind = null } = {}) {
  if (typeof body !== "string") throw new Error("Review body must be a string");
  const lines = body.split("\n");
  const blocks = [];
  let inFence = null; // { char, length }
  let active = null; // { kind, lines }

  for (let idx = 0; idx < lines.length; idx++) {
    const rawLine = lines[idx].endsWith("\r") ? lines[idx].slice(0, -1) : lines[idx];

    if (active) {
      if (/^ {0,3}-->$/.test(rawLine)) {
        blocks.push({ kind: active.kind, content: active.lines.join("\n") });
        active = null;
        continue;
      }
      if (rawLine.includes(APPROVAL_MARKER_START) || rawLine.includes(CANCELLATION_MARKER_START)) {
        if (!targetKind || active.kind === targetKind || rawLine.includes(CANCELLATION_MARKER_START)) {
          throw new Error(`Nested or unclosed marker at line ${idx + 1}`);
        }
        active = null;
        continue;
      }
      active.lines.push(rawLine);
      continue;
    }

    if (inFence) {
      const closeMatch = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(rawLine);
      if (closeMatch && closeMatch[1][0] === inFence.char && closeMatch[1].length >= inFence.length) {
        inFence = null;
      }
      continue;
    }

    const fenceOpen = /^ {0,3}(`{3,}|~{3,})/.exec(rawLine);
    if (fenceOpen) {
      inFence = { char: fenceOpen[1][0], length: fenceOpen[1].length };
      continue;
    }

    // Ignore Markdown blockquotes so quoted approvals are never treated as live.
    if (/^ {0,3}>/.test(rawLine)) continue;

    if (/^ {0,3}<!-- amfv-ci-approval:v1$/.test(rawLine)) {
      active = { kind: "approval", lines: [] };
      continue;
    }
    if (/^ {0,3}<!-- amfv-ci-approval-cancel:v1$/.test(rawLine)) {
      active = { kind: "cancellation", lines: [] };
      continue;
    }

    const hasApprovalMarker = rawLine.includes(APPROVAL_MARKER_START);
    const hasCancelMarker = rawLine.includes(CANCELLATION_MARKER_START);
    if (hasCancelMarker || (hasApprovalMarker && targetKind !== "cancellation")) {
      throw new Error(`Malformed marker line at line ${idx + 1}`);
    }
  }

  if (active && (!targetKind || active.kind === targetKind)) {
    throw new Error(`Unclosed ${active.kind} marker block`);
  }
  return blocks;
}

export function parseApprovalReviewBody(body) {
  let blocks;
  try {
    blocks = extractMarkerBlocks(body);
  } catch (error) {
    return { ok: false, code: "malformed-marker", reason: error.message };
  }
  const approvals = blocks.filter(b => b.kind === "approval");
  const cancellations = blocks.filter(b => b.kind === "cancellation");
  if (cancellations.length > 0) {
    return { ok: false, code: "conflicting-cancellation-marker", reason: "Review body cannot mix approval and cancellation markers" };
  }
  if (approvals.length === 0) {
    return { ok: false, code: "missing-approval-marker", reason: "Review body does not contain an approval marker block" };
  }
  if (approvals.length > 1) {
    return { ok: false, code: "multiple-approval-markers", reason: "Review body must contain exactly one approval marker block" };
  }

  let data;
  try {
    data = parseStrictJsonObject(approvals[0].content, { maxBytes: MAX_APPROVAL_JSON_BYTES });
    assertExactKeys(data, APPROVAL_REQUIRED_KEYS, APPROVAL_ALLOWED_KEYS, "approval");
  } catch (error) {
    return { ok: false, code: "invalid-approval-json", reason: error.message };
  }

  if (data.schema !== APPROVAL_SCHEMA) {
    return { ok: false, code: "invalid-approval-schema", reason: `Unsupported approval schema: ${data.schema}` };
  }
  if (data.decision !== APPROVAL_DECISION) {
    return { ok: false, code: "invalid-approval-decision", reason: `Unsupported approval decision: ${data.decision}` };
  }
  if (!isPositiveSafeInteger(data.repository_id)) {
    return { ok: false, code: "invalid-approval-field", reason: "repository_id must be a positive integer" };
  }
  if (!isPositiveSafeInteger(data.pr)) {
    return { ok: false, code: "invalid-approval-field", reason: "pr must be a positive integer" };
  }
  if (!isSha(data.head) || !isSha(data.base)) {
    return { ok: false, code: "invalid-approval-field", reason: "head and base must be full 40-character lowercase SHAs" };
  }
  if (!isNonEmptyAsciiString(data.base_ref, 128)) {
    return { ok: false, code: "invalid-approval-field", reason: "base_ref must be a non-empty ASCII string" };
  }
  if (data.mode !== EXPECTED_MODE) {
    return { ok: false, code: "invalid-approval-mode", reason: `Unsupported mode: ${data.mode}` };
  }
  if (!isSha256(data.policy_digest)) {
    return { ok: false, code: "invalid-approval-field", reason: "policy_digest must be a 64-character lowercase SHA-256 hex string" };
  }
  let expiresAtMs;
  try {
    expiresAtMs = parseStrictIsoUtc(data.expires_at, "expires_at");
  } catch (error) {
    return { ok: false, code: "invalid-approval-expiry", reason: error.message };
  }
  if (data.evidence_required !== false) {
    return { ok: false, code: "evidence-required-unsupported", reason: "evidence_required must be false for C1" };
  }
  if (data.max_dispatches !== 1) {
    return { ok: false, code: "invalid-max-dispatches", reason: "max_dispatches must be 1" };
  }
  if (Object.prototype.hasOwnProperty.call(data, "previous_run_id") && !isPositiveSafeInteger(data.previous_run_id)) {
    return { ok: false, code: "invalid-previous-run-id", reason: "previous_run_id must be a positive integer when present" };
  }

  return {
    ok: true,
    approval: data,
    expiresAtMs,
    bodyDigest: computeReviewBodyDigest(body),
  };
}

export function parseCancellationReviewBody(body) {
  let blocks;
  try {
    blocks = extractMarkerBlocks(body, { targetKind: "cancellation" });
  } catch (error) {
    return { ok: false, present: true, code: "malformed-marker", reason: error.message };
  }
  const cancellations = blocks.filter(b => b.kind === "cancellation");
  if (cancellations.length === 0) {
    return { ok: true, present: false, cancellations: [] };
  }
  if (blocks.some(b => b.kind === "approval")) {
    return { ok: false, present: true, code: "conflicting-markers", reason: "Review body mixes cancellation and approval markers" };
  }

  const parsed = [];
  for (const block of cancellations) {
    let data;
    try {
      data = parseStrictJsonObject(block.content, { maxBytes: MAX_APPROVAL_JSON_BYTES });
      assertExactKeys(data, CANCELLATION_REQUIRED_KEYS, CANCELLATION_ALLOWED_KEYS, "cancellation");
    } catch (error) {
      return { ok: false, present: true, code: "invalid-cancellation-json", reason: error.message };
    }
    if (data.schema !== CANCELLATION_SCHEMA || data.decision !== CANCELLATION_DECISION) {
      return { ok: false, present: true, code: "invalid-cancellation-schema", reason: "Invalid cancellation schema or decision" };
    }
    if (!isPositiveSafeInteger(data.repository_id) || !isPositiveSafeInteger(data.pr) || !isPositiveSafeInteger(data.target_review_id)) {
      return { ok: false, present: true, code: "invalid-cancellation-field", reason: "Cancellation IDs must be positive integers" };
    }
    if (Object.prototype.hasOwnProperty.call(data, "reason")) {
      if (typeof data.reason !== "string" || data.reason.length === 0 || data.reason.length > 500) {
        return { ok: false, present: true, code: "invalid-cancellation-reason", reason: "Cancellation reason must be a bounded non-empty string" };
      }
    }
    parsed.push(data);
  }
  return { ok: true, present: true, cancellations: parsed };
}

export function parseDispatchComment(event) {
  if (!event || typeof event !== "object") {
    return { ok: false, code: "invalid-event", reason: "Event payload is missing" };
  }
  if (event.action !== "created") {
    return { ok: false, code: "non-created-comment", reason: `Only created issue_comment events are accepted (got ${String(event.action)})` };
  }
  if (!event.issue?.pull_request) {
    return { ok: false, code: "not-a-pull-request", reason: "Comment is not on a pull request" };
  }
  const prNumber = event.issue.number;
  if (!isPositiveSafeInteger(prNumber)) {
    return { ok: false, code: "invalid-pr-number", reason: "Pull request number is missing or invalid" };
  }
  const commentId = event.comment?.id;
  if (!isPositiveSafeInteger(commentId)) {
    return { ok: false, code: "invalid-comment-id", reason: "Comment ID is missing or invalid" };
  }
  const body = event.comment?.body;
  if (typeof body !== "string") {
    return { ok: false, code: "missing-comment-body", reason: "Comment body is missing" };
  }
  const match = COMMAND_RE.exec(body);
  if (!match) {
    return { ok: false, code: "invalid-command-syntax", reason: "Comment body must exactly match '/amfv full run review=<decimal-id> digest=<64-lowercase-hex>'" };
  }
  const reviewId = Number(match[1]);
  if (!isPositiveSafeInteger(reviewId) || String(reviewId) !== match[1]) {
    return { ok: false, code: "invalid-review-id", reason: "Review ID is out of safe integer range" };
  }
  let createdAtMs;
  try {
    createdAtMs = parseStrictIsoUtc(event.comment.created_at, "comment.created_at");
  } catch (error) {
    return { ok: false, code: "invalid-comment-timestamp", reason: error.message };
  }
  return {
    ok: true,
    prNumber,
    commentId,
    reviewId,
    digest: match[2],
    createdAt: event.comment.created_at,
    createdAtMs,
    authorLogin: event.comment?.user?.login ?? null,
    authorAssociation: event.comment?.author_association ?? null,
  };
}

function escapeRegExp(str) {
  return str.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
}

function compileGlobPattern(pattern) {
  let out = "^";
  let idx = 0;
  while (idx < pattern.length) {
    if (pattern.startsWith("/**", idx)) {
      out += "(?:/.*)?";
      idx += 3;
    } else if (pattern.startsWith("**/", idx)) {
      out += "(?:.*/)?";
      idx += 3;
    } else if (pattern.startsWith("**", idx)) {
      out += ".*";
      idx += 2;
    } else if (pattern[idx] === "*") {
      out += "[^/]*";
      idx += 1;
    } else {
      out += escapeRegExp(pattern[idx]);
      idx += 1;
    }
  }
  out += "$";
  return new RegExp(out);
}

export function isValidRepoRelativePath(path) {
  if (typeof path !== "string" || path.length === 0 || path.length > 1024) return false;
  if (path.startsWith("/") || path.endsWith("/") || path.includes("\\") || path.includes("\0")) return false;
  if (path.includes("//")) return false;
  for (let i = 0; i < path.length; i++) {
    const code = path.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return false;
  }
  const segments = path.split("/");
  return segments.every(seg => seg.length > 0 && seg !== "." && seg !== "..");
}

export function matchExcludedPath(filePath, excludedPatterns) {
  if (!isValidRepoRelativePath(filePath)) return true;
  for (const pattern of excludedPatterns) {
    if (compileGlobPattern(pattern).test(filePath)) return true;
  }
  return false;
}

const REGULAR_FILE_MODES = new Set(["100644", "100755"]);
const SUPPORTED_TREE_MODES = new Set(["040000", "100644", "100755", "120000", "160000"]);
const SUPPORTED_DIFF_STATUSES = new Set(["added", "removed", "modified", "typechange"]);
const SUPPORTED_REST_FILE_STATUSES = new Set(["added", "modified", "removed", "renamed", "changed"]);
const ZERO_MODE = "000000";

export function sanitizeBoundedReason(text, maxLen = 240) {
  const raw = typeof text === "string" ? text : String(text ?? "");
  const cleaned = raw.replace(/[\r\n\t]+/g, " ").replace(/[^\x20-\x7e]/g, "?").trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, Math.max(0, maxLen - 3))}...`;
}

function indexImmutableTree(entries, label) {
  if (!Array.isArray(entries)) {
    return { ok: false, code: "invalid-tree", reason: `${label} tree entries must be an array` };
  }
  const map = new Map();
  for (const item of entries) {
    if (!item || typeof item !== "object") {
      return { ok: false, code: "invalid-tree-entry", reason: `${label} tree contains malformed entry` };
    }
    if (item.mode === "040000") {
      if (item.type !== "tree") {
        return { ok: false, code: "invalid-tree-entry", reason: `${label} tree mode 040000 has non-tree type ${String(item.type)}` };
      }
      continue;
    }
    if (!isValidRepoRelativePath(item.path)) {
      return { ok: false, code: "invalid-diff-path", reason: `Invalid path in ${label} tree: ${String(item.path)}` };
    }
    if (!SUPPORTED_TREE_MODES.has(item.mode)) {
      return { ok: false, code: "unsupported-file-mode", reason: `Unsupported mode ${String(item.mode)} for ${item.path}` };
    }
    const expectedType = item.mode === "160000" ? "commit" : "blob";
    if (item.type !== expectedType) {
      return {
        ok: false,
        code: "invalid-tree-entry",
        reason: `Mode ${item.mode} for ${item.path} expects type ${expectedType} (got ${String(item.type)})`,
      };
    }
    if (!isSha(item.sha)) {
      return { ok: false, code: "invalid-tree-entry", reason: `Invalid SHA for ${item.path} in ${label} tree` };
    }
    if (map.has(item.path)) {
      return { ok: false, code: "duplicate-diff-path", reason: `Duplicate path ${item.path} in ${label} tree` };
    }
    map.set(item.path, { path: item.path, mode: item.mode, type: item.type, sha: item.sha });
  }
  return { ok: true, map };
}

/**
 * Computes a complete, immutable, rename-uncollapsed diff between two Git tree
 * snapshots for fixed (baseSha, headSha). Fails closed on truncation, duplicate
 * paths, or unknown Git modes/types. Never checks out or executes PR code.
 */
export function diffImmutableGitTrees({
  baseSha,
  headSha,
  baseTree,
  headTree,
  baseTruncated,
  headTruncated,
}) {
  if (!isSha(baseSha) || !isSha(headSha)) {
    return { ok: false, complete: false, code: "invalid-diff-shas", reason: "Immutable tree diff requires valid baseSha and headSha" };
  }
  if (baseTruncated !== false || headTruncated !== false) {
    return {
      ok: false,
      complete: false,
      code: "truncated-tree",
      reason: "Git tree listing truncated flag must be explicitly false; refusing incomplete or unverified diff",
    };
  }
  const baseIdx = indexImmutableTree(baseTree, "base");
  if (!baseIdx.ok) return { ...baseIdx, complete: false };
  const headIdx = indexImmutableTree(headTree, "head");
  if (!headIdx.ok) return { ...headIdx, complete: false };

  const allPaths = [...new Set([...baseIdx.map.keys(), ...headIdx.map.keys()])].sort();
  const entries = [];
  for (const path of allPaths) {
    const b = baseIdx.map.get(path) ?? null;
    const h = headIdx.map.get(path) ?? null;
    if (!b && h) {
      entries.push({ path, status: "added", oldMode: ZERO_MODE, newMode: h.mode, oldSha: null, newSha: h.sha });
    } else if (b && !h) {
      entries.push({ path, status: "removed", oldMode: b.mode, newMode: ZERO_MODE, oldSha: b.sha, newSha: null });
    } else if (b && h && (b.sha !== h.sha || b.mode !== h.mode || b.type !== h.type)) {
      const typeChanged = (REGULAR_FILE_MODES.has(b.mode) !== REGULAR_FILE_MODES.has(h.mode)) || b.type !== h.type;
      entries.push({
        path,
        status: typeChanged ? "typechange" : "modified",
        oldMode: b.mode,
        newMode: h.mode,
        oldSha: b.sha,
        newSha: h.sha,
      });
    }
  }

  return {
    ok: true,
    complete: true,
    source: "immutable-git-trees",
    baseSha,
    headSha,
    entries,
  };
}

/**
 * Parses `git diff-tree -r --raw --no-renames -z <baseSha> <headSha>` output
 * into the canonical immutable diff structure without checking out PR code.
 */
export function parseRawGitDiffTreeZ({ baseSha, headSha, rawOutput }) {
  if (!isSha(baseSha) || !isSha(headSha)) {
    return { ok: false, complete: false, code: "invalid-diff-shas", reason: "Raw git diff requires valid baseSha and headSha" };
  }
  if (typeof rawOutput !== "string") {
    return { ok: false, complete: false, code: "invalid-raw-diff", reason: "Raw git diff output must be a string" };
  }
  if (rawOutput.length === 0) {
    return { ok: true, complete: true, source: "git-diff-tree-raw-z", baseSha, headSha, entries: [] };
  }
  if (!rawOutput.endsWith("\0")) {
    return { ok: false, complete: false, code: "truncated-raw-diff", reason: "Raw git diff output is not NUL-terminated" };
  }
  const tokens = rawOutput.slice(0, -1).split("\0");
  if (tokens.length % 2 !== 0) {
    return { ok: false, complete: false, code: "malformed-raw-diff", reason: "Raw git diff has unbalanced header/path records" };
  }

  const seenPaths = new Set();
  const entries = [];
  const statusMap = { A: "added", D: "removed", M: "modified", T: "typechange" };
  for (let i = 0; i < tokens.length; i += 2) {
    const header = tokens[i];
    const path = tokens[i + 1];
    const match = /^:([0-7]{6}) ([0-7]{6}) ([0-9a-f]{40}) ([0-9a-f]{40}) ([ADMT])$/.exec(header);
    if (!match) {
      return { ok: false, complete: false, code: "malformed-raw-diff", reason: `Unsupported raw diff header: ${sanitizeBoundedReason(header, 80)}` };
    }
    const [, oldMode, newMode, oldShaRaw, newShaRaw, statusCode] = match;
    if (!isValidRepoRelativePath(path)) {
      return { ok: false, complete: false, code: "invalid-diff-path", reason: `Invalid path in raw diff: ${sanitizeBoundedReason(path, 80)}` };
    }
    if (seenPaths.has(path)) {
      return { ok: false, complete: false, code: "duplicate-diff-path", reason: `Duplicate path in raw diff: ${path}` };
    }
    seenPaths.add(path);
    const oldSha = /^0{40}$/.test(oldShaRaw) ? null : oldShaRaw;
    const newSha = /^0{40}$/.test(newShaRaw) ? null : newShaRaw;
    entries.push({
      path,
      status: statusMap[statusCode],
      oldMode,
      newMode,
      oldSha,
      newSha,
    });
  }

  return {
    ok: true,
    complete: true,
    source: "git-diff-tree-raw-z",
    baseSha,
    headSha,
    entries,
  };
}

function validateFileModePair(entry) {
  const { path, status, oldMode, newMode } = entry;
  if (!SUPPORTED_DIFF_STATUSES.has(status)) {
    return { ok: false, code: "unsupported-diff-status", reason: `Unsupported diff status ${String(status)} for ${path}` };
  }
  const modes = [oldMode, newMode];
  if (modes.includes("120000")) {
    return { ok: false, code: "symlink-not-allowed", reason: `Symlink change is excluded from automatic dispatch: ${path}` };
  }
  if (modes.includes("160000")) {
    return { ok: false, code: "submodule-not-allowed", reason: `Gitlink/submodule change is excluded from automatic dispatch: ${path}` };
  }
  if (status === "added") {
    if (oldMode !== ZERO_MODE || !REGULAR_FILE_MODES.has(newMode)) {
      return { ok: false, code: "unsupported-file-mode", reason: `Added entry ${path} has non-regular mode (${oldMode} -> ${newMode})` };
    }
  } else if (status === "removed") {
    if (!REGULAR_FILE_MODES.has(oldMode) || newMode !== ZERO_MODE) {
      return { ok: false, code: "unsupported-file-mode", reason: `Removed entry ${path} has non-regular mode (${oldMode} -> ${newMode})` };
    }
  } else {
    if (!REGULAR_FILE_MODES.has(oldMode) || !REGULAR_FILE_MODES.has(newMode)) {
      return { ok: false, code: "unsupported-file-mode", reason: `Changed entry ${path} has non-regular mode (${oldMode} -> ${newMode})` };
    }
  }
  return { ok: true };
}

/**
 * Evaluates diff eligibility from immutable (baseSha, headSha) Git tree/diff
 * metadata (establishing exact old/new modes) and cross-checks real REST
 * /pulls/{pr}/files shapes against the immutable snapshot so a moving PR,
 * missing/mismatched SHA, contradictory status, or duplicate/missing entry
 * fails closed.
 */
export function evaluateChangedFilesEligibility({
  immutableDiff,
  baseSha,
  headSha,
  files = null,
  filesComplete = null,
  reportedChangedFiles = null,
  policy,
}) {
  if (!immutableDiff || typeof immutableDiff !== "object" || immutableDiff.ok === false || immutableDiff.complete !== true) {
    return {
      ok: false,
      code: immutableDiff?.code ?? "incomplete-diff",
      reason: immutableDiff?.reason ?? "Immutable head/base diff metadata is missing or incomplete",
    };
  }
  if (!isSha(baseSha) || !isSha(headSha) || immutableDiff.baseSha !== baseSha || immutableDiff.headSha !== headSha) {
    return {
      ok: false,
      code: "diff-sha-mismatch",
      reason: "Immutable diff base/head SHAs do not match reviewed PR base/head SHAs",
    };
  }
  if (!Array.isArray(immutableDiff.entries) || immutableDiff.entries.length === 0) {
    return { ok: false, code: "empty-diff", reason: "Immutable head/base diff contains no changed files" };
  }

  const immutableByPath = new Map();
  const excludedMatches = [];
  for (const entry of immutableDiff.entries) {
    if (!entry || typeof entry !== "object") {
      return { ok: false, code: "invalid-diff-entry", reason: "Malformed immutable diff entry" };
    }
    if (!isValidRepoRelativePath(entry.path)) {
      return { ok: false, code: "invalid-diff-path", reason: `Invalid file path in immutable diff: ${String(entry.path)}` };
    }
    if (immutableByPath.has(entry.path)) {
      return { ok: false, code: "duplicate-diff-path", reason: `Duplicate path in immutable diff: ${entry.path}` };
    }
    const modeCheck = validateFileModePair(entry);
    if (!modeCheck.ok) return modeCheck;
    if (entry.status !== "removed" && !isSha(entry.newSha)) {
      return { ok: false, code: "invalid-diff-entry", reason: `Missing valid newSha for ${entry.path}` };
    }
    if (entry.status !== "added" && !isSha(entry.oldSha)) {
      return { ok: false, code: "invalid-diff-entry", reason: `Missing valid oldSha for ${entry.path}` };
    }
    immutableByPath.set(entry.path, entry);
    if (matchExcludedPath(entry.path, policy.excluded_paths)) {
      excludedMatches.push(entry.path);
    }
  }

  // Cross-check real REST /pulls/{pr}/files snapshot when provided (actual REST shape has no mode field).
  if (files !== null) {
    if (filesComplete !== true || !Array.isArray(files) || files.length === 0) {
      return { ok: false, code: "incomplete-diff", reason: "PR REST changed files listing was incomplete or empty" };
    }
    if (!isPositiveSafeInteger(reportedChangedFiles) || reportedChangedFiles !== files.length) {
      return {
        ok: false,
        code: "diff-count-mismatch",
        reason: `PR changed_files (${String(reportedChangedFiles)}) does not match fetched REST file count (${files.length})`,
      };
    }
    const coveredPaths = new Set();
    const seenRestFilenames = new Set();
    const seenRenameSources = new Set();
    for (const restEntry of files) {
      if (!restEntry || typeof restEntry !== "object" || Array.isArray(restEntry)) {
        return { ok: false, code: "invalid-diff-entry", reason: "Malformed REST changed file entry" };
      }
      if (!SUPPORTED_REST_FILE_STATUSES.has(restEntry.status)) {
        return { ok: false, code: "unsupported-diff-status", reason: `Unsupported REST file status: ${String(restEntry.status)}` };
      }
      if (!isValidRepoRelativePath(restEntry.filename)) {
        return { ok: false, code: "invalid-diff-path", reason: `Invalid REST filename: ${String(restEntry.filename)}` };
      }
      if (!isSha(restEntry.sha)) {
        return {
          ok: false,
          code: "invalid-diff-sha",
          reason: `REST changed file ${restEntry.filename} is missing a valid blob SHA`,
        };
      }
      if (seenRestFilenames.has(restEntry.filename)) {
        return { ok: false, code: "duplicate-diff-path", reason: `Duplicate REST filename: ${restEntry.filename}` };
      }
      seenRestFilenames.add(restEntry.filename);

      const immTarget = immutableByPath.get(restEntry.filename);
      if (!immTarget) {
        return {
          ok: false,
          code: "diff-snapshot-mismatch",
          reason: `REST PR file ${restEntry.filename} is absent from immutable (${baseSha.slice(0, 7)}..${headSha.slice(0, 7)}) diff`,
        };
      }
      if (coveredPaths.has(restEntry.filename)) {
        return {
          ok: false,
          code: "duplicate-diff-path",
          reason: `REST PR file ${restEntry.filename} conflicts with another entry or rename endpoint`,
        };
      }

      if (restEntry.status === "renamed") {
        if (!isValidRepoRelativePath(restEntry.previous_filename) || restEntry.previous_filename === restEntry.filename) {
          return {
            ok: false,
            code: "invalid-diff-path",
            reason: `Renamed REST entry missing valid distinct previous_filename for ${restEntry.filename}`,
          };
        }
        if (seenRenameSources.has(restEntry.previous_filename) || coveredPaths.has(restEntry.previous_filename)) {
          return {
            ok: false,
            code: "duplicate-diff-path",
            reason: `Contradictory or duplicate rename endpoint: ${restEntry.previous_filename}`,
          };
        }
        const immOld = immutableByPath.get(restEntry.previous_filename);
        if (!immOld || immOld.status !== "removed") {
          return {
            ok: false,
            code: "diff-snapshot-mismatch",
            reason: `REST rename source ${restEntry.previous_filename} disagrees with immutable diff`,
          };
        }
        if (immTarget.status !== "added") {
          return {
            ok: false,
            code: "diff-status-mismatch",
            reason: `REST rename target ${restEntry.filename} disagrees with immutable status (${immTarget.status})`,
          };
        }
        if (immTarget.newSha !== restEntry.sha) {
          return {
            ok: false,
            code: "diff-snapshot-mismatch",
            reason: `REST renamed file ${restEntry.filename} blob SHA disagrees with immutable head tree`,
          };
        }
        seenRenameSources.add(restEntry.previous_filename);
        coveredPaths.add(restEntry.previous_filename);
        coveredPaths.add(restEntry.filename);
      } else {
        if (restEntry.previous_filename !== undefined && restEntry.previous_filename !== null) {
          return {
            ok: false,
            code: "diff-status-mismatch",
            reason: `Non-renamed REST entry ${restEntry.filename} (${restEntry.status}) unexpectedly carried previous_filename`,
          };
        }
        if (restEntry.status === "added") {
          if (immTarget.status !== "added") {
            return {
              ok: false,
              code: "diff-status-mismatch",
              reason: `REST status added for ${restEntry.filename} disagrees with immutable status ${immTarget.status}`,
            };
          }
          if (immTarget.newSha !== restEntry.sha) {
            return {
              ok: false,
              code: "diff-snapshot-mismatch",
              reason: `REST added file ${restEntry.filename} blob SHA disagrees with immutable head tree`,
            };
          }
        } else if (restEntry.status === "removed") {
          if (immTarget.status !== "removed") {
            return {
              ok: false,
              code: "diff-status-mismatch",
              reason: `REST status removed for ${restEntry.filename} disagrees with immutable status ${immTarget.status}`,
            };
          }
          if (immTarget.oldSha !== restEntry.sha) {
            return {
              ok: false,
              code: "diff-snapshot-mismatch",
              reason: `REST removed file ${restEntry.filename} blob SHA disagrees with immutable base tree`,
            };
          }
        } else {
          // "modified" or "changed" (e.g., regular-file mode 100644 <-> 100755 change)
          if (immTarget.status !== "modified") {
            return {
              ok: false,
              code: "diff-status-mismatch",
              reason: `REST status ${restEntry.status} for ${restEntry.filename} disagrees with immutable status ${immTarget.status}`,
            };
          }
          if (immTarget.newSha !== restEntry.sha) {
            return {
              ok: false,
              code: "diff-snapshot-mismatch",
              reason: `REST ${restEntry.status} file ${restEntry.filename} blob SHA disagrees with immutable head tree`,
            };
          }
        }
        coveredPaths.add(restEntry.filename);
      }
    }

    if (coveredPaths.size !== immutableByPath.size) {
      return {
        ok: false,
        code: "diff-snapshot-mismatch",
        reason: `REST PR files path set (${coveredPaths.size}) does not match immutable diff path set (${immutableByPath.size})`,
      };
    }
    for (const p of immutableByPath.keys()) {
      if (!coveredPaths.has(p)) {
        return {
          ok: false,
          code: "diff-snapshot-mismatch",
          reason: `Immutable diff path ${p} missing from REST PR files listing`,
        };
      }
    }
  }

  if (excludedMatches.length > 0) {
    return {
      ok: false,
      code: "excluded-path",
      reason: `PR modifies CI/control-excluded paths: ${[...new Set(excludedMatches)].join(", ")}`,
      excludedMatches: [...new Set(excludedMatches)],
    };
  }

  const allPaths = [...immutableByPath.keys()];
  const scope = classifyPaths(allPaths);
  if (scope !== "full") {
    return {
      ok: false,
      code: "scope-not-full",
      reason: `PR scope classified as ${scope}; automatic dispatch is restricted to full scope`,
      scope,
    };
  }

  return { ok: true, scope, paths: allPaths };
}

/**
 * Compact read-only verification of current target branch SHA, pull request
 * state/identity/refs, and live head branch ref SHA against the already
 * consumed tuple immediately before final ledger admission and POST.
 */
export function verifyCurrentPrSnapshot({
  policy,
  trustedDefaultSha,
  currentTargetSha,
  pullRequest,
  currentHeadBranchSha,
  expectedPrNumber,
  expectedHead,
  expectedBase,
  expectedHeadRef,
}) {
  if (!isSha(trustedDefaultSha) || !isSha(currentTargetSha) || trustedDefaultSha !== currentTargetSha) {
    return {
      ok: false,
      code: "stale-default-source",
      reason: "Controller default-branch SHA does not match current target branch SHA",
    };
  }
  if (currentTargetSha !== expectedBase) {
    return {
      ok: false,
      code: "target-branch-advanced",
      reason: "Current target branch SHA moved after consumption",
    };
  }
  if (!pullRequest || typeof pullRequest !== "object" || Array.isArray(pullRequest)) {
    return { ok: false, code: "missing-pull-request", reason: "Pull request metadata missing at final check" };
  }
  if (pullRequest.number !== expectedPrNumber) {
    return { ok: false, code: "pr-number-mismatch", reason: "PR metadata number mismatch at final check" };
  }
  if (
    pullRequest.base?.repo?.id !== policy.repository_id ||
    pullRequest.base?.repo?.full_name !== policy.repository
  ) {
    return { ok: false, code: "repository-mismatch", reason: "PR base repository mismatch at final check" };
  }
  if (
    pullRequest.head?.repo?.id !== policy.repository_id ||
    pullRequest.head?.repo?.full_name !== policy.repository
  ) {
    return { ok: false, code: "fork-pr-not-allowed", reason: "PR head repository mismatch at final check" };
  }
  if (pullRequest.state !== "open") {
    return { ok: false, code: "pr-not-open", reason: `PR is no longer open (state=${String(pullRequest.state)})` };
  }
  if (pullRequest.mergeable !== true) {
    return {
      ok: false,
      code: "pr-not-mergeable",
      reason: `PR mergeability is not confirmed true (mergeable=${String(pullRequest.mergeable)})`,
    };
  }
  if (pullRequest.base?.ref !== policy.target_branch) {
    return { ok: false, code: "target-branch-mismatch", reason: "PR base ref no longer matches target branch" };
  }
  if (pullRequest.base?.sha !== expectedBase) {
    return { ok: false, code: "base-sha-mismatch", reason: "PR base SHA moved after consumption" };
  }
  if (pullRequest.head?.sha !== expectedHead) {
    return { ok: false, code: "head-sha-moved", reason: "PR head SHA moved after consumption" };
  }
  if (pullRequest.head?.ref !== expectedHeadRef) {
    return { ok: false, code: "head-ref-moved", reason: "PR head branch ref changed after consumption" };
  }
  if (!isSha(currentHeadBranchSha) || currentHeadBranchSha !== expectedHead) {
    return {
      ok: false,
      code: "head-branch-ref-moved",
      reason: "Live PR head branch ref no longer points to approved head SHA",
    };
  }
  return { ok: true };
}

export function verifyApprovalAndRequest({
  policy,
  policyDigest,
  trustedDefaultSha,
  currentTargetSha,
  now,
  activationEnabledAt,
  commentEvent,
  commenterPermission,
  pullRequest,
  baseIncluded,
  reviews,
  reviewsComplete,
  reviewPermissionsByLogin,
  immutableDiff,
  files = null,
  filesComplete = null,
  workflowCancelInProgressFalse = true,
}) {
  const nowMs = typeof now === "number" ? now : parseStrictIsoUtc(now, "now");

  const parsedCommand = parseDispatchComment(commentEvent);
  if (!parsedCommand.ok) return parsedCommand;

  if (parsedCommand.createdAtMs > nowMs) {
    return {
      ok: false,
      code: "comment-in-future",
      reason: "Request comment created_at is after current clock time",
    };
  }

  if (!isSha(trustedDefaultSha) || !isSha(currentTargetSha) || trustedDefaultSha !== currentTargetSha) {
    return {
      ok: false,
      code: "stale-default-source",
      reason: "Controller default-branch SHA does not match current target branch SHA",
    };
  }

  if (activationEnabledAt !== undefined && activationEnabledAt !== null) {
    let enabledAtMs;
    try {
      enabledAtMs = parseStrictIsoUtc(activationEnabledAt, "activation.enabled_at");
    } catch (error) {
      return { ok: false, code: "invalid-activation-time", reason: error.message };
    }
    if (parsedCommand.createdAtMs < enabledAtMs) {
      return {
        ok: false,
        code: "comment-predates-activation",
        reason: "Request comment was created before current controller activation window",
      };
    }
  }

  if (
    !policy.allowed_author_associations.includes(parsedCommand.authorAssociation) ||
    !policy.allowed_repository_permissions.includes(commenterPermission)
  ) {
    return {
      ok: false,
      code: "commenter-not-authorized",
      reason: "Request commenter lacks required repository qualification",
    };
  }

  if (!pullRequest || typeof pullRequest !== "object") {
    return { ok: false, code: "missing-pull-request", reason: "Pull request metadata missing" };
  }
  if (pullRequest.number !== parsedCommand.prNumber) {
    return { ok: false, code: "pr-number-mismatch", reason: "PR metadata number does not match comment event" };
  }
  if (
    pullRequest.base?.repo?.id !== policy.repository_id ||
    pullRequest.base?.repo?.full_name !== policy.repository
  ) {
    return { ok: false, code: "repository-mismatch", reason: "Pull request base repository does not match policy" };
  }
  if (
    pullRequest.head?.repo?.id !== policy.repository_id ||
    pullRequest.head?.repo?.full_name !== policy.repository
  ) {
    return { ok: false, code: "fork-pr-not-allowed", reason: "Cross-repository / fork pull requests are not eligible" };
  }
  if (pullRequest.state !== "open") {
    return { ok: false, code: "pr-not-open", reason: `Pull request is not open (state=${String(pullRequest.state)})` };
  }
  if (pullRequest.mergeable !== true) {
    return { ok: false, code: "pr-not-mergeable", reason: `Pull request mergeability is not confirmed true (mergeable=${String(pullRequest.mergeable)})` };
  }
  if (pullRequest.base?.ref !== policy.target_branch) {
    return { ok: false, code: "target-branch-mismatch", reason: `PR target branch ${String(pullRequest.base?.ref)} does not match ${policy.target_branch}` };
  }
  if (!isSha(pullRequest.head?.sha) || !isSha(pullRequest.base?.sha)) {
    return { ok: false, code: "invalid-pr-shas", reason: "PR head or base SHA is invalid" };
  }
  if (pullRequest.base.sha !== currentTargetSha) {
    return { ok: false, code: "base-sha-mismatch", reason: "PR base SHA does not match current target branch SHA" };
  }
  if (baseIncluded !== true) {
    return { ok: false, code: "base-not-included", reason: "PR head does not include current target branch base" };
  }
  const headRef = pullRequest.head?.ref;
  if (!isNonEmptyAsciiString(headRef, 256) || headRef.startsWith("/") || headRef.includes("..") || /\s/.test(headRef)) {
    return { ok: false, code: "invalid-head-ref", reason: "PR head ref is missing or invalid" };
  }
  if (workflowCancelInProgressFalse !== true) {
    return { ok: false, code: "legacy-concurrency-config", reason: "Target workflow does not have cancel-in-progress: false" };
  }

  if (reviewsComplete !== true || !Array.isArray(reviews)) {
    return { ok: false, code: "incomplete-reviews", reason: "Pull request review list was incomplete" };
  }

  const targetReview = reviews.find(r => r && r.id === parsedCommand.reviewId);
  if (!targetReview) {
    return { ok: false, code: "approval-review-not-found", reason: `Review ${parsedCommand.reviewId} does not exist on PR #${pullRequest.number}` };
  }
  if (targetReview.pull_request_number !== undefined && targetReview.pull_request_number !== pullRequest.number) {
    return { ok: false, code: "review-pr-mismatch", reason: "Review belongs to a different PR" };
  }
  if (!policy.allowed_review_states.includes(targetReview.state)) {
    return { ok: false, code: "disallowed-review-state", reason: `Review state ${String(targetReview.state)} is not eligible` };
  }
  if (targetReview.commit_id !== pullRequest.head.sha) {
    return { ok: false, code: "review-commit-mismatch", reason: "Review native commit_id does not match current PR head SHA" };
  }
  const reviewerLogin = targetReview.user?.login ?? null;
  const reviewerPerm = reviewerLogin && reviewPermissionsByLogin ? reviewPermissionsByLogin[reviewerLogin] : null;
  if (
    !reviewerLogin ||
    !policy.allowed_author_associations.includes(targetReview.author_association) ||
    !policy.allowed_repository_permissions.includes(reviewerPerm)
  ) {
    return { ok: false, code: "reviewer-not-authorized", reason: "Approval review author lacks required repository qualification" };
  }

  let submittedAtMs;
  try {
    submittedAtMs = parseStrictIsoUtc(targetReview.submitted_at, "review.submitted_at");
  } catch (error) {
    return { ok: false, code: "invalid-review-submitted-at", reason: error.message };
  }
  if (submittedAtMs > parsedCommand.createdAtMs) {
    return {
      ok: false,
      code: "comment-predates-review",
      reason: "Request comment created_at precedes approval review submitted_at",
    };
  }

  if (typeof targetReview.body !== "string") {
    return { ok: false, code: "missing-review-body", reason: "Approval review body is missing" };
  }
  const actualBodyDigest = computeReviewBodyDigest(targetReview.body);
  if (actualBodyDigest !== parsedCommand.digest) {
    return { ok: false, code: "review-digest-mismatch", reason: "Review body SHA-256 does not match digest specified in comment" };
  }

  const parsedApproval = parseApprovalReviewBody(targetReview.body);
  if (!parsedApproval.ok) return parsedApproval;
  const { approval, expiresAtMs } = parsedApproval;

  if (approval.repository_id !== policy.repository_id) {
    return { ok: false, code: "approval-repository-mismatch", reason: "Approval repository_id does not match policy" };
  }
  if (approval.pr !== pullRequest.number) {
    return { ok: false, code: "approval-pr-mismatch", reason: "Approval PR number does not match target PR" };
  }
  if (approval.head !== pullRequest.head.sha) {
    return { ok: false, code: "approval-head-mismatch", reason: "Approval head SHA does not match current PR head" };
  }
  if (approval.base !== currentTargetSha || approval.base !== pullRequest.base.sha) {
    return { ok: false, code: "approval-base-mismatch", reason: "Approval base SHA does not match current target base" };
  }
  if (approval.base_ref !== policy.target_branch) {
    return { ok: false, code: "approval-base-ref-mismatch", reason: "Approval base_ref does not match target branch" };
  }
  if (approval.mode !== policy.mode) {
    return { ok: false, code: "approval-mode-mismatch", reason: "Approval mode does not match policy" };
  }
  if (approval.policy_digest !== policyDigest) {
    return { ok: false, code: "policy-digest-mismatch", reason: "Approval policy_digest does not match current default-branch policy" };
  }
  if (expiresAtMs <= submittedAtMs) {
    return { ok: false, code: "approval-expiry-before-submit", reason: "Approval expires_at must be strictly after review submitted_at" };
  }
  const maxAgeMs = policy.max_approval_age_hours * 3600 * 1000;
  if (expiresAtMs - submittedAtMs > maxAgeMs) {
    return { ok: false, code: "approval-expiry-too-long", reason: `Approval lifetime exceeds maximum ${policy.max_approval_age_hours} hours` };
  }
  if (nowMs >= expiresAtMs) {
    return { ok: false, code: "approval-expired", reason: "Approval has expired" };
  }

  // Scan ALL reviews on the PR for explicit cancellation targeting this approval.
  for (const rev of reviews) {
    if (!rev || typeof rev.body !== "string") continue;
    if (rev.state === "PENDING" || rev.state === "DISMISSED") continue;
    const revLogin = rev.user?.login ?? null;
    const revPerm = revLogin && reviewPermissionsByLogin ? reviewPermissionsByLogin[revLogin] : null;
    const revAuthorized = Boolean(
      revLogin &&
      policy.allowed_author_associations.includes(rev.author_association) &&
      policy.allowed_repository_permissions.includes(revPerm),
    );
    const parsedCancel = parseCancellationReviewBody(rev.body);
    if (!parsedCancel.ok) {
      if (revAuthorized) {
        return {
          ok: false,
          code: "unparseable-cancellation-review",
          reason: `Authorized review ${String(rev.id)} contains malformed cancellation marker: ${parsedCancel.reason}`,
        };
      }
      continue;
    }
    if (!parsedCancel.present) continue;
    if (!revAuthorized) continue;
    for (const c of parsedCancel.cancellations) {
      if (
        c.repository_id === policy.repository_id &&
        c.pr === pullRequest.number &&
        c.target_review_id === targetReview.id
      ) {
        return {
          ok: false,
          code: "approval-revoked",
          reason: `Approval review ${targetReview.id} was explicitly revoked by review ${rev.id}`,
          revokingReviewId: rev.id,
        };
      }
    }
  }

  const diffCheck = evaluateChangedFilesEligibility({
    immutableDiff,
    baseSha: currentTargetSha,
    headSha: pullRequest.head.sha,
    files,
    filesComplete,
    reportedChangedFiles: pullRequest.changed_files,
    policy,
  });
  if (!diffCheck.ok) return diffCheck;

  return {
    ok: true,
    command: parsedCommand,
    review: {
      id: targetReview.id,
      state: targetReview.state,
      authorLogin: reviewerLogin,
      submittedAt: targetReview.submitted_at,
      submittedAtMs,
      bodyDigest: actualBodyDigest,
    },
    approval,
    expiresAtMs,
    headRef,
    scope: diffCheck.scope,
    changedPaths: diffCheck.paths,
    postInputs: {
      ref: headRef,
      inputs: {
        head_sha: pullRequest.head.sha,
        base_sha: currentTargetSha,
        save_evidence: "false",
      },
    },
  };
}

/**
 * Deterministic read-only helper to generate a canonical approval marker block
 * for a reviewer to embed in a PR review body. Performs no network I/O.
 */
export function formatApprovalBlock({
  repositoryId,
  pr,
  head,
  base,
  baseRef,
  mode = EXPECTED_MODE,
  policyDigest,
  expiresAt,
  previousRunId,
}) {
  const payload = {
    schema: APPROVAL_SCHEMA,
    decision: APPROVAL_DECISION,
    repository_id: repositoryId,
    pr,
    head,
    base,
    base_ref: baseRef,
    mode,
    policy_digest: policyDigest,
    expires_at: expiresAt,
    evidence_required: false,
    max_dispatches: 1,
    ...(previousRunId !== undefined ? { previous_run_id: previousRunId } : {}),
  };
  const block = `${APPROVAL_MARKER_START}\n${JSON.stringify(payload, null, 2)}\n${MARKER_END}`;
  const check = parseApprovalReviewBody(block);
  if (!check.ok) throw new Error(`Generated approval block failed self-validation: ${check.reason}`);
  return block;
}

/**
 * Deterministic read-only helper to generate a canonical cancellation marker
 * block targeting an earlier approval review ID. Performs no network I/O.
 */
export function formatCancellationBlock({
  repositoryId,
  pr,
  targetReviewId,
  reason,
}) {
  const payload = {
    schema: CANCELLATION_SCHEMA,
    decision: CANCELLATION_DECISION,
    repository_id: repositoryId,
    pr,
    target_review_id: targetReviewId,
    ...(reason !== undefined ? { reason } : {}),
  };
  const block = `${CANCELLATION_MARKER_START}\n${JSON.stringify(payload, null, 2)}\n${MARKER_END}`;
  const check = parseCancellationReviewBody(block);
  if (!check.ok || !check.present) {
    throw new Error(`Generated cancellation block failed self-validation: ${check.reason ?? "missing"}`);
  }
  return block;
}

/**
 * Deterministic read-only helper to compute the exact UTF-8 SHA-256 review body
 * digest and single-line dispatch command for a coordinator comment.
 */
export function formatDispatchCommand({ reviewId, reviewBody }) {
  if (!isPositiveSafeInteger(reviewId)) throw new Error("reviewId must be a positive integer");
  const digest = computeReviewBodyDigest(reviewBody);
  const command = `/amfv full run review=${reviewId} digest=${digest}`;
  if (!COMMAND_RE.test(command)) throw new Error("Generated dispatch command failed self-validation");
  return { reviewId, digest, command };
}
