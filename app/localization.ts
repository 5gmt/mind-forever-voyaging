import type { FirstReviewKind } from "./first-review-presentation.ts";

import { HOME_FURNISHINGS, HOME_LIVING_ROOM } from "./home-recording.ts";

export type Locale = "en" | "ja";

const UI = {
  en: {
    language: "Language",
    companion: "Companion",
    package: "Package",
    settings: "Settings",
    share: "Share",
    fullscreen: "Fullscreen",
    opening: "Opening the complete story…",
    storyControls: "Story controls",
    command: "Respond to the story",
    commandPlaceholder: "Type a command…",
    send: "SEND",
    continue: "Continue",
    firstReviewHeading: "Recording review",
    firstReviewAbort: "End Simulation",
    firstReviewWait: "Wait 5 minutes",
    firstReviewOffice: "Connect to Dr. Perelman’s office",
    pressAnyKey: "Press any key →",
    toggleCompanion: "Toggle companion",
    openPackage: "Open original package materials",
    readingSettings: "Reading and play settings",
    shareEdition: "Share this edition",
    toggleFullscreen: "Toggle fullscreen",
    playControls: "Play controls",
    classic: "Classic",
    guided: "Guided",
    actionMenus: "Action menus",
    classicDescription: "Text commands and the story’s own prompts.",
    guidedDescription: "Navigation and one editable suggestion for useful things.",
    actionMenusDescription: "Direct actions for useful people and objects.",
    textSize: "Text size",
    monospacedText: "Monospaced story text",
    highContrast: "High contrast",
    reduceMotion: "Reduce motion",
    simulationCommand: "What will you do?",
    issueCommand: "Issue a command",
    simulationPlaceholder: "Type anything, or use the scene controls below…",
    libraryPlaceholder: "Use the menu buttons…",
    commonActions: "Common actions",
    communicationOutlets: "Communication outlets",
    refreshOutlets: "Refresh list",
    look: "Look",
    displayOutlets: "Display outlets",
    commandHistoryHelp: "↑ recalls your previous commands.",
    shorterNounHelp: "Try a shorter noun or a different verb.",
    shorterCommandHelp: "Try a shorter command, or choose a word mentioned below.",
    specificNounHelp: "Use a more specific noun.",
    exactObjectHelp: "Choose the exact person or object mentioned below.",
    absentObjectHelp: "That is not present now. LOOK repeats your surroundings.",
    understoodAs: "Understood as: {command}",
    draftedFromPassage: "Drafted from a word in the passage. Edit it or press Send.",
    routeDrafted: "Route to {destination}: edit this step or press Send.",
    shared: "Shared",
    linkCopied: "Link copied",
    linkCopyFailed: "Couldn’t copy the link",
    introKicker: "THE COMPLETE 1985 INTERACTIVE NOVEL · RELEASE 79",
    introLede: "Read closely. Wander. Talk to people. Notice the ordinary things.",
    introRead: "Read",
    introReadDescription: "Names and small details matter.",
    introExplore: "Explore",
    introExploreDescription: "People, places, and objects are interactive.",
    introRemember: "Remember",
    introRememberDescription: "Keep what you think matters.",
    introPlayStyle: "How would you like to play?",
    introClassicDescription: "The original command line.",
    introGuidedDescription: "Clickable navigation and editable hints.",
    introActionMenusDescription: "Direct actions for useful scene details.",
    introBegin: "Begin",
    introReturn: "Return to story",
    introOpenPackage: "Open the original package",
    introContentNote: "Historical content note",
    introContentWarning: "The unaltered 1985 text includes depictions and language involving authoritarianism, poverty, racism, religious extremism, suicide, and violence.",
    introCredits: "Written by Steve Meretzky · Original release by Infocom · Interpreter by Parchment",
    companionAssist: "Assist",
    companionSignals: "Signals",
    companionAbout: "About",
    incoming: "Incoming",
    openingTransmission: "Opening transmission",
    carrierLocked: "Carrier locked",
    storyReady: "Story is ready for input",
    storyProcessing: "Story is processing",
    readerCompanion: "Reader companion",
    companionViews: "Companion views",
    closeCompanion: "Close companion",
    help: "Help",
    openingGuideHeading: "Incoming transmission",
    openingGuideCopy: "Read the message. When the prompt appears, LOOK repeats your surroundings and HELP lists useful commands.",
    choosePlayControls: "Choose play controls",
    guideClassicDescription: "Type every command.",
    guideGuidedDescription: "Navigation plus one editable suggestion.",
    notice: "NOTICE",
    act: "ACT",
    classicCallout: "The command line is yours. No navigation or scene suggestions are shown.",
    guidedCallout: "Navigation is clickable. A useful scene detail drafts one likely command, but does not act until you press Send.",
    actionMenusCallout: "Navigation and useful actions are clickable. The original map can plot a walking route.",
    lookInventoryHelp: "LOOK repeats your surroundings; INVENTORY lists what you carry.",
    storySafeHelp: "Read widely, try odd ideas, and keep what strikes you.",
    interactiveFictionHelp: "I’m new to interactive fiction",
    interactiveFictionHelpCopy: "Commands usually take the form VERB + NOUN: READ SIGN, OPEN DOOR, or ASK A PERSON ABOUT A SUBJECT. Compass directions move you. You can abbreviate them to N, SW, U, and so on.",
    stuckHelp: "I seem to be stuck",
    stuckHelpCopy: "Try LOOK, HELP, WAIT, another outlet, or a person or object in the scene. Save before experimenting if you want an easy way back.",
    communications: "Communications",
    communicationsGuideCopy: "Choose an outlet to see and hear that location. DISPLAY OUTLETS repeats the current directory.",
    noDirectory: "No directory loaded",
    outletDirectory: "Outlet directory",
    outletGuide: "Select a location to connect its visual and audio circuits.",
    outletEmptyGuide: "DISPLAY OUTLETS requests the current directory.",
    connected: "Connected",
    connect: "Connect →",
    displayActiveOutlets: "Display active outlets",
    storyOpeningAnnouncement: "Story opening.",
    communicationsAnnouncement: "Communications Mode.",
    openingContextCopy: "Read the opening message, then continue at the prompt.",
    originalBoxContents: "Original box contents",
    packageHeading: "Map, decoder & manual",
    packageCopy: "These were part of AMFV in 1985. Keep them beside the story just as the first players did.",
    rockvilMap: "Rockvil map",
    streetMap2031: "Street map · 2031",
    securityDecoder: "Security decoder",
    classOneWheel: "Class One access wheel",
    dakotaManual: "Dakota Online & manual",
    originalScannedPdf: "Original scanned PDF",
    aboutCopy: "Written by Steve Meretzky and published by Infocom in 1985. This reader runs the complete Release 79 story in Parchment.",
    aboutParserCopy: "The buttons, maps, and forms send ordinary commands to the same original parser. You can ignore them and type at any time.",
    criticalContext: "Critical context · light thematic spoilers",
    criticalContextCopy: "The work explores memory, evidence, political promises, and what interactivity can make us feel rather than merely tell us.",
    story: "Story",
    releaseDate: "Release 79 · 22 Nov 1985",
    runtime: "Runtime",
    integrity: "Integrity",
    source: "Source",
    preservedZil: "Preserved ZIL, included in full",
    historicalSource: "View the historical source ↗",
    parchmentAbout: "About the Parchment interpreter ↗",
    copyrightNote: "A Mind Forever Voyaging © 1985 Infocom, Inc. Package scans are credited in the Package panel.",
    packageDialogKicker: "In the original box",
    packageDialogTitle: "AMFV package",
    closePackageMaterials: "Close package materials",
    packageMaterials: "Package materials",
    magazineManual: "Magazine & manual",
    packageMapAlt: "Original 1985 promotional street map of downtown Rockvil, South Dakota, with landmarks and a visitor guide",
    packageMapCaption: "The 2031 street map supplied with the original game. Zoom your browser or open the image directly for fine print.",
    openFullSize: "Open full size ↗",
    packageDecoderAlt: "Original PRISM Project Facility Class One Security Mode Access Decoder wheel",
    packageDecoderCaption: "The physical decoder supplied in 1985. When the game requests a code, the command deck also offers an accessible digital equivalent.",
    packageManualHeading: "Dakota Online · April 2031",
    packageManualDescription: "The original magazine, short story, advertising, and instruction manual are preserved together in this scan.",
    readOriginalPdf: "Read the original PDF ↗",
    packageAttributionPrefix: "Scans preserved by",
    packageAttributionAnd: "and",
    packageAttributionSuffix: ".",
    storyContext: "Story context",
    openTitleInformation: "Open title and edition information",
    editionSubtitle: "INTERACTIVE NOVEL · RELEASE 79",
    communicationChannel: "COMMUNICATION CHANNEL",
    prismOnlineCaption: "PRISM / ONLINE",
    carrier: "Carrier",
    receiving: "Receiving",
    designation: "Designation",
    communicationsActive: "Communications active",
    cognitiveSystemOnline: "Cognitive system online",
    currentMode: "Current mode",
    releaseSerial: "RELEASE 79 · SERIAL 851122",
    aboutRelease: "About this release",
    skipInteractionControls: "Skip to interaction controls",
    interactiveStory: "Interactive story",
    prismOnline: "PRISM online",
    projectDate2031: "Project date · 2031",
    initializing: "INITIALIZING",
    keyRequested: "KEY REQUESTED",
    awaitingInput: "AWAITING INPUT",
    processing: "PROCESSING",
    canonicalStoryTitle: "A Mind Forever Voyaging — canonical Release 79 story",
    currentGamePrompt: "Current game prompt",
    answerQuestion: "Answer the question",
    answer: "Answer",
    yes: "Yes",
    no: "No",
    openLibrary: "Open library",
    inspectInterfaces: "Inspect interfaces",
    simulationAvailable: "Simulation Mode available",
    simulationBeginObservations: "Begin the requested observations",
    simulationBriefSaved: "Perelman’s field brief is saved beside the story.",
    enterSimulation: "Enter Simulation Mode",
    securityCodeDecoder: "Security code decoder",
    securityDecoderInstructions: "Turn the wheel to align the color and inner number, or submit the matching outer number.",
    simulationLook: "Look",
    record: "Record",
    stopRecording: "Stop recording",
    inventory: "Inventory",
    wait: "Wait",
    abort: "Abort",
    explore: "Explore",
    rockvil: "Rockvil",
    simulationGuideCopy: "Walk the city, speak to people, read what they read, and use RECORD when an experience matters.",
    fieldwork: "Fieldwork",
    mapRecordingBrief: "Map & recording brief",
    mapFieldworkBriefLabel: "Rockvil map and fieldwork brief",
    open: "Open",
    recordingNow: "Recording now",
    recordingOff: "Recording is off",
    recordingCompleteHint: "Complete the experience; the brief will check itself.",
    recordingStartHint: "Start RECORD before you complete this experience.",
    startRecording: "Start recording",
    fieldworkConsole: "Perelman’s fieldwork console",
    chooseDestinationOriginalMap: "Choose a destination on the original map.",
    startRecord: "Start RECORD",
    closeFieldwork: "Close map and fieldwork brief",
    fieldworkViews: "Fieldwork views",
    mapRoute: "Map & route",
    brief: "Brief",
    fieldworkChecklist: "Fieldwork checklist",
    perelmanBrief: "Perelman’s brief",
    checklistEstimate: "RECORD must be active during the experience. Checkmarks are estimates based on Release 79 responses.",
    youAreHere: "you are here",
    showOnMap: "Show on map",
    routePlotted: "Route plotted",
  },
  ja: {
    language: "言語",
    companion: "ガイド",
    package: "付属資料",
    settings: "設定",
    share: "共有",
    fullscreen: "全画面",
    opening: "完全版ストーリーを起動中…",
    storyControls: "ストーリー操作",
    command: "物語に応答する",
    commandPlaceholder: "英語でコマンドを入力…",
    send: "送信",
    continue: "続ける",
    firstReviewHeading: "録画の審査",
    firstReviewAbort: "シミュレーションを終了",
    firstReviewWait: "5分待つ",
    firstReviewOffice: "ペレルマン博士のオフィスに接続",
    pressAnyKey: "いずれかのキーを押す →",
    toggleCompanion: "ガイドの表示を切り替える",
    openPackage: "オリジナルの付属資料を開く",
    readingSettings: "読書とプレイの設定",
    shareEdition: "このエディションを共有",
    toggleFullscreen: "全画面表示を切り替える",
    playControls: "プレイ操作",
    classic: "クラシック",
    guided: "ガイド付き",
    actionMenus: "アクションメニュー",
    classicDescription: "テキストコマンドと原作のプロンプトで操作します。",
    guidedDescription: "移動操作と、便利な対象への編集可能な提案を1つ表示します。",
    actionMenusDescription: "人物や物に対する便利なアクションを直接選べます。",
    textSize: "文字サイズ",
    monospacedText: "ストーリーを等幅フォントで表示",
    highContrast: "ハイコントラスト",
    reduceMotion: "アニメーションを減らす",
    simulationCommand: "どう行動しますか？",
    issueCommand: "コマンドを入力",
    simulationPlaceholder: "英語で入力するか、下のシーン操作を使用…",
    libraryPlaceholder: "メニューボタンを使用…",
    commonActions: "よく使うアクション",
    communicationOutlets: "通信アウトレット",
    refreshOutlets: "一覧を更新",
    look: "周囲を見る",
    displayOutlets: "アウトレット一覧",
    commandHistoryHelp: "↑ で以前のコマンドを呼び出せます。",
    shorterNounHelp: "より短い名詞か別の動詞を試してください。",
    shorterCommandHelp: "より短いコマンドを試すか、下に表示された言葉を選んでください。",
    specificNounHelp: "より具体的な名詞を使ってください。",
    exactObjectHelp: "下に表示された人物または物を正確に選んでください。",
    absentObjectHelp: "それは現在ここにありません。LOOK で周囲を再表示できます。",
    understoodAs: "{command} として受け付けました",
    draftedFromPassage: "本文の言葉から下書きしました。編集するか、送信を押してください。",
    routeDrafted: "{destination}への経路：この手順を編集するか、送信を押してください。",
    shared: "共有しました",
    linkCopied: "リンクをコピーしました",
    linkCopyFailed: "リンクをコピーできませんでした",
    introKicker: "完全収録・1985年のインタラクティブ小説 · Release 79",
    introLede: "よく読み、歩き回り、人と話し、ありふれたものに目を留めてください。",
    introRead: "読む",
    introReadDescription: "名前や細かな点も重要です。",
    introExplore: "探索する",
    introExploreDescription: "人、場所、物と関わることができます。",
    introRemember: "覚えておく",
    introRememberDescription: "大切だと思うことを覚えておいてください。",
    introPlayStyle: "どのようにプレイしますか？",
    introClassicDescription: "原作どおりのコマンド入力です。",
    introGuidedDescription: "クリック可能な移動操作と、編集できるヒントを表示します。",
    introActionMenusDescription: "場面内の有用な対象に直接アクションできます。",
    introBegin: "始める",
    introReturn: "物語に戻る",
    introOpenPackage: "オリジナル版の付属資料を開く",
    introContentNote: "歴史的内容に関する注意",
    introContentWarning: "改変していない1985年の本文には、権威主義、貧困、人種差別、宗教的過激主義、自殺、暴力に関する描写と言葉が含まれます。",
    introCredits: "著：Steve Meretzky · オリジナル版：Infocom · インタープリター：Parchment",
    companionAssist: "ガイド",
    companionSignals: "通信",
    companionAbout: "この作品について",
    incoming: "受信中",
    openingTransmission: "開始メッセージ",
    carrierLocked: "信号を捕捉",
    storyReady: "物語は入力を受け付けています",
    storyProcessing: "物語を処理中です",
    readerCompanion: "読者ガイド",
    companionViews: "ガイドの表示",
    closeCompanion: "ガイドを閉じる",
    help: "ヘルプ",
    openingGuideHeading: "受信中の通信",
    openingGuideCopy: "メッセージを読んでください。入力待ちになったら、LOOK で周囲を再表示し、HELP で役立つコマンドを確認できます。",
    choosePlayControls: "プレイ操作を選ぶ",
    guideClassicDescription: "すべてのコマンドを入力します。",
    guideGuidedDescription: "移動操作と、編集できる提案を1つ表示します。",
    notice: "気づく",
    act: "行動する",
    classicCallout: "コマンドはすべて自分で入力します。移動操作や場面の提案は表示されません。",
    guidedCallout: "移動操作はクリックできます。場面内の有用な対象を選ぶと、使えそうなコマンドを1つ下書きしますが、送信を押すまで実行されません。",
    actionMenusCallout: "移動操作と有用なアクションをクリックできます。オリジナルの地図では徒歩経路も表示できます。",
    lookInventoryHelp: "LOOK で周囲を再表示し、INVENTORY で所持品を一覧表示します。",
    storySafeHelp: "幅広く読み、思いついたことを試し、心に残ったことを覚えておいてください。",
    interactiveFictionHelp: "インタラクティブ・フィクションは初めてです",
    interactiveFictionHelpCopy: "コマンドは通常、VERB + NOUN の形です。たとえば READ SIGN、OPEN DOOR、ASK A PERSON ABOUT A SUBJECT のように入力します。方角で移動でき、N、SW、U などに省略できます。",
    stuckHelp: "行き詰まったようです",
    stuckHelpCopy: "LOOK、HELP、WAIT、別のアウトレット、場面内の人物や物を試してください。戻りやすくしたいなら、試す前にセーブしてください。",
    communications: "通信",
    communicationsGuideCopy: "アウトレットを選ぶと、その場所の映像と音声に接続します。DISPLAY OUTLETS で現在の一覧を再表示します。",
    noDirectory: "一覧はまだ読み込まれていません",
    outletDirectory: "アウトレット一覧",
    outletGuide: "場所を選ぶと、その映像回線と音声回線に接続します。",
    outletEmptyGuide: "DISPLAY OUTLETS で現在の一覧を呼び出します。",
    connected: "接続済み",
    connect: "接続 →",
    displayActiveOutlets: "利用可能なアウトレットを表示",
    storyOpeningAnnouncement: "物語を開始しています。",
    communicationsAnnouncement: "通信モード。",
    openingContextCopy: "開始メッセージを読んだら、入力待ちになった時点で続けてください。",
    originalBoxContents: "オリジナル版の同梱物",
    packageHeading: "地図、デコーダー、マニュアル",
    packageCopy: "これらは1985年の AMFV に同梱されていました。最初のプレイヤーたちと同じように、物語のそばに置いてください。",
    rockvilMap: "ロックヴィル地図",
    streetMap2031: "市街地図 · 2031",
    securityDecoder: "セキュリティ・デコーダー",
    classOneWheel: "クラス1アクセス用ホイール",
    dakotaManual: "Dakota Online とマニュアル",
    originalScannedPdf: "オリジナルのスキャンPDF",
    aboutCopy: "Steve Meretzky が執筆し、Infocom が1985年に発売しました。このリーダーでは、Release 79 の全編を Parchment 上で実行します。",
    aboutParserCopy: "ボタン、地図、フォームは、いずれも同じオリジナルのパーサーに通常のコマンドを送ります。これらは使わず、いつでも直接入力できます。",
    criticalContext: "作品理解のための背景 · テーマに関する軽いネタバレあり",
    criticalContextCopy: "この作品は、記憶、証拠、政治的な約束、そしてインタラクティブな表現が、単に物語を伝えるだけでなく、私たちに何を感じさせうるかを探究しています。",
    story: "物語",
    releaseDate: "Release 79 · 1985年11月22日",
    runtime: "実行環境",
    integrity: "完全性",
    source: "ソース",
    preservedZil: "保存された ZIL を完全収録",
    historicalSource: "歴史的ソースを見る ↗",
    parchmentAbout: "Parchment インタープリターについて ↗",
    copyrightNote: "A Mind Forever Voyaging © 1985 Infocom, Inc. 付属資料のスキャンは「付属資料」パネルでクレジットしています。",
    packageDialogKicker: "オリジナル版の箱に同梱",
    packageDialogTitle: "AMFV 付属資料",
    closePackageMaterials: "付属資料を閉じる",
    packageMaterials: "付属資料",
    magazineManual: "雑誌とマニュアル",
    packageMapAlt: "ランドマークと案内情報を掲載した、サウスダコタ州ロックヴィル中心街の1985年オリジナル販促用街路地図",
    packageMapCaption: "原作ゲームに同梱された2031年の街路地図です。細かい文字は、ブラウザを拡大するか画像を直接開いて確認してください。",
    openFullSize: "原寸で開く ↗",
    packageDecoderAlt: "オリジナルの PRISM Project Facility クラス1セキュリティモード用アクセス・デコーダー・ホイール",
    packageDecoderCaption: "1985年に同梱された実物のデコーダーです。ゲームがコードを求めるときは、コマンド操作部にもアクセシビリティ対応のデジタル版が表示されます。",
    packageManualHeading: "Dakota Online · 2031年4月",
    packageManualDescription: "オリジナルの雑誌、短編小説、広告、操作マニュアルを、このスキャンにまとめて収録しています。",
    readOriginalPdf: "オリジナルPDFを読む ↗",
    packageAttributionPrefix: "スキャン資料は",
    packageAttributionAnd: "および",
    packageAttributionSuffix: " により保存されています。",
    storyContext: "作品情報",
    openTitleInformation: "作品名と版の情報を開く",
    editionSubtitle: "インタラクティブ小説 · Release 79",
    communicationChannel: "通信チャンネル",
    prismOnlineCaption: "PRISM / オンライン",
    carrier: "搬送波",
    receiving: "受信中",
    designation: "識別名",
    communicationsActive: "通信機能稼働中",
    cognitiveSystemOnline: "認知システム稼働中",
    currentMode: "現在のモード",
    releaseSerial: "RELEASE 79 · SERIAL 851122",
    aboutRelease: "この版について",
    skipInteractionControls: "ストーリー操作へスキップ",
    interactiveStory: "インタラクティブな物語",
    prismOnline: "PRISM オンライン",
    projectDate2031: "計画年 · 2031",
    initializing: "初期化中",
    keyRequested: "キー入力待機中",
    awaitingInput: "入力待機中",
    processing: "処理中",
    canonicalStoryTitle: "A Mind Forever Voyaging — オリジナル版 Release 79",
    currentGamePrompt: "現在のゲームプロンプト",
    answerQuestion: "質問に答える",
    answer: "回答",
    yes: "はい",
    no: "いいえ",
    openLibrary: "ライブラリを開く",
    inspectInterfaces: "インターフェースを確認",
    simulationAvailable: "Simulation Mode が利用できます",
    simulationBeginObservations: "依頼された観察を始める",
    simulationBriefSaved: "ペレルマンの調査要項は物語の横に保存されています。",
    enterSimulation: "Simulation Mode に入る",
    securityCodeDecoder: "セキュリティコード・デコーダー",
    securityDecoderInstructions: "ホイールを回して色と内側の数字を合わせるか、対応する外側の数字を送信します。",
    simulationLook: "見る",
    record: "録画開始",
    stopRecording: "録画停止",
    inventory: "持ち物",
    wait: "待つ",
    abort: "中止",
    explore: "探索",
    rockvil: "ロックヴィル",
    simulationGuideCopy: "街を歩き、人々と話し、彼らが読むものを読み、重要な体験では RECORD を使います。",
    fieldwork: "現地調査",
    mapRecordingBrief: "地図と録画要項",
    mapFieldworkBriefLabel: "ロックヴィル地図と現地調査要項",
    open: "開く",
    recordingNow: "録画中",
    recordingOff: "録画は停止中",
    recordingCompleteHint: "体験を完了すると、要項のチェックが自動で更新されます。",
    recordingStartHint: "体験を完了する前に RECORD を開始してください。",
    startRecording: "録画を開始",
    fieldworkConsole: "ペレルマンの現地調査コンソール",
    chooseDestinationOriginalMap: "オリジナル地図で目的地を選んでください。",
    startRecord: "RECORD を開始",
    closeFieldwork: "地図と現地調査要項を閉じる",
    fieldworkViews: "現地調査の表示",
    mapRoute: "地図と経路",
    brief: "要項",
    fieldworkChecklist: "現地調査チェックリスト",
    perelmanBrief: "ペレルマンの調査要項",
    checklistEstimate: "体験中は RECORD を有効にしてください。チェックは Release 79 と同じ反応を手がかりにする補助的な推定です。",
    youAreHere: "現在地",
    showOnMap: "地図で表示",
    routePlotted: "経路を表示中",
  },
} as const;

