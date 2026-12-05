// Real Playwright CLI inventory, wrapper-config re-listing, reporter protocol, and runner CLI verification.
// Runs without Chromium browser launch or Next.js webServer startup.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assertPartition, filtersForGroup, groups } from "./ci-e2e.mjs";
import {
  buildPartHeaderIdentity,
  computeSelectionDigest,
  diagnosticIdentitySchema,
  diagnosticMode,
  maxPartHeaderIdentityBytes,
  validateDiagnosticIdentity,
} from "./ci-diagnostic/identity.mjs";
import {
  evaluateDiagnosticReport,
  loadDiagnosticReport,
  verifyDiagnosticRunArtifacts,
} from "./ci-diagnostic/reporter.mjs";
import { createWrapperConfig, parseRunnerArgs, runDiagnostic } from "./ci-diagnostic/runner.mjs";
import {
  buildPlaywrightFilterArgs,
  listInventory,
  resolveSelection,
  summarizeInventoryByGroup,
  verifyExactExecutionPlan,
} from "./ci-diagnostic/selector.mjs";

const playwrightCli = fileURLToPath(new URL("../node_modules/@playwright/test/cli.js", import.meta.url));
const playwrightLib = pathToFileURL(fileURLToPath(new URL("../node_modules/@playwright/test/index.mjs", import.meta.url))).href;
const reporterPath = fileURLToPath(new URL("./ci-diagnostic/reporter.mjs", import.meta.url));
const runnerScript = fileURLToPath(new URL("./ci-diagnostic/runner.mjs", import.meta.url));

function makeProbeIdentity(selectedIds, overrides = {}) {
  const gitHead = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const gitBase = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const sorted = [...selectedIds].sort();
  return {
    schema: diagnosticIdentitySchema,
    mode: diagnosticMode,
    acceptanceEligible: false,
    repository: "5gmt/mind-forever-voyaging",
    head: gitHead,
    base: gitBase,
    actualCheckout: gitHead,
    baseIncluded: true,
    worktreeDirty: false,
    dirtyOptIn: false,
    executionType: "local",
    runId: "local-probe-1",
    runAttempt: "1",
    workflowRef: null,
    workflowPath: null,
    selectorMode: sorted.length === 1 ? "case" : "group",
    selectedIds: sorted,
    selectionCount: sorted.length,
    selectionDigest: computeSelectionDigest(sorted),
    traceTier: "tier1",
    packPolicy: "tier1-only",
    ...overrides,
  };
}

