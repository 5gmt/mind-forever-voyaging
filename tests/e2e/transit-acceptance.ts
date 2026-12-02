import { attachPrefixInventory, beginTransitPrefixAudit, switchPrefixPhase, verifyPrefixStages } from "./transit-prefix-audit-scope";
import { expect, type FrameLocator, type Locator, type Page, type TestInfo } from "@playwright/test";
import { readFile } from "node:fs/promises";
import type { BridgePresentation } from "../../app/story-presentation";
import { attachEvidence } from "./evidence-attachments";
import { acceptHomeMilestone } from "./home-acceptance";
import { clickRouteStep } from "./navigation-acceptance";
import { readingTrace } from "./reading-observations";

type Controls = "classic" | "guided" | "actions";
type Locale = "ja" | "en";
type RawTurn = { command: string; previousInputId: string; inputId: string; status: string; presentation: BridgePresentation };
type Scenario = "identity-history" | "controls-timing" | "recording";
type Fixture = {
  sessions: { observations: { presentation: BridgePresentation }[] }[];
  probes: { submittedCommands: string[]; observations: { presentation: BridgePresentation }[]; startup: { before: { presentation: BridgePresentation } } }[];
};
const readFixture = async (): Promise<Fixture> => JSON.parse(await readFile(new URL("../fixtures/parchment-transit-runtime-observed.json", import.meta.url), "utf8"));
const frameSelector = 'iframe[src="/player.html"]';
const wait = "WAIT FOR 1 MINUTE";
const names = {
  parkStreet: ["Elm & Park", "Elm & Park", "エルム通りとパーク通り"],
  entrance: ["Elm & University", "Elm & University", "エルム通りとユニバーシティ大通り"],
  university: ["Tube Station", "University Tube Station", "大学前チューブ駅"],
  brown: ["Tubecar", "Brownline tubecar", "ブラウン線の車内"],
  junction: ["Tube Station", "Junction Tube Station", "ジャンクション駅"],
  skybus: ["Skybus Terminal", "Skybus Terminal", "スカイバス・ターミナル"],
  main: ["Main & Kennedy", "Main & Kennedy", "メイン通りとケネディ通り"],
  park: ["Kennedy Park", "Kennedy Park", "ケネディ公園"],
} as const;
type Place = keyof typeof names;
const rooms: Record<Place, string> = {
  parkStreet: "ELM-AND-PARK", entrance: "ELM-AND-UNIVERSITY", university: "TUBE-AT-UNIVERSITY",
  brown: "BROWN-TUBECAR", junction: "TUBE-JUNCTION", skybus: "SKYBUS-TERMINAL",
  main: "MAIN-AND-KENNEDY", park: "KENNEDY-PARK",
};
const labels = {
  DOWN: ["Go down to the University Tube Station", "階段を下りて大学前チューブ駅に入る"],
  [wait]: ["Wait one minute", "1分待つ"],
  IN: ["Board the Brownline train", "ブラウン線に乗る"],
  OUT: ["Get off at Junction", "ジャンクション駅で降りる"],
  UP: ["Go up to Skybus Terminal", "階段を上ってスカイバス・ターミナルへ"],
} as const;
type TransitCommand = keyof typeof labels;
const mapLabel = ["University Tube entrance", "大学前チューブ駅入口"] as const;
const taskLabel = ["Ride public transportation", "何らかの公共交通機関に乗ること"] as const;
const doneLabel = [
  "All nine recording tasks are marked in this reader. The checkmarks are estimates from the story’s responses. You are still in Simulation Mode.",
  "このリーダーの録画要項では9件すべてにチェックが付きました。チェックは原作の応答をもとにした推定です。現在も Simulation Mode にいます。",
] as const;
const full = /record buffer (?:is )?full|auto-deactivation|deactivating record feature|not currently active/i;
const halfFull = "WARNING: Record buffer is now half-full.";
const langIndex = (lang: Locale) => lang === "ja" ? 1 : 0;
const directions: Record<string, string> = { SOUTHWEST: "SW", WEST: "W", SOUTHEAST: "SE" };
const normalize = (command: string) => directions[command.trim().toUpperCase()] ?? command.trim().toUpperCase();
const inputId = (p: BridgePresentation) => p.activeInput?.kind === "line" && p.activeInput.line !== null ? p.lines[p.activeInput.line]?.id : undefined;
const response = (turn: RawTurn) => turn.presentation.lines.slice(1, -1).map(line => line.text);
const currentPlace = (page: Page) => page.locator(".location-block strong");
const live = (page: Page) => page.locator('.screen-reader-status[aria-live="polite"][aria-hidden="false"]');
const settingsButton = (page: Page) => page.getByTitle(/Reading and play settings|読書とプレイの設定/);
const compassButton = (page: Page, short: string) => page.locator(".compass-exit").filter({ has: page.getByText(short, { exact: true }) });
const mapButton = (page: Page) => page.locator(".compact-map-button, .open-fieldwork");
const drawer = (page: Page) => page.locator(".fieldwork-drawer");
const companion = (page: Page) => page.locator(".companion-panel");
const companionToggle = (page: Page) => page.getByTitle(/Toggle companion|ガイドの表示を切り替える/);
const controlsRegion = (page: Page, other = false) => page.locator(other ? ".companion-panel" : ".command-deck").locator(".transit-controls");
const sendButton = (page: Page) => page.getByRole("button", { name: /^(送信|SEND)/ });

