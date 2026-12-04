import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { groups } from "../../scripts/ci-e2e.mjs";
import { restoreEvidence } from "../../scripts/ci-evidence.mjs";
import { evaluateRun, fullRunTitle } from "../../scripts/ci-readiness.mjs";
import {
  buildPlaywrightFilterArgs,
  listInventory,
  resolveSelection,
  summarizeInventoryByGroup,
  verifyExactExecutionPlan,
} from "../../scripts/ci-diagnostic-spike/selector.mjs";
import DiagnosticReporter, { evaluateDiagnosticReport } from "../../scripts/ci-diagnostic-spike/reporter.mjs";
import {
  diagnosticEvidenceSchema,
  inspectZipIntegrity,
  packDiagnosticEvidence,
  recordDiagnosticUploads,
  restoreDiagnosticEvidence,
  shouldCompressPath,
} from "../../scripts/ci-diagnostic-spike/evidence.mjs";

const head = "a".repeat(40);
const base = "b".repeat(40);
const diagIdentity = {
  repository: "5gmt/mind-forever-voyaging",
  commit: head,
  base,
  runId: "42001",
  runAttempt: "1",
  scope: "transit-desktop",
  mode: "diagnostic-only",
  acceptanceEligible: false,
};

function makeStoredZip(bytesLen) {
  const name = Buffer.from("test.trace");
  const data = randomBytes(bytesLen);
  const lh = Buffer.alloc(30 + name.length);
  lh.writeUInt32LE(0x04034b50, 0);
  lh.writeUInt16LE(20, 4);
  lh.writeUInt32LE(data.length, 18);
  lh.writeUInt32LE(data.length, 22);
  lh.writeUInt16LE(name.length, 26);
  name.copy(lh, 30);
  const cdOff = lh.length + data.length;
  const cd = Buffer.alloc(46 + name.length);
  cd.writeUInt32LE(0x02014b50, 0);
  cd.writeUInt16LE(20, 4);
  cd.writeUInt16LE(20, 6);
  cd.writeUInt32LE(data.length, 20);
  cd.writeUInt32LE(data.length, 24);
  cd.writeUInt16LE(name.length, 28);
  name.copy(cd, 46);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(cdOff, 16);
  return Buffer.concat([lh, data, cd, eocd]);
}

function fakeReceipts(manifest) {
  return Object.fromEntries(manifest.parts.map((part, idx) => [
    `part_${String(idx + 1).padStart(2, "0")}`,
    { outcome: "success", outputs: { "artifact-id": String(idx + 1), "artifact-digest": part.sha256 } },
  ]));
}

