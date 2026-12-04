// Runs a short, isolated production-shaped failure probe against the live R4 Next.js app
// + real Parchment iframe at 1440x900 with trace: "off" (Tier 1 only), verifying that:
// 1) Original failure is preserved without modifying or weakening any test in tests/e2e/.
// 2) R4 failure artifacts (test-failed-*.json/png, *-accessibility.txt, runtime-observations.json,
//    diagnostic-state.json, error-context.md, test-failed-1.png) are packed into a single Tier-1 part.
// 3) Zero trace.zip files are generated, and Tier-1 restores byte-for-byte with SHA-256 verification.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { restoreDiagnosticEvidence } from "./evidence.mjs";
import { parseRunnerArgs, runDiagnostic } from "./runner.mjs";

const rootDir = process.cwd();
const tmp = await mkdtemp(join(tmpdir(), "amfv-r4-probe-"));
try {
  const probeSpecDir = join(tmp, "specs");
  const { mkdir } = await import("node:fs/promises");
  await mkdir(probeSpecDir, { recursive: true });

  const pwImport = pathToFileURL(resolve("node_modules/@playwright/test/index.mjs")).href;
  const traceTiersImport = pathToFileURL(resolve("scripts/ci-diagnostic-spike/trace-tiers.mjs")).href;
  const configPath = join(tmp, "playwright.r4-probe.config.mjs");

  await writeFile(configPath, `import { devices } from ${JSON.stringify(pwImport)};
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
    trace: "off",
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
`);

  await writeFile(join(probeSpecDir, "r4-failure-probe.spec.mjs"), `import { expect, test } from ${JSON.stringify(pwImport)};
import { writeFile } from "node:fs/promises";
import { captureTier1FailureState } from ${JSON.stringify(traceTiersImport)};

async function attach(info, name, body, contentType = "application/json") {
  const ext = contentType === "image/png" ? "png" : contentType === "text/plain" ? "txt" : "json";
  const path = info.outputPath(name + "." + ext);
  await writeFile(path, body);
  await info.attach(name, { path, contentType });
}

test("r4 production-shaped short failure probe", async ({ page }, info) => {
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
  await attach(info, "opening-probe-accessibility", snapshot, "text/plain");

  const observed = await frame.locator("body").evaluate(() => {
    const h = document.querySelector("#amfv-localized-presentation-host");
    const s = h?.querySelector(".story-presentation-scroll");
    const bridge = window.AMFVFirstReviewBridge?.read?.();
    const firstLine = h?.querySelector(".story-line") ?? s?.firstElementChild ?? h;
    const rect = firstLine?.getBoundingClientRect?.().toJSON?.() ?? null;
    const clip = s?.getBoundingClientRect?.().toJSON?.() ?? null;
    return {
      inputId: bridge?.presentation?.lines?.[bridge?.presentation?.activeInput?.line ?? -1]?.id ?? null,
      inputKind: bridge?.presentation?.activeInput?.kind ?? null,
      statusText: bridge?.statusText ?? null,
      hostHidden: h?.hasAttribute("hidden") ?? null,
      locale: h?.getAttribute("lang") ?? null,
      focus: document.activeElement?.tagName ?? null,
      scroll: s ? { top: s.scrollTop, height: s.scrollHeight, clientHeight: s.clientHeight } : null,
      rect,
      clip,
    };
  });

  try {
    expect([{ name: "opening text", visible: false }], "r4-probe: visible text within the player clip")
      .toEqual([{ name: "opening text", visible: true }]);
  } catch (error) {
    const png = await page.screenshot({ timeout: 2000 });
    const textGeometry = [{ name: "opening text", visible: false, rect: observed.rect, clip: observed.clip }];
    await attach(info, "test-failed-r4-probe", JSON.stringify({
      expectedInput: observed.inputId,
      observed,
      reading: textGeometry,
    }, null, 2) + "\\n");
    await attach(info, "test-failed-r4-probe", png, "image/png");
    await attach(info, "first-review-runtime-observations", JSON.stringify({
      provenance: "Live R4 app + canonical Parchment iframe short failure probe",
      controls: "classic",
      viewport: page.viewportSize(),
      checkpoints: ["opening-probe"],
      stalledInput: null,
      elapsedMs: Math.round(performance.now() - started),
      timeoutMs: info.timeout,
    }, null, 2) + "\\n");
    await captureTier1FailureState(page, info, {
      rawInputState: { inputId: observed.inputId, inputKind: observed.inputKind, statusText: observed.statusText },
      textGeometry,
    });
    throw error;
  }
});
`);

  const outDir = join(tmp, "out");
  const packDir = join(tmp, "pack");
  const restoredDir = join(tmp, "restored");

  const opts = parseRunnerArgs([
    "--case", "r4-failure-probe.spec.mjs::r4 production-shaped short failure probe::chromium",
    "--trace-tier", "tier1",
    "--pack-policy", "tier1-only",
    "--config", configPath,
    "--output", outDir,
    "--pack-dir", packDir,
  ]);
  const summary = await runDiagnostic(opts);

  assert.equal(summary.executionOk, false, "Probe must preserve original test failure");
  assert.equal(summary.evaluation.verdict, "diagnostic-failed");
  assert.equal(summary.acceptanceEligible, false);
  assert.equal(summary.packOk, true, `Pack failed: ${JSON.stringify(summary.packed?.errors)}`);
  assert.equal(summary.packed.packComplete, true);
  assert.equal(summary.packed.parts.length, 1);
  assert.equal(summary.packed.parts[0].tier, "tier1-triage");
  assert.equal(summary.packed.tierSummary["tier3-full-trace"].files, 0);
  assert.equal(summary.packed.tierSummary["tier3-full-trace"].omittedFiles, 0);

  const restored = await restoreDiagnosticEvidence(
    join(packDir, "manifest.json"),
    packDir,
    restoredDir,
    summary.identity,
    { tiers: ["tier1-triage"], requireUploadReceipts: false },
  );

  const hasSuffix = suffix => restored.selectedPaths.some(p => p.endsWith(suffix));
  for (const required of [
    "ci-diagnostic-provenance.json",
    "ci-diagnostic-report.json",
    "/error-context.md",
    "/test-failed-1.png",
    "/test-failed-r4-probe.json",
    "/test-failed-r4-probe.png",
    "/opening-probe-accessibility.txt",
    "/first-review-runtime-observations.json",
    "/diagnostic-state.json",
  ]) {
    assert.ok(hasSuffix(required), `Missing restored Tier-1 R4 artifact matching ${required}: ${restored.selectedPaths.join(", ")}`);
  }

  const statePath = restored.selectedPaths.find(p => p.endsWith("/diagnostic-state.json"));
  const stateJson = JSON.parse(await readFile(join(restoredDir, statePath), "utf8"));
  assert.equal(stateJson.availability.domState, "available");
  assert.equal(stateJson.availability.rawInputState, "provided");
  assert.equal(stateJson.availability.textGeometry, "provided");
  assert.ok(typeof stateJson.rawInputState.inputId === "string" && stateJson.rawInputState.inputId.length > 0);

  const r4FailPath = restored.selectedPaths.find(p => p.endsWith("/test-failed-r4-probe.json"));
  const r4FailJson = JSON.parse(await readFile(join(restoredDir, r4FailPath), "utf8"));
  assert.ok(r4FailJson.observed.inputId);

  console.log(JSON.stringify({
    probeVerified: true,
    executionOk: summary.executionOk,
    verdict: summary.evaluation.verdict,
    acceptanceEligible: summary.acceptanceEligible,
    packComplete: summary.packed.packComplete,
    totals: summary.packed.totals,
    parts: summary.packed.parts,
    tierSummary: summary.packed.tierSummary,
    restoredFiles: restored.files,
    restoredPaths: restored.selectedPaths,
    observedInputId: r4FailJson.observed.inputId,
    observedStatus: r4FailJson.observed.statusText,
    diagnosticStateAvailability: stateJson.availability,
  }, null, 2));
} finally {
  await rm(tmp, { recursive: true, force: true });
}
