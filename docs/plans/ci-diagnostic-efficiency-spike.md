# CI 失敗診断・対象再検証のコスト削減スパイク報告（Issue #145）

- **着手時ベンチマーク基準 base**: `codex/modern-amfv` / `a67e11aa17f41f9bf2c6fc656119377ef729085c`
- **最新同期先 target base**: `codex/modern-amfv` / `3ebd29be1ff4bedd1e0d41c6200008cc8a764d6a`（R4 PR #144 マージ後・全 100 テスト / 10 群、Sol レビュー `#6184662640` 指摘対応を反映済み）
- **作業 branch**: `spike/ci-diagnostic-efficiency`
- **担当・環境**: `Antigravity / Gemini Neon`（R4 担当の Codex Cloud、通常レビューの Chat-mode Sol、最終受入の Astra / ChatGPT Work と独立）
- **対象 Issue**: `#145`（本文書・試作は独立 Draft PR であり、`Closes` / `Fixes` ではなく `Refs #145` とし、Issue は自動 close しない）

## 0. 並行作業と不変保証

本スパイクは以下の境界を厳守し、既存のファイルおよび R4 本線に一切の変更を加えていない。

- `public/amfv-r79-s851122.z4` の SHA-256 は `14e2fd1872c9487e2ca51a7975590358f5ca42a4b439abc39c60b6653511216d` のまま不変。
- `source/`、`app/`、`public/`、`tests/e2e/**`、`package.json`、`package-lock.json`、`playwright.config.ts`、`PROJECT_STATUS.md`、`docs/ci-operation.md`、`.github/workflows/*`、`.github/actions/*`、既存 `scripts/ci-*.mjs`、既存 `tests/ci/{policy,evidence,readiness,cleanup}.test.mjs` は無変更。
- 試作コード・テスト・候補 workflow サンプルはすべて新規 11 ファイルとして隔離：
  - `scripts/ci-diagnostic-spike/selector.mjs`（対象選択・重複/漏れ検証）
  - `scripts/ci-diagnostic-spike/reporter.mjs`（診断専用 reporter・hook 所要時間分解・`expectedStatus` / `selectedIds` 強制）
  - `scripts/ci-diagnostic-spike/evidence.mjs`（階層化 packer・R4 triage 認識・固定 2 KiB `selectionDigest` ヘッダ・`screenZipEocd`・receipt/選択復元）
  - `scripts/ci-diagnostic-spike/trace-tiers.mjs`（Tier-1 構造化状態採取・`enforceTier1StateLimit` 厳格上限・phase tracer）
  - `scripts/ci-diagnostic-spike/runner.mjs`（統合 CLI ランナー・checkout/clean 検証・ラッパー設定再照合）
  - `scripts/ci-diagnostic-spike/check-playwright-protocol.mjs`（`npm ci` 後の実 Playwright 100 テスト CLI / reporter 契約検査）
  - `scripts/ci-diagnostic-spike/run-r4-failure-probe.mjs`（最新 R4 アプリ＋Parchment iframe に対する `trace: "off"` 短期失敗・Tier-1 復元プローブ）
  - `scripts/ci-diagnostic-spike/benchmark.mjs`（再現計測スクリプト）
  - `tests/ci/diagnostic-spike.test.mjs`（`ci-fast.yml` の `changes` job が `npm ci` 前に実行するため Node 標準ライブラリのみで動作する純単体・非昇格・fail-closed/receipt 試験）
  - `docs/plans/ci-diagnostic-efficiency-spike.md`（本報告）
  - `docs/plans/samples/ci-diagnostic-candidate.yml`（`.github/workflows/` 外に置いた未有効化サンプル）
- 新規 Actions 手動起動、Full 再実行、artifact 削除/移動は未実施（Owner 別途承認待ち）。

---

## 1. 現行実測ベースラインとボトルネック特定（Read-Only 解析）

R4 検証中の成功 Full `#47091690455`（1 attempt 完結）、失敗 Full `#47236892473`（attempt 1・attempt 2 を分離観測、両試行合算を 1 試行の効率比較に混同しない）、および R4 最終 CI `#47268705795`（第 5 章 D 節で別分析）の GitHub API メタデータ・小型 index manifest（各 75〜154 KB）・Playwright 1.62.1 実装ソースを突き合わせ、以下を特定した（単位は binary `MiB`/`GiB` と decimal `MB`/`GB` を併記）。

| 実行（run / attempt） | 結果・範囲 | Wall 時間（job 経過和） | 作成 artifact | 備考 |
| --- | --- | --- | --- | --- |
| `#47091690455` / att 1 | 100/100 成功（10 群） | 28m17s（10,126s = 168.8m） | 20 ZIP / `618,002,827` B | 最長 job `home-desktop` 25m32s（e2e 23m39s） |
| `#47236892473` / att 1 | 95/100（4 群失敗） | 11,007s = 183.4m | 35 ZIP / `3,187,724,415` B | `transit-desktop` で `Install Chromium` 720s 異常遅延 |
| `#47236892473` / att 2 | 失敗 4 群のみ再実行（2 群再失敗） | 新規 5 job で 4,295s = 71.6m | 18 ZIP / `2,007,688,196` B (`1.87 GiB` / `2.01 GB`) | 再実行計（att1+att2）53 ZIP / `5,195,412,611` B (`4.84 GiB` / `5.20 GB`) |

