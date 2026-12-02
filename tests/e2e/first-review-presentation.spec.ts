import { expect, test, type Browser, type Page, type TestInfo } from "@playwright/test";
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { FirstReviewHistoryScope, FirstReviewKind } from "../../app/first-review-presentation";
import type { BridgePresentation } from "../../app/story-presentation";
const opening: typeof import("../fixtures/parchment-opening-payload.json") = JSON.parse(readFileSync(new URL("../fixtures/parchment-opening-payload.json", import.meta.url), "utf8"));
const natural: typeof import("../fixtures/parchment-first-review-runtime-observed.json") = JSON.parse(readFileSync(new URL("../fixtures/parchment-first-review-runtime-observed.json", import.meta.url), "utf8"));

const require = createRequire(import.meta.url);
const replay = natural.sessions[0].review.steps.slice(-4);
const playerPath = "/player.html";
const playerSelector = `iframe[src="${playerPath}"]`;
const hostSelector = "#amfv-localized-presentation-host";
const innerSelector = "#windowport .BufferWindowInner";
const continueSelector = ".command-deck .continue-button";
const stamps = ["success", "part-ii-quote", "part-ii-line"] as const;
type Stage = typeof stamps[number];
type Report = { channel: string; type: string; presentation?: BridgePresentation; inputKind: "line" | "char"; acceptsInput: boolean; statusText: string; text: string; recentText: string };
type LiveBridge = {
  read: () => { presentation: BridgePresentation; statusText: string };
  sendSpace: (document: Document, id: string, check: (frame: ReturnType<LiveBridge["read"]>, reserve: boolean) => boolean) => boolean;
};
type PlayerWindow = Window & {
  AMFVFirstReviewBridge: LiveBridge;
  AMFVPresentationBridge: { extract: (document: Document, style: typeof getComputedStyle) => BridgePresentation };
  rendered: Record<string, { report: Report; scope?: FirstReviewHistoryScope }>;
  trace: Array<{ kind: string; value: string; trusted: boolean }>;
  holdReports: boolean;
  nextOnInput?: () => void;
};

let bundle: Buffer;
test.beforeAll(async () => {
  // Bundle the actual client shell with a test-only scope producer, without adding an app route.
  const { webpack } = require("next/dist/compiled/webpack/webpack");
  const output = await mkdtemp(join(tmpdir(), "amfv-first-review-"));
  try {
    await new Promise<void>((resolve, reject) => webpack({
      entry: fileURLToPath(new URL("./fixtures/first-review-shell.tsx", import.meta.url)),
      mode: "development", devtool: false,
      output: { path: output, filename: "shell.js" },
      resolve: { extensions: [".ts", ".tsx", ".js"] },
      module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: fileURLToPath(new URL("./fixtures/compile-ts.mjs", import.meta.url)) }] },
    }, (error: Error | null, stats: { hasErrors: () => boolean; toString: (options: string) => string }) => {
      if (error || stats.hasErrors()) reject(error ?? new Error(stats.toString("errors-only")));
      else resolve();
    }));
    bundle = await readFile(join(output, "shell.js"));
  } finally {
    await rm(output, { recursive: true, force: true });
  }
});

