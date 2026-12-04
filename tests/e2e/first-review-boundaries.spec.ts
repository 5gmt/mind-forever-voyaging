import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { readFile } from "node:fs/promises";
import type { BridgePresentation } from "../../app/story-presentation";
import { controlBridgeTranscripts } from "./controlled-bridge";
import { attachEvidence } from "./evidence-attachments";

type Capture = { bridgeStatusText: string };
const observed = async () => JSON.parse(await readFile(
  new URL("../fixtures/parchment-first-review-runtime-observed.json", import.meta.url), "utf8",
)) as typeof import("../fixtures/parchment-first-review-runtime-observed.json");
const canonicalSelector = 'iframe[src="/player.html"]';

async function start(page: Page) {
  const bridge = await controlBridgeTranscripts(page);
  const frame = page.frameLocator(canonicalSelector);
  const deck = page.locator(".command-deck");
  const form = deck.locator("form");
  const host = frame.locator("#amfv-localized-presentation-host");
  const inner = frame.locator("#windowport .BufferWindowInner");
  const review = deck.locator(".first-review-controls");
  const input = deck.locator("#command-input");
  const continued = deck.locator("#first-review-continue");
  const requestLog: string[] = [];
  const reports: { name: string; payload: Record<string, unknown> }[] = [];
  await page.exposeFunction("logFirstReviewCommand", (command: string) => requestLog.push(command));
  await page.addInitScript(() => {
    if (window === parent) return;
    window.addEventListener("message", (event) => {
      if (event.source !== parent || event.origin !== location.origin || event.data?.channel !== "amfv:bridge"
        || event.data.type !== "command") return;
      void (window as unknown as { logFirstReviewCommand(value: string): Promise<void> }).logFirstReviewCommand(event.data.command);
    }, true);
    window.addEventListener("input", (event) => {
      const input = event.target;
      if (!event.isTrusted && input instanceof HTMLTextAreaElement && input.classList.contains("LineInput")) {
        void (window as unknown as { logFirstReviewCommand(value: string): Promise<void> }).logFirstReviewCommand(input.value);
      }
    }, true);
  });
  const preferences = async (locale: "日本語" | "English", controls?: "Classic" | "Guided" | "Actions") => {
    const button = page.getByTitle(/Reading and play settings|読書とプレイの設定/);
    await button.click();
    const settings = page.locator(".access-panel");
    await settings.getByRole("button", { name: locale, exact: true }).click();
    if (controls) await settings.locator(".interaction-segments button").nth(["Classic", "Guided", "Actions"].indexOf(controls)).click();
    await button.click();
  };
  const open = async () => {
    await page.goto("/");
    await page.addStyleTag({ content: "nextjs-portal { display: none; }" });
    await page.getByRole("dialog", { name: /A Mind Forever Voyaging/i }).getByRole("button", { name: /^Begin|^始め/ }).click();
    await page.getByRole("button", { name: /Begin the original story|原作を始める/ }).click();
    await expect(input).toBeVisible();
    await bridge.hold();
    requestLog.length = 0;
  };
  // The interpreter executes the opening. Review turns below replace only
  // DOM lines, so production parses the real bridge's v3 output and IDs.
  const render = async (capture: Capture, suffix: BridgePresentation["lines"], retainEcho: boolean) => {
    await inner.evaluate((buffer, { suffix, retainEcho, status }) => {
      const current = retainEcho ? buffer.querySelector("textarea.Input")?.closest(".BufferLine") : null;
      const createLine = (source: typeof suffix[number], line: HTMLElement = document.createElement("div")) => {
        line.className = source.classes.join(" ");
        line.replaceChildren(...source.runs.map((run) => {
          const element = document.createElement(run.tag);
          element.className = run.classes.join(" ");
          if (element instanceof HTMLTextAreaElement) element.maxLength = element.classList.contains("LineInput") ? 160 : 1;
          else element.textContent = run.text;
          return element;
        }));
        if (!source.runs.length) line.textContent = source.text;
        return line;
      };
      buffer.replaceChildren(...suffix.map((source, index) => createLine(source, index === 0 ? current as HTMLElement ?? undefined : undefined)));
      const grid = document.querySelector(".GridWindow")!;
      grid.replaceChildren(...status.split("\n").map((text) => {
        const line = document.createElement("div");
        line.className = "GridLine";
        line.textContent = text || " ";
        return line;
      }));
    }, { suffix, retainEcho, status: capture.bridgeStatusText });
    return bridge.capture();
  };
  const report = async (name: string, payload: Record<string, unknown>) => {
    reports.push({ name, payload });
    await bridge.post(payload);
  };

  const fixture = await observed();
  const fixtureReview = fixture.sessions[0].review.steps;
  const arm = async (negative = false) => {
    const session = fixture.sessions[negative ? 2 : 0];
    const last = session.observations.at(-1)!;
    const replay = await render(last, last.presentation.lines, false);
    await report("first 2041", { ...replay, text: "PRISM\nThis simulation is based 10 years hence.\n" + replay.text });
    return replay;
  };
  const step = async (index: number, negative = false) => {
    const turn = fixture.sessions[negative ? 2 : 0].review.steps[index];
    const replay = await render(turn.observation, [...(turn.echo ? [turn.echo] : []), ...turn.response], Boolean(turn.echo));
    await report(`fixture step ${index}`, replay);
    return replay;
  };
  const record = async (name: string, info: TestInfo) => {
    await attachEvidence(info, name, JSON.stringify({ provenance: "controlled DOM with the normal application and actual bridge after native opening", requestLog, reports }));
    await attachEvidence(info, name + "-accessibility",
      ["# Reader", await page.locator("body").ariaSnapshot(), "# Player", await frame.locator("body").ariaSnapshot()].join("\n\n"), "text/plain");
    await attachEvidence(info, name, await page.screenshot(), "image/png");
  };

  return { bridge, page, frame, form, host, inner, review, input, continued, preferences, open, arm, step, report, render, requestLog, record, fixtureReview };
}

