# CI 失敗診断・対象再検証のコスト削減スパイク報告（Issue #145）

- **起点 branch / SHA**: `codex/modern-amfv` / `a67e11aa17f41f9bf2c6fc656119377ef729085c`（着手時 `origin/codex/modern-amfv` 一致確認済み）
- **作業 branch**: `spike/ci-diagnostic-efficiency`
- **担当・環境**: `Antigravity / Gemini Neon`（R4 担当の Codex Cloud、通常レビューの Chat-mode Sol、最終受入の Astra / ChatGPT Work と独立）
- **対象 Issue**: `#145`（本文書・試作は独立 Draft PR であり、`Closes` / `Fixes` ではなく `Refs #145` とし、Issue は自動 close しない）

## 0. 並行作業と不変保証

本スパイクは以下の境界を厳守し、既存のファイルおよび進行中の R4（PR #144）に一切の変更を加えていない。

- `public/amfv-r79-s851122.z4` の SHA-256 は `14e2fd1872c9487e2ca51a7975590358f5ca42a4b439abc39c60b6653511216d` のまま不変。
- `source/`、`app/`、`public/`、`tests/e2e/**`、`package.json`、`package-lock.json`、`playwright.config.ts`、`PROJECT_STATUS.md`、`docs/ci-operation.md`、`.github/workflows/*`、`.github/actions/*`、既存 `scripts/ci-*.mjs`、既存 `tests/ci/{policy,evidence,readiness,cleanup}.test.mjs` は無変更。
- 試作コード・テスト・候補 workflow サンプルはすべて新規ファイルとして隔離：
  - `scripts/ci-diagnostic-spike/selector.mjs`（対象選択・重複/漏れ検証）
  - `scripts/ci-diagnostic-spike/reporter.mjs`（診断専用 reporter・hook 所要時間分解）
  - `scripts/ci-diagnostic-spike/evidence.mjs`（階層化 packer / ZIP EOCD 検査 / 選択復元）
  - `scripts/ci-diagnostic-spike/trace-tiers.mjs`（Tier-1 構造化状態採取・phase tracer）
  - `scripts/ci-diagnostic-spike/runner.mjs`（統合 CLI ランナー）
  - `scripts/ci-diagnostic-spike/check-playwright-protocol.mjs`（`npm ci` 後の実 Playwright CLI / reporter 契約検査、既存 `scripts/check-ci-reporter.mjs` と同型）
  - `scripts/ci-diagnostic-spike/benchmark.mjs`（再現計測スクリプト）
  - `tests/ci/diagnostic-spike.test.mjs`（`ci-fast.yml` の `changes` job が `npm ci` 前に実行するため Node 標準ライブラリのみで動作する純単体・非昇格・階層 pack/restore 試験）
  - `docs/plans/samples/ci-diagnostic-candidate.yml`（`.github/workflows/` 外に置いた未有効化サンプル）
- 新規 Actions 手動起動、Full 再実行、artifact 削除/移動は未実施（Owner 別途承認待ち）。

---

## 1. 現行実測ベースラインとボトルネック特定（Read-Only 解析）

R4 検証中の成功 Full `#47091690455`（1 attempt 完結）と失敗 Full `#47236892473`（attempt 1・attempt 2 を分離観測、両試行合算を 1 試行の効率比較に混同しない）の GitHub API メタデータ・小型 index manifest（各 75〜154 KB）・Playwright 1.62.1 実装ソースを突き合わせ、以下を特定した。

| 実行（run / attempt） | 結果・範囲 | Wall 時間（job 経過和） | 作成 artifact | 備考 |
| --- | --- | --- | --- | --- |
| `#47091690455` / att 1 | 100/100 成功（10 群） | 28m17s（10,126s = 168.8m） | 20 ZIP / `618,002,827` B | 最長 job `home-desktop` 25m32s（e2e 23m39s） |
| `#47236892473` / att 1 | 95/100（4 群失敗） | 11,007s = 183.4m | 35 ZIP / `3,187,724,415` B | `transit-desktop` で `Install Chromium` 720s 異常遅延 |
| `#47236892473` / att 2 | 失敗 4 群のみ再実行（2 群再失敗） | 新規 5 job で 4,295s = 71.6m | 18 ZIP / `2,007,688,196` B | 再実行計（att1+att2）53 ZIP / `5,195,412,611` B (~4.84 GiB) |