async function start(page: Page) {
  const css = (await readFile(new URL("../../app/globals.css", import.meta.url), "utf8")).replace('@import "tailwindcss";', "");
  await page.route("**/first-review-controlled", (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>${css}</style></head><body><div id="root"></div><script src="/first-review-controlled.js"></script></body></html>` }));
  await page.route("**/first-review-controlled.js", (route) => route.fulfill({ contentType: "text/javascript; charset=utf-8", body: bundle }));
  await page.route(`**${playerPath}*`, (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <style>#gameport{position:absolute;inset:0} .BufferWindow{position:absolute;inset:30px 0 0;overflow:auto} .BufferLine{white-space:pre-wrap} .GridWindow{white-space:pre}</style>
    <link rel="stylesheet" href="/player-overrides.css"></head>
    <body><div id="gameport"><div id="windowport"><div class="GridWindow"></div><div class="BufferWindow"><div class="BufferWindowInner"></div></div></div></div><script src="/player-bridge.js"></script></body></html>` }));
  await page.addInitScript((selector) => {
    if (window.parent !== window) return;
    window.addEventListener("message", (event) => {
      const frame = document.querySelector<HTMLIFrameElement>(selector);
      const player = frame?.contentWindow as PlayerWindow | null;
      const parent = window as Window & { holdReviewReports?: boolean };
      if (event.source !== player || event.data?.channel !== "amfv:bridge" || event.data.manualReview) return;
      if (parent.holdReviewReports || (event.data.type === "transcript" && player?.holdReports)) event.stopImmediatePropagation();
    }, true);
  }, playerSelector);
  await page.goto("/first-review-controlled");
  await page.getByRole("dialog").getByRole("button", { name: /^Begin/ }).click();
  const frame = page.frameLocator(playerSelector);
  await expect(frame.locator(hostSelector)).toBeAttached();
  const player = frame.locator("body");
  await installPlayerInput(player);
  return { player, host: frame.locator(hostSelector), inner: frame.locator(innerSelector), grid: frame.locator(".GridWindow"),
    next: page.locator(continueSelector), form: page.locator("#command-input") };
}

type View = Awaited<ReturnType<typeof start>>;

async function installPlayerInput(body: View["player"]) {
  await body.evaluate(() => {
    const player = window as unknown as PlayerWindow;
    player.rendered = {};
    player.trace = [];
    // Both a trusted browser key and a Space delivered by the real adapter reach the input handler.
    window.addEventListener("input", (event) => {
      const element = event.target as HTMLTextAreaElement | null;
      if (element?.tagName !== "TEXTAREA") return;
      player.trace.push({ kind: "input", value: element.value, trusted: event.isTrusted });
      if (element.maxLength === 1) player.nextOnInput?.();
    }, true);
    window.addEventListener("message", (event) => {
      if (event.data?.channel === "amfv:bridge" && event.data.type === "command") {
        player.trace.push({ kind: "command-message", value: event.data.command, trusted: event.isTrusted });
      }
    });
  });
}

async function render(view: View, name: "opening" | "before" | Stage, session = 1, options: { prefix?: boolean; afterKey?: boolean; afterFocus?: boolean } = {}) {
  const index = stamps.indexOf(name as Stage);
  const step = replay[index + 1];
  const reviewKind: FirstReviewKind | null = index < 0 ? null : stamps[index];
  const observation = step.observation;
  const lines = name === "opening" ? opening.presentation.lines
    : [...(step.echo ? [step.echo] : []), ...step.response];
  const statusText = name === "opening" ? "* PART I *" : observation.bridgeStatusText;
  const preceding = index <= 0 ? "before" : stamps[index - 1];
  return view.player.evaluate((_body, { name, lines, statusText, reviewKind, preceding, session, options, status }) => {
    const player = window as unknown as PlayerWindow;
    const advance = () => {
      const inner = document.querySelector('.BufferWindowInner')!;
      const previousInput = inner.querySelector("textarea");
      const previousLine = previousInput?.closest(".BufferLine");
      const makeLine = (source: typeof lines[number]) => {
        const line = document.createElement("div");
        line.className = source.classes.join(" ");
        for (const run of source.runs) {
          const element = run.tag === "textarea" ? previousInput ?? document.createElement("textarea") : document.createElement(run.tag);
          element.className = run.classes.join(" ");
          if (element instanceof HTMLTextAreaElement) {
            element.maxLength = element.classList.contains("LineInput") ? 160 : 1;
            element.value = "";
          } else element.textContent = run.text;
          line.append(element);
        }
        return line;
      };
      const existing = player.rendered[name];
      if (options.prefix && existing) {
        const older = makeLine(lines.find((line) => line.classes.includes("BlankPara"))!);
        inner.prepend(older);
      } else {
        const children = lines.map(makeLine);
        if (name === "success" && previousLine) {
          previousLine.replaceChildren(...children[0].childNodes);
          children[0] = previousLine as HTMLDivElement;
        }
        inner.replaceChildren(...children);
      }
      document.querySelector('.GridWindow')!.textContent = statusText;
      const presentation = player.AMFVPresentationBridge.extract(document, getComputedStyle);
      const inputKind = presentation.activeInput!.kind;
      const current = presentation.lines[presentation.terminalLine];
      const report = { channel: "amfv:bridge", type: "transcript", presentation, inputKind,
        acceptsInput: true, statusText, text: inner.textContent!, recentText: inner.textContent! };
      const previous = player.rendered[preceding]?.report.presentation;
      const previousId = previous?.lines[previous.terminalLine].id;
      const scope: FirstReviewHistoryScope | undefined = existing?.scope ?? (reviewKind && previousId ? {
        kind: reviewKind,
        input: { session, id: current.id!, kind: inputKind },
        previousInput: { session, id: previousId, kind: previous.activeInput!.kind },
        signature: { inputClasses: presentation.activeInput!.classes,
          lines: presentation.lines.slice(-lines.length), status: { mode: status.mode, location: status.location, chapter: status.chapterHeading as "I" | "II" | null } },
      } : undefined);
      player.rendered[name] = { report, scope };
      if (scope) (window.parent as Window & { supplyReviewScope: (document: Document, scope: FirstReviewHistoryScope) => void }).supplyReviewScope(document, scope);
      window.parent.postMessage(report, location.origin);
      return current.id;
    };
    if (options.afterKey) {
      player.nextOnInput = () => {
        player.nextOnInput = undefined;
        advance();
      };
    } else if (options.afterFocus) {
      document.querySelector("textarea")!.addEventListener("focus", advance, { once: true });
    } else return advance();
  }, { name, lines, statusText, reviewKind, preceding, session, options, status: observation.status });
}

