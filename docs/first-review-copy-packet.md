# 初回 Simulation の正式評価と Part II 冒頭の英日文案

R3 / [Issue #138](https://github.com/5gmt/mind-forever-voyaging/issues/138) のレビュー用文案。
R4 では Sol が承認した版を使い、[Work 採択済みの境界契約](first-review-boundary.md) で受理した原文にだけ対応する訳文を適用する。
根拠は Release 79 の [自然採取 fixture](../tests/fixtures/parchment-first-review-runtime-observed.json) と [実測記録](first-review-runtime-evidence.md)。
原作の評価段落が正式結果を伝える。
録画要項のチェックは、原作の応答を手がかりにした補助表示として扱う。

## 採取した入力と応答の対応

`S1` は `sessions[0]`（フォーム正例）、`S2` は `sessions[1]`（UI 併用正例）、`S3` は `sessions[2]`（交通のみ非録画）を指す。
添字は 0 始まり。
表の step は `review.steps` の添字、報告番号は `observation.reportIndex`。
矢印の左は `request.inputId`、右は応答の `observation.inputId`。
複数 step の行は各 step の ID を fixture から取得する。
`review.events` が記録する交通不足の名称は `one-omission`。
PEOF 入室と Part II の通常入力は step の応答で確認できる。
帰還から成功評価の文字入力または交通不足の通常入力までは Part I に属する。
最初の Space で Part II の引用に進み、次の Space で同章の最初の通常入力に戻る。
表の数値と ID は照合用の証拠であり、実行時の判定には、受理済みのセッション、段階、入力と今回の原文を使う。

| 参照 | 段階 | step / 報告番号 | `request.value`（JSON） | 入力種別 | 実測の入力 ID（送信元 → 応答） |
| --- | --- | --- | --- | --- | --- |
| `aborted` | `aborted` | 0 / 1 | `"ABORT"` | `line → line` | S1 `line-584 → line-589`、S2 `line-582 → line-587`、S3 `line-571 → line-576` |
| `started` | `review-started` | 1 / 2 | `"WAIT FOR 5 MINUTES"` | `line → line` | S1 `line-589 → line-594`、S2 `line-587 → line-592`、S3 `line-576 → line-581` |
| `reviewWait` | `review-started` | 2–20 / 3–21 | `"WAIT FOR 5 MINUTES"` | `line → line` | S1 `line-594 → line-597` から `line-648 → line-651`、S2 `line-592 → line-595` から `line-646 → line-649`、S3 `line-581 → line-584` から `line-635 → line-638` |
| `invited` | `invited` | 21 / 22 | `"WAIT FOR 5 MINUTES"` | `line → line` | S1 `line-651 → line-656`、S2 `line-649 → line-654`、S3 `line-638 → line-643` |
| `office` | `office-arrived` | 22 / 23 | `"PEOF"` | `line → line` | S1 `line-656 → line-660`、S2 `line-654 → line-658`、S3 `line-643 → line-647` |
| `officeWait` | `office-arrived` | 23 / 24 | `"WAIT FOR 5 MINUTES"` | `line → line` | S1 `line-660 → line-663`、S2 `line-658 → line-661`、S3 `line-647 → line-650` |
| `success` | `success` | 24 / 25 | `"WAIT FOR 5 MINUTES"` | `line → char` | S1 `line-663 → line-679`、S2 `line-661 → line-676` |
| `missingTransit` | `missing-transit` | 24 / 25 | `"WAIT FOR 5 MINUTES"` | `line → line` | S3 `line-650 → line-657` |
| `quote` | `part-ii-quote` | 25 / 26 | `" "` | `char → char` | S1 `line-679 → line-698`、S2 `line-676 → line-694` |
| `communications` | `part-ii-line` | 26 / 27 | `" "` | `char → line` | S1 `line-698 → line-708`、S2 `line-694 → line-704` |

`reviewWait` と `officeWait` は WAIT の応答を受理して直前の段階にとどまる場合に使う。
`Time passes...` の行自体には、審査を進めたり経過分数を確定したりする役割を持たせない。
呼出し本文の行 ID は `invited` の `response[2].id` を使う。
これは表に載せた通常入力の ID と別である。
通知と入力を結び付ける条件は境界契約に従う。

## 帰還、審査通知と入室

照合する原文は Markdown のコード内に **JSON 文字列**で示す。
JSON として復号した文字列を `response[index].text` と比較する。
`last` は応答末尾の `observation.inputId` と同じ ID の行を指す。
先頭の空白、改行、句読点を含めて一致させる。
照合後、行 ID から現在の `observation.presentation.lines` 上の `sourceLines` を求める。
`echo` と `BlankPara` の位置も fixture に従う。
原作の line echo は英語で一回保ち、読み上げ対象外の空行は各応答の個数を使う。
Space で進んだ二つの応答には echo がない。
表の「原文」行には `lang=en`、訳文には `lang=ja` を使う。

| 文案 ID | 参照 | response 添字 | Exact English（JSON） | 日本語または共用先 |
| --- | --- | --- | --- | --- |
| `abort-return` | `aborted` | `0` | `"Aborting to Communications Mode."` | 通信モードに戻ります。 |
| `abort-heading` | `aborted` | `2` | `"  -- SIMULATION TERMINATED --"` | シミュレーション終了（Buffer の小見出し） |
| `abort-prompt` | `aborted` | `last` | `">"` | 原文。 |
| `start-wait` | `started` | `0` | `"Time passes..."` | 共用 `time-passes`。 |
| `start-message` | `started` | `2` | `"A message begins coming over the message line: \"Perelman here. We see that you're out of Simulation Mode. We're about to start reviewing your recordings now. I'll let you know what the experts think. Talk to you soon.\""` | 通信回線からメッセージが流れ始める。「ペレルマンだ。シミュレーション・モードから戻ったようだね。これから君の録画の審査を始める。専門家の意見が出たら知らせるよ。それじゃ、またあとで。」 |
| `start-prompt` | `started` | `last` | `">"` | 原文。 |
| `review-wait` | `reviewWait` | `0` | `"Time passes..."` | 共用 `time-passes`。 |
| `review-wait-prompt` | `reviewWait` | `last` | `">"` | 原文。 |
| `invitation-wait` | `invited` | `0` | `"Time passes..."` | 共用 `time-passes`。 |
| `invitation-message` | `invited` | `2` | `"A message begins coming over the message line: \"PRISM, this is Perelman. Please come to my office, uh, activate the communication port there, uh, well, you know what I'm trying to say. As soon as possible, please.\""` | 通信回線からメッセージが流れ始める。「PRISM、ペレルマンだ。私のオフィスに来てくれ。あー、その、そこの通信ポートを起動してくれ。ええと、まあ、言いたいことはわかるだろう。なるべく早く頼む。」 |
| `invitation-prompt` | `invited` | `last` | `">"` | 原文。 |
| `office-title` | `office` | `0` | `"Dr. Perelman's Office"` | 共用 `part1.communications.peof.title`。 |
| `office-description` | `office` | `1` | `"This is the office of your creator, Dr. Abraham Perelman. It is cluttered and disorganized. Overstuffed bookshelves line the room. Perelman's desk is covered with a number of items, including a decoder, a map of the city, a ball-point pen, and a printout of a magazine article."` | 共用 `part1.communications.peof.description`。 |
| `office-prompt` | `office` | `last` | `">"` | 原文。 |
| `office-wait` | `officeWait` | `0` | `"Time passes..."` | 共用 `time-passes`。 |
| `office-wait-prompt` | `officeWait` | `last` | `">"` | 原文。 |

## 正式評価

同じ待機コマンドから、成功例は文字入力へ進み、交通不足例は通常入力に戻った。
登場の段落が同じでも、適用する文案 ID は結果と入力種別に結び付ける。
登場と待機の段落は、その応答に実際に存在した場合に適用する。
成功は境界契約に従い、評価三段落と末尾の文字入力を含む応答で識別する。
交通不足の依頼は `missing-transit-result` の原文を丸ごと保持し、訳文も一段落で表示する。
不足の通常入力で審査支援は終了する。

| 文案 ID | 参照 | response 添字 | Exact English（JSON） | 日本語または共用先 |
| --- | --- | --- | --- | --- |
| `success-wait` | `success` | `0` | `"Time passes..."` | 共用 `time-passes`。 |
| `success-arrival` | `success` | `2` | `"Perelman walks into the office and spots the active light on your communication unit immediately. \"Hello, PRISM,\" he says, sitting down at his desk. \"It looks like you beat me here. Give me a moment, please.\" He begins quickly jotting a few notes onto a pad."` | ペレルマンがオフィスに入ってくると、通信装置のランプが点灯しているのにすぐ気づく。「やあ、PRISM」と言いながら、彼は机に向かって腰を下ろす。「先に着いていたようだね。少し待ってくれ。」彼はメモ帳にさっと何かを書きつけ始める。 |
| `success-evaluation` | `success` | `4` | `"Perelman looks up, smiling. \"An excellent job, PRISM. We just finished viewing your recordings, and the experts were quite pleased.\" He pauses, as though realizing something for the first time. \"In fact, I thought they looked pretty good myself. I suppose this means the Plan'll get adopted."` | ペレルマンは笑顔で顔を上げる。「見事な仕事だったよ、PRISM。君の録画をちょうど見終わったところだ。専門家たちは大いに満足していた。」彼は今になって何かに気づいたように、ふと言葉を切る。「実を言うと、私もなかなかいいと思ったよ。これでプランは採用されそうだな。 |
| `success-prospects` | `success` | `6` | `"\"What's next for you, I wonder? You're going to be a hero, you know. You'd probably get a call from the President congratulating you, except of course that he's against the Plan.\" Perelman notices a paper on his desk. \"Oh, apparently the Simulation Controller generated a lot of new data correlations while running your simulation. I'm not sure what the effect of that will be. Might make an even more accurate simulation possible."` | 君はこれからどうするんだろうね。英雄になるんだよ。大統領がプランに反対していなければ、お祝いの電話がかかってきたかもしれないな。」ペレルマンは机の上の紙に目を留める。「おや、君のシミュレーションを実行している間に、シミュレーション・コントローラーがデータの新しい相関関係をいくつも生成したらしい。どんな影響が出るかはわからないが、もっと正確なシミュレーションができるかもしれない。 |
| `success-departure` | `success` | `8` | `"\"Well, I've got another meeting now, as usual. But once again, thanks for not letting me down.\" Perelman leaves."` | さて、いつものことだが、このあとまた会議なんだ。改めて、期待に応えてくれてありがとう。」ペレルマンは立ち去る。 |
| `success-prompt` | `success` | `last` | `"[Hit \nany \nkey \nto \ncontinue.]"` | 共用 `continue-prompt`。評価後の文字入力。 |
| `missing-transit-wait` | `missingTransit` | `0` | `"Time passes..."` | 共用 `time-passes`。 |
| `missing-transit-arrival` | `missingTransit` | `2` | `"Perelman walks into the office and spots the active light on your communication unit immediately. \"Hello, PRISM,\" he says, sitting down at his desk. \"It looks like you beat me here. Give me a moment, please.\" He begins quickly jotting a few notes onto a pad."` | `success-arrival` と同じ訳文を使う。 |
| `missing-transit-result` | `missingTransit` | `4` | `"Perelman looks up. \"PRISM. Uh, overall, a fine job in the simulation. I hate to be a noodge, but we just finished viewing the recordings, and there's one omission. Uh, let's see. Oh, right. Riding some form of public transportation. Could you, ah, go back into Simulation Mode and make that one additional recording?\""` | ペレルマンは顔を上げる。「PRISM。あー、シミュレーションでは全体としていい仕事をしてくれた。細かいことを言うようで悪いが、今しがた録画を見終わってね、一件だけ抜けていた。ええと、どれだったかな。ああ、そうだ。何らかの公共交通機関に乗ることだ。もう一度シミュレーション・モードに入って、ええと、その一件だけ録画してきてもらえるかな？」 |
| `missing-transit-prompt` | `missingTransit` | `last` | `">"` | 原文。Part I の通常入力。 |

## Part II の引用と最初の通信モード

引用の四行は本 packet で新訳した。
四行の順と改行を保ち、一つの引用にまとめ、帰属を `cite` に置く。
日本語の行頭を字下げする場合は表示で行い、原文側の空白は署名に含める。
通信先は六項目を観測順のリストにし、導入文とコード入力の説明はそれぞれ独立した段落にする。
このリストは、この応答に含まれる原作本文であり、後続の通信先や wrapper の操作欄の訳文を追加する根拠には使わない。

| 文案 ID | 参照 | response 添字 | Exact English（JSON） | 日本語または共用先 |
| --- | --- | --- | --- | --- |
| `poe-1` | `quote` | `3` | `"                     \"Deep into that darkness peering,"` | 「その闇の奥を見つめ、 |
| `poe-2` | `quote` | `4` | `"                           long I stood there, wondering, fearing,"` | 私は長いこと立ち尽くした。いぶかり、恐れ、 |
| `poe-3` | `quote` | `5` | `"                      Doubting, dreaming dreams no mortal"` | 疑いながら、いまだ誰ひとり |
| `poe-4` | `quote` | `6` | `"                           ever dared to dream before.\""` | 見る勇気を持たなかった夢を見ていた。」 |
| `poe-attribution` | `quote` | `7` | `"                                        -- Edgar Allan Poe"` | エドガー・アラン・ポー |
| `quote-prompt` | `quote` | `last` | `"[Hit \nany \nkey \nto \ncontinue.]"` | 共用 `continue-prompt`。引用後の別の文字入力。 |
| `communications-intro` | `communications` | `0` | `"You have entered Communications Mode. The following locations are equipped with communication outlets:"` | 共用 `part1.initial.communications`。 |
| `outlet-ppcc` | `communications` | `1` | `"   PRISM Project Control Center (PPCC)"` | 共用 `part1.initial.outlets` の `PPCC`。 |
| `outlet-rcro` | `communications` | `2` | `"    Research Center Rooftop (RCRO)"` | 共用 `part1.initial.outlets` の `RCRO`。 |
| `outlet-peof` | `communications` | `3` | `"    Dr. Perelman's Office (PEOF)"` | 共用 `part1.initial.outlets` の `PEOF`。 |
| `outlet-pcaf` | `communications` | `4` | `"    PRISM Facility Cafeteria (PCAF)"` | 共用 `part1.initial.outlets` の `PCAF`。 |
| `outlet-maco` | `communications` | `5` | `"    Maintenance Core (MACO)"` | 共用 `part1.initial.outlets` の `MACO`。 |
| `outlet-wnnf` | `communications` | `6` | `"    World News Network Feed (WNNF)"` | 共用 `part1.initial.outlets` の `WNNF`。 |
| `outlet-instruction` | `communications` | `7` | `"To activate a specific outlet, submit the associated code."` | 共用 `part1.initial.outlets` の入力説明。 |
| `communications-prompt` | `communications` | `last` | `">"` | 原文。Part II の最初の通常入力。 |

## 共用文案の参照先

| 共用先 | 使用する訳文と条件 |
| --- | --- |
| `time-passes` | `時間が過ぎていく……`。既承認の待機文を、上表のそれぞれの scope で使う。 [初回 Simulation の文案](issue-49-first-simulation-copy-packet.md#exact-english-leaf--japanese-translation-table) |
| `part1.communications.peof.title` / `part1.communications.peof.description` | 既存のオフィス見出しと部屋描写。今回の対象は呼出し後の `PEOF` の二行。 [既存カタログ](../app/localization.ts) |
| `continue-prompt` | `［いずれかのキーを押して続けてください。］`。承認済みの冒頭の訳文を二つの新しい文字入力で共用する。照合は各応答の改行付き原文と live terminal ID を使う。 [既存カタログ](../app/localization.ts) |
| `part1.initial.communications` / `part1.initial.outlets` | 既存の導入文、各コードに対応する六件の訳、入力説明をそれぞれ再利用する。Part II での観測と照合した葉にだけ適用する。日本語表示でもコード六種は `lang=en`。 [既存カタログ](../app/localization.ts) |
| 通常フォームと状態 | `send`、`currentGamePrompt`、`awaitingInput`、`keyRequested`、`processing` を再利用する。コマンド、echo、コードは `lang=en`。 [既存 wrapper](../app/PrismEdition.tsx) [既存カタログ](../app/localization.ts) |

## 原文で表示する境界

| 対象 | 表示と観測の扱い |
| --- | --- |
| Grid の章見出し、mode、場所、時計、日付 | native Grid の原文（`lang=en`）。`* PART II *` は `quote` の観測根拠。ここで欠ける mode、場所、時計、日付は直前値で補完しない。通常入力への復帰時はその時点の Grid を使う。 |
| 開始前の ABORT 拒否 | `probes[0].review.steps[0]`、`line-39` の通常入力に戻る拒否。原文を表示し、審査 scope は開始しない。 |
| 早期帰還を含む審査開始通知と多数不足 | `probes[1].review.steps[1]` の `line-89` に早期帰還句を観測した。この別文は原文表示とし、上表の通常の開始通知の訳で置換しない。`probes[1].review.steps[6]` の `line-111` にある多数不足も英語で表示する。境界契約の判定と翻訳の適用は独立する。 |
| source にだけある行、未観測の割込み、催促、別の不足、未知の葉 | たとえば録画中 ABORT の別文は採択した三経路に現れない。出た行は位置と空行ごと `lang=en` で表示し、既知の行で埋めない。 [境界契約](first-review-boundary.md#審査の識別に使う原文) |
| 不明な RESTORE / 再接続、再入場、別章、入力や署名の不一致 | 境界契約に従い、新規 scope と専用操作を失効させる。受理済みの履歴は当時の scope を使い、RESTORE の履歴処理は既存の recovery に従う。 |
| 正式評価後 | 不足時は Part I の通常入力、成功時は最初の Part II 通常入力が終点。次の入力、YES/NO、再入場、後続の通知や通信先は原作の表示と操作に戻す。 |

## Main と companion の審査操作

下表の label は wrapper の文案であり、原作の応答として照合しない。
帰着前の既存表示は fixture の `sessions[n].surfaceAudit` にある `name === "return"` の項目で確認できる。
操作欄とタブの配置は現行 wrapper の構成を使う。 [既存 wrapper](../app/PrismEdition.tsx)
各 visible label をそのまま accessible name とし、英語表示は `lang=en`、日本語表示は `lang=ja` にする。
通常入力の操作区画の名前も Main と companion で共通にし、`Recording review` / `録画の審査` を見出しと accessible name に使う。
Main はコマンド欄、companion は開いている文脈タブ（初回 Simulation の Explore / 探索、帰還後の Signals / 通信）に置く。
両方の操作を同じ現在の宛先と送信可否に結び付ける。
非表示または inert の面には操作可能な複製を残さない。
各面では審査用の操作を一つずつ提示し、同じ操作への汎用ショートカットと重複させない。
原作の通常入力が有効な間は、自由入力からも英語コマンドを送れる。

| 入力 | English label / name | 日本語 label / name | 表示面と現在の入力に必要な条件 |
| --- | --- | --- | --- |
| `ABORT` | `End Simulation` | `シミュレーションを終了` | Main / companion。確認済みの初回 2041 年の安定した通常入力。補助件数を条件にしない。 |
| `WAIT FOR 5 MINUTES` | `Wait 5 minutes` | `5分待つ` | Main / companion。帰還後から評価前の有効な審査文脈で、安定した通常入力。中断や短縮は原作に従う。 |
| `PEOF` | `Connect to Dr. Perelman’s office` | `ペレルマン博士のオフィスに接続` | Main / companion。受理した呼出しと結び付いた現在の通常入力に限る。宛先を予約して送信し、次の安定入力で古い呼出しを失効させる。 |
| native Space（U+0020） | `Continue` | `続ける` | Main のみ。受理した `success` または `part-ii-quote` の未消費の live char prompt。二つの入力は別々に確認する。 |

Guided の通常入力は採択済みの操作説明を使い、表の英語コマンドを編集可能な下書きに置く。
送信は利用者が既存の Send を操作した時点で行う。
Actions は採択済みの操作説明を使い、明示操作につき一回だけ送る。
許可する送信先は両モードで同じで、古い呼出しへの Guided の支援も新しい入力に持ち越さない。
Classic は通常フォームと原作のキー入力を使う。 [操作説明の承認先](transit-copy-packet.md#main-と-companion-の専用操作)

文字入力の `Continue` は既存の `continue` の文言を使い、キーの案内は本文側の `continue-prompt` で伝える。
Guided / Actions とも、表示時の Document、世代、terminal ID、kind、段階と署名を対象に固定し、境界契約の同期送信で Space 一回を届ける。
文字入力中は通常フォームの送信、移動支援、companion の審査操作を止める。
通常の処理待ちでは送信を止め、文脈を保持する。
実際の busy 拒否、欠落、矛盾、消費済みまたは別の宛先では再送しない。
送信できる宛先を確認できない場合は原作の表示と native 操作を使えるようにする。 [文字入力の同期送信](first-review-boundary.md#二つの文字入力への同期送信)

## 動的な値と録画要項

| 値と表示面 | 扱い |
| --- | --- |
| 待機コマンドの 5 分 | ボタンの固定値であり、送る値は `WAIT FOR 5 MINUTES`。原作の時計差が示す経過だけを実測として扱う。評価時の中断では経過は未確定。待ち時間、残り回数、審査予定は表示しない。 |
| 現在地、mode、時刻と読み上げ | その入力の原作の値を使う。オフィス名は確認済みの PEOF で既存の訳語を使える。未確認の値は作らない。動的な英語値は `lang=en`。引用中に先行の場所や mode を live region で読み直さない。最初の Part II 通常入力で審査専用の告知を追加せず、既存の通常入力へ戻す。 |
| 補助件数、録画状態と完了案内 | 初回 2041 年の既承認面で `{count}/9 recorded` / `{count}/9 録画` と `{count} of 9 recorded` / `9件中{count}件を録画`、録画中と停止中の既存文案を使う。`count` は wrapper の 0–9 の値。原作の評価段落とは別に提示する。「現在も Simulation Mode にいます」の案内は初回 Simulation のための表示であり、帰還以降は表示しない。 [録画要項の承認済み文案](transit-copy-packet.md#現在地読み上げ録画要項) |
| 正式結果 | 成功と交通不足はそれぞれ実測の評価本文で伝える。自動帰還、録画の自動提出、成功の保証、完了バッジ、自動待機や自動続行を示す文案は追加しない。 |

自然採取で確認したのは三経路の原作の応答と入力である。
新しい wrapper のラベル、表示条件、読み上げと操作は R4 の検証対象とする。
R1 の制御試験は既存 wrapper の退避を確かめた別の証拠であり、文案表の根拠には使っていない。 [自然採取と制御試験の記録](first-review-runtime-evidence.md#制御ブラウザーでの構造試験)