### 特定された 3 つの構造的課題

1. **Tier-1 診断情報の「巨大 trace 抱き合わせ（Trapped Triage）」問題**
   `#47236892473` attempt 1 の `transit-desktop` index（ID `15789808055`）実測では、合計 9 parts（`1,630,489,832` B）のうち：
   - `classic` の失敗 `trace.zip` が `601,133,969` B（`diagnostic-01`〜`03`）、`guided` の失敗 `trace.zip` が `982,078,429` B（`diagnostic-03`〜`08`）。
   - 一方、初期トリアージに使う `error-context.md`（114,019 B）と `test-failed-1.png`（199,035 B）計 **313,054 B** はアルファベット順で両 trace の間に挟まり、`diagnostic-03`（`201,326,822` B）内に格納された。
   - **結果**: わずか 313 KB（両失敗で 631 KB）の確認に、現行 `ci-evidence.mjs --diagnostic --path` でも **201.3 MB**（両ケースなら **402.7 MB**、情報量の約 **643 倍**）のダウンロードと SHA-256 展開が必要だった。
2. **Playwright 1.62.1 の 30 秒 `tracingSlot` 打ち切りと添付重複**
   `node_modules/playwright/lib/worker/workerProcessEntry.js:1713` の実コードにより、以下が確定した：
   - `playwright.config.ts` は top-level `timeout` を未指定（既定 **30,000 ms**）とし、各長経路 spec 内で `test.setTimeout(540_000)` を設定している。`afterHooksSlot` は `540_000ms` へ拡張されるが、最終 `stopIfNeeded()` を囲む `tracingSlot` は **`this._project.project.timeout`（固定 30,000 ms）** を使用する。
   - このため ~889〜982 MiB の `trace.zip` マージが 30 秒を超えると `tracingSlot` が中断され、`Test timeout of 30000ms exceeded.` が 2 次エラーとして記録されるとともに、ZIP の Central Directory / EOCD 書き込み前に打ち切られて破損 ZIP になる。
   - さらに既定 `attachments: true` により、既に個別保存済みの 241 件の PNG/JSON/TXT 添付が `trace.zip` 内 `resources/` にも丸ごと再コピーされる（実測 512 KiB 添付 1 件で `trace.zip` が 1,187 B → 526,638 B へ肥大）。
3. **対象再検証の粒度が「群単位（2〜49 件）」しかない**
   1 件の失敗（例: `remaining` 46〜49 件中の 13.6 秒失敗 1 件、または `transit-desktop` 6 件中の `guided` 1 件）だけを再検証する公式機構がなく、4 群の失敗再実行だけで attempt 2 に 4,295 秒（71.6 分）の runner 時間と 2.01 GB の追加保存を要した。

---

## 2. A. 診断専用の対象選択実行

### 設計 (`selector.mjs`, `reporter.mjs`, `runner.mjs`)

- **動的インベントリ導出**: 件数（95 / 97 / 100）をハードコードせず、都度 `playwright test --list --reporter=json` を実行し、`scripts/ci-e2e.mjs` の `groups` / `groupForFile` をそのまま再利用して全テストの `id`（`${spec.id}:${project}`）と `exactKey`（`${file}::${title}::${project}`）を構築する。
- **厳格な一意解決と拒否条件**:
  - `--group`（複数可）および `--case`（完全一致 `id` または `file::title::project` のみ、部分一致・glob・正規表現・制御文字・重複・group との重複をすべて拒否）。
  - Playwright 1.62.1 の `--grep` は `${project} ${file} ${...describe} ${title} ${...tags}`（`_grepTitleWithTags()`）に対して照合するため、`selector.mjs` は完全アンカー付き正規表現 `^(?:...)$` と厳密ファイルパス正規表現、さらに実行直前の `--list --reporter=json` 再照合（`verifyExactExecutionPlan`）を組み合わせて実行漏れ・混入（特に `transit-fieldwork.spec.ts` の `for` ループで同一行に定義される `classic` と `guided` の誤爆）を 100% 防止する。
  - すべての CLI 起動は `execFileSync` / `spawnSync`（`shell: false` 既定）で行い、入力をシェル展開しない。
