import { firstReviewFrameMatches, firstReviewYear, projectFirstReview, projectFirstReviewLine, readFirstReviewStatus, sameFirstReviewInput,
  type FirstReviewHistoryScope, type FirstReviewInput, type FirstReviewKind, type FirstReviewSignature } from "./first-review-presentation.ts";
import type { BridgePresentation } from "./story-presentation.ts";

export type FirstReviewStage = "first-2041" | FirstReviewKind;
type FirstReviewAccepted = { input: FirstReviewInput; stage: FirstReviewStage; signature: FirstReviewSignature };
export type FirstReviewEvent = FirstReviewHistoryScope & { sourceLines: readonly number[] };
type FirstReviewInvitation = { lineId: string; target: FirstReviewInput; previousInput: FirstReviewInput };
export type FirstReviewInvalidation = "busy-rejected" | "missing" | "conflicting" | "restore" | "unknown-reconnect"
  | "reentry" | "later-phase" | "unsupported-result" | "target-changed";
export type FirstReviewSubmission = { target: FirstReviewInput; action: "ABORT" | "WAIT FOR 5 MINUTES" | "PEOF" | "Space" };
type Availability = { kind: "ready" } | { kind: "pending"; submission: FirstReviewSubmission | null };
type Active = {
  kind: "active";
  current: FirstReviewAccepted;
  previousInput: FirstReviewInput | null;
  invitation: FirstReviewInvitation | null;
  availability: Availability;
};
export type FirstReviewObservationState = {
  session: number;
  accepted: ReadonlyMap<string, FirstReviewAccepted>;
  context: { kind: "unarmed" } | { kind: "invalidated"; reason: FirstReviewInvalidation }
    | { kind: "finished"; final: FirstReviewHistoryScope } | Active;
};
export type FirstReviewFrame =
  | { type: "pending"; session: number; submission?: FirstReviewSubmission }
  | { type: "stable"; session: number; eligibleFirst2041: boolean; inputKind: "line" | "char";
      statusText: string; presentation: BridgePresentation | null }
  | { type: "invalidate"; session: number; reason: FirstReviewInvalidation }
  | { type: "reset"; session: number; reason: "player-replaced" | "opening-restart" };

type Stable = FirstReviewFrame & { type: "stable"; presentation: BridgePresentation };
type RawLine = BridgePresentation["lines"][number];
const wait = "WAIT FOR 5 MINUTES";
const office = "Dr. Perelman's Office";
const message = "A message begins coming over the message line:";
const reviewNotice = `We're about to start reviewing your recordings now. I'll let you know what the experts think. Talk to you soon."`;
const invitation = `"PRISM, this is Perelman. Please come to my office, uh, activate the communication port there, uh, well, you know what I'm trying to say. As soon as possible, please."`;
const success = "An excellent job, PRISM. We just finished viewing your recordings, and the experts were quite pleased.";
const partTwoIntro = "You have entered Communications Mode. The following locations are equipped with communication outlets:";
const clean = (text: string) => text.replace(/\s+/g, " ").trim();
const isBlank = (line: RawLine) => line.classes.includes("BlankPara") && !clean(line.text);
const isNotice = (line: RawLine, phrase: string) => line.text.startsWith(message) && line.text.includes(phrase);

export function initializeFirstReview(session: number): FirstReviewObservationState {
  return { session, accepted: new Map(), context: { kind: "unarmed" } };
}

export function availableFirstReviewActions(state: FirstReviewObservationState): readonly FirstReviewSubmission["action"][] {
  const { context } = state;
  if (context.kind !== "active" || context.availability.kind !== "ready") return [];
  const { current, invitation } = context;
  if (current.input.kind === "char") return ["Space"];
  if (current.stage === "first-2041") return ["ABORT"];
  return invitation && sameFirstReviewInput(invitation.target, current.input) ? [wait, "PEOF"] : [wait];
}

function isFirst2041(status: FirstReviewSignature["status"], frame: Stable) {
  const year = firstReviewYear(frame.statusText);
  return /^simulation mode(?: \(recording\))?$/i.test(status.mode ?? "") && (year === "2041" || (!year && frame.eligibleFirst2041))
    && status.chapter !== "II";
}

function readInput(frame: Stable): FirstReviewInput | null {
  const { presentation: p, inputKind, session } = frame;
  const line = p.lines[p.terminalLine];
  if (p.version !== 3 || !line?.id || p.terminalLine !== p.lines.length - 1 || p.activeInput?.line !== p.terminalLine
    || p.activeInput.kind !== inputKind || !p.activeInput.classes.includes("Input")
    || p.activeInput.classes.includes("LineInput") !== (inputKind === "line")
    || clean(line.text) !== (inputKind === "line" ? ">" : "[Hit any key to continue.]")) return null;
  return { session, id: line.id, kind: inputKind };
}

