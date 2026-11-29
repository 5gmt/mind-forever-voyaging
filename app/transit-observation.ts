import { hasStableHomeInput } from "./home-recording.ts";
import type { BridgePresentation } from "./story-presentation.ts";

const UNIVERSITY = "TUBE-AT-UNIVERSITY";
const BROWN = "BROWN-TUBECAR";
const JUNCTION = "TUBE-JUNCTION";

type TransitStation = typeof UNIVERSITY | typeof JUNCTION;
type TransitRoom = TransitStation | typeof BROWN;
type TransitEvent =
  | "entered-university"
  | "train-arrived-university"
  | "boarded"
  | "departed-university-platform"
  | "departed-university-onboard"
  | "arrived-junction-onboard"
  | "alighted-junction";

export type TransitTurn = {
  echoId: string;
  inputId: string;
  command: string;
  response: string[];
};

export type TransitObservationState = {
  kind: "unknown" | "fresh" | "duplicate";
  roomId?: TransitRoom;
  // False is an observed train between stations. Undefined means unknown.
  atStation?: TransitStation | false;
  doorsOpen?: boolean;
  canBoard: boolean;
  canAlight: boolean;
  canWait: boolean;
  event?: TransitEvent;
  turn?: TransitTurn;
  seenTurns: string[];
  statusLocation?: string;
};

type TransitObservation = {
  eligible: boolean;
  priorRoomId?: string | null;
  statusLocation?: string | null;
  hasStatus: boolean;
  acceptsInput: boolean;
  presentation: BridgePresentation | null;
};

const UNIVERSITY_PLATFORM = [
  "Tube Station",
  "You are on a platform between two sets of tracks which lie to the northwest and southeast. On the wall is a brown sign which reads:",
  "Elm Street and University Avenue",
  "(Rockvil U)",
  "(Brown Tubeline Terminus)",
  "A stairway leads up out of the station.",
];
const JUNCTION_SIGN = ["Skybus Terminal", "(Transfer Between Brown and Red)"];
const JUNCTION_PLATFORM = [
  "Tube Station",
  "You are on a central platform between four sets of tracks. On the wall is a sign, in brown and red:",
  ...JUNCTION_SIGN,
  "Tracks for the Brownline tubecars lie to the southeast and northwest. Another pair of tracks, for the Redline, lie down some steps to the southwest and northeast. A stairway leads up out of the station.",
];
const JUNCTION_CAR_WAITING = "A tubecar is sitting on the tracks to the southeast.";
const UNIVERSITY_CAR_WAITING = "A tubecar, its doors open, is waiting on the tracks to the southeast.";
const UNIVERSITY_CAR_ARRIVAL = 'A brown tubecar, marked "University" whooshes into the station on the southeast set of tracks. As the sign changes to "Airport," the doors open and ';
const UNIVERSITY_ARRIVAL_LINES = ["people begin boarding and debarking.", "a few people begin boarding and debarking."]
  .map(ending => UNIVERSITY_CAR_ARRIVAL + ending);
const UNIVERSITY_CAR_DEPARTS = "The doors of the brown tubecar slide shut, and it glides out of the station in the same direction that it came from.";
const JUNCTION_CAR_DEPARTS = "The doors of the brown tubecar slide shut, and it glides out of the station.";
const BROWN_CAR_DESCRIPTION = "This is a typical tubecar, clean and free of graffiti. The doors of the car are ";
const BROWN_CAR_OPEN = BROWN_CAR_DESCRIPTION + "open.";
const BROWN_CAR_CLOSED = BROWN_CAR_DESCRIPTION + "closed.";
const BROWN_ARRIVES = [
  "The tubecar glides into a station, and you can make out a sign reading:",
  ...JUNCTION_SIGN,
  "The car comes to a stop and the doors slide open.",
];
const NO_TRAIN = "There's no train here at the moment.";
const OUT_REFUSED = "You can't leave the tubecar between stations!";

export const TRANSIT_RECORD_ACTIVATED = "Record feature activated.";
export const TRANSIT_RECORD_DEACTIVATED = "Record feature deactivated.";
export const isTransitRecordingFailure = (line: string) =>
  /Record buffer (?:is )?full|Auto-deactivation of record feature|WARNING: Deactivating record feature/i.test(line);

