import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  APPROVAL_MARKER_START,
  CANCELLATION_MARKER_START,
  EXPECTED_API_BASE_URL,
  EXPECTED_API_VERSION,
  EXPECTED_MODE,
  MARKER_END,
  computePolicyDigest,
  computeReviewBodyDigest,
  diffImmutableGitTrees,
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
import { readImmutableGitDiff } from "../../scripts/ci-dispatch/github.mjs";

const HEAD = "a".repeat(40);
const BASE = "b".repeat(40);
const OTHER_SHA = "c".repeat(40);
const BLOB_A = "1".repeat(40);
const BLOB_B = "2".repeat(40);
const { policy: REPO_POLICY, policyDigest: REPO_POLICY_DIGEST } = loadPolicyFromFile();

function makeRestFile({ filename, status = "modified", sha = BLOB_B, previous_filename = undefined, patch = "@@ -1 +1 @@\n+line" }) {
  // Real GitHub REST /pulls/{pr}/files shape: NO mode/type/is_symlink/is_submodule fields!
  return {
    sha,
    filename,
    status,
    additions: 1,
    deletions: status === "added" ? 0 : 1,
    changes: status === "added" ? 1 : 2,
    blob_url: `https://github.com/5gmt/mind-forever-voyaging/blob/${HEAD}/${filename}`,
    raw_url: `https://github.com/5gmt/mind-forever-voyaging/raw/${HEAD}/${filename}`,
    contents_url: `https://api.github.com/repos/5gmt/mind-forever-voyaging/contents/${filename}?ref=${HEAD}`,
    patch,
    ...(previous_filename !== undefined ? { previous_filename } : {}),
  };
}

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
  const immutableDiff = overrides.immutableDiff ?? diffImmutableGitTrees({
    baseSha: BASE,
    headSha: HEAD,
    baseTree: [{ path: "app/localization.ts", mode: "100644", type: "blob", sha: BLOB_A }],
    headTree: [{ path: "app/localization.ts", mode: "100644", type: "blob", sha: BLOB_B }],
    baseTruncated: false,
    headTruncated: false,
  });

  return {
    policy: REPO_POLICY,
    policyDigest: REPO_POLICY_DIGEST,
    trustedDefaultSha: BASE,
    currentTargetSha: BASE,
    now: overrides.now ?? "2026-12-10T12:00:00Z",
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
    immutableDiff,
    files: overrides.files ?? [makeRestFile({ filename: "app/localization.ts", status: "modified", sha: BLOB_B })],
    filesComplete: true,
    workflowCancelInProgressFalse: true,
    digest,
    command,
  };
}

