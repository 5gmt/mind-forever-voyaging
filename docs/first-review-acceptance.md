# 初回 Simulation の正式評価の受入

R4 は、ケネディ公園に帰着した初回 2041 年のセッションを継続し、原作の帰還、審査通知、呼出し、評価を順に確認する。
成功経路の終点は二つの文字入力を経た Part II 最初の Communications Mode の通常入力である。
交通だけを録画しなかった経路は、原作が交通の不足を報告した Part I の通常入力で終わる。 [Issue #139](https://github.com/5gmt/mind-forever-voyaging/issues/139) [計画](plans/first-simulation-review.md)

原作の英語応答、現在と直前の入力 ID、状態欄、セッションの世代を照合して評価を受理する。
補助チェックの件数は評価判定に使わない。
承認済みの原文と段階に一致した本文だけを日本語で表示し、履歴には受理した時点の段階を保存する。
Guided は編集できる英語コマンドを用意し、Actions は明示操作ごとに一回送信する。
両方の審査操作は予約の直前に Document と native input を照合し、既存の line parser に同期して渡す。
Classic の文字入力では原作の Buffer と native input を表示し、受理済みの日本語履歴は通常入力に復帰したときに表示する。 [観測と履歴の契約](first-review-boundary.md) [承認文案](first-review-copy-packet.md)

## 経路と保存ファイル

以下のケースはすべて `chromium` project で実行する。
表の停止点は受入条件である。
実測した到達点は「個別時間と Full の判断」に記録する。
各ファイルのパスは、同じ群の `test-results/ci-test-report.json` にある `expected[].id` と `results[].id` を照合し、該当結果の `attachments[].path` から解決する。
復元時は索引に記録された実パスを保持する。

| Spec（`tests/e2e/`） | 実ケース名 | 群 | 原作の停止点 |
| --- | --- | --- | --- |
| `transit-fieldwork.spec.ts` | `classic records a complete Brownline ride (desktop)` | transit-desktop | Part II 最初の line |
| 同上 | `guided records a complete Brownline ride (desktop)` | transit-desktop | Part II 最初の line |
| `transit-fieldwork-actions.spec.ts` | `actions records a complete Brownline ride (desktop)` | transit-desktop-actions | Part II 最初の line |
| 同上 | `unrecorded Brownline ride preserves the previous eight tasks` | transit-desktop-actions | Part I の交通不足 line |
| `transit-narrow.spec.ts` | `classic records a complete Brownline ride (narrow)` | transit-narrow | Part II 最初の line |
| 同上 | `guided records a complete Brownline ride (narrow)` | transit-narrow | Part II 最初の line |
| 同上 | `actions records a complete Brownline ride (narrow)` | transit-narrow | Part II 最初の line |

| 受入条件 | 同一ケースで照合する証拠 |
| --- | --- |
| 新規の同じセッションと 136 / 135 通常入力、先行八課題と交通の録画窓 | `transit-runtime-observations.json` の最終 ID と、`first-review-runtime-observations.json` の `returnId`。先行要求列は同じ時点で固定した `transit-prefix-audit.json` と各先行 milestone の runtime 添付で照合する。 |
| 帰還 | `first-review-aborted-ja.json`、`.png`、`-accessibility.txt`。同じ ID の通常入力、原作の終了応答、現時点の Communications Mode、初回 Simulation の録画案内の消失を確認する。 |
| 通知と入室 | `first-review-runtime-observations.json` の時系列と `nativeSubmissions`。照合対象は通知二件、英語 `PEOF` の echo、オフィスの見出しと状態欄。待機回数と、原作が時計を出した通常入力間の時刻差を記録する。 |
| 成功、引用、通常入力への復帰 | `first-review-{success,quote,part-ii-line}-{ja,en,ja-return}.json`、`.png`、`-accessibility.txt`。各言語で同じ停止点を測る。要求列は二つの連続する異なる char ID とそれぞれの Space を保持する。Classic の翻訳確認時には Guided に切り替え、Classic に戻して native Space で進む。 |
| 成功時の読書と所有者 | `first-review-runtime-observations.json` の `panels`、各言語の評価冒頭、手動スクロール後の `first-review-success-reading-end-ja`。S/L/M、companion 開閉中の読書位置、同じ入力 ID、表示の所有者と inert、フォーカスを照合する。 |
| 390×844、既定の文字サイズ M | `first-review-runtime-observations.json` の `initialReaderSize` と `quoteReaderSize`、二つ目の char の原作 Grid と引用本文、二つの異なる ID に各一回の Space。引用専用の条件で、完全な見出し、その先頭断片、空白のいずれかと直前の受理済み成功を照合する。最初の Part II 通常入力まで採取する。 |
| 交通不足 | `first-review-missing-transit-{ja,en,ja-return}.json`、`.png`、`-accessibility.txt`。先行交通の補助 8/9 と、原作本文の交通一件の不足をそれぞれ確認する。このケースの最終要求は評価を受け取った WAIT である。 |

原作が時刻を出力しない幅では、ログに経過分数を補わない。
文字入力に中断された WAIT の経過も記録対象外とする。
引用の四行、帰属、文字入力案内と、交通不足評価および Part II 最初の通常入力の本文、入力案内を表示領域内で確認する。
成功評価は冒頭と、手動スクロールで読む末尾をそれぞれ採取する。
各 JSON の `reading` と `readingAfterCapture` に同じ入力での文字矩形、クリップ範囲、スクロール位置を記録し、PNG とアクセシビリティを対応づける。

## 制御ブラウザーと単体テスト

| ケース | 固定する境界 | 添付接頭辞 |
| --- | --- | --- |
| `first-review observation boundaries` | 通常の処理待ち、実 bridge の busy、同一 ID の重複と矛盾、古い呼出し、未受理の 2041 / WAIT 報告と真の応答、履歴拒否、初回資格の失効、続行不可の後の英語表示、Classic から Guided に戻した引用の可視性と言語変更中の読書位置 | `first-review-observation-boundaries`、`first-review-quote-after-classic` |
| `first-review assisted controls` | Main と companion、Guided の編集可能な下書き、Actions の一回送信、Classic、古い下書き、フォーカス中に切り替わった送信先の拒否 | `first-review-assisted-controls` |
| `first-review phase and recovery fallback` | 交通不足の言語往復と本文の可視性、RESTORE、再入場、欠落、失効後の古い報告、別章、QA 往復、Part II 通常本文の可視性、引用時の S/M/L と幅変更、raw Grid と所有とフォーカス、二つの ID に一回ずつの Space、照合不能な引用の退避 | `first-review-phase-and-recovery-fallback`、`first-review-line-viewport`、`first-review-omission-after-locale` |

上の三件は `first-review-boundaries.spec.ts` の `remaining` 群に含む。
各ケースは JSON、PNG と `-accessibility.txt` を保存する。
実ブラウザーの通常アプリと bridge を起動し、原作の opening 後に制御した DOM から v3 の応答を再現する。
前段の構造・同期送信の短い二件は `first-review-presentation.spec.ts` に保持する。
自然経路の正式評価には、同じ Release 79 のインタープリタが入力に対して出力した証拠を使う。

教会、発電所、映画、市役所、自宅、交通、初回 Simulation、Restaurant と Identity shell の回帰では、現在の Buffer、Grid、入力をテスト用 DOM に置き、bridge が実際に採った v3 報告を渡す。
過去の報告、項目の欠落、値の矛盾は個別に作り、正例の DOM 作成処理と分ける。
ネイティブの RESTART 前には元の DOM ノードを戻し、通常の入力から開幕と最初の通信モードを確認する。
個別のケース ID と結果は [PR #144](https://github.com/5gmt/mind-forever-voyaging/pull/144) に記録する。
P3 の修正後に対象 Chromium 27 件が通過し、通し実行で見つかった Identity shell の旧報告を修正して同じケースの単独再試験も通過した。
この 28 件には R2 / R4 の短い五件、QA 復帰、Restaurant Actions desktop の自然経路と制御確認を含む。

単体テストは `tests/rendered-html.test.mjs` の `first review observes canonical results independently of the auxiliary checklist`、`first review scope expires on ambiguous recovery and later phases`、`first review copy respects event and input kind`。
実測 fixture の受理結果、prefix の伸長と古い報告、失効、適用する葉と入力の種別を照合する。
レビュー後に、受理済みの成功に続く引用の Grid 許容形と、Simulation 内の新しい通常入力に対する初回資格の単体回帰を追加した。

## 先行検証と監査の分担

`codex/modern-amfv` の R3 統合時点にある 97 件の Playwright ID を保持し、三件を `remaining` に追加した。
交通の各ケースは既存の帰着時点の全 assertion と添付を完了してから、同じページ、VM、trace で評価を始める。
D1–D3 は従来どおり教会の会話と帰着、映画の鑑賞と帰着、自宅の居間と帰着の反復監査に限る。
`transit-prefix-audit.json` の各 stage が元の証拠と委譲先を指す。
評価と Transit の証拠は同じケースで取得する。 [D1–D3 の保持集合と実ファイル](plans/transit-prefix-audit-scope.md)

委譲先は同じ Full の head、base、run、attempt の Home 正例六件。
`home-fieldwork.spec.ts` と `home-narrow.spec.ts` の `{classic,guided,actions} records the complete home fieldwork ({desktop,narrow})` のうち、交通ケースと同じ幅および操作方式を解決する。
非録画交通ケースの委譲先は録画あり Actions desktop Home。
正確な対応と条件は各 prefix inventory の witness を使用する。

Release 79 の `.z4`、historical ZIL、QA story、既存 fixture、bridge の message protocol を保持する。
本番の保存データでの RESTORE、実スクリーンリーダー音声、再入場後の修復経路、Part II の探索、後年の Simulation は今回の受入対象外である。

## ローカル検証

比較 base は、R3 を統合した `a67e11aa17f41f9bf2c6fc656119377ef729085c`。
以下の初回実装の検証と時間は旧 head の記録であり、レビュー修正後の計測とは区別する。
単体三件の失敗を実装前に確認した。
Node 22 と Chromium 151.0.7922.34 で `npm run lint`、`npx tsc --noEmit`、`npm test`（67件）、短いブラウザー五件、CI 制御35件を実行した。
workflow lint と Playwright reporter の制御も通過した。
Playwright 一覧の spec、title、project、ID を比較し、base の97件と新規三件が10群に一度ずつ含まれることを確認した。
Release 79 の SHA-256 はリポジトリ、ビルド出力ともに `14e2fd1872c9487e2ca51a7975590358f5ca42a4b439abc39c60b6653511216d`。

試行時に審査操作が本文の高さを詰め、発電所の段落の最終行が表示領域からはみ出した。
Main の操作を既存のショートカット列に移し、交通支援と区別できる要素名を使った。
先行の可視性とアクセシビリティの assertion を自然経路に保持した。
短い制御試験は受理済みの char の重複、フォーカス前と途中の送信先の変更、メッセージを伴わない処理待ちと実際の busy を再現する。

## 個別時間と Full の判断

Work は、同じ世代の成功と固有の引用を照合する条件を採択した。
390 px の自然経路は既定 M のまま検証し、Grid の幅や表示設定は変更しない。
540 秒の上限と 80% 以下の設計目標を維持する。
同環境の base が 95.2% だったため、Work はローカル七件完走と 90% 未満を Full 前の条件から外した。
旧制御ケースの修正を Sol が確認し、証拠付き Full #47091690455 で runner の時間を得た。
CI の 90% 以上は注意表示とし、Work はケースと群の所要、終了処理、証拠の保存状況から余裕を判断する。 [Work の再判断](https://github.com/5gmt/mind-forever-voyaging/pull/144#pullrequestreview-6163820918) [引用の判定条件](first-review-boundary.md)

### レビュー前の実測

Node 22、指定 Chromium、開発サーバー、1 worker、retry 0、trace `retain-on-failure` で計測した。
全体は Playwright reporter の終了処理込みの秒数。
先行は開始から Home 帰着までの prefix inventory、交通は Transit の開始から帰着、審査はその直後の runtime 証拠から集計した。

| 自然ケース | 全体 / 上限 | 使用率 | 先行 | 交通 | 審査 | 終点 |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| Actions desktop 録画 | 528.300 / 540秒 | 97.8% | 301.530秒 | 187.324秒 | 39.119秒 | Part II 最初の line、通過 |
| Actions desktop 非録画 | 453.492 / 540秒 | 84.0% | 305.888秒 | 119.339秒 | 27.979秒 | Part I の交通不足 line、通過 |
| Classic desktop 録画 | 387.413 / 540秒 | 71.7% | 195.618秒 | 143.041秒 | 48.519秒 | Part II 最初の line、通過 |
| Guided desktop 録画（単独再試験） | 608.472 / 540秒 | 112.7% | 375.433秒 | 200.969秒 | 31.784秒 | Part II 最初の line を採取、テストはタイムアウト |
| Classic narrow 録画 | 280.932 / 540秒 | 52.0% | 144.650秒 | 105.873秒 | 26.327秒 | 成功評価後の引用 char、章見出し欠落 |
| Guided narrow 録画 | 434.374 / 540秒 | 80.4% | 245.384秒 | 152.798秒 | 28.799秒 | 成功評価後の引用 char、章見出し欠落 |
| Actions narrow 録画 | 388.681 / 540秒 | 72.0% | 225.110秒 | 132.566秒 | 22.989秒 | 成功評価後の引用 char、章見出し欠落 |

計測時のソースは `91e0d9446c3d1f0917a9de34f52fcf88b225b046`。
一括試行の Guided desktop は Power Station の添付コピーで `ENOSPC` が発生し、133.147秒で終了した。
別の出力ディレクトリに分けた単独再試験では、正式成功、引用、最初の Part II 通常入力、添付10組を採取した。
Playwright の結果は `timedOut` であり、到達を確認した証拠と合否は分けて記録する。

デスクトップの録画正例二件では136通常入力、23回の待機、25件の審査通常入力、二回の Space、10組の JSON、PNG、accessibility を確認した。
非録画負例では135通常入力、25件の審査通常入力、Part I の交通不足、4組の添付を確認した。
Actions の補助表示はそれぞれ9/9と8/9だった。
録画正例と非録画負例を合わせた実測は981.792秒で、群の25分上限まで518.208秒ある。
録画正例の個別上限の余裕は11.700秒であり、設計目標の使用率80%以下を超えた。
表示位置の修正前にも534.033秒、余裕5.967秒を観測した（`9adcb97073780d9926ec654aeb8d8cf5848f55bb`）。
Classic の通過と Guided のタイムアウトを合わせた実測は995.885秒で、デスクトップ群の既存四件を含まない。
Full の起動判断は、Guided のタイムアウトと Actions 録画正例の時間余裕を含めて Work に渡す。

390 px の三件は、交通帰着後に原作の成功評価と次の引用 char を観測した。
読みやすさの監査は S、L、M の順に実施し、既定の M に戻してから引用へ進んだ。
引用と帰属が原作に現れた時点で、Grid の41列目までに出力された見出しは `* PART` までだった。
Playwright の DOM 記録でも GridLine のテキストに章番号がなかった。
当時の境界契約は完全な `* PART II *` を要求し、この表示条件では原文と native input に戻った。
別の実機診断で、成功評価の文字入力までデスクトップで進み、390 px に切り替えて文字サイズを S にした場合は、47列の Grid に `* PART II *` が出た。
承認済みの日本語の引用と、最初の Communications Mode の通常入力まで確認した。
同じ手順で M にした診断では、公開された原文の引用に対して native Space を送ると、原作の Communications Mode の通常入力に進んだ。
これらの診断は表示条件と原作入力の切り分けであり、自然経路の受入には含めない。
この旧試行では最初の Part II 通常入力と引用以降の日本語表示は受入未達だった。

三つの narrow 試行は引用で止まったため、三件の計1103.987秒は途中までの合計である。
群上限に対する見積もりは、追加の引用監査と通常入力の採取を含む完走データが得られた時点で更新する。
R3 の既存 Full では Home desktop が約21分、remaining が約17分だった。
remaining に追加した三件のローカル経過は約34秒であり、異なる実行環境での参考値とする。 [R3 の Full](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46840393955)

表示位置を修正する前の Actions 正例では、最初の通常入力に達しても画像が直前の引用を表示していた。
短い制御試験で通信本文の可視率0を再現し、最初の通常入力を受理した際に表示位置を新しい本文へ進めるよう修正した。
通過したデスクトップ正例は修正後に、通信本文の末尾が画面内にあることを各言語で確認した。

### レビュー修正後の実測

Guided desktop は base `a67e11a` で交通帰着まで 513.836 秒、修正 `120f2b8` では同じ帰着点のあと審査中にタイムアウトした。
修正側の 594.837 秒は終了処理を含む。ディスクが埋まり、失敗時の trace ZIP は未完成だった。
修正側の 390×844・既定 M は Classic 275.006 秒、Guided 413.635 秒、Actions 388.878 秒で最初の Part II 通常入力まで通過した。
この三件は Sol が修正差分と実装者の記録を確認した。最終 Full の現行 head で得る証拠は独立して監査する。
比較の head / base と区間、対象回帰の結果は [PR #144](https://github.com/5gmt/mind-forever-voyaging/pull/144) に記録する。

## Full #47091690455 の画像監査

`e572fda` と base `a67e11a` の attempt 1 はブラウザーテスト 100 件と全 13 job に成功した。
独立 Sol が CI を確認し、Work が同じ実行の全 20 ZIP と 12,480 元パスを復元して内容を監査した。
Classic desktop と narrow では、Guided に切り替えた後に開幕履歴が見え、narrow の日本語復帰時には Poe の冒頭行が切れていた。
非録画 Actions desktop の不足評価は最初の日本語画像で画面下にあり、日本語に戻した画像は開幕履歴を表示していた。
Work は上記の画像を理由に受入を保留した。 [Full #47091690455](https://github.com/5gmt/mind-forever-voyaging/actions/runs/47091690455) [Sol の確認](https://github.com/5gmt/mind-forever-voyaging/pull/144#pullrequestreview-6171153691) [Work の監査と対象ファイル](https://github.com/5gmt/mind-forever-voyaging/pull/144#pullrequestreview-6171520267)

七つの自然経路の個別時間は 247.877–501.301 秒だった。
最長の録画 Actions desktop は上限 540 秒の 92.83%、最長群の Home desktop は 1,416.635 / 1,500 秒だった。
Work はこの実行の時間と終了処理を確認し、表示位置の修正後も同じ時間枠と retry 0 を適用する。 [Work の時間判断](https://github.com/5gmt/mind-forever-voyaging/pull/144#pullrequestreview-6171520267)

## 表示位置を修正した後のローカル検証

通常アプリと実 bridge を使う短い回帰で、操作方式を切り替えた引用と、日本語に戻した不足評価の可視率が 0 になることを再現した。
修正後は審査の短い五件と、Classic desktop、Classic narrow、非録画 Actions desktop の自然三件が通過した。
390×844 の既定 M では、日本語での引用の縦範囲は iframe 内の 151.4–268.9 px、クリップ範囲は 131–653 px だった。
日本語への復帰時も同じ入力の引用四行、帰属、文字入力案内を撮影前後に確認した。
最初の狭幅実行は審査の前にローカルのディスク容量が尽きたため、新しい出力先で単独実行した。
個別のケース ID、実測、証拠パスは PR に記録する。 [PR #144](https://github.com/5gmt/mind-forever-voyaging/pull/144)

## Full #47236892473 の失敗診断

`9bae092` と base `a67e11a` の attempt 1 は 95 / 100 件、6 / 10 群が成功した。
attempt 2 は失敗した四群を再実行し、remaining と transit-narrow は全件通過した。
transit-desktop の Guided と transit-desktop-actions の録画 Actions は、両実行で成功評価の日本語復帰に失敗した。
attempt 2 の他の六群は attempt 1 の結果を引き継いでおり、両 attempt とも受入は保留である。 [Full #47236892473](https://github.com/5gmt/mind-forever-voyaging/actions/runs/47236892473) [Sol の失敗調査](https://github.com/5gmt/mind-forever-voyaging/pull/144#pullrequestreview-6182634506)

復元した attempt 2 の失敗画像では、成功評価の表示面に以前の交通履歴が見えていた。
通常アプリの短い回帰で、表示位置が読書操作なしに動いた後、言語を元に戻すと評価本文の可視率が 0 になる現象を再現した。
手動の読書操作を表す入力イベントを使って意図的なスクロールを識別し、表示面の再配置だけで読書位置を固定しないよう修正した。
新しい段階や表示面では現在の入力に表示位置を合わせ、以前の表示面や描画のコールバックを無効にする。
attempt 1 の Part II の trace では、新しい通常入力と本文を表示した後も `scrollTop` が 2,086 px に留まり、末尾の指示は画面外だった。
修正後の短い回帰では、同じ引用の途中を読んでいる位置を保持し、新しい通常入力に切り替わると Part II の末尾の指示に表示位置が戻った。
可視性が不合格の場合も、撮影時の入力 ID、所有者、表示の起点、文字矩形、クリップ範囲と PNG を診断用に保存する。

狭幅 Classic では attempt 1 の第16 WAIT が `line-623` の入力欄に残った。
復元した trace で、Enter 前後の送信ボタンが無効で、約 40 ms 後に有効になったことを確認した。
raw の入力 ID は `line-623` のまま、送信記録も直前の WAIT から増えていない。
テストは native の同じ通常入力と送信ボタンの有効化を確認してから一回送る。
送信後は新しい入力 ID と原作の echo を確認する。

attempt 2 の録画 Actions は、本文の可視性を確認する 5 秒の条件で失敗した。
Playwright reporter の 448.437 秒はテスト本体と終了フックを含む。復元した `test.trace` では終了フックに 28.251 秒、worker の終了処理に約 29 ms を要した。
その直後の失敗 trace の最終保存には Playwright の project 既定値である 30 秒が別に適用される。
CI ログの二つ目のエラーはこの最終保存枠であり、自然経路の上限 540 秒は維持する。
分割された trace の payload を検証して残っているイベントを読んだが、元 trace ZIP の全体は復元済みの受入証拠に含めない。

修正後のローカル Chromium は、R2 と R4 の短い五件と狭幅 Classic の自然経路が通過した。
狭幅 Classic は 294.561 秒で完走し、23 回の WAIT と当初の 136 入力を照合した。
録画 Actions desktop は Part II の最初の通常入力と全 11 組のチェックポイントを採取したが、Playwright は自然経路の時間切れと trace 保存の時間切れを記録した。
Guided desktop は ABORT 直後に自然経路の上限に達し、終了処理でローカルのディスク容量も尽きた。
ローカルの二件は不合格として記録し、修正 head の証拠付き Full で完走と撮影を確認する。 [PR #144](https://github.com/5gmt/mind-forever-voyaging/pull/144)

## レビュー後の受入

Codex Cloud は実装とローカル検証を担当する。
表示修正後の独立 Sol の差分レビューと Fast を経て、最新 head と current base で `save_evidence=true` を指定した Full を一回実行する。
保存期間は一日。
Work が全十群の同一 attempt の index と全 payload を取得し、ZIP のサイズと digest、CRC、全量復元後の provenance と全元パス、六つの Home witness と自然経路の内容を監査する。
readiness、`behind=0`、mergeable を確認した Work が最終受入と merge を行う。
最終 head/base、CI と merge SHA、merge 後 Fast、#29 への完了報告は PR のレビュー記録に残す。 [CI 運用](ci-operation.md)