const inspectReview = (view: Awaited<ReturnType<typeof start>>, command: string) =>
  view.review.getByRole("button", { name: command, exact: true });

test("first-review observation boundaries", async ({ page }, info) => {
  test.setTimeout(120_000);
  const view = await start(page);
  await view.open();
  await view.preferences("日本語", "Guided");
  const simulation = await view.arm();
  await expect(inspectReview(view, "シミュレーションを終了")).toBeEnabled();
  const withUnseenTerminal = (frame: typeof simulation) => {
    const late = structuredClone(frame);
    late.presentation.lines[late.presentation.terminalLine].id += "-delayed";
    return late;
  };
  const lateSimulation = withUnseenTerminal(simulation);
  lateSimulation.statusText = lateSimulation.statusText.replace(/Kennedy Park/i, "Unknown Room");
  lateSimulation.text += "\nYour findings were valid; that the Plan must be cancelled.";
  await view.report("novel first-2041 report while native input differs", lateSimulation);
  await expect(view.review).toHaveCount(0);
  await expect(page.locator(".location-block strong")).toHaveText("ケネディ公園");
  await expect(page.locator("main")).toHaveAttribute("data-phase", "field");
  await view.step(0);
  await expect(view.host).toContainText("シミュレーション終了");

  const waitTurn = view.fixtureReview[2];
  const carry = await view.render(waitTurn.observation, [waitTurn.echo!, ...waitTurn.response], true);
  await view.report("novel eventless WAIT while native input differs", withUnseenTerminal(carry));
  await expect(view.review).toHaveCount(0);
  await view.report("genuine eventless WAIT", carry);
  await expect(inspectReview(view, "5分待つ")).toBeEnabled();
  const startReview = await view.step(1);
  const invite = await view.step(21);
  const office = inspectReview(view, "ペレルマン博士のオフィスに接続");
  await expect(office).toBeEnabled();
  await view.report("stale initial-2041 report", simulation);
  await expect(page.locator("main")).toHaveAttribute("data-mode", "communications");
  await view.report("duplicate invitation", invite);
  await expect(view.host.getByText(/私のオフィスに来てくれ/)).toHaveCount(1);
  await view.report("temporarily pending", { ...invite, acceptsInput: false });
  await expect(office).toBeDisabled();
  const submit = view.form.locator('button[type="submit"]');
  await view.input.fill("WAIT FOR 5 MINUTES");
  await expect(view.input).toBeVisible();
  await expect(view.inner.locator("textarea.LineInput")).toBeEnabled();
  await expect(submit).toBeDisabled();
  await view.input.press("Enter");
  expect(view.requestLog).toEqual([]);
  await view.report("stale start during pending", startReview);
  await expect(office).toBeDisabled();
  await view.report("same unconsumed prompt", invite);
  await expect(office).toBeEnabled();
  await expect(submit).toBeEnabled();
  await view.input.clear();
  await view.step(22);
  await expect(office).toHaveCount(0);
  await view.report("stale invitation after office", invite);
  await expect(office).toHaveCount(0);
  await view.step(23);
  const evaluation = await view.step(24);
  await expect(view.continued).toBeEnabled();
  await view.report("duplicate evaluation", evaluation);
  await expect(view.continued).toBeEnabled();
  await view.preferences("日本語", "Classic");
  const quote = await view.step(25);
  await expect(view.host).toBeHidden();
  await expect(view.inner.locator("textarea.Input:not(.LineInput)")).toBeEnabled();
  await view.preferences("日本語", "Guided");
  await expect(view.continued).toBeEnabled();
  const poe = view.host.locator("blockquote").filter({ hasText: "エドガー・アラン・ポー" });
  await expect(poe.locator("p")).toBeInViewport({ ratio: 1 });
  await expect(poe.locator("cite")).toBeInViewport({ ratio: 1 });
  await expect(view.host.locator(".story-presentation-prompt").last()).toBeInViewport({ ratio: 1 });
  await view.record("first-review-quote-after-classic", info);
  const scroll = view.host.locator(".story-presentation-scroll");
  const box = (await scroll.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -(await scroll.evaluate((node) => node.scrollHeight)));
  const readingTop = () => scroll.evaluate((node) => node.scrollTop);
  await expect.poll(readingTop).toBe(0);
  await view.preferences("English");
  await expect(view.host).toHaveAttribute("lang", "en");
  await expect.poll(readingTop).toBe(0);
  await view.preferences("日本語");
  await expect(view.host).toHaveAttribute("lang", "ja");
  await expect.poll(readingTop).toBe(0);
  await view.report("duplicate quote", quote);
  await expect(view.continued).toBeEnabled();
  const conflict = structuredClone(quote);
  const verse = conflict.presentation.lines.find(({ text }) => text.includes("Deep into that darkness"));
  verse!.runs[0].text += " conflicting run";
  await view.report("conflicting same-ID quote", conflict);
  await expect(view.continued).toHaveCount(0);
  await expect(view.form).toHaveCount(0);
  await expect(view.inner).not.toHaveAttribute("inert", "");
  expect(view.requestLog).toEqual([]);

  await view.open();
  await view.arm();
  const aborted = await view.step(0);
  await expect(inspectReview(view, "5分待つ")).toBeEnabled();
  await view.inner.locator("textarea.Input").evaluate((native: HTMLTextAreaElement) => {
    native.disabled = true;
    window.postMessage({ channel: "amfv:bridge", type: "command", command: "WAIT FOR 5 MINUTES" }, location.origin);
  });
  await expect(view.review).toHaveCount(0);
  await expect(view.inner).not.toHaveAttribute("inert", "");
  await view.report("stable report after actual busy", aborted);
  await expect(view.review).toHaveCount(0);
  expect(view.requestLog).toEqual([]);

  await view.open();
  const beforeMissingHistory = await view.arm();
  const barePrompt = beforeMissingHistory.presentation.lines[beforeMissingHistory.presentation.terminalLine];
  const noHistory = await view.render({ bridgeStatusText: beforeMissingHistory.statusText }, [barePrompt], false);
  await view.report("live first-2041 input rejected by history", noHistory);
  await expect(view.review).toHaveCount(0);
  await view.arm();
  await expect(view.review).toHaveCount(0);
  await view.step(0);
  await expect(view.host.getByText(/シミュレーション終了/)).toHaveCount(0);

  await view.open();
  const openingLine = await view.inner.locator(".BufferLine:has(textarea.LineInput)").elementHandle();
  expect(openingLine).not.toBeNull();
  const openingInput = await view.bridge.capture();
  await view.arm();
  const departure = view.fixtureReview[0];
  await view.render(departure.observation, [departure.echo!, ...departure.response], true);
  // Reuse a live node whose ID is already in the ordinary history. Its
  // signed ABORT suffix is valid, but history cannot replace that entry.
  await view.inner.evaluate((buffer, original) => {
    const newlyRendered = buffer.querySelector("textarea.LineInput")!.closest(".BufferLine")!;
    original.replaceChildren(...newlyRendered.childNodes);
    newlyRendered.replaceWith(original);
    const older = document.createElement("div");
    older.className = "BufferLine";
    older.textContent = "* PART II *";
    buffer.prepend(older);
  }, openingLine!);
  const rejectedExit = await view.bridge.capture();
  expect(rejectedExit.presentation.lines[rejectedExit.presentation.terminalLine].id)
    .toBe(openingInput.presentation.lines[openingInput.presentation.terminalLine].id);
  await view.report("live ABORT rejected by previously occupied history input", rejectedExit);
  await expect(page.locator("main")).toHaveAttribute("data-mode", "communications");
  await expect(page.locator("main")).toHaveAttribute("data-phase", "field");
  await expect(view.inner).toContainText("Aborting to Communications Mode.");
  await expect(view.inner).not.toHaveAttribute("inert", "");
  await expect(view.review).toHaveCount(0);
  await view.arm();
  await expect(page.locator(".mode-subreadout")).toHaveText("Rockvil");
  await expect(view.review).toHaveCount(0);

  await view.open();
  const beforeEligibilityLoss = await view.arm();
  const firstLines = beforeEligibilityLoss.presentation.lines;
  const ordinaryResponse = structuredClone(firstLines[beforeEligibilityLoss.presentation.terminalLine - 1]);
  ordinaryResponse.text = "The following simulations are available.";
  ordinaryResponse.runs = [];
  const outOfScope = await view.render({ bridgeStatusText: beforeEligibilityLoss.statusText },
    [...firstLines.slice(0, -1), ordinaryResponse, firstLines.at(-1)!], false);
  await view.report("new 2041 input after the parent loses initial eligibility", outOfScope);
  await expect(view.review).toHaveCount(0);
  await view.arm();
  await expect(view.review).toHaveCount(0);

  await view.open();
  await view.arm();
  for (const index of [0, 1, 21, 22, 23, 24]) await view.step(index);
  await expect(view.continued).toBeEnabled();
  await view.inner.locator("textarea.Input").evaluate((native) => {
    native.closest(".BufferLine")!.prepend("Changed after the report. ");
  });
  await view.continued.click();
  await expect(view.continued).toHaveCount(0);
  await expect(view.inner).not.toHaveAttribute("inert", "");
  const lookEcho = structuredClone(view.fixtureReview[22].echo!);
  lookEcho.text = ">LOOK";
  for (const run of lookEcho.runs) if (run.classes.includes("Style_input")) run.text = "LOOK";
  const finalTurn = view.fixtureReview[26];
  await view.report("unknown LOOK after unavailable Space",
    await view.render(finalTurn.observation, [lookEcho, ...finalTurn.response], false));
  const look = view.host.locator(".story-presentation-command").filter({ hasText: /^> LOOK$/ }).last();
  const latestResponse = look.locator("xpath=following-sibling::*[1]");
  await expect(latestResponse).toContainText("To activate a specific outlet, submit the associated code.");
  await expect(latestResponse).toHaveAttribute("lang", "en");
  expect(view.requestLog).toEqual([]);
  await view.record("first-review-observation-boundaries", info);
});

