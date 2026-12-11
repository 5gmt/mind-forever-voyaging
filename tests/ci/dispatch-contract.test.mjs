import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  APPROVAL_MARKER_START,
  CANCELLATION_MARKER_START,
  EXPECTED_API_BASE_URL,
  EXPECTED_API_VERSION,
  EXPECTED_MODE,
  MARKER_END,
  computePolicyDigest,
  computeReviewBodyDigest,
  evaluateChangedFilesEligibility,
  formatApprovalBlock,
  formatCancellationBlock,
  formatDispatchCommand,
  loadPolicyFromFile,
  parseApprovalReviewBody,
  parseCancellationReviewBody,
  parseDispatchComment,
  parsePolicyBytes,
  parseStrictJsonObject,
  verifyApprovalAndRequest,
} from "../../scripts/ci-dispatch/contract.mjs";

const HEAD = "a".repeat(40);
const BASE = "b".repeat(40);
const OTHER_SHA = "c".repeat(40);
const { policy: REPO_POLICY, policyDigest: REPO_POLICY_DIGEST } = loadPolicyFromFile();

function makeFixture(overrides = {}) {
  const submittedAt = overrides.submittedAt ?? "2026-12-10T10:00:00Z";
  const expiresAt = overrides.expiresAt ?? "2026-12-11T09:59:59Z";
  const approvalBlock = overrides.approvalBlock ?? formatApprovalBlock({
    repositoryId: REPO_POLICY.repository_id,
    pr: 160,
    head: HEAD,
    base: BASE,
    baseRef: REPO_POLICY.target_branch,
    policyDigest: REPO_POLICY_DIGEST,
    expiresAt,
    previousRunId: overrides.previousRunId,
  });
  const reviewBody = overrides.reviewBody ?? `Reviewed exact head/base.\n\n${approvalBlock}\n`;
  const reviewId = overrides.reviewId ?? 7001001;
  const { digest, command } = formatDispatchCommand({ reviewId, reviewBody });

  return {
    policy: REPO_POLICY,
    policyDigest: REPO_POLICY_DIGEST,
    trustedDefaultSha: BASE,
    currentTargetSha: BASE,
    now: "2026-12-10T12:00:00Z",
    activationEnabledAt: "2026-12-10T09:00:00Z",
    commentEvent: {
      action: "created",
      issue: { number: 160, pull_request: { url: "https://api.github.com/repos/5gmt/mind-forever-voyaging/pulls/160" } },
      comment: {
        id: 9001001,
        body: overrides.commentBody ?? command,
        created_at: overrides.commentCreatedAt ?? "2026-12-10T11:30:00Z",
        author_association: overrides.commentAuthorAssociation ?? "OWNER",
        user: { login: overrides.commentAuthor ?? "coord-user" },
      },
    },
    commenterPermission: overrides.commenterPermission ?? "write",
    pullRequest: {
      number: 160,
      state: "open",
      draft: true,
      mergeable: true,
      changed_files: 1,
      base: {
        ref: REPO_POLICY.target_branch,
        sha: BASE,
        repo: { id: REPO_POLICY.repository_id, full_name: REPO_POLICY.repository },
      },
      head: {
        ref: "feat/story-copy",
        sha: HEAD,
        repo: { id: REPO_POLICY.repository_id, full_name: REPO_POLICY.repository },
      },
    },
    baseIncluded: true,
    reviews: [
      {
        id: reviewId,
        state: "COMMENTED",
        commit_id: HEAD,
        submitted_at: submittedAt,
        author_association: "OWNER",
        user: { login: "review-user" },
        body: reviewBody,
      },
    ],
    reviewsComplete: true,
    reviewPermissionsByLogin: {
      "review-user": "admin",
      "coord-user": "write",
    },
    files: [
      { filename: "app/localization.ts", status: "modified", mode: "100644" },
    ],
    filesComplete: true,
    workflowCancelInProgressFalse: true,
    digest,
    command,
  };
}