async function deliver(view: View, name: string, mode: "same" | "pending" | "missing" | "conflicting" = "same") {
  await view.player.evaluate((_body, { name, mode }) => {
    const stored = (window as unknown as PlayerWindow).rendered[name].report;
    const report = structuredClone(stored);
    if (mode === "pending") report.acceptsInput = false;
    if (mode === "missing") delete report.presentation;
    if (mode === "conflicting") report.presentation!.lines[report.presentation!.terminalLine].runs[0].text += " changed";
    window.parent.postMessage({ ...report, manualReview: true }, location.origin);
  }, { name, mode });
}

async function ownership(view: View, projected: boolean) {
  if (projected) {
    await expect(view.host).toBeVisible();
    await expect(view.inner).toHaveAttribute("inert", "");
    await expect(view.inner).toHaveAttribute("aria-hidden", "true");
  } else {
    await expect(view.host).toBeHidden();
    await expect(view.inner).not.toHaveAttribute("inert", "");
    await expect(view.inner).not.toHaveAttribute("aria-hidden", "true");
  }
  await expect(view.grid).not.toHaveAttribute("aria-hidden", "true");
}

async function checkpoint(view: View, info: TestInfo, name: string, projected = true) {
  const surface = projected ? view.host : view.inner;
  await info.attach(`${name}-accessibility`, { body: await surface.ariaSnapshot(), contentType: "text/plain" });
  await info.attach(`${name}-browser`, { body: await surface.screenshot(), contentType: "image/png" });
}

async function prepare(page: Page) {
  const view = await start(page);
  await page.getByTitle("Reading and play settings").click();
  const access = page.locator(".access-panel");
  await access.getByRole("button", { name: "日本語" }).click();
  await render(view, "opening");
  await expect(view.host.locator("cite")).toContainText("William Marsden");
  await render(view, "before");
  await expect(view.form).toBeEnabled();
  return { view, access };
}

