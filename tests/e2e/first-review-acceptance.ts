import { expect, type Locator, type Page, type TestInfo } from "@playwright/test";
import type { BridgePresentation } from "../../app/story-presentation";
import type { acceptTransitMilestone } from "./transit-acceptance";
import { attachEvidence } from "./evidence-attachments";

type Controls = "classic" | "guided" | "actions";
type Context = Awaited<ReturnType<typeof acceptTransitMilestone>>;
type LineCommand = "ABORT" | "WAIT FOR 5 MINUTES" | "PEOF";
type NativeInputAudit = { lines: string[]; characters: { value: string; trusted: boolean; inputId: string | undefined }[] };
type Snapshot = { presentation: BridgePresentation; statusText: string };
type ReadingTarget = { name: string; locator: Locator };
const labels = {
  ABORT: "シミュレーションを終了",
  "WAIT FOR 5 MINUTES": "5分待つ",
  PEOF: "ペレルマン博士のオフィスに接続",
};
const reviewNotice = "We're about to start reviewing your recordings now.";
const invite = "Please come to my office, uh, activate the communication port there";
const success = "An excellent job, PRISM.";
const omission = "Riding some form of public transportation.";
const wait = "WAIT FOR 5 MINUTES";

function inputId({ presentation }: Snapshot) {
  return presentation.activeInput?.line === presentation.terminalLine
    ? presentation.lines[presentation.terminalLine]?.id : undefined;
}

function response({ presentation }: Snapshot, preceding: string) {
  const start = presentation.lines.findIndex(({ id }) => id === preceding);
  return presentation.lines.slice(Math.max(start, 0));
}

function textGeometry(locator: Locator, timeout?: number) {
  return locator.evaluate((element) => {
    const clip = { top: 0, bottom: innerHeight, left: 0, right: innerWidth };
    const frame = window.frameElement;
    if (frame) {
      const box = frame.getBoundingClientRect();
      const x = box.left + frame.clientLeft, y = box.top + frame.clientTop;
      clip.top = Math.max(clip.top, -y);
      clip.bottom = Math.min(clip.bottom, parent.innerHeight - y);
      clip.left = Math.max(clip.left, -x);
      clip.right = Math.min(clip.right, parent.innerWidth - x);
    }
    let scroll = null;
    for (let node: Element | null = element; node; node = node.parentElement) {
      const box = node.getBoundingClientRect(), style = getComputedStyle(node);
      if (/hidden|clip|auto|scroll/.test(style.overflowY)) {
        clip.top = Math.max(clip.top, box.top + node.clientTop);
        clip.bottom = Math.min(clip.bottom, box.top + node.clientTop + node.clientHeight);
      }
      if (/hidden|clip|auto|scroll/.test(style.overflowX)) {
        clip.left = Math.max(clip.left, box.left + node.clientLeft);
        clip.right = Math.min(clip.right, box.left + node.clientLeft + node.clientWidth);
      }
      if (!scroll && node.matches(".story-presentation-scroll, .BufferWindow")) {
        scroll = { top: node.scrollTop, height: node.scrollHeight, clientHeight: node.clientHeight };
      }
    }
    const range = document.createRange();
    const textNodes = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const rects: (typeof clip)[] = [];
    for (let node = textNodes.nextNode(); node; node = textNodes.nextNode()) {
      if (!node.textContent?.trim()) continue;
      range.selectNodeContents(node);
      for (const { top, bottom, left, right, width, height } of range.getClientRects()) {
        if (width > 0 && height > 0) rects.push({ top, bottom, left, right });
      }
    }
    const visible = rects.length > 0 && rects.every(({ top, bottom, left, right }) =>
      top >= clip.top && bottom <= clip.bottom && left >= clip.left && right <= clip.right);
    return { text: element.textContent, rects, clip, scroll, visible };
  }, undefined, { timeout });
}

