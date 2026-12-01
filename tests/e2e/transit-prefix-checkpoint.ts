import { expect, type FrameLocator, type Locator, type Page, type TestInfo } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { BridgePresentation } from "../../app/story-presentation";
import { attachEvidence } from "./evidence-attachments";
import { readingTrace } from "./reading-observations";
import { beginPrefixStage, prefixStages, validatePrefixAudit, type PrefixStage, type TransitPrefixAuditScope } from "./transit-prefix-audit-scope";

type CheckpointView = {
  page: Page; frame: FrameLocator; input: Locator; presentation: Locator; canonical: Locator; blocks: Locator;
  snapshot: () => Promise<{ presentation: BridgePresentation; status: string }>;
};
type CheckpointOptions = {
  stage: PrefixStage;
  anchor: Locator;
  anchorText: string;
  anchorLang?: "ja" | "en";
  story: { english: string; japanese: string; owner: "frame" | "buffer" };
  inspectPanels: () => Promise<unknown>;
  leaveDraft?: boolean;
};

export async function readPrefixSource(view: CheckpointView) {
  const [snapshot, raw, history, requests] = await Promise.all([
    view.snapshot(), view.canonical.innerText(), view.blocks.allTextContents(),
    view.frame.locator("body").evaluate(() => [...(window as typeof window & { cityHallRequests: string[] }).cityHallRequests]),
  ]);
  const { activeInput, lines, terminalLine } = snapshot.presentation;
  const inputId = activeInput?.line == null ? null : lines[activeInput.line]?.id;
  return { ...snapshot, raw, history, requests, inputId, inputKind: activeInput?.kind,
    activeLine: activeInput?.line, terminalLine, recording: /\(recording\)/i.test(snapshot.status) };
}

const directions: Record<string, string> = { NORTH: "N", SOUTH: "S", EAST: "E", WEST: "W" };
export function normalizePrefixRequests(requests: string[]) {
  return requests.slice(1).map((command, index) => {
    const upper = command.trim().toUpperCase();
    return index === 6 ? "<decoder>" : directions[upper] ?? upper;
  });
}

export async function assertPrefixSource(
  view: CheckpointView, source: Awaited<ReturnType<typeof readPrefixSource>>,
  expected: { recording: boolean; english: string; commands: string[] },
) {
  expect(source.status, "native simulation status").toMatch(/Simulation Mode/i);
  expect(source.recording, "native recording").toBe(expected.recording);
  expect(source.raw, "canonical raw copy").toContain(expected.english);
  expect(source.inputKind).toBe("line");
  expect(source.inputId).toBeTruthy();
  expect(source.activeLine).toBe(source.terminalLine);
  expect(source.requests[0]).toBe(" ");
  expect(source.requests, "complete normalized request sequence").toHaveLength(expected.commands.length + 1);
  expect(normalizePrefixRequests(source.requests), "complete normalized request sequence")
    .toEqual(normalizePrefixRequests([" ", ...expected.commands]));
  await expect(view.presentation, "Japanese story lang").toHaveAttribute("lang", "ja", { timeout: 1_000 });
  await expect(view.presentation, "Japanese story owner").toBeVisible({ timeout: 1_000 });
  await expect(view.canonical).toHaveAttribute("aria-hidden", "true");
  await expect(view.canonical).toHaveAttribute("inert", "");
  const prompt = view.presentation.locator(".story-presentation-active-prompt");
  await expect(prompt).toHaveCount(1);
  await expect(prompt).toBeVisible();
  await expect(view.input).toBeEnabled();
}