// Exercise the exact delivery primitive with the real Release 79 interpreter and inert Buffer.
async function probeRealPlayer(browser: Browser, baseURL: string | undefined, info: TestInfo) {
  const context = await browser.newContext({ baseURL });
  try {
    const page = await context.newPage();
    await page.goto("/");
    await page.getByRole("dialog").getByRole("button", { name: /^Begin/ }).click();
    await page.getByTitle("Reading and play settings").click();
    await page.getByRole("button", { name: "日本語" }).click();
    const frame = page.frameLocator(playerSelector);
    const inner = frame.locator(innerSelector);
    await expect(frame.locator(hostSelector).locator("cite")).toHaveText("-- William Marsden");
    await expect(inner).toHaveAttribute("inert", "");
    await expect(inner).toHaveAttribute("aria-hidden", "true");
    const result = await frame.locator("body").evaluate(() => {
      const player = window as unknown as PlayerWindow;
      const bridge = player.AMFVFirstReviewBridge;
      const before = bridge.read().presentation;
      const id = before.lines[before.terminalLine].id!;
      const input = document.querySelector<HTMLTextAreaElement>("#windowport textarea.Input:not([disabled])")!;
      const article = input.closest(".BufferWindowInner")!;
      const events: Array<{ kind: string; value: string; trusted: boolean }> = [];
      const commands: string[] = [];
      for (const type of ["keydown", "keypress", "input", "keyup"]) {
        window.addEventListener(type, (event) => {
          if (event.target === input) events.push({ kind: type, value: input.value, trusted: event.isTrusted });
        }, true);
      }
      const recordCommand = (event: MessageEvent) => {
        if (event.data?.channel === "amfv:bridge" && event.data.type === "command") commands.push(event.data.command);
      };
      window.addEventListener("message", recordCommand);
      window.parent.addEventListener("message", recordCommand);
      const owner = { inert: article.hasAttribute("inert"), ariaHidden: article.getAttribute("aria-hidden") };
      let reservations = 0;
      const sent = bridge.sendSpace(document, id, ({ presentation }, reserve) => {
        if (presentation.activeInput?.kind !== "char" || presentation.lines[presentation.terminalLine].id !== id) return false;
        if (reserve) reservations++;
        return true;
      });
      Object.assign(player, { openingProbe: { events, commands } });
      return { sent, id, kind: before.activeInput?.kind, owner, reservations };
    });
    expect(result).toMatchObject({ sent: true, kind: "char", owner: { inert: true, ariaHidden: "true" }, reservations: 1 });
    await expect(inner).toContainText("You have entered Communications Mode.");
    await expect(page.locator("#command-input")).toBeEnabled();
    const after = await frame.locator("body").evaluate((_body, id) => {
      const player = window as unknown as PlayerWindow & { openingProbe: { events: unknown[]; commands: string[] } };
      const bridge = player.AMFVFirstReviewBridge;
      const presentation = bridge.read().presentation;
      const repeated = bridge.sendSpace(document, id, () => true);
      return { repeated, kind: presentation.activeInput?.kind, id: presentation.lines[presentation.terminalLine]?.id, ...player.openingProbe };
    }, result.id);
    expect(after).toMatchObject({ repeated: false, kind: "line" });
    expect(after.events).toEqual([{ kind: "input", value: " ", trusted: false }]);
    expect(after.commands).toEqual([]);
    expect(after.id).toBeTruthy();
    expect(after.id).not.toBe(result.id);
    await info.attach("release-79-opening-primitive", { body: JSON.stringify({ before: result, after }), contentType: "application/json" });
  } finally {
    await context.close();
  }
}