test("first-review assisted controls", async ({ page }, info) => {
  test.setTimeout(120_000);
  const view = await start(page);
  await view.open();
  await view.preferences("日本語", "Guided");
  await view.arm();
  const main = inspectReview(view, "シミュレーションを終了");
  await main.click();
  await expect(view.input).toHaveValue("ABORT");
  await view.input.fill("LOOK");
  await expect(view.input).toHaveValue("LOOK");
  expect(view.requestLog).toEqual([]);
  const companion = page.locator(".companion-panel");
  await page.locator(".header-actions > button").first().click();
  await companion.getByRole("tab", { name: "探索" }).click();
  await companion.getByRole("button", { name: "シミュレーションを終了" }).click();
  await expect(view.input).toHaveValue("ABORT");
  await companion.locator(".close-context").click();
  await expect(companion.locator(".first-review-controls")).toHaveCount(0);
  await view.preferences("English", "Classic");
  await expect(view.review).toHaveCount(0);
  await expect(view.input).toBeVisible();
  await view.preferences("English", "Actions");
  const end = inspectReview(view, "End Simulation");
  await end.evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
  await expect.poll(() => view.requestLog).toEqual(["ABORT"]);
  await view.step(0);
  await view.step(1);
  const invited = await view.step(21);
  await expect(inspectReview(view, "Connect to Dr. Perelman’s office")).toBeEnabled();
  await view.preferences("日本語", "Guided");
  await inspectReview(view, "ペレルマン博士のオフィスに接続").click();
  await expect(view.input).toHaveValue("PEOF");
  const carried = view.fixtureReview[2];
  const waiting = await view.render(carried.observation, [carried.echo!, ...carried.response], true);
  await view.report("next prompt supersedes draft", waiting);
  await expect(view.input).toHaveValue("");
  await view.report("old invitation cannot restore draft", invited);
  await expect(inspectReview(view, "ペレルマン博士のオフィスに接続")).toHaveCount(0);
  expect(view.requestLog).toEqual(["ABORT"]);

  await view.open();
  await view.preferences("English", "Actions");
  await view.arm();
  await view.inner.locator("textarea.LineInput").evaluate((input: HTMLTextAreaElement) => {
    input.addEventListener("focus", () => {
      const char = document.createElement("textarea");
      char.className = "Input";
      char.maxLength = 1;
      input.replaceWith(char);
    }, { once: true });
  });
  await end.click();
  await expect(view.review).toHaveCount(0);
  expect(view.requestLog).toEqual([]);
  await expect(view.inner.locator("textarea.Input:not(.LineInput)")).toBeEnabled();

  await view.open();
  await view.arm();
  await view.inner.locator("textarea.LineInput").evaluate((input: HTMLTextAreaElement) => {
    input.classList.remove("LineInput");
    input.maxLength = 1;
  });
  await end.click();
  await expect(view.review).toHaveCount(0);
  expect(view.requestLog).toEqual([]);
  await view.record("first-review-assisted-controls", info);
});