export type UiKey = keyof typeof UI.en;
export const uiText = (locale: Locale, key: UiKey) => UI[locale][key];

const SIMULATION_ASSIGNMENTS = {
  en: ["Eat a meal in a restaurant", "Talk to a government official", "Visit a power-generating facility", "Read a newspaper", "Ride public transportation", "Attend a court in session", "Talk to a church official", "Go to a movie", "Visit your home or living quarters"],
  ja: ["レストランで食事をすること", "政府職員と話すこと", "発電施設を訪れること", "新聞を読むこと", "何らかの公共交通機関に乗ること", "開廷中の裁判を傍聴すること", "教会関係者と話すこと", "映画を見に行くこと", "自分の家、または居住区を訪れること"],
} as const;

export const simulationAssignment = (locale: Locale, index: number) => SIMULATION_ASSIGNMENTS[locale][index] ?? SIMULATION_ASSIGNMENTS.en[index] ?? "";
export const recordedProgress = (locale: Locale, count: number, compact = false) => locale === "ja" ? (compact ? `${count}/9 録画` : `9件中${count}件を録画`) : (compact ? `${count}/9 recorded` : `${count} of 9 recorded`);
export const plotAssignmentLabel = (locale: Locale, assignment: string) => locale === "ja" ? `${assignment}への経路を表示` : `Plot route for ${assignment}`;
export const packageInteractiveLocale = (locale: Locale, interactiveMap: boolean): Locale => interactiveMap ? "en" : locale;

// U1's U3 packet: shared navigation copy, separate from U2's drawer/brief.
const NAVIGATION_UI = {
  en: {
    landmark: "Navigate Rockvil using the original map", heading: "Rockvil street map",
    chooseDestination: "Choose a destination", headingNote: "The marked fieldwork stops come from Perelman’s brief.",
    mapAlt: "Original 1985 street map of downtown Rockvil", destinations: "Map destinations",
    fieldworkSuffix: ", fieldwork destination", currentSuffix: ", current location",
    routeTo: "Route to", arrived: "You have arrived.", noStart: "Move to a named street to begin this route.",
    draftStep: "Draft next step", takeStep: "Take next step", clear: "Clear",
    empty: "Select any dot on the map. Fieldwork destinations use the square markers.",
    mapRoutes: "Map & routes", changeRoute: "Change route",
    contextHelp: "Choose an exit, or use the map for street names and landmarks.",
    contextFallback: "The current description names these directions.",
    contextEmpty: "Look again for exits, doors, vehicles, and paths.",
    openPlanner: "Open map & route planner", emptyExits: "No compass exit is named in this passage.",
    directions: "Available directions", currentScene: "Current scene", youAreAt: "You are at",
    continueRoute: "Reach a named street to continue", clearRoute: "Clear current route",
    exits: "Exits from this location", next: "Next",
  },
  ja: {
    landmark: "オリジナル地図でロックヴィルを移動", heading: "ロックヴィル街路地図",
    chooseDestination: "目的地を選ぶ", headingNote: "印の付いた調査地点はペレルマンの要項に基づきます。",
    mapAlt: "1985年版オリジナルのロックヴィル中心街地図", destinations: "地図の目的地",
    fieldworkSuffix: "、調査目的地", currentSuffix: "、現在地",
    routeTo: "目的地への経路", arrived: "目的地に到着しました。", noStart: "名前のある通りへ移動すると経路案内を開始できます。",
    draftStep: "次の移動を入力欄へ", takeStep: "次の移動を実行", clear: "解除",
    empty: "地図上の点を選んでください。調査目的地は四角い印です。",
    mapRoutes: "地図と経路", changeRoute: "経路を変更",
    contextHelp: "出口を選ぶか、地図で通り名とランドマークを確認します。",
    contextFallback: "現在の描写に次の方角があります。",
    contextEmpty: "もう一度見て、出口、扉、乗り物、道を探してください。",
    openPlanner: "地図と経路案内を開く", emptyExits: "この文章には方角で示された出口がありません。",
    directions: "移動できる方角", currentScene: "現在の場面", youAreAt: "現在地",
    continueRoute: "名前のある通りへ進むと案内を続けられます", clearRoute: "現在の経路を解除",
    exits: "現在地からの出口", next: "次",
  },
} as const;
export const navigationUiText = (locale: Locale, key: keyof typeof NAVIGATION_UI.en) => NAVIGATION_UI[locale][key];
export const navigationSteps = (locale: Locale, steps: number, command?: string | null, place?: string | null) =>
  command ? locale === "ja"
    ? `あと${steps}ステップ · 次は ${command.toUpperCase()}${place ? `（${localizeSimulationPlace(locale, place)}方面）` : ""}`
    : `${steps} ${steps === 1 ? "step" : "steps"} · next ${command.toUpperCase()}${place ? ` toward ${place}` : ""}`
    : locale === "ja" ? `残り${steps}ステップ` : `${steps} ${steps === 1 ? "step" : "steps"} remaining`;
export const navigationRouteLabel = (locale: Locale, destination: string, command: string) =>
  locale === "ja" ? `${destination}への経路、次は ${command}` : `Route toward ${destination}; next ${command}`;

const SCENE_ACTION_UI = {
  en: {
    guidedLandmark: "Words mentioned here",
    guidedHeading: "Worth trying",
    guidedInstruction: "Choose one to draft a command",
    actionsLandmark: "Actions for things mentioned here",
    actionsHeading: "In this scene",
    actionsInstruction: "Actions written into the original story",
  },
  ja: {
    guidedLandmark: "この場面で言及された語",
    guidedHeading: "試してみる",
    guidedInstruction: "選ぶとコマンドを下書きします",
    actionsLandmark: "この場面で言及された対象へのアクション",
    actionsHeading: "この場面で",
    actionsInstruction: "原作に用意されたアクション",
  },
} as const;

export type SceneActionUiKey = keyof typeof SCENE_ACTION_UI.en;
export const sceneActionUiText = (locale: Locale, key: SceneActionUiKey) => SCENE_ACTION_UI[locale][key];
const MEAL_ACTION_UI = {
  en: { landmark: "Meal at Roy's Pagoda", heading: "Order a meal", guidedInstruction: "Choose the meal to draft an order you can edit before sending.", actionsInstruction: "Choose Order meal to send the command once.", orderMeal: "Order meal" },
  ja: { landmark: "ロイズ・パゴダでの食事", heading: "食事を注文する", guidedInstruction: "食事を選ぶと、注文のコマンドを下書きします。編集してから送信できます。", actionsInstruction: "「食事を注文する」を押すと、コマンドを1回送信します。", orderMeal: "食事を注文する" },
} as const;
export const mealActionUiText = (locale: Locale, key: keyof typeof MEAL_ACTION_UI.en) => MEAL_ACTION_UI[locale][key];

const CINEMA_ACTION_UI = {
  en: { landmark: "Cinema visit", heading: "Ticket purchase and theatre entry", guidedInstruction: "Choose an action to draft a command you can edit before sending.", actionsInstruction: "Choose an action to send its command once.", ticket: "Ticket", buy: "Buy", theatre: "Theatre", enter: "Enter", buyTicket: "Buy ticket", enterTheatre: "Enter theatre" },
  ja: { landmark: "映画館での体験", heading: "入場券の購入と上映室への入場", guidedInstruction: "操作を選ぶと英語のコマンドを入力欄に用意します。編集してから送信できます。", actionsInstruction: "操作を選ぶと、そのコマンドを1回送信します。", ticket: "入場券", buy: "購入する", theatre: "上映室", enter: "入る", buyTicket: "入場券を購入する", enterTheatre: "上映室に入る" },
} as const;
export const cinemaActionUiText = (locale: Locale, key: keyof typeof CINEMA_ACTION_UI.en) => CINEMA_ACTION_UI[locale][key];

const HOME_ACTION_UI = {
  en: { landmark: "Home doors", building: "Open the building entrance door with a key", apartment: "Open the apartment door with a key" },
  ja: { landmark: "自宅への扉", building: "建物入口の扉を鍵で開ける", apartment: "住居の扉を鍵で開ける" },
} as const;
export const homeActionUiText = (locale: Locale, key: keyof typeof HOME_ACTION_UI.en) => HOME_ACTION_UI[locale][key];

const HOME_MAP_UI = {
  en: { entrance: "Parkview Apartments entrance", arrived: "You have arrived at the building entrance." },
  ja: { entrance: "パークビュー・アパートの入口", arrived: "建物の入口に着きました。" },
} as const;
export const homeMapArrivalText = (locale: Locale) => HOME_MAP_UI[locale].arrived;

const CITY_HALL_TALK_HELP = {
  en: { guided: "Draft a command to talk to the government official. You can edit it before sending.", actions: "Choose Talk to send the command once." },
  ja: { guided: "政府職員と話すコマンドを下書きします。編集してから送信できます。", actions: "「話す」を押すと、コマンドを1回送信します。" },
} as const;
export const cityHallTalkHelp = (locale: Locale, mode: "guided" | "actions") => CITY_HALL_TALK_HELP[locale][mode];

