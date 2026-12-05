import { writeFile } from "node:fs/promises";

export const diagnosticStateSchema = "ci-diagnostic-tier1-state-v1";
export const maxTier1StateBytes = 256 * 1024; // 256 KiB
export const minTier1StateBytes = 512;
export const defaultCaptureTimeoutMs = 1500;
export const maxCaptureTimeoutMs = 5000;

function normalizeJsonValue(value, seen = new WeakSet(), depth = 0) {
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return value;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : String(value);
  }
  if (typeof value === "bigint") {
    return value.toString();
  }
  if (typeof value === "undefined" || typeof value === "function" || typeof value === "symbol") {
    return undefined;
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
      ...(typeof value.stack === "string" ? { stack: value.stack.slice(0, 2048) } : {}),
    };
  }
  if (typeof value === "object") {
    if (seen.has(value)) {
      return "[Circular]";
    }
    if (depth >= 12) {
      return "[MaxDepth]";
    }
    seen.add(value);
    try {
      if (Array.isArray(value)) {
        return value.map(item => {
          const normalized = normalizeJsonValue(item, seen, depth + 1);
          return normalized === undefined ? null : normalized;
        });
      }
      if (typeof value.toJSON === "function") {
        return normalizeJsonValue(value.toJSON(), seen, depth + 1);
      }
      const out = {};
      for (const [key, val] of Object.entries(value)) {
        const normalized = normalizeJsonValue(val, seen, depth + 1);
        if (normalized !== undefined) {
          out[key] = normalized;
        }
      }
      return out;
    } finally {
      seen.delete(value);
    }
  }
  return String(value);
}

function trimStringsInPlace(node, maxLen) {
  let changed = false;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      const val = node[i];
      if (typeof val === "string" && val.length > maxLen) {
        node[i] = val.slice(0, maxLen) + "...[trimmed]";
        changed = true;
      } else if (val && typeof val === "object") {
        if (trimStringsInPlace(val, maxLen)) changed = true;
      }
    }
    return changed;
  }
  if (node && typeof node === "object") {
    for (const [key, val] of Object.entries(node)) {
      if (typeof val === "string" && val.length > maxLen) {
        node[key] = val.slice(0, maxLen) + "...[trimmed]";
        changed = true;
      } else if (val && typeof val === "object") {
        if (trimStringsInPlace(val, maxLen)) changed = true;
      }
    }
  }
  return changed;
}

function trimArraysInPlace(node, maxLen) {
  let changed = false;
  if (Array.isArray(node)) {
    if (node.length > maxLen) {
      node.length = maxLen;
      changed = true;
    }
    for (const item of node) {
      if (item && typeof item === "object" && trimArraysInPlace(item, maxLen)) {
        changed = true;
      }
    }
    return changed;
  }
  if (node && typeof node === "object") {
    for (const val of Object.values(node)) {
      if (val && typeof val === "object" && trimArraysInPlace(val, maxLen)) {
        changed = true;
      }
    }
  }
  return changed;
}

