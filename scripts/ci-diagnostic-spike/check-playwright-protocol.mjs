// Real Playwright CLI protocol & inventory check for the Issue #145 diagnostic spike.
// Modeled on scripts/check-ci-reporter.mjs (requires npm ci, runs without Chromium).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { groups } from "../ci-e2e.mjs";
import {
  buildPlaywrightFilterArgs,
  listInventory,
  resolveSelection,
  summarizeInventoryByGroup,
  verifyExactExecutionPlan,
} from "./selector.mjs";
import { evaluateDiagnosticReport } from "./reporter.mjs";

const dir = await mkdtemp(join(tmpdir(), "amfv-diag-protocol-"));
try {
  // 1) Real repository inventory disambiguation (loop-generated classic vs guided).
  const inventory = listInventory();
  const summary = summarizeInventoryByGroup(inventory);
  assert.ok(summary.total > 0);
  for (const g of groups) assert.ok(summary.groups[g] > 0, `Empty group ${g}`);

  const guided = inventory.tests.find(item =>
    item.file === "transit-fieldwork.spec.ts" && item.title === "guided records a complete Brownline ride (desktop)");
  assert.ok(guided, "Expected guided transit case in live inventory");
  const sel = resolveSelection(inventory, { cases: [guided.exactKey] });
  const filterArgs = buildPlaywrightFilterArgs(sel.selectedTests, inventory.rootDir);
  const filtered = listInventory({ filters: filterArgs });
  assert.equal(filtered.tests.length, 1);
  assert.equal(filtered.tests[0].id, guided.id);
  verifyExactExecutionPlan(sel.selectedTests, filtered);
  console.log(`Diagnostic selector: live repo 1-of-${summary.total} disambiguation verified`);

  // 2) Nested describe + suite/test tags + multi-project Playwright list verification.
  const lib = pathToFileURL(resolve("node_modules/@playwright/test/index.mjs")).href;
  const tagDir = join(dir, "tagged");
  const tagCfg = join(dir, "playwright.tags.config.mjs");
  await writeFile(tagCfg, `export default ${JSON.stringify({
    testDir: tagDir,
    projects: [{ name: "desktop" }, { name: "mobile" }],
  })};`);
  const { mkdir } = await import("node:fs/promises");
  await mkdir(tagDir);
  await writeFile(join(tagDir, "tagged.spec.mjs"), `import { test } from ${JSON.stringify(lib)};
test.describe("suite", { tag: "@outer" }, () => {
  test("alpha", { tag: "@inner" }, async () => {});
  test("alpha extra", async () => {});
});
`);
  const tagInv = listInventory({ configPath: tagCfg });
  assert.equal(tagInv.tests.length, 4);
  const alphaDesktop = tagInv.tests.find(item => item.title === "suite > alpha" && item.project === "desktop");
  const alphaSel = resolveSelection(tagInv, { cases: [alphaDesktop.id] });
  const alphaFiltered = listInventory({
    configPath: tagCfg,
    filters: buildPlaywrightFilterArgs(alphaSel.selectedTests, tagInv.rootDir),
  });
  assert.deepEqual(alphaFiltered.tests.map(x => x.id), [alphaDesktop.id]);
  verifyExactExecutionPlan(alphaSel.selectedTests, alphaFiltered);
  console.log("Diagnostic selector: nested tagged multi-project isolation verified");

  // 3) Real Playwright diagnostic reporter protocol across 6 execution outcomes.
  const repDir = join(dir, "reporter");
  await mkdir(repDir);
  const reporterFile = resolve("scripts/ci-diagnostic-spike/reporter.mjs");
  const repCfg = join(dir, "playwright.reporter.config.mjs");
  await writeFile(repCfg, `export default ${JSON.stringify({
    testDir: repDir,
    workers: 1,
    retries: 0,
    reporter: [[reporterFile]],
    outputDir: join(dir, "results"),
  })};`);

  const scenarios = {
    passed: "await new Promise(r => setTimeout(r, 20));",
    failed: "throw new Error('intentional diag failure');",
    skipped: "test.skip();",
    expectedFailure: "test.fail(); throw new Error('expected failure cannot pass');",
    testTimeout: "test.setTimeout(150); await new Promise(r => setTimeout(r, 5000));",
    globalTimeout: "await new Promise(r => setTimeout(r, 5000));",
  };

  for (const [name, body] of Object.entries(scenarios)) {
    await writeFile(join(repDir, "probe.spec.mjs"), `import { test } from ${JSON.stringify(lib)};\ntest('probe case', async () => { ${body} });\n`);
    const reportPath = join(dir, `report-${name}.json`);
    const summaryPath = join(dir, `summary-${name}.md`);
    const args = [resolve("node_modules/@playwright/test/cli.js"), "test", "--config", repCfg];
    if (name === "globalTimeout") args.push("--global-timeout=800");
    const run = spawnSync(process.execPath, args, {
      encoding: "utf8",
      timeout: 30000,
      env: { ...process.env, CI_DIAGNOSTIC_REPORT: reportPath, GITHUB_STEP_SUMMARY: summaryPath },
    });
    assert.equal(run.status, name === "passed" ? 0 : 1, `${name}: ${run.stdout}\n${run.stderr}`);
    const report = JSON.parse(await readFile(reportPath, "utf8"));
    assert.equal(report.acceptanceEligible, false);
    assert.equal(report.mode, "diagnostic-only");
    const evalRes = evaluateDiagnosticReport(report);
    assert.equal(evalRes.acceptanceEligible, false);
    if (name === "passed") {
      assert.equal(evalRes.verdict, "diagnostic-passed");
      assert.equal(typeof report.results[0].beforeHooksMs, "number");
      assert.equal(typeof report.results[0].afterHooksMs, "number");
      assert.equal(typeof report.results[0].testBodyMs, "number");
    } else if (name === "testTimeout" || name === "globalTimeout") {
      assert.equal(evalRes.verdict, "diagnostic-timedout");
    } else {
      assert.equal(evalRes.verdict, "diagnostic-failed");
    }
    console.log(`Diagnostic reporter: ${name} (${evalRes.verdict}) verified`);
  }

  // 4) Real runner CLI --list-inventory, --dry-run, and invalid selector exit codes.
  const runnerScript = fileURLToPath(new URL("./runner.mjs", import.meta.url));
  const dry = spawnSync(process.execPath, [
    runnerScript,
    "--case", "transit-fieldwork.spec.ts::guided records a complete Brownline ride (desktop)::chromium",
    "--trace-tier", "tier2-lite",
    "--dry-run",
  ], { encoding: "utf8" });
  assert.equal(dry.status, 0, dry.stderr);
  const parsed = JSON.parse(dry.stdout);
  assert.equal(parsed.diagnosticOnly, true);
  assert.equal(parsed.acceptanceEligible, false);
  assert.equal(parsed.packPolicy, "tier1+bounded");
  assert.equal(parsed.selectedTests.length, 1);

  for (const badArgs of [
    ["--dry-run"],
    ["--group", "unknown-group", "--dry-run"],
    ["--case", "nonexistent.spec.ts::missing::chromium", "--dry-run"],
    ["--group", "transit-desktop", "--trace-tier", "bad-tier", "--dry-run"],
  ]) {
    const res = spawnSync(process.execPath, [runnerScript, ...badArgs], { encoding: "utf8" });
    assert.notEqual(res.status, 0, `Expected failure for ${badArgs.join(" ")}`);
  }
  console.log("Diagnostic runner CLI: --dry-run and rejection gates verified");
} finally {
  await rm(dir, { recursive: true, force: true });
}
