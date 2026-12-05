# Full CI 実行時間の長期傾向と同一 head のばらつき調査報告（Read-only）

- **依頼元:** [Issue #145 コメント #7439696324](https://github.com/5gmt/mind-forever-voyaging/issues/145#issuecomment-7439696324)（Refs #145）
- **調査実施:** Neon / Antigravity（分析基準日: 2026-12-05、**read-only 調査**）
- **分析基準時点（固定）:** `5gmt/mind-forever-voyaging` / `codex/modern-amfv` head `2315108c113ac12d3747fa7532f27a7f08b5e0c6`（診断 CI D1 #154 merge 後）
- **抽出データセット・再現レシピ:** [Full CI 実行時間調査 — 抽出データセット（P3–D1 / 35 run-attempts）](./ci-full-timing-dataset.md)
- **スコープ・前提の維持:**
  - 本書は既存の GitHub Actions ログ・API メタデータ・git diff・リポジトリ内資料の read-only 調査記録であり、**コード変更・CI workflow/設定変更・新規 GitHub Actions 起動・`PROJECT_STATUS.md` 更新・設計採択・実装を行わない**。
  - [診断 CI の段階導入（#145 設計採択）](./ci-diagnostic-adoption.md) の前提を維持し、診断 CI D2 (#148)・D3 (#149)・M1 (#150) の追加ゲートとしない。F1 (#151)・S1 (#152) の設計待ちおよび M1 依存をそのまま維持する。
  - 用語の区別: 本書で **診断 CI D1 / D2 / D3** は #147/#148/#149（[ci-diagnostic-adoption.md](./ci-diagnostic-adoption.md)）を、**PR #135 委譲 D1–D3** は Transit 先行経路の監査委譲（[transit-runtime-diagnostic.md](./transit-runtime-diagnostic.md)）を指す。

---

## 要約（Executive Summary）

> [!IMPORTANT]
> **既存ログ・実 diff からの主要観測と切り分け**
> 1. **同一 head 間の逆方向ばらつき（診断 CI D1 `#47521637432` vs `#47526170639` 等）は、テスト開始前の `Install dependencies`（`npm ci`）step 経過秒数と極めて強い正の連関を持つ job 単位の実行速度差が有力な説明要因となっている。**
>    - 不変 6 群の成功実行（`run_id >= 46606624596`）において、`npm ci` API step 秒数と後続 `browser_step` 秒数は **Pearson r = +0.912〜+0.977**（Table B-1 1 桁丸め値再計算では `+0.913〜+0.977`）の強い正相関を示す。D1 同一 head 比較（全 10 群）では単純符号一致 **9/10**（タイムアウト群除く完走 9 群で **8/9**）、`|Δbrowser| < 1%` の近傍横ばい 1 群（`cinema-narrow`: `browser +0.55%` / `npm ci -9.26%`）を除いた 9 群で **9/9 一致**（完走 8 群で **8/8**）。同帯域を引いた同一 head ペア（例: R4 `home-desktop` `nc=52s` 同士）は **1,183.8s vs 1,183.0s（差 0.8s）** まで一致した。
>    - `ubuntu-26.04` Azure browser job（単一診断除く n=187）の `npm ci` 1 秒度数分布（[Table C-1](./ci-full-timing-dataset.md#c-1-ubuntu-2604-browser-job-の-npm-ci-1-秒ヒストグラム単一診断除く-n211)）には `44–45s`・`55s`・`59s` の 0 件の谷があり、事後区分 **Az-Fast（`<47s`、18.2%） / Az-Mid（`47–56s`、40.6%） / Az-Slow（`≥57s`、41.2%）**（±1–2s 閾値感度: Slow 38.0–43.9%；10 群時代 `#135+` の Azure 128 件では Slow 34.4%、10 群 Full 14 回あたり 1〜5 群／中央値 3 群）として強いまとまりを観測した。一方 AWS（`us-east-1` / `us-west-2`、n=24）は全件 **41–45s**（ただし通常 `apt` は Azure 比 2.6× 遅い）。**ログには VM SKU・CPU 型番・ハイパーバイザ競合・I/O 負荷が出力されないため、これら事後帯域の物理原因は未確定**とし、事前速度代理指標（pre-test speed proxy）として扱う。
> 2. **観測された不変短期対照 16 件の帯域一致比較では広範な慢性増加傾向は見られない一方、R4 では「正当な経路増分（完走帯域一致差 +27.3〜+66.5s）」と「不変 2041 自然経路 6 群の +2.6〜+3.9% の上昇連関」が重なり、`Az-Slow` 帯での 540s / 1,500s 余裕が逼迫している。**
>    - **不変短期対照 16 件（Opening / PEOF 等、33 run-attempts）:** Nov 20〜Dec 5 の `Az-Mid`（n=10: 中央値 `50.8s` `[50.2–51.5s]`）、`Az-Slow`（n=9: `62.6s` `[60.0–64.1s]`）、`AWS`（n=4: `46.5s` `[44.9–47.3s]`）、`Az-Fast`（n=2: `43.1s` / `46.4s`）で明確な単調増加傾向は観測されない（小標本・記述的対照であり微細な変化や他経路の退行を完全否定するものではない）。
>    - **テスト本体無変更の 2041 自然経路 6 群（power / church / cinema / home）:** T1–R1 同一 `(group, tier)` 基準中央値に対する比は `1_PR119–H3` `0.989` → `2_T1–T3` `1.000` → `3_PR135–R1` `1.004` → `4_R2–R3` `1.009`（n=15）から、**`5_R4–D1`（n=39）で全行中央値 `1.039`（+3.9%）・群均等中央値 `1.026`（+2.6%）へ上昇連関**。同一画像 `20261122.9.1` 内（n=5、中央値 `1.020`）はアプリ側候補を示唆するが標本数が極めて小さく、R4 アプリ変更と `image 20261129.15.1` 更新の寄与割合は分離不能（未確定）。
>    - **Transit 7 自然経路（完走通過のみの帯域一致比較）:** PR #135 委譲 D1–D3（Gen1→Gen2）で **-33.0〜-114.0s** 短縮後、R4 正式評価 tail（Gen2→Gen3）で **+27.3〜+66.5s** 増加した。過去 540s 超過事象 4 件（**確定 540s タイムアウト 3 件＋打切り前 `9.8m`/delta `620.3s` 超過観測 1 件**）は 4 件とも `Az-Slow` または `Az-Mid` 上端（`nc=56s`）で発生しており、現行 R4/D1 は `Az-Slow` 帯で `Guided desktop` が 540s 超過（`#47521637432`）、`Actions desktop` が 92.2–92.8%（`498.0–501.3s`）、`Home desktop` 群が 91.2–94.7%（`1,368.5–1,419.8s / 1,500s`）に達している（4 件の履歴から将来発生確率は推定しない）。
> 3. **`apt >= 100s` 遅延は標本頻度 5/211 件（2.4%）観測され、10 分超 3 件はすべて 2026-12-04 の 4.2 時間内に `Azure/westus3`（`35.1 MB` 取得）へ時間集中していた（非独立クラスタであり恒久的 mirror 欠陥の証明ではない）。** また 10 群時代（`#135〜D1`）の desktop Transit 長経路失敗全 8 ケース中 **6/8 ケース（6/7 jobs；R4–D1 のみでは 4/6 ケース、4/5 jobs）** で `Test timeout of 30000ms exceeded.` が発生し、`save_evidence=true` の pack+upload も成功 job（n=74: 1 part / 3–12s）に対し長経路 desktop 失敗 job（n=6）は **4–9 parts（28–60s）** まで膨張している。

---

## 1. 抽出データセットと計測品質（Deliverable 1）

### 1.1 対象範囲・母集団内訳と固定依存の確認

GitHub Actions API（run / attempt / jobs / artifacts metadata）および全 35 attempt の生ログ ZIP（`logs_a{att}.zip`）を read-only で取得し、**2026-10-29（P3 merge）〜2026-12-05（診断 CI D1 pass）の 33 runs / 35 run-attempts** を抽出した。母集団・除外件数の完全な照合表および抽出・集計レシピは [ci-full-timing-dataset.md（§1・§2）](./ci-full-timing-dataset.md#2-母集団除外内訳表population-accounting) に収録している。

- **母集団の照合（要約）:**
  - API 全 job 行 **343** = 実実行非 browser **91** + failed-only 引継ぎ非 browser **4** + failed-only 引継ぎ browser **7**（`#47236892473` a2 の 6 群＋`#46217567010` a2 の 1 群）+ **実実行 browser 241**。
  - 実実行 browser **241** = `ubuntu-24.04` **24** + `ubuntu-26.04` Full **211**（Azure **187** + AWS **24**）+ `ubuntu-26.04` 単一診断 `#46598471418` **1** + 早期 cancel ログ欠損（`#46217567010` a1）**5**。
  - 10 群時代（`run_id >= 46352149210`、`#135〜D1`）の実実行 browser **145** = Full 10 群 × 14 回（140）+ `#47236892473` a2 再実行（4）= **144**（単一診断除く）+ 単一診断 **1**。
  - 個別テストケース: ログ上の期待数 **2,823** = 実実行 **2,812**（passed 2,785 / failed 24 / timedOut 3）+ 打切りによる未着手・中断 **11**（`#47268705795` `power` 1、`#46256992303` `transit-desktop` 2、`#46217567010` a1 `remaining` 8；ログ欠損 5 job は期待数未出力）。
  - 除外した非 browser 実行: `#46606451993`（誤 branch cancel）、`#45999933910`（ref 末尾空白エラー）、docs-only 3 件（`#42277055654` / `#42276827019` / `#42276425082`）。
- **固定依存の検証:** `package.json`・`package-lock.json`・[`playwright.config.ts`](../../playwright.config.ts) は `4a6707f`（2026-10-03）以降一度も変更されていない。全 35 attempts で **`next@16.3.0`・`react@19.2.6`・`@playwright/test@1.62.1`・`Chrome Headless Shell 151.0.7922.34 (rev v1234)`・`npm 11.17.0`・`workers=1 / retries=0 / trace=retain-on-failure`** が完全同一である。
- **インフラ側の経時変化（ログ確認済み）:**
  - **OS / Runner Image 遷移:** `10/29〜11/07` `Ubuntu 24.04.5 LTS`（`Node v22.23.4`）→ `11/20〜11/27` `Ubuntu 26.04.1 LTS`（`20261116.202.1` / AWS `20261116.88.1`、`Node v22.23.5`）→ `11/28〜12/04` `20261122.9.1`（R1〜R4 途中から `20261129.15.1` 混在）→ `12/05` 全 job `20261129.15.1`、`runner 2.338.2`。
  - **`apt` 取得容量の増加:** `20261116`–`20261122` の `21.9–22.3 MB` から、2026-12-03（`R4-fail-1` 以降）は `35.1 MB` へ増加。
  - **Cloud / Region の混在:** `ubuntu-latest` は **Azure 11 リージョン（212 browser jobs）** と **AWS 2 リージョン（`us-east-1` 10 件・`us-west-2` 14 件、計 24 browser jobs）** が同一 run 内に混在して割り当てられる（残り 5 件は `#46217567010` a1 の早期 cancel でログ欠損）。

### 1.2 主要 Full CI 実行一覧（#135・R1–R4・D1 と主要起点、wall clock vs runner 積算分離）

> [!NOTE]
> **用語定義:**
> - **Wall clock（jobs）:** 当該 attempt で**実際に実行された**全 job の最初開始〜最後終了の経過時間。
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
| [46394252788](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46394252788) | 1 | PR135-fail-2 | `1d11c839` | 11-30 09:49 | failure | 10 / 0 | 23.4m (1,405s) | 160.9m / 158.8m | true | 94/0/1/0 | Guided 540s+30s timeout（`Az-Mid` 上端 `nc=56s`） |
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

> 全 35 run-attempts の完全 40 桁 head/base SHA を含む一覧は [Table A（ci-full-timing-dataset.md）](./ci-full-timing-dataset.md#table-a-全-35-run-attempts-一覧p3-merge--d1-pass完全-40-桁-sha-収録) を参照。

### 1.3 データ品質・計測上の注意点の明示（混在・打切り・丸め・欠損）

1. **failed-only rerun の混在（2 回）:** `#47236892473` a2（browser 4 群実実行 / 6 群引継ぎ）と `#46217567010` a2（6 群実実行 / 1 群引継ぎ）。GitHub Actions API は引継ぎ job にも新 `job_id` と `run_attempt=2` を付与する一方、`started_at` は attempt 1 と完全一致し `logs_a2.zip` には未格納となる。本集計は `started_at` 一致で `carried_over=True`（browser 7 件・非 browser 4 件）を識別し二重計上を排除した。
2. **打切り（Truncation / Cancellation、3 回）:** `#47268705795`（R4 `power`、9 件目未着手・証拠 skip）、`#46256992303`（T3 `transit-desktop`、7–8 件目未着手；2 件目 Guided はエラー要約出力前に打切り）、`#46217567010` a1（T1、6 群が約 10m45s で打切り・うち 5 群ログ欠損）。
3. **時間定義・丸め誤差・`log_delta` の範囲:**
   - **`npm ci` 秒数:** Jobs API の `Install dependencies` step 経過時間（1 秒分解能の整数丸め。例: `37.5s → 38s`）であり、`npm` 自身の標準出力 `added N packages in Xs`（`37s`）とは 0–2s 異なり得る。
   - **`browser_step_sec`:** browser step 開始行〜`Pack evidence` 開始行（`save_evidence=false` 時は `Post job cleanup.`）の RFC3339 差であり、**`pw_startup`（`next dev` 起動含む）・全テスト・テスト間ギャップ/teardown/cleanup・`browser_post` のすべてを含む**。
   - **個別ケース時間と `log_delta` の限界:** Playwright `list` reporter 表示は `60s` 未満が `±0.05s`、`60s` 以上が `0.1m = ±3.0s` 丸め。ログ行の RFC3339 差（`delta`）は群内 1 件目と失敗直後の次ケースを除外して採用しているが、**直前ケースが成功であっても `delta` にはケース間ギャップ・fixture 準備・当該ケースの teardown/cleanup が含まれる**。特にタイムアウト・失敗ケースでは teardown 枠まで合算される（例: D1 Guided は Playwright 表示 `9.8m`［約 588s］に対し `delta = 619.4s` であり、`619.4s` がテスト本体所要時間ではない）。Work 監査で復元済み `ci-test-report.json` から確認できた **19 件**は `exact` として優先採用している。また 211 件中 2 件（`#46394252788` `transit-desktop-actions`、`#46352149210` `home-desktop`）では `Running N tests` 行がテスト 1 完了まで stdout バッファリングされていた。
   - **分位点の表記規約:** 全層で `n`・中央値・範囲（min–max）を基本とし、**IQR（inclusive 四分位）および p90（nearest-rank `ceil(0.9*n)`）は `n >= 20` の層にのみ併記**する。
4. **欠損データ:** 保持期間 1 日の artifact は全 run で期限切れ済み（ZIP サイズ・復元ファイル数・`exact` 19 件は Work 監査記録から補完）。`save_evidence=false` の失敗 run には添付・`ci-test-report.json` が残っていない。Runner の CPU モデル・vCPU クロック・CPU steal・ディスク I/O・ピークディスク消費・課金分数・無料枠残量はログ未出力のため **未観測（未確定）**。

### 1.4 群工程別（setup / apt / Chromium / browser / teardown / pack / upload）の実測分布

`ubuntu-26.04` 実実行 browser job（n=211、単一診断 `#46598471418` 除く）の工程別分解（全 241 実実行 browser job の生データは [Table B](./ci-full-timing-dataset.md#table-b-全実実行-browser-job-工程分解全-241-jobsjob_id-付き) を参照）:

| 工程 | サンプル数 n | 中央値 | 範囲 (min–max) | IQR (n≥20 のみ) | p90 (n≥20 のみ) | 備考 |
|---|---:|---:|---:|---:|---:|---|
| **setup 合計（apt 異常 5 件除外）** | 206 | **85.7s** | 56.3–119.5s | 76.3–91.5s | 98.6s | setup 全体の約 61% が `npm ci` |
| └ `npm ci`（API step、u26 全件） | 211 | **52.0s** | 36.0–67.0s | 44.5–62.0s | 64.0s | Azure 3 帯域 / AWS 41–45s（[Table C-1](./ci-full-timing-dataset.md#c-1-ubuntu-2604-browser-job-の-npm-ci-1-秒ヒストグラム単一診断除く-n211)） |
| └ `apt` 正常（Azure u26） | 183 | **9.7s** | 6.6–31.4s | 8.9–12.6s | 17.1s | 正常時は高速 |
| └ `apt` 正常（AWS u26） | 23 | **25.3s** | 15.6–33.4s | 21.3–27.3s | 31.8s | Azure 比 **2.6×** |
| └ **`apt` 異常（≥100s）** | **5** | **712.1s** | **115.6–1,404.6s** | — | — | **標本頻度 5/211 (2.4%)**。重症 3 件は 12/04 の `westus3` 時間クラスタ |
| └ Chromium 等 download | 211 | **8.3s** | 6.0–30.6s | 7.3–8.9s | 9.3s | apt 異常時も約 8–10s で安定 |
| `pw_startup`（`next dev` 起動含む） | 209\* | **5.2s** | 3.4–9.2s | 4.7–5.9s | 6.5s | \*stdout バッファ 2 件除外 |
| `browser_post`（終了後〜step 末、成功） | 190 | **0.3s** | 0.0–12.8s | 0.0–0.5s | 3.8s | 成功時はほぼゼロ |
| `browser_post`（終了後〜step 末、失敗） | 18 | **0.3s** | 0.0–32.4s | — | — | 最大 32.4s（失敗後処理） |
| Post-job cleanup | 211 | **0.3s** | 0.1–0.5s | 0.3–0.4s | 0.4s | 無視可能 |
| **証拠 step 合計（#135+ `save_evidence=true`）** | 83 | **6.0s** | 3.0–60.0s | 5.0–8.0s | 10.0s | 成功 (n=74): 3–12s (1p)；短期/狭幅失敗 (n=3): 6–9s (2p)；長経路 desktop 失敗 (n=6): **28–60s (4–9p)** |
| └ `pack`（`##[end-action]` ms） | 83 | **2.0s** | 0.6–29.7s | 1.3–3.2s | 4.4s | 成功 (n=74): 0.6–4.9s / 長経路 desktop 失敗 (n=6): **19.5–29.7s** |
| └ `upload payloads` | 83 | **2.2s** | 1.1–28.6s | 1.6–2.9s | 3.8s | 成功 (n=74): 1.1–4.0s / 長経路 desktop 失敗 (n=6): **6.9–28.6s** |
| └ `finalize` / `upload index` | 83 | **0.1s / 1.2s** | 0.0–0.2s / 0.7–1.8s | 0.1s / 0.9–1.5s | 0.1s / 1.7s | 極小 |

**`apt >= 100s` 遅延 5 件とリージョン別母数（[Table C-3](./ci-full-timing-dataset.md#c-3-cloud--region-別-apt-母数と異常件数u26-単一診断除く-n211) / [Table D-3](./ci-full-timing-dataset.md#d-3-apt--100s-異常遅延全件5-件--211-ubuntu-2604-browser-jobs--24)）:**
- 観測された `apt >= 100s` は **5/211 件（標本頻度 2.4%）**:
  1. `#47268705795`（12-04 04:46 UTC、`power`、`Azure/westus3`、`20261129.15.1`）: **1,404.6s**（`35.1 MB`, `25.1 kB/s`）→ 35m 打切り
  2. `#47268705795`（12-04 04:46 UTC、`cinema-narrow`、`Azure/westus3`、`20261129.15.1`）: **1,339.3s**（`35.1 MB`, `26.3 kB/s`）→ 30m06s 完走
  3. `#47236892473` a1（12-04 00:34 UTC、`transit-desktop`、`Azure/westus3`、`20261122.9.1`）: **712.1s**（`35.1 MB`, `51.5 kB/s`）
  4. `#46840393955`（12-02 08:22 UTC、`power`、`AWS/us-west-2`、`20261122.9.1`）: **144.8s**（`22.3 MB`, `191 kB/s`）
  5. `#46833132509`（12-02 07:32 UTC、`transit-desktop-actions`、`Azure/westus`、`20261122.9.1`）: **115.6s**（`22.3 MB`, `209 kB/s`）
- **解釈の限界:** `Azure/westus3` は母数 23 件中 20 件の正常中央値が **8.7s**（Azure 全リージョン中最速級）であり、重症 3 件は 2026-12-04 の **4.2 時間内に集中した非独立な時間クラスタ** である。したがって本観測は「`westus3` の恒久的異常」や「mirror 原因の確定」ではなく、「`apt` 外部取得が十数分〜20 分超まで劣化する事象が実運用で起こり得る」ことの記録として扱う。

---

## 2. 統計比較：同一 head ばらつき・群内分布・マイルストーン横断傾向（Deliverable 2）

### 2.1 job 単位の観測速度帯域（事後区分）と `npm ci` 事前代理指標との強相関

`ubuntu-26.04` Azure browser job（単一診断除く n=187）の `npm ci` API step 秒数の 1 秒度数分布（[Table C-1](./ci-full-timing-dataset.md#c-1-ubuntu-2604-browser-job-の-npm-ci-1-秒ヒストグラム単一診断除く-n211)）では、`36–43s`（32 件）、`51–54s`（64 件）、`61–66s`（68 件）に 3 つの高密度帯が現れ、`44–45s`・`55s`・`59s` が 0 件となる。これを事後的に区切った 3 帯域と閾値感度（[Table C-2](./ci-full-timing-dataset.md#c-2-azure-npm-ci-事後閾値の感度分析u26-単一診断除く-n187)）:

- **Az-Fast（`<47s`、実測 36–46s）:** 34 件（**18.2%**；`<45s`〜`<48s` 感度で 17.1–19.3%）
- **Az-Mid（`47–56s`）:** 76 件（**40.6%**；感度範囲 38.0–43.9%；診断 `#46598471418` 53s を含むと 77/188 = 41.0%）
- **Az-Slow（`≥57s`、実測 57–67s）:** 77 件（**41.2%**；`≥56s`〜`≥59s` 感度で 38.0–43.9%；画像別では `20261116.202.1` 61.1%、`20261122.9.1` 38.1%、`20261129.15.1` 41.1%；直近 10 群時代 `#135+` の Azure 128 件中 44 件 = **34.4%**、Azure+AWS 全 144 件中 44 件 = **30.6%**）
- **AWS（`us-east-1` 10 件 / `us-west-2` 14 件、計 n=24）:** 全件 **41–45s**（Slow 帯 0 件）

※ これらは **事後的に設定した観測帯域（observed bands）** であり、物理的な VM クラスを証明したものではない（`46–50s` や `56–58s` には境界観測が存在する）。

テスト開始前に完了する `npm ci` API step 秒数と後続 `browser_step` 秒数の相関（条件: `run_id >= 46606624596`［`PR135-accepted`〜`D1-pass`］の **成功実行のみ**、テスト本体無変更の 6 群）:

| 群 | n | `npm ci` 範囲 | `browser_step` 範囲 | Pearson r（CSV 3 桁値 / Table B 1 桁値） |
|---|---:|---:|---:|---:|
| `power` | 10 | 41–66s | 540.3–745.2s | **+0.977** / +0.977 |
| `home-desktop` | 11 | 37–64s | 971.8–1,419.8s | **+0.975** / +0.975 |
| `home-narrow` | 12 | 37–63s | 523.9–773.5s | **+0.971** / +0.971 |
| `cinema-desktop` | 11 | 43–65s | 818.4–1,090.7s | **+0.965** / +0.965 |
| `church` | 11 | 37–65s | 798.7–1,201.6s | **+0.936** / +0.936 |
| `cinema-narrow` | 12 | 37–64s | 408.4–603.5s | **+0.912** / +0.913 |

- **統計上の制約の明記:** 上表は選択された 6 群の成功 job のみを用いた記述的相関であり、日付・runner image・Cloud/Region・R2/R4 の制御テスト差分および同一 run 内の job 間依存（within-run dependence）を完全には統制していない。それでもテスト実行前の `npm ci` 経過秒数が後続 browser 実行速度の極めて強い事前代理指標（pre-test speed proxy）であることは頑健である。
- **単一 run 内の混在:** 全 10 群が実実行された 14 回すべてで、同一 run 内の `npm ci` 最大/最小比は **1.19×〜1.78×**、Az-Slow 帯に落ちる群数は **1〜5 群／中央値 3 群** だった。

### 2.2 同一 head 複数 run の比較（D1・R4・H1・F3）

#### (A) 診断 CI D1 同一 head（`0f205b57`、`#47521637432` fail vs `#47526170639` pass）

| 群 | `#47521637432` (fail) `browser` / `npm ci` / Cloud・Region | `#47526170639` (pass) `browser` / `npm ci` / Cloud・Region | `Δbrowser` (pass/fail) | `Δnpm ci` (pass/fail) | 単純符号一致 |
|---|---|---|---:|---:|:---:|
| `church` | 943.0s / 46s / Azure `centralus` | 1,201.6s / 65s / Azure `westus3` | **+27.4%** (1.274×) | **+41.3%** (1.413×) | 一致 |
| `power` | 610.0s / 53s / Azure `eastus2` | 733.9s / 63s / Azure `centralus` | **+20.3%** (1.203×) | **+18.9%** (1.189×) | 一致 |
| `remaining` | 1,195.7s / 65s / Azure `eastus` | 929.7s / 45s / AWS `us-east-1` | **-22.2%** (0.778×) | **-30.8%** (0.692×) | 一致 |
| `cinema-desktop` | 829.4s / 45s / AWS `us-east-1` | 1,074.4s / 63s / Azure `eastus` | **+29.5%** (1.295×) | **+40.0%** (1.400×) | 一致 |
| `cinema-narrow` | 496.4s / 54s / Azure `westus2` | 499.1s / 49s / Azure `westus3` | **+0.55%** (1.006×) | **-9.26%** (0.907×) | **不一致**（`|Δbr|<1%`・同 Mid 帯） |
| `home-desktop` | 1,368.5s / 61s / Azure `southcentralus` | 1,000.0s / 38s / Azure `westus3` | **-26.9%** (0.731×) | **-37.7%** (0.623×) | 一致 |
| `home-narrow` | 773.5s / 62s / Azure `centralus` | 523.9s / 37s / Azure `centralus` | **-32.3%** (0.677×) | **-40.3%** (0.597×) | 一致（**同一 region**） |
| `transit-desktop`\* | 1,102.9s\* / 62s / Azure `eastus` | 850.7s / 52s / Azure `westus` | **-22.9%**\* (0.771×) | **-16.1%** (0.839×) | 一致（\*Guided 540s+30s 超過） |
| `transit-desktop-actions` | 932.7s / 63s / Azure `westus2` | 790.7s / 53s / Azure `centralus` | **-15.2%** (0.848×) | **-15.9%** (0.841×) | 一致 |
| `transit-narrow` | 883.1s / 52s / Azure `eastus2` | 1,128.7s / 57s / Azure `westus` | **+27.8%** (1.278×) | **+9.6%** (1.096×) | 一致 |

- **方向一致の厳密集計:**
  - 全 10 群の単純符号一致: **9/10**（タイムアウトを含む `transit-desktop` を除いた完走 9 群では **8/9**）。
  - 明示的近傍横ばい許容幅（`|Δbrowser| < 1%` の `cinema-narrow` `+0.55%` を横ばい除外）の下では **9/9**（完走 8 群では **8/8**）。
- さらに `transit-desktop` 群の**同一アプリ・同一 E2E コード（R4 accepted `#47276092256` vs D1 pass `#47526170639` vs D1 fail `#47521637432`）**を個別ケース別に並べると、短期制御ケースまで一様に同方向で伸縮している:
  - `npm ci`（API step）: `42s`（1.00×）→ `52s`（1.24×）→ `62s`（**1.48×**）
  - Classic desktop: `250.2s` → `298.3s`（1.19×）→ `362.8s`（**1.45×**）
  - Guided desktop: `389.2s` → `452.1s`（1.16×）→ **540s+30s timeout**（`389.2 × 1.45 ≈ 564s > 540s`）
  - Station-only 短期負例: `9.6s` → `10.8s`（1.13×）→ `14.0s`（**1.46×**）
  - 制御テスト 3 件: `16.7 / 29.0 / 29.8s` → `18.1 / 30.4 / 32.4s`（1.05–1.09×）→ `21.7 / 36.3 / 39.1s`（**1.25–1.31×**）

#### (B) その他の同一 head 対（R4・H1・F3）
- **R4 `9330a1f1`（`#47268705795` vs `#47276092256`）:** 同帯域を引いた `home-desktop`（`nc=52s` 同士）は **1,183.8s vs 1,183.0s（差 0.8s）**、`home-narrow`（`51s` vs `52s`）は **629.1s vs 630.0s**、`cinema-desktop`（`65s` vs `62s`）は **1,067.7s vs 1,066.1s**。帯域が割れた `cinema-narrow`（`37s` vs `62s`）は **408.4s vs 603.5s（1.48×）**、`church`（`37s` vs `51s`）は **798.7s vs 995.0s（1.25×）**。
- **R4 `9bae092c`（`#47236892473` a1 vs a2、4 群再実行）:** 同帯域の `transit-desktop-actions`（`53s` vs `53s`）は **847.5s vs 843.5s**、帯域移動の `transit-narrow`（AWS `43s` → Az-Slow `64s`）は **852.9s → 1,079.7s**。
- **H1 `70fce777`（`#45964113449` vs `#45969606988`）** および **F3 `8ee48a69`（`#42398617202` vs `#42423334707`、`ubuntu-24.04`）** でも同じく、同帯域群はほぼ同時間、異帯域群は 1.2–1.35× 変動しており、**job 単位の速度帯域差は `ubuntu-24.04` 時代（11 月初頭）から継続して観測されていた**。

### 2.3 短期不変対照ケース vs テスト本体無変更の 2041 自然経路 vs 変更された長経路

#### (A) 不変短期対照 16 ケースバスケット（Opening / PEOF / Initial-look / Introduction / Package / Startup 等）
全期間で 25 回以上共通実行された 16 件（ファイル一覧と 33 run-attempts 時系列は [Table E](./ci-full-timing-dataset.md#table-e-不変短期対照-16-ケース一覧と時系列p3d133-run-attempts)）の合計時間を**全観測帯域（`Az-Fast n=2` 含む）**で比較すると、Nov 20（`PR #119`）〜Dec 5（`D1`）の観測範囲において広範な慢性増加傾向は見られない:

| 観測帯域 | n | 中央値 (s) | 範囲 (min–max, s) | 時系列の代表推移 |
|---|---:|---:|---:|---|
| `AWS(40-47s)` | 4 | **46.5** | 44.9–47.3 | H1 `46.0` → T2 `44.9` → PR135 `47.3` → D1 `47.1` |
| `Az-Fast(<47s)` | 2 | **44.8** | 43.1–46.4 | H1-fail `43.1` → R4-fail-1 `46.4`（小標本 n=2） |
| `Az-Mid(47-56s)` | 10 | **50.8** | 50.2–51.5 | H2 `50.9` → T3 `50.5` → R1 `50.6` → R3 `51.5` → R4 `50.8` |
| `Az-Slow(>=57s)` | 9 | **62.6** | 60.0–64.1 | PR119 `64.1` → H3 `60.1` → PR135 `62.5` → R2 `62.8` → R4 `63.2` → D1 `62.7` |
| `u24`（旧 OS、10/29–11/07） | 8 | **51.4** | 43.6–63.4 | P3 `50.9` → Pre115 `63.4` → PR115 `43.7` → F3 `43.6–62.6` |

> **限界の明記:** 本バスケットは `remaining` / 単一 job に属する短期非 Simulation 16 ケースの記述的対照であり、小標本（特に `Az-Fast n=2`, `AWS n=4`）・日付/画像/プロバイダ交絡・run 内依存を含むため、「変化が厳密に 0% であること」や「2041 長経路での退行不在」を証明するものではない。

#### (B) テスト本体無変更の 2041 自然経路 6 群（`power` / `church` / `cinema-desktop` / `cinema-narrow` / `home-desktop` / `home-narrow`）
git diff 上、これら 6 群の自然経路テスト本体（`accept*Milestone`）は R1→R4 で無変更である（変更されたのは `probe*Boundary` 制御テストのみ。ただしテストソース無変更は実行時間不変を意味せず、アプリコード・runner image・ホスト差の影響を受け得る）。

- **集計定義と除外（全 128 行・基準値・除外行は [Table F](./ci-full-timing-dataset.md#table-f-不変-2041-自然経路-6-群23bの基準値群帯域別分布全-128-行)）:**
  - `ubuntu-26.04` の 6 群のうち、非打切りかつ群内の全自然経路ケースが通過した実行を対象（制御テストのみ失敗した `R2-fail` の 3 群も自然経路全通過のため含める）。自然経路未完 2 行（`T3-fail` `home-desktop` 4/5、`R4-apt-cancel` `power` 6/7）は除外。
  - `2_T1–T3`＋`3_PR135–R1` の同一 `(group, tier)` における自然経路合計 `nat_sum` の中央値を基準 `baseline_med` とし、`ratio = nat_sum / baseline_med` を算出（基準期間に同一 `(group, tier)` が 0 件の 6 行は除外し Table F-4 に明示；一部セルは基準 n=1）。
  - 各時代について **全観測行中央値（unweighted）** と **6 群の中央値の中央値（group-equal）** を併記する。

| マイルストーン帯 | n | 全行中央値 [範囲] (unweighted) | 群均等中央値 (group-equal) | `img 20261122.9.1` のみ | `img 20261129.15.1` のみ | 同 6 群内・制御テストの変化 |
|---|---:|---:|---:|---:|---:|---|
| `1_PR119–H3` | 21 | **0.989** `[0.864..1.155]` | 0.989 | n=6: `0.991` | — | 変更なし |
| `2_T1–T3`（基準前半） | 29 | **1.000** `[0.957..1.028]` | 1.000 | n=29: `1.000` | — | 変更なし |
| `3_PR135–R1`（基準後半） | 24 | **1.004** `[0.977..1.051]` | 1.003 | n=24: `1.004` | — | 変更なし |
| `4_R2–R3`（`R2-fail` 自然完走含む） | 15 | **1.009** `[0.938..1.194]` | 1.011 | n=14: `1.008` | n=1: `1.019` | R2 制御テスト刷新（+6〜+13s） |
| **`5_R4–D1`** | **39** | **1.039** `[0.905..1.147]` | **1.026** | **n=5: `1.020`** `[0.981..1.069]` | **n=34: `1.041`** `[0.905..1.147]` | R4 制御テスト刷新（累計 +7〜+26s） |

- **R4–D1 群別中央値（[Table F-2](./ci-full-timing-dataset.md#f-2-r4d1-期間の群別帯域別比の分布n39)）:** `power` 1.053 (n=6), `cinema-desktop` 1.046 (n=7), `church` 1.032 (n=7), `cinema-narrow` 1.020 (n=7), `home-desktop` 1.015 (n=7), `home-narrow` 0.994 (n=5)。
- **解釈（根拠と限界）:** R3 までは `0.989 → 1.000 → 1.004 → 1.009` と横ばい圏だったが、**R4–D1 で +2.6%（群均等）〜+3.9%（全行）の上昇連関**が観測された。同一画像 `20261122.9.1` 内の R4 サンプル（n=5、中央値 `1.020`）はアプリコード側候補を示唆するものの標本数が極めて小さく、また `5_R4–D1` の 34/39 件が `20261129.15.1` かつ基準セルの一部に n=1 を含むため、**R4 コード変更と image 更新の寄与割合は分離不能（未確定）**とする。

#### (C) 変更された長経路：Transit 7 自然経路の 3 世代推移（完走通過のみ比較＋非通過・全件観測の分離明示）

途中失敗・タイムアウトの打切り時間を完走コストへ混入させないため、**① 完走通過のみ（completed passes only）の帯域別統計・帯域一致観測差** と **② 非通過（失敗・タイムアウト・打切り）件数および全件観測範囲** を分離して記録する（全個別実行行は [Table G](./ci-full-timing-dataset.md#table-g-transit-7-自然経路全-3-世代の個別実行データ全件非通過含む)）。小標本（n ≤ 8）のため p90 は付さない。

| ケース（上限） | Gen1: 委譲前 (T3/#135f、136/135 line)<br>完走のみ / 非通過・全件範囲 | Gen2: 委譲 D1–D3 後 (#135a/R1–R3)<br>完走のみ / 非通過・全件範囲 | Gen3: R4 tail 追加 (R4/D1、161+2ch/160)<br>完走のみ / 非通過・全件範囲 | 帯域一致の完走観測差<br>(Gen2→Gen3) |
|---|---|---|---|---|
| **Classic desktop** (540s) | 完走 4/4: med `351.0s` `[264.0–354.0]`<br>AWS `264`(1), Mid `354`(1), Slow `351`(2) | 完走 5/5: med `240.0s` `[198.0–312.0]`<br>Fast `207`(2), Mid `240`(2), Slow `312`(1) | 完走 7/8: med `282.0s` `[250.2–360.0]`<br>AWS `259`(2), Fast `250`(1), Mid `294`(3), Slow `360`(1)<br>非通過 1 (vis `240s` Fast) / 全件 n=8 `[240.0–360.0]` | Fast **+43.2s** (+20.9%, n=2→1)<br>Mid **+54.0s** (+22.5%, n=2→3)<br>Slow **+48.0s** (+15.4%, n=1→1) |
| **Guided desktop** (540s) | 完走 2/4: med `469.0s` `[409.0–529.0]`<br>AWS `409`(1), Slow `529`(1)<br>非通過 2: 確定TO `618s`(Mid56), 打切超過観測 `620s`(Slow) / 全件 n=4 `[409.0–620.3]` | 完走 6/6: med `378.3s` `[315.3–486.9]`<br>Fast `323`(2), Mid `379`(3), Slow `487`(1) | 完走 5/8: med `405.3s` `[389.2–452.1]`<br>AWS `404`(2), Fast `389`(1), Mid `443`(2)<br>非通過 3: vis `390s`(Fast), vis+30s `513s`(Mid), **確定TO `619s`(Slow)** / 全件 n=8 `[389.2–619.4]` | Fast **+66.5s** (+20.6%, n=2→1)<br>Mid **+64.0s** (+16.9%, n=3→2)<br>Slow: Gen3 完走 0 件（1 件 540s 超過） |
| **Actions desktop** (540s; Gen2 は 660s 例外) | 完走 3/4: med `500.0s` `[390.0–522.0]`<br>AWS `390`(1), Slow `511`(2)<br>非通過 1: 確定TO `588s`*(Slow) / 全件 n=4 `[390.0–588.0]` | 完走 5/5: med `384.0s` `[354.0–462.0]`<br>Mid `373`(3), Slow `459`(2) | 完走 6/8: med `426.0s` `[354.0–501.3]`<br>Fast `365`(2), Mid `426`(2), **Slow `500`(2, 92.5%)**<br>非通過 2: vis+30s `456s`/`448s`(Mid) / 全件 n=8 `[354.0–501.3]` | Mid **+52.6s** (+14.1%, n=3→2)<br>Slow **+40.7s** (+8.9%, n=2→2) |
| **Omission desktop** (540s) | 完走 4/4: med `447.6s` `[339.6–474.0]`<br>AWS `340`(1), Slow `460`(3) | 完走 5/5: med `320.7s` `[300.3–395.7]`<br>Mid `319`(3), Slow `392`(2) | 完走 8/8: med `354.0s` `[308.7–422.2]`<br>Fast `311`(2), Mid `354`(4), Slow `421`(2) | Mid **+35.3s** (+11.1%, n=3→4)<br>Slow **+29.6s** (+7.6%, n=2→2) |
| **Classic narrow** (540s) | 完走 4/4: med `255.0s` `[210.0–276.0]`<br>AWS `210`(1), Mid `234`(1), Slow `276`(2) | 完走 5/5: med `234.0s` `[198.0–252.0]`<br>Mid `201`(2), Slow `240`(3) | 完走 7/8: med `247.9s` `[180.0–294.0]`<br>Fast `180`(1), Mid `230`(3), Slow `282`(3)<br>非通過 1 (WAIT `204s` AWS) / 全件 n=8 `[180.0–294.0]` | Mid **+28.7s** (+14.3%, n=2→3)<br>Slow **+42.0s** (+17.5%, n=3→3) |
| **Guided narrow** (540s) | 完走 4/4: med `387.9s` `[331.8–427.1]`<br>AWS `332`(1), Mid `353`(1), Slow `425`(2) | 完走 5/5: med `368.3s` `[311.0–380.7]`<br>Mid `311`(2), Slow `376`(3) | 完走 8/8: med `355.4s` `[294.7–428.1]`<br>AWS `330`(1), Fast `295`(1), Mid `352`(3), Slow `408`(3) | Mid **+40.8s** (+13.1%, n=2→3)<br>Slow **+32.2s** (+8.6%, n=3→3) |
| **Actions narrow** (540s) | 完走 4/4: med `370.2s` `[316.4–406.3]`<br>AWS `316`(1), Mid `342`(1), Slow `402`(2) | 完走 5/5: med `346.5s` `[294.8–363.8]`<br>Mid `296`(2), Slow `356`(3) | 完走 8/8: med `336.3s` `[270.4–396.5]`<br>AWS `309`(1), Fast `270`(1), Mid `332`(3), Slow `383`(3) | Mid **+35.4s** (+12.0%, n=2→3)<br>Slow **+27.3s** (+7.7%, n=3→3) |

> 注: 帯域一致の完走観測差（Gen1→Gen2: `-33.0〜-114.0s`、Gen2→Gen3: `+27.3〜+66.5s`）は同一観測帯域内の完走中央値差であり、各世代間の画像更新・小標本ばらつきを含み得るため「R4 単独の純粋な因果コスト」とは断定しない。また非通過欄の `delta` 秒数は teardown 時間を含む（§1.3）。

**`Az-Slow` 帯における上限余裕の観測状況:**
- 過去の 540s 超過事象は **確定 540s タイムアウト 3 件（`#46352149210` Actions `nc=64s`、`#46394252788` Guided `nc=56s`［`Az-Mid` 上端］、`#47521637432` Guided `nc=62s`）＋ 打切り前超過観測 1 件（`#46256992303` Guided `nc=64s`、エラー本文出力前に 35m 打切りだが `9.8m` / delta `620.3s`）** であり、4 件とも `Az-Slow` 帯または `Az-Mid` 上端（`nc=56s`）で発生した（4 件の観測履歴から将来のタイムアウト発生確率は推定しない）。
- R4 受入 run `#47276092256` の余裕（Guided 72.1%、Actions 69.6%、Home 群 78.7%）は最狭 3 群が Fast (`42s`) / Fast (`41s`) / Mid (`52s`) で実行されたケースであり、`Az-Slow` 帯での現行 R4/D1 実測は以下のとおり上限間際にある:
  - **`Guided desktop`:** 540s 超過実測（`#47521637432`、`nc=62s`）
  - **`Actions desktop`:** `498.0–501.3s / 540s`（92.2–92.8%、余裕約 39–42s）
  - **`Home desktop` 群全体:** `1,368.5–1,419.8s / 1,500s`（91.2–94.7%、余裕 80–132s）

---

## 3. 長経路の「正当な増分」と「意図しない増分・削減可能重複」の切り分け（Deliverable 3）

### 3.1 正当な増分（受入 coverage に見合うものであり性能退行と誤分類しない）

| 項目 | 実 diff・仕様根拠 | 実測観測差 | 判断 |
|---|---|---:|---|
| **R4 正式評価 tail**（Transit 7 経路） | [`tests/e2e/first-review-acceptance.ts`](../../tests/e2e/first-review-acceptance.ts): +25 line（`ABORT` / 23× `WAIT` / `PEOF`）＋ +2 char `Space`、11 checkpoint（33 添付＋runtime JSON；非録画 4 checkpoint）、3 回の JA→EN→JA 言語往復、S/L/M＋wheel＋companion 読書監査、Classic 2 回切替 | **+27.3〜+66.5s**（Gen2→Gen3 帯域一致完走差；ローカル審査区間計測 `23.0–48.5s` と整合） | **正当な受入増分。** 経路内容が異なる Gen2 vs Gen3 を単純退行扱いしない |
| **R2/R4 制御テストの live DOM 化・新規 5 件** | [`tests/e2e/controlled-bridge.ts`](../../tests/e2e/controlled-bridge.ts)、[`tests/e2e/first-review-presentation.spec.ts`](../../tests/e2e/first-review-presentation.spec.ts) (+2)、[`tests/e2e/first-review-boundaries.spec.ts`](../../tests/e2e/first-review-boundaries.spec.ts) (+3) | 既存 4 群の制御テスト計 **+7〜+26s**、`remaining` 全体 **+50〜+100s** | **正当な受入増分。** 合成 postMessage から実 bridge 抽出・実 RESTART へ強化した対価 |
| **Guided / Actions の UI 経路操作** | [`tests/e2e/navigation-acceptance.ts`](../../tests/e2e/navigation-acceptance.ts) (`clickRouteStep`)、[`tests/e2e/transit-acceptance.ts`](../../tests/e2e/transit-acceptance.ts) (`inspectDrawer`, `inspectMapEntry`)。各移動ステップで地図ドロワー開閉＋下書き確認＋送信を行うため一貫して Classic の **1.50×–1.80×** | Guided/Actions は Classic 比 **+110〜+140s**（R4 accepted 実測） | **正当な UI 検証だが構造的な時間支配要因。** 先行 111 入力の毎歩ドロワー往復が最長要因 |

### 3.2 意図しない増分・削減可能な重複の候補（根拠の強さ別に分類）

| 優先・根拠水準 | 候補箇所（実ファイル・行番号） | 構造・実測根拠 | 削減可能性と注意点 |
|---|---|---|---|
| **① 既存 trace 実測済み・現行コード残存** | **E2E 観測ヘルパーの過剰フル抽出・全履歴転送（O1/O2 候補）**<br>[`city-hall-acceptance.ts`](../../tests/e2e/city-hall-acceptance.ts#L134-L205) (`rawTrace`, `canonicalSnapshot`)<br>[`restaurant-acceptance.ts`](../../tests/e2e/restaurant-acceptance.ts#L41-L65) (`snapshot` poll)<br>[`transit-acceptance.ts`](../../tests/e2e/transit-acceptance.ts#L136-L142), [L290–L328](../../tests/e2e/transit-acceptance.ts#L290-L328)<br>[`first-review-acceptance.ts`](../../tests/e2e/first-review-acceptance.ts#L191-L238) | [`transit-runtime-diagnostic.md`](../../docs/plans/transit-runtime-diagnostic.md#L61-L85) の `#46394252788` Guided trace 解析で 5 読出し関数の API 時間和 **108.682s**（`snapshot` 42.4s / 507 回、`rawTrace` inputs 転送 37.2s / 201 回、`canonicalSnapshot` 16.0s / 376 回、`requests` 6.8s、`snapshotFrame` 6.3s）。現行 `2315108` でも `transit-acceptance.ts` の `act()` が `.requests` だけ必要な箇所で 137 ターン分の `cityHallInputs` 全量を IPC 転送し、1 ターンあたり複数回のフル 80 行 `extract()` を重ねている | **最優先候補（検証対象・assertion 不変のまま削減可能）。** ただし委譲 D1–D3 後の正確な残存秒数は未再計測。108s 丸ごと削減できるとは見積もらない |
| **② R4 実 diff 確認＋不変 2041 経路 +2.6〜+3.9% と整合（寄与未分離）** | **R4 の条件付き同期 `readLiveFirstReview()` 経路**<br>[`app/PrismEdition.tsx`](../../app/PrismEdition.tsx#L1020-L1031) (`onMessage` 条件分岐内)<br>[`app/PrismEdition.tsx`](../../app/PrismEdition.tsx#L1420-L1426) (`sendCommand` の `!target` 経路)<br>[`app/first-review-observation.ts`](../../app/first-review-observation.ts#L178-L188) | 全メッセージ／全送信ではなく条件付き経路（`onMessage` では `!qaEnabled && !readFirstReviewScope && !awaitingOpening && ready` かつ状態変化／event 発生かつ `!readLive` 時、`sendCommand` では `!qaEnabled && !target` 時）で `AMFVFirstReviewBridge.read()`（80 行 `innerText`＋`getComputedStyle`＋`getBoundingClientRect`）が同期実行される。2041 通常進行中は各ターンで条件を満たしやすく、R4–D1 の不変 2041 自然経路 +2.6〜+3.9% 連関と整合する候補の一つ | **要 R1/R4 境界審査（E2E 最適化と分離）。** `sendCommand` 側の呼出しは行入力前の live 同期ガードであり、**同期ガード意味論を保持する必要があり、安価な `activeInput` 参照で等価置換できると仮定しない**。単独寄与秒数は **未確定** |
| **③ 実ソース確認・失敗ログ実測済み（通過時コスト・teardown 内訳は未確定）** | **添付書出し構造・失敗時 30s teardown 超過・証拠膨張**<br>[`tests/e2e/evidence-attachments.ts`](../../tests/e2e/evidence-attachments.ts#L5-L11)<br>[`playwright.config.ts`](../../playwright.config.ts#L15) | 10 群時代（`#135〜D1`）の desktop Transit 長経路失敗全 8 ケース中 **6/8 ケース（6/7 jobs；R4–D1 のみでは 4/6 ケース、4/5 jobs）** で `Test timeout of 30000ms exceeded.` が発生（全 8 件は [Table D-2](./ci-full-timing-dataset.md#d-2-10-群時代135d1desktop-transit-長経路失敗全-8-ケース7-jobsの-30s-teardown-内訳)）。`save_evidence=true` の長経路 desktop 失敗 job (n=6) は **4–9 parts（28–60s）** を消費（成功 job n=74 は 1 part / 3–12s）。またログ記録された添付エントリ最大 264–299 件には screenshot や JSON 等複数経路が含まれ、`attachEvidence` の `writeFile` + `testInfo.attach({ path })` 構造上はディスク上で最大 2 倍規模の複製が生じ得る（**ただし runner 上の物理ファイル総数は未観測の推定構造候補**） | **失敗経路・容量削減の優先対象（F1）。** なお stdout には teardown 内部工程が印字されず trace 実体も未保存/期限切れのため、30s 超過の直接原因（trace finalization / attachment copy 等）は強い構造候補にとどめ確定としない。**通過時の実行時間**に対する `retain-on-failure` 負荷も既存ログから分離不能（**未確定**） |
| **④ 実ソース確認（実測寄与は未確定）** | **履歴肥大に伴う `O(N^2)` 再射影・bridge `MutationObserver` 再発火・全本文 `ariaSnapshot()`**<br>[`app/PrismEdition.tsx`](../../app/PrismEdition.tsx#L1793-L1795)<br>[`public/player-bridge.js`](../../public/player-bridge.js#L159-L210), [L346–L352](../../public/player-bridge.js#L346-L352)<br>[`tests/e2e/first-review-acceptance.ts`](../../tests/e2e/first-review-acceptance.ts#L151) | `setPresentationState` が毎ターン新オブジェクトを作るため `projectPresentationHistory` が全 N ターンを再計算し、React の portal 書換えが `documentElement` 監視の `MutationObserver` を再発火して `BufferWindowInner.innerText` 全量読出しを誘発し得る。各 checkpoint では DOM 全体の `ariaSnapshot()` を取得 | **寄与秒数は既存ログから未確定。** 優先順位判断には局所プロファイルが必要 |
| **⑤ 未観測（未確定）** | **`next dev` 開発サーバーの実行時オーバーヘッド**<br>[`playwright.config.ts`](../../playwright.config.ts#L24) | 起動自体は中央値 **5.2s** と軽微。実行中の dev-mode React 負荷や再コンパイル有無は既存ログに記録なし | **未確定。** 現行ログだけでは問題視しない |

---

## 4. 既存資料で確定した結論・未確定事項と最小対照実験の提案（Deliverable 4）

### 4.1 既存ログ・既存資料・ソースだけで言えること / 言えないこと

- **既存ログ・ソースから言えること:**
  1. D1 同一 head の逆方向ばらつきはコード差分によるものではなく、テスト開始前の `npm ci` API step 経過秒数と強く連関する（不変 6 群 `r = +0.912〜+0.977`、D1 単純符号一致 9/10・`|Δbrowser|≥1%` 9/9）job 単位の実行速度差が有力な説明要因である。
  2. 観測された不変短期対照 16 件の帯域一致比較（2026-11-20〜12-05）では広範な慢性増加傾向は見られない。
  3. 現行 R4/D1 コードは `Az-Fast` / `Az-Mid` / `AWS` 帯では 540s / 1,500s に収まっている一方、**`Az-Slow` 帯（10 群 Full 14 回あたり 1〜5 群／中央値 3 群）では `Guided desktop` が 540s を実測超過し、`Actions desktop`（92.2–92.8%）と `Home desktop` 群（91.2–94.7%）も上限間際にある**。
  4. `apt >= 100s` 遅延は標本頻度 5/211（2.4%）で観測され、10 分超 3 件は 2026-12-04 の 4.2 時間内に `Azure/westus3`（`35.1 MB`）へ集中していた。
  5. 10 群時代の desktop Transit 長経路失敗全 8 ケース中 6/8 ケース（R4–D1 では 4/6 ケース）で `Test timeout of 30000ms exceeded.` が発生しており、540s 未到達の assertion 失敗（7.5m 等）でも再現している。
- **未確定のまま止める事項（既存ログでは判定不能）:**
  1. Azure `npm ci` 観測帯域の物理原因（VM SKU・CPU 世代・ハイパーバイザ競合・I/O 負荷）および課金分数・ピークディスク消費。
  2. 通過ケースの所要時間に対する **`trace: "retain-on-failure"`（formal 既定 vs 軽量 trace）の実オーバーヘッド秒数** — 全 CI が同一設定のため分離不可。
  3. 失敗時 `Test timeout of 30000ms exceeded.` 内部の具体的サブ工程（trace finalization / attachment copy 等）とディスク上の実物理ファイル総数。
  4. R4–D1 不変 2041 経路 +2.6〜+3.9% 連関の内訳（R4 アプリ 10 ファイル差分 vs `image 20261129.15.1` 差）。
  5. 委譲 D1–D3 後の現行コードにおける **O1/O2 読出し重複・`readLiveFirstReview`・`projectPresentationHistory`・`MutationObserver`・`ariaSnapshot`・`next dev` の各単独寄与秒数**。

### 4.2 必要な場合に限る最小ローカル対照実験案（要 owner 個別承認・本レビューでは未承認）

> [!CAUTION]
> **厳守条件:** 新規 GitHub Actions 起動・長経路（Transit 161 入力）の反復実行・正式 CI / identity / trace 設定変更・timeout 延長・retry 常態化・assertion 緩和・merge は行わない。以下は **ローカル同一環境のみ・探索的パイロット（exploratory）** としての設計案であり、**本調査レビューでは未承認（ローカル実行であっても owner の個別承認後に限る）**。

#### 実験案 A: 通過時 `trace` 設定とピークディスク消費の分離（F1 向け探索的パイロット）

- **前提の正確な整理（D1 CLI の制約）:** D1 [`scripts/ci-diagnostic/identity.mjs`](../../scripts/ci-diagnostic/identity.mjs#L20-L51) の `traceTierSpecs` において、`tier2-screens` は `{ mode: "retain-on-failure", screenshots: true, snapshots: false, sources: true, attachments: false }` であり、**formal 既定 `playwright.config.ts` の `trace: "retain-on-failure"`（screenshots / snapshots / sources / attachments 全有効）とは異なる**。D1 CLI には full-default tier が存在しないため、仮説を 2 段階へ明確に分離する:
  - **仮説 A-1（既設 D1 CLI [`scripts/ci-diagnostic/runner.mjs`](../../scripts/ci-diagnostic/runner.mjs) のみ使用・追跡ファイル無変更）:** `tier1`（`trace: "off"`）vs `tier2-screens`（軽量 trace のみ）。これは **reduced trace の通過時負荷のみ** を測るものであり、formal 既定 `retain-on-failure` の負荷とは扱わない。
  - **仮説 A-2（formal 既定 `retain-on-failure` の通過時負荷を測る場合）:** 追跡済み CI/identity 契約を一切変更せず（`tier3` を装わない）、未追跡の一時ローカルハーネス／一時 Playwright 設定（`scratch/` 内）を用いて `trace: "off"` vs formal 既定 `trace: "retain-on-failure"`（全有効）を比較する。
- **対象コード・単一中経路:** `codex/modern-amfv` `2315108c113ac12d3747fa7532f27a7f08b5e0c6`（コード無変更）、[`tests/e2e/power-station-fieldwork.spec.ts`](../../tests/e2e/power-station-fieldwork.spec.ts) の `guided records the complete Power Station fieldwork (desktop)` 1 件のみ（67 入力）。
- **実験統制・順序・ウォームアップ:** 入力列・表示・assertion・添付出力・`workers=1`・`retries=0`・同一ローカル Node/Chromium を固定。**ウォームアップ 1 回（計測外）または毎回コールドサーバ再起動方針を明示固定**した上で、対称順序 **ABBA（各条件 2 回、計 4 回の計測実行）** を行う。
- **記録項目とピークディスク計測:**
  - 実バージョン（`node -v`・`npm -v`・Playwright・Chromium・`git rev-parse HEAD`・`worktreeDirty` / provenance）および各 run の `setup / test body / cleanup / output integrity`（添付件数・pass 判定一致）を記録。
  - **ピークディスク計測:** 通過ケースでは終了時に Playwright が一時 trace を削除するため、実行後 `du` ではピークを測れない。実行中 **1 秒間隔の有界サンプリング**（当該 run 専用の出力・一時ディレクトリに対する `du -sb` と `df` 空き容量監視）で実行中ピークを記録する。
  - **容量安全策:** 事前空き容量チェック＋まず 1 回パイロットで実ピークを観測してから複数回総予算（仮置き目安 300 MiB の妥当性検証）を確定する。明示的なハードストップ閾値（例: 残容量低下または単回ピーク超過で中断）を設け、自前 scratch 生成物のみを削除する（実行後削除のみで上限保証としない）。
- **解釈の限界:** 各条件 `n=2` は **探索的パイロット** であり、「10% 以上の効果」の確定的判定や 161 入力 Transit・GitHub hosted runner への直接外挿は行わない。

#### 実験案 B: R3 vs R4 の合算差分確認（任意・探索的パイロット）

- **位置づけの明確化:** `R3` merge `a67e11aa17f41f9bf2c6fc656119377ef729085c` vs `R4` merge `3ebd29be1ff4bedd1e0d41c6200008cc8a764d6a` の間には `app/`・`public/` 10 ファイル（+925/-136 行）の変更があるため、whole-head 比較で推定できるのは **R3→R4 の合算差分** であり、`readLiveFirstReview()` や O1/O2 単独の寄与は分離できない（単独分離には別途 **局所計測 / targeted instrumentation** が必要）。
- **対象ルート（ソース等価性確認済み・単一モードに限定）:** [`tests/e2e/power-station-fieldwork.spec.ts`](../../tests/e2e/power-station-fieldwork.spec.ts) の `classic records the complete Power Station fieldwork (desktop)` **1 ケースのみ**（`git diff a67e11aa..3ebd29be` により `acceptPowerStationMilestone`・`acceptCityHallMilestone`・`navigation-acceptance.ts`・`evidence-attachments.ts`・`reading-observations.ts` の当該経路コードは **0 行差分** であることを確認済み）。
- **順序・予算:** 同一ローカル環境の clean worktree で **ABBA 計 4 回（＋計測外ウォームアップ 1 回）**、実験 A と同一の provenance・1 秒間隔ディスク監視・ハードストップ・自前 scratch のみクリーンアップを適用。探索的パイロットとして扱う。

---

## 5. M1 / F1 / S1 への引継ぎ候補と Astra 設計判断論点（Deliverable 5）

### 5.1 後続タスクへの引継ぎ候補（既存 workflow/CI 変更なし・D2/D3/M1 をブロックしない）

| タスク | 本調査から引き継ぐべき具体的知見・候補 |
|---|---|
| **M1 (#150)**<br>実 runner 計測 | 1. 計測ログ項目候補に **`Cloud`（Azure/AWS）・`Region`・`Runner Image Version`・`Install dependencies` (`npm ci`) API step 秒数・`apt` 秒数（取得 MB / 速度）・Chromium download 秒数** を併記する。<br>2. 単発 1 回の M1 結果がどの観測速度帯域（Az-Fast / Az-Mid / Az-Slow / AWS）に属するかを位置づけ、単発値からの過大・過小外挿を防ぐ。 |
| **F1 (#151)**<br>正式 Full 失敗証拠設計 | 1. **Tier-1 独立保存・teardown 分離の根拠:** 10 群時代の desktop Transit 長経路失敗 **6/8 ケース（R4–D1 は 4/6 ケース）** で `Test timeout of 30000ms exceeded.` が発生し、`save_evidence=true` の長経路 desktop 失敗 job (n=6) は **4–9 parts（28–60s）** を消費している（成功 job n=74 は 1 part / 3–12s）。<br>2. **添付書出し・trace 負荷の分離検証:** ログ記録 264–299 添付（`attachEvidence` の構造的重複リスク含む）と `retain-on-failure` trace の関係を、実験案 A（A-1 / A-2）または M1 実測で検証する。<br>3. **F1 単独の限界:** 失敗証拠設計だけでは、**`Az-Slow` 帯での `Guided desktop` 540s 超過（通常実行時間そのもの）** は解消しない。 |
| **S1 (#152)**<br>setup 時間枠・再現性 | 1. **`apt` 異常の実測規模:** 標本頻度 5/211（2.4%）で 100s 超、10 分超 3 件は 2026-12-04 の `Azure/westus3`（`35.1 MB`）に時間集中。恒久的なリージョン異常とは断定せず、外部 `apt` 取得が 10–23 分規模で劣化し得る前提で setup 枠・再現性を評価する。<br>2. **Cloud 間の非対称性:** AWS は通常 `apt` が 2.6× 遅い（25.3s vs 9.7s）一方、`npm ci` / browser は 24/24 件が高速帯。setup と browser を分離評価する。<br>3. **通常 setup の内訳:** 正常 setup 85.7s のうち **`npm ci` が 52.0s（61%）**、`apt` 9.7s（Azure）/ 25.3s（AWS）、Chromium DL 8.3s。Chromium binary cache だけでは `apt` 異常も `npm ci` も解決しない。<br>4. **`apt` 取得量増（22.3 → 35.1 MB）:** runner image 更新に伴う外部取得量変動も比較観点に含める。 |

### 5.2 Astra / Work に設計判断を求める論点（簡潔版・非採択）

1. **責務分離と独立した実行時間最適化タスクの要否（Part II 拡張前・D2/D3/M1 を止めない前提）:**
   - **F1 (#151)** は失敗証拠の Tier-1 分離・trace/添付計測・30s teardown 枠に集中させ、**S1 (#152)** は setup 時間枠・再現性に集中させる。
   - それとは独立した将来の実行時間最適化設計（**① まず検証対象・assertion 不変の E2E O1/O2 観測読出し重複削減、② アプリ側の同期観測経路変更は R1/R4 境界審査を伴う別検討**）を、Part II 拡張前に立ち上げるか（M1 計測結果を待つか）の判断。なお timeout 延長・retry 常態化・経路/assertion 緩和は採らない。
2. **最小ローカル対照実験（実験案 A-1 / A-2・B）の実施可否（要 owner 個別承認）:**
   - 改訂後の実験案 A（A-1: D1 CLI `tier1` vs `tier2-screens` の reduced trace 計測、A-2: 未追跡一時ローカルハーネスでの `off` vs formal 既定 `retain-on-failure` 計測；ABBA・1 秒間隔ピークディスク監視・1 回パイロット先行）を F1 事前入力として実施するか、あるいは M1 まで実施を見送るか。
