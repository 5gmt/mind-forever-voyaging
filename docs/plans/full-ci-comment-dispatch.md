# Full CI コメント起動の段階導入計画（#158 / C1）

作成日: 2026-12-10  
親 Issue: [#158](https://github.com/5gmt/mind-forever-voyaging/issues/158)  
設計基準: `codex/modern-amfv` / `99cc6eb86caba9ffbf5a74013ceb47b5175318e4`

この文書は Issue #158 で採択した **C1** の範囲、保証の限界、段階的な実装順（C1-1〜C1-4）と受入条件を記録する。設計計画であり、状態 branch の初期化、実サービス試験、正式 Full 起動、コメント起動経路の有効化を事前承認するものではない。

## 1. 採択範囲（C1）と現在の状態

既存レビューに exact PR / head / base / mode を示す機械可読な実行承認欄を追加し、別の調整担当による PR コメントを合図として、default branch 上の起動制御（controller）が照合・一回限りの承認消費を経て正式 Full（`save_evidence=false` 固定）を `workflow_dispatch` で起動する **C1** を採択する。

- コメント単独では承認にならない。承認契約と原子的消費を省いた単純な slash command、自然文の自動承認解釈は採択しない。
- **現在の状態（C1-1/C1-2/C1-3 統合済み・C1-4A0 準備中・未有効化）**: [PR #159](https://github.com/5gmt/mind-forever-voyaging/pull/159)（C1-1、merge `7632f8e94564eca70bbb7feac4b6b02f1f27c6df`）および [PR #160](https://github.com/5gmt/mind-forever-voyaging/pull/160)（C1-2/C1-3、merge `15bf3f1825eb37fb1ea1030e131a26aeb5cf96fd`、最終手動 Full [#48726702144](https://github.com/5gmt/mind-forever-voyaging/actions/runs/48726702144) / attempt 1、merge 後 Fast [#48731123972](https://github.com/5gmt/mind-forever-voyaging/actions/runs/48731123972)）を統合済みである。C1-4A0（準備 PR）では既存 controller・本番 policy・正式 Full を変更せず、隔離 3 分 API/CAS probe（`.github/workflows/ci-dispatch-probe.yml`・`scripts/ci-dispatch/probe.mjs`・`tests/ci/dispatch-probe.test.mjs`）と C1-4 運用手順を追加する。**本番状態 branch（`ci-dispatch-state`）は未初期化・受付状態は未有効化**であり、実 `GITHUB_TOKEN` 権限・実 ref CAS・実イベント拒否・本番初期化（C1-4A1）および通常 PR 1 件の限定 pilot（C1-4B）はいずれも未実測・個別承認待ちである。

### 全段階共通の固定条件

- 対象は同一リポジトリ、open かつ mergeable が確認済み、固定 target（`codex/modern-amfv`）、base を包含した head、既存分類が Full の通常 PR に限定する。
- mode は `full-no-evidence-v1` 一つのみとし、controller が `save_evidence=false` を組み立てる。証拠監査（ZIP 取得・復元）が必要な PR は初回から手動で `save_evidence=true` を選ぶ。
- 初期の自動対象から CI 制御に関わる変更を除外する。既定の除外集合は `.github/**`、`scripts/**`、`tests/ci/**`、`package.json`、`package-lock.json`、`.npmrc`、`playwright.config.*`、`next.config.*`、`eslint.config.*`、`tsconfig*.json` とする。追加・変更・削除・rename 前後を漏れなく検査し、symlink・submodule・取得上限/欠落などで比較の完全性を確認できない場合も自動起動しない。除外集合の縮小は別途レビューする。
- 自動追試、自動 merge、進行中 run の自動 cancel、外部 DB、署名基盤、長期資格情報の新規保存、任意 workflow / ref / input の指定、予約の時限自動解除は実装しない。
- controller の workflow / script / policy と共通モジュールは同一の審査済み default-branch commit のものを使い、PR のコード・依存・action・artifact・cache を権限付き controller で実行・利用しない。
- 認可・比較・台帳に不明点がある場合は停止する（fail-closed）。

## 2. 競合設定と linter 方針（2026-12-10 設計判断）

2026-12-10 の着手前確認で、GitHub Actions 公式仕様の `concurrency.queue: max`（最大 100 pending、満杯時は追加 run を cancel、`cancel-in-progress: true` と併用不可）と、`scripts/lint-workflows.sh` が固定している公式 `rhysd/actionlint` の対応状況を検証した。その結果、公式 `rhysd/actionlint` の最新リリースは `v1.7.12`（2026-03-30）であり、`concurrency.queue` 対応（[rhysd/actionlint#654](https://github.com/rhysd/actionlint/pull/654) / [#657](https://github.com/rhysd/actionlint/issues/657)）は未マージ・未リリースだった。

C1 の初期 profile はリポジトリ全体で自動 Full 一件までであり、複数 pending を保持する予約システムを必要としないため、以下の設計判断を採択する。

- **C1-1（`ci.yml`）**: 既存 group（`${{ github.workflow }}-${{ github.ref }}`）を維持し、`cancel-in-progress: false` のみを設定する。`queue` は既定値（`single`: 進行中 1 件 + pending 最大 1 件）を使用する。`ci-fast.yml` の更新追従用 `cancel-in-progress: true` は変更しない。
- **C1-3（controller workflow）**: 正式 Full とは別の repository 固定 concurrency group とし、対象 job（`dispatch-full`）へ同様に `cancel-in-progress: false` のみ・`queue` 既定値（`single`）を使用する。
- **workflow linter**: 公式 `rhysd/actionlint` の checksum 固定（`scripts/lint-workflows.sh`）を維持する。`actionlint` の ignore 追加、第三者 fork への切替、独自 YAML validator の追加は今回は行わない。将来の `queue: max` 採用は公式 upstream の対応後に別途判断する。
- **残る挙動と区別**:
  - 同じ新設定（`cancel-in-progress: false`）を持つ run 同士では、後続 run によって進行中 run が自動 cancel されない。一方、旧設定（`cancel-in-progress: true`）の run と混在する間はこの抑止を保証できない。
  - `queue` が既定値（`single`）であるため、進行中 1 件に加えて pending 1 件が待機している状態へさらに後続 run が入ると、既存の pending 1 件が cancel・置換される挙動が残る（single pending の置換挙動は公式仕様に依拠し、実測済みとは扱わない）。
  - C1-3 の controller では、**承認消費前に pending 置換等で cancel された場合**と、**承認消費後・dispatch 応答不明の場合**を区別する。永続台帳で未消費を確認できない場合は再要求を許さない。
- 永続台帳（独立 data-only branch 上の versioned JSON）、単一非 force fast-forward ref 更新による原子的消費、at-most-once の送信許可、応答不明時の停止規則は維持する。

## 3. 保証の限界（技術保証と運用保証の境界）

この機構は協調的な担当者間の誤操作を減らすためのものであり、**人間と自動実行主体の技術的識別、独立レビューの真正性、悪意ある権限保持者による迂回防止は保証しない**。実行権限保持者は直接 `workflow_dispatch` を起動でき、管理権限保持者は制御定義・台帳・設定を変更できる。

| #158 の要求 | C1 で機械的に確認・制御する範囲 | 運用に残す範囲・保証しない部分 |
| --- | --- | --- |
| 事前承認 | 固定 schema、review ID / body digest、policy digest、exact tuple、期限、取消の照合 | 委譲の妥当性、担当役割の分離、独立レビューの真正性 |
| コメントは合図のみ | 起動コメント単独では承認不足として拒否（全文完全一致 created event のみ） | 権限保持者自身による承認記録の作成や直接 API 呼出しは防がない |
| 一回限り起動 | 台帳経由の競合消費、確定した単一 invocation からの最大 1 回 POST、再配送・rerun 拒否 | 消費後・送信前の停止で 0 回になることを許容。全経路の exactly-once は保証しない |
| head / base 更新時は起動しない | 消費前・POST 前の再照合、既存 Full の開始・終了 ref guard、readiness を維持 | 照合直後と branch 指定 dispatch の間の TOCTOU は承認から終了までの ref 凍結運用で抑える |
| 重複要求・手動との競合 | 見える非終端 run と未解決予約の拒否、新設定同士の進行中非キャンセル | 台帳に参加しない手動起動との競合、pending 1 件置換、旧設定 run 混在、直接 cancel は技術的に封鎖しない |
| 応答不明・controller キャンセル | 自動再送しない、有界 GET 照合、消費・予約の維持。消費前 cancel と消費後不明を区別し、未消費未確認では再要求不可 | 候補 run の帰属判断と予約解除は復旧担当の個別判断として記録 |
| 未審査コードの分離 | controller は審査済み default-branch コードのみ実行し、強い token を Full へ渡さない | branch dispatch の TOCTOU は残る。事後 cancel を実行防止とは呼ばない |
| 正式 Full 受入 | 既存 workflow / readiness / 全 13 jobs・10 群条件を維持 | CI 成功後の独立レビュー、必要な証拠監査、merge 判断は別途 |

「強い権限保持者が迂回できない」「承認者が人間だと技術的に分かる」「全経路で exactly-once」といった表現は使用しない。

## 4. 既存 Full CI の維持条件

以下は C1 の全段階を通じて変更しない。

- `.github/workflows/ci.yml` の `workflow_dispatch` 入口、入力（`head_sha`、`base_sha`、`save_evidence`）、`run-name`（`Full CI <head> / <base>`）、`permissions: contents: read`、開始・終了 ref 検査。
- 同一 run / attempt の全 13 jobs（`changes`、`verify`、`browser-e2e` 10 群、`ci-gate`）、完全 inventory、1 worker / retry なし、失敗・cancel・欠落・予期しない skip・mixed attempt・最新失敗から旧成功への fallback 拒否。
- `scripts/ci-readiness.mjs` の受入ロジック、35 分 job / 25 分 Playwright / 28 分 browser step の時間上限、既存 assertion、証拠保存方式（`save_evidence`）。
- controller は別 workflow とし、正式 Full の job 集合へ加えない。コード統合、コメント起点の dispatch 成功、正式 Full 合格、レビュー・merge 承認はそれぞれ別判定とする。

## 5. 段階分割・依存関係・提出単位（C1-1〜C1-4）

C1-1〜C1-3（PR #159・PR #160）の統合後、C1-4 は **C1-4A0（隔離 probe と手順の準備 PR）→ C1-4A1（実イベント拒否・隔離 probe・本番 disabled 初期化）→ C1-4B（通常 PR 1 件の限定 pilot と履歴保持 closeout）** の順に進める。最初の pilot 終了後は disabled へ戻し、常時有効化・対象拡大は別判断とする。

| 段階 | 成果 | 提出単位 | 依存・ゲート | 正式 Full の扱い |
| --- | --- | --- | --- | --- |
| C1-1 | `ci.yml` の `cancel-in-progress: false`（既定 `queue`）、workflow 方針試験、計画・運用・状況文書同期 | [PR #159](https://github.com/5gmt/mind-forever-voyaging/pull/159)（統合済み） | なし。公式 `actionlint` 維持 | 統合済み |
| C1-2 / C1-3 | 委譲 policy、承認/コメント parser、不変 diff/mode 検証、双方向閉包台帳、bare Git 競合・障害注入、default-branch controller workflow（無効既定）と信頼境界試験 | [PR #160](https://github.com/5gmt/mind-forever-voyaging/pull/160)（統合済み、無効状態） | C1-2 中間ゲート通過・独立統合レビュー・手動 Full [#48726702144](https://github.com/5gmt/mind-forever-voyaging/actions/runs/48726702144) | 統合済み（手動 Full 受入） |
| C1-4A0 | 隔離 3 分 API/CAS probe（`.github/workflows/ci-dispatch-probe.yml`・`scripts/ci-dispatch/probe.mjs`・`tests/ci/dispatch-probe.test.mjs`）、禁止境界試験、初期化/限定 enable/履歴保持 closeout 運用手順同期 | 準備 PR（CI 制御変更） | PR #160 統合済み。既存 controller・本番 policy・正式 Full は未変更 | CI 制御変更のため準備 PR の最終 head/base に対し独立レビュー後に手動 Full 1 回 |
| C1-4A1 | 未初期化・disabled の実イベント拒否確認（非 `GITHUB_TOKEN` 資格情報でコメント投稿）、隔離 probe 1 回実行、本番 `ci-dispatch-state` の disabled 初期化と独立確認 | パケット A（個別実行承認） | C1-4A0 統合済み、対象 source/policy/fixture 不在確定 | 正式 Full 0 件（3 短期 job のみ） |
| C1-4B | 除外パスを含まない通常 PR 1 件に対する exact 5 項目 `pilotRestriction` 限定 enable、1 回起動・終端後再投稿負例（追加 dispatch=0）・正式 Full 受入・履歴保持 disabled closeout と受入文書 PR | パケット B（個別実行承認）+ 受入文書 PR | C1-4A1 受入済み、適切な通常 PR の選定 | 当該通常 PR 本来の最終 Full 1 回に相乗り（純粋な Docs 受入文書 PR には追加 Full 不要） |

状態記録は、C1-3 統合完了時に「実装済み・未有効化」、C1-4A1/B の全完了条件が揃った時点で「初期 profile の運用受入済み（受付停止中）」とする。C1-4 の完了条件がすべて揃うまで #158 を運用完了として close しない。

## 6. F1 (#151) / S1 (#152) との関係

- [F1 (#151)](https://github.com/5gmt/mind-forever-voyaging/issues/151)（正式 Full の失敗証拠）と [S1 (#152)](https://github.com/5gmt/mind-forever-voyaging/issues/152)（setup 信頼性）は C1 の技術的前提ではなく並行設計できる。
- C1 初期 profile は CI 制御変更を除外するため、F1 / S1 の実装 PR 自身の Full は引き続き手動経路を使用する。
- 本件は browser 実行時間、setup 遅延、trace 生成量を改善するものではなく、起動時の操作待ちや重複送信・進行中キャンセルの防止を対象とする。
