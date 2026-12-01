# 初回 Simulation の正式評価の実測

Release 79 の本番静的書き出しを Chromium で開き、同じ VM の初回 2041 年から正式評価までを採取した。
[採取スクリプト](../scripts/capture-first-review-runtime.mjs) が受け取った [fixture](../tests/fixtures/parchment-first-review-runtime-observed.json) の証拠を、[文字入力と履歴の契約](first-review-boundary.md) に渡す。

## 採取条件

計画の merge `a575a92412b3da5209b0e07775011f8f80bd55fb` から作業を開始した。
Chromium `151.0.7922.34` を 1440×900 で実行し、各自然経路と短い probe に新しいブラウザーコンテキストを使った。
採取 ID は `a89d7b2f-1067-420e-b1aa-eaa45ac7c0a1`、採取時刻は 2026-12-02 05:31:42–05:33:59 JST である。
開始時の Space、decoder の実値、先行 111 入力、交通経路、審査へ送った line request を同じセッションに記録した。
途中 save、QA、別のセッションからの録画の移植は使っていない。

- フォーム正例は Classic と通常フォームを使った。UI 併用正例は decoder button、Home の地図からの Guided draft と明示 Send、既存の録画ボタン、フォームを使った。
- 交通区間は [採択済みの Transit 採取](transit-runtime-evidence.md) の候補 A を通した。二件とも 136 line submissions で非録画の Kennedy Park に帰着した。
- 不足例も同じ先行 111 入力を使った。車内の `RECORD` を `WAIT FOR 1 MINUTE` に置き換え、`RECORD OFF` を省いた。135 line submissions で帰着した。
- 正式結果は審査の raw English から採った。待機は一次通知の出現に従い、原作の時計や補助チェックリストを成功判定に与えていない。

[historical source](../source/prism.zil) の `I-MESSAGE-D/E` と `I-FIRST-SIMULATION-RESULT` は待機、呼出し、評価の候補を読むために参照した。
`V-ABORT`、`JIGS-UP`、`V-WAIT` は [verbs.zil](../source/verbs.zil)、`CONTINUE` は [globals.zil](../source/globals.zil) にある。
以下の英語行、入力 ID、時間は Release 79 のブラウザー採取に基づく。

## 入力数と時間

| セッション | 帰着までの通常入力 | 帰着まで / 審査 | 審査の待機と入力 | 正式結果 |
| --- | ---: | --- | --- | --- |
| フォーム正例 | 136 | 28.777 秒 / 7.054 秒 | WAIT 23 回、要求 115 分、時計差 109 分と中断 1 回。通常 25 入力と Space 2 回 | 成功、Part II の最初の通常入力 |
| UI 併用正例 | 136 | 38.610 秒 / 8.232 秒 | WAIT 23 回、要求 115 分、時計差 109 分と中断 1 回。通常 25 入力と Space 2 回 | 成功、Part II の最初の通常入力 |
| 交通のみ非録画、UI 併用 | 135 | 36.738 秒 / 11.254 秒 | WAIT 23 回、要求 115 分、時計差 107 分。通常 25 入力 | 交通録画一件の不足、Part I の通常入力 |

decoder の値は表の順に `83`、`13`、`70` だった。
補助表示は UI 併用正例で `9/9 recorded`、不足例で `8/9 recorded` だった。

区間時間は起動から Kennedy Park までと、帰着後の観測開始から審査終点までを別々に計った。
headless Chromium と静的書き出しで計った時間であり、R4 の Actions 個別 540 秒の可否は CI と同じ条件で判定する。
審査 WAIT は `WAIT FOR 5 MINUTES` に固定し、上限を 30 回と要求合計 150 分にした。
呼出しの次の入力で `PEOF` を送った。
`PEOF` の時点では通常入力が残り、その後の WAIT で結果が出た。

## 証拠の位置

添字は 0 始まりである。
各段階の英語全文、空行、行 ID、runs は `sessions[n].review.steps[i].response` にある。
`echo` は当該 line request の echo を持つ。
観測は bridge の英語と、同じ live input の `.GridLine`、BufferWindow、textarea の情報を持つ。
通常入力が続く区間は当該ターンの行に絞り、char に入る前後の bridge v3 presentation は rolling prefix も保存した。

| R3 に渡す箇所 | fixture の位置 |
| --- | --- |
| 帰還 | `review.steps[0]`。ABORT、終了表示、Communications の通常入力 |
| 審査開始、呼出し | `review.events` の `review-started` と `invited` の `step`。通知の行全体を参照 |
| PEOF | `request.value === "PEOF"` の応答。直後に残った場所、通常入力、時間も参照 |
| 成功評価 | `review.events` の `success`。WAIT echo、通常の待機文、Perelman の登場、評価の三段落、prompt |
| Part II の引用 | `review.events` の `part-ii-quote`。Poe の四行、帰属、空行、prompt。章見出しは同じ ID の `observation.statusText` |
| Part II の最初の通常入力 | 成功例の `review.steps.at(-1)`。Communications の本文と六つの outlet、末尾の通常 prompt |
| 交通録画の不足 | `sessions[2].review.events` の `one-omission`。不足項目と追加録画の依頼 |
| 開始前 ABORT、録画なし | `probes[0]` の `ERROR: Not currently simulating.` と、`probes[1]` の多数不足。別々の新規セッションで、どちらも通常入力で停止 |