const CHURCH_TALK_HELP = {
  en: { guided: "Draft a command to talk to the church elder. You can edit it before sending.", actions: "Choose Talk to send the command once." },
  ja: { guided: "教会の長老と話すコマンドを下書きします。編集してから送信できます。", actions: "「話す」を押すと、コマンドを1回送信します。" },
} as const;
export const churchTalkHelp = (locale: Locale, mode: "guided" | "actions") => CHURCH_TALK_HELP[locale][mode];

const INITIAL_ROUTE_ROOMS = new Set(["ST-MICHAELS", "ROCKVIL-CENTRE", "CITY-HALL", "KENNEDY-PARK", "ELM-AND-PARK", "COURTHOUSE", "MAIN-AND-KENNEDY", "CENTRE-AND-KENNEDY", "BODANSKI-SQUARE", "ELM-AND-UNIVERSITY", "ELM-UNDERPASS", "ROYS-PAGODA"]);
export const sceneActionsLocale = (locale: Locale, roomId: string | null | undefined, initial2041 = false): Locale =>
  roomId === "OFFICE" || (initial2041 && roomId && INITIAL_ROUTE_ROOMS.has(roomId)) ? locale : "en";

type PeofSceneObjectId = "PERELMAN" | "DESK" | "PERELMAN-DESK" | "DECODER" | "MAP" | "PEN" | "MAGAZINE-ARTICLE";
type PeofSceneActionId = "talk" | "examine" | "read" | "look-inside";

const PEOF_SCENE_OBJECT_NAMES: Readonly<Record<PeofSceneObjectId, string>> = {
  PERELMAN: "ペレルマン博士",
  DESK: "机",
  "PERELMAN-DESK": "机",
  DECODER: "デコーダー",
  MAP: "地図",
  PEN: "ペン",
  "MAGAZINE-ARTICLE": "雑誌記事",
};

const PEOF_SCENE_ACTION_LABELS: Readonly<Record<PeofSceneActionId, string>> = {
  talk: "話す",
  examine: "調べる",
  read: "読む",
  "look-inside": "中をのぞく",
};

const isPeofSceneObject = (objectId: string): objectId is PeofSceneObjectId => objectId in PEOF_SCENE_OBJECT_NAMES;
const isPeofSceneAction = (actionId: string): actionId is PeofSceneActionId => actionId in PEOF_SCENE_ACTION_LABELS;

export const localizeSceneObjectName = (locale: Locale, roomId: string | null | undefined, objectId: string, canonicalName: string) =>
  locale === "ja" && roomId === "ST-MICHAELS" && objectId === "CHURCH-OFFICIAL" ? "教会の長老"
    : locale === "ja" && roomId === "CITY-HALL" && objectId === "GOVERNMENT-OFFICIAL" ? "政府職員"
    : locale === "ja" && roomId === "OFFICE" && isPeofSceneObject(objectId) ? PEOF_SCENE_OBJECT_NAMES[objectId]
    : locale === "ja" && roomId === "BODANSKI-SQUARE" && objectId === "NEWSPAPER" ? "新聞"
      : locale === "ja" && roomId === "BODANSKI-SQUARE" && objectId === "NEWSPAPER-DISPENSER" ? "新聞販売機" : locale === "ja" && roomId === "ROYS-PAGODA" && objectId === "MEAL" ? "食事" : canonicalName;

export const localizeSceneActionLabel = (locale: Locale, roomId: string | null | undefined, objectId: string, actionId: string, canonicalLabel: string) =>
  locale === "ja" && roomId === "ST-MICHAELS" && objectId === "CHURCH-OFFICIAL" && actionId === "talk" ? "話す"
    : locale === "ja" && roomId === "CITY-HALL" && objectId === "GOVERNMENT-OFFICIAL" && actionId === "talk" ? "話す"
    : locale === "ja" && roomId === "OFFICE" && isPeofSceneObject(objectId) && isPeofSceneAction(actionId)
    ? PEOF_SCENE_ACTION_LABELS[actionId]
    : locale === "ja" && roomId === "BODANSKI-SQUARE" && objectId === "NEWSPAPER" && actionId === "buy" ? "買う"
      : locale === "ja" && roomId === "BODANSKI-SQUARE" && objectId === "NEWSPAPER" && actionId === "read" ? "読む" : locale === "ja" && roomId === "ROYS-PAGODA" && objectId === "MEAL" && actionId === "buy" ? "注文する" : canonicalLabel;

const ENGLISH_PHASE_TITLES = new Set(["origin", "comparative", "witness", "lockdown", "epilogue"]);

// Later-phase headings remain English even when the canonical interpreter has
// returned to Communications Mode. The visible branch, not the mode alone,
// determines the language inherited by assistive technology.
export const companionHeaderLanguage = (
  locale: Locale,
  mode: string | null,
  phase: string,
  hasLocalizedCurrentPlace = false,
): Locale => {
  // The rendered heading chooses currentPlace before every phase-owned title,
  // so its localized outlet name must win here in the same order.
  if (hasLocalizedCurrentPlace) return locale;
  return ENGLISH_PHASE_TITLES.has(phase) || (mode !== null && mode !== "Communications Mode") ? "en" : locale;
};

const OUTLET_LABELS: Partial<Record<Locale, Readonly<Record<string, string>>>> = {
  ja: {
    PPCC: "PRISMプロジェクト管制センター",
    RCRO: "屋上",
    PEOF: "ペレルマン博士のオフィス",
    PCAF: "カフェテリア",
    MACO: "メインコンピューター・コア",
    WNNF: "WNNフィード",
  },
};

export const localizeOutletLabel = (locale: Locale, code: string, canonicalLabel: string) =>
  OUTLET_LABELS[locale]?.[code.toUpperCase()] ?? canonicalLabel;

const SIMULATION_PLACE_LABELS: Partial<Record<Locale, Readonly<Record<string, string>>>> = {
  ja: {
    "Museum Entrance": "博物館入口",
    Cinema: "映画館",
    "Main & River": "メイン通りとリバー通り",
    "Main & Church": "メイン通りとチャーチ通り",
    "Church Entrance": "教会入口",
    "St. Michael's": "聖ミカエル教会",
    "Elm & Kennedy": "エルム通りとケネディ通り",
    "Elm & River": "エルム通りとリバー通り",
    "Southway & River": "サウスウェイ通りとリバー通り",
    "Bend": "曲がり角",
    "Wicker & River": "ウィッカー通りとリバー通り",
    "Power Station Entrance": "発電所入口",
    "Power Station": "発電所",
    "Elm & University": "エルム通りとユニバーシティ大通り",
    "Elm Underpass": "エルム通りの高架下",
    "Roy's Pagoda": "ロイズ・パゴダ",
    "Rockvil Centre": "ロックヴィル中央広場",
    "City Hall": "市役所",
    "Main & Kennedy": "メイン通りとケネディ通り",
    "Centre & Kennedy": "センター通りとケネディ通り",
    "Bodanski Square": "ボダンスキー広場",
    "Elm & Park": "エルム通りとパーク通り",
    Courthouse: "裁判所",
    "Kennedy Park": "ケネディ公園",
  },
};

// Wrapper-owned location copy uses the exact accepted canonical room identity.
// The raw GridWindow status remains English, and unknown rooms fail closed.
const HOME_PLACE_LABELS: Readonly<Record<string, string>> = {
  "Southway & Park": "サウスウェイ通りとパーク通り",
  "Parkview Apartments": "パークビュー・アパート",
  "Hall Near Your Apartment": "自宅前の廊下",
  "Living Room": "居間",
};

export const localizeSimulationPlace = (locale: Locale, canonicalPlace: string, home2041 = false) =>
  (locale === "ja" && home2041 ? HOME_PLACE_LABELS[canonicalPlace] : undefined)
  ?? SIMULATION_PLACE_LABELS[locale]?.[canonicalPlace] ?? canonicalPlace;

const SIMULATION_MAP_LABELS: Partial<Record<Locale, Readonly<Record<string, string>>>> = {
  ja: {
    "north-central": "ノース・セントラル駅",
    newspaper: "新聞",
    meal: "レストラン",
    official: "市役所",
    power: "発電所",
    church: "聖ミカエル教会",
    movie: "映画館",
    infotech: "インフォテック・ビル",
    kennedy: "ケネディ公園",
    court: "裁判所",
  },
};

// Map labels are keyed by their UI identity rather than target room. This keeps
// landmarks, fieldwork destinations, and room names distinct even when they
// point at the same canonical world-data ID. Unknown identities fail closed.
export const localizeSimulationMapLabel = (locale: Locale, identity: string, canonicalLabel: string, home2041 = false) =>
  identity === "home" && home2041 ? HOME_MAP_UI[locale].entrance : SIMULATION_MAP_LABELS[locale]?.[identity] ?? canonicalLabel;

// H2-approved Home leaves include two identical door responses with different room identities.
const HOME_OBSERVED_STORY_CATALOG = [
  ["southway-heading", "SOUTHWAY-AND-PARK", ["S", "SOUTH", "E", "EAST"], "Southway & Park", HOME_PLACE_LABELS["Southway & Park"], "title"],
  ["building-heading", "PARKVIEW-APARTMENTS", ["W", "WEST", "E", "EAST"], "Parkview Apartments", HOME_PLACE_LABELS["Parkview Apartments"], "title"],
  ["hall-heading", "PARKVIEW-HALL", ["IN", "S", "SOUTH"], "Hall Near Your Apartment", HOME_PLACE_LABELS["Hall Near Your Apartment"], "title"],
  ["living-room-heading", "LIVING-ROOM", ["N", "NORTH", "LOOK"], "Living Room", HOME_PLACE_LABELS["Living Room"], "title"],
  ["southway-busy", "SOUTHWAY-AND-PARK", ["S", "SOUTH"], "Southway bends sharply at this intersection, leading east and southwest. Park Street begins here and heads north. There are new buildings on the northeast and western corners, and older-looking buildings to the northwest and southeast. A grocery store, its brightly lit window heaped with food, spans the southern side of the street. The sidewalks and street are crowded with people.", "ここでサウスウェイ通りは大きく折れ、東と南西に延びている。パーク通りはこの交差点から北へ延びる。北東と西の角には新しい建物があり、北西と南東の角には古めかしい建物がある。通りの南側いっぱいに食料品店があり、明るく照らされたショーウィンドウには食べ物が山積みになっている。歩道も車道も人で混み合っている。", "prose"],
  ["southway-quiet", "SOUTHWAY-AND-PARK", ["S", "SOUTH"], "Southway bends sharply at this intersection, leading east and southwest. Park Street begins here and heads north. There are new buildings on the northeast and western corners, and older-looking buildings to the northwest and southeast. A grocery store, its brightly lit window heaped with food, spans the southern side of the street. The midday crowds have almost completely dispersed; the street is much less busy now.", "ここでサウスウェイ通りは大きく折れ、東と南西に延びている。パーク通りはこの交差点から北へ延びる。北東と西の角には新しい建物があり、北西と南東の角には古めかしい建物がある。通りの南側いっぱいに食料品店があり、明るく照らされたショーウィンドウには食べ物が山積みになっている。昼どきの人混みはほとんど散り、通りはずっと空いている。", "prose"],
  ["southway-probe", "SOUTHWAY-AND-PARK", ["S", "SOUTH"], "Southway bends sharply at this intersection, leading east and southwest. Park Street begins here and heads north. There are new buildings on the northeast and western corners, and older-looking buildings to the northwest and southeast. A grocery store, its brightly lit window heaped with food, spans the southern side of the street.", "ここでサウスウェイ通りは大きく折れ、東と南西に延びている。パーク通りはこの交差点から北へ延びる。北東と西の角には新しい建物があり、北西と南東の角には古めかしい建物がある。通りの南側いっぱいに食料品店があり、明るく照らされたショーウィンドウには食べ物が山積みになっている。", "prose"],
  ["vestibule", "PARKVIEW-APARTMENTS", ["W", "WEST"], "You are in the vestibule of a typical high-rise city apartment building. A wide expanse of labelled buzzers and tiny mailboxes fills one wall. Glass doors lie closed to the west. Next to this inner door is a picturephone. The street lies to the east.", "よくある都市の高層アパートの風除室にいる。壁の一面には、名札の付いた呼び鈴と小さな郵便受けがずらりと並ぶ。西側のガラス扉は閉まっている。その扉のそばにはテレビ電話がある。東に出ると通りだ。", "prose"],
  ["building-door-opens", "PARKVIEW-APARTMENTS", ["OPEN DOOR WITH KEY"], "The door opens.", "扉が開く。", "prose"],
  ["building-door-locked", "PARKVIEW-APARTMENTS", ["IN"], "The door to the inner lobby is locked.", "内側のロビーへ通じる扉には鍵がかかっている。", "prose"],
  ["elevator-to-hall", "PARKVIEW-HALL", ["IN"], "You enter the inner lobby and take the elevator up to your floor.", "内側のロビーに入り、エレベーターで自宅のある階へ上がる。", "prose"],
  ["hall", "PARKVIEW-HALL", ["IN"], "You are standing in the hall at the door to your apartment, which lies closed to the north. The stairs and elevators to the street are off to the east.", "自宅の扉の前の廊下にいる。扉は北にあり、閉まっている。通りへ下りる階段とエレベーターは東にある。", "prose"],
  ["apartment-door-opens", "PARKVIEW-HALL", ["OPEN DOOR WITH KEY"], "The door opens.", "扉が開く。", "prose"],
  ["apartment-door-closed", "PARKVIEW-HALL", ["N", "NORTH"], "The door is closed.", "扉は閉まっている。", "prose"],
  ["living-room", "LIVING-ROOM", ["N", "NORTH", "LOOK"], HOME_LIVING_ROOM, "ここは自宅の広々とした居間だ。北に寝室、東に台所がある。南の壁際にはソファがあり、その隣の玄関扉は開いている。西には大きな窓があり、外の景色を一望できる。", "prose"],
  ["easel-and-word-processor", "LIVING-ROOM", ["N", "NORTH", "LOOK"], HOME_FURNISHINGS, "窓辺の明るく気持ちのよい一角に、ジルのイーゼルが置かれている。いま描いている絵がそこに載っている。部屋の一角には、執筆に使っている古いワープロがある。", "prose"],
  ["romance-novel", "LIVING-ROOM", ["N", "NORTH", "LOOK"], "There is a romance novel here.", "恋愛小説が一冊ある。", "prose"],
  ["jill-painting", "LIVING-ROOM", ["N", "NORTH", "LOOK"], "Jill is standing at the easel, working on her current painting.", "ジルがイーゼルの前に立ち、絵を描いている。", "prose"],
  ["jill-painting-greeting", "LIVING-ROOM", ["N", "NORTH"], "Jill looks up from her painting. \"Hi, hon. Any news from your agent today?\"", "ジルが描きかけの絵から顔を上げる。「ねえ、あなた。今日、エージェントから何か連絡はあった？」", "prose"],
  ["jill-tidying", "LIVING-ROOM", ["N", "NORTH", "LOOK"], "Jill is walking around, neatening and cleaning the living room.", "ジルが居間を歩き回りながら、片づけや掃除をしている。", "prose"],
  ["jill-tidying-greeting", "LIVING-ROOM", ["N", "NORTH"], "Jill stops working for a moment and smiles at you. \"Hi, hon. Any news from your agent today?\"", "ジルが手を休めて、こちらにほほえむ。「ねえ、あなた。今日、エージェントから何か連絡はあった？」", "prose"],
  ["jill-reading", "LIVING-ROOM", ["LOOK"], "Jill picks up a book and sits down on the couch to read it.", "ジルが本を手に取り、ソファに腰を下ろして読み始める。", "prose"],
  ["back-to-vestibule", "PARKVIEW-APARTMENTS", ["E", "EAST"], "You descend to the first floor and head for the lobby...", "1階に下り、ロビーへ向かう……", "prose"],
  ["elm-park-return", "ELM-AND-PARK", ["N", "NORTH"], "Elm & Park", SIMULATION_PLACE_LABELS.ja!["Elm & Park"], "title"],
] as const;

type HomeStoryContentId = `part1.simulation.home.${typeof HOME_OBSERVED_STORY_CATALOG[number][0]}`;


