import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { groups } from "../../scripts/ci-e2e.mjs";
import { evaluateRun } from "../../scripts/ci-readiness.mjs";
import { classifyPaths } from "../../scripts/ci-scope.mjs";
import { diagnosticProvenanceFileName } from "../../scripts/ci-diagnostic/identity.mjs";
import {
  diagnosticReportFileName,
  diagnosticReportSchema,
  notAcceptanceReason,
} from "../../scripts/ci-diagnostic/reporter.mjs";
import {
  diagnosticEvidenceSchema,
  packDiagnosticEvidence,
  remoteProfileLimits,
  restoreRemoteDiagnosticBundle,
} from "../../scripts/ci-diagnostic/evidence.mjs";
import { createSingleFileZip } from "../../scripts/ci-diagnostic/zip.mjs";
import {
  buildDiagnosticSummary,
  diagnosticBrowserStepTimeoutMinutes,
  diagnosticInstallChromiumTimeoutMinutes,
  diagnosticJobId,
  diagnosticJobTimeoutMinutes,
  diagnosticMaxSetupBudgetMs,
  diagnosticMaxUploadSlots,
  diagnosticMinFreeDiskMarginBytes,
  diagnosticOperationalJobBudgetMs,
  diagnosticPlaywrightGlobalTimeoutMs,
  diagnosticPostBrowserReserveMs,
  diagnosticStagePolicy,
  diagnosticUnobservedMarginMs,
  diagnosticWorkflowName,
  diagnosticWorkflowPath,
  evaluatePackScratchSpace,
  evaluateSetupBudget,
  evaluateStageBudget,
  extractDiagnosticUploadResults,
  markPhase,
  measureDirectorySourceBytes,
  renderDiagnosticSummaryMarkdown,
  runEndRef,
  runFinalize,
  runPack,
  runPrepare,
  runStageGate,
  runStartRef,
  runWorkflowActionCli,
  verifyExactUploadSlots,
  writeGithubOutputs,
} from "../../scripts/ci-diagnostic/workflow-action.mjs";

const workflowFileUrl = new URL("../../.github/workflows/ci-diagnostic.yml", import.meta.url);
const fullWorkflowFileUrl = new URL("../../.github/workflows/ci.yml", import.meta.url);
const sampleCaseExactKey =
  "player-startup.spec.ts::recovers canonical startup notifications delivered before wrapper hydration::chromium";
const sampleCaseSpecId = "0b0f07da2168b059226e-40f66d13b9f11eb29103";
const sampleCaseId = `${sampleCaseSpecId}:chromium`;

function sha256Hex(bufOrStr) {
  return createHash("sha256").update(bufOrStr).digest("hex");
}

function parseGithubOutputs(filePath) {
  const out = {};
  const lines = readFileSync(filePath, "utf8").split("\n").filter(Boolean);
  for (const line of lines) {
    const eq = line.indexOf("=");
    assert.ok(eq > 0, `Invalid GITHUB_OUTPUT line: ${line}`);
    out[line.slice(0, eq)] = line.slice(eq + 1);
  }
  return out;
}

function makeInventoryFixture(repoDir) {
  return {
    rootDir: join(repoDir, "tests", "e2e"),
    tests: [
      {
        id: sampleCaseId,
        specId: sampleCaseSpecId,
        file: "player-startup.spec.ts",
        line: 4,
        column: 1,
        title: "recovers canonical startup notifications delivered before wrapper hydration",
        titleParts: ["recovers canonical startup notifications delivered before wrapper hydration"],
        tags: [],
        project: "chromium",
        group: "remaining",
        exactKey: sampleCaseExactKey,
        grepTarget:
          "chromium player-startup.spec.ts recovers canonical startup notifications delivered before wrapper hydration",
        grepPattern:
          "chromium player-startup\\.spec\\.ts recovers canonical startup notifications delivered before wrapper hydration",
      },
      {
        id: "other-spec:chromium",
        specId: "other-spec",
        file: "church-fieldwork.spec.ts",
        line: 5,
        column: 1,
        title: "other case",
        titleParts: ["other case"],
        tags: [],
        project: "chromium",
        group: "church",
        exactKey: "church-fieldwork.spec.ts::other case::chromium",
        grepTarget: "chromium church-fieldwork.spec.ts other case",
        grepPattern: "chromium church-fieldwork\\.spec\\.ts other case",
      },
    ],
  };
}

