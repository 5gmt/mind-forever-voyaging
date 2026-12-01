# 初回 Simulation の正式評価と文字入力の境界

この契約は Release 79 の [自然採取](first-review-runtime-evidence.md) に基づく。
R2 が表示と履歴、R3 が英日文案、R4 が観測と操作を実装する。
新しい文字入力と履歴の契約は Work の設計採択を待つ。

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
| `invited` | 審査開始の後、新規通知行が `"PRISM, this is Perelman. Please come to my office, uh, activate the communication port there, uh, well, you know what I'm trying to say. As soon as possible, please."` を含む | 後続の催促や他の来室依頼は英語表示。呼出しが現在の入力に結び付く間は `PEOF` を提示できる |
| `office-arrived` | 呼出し後の新規 `>PEOF`、`Dr. Perelman's Office` の見出しと同じ場所の status、Communications Mode の通常入力 | 既存の部屋描写を再利用できる。入室時点の通常入力で成功はまだ確定しない |
| `success` | 呼出しと入室後の新規応答に `An excellent job, PRISM. We just finished viewing your recordings, and the experts were quite pleased.` を含む評価段落、後続の二段落、末尾の `Perelman leaves.` と live char prompt。直前の通常入力へ送った WAIT の echo を伴う | `Time passes...` や Perelman の登場、挨拶は観測した応答にある場合に表示する。評価段落、末尾、prompt、入力のいずれかが欠ける場合は canonical 表示へ戻す |
| `missing-transit` | 同じ審査文脈の通常入力。評価に `there's one omission.`、`Riding some form of public transportation.`、`Could you, ah, go back into Simulation Mode and make that one additional recording?` がそろう | 追加録画の依頼は原文で保持する。続く YES/NO のタイマーを進めず、再入場支援は提供しない |
| `part-ii-quote` | 成功の char の次の異なる live char ID。Grid の `* PART II *`、Poe の引用四行と帰属、live char prompt | Grid に mode、日時、場所が出ない。先行 Office の status で補完しない。帰属欠落や別章への変化では canonical 表示へ戻す |
| `part-ii-line` | 引用の char の次の異なる ID。通常の `>`、`Mode: Communications Mode`、`You have entered Communications Mode. The following locations are equipped with communication outlets:` と outlet 一覧、`To activate a specific outlet, submit the associated code.` | Grid から章見出しが消える。同じセッションで直前に見た Part II を引き継ぐ。この入力以降の新規審査支援を失効させる |
| 原文へ退避 | `PRISM, you didn't record any of the events the experts asked you for.` と不足一覧を短い別セッションで観測した | 多数不足、別の不足項目、矛盾、不明な評価は英語で表示し、成功と文字入力の支援を出さない |