test("committed policy file validates strictly and computes exact raw-bytes policy_digest", () => {
  const rawBytes = readFileSync(new URL("../../.github/ci-dispatch-policy.json", import.meta.url));
  const { policy, policyDigest } = parsePolicyBytes(rawBytes);
  assert.equal(policy.repository, "5gmt/mind-forever-voyaging");
  assert.equal(policy.repository_id, 1329439134);
  assert.equal(policy.target_branch, "codex/modern-amfv");
  assert.equal(policy.workflow_path, ".github/workflows/ci.yml");
  assert.equal(policy.api_base_url, EXPECTED_API_BASE_URL);
  assert.equal(policy.api_version, EXPECTED_API_VERSION);
  assert.equal(policy.mode, EXPECTED_MODE);
  assert.equal(policy.save_evidence, false);
  assert.equal(policy.max_approval_age_hours, 24);
  assert.equal(policy.max_dispatches_per_approval, 1);
  assert.equal(policy.max_concurrent_auto_full_runs, 1);
  assert.equal(policyDigest, computePolicyDigest(rawBytes));
  assert.notEqual(policyDigest, computePolicyDigest(Buffer.concat([rawBytes, Buffer.from(" ")])));

  // Reject duplicate keys (literal and Unicode-escaped), unknown keys, and weakened policy bounds.
  assert.throws(() => parseStrictJsonObject('{"a": 1, "a": 2}'), /Duplicate JSON object key/);
  assert.throws(() => parseStrictJsonObject('{"\\u0061": 1, "a": 2}'), /Duplicate JSON object key/);
  assert.throws(() => parseStrictJsonObject('{"__proto__": {}}'), /Forbidden JSON object key/);
  assert.throws(() => parsePolicyBytes(JSON.stringify({ ...policy, extra: true })), /Unexpected key/);
  assert.throws(() => parsePolicyBytes(JSON.stringify({ ...policy, save_evidence: true })), /save_evidence=false/);
  assert.throws(() => parsePolicyBytes(JSON.stringify({ ...policy, api_base_url: "https://evil.example" })), /api_base_url/);
  assert.throws(() => parsePolicyBytes(JSON.stringify({ ...policy, api_version: "2022-11-28" })), /api_version/);
});

test("approval/cancellation marker parsers enforce strict schema, raw UTF-8 digest, and reject fences/quotes/duplicates", () => {
  const block = formatApprovalBlock({
    repositoryId: REPO_POLICY.repository_id,
    pr: 160,
    head: HEAD,
    base: BASE,
    baseRef: REPO_POLICY.target_branch,
    policyDigest: REPO_POLICY_DIGEST,
    expiresAt: "2026-12-11T00:00:00Z",
  });
  const parsed = parseApprovalReviewBody(`Intro\n\n${block}\n`);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.approval.decision, "authorize-full-once");

  // Exact raw UTF-8 digest distinguishes LF vs CRLF and trailing whitespace (no normalization).
  const bodyLf = `Header\n${block}\n`;
  const bodyCrlf = `Header\r\n${block.replaceAll("\n", "\r\n")}\r\n`;
  const bodyTrailingSpace = `Header \n${block}\n`;
  assert.notEqual(computeReviewBodyDigest(bodyLf), computeReviewBodyDigest(bodyCrlf));
  assert.notEqual(computeReviewBodyDigest(bodyLf), computeReviewBodyDigest(bodyTrailingSpace));
  assert.equal(parseApprovalReviewBody(bodyCrlf).ok, true);

  // Reject natural language without marker, fenced code block, blockquote, duplicate keys, extra JSON, multiple markers.
  assert.equal(parseApprovalReviewBody("ACCEPT — authorize one Full CI run").ok, false);
  assert.equal(parseApprovalReviewBody(`\`\`\`md\n${block}\n\`\`\``).code, "missing-approval-marker");
  assert.equal(parseApprovalReviewBody(`~~~\n${block}\n~~~`).code, "missing-approval-marker");
  assert.equal(parseApprovalReviewBody(block.split("\n").map(l => `> ${l}`).join("\n")).code, "missing-approval-marker");
  assert.equal(parseApprovalReviewBody(`${block}\n${block}`).code, "multiple-approval-markers");
  assert.equal(parseApprovalReviewBody(`${APPROVAL_MARKER_START}\n{"pr": 1, "pr": 2}\n${MARKER_END}`).code, "invalid-approval-json");
  assert.equal(parseApprovalReviewBody(`${APPROVAL_MARKER_START}\n{}\n{}\n${MARKER_END}`).code, "invalid-approval-json");
  assert.equal(parseApprovalReviewBody(`${APPROVAL_MARKER_START}\n${block.split("\n").slice(1, -1).join("\n")}`).code, "malformed-marker");

  const cancelBlock = formatCancellationBlock({
    repositoryId: REPO_POLICY.repository_id,
    pr: 160,
    targetReviewId: 7001001,
    reason: "head needs follow-up fix",
  });
  assert.equal(parseApprovalReviewBody(`${block}\n${cancelBlock}`).code, "conflicting-cancellation-marker");
  const parsedCancel = parseCancellationReviewBody(`Revoking previous approval.\n\n${cancelBlock}`);
  assert.equal(parsedCancel.ok, true);
  assert.equal(parsedCancel.present, true);
  assert.equal(parsedCancel.cancellations[0].target_review_id, 7001001);
  assert.equal(parseCancellationReviewBody(`${CANCELLATION_MARKER_START}\n{"broken":`).ok, false);

  // Reject invalid calendar date and disallowed field values.
  const badDateJson = block.replace("2026-12-11T00:00:00Z", "2026-02-30T00:00:00Z");
  assert.equal(parseApprovalReviewBody(badDateJson).code, "invalid-approval-expiry");
  assert.equal(parseApprovalReviewBody(block.replace('"evidence_required": false', '"evidence_required": true')).code, "evidence-required-unsupported");
  assert.equal(parseApprovalReviewBody(block.replace('"max_dispatches": 1', '"max_dispatches": 2')).code, "invalid-max-dispatches");
});