function createTempRemoteRepo(t, { runId = "8801", runAttempt = "1" } = {}) {
  const root = mkdtempSync(join(tmpdir(), "amfv-d3-wf-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const repoDir = join(root, "repo");
  const bareOrigin = join(root, "origin.git");
  const diagRoot = join(root, "diag");
  const zipsDir = join(root, "zips");
  const restoredDir = join(root, "restored");
  const githubOutputPath = join(root, "github-output.txt");
  const stepSummaryPath = join(root, "github-summary.md");

  mkdirSync(join(repoDir, "tests", "e2e"), { recursive: true });
  mkdirSync(join(diagRoot, "state"), { recursive: true });
  mkdirSync(zipsDir, { recursive: true });

  const git = (...args) =>
    execFileSync("git", args, { cwd: repoDir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

  git("init", "--quiet", "--initial-branch=codex/modern-amfv");
  git("config", "user.name", "CI D3 Test");
  git("config", "user.email", "ci-d3@example.invalid");
  writeFileSync(join(repoDir, "README.md"), "base\n");
  git("add", ".");
  git("commit", "--quiet", "-m", "base");
  const baseSha = git("rev-parse", "HEAD");

  git("switch", "--quiet", "-c", "ci-diagnostic-d3-test");
  writeFileSync(
    join(repoDir, "playwright.config.ts"),
    `export default { testDir: "./tests/e2e", projects: [{ name: "chromium" }] };\n`,
  );
  writeFileSync(join(repoDir, "tests", "e2e", "player-startup.spec.ts"), "// stub\n");
  git("add", ".");
  git("commit", "--quiet", "-m", "head");
  const headSha = git("rev-parse", "HEAD");

  git("clone", "--quiet", "--bare", ".", bareOrigin);
  git("remote", "add", "origin", bareOrigin);

  const env = {
    GITHUB_ACTIONS: "true",
    GITHUB_EVENT_NAME: "workflow_dispatch",
    GITHUB_REPOSITORY: "5gmt/mind-forever-voyaging",
    GITHUB_SHA: headSha,
    REVIEWED_HEAD: headSha,
    REVIEWED_BASE: baseSha,
    GITHUB_REF: "refs/heads/ci-diagnostic-d3-test",
    GITHUB_WORKFLOW_REF: `5gmt/mind-forever-voyaging/${diagnosticWorkflowPath}@refs/heads/ci-diagnostic-d3-test`,
    DIAGNOSTIC_WORKFLOW_PATH: diagnosticWorkflowPath,
    DIAGNOSTIC_TRACE_TIER: "tier1",
    DIAGNOSTIC_CASE_SELECTOR: sampleCaseExactKey,
    GITHUB_RUN_ID: runId,
    GITHUB_RUN_ATTEMPT: runAttempt,
    DIAG_ROOT: diagRoot,
  };

  const bareGit = (...args) =>
    execFileSync("git", ["--git-dir", bareOrigin, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();

  return {
    root,
    repoDir,
    bareOrigin,
    diagRoot,
    zipsDir,
    restoredDir,
    githubOutputPath,
    stepSummaryPath,
    baseSha,
    headSha,
    env,
    inventory: makeInventoryFixture(repoDir),
    git,
    bareGit,
  };
}

function writeDiagnosticRunFixture(resultsDir, identity, { passed = true, extraFiles = {} } = {}) {
  mkdirSync(resultsDir, { recursive: true });
  writeFileSync(join(resultsDir, diagnosticProvenanceFileName), JSON.stringify(identity, null, 2) + "\n");

  const attachments = [];
  for (const [relPath, content] of Object.entries(extraFiles)) {
    const full = join(resultsDir, relPath);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
    const contentType = relPath.endsWith(".png")
      ? "image/png"
      : relPath.endsWith(".json")
        ? "application/json"
        : relPath.endsWith(".md")
          ? "text/markdown"
          : "text/plain";
    attachments.push({ name: relPath.split("/").pop(), path: relPath, contentType });
  }

  const report = {
    schema: diagnosticReportSchema,
    mode: "diagnostic-only",
    reportPhase: "finalized",
    acceptanceEligible: false,
    notAcceptanceReason,
    identity,
    expected: [
      {
        id: sampleCaseId,
        specId: sampleCaseSpecId,
        title: "recovers canonical startup notifications delivered before wrapper hydration",
        file: "player-startup.spec.ts",
        project: "chromium",
        group: "remaining",
      },
    ],
    results: [
      {
        id: sampleCaseId,
        specId: sampleCaseSpecId,
        title: "recovers canonical startup notifications delivered before wrapper hydration",
        file: "player-startup.spec.ts",
        project: "chromium",
        group: "remaining",
        expectedStatus: "passed",
        status: passed ? "passed" : "failed",
        retry: 0,
        durationMs: 2400,
        timeoutMs: 60000,
        beforeHooksMs: 300,
        testBodyMs: 1850,
        afterHooksMs: 250,
        workerCleanupMs: 20,
        budgetUsagePct: 4.0,
        errors: passed ? [] : ["AssertionError: synthetic diagnostic probe mismatch"],
        attachments,
      },
    ],
    errors: [],
    playwrightStatus: passed ? "passed" : "failed",
    durationMs: 2600,
    outcomes: {
      exitStatus: passed ? 0 : 1,
      signal: null,
      refCheck: "passed",
      refCheckError: null,
      test: passed ? "passed" : "failed",
      pack: "not-run",
      upload: "not-run",
    },
    verdict: passed ? "diagnostic-passed" : "diagnostic-failed",
    evaluationReasons: passed ? [] : [`Case ${sampleCaseId} status=failed`],
  };

  writeFileSync(join(resultsDir, diagnosticReportFileName), JSON.stringify(report, null, 2) + "\n");
  return report;
}

test("diagnostic workflow enforces manual dispatch, 3 inputs, pinned SHAs, exact upload slots, timeouts, and non-promotion", () => {
  const wf = readFileSync(workflowFileUrl, "utf8");
  const fullWf = readFileSync(fullWorkflowFileUrl, "utf8");

  assert.match(wf, /^name: CI diagnostic$/m);
  assert.match(wf, /^run-name: Diagnostic Tier-1 \$\{\{ inputs\.head_sha \}\} \/ \$\{\{ inputs\.base_sha \}\}$/m);

  // Trigger isolation: workflow_dispatch only; no PR/push/comment/schedule triggers.
  assert.match(wf, /^on:\n {2}workflow_dispatch:\n {4}inputs:/m);
  for (const forbiddenEvent of ["pull_request:", "push:", "issue_comment:", "schedule:", "workflow_call:"]) {
    assert.ok(!wf.includes(forbiddenEvent), `Diagnostic workflow must not declare trigger ${forbiddenEvent}`);
  }

  // Exact 3 inputs only; no independent trace_tier, pack_policy, selector_mode, group, or allow_full_trace.
  const inputSection = wf.match(/^ {4}inputs:\n([\s\S]*?)^(?=\S)/m)?.[1] ?? "";
  const declaredInputs = [...inputSection.matchAll(/^ {6}([a-z0-9_]+):$/gm)].map(m => m[1]);
  assert.deepEqual(declaredInputs, ["head_sha", "base_sha", "case_selector"]);

  // Permissions, concurrency, and distinct job ID.
  assert.match(wf, /^permissions:\n {2}contents: read$/m);
  assert.doesNotMatch(wf, /actions:\s*write/);
  assert.match(wf, /^concurrency:\n {2}group: ci-diagnostic-\$\{\{ github\.ref \}\}\n {2}cancel-in-progress: true$/m);
  assert.match(wf, new RegExp(`^  ${diagnosticJobId}:\\n`, "m"));
  assert.match(wf, /^ {4}runs-on: ubuntu-latest$/m);
  assert.match(wf, new RegExp(`^    timeout-minutes: ${diagnosticJobTimeoutMinutes}$`, "m"));

  // No continue-on-error and no direct ${{ inputs.* }} interpolation inside run blocks.
  assert.doesNotMatch(wf, /continue-on-error:/);
  for (const runMatch of wf.matchAll(/run:\s*(?:\|\n([\s\S]*?)(?=\n {4,6}(?:- name:|if:|uses:|env:|id:|timeout-minutes:)|$)|([^\n]+))/g)) {
    const body = runMatch[1] ?? runMatch[2] ?? "";
    assert.doesNotMatch(body, /\$\{\{\s*inputs\./, `Must not interpolate inputs directly in run: ${body}`);
  }

  // Pinned third-party action commit SHAs and checkout/node hygiene.
  const checkoutUses = [...wf.matchAll(/uses:\s*actions\/checkout@([a-f0-9]{40})/g)].map(m => m[1]);
  const nodeUses = [...wf.matchAll(/uses:\s*actions\/setup-node@([a-f0-9]{40})/g)].map(m => m[1]);
  const uploadUses = [...wf.matchAll(/uses:\s*actions\/upload-artifact@([a-f0-9]{40})/g)].map(m => m[1]);
  assert.equal(checkoutUses.length, 1);
  assert.equal(checkoutUses[0], "3d3c42e5aac5ba805825da76410c181273ba90b1");
  assert.equal(nodeUses.length, 1);
  assert.equal(nodeUses[0], "48b55a011bda9f5d6aeb4c2d9c7362e8dae4041e");
  assert.equal(uploadUses.length, diagnosticMaxUploadSlots + 1); // 3 parts + 1 index = 4.
  assert.ok(uploadUses.every(sha => sha === "043fb46d1a93c77aae656e7c1c64a875d1fc6a0a"));
  assert.match(wf, /fetch-depth: 0/);
  assert.match(wf, /persist-credentials: false/);
  assert.match(wf, /node-version: '22'/);
  assert.match(wf, /package-manager-cache: false/);
  assert.match(wf, /bash scripts\/bootstrap-npm\.sh/);
  assert.match(wf, /npm ci/);
  assert.match(wf, /npx playwright install --with-deps chromium/);

  // Timeouts & Playwright bounds.
  assert.match(
    wf,
    new RegExp(
      `id: install_chromium\\n {8}timeout-minutes: ${diagnosticInstallChromiumTimeoutMinutes}`,
    ),
  );
  assert.match(
    wf,
    new RegExp(
      `id: browser\\n[\\s\\S]*?timeout-minutes: ${diagnosticBrowserStepTimeoutMinutes}`,
    ),
  );
  assert.match(wf, new RegExp(`--global-timeout-ms ${diagnosticPlaywrightGlobalTimeoutMs}`));
  assert.match(wf, /--trace-tier tier1/);

  // Exact 1-to-1 single-file upload steps (no globs, no part_04, compression-level 0, retention 1, strict order).
  assert.doesNotMatch(wf, /part_04/);
  assert.equal([...wf.matchAll(/if-no-files-found: error/g)].length, 4);
  assert.equal([...wf.matchAll(/compression-level: 0/g)].length, 4);
  assert.equal([...wf.matchAll(/retention-days: 1/g)].length, 4);
  for (const pathLine of wf.matchAll(/^\s+path:\s*(.+)$/gm)) {
    assert.doesNotMatch(pathLine[1], /[*?[\]]/, `Glob forbidden in upload path: ${pathLine[1]}`);
  }
  const orderTokens = [
    "id: pack",
    "id: part_01",
    "id: gate_part_02",
    "id: part_02",
    "id: gate_part_03",
    "id: part_03",
    "id: finalize",
    "id: upload_index",
    "id: end_ref",
    "id: summary",
  ];
  let prevIdx = -1;
  for (const token of orderTokens) {
    const idx = wf.indexOf(token);
    assert.ok(idx > prevIdx, `Step out of required order: ${token}`);
    prevIdx = idx;
  }

  // Post-browser step timeout caps and stage-gate wiring match shared diagnosticStagePolicy.
  for (const [stepId, expectedTimeout] of Object.entries(diagnosticStagePolicy.stepTimeoutMinutes)) {
    assert.match(
      wf,
      new RegExp(`id: ${stepId}\\n[\\s\\S]*?timeout-minutes: ${expectedTimeout}\\b`),
      `Post-browser step ${stepId} must declare timeout-minutes: ${expectedTimeout}`,
    );
  }
  assert.match(wf, /id: part_01\n {8}if: \$\{\{[^\n]*steps\.pack\.outputs\.part_01_allowed == 'true'/);
  assert.match(wf, /id: part_02\n {8}if: \$\{\{[^\n]*steps\.gate_part_02\.outputs\.allowed == 'true'/);
  assert.match(wf, /id: part_03\n {8}if: \$\{\{[^\n]*steps\.gate_part_03\.outputs\.allowed == 'true'/);

  // Formal Full CI remains completely unchanged.
  assert.match(fullWf, /^ {4}timeout-minutes: 35$/m);
  assert.match(fullWf, /^ {8}timeout-minutes: 28$/m);
  const fullMatrix = fullWf.match(/group: \[(.+)\]/)?.[1].split(", ");
  assert.deepEqual(fullMatrix, groups);

  // Readiness & scope reject promotion of diagnostic workflow and classify D3 files as Full.
  const head = "a".repeat(40);
  const base = "b".repeat(40);
  const diagRun = {
    head_sha: head,
    path: diagnosticWorkflowPath,
    event: "workflow_dispatch",
    display_title: `Diagnostic Tier-1 ${head} / ${base}`,
    status: "completed",
    conclusion: "success",
    run_attempt: 1,
  };
  assert.equal(evaluateRun(diagRun, [{ name: diagnosticJobId, conclusion: "success", run_attempt: 1 }], {
    head,
    base,
    scope: "full",
    full: true,
    prNumber: 149,
  }).ready, false);
  assert.equal(evaluateRun(diagRun, [{ name: diagnosticJobId, conclusion: "success", run_attempt: 1 }], {
    head,
    base,
    scope: "docs",
    full: false,
    prNumber: 149,
  }).ready, false);
  assert.equal(classifyPaths([diagnosticWorkflowPath]), "full");
  assert.equal(classifyPaths(["scripts/ci-diagnostic/workflow-action.mjs"]), "full");
  assert.equal(classifyPaths(["tests/ci/diagnostic-workflow.test.mjs"]), "full");
  assert.equal(diagnosticWorkflowName, "CI diagnostic");
  assert.equal(diagnosticUnobservedMarginMs, 60_000);
  assert.equal(diagnosticOperationalJobBudgetMs, 1_140_000);
  assert.equal(diagnosticMaxSetupBudgetMs, 240_000);
  assert.equal(diagnosticPostBrowserReserveMs, 180_000);
});

test("setup budget guard rejects slow cumulative setup as setup-incomplete and refuses unmeasured duration fabrication", t => {
  const passBudget = evaluateSetupBudget({ jobStartMs: 1_000_000, nowMs: 1_240_000 });
  assert.equal(passBudget.allowed, true);
  assert.equal(passBudget.status, "complete");
  assert.equal(passBudget.headroomMs, 0);
  assert.equal(passBudget.clockBasis, "first-user-step-interval-excludes-runner-init");
  assert.equal(passBudget.operationalJobBudgetMs, 1_140_000);

  const failBudget = evaluateSetupBudget({ jobStartMs: 1_000_000, nowMs: 1_240_001 });
  assert.equal(failBudget.allowed, false);
  assert.equal(failBudget.status, "setup-incomplete");
  assert.equal(failBudget.headroomMs, -1);
  assert.match(failBudget.reason, /below required 900000ms/);

  assert.throws(() => evaluateSetupBudget({ jobStartMs: 1_000_000, nowMs: 990_000 }), /precedes jobStartMs/);
  assert.throws(() => evaluateSetupBudget({ jobStartMs: 0, nowMs: 1_000_000 }), /positive integer/);

  const fx = createTempRemoteRepo(t);
  const jobStartMs = 1_700_000_000_000;
  writeFileSync(join(fx.diagRoot, "state", "job-start.json"), JSON.stringify({ jobStartMs }) + "\n");

  const startRes = runStartRef({
    env: fx.env,
    cwd: fx.repoDir,
    diagRoot: fx.diagRoot,
    jobStartMs,
    caseSelector: sampleCaseExactKey,
    nowMs: jobStartMs + 5_000,
    allowLocalRemote: true,
  });
  assert.equal(startRes.ok, true);

  // Slow cumulative setup (e.g., npm ci 2m + chromium 2m -> 245s elapsed > 240s operational setup ceiling).
  markPhase({ diagRoot: fx.diagRoot, phase: "bootstrapNpm", edge: "start", nowMs: jobStartMs + 6_000 });
  markPhase({ diagRoot: fx.diagRoot, phase: "bootstrapNpm", edge: "end", exitCode: 0, nowMs: jobStartMs + 10_000 });
  markPhase({ diagRoot: fx.diagRoot, phase: "npmCi", edge: "start", nowMs: jobStartMs + 11_000 });
  markPhase({ diagRoot: fx.diagRoot, phase: "npmCi", edge: "end", exitCode: 0, nowMs: jobStartMs + 130_000 });
  markPhase({ diagRoot: fx.diagRoot, phase: "installChromium", edge: "start", nowMs: jobStartMs + 131_000 });
  markPhase({ diagRoot: fx.diagRoot, phase: "installChromium", edge: "end", exitCode: 0, nowMs: jobStartMs + 245_000 });

  const prepFail = runPrepare({
    env: fx.env,
    cwd: fx.repoDir,
    diagRoot: fx.diagRoot,
    jobStartMs,
    caseSelector: sampleCaseExactKey,
    nowMs: jobStartMs + 245_000,
    githubOutputPath: fx.githubOutputPath,
    inventoryOverride: fx.inventory,
    allowLocalRemote: true,
  });
  assert.equal(prepFail.ok, false);
  assert.equal(prepFail.exitCode, 1);
  assert.equal(prepFail.budget.status, "setup-incomplete");
  assert.equal(prepFail.budget.browserAllowed, false);

  const outputs = parseGithubOutputs(fx.githubOutputPath);
  assert.equal(outputs.browser_allowed, "false");
  assert.equal(outputs.setup_status, "setup-incomplete");

  const endAfterSetupFail = runEndRef({
    env: fx.env,
    cwd: fx.repoDir,
    diagRoot: fx.diagRoot,
    jobStartMs,
    nowMs: jobStartMs + 247_000,
    uploadIndexOutcome: "skipped",
    allowLocalRemote: true,
  });
  assert.equal(endAfterSetupFail.ok, true);

  const summary = buildDiagnosticSummary({
    env: fx.env,
    diagRoot: fx.diagRoot,
    jobStatus: "failure",
    stepsObj: {
      start_ref: { outcome: "success" },
      bootstrap_npm: { outcome: "success" },
      npm_ci: { outcome: "success" },
      install_chromium: { outcome: "success" },
      prepare: { outcome: "failure" },
      browser: { outcome: "skipped" },
      pack: { outcome: "skipped" },
      part_01: { outcome: "skipped" },
      finalize: { outcome: "skipped" },
      upload_index: { outcome: "skipped" },
      end_ref: { outcome: "success" },
    },
  });
  assert.equal(summary.overallHealthy, false);
  assert.equal(summary.metadataVerification.ok, true);
  assert.equal(summary.outcomes.setup, "setup-incomplete");
  assert.equal(summary.outcomes.browserStep, "skipped");
  assert.equal(summary.outcomes.pack, "skipped");
  assert.equal(summary.outcomes.payloadUpload, "not-run");
  assert.equal(summary.outcomes.indexUpload, "skipped");
  assert.equal(summary.timings.measured.npmCiMs, 119_000);
  assert.equal(summary.timings.measured.installChromiumMs, 114_000);
  assert.equal(summary.timings.measured.firstUserStepToPrepareEndMs, 245_000);
  assert.equal(summary.timings.measured.browserStepWallMs, null);
  assert.equal(summary.timings.unmeasured.wholeJobElapsedMs, null);
  assert.equal(summary.timings.unmeasured.actualZipBytes, null);

  // Interrupted setup step (start marked, end never reached) keeps durationMs=null rather than fabricating.
  const fxCrash = createTempRemoteRepo(t, { runId: "8802" });
  const t0 = 1_700_000_100_000;
  writeFileSync(join(fxCrash.diagRoot, "state", "job-start.json"), JSON.stringify({ jobStartMs: t0 }) + "\n");
  runStartRef({
    env: fxCrash.env,
    cwd: fxCrash.repoDir,
    diagRoot: fxCrash.diagRoot,
    jobStartMs: t0,
    caseSelector: sampleCaseExactKey,
    nowMs: t0 + 5_000,
    allowLocalRemote: true,
  });
  markPhase({ diagRoot: fxCrash.diagRoot, phase: "installChromium", edge: "start", nowMs: t0 + 20_000 });
  const crashSummary = buildDiagnosticSummary({
    env: fxCrash.env,
    diagRoot: fxCrash.diagRoot,
    jobStatus: "failure",
    stepsObj: {
      start_ref: { outcome: "success" },
      bootstrap_npm: { outcome: "success" },
      npm_ci: { outcome: "success" },
      install_chromium: { outcome: "failure" },
      prepare: { outcome: "skipped" },
    },
  });
  assert.equal(crashSummary.outcomes.setup, "failed");
  assert.equal(crashSummary.timings.measured.installChromiumMs, null);

  // Reject diagRoot inside workspace, non-tier1 override, and unknown case_selector.
  assert.throws(
    () =>
      runStartRef({
        env: fx.env,
        cwd: fx.repoDir,
        diagRoot: join(fx.repoDir, "inside-repo-diag"),
        jobStartMs,
        caseSelector: sampleCaseExactKey,
        nowMs: jobStartMs + 1_000,
        allowLocalRemote: true,
      }),
    /must be outside workspace/,
  );
  assert.throws(
    () =>
      runPrepare({
        env: fx.env,
        cwd: fx.repoDir,
        diagRoot: join(fx.repoDir, "inside-repo-diag"),
        jobStartMs,
        caseSelector: sampleCaseExactKey,
        nowMs: jobStartMs + 1_000,
        inventoryOverride: fx.inventory,
        allowLocalRemote: true,
      }),
    /must be outside workspace/,
  );
  const badTierStart = runStartRef({
    env: { ...fx.env, DIAGNOSTIC_TRACE_TIER: "tier2-lite" },
    cwd: fx.repoDir,
    diagRoot: fxCrash.diagRoot,
    jobStartMs: t0,
    caseSelector: sampleCaseExactKey,
    nowMs: t0 + 1_000,
    allowLocalRemote: true,
  });
  assert.equal(badTierStart.ok, false);
  assert.match(badTierStart.error, /fixes traceTier=tier1/);

  const badCasePrep = runPrepare({
    env: fxCrash.env,
    cwd: fxCrash.repoDir,
    diagRoot: fxCrash.diagRoot,
    jobStartMs: t0,
    caseSelector: "missing.spec.ts::unknown::chromium",
    nowMs: t0 + 1_000,
    inventoryOverride: fxCrash.inventory,
    allowLocalRemote: true,
  });
  assert.equal(badCasePrep.ok, false);
  assert.equal(badCasePrep.budget.status, "failed");
});

test("exact single-file upload slot validator rejects globs, symlinks, stray files, same-length SHA-256 tamper, wrong tier, >3 parts, and control chars", async t => {
  const fx = createTempRemoteRepo(t, { runId: "8803" });
  const jobStartMs = 1_700_000_200_000;
  writeFileSync(join(fx.diagRoot, "state", "job-start.json"), JSON.stringify({ jobStartMs }) + "\n");

  const prep = runPrepare({
    env: fx.env,
    cwd: fx.repoDir,
    diagRoot: fx.diagRoot,
    jobStartMs,
    caseSelector: sampleCaseExactKey,
    nowMs: jobStartMs + 10_000,
    inventoryOverride: fx.inventory,
    allowLocalRemote: true,
  });
  assert.equal(prep.ok, true);

  const resultsDir = join(fx.diagRoot, "results");
  writeDiagnosticRunFixture(resultsDir, prep.expectedIdentity, {
    passed: true,
    extraFiles: { "case/error-context.md": "ok\n" },
  });

  const packDir = join(fx.diagRoot, "pack");
  const packed = await packDiagnosticEvidence(resultsDir, packDir, prep.expectedIdentity);
  await verifyExactUploadSlots(packDir, packed.manifest, packed.outputs, { cwd: fx.repoDir });

  // Glob rejection
  await assert.rejects(
    () => verifyExactUploadSlots(packDir, packed.manifest, { ...packed.outputs, part_01_path: `${packDir}/*.bin` }),
    /Glob characters forbidden/,
  );

  // Stray file rejection
  writeFileSync(join(packDir, "stray-tier2.bin"), "leak");
  await assert.rejects(
    () => verifyExactUploadSlots(packDir, packed.manifest, packed.outputs),
    /Unexpected stray file/,
  );
  rmSync(join(packDir, "stray-tier2.bin"));

  // Symlink rejection
  const realTarget = join(packDir, packed.manifest.parts[0].file);
  const backup = join(fx.root, "real-part.bin");
  const originalPartBytes = readFileSync(realTarget);
  writeFileSync(backup, originalPartBytes);
  rmSync(realTarget);
  symlinkSync(backup, realTarget);
  await assert.rejects(
    () => verifyExactUploadSlots(packDir, packed.manifest, packed.outputs),
    /not a matching regular file/,
  );
  rmSync(realTarget);
  writeFileSync(realTarget, originalPartBytes);

  // Same-length 1-byte mutation caught by streaming pre-upload SHA-256 check
  const tamperedBytes = Buffer.from(originalPartBytes);
  tamperedBytes[tamperedBytes.length - 1] ^= 0xff;
  assert.equal(tamperedBytes.length, originalPartBytes.length);
  writeFileSync(realTarget, tamperedBytes);
  await assert.rejects(
    () => verifyExactUploadSlots(packDir, packed.manifest, packed.outputs, { cwd: fx.repoDir }),
    /file digest mismatch on disk/,
  );
  writeFileSync(realTarget, originalPartBytes);

  // Wrong tier rejection & >3 parts rejection & inactive non-empty slot rejection
  await assert.rejects(
    () =>
      verifyExactUploadSlots(
        packDir,
        {
          ...packed.manifest,
          parts: [{ ...packed.manifest.parts[0], tier: "tier2-bounded-trace" }],
        },
        packed.outputs,
      ),
    /non-Tier-1 part/,
  );
  await assert.rejects(
    () =>
      verifyExactUploadSlots(
        packDir,
        {
          ...packed.manifest,
          parts: [packed.manifest.parts[0], packed.manifest.parts[0], packed.manifest.parts[0], packed.manifest.parts[0]],
        },
        packed.outputs,
      ),
    /exceeds maxParts=3/,
  );
  await assert.rejects(
    () => verifyExactUploadSlots(packDir, packed.manifest, { ...packed.outputs, part_02_path: realTarget }),
    /Inactive upload slot part_02 must be empty/,
  );
  await assert.rejects(
    () => verifyExactUploadSlots(packDir, packed.manifest, { ...packed.outputs, part_01_sha256: "f".repeat(64) }),
    /tier\/sha256\/size mismatch/,
  );
  await assert.rejects(
    () =>
      verifyExactUploadSlots(
        packDir,
        {
          ...packed.manifest,
          totals: {
            ...packed.manifest.totals,
            reservedTransportBytes: remoteProfileLimits.maxActualZipTotalBytes,
          },
        },
        packed.outputs,
      ),
    /exceeds <50 MiB reserved transport budget/,
  );

  // Slot filter rejects part_04 (even if skipped) and malformed slot objects.
  assert.throws(
    () => extractDiagnosticUploadResults({ part_01: { outcome: "success" }, part_04: { outcome: "skipped" } }),
    /Unexpected upload slot key beyond maxParts=3: part_04/,
  );
  assert.throws(() => extractDiagnosticUploadResults({ part_01: "bad" }), /plain object/);
  assert.deepEqual(
    extractDiagnosticUploadResults({
      checkout: { outcome: "success" },
      part_01: { outcome: "success", outputs: { "artifact-id": "101", "artifact-digest": "a".repeat(64) } },
      part_02: { outcome: "skipped", outputs: {} },
    }),
    {
      part_01: { outcome: "success", outputs: { "artifact-id": "101", "artifact-digest": "a".repeat(64) } },
      part_02: { outcome: "skipped", outputs: {} },
    },
  );

  // GitHub output injection guard
  assert.throws(() => writeGithubOutputs(fx.githubOutputPath, { foo: "bar\nbaz=1" }), /forbidden control/);
});

test("end-to-end simulated remote pipeline preserves passing and failing verdicts, ZIP CRCs, and byte-identical restore", async t => {
  for (const scenario of [
    {
      name: "passing",
      passed: true,
      browserOutcome: "success",
      expectedFinalizeExit: 0,
      expectedVerdict: "diagnostic-passed",
      extraFiles: {},
    },
    {
      name: "failing",
      passed: false,
      browserOutcome: "failure",
      expectedFinalizeExit: 1,
      expectedVerdict: "diagnostic-failed",
      extraFiles: {
        "case/error-context.md": "# Page snapshot\n",
        "case/test-failed-1.png": Buffer.from("fake-png-bytes"),
        "case/test-failed-1.json": JSON.stringify({ error: "boom" }) + "\n",
        "case/trace.zip": Buffer.from("trace-must-stay-out-of-tier1"),
      },
    },
  ]) {
    const fx = createTempRemoteRepo(t, { runId: scenario.passed ? "8901" : "8902" });
    const jobStartMs = 1_700_000_300_000;
    writeFileSync(join(fx.diagRoot, "state", "job-start.json"), JSON.stringify({ jobStartMs }) + "\n");

    const startRes = runStartRef({
      env: fx.env,
      cwd: fx.repoDir,
      diagRoot: fx.diagRoot,
      jobStartMs,
      caseSelector: sampleCaseExactKey,
      nowMs: jobStartMs + 2_000,
      allowLocalRemote: true,
    });
    assert.equal(startRes.ok, true, scenario.name);

    markPhase({ diagRoot: fx.diagRoot, phase: "bootstrapNpm", edge: "start", nowMs: jobStartMs + 2_100 });
    markPhase({ diagRoot: fx.diagRoot, phase: "bootstrapNpm", edge: "end", exitCode: 0, nowMs: jobStartMs + 3_000 });
    markPhase({ diagRoot: fx.diagRoot, phase: "npmCi", edge: "start", nowMs: jobStartMs + 3_100 });
    markPhase({ diagRoot: fx.diagRoot, phase: "npmCi", edge: "end", exitCode: 0, nowMs: jobStartMs + 8_000 });
    markPhase({ diagRoot: fx.diagRoot, phase: "installChromium", edge: "start", nowMs: jobStartMs + 8_100 });
    markPhase({ diagRoot: fx.diagRoot, phase: "installChromium", edge: "end", exitCode: 0, nowMs: jobStartMs + 15_000 });

    const prep = runPrepare({
      env: fx.env,
      cwd: fx.repoDir,
      diagRoot: fx.diagRoot,
      jobStartMs,
      caseSelector: sampleCaseExactKey,
      nowMs: jobStartMs + 16_000,
      githubOutputPath: fx.githubOutputPath,
      inventoryOverride: fx.inventory,
      allowLocalRemote: true,
    });
    assert.equal(prep.ok, true, scenario.name);

    markPhase({ diagRoot: fx.diagRoot, phase: "browser", edge: "start", nowMs: jobStartMs + 17_000 });
    writeDiagnosticRunFixture(prep.resultsDir, prep.expectedIdentity, {
      passed: scenario.passed,
      extraFiles: scenario.extraFiles,
    });
    markPhase({
      diagRoot: fx.diagRoot,
      phase: "browser",
      edge: "end",
      exitCode: scenario.passed ? 0 : 1,
      nowMs: jobStartMs + 20_500,
    });

    const packRes = await runPack({
      env: fx.env,
      cwd: fx.repoDir,
      diagRoot: fx.diagRoot,
      jobStartMs,
      nowMs: jobStartMs + 22_000,
      postPackNowMs: jobStartMs + 24_000,
      resultsDir: prep.resultsDir,
      packDir: prep.packDir,
      expectedIdentityPath: prep.expectedIdentityPath,
      githubOutputPath: fx.githubOutputPath,
    });
    assert.equal(packRes.ok, true, scenario.name);
    assert.equal(packRes.outputs.upload_allowed, "true");
    assert.equal(packRes.outputs.part_01_allowed, "true");
    assert.equal(packRes.outputs.part_count, "1");
    assert.equal(packRes.manifest.testComplete, scenario.passed);
    if (!scenario.passed) {
      assert.ok(packRes.manifest.omitted.some(o => o.path === "case/trace.zip" && o.reason === "omitted-by-policy"));
    }

    // Create single-file STORE outer ZIP for part_01 matching actions/upload-artifact@v7 compression-level: 0.
    const part = packRes.manifest.parts[0];
    const partZip = await createSingleFileZip(
      join(prep.packDir, part.file),
      join(fx.zipsDir, `${part.name}.zip`),
      part.file,
      { method: 0 },
    );

    const stepsObj = {
      checkout: { outcome: "success" },
      setup_node: { outcome: "success" },
      start_ref: { outcome: "success" },
      bootstrap_npm: { outcome: "success" },
      npm_ci: { outcome: "success" },
      install_chromium: { outcome: "success" },
      prepare: { outcome: "success" },
      browser: { outcome: scenario.browserOutcome },
      pack: { outcome: "success" },
      part_01: {
        outcome: "success",
        outputs: {
          "artifact-id": "51001",
          "artifact-digest": partZip.zipSha256,
        },
      },
      part_02: { outcome: "skipped", outputs: {} },
      part_03: { outcome: "skipped", outputs: {} },
    };

    const finRes = await runFinalize({
      env: fx.env,
      diagRoot: fx.diagRoot,
      jobStartMs,
      nowMs: jobStartMs + 28_000,
      postFinalizeNowMs: jobStartMs + 30_000,
      packDir: prep.packDir,
      expectedIdentityPath: prep.expectedIdentityPath,
      browserOutcome: scenario.browserOutcome,
      stepsObj,
      githubOutputPath: fx.githubOutputPath,
    });
    assert.equal(finRes.exitCode, scenario.expectedFinalizeExit, scenario.name);
    assert.equal(finRes.indexReady, true);
    assert.equal(finRes.result.manifest.uploadComplete, true);
    assert.equal(finRes.result.manifest.testComplete, scenario.passed);

    const indexName = packRes.outputs.index_name;
    const indexZip = await createSingleFileZip(
      join(prep.packDir, "manifest.json"),
      join(fx.zipsDir, `${indexName}.zip`),
      "manifest.json",
      { method: 0 },
    );

    const endRes = runEndRef({
      env: fx.env,
      cwd: fx.repoDir,
      diagRoot: fx.diagRoot,
      jobStartMs,
      nowMs: jobStartMs + 35_000,
      uploadIndexOutcome: "success",
      allowLocalRemote: true,
    });
    assert.equal(endRes.ok, true, scenario.name);

    const allSteps = {
      ...stepsObj,
      finalize: { outcome: finRes.ok ? "success" : "failure" },
      upload_index: {
        outcome: "success",
        outputs: {
          "artifact-id": "51999",
          "artifact-digest": indexZip.zipSha256,
        },
      },
      end_ref: { outcome: "success" },
    };
    const summary = buildDiagnosticSummary({
      env: fx.env,
      diagRoot: fx.diagRoot,
      stepsObj: allSteps,
      jobStatus: scenario.passed ? "success" : "failure",
      caseSelector: sampleCaseExactKey,
    });
    assert.equal(summary.acceptanceEligible, false);
    assert.equal(summary.metadataVerification.ok, true, JSON.stringify(summary.metadataVerification));
    assert.equal(summary.metadataVerification.report.status, "verified-finalized");
    assert.equal(summary.metadataVerification.manifest.status, "verified");
    assert.equal(summary.overallHealthy, scenario.passed);
    assert.equal(summary.outcomes.refStart, "passed");
    assert.equal(summary.outcomes.setup, "complete");
    assert.equal(summary.outcomes.browserStep, scenario.browserOutcome);
    assert.equal(summary.outcomes.reportVerdict, scenario.expectedVerdict);
    assert.equal(summary.outcomes.pack, "complete");
    assert.equal(summary.outcomes.payloadUpload, "complete");
    assert.equal(summary.outcomes.indexUpload, "success");
    assert.equal(summary.outcomes.refEnd, "passed");
    assert.equal(summary.uploadSlots.index.artifactId, "51999");
    assert.equal(summary.uploadSlots.index.digest, indexZip.zipSha256);
    assert.equal(summary.uploadSlots.index.receiptEmbedded, false);
    assert.ok(summary.bytes.uniquePackedOriginalBytes > 0);
    assert.equal(summary.timings.measured.firstUserStepToPrepareEndMs, 16_000);
    assert.equal(summary.timings.measured.caseDurationMs, 2400);
    assert.equal(summary.timings.measured.beforeHooksMs, 300);
    assert.equal(summary.timings.estimatedBySubtraction.setupElapsedSinceJobStartMs, undefined);
    assert.equal(summary.timings.estimatedBySubtraction.testBodyMs, 1850);
    assert.equal(summary.timings.unmeasured.wholeJobElapsedMs, null);
    assert.equal(summary.timings.unmeasured.actualZipBytes, null);
    assert.equal(summary.timings.unmeasured.osPeakDiskBytes, null);

    const md = renderDiagnosticSummaryMarkdown(summary);
    assert.match(md, /acceptanceEligible: false/);
    assert.match(md, /Metadata Verification/);
    assert.match(md, /Unique packed original:/);
    assert.match(md, /Est \(subtraction\)/);
    assert.match(md, /Unmeasured/);

    // Remote restore with external API metadata & independent expectedIdentity (prepared BEFORE run).
    const apiMetadata = {
      artifacts: [
        {
          id: 51001,
          name: part.name,
          size_in_bytes: partZip.zipSize,
          digest: `sha256:${partZip.zipSha256}`,
          expired: false,
          workflow_run: { id: Number(fx.env.GITHUB_RUN_ID), head_sha: fx.headSha },
        },
        {
          id: 51999,
          name: indexName,
          size_in_bytes: indexZip.zipSize,
          digest: `sha256:${indexZip.zipSha256}`,
          expired: false,
          workflow_run: { id: Number(fx.env.GITHUB_RUN_ID), head_sha: fx.headSha },
        },
      ],
    };

    const restored = await restoreRemoteDiagnosticBundle({
      zipsDir: fx.zipsDir,
      apiMetadata,
      outputDir: fx.restoredDir,
      expectedIdentity: prep.expectedIdentity,
    });
    assert.equal(restored.acceptanceEligible, false);
    assert.equal(restored.zipVerification.fullCrcVerified, true);
    assert.equal(restored.bundleStatus.verdict, scenario.expectedVerdict);
    assert.ok(restored.zipVerification.actualZipBytes < remoteProfileLimits.maxActualZipTotalBytes);
    for (const relPath of restored.selectedPaths) {
      assert.equal(
        sha256Hex(readFileSync(join(fx.restoredDir, relPath))),
        sha256Hex(readFileSync(join(prep.resultsDir, relPath))),
        `Restored mismatch at ${relPath}`,
      );
    }
  }

  // Abrupt browser crash before provenance/report -> pack fails closed with empty index_name.
  const fxCrash = createTempRemoteRepo(t, { runId: "8903" });
  const crashT0 = 1_700_000_350_000;
  writeFileSync(join(fxCrash.diagRoot, "state", "job-start.json"), JSON.stringify({ jobStartMs: crashT0 }) + "\n");
  const prepCrash = runPrepare({
    env: fxCrash.env,
    cwd: fxCrash.repoDir,
    diagRoot: fxCrash.diagRoot,
    jobStartMs: crashT0,
    caseSelector: sampleCaseExactKey,
    nowMs: crashT0 + 5_000,
    inventoryOverride: fxCrash.inventory,
    allowLocalRemote: true,
  });
  mkdirSync(prepCrash.resultsDir, { recursive: true });
  const crashPack = await runPack({
    env: fxCrash.env,
    cwd: fxCrash.repoDir,
    diagRoot: fxCrash.diagRoot,
    jobStartMs: crashT0,
    nowMs: crashT0 + 10_000,
    resultsDir: prepCrash.resultsDir,
    packDir: prepCrash.packDir,
    expectedIdentityPath: prepCrash.expectedIdentityPath,
    githubOutputPath: fxCrash.githubOutputPath,
  });
  assert.equal(crashPack.ok, false);
  assert.equal(crashPack.exitCode, 1);
  assert.equal(crashPack.outputs.upload_allowed, "false");
  assert.equal(crashPack.outputs.part_01_allowed, "false");
  assert.equal(crashPack.outputs.index_name, "");
});

test("partial upload failure preserves partial index and Tier-1 salvage while missing receipts and index failure fail closed", async t => {
  const fx = createTempRemoteRepo(t, { runId: "8910" });
  const jobStartMs = 1_700_000_400_000;
  writeFileSync(join(fx.diagRoot, "state", "job-start.json"), JSON.stringify({ jobStartMs }) + "\n");

  const prep = runPrepare({
    env: fx.env,
    cwd: fx.repoDir,
    diagRoot: fx.diagRoot,
    jobStartMs,
    caseSelector: sampleCaseExactKey,
    nowMs: jobStartMs + 5_000,
    inventoryOverride: fx.inventory,
    allowLocalRemote: true,
  });
  assert.equal(prep.ok, true);

  // Create incompressible random PNG attachments so Tier-1 splits cleanly across 2 parts under maxPartBytes=2500.
  const pngBytesA = createHash("sha256").update("chunkA").digest();
  const rawBlob = Buffer.concat(Array.from({ length: 80 }, (_, idx) => createHash("sha256").update(`blk-${idx}`).digest()));
  writeDiagnosticRunFixture(prep.resultsDir, prep.expectedIdentity, {
    passed: false,
    extraFiles: {
      "case/error-context.md": "Error context for Tier-1 salvage\n",
      "case/test-failed-1.png": Buffer.concat([pngBytesA, rawBlob]),
    },
  });

  const tightLimits = { maxPartBytes: 2500, maxTier1PayloadBytes: 60_000, maxTotalPayloadBytes: 60_000 };
  const packRes = await runPack({
    env: fx.env,
    cwd: fx.repoDir,
    diagRoot: fx.diagRoot,
    jobStartMs,
    nowMs: jobStartMs + 10_000,
    resultsDir: prep.resultsDir,
    packDir: prep.packDir,
    expectedIdentityPath: prep.expectedIdentityPath,
    limits: tightLimits,
  });
  assert.equal(packRes.ok, true);
  assert.ok(packRes.manifest.parts.length >= 2, `Expected >=2 parts, got ${packRes.manifest.parts.length}`);

  const part1 = packRes.manifest.parts[0];
  const part1Zip = await createSingleFileZip(
    join(prep.packDir, part1.file),
    join(fx.zipsDir, `${part1.name}.zip`),
    part1.file,
    { method: 0 },
  );

  // Simulate part_01 success, part_02 upload failure!
  const finPartial = await runFinalize({
    env: fx.env,
    diagRoot: fx.diagRoot,
    jobStartMs,
    nowMs: jobStartMs + 15_000,
    packDir: prep.packDir,
    expectedIdentityPath: prep.expectedIdentityPath,
    browserOutcome: "failure",
    limits: tightLimits,
    stepsObj: {
      part_01: { outcome: "success", outputs: { "artifact-id": "61001", "artifact-digest": part1Zip.zipSha256 } },
      part_02: { outcome: "failure", outputs: {} },
      ...(packRes.manifest.parts.length === 3 ? { part_03: { outcome: "failure", outputs: {} } } : {}),
    },
  });
  assert.equal(finPartial.exitCode, 1);
  assert.equal(finPartial.indexReady, true);
  assert.equal(finPartial.result.manifest.outcomes.upload, "incomplete");
  assert.equal(finPartial.result.manifest.parts[0].uploaded, true);
  assert.equal(finPartial.result.manifest.parts[1].uploaded, false);

  const indexName = packRes.outputs.index_name;
  const indexZip = await createSingleFileZip(
    join(prep.packDir, "manifest.json"),
    join(fx.zipsDir, `${indexName}.zip`),
    "manifest.json",
    { method: 0 },
  );
  const apiMetadata = {
    artifacts: [
      {
        id: 61001,
        name: part1.name,
        size_in_bytes: part1Zip.zipSize,
        digest: `sha256:${part1Zip.zipSha256}`,
        expired: false,
        workflow_run: { id: Number(fx.env.GITHUB_RUN_ID), head_sha: fx.headSha },
      },
      {
        id: 61999,
        name: indexName,
        size_in_bytes: indexZip.zipSize,
        digest: `sha256:${indexZip.zipSha256}`,
        expired: false,
        workflow_run: { id: Number(fx.env.GITHUB_RUN_ID), head_sha: fx.headSha },
      },
    ],
  };

  // Full restore must reject incomplete upload, while exact --path salvage of part_01 Tier-1 succeeds!
  await assert.rejects(
    () =>
      restoreRemoteDiagnosticBundle({
        zipsDir: fx.zipsDir,
        apiMetadata,
        outputDir: join(fx.root, "full-out"),
        expectedIdentity: prep.expectedIdentity,
        limits: tightLimits,
      }),
    /incomplete/i,
  );
  const salvaged = await restoreRemoteDiagnosticBundle({
    zipsDir: fx.zipsDir,
    apiMetadata,
    outputDir: fx.restoredDir,
    expectedIdentity: prep.expectedIdentity,
    paths: [diagnosticReportFileName, "case/error-context.md"],
    limits: tightLimits,
  });
  assert.equal(salvaged.partial, true);
  assert.equal(salvaged.acceptanceEligible, false);
  assert.equal(salvaged.bundleStatus.uploadOutcome, "incomplete");
  assert.equal(
    readFileSync(join(fx.restoredDir, "case/error-context.md"), "utf8"),
    "Error context for Tier-1 salvage\n",
  );

  // Missing receipt despite outcome="success" -> finalize fails but leaves indexReady=true.
  const fxMissingReceipt = createTempRemoteRepo(t, { runId: "8911" });
  writeFileSync(join(fxMissingReceipt.diagRoot, "state", "job-start.json"), JSON.stringify({ jobStartMs }) + "\n");
  runStartRef({
    env: fxMissingReceipt.env,
    cwd: fxMissingReceipt.repoDir,
    diagRoot: fxMissingReceipt.diagRoot,
    jobStartMs,
    caseSelector: sampleCaseExactKey,
    nowMs: jobStartMs + 2_000,
    allowLocalRemote: true,
  });
  const prepMr = runPrepare({
    env: fxMissingReceipt.env,
    cwd: fxMissingReceipt.repoDir,
    diagRoot: fxMissingReceipt.diagRoot,
    jobStartMs,
    caseSelector: sampleCaseExactKey,
    nowMs: jobStartMs + 5_000,
    inventoryOverride: fxMissingReceipt.inventory,
    allowLocalRemote: true,
  });
  writeDiagnosticRunFixture(prepMr.resultsDir, prepMr.expectedIdentity, { passed: true });
  await runPack({
    env: fxMissingReceipt.env,
    cwd: fxMissingReceipt.repoDir,
    diagRoot: fxMissingReceipt.diagRoot,
    jobStartMs,
    nowMs: jobStartMs + 10_000,
    resultsDir: prepMr.resultsDir,
    packDir: prepMr.packDir,
    expectedIdentityPath: prepMr.expectedIdentityPath,
  });
  const finMr = await runFinalize({
    env: fxMissingReceipt.env,
    diagRoot: fxMissingReceipt.diagRoot,
    jobStartMs,
    nowMs: jobStartMs + 15_000,
    packDir: prepMr.packDir,
    expectedIdentityPath: prepMr.expectedIdentityPath,
    browserOutcome: "success",
    stepsObj: {
      part_01: { outcome: "success", outputs: {} },
    },
  });
  assert.equal(finMr.exitCode, 1);
  assert.equal(finMr.indexReady, true);
  assert.equal(finMr.result.manifest.uploadComplete, false);
  assert.match(finMr.result.manifest.errors.join("\n"), /Missing or failed upload/);
  runEndRef({
    env: fxMissingReceipt.env,
    cwd: fxMissingReceipt.repoDir,
    diagRoot: fxMissingReceipt.diagRoot,
    jobStartMs,
    nowMs: jobStartMs + 20_000,
    uploadIndexOutcome: "failure",
    allowLocalRemote: true,
  });

  // Index upload failure fails closed even if jobStatus="success" is passed to summary CLI.
  const cliSummary = await runWorkflowActionCli(
    ["summary", "--diag-root", fxMissingReceipt.diagRoot, "--job-status", "success"],
    {
      ...fxMissingReceipt.env,
      STEPS_JSON: JSON.stringify({
        start_ref: { outcome: "success" },
        bootstrap_npm: { outcome: "success" },
        npm_ci: { outcome: "success" },
        install_chromium: { outcome: "success" },
        prepare: { outcome: "success" },
        browser: { outcome: "success" },
        pack: { outcome: "success" },
        part_01: { outcome: "success" },
        finalize: { outcome: "failure" },
        upload_index: { outcome: "failure" },
        end_ref: { outcome: "success" },
      }),
    },
  );
  assert.equal(cliSummary.exitCode, 1);
  assert.equal(cliSummary.payload.outcomes.indexUpload, "failure");
  assert.equal(cliSummary.payload.overallHealthy, false);

  // Crashed finalize leaving manifest.outcomes.upload="not-run" must not hide failed part_01 in summary.
  const fxCrashFin = createTempRemoteRepo(t, { runId: "8912" });
  writeFileSync(join(fxCrashFin.diagRoot, "state", "job-start.json"), JSON.stringify({ jobStartMs }) + "\n");
  runStartRef({
    env: fxCrashFin.env,
    cwd: fxCrashFin.repoDir,
    diagRoot: fxCrashFin.diagRoot,
    jobStartMs,
    caseSelector: sampleCaseExactKey,
    nowMs: jobStartMs + 2_000,
    allowLocalRemote: true,
  });
  const prepCf = runPrepare({
    env: fxCrashFin.env,
    cwd: fxCrashFin.repoDir,
    diagRoot: fxCrashFin.diagRoot,
    jobStartMs,
    caseSelector: sampleCaseExactKey,
    nowMs: jobStartMs + 5_000,
    inventoryOverride: fxCrashFin.inventory,
    allowLocalRemote: true,
  });
  writeDiagnosticRunFixture(prepCf.resultsDir, prepCf.expectedIdentity, { passed: true });
  await runPack({
    env: fxCrashFin.env,
    cwd: fxCrashFin.repoDir,
    diagRoot: fxCrashFin.diagRoot,
    jobStartMs,
    nowMs: jobStartMs + 10_000,
    resultsDir: prepCf.resultsDir,
    packDir: prepCf.packDir,
    expectedIdentityPath: prepCf.expectedIdentityPath,
  });
  runEndRef({
    env: fxCrashFin.env,
    cwd: fxCrashFin.repoDir,
    diagRoot: fxCrashFin.diagRoot,
    jobStartMs,
    nowMs: jobStartMs + 15_000,
    uploadIndexOutcome: "skipped",
    allowLocalRemote: true,
  });
  const cfSummary = buildDiagnosticSummary({
    env: fxCrashFin.env,
    diagRoot: fxCrashFin.diagRoot,
    jobStatus: "failure",
    stepsObj: {
      start_ref: { outcome: "success" },
      bootstrap_npm: { outcome: "success" },
      npm_ci: { outcome: "success" },
      install_chromium: { outcome: "success" },
      prepare: { outcome: "success" },
      browser: { outcome: "success" },
      pack: { outcome: "success" },
      part_01: { outcome: "failure" },
      finalize: { outcome: "failure" },
      upload_index: { outcome: "skipped" },
      end_ref: { outcome: "success" },
    },
  });
  assert.equal(cfSummary.outcomes.payloadUpload, "failed");
  assert.equal(cfSummary.outcomes.finalize, "failed");
  assert.equal(cfSummary.overallHealthy, false);
});

test("ref movement at start or end, dirty worktree, and cancelled jobs are strictly rejected and separated in summary", async t => {
  const jobStartMs = 1_700_000_500_000;

  // 1) Ref movement before start-ref
  const fxStartMove = createTempRemoteRepo(t, { runId: "8920" });
  writeFileSync(join(fxStartMove.diagRoot, "state", "job-start.json"), JSON.stringify({ jobStartMs }) + "\n");
  fxStartMove.bareGit("update-ref", "refs/heads/ci-diagnostic-d3-test", fxStartMove.baseSha);
  const startMoved = runStartRef({
    env: fxStartMove.env,
    cwd: fxStartMove.repoDir,
    diagRoot: fxStartMove.diagRoot,
    jobStartMs,
    caseSelector: sampleCaseExactKey,
    nowMs: jobStartMs + 1_000,
    allowLocalRemote: true,
  });
  assert.equal(startMoved.ok, false);
  assert.equal(startMoved.exitCode, 1);
  assert.match(startMoved.error, /head changed/);

  // 2) Dirty worktree rejection
  const fxDirty = createTempRemoteRepo(t, { runId: "8921" });
  writeFileSync(join(fxDirty.diagRoot, "state", "job-start.json"), JSON.stringify({ jobStartMs }) + "\n");
  writeFileSync(join(fxDirty.repoDir, "untracked.txt"), "dirty\n");
  const dirtyStart = runStartRef({
    env: fxDirty.env,
    cwd: fxDirty.repoDir,
    diagRoot: fxDirty.diagRoot,
    jobStartMs,
    caseSelector: sampleCaseExactKey,
    nowMs: jobStartMs + 1_000,
    allowLocalRemote: true,
  });
  assert.equal(dirtyStart.ok, false);
  assert.match(dirtyStart.error, /clean git worktree/);

  // 3) Ref movement between start-ref/prepare and end-ref
  const fxEndMove = createTempRemoteRepo(t, { runId: "8922" });
  writeFileSync(join(fxEndMove.diagRoot, "state", "job-start.json"), JSON.stringify({ jobStartMs }) + "\n");
  assert.equal(
    runStartRef({
      env: fxEndMove.env,
      cwd: fxEndMove.repoDir,
      diagRoot: fxEndMove.diagRoot,
      jobStartMs,
      caseSelector: sampleCaseExactKey,
      nowMs: jobStartMs + 1_000,
      allowLocalRemote: true,
    }).ok,
    true,
  );
  const prepEndMove = runPrepare({
    env: fxEndMove.env,
    cwd: fxEndMove.repoDir,
    diagRoot: fxEndMove.diagRoot,
    jobStartMs,
    caseSelector: sampleCaseExactKey,
    nowMs: jobStartMs + 5_000,
    inventoryOverride: fxEndMove.inventory,
    allowLocalRemote: true,
  });
  assert.equal(prepEndMove.ok, true);

  // Move target base codex/modern-amfv before end-ref!
  fxEndMove.bareGit("update-ref", "refs/heads/codex/modern-amfv", fxEndMove.headSha);
  const endMoved = runEndRef({
    env: fxEndMove.env,
    cwd: fxEndMove.repoDir,
    diagRoot: fxEndMove.diagRoot,
    jobStartMs,
    nowMs: jobStartMs + 20_000,
    uploadIndexOutcome: "skipped",
    allowLocalRemote: true,
  });
  assert.equal(endMoved.ok, false);
  assert.equal(endMoved.exitCode, 1);
  assert.match(endMoved.error, /base changed/i);

  const endMoveSummary = buildDiagnosticSummary({
    env: fxEndMove.env,
    diagRoot: fxEndMove.diagRoot,
    jobStatus: "failure",
    stepsObj: {
      start_ref: { outcome: "success" },
      bootstrap_npm: { outcome: "success" },
      npm_ci: { outcome: "success" },
      install_chromium: { outcome: "success" },
      prepare: { outcome: "success" },
      end_ref: { outcome: "failure" },
    },
  });
  assert.equal(endMoveSummary.outcomes.refStart, "passed");
  assert.equal(endMoveSummary.outcomes.refEnd, "failed");
  assert.equal(endMoveSummary.overallHealthy, false);

  // 4) Cancelled job keeps incomplete timings null and notes salvage limitation
  const fxCancel = createTempRemoteRepo(t, { runId: "8923" });
  writeFileSync(join(fxCancel.diagRoot, "state", "job-start.json"), JSON.stringify({ jobStartMs }) + "\n");
  runStartRef({
    env: fxCancel.env,
    cwd: fxCancel.repoDir,
    diagRoot: fxCancel.diagRoot,
    jobStartMs,
    caseSelector: sampleCaseExactKey,
    nowMs: jobStartMs + 1_000,
    allowLocalRemote: true,
  });
  assert.equal(
    runPrepare({
      env: fxCancel.env,
      cwd: fxCancel.repoDir,
      diagRoot: fxCancel.diagRoot,
      jobStartMs,
      caseSelector: sampleCaseExactKey,
      nowMs: jobStartMs + 5_000,
      inventoryOverride: fxCancel.inventory,
      allowLocalRemote: true,
    }).ok,
    true,
  );
  markPhase({ diagRoot: fxCancel.diagRoot, phase: "browser", edge: "start", nowMs: jobStartMs + 20_000 });
  const cancelSummary = buildDiagnosticSummary({
    env: fxCancel.env,
    diagRoot: fxCancel.diagRoot,
    jobStatus: "cancelled",
    stepsObj: {
      start_ref: { outcome: "success" },
      bootstrap_npm: { outcome: "success" },
      npm_ci: { outcome: "success" },
      install_chromium: { outcome: "success" },
      prepare: { outcome: "success" },
      browser: { outcome: "cancelled" },
      pack: { outcome: "skipped" },
      upload_index: { outcome: "skipped" },
      end_ref: { outcome: "skipped" },
    },
  });
  assert.equal(cancelSummary.cancelled, true);
  assert.equal(cancelSummary.outcomes.browserStep, "cancelled");
  assert.equal(cancelSummary.outcomes.pack, "skipped");
  assert.equal(cancelSummary.outcomes.indexUpload, "skipped");
  assert.equal(cancelSummary.timings.measured.browserStepWallMs, null);
  assert.equal(cancelSummary.overallHealthy, false);
  const cancelMd = renderDiagnosticSummaryMarkdown(cancelSummary);
  assert.match(cancelMd, /Hard cancel or missing\/un-uploaded manifest\.json does not guarantee verified remote salvage/);

  // Verify exported schema constant unused check passes
  assert.equal(diagnosticEvidenceSchema, "ci-diagnostic-evidence-v1");
  assert.ok(fileURLToPath(workflowFileUrl).endsWith(".github/workflows/ci-diagnostic.yml"));
});

test("operational post-browser deadline gates and preflight scratch guard enforce bounded salvage and fail closed cleanly", async t => {
  const jobStartMs = 1_700_000_600_000;

  // 1) Shared stage-budget boundary checks (exact cutoff vs 1ms below required reserve)
  for (const [stage, requiredMs] of Object.entries(diagnosticStagePolicy.requiredRemainingMs)) {
    const exactNow = jobStartMs + diagnosticOperationalJobBudgetMs - requiredMs;
    const passDecision = evaluateStageBudget({ stage, jobStartMs, nowMs: exactNow });
    assert.equal(passDecision.allowed, true, `${stage} at exact threshold`);
    assert.equal(passDecision.status, "admitted");
    assert.equal(passDecision.headroomMs, 0);

    const failDecision = evaluateStageBudget({ stage, jobStartMs, nowMs: exactNow + 1 });
    assert.equal(failDecision.allowed, false, `${stage} 1ms past threshold`);
    assert.equal(failDecision.status, "budget-incomplete");
    assert.equal(failDecision.headroomMs, -1);
    assert.match(failDecision.reason, /budget-incomplete/);
  }

  // 2) Browser finishes near deadline -> pack rejected as budget-incomplete, end_ref still admits & summary stays honest
  const fxNearPack = createTempRemoteRepo(t, { runId: "8930" });
  writeFileSync(join(fxNearPack.diagRoot, "state", "job-start.json"), JSON.stringify({ jobStartMs }) + "\n");
  runStartRef({
    env: fxNearPack.env,
    cwd: fxNearPack.repoDir,
    diagRoot: fxNearPack.diagRoot,
    jobStartMs,
    caseSelector: sampleCaseExactKey,
    nowMs: jobStartMs + 2_000,
    allowLocalRemote: true,
  });
  const prepNearPack = runPrepare({
    env: fxNearPack.env,
    cwd: fxNearPack.repoDir,
    diagRoot: fxNearPack.diagRoot,
    jobStartMs,
    caseSelector: sampleCaseExactKey,
    nowMs: jobStartMs + 20_000,
    inventoryOverride: fxNearPack.inventory,
    allowLocalRemote: true,
  });
  assert.equal(prepNearPack.ok, true);
  writeDiagnosticRunFixture(prepNearPack.resultsDir, prepNearPack.expectedIdentity, { passed: false });

  // Remaining operational = 110_000ms (< 115_000ms required for pack) -> pack skipped as budget-incomplete.
  const nearPackRes = await runPack({
    env: fxNearPack.env,
    cwd: fxNearPack.repoDir,
    diagRoot: fxNearPack.diagRoot,
    jobStartMs,
    nowMs: jobStartMs + diagnosticOperationalJobBudgetMs - 110_000,
    resultsDir: prepNearPack.resultsDir,
    packDir: prepNearPack.packDir,
    expectedIdentityPath: prepNearPack.expectedIdentityPath,
    githubOutputPath: fxNearPack.githubOutputPath,
  });
  assert.equal(nearPackRes.ok, false);
  assert.equal(nearPackRes.budgetStatus, "budget-incomplete");
  assert.equal(nearPackRes.outputs.part_01_allowed, "false");
  assert.equal(nearPackRes.outputs.index_name, "");

  const nearEndRes = runEndRef({
    env: fxNearPack.env,
    cwd: fxNearPack.repoDir,
    diagRoot: fxNearPack.diagRoot,
    jobStartMs,
    nowMs: jobStartMs + diagnosticOperationalJobBudgetMs - 105_000,
    uploadIndexOutcome: "skipped",
    allowLocalRemote: true,
  });
  assert.equal(nearEndRes.ok, true);

  const nearPackSummary = buildDiagnosticSummary({
    env: fxNearPack.env,
    diagRoot: fxNearPack.diagRoot,
    jobStatus: "failure",
    stepsObj: {
      start_ref: { outcome: "success" },
      prepare: { outcome: "success" },
      browser: { outcome: "failure" },
      pack: { outcome: "failure" },
      part_01: { outcome: "skipped" },
      finalize: { outcome: "skipped" },
      upload_index: { outcome: "skipped" },
      end_ref: { outcome: "success" },
    },
  });
  assert.equal(nearPackSummary.overallHealthy, false);
  assert.equal(nearPackSummary.outcomes.setup, "complete");
  assert.equal(nearPackSummary.outcomes.pack, "budget-incomplete");
  assert.equal(nearPackSummary.outcomes.refEnd, "passed");

  // 3) Slow part_01 -> gate_part_02 skips part_02 while part_01 receipt + partial index preserve Tier-1 salvage!
  const fxMulti = createTempRemoteRepo(t, { runId: "8931" });
  writeFileSync(join(fxMulti.diagRoot, "state", "job-start.json"), JSON.stringify({ jobStartMs }) + "\n");
  runStartRef({
    env: fxMulti.env,
    cwd: fxMulti.repoDir,
    diagRoot: fxMulti.diagRoot,
    jobStartMs,
    caseSelector: sampleCaseExactKey,
    nowMs: jobStartMs + 2_000,
    allowLocalRemote: true,
  });
  const prepMulti = runPrepare({
    env: fxMulti.env,
    cwd: fxMulti.repoDir,
    diagRoot: fxMulti.diagRoot,
    jobStartMs,
    caseSelector: sampleCaseExactKey,
    nowMs: jobStartMs + 10_000,
    inventoryOverride: fxMulti.inventory,
    allowLocalRemote: true,
  });
  const rawBlob = Buffer.concat(Array.from({ length: 80 }, (_, idx) => createHash("sha256").update(`p7-${idx}`).digest()));
  writeDiagnosticRunFixture(prepMulti.resultsDir, prepMulti.expectedIdentity, {
    passed: false,
    extraFiles: {
      "case/error-context.md": "Salvaged Tier-1 context under post-browser deadline\n",
      "case/test-failed-1.png": rawBlob,
    },
  });

  const tightLimits = { maxPartBytes: 2500, maxTier1PayloadBytes: 60_000, maxTotalPayloadBytes: 60_000 };
  const multiPack = await runPack({
    env: fxMulti.env,
    cwd: fxMulti.repoDir,
    diagRoot: fxMulti.diagRoot,
    jobStartMs,
    nowMs: jobStartMs + diagnosticOperationalJobBudgetMs - 120_000,
    postPackNowMs: jobStartMs + diagnosticOperationalJobBudgetMs - 92_000,
    resultsDir: prepMulti.resultsDir,
    packDir: prepMulti.packDir,
    expectedIdentityPath: prepMulti.expectedIdentityPath,
    limits: tightLimits,
  });
  assert.equal(multiPack.ok, true);
  assert.equal(multiPack.part01Allowed, true);
  assert.ok(multiPack.manifest.parts.length >= 2);

  const p1 = multiPack.manifest.parts[0];
  const p1Zip = await createSingleFileZip(
    join(prepMulti.packDir, p1.file),
    join(fxMulti.zipsDir, `${p1.name}.zip`),
    p1.file,
    { method: 0 },
  );

  // part_01 finishes leaving 87_000ms (< 90_000ms required by gate_part_02) -> skips part_02 cleanly!
  const gate2Out = join(fxMulti.root, "gate2-out.txt");
  const gate2Res = runStageGate({
    stage: "part_02",
    env: fxMulti.env,
    diagRoot: fxMulti.diagRoot,
    jobStartMs,
    nowMs: jobStartMs + diagnosticOperationalJobBudgetMs - 87_000,
    githubOutputPath: gate2Out,
  });
  assert.equal(gate2Res.ok, false);
  assert.equal(gate2Res.exitCode, 1);
  assert.equal(gate2Res.decision.status, "budget-incomplete");
  assert.equal(parseGithubOutputs(gate2Out).allowed, "false");

  const multiSteps = {
    start_ref: { outcome: "success" },
    prepare: { outcome: "success" },
    browser: { outcome: "failure" },
    pack: { outcome: "success" },
    part_01: { outcome: "success", outputs: { "artifact-id": "71001", "artifact-digest": p1Zip.zipSha256 } },
    gate_part_02: { outcome: "failure" },
    part_02: { outcome: "skipped", outputs: {} },
    gate_part_03: { outcome: "skipped" },
    part_03: { outcome: "skipped", outputs: {} },
  };

  // Finalize still has 84_000ms >= 60_000ms, and upload_index has 80_000ms >= 45_000ms -> indexReady=true!
  const finSalvage = await runFinalize({
    env: fxMulti.env,
    diagRoot: fxMulti.diagRoot,
    jobStartMs,
    nowMs: jobStartMs + diagnosticOperationalJobBudgetMs - 84_000,
    postFinalizeNowMs: jobStartMs + diagnosticOperationalJobBudgetMs - 80_000,
    packDir: prepMulti.packDir,
    expectedIdentityPath: prepMulti.expectedIdentityPath,
    browserOutcome: "failure",
    limits: tightLimits,
    stepsObj: multiSteps,
  });
  assert.equal(finSalvage.exitCode, 1);
  assert.equal(finSalvage.indexReady, true);
  assert.equal(finSalvage.result.manifest.outcomes.upload, "incomplete");

  const idxName = multiPack.outputs.index_name;
  const idxZip = await createSingleFileZip(
    join(prepMulti.packDir, "manifest.json"),
    join(fxMulti.zipsDir, `${idxName}.zip`),
    "manifest.json",
    { method: 0 },
  );
  runEndRef({
    env: fxMulti.env,
    cwd: fxMulti.repoDir,
    diagRoot: fxMulti.diagRoot,
    jobStartMs,
    nowMs: jobStartMs + diagnosticOperationalJobBudgetMs - 70_000,
    uploadIndexOutcome: "success",
    allowLocalRemote: true,
  });

  const salvageSummary = buildDiagnosticSummary({
    env: fxMulti.env,
    diagRoot: fxMulti.diagRoot,
    jobStatus: "failure",
    stepsObj: {
      ...multiSteps,
      finalize: { outcome: "failure" },
      upload_index: { outcome: "success", outputs: { "artifact-id": "71999", "artifact-digest": idxZip.zipSha256 } },
      end_ref: { outcome: "success" },
    },
  });
  assert.equal(salvageSummary.overallHealthy, false);
  assert.equal(salvageSummary.metadataVerification.ok, true);
  assert.equal(salvageSummary.outcomes.payloadUpload, "incomplete");
  assert.equal(salvageSummary.uploadSlots.parts[1].budgetStatus, "budget-incomplete");
  assert.equal(salvageSummary.uploadSlots.index.budgetStatus, "admitted");
  assert.equal(salvageSummary.uploadSlots.index.artifactId, "71999");

  const restored = await restoreRemoteDiagnosticBundle({
    zipsDir: fxMulti.zipsDir,
    apiMetadata: {
      artifacts: [
        {
          id: 71001,
          name: p1.name,
          size_in_bytes: p1Zip.zipSize,
          digest: `sha256:${p1Zip.zipSha256}`,
          expired: false,
          workflow_run: { id: Number(fxMulti.env.GITHUB_RUN_ID), head_sha: fxMulti.headSha },
        },
        {
          id: 71999,
          name: idxName,
          size_in_bytes: idxZip.zipSize,
          digest: `sha256:${idxZip.zipSha256}`,
          expired: false,
          workflow_run: { id: Number(fxMulti.env.GITHUB_RUN_ID), head_sha: fxMulti.headSha },
        },
      ],
    },
    outputDir: fxMulti.restoredDir,
    expectedIdentity: prepMulti.expectedIdentity,
    paths: ["case/error-context.md"],
    limits: tightLimits,
  });
  assert.equal(
    readFileSync(join(fxMulti.restoredDir, "case/error-context.md"), "utf8"),
    "Salvaged Tier-1 context under post-browser deadline\n",
  );
  assert.equal(restored.partial, true);

  // 4) Exhausted budget before upload_index / finalize / end_ref -> fail closed, no silent success
  const fxNoIdx = createTempRemoteRepo(t, { runId: "8932" });
  writeFileSync(join(fxNoIdx.diagRoot, "state", "job-start.json"), JSON.stringify({ jobStartMs }) + "\n");
  runStartRef({
    env: fxNoIdx.env,
    cwd: fxNoIdx.repoDir,
    diagRoot: fxNoIdx.diagRoot,
    jobStartMs,
    caseSelector: sampleCaseExactKey,
    nowMs: jobStartMs + 1_000,
    allowLocalRemote: true,
  });
  const prepNoIdx = runPrepare({
    env: fxNoIdx.env,
    cwd: fxNoIdx.repoDir,
    diagRoot: fxNoIdx.diagRoot,
    jobStartMs,
    caseSelector: sampleCaseExactKey,
    nowMs: jobStartMs + 5_000,
    inventoryOverride: fxNoIdx.inventory,
    allowLocalRemote: true,
  });
  writeDiagnosticRunFixture(prepNoIdx.resultsDir, prepNoIdx.expectedIdentity, { passed: true });
  await runPack({
    env: fxNoIdx.env,
    cwd: fxNoIdx.repoDir,
    diagRoot: fxNoIdx.diagRoot,
    jobStartMs,
    nowMs: jobStartMs + 10_000,
    resultsDir: prepNoIdx.resultsDir,
    packDir: prepNoIdx.packDir,
    expectedIdentityPath: prepNoIdx.expectedIdentityPath,
  });

  // Finalize starts at 62s remaining (>=60s), ends at 40s remaining (<45s required by upload_index)
  const finNoIdx = await runFinalize({
    env: fxNoIdx.env,
    diagRoot: fxNoIdx.diagRoot,
    jobStartMs,
    nowMs: jobStartMs + diagnosticOperationalJobBudgetMs - 62_000,
    postFinalizeNowMs: jobStartMs + diagnosticOperationalJobBudgetMs - 40_000,
    packDir: prepNoIdx.packDir,
    expectedIdentityPath: prepNoIdx.expectedIdentityPath,
    browserOutcome: "success",
    stepsObj: { part_01: { outcome: "skipped", outputs: {} } },
  });
  assert.equal(finNoIdx.exitCode, 1);
  assert.equal(finNoIdx.indexReady, false);
  assert.equal(finNoIdx.budgetStatus, "budget-incomplete");

  // end_ref with only 20s remaining (< 25s) also fails closed as budget-incomplete
  const endNoBudget = runEndRef({
    env: fxNoIdx.env,
    cwd: fxNoIdx.repoDir,
    diagRoot: fxNoIdx.diagRoot,
    jobStartMs,
    nowMs: jobStartMs + diagnosticOperationalJobBudgetMs - 20_000,
    uploadIndexOutcome: "skipped",
    allowLocalRemote: true,
  });
  assert.equal(endNoBudget.ok, false);
  assert.equal(endNoBudget.budgetStatus, "budget-incomplete");

  const cliNoIdx = await runWorkflowActionCli(
    ["summary", "--diag-root", fxNoIdx.diagRoot, "--job-status", "success"],
    {
      ...fxNoIdx.env,
      STEPS_JSON: JSON.stringify({
        start_ref: { outcome: "success" },
        prepare: { outcome: "success" },
        browser: { outcome: "success" },
        pack: { outcome: "success" },
        part_01: { outcome: "skipped" },
        finalize: { outcome: "failure" },
        upload_index: { outcome: "skipped" },
        end_ref: { outcome: "failure" },
      }),
    },
  );
  assert.equal(cliNoIdx.exitCode, 1);
  assert.equal(cliNoIdx.payload.outcomes.finalize, "budget-incomplete");
  assert.equal(cliNoIdx.payload.outcomes.indexUpload, "budget-incomplete");
  assert.equal(cliNoIdx.payload.outcomes.refEnd, "budget-incomplete");

  // 5) Preflight scratch space guard rejects insufficient free disk and null disk sample before calling packer
  const fxDisk = createTempRemoteRepo(t, { runId: "8933" });
  writeFileSync(join(fxDisk.diagRoot, "state", "job-start.json"), JSON.stringify({ jobStartMs }) + "\n");
  const prepDisk = runPrepare({
    env: fxDisk.env,
    cwd: fxDisk.repoDir,
    diagRoot: fxDisk.diagRoot,
    jobStartMs,
    caseSelector: sampleCaseExactKey,
    nowMs: jobStartMs + 5_000,
    inventoryOverride: fxDisk.inventory,
    allowLocalRemote: true,
  });
  writeDiagnosticRunFixture(prepDisk.resultsDir, prepDisk.expectedIdentity, {
    passed: true,
    extraFiles: { "case/data.txt": "x".repeat(4096) },
  });
  const symlinkTarget = join(fxDisk.root, "ext.txt");
  writeFileSync(symlinkTarget, "ignore-me");
  symlinkSync(symlinkTarget, join(prepDisk.resultsDir, "case/link.txt"));
  const srcStats = measureDirectorySourceBytes(prepDisk.resultsDir);
  assert.equal(srcStats.symlinkSkippedCount, 1);
  assert.ok(srcStats.totalBytes >= 4096);

  const previewScratch = evaluatePackScratchSpace({
    resultsDir: prepDisk.resultsDir,
    packTargetPath: prepDisk.packDir,
    diskSampleOverride: { availableBytes: diagnosticMinFreeDiskMarginBytes + 50 * 1024 * 1024 },
  });
  assert.equal(previewScratch.allowed, true);
  assert.match(previewScratch.note, /NOT OS-wide peak disk/);

  const lowDiskPack = await runPack({
    env: fxDisk.env,
    cwd: fxDisk.repoDir,
    diagRoot: fxDisk.diagRoot,
    jobStartMs,
    nowMs: jobStartMs + 10_000,
    resultsDir: prepDisk.resultsDir,
    packDir: prepDisk.packDir,
    expectedIdentityPath: prepDisk.expectedIdentityPath,
    diskSampleOverride: { availableBytes: previewScratch.requiredAvailableBytes - 1 },
  });
  assert.equal(lowDiskPack.ok, false);
  assert.equal(lowDiskPack.budgetStatus, "insufficient-disk");
  assert.equal(lowDiskPack.outputs.index_name, "");

  const nullDiskPack = await runPack({
    env: fxDisk.env,
    cwd: fxDisk.repoDir,
    diagRoot: fxDisk.diagRoot,
    jobStartMs,
    nowMs: jobStartMs + 11_000,
    resultsDir: prepDisk.resultsDir,
    packDir: prepDisk.packDir,
    expectedIdentityPath: prepDisk.expectedIdentityPath,
    diskSampleOverride: null,
  });
  assert.equal(nullDiskPack.ok, false);
  assert.equal(nullDiskPack.budgetStatus, "scratch-check-unavailable");
});

test("summary rejects corrupt, mismatched, contradictory, provisional, and stale-metadata evidence without raw fallback", async t => {
  const jobStartMs = 1_700_000_700_000;

  async function buildHealthyRun(runId) {
    const fx = createTempRemoteRepo(t, { runId });
    writeFileSync(join(fx.diagRoot, "state", "job-start.json"), JSON.stringify({ jobStartMs }) + "\n");
    runStartRef({
      env: fx.env,
      cwd: fx.repoDir,
      diagRoot: fx.diagRoot,
      jobStartMs,
      caseSelector: sampleCaseExactKey,
      nowMs: jobStartMs + 2_000,
      allowLocalRemote: true,
    });
    const prep = runPrepare({
      env: fx.env,
      cwd: fx.repoDir,
      diagRoot: fx.diagRoot,
      jobStartMs,
      caseSelector: sampleCaseExactKey,
      nowMs: jobStartMs + 8_000,
      inventoryOverride: fx.inventory,
      allowLocalRemote: true,
    });
    markPhase({ diagRoot: fx.diagRoot, phase: "browser", edge: "start", nowMs: jobStartMs + 9_000 });
    writeDiagnosticRunFixture(prep.resultsDir, prep.expectedIdentity, { passed: true });
    markPhase({ diagRoot: fx.diagRoot, phase: "browser", edge: "end", exitCode: 0, nowMs: jobStartMs + 12_000 });
    const packRes = await runPack({
      env: fx.env,
      cwd: fx.repoDir,
      diagRoot: fx.diagRoot,
      jobStartMs,
      nowMs: jobStartMs + 13_000,
      resultsDir: prep.resultsDir,
      packDir: prep.packDir,
      expectedIdentityPath: prep.expectedIdentityPath,
    });
    const part = packRes.manifest.parts[0];
    const partZip = await createSingleFileZip(
      join(prep.packDir, part.file),
      join(fx.zipsDir, `${part.name}.zip`),
      part.file,
      { method: 0 },
    );
    const finRes = await runFinalize({
      env: fx.env,
      diagRoot: fx.diagRoot,
      jobStartMs,
      nowMs: jobStartMs + 15_000,
      packDir: prep.packDir,
      expectedIdentityPath: prep.expectedIdentityPath,
      browserOutcome: "success",
      stepsObj: {
        part_01: { outcome: "success", outputs: { "artifact-id": "81001", "artifact-digest": partZip.zipSha256 } },
      },
    });
    assert.equal(finRes.ok, true);
    runEndRef({
      env: fx.env,
      cwd: fx.repoDir,
      diagRoot: fx.diagRoot,
      jobStartMs,
      nowMs: jobStartMs + 18_000,
      uploadIndexOutcome: "success",
      allowLocalRemote: true,
    });
    const stepsObj = {
      start_ref: { outcome: "success" },
      bootstrap_npm: { outcome: "success" },
      npm_ci: { outcome: "success" },
      install_chromium: { outcome: "success" },
      prepare: { outcome: "success" },
      browser: { outcome: "success" },
      pack: { outcome: "success" },
      part_01: { outcome: "success", outputs: { "artifact-id": "81001", "artifact-digest": partZip.zipSha256 } },
      part_02: { outcome: "skipped" },
      part_03: { outcome: "skipped" },
      finalize: { outcome: "success" },
      upload_index: { outcome: "success", outputs: { "artifact-id": "81999", "artifact-digest": "a".repeat(64) } },
      end_ref: { outcome: "success" },
    };
    return { fx, prep, stepsObj };
  }

  // Baseline valid run -> summary CLI exits 0
  const baseRun = await buildHealthyRun("8940");
  const baseCli = await runWorkflowActionCli(
    ["summary", "--diag-root", baseRun.fx.diagRoot, "--job-status", "success"],
    { ...baseRun.fx.env, STEPS_JSON: JSON.stringify(baseRun.stepsObj) },
  );
  assert.equal(baseCli.exitCode, 0);
  assert.equal(baseCli.payload.overallHealthy, true);
  assert.equal(baseCli.payload.metadataVerification.ok, true);

  // 1) Corrupt report JSON after otherwise successful pipeline -> no raw fallback, CLI exits 1
  const corruptRun = await buildHealthyRun("8941");
  writeFileSync(join(corruptRun.prep.resultsDir, diagnosticReportFileName), "{not valid json");
  const corruptCli = await runWorkflowActionCli(
    ["summary", "--diag-root", corruptRun.fx.diagRoot, "--job-status", "success"],
    { ...corruptRun.fx.env, STEPS_JSON: JSON.stringify(corruptRun.stepsObj) },
  );
  assert.equal(corruptCli.exitCode, 1);
  assert.equal(corruptCli.payload.overallHealthy, false);
  assert.equal(corruptCli.payload.metadataVerification.report.status, "unverified");
  assert.equal(corruptCli.payload.outcomes.reportVerdict, "unverified");
  assert.equal(corruptCli.payload.outcomes.testOutcome, "unverified");
  assert.equal(corruptCli.payload.timings.measured.caseDurationMs, null);
  assert.equal(corruptCli.payload.timings.estimatedBySubtraction.testBodyMs, null);

  // 2) Identity-mismatched report (spoofed passing report from another head) -> rejected
  const mismatchRun = await buildHealthyRun("8942");
  const reportObj = JSON.parse(readFileSync(join(mismatchRun.prep.resultsDir, diagnosticReportFileName), "utf8"));
  reportObj.identity.head = "0".repeat(40);
  writeFileSync(join(mismatchRun.prep.resultsDir, diagnosticReportFileName), JSON.stringify(reportObj, null, 2));
  const mismatchCli = await runWorkflowActionCli(
    ["summary", "--diag-root", mismatchRun.fx.diagRoot, "--job-status", "success"],
    { ...mismatchRun.fx.env, STEPS_JSON: JSON.stringify(mismatchRun.stepsObj) },
  );
  assert.equal(mismatchCli.exitCode, 1);
  assert.equal(mismatchCli.payload.metadataVerification.report.status, "unverified");
  assert.equal(mismatchCli.payload.outcomes.reportVerdict, "unverified");
  assert.equal(mismatchCli.payload.timings.measured.playwrightRunMs, null);
  assert.equal(mismatchCli.payload.metadataVerification.report.rawObserved?.trusted, false);

  // 3) Stored verdict contradiction (failed test result claiming diagnostic-passed) -> rejected
  const contraRun = await buildHealthyRun("8943");
  const contraReport = JSON.parse(readFileSync(join(contraRun.prep.resultsDir, diagnosticReportFileName), "utf8"));
  contraReport.results[0].status = "failed";
  contraReport.results[0].errors = ["AssertionError: boom"];
  // Intentionally leave verdict="diagnostic-passed" and outcomes.test="passed"
  writeFileSync(join(contraRun.prep.resultsDir, diagnosticReportFileName), JSON.stringify(contraReport, null, 2));
  const contraCli = await runWorkflowActionCli(
    ["summary", "--diag-root", contraRun.fx.diagRoot, "--job-status", "success"],
    { ...contraRun.fx.env, STEPS_JSON: JSON.stringify(contraRun.stepsObj) },
  );
  assert.equal(contraCli.exitCode, 1);
  assert.equal(contraCli.payload.metadataVerification.report.status, "unverified");
  assert.equal(contraCli.payload.outcomes.reportVerdict, "unverified");
  assert.equal(contraCli.payload.metadataVerification.report.rawObserved?.verdict, "diagnostic-passed");
  assert.equal(contraCli.payload.timings.measured.caseDurationMs, null);

  // 4) Valid provisional report -> honestly reported as verified-provisional / diagnostic-incomplete
  const fxProv = createTempRemoteRepo(t, { runId: "8944" });
  writeFileSync(join(fxProv.diagRoot, "state", "job-start.json"), JSON.stringify({ jobStartMs }) + "\n");
  runStartRef({
    env: fxProv.env,
    cwd: fxProv.repoDir,
    diagRoot: fxProv.diagRoot,
    jobStartMs,
    caseSelector: sampleCaseExactKey,
    nowMs: jobStartMs + 2_000,
    allowLocalRemote: true,
  });
  const prepProv = runPrepare({
    env: fxProv.env,
    cwd: fxProv.repoDir,
    diagRoot: fxProv.diagRoot,
    jobStartMs,
    caseSelector: sampleCaseExactKey,
    nowMs: jobStartMs + 6_000,
    inventoryOverride: fxProv.inventory,
    allowLocalRemote: true,
  });
  const provReport = writeDiagnosticRunFixture(prepProv.resultsDir, prepProv.expectedIdentity, { passed: true });
  provReport.reportPhase = "provisional";
  provReport.verdict = "diagnostic-incomplete";
  provReport.outcomes.exitStatus = null;
  provReport.outcomes.signal = null;
  provReport.outcomes.refCheck = "pending";
  writeFileSync(join(prepProv.resultsDir, diagnosticReportFileName), JSON.stringify(provReport, null, 2));
  runEndRef({
    env: fxProv.env,
    cwd: fxProv.repoDir,
    diagRoot: fxProv.diagRoot,
    jobStartMs,
    nowMs: jobStartMs + 10_000,
    uploadIndexOutcome: "skipped",
    allowLocalRemote: true,
  });
  const provSummary = buildDiagnosticSummary({
    env: fxProv.env,
    diagRoot: fxProv.diagRoot,
    jobStatus: "failure",
    stepsObj: {
      start_ref: { outcome: "success" },
      prepare: { outcome: "success" },
      browser: { outcome: "failure" },
      pack: { outcome: "skipped" },
      upload_index: { outcome: "skipped" },
      end_ref: { outcome: "success" },
    },
  });
  assert.equal(provSummary.metadataVerification.ok, true);
  assert.equal(provSummary.metadataVerification.report.status, "verified-provisional");
  assert.equal(provSummary.outcomes.reportPhase, "provisional");
  assert.equal(provSummary.outcomes.reportVerdict, "diagnostic-incomplete");
  assert.equal(provSummary.overallHealthy, false);

  // 5) Missing expected-identity.json when steps/files exist -> fails closed
  const missingIdRun = await buildHealthyRun("8945");
  rmSync(missingIdRun.prep.expectedIdentityPath);
  const missingIdCli = await runWorkflowActionCli(
    ["summary", "--diag-root", missingIdRun.fx.diagRoot, "--job-status", "success"],
    { ...missingIdRun.fx.env, STEPS_JSON: JSON.stringify(missingIdRun.stepsObj) },
  );
  assert.equal(missingIdCli.exitCode, 1);
  assert.equal(missingIdCli.payload.metadataVerification.expectedIdentity.status, "missing");
  assert.equal(missingIdCli.payload.metadataVerification.report.status, "unverified");
  assert.equal(missingIdCli.payload.overallHealthy, false);

  // 6) Failed step outcome with stale passed state metadata -> detected & step failure preserved
  const staleRun = await buildHealthyRun("8946");
  const staleCli = await runWorkflowActionCli(
    ["summary", "--diag-root", staleRun.fx.diagRoot, "--job-status", "success"],
    {
      ...staleRun.fx.env,
      STEPS_JSON: JSON.stringify({
        ...staleRun.stepsObj,
        browser: { outcome: "failure" },
        pack: { outcome: "failure" },
        part_01: { outcome: "failure" },
        end_ref: { outcome: "failure" },
      }),
    },
  );
  assert.equal(staleCli.exitCode, 1);
  assert.equal(staleCli.payload.outcomes.browserStep, "failure");
  assert.equal(staleCli.payload.outcomes.pack, "failed");
  assert.equal(staleCli.payload.outcomes.payloadUpload, "failed");
  assert.equal(staleCli.payload.outcomes.refEnd, "failed");
  assert.equal(staleCli.payload.metadataVerification.crossCheck.ok, false);
  assert.ok(staleCli.payload.metadataVerification.crossCheck.reasons.some(r => /stale timing\.phases\.browser\.exitCode=0/.test(r)));
  assert.ok(staleCli.payload.metadataVerification.crossCheck.reasons.some(r => /stale packComplete=true/.test(r)));
  assert.ok(staleCli.payload.metadataVerification.crossCheck.reasons.some(r => /stale manifest part uploaded=true/.test(r)));
  assert.ok(staleCli.payload.metadataVerification.crossCheck.reasons.some(r => /stale timing\.endRef\.status=passed/.test(r)));

  // 7) Corrupt timing.json & corrupt manifest.json errors surfaced cleanly without crashing summary
  const corruptStateRun = await buildHealthyRun("8947");
  writeFileSync(join(corruptStateRun.fx.diagRoot, "state", "timing.json"), "{broken");
  writeFileSync(join(corruptStateRun.prep.packDir, "manifest.json"), "{broken");
  const corruptStateCli = await runWorkflowActionCli(
    ["summary", "--diag-root", corruptStateRun.fx.diagRoot, "--job-status", "success"],
    { ...corruptStateRun.fx.env, STEPS_JSON: JSON.stringify(corruptStateRun.stepsObj) },
  );
  assert.equal(corruptStateCli.exitCode, 1);
  assert.equal(corruptStateCli.payload.metadataVerification.stateFiles.timing, "corrupt");
  assert.equal(corruptStateCli.payload.metadataVerification.manifest.status, "unverified");
  assert.equal(corruptStateCli.payload.timings.measured.npmCiMs, null);
  assert.equal(corruptStateCli.payload.bytes.observedBytes, null);
  assert.ok(corruptStateCli.payload.errors.some(e => /Corrupt timing\.json/.test(e)));
  assert.ok(corruptStateCli.payload.errors.some(e => /Corrupt manifest\.json/.test(e)));
});
