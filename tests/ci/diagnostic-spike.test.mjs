import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { groups } from "../../scripts/ci-e2e.mjs";
import { restoreEvidence } from "../../scripts/ci-evidence.mjs";
import { evaluateRun, fullRunTitle } from "../../scripts/ci-readiness.mjs";
import {
  buildPlaywrightFilterArgs,
  parseSelectorCliArgs,
  resolveSelection,
  summarizeInventoryByGroup,
  verifyExactExecutionPlan,
} from "../../scripts/ci-diagnostic-spike/selector.mjs";
import DiagnosticReporter, { evaluateDiagnosticReport } from "../../scripts/ci-diagnostic-spike/reporter.mjs";
import {
  buildPartHeaderIdentity,
  computeSelectionDigest,
  diagnosticEvidenceSchema,
  maxPartHeaderBytes,
  packDiagnosticEvidence,
  recordDiagnosticUploads,
  restoreDiagnosticEvidence,
  screenZipEocd,
  shouldCompressPath,
  triageTotalLimitMax,
} from "../../scripts/ci-diagnostic-spike/evidence.mjs";
import { enforceTier1StateLimit } from "../../scripts/ci-diagnostic-spike/trace-tiers.mjs";
import {
  buildDiagnosticIdentity,
  defaultPackPolicyForTier,
  parseRunnerArgs,
  playwrightTraceConfigForTier,
} from "../../scripts/ci-diagnostic-spike/runner.mjs";

const head = "a".repeat(40);
const base = "b".repeat(40);
const baseSelectedIds = ["c1:chromium", "c2:chromium", "c3:chromium"];
const diagIdentity = {
  repository: "5gmt/mind-forever-voyaging",
  commit: head,
  base,
  runId: "42001",
  runAttempt: "1",
  scope: "transit-desktop",
  selectorMode: "group",
  selectedIds: baseSelectedIds,
  selectionDigest: computeSelectionDigest(baseSelectedIds),
  traceTier: "tier3-full",
  mode: "diagnostic-only",
  acceptanceEligible: false,
  localExecution: true,
};

function makeSyntheticInventory() {
  const rootDir = resolve("tests/e2e");
  const tests = [
    {
      id: "spec-church-1:chromium",
      specId: "spec-church-1",
      file: "church-fieldwork.spec.ts",
      title: "guided records the complete church fieldwork (desktop)",
      titleParts: ["guided records the complete church fieldwork (desktop)"],
      tags: [],
      project: "chromium",
      group: "church",
      exactKey: "church-fieldwork.spec.ts::guided records the complete church fieldwork (desktop)::chromium",
      grepTarget: "chromium church-fieldwork.spec.ts guided records the complete church fieldwork (desktop)",
      grepPattern: "chromium church-fieldwork\\.spec\\.ts guided records the complete church fieldwork \\(desktop\\)",
    },
    {
      id: "spec-transit-classic:chromium",
      specId: "spec-transit-classic",
      file: "transit-fieldwork.spec.ts",
      title: "classic records a complete Brownline ride (desktop)",
      titleParts: ["classic records a complete Brownline ride (desktop)"],
      tags: [],
      project: "chromium",
      group: "transit-desktop",
      exactKey: "transit-fieldwork.spec.ts::classic records a complete Brownline ride (desktop)::chromium",
      grepTarget: "chromium transit-fieldwork.spec.ts classic records a complete Brownline ride (desktop)",
      grepPattern: "chromium transit-fieldwork\\.spec\\.ts classic records a complete Brownline ride \\(desktop\\)",
    },
    {
      id: "spec-transit-guided:chromium",
      specId: "spec-transit-guided",
      file: "transit-fieldwork.spec.ts",
      title: "guided records a complete Brownline ride (desktop)",
      titleParts: ["guided records a complete Brownline ride (desktop)"],
      tags: [],
      project: "chromium",
      group: "transit-desktop",
      exactKey: "transit-fieldwork.spec.ts::guided records a complete Brownline ride (desktop)::chromium",
      grepTarget: "chromium transit-fieldwork.spec.ts guided records a complete Brownline ride (desktop)",
      grepPattern: "chromium transit-fieldwork\\.spec\\.ts guided records a complete Brownline ride \\(desktop\\)",
    },
    {
      id: "spec-tagged:mobile",
      specId: "spec-tagged",
      file: "nested/tagged.spec.ts",
      title: "suite > alpha",
      titleParts: ["suite", "alpha"],
      tags: ["@outer", "@inner"],
      project: "mobile",
      group: "remaining",
      exactKey: "nested/tagged.spec.ts::suite > alpha::mobile",
      grepTarget: "mobile nested/tagged.spec.ts suite alpha @outer @inner",
      grepPattern: "(?=.* @outer(?: |$))(?=.* @inner(?: |$))mobile nested/tagged\\.spec\\.ts(?: (?:@outer|@inner))* suite(?: (?:@outer|@inner))* alpha(?: (?:@outer|@inner))*",
    },
  ];
  return { rootDir, tests };
}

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