export async function acceptFirstReviewTail(page: Page, controls: Controls, info: TestInfo, context: Context, recorded = true) {
  const started = performance.now();
  const { frame, input, rawTrace, locale } = context;
  const read = () => frame.locator("body").evaluate(() =>
    (window as unknown as { AMFVFirstReviewBridge: { read: () => Snapshot } }).AMFVFirstReviewBridge.read());
  const host = frame.locator("#amfv-localized-presentation-host");
  const canonical = frame.locator("#windowport .BufferWindowInner");
  const deck = page.locator(".command-deck");
  const submit = deck.locator('button[type="submit"]');
  const continueButton = deck.locator("#first-review-continue");
  const review = deck.getByRole("region", { name: "録画の審査" });
  const readerSize = () => frame.locator("html").evaluate((node) => getComputedStyle(node).getPropertyValue("--glkote-buffer-size").trim());
  const narrow = page.viewportSize()?.width === 390;
  const initialReaderSize = narrow ? await readerSize() : undefined;
  let quoteReaderSize: string | undefined;
  const prefix = await rawTrace();
  await frame.locator("body").evaluate(() => {
    const nativeAudit: NativeInputAudit = { lines: [], characters: [] };
    (window as unknown as { firstReviewNativeAudit: NativeInputAudit }).firstReviewNativeAudit = nativeAudit;
    const recordSpace = (value: string, trusted: boolean) => {
      const { presentation } = (window as unknown as { AMFVFirstReviewBridge: { read: () => Snapshot } }).AMFVFirstReviewBridge.read();
      nativeAudit.characters.push({ value, trusted, inputId: presentation.lines[presentation.terminalLine]?.id });
    };
    window.addEventListener("input", (event) => {
      const node = event.target;
      if (!(node instanceof HTMLTextAreaElement)) return;
      if (node.classList.contains("LineInput")) nativeAudit.lines.push(node.value);
      else if (!event.isTrusted && node.maxLength === 1) recordSpace(node.value, false);
    }, true);
    window.addEventListener("keydown", (event) => {
      if (event.isTrusted && event.key === " " && event.target instanceof HTMLTextAreaElement && event.target.maxLength === 1) {
        recordSpace(event.key, true);
      }
    }, true);
  });
  const nativeAudit = () => frame.locator("body").evaluate(() =>
    (window as unknown as { firstReviewNativeAudit: NativeInputAudit }).firstReviewNativeAudit);
  const beginning = await read();
  const waitEcho = host.locator(".story-presentation-command").filter({ hasText: /^> WAIT FOR 5 MINUTES$/ });
  const prefixWaitEchoes = await waitEcho.count();
  const returnId = inputId(beginning)!;
  expect(returnId).toBeTruthy();
  expect(prefix.inputs.at(-1)?.inputId).toBe(returnId);
  expect(prefix.requests).toHaveLength(recorded ? 137 : 136);
  const steps: { request: string; preceding: string; inputId: string; inputKind: string; elapsedMs: number; statusText: string; lines: ReturnType<typeof response> }[] = [];
  const checkpoints: string[] = [];
  const panels: Awaited<ReturnType<typeof measure>>[][] = [];
  const startedAt = new Date().toISOString();
  let result: "success" | "missing-transit" | "incomplete" = "incomplete";
  let requestedWaits = 0;
  let observedMinutes = 0;
  let stalledInput: object | undefined;

  async function measure(targets: ReadingTarget[] = []) {
    const raw = await read();
    const owner = await host.evaluate((node) => !node.hasAttribute("hidden"));
    const focus = await frame.locator("body").evaluate(() => ({
      tag: document.activeElement?.tagName,
      classes: [...(document.activeElement?.classList ?? [])],
    }));
    return { inputId: inputId(raw), inputKind: raw.presentation.activeInput?.kind, statusText: raw.statusText,
      owner: owner ? "localized host" : "canonical buffer", inert: await canonical.getAttribute("inert") !== null,
      focus, parentFocus: await page.evaluate(() => document.activeElement?.id), locale: await host.getAttribute("lang"),
      visibleScope: await page.locator(".first-review-controls:visible").count(), browserElapsedMs: Math.round(performance.now() - started),
      reading: await Promise.all(targets.map(async ({ name, locator }) => ({ name, ...await textGeometry(locator) }))) };
  }

  async function checkpoint(name: string, targets: ReadingTarget[] = [], expectedInput?: string) {
    try {
      for (const { locator } of targets) await expect(locator).toBeVisible();
      if (targets.length) {
        const measureVisibility = () => Promise.all(targets.map(async ({ name, locator }) => ({ name, visible: (await textGeometry(locator, 1_000)).visible })));
        await expect.poll(measureVisibility, `${name}: visible text within the player clip`).toEqual(targets.map(({ name }) => ({ name, visible: true })));
      }
      const before = await measure(targets);
      const snapshot = ["# Reader", await page.locator("body").ariaSnapshot(), "# Player", await frame.locator("body").ariaSnapshot()].join("\n\n");
      const image = await page.screenshot();
      const after = await measure(targets);
      expect({ ...after, browserElapsedMs: 0 }).toEqual({ ...before, browserElapsedMs: 0 });
      expect(before.inert).toBe(before.owner === "localized host");
      if (expectedInput) expect(before.inputId).toBe(expectedInput);
      expect(before.reading.every(({ visible }) => visible)).toBe(true);
      await attachEvidence(info, name, JSON.stringify({ ...before, readingAfterCapture: after.reading }));
      await attachEvidence(info, name + "-accessibility", snapshot, "text/plain");
      await attachEvidence(info, name, image, "image/png");
      checkpoints.push(name);
    } catch (error) {
      const viewport = frame.locator("body").evaluate(() => {
        const host = document.querySelector("#amfv-localized-presentation-host");
        const surface = host?.querySelector<HTMLElement>(".story-presentation-scroll");
        const anchor = surface?.querySelector("[data-review-reading-start]");
        const { presentation, statusText } = (window as unknown as { AMFVFirstReviewBridge: { read: () => Snapshot } }).AMFVFirstReviewBridge.read();
        return { inputId: presentation.lines[presentation.activeInput?.line ?? -1]?.id, inputKind: presentation.activeInput?.kind, statusText,
          hostHidden: host?.hasAttribute("hidden"), locale: host?.getAttribute("lang"), focus: document.activeElement?.tagName,
          readingStage: surface?.dataset.reviewReading, anchor: anchor?.textContent?.slice(0, 300), anchorRect: anchor?.getBoundingClientRect().toJSON(),
          scroll: surface && { top: surface.scrollTop, height: surface.scrollHeight, clientHeight: surface.clientHeight } };
      }, undefined, { timeout: 1_000 });
      const [observed, reading, image] = await Promise.allSettled([viewport,
        Promise.allSettled(targets.map(async ({ name, locator }) => ({ name, ...await textGeometry(locator, 1_000) }))),
        page.screenshot({ timeout: 1_500 })]);
      const diagnostic = `test-failed-${name}`;
      await Promise.allSettled([
        attachEvidence(info, diagnostic, JSON.stringify({ expectedInput,
          observed: observed.status === "fulfilled" ? observed.value : String(observed.reason),
          reading: reading.status === "fulfilled" ? reading.value.map(entry => entry.status === "fulfilled" ? entry.value : String(entry.reason)) : String(reading.reason) })),
        ...(image.status === "fulfilled" ? [attachEvidence(info, diagnostic, image.value, "image/png")] : []),
      ]);
      throw error;
    }
  }

  async function afterInput(previous: Snapshot, request: string) {
    const preceding = inputId(previous)!;
    let raw = previous;
    try {
      await expect.poll(async () => {
        raw = await read();
        const id = inputId(raw);
        return Boolean(id && id !== preceding);
      }).toBe(true);
    } catch (error) {
      stalledInput = { preceding, request, inputId: inputId(raw), inputKind: raw.presentation.activeInput?.kind,
        statusText: raw.statusText, tail: raw.presentation.lines.slice(-5),
        form: await deck.evaluate(node => {
          const input = node.querySelector<HTMLInputElement>("#command-input");
          const submit = node.querySelector<HTMLButtonElement>('button[type="submit"]');
          return { value: input?.value, focused: input === document.activeElement, submitDisabled: submit?.disabled };
        }, undefined, { timeout: 1_000 }).catch(() => null) };
      throw error;
    }
    const lines = response(raw, preceding);
    if (request !== " ") {
      expect(lines[0].id).toBe(preceding);
      expect(lines[0].text.toUpperCase()).toBe(">" + request);
    }
    steps.push({ request, preceding, inputId: inputId(raw)!, inputKind: raw.presentation.activeInput!.kind,
      elapsedMs: Math.round(performance.now() - started), statusText: raw.statusText, lines });
    return raw;
  }

  async function line(command: LineCommand, previous: Snapshot) {
    await expect(input).toBeVisible();
    const waitForNativeLine = () => expect.poll(async () => {
      const live = await read();
      return { id: inputId(live), kind: live.presentation.activeInput?.kind };
    }).toEqual({ id: inputId(previous), kind: "line" });
    if (controls === "classic") {
      await expect(review).toHaveCount(0);
      await input.fill(command);
      await expect(submit).toBeEnabled();
      await waitForNativeLine();
      await input.press("Enter");
    } else {
      const button = review.getByRole("button", { name: labels[command], exact: true });
      await expect(button).toBeEnabled();
      await waitForNativeLine();
      await button.click();
      if (controls === "guided") {
        await expect(input).toHaveValue(command);
        await expect(submit).toBeEnabled();
        await waitForNativeLine();
        await input.press("Enter");
      }
    }
    return afterInput(previous, command);
  }

  async function chooseControls(value: "classic" | "guided") {
    const settings = page.locator(".header-actions > button").nth(2);
    await settings.click();
    await page.locator(".interaction-segments button").nth(value === "classic" ? 0 : 1).click();
    await settings.click();
  }

  async function auditReading(raw: Snapshot) {
    const settings = page.locator(".header-actions > button").nth(2);
    await settings.click();
    for (const size of ["S", "L", "M"]) {
      await page.locator(".access-panel").getByRole("button", { name: size, exact: true }).click();
      await expect.poll(readerSize).toBe(({ S: "15px", L: "20px", M: "17px" })[size]);
    }
    await settings.click();
    const scroll = host.locator(".story-presentation-scroll");
    const wheel = async (direction: -1 | 1) => {
      const box = (await scroll.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.wheel(0, direction * await scroll.evaluate((node) => node.scrollHeight));
    };
    const expectEnd = () => expect.poll(() => scroll.evaluate((node) => Math.round(node.scrollHeight - node.scrollTop - node.clientHeight))).toBeLessThan(3);
    await wheel(1);
    await expectEnd();
    await checkpoint("first-review-success-reading-end-ja", [
      { name: "closing paragraph", locator: host.getByText(/ペレルマンは立ち去る。/).last() },
      { name: "character prompt", locator: host.locator(".story-presentation-prompt").last() },
    ], inputId(raw));
    await wheel(-1);
    await expect.poll(() => scroll.evaluate((node) => node.scrollTop)).toBe(0);
    const before = await measure();
    const toggle = page.locator(".header-actions > button").first();
    await toggle.click();
    const panel = page.locator(".companion-panel");
    await expect(panel).toHaveAttribute("aria-hidden", "false");
    await expect(panel.getByRole("region", { name: "録画の審査" })).toHaveCount(0);
    const open = await measure();
    await panel.locator(".close-context").click();
    await expect(panel).toHaveAttribute("aria-hidden", "true");
    const closed = await measure();
    for (const measurement of [open, closed]) {
      expect(measurement.inputId).toBe(before.inputId);
      expect(measurement.owner).toBe(before.owner);
    }
    await expect.poll(() => scroll.evaluate((node) => node.scrollTop)).toBe(0);
    await wheel(1);
    await expectEnd();
    panels.push([before, open, closed, await measure()]);
  }

  async function roundtrip(name: "success" | "quote" | "part-ii-line" | "missing-transit", raw: Snapshot, japanese: RegExp, english: RegExp) {
    for (const [suffix, lang, text] of [["ja", "日本語", japanese], ["en", "English", english], ["ja-return", "日本語", japanese]] as const) {
      if (suffix !== "ja") await locale(lang);
      const native = name === "missing-transit" && lang === "English";
      const surface = native ? canonical : host;
      await expect(host).toHaveAttribute("lang", native || lang === "English" ? "en" : "ja");
      await expect(surface).toBeVisible();
      await expect(canonical).toHaveJSProperty("inert", !native);
      await expect(surface).toContainText(text);
      const targets: ReadingTarget[] = [];
      if (name === "quote") {
        const quote = host.locator("blockquote").filter({ hasText: text });
        const verse = quote.locator("p");
        await expect(quote.locator("cite")).toHaveText(lang === "English" ? "-- Edgar Allan Poe" : "エドガー・アラン・ポー");
        expect((await verse.textContent())!.split("\n")).toHaveLength(4);
        targets.push({ name: "four verses", locator: verse }, { name: "attribution", locator: quote.locator("cite") },
          { name: "character prompt", locator: host.locator(".story-presentation-prompt").last() });
      } else {
        targets.push({ name: "review text", locator: surface.getByText(text).last() });
        if (name !== "success") targets.push({ name: "line prompt", locator: native
          ? canonical.locator(".BufferLine:has(textarea.LineInput) > span").first() : host.locator(".story-presentation-active-prompt") });
      }
      await checkpoint(`first-review-${name}-${suffix}`, targets, inputId(raw));
    }
  }

  const clock = (raw: Snapshot) => {
    const match = /Time:\s*(\d+):(\d+)(am|pm)/i.exec(raw.statusText);
    return match ? (+match[1] % 12 + (match[3].toLowerCase() === "pm" ? 12 : 0)) * 60 + +match[2] : null;
  };
  const nextWait = async (previous: Snapshot) => {
    expect(++requestedWaits).toBeLessThanOrEqual(30);
    const raw = await line(wait, previous);
    if (raw.presentation.activeInput?.kind === "line") {
      const a = clock(previous), b = clock(raw);
      if (a !== null && b !== null) observedMinutes += (b - a + 1440) % 1440;
    }
    return raw;
  };

  async function continueFrom(previous: Snapshot) {
    await expect(input).toHaveCount(0);
    if (controls === "classic") {
      await expect(continueButton).toHaveCount(0);
      await expect(canonical).not.toHaveAttribute("inert", "");
      const native = frame.locator("textarea.Input:not(.LineInput):not([disabled])");
      await expect(native).toBeEnabled();
      await native.press("Space");
    } else {
      await expect(continueButton).toHaveAccessibleName("続ける");
      await continueButton.click();
    }
    return afterInput(previous, " ");
  }

  try {
    let raw = await line("ABORT", beginning);
    expect(raw.statusText).toMatch(/Mode:\s*Communications Mode/i);
    await expect(host).toContainText("シミュレーション終了");
    await expect(page.locator(".transit-complete-notice")).toHaveCount(0);
    await checkpoint("first-review-aborted-ja");

    do { raw = await nextWait(raw); } while (!(steps.at(-1)!.lines.some(({ text }) => text.includes(reviewNotice))));
    await expect(host).toContainText("これから君の録画の審査を始める");
    do { raw = await nextWait(raw); } while (!(steps.at(-1)!.lines.some(({ text }) => text.includes(invite))));
    await expect(host).toContainText("私のオフィスに来てくれ");
    raw = await line("PEOF", raw);
    expect(raw.statusText).toMatch(/Location:\s*Dr\. Perelman's Office/i);
    await expect(host).toContainText("ペレルマン博士のオフィス");
    do { raw = await nextWait(raw); } while (steps.at(-1)!.lines.every(({ text }) => !text.includes(success) && !text.includes(omission)));

    if (recorded) {
      expect(raw.presentation.activeInput?.kind).toBe("char");
      expect(steps.at(-1)!.lines.some(({ text }) => text.includes(success))).toBe(true);
      // Classic uses the native input. Exercise both locales on the bounded
      // projection without sending a game input while changing player settings.
      if (controls === "classic") await chooseControls("guided");
      await expect(host).toContainText("見事な仕事だったよ");
      await roundtrip("success", raw, /見事な仕事だったよ/, /An excellent job, PRISM\./);
      await auditReading(raw);
      if (controls === "classic") await chooseControls("classic");
      raw = await continueFrom(raw);
      expect(raw.presentation.activeInput?.kind).toBe("char");
      if (narrow) {
        expect(page.viewportSize()).toEqual({ width: 390, height: 844 });
        expect(initialReaderSize).toBe("17px");
        quoteReaderSize = await readerSize();
        expect(quoteReaderSize).toBe("17px");
        const heading = raw.statusText.replace(/\s+/g, " ").trim().toUpperCase();
        expect("* PART II *".startsWith(heading), `Canonical quote Grid ${JSON.stringify(raw.statusText)}`).toBe(true);
      } else {
        expect(raw.statusText).toMatch(/\* PART II \*/);
      }
      expect(raw.statusText).not.toMatch(/Mode:|Location:|Time:|Date:/i);
      if (controls === "classic") await chooseControls("guided");
      const quote = host.locator("blockquote").last();
      await expect(continueButton).toBeEnabled();
      await expect(host).toBeVisible();
      await expect(quote.locator("cite")).toHaveText("エドガー・アラン・ポー");
      expect((await quote.locator("p").textContent())!.split("\n")).toHaveLength(4);
      await roundtrip("quote", raw, /その闇の奥を見つめ/, /Deep into that darkness peering/);
      if (controls === "classic") await chooseControls("classic");
      raw = await continueFrom(raw);
      expect(raw.presentation.activeInput?.kind).toBe("line");
      expect(raw.statusText).toMatch(/Mode:\s*Communications Mode/i);
      await expect(input).toBeVisible();
      await expect(host.locator("li > span[lang=en]").last()).toHaveText("(WNNF)");
      await expect(host).toContainText("見事な仕事だったよ");
      await roundtrip("part-ii-line", raw, /特定のアウトレットを起動するには/, /To activate a specific outlet/);
      result = "success";
    } else {
      expect(raw.presentation.activeInput?.kind).toBe("line");
      expect(raw.statusText).toMatch(/Mode:\s*Communications Mode/i);
      expect(raw.statusText).not.toMatch(/\* PART II \*/);
      await expect(host).not.toContainText(/見事な仕事だったよ|An excellent job, PRISM/);
      await roundtrip("missing-transit", raw, /何らかの公共交通機関に乗ることだ.*その一件だけ録画してきてもらえるかな/,
        /Riding some form of public transportation\..*one additional recording\?/);
      result = "missing-transit";
    }
    await expect(continueButton).toHaveCount(0);
    await expect(review).toHaveCount(0);
    await expect(waitEcho).toHaveCount(prefixWaitEchoes + requestedWaits);
    const final = await rawTrace();
    const commands = steps.filter(({ request }) => request !== " ").map(({ request }) => request);
    const charIds = steps.filter(({ request }) => request === " ").map(({ preceding }) => preceding);
    expect(charIds).toHaveLength(recorded ? 2 : 0);
    expect(new Set(charIds).size).toBe(charIds.length);
    expect(final.requests).toEqual(controls === "classic" ? [...prefix.requests, ...commands] : prefix.requests);
    expect(await nativeAudit()).toEqual({ lines: commands,
      characters: charIds.map((inputId) => ({ value: " ", trusted: controls === "classic", inputId })) });
    expect(final.inputs.at(-1)?.inputId).toBe(inputId(raw));
  } finally {
    const trace = await rawTrace().catch(() => null);
    await attachEvidence(info, "first-review-runtime-observations", JSON.stringify({
      provenance: "Fresh Release 79 and the same live session as the completed Transit case",
      controls, viewport: page.viewportSize(), initialReaderSize, quoteReaderSize, startedAt, result, returnId, checkpoints, panels, steps, requestedWaits, stalledInput,
      observedMinutes: clock(beginning) === null ? null : observedMinutes,
      elapsedMs: Math.round(performance.now() - started), timeoutMs: info.timeout,
      prefixLineSubmissions: prefix.requests.length - 1, actualBridgeRequests: trace?.requests,
      nativeSubmissions: await nativeAudit().catch(() => null),
      observedBridgeInputs: trace?.inputs.map(({ inputId, previousInputId, inputKind }) => ({ inputId, previousInputId, inputKind })),
    }));
  }
}
