# 2041年の公共交通の受入記録

T3 は、初回2041年の新規セッションで先行八課題を録画した後、大学前チューブ駅からブラウン線に乗り、ジャンクション駅に着いて降りるまでを録画し、ケネディ公園に戻る交通候補 A を実装する。
採取済みの候補 A と、承認済みの英日文案を実装の根拠とした。 [交通候補 A の実測](transit-runtime-evidence.md#候補-a-の実測) [英日文案](transit-copy-packet.md) [T3 開始記録](https://github.com/5gmt/mind-forever-voyaging/issues/129#issuecomment-7251546228)

駅・車両の識別と乗降の支援は、原作の状態欄、新しいコマンド echo、現在の入力欄、応答を照合して決める。
車内から駅名の看板が見えた時点では車内と表示し、新しい `OUT` の応答でホームへの降車を確認する。
不明な報告や採択範囲外では専用操作を出さず、承認済みの組に該当しない本文は `lang="en"` で表示する。
履歴には応答を受け取った時点の部屋を保持する。

地図の交通目的地は、初回2041年に現在地を確認できる場合に限り、地上の大学前チューブ駅入口に置く。
到着後の乗降は専用操作で支援し、Guided は編集できる英語コマンドを入力欄に入れ、Actions は一度だけ送信する。
乗車から帰着までの英日案内は、必要な箇所に折りたたんで表示する。
原作が出力する時刻や容量警告は本文と状態欄に残る。
補助の交通項目は、車内での録画開始、録画中の新しい到着と降車、ホームでの明示停止を確認してからチェックする。

## 経路と証拠の対応

| 受入条件 | 確認箇所 | Playwright の保存ファイル |
| --- | --- | --- |
| 先行八課題と111送信 | 同じ Release 79 の新規セッションで Home の全 assertion と添付を実行する。decoder の回答、方向 alias、全入力と応答を記録する。 | `home-runtime-observations.json` と、帰着までを含む `transit-runtime-observations.json` |
| 地図の入口と乗車 | 入口の表示・ラベル・座標・経路、録画の案内、現地でのみ利用できる `DOWN`、観測後の `IN`、Guided draft と Actions の単一送信を照合する。 | `transit-runtime-observations.json`、`transit-university-{1-ja,2-en,3-ja}.{json,png}` と同名の `-accessibility.txt` |
| 車内の録画、到着、降車、停止 | 発車後に非録画の1分待機を2回行い、車内で録画を開始する。次の1分待機で着駅と開扉を確認し、録画中に実際に降り、そのあと明示停止する。 | `transit-runtime-observations.json`、`transit-{onboard,onboard-arrival,junction}-{1-ja,2-en,3-ja}.{json,png}` と同名の `-accessibility.txt` |
| 非録画の帰着と補助実績 | `UP / SE / SW` の後に Kennedy Park、Simulation Mode、非録画、通常入力を確認する。Guided と Actions は9/9と補助推定の説明、Classic は同じ原作応答を確認する。 | `transit-return-{1-ja,2-en,3-ja}.{json,png}` と同名の `-accessibility.txt`。補助画面を開く場合は同じ接頭辞の `-brief` も採取する。 |
| 二つの自然負例 | 同じ先行八課題から交通だけを非録画で完走する。別の短いセッションではホームで録画して発車を目撃する。どちらも交通の項目は未達のまま。 | `transit-runtime-observations.json`（`recordTransit=false`）、`transit-skybus-unrecorded-brief.{json,png}`、`transit-station-only-runtime.json`、`transit-station-only-brief.{json,png}` と同名の `-accessibility.txt` |
| 観測と履歴・操作・録画の条件 | 同名駅と別車両、古い看板、欠落・遅延・重複、発車による乗降操作の失効、録画後付け、容量超過、履歴上限、RESTORE不明、新規・再入場・後続年・QA を制御した bridge 報告で確認する。 | `transit-controlled-{identity-history,controls-timing,recording}.{json,png}` と同名の `-accessibility.txt` |
| 本文・言語・読書とフォーカス | JA → EN → JA の本文・現在地・live status・操作名・`lang` と原作ウィンドウを照合する。車内と帰着では文字サイズと行間、追従と手動スクロール、補助パネルと地図の開閉、入力へのフォーカス、390pxでの九項目目を確認する。 | 各チェックポイントの JSON、PNG、外側と原作の accessibility snapshot。JSON と画像は同じ表示状態を参照する。 |

## 初回提出時のローカル検証

比較 base は T2 を統合した `codex/modern-amfv` の `c217b1f105db55ee66df3bc0a2b05eec9bfbfe5e`。
Release 79 の SHA-256 はリポジトリ、本番 export、ローカル配信の3箇所で `14e2fd1872c9487e2ca51a7975590358f5ca42a4b439abc39c60b6653511216d` に一致した。
`npm test` の本番ビルドと単体60件、`npm run lint`、`tsc --noEmit`、`git diff --check` は通過した。
CI 制御15件と、既存84件を含むブラウザー95件が9群に重複や欠落なく配分されることを確認した。

初回の長経路では、同じ英語見出しの訳文を照合するテストが、観測時の部屋を参照していなかった。
英日文案の原文、観測時の部屋、送信したコマンドを組み合わせて照合するよう修正した。
390px では、要項の最終行をスクロールした際に行末の縁がごくわずかに切れることがあった。
下端の余白だけでは、スクロール後に行が約0.42px切れ、行の表示比率が0.993になった。
スクロール時に最終行と下端が離れるように調整し、制御試験で比率1を確認した。
行全体が表示される既存の assertion を維持した。
初回の開発サーバーで長経路1件がテストの制限時間に達したため、静的 export を配信して再検証した。
再検証では Playwright trace を無効にし、各テストの JSON、PNG、accessibility の添付を保存した。

Chromium 151.0.7922.34 で追加した11件が通過した。
デスクトップ8件は15.5分かかった。
390px は Classic に2.8分、スクロール修正後に再検証した Guided と Actions に計7.9分かかった。
下表は先行課題を含む自然正例の実測時間である。

| 画面幅×高さ | Classic | Guided | Actions |
| --- | ---: | ---: | ---: |
| 1440×900 | 176.9秒 | 244.7秒 | 255.0秒 |
| 390×844 | 168.1秒 | 251.3秒 | 218.6秒 |

正例6件は各136送信で、先行111送信、ホームの1分待機11回、車内の1分待機4回を確認した。
車内待機には発車を観測した回、発車後の非録画2回、録画中の到着1回が含まれる。
6件とも非録画の通常入力で公園に帰着し、Guided と Actions の4件では補助9/9を確認した。
非録画で乗車した負例は135送信・214.6秒で補助8/9だった。
ホーム録画の負例は18送信・7.4秒で、発車を見たあとに明示停止しても交通の項目は未達だった。
制御試験では、identity/history、controls/timing、recording の報告をそれぞれ27件、42件、96件保存した。

新規の証拠113組について、JSON・PNG・accessibility の対応と、自然経路の入力 ID の連続性、先行課題の送信、最終状態を出力ファイルで照合した。
先行課題の添付を含むローカル成功ケースの保存量は約400 MB（圧縮前）だった。

## 通常レビュー後の再検証

地下の位置を確定できない報告では、推測による方角、移動操作、地図経路を表示しない。
地上の部屋の見出しと新しい状態欄が一致すると、地上の移動案内を再開する。
相反する応答が同じ入力 ID で届いたときは、受理済みの応答と観測時の部屋を保持する。
車内で録画を続けていることを確認できる間は、新しい到着まで録画の判定を継続する。 [Sol の通常レビュー](https://github.com/5gmt/mind-forever-voyaging/pull/134#pullrequestreview-6102561473)

修正前の本番 export で3件の制御試験が指摘どおり失敗することを確認した。
修正後は3件とも通過し、報告を identity/history 32件、controls/timing 59件、recording 117件保存した。
ホーム録画の18送信の負例も通過し、4件を計46.0秒で再実行した。
JSON、PNG、アクセシビリティ記録の対応を出力ファイルで照合した。

Chromium 151.0.7922.34 の自然経路では、デスクトップの Guided が266.4秒、390px の Actions が231.5秒で、先行111送信を含む各136送信を完走した。
どちらも録画を停止した状態で公園に帰着し、補助9/9を確認した。
デスクトップの非録画経路は135送信・188.4秒で補助8/9を維持した。
自然経路の入力 ID、最終状態、43組の添付を再照合した。
本番ビルド、単体60件、型検査、lint、CI 制御15件、95件の配分、原作のチェックサムも再確認した。

## 初回 Full CI の障害と再検証

初回 Full の attempt 1 は、head `9b6eaeb44dbc97da019383672adb2bb1dbfc9e88`、base `c217b1f105db55ee66df3bc0a2b05eec9bfbfe5e` で実行した。
`home-desktop` は7件成功・1件失敗、`transit-desktop` は35分のジョブ上限で打ち切られた。 [Full CI #46256992303](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46256992303)

### Home Actions の本文

失敗した Home Actions は5.4分で、居間の `RECORD` 応答を確認する箇所で停止した。
同じターンで Jill が本を取りソファで読み始める一文が出て、DOM は原文と `lang="en"` を返していた。
この一文は原作の時刻に応じた割込みで、承認済みの訳文は居間の `LOOK` に適用される。
テストの期待値が原文だけをキーにしていたため、録画開始時にも日本語を要求していた。 [ジョブログ](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46256992303/job/141328322823) [英日文案](home-copy-packet.md) [原作の割込み](../source/interrupts.zil)

文案の原文・観測時の部屋・実際のコマンドから期待値を引き、本文と `lang` の両方を引き続き検証する。
既存の単体テストと Home の履歴制御試験で、同じ原文を伴う `RECORD` と `LOOK` を比較した。
制御試験では前者の英語と後者の日本語を照合した。
修正後の Home Actions の自然経路はローカルの静的 export で215.7秒、111送信で公園に帰着し、補助8/9を確認した。

失敗ジョブは artifact #15309431649（956,610,190 bytes）を保存した。
GitHub コネクタの512 MiB上限と実行環境の直接接続制限により、ZIP 内の失敗 trace は未確認。
原因の特定にはジョブログの呼び出し位置・DOM 出力、文案、単体テストと制御試験による再現を用いた。 [home-desktop の artifact](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46256992303/artifacts/15309431649)

### Transit Guided の実行時間

同じ Full の `transit-desktop` では、Classic が5.9分で成功し、Guided が9.8分と記録されて失敗した。
Actions は8.7分、非録画経路は7.7分で成功した。
Playwright が失敗の詳細を出力する前にジョブの35分上限に達し、`transit-desktop` の artifact は作成されなかった。
Playwright の表示時間には後処理も含まれるため、9.8分の表示だけでは Guided の失敗箇所を確定できない。 [ジョブログ](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46256992303/job/141328322811)

修正前のローカル単独実行は開発サーバーと失敗時 trace 保存を使用し、先行111送信から録画中の Junction 到着まで進んだ。
到着時の3回目の言語チェックポイントで、テストの540秒上限とローカルのディスク枯渇（`ENOSPC`）を記録した。
この実行ではローカルのディスク枯渇と時間超過が重なった。

空き容量のある別領域で、修正後の Guided だけを開発サーバーと同じ trace 設定で再実行した。
現行の540秒上限で通過し、Playwright の表示は8.8分、保存した観測の開始から終了までは523.8秒だった。
先行111送信を含む136送信で公園に帰着し、補助9/9と18組のチェックポイントを確認した。
この単独実行は Node.js 24.19.0 を使用した。初回 Full の Node.js は22.23.5だった。

承認に従い `transit-desktop` のジョブ上限を45分とし、他の8群は35分とした。
個別テストは既存の上限、再試行0回、既存の証拠保存条件で実行する。
本番ビルド、単体60件、CI 制御16件、ブラウザー95件の配分、lint、型検査、原作のチェックサムを確認した。

## 最終 CI と独立監査

独立 Sol の通常レビュー後、最終 head と base を指定して手動 Full を実行する。
`save_evidence=true` で起動する前に、保存容量と1日以内の Work の監査予定を確認する。
Readiness は同一 run・attempt の全9群の成功を要求する。
Full の群別時間と全体時間、ZIP の容量と失効時刻、Work による受入・監査は PR のレビュー記録に残す。 [CI 運用](ci-operation.md)

| 群 | 件数 | 保存名 |
| --- | ---: | --- |
| `church` | 10 | `playwright-church-<runId>-<runAttempt>` |
| `power` | 9 | `playwright-power-<runId>-<runAttempt>` |
| `remaining` | 44 | `playwright-remaining-<runId>-<runAttempt>` |
| `cinema-desktop` | 7 | `playwright-cinema-desktop-<runId>-<runAttempt>` |
| `cinema-narrow` | 3 | `playwright-cinema-narrow-<runId>-<runAttempt>` |
| `home-desktop` | 8 | `playwright-home-desktop-<runId>-<runAttempt>` |
| `home-narrow` | 3 | `playwright-home-narrow-<runId>-<runAttempt>` |
| `transit-desktop` | 8 | `playwright-transit-desktop-<runId>-<runAttempt>` |
| `transit-narrow` | 3 | `playwright-transit-narrow-<runId>-<runAttempt>` |

各 ZIP のサイズ、digest、CRC と、`ci-provenance.json` の head、base、run ID、attempt、group を照合する。
交通の添付はこの文書の対応表、既存の添付は各課題の受入記録を参照する。 [自宅訪問の受入記録](home-fieldwork-acceptance.md)

## 受入範囲

9/9 はリーダーが原作の応答から推定した補助実績であり、受入は公園で通常入力に戻るところまでを対象とする。
原作の正式九課題評価、Simulation Mode からの帰還、実 saved-game RESTORE、実スクリーンリーダー音声、全路線、後続年の自然完走、本番配備は未検証。
390px の原作ウィンドウでは時計と日付が出力されないため未観測とする。