### 特定された 3 つの構造的課題

1. **Tier-1 診断情報の「巨大 trace 抱き合わせ（Trapped Triage）」問題**
   `#47236892473` attempt 1 の `transit-desktop` index（ID `15789808055`）実測では、合計 9 parts（`1,630,489,832` B = `1,554.96 MiB` / `1,630.49 MB`）のうち：
   - `classic` の失敗 `trace.zip` が `601,133,969` B（`573.29 MiB` / `601.13 MB`、`diagnostic-01`〜`03`）、`guided` の失敗 `trace.zip` が `982,078,429` B（`936.58 MiB` / `982.08 MB`、`diagnostic-03`〜`08`）。
   - 一方、初期トリアージに使う `error-context.md`（`114,019` B）と `test-failed-1.png`（`199,035` B）計 **`313,054` B**（`0.30 MiB` / `0.31 MB`）はアルファベット順で両 trace の間に挟まり、`diagnostic-03`（`201,326,822` B = `192.00 MiB` / `201.33 MB`）内に格納された。
   - **結果**: わずか `313,054` B（両失敗で `630,765` B = `0.60 MiB` / `0.63 MB`）の確認に、現行 `ci-evidence.mjs --diagnostic --path` でも **`201,326,822` B（`192.00 MiB` / `201.33 MB`）**（両ケースなら **`402,653,644` B = `384.00 MiB` / `402.65 MB`**、実データ量の約 638〜643 倍）のダウンロードと SHA-256 展開が必要だった。
2. **Playwright 1.62.1 の 30 秒 `tracingSlot` 打ち切りと添付重複**
   `node_modules/playwright/lib/worker/workerProcessEntry.js:1713` の実コードにより、以下が確定した：
   - `playwright.config.ts` は top-level `timeout` を未指定（既定 **30,000 ms**）とし、各長経路 spec 内で `test.setTimeout(540_000)` を設定している。`afterHooksSlot` は `540_000ms` へ拡張されるが、最終 `stopIfNeeded()` を囲む `tracingSlot` は **`this._project.project.timeout`（固定 30,000 ms）** を使用する。
   - このため `~848〜937 MiB`（`889〜982 MB`）規模の `trace.zip` マージが 30 秒を超えると `tracingSlot` が中断され、`Test timeout of 30000ms exceeded.` が 2 次エラーとして記録されるとともに、ZIP の Central Directory / EOCD 書き込み前に打ち切られて破損 ZIP になる。
   - さらに既定 `attachments: true` により、既に個別保存済みの 241 件の PNG/JSON/TXT 添付が `trace.zip` 内 `resources/` にも丸ごと再コピーされる（実測 512 KiB 添付 1 件で `trace.zip` が `1,187` B → `526,638` B へ肥大）。
3. **対象再検証の粒度が「群単位（2〜49 件）」しかない**
   1 件の失敗（例: `remaining` 46〜49 件中の 13.6 秒失敗 1 件、または `transit-desktop` 6 件中の `guided` 1 件）だけを再検証する公式機構がなく、4 群の失敗再実行だけで attempt 2 に新規 5 job 合計 4,295 秒（71.6 分）の runner 時間と `2,007,688,196` B（`1.87 GiB` / `2.01 GB`）の追加保存を要した。

---

## 2. A. 診断専用の対象選択実行

### 設計 (`selector.mjs`, `reporter.mjs`, `runner.mjs`)

- **動的インベントリ導出**: 件数（95 / 97 / 100）をハードコードせず、都度 `playwright test --list --reporter=json` を実行し、`scripts/ci-e2e.mjs` の `groups` / `groupForFile` をそのまま再利用して全テストの `id`（`${spec.id}:${project}`）と `exactKey`（`${file}::${title}::${project}`）を構築する（R4 マージ後最新 `3ebd29be1f` では **100 テスト / 10 群** を動的解決）。
- **厳格な一意解決・checkout 整合性・再検証**:
  - `--group`（複数可）および `--case`（完全一致 `id` または `file::title::project` のみ、部分一致・glob・正規表現・制御文字・重複・group との重複をすべて拒否）。
  - Playwright 1.62.1 の `--grep` は `${project} ${file} ${...describe} ${title} ${...tags}`（`_grepTitleWithTags()`）に対して照合するため、`selector.mjs` は完全アンカー付き正規表現 `^(?:...)$` と厳密ファイルパス正規表現を用いる。さらに `runner.mjs` は実行直前に元の config だけでなく**生成した一時ラッパー config 上でも `listInventory()` ＋ `verifyExactExecutionPlan()` を再実行**し、期待 1:1 一致を保証する。
  - `buildDiagnosticIdentity()` は `git rev-parse HEAD` の一致を常に検証し、`baseIncluded`（`git merge-base --is-ancestor`）と `worktreeDirty`（`git status --porcelain`）を provenance へ明示記録する。`--strict-clean`（`GITHUB_ACTIONS=true` で自動有効）では dirty worktree や非祖先 base を即拒否する。
  - すべての CLI 起動は `execFileSync` / `spawnSync`（`shell: false` 既定）で行い、入力をシェル展開しない。