function makeTempGitRepo(t) {
  const dir = mkdtempSync(join(tmpdir(), "amfv-diff-fixture-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, {
    cwd: dir,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "ci-test",
      GIT_AUTHOR_EMAIL: "ci@example.invalid",
      GIT_COMMITTER_NAME: "ci-test",
      GIT_COMMITTER_EMAIL: "ci@example.invalid",
    },
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
  git("init", "--quiet", "--initial-branch=main");
  return { dir, git, gitDir: join(dir, ".git") };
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

test("real Git immutable diff + actual REST /files shapes catch added/removed/type-changed symlinks, gitlinks, excluded renames, truncation, and same-count moving PRs", t => {
  // 1. Real Git repo: regular file, symlink added, symlink removed, regular->symlink type change, gitlink 160000, rename across exclusions.
  const { dir, git, gitDir } = makeTempGitRepo(t);
  mkdirSync(join(dir, "app"), { recursive: true });
  mkdirSync(join(dir, "scripts"), { recursive: true });
  writeFileSync(join(dir, "app/localization.ts"), "export const a = 1;\n");
  writeFileSync(join(dir, "scripts/helper.mjs"), "export const h = 1;\n");
  symlinkSync("localization.ts", join(dir, "app/existing-link"));
  git("add", ".");
  git("commit", "--quiet", "-m", "base");
  const baseSha = git("rev-parse", "HEAD");

  // 1a. Regular file modification -> eligible when REST /files (no mode field!) matches immutable diff.
  git("checkout", "--quiet", "-b", "regular", baseSha);
  writeFileSync(join(dir, "app/localization.ts"), "export const a = 2;\n");
  git("commit", "--quiet", "-am", "regular edit");
  const regularHead = git("rev-parse", "HEAD");
  const regularBlobSha = git("rev-parse", `${regularHead}:app/localization.ts`);
  const regularDiff = readImmutableGitDiff({ gitDir, baseSha, headSha: regularHead });
  assert.equal(regularDiff.ok, true);
  assert.equal(
    evaluateChangedFilesEligibility({
      immutableDiff: regularDiff,
      baseSha,
      headSha: regularHead,
      files: [makeRestFile({ filename: "app/localization.ts", status: "modified", sha: regularBlobSha })],
      filesComplete: true,
      reportedChangedFiles: 1,
      policy: REPO_POLICY,
    }).ok,
    true,
  );

  // Counterexample: same-count moving PR REST response (1 file, different path OR amended blob SHA) -> REJECTED!
  assert.equal(
    evaluateChangedFilesEligibility({
      immutableDiff: regularDiff,
      baseSha,
      headSha: regularHead,
      files: [makeRestFile({ filename: "app/other.ts", status: "modified", sha: regularBlobSha })],
      filesComplete: true,
      reportedChangedFiles: 1,
      policy: REPO_POLICY,
    }).code,
    "diff-snapshot-mismatch",
  );
  assert.equal(
    evaluateChangedFilesEligibility({
      immutableDiff: regularDiff,
      baseSha,
      headSha: regularHead,
      files: [makeRestFile({ filename: "app/localization.ts", status: "modified", sha: OTHER_SHA })],
      filesComplete: true,
      reportedChangedFiles: 1,
      policy: REPO_POLICY,
    }).code,
    "diff-snapshot-mismatch",
  );

  // 1b. Added symlink: REST /files has NO mode field (just a 1-line patch!), yet immutable diff catches 120000!
  git("checkout", "--quiet", "-b", "add-symlink", baseSha);
  symlinkSync("localization.ts", join(dir, "app/link"));
  git("add", "app/link");
  git("commit", "--quiet", "-m", "add symlink");
  const addSymHead = git("rev-parse", "HEAD");
  const addSymBlob = git("rev-parse", `${addSymHead}:app/link`);
  assert.equal(
    evaluateChangedFilesEligibility({
      immutableDiff: readImmutableGitDiff({ gitDir, baseSha, headSha: addSymHead }),
      baseSha,
      headSha: addSymHead,
      files: [makeRestFile({ filename: "app/link", status: "added", sha: addSymBlob, patch: "@@ -0,0 +1 @@\n+localization.ts" })],
      filesComplete: true,
      reportedChangedFiles: 1,
      policy: REPO_POLICY,
    }).code,
    "symlink-not-allowed",
  );

  // 1c. Removed symlink (120000 -> 000000) -> REJECTED!
  git("checkout", "--quiet", "-b", "remove-symlink", baseSha);
  unlinkSync(join(dir, "app/existing-link"));
  git("commit", "--quiet", "-am", "remove symlink");
  const rmSymHead = git("rev-parse", "HEAD");
  assert.equal(
    evaluateChangedFilesEligibility({
      immutableDiff: readImmutableGitDiff({ gitDir, baseSha, headSha: rmSymHead }),
      baseSha,
      headSha: rmSymHead,
      files: [makeRestFile({ filename: "app/existing-link", status: "removed", sha: BLOB_A })],
      filesComplete: true,
      reportedChangedFiles: 1,
      policy: REPO_POLICY,
    }).code,
    "symlink-not-allowed",
  );

  // 1d. Type change regular -> symlink (100644 -> 120000) -> REJECTED!
  git("checkout", "--quiet", "-b", "typechange-symlink", baseSha);
  unlinkSync(join(dir, "app/localization.ts"));
  symlinkSync("target.ts", join(dir, "app/localization.ts"));
  git("add", "app/localization.ts");
  git("commit", "--quiet", "-m", "typechange regular to symlink");
  const tcHead = git("rev-parse", "HEAD");
  assert.equal(
    evaluateChangedFilesEligibility({
      immutableDiff: readImmutableGitDiff({ gitDir, baseSha, headSha: tcHead }),
      baseSha,
      headSha: tcHead,
      files: [makeRestFile({ filename: "app/localization.ts", status: "modified", sha: git("rev-parse", `${tcHead}:app/localization.ts`) })],
      filesComplete: true,
      reportedChangedFiles: 1,
      policy: REPO_POLICY,
    }).code,
    "symlink-not-allowed",
  );

  // 1e. Real gitlink (mode 160000) -> REJECTED!
  git("checkout", "--quiet", "-b", "add-gitlink", baseSha);
  git("update-index", "--add", "--cacheinfo", `160000,${baseSha},vendor/sub`);
  git("commit", "--quiet", "-m", "add gitlink");
  const gitlinkHead = git("rev-parse", "HEAD");
  assert.equal(
    evaluateChangedFilesEligibility({
      immutableDiff: readImmutableGitDiff({ gitDir, baseSha, headSha: gitlinkHead }),
      baseSha,
      headSha: gitlinkHead,
      files: [makeRestFile({ filename: "vendor/sub", status: "added", sha: baseSha, patch: "" })],
      filesComplete: true,
      reportedChangedFiles: 1,
      policy: REPO_POLICY,
    }).code,
    "submodule-not-allowed",
  );

  // 1f. Rename OUT of excluded path and rename INTO excluded path -> BOTH REJECTED!
  git("checkout", "--quiet", "-b", "rename-from-excluded", baseSha);
  git("mv", "scripts/helper.mjs", "app/moved-helper.mjs");
  git("commit", "--quiet", "-m", "rename out of scripts");
  const renOutHead = git("rev-parse", "HEAD");
  assert.equal(
    evaluateChangedFilesEligibility({
      immutableDiff: readImmutableGitDiff({ gitDir, baseSha, headSha: renOutHead }),
      baseSha,
      headSha: renOutHead,
      files: [makeRestFile({
        filename: "app/moved-helper.mjs",
        previous_filename: "scripts/helper.mjs",
        status: "renamed",
        sha: git("rev-parse", `${renOutHead}:app/moved-helper.mjs`),
      })],
      filesComplete: true,
      reportedChangedFiles: 1,
      policy: REPO_POLICY,
    }).code,
    "excluded-path",
  );

  git("checkout", "--quiet", "-b", "rename-to-excluded", baseSha);
  git("mv", "app/localization.ts", "scripts/moved-loc.mjs");
  git("commit", "--quiet", "-m", "rename into scripts");
  const renInHead = git("rev-parse", "HEAD");
  assert.equal(
    evaluateChangedFilesEligibility({
      immutableDiff: readImmutableGitDiff({ gitDir, baseSha, headSha: renInHead }),
      baseSha,
      headSha: renInHead,
      files: [makeRestFile({
        filename: "scripts/moved-loc.mjs",
        previous_filename: "app/localization.ts",
        status: "renamed",
        sha: git("rev-parse", `${renInHead}:scripts/moved-loc.mjs`),
      })],
      filesComplete: true,
      reportedChangedFiles: 1,
      policy: REPO_POLICY,
    }).code,
    "excluded-path",
  );

  // 2. Excluded path patterns, truncation, unknown mode, duplicate entries, missing entries, non-full scopes.
  for (const excluded of [
    ".github/workflows/ci.yml",
    ".github/ci-dispatch-policy.json",
    "scripts/ci-scope.mjs",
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
    const imm = diffImmutableGitTrees({
      baseSha: BASE,
      headSha: HEAD,
      baseTree: [{ path: excluded, mode: "100644", type: "blob", sha: BLOB_A }],
      headTree: [{ path: excluded, mode: "100644", type: "blob", sha: BLOB_B }],
      baseTruncated: false,
      headTruncated: false,
    });
    assert.equal(
      evaluateChangedFilesEligibility({
        immutableDiff: imm,
        baseSha: BASE,
        headSha: HEAD,
        files: [makeRestFile({ filename: excluded, sha: BLOB_B })],
        filesComplete: true,
        reportedChangedFiles: 1,
        policy: REPO_POLICY,
      }).code,
      "excluded-path",
      excluded,
    );
  }

  // Truncated OR missing/non-boolean truncated flag -> fail closed.
  for (const badTrunc of [
    { baseTruncated: false, headTruncated: true },
    { baseTruncated: undefined, headTruncated: false },
    { baseTruncated: false, headTruncated: null },
    { baseTruncated: "false", headTruncated: false },
  ]) {
    const truncated = diffImmutableGitTrees({
      baseSha: BASE,
      headSha: HEAD,
      baseTree: [],
      headTree: [{ path: "app/localization.ts", mode: "100644", type: "blob", sha: BLOB_B }],
      ...badTrunc,
    });
    assert.equal(
      evaluateChangedFilesEligibility({ immutableDiff: truncated, baseSha: BASE, headSha: HEAD, policy: REPO_POLICY }).code,
      "truncated-tree",
    );
  }

  // Duplicate path in tree -> fail closed.
  const dupTree = diffImmutableGitTrees({
    baseSha: BASE,
    headSha: HEAD,
    baseTree: [],
    headTree: [
      { path: "app/localization.ts", mode: "100644", type: "blob", sha: BLOB_A },
      { path: "app/localization.ts", mode: "100644", type: "blob", sha: BLOB_B },
    ],
    baseTruncated: false,
    headTruncated: false,
  });
  assert.equal(dupTree.code, "duplicate-diff-path");

  // Unknown Git mode -> fail closed.
  const badModeTree = diffImmutableGitTrees({
    baseSha: BASE,
    headSha: HEAD,
    baseTree: [],
    headTree: [{ path: "app/weird", mode: "100664", type: "blob", sha: BLOB_B }],
    baseTruncated: false,
    headTruncated: false,
  });
  assert.equal(badModeTree.code, "unsupported-file-mode");

  // Real-shaped REST /pulls/{pr}/files cross-check: SHA required, removed SHA verified, status correspondence, rename contradictions.
  const modImm = diffImmutableGitTrees({
    baseSha: BASE,
    headSha: HEAD,
    baseTree: [{ path: "app/localization.ts", mode: "100644", type: "blob", sha: BLOB_A }],
    headTree: [{ path: "app/localization.ts", mode: "100644", type: "blob", sha: BLOB_B }],
    baseTruncated: false,
    headTruncated: false,
  });
  // Missing or malformed REST sha -> rejected.
  assert.equal(
    evaluateChangedFilesEligibility({
      immutableDiff: modImm,
      baseSha: BASE,
      headSha: HEAD,
      files: [{ ...makeRestFile({ filename: "app/localization.ts" }), sha: undefined }],
      filesComplete: true,
      reportedChangedFiles: 1,
      policy: REPO_POLICY,
    }).code,
    "invalid-diff-sha",
  );
  assert.equal(
    evaluateChangedFilesEligibility({
      immutableDiff: modImm,
      baseSha: BASE,
      headSha: HEAD,
      files: [{ ...makeRestFile({ filename: "app/localization.ts" }), sha: "not-a-sha" }],
      filesComplete: true,
      reportedChangedFiles: 1,
      policy: REPO_POLICY,
    }).code,
    "invalid-diff-sha",
  );
  // Status mismatch: REST claims added when immutable diff says modified -> rejected.
  assert.equal(
    evaluateChangedFilesEligibility({
      immutableDiff: modImm,
      baseSha: BASE,
      headSha: HEAD,
      files: [makeRestFile({ filename: "app/localization.ts", status: "added", sha: BLOB_B })],
      filesComplete: true,
      reportedChangedFiles: 1,
      policy: REPO_POLICY,
    }).code,
    "diff-status-mismatch",
  );
  // Non-renamed carrying previous_filename -> rejected.
  assert.equal(
    evaluateChangedFilesEligibility({
      immutableDiff: modImm,
      baseSha: BASE,
      headSha: HEAD,
      files: [makeRestFile({ filename: "app/localization.ts", status: "modified", sha: BLOB_B, previous_filename: "app/old.ts" })],
      filesComplete: true,
      reportedChangedFiles: 1,
      policy: REPO_POLICY,
    }).code,
    "diff-status-mismatch",
  );
  // Unknown REST status -> rejected.
  assert.equal(
    evaluateChangedFilesEligibility({
      immutableDiff: modImm,
      baseSha: BASE,
      headSha: HEAD,
      files: [makeRestFile({ filename: "app/localization.ts", status: "copied", sha: BLOB_B })],
      filesComplete: true,
      reportedChangedFiles: 1,
      policy: REPO_POLICY,
    }).code,
    "unsupported-diff-status",
  );

  // Removed file: valid oldSha accepted; wrong sha or mismatched status rejected.
  const delImm = diffImmutableGitTrees({
    baseSha: BASE,
    headSha: HEAD,
    baseTree: [{ path: "app/old.ts", mode: "100644", type: "blob", sha: BLOB_A }],
    headTree: [],
    baseTruncated: false,
    headTruncated: false,
  });
  assert.equal(
    evaluateChangedFilesEligibility({
      immutableDiff: delImm,
      baseSha: BASE,
      headSha: HEAD,
      files: [makeRestFile({ filename: "app/old.ts", status: "removed", sha: BLOB_A })],
      filesComplete: true,
      reportedChangedFiles: 1,
      policy: REPO_POLICY,
    }).ok,
    true,
  );
  assert.equal(
    evaluateChangedFilesEligibility({
      immutableDiff: delImm,
      baseSha: BASE,
      headSha: HEAD,
      files: [makeRestFile({ filename: "app/old.ts", status: "removed", sha: BLOB_B })],
      filesComplete: true,
      reportedChangedFiles: 1,
      policy: REPO_POLICY,
    }).code,
    "diff-snapshot-mismatch",
  );
  assert.equal(
    evaluateChangedFilesEligibility({
      immutableDiff: delImm,
      baseSha: BASE,
      headSha: HEAD,
      files: [makeRestFile({ filename: "app/old.ts", status: "modified", sha: BLOB_A })],
      filesComplete: true,
      reportedChangedFiles: 1,
      policy: REPO_POLICY,
    }).code,
    "diff-status-mismatch",
  );

  // Regular-file chmod (100644 -> 100755) with REST status "changed" and matching SHA -> accepted.
  const chmodImm = diffImmutableGitTrees({
    baseSha: BASE,
    headSha: HEAD,
    baseTree: [{ path: "app/helper.ts", mode: "100644", type: "blob", sha: BLOB_A }],
    headTree: [{ path: "app/helper.ts", mode: "100755", type: "blob", sha: BLOB_A }],
    baseTruncated: false,
    headTruncated: false,
  });
  assert.equal(
    evaluateChangedFilesEligibility({
      immutableDiff: chmodImm,
      baseSha: BASE,
      headSha: HEAD,
      files: [makeRestFile({ filename: "app/helper.ts", status: "changed", sha: BLOB_A })],
      filesComplete: true,
      reportedChangedFiles: 1,
      policy: REPO_POLICY,
    }).ok,
    true,
  );

  // Contradictory/duplicate rename endpoints -> rejected.
  const renameImm = diffImmutableGitTrees({
    baseSha: BASE,
    headSha: HEAD,
    baseTree: [{ path: "app/from.ts", mode: "100644", type: "blob", sha: BLOB_A }],
    headTree: [
      { path: "app/to1.ts", mode: "100644", type: "blob", sha: BLOB_A },
      { path: "app/to2.ts", mode: "100644", type: "blob", sha: BLOB_B },
    ],
    baseTruncated: false,
    headTruncated: false,
  });
  assert.equal(
    evaluateChangedFilesEligibility({
      immutableDiff: renameImm,
      baseSha: BASE,
      headSha: HEAD,
      files: [
        makeRestFile({ filename: "app/to1.ts", status: "renamed", previous_filename: "app/from.ts", sha: BLOB_A }),
        makeRestFile({ filename: "app/to2.ts", status: "renamed", previous_filename: "app/from.ts", sha: BLOB_B }),
      ],
      filesComplete: true,
      reportedChangedFiles: 2,
      policy: REPO_POLICY,
    }).code,
    "duplicate-diff-path",
  );
  const singleRenameImm = diffImmutableGitTrees({
    baseSha: BASE,
    headSha: HEAD,
    baseTree: [{ path: "app/from.ts", mode: "100644", type: "blob", sha: BLOB_A }],
    headTree: [{ path: "app/to1.ts", mode: "100644", type: "blob", sha: BLOB_A }],
    baseTruncated: false,
    headTruncated: false,
  });
  assert.equal(
    evaluateChangedFilesEligibility({
      immutableDiff: singleRenameImm,
      baseSha: BASE,
      headSha: HEAD,
      files: [
        makeRestFile({ filename: "app/from.ts", status: "removed", sha: BLOB_A }),
        makeRestFile({ filename: "app/to1.ts", status: "renamed", previous_filename: "app/from.ts", sha: BLOB_A }),
      ],
      filesComplete: true,
      reportedChangedFiles: 2,
      policy: REPO_POLICY,
    }).code,
    "duplicate-diff-path",
  );

  // Non-full scopes (docs / verify) -> rejected.
  for (const lightPath of ["docs/plans/full-ci-comment-dispatch.md", "tests/rendered-html.test.mjs"]) {
    const imm = diffImmutableGitTrees({
      baseSha: BASE,
      headSha: HEAD,
      baseTree: [{ path: lightPath, mode: "100644", type: "blob", sha: BLOB_A }],
      headTree: [{ path: lightPath, mode: "100644", type: "blob", sha: BLOB_B }],
      baseTruncated: false,
      headTruncated: false,
    });
    assert.equal(
      evaluateChangedFilesEligibility({
        immutableDiff: imm,
        baseSha: BASE,
        headSha: HEAD,
        files: [makeRestFile({ filename: lightPath, sha: BLOB_B })],
        filesComplete: true,
        reportedChangedFiles: 1,
        policy: REPO_POLICY,
      }).code,
      "scope-not-full",
      lightPath,
    );
  }
});

test("verifyApprovalAndRequest enforces identity, timestamp ordering, expiry, revocation, permissions, activation window, and freshness", () => {
  const valid = makeFixture();
  const ok = verifyApprovalAndRequest(valid);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.postInputs, {
    ref: "feat/story-copy",
    inputs: { head_sha: HEAD, base_sha: BASE, save_evidence: "false" },
  });

  // Timestamp ordering: review.submitted_at <= comment.created_at <= now.
  assert.equal(verifyApprovalAndRequest(makeFixture({ commentCreatedAt: "2026-12-10T09:59:59Z" })).code, "comment-predates-review");
  assert.equal(verifyApprovalAndRequest(makeFixture({ commentCreatedAt: "2026-12-10T12:00:01Z", now: "2026-12-10T12:00:00Z" })).code, "comment-in-future");

  assert.equal(verifyApprovalAndRequest({ ...makeFixture(), trustedDefaultSha: OTHER_SHA }).code, "stale-default-source");
  assert.equal(verifyApprovalAndRequest(makeFixture({ commentCreatedAt: "2026-12-10T08:59:59Z" })).code, "comment-predates-activation");
  assert.equal(verifyApprovalAndRequest(makeFixture({ commenterPermission: "read" })).code, "commenter-not-authorized");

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

  assert.equal(verifyApprovalAndRequest(makeFixture({ now: "2026-12-11T09:59:59Z" })).code, "approval-expired");
  assert.equal(verifyApprovalAndRequest(makeFixture({ expiresAt: "2026-12-11T10:00:01Z" })).code, "approval-expiry-too-long");
  assert.equal(verifyApprovalAndRequest(makeFixture({ expiresAt: "2026-12-10T10:00:00Z" })).code, "approval-expiry-before-submit");
  assert.equal(verifyApprovalAndRequest({ ...makeFixture(), policyDigest: "f".repeat(64) }).code, "policy-digest-mismatch");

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