// T2-approved leaves from the adopted Release 79 transit observations.
// The English sign lines retain their exact indentation for matching.
const TRANSIT_OBSERVED_STORY_CATALOG = [
  ["ELM-AND-PARK", ["SW", "SOUTHWEST"], [
    ["elm-park-heading", "Elm & Park", localizeSimulationPlace("ja", "Elm & Park"), "title"],
    ["elm-park-crowded", "This is the intersection of the north-south Park Street and the east-west Elm Street. A park entrance is on the northeast corner, and large, old-fashioned edifices occupy the other three corners of the intersection. The sidewalks and street are crowded with people.", "ここは南北に走るパーク通りと東西に走るエルム通りの交差点だ。北東の角には公園の入口があり、残る三つの角には古風な大建築が建っている。歩道も車道も人で混み合っている。"],
  ]],
  ["ELM-AND-UNIVERSITY", ["W", "WEST"], [
    ["university-street-heading", "Elm & University", localizeSimulationPlace("ja", "Elm & University"), "title"],
    ["university-street", "University Avenue forks off to the northwest, meandering into the campus which spans the north side of Elm Street here. A tall apartment complex is on the south side of the street. The top of some steps indicate an entrance to the Tubes.", "ユニバーシティ大通りが北西へ枝分かれし、このあたりではエルム通りの北側に広がるキャンパスの中へ、曲がりくねって延びている。通りの南側には高層の集合住宅がある。階段の上端が、地下交通網チューブへの入口の目印になっている。"],
  ]],
  ["TUBE-AT-UNIVERSITY", ["DOWN"], [
    ["university-heading", "Tube Station", "大学前チューブ駅", "title"],
    ["university-platform", "You are on a platform between two sets of tracks which lie to the northwest and southeast. On the wall is a brown sign which reads:", "北西側と南東側の線路に挟まれたホームにいる。壁の茶色い看板には、こうある。"],
    ["university-sign-streets", "  Elm Street and University Avenue", "\u00a0".repeat(2) + "エルム通りとユニバーシティ大通り"],
    ["university-sign-campus", "            (Rockvil U)", "\u00a0".repeat(12) + "（ロックヴィル大学）"],
    ["university-sign-terminus", "     (Brown Tubeline Terminus)", "\u00a0".repeat(5) + "（ブラウン線終点）"],
    ["university-stairs", "A stairway leads up out of the station.", "駅の外へ出る上り階段がある。"],
  ]],
  ["TUBE-AT-UNIVERSITY", ["WAIT FOR 1 MINUTE"], [
    ["university-wait", "Time passes...", "時間が過ぎていく……"],
    ["university-car-arrives", "A brown tubecar, marked \"University\" whooshes into the station on the southeast set of tracks. As the sign changes to \"Airport,\" the doors open and people begin boarding and debarking.", "「大学前」と表示したブラウン線の車両が、南東側の線路を勢いよくホームに入ってくる。行先表示が「空港」に変わると扉が開き、人々が乗り降りを始める。"],
    ["university-car-departs", "The doors of the brown tubecar slide shut, and it glides out of the station in the same direction that it came from.", "ブラウン線の車両の扉がすっと閉まり、車両は来た方へ滑るように駅を出ていく。"],
  ]],
  ["TUBE-AT-UNIVERSITY", ["IN"], [
    ["university-in-refused", "There's no train here at the moment.", "いま、ここに列車は来ていない。"],
  ]],
  ["TUBE-AT-UNIVERSITY", ["RECORD"], [
    ["university-record-on", "Record feature activated.", "記録機能を起動しました。"],
  ]],
  ["TUBE-AT-UNIVERSITY", ["RECORD OFF"], [
    ["university-record-off", "Record feature deactivated.", "記録機能を停止しました。"],
  ]],
  ["BROWN-TUBECAR", ["IN"], [
    ["brown-car-heading", "Tubecar", "ブラウン線の車内", "title"],
    ["brown-car-open", "This is a typical tubecar, clean and free of graffiti. The doors of the car are open.", "よくあるチューブの車両だ。車内はきれいで、落書きもない。扉は開いている。"],
  ]],
  ["BROWN-TUBECAR", ["WAIT FOR 1 MINUTE"], [
    ["brown-wait", "Time passes...", "時間が過ぎていく……"],
    ["brown-departs-university", "The doors of the brown tubecar slide shut, and it glides out of the station in the same direction that it came from.", "ブラウン線の車両の扉がすっと閉まり、車両は来た方へ滑るように駅を出ていく。"],
    ["brown-arrival", "The tubecar glides into a station, and you can make out a sign reading:", "車両が滑るように駅に入り、看板の文字が見えてくる。"],
    ["brown-junction-sign-terminal", "          Skybus Terminal", "\u00a0".repeat(10) + "スカイバス・ターミナル"],
    ["brown-junction-sign-transfer", "  (Transfer Between Brown and Red)", "\u00a0".repeat(2) + "（ブラウン線とレッド線の乗り換え）"],
    ["brown-junction-doors-open", "The car comes to a stop and the doors slide open.", "車両が止まり、扉がすっと開く。"],
  ]],
  ["BROWN-TUBECAR", ["RECORD"], [
    ["brown-record-on", "Record feature activated.", "記録機能を起動しました。"],
  ]],
  ["BROWN-TUBECAR", ["OUT"], [
    ["brown-out-refused", "You can't leave the tubecar between stations!", "駅と駅のあいだでは車両から降りられない！"],
  ]],
  ["TUBE-JUNCTION", ["OUT"], [
    ["junction-heading", "Tube Station", "ジャンクション駅", "title"],
    ["junction-platform", "You are on a central platform between four sets of tracks. On the wall is a sign, in brown and red:", "4本の線路に囲まれた中央ホームにいる。壁の茶色と赤の看板には、こうある。"],
    ["junction-sign-terminal", "          Skybus Terminal", "\u00a0".repeat(10) + "スカイバス・ターミナル"],
    ["junction-sign-transfer", "  (Transfer Between Brown and Red)", "\u00a0".repeat(2) + "（ブラウン線とレッド線の乗り換え）"],
    ["junction-tracks", "Tracks for the Brownline tubecars lie to the southeast and northwest. Another pair of tracks, for the Redline, lie down some steps to the southwest and northeast. A stairway leads up out of the station.", "ブラウン線の線路は南東と北西にある。階段を少し下りると、南西と北東にレッド線の線路がある。駅の外へは階段を上る。"],
    ["junction-car-waiting", "A tubecar is sitting on the tracks to the southeast.", "南東側の線路に車両が停まっている。"],
  ]],
  ["TUBE-JUNCTION", ["RECORD OFF"], [
    ["junction-record-off", "Record feature deactivated.", "記録機能を停止しました。"],
    ["junction-car-departs", "The doors of the brown tubecar slide shut, and it glides out of the station.", "ブラウン線の車両の扉がすっと閉まり、車両は滑るように駅を出ていく。"],
  ]],
  ["SKYBUS-TERMINAL", ["UP"], [
    ["skybus-heading", "Skybus Terminal", "スカイバス・ターミナル", "title"],
    ["skybus-terminal", "This is part of the Commuter Skybus System (CSS), built during the 2010's by the now-defunct Federal Energy Independence Agency. Skybuses depart from this terminal for many suburban points. The boarding platforms lie to the northwest, and the exit to the street is southeast. A stairway leads downward.", "ここは通勤用スカイバス網（CSS）の施設だ。いまは廃止された連邦エネルギー自立庁が2010年代に建設した。このターミナルから、郊外の各地へスカイバスが出る。乗り場は北西にあり、通りへの出口は南東にある。下へ通じる階段がある。"],
  ]],
  ["MAIN-AND-KENNEDY", ["SE", "SOUTHEAST"], [
    ["main-kennedy-heading", "Main & Kennedy", localizeSimulationPlace("ja", "Main & Kennedy"), "title"],
  ]],
  ["KENNEDY-PARK", ["SW", "SOUTHWEST"], [
    ["kennedy-park-heading", "Kennedy Park", localizeSimulationPlace("ja", "Kennedy Park"), "title"],
  ]],
] as const;

type TransitStoryContentId = `part1.simulation.transit.${typeof TRANSIT_OBSERVED_STORY_CATALOG[number][2][number][0]}`;

// Intentionally tiny and exact: this PoC only presents deterministic translations
// of the canonical opening. Anything not listed remains verbatim English.
const OPENING_TRANSLATIONS: ReadonlyArray<readonly [string | RegExp, string]> = [
  [/"Tomorrow never yet[ \t]*\r?\n[ \t]*On any human being rose or set\."/, "「明日という日はまだ、\nいかなる人間の上にも昇らず、沈みもしなかった。」"],
  ["[Hit any key to continue.]", "［いずれかのキーを押して続けてください。］"],
  ["Infocom interactive fiction - a science fiction story", "Infocom インタラクティブ・フィクション ― SFストーリー"],
  ["Copyright (c) 1985 by Infocom, Inc. All rights reserved.", "Copyright (c) 1985 Infocom, Inc. All rights reserved.（著作権表示）"],
];

export const localizeStoryTranscript = (rawEnglish: string, locale: Locale) => {
  if (locale === "en") return rawEnglish;
  return OPENING_TRANSLATIONS.reduce(
    (presented, [english, japanese]) => presented.replace(english, japanese),
    rawEnglish,
  );
};

export type StoryContentId =
  | HomeStoryContentId
  | TransitStoryContentId
  | "part1.initial.incoming-message"
  | "part1.initial.release"
  | "part1.initial.communications"
  | "part1.initial.outlets"
  | "part1.communications.inventory-empty"
  | "part1.communications.peof.title"
  | "part1.communications.peof.description"
  | "part1.communications.peof.perelman-working"
  | "part1.communications.peof.desk-description"
  | "part1.communications.peof.perelman-description"
  | "part1.communications.peof.decoder-package-note"
  | "part1.communications.peof.map-package-note"
  | "part1.communications.peof.pen-package-note"
  | "part1.communications.peof.magazine-article-package-note"
  | "part1.communications.peof.time-passes"
  | "part1.communications.peof.secretary-departure"
  | "part1.communications.peof.simulation-staff-arrival"
  | "part1.communications.peof.simulation-brief-intro"
  | "part1.communications.peof.simulation-brief-assignment"
  | "part1.communications.peof.simulation-brief-realtime"
  | "part1.communications.peof.perelman-return"
  | "part1.simulation.security-prompt"
  | "part1.simulation.ten-years-hence"
  | "part1.simulation.kennedy-park.title"
  | "part1.simulation.kennedy-park.description"
  | "part1.simulation.elm-park.title"
  | "part1.simulation.elm-park.description"
  | "part1.simulation.courthouse.title"
  | "part1.simulation.courthouse.description"
  | "part1.simulation.courthouse.session"
  | "part1.simulation.newspaper.route"
  | "part1.simulation.newspaper.purchase"
  | "part1.simulation.newspaper.article"
  | "part1.simulation.restaurant.route"
  | "part1.simulation.restaurant.meal"
  | "part1.simulation.city-hall.plaza-heading"
  | "part1.simulation.city-hall.plaza"
  | "part1.simulation.city-hall.heading"
  | "part1.simulation.city-hall.building"
  | "part1.simulation.city-hall.presence"
  | "part1.simulation.city-hall.conversation"
  | "part1.simulation.city-hall.return"
  | "part1.simulation.power-station.elm-kennedy.heading"
  | "part1.simulation.power-station.elm-kennedy.description"
  | "part1.simulation.power-station.elm-river.heading"
  | "part1.simulation.power-station.elm-river.description"
  | "part1.simulation.power-station.southway-river.heading"
  | "part1.simulation.power-station.southway-river.description"
  | "part1.simulation.power-station.bend.heading"
  | "part1.simulation.power-station.bend.description"
  | "part1.simulation.power-station.wicker-river.heading"
  | "part1.simulation.power-station.wicker-river.description"
  | "part1.simulation.power-station.entrance.heading"
  | "part1.simulation.power-station.entrance.description"
  | "part1.simulation.power-station.station.heading"
  | "part1.simulation.power-station.station.description"
  | "part1.simulation.church.main-river.heading"
  | "part1.simulation.church.main-church.heading"
  | "part1.simulation.church.entrance.heading"
  | "part1.simulation.church.church.heading"
  | "part1.simulation.church.main-river.description-1"
  | "part1.simulation.church.main-river.description-2"
  | "part1.simulation.church.main-church.description"
  | "part1.simulation.church.entrance.description"
  | "part1.simulation.church.church.description"
  | "part1.simulation.church.presence"
  | "part1.simulation.church.conversation"
  | "part1.simulation.church.return"
  | "part1.simulation.cinema.museum.heading"
  | "part1.simulation.cinema.lobby.heading"
  | "part1.simulation.cinema.theatre.heading"
  | "part1.simulation.cinema.museum.description"
  | "part1.simulation.cinema.lobby.description"
  | "part1.simulation.cinema.purchase"
  | "part1.simulation.cinema.entry"
  | "part1.simulation.cinema.movie"
  | "part1.simulation.cinema.no-ticket"
  | "part1.simulation.cinema.main-kennedy.heading"
  | "part1.simulation.cinema.centre-kennedy.heading"
  | "part1.simulation.cinema.square-heading"
  | "part1.simulation.cinema.square-dispenser"
  | "part1.simulation.record-activated"
  | "part1.simulation.record-deactivated";

// Normal parser-turn localization is keyed by stable story IDs. Canonical
// English is supplied by the recognizer and remains the per-block fallback.
const STORY_CATALOG: Partial<Record<Locale, Partial<Record<StoryContentId, string>>>> = {
  ja: {
    "part1.initial.incoming-message": "公式メッセージ回線から、メッセージが届くのを「聞く」。\n\n「PRISM？ ペレルマンだ。心理テストはすべて100％で合格した。つまり、目覚めのあともトラウマや深刻な影響なく回復したということだ。まもなくシミュレーションを開始できる。ところで、君の記事が『Dakota Online』最新号に載っているよ。」",
    "part1.initial.release": "Infocom インタラクティブ・フィクション ― SFストーリー\nCopyright (c) 1985 Infocom, Inc. All rights reserved.（著作権表示）\nA Mind Forever Voyaging は Infocom, Inc. の商標です。\nRelease 79 / Serial number 851122",
    "part1.initial.communications": "通信モードに入りました。以下の場所には通信アウトレットが設置されています。",
    "part1.initial.outlets": "PRISMプロジェクト管制センター (PPCC)\n屋上 (RCRO)\nペレルマンのオフィス (PEOF)\nカフェテリア (PCAF)\nメインコンピューター・コア (MACO)\nWNNフィード (WNNF)\n特定のアウトレットを起動するには、対応するコードを入力してください。",
  },
};

export const localizeStoryContent = (
  contentId: StoryContentId,
  canonicalText: string,
  locale: Locale,
) => STORY_CATALOG[locale]?.[contentId] ?? canonicalText;

// Structured projections keep the stable catalog IDs above while replacing
// only leaves that canonical Parchment actually supplied. A missing translated
// leaf therefore falls back to that observed English leaf, never a story
// literal manufactured by the wrapper.
const STRUCTURED_STORY_CATALOG: Partial<Record<Locale, Partial<Record<StoryContentId, Readonly<Record<string, string>>>>>> = {
  ja: {
    "part1.initial.release": {
      "A Mind Forever Voyaging": "A Mind Forever Voyaging",
      "Infocom interactive fiction - a science fiction story": "Infocom インタラクティブ・フィクション ― SFストーリー",
      "Copyright (c) 1985 by Infocom, Inc. All rights reserved.": "Copyright (c) 1985 Infocom, Inc. All rights reserved.（著作権表示）",
      "A Mind Forever Voyaging is a trademark of Infocom, Inc.": "A Mind Forever Voyaging は Infocom, Inc. の商標です。",
      "Release 79 / Serial number 851122": "Release 79 / Serial number 851122",
    },
    "part1.initial.outlets": {
      PPCC: "PRISMプロジェクト管制センター (PPCC)",
      RCRO: "屋上 (RCRO)",
      PEOF: "ペレルマンのオフィス (PEOF)",
      PCAF: "カフェテリア (PCAF)",
      MACO: "メインコンピューター・コア (MACO)",
      WNNF: "WNNフィード (WNNF)",
      "To activate a specific outlet, submit the associated code.": "特定のアウトレットを起動するには、対応するコードを入力してください。",
    },
  },
};

type ObservedStoryTranslation = Readonly<{
  contentId: StoryContentId;
  text: string;
  // Some canonical room titles use the same Parchment style as prose. The
  // exact observed leaf may therefore carry its narrow semantic identity.
  kind?: "title";
}>;

type ObservedStoryCatalogEntry = Readonly<{
  canonicalLeaf: string;
  // Optional raw-English command context narrows identity when one observed
  // transition is not evidence that the leaf owns this role globally.
  canonicalCommand?: string;
  translation: ObservedStoryTranslation;
}>;