async function createMultiTierFixture(t, customIdentity = diagIdentity) {
  const dir = await mkdtemp(join(tmpdir(), "amfv-diag-spike-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const source = join(dir, "source");
  const dest = join(dir, "bundle");
  await mkdir(join(source, "case-1-fail/attachments"), { recursive: true });
  await mkdir(join(source, "case-2-fail/attachments"), { recursive: true });
  await mkdir(join(source, "case-3-pass"), { recursive: true });

  const sharedPng = randomBytes(4096);
  await writeFile(join(source, "case-1-fail/checkpoint.png"), sharedPng);
  await writeFile(join(source, "case-2-fail/checkpoint.png"), sharedPng);
  await writeFile(join(source, "case-3-pass/checkpoint.png"), sharedPng);

  // R4-shaped failure artifacts (geometry JSON, PNG, attachment copies, runtime-observations, AX txt).
  const r4Geom = Buffer.from('{"expectedInput":"line-678","observed":{"inputId":"line-678","scroll":{"top":0}},"reading":[{"visible":false}]}\n');
  const r4Png = randomBytes(2048);
  const r4Obs = Buffer.from('{"controls":"guided","stalledInput":{"preceding":"line-677","request":"WAIT"}}\n');
  const hashedAx = Buffer.from("# Reader\n- document\n");

  await writeFile(join(source, "case-1-fail/error-context.md"), "# error context 1\n");
  await writeFile(join(source, "case-1-fail/test-failed-1.png"), randomBytes(2048));
  await writeFile(join(source, "case-1-fail/test-failed-first-review-success-ja-return.json"), r4Geom);
  await writeFile(join(source, "case-1-fail/test-failed-first-review-success-ja-return.png"), r4Png);
  await writeFile(join(source, "case-1-fail/attachments/test-failed-first-review-success-ja-return-01.json"), r4Geom);
  await writeFile(join(source, "case-1-fail/attachments/test-failed-first-review-success-ja-return-02.png"), r4Png);
  await writeFile(join(source, "case-1-fail/attachments/deadbeef1234.txt"), hashedAx);
  await writeFile(join(source, "case-1-fail/first-review-success-ja-return-accessibility.txt"), "# Player\n");
  await writeFile(join(source, "case-1-fail/first-review-runtime-observations.json"), r4Obs);
  await writeFile(join(source, "case-1-fail/diagnostic-state.json"), '{"case":1,"scrollTop":100}\n');
  await writeFile(join(source, "case-1-fail/bounded-trace.zip"), makeStoredZip(1500));
  await writeFile(join(source, "case-1-fail/trace.zip"), makeStoredZip(9000));

  await writeFile(join(source, "case-2-fail/error-context.md"), "# error context 2\n");
  await writeFile(join(source, "case-2-fail/test-failed-1.png"), randomBytes(2048));
  await writeFile(join(source, "case-2-fail/trace.zip"), makeStoredZip(12000));

  await writeFile(join(source, "ci-diagnostic-provenance.json"), JSON.stringify(customIdentity, null, 2));
  await writeFile(join(source, "ci-diagnostic-report.json"), JSON.stringify({
    schema: "diagnostic-spike-v1",
    mode: "diagnostic-only",
    acceptanceEligible: false,
    identity: customIdentity,
    status: "failed",
    expected: customIdentity.selectedIds.map(id => ({ id, title: id })),
    results: [
      {
        id: customIdentity.selectedIds[0],
        expectedStatus: "passed",
        status: "failed",
        retry: 0,
        durationMs: 1000,
        timeoutMs: 10000,
        errors: ["err1"],
        attachments: [
          { name: "error-context", path: "case-1-fail/error-context.md", contentType: "text/markdown" },
          { name: "screenshot", path: "case-1-fail/test-failed-1.png", contentType: "image/png" },
          { name: "test-failed-first-review-success-ja-return", path: "case-1-fail/attachments/test-failed-first-review-success-ja-return-01.json", contentType: "application/json" },
          { name: "test-failed-first-review-success-ja-return", path: "case-1-fail/attachments/test-failed-first-review-success-ja-return-02.png", contentType: "image/png" },
          { name: "first-review-success-ja-return-accessibility", path: "case-1-fail/attachments/deadbeef1234.txt", contentType: "text/plain" },
          { name: "first-review-runtime-observations", path: "case-1-fail/first-review-runtime-observations.json", contentType: "application/json" },
          { name: "diagnostic-state", path: "case-1-fail/diagnostic-state.json", contentType: "application/json" },
          { name: "trace", path: "case-1-fail/trace.zip", contentType: "application/zip" },
        ],
      },
      {
        id: customIdentity.selectedIds[1],
        expectedStatus: "passed",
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
      ...customIdentity.selectedIds.slice(2).map(id => ({
        id,
        expectedStatus: "passed",
        status: "passed",
        retry: 0,
        durationMs: 500,
        timeoutMs: 10000,
        errors: [],
        attachments: [{ name: "cp", path: "case-3-pass/checkpoint.png", contentType: "image/png" }],
      })),
    ],
    errors: [],
  }));
  return { dir, source, dest };
}

test("selector resolves unique group/case targets, constructs exact anchored filters, and rejects invalid inputs", () => {
  const inventory = makeSyntheticInventory();
  const summary = summarizeInventoryByGroup(inventory);
  assert.equal(summary.total, 4);
  assert.equal(summary.groups["transit-desktop"], 2);

  const guided = inventory.tests[2];
  const selByKey = resolveSelection(inventory, { cases: [guided.exactKey] });
  assert.deepEqual(selByKey.selectedIds, [guided.id]);
  const filterArgs = buildPlaywrightFilterArgs(selByKey.selectedTests, inventory.rootDir);
  assert.ok(filterArgs.includes("--project"));
  assert.ok(filterArgs.includes("--grep"));

  const grepIdx = filterArgs.indexOf("--grep");
  const rx = new RegExp(filterArgs[grepIdx + 1]);
  assert.equal(rx.test(guided.grepTarget), true);
  assert.equal(rx.test(inventory.tests[1].grepTarget), false);

  const tagged = inventory.tests[3];
  const tagArgs = buildPlaywrightFilterArgs([tagged], inventory.rootDir);
  const tagRx = new RegExp(tagArgs[tagArgs.indexOf("--grep") + 1]);
  assert.equal(tagRx.test("mobile nested/tagged.spec.ts suite @outer alpha @inner"), true);
  assert.equal(tagRx.test("mobile nested/tagged.spec.ts suite alpha"), false);

  assert.doesNotThrow(() => verifyExactExecutionPlan(selByKey.selectedTests, { tests: [guided] }));
  assert.throws(() => verifyExactExecutionPlan(selByKey.selectedTests, { tests: [] }), /mismatch/);
  assert.throws(() => verifyExactExecutionPlan(selByKey.selectedTests, { tests: [guided, inventory.tests[1]] }), /leaked=/);
  assert.throws(() => verifyExactExecutionPlan(selByKey.selectedTests, { tests: [guided, guided] }), /duplicate/);

  assert.throws(() => resolveSelection(inventory, {}), /Empty selector/);
  assert.throws(() => resolveSelection(inventory, { groups: ["nonexistent-group"] }), /Unknown E2E group/);
  assert.throws(() => resolveSelection(inventory, { groups: ["power"] }), /Empty E2E group in inventory/);
  assert.throws(() => resolveSelection(inventory, { groups: ["church", "church"] }), /Duplicate group/);
  assert.throws(() => resolveSelection(inventory, { cases: ["guided"] }), /Unknown case selector/);
  assert.throws(() => resolveSelection(inventory, { cases: ["transit-fieldwork.spec.ts::*"] }), /Unknown case selector/);
  assert.throws(() => resolveSelection(inventory, { cases: ["bad\nid"] }), /Invalid case selector/);
  assert.throws(() => resolveSelection(inventory, { cases: [guided.id, guided.id] }), /Duplicate case/);
  assert.throws(() => resolveSelection(inventory, { cases: [guided.id, guided.exactKey] }), /Duplicate or overlapping/);
  assert.throws(() => resolveSelection(inventory, { groups: ["transit-desktop"], cases: [guided.id] }), /Duplicate or overlapping/);
  assert.throws(() => resolveSelection({ tests: [guided, { ...guided }] }, { cases: [guided.id] }), /Ambiguous/);
  assert.throws(() => parseSelectorCliArgs(["--unknown"]), /Unknown selector option/);
  assert.throws(() => parseSelectorCliArgs(["--case"]), /Missing value/);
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

  assert.equal(evaluateRun(baseRun, diagJobs, fullOpts).ready, false);
  assert.equal(evaluateRun({ ...baseRun, path: ".github/workflows/ci.yml" }, diagJobs, fullOpts).ready, false);
  assert.equal(evaluateRun({ ...baseRun, path: ".github/workflows/ci.yml", display_title: fullRunTitle(head, base) }, diagJobs, fullOpts).ready, false);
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

test("diagnostic reporter requires non-empty selectedIds, expectedStatus=passed, and rejects skips/xfail/timeouts", async t => {
  const dir = await mkdtemp(join(tmpdir(), "amfv-diag-rep-unit-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const prevReportEnv = process.env.CI_DIAGNOSTIC_REPORT;
  const prevIdEnv = process.env.CI_DIAGNOSTIC_IDENTITY_JSON;
  process.env.CI_DIAGNOSTIC_REPORT = join(dir, "diag-report.json");
  process.env.CI_DIAGNOSTIC_IDENTITY_JSON = JSON.stringify({ ...diagIdentity, selectedIds: ["spec-1:chromium"] });
  t.after(() => {
    if (prevReportEnv === undefined) delete process.env.CI_DIAGNOSTIC_REPORT;
    else process.env.CI_DIAGNOSTIC_REPORT = prevReportEnv;
    if (prevIdEnv === undefined) delete process.env.CI_DIAGNOSTIC_IDENTITY_JSON;
    else process.env.CI_DIAGNOSTIC_IDENTITY_JSON = prevIdEnv;
  });

  const reporter = new DiagnosticReporter();
  const fakeTest = {
    id: "spec-1",
    expectedStatus: "passed",
    timeout: 60000,
    titlePath: () => ["", "chromium", "probe case"],
    location: { file: join(dir, "transit-fieldwork.spec.ts") },
    parent: { project: () => ({ name: "chromium" }) },
  };
  reporter.onBegin({ rootDir: dir }, { allTests: () => [fakeTest] });
  reporter.onTestEnd(fakeTest, {
    status: "passed",
    retry: 0,
    duration: 5000,
    errors: [],
    attachments: [],
    steps: [
      { category: "hook", title: "Before Hooks", duration: 250 },
      { category: "hook", title: "After Hooks", duration: 150 },
      { category: "hook", title: "Worker Cleanup", duration: 10 },
    ],
  });
  assert.equal(reporter.onEnd({ status: "passed", duration: 5100 }), undefined);
  const saved = JSON.parse(await readFile(process.env.CI_DIAGNOSTIC_REPORT, "utf8"));
  assert.equal(saved.acceptanceEligible, false);
  assert.equal(saved.verdict, "diagnostic-passed");
  assert.equal(saved.results[0].expectedStatus, "passed");

  for (const [mut, expectedVerdict] of [
    [rep => { rep.results[0].status = "skipped"; }, "diagnostic-failed"],
    [rep => { rep.results[0].expectedStatus = "failed"; }, "diagnostic-failed"], // test.fail() cannot masquerade as pass!
    [rep => { rep.results[0].retry = 1; }, "diagnostic-failed"],
    [rep => { rep.results[0].status = "timedOut"; }, "diagnostic-timedout"],
    [rep => { rep.status = "timedout"; }, "diagnostic-timedout"],
    [rep => { rep.results = []; }, "diagnostic-incomplete"],
    [rep => { rep.identity.selectedIds = []; }, "diagnostic-incomplete"], // missing/empty selectedIds disallowed!
    [rep => { delete rep.identity; }, "diagnostic-incomplete"],
    [rep => { rep.identity.selectedIds.push("missing:chromium"); }, "diagnostic-incomplete"],
    [rep => { rep.acceptanceEligible = true; }, "diagnostic-failed"],
  ]) {
    const clone = structuredClone(saved);
    mut(clone);
    const evalRes = evaluateDiagnosticReport(clone);
    assert.equal(evalRes.acceptanceEligible, false);
    assert.equal(evalRes.verdict, expectedVerdict);
  }

  reporter.report.results[0].status = "failed";
  assert.deepEqual(reporter.onEnd({ status: "failed", duration: 5100 }), { status: "failed" });
});

test("tiered packer captures R4 failure triage files without trace.zip, supports deduplicated hashed copies, and respects hard caps", async t => {
  const f = await createMultiTierFixture(t);

  // 1) Tier1-only omits trace.zip and checkpoint.png, but keeps ALL R4 failure triage files (including hashed copies!).
  const destT1 = join(f.dir, "bundle-r4-tier1");
  const mT1 = await packDiagnosticEvidence(f.source, destT1, diagIdentity, { policy: "tier1-only" });
  assert.equal(mT1.packComplete, true, mT1.errors.join("\n"));
  assert.equal(mT1.acceptanceEligible, false);
  assert.equal(mT1.parts.length, 1);
  assert.equal(mT1.parts[0].tier, "tier1-triage");
  assert.equal(mT1.tierSummary["tier3-full-trace"].status, "omitted");
  assert.ok(mT1.omitted.some(o => o.path === "case-1-fail/trace.zip" && o.reason === "omitted-by-policy"));
  await recordDiagnosticUploads(destT1, mT1, fakeReceipts(mT1));

  const t1Out = join(f.dir, "r4-t1-restored");
  const restored = await restoreDiagnosticEvidence(join(destT1, "manifest.json"), destT1, t1Out, diagIdentity, {
    tiers: ["tier1-triage"],
  });
  for (const expectedT1 of [
    "case-1-fail/test-failed-first-review-success-ja-return.json",
    "case-1-fail/test-failed-first-review-success-ja-return.png",
    "case-1-fail/attachments/test-failed-first-review-success-ja-return-01.json",
    "case-1-fail/attachments/test-failed-first-review-success-ja-return-02.png",
    "case-1-fail/attachments/deadbeef1234.txt",
    "case-1-fail/first-review-success-ja-return-accessibility.txt",
    "case-1-fail/first-review-runtime-observations.json",
    "case-1-fail/diagnostic-state.json",
    "case-1-fail/error-context.md",
    "case-2-fail/error-context.md",
  ]) {
    assert.ok(restored.selectedPaths.includes(expectedT1), `Expected R4 Tier-1 path ${expectedT1}`);
    assert.deepEqual(await readFile(join(t1Out, expectedT1)), await readFile(join(f.source, expectedT1)));
  }
  assert.ok(!restored.selectedPaths.includes("case-3-pass/checkpoint.png"));
  assert.ok(!restored.selectedPaths.includes("case-1-fail/trace.zip"));

  // 2) Partial upload failure: triage-01 succeeds while trace-02 upload fails -> Tier-1 still restores with verified receipt!
  const destPartial = join(f.dir, "bundle-partial");
  const mAll = await packDiagnosticEvidence(f.source, destPartial, diagIdentity, { policy: "all", limit: 8192 });
  assert.equal(mAll.packComplete, true);
  assert.equal(shouldCompressPath("a/trace.zip"), false);
  assert.equal(shouldCompressPath("a/error-context.md"), true);
  const partialReceipts = fakeReceipts(mAll);
  const tracePartIdx = mAll.parts.findIndex(p => p.tier === "tier3-full-trace");
  assert.ok(tracePartIdx > 0);
  partialReceipts[`part_${String(tracePartIdx + 1).padStart(2, "0")}`] = { outcome: "failure" };
  await assert.rejects(recordDiagnosticUploads(destPartial, mAll, partialReceipts), /Diagnostic evidence incomplete/);
  await rm(join(destPartial, mAll.parts[tracePartIdx].file));
  const salvagedT1 = await restoreDiagnosticEvidence(join(destPartial, "manifest.json"), destPartial, join(f.dir, "salvaged-t1"), diagIdentity, {
    tiers: ["tier1-triage"],
  });
  assert.equal(salvagedT1.bundleStatus.uploadComplete, false);
  await assert.rejects(
    restoreDiagnosticEvidence(join(destPartial, "manifest.json"), destPartial, join(f.dir, "fail-trace"), diagIdentity, {
      paths: ["case-1-fail/trace.zip"],
    }),
    /Missing or unverified upload receipt/,
  );

  // 3) Hard total limits: triageTotalLimit > 16 MiB rejected, triageTotalLimit overflow & maxTotalPayloadBytes overflow truncate explicitly.
  await assert.rejects(
    packDiagnosticEvidence(f.source, join(f.dir, "bad-t1-limit"), diagIdentity, { triageTotalLimit: triageTotalLimitMax + 1 }),
    /Invalid diagnostic packing limits/,
  );
  const mT1Cap = await packDiagnosticEvidence(f.source, join(f.dir, "t1-cap"), diagIdentity, {
    policy: "tier1-only",
    triageTotalLimit: 4096,
  });
  assert.equal(mT1Cap.packComplete, false);
  assert.equal(mT1Cap.truncated, true);
  assert.ok(mT1Cap.omitted.some(o => o.reason === "truncated-triage-limit"));

  const mBudgetCap = await packDiagnosticEvidence(f.source, join(f.dir, "budget-cap"), diagIdentity, {
    policy: "all",
    maxTotalPayloadBytes: 12288,
  });
  assert.equal(mBudgetCap.packComplete, false);
  assert.equal(mBudgetCap.truncated, true);
  assert.ok(mBudgetCap.omitted.some(o => o.reason === "truncated-budget-limit"));

  // 4) ZIP EOCD screening metadata clarifies screeningOnly and fullCrcVerified=false.
  const validZip = join(f.dir, "valid.zip");
  const brokenZip = join(f.dir, "broken.zip");
  const zipBytes = makeStoredZip(1024);
  await writeFile(validZip, zipBytes);
  await writeFile(brokenZip, zipBytes.subarray(0, zipBytes.length - 40));
  const vScreen = await screenZipEocd(validZip);
  assert.equal(vScreen.screeningOnly, true);
  assert.equal(vScreen.fullCrcVerified, false);
  assert.equal(vScreen.validEocd, true);
  assert.equal((await screenZipEocd(brokenZip)).validEocd, false);
});

test("fixed binary header supports 60-case selection roundtrip and detects header selectionDigest tampering", async t => {
  const manyIds = Array.from({ length: 60 }, (_, i) => `${"e".repeat(20)}-${String(i).padStart(3, "0")}:chromium`);
  const largeIdentity = {
    ...diagIdentity,
    scope: "remaining",
    selectorMode: "group",
    selectedIds: manyIds,
    selectionCount: manyIds.length,
    selectionDigest: computeSelectionDigest(manyIds),
  };
  const headerObj = buildPartHeaderIdentity(largeIdentity);
  assert.ok(Buffer.byteLength(JSON.stringify(headerObj)) < maxPartHeaderBytes);

  const f = await createMultiTierFixture(t, largeIdentity);
  const manifest = await packDiagnosticEvidence(f.source, f.dest, largeIdentity, { policy: "tier1-only" });
  assert.equal(manifest.packComplete, true, manifest.errors.join("\n"));
  await recordDiagnosticUploads(f.dest, manifest, fakeReceipts(manifest));

  const out = join(f.dir, "large-out");
  const res = await restoreDiagnosticEvidence(join(f.dest, "manifest.json"), f.dest, out, largeIdentity, {
    tiers: ["tier1-triage"],
  });
  assert.ok(res.files >= 10);

  // Wrong selection set must fail identity verification even if same count!
  const wrongIds = [...manyIds.slice(0, 59), "different-case:chromium"];
  await assert.rejects(
    restoreDiagnosticEvidence(join(f.dest, "manifest.json"), f.dest, join(f.dir, "wrong-sel"), {
      ...largeIdentity,
      selectedIds: wrongIds,
      selectionDigest: computeSelectionDigest(wrongIds),
    }, { tiers: ["tier1-triage"] }),
    /identity mismatch: selectedIds/,
  );
});

test("fail-closed: missing provenance/attachments fail packComplete & CLI exit code, and remote bundles reject unuploaded bypass", async t => {
  const f = await createMultiTierFixture(t);
  // Missing provenance fails packComplete (while preserving partial salvage index) and CLI pack exits 1.
  await rm(join(f.source, "ci-diagnostic-provenance.json"));
  const idFile = join(f.dir, "id.json");
  await writeFile(idFile, JSON.stringify(diagIdentity));
  const evScript = fileURLToPath(new URL("../../scripts/ci-diagnostic-spike/evidence.mjs", import.meta.url));
  const cliDest = join(f.dir, "cli-fail-pack");
  const cliPack = spawnSync(process.execPath, [evScript, "pack", f.source, cliDest, idFile, "--policy", "tier1-only"], { encoding: "utf8" });
  assert.equal(cliPack.status, 1, "CLI pack must exit non-zero when provenance missing");
  const salvage = JSON.parse(await readFile(join(cliDest, "manifest.json"), "utf8"));
  assert.equal(salvage.packComplete, false);
  assert.match(salvage.errors.join("\n"), /Missing provenance/);

  // Remote bundle (localExecution: false) rejects requireUploadReceipts: false.
  const remoteId = { ...diagIdentity, localExecution: false };
  const f2 = await createMultiTierFixture(t, remoteId);
  const mRemote = await packDiagnosticEvidence(f2.source, f2.dest, remoteId, { policy: "tier1-only" });
  assert.equal(mRemote.packComplete, true);
  await assert.rejects(
    restoreDiagnosticEvidence(join(f2.dest, "manifest.json"), f2.dest, join(f2.dir, "remote-bypass"), remoteId, {
      tiers: ["tier1-triage"],
      requireUploadReceipts: false,
    }),
    /disallowed for non-local\/CI/,
  );

  // Symlink in source fails packComplete.
  await symlink(join(f2.source, "case-1-fail/error-context.md"), join(f2.source, "evil-link.md"));
  const symManifest = await packDiagnosticEvidence(f2.source, join(f2.dir, "sym-dest"), remoteId, { policy: "tier1-only" });
  assert.equal(symManifest.schema, diagnosticEvidenceSchema);
  assert.equal(symManifest.packComplete, false);
});

test("enforceTier1StateLimit guarantees hard byte cap even with oversized nested DOM/extra payloads", () => {
  const huge = {
    schema: "diagnostic-tier1-state-v1",
    capturedAt: "2026-12-04T00:00:00.000Z",
    truncated: false,
    omittedFields: [],
    testTitle: "oversized test",
    status: "failed",
    errorMessage: "E".repeat(5000),
    domCaptureError: null,
    availability: { domState: "available", rawInputState: "unavailable-in-dom-only-probe" },
    domState: {
      top: { hugePadding: "T".repeat(10000), readingTraceTail: Array.from({ length: 50 }, (_, i) => ({ i })) },
      playerFrame: { hugePadding: "P".repeat(10000), readingTraceTail: Array.from({ length: 50 }, (_, i) => ({ i })) },
    },
    extraBlob: { deep: "X".repeat(20000) },
  };
  for (const cap of [4096, 1024, 512]) {
    const res = enforceTier1StateLimit(huge, cap);
    assert.ok(Buffer.byteLength(res.json) <= cap, `Exceeded cap=${cap}: actual=${Buffer.byteLength(res.json)}`);
    assert.equal(res.payload.truncated, true);
  }
  assert.throws(() => enforceTier1StateLimit(huge, 128), /Invalid maxBytes/);
});

test("runner checkout verification rejects mismatched head and strict-clean dirty/non-ancestor states", () => {
  const opts = parseRunnerArgs(["--group", "transit-desktop", "--trace-tier", "tier2-lite", "--dry-run"]);
  assert.equal(opts.packPolicy, "tier1+bounded");
  assert.deepEqual(playwrightTraceConfigForTier("tier2-lite"), {
    mode: "retain-on-failure",
    screenshots: false,
    snapshots: false,
    sources: true,
    attachments: false,
  });
  assert.equal(playwrightTraceConfigForTier("tier1"), "off");
  assert.equal(defaultPackPolicyForTier("tier3-full"), "all");

  const selection = {
    mode: "group",
    selectedGroups: ["transit-desktop"],
    selectedCases: [],
    selectedIds: ["a:chromium"],
  };

  // Clean local provenance recorded accurately.
  const dirtyLocal = buildDiagnosticIdentity(
    { ...opts, strictClean: false, head, base, runId: "55", runAttempt: "1", repository: "5gmt/mind-forever-voyaging" },
    selection,
    { gitInfo: { actualHead: head, base, baseIncluded: true, worktreeDirty: true } },
  );
  assert.equal(dirtyLocal.worktreeDirty, true);
  assert.equal(dirtyLocal.baseIncluded, true);
  assert.equal(dirtyLocal.selectionDigest, computeSelectionDigest(["a:chromium"]));

  // Mismatched checkout HEAD rejected.
  assert.throws(() => buildDiagnosticIdentity(
    { ...opts, head, base, runId: "55", runAttempt: "1", repository: "5gmt/mind-forever-voyaging" },
    selection,
    { gitInfo: { actualHead: "c".repeat(40), base, baseIncluded: true, worktreeDirty: false } },
  ), /Checked out HEAD/);

  // --strict-clean rejects dirty worktree and non-ancestor base.
  assert.throws(() => buildDiagnosticIdentity(
    { ...opts, strictClean: true, head, base, runId: "55", runAttempt: "1", repository: "5gmt/mind-forever-voyaging" },
    selection,
    { gitInfo: { actualHead: head, base, baseIncluded: true, worktreeDirty: true } },
  ), /dirty git worktree/);

  assert.throws(() => buildDiagnosticIdentity(
    { ...opts, strictClean: true, head, base, runId: "55", runAttempt: "1", repository: "5gmt/mind-forever-voyaging" },
    selection,
    { gitInfo: { actualHead: head, base, baseIncluded: false, worktreeDirty: false } },
  ), /ancestor of HEAD/);

  assert.throws(() => parseRunnerArgs(["--trace-tier", "bad"]), /Unknown --trace-tier/);
  assert.throws(() => parseRunnerArgs(["--pack-policy", "bad"]), /Unknown --pack-policy/);
  assert.throws(() => parseRunnerArgs(["--global-timeout-ms", "10"]), /Invalid --global-timeout-ms/);
  assert.throws(() => parseRunnerArgs(["--triage-total-limit", "10"]), /Invalid --triage-total-limit/);
  assert.throws(() => parseRunnerArgs(["--max-total-payload-bytes", "10"]), /Invalid --max-total-payload-bytes/);
  assert.throws(() => parseRunnerArgs(["--bad-flag"]), /Unknown runner option/);
});
