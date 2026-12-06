import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { completeReport } from "../../scripts/ci-e2e-reporter.mjs";
import { packEvidence, restoreEvidence } from "../../scripts/ci-evidence.mjs";
import { evaluateRun, fullRunTitle } from "../../scripts/ci-readiness.mjs";
import { groups } from "../../scripts/ci-e2e.mjs";
import {
  computeSelectionDigest,
  diagnosticIdentitySchema,
  diagnosticMode,
  diagnosticProvenanceFileName,
} from "../../scripts/ci-diagnostic/identity.mjs";
import {
  diagnosticReportFileName,
  diagnosticReportSchema,
  notAcceptanceReason,
} from "../../scripts/ci-diagnostic/reporter.mjs";
import {
  diagnosticStateSchema,
  maxTier1StateBytes,
  captureTier1FailureState,
  enforceTier1StateLimit,
} from "../../scripts/ci-diagnostic/state-capture.mjs";
import {
  createSingleFileZip,
  justifyOuterZipOverhead,
  screenZipEocd,
  verifyAndExtractSingleFileZip,
  verifyZipCrc,
} from "../../scripts/ci-diagnostic/zip.mjs";
import {
  buildDiagnosticUploadOutputs,
  classifyDiagnosticFiles,
  diagnosticEvidenceSchema,
  expectedIndexArtifactName,
  expectedPartArtifactName,
  finalizeDiagnosticUploads,
  packDiagnosticEvidence,
  remoteProfileLimits,
  resolveEffectiveLimits,
  restoreDiagnosticEvidence,
  restoreRemoteDiagnosticBundle,
  tierAllowedByPackPolicy,
} from "../../scripts/ci-diagnostic/evidence.mjs";

const evidenceCli = fileURLToPath(new URL("../../scripts/ci-diagnostic/evidence.mjs", import.meta.url));
const headSha = "a".repeat(40);
const baseSha = "b".repeat(40);
const otherSha = "c".repeat(40);

function sha256Hex(bufOrStr) {
  return createHash("sha256").update(bufOrStr).digest("hex");
}

function makeIdentity(overrides = {}) {
  const executionType = overrides.executionType ?? "remote";
  const selectedIds = overrides.selectedIds ?? ["case-fail:chromium"];
  const traceTier = overrides.traceTier ?? "tier1";
  const packPolicy =
    Object.hasOwn(overrides, "packPolicy")
      ? overrides.packPolicy
      : traceTier === "tier1"
        ? "tier1-only"
        : "tier1+bounded";
  return {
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
    runId: executionType === "remote" ? "555123" : "local-1700000000000-42-abcd1234",
    runAttempt: "1",
    workflowRef: executionType === "remote" ? "refs/heads/ci-diagnostic-test" : null,
    workflowPath: executionType === "remote" ? ".github/workflows/ci-diagnostic.yml" : null,
    selectorMode: "case",
    selectedIds,
    selectionCount: selectedIds.length,
    selectionDigest: computeSelectionDigest(selectedIds),
    traceTier,
    packPolicy,
    ...overrides,
  };
}

function makeReport(identity, { status = "failed", attachments = [], file = "first-review.spec.ts" } = {}) {
  const specId = identity.selectedIds[0].split(":")[0];
  const group = "remaining";
  const passed = status === "passed";
  return {
    schema: diagnosticReportSchema,
    mode: diagnosticMode,
    reportPhase: "finalized",
    acceptanceEligible: false,
    notAcceptanceReason,
    identity,
    expected: [
      {
        id: identity.selectedIds[0],
        specId,
        title: "r4 diagnostic case",
        file,
        project: "chromium",
        group,
      },
    ],
    results: [
      {
        id: identity.selectedIds[0],
        specId,
        title: "r4 diagnostic case",
        file,
        project: "chromium",
        group,
        expectedStatus: "passed",
        status,
        retry: 0,
        durationMs: 1200,
        timeoutMs: 30000,
        beforeHooksMs: 100,
        testBodyMs: 900,
        afterHooksMs: 200,
        workerCleanupMs: null,
        budgetUsagePct: 4.0,
        errors: passed ? [] : ["AssertionError: expected JA-return text to be visible"],
        attachments,
      },
    ],
    errors: [],
    playwrightStatus: passed ? "passed" : status === "timedOut" ? "timedout" : "failed",
    durationMs: 1300,
    outcomes: {
      exitStatus: passed ? 0 : 1,
      signal: null,
      refCheck: identity.executionType === "remote" ? "passed" : "not-applicable",
      refCheckError: null,
      test: passed ? "passed" : status === "timedOut" ? "timedout" : "failed",
      pack: "not-run",
      upload: "not-run",
    },
    verdict: passed ? "diagnostic-passed" : status === "timedOut" ? "diagnostic-timedout" : "diagnostic-failed",
    evaluationReasons: passed ? [] : [`Case ${identity.selectedIds[0]} status=${status}`],
  };
}

