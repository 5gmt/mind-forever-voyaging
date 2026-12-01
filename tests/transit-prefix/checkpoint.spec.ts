import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { readFile } from "node:fs/promises";
import type { BridgePresentation } from "../../app/story-presentation";
import { assertPrefixSource, readPrefixSource, verifyPrefixCheckpoint } from "../e2e/transit-prefix-checkpoint";
import { beginTransitPrefixAudit, prefixStages, verifyPrefixStages } from "../e2e/transit-prefix-audit-scope";
import { attachEvidence } from "../e2e/evidence-attachments";
import { observeReadingLifecycle } from "../e2e/reading-observations";
import { auditFullHomeReading } from "../e2e/home-acceptance";

async function startProbe(page: Page) {
  await page.addInitScript(() => {
    const state = window as typeof window & { cityHallRequests: string[] };
    state.cityHallRequests = [];
    window.addEventListener("message", event => {
      if (parent !== window && event.source === parent && event.origin === location.origin &&
          event.data?.channel === "amfv:bridge" && event.data.type === "command") state.cityHallRequests.push(event.data.command);
    });
  });
  await page.goto("/");
  await page.addStyleTag({ content: "nextjs-portal { display: none; }" });
  await page.getByRole("dialog", { name: /A Mind Forever Voyaging/i }).getByRole("button", { name: /^Begin/ }).click();
  const settings = page.getByTitle(/Reading and play settings|読書とプレイの設定/);
  const locale = async (language: string) => {
    await settings.click();
    await page.locator(".access-panel").getByRole("button", { name: language, exact: true }).click();
    await settings.click();
  };
  await locale("日本語");
  await page.getByRole("button", { name: /原作を始める/ }).click();
  const frame = page.frameLocator('iframe[src="/player.html"]');
  const input = page.locator("#command-input");
  const presentation = frame.locator("#amfv-localized-presentation-host");
  await expect(presentation).toContainText("通信モードに入りました");
  const canonical = frame.locator(".BufferWindowInner");
  const blocks = presentation.locator(".story-presentation-content > *");
  const snapshot = () => frame.locator("body").evaluate(() => {
    const bridge = (window as typeof window & { AMFVPresentationBridge: { extract: (doc: Document, style: typeof getComputedStyle) => BridgePresentation } }).AMFVPresentationBridge;
    return { presentation: bridge.extract(document, getComputedStyle), status: document.querySelector<HTMLElement>(".GridWindow")?.innerText ?? "" };
  });
  const view = { page, frame, input, presentation, canonical, blocks, snapshot };
  const commands: string[] = [];
  const send = async (command: string) => {
    const count = await blocks.count();
    await input.fill(command);
    await page.getByRole("button", { name: /^(送信|SEND)/ }).click();
    commands.push(command);
    await expect(blocks.nth(count)).toHaveText(`> ${command.toUpperCase()}`);
    if (command !== "ENTER SIMULATION MODE") await expect(input).toBeEnabled();
  };
  for (const command of ["PEOF", "WAIT", "WAIT", "WAIT", "WAIT", "ENTER SIMULATION MODE"]) await send(command);
  const decoder = page.locator(".security-decoder").getByRole("button", { name: /コード \d+ を送信/ });
  const answer = (await decoder.innerText()).match(/\b\d+\b/)![0];
  await decoder.click();
  commands.push(answer);
  await expect(input).toBeEnabled();
  await send("LOOK");
  await expect(presentation).toContainText("ケネディ公園");
  return { view, send, commands, locale, settings };
}

test("shared checkpoint rejects recording, raw, language and unexpected bridge requests", async ({ page }) => {
  const { view, send, commands, locale } = await startProbe(page);
  const { presentation } = view;
  const expected = { recording: true, english: "Kennedy Park", commands: [...commands, "RECORD"] };
  const off = await readPrefixSource(view);
  await expect(assertPrefixSource(view, off, expected)).rejects.toThrow("native recording");
  await send("RECORD");
  const recording = await readPrefixSource(view);
  await assertPrefixSource(view, recording, expected);
  await expect(assertPrefixSource(view, recording, { ...expected, english: "altered canonical park name" }))
    .rejects.toThrow("canonical raw copy");
  // A language attribute can regress independently of which story surface is shown.
  await presentation.evaluate(el => el.setAttribute("lang", "en"));
  await expect(assertPrefixSource(view, recording, expected)).rejects.toThrow("Japanese story lang");
  await presentation.evaluate(el => el.setAttribute("lang", "ja"));
  await locale("English");
  await expect(assertPrefixSource(view, recording, expected)).rejects.toThrow("Japanese story owner");
  await locale("日本語");
  await send("LOOK");
  await expect(assertPrefixSource(view, await readPrefixSource(view), expected)).rejects.toThrow("complete normalized request sequence");
});