- **診断専用レポート (`reporter.mjs`)**:
  - `schema: "diagnostic-spike-v1"`、`mode: "diagnostic-only"`、`acceptanceEligible: false` を常時刻印し、Playwright 実行時の `${test.id}:${project}` からインベントリの `${spec.id}:${project}` への対応付けを明示する。
  - `identity.selectedIds`（非空・一意）を必須とし、`expected` / `results` との過不足・漏れ・漏入を即拒否する。
  - `result.steps` から `beforeHooksMs`、`testBodyMs`、`afterHooksMs`、`workerCleanupMs` を分離記録する。
  - skip / retry > 0 / **`expectedStatus !== "passed"`**（`test.fail()` 等の期待失敗による擬似通過を禁止）/ timeout / interrupted / 選択 ID 欠落・余剰をすべて非合格（`diagnostic-failed` / `diagnostic-timedout` / `diagnostic-incomplete`）とし、`runner.mjs` は `executionOk` と `packOk` を分離記録したうえで非ゼロ終了する。
- **既存 `ci-readiness.mjs` / `ci-evidence.mjs` との非昇格保証**:
  - `tests/ci/diagnostic-spike.test.mjs` で、診断実行結果（専用 workflow 名・診断 title・診断 job 名・部分 `browser-e2e` 群・別 attempt 混成）を現行 `evaluateRun()` に渡すとすべて `ready: false`、また階層化 manifest を現行 `restoreEvidence()` に渡すと即座に拒否されることを負例テストで実証済み。

### Group 指定 vs Case 指定、実行方式の比較

| 観点 | Group 指定（`--group`） | Case 指定（`--case`） | 採用方針 |
| --- | --- | --- | --- |
| 対象粒度 | 既存 10 群の 1 群全体（2〜49 件） | 1 件または明示複数ケース | **両方をサポート**（1 件再現は `--case`、群相関確認は `--group`） |
| 変更時の安全性 | `groupForFile` と常に整合 | ループ生成・改名時は `listInventory` で即検出 | 実行直前の原＋ラッパー両 config 再照合で漏れ・過剰一致を拒否 |
| CI 消費時間 | 例: `remaining` 全件なら約 16 分 | 1 件（例: 境界回帰なら <1 分、長経路でも ~4〜8 分） | 単発失敗の再検証は `--case` を推奨 |

| 実行基盤の選択肢 | メリット | デメリット / リスク | 採否 |
| --- | --- | --- | --- |
| **案 1: 隔離した手動専用 workflow（`ci-diagnostic-candidate.yml`）** | `ci.yml` / `ci-gate` / `ci-readiness.mjs` と workflow path・concurrency・job 名を物理分離でき誤昇格が起きない。開始/終了両端の `ci-reviewed-ref`・`allow_full_trace`・per-part upload＋末尾 index で契約保護 | 新規 YAML の保守コスト | **推奨（本採用候補）** |
| 案 2: 既存 `ci.yml` に診断モードを追加 | workflow ファイルが増えない | Full 用 `ci.yml` の concurrency / input / 条件分岐が複雑化し、`ci-reviewed-ref` や門番ロジックへの混入リスクがある | **不採用** |
| 案 3: ローカル専用（CI なし） | Actions 枠を一切消費しない | 実 runner 特有の再現（例: Chromium 151 環境差、`Install Chromium`・I/O 遅延、runner 上 1440×900 描画差）を検証できない | **補助利用**（開発時はローカル、runner 固有調査のみ案 1） |

---

## 3. B. 失敗時の階層化された証拠

### 構造 (`evidence.mjs`, `trace-tiers.mjs`, `ci-diagnostic-candidate.yml`)

**生成負荷（ディスク・CPU・終了時間）の削減**と**事後 pack・転送・復元の削減**を明確に分離して設計した。

| Tier | 格納対象 | 生成方式（ブラウザ負荷） | pack 方針 / ハード上限 | 初期判断での十分性と昇格ルール |
| --- | --- | --- | --- | --- |
| **Tier 1 (`tier1-triage`)** | `ci-diagnostic-provenance.json`、`ci-diagnostic-report.json`、`error-context.md`、`test-failed-*.{json,png,txt}`、failed `attachments/*` ハッシュ付複製、`*-runtime-observations.json`、`*-accessibility.txt`、`diagnostic-state.json`（DOM/scroll/availability/入力・幾何・256 KiB 厳格上限） | `trace: "off"` + `captureTier1FailureState`（`enforceTier1StateLimit` で配列短縮→テキスト切詰→DOM ブロック除去→ハード上限 stub 化、生成中 trace 0 B） | 独立 part `*-triage-NN.bin`（`triageTotalLimit` **既定・最大 16 MiB total**）へ単独格納。`trace.zip` や他 Tier と混載しない | レイアウト/クリップ/可視性/DOM/focus/bridge 入力状態の初期切り分けに有効。**全失敗には不十分**（タイミング競合や操作時系列欠落時は下段 Tier へ明示昇格） |
| **Tier 2 (`tier2-bounded-trace`)** | `trace-lite`（`screenshots:false, snapshots:false, sources:true, attachments:false`）または `trace-screens`（`screenshots:true, snapshots:false, sources:true, attachments:false`） | Playwright ネイティブ `use.trace` オプションで生成中の temp 負荷自体を削減 | `*-bounded-NN.bin`（192 MiB/part、`ci-diagnostic-candidate.yml` では合計 **44 MiB** payload 上限） | 操作/console/network 時系列欠落時は `tier2-lite`、画面変化の時系列確認が必要なら `tier2-screens` へ昇格 |
| **Tier 3 (`tier3-full-trace`)** | 従来の `retain-on-failure`（`screenshots:true, snapshots:true, sources:true`） | 生成中 temp 最大・30s `tracingSlot` 打ち切りリスクあり | candidate YAML では **`allow_full_trace=true` 明示 opt-in** ＋ `--pack-policy all` 時のみ `*-trace-NN.bin` | DOM snapshot の 1 フレーム巻き戻しが必要な最終手段のみに限定 |

