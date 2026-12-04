"use client";

/* eslint-disable @next/next/no-img-element -- package thumbnails are scans, not responsive artwork */

import { FormEvent, KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { INTERFACE_PORTS, FirstReviewControls, InterfaceWorkbench, PackageOverlay, RockvilNavigator, SceneActions, TransitCompleteNotice, TransitControls, TransitGuidance, hasUsefulSceneAction, rockvilLandmarkLabel, rockvilLandmarks, transitPlaceName, type FirstReviewLineCommand, type InteractionLevel, type MapRoutePreview, type PackageItem, type RockvilLandmark, type TransitCommand } from "./StoryTools";
import { WORLD_OBJECTS, WORLD_ROOMS, type WorldObject, type WorldRoom } from "./world-data";
import { companionHeaderLanguage, localizeOutletLabel, localizeSimulationPlace, navigationRouteLabel, navigationSteps, navigationUiText, plotAssignmentLabel, recordedProgress, simulationAssignment, uiText, type Locale, type UiKey } from "./localization";
import { firstReviewFrameMatches, firstReviewSpaceConsumed, firstReviewYear, readLiveFirstReview, sameDocumentPresentation, sameFirstReviewCharTarget, sameFirstReviewInput, sendFirstReviewLine, sendFirstReviewSpace, type FirstReviewCharTarget, type FirstReviewHistoryScope, type FirstReviewInput, type FirstReviewSignature } from "./first-review-presentation";
import { availableFirstReviewActions, initializeFirstReview, observeFirstReview, type FirstReviewInvalidation,
  type FirstReviewSubmission } from "./first-review-observation";
import { openingPresentation, type BridgePresentation } from "./story-presentation";
import { projectPresentationHistory, reconcilePresentationHistory, type PresentationHistory } from "./presentation-history";
import { churchEchoId, createChurchElderState, observeChurchElder } from "./church-elder";
import { createCinemaRecordingState, observeCinemaRecording } from "./cinema-recording";
import { createHomeRecordingState, hasStableHomeInput, observeHomeRecording } from "./home-recording";
import { createTransitObservationState, observeTransit, readTransitTurn } from "./transit-observation";
import { createTransitRecordingState, observeTransitRecording } from "./transit-recording";

const BRIDGE_CHANNEL = "amfv:bridge";
const MODES = ["Communications Mode", "Library Mode", "Interface Mode", "Simulation Mode", "Sleep Mode"] as const;
const EVIDENCE_YEARS = [2041, 2051, 2061, 2071, 2081] as const;
const ALL_YEARS = [...EVIDENCE_YEARS, 2091] as const;
const SHARE_URL = "https://mind-forever-voyaging.netlify.app/";
const SHARE_TEXT = "Experience Steve Meretzky’s complete 1985 interactive novel in a modern browser edition.";
type FieldworkView = "map" | "brief";

const SECURITY_COLORS = [
  "WHITE", "DARK GREEN", "DARK BLUE", "PINK", "ORANGE", "PURPLE", "TAN", "AQUA",
  "LIGHT BLUE", "LIGHT GREEN", "LIGHT GRAY", "YELLOW", "BLACK", "DARK GRAY", "BROWN", "RED",
] as const;
const SECURITY_INNER = [89, 61, 50, 18, 29, 82, 46, 77, 27, 68, 22, 95, 40, 58, 15, 86, 28, 33, 94, 11, 64, 98, 34, 49, 60, 16, 85, 52, 37, 53, 93, 91] as const;
const SECURITY_OUTER = [12, 66, 73, 36, 90, 41, 19, 48, 62, 92, 55, 23, 84, 99, 57, 20, 78, 67, 51, 88, 17, 31, 70, 39, 96, 25, 81, 83, 47, 54, 13, 43] as const;
const FIELD_ASSIGNMENTS = [
  "Eat a meal in a restaurant",
  "Talk to a government official",
  "Visit a power-generating facility",
  "Read a newspaper",
  "Ride public transportation",
  "Attend a court in session",
  "Talk to a church official",
  "Go to a movie",
  "Visit your home or living quarters",
] as const;

type Mode = (typeof MODES)[number];
type Panel = "guide" | "context" | "evidence" | "package" | "about" | "debug";
type Phase = "signal" | "awakened" | "origin" | "field" | "comparative" | "witness" | "lockdown" | "epilogue";
type ReadingMode = "serif" | "mono";
type InputKind = "line" | "char";
type Discovery = {
  identityKnown: boolean;
  originKnown: boolean;
  simulationCleared: boolean;
  simulationEntered: boolean;
  partTwo: boolean;
  evidenceAccepted: boolean;
  lockdown: boolean;
  victory: boolean;
};
type Note = { id: string; text: string; quote?: string; year: number | null; room: string | null };
type CommandNotice = { key: "understoodAs" | "draftedFromPassage" | "routeDrafted"; value?: string; destinationId?: string };
type CityHallOfficialPresence = "unknown" | "present" | "departed";
const CITY_HALL_OFFICIAL_PRESENT = "A government official is sitting on a bench in the center of the lobby, eating a snack.";

type InitialSimulationState = "unknown" | "eligible" | "active" | "complete";

const EMPTY_DISCOVERY: Discovery = {
  identityKnown: false,
  originKnown: false,
  simulationCleared: false,
  simulationEntered: false,
  partTwo: false,
  evidenceAccepted: false,
  lockdown: false,
  victory: false,
};

const DIRECTION_LABELS: Record<string, string> = {
  NORTH: "N", NORTHEAST: "NE", NE: "NE", EAST: "E", SOUTHEAST: "SE", SE: "SE",
  SOUTH: "S", SOUTHWEST: "SW", SW: "SW", WEST: "W", NORTHWEST: "NW", NW: "NW",
  UP: "UP", DOWN: "DN", IN: "IN", OUT: "OUT",
};
const DIRECTION_ARROWS: Record<string, string> = {
  NORTH: "↑", N: "↑", NORTHEAST: "↗", NE: "↗", EAST: "→", E: "→", SOUTHEAST: "↘", SE: "↘",
  SOUTH: "↓", S: "↓", SOUTHWEST: "↙", SW: "↙", WEST: "←", W: "←", NORTHWEST: "↖", NW: "↖",
  UP: "↑", DOWN: "↓", IN: "↳", OUT: "↰",
};

const OUTLET_SOURCE_ROOMS: Record<string, string> = {
  PPCC: "CONTROL-CENTER",
  RCRO: "ROOFTOP",
  PEOF: "OFFICE",
  PCAF: "CAFETERIA",
  MACO: "CORE",
  WNNF: "NEWS",
};

const OBJECTS_BY_ID = new Map(WORLD_OBJECTS.map((object) => [object.id, object]));
const ROOMS_BY_ID = new Map(WORLD_ROOMS.map((candidate) => [candidate.id, candidate]));
const ROOM_NAMES = new Set(WORLD_ROOMS.flatMap((candidate) => [candidate.name, ...candidate.aliases]).map((name) => name.toLowerCase()));
const roomNameForYear = (roomId: string, year: number | null) => {
  const target = ROOMS_BY_ID.get(roomId);
  return (year ? target?.yearNames[String(year)] : null) || target?.name || null;
};
const displayLocationName = (location: string | null | undefined) => location
  ? WORLD_ROOMS.flatMap((candidate) => candidate.aliases).find((alias) => alias.toLowerCase() === location.toLowerCase()) ?? location
  : null;
const belongsToSourceRoom = (object: WorldObject, roomId: string) => {
  const sourceRoom = ROOMS_BY_ID.get(roomId);
  if (sourceRoom?.globals.includes(object.id)) return true;
  let location = object.initialLocation;
  const visited = new Set<string>();
  while (location && !visited.has(location)) {
    if (location === roomId) return true;
    if (location === "LOCAL-GLOBALS") return object.dynamicLocations.includes(roomId) || (object.movesToCurrentRoom && object.flags.includes("ACTORBIT"));
    if (location === "GLOBAL-OBJECTS") return false;
    visited.add(location);
    location = OBJECTS_BY_ID.get(location)?.initialLocation ?? null;
  }
  return false;
};

const actorAppearsPresent = (object: WorldObject, passage: string) => {
  if (!object.flags.includes("ACTORBIT")) return true;
  const withoutHonorificStops = (value: string) => value.replace(/\b(Dr|Mr|Mrs|Ms)\.\s/gi, "$1 ");
  const name = withoutHonorificStops(object.name).replace(/\s+/g, " ").trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const sentences = withoutHonorificStops(passage).replace(/\r/g, "").split(/(?<=[.!?])\s+|\n+/);
  const presentVerb = "(?:is|are|stands?|standing|sits?|sitting|waits?|waiting|works?|working|walks?|walking|enters?|entering|arrives?|arriving|approaches?|approaching|comes?|coming|holds?|holding|wears?|wearing|looks?|looking|watches?|watching|talks?|talking|speaks?|speaking|says?|saying|asks?|asking|tells?|telling|yells?|yelling|shouts?|shouting|storms?|storming|tinkers?|tinkering|kneels?|kneeling|lies?|lying|leans?|leaning|smiles?|smiling|frowns?|frowning|nods?|nodding|turns?|turning|paces?|pacing|hands?|handing)";
  const arrivalVerb = "(?:walks?|enters?|arrives?|approaches?|comes?|appears?|returns?)";
  return sentences.some((sentence) => {
    if (!new RegExp(`(^|\\W)${name}(?=$|\\W)`, "i").test(sentence)) return false;
    return new RegExp(`(?:\\b(?:you(?:\\s+[a-z-]+){0,3}\\s+(?:see|spot|notice|recognize)|there (?:is|are))\\b[^.!?]*${name}|${name}[^.!?]*\\b${presentVerb}\\b|\\b${arrivalVerb}\\b[^.!?]*${name})`, "i").test(sentence);
  });
};

const actorHasDeparted = (object: WorldObject, transcript: string) => {
  if (!object.flags.includes("ACTORBIT")) return false;
  const withoutHonorificStops = (value: string) => value.replace(/\b(Dr|Mr|Mrs|Ms)\.\s/gi, "$1 ");
  const name = withoutHonorificStops(object.name).replace(/\s+/g, " ").trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const mention = new RegExp(`(^|\\W)${name}(?=$|\\W)`, "i");
  const sentences = withoutHonorificStops(transcript).replace(/\r/g, "").split(/(?<=[.!?])\s+|\n+/);
  const mentionIndex = sentences.findLastIndex((sentence) => mention.test(sentence));
  if (mentionIndex < 0) return false;
  const departurePassage = `${sentences[mentionIndex]} ${sentences[mentionIndex + 1] || ""}`;
  return /\b(?:leaves?|left|departs?|exits?|disappears?|vanishes?|(?:walks?|hurr(?:y|ies|ied)|runs?|rushes?|trots?|stomps?|heads?|goes?|drives?)\s+(?:away|out|off))\b/i.test(departurePassage);
};

const isTubeLocation = (name: string | null | undefined) => /^(?:Tube Station|Tubecar)$/i.test(name ?? "");
const TRANSIT_GUIDANCE_ROOMS = new Set(["ELM-AND-UNIVERSITY", "TUBE-AT-UNIVERSITY", "BROWN-TUBECAR", "TUBE-JUNCTION", "SKYBUS-TERMINAL"]);

type WalkingStep = { command: string; targetId: string; target: string };
const walkingRoute = (fromId: string | null | undefined, toId: string, year: number | null, groundOnly = false): WalkingStep[] | null => {
  if (!fromId) return null;
  if (fromId === toId) return [];
  const queue: Array<{ id: string; steps: WalkingStep[] }> = [{ id: fromId, steps: [] }];
  const seen = new Set([fromId]);
  while (queue.length) {
    const current = queue.shift()!;
    const source = ROOMS_BY_ID.get(current.id);
    if (!source) continue;
    for (const exit of Object.values(source.exits)) {
      if (seen.has(exit.targetId) || (groundOnly && isTubeLocation(ROOMS_BY_ID.get(exit.targetId)?.name))) continue;
      const steps = [...current.steps, { ...exit, target: roomNameForYear(exit.targetId, year) || exit.target }];
      if (exit.targetId === toId) return steps;
      seen.add(exit.targetId);
      queue.push({ id: exit.targetId, steps });
    }
  }
  return null;
};

const MODE_COPY: Record<Mode, { label: string; copy: string }> = {
  "Communications Mode": {
    label: "Communications",
    copy: "Choose an outlet to see and hear that location. DISPLAY OUTLETS repeats the current directory.",
  },
  "Library Mode": {
    label: "Library",
    copy: "Move through directories with Previous and Next. Open a directory, read a file, close it, or return when you are done.",
  },
  "Interface Mode": {
    label: "System interfaces",
    copy: "Request a status report from any connected system. Some controllers also accept settings and schedules.",
  },
  "Simulation Mode": {
    label: "Rockvil",
    copy: "Walk the city, speak to people, read what they read, and use RECORD when an experience matters.",
  },
  "Sleep Mode": {
    label: "Sleep",
    copy: "Time passes while background work continues. Return to Communications Mode whenever you are ready.",
  },
};

const phaseFor = (discovery: Discovery): Phase => {
  if (discovery.victory) return "epilogue";
  if (discovery.lockdown) return "lockdown";
  if (discovery.evidenceAccepted) return "witness";
  if (discovery.partTwo) return "comparative";
  if (discovery.simulationEntered) return "field";
  if (discovery.originKnown) return "origin";
  if (discovery.identityKnown) return "awakened";
  return "signal";
};

const progressFromTranscript = (previous: Discovery, transcript: string): Discovery => {
  const lower = transcript.toLowerCase();
  const qaPartTwo = lower.includes("part ii and all evidence simulations unlocked");
  const qaEvidence = lower.includes("preparing the successful evidence review");
  const qaVictory = lower.includes("preparing the victory and epilogue");
  const qaLater = qaPartTwo || qaEvidence || qaVictory;
  return {
    identityKnown: previous.identityKnown || qaLater || /you are a computer|immobile computer|sentient computer|thinking machine/.test(lower),
    originKnown: previous.originKnown || qaLater || lower.includes("your life was merely a simulation whose purpose was to instill"),
    simulationCleared: previous.simulationCleared || qaLater || lower.includes("programming team has finished entering the parameters for the plan") || lower.includes("simulation mode at any time"),
    simulationEntered: previous.simulationEntered || qaEvidence || qaVictory || /this simulation is based \d+ years hence/.test(lower),
    partTwo: previous.partTwo || qaLater || lower.includes("* part ii *") || lower.includes("simulations are available"),
    evidenceAccepted: previous.evidenceAccepted || qaEvidence || lower.includes("your findings were valid; that the plan must be cancelled"),
    lockdown: previous.lockdown || lower.includes("nobody leaves, no communications at all") || lower.includes("communications blackout"),
    victory: previous.victory || qaVictory || lower.includes("the plan is dead in the water"),
  };
};

const normalizeCommand = (raw: string) => {
  const command = raw.trim().replace(/\s+/g, " ");
  const lower = command.toLowerCase();
  const exact: Record<string, string> = {
    "go north": "north", "go south": "south", "go east": "east", "go west": "west",
    "go northeast": "northeast", "go northwest": "northwest", "go southeast": "southeast", "go southwest": "southwest",
    "look around": "look", "show inventory": "inventory", "check inventory": "inventory",
    "where am i": "look", "stop recording": "record off", "show outlets": "display outlets",
  };
  if (exact[lower]) return exact[lower];
  if (lower.startsWith("pick up ")) return `take ${command.slice(8)}`;
  if (lower.startsWith("go into ")) return `enter ${command.slice(8)}`;
  if (lower.startsWith("go to the ")) return `walk to ${command.slice(10)}`;
  if (lower.startsWith("go to ")) return `walk to ${command.slice(6)}`;
  return command;
};

const detectMode = (status: string, transcript: string, fallback: Mode | null): Mode | null => {
  const lowerTranscript = transcript.toLowerCase();
  const normalizedStatus = status.toLowerCase();
  const statusMode = MODES.find((candidate) => normalizedStatus.includes(candidate.toLowerCase())) || null;
  let latest = -1;
  let selected = fallback;
  for (const candidate of MODES) {
    const entered = lowerTranscript.lastIndexOf(`entered ${candidate.toLowerCase()}`);
    const nowIn = lowerTranscript.lastIndexOf(`now in ${candidate.toLowerCase()}`);
    const position = Math.max(entered, nowIn);
    if (position > latest) { latest = position; selected = candidate; }
  }
  const statusEntry = statusMode ? lowerTranscript.lastIndexOf(`>enter ${statusMode.toLowerCase()}`) : -1;
  if (statusMode && statusEntry > latest) return statusMode;
  // During a one-key menu the status bar can still show the room we just left.
  // The story's most recent explicit transition is authoritative in that brief interval.
  if (latest >= 0) return selected;
  if (statusMode) return statusMode;
  return selected;
};

const detectYear = (status: string, recentText: string, fallback: number | null) => {
  for (const candidate of [...ALL_YEARS].reverse()) if (new RegExp(`\\b${candidate}\\b`).test(status)) return candidate;
  const matches = [...recentText.matchAll(/This simulation is based (\d+) years hence\./gi)];
  if (matches.length) return 2031 + Number(matches.at(-1)?.[1]);
  return fallback;
};

const detectAvailableYears = (transcript: string, previous: number[]) => {
  const years = new Set(previous);
  const lower = transcript.toLowerCase();
  if (lower.includes("part ii and all evidence simulations unlocked")) EVIDENCE_YEARS.forEach((year) => years.add(year));
  const matches = [...transcript.matchAll(/simulations are available for ([^.]+) years in the future/gi)];
  const latest = matches.at(-1)?.[1] || "";
  for (const amount of latest.match(/\d+/g) || []) years.add(2031 + Number(amount));
  return [...years].filter((year) => ALL_YEARS.includes(year as (typeof ALL_YEARS)[number])).sort();
};

const detectRoom = (status: string, previous: WorldRoom | null, lastCommand: string, recentText: string): WorldRoom | null => {
  const normalizedStatus = status.toLowerCase();
  const locationMatch = status.match(/Location:\s*([\s\S]*?)(?:Date:|$)/i);
  const locationName = locationMatch?.[1].replace(/\s+/g, " ").trim().toLowerCase();
  const candidates = WORLD_ROOMS.filter((candidate) => {
    const names = [candidate.name, ...candidate.aliases].map((name) => name.toLowerCase());
    return locationName ? names.includes(locationName) : names.some((name) => normalizedStatus.includes(name));
  });
  if (candidates.length === 1) return candidates[0];
  if (candidates.length > 1 && previous) {
    const direction = Object.keys(previous.exits).find((key) => previous.exits[key].command === lastCommand.toLowerCase());
    const targetId = direction ? previous.exits[direction].targetId : null;
    const resolved = candidates.find((candidate) => candidate.id === targetId);
    if (resolved) return resolved;
  }
  if (candidates.length > 1) {
    const scene = recentText.toLowerCase();
    const genericPlaceWords = new Set(["tube", "station", "living", "room", "skycar", "rockvil", "street", "avenue"]);
    const resolved = candidates.filter((candidate) => {
      const identityWords = candidate.id.toLowerCase().split("-").filter((word) => word.length > 3 && !genericPlaceWords.has(word));
      const destinationWords = Object.values(candidate.exits).flatMap((exit) => exit.target.toLowerCase().split(/\W+/)).filter((word) => word.length > 4 && !genericPlaceWords.has(word));
      return [...new Set([...identityWords, ...destinationWords])].some((word) => scene.includes(word));
    });
    if (resolved.length === 1) return resolved[0];
  }
  return null;
};

const parseOutlets = (transcript: string) => {
  const outlets: Array<{ name: string; code: string }> = [];
  for (const match of transcript.matchAll(/^\s*([^\n(]{3,}?)\s+\(([A-Z]{4})\)\s*$/gm)) {
    const entry = { name: match[1].trim(), code: match[2] };
    if (!outlets.some((outlet) => outlet.code === entry.code)) outlets.push(entry);
  }
  return outlets.slice(-8);
};

const parseSecurityChallenge = (recentText: string) => {
  const normalized = recentText.replace(/\s+/g, " ");
  const colorPattern = [...SECURITY_COLORS].sort((a, b) => b.length - a.length).join("|");
  const matches = [...normalized.matchAll(new RegExp(`Security Code corresponding to:\\s*(${colorPattern})\\s+(\\d+)`, "gi"))];
  const match = matches.at(-1);
  if (!match || /This simulation is based \d+ years hence|Select simulation year/i.test(normalized.slice(match.index))) return null;
  const color = match[1].trim().toUpperCase();
  const inner = Number(match[2]);
  const colorIndex = SECURITY_COLORS.indexOf(color as (typeof SECURITY_COLORS)[number]);
  const innerIndex = SECURITY_INNER.indexOf(inner as (typeof SECURITY_INNER)[number]);
  if (colorIndex < 0 || innerIndex < 0) return null;
  const answer = SECURITY_OUTER[(2 * colorIndex + innerIndex) % SECURITY_OUTER.length];
  return { color, inner, answer };
};

const concisePassage = (recentText: string) => {
  const lines = recentText.split("\n").map((line) => line.trim()).filter(Boolean);
  return lines.filter((line) => !line.startsWith(">") && !/awaiting input/i.test(line)).slice(-3).join(" ").slice(0, 440);
};

const recordedPassages = (transcript: string) => {
  const events = [...transcript.matchAll(/^(?:>\s*([^\r\n]*)|(WARNING: Deactivating record feature\.))/gim)];
  let active = false;
  let cursor = 0;
  const passages: string[] = [];
  for (const event of events) {
    if (active) passages.push(transcript.slice(cursor, event.index));
    const normalized = event[1]?.trim().toLowerCase() ?? "";
    if (normalized === "record" || normalized === "ron") active = true;
    if (normalized === "record off" || normalized === "roff") active = false;
    if (event[2]) active = false;
    cursor = (event.index ?? 0) + event[0].length;
  }
  if (active) passages.push(transcript.slice(cursor));
  return passages.join("\n");
};

// Six auxiliary estimates retain their transcript rules. Transit, cinema and Home use session observations.
const TRANSIT_ASSIGNMENT_INDEX = 4;
const FIELD_RECORDING_RULES = [
  { tableIndex: 0, pattern: /you order a bowl of hot and sour soup|decide to splurge and buy a beef burger|the waiter places/i },
  { tableIndex: 2, pattern: /cheerily comments on how well things in the city are running|grumpily complains that most of his department has been laid off/i },
  { tableIndex: 4, pattern: /^Power Station\s*$/im },
  { tableIndex: 6, pattern: /headline story in the news section|newspaper is extremely thin/i },
  { tableIndex: 10, pattern: /^Courthouse\s*$/im },
  { tableIndex: 12, pattern: /comments on how happy he is about the recent increase in church attendance|complains about the growth of the church of god's word/i },
] as const;

// Return a candidate for validation. This lookup does not accept a turn or advance the observer.
type FirstReviewScopeSource = (frame: {
  document: Document;
  session: number;
  presentation: BridgePresentation | null;
  statusText: string;
}) => FirstReviewHistoryScope | null;

type CanonicalDocument = {
  document: Document;
  session: number;
  awaitingOpening: boolean;
  revokedReviewInputs: Set<string>;
};

type ReviewLineTarget = {
  document: Document;
  input: FirstReviewInput;
  signature: FirstReviewSignature;
  commands: readonly FirstReviewLineCommand[];
  observedYear?: string;
};

type PresentationState = {
  history: PresentationHistory;
  recovering: boolean;
  reviewTarget?: FirstReviewCharTarget;
  reviewLine?: boolean;
  reviewLineTarget?: ReviewLineTarget;
  reviewPastSimulation?: boolean;
  reviewNativeOnly?: boolean;
};

function FirstReviewContinue({ target, disabled, onContinue, locale, controlled }: {
  target: FirstReviewCharTarget;
  disabled: boolean;
  onContinue: (target: FirstReviewCharTarget) => void;
  locale: Locale;
  controlled: boolean;
}) {
  const pointer = useRef<{ id: number; target: FirstReviewCharTarget } | null>(null);
  const space = useRef<FirstReviewCharTarget | null>(null);
  const activate = (started: FirstReviewCharTarget) => {
    if (sameFirstReviewCharTarget(started, target)) onContinue(started);
  };

  // The button can stay focused as the next prompt arrives. A gesture retains
  // the target it started on, even when the button's props have since changed.
  return <button id="first-review-continue" className="continue-button" lang={locale} type="button" disabled={disabled}
    onPointerDown={(event) => {
      if (!disabled && event.isPrimary && event.button === 0) pointer.current = { id: event.pointerId, target };
    }}
    onPointerCancel={(event) => {
      if (pointer.current?.id === event.pointerId) pointer.current = null;
    }}
    onClick={(event) => {
      const gesture = pointer.current;
      pointer.current = null;
      const native = event.nativeEvent;
      if (event.detail === 0 && !(native instanceof PointerEvent && native.pointerType)) {
        onContinue(target); // Native accessibility activation.
      } else if (event.detail === 1 && gesture && (!(native instanceof PointerEvent) || native.pointerId === gesture.id)) {
        activate(gesture.target);
      }
    }}
    onKeyDown={(event) => {
      if (event.key !== " " && event.key !== "Enter") return;
      event.preventDefault();
      if (event.repeat || event.nativeEvent.isComposing) return;
      if (event.key === " ") space.current = target;
      else onContinue(target);
    }}
    onKeyUp={(event) => {
      if (event.key !== " ") return;
      event.preventDefault();
      const started = space.current;
      space.current = null;
      if (started) activate(started);
    }}
    onBlur={() => { space.current = null; }}
  ><span>{uiText(locale, "continue")}</span>{controlled && <strong>{uiText(locale, "pressAnyKey")}</strong>}</button>;
}

export default function PrismEdition({ readFirstReviewScope }: { readFirstReviewScope?: FirstReviewScopeSource }) {
  const canonicalIframeRef = useRef<HTMLIFrameElement>(null);
  const qaIframeRef = useRef<HTMLIFrameElement>(null);
  const commandRef = useRef<HTMLInputElement>(null);
  const modeRef = useRef<Mode | null>(null);
  const yearRef = useRef<number | null>(null);
  const roomRef = useRef<WorldRoom | null>(null);
  const sceneTextRef = useRef("");
  const sceneCacheRef = useRef(new Map<string, string>());
  const lastCommandRef = useRef("");
  const restartRequestedRef = useRef(false);
  const activeOutletRef = useRef<string | null>(null);
  const visitedYearsRef = useRef<number[]>([]);
  const queueRef = useRef<string[]>([]);
  const lastPackageCueRef = useRef(-1);
  const fieldworkLauncherRef = useRef<HTMLButtonElement>(null);
  const fieldworkCloseRef = useRef<HTMLButtonElement>(null);
  const presentationRef = useRef<HTMLDivElement>(null);
  const followPresentationRef = useRef(true);
  const reviewScrollRef = useRef<{ surface: HTMLDivElement; input: string; manual: boolean; schedule: () => void } | null>(null);
  const canonicalDocumentRef = useRef<CanonicalDocument | null>(null);
  const reviewReadyRef = useRef(false);
  const firstReviewRef = useRef(initializeFirstReview(0));
  const reviewSubmittedRef = useRef<FirstReviewInput | null>(null);
  const reviewDraftRef = useRef<ReviewLineTarget | null>(null);
  const sendingReviewRef = useRef(false);
  const initialSimulationRef = useRef<InitialSimulationState>("unknown");
  const churchElderRef = useRef(createChurchElderState());
  const cinemaRecordingRef = useRef(createCinemaRecordingState());
  const homeRecordingRef = useRef(createHomeRecordingState());
  const transitObservationRef = useRef(createTransitObservationState());
  const transitRecordingRef = useRef(createTransitRecordingState());
  const transitDirectionsBlockedRef = useRef(false);
  const submittedTransitPromptRef = useRef<string | undefined>(undefined);
  const cityHallOfficialRef = useRef<CityHallOfficialPresence>("unknown");
  // The canonical interpreter stays live across QA visits. Its mode history
  // must survive wrapper resets and must never be updated by the QA story.
  const canonicalModeRef = useRef<Mode | null>(null);
  const canonicalDiscoveryBeforeQaRef = useRef<Discovery>(EMPTY_DISCOVERY);

  const [introOpen, setIntroOpen] = useState(true);
  const [returning, setReturning] = useState(false);
  const [playerReady, setPlayerReady] = useState(false);
  const [acceptsInput, setAcceptsInput] = useState(false);
  const [inputKind, setInputKind] = useState<InputKind>("line");
  const [transcript, setTranscript] = useState("");
  const [recentText, setRecentText] = useState("");
  const [sceneText, setSceneText] = useState("");
  const [gridText, setGridText] = useState("");
  const [liveCanonicalPresentation, setLiveCanonicalPresentation] = useState<PresentationHistory[number]["presentation"] | null>(null);
  const [presentationState, commitPresentationState] = useState<PresentationState>({ history: [], recovering: true });
  const presentationStateRef = useRef(presentationState);
  const setPresentationState = useCallback((next: PresentationState) => {
    presentationStateRef.current = next;
    commitPresentationState(next);
  }, []);
  const [transcriptRevision, setTranscriptRevision] = useState(0);
  const [mode, setMode] = useState<Mode | null>(null);
  const [statusLocation, setStatusLocation] = useState<string | null>(null);
  const [designationKnown, setDesignationKnown] = useState(false);
  const [knownModes, setKnownModes] = useState<Mode[]>([]);
  const [year, setYear] = useState<number | null>(null);
  const [room, setRoom] = useState<WorldRoom | null>(null);
  const [discovery, setDiscovery] = useState<Discovery>(EMPTY_DISCOVERY);
  const [command, setCommand] = useState("");
  const [aliasNotice, setAliasNotice] = useState<CommandNotice | null>(null);
  const [commandHistory, setCommandHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [visitedYears, setVisitedYears] = useState<number[]>([]);
  const [availableYears, setAvailableYears] = useState<number[]>([]);
  const [visitedRooms, setVisitedRooms] = useState<Record<string, number>>({});
  const [activePanel, setActivePanel] = useState<Panel>("guide");
  const [contextOpen, setContextOpen] = useState(false);
  const [accessOpen, setAccessOpen] = useState(false);
  const [fontScale, setFontScale] = useState(17);
  const [readingMode, setReadingMode] = useState<ReadingMode>("serif");
  const [interactionLevel, setInteractionLevel] = useState<InteractionLevel>("guided");
  const [highContrast, setHighContrast] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [locale, setLocale] = useState<Locale>("en");
  const [preferencesLoaded, setPreferencesLoaded] = useState(false);
  const [recording, setRecording] = useState(false);
  const [activeOutletCode, setActiveOutletCode] = useState<string | null>(null);
  const [packageItem, setPackageItem] = useState<PackageItem | null>(null);
  const [mapDestinationId, setMapDestinationId] = useState<string | null>(null);
  const [fieldworkOpen, setFieldworkOpen] = useState(false);
  const [fieldworkView, setFieldworkView] = useState<FieldworkView>("map");
  const [shareState, setShareState] = useState<"idle" | "copied" | "shared" | "error">("idle");
  const [noteDraft, setNoteDraft] = useState("");
  const [notes, setNotes] = useState<Note[]>([]);
  const [qaWarningOpen, setQaWarningOpen] = useState(false);
  const [qaEnabled, setQaEnabled] = useState(false);
  const [iframeNonce, setIframeNonce] = useState(0);
  const [debugQueue, setDebugQueue] = useState<string[]>([]);
  const [debugMessage, setDebugMessage] = useState("");
  const [localizedHost, setLocalizedHost] = useState<HTMLElement | null>(null);
  const [initialSimulationState, setInitialSimulationState] = useState<InitialSimulationState>("unknown");
  const [churchElder, setChurchElder] = useState(createChurchElderState);
  const [cinemaRecorded, setCinemaRecorded] = useState(false);
  const [homeRecorded, setHomeRecorded] = useState(false);
  const [transitObservation, setTransitObservation] = useState(createTransitObservationState);
  const [transitRecorded, setTransitRecorded] = useState(false);
  const [transitDirectionsBlocked, setTransitDirectionsBlocked] = useState(false);
  const [homeControlsRoom, setHomeControlsRoom] = useState<string>();
  const [cinemaLineInput, setCinemaLineInput] = useState(false);
  const [cityHallOfficial, setCityHallOfficial] = useState<CityHallOfficialPresence>("unknown");

  const clearReviewDraft = useCallback(() => {
    if (!reviewDraftRef.current) return;
    reviewDraftRef.current = null;
    setCommand("");
    setAliasNotice(null);
  }, []);

  const invalidateFirstReview = useCallback((reason: FirstReviewInvalidation) => {
    const state = firstReviewRef.current;
    firstReviewRef.current = observeFirstReview(state, { type: "invalidate", session: state.session, reason }).state;
    reviewSubmittedRef.current = null;
    reviewReadyRef.current = false;
    clearReviewDraft();
  }, [clearReviewDraft]);

  const markFirstReviewPending = useCallback((command?: string) => {
    const state = firstReviewRef.current;
    const { context } = state;
    if (context.kind !== "active") return;
    const action = command?.trim().toUpperCase();
    const submission: FirstReviewSubmission | undefined =
      action === "ABORT" || action === "WAIT FOR 5 MINUTES" || action === "PEOF"
        ? { action, target: context.current.input }
        : command === " " && context.current.input.kind === "char" ? { action: "Space", target: context.current.input } : undefined;
    if (command !== undefined) reviewSubmittedRef.current = context.current.input;
    firstReviewRef.current = observeFirstReview(state, { type: "pending", session: state.session, submission }).state;
  }, []);

  const rememberCanonicalRestart = useCallback((command: string) => {
    if (/^restart$/i.test(command)) restartRequestedRef.current = true;
    else if (!/^y(?:es)?$/i.test(command)) restartRequestedRef.current = false;
  }, []);

  const resetTransit = useCallback(() => {
    transitObservationRef.current = createTransitObservationState();
    transitRecordingRef.current = createTransitRecordingState();
    submittedTransitPromptRef.current = undefined;
    setTransitObservation(transitObservationRef.current);
    setTransitRecorded(false);
  }, []);
  const markTransitPromptSubmitted = useCallback(() => {
    if (TRANSIT_GUIDANCE_ROOMS.has(roomRef.current?.id ?? "")) {
      submittedTransitPromptRef.current = transitObservationRef.current.turn?.inputId;
    }
  }, []);

  const phase = phaseFor(discovery);
  const displayYear = year && ALL_YEARS.includes(year as (typeof ALL_YEARS)[number]) ? year : null;
  const eraIndex = displayYear && EVIDENCE_YEARS.includes(displayYear as (typeof EVIDENCE_YEARS)[number]) ? EVIDENCE_YEARS.indexOf(displayYear as (typeof EVIDENCE_YEARS)[number]) : -1;
  const outlets = useMemo(() => parseOutlets(transcript), [transcript]);
  const securityChallenge = useMemo(() => parseSecurityChallenge(recentText), [recentText]);
  const selectYearPrompt = useMemo(() => {
    const normalized = recentText.replace(/\s+/g, " ").toLowerCase();
    return normalized.lastIndexOf("select simulation year") > normalized.lastIndexOf("this simulation is based");
  }, [recentText]);
  const yearSelectorActive = selectYearPrompt && availableYears.length > 0;
  const initialFieldworkActive = discovery.simulationEntered && !discovery.partTwo && !presentationState.reviewPastSimulation;
  const initial2041Presentation = mode === "Simulation Mode" && initialFieldworkActive && displayYear === 2041 && initialSimulationState === "active" && !qaEnabled;
  const transitInterior = mode === "Simulation Mode" && transitDirectionsBlocked;
  const confirmedTransitLocation = Boolean(initial2041Presentation && room && statusLocation?.toLowerCase() === room.name.toLowerCase());
  const landmarks = rockvilLandmarks(confirmedTransitLocation);
  const roomExits = useMemo(() => transitInterior ? [] : Object.entries(room?.exits || {}), [room, transitInterior]);
  const recentRooms = useMemo(() => Object.entries(visitedRooms).sort((a, b) => b[1] - a[1]).slice(0, 12), [visitedRooms]);
  const latestSceneText = useMemo(() => {
    const commands = [...recentText.matchAll(/>[ \t]*[^\r\n]+(?:\r?\n|$)/g)];
    const lastCommand = commands.at(-1);
    return lastCommand?.index === undefined ? recentText : recentText.slice(lastCommand.index + lastCommand[0].length);
  }, [recentText]);
  const contextualObjects = useMemo(() => {
    const passage = `${sceneText}\n${latestSceneText}`;
    const lower = passage.toLowerCase();
    const sourceRoomId = mode === "Communications Mode" && activeOutletCode ? OUTLET_SOURCE_ROOMS[activeOutletCode] : mode === "Simulation Mode" ? room?.id : null;
    if ((mode === "Simulation Mode" || mode === "Communications Mode") && !sourceRoomId) return [];
    const blocked = new Set(["it", "you", "room", "area", "something", "nothing", "object", "number", "time", "story", "mode", "office", "building", "wall", "rockvil", "communications mode", "library mode", "interface mode", "simulation mode", "sleep mode", "list of communication outlets"]);
    const genericSynonyms = new Set(["area", "building", "door", "hall", "man", "office", "people", "person", "room", "street", "thing", "woman"]);
    const mentioned = (object: WorldObject) => {
      const terms = [object.name, ...object.synonyms.filter((word) => word.length >= 4 && !genericSynonyms.has(word))];
      return terms.some((term) => new RegExp(`(^|\\W)${term.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|\\W)`, "i").test(lower));
    };
    const directlyAvailable = sourceRoomId ? WORLD_OBJECTS.filter((object) => belongsToSourceRoom(object, sourceRoomId)) : [];
    const directIds = new Set(directlyAvailable.map((object) => object.id));
    const relatedIds = new Set(directlyAvailable.filter(mentioned).flatMap((object) => object.relatedObjectIds));
    const found: WorldObject[] = [];
    for (const object of WORLD_OBJECTS) {
      const name = object.name.replace(/\s+/g, " ").trim();
      if (name.length < 3 || name.length > 42 || blocked.has(name.toLowerCase()) || ROOM_NAMES.has(name.toLowerCase()) || !hasUsefulSceneAction(object, sourceRoomId)) continue;
      if (sourceRoomId && !directIds.has(object.id) && !relatedIds.has(object.id)) continue;
      if (!mentioned(object)) continue;
      if (!actorAppearsPresent(object, passage)) continue;
      if (actorHasDeparted(object, recentText)) continue;
      if (WORLD_OBJECTS.some((candidate) => candidate.flags.includes("ACTORBIT") && candidate.removedObjectIds.includes(object.id) && actorHasDeparted(candidate, recentText))) continue;
      const existing = found.find((candidate) => candidate.name.toLowerCase() === name.toLowerCase());
      if (existing) {
        existing.flags = [...new Set([...existing.flags, ...object.flags])];
        existing.synonyms = [...new Set([...existing.synonyms, ...object.synonyms])];
        existing.adjectives = [...new Set([...existing.adjectives, ...object.adjectives])];
        existing.handledVerbs = [...new Set([...existing.handledVerbs, ...object.handledVerbs])];
        existing.verbGroups = [...existing.verbGroups, ...object.verbGroups].filter((group, index, groups) => groups.findIndex((candidate) => candidate.join("|") === group.join("|")) === index);
        existing.actionRooms = [...new Set([...existing.actionRooms, ...object.actionRooms])];
        existing.globalVerbs = [...new Set([...existing.globalVerbs, ...object.globalVerbs])];
        existing.guaranteedVerbs = [...new Set([...existing.guaranteedVerbs, ...object.guaranteedVerbs])];
        existing.refusalOnlyVerbs = [...new Set([...existing.refusalOnlyVerbs, ...object.refusalOnlyVerbs])];
        existing.relatedObjectIds = [...new Set([...existing.relatedObjectIds, ...object.relatedObjectIds])];
        existing.removedObjectIds = [...new Set([...existing.removedObjectIds, ...object.removedObjectIds])];
        for (const [verb, rooms] of Object.entries(object.verbRooms)) existing.verbRooms[verb] = [...new Set([...(existing.verbRooms[verb] ?? []), ...rooms])];
        existing.commandNoun ||= object.commandNoun;
        existing.action ||= object.action;
        existing.hasText ||= object.hasText;
      } else found.push({ ...object, flags: [...object.flags], synonyms: [...object.synonyms], adjectives: [...object.adjectives], handledVerbs: [...object.handledVerbs], verbGroups: object.verbGroups.map((group) => [...group]), actionRooms: [...object.actionRooms], globalVerbs: [...object.globalVerbs], guaranteedVerbs: [...object.guaranteedVerbs], refusalOnlyVerbs: [...object.refusalOnlyVerbs], relatedObjectIds: [...object.relatedObjectIds], removedObjectIds: [...object.removedObjectIds], verbRooms: Object.fromEntries(Object.entries(object.verbRooms).map(([verb, rooms]) => [verb, [...rooms]])) });
    }
    const sorted = found.sort((a, b) => b.name.split(/\s+/).length - a.name.split(/\s+/).length || b.name.length - a.name.length);
    return sorted.filter((object, index) => !sorted.slice(0, index).some((earlier) => new RegExp(`(^|\\W)${object.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|\\W)`, "i").test(earlier.name))).slice(0, 14);
  }, [activeOutletCode, latestSceneText, mode, recentText, room?.id, sceneText]);
  const describedDirections = useMemo(() => {
    if (transitInterior) return [];
    const lower = sceneText.toLowerCase();
    return ["northeast", "northwest", "southeast", "southwest", "north", "south", "east", "west"]
      .filter((direction) => new RegExp(`\\b${direction}\\b`, "i").test(lower));
  }, [sceneText, transitInterior]);
  const interfacePortIds = useMemo(() => {
    const marker = transcript.lastIndexOf("List of Active Ports:");
    if (marker < 0) return [];
    const list = transcript.slice(marker, marker + 900);
    return INTERFACE_PORTS.filter((port) => port.match.test(list)).map((port) => port.id);
  }, [transcript]);
  const activeOutlet = outlets.find((outlet) => outlet.code === activeOutletCode) || null;
  const mapRoutePreview = useMemo<MapRoutePreview | null>(() => {
    const destination = landmarks.find((landmark) => landmark.id === mapDestinationId);
    if (!destination) return null;
    const route = transitInterior ? null : walkingRoute(room?.id, destination.targetId, displayYear,
      destination.id === "transit" && destination.targetId === "ELM-AND-UNIVERSITY");
    if (!route) return { destination, nextCommand: null, nextPlace: null, steps: 0, arrived: false };
    const next = route[0];
    return { destination, nextCommand: next?.command ?? null, nextPlace: next?.target ?? null, steps: route.length, arrived: route.length === 0 };
  }, [displayYear, landmarks, mapDestinationId, room?.id, transitInterior]);
  const travelOptions = useMemo(() => {
    const options = roomExits.length > 0
      ? roomExits.map(([direction, exit]) => ({ direction, command: exit.command, target: roomNameForYear(exit.targetId, displayYear) || exit.target }))
      : describedDirections.map((direction) => ({ direction: direction.toUpperCase(), command: direction, target: "" }));
    const routeCommand = mapRoutePreview?.nextCommand?.toLowerCase();
    return options
      .map((option) => ({ ...option, routeNext: Boolean(routeCommand && option.command.toLowerCase() === routeCommand) }))
      .sort((a, b) => Number(b.routeNext) - Number(a.routeNext));
  }, [describedDirections, displayYear, mapRoutePreview?.nextCommand, roomExits]);
  const fieldProgress = useMemo(() => {
    const passages = recordedPassages(transcript);
    const recorded = FIELD_RECORDING_RULES.map(({ pattern }) => pattern.test(passages));
    recorded.splice(TRANSIT_ASSIGNMENT_INDEX, 0, transitRecorded);
    return [...recorded, cinemaRecorded, homeRecorded];
  }, [transcript, cinemaRecorded, homeRecorded, transitRecorded]);
  const fieldworkRecordedCount = fieldProgress.filter(Boolean).length;
  const sceneActionObjects = useMemo(() => {
    const available = contextualObjects.filter((object) => object.id !== "GOVERNMENT-OFFICIAL"
      || (initial2041Presentation && room?.id === "CITY-HALL" && inputKind === "line" && cityHallOfficial === "present"));
    const churchAvailable = available.filter((object) => object.id !== "CHURCH-OFFICIAL"
      || (initial2041Presentation && room?.id === "ST-MICHAELS" && inputKind === "line" && churchElder.present));
    // The generic word list collapses "newspaper" into "newspaper dispenser".
    // Keep this approved Buy / Read target within Guided's six visible words.
    const newspaper = OBJECTS_BY_ID.get("NEWSPAPER");
    return initial2041Presentation && room?.id === "BODANSKI-SQUARE" && newspaper
      && churchAvailable.some((object) => object.id === "NEWSPAPER-DISPENSER")
      && !churchAvailable.some((object) => object.id === newspaper.id)
      ? [newspaper, ...churchAvailable]
      : churchAvailable;
  }, [churchElder.present, cityHallOfficial, contextualObjects, initial2041Presentation, inputKind, room?.id]);
  const navigationLocale = initial2041Presentation ? locale : "en";
  const navigationText = (key: Parameters<typeof navigationUiText>[1]) => navigationUiText(navigationLocale, key);
  const navigationPlace = (name: string) => (initial2041Presentation && name === "Skybus Terminal"
    ? transitPlaceName(navigationLocale, "SKYBUS-TERMINAL")
    : undefined) ?? localizeSimulationPlace(navigationLocale, name, initial2041Presentation);
  const navigationPlaceLanguage = (name: string) => navigationPlace(name) !== name ? navigationLocale : "en";
  const navigationDestination = mapRoutePreview ? rockvilLandmarkLabel(navigationLocale, mapRoutePreview.destination, initial2041Presentation) : "";
  const initialInvitationPresentation = !discovery.simulationEntered && !discovery.partTwo;
  const initialSecurityPresentation = !discovery.simulationEntered && !discovery.partTwo;
  const guide = mode === "Communications Mode"
    ? { label: uiText(locale, "communications"), copy: uiText(locale, "communicationsGuideCopy"), localized: true }
    : mode === "Simulation Mode" && initial2041Presentation
      ? { label: uiText(locale, "rockvil"), copy: uiText(locale, "simulationGuideCopy"), localized: true }
      : mode
        ? { ...MODE_COPY[mode], localized: false }
        : { label: uiText(locale, "openingGuideHeading"), copy: uiText(locale, "openingGuideCopy"), localized: true };
  const currentFieldworkLandmark = landmarks.find((landmark) => landmark.assignment !== undefined
    && (initial2041Presentation && landmark.id === "home" ? homeControlsRoom === "LIVING-ROOM" : landmark.targetId === room?.id));
  const currentFieldworkIndex = currentFieldworkLandmark?.assignment;
  const currentFieldworkAssignment = currentFieldworkIndex === undefined ? null : FIELD_ASSIGNMENTS[currentFieldworkIndex];
  const currentFieldworkComplete = currentFieldworkIndex === undefined ? false : fieldProgress[currentFieldworkIndex];
  const showRecordingReminder = interactionLevel === "actions" && initialFieldworkActive && currentFieldworkAssignment && !currentFieldworkComplete
    && !(initial2041Presentation && currentFieldworkIndex === TRANSIT_ASSIGNMENT_INDEX);
  const showTransitGuidance = confirmedTransitLocation && !transitRecorded && TRANSIT_GUIDANCE_ROOMS.has(room?.id ?? "");
  const transitCommands: TransitCommand[] = [];
  if (confirmedTransitLocation && acceptsInput && inputKind === "line" && transitObservation.turn && transitObservation.kind !== "unknown") {
    if (room?.id === "ELM-AND-UNIVERSITY") transitCommands.push("DOWN");
    if (transitObservation.canWait) transitCommands.push("WAIT FOR 1 MINUTE");
    if (transitObservation.canBoard) transitCommands.push("IN");
    if (transitObservation.canAlight) transitCommands.push("OUT");
    if (transitObservation.roomId === "TUBE-JUNCTION") transitCommands.push("UP");
  }
  const yesNoPrompt = useMemo(() => {
    const current = `${latestSceneText}\n${recentText.slice(-1200)}`.replace(/\s+/g, " ").replace(/[>\s]+$/g, "");
    return !presentationState.reviewTarget && !presentationState.reviewNativeOnly && /(?:do you want|would you like|are you sure|do you wish|shall i|is that (?:okay|correct))[^?]*\?\s*(?:\(y\/n\))?$/i.test(current);
  }, [latestSceneText, presentationState.reviewNativeOnly, presentationState.reviewTarget, recentText]);
  const parserCoachKey: UiKey = /i don['’]t know the word|not a verb i recognise|not a verb i recognize/i.test(latestSceneText)
    ? interactionLevel === "classic" ? "shorterNounHelp" : "shorterCommandHelp"
    : /you['’]ll have to be more specific|which .* do you mean/i.test(latestSceneText)
      ? interactionLevel === "classic" ? "specificNounHelp" : "exactObjectHelp"
      : /you can['’]t (?:see|hear) any|not here/i.test(latestSceneText)
        ? "absentObjectHelp"
        : "commandHistoryHelp";
  const draftedDestination = aliasNotice?.key === "routeDrafted"
    ? landmarks.find((landmark) => landmark.id === aliasNotice.destinationId) : undefined;
  const commandHelp = aliasNotice
    ? uiText(locale, aliasNotice.key).replace(aliasNotice.key === "understoodAs" ? "{command}" : "{destination}",
      draftedDestination ? rockvilLandmarkLabel(navigationLocale, draftedDestination, initial2041Presentation) : aliasNotice.value ?? "")
    : uiText(locale, parserCoachKey);
  const libraryDiscovered = knownModes.includes("Library Mode") || /\blibrary mode\b/i.test(transcript);
  const interfaceDiscovered = knownModes.includes("Interface Mode") || /\binterface mode\b/i.test(transcript);

  useEffect(() => {
    try {
      // Story capabilities belong to the active interpreter, never to stale wrapper memory.
      for (const key of ["amfv:designation", "amfv:modes", "amfv:years", "amfv:discoveries"]) localStorage.removeItem(key);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- browser-only session continuity is available after hydration
      setReturning(false);
      setIntroOpen(true);
      setVisitedRooms(JSON.parse(localStorage.getItem("amfv:rooms") || "{}"));
      setCommandHistory(JSON.parse(localStorage.getItem("amfv:history") || "[]"));
      setNotes(JSON.parse(localStorage.getItem("amfv:notes") || "[]"));
      setFontScale(Number(localStorage.getItem("amfv:font-size")) || 17);
      setReadingMode(localStorage.getItem("amfv:reading-mode") === "mono" ? "mono" : "serif");
      const storedInteraction = localStorage.getItem("amfv:interaction-level");
      setInteractionLevel(storedInteraction === "classic" || storedInteraction === "actions" ? storedInteraction : "guided");
      setHighContrast(localStorage.getItem("amfv:contrast") === "true");
      setReduceMotion(localStorage.getItem("amfv:reduce-motion") === "true");
      setLocale(localStorage.getItem("amfv:locale") === "ja" ? "ja" : "en");
    } catch {
      // Storage improves continuity but never blocks the story.
    } finally {
      setPreferencesLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!preferencesLoaded) return;
    try { localStorage.setItem("amfv:locale", locale); } catch { /* optional */ }
  }, [locale, preferencesLoaded]);

  useEffect(() => {
    const currentLocalizedHost = (frame: HTMLIFrameElement | null) => {
      const buffers = [...(frame?.contentDocument?.querySelectorAll("#windowport .BufferWindow") ?? [])];
      return buffers.at(-1)?.querySelector<HTMLElement>(":scope > #amfv-localized-presentation-host") ?? null;
    };
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.data?.channel !== BRIDGE_CHANNEL) return;
      const activeFrame = qaEnabled ? qaIframeRef.current : canonicalIframeRef.current;
      if (event.source !== activeFrame?.contentWindow) return;
      if (event.data.type === "ready" || event.data.type === "localized-host-ready") {
        const previous = presentationStateRef.current;
        const document = activeFrame?.contentDocument;
        if (!qaEnabled && document && document !== canonicalDocumentRef.current?.document && previous.history.length > 0) {
          if (!readFirstReviewScope) invalidateFirstReview("unknown-reconnect");
          reviewReadyRef.current = false;
          setAcceptsInput(false);
          setPresentationState({ history: previous.history, recovering: true,
            reviewPastSimulation: previous.reviewPastSimulation,
            reviewNativeOnly: Boolean(previous.reviewTarget || previous.reviewNativeOnly) });
        }
        setLocalizedHost(currentLocalizedHost(activeFrame));
        if (event.data.type === "ready") setPlayerReady(true);
        return;
      }
      if (event.data.type === "busy") {
        markTransitPromptSubmitted();
        setAcceptsInput(false);
        const previous = presentationStateRef.current;
        if (!qaEnabled) {
          const context = firstReviewRef.current.context;
          if (context.kind === "active" || previous.reviewTarget) {
            invalidateFirstReview("busy-rejected");
            if (previous.reviewTarget) canonicalDocumentRef.current?.revokedReviewInputs.add(previous.reviewTarget.input.id);
            setPresentationState({ history: previous.history, recovering: true,
              reviewPastSimulation: previous.reviewPastSimulation, reviewNativeOnly: Boolean(previous.reviewTarget) });
          }
        }
        return;
      }
      if (event.data.type === "command" && typeof event.data.command === "string") {
        const entered = event.data.command.trim();
        if (!entered) return;
        if (!qaEnabled) {
          rememberCanonicalRestart(entered);
          markFirstReviewPending(entered);
        }
        markTransitPromptSubmitted();
        // Commands entered directly in the visible canonical iframe bypass
        // postCommand(). RESTORE is still a canonical timeline boundary, so
        // invalidate the disposable display cache on this bridge path too.
        if (!qaEnabled && /^restore$/i.test(entered)) {
          invalidateFirstReview("restore");
          setPresentationState({ history: [], recovering: true, reviewPastSimulation: presentationStateRef.current.reviewPastSimulation });
          initialSimulationRef.current = "unknown";
          setInitialSimulationState("unknown");
          cityHallOfficialRef.current = "unknown";
          setCityHallOfficial("unknown");
          churchElderRef.current = createChurchElderState();
          setChurchElder(churchElderRef.current);
          cinemaRecordingRef.current = createCinemaRecordingState();
          setCinemaRecorded(false);
          homeRecordingRef.current = createHomeRecordingState();
          setHomeRecorded(false);
          setHomeControlsRoom(undefined);
          resetTransit();
        }
        if (/^(?:record|ron)$/i.test(entered)) setRecording(true);
        if (/^(?:record off|roff)$/i.test(entered)) setRecording(false);
        lastCommandRef.current = entered;
        if (/^[a-z]{4}$/i.test(entered)) {
          activeOutletRef.current = entered.toUpperCase();
          setActiveOutletCode(entered.toUpperCase());
        }
        setCommandHistory((previous) => {
          const next = previous[0] === entered ? previous : [entered, ...previous].slice(0, 40);
          if (!qaEnabled) try { localStorage.setItem("amfv:history", JSON.stringify(next)); } catch { /* optional */ }
          return next;
        });
        return;
      }
      if (event.data.type !== "transcript") return;
      // Parchment may replace its window tree during startup or rearrange.
      // Rebind the portal target from the same observed lifecycle report.
      setLocalizedHost(currentLocalizedHost(activeFrame));

      const nextPresentation: PresentationHistory[number]["presentation"] | null = [2, 3].includes(event.data.presentation?.version)
        && Array.isArray(event.data.presentation.lines) ? event.data.presentation : null;
      const nextPromptId = nextPresentation?.lines[nextPresentation.activeInput?.line ?? -1]?.id;
      if (submittedTransitPromptRef.current && nextPromptId === submittedTransitPromptRef.current
        && event.data.acceptsInput === true) return;
      const nextTranscript = typeof event.data.text === "string" ? event.data.text : "";
      const nextRecent = typeof event.data.recentText === "string" ? event.data.recentText : nextTranscript.slice(-5000);
      const status = typeof event.data.statusText === "string" ? event.data.statusText : "";
      const previousPresentation = presentationStateRef.current;
      const ready = event.data.acceptsInput === true;
      const reportKind = event.data.inputKind === "char" ? "char" : "line";
      const playerDocument = qaEnabled ? null : activeFrame?.contentDocument ?? null;
      const priorDocument = canonicalDocumentRef.current;
      const documentChanged = Boolean(playerDocument && playerDocument !== priorDocument?.document);
      const pristineOpening = ready && reportKind === "char" && Boolean(openingPresentation(nextPresentation, "en"))
        && !/\*\s*PART\s+(?!I\s*\*)[IVX]+\s*\*/i.test(status);
      const openingRestart = !qaEnabled && pristineOpening && restartRequestedRef.current;
      const confirmedOpening = !readFirstReviewScope && pristineOpening && Boolean(priorDocument?.awaitingOpening);
      const newGeneration = documentChanged || openingRestart || confirmedOpening;
      const session = (priorDocument?.session ?? 0) + (newGeneration ? 1 : 0);
      const priorReview = previousPresentation.history.at(-1)?.firstReview;
      const priorObservation = firstReviewRef.current;
      const activeReview = priorObservation.context;
      const expectedId = activeReview.kind === "active" ? activeReview.current.input.id : previousPresentation.history.at(-1)?.id;
      const submittedId = reviewSubmittedRef.current?.session === session ? reviewSubmittedRef.current.id : undefined;
      const knownInput = nextPromptId ? priorObservation.accepted.get(nextPromptId) : undefined;
      // Exact historical repeats cannot update the room or controls. A QA
      // round trip can leave the same native prompt live with an empty wrapper
      // history. Rebuild ordinary display only from that verified prompt.
      if (!qaEnabled && !readFirstReviewScope && ready && !newGeneration && nextPresentation && knownInput
        && (expectedId !== nextPromptId || nextPromptId === submittedId)
        && (knownInput.stage !== "first-2041" || !firstReviewYear(status) || firstReviewYear(status) === "2041")
        && knownInput.input.kind === reportKind
        && firstReviewFrameMatches({ presentation: nextPresentation, statusText: status }, knownInput, knownInput.stage)) {
        const recoveringDisplay = activeReview.kind === "invalidated" && activeReview.reason === "unknown-reconnect"
          && previousPresentation.recovering && !previousPresentation.history.length && nextPromptId !== submittedId;
        const current = recoveringDisplay ? readLiveFirstReview(playerDocument) : null;
        if (!current || current.statusText !== status || !sameDocumentPresentation(nextPresentation, current.presentation)) return;
      }
      const knownReport = readFirstReviewScope && previousPresentation.history.find((entry) => entry.id === nextPromptId)?.firstReview;
      const verifyDocument = documentChanged || pristineOpening;
      const readLive = !qaEnabled && (verifyDocument || knownReport || priorReview?.input.kind === "char");
      const observedLive = readLive ? readLiveFirstReview(playerDocument) : null;
      const observedLiveInput = observedLive?.presentation.activeInput;
      const observedLiveId = observedLive?.presentation.lines[observedLiveInput?.line ?? -1]?.id;
      // WindowProxy survives navigation. Check its current Document before the
      // scope producer sees a report from a replaced or previously accepted input.
      if (readLive && documentChanged && !ready) return;
      if (readLive && verifyDocument && (!observedLive || observedLiveInput?.kind !== reportKind
        || !sameDocumentPresentation(nextPresentation, observedLive.presentation))) return;
      if (readLive && knownReport && (observedLiveId !== nextPromptId
        || (!ready && previousPresentation.reviewTarget?.input.id !== nextPromptId))) return;
      if (readFirstReviewScope && !documentChanged && !openingRestart && previousPresentation.reviewTarget
        && nextPromptId === previousPresentation.reviewTarget.input.id && firstReviewSpaceConsumed(previousPresentation.reviewTarget)) return;
      const suppliedScope = ready && playerDocument
        ? readFirstReviewScope?.({ document: playerDocument, session, presentation: nextPresentation, statusText: status }) : null;
      const reviewScope = suppliedScope && ["success", "part-ii-quote", "part-ii-line"].includes(suppliedScope.kind) ? suppliedScope : null;
      let live = readLive ? observedLive : reviewScope ? readLiveFirstReview(playerDocument) : null;
      const liveId = live?.presentation.lines[live.presentation.activeInput?.line ?? -1]?.id;
      const freshCanonicalOpening = !qaEnabled && pristineOpening && (documentChanged || openingRestart || Boolean(priorDocument?.awaitingOpening));
      const awaitingOpening = !freshCanonicalOpening && (documentChanged ? Boolean(priorDocument) : Boolean(priorDocument?.awaitingOpening));
      if (ready && playerDocument && (documentChanged || freshCanonicalOpening)) {
        canonicalDocumentRef.current = { document: playerDocument, session, awaitingOpening, revokedReviewInputs: new Set() };
      }
      if (!qaEnabled && ready && newGeneration) {
        firstReviewRef.current = observeFirstReview(firstReviewRef.current, {
          type: "reset", session, reason: openingRestart || confirmedOpening ? "opening-restart" : "player-replaced",
        }).state;
        reviewSubmittedRef.current = null;
        clearReviewDraft();
        if (awaitingOpening) invalidateFirstReview("unknown-reconnect");
      }
      if (freshCanonicalOpening) {
        restartRequestedRef.current = false;
        lastCommandRef.current = "";
        initialSimulationRef.current = "eligible";
        setInitialSimulationState("eligible");
      }
      const revoked = canonicalDocumentRef.current?.revokedReviewInputs;
      let matchedReview = !awaitingOpening && reviewScope && !revoked?.has(reviewScope.input.id)
        && reviewScope.input.session === session && reviewScope.input.kind === reportKind && nextPresentation && live && firstReviewFrameMatches({ presentation: nextPresentation, statusText: status }, reviewScope)
        && firstReviewFrameMatches(live, reviewScope) ? reviewScope : null;
      let reviewRequired = Boolean(reviewScope || knownReport || priorReview?.input.kind === "char");
      if (!ready) reviewReadyRef.current = false;
      if (!qaEnabled && readFirstReviewScope) {
        reviewReadyRef.current = ready && Boolean(matchedReview);
        if (ready && !matchedReview && reviewRequired && previousPresentation.reviewTarget?.input.id === liveId && liveId) revoked?.add(liveId);
      }
      const priorMode = modeRef.current;
      const reviewChapterScreen = !qaEnabled && reportKind === "char"
        && (priorReview?.input.kind === "char" || /\*\s*PART\s+(?!I\s*\*)[IVX]+\s*\*/i.test(status))
        && !/\bMode:/i.test(status);
      const firstReviewContext = firstReviewRef.current.context;
      const confirmedReviewMode = !qaEnabled && !readFirstReviewScope && firstReviewContext.kind === "active"
        ? MODES.find((candidate) => new RegExp(`\\bMode:\\s*${candidate}\\b`, "i").test(status)) : undefined;
      const nextMode = freshCanonicalOpening || reviewChapterScreen ? null : confirmedReviewMode ?? detectMode(status, nextTranscript, priorMode);
      const nextYear = nextMode === "Simulation Mode" ? detectYear(status, nextRecent, yearRef.current) : null;
      const locationMatch = status.match(/Location:\s*([\s\S]*?)(?:Date:|$)/i);
      const nextStatusLocation = locationMatch?.[1].replace(/\s+/g, " ").trim();
      const tubeStatus = isTubeLocation(nextStatusLocation);
      const priorRoom = roomRef.current;
      const first2041LivingRoom = !qaEnabled && nextYear === 2041 && initialSimulationRef.current === "active"
        && nextStatusLocation?.toLowerCase() === "living room";
      let nextRoom = nextMode === "Simulation Mode" && !tubeStatus
        ? first2041LivingRoom ? ROOMS_BY_ID.get("LIVING-ROOM")! : detectRoom(status, priorRoom, lastCommandRef.current, nextRecent)
        : null;
      const displayedStatusLocation = nextStatusLocation && nextStatusLocation.toLowerCase() !== "(undefined)"
        ? displayLocationName(nextStatusLocation)
        : null;

      let nextInitialSimulationState = initialSimulationRef.current;
      if (!qaEnabled) {
        const priorCanonicalMode = canonicalModeRef.current;
        const observedSimulationEntry = /this simulation is based \d+ years hence/i.test(nextTranscript);
        if (/\* part ii \*|simulations are available/i.test(nextTranscript)) {
          nextInitialSimulationState = "complete";
        } else if (priorCanonicalMode === "Simulation Mode" && nextMode !== "Simulation Mode" && nextInitialSimulationState === "active") {
          nextInitialSimulationState = "complete";
        } else if (nextMode === "Simulation Mode" && nextInitialSimulationState === "eligible" && observedSimulationEntry) {
          nextInitialSimulationState = nextYear === 2041 ? "active" : "complete";
        } else if (nextMode === "Simulation Mode" && priorCanonicalMode !== "Simulation Mode" && nextInitialSimulationState !== "eligible") {
          nextInitialSimulationState = "complete";
        }
      }
      const initial2041Scope = !qaEnabled && nextMode === "Simulation Mode" && nextYear === 2041
        && nextInitialSimulationState === "active";
      // A report is only a candidate. In particular, first-2041, WAIT carry
      // and resuming the same prompt can change the target without an event.
      let reviewCandidate = firstReviewRef.current;
      let reviewHistoryTarget: FirstReviewInput | undefined;
      const previousReview = reviewCandidate.context;
      let reviewPastSimulation = !freshCanonicalOpening && Boolean(previousPresentation.reviewPastSimulation
        || previousReview.kind === "finished" || (previousReview.kind === "active" && previousReview.current.stage !== "first-2041"));
      if (!qaEnabled && !readFirstReviewScope && !awaitingOpening) {
        if (!ready) {
          markFirstReviewPending();
        } else {
          const observed = observeFirstReview(reviewCandidate, { type: "stable", session, eligibleFirst2041: initial2041Scope,
            inputKind: reportKind, statusText: status, presentation: nextPresentation });
          const candidate = observed.state.context;
          const invalidReview = candidate.kind === "invalidated" && candidate !== previousReview;
          if (observed.state !== reviewCandidate || observed.event) {
            const target = candidate.kind === "active" ? candidate.current : observed.event;
            live = readLive ? observedLive : readLiveFirstReview(playerDocument);
            const document = canonicalDocumentRef.current;
            const stage = candidate.kind === "active" ? candidate.current.stage : observed.event?.kind;
            const matchesLive = live && (target
              ? !revoked?.has(target.input.id) && firstReviewFrameMatches(live, target, stage)
                && (stage !== "first-2041" || firstReviewYear(live.statusText) === firstReviewYear(status))
              : live.statusText === status && (nextPresentation?.activeInput
                ? sameDocumentPresentation(nextPresentation, live.presentation)
                : !live.presentation.activeInput || (!nextPresentation && previousReview.kind === "active"
                  && firstReviewFrameMatches(live, previousReview.current, previousReview.current.stage))));
            const sameTarget = matchesLive && document?.document === playerDocument && document?.session === session;
            if (!sameTarget) {
              // Keep the accepted predecessor available to the next real
              // response, but suspend assistance while its target is unknown.
              markFirstReviewPending();
              clearReviewDraft();
              reviewReadyRef.current = false;
              const kind = live?.presentation.activeInput?.kind ?? reportKind;
              setPresentationState({ history: previousPresentation.history, recovering: true, reviewPastSimulation,
                reviewNativeOnly: kind === "char" });
              setInputKind(kind);
              setAcceptsInput(false);
              return;
            }
            reviewCandidate = observed.state;
            matchedReview = observed.event;
            reviewHistoryTarget = target?.input;
          }
          reviewRequired = Boolean(matchedReview || (invalidReview && reviewPastSimulation)
            || (!freshCanonicalOpening && reportKind === "char" && priorReview?.input.kind === "char"));
          if (matchedReview?.kind === "aborted") reviewPastSimulation = true;
        }
      }

      if (nextPromptId && ready) submittedTransitPromptRef.current = undefined;
      if (freshCanonicalOpening) {
        lastPackageCueRef.current = -1;
        visitedYearsRef.current = [];
        setDesignationKnown(false);
        setKnownModes([]);
        setVisitedYears([]);
        setAvailableYears([]);
        setVisitedRooms({});
        setNotes([]);
        setCommandHistory([]);
        setRecording(false);
        setActiveOutletCode(null);
        activeOutletRef.current = null;
        sceneTextRef.current = "";
        sceneCacheRef.current.clear();
        cityHallOfficialRef.current = "unknown";
        setCityHallOfficial("unknown");
        churchElderRef.current = createChurchElderState();
        setChurchElder(churchElderRef.current);
        cinemaRecordingRef.current = createCinemaRecordingState();
        setCinemaRecorded(false);
        homeRecordingRef.current = createHomeRecordingState();
        setHomeRecorded(false);
        setHomeControlsRoom(undefined);
        transitDirectionsBlockedRef.current = false;
        resetTransit();
        setSceneText("");
        try {
          for (const key of ["amfv:designation", "amfv:modes", "amfv:years", "amfv:rooms", "amfv:discoveries", "amfv:notes", "amfv:history"]) localStorage.removeItem(key);
        } catch { /* optional */ }
      }
      setPlayerReady(true);
      setReturning(nextTranscript.length > 0 && !pristineOpening);
      setTranscript(nextTranscript);
      const packageCues: Array<{ index: number; item: PackageItem }> = [
        { index: nextTranscript.lastIndexOf("This is the map that you'll find in your"), item: "map" },
        { index: nextTranscript.lastIndexOf("This is the decoder that you'll find in your"), item: "decoder" },
        { index: nextTranscript.lastIndexOf("This is the magazine article that you'll find in your"), item: "manual" },
      ];
      const latestPackageCue = packageCues.sort((a, b) => b.index - a.index)[0];
      if (latestPackageCue.index > lastPackageCueRef.current) {
        lastPackageCueRef.current = latestPackageCue.index;
        setPackageItem(latestPackageCue.item);
      }
      if (nextTranscript.includes("PRISM")) {
        setDesignationKnown(true);
      }
      setRecentText(nextRecent);
      const recentCommands = [...nextRecent.matchAll(/>[ \t]*([^\r\n]+)(?:\r?\n|$)/g)];
      const recentCommand = recentCommands.at(-1);
      const responseAfterCommand = recentCommand?.index === undefined ? nextRecent : nextRecent.slice(recentCommand.index + recentCommand[0].length);
      const liveKind = live?.presentation.activeInput?.kind;
      const transitLine = event.data.inputKind === "line";
      const transitHasStatus = Boolean(nextStatusLocation) && /Mode:\s*Simulation Mode\b/i.test(status);
      const transitAcceptsInput = event.data.acceptsInput === true;
      const nextTransit = observeTransit(transitObservationRef.current, {
        eligible: initial2041Scope && transitLine,
        priorRoomId: priorRoom?.id,
        statusLocation: nextStatusLocation,
        hasStatus: transitHasStatus,
        acceptsInput: transitAcceptsInput,
        presentation: nextPresentation,
      });
      transitObservationRef.current = nextTransit;
      setTransitObservation(nextTransit);

      const reportedTurn = nextMode === "Simulation Mode" && !tubeStatus && transitLine && transitAcceptsInput
        ? nextTransit.turn ?? readTransitTurn(nextPresentation)
        : undefined;
      const heading = reportedTurn?.response[0]?.toLowerCase();
      // A Tube heading alone can suppress routes, but cannot confirm a room.
      // Restore ground routes only when a fresh heading corroborates status.
      if (tubeStatus || isTubeLocation(heading) || isTubeLocation(nextRoom?.name)) {
        transitDirectionsBlockedRef.current = true;
        nextRoom = nextTransit.roomId ? ROOMS_BY_ID.get(nextTransit.roomId) ?? null : null;
      } else if (transitDirectionsBlockedRef.current && nextMode === "Simulation Mode") {
        const confirmedGround = nextRoom && transitHasStatus && (!initial2041Scope || nextTransit.kind === "fresh")
          && (heading === nextStatusLocation?.toLowerCase() || heading === nextRoom.name.toLowerCase());
        if (confirmedGround) {
          transitDirectionsBlockedRef.current = false;
        } else {
          nextRoom = null;
        }
      }
      setTransitDirectionsBlocked(transitDirectionsBlockedRef.current);
      roomRef.current = nextRoom;
      transitRecordingRef.current = observeTransitRecording(transitRecordingRef.current, {
        eligible: initial2041Scope && transitLine,
        hasStatus: transitHasStatus,
        acceptsInput: transitAcceptsInput,
        recording: /\(recording\)/i.test(status),
        presentation: nextPresentation,
        transit: nextTransit,
      });
      setTransitRecorded(transitRecordingRef.current.complete);
      // Only exact status names can scope ground copy. Tube names require the
      // observation adapter because individual stations have the same heading.
      const transitRoom = initial2041Scope && transitLine && transitHasStatus && nextTransit.kind !== "unknown"
        ? tubeStatus ? nextTransit.roomId
          : nextStatusLocation?.toLowerCase() === nextRoom?.name.toLowerCase() ? nextRoom?.id : undefined
        : undefined;
      let officialPresence = cityHallOfficialRef.current;
      if (!initial2041Scope || nextRoom?.id !== "CITY-HALL" || event.data.inputKind !== "line") {
        if (officialPresence !== "departed") officialPresence = "unknown";
      } else if (event.data.acceptsInput && officialPresence !== "departed") {
        const official = OBJECTS_BY_ID.get("GOVERNMENT-OFFICIAL")!;
        const responseLines = responseAfterCommand.split(/\r?\n/).map((line: string) => line.replace(/\s+/g, " ").trim());
        if (actorHasDeparted(official, responseAfterCommand)) officialPresence = "departed";
        else if (responseLines.includes(CITY_HALL_OFFICIAL_PRESENT)) officialPresence = "present";
        else if (/^look$/i.test(lastCommandRef.current.trim())) officialPresence = "unknown";
      }
      cityHallOfficialRef.current = officialPresence;
      setCityHallOfficial(officialPresence);
      const enteredCommand = lastCommandRef.current.trim().toLowerCase();
      const enteredOutlet = parseOutlets(nextTranscript).find((outlet) => outlet.code.toLowerCase() === enteredCommand)?.code ?? null;
      const sceneChanged = Boolean(nextRoom && nextRoom.id !== priorRoom?.id)
        || /^(?:n|s|e|w|u|d|ne|nw|se|sw|north|south|east|west|up|down|in|out)$/.test(enteredCommand)
        || Boolean(enteredOutlet)
        || /^(?:enter|walk)\b/.test(enteredCommand)
        || /this simulation is based \d+ years hence/i.test(responseAfterCommand);
      const sceneKey = nextMode === "Communications Mode" && (enteredOutlet || activeOutletRef.current)
        ? `comm:${enteredOutlet || activeOutletRef.current}`
        : nextMode === "Simulation Mode"
          ? `sim:${nextYear || "?"}:${nextRoom?.id || nextStatusLocation || "?"}`
          : nextMode || "opening";
      // Keep the establishing passage stable. Follow-up replies often contain metaphors
      // or references to absent things; those must never become clickable suggestions.
      if (freshCanonicalOpening || sceneChanged || enteredCommand === "look" || !sceneTextRef.current) {
        const response = responseAfterCommand.trim();
        const cached = sceneCacheRef.current.get(sceneKey);
        const responseHasDescription = response.length >= 80 || enteredCommand === "look" || !cached;
        sceneTextRef.current = responseHasDescription ? response : cached;
        if (responseHasDescription && response) sceneCacheRef.current.set(sceneKey, response);
      }
      setSceneText(sceneTextRef.current);
      setGridText(typeof event.data.gridText === "string" ? event.data.gridText : "");
      // Raw current response and echo identity belong to this visit; cached
      // sceneText and translated history are never presence evidence.
      const nextChurchElder = observeChurchElder(churchElderRef.current, {
        eligible: initial2041Scope && nextStatusLocation?.toLowerCase() === "st. michael's",
        roomId: nextRoom?.id,
        inputKind: event.data.inputKind,
        acceptsInput: typeof event.data.acceptsInput === "boolean" ? event.data.acceptsInput : undefined,
        hasStatus: Boolean(nextStatusLocation),
        turnId: churchEchoId(nextPresentation),
        command: recentCommand?.[1] ?? "",
        response: responseAfterCommand,
      });
      churchElderRef.current = nextChurchElder;
      setChurchElder(nextChurchElder);
      cinemaRecordingRef.current = observeCinemaRecording(cinemaRecordingRef.current, {
        eligible: initial2041Scope && event.data.inputKind === "line", roomId: nextRoom?.id, hasStatus: nextStatusLocation?.toLowerCase() === "cinema",
        recording: /\(recording\)/i.test(status), acceptsInput: Boolean(event.data.acceptsInput), presentation: nextPresentation,
      });
      setCinemaRecorded(cinemaRecordingRef.current.complete);
      setCinemaLineInput(event.data.inputKind === "line" && nextStatusLocation?.toLowerCase() === "cinema");
      const homeRoom = initial2041Scope && /Mode:\s*Simulation Mode\b/i.test(status) && nextRoom
        && nextStatusLocation?.toLowerCase() === nextRoom.name.toLowerCase() ? nextRoom.id : undefined;
      const homeLine = event.data.inputKind === "line" && hasStableHomeInput(nextPresentation);
      homeRecordingRef.current = observeHomeRecording(homeRecordingRef.current, {
        eligible: initial2041Scope && event.data.inputKind === "line", roomId: homeRoom, hasStatus: Boolean(homeRoom),
        recording: /\(recording\)/i.test(status), acceptsInput: event.data.acceptsInput === true, presentation: nextPresentation,
      });
      setHomeRecorded(homeRecordingRef.current.complete);
      setHomeControlsRoom(homeLine ? homeRoom : undefined);
      // Keep the accepted history through processing and fall back to native
      // ownership when a stable review frame cannot be represented safely.
      let acceptCurrentReport = true;
      if (!qaEnabled && ready) {
        setLiveCanonicalPresentation(nextPresentation);
        const reconciliation = awaitingOpening || (!freshCanonicalOpening && reviewRequired && !matchedReview)
          ? { history: previousPresentation.history, representable: false }
          : reconcilePresentationHistory(previousPresentation.history, nextPresentation, {
            cityHall2041: initial2041Scope ? nextRoom?.id : undefined,
            powerStation2041: initial2041Scope ? nextRoom?.id : undefined,
            church2041: initial2041Scope ? nextRoom?.id : undefined,
            cinema2041: initial2041Scope && reportKind === "line" && Boolean(nextStatusLocation) ? nextRoom?.id : undefined,
            home2041: homeLine ? homeRoom : undefined,
            transit2041: transitRoom,
            firstReview: matchedReview ?? undefined,
            originalStory: reviewPastSimulation && !matchedReview,
            openingRestart: freshCanonicalOpening,
          });
        const lastEntry = reconciliation.history.at(-1);
        const representable = reconciliation.representable && (!reviewHistoryTarget
          || (lastEntry?.id === reviewHistoryTarget.id && lastEntry.presentation.activeInput?.kind === reviewHistoryTarget.kind));
        const reviewTarget: FirstReviewCharTarget | undefined = representable && playerDocument
          && matchedReview?.input.kind === "char" && (matchedReview.kind === "success" || matchedReview.kind === "part-ii-quote")
          ? { document: playerDocument, input: { ...matchedReview.input, kind: "char" }, stage: matchedReview.kind, signature: matchedReview.signature }
          : undefined;
        if (!readFirstReviewScope) {
          if (reviewHistoryTarget && !representable) {
            invalidateFirstReview("conflicting");
          } else if (reviewCandidate.context.kind === "invalidated" && reviewCandidate.context !== previousReview) {
            invalidateFirstReview(reviewCandidate.context.reason);
          } else {
            const previousInput = previousReview.kind === "active" ? previousReview.current.input : undefined;
            if (reviewHistoryTarget && (!previousInput || !sameFirstReviewInput(previousInput, reviewHistoryTarget))) {
              clearReviewDraft();
              reviewSubmittedRef.current = null;
            }
            firstReviewRef.current = reviewCandidate;
            reviewReadyRef.current = representable && Boolean(matchedReview);
          }
        }
        acceptCurrentReport = !reviewHistoryTarget || representable;
        if (acceptCurrentReport) canonicalModeRef.current = nextMode;
        // This report's live input was verified above. A history rejection
        // can bar a new scope, but a verified exit still ends the old one.
        const closesInitialScope = initialSimulationRef.current === "active" && nextInitialSimulationState === "complete";
        if ((acceptCurrentReport || closesInitialScope) && nextInitialSimulationState !== initialSimulationRef.current) {
          initialSimulationRef.current = nextInitialSimulationState;
          setInitialSimulationState(nextInitialSimulationState);
        }
        const context = firstReviewRef.current.context;
        const commands = availableFirstReviewActions(firstReviewRef.current).filter((action) => action !== "Space");
        const reviewLineTarget = representable && playerDocument && context.kind === "active" && reviewHistoryTarget
          && sameFirstReviewInput(reviewHistoryTarget, context.current.input) && context.current.input.kind === "line" && commands.length
          ? { document: playerDocument, input: context.current.input, signature: context.current.signature, commands,
            observedYear: firstReviewYear(status) } : undefined;
        setPresentationState({ history: representable ? reconciliation.history : previousPresentation.history, recovering: !representable, reviewTarget,
          reviewLineTarget, reviewPastSimulation,
          reviewLine: representable && matchedReview?.kind === "part-ii-line",
          reviewNativeOnly: !freshCanonicalOpening && (awaitingOpening || reviewRequired) && !reviewTarget && (liveKind ?? reportKind) === "char" });
      }
      if (acceptCurrentReport && (ready || firstReviewRef.current.context.kind !== "active")) {
        modeRef.current = nextMode;
        yearRef.current = nextYear;
      }
      setTranscriptRevision((revision) => revision + 1);
      setMode(nextMode);
      if (nextMode !== "Simulation Mode") setFieldworkOpen(false);
      if (nextMode !== "Communications Mode") {
        activeOutletRef.current = null;
        setActiveOutletCode(null);
      }
      setStatusLocation(displayedStatusLocation);
      setYear(nextYear);
      setRoom(nextRoom);
      setRecording(/\(recording\)/i.test(status));
      setInputKind(reviewRequired && liveKind ? liveKind : reportKind);
      setAcceptsInput(Boolean(event.data.acceptsInput));

      if (nextMode) {
        setKnownModes((previous) => {
          if (previous.includes(nextMode)) return previous;
          const next = [...previous, nextMode];
          return next;
        });
      }

      setDiscovery((previous) => {
        if (!acceptCurrentReport) return previous;
        const next = progressFromTranscript(freshCanonicalOpening ? EMPTY_DISCOVERY : previous, nextTranscript);
        if (!qaEnabled && !readFirstReviewScope && ready && matchedReview
          && (matchedReview.kind === "part-ii-line" || matchedReview.kind === "part-ii-quote")
          && !presentationStateRef.current.recovering) next.partTwo = true;
        return next;
      });

      setAvailableYears((previous) => detectAvailableYears(nextTranscript, freshCanonicalOpening ? [] : previous));

      if (nextYear && !visitedYearsRef.current.includes(nextYear)) {
        const next = [...new Set([...visitedYearsRef.current, nextYear])].sort();
        visitedYearsRef.current = next;
        setVisitedYears(next);
        setAvailableYears((previous) => [...new Set([...previous, nextYear])].sort());
      }

      if (nextRoom && nextRoom.id !== priorRoom?.id) {
        setVisitedRooms((previous) => {
          const roomName = displayedStatusLocation || nextRoom.name;
          const next = { ...previous, [roomName]: (previous[roomName] || 0) + 1 };
          if (!qaEnabled) try { localStorage.setItem("amfv:rooms", JSON.stringify(next)); } catch { /* optional */ }
          return next;
        });
      }
    };
    window.addEventListener("message", onMessage);
    // The server-rendered iframe may publish its initial state before this
    // effect hydrates. Replay the existing read-only observation once the
    // listener is attached; later VM startup still uses the ordinary reports.
    const activeFrame = qaEnabled ? qaIframeRef.current : canonicalIframeRef.current;
    activeFrame?.contentWindow?.postMessage({ channel: BRIDGE_CHANNEL, type: "request-state" }, window.location.origin);
    return () => window.removeEventListener("message", onMessage);
  }, [clearReviewDraft, invalidateFirstReview, markFirstReviewPending, markTransitPromptSubmitted, qaEnabled, readFirstReviewScope,
    rememberCanonicalRestart, resetTransit, setPresentationState]);

  useEffect(() => {
    if (!playerReady) return;
    const activeFrame = qaEnabled ? qaIframeRef.current : canonicalIframeRef.current;
    activeFrame?.contentWindow?.postMessage({
      channel: BRIDGE_CHANNEL, type: "preferences", fontScale, readingMode, highContrast, reduceMotion,
    }, window.location.origin);
    try {
      localStorage.setItem("amfv:font-size", String(fontScale));
      localStorage.setItem("amfv:reading-mode", readingMode);
      localStorage.setItem("amfv:interaction-level", interactionLevel);
      localStorage.setItem("amfv:contrast", String(highContrast));
      localStorage.setItem("amfv:reduce-motion", String(reduceMotion));
    } catch { /* optional */ }
  }, [fontScale, readingMode, interactionLevel, highContrast, reduceMotion, playerReady, qaEnabled]);

  const postCommand = (value: string, raw = false, focus: "command" | "preserve" = "command", target?: ReviewLineTarget) => {
    const activeFrame = qaEnabled ? qaIframeRef.current : canonicalIframeRef.current;
    if (!activeFrame?.contentWindow) return false;
    const normalized = raw ? value : normalizeCommand(value);
    if (target) {
      if (qaEnabled || sendingReviewRef.current || !isCurrentReviewLine(target)) return false;
      sendingReviewRef.current = true;
      try {
        const sent = sendFirstReviewLine(activeFrame, target, normalized, (frame, reserve) => {
          if (!isCurrentReviewLine(target) || !matchesReviewYear(frame.statusText, target)) return false;
          if (reserve) markFirstReviewPending(normalized);
          return true;
        });
        if (!sent) {
          revokeReviewLine();
          return false;
        }
      } finally {
        sendingReviewRef.current = false;
      }
    }
    lastCommandRef.current = normalized.trim();
    if (!qaEnabled) {
      if (lastCommandRef.current) rememberCanonicalRestart(lastCommandRef.current);
      markFirstReviewPending(normalized);
    }
    markTransitPromptSubmitted();
    // RESTORE may replace the canonical timeline without retaining the command
    // echo in the restored transcript. Drop the session-only display cache at
    // submission, before Parchment opens its canonical file interaction.
    if (!qaEnabled && /^restore$/i.test(normalized.trim())) {
      invalidateFirstReview("restore");
      setPresentationState({ history: [], recovering: true, reviewPastSimulation: presentationStateRef.current.reviewPastSimulation });
      initialSimulationRef.current = "unknown";
      setInitialSimulationState("unknown");
      cityHallOfficialRef.current = "unknown";
      setCityHallOfficial("unknown");
      churchElderRef.current = createChurchElderState();
      setChurchElder(churchElderRef.current);
      cinemaRecordingRef.current = createCinemaRecordingState();
      setCinemaRecorded(false);
      homeRecordingRef.current = createHomeRecordingState();
      setHomeRecorded(false);
      setHomeControlsRoom(undefined);
      resetTransit();
    }
    setAcceptsInput(false);
    if (!target) activeFrame.contentWindow.postMessage({ channel: BRIDGE_CHANNEL, type: "command", command: normalized }, window.location.origin);
    if (focus === "command") setTimeout(() => commandRef.current?.focus(), 120);
    return true;
  };

  const sendCommand = (raw: string, focus: "command" | "preserve" = "command", target?: ReviewLineTarget) => {
    if (!acceptsInput || inputKind !== "line" || !raw.trim()) return;
    if (!qaEnabled) {
      if (!target) {
        const live = readLiveFirstReview(canonicalIframeRef.current?.contentDocument ?? null);
        if (live && live.presentation.activeInput?.kind !== "line") return;
      }
      const submitted = reviewSubmittedRef.current;
      const context = firstReviewRef.current.context;
      if (context.kind === "active" && submitted && sameFirstReviewInput(submitted, context.current.input)) return;
    }
    const normalized = normalizeCommand(raw);
    setAliasNotice(normalized.toLowerCase() !== raw.trim().toLowerCase() ? { key: "understoodAs", value: normalized } : null);
    if (normalized === "record") setRecording(true);
    if (normalized === "record off") setRecording(false);
    if (/^[a-z]{4}$/i.test(normalized) && outlets.some((outlet) => outlet.code === normalized.toUpperCase())) {
      activeOutletRef.current = normalized.toUpperCase();
      setActiveOutletCode(normalized.toUpperCase());
    }
    if (!postCommand(normalized, false, focus, target)) return;
    reviewDraftRef.current = null;
    setCommand("");
    setHistoryIndex(-1);
  };

  const draftSceneCommand = (value: string) => {
    setCommand(value);
    setAliasNotice({ key: "draftedFromPassage" });
    window.setTimeout(() => commandRef.current?.focus(), 40);
  };

  const useTransitCommand = (value: TransitCommand) => {
    if (submittedTransitPromptRef.current || !transitCommands.includes(value)) return;
    if (interactionLevel === "guided") draftSceneCommand(value);
    else if (interactionLevel === "actions") sendCommand(value);
  };

  const isCurrentReviewLine = (target: ReviewLineTarget) => {
    const current = presentationStateRef.current.reviewLineTarget;
    return Boolean(current && current.document === target.document && sameFirstReviewInput(current.input, target.input)
      && canonicalIframeRef.current?.contentDocument === target.document && availableFirstReviewActions(firstReviewRef.current).length);
  };

  const matchesReviewYear = (status: string, target: ReviewLineTarget) => {
    const year = firstReviewYear(status);
    return !target.commands.includes("ABORT") || year === "2041"
      || (target.observedYear === undefined && !/\bDate:/i.test(status));
  };

  const revokeReviewLine = () => {
    invalidateFirstReview("target-changed");
    const previous = presentationStateRef.current;
    setPresentationState({ history: previous.history, recovering: true, reviewPastSimulation: previous.reviewPastSimulation });
    setAcceptsInput(false);
  };

  const chooseFirstReviewCommand = (value: FirstReviewLineCommand, target: ReviewLineTarget) => {
    if (!acceptsInput || inputKind !== "line" || !availableFirstReviewActions(firstReviewRef.current).includes(value)
      || !isCurrentReviewLine(target)) return;
    if (interactionLevel === "guided") {
      const live = readLiveFirstReview(target.document);
      if (!live || !firstReviewFrameMatches(live, target) || !matchesReviewYear(live.statusText, target)) {
        revokeReviewLine();
        return;
      }
      reviewDraftRef.current = target;
      draftSceneCommand(value);
    } else if (interactionLevel === "actions") sendCommand(value, "command", target);
  };

  const chooseInteractionLevel = (value: InteractionLevel) => {
    if (value !== "guided") clearReviewDraft();
    setInteractionLevel(value);
    if (value === "classic" && activePanel === "context") setActivePanel("guide");
    if (value === "classic") setFieldworkOpen(false);
    try { localStorage.setItem("amfv:interaction-level", value); } catch { /* optional */ }
  };

  const selectMapLandmark = (landmark: RockvilLandmark) => setMapDestinationId(landmark.id);

  const openFieldwork = (view: FieldworkView = "map") => {
    setFieldworkView(view);
    setContextOpen(false);
    setAccessOpen(false);
    setFieldworkOpen(true);
  };

  const closeFieldwork = () => {
    setFieldworkOpen(false);
    window.setTimeout(() => fieldworkLauncherRef.current?.focus(), 60);
  };

  const plotFieldworkAssignment = (destination: RockvilLandmark) => {
    selectMapLandmark(destination);
    setFieldworkView("map");
  };

  const handleShare = async () => {
    const finish = (state: "copied" | "shared" | "error") => {
      setShareState(state);
      window.setTimeout(() => setShareState("idle"), 2600);
    };
    try {
      if (navigator.share) {
        await navigator.share({ title: "A Mind Forever Voyaging", text: SHARE_TEXT, url: SHARE_URL });
        finish("shared");
      } else {
        await navigator.clipboard.writeText(SHARE_URL);
        finish("copied");
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      try {
        await navigator.clipboard.writeText(SHARE_URL);
        finish("copied");
      } catch {
        finish("error");
      }
    }
  };

  const useMapRouteStep = () => {
    if (!mapRoutePreview?.nextCommand || !acceptsInput || inputKind !== "line") return;
    if (interactionLevel === "guided") {
      setCommand(mapRoutePreview.nextCommand);
      setAliasNotice({ key: "routeDrafted", value: mapRoutePreview.destination.label, destinationId: mapRoutePreview.destination.id });
      setFieldworkOpen(false);
      window.setTimeout(() => commandRef.current?.focus(), 40);
    } else {
      sendCommand(mapRoutePreview.nextCommand, "preserve");
    }
    setPackageItem(null);
  };

  useEffect(() => {
    if (!fieldworkOpen) return;
    fieldworkCloseRef.current?.focus();
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        setFieldworkOpen(false);
        window.setTimeout(() => fieldworkLauncherRef.current?.focus(), 60);
      }
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [fieldworkOpen]);

  useEffect(() => {
    queueRef.current = debugQueue;
    if (!debugQueue.length || !acceptsInput || !qaEnabled) return;
    const timer = window.setTimeout(() => {
      const next = queueRef.current[0];
      if (!next) return;
      setDebugQueue((previous) => previous.slice(1));
      if (next === "@continue") {
        if (inputKind === "char") postCommand(" ", true);
        return;
      }
      if (inputKind === "char") {
        setDebugQueue((previous) => [next, ...previous]);
        postCommand(" ", true);
        return;
      }
      setDebugMessage(`Running: ${next}`);
      postCommand(next);
    }, 220);
    return () => window.clearTimeout(timer);
  // Queue advancement is deliberately clocked by bridge readiness/revisions; postCommand is the transport, not a trigger.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [acceptsInput, debugQueue, inputKind, qaEnabled, transcriptRevision]);

  const submitCommand = (event: FormEvent) => {
    event.preventDefault();
    sendCommand(command, "command", reviewDraftRef.current ?? undefined);
  };

  const navigateHistory = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!commandHistory.length || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    event.preventDefault();
    const nextIndex = event.key === "ArrowUp" ? Math.min(historyIndex + 1, commandHistory.length - 1) : Math.max(historyIndex - 1, -1);
    setHistoryIndex(nextIndex);
    setCommand(nextIndex === -1 ? "" : commandHistory[nextIndex]);
  };

  const begin = () => {
    setReturning(true);
    setIntroOpen(false);
    setTimeout(() => commandRef.current?.focus(), 140);
  };

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
      else await document.exitFullscreen();
    } catch { /* optional */ }
  };

  const addNote = (includePassage = false) => {
    const text = noteDraft.trim() || (includePassage ? "Passage captured for comparison." : "");
    if (!text) return;
    const note: Note = { id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, text, quote: includePassage ? concisePassage(recentText) : undefined, year: displayYear, room: displayLocationName(statusLocation) || room?.name || null };
    setNotes((previous) => {
      const next = [note, ...previous];
      if (!qaEnabled) try { localStorage.setItem("amfv:notes", JSON.stringify(next)); } catch { /* optional */ }
      return next;
    });
    setNoteDraft("");
  };

  const removeNote = (id: string) => setNotes((previous) => {
    const next = previous.filter((note) => note.id !== id);
    if (!qaEnabled) try { localStorage.setItem("amfv:notes", JSON.stringify(next)); } catch { /* optional */ }
    return next;
  });

  const runDebugCheckpoint = (label: string, commands: string[]) => {
    resetWrapperForStory();
    setDebugMessage(`Loading checkpoint: ${label}`);
    setIframeNonce((value) => value + 1);
    window.setTimeout(() => setDebugQueue(commands), 80);
  };

  const resetWrapperForStory = () => {
    if (!qaEnabled) invalidateFirstReview("unknown-reconnect");
    lastPackageCueRef.current = -1;
    modeRef.current = null;
    yearRef.current = null;
    roomRef.current = null;
    visitedYearsRef.current = [];
    setPlayerReady(false);
    setAcceptsInput(false);
    setMode(null);
    setStatusLocation(null);
    setDesignationKnown(false);
    setYear(null);
    setRoom(null);
    setTranscript("");
    setRecentText("");
    setInputKind("line");
    sceneTextRef.current = "";
    sceneCacheRef.current.clear();
    cityHallOfficialRef.current = "unknown";
    setCityHallOfficial("unknown");
    churchElderRef.current = createChurchElderState();
    setChurchElder(churchElderRef.current);
    cinemaRecordingRef.current = createCinemaRecordingState();
    setCinemaRecorded(false);
    homeRecordingRef.current = createHomeRecordingState();
    setHomeRecorded(false);
    setHomeControlsRoom(undefined);
    transitDirectionsBlockedRef.current = false;
    setTransitDirectionsBlocked(false);
    resetTransit();
    setSceneText("");
    setGridText("");
    setPresentationState({ history: [], recovering: true, reviewPastSimulation: presentationStateRef.current.reviewPastSimulation });
    setKnownModes([]);
    setDiscovery(EMPTY_DISCOVERY);
    setCommand("");
    setAliasNotice(null);
    setCommandHistory([]);
    setHistoryIndex(-1);
    setVisitedYears([]);
    setAvailableYears([]);
    setVisitedRooms({});
    setRecording(false);
    setPackageItem(null);
    setMapDestinationId(null);
    setFieldworkOpen(false);
    setFieldworkView("map");
    setNoteDraft("");
    activeOutletRef.current = null;
    setActiveOutletCode(null);
    setDebugQueue([]);
  };

  const enableQa = () => {
    canonicalDiscoveryBeforeQaRef.current = discovery;
    resetWrapperForStory();
    setQaEnabled(true);
    setQaWarningOpen(false);
    setActivePanel("debug");
    setContextOpen(true);
    setIframeNonce((value) => value + 1);
  };

  const returnToCanonical = () => {
    resetWrapperForStory();
    setDiscovery(canonicalDiscoveryBeforeQaRef.current);
    setQaEnabled(false);
    setActivePanel("guide");
    setContextOpen(false);
    window.setTimeout(() => canonicalIframeRef.current?.contentWindow?.postMessage({ channel: BRIDGE_CHANNEL, type: "request-state" }, window.location.origin), 120);
  };

  const restartQa = () => {
    resetWrapperForStory();
    setIframeNonce((value) => value + 1);
    setDebugMessage("Fresh QA story loaded.");
  };

  const simulationInvitationSeen = qaEnabled
    ? discovery.simulationCleared
    : /programming team has finished entering the parameters for the plan|simulation mode at any time/i.test(transcript);
  const panelTabs: Array<{ id: Panel; label: string }> = [
    { id: "guide", label: uiText(locale, "companionAssist") },
    ...(interactionLevel !== "classic" ? [{ id: "context" as Panel, label: mode === "Library Mode" ? "Files" : mode === "Interface Mode" ? "Systems" : mode === "Simulation Mode" && initial2041Presentation ? uiText(locale, "explore") : mode === "Simulation Mode" ? "Explore" : uiText(locale, "companionSignals") }] : []),
    ...(simulationInvitationSeen ? [{ id: "evidence" as Panel, label: discovery.simulationEntered ? "Evidence" : "Field brief" }] : []),
    { id: "package", label: uiText(locale, "package") },
    { id: "about", label: uiText(locale, "companionAbout") },
    ...(qaEnabled ? [{ id: "debug" as Panel, label: "Debug" }] : []),
  ];

  const baseActions: Array<[string, string]> = mode === "Library Mode" ? []
    : mode === "Simulation Mode" && initial2041Presentation ? [[uiText(locale, "simulationLook"), "look"], [uiText(locale, recording ? "stopRecording" : "record"), recording ? "record off" : "record"], [uiText(locale, "inventory"), "inventory"], [uiText(locale, "wait"), "wait"], [uiText(locale, "abort"), "abort"]]
    : mode === "Simulation Mode" ? [["Look", "look"], [recording ? "Stop recording" : "Record", recording ? "record off" : "record"], ["Inventory", "inventory"], ["Wait", "wait"], ["Abort", "abort"]]
    : mode === "Interface Mode" ? [["Look", "look"], ["Read active ports", "read list of active ports"]]
    : mode === "Sleep Mode" ? [["Return to signals", "enter communications mode"]]
    : [[uiText(locale, "look"), "look"], [uiText(locale, "displayOutlets"), "display outlets"]];
  if (mode === "Communications Mode" && libraryDiscovered) baseActions.push([uiText(locale, "openLibrary"), "enter library mode"]);
  if (mode === "Communications Mode" && interfaceDiscovered) baseActions.push([uiText(locale, "inspectInterfaces"), "enter interface mode"]);
  for (const knownMode of knownModes) {
    if (knownMode !== mode && knownMode !== "Simulation Mode" && !baseActions.some(([, command]) => command === `enter ${knownMode.toLowerCase()}`)) {
      const modeLabel = !initial2041Presentation ? knownMode.replace(" Mode", "")
        : knownMode === "Communications Mode" ? (locale === "ja" ? "通信" : "Communications")
          : knownMode === "Library Mode" ? (locale === "ja" ? "ライブラリ" : "Library")
            : knownMode === "Interface Mode" ? (locale === "ja" ? "インターフェース" : "Interface")
              : locale === "ja" ? "スリープ" : "Sleep";
      baseActions.push([modeLabel, `enter ${knownMode.toLowerCase()}`]);
    }
  }
  const reviewLineTarget = presentationState.reviewLineTarget;
  const officeReviewAction = reviewLineTarget?.commands.includes("PEOF") && interactionLevel !== "classic";
  const simulationReady = simulationInvitationSeen && !reviewLineTarget && mode === "Communications Mode" && phase !== "witness" && phase !== "lockdown";
  const simulationPrompt = phase === "epilogue"
    ? { kicker: "Simulation Controller ready", title: "Begin the final voyage", detail: "The New Plan simulation is ready." }
    : phase === "comparative"
      ? { kicker: "Simulation archive available", title: "Choose another horizon", detail: "Re-enter to select an available simulation." }
      : initialInvitationPresentation
        ? { kicker: uiText(locale, "simulationAvailable"), title: uiText(locale, "simulationBeginObservations"), detail: uiText(locale, "simulationBriefSaved") }
        : { kicker: "Simulation Mode available", title: "Begin the requested observations", detail: "Perelman’s field brief is saved beside the story." };

  const phaseLabel: Record<Phase, string> = {
    signal: uiText(locale, "incoming"),
    awakened: uiText(locale, "prismOnline"),
    origin: "Personal archive",
    field: "Simulation",
    comparative: "Simulation archive",
    witness: "Review complete",
    lockdown: "Restricted",
    epilogue: "Epilogue",
  };
  const systemActivity = uiText(locale, acceptsInput ? (inputKind === "char" ? "keyRequested" : "awaitingInput") : (playerReady ? "processing" : "initializing"));
  const currentRoomName = displayLocationName(statusLocation) || room?.name || null;
  const currentNavigationPlace = currentRoomName
    ? (confirmedTransitLocation && transitPlaceName(navigationLocale, room?.id)) || navigationPlace(currentRoomName)
    : null;
  const currentPlace = mode === "Simulation Mode" && currentRoomName
    ? currentNavigationPlace
    : mode === "Communications Mode" && activeOutlet ? localizeOutletLabel(locale, activeOutlet.code, activeOutlet.name) : null;
  const hasLocalizedCurrentPlace = locale !== "en" && currentPlace !== currentRoomName;
  const currentNavigationLanguage = !currentRoomName || currentNavigationPlace !== currentRoomName ? navigationLocale : "en";
  const openingOrCommunications = !mode || mode === "Communications Mode";
  const assisted = interactionLevel !== "classic";
  const assistedSecurity = assisted && inputKind === "line" && Boolean(securityChallenge);
  const assistedYearSelector = assisted && inputKind === "line" && yearSelectorActive;
  const blockingOverlayOpen = introOpen || qaWarningOpen || Boolean(packageItem) || fieldworkOpen;
  const { reviewTarget, reviewNativeOnly } = presentationState;
  const nativeReviewCharacter = !readFirstReviewScope && inputKind === "char" && (reviewNativeOnly || (reviewTarget && !assisted));
  const reviewControls = assisted && inputKind === "line" && reviewLineTarget && !blockingOverlayOpen
    ? <FirstReviewControls locale={locale} level={interactionLevel} commands={reviewLineTarget.commands}
      disabled={!acceptsInput} onCommand={(value) => chooseFirstReviewCommand(value, reviewLineTarget)} />
    : null;
  const presentedStory = useMemo(() => (locale === "ja" || presentationState.reviewTarget || presentationState.reviewLine) && !presentationState.recovering
    ? projectPresentationHistory(presentationState.history, locale, readFirstReviewScope ? "en" : locale)
    : [], [locale, presentationState, readFirstReviewScope]);
  const livePresentation = liveCanonicalPresentation;
  const localizedMode = presentedStory.length > 0 && !qaEnabled && !presentationState.recovering && !nativeReviewCharacter;
  const lastReview = presentationState.history.at(-1)?.firstReview;
  const reviewStage = lastReview?.kind;
  const reviewViewportInput = !readFirstReviewScope && lastReview
    && (reviewStage === "success" || reviewStage === "part-ii-quote" || reviewStage === "missing-transit" || reviewStage === "part-ii-line")
    ? `${lastReview.input.session}:${lastReview.input.id}:${reviewStage}` : undefined;
  const reviewLayout = reviewViewportInput && `${reviewViewportInput}:${locale}`;
  const reviewStartEntry = reviewViewportInput && (reviewStage === "success" || reviewStage === "part-ii-quote")
    ? lastReview?.input.id : undefined;

  useEffect(() => {
    const frame = canonicalIframeRef.current;
    frame?.contentWindow?.postMessage({
      channel: BRIDGE_CHANNEL,
      type: "presentation-mode",
      mode: localizedMode ? "localized" : "canonical",
    }, window.location.origin);
  }, [localizedHost, localizedMode]);

  useEffect(() => {
    if (!localizedHost) return;
    localizedHost.setAttribute("lang", locale);
    localizedHost.setAttribute("aria-label", locale === "ja" ? "日本語ストーリー表示" : "Story presentation");
  }, [locale, localizedHost]);

  const continueReview = (target: FirstReviewCharTarget) => {
    const frame = canonicalIframeRef.current;
    const isCurrent = () => {
      const documentState = canonicalDocumentRef.current;
      return canonicalIframeRef.current === frame && reviewReadyRef.current
        && sameFirstReviewCharTarget(presentationStateRef.current.reviewTarget, target)
        && documentState?.document === target.document && documentState.session === target.input.session
        && !documentState.revokedReviewInputs.has(target.input.id);
    };
    if (!frame || sendingReviewRef.current || !isCurrent()) return;

    sendingReviewRef.current = true;
    try {
      const result = sendFirstReviewSpace(frame, target, isCurrent);
      if (!isCurrent() || result === "already-consumed") return;
      reviewReadyRef.current = false;
      if (result === "unavailable") {
        invalidateFirstReview("target-changed");
        canonicalDocumentRef.current?.revokedReviewInputs.add(target.input.id);
        const previous = presentationStateRef.current;
        setPresentationState({ history: previous.history, recovering: true, reviewPastSimulation: previous.reviewPastSimulation, reviewNativeOnly: true });
      } else {
        markFirstReviewPending(" ");
        setAcceptsInput(false);
      }
    } finally {
      sendingReviewRef.current = false;
    }
  };

  useEffect(() => {
    const surface = presentationRef.current;
    if (surface && !reviewViewportInput && followPresentationRef.current) surface.scrollTop = surface.scrollHeight;
  }, [presentedStory.length, reviewViewportInput]);

  useEffect(() => {
    const surface = presentationRef.current;
    const player = surface?.ownerDocument.defaultView;
    if (!reviewViewportInput || !reviewLayout || !localizedMode || !surface || !player) {
      reviewScrollRef.current = null;
      return;
    }
    const previous = reviewScrollRef.current;
    let active = true;
    let animation: number | undefined;
    const reading = { surface, input: reviewViewportInput,
      manual: previous?.surface === surface && previous.input === reviewViewportInput && previous.manual,
      schedule: () => {
        if (!active || reading.manual || animation !== undefined) return;
        animation = player.requestAnimationFrame(() => {
          animation = undefined;
          revealReview();
        });
      },
    };
    // The portal can mount while the bridge still hides its host. Restore the
    // current input once the surface has a layout, even with unchanged history.
    const revealReview = () => {
      if (!active || reading.manual || presentationRef.current !== surface || surface.dataset.reviewReading !== reviewLayout
        || canonicalIframeRef.current?.contentDocument !== surface.ownerDocument || !surface.clientHeight) return;
      const start = surface.querySelector("[data-review-reading-start]");
      // Open long evaluations at the start. Align the quote itself so the
      // original blank lines and bottom padding cannot push its opening under the Grid.
      const target = start
        ? surface.scrollTop + start.getBoundingClientRect().top - surface.getBoundingClientRect().top
          - Number.parseFloat(getComputedStyle(surface).paddingTop)
        : surface.scrollHeight;
      const clamped = Math.max(0, Math.min(target, surface.scrollHeight - surface.clientHeight));
      if (Math.abs(surface.scrollTop - clamped) >= 1) surface.scrollTop = clamped;
      followPresentationRef.current = true;
    };
    reviewScrollRef.current = reading;
    revealReview();
    const resize = new ResizeObserver(reading.schedule);
    resize.observe(surface);
    if (surface.firstElementChild) resize.observe(surface.firstElementChild);
    return () => {
      active = false;
      if (animation !== undefined) player.cancelAnimationFrame(animation);
      resize.disconnect();
    };
  }, [localizedHost, localizedMode, reviewLayout, reviewViewportInput]);

  const noteReviewScroll = (surface: HTMLDivElement) => {
    const reading = reviewScrollRef.current;
    if (reading?.surface === surface && reading.input === reviewViewportInput && surface.scrollHeight > surface.clientHeight) {
      reading.manual = true;
    }
  };

  return (
    <main className="prism-edition" data-era={displayYear ?? "system"} data-phase={phase} data-mode={(mode || "opening").replace(" Mode", "").toLowerCase()} data-context-open={contextOpen} data-contrast={highContrast ? "high" : "standard"} data-reduce-motion={reduceMotion} data-qa={qaEnabled ? "true" : "false"}>
      <a className="skip-link" href={nativeReviewCharacter ? "#canonical-story" : reviewTarget ? "#first-review-continue" : "#command-input"} lang={locale}>{uiText(locale, "skipInteractionControls")}</a>

      <aside className="identity-rail" aria-labelledby="identity-rail-label" aria-hidden={blockingOverlayOpen} inert={blockingOverlayOpen ? true : undefined}>
        <span id="identity-rail-label" hidden lang={locale}>{uiText(locale, "storyContext")}</span>
        <button className="wordmark" lang={locale} type="button" onClick={() => setIntroOpen(true)} aria-label={uiText(locale, "openTitleInformation")}>
          <span lang="en">A MIND</span><span lang="en">FOREVER</span><span lang="en">VOYAGING</span>
        </button>
        <p className="edition-mark" lang={locale}>{locale === "ja" ? <>インタラクティブ小説 · <span lang="en">Release 79</span></> : uiText(locale, "editionSubtitle")}</p>
        <div className="era-art" aria-hidden="true"><div className="era-art-image" /><div className="scanline" /><span className="era-caption" lang={phase === "signal" || phase === "awakened" ? locale : "en"}>{phase === "signal" ? uiText(locale, "communicationChannel") : phase === "awakened" ? locale === "ja" ? <><span lang="en">PRISM</span> / オンライン</> : uiText(locale, "prismOnlineCaption") : phase === "origin" ? "PERSONAL / ARCHIVE" : phase === "field" ? `${displayYear || "LIVE"} / ROCKVIL` : phase === "comparative" ? "SIMULATION / ARCHIVE" : phase === "lockdown" ? "CHANNELS / RESTRICTED" : phase === "epilogue" ? "MEMORY / CONTINUING" : "EVIDENCE / REVIEW"}</span></div>

        {designationKnown || discovery.identityKnown ? <section className="rail-section" aria-labelledby="identity-heading">
          <div className="section-kicker" id="identity-heading" lang={locale}>{uiText(locale, "designation")}</div>
          <div className="identity-readout"><span className="pulse-dot" /><div><strong lang="en">PRISM</strong><small lang={locale}>{uiText(locale, discovery.identityKnown ? "cognitiveSystemOnline" : "communicationsActive")}</small></div></div>
        </section> : <section className="rail-section carrier-readout"><span className="pulse-dot" /><div lang={locale}><span className="section-kicker">{uiText(locale, "carrier")}</span><strong>{uiText(locale, "receiving")}</strong></div></section>}
        {mode && <section className="rail-section" aria-labelledby="mode-heading">
          <div className="section-kicker" id="mode-heading" lang={locale}>{uiText(locale, "currentMode")}</div>
          <strong className="mode-readout" lang={mode === "Communications Mode" ? locale : "en"}>{mode === "Communications Mode" ? uiText(locale, "communications") : mode.replace(" Mode", "")}</strong><span className="mode-subreadout" lang={guide.localized ? locale : "en"}>{guide.label}</span>
        </section>}
        {visitedYears.length > 0 && <section className="rail-section timeline-section" aria-labelledby="timeline-heading">
          <div className="section-kicker" id="timeline-heading">Observed horizons</div>
          <ol className="era-timeline">
            {visitedYears.map((observedYear, index) => <li key={observedYear} className={observedYear === displayYear ? "current" : "visited"}><span className="timeline-node">{observedYear === displayYear ? "●" : index + 1}</span><span>{observedYear}</span></li>)}
          </ol>
          {availableYears.filter((available) => !visitedYears.includes(available)).length > 0 && <p className="timeline-available">Available by the story: {availableYears.filter((available) => !visitedYears.includes(available)).join(" · ")}</p>}
        </section>}
        <div className="rail-footer"><span lang="en">{qaEnabled ? "NONCANONICAL QA BUILD" : uiText(locale, "releaseSerial")}</span><button lang={locale} type="button" onClick={() => { setActivePanel("about"); setContextOpen(true); }}>{uiText(locale, "aboutRelease")}</button></div>
      </aside>

      <section className="experience-shell" aria-labelledby="experience-shell-label" aria-hidden={blockingOverlayOpen} inert={blockingOverlayOpen ? true : undefined}>
        <span id="experience-shell-label" hidden lang={locale}>{uiText(locale, "interactiveStory")}</span>
        <header className="console-header">
          <div className="location-block" aria-live="polite"><span className="section-kicker" lang={phase === "signal" || phase === "awakened" ? locale : "en"}>{phase === "awakened" && locale === "ja" ? <><span lang="en">PRISM</span> オンライン</> : phaseLabel[phase]}</span><strong lang={companionHeaderLanguage(locale, mode, phase, (mode === "Communications Mode" && Boolean(currentPlace)) || hasLocalizedCurrentPlace)}>{currentPlace || (phase === "origin" ? "Personal archive" : phase === "comparative" ? "Simulation archive" : phase === "witness" ? "Review channel" : phase === "lockdown" ? "Restricted system" : phase === "epilogue" ? "A final voyage" : mode ? guide.label : uiText(locale, "openingTransmission"))}</strong><span lang={activeOutlet ? locale : hasLocalizedCurrentPlace ? locale : !displayYear && mode !== "Simulation Mode" && !["origin", "comparative", "witness", "lockdown", "epilogue"].includes(phase) ? locale : "en"}>{displayYear ? `${displayYear} · ${currentPlace || "Rockvil"}` : activeOutlet ? <>{locale === "ja" ? "アウトレット " : "OUTLET "}<span lang="en">{activeOutlet.code}</span></> : phase === "origin" ? "Memory files" : phase === "comparative" ? "Visited horizons" : phase === "witness" ? "Findings received" : phase === "lockdown" ? "External control detected" : phase === "epilogue" ? "Memory continuing" : mode === "Simulation Mode" ? "Locating…" : discovery.identityKnown ? uiText(locale, "projectDate2031") : uiText(locale, "carrierLocked")}</span></div>
          {phase === "lockdown" && <div className="lockdown-banner">CHANNELS RESTRICTED</div>}
          <div className="system-state" lang={locale} aria-label={uiText(locale, acceptsInput ? "storyReady" : "storyProcessing")}><span className={acceptsInput ? "state-light ready" : "state-light"}></span><span>{systemActivity}</span></div>
          <div className="header-actions" lang={locale}>
            <button type="button" onClick={() => setContextOpen((value) => !value)} aria-pressed={contextOpen} aria-label={uiText(locale, "toggleCompanion")} title={uiText(locale, "toggleCompanion")}>◫<span>{uiText(locale, "companion")}</span></button>
            <button type="button" onClick={() => setPackageItem("map")} aria-label={uiText(locale, "openPackage")} title={uiText(locale, "openPackage")}>▧<span>{uiText(locale, "package")}</span></button>
            <button type="button" onClick={() => setAccessOpen((value) => !value)} aria-expanded={accessOpen} aria-label={uiText(locale, "readingSettings")} title={uiText(locale, "readingSettings")}>Aa<span>{uiText(locale, "settings")}</span></button>
            <button className="share-control" type="button" onClick={handleShare} aria-label={uiText(locale, "shareEdition")} title={uiText(locale, "shareEdition")}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="5" r="2.4" /><circle cx="6" cy="12" r="2.4" /><circle cx="18" cy="19" r="2.4" /><path d="m8.1 10.8 7.7-4.5M8.1 13.2l7.7 4.5" /></svg><span>{uiText(locale, "share")}</span></button>
            <button type="button" onClick={toggleFullscreen} aria-label={uiText(locale, "toggleFullscreen")} title={uiText(locale, "toggleFullscreen")}>↗<span>{uiText(locale, "fullscreen")}</span></button>
          </div>
        </header>

        {accessOpen && <section className="access-panel" lang={locale} aria-label={uiText(locale, "readingSettings")}>
          <div><span>{uiText(locale, "language")}</span><div className="segmented"><button type="button" lang="en" className={locale === "en" ? "active" : ""} aria-pressed={locale === "en"} onClick={() => setLocale("en")}>English</button><button type="button" lang="ja" className={locale === "ja" ? "active" : ""} aria-pressed={locale === "ja"} onClick={() => setLocale("ja")}>日本語</button></div></div>
          <div className="interaction-setting"><span>{uiText(locale, "playControls")}</span><div className="segmented interaction-segments">{([['classic', 'classic'], ['guided', 'guided'], ['actions', 'actionMenus']] as Array<[InteractionLevel, "classic" | "guided" | "actionMenus"]>).map(([value, key]) => <button key={value} type="button" className={interactionLevel === value ? "active" : ""} aria-pressed={interactionLevel === value} onClick={() => chooseInteractionLevel(value)}>{uiText(locale, key)}</button>)}</div><small>{uiText(locale, interactionLevel === "classic" ? "classicDescription" : interactionLevel === "guided" ? "guidedDescription" : "actionMenusDescription")}</small></div>
          <div><span>{uiText(locale, "textSize")}</span><div className="segmented">{[15, 17, 20, 23].map((size) => <button key={size} type="button" className={fontScale === size ? "active" : ""} onClick={() => setFontScale(size)}>{size === 15 ? "S" : size === 17 ? "M" : size === 20 ? "L" : "XL"}</button>)}</div></div>
          <label><input type="checkbox" checked={readingMode === "mono"} onChange={(event) => setReadingMode(event.target.checked ? "mono" : "serif")} /> {uiText(locale, "monospacedText")}</label>
          <label><input type="checkbox" checked={highContrast} onChange={(event) => setHighContrast(event.target.checked)} /> {uiText(locale, "highContrast")}</label>
          <label><input type="checkbox" checked={reduceMotion} onChange={(event) => setReduceMotion(event.target.checked)} /> {uiText(locale, "reduceMotion")}</label>
        </section>}

        <div className="story-frame-wrap">
          {!playerReady && <div className="player-loading" lang={locale}><span className="loading-prism">◇</span><p>{uiText(locale, "opening")}</p></div>}
          <span id="canonical-story-label" hidden lang={locale}>{locale === "ja" ? <><span lang="en">A Mind Forever Voyaging</span> — オリジナル版 <span lang="en">Release 79</span></> : uiText(locale, "canonicalStoryTitle")}</span>
          <iframe id="canonical-story" ref={canonicalIframeRef} className={`story-frame${qaEnabled ? " story-frame-hidden" : ""}`} src="/player.html" title={uiText(locale, "canonicalStoryTitle")} aria-labelledby="canonical-story-label" aria-hidden={qaEnabled} sandbox="allow-scripts allow-same-origin allow-downloads allow-modals" />
          {qaEnabled && <iframe key={`qa-${iframeNonce}`} ref={qaIframeRef} className="story-frame" src={`/player.html?qa=1&run=${iframeNonce}`} title="A Mind Forever Voyaging — noncanonical QA story" sandbox="allow-scripts allow-same-origin allow-downloads allow-modals" />}
          {localizedMode && localizedHost && createPortal(<>
          {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- Observe how the browser scrolls this viewport without adding a control. */}
          <div ref={presentationRef} className="story-presentation-scroll" data-review-reading={reviewLayout}
            onWheel={(event) => {
              // Chromium can apply the wheel delta before delivering the event.
              if (event.isTrusted && !event.ctrlKey && event.deltaY !== 0 && Math.abs(event.deltaY) >= Math.abs(event.deltaX)) {
                noteReviewScroll(event.currentTarget);
              }
            }}
            onKeyDown={(event) => {
              if (event.isTrusted && event.target === event.currentTarget && !event.defaultPrevented
                && ["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key)) noteReviewScroll(event.currentTarget);
            }}
            onPointerDown={(event) => {
              const surface = event.currentTarget;
              const right = surface.getBoundingClientRect().left + surface.clientLeft + surface.clientWidth;
              if (event.isTrusted && (event.button === 1 || (event.button === 0 && event.clientX >= right))) noteReviewScroll(surface);
            }}
            onTouchMove={(event) => { if (event.isTrusted) noteReviewScroll(event.currentTarget); }}
            onScroll={(event) => {
              const node = event.currentTarget;
              const reading = reviewScrollRef.current;
              if (reading?.surface === node && reading.input === reviewViewportInput && !reading.manual) {
                reading.schedule();
                return;
              }
              followPresentationRef.current = node.scrollHeight - node.scrollTop - node.clientHeight < 48;
            }}>
          <div className="story-presentation-content">
            {presentedStory.flatMap((entry) => entry.blocks.map((block, blockIndex) => block.kind === "heading"
              ? <h2 key={`${entry.entryId}-${blockIndex}`} className="story-presentation-heading" lang={block.text === block.canonicalText ? "en" : undefined}>{block.text}</h2>
              : block.kind === "title"
                ? <p key={`${entry.entryId}-${blockIndex}`} className="story-presentation-title" lang={block.text === block.canonicalText ? "en" : undefined}><strong>{block.text}</strong></p>
                : block.kind === "quote"
                ? <blockquote key={`${entry.entryId}-${blockIndex}`} className="story-presentation-quote" lang={block.text === block.canonicalText ? "en" : undefined}
                    data-review-reading-start={entry.entryId === reviewStartEntry ? "" : undefined}><p>{block.text}</p>{block.attribution && <cite lang={block.canonicalAttribution === block.attribution ? "en" : undefined}>{block.attribution}</cite>}</blockquote>
                : block.kind === "prompt"
                  ? <p key={`${entry.entryId}-${blockIndex}`} className="story-presentation-prompt" lang={block.text === block.canonicalText ? "en" : undefined}>{block.text}</p>
                  : block.kind === "security-prompt"
                    ? <p key={`${entry.entryId}-${blockIndex}`} className="story-presentation-prompt"><span lang={block.text === block.canonicalText ? "en" : locale}>{block.text}</span>{" "}<strong lang="en">{block.securityChallenge?.color} {block.securityChallenge?.innerNumber}</strong></p>
                  : block.kind === "command"
                    ? <p key={`${entry.entryId}-${blockIndex}`} className="story-presentation-command" lang="en"><code>&gt; {block.text}</code></p>
                    : block.kind === "spacer"
                      ? <div key={`${entry.entryId}-${blockIndex}`} className="story-presentation-spacer" aria-hidden="true" />
                      : block.kind === "list"
                        ? <ul key={`${entry.entryId}-${blockIndex}`} className="story-presentation-list">{block.items?.map((item, itemIndex) => {
                          const original = item === block.canonicalItems?.[itemIndex];
                          const code = !original && entry.firstReview?.kind === "part-ii-line" ? /([（(](?:PPCC|RCRO|PEOF|PCAF|MACO|WNNF)[）)])$/.exec(item) : null;
                          return <li key={`${entry.entryId}-${blockIndex}-${itemIndex}`} lang={original ? "en" : undefined}>
                            {code ? <>{item.slice(0, code.index)}<span lang="en">{code[0]}</span></> : item}
                          </li>;
                        })}</ul>
                        : <p key={`${entry.entryId}-${blockIndex}`} className="story-presentation-prose" lang={block.text === block.canonicalText ? "en" : undefined}
                            data-review-reading-start={entry.entryId === reviewStartEntry && reviewStage === "success"
                              && blockIndex === entry.blocks.findIndex(({ kind }) => kind === "prose") ? "" : undefined}>{block.text}</p>))}
          </div>
          {livePresentation?.activeInput?.kind === "line" && <div className="story-presentation-active-prompt" lang={locale} aria-label={uiText(locale, "currentGamePrompt")}>&gt;</div>}
          </div>
          </>, localizedHost)}
          <div className="story-vignette" aria-hidden="true" />
        </div>

        <section className="command-deck" aria-labelledby="story-controls-label">
          <span id="story-controls-label" hidden lang={locale}>{uiText(locale, "storyControls")}</span>
          {assistedSecurity && securityChallenge && inputKind === "line" && <section className="security-decoder" lang={initialSecurityPresentation ? locale : "en"} aria-label={initialSecurityPresentation ? uiText(locale, "securityCodeDecoder") : "Security code decoder"}>
            <div className="decoder-seal" lang="en" style={{ "--decoder-color": securityChallenge.color.toLowerCase().replace(" ", "-") } as React.CSSProperties}><span>{securityChallenge.color}</span><strong>{securityChallenge.inner}</strong></div>
            <div><span className="section-kicker">{initialSecurityPresentation ? uiText(locale, "securityDecoder") : "Security decoder"}</span><h2 lang="en">{securityChallenge.color} · {securityChallenge.inner}</h2><p>{initialSecurityPresentation ? uiText(locale, "securityDecoderInstructions") : "Turn the wheel to align the color and inner number, or submit the matching outer number."}</p></div>
            <button type="button" onClick={() => sendCommand(String(securityChallenge.answer))} disabled={!acceptsInput}>{initialSecurityPresentation && locale === "ja" ? <>コード <strong>{securityChallenge.answer}</strong> を送信</> : <>Submit code <strong>{securityChallenge.answer}</strong></>}</button>
          </section>}

          {assistedYearSelector && !assistedSecurity && inputKind === "line" && <section className="year-selector" aria-label="Select a simulation year">
            <div><span className="section-kicker">Simulation archive</span><h2>Choose a year.</h2></div>
            <div>{availableYears.map((availableYear) => <button type="button" key={availableYear} onClick={() => sendCommand(String(availableYear))} disabled={!acceptsInput}><strong>{availableYear}</strong><span>{availableYear - 2031} years hence</span></button>)}</div>
          </section>}

          {!assistedSecurity && !assistedYearSelector && assisted && inputKind === "line" && mode === "Communications Mode" && outlets.length > 0 && <section className="outlet-switcher" lang={locale} aria-label={uiText(locale, "communicationOutlets")}>
            <div className="inline-tool-heading"><span>{uiText(locale, "communicationOutlets")}</span><button type="button" onClick={() => sendCommand("display outlets")} disabled={!acceptsInput}>{uiText(locale, "refreshOutlets")}</button></div>
            <div>{outlets.filter(({ code }) => !(officeReviewAction && code === "PEOF")).map((outlet) => <button type="button" key={outlet.code} className={activeOutletCode === outlet.code ? "active" : ""} onClick={() => sendCommand(outlet.code)} disabled={!acceptsInput}><span lang="en">{outlet.code}</span><strong>{localizeOutletLabel(locale, outlet.code, outlet.name)}</strong></button>)}</div>
          </section>}

          {!assistedSecurity && !assistedYearSelector && assisted && inputKind === "line" && mode === "Simulation Mode" && discovery.simulationEntered && (travelOptions.length === 0 || showRecordingReminder) && <section className="fieldwork-launcher" lang={initial2041Presentation ? locale : "en"} aria-label={initialFieldworkActive ? initial2041Presentation ? uiText(locale, "mapFieldworkBriefLabel") : "Rockvil map and fieldwork brief" : "Rockvil map"}>
            {travelOptions.length === 0 && <button ref={fieldworkLauncherRef} className="open-fieldwork" type="button" onClick={() => openFieldwork("map")}><span className="fieldwork-map-icon" aria-hidden="true"><i /><i /><i /></span><span><small>{initialFieldworkActive ? initial2041Presentation ? uiText(locale, "fieldwork") : "Fieldwork" : "Navigation"}</small><strong>{initialFieldworkActive ? initial2041Presentation ? uiText(locale, "mapRecordingBrief") : "Map & recording brief" : "Rockvil map"}</strong><em>{initialFieldworkActive ? recordedProgress(initial2041Presentation ? locale : "en", fieldworkRecordedCount) : mapRoutePreview ? `Route: ${mapRoutePreview.destination.label}` : "Choose a destination"}</em></span><b>{initial2041Presentation ? uiText(locale, "open") : "Open"} <span aria-hidden="true">→</span></b></button>}
            {showRecordingReminder && <div className={`record-reminder ${recording ? "active" : ""}`}><span className="record-reminder-light" aria-hidden="true" /><div><small>{initial2041Presentation ? uiText(locale, recording ? "recordingNow" : "recordingOff") : recording ? "Recording now" : "Recording is off"}</small><strong>{simulationAssignment(initial2041Presentation ? locale : "en", currentFieldworkIndex!)}</strong><span>{initial2041Presentation ? uiText(locale, recording ? "recordingCompleteHint" : "recordingStartHint") : recording ? "Complete the experience; the brief will check itself." : "Start RECORD before you complete this experience."}</span></div>{recording ? <b>● RECORDING</b> : <button type="button" onClick={() => sendCommand("record")} disabled={!acceptsInput}>{initial2041Presentation ? uiText(locale, "startRecording") : "Start recording"}</button>}</div>}
          </section>}

          {!assistedSecurity && !assistedYearSelector && assisted && inputKind === "line" && mode === "Simulation Mode" && travelOptions.length > 0 && <section className={`movement-compass ${mapRoutePreview && !mapRoutePreview.arrived ? "has-route" : ""}`} lang={navigationLocale} aria-label={navigationText("directions")}>
            <div className="travel-heading">
              <div className="travel-location"><span>{navigationText("youAreAt")}</span><strong lang={currentNavigationLanguage}>{currentNavigationPlace ?? navigationText("currentScene")}</strong></div>
              {mapRoutePreview && !mapRoutePreview.arrived && <div className="route-thread" role="status"><span>{navigationText("routeTo")}</span><strong lang={navigationDestination !== mapRoutePreview.destination.label ? navigationLocale : "en"}>{navigationDestination}</strong><small>{mapRoutePreview.nextCommand ? navigationSteps(navigationLocale, mapRoutePreview.steps) : navigationText("continueRoute")}</small><button type="button" onClick={() => setMapDestinationId(null)} aria-label={navigationText("clearRoute")}>×</button></div>}
              <button ref={fieldworkLauncherRef} className="compact-map-button" type="button" onClick={() => openFieldwork("map")}><span className="mini-map" aria-hidden="true">⌁</span><span><strong>{navigationText(mapRoutePreview && !mapRoutePreview.arrived ? "changeRoute" : "mapRoutes")}</strong>{initialFieldworkActive && <small>{recordedProgress(navigationLocale, fieldworkRecordedCount, true)}</small>}</span></button>
            </div>
            <div className="compass-grid" aria-label={mapRoutePreview?.nextCommand ? navigationRouteLabel(navigationLocale, navigationDestination, mapRoutePreview.nextCommand) : navigationText("exits")}>
              {travelOptions.map((exit) => <button type="button" key={exit.command} className={`compass-exit ${exit.routeNext ? "route-next" : ""}`} onClick={() => sendCommand(exit.command)} disabled={!acceptsInput}><span><i aria-hidden="true">{DIRECTION_ARROWS[exit.direction] || "→"}</i><b>{DIRECTION_LABELS[exit.direction] || exit.direction}</b></span>{exit.target && <strong lang={navigationPlaceLanguage(exit.target)}>{navigationPlace(exit.target)}</strong>}{exit.routeNext && <em>{navigationText("next")}</em>}</button>)}
            </div>
          </section>}

          {!assistedSecurity && !assistedYearSelector && assisted && inputKind === "line" && mode === "Interface Mode" && interfacePortIds.length > 0 && <section className="interface-shortcuts" aria-label="Connected systems">
            <div className="inline-tool-heading"><span>Connected systems</span><button type="button" onClick={() => { setActivePanel("context"); setContextOpen(true); }}>Open controls</button></div>
            <div>{interfacePortIds.map((id) => { const port = INTERFACE_PORTS.find((candidate) => candidate.id === id)!; return <button type="button" key={id} onClick={() => sendCommand(`${port.name}, status`)} disabled={!acceptsInput}><span className="system-node" /><strong>{port.name}</strong><small>Status</small></button>; })}</div>
          </section>}

          {!assistedSecurity && !assistedYearSelector && yesNoPrompt && <div className="answer-buttons" role="group" lang={locale} aria-label={uiText(locale, "answerQuestion")}><span>{uiText(locale, "answer")}</span><button type="button" onClick={() => postCommand("y", true)} disabled={!acceptsInput}>{uiText(locale, "yes")}</button><button type="button" onClick={() => postCommand("n", true)} disabled={!acceptsInput}>{uiText(locale, "no")}</button></div>}

          {!assistedSecurity && !assistedYearSelector && !yesNoPrompt && assisted && inputKind === "line" && simulationReady && <section className="simulation-ready" lang={initialInvitationPresentation ? locale : "en"} aria-label={initialInvitationPresentation ? uiText(locale, "simulationAvailable") : simulationPrompt.kicker}>
            <div><span className="section-kicker">{simulationPrompt.kicker}</span><strong>{simulationPrompt.title}</strong><small>{simulationPrompt.detail}</small></div>
            <button type="button" onClick={() => sendCommand("enter simulation mode")} disabled={!acceptsInput}>{initialInvitationPresentation ? uiText(locale, "enterSimulation") : "Enter Simulation Mode"} <span aria-hidden="true">→</span></button>
          </section>}

          {!assistedSecurity && !assistedYearSelector && !yesNoPrompt && (inputKind === "char" ? nativeReviewCharacter ? null : <div className="character-prompt">
            {mode === "Library Mode" ? <><span className="section-kicker">Character menu active</span><div className="library-controls">{[["Previous", "p"], ["Next", "n"], ["Open", "o"], ["Read", "r"], ["Close", "c"], ["Exit", "e"]].map(([label, value]) => <button type="button" key={value} onClick={() => postCommand(value, true)} disabled={!acceptsInput}>{label}<kbd>{value.toUpperCase()}</kbd></button>)}</div></> : reviewTarget
              ? <FirstReviewContinue target={reviewTarget} disabled={!acceptsInput} onContinue={continueReview}
                locale={readFirstReviewScope ? "en" : locale} controlled={Boolean(readFirstReviewScope)} />
              : <button className="continue-button" lang={locale} type="button" onClick={() => postCommand(" ", true)} disabled={!acceptsInput || reviewNativeOnly}>
                <span>{phase === "signal" ? (locale === "ja" ? "原作を始める" : "Begin the original story") : uiText(locale, "continue")}</span><strong>{uiText(locale, "pressAnyKey")}</strong>
              </button>}
          </div> : <>
            <form onSubmit={submitCommand} className="command-form" lang={locale}>
              <label htmlFor="command-input" className="command-label">{mode === "Simulation Mode" ? uiText(locale, "simulationCommand") : discovery.identityKnown ? uiText(locale, "issueCommand") : uiText(locale, "command")}</label>
              <div className="command-field"><span aria-hidden="true">›</span><input ref={commandRef} id="command-input" lang="en" value={command} onChange={(event) => { setCommand(event.target.value); setAliasNotice(null); }} onKeyDown={navigateHistory} placeholder={mode === "Simulation Mode" ? uiText(locale, "simulationPlaceholder") : mode === "Library Mode" ? uiText(locale, "libraryPlaceholder") : uiText(locale, "commandPlaceholder")} autoComplete="off" spellCheck="false" aria-describedby="command-help" /><button type="submit" disabled={!command.trim() || !acceptsInput}>{uiText(locale, "send")} <span aria-hidden="true">↵</span></button></div>
              <div className="command-meta" id="command-help"><span>{commandHelp}</span><span className={recording ? "recording-live" : ""}>{recording ? "● RECORDING" : ""}</span></div>
            </form>
            {assisted && <div className="quick-actions" lang={locale} aria-label={uiText(locale, "commonActions")}>{reviewControls}{baseActions.filter(([, value]) => !(value === "abort" && reviewLineTarget?.commands.includes("ABORT"))).map(([label, value]) => <button type="button" key={`${mode}-${label}`} onClick={() => sendCommand(value)} disabled={!acceptsInput} lang={mode === "Simulation Mode" ? initial2041Presentation ? locale : "en" : ["look", "display outlets", "enter library mode", "enter interface mode"].includes(value) ? locale : "en"}>{label}</button>)}</div>}
            <TransitControls locale={locale} level={interactionLevel} commands={transitCommands} guidance={showTransitGuidance} onCommand={useTransitCommand} />
            {mode !== "Library Mode" && mode !== "Interface Mode" && mode !== "Sleep Mode" && !transitInterior && (mode !== "Communications Mode" || activeOutlet) && <SceneActions objects={sceneActionObjects} roomId={mode === "Communications Mode" && activeOutletCode ? OUTLET_SOURCE_ROOMS[activeOutletCode] : room?.id} level={interactionLevel} locale={locale} initial2041={initial2041Presentation} lineInput={inputKind === "line" && (room?.id !== "CINEMA" || cinemaLineInput)} homeControlsRoom={homeControlsRoom} sendCommand={sendCommand} draftCommand={draftSceneCommand} disabled={!acceptsInput} />}
          </>)}
        </section>
      </section>

      <aside className="companion-panel" lang={locale} aria-label={uiText(locale, "readerCompanion")} aria-hidden={blockingOverlayOpen || !contextOpen} inert={blockingOverlayOpen || !contextOpen ? true : undefined}>
        <div className="companion-tabs" role="tablist" aria-label={uiText(locale, "companionViews")} style={{ "--tab-count": panelTabs.length } as React.CSSProperties}>{panelTabs.map((panel) => <button key={panel.id} lang={(panel.id === "context" && mode && mode !== "Communications Mode" && !(mode === "Simulation Mode" && initial2041Presentation)) || panel.id === "evidence" || panel.id === "debug" ? "en" : locale} type="button" role="tab" aria-selected={activePanel === panel.id} onClick={() => setActivePanel(panel.id)}>{panel.label}</button>)}<button className="close-context" type="button" onClick={() => setContextOpen(false)} aria-label={uiText(locale, "closeCompanion")}>×</button></div>
        <div className="companion-content">
          {activePanel === "guide" && <section className="companion-section" lang={locale}><span className="section-kicker">{uiText(locale, "help")}</span><h2 lang={guide.localized ? locale : "en"}>{guide.label}</h2><p lang={guide.localized ? locale : "en"}>{guide.copy}</p><div className="play-style-picker" aria-label={uiText(locale, "choosePlayControls")}>{([['classic', 'classic', 'guideClassicDescription'], ['guided', 'guided', 'guideGuidedDescription'], ['actions', 'actionMenus', 'introActionMenusDescription']] as Array<[InteractionLevel, UiKey, UiKey]>).map(([value, labelKey, copyKey]) => <button type="button" key={value} aria-pressed={interactionLevel === value} className={interactionLevel === value ? "active" : ""} onClick={() => chooseInteractionLevel(value)}><strong>{uiText(locale, labelKey)}</strong><span>{uiText(locale, copyKey)}</span></button>)}</div><div className="purpose-loop"><span>{uiText(locale, "notice")}</span><i>→</i><span>{uiText(locale, "act")}</span>{discovery.simulationEntered && <><i>→</i><span lang="en">RECORD</span></>}{visitedYears.length >= 2 && <><i>→</i><span lang="en">COMPARE</span></>}{discovery.evidenceAccepted && <><i>→</i><span lang="en">DECIDE</span></>}{discovery.lockdown && <><i>→</i><span lang="en">TRANSMIT</span></>}</div><div className="guide-callout"><span>01</span><p>{uiText(locale, interactionLevel === "classic" ? "classicCallout" : interactionLevel === "guided" ? "guidedCallout" : "actionMenusCallout")}</p></div><div className="guide-callout"><span>02</span><p>{uiText(locale, "lookInventoryHelp")}</p></div><div className="guide-callout"><span>03</span><p>{uiText(locale, "storySafeHelp")}</p></div><details><summary>{uiText(locale, "interactiveFictionHelp")}</summary><p>{uiText(locale, "interactiveFictionHelpCopy")}</p></details><details><summary>{uiText(locale, "stuckHelp")}</summary><p>{uiText(locale, "stuckHelpCopy")}</p></details></section>}

          {contextOpen && activePanel === "context" && (mode === "Simulation Mode" || mode === "Communications Mode") && reviewControls}
          {activePanel === "context" && inputKind === "line" && mode === "Communications Mode" && <section className="companion-section signal-section" lang={locale}><span className="section-kicker">{uiText(locale, "communications")}</span><h2>{outlets.length ? activeOutlet ? localizeOutletLabel(locale, activeOutlet.code, activeOutlet.name) : uiText(locale, "outletDirectory") : uiText(locale, "noDirectory")}</h2><p>{uiText(locale, outlets.length ? "outletGuide" : "outletEmptyGuide")}</p>{outlets.length ? <div className="outlet-grid">{outlets.filter(({ code }) => !(officeReviewAction && code === "PEOF")).map((outlet) => <button type="button" className={activeOutletCode === outlet.code ? "active" : ""} key={outlet.code} onClick={() => sendCommand(outlet.code)} disabled={!acceptsInput}><span lang="en">{outlet.code}</span><strong>{localizeOutletLabel(locale, outlet.code, outlet.name)}</strong><small>{uiText(locale, activeOutletCode === outlet.code ? "connected" : "connect")}</small></button>)}</div> : <button className="context-primary" type="button" onClick={() => sendCommand("display outlets")} disabled={!acceptsInput}>{uiText(locale, "displayActiveOutlets")}</button>}</section>}

          {activePanel === "context" && mode === "Library Mode" && <section className="companion-section library-section" lang="en"><span className="section-kicker">Library</span><h2>Current directory</h2><p>Select Previous or Next to move the highlight, then Open a directory or Read a file.</p><pre className="library-grid">{gridText || "Opening directory…"}</pre><div className="library-controls vertical">{[["Previous", "p"], ["Next", "n"], ["Open", "o"], ["Read", "r"], ["Close", "c"], ["Exit", "e"]].map(([label, value]) => <button type="button" key={value} onClick={() => postCommand(value, true)} disabled={!acceptsInput}><span>{label}</span><kbd>{value.toUpperCase()}</kbd></button>)}</div></section>}

          {activePanel === "context" && mode === "Interface Mode" && <section className="companion-section systems-section" lang="en"><span className="section-kicker">Interface Mode</span><h2>Active ports</h2><p>Status requests are read-only. Settings and schedules take effect immediately.</p><button className="context-primary" type="button" onClick={() => sendCommand("read list of active ports")} disabled={!acceptsInput}>Refresh active ports</button><InterfaceWorkbench portIds={interfacePortIds} sendCommand={sendCommand} disabled={!acceptsInput} /></section>}

          {activePanel === "context" && mode === "Simulation Mode" && <section className="companion-section map-section" lang={navigationLocale}><span className="section-kicker">Rockvil</span><h2 lang={currentNavigationLanguage}>{currentNavigationPlace ?? navigationText("directions")}</h2><p>{room && !transitInterior ? navigationText("contextHelp") : describedDirections.length ? navigationText("contextFallback") : navigationText("contextEmpty")}</p><button className="context-primary" type="button" onClick={() => openFieldwork("map")}>{navigationText("openPlanner")}</button>{roomExits.length > 0 ? <div className="exit-list">{roomExits.map(([direction, exit]) => <button type="button" key={direction} onClick={() => sendCommand(exit.command)} disabled={!acceptsInput}><span>{DIRECTION_LABELS[direction] || direction}</span><strong lang={navigationPlaceLanguage(roomNameForYear(exit.targetId, displayYear) || exit.target)}>{navigationPlace(roomNameForYear(exit.targetId, displayYear) || exit.target)}</strong><small>{exit.command}</small></button>)}</div> : describedDirections.length > 0 ? <div className="exit-list described-exits">{describedDirections.map((direction) => <button type="button" key={direction} onClick={() => sendCommand(direction)} disabled={!acceptsInput}><span>{DIRECTION_LABELS[direction.toUpperCase()] || direction.toUpperCase()}</span><strong>{navigationLocale === "ja" ? `${direction}へ進む` : `Go ${direction}`}</strong></button>)}</div> : <div className="empty-map"><span>⌁</span><p>{navigationText("emptyExits")}</p></div>}<TransitControls locale={locale} level={interactionLevel} commands={transitCommands} guidance={showTransitGuidance} onCommand={useTransitCommand} />{!transitInterior && <SceneActions objects={sceneActionObjects} roomId={room?.id} level={interactionLevel} locale={locale} initial2041={initial2041Presentation} lineInput={inputKind === "line" && (room?.id !== "CINEMA" || cinemaLineInput)} homeControlsRoom={homeControlsRoom} sendCommand={sendCommand} draftCommand={draftSceneCommand} disabled={!acceptsInput} />}</section>}

          {activePanel === "context" && (!mode || mode === "Sleep Mode") && <section className="companion-section" lang={mode === "Sleep Mode" ? "en" : locale}><span className="section-kicker">{mode === "Sleep Mode" ? "Sleep Mode" : uiText(locale, "incoming")}</span><h2>{mode === "Sleep Mode" ? "Background processing" : uiText(locale, "openingTransmission")}</h2><p>{mode === "Sleep Mode" ? "Time is passing. Return to Communications Mode when you are ready." : uiText(locale, "openingContextCopy")}</p></section>}

          {activePanel === "package" && <section className="companion-section package-section" lang={locale}><span className="section-kicker">{uiText(locale, "originalBoxContents")}</span><h2>{uiText(locale, "packageHeading")}</h2><p>{uiText(locale, "packageCopy")}</p><div className="package-shelf"><button type="button" onClick={() => setPackageItem("map")}><img src="/package/rockvil-map-back.jpg" alt="" /><span><strong>{uiText(locale, "rockvilMap")}</strong><small>{uiText(locale, "streetMap2031")}</small></span></button><button type="button" onClick={() => setPackageItem("decoder")}><img src="/package/security-decoder.jpg" alt="" /><span><strong>{uiText(locale, "securityDecoder")}</strong><small>{uiText(locale, "classOneWheel")}</small></span></button><button type="button" onClick={() => setPackageItem("manual")}><span className="manual-thumb">D/O</span><span><strong>{uiText(locale, "dakotaManual")}</strong><small>{uiText(locale, "originalScannedPdf")}</small></span></button></div></section>}

          {activePanel === "evidence" && <section className="companion-section evidence-section" lang="en"><span className="section-kicker">Private field notebook</span><h2>{visitedYears.length >= 2 ? "Compare what you witnessed" : "Mark what matters"}</h2><p>Notes stay in this browser, grouped by the places and years where you wrote them.</p><details className="field-brief" open={!discovery.simulationEntered}><summary>Perelman’s brief · nine requested observations</summary><ol>{FIELD_ASSIGNMENTS.map((assignment) => <li key={assignment}>{assignment}</li>)}</ol><p>Use RECORD while an experience is unfolding; the original story decides what counts.</p></details><textarea value={noteDraft} onChange={(event) => setNoteDraft(event.target.value)} placeholder="What did you notice? Why might it matter?" rows={4} /><div className="note-actions"><button type="button" onClick={() => addNote(false)} disabled={!noteDraft.trim()}>Add note</button><button type="button" onClick={() => addNote(true)} disabled={!recentText.trim()}>Capture latest passage</button></div><div className="journal-stat-grid"><div><strong>{visitedYears.length}</strong><span>horizons witnessed</span></div><div><strong>{Object.keys(visitedRooms).length}</strong><span>places seen</span></div><div><strong>{notes.length}</strong><span>notes kept</span></div></div>{visitedYears.length >= 2 && <div className="comparison-strip">{visitedYears.map((observedYear) => <div key={observedYear}><strong>{observedYear}</strong><span>{notes.filter((note) => note.year === observedYear).length} notes</span></div>)}</div>}<h3>Observations</h3>{notes.length ? <ol className="evidence-list">{notes.map((note) => <li key={note.id}><div><span>{note.year || "System"}{note.room ? ` · ${note.room}` : ""}</span><button type="button" onClick={() => removeNote(note.id)} aria-label="Remove note">×</button></div><p>{note.text}</p>{note.quote && <blockquote>{note.quote}</blockquote>}</li>)}</ol> : <p className="empty-copy">RECORD saves experiences for review. This notebook is for your own thoughts and comparisons.</p>}<h3>Places in memory</h3>{recentRooms.length ? <ol className="memory-list">{recentRooms.map(([name, visits]) => <li key={name}><span>{name}</span><small>{visits} {visits === 1 ? "visit" : "visits"}</small></li>)}</ol> : <p className="empty-copy">Places collect here as you explore.</p>}</section>}

          {activePanel === "about" && <section className="companion-section about-section" lang={locale}><span className="section-kicker">{uiText(locale, "companionAbout")}</span><h2 lang="en">A Mind Forever Voyaging</h2><p>{uiText(locale, "aboutCopy")}</p><p>{uiText(locale, "aboutParserCopy")}</p><details><summary>{uiText(locale, "criticalContext")}</summary><p>{uiText(locale, "criticalContextCopy")}</p></details><dl className="provenance-list"><div><dt>{uiText(locale, "story")}</dt><dd>{uiText(locale, "releaseDate")}</dd></div><div><dt>{uiText(locale, "runtime")}</dt><dd>Parchment 2026.8.1</dd></div><div><dt>{uiText(locale, "integrity")}</dt><dd>SHA-256 14e2fd18…511216d</dd></div><div><dt>{uiText(locale, "source")}</dt><dd>{uiText(locale, "preservedZil")}</dd></div></dl><a href="https://github.com/the-infocom-files/amfv" target="_blank" rel="noreferrer">{uiText(locale, "historicalSource")}</a><a href="https://github.com/curiousdannii/parchment" target="_blank" rel="noreferrer">{uiText(locale, "parchmentAbout")}</a><div className="debug-entry" lang="en"><span className="section-kicker">For teachers, testers & the curious</span><h3>Spoiler / debug mode</h3><p>Load a separate QA story with Infocom’s dormant developer shortcuts restored. It can jump to later acts while the live canonical interpreter waits exactly where you left it.</p>{qaEnabled ? <button type="button" onClick={returnToCanonical}>Return to canonical Release 79</button> : <button type="button" onClick={() => setQaWarningOpen(true)}>Open spoiler/debug tools</button>}</div><p className="copyright-note">{uiText(locale, "copyrightNote")}</p></section>}

          {activePanel === "debug" && qaEnabled && <section className="companion-section debug-section" lang="en"><span className="section-kicker">Noncanonical story QA</span><h2>Fast-forward console</h2><p>These checkpoints load actual game states inside a separate Release 900 QA build.</p><div className="debug-warning">Spoilers are fully enabled. Years, acts, and outcomes below are intentionally explicit.</div><div className="checkpoint-list"><button type="button" onClick={restartQa}><span>00</span><strong>Opening signal</strong><small>Fresh QA story</small></button><button type="button" onClick={() => runDebugCheckpoint("Simulation briefing", ["wait for 28 minutes", "wait"])}><span>01</span><strong>Simulation briefing</strong><small>Reach Perelman’s field brief</small></button><button type="button" onClick={() => runDebugCheckpoint("Part II", ["$cheat 3"])}><span>02</span><strong>Part II · all horizons</strong><small>Unlock 2041–2081</small></button><button type="button" onClick={() => runDebugCheckpoint("Part III", ["$cheat 1", "peof", "wait for 8 minutes", "@continue", "look"])}><span>03</span><strong>Part III · evidence accepted</strong><small>Begin the emergency act</small></button><button type="button" onClick={() => runDebugCheckpoint("Epilogue", ["$cheat 2", "@continue", "@continue", "look"])}><span>04</span><strong>Victory & epilogue</strong><small>Jump to the final simulation</small></button></div><div className="debug-telemetry"><div><span>Phase</span><strong>{phase}</strong></div><div><span>Mode</span><strong>{mode || "unresolved"}</strong></div><div><span>Input</span><strong>{inputKind} / {acceptsInput ? "ready" : "busy"}</strong></div><div><span>Queue</span><strong>{debugQueue.length || "idle"}</strong></div></div>{debugMessage && <p className="debug-message">{debugQueue.length === 0 && debugMessage.startsWith("Running:") ? "Checkpoint ready." : debugMessage}</p>}<details><summary>Raw status window</summary><pre>{gridText || "No grid text yet."}</pre></details><details><summary>Recent bridge transcript</summary><pre>{recentText || "No transcript yet."}</pre></details><button className="return-canonical" type="button" onClick={returnToCanonical}>Leave QA and return to canonical story</button></section>}
        </div>
      </aside>

      {fieldworkOpen && <div className="fieldwork-drawer-backdrop">
        <section className={`fieldwork-drawer ${initialFieldworkActive ? "with-brief" : "map-only"}`} lang={initial2041Presentation ? locale : "en"} role="dialog" aria-modal="true" aria-labelledby="fieldwork-title" data-fieldwork-view={fieldworkView}>
          <header className="fieldwork-drawer-header"><div><span className="section-kicker">{initialFieldworkActive ? initial2041Presentation ? uiText(locale, "fieldworkConsole") : "Perelman’s fieldwork console" : "Rockvil navigation"}</span><h2 id="fieldwork-title">{initialFieldworkActive ? initial2041Presentation ? uiText(locale, "mapRecordingBrief") : "Map & recording brief" : "Rockvil map"}</h2><p>{currentNavigationPlace ? <><span lang={currentNavigationLanguage}>{currentNavigationPlace}</span>{displayYear ? ` · ${displayYear}` : ""}</> : initialFieldworkActive && initial2041Presentation ? uiText(locale, "chooseDestinationOriginalMap") : "Choose a destination on the original map."}</p></div><div className="fieldwork-drawer-status">{initialFieldworkActive && <span>{recordedProgress(initial2041Presentation ? locale : "en", fieldworkRecordedCount)}</span>}{recording && <strong lang="en">● RECORDING</strong>}{showRecordingReminder && !recording && <button type="button" onClick={() => sendCommand("record")} disabled={!acceptsInput}>{initial2041Presentation ? uiText(locale, "startRecord") : "Start RECORD"}</button>}<button ref={fieldworkCloseRef} className="fieldwork-close" type="button" onClick={closeFieldwork} aria-label={initialFieldworkActive ? initial2041Presentation ? uiText(locale, "closeFieldwork") : "Close map and fieldwork brief" : "Close Rockvil map"}>×</button></div></header>
          {initialFieldworkActive && <div className="fieldwork-drawer-tabs" role="tablist" aria-label={initial2041Presentation ? uiText(locale, "fieldworkViews") : "Fieldwork views"}><button type="button" role="tab" aria-selected={fieldworkView === "map"} onClick={() => setFieldworkView("map")}>{initial2041Presentation ? uiText(locale, "mapRoute") : "Map & route"}</button><button type="button" role="tab" aria-selected={fieldworkView === "brief"} onClick={() => setFieldworkView("brief")}>{initial2041Presentation ? uiText(locale, "brief") : "Brief"} <span>{fieldworkRecordedCount}/{FIELD_ASSIGNMENTS.length}</span></button></div>}
          <div className={`fieldwork-drawer-body ${initialFieldworkActive ? "with-brief" : "map-only"}`}>
            <RockvilNavigator currentRoomId={room?.id ?? null} routePreview={mapRoutePreview} onSelect={selectMapLandmark} onStep={useMapRouteStep} onClear={() => setMapDestinationId(null)} stepLabel={navigationText(interactionLevel === "guided" ? "draftStep" : "takeStep")} disabled={!acceptsInput} lang={navigationLocale} home2041={initial2041Presentation} landmarks={landmarks} />
            {initialFieldworkActive && <section className="fieldwork-checklist" aria-label={initial2041Presentation ? uiText(locale, "fieldworkChecklist") : "Fieldwork checklist"}><div className="checklist-heading"><div><span>{initial2041Presentation ? uiText(locale, "perelmanBrief") : "Perelman’s brief"}</span><strong>{recordedProgress(initial2041Presentation ? locale : "en", fieldworkRecordedCount)}</strong></div><small>{initial2041Presentation ? uiText(locale, "checklistEstimate") : "RECORD must be active during the experience. Checks follow the same Release 79 triggers as the game."}</small></div><ol>{FIELD_ASSIGNMENTS.map((assignment, index) => { const displayedAssignment = simulationAssignment(initial2041Presentation ? locale : "en", index); const destination = landmarks.find((landmark) => landmark.assignment === index); const complete = fieldProgress[index]; const current = currentFieldworkIndex === index; return <li key={assignment} className={`${complete ? "complete" : ""} ${current ? "current" : ""}`}><span aria-hidden="true">{complete ? "✓" : String(index + 1).padStart(2, "0")}</span><div><strong>{displayedAssignment}</strong>{destination && <small><span lang={rockvilLandmarkLabel(navigationLocale, destination, initial2041Presentation) !== destination.label ? navigationLocale : "en"}>{rockvilLandmarkLabel(navigationLocale, destination, initial2041Presentation)}</span>{current && destination.targetId === room?.id && <> · {initial2041Presentation ? uiText(locale, "youAreHere") : "you are here"}</>}</small>}{initial2041Presentation && index === TRANSIT_ASSIGNMENT_INDEX && !complete && <TransitGuidance locale={locale} />}</div>{destination && <button type="button" onClick={() => plotFieldworkAssignment(destination)} aria-label={plotAssignmentLabel(initial2041Presentation ? locale : "en", displayedAssignment)}>{initial2041Presentation ? uiText(locale, mapDestinationId === destination.id ? "routePlotted" : "showOnMap") : mapDestinationId === destination.id ? "Route plotted" : "Show on map"}</button>}</li>; })}</ol>{initial2041Presentation && transitRecorded && fieldworkRecordedCount === FIELD_ASSIGNMENTS.length && <TransitCompleteNotice locale={locale} />}</section>}
          </div>
        </section>
      </div>}

      {shareState !== "idle" && <div className={`share-toast ${shareState}`} role="status" lang={locale}>{uiText(locale, shareState === "shared" ? "shared" : shareState === "copied" ? "linkCopied" : "linkCopyFailed")}</div>}

      {introOpen && <section className="intro-overlay" lang={locale} role="dialog" aria-modal="true" aria-labelledby="intro-title" aria-hidden={Boolean(packageItem)} inert={packageItem ? true : undefined}>
        <div className="intro-art" aria-hidden="true" /><div className="intro-grid" aria-hidden="true" />
        <div className="intro-content">
          <span className="intro-kicker">{uiText(locale, "introKicker")}</span>
          <h1 id="intro-title" lang="en"><span>A Mind</span><span>Forever</span><span>Voyaging</span></h1>
          <p className="intro-lede">{uiText(locale, "introLede")}</p>
          <div className="intro-principles"><div><span>01</span><strong>{uiText(locale, "introRead")}</strong><p>{uiText(locale, "introReadDescription")}</p></div><div><span>02</span><strong>{uiText(locale, "introExplore")}</strong><p>{uiText(locale, "introExploreDescription")}</p></div><div><span>03</span><strong>{uiText(locale, "introRemember")}</strong><p>{uiText(locale, "introRememberDescription")}</p></div></div>
          <fieldset className="intro-play-style"><legend>{uiText(locale, "introPlayStyle")}</legend><div>{([['classic', 'classic', 'introClassicDescription'], ['guided', 'guided', 'introGuidedDescription'], ['actions', 'actionMenus', 'introActionMenusDescription']] as Array<[InteractionLevel, UiKey, UiKey]>).map(([value, labelKey, copyKey]) => <button type="button" key={value} aria-pressed={interactionLevel === value} className={interactionLevel === value ? "active" : ""} onClick={() => chooseInteractionLevel(value)}><strong>{uiText(locale, labelKey)}</strong><span>{uiText(locale, copyKey)}</span></button>)}</div></fieldset>
          <div className="intro-actions"><button type="button" className="begin-button" onClick={begin}>{returning ? uiText(locale, "introReturn") : `${uiText(locale, "introBegin")} · ${uiText(locale, interactionLevel === "classic" ? "classic" : interactionLevel === "guided" ? "guided" : "actionMenus")}`}<span>→</span></button><button type="button" className="package-button" onClick={() => setPackageItem("map")}>{uiText(locale, "introOpenPackage")}</button><button type="button" className="share-intro-button" onClick={handleShare}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="5" r="2.4" /><circle cx="6" cy="12" r="2.4" /><circle cx="18" cy="19" r="2.4" /><path d="m8.1 10.8 7.7-4.5M8.1 13.2l7.7 4.5" /></svg>{uiText(locale, "shareEdition")}</button></div>
          <details className="content-note"><summary>{uiText(locale, "introContentNote")}</summary><p>{uiText(locale, "introContentWarning")}</p></details>
          <p className="intro-credit">{uiText(locale, "introCredits")}</p>
        </div>
      </section>}

      {qaWarningOpen && <section className="qa-warning-overlay" role="dialog" aria-modal="true" aria-labelledby="qa-warning-title"><div className="qa-warning-card"><span className="section-kicker">Explicit consent required</span><h2 id="qa-warning-title">This reveals the whole structure.</h2><p>Debug mode names future years, later acts, and the ending. It opens a separate noncanonical interpreter with the original developers’ dormant shortcuts restored. QA autosave is disabled; your live Release 79 session waits in memory until you return.</p><div><button type="button" onClick={enableQa}>Enable spoilers & load QA build</button><button type="button" onClick={() => setQaWarningOpen(false)}>Cancel</button></div></div></section>}

      <PackageOverlay item={packageItem} locale={locale} home2041={initial2041Presentation} onSelect={setPackageItem} onClose={() => setPackageItem(null)} />

      <div className="screen-reader-status" aria-live="polite" aria-hidden={introOpen || qaWarningOpen}>
        {reviewTarget?.stage === "part-ii-quote" ? null : openingOrCommunications ? (
          <span lang={locale}>{mode === "Communications Mode" ? uiText(locale, "communicationsAnnouncement") : uiText(locale, "storyOpeningAnnouncement")} {currentPlace || ""}</span>
        ) : (
          <span lang="en">
            {mode}. {currentPlace && <span lang={hasLocalizedCurrentPlace ? locale : "en"}>{currentPlace}</span>} {displayYear || ""}
          </span>
        )}
      </div>
      <div className="era-index" aria-hidden="true" style={{ "--era-index": Math.max(0, eraIndex) } as React.CSSProperties} />
    </main>
  );
}