const HALF_FULL = "WARNING: Record buffer is now half-full.";
const isRecordingWarning = (line: string) => line === HALF_FULL || isTransitRecordingFailure(line);
const sameLines = (actual: string[], expected: string[]) =>
  actual.length === expected.length && actual.every((line, i) => line === expected[i]);
const universityArrival = (lines: string[]) => lines.length === 1 && UNIVERSITY_ARRIVAL_LINES.includes(lines[0]);
const commandText = (text: string) => text.trim().replace(/\s+/g, " ").toUpperCase();

export function readTransitTurn(p: BridgePresentation | null): TransitTurn | undefined {
  if (!hasStableHomeInput(p)) return;
  const end = p.activeInput.line;
  const echo = p.lines.slice(0, end).findLastIndex(line =>
    /^>\s*\S/.test(line.text.trim()) || line.runs.some(run => run.classes.includes("Style_input")));
  const echoLine = p.lines[echo];
  const command = commandText(echoLine?.text.trim().match(/^>\s*(.+)$/)?.[1] ?? "");
  const echoedInput = echoLine?.runs.filter(run => run.classes.includes("Style_input")).map(run => run.text).join("");
  const echoId = echoLine?.id;
  const inputId = p.lines[end].id;
  if (!echoId || !inputId || echoId === inputId || !command || commandText(echoedInput ?? "") !== command) return;
  const response = p.lines.slice(echo + 1, end).map(line => line.text.trim()).filter(Boolean);
  if (response.length === 0) return;
  return { echoId, inputId, command, response };
}

export const sameTransitTurn = (a: TransitTurn | undefined, b: TransitTurn) => a?.echoId === b.echoId
  && a.inputId === b.inputId && a.command === b.command && sameLines(a.response, b.response);

export const createTransitObservationState = (): TransitObservationState => ({
  kind: "unknown", seenTurns: [], canBoard: false, canAlight: false, canWait: false,
});

function readBaseResponse(command: string) {
  switch (command) {
    case "WAIT":
    case "WAIT FOR 1 MINUTE": return "Time passes...";
    case "RECORD":
    case "RON": return TRANSIT_RECORD_ACTIVATED;
    case "RECORD OFF":
    case "ROFF": return TRANSIT_RECORD_DEACTIVATED;
    case "IN": return NO_TRAIN;
    case "OUT": return OUT_REFUSED;
  }
}

