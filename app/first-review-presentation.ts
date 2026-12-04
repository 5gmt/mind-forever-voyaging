import { localizeFirstReviewLeaf, localizeStoryContent, localizeStoryLeaves, type Locale } from "./localization.ts";
import type { BridgePresentation, StoryPresentationBlock } from "./story-presentation.ts";

export type FirstReviewKind = "aborted" | "review-started" | "invited" | "office-arrived"
  | "success" | "missing-transit" | "part-ii-quote" | "part-ii-line";
export type FirstReviewCharStage = "success" | "part-ii-quote";
export type FirstReviewInput = { session: number; id: string; kind: "line" | "char" };
export type FirstReviewSignature = {
  inputClasses: readonly string[];
  lines: readonly Pick<BridgePresentation["lines"][number], "id" | "text" | "classes" | "runs">[];
  status: { mode: string | null; location: string | null; chapter: "I" | "II" | null; rawText?: string };
};
export type FirstReviewHistoryScope = {
  kind: FirstReviewKind;
  input: FirstReviewInput;
  previousInput: FirstReviewInput;
  signature: FirstReviewSignature;
};
export type FirstReviewProjection = { scope: FirstReviewHistoryScope; blocks: StoryPresentationBlock[] };
export type FirstReviewCharTarget = {
  document: Document;
  input: FirstReviewInput & { kind: "char" };
  stage: FirstReviewCharStage;
  signature: FirstReviewSignature;
};

export type LiveReviewFrame = { presentation: BridgePresentation; statusText: string };
type FirstReviewBridge = {
  read: () => LiveReviewFrame;
  sendSpace: (document: Document, id: string, check: (frame: LiveReviewFrame, reserve: boolean) => boolean) => boolean;
  sendLine: (document: Document, id: string, command: string, check: (frame: LiveReviewFrame, reserve: boolean) => boolean) => boolean;
};

const prompt = "[Hit any key to continue.]";
const wait = "WAIT FOR 5 MINUTES";
const quote = [
  '"Deep into that darkness peering,',
  "long I stood there, wondering, fearing,",
  "Doubting, dreaming dreams no mortal",
  'ever dared to dream before."',
  "-- Edgar Allan Poe",
];
const communications = "You have entered Communications Mode. The following locations are equipped with communication outlets:";
const outlets = [
  ["PPCC", "   PRISM Project Control Center (PPCC)"],
  ["RCRO", "    Research Center Rooftop (RCRO)"],
  ["PEOF", "    Dr. Perelman's Office (PEOF)"],
  ["PCAF", "    PRISM Facility Cafeteria (PCAF)"],
  ["MACO", "    Maintenance Core (MACO)"],
  ["WNNF", "    World News Network Feed (WNNF)"],
];
const outletInstruction = "To activate a specific outlet, submit the associated code.";
const clean = (text: string) => text.replace(/\s+/g, " ").trim();
const fold = (text: string | null) => text === null ? null : clean(text).toLowerCase();
const blank = (line: FirstReviewSignature["lines"][number]) => line.classes.includes("BlankPara") && !clean(line.text);
const isCommunications = (status: FirstReviewSignature["status"]) =>
  fold(status.mode) === "communications mode" && status.chapter === null;

export const sameFirstReviewInput = (a: FirstReviewInput, b: FirstReviewInput) =>
  a.session === b.session && a.id === b.id && a.kind === b.kind;

export const sameFirstReviewCharTarget = (a: FirstReviewCharTarget | undefined, b: FirstReviewCharTarget) =>
  a !== undefined && a.document === b.document && a.stage === b.stage && sameFirstReviewInput(a.input, b.input);

function isQuoteStatus(status: FirstReviewSignature["status"]) {
  if (status.mode !== null || status.location !== null) return false;
  // The controlled R2 scope has only parsed status and still requires the full heading.
  if (status.rawText === undefined) return status.chapter === "II";
  const grid = clean(status.rawText).toUpperCase();
  const heading = "* PART II *";
  return heading.startsWith(grid) && status.chapter === (grid === heading ? "II" : null);
}

function sameStatus(a: FirstReviewSignature["status"], b: FirstReviewSignature["status"], stage?: FirstReviewKind | "first-2041") {
  if (stage === "part-ii-quote") {
    return isQuoteStatus(a) && isQuoteStatus(b)
      && ((a.rawText !== undefined && b.rawText !== undefined) || a.chapter === b.chapter);
  }
  return a.chapter === b.chapter && fold(a.mode) === fold(b.mode) && fold(a.location) === fold(b.location);
}

