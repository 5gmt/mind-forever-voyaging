import { writeFile } from "node:fs/promises";

export const maxTier1StateBytes = 256 * 1024;
export const traceModes = new Set(["off", "lite", "screens", "chunk", "phase-restart", "full"]);

function trimOldestHistory(payload, maxBytes) {
  let json = JSON.stringify(payload, null, 2) + "\n";
  if (Buffer.byteLength(json) <= maxBytes) return { payload, json };

  const trimmed = structuredClone(payload);
  trimmed.truncated = true;
  for (const key of ["readingTrace", "lastInputs", "phaseHistory", "lastCheckpoints"]) {
    while (Array.isArray(trimmed[key]) && trimmed[key].length > 5 && Buffer.byteLength(json) > maxBytes) {
      trimmed[key] = trimmed[key].slice(Math.ceil(trimmed[key].length / 2));
      json = JSON.stringify(trimmed, null, 2) + "\n";
    }
  }
  if (Buffer.byteLength(json) > maxBytes && typeof trimmed.errorMessage === "string" && trimmed.errorMessage.length > 4096) {
    trimmed.errorMessage = trimmed.errorMessage.slice(0, 4096) + "\n...[truncated]";
    json = JSON.stringify(trimmed, null, 2) + "\n";
  }
  return { payload: trimmed, json };
}

export async function captureTier1FailureState(page, testInfo, extra = {}, { maxBytes = maxTier1StateBytes } = {}) {
  let domState = null;
  let domCaptureError = null;
  try {
    domState = await page.evaluate(() => {
      const pickScrollGeometry = (doc, label) => {
        const host = doc.getElementById("amfv-localized-presentation-host");
        const surface = host?.querySelector(".story-presentation-scroll") ?? null;
        const buffer = [...doc.querySelectorAll(".BufferWindow")].at(-1) ?? null;
        const rect = el => {
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
        };
        const readingTrace = window.AMFVReadingTrace?.events ?? null;
        return {
          scope: label,
          mode: doc.documentElement?.dataset?.amfvPresentationMode ?? null,
          hostHidden: host ? Boolean(host.hidden) : null,
          hostRect: rect(host),
          surfaceScroll: surface ? {
            scrollTop: surface.scrollTop,
            scrollHeight: surface.scrollHeight,
            clientHeight: surface.clientHeight,
            rect: rect(surface),
          } : null,
          bufferScroll: buffer ? {
            scrollTop: buffer.scrollTop,
            scrollHeight: buffer.scrollHeight,
            clientHeight: buffer.clientHeight,
            rect: rect(buffer),
          } : null,
          activeTag: doc.activeElement?.tagName ?? null,
          activeClass: doc.activeElement?.className ?? null,
          readingTraceTail: Array.isArray(readingTrace) ? readingTrace.slice(-40) : null,
        };
      };

      const topInfo = pickScrollGeometry(document, "top");
      const frame = document.querySelector('iframe[src="/player.html"]');
      let frameInfo = null;
      try {
        if (frame?.contentDocument) frameInfo = pickScrollGeometry(frame.contentDocument, "player-iframe");
      } catch {
        frameInfo = { scope: "player-iframe", error: "inaccessible" };
      }
      return {
        url: window.location.href,
        viewport: { width: window.innerWidth, height: window.innerHeight },
        top: topInfo,
        playerFrame: frameInfo,
      };
    });
  } catch (error) {
    domCaptureError = String(error);
  }

  const basePayload = {
    schema: "diagnostic-tier1-state-v1",
    capturedAt: new Date().toISOString(),
    truncated: false,
    testTitle: testInfo?.title ?? null,
    status: testInfo?.status ?? null,
    errorMessage: testInfo?.error?.message ?? null,
    domCaptureError,
    domState,
    ...extra,
  };

  const { payload, json } = trimOldestHistory(basePayload, maxBytes);
  const path = testInfo.outputPath("diagnostic-state.json");
  await writeFile(path, json);
  await testInfo.attach("diagnostic-state", { path, contentType: "application/json" });
  return { path, payload, bytes: Buffer.byteLength(json) };
}

export function traceOptionsForMode(mode) {
  if (!traceModes.has(mode)) throw new Error(`Unknown trace mode: ${mode}`);
  if (mode === "off") return null;
  if (mode === "lite") return { screenshots: false, snapshots: false, sources: true };
  if (mode === "screens") return { screenshots: true, snapshots: false, sources: true };
  return { screenshots: true, snapshots: true, sources: true };
}

export function createPhaseTracer(context, mode = "full") {
  if (!traceModes.has(mode)) throw new Error(`Unknown trace mode: ${mode}`);
  const options = traceOptionsForMode(mode);
  const phases = [];
  let started = false;
  let activePhase = null;

  return {
    mode,
    phases,
    async begin() {
      if (!options) return;
      await context.tracing.start(options);
      if (mode === "chunk") await context.tracing.startChunk();
      started = true;
    },
    async startPhase(name) {
      if (activePhase) await this.endPhase(activePhase, { failed: false });
      activePhase = name;
      phases.push({ name, startedAt: Date.now(), kept: null });
    },
    async endPhase(name, { failed = false } = {}) {
      const entry = phases.findLast(p => p.name === name);
      if (entry) {
        entry.endedAt = Date.now();
        entry.kept = failed;
      }
      activePhase = null;
      if (!started || failed) return;
      if (mode === "chunk") {
        await context.tracing.stopChunk(); // Discard clean phase chunk without ending session.
        await context.tracing.startChunk();
      } else if (mode === "phase-restart") {
        await context.tracing.stop(); // Discard clean phase trace without ending session.
        await context.tracing.start(options);
      }
    },
    async finalize(outputPath, { failed = false } = {}) {
      if (!started) return { saved: false, path: null };
      started = false;
      if (!failed) {
        if (mode === "chunk") await context.tracing.stopChunk();
        await context.tracing.stop();
        return { saved: false, path: null };
      }
      if (mode === "chunk") {
        await context.tracing.stopChunk({ path: outputPath });
        await context.tracing.stop();
      } else {
        await context.tracing.stop({ path: outputPath });
      }
      return { saved: true, path: outputPath };
    },
  };
}