test("first-review character history boundaries", async ({ page, browser, baseURL }, info) => {
  const { view, access } = await prepare(page);
  const wait = view.host.locator(".story-presentation-command", { hasText: "WAIT FOR 5 MINUTES" });
  await expect(wait).toHaveCount(1);
  await render(view, "success");
  await expect(view.host.locator("[lang=en]", { hasText: /An excellent job/ })).toHaveCount(1);
  await expect(wait).toHaveCount(2);
  await ownership(view, true);
  await expect(view.form).toHaveCount(0);
  await checkpoint(view, info, "review-success-ja");
  await access.getByRole("button", { name: "English" }).click();
  await expect(view.host).toHaveAttribute("lang", "en");
  await ownership(view, true);
  await access.getByRole("button", { name: "L", exact: true }).click();
  await access.getByRole("button", { name: "日本語" }).click();
  await render(view, "success", 1, { prefix: true });
  await deliver(view, "success");
  await expect(wait).toHaveCount(2);
  await render(view, "part-ii-quote");
  const poe = view.host.locator("blockquote", { hasText: "Edgar Allan Poe" });
  await expect(poe).toHaveAttribute("lang", "en");
  await expect(poe.locator("p")).toHaveJSProperty("textContent", replay[2].response.slice(3, 7).map(({ text }) => text).join("\n"));
  await expect(view.grid).toContainText("* PART II *");
  await expect(view.inner).not.toContainText("An excellent job");
  await expect(wait).toHaveCount(2);
  await ownership(view, true);
  await checkpoint(view, info, "part-ii-quote-ja");
  await render(view, "part-ii-line");
  await expect(view.form).toBeEnabled();
  await expect(view.host.locator(".story-presentation-list").last().locator("li")).toHaveCount(6);
  await expect(view.host.locator("cite", { hasText: "William Marsden" })).toHaveCount(1);
  await expect(wait).toHaveCount(2);
  await expect(view.inner).not.toContainText("Edgar Allan Poe");
  await expect(view.host.locator(".story-presentation-active-prompt")).toHaveText(">");
  await ownership(view, true);
  await checkpoint(view, info, "part-ii-line-ja");
  await access.getByRole("button", { name: "English" }).click();
  await expect(view.host).toHaveAttribute("lang", "en");
  await ownership(view, true);
  await expect(wait).toHaveCount(2);
  await expect(poe).toHaveCount(1);
  await access.getByRole("button", { name: "日本語" }).click();
  await expect(poe).toHaveCount(1);
  // The previous opening cannot reacquire the live line. A RESTART with its
  // YES acknowledgement establishes a fresh opening within the same Document.
  await deliver(view, "opening");
  await expect(view.form).toBeEnabled();
  await expect(poe).toHaveCount(1);
  await view.player.evaluate(() => {
    for (const command of ["RESTART", "y"]) {
      window.parent.postMessage({ channel: "amfv:bridge", type: "command", command }, location.origin);
    }
  });
  await render(view, "opening", 2);
  await expect(view.host.locator("cite")).toHaveText("-- William Marsden");
  await expect(wait).toHaveCount(0);
  await render(view, "before", 2);
  await expect(wait).toHaveCount(1);
  await reloadPlayer(page, view);
  await render(view, "opening", 3);
  await expect(view.host.locator("cite")).toHaveText("-- William Marsden");
  await expect(wait).toHaveCount(0);
  await ownership(view, true);
  await probeRealPlayer(browser, baseURL, info);
});

async function reloadPlayer(page: Page, view: View, holdReports = false) {
  await page.evaluate((hold) => { (window as Window & { holdReviewReports?: boolean }).holdReviewReports = hold; }, holdReports);
  await Promise.all([
    page.waitForEvent("framenavigated", { predicate: (frame) => frame.url().endsWith(playerPath) }),
    page.locator(playerSelector).evaluate((frame: HTMLIFrameElement) => { frame.contentWindow!.location.reload(); }),
  ]);
  await expect(view.host).toBeAttached();
  await installPlayerInput(view.player);
}

const readTrace = (view: View) => view.player.evaluate(() => (window as unknown as PlayerWindow).trace);
const nativeSpace = { kind: "input", value: " ", trusted: true };
const adapterSpace = { kind: "input", value: " ", trusted: false };

async function setPlayerPresentation(page: Page, view: View, projected: boolean) {
  await page.locator(playerSelector).evaluate((frame: HTMLIFrameElement, mode) => {
    frame.contentWindow!.postMessage({ channel: "amfv:bridge", type: "presentation-mode", mode }, location.origin);
  }, projected ? "localized" : "canonical");
  await ownership(view, projected);
}

async function restartReview(page: Page, view: View, session: number) {
  await reloadPlayer(page, view);
  await render(view, "opening", session);
  await expect(view.host.locator("cite")).toHaveText("-- William Marsden");
  await render(view, "before", session);
  await expect(view.form).toBeEnabled();
  const first = await render(view, "success", session);
  await expect(view.next).toBeEnabled();
  await ownership(view, true);
  return first;
}

