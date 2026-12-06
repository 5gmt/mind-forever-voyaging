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

const protectedCoreKeys = new Set([
  "schema",
  "capturedAt",
  "truncated",
  "hardCapped",
  "omittedFields",
  "omittedCount",
  "maxBytes",
  "testTitle",
  "status",
  "errorMessage",
  "captureTimedOut",
  "domCaptureError",
  "availability",
  "domState",
]);

function hasNonNullValue(obj, key) {
  return obj !== null && obj !== undefined && obj[key] !== null && obj[key] !== undefined;
}

function walkAndTrim(node, mode, limit, path, touchedPaths) {
  let changed = false;
  if (Array.isArray(node)) {
    if (mode === "array" && node.length > limit) {
      node.length = limit;
      changed = true;
      touchedPaths.add(path);
    }
    for (let i = 0; i < node.length; i++) {
      const val = node[i];
      if (mode === "string" && typeof val === "string" && val.length > limit) {
        node[i] = val.slice(0, limit) + "...[trimmed]";
        changed = true;
        touchedPaths.add(path);
      } else if (val && typeof val === "object") {
        if (walkAndTrim(val, mode, limit, path, touchedPaths)) {
          changed = true;
        }
      }
    }
    return changed;
  }
  if (node && typeof node === "object") {
    for (const [key, val] of Object.entries(node)) {
      const childPath = path ? `${path}.${key}` : key;
      if (mode === "string" && typeof val === "string" && val.length > limit) {
        node[key] = val.slice(0, limit) + "...[trimmed]";
        changed = true;
        touchedPaths.add(childPath);
      } else if (val && typeof val === "object") {
        if (walkAndTrim(val, mode, limit, childPath, touchedPaths)) {
          changed = true;
        }
      }
    }
  }
  return changed;
}

