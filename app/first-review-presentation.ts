import type { Locale } from "./localization.ts";
import type { BridgePresentation, StoryPresentationBlock } from "./story-presentation.ts";

export type FirstReviewKind = "aborted" | "review-started" | "invited" | "office-arrived"
  | "success" | "missing-transit" | "part-ii-quote" | "part-ii-line";
export type FirstReviewCharStage = "success" | "part-ii-quote";
export type FirstReviewInput = { session: number; id: string; kind: "line" | "char" };
export type FirstReviewSignature = {
  inputClasses: readonly string[];
  lines: readonly Pick<BridgePresentation["lines"][number], "id" | "text" | "classes" | "runs">[];
  status: { mode: string | null; location: string | null; chapter: "I" | "II" | null };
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

type LiveReviewFrame = { presentation: BridgePresentation; statusText: string };
type FirstReviewBridge = {
  read: () => LiveReviewFrame;
  sendSpace: (document: Document, id: string, check: (frame: LiveReviewFrame, reserve: boolean) => boolean) => boolean;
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
const outletCodes = ["PPCC", "RCRO", "PEOF", "PCAF", "MACO", "WNNF"];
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

const sameStatus = (a: FirstReviewSignature["status"], b: FirstReviewSignature["status"]) =>
  a.chapter === b.chapter && fold(a.mode) === fold(b.mode) && fold(a.location) === fold(b.location);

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
  && sameStatus(a.signature.status, b.signature.status) && bodySignature(a.signature) === bodySignature(b.signature);

export function firstReviewStatusMatches(statusText: string, status: FirstReviewSignature["status"]) {
  const mode = /\bMode:\s*([^\n]*?)(?=\s+Time:|\s+Location:|\n|$)/i.exec(statusText)?.[1] ?? null;
  const location = /\bLocation:\s*([^\n]*?)(?=\s+Date:|\n|$)/i.exec(statusText)?.[1] ?? null;
  const headings = [...statusText.matchAll(/\*\s*PART\s+([IVX]+)\s*\*/gi)];
  const chapter = headings[0]?.[1].toUpperCase() ?? null;
  if (headings.length > 1 || (chapter !== null && chapter !== "I" && chapter !== "II")) return false;
  return sameStatus({ mode, location, chapter }, status);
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
  // R2 uses the observed English in both locales. R4 connects the approved leaves here.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- signature shared with R4
  _locale: Locale,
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
    if (!validPredecessor(scope, "char") || signature.status.chapter !== "II"
      || signature.status.mode !== null || signature.status.location !== null || firstVerse < 1
      || quote.some((text, index) => clean(lines[firstVerse + index]?.text ?? "") !== text)
      || attribution >= end - 1 || !lines.slice(attribution + 1, end).every(blank)) return null;
    const text = lines.slice(firstVerse, attribution).map((line) => line.text).join("\n");
    const sourceLines = quote.map((_, index) => start + firstVerse + index);
    blocks.splice(firstVerse, quote.length, { ...englishBlock("quote", text, sourceLines), attribution: lines[attribution].text.trim() });
  }
  return { scope, blocks };
}

export function firstReviewFrameMatches(frame: LiveReviewFrame, scope: FirstReviewHistoryScope) {
  return firstReviewStatusMatches(frame.statusText, scope.signature.status)
    && Boolean(signedSuffix(frame.presentation, scope.input, scope.signature));
}

export function projectFirstReviewLine(presentation: BridgePresentation, scope: FirstReviewHistoryScope): StoryPresentationBlock[] | null {
  if (scope.kind !== "part-ii-line" || scope.input.kind !== "line" || !isCommunications(scope.signature.status)
    || !validPredecessor(scope, "char")) return null;
  const suffix = signedSuffix(presentation, scope.input, scope.signature);
  if (!suffix) return null;
  const { lines, start } = suffix;
  const end = lines.length - 1;
  const list = lines.slice(1, 1 + outletCodes.length);
  if (lines[0].text !== communications || list.length !== outletCodes.length
    || list.some(({ text }, index) => !text.trimEnd().endsWith(`(${outletCodes[index]})`))
    || lines[1 + outletCodes.length]?.text !== outletInstruction || clean(lines[end].text) !== ">"
    || !lines.slice(2 + outletCodes.length, end).every(blank) || end <= 1 + outletCodes.length) return null;
  const items = list.map(({ text }) => text);
  return [
    paragraph(lines[0], start),
    { ...englishBlock("list", items.join("\n"), list.map((_, index) => start + index + 1)), items, canonicalItems: items },
    ...lines.slice(1 + outletCodes.length, end).map((line, index) => paragraph(line, start + 1 + outletCodes.length + index)),
  ];
}

function bridgeFor(document: Document | null) {
  return (document?.defaultView as (Window & { AMFVFirstReviewBridge?: FirstReviewBridge }) | null)?.AMFVFirstReviewBridge;
}

export function readLiveFirstReview(document: Document | null) {
  return bridgeFor(document)?.read() ?? null;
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
  const expectedChapter = target.stage === "part-ii-quote" ? "II" : null;
  if (iframe.contentDocument !== target.document || !iframe.isConnected
    || target.signature.status.chapter !== expectedChapter) return "unavailable";
  if (firstReviewSpaceConsumed(target)) return "already-consumed";
  const sent = bridgeFor(target.document)?.sendSpace(target.document, target.input.id, ({ presentation, statusText }, reserve) => {
    if (!isCurrent() || iframe.contentDocument !== target.document || !iframe.isConnected || firstReviewSpaceConsumed(target)
      || !firstReviewStatusMatches(statusText, target.signature.status)
      || !signedSuffix(presentation, target.input, target.signature)) return false;
    if (!reserve) return true;
    const reservations = consumed.get(target.document) ?? new Set<string>();
    reservations.add(consumptionKey(target.input));
    consumed.set(target.document, reservations);
    return true;
  });
  return sent ? "sent" : "unavailable";
}