const lineSignature = ({ id, text, classes, runs }: FirstReviewSignature["lines"][number]) =>
  [id, text, classes, runs.map((run) => [run.tag, run.text, run.classes])];
const bodySignature = (signature: Omit<FirstReviewSignature, "status">) =>
  JSON.stringify([signature.inputClasses, signature.lines.map(lineSignature)]);

export function sameDocumentPresentation(report: BridgePresentation | null, live: BridgePresentation) {
  const a = report?.activeInput;
  const b = live.activeInput;
  return Boolean(report?.version === 3 && a && b && a.line === report.terminalLine && b.line === live.terminalLine
    && a.kind === b.kind && report.lines[report.terminalLine]?.id
    && bodySignature({ inputClasses: a.classes, lines: report.lines }) === bodySignature({ inputClasses: b.classes, lines: live.lines }));
}

export const sameFirstReviewScope = (a: FirstReviewHistoryScope, b: FirstReviewHistoryScope) =>
  a.kind === b.kind && sameFirstReviewInput(a.input, b.input) && sameFirstReviewInput(a.previousInput, b.previousInput)
  && sameStatus(a.signature.status, b.signature.status, a.kind) && bodySignature(a.signature) === bodySignature(b.signature);

export function readFirstReviewStatus(statusText: string): FirstReviewSignature["status"] | null {
  const modes = [...statusText.matchAll(/\bMode:\s*([^\n]*?)(?=\s+Time:|\s+Location:|\n|$)/gi)];
  const locations = [...statusText.matchAll(/\bLocation:\s*([^\n]*?)(?=\s+Date:|\n|$)/gi)];
  const headings = [...statusText.matchAll(/\*\s*PART\s+([IVX]+)\s*\*/gi)];
  const chapter = headings[0]?.[1].toUpperCase() ?? null;
  const dates = [...statusText.matchAll(/\bDate:/gi)];
  if (modes.length > 1 || locations.length > 1 || headings.length > 1 || dates.length > 1 || (chapter !== null && chapter !== "I" && chapter !== "II")) return null;
  return { mode: modes[0] ? clean(modes[0][1]) : null, location: locations[0] ? clean(locations[0][1]) : null, chapter, rawText: statusText };
}

export function firstReviewYear(statusText: string) {
  return /\bDate:\s*\d+\/\d+\/(\d{4})\b/i.exec(statusText)?.[1];
}

// Locate the unchanged suffix by terminal identity, independent of the rolling prefix and geometry.
function signedSuffix(presentation: BridgePresentation, input: FirstReviewInput, signature: FirstReviewSignature) {
  const { activeInput, lines, terminalLine, version } = presentation;
  const start = terminalLine + 1 - signature.lines.length;
  if (version !== 3 || start < 0 || start > terminalLine || terminalLine !== lines.length - 1
    || activeInput?.line !== terminalLine || activeInput.kind !== input.kind || lines[terminalLine]?.id !== input.id
    || !activeInput.classes.includes("Input") || activeInput.classes.includes("LineInput") !== (input.kind === "line")) return null;
  const suffix = lines.slice(start);
  const ids = new Set(suffix.map(({ id }) => id));
  if (ids.has(undefined) || ids.has("") || ids.size !== suffix.length || lines.slice(0, start).some(({ id }) => ids.has(id))) return null;
  if (bodySignature({ inputClasses: activeInput.classes, lines: suffix }) !== bodySignature(signature)) return null;
  return { start, lines: suffix };
}

function validPredecessor({ input, previousInput }: FirstReviewHistoryScope, kind: FirstReviewInput["kind"]) {
  return previousInput.session === input.session && previousInput.id !== input.id && previousInput.kind === kind;
}

function englishBlock(kind: StoryPresentationBlock["kind"], text: string, sourceLines: number[]): StoryPresentationBlock {
  return { kind, text, canonicalText: text, sourceLines };
}

function paragraph(line: BridgePresentation["lines"][number], index: number): StoryPresentationBlock {
  if (blank(line)) return { kind: "spacer", text: "", sourceLines: [index] };
  const heading = line.runs.some(({ classes }) => classes.some((name) => /Style_(?:header|subheader)/i.test(name)));
  return englishBlock(heading ? "title" : "prose", line.text, [index]);
}

