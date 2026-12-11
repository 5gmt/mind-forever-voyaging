import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fullRunTitle } from "../../scripts/ci-readiness.mjs";
import {
  diffImmutableGitTrees,
  formatApprovalBlock,
  formatDispatchCommand,
  loadPolicyFromFile,
} from "../../scripts/ci-dispatch/contract.mjs";
import {
  createDisabledLedger,
  enableLedger,
  evaluateExistingRunsGate,
  normalizeTuple,
  serializeLedger,
} from "../../scripts/ci-dispatch/state.mjs";
import {
  createBareGitLedgerStore,
  createGitHubDispatchClient,
} from "../../scripts/ci-dispatch/github.mjs";
import {
  EXPECTED_DISPATCH_WORKFLOW_PATH,
  checkFullWorkflowCancelInProgressFalse,
  formatSafeStdoutRecord,
  formatStepSummary,
  runDispatchCli,
  validateActionsEnvironment,
  verifyTrustedCheckout,
} from "../../scripts/ci-dispatch/cli.mjs";

const REPO_ROOT = resolve(new URL("../..", import.meta.url).pathname);
const POLICY_PATH = resolve(REPO_ROOT, ".github/ci-dispatch-policy.json");
const { policy, policyDigest } = loadPolicyFromFile(POLICY_PATH);

const BASE = "a".repeat(40);
const HEAD = "b".repeat(40);
const HEAD_OTHER = "c".repeat(40);
const BLOB_OLD = "1".repeat(40);
const BLOB_NEW = "2".repeat(40);

function makeResponse(status, body = "", headers = {}) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    status,
    headers: { get: name => lower[name.toLowerCase()] ?? null },
    async text() { return text; },
  };
}

function makeActionsEnv(overrides = {}) {
  return {
    GITHUB_ACTIONS: "true",
    GITHUB_EVENT_NAME: "issue_comment",
    GITHUB_REPOSITORY: policy.repository,
    GITHUB_REPOSITORY_ID: String(policy.repository_id),
    GITHUB_REF: `refs/heads/${policy.target_branch}`,
    GITHUB_WORKFLOW_REF: `${policy.repository}/${EXPECTED_DISPATCH_WORKFLOW_PATH}@refs/heads/${policy.target_branch}`,
    GITHUB_WORKFLOW_SHA: BASE,
    GITHUB_SHA: BASE,
    GITHUB_RUN_ID: "77001",
    GITHUB_RUN_ATTEMPT: "1",
    GITHUB_TOKEN: "ghs_test_scoped_token_never_leak",
    ...overrides,
  };
}

function makeCommentEvent({ pr = 160, commentId = 99101, body, action = "created", isPr = true, repoOverrides = {} } = {}) {
  return {
    action,
    repository: {
      id: policy.repository_id,
      full_name: policy.repository,
      default_branch: policy.target_branch,
      ...repoOverrides,
    },
    issue: {
      number: pr,
      title: "UNTRUSTED_PR_TITLE_DO_NOT_ECHO",
      ...(isPr ? { pull_request: { url: `https://api.github.com/repos/${policy.repository}/pulls/${pr}` } } : {}),
    },
    comment: {
      id: commentId,
      body,
      created_at: "2026-12-10T11:00:00Z",
      author_association: "OWNER",
      user: { login: "coordinator" },
    },
  };
}

function makeApprovalArtifacts({ pr = 160, head = HEAD, base = BASE, reviewId = 8801 } = {}) {
  const block = formatApprovalBlock({
    repositoryId: policy.repository_id,
    pr,
    head,
    base,
    baseRef: policy.target_branch,
    policyDigest,
    expiresAt: "2026-12-11T09:00:00Z",
  });
  const body = `UNTRUSTED_REVIEW_NOTE_DO_NOT_ECHO\n\n${block}\n`;
  const { digest, command } = formatDispatchCommand({ reviewId, reviewBody: body });
  return {
    reviewId,
    digest,
    command,
    review: {
      id: reviewId,
      state: "COMMENTED",
      commit_id: head,
      submitted_at: "2026-12-10T10:00:00Z",
      author_association: "OWNER",
      user: { login: "reviewer" },
      body,
    },
  };
}

function makePrObject(prNumber = 160, head = HEAD, base = BASE, ref = "feat/normal-app-change") {
  return {
    number: prNumber,
    state: "open",
    mergeable: true,
    changed_files: 1,
    base: {
      ref: policy.target_branch,
      sha: base,
      repo: { id: policy.repository_id, full_name: policy.repository },
    },
    head: {
      ref,
      sha: head,
      repo: { id: policy.repository_id, full_name: policy.repository },
    },
  };
}

function makeRestFile(filename = "app/localization.ts", sha = BLOB_NEW) {
  return {
    sha,
    filename,
    status: "modified",
    additions: 1,
    deletions: 1,
    changes: 2,
    blob_url: `https://github.com/${policy.repository}/blob/${HEAD}/${filename}`,
    raw_url: `https://github.com/${policy.repository}/raw/${HEAD}/${filename}`,
    contents_url: `https://api.github.com/repos/${policy.repository}/contents/${filename}`,
    patch: "@@ -1 +1 @@\n+updated",
  };
}