### 設計上の重要発見・Sol レビュー反映（P1/P2 契約強化）

1. **R4 証拠ファイル認識・内容重複排除・実失敗プローブ (`evidence.mjs`, `trace-tiers.mjs`, `run-r4-failure-probe.mjs`)**:
   - `collectFailedTriageContext` と `tierForArtifactPath` により、R4 の `test-failed-<checkpoint>.json/png/txt`、`*-accessibility.txt`、`*-runtime-observations.json`、`diagnostic-state.json`、および Playwright が作成する `attachments/<hash>.*` ハッシュ付き複製まで Tier-1 に自動分類する（`trace.zip` は除外）。内容ハッシュ単位で重複排除するため、同一ファイルを元名＋`attachments/` の二重パスで保持してもバイナリ格納は 1 回のみ。
   - `captureTier1FailureState()` は `availability`（`domState` / `playerFrame` / `readingTrace` / `rawInputState` / `textGeometry`）を記録し、DOM 単体取得では判別できない bridge 入力 ID やテキスト矩形が未指定なら `unavailable-in-dom-only-probe` を明示、`run-r4-failure-probe.mjs` のように橋渡し計測値が渡された場合は `provided` として厳格上限 256 KiB 以内に格納する。
2. **Per-part アップロード・Upload Receipts・末尾 Index・ハード予算 (`ci-diagnostic-candidate.yml`, `evidence.mjs`)**:
   - 候補 YAML は旧案の `ci-diag-evidence/` 一括アップロードを廃止し、`part_01`（Tier-1 独立 artifact）→ `part_02` → `part_03` を個別アップロードした後、`evidence.mjs finalize`（`recordDiagnosticUploads` による受領証・outcome 記録）→ `manifest.json`（index）アップロード → 末尾の `node scripts/ci-reviewed-ref.mjs`（ref 再確認）という順序で実行する。後続 part が失敗・欠損しても先行アップロード済み `part_01`（Tier-1）は受領証付きで個別復元でき、ref が動いていればジョブ末尾で確実に失敗する。
   - `restoreDiagnosticEvidence()` は `--allow-local-unuploaded` を `manifest.identity.localExecution === true` のローカル試験に限定し、GitHub Actions 等の remote bundle（`localExecution: false`）に対する無受領証バイパスを常に拒否する。また復元側には独立した `identity`（`selectedIds` / `selectionDigest`・`traceTier` 一致検証込み）を必須化する。
   - 予算強制: `triageTotalLimit` は **16 MiB（16,777,216 B）上限**（part 単体ではなく Tier-1 全体上限）、candidate YAML では `--max-total-payload-bytes 46137344`（44 MiB ハード上限で manifest・outer ZIP 分を加味して 50 MiB 未満に収める）、`tier3-full` は `allow_full_trace=true` なしでは実行前に失敗する。
3. **固定 2 KiB パートヘッダ・Fail-Closed 荷造り・ZIP EOCD スクリーニング (`evidence.mjs`)**:
   - part バイナリ先頭ヘッダ（`maxPartHeaderBytes = 2048`）には生 `selectedIds` 全配列を入れず、**固定長 `selectionDigest`（ソート済み `selectedIds` の SHA-256）＋`selectionCount`＋`traceTier`＋`selectorMode`** を格納し、60 件選択でもヘッダ上限超過を防ぎつつヘッダ改ざんを検出する。
   - 欠落した provenance / 不正または欠損した診断 report / 読めないファイル / 報告済み失敗添付の欠落はすべて `packComplete: false` ＋ `errors[]` として記録し、`evidence.mjs pack` CLI は非ゼロ終了する（`executionVerdict` と `packComplete` と `omitted[]` (`omitted-by-policy`) を厳格分離）。先行書き込み済み part があれば salvage 可能状態は保持する。
   - `.zip` 検査関数は **`screenZipEocd()`** へ改名し、`{ screeningOnly: true, fullCrcVerified: false, validEocd, entryCount, note }` を返す契約とした（EOCD `0x06054b50` と Central Directory 境界の迅速スクリーニング専用であり、ZIP 全エントリ CRC-32 検証の代替ではない。GitHub Artifact API の digest / outer ZIP CRC 検証は別途必須）。
