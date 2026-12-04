import { openingPresentation, storyPresentation, type BridgePresentation, type StoryPresentationBlock } from "./story-presentation.ts";
import { projectFirstReview, projectFirstReviewLine, sameFirstReviewInput, sameFirstReviewScope, type FirstReviewHistoryScope } from "./first-review-presentation.ts";
import type { Locale } from "./localization.ts";

export type PresentationHistoryEntry = {
  id: string;
  presentation: BridgePresentation;
  // Resolved room captured by the host from raw mode/year/session observations.
  // It belongs to this history entry, not the currently selected locale.
  cityHall2041?: string;
  powerStation2041?: string;
  church2041?: string;
  cinema2041?: string;
  home2041?: string;
  transit2041?: string;
  firstReview?: FirstReviewHistoryScope;
  originalStory?: boolean;
};

export type PresentationHistory = PresentationHistoryEntry[];
export type PresentationReconciliation = {
  history: PresentationHistory;
  representable: boolean;
};

const clean = (value: string) => value.replace(/\u00a0/g, " ").replace(/\r/g, "").trim();

const observationId = (presentation: BridgePresentation) => {
  const inputLine = presentation.activeInput?.line;
  const stableId = inputLine == null ? null : presentation.lines[inputLine]?.id;
  if (stableId) return stableId;
  return presentation.lines
    .map((line) => `${clean(line.text)}|${line.classes.join(".")}`)
    .join("\n");
};

const observationRichness = (presentation: BridgePresentation) => presentation.lines.reduce(
  (score, line) => score + (clean(line.text) ? 1 : 0) + (/^\*\s*PART I\s*\*$/i.test(clean(line.text)) ? 100 : 0),
  0,
);

const isSafeObservation = (presentation: BridgePresentation | null): presentation is BridgePresentation =>
  Boolean(presentation
    && (presentation.version === 2 || presentation.version === 3)
    && presentation.activeInput
    && presentation.activeInput.line !== null
    && presentation.activeInput.line === presentation.terminalLine);

const commandEchoIndex = (lines: BridgePresentation["lines"]) => lines.findLastIndex((line) =>
  /^>\s*\S/.test(clean(line.text))
    || line.runs.some((run) => run.classes.some((name) => /Style_input/i.test(name))));

const activeTurnSignature = ({ version, lines, activeInput }: BridgePresentation) => {
  if (version !== 3 || activeInput?.kind !== "line" || activeInput.line === null || activeInput.line !== lines.length - 1) return null;
  const end = activeInput.line;
  const echoIndex = commandEchoIndex(lines.slice(0, end));
  const echoId = lines[echoIndex]?.id;
  const input = lines[end];
  if (!echoId || !input?.id || echoId === input.id || clean(input.text) !== ">") return null;
  // Leave the older rolling prefix and window geometry out of the comparison.
  return JSON.stringify([activeInput.classes, lines.slice(echoIndex)]);
};