- **診断専用レポート (`reporter.mjs`)**:
  - `schema: "diagnostic-spike-v1"`、`mode: "diagnostic-only"`、`acceptanceEligible: false` を常時刻印。
  - `result.steps` から `beforeHooksMs`、`testBodyMs`、`afterHooksMs`、`workerCleanupMs` を分離記録。
  - skip / retry > 0 / expected-fail / timeout / interrupted / 選択 ID 欠落・余剰をすべて非合格（`diagnostic-failed` / `diagnostic-timedout` / `diagnostic-incomplete`）として終了コード非ゼロを保持する。
- **既存 `ci-readiness.mjs` / `ci-evidence.mjs` との非昇格保証**:
  - 試作テスト `tests/ci/diagnostic-spike.test.mjs` で、診断実行結果（専用 workflow 名、診断 title、診断 job 名、部分 `browser-e2e` 群、別 attempt 混成）を現行 `evaluateRun()` に渡すとすべて `ready: false`、また階層化 manifest を現行 `restoreEvidence()` に渡すと即座に拒否されることを負例テストで実証済み。

### Group 指定 vs Case 指定、実行方式の比較

| 観点 | Group 指定（`--group`） | Case 指定（`--case`） | 採用方針 |
| --- | --- | --- | --- |
| 対象粒度 | 既存 10 群の 1 群全体（2〜49 件） | 1 件または明示複数ケース | **両方をサポート**（1 件再現は `--case`、群相関確認は `--group`） |
| 変更時の安全性 | `groupForFile` と常に整合 | ループ生成・改名時は `listInventory` で即検出 | 実行直前の完全照合で漏れ・過剰一致を拒否 |
| CI 消費時間 | 例: `remaining` 全件なら約 16 分 | 1 件（例: 境界回帰なら <1 分、長経路でも ~4〜8 分） | 単発失敗の再検証は `--case` を推奨 |

| 実行基盤の選択肢 | メリット | デメリット / リスク | 採否 |
| --- | --- | --- | --- |
| **案 1: 隔離した手動専用 workflow（`ci-diagnostic-candidate.yml`）** | `ci.yml` / `ci-gate` / `ci-readiness.mjs` と workflow path・concurrency・job 名を物理分離でき誤昇格が起きない。CI 指定 Chromium で再現可能 | 新規 YAML の保守コスト（ただし 100 行未満） | **推奨（本採用候補）** |
| 案 2: 既存 `ci.yml` に診断モードを追加 | workflow ファイルが増えない | Full 用 `ci.yml` の concurrency / input / 条件分岐が複雑化し、`ci-reviewed-ref` や門番ロジックへの混入リスクがある | **不採用** |
| 案 3: ローカル専用（CI なし） | Actions 枠を一切消費しない | 実 runner 特有の再現（例: Chromium 151 vs ローカル環境差、`Install Chromium`・I/O 遅延、1440×900 描画差）を検証できない | **補助利用**（開発時はローカル、runner 固有調査のみ案 1） |

---

## 3. B. 失敗時の階層化された証拠

### 構造 (`evidence.mjs`, `trace-tiers.mjs`)

**生成負荷（ディスク・CPU・終了時間）の削減**と**事後 pack・転送・復元の削減**を明確に分離して設計した。

