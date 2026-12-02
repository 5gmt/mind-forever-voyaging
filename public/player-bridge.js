((root) => {
  const normalize = (value) => (value || "").replace(/\u00a0/g, " ");
  const lineIds = new WeakMap();
  let nextLineId = 1;
  const identityFor = (line) => {
    if (!lineIds.has(line)) lineIds.set(line, `line-${nextLineId++}`);
    return lineIds.get(line);
  };

  const visibleInput = (documentRoot, getStyle) => {
    const inputs = [...documentRoot.querySelectorAll("#windowport textarea.Input, #windowport input[type='text'], #windowport textarea")];
    return inputs.reverse().find((input) => {
      const style = getStyle(input);
      return !input.disabled && style.display !== "none" && style.visibility !== "hidden";
    });
  };

  const extract = (documentRoot, getStyle) => {
    // #gameport also contains Parchment's temporary font/size measurement
    // windows. Only #windowport contains the live interpreter window tree.
    const allLines = [...documentRoot.querySelectorAll("#windowport .BufferLine")];
    const lines = allLines.slice(-80).map((line) => {
      const style = getStyle(line);
      return {
        id: identityFor(line),
        text: normalize(line.innerText || line.textContent),
        classes: [...line.classList],
        runs: [...line.children].map((run) => ({
          text: normalize(run.innerText || run.textContent),
          classes: [...run.classList],
          tag: run.tagName.toLowerCase(),
        })),
        layout: {
          textAlign: style.textAlign,
          marginLeft: style.marginLeft,
          paddingLeft: style.paddingLeft,
          whiteSpace: style.whiteSpace,
        },
      };
    });
    const input = visibleInput(documentRoot, getStyle);
    const inputLine = input?.closest(".BufferLine");
    const absoluteInputLine = inputLine ? allLines.indexOf(inputLine) : -1;
    const sliceStart = Math.max(0, allLines.length - 80);
    const slicedInputLine = absoluteInputLine >= sliceStart ? absoluteInputLine - sliceStart : null;
    const terminalLine = lines.findLastIndex((line) => line.text.trim().length > 0);

    const relativeBox = (element, container, includeHeight = false) => {
      if (!element?.getBoundingClientRect || !container?.getBoundingClientRect) return null;
      const box = element.getBoundingClientRect();
      const origin = container.getBoundingClientRect();
      const geometry = { left: box.left - origin.left, width: box.width };
      return includeHeight ? { ...geometry, height: box.height } : geometry;
    };
    const gameport = documentRoot.querySelector?.("#gameport");
    // BufferLine's box is the canonical content column after the
    // BufferWindowInner padding has been applied.
    const buffer = documentRoot.querySelector?.("#windowport .BufferLine");
    const status = documentRoot.querySelector?.("#windowport .GridWindow");

    return {
      version: 3,
      lines,
      terminalLine,
      activeInput: input ? {
        kind: input.maxLength === 1 && !input.classList.contains("LineInput") ? "char" : "line",
        line: slicedInputLine,
        classes: [...input.classList],
      } : null,
      geometry: gameport ? {
        buffer: relativeBox(buffer, gameport),
        status: relativeBox(status, gameport, true),
        activePrompt: relativeBox(inputLine, gameport),
      } : undefined,
    };
  };

  root.AMFVPresentationBridge = Object.freeze({ extract });
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const CHANNEL = "amfv:bridge";
  let observer;
  let updateTimer;
  const LOCALIZED_HOST_ID = "amfv-localized-presentation-host";
  let presentationMode = "canonical";
  let localizedBuffer;
  let localizedInner;
  let localizedHost;
  let canonicalScrollState;

  const restoreCanonicalBuffer = () => {
    if (localizedInner) {
      localizedInner.removeAttribute("aria-hidden");
      localizedInner.removeAttribute("inert");
    }
    if (localizedBuffer) {
      localizedBuffer.classList.remove("AMFVLocalizedBuffer");
      if (canonicalScrollState?.buffer === localizedBuffer) {
        localizedBuffer.scrollTop = canonicalScrollState.followsTail
          ? localizedBuffer.scrollHeight
          : Math.min(canonicalScrollState.scrollTop, Math.max(0, localizedBuffer.scrollHeight - localizedBuffer.clientHeight));
      }
    }
    localizedBuffer = undefined;
    localizedInner = undefined;
    canonicalScrollState = undefined;
  };

  // Option 2a prototype boundary: Parchment continues to own the BufferWindow
  // and its canonical children. The bridge owns only this separate host and
  // the accessibility switch that prevents duplicate English/Japanese output.
  const ensureLocalizedHost = () => {
    const buffer = [...document.querySelectorAll("#windowport .BufferWindow")].at(-1);
    if (!buffer) return null;
    if (!localizedHost) {
      localizedHost = document.createElement("div");
      localizedHost.id = LOCALIZED_HOST_ID;
      localizedHost.className = "AMFVLocalizedPresentationHost";
      localizedHost.lang = "ja";
      localizedHost.setAttribute("role", "log");
      localizedHost.setAttribute("aria-live", "polite");
      localizedHost.setAttribute("aria-label", "日本語ストーリー表示");
    }
    if (localizedHost.parentElement !== buffer) {
      buffer.append(localizedHost);
      post("localized-host-ready");
    }
    const inner = buffer.querySelector(":scope > .BufferWindowInner");
    if (presentationMode === "localized") {
      if (localizedBuffer !== buffer) {
        if (localizedBuffer) restoreCanonicalBuffer();
        canonicalScrollState = {
          buffer,
          followsTail: buffer.scrollHeight - buffer.scrollTop - buffer.clientHeight < 48,
          scrollTop: buffer.scrollTop,
        };
        localizedBuffer = buffer;
      }
      if (localizedInner && localizedInner !== inner) {
        localizedInner.removeAttribute("aria-hidden");
        localizedInner.removeAttribute("inert");
      }
      localizedInner = inner || undefined;
      buffer.classList.add("AMFVLocalizedBuffer");
      buffer.scrollTop = 0;
      inner?.setAttribute("aria-hidden", "true");
      inner?.setAttribute("inert", "");
      localizedHost.removeAttribute("hidden");
    } else {
      localizedHost.setAttribute("hidden", "");
      restoreCanonicalBuffer();
    }
    return localizedHost;
  };

  const post = (type, detail = {}) => {
    window.parent.postMessage({ channel: CHANNEL, type, ...detail }, window.location.origin);
  };

  const gameText = () => {
    // The localized host is deliberately excluded: all detection continues to
    // consume canonical English owned by Parchment.
    const text = [...document.querySelectorAll("#windowport .BufferWindowInner")]
      .map((inner) => inner.innerText)
      .join("\n")
      .replace(/\u00a0/g, " ");
    return text.slice(-20000);
  };

  const statusText = () =>
    [...document.querySelectorAll("#windowport .GridWindow")]
      .map((window) => window.innerText)
      .join("\n")
      .replace(/\u00a0/g, " ")
      .slice(-2000);

  const gridText = () =>
    [...document.querySelectorAll("#windowport .GridWindow")]
      .map((window) => window.innerText)
      .join("\n")
      .replace(/\u00a0/g, " ")
      .slice(-5000);

  const recentText = () =>
    [...document.querySelectorAll("#windowport .BufferLine")]
      .slice(-18)
      .map((line) => line.innerText)
      .join("\n")
      .replace(/\u00a0/g, " ")
      .slice(-5000);

  const activeInput = () => visibleInput(document, getComputedStyle);
  const readFirstReviewFrame = () => ({ presentation: extract(document, getComputedStyle), statusText: statusText() });

  const reportState = () => post("transcript", {
    text: gameText(),
    recentText: recentText(),
    statusText: statusText(),
    gridText: gridText(),
    presentation: window.AMFVPresentationBridge?.extract(document, (element) => getComputedStyle(element)),
    inputKind: activeInput()?.maxLength === 1 && !activeInput()?.classList.contains("LineInput") ? "char" : "line",
    acceptsInput: Boolean(activeInput()),
  });

  const announceUpdate = () => {
    clearTimeout(updateTimer);
    updateTimer = setTimeout(() => {
      ensureLocalizedHost();
      reportState();
    }, 90);
  };

  const pressEnter = (input) => {
    const eventOptions = { key: "Enter", code: "Enter", bubbles: true, cancelable: true };
    for (const type of ["keydown", "keypress", "keyup"]) {
      const event = new KeyboardEvent(type, eventOptions);
      try {
        Object.defineProperties(event, {
          keyCode: { get: () => 13 },
          which: { get: () => 13 },
        });
      } catch { /* Some browsers expose keyCode as non-configurable. */ }
      input.dispatchEvent(event);
    }
  };

  const submitLine = (input, command) => {
    input.value = command;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    pressEnter(input);
    post("command", { command });
    announceUpdate();
  };

  const submitCommand = (command) => {
    const input = activeInput();
    if (!input) {
      post("busy");
      return;
    }
    input.focus();
    if (input.maxLength === 1 && !input.classList.contains("LineInput")) {
      const key = command.slice(0, 1) || " ";
      input.value = key;
      const keyOptions = { key, code: key === " " ? "Space" : `Key${key.toUpperCase()}`, bubbles: true, cancelable: true };
      input.dispatchEvent(new KeyboardEvent("keydown", keyOptions));
      input.dispatchEvent(new KeyboardEvent("keypress", keyOptions));
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent("keyup", keyOptions));
      post("command", { command: key });
      announceUpdate();
      return;
    }
    submitLine(input, command);
  };

  // R2 can only deliver Space to the already identified terminal char input.
  // Parchment's text input handler consumes one character from the input event.
  const sendReviewSpace = (expectedDocument, terminalId, check) => {
    const targetInput = () => {
      if (expectedDocument !== document) return null;
      const input = activeInput();
      const line = input?.closest(".BufferLine");
      return input instanceof HTMLTextAreaElement && input.maxLength === 1 && !input.classList.contains("LineInput")
        && line && identityFor(line) === terminalId ? input : null;
    };
    const input = targetInput();
    if (!input || !check(readFirstReviewFrame(), false)) return false;
    input.focus({ preventScroll: true });
    if (targetInput() !== input || !check(readFirstReviewFrame(), true)) return false;
    input.value = " ";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    announceUpdate();
    return true;
  };
  // Assisted line submissions use the same parser path as the free form.
  // Recheck the native target after focus and reserve it before delivery.
  const sendReviewLine = (expectedDocument, terminalId, command, check) => {
    const targetInput = () => {
      if (expectedDocument !== document) return null;
      const input = activeInput();
      const line = input?.closest(".BufferLine");
      return input instanceof HTMLTextAreaElement && input.classList.contains("LineInput")
        && line && identityFor(line) === terminalId ? input : null;
    };
    const input = targetInput();
    if (!command.trim() || !input || !check(readFirstReviewFrame(), false)) return false;
    input.focus({ preventScroll: true });
    if (targetInput() !== input || !check(readFirstReviewFrame(), true)) return false;
    submitLine(input, command);
    return true;
  };
  root.AMFVFirstReviewBridge = Object.freeze({ read: readFirstReviewFrame, sendSpace: sendReviewSpace, sendLine: sendReviewLine });

  window.addEventListener("message", (event) => {
    if (event.origin !== window.location.origin || event.data?.channel !== CHANNEL) return;
    const { type } = event.data;
    if (type === "command" && typeof event.data.command === "string") {
      submitCommand(event.data.command.trim());
    } else if (type === "focus") {
      activeInput()?.focus();
    } else if (type === "request-state") {
      reportState();
    } else if (type === "preferences") {
      const { fontScale, readingMode, highContrast, reduceMotion } = event.data;
      if (fontScale) {
        document.documentElement.style.setProperty("--glkote-buffer-size", `${fontScale}px`);
        document.documentElement.style.setProperty("--glkote-grid-size", `${Math.max(12, fontScale - 4)}px`);
      }
      document.documentElement.dataset.readingMode = readingMode === "mono" ? "mono" : "serif";
      document.documentElement.dataset.contrast = highContrast ? "high" : "standard";
      document.documentElement.dataset.reduceMotion = reduceMotion ? "true" : "false";
    } else if (type === "presentation-mode") {
      if (event.data.mode === "localized") {
        presentationMode = "localized";
        document.documentElement.dataset.amfvPresentationMode = "localized";
        ensureLocalizedHost();
      } else {
        presentationMode = "canonical";
        ensureLocalizedHost();
        delete document.documentElement.dataset.amfvPresentationMode;
      }
    }
  });

  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Enter") {
        const input = event.target;
        if (input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement) {
          const command = input.value.trim();
          if (command) post("command", { command });
        }
      }
    },
    true,
  );

  const startBridge = () => {
    const root = document.documentElement;
    if (!(root instanceof Node)) {
      window.requestAnimationFrame(startBridge);
      return;
    }
    observer = new MutationObserver(() => {
      // Host ownership follows Parchment's live window tree synchronously.
      // Transcript reconciliation remains debounced independently.
      ensureLocalizedHost();
      announceUpdate();
    });
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    ensureLocalizedHost();
    post("ready");
    announceUpdate();
  };

  if (document.readyState === "complete") startBridge();
  else window.addEventListener("load", startBridge, { once: true });

  window.addEventListener("beforeunload", () => {
    restoreCanonicalBuffer();
    observer?.disconnect();
  });
})(globalThis);
