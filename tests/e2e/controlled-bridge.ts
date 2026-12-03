import { expect, type FrameLocator, type Page } from "@playwright/test";
import type { BridgePresentation } from "../../app/story-presentation";

const canonicalSelector = 'iframe[src="/player.html"]';
type Transcript = {
  channel: string;
  type: "transcript";
  acceptsInput: boolean;
  inputKind: "line" | "char";
  text: string;
  recentText: string;
  statusText: string;
  presentation: BridgePresentation;
};
type ControlledParent = Window & {
  controlledTranscripts: WeakMap<Window, Transcript | null>;
};
type CurrentObservation = {
  statusText: string;
  presentation?: BridgePresentation;
  text?: string;
  recentText?: string;
  inputKind?: "line" | "char";
  acceptsInput?: boolean;
};
type ControlledPlayer = Window & {
  AMFVPresentationBridge?: { extract: (doc: Document, style: typeof getComputedStyle) => BridgePresentation };
  controlledWindows?: {
    buffer: Element;
    grid: Element;
    nativeBuffer: Node[];
    nativeGrid: Node[];
    lines: Map<string, HTMLElement>;
  };
};

const promptId = (report: Transcript) => report.presentation.lines[report.presentation.terminalLine]?.id;

export async function controlBridgeTranscripts(page: Page) {
  const iframe = page.locator(canonicalSelector);
  const frame = page.frameLocator(canonicalSelector);
  // Register before the app's bridge listener. Each probe starts holding
  // reports from its selected player only after the live session is ready.
  await page.addInitScript(() => {
    if (window !== window.parent) return;
    const held = new WeakMap<Window, Transcript | null>();
    (window as unknown as ControlledParent).controlledTranscripts = held;
    window.addEventListener("message", (event) => {
      const report = event.data;
      const source = event.source as Window | null;
      if (event.origin !== location.origin || !source || !held.has(source)
        || report?.channel !== "amfv:bridge" || report.type !== "transcript" || report.controlledReplay !== undefined) return;
      held.set(source, report);
      event.stopImmediatePropagation();
    }, true);
  });
  const hold = (target: FrameLocator = frame) => target.locator("body").evaluate(() => {
    (window.parent as ControlledParent).controlledTranscripts.set(window, null);
  });

  const capture = (target = frame) => target.locator("body").evaluate(() => {
    const held = (window.parent as ControlledParent).controlledTranscripts;
    held.set(window, null);
    window.postMessage({ channel: "amfv:bridge", type: "request-state" }, location.origin);
    return new Promise<Transcript>((resolve, reject) => {
      const expires = performance.now() + 2000;
      const read = () => {
        const report = held.get(window);
        if (report) resolve(report);
        else if (performance.now() < expires) requestAnimationFrame(read);
        else reject(new Error("The controlled player did not report its current state"));
      };
      requestAnimationFrame(read);
    });
  });

  let sequence = 0;
  const post = (payload: Record<string, unknown>, target = frame) => target.locator("body").evaluate((_body, { payload, id }) => {
    return new Promise<void>((resolve) => {
      const receive = (event: MessageEvent) => {
        if (event.source !== window || event.origin !== location.origin
          || event.data?.channel !== "amfv:bridge" || event.data.controlledReplay !== id) return;
        window.parent.removeEventListener("message", receive);
        queueMicrotask(resolve);
      };
      window.parent.addEventListener("message", receive);
      window.parent.postMessage({ ...payload, channel: "amfv:bridge", controlledReplay: id }, location.origin);
    });
  }, { payload, id: ++sequence });

  const renderCurrent = async (observation: CurrentObservation, target = frame) => {
    await target.locator("body").evaluate((_body, { statusText, presentation, text, recentText, inputKind, acceptsInput }) => {
      const player = window as ControlledPlayer;
      const buffer = [...document.querySelectorAll("#windowport .BufferWindowInner")].at(-1);
      const grid = document.querySelector("#windowport .GridWindow");
      if (!buffer || !grid) throw new Error("Controlled observation requires the player's Buffer and Grid");
      if (player.controlledWindows?.buffer !== buffer || player.controlledWindows.grid !== grid) {
        player.controlledWindows = { buffer, grid, nativeBuffer: Array.from(buffer.childNodes),
          nativeGrid: Array.from(grid.childNodes), lines: new Map() };
      }
      const { lines: nodes } = player.controlledWindows;
      if (presentation?.lines.some(({ id }) => id && /^line-\d+$/.test(id))) {
        const nativeLines = [...document.querySelectorAll<HTMLElement>("#windowport .BufferLine")].slice(-80);
        const current = player.AMFVPresentationBridge?.extract(document, getComputedStyle);
        if (!current) throw new Error("Controlled replay requires the live presentation extractor");
        current.lines.forEach(({ id }, index) => { if (id) nodes.set(id, nativeLines[index]); });
      }
      const kind = inputKind ?? presentation?.activeInput?.kind ?? "line";
      const prompt = kind === "char" ? "[Hit any key to continue.]" : ">";
      const plainLine = (value: string, active = false) => {
        const line = document.createElement("div");
        line.className = "BufferLine";
        if (!value.trim()) line.classList.add("BlankPara");
        const echo = /^>\s*(\S.*)$/.exec(value);
        if (!active && echo) {
          const marker = document.createElement("span");
          marker.className = "Style_normal";
          marker.textContent = ">";
          const command = document.createElement("span");
          command.className = "Style_input";
          command.textContent = echo[1];
          line.append(marker, command);
        } else {
          line.textContent = active ? prompt : value || "\u00a0";
        }
        if (active) {
          const input = document.createElement("textarea");
          input.className = kind === "line" ? "Input LineInput" : "Input";
          input.maxLength = kind === "line" ? 160 : 1;
          input.disabled = acceptsInput === false;
          line.append(input);
        }
        return line;
      };
      let liveLines: HTMLElement[];
      if (presentation) {
        const currentText = recentText ?? presentation.lines.map((line) => line.text).join("\n");
        const prefix = text?.endsWith(currentText) ? text.slice(0, -currentText.length).trimEnd() : "";
        const olderLines = prefix ? prefix.split("\n").map((line) => plainLine(line)) : [];
        liveLines = [...olderLines, ...presentation.lines.map((source, index) => {
          // The alias selects an existing node. The real bridge alone assigns
          // the ID used in the report.
          const line = (source.id ? nodes.get(source.id) : undefined) ?? document.createElement("div");
          if (source.id) nodes.set(source.id, line);
          line.className = source.classes.join(" ");
          line.replaceChildren(...source.runs.map((run) => {
            const element = document.createElement(run.tag);
            element.className = run.classes.join(" ");
            if (element instanceof HTMLTextAreaElement) {
              element.className = kind === "line" ? "Input LineInput" : "Input";
              element.maxLength = kind === "line" ? 160 : 1;
              element.disabled = acceptsInput === false || index !== presentation.activeInput?.line;
            } else element.textContent = run.text;
            return element;
          }));
          if (index === presentation.activeInput?.line && !line.querySelector("textarea")) {
            const prepared = plainLine(source.text, true);
            line.replaceChildren(...prepared.childNodes);
          } else if (!source.runs.length) line.textContent = source.text || "\u00a0";
          return line;
        })];
      } else {
        const lines = (text ?? recentText ?? "").trimEnd().split("\n");
        if (lines.at(-1)?.trim() === ">" || lines.at(-1)?.trim() === "[Hit any key to continue.]") lines.pop();
        liveLines = [...lines.map((line) => plainLine(line)), plainLine(prompt, true)];
      }
      buffer.replaceChildren(...liveLines);
      grid.replaceChildren(...(statusText ? statusText.split("\n") : []).map((text) => {
        const line = document.createElement("div");
        line.className = "GridLine";
        line.style.textTransform = "none";
        line.textContent = text || " ";
        return line;
      }));
    }, observation);
    return capture(target);
  };
  const observeCurrent = async (observation: CurrentObservation, target = frame) => {
    const captured = await renderCurrent(observation, target);
    await post(captured, target);
    return captured;
  };
  const restoreNative = (target = frame) => target.locator("body").evaluate(() => {
    const player = window as ControlledPlayer;
    const state = player.controlledWindows;
    if (!state) return;
    if (state.buffer.isConnected) state.buffer.replaceChildren(...state.nativeBuffer);
    if (state.grid.isConnected) state.grid.replaceChildren(...state.nativeGrid);
    delete player.controlledWindows;
  });

  const readLiveId = () => frame.locator("body").evaluate(() => {
    const { AMFVPresentationBridge } = window as Window & { AMFVPresentationBridge?: {
      extract: (root: Document, style: typeof getComputedStyle) => BridgePresentation;
    } };
    const presentation = AMFVPresentationBridge?.extract(document, getComputedStyle);
    if (!presentation || presentation.activeInput?.line !== presentation.terminalLine) return null;
    return presentation.lines[presentation.terminalLine]?.id;
  });
  const forwardNative = async (kind: "char" | "line", previousId: string) => {
    const id = await readLiveId();
    expect(id).toBeTruthy();
    expect(id).not.toBe(previousId);
    await iframe.evaluate((element: HTMLIFrameElement) => {
      element.contentWindow!.postMessage({ channel: "amfv:bridge", type: "request-state" }, location.origin);
    });
    const latest = () => frame.locator("body").evaluate(() => (window.parent as ControlledParent).controlledTranscripts.get(window));
    let report: Transcript | undefined;
    await expect.poll(async () => {
      const captured = await latest();
      if (!captured?.acceptsInput || captured.inputKind !== kind || promptId(captured) !== id) return null;
      report = captured;
      return promptId(captured);
    }).toBe(id);
    await post(report!);
    return report!;
  };

  const showNative = async () => {
    await iframe.evaluate((element: HTMLIFrameElement) => {
      element.contentWindow!.postMessage({ channel: "amfv:bridge", type: "presentation-mode", mode: "canonical" }, location.origin);
    });
    await expect(frame.locator("#windowport .BufferWindowInner")).not.toHaveAttribute("inert", "");
  };
  const restart = async (checkOpening?: () => Promise<void>) => {
    // Only the two selected live reports cross back into the controlled sequence.
    // Native RESTART still delivers the bridge's normal command notification.
    const nativeLine = frame.locator("textarea.LineInput:not([disabled])");
    const nativeChar = frame.locator("textarea.Input:not(.LineInput):not([disabled])");
    await restoreNative();
    await showNative();
    await expect(nativeLine).toBeEnabled();
    const lastLineId = await readLiveId();
    expect(lastLineId).toBeTruthy();
    await nativeLine.fill("RESTART");
    await nativeLine.press("Enter");
    await expect(frame.locator("#windowport .BufferWindowInner")).toContainText("Do you wish to restart?");
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("amfv:history") ?? "[]")[0]?.toUpperCase())).toBe("RESTART");
    await nativeChar.press("y");
    await expect(frame.locator("#windowport .GridWindow")).toContainText("* PART I *");
    await expect(nativeChar).toBeEnabled();
    const opening = await forwardNative("char", lastLineId!);
    expect(opening.text).toContain("William Marsden");
    // Accepted opening clears the parent's command cache before it can advance.
    await expect.poll(() => page.evaluate(() => localStorage.getItem("amfv:history"))).toBeNull();
    await expect(page.getByRole("button", { name: /Begin the original story|原作を始める/i })).toBeEnabled();
    await expect(page.locator("#command-input")).toHaveCount(0);
    await checkOpening?.();

    await showNative();
    await nativeChar.press("Space");
    await expect(nativeLine).toBeEnabled();
    const line = await forwardNative("line", promptId(opening)!);
    expect(line.statusText).toMatch(/Mode:\s*Communications Mode/i);
    await expect(page.locator("#command-input")).toBeEnabled();
    await expect(page.locator("main")).toHaveAttribute("data-mode", "communications");
    return { opening, line };
  };

  return { hold, capture, post, renderCurrent, observeCurrent, restoreNative, restart };
}