| Tier | 格納対象 | 生成方式（ブラウザ負荷） | pack 方針 / 上限 | 初期判断での十分性 |
| --- | --- | --- | --- | --- |
| **Tier 1 (`tier1-triage`)** | `ci-diagnostic-provenance.json`、`ci-diagnostic-report.json`、`error-context.md`、`test-failed-*.png`、`diagnostic-state.json`（DOM/scroll/入力履歴・256 KiB 上限）、`transit-prefix*.json` | `trace: "off"` + `captureTier1FailureState`（生成中 temp 0 B） | 独立 part `*-triage-NN.bin`（16 MiB 上限）へ単独格納。**他 Tier と混載しない** | 配置ズレ・文字切れ・フォーカス・状態遷移・DOM 構造不良は **Tier 1 のみで初期切り分け可能** |
| **Tier 2 (`tier2-bounded-trace`)** | `trace-lite`（`screenshots:false, snapshots:false, sources:true, attachments:false`）または `trace-screens`（`screenshots:true, snapshots:false, sources:true, attachments:false`） | Playwright ネイティブ `use.trace` オプションで生成中の temp 負荷自体を削減 | `*-bounded-NN.bin`（192 MiB 上限）。`tier1+bounded` で自動添付 | タイミング競合・observer 発火順・画面変化の連続追跡が必要な場合。`attachments:false` で重複添付を排除 |
| **Tier 3 (`tier3-full-trace`)** | 従来の `retain-on-failure`（`screenshots:true, snapshots:true, sources:true`） | 生成中 temp 最大・30s `tracingSlot` 打ち切りリスクあり | 明示 `--trace-tier tier3-full --pack-policy all` 時のみ `*-trace-NN.bin` | DOM snapshot を 1 フレームずつ巻き戻す最終手段のみに限定 |

### 設計上の重要発見（Playwright 1.62.1 実測で採否を確定した事項）

1. **`startChunk`/`stopChunk` および `stop()`+`start()` による中間破棄の限界**:
   当初候補にあった「同一セッション内でフェーズ毎に `stopChunk()` / `stop()` で破棄する」方式（`tier2-chunk` / `tier2-restart`）を Playwright 1.62.1 で実測したところ、**出力 `trace.zip` は約 57〜72% 減るものの、`tracesDir` の生成中 temp ディスク量は減らない（むしろ `phase-restart` は full 比 +5.1%、初期プローブでは `chunk` 4.19 MB > `full` 3.70 MB）**ことが判明した。Playwright が `tracesDir` 上の screenshot/resource ファイルをコンテキスト終了まで削除しないためであり、**生成中 ENOSPC 対策としては `chunk` / `restart` ではなく `tier1 (off)` / `tier2-lite` / `tier2-screens` が本質的に有効**である。
2. **`.zip` / `.png` への再 gzip 省略（`encoding: "identity"`）**:
   すでに圧縮済みの `trace.zip` や `*.png` を gzip し直す処理が pack 時間の大部分を占めていた。非圧縮テキスト（`.json` / `.md` / `.txt`）のみ `gzip` し、`.zip` / `.png` / `.webm` は `identity` 格納とすることで pack 速度を **5 倍〜16 倍** 高速化し、元バイト列と SHA-256 は 100% 同一に保つ。
3. **不完全・省略・破損・タイムアウト時の明示契約**:
   - policy で省略したファイルは `manifest.omitted[]` に `reason: "omitted-by-policy"` として全パス・サイズ・SHA-256 を記録し、黙って捨てない。
   - 9 part 上限等で溢れた場合は `truncated: true`、`packComplete: false`、`reason: "truncated-part-limit"` を記録し、先行完了済みの Tier-1 part は引き続き検証付きで復元できる。
   - `.zip` ファイルは pack 時に `inspectZipIntegrity()` で EOCD (`0x06054b50`) と Central Directory 境界を検査し、30 秒 teardown 打ち切りで壊れた `trace.zip` を `manifest.zipWarnings[]` に明示する。
   - すべての診断復元出力は `diagnostic: true, partial: true, acceptanceEligible: false, fullInventoryVerified: false` を返し、省略・破損・誤 identity・重複キーに対して fail-closed で出力ディレクトリを完全削除する。

---