// Option 2b prototype catalog. Unlike passage-owned structured catalogs, its
// identity is the exact canonical leaf observed at runtime, optionally narrowed
// by its canonical command. Keeping this catalog separate prevents unrelated
// ordinary-turn contexts from acquiring translations or semantic roles.
const OBSERVED_STORY_CATALOG: Partial<Record<Locale, ReadonlyArray<ObservedStoryCatalogEntry>>> = {
  ja: [
    {
      canonicalLeaf: "You have no appendages, remember?",
      translation: { contentId: "part1.communications.inventory-empty", text: "手足はないことを忘れたのか？" },
    },
    {
      canonicalCommand: "PEOF",
      canonicalLeaf: "Dr. Perelman's Office",
      translation: { contentId: "part1.communications.peof.title", text: "ペレルマン博士のオフィス", kind: "title" },
    },
    {
      canonicalCommand: "PEOF",
      canonicalLeaf: "This is the office of your creator, Dr. Abraham Perelman. It is cluttered and disorganized. Overstuffed bookshelves line the room. Perelman's desk is covered with a number of items, including a decoder, a map of the city, a ball-point pen, and a printout of a magazine article.",
      translation: { contentId: "part1.communications.peof.description", text: "ここは、あなたの創造者であるエイブラハム・ペレルマン博士のオフィスだ。室内は物であふれ、散らかっている。ぎっしり詰まった本棚が部屋を囲んでいる。ペレルマンの机の上には、デコーダー、街の地図、ボールペン、雑誌記事のプリントアウトなど、さまざまな品が置かれている。" },
    },
    {
      canonicalCommand: "PEOF",
      canonicalLeaf: "Dr. Perelman is sitting at his desk, working.",
      translation: { contentId: "part1.communications.peof.perelman-working", text: "ペレルマン博士は机に向かい、仕事をしている。" },
    },
    {
      canonicalCommand: "LOOK",
      canonicalLeaf: "Dr. Perelman's Office",
      translation: { contentId: "part1.communications.peof.title", text: "ペレルマン博士のオフィス", kind: "title" },
    },
    {
      canonicalCommand: "LOOK",
      canonicalLeaf: "This is the office of your creator, Dr. Abraham Perelman. It is cluttered and disorganized. Overstuffed bookshelves line the room. Perelman's desk is covered with a number of items, including a decoder, a map of the city, a ball-point pen, and a printout of a magazine article.",
      translation: { contentId: "part1.communications.peof.description", text: "ここは、あなたの創造者であるエイブラハム・ペレルマン博士のオフィスだ。室内は物であふれ、散らかっている。ぎっしり詰まった本棚が部屋を囲んでいる。ペレルマンの机の上には、デコーダー、街の地図、ボールペン、雑誌記事のプリントアウトなど、さまざまな品が置かれている。" },
    },
    {
      canonicalCommand: "LOOK",
      canonicalLeaf: "Dr. Perelman is sitting at his desk, working.",
      translation: { contentId: "part1.communications.peof.perelman-working", text: "ペレルマン博士は机に向かい、仕事をしている。" },
    },
    {
      canonicalCommand: "EXAMINE DESK",
      canonicalLeaf: "Perelman's desk is covered with a number of items, including a decoder, a map of the city, a ball-point pen, and a printout of a magazine article.",
      translation: { contentId: "part1.communications.peof.desk-description", text: "ペレルマンの机の上には、デコーダー、街の地図、ボールペン、雑誌記事のプリントアウトなど、さまざまな品が置かれている。" },
    },
    {
      canonicalCommand: "EXAMINE DR PERELMAN",
      canonicalLeaf: "Perelman is an older man, in his late fifties, and has a white goatee.",
      translation: { contentId: "part1.communications.peof.perelman-description", text: "ペレルマンは50代後半の年配の男性で、白い山羊ひげをたくわえている。" },
    },
    {
      canonicalCommand: "EXAMINE DECODER",
      canonicalLeaf: "[This is the decoder that you'll find in your A Mind Forever Voyaging package.]",
      translation: { contentId: "part1.communications.peof.decoder-package-note", text: "［これは、あなたの『A Mind Forever Voyaging』パッケージに入っているデコーダーです。］" },
    },
    {
      canonicalCommand: "EXAMINE MAP",
      canonicalLeaf: "[This is the map that you'll find in your A Mind Forever Voyaging package.]",
      translation: { contentId: "part1.communications.peof.map-package-note", text: "［これは、あなたの『A Mind Forever Voyaging』パッケージに入っている地図です。］" },
    },
    {
      canonicalCommand: "EXAMINE PEN",
      canonicalLeaf: "[This is the pen that you'll find in your A Mind Forever Voyaging package.]",
      translation: { contentId: "part1.communications.peof.pen-package-note", text: "［これは、あなたの『A Mind Forever Voyaging』パッケージに入っているペンです。］" },
    },
    {
      canonicalCommand: "EXAMINE MAGAZINE ARTICLE",
      canonicalLeaf: "[This is the magazine article that you'll find in your A Mind Forever Voyaging package.]",
      translation: { contentId: "part1.communications.peof.magazine-article-package-note", text: "［これは、あなたの『A Mind Forever Voyaging』パッケージに入っている雑誌記事です。］" },
    },
    {
      canonicalCommand: "WAIT",
      canonicalLeaf: "Time passes...",
      translation: { contentId: "part1.communications.peof.time-passes", text: "時間が過ぎていく……" },
    },
    {
      canonicalCommand: "WAIT",
      canonicalLeaf: "Alyson Price, Perelman's secretary, pops her head in the doorway. \"Hey Doc! Need me for anything else tonight?\" Perelman, grinning, responds, \"Not unless you've decided to dump that unfairly handsome husband of yours.\" She looks exasperated at what is obviously an old joke and shakes a fist at him in a mock threat. \"Really, though, I'll be fine,\" says Perelman. \"Scram.\" She disappears from sight, shouting from the next room, \"Good night, Doc. Don't stay too late!\"",
      translation: { contentId: "part1.communications.peof.secretary-departure", text: "ペレルマンの秘書、アリソン・プライスが戸口からひょいと顔をのぞかせる。「ねえ博士！　今夜、ほかに何か用はある？」ペレルマンはにやりとして答える。「その反則なくらいハンサムなご亭主を捨てる気になったのなら話は別だがね」明らかに聞き飽きた冗談に、彼女はうんざりした顔で、脅すふりをして拳を振る。「冗談はさておき、本当にもう大丈夫だよ」とペレルマン。「さあ、帰った帰った」彼女は姿を消し、隣の部屋から声を張り上げる。「おやすみ、博士。あんまり遅くまで残らないでね！」" },
    },
    {
      canonicalCommand: "WAIT",
      canonicalLeaf: "A PRISM Project staff member dashes in and hands Perelman a note before leaving. Glancing at the note, Perelman walks to a point beyond your field of vision. A moment later, you hear a click, as of a switch being turned.",
      translation: { contentId: "part1.communications.peof.simulation-staff-arrival", text: "PRISMプロジェクトのスタッフが駆け込んできて、ペレルマンにメモを手渡すと立ち去る。メモに目を通したペレルマンは、あなたの視界の外へ歩いていく。しばらくして、スイッチを入れたようなカチッという音が聞こえる。" },
    },
    {
      canonicalCommand: "WAIT",
      canonicalLeaf: "A message begins coming over the message line: \"Perelman to PRISM. The programming team has finished entering the parameters for the Plan. This is it: you can enter Simulation Mode at any time. The Social Science group has come up with a list of things to record:",
      translation: { contentId: "part1.communications.peof.simulation-brief-intro", text: "通信回線からメッセージが流れ始める。「ペレルマンからPRISMへ。プログラミング・チームがプランのパラメーター入力を完了した。いよいよだ――いつでもシミュレーション・モードに入れる。社会科学グループが記録すべき項目のリストをまとめた。" },
    },
    {
      canonicalCommand: "WAIT",
      canonicalLeaf: "By the way, since the Simulation Controller will be doing so much data-crunching on the fly, it appears the simulation will run in real time -- a minute there will approximately equal a minute here. Well, good luck!\"",
      translation: { contentId: "part1.communications.peof.simulation-brief-realtime", text: "なお、シミュレーション・コントローラーが進行中に大量のデータ処理を行うため、シミュレーションはリアルタイムで進むようだ――向こうでの1分が、こちらでの約1分に相当する。それでは、健闘を祈る！」" },
    },
    {
      canonicalCommand: "WAIT",
      canonicalLeaf: "A moment later, Perelman walks back into your field of vision.",
      translation: { contentId: "part1.communications.peof.perelman-return", text: "しばらくして、ペレルマンがあなたの視界に戻ってくる。" },
    },
    {
      canonicalCommand: "WAIT",
      canonicalLeaf: "   Eating a meal in a restaurant",
      translation: { contentId: "part1.communications.peof.simulation-brief-assignment", text: "レストランで食事をすること" },
    },
    {
      canonicalCommand: "WAIT",
      canonicalLeaf: "   Talking to a government official",
      translation: { contentId: "part1.communications.peof.simulation-brief-assignment", text: "政府職員と話すこと" },
    },
    {
      canonicalCommand: "WAIT",
      canonicalLeaf: "   Visiting a power-generating facility",
      translation: { contentId: "part1.communications.peof.simulation-brief-assignment", text: "発電施設を訪れること" },
    },
    {
      canonicalCommand: "WAIT",
      canonicalLeaf: "   Reading a newspaper",
      translation: { contentId: "part1.communications.peof.simulation-brief-assignment", text: "新聞を読むこと" },
    },
    {
      canonicalCommand: "WAIT",
      canonicalLeaf: "   Riding some form of public transportation",
      translation: { contentId: "part1.communications.peof.simulation-brief-assignment", text: "何らかの公共交通機関に乗ること" },
    },
    {
      canonicalCommand: "WAIT",
      canonicalLeaf: "   Attending a court in session",
      translation: { contentId: "part1.communications.peof.simulation-brief-assignment", text: "開廷中の裁判を傍聴すること" },
    },
    {
      canonicalCommand: "WAIT",
      canonicalLeaf: "   Talking to a church official",
      translation: { contentId: "part1.communications.peof.simulation-brief-assignment", text: "教会関係者と話すこと" },
    },
    {
      canonicalCommand: "WAIT",
      canonicalLeaf: "   Going to a movie",
      translation: { contentId: "part1.communications.peof.simulation-brief-assignment", text: "映画を見に行くこと" },
    },
    {
      canonicalCommand: "WAIT",
      canonicalLeaf: "   Visiting your own home or living quarters",
      translation: { contentId: "part1.communications.peof.simulation-brief-assignment", text: "自分の家、または居住区を訪れること" },
    },
    {
      canonicalCommand: "ENTER SIMULATION MODE",
      canonicalLeaf: "Simulation Mode is a Class One Security mode. For access, enter the Security Code corresponding to:",
      translation: { contentId: "part1.simulation.security-prompt", text: "シミュレーション・モードはクラス1セキュリティ・モードです。アクセスするには、次に対応するセキュリティ・コードを入力してください：" },
    },
    {
      canonicalLeaf: "This simulation is based 10 years hence.",
      translation: { contentId: "part1.simulation.ten-years-hence", text: "このシミュレーションの時代設定は、10年後です。" },
    },
    {
      canonicalLeaf: "Kennedy Park",
      translation: { contentId: "part1.simulation.kennedy-park.title", text: "ケネディ公園", kind: "title" },
    },
    {
      canonicalLeaf: "This is a small, downtown park with gates leading northeast, southeast, and southwest. There is a sprawling, free-form waterpool surrounding a statue of John F. Kennedy in the center of the park.",
      translation: { contentId: "part1.simulation.kennedy-park.description", text: "ここは市街地にある小さな公園で、北東、南東、南西へ通じる門がある。公園の中央では、ジョン・F・ケネディ像を取り囲むように、自由な形の大きな水盤が広がっている。" },
    },
    {
      canonicalCommand: "SW",
      canonicalLeaf: "Elm & Park",
      translation: { contentId: "part1.simulation.elm-park.title", text: "エルム通りとパーク通り", kind: "title" },
    },
    {
      canonicalCommand: "SW",
      canonicalLeaf: "This is the intersection of the north-south Park Street and the east-west Elm Street. A park entrance is on the northeast corner, and large, old-fashioned edifices occupy the other three corners of the intersection. The sidewalks and street are crowded with people.",
      translation: { contentId: "part1.simulation.elm-park.description", text: "ここは南北に走るパーク通りと東西に走るエルム通りの交差点だ。北東の角には公園の入口があり、残る三つの角には古風な大建築が建っている。歩道も車道も人で混み合っている。" },
    },
    {
      canonicalCommand: "SE",
      canonicalLeaf: "Elm & Park",
      translation: { contentId: "part1.simulation.elm-park.title", text: "エルム通りとパーク通り", kind: "title" },
    },
    ...(["NW", "LOOK"] as const).flatMap((canonicalCommand) => [
      {
        canonicalCommand,
        canonicalLeaf: "Courthouse",
        translation: { contentId: "part1.simulation.courthouse.title" as const, text: "裁判所", kind: "title" as const },
      },
      {
        canonicalCommand,
        canonicalLeaf: "The courthouse is of the same vintage as the other governmental buildings in the area, dating from around 1990 or so. An exit leads southeast.",
        translation: { contentId: "part1.simulation.courthouse.description" as const, text: "この裁判所は周辺のほかの官庁舎と同じ年代の建物で、1990年頃に建てられたものだ。出口は南東へ通じている。" },
      },
      {
        canonicalCommand,
        canonicalLeaf: "The court is in session. A woman is being tried for petty theft.",
        translation: { contentId: "part1.simulation.courthouse.session" as const, text: "法廷は開廷中だ。女性が軽窃盗の罪で裁判にかけられている。" },
      },
    ]),
    ...([
      ["NE", "Main & Kennedy", "メイン通りとケネディ通り"],
      ["N", "Centre & Kennedy", "センター通りとケネディ通り"],
      ["NE", "Bodanski Square", "ボダンスキー広場"],
      ["SW", "Centre & Kennedy", "センター通りとケネディ通り"],
      ["S", "Main & Kennedy", "メイン通りとケネディ通り"],
    ] as const).map(([canonicalCommand, canonicalLeaf, text]) => ({
      canonicalCommand,
      canonicalLeaf,
      translation: { contentId: "part1.simulation.newspaper.route" as const, text, kind: "title" as const },
    })),
    ...([
      ["This is the heart of the downtown area, flanked by classical glass-and-steel skyscrapers. The skybus terminal is on the northwest corner. To the southwest is an entrance to Kennedy Park.", "ここはダウンタウンの中心部で、クラシカルなガラスと鋼鉄の超高層ビルが両側にそびえている。北西の角にはスカイバス・ターミナルがある。南西にはケネディ公園の入口がある。"],
      ["The skyscraper on the northeast corner is one of Rockvil's most famous landmarks, the InfoTech Building. This 130-story office tower is the tallest building in the city and the sixth tallest in the world.", "北東の角にある超高層ビルは、ロックヴィルで最も有名なランドマークの一つ、インフォテック・ビルだ。この130階建てのオフィスタワーは市内で最も高く、世界でも6番目の高さを誇る。"],
      ["The high-rise building on the southeast corner is the Silicorp Building, a tall office tower. From this intersection, Main Street runs east and west, and Kennedy Street can take you north or south.", "南東の角にある高層建築は、背の高いオフィスタワー、シリコープ・ビルだ。この交差点から、メイン通りは東西へ、ケネディ通りは南北へ延びている。"],
      ["At this intersection, Centre Street cuts across Kennedy Street from northeast to southwest. A tall hotel has entrances to the east and southeast. The austere facade of Huang Hall rises to the west. Kennedy Street continues north and south.", "この交差点では、センター通りが北東から南西へケネディ通りを横切っている。東と南東には高層ホテルの入口がある。西にはホアン・ホールの質素な正面がそびえている。ケネディ通りは南北へ続いている。"],
      ["This is a large plaza formed by the intersection of Bodanski Boulevard from the east, Centre Street from the southwest, and River Street from the north and south. There is a car lot on the western side of the square. On the northeastern corner is a restaurant, and the old train station can be entered to the southeast. A covered stairway leads down to the Tubes.", "ここは、東から延びるボダンスキー大通り、南西から延びるセンター通り、そして南北に走るリバー通りが交わってできた大きな広場だ。広場の西側には駐車場がある。北東の角にはレストランがあり、南東からは古い鉄道駅に入れる。屋根付きの階段が地下交通網チューブへ通じている。"],
      ["There is a newspaper dispenser chained to a lamp post on the corner.", "角の街灯には新聞販売機が鎖でつながれている。"],
    ] as const).map(([canonicalLeaf, text]) => ({
      canonicalCommand: canonicalLeaf.startsWith("At this intersection") ? "N" : "NE",
      canonicalLeaf,
      translation: { contentId: "part1.simulation.newspaper.route" as const, text },
    })),
    {
      canonicalCommand: "W",
      canonicalLeaf: "Elm & University",
      translation: { contentId: "part1.simulation.restaurant.route", text: localizeSimulationPlace("ja", "Elm & University"), kind: "title" },
    },
    {
      canonicalCommand: "WEST",
      canonicalLeaf: "Elm & University",
      translation: { contentId: "part1.simulation.restaurant.route", text: localizeSimulationPlace("ja", "Elm & University"), kind: "title" },
    },
    {
      canonicalCommand: "E",
      canonicalLeaf: "Elm & University",
      translation: { contentId: "part1.simulation.restaurant.route", text: localizeSimulationPlace("ja", "Elm & University"), kind: "title" },
    },
    {
      canonicalCommand: "EAST",
      canonicalLeaf: "Elm & University",
      translation: { contentId: "part1.simulation.restaurant.route", text: localizeSimulationPlace("ja", "Elm & University"), kind: "title" },
    },
    {
      canonicalCommand: "W",
      canonicalLeaf: "University Avenue forks off to the northwest, meandering into the campus which spans the north side of Elm Street here. A tall apartment complex is on the south side of the street. The top of some steps indicate an entrance to the Tubes.",
      translation: { contentId: "part1.simulation.restaurant.route", text: "ユニバーシティ大通りが北西へ枝分かれし、このあたりではエルム通りの北側に広がるキャンパスの中へ、曲がりくねって延びている。通りの南側には高層の集合住宅がある。階段の上端が、地下交通網チューブへの入口の目印になっている。" },
    },
    {
      canonicalCommand: "WEST",
      canonicalLeaf: "University Avenue forks off to the northwest, meandering into the campus which spans the north side of Elm Street here. A tall apartment complex is on the south side of the street. The top of some steps indicate an entrance to the Tubes.",
      translation: { contentId: "part1.simulation.restaurant.route", text: "ユニバーシティ大通りが北西へ枝分かれし、このあたりではエルム通りの北側に広がるキャンパスの中へ、曲がりくねって延びている。通りの南側には高層の集合住宅がある。階段の上端が、地下交通網チューブへの入口の目印になっている。" },
    },
    {
      canonicalCommand: "W",
      canonicalLeaf: "Elm Underpass",
      translation: { contentId: "part1.simulation.restaurant.route", text: localizeSimulationPlace("ja", "Elm Underpass"), kind: "title" },
    },
    {
      canonicalCommand: "WEST",
      canonicalLeaf: "Elm Underpass",
      translation: { contentId: "part1.simulation.restaurant.route", text: localizeSimulationPlace("ja", "Elm Underpass"), kind: "title" },
    },
    {
      canonicalCommand: "N",
      canonicalLeaf: "Elm Underpass",
      translation: { contentId: "part1.simulation.restaurant.route", text: localizeSimulationPlace("ja", "Elm Underpass"), kind: "title" },
    },
    {
      canonicalCommand: "NORTH",
      canonicalLeaf: "Elm Underpass",
      translation: { contentId: "part1.simulation.restaurant.route", text: localizeSimulationPlace("ja", "Elm Underpass"), kind: "title" },
    },
    {
      canonicalCommand: "W",
      canonicalLeaf: "Elm Street passes under an elevated roadway, a relic of the last century's interstate highway system. A Chinese restaurant fills the space under the highway to the south, and a bar is nestled under the roadway north of here. Elm leads eastward, to downtown, and westward toward the suburbs.",
      translation: { contentId: "part1.simulation.restaurant.route", text: "エルム通りは、前世紀の州間高速道路網の名残である高架道路の下をくぐっている。南側の高速道路の下の空間を中華料理店が占め、ここから北の高架下にはバーがこぢんまりと収まっている。エルム通りは東へ行くとダウンタウンへ、西へ行くと郊外へ続いている。" },
    },
    {
      canonicalCommand: "WEST",
      canonicalLeaf: "Elm Street passes under an elevated roadway, a relic of the last century's interstate highway system. A Chinese restaurant fills the space under the highway to the south, and a bar is nestled under the roadway north of here. Elm leads eastward, to downtown, and westward toward the suburbs.",
      translation: { contentId: "part1.simulation.restaurant.route", text: "エルム通りは、前世紀の州間高速道路網の名残である高架道路の下をくぐっている。南側の高速道路の下の空間を中華料理店が占め、ここから北の高架下にはバーがこぢんまりと収まっている。エルム通りは東へ行くとダウンタウンへ、西へ行くと郊外へ続いている。" },
    },
    {
      canonicalCommand: "S",
      canonicalLeaf: "Roy's Pagoda",
      translation: { contentId: "part1.simulation.restaurant.route", text: localizeSimulationPlace("ja", "Roy's Pagoda"), kind: "title" },
    },
    {
      canonicalCommand: "SOUTH",
      canonicalLeaf: "Roy's Pagoda",
      translation: { contentId: "part1.simulation.restaurant.route", text: localizeSimulationPlace("ja", "Roy's Pagoda"), kind: "title" },
    },
    {
      canonicalCommand: "S",
      canonicalLeaf: "This is a small Chinese restaurant, crowded with students. There is an exit to the north.",
      translation: { contentId: "part1.simulation.restaurant.route", text: "ここは学生で混み合う小さな中華料理店だ。北に出口がある。" },
    },
    {
      canonicalCommand: "SOUTH",
      canonicalLeaf: "This is a small Chinese restaurant, crowded with students. There is an exit to the north.",
      translation: { contentId: "part1.simulation.restaurant.route", text: "ここは学生で混み合う小さな中華料理店だ。北に出口がある。" },
    },
    {
      canonicalCommand: "BUY MEAL",
      canonicalLeaf: "You order a bowl of Hot and Sour soup and some assorted appetizers. The food arrives promptly, steaming hot, delicately spiced, delicious. Afterward, your check arrives with a typical fortune cookie and a plate of lychee nuts. The fortune reads: \"Prosperity does not equal happiness.\" You pay with your credit card. After a moment, the waiter returns your card, informing you that your account has been debited for $30 and that your new balance is $569.",
      translation: { contentId: "part1.simulation.restaurant.meal", text: "酸辣湯を一杯と、前菜を何品か注文する。料理はすぐに運ばれてくる。湯気が立つほど熱く、香辛料が繊細に利いていて、おいしい。食後には勘定書きが、よくあるフォーチュンクッキーと、ライチの実をのせた皿とともに届く。おみくじには「繁栄は幸福と同じではない。」とある。クレジットカードで支払う。少しして、ウェイターがカードを返し、口座から$30が引き落とされ、新しい残高は$569になったと告げる。" },
    },
    { canonicalCommand: "E", canonicalLeaf: "Elm & Park", translation: { contentId: "part1.simulation.restaurant.route", text: localizeSimulationPlace("ja", "Elm & Park"), kind: "title" } },
    { canonicalCommand: "EAST", canonicalLeaf: "Elm & Park", translation: { contentId: "part1.simulation.restaurant.route", text: localizeSimulationPlace("ja", "Elm & Park"), kind: "title" } },
    // G2 exact City Hall leaves; host history scopes these to initial 2041.
    { canonicalCommand: "W", canonicalLeaf: "Rockvil Centre", translation: { contentId: "part1.simulation.city-hall.plaza-heading", text: "ロックヴィル中央広場", kind: "title" } },
    { canonicalCommand: "WEST", canonicalLeaf: "Rockvil Centre", translation: { contentId: "part1.simulation.city-hall.plaza-heading", text: "ロックヴィル中央広場", kind: "title" } },
    { canonicalCommand: "E", canonicalLeaf: "Rockvil Centre", translation: { contentId: "part1.simulation.city-hall.plaza-heading", text: "ロックヴィル中央広場", kind: "title" } },
    { canonicalCommand: "EAST", canonicalLeaf: "Rockvil Centre", translation: { contentId: "part1.simulation.city-hall.plaza-heading", text: "ロックヴィル中央広場", kind: "title" } },
    { canonicalCommand: "W", canonicalLeaf: "The name of this plaza tells it all. The well-maintained portico of City Hall stretches along the west side of the plaza, and Dunbar's lies on the southeast corner. Park Street leads north and south. Main Street and Centre Street both begin here, leading eastward and northeastward, respectively. The street is bustling with lunchtime crowds.", translation: { contentId: "part1.simulation.city-hall.plaza", text: "この広場は、その名のとおり街の中心だ。市役所の手入れが行き届いた柱廊が広場の西側に延び、南東の角にはダンバーズがある。パーク通りは北と南へ延びている。メイン通りとセンター通りはいずれもここを起点とし、それぞれ東と北東へ延びている。通りは昼食時の人々でにぎわっている。" } },
    { canonicalCommand: "WEST", canonicalLeaf: "The name of this plaza tells it all. The well-maintained portico of City Hall stretches along the west side of the plaza, and Dunbar's lies on the southeast corner. Park Street leads north and south. Main Street and Centre Street both begin here, leading eastward and northeastward, respectively. The street is bustling with lunchtime crowds.", translation: { contentId: "part1.simulation.city-hall.plaza", text: "この広場は、その名のとおり街の中心だ。市役所の手入れが行き届いた柱廊が広場の西側に延び、南東の角にはダンバーズがある。パーク通りは北と南へ延びている。メイン通りとセンター通りはいずれもここを起点とし、それぞれ東と北東へ延びている。通りは昼食時の人々でにぎわっている。" } },
    { canonicalCommand: "W", canonicalLeaf: "City Hall", translation: { contentId: "part1.simulation.city-hall.heading", text: "市役所", kind: "title" } },
    { canonicalCommand: "WEST", canonicalLeaf: "City Hall", translation: { contentId: "part1.simulation.city-hall.heading", text: "市役所", kind: "title" } },
    { canonicalCommand: "LOOK", canonicalLeaf: "City Hall", translation: { contentId: "part1.simulation.city-hall.heading", text: "市役所", kind: "title" } },
    { canonicalCommand: "W", canonicalLeaf: "The city's seat of government is an old concrete-slab building dating back to the late twentieth century. The only exit is east.", translation: { contentId: "part1.simulation.city-hall.building", text: "市政の拠点となっているのは、20世紀末に建てられた古いコンクリート板造りの建物だ。出口は東に一つだけある。" } },
    { canonicalCommand: "WEST", canonicalLeaf: "The city's seat of government is an old concrete-slab building dating back to the late twentieth century. The only exit is east.", translation: { contentId: "part1.simulation.city-hall.building", text: "市政の拠点となっているのは、20世紀末に建てられた古いコンクリート板造りの建物だ。出口は東に一つだけある。" } },
    { canonicalCommand: "LOOK", canonicalLeaf: "The city's seat of government is an old concrete-slab building dating back to the late twentieth century. The only exit is east.", translation: { contentId: "part1.simulation.city-hall.building", text: "市政の拠点となっているのは、20世紀末に建てられた古いコンクリート板造りの建物だ。出口は東に一つだけある。" } },
    { canonicalCommand: "W", canonicalLeaf: "A government official is sitting on a bench in the center of the lobby, eating a snack.", translation: { contentId: "part1.simulation.city-hall.presence", text: "政府職員が一人、ロビー中央のベンチに腰掛け、軽食を食べている。" } },
    { canonicalCommand: "WEST", canonicalLeaf: "A government official is sitting on a bench in the center of the lobby, eating a snack.", translation: { contentId: "part1.simulation.city-hall.presence", text: "政府職員が一人、ロビー中央のベンチに腰掛け、軽食を食べている。" } },
    { canonicalCommand: "GOVERNMENT OFFICIAL, HELLO", canonicalLeaf: "You have a brief chat with the government official, who cheerily comments on how well things in the city are running, and how rewarding his job has been lately. Suddenly he glances at his watch, mumbles a polite parting message, and hurries away.", translation: { contentId: "part1.simulation.city-hall.conversation", text: "政府職員と短い会話を交わす。職員は、市の物事が順調に進んでいることや、最近は自分の仕事に大いにやりがいを感じていることを、上機嫌で話す。突然、時計にちらりと目をやり、丁寧な別れの言葉をぼそぼそと口にすると、足早に去っていく。" } },
    { canonicalCommand: "E", canonicalLeaf: "Main & Kennedy", translation: { contentId: "part1.simulation.city-hall.return", text: localizeSimulationPlace("ja", "Main & Kennedy"), kind: "title" } },
    { canonicalCommand: "EAST", canonicalLeaf: "Main & Kennedy", translation: { contentId: "part1.simulation.city-hall.return", text: localizeSimulationPlace("ja", "Main & Kennedy"), kind: "title" } },
    // P2 #95 exact observed leaves; history supplies the matching initial-2041 room scope.
    ...["SE", "W", "WEST"].map((canonicalCommand) => ({ canonicalCommand, canonicalLeaf: "Elm & Kennedy", translation: { contentId: "part1.simulation.power-station.elm-kennedy.heading" as const, text: "エルム通りとケネディ通り", kind: "title" as const } })),
    ...["SE"].map((canonicalCommand) => ({ canonicalCommand, canonicalLeaf: "This is an intersection with streets heading in the four cardinal directions. There is a park entrance on the northwest corner and a hospital on the southwest corner. To the southeast lies a shopping mall, and a large, old building with an impressive facade can be entered to the northeast.", translation: { contentId: "part1.simulation.power-station.elm-kennedy.description" as const, text: "ここは、東西南北の四方向に通りが延びる交差点だ。北西の角には公園の入口、南西の角には病院がある。南東にはショッピングモールがあり、北東には見事な正面構えの大きな古い建物があって、中へ入れる。" } })),
    ...["E", "EAST", "N", "NORTH"].map((canonicalCommand) => ({ canonicalCommand, canonicalLeaf: "Elm & River", translation: { contentId: "part1.simulation.power-station.elm-river.heading" as const, text: "エルム通りとリバー通り", kind: "title" as const } })),
    ...["E", "EAST"].map((canonicalCommand) => ({ canonicalCommand, canonicalLeaf: "Elm Street begins here and crosses the downtown area to the west. Along the eastern side of River Street stands the vast Heiman Village building. You can enter Rockvil Mall to the southwest, or the old Stock Exchange building to the northwest. An entrance to a Tube station graces one corner of the intersection.", translation: { contentId: "part1.simulation.power-station.elm-river.description" as const, text: "エルム通りはここを起点に、西へ延びて中心街を横切っている。リバー通りの東側には、巨大なハイマン・ヴィレッジの建物が建っている。南西にはロックヴィルモール、北西には古い証券取引所の建物があり、どちらにも入れる。交差点の一角には、地下交通網チューブの駅への入口がある。" } })),
    ...["S", "SOUTH", "N", "NORTH"].map((canonicalCommand) => ({ canonicalCommand, canonicalLeaf: "Southway & River", translation: { contentId: "part1.simulation.power-station.southway-river.heading" as const, text: "サウスウェイ通りとリバー通り", kind: "title" as const } })),
    ...["S", "SOUTH"].map((canonicalCommand) => ({ canonicalCommand, canonicalLeaf: "Here at River Street, Southway ends its long trip from the western suburbs. South of here, the street bends toward the river. To the southwest are some brick houses, and a car lot occupies the northwest corner. All along the east side of the street is a huge construction site.", translation: { contentId: "part1.simulation.power-station.southway-river.description" as const, text: "西の郊外から長く延びてきたサウスウェイ通りは、ここリバー通りで終わっている。ここから南では、リバー通りが川のほうへ曲がっている。南西にはれんが造りの住宅が何軒かあり、北西の角には駐車場がある。通りの東側一帯は、広大な建設現場になっている。" } })),
    ...["S", "SOUTH", "NW"].map((canonicalCommand) => ({ canonicalCommand, canonicalLeaf: "Bend", translation: { contentId: "part1.simulation.power-station.bend.heading" as const, text: "曲がり角", kind: "title" as const } })),
    ...["S", "SOUTH"].map((canonicalCommand) => ({ canonicalCommand, canonicalLeaf: "River Street curves here, heading downtown to the north and under an old railroad bridge to the southeast. To the northeast is an opening in a tall fence. A row of stores round the curve on the other side of the street: a laundromat to the west, a pharmacy to the southwest, and a hardware store to the south.", translation: { contentId: "part1.simulation.power-station.bend.description" as const, text: "ここでリバー通りは曲がり、北へ行けば中心街へ、南東へ行けば古い鉄道橋の下へ通じている。北東には、高いフェンスの切れ目がある。通りの反対側では、曲がり角に沿って店が並んでいる。西にはコインランドリー、南西には薬局、南には金物店がある。" } })),
    ...["SE", "NW"].map((canonicalCommand) => ({ canonicalCommand, canonicalLeaf: "Wicker & River", translation: { contentId: "part1.simulation.power-station.wicker-river.heading" as const, text: "ウィッカー通りとリバー通り", kind: "title" as const } })),
    ...["SE"].map((canonicalCommand) => ({ canonicalCommand, canonicalLeaf: "You have crossed the proverbial railroad tracks. The optimism and economic recovery don't seem to have spilled over into this run-down section of Rockvil, near the river. Wicker Drive, which runs northeast to southwest, cuts perpendicularly across River Street here. To the northwest, River dips under an unused rail bridge. There are factories on the northern and eastern corners. To the west is a dingy warehouse, and south of here are some dilapidated apartments. The smell of stale urine wafts from a stairway leading down to a gloomy Tube station.", translation: { contentId: "part1.simulation.power-station.wicker-river.description" as const, text: "いわゆる「線路の向こう側」にやって来た。楽観的な空気や景気回復の恩恵は、川に近いロックヴィルのこの荒れた一角までは及んでいないようだ。北東から南西へ延びるウィッカー通りが、ここでリバー通りと直角に交わっている。北西では、リバー通りが使われていない鉄道橋の下へ潜っている。北と東の角には工場がある。西には薄汚れた倉庫があり、南には老朽化したアパートがある。薄暗い地下交通網チューブの駅へ下る階段から、すえた尿の臭いが漂ってくる。" } })),
    ...["SE", "N", "NORTH"].map((canonicalCommand) => ({ canonicalCommand, canonicalLeaf: "Power Station Entrance", translation: { contentId: "part1.simulation.power-station.entrance.heading" as const, text: "発電所入口", kind: "title" as const } })),
    ...["SE"].map((canonicalCommand) => ({ canonicalCommand, canonicalLeaf: "You are on River Street at the entrance of a utility station which lies to the south. The street continues southeast towards the River Street Bridge. Northeast of here is the entrance to a huge factory complex, and tenements line the street to the west and southwest.", translation: { contentId: "part1.simulation.power-station.entrance.description" as const, text: "ここはリバー通りにある発電所の入口で、施設は南にある。通りは南東のリバー通り橋へ向かって延びている。北東には巨大な工場群への入口があり、通りの西と南西には集合住宅が並んでいる。" } })),
    ...["S", "SOUTH", "LOOK"].map((canonicalCommand) => ({ canonicalCommand, canonicalLeaf: "Power Station", translation: { contentId: "part1.simulation.power-station.station.heading" as const, text: "発電所", kind: "title" as const } })),
    ...["S", "SOUTH", "LOOK"].map((canonicalCommand) => ({ canonicalCommand, canonicalLeaf: "This is the central power station for all of Rockvil. Power is generated here by fusion reactors, and is received here from distant generators via a huge array of microwave receivers. The main entrance is on the north side of the plant.", translation: { contentId: "part1.simulation.power-station.station.description" as const, text: "ここはロックヴィル全域に電力を供給する中央発電所だ。ここでは核融合炉で発電し、遠方の発電機からも、巨大なマイクロ波受信装置群を通じて電力を受けている。施設の正面入口は北側にある。" } })),
    {
      canonicalCommand: "BUY NEWSPAPER",
      canonicalLeaf: "You insert your card into the newspaper dispenser. A readout flashes \"NEW BALANCE: $599\" and a newspaper pops out into your hands.",
      translation: { contentId: "part1.simulation.newspaper.purchase", text: "新聞販売機にカードを差し込む。表示に「NEW BALANCE: $599」と点滅し、新聞が一部、手元へ飛び出してくる。" },
    },
    ...([
      ["The headline story in the news section is about the Index of Leading Economic Indicators, which are up a stunning 9.7% over last month, yet another indication of the economy's robust performance. Related stories discuss the unemployment rate, which is at the lowest level in almost thirty years, and commercial and housing construction, which are at an all-time high.", "ニュース欄のトップ記事は景気先行指数を取り上げている。前月比で驚異の9.7%上昇し、経済の力強い成長をまたしても裏づけたという。関連記事では、失業率が約30年ぶりの低水準にあることや、商業施設と住宅の建設が史上最高水準に達していることが報じられている。"],
      ["Another major story covers President Ryder's speech for the Distinguished Lecturer Series of the Border Security Force Academy. In his address, the President called the '40s a \"decade of new hope,\" and attributed much of that new hope to the work of the BSF, sending a signal to the entire world that the USNA \"won't be pushed around by the biggest dictatorship or the smallest band of terrorist murderers.\"", "別の主要記事は、国境警備隊アカデミーの著名講師シリーズで行われたライダー大統領の講演を伝えている。演説で大統領は40年代を「新たな希望の10年」と呼び、その希望の多くはBSFの働きによるものだと述べた。さらに大統領は、USNAが「最大の独裁国家にも、テロリストの殺人集団の最小の一派にも、言いなりにはならない」という姿勢を全世界に示した。"],
      ["On one of the inside pages, an in-depth report on crime reveals that, although the overall crime rate has dropped only 4% over the last decade, public perception is that crime has fallen much further. The report attributes this perception to three points: Violent crime has decreased much faster than other types of crime, and is down by 15% from ten years ago. Crime in the schools, which has always gotten the most publicity, has dropped by 40%. Most importantly, offenders are getting harsher sentences, as opposed to the old days of getting off on technicalities, low bail, and easy parole.", "中面の一つには犯罪に関する詳細な報告があり、過去10年間で犯罪率全体はわずか4%しか低下していないにもかかわらず、世間では犯罪がそれ以上に大幅に減ったと受け止められていることを明らかにしている。報告は、この認識を三つの点に帰している。暴力犯罪はほかの種類の犯罪よりはるかに速く減少し、10年前より15%低下した。常に最も大きく報道されてきた学校内犯罪は40%減少した。そして何より、かつてのように法手続き上の不備や低額の保釈金、容易な仮釈放によって放免されるのとは対照的に、犯罪者にはより厳しい刑が科されている。"],
      ["Other stories in the news section deal with the construction of a new InfoTech orbiting factory, deregulation of the medicinal drug industry, the war in Turkey, and plans for a lunar mining operation. An editorial calls for lowering draft board requirements in order to ease prison overcrowding.", "ニュース欄のほかの記事では、インフォテックの新たな軌道工場の建設、医薬品産業の規制緩和、トルコでの戦争、月面採掘事業の計画が取り上げられている。社説は、刑務所の過密を緩和するため、徴兵委員会の要件を緩和するよう求めている。"],
    ] as const).map(([canonicalLeaf, text]) => ({
      canonicalCommand: "READ NEWSPAPER",
      canonicalLeaf,
      translation: { contentId: "part1.simulation.newspaper.article" as const, text },
    })),
    {
      canonicalCommand: "RECORD",
      canonicalLeaf: "Record feature activated.",
      translation: { contentId: "part1.simulation.record-activated", text: "記録機能を起動しました。" },
    },
    {
      canonicalCommand: "RECORD OFF",
      canonicalLeaf: "Record feature deactivated.",
      translation: { contentId: "part1.simulation.record-deactivated", text: "記録機能を停止しました。" },
    },
    // C2-approved church copy: exact observed leaves and finite actual aliases.
    {"canonicalCommand": "E", "canonicalLeaf": "Main & River", "translation": {"contentId": "part1.simulation.church.main-river.heading", "text": "メイン通りとリバー通り", "kind": "title"}},
    {"canonicalCommand": "W", "canonicalLeaf": "Main & River", "translation": {"contentId": "part1.simulation.church.main-river.heading", "text": "メイン通りとリバー通り", "kind": "title"}},
    {"canonicalCommand": "EAST", "canonicalLeaf": "Main & River", "translation": {"contentId": "part1.simulation.church.main-river.heading", "text": "メイン通りとリバー通り", "kind": "title"}},
    {"canonicalCommand": "WEST", "canonicalLeaf": "Main & River", "translation": {"contentId": "part1.simulation.church.main-river.heading", "text": "メイン通りとリバー通り", "kind": "title"}},
    {"canonicalCommand": "E", "canonicalLeaf": "Main & Church", "translation": {"contentId": "part1.simulation.church.main-church.heading", "text": "メイン通りとチャーチ通り", "kind": "title"}},
    {"canonicalCommand": "S", "canonicalLeaf": "Main & Church", "translation": {"contentId": "part1.simulation.church.main-church.heading", "text": "メイン通りとチャーチ通り", "kind": "title"}},
    {"canonicalCommand": "EAST", "canonicalLeaf": "Main & Church", "translation": {"contentId": "part1.simulation.church.main-church.heading", "text": "メイン通りとチャーチ通り", "kind": "title"}},
    {"canonicalCommand": "SOUTH", "canonicalLeaf": "Main & Church", "translation": {"contentId": "part1.simulation.church.main-church.heading", "text": "メイン通りとチャーチ通り", "kind": "title"}},
    {"canonicalCommand": "N", "canonicalLeaf": "Church Entrance", "translation": {"contentId": "part1.simulation.church.entrance.heading", "text": "教会入口", "kind": "title"}},
    {"canonicalCommand": "E", "canonicalLeaf": "Church Entrance", "translation": {"contentId": "part1.simulation.church.entrance.heading", "text": "教会入口", "kind": "title"}},
    {"canonicalCommand": "NORTH", "canonicalLeaf": "Church Entrance", "translation": {"contentId": "part1.simulation.church.entrance.heading", "text": "教会入口", "kind": "title"}},
    {"canonicalCommand": "EAST", "canonicalLeaf": "Church Entrance", "translation": {"contentId": "part1.simulation.church.entrance.heading", "text": "教会入口", "kind": "title"}},
    {"canonicalCommand": "W", "canonicalLeaf": "St. Michael's", "translation": {"contentId": "part1.simulation.church.church.heading", "text": "聖ミカエル教会", "kind": "title"}},
    {"canonicalCommand": "LOOK", "canonicalLeaf": "St. Michael's", "translation": {"contentId": "part1.simulation.church.church.heading", "text": "聖ミカエル教会", "kind": "title"}},
    {"canonicalCommand": "WEST", "canonicalLeaf": "St. Michael's", "translation": {"contentId": "part1.simulation.church.church.heading", "text": "聖ミカエル教会", "kind": "title"}},
    {"canonicalCommand": "E", "canonicalLeaf": "This is a typical four-way intersection between Main and River Streets. An entranceway through the massive walls of Heiman Village fills the southeast corner of the street, and a health care facility occupies the northeast corner.", "translation": {"contentId": "part1.simulation.church.main-river.description-1", "text": "ここは、メイン通りとリバー通りが交差する、よくある四つ角だ。南東の角にはハイマン・ヴィレッジの巨大な壁を通り抜ける入口があり、北東の角には医療施設がある。"}},
    {"canonicalCommand": "EAST", "canonicalLeaf": "This is a typical four-way intersection between Main and River Streets. An entranceway through the massive walls of Heiman Village fills the southeast corner of the street, and a health care facility occupies the northeast corner.", "translation": {"contentId": "part1.simulation.church.main-river.description-1", "text": "ここは、メイン通りとリバー通りが交差する、よくある四つ角だ。南東の角にはハイマン・ヴィレッジの巨大な壁を通り抜ける入口があり、北東の角には医療施設がある。"}},
    {"canonicalCommand": "E", "canonicalLeaf": "To the southwest is 80 River Street, a brand new plastalloy and glass office building, with many floors still unoccupied according to the billboard over the entrance. The fourth corner, the northwest, is the site of Perez Towers, a luxury apartment building. The sidewalks and street are crowded with people.", "translation": {"contentId": "part1.simulation.church.main-river.description-2", "text": "南西にはリバー通り80番地の、プラスタロイとガラスで造られた真新しいオフィスビルがある。入口の上に掲げられた看板によると、まだ多くの階が空いている。残る北西の角には、高級アパートのペレス・タワーズが建っている。通りと歩道は人で混み合っている。"}},
    {"canonicalCommand": "EAST", "canonicalLeaf": "To the southwest is 80 River Street, a brand new plastalloy and glass office building, with many floors still unoccupied according to the billboard over the entrance. The fourth corner, the northwest, is the site of Perez Towers, a luxury apartment building. The sidewalks and street are crowded with people.", "translation": {"contentId": "part1.simulation.church.main-river.description-2", "text": "南西にはリバー通り80番地の、プラスタロイとガラスで造られた真新しいオフィスビルがある。入口の上に掲げられた看板によると、まだ多くの階が空いている。残る北西の角には、高級アパートのペレス・タワーズが建っている。通りと歩道は人で混み合っている。"}},
    {"canonicalCommand": "E", "canonicalLeaf": "You are at the corner of bustling Main Street and quiet Church Street. There is construction in progress on the northwestern and southwestern corners. A conventional apartment building occupies the southeast corner, and an entrance to Midland Cemetery forms the fourth corner. Some greenery is visible down Church Street to the south.", "translation": {"contentId": "part1.simulation.church.main-church.description", "text": "にぎやかなメイン通りと静かなチャーチ通りの角にいる。北西と南西の角では建設工事が進んでいる。南東の角には普通のアパートがあり、残る角にはミッドランド墓地への入口がある。チャーチ通りの南のほうには、緑が見える。"}},
    {"canonicalCommand": "EAST", "canonicalLeaf": "You are at the corner of bustling Main Street and quiet Church Street. There is construction in progress on the northwestern and southwestern corners. A conventional apartment building occupies the southeast corner, and an entrance to Midland Cemetery forms the fourth corner. Some greenery is visible down Church Street to the south.", "translation": {"contentId": "part1.simulation.church.main-church.description", "text": "にぎやかなメイン通りと静かなチャーチ通りの角にいる。北西と南西の角では建設工事が進んでいる。南東の角には普通のアパートがあり、残る角にはミッドランド墓地への入口がある。チャーチ通りの南のほうには、緑が見える。"}},
    {"canonicalCommand": "N", "canonicalLeaf": "You are on Church Street, just east of a large, opulent church displaying the architecture of the twentieth century. The street continues north and south, and construction sites lie to the northwest and southwest. The main entrance to Midland Cemetery is east of here.", "translation": {"contentId": "part1.simulation.church.entrance.description", "text": "ここはチャーチ通りで、20世紀様式の大きく豪華な教会のすぐ東にあたる。通りは北と南へ続き、北西と南西には建設現場がある。ミッドランド墓地の正門はここから東にある。"}},
    {"canonicalCommand": "NORTH", "canonicalLeaf": "You are on Church Street, just east of a large, opulent church displaying the architecture of the twentieth century. The street continues north and south, and construction sites lie to the northwest and southwest. The main entrance to Midland Cemetery is east of here.", "translation": {"contentId": "part1.simulation.church.entrance.description", "text": "ここはチャーチ通りで、20世紀様式の大きく豪華な教会のすぐ東にあたる。通りは北と南へ続き、北西と南西には建設現場がある。ミッドランド墓地の正門はここから東にある。"}},
    {"canonicalCommand": "W", "canonicalLeaf": "This is a large church with an obviously wealthy congregation. Although this building is over a century old, it is not the original St. Michael's, but is built on the site of the even older original church. The way out is to the east.", "translation": {"contentId": "part1.simulation.church.church.description", "text": "ここは大きな教会で、信徒たちが裕福であることは一目でわかる。この建物も建ってから100年を超えているが、聖ミカエル教会の最初の建物ではない。さらに古い元の教会があった場所に建てられている。出口は東にある。"}},
    {"canonicalCommand": "LOOK", "canonicalLeaf": "This is a large church with an obviously wealthy congregation. Although this building is over a century old, it is not the original St. Michael's, but is built on the site of the even older original church. The way out is to the east.", "translation": {"contentId": "part1.simulation.church.church.description", "text": "ここは大きな教会で、信徒たちが裕福であることは一目でわかる。この建物も建ってから100年を超えているが、聖ミカエル教会の最初の建物ではない。さらに古い元の教会があった場所に建てられている。出口は東にある。"}},
    {"canonicalCommand": "WEST", "canonicalLeaf": "This is a large church with an obviously wealthy congregation. Although this building is over a century old, it is not the original St. Michael's, but is built on the site of the even older original church. The way out is to the east.", "translation": {"contentId": "part1.simulation.church.church.description", "text": "ここは大きな教会で、信徒たちが裕福であることは一目でわかる。この建物も建ってから100年を超えているが、聖ミカエル教会の最初の建物ではない。さらに古い元の教会があった場所に建てられている。出口は東にある。"}},
    {"canonicalCommand": "W", "canonicalLeaf": "You suddenly notice a church elder, pacing around at the other end of the building.", "translation": {"contentId": "part1.simulation.church.presence", "text": "ふと、建物の向こうの端で教会の長老が行ったり来たりしているのに気づく。"}},
    {"canonicalCommand": "WEST", "canonicalLeaf": "You suddenly notice a church elder, pacing around at the other end of the building.", "translation": {"contentId": "part1.simulation.church.presence", "text": "ふと、建物の向こうの端で教会の長老が行ったり来たりしているのに気づく。"}},
    {"canonicalCommand": "CHURCH ELDER, HELLO", "canonicalLeaf": "You have a brief chat with the church elder, who smiles and comments on how happy he is about the recent increase in church attendance, which he attributes to an improving national moral climate. Suddenly he glances at his watch, mumbles a polite parting message, and hurries away.", "translation": {"contentId": "part1.simulation.church.conversation", "text": "教会の長老と短い会話を交わす。長老は笑みを浮かべ、最近は礼拝への出席者が増えたことをとても喜んでいると話し、その増加は国全体の道徳的な風潮がよくなっているためだという。突然、時計にちらりと目をやり、丁寧な別れの言葉をぼそぼそと口にすると、足早に去っていく。"}},
    {"canonicalCommand": "W", "canonicalLeaf": "Main & Kennedy", "translation": {"contentId": "part1.simulation.church.return", "text": "メイン通りとケネディ通り", "kind": "title"}},
    {"canonicalCommand": "WEST", "canonicalLeaf": "Main & Kennedy", "translation": {"contentId": "part1.simulation.church.return", "text": "メイン通りとケネディ通り", "kind": "title"}},
    ...([["NORTH", "Centre & Kennedy", "センター通りとケネディ通り"], ["SOUTH", "Main & Kennedy", "メイン通りとケネディ通り"]] as const).map(([canonicalCommand, canonicalLeaf, text]) => ({ canonicalCommand, canonicalLeaf, translation: { contentId: (canonicalLeaf === "Main & Kennedy" ? "part1.simulation.cinema.main-kennedy.heading" as const : "part1.simulation.cinema.centre-kennedy.heading" as const), text, kind: "title" as const } })),
    // F2-approved cinema copy; exact leaves and finite canonical commands.
    {"canonicalCommand": "E", "canonicalLeaf": "Museum Entrance", "translation": {"contentId": "part1.simulation.cinema.museum.heading", "text": "博物館入口", "kind": "title"}},
    {"canonicalCommand": "EAST", "canonicalLeaf": "Museum Entrance", "translation": {"contentId": "part1.simulation.cinema.museum.heading", "text": "博物館入口", "kind": "title"}},
    {"canonicalCommand": "SE", "canonicalLeaf": "Museum Entrance", "translation": {"contentId": "part1.simulation.cinema.museum.heading", "text": "博物館入口", "kind": "title"}},
    {"canonicalCommand": "NW", "canonicalLeaf": "Cinema", "translation": {"contentId": "part1.simulation.cinema.lobby.heading", "text": "映画館", "kind": "title"}},
    {"canonicalCommand": "LOOK", "canonicalLeaf": "Cinema", "translation": {"contentId": "part1.simulation.cinema.lobby.heading", "text": "映画館", "kind": "title"}},
    {"canonicalCommand": "IN", "canonicalLeaf": "Movie Theatre", "translation": {"contentId": "part1.simulation.cinema.theatre.heading", "text": "上映室", "kind": "title"}},
    {"canonicalCommand": "E", "canonicalLeaf": "Standing on the south side of Bodanski Boulevard is the Railroad Museum. The street runs east toward the park and west toward the square. North of here is a car lot and to the northwest is a huge cinema complex.", "translation": {"contentId": "part1.simulation.cinema.museum.description", "text": "ボダンスキー大通りの南側に、鉄道博物館が建っている。通りは東へは公園のほうに、西へは広場のほうに続いている。北には駐車場があり、北西には巨大な複合映画館がある。"}},
    {"canonicalCommand": "EAST", "canonicalLeaf": "Standing on the south side of Bodanski Boulevard is the Railroad Museum. The street runs east toward the park and west toward the square. North of here is a car lot and to the northwest is a huge cinema complex.", "translation": {"contentId": "part1.simulation.cinema.museum.description", "text": "ボダンスキー大通りの南側に、鉄道博物館が建っている。通りは東へは公園のほうに、西へは広場のほうに続いている。北には駐車場があり、北西には巨大な複合映画館がある。"}},
    {"canonicalCommand": "NW", "canonicalLeaf": "The Downtown Cinema Quad is a modern, four-theatre movie complex with all the latest holographic and personalized stereo technology. A marquee above the ticket \"window\" announces the current features. A hallway leads in to the theatres, and there are exits north and east to car lots, and southeast to the street.", "translation": {"contentId": "part1.simulation.cinema.lobby.description", "text": "ダウンタウン・シネマ・クアッドは、上映室が4つある近代的な複合映画館だ。最新のホログラフィー技術と、一人ひとりに合わせたステレオ音響を備えている。券売「窓口」の上の看板には、現在の上映作品が掲げられている。廊下は奥の上映室へ続き、北と東には駐車場へ、南東には通りへ出る出口がある。"}},
    {"canonicalCommand": "LOOK", "canonicalLeaf": "The Downtown Cinema Quad is a modern, four-theatre movie complex with all the latest holographic and personalized stereo technology. A marquee above the ticket \"window\" announces the current features. A hallway leads in to the theatres, and there are exits north and east to car lots, and southeast to the street.", "translation": {"contentId": "part1.simulation.cinema.lobby.description", "text": "ダウンタウン・シネマ・クアッドは、上映室が4つある近代的な複合映画館だ。最新のホログラフィー技術と、一人ひとりに合わせたステレオ音響を備えている。券売「窓口」の上の看板には、現在の上映作品が掲げられている。廊下は奥の上映室へ続き、北と東には駐車場へ、南東には通りへ出る出口がある。"}},
    {"canonicalCommand": "BUY TICKET", "canonicalLeaf": "You insert your card into the ticket seller. A readout flashes \"NEW BALANCE: $554\" and a ticket pops out into your hands.", "translation": {"contentId": "part1.simulation.cinema.purchase", "text": "券売機にカードを差し込む。表示部に「NEW BALANCE: $554」の文字が光り、入場券が手元へ飛び出してくる。"}},
    {"canonicalCommand": "IN", "canonicalLeaf": "The usher takes your ticket and you step into the darkened theatre and find an empty seat.", "translation": {"contentId": "part1.simulation.cinema.entry", "text": "案内係が入場券を受け取る。暗い上映室に足を踏み入れ、空席を見つける。"}},
    {"canonicalCommand": "IN", "canonicalLeaf": "You begin watching \"Upbeat Patrol II,\" which is funny and fast-moving like the prequel, but seems to lack some of the originality and freshness. The soundtrack, locations, and special effects are all top notch. After about fifteen minutes, you decide you've seen enough, and head out to the lobby.", "translation": {"contentId": "part1.simulation.cinema.movie", "text": "『アップビート・パトロールII』を見始める。前作と同じく笑えてテンポもよいが、独創性や新鮮さはいくらか欠けているように思える。サウンドトラック、ロケ地、特殊効果はいずれも一流だ。15分ほど見たところで、もう十分だと思い、ロビーへ戻る。"}},
    {"canonicalCommand": "IN", "canonicalLeaf": "You don't have a ticket.", "translation": {"contentId": "part1.simulation.cinema.no-ticket", "text": "入場券を持っていない。"}},
    {"canonicalCommand": "W", "canonicalLeaf": "Bodanski Square", "translation": {"contentId": "part1.simulation.cinema.square-heading", "text": "ボダンスキー広場", "kind": "title"}},
    {"canonicalCommand": "WEST", "canonicalLeaf": "Bodanski Square", "translation": {"contentId": "part1.simulation.cinema.square-heading", "text": "ボダンスキー広場", "kind": "title"}},
    {"canonicalCommand": "W", "canonicalLeaf": "There is a newspaper dispenser chained to a lamp post on the corner.", "translation": {"contentId": "part1.simulation.cinema.square-dispenser", "text": "角の街灯には新聞販売機が鎖でつながれている。"}},
    {"canonicalCommand": "WEST", "canonicalLeaf": "There is a newspaper dispenser chained to a lamp post on the corner.", "translation": {"contentId": "part1.simulation.cinema.square-dispenser", "text": "角の街灯には新聞販売機が鎖でつながれている。"}},


  ],
};

