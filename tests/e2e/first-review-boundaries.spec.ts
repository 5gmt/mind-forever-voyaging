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
  await view.step(0);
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
  await view.report("stale start during pending", startReview);
  await expect(office).toBeDisabled();
  await view.report("same unconsumed prompt", invite);
  await expect(office).toBeEnabled();
  await view.step(22);
  await expect(office).toHaveCount(0);
  await view.report("stale invitation after office", invite);
  await expect(office).toHaveCount(0);
  await view.step(23);
  const evaluation = await view.step(24);
  await expect(view.continued).toBeEnabled();
  await view.report("duplicate evaluation", evaluation);
  await expect(view.continued).toBeEnabled();
  const quote = await view.step(25);
  await expect(view.continued).toBeEnabled();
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
  await expect(view.host).toContainText("その一件だけ録画してきてもらえるかな");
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
  for (const index of [0, 1, 21, 22, 23, 24, 25]) await view.step(index);
  await expect(view.continued).toBeEnabled();
  await view.host.locator(".story-presentation-scroll").evaluate(async (surface) => {
    surface.scrollTop = 0;
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  await view.step(26);
  await expect(view.input).toBeVisible();
  await expect(view.host.getByText("特定のアウトレットを起動するには、対応するコードを入力してください。").last()).toBeInViewport({ ratio: 1 });
  await expect(view.host.locator("cite").last()).toHaveText("エドガー・アラン・ポー");
  await view.record("first-review-line-viewport", info);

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
});