export function projectFirstReview(
  presentation: BridgePresentation,
  scope: FirstReviewHistoryScope,
  locale: Locale,
): FirstReviewProjection | null {
  const { input, kind, signature } = scope;
  if (input.kind !== "char" || (kind !== "success" && kind !== "part-ii-quote")) return null;
  const suffix = signedSuffix(presentation, input, signature);
  if (!suffix || clean(suffix.lines.at(-1)!.text) !== prompt) return null;
  const { lines, start } = suffix;
  const end = lines.length - 1;
  const blocks = lines.map((line, index) => paragraph(line, start + index));
  blocks[end] = englishBlock("prompt", lines[end].text, [start + end]);
  if (kind === "success") {
    const echo = lines[0];
    const response = lines.slice(1, end);
    const evaluation = response.findIndex(({ text }) => text.includes("An excellent job, PRISM. We just finished viewing your recordings, and the experts were quite pleased."));
    const nextParagraph = response.findIndex(({ text }) => text.startsWith('"What\'s next for you, I wonder?'));
    const closing = response.findIndex(({ text }) => text.startsWith('"Well, I\'ve got another meeting now, as usual.')
      && clean(text).endsWith("Perelman leaves."));
    if (!validPredecessor(scope, "line") || !isCommunications(signature.status)
      || fold(signature.status.location) !== "dr. perelman's office" || echo.id !== scope.previousInput.id
      || clean(echo.text).toUpperCase() !== `>${wait}`
      || !echo.runs.some(({ classes, text }) => classes.includes("Style_input") && clean(text).toUpperCase() === wait)
      || evaluation < 0 || evaluation >= nextParagraph || nextParagraph >= closing
      || !response.slice(evaluation + 1, nextParagraph).some(blank) || !response.slice(nextParagraph + 1, closing).some(blank)
      || !blank(lines[end - 1]) || response.some(({ text }) => /^>/.test(clean(text)))) return null;
    blocks[0] = englishBlock("command", echo.text.slice(1), [start]);
  } else {
    const firstVerse = lines.findIndex((line) => !blank(line));
    const attribution = firstVerse + quote.length - 1;
    if (!validPredecessor(scope, "char") || !isQuoteStatus(signature.status) || firstVerse < 1
      || quote.some((text, index) => clean(lines[firstVerse + index]?.text ?? "") !== text)
      || attribution >= end - 1 || !lines.slice(attribution + 1, end).every(blank)) return null;
    const rawVerse = lines.slice(firstVerse, attribution).map(({ text }) => text);
    const verse = rawVerse.map((line) => localizeFirstReviewLeaf(locale, kind, line));
    const rawAttribution = lines[attribution].text;
    const localizedAttribution = localizeFirstReviewLeaf(locale, kind, rawAttribution);
    const translated = localizedAttribution !== rawAttribution && verse.every((line, index) => line !== rawVerse[index]);
    const sourceLines = quote.map((_, index) => start + firstVerse + index);
    blocks.splice(firstVerse, quote.length, {
      ...englishBlock("quote", rawVerse.join("\n"), sourceLines),
      text: (translated ? verse : rawVerse).join("\n"),
      attribution: (translated ? localizedAttribution : rawAttribution).trim(),
      canonicalAttribution: rawAttribution.trim(),
    });
  }
  return { scope, blocks: blocks.map((block) => block.kind === "command" || block.kind === "quote"
    ? block : { ...block, text: localizeFirstReviewLeaf(locale, kind, block.text) }) };
}

export function firstReviewFrameMatches(
  frame: LiveReviewFrame,
  scope: Pick<FirstReviewHistoryScope, "input" | "signature"> & { kind?: FirstReviewKind },
  stage: FirstReviewKind | "first-2041" | undefined = scope.kind,
) {
  const status = readFirstReviewStatus(frame.statusText);
  return status !== null && sameStatus(status, scope.signature.status, stage)
    && Boolean(signedSuffix(frame.presentation, scope.input, scope.signature));
}

