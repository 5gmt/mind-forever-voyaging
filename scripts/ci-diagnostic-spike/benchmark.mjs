import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import { packEvidence, restoreEvidence } from "../ci-evidence.mjs";
import {
  inspectZipIntegrity,
  packDiagnosticEvidence,
  payloadLimit,
  restoreDiagnosticEvidence,
} from "./evidence.mjs";
import { createPhaseTracer } from "./trace-tiers.mjs";

const baseIdentity = {
  repository: "5gmt/mind-forever-voyaging",
  commit: "a".repeat(40),
  base: "b".repeat(40),
  runId: "999001",
  runAttempt: "1",
};

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

async function dirStats(root) {
  let bytes = 0;
  let files = 0;
  try {
    const entries = await readdir(root, { withFileTypes: true });
    for (const entry of entries) {
      const full = join(root, entry.name);
      if (entry.isDirectory()) {
        const sub = await dirStats(full);
        bytes += sub.bytes;
        files += sub.files;
      } else if (entry.isFile()) {
        bytes += (await stat(full)).size;
        files += 1;
      }
    }
  } catch {
    return { bytes: 0, files: 0 };
  }
  return { bytes, files };
}

function makeFakeStoredZip(payloadBytes) {
  // Valid minimal ZIP with 1 stored entry + EOCD so inspectZipIntegrity verifies it as valid.
  const name = Buffer.from("test.trace");
  const data = randomBytes(payloadBytes);
  const localHeader = Buffer.alloc(30 + name.length);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt32LE(data.length, 18);
  localHeader.writeUInt32LE(data.length, 22);
  localHeader.writeUInt16LE(name.length, 26);
  name.copy(localHeader, 30);

  const cdOffset = localHeader.length + data.length;
  const cd = Buffer.alloc(46 + name.length);
  cd.writeUInt32LE(0x02014b50, 0);
  cd.writeUInt16LE(20, 4);
  cd.writeUInt16LE(20, 6);
  cd.writeUInt32LE(data.length, 20);
  cd.writeUInt32LE(data.length, 24);
  cd.writeUInt16LE(name.length, 28);
  cd.writeUInt32LE(0, 42);
  name.copy(cd, 46);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);
  return Buffer.concat([localHeader, data, cd, eocd]);
}