test("request comment parser accepts only exact single-line created PR commands", () => {
  const digest = "a".repeat(64);
  const validCmd = `/amfv full run review=7001001 digest=${digest}`;
  const baseEvent = {
    action: "created",
    issue: { number: 160, pull_request: {} },
    comment: {
      id: 9001,
      body: validCmd,
      created_at: "2026-12-10T11:30:00Z",
      author_association: "OWNER",
      user: { login: "coord" },
    },
  };
  const ok = parseDispatchComment(baseEvent);
  assert.equal(ok.ok, true);
  assert.equal(ok.reviewId, 7001001);
  assert.equal(ok.digest, digest);

  assert.equal(parseDispatchComment({ ...baseEvent, action: "edited" }).code, "non-created-comment");
  assert.equal(parseDispatchComment({ ...baseEvent, issue: { number: 160 } }).code, "not-a-pull-request");
  for (const badBody of [
    ` ${validCmd}`,
    `${validCmd} `,
    `${validCmd}\n`,
    `Please run:\n${validCmd}`,
    `${validCmd}\nthanks`,
    `> ${validCmd}`,
    `\`\`\`\n${validCmd}\n\`\`\``,
    `${validCmd} save_evidence=true`,
    `${validCmd} ref=main`,
    `/amfv full run review=07001001 digest=${digest}`,
    `/amfv full run review=7001001 digest=${"A".repeat(64)}`,
    `/amfv full run review=7001001`,
  ]) {
    assert.equal(
      parseDispatchComment({ ...baseEvent, comment: { ...baseEvent.comment, body: badBody } }).code,
      "invalid-command-syntax",
      JSON.stringify(badBody),
    );
  }
});