const dir = await mkdtemp(join(tmpdir(), "amfv-diag-check-"));
try {
  // 1) Live repository Playwright inventory & wrapper config re-listing (no hardcoded count).
  const inventory = listInventory();
  const summary = summarizeInventoryByGroup(inventory);
  assert.ok(summary.total > 0, "Expected non-empty Playwright inventory");
  for (const group of groups) {
    assert.ok(summary.groups[group] > 0, `Expected non-empty inventory for group ${group}`);
  }
  const files = inventory.tests.map(test => test.file);
  const groupPartitions = groups.map(group =>
    listInventory({ filters: filtersForGroup(files, group, inventory.rootDir) }).tests,
  );
  assertPartition(inventory.tests, groupPartitions);

  const startupCase = inventory.tests.find(item => item.file === "player-startup.spec.ts");
  const churchCase = inventory.tests.find(item => item.group === "church");
  assert.ok(startupCase, "Expected player-startup.spec.ts case in live inventory");
  assert.ok(churchCase, "Expected church group case in live inventory");

  const wrapperProbeTemp = join(dir, "live-wrapper");
  await mkdir(wrapperProbeTemp);
  const liveWrapperConfig = createWrapperConfig({
    baseConfigPath: "playwright.config.ts",
    rootDir: inventory.rootDir,
    outputDir: join(dir, "live-wrapper-out"),
    reporterPath,
    traceConfig: "off",
    tempDir: wrapperProbeTemp,
  });

  for (const [label, selOpts] of [
    ["single exactKey", { cases: [startupCase.exactKey] }],
    ["single id", { cases: [churchCase.id] }],
    ["group church", { groups: ["church"] }],
    ["mixed group+case", { groups: ["transit-desktop"], cases: [startupCase.id] }],
    ["all groups", { groups: [...groups] }],
  ]) {
    const selection = resolveSelection(inventory, selOpts);
    const filterArgs = buildPlaywrightFilterArgs(selection.selectedTests, inventory.rootDir, inventory.tests);
    const filteredBase = listInventory({ filters: filterArgs });
    verifyExactExecutionPlan(selection.selectedTests, filteredBase);
    const filteredWrapper = listInventory({ configPath: liveWrapperConfig, filters: filterArgs });
    verifyExactExecutionPlan(selection.selectedTests, filteredWrapper);
    console.log(`Diagnostic live selector (${label}): ${filteredWrapper.tests.length}/${summary.total} matched on base & wrapper`);
  }

  // 2) Same-line generated tests: isolate a single case and verify runtime reporter ID == --list ID.
  const sameLineDir = join(dir, "same-line");
  await mkdir(sameLineDir);
  const sameLineCfg = join(dir, "playwright.sameline.config.mjs");
  await writeFile(
    sameLineCfg,
    `export default ${JSON.stringify({
      testDir: sameLineDir,
      projects: [{ name: "chromium" }],
    })};`,
  );
  await writeFile(
    join(sameLineDir, "generated.spec.mjs"),
    `import { test } from ${JSON.stringify(playwrightLib)};\nfor (const item of ["alpha", "beta", "gamma"]) test(\`same-line \${item}\`, async () => {});\n`,
  );
  const sameLineInv = listInventory({ configPath: sameLineCfg });
  assert.equal(sameLineInv.tests.length, 3);
  assert.equal(new Set(sameLineInv.tests.map(item => item.line)).size, 1);
  const betaCase = sameLineInv.tests.find(item => item.title === "same-line beta");
  assert.ok(betaCase);
  const betaSel = resolveSelection(sameLineInv, { cases: [betaCase.exactKey] });
  const betaFilters = buildPlaywrightFilterArgs(betaSel.selectedTests, sameLineInv.rootDir, sameLineInv.tests);
  verifyExactExecutionPlan(betaSel.selectedTests, listInventory({ configPath: sameLineCfg, filters: betaFilters }));

  const betaOut = join(dir, "same-line-out");
  const betaWrapDir = join(dir, "same-line-wrap");
  await mkdir(betaWrapDir);
  const betaWrap = createWrapperConfig({
    baseConfigPath: sameLineCfg,
    rootDir: sameLineInv.rootDir,
    outputDir: betaOut,
    reporterPath,
    traceConfig: "off",
    tempDir: betaWrapDir,
  });
  const betaIdentity = makeProbeIdentity(betaSel.selectedIds);
  const betaReportPath = join(betaOut, "ci-diagnostic-report.json");
  const betaRun = spawnSync(
    process.execPath,
    [playwrightCli, "test", "--config", betaWrap, ...betaFilters],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        CI_DIAGNOSTIC_REPORT: betaReportPath,
        CI_DIAGNOSTIC_IDENTITY_JSON: JSON.stringify(betaIdentity),
      },
    },
  );
  assert.equal(betaRun.status, 0, `${betaRun.stdout}\n${betaRun.stderr}`);
  const betaReport = loadDiagnosticReport(betaOut, { expectedIdentity: betaIdentity });
  assert.equal(betaReport.reportPhase, "provisional");
  assert.deepEqual(betaReport.expected.map(item => item.id), [betaCase.id]);
  assert.deepEqual(betaReport.results.map(item => item.id), [betaCase.id]);
  assert.equal(betaReport.results[0].title, betaCase.title);
  const betaEval = evaluateDiagnosticReport(betaReport);
  assert.equal(betaEval.testOutcome, "passed");
  assert.equal(betaEval.verdict, "diagnostic-incomplete");
  assert.equal(betaEval.finalized, false);
  console.log("Diagnostic selector + reporter: same-line generated test ID parity verified");

  // 3) Multi-project + nested describe + tags isolation and runtime reporter parity.
  const multiDir = join(dir, "multi");
  await mkdir(multiDir);
  const multiCfg = join(dir, "playwright.multi.config.mjs");
  await writeFile(
    multiCfg,
    `export default ${JSON.stringify({
      testDir: multiDir,
      projects: [{ name: "desktop" }, { name: "mobile" }],
    })};`,
  );
  await writeFile(
    join(multiDir, "tagged.spec.mjs"),
    `import { test } from ${JSON.stringify(playwrightLib)};
test.describe("suite", { tag: "@outer" }, () => {
  test("alpha", { tag: "@inner" }, async () => {});
  test("alpha extra", async () => {});
});
`,
  );
  const multiInv = listInventory({ configPath: multiCfg });
  assert.equal(multiInv.tests.length, 4);
  const alphaDesktop = multiInv.tests.find(item => item.title === "suite > alpha" && item.project === "desktop");
  assert.ok(alphaDesktop);
  const alphaSel = resolveSelection(multiInv, { cases: [alphaDesktop.id] });
  const alphaFilters = buildPlaywrightFilterArgs(alphaSel.selectedTests, multiInv.rootDir, multiInv.tests);
  verifyExactExecutionPlan(alphaSel.selectedTests, listInventory({ configPath: multiCfg, filters: alphaFilters }));

  const alphaOut = join(dir, "multi-out");
  const alphaWrapDir = join(dir, "multi-wrap");
  await mkdir(alphaWrapDir);
  const alphaWrap = createWrapperConfig({
    baseConfigPath: multiCfg,
    rootDir: multiInv.rootDir,
    outputDir: alphaOut,
    reporterPath,
    traceConfig: "off",
    tempDir: alphaWrapDir,
  });
  const alphaIdentity = makeProbeIdentity(alphaSel.selectedIds);
  const alphaRun = spawnSync(
    process.execPath,
    [playwrightCli, "test", "--config", alphaWrap, ...alphaFilters],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        CI_DIAGNOSTIC_REPORT: join(alphaOut, "ci-diagnostic-report.json"),
        CI_DIAGNOSTIC_IDENTITY_JSON: JSON.stringify(alphaIdentity),
      },
    },
  );
  assert.equal(alphaRun.status, 0, `${alphaRun.stdout}\n${alphaRun.stderr}`);
  const alphaReport = loadDiagnosticReport(alphaOut, { expectedIdentity: alphaIdentity });
  assert.equal(alphaReport.reportPhase, "provisional");
  assert.deepEqual(alphaReport.results.map(item => item.id), [alphaDesktop.id]);
  assert.equal(alphaReport.results[0].title, "suite > alpha");
  assert.equal(alphaReport.results[0].project, "desktop");
  const alphaEval = evaluateDiagnosticReport(alphaReport);
  assert.equal(alphaEval.testOutcome, "passed");
  assert.equal(alphaEval.verdict, "diagnostic-incomplete");
  assert.equal(alphaEval.finalized, false);
  console.log("Diagnostic selector + reporter: multi-project nested tagged isolation verified");

  // 4) exactKey collision, grep-target collision leak catch, cross-file isolation, Playwright duplicate error, and 120/150 selection.
  const dupDir = join(dir, "dup");
  await mkdir(dupDir);
  const dupCfg = join(dir, "playwright.dup.config.mjs");
  await writeFile(
    dupCfg,
    `export default ${JSON.stringify({
      testDir: dupDir,
      projects: [{ name: "desktop" }],
    })};`,
  );
  await writeFile(
    join(dupDir, "dup-a.spec.mjs"),
    `import { test } from ${JSON.stringify(playwrightLib)};
test.describe("a > b", () => {
  test("c", async () => {});
});
test.describe("a", () => {
  test("b > c", async () => {});
});
test.describe("x y", () => {
  test("z", async () => {});
});
test.describe("x", () => {
  test("y z", async () => {});
});
test("unique case", async () => {});
`,
  );
  await writeFile(
    join(dupDir, "dup-b.spec.mjs"),
    `import { test } from ${JSON.stringify(playwrightLib)};
test("unique case", async () => {});
`,
  );
  await writeFile(
    join(dupDir, "long.spec.mjs"),
    `import { test } from ${JSON.stringify(playwrightLib)};
for (let i = 0; i < 150; i++) test(\`long-case-\${String(i).padStart(3, "0")}\`, async () => {});
`,
  );
  const dupInv = listInventory({ configPath: dupCfg });
  assert.throws(() => resolveSelection(dupInv, { cases: ["dup-a.spec.mjs::a > b > c::desktop"] }), /Ambiguous exact case key/);
  const exactKeyCollisionById = dupInv.tests.find(item => item.file === "dup-a.spec.mjs" && item.title === "a > b > c");
  const exactKeyCollisionSel = resolveSelection(dupInv, { cases: [exactKeyCollisionById.id] });
  const exactKeyCollisionFilters = buildPlaywrightFilterArgs(exactKeyCollisionSel.selectedTests, dupInv.rootDir, dupInv.tests);
  verifyExactExecutionPlan(exactKeyCollisionSel.selectedTests, listInventory({ configPath: dupCfg, filters: exactKeyCollisionFilters }));

  const grepCollisionById = dupInv.tests.find(item => item.file === "dup-a.spec.mjs" && item.title === "x y > z");
  const grepCollisionSel = resolveSelection(dupInv, { cases: [grepCollisionById.id] });
  const grepCollisionFilters = buildPlaywrightFilterArgs(grepCollisionSel.selectedTests, dupInv.rootDir, dupInv.tests);
  assert.throws(
    () => verifyExactExecutionPlan(grepCollisionSel.selectedTests, listInventory({ configPath: dupCfg, filters: grepCollisionFilters })),
    /leaked=/,
  );

  const uniqueASel = resolveSelection(dupInv, { cases: ["dup-a.spec.mjs::unique case::desktop"] });
  const uniqueAFilters = buildPlaywrightFilterArgs(uniqueASel.selectedTests, dupInv.rootDir, dupInv.tests);
  verifyExactExecutionPlan(uniqueASel.selectedTests, listInventory({ configPath: dupCfg, filters: uniqueAFilters }));

  const dupErrDir = join(dir, "dup-err");
  await mkdir(dupErrDir);
  const dupErrCfg = join(dir, "playwright.duperr.config.mjs");
  await writeFile(dupErrCfg, `export default ${JSON.stringify({ testDir: dupErrDir, projects: [{ name: "desktop" }] })};`);
  await writeFile(
    join(dupErrDir, "dup.spec.mjs"),
    `import { test } from ${JSON.stringify(playwrightLib)};\ntest("repeated case", async () => {});\ntest("repeated case", async () => {});\n`,
  );
  assert.throws(() => listInventory({ configPath: dupErrCfg }));

  const longTests = dupInv.tests.filter(item => item.file === "long.spec.mjs").slice(0, 120);
  const longSel = resolveSelection(dupInv, { cases: longTests.map(item => item.id) });
  const longFilters = buildPlaywrightFilterArgs(longSel.selectedTests, dupInv.rootDir, dupInv.tests);
  verifyExactExecutionPlan(longSel.selectedTests, listInventory({ configPath: dupCfg, filters: longFilters }));
  const longHeader = buildPartHeaderIdentity(makeProbeIdentity(longSel.selectedIds, { selectorMode: "case" }));
  assert.ok(Buffer.byteLength(JSON.stringify(longHeader), "utf8") <= maxPartHeaderIdentityBytes);
  console.log("Diagnostic selector: ambiguity rejection, leak prevention, and 120/150 selection verified");

  // 5) Real Playwright reporter protocol across 7 outcomes (provisional observation, including retry-pass rejection).
  const repDir = join(dir, "outcomes");
  await mkdir(repDir);
  const repCfg = join(dir, "playwright.outcomes.config.mjs");
  const scenarios = {
    passed: { code: "await new Promise(r => setTimeout(r, 15));", testOutcome: "passed", verdict: "diagnostic-incomplete", exit: 0 },
    failed: { code: "throw new Error('intentional diag failure');", testOutcome: "failed", verdict: "diagnostic-failed", exit: 1 },
    skipped: { code: "test.skip();", testOutcome: "failed", verdict: "diagnostic-failed", exit: 1 },
    expectedFailure: { code: "test.fail(); throw new Error('xfail cannot pass');", testOutcome: "failed", verdict: "diagnostic-failed", exit: 1 },
    testTimeout: { code: "test.setTimeout(150); await new Promise(r => setTimeout(r, 5000));", testOutcome: "timedout", verdict: "diagnostic-timedout", exit: 1 },
    globalTimeout: { code: "await new Promise(r => setTimeout(r, 5000));", testOutcome: "timedout", verdict: "diagnostic-timedout", exit: 1 },
    retry: {
      code: "if (testInfo.retry === 0) throw new Error('fail first attempt');",
      testOutcome: "failed",
      verdict: "diagnostic-failed",
      exit: 1,
      retries: 1,
    },
  };

  for (const [name, spec] of Object.entries(scenarios)) {
    const outDir = join(dir, `outcome-${name}`);
    await writeFile(
      repCfg,
      `export default ${JSON.stringify({
        testDir: repDir,
        workers: 1,
        retries: spec.retries ?? 0,
        reporter: [[reporterPath]],
        outputDir: outDir,
      })};`,
    );
    await writeFile(
      join(repDir, "probe.spec.mjs"),
      `import { test } from ${JSON.stringify(playwrightLib)};\ntest('probe case', async ({}, testInfo) => { ${spec.code} });\n`,
    );
    const repInv = listInventory({ configPath: repCfg });
    const repIdentity = makeProbeIdentity(repInv.tests.map(item => item.id));
    const reportPath = join(outDir, "ci-diagnostic-report.json");
    const summaryPath = join(dir, `summary-${name}.md`);
    const args = [playwrightCli, "test", "--config", repCfg];
    if (name === "globalTimeout") args.push("--global-timeout=800");
    const run = spawnSync(process.execPath, args, {
      encoding: "utf8",
      timeout: 30000,
      env: {
        ...process.env,
        CI_DIAGNOSTIC_REPORT: reportPath,
        CI_DIAGNOSTIC_IDENTITY_JSON: JSON.stringify(repIdentity),
        GITHUB_STEP_SUMMARY: summaryPath,
      },
    });
    assert.equal(run.status, spec.exit, `${name}: ${run.stdout}\n${run.stderr}`);
    const report = loadDiagnosticReport(outDir, { expectedIdentity: repIdentity });
    assert.equal(report.reportPhase, "provisional");
    assert.equal(report.acceptanceEligible, false);
    assert.equal(report.mode, "diagnostic-only");
    const evaluated = evaluateDiagnosticReport(report, { expectedIdentity: repIdentity });
    assert.equal(evaluated.testOutcome, spec.testOutcome, `${name} testOutcome`);
    assert.equal(evaluated.verdict, spec.verdict, `${name} verdict`);
    assert.equal(evaluated.finalized, false);
    assert.equal(evaluated.acceptanceEligible, false);
    if (name === "passed") {
      assert.equal(typeof report.results[0].beforeHooksMs, "number");
      assert.equal(typeof report.results[0].testBodyMs, "number");
      assert.equal(typeof report.results[0].afterHooksMs, "number");
    }
    console.log(`Diagnostic reporter (provisional): ${name} -> test=${evaluated.testOutcome} verdict=${evaluated.verdict} verified`);
  }

  // 6) Real runner.mjs CLI (--list-inventory, --dry-run, local finalized pass/fail, remote finalized & moved-ref checks, and rejections).
  const listRun = spawnSync(process.execPath, [runnerScript, "--list-inventory"], { encoding: "utf8" });
  assert.equal(listRun.status, 0, listRun.stderr);
  const listed = JSON.parse(listRun.stdout);
  assert.equal(listed.diagnosticOnly, true);
  assert.equal(listed.acceptanceEligible, false);
  assert.equal(listed.summary.total, summary.total);

  for (const args of [
    ["--case", startupCase.exactKey, "--trace-tier", "tier2-lite", "--allow-dirty", "--dry-run"],
    ["--group", "remaining", "--trace-tier", "tier1", "--allow-dirty", "--dry-run"],
    ["--group", "church", "--case", startupCase.id, "--allow-dirty", "--dry-run"],
  ]) {
    const dry = spawnSync(process.execPath, [runnerScript, ...args], { encoding: "utf8" });
    assert.equal(dry.status, 0, `${args.join(" ")}: ${dry.stderr}`);
    const parsed = JSON.parse(dry.stdout);
    assert.equal(parsed.diagnosticOnly, true);
    assert.equal(parsed.acceptanceEligible, false);
    validateDiagnosticIdentity(parsed.identity);
  }

  // Real local runner finalized pass & fail executions.
  const cliSpecDir = join(dir, "cli-exec");
  await mkdir(cliSpecDir);
  const cliCfg = join(dir, "playwright.cli.config.mjs");
  await writeFile(
    cliCfg,
    `export default ${JSON.stringify({
      testDir: cliSpecDir,
      projects: [{ name: "chromium" }],
    })};`,
  );
  await writeFile(
    join(cliSpecDir, "exec.spec.mjs"),
    `import { test } from ${JSON.stringify(playwrightLib)};
test("passes", async () => {});
test("fails", async () => { throw new Error("cli probe failure"); });
`,
  );

  const cliPassOut = join(dir, "cli-pass-out");
  const cliPass = spawnSync(
    process.execPath,
    [runnerScript, "--config", cliCfg, "--case", "exec.spec.mjs::passes::chromium", "--allow-dirty", "--output", cliPassOut],
    { encoding: "utf8" },
  );
  assert.equal(cliPass.status, 0, `${cliPass.stdout}\n${cliPass.stderr}`);
  const passArtifacts = verifyDiagnosticRunArtifacts(cliPassOut, loadDiagnosticReport(cliPassOut).identity, {
    requiredExecutionType: "local",
  });
  assert.equal(passArtifacts.report.reportPhase, "finalized");
  assert.equal(passArtifacts.report.outcomes.exitStatus, 0);
  assert.equal(passArtifacts.report.outcomes.signal, null);
  assert.equal(passArtifacts.report.outcomes.refCheck, "not-applicable");
  assert.equal(passArtifacts.report.outcomes.refCheckError, null);
  assert.equal(passArtifacts.report.outcomes.test, "passed");
  assert.equal(passArtifacts.report.outcomes.pack, "not-run");
  assert.equal(passArtifacts.report.outcomes.upload, "not-run");
  assert.equal(passArtifacts.evaluation.verdict, "diagnostic-passed");

  const cliFailOut = join(dir, "cli-fail-out");
  const cliFail = spawnSync(
    process.execPath,
    [runnerScript, "--config", cliCfg, "--case", "exec.spec.mjs::fails::chromium", "--allow-dirty", "--output", cliFailOut],
    { encoding: "utf8" },
  );
  assert.equal(cliFail.status, 1, `${cliFail.stdout}\n${cliFail.stderr}`);
  const failArtifacts = verifyDiagnosticRunArtifacts(cliFailOut, loadDiagnosticReport(cliFailOut).identity, {
    requiredExecutionType: "local",
  });
  assert.equal(failArtifacts.report.reportPhase, "finalized");
  assert.equal(failArtifacts.report.outcomes.exitStatus, 1);
  assert.equal(failArtifacts.report.outcomes.signal, null);
  assert.equal(failArtifacts.report.outcomes.refCheck, "not-applicable");
  assert.equal(failArtifacts.report.outcomes.test, "failed");
  assert.equal(failArtifacts.evaluation.verdict, "diagnostic-failed");

  // Real remote finalized GREEN & mid-run moved-ref runner checks using temp git repo (no network / no Actions).
  const remoteRepo = join(dir, "remote-repo");
  const remoteBare = join(dir, "remote-origin.git");
  await mkdir(join(remoteRepo, "tests/e2e"), { recursive: true });
  const rGit = (...args) =>
    execFileSync("git", args, { cwd: remoteRepo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  rGit("init", "--quiet", "--initial-branch=codex/modern-amfv");
  rGit("config", "user.name", "CI test");
  rGit("config", "user.email", "ci@example.invalid");
  await writeFile(join(remoteRepo, "README.md"), "base\n");
  rGit("add", ".");
  rGit("commit", "--quiet", "-m", "base");
  const remoteBase = rGit("rev-parse", "HEAD");

  rGit("switch", "--quiet", "-c", "ci-diagnostic-test");
  await writeFile(
    join(remoteRepo, "playwright.config.ts"),
    `export default { testDir: "./tests/e2e", projects: [{ name: "chromium" }] };\n`,
  );
  await writeFile(
    join(remoteRepo, "tests/e2e/sample.spec.mjs"),
    `import { execFileSync } from "node:child_process";
import { test } from ${JSON.stringify(playwrightLib)};
test("remote passes", async () => {});
test("remote moves head", async () => {
  execFileSync("git", ["--git-dir", ${JSON.stringify(remoteBare)}, "update-ref", "refs/heads/ci-diagnostic-test", ${JSON.stringify(remoteBase)}]);
});
`,
  );
  rGit("add", ".");
  rGit("commit", "--quiet", "-m", "head");
  const remoteHead = rGit("rev-parse", "HEAD");
  rGit("clone", "--quiet", "--bare", ".", remoteBare);
  rGit("remote", "add", "origin", remoteBare);

  const remoteEnv = {
    ...process.env,
    GITHUB_ACTIONS: "true",
    GITHUB_EVENT_NAME: "workflow_dispatch",
    GITHUB_REPOSITORY: "5gmt/mind-forever-voyaging",
    GITHUB_SHA: remoteHead,
    REVIEWED_HEAD: remoteHead,
    REVIEWED_BASE: remoteBase,
    GITHUB_REF: "refs/heads/ci-diagnostic-test",
    GITHUB_WORKFLOW_REF: "5gmt/mind-forever-voyaging/.github/workflows/ci-diagnostic.yml@refs/heads/ci-diagnostic-test",
    DIAGNOSTIC_WORKFLOW_PATH: ".github/workflows/ci-diagnostic.yml",
    GITHUB_RUN_ID: "777",
    GITHUB_RUN_ATTEMPT: "1",
  };
  const remotePassOut = join(dir, "remote-pass-out");
  const remotePassOpts = parseRunnerArgs(
    ["--case", "sample.spec.mjs::remote passes::chromium", "--output", remotePassOut],
    remoteEnv,
  );
  const remotePassSummary = await runDiagnostic(remotePassOpts, {
    env: remoteEnv,
    cwd: remoteRepo,
    allowLocalRemote: true,
  });
  assert.equal(remotePassSummary.ok, true);
  assert.equal(remotePassSummary.exitStatus, 0);
  assert.equal(remotePassSummary.outcomes.refCheck, "passed");
  assert.equal(remotePassSummary.outcomes.test, "passed");
  assert.equal(remotePassSummary.evaluation.verdict, "diagnostic-passed");
  const verifiedRemotePass = verifyDiagnosticRunArtifacts(remotePassOut, remotePassSummary.identity, {
    requiredExecutionType: "remote",
  });
  assert.equal(verifiedRemotePass.report.reportPhase, "finalized");
  assert.equal(verifiedRemotePass.report.outcomes.refCheck, "passed");
  assert.equal(verifiedRemotePass.evaluation.verdict, "diagnostic-passed");

  const remoteMovedOut = join(dir, "remote-moved-out");
  const remoteMovedOpts = parseRunnerArgs(
    ["--case", "sample.spec.mjs::remote moves head::chromium", "--output", remoteMovedOut],
    remoteEnv,
  );
  const remoteMovedSummary = await runDiagnostic(remoteMovedOpts, {
    env: remoteEnv,
    cwd: remoteRepo,
    allowLocalRemote: true,
  });
  assert.equal(remoteMovedSummary.ok, false);
  assert.equal(remoteMovedSummary.exitStatus, 1);
  assert.equal(remoteMovedSummary.outcomes.exitStatus, 0);
  assert.equal(remoteMovedSummary.outcomes.test, "passed");
  assert.equal(remoteMovedSummary.outcomes.refCheck, "failed");
  assert.match(remoteMovedSummary.outcomes.refCheckError, /head changed/);
  assert.equal(remoteMovedSummary.evaluation.verdict, "diagnostic-failed");
  const verifiedRemoteMoved = verifyDiagnosticRunArtifacts(remoteMovedOut, remoteMovedSummary.identity, {
    requiredExecutionType: "remote",
  });
  assert.equal(verifiedRemoteMoved.report.reportPhase, "finalized");
  assert.equal(verifiedRemoteMoved.report.outcomes.refCheck, "failed");
  assert.equal(verifiedRemoteMoved.report.outcomes.test, "passed");
  assert.equal(verifiedRemoteMoved.evaluation.verdict, "diagnostic-failed");

  // Refusal of reusing existing output directory.
  const reuseOut = spawnSync(
    process.execPath,
    [runnerScript, "--config", cliCfg, "--case", "exec.spec.mjs::passes::chromium", "--allow-dirty", "--output", cliPassOut],
    { encoding: "utf8" },
  );
  assert.notEqual(reuseOut.status, 0);

  for (const badArgs of [
    ["--dry-run"],
    ["--group", "unknown-group", "--dry-run"],
    ["--case", "nonexistent.spec.ts::missing::chromium", "--dry-run"],
    ["--group", "church", "--trace-tier", "tier3-full", "--dry-run"],
    ["--group", "church", "--pack-policy", "tier1-only", "--dry-run"],
    ["--group", "church", "--execution-type", "remote", "--dry-run"],
    ["--group", "church", "--head", "0".repeat(39) + "1", "--dry-run"],
  ]) {
    const res = spawnSync(process.execPath, [runnerScript, ...badArgs], { encoding: "utf8" });
    assert.notEqual(res.status, 0, `Expected CLI rejection for ${badArgs.join(" ")}`);
  }
  console.log("Diagnostic runner CLI: inventory, dry-runs, local & remote finalized executions, and rejections verified");
} finally {
  await rm(dir, { recursive: true, force: true });
}