test("the six registered checkpoints write measured DOM and attachment evidence", async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  const { view, send, settings } = await startProbe(page);
  await settings.click();
  await page.locator(".access-panel").getByRole("button", { name: "クラシック", exact: true }).click();
  await settings.click();
  await observeReadingLifecycle(view.frame);
  const fixture: { sessions: { submittedCommands: string[] }[] } = JSON.parse(await readFile(
    new URL("../fixtures/parchment-home-runtime-observed.json", import.meta.url), "utf8"));
  // The route ledger here is a controlled input to the common checkpoint.
  // The original renderer, prompt, native recording, layout and panel controls are live.
  const origin = Object.create(testInfo, {
    file: { value: "transit-fieldwork.spec.ts" },
    title: { value: "classic records a complete Brownline ride (desktop)" },
    attach: { value: testInfo.attach.bind(testInfo) },
    outputPath: { value: testInfo.outputPath.bind(testInfo) },
  }) as TestInfo;
  const scope = beginTransitPrefixAudit(page, "classic", origin, true);
  for (const stage of scope.stages) {
    const { commands, recording } = prefixStages[stage];
    await send(recording ? "RECORD" : "RECORD OFF");
    await send("LOOK");
    await view.frame.locator("body").evaluate((_body, requests) => {
      (window as typeof window & { cityHallRequests: string[] }).cityHallRequests = requests;
    }, [" ", ...fixture.sessions[0].submittedCommands.slice(0, commands)]);
    const anchor = view.presentation.locator(".story-presentation-title").filter({ hasText: /^ケネディ公園$/ }).last();
    await verifyPrefixCheckpoint(scope, origin, view, {
      stage, anchor, anchorText: "ケネディ公園", leaveDraft: stage.startsWith("church-"),
      story: { english: "Kennedy Park", japanese: "ケネディ公園", owner: "buffer" },
      inspectPanels: async () => {
        if (!stage.startsWith("cinema-")) return;
        const label = stage.replace("cinema-", "cinema-prefix-");
        const companion = page.locator(".companion-panel");
        await attachEvidence(origin, `${label}-日本語-main-accessibility`, await page.locator(".command-deck").ariaSnapshot(), "text/plain");
        await page.getByTitle("ガイドの表示を切り替える").click();
        await attachEvidence(origin, `${label}-日本語-companion-accessibility`, await companion.ariaSnapshot(), "text/plain");
        await page.locator(".close-context").click();
        await expect(companion).toHaveCSS("opacity", "0");
      },
    });
  }
  verifyPrefixStages(scope);
});

test("default Home reading measures four locale passes and the original reading sizes", async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  const { view, locale } = await startProbe(page);
  const { frame, presentation, input } = view;
  await observeReadingLifecycle(frame);
  const japanese = "ケネディ公園", english = "Kennedy Park";
  const anchor = presentation.locator(".story-presentation-title").filter({ hasText: new RegExp(`^${japanese}$`) }).last();
  const context = { ...view, locale, testInfo, assisted: true, inspectMap: async () => null,
    rawTrace: async () => ({ requests: (await readPrefixSource(view)).requests }) };
  // This isolated probe exercises the default reading routine independently of its route-specific map callback.
  await auditFullHomeReading(context, "living-room", anchor, english, japanese, 0);
  const audit = JSON.parse(await readFile(testInfo.outputPath("home-living-room-reading.json"), "utf8"));
  expect(audit.small.fontSize).toBe("15px");
  expect(audit.large.fontSize).toBe("20px");
  expect(audit.evidence.map((entry: { language: string }) => entry.language)).toEqual(["English", "日本語", "English", "日本語"]);
  for (const [index, evidence] of audit.evidence.entries()) {
    const name = `home-living-room-reading-${index + 1}`;
    expect(evidence.checkpoint).toBe(name);
    expect((await readFile(testInfo.outputPath(name + ".png"))).length).toBeGreaterThan(0);
    expect((await readFile(testInfo.outputPath(name + "-accessibility.txt"))).length).toBeGreaterThan(0);
    if (evidence.language === "日本語") expect(evidence.afterScreenshot.lastLine.fontSize).toBe("17px");
  }
  await expect(input).toHaveValue("");
});
