// Real Playwright reporter protocol check, without Chromium, app startup or long routes.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { completeReport } from "./ci-e2e-reporter.mjs";

const dir = mkdtempSync(join(tmpdir(), "amfv-reporter-protocol-"));
try {
  const library = pathToFileURL(resolve("node_modules/@playwright/test/index.mjs")).href;
  const config = join(dir, "playwright.config.mjs");
  writeFileSync(config, `export default ${JSON.stringify({ testDir: dir, workers: 1, retries: 0, reporter: [[resolve("scripts/ci-e2e-reporter.mjs")]], outputDir: join(dir, "results") })};`);
  const cases = {
    passed: "const file = testInfo.outputPath('sample.txt'); await writeFile(file, 'data'); await testInfo.attach('sample', { path: file, contentType: 'text/plain' });",
    failed: "throw new Error('intentional reporter regression probe');",
    skipped: "test.skip();",
    expectedFailure: "test.fail(); throw new Error('expected failure must not satisfy Full');",
    timedout: "await new Promise(resolve => setTimeout(resolve, 10000));",
    testTimeout: "test.setTimeout(250); await new Promise(resolve => setTimeout(resolve, 10000));",
  };
  for (const [name, body] of Object.entries(cases)) {
    writeFileSync(join(dir, "probe.spec.mjs"), `import { test } from ${JSON.stringify(library)};\nimport { writeFile } from "node:fs/promises";\ntest('probe', async ({}, testInfo) => { ${body} });\n`);
    const reportPath = join(dir, "results/ci-test-report.json");
    const args = [resolve("node_modules/@playwright/test/cli.js"), "test", "--config", config];
    if (name === "timedout") args.push("--global-timeout=1000");
    const result = spawnSync(process.execPath, args, { encoding: "utf8", timeout: 30000, env: { ...process.env, CI_TEST_REPORT: reportPath, GITHUB_STEP_SUMMARY: join(dir, "summary.md") } });
    if (result.error) throw result.error;
    assert.equal(result.status, name === "passed" ? 0 : 1, `${name}: ${result.stdout}\n${result.stderr}`);
    const report = JSON.parse(readFileSync(reportPath, "utf8"));
    assert.equal(report.expected.length, 1, name);
    assert.equal(completeReport(report), name === "passed", name);
    if (name === "passed") {
      const attachment = report.results[0].attachments[0];
      assert.equal(readFileSync(join(dir, "results", attachment.path), "utf8"), "data");
    }
    if (name === "testTimeout") {
      assert.equal(report.results[0].status, "timedOut");
      assert.equal(report.results[0].timeoutMs, 250);
      assert.match(readFileSync(join(dir, "summary.md"), "utf8"), /NEAR LIMIT/);
    }
    console.log(`Playwright reporter: ${name} verified`);
  }
} finally { rmSync(dir, { recursive: true, force: true }); }