4. **`.zip` / `.png` への再 gzip 省略と `startChunk`/`stopChunk` 不採用根拠 (`benchmark.mjs`, `trace-tiers.mjs`)**:
   - 非圧縮テキスト（`.json` / `.md` / `.txt`）のみ `gzip` し、`.zip` / `.png` / `.webm` は `encoding: "identity"` で元バイト列・SHA-256 同一性を保ったまま高速化。
   - Playwright 1.62.1 実測で `startChunk`/`stopChunk` および `stop()`+`start()` はコンテキスト終了まで `tracesDir` 上のリソースを残すため（下記 4.3 節）、生成中負荷対策としては `tier1 (off)` / `tier2-lite` / `tier2-screens` を採用。


---

## 4. C. 実測比較結果

### 測定環境
- **Node**: `v22.23.5` / **Platform**: `linux-x64`（ローカル開発 VM）
- **Playwright**: `1.62.1` / **Chromium**: `/opt/ms-playwright/chromium-1234/chrome-linux64/chrome`（151.0.7922.34、CI 同一リビジョン）
- **ベースライン実測 (`benchmark.mjs 3`, N=3 中央値)**: `codex/modern-amfv` 起点 HEAD `a67e11aa17f41f9bf2c6fc656119377ef729085c` にて採取（単位表示修正のみ反映し、同一値比較のための化粧再計測は未実施）。
- **実 R4 失敗短期プローブ (`run-r4-failure-probe.mjs`)**: R4 マージ後最新 `codex/modern-amfv` (`3ebd29be1ff4bedd1e0d41c6200008cc8a764d6a`, 全 100 テスト / 10 群) 上のライブアプリ＋Parchment iframe で採取。

### 4.1 合成フィクスチャ比較（31.48 MiB 元データ：失敗 2 ケース + 成功 1 ケース、重複 PNG + 2 巨大 ZIP、N=3 中央値、`a67e11a` 時点）

> 注: `Payload (.bin)` はローカル packer が出力した `.bin` 合計であり、GitHub Actions 側の outer Artifact ZIP やネットワーク実転送バイトではない。`一時使用和 (source+dest)` もチェックポイント時点の 2 ディレクトリ合計サイズであり、OS 全体のプロセスピーク使用量ではない。

| 方式 | Pack 時間 (ms) | Payload (`.bin` 総量) | Parts | Case B Triage `.bin` 取得量 | Triage 復元時間 (ms) | 一時使用和 (`source+dest`) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 現行 `ci-evidence` (10 MiB 分割模擬) | 5,678.2 | 28.30 MiB | 4 | **10.00 MiB** (10,485,760 B) | 183.8 | 59.81 MiB |
| 現行 `ci-evidence` (192 MiB 上限) | 2,664.2 | 28.30 MiB | 2 | **26.41 MiB** (27,690,103 B) | 190.3 | 59.80 MiB |
| **提案 `tier1-only`（診断既定）** | **357.8** | **0.40 MiB** (-98.6%) | **1** | **0.40 MiB** (420,068 B) | **45.1** | **31.90 MiB** (-46.7%) |
| **提案 `tier1+bounded`** | **360.7** | **2.11 MiB** (-92.5%) | **2** | **0.40 MiB** (420,068 B) | **37.9** | **33.61 MiB** (-43.8%) |
| 提案 `all`（Tier-3 も保持＋Tier-1 分離） | **527.2** (-80.2%) | 28.29 MiB | 4 | **0.40 MiB** (-98.5%) | **19.4** | 59.80 MiB |

### 4.2 実 CI 失敗ジョブの index モデル比較（`#47236892473` att1 `transit-desktop`、全 6 件中 2 件失敗）

> 注: 巨大 ZIP 本体は未ダウンロード。実測の小型 index `15789808055`（正確ファイル長一覧）を用いたモデル試算（file set 不変を仮定、`~0.68 MiB` は旧 R4 前 triage+meta 見積り）。単位は `1 MiB = 1,048,576 B` / `1 MB = 1,000,000 B` で併記。

| 指標 | 現行 `ci-evidence` 実測 | Tier-1 分離 + Tier-3 保持 (`all` モデル) | Tier-1 のみ診断 (`tier1-only` モデル) |
| --- | ---: | ---: | ---: |
| 元ファイル総量 | 1,705,729,025 B (795 files) | 1,705,729,025 B | 715,765 B 相当（0.68 MiB / 0.72 MB） |
| 格納サイズ / Parts | 1,630,489,832 B (1,554.96 MiB / 1,630.49 MB), 9 parts | ~1,635,219,952 B (1,559.47 MiB), 9 parts | **~715,765 B (0.68 MiB / 0.72 MB) / 1 part**（-99.96%） |
| `guided` の 313,054 B (0.30 MiB) を読む最小 DL 量 | **201,326,822 B** (192.00 MiB / 201.33 MB, `diagnostic-03`) | **~715,765 B** (`triage-01`) | **~715,765 B** (`triage-01`) |
| 失敗 2 件 (計 630,765 B) の Triage 取得量 | **402,653,644 B** (384.00 MiB / 402.65 MB, 2 parts) | **~715,765 B** (-99.82%) | **~715,765 B** (-99.82%) |

### 4.3 実 Playwright 1.62.1 Chromium 151 トレース生成コスト比較（3 フェーズ DOM 更新・スクロール負荷、N=3 中央値、`a67e11a` 時点）