async function approvedCopy() {
  const packet = await readFile(new URL("../../docs/transit-copy-packet.md", import.meta.url), "utf8");
  const rows = packet.split("\n").map(line => line.split("|").map(cell => cell.trim()));
  const unquote = (value: string) => value.slice(1, -1);
  const leaves: { english: string; japanese: string; room: string; commands: string[] }[] = [];
  const instructions: [string, string][] = [];
  for (const [, id, fixture, en, ja, room, command] of rows) {
    if (/^`(?:S1|S2|P1|P2):/.test(fixture ?? "") && ja?.startsWith("`") && unquote(ja) !== "英語表示") {
      leaves.push({ english: unquote(en), japanese: unquote(ja), room: unquote(room), commands: unquote(command).split(" / ").map(normalize) });
    }
    if (id?.startsWith("`") && /^(?:`From Elm & University|`After boarding|`Start recording while|`When the train arrives|`Go up to Skybus Terminal\.)/.test(id)) {
      instructions.push([unquote(id), unquote(fixture)]);
    }
  }
  expect(instructions).toHaveLength(5);
  const translate = (english: string, place: Place, command: string) => leaves.find(leaf =>
    leaf.english === english && leaf.room === rooms[place] && leaf.commands.includes(normalize(command)))?.japanese;
  return { translate, instructions };
}

async function setOptions(page: Page, lang: Locale, mode?: Controls) {
  await settingsButton(page).click();
  const panel = page.locator(".access-panel");
  await panel.getByRole("button", { name: lang === "ja" ? "日本語" : "English", exact: true }).click();
  if (mode) await panel.locator(".interaction-segments button").nth(["classic", "guided", "actions"].indexOf(mode)).click();
  await settingsButton(page).click();
}

async function openCompanion(page: Page, explore: boolean) {
  await companionToggle(page).click();
  await expect(companion(page)).toHaveAttribute("aria-hidden", "false");
  if (explore) await companion(page).getByRole("tab", { name: /^(探索|Explore)$/ }).click();
}

async function closeCompanion(page: Page) {
  // The close control remains the focus target while the panel is open.
  const close = companion(page).locator(".close-context");
  await close.focus();
  await expect(close).toBeFocused();
  await close.click();
  await expect(companion(page)).toHaveAttribute("aria-hidden", "true");
  await expect(companion(page)).toHaveCSS("opacity", "0");
  await companion(page).evaluate(async el => { await Promise.all(el.getAnimations().map(a => a.finished.catch(() => {}))); });
}

async function closeDrawer(page: Page) {
  await drawer(page).locator(".fieldwork-close").click();
  await expect(drawer(page)).toBeHidden();
  await expect(mapButton(page)).toBeFocused();
}

async function openBrief(page: Page, lang: Locale) {
  const view = drawer(page);
  const tab = view.getByRole("tab", { name: lang === "ja" ? /^要項/ : /^Brief/ });
  if (page.viewportSize()!.width < 500) {
    const mapTab = view.getByRole("tab", { name: lang === "ja" ? /^地図と経路/ : /^Map & route/ });
    await expect(mapTab).toHaveAttribute("aria-selected", "true");
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected", "true");
    await expect(view).toHaveAttribute("data-fieldwork-view", "brief");
  }
  const brief = view.locator(".fieldwork-checklist");
  await expect(brief).toBeVisible();
  return brief;
}

function snapshotFrame(frame: FrameLocator) {
  return frame.locator("body").evaluate(() => {
    const bridge = (window as typeof window & { AMFVPresentationBridge: { extract: (doc: Document, style: typeof getComputedStyle) => BridgePresentation } }).AMFVPresentationBridge;
    return { presentation: bridge.extract(document, getComputedStyle),
      status: [...document.querySelectorAll("#windowport .GridWindow .GridLine")].map(line => line.textContent ?? "").join("\n") };
  });
}

function newTurn(command: string, previousInputId: string, p: BridgePresentation, status: string, decoder = false): RawTurn {
  const start = p.lines.findIndex(line => line.id === previousInputId);
  const next = inputId(p);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(next).toBeTruthy();
  expect(next).not.toBe(previousInputId);
  expect(p.activeInput!.line).toBe(p.terminalLine);
  if (command !== "ENTER SIMULATION MODE") expect(p.lines.at(-1)?.text.trim()).toBe(">");
  if (decoder) expect(p.lines[start].runs.some(run => run.classes.includes("Style_input") && run.text === command)).toBe(true);
  else expect(p.lines[start].text.toUpperCase()).toBe(`>${command.toUpperCase()}`);
  return { command, previousInputId, inputId: next!, status, presentation: { ...p, lines: p.lines.slice(start),
    terminalLine: p.terminalLine - start, activeInput: { ...p.activeInput!, line: p.activeInput!.line! - start } } };
}

function assertRawPlace(turn: RawTurn, place: Place, recording: boolean, narrow = false) {
  expect(turn.status.match(/Location:\s*([^\r\n]*?)(?:Date:|\n|$)/i)?.[1].trim()).toBe(names[place][0]);
  expect(turn.status.match(/Mode:\s*(Simulation Mode(?: \(recording\))?)/i)?.[1]).toBe(recording ? "Simulation Mode (recording)" : "Simulation Mode");
  if (narrow) expect(turn.status).not.toMatch(/Time:|Date:/i);
  else expect(turn.status).toMatch(/Date:\s*\d+\/\d+\/2041\b/i);
  expect(response(turn).join("\n")).not.toMatch(full);
}

function readClock(status: string) {
  const match = status.match(/Time:\s*(\d+):(\d+)(am|pm)/i);
  return match ? (Number(match[1]) % 12 + (match[3].toLowerCase() === "pm" ? 12 : 0)) * 60 + Number(match[2]) : null;
}

const lineMetrics = (anchor: Locator) => anchor.evaluate(element => {
  const range = document.createRange();
  range.selectNodeContents(element);
  const last = [...range.getClientRects()].at(-1);
  const clip = { top: 0, bottom: innerHeight, left: 0, right: innerWidth };
  for (let node: Element | null = element; node; node = node.parentElement) {
    const css = getComputedStyle(node), rect = node.getBoundingClientRect();
    if (/hidden|clip|auto|scroll/.test(css.overflowY)) {
      clip.top = Math.max(clip.top, rect.top + node.clientTop);
      clip.bottom = Math.min(clip.bottom, rect.top + node.clientTop + node.clientHeight);
    }
    if (/hidden|clip|auto|scroll/.test(css.overflowX)) {
      clip.left = Math.max(clip.left, rect.left + node.clientLeft);
      clip.right = Math.min(clip.right, rect.left + node.clientLeft + node.clientWidth);
    }
  }
  const { fontSize, lineHeight, fontFamily } = getComputedStyle(element);
  return { text: element.textContent, visible: Boolean(last && last.top >= clip.top && last.bottom <= clip.bottom && last.left >= clip.left && last.right <= clip.right),
    last: last?.toJSON(), clip, fontSize, lineHeight, fontFamily };
});

const focusState = (page: Page) => page.evaluate(() => {
  const el = document.activeElement;
  return { element: el?.tagName, id: el?.id, label: el?.getAttribute("aria-label"), insideCompanion: Boolean(el?.closest(".companion-panel")),
    insideDrawer: Boolean(el?.closest(".fieldwork-drawer")) };
});

async function attachCheckpoint(testInfo: TestInfo, name: string, page: Page, frame: FrameLocator, measure: () => Promise<unknown>) {
  const before = await measure();
  const aria = ["# Reader", await page.locator("body").ariaSnapshot(), "# Canonical player", await frame.locator("body").ariaSnapshot()].join("\n\n");
  const png = await page.screenshot();
  const after = await measure();
  expect(after).toEqual(before);
  await attachEvidence(testInfo, name, JSON.stringify(before));
  await attachEvidence(testInfo, name + "-accessibility", aria, "text/plain");
  await attachEvidence(testInfo, name, png, "image/png");
}

async function checkPlace(page: Page, place: Place, lang: Locale, year = 2041) {
  const label = names[place][lang === "ja" ? 2 : 1];
  await expect(currentPlace(page)).toHaveText(label);
  await expect(currentPlace(page)).toHaveAttribute("lang", lang);
  await expect(page.locator(".location-block > span").last()).toHaveText(`${year} · ${label}`);
  await expect(live(page)).toHaveText(`Simulation Mode. ${label} ${year}`);
  await expect(live(page).locator(":scope > span")).toHaveAttribute("lang", "en");
  await expect(live(page).getByText(label, { exact: true })).toHaveAttribute("lang", lang);
  const identity = page.locator(".identity-rail");
  await expect(identity.locator(".identity-readout strong")).toHaveText("PRISM");
  await expect(identity.locator(".mode-readout")).toHaveText("Simulation");
  await expect(identity.locator(".mode-readout")).toHaveAttribute("lang", "en");
  await expect(identity.locator(".era-timeline .current")).toContainText(`${year}`);
  await expect(identity.locator(".rail-footer")).toContainText(/Release 79/i);
  return { current: await currentPlace(page).evaluate(el => el.outerHTML),
    live: await live(page).evaluate(el => el.outerHTML), identity: await identity.ariaSnapshot() };
}

async function checkGuidance(region: Locator, sentences: [string, string][], lang: Locale) {
  const details = region.locator(".transit-guidance");
  await expect(details).toBeVisible();
  if (await details.getAttribute("open") === null) await details.locator("summary").click();
  for (const sentence of sentences) await expect(details.getByText(sentence[langIndex(lang)], { exact: true })).toBeVisible();
  expect(await details.evaluate(el => el.closest("[lang]")?.getAttribute("lang"))).toBe(lang);
  await details.locator("summary").click();
}

export async function acceptTransitMilestone(page: Page, controls: Controls, testInfo: TestInfo, recordTransit = true) {
  const scope = beginTransitPrefixAudit(page, controls, testInfo, recordTransit);
  try {
    const context = await acceptHomeMilestone(page, controls, testInfo, true, scope);
    verifyPrefixStages(scope);
    await acceptTransitTail(page, controls, testInfo, recordTransit, context);
    switchPrefixPhase(scope, "transit");
  } catch (error) {
    // The inventory is diagnostic. A write failure must not replace the test failure.
    await attachPrefixInventory(scope, false).catch(inventoryError => console.error("Transit prefix inventory", inventoryError));
    throw error;
  }
  await attachPrefixInventory(scope, true);
}

async function acceptTransitTail(page: Page, controls: Controls, testInfo: TestInfo, recordTransit: boolean,
  context: Awaited<ReturnType<typeof acceptHomeMilestone>>) {
  const { frame, presentation, canonical, input, blocks, send, locale, snapshot, rawTrace } = context;
  const startedAt = new Date().toISOString(), narrow = page.viewportSize()!.width < 500;
  const copy = await approvedCopy();
  const fixture = (await readFixture()).sessions[0].observations;
  const fixtureLines = (index: number, start: number, end: number) => fixture[index].presentation.lines.slice(start, end).map(line => line.text);
  const [universityArrival] = fixtureLines(124, 3, 4);
  const [departure] = fixtureLines(126, 3, 4);
  const [arrival, arrivalSign, transfer, doorsOpen] = fixtureLines(130, 3, 7);
  const assisted = controls !== "classic";
  const prefix = await rawTrace();
  expect(prefix.requests).toHaveLength(112);
  const prefixInputId = inputId((await snapshot()).presentation)!;
  expect(prefix.inputs.at(-1)?.inputId).toBe(prefixInputId);
  const activeId = async () => inputId((await snapshot()).presentation)!;
  const turns: RawTurn[] = [];
  const checkpoints: string[] = [];
  let stationWaits = 0, onboardWaits = 0;
  let completed = false;

  async function verifyLocalized(turn: RawTurn, place: Place, startBlock: number) {
    for (const [i, line] of response(turn).entries()) {
      const block = blocks.nth(startBlock + i + 1);
      const translation = copy.translate(line, place, turn.command);
      if (!line.trim()) await expect(block).toHaveClass("story-presentation-spacer");
      else if (translation) {
        await expect(block).toHaveText(translation);
        expect(await block.evaluate(el => el.closest("[lang]")?.getAttribute("lang"))).toBe("ja");
        if (/^ +\S/.test(line)) expect(await block.textContent()).toBe(translation);
      } else {
        await expect(block).toHaveText(line);
        await expect(block).toHaveAttribute("lang", "en");
      }
    }
  }

  async function act(command: string, place: Place, recording = false, trigger?: () => Promise<void>) {
    const prior = await activeId();
    const count = (await rawTrace()).requests.length;
    const before = await snapshotFrame(frame);
    const startBlock = await send(command, trigger);
    const { presentation: p, status } = await snapshotFrame(frame);
    await expect.poll(async () => (await rawTrace()).requests.length).toBe(count + 1);
    const trace = await rawTrace();
    const actual = trace.requests.at(-1)!;
    expect(normalize(actual)).toBe(normalize(command));
    const turn = newTurn(actual, prior, p, status);
    turns.push(turn);
    assertRawPlace(turn, place, recording, narrow);
    if (command === wait) {
      expect(response(turn)[0]).toBe("Time passes...");
      if (!narrow) {
        const start = readClock(before.status), end = readClock(turn.status);
        expect(start).not.toBeNull();
        expect(end).not.toBeNull();
        expect((end! - start! + 1440) % 1440).toBe(1);
      }
    }
    await expect(input).toBeEnabled();
    await expect(currentPlace(page)).toHaveText(names[place][2]);
    await verifyLocalized(turn, place, startBlock);
    return { turn, startBlock };
  }

  const transitButton = (command: TransitCommand, other = false) => assisted ? async () => {
    const requests = (await rawTrace()).requests, id = await activeId();
    if (other) await openCompanion(page, true);
    const button = controlsRegion(page, other).getByRole("button", { name: labels[command][1], exact: true });
    await expect(button).toHaveAttribute("data-command", command);
    await button.click();
    if (controls === "guided") {
      await expect(input).toHaveValue(command);
      await expect(input).toBeFocused();
      expect((await rawTrace()).requests).toEqual(requests);
      expect(await activeId()).toBe(id);
      if (other) await closeCompanion(page);
      await input.fill(command + " ");
      await expect(input).toHaveValue(command + " ");
      await sendButton(page).click();
    } else if (other) await closeCompanion(page);
  } : undefined;

  const quick = (label: string) => assisted ? () => page.locator(".quick-actions").getByRole("button", { name: label, exact: true }).click() : undefined;
  const progress = async (count: number) => {
    if (assisted) await expect(mapButton(page).getByText(new RegExp(`^(?:${count}/9 録画|9件中${count}件を録画)$`))).toBeVisible();
    else await expect(page.locator(".compact-map-button, .open-fieldwork, .fieldwork-checklist, .transit-controls")).toHaveCount(0);
  };

  async function inspectDrawer(place: Place, lang: Locale, count: number, checkpoint?: string) {
    if (!assisted) return;
    const beforeOpen = await focusState(page);
    await mapButton(page).click();
    const view = drawer(page), label = names[place][lang === "ja" ? 2 : 1];
    await expect(view).toHaveAccessibleName(lang === "ja" ? "地図と録画要項" : "Map & recording brief");
    const location = view.locator(".fieldwork-drawer-header p span");
    await expect(location).toHaveText(label);
    await expect(location).toHaveAttribute("lang", lang);
    await expect(view.locator(".fieldwork-close")).toBeFocused();
    await expect(view.locator(".fieldwork-drawer-status button").filter({ hasText: /^(?:RECORD を開始|Start RECORD)$/ })).toHaveCount(0);
    const brief = await openBrief(page, lang), tasks = brief.locator("li"), transit = tasks.nth(4), ninth = tasks.nth(8);
    await expect(brief).toHaveAccessibleName(lang === "ja" ? "現地調査チェックリスト" : "Fieldwork checklist");
    await expect(brief.locator(".checklist-heading strong")).toHaveText(lang === "ja" ? `9件中${count}件を録画` : `${count} of 9 recorded`);
    await expect(tasks).toHaveCount(9);
    await expect(transit.locator("strong")).toHaveText(taskLabel[langIndex(lang)]);
    const destination = transit.getByText(mapLabel[langIndex(lang)], { exact: true });
    await expect(destination).toHaveAttribute("lang", lang);
    await expect(transit.getByRole("button", { name: lang === "ja" ? "何らかの公共交通機関に乗ることへの経路を表示" : "Plot route for Ride public transportation", exact: true })).toBeVisible();
    if (count < 9) await checkGuidance(transit, copy.instructions, lang);
    for (const i of [0, 1, 2, 3, 5, 6, 7, 8]) await expect(tasks.nth(i)).toHaveClass(/complete/);
    if (count === 9) {
      await expect(transit).toHaveClass(/complete/);
      const notice = view.locator(".transit-complete-notice");
      await expect(notice).toHaveText(doneLabel[langIndex(lang)]);
      if (lang === "ja") await expect(notice.getByText("Simulation Mode", { exact: true })).toHaveAttribute("lang", "en");
    } else {
      await expect(transit).not.toHaveClass(/complete/);
      await expect(view.locator(".transit-complete-notice")).toHaveCount(0);
    }
    const beforeScroll = await lineMetrics(ninth.locator("strong"));
    await ninth.scrollIntoViewIfNeeded();
    await expect(ninth).toBeInViewport({ ratio: 1 });
    await expect.poll(async () => (await lineMetrics(ninth.locator("strong"))).visible).toBe(true);
    const afterScroll = await lineMetrics(ninth.locator("strong"));
    if (checkpoint) {
      await attachCheckpoint(testInfo, checkpoint, page, frame, async () => ({
        place, lang, count, beforeOpen, beforeScroll, afterScroll, view: await view.getAttribute("data-fieldwork-view"),
        focus: await focusState(page), ninth: await lineMetrics(ninth.locator("strong")), activeInputId: await activeId(),
      }));
      checkpoints.push(checkpoint);
    }
    const inside = await focusState(page);
    expect(inside.insideDrawer).toBe(true);
    await closeDrawer(page);
    return { beforeOpen, beforeScroll, afterScroll, inside, afterClose: await focusState(page) };
  }

  async function inspectMapEntry() {
    if (!assisted) return;
    const { requests } = await rawTrace(), id = await activeId();
    for (const lang of ["ja", "en", "ja"] as const) {
      await locale(lang === "ja" ? "日本語" : "English");
      await mapButton(page).click();
      const map = drawer(page).locator(".rockvil-navigator");
      const hotspot = map.getByRole("button", { name: lang === "ja" ? "大学前チューブ駅入口、調査目的地、現在地" : "University Tube entrance, fieldwork destination, current location", exact: true });
      await expect(hotspot).toHaveAttribute("lang", lang);
      const marker = await hotspot.evaluate(el => [(el as HTMLElement).style.getPropertyValue("--map-x"), (el as HTMLElement).style.getPropertyValue("--map-y")]);
      expect(marker).toEqual(["26.8%", "64.9%"]);
      await hotspot.click();
      await expect(map.locator(".navigator-route strong")).toHaveText(mapLabel[langIndex(lang)]);
      await expect(map.locator(".navigator-route small")).toHaveText(lang === "ja" ? "大学前チューブ駅入口に着きました。" : "You have reached the University Tube entrance.");
      await expect(drawer(page).locator(".fieldwork-drawer-status button").filter({ hasText: /^(?:RECORD を開始|Start RECORD)$/ })).toHaveCount(0);
      await closeDrawer(page);
    }
    await expect(page.locator(".record-reminder")).toHaveCount(0);
    await expect(compassButton(page, "DN")).toHaveCount(0);
    expect(await activeId()).toBe(id);
    expect((await rawTrace()).requests).toEqual(requests);
  }

  async function audit(checkpoint: string, place: Place, source: { turn: RawTurn; startBlock: number }, commands: TransitCommand[], reading = false, finalCount?: number) {
    const { turn, startBlock } = source;
    const id = await activeId(), { requests } = await rawTrace();
    const grid = await snapshotFrame(frame);
    const raw = await canonical.innerText();
    const last = response(turn).findLastIndex(line => Boolean(line.trim()));
    expect(last).toBeGreaterThanOrEqual(0);
    const english = response(turn)[last];
    const localized = blocks.nth(startBlock + last + 1);
    const canonicalLine = canonical.locator(".BufferLine").filter({ hasText: english.trim() }).last();
    const sizes: Awaited<ReturnType<typeof lineMetrics>>[] = [];
    await input.fill("LOOK");
    if (reading) {
      await settingsButton(page).click();
      const settings = page.locator(".access-panel");
      for (const [size, px] of [["S", "15px"], ["L", "20px"], ["M", "17px"]]) {
        await settings.getByRole("button", { name: size, exact: true }).click();
        await expect.poll(async () => (await lineMetrics(localized)).fontSize).toBe(px);
        sizes.push(await lineMetrics(localized));
      }
      expect(parseFloat(sizes[1].lineHeight)).toBeGreaterThan(parseFloat(sizes[0].lineHeight));
      await settingsButton(page).click();
    }
    for (const [index, lang] of (["ja", "en", "ja"] as const).entries()) {
      const japanese = lang === "ja";
      if (index) await locale(japanese ? "日本語" : "English");
      const placeEvidence = await checkPlace(page, place, lang);
      await expect(input).toHaveValue("LOOK");
      const anchor = japanese ? localized : canonicalLine, surface = japanese ? presentation.locator(".story-presentation-scroll") : frame.locator("#windowport .BufferWindow");
      if (japanese) {
        await expect(canonical).toHaveAttribute("aria-hidden", "true");
        await expect(canonical).toHaveAttribute("inert", "");
        await expect(presentation.locator(".story-presentation-active-prompt")).toHaveCount(1);
        await verifyLocalized(turn, place, startBlock);
      } else {
        await expect(presentation).toBeHidden();
        await expect(canonical).not.toHaveAttribute("aria-hidden", "true");
        await expect(canonicalLine).toHaveText(english);
      }
      const scroll = () => surface.evaluate(el => ({ top: el.scrollTop, height: el.clientHeight, total: el.scrollHeight }));
      const follow = async () => {
        await surface.evaluate(el => { el.scrollTop = el.scrollHeight; });
        await expect.poll(async () => (await lineMetrics(anchor)).visible).toBe(true);
      };
      await follow();
      const beforePanels = { scroll: await scroll(), line: await lineMetrics(anchor), focus: await focusState(page) };
      if (reading) await surface.evaluate(el => { el.scrollTop = Math.max(0, el.scrollTop - el.clientHeight); });
      if (reading) await expect.poll(async () => (await scroll()).top).toBeLessThan(beforePanels.scroll.top);
      const manual = { scroll: await scroll(), line: await lineMetrics(anchor), focus: await focusState(page) };
      const expectedCommands = assisted ? commands : [];
      const verifyButtons = async (other: boolean) => {
        const region = controlsRegion(page, other);
        if (expectedCommands.length) {
          await expect(region).toHaveAccessibleName(japanese ? "チューブでの移動" : "Tube travel");
          await expect(region).toHaveAttribute("lang", lang);
        }
        await expect(region.locator(".transit-control")).toHaveCount(expectedCommands.length);
        for (const command of expectedCommands) {
          const button = region.getByRole("button", { name: labels[command][langIndex(lang)], exact: true });
          await expect(button).toBeEnabled();
          await expect(button).toHaveAttribute("data-command", command);
        }
        if (expectedCommands.length) await checkGuidance(region, copy.instructions, lang);
      };
      await verifyButtons(false);
      await openCompanion(page, assisted);
      if (assisted) {
        const heading = companion(page).locator(".map-section h2");
        await expect(heading).toHaveText(names[place][japanese ? 2 : 1]);
        await expect(heading).toHaveAttribute("lang", lang);
      }
      await verifyButtons(true);
      const companionOpen = { aria: await companion(page).ariaSnapshot(), focus: await focusState(page) };
      await closeCompanion(page);
      const companionClosed = await focusState(page);
      const name = `transit-${checkpoint}-${index + 1}-${lang}`;
      const drawerEvidence = finalCount === undefined ? undefined : await inspectDrawer(place, lang, finalCount, name + "-brief");
      const afterPanels = { scroll: await scroll(), line: await lineMetrics(anchor), focus: await focusState(page) };
      if (reading) expect(afterPanels.scroll.top).toBeLessThan(beforePanels.scroll.top);
      await follow();
      await input.click();
      await expect(input).toBeFocused();
      await expect(input).toBeInViewport({ ratio: 1 });
      await expect.poll(async () => (await lineMetrics(anchor)).visible).toBe(true);
      const storyAria = (await frame.locator("#windowport .BufferWindow").ariaSnapshot()).replace(/\\"/g, '"');
      const translated = copy.translate(english, place, turn.command) ?? english;
      expect(storyAria).toContain((japanese ? translated : english).trim());
      const lifecycle = await readingTrace(frame, name);
      await attachCheckpoint(testInfo, name, page, frame, async () => ({
        place, lang, sizes, placeEvidence, beforePanels, manual, companionOpen, companionClosed, drawerEvidence, afterPanels, lifecycle,
        activeInputId: await activeId(), rawGrid: (await snapshotFrame(frame)).status, scroll: await scroll(), lastLine: await lineMetrics(anchor),
        focus: await focusState(page),
        input: await input.evaluate(el => ({ draft: (el as HTMLInputElement).value, bounds: el.getBoundingClientRect().toJSON() })),
      }));
      checkpoints.push(name);
      expect(await activeId()).toBe(id);
      expect((await rawTrace()).requests).toEqual(requests);
      expect(await canonical.innerText()).toBe(raw);
      expect((await snapshotFrame(frame)).status).toBe(grid.status);
    }
    await input.fill("");
  }

  try {
    for (const [short, display, place] of [["SW", "SW", "parkStreet"], ["W", "WEST", "entrance"]] as const) {
      await act(assisted ? display : short, place, false, assisted ? () => clickRouteStep(page, input, controls, display, mapLabel[1]) : undefined);
    }
    await inspectMapEntry();
    await progress(8);
    const down = await act("DOWN", "university", false, transitButton("DOWN"));
    expect(response(down.turn).slice(0, 6)).toEqual(fixtureLines(113, 1, 7));
    if (recordTransit) await audit("university", "university", down, [wait]);
    if (assisted) await expect(controlsRegion(page).locator('[data-command="IN"]')).toHaveCount(0);

    let atPlatform = false;
    while (stationWaits < 40 && !atPlatform) {
      const result = await act(wait, "university", false, transitButton(wait));
      stationWaits++;
      atPlatform = response(result.turn).includes(universityArrival);
    }
    expect(atPlatform, "University must report a new Brownline arrival within 40 waits").toBe(true);
    const board = await act("IN", "brown", false, transitButton("IN", true));
    expect(response(board.turn).slice(0, 2)).toEqual(fixtureLines(125, 1, 3));
    await progress(8);
    if (recordTransit) await audit("onboard", "brown", board, [wait], true);

    const noArrival = (turn: RawTurn) => {
      for (const line of [arrival, arrivalSign, transfer, doorsOpen]) expect(response(turn)).not.toContain(line);
    };
    const waitOnboard = async (recording: boolean) => {
      expect(onboardWaits).toBeLessThan(8);
      onboardWaits++;
      return act(wait, "brown", recording, transitButton(wait));
    };
    noArrival(board.turn);
    let departed = response(board.turn).includes(departure);
    // Keep the diagnostic bound inclusive of every onboard wait.
    const requiredAfterDeparture = 3 + (recordTransit ? 0 : 1);
    while (!departed && onboardWaits < 8 - requiredAfterDeparture) {
      const result = await waitOnboard(false);
      noArrival(result.turn);
      departed = response(result.turn).includes(departure);
    }
    expect(departed, "A new raw Brownline departure is required before the two separate waits").toBe(true);
    for (let i = 0; i < 2; i++) noArrival((await waitOnboard(false)).turn);
    if (assisted) await expect(controlsRegion(page).locator('[data-command="OUT"]')).toHaveCount(0);
    if (recordTransit) {
      const start = await act("RECORD", "brown", true, quick("録画開始"));
      expect(response(start.turn)[0]).toBe("Record feature activated.");
      noArrival(start.turn);
      await progress(8);
    } else {
      // Advance the same minute spent on RECORD in candidate A.
      noArrival((await waitOnboard(false)).turn);
    }
    const arrived = await waitOnboard(recordTransit);
    expect(response(arrived.turn).slice(2, 6)).toEqual([arrival, arrivalSign, transfer, doorsOpen]);
    await progress(8);
    if (recordTransit) await audit("onboard-arrival", "brown", arrived, ["OUT"]);

    const out = await act("OUT", "junction", recordTransit, transitButton("OUT"));
    expect(response(out.turn).slice(0, 5)).toEqual(fixtureLines(131, 1, 6));
    await progress(8);
    if (recordTransit) {
      await audit("junction", "junction", out, ["UP"]);
      const stopped = await act("RECORD OFF", "junction", false, quick("録画停止"));
      expect(response(stopped.turn)[0]).toBe("Record feature deactivated.");
      await progress(9);
    }

    const up = await act("UP", "skybus", false, transitButton("UP", true));
    expect(response(up.turn).slice(0, 2)).toEqual(fixtureLines(133, 1, 3));
    if (!recordTransit && assisted) {
      await expect(page.locator(".record-reminder")).toHaveCount(0);
      await inspectDrawer("skybus", "ja", 8, "transit-skybus-unrecorded-brief");
    }
    await act("SE", "main", false, assisted ? () => compassButton(page, "SE").click() : undefined);
    const back = await act("SW", "park", false, assisted ? () => compassButton(page, "SW").click() : undefined);
    expect(response(back.turn)[0]).toBe("Kennedy Park");
    await progress(recordTransit ? 9 : 8);
    await audit("return", "park", back, [], true, recordTransit ? 9 : 8);
    for (const [i, turn] of turns.entries()) expect(turn.previousInputId).toBe(i ? turns[i - 1].inputId : prefixInputId);
    expect((await rawTrace()).requests.slice(prefix.requests.length)).toEqual(turns.map(turn => turn.command));
    expect(await activeId()).toBe(back.turn.inputId);
    completed = true;
  } finally {
    const trace = await rawTrace();
    const warnings = trace.inputs.flatMap(({ presentation: p }) => p.lines.filter(line => /^WARNING:/i.test(line.text)).map(line => line.text));
    await attachEvidence(testInfo, "transit-runtime-observations", JSON.stringify({ provenance: "fresh canonical Release 79; live raw bridge v3 and parent-to-player requests",
      route: "candidate A", completed, startedAt, finishedAt: new Date().toISOString(), controls, viewport: page.viewportSize(), recordTransit,
      prefixInputId, decoderAnswer: trace.requests[7], trace, turns, stationWaits, onboardWaits, warnings, checkpoints,
      clock: narrow ? "The native narrow window emits neither time nor date." : "Native time/date included in raw status.",
      auxiliaryChecklist: completed && assisted ? recordTransit ? 9 : 8 : null }));
    if (completed) {
      expect(warnings).toContain(halfFull);
      expect(warnings.join("\n")).not.toMatch(full);
      expect(trace.inputs.at(-1)?.inputId).toBe(turns.at(-1)?.inputId);
    }
  }
}

async function beginProbe(page: Page, controlled = false) {
  await page.addInitScript(({ controlled }) => {
    const state = window as typeof window & { transitRequests: string[] };
    state.transitRequests = [];
    window.addEventListener("message", event => {
      if (window === parent || event.source !== parent || event.origin !== location.origin
        || event.data?.channel !== "amfv:bridge" || event.data.type !== "command") return;
      state.transitRequests.push(event.data.command);
      if (controlled && state.transitRequests.length > 1) event.stopImmediatePropagation();
    });
  }, { controlled });
  await page.goto("/");
  await page.addStyleTag({ content: "nextjs-portal { display: none; }" });
  await page.getByRole("dialog", { name: /A Mind Forever Voyaging/i }).getByRole("button", { name: /^Begin/ }).click();
  await expect(page.getByRole("button", { name: /Begin the original story/ })).toBeEnabled();
  await setOptions(page, "ja", "actions");
  await page.getByRole("button", { name: /原作を始める/ }).click();
  const input = page.locator("#command-input");
  // For a controlled run the startup key must reach the VM before command
  // delivery is blocked. Install the blocking listener after that request.
  if (controlled) {
    const frame = page.frameLocator(frameSelector);
    await frame.locator("#windowport .BufferWindowInner").waitFor();
    const extract = () => snapshotFrame(frame);
    await expect.poll(async () => (await extract()).presentation.activeInput?.kind, { timeout: 30_000 }).toBe("line");
  }
  await expect(input).toBeEnabled();
  const frame = page.frameLocator(frameSelector);
  const requests = () => frame.locator("body").evaluate(() => (window as typeof window & { transitRequests: string[] }).transitRequests);
  return { frame, input, requests };
}

export async function probeStationOnly(page: Page, testInfo: TestInfo) {
  const fixture = (await readFixture()).probes[0], copy = await approvedCopy();
  const { frame, input, requests } = await beginProbe(page);
  const host = frame.locator("#amfv-localized-presentation-host");
  const turns: RawTurn[] = [];
  const send = async (command: string, decoderButton?: Locator) => {
    await expect.poll(async () => inputId((await snapshotFrame(frame)).presentation)).toBeTruthy();
    const id = inputId((await snapshotFrame(frame)).presentation)!, count = (await requests()).length;
    if (decoderButton) await decoderButton.click();
    else {
      await input.fill(command);
      await sendButton(page).click();
    }
    await expect.poll(async () => {
      const next = inputId((await snapshotFrame(frame)).presentation);
      return Boolean(next && next !== id);
    }).toBe(true);
    await expect.poll(async () => (await requests()).length).toBe(count + 1);
    const actual = (await requests()).at(-1)!;
    expect(actual.toUpperCase()).toBe(command);
    const snap = await snapshotFrame(frame);
    const turn = newTurn(actual, id, snap.presentation, snap.status, Boolean(decoderButton));
    turns.push(turn);
    if (command !== "ENTER SIMULATION MODE") await expect(input).toBeEnabled();
    return turn;
  };
  let stationWaits = 0, completed = false;
  try {
    for (const command of fixture.submittedCommands.slice(0, 6)) await send(command);
    const decoder = page.locator(".security-decoder").getByRole("button", { name: /コード \d+ を送信/ });
    const code = (await decoder.innerText()).match(/\b\d+\b/)![0];
    await send(code, decoder);
    const path = [["SW", "parkStreet"], ["W", "entrance"], ["DOWN", "university"]] as const;
    for (const [command, place] of path) assertRawPlace(await send(command), place, false);
    await expect(controlsRegion(page).locator('[data-command="IN"]')).toHaveCount(0);
    const refused = await send("IN"), refusal = "There's no train here at the moment.";
    assertRawPlace(refused, "university", false);
    expect(response(refused)).toContain(refusal);
    await expect(host.getByText(copy.translate(refusal, "university", "IN")!, { exact: true })).toBeVisible();
    const recorded = await send("RECORD");
    assertRawPlace(recorded, "university", true);
    expect(response(recorded)[0]).toBe("Record feature activated.");

    const arrival = fixture.observations[14].presentation.lines[3].text;
    const departure = fixture.observations[16].presentation.lines[3].text;
    let sawArrival = false, sawDeparture = false;
    while (stationWaits < 40 && !sawDeparture) {
      const turn = await send(wait);
      stationWaits++;
      assertRawPlace(turn, "university", true);
      expect(response(turn)[0]).toBe("Time passes...");
      if (response(turn).includes(arrival)) sawArrival = true;
      if (response(turn).includes(departure)) {
        expect(sawArrival).toBe(true);
        sawDeparture = true;
      }
    }
    expect(sawDeparture).toBe(true);
    await expect(controlsRegion(page).locator('[data-command="IN"]')).toHaveCount(0);
    await expect(host.getByText(copy.translate(departure, "university", wait)!, { exact: true })).toBeVisible();
    const stopped = await send("RECORD OFF");
    assertRawPlace(stopped, "university", false);
    expect(response(stopped)[0]).toBe("Record feature deactivated.");
    await expect(mapButton(page).getByText(/^(?:0\/9 録画|9件中0件を録画)$/)).toBeVisible();
    await mapButton(page).click();
    const brief = await openBrief(page, "ja"), transit = brief.locator("li").nth(4);
    await expect(transit).not.toHaveClass(/complete/);
    await attachCheckpoint(testInfo, "transit-station-only-brief", page, frame, async () => ({
      place: await currentPlace(page).textContent(), live: await live(page).evaluate(el => el.outerHTML),
      progress: await brief.locator(".checklist-heading strong").textContent(), focus: await focusState(page), raw: await snapshotFrame(frame),
    }));
    await closeDrawer(page);
    expect(await requests()).toEqual([" ", ...turns.map(turn => turn.command)]);
    for (const [i, turn] of turns.entries()) if (i) expect(turn.previousInputId).toBe(turns[i - 1].inputId);
    completed = true;
  } finally {
    await attachEvidence(testInfo, "transit-station-only-runtime", JSON.stringify({
      provenance: "fresh canonical Release 79; live train arrival and departure observed from the University platform",
      completed, requests: await requests(), turns, stationWaits,
    }));
  }
}

type ReportOptions = {
  place?: Place | "unknown";
  recording?: boolean;
  year?: number;
  status?: string;
  kind?: string;
  ready?: boolean;
  omitPresentation?: boolean;
  prefix?: string;
  rolling?: BridgePresentation["lines"];
  commandEvent?: boolean;
};

export async function probeTransitBoundary(page: Page, testInfo: TestInfo, scenario: Scenario) {
  const fixture = await readFixture(), copy = await approvedCopy();
  const { frame, input, requests } = await beginProbe(page, true);
  const setReportDelivery = (enabled: boolean) => frame.locator("body").evaluate((_body, deliver) => {
    const state = window as typeof window & { transitPost?: typeof window.parent.postMessage };
    const native = state.transitPost ??= window.parent.postMessage.bind(window.parent);
    window.parent.postMessage = deliver ? native : ((message: { type?: string }, origin: string) => {
      if (message.type !== "transcript") native(message, origin);
    }) as typeof window.parent.postMessage;
  }, enabled);
  await setReportDelivery(false);
  const post = (payload: Record<string, unknown>) => frame.locator("body").evaluate((_body, data) => {
    (window as typeof window & { transitPost?: typeof window.parent.postMessage }).transitPost?.({ channel: "amfv:bridge", ...data }, location.origin);
  }, payload);
  const turn = (index: number) => fixture.sessions[0].observations[index].presentation;
  const ground = turn(112), university = turn(113), plain = turn(114), train = turn(124), boarded = turn(125),
    departure = turn(126), on = turn(129), arrive = turn(130), out = turn(131), off = turn(132), skybus = turn(133), park = turn(135);
  const fallback = fixture.probes[1].observations[17].presentation;
  const host = frame.locator("#amfv-localized-presentation-host");
  const reports: Record<string, unknown>[] = [], observations: Record<string, unknown>[] = [];
  let serial = 0, prior = "";
  const report = async (original: BridgePresentation, options: ReportOptions = {}) => {
    const p = structuredClone(original);
    const generation = ++serial;
    p.lines.forEach((line, index) => { line.id = index === 0 && prior ? prior : `transit-probe-${generation}-${index}`; });
    prior = inputId(p)!;
    if (options.rolling) {
      p.lines.unshift(...options.rolling);
      p.terminalLine += options.rolling.length;
      p.activeInput!.line! += options.rolling.length;
    }
    const raw = p.lines.map(line => line.text).join("\n");
    const place = options.place ?? "brown";
    const statusText = options.status ?? `Mode: Simulation Mode${options.recording ? " (recording)" : ""} Location: ${place === "unknown" ? "Elsewhere" : names[place][0]} Date: 6/2/${options.year ?? 2041}`;
    const payload = { type: "transcript", text: (options.prefix ?? "") + raw, recentText: raw, statusText,
      inputKind: options.kind ?? "line", acceptsInput: options.ready ?? true, presentation: options.omitPresentation ? undefined : p };
    if (options.commandEvent !== false) await post({ type: "command", command: original.lines[0].text.slice(1) });
    await post(payload);
    reports.push(payload);
    return payload;
  };
  const replaceLine = (original: BridgePresentation, index: number, text: string) => {
    const p = structuredClone(original), line = p.lines[index];
    line.text = text;
    line.runs = line.runs.slice(0, 1).map(run => ({ ...run, text }));
    return p;
  };
  const appendReportLines = (original: BridgePresentation, source: BridgePresentation, start: number, end: number) => {
    const p = structuredClone(original), addition = structuredClone(source.lines.slice(start, end));
    p.lines.splice(p.terminalLine, 0, ...addition);
    p.terminalLine += addition.length;
    p.activeInput!.line = p.terminalLine;
    return p;
  };
  const showNativeBuffer = async () => {
    await page.locator(frameSelector).evaluate((iframe: HTMLIFrameElement) => {
      iframe.contentWindow!.postMessage({ channel: "amfv:bridge", type: "presentation-mode", mode: "canonical" }, location.origin);
    });
    await expect(frame.locator("#windowport .BufferWindowInner")).not.toHaveAttribute("inert", "");
  };
  const fresh = async () => {
    prior = "";
    // Restart the canonical player without adding any parent command requests.
    // Replay the Transit turns after the wrapper observes the live opening.
    await setReportDelivery(true);
    await showNativeBuffer();
    const nativeLine = frame.locator("textarea.LineInput:not([disabled])");
    const nativeChar = frame.locator("textarea.Input:not(.LineInput):not([disabled])");
    await nativeLine.fill("RESTART");
    await nativeLine.press("Enter");
    await expect(frame.locator(".BufferWindowInner")).toContainText("Do you wish to restart?");
    await nativeChar.press("y");
    await expect(host.locator("cite")).toHaveText("-- William Marsden");
    const opening = await snapshotFrame(frame);
    reports.push({ type: "transcript", inputKind: "char", acceptsInput: true, ...opening });
    await showNativeBuffer();
    await nativeChar.press("Space");
    await expect(nativeLine).toBeEnabled();
    await setReportDelivery(false);
    await report(ground, { place: "entrance", prefix: "PRISM\nThis simulation is based 10 years hence.\n" });
    await expect(currentPlace(page)).toHaveText(names.entrance[2]);
  };
  const station = async () => {
    await fresh();
    const platform = await report(university, { place: "university" });
    await expect(currentPlace(page)).toHaveText(names.university[2]);
    return platform;
  };
  const board = async () => {
    await station();
    await report(train, { place: "university" });
    await report(boarded);
    await expect(currentPlace(page)).toHaveText(names.brown[2]);
  };
  const ride = async () => {
    await board();
    await report(departure);
  };
  const progress = async (count: number) => {
    await expect(mapButton(page).getByText(new RegExp(`^(?:${count}/9 (?:録画|recorded)|9件中${count}件を録画|${count} of 9 recorded)$`))).toBeVisible();
    await mapButton(page).click();
    const brief = await openBrief(page, "ja");
    const task = brief.locator("li").nth(4);
    if (count) await expect(task).toHaveClass(/complete/);
    else await expect(task).not.toHaveClass(/complete/);
    await closeDrawer(page);
  };
  const commands = async (expected: TransitCommand[], checkCompanion = true) => {
    for (const other of checkCompanion ? [false, true] : [false]) {
      if (other) await openCompanion(page, true);
      const region = controlsRegion(page, other);
      await expect(region.locator(".transit-control")).toHaveCount(expected.length);
      for (const command of expected) await expect(region.getByRole("button", { name: labels[command][1], exact: true })).toBeEnabled();
      await expect(other ? companion(page).locator(".exit-list button") : page.locator(".compass-exit")).toHaveCount(0);
      if (other) await closeCompanion(page);
    }
  };
  const unavailableTransitRoute = async () => {
    await mapButton(page).click();
    const map = drawer(page).locator(".rockvil-navigator");
    const legacy = map.getByRole("button", { name: /^Transit, fieldwork destination/ });
    await expect(legacy).toHaveAttribute("lang", "en");
    expect(await legacy.evaluate(el => (el as HTMLElement).style.getPropertyValue("--map-x"))).toBe("39.5%");
    await legacy.click();
    await expect(map.locator(".navigator-route strong")).toHaveText("Transit");
    await expect(map.locator(".navigator-route-actions button:not(.route-clear)")).toHaveCount(0);
    await closeDrawer(page);
  };
  const fallbackPlace = async (place: "Tube Station" | "Tubecar", year = 2041) => {
    await expect(currentPlace(page)).toHaveText(place);
    await expect(currentPlace(page)).toHaveAttribute("lang", "en");
    await expect(live(page)).toHaveText(`Simulation Mode. ${place} ${year}`);
    await expect(live(page).getByText(place, { exact: true })).toHaveAttribute("lang", "en");
    observations.push({ kind: "fallback", place, year, live: await live(page).evaluate(el => el.outerHTML) });
  };
  const clearJunction = () => report(off, { place: "junction" });
  const confirmOut = () => report(out, { place: "junction", recording: true });

  const rawSign = university.lines[5].text, jaSign = copy.translate(rawSign, "university", "DOWN")!;
  const carRaw = boarded.lines[2].text, carJa = copy.translate(carRaw, "brown", "IN")!;
  const signLine = () => host.getByText(jaSign.trim(), { exact: true });
  const carLine = () => host.getByText(carJa, { exact: true });
  const assertEnglishFallback = async (text: string) => {
    await expect(host.locator(".story-presentation-prose").filter({ hasText: text }).last()).toHaveAttribute("lang", "en");
  };
  const assertBusy = async () => {
    await input.fill("LOOK");
    await expect(sendButton(page)).toBeDisabled();
    await input.fill("");
  };
  try {
    if (scenario === "identity-history") {
      const accepted = await station();
      await expect(signLine()).toHaveCount(1);
      expect(await signLine().textContent()).toBe(jaSign);
      const otherName = "          (Red Tubeline Terminus)";
      const conflicting = appendReportLines(replaceLine(accepted.presentation!, 5, otherName), train, 3, 4);
      conflicting.lines.at(-2)!.id = "transit-conflicting-extra-line";
      const duplicate = { ...accepted, presentation: conflicting, recentText: conflicting.lines.map(line => line.text).join("\n") };
      duplicate.text = duplicate.recentText;
      await post(duplicate);
      reports.push(duplicate);
      await fallbackPlace("Tube Station");
      await expect(host).toBeHidden();
      await report(plain, { place: "university" });
      await expect(signLine()).toHaveText(jaSign);
      await expect(host).not.toContainText(otherName.trim());

      // A historical University sign in rolling prose cannot identify a different platform.
      await station();
      const another = replaceLine(university, 5, otherName);
      await report(another, { place: "university", rolling: [{ ...university.lines[5], id: "old-university-sign" }] });
      await fallbackPlace("Tube Station");
      await commands([], false);
      await assertEnglishFallback(otherName.trim());
      await expect(signLine()).toHaveCount(1);

      await station();
      const red = replaceLine(train, 3, train.lines[3].text.replace("brown tubecar", "red tubecar"));
      await report(red, { place: "university" });
      await fallbackPlace("Tube Station");
      await commands([], false);
      await report(boarded, { place: "brown" });
      await fallbackPlace("Tubecar");
      await assertEnglishFallback(carRaw);
      await expect(carLine()).toHaveCount(0);
      await ride();
      await expect(carLine()).toHaveCount(1);
      const rolling = Array.from({ length: 95 }, (_, i) => ({ ...plain.lines[1], id: `transit-rolling-${i}` }));
      await report(plain, { rolling });
      await expect(carLine()).toHaveCount(1);
      for (const lang of ["en", "ja"] as const) {
        await setOptions(page, lang);
        if (lang === "en") await expect(host).toBeHidden();
        else {
          await expect(carLine()).toHaveCount(1);
          await expect(signLine()).toHaveCount(1);
          expect(await signLine().textContent()).toBe(jaSign);
        }
      }
      await post({ type: "command", command: "RESTORE" });
      await report(boarded);
      await fallbackPlace("Tubecar");
      await expect(carLine()).toHaveCount(0);
      await assertEnglishFallback(carRaw);
      await commands([]);
      await unavailableTransitRoute();

      await fresh();
      await report(university, { place: "university", year: 2051 });
      await fallbackPlace("Tube Station", 2051);
      await commands([]);
      await unavailableTransitRoute();
      await fresh();
      await post({ type: "transcript", text: ">ABORT\nCommunications Mode\n>", recentText: ">ABORT\nCommunications Mode\n>",
        statusText: "Mode: Communications Mode", inputKind: "line", acceptsInput: true });
      await expect(page.locator(".mode-readout")).toHaveText(/通信|Communications/);
      await report(ground, { place: "entrance", prefix: "This simulation is based 10 years hence.\n" });
      await report(university, { place: "university" });
      await fallbackPlace("Tube Station");
      await commands([]);
      await unavailableTransitRoute();

      await fresh();
      await report(university, { place: "university", prefix: "* PART II *\n" });
      await fallbackPlace("Tube Station");
      await commands([]);
      await unavailableTransitRoute();
      await openCompanion(page, false);
      await companion(page).getByRole("tab", { name: /About|この作品について/, exact: true }).click();
      await companion(page).getByRole("button", { name: "Open spoiler/debug tools" }).click();
      await page.getByRole("button", { name: "Enable spoilers & load QA build" }).click();
      const qa = page.frameLocator('iframe[src*="qa=1"]');
      await expect(qa.locator(".BufferWindowInner")).toContainText("Tomorrow never yet", { timeout: 60_000 });
      await qa.locator("body").evaluate((_body, p) => {
        const raw = p.lines.map(line => line.text).join("\n");
        parent.postMessage({ channel: "amfv:bridge", type: "transcript", text: "This simulation is based 10 years hence.\n" + raw, recentText: raw,
          statusText: "Mode: Simulation Mode Location: Tube Station Date: 6/2/2041", inputKind: "line", acceptsInput: true, presentation: p }, location.origin);
      }, university);
      await expect(page.locator(".transit-control")).toHaveCount(0);
      await expect(qa.locator("#amfv-localized-presentation-host")).toBeHidden();
    } else if (scenario === "controls-timing") {
      await setOptions(page, "ja", "guided");
      await station();
      const arrival = await report(train, { place: "university" });
      await commands(["IN"]);
      const previousRequests = await requests();
      await controlsRegion(page).getByRole("button", { name: labels.IN[1], exact: true }).click();
      await expect(input).toHaveValue("IN");
      await expect(input).toBeFocused();
      await setOptions(page, "en");
      await expect(controlsRegion(page).getByRole("button", { name: labels.IN[0], exact: true })).toBeEnabled();
      await expect(input).toHaveValue("IN");
      expect(await requests()).toEqual(previousRequests);
      await setOptions(page, "ja");
      await input.fill("IN ");
      await sendButton(page).click();
      await expect.poll(async () => (await requests()).length).toBe(previousRequests.length + 1);
      expect((await requests()).at(-1)?.toUpperCase()).toBe("IN");
      await assertBusy();
      await commands([]);
      await post(arrival);
      reports.push(arrival);
      await assertBusy();
      await commands([], false);
      await report(boarded, { commandEvent: false });
      await commands([wait]);

      await report(departure);
      await commands([wait], false);
      await report(fallback);
      await expect(host.getByText(copy.translate(fallback.lines[1].text, "brown", "OUT")!, { exact: true })).toBeVisible();
      await report(arrive);
      await commands(["OUT"]);
      const junctionDepart = appendReportLines(plain, off, 3, 4);
      await report(junctionDepart);
      await commands([], false);

      await setOptions(page, "ja", "actions");
      const delayedPlatform = await station();
      const newer = await report(train, { place: "university" });
      await post(newer);
      reports.push(newer);
      await commands(["IN"], false);
      const beforeAction = await requests();
      await openCompanion(page, true);
      await controlsRegion(page, true).getByRole("button", { name: labels.IN[1], exact: true }).click();
      await expect.poll(async () => (await requests()).length).toBe(beforeAction.length + 1);
      expect((await requests()).at(-1)?.toUpperCase()).toBe("IN");
      await closeCompanion(page);
      await post(newer);
      reports.push(newer);
      await commands([], false);
      await report(boarded, { commandEvent: false });
      await commands([wait], false);
      await post(delayedPlatform);
      reports.push(delayedPlatform);
      await commands([], false);

      for (const bad of [{ ready: false }, { kind: "char" }, { kind: "unknown" }, { omitPresentation: true }, { status: "Mode: Simulation Mode Date: 6/2/2041" }]) {
        await station();
        await report(train, { place: "university", ...bad });
        await commands([]);
      }
      await unavailableTransitRoute();
      await fresh();
      await report(university, { status: "Mode: Simulation Mode Date: 6/2/2041" });
      await commands([]);
      await unavailableTransitRoute();
      await board();
      await report(departure, { status: "Mode: Simulation Mode Date: 6/2/2041" });
      await commands([]);
      await unavailableTransitRoute();
      await ride();
      await report(arrive, { place: "skybus" });
      await commands([]);
      await unavailableTransitRoute();
      await input.fill("LOOK");
      await expect(sendButton(page)).toBeEnabled();
      await input.fill("");
      await report(skybus, { place: "skybus" });
      await expect(currentPlace(page)).toHaveText(names.skybus[2]);
      await expect(compassButton(page, "SE")).toBeEnabled();
      await setOptions(page, "ja", "classic");
      await station();
      await report(train, { place: "university" });
      await commands([], false);
    } else {
      await ride();
      const unrecordedArrival = await report(arrive);
      await report(on, { recording: true });
      await post(unrecordedArrival);
      reports.push(unrecordedArrival);
      await confirmOut();
      await clearJunction();
      await progress(0);

      await ride();
      const startWithArrival = appendReportLines(on, arrive, 3, 7);
      await report(startWithArrival, { recording: true });
      await confirmOut();
      await clearJunction();
      await progress(0);

      for (const interruption of [{ status: "Mode: Simulation Mode Date: 6/2/2041" }, { kind: "char" }, { ready: false }, { place: "unknown" as const }]) {
        await ride();
        await report(on, { recording: true });
        await report(arrive, { recording: true, ...interruption });
        await confirmOut();
        await clearJunction();
        await progress(0);
      }
      await ride();
      await report(on, { recording: true });
      const failure = replaceLine(plain, 1, "WARNING: Deactivating record feature; record buffer full.");
      await report(failure);
      await assertEnglishFallback(failure.lines[1].text);
      await report(arrive, { recording: true });
      await confirmOut();
      await clearJunction();
      await progress(0);

      await ride();
      await report(on, { recording: true });
      await report(off, { place: "brown" });
      await report(arrive, { recording: true });
      await confirmOut();
      await clearJunction();
      await progress(0);

      await ride();
      await report(on, { recording: true });
      const warning = replaceLine(plain, 1, halfFull);
      const withWarning = appendReportLines(arrive, warning, 1, 2);
      await report(withWarning, { recording: true });
      await progress(0);
      await confirmOut();
      await progress(0);
      await clearJunction();
      await progress(1);
      await report(park, { place: "park" });
      await progress(1);
      await post({ type: "command", command: "RESTORE" });
      await report(park, { place: "park" });
      await progress(0);
      await fresh();
      await progress(0);

      await ride();
      await report(on, { recording: true });
      await report(plain, { recording: true });
      await report(arrive, { recording: true });
      await confirmOut();
      await clearJunction();
      await progress(1);

      await board();
      await report(on, { recording: true });
      await report(departure, { recording: true });
      await report(arrive, { recording: true });
      await confirmOut();
      await clearJunction();
      await progress(1);
    }
  } finally {
    await attachCheckpoint(testInfo, `transit-controlled-${scenario}`, page, frame, async () => ({
      provenance: "controlled wrapper bridge transcript reports and delivery; separate from natural canonical sessions",
      scenario, reports, observations, requests: await requests(), focus: await focusState(page),
      status: await live(page).textContent(), currentPlace: await currentPlace(page).textContent(),
    }));
  }
}