export function enforceTier1StateLimit(payload, maxBytes = maxTier1StateBytes) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < minTier1StateBytes || maxBytes > maxTier1StateBytes) {
    throw new Error(
      `Invalid maxBytes for Tier-1 state: expected integer in [${minTier1StateBytes}, ${maxTier1StateBytes}], got ${String(maxBytes)}`,
    );
  }

  const normalized = normalizeJsonValue(payload);
  const trimmed = normalized && typeof normalized === "object" && !Array.isArray(normalized)
    ? normalized
    : { value: normalized };

  trimmed.schema = diagnosticStateSchema;
  if (typeof trimmed.truncated !== "boolean") trimmed.truncated = false;
  const omittedFields = new Set(Array.isArray(trimmed.omittedFields) ? trimmed.omittedFields.map(String) : []);
  if (!trimmed.availability || typeof trimmed.availability !== "object" || Array.isArray(trimmed.availability)) {
    trimmed.availability = {};
  }

  const serialize = obj => JSON.stringify(obj) + "\n";
  const syncMeta = () => {
    trimmed.omittedFields = [...omittedFields].sort();
    trimmed.truncated = trimmed.truncated || omittedFields.size > 0;
  };
  const fits = () => {
    syncMeta();
    const json = serialize(trimmed);
    return Buffer.byteLength(json, "utf8") <= maxBytes ? json : null;
  };

  let json = fits();
  if (json) return { payload: trimmed, json, bytes: Buffer.byteLength(json, "utf8") };

  trimmed.truncated = true;

  // 1) Shrink oversized strings progressively while preserving field structure.
  for (const strMaxLen of [4096, 1024, 256, 80]) {
    let stringTrimmed = false;
    for (const key of Object.keys(trimmed)) {
      if (key === "schema" || key === "capturedAt" || key === "omittedFields" || key === "availability") continue;
      const val = trimmed[key];
      if (typeof val === "string" && val.length > strMaxLen) {
        trimmed[key] = val.slice(0, strMaxLen) + "...[trimmed]";
        stringTrimmed = true;
        if (key === "rawInputState" || key === "textGeometry") {
          trimmed.availability[key] = "trimmed";
        }
      } else if (val && typeof val === "object") {
        if (trimStringsInPlace(val, strMaxLen)) {
          stringTrimmed = true;
          if (key === "rawInputState" || key === "textGeometry") {
            trimmed.availability[key] = "trimmed";
          } else if (key === "domState") {
            if (trimmed.availability.domState === "available") trimmed.availability.domState = "trimmed";
          }
        }
      }
    }
    if (stringTrimmed) {
      omittedFields.add(`strings>${strMaxLen}`);
      json = fits();
      if (json) return { payload: trimmed, json, bytes: Buffer.byteLength(json, "utf8") };
    }
  }

  // 2) Bound large arrays (such as readingTraceTail).
  for (const arrMaxLen of [20, 5, 1]) {
    let arrayTrimmed = false;
    for (const key of Object.keys(trimmed)) {
      if (key === "omittedFields" || key === "availability") continue;
      if (trimmed[key] && typeof trimmed[key] === "object" && trimArraysInPlace(trimmed[key], arrMaxLen)) {
        arrayTrimmed = true;
      }
    }
    if (arrayTrimmed) {
      omittedFields.add(`arrays>${arrMaxLen}`);
      if (trimmed.availability.readingTrace === "available") {
        trimmed.availability.readingTrace = "trimmed";
      }
      json = fits();
      if (json) return { payload: trimmed, json, bytes: Buffer.byteLength(json, "utf8") };
    }
  }

  // 3) Drop extra caller-supplied fields in reverse order, keeping core metadata as long as possible.
  const coreKeys = new Set([
    "schema",
    "capturedAt",
    "truncated",
    "omittedFields",
    "testTitle",
    "status",
    "errorMessage",
    "captureTimedOut",
    "domCaptureError",
    "availability",
    "domState",
  ]);
  for (const key of Object.keys(trimmed).filter(k => !coreKeys.has(k)).reverse()) {
    delete trimmed[key];
    omittedFields.add(key);
    if (Object.hasOwn(trimmed.availability, key)) {
      trimmed.availability[key] = "omitted-budget";
    }
    json = fits();
    if (json) return { payload: trimmed, json, bytes: Buffer.byteLength(json, "utf8") };
  }

  // 4) Drop nested DOM blocks cleanly and mark availability as omitted-budget.
  if (trimmed.domState && typeof trimmed.domState === "object") {
    for (const subKey of ["playerFrame", "top", "bridge"]) {
      if (Object.hasOwn(trimmed.domState, subKey) && trimmed.domState[subKey] !== null && trimmed.domState[subKey] !== undefined) {
        delete trimmed.domState[subKey];
        omittedFields.add(`domState.${subKey}`);
        if (subKey === "playerFrame") {
          trimmed.availability.playerFrame = "omitted-budget";
        }
        json = fits();
        if (json) return { payload: trimmed, json, bytes: Buffer.byteLength(json, "utf8") };
      }
    }
    delete trimmed.domState;
    omittedFields.add("domState");
    trimmed.availability.domState = "omitted-budget";
    if (trimmed.availability.readingTrace === "available" || trimmed.availability.readingTrace === "trimmed") {
      trimmed.availability.readingTrace = "omitted-budget";
    }
    json = fits();
    if (json) return { payload: trimmed, json, bytes: Buffer.byteLength(json, "utf8") };
  }

  // 5) Drop errorMessage if still oversized.
  if (typeof trimmed.errorMessage === "string" && trimmed.errorMessage.length > 0) {
    delete trimmed.errorMessage;
    omittedFields.add("errorMessage");
    json = fits();
    if (json) return { payload: trimmed, json, bytes: Buffer.byteLength(json, "utf8") };
  }

  // 6) Guaranteed hard-bounded stub even at minTier1StateBytes (512 bytes).
  const stub = {
    schema: diagnosticStateSchema,
    capturedAt: typeof trimmed.capturedAt === "string" ? trimmed.capturedAt : null,
    truncated: true,
    hardCapped: true,
    maxBytes,
    testTitle: typeof trimmed.testTitle === "string" ? trimmed.testTitle.slice(0, 80) : null,
    status: typeof trimmed.status === "string" ? trimmed.status : null,
    captureTimedOut: Boolean(trimmed.captureTimedOut),
    availability: trimmed.availability,
    omittedCount: omittedFields.size,
  };
  json = serialize(stub);
  if (Buffer.byteLength(json, "utf8") > maxBytes) {
    delete stub.availability;
    stub.testTitle = typeof stub.testTitle === "string" ? stub.testTitle.slice(0, 40) : null;
    json = serialize(stub);
  }
  if (Buffer.byteLength(json, "utf8") > maxBytes) {
    stub.testTitle = null;
    delete stub.capturedAt;
    json = serialize(stub);
  }
  return { payload: stub, json, bytes: Buffer.byteLength(json, "utf8") };
}