async function createMultiTierFixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "amfv-diag-spike-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const source = join(dir, "source");
  const dest = join(dir, "bundle");
  await mkdir(join(source, "case-1-fail"), { recursive: true });
  await mkdir(join(source, "case-2-fail"), { recursive: true });
  await mkdir(join(source, "case-3-pass"), { recursive: true });

  const sharedPng = randomBytes(4096);
  await writeFile(join(source, "case-1-fail/checkpoint.png"), sharedPng);
  await writeFile(join(source, "case-2-fail/checkpoint.png"), sharedPng);
  await writeFile(join(source, "case-3-pass/checkpoint.png"), sharedPng);

  await writeFile(join(source, "case-1-fail/error-context.md"), "# error context 1\n");
  await writeFile(join(source, "case-1-fail/test-failed-1.png"), randomBytes(2048));
  await writeFile(join(source, "case-1-fail/diagnostic-state.json"), '{"case":1,"scrollTop":100}\n');
  await writeFile(join(source, "case-1-fail/bounded-trace.zip"), makeStoredZip(1500));
  await writeFile(join(source, "case-1-fail/trace.zip"), makeStoredZip(9000));

  await writeFile(join(source, "case-2-fail/error-context.md"), "# error context 2\n");
  await writeFile(join(source, "case-2-fail/test-failed-1.png"), randomBytes(2048));
  await writeFile(join(source, "case-2-fail/trace.zip"), makeStoredZip(12000));

  await writeFile(join(source, "ci-diagnostic-provenance.json"), JSON.stringify(diagIdentity, null, 2));
  await writeFile(join(source, "ci-diagnostic-report.json"), JSON.stringify({
    schema: "diagnostic-spike-v1",
    mode: "diagnostic-only",
    acceptanceEligible: false,
    status: "failed",
    expected: [
      { id: "c1:chromium", title: "case 1" },
      { id: "c2:chromium", title: "case 2" },
      { id: "c3:chromium", title: "case 3" },
    ],
    results: [
      {
        id: "c1:chromium",
        status: "failed",
        retry: 0,
        durationMs: 1000,
        timeoutMs: 10000,
        errors: ["err1"],
        attachments: [
          { name: "error-context", path: "case-1-fail/error-context.md", contentType: "text/markdown" },
          { name: "screenshot", path: "case-1-fail/test-failed-1.png", contentType: "image/png" },
          { name: "diagnostic-state", path: "case-1-fail/diagnostic-state.json", contentType: "application/json" },
          { name: "trace", path: "case-1-fail/trace.zip", contentType: "application/zip" },
        ],
      },
      {
        id: "c2:chromium",
        status: "failed",
        retry: 0,
        durationMs: 2000,
        timeoutMs: 10000,
        errors: ["err2"],
        attachments: [
          { name: "error-context", path: "case-2-fail/error-context.md", contentType: "text/markdown" },
          { name: "screenshot", path: "case-2-fail/test-failed-1.png", contentType: "image/png" },
          { name: "trace", path: "case-2-fail/trace.zip", contentType: "application/zip" },
        ],
      },
      {
        id: "c3:chromium",
        status: "passed",
        retry: 0,
        durationMs: 500,
        timeoutMs: 10000,
        errors: [],
        attachments: [{ name: "cp", path: "case-3-pass/checkpoint.png", contentType: "image/png" }],
      },
    ],
    errors: [],
  }));
  return { dir, source, dest };
}