async function createBoundedSyntheticFixture(root) {
  const source = join(root, "source");
  await mkdir(join(source, "case-a-fail"), { recursive: true });
  await mkdir(join(source, "case-b-fail"), { recursive: true });
  await mkdir(join(source, "case-c-pass"), { recursive: true });

  // Shared checkpoint PNGs (simulating byte-identical deduplicated prefix attachments).
  const sharedPng = randomBytes(180 * 1024);
  const uniqueFailPngA = randomBytes(200 * 1024);
  const uniqueFailPngB = randomBytes(200 * 1024);
  const errorContextMd = "# Error Context\n" + Array.from({ length: 1600 }, (_, i) => `line ${i}: reading state checkpoint snapshot verified`).join("\n") + "\n";
  const diagState = JSON.stringify({
    schema: "diagnostic-tier1-state-v1",
    viewport: { width: 1440, height: 900 },
    playerFrame: { hostHidden: false, surfaceScroll: { scrollTop: 1420, scrollHeight: 3890, clientHeight: 820 } },
    lastInputs: ["WAIT FOR 1 MINUTE", "OUT", "UP", "NW", "LOOK"],
  }, null, 2) + "\n";

  for (let i = 0; i < 6; i++) {
    const jsonBody = JSON.stringify({ step: i, place: "KENNEDY-PARK", ok: true, transcriptTail: "sample ".repeat(200) }) + "\n";
    for (const dir of ["case-a-fail", "case-b-fail", "case-c-pass"]) {
      await writeFile(join(source, dir, `checkpoint-${i}.png`), sharedPng);
      await writeFile(join(source, dir, `checkpoint-${i}.json`), jsonBody);
      await writeFile(join(source, dir, `checkpoint-${i}.txt`), `AX snapshot ${i}\n`.repeat(80));
    }
  }

  await writeFile(join(source, "case-a-fail/error-context.md"), errorContextMd);
  await writeFile(join(source, "case-a-fail/test-failed-1.png"), uniqueFailPngA);
  await writeFile(join(source, "case-a-fail/diagnostic-state.json"), diagState);
  await writeFile(join(source, "case-a-fail/trace.zip"), makeFakeStoredZip(10 * 1024 * 1024));
  await writeFile(join(source, "case-a-fail/bounded-trace.zip"), makeFakeStoredZip(800 * 1024));

  await writeFile(join(source, "case-b-fail/error-context.md"), errorContextMd.replace("line 0:", "line 0 (case-b):"));
  await writeFile(join(source, "case-b-fail/test-failed-1.png"), uniqueFailPngB);
  await writeFile(join(source, "case-b-fail/diagnostic-state.json"), diagState);
  await writeFile(join(source, "case-b-fail/trace.zip"), makeFakeStoredZip(16 * 1024 * 1024));
  await writeFile(join(source, "case-b-fail/bounded-trace.zip"), makeFakeStoredZip(950 * 1024));

  const prodIdentity = { ...baseIdentity, group: "transit-desktop" };
  const diagIdentity = {
    ...baseIdentity,
    scope: "transit-desktop",
    selectorMode: "group",
    selectedGroups: ["transit-desktop"],
    selectedIds: ["case-a", "case-b", "case-c"],
    mode: "diagnostic-only",
    acceptanceEligible: false,
  };

  const report = {
    schema: "diagnostic-spike-v1",
    mode: "diagnostic-only",
    acceptanceEligible: false,
    status: "failed",
    expected: [
      { id: "case-a", title: "case-a-fail" },
      { id: "case-b", title: "case-b-fail" },
      { id: "case-c", title: "case-c-pass" },
    ],
    results: [
      {
        id: "case-a",
        status: "failed",
        retry: 0,
        durationMs: 240000,
        timeoutMs: 540000,
        errors: ["Error: sample failure A"],
        attachments: [
          { name: "error-context", path: "case-a-fail/error-context.md", contentType: "text/markdown" },
          { name: "screenshot", path: "case-a-fail/test-failed-1.png", contentType: "image/png" },
          { name: "diagnostic-state", path: "case-a-fail/diagnostic-state.json", contentType: "application/json" },
          { name: "trace", path: "case-a-fail/trace.zip", contentType: "application/zip" },
        ],
      },
      {
        id: "case-b",
        status: "failed",
        retry: 0,
        durationMs: 391000,
        timeoutMs: 540000,
        errors: ["Error: sample failure B"],
        attachments: [
          { name: "error-context", path: "case-b-fail/error-context.md", contentType: "text/markdown" },
          { name: "screenshot", path: "case-b-fail/test-failed-1.png", contentType: "image/png" },
          { name: "diagnostic-state", path: "case-b-fail/diagnostic-state.json", contentType: "application/json" },
          { name: "trace", path: "case-b-fail/trace.zip", contentType: "application/zip" },
        ],
      },
      {
        id: "case-c",
        status: "passed",
        retry: 0,
        durationMs: 12000,
        timeoutMs: 120000,
        errors: [],
        attachments: [],
      },
    ],
    errors: [],
  };

  await writeFile(join(source, "ci-provenance.json"), JSON.stringify(prodIdentity, null, 2) + "\n");
  await writeFile(join(source, "ci-test-report.json"), JSON.stringify({
    expected: report.expected,
    results: report.results,
    errors: [],
    status: "failed",
  }, null, 2) + "\n");
  await writeFile(join(source, "ci-diagnostic-provenance.json"), JSON.stringify(diagIdentity, null, 2) + "\n");
  await writeFile(join(source, "ci-diagnostic-report.json"), JSON.stringify(report, null, 2) + "\n");
  return { source, prodIdentity, diagIdentity };
}

