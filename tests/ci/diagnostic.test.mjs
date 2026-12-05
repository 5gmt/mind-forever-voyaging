import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { groups } from "../../scripts/ci-e2e.mjs";
import { completeReport } from "../../scripts/ci-e2e-reporter.mjs";
import { packEvidence, restoreEvidence } from "../../scripts/ci-evidence.mjs";
import { evaluateRun, fullRunTitle } from "../../scripts/ci-readiness.mjs";
import {
  assertDiagnosticRemoteRef,
  assertIdentityMatchesExpected,
  assertIndependentExpectedIdentityPath,
  assertOriginMatchesRepository,
  assertPartHeaderIdentityMatches,
  buildPartHeaderIdentity,
  computeSelectionDigest,
  diagnosticIdentitySchema,
  diagnosticMode,
  diagnosticProvenanceFileName,
  extractGitHubActionsContext,
  inspectGitState,
  loadDiagnosticProvenance,
  maxPartHeaderIdentityBytes,
  parseGitHubWorkflowRef,
  requiredIdentityKeys,
  requiredPartHeaderIdentityKeys,
  resolveTraceTierSpec,
  validateDiagnosticIdentity,
  validateExpectedIdentity,
  validatePartHeaderIdentity,
  verifyRemoteGitRef,
} from "../../scripts/ci-diagnostic/identity.mjs";
import DiagnosticReporter, {
  diagnosticReportFileName,
  diagnosticReportSchema,
  evaluateDiagnosticReport,
  loadDiagnosticReport,
  notAcceptanceReason,
  verifyDiagnosticRunArtifacts,
} from "../../scripts/ci-diagnostic/reporter.mjs";
import { buildDiagnosticIdentity, parseRunnerArgs } from "../../scripts/ci-diagnostic/runner.mjs";
import {
  buildPlaywrightFilterArgs,
  formatCaseId,
  formatExactKey,
  parseSelectorCliArgs,
  resolveSelection,
  summarizeInventoryByGroup,
  verifyExactExecutionPlan,
} from "../../scripts/ci-diagnostic/selector.mjs";

const headSha = "a".repeat(40);
const baseSha = "b".repeat(40);
const otherSha = "c".repeat(40);

function makeValidIdentity(overrides = {}) {
  const executionType = overrides.executionType ?? "local";
  const selectedIds = overrides.selectedIds ?? (
    executionType === "remote" ? ["spec-1:chromium"] : ["spec-1:chromium", "spec-2:chromium"]
  );
  const traceTier = overrides.traceTier ?? "tier1";
  const packPolicy = Object.hasOwn(overrides, "packPolicy")
    ? overrides.packPolicy
    : resolveTraceTierSpec(traceTier).packPolicy;
  const baseObj = {
    schema: diagnosticIdentitySchema,
    mode: diagnosticMode,
    acceptanceEligible: false,
    repository: "5gmt/mind-forever-voyaging",
    head: headSha,
    base: baseSha,
    actualCheckout: headSha,
    baseIncluded: true,
    worktreeDirty: false,
    dirtyOptIn: false,
    executionType,
    runId: executionType === "remote" ? "987654321" : "local-1700000000000-1234-deadbeef",
    runAttempt: "1",
    workflowRef: executionType === "remote" ? "refs/heads/ci-diagnostic-test" : null,
    workflowPath: executionType === "remote" ? ".github/workflows/ci-diagnostic.yml" : null,
    selectorMode: "case",
    selectedIds,
    selectionCount: selectedIds.length,
    selectionDigest: computeSelectionDigest(selectedIds),
    traceTier,
    packPolicy,
  };
  return { ...baseObj, ...overrides };
}

function makePassingReport(identityOverrides = {}, reportOverrides = {}) {
  const identity = makeValidIdentity(identityOverrides);
  const expected = identity.selectedIds.map((id, i) => ({
    id,
    specId: id.split(":")[0],
    title: `case ${i + 1}`,
    file: "church-fieldwork.spec.ts",
    project: "chromium",
    group: "church",
  }));
  const results = expected.map(item => ({
    id: item.id,
    specId: item.specId,
    title: item.title,
    file: item.file,
    project: item.project,
    group: item.group,
    expectedStatus: "passed",
    status: "passed",
    retry: 0,
    durationMs: 42,
    timeoutMs: 30000,
    beforeHooksMs: 5,
    testBodyMs: 30,
    afterHooksMs: 7,
    workerCleanupMs: null,
    budgetUsagePct: 0.14,
    errors: [],
    attachments: [],
  }));
  const reportPhase = reportOverrides.reportPhase ?? "finalized";
  const defaultOutcomes = reportPhase === "provisional"
    ? {
        exitStatus: null,
        signal: null,
        refCheck: "pending",
        refCheckError: null,
        test: "passed",
        pack: "not-run",
        upload: "not-run",
      }
    : {
        exitStatus: 0,
        signal: null,
        refCheck: identity.executionType === "remote" ? "passed" : "not-applicable",
        refCheckError: null,
        test: "passed",
        pack: "not-run",
        upload: "not-run",
      };
  return {
    schema: diagnosticReportSchema,
    mode: diagnosticMode,
    reportPhase,
    acceptanceEligible: false,
    notAcceptanceReason,
    identity,
    expected,
    results,
    errors: [],
    playwrightStatus: "passed",
    durationMs: 84,
    outcomes: defaultOutcomes,
    verdict: reportPhase === "provisional" ? "diagnostic-incomplete" : "diagnostic-passed",
    evaluationReasons: [],
    ...reportOverrides,
  };
}

function makeRemoteActionsEnv(overrides = {}) {
  return {
    GITHUB_ACTIONS: "true",
    GITHUB_EVENT_NAME: "workflow_dispatch",
    GITHUB_REPOSITORY: "5gmt/mind-forever-voyaging",
    GITHUB_SHA: headSha,
    REVIEWED_HEAD: headSha,
    REVIEWED_BASE: baseSha,
    GITHUB_REF: "refs/heads/ci-diagnostic-test",
    GITHUB_WORKFLOW_REF: "5gmt/mind-forever-voyaging/.github/workflows/ci-diagnostic.yml@refs/heads/ci-diagnostic-test",
    DIAGNOSTIC_WORKFLOW_PATH: ".github/workflows/ci-diagnostic.yml",
    GITHUB_RUN_ID: "4242",
    GITHUB_RUN_ATTEMPT: "2",
    ...overrides,
  };
}

