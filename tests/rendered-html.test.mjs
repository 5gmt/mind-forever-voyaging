import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { access, readFile, readdir } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { companionHeaderLanguage, localizeOutletLabel, localizeSceneActionLabel, localizeSceneObjectName, localizeSimulationMapLabel, localizeSimulationPlace, packageInteractiveLocale, plotAssignmentLabel, recordedProgress, sceneActionsLocale, sceneActionUiText, simulationAssignment, uiText, localizeStoryContent, localizeStoryLeaves, localizeStoryTranscript, observedStoryLeafTranslation } from "../app/localization.ts";
import { assignmentBriefPresentation, initialLineTurnPresentation, observedOrdinaryTurnPresentation, openingPresentation, securityPromptPresentation, storyPresentation } from "../app/story-presentation.ts";
import { projectPresentationHistory, reconcilePresentationHistory } from "../app/presentation-history.ts";

test("static export renders the finished unabridged edition", async () => {
  const html = await readFile(new URL("../out/index.html", import.meta.url), "utf8");
  assert.match(html, /<title>A Mind Forever Voyaging \| Unabridged Modern Edition<\/title>/i);
  assert.match(html, /Original text and story flow preserved/i);
  assert.match(html, /<link rel="icon" href="\/icon\.svg[^"]*"[^>]*type="image\/svg\+xml"/i);
  assert.doesNotMatch(html, /codex-preview|Your site is taking shape|SkeletonPreview|react-loading-skeleton/i);
});

test("ships canonical Release 79 plus an isolated Release 900 QA story", async () => {
  const [story, debugStory, player, bridge, overrides] = await Promise.all([
    readFile(new URL("../public/amfv-r79-s851122.z4", import.meta.url)),
    readFile(new URL("../public/amfv-modern-debug.z4", import.meta.url)),
    readFile(new URL("../public/player.html", import.meta.url), "utf8"),
    readFile(new URL("../public/player-bridge.js", import.meta.url), "utf8"),
    readFile(new URL("../public/player-overrides.css", import.meta.url), "utf8"),
  ]);

  assert.equal(story[0], 4, "story must be Z-machine version 4");
  assert.equal((story[2] << 8) | story[3], 79);
  assert.equal(story.subarray(18, 24).toString("ascii"), "851122");
  assert.equal(createHash("sha256").update(story).digest("hex"), "14e2fd1872c9487e2ca51a7975590358f5ca42a4b439abc39c60b6653511216d");
  assert.equal(debugStory[0], 4);
  assert.equal((debugStory[2] << 8) | debugStory[3], 900);
  assert.equal(debugStory.subarray(18, 24).toString("ascii"), "260808");
  assert.match(player, /"url": "\/amfv-r79-s851122\.z4"/);
  assert.match(player, /"url": "\/amfv-modern-debug\.z4"/);
  assert.match(player, /"play_in_iframe": 1/);
  assert.match(player, /"do_vm_autosave": qaBuild \? 0 : 1/);
  assert.match(bridge, /amfv:bridge/);
  assert.match(bridge, /inputKind/);
  assert.match(bridge, /activePrompt/);
  assert.match(overrides, /--glkote-buffer-bg/);
});