export function observeTransit(previous: TransitObservationState, observation: TransitObservation): TransitObservationState {
  const { eligible, acceptsInput, hasStatus, statusLocation, priorRoomId, presentation } = observation;
  const invalidated = { ...createTransitObservationState(), seenTurns: previous.seenTurns };
  if (!eligible) return invalidated;
  const turn = readTransitTurn(presentation);
  const location = statusLocation?.trim().toUpperCase();
  const seen = Boolean(turn && previous.seenTurns.includes(turn.echoId));
  const unknown = {
    ...invalidated,
    seenTurns: turn && !seen ? [...previous.seenTurns, turn.echoId] : previous.seenTurns,
  };
  if (!acceptsInput || !hasStatus || !location || !turn) return unknown;
  if (seen) {
    return previous.kind !== "unknown" && previous.statusLocation === location && sameTransitTurn(previous.turn, turn)
      ? { ...previous, kind: "duplicate", event: undefined }
      : unknown;
  }
  if (previous.seenTurns.includes(turn.inputId) || previous.turn?.inputId === turn.inputId) return unknown;

  const next: TransitObservationState = { ...unknown, kind: "fresh", turn, statusLocation: location };
  if (location !== "TUBE STATION" && location !== "TUBECAR") return next;

  // The old active prompt must be this command echo. A rolling buffer can
  // otherwise make a different trip look like a continuation through Tube headings.
  if (previous.turn && previous.turn.inputId !== turn.echoId) return unknown;
  const room = previous.roomId && (priorRoomId == null || priorRoomId === previous.roomId)
    ? previous.roomId : undefined;
  const response = turn.response.filter(line => !isRecordingWarning(line));
  const university = { ...next, roomId: UNIVERSITY, atStation: UNIVERSITY } as const;
  if (location === "TUBE STATION") {
    if (priorRoomId === "ELM-AND-UNIVERSITY" && /^(?:D|DOWN)$/.test(turn.command)) {
      if (!sameLines(response.slice(0, UNIVERSITY_PLATFORM.length), UNIVERSITY_PLATFORM)) return unknown;
      const event = response.slice(UNIVERSITY_PLATFORM.length);
      if (event.length === 0) return { ...university, canWait: true, event: "entered-university" };
      // These same-turn variants are accepted by the T1 capture guard.
      if (sameLines(event, [UNIVERSITY_CAR_WAITING]) || universityArrival(event)) {
        return { ...university, doorsOpen: true, canBoard: true, event: "train-arrived-university" };
      }
      if (sameLines(event, [UNIVERSITY_CAR_WAITING, UNIVERSITY_CAR_DEPARTS])) {
        return { ...university, doorsOpen: false, canWait: true, event: "departed-university-platform" };
      }
      return unknown;
    }
    if (room === BROWN && previous.canAlight && turn.command === "OUT"
      && (sameLines(response, JUNCTION_PLATFORM) || sameLines(response, [...JUNCTION_PLATFORM, JUNCTION_CAR_WAITING]))) {
      return { ...next, roomId: JUNCTION, atStation: JUNCTION, event: "alighted-junction" };
    }
  } else if (room === UNIVERSITY && previous.canBoard && turn.command === "IN") {
    if (sameLines(response, ["Tubecar", BROWN_CAR_OPEN])) {
      return { ...next, roomId: BROWN, atStation: UNIVERSITY, doorsOpen: true, canWait: true, event: "boarded" };
    }
    if (sameLines(response, ["Tubecar", BROWN_CAR_OPEN, UNIVERSITY_CAR_DEPARTS])
      || sameLines(response, ["Tubecar", BROWN_CAR_CLOSED, UNIVERSITY_CAR_DEPARTS])) {
      return { ...next, roomId: BROWN, atStation: false, doorsOpen: false, canWait: true, event: "departed-university-onboard" };
    }
    return unknown;
  }

  // Same-heading transitions need both continuity and an observed reply.
  const base = readBaseResponse(turn.command);
  if (!base || response[0] !== base) return unknown;
  const event = response.slice(1);
  if (location === "TUBE STATION" && room === UNIVERSITY && base !== OUT_REFUSED) {
    if (universityArrival(event)) {
      return { ...university, doorsOpen: true, canBoard: true, event: "train-arrived-university" };
    }
    if (sameLines(event, [UNIVERSITY_CAR_DEPARTS])) {
      return { ...university, doorsOpen: false, canWait: true, event: "departed-university-platform" };
    }
    if (event.length === 0) return { ...university, canWait: true };
  }
  if (location === "TUBECAR" && room === BROWN && base !== NO_TRAIN) {
    const car = { ...next, roomId: BROWN } as const;
    if (previous.atStation === UNIVERSITY && sameLines(event, [UNIVERSITY_CAR_DEPARTS])) {
      return { ...car, atStation: false, doorsOpen: false, canWait: true, event: "departed-university-onboard" };
    }
    if (previous.atStation === false && sameLines(event, BROWN_ARRIVES)) {
      return { ...car, atStation: JUNCTION, doorsOpen: true, canAlight: true, event: "arrived-junction-onboard" };
    }
    if (event.length === 0 && (base !== OUT_REFUSED || previous.atStation === false)) {
      const atStation = previous.atStation === JUNCTION ? undefined : previous.atStation;
      return { ...car, atStation, doorsOpen: atStation === false ? false : undefined, canWait: atStation !== undefined };
    }
  }
  if (location === "TUBE STATION" && room === JUNCTION && base !== NO_TRAIN && base !== OUT_REFUSED
    && (event.length === 0 || sameLines(event, [JUNCTION_CAR_DEPARTS]))) {
    return { ...next, roomId: JUNCTION, atStation: JUNCTION };
  }
  return unknown;
}