test("changed-files eligibility rejects excluded paths, renames, deletions, symlinks, submodules, incomplete diffs, and non-full scopes", () => {
  assert.equal(
    evaluateChangedFilesEligibility({
      files: [{ filename: "app/localization.ts", status: "modified", mode: "100644" }],
      filesComplete: true,
      reportedChangedFiles: 1,
      policy: REPO_POLICY,
    }).ok,
    true,
  );

  for (const excluded of [
    ".github/workflows/ci.yml",
    ".github/ci-dispatch-policy.json",
    "scripts/ci-scope.mjs",
    "scripts/ci-dispatch/contract.mjs",
    "tests/ci/policy.test.mjs",
    "package.json",
    "package-lock.json",
    ".npmrc",
    "playwright.config.ts",
    "next.config.ts",
    "eslint.config.mjs",
    "tsconfig.json",
    "tsconfig.app.json",
  ]) {
    const res = evaluateChangedFilesEligibility({
      files: [{ filename: excluded, status: "modified", mode: "100644" }],
      filesComplete: true,
      reportedChangedFiles: 1,
      policy: REPO_POLICY,
    });
    assert.equal(res.code, "excluded-path", excluded);
  }

  // Rename FROM excluded path and rename TO excluded path and deletion of excluded path.
  assert.equal(
    evaluateChangedFilesEligibility({
      files: [{ filename: "app/moved.ts", previous_filename: "scripts/old.mjs", status: "renamed", mode: "100644" }],
      filesComplete: true,
      reportedChangedFiles: 1,
      policy: REPO_POLICY,
    }).code,
    "excluded-path",
  );
  assert.equal(
    evaluateChangedFilesEligibility({
      files: [{ filename: "scripts/moved.mjs", previous_filename: "app/old.ts", status: "renamed", mode: "100644" }],
      filesComplete: true,
      reportedChangedFiles: 1,
      policy: REPO_POLICY,
    }).code,
    "excluded-path",
  );
  assert.equal(
    evaluateChangedFilesEligibility({
      files: [{ filename: ".npmrc", status: "removed", mode: "100644" }],
      filesComplete: true,
      reportedChangedFiles: 1,
      policy: REPO_POLICY,
    }).code,
    "excluded-path",
  );

  // Symlink, submodule, incomplete diff, count mismatch, empty diff, non-full scopes.
  assert.equal(
    evaluateChangedFilesEligibility({
      files: [{ filename: "app/link", status: "added", mode: "120000" }],
      filesComplete: true,
      reportedChangedFiles: 1,
      policy: REPO_POLICY,
    }).code,
    "symlink-not-allowed",
  );
  assert.equal(
    evaluateChangedFilesEligibility({
      files: [{ filename: "vendor/sub", status: "added", mode: "160000" }],
      filesComplete: true,
      reportedChangedFiles: 1,
      policy: REPO_POLICY,
    }).code,
    "submodule-not-allowed",
  );
  assert.equal(
    evaluateChangedFilesEligibility({
      files: [{ filename: "vendor/sub", status: "modified", patch: "@@ -1 +1 @@\n+Subproject commit " + HEAD }],
      filesComplete: true,
      reportedChangedFiles: 1,
      policy: REPO_POLICY,
    }).code,
    "submodule-not-allowed",
  );
  assert.equal(
    evaluateChangedFilesEligibility({
      files: [{ filename: "app/localization.ts", status: "modified" }],
      filesComplete: false,
      reportedChangedFiles: 1,
      policy: REPO_POLICY,
    }).code,
    "incomplete-diff",
  );
  assert.equal(
    evaluateChangedFilesEligibility({
      files: [{ filename: "app/localization.ts", status: "modified" }],
      filesComplete: true,
      reportedChangedFiles: 2,
      policy: REPO_POLICY,
    }).code,
    "diff-count-mismatch",
  );
  assert.equal(
    evaluateChangedFilesEligibility({
      files: [{ filename: "docs/plans/full-ci-comment-dispatch.md", status: "modified" }],
      filesComplete: true,
      reportedChangedFiles: 1,
      policy: REPO_POLICY,
    }).code,
    "scope-not-full",
  );
  assert.equal(
    evaluateChangedFilesEligibility({
      files: [{ filename: "tests/rendered-html.test.mjs", status: "modified" }],
      filesComplete: true,
      reportedChangedFiles: 1,
      policy: REPO_POLICY,
    }).code,
    "scope-not-full",
  );
});