async function measureCheckpoint(view: CheckpointView, anchor: Locator) {
  const [reading, panel, input, preferences] = await Promise.all([
    anchor.evaluate(element => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const last = [...range.getClientRects()].at(-1);
      const clip = { top: 0, bottom: innerHeight, left: 0, right: innerWidth };
      for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
        const css = getComputedStyle(ancestor), box = ancestor.getBoundingClientRect();
        if (/hidden|clip|auto|scroll/.test(css.overflowY)) {
          clip.top = Math.max(clip.top, box.top + ancestor.clientTop);
          clip.bottom = Math.min(clip.bottom, box.top + ancestor.clientTop + ancestor.clientHeight);
        }
        if (/hidden|clip|auto|scroll/.test(css.overflowX)) {
          clip.left = Math.max(clip.left, box.left + ancestor.clientLeft);
          clip.right = Math.min(clip.right, box.left + ancestor.clientLeft + ancestor.clientWidth);
        }
      }
      const surface = element.closest(".story-presentation-scroll")!;
      return { text: element.textContent, anchorLang: element.closest("[lang]")?.getAttribute("lang"),
        visible: Boolean(last && last.width > 0 && last.height > 0 && last.top >= clip.top && last.bottom <= clip.bottom && last.left >= clip.left && last.right <= clip.right),
        last: last?.toJSON(), clip, scroll: { top: surface.scrollTop, height: surface.clientHeight, total: surface.scrollHeight },
        fontSize: getComputedStyle(element).fontSize, lineHeight: getComputedStyle(element).lineHeight };
    }),
    view.page.locator(".companion-panel").evaluate(element => ({
      ariaHidden: element.getAttribute("aria-hidden"), opacity: getComputedStyle(element).opacity,
      activeAnimations: element.getAnimations().filter(animation => animation.playState !== "finished").length,
      drawerOpen: Boolean(document.querySelector(".fieldwork-drawer")),
      settingsOpen: Boolean(document.querySelector(".access-panel")),
      packageOpen: Boolean(document.querySelector(".package-overlay")),
      controls: localStorage.getItem("amfv:interaction-level"),
      progress: document.querySelector(".compact-map-button small")?.textContent ?? null,
    })),
    view.input.evaluate(element => ({ draft: (element as HTMLInputElement).value, focused: document.activeElement === element,
      enabled: !(element as HTMLInputElement).disabled, rect: element.getBoundingClientRect().toJSON() })),
    view.frame.locator("html").evaluate(element => ({
      size: getComputedStyle(element).getPropertyValue("--glkote-buffer-size").trim(),
      mode: element.dataset.readingMode, contrast: element.dataset.contrast, reducedMotion: element.dataset.reduceMotion,
      presentation: element.dataset.amfvPresentationMode,
      locale: element.querySelector("#amfv-localized-presentation-host")?.getAttribute("lang"),
    })),
  ]);
  return { reading, panel, input, preferences, viewport: view.page.viewportSize() };
}