function signature(frame: Stable, status: FirstReviewSignature["status"], start: number): FirstReviewSignature {
  return {
    status,
    inputClasses: frame.presentation.activeInput!.classes,
    lines: frame.presentation.lines.slice(start).map(({ id, text, classes, runs }) => ({ id, text, classes, runs })),
  };
}

function validSignature(frame: Stable, accepted: FirstReviewAccepted) {
  // Frame matching only uses the input identity and signed suffix.
  return firstReviewFrameMatches(frame, { input: accepted.input, signature: accepted.signature });
}

function withLines(scope: FirstReviewHistoryScope, presentation: BridgePresentation): FirstReviewEvent {
  const start = presentation.terminalLine + 1 - scope.signature.lines.length;
  return { ...scope, sourceLines: scope.signature.lines.map((_, index) => start + index) };
}

function signedEcho(line: RawLine, command: string) {
  return clean(line.text).toUpperCase() === `>${command}`
    && line.runs.some(({ classes, text }) => classes.includes("Style_input") && clean(text).toUpperCase() === command);
}

function assessLineTurn(
  stage: FirstReviewStage, status: FirstReviewSignature["status"], input: FirstReviewInput, lines: RawLine[],
): { kind: FirstReviewKind; invitationId?: string } | "carry" | null {
  const echo = lines[0];
  const response = lines.slice(1, -1).filter((line) => !isBlank(line));
  if (status.mode?.toLowerCase() !== "communications mode" || status.chapter !== null
    || response.some(({ text }) => /^>/.test(clean(text)))) return null;
  const inOffice = status.location?.toLowerCase() === office.toLowerCase();
  if (stage === "first-2041") {
    return input.kind === "line" && signedEcho(echo, "ABORT") && response.length === 2
      && response[0].text === "Aborting to Communications Mode." && clean(response[1].text) === "-- SIMULATION TERMINATED --"
      ? { kind: "aborted" } : null;
  }
  if (stage === "invited" && input.kind === "line" && signedEcho(echo, "PEOF") && inOffice && response[0]?.text === office) {
    return { kind: "office-arrived" };
  }
  if (!signedEcho(echo, wait)) return null;
  const start = response.filter((line) => isNotice(line, reviewNotice));
  const invite = response.filter((line) => isNotice(line, invitation));
  const positive = response.filter(({ text }) => text.includes(success));
  const omitted = response.filter(({ text }) => text.includes("there's one omission."));
  const many = response.some(({ text }) => /you didn't record any of|there (?:are|were) .*omissions/i.test(text));
  if (start.length + invite.length + positive.length + omitted.length > 1 || many) return null;
  if (stage === "office-arrived" && inOffice) {
    if (positive.length && input.kind === "char") return { kind: "success" };
    if (omitted.length && input.kind === "line" && omitted[0].text.includes("Riding some form of public transportation.")
      && omitted[0].text.includes("Could you, ah, go back into Simulation Mode and make that one additional recording?")) {
      return { kind: "missing-transit" };
    }
  }
  if (input.kind !== "line" || positive.length || omitted.length) return null;
  if (start.length) return stage === "aborted" ? { kind: "review-started" } : null;
  if (invite.length) return stage === "review-started" && invite[0].id ? { kind: "invited", invitationId: invite[0].id } : null;
  if (response.length === 1 && response[0].text === "Time passes...") {
    return stage === "review-started" || stage === "office-arrived" ? { kind: stage } : "carry";
  }
  return null;
}

export function observeFirstReview(state: FirstReviewObservationState, frame: FirstReviewFrame): {
  state: FirstReviewObservationState; event: FirstReviewEvent | null;
} {
  const unchanged = { state, event: null };
  if (frame.type === "reset") {
    return frame.session > state.session ? { state: initializeFirstReview(frame.session), event: null } : unchanged;
  }
  if (frame.session !== state.session) return unchanged;
  const { context, accepted } = state;
  const invalidate = (reason: FirstReviewInvalidation) =>
    ({ state: { ...state, context: { kind: "invalidated" as const, reason } }, event: null });
  if (frame.type === "invalidate") return invalidate(frame.reason);
  if (context.kind === "invalidated") return unchanged;
  if (frame.type === "pending") {
    if (context.kind !== "active") return unchanged;
    const submission = frame.submission && sameFirstReviewInput(frame.submission.target, context.current.input)
      ? frame.submission : context.availability.kind === "pending" ? context.availability.submission : null;
    return { state: { ...state, context: { ...context, availability: { kind: "pending", submission } } }, event: null };
  }
  if (context.kind === "unarmed" && !frame.eligibleFirst2041) return unchanged;
  if (!frame.presentation) return invalidate("missing");
  const stable = { ...frame, presentation: frame.presentation };
  const { lines, terminalLine } = stable.presentation;
  const status = readFirstReviewStatus(stable.statusText);
  const input = readInput(stable);
  if (!status || !input) return invalidate(status ? "missing" : "later-phase");
  const known = accepted.get(input.id);
  if (known) {
    if (!validSignature(stable, known) || (known.stage === "first-2041" && !isFirst2041(status, stable))) return invalidate("conflicting");
    if (context.kind === "finished") {
      return sameFirstReviewInput(context.final.input, input)
        ? { state, event: withLines(context.final, stable.presentation) } : unchanged;
    }
    if (context.kind !== "active" || context.current.input.id !== input.id
      || (context.availability.kind === "pending" && context.availability.submission)) return unchanged;
    const event = context.current.stage !== "first-2041" && context.previousInput
      ? withLines({ kind: context.current.stage, input, previousInput: context.previousInput, signature: known.signature }, stable.presentation)
      : null;
    return { state: { ...state, context: { ...context, availability: { kind: "ready" } } }, event };
  }
  if (context.kind === "finished") return unchanged;

  const remember = (current: FirstReviewAccepted, nextContext: FirstReviewObservationState["context"], event: FirstReviewEvent | null) =>
    ({ state: { ...state, context: nextContext, accepted: new Map(accepted).set(input.id, current) }, event });
  const prior = context.kind === "active" ? context.current : null;
  if (isFirst2041(status, stable)) {
    if (input.kind !== "line" || (prior && prior.stage !== "first-2041")) return invalidate("reentry");
    const echo = lines.slice(0, terminalLine).findLastIndex((line) =>
      /^>\S/.test(clean(line.text)) && line.runs.some(({ classes }) => classes.includes("Style_input")));
    const current = { input, stage: "first-2041" as const, signature: signature(stable, status, echo < 0 ? terminalLine : echo) };
    return validSignature(stable, current)
      ? remember(current, { kind: "active", current, previousInput: prior?.input ?? null, invitation: null, availability: { kind: "ready" } }, null)
      : invalidate("conflicting");
  }
  if (!prior) return invalidate("later-phase");
  const previousInput = prior.input;
  let start: number;
  let outcome: ReturnType<typeof assessLineTurn>;
  if (previousInput.kind === "line") {
    if (/^simulation mode\b/i.test(status.mode ?? "")) return invalidate("reentry");
    const starts = lines.flatMap(({ id }, index) => id === previousInput.id ? [index] : []);
    if (starts.length !== 1 || starts[0] >= terminalLine) return invalidate(starts.length > 1 ? "conflicting" : "missing");
    start = starts[0];
    outcome = assessLineTurn(prior.stage, status, input, lines.slice(start));
  } else {
    const kind = prior.stage === "success" ? "part-ii-quote" : "part-ii-line";
    const starts = lines.flatMap((line, index) => (kind === "part-ii-quote"
      ? clean(line.text) === '"Deep into that darkness peering,' : line.text === partTwoIntro) ? [index] : []);
    if (starts.length !== 1 || lines.some(({ id }) => id === previousInput.id)) return invalidate("missing");
    start = starts[0];
    if (kind === "part-ii-quote") while (start > 0 && isBlank(lines[start - 1])) start--;
    outcome = { kind };
  }
  if (!outcome) return invalidate("unsupported-result");

  const stage = outcome === "carry" ? prior.stage : outcome.kind;
  const current = { input, stage, signature: signature(stable, status, start) };
  if (!validSignature(stable, current) || current.signature.lines.slice(1).some(({ id }) => id && accepted.has(id))) return invalidate("conflicting");
  const event = outcome === "carry" ? null : withLines({ kind: outcome.kind, input, previousInput, signature: current.signature }, stable.presentation);
  if (event?.kind === "success" || event?.kind === "part-ii-quote") {
    if (!projectFirstReview(stable.presentation, event, "en")) return invalidate("missing");
  }
  if (event?.kind === "part-ii-line" && !projectFirstReviewLine(stable.presentation, event)) return invalidate("missing");
  if (event?.kind === "part-ii-line" || event?.kind === "missing-transit") {
    return remember(current, { kind: "finished", final: event }, event);
  }
  return remember(current, { kind: "active", current, previousInput: event ? previousInput : null,
    invitation: outcome !== "carry" && outcome.invitationId ? { lineId: outcome.invitationId, target: input, previousInput } : null,
    availability: { kind: "ready" } }, event);
}