test("selector resolves dynamically from live repo inventory, isolates loop-generated cases, and rejects invalid inputs", async t => {
  const inventory = listInventory();
  const summary = summarizeInventoryByGroup(inventory);
  assert.ok(summary.total > 0);
  assert.equal(Object.values(summary.groups).reduce((a, b) => a + b, 0), summary.total);
  for (const g of groups) assert.ok(summary.groups[g] > 0, `Group ${g} should be non-empty`);

  // Disambiguate classic vs guided sharing the exact same line in transit-fieldwork.spec.ts.
  const guided = inventory.tests.find(item =>
    item.file === "transit-fieldwork.spec.ts" && item.title === "guided records a complete Brownline ride (desktop)");
  assert.ok(guided, "Expected guided transit case in live inventory");
  const selByKey = resolveSelection(inventory, { cases: [guided.exactKey] });
  assert.deepEqual(selByKey.selectedIds, [guided.id]);
  const filterArgs = buildPlaywrightFilterArgs(selByKey.selectedTests, inventory.rootDir);
  const filtered = listInventory({ filters: filterArgs });
  assert.equal(filtered.tests.length, 1);
  assert.equal(filtered.tests[0].id, guided.id);
  assert.doesNotThrow(() => verifyExactExecutionPlan(selByKey.selectedTests, filtered));

  // Also test nested describe + suite tags + multi-project in temp dir.
  const temp = await mkdtemp(join(tmpdir(), "amfv-sel-tags-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const lib = pathToFileURL(resolve("node_modules/@playwright/test/index.mjs")).href;
  await writeFile(join(temp, "playwright.config.mjs"), `export default ${JSON.stringify({
    testDir: temp, projects: [{ name: "desktop" }, { name: "mobile" }],
  })};`);
  await writeFile(join(temp, "tagged.spec.mjs"), `import { test } from ${JSON.stringify(lib)};
test.describe("suite", { tag: "@outer" }, () => {
  test("alpha", { tag: "@inner" }, async () => {});
  test("alpha extra", async () => {});
});
`);
  const tagInv = listInventory({ configPath: join(temp, "playwright.config.mjs") });
  assert.equal(tagInv.tests.length, 4);
  const alphaDesktop = tagInv.tests.find(item => item.title === "suite > alpha" && item.project === "desktop");
  const alphaSel = resolveSelection(tagInv, { cases: [alphaDesktop.id] });
  const alphaFiltered = listInventory({
    configPath: join(temp, "playwright.config.mjs"),
    filters: buildPlaywrightFilterArgs(alphaSel.selectedTests, tagInv.rootDir),
  });
  assert.deepEqual(alphaFiltered.tests.map(x => x.id), [alphaDesktop.id]);
  assert.doesNotThrow(() => verifyExactExecutionPlan(alphaSel.selectedTests, alphaFiltered));

  // Rejection cases: empty, unknown, substring/glob, duplicate, overlapping, control chars, leak/omission.
  assert.throws(() => resolveSelection(inventory, {}), /Empty selector/);
  assert.throws(() => resolveSelection(inventory, { groups: ["nonexistent-group"] }), /Unknown E2E group/);
  assert.throws(() => resolveSelection(inventory, { groups: ["church", "church"] }), /Duplicate group/);
  assert.throws(() => resolveSelection(inventory, { cases: ["guided"] }), /Unknown case selector/);
  assert.throws(() => resolveSelection(inventory, { cases: ["transit-fieldwork.spec.ts::*"] }), /Unknown case selector/);
  assert.throws(() => resolveSelection(inventory, { cases: ["bad\nid"] }), /Invalid case selector/);
  assert.throws(() => resolveSelection(inventory, { cases: [guided.id, guided.id] }), /Duplicate case/);
  assert.throws(() => resolveSelection(inventory, { cases: [guided.id, guided.exactKey] }), /Duplicate or overlapping/);
  assert.throws(() => resolveSelection(inventory, { groups: ["transit-desktop"], cases: [guided.id] }), /Duplicate or overlapping/);
  assert.throws(() => resolveSelection({ tests: [guided, { ...guided, exactKey: guided.exactKey }] }, { cases: [guided.id] }), /Ambiguous/);

  assert.throws(() => verifyExactExecutionPlan(selByKey.selectedTests, { tests: [] }), /mismatch/);
  assert.throws(() => verifyExactExecutionPlan(selByKey.selectedTests, { tests: [guided, inventory.tests[0]] }), /leaked=/);
});

test("negative non-promotion: diagnostic runs and manifests NEVER satisfy formal Full readiness or acceptance restore", async t => {
  const baseRun = {
    head_sha: head,
    path: ".github/workflows/ci-diagnostic.yml",
    event: "workflow_dispatch",
    display_title: `Diagnostic case ${head}`,
    status: "completed",
    conclusion: "success",
    run_attempt: 1,
    html_url: "https://github.com/5gmt/mind-forever-voyaging/actions/runs/999",
  };
  const diagJobs = [
    { name: "changes", conclusion: "success", run_attempt: 1 },
    { name: "diagnostic-e2e", conclusion: "success", run_attempt: 1 },
  ];
  const fullOpts = { head, base, scope: "full", full: true, prNumber: 145 };

  // 1) Separate diagnostic workflow path is rejected.
  assert.equal(evaluateRun(baseRun, diagJobs, fullOpts).ready, false);
  // 2) Even if workflow path is ci.yml, diagnostic title or job set is rejected.
  assert.equal(evaluateRun({ ...baseRun, path: ".github/workflows/ci.yml" }, diagJobs, fullOpts).ready, false);
  assert.equal(evaluateRun({ ...baseRun, path: ".github/workflows/ci.yml", display_title: fullRunTitle(head, base) }, diagJobs, fullOpts).ready, false);
  // 3) Subset of browser-e2e jobs (e.g., 1 group diagnostic) is rejected.
  assert.equal(evaluateRun(
    { ...baseRun, path: ".github/workflows/ci.yml", display_title: fullRunTitle(head, base) },
    [
      { name: "changes", conclusion: "success", run_attempt: 1 },
      { name: "verify", conclusion: "success", run_attempt: 1 },
      { name: "browser-e2e (transit-desktop)", conclusion: "success", run_attempt: 1 },
      { name: "ci-gate", conclusion: "success", run_attempt: 1 },
    ],
    fullOpts,
  ).ready, false);
  // 4) Merged attempts across attempt 1 and attempt 2 are rejected.
  assert.equal(evaluateRun(
    { ...baseRun, path: ".github/workflows/ci.yml", display_title: fullRunTitle(head, base), run_attempt: 2 },
    [
      { name: "changes", conclusion: "success", run_attempt: 1 },
      { name: "verify", conclusion: "success", run_attempt: 1 },
      ...groups.map(g => ({ name: `browser-e2e (${g})`, conclusion: "success", run_attempt: g === "transit-desktop" ? 2 : 1 })),
      { name: "ci-gate", conclusion: "success", run_attempt: 2 },
    ],
    fullOpts,
  ).ready, false);

  // 5) Production restoreEvidence rejects tiered diagnostic bundles.
  const f = await createMultiTierFixture(t);
  const manifest = await packDiagnosticEvidence(f.source, f.dest, diagIdentity, { policy: "all" });
  await recordDiagnosticUploads(f.dest, manifest, fakeReceipts(manifest));
  await assert.rejects(
    restoreEvidence(join(f.dest, "manifest.json"), f.dest, join(f.dir, "prod-out"), {
      repository: diagIdentity.repository,
      commit: diagIdentity.commit,
      base: diagIdentity.base,
      runId: diagIdentity.runId,
      runAttempt: diagIdentity.runAttempt,
      group: diagIdentity.scope,
    }),
    /Unsupported evidence schema|Not complete acceptance/,
  );
});

test("diagnostic reporter protocol tracks hook durations and rejects skip/xfail/timeout/missing/leaked runs", async t => {
  const dir = await mkdtemp(join(tmpdir(), "amfv-diag-reporter-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const lib = pathToFileURL(resolve("node_modules/@playwright/test/index.mjs")).href;
  const reporterFile = resolve("scripts/ci-diagnostic-spike/reporter.mjs");
  const config = join(dir, "playwright.config.mjs");
  await writeFile(config, `export default ${JSON.stringify({
    testDir: dir,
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
    const specFile = join(dir, "probe.spec.mjs");
    await writeFile(specFile, `import { test } from ${JSON.stringify(lib)};\ntest('probe case', async () => { ${body} });\n`);
    const reportPath = join(dir, `report-${name}.json`);
    const summaryPath = join(dir, `summary-${name}.md`);
    const args = [resolve("node_modules/@playwright/test/cli.js"), "test", "--config", config];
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
  }

  // Missing / unexpected selected IDs in unit check.
  const r = new DiagnosticReporter();
  r.file = join(dir, "unit-report.json");
  r.report.identity = { selectedIds: ["a:p", "b:p"] };
  r.report.expected = [{ id: "a:p", title: "a" }];
  r.report.results = [{ id: "a:p", status: "passed", retry: 0, durationMs: 10 }];
  r.report.status = "passed";
  const incomplete = evaluateDiagnosticReport(r.report);
  assert.equal(incomplete.verdict, "diagnostic-incomplete");
  assert.equal(incomplete.completeExecution, false);
});

test("tiered packer isolates Tier-1 triage, skips re-gzipping zip/png, records explicit omissions, and verifies ZIP EOCD", async t => {
  const f = await createMultiTierFixture(t);

  // 1) policy=all: Tier 1 gets its own part, separate from bounded and full trace parts.
  const mAll = await packDiagnosticEvidence(f.source, f.dest, diagIdentity, { policy: "all", limit: 8192 });
  assert.equal(mAll.packComplete, true, mAll.errors.join("\n"));
  assert.equal(mAll.acceptanceEligible, false);
  assert.equal(mAll.partial, true);
  assert.equal(shouldCompressPath("a/trace.zip"), false);
  assert.equal(shouldCompressPath("a/test-failed-1.png"), false);
  assert.equal(shouldCompressPath("a/error-context.md"), true);

  const traceObj = mAll.objects.find(o => o.tier === "tier3-full-trace");
  assert.equal(traceObj.encoding, "identity");
  const mdObj = mAll.objects.find(o => o.id.startsWith("tier1-triage-") && o.encoding === "gzip");
  assert.ok(mdObj);
  await recordDiagnosticUploads(f.dest, mAll, fakeReceipts(mAll));

  // Delete ALL tier2/tier3/other-attachments .bin files and prove Tier-1 triage still restores cleanly!
  for (const part of mAll.parts.filter(p => p.tier !== "tier1-triage")) {
    await rm(join(f.dest, part.file));
  }
  const triageOut = join(f.dir, "triage-only-restored");
  const restored = await restoreDiagnosticEvidence(join(f.dest, "manifest.json"), f.dest, triageOut, diagIdentity, {
    tiers: ["tier1-triage"],
  });
  assert.equal(restored.acceptanceEligible, false);
  assert.equal(restored.partial, true);
  assert.equal(restored.fullInventoryVerified, false);
  assert.deepEqual(restored.restoredTiers, ["tier1-triage"]);
  assert.deepEqual(
    await readFile(join(triageOut, "case-2-fail/error-context.md")),
    await readFile(join(f.source, "case-2-fail/error-context.md")),
  );

  // 2) policy=tier1-only: omitted traces are explicitly listed and rejected on restore.
  const destT1 = join(f.dir, "bundle-tier1");
  const mT1 = await packDiagnosticEvidence(f.source, destT1, diagIdentity, { policy: "tier1-only" });
  assert.equal(mT1.packComplete, true);
  assert.equal(mT1.tierSummary["tier3-full-trace"].status, "omitted");
  assert.ok(mT1.omitted.some(o => o.path === "case-1-fail/trace.zip" && o.reason === "omitted-by-policy"));
  await recordDiagnosticUploads(destT1, mT1, fakeReceipts(mT1));
  await assert.rejects(
    restoreDiagnosticEvidence(join(destT1, "manifest.json"), destT1, join(f.dir, "fail-omitted"), diagIdentity, {
      paths: ["case-1-fail/trace.zip"],
    }),
    /omitted or truncated \(omitted-by-policy\)/,
  );

  // 3) Truncated packing overflow: partCount=1 packs Tier 1 completely and marks Tier 2/3 truncated, still allowing Tier-1 restore!
  const destTrunc = join(f.dir, "bundle-trunc");
  const mTrunc = await packDiagnosticEvidence(f.source, destTrunc, diagIdentity, { policy: "all", partCount: 1 });
  assert.equal(mTrunc.packComplete, false);
  assert.equal(mTrunc.truncated, true);
  assert.equal(mTrunc.tierSummary["tier1-triage"].status, "complete");
  assert.ok(mTrunc.omitted.some(o => o.reason === "truncated-part-limit"));
  const truncOut = join(f.dir, "trunc-triage");
  const resTrunc = await restoreDiagnosticEvidence(join(destTrunc, "manifest.json"), destTrunc, truncOut, diagIdentity, {
    tiers: ["tier1-triage"],
    requireUploadReceipts: false,
  });
  assert.equal(resTrunc.truncated, true);
  assert.ok(resTrunc.omittedCount > 0);
  await assert.rejects(
    restoreDiagnosticEvidence(join(destTrunc, "manifest.json"), destTrunc, join(f.dir, "trunc-trace"), diagIdentity, {
      paths: ["case-1-fail/trace.zip"],
      requireUploadReceipts: false,
    }),
    /truncated-part-limit/,
  );

  // 4) ZIP EOCD integrity check detects valid vs truncated ZIP.
  const validZip = join(f.dir, "valid.zip");
  const brokenZip = join(f.dir, "broken.zip");
  const zipBytes = makeStoredZip(1024);
  await writeFile(validZip, zipBytes);
  await writeFile(brokenZip, zipBytes.subarray(0, zipBytes.length - 40));
  assert.equal((await inspectZipIntegrity(validZip)).validEocd, true);
  assert.equal((await inspectZipIntegrity(brokenZip)).validEocd, false);
});

test("diagnostic restore fails closed on corruption, identity mismatch, duplicate manifest entries, symlinks, and unsafe paths", async t => {
  const f = await createMultiTierFixture(t);
  const manifest = await packDiagnosticEvidence(f.source, f.dest, diagIdentity, { policy: "tier1-only" });
  await recordDiagnosticUploads(f.dest, manifest, fakeReceipts(manifest));
  const index = join(f.dest, "manifest.json");

  await assert.rejects(
    restoreDiagnosticEvidence(index, f.dest, join(f.dir, "bad-id"), { ...diagIdentity, runAttempt: "2" }, { tiers: ["tier1-triage"] }),
    /identity mismatch/,
  );
  await assert.rejects(
    restoreDiagnosticEvidence(index, f.dest, join(f.dir, "dup-path"), diagIdentity, { paths: ["case-1-fail/error-context.md", "case-1-fail/error-context.md"] }),
    /cannot repeat/,
  );
  await assert.rejects(
    restoreDiagnosticEvidence(index, f.dest, join(f.dir, "glob-path"), diagIdentity, { paths: ["case-1-fail/*.md"] }),
    /Missing selected diagnostic path/,
  );

  // Duplicate manifest entries rejected.
  const dupManifest = structuredClone(manifest);
  dupManifest.entries.push(structuredClone(dupManifest.entries[0]));
  await writeFile(join(f.dir, "dup-manifest.json"), JSON.stringify(dupManifest));
  await assert.rejects(
    restoreDiagnosticEvidence(join(f.dir, "dup-manifest.json"), f.dest, join(f.dir, "dup-out"), diagIdentity, { tiers: ["tier1-triage"] }),
    /Duplicate or invalid diagnostic entry path/,
  );

  // Corrupt payload byte fails closed and cleans output directory.
  const partFile = join(f.dest, manifest.parts[0].file);
  const origBytes = await readFile(partFile);
  const corrupted = Buffer.from(origBytes);
  corrupted[corrupted.length - 1] ^= 0xff;
  await writeFile(partFile, corrupted);
  const corruptOut = join(f.dir, "corrupt-out");
  await assert.rejects(
    restoreDiagnosticEvidence(index, f.dest, corruptOut, diagIdentity, { tiers: ["tier1-triage"] }),
    /Corrupt or mixed diagnostic payload/,
  );
  await assert.rejects(readFile(join(corruptOut, "case-1-fail/error-context.md")), /ENOENT/);
  await writeFile(partFile, origBytes);

  // Refuses existing output directory.
  const existingOut = join(f.dir, "existing-out");
  await mkdir(existingOut);
  await assert.rejects(
    restoreDiagnosticEvidence(index, f.dest, existingOut, diagIdentity, { tiers: ["tier1-triage"] }),
    /EEXIST/,
  );

  // Symlink in source is rejected by packer.
  await symlink(join(f.source, "case-1-fail/error-context.md"), join(f.source, "evil-link.md"));
  const symManifest = await packDiagnosticEvidence(f.source, join(f.dir, "sym-dest"), diagIdentity, { policy: "tier1-only" });
  assert.equal(symManifest.schema, diagnosticEvidenceSchema);
  assert.equal(symManifest.packComplete, false);
  assert.match(symManifest.errors.join("\n"), /Unsupported diagnostic evidence entry/);
});

test("runner CLI supports --list-inventory and --dry-run and rejects invalid selectors", () => {
  const runnerScript = fileURLToPath(new URL("../../scripts/ci-diagnostic-spike/runner.mjs", import.meta.url));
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
});