function writeSourceFile(root, relPath, content) {
  const full = join(root, relPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

function makeUploadReceipts(manifest, overrides = {}) {
  const results = {};
  for (let i = 0; i < manifest.parts.length; i++) {
    const slotKey = `part_${String(i + 1).padStart(2, "0")}`;
    const part = manifest.parts[i];
    results[slotKey] = Object.hasOwn(overrides, slotKey)
      ? overrides[slotKey]
      : {
          outcome: "success",
          outputs: {
            "artifact-id": String(7000 + i + 1),
            "artifact-digest": part.sha256,
          },
        };
  }
  return results;
}

async function buildRemoteZipsAndApi(packDir, zipsDir, manifest, identity, { partZipsOverrides = {} } = {}) {
  mkdirSync(zipsDir, { recursive: true });
  const artifacts = [];
  const runIdNum = Number(identity.runId);
  const partZips = [];

  for (const part of manifest.parts) {
    if (part.uploaded !== true) continue;
    const binPath = join(packDir, part.file);
    const zipPath = join(zipsDir, `${part.name}.zip`);
    const created = await createSingleFileZip(binPath, zipPath, part.file, { method: 0 });
    // GitHub API stores artifact digest of the outer ZIP, while upload-artifact receipt digest
    // matches the uploaded file/archive; update part.receipt.digest and API digest consistently.
    const override = partZipsOverrides[part.name] ?? {};
    const zipSha = override.zipSha256 ?? created.zipSha256;
    const zipSize = override.zipSize ?? created.zipSize;
    part.receipt.digest = zipSha;
    partZips.push({ part, created });
    artifacts.push({
      id: Number(part.receipt.artifactId),
      name: part.name,
      size_in_bytes: zipSize,
      digest: `sha256:${zipSha}`,
      expired: false,
      workflow_run: {
        id: runIdNum,
        head_sha: identity.head,
      },
    });
  }

  // Persist updated receipts into manifest before zipping the index (without index self-receipt!).
  writeFileSync(join(packDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  const indexName = expectedIndexArtifactName(identity);
  const indexZipPath = join(zipsDir, `${indexName}.zip`);
  const indexCreated = await createSingleFileZip(join(packDir, "manifest.json"), indexZipPath, "manifest.json", {
    method: 0,
  });
  artifacts.push({
    id: 99999,
    name: indexName,
    size_in_bytes: indexCreated.zipSize,
    digest: `sha256:${indexCreated.zipSha256}`,
    expired: false,
    workflow_run: {
      id: runIdNum,
      head_sha: identity.head,
    },
  });

  return {
    apiMetadata: { total_count: artifacts.length, artifacts },
    indexCreated,
    partZips,
  };
}

test("R4 producer Tier-1 remote roundtrip isolates traces, deduplicates hashed attachment copies, and verifies outer ZIP CRC/API", async t => {
  const dir = mkdtempSync(join(tmpdir(), "amfv-d2-r4-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const sourceDir = join(dir, "source");
  const packDir = join(dir, "pack");
  const zipsDir = join(dir, "zips");
  const restoredDir = join(dir, "restored");
  mkdirSync(sourceDir, { recursive: true });

  const identity = makeIdentity({ executionType: "remote", traceTier: "tier1" });
  const caseDir = "first-review-ja-return-chromium";

  const earlierPng = randomBytes(400);
  const relatedPng = randomBytes(900);
  const failPng = randomBytes(1100);
  const failJson = Buffer.from(JSON.stringify({ expectedInput: "line-678", observed: { visible: false } }) + "\n");
  const runtimeObs = Buffer.from(JSON.stringify({ checkpoints: ["first-review-success-ja-return"], stalledInput: null }) + "\n");
  const diagState = Buffer.from(
    JSON.stringify({
      schema: diagnosticStateSchema,
      truncated: false,
      captureTimedOut: false,
      availability: { domState: "available", playerFrame: "available", readingTrace: "absent" },
    }) + "\n",
  );
  const axText = Buffer.from("- Reader\n  - heading \"A Mind Forever Voyaging\"\n");
  const errorCtx = Buffer.from("# Page snapshot\n- textbox\n");
  const strayTrace = randomBytes(1200);
  const strayVideo = randomBytes(1500);

  const attachments = [
    { name: "earlier-step", path: `${caseDir}/earlier-step.json`, contentType: "application/json" },
    { name: "earlier-step", path: `${caseDir}/earlier-step.png`, contentType: "image/png" },
    { name: "first-review-success-ja-return", path: `${caseDir}/first-review-success-ja-return.json`, contentType: "application/json" },
    { name: "first-review-success-ja-return-accessibility", path: `${caseDir}/first-review-success-ja-return-accessibility.txt`, contentType: "text/plain" },
    { name: "first-review-success-ja-return", path: `${caseDir}/first-review-success-ja-return.png`, contentType: "image/png" },
    { name: "test-failed-first-review-success-ja-return", path: `${caseDir}/test-failed-first-review-success-ja-return.json`, contentType: "application/json" },
    { name: "test-failed-first-review-success-ja-return", path: `${caseDir}/test-failed-first-review-success-ja-return.png`, contentType: "image/png" },
    { name: "screenshot", path: `${caseDir}/test-failed-1.png`, contentType: "image/png" },
    { name: "error-context", path: `${caseDir}/error-context.md`, contentType: "text/markdown" },
    { name: "first-review-runtime-observations", path: `${caseDir}/first-review-runtime-observations.json`, contentType: "application/json" },
    { name: "diagnostic-state", path: `${caseDir}/diagnostic-state.json`, contentType: "application/json" },
    { name: "trace", path: `${caseDir}/trace.zip`, contentType: "application/zip" },
    { name: "video", path: `${caseDir}/video.webm`, contentType: "video/webm" },
  ];

  const report = makeReport(identity, { status: "failed", attachments });
  writeSourceFile(sourceDir, diagnosticProvenanceFileName, JSON.stringify(identity, null, 2) + "\n");
  writeSourceFile(sourceDir, diagnosticReportFileName, JSON.stringify(report, null, 2) + "\n");
  // Legacy formal files present in dir must NOT be read or treated as Tier-1.
  writeSourceFile(sourceDir, "ci-provenance.json", "{corrupt legacy trap");
  writeSourceFile(sourceDir, "ci-test-report.json", "{corrupt legacy trap");

  writeSourceFile(sourceDir, `${caseDir}/earlier-step.json`, '{"step":1}\n');
  writeSourceFile(sourceDir, `${caseDir}/earlier-step.png`, earlierPng);
  writeSourceFile(sourceDir, `${caseDir}/first-review-success-ja-return.json`, '{"step":"related"}\n');
  writeSourceFile(sourceDir, `${caseDir}/first-review-success-ja-return-accessibility.txt`, axText);
  writeSourceFile(sourceDir, `${caseDir}/first-review-success-ja-return.png`, relatedPng);
  writeSourceFile(sourceDir, `${caseDir}/test-failed-first-review-success-ja-return.json`, failJson);
  writeSourceFile(sourceDir, `${caseDir}/test-failed-first-review-success-ja-return.png`, failPng);
  writeSourceFile(sourceDir, `${caseDir}/test-failed-1.png`, failPng); // Duplicate of test-failed png
  writeSourceFile(sourceDir, `${caseDir}/error-context.md`, errorCtx);
  writeSourceFile(sourceDir, `${caseDir}/first-review-runtime-observations.json`, runtimeObs);
  writeSourceFile(sourceDir, `${caseDir}/diagnostic-state.json`, diagState);
  // Playwright hashed attachment copies
  writeSourceFile(sourceDir, `${caseDir}/attachments/${sha256Hex(failPng)}.png`, failPng);
  writeSourceFile(sourceDir, `${caseDir}/attachments/${sha256Hex(failJson)}.json`, failJson);
  writeSourceFile(sourceDir, `${caseDir}/attachments/${sha256Hex(earlierPng)}.png`, earlierPng); // Unrelated earlier copy
  // Traces / archives / videos (including adversarial filename test-failed-trace.zip)
  writeSourceFile(sourceDir, `${caseDir}/trace.zip`, strayTrace);
  writeSourceFile(sourceDir, `${caseDir}/test-failed-trace.zip`, strayTrace);
  writeSourceFile(sourceDir, `${caseDir}/attachments/${sha256Hex(strayTrace)}.zip`, strayTrace);
  writeSourceFile(sourceDir, `${caseDir}/video.webm`, strayVideo);

  const packed = await packDiagnosticEvidence(sourceDir, packDir, identity);
  assert.equal(packed.manifest.schema, diagnosticEvidenceSchema);
  assert.equal(packed.manifest.packComplete, true, packed.manifest.errors.join("\n"));
  assert.equal(packed.manifest.testComplete, false);
  assert.equal(packed.manifest.parts.length, 1);
  assert.equal(packed.manifest.parts[0].tier, "tier1-triage");
  assert.equal(packed.outputs.part_count, "1");
  assert.equal(packed.outputs.upload_allowed, "true");
  assert.ok(!/[*?[\]]/.test(packed.outputs.part_01_path));
  assert.equal(packed.outputs.part_01_file, `${packed.manifest.parts[0].name}.bin`);
  assert.equal(packed.outputs.part_02_name, "");
  assert.throws(
    () => buildDiagnosticUploadOutputs(join(dir, "glob-*"), packed.manifest),
    /Glob characters forbidden/,
  );

  // Zero traces/videos in Tier-1, hashed copies deduplicated and included.
  const packedPaths = new Set(packed.manifest.entries.map(e => e.path));
  for (const expectedTier1 of [
    diagnosticProvenanceFileName,
    diagnosticReportFileName,
    `${caseDir}/test-failed-first-review-success-ja-return.json`,
    `${caseDir}/test-failed-first-review-success-ja-return.png`,
    `${caseDir}/test-failed-1.png`,
    `${caseDir}/error-context.md`,
    `${caseDir}/first-review-runtime-observations.json`,
    `${caseDir}/first-review-success-ja-return-accessibility.txt`,
    `${caseDir}/first-review-success-ja-return.json`,
    `${caseDir}/first-review-success-ja-return.png`,
    `${caseDir}/diagnostic-state.json`,
    `${caseDir}/attachments/${sha256Hex(failPng)}.png`,
    `${caseDir}/attachments/${sha256Hex(failJson)}.json`,
  ]) {
    assert.ok(packedPaths.has(expectedTier1), `Missing Tier-1 path: ${expectedTier1}`);
  }
  for (const excludedPath of [
    `${caseDir}/trace.zip`,
    `${caseDir}/test-failed-trace.zip`,
    `${caseDir}/attachments/${sha256Hex(strayTrace)}.zip`,
    `${caseDir}/video.webm`,
    `${caseDir}/earlier-step.png`,
    `${caseDir}/earlier-step.json`,
    `${caseDir}/attachments/${sha256Hex(earlierPng)}.png`,
    "ci-provenance.json",
    "ci-test-report.json",
  ]) {
    assert.ok(!packedPaths.has(excludedPath), `Unexpected file in Tier-1: ${excludedPath}`);
    const omittedEntry = packed.manifest.omitted.find(o => o.path === excludedPath);
    assert.equal(omittedEntry?.reason, "omitted-by-policy", `Expected omitted-by-policy for ${excludedPath}`);
  }
  assert.ok(packed.manifest.totals.uniquePackedFiles < packed.manifest.totals.packedFiles);

  // Finalize uploads preserving original test failure (exit ok=false, uploadComplete=true).
  const receipts = makeUploadReceipts(packed.manifest);
  const finalized = await finalizeDiagnosticUploads(packDir, receipts, {
    expectedIdentity: identity,
    browserOutcome: "failure",
  });
  assert.equal(finalized.ok, false);
  assert.equal(finalized.manifest.uploadComplete, true);
  assert.equal(finalized.manifest.testComplete, false);
  assert.equal(finalized.manifest.indexArtifact.receiptEmbedded, false);

  const { apiMetadata, indexCreated, partZips } = await buildRemoteZipsAndApi(
    packDir,
    zipsDir,
    finalized.manifest,
    identity,
  );
  assert.ok(indexCreated.overheadBytes < remoteProfileLimits.maxOuterZipOverheadPerArtifactBytes);
  assert.ok(partZips[0].created.overheadBytes < remoteProfileLimits.maxOuterZipOverheadPerArtifactBytes);

  const restored = await restoreRemoteDiagnosticBundle({
    zipsDir,
    apiMetadata,
    outputDir: restoredDir,
    expectedIdentity: identity,
  });
  assert.equal(restored.diagnosticOnly, true);
  assert.equal(restored.acceptanceEligible, false);
  assert.equal(restored.fullInventoryVerified, false);
  assert.equal(restored.partial, true); // Because omitted-by-policy entries exist
  assert.equal(restored.zipVerification.fullCrcVerified, true);
  assert.equal(restored.bundleStatus.verdict, "diagnostic-failed");
  assert.equal(restored.files, packed.manifest.entries.length);

  for (const relPath of packedPaths) {
    assert.deepEqual(readFileSync(join(restoredDir, relPath)), readFileSync(join(sourceDir, relPath)));
  }
});

test("4-tier classifier and single-choice traceTier/packPolicy enforce exact policy boundaries and reject tier smuggling", async t => {
  const dir = mkdtempSync(join(tmpdir(), "amfv-d2-4tier-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const traceLiteZip = join(dir, "trace-source.zip");
  const traceInput = join(dir, "trace-data.txt");
  writeFileSync(traceInput, '{"action":"click"}\n');
  await createSingleFileZip(traceInput, traceLiteZip, "trace.json", { method: 8 });
  const traceZipBytes = readFileSync(traceLiteZip);

  const buildFourTierSource = (subDir, identity) => {
    const src = join(dir, subDir);
    mkdirSync(src, { recursive: true });
    const report = makeReport(identity, {
      status: "failed",
      attachments: [
        { name: "error-context", path: "case-fail/error-context.md", contentType: "text/markdown" },
        { name: "trace", path: "case-fail/trace.zip", contentType: "application/zip" },
      ],
    });
    writeSourceFile(src, diagnosticProvenanceFileName, JSON.stringify(identity));
    writeSourceFile(src, diagnosticReportFileName, JSON.stringify(report));
    writeSourceFile(src, "case-fail/error-context.md", "err\n");
    writeSourceFile(src, "case-fail/trace.zip", traceZipBytes); // tier2 under tier2-lite/screens, tier3 under tier1
    writeSourceFile(src, "case-fail/trace-full.zip", traceZipBytes); // always tier3-full-trace
    writeSourceFile(src, "case-fail/video.webm", randomBytes(128)); // always tier3-full-trace
    writeSourceFile(src, "case-fail/early-other.png", randomBytes(128)); // other-attachments
    writeSourceFile(src, "case-pass/unrelated-pass.png", randomBytes(128)); // other-attachments
    return { src, report };
  };

  for (const [tier, expectedPacked, expectedOmittedTiers] of [
    ["tier1", ["tier1-triage"], ["tier2-bounded-trace", "tier3-full-trace", "other-attachments"]],
    ["tier2-lite", ["tier1-triage", "tier2-bounded-trace"], ["tier3-full-trace", "other-attachments"]],
    ["tier2-screens", ["tier1-triage", "tier2-bounded-trace"], ["tier3-full-trace", "other-attachments"]],
  ]) {
    const id = makeIdentity({ executionType: "local", traceTier: tier });
    const { src, report } = buildFourTierSource(`src-${tier}`, id);
    const classified = classifyDiagnosticFiles(
      [
        { path: diagnosticProvenanceFileName, size: 10, sha256: "1".repeat(64) },
        { path: diagnosticReportFileName, size: 10, sha256: "2".repeat(64) },
        { path: "case-fail/error-context.md", size: 4, sha256: "3".repeat(64) },
        { path: "case-fail/trace.zip", size: traceZipBytes.length, sha256: sha256Hex(traceZipBytes) },
        { path: "case-fail/trace-full.zip", size: traceZipBytes.length, sha256: sha256Hex(traceZipBytes) },
        { path: "case-fail/video.webm", size: 128, sha256: "4".repeat(64) },
        { path: "case-fail/early-other.png", size: 128, sha256: "5".repeat(64) },
        { path: "case-pass/unrelated-pass.png", size: 128, sha256: "6".repeat(64) },
      ],
      report,
      id,
    );
    const presentTiers = new Set(classified.map(c => c.tier));
    if (tier !== "tier1") {
      assert.equal(presentTiers.size, 4, `Expected all 4 non-empty tiers under ${tier}`);
    } else {
      assert.ok(presentTiers.has("tier1-triage") && presentTiers.has("tier3-full-trace") && presentTiers.has("other-attachments"));
    }

    const dest = join(dir, `pack-${tier}`);
    const packed = await packDiagnosticEvidence(src, dest, id);
    assert.equal(packed.manifest.packComplete, true, packed.manifest.errors.join("\n"));
    const packedTiers = new Set(packed.manifest.parts.map(p => p.tier));
    assert.deepEqual([...packedTiers].sort(), [...expectedPacked].sort());
    for (const part of packed.manifest.parts) {
      // Parts never mix tiers.
      const partEntries = packed.manifest.entries.filter(e =>
        packed.manifest.objects.find(o => o.id === e.object).slices.some(s => s.part === part.name),
      );
      assert.ok(partEntries.every(e => e.tier === part.tier));
    }
    if (tier !== "tier1") {
      assert.equal(packed.manifest.eocdScreening.length, 1);
      assert.equal(packed.manifest.eocdScreening[0].screeningOnly, true);
      assert.equal(packed.manifest.eocdScreening[0].fullCrcVerified, false);
      assert.equal(packed.manifest.eocdScreening[0].validEocd, true);
    }
    for (const omTier of expectedOmittedTiers) {
      if (omTier === "tier2-bounded-trace" && tier === "tier1") continue;
      assert.ok(packed.manifest.omitted.some(o => o.tier === omTier && o.reason === "omitted-by-policy"));
    }
  }

  // Independent packPolicy or unsupported tiers must be rejected.
  const localId = makeIdentity({ executionType: "local", traceTier: "tier1" });
  const { src: dummySrc } = buildFourTierSource("src-reject", localId);
  await assert.rejects(
    packDiagnosticEvidence(dummySrc, join(dir, "bad-policy-opt"), localId, { packPolicy: "tier1+bounded" }),
    /Cannot specify independent packPolicy/,
  );
  assert.throws(() => tierAllowedByPackPolicy("tier1-triage", "all"), /Unsupported diagnostic packPolicy/);
  assert.throws(() => tierAllowedByPackPolicy("tier1-triage", "tier3-full"), /Unsupported diagnostic packPolicy/);

  // Tampering manifest to smuggle tier2 entry into tier1-only run must fail restore.
  const tier2Id = makeIdentity({ executionType: "local", traceTier: "tier2-lite" });
  const tier2Pack = join(dir, "pack-tier2-lite");
  const tier2Manifest = JSON.parse(readFileSync(join(tier2Pack, "manifest.json"), "utf8"));
  tier2Manifest.identity.traceTier = "tier1";
  tier2Manifest.identity.packPolicy = "tier1-only";
  writeFileSync(join(tier2Pack, "manifest.json"), JSON.stringify(tier2Manifest));
  await assert.rejects(
    restoreDiagnosticEvidence({
      indexPath: join(tier2Pack, "manifest.json"),
      partsDir: tier2Pack,
      outputDir: join(dir, "smuggled-out-1"),
      expectedIdentity: { ...tier2Id, traceTier: "tier1", packPolicy: "tier1-only" },
      allowLocalUnuploaded: true,
    }),
    /traceTier\/policy/,
  );
  tier2Manifest.traceTier = "tier1";
  tier2Manifest.policy = "tier1-only";
  writeFileSync(join(tier2Pack, "manifest.json"), JSON.stringify(tier2Manifest));
  await assert.rejects(
    restoreDiagnosticEvidence({
      indexPath: join(tier2Pack, "manifest.json"),
      partsDir: tier2Pack,
      outputDir: join(dir, "smuggled-out-2"),
      expectedIdentity: { ...tier2Id, traceTier: "tier1", packPolicy: "tier1-only" },
      allowLocalUnuploaded: true,
    }),
    /Forbidden entry tier/,
  );
});

test("shrunk incompressible fixtures enforce Tier-1/total/reserved budgets, 3-part vs 4-part boundary, outer ZIP overhead justification, and index/receipt growth", async t => {
  const dir = mkdtempSync(join(tmpdir(), "amfv-d2-budget-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  assert.throws(() => resolveEffectiveLimits({ maxParts: 4 }), /Invalid maxParts/);
  assert.throws(() => resolveEffectiveLimits({ maxTier1PayloadBytes: remoteProfileLimits.maxTier1PayloadBytes + 1 }));
  assert.throws(() => resolveEffectiveLimits({ maxTotalPayloadBytes: remoteProfileLimits.maxTotalPayloadBytes + 1 }));
  assert.throws(() => resolveEffectiveLimits({ maxFinalIndexBytes: remoteProfileLimits.maxFinalIndexBytes + 1 }));
  assert.throws(() => resolveEffectiveLimits({ maxReservedTransportBytes: 5000, maxActualZipTotalBytes: 5000 }));

  // Overhead justification checks (APPNOTE format-derived single-file STORE bound <= 262,594 B < 1 MiB).
  const okOh = justifyOuterZipOverhead("diag-1-1-deadbeef-triage-01.bin", 16 * 1024 * 1024, { compressionLevel: 0 });
  assert.equal(okOh.justified, true);
  assert.ok(okOh.upperBoundBytes <= 262_594 && okOh.upperBoundBytes > 262_000);
  assert.equal(okOh.derivation.pinnedProducerConstraints.compressionLevel, 0);
  assert.equal(okOh.derivation.pinnedProducerConstraints.zip64ExtensibleDataBytes, 0);
  const badCompressionOh = justifyOuterZipOverhead("diag-1-1-deadbeef-triage-01.bin", 1024, { compressionLevel: 6 });
  assert.equal(badCompressionOh.justified, false);
  const badExtOh = justifyOuterZipOverhead("diag-1-1-deadbeef-triage-01.bin", 1024, { zip64ExtensibleDataBytes: 12 });
  assert.equal(badExtOh.justified, false);
  const tightOh = justifyOuterZipOverhead("diag-1-1-deadbeef-triage-01.bin", 1024, { maxOverheadBytes: 256_000 });
  assert.equal(tightOh.justified, false);
  assert.throws(() => justifyOuterZipOverhead("../evil.bin", 10), /Unsafe/);

  // 1) Tier-1 budget exhaustion with small incompressible PNG preserves core metadata in part_01.
  const idRemote = makeIdentity({ executionType: "remote", traceTier: "tier1" });
  const srcTier1Over = join(dir, "src-t1-over");
  mkdirSync(srcTier1Over, { recursive: true });
  writeSourceFile(srcTier1Over, diagnosticProvenanceFileName, JSON.stringify(idRemote));
  writeSourceFile(
    srcTier1Over,
    diagnosticReportFileName,
    JSON.stringify(makeReport(idRemote, { status: "failed", attachments: [{ path: "c/missing.png", name: "missing", contentType: "image/png" }] })),
  );
  writeSourceFile(srcTier1Over, "c/error-context.md", "context\n");
  writeSourceFile(srcTier1Over, "c/test-failed-big.png", randomBytes(4500));

  const packTier1Over = join(dir, "pack-t1-over");
  const resTier1Over = await packDiagnosticEvidence(srcTier1Over, packTier1Over, idRemote, {
    limits: { maxTier1PayloadBytes: 3000, maxTotalPayloadBytes: 20000 },
  });
  assert.equal(resTier1Over.manifest.packComplete, false);
  assert.equal(resTier1Over.manifest.budgetExceeded, true);
  assert.ok(resTier1Over.manifest.omitted.some(o => o.path === "c/test-failed-big.png" && o.reason === "truncated-budget"));
  assert.ok(resTier1Over.manifest.missing.some(m => m.path === "c/missing.png" && m.reason === "missing-on-disk"));
  assert.ok(resTier1Over.manifest.entries.some(e => e.path === "c/error-context.md"));

  // 2) Reserved transport < maxActualZipTotalBytes failure even when payload alone fits maxTotalPayloadBytes.
  const srcReserved = join(dir, "src-reserved");
  mkdirSync(srcReserved, { recursive: true });
  writeSourceFile(srcReserved, diagnosticProvenanceFileName, JSON.stringify(idRemote));
  writeSourceFile(srcReserved, diagnosticReportFileName, JSON.stringify(makeReport(idRemote, { status: "failed" })));
  writeSourceFile(srcReserved, "c/test-failed-1.png", randomBytes(2000));
  const resReserved = await packDiagnosticEvidence(srcReserved, join(dir, "pack-reserved"), idRemote, {
    limits: {
      maxTotalPayloadBytes: 20000,
      maxTier1PayloadBytes: 20000,
      maxFinalIndexBytes: 8192,
      maxOuterZipOverheadPerArtifactBytes: 300 * 1024,
      maxReservedTransportBytes: 615_000, // 2000+payloadHeader + 8192 + 2*307200 > 615_000!
      maxActualZipTotalBytes: 620_000,
    },
  });
  assert.equal(resReserved.manifest.packComplete, false);
  assert.equal(resReserved.manifest.budgetExceeded, true);
  assert.equal(resReserved.manifest.uploadAllowed, false);

  // 3) 3-part boundary PASS vs 4-part rejection (with intact Tier-1 salvage).
  const idLocalTier2 = makeIdentity({ executionType: "local", traceTier: "tier2-lite" });
  const srcThreeParts = join(dir, "src-3parts");
  mkdirSync(srcThreeParts, { recursive: true });
  writeSourceFile(srcThreeParts, diagnosticProvenanceFileName, JSON.stringify(idLocalTier2));
  writeSourceFile(srcThreeParts, diagnosticReportFileName, JSON.stringify(makeReport(idLocalTier2, { status: "failed" })));
  writeSourceFile(srcThreeParts, "c/error-context.md", "small context\n");

  // Create valid incompressible-payload STORE ZIP for trace-lite.zip (3000 bytes -> spans 2 parts at maxPartBytes=2500).
  const rawTraceBlob = join(dir, "raw-trace-3k.bin");
  writeFileSync(rawTraceBlob, randomBytes(2900));
  const trace3kZip = join(srcThreeParts, "c/trace-lite.zip");
  mkdirSync(dirname(trace3kZip), { recursive: true });
  await createSingleFileZip(rawTraceBlob, trace3kZip, "trace.bin", { method: 0 });

  const threePartLimits = {
    maxParts: 3,
    maxPartBytes: 2500,
    maxTier1PayloadBytes: 2500,
    maxTotalPayloadBytes: 7500,
    maxFinalIndexBytes: 16384,
    maxOuterZipOverheadPerArtifactBytes: 300 * 1024,
    maxReservedTransportBytes: 1_500_000,
    maxActualZipTotalBytes: 1_600_000,
  };
  const packedThree = await packDiagnosticEvidence(srcThreeParts, join(dir, "pack-3parts"), idLocalTier2, {
    limits: threePartLimits,
  });
  assert.equal(packedThree.manifest.packComplete, true, packedThree.manifest.errors.join("\n"));
  assert.equal(packedThree.manifest.parts.length, 3);
  assert.deepEqual(
    packedThree.manifest.parts.map(p => p.tier),
    ["tier1-triage", "tier2-bounded-trace", "tier2-bounded-trace"],
  );
  assert.equal(packedThree.outputs.part_03_tier, "tier2-bounded-trace");

  // Now push Tier-2 trace slightly larger so it requires a 4th part -> MUST reject cleanly and keep part_01 Tier-1 intact!
  const srcFourParts = join(dir, "src-4parts");
  mkdirSync(srcFourParts, { recursive: true });
  writeSourceFile(srcFourParts, diagnosticProvenanceFileName, JSON.stringify(idLocalTier2));
  writeSourceFile(srcFourParts, diagnosticReportFileName, JSON.stringify(makeReport(idLocalTier2, { status: "failed" })));
  writeSourceFile(srcFourParts, "c/error-context.md", "small context\n");
  const rawTrace5k = join(dir, "raw-trace-5k.bin");
  writeFileSync(rawTrace5k, randomBytes(4800));
  mkdirSync(join(srcFourParts, "c"), { recursive: true });
  await createSingleFileZip(rawTrace5k, join(srcFourParts, "c/trace-lite.zip"), "trace.bin", { method: 0 });

  const packedFour = await packDiagnosticEvidence(srcFourParts, join(dir, "pack-4parts"), idLocalTier2, {
    limits: threePartLimits,
  });
  assert.equal(packedFour.manifest.packComplete, false);
  assert.equal(packedFour.manifest.budgetExceeded, true);
  assert.equal(packedFour.manifest.parts.length, 1); // Only Tier-1 part_01; overflowing Tier-2 trace not half-written.
  assert.ok(packedFour.manifest.omitted.some(o => o.path === "c/trace-lite.zip" && o.reason === "truncated-budget"));

  const salvageTier1 = await restoreDiagnosticEvidence({
    indexPath: join(dir, "pack-4parts/manifest.json"),
    partsDir: join(dir, "pack-4parts"),
    outputDir: join(dir, "salvaged-from-4part-overflow"),
    expectedIdentity: idLocalTier2,
    tiers: ["tier1-triage"],
    allowLocalUnuploaded: true,
    limits: threePartLimits,
  });
  assert.equal(salvageTier1.partial, true);
  assert.equal(salvageTier1.unselectedIncomplete, true);
  assert.equal(readFileSync(join(dir, "salvaged-from-4part-overflow/c/error-context.md"), "utf8"), "small context\n");

  // 4) Index receipt headroom reservation + post-receipt finalize overflow handling.
  const srcIdx = join(dir, "src-idx");
  mkdirSync(srcIdx, { recursive: true });
  writeSourceFile(srcIdx, diagnosticProvenanceFileName, JSON.stringify(idLocalTier2));
  writeSourceFile(srcIdx, diagnosticReportFileName, JSON.stringify(makeReport(idLocalTier2, { status: "failed" })));
  writeSourceFile(srcIdx, "c/error-context.md", "ok\n");
  const baselinePack = await packDiagnosticEvidence(srcIdx, join(dir, "pack-idx-measure"), idLocalTier2);
  const actualManifestBytes = Buffer.byteLength(readFileSync(baselinePack.indexPath, "utf8"), "utf8");

  // Trigger pre-upload headroom overflow (limit slightly above manifest bytes, so subtracting headroom overflows!).
  const headroomPack = await packDiagnosticEvidence(srcIdx, join(dir, "pack-idx-headroom"), idLocalTier2, {
    limits: { maxFinalIndexBytes: actualManifestBytes + 64 },
  });
  assert.equal(headroomPack.manifest.packComplete, false);
  assert.equal(headroomPack.manifest.indexTruncated, true);

  // Trigger post-receipt finalize index overflow: pack succeeds with enough headroom for normal manifest,
  // then finalize fails upload -> error text pushes index over maxFinalIndexBytes while remaining upload-safe/bounded!
  const tightFinalizeLimit = actualManifestBytes + 1200;
  const finalizePackDir = join(dir, "pack-idx-finalize");
  const okForPack = await packDiagnosticEvidence(srcIdx, finalizePackDir, idLocalTier2, {
    limits: { maxFinalIndexBytes: tightFinalizeLimit },
  });
  assert.equal(okForPack.manifest.packComplete, true);
  const finalizeOverflow = await finalizeDiagnosticUploads(
    finalizePackDir,
    { part_01: { outcome: "failure" } },
    {
      expectedIdentity: idLocalTier2,
      limits: { maxFinalIndexBytes: tightFinalizeLimit },
      browserOutcome: "failure",
    },
  );
  assert.equal(finalizeOverflow.ok, false);
  assert.equal(finalizeOverflow.manifest.uploadComplete, false);
  assert.ok(finalizeOverflow.indexBytes <= tightFinalizeLimit);
});

test("Tier-1 standalone salvage succeeds after later part upload failure while preserving test and upload failures", async t => {
  const dir = mkdtempSync(join(tmpdir(), "amfv-d2-salvage-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  // Case A: Remote single-case tier1 split across part_01 (core triage) and part_02 (large screenshot);
  // part_02 upload fails -> full restore rejects, --path Tier-1 core restore via ZIP+API succeeds!
  const remoteId = makeIdentity({ executionType: "remote", traceTier: "tier1" });
  const srcRemote = join(dir, "src-remote");
  mkdirSync(srcRemote, { recursive: true });
  writeSourceFile(srcRemote, diagnosticProvenanceFileName, JSON.stringify(remoteId));
  writeSourceFile(srcRemote, diagnosticReportFileName, JSON.stringify(makeReport(remoteId, { status: "failed" })));
  writeSourceFile(srcRemote, "c/error-context.md", "critical triage context\n");
  writeSourceFile(srcRemote, "c/test-failed-1.png", randomBytes(2000));

  const remoteLimits = {
    maxParts: 3,
    maxPartBytes: 3000,
    maxTier1PayloadBytes: 12000,
    maxTotalPayloadBytes: 12000,
    maxFinalIndexBytes: 16384,
    maxOuterZipOverheadPerArtifactBytes: 300 * 1024,
    maxReservedTransportBytes: 1_500_000,
    maxActualZipTotalBytes: 1_600_000,
  };
  const packRemote = join(dir, "pack-remote");
  const packedRemote = await packDiagnosticEvidence(srcRemote, packRemote, remoteId, { limits: remoteLimits });
  assert.equal(packedRemote.manifest.parts.length, 2);

  // Reject unexpected part_03 / part_04 upload slots or malformed receipts first.
  await assert.rejects(
    finalizeDiagnosticUploads(
      packRemote,
      { ...makeUploadReceipts(packedRemote.manifest), part_04: { outcome: "success" } },
      { expectedIdentity: remoteId, limits: remoteLimits, browserOutcome: "failure" },
    ),
    /Unexpected uploaded slot/,
  );

  // Simulate part_01 uploaded, part_02 failed upload.
  const partialReceipts = makeUploadReceipts(packedRemote.manifest, { part_02: { outcome: "failure" } });
  const finalizedRemote = await finalizeDiagnosticUploads(packRemote, partialReceipts, {
    expectedIdentity: remoteId,
    limits: remoteLimits,
    browserOutcome: "failure",
  });
  assert.equal(finalizedRemote.ok, false);
  assert.equal(finalizedRemote.manifest.uploadComplete, false);
  assert.equal(finalizedRemote.manifest.parts[0].uploaded, true);
  assert.equal(finalizedRemote.manifest.parts[1].uploaded, false);
  assert.equal(finalizedRemote.manifest.testComplete, false);

  const zipsDir = join(dir, "zips-remote");
  const { apiMetadata } = await buildRemoteZipsAndApi(packRemote, zipsDir, finalizedRemote.manifest, remoteId);

  // Full remote restore must fail because part_02 failed upload.
  await assert.rejects(
    restoreRemoteDiagnosticBundle({
      zipsDir,
      apiMetadata,
      outputDir: join(dir, "remote-full-should-fail"),
      expectedIdentity: remoteId,
      limits: remoteLimits,
    }),
    /upload is incomplete|was not uploaded/,
  );

  // Selective Tier-1 core --path restore must succeed with real ZIP CRC + API metadata + partial flags!
  const salvagedPaths = [diagnosticProvenanceFileName, diagnosticReportFileName, "c/error-context.md"];
  const remoteOut = join(dir, "remote-salvaged");
  const salvaged = await restoreRemoteDiagnosticBundle({
    zipsDir,
    apiMetadata,
    outputDir: remoteOut,
    expectedIdentity: remoteId,
    paths: salvagedPaths,
    limits: remoteLimits,
  });
  assert.equal(salvaged.diagnosticOnly, true);
  assert.equal(salvaged.acceptanceEligible, false);
  assert.equal(salvaged.fullInventoryVerified, false);
  assert.equal(salvaged.partial, true);
  assert.equal(salvaged.unselectedIncomplete, true);
  assert.equal(salvaged.metadataVerification.status, "verified");
  assert.equal(salvaged.bundleStatus.uploadComplete, false);
  assert.equal(salvaged.bundleStatus.testComplete, false);
  assert.equal(salvaged.bundleStatus.verdict, "diagnostic-failed");
  assert.equal(readFileSync(join(remoteOut, "c/error-context.md"), "utf8"), "critical triage context\n");

  // Case B: Local tier2-lite where part_01 (tier1) succeeds and part_02 (tier2) fails upload -> --tier tier1-triage succeeds!
  const localId = makeIdentity({ executionType: "local", traceTier: "tier2-lite" });
  const srcLocal = join(dir, "src-local");
  mkdirSync(srcLocal, { recursive: true });
  writeSourceFile(srcLocal, diagnosticProvenanceFileName, JSON.stringify(localId));
  writeSourceFile(srcLocal, diagnosticReportFileName, JSON.stringify(makeReport(localId, { status: "failed" })));
  writeSourceFile(srcLocal, "c/error-context.md", "local tier1\n");
  const rawTrace = join(dir, "raw-trace.txt");
  writeFileSync(rawTrace, "trace event\n");
  mkdirSync(join(srcLocal, "c"), { recursive: true });
  await createSingleFileZip(rawTrace, join(srcLocal, "c/trace-lite.zip"), "trace.txt", { method: 0 });

  const packLocal = join(dir, "pack-local");
  const packedLocal = await packDiagnosticEvidence(srcLocal, packLocal, localId);
  assert.equal(packedLocal.manifest.parts.length, 2);
  const localFinalized = await finalizeDiagnosticUploads(
    packLocal,
    makeUploadReceipts(packedLocal.manifest, { part_02: { outcome: "skipped" } }),
    { expectedIdentity: localId, browserOutcome: "failure" },
  );
  assert.equal(localFinalized.ok, false);
  assert.equal(localFinalized.manifest.uploadComplete, false);

  const localTier1Out = join(dir, "local-tier1-salvaged");
  const localTier1Res = await restoreDiagnosticEvidence({
    indexPath: join(packLocal, "manifest.json"),
    partsDir: packLocal,
    outputDir: localTier1Out,
    expectedIdentity: localId,
    tiers: ["tier1-triage"],
  });
  assert.equal(localTier1Res.partial, true);
  assert.equal(localTier1Res.unselectedIncomplete, true);
  assert.equal(readFileSync(join(localTier1Out, "c/error-context.md"), "utf8"), "local tier1\n");
  await assert.rejects(
    restoreDiagnosticEvidence({
      indexPath: join(packLocal, "manifest.json"),
      partsDir: packLocal,
      outputDir: join(dir, "local-tier2-fail"),
      expectedIdentity: localId,
      tiers: ["tier2-bounded-trace"],
    }),
    /was not uploaded/,
  );
});

test("EOCD screening vs real CRC-32 verification, ZIP validation, remote anti-bypass, API metadata, path traversal/symlinks, and clean output on failure", async t => {
  const dir = mkdtempSync(join(tmpdir(), "amfv-d2-security-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  // 1) EOCD screening passes on a valid-EOCD ZIP whose payload has 1-bit corruption, while real CRC-32 rejects BOTH STORE & DEFLATE.
  const rawPayload = join(dir, "payload.txt");
  writeFileSync(rawPayload, "A".repeat(256));
  for (const method of [0, 8]) {
    const cleanZip = join(dir, `clean-${method}.zip`);
    const created = await createSingleFileZip(rawPayload, cleanZip, "payload.txt", { method });
    const cleanScreen = await screenZipEocd(cleanZip);
    assert.equal(cleanScreen.screeningOnly, true);
    assert.equal(cleanScreen.fullCrcVerified, false);
    assert.equal(cleanScreen.validEocd, true);
    const cleanCrc = await verifyZipCrc(cleanZip);
    assert.equal(cleanCrc.fullCrcVerified, true);
    assert.equal(cleanCrc.screeningOnly, false);

    // Flip 1 byte inside compressed/stored payload area without altering EOCD or headers.
    const corruptedBytes = Buffer.from(readFileSync(cleanZip));
    const payloadOffset = 30 + "payload.txt".length + Math.min(4, Math.floor(created.compressedSize / 2));
    corruptedBytes[payloadOffset] ^= 0xff;
    const corruptZip = join(dir, `corrupt-${method}.zip`);
    writeFileSync(corruptZip, corruptedBytes);

    const corruptScreen = await screenZipEocd(corruptZip);
    assert.equal(corruptScreen.screeningOnly, true);
    assert.equal(corruptScreen.fullCrcVerified, false);
    assert.equal(corruptScreen.validEocd, true);
    await assert.rejects(verifyZipCrc(corruptZip));
    await assert.rejects(
      verifyAndExtractSingleFileZip(corruptZip, join(dir, `extracted-${method}.txt`), {
        expectedFileName: "payload.txt",
      }),
    );
  }

  // 2) Build intact remote bundle and test tampering/spoofing/API/EOCD-vs-CRC rejections.
  const remoteId = makeIdentity({ executionType: "remote", traceTier: "tier1" });
  const src = join(dir, "src");
  mkdirSync(src, { recursive: true });
  writeSourceFile(src, diagnosticProvenanceFileName, JSON.stringify(remoteId));
  writeSourceFile(src, diagnosticReportFileName, JSON.stringify(makeReport(remoteId, { status: "passed" })));
  writeSourceFile(src, "c/triage.txt", "diagnostic triage line\n");

  const packDir = join(dir, "pack");
  const packed = await packDiagnosticEvidence(src, packDir, remoteId);
  const finalized = await finalizeDiagnosticUploads(packDir, makeUploadReceipts(packed.manifest), {
    expectedIdentity: remoteId,
    browserOutcome: "success",
  });
  assert.equal(finalized.ok, true);

  const zipsDir = join(dir, "zips");
  const { apiMetadata } = await buildRemoteZipsAndApi(packDir, zipsDir, finalized.manifest, remoteId);

  // Remote local-bypass forbidden!
  await assert.rejects(
    restoreDiagnosticEvidence({
      indexPath: join(packDir, "manifest.json"),
      partsDir: packDir,
      outputDir: join(dir, "bypass-1"),
      expectedIdentity: remoteId,
      allowLocalUnuploaded: true,
    }),
    /forbids allowLocalUnuploaded/,
  );
  await assert.rejects(
    restoreDiagnosticEvidence({
      indexPath: join(packDir, "manifest.json"),
      partsDir: packDir,
      outputDir: join(dir, "bypass-2"),
      expectedIdentity: remoteId,
    }),
    /requires zipsDir and external apiMetadata/,
  );

  // Flip executionType in manifest to local against remote expectedIdentity -> reject.
  const spoofManifest = structuredClone(finalized.manifest);
  spoofManifest.identity.executionType = "local";
  spoofManifest.identity.runId = "local-123";
  spoofManifest.identity.workflowRef = null;
  spoofManifest.identity.workflowPath = null;
  writeFileSync(join(dir, "spoof-manifest.json"), JSON.stringify(spoofManifest));
  await assert.rejects(
    restoreDiagnosticEvidence({
      indexPath: join(dir, "spoof-manifest.json"),
      partsDir: packDir,
      outputDir: join(dir, "spoof-out"),
      expectedIdentity: remoteId,
    }),
    /requires zipsDir and external apiMetadata/,
  );
  // Even if someone passes a local expectedIdentity to restore a remote part .bin, part header rejects!
  const fakeLocalId = makeIdentity({ executionType: "local", traceTier: "tier1" });
  await assert.rejects(
    restoreDiagnosticEvidence({
      indexPath: join(dir, "spoof-manifest.json"),
      partsDir: packDir,
      outputDir: join(dir, "spoof-local-out"),
      expectedIdentity: fakeLocalId,
      allowLocalUnuploaded: true,
    }),
    /Identity mismatch|Part header identity mismatch/,
  );

  // Corrupt payload inside part ZIP (valid EOCD, wrong CRC) while updating API size/digest to prove real CRC catches it!
  const partName = finalized.manifest.parts[0].name;
  const partZipFile = join(zipsDir, `${partName}.zip`);
  const originalZipBuf = readFileSync(partZipFile);
  const corruptPartZipBuf = Buffer.from(originalZipBuf);
  const storedPayloadOffset = 30 + `${partName}.bin`.length + 10;
  corruptPartZipBuf[storedPayloadOffset] ^= 0x01; // Flip 1 bit inside stored .bin data without altering headers/EOCD!
  const badZipsDir = join(dir, "bad-crc-zips");
  mkdirSync(badZipsDir, { recursive: true });
  writeFileSync(join(badZipsDir, `${partName}.zip`), corruptPartZipBuf);
  const indexZipName = expectedIndexArtifactName(remoteId);
  writeFileSync(join(badZipsDir, `${indexZipName}.zip`), readFileSync(join(zipsDir, `${indexZipName}.zip`)));

  const badCrcApi = structuredClone(apiMetadata);
  badCrcApi.artifacts[0].digest = `sha256:${sha256Hex(corruptPartZipBuf)}`;
  const spoofedManifestWithBadDigest = structuredClone(finalized.manifest);
  spoofedManifestWithBadDigest.parts[0].receipt.digest = sha256Hex(corruptPartZipBuf);
  const badIdxTmp = join(dir, "bad-crc-manifest.json");
  writeFileSync(badIdxTmp, JSON.stringify(spoofedManifestWithBadDigest));
  rmSync(join(badZipsDir, `${indexZipName}.zip`));
  const badIdxZip = await createSingleFileZip(badIdxTmp, join(badZipsDir, `${indexZipName}.zip`), "manifest.json");
  badCrcApi.artifacts[1].digest = `sha256:${badIdxZip.zipSha256}`;
  badCrcApi.artifacts[1].size_in_bytes = badIdxZip.zipSize;

  assert.equal((await screenZipEocd(join(badZipsDir, `${partName}.zip`))).validEocd, true);
  await assert.rejects(
    restoreRemoteDiagnosticBundle({
      zipsDir: badZipsDir,
      apiMetadata: badCrcApi,
      outputDir: join(dir, "bad-crc-restore"),
      expectedIdentity: remoteId,
    }),
    /CRC-32 mismatch/,
  );
  assert.equal(lstatSync(join(dir, "bad-crc-restore"), { throwIfNoEntry: false }), undefined);

  // API metadata rejections: wrong runId, wrong head_sha, missing head_sha, wrong digest, expired, missing index.
  for (const mutateApi of [
    a => { a.artifacts[0].workflow_run.id = 999999; },
    a => { a.artifacts[0].workflow_run.head_sha = otherSha; },
    a => { delete a.artifacts[0].workflow_run.head_sha; },
    a => { a.artifacts[0].digest = `sha256:${"0".repeat(64)}`; },
    a => { a.artifacts[0].expired = true; },
    a => { a.artifacts.pop(); },
  ]) {
    const mutated = structuredClone(apiMetadata);
    mutateApi(mutated);
    await assert.rejects(
      restoreRemoteDiagnosticBundle({
        zipsDir,
        apiMetadata: mutated,
        outputDir: join(dir, "bad-api-out"),
        expectedIdentity: remoteId,
      }),
    );
  }
  await assert.rejects(
    restoreRemoteDiagnosticBundle({
      zipsDir,
      apiMetadata,
      outputDir: join(dir, "too-big-zip-out"),
      expectedIdentity: remoteId,
      limits: {
        maxActualZipTotalBytes: apiMetadata.artifacts.reduce((s, a) => s + a.size_in_bytes, 0),
        maxReservedTransportBytes: apiMetadata.artifacts.reduce((s, a) => s + a.size_in_bytes, 0) - 1,
      },
    }),
    /Actual bundle ZIP total|violates effective limits/,
  );

  // Self-embedded index receipt, tampered indexArtifact.name, and policy/traceTier mismatch must be rejected.
  for (const [label, mutateIdx, errPattern] of [
    ["self-embed", m => { m.indexArtifact.receiptEmbedded = true; }, /indexArtifact metadata invalid or self-embeds receipt/],
    ["extra-receipt-key", m => { m.indexArtifact.receipt = { artifactId: "99999" }; }, /indexArtifact metadata invalid or self-embeds receipt/],
    ["wrong-index-name", m => { m.indexArtifact.name = "diag-other-index"; }, /indexArtifact metadata invalid/],
    ["policy-mismatch", m => { m.policy = "tier1+bounded"; }, /traceTier\/policy/],
  ]) {
    const mutManifest = structuredClone(finalized.manifest);
    mutateIdx(mutManifest);
    const mutFile = join(dir, `${label}-manifest.json`);
    writeFileSync(mutFile, JSON.stringify(mutManifest));
    const mutZips = join(dir, `${label}-zips`);
    mkdirSync(mutZips, { recursive: true });
    writeFileSync(join(mutZips, `${partName}.zip`), readFileSync(partZipFile));
    const mutIdxZip = await createSingleFileZip(mutFile, join(mutZips, `${indexZipName}.zip`), "manifest.json");
    const mutApi = structuredClone(apiMetadata);
    mutApi.artifacts[1].digest = `sha256:${mutIdxZip.zipSha256}`;
    mutApi.artifacts[1].size_in_bytes = mutIdxZip.zipSize;
    await assert.rejects(
      restoreRemoteDiagnosticBundle({
        zipsDir: mutZips,
        apiMetadata: mutApi,
        outputDir: join(dir, `${label}-out`),
        expectedIdentity: remoteId,
      }),
      errPattern,
    );
  }

  // Corrupt/missing diagnostic provenance/report with legacy trap must reject and leave NO destDir.
  const trapSrc = join(dir, "legacy-trap-src");
  mkdirSync(trapSrc, { recursive: true });
  writeSourceFile(trapSrc, "ci-provenance.json", JSON.stringify({ repository: "5gmt/mind-forever-voyaging", commit: headSha, base: baseSha, runId: "555123", runAttempt: "1", group: "remaining" }));
  writeSourceFile(trapSrc, "ci-test-report.json", JSON.stringify({ expected: [{ id: "case-fail:chromium", title: "t" }], results: [{ id: "case-fail:chromium", status: "passed", retry: 0, attachments: [] }], errors: [], status: "passed" }));
  const leakFreeDestMissing = join(dir, "should-not-exist-missing");
  await assert.rejects(packDiagnosticEvidence(trapSrc, leakFreeDestMissing, remoteId), /ENOENT/);
  assert.equal(lstatSync(leakFreeDestMissing, { throwIfNoEntry: false }), undefined);
  writeSourceFile(trapSrc, diagnosticProvenanceFileName, "{broken json");
  writeSourceFile(trapSrc, diagnosticReportFileName, "{broken json");
  const leakFreeDestCorrupt = join(dir, "should-not-exist-corrupt");
  await assert.rejects(packDiagnosticEvidence(trapSrc, leakFreeDestCorrupt, remoteId), /Corrupt diagnostic provenance JSON/);
  assert.equal(lstatSync(leakFreeDestCorrupt, { throwIfNoEntry: false }), undefined);

  // ZIP trailing garbage, wrong entry name, and encrypted entry rejections.
  const storeZip = join(dir, "clean-0.zip");
  await assert.rejects(
    verifyAndExtractSingleFileZip(storeZip, join(dir, "wrong-name.txt"), { expectedFileName: "other.txt" }),
    /ZIP entry name mismatch/,
  );
  const trailingZip = join(dir, "trailing-garbage.zip");
  writeFileSync(trailingZip, Buffer.concat([readFileSync(storeZip), Buffer.from("GARBAGE")]));
  await assert.rejects(verifyZipCrc(trailingZip), /Missing or malformed ZIP EOCD/);

  // Pre-existing output directory fails with EEXIST without modifying existing files!
  const existingOut = join(dir, "pre-existing");
  mkdirSync(existingOut);
  writeFileSync(join(existingOut, "keep.txt"), "do not delete");
  await assert.rejects(
    restoreRemoteDiagnosticBundle({
      zipsDir,
      apiMetadata,
      outputDir: existingOut,
      expectedIdentity: remoteId,
    }),
    /EEXIST/,
  );
  assert.equal(readFileSync(join(existingOut, "keep.txt"), "utf8"), "do not delete");

  // Failed extraction cleans newly created output directory (zero pollution left behind),
  // and byte-range overlapping/gap/trailing errors are rejected (including under --path selective restore).
  const localId = makeIdentity({ executionType: "local", traceTier: "tier1" });
  const localSrc = join(dir, "local-src");
  mkdirSync(localSrc, { recursive: true });
  writeSourceFile(localSrc, diagnosticProvenanceFileName, JSON.stringify(localId));
  writeSourceFile(localSrc, diagnosticReportFileName, JSON.stringify(makeReport(localId, { status: "passed" })));
  writeSourceFile(localSrc, "c/error-context.md", "hello world\n");
  const localPack = join(dir, "local-pack");
  await packDiagnosticEvidence(localSrc, localPack, localId);
  const cleanLocalManifest = JSON.parse(readFileSync(join(localPack, "manifest.json"), "utf8"));

  for (const [mutateRange, errRegex, selectPath] of [
    [m => { m.objects[0].slices.push({ ...m.objects[0].slices[0] }); m.objects[0].compressedSize += m.objects[0].slices[0].length; }, /Overlapping payload byte ranges/, []],
    [m => { m.objects[0].slices[0].offset++; m.objects[0].slices[0].length--; m.objects[0].compressedSize--; }, /Gap\/unreferenced payload bytes/, []],
    [m => { m.objects.at(-1).slices.at(-1).length--; m.objects.at(-1).compressedSize--; }, /Unreferenced trailing payload bytes/, []],
    [m => { m.objects.at(-1).slices.at(-1).length--; m.objects.at(-1).compressedSize--; }, /Unreferenced trailing payload bytes/, ["c/error-context.md"]],
  ]) {
    const mutated = structuredClone(cleanLocalManifest);
    mutateRange(mutated);
    const badRangeIdx = join(dir, "range-manifest.json");
    writeFileSync(badRangeIdx, JSON.stringify(mutated));
    await assert.rejects(
      restoreDiagnosticEvidence({
        indexPath: badRangeIdx,
        partsDir: localPack,
        outputDir: join(dir, "range-out"),
        expectedIdentity: localId,
        paths: selectPath,
        allowLocalUnuploaded: true,
      }),
      errRegex,
    );
  }

  // Trigger failure DURING extraction after mkdir(failCleanOut) to prove cleanup leaves no directory behind.
  const midFailManifest = structuredClone(cleanLocalManifest);
  const errEntry = midFailManifest.entries.find(e => e.path === "c/error-context.md");
  const errObj = midFailManifest.objects.find(o => o.id === errEntry.object);
  const fakeSha = "f".repeat(64);
  errEntry.sha256 = fakeSha;
  errEntry.object = `tier1-triage:${fakeSha}`;
  errObj.sha256 = fakeSha;
  errObj.id = `tier1-triage:${fakeSha}`;
  writeFileSync(join(localPack, "manifest.json"), JSON.stringify(midFailManifest));
  const failCleanOut = join(dir, "must-be-cleaned");
  await assert.rejects(
    restoreDiagnosticEvidence({
      indexPath: join(localPack, "manifest.json"),
      partsDir: localPack,
      outputDir: failCleanOut,
      expectedIdentity: localId,
      allowLocalUnuploaded: true,
    }),
    /Restored file size\/hash mismatch/,
  );
  assert.equal(lstatSync(failCleanOut, { throwIfNoEntry: false }), undefined);

  // Path traversal & symlink rejections in source, manifest, and ZIP.
  const symSrc = join(dir, "sym-src");
  mkdirSync(symSrc, { recursive: true });
  writeSourceFile(symSrc, diagnosticProvenanceFileName, JSON.stringify(localId));
  writeSourceFile(symSrc, diagnosticReportFileName, JSON.stringify(makeReport(localId, { status: "passed" })));
  symlinkSync(rawPayload, join(symSrc, "evil-link.txt"));
  const symPack = await packDiagnosticEvidence(symSrc, join(dir, "sym-pack"), localId);
  assert.equal(symPack.manifest.packComplete, false);
  assert.match(symPack.manifest.errors.join("\n"), /Symlink disallowed/);

  for (const badPath of ["../escape.txt", "/abs.txt", "a/../../b.txt", "C:/win.txt", "a\\b.txt", "bad\u0000.txt"]) {
    const travManifest = JSON.parse(readFileSync(join(localPack, "manifest.json"), "utf8"));
    travManifest.entries[0].path = badPath;
    writeFileSync(join(dir, "trav-manifest.json"), JSON.stringify(travManifest));
    await assert.rejects(
      restoreDiagnosticEvidence({
        indexPath: join(dir, "trav-manifest.json"),
        partsDir: localPack,
        outputDir: join(dir, "trav-out"),
        expectedIdentity: localId,
        allowLocalUnuploaded: true,
      }),
      /Unsafe/,
    );
  }

  // Non-promotion: formal CI evidence/reporter/readiness reject diagnostic reports & bundles.
  const diagReport = JSON.parse(readFileSync(join(src, diagnosticReportFileName), "utf8"));
  assert.equal(completeReport(diagReport), false);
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
      },
      ["changes", "verify", ...groups.map(g => `browser-e2e (${g})`), "ci-gate"].map(name => ({
        name,
        conclusion: "success",
        run_attempt: 1,
      })),
      { head: headSha, base: baseSha, scope: "full", full: true, prNumber: 148 },
    ).ready,
    false,
  );
  const formalBundleDir = join(dir, "formal-reject");
  const formalPacked = await packEvidence(src, formalBundleDir, {
    repository: "5gmt/mind-forever-voyaging",
    commit: headSha,
    base: baseSha,
    runId: "555123",
    runAttempt: "1",
    group: "remaining",
  });
  assert.equal(formalPacked.packComplete, false);
  await assert.rejects(
    restoreEvidence(join(formalBundleDir, "manifest.json"), formalBundleDir, join(dir, "formal-out"), {
      repository: "5gmt/mind-forever-voyaging",
      commit: headSha,
      base: baseSha,
      runId: "555123",
      runAttempt: "1",
      group: "remaining",
    }),
    /Not complete acceptance evidence/,
  );
});

test("bounded best-effort Tier-1 state-capture enforces 256 KiB cap, marks availability honestly, and never overwrites original failure", async t => {
  const dir = mkdtempSync(join(tmpdir(), "amfv-d2-state-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  // 1) Size enforcement (256 KiB default and shrunk 512B/1024B caps) with circular refs & BigInt.
  const circ = { name: "root" };
  circ.self = circ;
  const bigRes = enforceTier1StateLimit(
    {
      testTitle: "oversized test",
      status: "failed",
      availability: { domState: "available", playerFrame: "available", readingTrace: "available", rawInputState: "provided", textGeometry: "provided" },
      domState: {
        top: { readingTraceTail: Array.from({ length: 100 }, (_, i) => ({ i, text: "x".repeat(4096) })) },
        playerFrame: { note: "y".repeat(50_000) },
      },
      extraBig: "z".repeat(400_000),
      circ,
      bigIntVal: 12345678901234567890n,
    },
    maxTier1StateBytes,
  );
  assert.ok(bigRes.bytes <= maxTier1StateBytes);
  assert.equal(bigRes.payload.truncated, true);
  assert.equal(bigRes.payload.schema, diagnosticStateSchema);

  const tinyRes = enforceTier1StateLimit(
    {
      testTitle: "tiny bound",
      availability: { domState: "available", playerFrame: "available", readingTrace: "available" },
      domState: { top: { blob: "a".repeat(2000) }, playerFrame: { blob: "b".repeat(2000) } },
      extra: "c".repeat(2000),
    },
    512,
  );
  assert.ok(tinyRes.bytes <= 512);
  assert.equal(tinyRes.payload.truncated, true);

  // 2) Hung evaluate triggers capture timeout quickly, never throws, and marks availability=timeout.
  const attached = [];
  const fakeInfo = {
    title: "timeout probe",
    status: "failed",
    error: { message: "Original assertion failure" },
    outputPath: name => join(dir, name),
    attach: async (name, opts) => {
      attached.push({ name, opts });
    },
  };
  const hungPage = {
    evaluate: () => new Promise(() => {}), // never resolves
  };
  const started = Date.now();
  const timeoutCap = await captureTier1FailureState(hungPage, fakeInfo, {}, { timeoutMs: 40 });
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 1000, `Capture timeout took too long: ${elapsed}ms`);
  assert.equal(timeoutCap.captured, true);
  assert.equal(timeoutCap.timedOut, true);
  assert.equal(timeoutCap.payload.captureTimedOut, true);
  assert.equal(timeoutCap.payload.availability.domState, "timeout");
  assert.equal(attached.length, 1);

  // 3) Throwing evaluate + throwing attach never throws or masks original assertion failure.
  const throwingPage = {
    evaluate: async () => {
      throw new Error("Target page crashed");
    },
  };
  const throwingInfo = {
    title: "crash probe",
    status: "failed",
    error: { message: "Original assertion error" },
    outputPath: () => {
      throw new Error("Disk error");
    },
    attach: async () => {
      throw new Error("Attach failed");
    },
  };
  const failSafe = await captureTier1FailureState(throwingPage, throwingInfo);
  assert.equal(failSafe.captured, false);
  assert.match(failSafe.error, /Disk error/);
});

test("evidence.mjs CLI executes pack, finalize, and remote/local restore and enforces expected-identity independence", async t => {
  const dir = mkdtempSync(join(tmpdir(), "amfv-d2-cli-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const remoteId = makeIdentity({ executionType: "remote", traceTier: "tier1" });
  const src = join(dir, "src");
  mkdirSync(src, { recursive: true });
  writeSourceFile(src, diagnosticProvenanceFileName, JSON.stringify(remoteId));
  writeSourceFile(src, diagnosticReportFileName, JSON.stringify(makeReport(remoteId, { status: "passed" })));
  writeSourceFile(src, "case/error-context.md", "cli test\n");

  const expectedFile = join(dir, "expected-identity.json");
  writeFileSync(expectedFile, JSON.stringify(remoteId));
  const packDir = join(dir, "pack");
  const ghOutput = join(dir, "github_output");
  const ghSummary = join(dir, "github_summary.md");

  const packRun = spawnSync(
    process.execPath,
    [evidenceCli, "pack", src, packDir, expectedFile, "--github-output", ghOutput],
    { encoding: "utf8" },
  );
  assert.equal(packRun.status, 0, packRun.stderr);
  const packJson = JSON.parse(packRun.stdout);
  assert.equal(packJson.packComplete, true);
  assert.equal(packJson.outputs.part_count, "1");
  assert.ok(readFileSync(ghOutput, "utf8").includes(`index_name=${expectedIndexArtifactName(remoteId)}`));

  const manifest = JSON.parse(readFileSync(join(packDir, "manifest.json"), "utf8"));
  const receiptsFile = join(dir, "receipts.json");
  writeFileSync(receiptsFile, JSON.stringify(makeUploadReceipts(manifest)));

  const finRun = spawnSync(
    process.execPath,
    [
      evidenceCli,
      "finalize",
      packDir,
      "--expected-identity",
      expectedFile,
      "--upload-results",
      receiptsFile,
      "--browser-outcome",
      "success",
      "--github-step-summary",
      ghSummary,
    ],
    { encoding: "utf8" },
  );
  assert.equal(finRun.status, 0, finRun.stderr);
  assert.match(readFileSync(ghSummary, "utf8"), /NOT Full Acceptance/);

  const finalizedManifest = JSON.parse(readFileSync(join(packDir, "manifest.json"), "utf8"));
  const zipsDir = join(dir, "zips");
  const { apiMetadata } = await buildRemoteZipsAndApi(packDir, zipsDir, finalizedManifest, remoteId);
  const apiFile = join(dir, "api-metadata.json");
  writeFileSync(apiFile, JSON.stringify(apiMetadata));

  const cliOut = join(dir, "restored-cli");
  const restoreRun = spawnSync(
    process.execPath,
    [
      evidenceCli,
      "restore",
      "--expected-identity",
      expectedFile,
      "--zips-dir",
      zipsDir,
      "--api-metadata",
      apiFile,
      "--output",
      cliOut,
    ],
    { encoding: "utf8" },
  );
  assert.equal(restoreRun.status, 0, restoreRun.stderr);
  assert.equal(readFileSync(join(cliOut, "case/error-context.md"), "utf8"), "cli test\n");

  // Reject expected-identity inside zipsDir/packDir, missing --expected-identity on finalize, glob --path, and --allow-local-unuploaded on remote identity.
  const nestedExpected = join(zipsDir, "expected.json");
  writeFileSync(nestedExpected, JSON.stringify(remoteId));
  const nestedInPack = join(packDir, "expected.json");
  writeFileSync(nestedInPack, JSON.stringify(remoteId));
  for (const badArgs of [
    ["finalize", packDir, "--upload-results", receiptsFile, "--browser-outcome", "success"],
    ["finalize", packDir, "--expected-identity", nestedInPack, "--upload-results", receiptsFile, "--browser-outcome", "success"],
    ["restore", "--expected-identity", nestedExpected, "--zips-dir", zipsDir, "--api-metadata", apiFile, "--output", join(dir, "bad-1")],
    ["restore", "--expected-identity", expectedFile, "--zips-dir", zipsDir, "--api-metadata", apiFile, "--output", join(dir, "bad-2"), "--path", "case/*.txt"],
    ["restore", "--expected-identity", expectedFile, "--index", join(packDir, "manifest.json"), "--parts-dir", packDir, "--allow-local-unuploaded", "--output", join(dir, "bad-3")],
  ]) {
    const res = spawnSync(process.execPath, [evidenceCli, ...badArgs], { encoding: "utf8" });
    assert.notEqual(res.status, 0, `Expected CLI rejection for ${badArgs.join(" ")}`);
  }
});

test("P1-A: restore proves semantic inventory closure, report cross-checks, and honest metadata-unavailable salvage", async t => {
  const dir = mkdtempSync(join(tmpdir(), "amfv-d2-p1a-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const remoteId = makeIdentity({ executionType: "remote", traceTier: "tier1" });
  const src = join(dir, "src");
  mkdirSync(src, { recursive: true });
  const report = makeReport(remoteId, {
    status: "failed",
    attachments: [
      { name: "error-context", path: "c/error-context.md", contentType: "text/markdown" },
      { name: "screenshot", path: "c/test-failed-1.png", contentType: "image/png" },
    ],
  });
  writeSourceFile(src, diagnosticProvenanceFileName, JSON.stringify(remoteId));
  writeSourceFile(src, diagnosticReportFileName, JSON.stringify(report));
  writeSourceFile(src, "c/error-context.md", "triage context\n");
  writeSourceFile(src, "c/test-failed-1.png", randomBytes(320));
  writeSourceFile(src, "c/earlier-step.png", randomBytes(120)); // legitimate other-attachments omission

  const packDir = join(dir, "pack");
  const packed = await packDiagnosticEvidence(src, packDir, remoteId);
  const finalized = await finalizeDiagnosticUploads(packDir, makeUploadReceipts(packed.manifest), {
    expectedIdentity: remoteId,
    browserOutcome: "failure",
  });
  assert.equal(finalized.ok, false);

  const zipsDir = join(dir, "zips");
  const { apiMetadata } = await buildRemoteZipsAndApi(packDir, zipsDir, finalized.manifest, remoteId);

  // Helper to produce an internally consistent synthetic API + ZIP set for a mutated manifest,
  // exercising semantic inventory/report checks rather than trivial SHA mismatches.
  let runSeq = 0;
  const packResignedRemoteBundle = async (mutatedManifest, { extraPartBin = null, dropPartApi = false } = {}) => {
    const subDir = join(dir, `resign-${++runSeq}`);
    const mZips = join(subDir, "zips");
    mkdirSync(mZips, { recursive: true });
    const artifacts = [];
    const runIdNum = Number(remoteId.runId);
    const cloned = structuredClone(mutatedManifest);
    for (const part of cloned.parts) {
      if (dropPartApi && part.slot > 1) continue;
      if (part.uploaded !== true) continue;
      const srcBin = extraPartBin?.name === part.name ? extraPartBin.path : join(packDir, part.file);
      const created = await createSingleFileZip(srcBin, join(mZips, `${part.name}.zip`), part.file, { method: 0 });
      part.receipt.digest = created.zipSha256;
      artifacts.push({
        id: Number(part.receipt.artifactId),
        name: part.name,
        size_in_bytes: created.zipSize,
        digest: `sha256:${created.zipSha256}`,
        expired: false,
        workflow_run: { id: runIdNum, head_sha: remoteId.head },
      });
    }
    const tmpIdx = join(subDir, "manifest.json");
    writeFileSync(tmpIdx, JSON.stringify(cloned, null, 2) + "\n");
    const indexName = expectedIndexArtifactName(remoteId);
    const idxCreated = await createSingleFileZip(tmpIdx, join(mZips, `${indexName}.zip`), "manifest.json", {
      method: 0,
    });
    artifacts.push({
      id: 88800 + runSeq,
      name: indexName,
      size_in_bytes: idxCreated.zipSize,
      digest: `sha256:${idxCreated.zipSha256}`,
      expired: false,
      workflow_run: { id: runIdNum, head_sha: remoteId.head },
    });
    return {
      zipsDir: mZips,
      apiMetadata: { total_count: artifacts.length, artifacts },
      outDir: join(subDir, "out"),
    };
  };

  // Baseline intact full restore succeeds with full metadataVerification & reportAttachmentClosureVerified.
  const okOut = join(dir, "ok-out");
  const okRes = await restoreRemoteDiagnosticBundle({
    zipsDir,
    apiMetadata,
    outputDir: okOut,
    expectedIdentity: remoteId,
  });
  assert.equal(okRes.metadataVerification.status, "verified");
  assert.equal(okRes.metadataVerification.reportAttachmentClosureVerified, true);
  assert.equal(okRes.metadataVerification.attachmentScope, "path-backed-only");
  assert.equal(okRes.bundleStatus.source, "verified-restored-report");
  assert.equal(okRes.bundleStatus.testComplete, false);
  assert.equal(okRes.bundleStatus.verdict, "diagnostic-failed");

  // 1) Remove a reported attachment entry while keeping its object/slices -> orphan object rejection.
  const rmEntryKeepObj = structuredClone(finalized.manifest);
  rmEntryKeepObj.entries = rmEntryKeepObj.entries.filter(e => e.path !== "c/test-failed-1.png");
  rmEntryKeepObj.totals.packedFiles = rmEntryKeepObj.entries.length;
  rmEntryKeepObj.totals.observedFiles--;
  const b1 = await packResignedRemoteBundle(rmEntryKeepObj);
  await assert.rejects(
    restoreRemoteDiagnosticBundle({ zipsDir: b1.zipsDir, apiMetadata: b1.apiMetadata, outputDir: b1.outDir, expectedIdentity: remoteId }),
    /Orphan object/,
  );

  // 2) Add an orphan object with slices? Impossible without breaking coverage; add duplicate object sharing existing slice & check orphan check,
  // or drop reported attachment from BOTH entries & reportSummary consistently while leaving report JSON unchanged -> closure catches it!
  const dropReportedAttFromSummaryAndEntries = structuredClone(finalized.manifest);
  const removedAttEntry = dropReportedAttFromSummaryAndEntries.entries.find(e => e.path === "c/test-failed-1.png");
  dropReportedAttFromSummaryAndEntries.entries = dropReportedAttFromSummaryAndEntries.entries.filter(e => e.path !== "c/test-failed-1.png");
  // Keep valid object slice coverage by adding a harmless non-reported entry pointing to the same object,
  // while deleting c/test-failed-1.png from reportSummary.reportedAttachments too!
  dropReportedAttFromSummaryAndEntries.entries.push({ ...removedAttEntry, path: "c/shadow-copy.png" });
  dropReportedAttFromSummaryAndEntries.reportSummary.reportedAttachments =
    dropReportedAttFromSummaryAndEntries.reportSummary.reportedAttachments.filter(a => a.path !== "c/test-failed-1.png");
  const b2 = await packResignedRemoteBundle(dropReportedAttFromSummaryAndEntries);
  await assert.rejects(
    restoreRemoteDiagnosticBundle({ zipsDir: b2.zipsDir, apiMetadata: b2.apiMetadata, outputDir: b2.outDir, expectedIdentity: remoteId }),
    /reportedAttachments count|Reported attachment missing/,
  );

  // 3) Unreferenced declared part (with valid header, receipt, API ZIP) AND missing API metadata on declared part.
  const unusedPartName = expectedPartArtifactName(remoteId, "tier1-triage", 2);
  const unusedPartBin = join(dir, `${unusedPartName}.bin`);
  const unusedPartHeader = JSON.stringify({
    schema: "ci-diagnostic-part-header-v1",
    mode: diagnosticMode,
    acceptanceEligible: false,
    part: unusedPartName,
    slot: 2,
    tier: "tier1-triage",
    identity: {
      schema: remoteId.schema,
      mode: remoteId.mode,
      acceptanceEligible: false,
      repository: remoteId.repository,
      head: remoteId.head,
      base: remoteId.base,
      actualCheckout: remoteId.actualCheckout,
      executionType: remoteId.executionType,
      runId: remoteId.runId,
      runAttempt: remoteId.runAttempt,
      workflowPath: remoteId.workflowPath,
      selectorMode: remoteId.selectorMode,
      selectionCount: remoteId.selectionCount,
      selectionDigest: remoteId.selectionDigest,
      traceTier: remoteId.traceTier,
      packPolicy: remoteId.packPolicy,
    },
  }) + "\n";
  writeFileSync(unusedPartBin, unusedPartHeader);
  const unusedPartBytes = readFileSync(unusedPartBin);
  const withUnusedPart = structuredClone(finalized.manifest);
  const unusedOh = justifyOuterZipOverhead(`${unusedPartName}.bin`, unusedPartBytes.length, { compressionLevel: 0 });
  withUnusedPart.parts.push({
    slot: 2,
    name: unusedPartName,
    file: `${unusedPartName}.bin`,
    tier: "tier1-triage",
    headerBytes: unusedPartBytes.length,
    size: unusedPartBytes.length,
    sha256: sha256Hex(unusedPartBytes),
    uploaded: true,
    uploadStatus: "uploaded",
    receipt: { artifactId: "7999", digest: "0".repeat(64) },
    outerZipOverheadUpperBoundBytes: unusedOh.upperBoundBytes,
  });
  withUnusedPart.totals.tier1PayloadBytes += unusedPartBytes.length;
  withUnusedPart.totals.payloadBytes += unusedPartBytes.length;
  withUnusedPart.totals.reservedOuterZipOverheadBytes += withUnusedPart.limits.maxOuterZipOverheadPerArtifactBytes;
  withUnusedPart.totals.reservedTransportBytes += unusedPartBytes.length + withUnusedPart.limits.maxOuterZipOverheadPerArtifactBytes;
  const b3 = await packResignedRemoteBundle(withUnusedPart, {
    extraPartBin: { name: unusedPartName, path: unusedPartBin },
  });
  await assert.rejects(
    restoreRemoteDiagnosticBundle({ zipsDir: b3.zipsDir, apiMetadata: b3.apiMetadata, outputDir: b3.outDir, expectedIdentity: remoteId }),
    /Unreferenced declared part/,
  );

  // 4) Wrong compressedSize on object.
  const wrongComp = structuredClone(finalized.manifest);
  wrongComp.objects[0].compressedSize += 1;
  const b4 = await packResignedRemoteBundle(wrongComp);
  await assert.rejects(
    restoreRemoteDiagnosticBundle({ zipsDir: b4.zipsDir, apiMetadata: b4.apiMetadata, outputDir: b4.outDir, expectedIdentity: remoteId }),
    /does not equal sum of slice lengths/,
  );

  // 5) Contradictory verdict/testComplete: mutate BOTH reportSummary and outcomes (including browserOutcome) to claim passed on failed packed report!
  const spoofPassed = structuredClone(finalized.manifest);
  spoofPassed.testComplete = true;
  spoofPassed.reportSummary.verdict = "diagnostic-passed";
  spoofPassed.reportSummary.testOutcome = "passed";
  spoofPassed.reportSummary.playwrightStatus = "passed";
  spoofPassed.reportSummary.exitStatus = 0;
  spoofPassed.outcomes.verdict = "diagnostic-passed";
  spoofPassed.outcomes.test = "passed";
  spoofPassed.outcomes.browserOutcome = "success";
  const b5 = await packResignedRemoteBundle(spoofPassed);
  await assert.rejects(
    restoreRemoteDiagnosticBundle({ zipsDir: b5.zipsDir, apiMetadata: b5.apiMetadata, outputDir: b5.outDir, expectedIdentity: remoteId }),
    /mismatch manifest\.reportSummary/,
  );
  assert.equal(lstatSync(b5.outDir, { throwIfNoEntry: false }), undefined);

  // 6) Smuggling required Tier-1 attachment as omitted-by-policy (both raw tier1-triage and forged tier=other-attachments).
  const smuggleRaw = structuredClone(finalized.manifest);
  smuggleRaw.omitted.push({
    path: "c/synthetic-ignored.txt",
    tier: "tier1-triage",
    size: 5,
    sha256: "1".repeat(64),
    reason: "omitted-by-policy",
  });
  smuggleRaw.totals.omittedFiles++;
  smuggleRaw.totals.observedFiles++;
  smuggleRaw.totals.observedBytes += 5;
  const b6a = await packResignedRemoteBundle(smuggleRaw);
  await assert.rejects(
    restoreRemoteDiagnosticBundle({ zipsDir: b6a.zipsDir, apiMetadata: b6a.apiMetadata, outputDir: b6a.outDir, expectedIdentity: remoteId }),
    /Forbidden omitted-by-policy/,
  );

  const smuggleSpoofTier = structuredClone(finalized.manifest);
  const ctxEntryIdx = smuggleSpoofTier.entries.findIndex(e => e.path === "c/error-context.md");
  const [ctxEntry] = smuggleSpoofTier.entries.splice(ctxEntryIdx, 1);
  // Keep its object referenced by c/extra.md while moving error-context.md into omitted as "other-attachments".
  smuggleSpoofTier.entries.push({ ...ctxEntry, path: "c/extra.md" });
  smuggleSpoofTier.omitted.push({
    path: "c/error-context.md",
    tier: "other-attachments",
    size: ctxEntry.size,
    sha256: ctxEntry.sha256,
    reason: "omitted-by-policy",
  });
  smuggleSpoofTier.totals.omittedFiles++;
  smuggleSpoofTier.totals.observedFiles++;
  smuggleSpoofTier.totals.observedBytes += ctxEntry.size;
  const b6b = await packResignedRemoteBundle(smuggleSpoofTier);
  await assert.rejects(
    restoreRemoteDiagnosticBundle({ zipsDir: b6b.zipsDir, apiMetadata: b6b.apiMetadata, outputDir: b6b.outDir, expectedIdentity: remoteId }),
    /Diagnostic tier mismatch/,
  );

  // 7) Exact --path salvage WITHOUT provenance/report & WITHOUT unrelated part_02 in API metadata:
  // must succeed, not require downloading missing part_02, and label report verification unavailable-not-selected!
  const remoteSplitLimits = {
    maxParts: 3,
    maxPartBytes: 3000,
    maxTier1PayloadBytes: 12000,
    maxTotalPayloadBytes: 12000,
    maxFinalIndexBytes: 16384,
    maxOuterZipOverheadPerArtifactBytes: 300 * 1024,
    maxReservedTransportBytes: 1_500_000,
    maxActualZipTotalBytes: 1_600_000,
  };
  const srcSplit = join(dir, "src-split");
  mkdirSync(srcSplit, { recursive: true });
  writeSourceFile(srcSplit, diagnosticProvenanceFileName, JSON.stringify(remoteId));
  writeSourceFile(srcSplit, diagnosticReportFileName, JSON.stringify(makeReport(remoteId, { status: "failed" })));
  writeSourceFile(srcSplit, "c/error-context.md", "only needed context\n");
  writeSourceFile(srcSplit, "c/test-failed-1.png", randomBytes(2200));
  const packSplit = join(dir, "pack-split");
  const packedSplit = await packDiagnosticEvidence(srcSplit, packSplit, remoteId, { limits: remoteSplitLimits });
  const finSplit = await finalizeDiagnosticUploads(
    packSplit,
    makeUploadReceipts(packedSplit.manifest, { part_02: { outcome: "failure" } }),
    { expectedIdentity: remoteId, limits: remoteSplitLimits, browserOutcome: "failure" },
  );
  const zipsSplit = join(dir, "zips-split");
  const { apiMetadata: splitApi } = await buildRemoteZipsAndApi(packSplit, zipsSplit, finSplit.manifest, remoteId);
  assert.ok(!splitApi.artifacts.some(a => a.name.endsWith("-02")));

  const salvageNoMetaOut = join(dir, "salvage-no-meta");
  const salvageNoMeta = await restoreRemoteDiagnosticBundle({
    zipsDir: zipsSplit,
    apiMetadata: splitApi,
    outputDir: salvageNoMetaOut,
    expectedIdentity: remoteId,
    paths: ["c/error-context.md"],
    limits: remoteSplitLimits,
  });
  assert.equal(salvageNoMeta.partial, true);
  assert.equal(salvageNoMeta.unselectedIncomplete, true);
  assert.equal(salvageNoMeta.metadataVerification.status, "unavailable-not-selected");
  assert.equal(salvageNoMeta.metadataVerification.provenanceVerified, false);
  assert.equal(salvageNoMeta.metadataVerification.reportVerified, false);
  assert.equal(salvageNoMeta.metadataVerification.reportAttachmentClosureVerified, false);
  assert.equal(salvageNoMeta.bundleStatus.source, "manifest-unverified-report");
  assert.equal(readFileSync(join(salvageNoMetaOut, "c/error-context.md"), "utf8"), "only needed context\n");
});

test("P1-B: finalize and restore enforce strict identity, on-disk verification, slot/outcome validation, headroom/overflow coherence, and caller/declared limit reconciliation", async t => {
  const dir = mkdtempSync(join(tmpdir(), "amfv-d2-p1b-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const remoteId = makeIdentity({ executionType: "remote", traceTier: "tier1" });
  const wrongRunId = makeIdentity({ executionType: "remote", traceTier: "tier1", runId: "999999" });
  const src = join(dir, "src");
  mkdirSync(src, { recursive: true });
  writeSourceFile(src, diagnosticProvenanceFileName, JSON.stringify(remoteId));
  writeSourceFile(src, diagnosticReportFileName, JSON.stringify(makeReport(remoteId, { status: "failed" })));
  writeSourceFile(src, "c/error-context.md", "p1b triage\n");

  const packDir = join(dir, "pack");
  const packed = await packDiagnosticEvidence(src, packDir, remoteId);

  // 1) Missing or mismatched expectedIdentity and invalid/missing/contradictory browserOutcome.
  await assert.rejects(
    finalizeDiagnosticUploads(packDir, makeUploadReceipts(packed.manifest), { browserOutcome: "failure" }),
    /requires an explicit expectedIdentity/,
  );
  await assert.rejects(
    finalizeDiagnosticUploads(packDir, makeUploadReceipts(packed.manifest), { expectedIdentity: wrongRunId, browserOutcome: "failure" }),
    /Identity mismatch/,
  );
  await assert.rejects(
    finalizeDiagnosticUploads(packDir, makeUploadReceipts(packed.manifest), { expectedIdentity: remoteId }),
    /requires explicit browserOutcome/,
  );
  await assert.rejects(
    finalizeDiagnosticUploads(packDir, makeUploadReceipts(packed.manifest), { expectedIdentity: remoteId, browserOutcome: "bogus" }),
    /Invalid browserOutcome/,
  );

  // 2) Reject unknown/malformed slot keys or bogus outcomes in uploadResults.
  for (const [badUpload, errPat] of [
    [{ ...makeUploadReceipts(packed.manifest), part_1: { outcome: "success" } }, /Invalid upload slot key/],
    [{ ...makeUploadReceipts(packed.manifest), extra: { outcome: "success" } }, /Invalid upload slot key/],
    [{ part_01: { outcome: "green" } }, /Invalid upload outcome/],
    [{ ...makeUploadReceipts(packed.manifest), part_02: { outcome: "failure" } }, /Unexpected uploaded slot/],
    [{ ...makeUploadReceipts(packed.manifest), part_02: { outcome: "skipped", outputs: { "artifact-id": "99" } } }, /Unexpected uploaded slot/],
    [{ ...makeUploadReceipts(packed.manifest), part_04: { outcome: "skipped" } }, /Unexpected uploaded slot/],
  ]) {
    await assert.rejects(
      finalizeDiagnosticUploads(packDir, badUpload, { expectedIdentity: remoteId, browserOutcome: "failure" }),
      errPat,
    );
  }

  // 3) Tampered manifest claiming passed while on-disk packed report actually failed -> rejected by finalize!
  const tamperedPack = join(dir, "tampered-pack");
  mkdirSync(tamperedPack, { recursive: true });
  for (const name of readdirSync(packDir)) {
    writeFileSync(join(tamperedPack, name), readFileSync(join(packDir, name)));
  }
  const spoofManifest = JSON.parse(readFileSync(join(tamperedPack, "manifest.json"), "utf8"));
  spoofManifest.testComplete = true;
  spoofManifest.reportSummary.verdict = "diagnostic-passed";
  spoofManifest.reportSummary.testOutcome = "passed";
  spoofManifest.reportSummary.playwrightStatus = "passed";
  spoofManifest.reportSummary.exitStatus = 0;
  spoofManifest.outcomes.verdict = "diagnostic-passed";
  spoofManifest.outcomes.test = "passed";
  writeFileSync(join(tamperedPack, "manifest.json"), JSON.stringify(spoofManifest));
  await assert.rejects(
    finalizeDiagnosticUploads(tamperedPack, makeUploadReceipts(spoofManifest), {
      expectedIdentity: remoteId,
      browserOutcome: "success",
    }),
    /mismatch manifest\.reportSummary/,
  );

  // 4) Corrupted or missing on-disk payload part fails finalize cleanly.
  const corruptedBinPack = join(dir, "corrupt-bin-pack");
  mkdirSync(corruptedBinPack, { recursive: true });
  for (const name of readdirSync(packDir)) {
    writeFileSync(join(corruptedBinPack, name), readFileSync(join(packDir, name)));
  }
  const partFile = packed.manifest.parts[0].file;
  const binBytes = Buffer.from(readFileSync(join(corruptedBinPack, partFile)));
  binBytes[binBytes.length - 1] ^= 0x01;
  writeFileSync(join(corruptedBinPack, partFile), binBytes);
  await assert.rejects(
    finalizeDiagnosticUploads(corruptedBinPack, makeUploadReceipts(packed.manifest), {
      expectedIdentity: remoteId,
      browserOutcome: "failure",
    }),
    /Corrupt or mismatched on-disk payload part/,
  );

  // 5) Real pre-upload Tier-1 index truncation sheds Tier-2 part file cleanly while keeping uploadAllowed=true & headroom!
  const localTier2Id = makeIdentity({ executionType: "local", traceTier: "tier2-lite" });
  const srcT2 = join(dir, "src-t2-trunc");
  mkdirSync(srcT2, { recursive: true });
  writeSourceFile(srcT2, diagnosticProvenanceFileName, JSON.stringify(localTier2Id));
  writeSourceFile(srcT2, diagnosticReportFileName, JSON.stringify(makeReport(localTier2Id, { status: "failed" })));
  writeSourceFile(srcT2, "c/error-context.md", "tier1 ok\n");
  for (let i = 0; i < 6; i++) {
    writeSourceFile(srcT2, `c/earlier-extra-${i}.png`, randomBytes(32));
  }
  const rawTraceTxt = join(dir, "raw-tr.txt");
  writeFileSync(rawTraceTxt, "trace item\n");
  await createSingleFileZip(rawTraceTxt, join(srcT2, "c/trace-lite.zip"), "trace.txt", { method: 0 });
  const fullT2Pack = await packDiagnosticEvidence(srcT2, join(dir, "pack-t2-full"), localTier2Id);
  const fullT2Bytes = Buffer.byteLength(readFileSync(fullT2Pack.indexPath, "utf8"), "utf8");

  // Compute exact compact size of Tier-1-only salvage and pick a deterministic limit above compact Tier-1 + headroom
  // and well below full T2+omitted pretty manifest bytes.
  const srcT1Only = join(dir, "src-t1-measure");
  mkdirSync(srcT1Only, { recursive: true });
  writeSourceFile(srcT1Only, diagnosticProvenanceFileName, JSON.stringify(localTier2Id));
  writeSourceFile(srcT1Only, diagnosticReportFileName, JSON.stringify(makeReport(localTier2Id, { status: "failed" })));
  writeSourceFile(srcT1Only, "c/error-context.md", "tier1 ok\n");
  const t1Measure = await packDiagnosticEvidence(srcT1Only, join(dir, "pack-t1-measure"), localTier2Id);
  const compactT1Bytes = Buffer.byteLength(JSON.stringify(t1Measure.manifest) + "\n", "utf8");
  const truncLimit = Math.ceil((compactT1Bytes + 450) / 0.75);
  assert.ok(truncLimit < fullT2Bytes - 200, `Expected fullT2 (${fullT2Bytes}) > truncLimit (${truncLimit})`);

  const truncPackDir = join(dir, "pack-t2-trunc");
  const truncPack = await packDiagnosticEvidence(srcT2, truncPackDir, localTier2Id, {
    limits: { maxFinalIndexBytes: truncLimit },
  });
  assert.equal(truncPack.manifest.indexTruncated, true);
  assert.equal(truncPack.manifest.indexOverflow, false);
  assert.equal(truncPack.manifest.uploadAllowed, true);
  assert.equal(truncPack.manifest.parts.length, 1);
  assert.equal(truncPack.manifest.parts[0].tier, "tier1-triage");
  assert.deepEqual(readdirSync(truncPackDir).sort(), ["manifest.json", truncPack.manifest.parts[0].file].sort());
  assert.equal(truncPack.outputs.part_count, "1");
  assert.equal(truncPack.outputs.upload_allowed, "true");

  // Restore salvaged Tier-1 after pre-upload truncation succeeds cleanly.
  const truncFin = await finalizeDiagnosticUploads(truncPackDir, makeUploadReceipts(truncPack.manifest), {
    expectedIdentity: localTier2Id,
    limits: { maxFinalIndexBytes: truncLimit },
    browserOutcome: "failure",
  });
  assert.equal(truncFin.ok, false); // Original browser test failure + budget truncation preserved!
  assert.equal(truncFin.indexBytes <= truncLimit, true);
  const salvagedT1 = await restoreDiagnosticEvidence({
    indexPath: truncPack.indexPath,
    partsDir: truncPackDir,
    outputDir: join(dir, "restored-t1-trunc"),
    expectedIdentity: localTier2Id,
    tiers: ["tier1-triage"],
    limits: { maxFinalIndexBytes: truncLimit },
  });
  assert.equal(salvagedT1.partial, true);
  assert.equal(salvagedT1.metadataVerification.status, "partial-truncated-index");
  assert.equal(readFileSync(join(dir, "restored-t1-trunc/c/error-context.md"), "utf8"), "tier1 ok\n");
  assert.deepEqual(JSON.parse(readFileSync(truncFin.indexPath, "utf8")), truncFin.manifest);
  assert.equal(truncFin.manifest.outcomes.upload, "incomplete");

  // 6) Pre-upload indexOverflow leaves zero parts on disk, uploadAllowed=false, outputs.part_count="0",
  // and rejects claiming success on finalize while still accepting failure finalization cleanly.
  const srcOverflow = join(dir, "src-idx-overflow");
  mkdirSync(srcOverflow, { recursive: true });
  writeSourceFile(srcOverflow, diagnosticProvenanceFileName, JSON.stringify(localTier2Id));
  writeSourceFile(srcOverflow, diagnosticReportFileName, JSON.stringify(makeReport(localTier2Id, { status: "failed" })));
  for (let i = 0; i < 12; i++) {
    writeSourceFile(srcOverflow, `c/test-failed-item-${i}.txt`, `overflow triage item ${i}\n`);
  }
  const overflowLimit = 4200;
  const overflowPackDir = join(dir, "pack-idx-overflow");
  const overflowPack = await packDiagnosticEvidence(srcOverflow, overflowPackDir, localTier2Id, {
    limits: { maxFinalIndexBytes: overflowLimit },
  });
  assert.equal(overflowPack.manifest.indexOverflow, true);
  assert.equal(overflowPack.manifest.uploadAllowed, false);
  assert.equal(overflowPack.manifest.parts.length, 0);
  assert.deepEqual(readdirSync(overflowPackDir), ["manifest.json"]);
  assert.equal(overflowPack.outputs.part_count, "0");
  assert.equal(overflowPack.outputs.upload_allowed, "false");
  await assert.rejects(
    finalizeDiagnosticUploads(
      overflowPackDir,
      { part_01: { outcome: "success", outputs: { "artifact-id": "1", "artifact-digest": "a".repeat(64) } } },
      { expectedIdentity: localTier2Id, limits: { maxFinalIndexBytes: overflowLimit }, browserOutcome: "failure" },
    ),
    /Unexpected uploaded slot|uploadAllowed is false/,
  );
  const finOverflow = await finalizeDiagnosticUploads(
    overflowPackDir,
    {},
    { expectedIdentity: localTier2Id, limits: { maxFinalIndexBytes: overflowLimit }, browserOutcome: "failure" },
  );
  assert.equal(finOverflow.ok, false);
  assert.equal(finOverflow.manifest.indexOverflow, true);
  assert.equal(finOverflow.indexBytes <= overflowLimit, true);
  assert.deepEqual(JSON.parse(readFileSync(finOverflow.indexPath, "utf8")), finOverflow.manifest);

  // Even minimal overflow index cannot fit in impossibly tiny maxFinalIndexBytes=2400 -> pack refuses cleanly.
  await assert.rejects(
    packDiagnosticEvidence(srcOverflow, join(dir, "pack-idx-impossible"), localTier2Id, {
      limits: { maxFinalIndexBytes: 2400 },
    }),
    /cannot fit within allowed index bytes/,
  );

  // 6b) Post-receipt finalize index growth/truncation keeps disk manifest === returned manifest.
  const finGrowthPackDir = join(dir, "pack-fin-growth");
  const finGrowthPack = await packDiagnosticEvidence(srcT2, finGrowthPackDir, localTier2Id);
  const packedIndexBytes = Buffer.byteLength(readFileSync(finGrowthPack.indexPath, "utf8"), "utf8");
  const tightFinLimit = packedIndexBytes + 40;
  const finGrowth = await finalizeDiagnosticUploads(
    finGrowthPackDir,
    makeUploadReceipts(finGrowthPack.manifest),
    {
      expectedIdentity: localTier2Id,
      limits: { maxFinalIndexBytes: tightFinLimit },
      browserOutcome: "failure",
    },
  );
  assert.equal(finGrowth.ok, false);
  assert.equal(finGrowth.manifest.indexTruncated, true);
  assert.equal(finGrowth.manifest.indexOverflow, false);
  assert.equal(finGrowth.manifest.uploadComplete, false);
  assert.equal(finGrowth.manifest.outcomes.upload, "incomplete");
  assert.equal(finGrowth.indexBytes <= tightFinLimit, true);
  assert.deepEqual(JSON.parse(readFileSync(finGrowth.indexPath, "utf8")), finGrowth.manifest);

  // 7) Limit reconciliation & recomputed outer ZIP bounds on restore.
  const passedSrc = join(dir, "src-passed");
  mkdirSync(passedSrc, { recursive: true });
  writeSourceFile(passedSrc, diagnosticProvenanceFileName, JSON.stringify(remoteId));
  writeSourceFile(passedSrc, diagnosticReportFileName, JSON.stringify(makeReport(remoteId, { status: "passed" })));
  writeSourceFile(passedSrc, "c/triage.txt", "ok\n");
  const passPack = join(dir, "pack-passed");
  const pPack = await packDiagnosticEvidence(passedSrc, passPack, remoteId);
  const pFin = await finalizeDiagnosticUploads(passPack, makeUploadReceipts(pPack.manifest), {
    expectedIdentity: remoteId,
    browserOutcome: "success",
  });
  const pZips = join(dir, "zips-passed");
  const { apiMetadata: pApi } = await buildRemoteZipsAndApi(passPack, pZips, pFin.manifest, remoteId);

  // Tighter caller limits reject even though manifest.limits allows 16 MiB / 44 MiB.
  await assert.rejects(
    restoreRemoteDiagnosticBundle({
      zipsDir: pZips,
      apiMetadata: pApi,
      outputDir: join(dir, "tight-caller-fail-t1"),
      expectedIdentity: remoteId,
      limits: { maxTier1PayloadBytes: 1024 },
    }),
    /exceed limit/,
  );
  await assert.rejects(
    restoreRemoteDiagnosticBundle({
      zipsDir: pZips,
      apiMetadata: pApi,
      outputDir: join(dir, "tight-caller-fail-total"),
      expectedIdentity: remoteId,
      limits: { maxTier1PayloadBytes: 1024, maxTotalPayloadBytes: 1024 },
    }),
    /Invalid part size.*maxPartBytes=1024/,
  );

  // Missing manifest.limits key or tampered outerZipOverheadUpperBoundBytes rejected.
  const badLimitManifest = structuredClone(fullT2Pack.manifest);
  delete badLimitManifest.limits.maxParts;
  writeFileSync(join(dir, "bad-lim-manifest.json"), JSON.stringify(badLimitManifest));
  await assert.rejects(
    restoreDiagnosticEvidence({
      indexPath: join(dir, "bad-lim-manifest.json"),
      partsDir: join(dir, "pack-t2-full"),
      outputDir: join(dir, "bad-lim-out"),
      expectedIdentity: localTier2Id,
      allowLocalUnuploaded: true,
    }),
    /missing required key/,
  );

  const tamperedOhManifest = structuredClone(pFin.manifest);
  tamperedOhManifest.parts[0].outerZipOverheadUpperBoundBytes += 50000;
  const tamperedOhZipDir = join(dir, "tampered-oh-zips");
  mkdirSync(tamperedOhZipDir, { recursive: true });
  writeFileSync(join(tamperedOhZipDir, `${pFin.manifest.parts[0].name}.zip`), readFileSync(join(pZips, `${pFin.manifest.parts[0].name}.zip`)));
  const tamperedOhIdx = join(dir, "tampered-oh-manifest.json");
  writeFileSync(tamperedOhIdx, JSON.stringify(tamperedOhManifest));
  const tamperedIdxZip = await createSingleFileZip(
    tamperedOhIdx,
    join(tamperedOhZipDir, `${expectedIndexArtifactName(remoteId)}.zip`),
    "manifest.json",
  );
  const tamperedApi = structuredClone(pApi);
  tamperedApi.artifacts[1].size_in_bytes = tamperedIdxZip.zipSize;
  tamperedApi.artifacts[1].digest = `sha256:${tamperedIdxZip.zipSha256}`;
  await assert.rejects(
    restoreRemoteDiagnosticBundle({
      zipsDir: tamperedOhZipDir,
      apiMetadata: tamperedApi,
      outputDir: join(dir, "tampered-oh-out"),
      expectedIdentity: remoteId,
    }),
    /mismatches recomputed APPNOTE bound/,
  );
});

test("P1-C: strict ZIP profile rejects symlinks/directories/gaps/bad-descriptors while verifying independent streaming bit-3 and ZIP64 fixtures", async t => {
  const dir = mkdtempSync(join(tmpdir(), "amfv-d2-p1c-zip-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const samplePath = join(dir, "sample.txt");
  const sampleText = "Hello diagnostic ZIP world!\n".repeat(16);
  writeFileSync(samplePath, sampleText);

  // 1) Independent valid fixtures: streaming bit-3 (STORE & DEFLATE, signature & signatureless) + standard & streaming ZIP64.
  for (const [label, opts] of [
    ["dd-store-sig", { method: 0, useDataDescriptor: true, includeDataDescriptorSignature: true }],
    ["dd-deflate-sig", { method: 8, useDataDescriptor: true, includeDataDescriptorSignature: true }],
    ["dd-deflate-nosig", { method: 8, useDataDescriptor: true, includeDataDescriptorSignature: false }],
    ["zip64-store", { method: 0, forceZip64: true }],
    ["zip64-dd-deflate", { method: 8, forceZip64: true, useDataDescriptor: true, includeDataDescriptorSignature: true }],
  ]) {
    const zipPath = join(dir, `${label}.zip`);
    const created = await createSingleFileZip(samplePath, zipPath, "entry.txt", opts);
    const verified = await verifyZipCrc(zipPath);
    assert.equal(verified.fullCrcVerified, true, label);
    assert.equal(verified.entries[0].crc32, created.crc32);
    const extracted = await verifyAndExtractSingleFileZip(zipPath, join(dir, `out-${label}.txt`), {
      expectedFileName: "entry.txt",
      expectedSha256: sha256Hex(sampleText),
    });
    assert.equal(extracted.fullCrcVerified, true);
    assert.equal(readFileSync(join(dir, `out-${label}.txt`), "utf8"), sampleText);
  }

  // 2) Reject Unix symlink entry (0xA000 << 16), Unix directory (0x4000 << 16), Unix FIFO (0x1000 << 16), and DOS directory (0x10) even with real CRC-32!
  for (const [label, attr, expectedErr] of [
    ["unix-symlink", (0o120777 << 16) >>> 0, /Symlink entry disallowed/],
    ["unix-dir", (0o040755 << 16) >>> 0, /Directory entry disallowed/],
    ["unix-fifo", (0o010644 << 16) >>> 0, /Non-regular file entry disallowed/],
    ["dos-dir", 0x10, /DOS directory\/volume entry disallowed/],
  ]) {
    const badAttrZip = join(dir, `${label}.zip`);
    await createSingleFileZip(samplePath, badAttrZip, "entry.txt", {
      versionMadeBy: (3 << 8) | 20,
      externalFileAttributes: attr,
    });
    await assert.rejects(verifyZipCrc(badAttrZip), expectedErr);
    await assert.rejects(
      verifyAndExtractSingleFileZip(badAttrZip, join(dir, `fail-${label}.txt`), {
        expectedFileName: "entry.txt",
      }),
      expectedErr,
    );
  }

  // 3) Reject malformed bit-3 data descriptor, non-zero LFH under bit-3, LFH/CD flag mismatch, leading preamble, data gap, and CD-EOCD gap.
  const ddZipBuf = Buffer.from(readFileSync(join(dir, "dd-store-sig.zip")));
  // Corrupt CRC inside data descriptor (at lfh + payload + 4).
  const ddCorruptCrc = Buffer.from(ddZipBuf);
  const ddStart = 30 + "entry.txt".length + Buffer.byteLength(sampleText);
  ddCorruptCrc[ddStart + 4] ^= 0xff;
  writeFileSync(join(dir, "dd-bad-crc.zip"), ddCorruptCrc);
  await assert.rejects(verifyZipCrc(join(dir, "dd-bad-crc.zip")), /data descriptor/);

  // Insert 1 gap byte between data descriptor and CD (adjusting EOCD cdOffset).
  const stdZipPath = join(dir, "std-plain.zip");
  await createSingleFileZip(samplePath, stdZipPath, "entry.txt", { method: 0 });
  const stdBuf = readFileSync(stdZipPath);
  const eocdOff = stdBuf.length - 22;
  const cdOff = stdBuf.readUInt32LE(eocdOff + 16);
  const cdSize = stdBuf.readUInt32LE(eocdOff + 12);
  const gapBetweenDataAndCd = Buffer.concat([
    stdBuf.subarray(0, cdOff),
    Buffer.from([0xaa]),
    stdBuf.subarray(cdOff, eocdOff),
    (() => {
      const nextEocd = Buffer.from(stdBuf.subarray(eocdOff));
      nextEocd.writeUInt32LE(cdOff + 1, 16);
      return nextEocd;
    })(),
  ]);
  writeFileSync(join(dir, "gap-data-cd.zip"), gapBetweenDataAndCd);
  await assert.rejects(verifyZipCrc(join(dir, "gap-data-cd.zip")), /Unaccounted ZIP byte gap/);

  // Gap between CD and EOCD.
  const gapCdEocd = Buffer.concat([
    stdBuf.subarray(0, cdOff + cdSize),
    Buffer.from([0xbb]),
    stdBuf.subarray(eocdOff),
  ]);
  writeFileSync(join(dir, "gap-cd-eocd.zip"), gapCdEocd);
  await assert.rejects(verifyZipCrc(join(dir, "gap-cd-eocd.zip")), /must exactly match EOCD boundary/);

  // Leading preamble byte before LFH offset 0.
  const leadPreamble = Buffer.concat([
    Buffer.from([0xcc]),
    stdBuf.subarray(0, cdOff),
    (() => {
      const modCd = Buffer.from(stdBuf.subarray(cdOff, eocdOff));
      modCd.writeUInt32LE(1, 42); // lfh offset shifted to 1
      return modCd;
    })(),
    (() => {
      const modEocd = Buffer.from(stdBuf.subarray(eocdOff));
      modEocd.writeUInt32LE(cdOff + 1, 16);
      return modEocd;
    })(),
  ]);
  writeFileSync(join(dir, "lead-preamble.zip"), leadPreamble);
  await assert.rejects(verifyZipCrc(join(dir, "lead-preamble.zip")), /Unaccounted leading bytes/);

  // Unsupported flag bit (0x0010) and LFH/CD flag mismatch.
  const flagMismatch = Buffer.from(stdBuf);
  flagMismatch.writeUInt16LE(0x0800, 6);
  flagMismatch.writeUInt16LE(0x0810, cdOff + 8);
  writeFileSync(join(dir, "bad-flags.zip"), flagMismatch);
  await assert.rejects(verifyZipCrc(join(dir, "bad-flags.zip")), /Unsupported ZIP general purpose bit flags/);

  // 4) Format-derived justifyOuterZipOverhead exact upper bound.
  const oh = justifyOuterZipOverhead("a.bin", 100);
  assert.equal(oh.upperBoundBytes, 262_338 + 2 * 5);
  assert.equal(oh.justified, true);
});

test("P2: state-capture enforces total deadline across write/attach, protects core metadata, reflects null/trimmed/omitted availability honestly, and pack cleans stage scratch promptly", async t => {
  const dir = mkdtempSync(join(tmpdir(), "amfv-d2-p2-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  // 1) Hung testInfo.attach respects total best-effort deadline cleanly without hanging or leaking rejections.
  const hungAttachInfo = {
    title: "hung attach probe",
    status: "failed",
    error: { message: "Original failure must survive" },
    outputPath: name => join(dir, name),
    attach: () => new Promise(() => {}),
  };
  const okPage = {
    evaluate: async () => ({
      url: "http://127.0.0.1:3100",
      viewport: { width: 1280, height: 720 },
      top: { readingTraceTail: [] },
      playerFrame: { note: "ok" },
      bridge: { inputId: "line-1" },
      frameStatus: "available",
    }),
  };
  const tStart = Date.now();
  const hungAttachRes = await captureTier1FailureState(okPage, hungAttachInfo, {}, { timeoutMs: 45 });
  assert.ok(Date.now() - tStart < 1000, "Hung attach exceeded deadline");
  assert.equal(hungAttachRes.captured, false);
  assert.equal(hungAttachRes.timedOut, true);
  assert.match(hungAttachRes.error, /timed out/);

  // 2) Caller extra cannot overwrite core schema/availability, and null values are NOT labeled "provided".
  const attached = [];
  const cleanInfo = {
    title: "honest availability probe",
    status: "failed",
    outputPath: name => join(dir, name),
    attach: async (name, opts) => {
      attached.push({ name, opts });
    },
  };
  const honestRes = await captureTier1FailureState(
    { evaluate: async () => ({ top: {}, playerFrame: null, bridge: null, frameStatus: "absent" }) },
    cleanInfo,
    {
      schema: "evil-override",
      availability: { domState: "forged" },
      captureTimedOut: true,
      rawInputState: null,
      textGeometry: undefined,
      extraTag: "kept",
    },
  );
  assert.equal(honestRes.payload.schema, diagnosticStateSchema);
  assert.equal(honestRes.payload.captureTimedOut, false);
  assert.equal(honestRes.payload.availability.domState, "available");
  assert.equal(honestRes.payload.availability.rawInputState, "unavailable");
  assert.equal(honestRes.payload.availability.textGeometry, "unavailable");
  assert.equal(honestRes.payload.extraTag, "kept");

  // 3) Trimming arrays/objects & dropping blocks updates availability honestly.
  const trimmedArraysRes = enforceTier1StateLimit(
    {
      availability: { domState: "available", playerFrame: "available", readingTrace: "available", rawInputState: "provided", textGeometry: "provided" },
      textGeometry: Array.from({ length: 1200 }, (_, i) => ({ i, v: i })),
      domState: { top: {}, playerFrame: { ok: true }, bridge: { inputId: "x" } },
      rawInputState: { inputId: "line-5" },
    },
    1024,
  );
  assert.ok(trimmedArraysRes.bytes <= 1024);
  assert.equal(trimmedArraysRes.payload.truncated, true);
  assert.ok(["trimmed", "omitted-budget"].includes(trimmedArraysRes.payload.availability.textGeometry));

  const droppedDomRes = enforceTier1StateLimit(
    {
      availability: { domState: "available", playerFrame: "available", readingTrace: "available", rawInputState: "bridge-observed", textGeometry: "unavailable" },
      domState: {
        top: { readingTraceTail: Array.from({ length: 50 }, () => ({ t: "z".repeat(400) })) },
        playerFrame: { blob: "y".repeat(2000) },
        bridge: { inputId: "line-9", statusText: "k".repeat(400) },
      },
    },
    512,
  );
  assert.ok(droppedDomRes.bytes <= 512);
  if (droppedDomRes.payload.availability) {
    assert.notEqual(droppedDomRes.payload.availability.playerFrame, "available");
    assert.notEqual(droppedDomRes.payload.availability.rawInputState, "provided");
  }

  // 4) Packer annotates malformed & >256 KiB oversized diagnostic-state.json files cleanly AND handles Tier-1 stop -> Tier-2 without stage collisions.
  const idTier2 = makeIdentity({ executionType: "local", traceTier: "tier2-lite" });
  const diagSrc = join(dir, "diag-src");
  mkdirSync(diagSrc, { recursive: true });
  writeSourceFile(diagSrc, diagnosticProvenanceFileName, JSON.stringify(idTier2));
  writeSourceFile(diagSrc, diagnosticReportFileName, JSON.stringify(makeReport(idTier2, { status: "failed" })));
  writeSourceFile(diagSrc, "c/diagnostic-state.json", "{broken");
  writeSourceFile(diagSrc, "c/diagnostic-state-big.json", JSON.stringify({ pad: "x".repeat(maxTier1StateBytes + 2048) }));
  const traceBin = join(dir, "raw-trace-small.txt");
  writeFileSync(traceBin, "bounded trace\n");
  await createSingleFileZip(traceBin, join(diagSrc, "c/trace-lite.zip"), "trace.txt", { method: 0 });

  const stageDirsBefore = new Set(readdirSync(tmpdir()).filter(n => n.startsWith("amfv-diag-stage-")));
  const pDiag = await packDiagnosticEvidence(diagSrc, join(dir, "diag-pack"), idTier2, {
    limits: { maxTier1PayloadBytes: 3000, maxTotalPayloadBytes: 12000 },
  });
  const stageDirsAfter = new Set(readdirSync(tmpdir()).filter(n => n.startsWith("amfv-diag-stage-")));
  for (const name of stageDirsAfter) {
    assert.ok(stageDirsBefore.has(name), `Leftover temp stage dir: ${name}`);
  }
  const malformedEntry = pDiag.manifest.captureDiagnostics.find(d => d.path === "c/diagnostic-state.json");
  const oversizedEntry = pDiag.manifest.captureDiagnostics.find(d => d.path === "c/diagnostic-state-big.json");
  assert.equal(malformedEntry?.captureStatus, "malformed");
  assert.equal(oversizedEntry?.captureStatus, "oversized");
  // Even after Tier-1 stopped due to budget, Tier-2 still packed cleanly without stage EEXIST!
  assert.ok(pDiag.manifest.entries.some(e => e.path === "c/trace-lite.zip"));
});

test("P1-B residual: contradictory browserOutcome indexes remain salvageable with distinct outcomes and remote restore requires explicit browserOutcome", async t => {
  const dir = mkdtempSync(join(tmpdir(), "amfv-d2-p1b-residual-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const remoteId = makeIdentity({ executionType: "remote", traceTier: "tier1" });

  // Helper to build a source directory with either a passing or failing finalized D1 report.
  const buildSource = (name, status, contextText) => {
    const src = join(dir, `src-${name}`);
    mkdirSync(src, { recursive: true });
    writeSourceFile(src, diagnosticProvenanceFileName, JSON.stringify(remoteId));
    writeSourceFile(src, diagnosticReportFileName, JSON.stringify(makeReport(remoteId, { status })));
    writeSourceFile(src, "c/error-context.md", contextText);
    return src;
  };

  // Helper to re-zip a modified manifest and update API metadata accordingly.
  const rezipManifestAndUpdateApi = async (zipsDir, apiMeta, modifiedManifest, tag) => {
    const modJsonPath = join(dir, `manifest-${tag}.json`);
    writeFileSync(modJsonPath, JSON.stringify(modifiedManifest, null, 2) + "\n");
    const indexName = expectedIndexArtifactName(remoteId);
    const indexZipOut = join(zipsDir, `${indexName}.zip`);
    rmSync(indexZipOut, { force: true });
    const modZip = await createSingleFileZip(modJsonPath, indexZipOut, "manifest.json", {
      method: 0,
    });
    const modApi = structuredClone(apiMeta);
    const idxArt = modApi.artifacts.find(a => a.name === indexName);
    idxArt.size_in_bytes = modZip.zipSize;
    idxArt.digest = `sha256:${modZip.zipSha256}`;
    return modApi;
  };

  // 1) Passing report + browserOutcome="failure" + valid receipts -> ok=false, packComplete=true,
  // outcomes.upload="complete" (receipts kept), uploadComplete=false, partial=true, testComplete=false;
  // full restore rejects, while --tier tier1-triage and --path salvage succeed cleanly.
  const srcPassFail = buildSource("pass-fail", "passed", "pass-report context\n");
  const packPassFailDir = join(dir, "pack-pass-fail");
  const packedPassFail = await packDiagnosticEvidence(srcPassFail, packPassFailDir, remoteId);
  const finPassFail = await finalizeDiagnosticUploads(packPassFailDir, makeUploadReceipts(packedPassFail.manifest), {
    expectedIdentity: remoteId,
    browserOutcome: "failure",
  });
  assert.equal(finPassFail.ok, false);
  assert.deepEqual(JSON.parse(readFileSync(finPassFail.indexPath, "utf8")), finPassFail.manifest);
  assert.equal(finPassFail.manifest.outcomes.verdict, "diagnostic-passed");
  assert.equal(finPassFail.manifest.outcomes.test, "passed");
  assert.equal(finPassFail.manifest.outcomes.browserOutcome, "failure");
  assert.equal(finPassFail.manifest.outcomes.pack, "complete");
  assert.equal(finPassFail.manifest.outcomes.upload, "complete");
  assert.equal(finPassFail.manifest.parts[0].uploaded, true);
  assert.ok(finPassFail.manifest.parts[0].receipt?.artifactId);
  assert.equal(finPassFail.manifest.packComplete, true);
  assert.equal(finPassFail.manifest.testComplete, false);
  assert.equal(finPassFail.manifest.uploadComplete, false);
  assert.equal(finPassFail.manifest.partial, true);
  assert.ok(finPassFail.manifest.errors.some(e => e.includes("Contradictory browser step outcome: failure")));
  assert.match(finPassFail.statusSummary, /browser=failure.*contradiction=browser-vs-report/);

  const zipsPassFail = join(dir, "zips-pass-fail");
  const { apiMetadata: apiPassFail } = await buildRemoteZipsAndApi(
    packPassFailDir,
    zipsPassFail,
    finPassFail.manifest,
    remoteId,
  );
  await assert.rejects(
    restoreRemoteDiagnosticBundle({
      zipsDir: zipsPassFail,
      apiMetadata: apiPassFail,
      outputDir: join(dir, "out-pass-fail-full"),
      expectedIdentity: remoteId,
    }),
    /Full diagnostic bundle restore rejected/,
  );

  const salvagePassFailT1Out = join(dir, "out-pass-fail-t1");
  const salvagePassFailT1 = await restoreRemoteDiagnosticBundle({
    zipsDir: zipsPassFail,
    apiMetadata: apiPassFail,
    outputDir: salvagePassFailT1Out,
    expectedIdentity: remoteId,
    tiers: ["tier1-triage"],
  });
  assert.equal(salvagePassFailT1.partial, true);
  assert.equal(salvagePassFailT1.unselectedIncomplete, true);
  assert.equal(salvagePassFailT1.acceptanceEligible, false);
  assert.equal(salvagePassFailT1.metadataVerification.status, "verified");
  assert.equal(salvagePassFailT1.metadataVerification.reportAttachmentClosureVerified, true);
  assert.equal(salvagePassFailT1.bundleStatus.source, "verified-restored-report");
  assert.equal(salvagePassFailT1.bundleStatus.verdict, "diagnostic-passed");
  assert.equal(salvagePassFailT1.bundleStatus.browserOutcome, "failure");
  assert.equal(salvagePassFailT1.bundleStatus.browserOutcomeContradiction, true);
  assert.equal(salvagePassFailT1.bundleStatus.testComplete, false);
  assert.equal(salvagePassFailT1.bundleStatus.packComplete, true);
  assert.equal(salvagePassFailT1.bundleStatus.uploadOutcome, "complete");
  assert.equal(salvagePassFailT1.bundleStatus.uploadComplete, false);
  assert.equal(readFileSync(join(salvagePassFailT1Out, "c/error-context.md"), "utf8"), "pass-report context\n");

  const salvagePassFailPathOut = join(dir, "out-pass-fail-path");
  const salvagePassFailPath = await restoreRemoteDiagnosticBundle({
    zipsDir: zipsPassFail,
    apiMetadata: apiPassFail,
    outputDir: salvagePassFailPathOut,
    expectedIdentity: remoteId,
    paths: ["c/error-context.md"],
  });
  assert.equal(salvagePassFailPath.partial, true);
  assert.equal(salvagePassFailPath.unselectedIncomplete, true);
  assert.equal(salvagePassFailPath.metadataVerification.status, "unavailable-not-selected");
  assert.equal(salvagePassFailPath.bundleStatus.source, "manifest-unverified-report");
  assert.equal(salvagePassFailPath.bundleStatus.browserOutcomeContradiction, true);
  assert.equal(salvagePassFailPath.bundleStatus.uploadOutcome, "complete");
  assert.equal(salvagePassFailPath.bundleStatus.uploadComplete, false);
  assert.equal(readFileSync(join(salvagePassFailPathOut, "c/error-context.md"), "utf8"), "pass-report context\n");

  // 2) Passing report + browserOutcome="cancelled" + valid receipts -> full rejects, Tier-1 salvage succeeds.
  const srcPassCancel = buildSource("pass-cancel", "passed", "cancelled-step context\n");
  const packPassCancelDir = join(dir, "pack-pass-cancel");
  const packedPassCancel = await packDiagnosticEvidence(srcPassCancel, packPassCancelDir, remoteId);
  const finPassCancel = await finalizeDiagnosticUploads(
    packPassCancelDir,
    makeUploadReceipts(packedPassCancel.manifest),
    { expectedIdentity: remoteId, browserOutcome: "cancelled" },
  );
  assert.equal(finPassCancel.ok, false);
  assert.deepEqual(JSON.parse(readFileSync(finPassCancel.indexPath, "utf8")), finPassCancel.manifest);
  const zipsPassCancel = join(dir, "zips-pass-cancel");
  const { apiMetadata: apiPassCancel } = await buildRemoteZipsAndApi(
    packPassCancelDir,
    zipsPassCancel,
    finPassCancel.manifest,
    remoteId,
  );
  await assert.rejects(
    restoreRemoteDiagnosticBundle({
      zipsDir: zipsPassCancel,
      apiMetadata: apiPassCancel,
      outputDir: join(dir, "out-pass-cancel-full"),
      expectedIdentity: remoteId,
    }),
    /Full diagnostic bundle restore rejected/,
  );
  const salvagePassCancelT1Out = join(dir, "out-pass-cancel-t1");
  const salvagePassCancelT1 = await restoreRemoteDiagnosticBundle({
    zipsDir: zipsPassCancel,
    apiMetadata: apiPassCancel,
    outputDir: salvagePassCancelT1Out,
    expectedIdentity: remoteId,
    tiers: ["tier1-triage"],
  });
  assert.equal(salvagePassCancelT1.partial, true);
  assert.equal(salvagePassCancelT1.bundleStatus.browserOutcome, "cancelled");
  assert.equal(salvagePassCancelT1.bundleStatus.browserOutcomeContradiction, true);
  assert.equal(salvagePassCancelT1.bundleStatus.testComplete, false);
  assert.equal(salvagePassCancelT1.bundleStatus.uploadComplete, false);
  assert.equal(salvagePassCancelT1.bundleStatus.uploadOutcome, "complete");
  assert.equal(readFileSync(join(salvagePassCancelT1Out, "c/error-context.md"), "utf8"), "cancelled-step context\n");

  // 3) Inverse: Failed report + browserOutcome="success" + valid receipts -> full rejects, Tier-1 & exact-path salvage succeed.
  const srcFailPass = buildSource("fail-pass", "failed", "fail-report step-success context\n");
  const packFailPassDir = join(dir, "pack-fail-pass");
  const packedFailPass = await packDiagnosticEvidence(srcFailPass, packFailPassDir, remoteId);
  const finFailPass = await finalizeDiagnosticUploads(packFailPassDir, makeUploadReceipts(packedFailPass.manifest), {
    expectedIdentity: remoteId,
    browserOutcome: "success",
  });
  assert.equal(finFailPass.ok, false);
  assert.deepEqual(JSON.parse(readFileSync(finFailPass.indexPath, "utf8")), finFailPass.manifest);
  assert.equal(finFailPass.manifest.outcomes.verdict, "diagnostic-failed");
  assert.equal(finFailPass.manifest.outcomes.browserOutcome, "success");
  assert.equal(finFailPass.manifest.outcomes.upload, "complete");
  assert.equal(finFailPass.manifest.packComplete, true);
  assert.equal(finFailPass.manifest.testComplete, false);
  assert.equal(finFailPass.manifest.uploadComplete, false);
  assert.equal(finFailPass.manifest.partial, true);
  assert.ok(finFailPass.manifest.errors.some(e => e.includes("Contradictory browserOutcome=success")));

  const zipsFailPass = join(dir, "zips-fail-pass");
  const { apiMetadata: apiFailPass } = await buildRemoteZipsAndApi(
    packFailPassDir,
    zipsFailPass,
    finFailPass.manifest,
    remoteId,
  );
  await assert.rejects(
    restoreRemoteDiagnosticBundle({
      zipsDir: zipsFailPass,
      apiMetadata: apiFailPass,
      outputDir: join(dir, "out-fail-pass-full"),
      expectedIdentity: remoteId,
    }),
    /Full diagnostic bundle restore rejected/,
  );
  const salvageFailPassT1Out = join(dir, "out-fail-pass-t1");
  const salvageFailPassT1 = await restoreRemoteDiagnosticBundle({
    zipsDir: zipsFailPass,
    apiMetadata: apiFailPass,
    outputDir: salvageFailPassT1Out,
    expectedIdentity: remoteId,
    tiers: ["tier1-triage"],
  });
  assert.equal(salvageFailPassT1.partial, true);
  assert.equal(salvageFailPassT1.metadataVerification.status, "verified");
  assert.equal(salvageFailPassT1.bundleStatus.verdict, "diagnostic-failed");
  assert.equal(salvageFailPassT1.bundleStatus.browserOutcome, "success");
  assert.equal(salvageFailPassT1.bundleStatus.browserOutcomeContradiction, true);
  assert.equal(salvageFailPassT1.bundleStatus.testComplete, false);
  assert.equal(salvageFailPassT1.bundleStatus.uploadComplete, false);
  assert.equal(
    readFileSync(join(salvageFailPassT1Out, "c/error-context.md"), "utf8"),
    "fail-report step-success context\n",
  );

  const salvageFailPassPathOut = join(dir, "out-fail-pass-path");
  const salvageFailPassPath = await restoreRemoteDiagnosticBundle({
    zipsDir: zipsFailPass,
    apiMetadata: apiFailPass,
    outputDir: salvageFailPassPathOut,
    expectedIdentity: remoteId,
    paths: ["c/error-context.md"],
  });
  assert.equal(salvageFailPassPath.metadataVerification.status, "unavailable-not-selected");
  assert.equal(salvageFailPassPath.bundleStatus.browserOutcomeContradiction, true);
  assert.equal(
    readFileSync(join(salvageFailPassPathOut, "c/error-context.md"), "utf8"),
    "fail-report step-success context\n",
  );

  // 4) Missing outcomes.browserOutcome on remote finalized/receipt-bearing (passing & failing) and pre-upload remote indexes
  // must reject rather than treating missing browserOutcome as success; tampered contradictory flags/errors also reject.
  const srcCleanPass = buildSource("clean-pass", "passed", "clean pass\n");
  const packCleanPassDir = join(dir, "pack-clean-pass");
  const packedCleanPass = await packDiagnosticEvidence(srcCleanPass, packCleanPassDir, remoteId);
  const finCleanPass = await finalizeDiagnosticUploads(packCleanPassDir, makeUploadReceipts(packedCleanPass.manifest), {
    expectedIdentity: remoteId,
    browserOutcome: "success",
  });
  const zipsCleanPass = join(dir, "zips-clean-pass");
  const { apiMetadata: apiCleanPass } = await buildRemoteZipsAndApi(
    packCleanPassDir,
    zipsCleanPass,
    finCleanPass.manifest,
    remoteId,
  );
  const noBrowserPassManifest = structuredClone(finCleanPass.manifest);
  delete noBrowserPassManifest.outcomes.browserOutcome;
  const zipsNoBrowserPass = join(dir, "zips-no-browser-pass");
  mkdirSync(zipsNoBrowserPass, { recursive: true });
  for (const name of readdirSync(zipsCleanPass)) {
    writeFileSync(join(zipsNoBrowserPass, name), readFileSync(join(zipsCleanPass, name)));
  }
  const apiNoBrowserPass = await rezipManifestAndUpdateApi(
    zipsNoBrowserPass,
    apiCleanPass,
    noBrowserPassManifest,
    "no-browser-pass",
  );
  await assert.rejects(
    restoreRemoteDiagnosticBundle({
      zipsDir: zipsNoBrowserPass,
      apiMetadata: apiNoBrowserPass,
      outputDir: join(dir, "out-no-browser-pass-full"),
      expectedIdentity: remoteId,
    }),
    /requires explicit outcomes\.browserOutcome/,
  );
  await assert.rejects(
    restoreRemoteDiagnosticBundle({
      zipsDir: zipsNoBrowserPass,
      apiMetadata: apiNoBrowserPass,
      outputDir: join(dir, "out-no-browser-pass-path"),
      expectedIdentity: remoteId,
      paths: ["c/error-context.md"],
    }),
    /requires explicit outcomes\.browserOutcome/,
  );

  // Pre-upload remote index (no receipts, no browserOutcome) passed to restoreRemoteDiagnosticBundle also rejects.
  const srcPreUpload = buildSource("pre-upload", "passed", "pre-upload context\n");
  const packPreUploadDir = join(dir, "pack-pre-upload");
  const packedPreUpload = await packDiagnosticEvidence(srcPreUpload, packPreUploadDir, remoteId);
  const zipsPreUpload = join(dir, "zips-pre-upload");
  mkdirSync(zipsPreUpload, { recursive: true });
  const preIdxName = expectedIndexArtifactName(remoteId);
  const preIdxZip = await createSingleFileZip(
    join(packPreUploadDir, "manifest.json"),
    join(zipsPreUpload, `${preIdxName}.zip`),
    "manifest.json",
    { method: 0 },
  );
  const prePart = packedPreUpload.manifest.parts[0];
  const prePartZip = await createSingleFileZip(
    join(packPreUploadDir, prePart.file),
    join(zipsPreUpload, `${prePart.name}.zip`),
    prePart.file,
    { method: 0 },
  );
  await assert.rejects(
    restoreRemoteDiagnosticBundle({
      zipsDir: zipsPreUpload,
      apiMetadata: {
        artifacts: [
          {
            id: 88001,
            name: prePart.name,
            size_in_bytes: prePartZip.zipSize,
            digest: `sha256:${prePartZip.zipSha256}`,
            expired: false,
            workflow_run: { id: Number(remoteId.runId), head_sha: remoteId.head },
          },
          {
            id: 88002,
            name: preIdxName,
            size_in_bytes: preIdxZip.zipSize,
            digest: `sha256:${preIdxZip.zipSha256}`,
            expired: false,
            workflow_run: { id: Number(remoteId.runId), head_sha: remoteId.head },
          },
        ],
      },
      outputDir: join(dir, "out-pre-upload"),
      expectedIdentity: remoteId,
      paths: ["c/error-context.md"],
    }),
    /requires explicit outcomes\.browserOutcome/,
  );

  // Tampered contradictory manifest stripping errors and forcing uploadComplete=true / partial=false rejects even for exact-path.
  const tamperedContradict = structuredClone(finPassFail.manifest);
  tamperedContradict.errors = [];
  tamperedContradict.uploadComplete = true;
  tamperedContradict.partial = false;
  const zipsTamperedContradict = join(dir, "zips-tampered-contradict");
  mkdirSync(zipsTamperedContradict, { recursive: true });
  for (const name of readdirSync(zipsPassFail)) {
    writeFileSync(join(zipsTamperedContradict, name), readFileSync(join(zipsPassFail, name)));
  }
  const apiTamperedContradict = await rezipManifestAndUpdateApi(
    zipsTamperedContradict,
    apiPassFail,
    tamperedContradict,
    "tampered-contradict",
  );
  await assert.rejects(
    restoreRemoteDiagnosticBundle({
      zipsDir: zipsTamperedContradict,
      apiMetadata: apiTamperedContradict,
      outputDir: join(dir, "out-tampered-contradict"),
      expectedIdentity: remoteId,
      paths: ["c/error-context.md"],
    }),
    /cannot claim uploadComplete=true|contradictory browserOutcome/,
  );

  // 5) Preserved normal failure case: failed report + browserOutcome="failure" + valid receipts remains full & clean transport.
  const srcNormalFail = buildSource("normal-fail", "failed", "expected failure context\n");
  const packNormalFailDir = join(dir, "pack-normal-fail");
  const packedNormalFail = await packDiagnosticEvidence(srcNormalFail, packNormalFailDir, remoteId);
  const finNormalFail = await finalizeDiagnosticUploads(
    packNormalFailDir,
    makeUploadReceipts(packedNormalFail.manifest),
    { expectedIdentity: remoteId, browserOutcome: "failure" },
  );
  assert.equal(finNormalFail.ok, false);
  assert.equal(finNormalFail.manifest.packComplete, true);
  assert.equal(finNormalFail.manifest.uploadComplete, true);
  assert.equal(finNormalFail.manifest.outcomes.upload, "complete");
  assert.equal(finNormalFail.manifest.testComplete, false);
  assert.deepEqual(finNormalFail.manifest.errors, []);

  // Also check missing browserOutcome on failed remote finalized index rejects.
  const zipsNormalFail = join(dir, "zips-normal-fail");
  const { apiMetadata: apiNormalFail } = await buildRemoteZipsAndApi(
    packNormalFailDir,
    zipsNormalFail,
    finNormalFail.manifest,
    remoteId,
  );
  const noBrowserFailManifest = structuredClone(finNormalFail.manifest);
  delete noBrowserFailManifest.outcomes.browserOutcome;
  const zipsNoBrowserFail = join(dir, "zips-no-browser-fail");
  mkdirSync(zipsNoBrowserFail, { recursive: true });
  for (const name of readdirSync(zipsNormalFail)) {
    writeFileSync(join(zipsNoBrowserFail, name), readFileSync(join(zipsNormalFail, name)));
  }
  const apiNoBrowserFail = await rezipManifestAndUpdateApi(
    zipsNoBrowserFail,
    apiNormalFail,
    noBrowserFailManifest,
    "no-browser-fail",
  );
  await assert.rejects(
    restoreRemoteDiagnosticBundle({
      zipsDir: zipsNoBrowserFail,
      apiMetadata: apiNoBrowserFail,
      outputDir: join(dir, "out-no-browser-fail"),
      expectedIdentity: remoteId,
    }),
    /requires explicit outcomes\.browserOutcome/,
  );

  const restoredNormalFail = await restoreRemoteDiagnosticBundle({
    zipsDir: zipsNormalFail,
    apiMetadata: apiNormalFail,
    outputDir: join(dir, "out-normal-fail-full"),
    expectedIdentity: remoteId,
  });
  assert.equal(restoredNormalFail.bundleStatus.verdict, "diagnostic-failed");
  assert.equal(restoredNormalFail.bundleStatus.browserOutcome, "failure");
  assert.equal(restoredNormalFail.bundleStatus.browserOutcomeContradiction, false);
  assert.equal(restoredNormalFail.bundleStatus.uploadComplete, true);
});