test("ci-dispatch.yml enforces issue_comment created, job-scoped Option C concurrency, least permissions, SHA-pinned trusted checkout, workflow SHA binding, and no PR execution", () => {
  const dispatchYml = readFileSync(resolve(REPO_ROOT, ".github/workflows/ci-dispatch.yml"), "utf8");
  const fullYml = readFileSync(resolve(REPO_ROOT, ".github/workflows/ci.yml"), "utf8");

  assert.match(dispatchYml, /^name: CI dispatch$/m);
  assert.match(dispatchYml, /^on:\n {2}issue_comment:\n {4}types: \[created\]$/m);
  assert.doesNotMatch(dispatchYml, /pull_request_target|workflow_dispatch|edited|deleted/);

  // Top-level empty permissions + job-level exact least privileges (no write to issues/PRs/packages/id-token).
  assert.match(dispatchYml, /^permissions: \{\}$/m);
  const jobPerms = dispatchYml.match(/^ {4}permissions:\n((?: {6}.*\n)+)/m)?.[1];
  assert.ok(jobPerms);
  const permPairs = [...jobPerms.matchAll(/^ {6}([a-z-]+): ([a-z]+)$/gm)].map(([, k, v]) => `${k}:${v}`);
  assert.deepEqual(permPairs.sort(), ["actions:write", "contents:write", "issues:read", "pull-requests:read"]);

  // Job-scoped repository-fixed concurrency group with Option C (so skipped ordinary comments don't displace pending eligible runs).
  assert.doesNotMatch(dispatchYml, /^concurrency:/m);
  const conc = dispatchYml.match(/^ {4}concurrency:\n((?: {6}.*\n)+)/m)?.[1];
  assert.ok(conc);
  assert.match(conc, /^ {6}group: ci-dispatch-controller-\$\{\{ github\.repository \}\}$/m);
  assert.match(conc, /^ {6}cancel-in-progress: false$/m);
  assert.doesNotMatch(conc, /^ {6}queue:/m);

  // Coarse pre-filter excludes non-PR issues and ordinary comments.
  assert.match(dispatchYml, /github\.event_name == 'issue_comment'/);
  assert.match(dispatchYml, /github\.event\.action == 'created'/);
  assert.match(dispatchYml, /github\.event\.issue\.pull_request != null/);
  assert.match(dispatchYml, /startsWith\(github\.event\.comment\.body, '\/amfv full run '\)/);

  // Bounded job and step timeouts.
  assert.match(dispatchYml, /^ {4}timeout-minutes: 10$/m);
  assert.match(dispatchYml, /^ {8}timeout-minutes: 8$/m);

  // All uses: pinned to exact reviewed 40-char SHAs.
  const uses = [...dispatchYml.matchAll(/uses: ([^\s#]+)/g)].map(m => m[1]);
  assert.deepEqual(uses, [
    "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1",
    "actions/setup-node@48b55a011bda9f5d6aeb4c2d9c7362e8dae4041e",
  ]);
  assert.match(dispatchYml, /ref: \$\{\{ github\.sha \}\}/);
  assert.match(dispatchYml, /persist-credentials: false/);
  assert.match(dispatchYml, /package-manager-cache: false/);
  assert.match(dispatchYml, /node-version: '22'/);
  assert.match(dispatchYml, /GITHUB_WORKFLOW_SHA: \$\{\{ github\.workflow_sha \}\}/);

  // Never interpolate untrusted comment/PR strings in run:, never run npm ci/install, no continue-on-error.
  const runLines = [...dispatchYml.matchAll(/^\s+run:.*$/gm)].map(m => m[0]);
  assert.deepEqual(runLines, ["        run: node scripts/ci-dispatch/cli.mjs"]);
  assert.doesNotMatch(dispatchYml, /npm ci|npm install|continue-on-error|upload-artifact|download-artifact/);

  // Existing Full workflow retains cancel-in-progress: false.
  assert.equal(checkFullWorkflowCancelInProgressFalse(fullYml), true);
  assert.equal(checkFullWorkflowCancelInProgressFalse(fullYml.replace("cancel-in-progress: false", "cancel-in-progress: true")), false);
});

test("validateActionsEnvironment and verifyTrustedCheckout fail closed on mismatched repo, workflow ref/SHA, dirty tree, or non-PR issue", t => {
  const { command } = makeApprovalArtifacts();
  const validEnv = makeActionsEnv();
  const validEvent = makeCommentEvent({ body: command });

  const ok = validateActionsEnvironment({ env: validEnv, eventPayload: validEvent, policy });
  assert.equal(ok.ok, true);
  assert.equal(ok.workflowSha, BASE);
  assert.equal(ok.invocationId, "gh-77001-1");

  // Environment trust-boundary violations (including missing/invalid/mismatched GITHUB_WORKFLOW_SHA).
  for (const [label, envPatch, expectedCode] of [
    ["not actions", { GITHUB_ACTIONS: "false" }, "not-github-actions"],
    ["wrong event", { GITHUB_EVENT_NAME: "pull_request" }, "unexpected-event-name"],
    ["wrong repo", { GITHUB_REPOSITORY: "other/repo" }, "env-repository-mismatch"],
    ["wrong repo id", { GITHUB_REPOSITORY_ID: "999" }, "env-repository-id-mismatch"],
    ["wrong ref", { GITHUB_REF: "refs/heads/feat/pr" }, "env-ref-mismatch"],
    ["wrong workflow ref", { GITHUB_WORKFLOW_REF: `${policy.repository}/.github/workflows/ci-dispatch.yml@refs/heads/feat/pr` }, "env-workflow-ref-mismatch"],
    ["bad sha", { GITHUB_SHA: "not-a-sha" }, "env-sha-invalid"],
    ["missing workflow sha", { GITHUB_WORKFLOW_SHA: undefined }, "env-workflow-sha-invalid"],
    ["invalid workflow sha", { GITHUB_WORKFLOW_SHA: "not-a-sha" }, "env-workflow-sha-invalid"],
    ["mismatched workflow sha", { GITHUB_WORKFLOW_SHA: HEAD }, "env-workflow-sha-mismatch"],
    ["bad run attempt", { GITHUB_RUN_ATTEMPT: "0" }, "env-run-id-invalid"],
  ]) {
    assert.equal(
      validateActionsEnvironment({ env: makeActionsEnv(envPatch), eventPayload: validEvent, policy }).code,
      expectedCode,
      label,
    );
  }

  // Event payload trust-boundary violations.
  assert.equal(
    validateActionsEnvironment({ env: validEnv, eventPayload: makeCommentEvent({ body: command, action: "edited" }), policy }).code,
    "comment-not-created",
  );
  assert.equal(
    validateActionsEnvironment({ env: validEnv, eventPayload: makeCommentEvent({ body: command, isPr: false }), policy }).code,
    "not-a-pull-request",
  );
  assert.equal(
    validateActionsEnvironment({
      env: validEnv,
      eventPayload: makeCommentEvent({ body: command, repoOverrides: { default_branch: "main" } }),
      policy,
    }).code,
    "event-repository-mismatch",
  );

  // Real temporary Git checkout verification: clean exact HEAD passes; wrong SHA / dirty / bad ci.yml fail.
  const tmpRepo = mkdtempSync(join(tmpdir(), "amfv-trusted-checkout-"));
  t.after(() => rmSync(tmpRepo, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: tmpRepo, encoding: "utf8" }).trim();
  git("init", "--quiet");
  git("config", "user.email", "ci@example.invalid");
  git("config", "user.name", "CI test");
  mkdirSync(join(tmpRepo, ".github/workflows"), { recursive: true });
  writeFileSync(join(tmpRepo, ".github/ci-dispatch-policy.json"), readFileSync(POLICY_PATH));
  writeFileSync(join(tmpRepo, ".github/workflows/ci.yml"), readFileSync(resolve(REPO_ROOT, ".github/workflows/ci.yml")));
  git("add", ".");
  git("commit", "--quiet", "-m", "trusted default");
  const head = git("rev-parse", "HEAD");

  const cleanCheck = verifyTrustedCheckout({ repoRoot: tmpRepo, expectedSha: head });
  assert.equal(cleanCheck.ok, true);
  assert.equal(cleanCheck.policyDigest, policyDigest);
  assert.equal(cleanCheck.workflowCancelInProgressFalse, true);

  assert.equal(verifyTrustedCheckout({ repoRoot: tmpRepo, expectedSha: HEAD }).code, "trusted-checkout-sha-mismatch");

  // Dirty working tree -> rejected.
  writeFileSync(join(tmpRepo, "stray.txt"), "dirty\n");
  assert.equal(verifyTrustedCheckout({ repoRoot: tmpRepo, expectedSha: head }).code, "trusted-checkout-dirty");
  rmSync(join(tmpRepo, "stray.txt"));

  // Legacy ci.yml concurrency -> flagged false.
  writeFileSync(
    join(tmpRepo, ".github/workflows/ci.yml"),
    readFileSync(resolve(REPO_ROOT, ".github/workflows/ci.yml"), "utf8").replace("cancel-in-progress: false", "cancel-in-progress: true"),
  );
  git("add", ".");
  git("commit", "--quiet", "-m", "legacy cancel");
  const legacyHead = git("rev-parse", "HEAD");
  const legacyCheck = verifyTrustedCheckout({ repoRoot: tmpRepo, expectedSha: legacyHead });
  assert.equal(legacyCheck.ok, true);
  assert.equal(legacyCheck.workflowCancelInProgressFalse, false);
});

test("runDispatchCli fails closed on uninitialized state branch, disabled ledger, stale default, ordinary comment, excluded diff, busy manual run, and enforces pilot_restriction", async t => {
  const { review, command } = makeApprovalArtifacts({ pr: 160, head: HEAD, base: BASE, reviewId: 8801 });
  const trustedCheckoutOk = () => ({
    ok: true,
    headSha: BASE,
    policy,
    policyDigest,
    workflowCancelInProgressFalse: true,
  });

  // 1. Uninitialized state branch (real client HTTP 404) -> 0 writes, 0 POSTs, exitCode 1.
  {
    const writeMethods = [];
    const client = createGitHubDispatchClient({
      policy,
      token: "ghs_test_token",
      fetchImpl: async (url, init) => {
        if (init.method !== "GET") writeMethods.push(`${init.method} ${url}`);
        if (url.endsWith(`/git/ref/heads/${policy.state_branch}`)) return makeResponse(404, { message: "Not Found" });
        throw new Error(`Unexpected call ${init.method} ${url}`);
      },
    });
    const out = await runDispatchCli({
      env: makeActionsEnv(),
      repoRoot: REPO_ROOT,
      eventPayload: makeCommentEvent({ body: command }),
      github: client,
      ledgerStore: client,
      verifyCheckout: trustedCheckoutOk,
      writeSummary: () => {},
    });
    assert.equal(out.exitCode, 1);
    assert.equal(out.result.code, "state-branch-uninitialized");
    assert.equal(out.result.postCount, 0);
    assert.deepEqual(writeMethods, []);
  }

  // 2. Disabled ledger -> 0 writes, 0 POSTs, exitCode 1.
  {
    const bareRepoDir = mkdtempSync(join(tmpdir(), "amfv-cli-disabled-"));
    t.after(() => rmSync(bareRepoDir, { recursive: true, force: true }));
    execFileSync("git", ["init", "--bare", "--quiet", bareRepoDir], { stdio: "ignore" });
    const store = createBareGitLedgerStore({ bareRepoDir, policy });
    store.initDisabledLedger({ policyDigest, adoptedSourceSha: BASE, now: "2026-12-10T09:00:00Z" });
    let apiCalls = 0;
    const mockGh = {
      async getTargetBranchSha() { apiCalls += 1; return BASE; },
    };
    const out = await runDispatchCli({
      env: makeActionsEnv(),
      repoRoot: REPO_ROOT,
      eventPayload: makeCommentEvent({ body: command }),
      github: mockGh,
      ledgerStore: store,
      verifyCheckout: trustedCheckoutOk,
      writeSummary: () => {},
    });
    assert.equal(out.exitCode, 1);
    assert.equal(out.result.code, "controller-disabled");
    assert.equal(out.result.postCount, 0);
    assert.equal(apiCalls, 0);
  }

  // 3. Ordinary comment / missing token -> 0 API calls, 0 POSTs.
  {
    let apiCalls = 0;
    const mockGh = { async getTargetBranchSha() { apiCalls += 1; return BASE; } };
    const ordinary = await runDispatchCli({
      env: makeActionsEnv(),
      repoRoot: REPO_ROOT,
      eventPayload: makeCommentEvent({ body: "/amfv full run please" }),
      github: mockGh,
      ledgerStore: mockGh,
      verifyCheckout: trustedCheckoutOk,
      writeSummary: () => {},
    });
    assert.equal(ordinary.exitCode, 1);
    assert.equal(ordinary.result.code, "invalid-command-syntax");
    assert.equal(apiCalls, 0);

    const noToken = await runDispatchCli({
      env: makeActionsEnv({ GITHUB_TOKEN: "" }),
      repoRoot: REPO_ROOT,
      eventPayload: makeCommentEvent({ body: command }),
      verifyCheckout: trustedCheckoutOk,
      writeSummary: () => {},
    });
    assert.equal(noToken.exitCode, 1);
    assert.equal(noToken.result.code, "missing-github-token");
  }

  // 4. Stale default, excluded diff, busy manual run, and exact pilot_restriction match/mismatch.
  for (const scenario of ["stale-default", "excluded-diff", "manual-run-busy", "pilot-mismatch", "pilot-match"]) {
    const bareRepoDir = mkdtempSync(join(tmpdir(), `amfv-cli-${scenario}-`));
    t.after(() => rmSync(bareRepoDir, { recursive: true, force: true }));
    execFileSync("git", ["init", "--bare", "--quiet", bareRepoDir], { stdio: "ignore" });
    const store = createBareGitLedgerStore({ bareRepoDir, policy });
    const init = store.initDisabledLedger({ policyDigest, adoptedSourceSha: BASE, now: "2026-12-10T09:00:00Z" });
    const pilot = scenario === "pilot-mismatch"
      ? { pr: 999, review_id: 8801, head: HEAD, base: BASE, mode: policy.mode }
      : scenario === "pilot-match"
        ? { pr: 160, review_id: 8801, head: HEAD, base: BASE, mode: policy.mode }
        : null;
    const enabled = enableLedger(init.ledger, policy, {
      policyDigest,
      adoptedSourceSha: BASE,
      now: "2026-12-10T09:30:00Z",
      pilotRestriction: pilot,
    });
    const enableCas = await store.compareAndSwapLedger({
      expectedParentSha: init.commitSha,
      nextLedger: enabled,
      message: "enable for scenario",
    });
    assert.equal(enableCas.ok, true);

    let postCount = 0;
    const filePath = scenario === "excluded-diff" ? ".github/workflows/ci-dispatch.yml" : "app/localization.ts";
    const runs = scenario === "manual-run-busy"
      ? [{
        id: 55001,
        repository: { id: policy.repository_id, full_name: policy.repository },
        path: policy.workflow_path,
        workflow_id: 330896169,
        event: "workflow_dispatch",
        head_sha: HEAD_OTHER,
        head_branch: "feat/other",
        display_title: fullRunTitle(HEAD_OTHER, BASE),
        status: "in_progress",
        conclusion: null,
        run_attempt: 1,
        run_started_at: "2026-12-10T10:55:00Z",
      }]
      : [];
    const mockGh = {
      async getTargetBranchSha() { return scenario === "stale-default" ? HEAD_OTHER : BASE; },
      async getBranchSha(branch) { return branch === policy.target_branch ? (scenario === "stale-default" ? HEAD_OTHER : BASE) : HEAD; },
      async getPullRequest() { return makePrObject(160, HEAD, BASE); },
      async isBaseIncluded() { return true; },
      async getImmutableDiff() {
        return diffImmutableGitTrees({
          baseSha: BASE,
          headSha: HEAD,
          baseTree: [{ path: filePath, mode: "100644", type: "blob", sha: BLOB_OLD }],
          headTree: [{ path: filePath, mode: "100644", type: "blob", sha: BLOB_NEW }],
          baseTruncated: false,
          headTruncated: false,
        });
      },
      async listPullRequestReviews() { return { reviews: [review], complete: true }; },
      async listPullRequestFiles() { return { files: [makeRestFile(filePath, BLOB_NEW)], complete: true }; },
      async getUserRepositoryPermission() { return "admin"; },
      async listFullWorkflowRuns() { return { runs, complete: true }; },
      async listWorkflowRunAttemptJobs() { return { jobs: [], complete: true }; },
      async getWorkflowRun(runId) {
        return {
          ok: true,
          status: 200,
          run: {
            id: runId,
            repository: { id: policy.repository_id, full_name: policy.repository },
            path: policy.workflow_path,
            workflow_id: 330896169,
            event: "workflow_dispatch",
            head_sha: HEAD,
            head_branch: "feat/normal-app-change",
            display_title: fullRunTitle(HEAD, BASE),
            status: "queued",
            conclusion: null,
            run_attempt: 1,
            created_at: "2026-12-10T11:01:00Z",
            run_started_at: "2026-12-10T11:01:05Z",
          },
          error: null,
        };
      },
      async dispatchWorkflow() {
        postCount += 1;
        return { ok: true, status: 200, workflowRunId: 880001 };
      },
    };

    const writtenSummaries = [];
    const out = await runDispatchCli({
      env: makeActionsEnv(),
      repoRoot: REPO_ROOT,
      eventPayload: makeCommentEvent({ body: command }),
      github: mockGh,
      ledgerStore: store,
      verifyCheckout: trustedCheckoutOk,
      now: () => "2026-12-10T11:01:00Z",
      writeSummary: text => { writtenSummaries.push(text); },
    });

    if (scenario === "pilot-match") {
      assert.equal(out.exitCode, 0);
      assert.equal(out.result.code, "dispatched-verified");
      assert.equal(postCount, 1);
      // Even on dispatched-verified, CI passed and Merge approved MUST be false!
      assert.equal(out.stdoutRecord.ciPassed, false);
      assert.equal(out.stdoutRecord.mergeApproved, false);
      assert.match(writtenSummaries[0], /Full CI passed \| `false`/);
      assert.match(writtenSummaries[0], /Merge approved \| `false`/);
    } else {
      assert.equal(out.exitCode, 1, scenario);
      assert.equal(postCount, 0, scenario);
      assert.equal(out.result.postCount, 0, scenario);
    }
  }
});

test("C1-2 carry-over checks: strict getBranchSha/readLedger ref & object type, dedicated workflow path/id rejection, and zero untrusted text in summary/stdout/ledger", async t => {
  // 1. Real client getBranchSha requires exact ref AND object.type === "commit".
  for (const [label, body, expectedCode] of [
    ["missing ref", { object: { type: "commit", sha: BASE } }, "branch-ref-identity-mismatch"],
    ["wrong ref", { ref: "refs/heads/other", object: { type: "commit", sha: BASE } }, "branch-ref-identity-mismatch"],
    ["non-commit object type", { ref: `refs/heads/${policy.target_branch}`, object: { type: "tag", sha: BASE } }, "branch-ref-non-commit"],
    ["missing object type", { ref: `refs/heads/${policy.target_branch}`, object: { sha: BASE } }, "branch-ref-non-commit"],
  ]) {
    const client = createGitHubDispatchClient({
      policy,
      token: "tok",
      fetchImpl: async () => makeResponse(200, body),
    });
    await assert.rejects(() => client.getTargetBranchSha(), err => err.reasonCode === expectedCode, label);
  }
  const goodBranchClient = createGitHubDispatchClient({
    policy,
    token: "tok",
    fetchImpl: async () => makeResponse(200, { ref: `refs/heads/${policy.target_branch}`, object: { type: "commit", sha: BASE } }),
  });
  assert.equal(await goodBranchClient.getTargetBranchSha(), BASE);

  // 2. Real client readLedger enforces exact ref/type/commit/tree/blob identities and truncated===false.
  const disabledLedger = createDisabledLedger({ policy, policyDigest, adoptedSourceSha: BASE, now: "2026-12-10T09:00:00Z" });
  const encodedLedger = Buffer.from(serializeLedger(disabledLedger, policy), "utf8").toString("base64");
  const commitSha = "4".repeat(40);
  const treeSha = "5".repeat(40);
  const blobSha = "6".repeat(40);
  const makeLedgerClient = (overrides = {}) => createGitHubDispatchClient({
    policy,
    token: "tok",
    fetchImpl: async url => {
      if (url.endsWith(`/git/ref/heads/${policy.state_branch}`)) {
        return makeResponse(200, overrides.ref ?? { ref: `refs/heads/${policy.state_branch}`, object: { type: "commit", sha: commitSha } });
      }
      if (url.endsWith(`/git/commits/${commitSha}`)) {
        return makeResponse(200, overrides.commit ?? { sha: commitSha, tree: { sha: treeSha } });
      }
      if (url.endsWith(`/git/trees/${treeSha}`)) {
        return makeResponse(200, overrides.tree ?? {
          sha: treeSha,
          truncated: false,
          tree: [{ path: policy.state_file, mode: "100644", type: "blob", sha: blobSha }],
        });
      }
      if (url.endsWith(`/git/blobs/${blobSha}`)) {
        return makeResponse(200, overrides.blob ?? { sha: blobSha, encoding: "base64", content: encodedLedger });
      }
      throw new Error(`Unexpected URL ${url}`);
    },
  });
  assert.equal((await makeLedgerClient().readLedger()).commitSha, commitSha);
  await assert.rejects(() => makeLedgerClient({ ref: { object: { type: "commit", sha: commitSha } } }).readLedger(), err => err.reasonCode === "state-ref-identity-mismatch");
  await assert.rejects(() => makeLedgerClient({ ref: { ref: `refs/heads/${policy.state_branch}`, object: { type: "tag", sha: commitSha } } }).readLedger(), err => err.reasonCode === "state-ref-identity-mismatch");
  await assert.rejects(() => makeLedgerClient({ tree: { sha: treeSha, tree: [{ path: policy.state_file, mode: "100644", type: "blob", sha: blobSha }] } }).readLedger(), err => err.reasonCode === "state-tree-invalid");
  await assert.rejects(() => makeLedgerClient({ blob: { sha: HEAD_OTHER, encoding: "base64", content: encodedLedger } }).readLedger(), err => err.reasonCode === "state-blob-invalid");

  // 3. Dedicated Full workflow runs listing rejects unexpected workflow path & conflicting workflow_id (never silently ignores busy entry!).
  const tuple = normalizeTuple({
    repository: policy.repository,
    repositoryId: policy.repository_id,
    pr: 160,
    head: HEAD,
    base: BASE,
    mode: policy.mode,
  });
  assert.equal(
    evaluateExistingRunsGate({
      policy,
      tuple,
      prNumber: 160,
      visibleFullRuns: [{
        id: 66001,
        repository: { id: policy.repository_id, full_name: policy.repository },
        path: ".github/workflows/other.yml",
        workflow_id: 999,
        event: "workflow_dispatch",
        head_sha: HEAD_OTHER,
        status: "in_progress",
        conclusion: null,
        run_attempt: 1,
      }],
      runsComplete: true,
      latestTupleRunJobs: [],
      jobsComplete: true,
    }).code,
    "unexpected-workflow-run-path",
  );
  assert.equal(
    evaluateExistingRunsGate({
      policy,
      tuple,
      prNumber: 160,
      visibleFullRuns: [
        {
          id: 66002,
          repository: { id: policy.repository_id, full_name: policy.repository },
          path: policy.workflow_path,
          workflow_id: 330896169,
          event: "workflow_dispatch",
          head_sha: HEAD_OTHER,
          status: "completed",
          conclusion: "success",
          run_attempt: 1,
        },
        {
          id: 66003,
          repository: { id: policy.repository_id, full_name: policy.repository },
          path: policy.workflow_path,
          workflow_id: 999999999,
          event: "workflow_dispatch",
          head_sha: HEAD_OTHER,
          status: "completed",
          conclusion: "success",
          run_attempt: 1,
        },
      ],
      runsComplete: true,
      latestTupleRunJobs: [],
      jobsComplete: true,
    }).code,
    "inconsistent-workflow-id",
  );

  // 4. Untrusted display_title / PR title / review note / raw transport exception NEVER leak into summary, stdout, or persisted ledger!
  {
    const bareRepoDir = mkdtempSync(join(tmpdir(), "amfv-cli-redaction-"));
    t.after(() => rmSync(bareRepoDir, { recursive: true, force: true }));
    execFileSync("git", ["init", "--bare", "--quiet", bareRepoDir], { stdio: "ignore" });
    const store = createBareGitLedgerStore({ bareRepoDir, policy });
    const init = store.initDisabledLedger({ policyDigest, adoptedSourceSha: BASE, now: "2026-12-10T09:00:00Z" });
    const enabled = enableLedger(init.ledger, policy, { policyDigest, adoptedSourceSha: BASE, now: "2026-12-10T09:30:00Z" });
    assert.equal((await store.compareAndSwapLedger({ expectedParentSha: init.commitSha, nextLedger: enabled, message: "enable" })).ok, true);

    const { review, command } = makeApprovalArtifacts({ pr: 160, head: HEAD, base: BASE, reviewId: 8899 });
    let listCalls = 0;
    const mockGh = {
      async getTargetBranchSha() { return BASE; },
      async getBranchSha() { return HEAD; },
      async getPullRequest() { return makePrObject(160, HEAD, BASE); },
      async isBaseIncluded() { return true; },
      async getImmutableDiff() {
        return diffImmutableGitTrees({
          baseSha: BASE,
          headSha: HEAD,
          baseTree: [{ path: "app/localization.ts", mode: "100644", type: "blob", sha: BLOB_OLD }],
          headTree: [{ path: "app/localization.ts", mode: "100644", type: "blob", sha: BLOB_NEW }],
          baseTruncated: false,
          headTruncated: false,
        });
      },
      async listPullRequestReviews() { return { reviews: [review], complete: true }; },
      async listPullRequestFiles() { return { files: [makeRestFile("app/localization.ts", BLOB_NEW)], complete: true }; },
      async getUserRepositoryPermission() { return "admin"; },
      async listFullWorkflowRuns() {
        listCalls += 1;
        if (listCalls === 2) {
          return {
            runs: [{
              id: 77701,
              repository: { id: policy.repository_id, full_name: policy.repository },
              path: policy.workflow_path,
              workflow_id: 330896169,
              event: "workflow_dispatch",
              head_sha: HEAD,
              display_title: "UNTRUSTED_DISPLAY_TITLE_SECRET_LEAK",
              status: "completed",
              conclusion: "failure",
              run_attempt: 1,
              run_started_at: "2026-12-10T10:50:00Z",
              updated_at: "2026-12-10T10:59:00Z",
            }],
            complete: true,
          };
        }
        return { runs: [], complete: true };
      },
      async listWorkflowRunAttemptJobs() { return { jobs: [], complete: true }; },
      async dispatchWorkflow() { throw new Error("Must not dispatch"); },
    };

    const out = await runDispatchCli({
      env: makeActionsEnv(),
      repoRoot: REPO_ROOT,
      eventPayload: makeCommentEvent({ body: command }),
      github: mockGh,
      ledgerStore: store,
      verifyCheckout: () => ({ ok: true, headSha: BASE, policy, policyDigest, workflowCancelInProgressFalse: true }),
      now: () => "2026-12-10T11:01:00Z",
      writeSummary: () => {},
    });
    assert.equal(out.exitCode, 1);
    assert.equal(out.result.code, "pre-post-ambiguous-same-head-run-title");
    assert.equal(out.result.postCount, 0);

    const allSurfaces = [
      out.summaryMarkdown,
      JSON.stringify(out.stdoutRecord),
      JSON.stringify(store.readLedger().ledger),
      formatStepSummary(out.result, { prNumber: 160 }),
      JSON.stringify(formatSafeStdoutRecord(out.result, { prNumber: 160 })),
    ].join("\n");
    for (const forbidden of [
      "UNTRUSTED_DISPLAY_TITLE_SECRET_LEAK",
      "UNTRUSTED_PR_TITLE_DO_NOT_ECHO",
      "UNTRUSTED_REVIEW_NOTE_DO_NOT_ECHO",
      "ghs_test_scoped_token_never_leak",
    ]) {
      assert.equal(allSurfaces.includes(forbidden), false, `must not leak ${forbidden}`);
    }
  }
});

test("runDispatchCli never fabricates not-consumed or postCount=0 on unexpected controller exceptions while preserving genuine zero on disabled/404", async t => {
  const trustedCheckoutOk = () => ({
    ok: true,
    headSha: BASE,
    policy,
    policyDigest,
    workflowCancelInProgressFalse: true,
  });

  const makeEnabledFixture = async (reviewId, suffix) => {
    const bareRepoDir = mkdtempSync(join(tmpdir(), `amfv-cli-p1-${suffix}-`));
    t.after(() => rmSync(bareRepoDir, { recursive: true, force: true }));
    execFileSync("git", ["init", "--bare", "--quiet", bareRepoDir], { stdio: "ignore" });
    const store = createBareGitLedgerStore({ bareRepoDir, policy });
    const init = store.initDisabledLedger({ policyDigest, adoptedSourceSha: BASE, now: "2026-12-10T09:00:00Z" });
    const enabled = enableLedger(init.ledger, policy, { policyDigest, adoptedSourceSha: BASE, now: "2026-12-10T09:30:00Z" });
    assert.equal((await store.compareAndSwapLedger({ expectedParentSha: init.commitSha, nextLedger: enabled, message: "enable" })).ok, true);
    const { review, command } = makeApprovalArtifacts({ pr: 160, head: HEAD, base: BASE, reviewId });
    return { store, review, command };
  };

  const makeHealthyMock = (review, { onDispatch }) => ({
    async getTargetBranchSha() { return BASE; },
    async getBranchSha() { return HEAD; },
    async getPullRequest() { return makePrObject(160, HEAD, BASE); },
    async isBaseIncluded() { return true; },
    async getImmutableDiff() {
      return diffImmutableGitTrees({
        baseSha: BASE,
        headSha: HEAD,
        baseTree: [{ path: "app/localization.ts", mode: "100644", type: "blob", sha: BLOB_OLD }],
        headTree: [{ path: "app/localization.ts", mode: "100644", type: "blob", sha: BLOB_NEW }],
        baseTruncated: false,
        headTruncated: false,
      });
    },
    async listPullRequestReviews() { return { reviews: [review], complete: true }; },
    async listPullRequestFiles() { return { files: [makeRestFile("app/localization.ts", BLOB_NEW)], complete: true }; },
    async getUserRepositoryPermission() { return "admin"; },
    async listFullWorkflowRuns() { return { runs: [], complete: true }; },
    async listWorkflowRunAttemptJobs() { return { jobs: [], complete: true }; },
    async getWorkflowRun(runId) {
      return {
        ok: true,
        status: 200,
        run: {
          id: runId,
          repository: { id: policy.repository_id, full_name: policy.repository },
          path: policy.workflow_path,
          workflow_id: 330896169,
          event: "workflow_dispatch",
          head_sha: HEAD,
          head_branch: "feat/normal-app-change",
          display_title: fullRunTitle(HEAD, BASE),
          status: "queued",
          conclusion: null,
          run_attempt: 1,
          created_at: "2026-12-10T11:01:00Z",
          run_started_at: "2026-12-10T11:01:05Z",
        },
        error: null,
      };
    },
    async dispatchWorkflow() {
      return onDispatch();
    },
  });

  // 1. Unexpected exception AFTER confirmed CAS and AFTER actual dispatchWorkflow POST (e.g., now() throws right after POST).
  {
    const { store, review, command } = await makeEnabledFixture(8911, "post-post");
    let observedPostCalls = 0;
    let dispatched = false;
    const github = makeHealthyMock(review, {
      onDispatch: () => {
        observedPostCalls += 1;
        dispatched = true;
        return { ok: true, status: 200, workflowRunId: 880911 };
      },
    });
    const out = await runDispatchCli({
      env: makeActionsEnv(),
      repoRoot: REPO_ROOT,
      eventPayload: makeCommentEvent({ body: command }),
      github,
      ledgerStore: store,
      verifyCheckout: trustedCheckoutOk,
      now: () => {
        if (dispatched) throw new Error("clock-failure-after-post");
        return "2026-12-10T11:01:00Z";
      },
      writeSummary: () => {},
    });
    assert.equal(observedPostCalls, 1);
    assert.equal(out.exitCode, 1);
    assert.equal(out.stdoutRecord.ciPassed, false);
    assert.equal(out.stdoutRecord.mergeApproved, false);
    // Durable consumption remains in bare ledger (no rollback/reset).
    const persisted = store.readLedger().ledger;
    assert.ok(persisted.consumed_reviews["8911"]);
    assert.ok(persisted.active_slot);
    // Must NEVER report not-consumed or postCount=0 after POST!
    assert.equal(out.result.consumptionDecision, "consumed-permanent");
    assert.equal(out.result.dispatchDecision, "uncertain-after-post-attempt");
    assert.equal(out.result.postCount, 1);
    assert.equal(out.stdoutRecord.postCount, 1);
    assert.equal(out.result.runId, 880911);
    assert.doesNotMatch(out.summaryMarkdown, /`not-consumed`/);
    assert.doesNotMatch(out.summaryMarkdown, /POST count \| `0`/);
    assert.match(out.summaryMarkdown, /POST count \| `1`/);
    assert.match(out.summaryMarkdown, /Full CI passed \| `false`/);
    assert.match(out.summaryMarkdown, /Merge approved \| `false`/);
  }

  // 2. Unexpected exception AFTER confirmed CAS consumption and BEFORE POST (postStartedAt now() throws).
  {
    const { store, review, command } = await makeEnabledFixture(8912, "post-consume");
    let observedPostCalls = 0;
    let nowCalls = 0;
    const github = makeHealthyMock(review, {
      onDispatch: () => {
        observedPostCalls += 1;
        return { ok: true, status: 200, workflowRunId: 880912 };
      },
    });
    const out = await runDispatchCli({
      env: makeActionsEnv(),
      repoRoot: REPO_ROOT,
      eventPayload: makeCommentEvent({ body: command }),
      github,
      ledgerStore: store,
      verifyCheckout: trustedCheckoutOk,
      now: () => {
        nowCalls += 1;
        // 1: first snapshot, 2: consumeApprovalAndReserve, 3: second snapshot, 4: final clock check, 5: postStartedAt (right before POST)
        if (nowCalls === 5) throw new Error("clock-failure-after-consume-before-post");
        return "2026-12-10T11:01:00Z";
      },
      writeSummary: () => {},
    });
    assert.equal(observedPostCalls, 0);
    assert.equal(out.exitCode, 1);
    assert.ok(store.readLedger().ledger.consumed_reviews["8912"]);
    assert.equal(out.result.consumptionDecision, "consumed-permanent");
    assert.equal(out.result.dispatchDecision, "unknown-inspect-ledger-and-runs");
    assert.equal(out.result.postCount, null);
    assert.equal(out.stdoutRecord.postCount, null);
    assert.match(out.summaryMarkdown, /POST count \| `unknown \(inspect ledger and runs\)`/);
    assert.doesNotMatch(out.summaryMarkdown, /`not-consumed`/);
  }

  // 3. Unexpected exception BEFORE consumption (e.g., clock throws during consumeApprovalAndReserve):
  // real ledger has 0 consumption and 0 POSTs, while CLI stays conservative (unknown, NOT fabricated 0/not-consumed).
  {
    const { store, review, command } = await makeEnabledFixture(8913, "pre-consume");
    let observedPostCalls = 0;
    let nowCalls = 0;
    const github = makeHealthyMock(review, {
      onDispatch: () => {
        observedPostCalls += 1;
        return { ok: true, status: 200, workflowRunId: 880913 };
      },
    });
    const out = await runDispatchCli({
      env: makeActionsEnv(),
      repoRoot: REPO_ROOT,
      eventPayload: makeCommentEvent({ body: command }),
      github,
      ledgerStore: store,
      verifyCheckout: trustedCheckoutOk,
      now: () => {
        nowCalls += 1;
        // 1: first snapshot; 2: inside consumeApprovalAndReserve before CAS
        if (nowCalls === 2) throw new Error("unexpected-clock-error-before-cas");
        return "2026-12-10T11:01:00Z";
      },
      writeSummary: () => {},
    });
    assert.equal(observedPostCalls, 0);
    assert.equal(Object.keys(store.readLedger().ledger.consumed_reviews).length, 0);
    assert.equal(store.readLedger().ledger.active_slot, null);
    assert.equal(out.exitCode, 1);
    assert.equal(out.result.consumptionDecision, "unknown-inspect-ledger");
    assert.equal(out.result.dispatchDecision, "unknown-inspect-ledger-and-runs");
    assert.equal(out.result.postCount, null);
    assert.equal(out.stdoutRecord.postCount, null);
    assert.match(out.summaryMarkdown, /POST count \| `unknown \(inspect ledger and runs\)`/);
  }

  // 4. Normal disabled and uninitialized 404 preserve genuine postCount=0 and not-consumed.
  {
    const { command } = makeApprovalArtifacts({ pr: 160, head: HEAD, base: BASE, reviewId: 8914 });
    const client404 = createGitHubDispatchClient({
      policy,
      token: "ghs_test_token",
      fetchImpl: async url => {
        if (url.endsWith(`/git/ref/heads/${policy.state_branch}`)) return makeResponse(404, { message: "Not Found" });
        throw new Error(`Unexpected ${url}`);
      },
    });
    const out404 = await runDispatchCli({
      env: makeActionsEnv(),
      repoRoot: REPO_ROOT,
      eventPayload: makeCommentEvent({ body: command }),
      github: client404,
      ledgerStore: client404,
      verifyCheckout: trustedCheckoutOk,
      writeSummary: () => {},
    });
    assert.equal(out404.exitCode, 1);
    assert.equal(out404.result.code, "state-branch-uninitialized");
    assert.equal(out404.stdoutRecord.postCount, 0);
    assert.equal(out404.stdoutRecord.consumptionDecision, "not-consumed");
    assert.match(out404.summaryMarkdown, /POST count \| `0`/);
  }

  // 5. Direct formatter defense: missing/null postCount never defaults to 0.
  assert.equal(formatSafeStdoutRecord({ code: "controller-unexpected-error" }).postCount, null);
  assert.match(formatStepSummary({ code: "controller-unexpected-error" }), /POST count \| `unknown \(inspect ledger and runs\)`/);
});