不足例では `Riding some form of public transportation.` と追加録画の依頼が続いた。
欠けた録画だけを報告する原作の評価を保存し、YES/NO に回答せず止めた。
多数不足の短い probe は decoder 送信後の初回 2041 年で、録画せず直ちに ABORT した。
審査開始の早期帰還句と、評価の九項目を原作から採った。

## 文字入力とウィンドウ

| セッション | 評価を出した WAIT の元 ID | 成功 char | 引用 char | Part II の通常入力 |
| --- | --- | --- | --- | --- |
| フォーム正例 | `line-663` | `line-679` | `line-698` | `line-708` |
| UI 併用正例 | `line-661` | `line-676` | `line-694` | `line-704` |

最初の char は WAIT の echo と同じ Buffer に現れた。
原作時計は直前の通常入力と同じ 2031 年 3 月 17 日 5:35am を表示した。
`Time passes...` は出たが、WAIT の実消費分数はこの時点で確定できない。
fixture の `review.waits` は該当入力の `observedClockMinutes` を `null`、`continuedIntoCharacterInput` を `true` として記録する。

成功 char に native Space を一回送ると、Parchment は Buffer の子行を消去し、Grid を Part II の見出しへ変えた。
引用 char では Grid に場所、mode、時計、日付が出なかった。
次の native Space で Buffer の引用行が消え、Grid の章行が除かれ、Communications の通常 status と `>` に戻った。
終点の原作時計は両正例とも同日 4:56pm だった。
二つの遷移で GridWindow、BufferWindow と host のノードは同じままだった。
ノード ID と行の削除、追加は `observation.live` にある。

二つの char は同じ textarea を使った。
どちらも `maxLength=1`、入力クラス `Input` で、terminal BufferLine の ID は別だった。
trusted な Space の記録が各一回あり、どちらも英語 parser echo や親から player への追加 line request は生じなかった。
最初の Part II 通常入力ではコマンドを送っていない。

## 制御ブラウザーでの構造試験

自然採取とは別の起動で、既存の Option 2a の host と Option 2b の行構造を確認した。
日本語の冒頭に `blockquote`、William Marsden の `cite`、prompt、空行があり、native Grid の Part I を表示した。
通常の LOOK でコマンドとリストを表示し、localized host が live BufferWindow の内側で canonical Buffer の accessibility を切り替えた。

同じ LOOK の VM を止めたまま、取得済みの二つの char report を iframe から wrapper へ送った。
各 report の初回、重複、presentation 欠落の三条件で canonical 表示へ戻り、通常フォームは出なかった。
LOOK の実 report を再送すると既存の日本語履歴が一回だけ復帰した。
制御側の実入力 ID は `line-46` で、再送した char の ID は `line-679` と `line-698` だった。
親から player への要求列は開始時の Space と `LOOK` の二件だった。
全条件で実 VM の入力 ID、原文、Grid、親から player への要求列を比較し、変化が無いことを確認した。
この試験は既存 wrapper の fallback を確認するもので、新しい char 専用 projection や UI 継続の検証は R2 が行う。

## 再現と失敗の保存

```bash
npm ci
npx playwright install chromium
npm run build
python3 -m http.server 3100 --bind 127.0.0.1 --directory out

# 別端末から、まだ作成していない出力パスを指定する。
node scripts/capture-first-review-runtime.mjs \
  --output /tmp/first-review-observed.json \
  --failure-output /tmp/first-review-failure.json
node scripts/capture-first-review-runtime.mjs \
  --controlled-input /tmp/first-review-observed.json \
  --output /tmp/first-review-controlled.json \
  --failure-output /tmp/first-review-controlled-failure.json
```

採取中は毎回の要求前と審査応答後に、その実行専用のディレクトリで `partial.json` を更新する。
失敗時は pending request、直近の bridge report、停止理由を保存し、既存ファイルへの上書きを拒否する。
正式不足で止まった場合と捕捉側の失敗は `review.result` とエラーで識別できる。
初回採取は最初の成功 char に達したところで、捕捉側が prompt の改行を照合できず停止した。
次の採取はフォームで完走し、UI 併用で旧 Transit 地図ラベルを待って停止した。
地図ラベル修正後の試行は UI 併用の帰着まで進んだが、追加した補助表示の確認が旧 drawer tab の待機で止まった。
各試行の途中 JSON を保存し、補助表示を既存の地図ボタンで確認するよう修正した。
最終採取は各経路を新規コンテキストで最初から実行した。

原作の SHA-256 は `14e2fd1872c9487e2ca51a7975590358f5ca42a4b439abc39c60b6653511216d` である。
採取スクリプトはリポジトリの原作と配信中の原作を照合する。
元の Transit の観測 fixture、候補 A の途中 fixture、旧経路の失敗 fixture は編集していない。

## 検証

追加した単体テスト二件は、実測 fixture を置く前に両方が RED になり、最終採取の fixture で GREEN になった。
`retains first review success and missing-transit evidence` は先行コマンド列、入力 ID の接続、審査の要求と不足を照合する。
`preserves both first review character-input boundaries` は WAIT echo、Space、二つの char、Buffer の clear と通常入力への復帰を照合する。

既存の Transit 採取コマンドも新規コンテキストで実行した。
136 入力の正例二件と従来の短い probe 二件が完走した。
