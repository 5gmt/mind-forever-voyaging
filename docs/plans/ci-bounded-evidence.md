# Transit後のCI保守

現在のcheckpoint（2026-12-01 JST）は通常PRの最終Fullである。[単一ケース診断とWork完了判断](./transit-runtime-diagnostic.md)でGuided desktop413.110秒 / 上限540秒、126.890秒の余裕と432秒目標達成を確認した。Solの結果監査を受け、追加O1/O2や診断反復は行わない。Actions660秒例外を再評価して維持する。最終head/baseとFastを確認後、証拠付きFullを1回実行し全10群を監査する。PRはDraft/Open、merge受入は未完了。以下は判断の履歴である。

## 範囲と受入条件

Owner依頼（2026-11-30）に基づき、Transit desktopの偏りと、失敗artifactが取得上限を超える問題を解消する。

- 95 browser cases、自然session全体、assertion、1 worker / retry 0、canonical artifactを保持する。個別timeoutは末尾のOwner承認例外（desktop Actions録画正例のみ660秒）を除き維持する。
- Transit desktopのClassic / Guidedと短い境界検証を6件、Actions /非録画を2件に分配する。全10群の列挙で欠落・重複を拒否する。
- 全群job上限35分、Playwright全体25分、browser step28分。残りを終了処理と証拠保存に充てる。hard cancelやrunner喪失時の保存は保証しない。
- 保存は手動Fullの `save_evidence=true` のみ、1日保持を継続する。索引を先に取得でき、各データartifactは256 MiB未満（payloadは192 MiB以下）にする。巨大な単一traceも分割可能とする。
- 同一内容をSHA-256とサイズで重複除去し、元の全pathとbyte列を復元する。診断資料と通常の添付は別データに収容する。失敗、欠損、異なるrun/attemptの混成を受入証拠として扱わない。
- job当たりartifact上限を超えないよう、データ9個＋索引1個まで。超過は索引に明記しjobを失敗させる。黙った切り捨てや成功扱いはしない。
- 追加のnpm依存は導入せず、既存の固定SHA upload-artifactをcomposite action内で再利用する。
- ローカルで分割・復元・破損/欠損拒否、reporter、upload失敗、workflow/policy、lint/typecheck/build/unit、実Playwright一覧を検証する。独立レビュー後の最終Fullで実upload/取得/全10群復元と時間・容量を測り、初めて運用受入とする。

## 実測起点と期待

[T3最終Full](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46299483694) は全体36分02秒、Transit desktop job33分27秒。長い4件はClassic5.8分、Guided8.8分、Actions8.3分、非録画7.2分。再分配後はHome desktop20分16秒 / Transit narrow20分17秒が次の上限となり、全体23分前後を見込む。これは並列枠が足りる場合の予測で、総runner時間は追加setup分増える。