test("diagnostic identity rejects every missing key, wrong type, unknown key, digest mismatch and tier/pack mismatch", () => {
  const local = makeValidIdentity();
  const remote = makeValidIdentity({ executionType: "remote" });
  assert.deepEqual(validateDiagnosticIdentity(local), local);
  assert.deepEqual(validateDiagnosticIdentity(remote), remote);

  // Exact sorted JSON UTF-8 SHA-256 verification.
  const digestA = computeSelectionDigest(["z-case:chromium", "a-case:chromium"]);
  const digestB = computeSelectionDigest(["a-case:chromium", "z-case:chromium"]);
  const expectedHash = createHash("sha256").update('["a-case:chromium","z-case:chromium"]', "utf8").digest("hex");
  assert.equal(digestA, expectedHash);
  assert.equal(digestB, expectedHash);

  for (const key of requiredIdentityKeys) {
    const missing = makeValidIdentity();
    delete missing[key];
    assert.throws(() => validateDiagnosticIdentity(missing), new RegExp(`missing required key: ${key}`));
  }

  assert.throws(() => validateDiagnosticIdentity({ ...local, extraField: true }), /unexpected key: extraField/);
  assert.throws(() => validateDiagnosticIdentity(null), /plain object/);
  assert.throws(() => validateDiagnosticIdentity([]), /plain object/);

  const invalidMutations = [
    { schema: "ci-diagnostic-identity-v0" },
    { mode: "full" },
    { acceptanceEligible: true },
    { acceptanceEligible: "false" },
    { repository: "invalid-repo" },
    { head: "short" },
    { head: "0".repeat(40) },
    { head: "A".repeat(40) },
    { base: "not-a-sha" },
    { actualCheckout: otherSha },
    { baseIncluded: "true" },
    { worktreeDirty: 0 },
    { dirtyOptIn: "false" },
    { executionType: "cloud" },
    { runAttempt: "0" },
    { runAttempt: 1 },
    { selectorMode: "all" },
    { selectedIds: [] },
    { selectedIds: ["dup:chromium", "dup:chromium"] },
    { selectedIds: [" untrimmed:chromium "] },
    { selectedIds: ["ctrl\n:chromium"] },
    { selectedIds: [123] },
    { selectionCount: "2" },
    { selectionCount: 99 },
    { selectionDigest: "0".repeat(64) },
    { selectionDigest: "bad" },
    { traceTier: "tier3-full", packPolicy: "all" },
    { traceTier: "unknown", packPolicy: "tier1-only" },
    { traceTier: "tier1", packPolicy: "tier1+bounded" },
    { traceTier: "tier2-lite", packPolicy: "tier1-only" },
    { traceTier: "tier2-screens", packPolicy: "all" },
  ];

  for (const mutation of invalidMutations) {
    assert.throws(
      () => validateDiagnosticIdentity(makeValidIdentity(mutation)),
      `Expected rejection for mutation ${JSON.stringify(mutation)}`,
    );
  }
});

