#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isSha } from "../ci-reviewed-ref.mjs";
import {
  isPositiveSafeInteger,
  loadPolicyFromFile,
  parseDispatchComment,
  parseStrictJson,
} from "./contract.mjs";
import {
  classifySafeErrorReason,
  createGitHubDispatchClient,
  runDispatchController,
} from "./github.mjs";

export const EXPECTED_DISPATCH_WORKFLOW_PATH = ".github/workflows/ci-dispatch.yml";
const MAX_EVENT_JSON_BYTES = 512 * 1024;
const DECIMAL_INT_RE = /^[1-9][0-9]{0,15}$/;

function parsePositiveDecimalEnv(value) {
  if (typeof value !== "string" || !DECIMAL_INT_RE.test(value)) return null;
  const n = Number(value);
  return isPositiveSafeInteger(n) ? n : null;
}

/**
 * Verifies from the trusted default-branch checkout that `.github/workflows/ci.yml`
 * retains `cancel-in-progress: false` under top-level `concurrency:`.
 */
export function checkFullWorkflowCancelInProgressFalse(workflowText) {
  if (typeof workflowText !== "string" || workflowText.length === 0) return false;
  const concurrencyBlock = workflowText.match(/^concurrency:\n((?: {2}.*\n)+)/m)?.[1];
  if (!concurrencyBlock) return false;
  return /^ {2}cancel-in-progress: false$/m.test(concurrencyBlock);
}

/**
 * Verifies that the local checkout matches exact `expectedSha` on a clean
 * working tree, reads raw policy bytes from that trusted checkout, and checks
 * the target Full workflow's concurrency setting. Never checks out or runs PR code.
 */