test("preserves the historical source and derives modern context from it", async () => {
  const sourceFiles = (await readdir(new URL("../source/", import.meta.url))).filter((file) => file.endsWith(".zil"));
  const [world, shell] = await Promise.all([
    readFile(new URL("../app/world-data.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/PrismEdition.tsx", import.meta.url), "utf8"),
  ]);

  assert.equal(sourceFiles.length, 10);
  assert.match(world, /export const WORLD_ROOMS/);
  assert.match(world, /"flags": \[/);
  assert.match(world, /"synonyms": \[/);
  assert.match(world, /"handledVerbs": \[/);
  assert.match(world, /"guaranteedVerbs": \[/);
  assert.match(world, /"refusalOnlyVerbs": \[/);
  assert.match(world, /"relatedObjectIds": \[/);
  assert.match(world, /"removedObjectIds": \[/);
  assert.match(world, /"verbGroups": \[/);
  assert.match(world, /"dynamicLocations": \[/);
  assert.match(world, /"movesToCurrentRoom": (?:true|false)/);
  assert.match(world, /"name": "Dr\. Perelman"[\s\S]{0,500}"commandNoun": "perelman"/);
  assert.doesNotMatch(world, /"id": "HORIZON"/);
  assert.match(world, /"name": "Rockvil Centre"/);
  const objects = JSON.parse(world.split("export const WORLD_OBJECTS: WorldObject[] = ")[1].replace(/;\s*$/, ""));
  const rooms = JSON.parse(world.split("export const WORLD_ROOMS: WorldRoom[] = ")[1].split(";\n\nexport const WORLD_OBJECTS")[0]);
  const kennedyPark = rooms.find((room) => room.id === "KENNEDY-PARK");
  assert.deepEqual(kennedyPark.aliases, ["Kennedy Park", "Construction Site"]);
  assert.equal(kennedyPark.yearNames[2041], "Kennedy Park");
  assert.equal(kennedyPark.yearNames[2071], "Construction Site");
  assert.equal(kennedyPark.exits.NE.targetId, "MAIN-AND-KENNEDY");
  assert.ok(kennedyPark.globals.includes("WATER"));
  const churchStreetPark = rooms.find((room) => room.id === "CHURCH-STREET-PARK");
  assert.ok(churchStreetPark.globals.includes("HEIMAN-VILLAGE-OBJECT"));
  assert.ok(!churchStreetPark.globals.includes("CHURCH-OBJECT"));
  const churchEntrance = rooms.find((room) => room.id === "CHURCH-ENTRANCE");
  assert.equal(churchEntrance.exits.IN.targetId, "ST-MICHAELS");
  assert.equal(churchEntrance.exits.WEST.targetId, "ST-MICHAELS");
  assert.equal(churchEntrance.yearNames[2041], "Church Entrance");
  assert.equal(churchEntrance.yearNames[2071], "Street by Vacant Lot");
  const stMichaels = rooms.find((room) => room.id === "ST-MICHAELS");
  assert.equal(stMichaels.yearNames[2041], "St. Michael's");
  assert.equal(stMichaels.yearNames[2071], "Vacant Lot");
  for (const sourceRoom of rooms) for (const exit of Object.values(sourceRoom.exits)) {
    assert.ok(rooms.some((targetRoom) => targetRoom.id === exit.targetId), `${sourceRoom.id} exit must target a known room`);
  }
  const crime = objects.find((object) => object.id === "CRIME");
  assert.equal(crime.action, null);
  assert.deepEqual(crime.handledVerbs, []);
  assert.deepEqual(crime.globalVerbs, []);
  assert.deepEqual(crime.verbRooms, {});
  const maintenanceWorkers = objects.find((object) => object.id === "SABOTEURS");
  assert.deepEqual(maintenanceWorkers.dynamicLocations, ["CORE"]);
  const senator = objects.find((object) => object.id === "RYDER");
  assert.deepEqual(senator.dynamicLocations, ["OFFICE"]);
  assert.ok(!senator.dynamicLocations.includes("NEWS"));
  const waterpool = objects.find((object) => object.id === "WATERPOOL");
  assert.ok(waterpool.dynamicLocations.includes("KENNEDY-PARK"));
  const airConditioning = objects.find((object) => object.id === "AIR-CONDITIONING-UNIT");
  assert.ok(airConditioning.globalVerbs.includes("EXAMINE"));
  assert.ok(!airConditioning.guaranteedVerbs.includes("EXAMINE"));
  const bench = objects.find((object) => object.id === "BENCH");
  assert.deepEqual(bench.handledVerbs, ["EXAMINE"]);
  assert.ok(!bench.handledVerbs.includes("OPEN"));
  assert.ok(bench.relatedObjectIds.includes("GOVERNMENT-OFFICIAL"));
  const officialSnack = objects.find((object) => object.id === "OFFICIAL-SNACK");
  assert.deepEqual(officialSnack.refusalOnlyVerbs.sort(), ["EAT", "TAKE"]);
  assert.ok(objects.find((object) => object.id === "GOVERNMENT-OFFICIAL").removedObjectIds.includes("OFFICIAL-SNACK"));
  const statue = objects.find((object) => object.id === "STATUE");
  assert.ok(statue.relatedObjectIds.includes("PLAQUE"));
  assert.equal(objects.find((object) => object.id === "CHURCH-OFFICIAL").movesToCurrentRoom, true);
  assert.equal(objects.find((object) => object.id === "UNSHAVEN-MAN").movesToCurrentRoom, true);
  assert.match(shell, /object\.movesToCurrentRoom && object\.flags\.includes\("ACTORBIT"\)/);
  const people = objects.find((object) => object.id === "PEOPLE");
  assert.deepEqual(people.verbRooms.EXAMINE, ["ROCKVIL-STADIUM", "BAR"]);
  assert.ok(!people.globalVerbs.includes("EXAMINE"));
  for (const object of objects.filter((candidate) => candidate.commandNoun)) {
    const words = object.commandNoun.split(" ");
    const noun = words.at(-1);
    assert.ok(object.synonyms.some((synonym) => noun === synonym || noun.startsWith(synonym)), `${object.id} must use a parser noun`);
    for (const adjective of words.slice(0, -1)) assert.ok(object.adjectives.some((word) => adjective === word || adjective.startsWith(word)), `${object.id} must use parser adjectives`);
  }
  assert.match(shell, /navigationText\(mapRoutePreview/);
  assert.match(shell, /communicationOutlets/);
  assert.match(shell, /InterfaceWorkbench/);
  assert.match(shell, /SceneActions/);
  assert.match(shell, /Classic/);
  assert.match(shell, /Guided/);
  assert.match(shell, /actionMenus/);
  assert.match(shell, /uiText\(locale, "introPlayStyle"\)/);
  assert.match(shell, /setIntroOpen\(true\)/);
  assert.doesNotMatch(shell, /setIntroOpen\(!hasVisited\)/);
  assert.doesNotMatch(shell, /localStorage\.getItem\("amfv:(?:designation|modes|years|discoveries)"\)/);
  assert.match(shell, /const simulationInvitationSeen = qaEnabled[\s\S]*programming team has finished entering the parameters for the plan/);
  assert.match(shell, /const simulationReady = simulationInvitationSeen && !reviewLineTarget && mode === "Communications Mode" && phase !== "witness" && phase !== "lockdown"/);
  assert.doesNotMatch(shell, /const simulationReady = discovery\.simulationCleared/);
  assert.match(shell, /Simulation Controller ready/);
  assert.match(shell, /Begin the final voyage/);
  assert.match(shell, /const nextMode = freshCanonicalOpening \|\| reviewChapterScreen \? null : confirmedReviewMode \?\? detectMode/);
  assert.match(shell, /actorAppearsPresent/);
  assert.match(shell, /actorHasDeparted/);
  assert.doesNotMatch(shell, /object\.initialLocation === "LOCAL-GLOBALS" && !object\.id\.endsWith/);
  assert.match(shell, /mapRoutePreview/);
  assert.match(shell, /RockvilNavigator/);
  assert.match(shell, /Perelman’s brief/);
  assert.match(shell, /FIELD_RECORDING_RULES/);
  for (const tableIndex of [0, 2, 4, 6, 10, 12]) assert.match(shell, new RegExp(`tableIndex: ${tableIndex}`));
  assert.match(shell, /const TRANSIT_ASSIGNMENT_INDEX = 4/);
  assert.match(shell, /recorded\.splice\(TRANSIT_ASSIGNMENT_INDEX, 0, transitRecorded\)/);
  assert.match(shell, /FIELD_RECORDING_RULES\.map\(\(\{ pattern \}\) => pattern\.test\(passages\)\)/);
  assert.match(shell, /return \[\.\.\.recorded, cinemaRecorded, homeRecorded\]/);
  assert.match(shell, /WARNING: Deactivating record feature/);
  assert.match(shell, /\\\(recording\\\)/);
  assert.match(shell, /uiText\(locale, "mapRecordingBrief"\)/);
  assert.match(shell, /const travelOptions = useMemo/);
  assert.match(shell, /routeNext: Boolean/);
  assert.match(shell, /route-thread/);
  assert.match(shell, /compact-map-button/);
  assert.match(shell, /navigationText\("clearRoute"\)/);
  assert.match(shell, /uiText\(locale, "checklistEstimate"\)/);
  assert.match(shell, /uiText\(locale, recording \? "recordingCompleteHint" : "recordingStartHint"\)/);
  assert.match(shell, /interactionLevel === "actions" && initialFieldworkActive/);
  assert.match(shell, /role="dialog" aria-modal="true" aria-labelledby="fieldwork-title"/);
  assert.match(shell, /navigator\.share/);
  assert.match(shell, /https:\/\/mind-forever-voyaging\.netlify\.app\//);
  assert.match(shell, /uiText\(locale, "shareEdition"\)/);
  assert.match(shell, /resetWrapperForStory[\s\S]*setCommand\(""\)[\s\S]*setAliasNotice\(null\)[\s\S]*setMapDestinationId\(null\)/);
  assert.match(shell, /uiText\(locale, "simulationBeginObservations"\)/);
  assert.match(shell, /Perelman’s brief · nine requested observations/);
  assert.match(shell, /\["wait for 28 minutes", "wait"\]/);
  assert.match(shell, /uiText\(locale, "securityDecoderInstructions"\)/);
  assert.match(shell, /Fast-forward console/);
  assert.match(shell, /canonicalIframeRef/);
  assert.match(shell, /qaIframeRef/);
  assert.doesNotMatch(shell, /You are PRISM, the world’s first sentient computer/);
  assert.match(shell, /uiText\(locale, "introContentNote"\)/);
  assert.match(shell, /aria-live="polite"/);
});

test("ships the physical package materials beside the story", async () => {
  await Promise.all([
    access(new URL("../app/icon.svg", import.meta.url)),
    access(new URL("../public/package/rockvil-map-back.jpg", import.meta.url)),
    access(new URL("../public/package/security-decoder.jpg", import.meta.url)),
    access(new URL("../public/package/amfv-manual.pdf", import.meta.url)),
  ]);
  const [tools, localization] = await Promise.all([
    readFile(new URL("../app/StoryTools.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/localization.ts", import.meta.url), "utf8"),
  ]);
  assert.match(localization, /Original 1985 promotional street map/);
  assert.match(tools, /ROCKVIL_LANDMARKS/);
  assert.match(tools, /map-hotspots/);
  assert.match(localization, /Dakota Online/);
  assert.match(tools, /HVAC Controller/);
  assert.match(tools, /traffic computer, set/);
  assert.match(tools, /\$\{noun\}, hello/);
  assert.match(tools, /hasFlag\(object, "READBIT"\)/);
  assert.match(tools, /canonicalActions/);
  assert.match(tools, /object\.initialLocation === "LOCAL-GLOBALS" && \["enter", "leave"\]\.includes\(definition\.action\.id\)/);
  assert.match(tools, /refusalOnlyVerbs/);
  assert.match(tools, /RockvilNavigator/);
  assert.match(tools, /navigationUiText\(packageMapLanguage\(landmark\), "fieldworkSuffix"\)/);
  assert.match(localization, /fieldworkSuffix: ", fieldwork destination"/);
  assert.equal(packageInteractiveLocale("ja", true), "en");
  assert.equal(packageInteractiveLocale("ja", false), "ja");
  assert.match(tools, /className="map-hotspots" lang=\{interactiveLocale\} aria-label="Rockvil landmarks"/);
  assert.match(tools, /<span lang=\{interactiveLocale\}>Choose a destination/);
  assert.match(tools, /className="map-route-card" lang=\{interactiveLocale\}/);
  assert.doesNotMatch(tools, /article\|book\|directory/);
  assert.match(tools, /!hasFlag\(object, "TRYTAKEBIT"\)/);
  assert.doesNotMatch(tools, /hasFlag\(object, "CONTBIT"\).*Open/);
});

test("localizes only presentation while preserving raw English mechanics", async () => {
  const [shell, localization, bridge, story] = await Promise.all([
    readFile(new URL("../app/PrismEdition.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/localization.ts", import.meta.url), "utf8"),
    readFile(new URL("../public/player-bridge.js", import.meta.url), "utf8"),
    readFile(new URL("../public/amfv-r79-s851122.z4", import.meta.url)),
  ]);
  assert.match(shell, /progressFromTranscript\(freshCanonicalOpening \? EMPTY_DISCOVERY : previous, nextTranscript\)/);
  assert.match(shell, /projectPresentationHistory\(presentationState\.history, locale, (?:[^)]+)\)/);
  assert.match(shell, /reconcilePresentationHistory\(previousPresentation\.history, nextPresentation/);
  assert.match(shell, /event\.data\.type === "command"[\s\S]*?\^restore\$[\s\S]*?setPresentationState\(\{ history: \[\], recovering: true\b/i);
  assert.match(shell, /const ready = event\.data\.acceptsInput === true/);
  assert.match(shell, /if \(!qaEnabled && ready\)/);
  assert.match(shell, /createPortal\(/);
  assert.match(shell, /mode: localizedMode \? "localized" : "canonical"/);
  assert.match(shell, /aria-hidden=\{qaEnabled\}/);
  assert.match(bridge, /#windowport \.BufferWindowInner/);
  assert.match(bridge, /inner\?\.setAttribute\("aria-hidden", "true"\)/);
  assert.match(bridge, /inner\?\.setAttribute\("inert", ""\)/);
  assert.match(bridge, /localized-host-ready/);
  assert.match(bridge, /canonicalScrollState\.followsTail/);
  assert.match(bridge, /canonicalScrollState\.scrollTop/);
  assert.match(bridge, /localizedHost\.parentElement !== buffer/);
  assert.match(bridge, /localizedInner !== inner/);
  assert.match(bridge, /localizedInner = inner \|\| undefined/);
  assert.match(bridge, /new MutationObserver\(\(\) => \{[\s\S]*ensureLocalizedHost\(\);[\s\S]*announceUpdate\(\)/);
  assert.match(bridge, /dataset\.amfvPresentationMode = "localized"/);
  assert.match(shell, /command: normalized/);
  assert.match(localization, /if \(locale === "en"\) return rawEnglish/);
  assert.equal(createHash("sha256").update(story).digest("hex"), "14e2fd1872c9487e2ca51a7975590358f5ca42a4b439abc39c60b6653511216d");
});

test("localizes the core wrapper UI catalog in both directions", () => {
  assert.equal(uiText("en", "readingSettings"), "Reading and play settings");
  assert.equal(uiText("ja", "readingSettings"), "読書とプレイの設定");
  assert.equal(uiText("en", "share"), "Share");
  assert.equal(uiText("ja", "share"), "共有");
  assert.equal(uiText("en", "issueCommand"), "Issue a command");
  assert.equal(uiText("ja", "issueCommand"), "コマンドを入力");
  assert.equal(uiText("ja", "commandHistoryHelp"), "↑ で以前のコマンドを呼び出せます。");
  assert.equal(uiText("ja", "linkCopied"), "リンクをコピーしました");
  assert.equal(localizeOutletLabel("ja", "PEOF", "Dr. Perelman's Office"), "ペレルマン博士のオフィス");
  assert.equal(localizeOutletLabel("en", "PEOF", "Dr. Perelman's Office"), "Dr. Perelman's Office");
});

test("localizes the approved initial Simulation controls and estimated brief", () => {
  assert.equal(uiText("ja", "simulationAvailable"), "Simulation Mode が利用できます");
  assert.equal(uiText("ja", "securityCodeDecoder"), "セキュリティコード・デコーダー");
  assert.equal(uiText("ja", "stopRecording"), "録画停止");
  assert.equal(uiText("ja", "checklistEstimate"), "体験中は RECORD を有効にしてください。チェックは Release 79 と同じ反応を手がかりにする補助的な推定です。");
  assert.equal(simulationAssignment("ja", 3), "新聞を読むこと");
  assert.equal(simulationAssignment("en", 8), "Visit your home or living quarters");
  assert.equal(recordedProgress("ja", 2), "9件中2件を録画");
  assert.equal(recordedProgress("en", 2, true), "2/9 recorded");
  assert.equal(plotAssignmentLabel("ja", "新聞を読むこと"), "新聞を読むことへの経路を表示");
});

test("limits the Simulation UI packet to the first 2041 entry and preserves English subtrees", async () => {
  const shell = await readFile(new URL("../app/PrismEdition.tsx", import.meta.url), "utf8");
  assert.match(shell, /type InitialSimulationState = "unknown" \| "eligible" \| "active" \| "complete"/);
  assert.match(shell, /initialSimulationRef\.current = "eligible"/);
  assert.match(shell, /priorCanonicalMode === "Simulation Mode" && nextMode !== "Simulation Mode"/);
  assert.match(shell, /const initial2041Presentation = mode === "Simulation Mode" && initialFieldworkActive && displayYear === 2041 && initialSimulationState === "active"/);
  assert.doesNotMatch(shell, /simulationEntryCount/);
  assert.match(shell, /const initialInvitationPresentation = !discovery\.simulationEntered && !discovery\.partTwo/);
  assert.match(shell, /mode === "Simulation Mode" && initial2041Presentation \? \[\[uiText\(locale, "simulationLook"\)/);
  assert.match(shell, /<RockvilNavigator[\s\S]{0,1000}lang=\{navigationLocale\}/);
  assert.match(shell, /className="decoder-seal" lang="en"/);
  assert.match(shell, /localizeSimulationPlace\(navigationLocale, name, initial2041Presentation\)/);
  assert.match(shell, /navigationPlace\(name\) !== name \? navigationLocale : "en"/);
  assert.match(shell, /const currentNavigationLanguage = !currentRoomName \|\| currentNavigationPlace !== currentRoomName \? navigationLocale : "en"/);
  assert.match(shell, /<span lang=\{currentNavigationLanguage\}>\{currentNavigationPlace\}<\/span>/);
});

test("localizes the approved opening and Communications companion copy", () => {
  assert.equal(uiText("ja", "carrierLocked"), "信号を捕捉");
  assert.equal(uiText("ja", "readerCompanion"), "読者ガイド");
  assert.equal(uiText("ja", "communicationsGuideCopy"), "アウトレットを選ぶと、その場所の映像と音声に接続します。DISPLAY OUTLETS で現在の一覧を再表示します。");
  assert.equal(uiText("ja", "criticalContextCopy"), "この作品は、記憶、証拠、政治的な約束、そしてインタラクティブな表現が、単に物語を伝えるだけでなく、私たちに何を感じさせうるかを探究しています。");
  assert.equal(uiText("en", "criticalContextCopy"), "The work explores memory, evidence, political promises, and what interactivity can make us feel rather than merely tell us.");
});

test("contains the complete approved identity rail and general shell copy packet", () => {
  const approved = {
    storyContext: ["Story context", "作品情報"],
    openTitleInformation: ["Open title and edition information", "作品名と版の情報を開く"],
    editionSubtitle: ["INTERACTIVE NOVEL · RELEASE 79", "インタラクティブ小説 · Release 79"],
    communicationChannel: ["COMMUNICATION CHANNEL", "通信チャンネル"],
    prismOnlineCaption: ["PRISM / ONLINE", "PRISM / オンライン"],
    carrier: ["Carrier", "搬送波"], receiving: ["Receiving", "受信中"],
    designation: ["Designation", "識別名"],
    communicationsActive: ["Communications active", "通信機能稼働中"],
    cognitiveSystemOnline: ["Cognitive system online", "認知システム稼働中"],
    currentMode: ["Current mode", "現在のモード"],
    communications: ["Communications", "通信"],
    releaseSerial: ["RELEASE 79 · SERIAL 851122", "RELEASE 79 · SERIAL 851122"],
    aboutRelease: ["About this release", "この版について"],
    skipInteractionControls: ["Skip to interaction controls", "ストーリー操作へスキップ"],
    interactiveStory: ["Interactive story", "インタラクティブな物語"],
    prismOnline: ["PRISM online", "PRISM オンライン"],
    projectDate2031: ["Project date · 2031", "計画年 · 2031"],
    initializing: ["INITIALIZING", "初期化中"], keyRequested: ["KEY REQUESTED", "キー入力待機中"],
    awaitingInput: ["AWAITING INPUT", "入力待機中"], processing: ["PROCESSING", "処理中"],
    canonicalStoryTitle: ["A Mind Forever Voyaging — canonical Release 79 story", "A Mind Forever Voyaging — オリジナル版 Release 79"],
    currentGamePrompt: ["Current game prompt", "現在のゲームプロンプト"],
    answerQuestion: ["Answer the question", "質問に答える"], answer: ["Answer", "回答"],
    yes: ["Yes", "はい"], no: ["No", "いいえ"],
    openLibrary: ["Open library", "ライブラリを開く"],
    inspectInterfaces: ["Inspect interfaces", "インターフェースを確認"],
  };
  for (const [key, [english, japanese]] of Object.entries(approved)) {
    assert.equal(uiText("en", key), english, `${key} English`);
    assert.equal(uiText("ja", key), japanese, `${key} Japanese`);
  }
});

test("keeps accessible Japanese names and excluded later-mode English in their own language boundaries", async () => {
  const shell = await readFile(new URL("../app/PrismEdition.tsx", import.meta.url), "utf8");
  assert.match(shell, /className="system-state" lang=\{locale\} aria-label=\{uiText/);
  assert.match(shell, /<span>\{systemActivity\}<\/span>/);
  assert.match(shell, /className="companion-panel" lang=\{locale\} aria-label=\{uiText\(locale, "readerCompanion"\)\}/);
  for (const className of ["library-section", "systems-section", "evidence-section", "debug-section"]) {
    assert.match(shell, new RegExp(`className="companion-section ${className}" lang="en"`));
  }
  assert.match(shell, /className="debug-entry" lang="en"/);
  assert.match(shell, /className="mode-subreadout" lang=\{guide\.localized \? locale : "en"\}/);
  assert.match(shell, /openingOrCommunications\s*\?\s*\(\s*<span lang=\{locale\}>[\s\S]*?<\/span>\s*\)\s*:\s*\(\s*<span lang="en">\s*\{mode\}/);
  assert.equal(companionHeaderLanguage("ja", "Communications Mode", "signal"), "ja");
  assert.equal(companionHeaderLanguage("ja", "Communications Mode", "comparative"), "en");
  assert.equal(companionHeaderLanguage("ja", "Communications Mode", "comparative", true), "ja");
  assert.equal(companionHeaderLanguage("ja", "Communications Mode", "witness"), "en");
  assert.equal(companionHeaderLanguage("ja", "Communications Mode", "lockdown"), "en");
  assert.equal(companionHeaderLanguage("ja", "Communications Mode", "epilogue"), "en");
  assert.equal(companionHeaderLanguage("ja", "Simulation Mode", "field"), "en");
  assert.equal(companionHeaderLanguage("ja", "Simulation Mode", "field", true), "ja");
  assert.equal(localizeSimulationPlace("ja", "Elm & Park"), "エルム通りとパーク通り");
  assert.equal(localizeSimulationPlace("ja", "Courthouse"), "裁判所");
  assert.equal(localizeSimulationPlace("ja", "Kennedy Park"), "ケネディ公園");
  assert.equal(localizeSimulationPlace("ja", "Main & Kennedy"), "メイン通りとケネディ通り");
  assert.equal(localizeSimulationPlace("ja", "Centre & Kennedy"), "センター通りとケネディ通り");
  assert.equal(localizeSimulationPlace("ja", "Bodanski Square"), "ボダンスキー広場");
  assert.equal(localizeSimulationPlace("ja", "Unobserved Room"), "Unobserved Room");
  assert.equal(localizeSimulationPlace("en", "Courthouse"), "Courthouse");
  assert.equal(localizeSimulationMapLabel("ja", "north-central", "North Central Station"), "ノース・セントラル駅");
  assert.equal(localizeSimulationMapLabel("ja", "newspaper", "Newspaper"), "新聞");
  assert.equal(localizeSimulationMapLabel("ja", "infotech", "InfoTech Building"), "インフォテック・ビル");
  assert.equal(localizeSimulationMapLabel("ja", "unknown", "Unobserved Landmark"), "Unobserved Landmark");
  assert.equal(localizeSimulationMapLabel("en", "newspaper", "Newspaper"), "Newspaper");
});

test("localizes the complete introduction catalog and preserves its English copy", () => {
  const expected = {
    introKicker: ["THE COMPLETE 1985 INTERACTIVE NOVEL · RELEASE 79", "完全収録・1985年のインタラクティブ小説 · Release 79"],
    introLede: ["Read closely. Wander. Talk to people. Notice the ordinary things.", "よく読み、歩き回り、人と話し、ありふれたものに目を留めてください。"],
    introRead: ["Read", "読む"],
    introReadDescription: ["Names and small details matter.", "名前や細かな点も重要です。"],
    introExplore: ["Explore", "探索する"],
    introExploreDescription: ["People, places, and objects are interactive.", "人、場所、物と関わることができます。"],
    introRemember: ["Remember", "覚えておく"],
    introRememberDescription: ["Keep what you think matters.", "大切だと思うことを覚えておいてください。"],
    introPlayStyle: ["How would you like to play?", "どのようにプレイしますか？"],
    introClassicDescription: ["The original command line.", "原作どおりのコマンド入力です。"],
    introGuidedDescription: ["Clickable navigation and editable hints.", "クリック可能な移動操作と、編集できるヒントを表示します。"],
    introActionMenusDescription: ["Direct actions for useful scene details.", "場面内の有用な対象に直接アクションできます。"],
    introBegin: ["Begin", "始める"],
    introReturn: ["Return to story", "物語に戻る"],
    introOpenPackage: ["Open the original package", "オリジナル版の付属資料を開く"],
    introContentNote: ["Historical content note", "歴史的内容に関する注意"],
    introContentWarning: ["The unaltered 1985 text includes depictions and language involving authoritarianism, poverty, racism, religious extremism, suicide, and violence.", "改変していない1985年の本文には、権威主義、貧困、人種差別、宗教的過激主義、自殺、暴力に関する描写と言葉が含まれます。"],
    introCredits: ["Written by Steve Meretzky · Original release by Infocom · Interpreter by Parchment", "著：Steve Meretzky · オリジナル版：Infocom · インタープリター：Parchment"],
  };

  for (const [key, [english, japanese]] of Object.entries(expected)) {
    assert.equal(uiText("en", key), english);
    assert.equal(uiText("ja", key), japanese);
  }
  assert.equal(uiText("en", "shareEdition"), "Share this edition");
  assert.equal(uiText("ja", "shareEdition"), "このエディションを共有");
});

test("localizes only the approved PEOF SceneActions display copy", () => {
  assert.equal(sceneActionsLocale("ja", "OFFICE"), "ja");
  assert.equal(sceneActionsLocale("en", "OFFICE"), "en");
  assert.equal(sceneActionsLocale("ja", "KENNEDY-PARK"), "en");
  assert.equal(sceneActionsLocale("ja", null), "en");

  const shellCopy = {
    guidedLandmark: ["Words mentioned here", "この場面で言及された語"],
    guidedHeading: ["Worth trying", "試してみる"],
    guidedInstruction: ["Choose one to draft a command", "選ぶとコマンドを下書きします"],
    actionsLandmark: ["Actions for things mentioned here", "この場面で言及された対象へのアクション"],
    actionsHeading: ["In this scene", "この場面で"],
    actionsInstruction: ["Actions written into the original story", "原作に用意されたアクション"],
  };
  for (const [key, [english, japanese]] of Object.entries(shellCopy)) {
    assert.equal(sceneActionUiText("en", key), english);
    assert.equal(sceneActionUiText("ja", key), japanese);
  }

  for (const [id, english, japanese] of [
    ["PERELMAN", "Dr. Perelman", "ペレルマン博士"],
    ["DESK", "desk", "机"],
    ["DECODER", "decoder", "デコーダー"],
    ["MAP", "map", "地図"],
    ["PEN", "pen", "ペン"],
    ["MAGAZINE-ARTICLE", "magazine article", "雑誌記事"],
  ]) {
    assert.equal(localizeSceneObjectName("en", "OFFICE", id, english), english);
    assert.equal(localizeSceneObjectName("ja", "OFFICE", id, english), japanese);
  }
  assert.equal(localizeSceneObjectName("ja", "OFFICE", "LATER-OBJECT", "later object"), "later object");
  assert.equal(localizeSceneObjectName("ja", "LATER-ROOM", "MAP", "map"), "map");

  for (const [objectId, actionId, english, japanese] of [
    ["PERELMAN", "talk", "Talk", "話す"],
    ["PERELMAN", "examine", "Examine", "調べる"],
    ["DESK", "look-inside", "Look inside", "中をのぞく"],
    ["DECODER", "read", "Read", "読む"],
  ]) {
    assert.equal(localizeSceneActionLabel("en", "OFFICE", objectId, actionId, english), english);
    assert.equal(localizeSceneActionLabel("ja", "OFFICE", objectId, actionId, english), japanese);
  }
  assert.equal(localizeSceneActionLabel("ja", "OFFICE", "LATER-OBJECT", "read", "Read"), "Read");
  assert.equal(localizeSceneActionLabel("ja", "LATER-ROOM", "MAP", "read", "Read"), "Read");
});

test("limits newspaper SceneActions to the approved initial route and object/action pairs", () => {
  assert.equal(sceneActionsLocale("ja", "BODANSKI-SQUARE", true), "ja");
  assert.equal(sceneActionsLocale("ja", "BODANSKI-SQUARE", false), "en");
  assert.equal(sceneActionsLocale("ja", "UNOBSERVED-ROOM", true), "en");
  assert.equal(localizeSceneObjectName("ja", "BODANSKI-SQUARE", "NEWSPAPER", "newspaper"), "新聞");
  assert.equal(localizeSceneObjectName("ja", "BODANSKI-SQUARE", "NEWSPAPER-DISPENSER", "newspaper dispenser"), "新聞販売機");
  assert.equal(localizeSceneActionLabel("ja", "BODANSKI-SQUARE", "NEWSPAPER", "buy", "Buy"), "買う");
  assert.equal(localizeSceneActionLabel("ja", "BODANSKI-SQUARE", "NEWSPAPER", "read", "Read"), "読む");
  assert.equal(localizeSceneActionLabel("ja", "BODANSKI-SQUARE", "NEWSPAPER-DISPENSER", "examine", "Examine"), "Examine");
  assert.equal(localizeSceneActionLabel("ja", "BODANSKI-SQUARE", "UNKNOWN", "read", "Read"), "Read");
  assert.equal(localizeSceneObjectName("ja", "DRUG-STORE", "NEWSPAPER", "newspaper"), "newspaper");
  assert.equal(localizeSceneObjectName("en", "BODANSKI-SQUARE", "NEWSPAPER", "newspaper"), "newspaper");
});

test("keeps both later-scene SceneActions shells and language boundaries in English", async () => {
  const tools = await readFile(new URL("../app/StoryTools.tsx", import.meta.url), "utf8");
  assert.match(tools, /const displayLocale = sceneActionsLocale\(locale, roomId, initial2041\)/);
  assert.match(tools, /scene-actions scene-words" lang=\{displayLocale\} aria-label=\{sceneActionUiText\(displayLocale, "guidedLandmark"\)\}/);
  assert.match(tools, /className="scene-actions" lang=\{displayLocale\} aria-label=\{sceneActionUiText\(displayLocale, "actionsLandmark"\)\}/);
});

test("localizes the real opening whitespace and falls back deterministically", () => {
  const raw = [
    "                      \"Tomorrow never yet",
    "                       On any human being rose or set.\"",
    "                                       -- William Marsden",
    "[Hit any key to continue.]",
    "This line is deliberately untranslated.",
  ].join("\r\n");
  const japanese = localizeStoryTranscript(raw, "ja");

  assert.match(japanese, /「明日という日はまだ、\nいかなる人間の上にも昇らず、沈みもしなかった。」/);
  assert.doesNotMatch(japanese, /Tomorrow never yet|On any human being rose or set/);
  assert.match(japanese, /This line is deliberately untranslated\./);
  assert.equal(localizeStoryTranscript(raw, "en"), raw);
});

test("builds the opening presentation from Parchment BufferLine bridge data", async () => {
  const [fixtureHtml, fixturePayload, bridgeHelper, shell] = await Promise.all([
    readFile(new URL("./fixtures/parchment-opening.html", import.meta.url), "utf8"),
    readFile(new URL("./fixtures/parchment-opening-payload.json", import.meta.url), "utf8").then(JSON.parse),
    readFile(new URL("../public/player-bridge.js", import.meta.url), "utf8"),
    readFile(new URL("../app/PrismEdition.tsx", import.meta.url), "utf8"),
  ]);

  assert.equal((fixtureHtml.match(/class="BufferLine(?:\s|")/g) || []).length, fixturePayload.presentation.lines.length);
  const classList = (classes) => ({
    contains: (value) => classes.includes(value),
    [Symbol.iterator]: function* () { yield* classes; },
  });
  const lines = fixturePayload.presentation.lines.map((line) => {
    const node = { innerText: line.text, textContent: line.text, classList: classList(line.classes), children: [] };
    node.children = line.runs.map((run) => ({
      innerText: run.text,
      textContent: run.text,
      classList: classList(run.classes),
      tagName: run.tag.toUpperCase(),
      disabled: false,
      maxLength: run.tag === "textarea" ? 1 : -1,
      closest: (selector) => selector === ".BufferLine" ? node : null,
    }));
    return node;
  });
  const input = lines.at(-1).children.at(-1);
  const fixtureDocument = { querySelectorAll: (selector) => selector === "#windowport .BufferLine" ? lines : [input] };
  const context = vm.createContext({});
  vm.runInContext(bridgeHelper, context);
  const extracted = context.AMFVPresentationBridge.extract(fixtureDocument, () => ({
    display: "block", visibility: "visible", textAlign: "start", marginLeft: "0px", paddingLeft: "0px", whiteSpace: "pre-wrap",
  }));
  const expectedV3 = structuredClone(fixturePayload.presentation);
  expectedV3.version = 3;
  expectedV3.lines.forEach((line, index) => { line.id = `line-${index + 1}`; });
  assert.deepEqual(JSON.parse(JSON.stringify(extracted)), expectedV3);

  const blocks = openingPresentation(fixturePayload.presentation, "ja");
  assert.deepEqual(blocks?.map((block) => block.kind), ["heading", "spacer", "quote", "spacer", "prompt"]);
  assert.equal(blocks?.[0].text, "* PART I *");
  assert.match(blocks?.[2].text || "", /明日という日はまだ/);
  assert.equal(blocks?.[2].attribution, "-- William Marsden");
  assert.match(blocks?.[4].text || "", /いずれかのキーを押して/);

  assert.match(shell, /projectPresentationHistory\(presentationState\.history, locale, (?:[^)]+)\)/);
  assert.match(shell, /className="story-presentation-heading"/);
  assert.match(shell, /className="story-presentation-quote"/);
  assert.match(shell, /className="story-presentation-prompt"/);
  assert.doesNotMatch(shell, /className="localized-story"|<pre ref=\{localizedStoryRef\}/);
});

test("reconciles locale-neutral presentation history without duplicating observations", async () => {
  const opening = JSON.parse(await readFile(new URL("./fixtures/parchment-opening-payload.json", import.meta.url), "utf8")).presentation;
  const initial = JSON.parse(await readFile(new URL("./fixtures/parchment-initial-line-runtime-observed.json", import.meta.url), "utf8")).presentation;
  const look = JSON.parse(await readFile(new URL("./fixtures/parchment-look-runtime-observed.json", import.meta.url), "utf8")).presentation;
  opening.version = initial.version = look.version = 3;
  opening.lines.forEach((line, index) => { line.id = `opening-${index}`; });
  initial.lines.forEach((line, index) => { line.id = `initial-${index}`; });
  look.lines.forEach((line, index) => { line.id = `look-one-${index}`; });

  const reconcile = (history, observation) => reconcilePresentationHistory(history, observation).history;
  let history = reconcile([], opening);
  history = reconcile(history, opening);
  history = reconcile(history, initial);
  history = reconcile(history, look);
  assert.equal(history.length, 3);

  const truncatedOpening = structuredClone(opening);
  truncatedOpening.lines.splice(0, 2);
  truncatedOpening.terminalLine -= 2;
  truncatedOpening.activeInput.line -= 2;
  truncatedOpening.lines.at(-1).id = opening.lines.at(-1).id;
  let enriched = reconcile([], truncatedOpening);
  enriched = reconcile(enriched, opening);
  assert.equal(enriched.length, 1);
  assert.match(enriched[0].presentation.lines[0].text, /PART I/);
  enriched = reconcile(enriched, truncatedOpening);
  assert.equal(enriched.length, 1);
  assert.match(enriched[0].presentation.lines[0].text, /PART I/);

  const repeatedLook = structuredClone(look);
  repeatedLook.lines.forEach((line, index) => { line.id = `look-two-${index}`; });
  history = reconcile(history, repeatedLook);
  assert.equal(history.length, 4, "distinct identical LOOK turns are retained");

  const inventory = structuredClone(look);
  inventory.lines.forEach((line, index) => { line.id = `inventory-${index}`; });
  const commandLine = inventory.lines.find((line) => /^>LOOK/i.test(line.text));
  commandLine.text = commandLine.text.replace(/LOOK/i, "INVENTORY");
  commandLine.runs.at(-1).text = "INVENTORY";
  const commandIndex = inventory.lines.indexOf(commandLine);
  inventory.lines.splice(commandIndex + 1, 0, {
    ...inventory.lines[commandIndex + 1], id: "inventory-response",
    text: "You have no appendages, remember?", runs: [],
  });
  inventory.terminalLine += 1;
  inventory.activeInput.line += 1;
  history = reconcile(history, inventory);

  const japanese = projectPresentationHistory(history, "ja");
  const english = projectPresentationHistory(history, "en");
  const japaneseAgain = projectPresentationHistory(history, "ja");
  assert.deepEqual(japaneseAgain, japanese);
  assert.ok(japanese.flatMap((entry) => entry.blocks).some((block) => /通信モード/.test(block.text)));
  assert.match(japanese.at(-1).blocks.map((block) => block.text).join("\n"), /INVENTORY[\s\S]*手足はないことを忘れたのか/);
  assert.deepEqual(observedStoryLeafTranslation("You have no appendages, remember?", "ja"), {
    contentId: "part1.communications.inventory-empty", text: "手足はないことを忘れたのか？",
  });
  assert.equal(observedStoryLeafTranslation("You have no appendages, remember?", "en"), undefined);
  assert.equal(observedOrdinaryTurnPresentation(inventory, "en"), null);
  assert.deepEqual(observedOrdinaryTurnPresentation(inventory, "ja")?.slice(0, 2).map((block) => block.kind), ["command", "prose"]);
  assert.equal(observedOrdinaryTurnPresentation(inventory, "ja")?.[1].sourceLines[0], commandIndex + 1);
  assert.ok(english.every((entry) => entry.blocks.every((block) => !block.text.includes("通信モードに入りました"))));

  const reset = reconcilePresentationHistory(history, { ...opening, lines: opening.lines.map((line) => ({ ...line, id: `${line.id}-restart` })) }, { openingRestart: true }).history;
  assert.equal(reset.length, 1, "a pristine opening starts a fresh presentation timeline");
});

test("projects the runtime-observed PEOF inspection packet with command-qualified leaves", async () => {
  const fixture = JSON.parse(await readFile(new URL("./fixtures/parchment-peof-inspection-runtime-observed.json", import.meta.url), "utf8"));
  assert.match(fixture.provenance, /Runtime-observed with Playwright/);
  assert.match(fixture.provenance, /canonical Release 79/);

  const expectedResponses = new Map([
    ["LOOK", ["ペレルマン博士のオフィス", "ここは、あなたの創造者であるエイブラハム・ペレルマン博士のオフィスだ。室内は物であふれ、散らかっている。ぎっしり詰まった本棚が部屋を囲んでいる。ペレルマンの机の上には、デコーダー、街の地図、ボールペン、雑誌記事のプリントアウトなど、さまざまな品が置かれている。", "ペレルマン博士は机に向かい、仕事をしている。"]],
    ["EXAMINE DESK", ["ペレルマンの机の上には、デコーダー、街の地図、ボールペン、雑誌記事のプリントアウトなど、さまざまな品が置かれている。"]],
    ["EXAMINE DR PERELMAN", ["ペレルマンは50代後半の年配の男性で、白い山羊ひげをたくわえている。"]],
    ["EXAMINE DECODER", ["［これは、あなたの『A Mind Forever Voyaging』パッケージに入っているデコーダーです。］"]],
    ["EXAMINE MAP", ["［これは、あなたの『A Mind Forever Voyaging』パッケージに入っている地図です。］"]],
    ["EXAMINE PEN", ["［これは、あなたの『A Mind Forever Voyaging』パッケージに入っているペンです。］"]],
    ["EXAMINE MAGAZINE ARTICLE", ["［これは、あなたの『A Mind Forever Voyaging』パッケージに入っている雑誌記事です。］"]],
  ]);

  assert.deepEqual(fixture.observations.map(({ command }) => command), [...expectedResponses.keys()]);
  for (const observation of fixture.observations) {
    assert.equal(observation.presentation.version, 3);
    assert.equal(observation.presentation.terminalLine, observation.presentation.lines.length - 1);
    assert.equal(observation.presentation.activeInput.line, observation.presentation.terminalLine);
    assert.equal(observation.presentation.lines[0].text, `>${observation.command}`);
    assert.equal(observation.presentation.lines.at(-1).text, ">");
    assert.deepEqual(observation.status, {
      mode: "Communications Mode",
      time: observation.status.time,
      location: "Dr. Perelman's Office",
      date: "3/16/2031",
    });

    const blocks = observedOrdinaryTurnPresentation(observation.presentation, "ja");
    assert.ok(blocks, `${observation.command} is representable by the ordinary-turn projector`);
    assert.equal(blocks[0].kind, "command");
    assert.equal(blocks[0].canonicalText, observation.command);
    assert.equal(blocks[0].text, observation.command);
    assert.deepEqual(
      blocks.filter(({ kind }) => kind === "title" || kind === "prose").map(({ text }) => text),
      expectedResponses.get(observation.command),
    );
    assert.equal(blocks.at(-1).kind, "spacer");
    assert.equal(observedOrdinaryTurnPresentation(observation.presentation, "en"), null);

    const canonicalLeaf = observation.presentation.lines[1].text;
    assert.ok(observedStoryLeafTranslation(canonicalLeaf, "ja", observation.command));
    assert.equal(observedStoryLeafTranslation(canonicalLeaf, "ja", "SCORE"), undefined);
  }

  assert.equal(observedStoryLeafTranslation("An unobserved office detail.", "ja", "LOOK"), undefined);
});

test("retains the first Simulation Mode brief, dynamic challenge, and recording boundaries", async () => {
  const fixture = JSON.parse(await readFile(new URL("./fixtures/parchment-first-simulation-runtime-observed.json", import.meta.url), "utf8"));
  assert.match(fixture.provenance, /Runtime-observed with Playwright in Chromium/);
  assert.match(fixture.provenance, /canonical Release 79/);
  assert.match(fixture.provenance, /canonical English/);
  assert.equal(fixture.sessions.length, 2);

  const assignments = [
    "Eating a meal in a restaurant",
    "Talking to a government official",
    "Visiting a power-generating facility",
    "Reading a newspaper",
    "Riding some form of public transportation",
    "Attending a court in session",
    "Talking to a church official",
    "Going to a movie",
    "Visiting your own home or living quarters",
  ];
  const challenges = [];
  const simulationDates = [];
  const simulationTimes = [];

  for (const session of fixture.sessions) {
    const observations = session.observations;
    assert.deepEqual(observations.map(({ command, role }) => role ?? command), [
      "PEOF", "WAIT", "WAIT", "WAIT", "WAIT", "ENTER SIMULATION MODE", "security-answer", "LOOK", "RECORD", "WAIT", "RECORD OFF",
    ]);
    for (const observation of observations) {
      assert.equal(observation.presentation.version, 3);
      assert.equal(observation.presentation.terminalLine, observation.presentation.lines.length - 1);
      assert.equal(observation.presentation.activeInput.kind, "line");
      assert.equal(observation.presentation.activeInput.line, observation.presentation.terminalLine);
      assert.ok(observation.presentation.lines.every(({ text }) => !/[\u3040-\u30ff\u3400-\u9fff]/u.test(text)), "fixture story output remains canonical English");
    }

    const waits = observations.filter(({ command, role }) => command === "WAIT" && !role);
    assert.equal(waits.length, 5, "four Communications WAITs plus one recorded WAIT are retained");
    assert.match(waits[1].presentation.lines.map(({ text }) => text).join("\n"), /Alyson Price[\s\S]*Good night, Doc/);
    const briefLines = waits[3].presentation.lines.map(({ text }) => text);
    const assignmentStart = briefLines.findIndex((text) => text.trim() === assignments[0]);
    assert.ok(assignmentStart > 0);
    assert.deepEqual(briefLines.slice(assignmentStart, assignmentStart + assignments.length), assignments.map((text) => `   ${text}`));
    assert.deepEqual(
      waits[3].presentation.lines.slice(assignmentStart, assignmentStart + assignments.length).map(({ runs }) => runs),
      assignments.map((text) => [{ text: `   ${text}`, classes: ["Style_normal"], tag: "span" }]),
    );
    assert.match(briefLines[assignmentStart - 1], /list of things to record:$/);
    assert.match(briefLines[assignmentStart + assignments.length], /^By the way, since the Simulation Controller/);
    assert.match(briefLines.join("\n"), /walks to a point beyond your field of vision[\s\S]*walks back into your field of vision/);

    const challenge = observations.find(({ command }) => command === "ENTER SIMULATION MODE");
    assert.deepEqual(challenge.status, { mode: "Simulation Mode", time: "7:35pm", location: "(undefined)", date: "3/16/2031" });
    assert.equal(challenge.presentation.activeInput.line, 1, "security prompt and active input share one line");
    const promptLine = challenge.presentation.lines[1];
    const prompt = promptLine.text.replace(/\s+/g, " ").trim();
    const dynamic = prompt.match(/^Simulation Mode is a Class One Security mode\. For access, enter the Security Code corresponding to: ([A-Z ]+) (\d+) >$/);
    assert.ok(dynamic, "security shell retains a dynamic color and inner number");
    assert.deepEqual(promptLine.runs.at(-1), { text: "", classes: ["Input", "LineInput"], tag: "textarea" });
    challenges.push(`${dynamic[1]} ${dynamic[2]}`);

    const answer = observations.find(({ role }) => role === "security-answer");
    assert.equal(answer.inputOwnership.canonicalNumericInput, answer.command);
    assert.match(answer.presentation.lines.map(({ text }) => text.replace(/\s+/g, " ")).join("\n"), new RegExp(`Security Code corresponding to: ${dynamic[1]} ${dynamic[2]} >${answer.command}[\\s\\S]*This simulation is based 10 years hence\\.[\\s\\S]*Kennedy Park`));
    simulationDates.push(answer.status.date);
    simulationTimes.push(answer.status.time);

    const record = observations.find(({ command }) => command === "RECORD");
    const recordOff = observations.find(({ command }) => command === "RECORD OFF");
    assert.equal(record.status.mode, "Simulation Mode (recording)");
    assert.deepEqual(record.presentation.lines.map(({ text }) => text), [">RECORD", "Record feature activated.", " ", ">"]);
    assert.equal(recordOff.status.mode, "Simulation Mode");
    assert.deepEqual(recordOff.presentation.lines.map(({ text }) => text), [">RECORD OFF", "Record feature deactivated.", " ", ">"]);
    assert.deepEqual(recordOff.presentation.lines.at(-1).runs.map(({ tag, text }) => ({ tag, text })), [
      { tag: "span", text: ">" }, { tag: "textarea", text: "" },
    ]);
  }

  assert.equal(new Set(challenges).size, 2, "fresh sessions observed different security challenges");
  assert.equal(new Set(simulationDates).size, 2, "fresh sessions observed different simulation dates");
  assert.equal(new Set(simulationTimes).size, 2, "fresh sessions observed different simulation times");
});

test("retains the runtime-observed 2041 Courthouse recording round trip", async () => {
  const fixture = JSON.parse(await readFile(new URL("./fixtures/parchment-courthouse-runtime-observed.json", import.meta.url), "utf8"));
  assert.match(fixture.provenance, /Runtime-observed with Playwright in Chromium/);
  assert.match(fixture.provenance, /canonical Release 79/);
  assert.match(fixture.provenance, /canonical English/);
  assert.equal(fixture.sessions.length, 2);
  assert.deepEqual(fixture.path, ["RECORD", "SW", "NW", "LOOK", "SE", "NE", "RECORD OFF"]);

  const elmDescription = "This is the intersection of the north-south Park Street and the east-west Elm Street. A park entrance is on the northeast corner, and large, old-fashioned edifices occupy the other three corners of the intersection. The sidewalks and street are crowded with people.";
  const courthouseDescription = "The courthouse is of the same vintage as the other governmental buildings in the area, dating from around 1990 or so. An exit leads southeast.";
  const courtSession = "The court is in session. A woman is being tried for petty theft.";
  const optionalNoise = "You are startled as a taxi horn blares nearby.";
  const observedNoise = [];

  for (const session of fixture.sessions) {
    assert.deepEqual(session.observations.map(({ command }) => command), fixture.path);
    for (const observation of session.observations) {
      assert.equal(observation.presentation.version, 3);
      assert.equal(observation.presentation.terminalLine, observation.presentation.lines.length - 1);
      assert.deepEqual(observation.presentation.activeInput, {
        kind: "line",
        line: observation.presentation.terminalLine,
        classes: ["Input", "LineInput"],
      });
      assert.deepEqual(observation.presentation.lines.at(-1).runs.map(({ text, tag }) => ({ text, tag })), [
        { text: ">", tag: "span" }, { text: "", tag: "textarea" },
      ]);
      assert.ok(observation.presentation.lines.every(({ text }) => !/[\u3040-\u30ff\u3400-\u9fff]/u.test(text)));
      assert.match(observation.status.date, /^\d{1,2}\/\d{1,2}\/2041$/);
      const fallback = reconcilePresentationHistory([], observation.presentation);
      assert.equal(fallback.representable, true, `${observation.command} has the existing ordinary line-input shape`);
      const blocks = projectPresentationHistory(fallback.history, "ja")[0].blocks;
      if (observation.command === "SW") {
        assert.equal(blocks.find(({ canonicalText }) => canonicalText === "Elm & Park").text, "エルム通りとパーク通り");
        assert.equal(blocks.find(({ canonicalText }) => canonicalText === elmDescription).text, "ここは南北に走るパーク通りと東西に走るエルム通りの交差点だ。北東の角には公園の入口があり、残る三つの角には古風な大建築が建っている。歩道も車道も人で混み合っている。");
        const noise = blocks.find(({ canonicalText }) => canonicalText === optionalNoise);
        if (noise) assert.equal(noise.text, optionalNoise, "optional city noise remains canonical English");
      }
      if (["NW", "LOOK"].includes(observation.command)) {
        assert.equal(blocks.find(({ canonicalText }) => canonicalText === "Courthouse").text, "裁判所");
        assert.equal(blocks.find(({ canonicalText }) => canonicalText === courthouseDescription).text, "この裁判所は周辺のほかの官庁舎と同じ年代の建物で、1990年頃に建てられたものだ。出口は南東へ通じている。");
        assert.equal(blocks.find(({ canonicalText }) => canonicalText === courtSession).text, "法廷は開廷中だ。女性が軽窃盗の罪で裁判にかけられている。");
      }
      if (observation.command === "SE") assert.equal(blocks.find(({ canonicalText }) => canonicalText === "Elm & Park").text, "エルム通りとパーク通り");
      if (observation.command === "NE") assert.equal(blocks.find(({ canonicalText }) => canonicalText === "Kennedy Park").text, "ケネディ公園");
    }

    const byCommand = Object.fromEntries(session.observations.map((observation) => [observation.command, observation]));
    assert.equal(byCommand.RECORD.status.mode, "Simulation Mode (recording)");
    assert.equal(byCommand["RECORD OFF"].status.mode, "Simulation Mode");
    assert.deepEqual(byCommand.SW.presentation.lines.slice(0, 3).map(({ text }) => text), [">SW", "Elm & Park", elmDescription]);
    const swLeaves = byCommand.SW.presentation.lines.map(({ text }) => text);
    if (swLeaves.includes(optionalNoise)) observedNoise.push(optionalNoise);
    assert.ok(swLeaves.every((text) => [">SW", "Elm & Park", elmDescription, " ", ">", optionalNoise].includes(text)));
    for (const command of ["NW", "LOOK"]) {
      assert.deepEqual(byCommand[command].presentation.lines.map(({ text }) => text), [
        `>${command}`, "Courthouse", courthouseDescription, " ", courtSession, " ", ">",
      ]);
      assert.equal(byCommand[command].status.location, "Courthouse");
      assert.equal(byCommand[command].status.mode, "Simulation Mode (recording)");
    }
    assert.deepEqual(byCommand.SE.presentation.lines.map(({ text }) => text), [">SE", "Elm & Park", " ", ">"]);
    assert.deepEqual(byCommand.NE.presentation.lines.map(({ text }) => text), [">NE", "Kennedy Park", " ", ">"]);
    assert.equal(byCommand["RECORD OFF"].status.location, "Kennedy Park");
  }

  assert.deepEqual(observedNoise, [optionalNoise], "optional city noise occurred in only one fresh session");
  assert.notEqual(fixture.sessions[0].observations[0].status.date, fixture.sessions[1].observations[0].status.date);
  assert.notEqual(fixture.sessions[0].observations[0].status.time, fixture.sessions[1].observations[0].status.time);

  const alternateCrowd = structuredClone(fixture.sessions[0].observations.find(({ command }) => command === "SW").presentation);
  alternateCrowd.lines.find(({ text }) => text === elmDescription).text = `${elmDescription.slice(0, elmDescription.indexOf("The sidewalks"))}The street is bustling with lunchtime crowds.`;
  const alternateBlocks = projectPresentationHistory(reconcilePresentationHistory([], alternateCrowd).history, "ja")[0].blocks;
  assert.equal(alternateBlocks.find(({ canonicalText }) => canonicalText === "Elm & Park").text, "エルム通りとパーク通り");
  const alternateDescription = alternateBlocks.find(({ canonicalText }) => canonicalText?.endsWith("lunchtime crowds."));
  assert.equal(alternateDescription.text, alternateDescription.canonicalText, "unapproved random description safely remains canonical English");
});

test("projects approved restaurant leaves with shared role labels and exact fallback", async () => {
  const fixture = JSON.parse(await readFile(new URL("./fixtures/parchment-restaurant-recording-a-observed.json", import.meta.url), "utf8"));
  const places = [
    ["Elm & University", "エルム通りとユニバーシティ大通り"],
    ["Elm Underpass", "エルム通りの高架下"],
    ["Roy's Pagoda", "ロイズ・パゴダ"],
  ];
  for (const [en, ja] of places) {
    assert.equal(localizeSimulationPlace("ja", en), ja);
    assert.equal(localizeSimulationPlace("en", en), en);
  }
  assert.equal(localizeSimulationMapLabel("ja", "meal", "Restaurant"), "レストラン");
  assert.equal(localizeSimulationMapLabel("ja", "unknown", "Restaurant"), "Restaurant");
  assert.equal(localizeSimulationPlace("ja", "University Heights"), "University Heights");
  assert.equal(localizeSceneObjectName("ja", "ROYS-PAGODA", "MEAL", "Meal"), "食事");
  assert.equal(localizeSceneActionLabel("ja", "ROYS-PAGODA", "MEAL", "buy", "Order"), "注文する");
  assert.equal(localizeSceneObjectName("ja", "ELM-UNDERPASS", "RESTAURANT-OBJECT", "restaurant"), "restaurant");
  assert.equal(localizeSceneObjectName("ja", "unknown", "MEAL", "food"), "food");
  const expected = {
    29: ["エルム通りとユニバーシティ大通り", "ユニバーシティ大通りが北西へ枝分かれし、このあたりではエルム通りの北側に広がるキャンパスの中へ、曲がりくねって延びている。通りの南側には高層の集合住宅がある。階段の上端が、地下交通網チューブへの入口の目印になっている。"],
    30: ["エルム通りの高架下", "エルム通りは、前世紀の州間高速道路網の名残である高架道路の下をくぐっている。南側の高速道路の下の空間を中華料理店が占め、ここから北の高架下にはバーがこぢんまりと収まっている。エルム通りは東へ行くとダウンタウンへ、西へ行くと郊外へ続いている。"],
    31: ["ロイズ・パゴダ", "ここは学生で混み合う小さな中華料理店だ。北に出口がある。"],
    33: ["酸辣湯を一杯と、前菜を何品か注文する。料理はすぐに運ばれてくる。湯気が立つほど熱く、香辛料が繊細に利いていて、おいしい。食後には勘定書きが、よくあるフォーチュンクッキーと、ライチの実をのせた皿とともに届く。おみくじには「繁栄は幸福と同じではない。」とある。クレジットカードで支払う。少しして、ウェイターがカードを返し、口座から$30が引き落とされ、新しい残高は$569になったと告げる。"],
    35: ["エルム通りの高架下"],
    36: ["エルム通りとユニバーシティ大通り"],
    37: ["エルム通りとパーク通り"],
    38: ["ケネディ公園"],
  };
  for (const session of fixture.sessions) {
    for (const index of [29, 30, 31, 33, 35, 36, 37, 38]) {
      const turn = session.observations[index];
      const result = observedOrdinaryTurnPresentation(turn.presentation, "ja");
      assert.ok(result);
      assert.deepEqual(result.filter((block) => block.kind !== "command" && block.kind !== "spacer").map((block) => block.text), expected[index]);
      for (const line of turn.presentation.lines.slice(1, -1)) {
        if (!line.text.trim()) continue;
        const leaf = observedStoryLeafTranslation(line.text, "ja", turn.command);
        assert.ok(leaf, `${turn.command}: ${line.text}`);
        assert.ok(result.some((block) => block.text === leaf.text));
      }
    }
    const meal = session.observations[33].presentation.lines[1].text;
    assert.equal(observedStoryLeafTranslation(meal.replace("$569", "$568"), "ja", "BUY MEAL"), undefined);
    assert.equal(observedStoryLeafTranslation(meal, "ja", "EAT MEAL"), undefined);
    assert.equal(observedStoryLeafTranslation("WARNING: Record buffer is now half-full.", "ja", "RECORD"), undefined);
  }
});

test("retains synchronized fresh restaurant attempts after Courthouse and Newspaper", async () => {
  const url = new URL("./fixtures/parchment-restaurant-runtime-observed.json", import.meta.url);
  assert.equal(await access(url).then(() => true, () => false), true, "restaurant runtime evidence must be captured");
  const fixture = JSON.parse(await readFile(url, "utf8"));
  assert.equal(fixture.sessions.length, 3);
  assert.deepEqual(fixture.sessions.map(({ recordingWindow }) => recordingWindow), ["travel", "meal", "meal"]);
  assert.deepEqual(fixture.courthousePath, ["RECORD", "SW", "NW", "LOOK", "SE", "NE", "RECORD OFF"]);
  assert.deepEqual(fixture.newspaperPath, ["INVENTORY", "RECORD", "NE", "N", "NE", "BUY NEWSPAPER", "READ NEWSPAPER", "SW", "S", "SW", "RECORD OFF"]);
  const mealText = 'You order a bowl of Hot and Sour soup and some assorted appetizers. The food arrives promptly, steaming hot, delicately spiced, delicious. Afterward, your check arrives with a typical fortune cookie and a plate of lychee nuts. The fortune reads: "Prosperity does not equal happiness." You pay with your credit card. After a moment, the waiter returns your card, informing you that your account has been debited for $30 and that your new balance is $569.';
  const warning = "WARNING: Record buffer full. Auto-deactivation of record feature.";
  const inactive = "ERROR: Record feature not currently active.";
  const minutes = (time) => {
    const [, hour, minute, period] = time.match(/^(\d+):(\d+)(am|pm)$/);
    return Number(hour) % 12 * 60 + Number(minute) + (period === "pm" ? 720 : 0);
  };
  for (const session of fixture.sessions) {
    assert.ok(!session.harnessFailure, JSON.stringify(session.harnessFailure));
    assert.match(session.startedAt, /^2026-/);
    assert.deepEqual(session.observations.map(({ command }) => command), session.commands);
    const commands = session.commands.join("|");
    assert.ok(commands.includes(fixture.courthousePath.join("|")));
    assert.ok(commands.includes(fixture.newspaperPath.join("|")));
    assert.ok(commands.indexOf("READ NEWSPAPER") < commands.indexOf("BUY MEAL"));
    assert.deepEqual(session.submittedCommands, session.commands.flatMap((command) => command === "ENTER SIMULATION MODE"
      ? [command, session.observations.find(({ role }) => role === "security-answer").inputOwnership.canonicalNumericInput]
      : [command]));
    assert.equal(session.securityPrompt.presentation.activeInput.kind, "line");
    for (const [index, turn] of session.observations.entries()) {
      const p = turn.presentation;
      assert.equal(p.version, 3);
      assert.equal(p.lines[0].id, turn.submittedInputId);
      assert.notEqual(turn.submittedInputId, turn.nextInputId);
      assert.equal(p.lines[p.activeInput.line].id, turn.nextInputId);
      assert.equal(p.activeInput.line, p.terminalLine);
      assert.equal(p.activeInput.kind, "line");
      assert.equal(reconcilePresentationHistory([], p).representable, true, turn.command);
      if (!turn.role) assert.equal(p.lines[0].text.toUpperCase(), `>${turn.command}`);
      if (index > 0) assert.equal(turn.submittedInputId, session.observations[index - 1].nextInputId);
    }
    assert.equal(new Set(session.observations.map(({ nextInputId }) => nextInputId)).size, session.observations.length);
    const restaurant = session.observations.slice(-11);
    assert.deepEqual(restaurant.map(({ command }) => command), fixture.restaurantPaths[session.recordingWindow]);
    const mealIndex = session.commands.indexOf("BUY MEAL");
    const meal = session.observations[mealIndex];
    assert.equal(meal.presentation.lines[1].text, mealText);
    assert.equal(minutes(meal.status.time) - minutes(session.observations[mealIndex - 1].status.time), 22);
    assert.equal(meal.status.mode, "Simulation Mode", "meal response returns after auto-deactivation");
    assert.equal(restaurant.at(-1).status.location, "Kennedy Park");
    assert.equal(restaurant.at(-1).status.mode, "Simulation Mode");
    const failureTurn = restaurant.find(({ presentation }) => presentation.lines.some(({ text }) => text === warning));
    assert.ok(failureTurn, "retain the canonical capacity failure rather than claiming recording success");
    assert.deepEqual(restaurant.find(({ command }) => command === "RECORD OFF").presentation.lines.map(({ text }) => text), [
      ">RECORD OFF", inactive, " ", ">",
    ]);
    const projected = projectPresentationHistory(reconcilePresentationHistory([], meal.presentation).history, "ja")[0].blocks;
    // M3 now translates the approved meal leaf, including in this historical
    // failure. The independent canonical capacity failure must still survive.
    assert.equal(projected[1].text, observedStoryLeafTranslation(mealText, "ja", "BUY MEAL").text);
    assert.equal(projected[1].canonicalText, mealText);
    assert.equal(observedStoryLeafTranslation(warning, "ja", "BUY MEAL"), undefined);
    if (failureTurn === meal) assert.ok(projected.some((block) => block.text === warning && block.canonicalText === warning));
    if (session.recordingWindow === "meal") {
      assert.equal(session.observations[mealIndex - 1].status.mode, "Simulation Mode (recording)");
      assert.equal(failureTurn, meal);
      assert.deepEqual(meal.presentation.lines.map(({ text }) => text), [">BUY MEAL", mealText, " ", warning, " ", ">"]);
    } else {
      assert.equal(failureTurn.command, "W");
      assert.equal(failureTurn.status.location, "Elm Underpass");
      assert.equal(session.observations[mealIndex - 1].status.mode, "Simulation Mode");
    }
  }
  const audited = fixture.sessions[2];
  assert.equal(audited.surfaceAudit.length, 8);
  for (const audit of audited.surfaceAudit) {
    assert.equal(audit.samples.length, 6);
    for (const sample of audit.samples) {
      if (sample.mode === "classic") assert.deepEqual(sample.sceneActions, []);
      else assert.equal(sample.context.length, 1, "audit the open Explore panel as well as inline controls");
      if (audited.observations[audit.observationIndex].status.location === "Roy's Pagoda") {
        assert.deepEqual(sample.sceneActions, [], "actual meal controls are absent despite generic BUY handling");
        for (const context of sample.context) assert.doesNotMatch(context.aria, /button "(?:Buy|Eat|買う|食べる)"/);
      }
    }
  }
});

test("records the approved restaurant candidate without full-buffer interruption", async () => {
  const url = new URL("./fixtures/parchment-restaurant-recording-a-observed.json", import.meta.url);
  assert.equal(await access(url).then(() => true, () => false), true, "restaurant candidate A must be captured separately");
  const fixture = JSON.parse(await readFile(url, "utf8"));
  const previous = JSON.parse(await readFile(new URL("./fixtures/parchment-restaurant-runtime-observed.json", import.meta.url), "utf8"));
  assert.equal(fixture.candidate, "A");
  assert.equal(fixture.canonicalSha256, previous.canonicalSha256);
  assert.deepEqual(fixture.prefixPath, previous.prefixPath);
  assert.deepEqual(fixture.courthousePath, previous.courthousePath);
  assert.deepEqual(fixture.newspaperPath, ["INVENTORY", "NE", "N", "NE", "RECORD", "BUY NEWSPAPER", "READ NEWSPAPER", "RECORD OFF", "SW", "S", "SW"]);
  const withoutRecording = (path) => path.filter((command) => !command.startsWith("RECORD"));
  assert.deepEqual(withoutRecording(fixture.newspaperPath), withoutRecording(previous.newspaperPath));
  assert.deepEqual(fixture.restaurantPaths.meal, previous.restaurantPaths.meal);
  assert.equal(fixture.sessions.length, 2);
  const path = [...fixture.prefixPath, ...fixture.courthousePath, ...fixture.newspaperPath, ...fixture.restaurantPaths.meal];
  const oldMeal = previous.sessions[1].observations.find(({ command }) => command === "BUY MEAL");
  const oldArticle = previous.sessions[1].observations.find(({ command }) => command === "READ NEWSPAPER");
  const content = (turn) => turn.presentation.lines.slice(1, -1).map(({ text }) => text);
  const minutes = (time) => {
    const [, hour, minute, period] = time.match(/^(\d+):(\d+)(am|pm)$/);
    return Number(hour) % 12 * 60 + Number(minute) + (period === "pm" ? 720 : 0);
  };
  for (const session of fixture.sessions) {
    assert.ok(!session.harnessFailure, JSON.stringify(session.harnessFailure));
    assert.deepEqual(session.commands, path.filter((command) => command !== "<observed decoder answer>"));
    assert.deepEqual(session.submittedCommands, path.map((command) => command === "<observed decoder answer>"
      ? session.observations.find(({ role }) => role === "security-answer").inputOwnership.canonicalNumericInput : command));
    assert.deepEqual(session.commands, session.observations.map(({ command }) => command));
    assert.equal(session.securityPrompt.presentation.activeInput.kind, "line");
    for (const [index, turn] of session.observations.entries()) {
      const p = turn.presentation;
      assert.equal(turn.turnId, turn.submittedInputId, "turn anchor is the canonical submitted input line");
      assert.equal(p.lines[0].id, turn.submittedInputId);
      assert.notEqual(turn.submittedInputId, turn.nextInputId);
      assert.equal(p.lines[p.activeInput.line].id, turn.nextInputId);
      assert.equal(p.activeInput.kind, "line");
      assert.equal(p.activeInput.line, p.terminalLine);
      assert.match(turn.statusText, /Mode:\s+/);
      assert.ok(turn.statusText.includes(turn.status.location));
      assert.equal(reconcilePresentationHistory([], p).representable, true, turn.command);
      if (!turn.role) assert.equal(p.lines[0].text.toUpperCase(), `>${turn.command}`);
      if (index > 0) assert.equal(turn.submittedInputId, session.observations[index - 1].nextInputId);
      assert.doesNotMatch(p.lines.map(({ text }) => text).join("\n"), /Record buffer full|Auto-deactivation|not currently active/);
    }
    assert.equal(new Set(session.observations.map(({ nextInputId }) => nextInputId)).size, session.observations.length);
    const courtLook = session.observations.find(({ command, status }) => command === "LOOK" && status.location === "Courthouse");
    assert.ok(courtLook, "retain the recorded Courthouse LOOK");
    const courtIndex = session.observations.indexOf(courtLook);
    for (const turn of session.observations.slice(courtIndex - 1, courtIndex + 2)) {
      assert.equal(turn.status.mode, "Simulation Mode (recording)");
    }
    const purchase = session.observations.find(({ command }) => command === "BUY NEWSPAPER");
    const article = session.observations.find(({ command }) => command === "READ NEWSPAPER");
    const paperStart = session.observations[session.observations.indexOf(purchase) - 1];
    for (const turn of [paperStart, purchase, article]) {
      assert.equal(turn.status.location, "Bodanski Square");
      assert.equal(turn.status.mode, "Simulation Mode (recording)");
    }
    const paperStop = session.observations[session.observations.indexOf(article) + 1];
    assert.equal(paperStop.status.mode, "Simulation Mode");
    assert.deepEqual(content(paperStop), ["Record feature deactivated.", " "]);
    assert.deepEqual(content(article).slice(0, 8), content(oldArticle), "preserve all four observed paragraphs and blank lines");
    const projectedArticle = projectPresentationHistory(reconcilePresentationHistory([], article.presentation).history, "ja")[0].blocks;
    for (const leaf of content(article).slice(8).filter((text) => text.trim())) {
      if (observedStoryLeafTranslation(leaf, "ja", "READ NEWSPAPER") === undefined) {
        assert.ok(projectedArticle.map(({ text }) => text ?? "").join("\n").includes(leaf), "optional unapproved output remains English");
      }
    }
    const mealIndex = session.commands.indexOf("BUY MEAL");
    const meal = session.observations[mealIndex];
    const before = session.observations[mealIndex - 1];
    for (const turn of [before, meal]) {
      assert.equal(turn.status.location, "Roy's Pagoda");
      assert.equal(turn.status.mode, "Simulation Mode (recording)");
    }
    assert.equal(minutes(meal.status.time) - minutes(before.status.time), 22);
    assert.equal(meal.presentation.lines[1].text, oldMeal.presentation.lines[1].text);
    assert.match(meal.presentation.lines[1].text, /debited for \$30.*new balance is \$569/);
    const stop = session.observations[mealIndex + 1];
    assert.equal(stop.command, "RECORD OFF");
    assert.equal(stop.status.location, "Roy's Pagoda");
    assert.equal(stop.status.mode, "Simulation Mode");
    assert.deepEqual(content(stop), ["Record feature deactivated.", " "]);
    const returned = session.observations.slice(mealIndex + 2);
    assert.deepEqual(returned.map(({ command }) => command), ["N", "E", "E", "NE"]);
    assert.ok(returned.every(({ status }) => status.mode === "Simulation Mode"));
    assert.equal(returned.at(-1).status.location, "Kennedy Park");
    const warnings = session.observations.flatMap((turn) => {
      const texts = turn.presentation.lines.map(({ text }) => text).filter((text) => text.startsWith("WARNING:"));
      return texts.length ? [{ turnId: turn.turnId, command: turn.command, status: turn.status, texts }] : [];
    });
    assert.deepEqual(session.warnings, warnings, "retain warning text with its actual turn and status");
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0].turnId, before.turnId, "half-full warning moved to Roy's recording-start turn");
    assert.deepEqual(warnings[0].texts, ["WARNING: Record buffer is now half-full."]);
  }
});

test("projects the approved City Hall packet with qualified reuse and per-leaf fallback", async () => {
  const fixture = JSON.parse(await readFile(new URL("./fixtures/parchment-city-hall-runtime-observed.json", import.meta.url), "utf8"));
  const plaza = "この広場は、その名のとおり街の中心だ。市役所の手入れが行き届いた柱廊が広場の西側に延び、南東の角にはダンバーズがある。パーク通りは北と南へ延びている。メイン通りとセンター通りはいずれもここを起点とし、それぞれ東と北東へ延びている。通りは昼食時の人々でにぎわっている。";
  const building = "市政の拠点となっているのは、20世紀末に建てられた古いコンクリート板造りの建物だ。出口は東に一つだけある。";
  const official = "政府職員が一人、ロビー中央のベンチに腰掛け、軽食を食べている。";
  const chat = "政府職員と短い会話を交わす。職員は、市の物事が順調に進んでいることや、最近は自分の仕事に大いにやりがいを感じていることを、上機嫌で話す。突然、時計にちらりと目をやり、丁寧な別れの言葉をぼそぼそと口にすると、足早に去っていく。";
  const packets = [[40, ["ロックヴィル中央広場", plaza]], [41, ["市役所", building, official]], [43, [chat]], [45, ["市役所", building]], [46, ["ロックヴィル中央広場"]], [47, ["メイン通りとケネディ通り"]]];
  for (const session of fixture.sessions) for (const [index, expected] of packets) {
    const p = session.observations[index].presentation;
    const blocks = observedOrdinaryTurnPresentation(p, "ja");
    assert.ok(blocks, `observed City Hall turn ${index}`);
    assert.deepEqual(blocks.filter(({ kind }) => kind !== "command" && kind !== "spacer").map(({ text }) => text), expected);
    assert.equal(blocks.at(-1).kind, "spacer");
    const cityHall2041 = [40, 46].includes(index) ? "ROCKVIL-CENTRE" : index === 47 ? "MAIN-AND-KENNEDY" : "CITY-HALL";
    const history = reconcilePresentationHistory([], p, { cityHall2041 }).history;
    assert.deepEqual(projectPresentationHistory(history, "ja")[0].blocks, blocks);
    const unknown = reconcilePresentationHistory([], p).history;
    for (const block of projectPresentationHistory(unknown, "ja")[0].blocks) {
      if (block.contentId?.startsWith("part1.simulation.city-hall.")) assert.equal(block.text, block.canonicalText);
    }
    const english = projectPresentationHistory(history, "en")[0].blocks.map(({ text }) => text).join("\n");
    for (const line of p.lines.slice(1, -1).filter(({ text }) => text.trim())) assert.ok(english.includes(line.text));
  }
  for (const [id, en, ja] of [["ROCKVIL-CENTRE", "Rockvil Centre", "ロックヴィル中央広場"], ["CITY-HALL", "City Hall", "市役所"]]) {
    assert.equal(localizeSimulationPlace("ja", en), ja, id);
    assert.equal(localizeSimulationPlace("en", en), en);
  }
  assert.equal(localizeSimulationMapLabel("ja", "official", "City Hall"), "市役所");
  assert.equal(localizeSimulationMapLabel("ja", "unknown-official", "City Hall"), "City Hall");
  assert.equal(localizeSceneObjectName("ja", "CITY-HALL", "GOVERNMENT-OFFICIAL", "government official"), "政府職員");
  assert.equal(localizeSceneActionLabel("ja", "CITY-HALL", "GOVERNMENT-OFFICIAL", "talk", "Talk"), "話す");
  assert.equal(localizeSceneActionLabel("ja", "CITY-HALL", "GOVERNMENT-OFFICIAL", "sit-next", "Sit beside"), "Sit beside");
  assert.equal(localizeSceneObjectName("ja", "ST-MICHAELS", "GOVERNMENT-OFFICIAL", "government official"), "government official");
  for (const index of [40, 41, 45, 46, 47]) {
    const turn = fixture.sessions[0].observations[index];
    for (const line of turn.presentation.lines.slice(1,-1).filter(({text}) => text.trim())) {
      const alias = turn.command === "W" ? "WEST" : turn.command === "E" ? "EAST" : "LOOK";
      assert.deepEqual(observedStoryLeafTranslation(line.text, "ja", alias), observedStoryLeafTranslation(line.text, "ja", turn.command));
      assert.equal(observedStoryLeafTranslation(line.text, "ja", "UNAPPROVED COMMAND"), undefined);
      assert.equal(observedStoryLeafTranslation(`${line.text} Unapproved variant`, "ja", turn.command), undefined);
    }
  }
});

test("keeps new City Hall copy English for an unknown or mismatched source room", async () => {
  const fixture = JSON.parse(await readFile(new URL("./fixtures/parchment-city-hall-runtime-observed.json", import.meta.url), "utf8"));
  const arrival = fixture.sessions[0].observations[41].presentation;
  for (const cityHall2041 of ["UNKNOWN-ROOM", "ROCKVIL-CENTRE", "MAIN-AND-KENNEDY"]) {
    const history = reconcilePresentationHistory([], arrival, { cityHall2041 }).history;
    const blocks = projectPresentationHistory(history, "ja")[0].blocks;
    assert.equal(blocks[1].text, "City Hall", cityHall2041);
    assert.equal(blocks[2].text, arrival.lines[2].text);
  }
});

test("keeps City Hall history scope with its original observation across locale and phase changes", async () => {
  const fixture = JSON.parse(await readFile(new URL("./fixtures/parchment-city-hall-runtime-observed.json", import.meta.url), "utf8"));
  const arrival = fixture.sessions[0].observations[41].presentation;
  const accepted = reconcilePresentationHistory([], arrival, { cityHall2041: "CITY-HALL" }).history;
  const later = structuredClone(arrival);
  later.lines.at(-1).id = "later-year-input";
  const combined = reconcilePresentationHistory(accepted, later).history;
  const japanese = projectPresentationHistory(combined, "ja");
  assert.equal(japanese[0].blocks[1].text, "市役所", "past valid Japanese is retained");
  assert.equal(japanese[1].blocks[1].text, "City Hall", "later or unknown observation receives no new Japanese");
  for (const entry of projectPresentationHistory(combined, "en")) assert.ok(entry.blocks[1].text.startsWith("City Hall\n"));
  assert.deepEqual(projectPresentationHistory(combined, "ja"), japanese, "EN to JA does not reclassify scope");
  const recovery = reconcilePresentationHistory(combined, null);
  assert.equal(recovery.representable, false);
  assert.deepEqual(projectPresentationHistory(recovery.history, "ja"), japanese);
  const restored = structuredClone(later);
  restored.lines[0].text = ">RESTORE";
  restored.lines.at(-1).id = "restored-input";
  assert.equal(reconcilePresentationHistory(combined, restored).history.length, 1, "RESTORE drops the previous display timeline");
});

test("projects the approved Power Station packet only for its observed room and aliases", async () => {
  const fixture = JSON.parse(await readFile(new URL("./fixtures/parchment-power-station-runtime-observed.json", import.meta.url), "utf8"));
  const packet = await readFile(new URL("../docs/power-station-copy-packet.md", import.meta.url), "utf8");
  const approved = new Map(packet.split("\n").filter((line) => /^\| [HD]\d;/.test(line)).map((line) => {
    const cells = line.split("|");
    return [cells[2].trim().slice(1, -1), cells[3].trim().slice(1, -1)];
  }));
  assert.equal(approved.size, 14);
  const rooms = ["ELM-AND-KENNEDY", "ELM-AND-RIVER", "SOUTHWAY-AND-RIVER", "BEND", "WICKER-AND-RIVER", "POWER-STATION-ENTRANCE", "POWER-STATION"];
  const names = ["エルム通りとケネディ通り", "エルム通りとリバー通り", "サウスウェイ通りとリバー通り", "曲がり角", "ウィッカー通りとリバー通り", "発電所入口", "発電所"];
  const roomFor = Object.fromEntries(fixture.powerStationLocations.slice(0, 7).map((name, i) => [name, rooms[i]]));
  for (const [i, en] of fixture.powerStationLocations.slice(0, 7).entries()) {
    assert.equal(localizeSimulationPlace("ja", en), names[i]);
    assert.equal(localizeSimulationPlace("en", en), en);
    assert.equal(localizeSimulationPlace("ja", `${en} annex`), `${en} annex`);
  }
  assert.equal(localizeSimulationMapLabel("ja", "power", "Power Station"), "発電所");
  assert.equal(localizeSimulationMapLabel("ja", "movie", "Cinema"), "映画館");
  assert.equal(localizeSceneObjectName("ja", "POWER-STATION", "POWER-STATION-OBJECT", "power station"), "power station");
  for (const session of fixture.sessions) for (const turn of session.observations.slice(49)) {
    const scope = roomFor[turn.status.location];
    const p = turn.presentation;
    const blocks = projectPresentationHistory(reconcilePresentationHistory([], p, { powerStation2041: scope }).history, "ja")[0].blocks;
    const expected = p.lines.slice(1, -1).map(({ text }) => approved.get(text) ?? observedStoryLeafTranslation(text, "ja", turn.command)?.text ?? text.trim());
    assert.deepEqual(blocks.slice(1).map(({ text }) => text), expected, turn.command);
    assert.deepEqual(blocks.slice(1).map(({ sourceLines }) => sourceLines), expected.map((_, i) => [i + 1]));
    for (const [i, line] of p.lines.slice(1, -1).entries()) if (approved.has(line.text)) {
      const translated = observedStoryLeafTranslation(line.text, "ja", turn.command);
      assert.equal(translated.text, approved.get(line.text));
      assert.equal(blocks[i + 1].kind, names.includes(approved.get(line.text)) ? "title" : "prose");
      assert.equal(observedStoryLeafTranslation(line.text, "ja", "UNAPPROVED COMMAND"), undefined);
      assert.equal(observedStoryLeafTranslation(`${line.text} Unapproved variant`, "ja", turn.command), undefined);
    }
    for (const powerStation2041 of [undefined, "UNKNOWN-ROOM", scope === "POWER-STATION" ? "POWER-STATION-ENTRANCE" : "POWER-STATION"]) {
      const unknown = projectPresentationHistory(reconcilePresentationHistory([], p, { powerStation2041 }).history, "ja")[0].blocks;
      for (const line of p.lines.slice(1, -1).filter(({ text }) => approved.has(text))) assert.equal(unknown.find(({ canonicalText }) => canonicalText === line.text).text, line.text);
    }
  }
  assert.equal(observedStoryLeafTranslation("Power Station", "ja", "OUT"), undefined);
  assert.equal(observedStoryLeafTranslation("Power Station Entrance", "ja", "IN"), undefined);
});

test("retains Power Station observation scope across locale, later rooms and recovery", async () => {
  const f = JSON.parse(await readFile(new URL("./fixtures/parchment-power-station-runtime-observed.json", import.meta.url), "utf8"));
  const p = f.sessions[0].observations[55].presentation;
  const accepted = reconcilePresentationHistory([], p, { powerStation2041: "POWER-STATION" }).history;
  assert.equal(projectPresentationHistory(accepted, "ja")[0].blocks[1].text, "発電所");
  const later = structuredClone(p); later.lines.at(-1).id = "unknown-later-input";
  const combined = reconcilePresentationHistory(accepted, later).history;
  const japanese = projectPresentationHistory(combined, "ja");
  assert.equal(japanese[0].blocks[1].text, "発電所");
  assert.equal(japanese[1].blocks[1].text, "Power Station");
  for (const entry of projectPresentationHistory(combined, "en")) assert.ok(entry.blocks[1].text.startsWith("Power Station\n"));
  assert.deepEqual(projectPresentationHistory(combined, "ja"), japanese);
  const recovery = reconcilePresentationHistory(combined, null);
  assert.equal(recovery.representable, false);
  assert.deepEqual(projectPresentationHistory(recovery.history, "ja"), japanese);
  const restored = structuredClone(later); restored.lines[0].text = ">RESTORE"; restored.lines.at(-1).id = "restored-power-input";
  const history = reconcilePresentationHistory(combined, restored).history;
  assert.equal(history.length, 1);
  assert.equal(history[0].powerStation2041, undefined);
  assert.equal(projectPresentationHistory(history, "ja")[0].blocks[1].text.includes("発電所"), false);
});

test("resets scoped history when a fresh canonical window reuses its opening input ID", async () => {
  const f = JSON.parse(await readFile(new URL("./fixtures/parchment-power-station-runtime-observed.json", import.meta.url), "utf8"));
  const opening = f.sessions[0].startup.before.presentation;
  const initial = reconcilePresentationHistory([], opening).history;
  const prior = reconcilePresentationHistory(initial, f.sessions[0].observations[55].presentation, { powerStation2041: "POWER-STATION" }).history;
  assert.equal(projectPresentationHistory(prior, "ja")[1].blocks[1].text, "発電所");
  const restarted = reconcilePresentationHistory(prior, structuredClone(opening), { openingRestart: true }).history;
  assert.equal(restarted.length, 1, "a fresh VM may restart line IDs; old display timeline must be discarded");
  assert.equal(restarted[0].powerStation2041, undefined);
  assert.equal(projectPresentationHistory(restarted, "ja").some(({ blocks }) => blocks.some(({ text }) => text === "発電所")), false);
});

test("retains two fresh Power Station continuations after the accepted fifty submissions", async () => {
  const fixture = JSON.parse(await readFile(new URL("./fixtures/parchment-power-station-runtime-observed.json", import.meta.url), "utf8"));
  const previous = JSON.parse(await readFile(new URL("./fixtures/parchment-city-hall-runtime-observed.json", import.meta.url), "utf8"));
  const normalize = (commands) => commands.map((command, index) => index === 6 ? "<observed decoder answer>" : command.toUpperCase());
  const route = ["SE", "E", "S", "S", "SE", "SE", "S", "RECORD", "LOOK", "RECORD OFF", "N", "NW", "NW", "N", "N", "W", "NW"];
  const aliases = { east: "E", south: "S", north: "N", west: "W" };
  const canonical = (command) => aliases[command.toLowerCase()] ?? command.toUpperCase();
  assert.equal(fixture.canonicalSha256, "14e2fd1872c9487e2ca51a7975590358f5ca42a4b439abc39c60b6653511216d");
  assert.match(fixture.provenance, /Runtime-observed with Playwright in Chromium/);
  assert.deepEqual(fixture.powerStationPath, route);
  assert.deepEqual(fixture.powerStationLocations, ["Elm & Kennedy", "Elm & River", "Southway & River", "Bend", "Wicker & River", "Power Station Entrance", "Power Station", "Power Station", "Power Station", "Power Station", "Power Station Entrance", "Wicker & River", "Bend", "Southway & River", "Elm & River", "Elm & Kennedy", "Kennedy Park"]);
  assert.equal(fixture.sessions.length, 2);
  for (const session of fixture.sessions) {
    assert.equal(session.harnessFailure, undefined);
    assert.equal(session.routeFailure, undefined);
    assert.equal(session.submittedCommands.length, 67);
    assert.deepEqual(normalize(session.submittedCommands.slice(0, 50)), normalize(previous.sessions[0].submittedCommands));
    assert.deepEqual(session.submittedCommands.slice(50).map(canonical), route);
    assert.deepEqual(session.bridgeCommands, [" ", ...session.submittedCommands]);
    assert.equal(session.startup.before.presentation.activeInput.kind, "char");
    assert.equal(session.startup.after.activeInput.kind, "line");
    assert.equal(session.startup.nextInputId, session.submissions[0].submittedInputId);
    assert.equal(session.submissions.length, 67);
    for (const [index, submission] of session.submissions.entries()) {
      assert.equal(submission.command, session.submittedCommands[index]);
      assert.equal(submission.inputKind, "line");
      assert.equal(submission.echo.id, submission.submittedInputId);
      assert.notEqual(submission.nextInputId, submission.submittedInputId);
      if (index) assert.equal(submission.submittedInputId, session.submissions[index - 1].nextInputId);
      if (submission.role === "security-answer") {
        assert.ok(submission.echo.runs.some((run) => run.classes.includes("Style_input") && run.text === submission.command));
        assert.ok(submission.echo.text.endsWith(`>${submission.command}`));
      } else assert.equal(submission.echo.text.toUpperCase(), `>${submission.command.toUpperCase()}`);
    }
    assert.equal(session.observations.length, 66);
    for (const [index, turn] of session.observations.entries()) {
      const p = turn.presentation;
      assert.equal(p.version, 3);
      assert.equal(p.lines[0].id, turn.submittedInputId);
      assert.equal(p.terminalLine, p.lines.length - 1);
      assert.equal(p.activeInput.kind, "line");
      assert.equal(p.lines[p.activeInput.line].id, turn.nextInputId);
      if (index) assert.equal(turn.submittedInputId, session.observations[index - 1].nextInputId);
      assert.equal(reconcilePresentationHistory([], p).representable, true, `${index}: ${turn.command}`);
      assert.doesNotMatch(p.lines.map(({ text }) => text).join("\n"), /Record buffer full|Auto-deactivation|not currently active/i);
    }
    for (const index of [13, 23, 33, 43]) {
      assert.equal(session.observations[index].status.mode, "Simulation Mode (recording)");
      assert.equal(session.observations[index].presentation.lines[1].text, previous.sessions[0].observations[index].presentation.lines[1].text);
    }
    assert.deepEqual(session.observations.slice(0, 49).map(({ status }) => [status.location, status.mode]), previous.sessions[0].observations.map(({ status }) => [status.location, status.mode]), "all earlier recording windows and room transitions remain unchanged");
    const power = session.observations.slice(49);
    assert.deepEqual(power.map(({ command }) => canonical(command)), route);
    assert.deepEqual(power.map(({ status }) => status.location), fixture.powerStationLocations);
    assert.notEqual(power[5].status.location, power[6].status.location, "entrance and facility are distinct");
    assert.equal(power[5].status.location, "Power Station Entrance");
    assert.equal(power[6].status.location, "Power Station");
    assert.deepEqual(power.map(({ status }) => status.mode), route.map((_, index) => [7, 8].includes(index) ? "Simulation Mode (recording)" : "Simulation Mode"));
    assert.equal(power[7].presentation.lines[1].text, "Record feature activated.");
    assert.equal(power[8].presentation.lines[1].text, "Power Station");
    const facilityText = "This is the central power station for all of Rockvil. Power is generated here by fusion reactors, and is received here from distant generators via a huge array of microwave receivers. The main entrance is on the north side of the plant.";
    assert.deepEqual(power[6].presentation.lines.slice(1, -1).map(({ text }) => text), ["Power Station", facilityText, " "]);
    assert.deepEqual(power[8].presentation.lines.slice(1, -1).map(({ text }) => text), ["Power Station", facilityText, " "]);
    assert.deepEqual(power[5].presentation.lines.slice(1, -1).map(({ text }) => text), ["Power Station Entrance", "You are on River Street at the entrance of a utility station which lies to the south. The street continues southeast towards the River Street Bridge. Northeast of here is the entrance to a huge factory complex, and tenements line the street to the west and southwest.", " "]);
    assert.equal(observedStoryLeafTranslation(facilityText, "ja", power[8].command)?.contentId, "part1.simulation.power-station.station.description", "P3 integrates the separately approved P2 copy; historical fixture remains unchanged");
    assert.equal(power[9].presentation.lines[1].text, "Record feature deactivated.");
    assert.equal(power.at(-1).status.location, "Kennedy Park");
    for (const turn of power) {
      const rawLeaves = turn.presentation.lines.slice(1, -1);
      const english = projectPresentationHistory(reconcilePresentationHistory([], turn.presentation).history, "en")[0].blocks;
      assert.equal(english.slice(1).map(({ text }) => text).join("\n"), rawLeaves.map(({ text }) => text.trim()).filter(Boolean).join("\n"), "current English fallback retains every nonblank raw leaf");
      for (const line of turn.presentation.lines) assert.equal(line.runs.map(({ text }) => text).join(""), line.text);
      // Controlled shape probe only: the new route is NOT yet in the catalog.
      // Add an existing approved anchor to exercise ordinary per-line projection
      // while keeping every captured line unchanged. This is not runtime evidence.
      const probe = structuredClone(turn.presentation);
      probe.lines.splice(-1, 0, { ...structuredClone(probe.lines[1]), id: "controlled-approved-anchor", text: "Kennedy Park", runs: [{ text: "Kennedy Park", classes: ["Style_normal"], tag: "span" }] });
      probe.terminalLine += 1;
      probe.activeInput.line += 1;
      const blocks = observedOrdinaryTurnPresentation(probe, "ja");
      assert.ok(blocks, "existing ordinary path can carry the captured structure after copy approval");
      const preserved = blocks.slice(1, -1);
      assert.deepEqual(preserved.map((block) => block.canonicalText ?? block.text), rawLeaves.map(({ text }) => text.trim()));
      assert.deepEqual(preserved.map(({ sourceLines }) => sourceLines), rawLeaves.map((_, index) => [index + 1]));
      assert.deepEqual(preserved.filter(({ kind }) => kind === "spacer").map(({ sourceLines }) => sourceLines), rawLeaves.flatMap(({ text }, index) => text.trim() ? [] : [[index + 1]]));
      assert.equal(rawLeaves[0].runs[0].classes.includes("Style_normal"), true, "raw location lines carry normal style; P2 must explicitly assign new heading kinds");
    }
    assert.equal(session.warnings.length, 1);
    assert.equal(session.warnings[0].turnId, session.observations[32].turnId);
    assert.deepEqual(session.warnings[0].texts, ["WARNING: Record buffer is now half-full."]);
    assert.deepEqual(session.surfaceAudit.map(({ phase }) => phase), ["before-power-station", "outbound-0", "outbound-1", "outbound-2", "outbound-3", "outbound-4", "entrance", "facility-off", "facility-recording", "recorded-look", "explicit-off", "returned-park"]);
    for (const audit of session.surfaceAudit) {
      assert.equal(audit.inputBefore, audit.inputAfter);
      assert.equal(audit.samples.length, 6);
      assert.deepEqual(audit.samples.map(({ locale, mode }) => [locale, mode]), ["English", "日本語"].flatMap((locale) => ["classic", "guided", "actions"].map((mode) => [locale, mode])));
      for (const sample of audit.samples) {
        assert.equal(sample.inputAfter, audit.inputBefore);
        if (!["before-power-station", "returned-park"].includes(audit.phase)) {
          const location = session.observations[audit.observationIndex].status.location;
          assert.ok(sample.location.flatMap(({ leaves }) => leaves).some(({ text, lang }) => text === location && lang === "en"));
        }
        if (sample.mode === "classic") {
          assert.equal(sample.mapButtonVisible, false);
          assert.equal(sample.compass.length, 0);
          assert.equal(sample.sceneActions.length, 0);
        } else {
          assert.match(sample.map, /Power Station/);
          assert.ok(sample.quickActions.length);
          assert.ok(sample.mapSurface.flatMap(({ leaves }) => leaves).some(({ text, lang }) => text === "Power Station" && lang === "en"));
          const facility = ["facility-off", "facility-recording", "recorded-look", "explicit-off"].includes(audit.phase);
          const powerButton = sample.mapSurface.flatMap(({ buttons }) => buttons).find(({ ariaLabel }) => ariaLabel?.startsWith("Power Station, fieldwork destination"));
          assert.equal(powerButton.ariaLabel, `Power Station, fieldwork destination${facility ? ", current location" : ""}`);
          if (["entrance", "facility-off", "facility-recording", "recorded-look", "explicit-off"].includes(audit.phase)) {
            assert.equal(sample.sceneActions.filter(({ aria }) => aria).length, 0, "no new object verb is needed at entrance or facility");
            assert.equal(sample.context.filter(({ aria }) => aria.includes('region "')).length, 0);
          }
        }
      }
    }
  }
  const optional = fixture.sessions.flatMap((session) => session.observations.slice(49).flatMap((turn, index) => {
    const stableCount = [0, 1, 2, 3, 4, 5, 6, 8].includes(index) ? 2 : 1;
    return turn.presentation.lines.slice(1, -1).map(({ text }) => text).filter((text) => text.trim()).slice(stableCount)
      .map((text) => [session.id, index + 49, text]);
  }));
  assert.deepEqual(optional, [
    [1, 52, "A car alarm shrieks momentarily, then trails off into merciful silence."],
    [2, 52, "A stranger bumps against you, mumbles an apology, and is swallowed by the crowds."],
    [2, 64, "The ground shakes as a huge truck rumbles down the street."],
  ], "preserve every observed optional interrupt at its original session and turn");
});

test("retains two fresh City Hall continuations with current input identities and safe projection", async () => {
  const fixture = JSON.parse(await readFile(new URL("./fixtures/parchment-city-hall-runtime-observed.json", import.meta.url), "utf8"));
  const previous = JSON.parse(await readFile(new URL("./fixtures/parchment-restaurant-recording-a-observed.json", import.meta.url), "utf8"));
  const normalize = (commands) => commands.map((command, index) => index === 6 ? "<observed decoder answer>" : command.toUpperCase());
  const leaves = (turn) => turn.presentation.lines.slice(1, -1).map(({ text }) => text);
  const cityDescription = "The city's seat of government is an old concrete-slab building dating back to the late twentieth century. The only exit is east.";
  const presence = "A government official is sitting on a bench in the center of the lobby, eating a snack.";
  const conversation = "You have a brief chat with the government official, who cheerily comments on how well things in the city are running, and how rewarding his job has been lately. Suddenly he glances at his watch, mumbles a polite parting message, and hurries away.";
  const plazaDescription = "The name of this plaza tells it all. The well-maintained portico of City Hall stretches along the west side of the plaza, and Dunbar's lies on the southeast corner. Park Street leads north and south. Main Street and Centre Street both begin here, leading eastward and northeastward, respectively. The street is bustling with lunchtime crowds.";
  const cityCommands = ["NE", "W", "W", "RECORD", "GOVERNMENT OFFICIAL, HELLO", "RECORD OFF", "LOOK", "E", "E", "SW"];
  const minutes = (time) => {
    const [, hour, minute, suffix] = time.match(/^(\d+):(\d+)(am|pm)$/);
    return Number(hour) % 12 * 60 + Number(minute) + (suffix === "pm" ? 720 : 0);
  };
  assert.equal(fixture.canonicalSha256, "14e2fd1872c9487e2ca51a7975590358f5ca42a4b439abc39c60b6653511216d");
  assert.match(fixture.provenance, /Runtime-observed with Playwright in Chromium/);
  assert.deepEqual(fixture.cityHallPath, cityCommands);
  assert.equal(fixture.sessions.length, 2);
  for (const session of fixture.sessions) {
    assert.equal(session.harnessFailure, undefined);
    assert.deepEqual(session.viewport, { width: 1440, height: 900 });
    assert.equal(session.submittedCommands.length, 50);
    assert.deepEqual(normalize(session.submittedCommands.slice(0, 40)), normalize(previous.sessions[0].submittedCommands));
    assert.deepEqual(session.submittedCommands.slice(40).map((command) => command.toUpperCase()), cityCommands);
    assert.deepEqual(session.bridgeCommands, [" ", ...session.submittedCommands], "one actual bridge submission per requested command, including startup");
    assert.equal(session.startup.inputKind, "char");
    assert.equal(session.startup.before.presentation.activeInput.kind, "char");
    assert.equal(session.startup.after.activeInput.kind, "line");
    assert.equal(session.startup.nextInputId, session.submissions[0].submittedInputId);
    assert.equal(session.submissions.length, 50);
    for (const [index, submission] of session.submissions.entries()) {
      assert.equal(submission.command, session.submittedCommands[index]);
      assert.equal(submission.inputKind, "line");
      assert.equal(submission.echo.id, submission.submittedInputId);
      assert.notEqual(submission.nextInputId, submission.submittedInputId);
      if (index) assert.equal(submission.submittedInputId, session.submissions[index - 1].nextInputId);
      if (submission.role === "security-answer") {
        assert.ok(submission.echo.runs.some((run) => run.classes.includes("Style_input") && run.text === submission.command));
        assert.ok(submission.echo.text.endsWith(`>${submission.command}`));
      } else assert.equal(submission.echo.text.toUpperCase(), `>${submission.command.toUpperCase()}`);
    }
    assert.equal(session.observations.length, 49, "the decoder exchange is one combined presentation plus two separately identified submissions");
    for (const [index, turn] of session.observations.entries()) {
      const p = turn.presentation;
      assert.equal(p.version, 3);
      assert.equal(p.lines[0].id, turn.submittedInputId);
      assert.equal(turn.turnId, turn.submittedInputId);
      assert.equal(p.terminalLine, p.lines.length - 1);
      assert.equal(p.activeInput.kind, "line");
      assert.equal(p.lines[p.activeInput.line].id, turn.nextInputId);
      if (index) assert.equal(turn.submittedInputId, session.observations[index - 1].nextInputId);
      assert.equal(reconcilePresentationHistory([], p).representable, true, turn.command);
      assert.doesNotMatch(p.lines.map(({ text }) => text).join("\n"), /Record buffer full|Auto-deactivation|not currently active|City Hall is closed|don't see any government official/i);
    }
    const court = session.observations[13];
    assert.equal(court.command, "LOOK");
    assert.equal(court.status.location, "Courthouse");
    assert.equal(court.status.mode, "Simulation Mode (recording)");
    const article = session.observations[23];
    assert.equal(article.command, "READ NEWSPAPER");
    assert.equal(article.status.mode, "Simulation Mode (recording)");
    assert.deepEqual(leaves(article).slice(0, 8), leaves(previous.sessions[0].observations[23]).slice(0, 8));
    const meal = session.observations[33];
    assert.equal(meal.command, "BUY MEAL");
    assert.equal(meal.status.mode, "Simulation Mode (recording)");
    assert.equal(leaves(meal)[0], leaves(previous.sessions[0].observations[33])[0]);
    assert.equal(session.observations[38].status.location, "Kennedy Park");
    const city = session.observations.slice(39);
    assert.deepEqual(city.map(({ command }) => command.toUpperCase()), cityCommands);
    assert.deepEqual(city.map(({ status }) => status.location), ["Main & Kennedy", "Rockvil Centre", "City Hall", "City Hall", "City Hall", "City Hall", "City Hall", "Rockvil Centre", "Main & Kennedy", "Kennedy Park"]);
    assert.deepEqual(city.map(({ status }) => status.mode), ["Simulation Mode", "Simulation Mode", "Simulation Mode", "Simulation Mode (recording)", "Simulation Mode (recording)", "Simulation Mode", "Simulation Mode", "Simulation Mode", "Simulation Mode", "Simulation Mode"]);
    assert.deepEqual(leaves(city[1]), ["Rockvil Centre", plazaDescription, " "]);
    assert.deepEqual(leaves(city[2]), ["City Hall", cityDescription, presence, " "]);
    assert.deepEqual(leaves(city[3]), ["Record feature activated.", " "]);
    assert.deepEqual(leaves(city[4]), [conversation, " "]);
    assert.deepEqual(leaves(city[5]), ["Record feature deactivated.", " "]);
    assert.deepEqual(leaves(city[6]), ["City Hall", cityDescription, " "], "LOOK after departure contains no official");
    assert.equal(minutes(city[4].status.time) - minutes(city[3].status.time), 8, "measured GridWindow delta, independent of source estimate");
    for (const index of [1, 2, 4, 6]) {
      const turn = city[index];
      assert.ok(observedOrdinaryTurnPresentation(turn.presentation, "ja"), "the adopted G2 leaves are now in the exact catalog");
      const blocks = projectPresentationHistory(reconcilePresentationHistory([], turn.presentation).history, "ja")[0].blocks;
      assert.equal(blocks[0].canonicalText.toUpperCase(), cityCommands[index]);
      assert.ok(blocks.slice(1).every((block) => block.text === (block.canonicalText ?? "")), "without a known initial-2041 host scope, new leaves remain English");
      for (const leaf of leaves(turn).filter((text) => text.trim())) assert.ok(blocks.some(({ text }) => text === leaf), "all new raw leaves survive fallback in order");
    }
    for (const [index, translation] of [[3, "記録機能を起動しました。"], [5, "記録機能を停止しました。"]]) {
      const blocks = observedOrdinaryTurnPresentation(city[index].presentation, "ja");
      assert.deepEqual(blocks.map(({ kind }) => kind), ["command", "prose", "spacer"]);
      assert.equal(blocks[1].text, translation, "existing approved recording leaves still project");
    }
    assert.equal(session.warnings.length, 1);
    assert.equal(session.warnings[0].turnId, session.observations[32].turnId);
    assert.deepEqual(session.warnings[0].texts, ["WARNING: Record buffer is now half-full."]);
    assert.deepEqual(session.surfaceAudit.map(({ phase }) => phase), ["before-city-hall", "before-entry", "official-present", "recording-before-talk", "after-conversation", "explicit-off", "after-look"]);
    for (const audit of session.surfaceAudit) {
      assert.equal(audit.inputBefore, audit.inputAfter, "auditing locale, drawers and drafts sends no story commands");
      assert.equal(audit.samples.length, 6);
      for (const sample of audit.samples) {
        assert.equal(sample.inputAfter, audit.inputBefore);
        const availableTalk = sample.talk.filter(({ visible, aria }) => visible && aria);
        const present = ["official-present", "recording-before-talk"].includes(audit.phase);
        assert.equal(availableTalk.length, sample.mode !== "classic" && present ? 1 : 0);
        if (sample.mode === "guided" && present) assert.equal(sample.talkDraft, "government official, hello");
        if (sample.mode !== "classic") assert.match(sample.map, /City Hall/);
      }
    }
    if (session.id === 2) assert.equal(city[4].submissionMethod, "Action menus: one explicit Talk click");
  }
});

test("retains the runtime-observed Courthouse-to-Newspaper fieldwork route", async () => {
  const fixture = JSON.parse(await readFile(new URL("./fixtures/parchment-newspaper-runtime-observed.json", import.meta.url), "utf8"));
  assert.match(fixture.provenance, /Runtime-observed with Playwright in Chromium/);
  assert.equal(fixture.decision, "A: Courthouse followed by Newspaper in the same fresh canonical session");
  assert.equal(fixture.sessions.length, 2);
  assert.deepEqual(fixture.stableIdentity.newspaperPath, [
    "INVENTORY", "RECORD", "NE", "N", "NE", "BUY NEWSPAPER", "READ NEWSPAPER", "SW", "S", "SW", "RECORD OFF",
  ]);
  assert.deepEqual(fixture.prerequisites.inventoryBeforeNewspaperRecording, ["a key", "a wallet"]);
  assert.deepEqual(fixture.attemptClassification.canonicalRouteFailures, []);

  const articleParagraphs = [
    "The headline story in the news section is about the Index of Leading Economic Indicators, which are up a stunning 9.7% over last month, yet another indication of the economy's robust performance. Related stories discuss the unemployment rate, which is at the lowest level in almost thirty years, and commercial and housing construction, which are at an all-time high.",
    "Another major story covers President Ryder's speech for the Distinguished Lecturer Series of the Border Security Force Academy. In his address, the President called the '40s a \"decade of new hope,\" and attributed much of that new hope to the work of the BSF, sending a signal to the entire world that the USNA \"won't be pushed around by the biggest dictatorship or the smallest band of terrorist murderers.\"",
    "On one of the inside pages, an in-depth report on crime reveals that, although the overall crime rate has dropped only 4% over the last decade, public perception is that crime has fallen much further. The report attributes this perception to three points: Violent crime has decreased much faster than other types of crime, and is down by 15% from ten years ago. Crime in the schools, which has always gotten the most publicity, has dropped by 40%. Most importantly, offenders are getting harsher sentences, as opposed to the old days of getting off on technicalities, low bail, and easy parole.",
    "Other stories in the news section deal with the construction of a new InfoTech orbiting factory, deregulation of the medicinal drug industry, the war in Turkey, and plans for a lunar mining operation. An editorial calls for lowering draft board requirements in order to ease prison overcrowding.",
  ];
  const japaneseArticleParagraphs = [
    "ニュース欄のトップ記事は景気先行指数を取り上げている。前月比で驚異の9.7%上昇し、経済の力強い成長をまたしても裏づけたという。関連記事では、失業率が約30年ぶりの低水準にあることや、商業施設と住宅の建設が史上最高水準に達していることが報じられている。",
    "別の主要記事は、国境警備隊アカデミーの著名講師シリーズで行われたライダー大統領の講演を伝えている。演説で大統領は40年代を「新たな希望の10年」と呼び、その希望の多くはBSFの働きによるものだと述べた。さらに大統領は、USNAが「最大の独裁国家にも、テロリストの殺人集団の最小の一派にも、言いなりにはならない」という姿勢を全世界に示した。",
    "中面の一つには犯罪に関する詳細な報告があり、過去10年間で犯罪率全体はわずか4%しか低下していないにもかかわらず、世間では犯罪がそれ以上に大幅に減ったと受け止められていることを明らかにしている。報告は、この認識を三つの点に帰している。暴力犯罪はほかの種類の犯罪よりはるかに速く減少し、10年前より15%低下した。常に最も大きく報道されてきた学校内犯罪は40%減少した。そして何より、かつてのように法手続き上の不備や低額の保釈金、容易な仮釈放によって放免されるのとは対照的に、犯罪者にはより厳しい刑が科されている。",
    "ニュース欄のほかの記事では、インフォテックの新たな軌道工場の建設、医薬品産業の規制緩和、トルコでの戦争、月面採掘事業の計画が取り上げられている。社説は、刑務所の過密を緩和するため、徴兵委員会の要件を緩和するよう求めている。",
  ];

  for (const session of fixture.sessions) {
    assert.deepEqual(session.observations.map(({ command }) => command), fixture.path);
    const newspaper = session.observations.slice(fixture.stableIdentity.courthousePath.length);
    assert.deepEqual(newspaper.map(({ status }) => status.location), [
      "Kennedy Park", "Kennedy Park", "Main & Kennedy", "Centre & Kennedy", "Bodanski Square", "Bodanski Square",
      "Bodanski Square", "Centre & Kennedy", "Main & Kennedy", "Kennedy Park", "Kennedy Park",
    ]);

    for (const observation of session.observations) {
      assert.equal(observation.presentation.version, 3);
      assert.equal(observation.presentation.terminalLine, observation.presentation.lines.length - 1);
      assert.deepEqual(observation.presentation.activeInput, {
        kind: "line", line: observation.presentation.terminalLine, classes: ["Input", "LineInput"],
      });
      assert.match(observation.status.date, /^\d{1,2}\/\d{1,2}\/2041$/);
      assert.equal(reconcilePresentationHistory([], observation.presentation).representable, true);
    }

    const inventory = newspaper.find(({ command }) => command === "INVENTORY");
    assert.deepEqual(inventory.presentation.lines.map(({ text }) => text), [
      ">INVENTORY", "You are carrying:", "   a key", "   a wallet", " ", ">",
    ]);
    const purchase = newspaper.find(({ command }) => command === "BUY NEWSPAPER");
    assert.match(purchase.presentation.lines[1].text, /NEW BALANCE: \$599/);
    const reading = newspaper.find(({ command }) => command === "READ NEWSPAPER");
    const readingLeaves = reading.presentation.lines.map(({ text }) => text);
    assert.deepEqual(readingLeaves, [
      ">READ NEWSPAPER",
      articleParagraphs[0], " ",
      articleParagraphs[1], " ",
      articleParagraphs[2], " ",
      articleParagraphs[3], " ",
      ">",
    ], "all four observed article paragraphs and their boundaries remain complete and ordered");
    const localizedReading = projectPresentationHistory(
      reconcilePresentationHistory([], reading.presentation).history,
      "ja",
    )[0].blocks;
    assert.deepEqual(
      localizedReading.filter(({ kind }) => kind === "prose").map(({ text }) => text),
      japaneseArticleParagraphs,
      "all approved article paragraphs are localized without changing their order",
    );
    assert.deepEqual(
      localizedReading.map(({ kind }) => kind),
      ["command", "prose", "spacer", "prose", "spacer", "prose", "spacer", "prose", "spacer"],
      "article paragraph and blank-line structure is preserved",
    );
    assert.equal(reading.status.mode, "Simulation Mode (recording)");
    assert.equal(newspaper.at(-1).status.mode, "Simulation Mode");
    assert.equal(newspaper.at(-1).status.location, "Kennedy Park");
    assert.deepEqual(newspaper.at(-1).presentation.lines.map(({ text }) => text), [
      ">RECORD OFF", "Record feature deactivated.", " ", ">",
    ]);
  }

  assert.notEqual(fixture.sessions[0].observations[0].status.date, fixture.sessions[1].observations[0].status.date);
  assert.match(fixture.attemptClassification.harnessFailures[0], /synchronization failures/);

  assert.equal(
    observedStoryLeafTranslation(`${articleParagraphs[0]} Unapproved variant`, "ja", "READ NEWSPAPER"),
    undefined,
    "unapproved article variants remain canonical English",
  );
  assert.equal(observedStoryLeafTranslation("Main & Kennedy", "ja", "LOOK"), undefined);
});

test("projects only the two accepted first-simulation structures and fails closed", async () => {
  const fixture = JSON.parse(await readFile(new URL("./fixtures/parchment-first-simulation-runtime-observed.json", import.meta.url), "utf8"));
  const shell = await readFile(new URL("../app/PrismEdition.tsx", import.meta.url), "utf8");
  const bridge = await readFile(new URL("../public/player-bridge.js", import.meta.url), "utf8");
  const expectedAssignments = [
    "Eating a meal in a restaurant", "Talking to a government official", "Visiting a power-generating facility",
    "Reading a newspaper", "Riding some form of public transportation", "Attending a court in session",
    "Talking to a church official", "Going to a movie", "Visiting your own home or living quarters",
  ];

  for (const session of fixture.sessions) {
    const brief = session.observations.filter(({ command, role }) => command === "WAIT" && !role)[3].presentation;
    const blocks = assignmentBriefPresentation(brief, "ja");
    const list = blocks?.filter(({ kind }) => kind === "list");
    assert.equal(list?.length, 1);
    assert.deepEqual(list[0].items, [
      "レストランで食事をすること", "政府職員と話すこと", "発電施設を訪れること",
      "新聞を読むこと", "何らかの公共交通機関に乗ること", "開廷中の裁判を傍聴すること",
      "教会関係者と話すこと", "映画を見に行くこと", "自分の家、または居住区を訪れること",
    ]);
    assert.deepEqual(list[0].canonicalItems, expectedAssignments);
    assert.equal(list[0].sourceLines.length, 9);
    assert.match(blocks[list === undefined ? -1 : blocks.indexOf(list[0]) - 1].text, /記録すべき項目のリスト/);
    assert.match(blocks[blocks.indexOf(list[0]) + 1].text, /^なお、シミュレーション・コントローラー/);
    assert.ok(blocks.some(({ kind }) => kind === "spacer"), "surrounding blank-line boundaries survive");

    const noIndent = structuredClone(brief);
    for (const sourceLine of list[0].sourceLines) {
      noIndent.lines[sourceLine].text = noIndent.lines[sourceLine].text.trimStart();
      noIndent.lines[sourceLine].runs[0].text = noIndent.lines[sourceLine].runs[0].text.trimStart();
    }
    assert.equal(assignmentBriefPresentation(noIndent, "ja"), null, "raw three-space grouping is required");
    assert.equal(observedOrdinaryTurnPresentation(noIndent, "ja"), null, "unindented packet cannot partially localize");
    const fallback = reconcilePresentationHistory([], noIndent);
    assert.equal(fallback.representable, true, "unknown packet uses the canonical-English host fallback");
    const fallbackBlocks = projectPresentationHistory(fallback.history, "ja")[0].blocks;
    assert.deepEqual(fallbackBlocks.map(({ kind }) => kind), ["command", "prose"]);
    assert.match(fallbackBlocks[1].text, /Eating a meal in a restaurant[\s\S]*Visiting your own home or living quarters/);
    assert.equal(fallbackBlocks.some(({ kind }) => kind === "list"), false);

    for (const mutate of [
      (copy) => copy.lines.splice(list[0].sourceLines[4], 1),
      (copy) => copy.lines.splice(list[0].sourceLines[2], 2, copy.lines[list[0].sourceLines[3]], copy.lines[list[0].sourceLines[2]]),
      (copy) => copy.lines.splice(list[0].sourceLines.at(-1) + 1, 0, structuredClone(copy.lines[list[0].sourceLines.at(-1)])),
    ]) {
      const unknown = structuredClone(brief);
      mutate(unknown);
      unknown.terminalLine = unknown.lines.length - 1;
      unknown.activeInput.line = unknown.terminalLine;
      assert.equal(assignmentBriefPresentation(unknown, "ja"), null);
      assert.equal(observedOrdinaryTurnPresentation(unknown, "ja"), null, "unknown packet cannot partially localize");
    }

    const challenge = session.observations.find(({ command }) => command === "ENTER SIMULATION MODE").presentation;
    const security = securityPromptPresentation(challenge, "ja");
    assert.deepEqual(security?.map(({ kind }) => kind), ["command", "security-prompt"]);
    assert.equal(security[1].text, "シミュレーション・モードはクラス1セキュリティ・モードです。アクセスするには、次に対応するセキュリティ・コードを入力してください：");
    assert.equal(security[1].canonicalText, fixture.stableIdentity.securityShell);
    assert.match(security[1].securityChallenge.color, /^[A-Z ]+$/);
    assert.equal(Number.isInteger(security[1].securityChallenge.innerNumber), true);
    assert.equal("answer" in security[1], false, "story projection has no outer-answer field");
    assert.doesNotMatch(JSON.stringify(security), /\b(?:51|43)\b/, "observed derived answers do not enter story output");

    const unknownColor = structuredClone(challenge);
    const colorRun = unknownColor.lines[1].runs.find((run) => /RED|ORANGE/.test(run.text));
    assert.ok(colorRun);
    colorRun.text = "ULTRAVIOLET ";
    assert.equal(securityPromptPresentation(unknownColor, "ja"), null);
    assert.equal(observedOrdinaryTurnPresentation(unknownColor, "ja"), null);
    const completed = structuredClone(challenge);
    completed.lines[1].runs[completed.lines[1].runs.length - 1] = { text: "51", classes: ["Style_input"], tag: "span" };
    assert.equal(securityPromptPresentation(completed, "ja"), null, "submitted outer answer is never projected");

    const rollingChallenge = structuredClone(challenge);
    rollingChallenge.lines = [...structuredClone(brief.lines.slice(0, -1)), ...rollingChallenge.lines];
    rollingChallenge.terminalLine = rollingChallenge.lines.length - 1;
    rollingChallenge.activeInput.line = rollingChallenge.terminalLine;
    const rollingBlocks = storyPresentation(rollingChallenge, "ja");
    assert.deepEqual(rollingBlocks?.map(({ kind }) => kind), ["command", "security-prompt"]);
    assert.equal(rollingBlocks?.[1].securityChallenge.color, security[1].securityChallenge.color);
    assert.equal(assignmentBriefPresentation(rollingChallenge, "ja"), null, "stale WAIT packet cannot supersede the latest ENTER turn");

    const projectedRoute = session.observations.map((observation) => ({
      role: observation.role ?? observation.command,
      blocks: storyPresentation(observation.presentation, "ja"),
    }));
    assert.ok(projectedRoute.every(({ blocks }) => blocks), "every approved route turn has a Japanese projection");
    const securityAnswer = projectedRoute.find(({ role }) => role === "security-answer").blocks;
    assert.equal(securityAnswer[0].text, session.observations.find(({ role }) => role === "security-answer").command, "numeric canonical input remains the English command echo");
    assert.equal(securityAnswer.find(({ canonicalText }) => canonicalText === "This simulation is based 10 years hence.").text, "このシミュレーションの時代設定は、10年後です。");
    assert.equal(securityAnswer.find(({ canonicalText }) => canonicalText === "Kennedy Park").text, "ケネディ公園");
    assert.equal(projectedRoute.find(({ role }) => role === "RECORD").blocks[1].text, "記録機能を起動しました。");
    assert.equal(projectedRoute.find(({ role }) => role === "RECORD OFF").blocks[1].text, "記録機能を停止しました。");
  }

  assert.match(shell, /block\.kind === "security-prompt"[\s\S]*securityChallenge\?\.color[\s\S]*securityChallenge\?\.innerNumber/);
  assert.match(shell, /assistedSecurity && securityChallenge[\s\S]*コード <strong>\{securityChallenge\.answer\}<\/strong> を送信/);
  assert.match(shell, /const assisted = interactionLevel !== "classic"/);
  assert.match(bridge, /inner\?\.setAttribute\("aria-hidden", "true"\)[\s\S]*inner\?\.setAttribute\("inert", ""\)/);
  assert.doesNotMatch(shell.slice(shell.indexOf('block.kind === "security-prompt"'), shell.indexOf(': block.kind === "command"')), /\.answer/);
});

test("recovers the canonical iframe for unsafe current observations and resets at RESTORE", async () => {
  const fixture = JSON.parse(await readFile(new URL("./fixtures/parchment-look-runtime-observed.json", import.meta.url), "utf8")).presentation;
  fixture.version = 3;
  fixture.lines.forEach((line, index) => { line.id = `look-${index}`; });
  const represented = reconcilePresentationHistory([], fixture);
  assert.equal(represented.representable, true);

  const unsupportedCharacterInput = structuredClone(fixture);
  unsupportedCharacterInput.activeInput.kind = "char";
  const recovery = reconcilePresentationHistory(represented.history, unsupportedCharacterInput);
  assert.equal(recovery.representable, false);
  assert.equal(recovery.history, represented.history, "unsafe observations retain only the disposable cache");

  const invalid = reconcilePresentationHistory(represented.history, null);
  assert.equal(invalid.representable, false);

  const restore = structuredClone(fixture);
  restore.lines.forEach((line, index) => { line.id = `restore-${index}`; });
  const commandLine = restore.lines.find((line) => /^>LOOK/i.test(line.text));
  commandLine.text = commandLine.text.replace(/LOOK/i, "RESTORE");
  commandLine.runs.at(-1).text = "RESTORE";
  const restored = reconcilePresentationHistory(represented.history, restore);
  assert.equal(restored.representable, true);
  assert.equal(restored.history.length, 1, "pre-restore display entries cannot survive the timeline boundary");
});

test("shows the structured opening only for the live terminal character prompt", async () => {
  const payload = JSON.parse(await readFile(new URL("./fixtures/parchment-opening-payload.json", import.meta.url), "utf8"));
  assert.ok(openingPresentation(payload.presentation, "ja"));

  const lineInput = structuredClone(payload.presentation);
  lineInput.activeInput.kind = "line";
  assert.equal(openingPresentation(lineInput, "ja"), null);

  const staleScrollback = structuredClone(payload.presentation);
  staleScrollback.lines.push({ text: "Infocom interactive fiction - a science fiction story", classes: ["BufferLine", "Style_normal_par"], runs: [], layout: staleScrollback.lines[0].layout });
  staleScrollback.terminalLine = staleScrollback.lines.length - 1;
  staleScrollback.activeInput = { kind: "line", line: staleScrollback.terminalLine, classes: ["Input", "LineInput"] };
  assert.equal(openingPresentation(staleScrollback, "ja"), null);

  const detachedInput = structuredClone(payload.presentation);
  detachedInput.activeInput.line = null;
  assert.equal(openingPresentation(detachedInput, "ja"), null);

  const liveBrowserSlice = structuredClone(payload.presentation);
  liveBrowserSlice.lines.shift();
  liveBrowserSlice.terminalLine -= 1;
  liveBrowserSlice.activeInput.line -= 1;
  liveBrowserSlice.lines.at(-1).text = "[Hit \nany \nkey \nto \ncontinue.]";
  const browserBlocks = openingPresentation(liveBrowserSlice, "ja");
  assert.deepEqual(browserBlocks?.map((block) => block.kind), ["spacer", "quote", "spacer", "prompt"]);
  assert.match(browserBlocks?.[3].text || "", /いずれかのキーを押して/);

  const unrecognized = structuredClone(payload.presentation);
  unrecognized.lines[2].text = "A different story opening";
  assert.equal(openingPresentation(unrecognized, "ja"), null);

  const groupedRuns = structuredClone(payload.presentation);
  groupedRuns.lines.splice(2, 3, {
    ...groupedRuns.lines[2],
    text: groupedRuns.lines.slice(2, 5).map((line) => line.text).join("\n"),
  });
  groupedRuns.terminalLine = 4;
  groupedRuns.activeInput.line = 4;
  assert.deepEqual(openingPresentation(groupedRuns, "ja")?.map((block) => block.kind), ["heading", "spacer", "quote", "spacer", "prompt"]);

});

test("presents the source-derived and runtime-observed initial LOOK tableaux", async () => {
  const initialFixture = JSON.parse(await readFile(new URL("./fixtures/parchment-initial-line-source-derived.json", import.meta.url), "utf8"));
  const lookFixture = JSON.parse(await readFile(new URL("./fixtures/parchment-look-source-derived.json", import.meta.url), "utf8"));
  const runtimeInitialFixture = JSON.parse(await readFile(new URL("./fixtures/parchment-initial-line-runtime-observed.json", import.meta.url), "utf8"));
  const runtimeLookFixture = JSON.parse(await readFile(new URL("./fixtures/parchment-look-runtime-observed.json", import.meta.url), "utf8"));
  assert.match(initialFixture.provenance, /Source-derived/);
  assert.match(initialFixture.provenance, /not runtime-observed/);
  assert.match(runtimeInitialFixture.provenance, /Runtime-observed with Playwright/);
  assert.match(runtimeLookFixture.provenance, /Runtime-observed with Playwright/);

  assert.equal(initialLineTurnPresentation(initialFixture.presentation, "ja"), null, "source-derived grouped lines are not treated as browser evidence");
  assert.equal(initialLineTurnPresentation(lookFixture.presentation, "ja"), null);
  assert.equal(initialLineTurnPresentation(initialFixture.presentation, "en"), null);

  const runtimeInitial = initialLineTurnPresentation(runtimeInitialFixture.presentation, "ja");
  assert.deepEqual(runtimeInitial?.map((block) => block.kind), ["prose", "spacer", "title", "prose", "prose", "prose", "prose", "spacer", "prose", "list", "prose", "spacer"]);
  assert.equal(runtimeInitial?.find((block) => block.kind === "list")?.items?.length, 6);
  assert.equal(runtimeInitial?.find((block) => block.kind === "title")?.canonicalText, "A Mind Forever Voyaging");
  assert.ok(runtimeInitial?.filter((block) => block.kind === "spacer").every((block) => block.sourceLines.length));
  const runtimeLook = initialLineTurnPresentation(runtimeLookFixture.presentation, "ja");
  assert.deepEqual(runtimeLook?.map((block) => block.kind), ["command", "prose", "list", "prose", "spacer"]);
  assert.equal(runtimeLook?.[0].text, "LOOK");
  const runtimeEcho = runtimeLookFixture.presentation.lines.find((line) => line.text === ">LOOK");
  assert.deepEqual(runtimeEcho?.runs.map((run) => run.text), [">", "LOOK"]);
  assert.deepEqual(runtimeEcho?.runs[1].classes, ["Style_input"]);

  const missingTitle = structuredClone(runtimeInitialFixture.presentation);
  missingTitle.lines.splice(2, 1);
  missingTitle.terminalLine -= 1;
  missingTitle.activeInput.line -= 1;
  const withoutTitle = initialLineTurnPresentation(missingTitle, "ja");
  assert.ok(withoutTitle);
  assert.equal(withoutTitle.some((block) => block.text === "A Mind Forever Voyaging"), false, "an unobserved release title is never synthesized");
  assert.equal(withoutTitle.some((block) => block.kind === "title"), false);

  const reorderedOutlets = structuredClone(runtimeInitialFixture.presentation);
  [reorderedOutlets.lines[9], reorderedOutlets.lines[10]] = [reorderedOutlets.lines[10], reorderedOutlets.lines[9]];
  const reorderedList = initialLineTurnPresentation(reorderedOutlets, "ja")?.find((block) => block.kind === "list");
  assert.deepEqual(reorderedList?.items?.slice(0, 2), ["屋上 (RCRO)", "PRISMプロジェクト管制センター (PPCC)"], "translations follow observed outlet identity, not array position");

  assert.deepEqual(
    localizeStoryLeaves("part1.initial.release", ["Infocom interactive fiction - a science fiction story", "An untranslated observed release leaf"], "ja"),
    ["Infocom インタラクティブ・フィクション ― SFストーリー", "An untranslated observed release leaf"],
  );

  const detached = structuredClone(initialFixture.presentation);
  detached.activeInput.line = null;
  assert.equal(initialLineTurnPresentation(detached, "ja"), null);
  const characterInput = structuredClone(initialFixture.presentation);
  characterInput.activeInput.kind = "char";
  assert.equal(initialLineTurnPresentation(characterInput, "ja"), null);

  const unknown = structuredClone(initialFixture.presentation);
  unknown.lines[2].text = "An unknown state";
  assert.equal(initialLineTurnPresentation(unknown, "ja"), null);
  const unsupported = structuredClone(lookFixture.presentation);
  unsupported.lines[4].text = ">INVENTORY";
  assert.equal(initialLineTurnPresentation(unsupported, "ja"), null);

  const stale = structuredClone(initialFixture.presentation);
  stale.lines.push({ ...stale.lines.at(-1), text: "A later unsupported state >" });
  stale.terminalLine = stale.lines.length - 1;
  stale.activeInput.line = stale.terminalLine;
  assert.equal(initialLineTurnPresentation(stale, "ja"), null);
});

test("falls back per stable content ID without treating unknown source as recognized", () => {
  const canonical = "Canonical English survives.";
  assert.equal(localizeStoryContent("part1.initial.communications", canonical, "en"), canonical);
  // Deliberately exercise a catalog miss at runtime: recognition and catalog
  // lookup are separate responsibilities, and canonical text wins on a miss.
  assert.equal(localizeStoryContent("part1.initial.catalog-gap", canonical, "ja"), canonical);
});

test("projects the runtime-observed PEOF office scene through exact leaf identity", async () => {
  const fixture = JSON.parse(await readFile(new URL("./fixtures/parchment-peof-runtime-observed.json", import.meta.url), "utf8"));
  assert.match(fixture.provenance, /Runtime-observed with Playwright against canonical Release 79/);
  const presentation = fixture.presentation;
  const blocks = observedOrdinaryTurnPresentation(presentation, "ja");

  assert.deepEqual(blocks?.map((block) => block.kind), ["command", "title", "prose", "prose", "spacer"]);
  assert.equal(blocks?.[0].text, "PEOF");
  assert.equal(blocks?.[0].canonicalText, "PEOF");
  assert.equal(blocks?.[1].canonicalText, "Dr. Perelman's Office");
  assert.equal(blocks?.[1].text, "ペレルマン博士のオフィス");
  assert.match(blocks?.[2].text ?? "", /エイブラハム・ペレルマン博士/);
  assert.equal(blocks?.[3].text, "ペレルマン博士は机に向かい、仕事をしている。");
  assert.equal(blocks?.[4].sourceLines[0], presentation.terminalLine - 1);
  assert.equal(observedOrdinaryTurnPresentation(presentation, "en"), null);

  const unrelatedTurn = structuredClone(presentation);
  const commandLine = unrelatedTurn.lines.find((line) => /^>PEOF/i.test(line.text));
  commandLine.text = commandLine.text.replace(/PEOF/i, "SCORE");
  commandLine.runs.at(-1).text = "SCORE";
  assert.equal(
    observedOrdinaryTurnPresentation(unrelatedTurn, "ja"),
    null,
    "PEOF leaves do not acquire translations or title semantics outside the observed command context",
  );

  const untranslated = structuredClone(presentation);
  untranslated.lines[presentation.terminalLine - 2].text = "An adjacent untranslated canonical leaf.";
  untranslated.lines[presentation.terminalLine - 2].runs[0].text = "An adjacent untranslated canonical leaf.";
  const fallbackBlocks = observedOrdinaryTurnPresentation(untranslated, "ja");
  assert.equal(fallbackBlocks?.[3].text, "An adjacent untranslated canonical leaf.");
  assert.equal(fallbackBlocks?.[3].canonicalText, "An adjacent untranslated canonical leaf.");
});
// Catch dropped/reordered canonical sends, reused echoes, recording-window drift,
// or ordinary projection that collapses the newly observed church line structure.
test("retains two fresh church routes after all 67 accepted submissions", async () => {
  const path = new URL("./fixtures/parchment-church-runtime-observed.json", import.meta.url);
  await assert.doesNotReject(access(path), "church runtime evidence must be captured before route adoption");
  const f = JSON.parse(await readFile(path, "utf8"));
  const previous = JSON.parse(await readFile(new URL("./fixtures/parchment-power-station-runtime-observed.json", import.meta.url), "utf8"));
  const aliases = { east: "E", west: "W", north: "N", south: "S" };
  const canonical = (command) => aliases[command.toLowerCase()] ?? command.toUpperCase();
  const normalize = (commands) => commands.map((command, i) => i === 6 ? "<observed decoder answer>" : canonical(command));
  const route = ["NE", "E", "E", "N", "W", "RECORD", "CHURCH ELDER, HELLO", "RECORD OFF", "LOOK", "E", "S", "W", "W", "SW"];
  assert.deepEqual(f.churchPath, route);
  assert.deepEqual(f.churchLocations, ["Main & Kennedy", "Main & River", "Main & Church", "Church Entrance", "St. Michael's", "St. Michael's", "St. Michael's", "St. Michael's", "St. Michael's", "Church Entrance", "Main & Church", "Main & River", "Main & Kennedy", "Kennedy Park"]);
  assert.deepEqual(f.churchRoomIds, ["MAIN-AND-KENNEDY", "MAIN-AND-RIVER", "MAIN-AND-CHURCH", "CHURCH-ENTRANCE", "ST-MICHAELS", "ST-MICHAELS", "ST-MICHAELS", "ST-MICHAELS", "ST-MICHAELS", "CHURCH-ENTRANCE", "MAIN-AND-CHURCH", "MAIN-AND-RIVER", "MAIN-AND-KENNEDY", "KENNEDY-PARK"]);
  const presence = "You suddenly notice a church elder, pacing around at the other end of the building.";
  const conversation = "You have a brief chat with the church elder, who smiles and comments on how happy he is about the recent increase in church attendance, which he attributes to an improving national moral climate. Suddenly he glances at his watch, mumbles a polite parting message, and hurries away.";
  const minutes = (time) => {
    const [, hour, minute, suffix] = time.match(/^(\d+):(\d+)(am|pm)$/);
    return Number(hour) % 12 * 60 + Number(minute) + (suffix === "pm" ? 720 : 0);
  };
  assert.equal(f.canonicalSha256, "14e2fd1872c9487e2ca51a7975590358f5ca42a4b439abc39c60b6653511216d");
  assert.equal(f.sessions.length, 2);
  for (const s of f.sessions) {
    assert.equal(s.harnessFailure, undefined);
    assert.equal(s.routeFailure, undefined);
    assert.equal(s.submittedCommands.length, 81);
    assert.deepEqual(normalize(s.submittedCommands.slice(0, 67)), normalize(previous.sessions[0].submittedCommands));
    assert.deepEqual(s.submittedCommands.slice(67).map(canonical), route);
    assert.deepEqual(s.bridgeCommands, [" ", ...s.submittedCommands]);
    assert.equal(s.startup.before.presentation.activeInput.kind, "char");
    assert.equal(s.startup.after.activeInput.kind, "line");
    assert.equal(s.startup.nextInputId, s.submissions[0].submittedInputId);
    assert.equal(s.submissions.length, 81);
    for (const [i, input] of s.submissions.entries()) {
      assert.equal(input.command, s.submittedCommands[i]);
      assert.equal(input.echo.id, input.submittedInputId);
      assert.notEqual(input.nextInputId, input.submittedInputId);
      if (i) assert.equal(input.submittedInputId, s.submissions[i - 1].nextInputId);
      if (input.role === "security-answer") assert.ok(input.echo.runs.some((run) => run.classes.includes("Style_input") && run.text === input.command));
      else assert.equal(input.echo.text.toUpperCase(), `>${input.command.toUpperCase()}`);
    }
    assert.deepEqual(s.observations.slice(0, 66).map(({status}) => [status.location, status.mode]), previous.sessions[0].observations.map(({status}) => [status.location, status.mode]));
    assert.equal(s.observations.length, 80);
    const turns = s.observations.slice(66);
    assert.deepEqual(turns.map(({status})=>status.location), f.churchLocations);
    assert.deepEqual(turns.map(({status})=>status.mode), route.map((_, i)=>[5,6].includes(i)?"Simulation Mode (recording)":"Simulation Mode"));
    for (const [i, turn] of s.observations.entries()) {
      const p=turn.presentation;
      assert.equal(p.version, 3);
      assert.equal(p.lines[0].id, turn.submittedInputId);
      assert.equal(p.terminalLine, p.lines.length-1);
      assert.equal(p.activeInput.kind, "line");
      assert.equal(p.lines[p.activeInput.line].id, turn.nextInputId);
      if (i) assert.equal(turn.submittedInputId, s.observations[i-1].nextInputId);
      assert.match(turn.statusText, /Time:\s+\d+:\d+(?:am|pm)/);
      assert.doesNotMatch(p.lines.map(({text})=>text).join("\n"), /Record buffer full|Auto-deactivation|not currently active/i);
      assert.equal(reconcilePresentationHistory([],p).representable,true);
    }
    assert.ok(turns[4].presentation.lines.some(({ text }) => text === presence));
    assert.equal(turns[6].presentation.lines[1].text, conversation);
    assert.equal(minutes(turns[6].status.time) - minutes(turns[5].status.time), 8);
    assert.equal(turns[5].presentation.lines[1].text,"Record feature activated.");
    assert.match(turns[6].presentation.lines.map(({text})=>text).join("\n"), /brief chat.*church (?:official|elder)/i);
    assert.equal(turns[7].presentation.lines[1].text,"Record feature deactivated.");
    assert.doesNotMatch(turns[8].presentation.lines.map(({text})=>text).join("\n"), /church (?:official|elder)/i);
    assert.equal(turns.at(-1).status.location,"Kennedy Park");
    assert.deepEqual(s.warnings.map(({texts})=>texts),[["WARNING: Record buffer is now half-full."]]);
    assert.equal(s.warnings[0].turnId,s.observations[32].turnId);
    for (const turn of turns) {
      const raw=turn.presentation.lines.slice(1,-1);
      for(const line of turn.presentation.lines) assert.equal(line.runs.map(({text})=>text).join(""),line.text);
      const english=projectPresentationHistory(reconcilePresentationHistory([],turn.presentation).history,"en")[0].blocks;
      assert.equal(english.slice(1).map(({text})=>text).join("\n"),raw.map(({text})=>text.trim()).filter(Boolean).join("\n"));
      // Controlled structural probe, never runtime evidence or approved copy.
      const probe=structuredClone(turn.presentation);
      probe.lines.splice(-1,0,{...structuredClone(probe.lines[1]),id:"controlled-approved-anchor",text:"Kennedy Park",runs:[{text:"Kennedy Park",classes:["Style_normal"],tag:"span"}]});
      probe.terminalLine++; probe.activeInput.line++;
      const blocks=observedOrdinaryTurnPresentation(probe,"ja");
      assert.ok(blocks);
      const preserved=blocks.slice(1,-1);
      assert.deepEqual(preserved.map((b)=>b.canonicalText??b.text),raw.map(({text})=>text.trim()));
      assert.deepEqual(preserved.map(({sourceLines})=>sourceLines),raw.map((_,i)=>[i+1]));
      assert.deepEqual(preserved.filter(({kind})=>kind==="spacer").map(({sourceLines})=>sourceLines),raw.flatMap(({text},i)=>text.trim()?[]:[[i+1]]));
    }
    assert.deepEqual(s.surfaceAudit.map(({ phase }) => phase), ["before-church", "outbound-0", "outbound-1", "outbound-2", "entrance", "actor-present-off", "actor-present-recording", "conversation-departure", "explicit-off", "after-departure-look", "returned-park"]);
    for(const audit of s.surfaceAudit) {
      assert.equal(audit.inputBefore,audit.inputAfter);
      assert.deepEqual(audit.samples.map(({locale,mode})=>[locale,mode]),["English","日本語"].flatMap(locale=>["classic","guided","actions"].map(mode=>[locale,mode])));
      for (const sample of audit.samples) {
        assert.equal(sample.inputAfter, audit.inputBefore);
        if (sample.mode === "classic") {
          assert.equal(sample.mapButtonVisible, false);
          assert.equal(sample.compass.length, 0);
          assert.equal(sample.sceneActions.length, 0);
          assert.equal(sample.companionSceneActions.length, 0);
          continue;
        }
        assert.match(sample.map, /St\. Michael's Church/);
        const present = ["actor-present-off", "actor-present-recording"].includes(audit.phase);
        const departed = ["conversation-departure", "explicit-off", "after-departure-look", "returned-park"].includes(audit.phase);
        for (const surface of [sample.sceneActions, sample.companionSceneActions]) {
          const aria = surface.map(({ aria }) => aria).join("\n");
          if (present) {
            assert.match(aria, /church elder/);
            assert.match(aria, /Talk/);
            assert.ok(surface.flatMap(({ leaves }) => leaves).some(({ text, lang }) => text === "church elder" && lang === "en"));
          }
          if (departed) assert.doesNotMatch(aria, /church elder|button "Talk"/);
        }
        if (present && sample.mode === "guided") {
          assert.ok(sample.sceneDrafts.some(({ command }) => command === "church elder, hello"));
          assert.ok(sample.companionDrafts.some(({ command }) => command === "church elder, hello"));
        }
        assert.match(sample.map, departed ? /6 of 9 recorded|9件中6件を録画/ : /5 of 9 recorded|9件中5件を録画/);
        if (["actor-present-off", "actor-present-recording", "conversation-departure", "explicit-off", "after-departure-look"].includes(audit.phase)) {
          const church = sample.mapSurface.flatMap(({ buttons }) => buttons).find(({ ariaLabel }) => ariaLabel?.startsWith("St. Michael's Church"));
          assert.equal(church.ariaLabel, "St. Michael's Church, current location");
          assert.ok(sample.location.flatMap(({ leaves }) => leaves).some(({ text, lang }) => text === "St. Michael's" && lang === "en"));
        }
      }
    }
  }
  const stableCounts = [1, 3, 2, 2, 3, 1, 1, 1, 2, 1, 1, 1, 1, 1];
  const optional = f.sessions.flatMap((session) => session.observations.slice(66).flatMap((turn, i) =>
    turn.presentation.lines.slice(1, -1).map(({ text }) => text).filter((text) => text.trim())
      .slice(stableCounts[i]).map((text) => [session.id, i + 66, text])));
  assert.deepEqual(optional, [
    [1, 68, "You are startled as a taxi horn blares nearby."],
    [1, 75, "Across the street, two policemen are frisking a youth. As you watch, they usher the youth into a waiting car and fly off."],
    [1, 78, "The ground shakes as a huge truck rumbles down the street."],
    [2, 68, "A skycopter drones by far overhead and disappears into the distance."],
  ], "retain optional output verbatim at its observed session and turn");
});

test("projects church copy only for its observed room and preserves every raw leaf boundary", async () => {
  const fixture = JSON.parse(await readFile(new URL("./fixtures/parchment-church-runtime-observed.json", import.meta.url), "utf8"));
  const packet = await readFile(new URL("../docs/church-copy-packet.md", import.meta.url), "utf8");
  const approved = new Map(packet.split("\n").filter((line) => /^\| (?:H|D|P|T|R)\d;/.test(line)).map((line) => {
    const cells = line.split("|");
    return [cells[2].trim().slice(1, -1), { text: cells[3].trim().slice(1, -1), kind: cells[1].includes("`title`") ? "title" : "prose", fresh: !cells[1].trim().startsWith("R") }];
  }));
  assert.equal(approved.size, 15);
  for (const session of fixture.sessions) for (const turn of session.observations.slice(66)) {
    const p = turn.presentation;
    const scoped = reconcilePresentationHistory([], p, { church2041: turn.roomId }).history;
    const blocks = projectPresentationHistory(scoped, "ja")[0].blocks;
    const raw = p.lines.slice(1, -1);
    assert.deepEqual(blocks.slice(1).map(({ text }) => text), raw.map(({ text }) => approved.get(text)?.text ?? text.trim()), turn.command);
    assert.deepEqual(blocks.slice(1).map(({ sourceLines }) => sourceLines), raw.map((_, i) => [i + 1]));
    for (const [i, line] of raw.entries()) {
      if (approved.has(line.text)) assert.equal(blocks[i + 1].kind, approved.get(line.text).kind);
      else if (!line.text.trim()) assert.equal(blocks[i + 1].kind, "spacer");
      else assert.equal(blocks[i + 1].canonicalText ?? blocks[i + 1].text, line.text);
      if (approved.get(line.text)?.fresh) {
        assert.equal(observedStoryLeafTranslation(line.text, "ja", "UNAPPROVED COMMAND"), undefined);
        assert.equal(observedStoryLeafTranslation(`${line.text} An unknown variant.`, "ja", turn.command), undefined);
      }
    }
    for (const room of [undefined, "FIRST-METHODIST-CHURCH", "UNKNOWN", turn.roomId === "ST-MICHAELS" ? "CHURCH-ENTRANCE" : "ST-MICHAELS"]) {
      const unknown = projectPresentationHistory(reconcilePresentationHistory([], p, { church2041: room }).history, "ja")[0].blocks;
      for (const line of raw.filter(({ text }) => approved.get(text)?.fresh)) {
        assert.equal(unknown.find(({ canonicalText }) => canonicalText === line.text)?.text, line.text);
      }
    }
  }
});

test("retains church observation scope after movement, locale switching and recovery", async () => {
  const f = JSON.parse(await readFile(new URL("./fixtures/parchment-church-runtime-observed.json", import.meta.url), "utf8"));
  const p = f.sessions[0].observations[72].presentation;
  const accepted = reconcilePresentationHistory([], p, { church2041: "ST-MICHAELS" }).history;
  const later = structuredClone(p); later.lines.at(-1).id = "church-later-year";
  const combined = reconcilePresentationHistory(accepted, later).history;
  const ja = projectPresentationHistory(combined, "ja");
  assert.match(ja[0].blocks[1].text, /教会の長老/);
  assert.equal(ja[1].blocks[1].text, p.lines[1].text);
  assert.equal(projectPresentationHistory(combined, "en")[0].blocks[1].text, p.lines[1].text);
  assert.deepEqual(projectPresentationHistory(combined, "ja"), ja);
  assert.deepEqual(projectPresentationHistory(reconcilePresentationHistory(combined, null).history, "ja"), ja);
  const restored = structuredClone(later); restored.lines[0].text = ">RESTORE"; restored.lines.at(-1).id = "church-restored";
  const history = reconcilePresentationHistory(combined, restored).history;
  assert.equal(history.length, 1);
  assert.equal(history[0].church2041, undefined);
  assert.doesNotMatch(projectPresentationHistory(history, "ja")[0].blocks.map(({ text }) => text).join("\n"), /教会の長老/);
  const restarted = reconcilePresentationHistory(combined, f.sessions[0].startup.before.presentation, { openingRestart: true }).history;
  assert.equal(restarted.length, 1);
  assert.equal(restarted[0].church2041, undefined);
});

test("limits church names and Talk copy to the approved identities", async () => {
  for (const [en, ja] of [["Main & River", "メイン通りとリバー通り"], ["Main & Church", "メイン通りとチャーチ通り"], ["Church Entrance", "教会入口"], ["St. Michael's", "聖ミカエル教会"]]) {
    assert.equal(localizeSimulationPlace("ja", en), ja);
    assert.equal(localizeSimulationPlace("en", en), en);
    assert.equal(localizeSimulationPlace("ja", `${en} annex`), `${en} annex`);
  }
  assert.equal(localizeSimulationPlace("ja", "Vacant Lot"), "Vacant Lot");
  assert.equal(localizeSimulationMapLabel("ja", "church", "St. Michael's Church"), "聖ミカエル教会");
  assert.equal(localizeSimulationMapLabel("ja", "movie", "Cinema"), "映画館");
  assert.equal(localizeSceneObjectName("ja", "ST-MICHAELS", "CHURCH-OFFICIAL", "church elder"), "教会の長老");
  assert.equal(localizeSceneActionLabel("ja", "ST-MICHAELS", "CHURCH-OFFICIAL", "talk", "Talk"), "話す");
  for (const room of ["FIRST-METHODIST-CHURCH", "UNKNOWN", undefined]) {
    assert.equal(localizeSceneObjectName("ja", room, "CHURCH-OFFICIAL", "church elder"), "church elder");
    assert.equal(sceneActionsLocale("ja", room, true), "en");
  }
  assert.equal(localizeSceneObjectName("ja", "ST-MICHAELS", "CHURCH-OBJECT", "church"), "church");
  assert.equal(localizeSceneActionLabel("ja", "ST-MICHAELS", "CHURCH-OBJECT", "examine", "Examine"), "Examine");
  assert.equal(sceneActionsLocale("ja", "ST-MICHAELS", false), "en");
  assert.equal(sceneActionsLocale("ja", "ST-MICHAELS", true), "ja");
});

test("requires current-visit church presence and distinguishes conversation from time departure", async () => {
  const { createChurchElderState, observeChurchElder, CHURCH_ELDER_PRESENCE, CHURCH_ELDER_CONVERSATION } = await import("../app/church-elder.ts");
  const valid = { eligible: true, roomId: "ST-MICHAELS", inputKind: "line", acceptsInput: true, hasStatus: true, turnId: "arrival", command: "W", response: CHURCH_ELDER_PRESENCE };
  const fresh = createChurchElderState();
  const present = observeChurchElder(fresh, valid);
  assert.equal(present.present, true);
  assert.equal(present.completed, false);
  assert.equal(observeChurchElder(present, { ...valid, turnId: "record", command: "RECORD", response: "Record feature activated." }).present, true);
  const timed = observeChurchElder(present, { ...valid, turnId: "timed", response: "The church official wanders off." });
  assert.equal(timed.present, false);
  assert.equal(timed.completed, false);
  assert.equal(observeChurchElder(timed, valid).present, false, "old arrival is consumed, not new presence");
  assert.equal(observeChurchElder(timed, { ...valid, turnId: "new-visit" }).present, true, "a genuinely new presence may establish another visit before conversation");
  const talked = observeChurchElder(present, { ...valid, turnId: "chat", command: "CHURCH ELDER, HELLO", response: CHURCH_ELDER_CONVERSATION });
  assert.equal(talked.present, false);
  assert.equal(talked.completed, true);
  for (const turnId of ["arrival", "revisit", "rolling-window", "locale"]) assert.equal(observeChurchElder(talked, { ...valid, turnId }).present, false);
  assert.equal(observeChurchElder(createChurchElderState(), valid).present, true, "fresh session resets old completion and reused IDs");
});

test("fails closed on missing church reports, other rooms, unknown scope and non-line input", async () => {
  const { createChurchElderState, observeChurchElder, CHURCH_ELDER_PRESENCE } = await import("../app/church-elder.ts");
  const valid = { eligible: true, roomId: "ST-MICHAELS", inputKind: "line", acceptsInput: true, hasStatus: true, turnId: "arrival", command: "W", response: CHURCH_ELDER_PRESENCE };
  for (const invalid of [{ eligible: false }, { roomId: "FIRST-METHODIST-CHURCH" }, { roomId: "UNKNOWN" }, { roomId: null }, { inputKind: "char" }, { inputKind: undefined }, { acceptsInput: undefined }, { hasStatus: false }, { turnId: undefined }]) {
    const present = observeChurchElder(createChurchElderState(), valid);
    const hidden = observeChurchElder(present, { ...valid, ...invalid });
    assert.equal(hidden.present, false, JSON.stringify(invalid));
    assert.equal(observeChurchElder(hidden, valid).present, false, "a missing/foreign report cannot recycle the previous visit");
  }
  const present = observeChurchElder(createChurchElderState(), valid);
  assert.equal(observeChurchElder(present, { ...valid, acceptsInput: false }).present, true, "busy preserves evidence but UI disables submission");
  assert.equal(observeChurchElder(present, { ...valid, command: "LOOK", turnId: "absent-look", response: "St. Michael's\nThe way out is to the east." }).present, false);
  assert.equal(observeChurchElder(createChurchElderState(), { ...valid, response: "A government official is waiting here." }).present, false);
});

test("requires a complete stable input report for church presence identity", async () => {
  const { churchEchoId } = await import("../app/church-elder.ts");
  const fixture = JSON.parse(await readFile(new URL("./fixtures/parchment-church-runtime-observed.json", import.meta.url), "utf8"));
  const arrival = fixture.sessions[0].observations[70].presentation;
  assert.equal(churchEchoId(arrival), arrival.lines[0].id);
  for (const change of [
    { activeInput: null },
    { activeInput: { ...arrival.activeInput, kind: "char" } },
    { activeInput: { ...arrival.activeInput, line: null } },
    { activeInput: { ...arrival.activeInput, classes: [] } },
    { lines: arrival.lines.map((line, index) => index === arrival.terminalLine ? { ...line, text: "No prompt here" } : line) },
    { lines: arrival.lines.map((line, index) => index === arrival.terminalLine ? { ...line, id: arrival.lines[0].id } : line) },
    { terminalLine: arrival.terminalLine - 1 },
    { lines: arrival.lines.map((line, index) => index === arrival.terminalLine ? { ...line, id: undefined } : line) },
  ]) assert.equal(churchEchoId({ ...arrival, ...change }), undefined);
  assert.equal(churchEchoId(null), undefined);
});


test("uses exact church response leaves as actor evidence", async () => {
  const { createChurchElderState, observeChurchElder, CHURCH_ELDER_PRESENCE, CHURCH_ELDER_CONVERSATION } = await import("../app/church-elder.ts");
  const valid = { eligible: true, roomId: "ST-MICHAELS", inputKind: "line", acceptsInput: true, hasStatus: true, turnId: "arrival", command: "W", response: CHURCH_ELDER_PRESENCE };
  for (const response of [`Someone quotes: "${CHURCH_ELDER_PRESENCE}"`, `${CHURCH_ELDER_PRESENCE} This is an unobserved variant.`]) {
    assert.equal(observeChurchElder(createChurchElderState(), { ...valid, response }).present, false);
  }
  const present = observeChurchElder(createChurchElderState(), valid);
  for (const response of [`Someone quotes: "${CHURCH_ELDER_CONVERSATION}"`, `${CHURCH_ELDER_CONVERSATION} This is an unobserved variant.`, 'Someone quotes: "The church official wanders off."']) {
    const unchanged = observeChurchElder(present, { ...valid, turnId: "variant", command: "WAIT", response });
    assert.equal(unchanged.completed, false);
    assert.equal(unchanged.present, true);
  }
  assert.equal(observeChurchElder(createChurchElderState(), { ...valid, response: `St. Michael's\n  ${CHURCH_ELDER_PRESENCE}  \n \n>` }).present, true);
});

// Catch a lost prefix recording window, stale echo, premature movie success,
// and a projector that collapses the in-turn theatre heading or blank lines.
test("retains cinema capacity failures after the complete 81-command church prefix", async () => {
  const path = new URL("./fixtures/parchment-cinema-runtime-failure.json", import.meta.url);
  await assert.doesNotReject(access(path), "preserve the stopped cinema attempts before classifying their outcome");
  const f = JSON.parse(await readFile(path, "utf8"));
  const church = JSON.parse(await readFile(new URL("./fixtures/parchment-church-runtime-observed.json", import.meta.url), "utf8"));
  const aliases = { east: "E", west: "W", north: "N", south: "S", northeast: "NE", northwest: "NW", southeast: "SE", southwest: "SW" };
  const canonical = (command) => aliases[command.toLowerCase()] ?? command.toUpperCase();
  const normalize = (commands) => commands.map((command, i) => i === 6 ? "<observed decoder answer>" : canonical(command));
  const route = ["NE", "N", "NE", "E", "NW", "BUY TICKET", "RECORD", "IN", "RECORD OFF", "LOOK", "SE", "W", "SW", "S", "SW"];
  const locations = ["Main & Kennedy", "Centre & Kennedy", "Bodanski Square", "Museum Entrance", "Cinema", "Cinema", "Cinema", "Cinema", "Cinema", "Cinema", "Museum Entrance", "Bodanski Square", "Centre & Kennedy", "Main & Kennedy", "Kennedy Park"];
  const rooms = ["MAIN-AND-KENNEDY", "CENTRE-AND-KENNEDY", "BODANSKI-SQUARE", "MUSEUM-ENTRANCE", "CINEMA", "CINEMA", "CINEMA", "CINEMA", "CINEMA", "CINEMA", "MUSEUM-ENTRANCE", "BODANSKI-SQUARE", "CENTRE-AND-KENNEDY", "MAIN-AND-KENNEDY", "KENNEDY-PARK"];
  const minutes = (time) => {
    const [, h, m, suffix] = time.match(/^(\d+):(\d+)(am|pm)$/);
    return Number(h) % 12 * 60 + Number(m) + (suffix === "pm" ? 720 : 0);
  };
  assert.equal(f.canonicalSha256, "14e2fd1872c9487e2ca51a7975590358f5ca42a4b439abc39c60b6653511216d");
  assert.deepEqual(f.cinemaPath, route);
  assert.equal(f.sessions.length, 2);
  for (const s of [...f.sessions, f.noTicketProbe]) {
    assert.equal(s.harnessFailure, undefined);
    if (s.kind === "full") assert.match(s.routeFailure.message, /Recording capacity|Cinema step 7/);
    else assert.equal(s.routeFailure, undefined);
    assert.deepEqual(s.bridgeCommands, [" ", ...s.submittedCommands]);
    assert.equal(s.startup.before.presentation.activeInput.kind, "char");
    assert.equal(s.startup.after.activeInput.kind, "line");
    assert.equal(s.startup.nextInputId, s.submissions[0].submittedInputId);
    assert.equal(s.submissions.length, s.submittedCommands.length);
    for (const [i, input] of s.submissions.entries()) {
      assert.equal(input.command, s.submittedCommands[i]);
      assert.equal(input.inputKind, "line");
      assert.equal(input.echo.id, input.submittedInputId);
      assert.notEqual(input.nextInputId, input.submittedInputId);
      if (i) assert.equal(input.submittedInputId, s.submissions[i - 1].nextInputId);
      if (input.role === "security-answer") assert.ok(input.echo.runs.some((run) => run.classes.includes("Style_input") && run.text === input.command));
      else assert.equal(input.echo.text.toUpperCase(), `>${input.command.toUpperCase()}`);
    }
    for (const [i, turn] of s.observations.entries()) {
      const p = turn.presentation;
      assert.equal(p.version, 3);
      assert.equal(p.lines[0].id, turn.submittedInputId);
      assert.equal(p.terminalLine, p.lines.length - 1);
      assert.equal(p.activeInput.kind, "line");
      assert.equal(p.lines[p.activeInput.line].id, turn.nextInputId);
      if (i) assert.equal(turn.submittedInputId, s.observations[i - 1].nextInputId);
      assert.equal(reconcilePresentationHistory([], p).representable, true);
      if (i !== 87) assert.doesNotMatch(p.lines.map(({ text }) => text).join("\n"), /Record buffer full|Auto-deactivation|not currently active/i);
    }
  }
  assert.equal(f.outcome, "stopped-record-buffer-full");
  for (const s of f.sessions) {
    assert.equal(s.submittedCommands.length, 89);
    assert.equal(s.observations.length, 88); // decoder exchange combined, never an invented echo
    assert.deepEqual(normalize(s.submittedCommands.slice(0, 81)), normalize(church.sessions[0].submittedCommands));
    assert.deepEqual(s.observations.slice(0, 80).map(({ status }) => [status.location, status.mode]), church.sessions[0].observations.map(({ status }) => [status.location, status.mode]));
    // Both accepted church sessions independently contain these stable leaves.
    // Decoder text is runtime-derived and is verified through input runs above.
    for (let i = 0; i < 80; i++) {
      if (i === 5 || i === 40) continue; // decoder and clock-dependent Rockvil Centre crowd prose
      const accepted = church.sessions.map((session) => session.observations[i].presentation.lines.slice(1, -1).map(({ text }) => text).filter((text) => text.trim()));
      const stable = accepted[0].filter((text) => accepted[1].includes(text));
      const actual = s.observations[i].presentation.lines.slice(1, -1).map(({ text }) => text);
      let cursor = 0;
      for (const text of stable) {
        const found = actual.indexOf(text, cursor);
        assert.ok(found >= cursor, `accepted prefix leaf missing at turn ${i}: ${text}`);
        cursor = found + 1;
      }
    }
    assert.deepEqual(s.submittedCommands.slice(81).map(canonical), route.slice(0, 8));
    const turns = s.observations.slice(80);
    assert.deepEqual(turns.map(({ status }) => status.location), locations.slice(0, 8));
    // The initial detector stopped inside submit before annotating the last
    // turn. Its raw location still independently proves CINEMA.
    assert.deepEqual(turns.slice(0, 7).map(({ roomId }) => roomId), rooms.slice(0, 7));
    assert.ok(turns[7].roomId === undefined || turns[7].roomId === "CINEMA");
    assert.deepEqual(turns.map(({ status }) => status.mode), route.slice(0, 8).map((_, i) => i === 6 ? "Simulation Mode (recording)" : "Simulation Mode"));
    const text = (i) => turns[i].presentation.lines.map(({ text }) => text).join("\n");
    assert.equal(turns[5].presentation.lines[1].text, 'You insert your card into the ticket seller. A readout flashes "NEW BALANCE: $554" and a ticket pops out into your hands.');
    assert.match(s.observations[33].presentation.lines[1].text, /new balance is \$569/);
    assert.match(text(6), /Record feature activated\./);
    assert.match(text(7), /The usher takes your ticket/);
    assert.match(text(7), /Movie Theatre/);
    assert.match(text(7), /Upbeat Patrol II/);
    assert.match(text(7), /fifteen minutes.*lobby/s);
    assert.equal(minutes(turns[7].status.time) - minutes(turns[6].status.time), 15);
    assert.equal(turns[7].presentation.lines[6].text, "WARNING: Record buffer full. Auto-deactivation of record feature.");
    assert.deepEqual(turns[7].presentation.lines.map(({ text }) => text.trim()), [
      `>${turns[7].command}`, "The usher takes your ticket and you step into the darkened theatre and find an empty seat.", "", "Movie Theatre",
      'You begin watching "Upbeat Patrol II," which is funny and fast-moving like the prequel, but seems to lack some of the originality and freshness. The soundtrack, locations, and special effects are all top notch. After about fifteen minutes, you decide you\'ve seen enough, and head out to the lobby.',
      "", "WARNING: Record buffer full. Auto-deactivation of record feature.", "", ">",
    ]);
    assert.equal(turns[7].presentation.lines[3].runs[0].classes.includes("Style_normal"), true);
    assert.equal(turns.at(-1).status.location, "Cinema");
    assert.deepEqual(s.warnings.map(({ texts }) => texts), [["WARNING: Record buffer is now half-full."], ["WARNING: Record buffer full. Auto-deactivation of record feature."]]);
    assert.equal(s.warnings[1].turnId, turns[7].turnId);
    assert.equal(s.warnings[0].turnId, s.observations[32].turnId);
    for (const turn of turns) {
      const raw = turn.presentation.lines.slice(1, -1);
      for (const line of turn.presentation.lines) assert.equal(line.runs.map(({ text }) => text).join(""), line.text);
      const english = projectPresentationHistory(reconcilePresentationHistory([], turn.presentation).history, "en")[0].blocks;
      assert.equal(english.slice(1).map(({ text }) => text).join("\n"), raw.map(({ text }) => text.trim()).filter(Boolean).join("\n"));
      // Controlled approved anchor activates the EXISTING ordinary projector.
      // This is a shape probe, never an observed movie translation.
      const probe = structuredClone(turn.presentation);
      probe.lines.splice(-1, 0, { ...structuredClone(probe.lines[1]), id: "controlled-approved-anchor", text: "Kennedy Park", runs: [{ text: "Kennedy Park", classes: ["Style_normal"], tag: "span" }] });
      probe.terminalLine++; probe.activeInput.line++;
      const blocks = observedOrdinaryTurnPresentation(probe, "ja");
      assert.ok(blocks);
      assert.deepEqual(blocks.slice(1, -1).map((b) => b.canonicalText ?? b.text), raw.map(({ text }) => text.trim()));
      assert.deepEqual(blocks.slice(1, -1).map(({ sourceLines }) => sourceLines), raw.map((_, i) => [i + 1]));
      assert.deepEqual(blocks.slice(1, -1).filter(({ kind }) => kind === "spacer").map(({ sourceLines }) => sourceLines), raw.flatMap(({ text }, i) => text.trim() ? [] : [[i + 1]]));
    }
    assert.deepEqual(s.surfaceAudit.slice(0, 8).map(({ phase }) => phase), ["before-cinema", "outbound-0", "outbound-1", "outbound-2", "museum-entrance", "cinema-before-ticket", "ticket-purchased", "recording-before-movie"]);
    for (const audit of s.surfaceAudit) {
      assert.equal(audit.inputBefore, audit.inputAfter);
      assert.equal(audit.samples.length, 6);
      for (const sample of audit.samples) {
        assert.equal(sample.inputAfter, audit.inputBefore);
        const scene = [...sample.sceneActions, ...sample.companionSceneActions].map(({ aria }) => aria).join("\n");
        if (sample.mode === "classic") assert.equal(scene, "");
        for (const draft of [...(sample.sceneDrafts ?? []), ...sample.companionDrafts]) assert.ok(!["BUY TICKET", "IN"].includes(canonical(draft.command)));
        if (["cinema-before-ticket", "ticket-purchased", "recording-before-movie", "stopped-after-movie"].includes(audit.phase)) {
          assert.doesNotMatch(scene, /button "(?:Enter|IN)"/);
          if (audit.phase !== "stopped-after-movie") assert.doesNotMatch(scene, /button "(?:Buy|BUY TICKET)"/);
          assert.ok(sample.location.flatMap(({ leaves }) => leaves).some(({ text, lang }) => text === "Cinema" && lang === "en"));
          assert.doesNotMatch(sample.compass.map(({ aria }) => aria).join("\n"), /button "IN/);
          if (sample.mode !== "classic") assert.ok(sample.mapSurface.flatMap(({ buttons }) => buttons).some(({ ariaLabel }) => ariaLabel === "Cinema, fieldwork destination, current location"));
        }
      }
    }
  }
  assert.ok(f.sessions[0].observations.slice(80, 87).every(({ submissionMethod }) => submissionMethod === "canonical command form"));
  assert.ok(f.sessions[1].observations.slice(80).some(({ submissionMethod }) => submissionMethod.includes("Guided map route")));
  assert.ok(f.sessions[1].observations.slice(80).some(({ submissionMethod }) => submissionMethod.includes("Guided companion exit")));
  assert.equal(f.sessions[1].surfaceAudit.at(-1).phase, "stopped-after-movie");
  assert.equal(f.sessions[1].observations[80].presentation.lines[3].text, "A car alarm shrieks momentarily, then trails off into merciful silence.");
  const stoppedUI = f.sessions[1].surfaceAudit.at(-1).samples.find(({ locale, mode }) => locale === "English" && mode === "guided");
  assert.match(stoppedUI.compass[0].aria, /7\/9 recorded/); // helper inference is explicitly NOT movie recording success
  assert.equal(f.sessions[0].observations[40].presentation.lines[2].text, "The name of this plaza tells it all. The well-maintained portico of City Hall stretches along the west side of the plaza, and Dunbar's lies on the southeast corner. Park Street leads north and south. Main Street and Centre Street both begin here, leading eastward and northeastward, respectively. The street is bustling with lunchtime crowds.");
  const harness = f.harnessAttempts[0];
  assert.match(harness.harnessFailure.message, /locator.fill/);
  assert.equal(harness.submissions.length, 6);
  assert.equal(harness.submittedCommands.length, 7); // numeric send was attempted, never reached the VM
  assert.deepEqual(harness.bridgeCommands, [" ", ...harness.submittedCommands.slice(0, 6)]);
  const probe = f.noTicketProbe;
  assert.equal(probe.kind, "no-ticket-probe");
  assert.equal(probe.submittedCommands.length, 13);
  assert.deepEqual(normalize(probe.submittedCommands.slice(0, 7)), normalize(church.sessions[0].submittedCommands.slice(0, 7)));
  assert.deepEqual(probe.submittedCommands.slice(7).map(canonical), ["NE", "N", "NE", "E", "NW", "IN"]);
  const refusal = probe.observations.at(-1);
  assert.equal(refusal.status.location, "Cinema");
  assert.equal(refusal.status.mode, "Simulation Mode");
  assert.equal(refusal.presentation.lines[1].text, "You don't have a ticket.");
  assert.doesNotMatch(refusal.presentation.lines.map(({ text }) => text).join("\n"), /Movie Theatre|You begin watching|usher takes/);
});

// Protect the explicitly approved seven-command change while retaining the
// complete six-task prefix and the canonical movie recording/input contract.
test("retains two complete cinema candidate A sessions with on-site courthouse recording", async () => {
  const path = new URL("./fixtures/parchment-cinema-recording-a-observed.json", import.meta.url);
  await assert.doesNotReject(access(path), "candidate A requires fresh complete runtime evidence");
  const f = JSON.parse(await readFile(path, "utf8"));
  const church = JSON.parse(await readFile(new URL("./fixtures/parchment-church-runtime-observed.json", import.meta.url), "utf8"));
  const original = JSON.parse(await readFile(new URL("./fixtures/parchment-cinema-runtime-failure.json", import.meta.url), "utf8"));
  const aliases = { east: "E", west: "W", north: "N", south: "S", northeast: "NE", northwest: "NW", southeast: "SE", southwest: "SW" };
  const canonical = (command) => aliases[command.toLowerCase()] ?? command.toUpperCase();
  const normalize = (commands) => commands.map((command, i) => i === 6 ? "<observed decoder answer>" : canonical(command));
  const court = ["SW", "NW", "RECORD", "LOOK", "RECORD OFF", "SE", "NE"];
  const movie = ["NE", "N", "NE", "E", "NW", "BUY TICKET", "RECORD", "IN", "RECORD OFF", "LOOK", "SE", "W", "SW", "S", "SW"];
  const expectedPrefix = normalize(church.sessions[0].submittedCommands);
  expectedPrefix.splice(11, 7, ...court);
  const locations = ["Main & Kennedy", "Centre & Kennedy", "Bodanski Square", "Museum Entrance", "Cinema", "Cinema", "Cinema", "Cinema", "Cinema", "Cinema", "Museum Entrance", "Bodanski Square", "Centre & Kennedy", "Main & Kennedy", "Kennedy Park"];
  const rooms = ["MAIN-AND-KENNEDY", "CENTRE-AND-KENNEDY", "BODANSKI-SQUARE", "MUSEUM-ENTRANCE", "CINEMA", "CINEMA", "CINEMA", "CINEMA", "CINEMA", "CINEMA", "MUSEUM-ENTRANCE", "BODANSKI-SQUARE", "CENTRE-AND-KENNEDY", "MAIN-AND-KENNEDY", "KENNEDY-PARK"];
  const minutes = (time) => {
    const [, h, m, suffix] = time.match(/^(\d+):(\d+)(am|pm)$/);
    return Number(h) % 12 * 60 + Number(m) + (suffix === "pm" ? 720 : 0);
  };
  assert.equal(f.candidate, "cinema-courthouse-on-site-a");
  assert.equal(f.candidateA, true);
  assert.equal(f.outcome, "adoption-pending");
  assert.equal(f.canonicalSha256, "14e2fd1872c9487e2ca51a7975590358f5ca42a4b439abc39c60b6653511216d");
  assert.deepEqual(f.courthousePath, court);
  assert.deepEqual(f.cinemaPath, movie);
  assert.equal(f.sessions.length, 2);
  for (const session of [...f.sessions, f.noTicketProbe]) {
    assert.equal(session.harnessFailure, undefined);
    assert.equal(session.routeFailure, undefined);
    assert.equal(session.startup.before.presentation.activeInput.kind, "char");
    assert.equal(session.startup.after.activeInput.kind, "line");
    assert.equal(session.startup.nextInputId, session.submissions[0].submittedInputId);
    assert.deepEqual(session.bridgeCommands, [" ", ...session.submittedCommands]);
    assert.equal(session.submittedCommands.length, session.submissions.length);
    assert.equal(session.observations.length + 1, session.submissions.length);
    for (const [i, input] of session.submissions.entries()) {
      assert.equal(input.command, session.submittedCommands[i]);
      assert.equal(input.inputKind, "line");
      assert.equal(input.echo.id, input.submittedInputId);
      assert.notEqual(input.nextInputId, input.submittedInputId);
      if (i) assert.equal(input.submittedInputId, session.submissions[i - 1].nextInputId);
      if (input.role === "security-answer") assert.ok(input.echo.runs.some((run) => run.classes.includes("Style_input") && run.text === input.command));
      else assert.equal(input.echo.text.toUpperCase(), `>${input.command.toUpperCase()}`);
    }
    for (const [i, turn] of session.observations.entries()) {
      const p = turn.presentation;
      assert.equal(p.version, 3);
      assert.equal(p.lines[0].id, turn.submittedInputId);
      assert.equal(p.terminalLine, p.lines.length - 1);
      assert.equal(p.activeInput.kind, "line");
      assert.equal(p.lines[p.activeInput.line].id, turn.nextInputId);
      if (i) assert.equal(turn.submittedInputId, session.observations[i - 1].nextInputId);
      assert.equal(reconcilePresentationHistory([], p).representable, true);
      assert.doesNotMatch(p.lines.map(({ text }) => text).join("\n"), /Record buffer full|Auto-deactivation|not currently active/i);
      for (const line of p.lines) assert.equal(line.runs.map(({ text }) => text).join(""), line.text);
    }
  }
  for (const session of f.sessions) {
    assert.equal(session.recordingWindow, "courthouse on-site; other accepted windows unchanged; cinema IN");
    assert.equal(session.submissions.length, 96);
    assert.deepEqual(normalize(session.submittedCommands.slice(0, 81)), expectedPrefix);
    assert.deepEqual(session.submittedCommands.slice(81).map(canonical), movie);
    assert.deepEqual(normalize(session.submittedCommands).filter((command) => !["RECORD", "RECORD OFF"].includes(command)),
      [...normalize(church.sessions[0].submittedCommands), ...movie].filter((command) => !["RECORD", "RECORD OFF"].includes(command)));
    const expectedStatus = church.sessions[0].observations.map(({ status }) => [status.location, status.mode]);
    expectedStatus.splice(10, 7, ...["Elm & Park", "Courthouse", "Courthouse", "Courthouse", "Courthouse", "Elm & Park", "Kennedy Park"].map((location, i) => [location, [2, 3].includes(i) ? "Simulation Mode (recording)" : "Simulation Mode"]));
    assert.deepEqual(session.observations.slice(0, 80).map(({ status }) => [status.location, status.mode]), expectedStatus);
    // Each task's actual body, including every newspaper article paragraph,
    // must still appear during recording. Optional warnings/noise may move.
    for (const index of [13, 22, 23, 33, 43, 57, 72]) {
      const turn = session.observations[index];
      assert.equal(turn.status.mode, "Simulation Mode (recording)");
      const actual = turn.presentation.lines.slice(1, -1).map(({ text }) => text.trim());
      const stable = church.sessions[0].observations[index].presentation.lines.slice(1, -1).map(({ text }) => text.trim()).filter((text) => text && !text.startsWith("WARNING:") && church.sessions[1].observations[index].presentation.lines.some((line) => line.text.trim() === text));
      assert.ok(stable.length > 0);
      let cursor = 0;
      for (const text of stable) {
        const found = actual.indexOf(text, cursor);
        assert.ok(found >= cursor, `recorded task leaf missing at observation ${index}: ${text}`);
        cursor = found + 1;
      }
    }
    assert.ok(session.observations[13].presentation.lines.some(({ text }) => text === "The court is in session. A woman is being tried for petty theft."));
    for (const turn of session.observations) {
      if (["RECORD", "RECORD OFF"].includes(canonical(turn.command))) {
        assert.equal(turn.presentation.lines[1].text, canonical(turn.command) === "RECORD" ? "Record feature activated." : "Record feature deactivated.");
      }
    }
    const turns = session.observations.slice(80);
    assert.deepEqual(turns.map(({ status }) => status.location), locations);
    assert.deepEqual(turns.map(({ roomId }) => roomId), rooms);
    assert.deepEqual(turns.map(({ status }) => status.mode), movie.map((_, i) => [6, 7].includes(i) ? "Simulation Mode (recording)" : "Simulation Mode"));
    assert.equal(turns[5].presentation.lines[1].text, 'You insert your card into the ticket seller. A readout flashes "NEW BALANCE: $554" and a ticket pops out into your hands.');
    assert.equal(minutes(turns[7].status.time) - minutes(turns[6].status.time), 15);
    assert.deepEqual(turns[7].presentation.lines.map(({ text }) => text.trim()), [
      `>${turns[7].command}`, "The usher takes your ticket and you step into the darkened theatre and find an empty seat.", "", "Movie Theatre",
      'You begin watching "Upbeat Patrol II," which is funny and fast-moving like the prequel, but seems to lack some of the originality and freshness. The soundtrack, locations, and special effects are all top notch. After about fifteen minutes, you decide you\'ve seen enough, and head out to the lobby.', "", ">",
    ]);
    assert.ok(turns[9].presentation.lines.some(({ text }) => text.startsWith("The Downtown Cinema Quad is a modern, four-theatre movie complex")));
    assert.equal(turns.at(-1).status.location, "Kennedy Park");
    assert.deepEqual(session.warnings.map(({ texts }) => texts), [["WARNING: Record buffer is now half-full."]]);
    assert.equal(session.warnings[0].turnId, session.observations[33].turnId);
    assert.equal(session.warnings[0].command, "BUY MEAL");
    assert.notEqual(session.warnings[0].turnId, session.observations[32].turnId, "do not copy the old warning placement into candidate A");
    for (const turn of turns) {
      const raw = turn.presentation.lines.slice(1, -1);
      const english = projectPresentationHistory(reconcilePresentationHistory([], turn.presentation).history, "en")[0].blocks;
      assert.equal(english.slice(1).map(({ text }) => text).join("\n"), raw.map(({ text }) => text.trim()).filter(Boolean).join("\n"));
      const probe = structuredClone(turn.presentation);
      probe.lines.splice(-1, 0, { ...structuredClone(probe.lines[1]), id: "controlled-approved-anchor", text: "Kennedy Park", runs: [{ text: "Kennedy Park", classes: ["Style_normal"], tag: "span" }] });
      probe.terminalLine++; probe.activeInput.line++;
      const blocks = observedOrdinaryTurnPresentation(probe, "ja");
      assert.ok(blocks); // controlled shape probe, not a new translation approval
      assert.deepEqual(blocks.slice(1, -1).map((b) => b.canonicalText ?? b.text), raw.map(({ text }) => text.trim()));
      assert.deepEqual(blocks.slice(1, -1).map(({ sourceLines }) => sourceLines), raw.map((_, i) => [i + 1]));
      assert.deepEqual(blocks.slice(1, -1).filter(({ kind }) => kind === "spacer").map(({ sourceLines }) => sourceLines), raw.flatMap(({ text }, i) => text.trim() ? [] : [[i + 1]]));
    }
    assert.deepEqual(session.surfaceAudit.map(({ phase }) => phase), ["before-cinema", "outbound-0", "outbound-1", "outbound-2", "museum-entrance", "cinema-before-ticket", "ticket-purchased", "recording-before-movie", "movie-returned-lobby", "explicit-off", "lobby-look", "return-museum", "returned-park"]);
    for (const audit of session.surfaceAudit) {
      assert.equal(audit.inputBefore, audit.inputAfter);
      assert.equal(audit.samples.length, 6);
      for (const sample of audit.samples) {
        assert.equal(sample.inputAfter, audit.inputBefore);
        if (sample.mode === "classic") {
          assert.equal(sample.sceneActions.length, 0);
          assert.equal(sample.companionSceneActions.length, 0);
        }
        if (["cinema-before-ticket", "ticket-purchased", "recording-before-movie", "movie-returned-lobby", "explicit-off", "lobby-look"].includes(audit.phase)) {
          assert.ok(sample.location.flatMap(({ leaves }) => leaves).some(({ text, lang }) => text === "Cinema" && lang === "en"));
          assert.doesNotMatch(sample.compass.map(({ aria }) => aria).join("\n"), /button "IN/);
          if (sample.mode !== "classic") assert.ok(sample.mapSurface.flatMap(({ buttons }) => buttons).some(({ ariaLabel }) => ariaLabel === "Cinema, fieldwork destination, current location"));
        }
        if (["cinema-before-ticket", "ticket-purchased", "recording-before-movie"].includes(audit.phase)) {
          const actions = [...sample.sceneActions, ...sample.companionSceneActions].map(({ aria }) => aria).join("\n");
          assert.doesNotMatch(actions, /button "(?:Buy|Enter|IN)"/);
        }
      }
    }
  }
  assert.ok(f.sessions[0].observations[83].presentation.lines.some(({ text }) => text === "A man with a shaved head asks your views on some obscure religious point, then wanders off into the crowds."));
  assert.ok(f.sessions[1].observations[80].presentation.lines.some(({ text }) => text === "A skycopter drones by far overhead and disappears into the distance."));
  assert.ok(f.sessions[0].observations.slice(80).every(({ submissionMethod }) => submissionMethod === "canonical command form"));
  assert.ok(f.sessions[1].observations.slice(80).some(({ submissionMethod }) => submissionMethod.includes("Guided map route")));
  assert.ok(f.sessions[1].observations.slice(80).some(({ submissionMethod }) => submissionMethod.includes("Japanese Actions compass")));
  assert.equal(f.noTicketProbe.kind, "no-ticket-probe");
  assert.equal(f.noTicketProbe.submittedCommands.length, 13);
  assert.deepEqual(normalize(f.noTicketProbe.submittedCommands.slice(0, 7)), normalize(original.noTicketProbe.submittedCommands.slice(0, 7)));
  assert.deepEqual(f.noTicketProbe.submittedCommands.slice(7), ["NE", "N", "NE", "E", "NW", "IN"]);
  const refusal = f.noTicketProbe.observations.at(-1);
  assert.equal(refusal.presentation.lines[1].text, "You don't have a ticket.");
  assert.equal(refusal.status.location, "Cinema");
  assert.equal(refusal.status.mode, "Simulation Mode");
  assert.doesNotMatch(refusal.presentation.lines.map(({ text }) => text).join("\n"), /Movie Theatre|You begin watching|usher takes/);
});

test("retains two complete home sessions after the adopted cinema route", async () => {
  const readFixture = async (name) => JSON.parse(await readFile(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8"));
  const [home, cinema] = await Promise.all([
    readFixture("parchment-home-runtime-observed"), readFixture("parchment-cinema-recording-a-observed"),
  ]);
  const aliases = { east: "E", west: "W", north: "N", south: "S", northeast: "NE", northwest: "NW", southeast: "SE", southwest: "SW" };
  const normalize = (commands) => commands.map((command, index) => index === 6 ? "<decoder>" : aliases[command.toLowerCase()] ?? command.toUpperCase());
  const roomPath = ["ELM-AND-PARK", "SOUTHWAY-AND-PARK", "PARKVIEW-APARTMENTS", "PARKVIEW-APARTMENTS", "PARKVIEW-HALL", "PARKVIEW-HALL", "LIVING-ROOM", "LIVING-ROOM", "LIVING-ROOM", "LIVING-ROOM", "PARKVIEW-HALL", "PARKVIEW-APARTMENTS", "SOUTHWAY-AND-PARK", "ELM-AND-PARK", "KENNEDY-PARK"];
  const homePath = ["SW", "S", "W", "OPEN DOOR WITH KEY", "IN", "OPEN DOOR WITH KEY", "N", "RECORD", "LOOK", "RECORD OFF", "S", "E", "E", "N", "NE"];
  const probePath = ["SW", "S", "W", "IN", "OPEN DOOR WITH KEY", "IN", "N"];
  const taskTurns = [13, 22, 23, 33, 43, 57, 72, 85, 87, 89];
  const body = (turn) => turn.presentation.lines.slice(1, -1).map(({ text }) => text.trim());
  const state = ({ status }) => [status.location, status.mode];

  assert.equal(home.outcome, "adoption-pending");
  assert.equal(home.canonicalSha256, cinema.canonicalSha256);
  assert.ok(home.sessions.length >= 2);
  assert.ok(home.sessions.some((session) => session.submissions.every(({ method }) => method === "form")));
  assert.ok(home.sessions.some((session) => session.submissions.some(({ method }) => method === "form")
    && session.submissions.slice(96).some(({ method }) => method === "guided-map-form")
    && session.submissions.slice(96).some(({ method }) => method === "quick-action")));
  const sessions = [...home.sessions, home.lockedDoorProbe];
  assert.equal(new Set(sessions.map(({ id }) => id)).size, sessions.length);
  for (const session of sessions) {
    assert.equal(session.failure, undefined);
    assert.equal(session.startup.before.presentation.activeInput.kind, "char");
    assert.equal(session.startup.after.presentation.activeInput.kind, "line");
    assert.equal(session.startup.nextInputId, session.submissions[0].submittedInputId);
    assert.deepEqual(session.bridgeCommands, [" ", ...session.submittedCommands]);
    assert.equal(session.observations.length, session.submissions.length - 1);
    assert.equal(new Set(session.submissions.map(({ submittedInputId }) => submittedInputId)).size, session.submissions.length);
    for (const [i, submission] of session.submissions.entries()) {
      const { command, echo, inputKind, submittedInputId, nextInputId } = submission;
      assert.equal(command, session.submittedCommands[i]);
      assert.equal(inputKind, "line");
      assert.equal(echo.id, submittedInputId);
      assert.notEqual(nextInputId, submittedInputId);
      if (i) assert.equal(submittedInputId, session.submissions[i - 1].nextInputId);
      if (i === 6) {
        assert.match(command, /^\d+$/);
        assert.ok(echo.runs.some(({ classes, text }) => classes.includes("Style_input") && text === command));
        assert.equal(session.securityPrompt.presentation.lines.at(-1).id, submittedInputId);
        assert.equal(session.observations[5].presentation.lines.find(({ id }) => id === submittedInputId).text, echo.text);
      } else {
        assert.equal(echo.text.toUpperCase(), `>${command.toUpperCase()}`);
        const turn = session.observations[i > 6 ? i - 1 : i];
        assert.deepEqual(turn.presentation.lines[0], echo);
        assert.equal(turn.nextInputId, i === 5 ? session.submissions[6].nextInputId : nextInputId);
      }
    }
    for (const turn of session.observations) {
      const p = turn.presentation;
      assert.equal(p.version, 3);
      assert.equal(p.activeInput.kind, "line");
      assert.equal(p.activeInput.line, p.terminalLine);
      assert.equal(p.terminalLine, p.lines.length - 1);
      assert.equal(p.lines[0].id, turn.submittedInputId);
      assert.equal(p.lines.at(-1).id, turn.nextInputId);
      const rawStatus = turn.statusText.match(/Mode:\s+(.+?)\s+Time:\s+(.+?)\s+Location:\s+(.+?)\s+Date:\s+([^\n]+?)\s*$/s);
      assert.deepEqual(rawStatus?.slice(1), [turn.status.mode, turn.status.time, turn.status.location, turn.status.date]);
      assert.doesNotMatch(body(turn).join("\n"), /record buffer (?:is )?full|auto-deactivation|not currently active/i);
      for (const line of p.lines) assert.equal(line.runs.map(({ text }) => text).join(""), line.text);
    }
    assert.deepEqual(session.warnings, session.observations.flatMap((turn) => body(turn).filter((text) => /^WARNING:/i.test(text))
      .map((text) => ({ turnId: turn.turnId, command: turn.command, status: turn.status, text }))));
  }

  for (const session of home.sessions) {
    assert.equal(session.submissions.length, 111);
    assert.deepEqual(normalize(session.submittedCommands), [...normalize(cinema.sessions[0].submittedCommands), ...homePath]);
    assert.deepEqual(session.observations.slice(0, 95).map(state), cinema.sessions[0].observations.map(state));
    for (const i of taskTurns) {
      const stable = body(cinema.sessions[0].observations[i]).filter((text) => text && !text.startsWith("WARNING:") && body(cinema.sessions[1].observations[i]).includes(text));
      assert.ok(stable.length);
      assert.deepEqual(body(session.observations[i]).filter((text) => stable.includes(text)), stable, `required cinema-prefix prose at observation ${i}`);
    }
    for (const turn of session.observations) {
      const command = turn.command.toUpperCase();
      if (command === "RECORD") assert.ok(body(turn).includes("Record feature activated."));
      if (command === "RECORD OFF") assert.ok(body(turn).includes("Record feature deactivated."));
    }
    const turns = session.observations.slice(95);
    assert.deepEqual(turns.map(({ roomId }) => roomId), roomPath);
    assert.deepEqual(turns.map(({ status }) => status.mode), turns.map((_, i) => [7, 8].includes(i) ? "Simulation Mode (recording)" : "Simulation Mode"));
    assert.ok(turns.every(({ status, presentation }) => status.date.endsWith("/2041") && presentation.lines.at(-1).text === ">"));
    for (const i of [3, 5]) assert.ok(body(turns[i]).includes("The door opens."));
    assert.ok(body(turns[4]).includes("You enter the inner lobby and take the elevator up to your floor."));
    for (const i of [6, 8]) {
      assert.ok(body(turns[i]).includes("Living Room"));
      assert.ok(body(turns[i]).includes("This is the large living area of your apartment, with a bedroom to the north and a kitchen to the east. The front door of the apartment, next to the couch on the south wall, is open. A huge window provides a panoramic view to the west."));
      assert.ok(body(turns[i]).includes("Jill's easel occupies a beautiful, well-lit spot near the window. Her current painting is on the easel. In one corner is the old word processor where you do your writing."));
    }
    assert.equal(turns.at(-1).status.location, "Kennedy Park");
    for (const turn of turns) {
      const reconciled = reconcilePresentationHistory([], turn.presentation);
      assert.equal(reconciled.representable, true);
      const blocks = projectPresentationHistory(reconciled.history, "en")[0].blocks;
      assert.equal(blocks.slice(1).map(({ text }) => text).join("\n"), body(turn).filter(Boolean).join("\n"));
      // Exercise the existing projector with an approved anchor on a clone.
      const probe = structuredClone(turn.presentation);
      probe.lines.splice(-1, 0, { id: "controlled-approved-anchor", text: "Kennedy Park", classes: ["BufferLine"], runs: [{ text: "Kennedy Park", classes: ["Style_normal"], tag: "span" }] });
      probe.terminalLine++;
      probe.activeInput.line++;
      const projected = observedOrdinaryTurnPresentation(probe, "ja");
      assert.ok(projected);
      assert.deepEqual(projected.slice(1, -1).map(({ canonicalText, text }) => canonicalText ?? text), body(turn));
      assert.deepEqual(projected.slice(1, -1).map(({ sourceLines }) => sourceLines), body(turn).map((_, i) => [i + 1]));
      assert.deepEqual(projected.slice(1, -1).filter(({ kind }) => kind === "spacer").map(({ sourceLines }) => sourceLines), body(turn).flatMap((text, i) => text ? [] : [[i + 1]]));
    }
    assert.deepEqual(session.surfaceAudit.map(({ afterSubmission }) => afterSubmission), [99, 101, 103, 105, 111]);
    for (const audit of session.surfaceAudit) {
      assert.equal(audit.inputBefore, session.submissions[audit.afterSubmission - 1].nextInputId);
      assert.equal(audit.inputBefore, audit.inputAfter);
    }
    if (session.guidedDraft) {
      const draft = session.guidedDraft;
      assert.equal(draft.command, session.submissions[96].command);
      assert.equal(draft.inputBefore, session.submissions[96].submittedInputId);
      assert.equal(draft.inputAfter, draft.inputBefore);
      const entrance = session.surfaceAudit[0];
      assert.equal(entrance.map.landmark, "Your apartment, fieldwork destination, current location");
      assert.match(entrance.map.route, /You have arrived\./);
      assert.match(entrance.compass, /7\/9 recorded/);
    }
  }

  const probe = home.lockedDoorProbe;
  assert.equal(probe.kind, "locked-door-probe");
  assert.deepEqual(normalize(probe.submittedCommands), [...normalize(cinema.sessions[0].submittedCommands.slice(0, 7)), ...probePath]);
  const turns = probe.observations.slice(6);
  assert.deepEqual(turns.map(({ roomId }) => roomId), [...roomPath.slice(0, 3), "PARKVIEW-APARTMENTS", "PARKVIEW-APARTMENTS", "PARKVIEW-HALL", "PARKVIEW-HALL"]);
  assert.ok(body(turns[3]).includes("The door to the inner lobby is locked."));
  assert.ok(body(turns[4]).includes("The door opens."));
  assert.ok(body(turns[6]).includes("The door is closed."));
  assert.ok(turns.every(({ status, presentation }) => status.mode === "Simulation Mode" && presentation.lines.at(-1).text === ">"));
});

test("retains the transit capacity failure after the accepted home prefix", async () => {
  const [transit, home] = await Promise.all(["transit-runtime-failure", "home-runtime-observed"].map(async (fixture) =>
    JSON.parse(await readFile(new URL(`./fixtures/parchment-${fixture}.json`, import.meta.url), "utf8"))));
  const normal = "Simulation Mode";
  const recording = "Simulation Mode (recording)";
  const wait = "WAIT FOR 1 MINUTE";
  const body = (turn) => turn.presentation.lines.slice(1, -1).map(({ text }) => text.trim());
  const state = ({ status }) => [status.location, status.mode];
  const commands = (submissions) => submissions.map((command, index) => index === 6 ? "<decoder>" : command.toUpperCase());
  const taskTurns = [13, 22, 23, 33, 43, 57, 72, 85, 87, 89, 102, 103, 104];
  const expectedPrefix = commands(home.sessions[0].submittedCommands);
  assert.equal(expectedPrefix.length, 111);
  assert.equal(transit.outcome, "incomplete");
  assert.equal(transit.canonicalSha256, home.canonicalSha256);
  assert.equal(transit.sessions.length, 1);
  assert.deepEqual(transit.probes, []);
  assert.deepEqual(transit.harnessAttempts.map(({ sessions }) => sessions[0].submissions.length), [1, 105]);
  assert.match(transit.harnessAttempts[0].failure.message, /Unrecognized live status/);
  assert.match(transit.harnessAttempts[1].failure.message, /romance novel/);
  assert.equal(new Set([transit, ...transit.harnessAttempts].map(({ sessions }) => sessions[0].id)).size, 3);
  const [session] = transit.sessions;
  assert.equal(session.controls, "form");
  assert.ok(session.submissions.every(({ method }) => method === "form"));
  assert.match(session.failure.message, /Record buffer full/);
  const { startup, submissions, observations } = session;
  assert.equal(startup.before.presentation.activeInput.kind, "char");
  assert.equal(startup.after.presentation.activeInput.kind, "line");
  assert.deepEqual(session.bridgeCommands, [" ", ...session.submittedCommands]);
  assert.equal(submissions.length, observations.length);
  assert.deepEqual(submissions.map(({ command }) => command), session.submittedCommands);
  assert.equal(new Set(submissions.map(({ submittedInputId }) => submittedInputId)).size, submissions.length);
  for (const [i, turn] of observations.entries()) {
    const { command, echo, submittedInputId, nextInputId } = submissions[i];
    assert.equal(submittedInputId, i ? submissions[i - 1].nextInputId : startup.nextInputId);
    assert.equal(turn.submittedInputId, submittedInputId);
    assert.equal(turn.nextInputId, nextInputId);
    assert.notEqual(submittedInputId, nextInputId);
    const p = turn.presentation;
    assert.equal(p.version, 3);
    assert.deepEqual(p.lines[0], echo);
    assert.equal(echo.id, submittedInputId);
    if (i === 6) {
      assert.match(command, /^\d+$/);
      assert.ok(echo.runs.some(({ classes, text }) => classes.includes("Style_input") && text === command));
    } else {
      assert.equal(echo.text.toUpperCase(), `>${command.toUpperCase()}`);
    }
    assert.equal(turn.acceptsInput, true);
    assert.equal(p.activeInput.kind, "line");
    assert.equal(p.activeInput.line, p.terminalLine);
    assert.equal(p.terminalLine, p.lines.length - 1);
    assert.equal(p.lines.at(-1).id, nextInputId);
    if (i !== 5) assert.equal(p.lines.at(-1).text, ">");
    assert.deepEqual(turn.statusText.match(/Mode:\s+(.+?)\s+Time:\s+(.+?)\s+Location:\s+(.+?)\s+Date:\s+([^\n]+?)\s*$/s)?.slice(1),
      [turn.status.mode, turn.status.time, turn.status.location, turn.status.date]);
    if (i < observations.length - 1) assert.doesNotMatch(body(turn).join("\n"), /record buffer (?:is )?full|auto-deactivation|not currently active/i);
    assert.match(turn.bridgeStatusText, /MODE:.*TIME:.*LOCATION:.*DATE:/is);
    for (const line of p.lines) {
      const runText = line.runs.map(({ text }) => text).join("");
      if (i === 5 && line.id === nextInputId) assert.equal(runText.replace(/\s+/g, " "), line.text.replace(/\s+/g, " "));
      else assert.equal(runText, line.text);
    }
  }
  assert.deepEqual(session.warnings, observations.flatMap((turn) => body(turn).filter((text) => text.startsWith("WARNING:"))
    .map((text) => ({ turnId: turn.submittedInputId, text }))));

  assert.deepEqual(commands(session.submittedCommands.slice(0, 111)), expectedPrefix);
  // Home combined the decoder question and numeric answer into one observation.
  assert.deepEqual(observations.slice(0, 111).filter((_, i) => i !== 5).map(state), home.sessions[0].observations.map(state));
  for (const index of taskTurns) {
    const [first, second] = home.sessions.map((accepted) => body(accepted.observations[index]));
    const shared = first.filter((text) => text && !text.startsWith("WARNING:") && text !== "There is a romance novel here." && second.includes(text));
    assert.ok(shared.length);
    assert.deepEqual(body(observations[index < 5 ? index : index + 1]).filter((text) => shared.includes(text)), shared);
  }
  const turns = observations.slice(111);
  const { stationWaits, onboardWaits } = session;
  assert.equal(stationWaits, 11);
  assert.equal(onboardWaits, 4);
  assert.deepEqual(turns.map(({ command }) => command), [
    "SW", "W", "DOWN", ...Array(stationWaits).fill(wait),
    "IN", "RECORD", ...Array(onboardWaits).fill(wait),
  ]);
  const station = turns[2];
  const available = turns[2 + stationWaits];
  const board = turns[3 + stationWaits];
  const record = turns[4 + stationWaits];
  const arrive = turns.at(-1);
  assert.deepEqual(state(turns[1]), ["Elm & University", normal]);
  assert.deepEqual(state(station), ["Tube Station", normal]);
  assert.deepEqual(station.presentation.lines.slice(3, 6).map(({ text }) => text), [
    "  Elm Street and University Avenue", "            (Rockvil U)", "     (Brown Tubeline Terminus)",
  ]);
  assert.deepEqual(state(available), ["Tube Station", normal]);
  assert.ok(body(available).includes('A brown tubecar, marked "University" whooshes into the station on the southeast set of tracks. As the sign changes to "Airport," the doors open and people begin boarding and debarking.'));
  assert.equal(available.nextInputId, board.submittedInputId);
  assert.deepEqual(state(board), ["Tubecar", normal]);
  assert.ok(body(board).includes("This is a typical tubecar, clean and free of graffiti. The doors of the car are open."));
  assert.deepEqual(state(record), ["Tubecar", recording]);
  assert.deepEqual(body(record).filter(Boolean), [
    "Record feature activated.",
    "The doors of the brown tubecar slide shut, and it glides out of the station in the same direction that it came from.",
  ]);
  assert.ok(turns.slice(3, 3 + stationWaits).every((turn) => turn.status.mode === normal && body(turn).includes("Time passes...")));
  assert.deepEqual(turns.slice(-4).map(({ status }) => status.time), ["7:41pm", "7:42pm", "7:43pm", "7:44pm"]);
  for (const turn of turns.slice(-4, -1)) assert.deepEqual(state(turn), ["Tubecar", recording]);
  assert.deepEqual(state(arrive), ["Tubecar", normal]);
  assert.deepEqual(arrive.presentation.lines.slice(4, 6).map(({ text }) => text), [
    "          Skybus Terminal", "  (Transfer Between Brown and Red)",
  ]);
  assert.deepEqual(body(arrive).filter(Boolean), [
    "Time passes...",
    "The tubecar glides into a station, and you can make out a sign reading:",
    "Skybus Terminal",
    "(Transfer Between Brown and Red)",
    "The car comes to a stop and the doors slide open.",
    "WARNING: Record buffer full. Auto-deactivation of record feature.",
  ]);
  assert.deepEqual(session.warnings.map(({ text }) => text), [
    "WARNING: Record buffer is now half-full.",
    "WARNING: Record buffer full. Auto-deactivation of record feature.",
  ]);
  assert.equal(session.warnings.at(-1).turnId, arrive.submittedInputId);
  assert.equal(session.failureReport.presentation.lines.at(-1).id, arrive.nextInputId);
  assert.deepEqual(session.surfaceAudit.map(({ name }) => name), ["universityStreet", "universityPlatform", "record"]);
  for (const { name, inputBefore, inputAfter } of session.surfaceAudit) {
    assert.equal(inputAfter, inputBefore);
    assert.equal(inputBefore, turns.find((turn) => turn.submittedInputId === session.checkpoints[name]).nextInputId);
  }
  for (const turn of [station, arrive]) {
    const reconciled = reconcilePresentationHistory([], turn.presentation);
    assert.equal(reconciled.representable, true);
    assert.deepEqual(reconciled.history[0].presentation, turn.presentation);
    const fallback = projectPresentationHistory(reconciled.history, "en")[0].blocks;
    assert.equal(fallback[1].text, body(turn).filter(Boolean).join("\n"));
    // Exercise the ordinary Japanese projector without adding Transit copy.
    const controlled = structuredClone(turn.presentation);
    const end = controlled.terminalLine;
    controlled.lines.splice(end, 0, {
      id: "controlled-approved-anchor", text: "Kennedy Park", classes: ["BufferLine"],
      runs: [{ text: "Kennedy Park", classes: ["Style_normal"], tag: "span" }],
    });
    controlled.terminalLine++;
    controlled.activeInput.line++;
    const blocks = observedOrdinaryTurnPresentation(controlled, "ja");
    assert.deepEqual(blocks.slice(1, -1).map(({ sourceLines }) => sourceLines), body(turn).map((_, index) => [index + 1]));
    assert.deepEqual(blocks.slice(1, -1).map(({ canonicalText, text }) => canonicalText ?? text), body(turn));
  }
});

test("retains two complete transit sessions after the accepted home prefix", async () => {
  const [transit, home] = await Promise.all(["transit", "home"].map(async (milestone) =>
    JSON.parse(await readFile(new URL(`./fixtures/parchment-${milestone}-runtime-observed.json`, import.meta.url), "utf8"))));
  const normal = "Simulation Mode";
  const recording = "Simulation Mode (recording)";
  const wait = "WAIT FOR 1 MINUTE";
  const arrival = "The tubecar glides into a station, and you can make out a sign reading:";
  const doorsOpen = "The car comes to a stop and the doors slide open.";
  const depart = /^The doors of the brown tubecar slide shut, and it glides out of the station\b/;
  const universitySign = ["  Elm Street and University Avenue", "            (Rockvil U)", "     (Brown Tubeline Terminus)"];
  const junctionSign = ["          Skybus Terminal", "  (Transfer Between Brown and Red)"];
  const rawBody = (turn) => turn.presentation.lines.slice(1, -1).map(({ text }) => text);
  const body = (turn) => rawBody(turn).map((text) => text.trim());
  const state = ({ status }) => [status.location, status.mode];
  const matches = (turn, pattern) => body(turn).some((text) => pattern.test(text));
  const normalize = (commands) => commands.map((command, i) => i === 6 ? "<decoder>" : command.toUpperCase());
  const expectedPrefix = normalize(home.sessions[0].submittedCommands);
  const clockMinutes = ({ status }) => {
    const [, hour, minute, suffix] = status.time.match(/^(\d+):(\d+)(am|pm)$/);
    return Number(hour) % 12 * 60 + Number(minute) + (suffix === "pm" ? 720 : 0);
  };

  assert.equal(transit.outcome, "adoption-pending");
  assert.equal(transit.candidate, "A: delayed in-car recording");
  assert.equal(transit.canonicalSha256, home.canonicalSha256);
  assert.ok(transit.sessions.length >= 2);
  assert.ok(transit.sessions.some((session) => session.controls === "form" && session.submissions.every(({ method }) => method === "form")));
  assert.ok(transit.sessions.some((session) => session.controls === "mixed"
    && ["form", "quick-action"].every((method) => session.submissions.slice(111).some((entry) => entry.method === method))));
  assert.equal(expectedPrefix.length, 111);
  const sessions = [...transit.sessions, ...transit.probes];
  assert.equal(new Set(sessions.map(({ id }) => id)).size, sessions.length);
  for (const session of sessions) {
    const { startup, submissions, observations } = session;
    assert.equal(session.failure, undefined);
    assert.equal(startup.before.presentation.activeInput.kind, "char");
    assert.equal(startup.after.presentation.activeInput.kind, "line");
    assert.deepEqual(session.bridgeCommands, [" ", ...session.submittedCommands]);
    assert.equal(submissions.length, observations.length);
    assert.deepEqual(submissions.map(({ command }) => command), session.submittedCommands);
    assert.equal(new Set(submissions.map(({ submittedInputId }) => submittedInputId)).size, submissions.length);
    for (const [i, turn] of observations.entries()) {
      const { command, echo, submittedInputId, nextInputId } = submissions[i];
      assert.equal(submittedInputId, i ? submissions[i - 1].nextInputId : startup.nextInputId);
      assert.equal(turn.submittedInputId, submittedInputId);
      assert.equal(turn.nextInputId, nextInputId);
      assert.notEqual(submittedInputId, nextInputId);
      const p = turn.presentation;
      assert.equal(p.version, 3);
      assert.deepEqual(p.lines[0], echo);
      assert.equal(echo.id, submittedInputId);
      if (i === 6) {
        assert.match(command, /^\d+$/);
        assert.ok(echo.runs.some(({ classes, text }) => classes.includes("Style_input") && text === command));
      } else {
        assert.equal(echo.text.toUpperCase(), `>${command.toUpperCase()}`);
      }
      assert.equal(turn.acceptsInput, true);
      assert.equal(p.activeInput.kind, "line");
      assert.equal(p.activeInput.line, p.terminalLine);
      assert.equal(p.terminalLine, p.lines.length - 1);
      assert.equal(p.lines.at(-1).id, nextInputId);
      if (i !== 5) assert.equal(p.lines.at(-1).text, ">");
      assert.match(turn.statusText, /^\s*Mode:/);
      assert.deepEqual(turn.statusText.match(/Mode:\s+(.+?)\s+Time:\s+(.+?)\s+Location:\s+(.+?)\s+Date:\s+([^\n]+?)\s*$/s)?.slice(1),
        [turn.status.mode, turn.status.time, turn.status.location, turn.status.date]);
      assert.match(turn.bridgeStatusText, /MODE:.*TIME:.*LOCATION:.*DATE:/is);
      assert.doesNotMatch(body(turn).join("\n"), /record buffer (?:is )?full|auto-deactivation|not currently active/i);
      for (const line of p.lines) {
        const runText = line.runs.map(({ text }) => text).join("");
        if (i === 5 && line.id === nextInputId) assert.equal(runText.replace(/\s+/g, " "), line.text.replace(/\s+/g, " "));
        else assert.equal(runText, line.text);
      }
      if (command === wait) {
        assert.ok(body(turn).includes("Time passes..."));
        assert.equal((clockMinutes(turn) - clockMinutes(observations[i - 1]) + 1440) % 1440, 1);
      }
    }
    assert.deepEqual(session.warnings, observations.flatMap((turn) => body(turn).filter((text) => text.startsWith("WARNING:"))
      .map((text) => ({ turnId: turn.submittedInputId, text }))));
  }

  for (const session of transit.sessions) {
    const { observations, stationWaits, departureWaits, postDepartureWaits, arrivalWaits, onboardWaits } = session;
    assert.deepEqual(normalize(session.submittedCommands.slice(0, 111)), expectedPrefix);
    assert.deepEqual(observations.slice(0, 111).filter((_, i) => i !== 5).map(state), home.sessions[0].observations.map(state));
    for (const index of [13, 22, 23, 33, 43, 57, 72, 85, 87, 89, 102, 103, 104]) {
      const [first, second] = home.sessions.map((accepted) => body(accepted.observations[index]));
      const required = first.filter((text) => text && !text.startsWith("WARNING:")
        && text !== "There is a romance novel here." && second.includes(text));
      assert.ok(required.length);
      assert.deepEqual(body(observations[index + 1]).filter((text) => required.includes(text)), required);
    }
    assert.deepEqual(session.warnings, [{ turnId: observations[34].submittedInputId, text: "WARNING: Record buffer is now half-full." }]);
    assert.ok(Number.isInteger(stationWaits) && stationWaits >= 0 && stationWaits <= 40);
    assert.ok(Number.isInteger(departureWaits) && departureWaits >= 0);
    assert.equal(postDepartureWaits, 2);
    assert.equal(arrivalWaits, 1);
    assert.equal(onboardWaits, departureWaits + postDepartureWaits + arrivalWaits);
    assert.ok(onboardWaits <= 8);
    const turns = observations.slice(111);
    assert.deepEqual(turns.map(({ command }) => command.toUpperCase()), [
      "SW", "W", "DOWN", ...Array(stationWaits).fill(wait), "IN", ...Array(departureWaits + postDepartureWaits).fill(wait),
      "RECORD", wait, "OUT", "RECORD OFF", "UP", "SE", "SW",
    ]);
    const station = turns[2];
    const available = turns[2 + stationWaits];
    const board = turns[3 + stationWaits];
    const departure = turns[3 + stationWaits + departureWaits];
    const [record, arrive, out, off, up, southeast, park] = turns.slice(-7);
    assert.deepEqual([state(turns[1]), state(station), state(available)], [
      ["Elm & University", normal], ["Tube Station", normal], ["Tube Station", normal],
    ]);
    assert.deepEqual(rawBody(station).filter((line) => universitySign.includes(line)), universitySign);
    assert.ok(matches(available, /^A (?:tubecar, its doors open, is waiting on the tracks to the southeast\.|brown tubecar, marked "University".*the doors open)/));
    assert.ok(!matches(available, depart));
    assert.deepEqual(state(board), ["Tubecar", normal]);
    assert.ok(matches(board, /^This is a typical tubecar, clean and free of graffiti\. The doors of the car are (?:open|closed)\.$/));
    assert.ok(matches(departure, depart));
    assert.ok(turns.slice(turns.indexOf(board), turns.indexOf(record)).every((turn) =>
      turn.status.location === "Tubecar" && turn.status.mode === normal && !body(turn).includes(arrival)));
    assert.deepEqual(state(record), ["Tubecar", recording]);
    assert.ok(body(record).includes("Record feature activated."));
    assert.ok(!body(record).includes(arrival));
    assert.deepEqual(state(arrive), ["Tubecar", recording]);
    assert.deepEqual(body(arrive).filter((text) => [arrival, ...junctionSign.map((line) => line.trim()), doorsOpen].includes(text)),
      [arrival, ...junctionSign.map((line) => line.trim()), doorsOpen]);
    assert.deepEqual(rawBody(arrive).filter((line) => junctionSign.includes(line)), junctionSign);
    assert.deepEqual(state(out), ["Tube Station", recording]);
    assert.ok(matches(out, /^You are on a central platform between four sets of tracks\./));
    assert.deepEqual(rawBody(out).filter((line) => junctionSign.includes(line)), junctionSign);
    assert.deepEqual(state(off), ["Tube Station", normal]);
    assert.ok(body(off).includes("Record feature deactivated."));
    assert.deepEqual([up, southeast, park].map(state), [["Skybus Terminal", normal], ["Main & Kennedy", normal], ["Kennedy Park", normal]]);
    for (const [name, turn] of Object.entries({ carAvailable: available, board, onboardDeparture: departure, record, onboardArrival: arrive, junctionPlatform: out, off, return: park })) {
      assert.equal(session.checkpoints[name], turn.submittedInputId);
    }
    assert.deepEqual(session.surfaceAudit.map(({ name }) => name), ["universityStreet", "universityPlatform", "record", "onboardArrival", "off", "return"]);
    if (session.controls === "mixed") {
      const draft = session.submissions[96];
      assert.equal(draft.method, "guided-map-form");
      assert.deepEqual(session.guidedDraft, {
        landmark: "Parkview Apartments entrance, fieldwork destination",
        inputId: draft.submittedInputId,
        command: draft.command,
      });
      for (const turn of [record, off]) {
        assert.equal(session.submissions.find(({ submittedInputId }) => submittedInputId === turn.submittedInputId).method, "quick-action");
      }
    }
    for (const { name, inputBefore, inputAfter } of session.surfaceAudit) {
      assert.equal(inputBefore, inputAfter);
      assert.equal(inputAfter, turns.find((turn) => turn.submittedInputId === session.checkpoints[name]).nextInputId);
    }
    assert.ok(turns.every(({ status }) => status.date.endsWith("/2041")));
  }

  const [platform, refused] = ["station-only", "in-transit-exit"].map((kind) => transit.probes.find((session) => session.kind === kind));
  assert.ok(platform && refused);
  for (const session of [platform, refused]) {
    assert.deepEqual(normalize(session.submittedCommands.slice(0, 7)), expectedPrefix.slice(0, 7));
  }
  const probeTurn = (session, name) => session.observations.find(({ submittedInputId }) => submittedInputId === session.checkpoints[name]);
  const noTrain = probeTurn(platform, "noTrain");
  assert.equal(noTrain.command, "IN");
  assert.deepEqual(state(noTrain), ["Tube Station", normal]);
  assert.ok(body(noTrain).includes("There's no train here at the moment."));
  const platformDeparture = probeTurn(platform, "platformDeparture");
  assert.deepEqual(state(platformDeparture), ["Tube Station", recording]);
  assert.ok(matches(platformDeparture, depart));
  assert.ok(platform.observations.every(({ status }) => status.location !== "Tubecar"));
  assert.ok(body(platform.observations.at(-1)).includes("Record feature deactivated."));
  const onboardDeparture = probeTurn(refused, "onboardDeparture");
  const exit = refused.observations.at(-1);
  assert.ok(matches(onboardDeparture, depart));
  assert.equal(onboardDeparture.nextInputId, exit.submittedInputId);
  assert.equal(exit.command, "OUT");
  assert.deepEqual(state(exit), ["Tubecar", normal]);
  assert.ok(body(exit).includes("You can't leave the tubecar between stations!"));
});

test("projects approved cinema leaves with observation-time room scope and exact qualifiers", async () => {
  const f = JSON.parse(await readFile(new URL("./fixtures/parchment-cinema-recording-a-observed.json", import.meta.url), "utf8"));
  const packet = await readFile(new URL("../docs/cinema-copy-packet.md", import.meta.url), "utf8");
  const approved = new Map(packet.split("\n").filter(line => /^\| [HDNR]\d;/.test(line)).map(line => {
    const cells = line.split("|"); return [cells[2].trim().slice(1, -1), { text: cells[3].trim().slice(1, -1), fresh: !cells[1].trim().startsWith("R"), title: cells[1].includes("title") }];
  }));
  assert.equal(approved.size, 16);
  for (const turn of [...f.sessions.flatMap(s => s.observations.slice(80)), f.noTicketProbe.observations[11]]) {
    const raw = turn.presentation.lines.slice(1, -1);
    const history = reconcilePresentationHistory([], turn.presentation, { cinema2041: turn.roomId }).history;
    const blocks = projectPresentationHistory(history, "ja")[0].blocks.slice(1);
    assert.deepEqual(blocks.map(b => b.text), raw.map(l => approved.get(l.text)?.text ?? l.text.trim()), turn.command);
    assert.deepEqual(blocks.map(b => b.sourceLines), raw.map((_, i) => [i + 1]));
    for (const [i, line] of raw.entries()) {
      if (approved.get(line.text)?.fresh) {
        assert.equal(blocks[i].kind, approved.get(line.text).title ? "title" : "prose");
        assert.equal(observedStoryLeafTranslation(line.text, "ja", "UNAPPROVED"), undefined);
        assert.equal(observedStoryLeafTranslation(`${line.text} Unknown variant.`, "ja", turn.command), undefined);
        for (const room of [undefined, "UNKNOWN", "MOVIE-THEATRE", turn.roomId === "CINEMA" ? "MUSEUM-ENTRANCE" : "CINEMA"]) {
          const unknown = projectPresentationHistory(reconcilePresentationHistory([], turn.presentation, { cinema2041: room }).history, "ja")[0].blocks;
          assert.equal(unknown.find(b => b.canonicalText === line.text)?.text, line.text);
        }
      }
    }
  }
  const movie = f.sessions[0].observations[87].presentation;
  const accepted = reconcilePresentationHistory([], movie, { cinema2041: "CINEMA" }).history;
  const later = structuredClone(movie); later.lines.at(-1).id = "movie-unknown-year";
  const both = reconcilePresentationHistory(accepted, later).history;
  const ja = projectPresentationHistory(both, "ja");
  assert.equal(ja[0].blocks.find(b => b.canonicalText === "Movie Theatre").text, "上映室");
  assert.equal(ja[1].blocks.find(b => b.canonicalText === "Movie Theatre").text, "Movie Theatre");
  assert.match(projectPresentationHistory(both, "en")[0].blocks.map(b => b.text).join("\n"), /Movie Theatre/);
  assert.deepEqual(projectPresentationHistory(both, "ja"), ja);
  const restored = structuredClone(later); restored.lines[0].text = ">RESTORE"; restored.lines.at(-1).id = "movie-restore";
  assert.equal(reconcilePresentationHistory(both, restored).history.length, 1);
  assert.equal(reconcilePresentationHistory(both, f.sessions[0].startup.before.presentation, { openingRestart: true }).history.length, 1);
  const purchase = f.sessions[0].observations[85].presentation.lines[1].text;
  assert.equal(observedStoryLeafTranslation(purchase.replace("$554", "$539"), "ja", "BUY TICKET"), undefined);
  assert.equal(localizeSimulationPlace("ja", "Cinema"), "映画館");
  assert.equal(localizeSimulationPlace("ja", "Museum Entrance"), "博物館入口");
  assert.equal(localizeSimulationPlace("ja", "Movie Theatre"), "Movie Theatre");
  assert.equal(localizeSimulationMapLabel("ja", "movie", "Cinema"), "映画館");
  assert.equal(localizeSimulationMapLabel("ja", "railroad", "Railroad Museum"), "Railroad Museum");
});

test("counts only the current complete cinema turn recorded before and after watching", async () => {
  const { createCinemaRecordingState, observeCinemaRecording } = await import("../app/cinema-recording.ts");
  const f = JSON.parse(await readFile(new URL("./fixtures/parchment-cinema-recording-a-observed.json", import.meta.url), "utf8"));
  const turn = (i, changes = {}) => ({ eligible: true, roomId: "CINEMA", hasStatus: true, recording: i === 86 || i === 87, acceptsInput: true, presentation: f.sessions[0].observations[i].presentation, ...changes });
  let s = createCinemaRecordingState();
  s = observeCinemaRecording(s, turn(85)); assert.equal(s.complete, false);
  s = observeCinemaRecording(s, turn(86)); assert.equal(s.complete, false);
  s = observeCinemaRecording(s, turn(87)); assert.equal(s.complete, true);
  s = observeCinemaRecording(s, turn(89)); assert.equal(s.complete, true);
  for (const change of [{ recording: false }, { eligible: false }, { roomId: "MOVIE-THEATRE" }, { hasStatus: false }, { acceptsInput: false }]) {
    let negative = observeCinemaRecording(createCinemaRecordingState(), turn(86));
    negative = observeCinemaRecording(negative, turn(87, change)); assert.equal(negative.complete, false, JSON.stringify(change));
  }
  let unrecorded = observeCinemaRecording(createCinemaRecordingState(), turn(87, { recording: false }));
  unrecorded = observeCinemaRecording(unrecorded, turn(86));
  unrecorded = observeCinemaRecording(unrecorded, turn(87)); assert.equal(unrecorded.complete, false, "late RECORD and repeated old movie cannot count");
  let heading = observeCinemaRecording(createCinemaRecordingState(), turn(86));
  heading = observeCinemaRecording(heading, turn(89, { recording: true })); assert.equal(heading.complete, false);
  const quoted = structuredClone(f.sessions[0].observations[87].presentation);
  quoted.lines[4].text = `Someone quotes: ${quoted.lines[4].text}`;
  heading = observeCinemaRecording(heading, turn(87, { presentation: quoted })); assert.equal(heading.complete, false);
  for (const alter of [
    p => { p.lines[4].text = "WARNING: Deactivating record feature."; },
    p => { p.lines[3].text = "Movie Theatre Annex"; },
    p => { p.activeInput.kind = "char"; },
    p => { p.terminalLine--; },
    p => { delete p.lines[0].id; },
  ]) {
    const malformed = structuredClone(f.sessions[0].observations[87].presentation); alter(malformed);
    const before = observeCinemaRecording(createCinemaRecordingState(), turn(86));
    assert.equal(observeCinemaRecording(before, turn(87, { presentation: malformed })).complete, false);
  }

});

test("keeps newly approved cinema return aliases scoped to their observed rooms", async () => {
  const f = JSON.parse(await readFile(new URL("./fixtures/parchment-cinema-recording-a-observed.json", import.meta.url), "utf8"));
  for (const i of [81, 91, 93]) {
    const turn = f.sessions[1].observations[i];
    const known = projectPresentationHistory(reconcilePresentationHistory([], turn.presentation, { cinema2041: turn.roomId }).history, "ja")[0].blocks;
    const unknown = projectPresentationHistory(reconcilePresentationHistory([], turn.presentation, { cinema2041: "UNKNOWN" }).history, "ja")[0].blocks;
    for (const line of turn.presentation.lines.slice(1, -1).filter(l => l.text.trim())) {
      assert.notEqual(known.find(b => b.canonicalText === line.text)?.text, line.text);
      assert.equal(unknown.find(b => b.canonicalText === line.text)?.text, line.text);
    }
  }
});

test("projects approved home leaves by exact command and stored observation room", async () => {
  const { readHomeCopy } = await import("./e2e/home-copy-expectations.ts");
  const expectedCopy = await readHomeCopy();
  const data = JSON.parse(await readFile(new URL("./fixtures/parchment-home-runtime-observed.json", import.meta.url), "utf8"));
  const packet = await readFile(new URL("../docs/home-copy-packet.md", import.meta.url), "utf8");
  const section = packet.split("## 初回2041年の原作本文")[1].split("## 既承認")[0];
  const sessions = { S1: data.sessions[0], S2: data.sessions[1], P: data.lockedDoorProbe };
  const codes = (cell) => [...cell.matchAll(/\x60([^\x60]+)\x60/g)].map((match) => match[1]);
  const render = (turn, room = turn.roomId) => projectPresentationHistory(
    reconcilePresentationHistory([], turn.presentation, room ? { home2041: room } : {}).history, "ja",
  )[0].blocks;

  let verified = 0;
  for (const row of section.split("\n").filter((line) => /^\| \x60/.test(line))) {
    const [, id, refs, english, japanese, room, commands] = row.split("|").map(codes);
    for (const reference of refs) {
      const [session, i, line] = reference.split(":");
      const turn = sessions[session].observations[i];
      assert.equal(turn.roomId, room[0]);
      assert.equal(turn.presentation.lines[line].text, english[0]);
      assert.ok(commands.includes(turn.command.toUpperCase()));
      assert.equal(expectedCopy(english[0], turn.roomId, turn.command), japanese[0], reference);
      const block = render(turn).find(({ sourceLines }) => sourceLines.length === 1 && sourceLines[0] === Number(line));
      assert.equal(block?.text, japanese[0], reference);
      assert.equal(block?.contentId, "part1.simulation.home." + id[0]);
      const unscoped = render(turn, "UNKNOWN");
      assert.ok(unscoped.some(({ text }) => text.includes(english[0])), reference);
      verified++;
    }
  }
  assert.equal(verified, 59);

  const target = data.sessions[0].observations[98];
  const apartment = data.sessions[0].observations[100];
  const history = reconcilePresentationHistory([], target.presentation, { home2041: target.roomId }).history;
  const repeated = reconcilePresentationHistory(history, target.presentation, { home2041: apartment.roomId }).history;
  assert.equal(projectPresentationHistory(repeated, "ja")[0].blocks[1].contentId, "part1.simulation.home.building-door-opens");
  assert.equal(render(apartment)[1].contentId, "part1.simulation.home.apartment-door-opens");
  const generic = structuredClone(target);
  generic.presentation.lines[0].text = ">OPEN DOOR";
  assert.ok(render(generic).some(({ text }) => text === "The door opens."));

  const recordedLook = sessions.S2.observations[103];
  const readingLine = recordedLook.presentation.lines[8];
  const readingTranslation = "ジルが本を手に取り、ソファに腰を下ろして読み始める。";
  const recordingStarted = structuredClone(sessions.S2.observations[102]);
  const recordingPresentation = recordingStarted.presentation;
  // Full CI observed this timed interrupt on RECORD. Reuse the fixture leaf
  // to reproduce the command boundary without depending on the story clock.
  recordingPresentation.lines.splice(-1, 0, readingLine, recordedLook.presentation.lines[9]);
  recordingPresentation.terminalLine = recordingPresentation.activeInput.line = recordingPresentation.lines.length - 1;
  const readingBlock = (turn) => render(turn).find(({ canonicalText }) => canonicalText === readingLine.text);
  assert.equal(readingBlock(recordingStarted)?.text, readingLine.text);
  assert.equal(expectedCopy(readingLine.text, recordingStarted.roomId, recordingStarted.command), undefined);
  assert.equal(readingBlock(recordedLook)?.text, readingTranslation);
  assert.equal(expectedCopy(readingLine.text, recordedLook.roomId, recordedLook.command), readingTranslation);
  assert.equal(expectedCopy(readingLine.text, "PARKVIEW-HALL", recordedLook.command), undefined);
  assert.equal(localizeSimulationPlace("ja", "Living Room"), "Living Room");
  assert.equal(localizeSimulationPlace("ja", "Living Room", true), "居間");
});

test("credits home recording only after a fresh recorded living-room LOOK and confirmed OFF", async () => {
  const { createHomeRecordingState, observeHomeRecording } = await import("../app/home-recording.ts");
  const { sessions: [session] } = JSON.parse(await readFile(new URL("./fixtures/parchment-home-runtime-observed.json", import.meta.url), "utf8"));
  const [entry, on, look, off, returned] = session.observations.slice(101, 106);
  const observe = (state, turn, changes = {}) => observeHomeRecording(state, {
    eligible: true, roomId: turn.roomId, hasStatus: true, acceptsInput: true,
    recording: turn.status.mode.includes("(recording)"), presentation: turn.presentation, ...changes,
  });
  const initial = createHomeRecordingState();
  const started = observe(initial, on);
  const looked = observe(started, look);
  assert.equal(looked.complete, false);
  const complete = observe(looked, off);
  assert.equal(complete.complete, true);
  assert.equal(observe(complete, returned).complete, true);
  assert.equal(observe(complete, returned, { eligible: false }).complete, true);
  assert.equal(createHomeRecordingState().complete, false);

  const strip = (turn, predicate) => {
    const result = structuredClone(turn);
    const p = result.presentation;
    p.lines = p.lines.filter(predicate);
    p.terminalLine = p.activeInput.line = p.lines.length - 1;
    return result;
  };
  const headingOnly = strip(look, (_line, i, lines) => i < 2 || i === lines.length - 1);
  const warning = (text) => {
    const result = structuredClone(look), p = result.presentation;
    p.lines.splice(-1, 0, { ...p.lines[2], id: "warning", text });
    p.terminalLine = ++p.activeInput.line;
    return result;
  };
  for (const [turn, changes] of [
    [entry, { recording: true }], [headingOnly, {}], [look, { recording: false }],
    [look, { roomId: "PARKVIEW-APARTMENTS" }], [look, { roomId: "PARKVIEW-HALL" }],
    [look, { eligible: false }], [look, { hasStatus: false }], [look, { acceptsInput: false }],
    [look, { presentation: null }], [warning("WARNING: Record buffer full."), {}],
    [warning("Auto-deactivation of record feature."), {}], [warning("WARNING: Deactivating record feature."), {}],
  ]) {
    assert.equal(observe(observe(started, turn, changes), off).complete, false, JSON.stringify(changes));
  }
  assert.equal(observe(observe(started, warning("WARNING: Record buffer is now half-full.")), off).complete, true);
  const old = observe(initial, look, { recording: false });
  assert.equal(observe(observe(observe(old, on), look), off).complete, false);
  assert.equal(observe(observe(observe(initial, look), on), off).complete, false);
  assert.equal(observe(observe(initial, on, { roomId: "PARKVIEW-HALL" }), look).complete, false);
  assert.equal(observe(looked, off, { recording: true }).complete, false);
  assert.equal(observe(looked, off, { roomId: "PARKVIEW-HALL" }).complete, false);
  assert.equal(observe(looked, strip(off, (_line, i) => i !== 1)).complete, false);
  assert.deepEqual(observe(looked, look), looked);
});

test("transit copy stays within the adopted first-2041 scope", async () => {
  const data = JSON.parse(await readFile(new URL("./fixtures/parchment-transit-runtime-observed.json", import.meta.url), "utf8"));
  const packet = await readFile(new URL("../docs/transit-copy-packet.md", import.meta.url), "utf8");
  const tables = packet.split("## 地上から University ホームへ")[1].split("## 看板と履歴")[0];
  const sessions = { S1: data.sessions[0], S2: data.sessions[1], P1: data.probes[0], P2: data.probes[1] };
  const codes = (cell) => [...cell.matchAll(/\x60([^\x60]+)\x60/g)].map((match) => match[1]);
  const stored = (presentation, room, history = []) =>
    reconcilePresentationHistory(history, presentation, { transit2041: room }).history;
  const render = (presentation, room, locale = "ja") => projectPresentationHistory(stored(presentation, room), locale)[0].blocks;
  const transitBlock = (block) => block.contentId?.startsWith("part1.simulation.transit.");

  let verified = 0;
  for (const row of tables.split("\n").filter((line) => /^\| \x60/.test(line))) {
    const [, [id], refs, [english], [japanese], [room], [approvedCommands]] = row.split("|").map(codes);
    for (const reference of refs) {
      const [session, indices, line] = reference.split(":");
      const [start, end = start] = indices.split("–").map(Number);
      const sourceLine = Number(line);
      for (let index = start; index <= end; index++) {
        const turn = sessions[session].observations[index];
        const { presentation } = turn;
        assert.ok(approvedCommands.split(" / ").includes(turn.command.toUpperCase()), reference);
        assert.equal(presentation.lines[sourceLine].text, english, reference);
        const blocks = render(presentation, room);
        const block = blocks.find(({ sourceLines }) => sourceLines.length === 1 && sourceLines[0] === sourceLine);
        assert.equal(block?.canonicalText, english, reference);
        if (japanese === "英語表示") {
          assert.equal(block?.text, english, reference);
          assert.equal(block?.contentId, undefined, reference);
        } else {
          assert.equal(block?.text, japanese, reference);
          assert.equal(block?.contentId, "part1.simulation.transit." + id, reference);
          assert.equal(block?.kind, id.endsWith("-heading") ? "title" : "prose", reference);
          const englishBlock = render(presentation, room, "en").find(({ sourceLines }) => sourceLines.length === 1 && sourceLines[0] === sourceLine);
          assert.equal(englishBlock?.text, english, reference);
        }
        assert.equal(render(presentation, undefined).some(transitBlock), false, reference);
        assert.equal(render(presentation, "TUBE-AT-PARK").some(transitBlock), false, reference);
        verified++;
      }
    }
  }
  assert.equal(verified, 129);

  const withEcho = (presentation, command) => {
    const copy = structuredClone(presentation);
    copy.lines[0].text = `>${command}`;
    copy.lines[0].runs.find((run) => run.classes.includes("Style_input")).text = command;
    return copy;
  };
  const { observations } = data.sessions[0];
  for (const [index, room, command, id] of [
    [111, "ELM-AND-PARK", "SouthWest", "elm-park-heading"],
    [112, "ELM-AND-UNIVERSITY", "west", "university-street-heading"],
    [134, "MAIN-AND-KENNEDY", "SouthEast", "main-kennedy-heading"],
    [135, "KENNEDY-PARK", "southwest", "kennedy-park-heading"],
  ]) {
    const alias = render(withEcho(observations[index].presentation, command), room);
    assert.equal(alias[1].contentId, "part1.simulation.transit." + id);
  }

  const { presentation: arrival } = observations[130];
  const { presentation: platform } = observations[131];
  const { presentation: skybus } = observations[133];
  const inDeparture = withEcho(observations[126].presentation, "IN");
  const departureLeaf = inDeparture.lines[3].text;
  const departureBlocks = render(inDeparture, "BROWN-TUBECAR");
  assert.ok(departureBlocks.some(({ text }) => text.includes(departureLeaf)));
  assert.equal(departureBlocks.some(transitBlock), false);

  const unknownSign = structuredClone(arrival);
  unknownSign.lines[4].text = "         Skybus Terminal";
  const unmatched = render(unknownSign, "BROWN-TUBECAR")[4];
  assert.deepEqual([unmatched.contentId, unmatched.text, unmatched.canonicalText], [undefined, "         Skybus Terminal", "         Skybus Terminal"]);
  assert.equal(render(withEcho(arrival, "wait"), "BROWN-TUBECAR").some(transitBlock), false);
  assert.equal(render(withEcho(arrival, "wait  for 1 minute"), "BROWN-TUBECAR").some(transitBlock), false);
  assert.equal(render(observations[125].presentation, "RED-TUBECAR").some(transitBlock), false);

  const { presentation: university } = observations[113];
  const universityHistory = stored(university, "TUBE-AT-UNIVERSITY");
  const changedStation = structuredClone(university);
  changedStation.lines[4].text = "            (Another Station)";
  changedStation.lines[4].runs[0].text = changedStation.lines[4].text;
  changedStation.lines.splice(-1, 0, {
    ...changedStation.lines[4], id: "conflicting-response", text: "Another carriage arrives.",
    runs: [{ ...changedStation.lines[4].runs[0], text: "Another carriage arrives." }],
  });
  changedStation.terminalLine++;
  changedStation.activeInput.line++;
  const conflicting = reconcilePresentationHistory(universityHistory, changedStation);
  assert.equal(conflicting.history, universityHistory);
  assert.equal(conflicting.representable, false);
  assert.equal(projectPresentationHistory(conflicting.history, "ja")[0].blocks[4].contentId, "part1.simulation.transit.university-sign-campus");
  assert.equal(reconcilePresentationHistory(conflicting.history, university).representable, true);

  const first = stored(arrival, "BROWN-TUBECAR");
  assert.deepEqual(stored(arrival, "TUBE-JUNCTION", first), first);
  assert.equal(stored(arrival, "BROWN-TUBECAR", stored(arrival, undefined))[0].transit2041, undefined);
  const enriched = structuredClone(arrival);
  enriched.lines.unshift({ ...enriched.lines[1], id: "older-output", text: "An older response." });
  enriched.terminalLine++;
  enriched.activeInput.line++;
  const restyled = structuredClone(enriched);
  restyled.lines[5].runs[0].classes.push("Style_subheader");
  const conflictingStyle = reconcilePresentationHistory(first, restyled);
  assert.equal(conflictingStyle.history, first);
  assert.equal(conflictingStyle.representable, false);
  let history = stored(enriched, "TUBE-JUNCTION", first);
  assert.equal(history.length, 1);
  assert.equal(history[0].presentation, enriched);
  history = stored(platform, "TUBE-JUNCTION", history);
  history = stored(skybus, "SKYBUS-TERMINAL", history);
  history = stored(observations[135].presentation, "KENNEDY-PARK", history);
  assert.deepEqual(history.map((entry) => entry.transit2041), ["BROWN-TUBECAR", "TUBE-JUNCTION", "SKYBUS-TERMINAL", "KENNEDY-PARK"]);

  const japanese = projectPresentationHistory(history, "ja");
  assert.deepEqual(japanese[0].blocks.map(({ kind }) => kind), ["command", "prose", "spacer", "prose", "prose", "prose", "prose", "spacer"]);
  assert.equal(japanese[0].blocks[4].contentId, "part1.simulation.transit.brown-junction-sign-terminal");
  assert.equal(japanese[1].blocks[3].contentId, "part1.simulation.transit.junction-sign-terminal");
  assert.equal(japanese[2].blocks[1].contentId, "part1.simulation.transit.skybus-heading");
  assert.equal(projectPresentationHistory(history, "en")[0].blocks[4].text, "          Skybus Terminal");
  assert.deepEqual(projectPresentationHistory(history, "ja"), japanese);
});

const readTransitUnitFixture = async () => JSON.parse(await readFile(
  new URL("./fixtures/parchment-transit-runtime-observed.json", import.meta.url), "utf8",
));

const editTransitTurn = (turn, editLines) => {
  const result = structuredClone(turn);
  const p = result.presentation;
  editLines(p.lines);
  p.terminalLine = p.activeInput.line = p.lines.length - 1;
  return result;
};

const addTransitLeaves = (turn, ...texts) => editTransitTurn(turn, lines => {
  lines.splice(-1, 0, ...texts.map((text, index) => ({ ...lines[1], id: "test-leaf-" + index, text })));
});

test("transit observation rejects ambiguous or stale station evidence", async () => {
  const { createTransitObservationState, observeTransit } = await import("../app/transit-observation.ts");
  const { sessions: [{ observations: turns }], probes } = await readTransitUnitFixture();
  const observe = (state, turn, changes = {}) => observeTransit(state, {
    eligible: true, priorRoomId: state.roomId, statusLocation: turn.status.location.toUpperCase(),
    hasStatus: true, acceptsInput: true, presentation: turn.presentation, ...changes,
  });
  const initial = createTransitObservationState();
  const university = observe(initial, turns[113], { priorRoomId: "ELM-AND-UNIVERSITY" });
  assert.equal(university.roomId, "TUBE-AT-UNIVERSITY");
  assert.equal(university.canWait, true);
  assert.equal(university.canBoard, false);

  // T1 capture admits the source's already-waiting carriage on the entry turn.
  const waitingCar = "A tubecar, its doors open, is waiting on the tracks to the southeast.";
  const universityDeparture = turns[126].presentation.lines[3].text;
  const enter = turn => observe(initial, turn, { priorRoomId: "ELM-AND-UNIVERSITY" });
  assert.equal(enter(addTransitLeaves(turns[113], waitingCar)).canBoard, true);
  const trainLeftOnEntry = enter(addTransitLeaves(turns[113], waitingCar, universityDeparture));
  assert.equal(trainLeftOnEntry.roomId, "TUBE-AT-UNIVERSITY");
  assert.equal(trainLeftOnEntry.canWait, true);
  assert.equal(trainLeftOnEntry.canBoard, false);
  const otherTracks = addTransitLeaves(turns[113], waitingCar.replace("southeast", "southwest"));
  assert.equal(enter(otherTracks).canBoard, false);

  const beforeTrain = turns.slice(114, 124).reduce((state, turn) => observe(state, turn), university);
  const train = observe(beforeTrain, turns[124]);
  assert.equal(train.roomId, "TUBE-AT-UNIVERSITY");
  assert.equal(train.canBoard, true);
  assert.equal(train.doorsOpen, true);
  assert.equal(observe(train, turns[124]).kind, "duplicate");
  assert.equal(observe(train, turns[124]).event, undefined);
  assert.equal(observe(train, turns[123]).canBoard, false);

  for (const changes of [
    { priorRoomId: "SKYBUS-TERMINAL" },
    { eligible: false }, { hasStatus: false },
    { statusLocation: "Tubecar" }, { acceptsInput: false },
  ]) {
    assert.equal(observe(initial, turns[113], { priorRoomId: "ELM-AND-UNIVERSITY", ...changes }).roomId, undefined);
  }
  const wrongUniversity = editTransitTurn(turns[113], lines => { lines[4].text = "  (Eastbound Terminus)"; });
  assert.equal(observe(initial, wrongUniversity, { priorRoomId: "ELM-AND-UNIVERSITY" }).roomId, undefined);
  const samePrompt = editTransitTurn(turns[124], lines => { lines.at(-1).id = lines[0].id; });
  assert.equal(observe(beforeTrain, samePrompt).canBoard, false);
  const charInput = structuredClone(turns[124]);
  charInput.presentation.activeInput.kind = "char";
  assert.equal(observe(beforeTrain, charInput).roomId, undefined);
  const statusGap = observe(train, turns[124], { hasStatus: false });
  assert.equal(observe(statusGap, turns[124]).canBoard, false);

  const staleWindow = editTransitTurn(turns[125], lines => {
    lines.unshift(...turns[124].presentation.lines.slice(0, -1));
    const echo = lines.findLast(line => line.text === ">IN");
    echo.text = ">LOOK";
    echo.runs.find(run => run.classes.includes("Style_input")).text = "LOOK";
  });
  assert.equal(observe(train, staleWindow).roomId, undefined);
  assert.equal(observe(beforeTrain, turns[125]).roomId, undefined);
  const onboard = observe(train, turns[125]);
  assert.equal(onboard.roomId, "BROWN-TUBECAR");
  assert.equal(onboard.atStation, "TUBE-AT-UNIVERSITY");
  assert.equal(onboard.canWait, true);
  const moving = observe(onboard, turns[126]);
  assert.equal(moving.event, "departed-university-onboard");
  assert.equal(moving.atStation, false);
  assert.equal(moving.doorsOpen, false);
  assert.equal(moving.canWait, true);
  assert.equal(moving.canAlight, false);
  const sameInDeparture = observe(train, addTransitLeaves(turns[125], universityDeparture));
  assert.equal(sameInDeparture.event, "departed-university-onboard");
  assert.equal(sameInDeparture.atStation, false);
  assert.equal(sameInDeparture.turn.command, "IN");
  const closedCar = editTransitTurn(turns[125], lines => { lines[2].text = lines[2].text.replace("open.", "closed."); });
  assert.equal(observe(train, closedCar).roomId, undefined);
  assert.equal(observe(train, addTransitLeaves(closedCar, universityDeparture)).event, "departed-university-onboard");

  const stationOnly = probes[0].observations;
  const stationStart = observe(initial, stationOnly[9], { priorRoomId: "ELM-AND-UNIVERSITY" });
  const platformDeparture = stationOnly.slice(10, 17).reduce((state, turn) => observe(state, turn), stationStart);
  assert.equal(platformDeparture.roomId, "TUBE-AT-UNIVERSITY");
  assert.equal(platformDeparture.event, "departed-university-platform");
  assert.equal(platformDeparture.canBoard, false);
  const staleBoard = observe(
    stationOnly.slice(10, 15).reduce((state, turn) => observe(state, turn), stationStart),
    stationOnly[15],
  );
  assert.equal(staleBoard.canBoard, false);

  const beforeArrival = turns.slice(127, 130).reduce((state, turn) => observe(state, turn), moving);
  const wrongJunction = editTransitTurn(turns[130], lines => { lines[4].text = "  Other Station"; });
  assert.equal(observe(beforeArrival, wrongJunction).roomId, undefined);
  const missingDoors = editTransitTurn(turns[130], lines => { lines.splice(6, 1); });
  assert.equal(observe(beforeArrival, missingDoors).canAlight, false);
  const arrival = observe(beforeArrival, turns[130]);
  assert.equal(arrival.roomId, "BROWN-TUBECAR");
  assert.equal(arrival.atStation, "TUBE-JUNCTION");
  assert.equal(arrival.event, "arrived-junction-onboard");
  assert.equal(arrival.canAlight, true);
  assert.equal(arrival.canWait, false);
  const gap = observe(arrival, turns[131], { acceptsInput: false });
  assert.equal(gap.canAlight, false);
  assert.equal(observe(gap, turns[130]).canAlight, false);
  assert.equal(observe(gap, turns[131]).roomId, undefined);
  assert.equal(observe(beforeArrival, turns[131]).roomId, undefined);
  const exit = observe(arrival, turns[131]);
  assert.equal(exit.roomId, "TUBE-JUNCTION");
  assert.equal(exit.event, "alighted-junction");
  assert.equal(exit.canBoard, false);
  const off = observe(exit, turns[132]);
  assert.equal(off.roomId, "TUBE-JUNCTION");
  assert.equal(off.canBoard, false);
});

test("transit recording requires a new onboard arrival and explicit stop", async () => {
  const { createTransitObservationState, observeTransit } = await import("../app/transit-observation.ts");
  const { createTransitRecordingState, observeTransitRecording } = await import("../app/transit-recording.ts");
  const { sessions: [{ observations: turns }], probes } = await readTransitUnitFixture();
  const initial = { transit: createTransitObservationState(), recording: createTransitRecordingState() };
  const observe = (state, turn, changes = {}) => {
    const input = {
      eligible: true, priorRoomId: state.transit.roomId, statusLocation: turn.status.location, hasStatus: true,
      acceptsInput: true, recording: turn.status.mode.includes("(recording)"), presentation: turn.presentation, ...changes,
    };
    const transit = observeTransit(state.transit, input);
    return { transit, recording: observeTransitRecording(state.recording, { ...input, transit }) };
  };
  const entry = observe(initial, turns[113], { priorRoomId: "ELM-AND-UNIVERSITY" });
  const beforeStart = turns.slice(114, 129).reduce((state, turn) => observe(state, turn), entry);
  const started = observe(beforeStart, turns[129]);
  const arrived = observe(started, turns[130]);
  const exited = observe(arrived, turns[131]);
  assert.equal(exited.recording.complete, false);
  const complete = observe(exited, turns[132]);
  assert.equal(complete.recording.complete, true);
  assert.equal(observe(complete, turns[133], { eligible: false }).recording.complete, true);

  // Move the fixture's RECORD turn to the University stop while preserving each prompt-to-echo link.
  const afterBoarding = turns.slice(114, 126).reduce((state, turn) => observe(state, turn), entry);
  const earlyRecord = editTransitTurn(turns[129], lines => {
    lines[0].id = turns[126].presentation.lines[0].id;
    lines.at(-1).id = "early-record-prompt";
  });
  const departure = editTransitTurn(turns[126], lines => { lines[0].id = "early-record-prompt"; });
  const earlyStart = observe(afterBoarding, earlyRecord);
  const earlyArrival = editTransitTurn(turns[130], lines => { lines[0].id = turns[129].presentation.lines[0].id; });
  const finishEarly = state => [turns[127], turns[128], earlyArrival, turns[131], turns[132]].reduce(
    (next, turn, i) => observe(next, turn, i < 2 ? { recording: true } : {}),
    state,
  ).recording.complete;
  assert.equal(finishEarly(observe(earlyStart, departure, { recording: true })), true);
  assert.equal(finishEarly(observe(earlyStart, departure, { recording: false })), false);
  const prematureStop = editTransitTurn(departure, lines => {
    lines[0].text = ">RECORD OFF";
    lines[0].runs.find(run => run.classes.includes("Style_input")).text = "RECORD OFF";
    lines[1].text = "Record feature deactivated.";
  });
  assert.equal(finishEarly(observe(earlyStart, prematureStop, { recording: true })), false);

  assert.equal(observe(observe(started, turns[129]), turns[130]).recording.complete, false);
  assert.equal(observe(observe(observe(started, turns[130]), turns[130]), turns[131]).recording.complete, false);
  assert.equal(observe(observe(observe(observe(started, turns[130]), turns[130]), turns[131]), turns[132]).recording.complete, true);
  assert.equal(createTransitRecordingState().complete, false);

  const finish = state => observe(observe(state, turns[131]), turns[132]).recording.complete;
  for (const changes of [
    { recording: false }, { hasStatus: false }, { acceptsInput: false },
    { presentation: null }, { eligible: false }, { statusLocation: "Tube Station" },
  ]) {
    assert.equal(finish(observe(started, turns[130], changes)), false, JSON.stringify(changes));
  }
  assert.equal(finish(observe(observe(started, turns[130], { hasStatus: false }), turns[130])), false);
  assert.equal(finish(observe(observe(beforeStart, turns[129], { recording: false }), turns[130])), false);
  assert.equal(finish(observe(observe(beforeStart, turns[129], { presentation: null }), turns[130])), false);
  const arrivalWithRecord = addTransitLeaves(turns[129], ...turns[130].presentation.lines.slice(3, 7).map(line => line.text));
  assert.equal(finish(observe(observe(beforeStart, arrivalWithRecord), turns[130])), false);
  const arrivalWithRepeatedRecord = editTransitTurn(arrivalWithRecord, lines => {
    lines[0].id = turns[130].presentation.lines[0].id;
    lines.at(-1).id = turns[130].presentation.lines.at(-1).id;
  });
  assert.equal(finish(observe(started, arrivalWithRepeatedRecord)), false);
  const departureAfterArrival = addTransitLeaves(turns[130], "The doors of the brown tubecar slide shut, and it glides out of the station.");
  assert.equal(finish(observe(started, departureAfterArrival)), false);

  const half = "WARNING: Record buffer is now half-full.";
  const full = "WARNING: Record buffer full. Auto-deactivation of record feature.";
  assert.equal(finish(observe(started, addTransitLeaves(turns[130], half))), true);
  assert.equal(finish(observe(started, addTransitLeaves(turns[130], full))), false);
  assert.equal(observe(observe(arrived, addTransitLeaves(turns[131], full)), turns[132]).recording.complete, false);
  assert.equal(observe(exited, addTransitLeaves(turns[132], full)).recording.complete, false);
  assert.equal(observe(exited, turns[132], { recording: true }).recording.complete, false);
  const noExplicitStop = editTransitTurn(turns[132], lines => { lines.splice(1, 1); });
  assert.equal(observe(exited, noExplicitStop).recording.complete, false);
  assert.equal(observe(observe(arrived, turns[131], { recording: false }), turns[132]).recording.complete, false);

  const nonrecorded = [turns[129], turns[130], turns[131], turns[132]].reduce(
    (state, turn) => observe(state, turn, { recording: false }), beforeStart,
  );
  assert.equal(nonrecorded.recording.complete, false);
  const platformTurns = probes[0].observations;
  const platform = observe(initial, platformTurns[9], { priorRoomId: "ELM-AND-UNIVERSITY" });
  assert.equal(platformTurns.slice(10, 18).reduce((state, turn) => observe(state, turn), platform).recording.complete, false);
});

const readFirstReviewFixture = async () => {
  const path = new URL("./fixtures/parchment-first-review-runtime-observed.json", import.meta.url);
  await assert.doesNotReject(access(path), "The first-review capture must be present.");
  return JSON.parse(await readFile(path, "utf8"));
};

test("retains first review success and missing-transit evidence", async () => {
  const evidence = await readFirstReviewFixture();
  const accepted = await readTransitUnitFixture();
  assert.equal(evidence.canonicalSha256, accepted.canonicalSha256);
  assert.deepEqual(evidence.sessions.map(({ controls, recordTransit, review }) =>
    [controls, recordTransit, review.result]), [
    ["form", true, "success"], ["mixed", true, "success"], ["mixed", false, "missing-transit"],
  ]);
  assert.equal(new Set([...evidence.sessions, ...evidence.probes].map(({ id }) => id)).size,
    evidence.sessions.length + evidence.probes.length);
  for (const session of evidence.sessions) {
    const { controls, recordTransit, submittedCommands, submissions, observations, startup, bridgeCommands, review } = session;
    const transit = accepted.sessions.find((entry) => entry.controls === controls);
    const expected = [...transit.submittedCommands];
    expected[6] = submittedCommands[6];
    assert.match(expected[6], /^\d+$/);
    if (!recordTransit) {
      expected[129] = "WAIT FOR 1 MINUTE";
      expected.splice(132, 1);
    }
    assert.deepEqual(submittedCommands, expected);
    assert.equal(submissions.length, recordTransit ? 136 : 135);
    assert.deepEqual(submissions.map(({ command }) => command), expected);
    for (const [index, submission] of submissions.entries()) {
      const turn = observations[index];
      assert.equal(submission.submittedInputId, index ? submissions[index - 1].nextInputId : startup.nextInputId);
      assert.equal(submission.nextInputId, turn.nextInputId);
      const prior = transit.observations[!recordTransit && index >= 132 ? index + 1 : index];
      assert.equal(turn.status.location, prior.status.location);
      assert.equal(turn.status.mode, !recordTransit && index >= 129 && index <= 131 ? "Simulation Mode" : prior.status.mode);
    }
    if (controls === "mixed") assert.match(session.auxiliaryChecklist, recordTransit ? /^9\/9 / : /^8\/9 /);
    assert.equal(startup.before.statusText.includes("* PART I *"), true);
    assert.equal(startup.nextInputId, submissions[0].submittedInputId);
    assert.equal(submissions.at(-1).nextInputId, review.startInputId);
    assert.deepEqual(observations.at(-1).status, review.prefixStatus);
    assert.equal(review.steps[0].request.value, "ABORT");
    const lineRequests = review.steps.filter(({ request }) => request.kind === "line").map(({ request }) => request.value);
    assert.deepEqual(bridgeCommands, [" ", ...submittedCommands, ...lineRequests]);
    assert.equal(lineRequests.filter((value) => value === "PEOF").length, 1);
    assert.ok(review.waits.length <= 30);
    assert.ok(review.waits.reduce((sum, wait) => sum + wait.requestedMinutes, 0) <= 150);
    assert.ok(review.events.some(({ kind }) => kind === "review-started"));
    const invitation = review.events.find(({ kind }) => kind === "invited");
    assert.equal(review.steps[invitation.step + 1].request.value, "PEOF");
    const allBodies = review.steps.flatMap(({ response }) => response.map(({ text }) => text)).join("\n");
    if (recordTransit) {
      assert.match(allBodies, /An excellent job, PRISM\. We just finished viewing your recordings/);
      assert.doesNotMatch(allBodies, /there's one omission/);
    } else {
      assert.match(allBodies, /there's one omission/);
      assert.match(allBodies, /Riding some form of public transportation/);
      assert.doesNotMatch(allBodies, /An excellent job, PRISM\.|Deep into that darkness peering/);
      assert.ok(review.steps.every(({ observation }) => observation.inputKind === "line"));
      assert.deepEqual([review.endpoint.mode, review.endpoint.part, review.endpoint.inputKind],
        ["Communications Mode", "I", "line"]);
    }
  }
  assert.deepEqual(evidence.probes.map(({ kind, review }) => [kind, review.result]),
    [["pre-simulation-abort", "abort-refused"], ["many-missing", "many-missing"]]);
  assert.match(evidence.probes[0].review.steps[0].response[0].text, /^ERROR: Not currently simulating\.$/);
  const manyMissing = evidence.probes[1].review.steps.at(-1).response.map(({ text }) => text).join("\n");
  assert.match(manyMissing, /you didn't record any of the events the experts asked you for/);
  assert.match(manyMissing, /Eating a meal in a restaurant[\s\S]*Visiting your own home or living quarters/);
});

test("preserves both first review character-input boundaries", async () => {
  const { sessions } = await readFirstReviewFixture();
  for (const { review } of sessions.filter(({ recordTransit }) => recordTransit)) {
    const first = review.steps.findIndex(({ observation }) => observation.inputKind === "char");
    assert.ok(first > 0);
    const steps = review.steps.slice(first);
    assert.deepEqual(steps.map(({ request, observation }) => [request.kind, observation.inputKind]),
      [["line", "char"], ["char", "char"], ["char", "line"]]);
    assert.deepEqual(steps.slice(1).map(({ request }) => [request.method, request.key, request.value]),
      [["native-key", "Space", " "], ["native-key", "Space", " "]]);
    for (const [index, step] of review.steps.entries()) {
      const { request, observation, response } = step;
      const { presentation: p, inputId, live } = observation;
      assert.equal(request.inputId, index ? review.steps[index - 1].observation.inputId : review.startInputId);
      assert.notEqual(inputId, request.inputId);
      assert.equal(p.lines[p.activeInput.line].id, inputId);
      assert.equal(p.activeInput.kind, observation.inputKind);
      assert.equal(live.inputId, inputId);
      assert.deepEqual(response, p.lines.slice(p.lines.length - response.length));
    }
    assert.equal(new Set(review.steps.map(({ observation }) => observation.inputId)).size, review.steps.length);
    assert.equal(steps[0].echo.text, ">WAIT FOR 5 MINUTES");
    assert.match(steps[0].response[0].text, /^Time passes\.\.\.$/);
    assert.deepEqual(review.waits.at(-1), {
      step: first, requestedMinutes: 5, observedClockMinutes: null,
      continuedIntoCharacterInput: true, timePasses: true,
    });
    for (const [previous, next] of [[steps[0], steps[1]], [steps[1], steps[2]]]) {
      const before = previous.observation.live;
      const after = next.observation.live;
      assert.equal(after.buffer.id, before.buffer.id);
      assert.equal(after.buffer.host, before.buffer.host);
      assert.equal(after.grids[0].id, before.grids[0].id);
      assert.ok(after.mutations.some(({ selector, removed }) => selector === ".BufferLine" && removed.length > 0));
      assert.deepEqual(after.nativeKeys.map(({ key, code, repeat, isTrusted, target }) =>
        [key, code, repeat, isTrusted, target]), [[" ", "Space", false, true, before.input.node]]);
    }
    assert.match(steps[0].observation.presentation.lines[steps[0].observation.presentation.terminalLine].text,
      /^\[Hit\s+any\s+key\s+to\s+continue\.\]/);
    assert.deepEqual(steps[1].response.filter(({ text }) => text.trim()).slice(0, 5).map(({ text }) => text.trim()), [
      '"Deep into that darkness peering,', "long I stood there, wondering, fearing,",
      "Doubting, dreaming dreams no mortal", 'ever dared to dream before."', "-- Edgar Allan Poe",
    ]);
    assert.match(steps[1].observation.statusText, /\* PART II \*/);
    assert.equal(review.endpoint.part, "II");
    assert.equal(review.endpoint.mode, "Communications Mode");
    assert.equal(review.endpoint.inputId, steps[2].observation.inputId);
    assert.equal(steps[2].observation.presentation.lines.at(-1).text, ">");
    assert.deepEqual(steps.slice(1).map(({ echo }) => echo), [null, null]);
  }
});

const firstReviewTurn = (step, kind) => {
    const { presentation, status, inputId, inputKind } = step.observation;
    const lines = [...(step.echo ? [step.echo] : []), ...step.response];
    return {
      presentation,
      scope: {
        kind,
        input: { session: 1, id: inputId, kind: inputKind },
        previousInput: { session: 1, id: step.request.inputId, kind: step.request.kind },
        signature: {
          inputClasses: presentation.activeInput.classes,
          lines: lines.map(({ id, text, classes, runs }) => ({ id, text, classes, runs })),
          status: { mode: status.mode, location: status.location, chapter: status.chapterHeading },
        },
      },
    };
};

const firstReviewTurns = async () => {
  const { sessions } = await readFirstReviewFixture();
  const { steps } = sessions[0].review;
  const [before, ...continuations] = steps.slice(-4);
  return [before.observation.presentation, ...continuations.map((step, index) =>
    firstReviewTurn(step, ["success", "part-ii-quote", "part-ii-line"][index]))];
};

test("first review copy respects event and input kind", async () => {
  const { projectFirstReview, projectFirstReviewLine } = await import("../app/first-review-presentation.ts");
  const { sessions, probes } = await readFirstReviewFixture();
  const [successSteps, , missingSteps] = sessions.map(({ review }) => review.steps);
  const cases = [
    [successSteps[0], "aborted", "シミュレーション終了"],
    [successSteps[1], "review-started", /これから君の録画の審査を始める/],
    ...successSteps.slice(2, 21).map((step) => [step, "review-started", "時間が過ぎていく……"]),
    [successSteps[21], "invited", /私のオフィスに来てくれ/],
    [successSteps[22], "office-arrived", "ペレルマン博士のオフィス"],
    [successSteps[23], "office-arrived", "時間が過ぎていく……"],
    [successSteps[24], "success", /見事な仕事だったよ/],
    [missingSteps[24], "missing-transit", /その一件だけ録画してきてもらえるかな/],
    [successSteps[25], "part-ii-quote", /「その闇の奥を見つめ、/],
    [successSteps[26], "part-ii-line", /PRISMプロジェクト管制センター \(PPCC\)/],
  ];
  const project = ({ presentation, scope }, locale) => projectFirstReview(presentation, scope, locale)?.blocks
    ?? projectFirstReviewLine(presentation, scope, locale);
  let history = reconcilePresentationHistory([], sessions[0].observations.at(-1).presentation).history;
  assert.equal(history.length, 1);
  for (const [step, kind, expected] of cases) {
    const turn = firstReviewTurn(step, kind);
    const ja = project(turn, "ja");
    const en = project(turn, "en");
    const matches = typeof expected === "string" ? (text) => text === expected : (text) => expected.test(text);
    assert.ok(ja?.some(({ text }) => matches(text)), `approved translation for ${kind}`);
    assert.ok(en?.every(({ text }) => !matches(text)), `English for ${kind}`);
    assert.deepEqual(ja.map(({ sourceLines }) => sourceLines), en.map(({ sourceLines }) => sourceLines));
    assert.deepEqual(ja.flatMap(({ kind, sourceLines }) => kind === "spacer" ? sourceLines : []),
      step.response.filter(({ classes }) => classes.includes("BlankPara")).map(({ id }) => turn.presentation.lines.findIndex((line) => line.id === id)));
    assert.deepEqual(ja.filter(({ kind }) => kind === "command").map(({ text }) => text), step.echo ? [step.request.value] : []);
    const wrongKind = turn.scope.input.kind === "char" ? "line" : "char";
    assert.equal(project({ ...turn, scope: { ...turn.scope, input: { ...turn.scope.input, kind: wrongKind } } }, "ja"), null);
    if (kind !== "missing-transit") {
      const reconciled = reconcilePresentationHistory(history, turn.presentation, { firstReview: turn.scope });
      assert.equal(reconciled.representable, true, kind);
      history = reconciled.history;
    }
  }

  const earlyStart = firstReviewTurn(probes[1].review.steps[1], "review-started");
  const earlyEnglish = probes[1].review.steps[1].response[2].text;
  assert.ok(project(earlyStart, "ja").some(({ text }) => text === earlyEnglish));

  const altered = structuredClone(firstReviewTurn(successSteps[24], "success"));
  const canonical = successSteps[24].response[4];
  const newText = `${canonical.text} Unobserved sentence.`;
  altered.presentation.lines.find(({ id }) => id === canonical.id).text = newText;
  altered.scope.signature.lines.find(({ id }) => id === canonical.id).text = newText;
  assert.ok(project(altered, "ja").some(({ text }) => text === newText));
  assert.equal(project({ ...altered, scope: { ...altered.scope, kind: "missing-transit" } }, "ja"), null);

  const [evaluation, poem, communications] = projectPresentationHistory(history, "ja").slice(-3).map(({ blocks }) => blocks);
  assert.equal(evaluation.at(-1).text, "［いずれかのキーを押して続けてください。］");
  assert.equal(poem.at(-1).text, evaluation.at(-1).text);
  const stanza = poem.find(({ kind }) => kind === "quote");
  assert.equal(stanza.text.split("\n").length, 4);
  assert.equal(stanza.attribution, "エドガー・アラン・ポー");
  assert.equal(stanza.canonicalAttribution, "-- Edgar Allan Poe");
  assert.equal(communications[1].items.length, 6);
  assert.deepEqual(communications[1].canonicalItems, successSteps[26].response.slice(1, 7).map(({ text }) => text));
});

test("review character turns do not reset opening history", async () => {
  const opening = JSON.parse(await readFile(new URL("./fixtures/parchment-opening-payload.json", import.meta.url), "utf8")).presentation;
  const [before, success, quote, line] = await firstReviewTurns();
  let result = reconcilePresentationHistory([], opening);
  result = reconcilePresentationHistory(result.history, before);
  const original = result.history;
  for (const { presentation, scope } of [success, quote, line]) {
    result = reconcilePresentationHistory(result.history, presentation, { firstReview: scope });
    assert.equal(result.representable, true, scope.kind);
  }
  assert.deepEqual(result.history.slice(0, original.length), original);
  const japanese = projectPresentationHistory(result.history, "ja");
  const english = projectPresentationHistory(result.history, "en");
  assert.deepEqual(japanese.slice(-3).map(({ entryId }) => entryId), english.slice(-3).map(({ entryId }) => entryId));
  assert.deepEqual(projectPresentationHistory(result.history, "ja"), japanese);
  const [evaluation, poem, communications] = english.slice(-3).map(({ blocks }) => blocks);
  assert.equal(evaluation.filter(({ kind }) => kind === "command").length, 1);
  assert.equal(evaluation[0].canonicalText, "WAIT FOR 5 MINUTES");
  assert.equal(evaluation.filter(({ kind }) => kind === "spacer").length,
    success.scope.signature.lines.filter(({ classes }) => classes.includes("BlankPara")).length);
  const stanza = poem.find(({ kind }) => kind === "quote");
  assert.deepEqual(stanza.text.split("\n"), quote.scope.signature.lines.slice(3, 7).map(({ text }) => text));
  assert.equal(stanza.attribution, "-- Edgar Allan Poe");
  assert.deepEqual(stanza.sourceLines, [3, 4, 5, 6, 7]);
  assert.ok(communications.every(({ kind }) => kind !== "command"));
  assert.match(communications[0].text, /^You have entered Communications Mode/);
  assert.equal(reconcilePresentationHistory(result.history, opening, { openingRestart: true }).history.length, 1);
});

test("review continuation preserves identities and rejects conflicting duplicates", async () => {
  const [before, success, quote, line] = await firstReviewTurns();
  const earlier = reconcilePresentationHistory([], before).history;
  const add = (history, turn) => reconcilePresentationHistory(history, turn.presentation, { firstReview: turn.scope });
  assert.equal(add(earlier, quote).representable, false, "the quote needs the accepted evaluation input");
  const start = success.presentation.lines.findIndex(({ id }) => id === success.scope.signature.lines[0].id);
  const lean = structuredClone(success);
  lean.presentation.lines = lean.presentation.lines.slice(start);
  lean.presentation.terminalLine -= start;
  lean.presentation.activeInput.line -= start;
  const accepted = add(earlier, lean).history;
  assert.equal(accepted.length, 2);
  const enriched = add(accepted, success);
  assert.equal(enriched.representable, true);
  assert.equal(enriched.history[1].id, accepted[1].id);
  assert.equal(enriched.history[1].firstReview, accepted[1].firstReview);
  assert.deepEqual(projectPresentationHistory(enriched.history, "en")[1].blocks[0].sourceLines, [start]);
  const quoted = add(enriched.history, quote).history;
  assert.equal(add(quoted, lean).history, quoted, "the older, leaner evaluation cannot replace history");
  for (const mutate of [
    ({ presentation }) => { presentation.lines[presentation.terminalLine].runs[0].text = "Different run"; },
    ({ presentation }) => { presentation.lines[4].text = "Different verse"; },
    ({ scope }) => { scope.signature.status.chapter = "I"; },
    ({ scope }) => { scope.previousInput.id = "wrong"; },
    ({ scope }) => { scope.input.session++; },
    ({ presentation }) => { presentation.activeInput.kind = "line"; },
  ]) {
    const conflict = structuredClone(quote);
    mutate(conflict);
    assert.deepEqual(add(quoted, conflict), { history: quoted, representable: false });
  }
  const missingAttribution = structuredClone(quote);
  missingAttribution.presentation.lines[7].text = "";
  missingAttribution.scope.signature.lines[7].text = "";
  assert.equal(add(enriched.history, missingAttribution).representable, false);
  const complete = add(quoted, line).history;
  assert.equal(complete.length, 4);
  assert.deepEqual(reconcilePresentationHistory(complete, line.presentation), { history: complete, representable: false });
});

const firstReviewFrame = (observation, eligibleFirst2041 = false, session = 1) => ({
  type: "stable", session, eligibleFirst2041,
  inputKind: observation.inputKind,
  statusText: observation.bridgeStatusText ?? observation.statusText,
  presentation: observation.presentation,
});

test("the accepted success recognizes one signed quote across allowed Grid changes", async () => {
  const { firstReviewFrameMatches, projectFirstReview } = await import("../app/first-review-presentation.ts");
  const { initializeFirstReview, observeFirstReview, availableFirstReviewActions } = await import("../app/first-review-observation.ts");
  const { sessions } = await readFirstReviewFixture();
  const { observations, review: { steps } } = sessions[0];
  const observe = (state, observation, eligible = false) => observeFirstReview(state, firstReviewFrame(observation, eligible));
  const simulation = observe(initializeFirstReview(1), observations.at(-1), true).state;
  const success = steps.slice(0, 25).reduce((state, step) => observe(state, step.observation).state, simulation);
  const quote = steps[25].observation;
  const withGrid = (bridgeStatusText) => ({ ...quote, bridgeStatusText });
  const clipped = withGrid("                                   * PART ");
  const result = observe(success, clipped);
  assert.equal(result.event?.kind, "part-ii-quote");
  assert.equal(result.event.previousInput.id, steps[24].observation.inputId);
  assert.equal(result.event.input.id, quote.inputId);
  assert.equal(result.event.signature.status.chapter, null);
  assert.equal(result.event.signature.status.rawText, clipped.bridgeStatusText);
  assert.equal(projectFirstReview(quote.presentation, result.event, "ja")?.blocks.find(({ kind }) => kind === "quote")?.attribution, "エドガー・アラン・ポー");

  const quotedHistory = reconcilePresentationHistory([], steps[23].observation.presentation).history;
  const evaluation = firstReviewTurn(steps[24], "success");
  const evaluationHistory = reconcilePresentationHistory(quotedHistory, evaluation.presentation, { firstReview: evaluation.scope }).history;
  const acceptedHistory = reconcilePresentationHistory(evaluationHistory, quote.presentation, { firstReview: result.event }).history;
  assert.equal(acceptedHistory.length, evaluationHistory.length + 1);

  for (const grid of ["", " \n\u00a0", "*", "* part i", "  *  PART II", quote.bridgeStatusText]) {
    const frame = firstReviewFrame(withGrid(grid));
    assert.equal(firstReviewFrameMatches(frame, result.event), true, JSON.stringify(grid));
    const repeated = observeFirstReview(result.state, frame);
    assert.equal(repeated.event?.kind, "part-ii-quote", JSON.stringify(grid));
    assert.equal(repeated.state.accepted, result.state.accepted);
    assert.deepEqual(availableFirstReviewActions(repeated.state), ["Space"]);
    const newlyObserved = observeFirstReview(success, frame);
    assert.equal(newlyObserved.event?.kind, "part-ii-quote", JSON.stringify(grid));
    assert.deepEqual(reconcilePresentationHistory(acceptedHistory, quote.presentation, { firstReview: newlyObserved.event }),
      { history: acceptedHistory, representable: true });
  }

  for (const grid of ["* PART I *", "* PART III *", "* PART IV", "* PORT", "unknown", "* PART II *\nunknown",
    "* PART\nDate: 1/1/2041", "Time: 5:30AM", "Mode: Communications Mode", "Location: Dr. Perelman's Office"]) {
    const frame = firstReviewFrame(withGrid(grid));
    assert.equal(firstReviewFrameMatches(frame, result.event), false, grid);
    assert.equal(observeFirstReview(success, frame).event, null, grid);
    assert.equal(observeFirstReview(result.state, frame).state.context.kind, "invalidated", grid);
  }
  const legacyQuote = firstReviewTurn(steps[25], "part-ii-quote");
  assert.equal(firstReviewFrameMatches(firstReviewFrame(clipped), legacyQuote.scope), false);
  assert.equal(firstReviewFrameMatches(firstReviewFrame(quote), legacyQuote.scope), true);
  assert.equal(observe(initializeFirstReview(1), clipped).event, null);
  assert.equal(observe(simulation, clipped).event, null);

  const submitted = observeFirstReview(result.state, { type: "pending", session: 1,
    submission: { target: result.event.input, action: "Space" } }).state;
  assert.deepEqual(observe(submitted, withGrid("")), { state: submitted, event: null });
  const completed = observe(submitted, steps[26].observation);
  assert.equal(completed.event?.kind, "part-ii-line");
  assert.deepEqual(availableFirstReviewActions(completed.state), []);

  for (const mutate of [
    ({ lines }) => { lines.find(({ text }) => text.includes("Doubting, dreaming")).text = "Different poem"; },
    ({ lines }) => { lines.find(({ text }) => text.includes("Edgar Allan Poe")).text = "Missing attribution"; },
    ({ lines }) => { lines.findLast(({ classes }) => classes.includes("BlankPara")).classes = ["BufferLine"]; },
    ({ lines, terminalLine }) => { lines[terminalLine].text = "Different prompt"; },
    ({ lines, terminalLine }) => { lines[terminalLine].id = steps[24].observation.inputId; },
  ]) {
    const altered = structuredClone(clipped);
    mutate(altered.presentation);
    assert.equal(observe(success, altered).event, null);
  }
  assert.equal(observeFirstReview(success, firstReviewFrame(clipped, false, 2)).event, null);
  const restored = observeFirstReview(success, { type: "invalidate", session: 1, reason: "restore" }).state;
  assert.equal(observe(restored, clipped).event, null);
});

test("a new 2041 line requires current first-Simulation eligibility", async () => {
  const { initializeFirstReview, observeFirstReview, availableFirstReviewActions } = await import("../app/first-review-observation.ts");
  const { sessions } = await readFirstReviewFixture();
  const { observations, review: { steps } } = sessions[0];
  const [before, after] = observations.slice(-2);
  const afterId = after.presentation.lines.at(-1).id;
  const initial = observeFirstReview(initializeFirstReview(1), firstReviewFrame(before, true)).state;
  assert.deepEqual(availableFirstReviewActions(initial), ["ABORT"]);
  assert.match(after.bridgeStatusText, /Date:.*2041/i);
  assert.notEqual(before.presentation.lines.at(-1).id, afterId);
  const ineligible = observeFirstReview(initial, firstReviewFrame(after));
  assert.equal(ineligible.event, null);
  assert.equal(ineligible.state.accepted.has(afterId), false);
  assert.deepEqual(availableFirstReviewActions(ineligible.state), []);

  const noDate = { ...after, bridgeStatusText: after.bridgeStatusText.replace(/\bDate:.*$/im, "") };
  const eligible = observeFirstReview(initial, firstReviewFrame(noDate, true));
  assert.deepEqual(availableFirstReviewActions(eligible.state), ["ABORT"]);
  assert.equal(eligible.state.context.current.input.id, afterId);
  const aborted = observeFirstReview(eligible.state, firstReviewFrame(steps[0].observation));
  assert.equal(aborted.event?.kind, "aborted");
  assert.equal(observeFirstReview(aborted.state, firstReviewFrame(steps[1].observation)).event?.kind, "review-started");
});

test("first review observes canonical results independently of the auxiliary checklist", async () => {
  const { initializeFirstReview, observeFirstReview, availableFirstReviewActions } =
    await import("../app/first-review-observation.ts");
  const { sessions } = await readFirstReviewFixture();
  for (const [index, { observations, review }] of sessions.entries()) {
    const observe = (state, step) => observeFirstReview(state, firstReviewFrame(step.observation));
    let state = initializeFirstReview(1);
    const simulation = observations.slice(observations.findIndex(({ bridgeStatusText }) => /Date:.*2041/i.test(bridgeStatusText))).filter(({ bridgeStatusText }) => /Mode:\s*Simulation Mode/i.test(bridgeStatusText));
    assert.ok(simulation.some(({ bridgeStatusText }) => /\(recording\)/i.test(bridgeStatusText)));
    for (const observation of simulation) {
      const observed = observeFirstReview(state, firstReviewFrame(observation, true));
      assert.equal(observed.event, null);
      state = observed.state;
      assert.deepEqual(availableFirstReviewActions(state), ["ABORT"]);
    }
    for (const [stepIndex, step] of review.steps.entries()) {
      const result = observe(state, step);
      state = result.state;
      const expected = ["aborted", "review-started", ...Array(19).fill("review-started"), "invited", "office-arrived", "office-arrived",
        ...(index === 2 ? ["missing-transit"] : ["success", "part-ii-quote", "part-ii-line"])][stepIndex];
      assert.equal(result.event?.kind, expected, `session ${index}, response ${stepIndex}`);
      assert.deepEqual(result.event.previousInput, { session: 1, id: step.request.inputId, kind: step.request.kind });
      assert.deepEqual(result.event.input, { session: 1, id: step.observation.inputId, kind: step.observation.inputKind });
      assert.deepEqual(result.event.sourceLines.map((line) => step.observation.presentation.lines[line]),
        [...(step.echo ? [step.echo] : []), ...step.response]);
      const actions = expected === "invited" ? ["WAIT FOR 5 MINUTES", "PEOF"]
        : ["success", "part-ii-quote"].includes(expected) ? ["Space"]
          : ["missing-transit", "part-ii-line"].includes(expected) ? [] : ["WAIT FOR 5 MINUTES"];
      assert.deepEqual(availableFirstReviewActions(state), actions);
    }
    assert.equal(state.context.kind, "finished");
    assert.equal(state.context.final.kind, index === 2 ? "missing-transit" : "part-ii-line");
    assert.deepEqual(observe(state, review.steps[21]), { state, event: null });
    assert.equal(observe(state, review.steps.at(-1)).event.kind, state.context.final.kind);
  }
});

test("first review scope expires on ambiguous recovery and later phases", async () => {
  const { initializeFirstReview, observeFirstReview, availableFirstReviewActions } =
    await import("../app/first-review-observation.ts");
  const { sessions, probes } = await readFirstReviewFixture();
  const { observations, review: { steps } } = sessions[0];
  const observe = (state, observation, eligible = false) => observeFirstReview(state, firstReviewFrame(observation, eligible));
  const initial = observe(initializeFirstReview(1), observations.at(-1), true).state;
  const advance = (state, step) => observe(state, step.observation).state;
  const invited = steps.slice(0, 22).reduce(advance, initial);
  const invitation = steps[21];
  assert.deepEqual(invited.context.invitation, {
    lineId: invitation.response[2].id,
    target: { session: 1, id: invitation.observation.inputId, kind: "line" },
    previousInput: { session: 1, id: invitation.request.inputId, kind: "line" },
  });
  const pending = observeFirstReview(invited, { type: "pending", session: 1 }).state;
  assert.deepEqual(availableFirstReviewActions(pending), []);
  assert.deepEqual(observe(pending, steps[20].observation), { state: pending, event: null });
  const rebased = structuredClone(invitation.observation);
  rebased.presentation.lines.unshift(observations.at(-1).presentation.lines[0]);
  rebased.presentation.terminalLine++;
  rebased.presentation.activeInput.line++;
  rebased.bridgeStatusText = rebased.bridgeStatusText.replace("5:29AM", "5:30AM");
  const duplicate = observe(pending, rebased);
  assert.equal(duplicate.event.kind, "invited");
  assert.deepEqual(duplicate.event.sourceLines, [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(availableFirstReviewActions(duplicate.state), ["WAIT FOR 5 MINUTES", "PEOF"]);
  const submission = { action: "PEOF", target: invited.context.invitation.target };
  const submitted = observeFirstReview(invited, { type: "pending", session: 1, submission }).state;
  assert.deepEqual(observeFirstReview(submitted, { type: "pending", session: 1 }).state.context.availability,
    { kind: "pending", submission });
  assert.deepEqual(observe(submitted, rebased), { state: submitted, event: null });
  const office = advance(submitted, steps[22]);
  assert.deepEqual(availableFirstReviewActions(office), ["WAIT FOR 5 MINUTES"]);
  assert.deepEqual(observe(office, rebased), { state: office, event: null });

  const conflict = structuredClone(rebased);
  conflict.presentation.lines[3].runs[0].text = "Different invitation run";
  const beforeQuote = steps.slice(22, 25).reduce(advance, invited);
  const noAttribution = structuredClone(steps[25].observation);
  noAttribution.presentation.lines[7].text = "";
  const wrongChapter = { ...steps[25].observation, bridgeStatusText: "* PART III *" };
  const missing = { ...invitation.observation, presentation: null };
  const refused = structuredClone(steps[0].observation);
  refused.presentation.lines[1].text = "ERROR: Not currently simulating.";
  for (const result of [
    observe(invited, conflict), observe(invited, missing), observe(beforeQuote, noAttribution), observe(beforeQuote, wrongChapter),
    observe(initial, refused),
    observe(office, { ...observations.at(-2), presentation: structuredClone(observations.at(-2).presentation) }),
    ...["busy-rejected", "restore", "unknown-reconnect", "target-changed"].map((reason) =>
      observeFirstReview(invited, { type: "invalidate", session: 1, reason })),
  ]) {
    assert.equal(result.event, null);
    assert.equal(result.state.context.kind, "invalidated");
    assert.deepEqual(availableFirstReviewActions(result.state), []);
    assert.deepEqual(observe(result.state, invitation.observation), { state: result.state, event: null });
  }
  const many = probes.find(({ kind }) => kind === "many-missing");
  const early = observe(initializeFirstReview(1), many.observations.at(-1), true).state;
  const unsupported = many.review.steps.reduce(advance, early);
  assert.deepEqual(unsupported.context, { kind: "invalidated", reason: "unsupported-result" });
  const unarmed = observe(initializeFirstReview(1), probes[0].review.steps[0].observation);
  assert.equal(unarmed.event, null);
  assert.deepEqual(availableFirstReviewActions(unarmed.state), []);
  const fresh = observeFirstReview(office, { type: "reset", session: 2, reason: "opening-restart" }).state;
  assert.equal(fresh.accepted.size, 0);
  assert.deepEqual(observe(fresh, observations.at(-1), true), { state: fresh, event: null });
  const current = observeFirstReview(fresh, firstReviewFrame(observations.at(-1), true, 2)).state;
  assert.deepEqual(availableFirstReviewActions(current), ["ABORT"]);
});