test("verifyApprovalAndRequest enforces identity, expiry, revocation, permissions, activation window, and freshness", () => {
  const valid = makeFixture();
  const ok = verifyApprovalAndRequest(valid);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.postInputs, {
    ref: "feat/story-copy",
    inputs: { head_sha: HEAD, base_sha: BASE, save_evidence: "false" },
  });

  // Stale default branch, comment predating activation, unauthorized commenter/reviewer.
  assert.equal(verifyApprovalAndRequest({ ...makeFixture(), trustedDefaultSha: OTHER_SHA }).code, "stale-default-source");
  assert.equal(verifyApprovalAndRequest(makeFixture({ commentCreatedAt: "2026-12-10T08:59:59Z" })).code, "comment-predates-activation");
  assert.equal(verifyApprovalAndRequest(makeFixture({ commenterPermission: "read" })).code, "commenter-not-authorized");

  // Fork PR, closed PR, unknown mergeability, base not included, head/base moved, legacy concurrency.
  const fork = makeFixture();
  fork.pullRequest.head.repo.id = 999999;
  assert.equal(verifyApprovalAndRequest(fork).code, "fork-pr-not-allowed");

  const closed = makeFixture();
  closed.pullRequest.state = "closed";
  assert.equal(verifyApprovalAndRequest(closed).code, "pr-not-open");

  const unknownMerge = makeFixture();
  unknownMerge.pullRequest.mergeable = null;
  assert.equal(verifyApprovalAndRequest(unknownMerge).code, "pr-not-mergeable");

  assert.equal(verifyApprovalAndRequest({ ...makeFixture(), baseIncluded: false }).code, "base-not-included");
  assert.equal(verifyApprovalAndRequest({ ...makeFixture(), workflowCancelInProgressFalse: false }).code, "legacy-concurrency-config");

  // Review states, commit_id mismatch, edited body digest mismatch, missing review, incomplete reviews.
  for (const badState of ["PENDING", "DISMISSED", "CHANGES_REQUESTED"]) {
    const f = makeFixture();
    f.reviews[0].state = badState;
    assert.equal(verifyApprovalAndRequest(f).code, "disallowed-review-state", badState);
  }
  const approvedState = makeFixture();
  approvedState.reviews[0].state = "APPROVED";
  assert.equal(verifyApprovalAndRequest(approvedState).ok, true);

  const edited = makeFixture();
  edited.reviews[0].body += " ";
  assert.equal(verifyApprovalAndRequest(edited).code, "review-digest-mismatch");

  const wrongCommit = makeFixture();
  wrongCommit.reviews[0].commit_id = OTHER_SHA;
  assert.equal(verifyApprovalAndRequest(wrongCommit).code, "review-commit-mismatch");

  assert.equal(verifyApprovalAndRequest({ ...makeFixture(), reviews: [] }).code, "approval-review-not-found");
  assert.equal(verifyApprovalAndRequest({ ...makeFixture(), reviewsComplete: false }).code, "incomplete-reviews");

  // Expiry boundaries and policy digest mismatch.
  assert.equal(verifyApprovalAndRequest({ ...makeFixture(), now: "2026-12-11T09:59:59Z" }).code, "approval-expired");
  assert.equal(verifyApprovalAndRequest({ ...makeFixture({ expiresAt: "2026-12-11T10:00:01Z" }) }).code, "approval-expiry-too-long");
  assert.equal(verifyApprovalAndRequest({ ...makeFixture({ expiresAt: "2026-12-10T10:00:00Z" }) }).code, "approval-expiry-before-submit");
  assert.equal(verifyApprovalAndRequest({ ...makeFixture(), policyDigest: "f".repeat(64) }).code, "policy-digest-mismatch");

  // Explicit revocation review blocks; malformed authorized cancellation fails closed; unauthorized revocation ignored.
  const revoked = makeFixture();
  revoked.reviews.push({
    id: 7001002,
    state: "COMMENTED",
    commit_id: HEAD,
    submitted_at: "2026-12-10T11:00:00Z",
    author_association: "OWNER",
    user: { login: "review-user" },
    body: formatCancellationBlock({
      repositoryId: REPO_POLICY.repository_id,
      pr: 160,
      targetReviewId: 7001001,
      reason: "superseded",
    }),
  });
  assert.equal(verifyApprovalAndRequest(revoked).code, "approval-revoked");

  const malformedCancel = makeFixture();
  malformedCancel.reviews.push({
    id: 7001003,
    state: "COMMENTED",
    commit_id: HEAD,
    submitted_at: "2026-12-10T11:05:00Z",
    author_association: "OWNER",
    user: { login: "review-user" },
    body: `${CANCELLATION_MARKER_START}\n{"broken":\n${MARKER_END}`,
  });
  assert.equal(verifyApprovalAndRequest(malformedCancel).code, "unparseable-cancellation-review");

  const unauthCancel = makeFixture();
  unauthCancel.reviews.push({
    id: 7001004,
    state: "COMMENTED",
    commit_id: HEAD,
    submitted_at: "2026-12-10T11:05:00Z",
    author_association: "NONE",
    user: { login: "outsider" },
    body: formatCancellationBlock({
      repositoryId: REPO_POLICY.repository_id,
      pr: 160,
      targetReviewId: 7001001,
    }),
  });
  unauthCancel.reviewPermissionsByLogin.outsider = "read";
  assert.equal(verifyApprovalAndRequest(unauthCancel).ok, true);
});
