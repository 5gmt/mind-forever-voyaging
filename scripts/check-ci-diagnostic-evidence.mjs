// Live isolated R4-shaped short failure probe for D2 diagnostic pack & restore.
// Triggers an INTENTIONAL assertion failure on the live app + canonical Parchment iframe
// with trace="off" (--trace-tier tier1) to verify R4 producer attachments, best-effort
// <=256 KiB state capture, deduplication, outer STORE ZIP overhead/CRC, and exact restore.
// Does NOT reproduce the historical R4 JA-return bug or claim remote Actions verification.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  buildDiagnosticUploadOutputs,
  finalizeDiagnosticUploads,
  packDiagnosticEvidence,
  remoteProfileLimits,
  restoreDiagnosticEvidence,
} from "./ci-diagnostic/evidence.mjs";
import { diagnosticProvenanceFileName } from "./ci-diagnostic/identity.mjs";
import { diagnosticReportFileName } from "./ci-diagnostic/reporter.mjs";
import { parseRunnerArgs, runDiagnostic } from "./ci-diagnostic/runner.mjs";
import { diagnosticStateSchema, maxTier1StateBytes } from "./ci-diagnostic/state-capture.mjs";
import { createSingleFileZip, verifyZipCrc } from "./ci-diagnostic/zip.mjs";

const rootDir = resolve(fileURLToPath(new URL("..", import.meta.url)));
const playwrightIndex = join(rootDir, "node_modules/@playwright/test/index.mjs");
if (!existsSync(playwrightIndex)) {
  throw new Error("Missing node_modules/@playwright/test; run npm ci before running check-ci-diagnostic-evidence.mjs");
}