> 注: `サンプル時 tracesDir` はフェーズ完了／終了直後に計測したディレクトリ容量であり、ブラウザや Next.js 全体のシステムピーク使用量ではない。`chunk` は `tracesDir` を **-15.2%** と僅かに減らすものの、`lite` (-97.6%) / `screens` (-60.8%) に比して生成中ディスク削減が不十分かつ実行時間が最長（2,369 ms）となるため不採用とした。

| Mode | Total (ms) | `stop()` 終了処理 (ms) | サンプル時 `tracesDir` | 最終 `trace.zip` | EOCD 検査 (`screenZipEocd`) | 情報損失・評価 |
| --- | ---: | ---: | ---: | ---: | --- | --- |
| `off` (Tier 1) | **449** | **0** | **0 B** | **0 B** | — | トレースなし。R4 triage JSON/PNG/AX + `diagnostic-state.json` で補完 |
| `lite` (Tier 2 推奨軽) | **654** | **32** | **62,717 B** (-97.6%) | **9,118 B** (-99.6%) | `validEocd: true` | action 時系列・console/network・ソースあり。画面/DOM snapshot なし |
| `screens` (Tier 2 推奨中) | **1,276** | **140** | **1,040,117 B** (-60.8%) | **1,022,567 B** (-57.5%) | `validEocd: true` | 時系列＋スクリーンショットあり。重い DOM snapshot のみ省略 |
| `chunk` (`startChunk` 破棄) | 2,369 | 141 | 2,251,712 B (-15.2%) | 676,051 B (-71.9%) | `validEocd: true` | **不採用**: 出力 ZIP は減るが temp 削減が -15.2% に留まり実行時間増 |
| `phase-restart` (`stop+start`) | 1,534 | 113 | 2,791,268 B (+5.1%) | 1,042,614 B (-56.6%) | `validEocd: true` | **不採用**: `tracesDir` が `full` を超過 |
| `full` (`retain-on-failure`) | 1,589 | 209 | 2,656,584 B (基準) | 2,405,092 B (基準) | `validEocd: true` | 完全情報だが長経路失敗時に ~900 MiB 化し 30s teardown 超過 |

- **添付重複プローブ**: 512 KiB 添付 1 件付きの失敗テストで、`attachments: true`（既定）の `trace.zip` は **526,638 B**、`attachments: false` では **1,187 B**（-99.8%）。
- **実リポジトリ短期成功ケース (`runner.mjs`)**: `player-startup.spec.ts::recovers canonical startup notifications delivered before wrapper hydration::chromium` を `--trace-tier tier1` で実行し、`verdict: "diagnostic-passed"`、`acceptanceEligible: false`、port 3100 解放・既存ファイル変更ゼロを確認。

### 4.4 最新 R4 ベース（`3ebd29be1f`）での実失敗短期プローブ (`run-r4-failure-probe.mjs`)

- **対象と構成**: ライブ R4 Next.js 開発サーバ＋`iframe[src="/player.html"]`＋`AMFVFirstReviewBridge` を `1440×900`・`--trace-tier tier1` (`trace: "off"`)・`--pack-policy tier1-only` で実行（既存 `tests/e2e/*` は一切改変せず、隔離一時 spec 内でテキスト可視性不一致の短時間失敗を再現）。
- **失敗保持と非昇格**: `executionOk: false`、`verdict: "diagnostic-failed"`、`acceptanceEligible: false`、`runner` 終了コード非ゼロを保持。`trace.zip` は **0 件**（`tier3-full-trace`: 0 files / 0 omitted）。
- **採取・pack・復元の実測値**:
  - 生成ファイル: `opening-probe-accessibility.txt`（Reader + Player iframe ARIA snapshot）、`test-failed-r4-probe.json`（`expectedInput`, `inputId: "line-36"`, `inputKind`, `statusText`, DOM/clip `rect`）、`test-failed-r4-probe.png`、`first-review-runtime-observations.json`、`diagnostic-state.json`（`availability: { domState: "available", playerFrame: "available", readingTrace: "absent", rawInputState: "provided", textGeometry: "provided" }`）、Playwright `error-context.md` / `test-failed-1.png`、診断 report / provenance。
  - パック実績: 観測 **15 ファイル**（ハッシュ付き複製含む `571,188 B`）→ 内容重複排除後 **10 ユニークファイル**（`384,613 B`）を **1 part**（`diag-case-1cases-0-1-triage-01`、`tier1-triage`）合計 **`369,929 B`**（`0.35 MiB` / `0.37 MB`）へパッキングし、`packComplete: true`。
  - 復元検証: `restoreDiagnosticEvidence` で 15 パスすべてが元 SHA-256 とバイト単位で一致して復元され、`diagnostic-state.json`・`test-failed-r4-probe.json` から入力 ID / ステータス / テキスト矩形が即座に読み取れることを確認。

### 4.5 ベースラインに基づく数値目標（本実装時の提案目標・比較軸を厳密分離）