export const reconcilePresentationHistory = (
  previous: PresentationHistory,
  presentation: BridgePresentation | null,
  scope: Omit<PresentationHistoryEntry, "id" | "presentation"> & { openingRestart?: boolean } = {},
): PresentationReconciliation => {
  if (!isSafeObservation(presentation)) return { history: previous, representable: false };
  const id = observationId(presentation);
  const opening = openingPresentation(presentation, "en");
  const restartedOpening = Boolean(opening && scope.openingRestart);
  const existingIndex = restartedOpening ? -1 : previous.findIndex((entry) => entry.id === id);
  const existing = previous[existingIndex];
  if (scope.firstReview || existing?.firstReview) {
    const review = scope.firstReview;
    if (!review || !reviewBlocks(presentation, review, "en")) return { history: previous, representable: false };
    if (existing) {
      if (!existing.firstReview || !sameFirstReviewScope(existing.firstReview, review)) return { history: previous, representable: false };
      if (presentation.lines.length <= existing.presentation.lines.length) return { history: previous, representable: true };
      return {
        history: previous.map((entry, index) => index === existingIndex ? { ...entry, presentation } : entry),
        representable: true,
      };
    }
    const preceding = previous.at(-1);
    if (preceding?.id !== review.previousInput.id || preceding.presentation.activeInput?.kind !== review.previousInput.kind
      || ((review.kind === "part-ii-quote" || review.kind === "part-ii-line") && (!preceding.firstReview
        || !sameFirstReviewInput(preceding.firstReview.input, review.previousInput)
        || preceding.firstReview.kind !== (review.kind === "part-ii-quote" ? "success" : "part-ii-quote")))) {
      return { history: previous, representable: false };
    }
    return { history: [...previous, { id, presentation, firstReview: review }], representable: true };
  }
  if (opening && !restartedOpening && existingIndex < 0 && previous.length > 0) return { history: previous, representable: false };
  const localized = storyPresentation(presentation, "ja", scope.home2041, scope.transit2041);
  const fallback = fallbackTurnPresentation(presentation);
  if (!localized && !fallback) return { history: previous, representable: false };

  if (existing) {
    if (existing.transit2041) {
      const acceptedTurn = activeTurnSignature(existing.presentation);
      if (acceptedTurn === null || activeTurnSignature(presentation) !== acceptedTurn) return { history: previous, representable: false };
    }
    if (observationRichness(presentation) <= observationRichness(existing.presentation)) return { history: previous, representable: true };
    return {
      history: previous.map((entry, index) => index === existingIndex ? { ...entry, presentation } : entry),
      representable: true,
    };
  }
  // RESTORE hands timeline selection back to canonical Parchment. Its result
  // cannot safely inherit display entries from the pre-restore timeline, so
  // discard that disposable cache and rebuild from canonical observations.
  const restoreBoundary = fallback?.[0]?.kind === "command"
    && /^RESTORE$/i.test(fallback[0].canonicalText ?? fallback[0].text);
  return {
    history: [...(restartedOpening || restoreBoundary ? [] : previous), {
      id, presentation,
      ...(scope.cityHall2041 ? { cityHall2041: scope.cityHall2041 } : {}),
      ...(scope.powerStation2041 ? { powerStation2041: scope.powerStation2041 } : {}),
      ...(scope.church2041 ? { church2041: scope.church2041 } : {}),
      ...(scope.cinema2041 ? { cinema2041: scope.cinema2041 } : {}),
      ...(scope.home2041 ? { home2041: scope.home2041 } : {}),
      ...(scope.transit2041 ? { transit2041: scope.transit2041 } : {}),
      ...(scope.originalStory ? { originalStory: true } : {}),
    }],
    representable: true,
  };
};

export const fallbackTurnPresentation = (
  presentation: BridgePresentation,
): StoryPresentationBlock[] | null => {
  if (presentation.activeInput?.kind !== "line" || presentation.activeInput.line === null) return null;
  const end = presentation.activeInput.line;
  const lines = presentation.lines.slice(0, end);
  const commandIndex = commandEchoIndex(lines);
  if (commandIndex < 0) return null;
  const rawCommand = clean(lines[commandIndex].text).replace(/^>\s*/, "");
  if (!rawCommand) return null;
  const response = lines.slice(commandIndex + 1).map((line) => clean(line.text)).filter(Boolean).join("\n");
  const blocks: StoryPresentationBlock[] = [{
    kind: "command", text: rawCommand.toUpperCase(), canonicalText: rawCommand,
    sourceLines: [commandIndex],
  }];
  if (response) blocks.push({
    kind: "prose", text: response, canonicalText: response,
    sourceLines: Array.from({ length: end - commandIndex - 1 }, (_, index) => commandIndex + index + 1),
  });
  return blocks;
};

const CITY_HALL_COPY_ROOMS: Record<string, string> = {
  "part1.simulation.city-hall.plaza-heading": "ROCKVIL-CENTRE",
  "part1.simulation.city-hall.plaza": "ROCKVIL-CENTRE",
  "part1.simulation.city-hall.heading": "CITY-HALL",
  "part1.simulation.city-hall.building": "CITY-HALL",
  "part1.simulation.city-hall.presence": "CITY-HALL",
  "part1.simulation.city-hall.conversation": "CITY-HALL",
  "part1.simulation.city-hall.return": "MAIN-AND-KENNEDY",
};

const POWER_STATION_COPY_ROOMS: Record<string, string> = {
  "part1.simulation.power-station.elm-kennedy.heading": "ELM-AND-KENNEDY",
  "part1.simulation.power-station.elm-kennedy.description": "ELM-AND-KENNEDY",
  "part1.simulation.power-station.elm-river.heading": "ELM-AND-RIVER",
  "part1.simulation.power-station.elm-river.description": "ELM-AND-RIVER",
  "part1.simulation.power-station.southway-river.heading": "SOUTHWAY-AND-RIVER",
  "part1.simulation.power-station.southway-river.description": "SOUTHWAY-AND-RIVER",
  "part1.simulation.power-station.bend.heading": "BEND",
  "part1.simulation.power-station.bend.description": "BEND",
  "part1.simulation.power-station.wicker-river.heading": "WICKER-AND-RIVER",
  "part1.simulation.power-station.wicker-river.description": "WICKER-AND-RIVER",
  "part1.simulation.power-station.entrance.heading": "POWER-STATION-ENTRANCE",
  "part1.simulation.power-station.entrance.description": "POWER-STATION-ENTRANCE",
  "part1.simulation.power-station.station.heading": "POWER-STATION",
  "part1.simulation.power-station.station.description": "POWER-STATION",
};