const OBSERVED_STORY_INDEX: Partial<Record<Locale, ReadonlyMap<string, ObservedStoryTranslation>>> = Object.fromEntries(
  Object.entries(OBSERVED_STORY_CATALOG).map(([locale, entries]) => {
    const index = new Map<string, ObservedStoryTranslation>();
    for (const { canonicalCommand, canonicalLeaf, translation } of entries ?? []) {
      const identity = `${canonicalCommand?.toUpperCase() ?? "*"}\u0000${canonicalLeaf}`;
      if (index.has(identity)) throw new Error(`Duplicate observed story identity for locale ${locale}: ${identity}`);
      index.set(identity, translation);
    }
    return [locale, index];
  }),
);

const storyLeafIdentity = (contentId: StoryContentId, canonicalLeaf: string) => {
  if (contentId === "part1.initial.outlets") return canonicalLeaf.match(/\((PPCC|RCRO|PEOF|PCAF|MACO|WNNF)\)$/i)?.[1].toUpperCase() ?? canonicalLeaf;
  return canonicalLeaf;
};

export const localizeStoryLeaves = (
  contentId: StoryContentId,
  canonicalLeaves: readonly string[],
  locale: Locale,
) => canonicalLeaves.map((leaf) => STRUCTURED_STORY_CATALOG[locale]?.[contentId]?.[storyLeafIdentity(contentId, leaf)] ?? leaf);