1. **Triage 取得コスト**: 失敗群から最初の原因切り分け（R4 triage JSON / PNG / AX / `error-context` / 状態 JSON）を得るための最小ダウンロード量を **201.33 MB（192.00 MiB）→ 16 MiB（16,777,216 B）ハード上限（想定・実測短期失敗では < 1 MiB〜数 MiB）** に制限する。
2. **単一ケース再現の runner 経過時間**: 失敗 4 群・5 job の再実行経過和（`#47236892473` att2: `4,295 s` = `71.6 m`）と単一ジョブ／単一ケース時間の比較軸を分離したうえで、単一ケース再検証の **1 job 上限を 20 分以内（テスト本体・setup 込）** に抑える（`ci-diagnostic-candidate.yml` では setup 5 分・diagnostic 実行 12 分・job 20 分に設定）。
3. **診断 trace 生成負荷**: 失敗再現用 Tier-2 (`lite` / `screens`) 実行時の `trace.zip` 出力と `tracingSlot` 終了時間を **30 秒上限の半分以下（15 秒未満）** に抑え、EOCD 欠損を 0 件にする。
   > ※ 課金単価・アカウント無料枠残量は未測定のため対象外とし、総課金時間やストレージ課金額の保証値とはしない。実 CI での長経路（Transit 8 分）Tier-2 出力サイズおよび実 Artifact ZIP / ネットワーク転送時間は未測定（第 7 章参照）。

---

## 5. D. 後続候補（設計メモ）

今回の `#47091690455`、`#47236892473` および R4 最終 CI `#47268705795` の API メタデータ・ステップログ分析から判明した後続調査対象（本スパイクでは群再編・timeout 延長・worker 増・silent retry・現行 Full CI 変更は一切実装していない）：

1. **実ランナー `#47268705795` で発生した `Install Chromium` 外れ値と Setup/Test 分離**:
   - **事実観測**: R4 の全 7 検証ルート自体は通過済みだった一方、`browser-e2e (power)` は `Install Chromium`（`apt` 35.1 MB 取得が ~25.1 kB/s へ低下し約 23m15s、Chromium download は約 10s）だけで **`1,420 s`（23m40s）** を要したうえ 8/9 ケース完了時点で 35 分ジョブ上限により `cancelled` となった。同 run の `browser-e2e (cinema-narrow)` も `Install Chromium` に **`1,347 s`（22m27s）** を消費して計 30m06s かかった一方、残り 8 群の `Install Chromium` は **`14 s`〜`36 s`** で完了していた（先行 `#47236892473` att1 `transit-desktop` でも同様の `720 s` / 12m00s 外れ値が発生）。
   - **分離設計の原則**: **セットアップ時間（`npm ci` / `Install Chromium`）** を **テスト本体時間・`tracingSlot` 終了処理・pack/upload 時間** と混同せず別指標として記録する。明らかな wasted setup（ハングした apt 取得の 23 分待機）を抑えるだけで、35 分ジョブキャンセルを大幅に減らせる。
   - **比較すべき対策とトレードオフ**:
     - *有界な setup timeout（低リスク・`ci-diagnostic-candidate.yml` で試作）*: `Install Chromium` に `timeout-minutes: 5` を設定し、apt 遅延ランナーで 23 分浪費してから 35 分で打ち切られる事態を防ぐ。即効性はあるが外れ値発生率自体は減らさない。
     - *Pinned Playwright Docker image / 事前構築済み deps image*: apt 遅延を根絶できる可能性がある一方、full SHA pin の保守・フォント/CJK/serif 描画や Chromium binary の `ubuntu-latest` との完全一致検証・registry 取得時間・供給網セキュリティ審査が必要。
     - *npm / Playwright バイナリキャッシュ*: Chromium 本体 (~10s) よりも apt 35.1 MB 側が支配的だった `#47268705795` では、`~/.cache/ms-playwright` キャッシュ単体では apt 遅延を解消できない。
   - **非推奨**: 本インシデントに対する無言の再試行追加（silent retry）や単純 timeout 延長。

2. **群の偏りと 25 分 / 28 分天井への接近**:
   `#47091690455` の e2e step 実時間は `cinema-narrow` `460 s`（7m40s）に対し、`home-desktop` が **`1,419 s`（23m39s）** に達し、Playwright global 上限 `1,500 s`（25m）まで **81 秒** しか余裕がない（job 全体も 25m32s）。ただし `#47268705795` の通りセットアップ外れ値が job 全体予算を圧迫するため、群構成（matrix 分割）の変更は R4 マージ後の Setup/Test 分離計測データに基づいて別途判断する。

3. **個別ケース timeout 接近**:
   `#47091690455` で `actions records a complete Brownline ride (desktop)` は **`501.3 s / 540 s`（92.8%）**、`home-desktop` の `guided` は **`379.2 s / 480 s`（79.0%）**。

4. **`tracingSlot` 30 秒打ち切りと重複添付の Full 側改善候補**:
   本番 Full の失敗時証拠改善としては、Tier-1 独立 part 分離、`playwright.config.ts` の `attachments` 重複排除、`project.timeout` と `test.setTimeout` の分離が有力候補だが、成功時全量保存・`ci-readiness` 契約を保つ独立 PR として別途審査する。

---

## 6. 操作手順（ローカル試作確認）