`review-started` と `invited` の待機数は原作の状態で変わる。
実測は `WAIT FOR 5 MINUTES` を送り、通常入力の時計差だけを経過時間として記録した。
評価に入る WAIT は文字入力で中断された状態にあるため、その時点で確定した消費分数は記録しない。
入力数と時間の内訳は [採取の時間表](first-review-runtime-evidence.md#入力数と時間) を参照。

## 観測と表示の接点

型は実装間の受け渡しを定義する。
`sourceLines` は受理した bridge v3 の `BridgePresentation.lines` に対する 0 始まりの添字とし、表示用に行を絞ったあとも元の添字を保存する。
イベントの根拠には echo、本文、引用、帰属、空行、prompt を含められる。
Grid の見出しは `statusText` から参照する。

```ts
type FirstReviewKind =
  | "aborted" | "review-started" | "invited" | "office-arrived"
  | "success" | "missing-transit" | "part-ii-quote" | "part-ii-line"
type FirstReviewInput = { session: number; id: string; kind: "line" | "char" }
type FirstReviewEvent = {
  kind: FirstReviewKind
  input: FirstReviewInput
  previousInput: FirstReviewInput
  sourceLines: readonly number[]
}
type FirstReviewScope =
  | { kind: "unknown" }
  | { kind: "first-2041"; session: number }
  | { kind: "review"; event: FirstReviewEvent }
  | { kind: "finished"; session: number }
type FirstReviewFrame = {
  session: number
  eligibleFirst2041: boolean
  acceptsInput: boolean
  inputKind: "line" | "char"
  statusText: string
  presentation: BridgePresentation | null
  boundary?: "restart" | "restore" | "reentry" | "player-replaced" | "busy"
}
type FirstReviewHistoryScope = Readonly<Pick<FirstReviewEvent, "kind" | "input" | "previousInput">>
type FirstReviewProjection = {
  scope: FirstReviewHistoryScope
  blocks: StoryPresentationBlock[]
}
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

`FirstReviewObservationState` は scope、直前に受理した live input とその識別シグネチャを保持する。
同じ通知が次の入力まで有効な場合は、その通知の観測 ID と現在の入力 ID を独立に持つ。
リセット直後、判定不能時、および現在使える入力が無い間は、支援を無効にする。
R2 の制御試験は、正しい event を明示的に供給して projection と履歴を検証できる。
R4 で production の raw 入力から event を供給する。

## 文字入力の識別と履歴

- 入力の identity は player のセッション世代と terminal BufferLine の ID、kind の組で持つ。
  二つの char で textarea は再利用された。
  文字列の `[Hit any key to continue.]`、textarea、同じ CSS クラスはどちらの停止にも現れる。
  bridge の prompt の改行は照合時だけ空白として扱い、raw 行と run は保持する。
- 左から `line → char → char → line` を順に受理する。
  成功 char は WAIT の echo から始まる新しい評価本文で同定する。
  引用 char とその次の通常入力は、先行 char の ID と今回の新しい行を使う。
  Space の入力によって新しい parser echo は生じない。
- 同一 ID の再報告は kind、同じ入力段階の raw 本文とその行 ID、runs、対応する章と terminal prompt を照合する。
  古い rolling prefix だけの追加、geometry の変更、locale の変更は同じ入力として扱う。
  同一 ID の相反する kind、本文、順序、入力位置、章はその報告を退ける。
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
  どちらかの char が識別不能なら、canonical Buffer の accessibility と native input を有効に戻し、受理済みの履歴の本文を保持する。

## 操作と失効

| 条件 | 操作と履歴の扱い |
| --- | --- |
| 初回 2041 年の live line | `ABORT` を明示操作で送れる。初回の範囲、mode、入力が一致する間だけ支援する |
| 帰還、審査開始、呼出し | 通常入力でだけ明示的な `WAIT FOR 5 MINUTES` を提供する。現在有効な呼出しが出たら `PEOF` を優先し、有効な入室後に必要な WAIT を送る |
| 成功 char と引用 char | line form と移動支援を無効にする。現在の ID に対する明示的な継続 1 回で native Space を 1 回送る。送信直前に ID と kind を再照合し、同じ ID の再クリックを抑止する |
| 同じ入力の重複、panel、locale、再描画 | 保持している観測内容だけを再利用する。ゲーム入力を送らない |
| busy、古い呼出し、遅延、欠落、同一 ID の矛盾、切断 | 当該の支援と新規の翻訳 scope を失効させる。受理済みの履歴本文を保持し、現在の原作画面へ戻す。遅れて届いた報告だけで消費済みの操作を再有効化しない |
| `RESTORE`、履歴不明の再接続 | 従来の recovery と同じく現在の scope と使い捨ての表示履歴を失効させる。再開先の段階を古い報告から引き継がない |
| 新規セッション、明確な `RESTART` | セッション世代を更新して観測と履歴を初期化する。古い ID が再利用されても同一入力と扱わない |
| 再入場、別章、多数不足、想定外の結果 | 先の審査 scope を失効させ、原文と通常の native 操作を利用できるようにする |
| Part II の最初の通常入力 | 当該の本文は観測時の scope を履歴に持つ。次の入力を初回審査の scope に含めない |

フォーム、Guided の下書き、Actions の一回送信は英語コマンドを使う。
Classic では通常の parser 操作を利用できる。
二つの char で現行 bridge の明示 Space が同じ native 入力に届くことは、R2 が UI の一回送信とともに検証する。
R1 の自然採取は Playwright の信頼済み native key イベントで進めた。
