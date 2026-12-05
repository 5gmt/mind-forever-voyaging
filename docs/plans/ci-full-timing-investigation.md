# Full CI 実行時間の長期傾向と同一 head のばらつき調査報告（Read-only）

- **依頼元:** [Issue #145 コメント #7439696324](https://github.com/5gmt/mind-forever-voyaging/issues/145#issuecomment-7439696324)
- **調査実施:** Neon / Antigravity（2026-12-05、**read-only 調査**）
- **対象リポジトリ・参照時点:** `5gmt/mind-forever-voyaging` / `codex/modern-amfv` head `2315108c113ac12d3747fa7532f27a7f08b5e0c6`（診断 CI D1 #154 merge 後）
- **抽出データセット:** [Full CI 実行時間調査 — 抽出データセット（P3–D1 / 35 run-attempts）](./ci-full-timing-dataset.md)
- **スコープ・前提の維持:**
  - 本書は既存の GitHub Actions ログ・API メタデータ・git diff・リポジトリ内資料の read-only 調査記録であり、**コード変更・CI workflow/設定変更・新規 GitHub Actions 起動・`PROJECT_STATUS.md` 更新・設計採択・実装を行わない**。
  - [診断 CI の段階導入（#145 設計採択）](./ci-diagnostic-adoption.md) の前提を維持し、診断 CI D2 (#148) の追加ゲートとしない。F1 (#151)・S1 (#152) の設計待ちおよび M1 (#150) 依存をそのまま維持する。
  - 用語の区別: 本書で **診断 CI D1 / D2** は #147/#148（[ci-diagnostic-adoption.md](./ci-diagnostic-adoption.md)）を、**PR #135 委譲 D1–D3** は Transit 先行経路の監査委譲（[transit-runtime-diagnostic.md](./transit-runtime-diagnostic.md)）を指す。

---

## 要約（Executive Summary）

> [!IMPORTANT]
> **主因の切り分け（既存ログ・実 diff からの確定事項）**
> 1. **同一 head 間の逆方向ばらつき（診断 CI D1 `#47521637432` vs `#47526170639` 等）の支配的要因は、テスト開始前の `npm ci` の時点で既に観測できる「job 単位の runner 実行速度の離散的 3 帯域（Azure）＋単一高速帯（AWS）」である。**
>    - 不変 6 群において `npm ci` 秒数と `browser_step` 秒数は **Pearson r = +0.912〜+0.977** の極めて強い正相関を示し、D1 同一 head 比較で方向が動いた **9/9 群の増減方向が 100% 一致**（残り 1 群も同帯域で横ばい）。同一 `npm ci` 帯域を引いた同一 head ペア（例: R4 `home-desktop` `nc=52s` 同士）は **1,183.8s vs 1,183.0s（差 0.8s）** まで一致する。
>    - `ubuntu-26.04` の Azure browser job（単一診断除く n=187、含む n=188）では `npm ci` が **Az-Fast（36–46s、18.2%） / Az-Mid（47–56s、40.6%） / Az-Slow（57–67s、41.2%）** の三峰分布を示し、Az-Slow は Az-Fast 比 **約 1.45×–1.55×** 遅い（直近 10 群時代 `#135+` の Azure 128 件では Az-Slow 34.4%、Azure+AWS 全 144 件では 30.6%、10 群 Full 1 回あたり中央値 3 群）。一方 AWS（`us-east-1` / `us-west-2`、n=24）は全件 **41–45s** の単一高速帯に収まる（ただし AWS の通常 `apt` は Azure より 2.6× 遅い）。なお、**ログには VM SKU・CPU 型番・ハイパーバイザ競合・I/O 負荷が出力されないため、物理原因は未確定**にとどめる。
> 2. **慢性的な全般性能退行は否定されたが、R4 で「正当な経路増分（+27〜+64s）」と「不変 2041 自然経路の軽微な +3.5〜+3.9% 増」が重なり、Az-Slow 帯での 540s / 1,500s 余裕が崖際にある。**
>    - **16 件の不変短期対照ケース（Opening / PEOF 等）**は Nov 20（PR #119）〜Dec 5（D1）の全期間で**帯域内に完全横ばい（0% 変化）**（Az-Mid n=10: 中央値 `50.8s` `[50.2–51.5s]`、Az-Slow n=9: `62.6s` `[60.0–64.1s]`、AWS n=4: `46.6s` `[44.9–47.3s]`）。
>    - **不変 2041 自然経路（power / church / cinema / home、テスト本体無変更）**は T1–T3 (`1.000`) → PR #135–R1 (`1.004`) → R2–R3 (`1.008`) まで横ばいで、**R4–D1 で `1.039`（+3.5〜+3.9%、n=39）へ小幅上昇**（ただし `image 20261122.9.1` n=5 で `1.020`、`20261129.15.1` n=34 で `1.041` と image 更新との軽微な交絡は完全分離不能）。R4 で全 2041 ターン・全 `sendCommand` に同期追加された `readLiveFirstReview()` の DOM 抽出が構造候補として整合する。
>    - **Transit 7 自然経路**は PR #135 の委譲 D1–D3（Gen1→Gen2）で **-39〜-114s 短縮**された後、R4 正式評価 tail（+25 line + 2 char、11 checkpoint / 33 添付、3 言語往復、読書監査、Gen2→Gen3）で **+27〜+64s 増加**した。結果、**Az-Slow 帯（10 群 Full 1 回あたり 1〜5 群／中央値 3 群が該当）では `Guided desktop` が 540s 上限を実測超過（過去 4 件の 540s 超過は 4/4 件すべて Slow / Mid-Slow 帯）**、`Actions desktop` は 92–93%（`498–501s`）、`Home desktop` 群は 91–95%（`1,368–1,420s / 1,500s`）に達している。
> 3. **`apt` 異常遅延は `#47268705795` 単独ではなく計 5 件（2.4%）観測され、10 分超の重症 3 件すべてが `Azure/westus3`（2026-12-04、`35.1 MB` 取得）に集中していた。** また失敗時 `trace: "retain-on-failure"` の 30s 終了枠超過は直近長経路失敗の **5/6 件** で発生し、pack/upload も成功時 1 part（3–12s、中央値 6s）に対し長経路 desktop 失敗時は **4–9 parts（28–60s）** まで膨張している。

---

## 1. 抽出データセットと計測品質（Deliverable 1）

### 1.1 対象範囲とメタデータ抽出

GitHub Actions API（run / attempt / jobs / artifacts metadata）および全 35 attempt の生ログ ZIP（`logs_a{att}.zip`）を read-only で取得し、**2026-10-29（P3 merge）〜2026-12-05（診断 CI D1 pass）の 33 runs / 35 run-attempts / 343 job 行（うち実実行 browser 241 件、failed-only 引継ぎ 11 件［browser 7 件・非 browser 4 件］を明示分離）/ 2,812 個別ケース実行**を抽出した。全表は [ci-full-timing-dataset.md](./ci-full-timing-dataset.md) に収録している。

- **除外した非 browser 実行（透明性のため明記）:** `#46606451993`（PR #135 誤 branch cancel、browser 0 件）、`#45999933910`（H3 ref 末尾空白エラー、browser 0 件）、および docs-only 実行（`#42277055654` / `#42276827019` / `#42276425082`）。
- **固定依存の検証:** `package.json`・`package-lock.json`・[`playwright.config.ts`](../../playwright.config.ts) は `4a6707f`（2026-10-03）以降一度も変更されていない。全 35 attempts で **`next@16.3.0`・`react@19.2.6`・`@playwright/test@1.62.1`・`Chrome Headless Shell 151.0.7922.34 (rev v1234)`・`npm 11.17.0`・`workers=1 / retries=0 / trace=retain-on-failure`** が完全同一である。
- **インフラ側の経時変化（ログ確認済み）:**
  - **OS / Runner Image 遷移:**
    - `2026-10-29〜11-07`（P3〜F3）: `Ubuntu 24.04.5 LTS`（`ubuntu-24.04:20261025.353.1` → `20261101.360.1`）、`Node v22.23.4`
    - `2026-11-20〜11-27`（PR #119〜H3）: `Ubuntu 26.04.1 LTS` へ移行（`ubuntu-26.04:20261116.202.1` / AWS `20261116.88.1`）、`Node v22.23.5`
    - `2026-11-28〜12-04`（T1〜R4）: `ubuntu-26.04:20261122.9.1`（R1〜R4 途中から `20261129.15.1` と混在）
    - `2026-12-05`（D1）: 全 job `ubuntu-26.04:20261129.15.1`、`runner version 2.338.2`
  - **`apt` 取得容量の増加:** `20261116`–`20261122` は `21.9–22.3 MB` だったものが、2026-12-03（`R4-fail-1` 以降）は `35.1 MB` へ増加。
  - **Cloud / Region の混在:** `ubuntu-latest` は **Azure 11 リージョン（212 browser jobs）** と **AWS 2 リージョン（`us-east-1` 10 件・`us-west-2` 14 件、計 24 browser jobs）** が同一 run 内に混在して割り当てられる（残り 5 件は `#46217567010` a1 の早期 cancel でログ欠損）。

### 1.2 主要 Full CI 実行一覧（#135・R1–R4・D1 と主要起点、wall clock vs runner 積算分離）

> [!NOTE]
> **用語定義:**
> - **Wall clock（jobs）:** 当該 attempt で**実際に実行された**最初 job 開始〜最後 job 終了の経過時間（並列実行後の待ち時間）。
> - **Runner 積算（全 job / browser のみ）:** 当該 attempt で**実際に実行された** job の `(completed_at - started_at)` 合計。failed-only rerun（`*` 印）で前 attempt から引き継いだ job は除外している。

| Run ID | Att | Milestone / Label | Head (8桁) | 開始 (UTC) | 結果 | 群数 (実/継) | Wall clock | Runner 積算 (全 / Browser) | 証拠設定 (`save_evidence`) | P / F / T / I | 備考（特記事項） |
|---:|:---:|---|---|---|---|---:|---:|---:|---|---|---|
| [42248061774](https://github.com/5gmt/mind-forever-voyaging/actions/runs/42248061774) | 1 | Pre115-1grp | `22945dc7` | 11-06 15:58 | success | 1 / 0 | 49.0m (2,943s) | 49.0m / 47.6m | legacy true | 62/0/0/0 | 単一 job 時代（u24） |
| [42271260614](https://github.com/5gmt/mind-forever-voyaging/actions/runs/42271260614) | 1 | PR115-3grp | `e55b1ef2` | 11-06 18:30 | success | 3 / 0 | 18.1m (1,087s) | 41.5m / 40.1m | false | 62/0/0/0 | 3 群化（u24） |
| [42423334707](https://github.com/5gmt/mind-forever-voyaging/actions/runs/42423334707) | 1 | F3-dispatch | `8ee48a69` | 11-07 23:01 | success | 5 / 0 | 22.1m (1,325s) | 71.1m / 69.4m | true | 73/0/0/0 | 5 群化、同一 head 対（`42398617202`） |
| [44807419513](https://github.com/5gmt/mind-forever-voyaging/actions/runs/44807419513) | 1 | PR119-accepted | `5c49da31` | 11-20 20:00 | success | 5 / 0 | 21.4m (1,282s) | 77.1m / 75.0m | false | 73/0/0/0 | `ubuntu-26.04` 移行初観測 |
| [46000628519](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46000628519) | 1 | H3-accepted | `a2ca653d` | 11-27 12:40 | success | 7 / 0 | 25.6m (1,534s) | 114.3m / 112.6m | true | 84/0/0/0 | 7 群化（Home 追加） |
| [46299483694](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46299483694) | 1 | T3-accepted | `bff06277` | 11-29 19:11 | success | 9 / 0 | 36.0m (2,158s) | 157.2m / 154.8m | true | 95/0/0/0 | 旧 9 群（Transit desktop 8 件 33.5m） |
| [46352149210](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46352149210) | 1 | PR135-fail-1 | `5861220a` | 11-30 04:15 | failure | 10 / 0 | 22.6m (1,353s) | 150.9m / 149.0m | true | 94/0/1/0 | 10 群化後、Actions 540s+30s timeout（Slow 帯） |
| [46394252788](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46394252788) | 1 | PR135-fail-2 | `1d11c839` | 11-30 09:49 | failure | 10 / 0 | 23.4m (1,405s) | 160.9m / 158.8m | true | 94/0/1/0 | Guided 540s+30s timeout（Mid-Slow `nc=56s`） |
| [46598471418](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46598471418) | 1 | PR135-diag | `f100f0e4` | 12-01 07:27 | success | 1 / 0 | 8.5m (511s) | 8.5m / 8.5m | diag 1.2MB | 1/0/0/0 | 単一診断、Guided 413.110s（Mid `nc=53s`） |
| [46606624596](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46606624596) | 1 | **PR135-accepted** | `5d2800be` | 12-01 08:24 | **success** | 10 / 0 | **23.9m (1,434s)** | **152.2m / 149.7m** | **true (599.7MB/20ZIP)** | 95/0/0/0 | 委譲 D1–D3 導入。Guided 315.3s（Fast `nc=40s`） |
| [46787586194](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46787586194) | 1 | **R1-accepted** | `f7419b9a` | 12-02 01:29 | **success** | 10 / 0 | **21.9m (1,317s)** | **147.4m / 145.4m** | false | 95/0/0/0 | PR #135 と app/E2E 完全同一 |
| [46819762823](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46819762823) | 1 | R2-fail | `9d01be3d` | 12-02 05:48 | failure | 10 / 0 | 26.5m (1,592s) | 153.6m / 151.1m | false | 87/10/0/0 | 旧制御テスト assertion 失敗 10 件 |
| [46833132509](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46833132509) | 1 | **R2-accepted** | `8f7ee44d` | 12-02 07:30 | **success** | 10 / 0 | **26.1m (1,569s)** | **160.6m / 158.4m** | false | 97/0/0/0 | R2 短期 +2 件。Actions 群 apt 115.6s |
| [46840393955](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46840393955) | 1 | **R3-accepted** | `866089d7` | 12-02 08:20 | **success** | 10 / 0 | **23.2m (1,390s)** | **154.1m / 152.1m** | false | 97/0/0/0 | R2 と app/E2E 完全同一。power apt 144.8s |
| [47083370633](https://github.com/5gmt/mind-forever-voyaging/actions/runs/47083370633) | 1 | R4-fail-1 | `b693e195` | 12-03 10:10 | failure | 10 / 0 | 22.3m (1,338s) | 151.7m / 149.0m | true | 96/4/0/0 | remaining 4 件 assertion 失敗 |
| [47091690455](https://github.com/5gmt/mind-forever-voyaging/actions/runs/47091690455) | 1 | R4-image-hold | `e572fdab` | 12-03 11:00 | success | 10 / 0 | 28.2m (1,691s) | 168.8m / 166.3m | true (618.0MB/20ZIP) | 100/0/0/0 | 100 件通過・画像監査保留。Slow 帯 5 群 |
| [47236892473](https://github.com/5gmt/mind-forever-voyaging/actions/runs/47236892473) | 1 | R4-fail-rerun | `9bae092c` | 12-04 00:31 | failure | 10 / 0 | 29.8m (1,788s) | 183.4m / 180.3m | true | 95/5/0/0 | 可視性/WAIT 失敗 5 件＋**transit-desktop apt 712s** |
| [47236892473](https://github.com/5gmt/mind-forever-voyaging/actions/runs/47236892473) | 2\* | R4-fail-rerun\* | `9bae092c` | 12-04 02:40 | failure | **4 / 6** | 20.1m (1,206s) | 71.6m / 71.5m | true | 58/2/0/0 | **failed-only 混在**（6 群引継ぎ）。2 件失敗＋30s teardown |
| [47268705795](https://github.com/5gmt/mind-forever-voyaging/actions/runs/47268705795) | 1 | R4-apt-cancel | `9330a1f1` | 12-04 04:43 | cancelled | 10 / 0 | 37.5m (2,251s) | 198.4m / 196.3m | true (558.3MB/18ZIP) | 99/0/0/1 | **apt 異常 2 群（power 1405s・打切り / cinema-n 1339s）** |
| [47276092256](https://github.com/5gmt/mind-forever-voyaging/actions/runs/47276092256) | 1 | **R4-accepted** | `9330a1f1` | 12-04 05:44 | **success** | 10 / 0 | **24.3m (1,457s)** | **159.3m / 156.6m** | **true (619.3MB/20ZIP)** | 100/0/0/0 | R4 受入。tight 3 群が Fast/Fast/Mid |
| [47521637432](https://github.com/5gmt/mind-forever-voyaging/actions/runs/47521637432) | 1 | **D1-fail** | `0f205b57` | 12-05 12:48 | failure | 10 / 0 | 26.8m (1,609s) | 169.3m / 167.0m | false | 99/0/1/0 | R4 と app/E2E 同一。tight 3 群すべて Slow 帯→Guided 540s+30s |
| [47526170639](https://github.com/5gmt/mind-forever-voyaging/actions/runs/47526170639) | 1 | **D1-pass** | `0f205b57` | 12-05 13:39 | **success** | 10 / 0 | **24.4m (1,466s)** | **162.7m / 160.0m** | false | 100/0/0/0 | D1 同一 head 受入（100/100 PASS） |

> 全 35 run-attempts の完全一覧は [Table A（ci-full-timing-dataset.md）](./ci-full-timing-dataset.md#table-a-全-35-run-attempts-一覧p3-merge--d1-pass) を参照。

### 1.3 データ品質・計測上の注意点の明示（混在・打切り・丸め・欠損）

1. **failed-only rerun の混在（2 回）:**
   - `#47236892473` attempt 2（4 群実実行 / 6 群引継ぎ）と `#46217567010` attempt 2（6 群実実行 / 1 群引継ぎ）。
   - **API 上の注意点:** GitHub Actions API は引き継いだ job にも**新しい job ID と `run_attempt=2`** を付与する一方、`started_at` / `completed_at` は attempt 1 と完全一致し、`logs_a2.zip` には実実行 job のみ格納される。本集計は `started_at` 一致で `carried_over=True`（browser 7 件・非 browser 4 件）を識別し二重計上を排除した。
2. **打切り（Truncation / Cancellation、3 回）:**
   - `#47268705795`（R4 `power`）: apt 23m15s 遅延により 35 分上限で cancel、9 件中 9 件目が未完、証拠 step skip。
   - `#46256992303`（T3 `transit-desktop`）: 8 件中 7–8 件目の途中で 35 分 cancel。2 件目 Guided（`9.8m` / delta `620.3s`）のエラー詳細ブロック出力前に打ち切られたため失敗理由は `truncated_before_error_summary_in_cancelled_job` として区別。
   - `#46217567010` attempt 1（T1）: 6 群が約 10m45s で cancel（うち 5 群はログ不完全のため OS/image/cloud 欠損）。
3. **丸め誤差とタイムスタンプ仕様:**
   - Playwright `list` reporter の表示時間は **60 秒未満が 0.1 秒単位（±0.05s）、60 秒以上が 0.1 分単位（±3.0s）** に丸められる。
   - ログ行の RFC3339 タイムスタンプ差（`log_delta_sec`）はミリ秒精度だが、**群内 1 件目および失敗直後の次ケースは worker 起動・再起動時間を含む**ため非採用とし `pw` 表示値へフォールバックした。また 211 件中 2 件（`#46394252788` `transit-desktop-actions`、`#46352149210` `home-desktop`）では `Running N tests` 行がテスト 1 完了まで stdout バッファリングされていた。
   - Work 監査で復元済み `ci-test-report.json` から正確なミリ秒値が記録されている **19 件**は `exact` として優先採用し出典を付した。
4. **欠損データ:**
   - 保持期間 1 日の artifact は全 run で期限切れ済み（API 上は 0 件）。ZIP サイズ・復元ファイル数は Work 監査記録から補完。
   - `save_evidence=false` の失敗 run（`#47521637432` 等）では添付ファイル実体・`ci-test-report.json` が残っていない。
   - Runner の CPU モデル、vCPU クロック、ホスト側 CPU steal / ディスク I/O、ピークディスク消費、GitHub 課金分数・無料枠残量はログに記録されないため **未観測（未確定）**。

### 1.4 群工程別（setup / apt / Chromium / browser / teardown / pack / upload）の実測分布

`ubuntu-26.04` 実実行 browser job（n=211、単一診断 `#46598471418` 除く）の工程別分解（全 10 群時代 145 job の内訳は [Table B](./ci-full-timing-dataset.md#table-b-10-群時代135d1の全実実行-browser-job-工程分解145-jobs) を参照）:

| 工程 | サンプル数 n | 中央値 | 範囲 (min–max) | IQR (Q25–Q75) | p90 | 備考 |
|---|---:|---:|---:|---:|---:|---|
| **setup 合計（apt 異常 5 件除外）** | 206 | **85.7s** | 56.3–119.5s | 76.3–91.5s | 98.6s | setup 全体の約 61% が `npm ci` |
| └ `npm ci`（u26 全件） | 211 | **52.0s** | 36.0–67.0s | 44.5–62.0s | 64.0s | **Azure は三峰、AWS は 41–45s 単峰** |
| └ `apt` 正常（Azure u26） | 183 | **9.7s** | 6.6–31.4s | 8.9–12.6s | 17.1s | 正常時は高速 |
| └ `apt` 正常（AWS u26） | 23 | **25.3s** | 15.6–33.4s | 21.3–27.3s | 31.8s | Azure 比 **2.6×**（mirror 差と整合） |
| └ **`apt` 異常（≥100s）** | **5** | **712.1s** | **115.6–1,404.6s** | — (n<8) | — | **全体の 2.4%。重症 3 件すべて `Azure/westus3`** |
| └ Chromium 等 download | 211 | **8.3s** | 6.0–30.6s | 7.3–8.9s | 9.3s | apt 異常時も約 8–10s で安定 |
| `pw_startup`（`next dev` 起動含む） | 209\* | **5.2s** | 3.4–9.2s | 4.7–5.9s | 6.5s | \*stdout バッファ 2 件除外 |
| `browser_post`（終了後〜step 末、成功） | 190 | **0.3s** | 0.0–12.8s | 0.0–0.5s | 3.8s | 成功時はほぼゼロ |
| `browser_post`（終了後〜step 末、失敗） | 18 | **0.3s** | 0.0–32.4s | 0.0–0.5s | 0.7s | 最大 32.4s（失敗後処理） |
| Post-job cleanup | 211 | **0.3s** | 0.1–0.5s | 0.3–0.4s | 0.4s | 無視可能 |
| **証拠 step 合計（#135+ `save_evidence=true`）** | 83 | **6.0s** | 3.0–60.0s | 5.0–8.0s | 10.0s | **成功 job (n=74): 3–12s (1 part)**；短期/狭幅失敗 (n=3): 6–9s (2 parts)；**長経路 desktop 失敗 (n=6): 28–60s (4–9 parts)** |
| └ `pack`（`##[end-action]` ms） | 83 | **2.0s** | 0.6–29.7s | 1.3–3.2s | 4.4s | 成功 (n=74): 0.6–4.9s / 長経路 desktop 失敗 (n=6): **19.5–29.7s** |
| └ `upload payloads` | 83 | **2.2s** | 1.1–28.6s | 1.6–2.9s | 3.8s | 成功 (n=74): 1.1–4.0s / 長経路 desktop 失敗 (n=6): **6.9–28.6s** |
| └ `finalize` / `upload index` | 83 | **0.1s / 1.2s** | 0.0–0.2s / 0.7–1.8s | 0.1s / 0.9–1.5s | 0.1s / 1.7s | 極小 |

**`apt` 異常 5 件の全容（`#47268705795` 以外も含む。詳細は [Table C-2](./ci-full-timing-dataset.md#c-2-apt--100s-異常遅延全件5-件--211-ubuntu-2604-browser-jobs--24)）:**
1. `#47268705795`（12-04 04:46 UTC、`R4-apt-cancel`、`power`、`Azure/westus3`、`20261129.15.1`）: **1,404.6s**（`35.1 MB in 23min 15s (25.1 kB/s)`）→ 35m job 打切り
2. `#47268705795`（12-04 04:46 UTC、`R4-apt-cancel`、`cinema-narrow`、`Azure/westus3`、`20261129.15.1`）: **1,339.3s**（`35.1 MB in 22min 12s (26.3 kB/s)`）→ job 30m06s で完走
3. **`#47236892473` a1（12-04 00:34 UTC、`R4-fail-rerun`、`transit-desktop`、`Azure/westus3`、`20261122.9.1`）: 712.1s**（`35.1 MB in 11min 22s (51.5 kB/s)`）→ 4 時間前の別 run でも同じ `westus3`・同じ `35.1 MB` で発生
4. `#46840393955`（12-02 08:22 UTC、`R3-accepted`、`power`、`AWS/us-west-2`、`20261122.9.1`）: **144.8s**（`22.3 MB in 1min 57s (191 kB/s)`）
5. `#46833132509`（12-02 07:32 UTC、`R2-accepted`、`transit-desktop-actions`、`Azure/westus`、`20261122.9.1`）: **115.6s**（`22.3 MB in 1min 47s (209 kB/s)`）

---

## 2. 統計比較：同一 head ばらつき・群内分布・マイルストーン横断傾向（Deliverable 2）

### 2.1 最重要発見：job 単位の離散的 runner 速度帯域（`npm ci` との強相関）

`ubuntu-26.04` の Azure browser job（単一診断除く n=187、含む n=188）における `npm ci` 所要時間は明確な**三峰分布**を示す:
- **Az-Fast（`<47s`、実測 36–46s）:** 34 件（**18.2%** / 診断含め 18.1%）
- **Az-Mid（`47–56s`）:** 76 件（**40.6%** / 診断含め 77 件 41.0%）
- **Az-Slow（`≥57s`、実測 57–67s）:** 77 件（**41.2%** / 診断含め 41.0%。画像別では `20261116.202.1` 61.1%、`20261122.9.1` 38.1%、`20261129.15.1` 41.1%；直近 10 群時代 `#135+` では Azure 128 件中 44 件 = **34.4%**、Azure+AWS 全 144 件中 44 件 = **30.6%**）
- **AWS（`us-east-1` 10 件 / `us-west-2` 14 件、計 n=24）:** 全件 **41–45s**（Slow 帯 0 件）

そして、テスト開始前に完了する `npm ci` 秒数は、その後の `browser_step` 秒数と **全不変群で Pearson r = +0.912〜+0.977** の極めて強い相関を持つ（PR #135 受入〜D1 の成功群）:

| 群 | n | `npm ci` 範囲 | `browser_step` 範囲 | Pearson r |
|---|---:|---:|---:|---:|
| `power` | 10 | 41–66s | 540.3–745.2s | **+0.977** |
| `home-desktop` | 11 | 37–64s | 971.8–1,419.8s | **+0.975** |
| `home-narrow` | 12 | 37–63s | 523.9–773.5s | **+0.971** |
| `cinema-desktop` | 11 | 43–65s | 818.4–1,090.7s | **+0.965** |
| `church` | 11 | 37–65s | 798.7–1,201.6s | **+0.936** |
| `cinema-narrow` | 12 | 37–64s | 408.4–603.5s | **+0.912** |

さらに、**単一の 10 群 Full run 内部でも常に複数帯域が混在**する（全 10 群が実実行された 14 回すべてで、同一 run 内の `npm ci` 最大/最小比は **1.19×〜1.78×**、Az-Slow 帯に落ちる群数は **1〜5 群／中央値 3 群**）。

### 2.2 同一 head 複数 run の比較（D1・R4・H1・F3）

#### (A) 診断 CI D1 同一 head（`0f205b57`、`#47521637432` fail vs `#47526170639` pass）

| 群 | `#47521637432` (fail) `browser` / `npm ci` / Cloud・Region | `#47526170639` (pass) `browser` / `npm ci` / Cloud・Region | `browser` 比 (pass/fail) | `npm ci` 比 (pass/fail) | 方向一致 |
|---|---|---|---:|---:|:---:|
| `church` | 943.0s / 46s / Azure `centralus` | 1,201.6s / 65s / Azure `westus3` | **1.274 ↑** | **1.413 ↑** | 一致 |
| `power` | 610.0s / 53s / Azure `eastus2` | 733.9s / 63s / Azure `centralus` | **1.203 ↑** | **1.189 ↑** | 一致 |
| `remaining` | 1,195.7s / 65s / Azure `eastus` | 929.7s / 45s / AWS `us-east-1` | **0.778 ↓** | **0.692 ↓** | 一致 |
| `cinema-desktop` | 829.4s / 45s / AWS `us-east-1` | 1,074.4s / 63s / Azure `eastus` | **1.295 ↑** | **1.400 ↑** | 一致 |
| `cinema-narrow` | 496.4s / 54s / Azure `westus2` | 499.1s / 49s / Azure `westus3` | 1.006 (≈横ばい) | 0.907 (同 Mid 帯) | — |
| `home-desktop` | 1,368.5s / 61s / Azure `southcentralus` | 1,000.0s / 38s / Azure `westus3` | **0.731 ↓** | **0.623 ↓** | 一致 |
| `home-narrow` | 773.5s / 62s / Azure `centralus` | 523.9s / 37s / Azure `centralus` | **0.677 ↓** | **0.597 ↓** | 一致（**同一 region**） |
| `transit-desktop` | 1,102.9s\* / 62s / Azure `eastus` | 850.7s / 52s / Azure `westus` | **0.771 ↓** | **0.839 ↓** | 一致（\*Guided 超過） |
| `transit-desktop-actions` | 932.7s / 63s / Azure `westus2` | 790.7s / 53s / Azure `centralus` | **0.848 ↓** | **0.841 ↓** | 一致 |
| `transit-narrow` | 883.1s / 52s / Azure `eastus2` | 1,128.7s / 57s / Azure `westus` | **1.278 ↑** | **1.096 ↑** | 一致 |

- 群ごとの逆方向変化は、**方向が動いた 9/9 群すべてで `npm ci` の帯域移動方向と完全一致**する。
- さらに `transit-desktop` 群の**同一アプリ・同一 E2E コード（R4 accepted `#47276092256` vs D1 pass `#47526170639` vs D1 fail `#47521637432`）**を個別ケース別に並べると、短期制御ケースまで一様に同倍率で伸縮している:
  - `npm ci`: `42s`（1.00×）→ `52s`（1.24×）→ `62s`（**1.48×**）
  - Classic desktop: `250.2s` → `298.3s`（1.19×）→ `362.8s`（**1.45×**）
  - Guided desktop: `389.2s` → `452.1s`（1.16×）→ **540s+30s timeout**（`389.2 × 1.45 ≈ 564s > 540s`）
  - Station-only 短期負例: `9.6s` → `10.8s`（1.13×）→ `14.0s`（**1.46×**）
  - 制御テスト 3 件: `16.7 / 29.0 / 29.8s` → `18.1 / 30.4 / 32.4s`（1.05–1.09×）→ `21.7 / 36.3 / 39.1s`（**1.25–1.31×**）

#### (B) その他の同一 head 対（R4・H1・F3）
- **R4 `9330a1f1`（`#47268705795` vs `#47276092256`）:** 同帯域を引いた `home-desktop`（`nc=52s` 同士）は **1,183.8s vs 1,183.0s（差 0.8s）**、`home-narrow`（`51s` vs `52s`）は **629.1s vs 630.0s**、`cinema-desktop`（`65s` vs `62s`）は **1,067.7s vs 1,066.1s** と極めて再現性が高い。一方帯域が割れた `cinema-narrow`（`37s` vs `62s`）は **408.4s vs 603.5s（1.48×）**、`church`（`37s` vs `51s`）は **798.7s vs 995.0s（1.25×）**。
- **R4 `9bae092c`（`#47236892473` a1 vs a2、4 群再実行）:** 同帯域の `transit-desktop-actions`（`53s` vs `53s`）は **847.5s vs 843.5s**、帯域移動の `transit-narrow`（AWS `43s` → Az-Slow `64s`）は **852.9s → 1,079.7s**。
- **H1 `70fce777`（`#45964113449` vs `#45969606988`）** および **F3 `8ee48a69`（`#42398617202` vs `#42423334707`、`ubuntu-24.04`）** でも同じく、`npm ci` 帯域が一致した群はほぼ同時間、帯域が異なる群は 1.2–1.35× 変動しており、**この runner 速度帯域差は `ubuntu-24.04` 時代（11 月初頭）から継続して存在していた**。

### 2.3 短期不変対照ケース vs 不変長経路 vs 変更長経路（慢性増加の有無の分離）

#### (A) 短期不変対照ケース 16 件バスケット（Opening / PEOF / Initial-look / Introduction / Package / Startup 等）
`P3`〜`D1` の 25 回以上で共通実行された 16 件（`player-startup` 1, `opening` 2, `initial-look` 2, `peof` 1, `peof-inspection` 5, `introduction-localization` 2, `package-overlay-localization` 2, `player-measurement` 1；時系列全件は [Table D](./ci-full-timing-dataset.md#table-d-不変短期対照-16-ケース合計の時系列p3d133-run-attempts)）の合計時間を runner 帯域別に見ると、**Nov 20 (`PR #119`) 〜 Dec 5 (`D1`) で慢性増加は 0%（完全横ばい）**:
- **Az-Mid（`nc=51–54s`、n=10）:** 中央値 **50.8s**、範囲 **50.2–51.5s**、IQR **50.6–50.9s**、p90 **51.3s**（H2 `50.9s` → T3 `50.5s` → R1 `50.6s` → R3 `51.5s` → R4 `50.8s`）
- **Az-Slow（`nc=62–67s`、n=9）:** 中央値 **62.6s**、範囲 **60.0–64.1s**、IQR **62.5–62.8s**、p90 **63.2s**（PR119 `64.1s` → H3 `60.1s` → PR135 `62.5s` → R2 `62.8s` → R4 `63.2s` → D1 `62.7s`）
- **AWS（`nc=42–45s`、n=4）:** 中央値 **46.6s**、範囲 **44.9–47.3s**（H1 `46.0s` → T2 `44.9s` → PR135 `47.3s` → D1 `47.1s`）
- **旧 `ubuntu-24.04`（Oct 29–Nov 7、n=8）:** 中央値 **51.5s**、範囲 **43.6–63.4s**（同レンジ）

#### (B) 不変 2041 自然経路（`power` / `church` / `cinema-desktop` / `cinema-narrow` / `home-desktop` / `home-narrow`）
git diff 上、これら 6 群の**自然経路本体（`accept*Milestone`）は R1→R4 で無変更**（変更は `probe*Boundary` 制御テストのみ）。同一 `(group, runner-tier)` の Pre-R2 基準（`T1–T3`＋`PR135–R1` = `1.000`）に対する自然経路合計の相対比:

| マイルストーン帯 | 全件 (n / 中央値 / 範囲) | `img 20261122.9.1` のみ | `img 20261129.15.1` のみ | 制御テストの変化（同 6 群内） |
|---|---:|---:|---:|---|
| `1_PR119–H3` | n=21: **0.989** `[0.864..1.155]` | n=6: `0.991` | — | 変更なし |
| `2_T1–T3` | n=29: **1.000** `[0.957..1.028]` | n=29: `1.000` | — | 変更なし |
| `3_PR135–R1` | n=24: **1.004** `[0.977..1.051]` | n=24: `1.004` | — | 変更なし |
| `4_R2–R3` | n=12: **1.008** `[0.938..1.089]` | n=11: `1.006` | n=1: `1.019` | R2 制御テスト刷新（+6〜+13s） |
| **`5_R4–D1`** | **n=39: 1.039 `[0.905..1.147]`** | **n=5: `1.020`** | **n=34: `1.041`** | R4 制御テスト刷新（累計 +7〜+26s） |

- **解釈（根拠と限界）:** R3 までは完全横ばい（`0.989 → 1.000 → 1.004 → 1.008`）だったが、**R4 時点で +3.5%〜+3.9% の小幅シフト**が観測された（短期対照は 0% なので 2041 Simulation 経路固有）。ただし R4–D1 では `img 20261129.15.1` 比率が高く（34/39 件）、同画像内の `1122` vs `1129` 直接比較（少数サンプル）では方向が一定しないため、**+2% 程度は R4 由来、残り〜2% については画像更新との交絡が未確定**である。

#### (C) 変更された長経路：Transit 7 自然経路の 3 世代推移（失敗・timeout を除外しない全件集計）

全 7 経路・全世代の個別実行行は [Table E（ci-full-timing-dataset.md）](./ci-full-timing-dataset.md#table-e-transit-7-自然経路全-3-世代の個別実行データ全件非通過含む) を参照。

| ケース（個別上限） | Gen1: 委譲前 (T3 / #135f、136/135 line) | Gen2: 委譲 D1–D3 後 (#135a / R1–R3、136/135 line) | Gen3: R4 tail 追加 (R4 / D1、161 line+2 char / 160 line) | 帯域一致の純増分 (Gen2→Gen3) |
|---|---|---|---|---|
| **Classic desktop** (540s) | 全 n=4: med `351.0s` `[264–354]`<br>Mid `354s` / Slow `351s` | 全 n=5: med `240.0s` `[198–312]`<br>Fast `207s` / Mid `240s` / Slow `312s` | 全 n=8 (失敗 1): med `270.9s` `[240–360]` IQR `[256–296]` p90 `360s`<br>Fast `250s` / Mid `294s` / Slow `360s` | Mid **+54.0s** (+22.5%)<br>Slow **+48.0s** (+15.4%) |
| **Guided desktop** (540s) | 全 n=4 (**超過 1・打切り 1**): med `573.3s` `[409–620]`<br>通過 2 件: AWS `409s`, Slow `529s`<br>非通過 2 件: Mid `618s`(TO), Slow `620s`(打切) | 全 n=6: med `378.3s` `[315–487]`<br>Fast `323s` / Mid `379s` / Slow `487s` | 全 n=8 (**超過 1・可視性失敗 2**): med `420.0s` `[389–619]` IQR `[399–467]` p90 `619s`<br>通過 5 件: Fast `389s`, AWS `404s`, Mid `443s`<br>非通過 3 件: Fast `390s`(vis), Mid `513s`(vis+30s), **Slow `619s`(540s+30s TO)** | Fast **+66.5s** (+20.6%)<br>Mid **+64.0s** (+16.9%)<br>Slow **>540s 超過** (推定 +64〜80s) |
| **Actions desktop** (540s; Gen2 は 660s 例外) | 全 n=4 (**超過 1**): med `511.0s` `[390–588]`<br>Slow: 通過 `511s`(n=2), 超過 `588s`(n=1) | 全 n=5: med `384.0s` `[354–462]`<br>Mid `373s` / Slow `459s` | 全 n=8 (可視性失敗 2): med `443.2s` `[354–501]` IQR `[404–467]` p90 `501s`<br>通過 6 件: Fast `365s` / Mid `426s` / **Slow `500s` (92.5%)**<br>非通過 2 件: Mid `456s`/`448s`(vis+30s) | Mid **+52.6s** (+14.1%)<br>Slow **+40.7s** (+8.9%) |
| **Omission desktop** (540s) | 全 n=4: med `447.6s` `[340–474]`<br>Slow `460s` | 全 n=5: med `320.7s` `[300–396]`<br>Mid `319s` / Slow `392s` | 全 n=8: med `354.0s` `[309–422]` IQR `[339–371]` p90 `422s`<br>Fast `311s` / Mid `354s` / Slow `421s` | Mid **+35.3s** (+11.1%)<br>Slow **+29.6s** (+7.6%) |
| **Classic narrow** (540s) | 全 n=4: med `255.0s` `[210–276]`<br>Mid `234s` / Slow `276s` | 全 n=5: med `234.0s` `[198–252]`<br>Mid `201s` / Slow `240s` | 全 n=8 (WAIT 失敗 1): med `238.8s` `[180–294]` IQR `[218–273]` p90 `294s`<br>Fast `180s` / Mid `230s` / Slow `282s` | Mid **+28.7s** (+14.3%)<br>Slow **+42.0s** (+17.5%) |
| **Guided narrow** (540s) | 全 n=4: med `387.9s` `[332–427]`<br>Mid `353s` / Slow `425s` | 全 n=5: med `368.3s` `[311–381]`<br>Mid `311s` / Slow `376s` | 全 n=8: med `355.4s` `[295–428]` IQR `[337–406]` p90 `428s`<br>Fast `295s` / Mid `352s` / Slow `408s` | Mid **+40.8s** (+13.1%)<br>Slow **+32.2s** (+8.6%) |
| **Actions narrow** (540s) | 全 n=4: med `370.2s` `[316–406]`<br>Mid `342s` / Slow `402s` | 全 n=5: med `346.5s` `[295–364]`<br>Mid `296s` / Slow `356s` | 全 n=8: med `336.3s` `[270–397]` IQR `[313–382]` p90 `397s`<br>Fast `270s` / Mid `332s` / Slow `383s` | Mid **+35.5s** (+12.0%)<br>Slow **+27.2s** (+7.6%) |

**重大なリスク構造（Az-Slow 帯での余裕）:**
- 過去の 540s 個別タイムアウト 4 件（`T3-fail` Guided、`PR135-fail-1` Actions、`PR135-fail-2` Guided、`D1-fail` Guided）は **4/4 件すべて Az-Slow（`nc=62–64s`）または Mid-Slow（`nc=56s`）帯で発生**した。
- R4 受入 run `#47276092256` の余裕（Guided 72.1%、Actions 69.6%、Home 群 78.7%）は、**たまたま最狭 3 群が Fast (`42s`) / Fast (`41s`) / Mid (`52s`) を引いた結果**である。Az-Slow 帯（10 群時代 Azure job の 34.4%、10 群 Full あたり中央値 3 群）では現行 R4 コードのまま:
  - **`Guided desktop`:** **540s 上限に抵触（実測超過 `#47521637432`）**
  - **`Actions desktop`:** **498–501s / 540s（92.2–92.8%、余裕約 40s）**
  - **`Home desktop` 群全体:** **1,368–1,420s / 1,500s（91.2–94.7%、余裕 80–132s）**

---

## 3. 長経路の「正当な増分」と「意図しない増分・削減可能重複」の切り分け（Deliverable 3）

### 3.1 正当な増分（受入 coverage に見合うものであり性能退行と誤分類しない）

| 項目 | 実 diff・仕様根拠 | 実測コスト | 判断 |
|---|---|---:|---|
| **R4 正式評価 tail**（Transit 7 経路） | [`tests/e2e/first-review-acceptance.ts`](../../tests/e2e/first-review-acceptance.ts): +25 line（`ABORT` / 23× `WAIT` / `PEOF`）＋ +2 char `Space`、11 checkpoint（33 添付＋runtime JSON；非録画 4 checkpoint）、3 回の JA→EN→JA 言語往復、S/L/M＋wheel＋companion 読書監査、Classic 2 回切替 | **+27〜+64s**（Gen2→Gen3 帯域一致中央値；ローカル審査区間計測 `23.0–48.5s` と整合） | **正当な受入増分。** 経路内容が異なる Gen2 vs Gen3 を単純退行扱いしない |
| **R2/R4 制御テストの live DOM 化・新規 5 件** | [`tests/e2e/controlled-bridge.ts`](../../tests/e2e/controlled-bridge.ts)、[`tests/e2e/first-review-presentation.spec.ts`](../../tests/e2e/first-review-presentation.spec.ts) (+2)、[`tests/e2e/first-review-boundaries.spec.ts`](../../tests/e2e/first-review-boundaries.spec.ts) (+3) | 既存 4 群の制御テスト計 **+7〜+26s**、`remaining` 全体 **+50〜+100s** | **正当な受入増分。** 合成 postMessage から実 bridge 抽出・実 RESTART へ強化した対価 |
| **Guided / Actions の UI 経路操作** | [`tests/e2e/navigation-acceptance.ts`](../../tests/e2e/navigation-acceptance.ts) (`clickRouteStep`)、[`tests/e2e/transit-acceptance.ts`](../../tests/e2e/transit-acceptance.ts) (`inspectDrawer`, `inspectMapEntry`)。各移動ステップで地図ドロワー開閉＋下書き確認＋送信を行うため全マイルストーン一貫して Classic の **1.50×–1.80×** | Guided/Actions は Classic 比 **+110〜+140s**（R4 accepted 実測） | **正当な UI 検証だが構造的な時間支配要因。** 先行 111 入力の毎歩ドロワー往復が最長要因 |

### 3.2 意図しない増分・削減可能な重複の候補（根拠の強さ別に分類）

| 優先・根拠水準 | 候補箇所（実ファイル・行番号） | 構造・実測根拠 | 削減可能性と注意点 |
|---|---|---|---|
| **① 既存 trace 実測済み・現行コード残存** | **E2E 観測ヘルパーの過剰フル抽出・全履歴転送（O1/O2 候補）**<br>[`city-hall-acceptance.ts`](../../tests/e2e/city-hall-acceptance.ts#L134-L205) (`rawTrace`, `canonicalSnapshot`)<br>[`restaurant-acceptance.ts`](../../tests/e2e/restaurant-acceptance.ts#L41-L65) (`snapshot` poll)<br>[`transit-acceptance.ts`](../../tests/e2e/transit-acceptance.ts#L136-L142), [L290–L328](../../tests/e2e/transit-acceptance.ts#L290-L328)<br>[`first-review-acceptance.ts`](../../tests/e2e/first-review-acceptance.ts#L191-L238) | [`transit-runtime-diagnostic.md`](../../docs/plans/transit-runtime-diagnostic.md#L61-L85) の `#46394252788` Guided trace 解析で 5 読出し関数の API 時間和 **108.682s**（`snapshot` 42.4s / 507 回、`rawTrace` inputs 転送 37.2s / 201 回、`canonicalSnapshot` 16.0s / 376 回、`requests` 6.8s、`snapshotFrame` 6.3s）。現行 `2315108` でも `transit-acceptance.ts` の `act()` が `.requests` だけ必要な箇所で 137 ターン分の `cityHallInputs` 全量を IPC 転送し、1 ターンあたり 3–6 回のフル 80 行 `extract()` を重ねている | **高（検証対象・assertion 不変のまま削減可能）。** ただし現行委譲 D1–D3 後の正確な残存秒数は未再計測。108s 丸ごと削減できるとは見積もらない |
| **② R4 実 diff 確認＋不変 2041 経路 +3.5〜3.9% と整合** | **R4 の同期 `readLiveFirstReview()` 全ターン実行**<br>[`app/PrismEdition.tsx`](../../app/PrismEdition.tsx#L1024-L1031) (`onMessage` 内)<br>[`app/PrismEdition.tsx`](../../app/PrismEdition.tsx#L1423-L1426) (`sendCommand` 内)<br>[`app/first-review-observation.ts`](../../app/first-review-observation.ts#L178-L188) | 2041 Simulation 中は全ターンで `observeFirstReview()` が新 state を返すため、`onMessage` と `sendCommand` の双方で毎回 `AMFVFirstReviewBridge.read()`（80 行 `innerText`＋`getComputedStyle`＋`getBoundingClientRect`）が同期実行される。短期非 Simulation 対照は 0% 変化なのに対し、テスト無変更の 2041 自然経路 6 群が R4 で **+3.5〜+3.9%**（Guided +3.7% / Actions +2.9%）上昇した観測と整合（画像差交絡は未分離） | **中（要契約審査）。** `sendCommand` 側の line 判定を `activeInput().kind` の軽量参照にできるか等は R1/R4 の同期契約審査が必須。単独での実測寄与は **未確定** |
| **③ 実ソース確認・失敗ログ実測済み（通過時コストは未確定）** | **添付の 2 重書出し＋`retain-on-failure` trace 記録と 30s 終了枠**<br>[`tests/e2e/evidence-attachments.ts`](../../tests/e2e/evidence-attachments.ts#L5-L11)<br>[`playwright.config.ts`](../../playwright.config.ts#L15) | `writeFile` と `testInfo.attach({ path })` の併用により 1 ケースで **264 添付＝ディスク上 528 ファイル**（元ファイル＋`attachments/*-<sha1>` 複製）。直近長経路失敗の **5/6 件**（`46352149210`, `46394252788`, `47236892473` a1/a2, `47521637432`）で `Test timeout of 30000ms exceeded` が発生し trace ZIP が不完全／欠落。`save_evidence=true` の長経路 desktop 失敗 job (n=6) は **4–9 parts（28–60s）** を消費（成功 job n=74 は 1 part / 3–12s）。なお `ci-evidence.mjs` の pack 自体は成功時 0.6–4.9s と極めて軽い | **失敗経路・ディスク消費の削減余地は大（F1 対象）。** 一方、**通過時の実行時間**に対する `retain-on-failure` 記録負荷の秒数は全 CI が同一設定のため **既存ログからは分離不能（未確定）** |
| **④ 実ソース確認（実測寄与は未確定）** | **履歴肥大に伴う `O(N^2)` 再射影・bridge `MutationObserver` 再発火・全本文 `ariaSnapshot()`**<br>[`app/PrismEdition.tsx`](../../app/PrismEdition.tsx#L1793-L1795)<br>[`public/player-bridge.js`](../../public/player-bridge.js#L159-L210), [L346–L352](../../public/player-bridge.js#L346-L352)<br>[`tests/e2e/first-review-acceptance.ts`](../../tests/e2e/first-review-acceptance.ts#L151) | `setPresentationState` が毎ターン新オブジェクトを作るため `projectPresentationHistory` が全 N ターン（最大 161+）を毎回再計算し、React の portal 書換えが `documentElement` 監視の `MutationObserver` を再発火して `BufferWindowInner.innerText` 全量レイアウト再計算を誘発。各 checkpoint では 161 ターン DOM 全体の `ariaSnapshot()` を取得 | **寄与秒数は既存ログから未確定。** 最適化の優先順位判断には短い局所プロファイルが必要 |
| **⑤ 未観測（未確定）** | **`next dev` 開発サーバーの実行時オーバーヘッド**<br>[`playwright.config.ts`](../../playwright.config.ts#L24) | 起動自体は中央値 **5.2s** と軽微。実行中の dev-mode React 負荷や再コンパイル有無は既存ログに記録なし | **未確定。** 現行ログだけでは問題視しない |

---

## 4. 既存資料で確定した結論・未確定事項と最小対照実験の提案（Deliverable 4）

### 4.1 既存ログ・既存資料・ソースだけで言えること / 言えないこと

- **確定したこと:**
  1. D1 同一 head の逆方向ばらつきは **コード退行ではなく、job 単位の runner 実行速度帯域差（`npm ci` と r = +0.912〜+0.977）** が支配的要因である。
  2. 2026-11-20〜12-05 の期間で **全般的な慢性性能退行はない**（不変短期対照 16 件が帯域内で完全横ばい）。
  3. 現行 R4/D1 コードは **Az-Fast / Az-Mid / AWS 帯では 540s / 1,500s に収まる**が、**Az-Slow 帯（10 群 Full の 1 回あたり 1〜5 群／中央値 3 群）を引いた場合に `Guided desktop` が 540s 境界を越え、`Actions desktop`（92–93%）と `Home desktop` 群（91–95%）も上限間際になる**。
  4. `apt` 遅延は単発ではなく 2.4%（5/211 件）発生しており、10 分超の重症 3 件すべてが `Azure/westus3` の `35.1 MB` 取得だった。
  5. 失敗時の 30s teardown 超過（5/6 件）と長経路失敗時の 4–9 part 膨張（28–60s）は、テストが 540s に達していない assertion 失敗でも再現する構造問題である。
- **未確定のまま止める事項（既存ログでは判定不能）:**
  1. Azure 三峰帯域の物理原因（VM SKU・CPU 世代・ハイパーバイザ競合・I/O 負荷）— ログ出力なし。
  2. 通過ケースの所要時間に対する **`trace: "retain-on-failure"` の実オーバーヘッド秒数** — 全 CI が同一設定のため分離不可。
  3. R4 不変 2041 経路の +3.5〜+3.9% 増の内訳（`readLiveFirstReview` 等 R4 差分 vs `image 20261129.15.1` 差）。
  4. 委譲 D1–D3 後の現行コードにおける **O1/O2 読出し重複・`projectPresentationHistory`・`MutationObserver`・`ariaSnapshot`・`next dev` の各実測秒数**。

### 4.2 必要な場合に限る最小対照実験案（ローカル同一環境・要個別承認）

> [!CAUTION]
> **厳守条件:** 新規 GitHub Actions 起動・長経路の反復実行・正式 CI 設定変更・trace 設定変更・timeout 延長・retry 常態化・assertion 緩和・merge は行わない。以下は **ローカル同一環境のみ、短い対象経路・厳密な予算上限** でのみ提案し、実施は owner / Work の個別承認後に限る。

#### 実験案 A: 通過時 `trace` 記録コストとディスク消費の分離（最優先・F1 向け）
- **対象コード:** 現行 `codex/modern-amfv` head `2315108c113ac12d3747fa7532f27a7f08b5e0c6`（base `971b8f6892f3bd947406a45114d8015206636796`）、コード無変更。
- **対象経路区間:** 既存の単一中経路 1 件 — [`tests/e2e/power-station-fieldwork.spec.ts`](../../tests/e2e/power-station-fieldwork.spec.ts) の `guided records the complete Power Station fieldwork (desktop)`（67 入力、現行 CI 中央値約 110–130s。長経路 161 入力は反復しない）。
- **不変条件:** 入力列・表示・assertion・全添付出力・`workers=1`・`retries=0`・同一ローカル Node/Chromium を完全固定。
- **比較条件（既設 D1 CLI [`scripts/ci-diagnostic/runner.mjs`](../../scripts/ci-diagnostic/runner.mjs) を使用）:**
  - 条件 1: `--trace-tier tier1`（`trace: "off"`）
  - 条件 2: `--trace-tier tier2-screens`（または現行既定相当の `retain-on-failure`）
- **反復・ディスク予算:** 交互順序 **A-B-A-B（各 2 回、計 4 回、総所要目安 ~8–10 分）**。実行ごとに新規 `--output` を使用し、完了後に `du -sb` で生成サイズとピーク近傍サイズを記録して削除（総ディスク予算 **< 300 MiB**）。
- **得られる判断材料:** 通過時の `trace` 記録自体が 10% 以上効いているか（F1 で trace 方式を見直せば通過時間余裕にも寄与するか）を、長経路や Actions を使わず切り分けられる。

#### 実験案 B: R3 vs R4 の 2041 ターン当たり増分と O1/O2 残存コストの分離（任意・O1/O2 採否判断用）
- **対象コード:** 同一ローカル環境で clean worktree を切り替え、`R3` merge `a67e11aa17f41f9bf2c6fc656119377ef729085c` vs `R4` merge `3ebd29be1ff4bedd1e0d41c6200008cc8a764d6a` の **同一経路・同一テストコード区間**（`power-station-fieldwork.spec.ts` の Classic / Guided desktop、各 67 入力）を比較。
- **比較・反復・予算:** 各 head で 2 回交互（計 4 回、約 8 分、ディスク予算 **< 200 MiB**）。テスト入力・表示・証拠不変のまま、R4 の `app/PrismEdition.tsx` 変更が 2041 ターン当たり何 ms 増やしたか（画像差を完全排除して）を確定できる。

---

## 5. M1 / F1 / S1 への引継ぎ候補と Astra 設計判断論点（Deliverable 5）

### 5.1 後続タスクへの引継ぎ候補

| タスク | 本調査から引き継ぐべき具体的知見・候補 |
|---|---|
| **M1 (#150)**<br>実 runner 計測 | 1. 計測ログ項目に **`Cloud`（Azure/AWS）・`Region`・`Runner Image Version`・`npm ci` 秒数・`apt` 秒数（取得 MB / 速度）・Chromium download 秒数** を必ず併記する。<br>2. 単発 1 回の M1 結果が Az-Fast / Az-Mid / Az-Slow / AWS のどの帯域に落ちたかを位置づけることで、単発値からの過大・過小外挿を防げる。 |
| **F1 (#151)**<br>正式 Full 失敗証拠設計 | 1. **Tier-1 独立保存の強い実測根拠:** 直近長経路失敗の **5/6 件** が 30s trace 終了枠に衝突し（7.5m の assertion 失敗でも発生）、`save_evidence=true` の長経路 desktop 失敗 job (n=6) は **4–9 parts（28–60s）** を消費している（成功 job n=74 は 1 part / 3–12s）。<br>2. **添付 2 重化・trace 内再コピーの優先検証:** Guided Transit+R4 は 1 件で **264 添付（ディスク 528 ファイル）** に達しており、trace への添付再コピー回避は 30s teardown 衝突とディスク枯渇の双方に直結する。<br>3. **F1 単独の限界の明記:** 失敗証拠設計だけでは、**Az-Slow 帯での `Guided desktop` 540s 超過（通常実行時間そのもの）** は解消しない（ただし `trace` 記録自体が通過時コストを持つ場合は実験 A で確認）。 |
| **S1 (#152)**<br>setup 時間枠・再現性 | 1. **`apt` 異常の再発性:** 2.4%（5/211 件）で 100s 超、10 分超の重症 3 件はすべて **`Azure/westus3`（2026-12-04、`35.1 MB`）** で発生。単発事故ではなく再現する外部ミラー帯域低下として扱う。<br>2. **Cloud 間の非対称性:** AWS は通常 `apt` が 2.6× 遅い（25.3s vs 9.7s）一方、browser 実行は 24/24 件が高速帯。setup と browser を分離して評価する必要がある。<br>3. **通常 setup の内訳:** 正常 setup 85.7s のうち **`npm ci` が 52.0s（61%）**、`apt` 9.7s（Azure）/ 25.3s（AWS）、Chromium DL 8.3s。Chromium binary cache だけでは `apt` 異常も `npm ci` も解決しない。<br>4. **`apt` 取得量増（22.3 → 35.1 MB）:** `ubuntu-26.04` image 更新に依存して外部依存取得量自体が変動する点を事前準備 image / bounded install 比較に含める。 |

### 5.2 Astra / Work に設計判断を求める論点（簡潔版）

1. **Az-Slow 帯（10 群 Full あたり中央値 3 群）での 540s / 1,500s 境界リスクへの対処方針（timeout 延長・retry 常態化なし）:**
   - 現行 R4 コードは、テストを増やしていない D1 でも Az-Slow 帯を引いただけで `Guided desktop` が 540s 超過（`#47521637432`）、`Actions desktop` が 92–93%、`Home desktop` が 91–95% に達する。次の Part II 拡張前に、**検証対象と assertion を変えない実行時間削減（既存の O1/O2 観測読出し最適化、および R4 `readLiveFirstReview` の重複削減可否）** を独立タスクとして立てるか、あるいは M1/F1 計測後まで据え置くか。
2. **F1 (#151) と実行時間余裕改善（O1/O2 等）の責務境界:**
   - F1 は「失敗時の Tier-1 分離・trace 内添付重複・30s finalization 枠」に集中させ、通過時の実行時間短縮（O1/O2・app 毎ターン観測）は別設計タスクへ分離する方針でよいか。
3. **最小ローカル対照実験（実験案 A・B）の実施可否:**
   - 新規 Actions なし・長経路反復なし・CI 設定無変更の条件で、まずローカル D1 CLI による **実験案 A（`power` Guided 1 件での `trace off` vs `retain-on-failure` の A-B-A-B 計測）** を F1 の事前入力として実施してよいか（未確定のまま M1 を待つか）。