export function verifyTrustedCheckout({
  repoRoot,
  expectedSha,
  policyRelPath = ".github/ci-dispatch-policy.json",
  fullWorkflowRelPath = ".github/workflows/ci.yml",
}) {
  if (!isSha(expectedSha)) {
    return { ok: false, code: "invalid-expected-sha", reason: "Expected default-branch SHA is not a valid 40-char lowercase SHA" };
  }
  let headSha;
  let statusOutput;
  try {
    headSha = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
    statusOutput = execFileSync("git", ["status", "--porcelain"], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch {
    return { ok: false, code: "trusted-checkout-git-failed", reason: "Failed to verify local trusted checkout git state" };
  }

  if (headSha !== expectedSha) {
    return {
      ok: false,
      code: "trusted-checkout-sha-mismatch",
      reason: "Checked-out HEAD SHA does not match trusted default-branch GITHUB_SHA",
    };
  }
  if (statusOutput.trim().length > 0) {
    return {
      ok: false,
      code: "trusted-checkout-dirty",
      reason: "Trusted checkout working tree is dirty",
    };
  }

  let loadedPolicy;
  try {
    loadedPolicy = loadPolicyFromFile(resolve(repoRoot, policyRelPath));
  } catch {
    return {
      ok: false,
      code: "trusted-policy-invalid",
      reason: "Trusted default-branch dispatch policy file is missing or invalid",
    };
  }

  let workflowCancelInProgressFalse = false;
  try {
    const fullWorkflowText = readFileSync(resolve(repoRoot, fullWorkflowRelPath), "utf8");
    workflowCancelInProgressFalse = checkFullWorkflowCancelInProgressFalse(fullWorkflowText);
  } catch {
    return {
      ok: false,
      code: "trusted-full-workflow-unreadable",
      reason: "Could not read trusted Full CI workflow file",
    };
  }

  return {
    ok: true,
    headSha,
    policy: loadedPolicy.policy,
    policyDigest: loadedPolicy.policyDigest,
    workflowCancelInProgressFalse,
  };
}

/**
 * Strictly binds the GitHub Actions runtime environment and event payload to
 * the committed repository policy and default branch before any API call.
 */
export function validateActionsEnvironment({ env, eventPayload, policy }) {
  if (!env || typeof env !== "object") {
    return { ok: false, code: "missing-actions-env", reason: "Workflow environment is missing" };
  }
  if (env.GITHUB_ACTIONS !== "true") {
    return { ok: false, code: "not-github-actions", reason: "Controller must run inside GitHub Actions" };
  }
  if (env.GITHUB_EVENT_NAME !== "issue_comment") {
    return { ok: false, code: "unexpected-event-name", reason: "Controller accepts issue_comment events only" };
  }
  if (env.GITHUB_REPOSITORY !== policy.repository) {
    return { ok: false, code: "env-repository-mismatch", reason: "GITHUB_REPOSITORY does not match policy" };
  }
  if (env.GITHUB_REPOSITORY_ID !== String(policy.repository_id)) {
    return { ok: false, code: "env-repository-id-mismatch", reason: "GITHUB_REPOSITORY_ID does not match policy" };
  }
  const expectedRef = `refs/heads/${policy.target_branch}`;
  if (env.GITHUB_REF !== expectedRef) {
    return { ok: false, code: "env-ref-mismatch", reason: "GITHUB_REF does not match trusted default target branch" };
  }
  const expectedWorkflowRef = `${policy.repository}/${EXPECTED_DISPATCH_WORKFLOW_PATH}@${expectedRef}`;
  if (env.GITHUB_WORKFLOW_REF !== expectedWorkflowRef) {
    return { ok: false, code: "env-workflow-ref-mismatch", reason: "GITHUB_WORKFLOW_REF does not match trusted default-branch controller workflow" };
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
    return {
      ok: false,
      code: "env-workflow-sha-mismatch",
      reason: "GITHUB_WORKFLOW_SHA does not match trusted default-branch GITHUB_SHA",
    };
  }
  const controllerRunId = parsePositiveDecimalEnv(env.GITHUB_RUN_ID);
  const controllerRunAttempt = parsePositiveDecimalEnv(env.GITHUB_RUN_ATTEMPT);
  if (!controllerRunId || !controllerRunAttempt) {
    return { ok: false, code: "env-run-id-invalid", reason: "GITHUB_RUN_ID or GITHUB_RUN_ATTEMPT is missing or invalid" };
  }

  if (!eventPayload || typeof eventPayload !== "object" || Array.isArray(eventPayload)) {
    return { ok: false, code: "event-payload-invalid", reason: "GitHub event payload is missing or invalid" };
  }
  if (eventPayload.action !== "created") {
    return { ok: false, code: "comment-not-created", reason: "Only issue_comment action=created is eligible" };
  }
  if (
    eventPayload.repository?.id !== policy.repository_id ||
    eventPayload.repository?.full_name !== policy.repository ||
    eventPayload.repository?.default_branch !== policy.target_branch
  ) {
    return { ok: false, code: "event-repository-mismatch", reason: "Event repository or default_branch does not match policy" };
  }
  if (!eventPayload.issue || typeof eventPayload.issue !== "object" || !eventPayload.issue.pull_request || typeof eventPayload.issue.pull_request !== "object") {
    return { ok: false, code: "not-a-pull-request", reason: "Event issue is not a pull request" };
  }
  if (!isPositiveSafeInteger(eventPayload.issue.number)) {
    return { ok: false, code: "event-pr-number-invalid", reason: "Event pull request number is invalid" };
  }
  if (!eventPayload.comment || typeof eventPayload.comment !== "object" || !isPositiveSafeInteger(eventPayload.comment.id)) {
    return { ok: false, code: "event-comment-invalid", reason: "Event comment metadata is missing or invalid" };
  }

  return {
    ok: true,
    trustedDefaultSha,
    workflowSha,
    controllerRunId,
    controllerRunAttempt,
    invocationId: `gh-${controllerRunId}-${controllerRunAttempt}`,
    prNumber: eventPayload.issue.number,
    commentId: eventPayload.comment.id,
  };
}

function normalizeObservedPostCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/**
 * Formats a controlled, safe job summary without ever interpolating untrusted
 * comment/review/PR/HTTP body text or secrets. Separates dispatch outcome from
 * Full CI pass and merge approval, and reports unknown POST count explicitly
 * rather than defaulting to 0.
 */
export function formatStepSummary(result, context = {}) {
  const safeCode = typeof result?.code === "string" && /^[a-z0-9][a-z0-9._:-]{0,80}$/.test(result.code)
    ? result.code
    : "unknown-result-code";
  const candidates = Array.isArray(result?.candidateRunIds) && result.candidateRunIds.length > 0
    ? result.candidateRunIds.filter(isPositiveSafeInteger).join(", ")
    : "none";
  const postCount = normalizeObservedPostCount(result?.postCount);
  const postCountDisplay = postCount === null ? "unknown (inspect ledger and runs)" : String(postCount);
  const lines = [
    "## Guarded Full CI Dispatch Controller (#158)",
    "",
    "| Field | Value |",
    "| --- | --- |",
    `| Result code | \`${safeCode}\` |`,
    `| Approval decision | \`${String(result?.approvalDecision ?? "unknown-inspect-ledger-and-runs")}\` |`,
    `| Consumption decision | \`${String(result?.consumptionDecision ?? "unknown-inspect-ledger")}\` |`,
    `| Dispatch decision | \`${String(result?.dispatchDecision ?? "unknown-inspect-ledger-and-runs")}\` |`,
    `| Run verification | \`${String(result?.runVerification ?? "unknown-inspect-ledger-and-runs")}\` |`,
    `| POST count | \`${postCountDisplay}\` |`,
    `| Dispatched run ID | \`${isPositiveSafeInteger(result?.runId) ? result.runId : "none"}\` |`,
    `| Unattributed candidate runs | \`${candidates}\` |`,
    `| Ledger commit SHA | \`${isSha(result?.ledgerCommitSha) ? result.ledgerCommitSha : "unchanged-or-unknown"}\` |`,
    `| Persist error code | \`${typeof result?.persistError === "string" && /^[a-z0-9][a-z0-9._:-]{0,63}$/.test(result.persistError) ? result.persistError : "none"}\` |`,
    `| PR number | \`${isPositiveSafeInteger(context.prNumber) ? context.prNumber : "unknown"}\` |`,
    `| Comment ID | \`${isPositiveSafeInteger(context.commentId) ? context.commentId : "unknown"}\` |`,
    `| Controller invocation | \`${typeof context.invocationId === "string" && /^[A-Za-z0-9._:-]{1,64}$/.test(context.invocationId) ? context.invocationId : "unknown"}\` |`,
    `| Full CI passed | \`false\` (dispatch is NOT Full CI acceptance) |`,
    `| Merge approved | \`false\` (requires Full CI readiness + independent review) |`,
    "",
    `Next manual action: ${typeof result?.nextManualAction === "string" ? result.nextManualAction.replace(/[\r\n]+/g, " ") : "Inspect controller status before taking manual action."}`,
    "",
  ];
  return lines.join("\n");
}

/**
 * Formats a controlled JSON object for stdout logging (no untrusted text).
 */
export function formatSafeStdoutRecord(result, context = {}) {
  const safeCode = typeof result?.code === "string" && /^[a-z0-9][a-z0-9._:-]{0,80}$/.test(result.code)
    ? result.code
    : "unknown-result-code";
  return {
    ok: Boolean(result?.ok),
    code: safeCode,
    approvalDecision: result?.approvalDecision ?? "unknown-inspect-ledger-and-runs",
    consumptionDecision: result?.consumptionDecision ?? "unknown-inspect-ledger",
    dispatchDecision: result?.dispatchDecision ?? "unknown-inspect-ledger-and-runs",
    runVerification: result?.runVerification ?? "unknown-inspect-ledger-and-runs",
    ciPassed: false,
    mergeApproved: false,
    postCount: normalizeObservedPostCount(result?.postCount),
    runId: isPositiveSafeInteger(result?.runId) ? result.runId : null,
    candidateRunIds: Array.isArray(result?.candidateRunIds) ? result.candidateRunIds.filter(isPositiveSafeInteger) : [],
    ledgerCommitSha: isSha(result?.ledgerCommitSha) ? result.ledgerCommitSha : null,
    persistError: typeof result?.persistError === "string" && /^[a-z0-9][a-z0-9._:-]{0,63}$/.test(result.persistError)
      ? result.persistError
      : null,
    prNumber: isPositiveSafeInteger(context.prNumber) ? context.prNumber : null,
    commentId: isPositiveSafeInteger(context.commentId) ? context.commentId : null,
    invocationId: typeof context.invocationId === "string" && /^[A-Za-z0-9._:-]{1,64}$/.test(context.invocationId)
      ? context.invocationId
      : null,
    nextManualAction: typeof result?.nextManualAction === "string" ? result.nextManualAction.replace(/[\r\n]+/g, " ") : "",
  };
}

function makeEarlyFailure(code, nextManualAction) {
  return {
    ok: false,
    code,
    reason: code,
    approvalDecision: "rejected",
    consumptionDecision: "not-consumed",
    dispatchDecision: "not-dispatched",
    runVerification: "not-applicable",
    ciPassed: false,
    mergeApproved: false,
    nextManualAction,
    postCount: 0,
    runId: null,
    candidateRunIds: [],
    ledgerCommitSha: null,
    persistError: null,
  };
}

/**
 * Conservative failure record for ANY unexpected exception after entering
 * runDispatchController. Never fabricates `not-consumed` or `postCount: 0`
 * from the absence of a normal return value; preserves observed consumption /
 * POST counts when known and uses `null` / `unknown-*` otherwise.
 */
function makeUnexpectedControllerFailure(code, observed = {}) {
  const consumptionConfirmed = observed.consumptionConfirmed === true;
  const postAttempted = observed.postAttempted === true;
  const observedPosts = Number.isSafeInteger(observed.postCount) && observed.postCount > 0
    ? observed.postCount
    : null;
  return {
    ok: false,
    code,
    reason: code,
    approvalDecision: consumptionConfirmed ? "approved" : "unknown-inspect-ledger-and-runs",
    consumptionDecision: consumptionConfirmed ? "consumed-permanent" : "unknown-inspect-ledger",
    dispatchDecision: postAttempted ? "uncertain-after-post-attempt" : "unknown-inspect-ledger-and-runs",
    runVerification: "unknown-inspect-ledger-and-runs",
    ciPassed: false,
    mergeApproved: false,
    nextManualAction: "Controller threw an unexpected error after entry; audit state branch ledger and Actions runs manually before any recovery or re-request. Do NOT assume unconsumed or zero POSTs.",
    postCount: postAttempted ? observedPosts : null,
    runId: isPositiveSafeInteger(observed.runId) ? observed.runId : null,
    candidateRunIds: [],
    ledgerCommitSha: isSha(observed.ledgerCommitSha) ? observed.ledgerCommitSha : null,
    persistError: null,
  };
}

/**
 * Executes the full trusted-checkout + Actions-context-bound controller CLI.
 * Fails closed on any trust-boundary violation, uninitialized state branch,
 * or disabled ledger with 0 API writes and 0 workflow_dispatch POSTs.
 */
export async function runDispatchCli({
  env = process.env,
  repoRoot = process.cwd(),
  eventPayload = null,
  github = null,
  ledgerStore = null,
  verifyCheckout = verifyTrustedCheckout,
  now = () => new Date().toISOString(),
  sleep = async ms => new Promise(resolveTimer => setTimeout(resolveTimer, ms)),
  reconcilePollIntervalMs = 15_000,
  writeSummary = (summaryText, summaryPath) => {
    if (summaryPath) appendFileSync(summaryPath, `${summaryText}\n`, "utf8");
  },
} = {}) {
  const finalize = (result, context = {}) => {
    const summaryMarkdown = formatStepSummary(result, context);
    const stdoutRecord = formatSafeStdoutRecord(result, context);
    try {
      if (typeof writeSummary === "function") {
        writeSummary(summaryMarkdown, env?.GITHUB_STEP_SUMMARY ?? null);
      }
    } catch {
      /* Summary write failure must never flip a dispatch outcome. */
    }
    return {
      exitCode: result.ok === true ? 0 : 1,
      result,
      summaryMarkdown,
      stdoutRecord,
    };
  };

  // 1. Load committed policy from the trusted local checkout first.
  let loadedPolicy;
  try {
    loadedPolicy = loadPolicyFromFile(resolve(repoRoot, ".github/ci-dispatch-policy.json"));
  } catch {
    return finalize(
      makeEarlyFailure("trusted-policy-invalid", "Verify committed .github/ci-dispatch-policy.json on the default branch."),
    );
  }

  // 2. Parse GitHub event payload strictly (without shell interpolation).
  let parsedEvent = eventPayload;
  if (parsedEvent === null) {
    const eventPath = env?.GITHUB_EVENT_PATH;
    if (typeof eventPath !== "string" || eventPath.length === 0) {
      return finalize(
        makeEarlyFailure("event-path-missing", "Run controller inside GitHub Actions with GITHUB_EVENT_PATH set."),
      );
    }
    try {
      const rawEvent = readFileSync(eventPath, "utf8");
      parsedEvent = parseStrictJson(rawEvent, { maxBytes: MAX_EVENT_JSON_BYTES, maxDepth: 24 });
    } catch {
      return finalize(
        makeEarlyFailure("event-payload-parse-failed", "Inspect workflow trigger event payload integrity."),
      );
    }
  }

  // 3. Validate Actions environment & event trust bindings against policy.
  const envCheck = validateActionsEnvironment({
    env,
    eventPayload: parsedEvent,
    policy: loadedPolicy.policy,
  });
  if (!envCheck.ok) {
    return finalize(
      makeEarlyFailure(envCheck.code, "Controller refused untrusted or non-matching GitHub Actions execution context."),
    );
  }

  const context = {
    prNumber: envCheck.prNumber,
    commentId: envCheck.commentId,
    invocationId: envCheck.invocationId,
  };

  // 4. Verify local checkout matches exact GITHUB_SHA, is clean, and preserves policy & ci.yml concurrency.
  const checkoutCheck = verifyCheckout({
    repoRoot,
    expectedSha: envCheck.trustedDefaultSha,
  });
  if (!checkoutCheck.ok) {
    return finalize(
      makeEarlyFailure(checkoutCheck.code, "Verify trusted default-branch checkout before retrying."),
      context,
    );
  }

  // 5. Reject non-matching comment format before requiring token or touching GitHub APIs.
  const cmdCheck = parseDispatchComment(parsedEvent);
  if (!cmdCheck.ok) {
    return finalize(
      makeEarlyFailure(cmdCheck.code, "Use exact '/amfv full run review=<id> digest=<sha256>' created comment format."),
      context,
    );
  }

  // 6. Initialize fixed-origin GitHub REST client + state branch store.
  let client = github;
  let store = ledgerStore;
  if (!client || !store) {
    const token = env?.GITHUB_TOKEN;
    if (typeof token !== "string" || token.trim().length === 0) {
      return finalize(
        makeEarlyFailure("missing-github-token", "Configure scoped job GITHUB_TOKEN in .github/workflows/ci-dispatch.yml."),
        context,
      );
    }
    const created = createGitHubDispatchClient({
      policy: checkoutCheck.policy,
      token,
    });
    if (!client) client = created;
    if (!store) store = created;
  }

  // 7. Execute guarded at-most-once controller flow with synchronous phase tracking.
  const observed = {
    casAttempted: false,
    consumptionConfirmed: false,
    postAttempted: false,
    postCount: 0,
    runId: null,
    ledgerCommitSha: null,
  };
  let controllerResult;
  try {
    controllerResult = await runDispatchController({
      policy: checkoutCheck.policy,
      policyDigest: checkoutCheck.policyDigest,
      trustedDefaultSha: envCheck.trustedDefaultSha,
      controllerRunId: envCheck.controllerRunId,
      controllerRunAttempt: envCheck.controllerRunAttempt,
      controllerSourceSha: envCheck.workflowSha,
      invocationId: envCheck.invocationId,
      commentEvent: parsedEvent,
      github: client,
      ledgerStore: store,
      now,
      sleep,
      reconcilePollIntervalMs,
      workflowCancelInProgressFalse: checkoutCheck.workflowCancelInProgressFalse,
      observed,
    });
  } catch (error) {
    const safeCode = classifySafeErrorReason(error, "controller-unexpected-error");
    controllerResult = makeUnexpectedControllerFailure(safeCode, observed);
  }

  return finalize(controllerResult, context);
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  runDispatchCli().then(({ exitCode, stdoutRecord }) => {
    process.stdout.write(`${JSON.stringify(stdoutRecord, null, 2)}\n`);
    process.exitCode = exitCode;
  });
}