const CHURCH_COPY_ROOMS: Record<string, string> = {
  "part1.simulation.church.main-river.heading": "MAIN-AND-RIVER",
  "part1.simulation.church.main-church.heading": "MAIN-AND-CHURCH",
  "part1.simulation.church.entrance.heading": "CHURCH-ENTRANCE",
  "part1.simulation.church.church.heading": "ST-MICHAELS",
  "part1.simulation.church.main-river.description-1": "MAIN-AND-RIVER",
  "part1.simulation.church.main-river.description-2": "MAIN-AND-RIVER",
  "part1.simulation.church.main-church.description": "MAIN-AND-CHURCH",
  "part1.simulation.church.entrance.description": "CHURCH-ENTRANCE",
  "part1.simulation.church.church.description": "ST-MICHAELS",
  "part1.simulation.church.presence": "ST-MICHAELS",
  "part1.simulation.church.conversation": "ST-MICHAELS",
  "part1.simulation.church.return": "MAIN-AND-KENNEDY",
};

const CINEMA_COPY_ROOMS: Record<string, string> = {
  "part1.simulation.cinema.museum.heading": "MUSEUM-ENTRANCE",
  "part1.simulation.cinema.lobby.heading": "CINEMA",
  "part1.simulation.cinema.theatre.heading": "CINEMA",
  "part1.simulation.cinema.museum.description": "MUSEUM-ENTRANCE",
  "part1.simulation.cinema.lobby.description": "CINEMA",
  "part1.simulation.cinema.purchase": "CINEMA",
  "part1.simulation.cinema.entry": "CINEMA",
  "part1.simulation.cinema.movie": "CINEMA",
  "part1.simulation.cinema.no-ticket": "CINEMA",
  "part1.simulation.cinema.main-kennedy.heading": "MAIN-AND-KENNEDY",
  "part1.simulation.cinema.centre-kennedy.heading": "CENTRE-AND-KENNEDY",
  "part1.simulation.cinema.square-heading": "BODANSKI-SQUARE",
  "part1.simulation.cinema.square-dispenser": "BODANSKI-SQUARE",
};

const reviewBlocks = (presentation: BridgePresentation, scope: FirstReviewHistoryScope, locale: Locale) =>
  projectFirstReview(presentation, scope, locale)?.blocks ?? projectFirstReviewLine(presentation, scope, locale);

export const projectPresentationHistory = (
  history: PresentationHistory,
  locale: Locale,
  reviewLocale: Locale = locale,
): Array<{ entryId: string; blocks: StoryPresentationBlock[]; firstReview?: FirstReviewHistoryScope }> => history.map((entry) => ({
  entryId: entry.id,
  ...(entry.firstReview ? { firstReview: entry.firstReview } : {}),
  blocks: (entry.firstReview ? reviewBlocks(entry.presentation, entry.firstReview, reviewLocale) ?? []
    : storyPresentation(entry.presentation, entry.originalStory ? "en" : locale, entry.home2041, entry.transit2041)
      ?? fallbackTurnPresentation(entry.presentation)
      ?? []).map((block) => block.contentId?.startsWith("part1.simulation.city-hall.")
      && entry.cityHall2041 !== CITY_HALL_COPY_ROOMS[block.contentId]
      ? { ...block, text: block.canonicalText ?? block.text }
      : block.contentId?.startsWith("part1.simulation.power-station.")
        && entry.powerStation2041 !== POWER_STATION_COPY_ROOMS[block.contentId]
        ? { ...block, text: block.canonicalText ?? block.text }
        : block.contentId?.startsWith("part1.simulation.church.")
          && entry.church2041 !== CHURCH_COPY_ROOMS[block.contentId]
          ? { ...block, text: block.canonicalText ?? block.text }
          : block.contentId?.startsWith("part1.simulation.cinema.")
            && entry.cinema2041 !== CINEMA_COPY_ROOMS[block.contentId]
            ? { ...block, text: block.canonicalText ?? block.text }
            : block),
})).filter((entry) => entry.blocks.length > 0);
