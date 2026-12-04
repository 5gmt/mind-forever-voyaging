import { writeFile } from "node:fs/promises";

export const maxTier1StateBytes = 256 * 1024;
export const minTier1StateBytes = 512;
export const traceModes = new Set(["off", "lite", "screens", "chunk", "phase-restart", "full"]);

export function enforceTier1StateLimit(payload, maxBytes = maxTier1StateBytes) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < minTier1StateBytes) {
    throw new Error(`Invalid maxBytes for Tier-1 state: ${maxBytes}`);
  }
  const serialize = value => JSON.stringify(value, null, 2) + "\n";
  let json = serialize(payload);
  if (Buffer.byteLength(json) <= maxBytes) return { payload, json };

  const trimmed = structuredClone(payload);
  const omittedFields = new Set(Array.isArray(trimmed.omittedFields) ? trimmed.omittedFields : []);
  trimmed.truncated = true;
  trimmed.omittedFields = [...omittedFields];

  const markAndSerialize = () => {
    trimmed.omittedFields = [...omittedFields];
    json = serialize(trimmed);
    return Buffer.byteLength(json) <= maxBytes;
  };

  // 1) Trim oldest tail arrays first (keep latest state intact).
  for (const arrayHolder of [
    [trimmed, "readingTrace"],
    [trimmed, "lastInputs"],
    [trimmed, "phaseHistory"],
    [trimmed, "lastCheckpoints"],
    [trimmed.domState?.top, "readingTraceTail"],
    [trimmed.domState?.playerFrame, "readingTraceTail"],
  ]) {
    const [obj, key] = arrayHolder;
    while (obj && Array.isArray(obj[key]) && obj[key].length > 3) {
      obj[key] = obj[key].slice(Math.ceil(obj[key].length / 2));
      if (markAndSerialize()) return { payload: trimmed, json };
    }
  }

  // 2) Truncate long text fields.
  for (const field of ["errorMessage", "domCaptureError"]) {
    if (typeof trimmed[field] === "string" && trimmed[field].length > 512) {
      trimmed[field] = trimmed[field].slice(0, 512) + "\n...[truncated]";
      if (markAndSerialize()) return { payload: trimmed, json };
    }
  }

  // 3) Drop large caller-supplied or nested DOM blocks cleanly, recording every omitted key.
  const coreKeys = new Set([
    "schema", "capturedAt", "truncated", "omittedFields", "testTitle", "status",
    "errorMessage", "domCaptureError", "availability", "domState",
  ]);
  for (const key of Object.keys(trimmed).filter(k => !coreKeys.has(k)).reverse()) {
    delete trimmed[key];
    omittedFields.add(key);
    if (markAndSerialize()) return { payload: trimmed, json };
  }

  if (trimmed.domState && typeof trimmed.domState === "object") {
    for (const key of ["top", "playerFrame"]) {
      if (trimmed.domState[key] !== undefined && trimmed.domState[key] !== null) {
        delete trimmed.domState[key];
        omittedFields.add(`domState.${key}`);
        if (markAndSerialize()) return { payload: trimmed, json };
      }
    }
    delete trimmed.domState;
    omittedFields.add("domState");
    if (markAndSerialize()) return { payload: trimmed, json };
  }

  // 4) Hard bounded stub guarantee if metadata itself still exceeds maxBytes.
  const stub = {
    schema: trimmed.schema ?? "diagnostic-tier1-state-v1",
    capturedAt: trimmed.capturedAt ?? null,
    truncated: true,
    hardCapped: true,
    maxBytes,
    testTitle: typeof trimmed.testTitle === "string" ? trimmed.testTitle.slice(0, 120) : null,
    status: trimmed.status ?? null,
    omittedCount: omittedFields.size,
  };
  json = serialize(stub);
  if (Buffer.byteLength(json) > maxBytes) {
    stub.testTitle = null;
    delete stub.capturedAt;
    json = JSON.stringify(stub) + "\n";
  }
  return { payload: stub, json };
}

export async function captureTier1FailureState(page, testInfo, extra = {}, { maxBytes = maxTier1StateBytes } = {}) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < minTier1StateBytes) {
    throw new Error(`Invalid maxBytes for Tier-1 state: ${maxBytes}`);
  }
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
      let frameStatus = "absent";
      if (frame) {
        try {
          if (frame.contentDocument) {
            frameInfo = pickScrollGeometry(frame.contentDocument, "player-iframe");
            frameStatus = "available";
          } else {
            frameStatus = "inaccessible";
          }
        } catch {
          frameInfo = { scope: "player-iframe", error: "inaccessible" };
          frameStatus = "inaccessible";
        }
      }
      return {
        url: window.location.href,
        viewport: { width: window.innerWidth, height: window.innerHeight },
        top: topInfo,
        playerFrame: frameInfo,
        frameStatus,
      };
    });
  } catch (error) {
    domCaptureError = String(error);
  }

  const hasRawInput = Object.prototype.hasOwnProperty.call(extra, "rawInputState") ||
    Object.prototype.hasOwnProperty.call(extra, "inputId");
  const hasTextGeometry = Object.prototype.hasOwnProperty.call(extra, "textGeometry") ||
    Object.prototype.hasOwnProperty.call(extra, "reading");
  const hasReadingTrace = Boolean(domState?.top?.readingTraceTail?.length || domState?.playerFrame?.readingTraceTail?.length);

  const availability = {
    domState: domState ? "available" : "unavailable",
    playerFrame: domState?.frameStatus ?? "unavailable",
    readingTrace: hasReadingTrace ? "available" : "absent",
    rawInputState: hasRawInput ? "provided" : "unavailable-in-dom-only-probe",
    textGeometry: hasTextGeometry ? "provided" : "unavailable-in-dom-only-probe",
  };
  if (domState && "frameStatus" in domState) delete domState.frameStatus;

  const basePayload = {
    schema: "diagnostic-tier1-state-v1",
    capturedAt: new Date().toISOString(),
    truncated: false,
    omittedFields: [],
    testTitle: testInfo?.title ?? null,
    status: testInfo?.status ?? null,
    errorMessage: testInfo?.error?.message ?? null,
    domCaptureError,
    availability,
    domState,
    ...extra,
  };

  const { payload, json } = enforceTier1StateLimit(basePayload, maxBytes);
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
