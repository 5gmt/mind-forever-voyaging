import {
  isTransitRecordingFailure, readTransitTurn, sameTransitTurn, TRANSIT_RECORD_ACTIVATED, TRANSIT_RECORD_DEACTIVATED,
  type TransitObservationState,
} from "./transit-observation.ts";
import type { BridgePresentation } from "./story-presentation.ts";

export type TransitRecordingState = {
  complete: boolean;
  recording: boolean;
  pending?: { stage: "started" | "arrived" | "alighted"; inputId: string };
};

type TransitRecordingObservation = {
  eligible: boolean;
  hasStatus: boolean;
  acceptsInput: boolean;
  recording: boolean;
  presentation: BridgePresentation | null;
  transit: TransitObservationState;
};

export const createTransitRecordingState = (): TransitRecordingState => ({ complete: false, recording: false });

export function observeTransitRecording(
  previous: TransitRecordingState, observation: TransitRecordingObservation,
): TransitRecordingState {
  if (previous.complete) return previous;
  const { eligible, hasStatus, acceptsInput, recording, presentation, transit } = observation;
  const { roomId, event } = transit;
  const turn = readTransitTurn(presentation);
  if (!eligible || !hasStatus || !acceptsInput || !roomId || transit.kind === "unknown"
    || !turn || !sameTransitTurn(transit.turn, turn) || turn.response.some(isTransitRecordingFailure)) {
    return createTransitRecordingState();
  }

  const reset = { complete: false, recording };
  const pending = previous.pending;
  if (transit.kind === "duplicate" || pending?.inputId === turn.inputId) {
    return pending?.inputId === turn.inputId && previous.recording === recording ? previous : reset;
  }
  const onboard = roomId === "BROWN-TUBECAR";
  const beforeArrival = onboard && (transit.atStation === false || transit.atStation === "TUBE-AT-UNIVERSITY");
  const activated = turn.response.includes(TRANSIT_RECORD_ACTIVATED);
  const deactivated = turn.response.includes(TRANSIT_RECORD_DEACTIVATED);
  if (beforeArrival && recording && !previous.recording && turn.command === "RECORD" && activated) {
    return { ...reset, pending: { stage: "started", inputId: turn.inputId } };
  }
  if (pending?.inputId !== turn.echoId || !previous.recording || activated) return reset;

  if (pending.stage === "started" && onboard && recording && !deactivated) {
    if (event === "arrived-junction-onboard") {
      return { ...reset, pending: { stage: "arrived", inputId: turn.inputId } };
    }
    if (beforeArrival) return { ...reset, pending: { stage: "started", inputId: turn.inputId } };
  }
  if (pending.stage === "arrived" && recording && event === "alighted-junction") {
    return { ...reset, pending: { stage: "alighted", inputId: turn.inputId } };
  }
  if (pending.stage === "alighted" && roomId === "TUBE-JUNCTION" && !recording && turn.command === "RECORD OFF" && deactivated) {
    return { complete: true, recording: false };
  }
  return reset;
}
