# Transit後のCI保守

## 範囲と受入条件

Owner依頼（2026-11-30）に基づき、Transit desktopの偏りと、失敗artifactが取得上限を超える問題を解消する。

- 95 browser cases、自然session全体、assertion、個別timeout、1 worker / retry 0、canonical artifactを保持する。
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

テスト削減、retry追加、個別timeout緩和、saved-game再開、trace設定変更、自動Full再開、コメント起動、古いartifact削除、アプリ変更は含めない。特にGuidedの540秒に対する余裕は分配だけでは改善しない。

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