## 4. C. 実測比較結果

### 測定環境
- **Node**: `v22.23.5` / **Platform**: `linux-x64`（ローカル開発 VM）
- **Playwright**: `1.62.1` / **Chromium**: `/opt/ms-playwright/chromium-1234/chrome-linux64/chrome`（151.0.7922.34、CI 同一リビジョン）
- **起点 HEAD**: `a67e11aa17f41f9bf2c6fc656119377ef729085c`（`benchmark.mjs 3` による反復 N=3 中央値）

### 4.1 合成フィクスチャ比較（31.48 MiB 元データ：失敗 2 ケース + 成功 1 ケース、重複 PNG + 2 巨大 ZIP）

| 方式 | Pack 時間 (ms) | Upload 総量 | Parts | Case B Triage 取得量 | Triage 復元時間 (ms) | Peak Disk (`source+dest`) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 現行 `ci-evidence` (10 MiB 分割模擬) | 5,678.2 | 28.30 MiB | 4 | **10.00 MiB** (10,485,760 B) | 183.8 | 59.81 MiB |
| 現行 `ci-evidence` (192 MiB 上限) | 2,664.2 | 28.30 MiB | 2 | **26.41 MiB** (27,690,103 B) | 190.3 | 59.80 MiB |
| **提案 `tier1-only`（診断既定）** | **357.8** | **0.40 MiB** (-98.6%) | **1** | **0.40 MiB** (420,068 B) | **45.1** | **31.90 MiB** (-46.7%) |
| **提案 `tier1+bounded`** | **360.7** | **2.11 MiB** (-92.5%) | **2** | **0.40 MiB** (420,068 B) | **37.9** | **33.61 MiB** (-43.8%) |
| 提案 `all`（Tier-3 も保持＋Tier-1 分離） | **527.2** (-80.2%) | 28.29 MiB | 4 | **0.40 MiB** (-98.5%) | **19.4** | 59.80 MiB |

### 4.2 実 CI 失敗ジョブの index モデル比較（`#47236892473` att1 `transit-desktop`、全 6 件中 2 件失敗）

> 注: 巨大 ZIP 本体は未ダウンロード（小型 index `15789808055` の正確ファイル長から算出）。

| 指標 | 現行 `ci-evidence` 実測 | Tier-1 分離 + Tier-3 保持 (`all`) | Tier-1 のみ診断 (`tier1-only`) |
| --- | ---: | ---: | ---: |
| 元ファイル総量 | 1,705,729,025 B (795 files) | 1,705,729,025 B | 715,765 B 相当（triage+meta） |
| Upload 総量 / Parts | 1,630,489,832 B / 9 parts | ~1,635,219,952 B / 9 parts | **~715,765 B (~0.68 MiB) / 1 part**（-99.96%） |
| `guided` の 313 KB を読む最小 DL 量 | **201,326,822 B** (`diagnostic-03`) | **~715,765 B** (`triage-01`) | **~715,765 B** (`triage-01`) |
| 失敗 2 件の Triage 取得量 | **402,653,644 B** (2 parts) | **~715,765 B** (-99.82%) | **~715,765 B** (-99.82%) |

### 4.3 実 Playwright 1.62.1 Chromium 151 トレース生成コスト比較（3 フェーズ DOM 更新・スクロール負荷、N=3 中央値）

