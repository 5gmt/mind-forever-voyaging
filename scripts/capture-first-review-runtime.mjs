import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { link, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { chromium, expect } from "@playwright/test";
import { captureTransitPrefix } from "./capture-transit-runtime.mjs";

const { values } = parseArgs({ options: {
  "base-url": { type: "string", default: "http://127.0.0.1:3100" },
  output: { type: "string" },
  "controlled-input": { type: "string" },
  "failure-output": { type: "string" },
} });
const baseURL = new URL(values["base-url"]);
const runRoot = await mkdtemp(join(tmpdir(), "amfv-first-review-"));
const output = resolve(values.output ?? join(runRoot, values["controlled-input"]
  ? "first-review-controlled.json" : "parchment-first-review-runtime-observed.json"));
const failureOutput = resolve(values["failure-output"] ?? join(runRoot, "parchment-first-review-runtime-failure.json"));
assert.notEqual(output, failureOutput, "Success and failure destinations must differ.");
console.log(`Capture root: ${runRoot}`);

const playerSelector = 'iframe[src="/player.html"]';
const storyPath = "/amfv-r79-s851122.z4";
const expectedSha = "14e2fd1872c9487e2ca51a7975590358f5ca42a4b439abc39c60b6653511216d";
const viewport = { width: 1440, height: 900 };
const transit = JSON.parse(await readFile(new URL("../tests/fixtures/parchment-transit-runtime-observed.json", import.meta.url), "utf8"));
const waitMinutes = 5;
const waitCommand = "WAIT FOR 5 MINUTES";
const maxWaits = 30;
const maxMinutes = 150;
const prompt = /^\[Hit\s+any\s+key\s+to\s+continue\.\]$/;
const quote = [
  '"Deep into that darkness peering,', "long I stood there, wondering, fearing,",
  "Doubting, dreaming dreams no mortal", 'ever dared to dream before."', "-- Edgar Allan Poe",
];
const communications = [
  "You have entered Communications Mode. The following locations are equipped with communication outlets:",
  "PRISM Project Control Center (PPCC)",
  "Research Center Rooftop (RCRO)",
  "Dr. Perelman's Office (PEOF)",
  "PRISM Facility Cafeteria (PCAF)",
  "Maintenance Core (MACO)",
  "World News Network Feed (WNNF)",
  "To activate a specific outlet, submit the associated code.",
  ">",
];
const nonblankResponse = (step) => step.response.map(({ text }) => text.trim()).filter(Boolean);
const evidence = {
  provenance: "Natural Release 79 sessions in separate Chromium browser contexts, production static export, live bridge v3 and native windows.",
  baseURL: baseURL.href, runId: randomUUID(), startedAt: new Date().toISOString(),
  canonicalSha256: null, waitLimits: { submissions: maxWaits, requestedMinutes: maxMinutes },
  outcome: "incomplete", sessions: [], probes: [],
};

const inputId = (presentation) => presentation?.lines[presentation.activeInput?.line]?.id;
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const errorRecord = ({ name, message, stack }) => ({ name, message, stack });
const serialize = () => `${JSON.stringify(evidence, null, 2)}\n`;
const checkpoint = async () => {
  const partial = join(runRoot, "partial.json");
  await writeFile(`${partial}.tmp`, serialize());
  await rename(`${partial}.tmp`, partial);
};
const publish = async (path, contents = serialize()) => {
  await mkdir(dirname(path), { recursive: true });
  // Link an already written file so a previous capture cannot be overwritten.
  const stage = await mkdtemp(join(dirname(path), ".first-review-"));
  const file = join(stage, basename(path));
  try {
    await writeFile(file, contents);
    await link(file, path);
  } finally {
    await rm(stage, { recursive: true });
  }
};

function rawStatus(text) {
  return {
    mode: text.match(/\bMode:\s+(.+?)(?=\s{2,}|\s*$)/m)?.[1] ?? null,
    location: text.match(/\bLocation:\s+(.+?)(?=\s{2,}|\s*$)/m)?.[1] ?? null,
    time: text.match(/\bTime:\s+(\d+:\d+[ap]m)/i)?.[1] ?? null,
    date: text.match(/\bDate:\s+(\d+\/\d+\/\d+)/)?.[1] ?? null,
    chapterHeading: text.match(/\*\s*PART\s+([IV]+)\s*\*/i)?.[1] ?? null,
  };
}

function minuteDelta(before, after) {
  const toMinutes = (clock) => {
    const [, hour, minute, meridiem] = clock.match(/^(\d+):(\d+)(am|pm)$/i);
    return Number(hour) % 12 * 60 + Number(minute) + (meridiem.toLowerCase() === "pm" ? 720 : 0);
  };
  return before && after ? (toMinutes(after) - toMinutes(before) + 1440) % 1440 : null;
}

async function captureReview(session, { page, player, form, send, currentInputId }) {
  if (session.kind === "full") {
    const expected = [...transit.sessions.find(({ controls }) => controls === session.controls).submittedCommands];
    expected[6] = session.submittedCommands[6]; // The security decoder is read live.
    if (!session.recordTransit) {
      expected[129] = "WAIT FOR 1 MINUTE";
      expected.splice(132, 1);
    }
    assert.deepEqual(session.submittedCommands, expected, "The live Transit request sequence diverged from the accepted route.");
    assert.equal(session.submissions.length, session.recordTransit ? 136 : 135);
    assert.equal(session.observations.at(-1).status.location, "Kennedy Park");
    assert.equal(session.observations.at(-1).status.mode, "Simulation Mode");
  }

  const started = performance.now();
  const review = {
    startInputId: currentInputId, prefixStatus: session.observations.at(-1)?.status ?? null,
    steps: [], events: [], waits: [], endpoint: null, result: "incomplete",
  };
  session.review = review;
  const iframe = page.locator(playerSelector);

  await page.evaluate((selector) => {
    const playerWindow = document.querySelector(selector).contentWindow;
    window.firstReviewReports = [];
    window.addEventListener("message", (event) => {
      if (event.origin !== location.origin || event.source !== playerWindow || event.data?.channel !== "amfv:bridge") return;
      if (event.data.type === "transcript" || event.data.type === "busy") window.firstReviewReports.push(event.data);
    });
  }, playerSelector);

  await player.evaluate(() => {
    const ids = new WeakMap();
    let nextId = 0;
    const idFor = (element) => {
      if (!element) return null;
      if (!ids.has(element)) ids.set(element, ++nextId);
      return ids.get(element);
    };
    const mutations = [];
    const nativeKeys = [];
    const collect = (node, selector) => node instanceof Element
      ? [...(node.matches(selector) ? [node] : []), ...node.querySelectorAll(selector)].map(idFor) : [];
    new MutationObserver((records) => {
      const selectors = [".GridWindow", ".GridLine", ".BufferWindow", ".BufferWindowInner", ".BufferLine"];
      for (const { addedNodes, removedNodes, target, type } of records) {
        if (type !== "childList" || !(target instanceof Element)) continue;
        for (const selector of selectors) {
          const removed = [...removedNodes].flatMap((node) => collect(node, selector));
          const added = [...addedNodes].flatMap((node) => collect(node, selector));
          if (removed.length || added.length) mutations.push({ selector, removed, added });
        }
      }
    }).observe(document.querySelector("#windowport"), { childList: true, subtree: true });
    document.addEventListener("keydown", (event) => {
      if (!event.target.matches?.("#windowport .Input") || !event.isTrusted) return;
      const { key, code, repeat, isTrusted } = event;
      nativeKeys.push({ key, code, repeat, isTrusted, target: idFor(event.target) });
    }, true);
    window.readFirstReviewWindow = () => {
      const presentation = window.AMFVPresentationBridge.extract(document, getComputedStyle);
      const grids = [...document.querySelectorAll("#windowport .GridWindow")].map((grid) => ({
        id: idFor(grid), rows: [...grid.querySelectorAll(".GridLine")].map((line) => ({
          id: idFor(line), text: line.textContent.replace(/\u00a0/g, " "),
        })),
      }));
      const buffer = document.querySelector("#windowport .BufferWindow");
      const inner = buffer?.querySelector(":scope > .BufferWindowInner");
      const host = buffer?.querySelector(":scope > #amfv-localized-presentation-host");
      const input = [...document.querySelectorAll("#windowport .Input")].findLast((element) => {
        const style = getComputedStyle(element);
        return !element.disabled && style.display !== "none" && style.visibility !== "hidden";
      });
      const activeLine = presentation.lines[presentation.activeInput?.line];
      return {
        inputId: activeLine?.id ?? null,
        input: input ? { node: idFor(input), classes: [...input.classList], maxLength: input.maxLength,
          focused: document.activeElement === input, prompt: activeLine?.text ?? null } : null,
        statusText: grids.flatMap(({ rows }) => rows.map(({ text }) => text)).join("\n"),
        grids, buffer: { id: idFor(buffer), inner: idFor(inner), host: idFor(host), mode: document.documentElement.dataset.amfvPresentationMode ?? "canonical",
          inert: inner?.hasAttribute("inert") ?? false, hostHidden: host?.hidden ?? null, lines: inner?.querySelectorAll(".BufferLine").length ?? 0 },
        mutations: mutations.splice(0), nativeKeys: nativeKeys.splice(0),
      };
    };
  });

  const readLive = () => player.evaluate(() => window.readFirstReviewWindow());
  const reportCount = () => page.evaluate(() => window.firstReviewReports.length);
  const observe = async (offset, previousId, sameId = false) => {
    const handle = await page.waitForFunction(({ offset, previousId, sameId }) => {
      const reports = window.firstReviewReports.slice(offset);
      if (reports.some(({ type }) => type === "busy")) return { busy: true };
      const report = reports.at(-1);
      const p = report?.presentation;
      const id = p?.lines[p.activeInput?.line]?.id;
      return report?.acceptsInput && id && (sameId ? id === previousId : id !== previousId)
        && { report, id, reportIndex: window.firstReviewReports.length - 1 };
    }, { offset, previousId, sameId });
    try {
      const next = await handle.jsonValue();
      assert.ok(!next.busy, "The bridge declined an attempted submission as busy.");
      const { report, id, reportIndex } = next;
      const live = await readLive();
      assert.equal(live.inputId, id, "Live input differs from the new bridge report.");
      const { inputKind, acceptsInput, presentation, statusText, gridText, recentText } = report;
      assert.equal(inputKind, presentation.activeInput.kind);
      assert.equal(presentation.activeInput.line, presentation.terminalLine);
      assert.equal(presentation.terminalLine, presentation.lines.length - 1);
      assert.ok(live.input);
      assert.equal(inputKind, live.input.maxLength === 1 && !live.input.classes.includes("LineInput") ? "char" : "line");
      return { inputId: id, inputKind, acceptsInput, presentation, bridgeStatusText: statusText, gridText, recentText,
        reportIndex, statusText: live.statusText, status: rawStatus(live.statusText), live };
    } finally {
      await handle.dispose();
    }
  };
  await iframe.evaluate((element) => {
    element.contentWindow.postMessage({ channel: "amfv:bridge", type: "request-state" }, location.origin);
  });
  let current = await observe(0, currentInputId, true);
  review.startup = current;
  let part = session.startup.before.statusText.match(/\*\s*PART\s+(I)\s*\*/i)?.[1] ?? null;
  const endpoint = () => ({ inputId: current.inputId, inputKind: current.inputKind, mode: current.status.mode, part,
    rawMode: current.status.mode, rawChapter: current.status.chapterHeading });
  const note = (kind, step) => review.events.push({ kind, step: review.steps.indexOf(step), inputId: step.observation.inputId });

  const submit = async (kind, value) => {
    assert.equal(current.inputKind, kind, `Refusing ${kind} submission at ${current.inputKind} input ${current.inputId}.`);
    const live = await readLive();
    assert.equal(live.inputId, current.inputId, "The expected native input has changed.");
    const request = { kind, value, method: kind === "line" ? "form" : "native-key", inputId: current.inputId,
      ...(kind === "char" ? { key: "Space", nativeInput: live.input } : {}) };
    review.pending = request;
    await checkpoint();
    const offset = await reportCount();
    if (kind === "line") {
      await form.fill(value);
      await send.click();
    } else {
      assert.match(live.input.prompt, prompt);
      await player.locator(".Input:not([disabled])").press("Space");
    }
    const next = await observe(offset, current.inputId);
    const lines = next.presentation.lines;
    const echoIndex = kind === "line" ? lines.findIndex(({ id }) => id === current.inputId) : -1;
    if (kind === "line") assert.equal(lines[echoIndex]?.text, `>${value}`, "No matching native command echo at the submitted input ID.");
    assert.match(lines.at(-1).text, next.inputKind === "char" ? prompt : /^>$/);
    const seen = new Set(current.presentation.lines.map(({ id }) => id));
    const firstNew = lines.findIndex(({ id }) => !seen.has(id));
    assert.ok(firstNew >= 0, "No new canonical line was observed after the input.");
    const start = echoIndex >= 0 ? echoIndex : firstNew;
    // Preserve the full rolling report around character transitions, where
    // history and clear boundaries must be reconstructible. Ordinary reports
    // retain the current response and echo with rebased line indices.
    const p = next.presentation;
    const observation = kind === "char" || next.inputKind === "char" ? next : {
      ...next,
      presentation: { ...p, lines: lines.slice(start), terminalLine: p.terminalLine - start,
        activeInput: { ...p.activeInput, line: p.activeInput.line - start } },
    };
    const step = { request, observation, echo: lines[echoIndex] ?? null, response: lines.slice(echoIndex >= 0 ? echoIndex + 1 : firstNew) };
    review.steps.push(step);
    delete review.pending;

    const text = step.response.map((line) => line.text).join("\n");
    // These gates use new canonical output on this request. Retained buffer
    // text and wrapper progress cannot advance the capture.
    if (/Aborting to Communications Mode\./i.test(text)) note("aborted", step);
    if (/A message begins coming over the message line: .+We're about to start reviewing your recordings now\. I'll let you know what the experts think\. Talk to you soon\."/.test(text)) {
      note("review-started", step);
    }
    if (/A message begins coming over the message line: "PRISM, this is Perelman\. Please come to my office, uh, activate the communication port there, uh, well, you know what I'm trying to say\. As soon as possible, please\."/.test(text)) {
      note("invited", step);
    }
    if (/An excellent job, PRISM\. We just finished viewing your recordings/.test(text)) note("success", step);
    if (/there's one omission/.test(text)) note("one-omission", step);
    if (/you didn't record (?:any|some) of the events the experts asked you for/.test(text)) note("many-omissions", step);
    if (/Deep into that darkness peering,/.test(text)) note("part-ii-quote", step);
    if (value === waitCommand) {
      review.waits.push({ step: review.steps.length - 1, requestedMinutes: waitMinutes,
        observedClockMinutes: next.status.chapterHeading || next.inputKind === "char" ? null : minuteDelta(current.status.time, next.status.time),
        continuedIntoCharacterInput: next.inputKind === "char", timePasses: /Time passes\.\.\./.test(text) });
    }
    part = next.status.chapterHeading ?? part;
    current = next;
    review.endpoint = endpoint();
    await checkpoint();
    if (kind === "char") {
      assert.deepEqual(next.live.nativeKeys.map(({ key, code, repeat, isTrusted, target }) => [key, code, repeat, isTrusted, target]),
        [[" ", "Space", false, true, live.input.node]]);
    }
    console.log(`  ${session.kind}/${session.controls} ${kind === "char" ? "Space" : value} → ${next.inputKind} ${next.inputId}`);
    return text;
  };

  const has = (kind) => review.events.some((event) => event.kind === kind);
  const wait = async () => {
    assert.ok(review.waits.length < maxWaits && (review.waits.length + 1) * waitMinutes <= maxMinutes, "Review WAIT budget exhausted.");
    return submit("line", waitCommand);
  };

  try {
    const abort = await submit("line", "ABORT");
    if (session.kind === "pre-simulation-abort") {
      assert.match(abort, /Not currently simulating\./i);
      assert.equal(current.inputKind, "line");
      review.result = "abort-refused";
      return;
    }
    assert.ok(has("aborted") && abort.includes("  -- SIMULATION TERMINATED --"), "ABORT did not end the Simulation.");
    assert.deepEqual([current.inputKind, current.status.mode, part], ["line", "Communications Mode", "I"]);
    while (!has("invited")) {
      const text = await wait();
      assert.doesNotMatch(text, /disconnect|no longer connected/i);
    }
    const invitation = review.events.find(({ kind }) => kind === "invited");
    assert.ok(review.events.some(({ kind, step }) => kind === "review-started" && step < invitation.step),
      "An invitation arrived without a preceding review-start message.");
    let text = await submit("line", "PEOF");
    assert.equal(current.status.location, "Dr. Perelman's Office");
    assert.ok(nonblankResponse(review.steps.at(-1)).includes("Dr. Perelman's Office"));
    while (!has("success") && !has("one-omission") && !has("many-omissions")) {
      assert.doesNotMatch(text, /disconnect|no longer connected/i);
      text = await wait();
    }

    const results = review.events.filter(({ kind }) => ["success", "one-omission", "many-omissions"].includes(kind));
    assert.equal(results.length, 1, "Expected exactly one new canonical evaluation.");
    if (session.kind === "many-missing") {
      assert.equal(results[0].kind, "many-omissions");
      assert.deepEqual([current.inputKind, current.status.mode, part], ["line", "Communications Mode", "I"]);
      review.result = "many-missing";
      return;
    }
    if (!session.recordTransit) {
      assert.equal(results[0].kind, "one-omission");
      assert.match(text, /Riding some form of public transportation\. Could you, ah, go back into Simulation Mode and make that one additional recording\?"/);
      assert.deepEqual([current.inputKind, current.status.mode, part], ["line", "Communications Mode", "I"]);
      review.result = "missing-transit";
      return;
    }
    if (results[0].kind !== "success") {
      review.result = "formal-success-not-observed";
      throw new Error("Candidate A reached the canonical evaluation without formal success.");
    }

    const success = nonblankResponse(review.steps.at(-1)).slice(-4);
    assert.equal(success.length, 4);
    assert.match(success[0], /An excellent job, PRISM\. We just finished viewing your recordings, and the experts were quite pleased\./);
    assert.match(success[1], /^"What's next for you, I wonder\?.+simulation possible\.$/);
    assert.match(success[2], /^"Well, I've got another meeting now, as usual\..+Perelman leaves\.$/);
    assert.match(success[3], prompt);
    assert.deepEqual([current.inputKind, current.status.mode, current.status.location, part],
      ["char", "Communications Mode", "Dr. Perelman's Office", "I"]);

    await submit("char", " ");
    assert.equal(current.inputKind, "char");
    assert.equal(current.status.chapterHeading, "II");
    const quotation = nonblankResponse(review.steps.at(-1));
    assert.match(quotation.at(-1), prompt);
    assert.deepEqual(quotation.slice(0, -1), quote);
    await submit("char", " ");
    assert.deepEqual([current.inputKind, current.status.mode, part], ["line", "Communications Mode", "II"]);
    assert.deepEqual(nonblankResponse(review.steps.at(-1)), communications);
    review.result = "success";
  } catch (error) {
    review.failure = errorRecord(error);
    review.lastBridgeMessages = await page.evaluate(() => window.firstReviewReports.slice(-4)).catch(() => []);
    throw error;
  } finally {
    review.elapsedMs = Math.round(performance.now() - started);
    const sent = review.steps.filter(({ request }) => request.kind === "line").map(({ request }) => request.value);
    if (!review.failure) {
      session.bridgeCommands = await player.evaluate(() => window.transitCaptureCommands);
      assert.deepEqual(session.bridgeCommands, [" ", ...session.submittedCommands, ...sent]);
    }
  }
}

async function captureControlled(browser, natural) {
  const observed = natural.sessions.find(({ review }) => review.result === "success");
  assert.ok(observed && natural.canonicalSha256 === expectedSha, "Controlled replay requires a real successful Release 79 capture.");
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  try {
    const frame = page.frameLocator(playerSelector);
    const inner = frame.locator("#windowport .BufferWindowInner");
    const host = frame.locator("#amfv-localized-presentation-host");
    const form = page.locator("#command-input");
    await page.addInitScript((selector) => {
      window.controlledReviewRequests = [];
      window.controlledReviewReports = [];
      window.addEventListener("message", (event) => {
        if (event.origin !== location.origin || event.data?.channel !== "amfv:bridge") return;
        if (window !== window.parent && event.source === window.parent && event.data.type === "command") {
          window.controlledReviewRequests.push(event.data.command);
        }
        if (event.source !== document.querySelector(selector)?.contentWindow || event.data.type !== "transcript") return;
        if (event.data.controlledReview) {
          window.controlledReviewReports.push({ kind: event.data.inputKind, id: event.data.presentation?.activeInput });
          return;
        }
        if (window.holdReviewReports) event.stopImmediatePropagation();
        else if (event.data.acceptsInput) window.realReviewReport = event.data;
      }, true);
    }, playerSelector);
    await page.goto(baseURL.href);
    await page.getByRole("dialog").getByRole("button", { name: /^Begin/ }).click();
    await page.getByTitle("Reading and play settings").click();
    await page.locator(".access-panel").getByRole("button", { name: "日本語" }).click();
    await expect(host.locator("blockquote cite")).toContainText("William Marsden");
    await expect(host.locator(".story-presentation-prompt")).toBeVisible();
    await expect(host.locator(".story-presentation-spacer").first()).toBeAttached();
    await expect(inner).toHaveAttribute("inert", "");
    await expect(frame.locator("#windowport .GridWindow")).toContainText("* PART I *");
    const opening = await host.ariaSnapshot();

    await page.getByRole("button", { name: /原作を始める/ }).click();
    await form.fill("LOOK");
    await page.locator(".command-deck").getByRole("button", { name: /送信/ }).click();
    await expect(host.locator(".story-presentation-command")).toHaveText(/LOOK/);
    await expect(host.locator(".story-presentation-list")).toHaveCount(2);
    const before = await host.ariaSnapshot();
    const real = await page.evaluate(() => {
      window.holdReviewReports = true;
      return window.realReviewReport;
    });
    assert.equal(real.inputKind, "line");

    const player = frame.locator("body");
    const readNative = () => player.evaluate(() => {
      const p = window.AMFVPresentationBridge.extract(document, getComputedStyle);
      const text = (selector) => document.querySelector(selector).textContent;
      return {
        inputId: p.lines[p.activeInput.line].id,
        grid: text("#windowport .GridWindow"),
        transcript: text("#windowport .BufferWindowInner"),
        requests: window.controlledReviewRequests,
        insideBuffer: document.querySelector("#amfv-localized-presentation-host").parentElement.matches("#windowport .BufferWindow"),
      };
    });
    // Bind the iframe's native postMessage, as in the Transit controlled
    // tests, so the wrapper sees the real iframe as the message source.
    await player.evaluate(() => {
      window.postControlledReview = window.parent.postMessage.bind(window.parent);
    });
    let sentReports = 0;
    const fromPlayer = async (report) => {
      await player.evaluate((_body, payload) => {
        window.postControlledReview({ ...payload, channel: "amfv:bridge", type: "transcript", controlledReview: true }, location.origin);
      }, report);
      await page.waitForFunction((count) => window.controlledReviewReports.length === count, ++sentReports);
    };
    const baseline = await readNative();
    assert.equal(baseline.inputId, inputId(real.presentation));
    assert.deepEqual(baseline.requests, [" ", "LOOK"]);
    assert.equal(baseline.insideBuffer, true);

    const checkpoints = [];
    for (const step of observed.review.steps.filter(({ observation }) => observation.inputKind === "char")) {
      const { presentation, inputId: id, inputKind, acceptsInput, bridgeStatusText: statusText, gridText, recentText } = step.observation;
      const report = { presentation, inputKind, acceptsInput, statusText, gridText, recentText,
        text: presentation.lines.map(({ text }) => text).join("\n") };
      for (const [testCase, payload] of [
        ["observed", report], ["duplicate", report], ["missing-presentation", { ...report, presentation: undefined }],
      ]) {
        await fromPlayer(payload);
        await expect(page.locator(".character-prompt .continue-button")).toBeVisible();
        await expect(form).toHaveCount(0);
        await expect(host).toBeHidden();
        await expect(inner).not.toHaveAttribute("inert", "");
        await expect(inner).not.toHaveAttribute("aria-hidden", "true");
        assert.deepEqual(await readNative(), baseline);
        checkpoints.push({ testCase, reportInputId: id, nativeInputId: baseline.inputId, owner: "canonical" });
      }
      await fromPlayer(real);
      await expect(form).toBeEnabled();
      await expect(inner).toHaveAttribute("inert", "");
      await expect(host.locator(".story-presentation-command")).toHaveCount(1);
      assert.equal(await host.ariaSnapshot(), before);
      assert.deepEqual(await readNative(), baseline);
    }
    return { provenance: "Controlled replay of character reports in a separate LOOK session. The canonical VM stays at the same LOOK line.",
      sourceRunId: natural.runId, chromium: browser.version(), opening, lookBefore: before,
      lookAfter: await host.ariaSnapshot(), baseline: { inputId: baseline.inputId, requests: baseline.requests }, checkpoints };
  } catch (error) {
    evidence.controlledDiagnostics = await page.evaluate(() => ({
      reports: window.controlledReviewReports,
      controls: document.querySelector(".command-deck")?.innerText,
      system: document.querySelector(".system-state")?.innerText,
    })).catch(() => null);
    throw error;
  } finally {
    await context.close();
  }
}

let browser;
try {
  await checkpoint();
  evidence.canonicalSha256 = sha256(await readFile(new URL(`../public${storyPath}`, import.meta.url)));
  assert.equal(evidence.canonicalSha256, expectedSha, "Canonical story checksum changed.");
  const story = await fetch(new URL(storyPath, baseURL), { signal: AbortSignal.timeout(15_000) });
  assert.ok(story.ok, `Production story fetch failed: ${story.status}`);
  assert.equal(sha256(Buffer.from(await story.arrayBuffer())), expectedSha, "Served story checksum differs.");
  browser = await chromium.launch();
  evidence.chromium = browser.version();
  if (values["controlled-input"]) {
    const natural = JSON.parse(await readFile(values["controlled-input"], "utf8"));
    const result = await captureControlled(browser, natural);
    await publish(output, `${JSON.stringify(result, null, 2)}\n`);
    console.log(`Wrote controlled structure evidence to ${output}`);
  } else {
    await captureNatural(browser);
  }
} catch (error) {
  evidence.outcome = "incomplete";
  evidence.failure = errorRecord(error);
  evidence.finishedAt = new Date().toISOString();
  await checkpoint();
  await publish(failureOutput);
  console.error(`Capture stopped: ${error.message}\nEvidence: ${failureOutput}`);
  process.exitCode = 1;
} finally {
  await browser?.close();
}

async function captureNatural(browser) {
  for (const [kind, controls, recordTransit] of [
    ["pre-simulation-abort", "form", false], ["many-missing", "form", false],
    ["full", "form", true], ["full", "mixed", true], ["full", "mixed", false],
  ]) {
    const session = { id: randomUUID(), kind, controls, recordTransit, viewport, startedAt: new Date().toISOString(),
      submittedCommands: [], submissions: [], observations: [], warnings: [], checkpoints: {}, surfaceAudit: [] };
    (kind === "full" ? evidence.sessions : evidence.probes).push(session);
    await captureTransitPrefix(browser, session, { baseURL, checkpoint, captureTail: (live) => captureReview(session, live) });
    await checkpoint();
  }
  evidence.outcome = "adoption-pending";
  evidence.finishedAt = new Date().toISOString();
  await publish(output);
  console.log(`Wrote first review evidence to ${output}`);
}