function sha256Hex(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

async function assertPortAvailable(port, host = "127.0.0.1") {
  await new Promise((resolvePromise, rejectPromise) => {
    const server = createServer();
    server.unref();
    server.on("error", err => {
      rejectPromise(new Error(`Port ${host}:${port} must be free before running probe: ${err.message}`));
    });
    server.listen(port, host, () => {
      server.close(closeErr => (closeErr ? rejectPromise(closeErr) : resolvePromise()));
    });
  });
}

await assertPortAvailable(3100);

const workDir = await mkdtemp(join(tmpdir(), "amfv-d2-live-probe-"));
try {
  const probeSpecDir = join(workDir, "specs");
  await mkdir(probeSpecDir, { recursive: true });

  const pwImport = pathToFileURL(playwrightIndex).href;
  const stateCaptureImport = pathToFileURL(join(rootDir, "scripts/ci-diagnostic/state-capture.mjs")).href;
  const configPath = join(workDir, "playwright.diag-probe.config.mjs");

  await writeFile(
    configPath,
    `import { devices } from ${JSON.stringify(pwImport)};
const baseURL = "http://127.0.0.1:3100";
export default {
  testDir: ${JSON.stringify(probeSpecDir)},
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: "list",
  use: {
    baseURL,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
  ],
  webServer: {
    command: "npm run dev -- --hostname 127.0.0.1 --port 3100",
    cwd: ${JSON.stringify(rootDir)},
    url: baseURL,
    reuseExistingServer: false,
    timeout: 120_000,
  },
};
`,
  );

  await writeFile(
    join(probeSpecDir, "r4-failure-probe.spec.mjs"),
    `import { expect, test } from ${JSON.stringify(pwImport)};
import { writeFile } from "node:fs/promises";
import { captureTier1FailureState } from ${JSON.stringify(stateCaptureImport)};

async function attachEvidence(info, name, body, contentType = "application/json") {
  const ext = contentType === "image/png" ? "png" : contentType === "text/plain" ? "txt" : "json";
  const outPath = info.outputPath(\`\${name}.\${ext}\`);
  await writeFile(outPath, body);
  await info.attach(name, { path: outPath, contentType });
}

test("r4 production-shaped short intentional failure probe", async ({ page }, info) => {
  test.setTimeout(60_000);
  const started = performance.now();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");

  const intro = page.getByRole("dialog", { name: /A Mind Forever Voyaging/i });
  if (await intro.isVisible()) {
    await intro.getByRole("button", { name: /^Begin/ }).click();
  }
  const begin = page.getByRole("button", { name: /Begin the original story/i });
  await expect(begin).toBeEnabled({ timeout: 20_000 });
  await begin.click();

  const frame = page.frameLocator('iframe[src="/player.html"]');
  const host = frame.locator("#amfv-localized-presentation-host");
  await expect(host).toBeAttached({ timeout: 20_000 });
  await expect(page.locator("#command-input")).toBeEnabled({ timeout: 20_000 });

  const snapshot = [
    "# Reader",
    await page.locator("body").ariaSnapshot(),
    "# Player",
    await frame.locator("body").ariaSnapshot(),
  ].join("\\n\\n");
  await attachEvidence(info, "opening-probe-accessibility", snapshot, "text/plain");

  const observed = await frame.locator("body").evaluate(() => {
    const h = document.querySelector("#amfv-localized-presentation-host");
    const s = h?.querySelector(".story-presentation-scroll");
    const bridge = window.AMFVFirstReviewBridge?.read?.();
    const activeIdx = bridge?.presentation?.activeInput?.line ?? -1;
    const firstLine = h?.querySelector(".story-line") ?? s?.firstElementChild ?? h;
    return {
      inputId: bridge?.presentation?.lines?.[activeIdx]?.id ?? null,
      inputKind: bridge?.presentation?.activeInput?.kind ?? null,
      statusText: bridge?.statusText ?? null,
      hostHidden: h?.hasAttribute("hidden") ?? null,
      locale: h?.getAttribute("lang") ?? null,
      scroll: s ? { top: s.scrollTop, height: s.scrollHeight, clientHeight: s.clientHeight } : null,
      rect: firstLine?.getBoundingClientRect?.().toJSON?.() ?? null,
      clip: s?.getBoundingClientRect?.().toJSON?.() ?? null,
    };
  });

  try {
    // Deliberate synthetic failure predicate (NOT a real clipping failure or R4 JA-return bug).
    expect(
      { intentionalFailureProbe: true, reproducesR4KnownBug: false, syntheticCheck: "failed" },
      "intentional-d2-probe-failure",
    ).toEqual({ intentionalFailureProbe: true, reproducesR4KnownBug: false, syntheticCheck: "passed" });
  } catch (error) {
    const png = await page.screenshot({ timeout: 2_000 });
    const textGeometry = [{ name: "opening probe", visible: false, rect: observed.rect, clip: observed.clip }];
    await attachEvidence(
      info,
      "test-failed-r4-probe",
      JSON.stringify({ intentionalFailureProbe: true, expectedInput: observed.inputId, observed, reading: textGeometry }, null, 2) + "\\n",
    );
    await attachEvidence(info, "test-failed-r4-probe", png, "image/png");
    await attachEvidence(
      info,
      "first-review-runtime-observations",
      JSON.stringify({
        provenance: "Live Next.js app + canonical Parchment iframe intentional short probe",
        intentionalFailureProbe: true,
        reproducesR4KnownBug: false,
        controls: "classic",
        viewport: page.viewportSize(),
        checkpoints: ["opening-probe"],
        stalledInput: null,
        elapsedMs: Math.round(performance.now() - started),
        timeoutMs: info.timeout,
      }, null, 2) + "\\n",
    );
    await captureTier1FailureState(page, info, {
      intentionalFailureProbe: true,
      reproducesR4KnownBug: false,
      rawInputState: { inputId: observed.inputId, inputKind: observed.inputKind, statusText: observed.statusText },
      textGeometry,
    });
    throw error;
  }
});
`,
  );

  const outDir = join(workDir, "runner-out");
  const packDir = join(workDir, "pack-out");
  const zipsDir = join(workDir, "zips-out");
  const restoredDir = join(workDir, "restored-out");

  const opts = parseRunnerArgs([
    "--config",
    configPath,
    "--case",
    "r4-failure-probe.spec.mjs::r4 production-shaped short intentional failure probe::chromium",
    "--trace-tier",
    "tier1",
    "--allow-dirty",
    "--output",
    outDir,
  ]);
  const summary = await runDiagnostic(opts, { cwd: rootDir });

  assert.equal(summary.ok, false, "Probe must preserve intentional test failure");
  assert.equal(summary.exitStatus, 1);
  assert.equal(summary.acceptanceEligible, false);
  assert.equal(summary.evaluation.verdict, "diagnostic-failed");
  assert.equal(summary.outcomes.test, "failed");

  const packed = await packDiagnosticEvidence(outDir, packDir, summary.identity);
  assert.equal(packed.manifest.packComplete, true, `Pack failed: ${packed.manifest.errors.join("; ")}`);
  assert.equal(packed.manifest.testComplete, false);
  assert.equal(packed.manifest.parts.length, 1);
  assert.equal(packed.manifest.parts[0].tier, "tier1-triage");
  assert.ok(packed.manifest.totals.tier1PayloadBytes <= remoteProfileLimits.maxTier1PayloadBytes);
  assert.ok(!packed.manifest.entries.some(e => e.path.endsWith(".zip") || e.path.endsWith(".webm")));
  assert.ok(packed.manifest.totals.uniquePackedFiles <= packed.manifest.totals.packedFiles);

  const uploadOutputs = buildDiagnosticUploadOutputs(packDir, packed.manifest, { cwd: rootDir });
  assert.equal(uploadOutputs.part_count, "1");
  assert.equal(uploadOutputs.upload_allowed, "true");
  assert.ok(!/[*?[\]]/.test(uploadOutputs.part_01_path));

  // Verify outer STORE single-file ZIP overhead & CRC-32 on real packed payload and index.
  await mkdir(zipsDir, { recursive: true });
  const part = packed.manifest.parts[0];
  const partZipInfo = await createSingleFileZip(
    join(packDir, part.file),
    join(zipsDir, `${part.name}.zip`),
    part.file,
    { method: 0 },
  );
  assert.ok(partZipInfo.overheadBytes < remoteProfileLimits.maxOuterZipOverheadPerArtifactBytes);
  assert.equal((await verifyZipCrc(partZipInfo.zipPath)).fullCrcVerified, true);

  const finalized = await finalizeDiagnosticUploads(
    packDir,
    {
      part_01: {
        outcome: "success",
        outputs: {
          "artifact-id": "1001",
          "artifact-digest": partZipInfo.zipSha256,
        },
      },
    },
    { expectedIdentity: summary.identity, browserOutcome: "failure" },
  );
  assert.equal(finalized.ok, false, "Finalize must remain non-zero when browser test failed");
  assert.equal(finalized.manifest.uploadComplete, true);
  assert.equal(finalized.manifest.testComplete, false);

  const indexZipInfo = await createSingleFileZip(
    join(packDir, "manifest.json"),
    join(zipsDir, `${finalized.manifest.indexArtifact.name}.zip`),
    "manifest.json",
    { method: 0 },
  );
  assert.ok(indexZipInfo.overheadBytes < remoteProfileLimits.maxOuterZipOverheadPerArtifactBytes);
  assert.equal((await verifyZipCrc(indexZipInfo.zipPath)).fullCrcVerified, true);

  const restored = await restoreDiagnosticEvidence({
    indexPath: join(packDir, "manifest.json"),
    partsDir: packDir,
    outputDir: restoredDir,
    expectedIdentity: summary.identity,
  });
  assert.equal(restored.diagnosticOnly, true);
  assert.equal(restored.acceptanceEligible, false);
  assert.equal(restored.fullInventoryVerified, false);
  assert.equal(restored.metadataVerification.status, "verified");
  assert.equal(restored.metadataVerification.provenanceVerified, true);
  assert.equal(restored.metadataVerification.reportVerified, true);
  assert.equal(restored.metadataVerification.reportAttachmentClosureVerified, true);
  assert.equal(restored.metadataVerification.attachmentScope, "path-backed-only");
  assert.equal(restored.bundleStatus.source, "verified-restored-report");
  assert.equal(restored.bundleStatus.verdict, "diagnostic-failed");

  for (const requiredSuffix of [
    diagnosticProvenanceFileName,
    diagnosticReportFileName,
    "/error-context.md",
    "/test-failed-1.png",
    "/test-failed-r4-probe.json",
    "/test-failed-r4-probe.png",
    "/opening-probe-accessibility.txt",
    "/first-review-runtime-observations.json",
    "/diagnostic-state.json",
  ]) {
    const matched = restored.selectedPaths.find(p => p === requiredSuffix || p.endsWith(requiredSuffix));
    assert.ok(matched, `Missing restored Tier-1 path ending in ${requiredSuffix}: ${restored.selectedPaths.join(", ")}`);
    const restoredBytes = await readFile(join(restoredDir, matched));
    const originalBytes = await readFile(join(outDir, matched));
    assert.equal(sha256Hex(restoredBytes), sha256Hex(originalBytes));
  }

  const stateRel = restored.selectedPaths.find(p => p.endsWith("/diagnostic-state.json"));
  const stateBuf = await readFile(join(restoredDir, stateRel));
  assert.ok(stateBuf.length <= maxTier1StateBytes);
  const stateJson = JSON.parse(stateBuf.toString("utf8"));
  assert.equal(stateJson.schema, diagnosticStateSchema);
  assert.equal(stateJson.availability.domState, "available");
  assert.equal(stateJson.availability.playerFrame, "available");
  assert.equal(stateJson.availability.rawInputState, "provided");

  console.log(
    JSON.stringify(
      {
        probeVerified: true,
        intentionalFailureProbe: true,
        reproducesR4KnownBug: false,
        verdict: restored.bundleStatus.verdict,
        acceptanceEligible: restored.acceptanceEligible,
        metadataVerification: restored.metadataVerification,
        packComplete: packed.manifest.packComplete,
        uploadComplete: finalized.manifest.uploadComplete,
        parts: packed.manifest.parts.map(p => ({ name: p.name, tier: p.tier, size: p.size })),
        totals: packed.manifest.totals,
        partZipOverheadBytes: partZipInfo.overheadBytes,
        indexZipOverheadBytes: indexZipInfo.overheadBytes,
        restoredFiles: restored.files,
        restoredPaths: restored.selectedPaths,
        diagnosticStateBytes: stateBuf.length,
        diagnosticStateAvailability: stateJson.availability,
      },
      null,
      2,
    ),
  );
} finally {
  await rm(workDir, { recursive: true, force: true });
}