async function assertQuoteActive(view: View) {
  await expect(view.host.locator("cite", { hasText: "Edgar Allan Poe" })).toBeVisible();
  await expect(view.next).toBeEnabled();
  await expect(view.form).toHaveCount(0);
  const ids = await view.player.evaluate(() => {
    const player = window as unknown as PlayerWindow;
    const { presentation } = player.AMFVFirstReviewBridge.read();
    return { current: presentation.lines[presentation.terminalLine]?.id, quote: player.rendered["part-ii-quote"].scope?.input.id };
  });
  expect(ids.current).toBe(ids.quote);
}

async function buttonCenter(view: View) {
  const { x, y, width, height } = (await view.next.boundingBox())!;
  return { x: x + width / 2, y: y + height / 2 };
}

test("first-review character input and recovery", async ({ page }, info) => {
  const { view } = await prepare(page);
  const first = await render(view, "success");
  await expect(view.next).toBeEnabled();
  await ownership(view, true);
  // Let a trusted browser key advance the reused native textarea while the parent still holds the old target.
  await view.player.evaluate(() => { (window as unknown as PlayerWindow).holdReports = true; });
  await render(view, "part-ii-quote", 1, { afterKey: true });
  await setPlayerPresentation(page, view, false);
  const nativeInput = view.inner.locator("textarea");
  await nativeInput.focus();
  await expect(nativeInput).toBeFocused();
  await nativeInput.press("Space");
  await expect(view.grid).toContainText("* PART II *");
  const second = await view.player.evaluate(() => (window as unknown as PlayerWindow).rendered["part-ii-quote"].scope!.input.id);
  expect(second).not.toBe(first);
  await view.next.click();
  await expect(view.next).toBeDisabled();
  await ownership(view, false);
  expect(await readTrace(view)).toEqual([nativeSpace]);
  await checkpoint(view, info, "stale-target-canonical", false);

  await deliver(view, "part-ii-quote");
  await ownership(view, true);
  await deliver(view, "part-ii-quote", "pending");
  await expect(view.next).toBeDisabled();
  await deliver(view, "part-ii-quote");
  await expect(view.next).toBeEnabled();
  await render(view, "part-ii-line", 1, { afterKey: true });
  await view.next.dblclick();
  await expect(view.next).toBeDisabled();
  await deliver(view, "part-ii-quote"); // Old stable report while the adapter is waiting for the next accepted input.
  await expect(view.next).toBeDisabled();
  await deliver(view, "part-ii-line");
  await expect(view.form).toBeEnabled();
  await ownership(view, true);
  const nativeRace = await readTrace(view);
  expect(nativeRace).toEqual([nativeSpace, adapterSpace]);

  await reloadPlayer(page, view);
  await render(view, "opening", 2);
  await expect(view.host.locator("cite")).toHaveText("-- William Marsden");
  await render(view, "before", 2);
  await expect(view.form).toBeEnabled();
  const accepted = await render(view, "success", 2);
  await expect(view.next).toBeEnabled();
  await render(view, "part-ii-quote", 2, { afterKey: true });
  await view.next.focus();
  await page.keyboard.down("Enter");
  await expect(view.host.locator("cite", { hasText: "Edgar Allan Poe" })).toBeVisible();
  await view.next.focus();
  await page.keyboard.down("Enter"); // Playwright sets repeat while the original key remains down.
  await page.keyboard.up("Enter");
  await view.next.dispatchEvent("click", { detail: 2 });
  await deliver(view, "success", "pending");
  await deliver(view, "success");
  await expect(view.next).toBeEnabled();
  await view.player.evaluate(() => { document.querySelector("#amfv-localized-presentation-host")!.remove(); });
  await expect(view.host.locator("cite", { hasText: "Edgar Allan Poe" })).toBeVisible();
  await expect(view.host).toHaveCount(1);
  await ownership(view, true);
  const repeatAndReconnect = await readTrace(view);
  expect(repeatAndReconnect).toEqual([adapterSpace]);
  await view.player.evaluate(() => { (window as unknown as PlayerWindow).holdReports = true; });
  await deliver(view, "part-ii-quote", "missing");
  await ownership(view, false);
  await expect(view.next).toBeDisabled();
  await deliver(view, "part-ii-quote");
  await expect(view.next).toBeDisabled();
  await expect(view.inner.locator("textarea")).toBeEnabled();
  await checkpoint(view, info, "missing-report-canonical", false);

  const gestureRaces: Record<string, Awaited<ReturnType<typeof readTrace>>> = {};
  for (const [gesture, session] of [["pointer", 3], ["space", 4], ["space-native", 5], ["double-click", 6]] as const) {
    await restartReview(page, view, session);
    await render(view, "part-ii-quote", session, { afterKey: true });
    const { x, y } = await buttonCenter(view);
    if (gesture === "pointer") {
      await setPlayerPresentation(page, view, false);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await view.inner.locator("textarea").press("Space");
      await setPlayerPresentation(page, view, true);
      await assertQuoteActive(view);
      await render(view, "part-ii-line", session, { afterKey: true });
      await page.mouse.up();
    } else if (gesture === "space" || gesture === "space-native") {
      if (gesture === "space-native") await setPlayerPresentation(page, view, false);
      await view.next.focus();
      await page.keyboard.down("Space");
      if (gesture === "space-native") {
        await view.inner.locator("textarea").press("x");
        await setPlayerPresentation(page, view, true);
      } else {
        // Keep focus on the button while the controlled native handler advances.
        await view.inner.locator("textarea").evaluate((input: HTMLTextAreaElement) => {
          input.value = "x";
          input.dispatchEvent(new InputEvent("input", { bubbles: true }));
        });
      }
      await assertQuoteActive(view);
      await render(view, "part-ii-line", session, { afterKey: true });
      await view.next.focus();
      await page.keyboard.up("Space");
    } else {
      await view.next.evaluate((button) => {
        const record = window as Window & { reviewDoubleClick?: Array<{ count: number; quoteVisible: boolean }> };
        record.reviewDoubleClick = [];
        document.addEventListener("click", (event) => {
          if (event.target !== button && !button.contains(event.target as Node)) return;
          const host = document.querySelector<HTMLIFrameElement>('iframe[src="/player.html"]')!.contentDocument!
            .querySelector("#amfv-localized-presentation-host");
          record.reviewDoubleClick!.push({ count: event.detail, quoteVisible: Boolean(host?.textContent?.includes("Edgar Allan Poe")) });
        }, true);
      });
      await page.mouse.dblclick(x, y, { delay: 150 });
      const clicks = await page.evaluate(() => (window as Window & { reviewDoubleClick?: unknown }).reviewDoubleClick);
      expect(clicks).toEqual([{ count: 1, quoteVisible: false }, { count: 2, quoteVisible: true }]);
      await render(view, "part-ii-line", session, { afterKey: true });
    }
    await assertQuoteActive(view);
    const firstInput = gesture === "pointer" ? nativeSpace : gesture === "double-click" ? adapterSpace
      : { kind: "input", value: "x", trusted: gesture === "space-native" };
    expect(await readTrace(view)).toEqual([firstInput]);
    if (gesture === "space" || gesture === "space-native") {
      await view.next.focus();
      await page.keyboard.press("Space");
    } else if (gesture === "double-click") {
      // A fresh click with no pointer gesture is what a native accessibility action exposes.
      await view.next.evaluate((button: HTMLButtonElement) => button.click());
    } else await view.next.click();
    await expect(view.form).toBeEnabled();
    gestureRaces[gesture] = await readTrace(view);
    expect(gestureRaces[gesture]).toEqual([firstInput, adapterSpace]);
  }

  await restartReview(page, view, 7);
  await setPlayerPresentation(page, view, false);
  await view.inner.locator("textarea").evaluate((input) => {
    input.addEventListener("focus", () => {
      const player = window as unknown as PlayerWindow;
      const button = window.parent.document.querySelector<HTMLButtonElement>("#first-review-continue")!;
      button.click();
      Object.assign(player, { inputsDuringFocus: player.trace.length });
    }, { once: true });
  });
  await render(view, "part-ii-quote", 7, { afterFocus: true });
  await view.next.click();
  await assertQuoteActive(view);
  const focusRace = await view.player.evaluate(() => {
    const player = window as unknown as PlayerWindow & { inputsDuringFocus: number };
    return { inputsDuringFocus: player.inputsDuringFocus, events: player.trace };
  });
  expect(focusRace).toEqual({ inputsDuringFocus: 0, events: [] });

  await restartReview(page, view, 8);
  await setPlayerPresentation(page, view, false);
  await view.inner.locator("textarea").evaluate((input) => {
    input.addEventListener("focus", () => {
      // Invalidate the parent synchronously while the live DOM and terminal ID are still identical.
      Object.assign(window, { focusRevoked: true });
      const parent = window.parent as Window & typeof globalThis;
      parent.dispatchEvent(new parent.MessageEvent("message", {
        origin: location.origin, source: window, data: { channel: "amfv:bridge", type: "busy" },
      }));
    }, { once: true });
  });
  await view.next.click();
  await ownership(view, false);
  await expect(view.next).toBeDisabled();
  expect(await view.player.evaluate(() => (window as Window & { focusRevoked?: boolean }).focusRevoked)).toBe(true);
  const revocationDuringFocus = await readTrace(view);
  expect(revocationDuringFocus).toEqual([]);

  await restartReview(page, view, 9);
  await view.player.evaluate(() => { (window as unknown as PlayerWindow).holdReports = true; });
  await deliver(view, "success", "conflicting");
  await ownership(view, false);
  await expect(view.next).toBeDisabled();
  await deliver(view, "success");
  await expect(view.next).toBeDisabled();
  await render(view, "part-ii-quote", 9, { afterKey: true });
  await view.inner.locator("textarea").press("Space");
  await deliver(view, "part-ii-quote");
  await assertQuoteActive(view);
  await view.player.evaluate(() => {
    window.parent.addEventListener("message", function observeBusy(event) {
      if (event.source !== window || event.data?.channel !== "amfv:bridge" || event.data.type !== "busy") return;
      Object.assign(window, { actualBusy: true });
      window.parent.removeEventListener("message", observeBusy);
    });
    document.querySelector<HTMLTextAreaElement>("#windowport textarea.Input")!.disabled = true;
  });
  await page.locator(playerSelector).evaluate((iframe: HTMLIFrameElement) => {
    iframe.contentWindow!.postMessage({ channel: "amfv:bridge", type: "command", command: "LOOK" }, location.origin);
  });
  await ownership(view, false);
  await expect(view.next).toBeDisabled();
  expect(await view.player.evaluate(() => (window as Window & { actualBusy?: boolean }).actualBusy)).toBe(true);
  await view.inner.locator("textarea").evaluate((input: HTMLTextAreaElement) => { input.disabled = false; });
  await deliver(view, "part-ii-quote");
  await expect(view.next).toBeDisabled();
  await checkpoint(view, info, "busy-canonical", false);
  await render(view, "part-ii-line", 9, { afterKey: true });
  await view.inner.locator("textarea").press("Space");
  await deliver(view, "part-ii-line");
  await expect(view.form).toBeEnabled();
  await ownership(view, true);
  await expect(view.host.locator(".story-presentation-prose", { hasText: /An excellent job/ })).toHaveCount(1);
  await expect(view.host.locator("cite", { hasText: "Edgar Allan Poe" })).toHaveCount(1);
  const busyRecovery = await readTrace(view);
  expect(busyRecovery).toEqual([nativeSpace, { kind: "command-message", value: "LOOK", trusted: true }, nativeSpace]);

  expect(await restartReview(page, view, 10)).toBe(accepted);
  await reloadPlayer(page, view, true);
  await render(view, "opening", 11);
  await render(view, "before", 11);
  expect(await render(view, "success", 11)).toBe(accepted);
  await view.next.click();
  await ownership(view, false);
  await expect(view.next).toBeDisabled();
  const replacedDocument = await readTrace(view);
  expect(replacedDocument).toEqual([]);
  await info.attach("controlled-input-deliveries", { body: JSON.stringify({ nativeRace, repeatAndReconnect, gestureRaces, focusRace, revocationDuringFocus, busyRecovery, replacedDocument }), contentType: "application/json" });
});