test("local and remote identities prevent spoofing, enforce initial remote profile and independent expected identity", t => {
  // Remote anti-spoofing and initial remote profile rejections (tier1 + 1 case only).
  for (const badRemote of [
    { executionType: "remote", worktreeDirty: true, dirtyOptIn: false },
    { executionType: "remote", worktreeDirty: false, dirtyOptIn: true },
    { executionType: "remote", baseIncluded: false },
    { executionType: "remote", runId: "local-123" },
    { executionType: "remote", runId: "0" },
    { executionType: "remote", workflowRef: null },
    { executionType: "remote", workflowRef: "refs/tags/v1.0.0" },
    { executionType: "remote", workflowRef: "refs/heads/" },
    { executionType: "remote", workflowRef: "refs/heads/a..b" },
    { executionType: "remote", workflowPath: null },
    { executionType: "remote", workflowPath: ".github/workflows/ci.yml" },
    { executionType: "remote", workflowPath: ".github/workflows/ci-fast.yml" },
    { executionType: "remote", workflowPath: "scripts/custom.yml" },
    { executionType: "remote", traceTier: "tier2-lite" },
    { executionType: "remote", traceTier: "tier2-screens" },
    { executionType: "remote", selectorMode: "group" },
    { executionType: "remote", selectorMode: "mixed" },
    { executionType: "remote", selectedIds: ["spec-1:chromium", "spec-2:chromium"] },
  ]) {
    assert.throws(
      () => validateDiagnosticIdentity(makeValidIdentity(badRemote)),
      `Expected remote anti-spoofing/profile rejection for ${JSON.stringify(badRemote)}`,
    );
  }

  // Local anti-spoofing rejections and dirty opt-in contract.
  for (const badLocal of [
    { executionType: "local", runId: "123456" },
    { executionType: "local", workflowRef: "refs/heads/main" },
    { executionType: "local", workflowPath: ".github/workflows/ci-diagnostic.yml" },
    { executionType: "local", worktreeDirty: true, dirtyOptIn: false },
  ]) {
    assert.throws(
      () => validateDiagnosticIdentity(makeValidIdentity(badLocal)),
      `Expected local anti-spoofing rejection for ${JSON.stringify(badLocal)}`,
    );
  }
  assert.doesNotThrow(() =>
    validateDiagnosticIdentity(makeValidIdentity({ executionType: "local", worktreeDirty: true, dirtyOptIn: true })),
  );

  // Expected identity comparison and cross-type blocking.
  const localExpected = makeValidIdentity({ executionType: "local" });
  const remoteExpected = makeValidIdentity({ executionType: "remote" });
  assert.doesNotThrow(() =>
    assertIdentityMatchesExpected(
      makeValidIdentity({ selectedIds: ["spec-2:chromium", "spec-1:chromium"] }),
      localExpected,
      { requiredExecutionType: "local" },
    ),
  );
  assert.throws(
    () => validateExpectedIdentity(localExpected, { requiredExecutionType: "remote" }),
    /does not match required remote/,
  );
  assert.throws(
    () => assertIdentityMatchesExpected(localExpected, remoteExpected),
    /Identity mismatch/,
  );
  for (const overrides of [
    { head: otherSha, actualCheckout: otherSha },
    { base: otherSha },
    { repository: "other/repo" },
    { runId: "local-other" },
    { runAttempt: "2" },
    { selectorMode: "group" },
    { traceTier: "tier2-lite" },
    { selectedIds: ["spec-1:chromium", "spec-3:chromium"] },
  ]) {
    assert.throws(
      () => assertIdentityMatchesExpected(makeValidIdentity(overrides), localExpected),
      /mismatch/i,
      `Expected mismatch for ${JSON.stringify(overrides)}`,
    );
  }

  // Expected identity path must be independent of downloaded artifact root.
  const dir = mkdtempSync(join(tmpdir(), "amfv-diag-indep-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const artifactDir = join(dir, "artifacts");
  const nestedExpected = join(artifactDir, "expected.json");
  const dotDotPrefixDir = join(artifactDir, "..foo");
  const independentExpected = join(dir, "expected.json");
  const symlinkOutside = join(dir, "linked-expected.json");
  mkdirSync(dotDotPrefixDir, { recursive: true });
  writeFileSync(nestedExpected, "{}\n");
  writeFileSync(independentExpected, "{}\n");
  symlinkSync(nestedExpected, symlinkOutside);

  assert.throws(() => assertIndependentExpectedIdentityPath(artifactDir, artifactDir), /independent/);
  assert.throws(() => assertIndependentExpectedIdentityPath(nestedExpected, artifactDir), /independent/);
  assert.throws(() => assertIndependentExpectedIdentityPath(join(dotDotPrefixDir, "e.json"), artifactDir), /independent/);
  assert.throws(() => assertIndependentExpectedIdentityPath(symlinkOutside, artifactDir), /independent/);
  assert.doesNotThrow(() => assertIndependentExpectedIdentityPath(independentExpected, artifactDir));
});

test("fixed-size part header identity handles long selection sets within 2 KiB, enforces remote profile and detects tampering", () => {
  const longIds = Array.from({ length: 250 }, (_, i) => `very-long-spec-identifier-${String(i).padStart(4, "0")}:chromium`);
  const fullLocal = makeValidIdentity({ executionType: "local", selectorMode: "group", selectedIds: longIds });
  const localHeader = buildPartHeaderIdentity(fullLocal);
  assert.ok(!Object.hasOwn(localHeader, "selectedIds"));
  assert.equal(localHeader.selectionCount, 250);
  assert.equal(localHeader.selectionDigest, fullLocal.selectionDigest);
  assert.ok(Buffer.byteLength(JSON.stringify(localHeader), "utf8") <= maxPartHeaderIdentityBytes);
  assert.deepEqual(validatePartHeaderIdentity(localHeader), localHeader);
  assert.doesNotThrow(() => assertPartHeaderIdentityMatches(localHeader, fullLocal, { requiredExecutionType: "local" }));

  const fullRemote = makeValidIdentity({ executionType: "remote" });
  const remoteHeader = buildPartHeaderIdentity(fullRemote);
  assert.ok(Buffer.byteLength(JSON.stringify(remoteHeader), "utf8") <= maxPartHeaderIdentityBytes);
  assert.doesNotThrow(() => assertPartHeaderIdentityMatches(remoteHeader, fullRemote, { requiredExecutionType: "remote" }));

  // Part header validator also enforces initial remote profile (tier1, single-case).
  for (const badHeader of [
    { traceTier: "tier2-lite", packPolicy: "tier1+bounded" },
    { traceTier: "tier2-screens", packPolicy: "tier1+bounded" },
    { selectorMode: "group" },
    { selectorMode: "mixed" },
    { selectionCount: 2 },
  ]) {
    assert.throws(
      () => validatePartHeaderIdentity({ ...remoteHeader, ...badHeader }),
      `Expected remote part header rejection for ${JSON.stringify(badHeader)}`,
    );
  }

  // Reject leaked selectedIds, missing fields, and mismatched digest/executionType.
  assert.throws(() => validatePartHeaderIdentity({ ...localHeader, selectedIds: longIds }), /unexpected key: selectedIds/);
  for (const key of requiredPartHeaderIdentityKeys) {
    const missing = { ...localHeader };
    delete missing[key];
    assert.throws(() => validatePartHeaderIdentity(missing), new RegExp(`missing required key: ${key}`));
  }
  assert.throws(
    () => assertPartHeaderIdentityMatches({ ...remoteHeader, selectionDigest: "f".repeat(64) }, fullRemote),
    /mismatch/,
  );
  assert.throws(
    () => assertPartHeaderIdentityMatches(remoteHeader, fullRemote, { requiredExecutionType: "local" }),
    /does not match required local/,
  );
});

test("remote Actions context extractor and origin check bind provenance to actual GitHub execution", () => {
  const validEnv = makeRemoteActionsEnv();
  const ctx = extractGitHubActionsContext(validEnv);
  assert.equal(ctx.repository, "5gmt/mind-forever-voyaging");
  assert.equal(ctx.workflowPath, ".github/workflows/ci-diagnostic.yml");
  assert.equal(ctx.workflowRef, "refs/heads/ci-diagnostic-test");
  assert.equal(ctx.runId, "4242");
  assert.equal(ctx.runAttempt, "2");

  // Optional DIAGNOSTIC_WORKFLOW_PATH can be omitted when matching GITHUB_WORKFLOW_REF is authoritative.
  const withoutOptionalPath = makeRemoteActionsEnv();
  delete withoutOptionalPath.DIAGNOSTIC_WORKFLOW_PATH;
  assert.equal(extractGitHubActionsContext(withoutOptionalPath).workflowPath, ".github/workflows/ci-diagnostic.yml");

  for (const requiredKey of [
    "GITHUB_ACTIONS",
    "GITHUB_EVENT_NAME",
    "GITHUB_REPOSITORY",
    "GITHUB_SHA",
    "REVIEWED_HEAD",
    "REVIEWED_BASE",
    "GITHUB_REF",
    "GITHUB_WORKFLOW_REF",
    "GITHUB_RUN_ID",
    "GITHUB_RUN_ATTEMPT",
  ]) {
    const missing = makeRemoteActionsEnv();
    delete missing[requiredKey];
    assert.throws(() => extractGitHubActionsContext(missing), `Expected error when missing ${requiredKey}`);
  }

  for (const badEnv of [
    { GITHUB_EVENT_NAME: "pull_request" },
    { GITHUB_SHA: otherSha },
    { REVIEWED_HEAD: otherSha },
    { GITHUB_REF: "refs/heads/other-branch" },
    { GITHUB_REF: "refs/tags/v1.0.0" },
    { GITHUB_WORKFLOW_REF: `other/repo/.github/workflows/ci-diagnostic.yml@refs/heads/ci-diagnostic-test` },
    { GITHUB_WORKFLOW_REF: `5gmt/mind-forever-voyaging/.github/workflows/ci-diagnostic.yml@refs/heads/other-branch` },
    { GITHUB_WORKFLOW_REF: `5gmt/mind-forever-voyaging/.github/workflows/ci.yml@refs/heads/ci-diagnostic-test` },
    { GITHUB_WORKFLOW_REF: `5gmt/mind-forever-voyaging/.github/workflows/ci-fast.yml@refs/heads/ci-diagnostic-test` },
    { DIAGNOSTIC_WORKFLOW_PATH: ".github/workflows/other.yml" },
    { GITHUB_RUN_ID: "local-123" },
    { GITHUB_RUN_ATTEMPT: "0" },
  ]) {
    assert.throws(
      () => extractGitHubActionsContext(makeRemoteActionsEnv(badEnv)),
      `Expected context rejection for ${JSON.stringify(badEnv)}`,
    );
  }

  assert.throws(() => parseGitHubWorkflowRef("5gmt/mind-forever-voyaging/scripts/foo.yml@refs/heads/main"));

  // Repository origin check.
  for (const okUrl of [
    "https://github.com/5gmt/mind-forever-voyaging",
    "https://github.com/5gmt/mind-forever-voyaging.git",
    "git@github.com:5gmt/mind-forever-voyaging.git",
    "ssh://git@github.com/5gmt/mind-forever-voyaging.git",
  ]) {
    assert.doesNotThrow(() => assertOriginMatchesRepository(okUrl, "5gmt/mind-forever-voyaging"));
  }
  assert.throws(() => assertOriginMatchesRepository("https://github.com/evil/fork.git", "5gmt/mind-forever-voyaging"));
  assert.throws(() => assertOriginMatchesRepository("/tmp/bare.git", "5gmt/mind-forever-voyaging"));
  assert.doesNotThrow(() => assertOriginMatchesRepository("/tmp/bare.git", "5gmt/mind-forever-voyaging", { allowLocalRemote: true }));
  assert.throws(
    () => assertOriginMatchesRepository("https://github.com/evil/fork.git", "5gmt/mind-forever-voyaging", { allowLocalRemote: true }),
  );
  assert.throws(
    () => assertOriginMatchesRepository("file:///tmp/bare.git", "5gmt/mind-forever-voyaging", { allowLocalRemote: true }),
  );
});

test("git state, local dirty opt-in, and remote ref guard bind to Actions context and prevent spoofing", t => {
  const scratch = mkdtempSync(join(tmpdir(), "amfv-diag-git-"));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const cwd = join(scratch, "repo");
  const bareRemote = join(scratch, "origin.git");
  mkdirSync(cwd);
  const git = (...args) =>
    execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

  git("init", "--quiet", "--initial-branch=codex/modern-amfv");
  git("config", "user.name", "CI test");
  git("config", "user.email", "ci@example.invalid");
  writeFileSync(join(cwd, "README.md"), "base\n");
  git("add", ".");
  git("commit", "--quiet", "-m", "base");
  const base = git("rev-parse", "HEAD");

  git("switch", "--quiet", "-c", "ci-diagnostic-test");
  writeFileSync(join(cwd, "README.md"), "head\n");
  git("commit", "--quiet", "-am", "head");
  const head = git("rev-parse", "HEAD");

  git("clone", "--quiet", "--bare", ".", bareRemote);
  git("remote", "add", "origin", bareRemote);
  // Create a second branch pointing to the exact same head SHA in origin.
  git("push", "--quiet", bareRemote, `${head}:refs/heads/same-sha-other-branch`);

  const localSelection = { mode: "case", selectedIds: ["spec-1:chromium"] };
  const cleanState = inspectGitState({ cwd, requestedBase: base });
  assert.equal(cleanState.actualHead, head);
  assert.equal(cleanState.baseIncluded, true);
  assert.equal(cleanState.worktreeDirty, false);

  // Local clean succeeds.
  const localOpts = parseRunnerArgs(["--case", "spec-1:chromium", "--head", head, "--base", base], {});
  const localIdentity = buildDiagnosticIdentity(localOpts, localSelection, { gitInfo: cleanState, env: {}, cwd });
  assert.equal(localIdentity.executionType, "local");
  assert.equal(localIdentity.worktreeDirty, false);
  assert.equal(localIdentity.dirtyOptIn, false);

  // Remote verification passes on clean matching refs bound to Actions context.
  const remoteEnv = makeRemoteActionsEnv({ GITHUB_SHA: head, REVIEWED_HEAD: head, REVIEWED_BASE: base });
  assert.throws(() => verifyRemoteGitRef({ env: remoteEnv, cwd }), /origin/); // Bare local path requires explicit test opt-in.
  assert.doesNotThrow(() => verifyRemoteGitRef({ env: remoteEnv, cwd, allowLocalRemote: true }));
  const remoteOpts = parseRunnerArgs(["--case", "spec-1:chromium"], remoteEnv);
  const remoteIdentity = buildDiagnosticIdentity(remoteOpts, localSelection, { gitInfo: cleanState, env: remoteEnv, cwd });
  assert.equal(remoteIdentity.executionType, "remote");
  assert.equal(remoteIdentity.runId, "4242");

  // Same-SHA different branch assertion MUST fail.
  assert.throws(
    () =>
      verifyRemoteGitRef({
        env: remoteEnv,
        cwd,
        workflowRef: "refs/heads/same-sha-other-branch",
        allowLocalRemote: true,
      }),
    /does not match Actions context/,
  );
  assert.throws(
    () =>
      verifyRemoteGitRef({
        env: { ...remoteEnv, GITHUB_REF: "refs/heads/same-sha-other-branch" },
        cwd,
        allowLocalRemote: true,
      }),
    /does not match GITHUB_REF/,
  );

  // Dirty worktree blocks remote and strict local, and requires --allow-dirty locally.
  writeFileSync(join(cwd, "dirty.txt"), "uncommitted\n");
  const dirtyState = inspectGitState({ cwd, requestedBase: base });
  assert.equal(dirtyState.worktreeDirty, true);
  assert.throws(() => verifyRemoteGitRef({ env: remoteEnv, cwd, allowLocalRemote: true }), /clean git worktree/);
  assert.throws(
    () => buildDiagnosticIdentity(localOpts, localSelection, { gitInfo: dirtyState, env: {}, cwd }),
    /requires explicit --allow-dirty/,
  );
  const dirtyOpts = parseRunnerArgs(["--case", "spec-1:chromium", "--allow-dirty", "--head", head, "--base", base], {});
  const dirtyIdentity = buildDiagnosticIdentity(dirtyOpts, localSelection, { gitInfo: dirtyState, env: {}, cwd });
  assert.equal(dirtyIdentity.worktreeDirty, true);
  assert.equal(dirtyIdentity.dirtyOptIn, true);
  rmSync(join(cwd, "dirty.txt"));

  // Remote ref movement and non-ancestor base checks.
  git("--git-dir", bareRemote, "update-ref", "refs/heads/ci-diagnostic-test", base);
  assert.throws(() => verifyRemoteGitRef({ env: remoteEnv, cwd, allowLocalRemote: true }), /head changed/);
  git("--git-dir", bareRemote, "update-ref", "refs/heads/ci-diagnostic-test", head);
  git("--git-dir", bareRemote, "update-ref", "refs/heads/codex/modern-amfv", head);
  assert.throws(() => verifyRemoteGitRef({ env: remoteEnv, cwd, allowLocalRemote: true }), /base changed/i);
  assert.throws(
    () =>
      assertDiagnosticRemoteRef({
        event: "pull_request",
        head,
        base,
        actualCheckout: head,
        currentHead: head,
        currentBase: base,
        baseIncluded: true,
        worktreeDirty: false,
        workflowRef: "refs/heads/ci-diagnostic-test",
        workflowPath: ".github/workflows/ci-diagnostic.yml",
      }),
    /workflow_dispatch/,
  );
  assert.throws(
    () =>
      assertDiagnosticRemoteRef({
        event: "workflow_dispatch",
        head,
        base,
        actualCheckout: head,
        currentHead: head,
        currentBase: base,
        baseIncluded: false,
        worktreeDirty: false,
        workflowRef: "refs/heads/ci-diagnostic-test",
        workflowPath: ".github/workflows/ci-diagnostic.yml",
      }),
    /ancestor/,
  );

  // CLI argument anti-spoofing and remote override prohibition checks.
  assert.throws(() => parseRunnerArgs(["--case", "a:b", "--execution-type", "remote"], {}), /cannot spoof remote/);
  assert.throws(() => parseRunnerArgs(["--case", "a:b", "--workflow-ref", "refs/heads/x"], {}), /forbids --workflow-ref/);
  assert.throws(() => parseRunnerArgs(["--case", "a:b", "--workflow-path", ".github/workflows/ci-diagnostic.yml"], {}), /forbids --workflow-path/);
  assert.throws(() => parseRunnerArgs(["--case", "a:b", "--pack-policy", "tier1-only"], {}), /--pack-policy cannot be specified independently/);
  assert.throws(() => parseRunnerArgs(["--case", "a:b", "unexpected-positional"], {}), /Unknown diagnostic runner argument/);

  for (const badRemoteArgs of [
    ["--case", "a:b", "--execution-type", "local"],
    ["--case", "a:b", "--allow-dirty"],
    ["--case", "a:b", "--config", "custom.ts"],
    ["--case", "a:b", "--trace-tier", "tier2-lite"],
    ["--case", "a:b", "--run-id", "9999"],
    ["--case", "a:b", "--run-attempt", "3"],
    ["--case", "a:b", "--repository", "other/repo"],
    ["--case", "a:b", "--workflow-ref", "refs/heads/ci-diagnostic-test"],
    ["--case", "a:b", "--workflow-path", ".github/workflows/ci-diagnostic.yml"],
    ["--case", "a:b", "--head", otherSha],
    ["--case", "a:b", "--base", otherSha],
    ["--group", "church"],
    ["--case", "a:b", "--case", "c:d"],
  ]) {
    assert.throws(
      () => parseRunnerArgs(badRemoteArgs, remoteEnv),
      `Expected remote CLI rejection for ${badRemoteArgs.join(" ")}`,
    );
  }
});

test("selector handles exact IDs, duplicate titles, same-line generated tests, multi-project, long sets, and invalid inputs", () => {
  const mkTest = (specId, file, title, project, line = 10) => ({
    id: formatCaseId(specId, project),
    specId,
    file,
    line,
    column: 3,
    title,
    titleParts: title.split(" > "),
    tags: [],
    project,
    group: file === "church-fieldwork.spec.ts" ? "church" : "remaining",
    exactKey: formatExactKey(file, title, project),
    grepTarget: `${project} ${file} ${title}`,
    grepPattern: `${project} ${file} ${title}`.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
  });

  const syntheticTests = [
    mkTest("dup-1", "dup.spec.ts", "repeated title", "desktop", 5),
    mkTest("dup-2", "dup.spec.ts", "repeated title", "desktop", 5), // Same line + same title + same project!
    mkTest("dup-1", "dup.spec.ts", "repeated title", "mobile", 5), // Different project!
    mkTest("church-1", "church-fieldwork.spec.ts", "classic (desktop) [1] $special?", "chromium", 12),
    ...Array.from({ length: 220 }, (_, i) =>
      mkTest(`gen-${i}`, "generated.spec.ts", `generated case ${i}`, "chromium", 20),
    ),
  ];
  const inventory = { rootDir: "/repo/tests/e2e", tests: syntheticTests };

  // Ambiguous exactKey rejected; exact id selects uniquely.
  assert.throws(
    () => resolveSelection(inventory, { cases: ["dup.spec.ts::repeated title::desktop"] }),
    /Ambiguous exact case key/,
  );
  const singleDup = resolveSelection(inventory, { cases: ["dup-2:desktop"] });
  assert.deepEqual(singleDup.selectedIds, ["dup-2:desktop"]);

  // Multi-project isolation via exactKey and exact ID.
  const mobileDup = resolveSelection(inventory, { cases: ["dup.spec.ts::repeated title::mobile"] });
  assert.deepEqual(mobileDup.selectedIds, ["dup-1:mobile"]);

  // Group + exact case mixed selection, and shell metacharacter escaping.
  const mixed = resolveSelection(inventory, {
    groups: ["church"],
    cases: ["dup-1:desktop"],
  });
  assert.equal(mixed.mode, "mixed");
  assert.deepEqual(mixed.selectedIds, ["church-1:chromium", "dup-1:desktop"]);
  const mixedArgs = buildPlaywrightFilterArgs(mixed.selectedTests, inventory.rootDir, inventory.tests);
  assert.ok(mixedArgs.some(arg => arg.includes("\\(desktop\\)") && arg.includes("\\$special\\?")));

  // Long selection set: partial (150/220) uses --grep; full file selection elides --grep.
  const partialLong = resolveSelection(inventory, {
    cases: syntheticTests.slice(4, 154).map(item => item.id),
  });
  const partialArgs = buildPlaywrightFilterArgs(partialLong.selectedTests, inventory.rootDir, inventory.tests);
  assert.ok(partialArgs.includes("--grep"));

  const fullFileLong = resolveSelection(inventory, {
    cases: syntheticTests.slice(4).map(item => item.id),
  });
  const fullFileArgs = buildPlaywrightFilterArgs(fullFileLong.selectedTests, inventory.rootDir, inventory.tests);
  assert.ok(!fullFileArgs.includes("--grep"));

  // Reject empty, unknown, duplicate, overlap, whitespace, control characters, and plan mismatches.
  for (const bad of [
    {},
    { groups: ["not-a-group"] },
    { groups: ["power"] }, // Valid group name, empty in this synthetic inventory.
    { groups: ["church", "church"] },
    { cases: ["missing.spec.ts::x::chromium"] },
    { cases: ["dup-1:desktop", "dup-1:desktop"] },
    { groups: ["church"], cases: ["church-1:chromium"] },
    { groups: ["church"], cases: ["church-fieldwork.spec.ts::classic (desktop) [1] $special?::chromium"] },
    { cases: [" church-1:chromium"] },
    { cases: ["church-1:chromium\n"] },
    { cases: ["church-1:chromium\u0000"] },
    { cases: ["church-1:chromium\u001b"] },
  ]) {
    assert.throws(() => resolveSelection(inventory, bad), `Expected selector failure for ${JSON.stringify(bad)}`);
  }

  assert.throws(
    () => verifyExactExecutionPlan([syntheticTests[3]], { tests: [] }),
    /missing=\[church-1:chromium\]/,
  );
  assert.throws(
    () => verifyExactExecutionPlan([syntheticTests[3]], { tests: [syntheticTests[3], syntheticTests[0]] }),
    /leaked=\[dup-1:desktop\]/,
  );
  assert.throws(
    () => verifyExactExecutionPlan([syntheticTests[3]], { tests: [syntheticTests[3], syntheticTests[3]] }),
    /duplicate test IDs/,
  );
  assert.equal(summarizeInventoryByGroup(inventory).total, syntheticTests.length);
  assert.throws(() => parseSelectorCliArgs(["--group"]), /Missing value/);
  assert.throws(() => parseSelectorCliArgs(["--bad"]), /Unknown selector option/);
});

test("diagnostic reporter/evaluator enforces provisional vs finalized phase, ref/process failures, cross-field metadata consistency, and non-fallback", t => {
  const dir = mkdtempSync(join(tmpdir(), "amfv-diag-report-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const pass = makePassingReport();
  const passEval = evaluateDiagnosticReport(pass, { expectedIdentity: pass.identity, requiredExecutionType: "local" });
  assert.equal(passEval.verdict, "diagnostic-passed");
  assert.equal(passEval.testOutcome, "passed");
  assert.equal(passEval.finalized, true);
  assert.equal(passEval.acceptanceEligible, false);
  assert.equal(passEval.completeExecution, true);

  // Provisional all-pass Playwright observation cannot claim diagnostic-passed or completeExecution.
  const provisionalPass = makePassingReport({}, { reportPhase: "provisional" });
  const provisionalEval = evaluateDiagnosticReport(provisionalPass);
  assert.equal(provisionalEval.verdict, "diagnostic-incomplete");
  assert.equal(provisionalEval.testOutcome, "passed");
  assert.equal(provisionalEval.finalized, false);
  assert.equal(provisionalEval.completeExecution, false);
  assert.throws(() => makePassingReport({}, { reportPhase: "provisional", verdict: "diagnostic-passed" }) &&
    evaluateDiagnosticReport(makePassingReport({}, { reportPhase: "provisional", verdict: "diagnostic-passed" })));

  // Remote finalized report with refCheck=failed preserves test=passed while failing overall verdict.
  const remoteMoved = makePassingReport(
    { executionType: "remote" },
    {
      reportPhase: "finalized",
      outcomes: {
        exitStatus: 0,
        signal: null,
        refCheck: "failed",
        refCheckError: "Diagnostic head changed",
        test: "passed",
        pack: "not-run",
        upload: "not-run",
      },
      verdict: "diagnostic-failed",
    },
  );
  const remoteMovedEval = evaluateDiagnosticReport(remoteMoved, {
    expectedIdentity: remoteMoved.identity,
    requiredExecutionType: "remote",
  });
  assert.equal(remoteMovedEval.verdict, "diagnostic-failed");
  assert.equal(remoteMovedEval.testOutcome, "passed");
  assert.equal(remoteMovedEval.finalized, true);
  assert.equal(remoteMovedEval.completeExecution, false);
  assert.match(remoteMovedEval.reasons.join("\n"), /Remote ref verification failed: Diagnostic head changed/);

  const remoteMovedDir = join(dir, "remote-moved");
  mkdirSync(remoteMovedDir);
  writeFileSync(join(remoteMovedDir, diagnosticProvenanceFileName), JSON.stringify(remoteMoved.identity));
  writeFileSync(join(remoteMovedDir, diagnosticReportFileName), JSON.stringify(remoteMoved));
  const loadedMoved = verifyDiagnosticRunArtifacts(remoteMovedDir, remoteMoved.identity, {
    requiredExecutionType: "remote",
  });
  assert.equal(loadedMoved.evaluation.verdict, "diagnostic-failed");
  assert.equal(loadedMoved.report.outcomes.refCheck, "failed");
  assert.equal(loadedMoved.report.outcomes.refCheckError, "Diagnostic head changed");

  // Remote finalized stable ref GREEN.
  const remoteGreen = makePassingReport({ executionType: "remote" });
  const remoteGreenEval = evaluateDiagnosticReport(remoteGreen, {
    expectedIdentity: remoteGreen.identity,
    requiredExecutionType: "remote",
  });
  assert.equal(remoteGreenEval.verdict, "diagnostic-passed");
  assert.equal(remoteGreenEval.finalized, true);
  assert.equal(remoteGreenEval.completeExecution, true);

  // Non-passing execution outcomes (disable verifyStoredVerdict when checking evaluator recomputation directly).
  const failedCases = [
    [r => { r.results[0].status = "skipped"; r.playwrightStatus = "failed"; }, "diagnostic-failed", "failed"],
    [r => { r.results[0].status = "failed"; r.playwrightStatus = "failed"; }, "diagnostic-failed", "failed"],
    [r => { r.results[0].expectedStatus = "failed"; r.results[0].status = "failed"; r.playwrightStatus = "failed"; }, "diagnostic-failed", "failed"],
    [r => { r.results[0].expectedStatus = "failed"; }, "diagnostic-failed", "failed"],
    [r => { r.results[0].retry = 1; }, "diagnostic-failed", "failed"],
    [r => { r.results[0].status = "timedOut"; r.playwrightStatus = "timedout"; }, "diagnostic-timedout", "timedout"],
    [r => { r.playwrightStatus = "timedout"; }, "diagnostic-timedout", "timedout"],
    [r => { r.playwrightStatus = "interrupted"; r.results.pop(); }, "diagnostic-cancelled", "cancelled"],
    [r => { r.results[0].status = "interrupted"; r.playwrightStatus = "failed"; }, "diagnostic-cancelled", "cancelled"],
    [r => { r.results.pop(); }, "diagnostic-incomplete", "incomplete"],
    [r => { r.expected.pop(); }, "diagnostic-incomplete", "incomplete"],
    [r => { r.expected = []; r.results = []; }, "diagnostic-incomplete", "incomplete"],
    [r => { r.errors.push("worker crash"); r.playwrightStatus = "failed"; }, "diagnostic-failed", "failed"],
    [r => { r.outcomes.exitStatus = 1; }, "diagnostic-failed", "passed"],
    [r => { r.outcomes.exitStatus = null; r.outcomes.signal = "SIGTERM"; }, "diagnostic-cancelled", "passed"],
  ];
  for (const [mutate, expectedVerdict, expectedTestOutcome] of failedCases) {
    const mutated = structuredClone(pass);
    mutate(mutated);
    const res = evaluateDiagnosticReport(mutated, { verifyStoredVerdict: false });
    assert.equal(res.verdict, expectedVerdict);
    assert.equal(res.testOutcome, expectedTestOutcome);
    assert.equal(res.acceptanceEligible, false);
  }

  // Contradictory stored final verdict or outcomes.test MUST fail on evaluateDiagnosticReport and loadDiagnosticReport.
  const contradictoryVerdict = makePassingReport({}, { verdict: "diagnostic-failed" });
  assert.throws(() => evaluateDiagnosticReport(contradictoryVerdict), /Contradictory stored final verdict/);
  const contradictoryTestOutcome = makePassingReport();
  contradictoryTestOutcome.outcomes.test = "failed";
  assert.throws(() => evaluateDiagnosticReport(contradictoryTestOutcome), /Contradictory stored final outcomes\.test/);

  const badStoredDir = join(dir, "bad-stored");
  mkdirSync(badStoredDir);
  writeFileSync(join(badStoredDir, diagnosticProvenanceFileName), JSON.stringify(contradictoryVerdict.identity));
  writeFileSync(join(badStoredDir, diagnosticReportFileName), JSON.stringify(contradictoryVerdict));
  assert.throws(() => loadDiagnosticReport(badStoredDir), /Contradictory stored final verdict/);
  assert.throws(() => verifyDiagnosticRunArtifacts(badStoredDir, contradictoryVerdict.identity), /Contradictory stored final verdict/);

  // Cross-field case metadata consistency rejections (P2).
  for (const mutateMeta of [
    r => { r.results[0].title = "tampered title"; },
    r => { r.results[0].specId = "other-spec"; r.results[0].id = "other-spec:chromium"; },
    r => { r.results[0].file = "power-station-fieldwork.spec.ts"; r.results[0].group = "power"; },
    r => { r.results[0].project = "mobile"; },
    r => { r.expected[0].group = "power"; },
    r => { r.results[0].group = "power"; },
    r => { r.expected[0].title = "   "; },
    r => { r.expected[0].file = ""; },
    r => { r.expected[0].file = "../escape.spec.ts"; },
    r => { r.expected[0].file = "/abs.spec.ts"; },
  ]) {
    const tampered = structuredClone(pass);
    mutateMeta(tampered);
    assert.throws(() => evaluateDiagnosticReport(tampered));
  }

  // Malformed JSON types and phase invariants must throw explicitly.
  for (const mutate of [
    r => { r.errors = "bad"; },
    r => { r.errors = {}; },
    r => { r.errors = [123]; },
    r => { r.results = null; },
    r => { r.expected = {}; },
    r => { r.results[0].retry = "0"; },
    r => { r.results[0].retry = 1.5; },
    r => { r.results[0].durationMs = -1; },
    r => { r.acceptanceEligible = true; },
    r => { r.mode = "full"; },
    r => { r.reportPhase = "unknown"; },
    r => { r.outcomes.exitStatus = null; },
    r => { r.outcomes.exitStatus = 0; r.outcomes.signal = "SIGTERM"; },
    r => { r.outcomes.signal = "bad-sig"; },
    r => { r.outcomes.refCheck = "passed"; }, // Local finalized must be not-applicable.
    r => { r.outcomes.refCheck = "pending"; },
    r => { r.identity = null; },
    r => { r.extra = "tamper"; },
    r => { r.outcomes.pack = "bogus"; },
  ]) {
    const malformed = structuredClone(pass);
    mutate(malformed);
    assert.throws(() => evaluateDiagnosticReport(malformed));
  }

  const remoteBadRefPhase = makePassingReport({ executionType: "remote" });
  remoteBadRefPhase.outcomes.refCheck = "not-applicable";
  assert.throws(() => evaluateDiagnosticReport(remoteBadRefPhase), /Remote finalized diagnostic report/);

  // Corrupt/missing diagnostic files must NEVER fall back to formal Full ci-test-report.json / ci-provenance.json.
  const fallbackDir = join(dir, "fallback-trap");
  mkdirSync(fallbackDir);
  writeFileSync(
    join(fallbackDir, "ci-provenance.json"),
    JSON.stringify({ repository: "5gmt/mind-forever-voyaging", commit: headSha, base: baseSha, runId: "1", runAttempt: "1", group: "church" }),
  );
  writeFileSync(
    join(fallbackDir, "ci-test-report.json"),
    JSON.stringify({ expected: [{ id: "spec-1:chromium", title: "one" }], results: [{ id: "spec-1:chromium", status: "passed", retry: 0 }], errors: [], status: "passed" }),
  );
  assert.throws(() => loadDiagnosticProvenance(fallbackDir), /ENOENT/);
  assert.throws(() => loadDiagnosticReport(fallbackDir), /ENOENT/);
  assert.throws(() => verifyDiagnosticRunArtifacts(fallbackDir, pass.identity), /ENOENT/);

  writeFileSync(join(fallbackDir, diagnosticProvenanceFileName), "{not json");
  writeFileSync(join(fallbackDir, diagnosticReportFileName), "{not json");
  assert.throws(() => loadDiagnosticProvenance(fallbackDir), /Corrupt diagnostic provenance JSON/);
  assert.throws(() => loadDiagnosticReport(fallbackDir), /Corrupt diagnostic report JSON/);

  // Reporter incremental persistence & failure propagation.
  const oldIdentityEnv = process.env.CI_DIAGNOSTIC_IDENTITY_JSON;
  const oldReportEnv = process.env.CI_DIAGNOSTIC_REPORT;
  t.after(() => {
    if (oldIdentityEnv === undefined) delete process.env.CI_DIAGNOSTIC_IDENTITY_JSON;
    else process.env.CI_DIAGNOSTIC_IDENTITY_JSON = oldIdentityEnv;
    if (oldReportEnv === undefined) delete process.env.CI_DIAGNOSTIC_REPORT;
    else process.env.CI_DIAGNOSTIC_REPORT = oldReportEnv;
  });

  const repIdentity = makeValidIdentity({ selectedIds: ["one:chromium", "two:chromium"] });
  process.env.CI_DIAGNOSTIC_IDENTITY_JSON = JSON.stringify(repIdentity);
  process.env.CI_DIAGNOSTIC_REPORT = join(dir, diagnosticReportFileName);
  const reporter = new DiagnosticReporter();
  const fakeTest = (specId, expectedStatus = "passed") => ({
    id: specId,
    title: specId,
    expectedStatus,
    timeout: 1000,
    parent: {
      type: "file",
      title: "example.spec.ts",
      project: () => ({ name: "chromium" }),
      parent: { type: "project", project: () => ({ name: "chromium" }), parent: { type: "root" } },
    },
    location: { file: join(dir, "example.spec.ts") },
  });
  reporter.onBegin({ rootDir: dir }, { allTests: () => [fakeTest("one"), fakeTest("two")] });
  reporter.onTestEnd(fakeTest("one"), { status: "passed", retry: 0, duration: 10, errors: [], attachments: [] });
  assert.deepEqual(reporter.onEnd({ status: "passed", duration: 10 }), { status: "failed" });
  const incompleteSaved = loadDiagnosticReport(dir, { expectedIdentity: repIdentity });
  assert.equal(incompleteSaved.reportPhase, "provisional");
  assert.equal(incompleteSaved.verdict, "diagnostic-incomplete");
  assert.equal(incompleteSaved.outcomes.test, "incomplete");
});

test("full-inventory diagnostic run can never be promoted to formal Full acceptance or readiness", async t => {
  const dir = mkdtempSync(join(tmpdir(), "amfv-diag-nonpromo-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  // Construct a synthetic inventory covering ALL formal groups and select all of them (local full-inventory).
  const groupFileMap = {
    church: "church-fieldwork.spec.ts",
    power: "power-station-fieldwork.spec.ts",
    remaining: "opening.spec.ts",
    "cinema-desktop": "cinema-fieldwork.spec.ts",
    "cinema-narrow": "cinema-narrow.spec.ts",
    "home-desktop": "home-fieldwork.spec.ts",
    "home-narrow": "home-narrow.spec.ts",
    "transit-desktop": "transit-fieldwork.spec.ts",
    "transit-desktop-actions": "transit-fieldwork-actions.spec.ts",
    "transit-narrow": "transit-narrow.spec.ts",
  };
  const fullInventoryTests = groups.map((group, idx) => {
    const file = groupFileMap[group];
    return {
      id: `case-${idx}:chromium`,
      specId: `case-${idx}`,
      file,
      line: 10,
      column: 1,
      title: `full group ${group}`,
      titleParts: [`full group ${group}`],
      tags: [],
      project: "chromium",
      group,
      exactKey: `${file}::full group ${group}::chromium`,
      grepTarget: `chromium ${file} full group ${group}`,
      grepPattern: `chromium ${file} full group ${group}`,
    };
  });
  const selection = resolveSelection({ rootDir: dir, tests: fullInventoryTests }, { groups: [...groups] });
  assert.equal(selection.selectedIds.length, groups.length);

  const localFullIdentity = makeValidIdentity({
    executionType: "local",
    selectorMode: "group",
    selectedIds: selection.selectedIds,
  });
  const diagnosticReport = makePassingReport(localFullIdentity, {
    expected: fullInventoryTests.map(item => ({
      id: item.id,
      specId: item.specId,
      title: item.title,
      file: item.file,
      project: item.project,
      group: item.group,
    })),
    results: fullInventoryTests.map(item => ({
      id: item.id,
      specId: item.specId,
      title: item.title,
      file: item.file,
      project: item.project,
      group: item.group,
      expectedStatus: "passed",
      status: "passed",
      retry: 0,
      durationMs: 25,
      timeoutMs: 30000,
      beforeHooksMs: 5,
      testBodyMs: 15,
      afterHooksMs: 5,
      workerCleanupMs: null,
      budgetUsagePct: 0.08,
      errors: [],
      attachments: [],
    })),
  });

  const diagEval = evaluateDiagnosticReport(diagnosticReport, {
    expectedIdentity: localFullIdentity,
    requiredExecutionType: "local",
  });
  assert.equal(diagEval.verdict, "diagnostic-passed");
  assert.equal(diagEval.acceptanceEligible, false);

  // 1) Formal ci-e2e-reporter completeReport must reject diagnostic report.
  assert.equal(completeReport(diagnosticReport), false);

  // 2) Formal ci-readiness evaluateRun must reject any diagnostic workflow run even if all jobs succeeded.
  const fullReadyOptions = { head: headSha, base: baseSha, scope: "full", full: true, prNumber: 147 };
  const formalJobs = [
    "changes",
    "verify",
    ...groups.map(group => `browser-e2e (${group})`),
    "ci-gate",
  ].map(name => ({ name, conclusion: "success", run_attempt: 1 }));
  assert.equal(
    evaluateRun(
      {
        head_sha: headSha,
        path: ".github/workflows/ci-diagnostic.yml",
        event: "workflow_dispatch",
        display_title: fullRunTitle(headSha, baseSha),
        status: "completed",
        conclusion: "success",
        run_attempt: 1,
        html_url: "https://github.com/5gmt/mind-forever-voyaging/actions/runs/987654321",
      },
      formalJobs,
      fullReadyOptions,
    ).ready,
    false,
  );

  assert.equal(
    evaluateRun(
      {
        head_sha: headSha,
        path: ".github/workflows/ci-diagnostic.yml",
        event: "pull_request",
        pull_requests: [{ number: 147, base: { sha: baseSha }, head: { sha: headSha } }],
        status: "completed",
        conclusion: "success",
        run_attempt: 1,
        html_url: "https://github.com/5gmt/mind-forever-voyaging/actions/runs/987654322",
      },
      [
        { name: "changes", conclusion: "success", run_attempt: 1 },
        { name: "verify", conclusion: "success", run_attempt: 1 },
        { name: "ci-fast-gate", conclusion: "success", run_attempt: 1 },
      ],
      { head: headSha, base: baseSha, scope: "verify", full: false, prNumber: 147 },
    ).ready,
    false,
  );

  // 3) Formal ci-evidence packEvidence / restoreEvidence must reject diagnostic provenance/report.
  const remoteSingleIdentity = makeValidIdentity({ executionType: "remote" });
  const sourceDir = join(dir, "source");
  const bundleDir = join(dir, "bundle");
  const restoreDir = join(dir, "restored");
  mkdirSync(sourceDir);
  writeFileSync(join(sourceDir, diagnosticProvenanceFileName), JSON.stringify(localFullIdentity));
  writeFileSync(join(sourceDir, diagnosticReportFileName), JSON.stringify(diagnosticReport));
  writeFileSync(join(sourceDir, "ci-provenance.json"), JSON.stringify(remoteSingleIdentity));
  writeFileSync(join(sourceDir, "ci-test-report.json"), JSON.stringify(diagnosticReport));

  const formalIdentity = {
    repository: "5gmt/mind-forever-voyaging",
    commit: headSha,
    base: baseSha,
    runId: "987654321",
    runAttempt: "1",
    group: "church",
  };
  const packed = await packEvidence(sourceDir, bundleDir, formalIdentity);
  assert.equal(packed.packComplete, false);
  assert.equal(packed.testComplete, false);
  await assert.rejects(
    restoreEvidence(join(bundleDir, "manifest.json"), bundleDir, restoreDir, formalIdentity),
    /Not complete acceptance evidence/,
  );

  const syntheticDiagBundle = join(dir, "synthetic-diag-bundle");
  mkdirSync(syntheticDiagBundle);
  const fakeDiagManifest = {
    schema: "ci-diagnostic-evidence-v1",
    identity: remoteSingleIdentity,
    packComplete: true,
    testComplete: true,
    uploadComplete: true,
    errors: [],
    report: diagnosticReport,
    entries: [],
    objects: [],
    parts: [],
    totals: {},
  };
  writeFileSync(join(syntheticDiagBundle, "manifest.json"), JSON.stringify(fakeDiagManifest));
  await assert.rejects(
    restoreEvidence(join(syntheticDiagBundle, "manifest.json"), syntheticDiagBundle, restoreDir, formalIdentity),
    /Identity mismatch|Unsupported evidence schema/,
  );
  writeFileSync(join(syntheticDiagBundle, "manifest.json"), JSON.stringify({ ...fakeDiagManifest, schema: 1 }));
  await assert.rejects(
    restoreEvidence(join(syntheticDiagBundle, "manifest.json"), syntheticDiagBundle, restoreDir, formalIdentity),
    /Identity mismatch/,
  );
});
