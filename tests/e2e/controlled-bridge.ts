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

  return { hold, capture, post, restart };
}
