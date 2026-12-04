import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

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
  diagnosticEvidenceSchema,
  inspectZipIntegrity,
  packDiagnosticEvidence,
  recordDiagnosticUploads,
  restoreDiagnosticEvidence,
  shouldCompressPath,
} from "../../scripts/ci-diagnostic-spike/evidence.mjs";
import {
  buildDiagnosticIdentity,
  defaultPackPolicyForTier,
  parseRunnerArgs,
  playwrightTraceConfigForTier,
} from "../../scripts/ci-diagnostic-spike/runner.mjs";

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

  // Anchored regex matches guided target and excludes classic sibling in the same file.
  const grepIdx = filterArgs.indexOf("--grep");
  const rx = new RegExp(filterArgs[grepIdx + 1]);
  assert.equal(rx.test(guided.grepTarget), true);
  assert.equal(rx.test(inventory.tests[1].grepTarget), false);

  // Tagged describe/test regex matches tagged target with suite tag interleaved.
  const tagged = inventory.tests[3];
  const tagArgs = buildPlaywrightFilterArgs([tagged], inventory.rootDir);
  const tagRx = new RegExp(tagArgs[tagArgs.indexOf("--grep") + 1]);
  assert.equal(tagRx.test("mobile nested/tagged.spec.ts suite @outer alpha @inner"), true);
  assert.equal(tagRx.test("mobile nested/tagged.spec.ts suite alpha"), false);

  assert.doesNotThrow(() => verifyExactExecutionPlan(selByKey.selectedTests, { tests: [guided] }));
  assert.throws(() => verifyExactExecutionPlan(selByKey.selectedTests, { tests: [] }), /mismatch/);
  assert.throws(() => verifyExactExecutionPlan(selByKey.selectedTests, { tests: [guided, inventory.tests[1]] }), /leaked=/);
  assert.throws(() => verifyExactExecutionPlan(selByKey.selectedTests, { tests: [guided, guided] }), /duplicate/);

  // Rejection cases: empty, unknown, substring/glob, duplicate, overlapping, control chars, CLI flags.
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

test("diagnostic reporter tracks hook durations, enforces acceptanceEligible=false, and rejects partial/non-pass runs", async t => {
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
  assert.equal(saved.results[0].id, "spec-1:chromium");
  assert.equal(saved.results[0].beforeHooksMs, 250);
  assert.equal(saved.results[0].afterHooksMs, 150);
  assert.equal(saved.results[0].testBodyMs, 4600);

  for (const [mut, expectedVerdict] of [
    [rep => { rep.results[0].status = "skipped"; }, "diagnostic-failed"],
    [rep => { rep.results[0].retry = 1; }, "diagnostic-failed"],
    [rep => { rep.results[0].status = "timedOut"; }, "diagnostic-timedout"],
    [rep => { rep.status = "timedout"; }, "diagnostic-timedout"],
    [rep => { rep.results = []; }, "diagnostic-incomplete"],
    [rep => { rep.identity.selectedIds.push("missing:chromium"); }, "diagnostic-incomplete"],
    [rep => { rep.acceptanceEligible = true; }, "diagnostic-failed"],
  ]) {
    const clone = structuredClone(saved);
    mut(clone);
    const evalRes = evaluateDiagnosticReport(clone);
    assert.equal(evalRes.acceptanceEligible, false);
    assert.equal(evalRes.verdict, expectedVerdict);
  }

  // Non-pass forces failed return in onEnd.
  reporter.report.results[0].status = "failed";
  assert.deepEqual(reporter.onEnd({ status: "failed", duration: 5100 }), { status: "failed" });
});

test("tiered packer isolates Tier-1 triage, skips re-gzipping zip/png, records explicit omissions, and verifies ZIP EOCD", async t => {
  const f = await createMultiTierFixture(t);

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

  const dupManifest = structuredClone(manifest);
  dupManifest.entries.push(structuredClone(dupManifest.entries[0]));
  await writeFile(join(f.dir, "dup-manifest.json"), JSON.stringify(dupManifest));
  await assert.rejects(
    restoreDiagnosticEvidence(join(f.dir, "dup-manifest.json"), f.dest, join(f.dir, "dup-out"), diagIdentity, { tiers: ["tier1-triage"] }),
    /Duplicate or invalid diagnostic entry path/,
  );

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

  const existingOut = join(f.dir, "existing-out");
  await mkdir(existingOut);
  await assert.rejects(
    restoreDiagnosticEvidence(index, f.dest, existingOut, diagIdentity, { tiers: ["tier1-triage"] }),
    /EEXIST/,
  );

  await symlink(join(f.source, "case-1-fail/error-context.md"), join(f.source, "evil-link.md"));
  const symManifest = await packDiagnosticEvidence(f.source, join(f.dir, "sym-dest"), diagIdentity, { policy: "tier1-only" });
  assert.equal(symManifest.schema, diagnosticEvidenceSchema);
  assert.equal(symManifest.packComplete, false);
  assert.match(symManifest.errors.join("\n"), /Unsupported diagnostic evidence entry/);
});

test("runner argument parsing, trace-tier presets, and diagnostic identity reject invalid inputs", () => {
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

  const id = buildDiagnosticIdentity({ ...opts, head, base, runId: "55", runAttempt: "1", repository: "5gmt/mind-forever-voyaging" }, {
    mode: "group",
    selectedGroups: ["transit-desktop"],
    selectedCases: [],
    selectedIds: ["a:chromium"],
  });
  assert.equal(id.mode, "diagnostic-only");
  assert.equal(id.acceptanceEligible, false);
  assert.equal(id.scope, "transit-desktop");

  assert.throws(() => parseRunnerArgs(["--trace-tier", "bad"]), /Unknown --trace-tier/);
  assert.throws(() => parseRunnerArgs(["--pack-policy", "bad"]), /Unknown --pack-policy/);
  assert.throws(() => parseRunnerArgs(["--global-timeout-ms", "10"]), /Invalid --global-timeout-ms/);
  assert.throws(() => parseRunnerArgs(["--bad-flag"]), /Unknown runner option/);
});