export function projectFirstReviewLine(presentation: BridgePresentation, scope: FirstReviewHistoryScope, locale: Locale = "en"): StoryPresentationBlock[] | null {
  const { kind, input, signature } = scope;
  if (input.kind !== "line" || kind === "success" || kind === "part-ii-quote" || !isCommunications(signature.status)
    || !validPredecessor(scope, kind === "part-ii-line" ? "char" : "line")) return null;
  const suffix = signedSuffix(presentation, input, signature);
  if (!suffix) return null;
  const { lines, start } = suffix;
  const end = lines.length - 1;
  if (clean(lines[end].text) !== ">") return null;
  if (kind !== "part-ii-line") {
    const echo = lines[0];
    if (echo.id !== scope.previousInput.id || !/^>\S/.test(clean(echo.text))
      || !echo.runs.some(({ classes }) => classes.includes("Style_input"))) return null;
    const response = lines.slice(1, end).map((line, index) => {
      const block = paragraph(line, start + index + 1);
      return { ...block, kind: kind === "office-arrived" && line.text === "Dr. Perelman's Office" ? "title" as const : block.kind,
        text: block.kind === "spacer" ? "" : localizeFirstReviewLeaf(locale, kind, line.text) };
    });
    return [englishBlock("command", echo.text.slice(1), [start]), ...response];
  }
  const list = lines.slice(1, 1 + outlets.length);
  if (lines[0].text !== communications || list.length !== outlets.length
    || list.some(({ text }, index) => !text.trimEnd().endsWith(`(${outlets[index][0]})`))
    || lines[1 + outlets.length]?.text !== outletInstruction
    || !lines.slice(2 + outlets.length, end).every(blank) || end <= 1 + outlets.length) return null;
  const canonicalItems = list.map(({ text }) => text);
  const items = localizeStoryLeaves("part1.initial.outlets", canonicalItems, locale)
    .map((item, index) => canonicalItems[index] === outlets[index][1] ? item : canonicalItems[index]);
  const [instruction] = localizeStoryLeaves("part1.initial.outlets", [outletInstruction], locale);
  return [
    { ...paragraph(lines[0], start), text: localizeStoryContent("part1.initial.communications", lines[0].text, locale) },
    { ...englishBlock("list", canonicalItems.join("\n"), list.map((_, index) => start + index + 1)), items, canonicalItems, text: items.join("\n") },
    { ...paragraph(lines[1 + list.length], start + 1 + list.length), text: instruction },
    ...lines.slice(2 + list.length, end).map((line, index) => paragraph(line, start + 2 + list.length + index)),
  ];
}

function bridgeFor(document: Document | null) {
  return (document?.defaultView as (Window & { AMFVFirstReviewBridge?: FirstReviewBridge }) | null)?.AMFVFirstReviewBridge;
}

export function readLiveFirstReview(document: Document | null) {
  return bridgeFor(document)?.read() ?? null;
}

export function sendFirstReviewLine(
  iframe: HTMLIFrameElement,
  target: { document: Document; input: FirstReviewInput; signature: FirstReviewSignature },
  command: string,
  check: (frame: LiveReviewFrame, reserve: boolean) => boolean,
) {
  if (!iframe.isConnected || iframe.contentDocument !== target.document || target.input.kind !== "line") return false;
  return bridgeFor(target.document)?.sendLine(target.document, target.input.id, command, (frame, reserve) =>
    iframe.isConnected && iframe.contentDocument === target.document && firstReviewFrameMatches(frame, target) && check(frame, reserve)) ?? false;
}

// Host reparenting and React renders do not create new native targets.
const consumed = new WeakMap<Document, Set<string>>();
const consumptionKey = ({ session, id }: FirstReviewInput) => `${session}:${id}`;

export function firstReviewSpaceConsumed(target: FirstReviewCharTarget) {
  return consumed.get(target.document)?.has(consumptionKey(target.input)) ?? false;
}

export function sendFirstReviewSpace(
  iframe: HTMLIFrameElement,
  target: FirstReviewCharTarget,
  isCurrent: () => boolean,
): "sent" | "already-consumed" | "unavailable" {
  if (iframe.contentDocument !== target.document || !iframe.isConnected
    || (target.stage === "part-ii-quote" ? !isQuoteStatus(target.signature.status)
      : target.signature.status.chapter !== null)) return "unavailable";
  if (firstReviewSpaceConsumed(target)) return "already-consumed";
  const sent = bridgeFor(target.document)?.sendSpace(target.document, target.input.id, (frame, reserve) => {
    if (!isCurrent() || iframe.contentDocument !== target.document || !iframe.isConnected || firstReviewSpaceConsumed(target)
      || !firstReviewFrameMatches(frame, target, target.stage)) return false;
    if (!reserve) return true;
    const reservations = consumed.get(target.document) ?? new Set<string>();
    reservations.add(consumptionKey(target.input));
    consumed.set(target.document, reservations);
    return true;
  });
  return sent ? "sent" : "unavailable";
}