function markAvailabilityFromTouchedPaths(trimmed, touchedPaths) {
  for (const touched of touchedPaths) {
    if (touched === "rawInputState" || touched.startsWith("rawInputState.") || touched === "inputId" || touched.startsWith("inputId.")) {
      if (trimmed.availability.rawInputState === "provided") {
        trimmed.availability.rawInputState = "trimmed";
      }
    } else if (touched === "textGeometry" || touched.startsWith("textGeometry.") || touched === "reading" || touched.startsWith("reading.")) {
      if (trimmed.availability.textGeometry === "provided") {
        trimmed.availability.textGeometry = "trimmed";
      }
    } else if (touched === "domState.playerFrame" || touched.startsWith("domState.playerFrame.")) {
      if (trimmed.availability.playerFrame === "available") {
        trimmed.availability.playerFrame = "trimmed";
      }
      if (trimmed.availability.domState === "available") {
        trimmed.availability.domState = "trimmed";
      }
    } else if (touched === "domState.bridge" || touched.startsWith("domState.bridge.")) {
      if (trimmed.availability.rawInputState === "bridge-observed") {
        trimmed.availability.rawInputState = "trimmed";
      }
      if (trimmed.availability.domState === "available") {
        trimmed.availability.domState = "trimmed";
      }
    } else if (touched === "domState" || touched.startsWith("domState.")) {
      if (trimmed.availability.domState === "available") {
        trimmed.availability.domState = "trimmed";
      }
    }
    if (touched.endsWith(".readingTraceTail") || touched === "readingTraceTail") {
      if (trimmed.availability.readingTrace === "available") {
        trimmed.availability.readingTrace = "trimmed";
      }
    }
  }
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
  const skipTrimKeys = new Set(["schema", "capturedAt", "omittedFields", "availability"]);

  // 1) Shrink oversized strings progressively while preserving field structure and availability honesty.
  for (const strMaxLen of [4096, 1024, 256, 80]) {
    let stringTrimmed = false;
    const touchedPaths = new Set();
    for (const key of Object.keys(trimmed)) {
      if (skipTrimKeys.has(key)) continue;
      const val = trimmed[key];
      if (typeof val === "string" && val.length > strMaxLen) {
        trimmed[key] = val.slice(0, strMaxLen) + "...[trimmed]";
        stringTrimmed = true;
        touchedPaths.add(key);
      } else if (val && typeof val === "object") {
        if (walkAndTrim(val, "string", strMaxLen, key, touchedPaths)) {
          stringTrimmed = true;
        }
      }
    }
    if (stringTrimmed) {
      markAvailabilityFromTouchedPaths(trimmed, touchedPaths);
      omittedFields.add(`strings>${strMaxLen}`);
      json = fits();
      if (json) return { payload: trimmed, json, bytes: Buffer.byteLength(json, "utf8") };
    }
  }

  // 2) Bound large arrays (such as readingTraceTail or textGeometry[]).
  for (const arrMaxLen of [20, 5, 1]) {
    let arrayTrimmed = false;
    const touchedPaths = new Set();
    for (const key of Object.keys(trimmed)) {
      if (skipTrimKeys.has(key)) continue;
      const val = trimmed[key];
      if (val && typeof val === "object" && walkAndTrim(val, "array", arrMaxLen, key, touchedPaths)) {
        arrayTrimmed = true;
      }
    }
    if (arrayTrimmed) {
      markAvailabilityFromTouchedPaths(trimmed, touchedPaths);
      omittedFields.add(`arrays>${arrMaxLen}`);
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
    if (key === "rawInputState" || key === "inputId") {
      if (!hasNonNullValue(trimmed, "rawInputState") && !hasNonNullValue(trimmed, "inputId")) {
        if (trimmed.domState?.bridge?.inputId) {
          trimmed.availability.rawInputState = "bridge-observed";
        } else if (trimmed.availability.rawInputState === "provided" || trimmed.availability.rawInputState === "trimmed") {
          trimmed.availability.rawInputState = "omitted-budget";
        }
      }
    } else if (key === "textGeometry" || key === "reading") {
      if (!hasNonNullValue(trimmed, "textGeometry") && !hasNonNullValue(trimmed, "reading")) {
        if (trimmed.availability.textGeometry === "provided" || trimmed.availability.textGeometry === "trimmed") {
          trimmed.availability.textGeometry = "omitted-budget";
        }
      }
    } else if (Object.hasOwn(trimmed.availability, key)) {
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
          if (trimmed.availability.playerFrame === "available" || trimmed.availability.playerFrame === "trimmed") {
            trimmed.availability.playerFrame = "omitted-budget";
          }
          if (
            !(trimmed.domState?.top?.readingTraceTail?.length) &&
            (trimmed.availability.readingTrace === "available" || trimmed.availability.readingTrace === "trimmed")
          ) {
            trimmed.availability.readingTrace = "omitted-budget";
          }
        } else if (subKey === "top") {
          if (trimmed.availability.domState === "available") {
            trimmed.availability.domState = "trimmed";
          }
          if (
            !(trimmed.domState?.playerFrame?.readingTraceTail?.length) &&
            (trimmed.availability.readingTrace === "available" || trimmed.availability.readingTrace === "trimmed")
          ) {
            trimmed.availability.readingTrace = "omitted-budget";
          }
        } else if (subKey === "bridge") {
          if (
            trimmed.availability.rawInputState === "bridge-observed" ||
            (trimmed.availability.rawInputState === "trimmed" &&
              !hasNonNullValue(trimmed, "rawInputState") &&
              !hasNonNullValue(trimmed, "inputId"))
          ) {
            trimmed.availability.rawInputState = "omitted-budget";
          }
        }
        json = fits();
        if (json) return { payload: trimmed, json, bytes: Buffer.byteLength(json, "utf8") };
      }
    }
    delete trimmed.domState;
    omittedFields.add("domState");
    trimmed.availability.domState = "omitted-budget";
    if (trimmed.availability.playerFrame === "available" || trimmed.availability.playerFrame === "trimmed") {
      trimmed.availability.playerFrame = "omitted-budget";
    }
    if (trimmed.availability.readingTrace === "available" || trimmed.availability.readingTrace === "trimmed") {
      trimmed.availability.readingTrace = "omitted-budget";
    }
    if (
      trimmed.availability.rawInputState === "bridge-observed" ||
      (trimmed.availability.rawInputState === "trimmed" &&
        !hasNonNullValue(trimmed, "rawInputState") &&
        !hasNonNullValue(trimmed, "inputId"))
    ) {
      trimmed.availability.rawInputState = "omitted-budget";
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

  // 6) Guaranteed hard-bounded stub even at minTier1StateBytes (512 bytes), explicitly verified before return.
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
  if (Buffer.byteLength(json, "utf8") > maxBytes) {
    const minimalStub = {
      schema: diagnosticStateSchema,
      truncated: true,
      hardCapped: true,
      maxBytes,
    };
    const minimalJson = serialize(minimalStub);
    const minimalBytes = Buffer.byteLength(minimalJson, "utf8");
    if (minimalBytes > maxBytes) {
      throw new Error(`Hard-capped Tier-1 stub (${minimalBytes} B) exceeds maxBytes (${maxBytes} B)`);
    }
    return { payload: minimalStub, json: minimalJson, bytes: minimalBytes };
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

async function raceWithTimeout(fn, budgetMs) {
  if (budgetMs <= 0) {
    return { timedOut: true, value: undefined, error: undefined };
  }
  let timer = null;
  const timeoutPromise = new Promise(resolve => {
    timer = setTimeout(() => {
      resolve({ timedOut: true, value: undefined, error: undefined });
    }, budgetMs);
  });
  // Convert any async error (even after timeout) into a resolved wrapper to prevent UnhandledPromiseRejection.
  const workPromise = Promise.resolve()
    .then(fn)
    .then(
      value => ({ timedOut: false, value, error: undefined }),
      error => ({ timedOut: false, value: undefined, error }),
    );
  try {
    return await Promise.race([workPromise, timeoutPromise]);
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }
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

  const deadline = Date.now() + effectiveTimeoutMs;
  const evalBudgetMs = Math.max(1, Math.floor(effectiveTimeoutMs * 0.6));

  let domState = null;
  let domCaptureError = null;
  let captureTimedOut = false;

  if (!page || typeof page.evaluate !== "function") {
    domCaptureError = "Page object unavailable for DOM state capture";
  } else {
    const evalOutcome = await raceWithTimeout(() => page.evaluate(buildPageDomCaptureScript()), evalBudgetMs);
    if (evalOutcome.timedOut) {
      captureTimedOut = true;
      domCaptureError = `DOM capture timed out after ${evalBudgetMs}ms (total deadline ${effectiveTimeoutMs}ms)`;
    } else if (evalOutcome.error) {
      domCaptureError = evalOutcome.error?.message ?? String(evalOutcome.error);
    } else {
      domState = evalOutcome.value ?? null;
    }
  }

  try {
    const safeExtra = extra && typeof extra === "object" && !Array.isArray(extra) ? extra : {};
    const filteredExtra = {};
    for (const [key, value] of Object.entries(safeExtra)) {
      if (!protectedCoreKeys.has(key)) {
        filteredExtra[key] = value;
      }
    }

    const hasRawInput = hasNonNullValue(filteredExtra, "rawInputState") || hasNonNullValue(filteredExtra, "inputId");
    const hasTextGeometry = hasNonNullValue(filteredExtra, "textGeometry") || hasNonNullValue(filteredExtra, "reading");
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
          : Object.hasOwn(safeExtra, "rawInputState") || Object.hasOwn(safeExtra, "inputId")
            ? "unavailable"
            : "unavailable-in-dom-only-probe",
      textGeometry: hasTextGeometry
        ? "provided"
        : Object.hasOwn(safeExtra, "textGeometry") || Object.hasOwn(safeExtra, "reading")
          ? "unavailable"
          : "unavailable-in-dom-only-probe",
    };

    const rawPayload = {
      ...filteredExtra,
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
    };

    const { payload, json, bytes } = enforceTier1StateLimit(rawPayload, effectiveMaxBytes);

    let outPath = null;
    let attachError = null;
    if (!testInfo || typeof testInfo.outputPath !== "function" || typeof testInfo.attach !== "function") {
      attachError = "testInfo.outputPath/attach unavailable";
    } else {
      let candidateOutPath = null;
      try {
        candidateOutPath = testInfo.outputPath("diagnostic-state.json");
      } catch (error) {
        attachError = error?.message ?? String(error);
      }

      if (candidateOutPath) {
        const writeBudgetMs = Math.max(0, deadline - Date.now());
        const writeOutcome = await raceWithTimeout(() => writeFile(candidateOutPath, json, "utf8"), writeBudgetMs);
        if (writeOutcome.timedOut) {
          captureTimedOut = true;
          attachError = `State capture writeFile timed out within ${effectiveTimeoutMs}ms deadline`;
        } else if (writeOutcome.error) {
          attachError = writeOutcome.error?.message ?? String(writeOutcome.error);
        } else {
          outPath = candidateOutPath;
          const attachBudgetMs = Math.max(0, deadline - Date.now());
          const attachOutcome = await raceWithTimeout(
            () => testInfo.attach("diagnostic-state", { path: candidateOutPath, contentType: "application/json" }),
            attachBudgetMs,
          );
          if (attachOutcome.timedOut) {
            captureTimedOut = true;
            attachError = `State capture testInfo.attach timed out within ${effectiveTimeoutMs}ms deadline`;
          } else if (attachOutcome.error) {
            attachError = attachOutcome.error?.message ?? String(attachOutcome.error);
            outPath = null;
          }
        }
      }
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
