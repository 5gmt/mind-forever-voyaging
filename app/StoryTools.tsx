"use client";

/* eslint-disable @next/next/no-img-element -- the viewer presents archival scans at their natural proportions */

import { FormEvent, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { cinemaActionUiText, homeActionUiText, homeMapArrivalText, churchTalkHelp, cityHallTalkHelp, localizeSceneActionLabel, localizeSceneObjectName, localizeSimulationMapLabel, localizeSimulationPlace, mealActionUiText, navigationSteps, navigationUiText, packageInteractiveLocale, sceneActionsLocale, sceneActionUiText, uiText, type Locale, type UiKey } from "./localization";
import type { WorldObject } from "./world-data";

export type PackageItem = "map" | "decoder" | "manual";
export type InteractionLevel = "classic" | "guided" | "actions";
export type RockvilLandmark = { id: string; label: string; targetId: string; x: number; y: number; kind?: "landmark" | "fieldwork"; assignment?: number };
export type MapRoutePreview = { destination: RockvilLandmark; nextCommand: string | null; nextPlace: string | null; steps: number; arrived: boolean };

export const ROCKVIL_LANDMARKS: RockvilLandmark[] = [
  { id: "zoo", label: "Zoological Garden", targetId: "ZOO-ENTRANCE", x: 18.5, y: 33.5 },
  { id: "aquarium", label: "Aquarium", targetId: "AQUARIUM-AND-KENNEDY", x: 34, y: 30.5 },
  { id: "riverside", label: "Riverside Park", targetId: "RIVER-AND-PARK", x: 64.5, y: 34.5 },
  { id: "railroad", label: "Railroad Museum", targetId: "MUSEUM-ENTRANCE", x: 57, y: 38.5 },
  { id: "north-central", label: "North Central Station", targetId: "BODANSKI-SQUARE", x: 50.5, y: 43.5 },
  { id: "halley", label: "Halley Museum", targetId: "HALLEY-AND-PARK", x: 24.5, y: 49.5 },
  { id: "huang", label: "Huang Hall", targetId: "HUANG-HALL", x: 32.5, y: 42.5 },
  { id: "infotech", label: "InfoTech Building", targetId: "MAIN-AND-KENNEDY", x: 44.5, y: 52.5 },
  { id: "church", label: "St. Michael's Church", targetId: "ST-MICHAELS", x: 55.5, y: 50.5, assignment: 6 },
  { id: "kennedy", label: "Kennedy Park", targetId: "KENNEDY-PARK", x: 35.5, y: 60.5 },
  { id: "library", label: "Main Library", targetId: "SOUTHWAY-AND-PARK", x: 28.5, y: 70.5 },
  { id: "meal", label: "Restaurant", targetId: "ROYS-PAGODA", x: 19.5, y: 59.5, kind: "fieldwork", assignment: 0 },
  { id: "official", label: "City Hall", targetId: "CITY-HALL", x: 31.5, y: 52.5, kind: "fieldwork", assignment: 1 },
  { id: "power", label: "Power Station", targetId: "POWER-STATION", x: 58, y: 76, kind: "fieldwork", assignment: 2 },
  { id: "newspaper", label: "Newspaper", targetId: "BODANSKI-SQUARE", x: 47, y: 41, kind: "fieldwork", assignment: 3 },
  { id: "transit", label: "Transit", targetId: "SKYBUS-TERMINAL", x: 39.5, y: 50, kind: "fieldwork", assignment: 4 },
  { id: "court", label: "Courthouse", targetId: "COURTHOUSE", x: 29.5, y: 57, kind: "fieldwork", assignment: 5 },
  { id: "movie", label: "Cinema", targetId: "CINEMA", x: 53.5, y: 35, kind: "fieldwork", assignment: 7 },
  { id: "home", label: "Your apartment", targetId: "PARKVIEW-APARTMENTS", x: 25.5, y: 69, kind: "fieldwork", assignment: 8 },
];

const UNIVERSITY_TUBE_LANDMARKS = ROCKVIL_LANDMARKS.map((landmark) => landmark.id === "transit"
  ? { ...landmark, label: "University Tube entrance", targetId: "ELM-AND-UNIVERSITY", x: 26.8, y: 64.9 }
  : landmark);

export const rockvilLandmarks = (initialTransit: boolean) => initialTransit ? UNIVERSITY_TUBE_LANDMARKS : ROCKVIL_LANDMARKS;

const isUniversityTubeEntrance = (landmark: RockvilLandmark) => landmark.id === "transit" && landmark.targetId === "ELM-AND-UNIVERSITY";
export const rockvilLandmarkLabel = (locale: Locale, landmark: RockvilLandmark, home2041: boolean) =>
  locale === "ja" && isUniversityTubeEntrance(landmark) ? "大学前チューブ駅入口"
    : localizeSimulationMapLabel(locale, landmark.id, landmark.label, home2041);

const TRANSIT_PLACE_NAMES = {
  "TUBE-AT-UNIVERSITY": { en: "University Tube Station", ja: "大学前チューブ駅" },
  "BROWN-TUBECAR": { en: "Brownline tubecar", ja: "ブラウン線の車内" },
  "TUBE-JUNCTION": { en: "Junction Tube Station", ja: "ジャンクション駅" },
  "SKYBUS-TERMINAL": { en: "Skybus Terminal", ja: "スカイバス・ターミナル" },
} as const;

export const transitPlaceName = (locale: Locale, roomId?: string) =>
  TRANSIT_PLACE_NAMES[roomId as keyof typeof TRANSIT_PLACE_NAMES]?.[locale];

const TRANSIT_ACTION_LABELS = {
  DOWN: { en: "Go down to the University Tube Station", ja: "階段を下りて大学前チューブ駅に入る" },
  "WAIT FOR 1 MINUTE": { en: "Wait one minute", ja: "1分待つ" },
  IN: { en: "Board the Brownline train", ja: "ブラウン線に乗る" },
  OUT: { en: "Get off at Junction", ja: "ジャンクション駅で降りる" },
  UP: { en: "Go up to Skybus Terminal", ja: "階段を上ってスカイバス・ターミナルへ" },
} as const;

export type TransitCommand = keyof typeof TRANSIT_ACTION_LABELS;
const TRANSIT_SECTION = { en: "Tube travel", ja: "チューブでの移動" };
const TRANSIT_GUIDANCE = {
  en: [
    "From Elm & University, go down to the Tube station. Wait for a Brownline train to arrive and open its doors, then board with recording off.",
    "After boarding, watch for the train to depart. With recording off, wait one minute twice, using two separate commands. Count only commands sent after the departure message.",
    "Start recording while the train is still between stations. Then wait one more minute with a single command.",
    "When the train arrives at Junction and opens its doors, get off immediately with recording still on, then stop recording.",
    "Go up to Skybus Terminal. Head southeast, then southwest, to return to Kennedy Park.",
  ],
  ja: [
    "エルム通りとユニバーシティ大通りの交差点から、階段を下りてチューブ駅に入ります。ブラウン線の車両が着いて扉が開いたら、録画を停止したまま乗ります。",
    "車内で発車を確認したあと、録画を停止したまま、1分待つ操作を別々に2回行います。発車したときの入力は、この2回に含めません。",
    "車両がまだ走行中のうちに録画を始めます。そのあと、1分待つ操作を1回行います。",
    "ジャンクション駅に着いて扉が開いたら、録画したまますぐに降ります。ホームに降りたら録画を停止します。",
    "階段を上ってスカイバス・ターミナルへ出ます。南東、南西の順に進むとケネディ公園に戻ります。",
  ],
};

export function TransitGuidance({ locale }: { locale: Locale }) {
  return <details className="transit-guidance" lang={locale}>
    <summary>{TRANSIT_SECTION[locale]}</summary>
    {TRANSIT_GUIDANCE[locale].map((step) => <p key={step}>{step}</p>)}
  </details>;
}

export function TransitControls({ locale, level, commands, guidance, onCommand }: {
  locale: Locale; level: InteractionLevel; commands: readonly TransitCommand[];
  guidance: boolean; onCommand: (command: TransitCommand) => void;
}) {
  if (level === "classic" || (!guidance && !commands.length)) return null;
  return <section className="transit-controls" lang={locale} aria-label={TRANSIT_SECTION[locale]}>
    {commands.length > 0 && <>
      <p>{cinemaActionUiText(locale, level === "guided" ? "guidedInstruction" : "actionsInstruction")}</p>
      <div className="transit-actions">{commands.map((command) =>
        <button key={command} type="button" className="transit-control" data-command={command} onClick={() => onCommand(command)}>{TRANSIT_ACTION_LABELS[command][locale]}</button>)}</div>
    </>}
    {guidance && <TransitGuidance locale={locale} />}
  </section>;
}

const FIRST_REVIEW_ACTIONS = {
  ABORT: "firstReviewAbort",
  "WAIT FOR 5 MINUTES": "firstReviewWait",
  PEOF: "firstReviewOffice",
} as const satisfies Record<string, UiKey>;

export type FirstReviewLineCommand = keyof typeof FIRST_REVIEW_ACTIONS;

export function FirstReviewControls({ locale, level, commands, disabled, onCommand }: {
  locale: Locale;
  level: "guided" | "actions";
  commands: readonly FirstReviewLineCommand[];
  disabled: boolean;
  onCommand: (command: FirstReviewLineCommand) => void;
}) {
  const heading = uiText(locale, "firstReviewHeading");
  return <section className="first-review-controls" lang={locale} aria-label={heading}>
    <h2 className="section-kicker">{heading}</h2>
    <p>{cinemaActionUiText(locale, level === "guided" ? "guidedInstruction" : "actionsInstruction")}</p>
    <div className="transit-actions">{commands.map((command) =>
      <button key={command} type="button" disabled={disabled} onClick={() => onCommand(command)}>
        {uiText(locale, FIRST_REVIEW_ACTIONS[command])}
      </button>)}</div>
  </section>;
}

export function TransitCompleteNotice({ locale }: { locale: Locale }) {
  return <p className="transit-complete-notice" lang={locale}>{locale === "ja"
    ? <>このリーダーの録画要項では9件すべてにチェックが付きました。チェックは原作の応答をもとにした推定です。現在も <span lang="en">Simulation Mode</span> にいます。</>
    : "All nine recording tasks are marked in this reader. The checkmarks are estimates from the story’s responses. You are still in Simulation Mode."}</p>;
}

export const INTERFACE_PORTS = [
  { id: "simulation", name: "Simulation Controller", match: /Simulation Controller/i },
  { id: "hvac", name: "HVAC Controller", match: /HVAC Controller/i },
  { id: "janitorial", name: "Janitorial Controller", match: /Janitorial Controller/i },
  { id: "traffic", name: "Metropolitan Traffic Computer", match: /Metropolitan Traffic Computer/i },
  { id: "weather", name: "National Weather Center Computer", match: /National Weather Center Computer/i },
  { id: "wnn", name: "WNN Feeder", match: /WNN Feeder/i },
  { id: "auditing", name: "IRS Auditing System", match: /IRS Auditing System/i },
] as const;

type InterfacePortId = (typeof INTERFACE_PORTS)[number]["id"];

const hasFlag = (object: WorldObject, flag: string) => object.flags.includes(flag);
const handles = (object: WorldObject, roomId: string | null | undefined, ...verbs: string[]) => verbs.some((verb) => {
  if (object.refusalOnlyVerbs.includes(verb) || !object.guaranteedVerbs.includes(verb)) return false;
  const globalBranchApplies = object.globalVerbs.includes(verb) && (!object.actionRooms.length || Boolean(roomId && object.actionRooms.includes(roomId)));
  return globalBranchApplies || Boolean(roomId && object.verbRooms[verb]?.includes(roomId));
});

type SceneAction = { label: string; id: string; command: (noun: string) => string };
const canonicalActions: Array<{ verbs: string[]; action: SceneAction }> = [
  { verbs: ["EXAMINE"], action: { label: "Examine", id: "examine", command: (noun) => `examine ${noun}` } },
  { verbs: ["READ"], action: { label: "Read", id: "read", command: (noun) => `read ${noun}` } },
  { verbs: ["SEARCH"], action: { label: "Search", id: "search", command: (noun) => `search ${noun}` } },
  { verbs: ["LOOK-INSIDE"], action: { label: "Look inside", id: "look-inside", command: (noun) => `look inside ${noun}` } },
  { verbs: ["LOOK-UNDER"], action: { label: "Look under", id: "look-under", command: (noun) => `look under ${noun}` } },
  { verbs: ["LOOK-BEHIND"], action: { label: "Look behind", id: "look-behind", command: (noun) => `look behind ${noun}` } },
  { verbs: ["SMELL"], action: { label: "Smell", id: "smell", command: (noun) => `smell ${noun}` } },
  { verbs: ["LISTEN"], action: { label: "Listen", id: "listen", command: (noun) => `listen to ${noun}` } },
  { verbs: ["TOUCH"], action: { label: "Touch", id: "touch", command: (noun) => `touch ${noun}` } },
  { verbs: ["COUNT"], action: { label: "Count", id: "count", command: (noun) => `count ${noun}` } },
  { verbs: ["TAKE"], action: { label: "Take", id: "take", command: (noun) => `take ${noun}` } },
  { verbs: ["BUY"], action: { label: "Buy", id: "buy", command: (noun) => `buy ${noun}` } },
  { verbs: ["EAT"], action: { label: "Eat", id: "eat", command: (noun) => `eat ${noun}` } },
  { verbs: ["DRINK"], action: { label: "Drink", id: "drink", command: (noun) => `drink ${noun}` } },
  { verbs: ["OPEN"], action: { label: "Open", id: "open", command: (noun) => `open ${noun}` } },
  { verbs: ["CLOSE"], action: { label: "Close", id: "close", command: (noun) => `close ${noun}` } },
  { verbs: ["SWIM"], action: { label: "Swim", id: "swim", command: (noun) => `swim in ${noun}` } },
  { verbs: ["THROUGH", "WALK-TO"], action: { label: "Enter", id: "enter", command: (noun) => `enter ${noun}` } },
  { verbs: ["LEAVE", "DISEMBARK"], action: { label: "Leave", id: "leave", command: (noun) => `leave ${noun}` } },
  { verbs: ["BOARD"], action: { label: "Board", id: "board", command: (noun) => `board ${noun}` } },
  { verbs: ["SIT"], action: { label: "Sit", id: "sit", command: (noun) => `sit on ${noun}` } },
  { verbs: ["SIT-NEXT-TO"], action: { label: "Sit beside", id: "sit-next", command: (noun) => `sit next to ${noun}` } },
  { verbs: ["LIE-DOWN"], action: { label: "Lie down", id: "lie", command: (noun) => `lie on ${noun}` } },
  { verbs: ["CLIMB-FOO"], action: { label: "Climb", id: "climb", command: (noun) => `climb ${noun}` } },
  { verbs: ["CLIMB-ON"], action: { label: "Climb on", id: "climb-on", command: (noun) => `climb on ${noun}` } },
  { verbs: ["CLIMB-UP"], action: { label: "Climb up", id: "climb-up", command: (noun) => `climb up ${noun}` } },
  { verbs: ["CLIMB-DOWN"], action: { label: "Climb down", id: "climb-down", command: (noun) => `climb down ${noun}` } },
  { verbs: ["CLIMB-OVER"], action: { label: "Climb over", id: "climb-over", command: (noun) => `climb over ${noun}` } },
  { verbs: ["CROSS"], action: { label: "Cross", id: "cross", command: (noun) => `cross ${noun}` } },
  { verbs: ["PUSH"], action: { label: "Push", id: "push", command: (noun) => `push ${noun}` } },
  { verbs: ["MOVE"], action: { label: "Move", id: "move", command: (noun) => `move ${noun}` } },
  { verbs: ["TURN"], action: { label: "Turn", id: "turn", command: (noun) => `turn ${noun}` } },
  { verbs: ["ON"], action: { label: "Switch on", id: "on", command: (noun) => `switch on ${noun}` } },
  { verbs: ["OFF"], action: { label: "Switch off", id: "off", command: (noun) => `switch off ${noun}` } },
  { verbs: ["WASH"], action: { label: "Wash", id: "wash", command: (noun) => `wash ${noun}` } },
  { verbs: ["WEAR"], action: { label: "Wear", id: "wear", command: (noun) => `wear ${noun}` } },
  { verbs: ["REMOVE", "TAKE-OFF"], action: { label: "Remove", id: "remove", command: (noun) => `remove ${noun}` } },
  { verbs: ["PLAY", "PLAY-WITH"], action: { label: "Play", id: "play", command: (noun) => `play with ${noun}` } },
  { verbs: ["SQUEEZE"], action: { label: "Squeeze", id: "squeeze", command: (noun) => `squeeze ${noun}` } },
  { verbs: ["SHAKE"], action: { label: "Shake", id: "shake", command: (noun) => `shake ${noun}` } },
  { verbs: ["KICK"], action: { label: "Kick", id: "kick", command: (noun) => `kick ${noun}` } },
  { verbs: ["KNOCK"], action: { label: "Knock", id: "knock", command: (noun) => `knock on ${noun}` } },
  { verbs: ["FOLLOW"], action: { label: "Follow", id: "follow", command: (noun) => `follow ${noun}` } },
  { verbs: ["CALL"], action: { label: "Call", id: "call", command: (noun) => `call ${noun}` } },
  { verbs: ["COMFORT"], action: { label: "Comfort", id: "comfort", command: (noun) => `comfort ${noun}` } },
];

const actionsFor = (object: WorldObject, roomId?: string | null) => {
  const actions: SceneAction[] = [];
  const actionFor = (verb: string) => canonicalActions.find((candidate) => candidate.verbs.includes(verb))!.action;
  if (hasFlag(object, "ACTORBIT")) actions.push({ label: "Talk", id: "talk", command: (noun) => `${noun}, hello` });
  if (hasFlag(object, "READBIT") || object.hasText || ["MAP", "DECODER", "MAGAZINE-ARTICLE"].includes(object.id)) actions.push(actionFor("READ"));
  if (hasFlag(object, "TAKEBIT") && !hasFlag(object, "TRYTAKEBIT") && !object.refusalOnlyVerbs.includes("TAKE")) actions.push(actionFor("TAKE"));
  if (hasFlag(object, "EATBIT") && !object.refusalOnlyVerbs.includes("EAT")) actions.push(actionFor("EAT"));
  if (hasFlag(object, "DRINKBIT") && !object.refusalOnlyVerbs.includes("DRINK")) actions.push(actionFor("DRINK"));
  if (hasFlag(object, "WEARBIT") && !object.refusalOnlyVerbs.includes("WEAR")) actions.push(actionFor("WEAR"));
  if (hasFlag(object, "FURNITUREBIT") && !object.refusalOnlyVerbs.includes("SIT")) actions.push(actionFor("SIT"));
  else if (hasFlag(object, "VEHBIT") && !object.refusalOnlyVerbs.includes("BOARD")) actions.push(actionFor("BOARD"));
  const usedAuthoredVerbs = new Set<string>();
  for (const definition of canonicalActions) {
    // Local-global place nouns often route ENTER/LEAVE to the parser's generic
    // "which direction?" response. The map and compass provide exact exits instead.
    if (object.initialLocation === "LOCAL-GLOBALS" && ["enter", "leave"].includes(definition.action.id)) continue;
    if (!handles(object, roomId, ...definition.verbs)) continue;
    const matchingGroups = object.verbGroups.filter((group) => group.some((verb) => definition.verbs.includes(verb)));
    if (matchingGroups.some((group) => group.every((verb) => usedAuthoredVerbs.has(verb)))) continue;
    actions.push(definition.action);
    matchingGroups.flat().forEach((verb) => usedAuthoredVerbs.add(verb));
  }
  return [...new Map(actions.map((action) => [action.id, action])).values()];
};

export const hasUsefulSceneAction = (object: WorldObject, roomId?: string | null) => Boolean(object.commandNoun && actionsFor(object, roomId).length);

const PEOF_ACTION_IDS: Readonly<Record<string, readonly string[]>> = {
  perelman: ["talk", "examine"],
  desk: ["examine", "look-inside"],
  decoder: ["examine", "read"],
  map: ["examine", "read"],
  pen: ["examine"],
  "magazine article": ["examine", "read"],
};

const visibleActionsFor = (object: WorldObject, roomId?: string | null) => {
  const actions = actionsFor(object, roomId);
  if (roomId !== "OFFICE" || !object.commandNoun) return actions;
  const approved = PEOF_ACTION_IDS[object.commandNoun];
  return approved ? approved.flatMap((id) => actions.find((action) => action.id === id) ?? []) : [];
};

const guidedActionFor = (object: WorldObject, roomId?: string | null) => {
  const actions = visibleActionsFor(object, roomId);
  if (hasFlag(object, "ACTORBIT")) return actions.find((action) => action.id === "talk") ?? actions[0];
  if (hasFlag(object, "READBIT") || object.hasText || ["MAP", "DECODER", "MAGAZINE-ARTICLE"].includes(object.id)) return actions.find((action) => action.id === "read") ?? actions[0];
  return actions.find((action) => action.id === "examine") ?? actions[0];
};

const actionCommand = (object: WorldObject, action: SceneAction) => action.command(object.commandNoun!);

const PEOF_SCENE_NOUNS = new Set(["perelman", "desk", "decoder", "map", "pen", "magazine article"]);

export function SceneActions({ objects, roomId, level, locale, initial2041 = false, lineInput = false, homeControlsRoom, sendCommand, draftCommand, disabled }: { objects: WorldObject[]; roomId?: string | null; level: InteractionLevel; locale: Locale; initial2041?: boolean; lineInput?: boolean; homeControlsRoom?: string; sendCommand: (command: string) => void; draftCommand: (command: string) => void; disabled: boolean }) {
  const usableObjects = useMemo(() => objects.filter((object) =>
    hasUsefulSceneAction(object, roomId)
      && (object.id !== "GOVERNMENT-OFFICIAL" || (initial2041 && lineInput && roomId === "CITY-HALL"))
      && (object.id !== "CHURCH-OFFICIAL" || (initial2041 && lineInput && roomId === "ST-MICHAELS"))
      && (roomId !== "OFFICE" || PEOF_SCENE_NOUNS.has(object.commandNoun!)),
  ), [initial2041, lineInput, objects, roomId]);
  if (level === "classic") return null;
  // This approved, observed order is deliberately separate from prose-derived
  // nouns: arrival never mentions food. Do not expose generic GLOBAL-OBJECTS
  // or use MEAL's source command noun "food" / other authored verbs here.
  if (initial2041 && lineInput && roomId === "ROYS-PAGODA") {
    const guided = level === "guided";
    return <section className={`scene-actions scene-meal ${guided ? "scene-words" : ""}`} lang={locale} aria-label={mealActionUiText(locale, "landmark")}>
      <div className="scene-actions-heading"><span>{mealActionUiText(locale, "heading")}</span><small>{mealActionUiText(locale, guided ? "guidedInstruction" : "actionsInstruction")}</small></div>
      {guided ? <div className="scene-word-list"><button type="button" onClick={() => draftCommand("BUY MEAL")} disabled={disabled}><span>{localizeSceneObjectName(locale, roomId, "MEAL", "Meal")}</span>{" "}<small>{localizeSceneActionLabel(locale, roomId, "MEAL", "buy", "Order")}</small></button></div>
        : <div className="scene-object-grid"><article className="scene-object"><strong>{localizeSceneObjectName(locale, roomId, "MEAL", "Meal")}</strong><div><button type="button" onClick={() => sendCommand("BUY MEAL")} disabled={disabled}>{mealActionUiText(locale, "orderMeal")}</button></div></article></div>}
    </section>;
  }
  if (initial2041 && lineInput && roomId === "CINEMA") {
    const guided = level === "guided";
    return <section className={`scene-actions scene-cinema ${guided ? "scene-words" : ""}`} lang={locale} aria-label={cinemaActionUiText(locale, "landmark")}>
      <div className="scene-actions-heading"><span>{cinemaActionUiText(locale, "heading")}</span><small>{cinemaActionUiText(locale, guided ? "guidedInstruction" : "actionsInstruction")}</small></div>
      <div className={guided ? "scene-word-list" : "scene-object-grid"}>{([
        ["BUY TICKET", "ticket", "buy", "buyTicket"], ["IN", "theatre", "enter", "enterTheatre"],
      ] as const).map(([command, target, action, label]) => guided
        ? <button key={command} type="button" onClick={() => draftCommand(command)} disabled={disabled}><span>{cinemaActionUiText(locale, target)}</span>{" "}<small>{cinemaActionUiText(locale, action)}</small></button>
        : <article className="scene-object" key={command}><strong>{cinemaActionUiText(locale, target)}</strong><div><button type="button" onClick={() => sendCommand(command)} disabled={disabled}>{cinemaActionUiText(locale, label)}</button></div></article>)}</div>
    </section>;
  }
  const homeDoor = initial2041 && lineInput && homeControlsRoom === roomId
    ? roomId === "PARKVIEW-APARTMENTS" ? "building" : roomId === "PARKVIEW-HALL" ? "apartment" : null
    : null;
  const guided = level === "guided";
  const homeAction = homeDoor && <section className="scene-actions scene-home" lang={locale} aria-label={homeActionUiText(locale, "landmark")}>
    <div className="scene-actions-heading"><span>{homeActionUiText(locale, "landmark")}</span><small>{cinemaActionUiText(locale, guided ? "guidedInstruction" : "actionsInstruction")}</small></div>
    <div className="scene-word-list"><button type="button" onClick={() => (guided ? draftCommand : sendCommand)("OPEN DOOR WITH KEY")} disabled={disabled}>{homeActionUiText(locale, homeDoor)}</button></div>
  </section>;
  if (!usableObjects.length) return homeAction;
  const displayLocale = sceneActionsLocale(locale, roomId, initial2041);
  const objectName = (object: WorldObject) => {
    const name = localizeSceneObjectName(displayLocale, roomId, object.id, object.name);
    return <span lang={name !== object.name ? displayLocale : "en"}>{name}</span>;
  };
  const actionLabel = (object: WorldObject, action: SceneAction) => {
    const label = localizeSceneActionLabel(displayLocale, roomId, object.id, action.id, action.label);
    return <span lang={label !== action.label ? displayLocale : "en"}>{label}</span>;
  };

  if (guided) return <>{homeAction}<section className="scene-actions scene-words" lang={displayLocale} aria-label={sceneActionUiText(displayLocale, "guidedLandmark")}>
    <div className="scene-actions-heading"><span>{sceneActionUiText(displayLocale, "guidedHeading")}</span><small>{sceneActionUiText(displayLocale, "guidedInstruction")}</small></div>
    {usableObjects.some((object) => object.id === "GOVERNMENT-OFFICIAL") && <p className="scene-official-help">{cityHallTalkHelp(displayLocale, "guided")}</p>}
    {usableObjects.some((object) => object.id === "CHURCH-OFFICIAL") && <p className="scene-official-help">{churchTalkHelp(displayLocale, "guided")}</p>}
    <div className="scene-word-list">{usableObjects.slice(0, 6).map((object) => { const action = guidedActionFor(object, roomId); return <button type="button" key={object.id} onClick={() => draftCommand(actionCommand(object, action))} disabled={disabled}>{objectName(object)}<small>{actionLabel(object, action)}</small></button>; })}</div>
  </section></>;

  return (
    <>{homeAction}<section className="scene-actions" lang={displayLocale} aria-label={sceneActionUiText(displayLocale, "actionsLandmark")}>
      <div className="scene-actions-heading"><span>{sceneActionUiText(displayLocale, "actionsHeading")}</span><small>{sceneActionUiText(displayLocale, "actionsInstruction")}</small></div>
      <div className="scene-object-grid">
        {usableObjects.map((object) => {
          return <article className="scene-object" key={object.id}>
            <strong>{objectName(object)}</strong>
            {object.id === "GOVERNMENT-OFFICIAL" && <p className="scene-official-help">{cityHallTalkHelp(displayLocale, "actions")}</p>}
            {object.id === "CHURCH-OFFICIAL" && <p className="scene-official-help">{churchTalkHelp(displayLocale, "actions")}</p>}
            <div>{visibleActionsFor(object, roomId).map((action) => <button type="button" key={action.id} onClick={() => sendCommand(actionCommand(object, action))} disabled={disabled}>{actionLabel(object, action)}</button>)}</div>
          </article>;
        })}
      </div>
    </section></>
  );
}

export function RockvilNavigator({ currentRoomId, routePreview, onSelect, onStep, onClear, stepLabel, disabled, lang = "en", home2041 = false, landmarks = ROCKVIL_LANDMARKS }: { currentRoomId: string | null; routePreview: MapRoutePreview | null; onSelect: (landmark: RockvilLandmark) => void; onStep: () => void; onClear?: () => void; stepLabel?: string; disabled: boolean; lang?: Locale; home2041?: boolean; landmarks?: readonly RockvilLandmark[] }) {
  const text = (key: Parameters<typeof navigationUiText>[1]) => navigationUiText(lang, key);
  const label = (landmark: RockvilLandmark) => rockvilLandmarkLabel(lang, landmark, home2041);
  const labelLanguage = (landmark: RockvilLandmark) => label(landmark) !== landmark.label ? lang : "en";
  const nextPlace = routePreview?.nextPlace;
  const displayedNextPlace = nextPlace
    ? (home2041 && nextPlace === "Skybus Terminal" ? transitPlaceName(lang, "SKYBUS-TERMINAL") : undefined)
      ?? localizeSimulationPlace(lang, nextPlace, home2041)
    : null;
  return <section className="rockvil-navigator" aria-label={text("landmark")} lang={lang}>
    <div className="navigator-heading"><div><span>{text("heading")}</span><strong>{text("chooseDestination")}</strong></div><small>{text("headingNote")}</small></div>
    <div className="navigator-map-scroll"><div className="navigator-map-stage"><img src="/package/rockvil-map-back.jpg" alt={text("mapAlt")} />
      <div className="map-hotspots navigator-hotspots" aria-label={text("destinations")}>{landmarks.map((landmark) => <button type="button" key={landmark.id} className={`${landmark.kind === "fieldwork" ? "fieldwork" : "landmark"} ${currentRoomId === landmark.targetId ? "current" : ""} ${routePreview?.destination.id === landmark.id ? "selected" : ""}`} style={{ "--map-x": `${landmark.x}%`, "--map-y": `${landmark.y}%` } as CSSProperties} onClick={() => onSelect(landmark)} lang={labelLanguage(landmark)} aria-label={`${label(landmark)}${landmark.kind === "fieldwork" ? navigationUiText(labelLanguage(landmark), "fieldworkSuffix") : ""}${currentRoomId === landmark.targetId ? navigationUiText(labelLanguage(landmark), "currentSuffix") : ""}`}><span lang={labelLanguage(landmark)}>{label(landmark)}</span></button>)}</div>
    </div></div>
    {routePreview ? <div className="navigator-route"><div><span>{text("routeTo")}</span><strong lang={labelLanguage(routePreview.destination)}>{label(routePreview.destination)}</strong>{routePreview.arrived ? <small>{home2041 && routePreview.destination.id === "home" ? homeMapArrivalText(lang) : isUniversityTubeEntrance(routePreview.destination) ? (lang === "ja" ? "大学前チューブ駅入口に着きました。" : "You have reached the University Tube entrance.") : text("arrived")}</small> : routePreview.nextCommand ? <small>{navigationSteps(lang, routePreview.steps, routePreview.nextCommand)}{nextPlace && <>{lang === "ja" ? "（" : " toward "}<span lang={displayedNextPlace !== nextPlace ? lang : "en"}>{displayedNextPlace}</span>{lang === "ja" ? "方面）" : ""}</>}</small> : <small>{text("noStart")}</small>}</div><div className="navigator-route-actions">{routePreview.nextCommand && !routePreview.arrived && <button type="button" onClick={onStep} disabled={disabled}>{stepLabel ?? text("takeStep")}</button>}{onClear && <button className="route-clear" type="button" onClick={onClear}>{text("clear")}</button>}</div></div> : <p className="navigator-empty">{text("empty")}</p>}
  </section>;
}

export function InterfaceWorkbench({ portIds, sendCommand, disabled }: { portIds: InterfacePortId[]; sendCommand: (command: string) => void; disabled: boolean }) {
  const [active, setActive] = useState<InterfacePortId>(portIds[0] || "simulation");
  const [hvacSystem, setHvacSystem] = useState("ventilation");
  const [hvacSector, setHvacSector] = useState("alpha");
  const [janitorialFunction, setJanitorialFunction] = useState("bathrooms");
  const [janitorialTime, setJanitorialTime] = useState("9:00");
  const [trafficParameter, setTrafficParameter] = useState("morning rush hour start");
  const [trafficTime, setTrafficTime] = useState("7:00");
  const [auditPercent, setAuditPercent] = useState("3");
  const [feedBuffer, setFeedBuffer] = useState("world news buffer");

  const submit = (event: FormEvent, command: string) => { event.preventDefault(); sendCommand(command); };
  const selectedActive = portIds.includes(active) ? active : portIds[0];
  const port = INTERFACE_PORTS.find((candidate) => candidate.id === selectedActive);
  if (!portIds.length) return <p className="empty-copy">Read the List of Active Ports to connect.</p>;

  return <div className="interface-workbench">
    <div className="port-tabs" role="tablist" aria-label="Connected systems">
      {portIds.map((id) => { const item = INTERFACE_PORTS.find((candidate) => candidate.id === id)!; return <button type="button" role="tab" aria-selected={selectedActive === id} key={id} onClick={() => setActive(id)}>{item.name}</button>; })}
    </div>
    <section className="port-console">
      <div className="port-console-title"><div><span className="system-node" /><strong>{port?.name}</strong></div><button type="button" onClick={() => sendCommand(`${port?.name}, status`)} disabled={disabled}>Request status</button></div>

      {selectedActive === "hvac" && <form onSubmit={(event) => submit(event, `hvac controller, turn on ${hvacSystem} for ${hvacSector} sector`)}>
        <label>System<select value={hvacSystem} onChange={(event) => setHvacSystem(event.target.value)}><option>heating</option><option>cooling</option><option>ventilation</option></select></label>
        <label>Sector<select value={hvacSector} onChange={(event) => setHvacSector(event.target.value)}><option value="alpha">Alpha · living quarters</option><option value="beta">Beta · offices</option><option value="gamma">Gamma · control center</option><option value="delta">Delta · maintenance core</option></select></label>
        <div className="form-actions"><button type="submit" disabled={disabled}>Turn on</button><button type="button" onClick={() => sendCommand(`hvac controller, shut off ${hvacSystem} for ${hvacSector} sector`)} disabled={disabled}>Shut off</button></div>
      </form>}

      {selectedActive === "janitorial" && <form onSubmit={(event) => submit(event, `janitorial controller, set ${janitorialFunction} for ${janitorialTime}`)}>
        <label>Function<select value={janitorialFunction} onChange={(event) => setJanitorialFunction(event.target.value)}><option value="floors">Floors</option><option value="bathrooms">Bathrooms</option><option value="garbage disposal">Garbage disposal</option><option value="rotating functions">Rotating functions</option></select></label>
        <label>Time · 8:00–11:30pm<input value={janitorialTime} onChange={(event) => setJanitorialTime(event.target.value)} inputMode="decimal" /></label>
        <button type="submit" disabled={disabled}>Set schedule</button>
      </form>}

      {selectedActive === "traffic" && <form onSubmit={(event) => submit(event, `traffic computer, set ${trafficParameter} at ${trafficTime}`)}>
        <label>Rush hour boundary<select value={trafficParameter} onChange={(event) => setTrafficParameter(event.target.value)}><option>morning rush hour start</option><option>morning rush hour end</option><option>evening rush hour start</option><option>evening rush hour end</option></select></label>
        <label>Time<input value={trafficTime} onChange={(event) => setTrafficTime(event.target.value)} inputMode="decimal" /></label>
        <button type="submit" disabled={disabled}>Set time</button>
      </form>}

      {selectedActive === "auditing" && <form onSubmit={(event) => submit(event, `auditing system, change auditing percentage to ${auditPercent}`)}>
        <label>Auditing percentage<input type="number" min="0" max="100" value={auditPercent} onChange={(event) => setAuditPercent(event.target.value)} /></label>
        <button type="submit" disabled={disabled}>Set percentage</button>
      </form>}

      {selectedActive === "wnn" && <div className="wnn-controls">
        <div className="form-actions"><button type="button" onClick={() => sendCommand("wnn feeder, turn on transmitter")} disabled={disabled}>Transmitter on</button><button type="button" onClick={() => sendCommand("wnn feeder, turn off transmitter")} disabled={disabled}>Transmitter off</button></div>
        <label>Feed<select value={feedBuffer} onChange={(event) => setFeedBuffer(event.target.value)}><option value="world news buffer">World News Buffer</option><option value="special report buffer">Special Report Buffer</option><option value="record buffer">Record Buffer</option></select></label>
        <button type="button" onClick={() => sendCommand(`wnn feeder, transmit ${feedBuffer}`)} disabled={disabled}>Transmit selected feed</button>
      </div>}

      {(selectedActive === "simulation" || selectedActive === "weather") && <p className="port-readonly">This connection accepts status requests. Its programming is not adjustable here.</p>}
    </section>
  </div>;
}

export function PackageOverlay({ item, locale, onSelect, onClose, interactiveMap = false, home2041 = false, currentRoomId = null, routePreview = null, routeStepDisabled = false, routeStepLabel = "Use next step", onSelectLandmark, onRouteStep }: { item: PackageItem | null; locale: Locale; onSelect: (item: PackageItem) => void; onClose: () => void; interactiveMap?: boolean; home2041?: boolean; currentRoomId?: string | null; routePreview?: MapRoutePreview | null; routeStepDisabled?: boolean; routeStepLabel?: string; onSelectLandmark?: (landmark: RockvilLandmark) => void; onRouteStep?: () => void }) {
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const interactiveLocale = packageInteractiveLocale(locale, interactiveMap);
  const packageMapLanguage = (landmark: RockvilLandmark) => home2041 && landmark.id === "home" ? locale : interactiveLocale;
  const packageMapLabel = (landmark: RockvilLandmark) => home2041 && landmark.id === "home"
    ? localizeSimulationMapLabel(locale, landmark.id, landmark.label, true) : landmark.label;
  useEffect(() => {
    if (!item) return;
    returnFocusRef.current ??= document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.removeEventListener("keydown", closeOnEscape);
      if (!document.querySelector(".package-overlay")) {
        returnFocusRef.current?.focus();
        returnFocusRef.current = null;
      }
    };
  }, [item, onClose]);
  if (!item) return null;

  return <section className="package-overlay" role="dialog" aria-modal="true" aria-labelledby="package-title" lang={locale}>
    <div className="package-viewer">
      <header><div><span className="section-kicker">{uiText(locale, "packageDialogKicker")}</span><h2 id="package-title">{uiText(locale, "packageDialogTitle")}</h2></div><button type="button" onClick={onClose} aria-label={uiText(locale, "closePackageMaterials")}>×</button></header>
      <nav aria-label={uiText(locale, "packageMaterials")}><button type="button" aria-current={item === "map"} onClick={() => onSelect("map")}>{uiText(locale, "rockvilMap")}</button><button type="button" aria-current={item === "decoder"} onClick={() => onSelect("decoder")}>{uiText(locale, "securityDecoder")}</button><button type="button" aria-current={item === "manual"} onClick={() => onSelect("manual")}>{uiText(locale, "magazineManual")}</button></nav>
      {item === "map" && <figure><div className={`package-image-scroll ${interactiveMap ? "interactive-rockvil-map" : ""}`}><div className="rockvil-map-stage"><img src="/package/rockvil-map-back.jpg" alt={uiText(locale, "packageMapAlt")} />{interactiveMap && <div className="map-hotspots" lang={interactiveLocale} aria-label="Rockvil landmarks">{ROCKVIL_LANDMARKS.map((landmark) => <button type="button" key={landmark.id} className={`${landmark.kind === "fieldwork" ? "fieldwork" : "landmark"} ${currentRoomId === landmark.targetId ? "current" : ""} ${routePreview?.destination.id === landmark.id ? "selected" : ""}`} style={{ "--map-x": `${landmark.x}%`, "--map-y": `${landmark.y}%` } as CSSProperties} onClick={() => onSelectLandmark?.(landmark)} lang={packageMapLanguage(landmark)} aria-label={`${packageMapLabel(landmark)}${landmark.kind === "fieldwork" ? navigationUiText(packageMapLanguage(landmark), "fieldworkSuffix") : ""}${currentRoomId === landmark.targetId ? navigationUiText(packageMapLanguage(landmark), "currentSuffix") : ""}`}><span>{packageMapLabel(landmark)}</span></button>)}</div>}</div></div><figcaption>{interactiveMap ? <span lang={interactiveLocale}>Choose a destination on the original map to plot a walking route. Square markers correspond to Perelman’s field brief.</span> : uiText(locale, "packageMapCaption")} <a href="/package/rockvil-map-back.jpg" target="_blank">{uiText(locale, "openFullSize")}</a></figcaption>{interactiveMap && routePreview && <div className="map-route-card" lang={interactiveLocale}><span>Route</span><strong lang={packageMapLanguage(routePreview.destination)}>{packageMapLabel(routePreview.destination)}</strong>{routePreview.arrived ? <p lang={packageMapLanguage(routePreview.destination)}>{home2041 && routePreview.destination.id === "home" ? homeMapArrivalText(locale) : "You have reached the destination."}</p> : routePreview.nextCommand ? <><p>{routePreview.steps} {routePreview.steps === 1 ? "step" : "steps"} away. Next: <b>{routePreview.nextCommand.toUpperCase()}</b>{routePreview.nextPlace ? ` toward ${routePreview.nextPlace}` : ""}.</p><button type="button" onClick={onRouteStep} disabled={routeStepDisabled}>{routeStepLabel}</button></> : <p>No reliable walking route starts from the current location. Move to a named street and try again.</p>}</div>}</figure>}
      {item === "decoder" && <figure><div className="package-image-scroll decoder-image"><img src="/package/security-decoder.jpg" alt={uiText(locale, "packageDecoderAlt")} /></div><figcaption>{uiText(locale, "packageDecoderCaption")}</figcaption></figure>}
      {item === "manual" && <div className="manual-card"><span aria-hidden="true">D/O</span><div><h3>{uiText(locale, "packageManualHeading")}</h3><p>{uiText(locale, "packageManualDescription")}</p><a href="/package/amfv-manual.pdf" target="_blank">{uiText(locale, "readOriginalPdf")}</a></div></div>}
      <footer>{uiText(locale, "packageAttributionPrefix")} <a href="https://gallery.guetech.org/amfv/amfv.html" target="_blank" rel="noreferrer">The Infocom Gallery</a> {uiText(locale, "packageAttributionAnd")} <a href="https://www.mocagh.org/loadpage.php?getgame=amfv" target="_blank" rel="noreferrer">Museum of Computer Adventure Game History</a>{uiText(locale, "packageAttributionSuffix")}</footer>
    </div>
  </section>;
}