function buildPageDomCaptureScript() {
  return () => {
    const pickScrollGeometry = (doc, label) => {
      const host = doc.getElementById("amfv-localized-presentation-host");
      const surface = host?.querySelector(".story-presentation-scroll") ?? null;
      const buffer = [...doc.querySelectorAll(".BufferWindow")].at(-1) ?? null;
      const rect = el => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
      };
      const readingTrace = doc.defaultView?.AMFVReadingTrace?.events ?? null;
      return {
        scope: label,
        mode: doc.documentElement?.dataset?.amfvPresentationMode ?? null,
        hostHidden: host ? Boolean(host.hidden) : null,
        hostRect: rect(host),
        surfaceScroll: surface
          ? {
              scrollTop: surface.scrollTop,
              scrollHeight: surface.scrollHeight,
              clientHeight: surface.clientHeight,
              rect: rect(surface),
            }
          : null,
        bufferScroll: buffer
          ? {
              scrollTop: buffer.scrollTop,
              scrollHeight: buffer.scrollHeight,
              clientHeight: buffer.clientHeight,
              rect: rect(buffer),
            }
          : null,
        activeTag: doc.activeElement?.tagName ?? null,
        activeClass: typeof doc.activeElement?.className === "string" ? doc.activeElement.className : null,
        readingTraceTail: Array.isArray(readingTrace) ? readingTrace.slice(-40) : null,
      };
    };

    const topInfo = pickScrollGeometry(document, "top");
    const frame = document.querySelector('iframe[src="/player.html"]');
    let frameInfo = null;
    let frameStatus = "absent";
    let bridgeSummary = null;
    if (frame) {
      try {
        if (frame.contentDocument) {
          frameInfo = pickScrollGeometry(frame.contentDocument, "player-iframe");
          frameStatus = "available";
          const bridge = frame.contentWindow?.AMFVFirstReviewBridge?.read?.() ?? null;
          if (bridge) {
            const activeLine = bridge.presentation?.activeInput?.line;
            bridgeSummary = {
              inputId: typeof activeLine === "number" ? (bridge.presentation?.lines?.[activeLine]?.id ?? null) : null,
              inputKind: bridge.presentation?.activeInput?.kind ?? null,
              statusText: bridge.statusText ?? null,
            };
          }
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
      bridge: bridgeSummary,
      frameStatus,
    };
  };
}

export async function captureTier1FailureState(
  page,
  testInfo,
  extra = {},
  { maxBytes = maxTier1StateBytes, timeoutMs = defaultCaptureTimeoutMs } = {},
) {
  let effectiveTimeoutMs = defaultCaptureTimeoutMs;
  if (typeof timeoutMs === "number" && Number.isFinite(timeoutMs) && timeoutMs > 0) {
    effectiveTimeoutMs = Math.min(maxCaptureTimeoutMs, Math.max(1, Math.floor(timeoutMs)));
  }

  let effectiveMaxBytes = maxTier1StateBytes;
  if (Number.isSafeInteger(maxBytes) && maxBytes >= minTier1StateBytes && maxBytes <= maxTier1StateBytes) {
    effectiveMaxBytes = maxBytes;
  }

  let domState = null;
  let domCaptureError = null;
  let captureTimedOut = false;
  let timer = null;

  try {
    if (!page || typeof page.evaluate !== "function") {
      domCaptureError = "Page object unavailable for DOM state capture";
    } else {
      const timeoutPromise = new Promise(resolve => {
        timer = setTimeout(() => {
          captureTimedOut = true;
          resolve({ timedOut: true });
        }, effectiveTimeoutMs);
      });
      const evalPromise = Promise.resolve()
        .then(() => page.evaluate(buildPageDomCaptureScript()))
        .then(value => ({ timedOut: false, value }));

      const settled = await Promise.race([evalPromise, timeoutPromise]);
      if (settled.timedOut) {
        domCaptureError = `DOM capture timed out after ${effectiveTimeoutMs}ms`;
      } else {
        domState = settled.value ?? null;
      }
    }
  } catch (error) {
    domCaptureError = error?.message ?? String(error);
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  try {
    const safeExtra = extra && typeof extra === "object" && !Array.isArray(extra) ? extra : {};
    const hasRawInput = Object.hasOwn(safeExtra, "rawInputState") || Object.hasOwn(safeExtra, "inputId");
    const hasTextGeometry = Object.hasOwn(safeExtra, "textGeometry") || Object.hasOwn(safeExtra, "reading");
    const hasReadingTrace = Boolean(
      domState?.top?.readingTraceTail?.length || domState?.playerFrame?.readingTraceTail?.length,
    );

    const frameStatus = domState?.frameStatus ?? (captureTimedOut ? "timeout" : "unavailable");
    const cleanDomState = domState ? { ...domState } : null;
    if (cleanDomState && Object.hasOwn(cleanDomState, "frameStatus")) {
      delete cleanDomState.frameStatus;
    }

    const availability = {
      domState: domState ? "available" : captureTimedOut ? "timeout" : "unavailable",
      playerFrame: frameStatus,
      readingTrace: hasReadingTrace ? "available" : captureTimedOut ? "timeout" : "absent",
      rawInputState: hasRawInput
        ? "provided"
        : domState?.bridge?.inputId
          ? "bridge-observed"
          : "unavailable-in-dom-only-probe",
      textGeometry: hasTextGeometry ? "provided" : "unavailable-in-dom-only-probe",
    };

    const rawPayload = {
      schema: diagnosticStateSchema,
      capturedAt: new Date().toISOString(),
      truncated: false,
      omittedFields: [],
      testTitle: typeof testInfo?.title === "string" ? testInfo.title : null,
      status: typeof testInfo?.status === "string" ? testInfo.status : null,
      errorMessage: typeof testInfo?.error?.message === "string" ? testInfo.error.message : null,
      captureTimedOut,
      domCaptureError,
      availability,
      domState: cleanDomState,
      ...safeExtra,
    };

    const { payload, json, bytes } = enforceTier1StateLimit(rawPayload, effectiveMaxBytes);

    let outPath = null;
    let attachError = null;
    try {
      if (testInfo && typeof testInfo.outputPath === "function" && typeof testInfo.attach === "function") {
        outPath = testInfo.outputPath("diagnostic-state.json");
        await writeFile(outPath, json, "utf8");
        await testInfo.attach("diagnostic-state", { path: outPath, contentType: "application/json" });
      } else {
        attachError = "testInfo.outputPath/attach unavailable";
      }
    } catch (error) {
      attachError = error?.message ?? String(error);
      outPath = null;
    }

    return {
      captured: outPath !== null && attachError === null,
      timedOut: captureTimedOut,
      error: attachError ?? domCaptureError,
      path: outPath,
      payload,
      bytes,
    };
  } catch (error) {
    // Best-effort guarantee: capture helper must NEVER throw or mask original test error.
    return {
      captured: false,
      timedOut: captureTimedOut,
      error: error?.message ?? String(error),
      path: null,
      payload: null,
      bytes: 0,
    };
  }
}