```sh
# 1) R4 100 テスト一覧と 10 群の動的確認
node scripts/ci-diagnostic-spike/runner.mjs --list-inventory

# 2) ループ生成ケース（classic / guided 同一行）の単一ケース選択 dry-run
node scripts/ci-diagnostic-spike/runner.mjs \
  --case "transit-fieldwork.spec.ts::guided records a complete Brownline ride (desktop)::chromium" \
  --trace-tier tier2-screens --dry-run

# 3) R4 相当短期失敗プローブ（trace: off、live アプリ＋Parchment iframe、Tier-1 pack/restore 検証）
node scripts/ci-diagnostic-spike/run-r4-failure-probe.mjs

# 4) 短期ケースの診断実行＋Tier-1 パック（strict-clean・16 MiB triage / 44 MiB payload 上限付き）
node scripts/ci-diagnostic-spike/runner.mjs \
  --strict-clean \
  --case "player-startup.spec.ts::recovers canonical startup notifications delivered before wrapper hydration::chromium" \
  --trace-tier tier1 --triage-total-limit 16777216 --max-total-payload-bytes 46137344 \
  --output /tmp/diag-out --pack-dir /tmp/diag-pack

# 5) Tier-1 のみのローカル選択復元と SHA-256 整合性検証（本番/remote 監査では --allow-local-unuploaded 禁止）
node scripts/ci-diagnostic-spike/evidence.mjs restore \
  /tmp/diag-pack/manifest.json /tmp/diag-pack /tmp/diag-restored \
  /tmp/diag-out/ci-diagnostic-provenance.json --tier tier1-triage --allow-local-unuploaded

# 6) 再現ベンチマーク（N=3）、zero-dep 単体試験、実 Playwright 100 テスト CLI プロトコル試験
node scripts/ci-diagnostic-spike/benchmark.mjs 3
node --test tests/ci/diagnostic-spike.test.mjs
node scripts/ci-diagnostic-spike/check-playwright-protocol.mjs
```

---

## 7. 未検証事項・必要な承認・R4 後の段階的採用案

### 未検証事項（実 GitHub Actions runner での未測項目）
- 実 Actions `ubuntu-latest` 上での `tier2-lite` / `tier2-screens` 実行時の長経路（Transit 8 分）実 `trace.zip` 容量・`tracingSlot` 実測・upload 所要時間。
- 実 Actions `actions/upload-artifact@v7` における part ごとの分割アップロード・GitHub API 経由の outer ZIP サイズ / SHA-256 digest / フル CRC-32 実測。
- 実 runner 上での `Install Chromium` `timeout-minutes: 5` による外れ値早期遮断の挙動。

### 実 runner 計測に進む際に必要な Owner 承認・予算上限
- **承認事項**: 本 Draft PR の再レビュー後、Astra の設計採用・実 runner 試験承認を得たうえで、独立 PR として 1 件限定の手動 `workflow_dispatch`（1 日保持、`tier1` または `tier2-*` のみ、`allow_full_trace=false` 既定）を認可すること。失敗 artifact は 1 日で自動失効させ、事前承認なしに cleanup しない。
- **最小検証予算（強制ハードキャップ）**:
  - Trial 1（Case + Tier-1 / Tier-2-screens）: 1 job 上限 20 分（Setup `timeout-minutes: 5`＋診断実行 `timeout-minutes: 12`）、artifact 保存最大 4 個（`part_01`〜`part_03`＋末尾 `index`）、payload 合計ハード上限 **44 MiB**（`46,137,344 B`、index と outer ZIP オーバーヘッドを含め目標総量 50 MiB 未満、1 日保持）。
  - 既存 Full（10 群・約 169 分経過和）や 4.84 GiB 保存は一切使わない。

### 推奨される段階的本実装順（Sol レビュー後、Astra 設計採用ベース）
> 重要: 本 Draft PR #146（~3,000 行規模の探索スパイク）をそのまま一括採用・マージせず、以下の小さなレビュー可能 PR へ分割・洗練して導入する。
1. **PR-1（Selector + Diagnostic Reporter + Identity Guard）**: 100 テスト動的棚卸しベースで、`selector` / `diagnostic-reporter`（非空一意 `selectedIds`・`expectedStatus === "passed"` 必須）・checkout/ancestry 検証・`ci-readiness` 非昇格負例テストを導入する（既存 `ci.yml` / `ci-fast.yml` 無変更）。
2. **PR-2（隔離 Diagnostic Packer / Tier-1 Triage / Receipts & Limits）**: R4 triage ファイル認識、実取得ヘルパー、`16 MiB` total triage 上限、固定 2 KiB part ヘッダ（`selectionDigest`）、`finalize` upload receipts・remote 未 upload 拒否、identity-encoded `.zip`/`.png` を独立モジュールとして導入する。
3. **PR-3（Owner 承認済みの単発手動 Diagnostic Workflow）**: `ci-diagnostic-candidate.yml` 相当をハード予算（`44 MiB` payload 上限・`allow_full_trace` ゲート・per-part アップロード＋末尾 index）で限定有効化し、実ランナーデータ（実 ZIP digest/CRC・upload 時間・長経路 Tier-2 実測）を採取する。
4. **PR-4（実測後の任意最適化・独立審査）**: Full 失敗証拠の Tier-1 分離、重複添付除去、`Install Chromium` setup 安定化、必要なら群偏り対策を、成功証拠保全・`ci-readiness` 契約を維持したまま別 PR で審査する。