成功時保存量は全9 ZIPで1,354,130,246 bytes。旧失敗Home ZIPは956,610,190 bytesで、512 MiBの取得制限に達した。過去ZIPの独立監査は[既存Workレビュー](https://github.com/5gmt/mind-forever-voyaging/pull/134#pullrequestreview-6104721132)に帰属する。本保守で再監査したという主張ではない。

## 非対象と次の判断

テスト削減、retry追加、個別timeoutの一律緩和（末尾のOwner承認例外を除く）、saved-game再開、trace設定変更、自動Full再開、コメント起動、古いartifact削除、アプリ変更は含めない。特にGuidedの540秒に対する余裕は分配だけでは改善しない。

新しいmilestoneごとに先行する全経路を繰り返す構造は、群を増やしても総実行時間を増やす。今回の索引にテスト別時間・file別容量を残し、群が20〜25分に近づいた時点で再配分を検討する。その後、全経路の受入と個別境界の回帰の対応表を作り、重複する経路の整理を別の設計変更として審査する。先行経路の同一session保証はその合意まで維持する。

## 実装時の検証（2026-11-30）

- Node 24.22.3 / npm 11.19.1でlint、TypeScript、buildとunit 60件、CI制御27件、actionlintを確認。CIのNode 22は自動Fastで別途確認する。
- 実Playwrightの列挙で95件を10群（10 / 9 / 44 / 7 / 3 / 8 / 3 / 6 / 2 / 3）に重複なく分配。別のbase checkoutとの比較で、全95件のtitle / projectが一致した。2件のfile移動に伴うtest ID / output path変更は意図したもの。
- Chromiumやアプリを起動しない実Playwrightの短い検証で、pass / failure / skip / expected failure / global timeoutとpath添付を確認した。通常のChromium自然経路を新たに全実行したという主張ではない。
- 600 MiB（629,145,600 bytes）の圧縮困難な単一合成ファイルを、診断用4 partsとmetadata用1 partに分割。compression-level 0相当のローカルZIPの最大は201,357,515 bytesで、復元SHA-256は元と一致した。これは輸送構造の検証で、GitHub uploadの実測ではない。
- 小さな境界値を使うCI制御試験で重複除去、単一fileの複数parts化、元path / bytes復元、欠損・破損・異なるattempt・不正path・symlink・upload失敗・上限超過・不完全caseを検証。pack / finalize CLIも実processで成功と失敗を確認した。
- Canonical SHA-256は `14e2fd1872c9487e2ca51a7975590358f5ca42a4b439abc39c60b6653511216d`。アプリ、historical source、production依存、個別timeout、trace設定を変更していない。

新方式のGitHub実行、全10群の取得・復元と独立内容監査、実所要時間、実総保存量は最終レビュー後のFullで確認する。過去の失敗traceをこの合成試験で解析したとは扱わない。

## Solレビューへの対応（2026-11-30）

[レビュー](https://github.com/5gmt/mind-forever-voyaging/pull/135#pullrequestreview-6106100356)のP2二点を対象とする。群・95件・時間枠・容量枠・保存条件・pack形式は変更しない。

- P2 #1: diagnosticに複数のexact pathを選ぶ `--path` を追加。後続caseの容量超過、他caseのupload失敗、未選択partのダウンロード欠損があっても、指定した完全なtrace / error-contextを検証付きで回収できる。指定資料の欠損は拒否し、選択path・partial状態・索引の完了状態を出力する。
- P2 #2: 完全復元で報告添付・必須metadataの存在、entry / object / partの全相互参照、重複・未参照・容量上限、集計byte数、headerとpayload領域の過不足を検証する。復元したprovenance / reportも索引と照合し、失敗後の出力を残さない。GitHub digest / CRCと内容の独立監査は別途必要。
- 修正前に5件の小さな回帰で両指摘を再現（5件ともRED）。修正後は選択復元・完全復元の境界、追加の参照/範囲/集計不整合、CLIの異常入力を検証した。CI制御34件、lint、TypeScript、diff checkが成功。600 MiB合成試験と自然Chromium経路は今回再実行せず、自動Fastの結果はPRに記録する。

この追補は実装者の修正記録であり、独立再レビューの合格や新Fullの完了を意味しない。修正headの再レビュー後に最終Fullを行う。

## 初回Fullの失敗調査と診断改善（2026-11-30）

[Solの再レビュー](https://github.com/5gmt/mind-forever-voyaging/pull/135#pullrequestreview-6106501794)はhead `5861220ad13fed17bf3ff962d7170a68caa7caa3` / base `e761b3422736fbfe700cb4ce96d130d7324f2319` をFull実行可とした。[Full #46352149210 / attempt 1](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46352149210)の実測は以下。これは失敗runの実装者調査であり、運用受入ではない。

| 項目 | 実測 |
| --- | --- |
| Browser | 94件成功、Actionsの録画経路1件が個別540秒timeout。retryなし |
| 全体 | 22分38秒。旧成功Fullの36分02秒との単純な成功性能比較は不可 |
| Transit desktop / Actions job | 14分21秒 / 20分28秒 |
| 次に長いjob | church 17分43秒、home-desktop 17分41秒 |
| 全13 jobの経過時間の和 | 9,056秒（約151分）。課金時間や無料枠残量の測定ではない |
| Artifact | 23 ZIP、計1,205,367,412 bytes、最大201,326,838 bytes |
| 失敗Actions群 | 4 payload＋index、計665,816,113 bytes。packComplete / uploadCompleteはtrue、testCompleteのみfalse |

一次原因は `actions records a complete Brownline ride (desktop)` の個別timeoutで、25分global / 28分step / 35分job上限ではない。後続finalizeの汎用 `Evidence incomplete` は、成功した分割・uploadとブラウザー不合格を区別せず表示していた。保存処理によるテスト失敗ではなく、失敗の見え方に改善余地があった。

失敗群のindexとdiagnostic 3 ZIPを実取得し、GitHub / 索引のdigestとCRCを検証。期待head / base / run / attempt / groupを別途指定して3診断fileを復元した。元traceは579,530,802 bytesで、SHA-256 `cf5b4ec9e1ca463ac57cc90046ca942b2f02e477136cf6ca584d6f660cf77c5a` と一致。分割輸送により512 MiB超のtraceを回収できた。

ただし元trace ZIP自体はcentral directoryを欠き、Playwrightログにも終了処理の30秒timeoutがある。通常のtrace全体監査はできない。ZIP local headerから完結した `test.trace` entry（7,456,036 bytes）をCRC検証付きで抽出し、25,516イベントを部分調査した。540秒到達時はKennedy Park帰還後、最終drawer確認中のclose操作で、その操作自体は約0.2秒で終わっている。単一操作の長い停滞よりも自然経路全体の累積時間が上限に接近したと考えられる。Transit本体の確認開始まで約6分12秒あり、先行milestoneの全受入を同じsessionで繰り返す構造が余裕を圧迫している。これは部分ログに基づく診断で、タイムアウト後に続いた処理を合格証拠とはしない。失敗群のacceptance payloadと他9群のpayload内容は今回監査していない。

今回の修正は診断情報に限定する。

- finalize後の実状態をログとSummaryへ出し、tests / packing / payload uploadsを区別。テスト不合格・保存失敗とも非zeroのままで、indexの失敗記録と厳密な復元条件を維持する。
- テストごとのruntime timeoutをreportに追加し、Summaryに使用率と90%以上の注意表示を追加。個別timeoutを実際に変更する短いPlaywright probeで確認する。
- 表示不足を2件の回帰でRED確認後に修正。CI制御35件、実Playwright reporter 6条件、95件の完全分配、lint / TypeScript、build / unit 60件を確認した。新headのFast結果はPRに記録する。

個別timeout、自然経路、assertion、retry、trace設定、pack形式、群、保存容量は変更しない。540秒超過そのものは未解決で、群の追加分割や同じFullの再実行を対策とはしない。次の設計対象は、先行自然sessionを保持したまま、繰り返すUI・言語・scroll監査を各milestoneの検証にどう割り当てるかである。現行の全受入保証を変更する場合は対応表とレビューを先に行う。


## Owner承認の暫定timeout判断（2026-11-30）

[Solの診断差分承認とruntime判断待ち](https://github.com/5gmt/mind-forever-voyaging/pull/135#pullrequestreview-6107260564)を受け、Workが「失敗したActions録画ケースだけ660秒、構造改善は別PR」を提示し、Ownerが本スレッドでmergeへ向けた対応を承認した。これを今回のruntime判断とする。

- 対象は `tests/e2e/transit-fieldwork-actions.spec.ts` の `actions records a complete Brownline ride (desktop)` だけ。540秒から660秒へ変更する。同じfileの非録画負例と他の全ケースは変更しない。
- 初回Fullの同群browser stepは18分22秒、jobは20分28秒。追加の本体上限は2分であり、2件の本体上限合計660＋540＝1,200秒に対しglobal 1,500秒まで300秒残る。これは終了処理やrunner速度の保証ではなく、最終Fullで確認する予算判断。global 25分 / step 28分 / job 35分は維持する。
- テスト数95件、自然session、assertion、添付、retry 0、1 worker、trace設定、保存条件・容量は保持する。今回の変更は性能改善ではなく、実測に基づく対象限定の暫定措置である。
- 見直しは次の自然経路拡張前に行う。先行milestoneごとのUI・言語・scroll監査と、自然経路・観測・録画保証の対応表を作り、重複監査を整理する設計を別PRでレビューする。その実装後、CI実測と終了処理の余裕を確認して540秒へ戻す可否を判断する。660秒へ接近・超過した場合も追加延長せず設計判断へ戻る。
- 最新head / baseのFast確認後、証拠保存付きFullを一度実行する。全10群・95件、全artifactの実size / digest / CRC、完全復元と内容を確認する。失敗runの証拠や別attemptを混ぜない。最終結果はPR本文に追記し、実行中にheadを動かさない。

この決定は暫定timeout変更と最終Full検証を進めるためのOwner承認である。検証未完了のmerge、独立レビューの代用、失敗の免除を意味しない。

## 二回目Fullと先行監査の設計チェックポイント（2026-12-01 JST）

head `1d11c83991711e6c9517279a6e5aba017490c13f` / base `e761b3422736fbfe700cb4ce96d130d7324f2319` の[Full #46394252788 / attempt 1](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46394252788)は94件成功、Guided desktopの540秒timeoutで失敗した。Actionsの2件は成功したが、このrun全体は受入不可。全体23分30秒、24 ZIP / 1,257,682,173 bytes、最大201,326,822 bytes。全13 job経過時間の和9,655秒は課金額や無料枠残量の測定ではない。

Workは全10 indexのsize/digest/CRCとidentity、95件の結果、payload receiptを照合し、失敗群のdiagnostic 4 ZIPから3原本を選択復元した。627,734,692-byte traceはhash一致したが内側ZIPが未完成で、完結した `test.trace` entryだけをCRC照合して部分解析した。Transit本体開始まで約364.586秒、540秒時点は帰着後の日本語表示確認で、累積費用が問題と考えられる。成功9群のpayload内容や全10群の完全復元は監査していない。詳細hash、artifact IDs、解析限界は[PR本文](https://github.com/5gmt/mind-forever-voyaging/pull/135)に記録した。

Ownerは同じ自然sessionを保持した先行監査分担の変更に賛成し、[Sol](https://github.com/5gmt/mind-forever-voyaging/pull/135#pullrequestreview-6119516504)は詳細対応表の作成を承認した。これにより、前節の「構造改善は別PR」という予定を、**#135内で設計レビュー→実装→差分レビューの別checkpointとして扱う**予定へ更新する。既存輸送実装の受入は維持するが、対応表レビュー前の監査削除は未承認。

- [詳細設計](./transit-prefix-audit-scope.md)はChurch/Cinema/Homeの6地点の反復reading監査に限定する。早いprefix helperは全監査を保持する。
- 委譲先は同じcontrols / viewport / cinema-on-site variantを通るHome専用6正例。Transit内の機能、実操作、raw、ID/echo、録画、進捗と日本語の状態引継ぎを残す。
- 明示scope、既定動作維持、証拠対応、短い負例、旧/新phase計測、432秒の設計目標とActions例外再評価を定義した。時間削減はまだ実測していない。
- 本checkpointは文書のみ。自然session、assertion、timeout、95件、10群、25/28/35分、packerや保存方式の実行コードは変更しない。新headでのFast成功もFull受入にはならない。

設計と後続実装の独立レビュー後に最終head/baseの証拠付きFullを行い、同一成功run/attemptの全10群・改訂coverage map・全payloadの独立監査を完了して初めてmergeを判断する。

## D1–D3実装受入と残る時間余裕（2026-12-01 JST）

[Solの実装レビュー](https://github.com/5gmt/mind-forever-voyaging/pull/135#pullrequestreview-6124902425)はhead `d8b851e028589ddd389e24b1f36ad67f360a3728` の実装を承認した。Codexのローカル測定では先行経路を約89–93秒短縮し、Guided desktopは516.411 / 517.369秒で完走した。ただし540秒に対し最小余裕22.631秒、432秒の設計目標は未達である。実装の差戻しやtimeout再延長ではなく、時間余裕の判断を別に行う。これらはCodexの報告に帰属し、Workによるローカル原本の独立監査ではない。

Workは既存の旧失敗traceを再集計し、全履歴を読むAPIの反復を確認した。次の作業は新たな監査削減の前に、同じGitHub runnerとPlaywright指定ChromiumでGuided desktopだけを1回測る[診断機構のレビュー](./transit-runtime-diagnostic.md)とする。通常PRの実行コードを変えず、一時branch、1 case、job最大20分、小さい診断artifact、Full readinessによる明示拒否を条件にする。機構は未実装・未実行。必要な場合の次候補は要求配列/ID/statusだけを取り出す観測最適化であり、R0/R1の監査委譲拡張は含めない。

Actions660秒例外、既存10群95件・時間枠・全量証拠契約は維持する。診断成功だけではFull・mergeを解禁せず、意味のある時間余裕の評価と差分レビューを経て通常の最終受入へ進む。