export async function verifyPrefixCheckpoint(
  scope: TransitPrefixAuditScope, testInfo: TestInfo, view: CheckpointView, options: CheckpointOptions,
) {
  const { stage, anchor, anchorText, anchorLang = "ja", story, inspectPanels, leaveDraft } = options;
  validatePrefixAudit(scope, view.page, scope.origin.controls, testInfo, true);
  const finish = beginPrefixStage(scope, stage);
  const stageContract = prefixStages[stage];
  const fixture: { sessions: { submittedCommands: string[] }[] } = JSON.parse(await readFile(
    new URL("../fixtures/parchment-home-runtime-observed.json", import.meta.url), "utf8"));
  const expected = { recording: stageContract.recording, english: story.english,
    commands: fixture.sessions[0].submittedCommands.slice(0, stageContract.commands) };
  const source = await readPrefixSource(view);
  await assertPrefixSource(view, source, expected);
  await expect(anchor).toHaveText(anchorText);
  await expect(anchor).toBeVisible();
  const label = `transit-prefix-${stage}`;
  const measure = () => measureCheckpoint(view, anchor);
  const tail = async () => {
    await view.presentation.locator(".story-presentation-scroll").evaluate(el => { el.scrollTop = el.scrollHeight; });
    await expect.poll(async () => (await measure()).reading.visible).toBe(true);
  };
  const closed = { ariaHidden: "true", opacity: "0", activeAnimations: 0, drawerOpen: false, settingsOpen: false, packageOpen: false };
  await view.input.fill("LOOK");
  await tail();
  const beforePanels = await measure();
  expect(beforePanels.panel).toMatchObject({ ...closed, controls: scope.origin.controls,
    progress: scope.origin.controls === "classic" ? null : `${stageContract.progress}/9 録画` });
  expect(beforePanels.viewport).toEqual(scope.origin.viewport);
  expect(beforePanels.reading.anchorLang).toBe(anchorLang);
  expect(beforePanels.preferences).toMatchObject({ size: "17px", presentation: "localized", locale: "ja" });
  expect(["serif", "mono"]).toContain(beforePanels.preferences.mode);
  expect(["standard", "high"]).toContain(beforePanels.preferences.contrast);
  expect(["false", "true"]).toContain(beforePanels.preferences.reducedMotion);

  const panelAudit = await inspectPanels();
  const afterPanels = await measure();
  expect(afterPanels.panel).toEqual(beforePanels.panel);
  expect(afterPanels.input.draft).toBe("LOOK");
  expect(afterPanels.preferences).toEqual(beforePanels.preferences);
  await tail();
  await view.input.click();
  await expect(view.input).toBeFocused();
  await expect(view.input).toBeInViewport({ ratio: 1 });

  const owner = story.owner === "frame" ? view.frame.locator("body") : view.frame.locator("#windowport .BufferWindow");
  const accessibility = await view.frame.locator("body").ariaSnapshot();
  const storyAccessibility = (story.owner === "frame" ? accessibility : await owner.ariaSnapshot()).replace(/\\"/g, '"');
  expect(storyAccessibility).toContain(story.japanese);
  if (story.english !== story.japanese) expect(storyAccessibility).not.toContain(story.english);
  if (story.owner === "frame") expect(storyAccessibility.split(story.japanese)).toHaveLength(2);

  const lifecycle = await readingTrace(view.frame, label);
  expect(lifecycle?.length).toBeGreaterThan(0);
  const beforeScreenshot = await measure();
  expect(beforeScreenshot.reading).toMatchObject({ visible: true, anchorLang, text: beforePanels.reading.text });
  expect(beforeScreenshot.panel).toEqual(beforePanels.panel);
  expect(beforeScreenshot.input).toMatchObject({ focused: true, enabled: true, draft: "LOOK" });
  expect(beforeScreenshot.preferences).toEqual(beforePanels.preferences);
  const png = await view.page.screenshot();
  const afterScreenshot = await measure();
  expect(afterScreenshot).toEqual(beforeScreenshot);

  if (!leaveDraft) await view.input.fill("");
  await expect(view.input).toHaveValue(leaveDraft ? "LOOK" : "");
  await expect(view.input).toBeFocused();
  const handoff = await measure();
  expect(handoff).toEqual({ ...afterScreenshot, input: { ...afterScreenshot.input, draft: leaveDraft ? "LOOK" : "" } });
  const finalSource = await readPrefixSource(view);
  await assertPrefixSource(view, finalSource, expected);
  expect(finalSource).toEqual(source);

  await attachEvidence(testInfo, label, JSON.stringify({ mode: scope.mode, stage, ...stageContract, witness: scope.witness,
    source, finalSource, normalizedRequests: normalizePrefixRequests(source.requests),
    beforePanels, afterPanels, panelAudit, beforeScreenshot, afterScreenshot, handoff, lifecycle }));
  await attachEvidence(testInfo, label + "-accessibility", accessibility, "text/plain");
  await attachEvidence(testInfo, label, png, "image/png");
  const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
  await finish({
    requestCount: finalSource.requests.length,
    inputIds: { before: source.inputId, after: finalSource.inputId },
    rawSha256: { before: sha256(source.raw), after: sha256(finalSource.raw) },
    normalizedRequestSha256: {
      expected: sha256(JSON.stringify(normalizePrefixRequests([" ", ...expected.commands]))),
      observed: sha256(JSON.stringify(normalizePrefixRequests(finalSource.requests))),
    },
    locale: handoff.preferences.locale ?? undefined,
    handoff,
  });
  return png;
}