export const observedStoryLeafTranslation = (canonicalLeaf: string, locale: Locale, canonicalCommand?: string) => {
  const index = OBSERVED_STORY_INDEX[locale];
  return index?.get(`${canonicalCommand?.toUpperCase() ?? "*"}\u0000${canonicalLeaf}`)
    ?? index?.get(`*\u0000${canonicalLeaf}`);
};

const HOME_OBSERVED_STORY_INDEX = new Map<string, ObservedStoryTranslation>();
for (const [id, room, commands, leaf, text, kind] of HOME_OBSERVED_STORY_CATALOG) {
  for (const command of commands) {
    HOME_OBSERVED_STORY_INDEX.set(`${room}\u0000${command}\u0000${leaf}`, { contentId: `part1.simulation.home.${id}`, text, kind: kind === "title" ? "title" : undefined });
  }
}

export const observedHomeLeafTranslation = (leaf: string, locale: Locale, command: string, room?: string) =>
  locale === "ja" && room ? HOME_OBSERVED_STORY_INDEX.get(`${room}\u0000${command.toUpperCase()}\u0000${leaf}`) : undefined;

const TRANSIT_OBSERVED_STORY_INDEX = new Map<string, ObservedStoryTranslation>();
for (const [room, commands, leaves] of TRANSIT_OBSERVED_STORY_CATALOG) {
  for (const command of commands) {
    for (const [id, leaf, text, kind] of leaves) {
      const identity = `${room}\u0000${command}\u0000${leaf}`;
      if (TRANSIT_OBSERVED_STORY_INDEX.has(identity)) throw new Error(`Duplicate observed transit story identity: ${identity}`);
      TRANSIT_OBSERVED_STORY_INDEX.set(identity, { contentId: `part1.simulation.transit.${id}`, text, kind });
    }
  }
}