test("first-review phase and recovery fallback", async ({ page }, info) => {
  test.setTimeout(120_000);
  const view = await start(page);
  await view.open();
  await view.preferences("日本語", "Actions");
  await view.arm(true);
  await view.step(0, true);
  await view.step(1, true);
  await view.step(21, true);
  await view.step(22, true);
  await view.step(23, true);
  const missing = await view.step(24, true);
  await expect(view.host).toContainText("何らかの公共交通機関に乗ることだ");
  await expect(view.review).toHaveCount(0);
  await expect(view.continued).toHaveCount(0);
  await expect(view.input).toBeVisible();
  await view.preferences("English");
  await expect(view.inner).toContainText("Riding some form of public transportation.");
  await view.preferences("日本語");
  const omission = view.host.getByText(/何らかの公共交通機関に乗ることだ.*その一件だけ録画してきてもらえるかな/);
  await expect(omission).toBeInViewport({ ratio: 1 });
  await expect(view.host.locator(".story-presentation-active-prompt")).toBeInViewport({ ratio: 1 });
  const current = await view.bridge.capture();
  expect(current.presentation.lines.at(-1)?.id).toBe(missing.presentation.lines.at(-1)?.id);
  await view.record("first-review-omission-after-locale", info);
  await view.report("unknown restore", { type: "command", command: "RESTORE" });
  const reentry = await view.arm(true);
  await expect(view.review).toHaveCount(0);
  await view.report("old missing result after restore", missing);
  await expect(view.review).toHaveCount(0);

  await view.open();
  await view.arm();
  await view.step(0);
  await view.step(1);
  const interrupted = await view.step(21);
  await view.report("stable report missing useful presentation", { ...interrupted, presentation: null });
  await expect(view.review).toHaveCount(0);
  await view.report("previous report after invalidation", interrupted);
  await expect(view.review).toHaveCount(0);
  await view.report("later chapter after fallback", { ...reentry, statusText: "* PART III *" });
  await expect(view.review).toHaveCount(0);

  await view.open();
  await view.arm();
  for (let index = 0; index <= 24; index++) await view.step(index);
  await expect(view.continued).toBeEnabled();
  const surface = view.host.locator(".story-presentation-scroll");
  const scrollTop = () => surface.evaluate(node => node.scrollTop);
  const settledScroll = () => surface.evaluate(node => new Promise<number>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve(node.scrollTop)));
  }));
  const nativeCharInput = view.inner.locator("textarea.Input:not(.LineInput)");
  const evaluationInput = (await view.bridge.capture()).presentation.lines.at(-1)?.id;
  expect(evaluationInput).toBeTruthy();
  await view.preferences("日本語", "Classic");
  await expect(view.host).toBeHidden();
  await expect(nativeCharInput).toBeEnabled();
  for (const controls of ["Guided", "Actions"] as const) {
    await view.preferences("日本語", controls);
    await expect(view.host.getByText(/見事な仕事だったよ/).last()).toBeInViewport({ ratio: 1 });
    await view.preferences("English");
    await expect(view.host.getByText(/An excellent job, PRISM/).last()).toBeInViewport({ ratio: 1 });
    // Model a position change delivered without wheel, key or pointer input,
    // as occurs when a viewport is clamped during layout.
    const previous = await scrollTop();
    expect(previous).toBeGreaterThan(0);
    expect(await surface.evaluate(node => { node.scrollTop = 0; return node.scrollTop; })).toBe(0);
    await settledScroll();
    await view.preferences("日本語");
    await expect(view.host.getByText(/見事な仕事だったよ/).last()).toBeInViewport({ ratio: 1 });
    expect((await view.bridge.capture()).presentation.lines.at(-1)?.id).toBe(evaluationInput);
    await expect(view.continued).toBeEnabled();
  }
  await view.record("first-review-success-after-reflow", info);

  await view.step(25);
  await expect(view.continued).toBeEnabled();
  await expect(view.host.getByText(/その闇の奥を見つめ/)).toBeInViewport({ ratio: 1 });
  const initialTop = await scrollTop();
  const box = (await surface.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -Math.floor(initialTop / 2));
  await expect.poll(scrollTop).toBeLessThan(initialTop);
  const manualTop = await settledScroll();
  expect(manualTop).toBeGreaterThan(0);
  await view.preferences("English");
  expect(await settledScroll()).toBe(manualTop);
  await page.setViewportSize({ width: 1280, height: 840 });
  expect(await settledScroll()).toBe(manualTop);
  await view.preferences("日本語");
  const toggle = page.locator(".header-actions > button").first();
  await toggle.click();
  const readingCompanion = page.locator(".companion-panel");
  await expect(readingCompanion).toHaveAttribute("aria-hidden", "false");
  await readingCompanion.locator(".close-context").click();
  await expect(readingCompanion).toHaveAttribute("aria-hidden", "true");
  expect(await settledScroll()).toBe(manualTop);

  await view.step(26);
  await expect(view.input).toBeVisible();
  await expect(view.host.getByText("特定のアウトレットを起動するには、対応するコードを入力してください。").last()).toBeInViewport({ ratio: 1 });
  await expect(view.host.locator("cite").last()).toHaveText("エドガー・アラン・ポー");
  await view.record("first-review-line-viewport", info);
  await page.setViewportSize({ width: 1440, height: 900 });

  await view.open();
  await view.arm();
  await expect(view.review).toBeVisible();
  const companion = page.locator(".companion-panel");
  await page.locator(".header-actions > button").first().click();
  await companion.locator('button[role="tab"]').last().click();
  await page.getByRole("button", { name: "Open spoiler/debug tools" }).click();
  await page.getByRole("button", { name: "Enable spoilers & load QA build" }).click();
  await expect(page.locator("main")).toHaveAttribute("data-qa", "true");
  await expect(view.review).toHaveCount(0);
  await page.getByRole("button", { name: "Leave QA and return to canonical story" }).click();
  await expect(page.locator("main")).toHaveAttribute("data-qa", "false");
  await expect(view.review).toHaveCount(0);
  await view.record("first-review-phase-and-recovery-fallback", info);

  await page.setViewportSize({ width: 390, height: 844 });
  const grid = view.frame.locator("#windowport .GridWindow");
  const settings = page.getByTitle(/Reading and play settings|読書とプレイの設定/);
  const nativeChar = view.inner.locator("textarea.Input:not(.LineInput):not([disabled])");
  const poe = view.host.locator("blockquote").filter({ hasText: /エドガー・アラン・ポー|Edgar Allan Poe/ });
  const evaluationStep = view.fixtureReview[24];
  const quoteStep = view.fixtureReview[25];
  type Report = Awaited<ReturnType<typeof view.bridge.capture>>;
  type QuoteWrite = { inputId: string | undefined; value: string; trusted: boolean };
  const terminalId = (report: Report) => report.presentation.lines[report.presentation.terminalLine].id;
  const captureSpaces = () => view.frame.locator("body").evaluate(() => {
    const player = window as unknown as {
      quoteWrites: QuoteWrite[];
      AMFVFirstReviewBridge: { read: () => { presentation: BridgePresentation } };
    };
    const writes: QuoteWrite[] = [];
    player.quoteWrites = writes;
    window.addEventListener("input", (event) => {
      const target = event.target;
      if (!(target instanceof HTMLTextAreaElement) || target.maxLength !== 1 || target.classList.contains("LineInput")) return;
      const { presentation } = player.AMFVFirstReviewBridge.read();
      writes.push({ inputId: presentation.lines[presentation.terminalLine].id, value: target.value, trusted: event.isTrusted });
    }, true);
  });
  const spaces = () => view.frame.locator("body").evaluate(() => (window as unknown as { quoteWrites: QuoteWrite[] }).quoteWrites);
  const openQuoteSession = async () => {
    await view.open();
    await captureSpaces();
  };
  const prepareEvaluation = async () => {
    await openQuoteSession();
    await view.arm();
    for (const index of [0, 1, 21, 22, 23]) await view.step(index);
  };
  const acceptEvaluation = async () => {
    await prepareEvaluation();
    const evaluation = await view.step(24);
    await expect(view.continued).toBeEnabled();
    return evaluation;
  };
  const renderQuote = (bridgeStatusText: string, response = quoteStep.response) => view.render({ bridgeStatusText }, response, false);
  const setGrid = (text: string) => grid.evaluate((node, text) => {
    const line = document.createElement("div");
    line.className = "GridLine";
    line.textContent = text;
    node.replaceChildren(line);
  }, text);
  const assertUnassistedQuote = async () => {
    await expect(view.continued).toHaveCount(0);
    await expect(poe).toHaveCount(0);
    expect(await spaces()).toEqual([]);
    expect(view.requestLog).toEqual([]);
  };
  const assertNativeQuote = async () => {
    await assertUnassistedQuote();
    await expect(view.inner).not.toHaveAttribute("inert", "");
    await expect(nativeChar).toBeEnabled();
  };

  const acceptedQuote = await test.step("retain both character inputs across reading settings and Grid shapes", async () => {
    const evaluation = await acceptEvaluation();
    const evaluationId = terminalId(evaluation);
    const bufferSize = () => view.frame.locator("html").evaluate((node) => getComputedStyle(node).getPropertyValue("--glkote-buffer-size").trim());
    await expect.poll(bufferSize).toBe("17px");
    const write = (inputId: string | undefined) => ({ inputId, value: " ", trusted: false });
    await view.continued.press("Space");
    await expect.poll(spaces).toEqual([write(evaluationId)]);
    await expect(view.continued).toBeDisabled();

    const quote = await renderQuote("                                  * PART ");
    const quoteId = terminalId(quote);
    expect(evaluationId).toBeTruthy();
    expect(quoteId).toBeTruthy();
    expect(quoteId).not.toBe(evaluationId);
    const reports: { viewport: ReturnType<Page["viewportSize"]>; fontSize: string; inputId: string | undefined; statusText: string; lang: string | null; focus: string | null }[] = [];
    const assertQuote = async (language: "ja" | "en", name: string, report: Report) => {
      expect(terminalId(report)).toBe(quoteId);
      expect(report.presentation.activeInput?.kind).toBe("char");
      await view.report(name, report);
      await expect(view.continued).toBeEnabled();
      await expect(view.continued).toBeFocused();
      await expect(nativeChar).not.toBeFocused();
      await expect(view.host).toBeVisible();
      await expect(view.host).toHaveAttribute("lang", language);
      await expect(view.inner).toHaveAttribute("inert", "");
      await expect(view.inner).toHaveAttribute("aria-hidden", "true");
      await expect(grid).not.toHaveAttribute("aria-hidden", "true");
      expect(await grid.innerText()).toBe(report.statusText);
      await expect(poe).toHaveCount(1);
      await expect(poe.locator("cite")).toHaveText(language === "ja" ? "エドガー・アラン・ポー" : "-- Edgar Allan Poe");
      expect((await poe.locator("p").textContent())!.split("\n")).toHaveLength(4);
      expect(await spaces()).toEqual([write(evaluationId)]);
      expect(view.requestLog).toEqual([]);
      reports.push({ viewport: page.viewportSize(), fontSize: await bufferSize(), inputId: terminalId(report), statusText: report.statusText,
        lang: await view.host.getAttribute("lang"), focus: await page.evaluate(() => document.activeElement?.id ?? null) });
    };
    const changeGrid = async (text: string) => {
      await setGrid(text);
      const report = await view.bridge.capture();
      expect(report.statusText.trim()).toBe(text.trim());
      return report;
    };
    const changeSize = async (size: "S" | "M" | "L") => {
      await settings.click();
      await page.locator(".access-panel").getByRole("button", { name: size, exact: true }).click();
      await settings.click();
      await expect(settings).toBeFocused();
      await expect.poll(bufferSize).toBe({ S: "15px", M: "17px", L: "20px" }[size]);
      await view.continued.focus();
    };
    await view.report("narrow M quote", quote);
    await expect(view.continued).toBeEnabled();
    await view.continued.focus();
    await view.report("old evaluation while the clipped quote is active", evaluation);
    await expect(view.continued).toBeEnabled();
    await expect(view.continued).toBeFocused();
    await assertQuote("ja", "repeat narrow M quote", quote);
    await changeSize("S");
    await assertQuote("ja", "S quote with full Grid heading", await changeGrid("  * PART II *  "));
    await changeSize("L");
    await assertQuote("ja", "L quote with blank Grid", await changeGrid("      "));
    await page.setViewportSize({ width: 620, height: 844 });
    await assertQuote("ja", "wider L quote with partial Grid heading", await changeGrid(" * PART I "));
    await view.preferences("English");
    await expect(settings).toBeFocused();
    await view.continued.focus();
    await assertQuote("en", "English on the same character input", await view.bridge.capture());
    await expect(poe.locator("p")).toContainText("Doubting, dreaming dreams no mortal");
    await view.preferences("日本語");
    await expect(settings).toBeFocused();
    await changeSize("M");
    await page.setViewportSize({ width: 390, height: 844 });
    await assertQuote("ja", "Japanese after returning to narrow M", await changeGrid(" * PART "));
    await view.record("controlled-first-review-accepted-quote", info);
    // The click uses the current Grid, which can change before its report reaches the parent.
    await changeGrid(" * PART II * ");
    await view.continued.click();
    await expect.poll(spaces).toEqual([write(evaluationId), write(quoteId)]);
    await expect(view.continued).toBeDisabled();
    await view.step(26);
    await expect(view.continued).toHaveCount(0);
    await expect(view.input).toBeEnabled();
    await expect(poe).toHaveCount(1);
    await expect(view.host.getByText("特定のアウトレットを起動するには、対応するコードを入力してください。").last()).toBeInViewport({ ratio: 1 });
    await attachEvidence(info, "controlled-first-review-quote-settings", JSON.stringify({ reports, spaces: await spaces() }));
    return quote;
  });

  await test.step("reject unidentified or contradictory Grid at acceptance and delivery", async () => {
    for (const status of ["* PART I *", "* PART IV *", "* PART IV", "Unknown status", "* PART\nMode: Communications Mode\nLocation: Dr. Perelman's Office", "* PART\nTime: 3:15PM\nDate: 6/2/2041"]) {
      await acceptEvaluation();
      await view.report(`reject quote status ${JSON.stringify(status)}`, await renderQuote(status));
      await assertNativeQuote();
    }
    await acceptEvaluation();
    await view.report("initially verified clipped quote", await renderQuote("* PART"));
    await expect(view.continued).toBeEnabled();
    await setGrid("* PART IV");
    await view.continued.click();
    await assertNativeQuote();
  });

  await test.step("reject quotes with missing, changed or duplicated canonical lines", async () => {
    const verse = quoteStep.response.findIndex(({ text }) => text.includes("wondering, fearing"));
    const attribution = quoteStep.response.findIndex(({ text }) => text.includes("Edgar Allan Poe"));
    const replaceLeaf = (line: number, from: string | RegExp, to: string) => quoteStep.response.map((leaf, index) => index === line
      ? { ...leaf, runs: leaf.runs.map((run) => ({ ...run, text: run.text.replace(from, to) })) } : leaf);
    for (const [name, lines] of [
      ["missing verse", quoteStep.response.filter((_, index) => index !== verse)],
      ["repeated verse", quoteStep.response.toSpliced(verse, 0, quoteStep.response[verse])],
      ["changed verse", replaceLeaf(verse, "wondering", "wandering")],
      ["missing attribution", quoteStep.response.filter((_, index) => index !== attribution)],
      ["changed attribution", replaceLeaf(attribution, "Edgar Allan Poe", "Another Author")],
      ["missing prompt text", replaceLeaf(quoteStep.response.length - 1, /./g, "")],
      ["changed prompt", replaceLeaf(quoteStep.response.length - 1, "any", "every")],
    ] as const) {
      await acceptEvaluation();
      await view.report(`reject quote with ${name}`, await renderQuote("* PART", lines));
      await assertNativeQuote();
    }
  });

  await test.step("require a new live ID and accepted signed success in the same session", async () => {
    const evaluation = await acceptEvaluation();
    const staleTerminal = await view.inner.locator(".BufferLine").last().elementHandle();
    await renderQuote("* PART");
    await view.inner.locator(".BufferLine").last().evaluate((current, stale) => {
      stale.setAttribute("class", current.getAttribute("class") ?? "");
      stale.replaceChildren(...current.childNodes);
      current.replaceWith(stale);
    }, staleTerminal);
    await staleTerminal.dispose();
    const sameId = await view.bridge.capture();
    expect(terminalId(sameId)).toBe(terminalId(evaluation));
    await view.report("reject quote at the earlier success ID", sameId);
    await assertNativeQuote();

    await prepareEvaluation();
    const unsigned = structuredClone(evaluationStep.echo!);
    unsigned.runs.find((run) => run.classes.includes("Style_input"))!.classes = ["Style_normal"];
    await view.report("success prose with unsigned WAIT echo", await view.render(evaluationStep.observation, [unsigned, ...evaluationStep.response], true));
    await expect(view.continued).toHaveCount(0);
    await view.report("quote after rejected success", await renderQuote("* PART"));
    await assertUnassistedQuote();

    await acceptEvaluation();
    await view.report("RESTORE after accepted success", { type: "command", command: "RESTORE" });
    await view.report("quote after RESTORE", await renderQuote("* PART"));
    await assertUnassistedQuote();

    await openQuoteSession();
    await view.report("old quote report after Document replacement", acceptedQuote);
    await assertUnassistedQuote();
    await view.report("live quote with no accepted success in the new session", await renderQuote("* PART"));
    await assertUnassistedQuote();
  });
  await view.record("controlled-first-review-rejected-quotes", info);
});