| Mode | Total (ms) | `stop()` 終了処理 (ms) | 生成中 Peak `tracesDir` | 最終 `trace.zip` | ZIP EOCD 正常 | 情報損失・評価 |
| --- | ---: | ---: | ---: | ---: | --- | --- |
| `off` (Tier 1) | **449** | **0** | **0 B** | **0 B** | — | トレースなし。`diagnostic-state.json` + PNG + error-context で補完 |
| `lite` (Tier 2 推奨軽) | **654** | **32** | **62,717 B** (-97.6%) | **9,118 B** (-99.6%) | `true` | action 時系列・console/network・ソースあり。画面/DOM snapshot なし |
| `screens` (Tier 2 推奨中) | **1,276** | **140** | **1,040,117 B** (-60.8%) | **1,022,567 B** (-57.5%) | `true` | 時系列＋スクリーンショットあり。重い DOM snapshot のみ省略 |
| `chunk` (`startChunk` 破棄) | 2,369 | 141 | 2,251,712 B (-15.2%) | 676,051 B (-71.9%) | `true` | **不採用**: 出力 ZIP は減るが temp ディスク減らず、実行時間増 |
| `phase-restart` (`stop+start`) | 1,534 | 113 | 2,791,268 B (+5.1%) | 1,042,614 B (-56.6%) | `true` | **不採用**: temp ディスクが `full` を超過 |
| `full` (`retain-on-failure`) | 1,589 | 209 | 2,656,584 B (基準) | 2,405,092 B (基準) | `true` | 完全情報だが長経路失敗時に ~900 MB 化し 30s teardown 超過 |

- **添付重複プローブ**: 512 KiB 添付 1 件付きの失敗テストで、`attachments: true`（既定）の `trace.zip` は **526,638 B**、`attachments: false` では **1,187 B**（-99.8%）。
- **実リポジトリ短期ケース実行 (`runner.mjs`)**: `player-startup.spec.ts::recovers canonical startup notifications delivered before wrapper hydration::chromium` を `--trace-tier tier1` で実行し、16.5s（本体 6.6s）で `verdict: "diagnostic-passed"`、`acceptanceEligible: false`、`triage-01` パック **1,937 B** で完走、port 3100 解放・既存ファイル変更ゼロを確認した。

### 4.4 ベースラインに基づく数値目標（本実装時の提案目標・指標を厳密分離）

1. **Triage 取得コスト**: 失敗群から最初の原因切り分け（`error-context` + `test-failed-*.png` + 状態 JSON）を得るための最小ダウンロード量を **201.3 MiB → 5 MiB 以下**（理論実測 ~0.7 MiB / 1 part）。
2. **単一ケース再現の runner 経過時間**: 1 ケース再検証時の 1 job 経過時間を **71.6 分（att2 再実行和）→ 15 分以内**（単発長経路 ~8 分 + setup 2〜3 分）。
3. **診断 trace 生成負荷**: 失敗再現用 Tier-2 (`lite` / `screens`) 実行時の `trace.zip` 出力と `tracingSlot` 終了時間を **30 秒上限の半分以下（15 秒未満）** に抑え、EOCD 欠損による破損を 0 件にする。
   > ※ 課金単価・アカウント無料枠残量は未測定のため対象外とし、総課金時間やストレージ課金額の保証値とはしない。

---

## 5. D. 後続候補（設計メモ）

今回の `#47091690455` および `#47236892473` API メタデータ分析から判明した後続調査対象（本スパイクでは群再編・timeout 延長・worker 増・先行経路省略は一切実装していない）：

1. **群の偏りと 25 分 / 28 分天井への接近**:
   `#47091690455` の e2e step 実時間は `cinema-narrow` 460s（7m40s）に対し、`home-desktop` が **1,419s（23m39s）** に達し、Playwright global 上限 1,500s（25m）まで **81 秒** しか余裕がない（job 全体も 25m32s）。群別の実測偏差を継続計測し、R4 マージ後に `home-desktop` 分割要否を判断すべき。
2. **個別ケース timeout 接近**:
   `#47091690455` で `actions records a complete Brownline ride (desktop)` は **501.3s / 540s（92.8%）**、`home-desktop` の `guided` は **379.2s / 480s（79.0%）**。
3. **セットアップ時間の外れ値**:
   `#47236892473` att1 `transit-desktop` では `Install Chromium` だけで **720s（12m00s）** を消費した（他 9 群は 15〜54s）。e2e 開始遅延が job 35 分上限を圧迫するため、キャッシュやダウンロード再試行の所要時間を分離計測する価値がある。