export const observedTransitLeafTranslation = (leaf: string, command: string, room: string) =>
  TRANSIT_OBSERVED_STORY_INDEX.get(`${room}\u0000${command.toUpperCase()}\u0000${leaf}`);

// The first review projection supplies an accepted event before looking up an
// exact English leaf. The catalog never participates in observing the result.
const FIRST_REVIEW_LEAVES = {
  "aborted": new Map([
    ["Aborting to Communications Mode.", "通信モードに戻ります。"],
    ["  -- SIMULATION TERMINATED --", "シミュレーション終了"],
  ]),
  "review-started": new Map([
    ["A message begins coming over the message line: \"Perelman here. We see that you're out of Simulation Mode. We're about to start reviewing your recordings now. I'll let you know what the experts think. Talk to you soon.\"", "通信回線からメッセージが流れ始める。「ペレルマンだ。シミュレーション・モードから戻ったようだね。これから君の録画の審査を始める。専門家の意見が出たら知らせるよ。それじゃ、またあとで。」"],
  ]),
  "invited": new Map([
    ["A message begins coming over the message line: \"PRISM, this is Perelman. Please come to my office, uh, activate the communication port there, uh, well, you know what I'm trying to say. As soon as possible, please.\"", "通信回線からメッセージが流れ始める。「PRISM、ペレルマンだ。私のオフィスに来てくれ。あー、その、そこの通信ポートを起動してくれ。ええと、まあ、言いたいことはわかるだろう。なるべく早く頼む。」"],
  ]),
  "success": new Map([
    ["Perelman walks into the office and spots the active light on your communication unit immediately. \"Hello, PRISM,\" he says, sitting down at his desk. \"It looks like you beat me here. Give me a moment, please.\" He begins quickly jotting a few notes onto a pad.", "ペレルマンがオフィスに入ってくると、通信装置のランプが点灯しているのにすぐ気づく。「やあ、PRISM」と言いながら、彼は机に向かって腰を下ろす。「先に着いていたようだね。少し待ってくれ。」彼はメモ帳にさっと何かを書きつけ始める。"],
    ["Perelman looks up, smiling. \"An excellent job, PRISM. We just finished viewing your recordings, and the experts were quite pleased.\" He pauses, as though realizing something for the first time. \"In fact, I thought they looked pretty good myself. I suppose this means the Plan'll get adopted.", "ペレルマンは笑顔で顔を上げる。「見事な仕事だったよ、PRISM。君の録画をちょうど見終わったところだ。専門家たちは大いに満足していた。」彼は今になって何かに気づいたように、ふと言葉を切る。「実を言うと、私もなかなかいいと思ったよ。これでプランは採用されそうだな。"],
    ["\"What's next for you, I wonder? You're going to be a hero, you know. You'd probably get a call from the President congratulating you, except of course that he's against the Plan.\" Perelman notices a paper on his desk. \"Oh, apparently the Simulation Controller generated a lot of new data correlations while running your simulation. I'm not sure what the effect of that will be. Might make an even more accurate simulation possible.", "君はこれからどうするんだろうね。英雄になるんだよ。大統領がプランに反対していなければ、お祝いの電話がかかってきたかもしれないな。」ペレルマンは机の上の紙に目を留める。「おや、君のシミュレーションを実行している間に、シミュレーション・コントローラーがデータの新しい相関関係をいくつも生成したらしい。どんな影響が出るかはわからないが、もっと正確なシミュレーションができるかもしれない。"],
    ["\"Well, I've got another meeting now, as usual. But once again, thanks for not letting me down.\" Perelman leaves.", "さて、いつものことだが、このあとまた会議なんだ。改めて、期待に応えてくれてありがとう。」ペレルマンは立ち去る。"],
  ]),
  "missing-transit": new Map([
    ["Perelman looks up. \"PRISM. Uh, overall, a fine job in the simulation. I hate to be a noodge, but we just finished viewing the recordings, and there's one omission. Uh, let's see. Oh, right. Riding some form of public transportation. Could you, ah, go back into Simulation Mode and make that one additional recording?\"", "ペレルマンは顔を上げる。「PRISM。あー、シミュレーションでは全体としていい仕事をしてくれた。細かいことを言うようで悪いが、今しがた録画を見終わってね、一件だけ抜けていた。ええと、どれだったかな。ああ、そうだ。何らかの公共交通機関に乗ることだ。もう一度シミュレーション・モードに入って、ええと、その一件だけ録画してきてもらえるかな？」"],
    ["Perelman walks into the office and spots the active light on your communication unit immediately. \"Hello, PRISM,\" he says, sitting down at his desk. \"It looks like you beat me here. Give me a moment, please.\" He begins quickly jotting a few notes onto a pad.", "ペレルマンがオフィスに入ってくると、通信装置のランプが点灯しているのにすぐ気づく。「やあ、PRISM」と言いながら、彼は机に向かって腰を下ろす。「先に着いていたようだね。少し待ってくれ。」彼はメモ帳にさっと何かを書きつけ始める。"],
  ]),
  "part-ii-quote": new Map([
    ["                     \"Deep into that darkness peering,", "「その闇の奥を見つめ、"],
    ["                           long I stood there, wondering, fearing,", "私は長いこと立ち尽くした。いぶかり、恐れ、"],
    ["                      Doubting, dreaming dreams no mortal", "疑いながら、いまだ誰ひとり"],
    ["                           ever dared to dream before.\"", "見る勇気を持たなかった夢を見ていた。」"],
    ["                                        -- Edgar Allan Poe", "エドガー・アラン・ポー"],
  ]),
} satisfies Partial<Record<FirstReviewKind, ReadonlyMap<string, string>>>;

const firstReviewLeaves: Partial<Record<FirstReviewKind, ReadonlyMap<string, string>>> = FIRST_REVIEW_LEAVES;

export function localizeFirstReviewLeaf(locale: Locale, kind: FirstReviewKind, text: string) {
  if (locale !== "ja") return text;
  if (text === "[Hit \nany \nkey \nto \ncontinue.]" && (kind === "success" || kind === "part-ii-quote")) {
    return localizeStoryTranscript("[Hit any key to continue.]", locale);
  }
  if (text === "Time passes..." && ["review-started", "invited", "office-arrived", "success", "missing-transit"].includes(kind)) {
    return observedStoryLeafTranslation(text, locale, "WAIT")?.text ?? text;
  }
  if (kind === "office-arrived") return observedStoryLeafTranslation(text, locale, "PEOF")?.text ?? text;
  return firstReviewLeaves[kind]?.get(text) ?? text;
}