export async function benchmarkSyntheticFixture(iterations = 3) {
  const dir = await mkdtemp(join(tmpdir(), "amfv-bench-pack-"));
  try {
    const { source, prodIdentity, diagIdentity } = await createBoundedSyntheticFixture(dir);
    const sourceBytes = (await dirStats(source)).bytes;
    const caseBTriagePaths = ["case-b-fail/error-context.md", "case-b-fail/test-failed-1.png"];

    const configs = [
      { name: "prod-current-10MiB-part-limit", kind: "prod", limit: 10 * 1024 * 1024 },
      { name: "prod-current-192MiB-part-limit", kind: "prod", limit: payloadLimit },
      { name: "spike-tier1-only", kind: "spike", policy: "tier1-only" },
      { name: "spike-tier1+bounded", kind: "spike", policy: "tier1+bounded" },
      { name: "spike-all-tiers-isolated", kind: "spike", policy: "all" },
    ];

    const results = [];
    for (const cfg of configs) {
      const packMs = [];
      const restoreTriageMs = [];
      let lastSummary = null;

      for (let i = 0; i < iterations; i++) {
        const dest = join(dir, `${cfg.name}-dest-${i}`);
        const out = join(dir, `${cfg.name}-out-${i}`);
        if (cfg.kind === "prod") {
          const t0 = performance.now();
          const manifest = await packEvidence(source, dest, prodIdentity, { limit: cfg.limit });
          packMs.push(performance.now() - t0);
          // Populate upload receipts in memory & index so restoreEvidence can run.
          for (const [idx, part] of manifest.parts.entries()) {
            part.uploaded = true;
            part.receipt = { id: String(idx + 1), digest: part.sha256 };
          }
          manifest.uploadComplete = true;
          await writeFile(join(dest, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");

          const neededParts = new Set();
          for (const rel of caseBTriagePaths) {
            const entry = manifest.entries.find(e => e.path === rel);
            const obj = manifest.objects.find(o => o.id === entry.object);
            for (const s of obj.slices) neededParts.add(s.part);
          }
          const minDownloadBytes = manifest.parts
            .filter(p => neededParts.has(p.name))
            .reduce((n, p) => n + p.size, 0);

          const r0 = performance.now();
          const restored = await restoreEvidence(join(dest, "manifest.json"), dest, out, prodIdentity, {
            diagnostic: true,
            paths: caseBTriagePaths,
          });
          restoreTriageMs.push(performance.now() - r0);
          const destBytes = (await dirStats(dest)).bytes;

          lastSummary = {
            name: cfg.name,
            sourceBytes,
            packedBytes: manifest.totals.payloadBytes,
            peakDiskBytes: sourceBytes + destBytes,
            parts: manifest.parts.length,
            caseBTriageDownloadBytes: minDownloadBytes,
            caseBTriageParts: neededParts.size,
            restoredFiles: restored.files,
          };
        } else {
          const t0 = performance.now();
          const manifest = await packDiagnosticEvidence(source, dest, diagIdentity, { policy: cfg.policy });
          packMs.push(performance.now() - t0);
          for (const [idx, part] of manifest.parts.entries()) {
            part.uploaded = true;
            part.receipt = { id: String(idx + 1), digest: part.sha256 };
          }
          manifest.uploadComplete = true;
          await writeFile(join(dest, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");

          const tier1Parts = manifest.parts.filter(p => p.tier === "tier1-triage");
          const minDownloadBytes = tier1Parts.reduce((n, p) => n + p.size, 0);

          const r0 = performance.now();
          const restored = await restoreDiagnosticEvidence(join(dest, "manifest.json"), dest, out, diagIdentity, {
            tiers: ["tier1-triage"],
          });
          restoreTriageMs.push(performance.now() - r0);
          const destBytes = (await dirStats(dest)).bytes;

          lastSummary = {
            name: cfg.name,
            sourceBytes,
            packedBytes: manifest.totals.payloadBytes,
            peakDiskBytes: sourceBytes + destBytes,
            parts: manifest.parts.length,
            caseBTriageDownloadBytes: minDownloadBytes,
            caseBTriageParts: tier1Parts.length,
            restoredFiles: restored.files,
            omittedFiles: manifest.totals.omittedFiles,
            omittedBytes: manifest.totals.omittedBytes,
          };
        }
        await rm(dest, { recursive: true, force: true });
        await rm(out, { recursive: true, force: true });
      }

      results.push({
        ...lastSummary,
        packMedianMs: Number(median(packMs).toFixed(1)),
        restoreTriageMedianMs: Number(median(restoreTriageMs).toFixed(1)),
      });
    }
    return { iterations, results };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function benchmarkBrowserTraceTiers(iterations = 3) {
  const dir = await mkdtemp(join(tmpdir(), "amfv-bench-browser-"));
  const modes = ["off", "lite", "screens", "chunk", "phase-restart", "full"];
  const browser = await chromium.launch({ headless: true });
  try {
    const out = [];
    for (const mode of modes) {
      const totalMsList = [];
      const stopMsList = [];
      const peakTempBytesList = [];
      const zipBytesList = [];
      let validEocd = null;

      for (let iter = 0; iter < iterations; iter++) {
        const iterDir = join(dir, `${mode}-${iter}`);
        const tracesDir = join(iterDir, "traces");
        await mkdir(iterDir, { recursive: true });
        // Launch per-mode with dedicated tracesDir? Use browser context with explicit tracesDir isn't on context;
        // launch per run with tracesDir so peak temp bytes are isolated and accurate.
        const b = await chromium.launch({ headless: true, tracesDir });
        try {
          const context = await b.newContext({ viewport: { width: 1440, height: 900 } });
          const page = await context.newPage();
          await page.setContent("<main id='app'><div id='log' style='height:500px;overflow:auto'></div></main>");
          const tracer = createPhaseTracer(context, mode);
          const t0 = performance.now();
          await tracer.begin();
          let peakTempBytes = 0;

          for (const [pIdx, phase] of ["prefix-A", "prefix-B", "failure-phase"].entries()) {
            await tracer.startPhase(phase);
            for (let step = 0; step < 30; step++) {
              await page.evaluate(([p, s]) => {
                const log = document.getElementById("log");
                const node = document.createElement("p");
                node.textContent = `${p}:${s} ` + "transcript-data-".repeat(10);
                log.appendChild(node);
                log.scrollTop = log.scrollHeight;
              }, [phase, step]);
            }
            const before = (await dirStats(tracesDir)).bytes;
            peakTempBytes = Math.max(peakTempBytes, before);
            const failed = pIdx === 2;
            await tracer.endPhase(phase, { failed });
            const after = (await dirStats(tracesDir)).bytes;
            peakTempBytes = Math.max(peakTempBytes, after);
          }

          const tracePath = join(iterDir, "trace.zip");
          const s0 = performance.now();
          const fin = await tracer.finalize(tracePath, { failed: true });
          const stopMs = performance.now() - s0;
          const totalMs = performance.now() - t0;

          let zipBytes = 0;
          if (fin.saved) {
            zipBytes = (await stat(tracePath)).size;
            validEocd = (await inspectZipIntegrity(tracePath)).validEocd;
          }
          totalMsList.push(totalMs);
          stopMsList.push(stopMs);
          peakTempBytesList.push(peakTempBytes);
          zipBytesList.push(zipBytes);
          await context.close();
        } finally {
          await b.close();
        }
        await rm(iterDir, { recursive: true, force: true });
      }

      out.push({
        mode,
        iterations,
        totalMedianMs: Math.round(median(totalMsList)),
        stopMedianMs: Math.round(median(stopMsList)),
        peakTempDiskBytes: Math.round(median(peakTempBytesList)),
        finalTraceZipBytes: Math.round(median(zipBytesList)),
        validEocd,
      });
    }
    return out;
  } finally {
    await browser.close();
    await rm(dir, { recursive: true, force: true });
  }
}

// Modeled directly from tiny index manifests observed in GitHub Actions runs #47091690455 and #47236892473.
export function modelRealCiRuns() {
  const transitDesktopAtt1 = {
    run: "#47236892473 attempt 1 (browser-e2e transit-desktop, 2 failed / 6 cases)",
    observedTotals: {
      files: 795,
      uniqueFiles: 336,
      originalBytes: 1705729025,
      uniqueBytes: 1643202410,
      packedBytes: 1630489832,
      parts: 9,
    },
    categories: {
      triageMetaAndFailedFilesBytes: 115038 + 202673 + 114019 + 199035, // 630,765 B (error-context + test-failed png x2)
      classicTraceBytes: 601133969,
      guidedTraceBytes: 982078429,
      acceptanceCheckpointsPackedBytes: 51376789,
    },
    comparison: {
      currentDownloadToInspectGuidedTriageBytes: 201326822, // diagnostic-03 ZIP alone
      currentDownloadToInspectBothFailedTriageBytes: 201326822 * 2, // diagnostic-01 + diagnostic-03
      tieredTriageOnlyDownloadBytes: 630765 + 85000, // ~0.72 MB (triage files + tiny report/provenance + index)
      tieredKeepAllTotalUploadBytes: 630765 + 601133969 + 982078429 + 51376789,
      // Wait: classicTrace + guidedTrace already exceed 9*192 MiB if uncompressed headers added, wait:
      // 601.1M + 982.1M + 51.4M = 1,634.6 MB -> fits in 9 parts at 192 MiB = 201.3 MiB/part (9*201.3 = 1,811.9 MB)!
      tieredTier1OnlyUploadBytes: 630765 + 85000,
    },
  };
  return transitDesktopAtt1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const iterations = Number(process.argv[2] ?? "3");
  const chromiumVersion = chromium.executablePath();
  const [synthetic, browserTiers] = await Promise.all([
    benchmarkSyntheticFixture(iterations),
    benchmarkBrowserTraceTiers(iterations),
  ]);
  const realIndexModel = modelRealCiRuns();
  console.log(JSON.stringify({
    environment: {
      node: process.version,
      platform: `${process.platform}-${process.arch}`,
      chromiumExecutable: chromiumVersion,
      playwrightVersion: JSON.parse(await readFile("node_modules/@playwright/test/package.json", "utf8")).version,
    },
    synthetic,
    browserTiers,
    realIndexModel,
  }, null, 2));
}