4. **`tracingSlot` 30 秒打ち切り対策**:
   本番 Full 側の失敗時保全改善としては、`playwright.config.ts` の `attachments` 設定や `project.timeout` と `test.setTimeout` の分離、または失敗時フックでの明示的 Tier-1 state ダンプが有効候補だが、R4 完了後に別途設計審査を行う。

---

## 6. 操作手順（ローカル試作確認）

```sh
# 1) テスト一覧と件数の動的確認
node scripts/ci-diagnostic-spike/runner.mjs --list-inventory

# 2) ループ生成ケース（classic / guided 同一行）の単一ケース選択 dry-run
node scripts/ci-diagnostic-spike/runner.mjs \
  --case "transit-fieldwork.spec.ts::guided records a complete Brownline ride (desktop)::chromium" \
  --trace-tier tier2-screens --dry-run

# 3) 短期ケースの診断実行＋Tier-1 パック（新しい出力先を指定）
node scripts/ci-diagnostic-spike/runner.mjs \
  --case "player-startup.spec.ts::recovers canonical startup notifications delivered before wrapper hydration::chromium" \
  --trace-tier tier1 --output /tmp/diag-out --pack-dir /tmp/diag-pack

# 4) Tier-1 のみの選択復元と整合性検証
node scripts/ci-diagnostic-spike/evidence.mjs restore \
  /tmp/diag-pack/manifest.json /tmp/diag-pack /tmp/diag-restored \
  /tmp/diag-out/ci-diagnostic-provenance.json --tier tier1-triage --allow-local-unuploaded

# 5) 再現ベンチマーク（N=3）、zero-dep 単体試験、実 Playwright CLI プロトコル試験
node scripts/ci-diagnostic-spike/benchmark.mjs 3
node --test tests/ci/diagnostic-spike.test.mjs
node scripts/ci-diagnostic-spike/check-playwright-protocol.mjs
```

---

## 7. 未検証事項・必要な承認・R4 後の本実装分割案

### 未検証事項（実 GitHub Actions runner での未測項目）
- 実 Actions `ubuntu-latest` 上での `tier2-lite` / `tier2-screens` 実行時の長経路（Transit 8 分）実 `trace.zip` 容量・`tracingSlot` 実測・upload 所要時間。
- 実 Actions `actions/upload-artifact@v7` への `ci-diagnostic-candidate.yml` 実行と API digest/CRC 実測。

### 実 runner 計測に進む際に必要な Owner 承認・予算目安
- **承認事項**: R4（PR #144）完了・マージ後、独立 PR または一時検証として手動 `workflow_dispatch` を許可すること（`save_evidence` 相当の短期 1 日保存のみ、失敗 artifact は自動失効または事前承認の cleanup のみ）。
- **最小検証予算（提案上限）**:
  - Trial 1（Case + Tier-1 / Tier-2-screens）: 1 job × 最大 20 分枠（想定実時間 ~8〜11 分）、artifact 保存 1〜2 個・合計 < 50 MiB（1 日保持）。
  - 既存 Full（10 群・約 169 分経過和）や 4.84 GiB 保存は一切使わない。

### R4 マージ後の本実装 PR 分割案（小さなレビュー可能単位）
1. **PR-1（Selector + Diagnostic Reporter + Unit Tests）**: `selector` / `diagnostic-reporter` と `ci-readiness` 非昇格テストの正式導入（既存 `ci.yml` / `ci-fast.yml` 無変更）。
2. **PR-2（Tier-1 分離 + Identity-Encoded ZIP Packer / Restore）**: 既存 `ci-evidence.mjs` 互換または別 CLI として `.zip`/`.png` 無再圧縮化と Tier-1 独立 part 化を導入（成功 Full の全量保存契約は維持）。
3. **PR-3（隔離された手動専用 Diagnostic Workflow）**: `ci-diagnostic.yml` の導入と `docs/ci-operation.md` / `PROJECT_STATUS.md` 同期。
4. **PR-4（任意・計測後判断）**: `tier2-screens` / `tier1` 診断用トレースオプションや `home-desktop` 偏り・`tracingSlot` 対策の検討。
