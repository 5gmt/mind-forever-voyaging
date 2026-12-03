# 初回 Simulation の正式評価と文字入力の境界

この契約は Release 79 の [自然採取](first-review-runtime-evidence.md) に基づく。
R2 が表示と履歴、R3 が英日文案、R4 が観測と操作を実装する。
同期送信と審査状態の設計は Work が採択した。 [Work の設計判断](https://github.com/5gmt/mind-forever-voyaging/pull/141#pullrequestreview-6142856614)
R4 では、同じ審査文脈で続く二つの文字入力に限って引用の識別条件を改めた。
観測候補を確定する条件は live 照合と履歴への受理である。 [R4 の設計判断](https://github.com/5gmt/mind-forever-voyaging/pull/144#pullrequestreview-6160007883)

## 審査の識別に使う原文

各判定は、同じ新規セッションの初回 2041 年と、その直前に受理した入力を前提とする。
表の必須文は今回観測した原文の識別箇所である。
Grid の表記は live DOM の `statusText` に沿って示す。
production の bridge は `innerText` を使うため、CSS による大文字化を受ける。
状態欄の照合では大文字小文字と空白の差を吸収し、本文の raw 行は保持する。
訳文照合には、抜粋を含む実際の [fixture](../tests/fixtures/parchment-first-review-runtime-observed.json) の行全体を使う。
同じ識別箇所に未知の文が付いた場合、その文は原文で表示する。
成功は正式な評価文と入力の遷移で認識する。

| イベント | 必須の原文と状態 | 任意の原文、または退避条件 |
| --- | --- | --- |
| `aborted` | 新規 `>ABORT`、`Aborting to Communications Mode.`、`  -- SIMULATION TERMINATED --`、通常入力と `Mode: Communications Mode`。直前は初回 2041 年の Simulation | `ERROR: Not currently simulating.` は拒否。録画中の source 候補 `Deactivating the record feature and aborting to Communications Mode.` は適用外 |
| `review-started` | 帰還後の新規応答に `A message begins coming over the message line:` と `We're about to start reviewing your recordings now. I'll let you know what the experts think. Talk to you soon."` を含む同一の通知行 | 早期終了時は同じ行に `We didn't expect you to be done this soon!` が入る。単独の `Time passes...` や古い通知は状態を進めない |
| `invited` | 審査開始の後、新規通知行が `"PRISM, this is Perelman. Please come to my office, uh, activate the communication port there, uh, well, you know what I'm trying to say. As soon as possible, please."` を含む | 後続の催促や他の来室依頼は英語表示。呼出しを受理した通常入力が現在の送信先である間は `PEOF` を提示できる |
| `office-arrived` | 呼出し後の新規 `>PEOF`、`Dr. Perelman's Office` の見出しと同じ場所の status、Communications Mode の通常入力 | 既存の部屋描写を再利用できる。入室時点の通常入力で成功はまだ確定しない |
| `success` | 呼出しと入室後の新規応答に `An excellent job, PRISM. We just finished viewing your recordings, and the experts were quite pleased.` を含む評価段落、後続の二段落、末尾の `Perelman leaves.` と live char prompt。直前の通常入力へ送った WAIT の echo を伴う | `Time passes...` や Perelman の登場、挨拶は観測した応答にある場合に表示する。評価段落、末尾、prompt、入力のいずれかが欠ける場合は canonical 表示へ戻す |
| `missing-transit` | 同じ審査文脈の通常入力。評価に `there's one omission.`、`Riding some form of public transportation.`、`Could you, ah, go back into Simulation Mode and make that one additional recording?` がそろう | 追加録画の依頼は原文で保持する。続く YES/NO のタイマーを進めず、再入場支援は提供しない |
| `part-ii-quote` | 同じ Document と世代で live と履歴の両方が受理した成功 char に続く、異なる新規 live char ID。Poe の引用四行と帰属、空行、live char prompt を下記の条件で照合する | Grid は `* PART II *`、その厳密な先頭断片、または空白のみ。別章、未知の非空テキスト、mode、日時、場所などがあれば canonical 表示へ戻す |
| `part-ii-line` | 受理した引用 char の次の異なる ID。通常の `>`、`Mode: Communications Mode`、`You have entered Communications Mode. The following locations are equipped with communication outlets:` と outlet 一覧、`To activate a specific outlet, submit the associated code.` | Grid から章見出しが消える。直前に受理した引用とのつながりを確認し、この入力で審査支援を終える |
| 原文へ退避 | `PRISM, you didn't record any of the events the experts asked you for.` と不足一覧を短い別セッションで観測した | 多数不足、別の不足項目、矛盾、不明な評価は英語で表示し、成功と文字入力の支援を出さない |

`review-started` と `invited` の待機数は原作の状態で変わる。
実測は `WAIT FOR 5 MINUTES` を送り、通常入力の時計差だけを経過時間として記録した。
評価に入る WAIT は文字入力で中断された状態にあるため、その時点で確定した消費分数は記録しない。
入力数と時間の内訳は [採取の時間表](first-review-runtime-evidence.md#入力数と時間) を参照。

### Part II の引用を識別する条件

原作の `CHAPTER-PRINT` は `CURSET 5 35` で Grid 上の出力位置を指定して章見出しを出す。
390 px の既定 M で見出しが `* PART` までしか表示されなかった観測と、この固定位置は整合する。 [R4 の採取結果](first-review-acceptance.md) [ZIL ソース](../source/prism.zil)

引用の識別には、同じ Document と世代で受理した正式成功、新しい live char ID、Poe 固有の本文という順序が必要である。
直前の成功 char は live 照合と履歴への受理を済ませているものに限る。
RESTORE、不明な再接続、Document や世代の交換、失効をまたいだ成功や、古い成功本文と引用の再送からは識別を始めない。
原作の Buffer にある四行と帰属、空行、末尾の char prompt と入力構造を順序どおりに照合し、署名を付けた suffix を使う。
本文、帰属または prompt の欠落、重複、変更や、別の本文が入った場合は原文へ戻す。

引用時の Grid は、空白と大文字小文字を正規化して `* PART II *` と一致する形、その厳密な先頭断片、または空白のみを許す。
完全な別章、`* PART IV` のように閉じ星がなく II の先頭断片にも当たらない見出し、未知の非空テキスト、mode、location、date、time の表示は拒否する。
この照合は引用専用であり、opening、Simulation、成功判定、一般の章判定には各段階の条件を使う。
`chapter` が `null` でも Grid 原文を照合し、観測した値と認識した `part-ii-quote` の段階を別に保持する。
原文の照合条件は観測、projection、重複判定、送信直前の live 再検証で共通とする。

同じ ID、入力構造、署名付き本文で、S/M/L や幅の変更によって Grid が許容形の間を移った場合は同じ引用として扱う。
位置や読書サイズは原作と現在の設定に従い、履歴や予約を増やさず、次の Space は明示操作を待つ。

## 観測と表示の接点

`session` は親が管理する player の世代である。
入力の識別には世代、terminal BufferLine の ID、入力 kind を使う。
操作では受理した同一 origin の `Document` も照合する。
`WindowProxy` は同じ iframe のナビゲーションをまたいで再利用され得る。
Document 交換後の安定報告は、現在の Document の live presentation と照合してから現世代に結び付ける。

`FirstReviewObservationState` は受理済みの審査文脈と、現在の送信可否を保持する。
`accepted` は同じ世代で受理した入力の記録であり、再報告との照合に使う。
`availability` は現在の文脈に属する。
`pending` は最後に受理した入力に結び付き、安定入力を照合できるまで送信を止める。
送信を観測できる場合は、その操作と対象を `submission` に残し、処理中の報告が続いても保持する。
次の段階は raw 応答から確認する。
呼出しの `lineId` は通知本文の行 ID、`target` はその通知を受理したときの prompt、`previousInput` はその prompt の直前に受理した入力である。

```ts
type FirstReviewKind =
  | "aborted" | "review-started" | "invited" | "office-arrived"
  | "success" | "missing-transit" | "part-ii-quote" | "part-ii-line"
type FirstReviewCharStage = "success" | "part-ii-quote"
type FirstReviewStage = "first-2041" | FirstReviewKind
type FirstReviewInput = { session: number; id: string; kind: "line" | "char" }
type FirstReviewSignature = {
  inputClasses: readonly string[]
  lines: readonly Pick<BridgePresentation["lines"][number], "id" | "text" | "classes" | "runs">[]
  status: { mode: string | null; location: string | null; chapter: "I" | "II" | null; rawText?: string }
}
type FirstReviewAccepted = {
  input: FirstReviewInput
  stage: FirstReviewStage
  signature: FirstReviewSignature
}
type FirstReviewHistoryScope = Omit<FirstReviewAccepted, "stage"> & {
  kind: FirstReviewKind
  previousInput: FirstReviewInput
}
type FirstReviewEvent = FirstReviewHistoryScope & { sourceLines: readonly number[] }
type FirstReviewInvitation = {
  lineId: string
  target: FirstReviewInput
  previousInput: FirstReviewInput
}
type FirstReviewInvalidation =
  | "busy-rejected" | "missing" | "conflicting" | "restore" | "unknown-reconnect"
  | "reentry" | "later-phase" | "unsupported-result" | "target-changed"
type FirstReviewSubmission = {
  target: FirstReviewInput
  action: "ABORT" | "WAIT FOR 5 MINUTES" | "PEOF" | "Space"
}
type FirstReviewAvailability =
  | { kind: "ready" }
  | { kind: "pending"; submission: FirstReviewSubmission | null }
type FirstReviewObservationState = {
  session: number
  accepted: ReadonlyMap<string, FirstReviewAccepted>
  context:
    | { kind: "unarmed" }
    | { kind: "invalidated"; reason: FirstReviewInvalidation }
    | { kind: "finished"; final: FirstReviewHistoryScope }
    | {
        kind: "active"
        current: FirstReviewAccepted
        previousInput: FirstReviewInput | null
        invitation: FirstReviewInvitation | null
        availability: FirstReviewAvailability
      }
}
type FirstReviewFrame =
  | { type: "pending"; session: number; submission?: FirstReviewSubmission }
  | {
      type: "stable"
      session: number
      eligibleFirst2041: boolean
      inputKind: "line" | "char"
      statusText: string
      presentation: BridgePresentation | null
    }
  | { type: "invalidate"; session: number; reason: FirstReviewInvalidation }
  | { type: "reset"; session: number; reason: "player-replaced" | "opening-restart" }
type FirstReviewProjection = { scope: FirstReviewHistoryScope; blocks: StoryPresentationBlock[] }
function observeFirstReview(
  previous: FirstReviewObservationState,
  frame: FirstReviewFrame,
): { state: FirstReviewObservationState; event: FirstReviewEvent | null }
function projectFirstReview(
  presentation: BridgePresentation,
  scope: FirstReviewHistoryScope,
  locale: Locale,
): FirstReviewProjection | null
```

有効な安定入力の `activeInput.line` は v3 の `terminalLine` と一致し、kind も報告と一致する。
段階ごとに、先行入力と結び付く新しい echo または実測済み出力の開始行から terminal prompt までの連続した行を照合する。
必須の本文、空行、引用と帰属、prompt の順序は fixture で確かめる。
成功の判定には評価の三段落と新しい文字入力が必要である。
`signature` は受理した suffix の行 ID、raw text、classes と runs を順序ごと保持し、段階で使う status の値を照合する。
通常ページでは本文と Grid の原文を bridge の表記のまま扱う。
状態欄だけの時計更新、geometry や表示設定、suffix より前に加わった古い行は段階を進めない。
欠落、矛盾、開始位置が一意に決まらない報告は退避の対象とする。

`sourceLines` は、受理した**今回の** `BridgePresentation.lines` に対する 0 始まりの添字である。
同じ suffix の手前に古い rolling prefix が増えた場合も、保存した行 ID を使って各 presentation 上で添字を引き直す。
同じ入力と判定した場合は既存の履歴項目を維持し、表示で使う添字だけを再計算する。
R2 の `projectFirstReview` は採択した二つの char を英語で表示する。
`projectFirstReviewLine` は引用の直後に受理した通常入力から、Communications の本文と outlet 一覧を履歴に追加する。
その入力では、どちらの locale でも新しい通常入力と受理済みの履歴を表示する。
`PrismEdition` は受理した安定報告と同じ `Document`、世代、raw presentation、Grid の原文を `readFirstReviewScope` に渡す。
R2 の制御試験がこの接点から供給する scope の候補には、既存の完全な章見出しの条件を適用する。

通常ページでは、R4 が raw 報告から求めた観測候補に対し、親が現在の Document と世代、live target、suffix、status を照合する。
履歴がその報告を表現できる形で受理した時点で、入力、審査段階、資格、現在値、送信先を確定する。
`first-2041`、通知を伴わない WAIT の carry、同じ入力の ready 復帰は event がなくてもこの条件を満たす必要がある。
一致する既知の古い報告は現在地や transcript を更新する前に除く。
live と異なる遅延報告は候補を破棄し、受理済みの前の入力と `accepted` を保ったまま、現在の入力を再照合するまで支援を止める。
現在の live 報告そのものに矛盾がある場合や履歴がその報告を拒否した場合は、審査文脈を失効させる。
履歴が拒否した live 報告では、原作の現在の表示を使えるようにし、審査の進行や初回資格の付与を確定しない。
すでに受理した初回 Simulation からの帰還を live で確認した場合は、履歴がその入力を表現できなくても初回資格を終える。
この場合は過去の段階を示す rolling prefix から進行を更新しない。

## 文字入力の識別と履歴

- 入力の identity は player のセッション世代と terminal BufferLine の ID、kind の組で持つ。
  二つの char で textarea は再利用された。
  文字列の `[Hit any key to continue.]`、textarea、同じ CSS クラスはどちらの停止にも現れる。
  prompt を認識する際は改行を空白として扱う。署名には bridge の raw 行と run を保存する。
- 左から `line → char → char → line` を順に受理する。
  成功 char は WAIT の echo から始まる新しい評価本文で同定する。
  引用 char とその次の通常入力は、先行 char の ID と今回の新しい行を使う。
  Space の入力によって新しい parser echo は生じない。
- 同一 ID の再報告は kind、同じ入力段階の raw 本文とその行 ID、runs、対応する章と terminal prompt を照合する。
  古い rolling prefix だけの追加、geometry の変更、locale の変更は同じ入力として扱う。
  引用時の Grid は引用専用の許容形で照合する。
  同一 ID で kind、本文、順序、suffix 内の入力位置または章が相反した場合は失効させる。
  推測で行 ID を補完しない。
- 成功 char への WAIT は一回だけ履歴に表示し、応答の評価段落と関連付ける。
  引用と帰属を一つの意味のまとまりとして表示し、四行の順序と改行を保つ。
  char 継続の Space は英語のコマンド行に変換しない。
  最初の Part II 通常入力では新しい Communications 本文だけを足す。
  既に受理した初回 2041 年の履歴と観測時の scope を維持する。
- 冒頭の William Marsden の引用、帰属、terminal char prompt と新規セッションまたは明確な `RESTART` を opening の根拠とする。
  章見出しが見える場合は Part I を照合する。
  生きている同じ opening の重複では履歴を二重に初期化しない。
  現行の `localized && char` に相当する条件は、R2 でこの opening 判定に限定する。
- `GridWindow` は原作側で表示する。
  R2 の限定 projection は既存 BufferWindow 内 host と、見出し、本文、空行、引用と帰属、prompt の既存構造を使う。
  Classic の文字入力は原作の Buffer と native input が表示と操作を所有する。
  どちらかの char が識別不能なら、canonical Buffer の accessibility と native input を有効に戻し、受理済みの履歴の本文を保持する。

## 審査状態の遷移

| 入力と条件 | 審査文脈 | 操作と履歴 |
| --- | --- | --- |
| 同じ世代で初回 2041 年の Simulation にある最初の安定 line | 親が `eligibleFirst2041` で初回の範囲と認定した場合に `unarmed` から `active/first-2041` へ移る。表示される Date は 2041 年を照合し、Date のない狭い画面では同じ世代の初回資格を用いる | live と履歴の受理後に明示 ABORT を許可する |
| 同じ初回 2041 年内の新規通常入力 | `eligibleFirst2041`、Simulation Mode と表示される Date を同じ条件で照合する。資格を失った後は 2041 年が表示されていても新規入力を初回として受理しない | live と履歴の受理後に ABORT を新しい prompt に結び付ける |
| 帰還後の通知を伴わない WAIT の応答 | 直前の line ID の WAIT echo と Communications Mode、新しい入力を照合し、審査段階を保つ | 次の WAIT は新しい prompt に結び付ける。過去の呼出しを新しい prompt に結び直さない |
| 正式な ABORT の応答と Communications の通常入力 | 受理した初回 2041 年 line の ID に ABORT echo を結び、`aborted` を受理する。帰還後は同じ世代の審査文脈を使う | `eligibleFirst2041` と `InitialSimulationState.complete` は帰還後の審査文脈の失効条件に含めない。ABORT 拒否は原文へ退避する |
| 新たな審査開始、呼出し、PEOF 入室、正式評価 | 直前の受理済み入力と、新規応答の段階、通知 ID、現在の prompt を照合する | live line で明示 WAIT を許可する。PEOF の操作は呼出しに結び付いた prompt に限り、送信時に対象を予約し、新しい安定入力を受けた時点で呼出しとの結び付きを解く |
| 成功の char から Part II 引用の char | 確定済みの成功に続く異なる live terminal ID と署名付き本文を照合する。Grid は引用専用の条件で受理する | 既存履歴を保持する。文字入力中は line form と移動支援を止める |
| 最初の Part II Communications line、または正式な交通不足の Part I line | 当該入力に event と scope を付けて `finished` に進む | 原文と履歴を保持し、審査の支援は終了する。余分な LOOK や不足時の YES/NO を送らない |
| 通常の送信中、一時的な `acceptsInput=false` | `pending` として最後の受理済み入力、段階、通知を保持する | 送信を止める。新しい安定入力の応答を受理して先へ進む。送信を伴わない一時的な待ちでは、同じ未消費の live prompt を再確認できた場合に限り操作を戻す。消費済みの ID や遅い通知の再送で操作を再開しない |
| 同一 ID の一致する再報告、一致する既知の古い ID | 現在の段階と prompt を維持する。現在の suffix が同じで古い prefix のみが追加された場合は添字を再計算する | 過去の通知と消費済みの操作を復活させない。panel、locale、再描画のみでは入力を送らない |
| 未受理の ID で届いた遅延報告と live target の不一致 | 候補を破棄し、受理済みの入力と `accepted` を保持する | 再照合まで支援を止める。遅延報告を次の応答や ABORT の起点にしない |
| 実際の bridge `busy` 拒否、安定報告の欠落や矛盾、切断、照合した送信先の変化 | `invalidated` に移る。応答が無い通常の処理待ちと区別する | 関連する操作と新規翻訳の scope を失効させ、原作表示と native 操作へ戻す。受理済み履歴は保持する |
| `RESTORE`、履歴不明の再接続、再入場、別章、多数不足、想定外の結果 | 古い審査文脈を失効させる。RESTORE 後のタイムラインに古い世代の資格を持ち越さない | 原文と native 操作を使えるようにする。RESTORE は既存 recovery に従って表示用履歴を破棄する |
| 新規 Document、明確な `RESTART` | 世代を更新し、受理した入力と送信予約を初期化する。新しい Document の出所と現在の世代を照合する | opening の条件がそろったときに履歴を初期化する。過去の世代の報告や操作は破棄する |

送信意図、待機数、補助 9/9、地名のみから審査結果を推定しない。
フォーム、Guided の下書き、Actions の一回送信には英語コマンドを使う。
Classic では原作の parser 操作を利用できる。
`continueReview` の `unavailable`、原作表示への退避、再接続を経ても、すでに初回 Simulation を終えたことを示す `reviewPastSimulation` を保持する。
未知の後続入力は英語で表示する。新しい初回の範囲を作るのは、正規の opening restart を確認した場合に限る。

## 二つの文字入力への同期送信

R2 は成功評価と Part II 引用の文字入力だけを対象にする。
明示的な継続操作は、その操作を表示したときに受理していた `Document`、セッション世代、terminal ID、`char`、段階と署名を対象として保持する。
ポインターを押した時点と Space のキーを押した時点で対象を保持し、操作を終えた時点でも同じ対象が現在の操作先である場合に限り送信する。
Enter と支援技術からのボタン起動でも、起動時に表示されている対象を照合する。

```ts
type FirstReviewCharTarget = {
  document: Document
  input: FirstReviewInput & { kind: "char" }
  stage: FirstReviewCharStage
  signature: FirstReviewSignature
}
function sendFirstReviewSpace(
  iframe: HTMLIFrameElement,
  target: FirstReviewCharTarget,
  isCurrent: () => boolean,
): "sent" | "already-consumed" | "unavailable"
```

親が現在の操作可否、受理した対象と消費した ID を同期的に参照できるようにする。
同一 origin の iframe の現在の `Document` と世代を確かめ、live DOM から bridge v3 presentation と段階の照合に使う Grid の値を読み直す。
段階、署名、terminal ID、入力 kind を照合し、照合済み terminal に属する native input を選ぶ。
引用時の live Grid は、履歴の受理時と同じ引用専用の条件で照合する。
照合、世代と ID による予約、対象要素への一回分の Space を、`await`、timer、`postMessage` を挟まず同一の同期処理で行う。
focus の前と予約の直前に、live DOM に加え、親の操作可否、受理した対象と失効の有無を `isCurrent` で照合する。
同期 focus ハンドラから同じ操作に再入しても、元の処理が終了するまで追加の送信を受け付けない。
キーを配送したあとの通知は、既存の v3 観測を利用する。

予約は描画を待たず有効になる。
同じ世代の同じ ID は再送せず、新しく受理した異なる char にだけ次の明示操作を割り当てる。
二重 click や押しっぱなしのキーから生じる継続は、次の char の新しい明示操作として扱わない。
同じ Document 内の host 再接続では、入力の消費記録を維持する。
入力の変化、取得不能、署名不一致、Document 交換では送信せず原作表示と native 操作へ戻す。

`public/player-bridge.js` で既存 extract と native 入力処理を必要最小限に共有できる。
現行の `postCommand(" ", true)` が送る `type: "command"` は宛先を持たず、受信時の active input を選ぶため、この二つの継続には使わない。
VM の直接操作、本文や Grid の書き換え、汎用送信 API の追加を避け、v3 の観測形式と既存 message protocol を維持する。
別の非同期 protocol または受入保証の変更が必要になった場合は Work の設計判断に戻す。

R2 は実 Chromium で次の条件を検証する。

- 最初の char の表示中に開始したクリックや Space の押下を、二つ目の char の受理後に完了する。古い操作では二つ目を消費せず、別の明示操作で進める。
- 二つ目の char の受理をまたぐ Chromium の二重クリックとキー repeat では、一回分の Space だけを配送する。処理待ちと消費済みの ID に対する遅れた報告、同一 Document の host 再接続でも再送しない。
- focus 中の対象変更と再入、bridge の busy 拒否、同じ ID の矛盾した再報告では、追加の入力を送らず原作表示と native 入力に戻る。
- 新しい Document に交換した場合は、同じ ID が再利用されても古い操作を破棄する。
- 二つ目の異なる char は新しい明示操作で一回だけ進み、通常入力に復帰する。二つの Buffer clear の前後で履歴と WAIT echo の一回分を保持し、原作の active input と accessibility owner を照合する。

Work が実 bridge handler を用いた隔離試験で受信時の宛先選択を確認した。
R1 の自然採取は trusted な native key、制御試験は LOOK で VM を止めた状態の既存 fallback を確かめた。
R2 の制御試験は R1 の実測行を iframe の DOM で再現し、実際の親画面と bridge を使う。
ブラウザーのキー入力と同期 adapter の入力で次の停止へ進むよう制御し、受理済み対象の再照合、履歴、表示の所有者を確かめる。
Release 79 の新規開始画面を使う短い試験では、Buffer が inert のときに実 bridge の Space 送信を直接呼ぶ。
Parchment が一回の `input` イベントで通常入力へ遷移し、古い ID の再送が拒否されることを確認する。
正式評価の自然経路における本番観測と一連の操作は R4 の受入対象である。 [Work の設計判断](https://github.com/5gmt/mind-forever-voyaging/pull/141#pullrequestreview-6142856614)

## 審査用の通常入力

R4 の Actions と Guided の下書きは、同じ Document、セッション、安定した通常入力の terminal ID と署名を参照する。
Guided では編集後の送信も、下書きを提示した入力に結び付く。
フォーカスを移す前と直後に live 状態欄と terminal を照合し、送信先を同期的に予約する。
有効な入力には既存の line parser への配送処理を使う。
送信先が変わった場合は審査支援を失効させ、原作の操作に戻す。
汎用フォームのメッセージ形式と v3 の観測形式は従来どおりである。
