# Full CI 実行時間調査 — 抽出データセット（P3–D1 / 35 run-attempts）

- **本体レポート:** [Full CI 実行時間の長期傾向と同一 head のばらつき調査報告](./ci-full-timing-investigation.md)
- **依頼元:** [Issue #145 コメント #7439696324](https://github.com/5gmt/mind-forever-voyaging/issues/145#issuecomment-7439696324)
- **分析基準時点（固定）:** 2026-12-05 / `codex/modern-amfv` `2315108c113ac12d3747fa7532f27a7f08b5e0c6`（診断 CI D1 #154 merge 後、read-only 抽出）
- **データ形式の補足:** 現行 [`scripts/ci-scope.mjs`](../../scripts/ci-scope.mjs) では `docs/**/*.md` 以外の非 Markdown ファイル（`.csv` 等）が `full` 分類となるため、本 PR では CI 分類や workflow を変更せず、独立検証に必要な全 run（40 桁 SHA 含む）・全 241 実実行 browser job（`job_id` 含む）・`npm ci` 1 秒ヒストグラム・`apt` リージョン母数・失敗/30s teardown 全件・対照 16 件・不変 2041 自然経路 6 群全 128 行・Transit 3 世代全件および集計レシピを本 Markdown へ収録する。

## 1. 計測定義・丸め規約・抽出/集計レシピ

### 1.1 指標の厳密定義

- **Wall clock（jobs）:** 当該 attempt で**実際に実行された**全 job（`carried_over=False`）の `min(started_at)` 〜 `max(completed_at)` の経過秒。
- **Runner 積算（全 job / browser のみ）:** 当該 attempt で**実際に実行された** job の `sum(completed_at - started_at)`。failed-only rerun で前 attempt から引き継いだ job（`attempt 1` と `started_at` 完全一致、API 上は新 `job_id` と `run_attempt=2` が付与されるが `logs_a2.zip` に未格納）は `carried_over=True` として除外。
- **`npm ci` 秒数（`npm_ci_sec`）:** GitHub Actions Jobs API の `Install dependencies` step における `(completed_at - started_at)`（API タイムスタンプは 1 秒分解能のため整数秒へ丸められる。例: 37.5s → `38s`）。`npm` 自身が stdout に出力する `added N packages in Xs` の値とは 0–2s 程度異なり得る。
- **`setup_total_sec`:** job ログ先頭タイムスタンプ行 〜 browser step 開始行（`##[group]Run node scripts/ci-e2e.mjs` 等）の RFC3339 タイムスタンプ差。
- **`apt_sec` / `browser_dl_sec`:** `apt_sec` は `Installing dependencies...` 〜 `Downloading Chrome/Chromium`（または `BEWARE: your OS`）行の差、`browser_dl_sec` はその開始行 〜 `Chrome Headless Shell ... (playwright chromium-headless-shell v1234)` 完了行の差。
- **`browser_step_sec`:** browser step 開始行 〜 証拠 pack 開始行（`##[start-action display=Pack evidence`、`save_evidence=true` 時）または `Post job cleanup.`（`save_evidence=false/skipped` 時）の RFC3339 差（ログ打切り時は Jobs API `Run browser acceptance` step 経過秒へフォールバック）。**`pw_startup`（`next dev` 起動含む）・全テスト本体・テスト間ギャップ/teardown/cleanup・`browser_post`（Playwright 集計行〜step 末）のすべてを含む。**
- **個別テスト採用時間（`best_duration_sec`）と出典（`src`）の優先順位:**
  1. `exact`（19 件）: Work 監査で復元済み `ci-test-report.json` に記録されたミリ秒値（テスト本体）。
  2. `delta`（2,539 件）: Playwright `list` reporter の現ケース `✓/✘` 出力行と直前ケース `✓/✘` 出力行の RFC3339 タイムスタンプ差。群内 1 件目および失敗直後の次ケース（worker 再起動を含む）は非採用。**重要注記: 直前ケースが成功であっても、`delta` はケース間ギャップ・fixture 準備・当該ケースの teardown/cleanup 時間を含む。** 特に失敗・タイムアウトケースでは teardown 時間まで合算される（例: D1 Guided は Playwright 表示 `9.8m`［約 588s］に対し `delta = 619.4s` であり、`619.4s` がテスト本体所要時間という意味ではない）。
  3. `pw`（254 件）: Playwright `list` reporter の表示値（`60s` 未満は 0.1 秒丸め `±0.05s`、`60s` 以上は 0.1 分丸め `±3.0s`）。
- **分位点の表記規約:** 全層で **n・中央値（`statistics.median`）・範囲（min–max）** を基本とする。**IQR（inclusive 四分位 `statistics.quantiles(s, n=4, method='inclusive')`）および p90（nearest-rank `s[ceil(0.9*n)-1]`）は `n >= 20` の層にのみ併記**し、小標本（`n < 20`）では p90 を出さない。
- **観測速度帯域（事後分類）:** `ubuntu-26.04` の `npm_ci_sec` 観測分布（Table C-1）から事後的に区切った代理指標ラベル。`AWS(40-47s)`（`us-east-1`/`us-west-2`、実測 41–45s）、`Az-Fast(<47s)`（実測 36–46s）、`Az-Mid(47-56s)`、`Az-Slow(>=57s)`（実測 57–67s）。物理 CPU/VM 仕様は未観測のため断定しない。

### 1.2 主要集計の再現レシピ（参照用擬似コード）

```python
# 1) §2.1 不変 6 群の npm_ci vs browser_step 相関（Table B-1 から再計算可能）
#    条件: run_id >= 46606624596 (PR135-accepted..D1-pass), conclusion == 'success', carried_over == False
#    対象群: power, home-desktop, home-narrow, cinema-desktop, church, cinema-narrow
#    式: Pearson r(npm_ci_sec, browser_step_sec) ※CSV 3桁値で cinema-narrow=0.9124 (0.912), Table B 1桁値で 0.9125 (0.913)

# 2) §2.3(A) 不変短期対照 16 ケース（Table E）
#    条件: 8 spec ファイル内で 25 run-attempts 以上共通出現した 16 stable_key が全件揃った run-attempt (33 件)
#    式: sum(best_duration_sec for k in 16_keys) を remaining / all-single-job の観測帯域別に集計

# 3) §2.3(B) 不変 2041 自然経路 6 群（Table F）
#    条件: ubuntu-26.04, 6 群 (power/church/cinema-d/cinema-n/home-d/home-n), 非打切り, 群内の全自然経路ケースが passed
#          (power 7, church 7, cinema-d 4, cinema-n 3, home-d 5, home-n 3; 制御テスト成否には依存しない)
#    基準: T1-T3 + PR135-R1 期間の同一 (group, tier) における nat_sum の中央値 baseline_med
#    比:   ratio = nat_sum / baseline_med (基準が存在しない (group, tier) 6 行は除外し Table F-4 に明示)
#    集約: 各時代の全行中央値（unweighted）と、群別中央値 6 個の中央値（group-equal）を併記

# 4) §2.3(C) Transit 7 自然経路 3 世代比較（Table G）
#    層別: Gen1 (T3 + #46352149210/#46394252788), Gen2 (#46598471418/#46606624596 + R1-R3), Gen3 (R4 + D1)
#    分離: 経路コスト比較は status=='passed' の同一帯域中央値差のみ。非通過・timeout・打切りは別集計し、全件観測範囲も併記
```

## 2. 母集団・除外内訳表（Population Accounting）

| 区分 | 件数 | 内訳・除外条件 |
|---|---:|---|
| 対象 run / run-attempts | 33 / 35 | 2026-10-29（P3 merge）〜2026-12-05（D1 pass）。非 browser 5 run（`#46606451993`, `#45999933910`, `#42277055654`, `#42276827019`, `#42276425082`）は対象外 |
| API 全 job 行 | 343 | 実実行非 browser `91` + 引継ぎ非 browser `4` + 引継ぎ browser `7` + **実実行 browser `241`** |
| └ failed-only 引継ぎ job（除外） | 11 | `#47236892473` a2（browser 6 + 非 browser 2）、`#46217567010` a2（browser 1 + 非 browser 2） |
| 実実行 browser job 合計 | **241** | `ubuntu-24.04`: `24` / `ubuntu-26.04` Full: **`211`** / `ubuntu-26.04` 単一診断 (`#46598471418`): `1` / 早期 cancel ログ欠損 (`#46217567010` a1): `5` |
| └ `ubuntu-26.04` Full（単一診断除く） | **211** | **Azure `187`**（単一診断含むと `188`）+ **AWS `24`**（`us-east-1` 10, `us-west-2` 14）。§1.4 工程分布および `apt` 異常率（`5/211 = 2.4%`）の母数 |
| └ 10 群時代（`#135〜D1`、`run_id >= 46352149210`） | **145** | Full 10 群 × 14 回（`140`）+ `#47236892473` a2 再実行（`4`）= **`144`**（単一診断除く）+ 単一診断 `1`（`#46598471418`）。Azure 128 + AWS 16（診断除く） |
| └ 10 群以前（`P3〜T3`、`run_id < 46352149210`） | **96** | `u24` `24` + `u26` `67` + 早期 cancel ログ欠損 `5` |
| 個別テストケース（期待 / 実実行 / 未着手・中断） | 2,823 / **2,812** / 11 | 実実行 `2,812` = passed `2,785` + failed `24` + timedOut `3`。未着手・中断 `11` 件は打切り 3 job（`#47268705795` `power` 1 件、`#46256992303` `transit-desktop` 2 件、`#46217567010` a1 `remaining` 8 件；ログ欠損 5 job は期待数未出力） |

## Table A. 全 35 run-attempts 一覧（P3 merge 〜 D1 pass、完全 40 桁 SHA 収録）

| Run ID | Att | Label | 開始 (UTC) | 結果 | 群 (実/継) | Wall (s) | Runner全 (s) | Browser積算 (s) | 証拠設定 | P/F/T/I | Image / Node / PW | Head SHA (40桁) | Base SHA (40桁) |
|---:|:---:|---|---|---|---:|---:|---:|---:|---|---|---|---|---|
| [47526170639](https://github.com/5gmt/mind-forever-voyaging/actions/runs/47526170639) | 1 | `D1-pass` | 2026-12-05 13:39 | success | 10/0 | 1466 | 9759 | 9598 | false/skip | 100/0/0/0 | u26:20261129.15.1 / v22.23.5 / 1.62.1 | `0f205b5728af4410a864e16896f6ca7572711d97` | `971b8f6892f3bd947406a45114d8015206636796` |
| [47521637432](https://github.com/5gmt/mind-forever-voyaging/actions/runs/47521637432) | 1 | `D1-fail` | 2026-12-05 12:48 | failure | 10/0 | 1609 | 10158 | 10017 | false/skip | 99/0/1/0 | u26:20261129.15.1 / v22.23.5 / 1.62.1 | `0f205b5728af4410a864e16896f6ca7572711d97` | `971b8f6892f3bd947406a45114d8015206636796` |
| [47276092256](https://github.com/5gmt/mind-forever-voyaging/actions/runs/47276092256) | 1 | `R4-accepted` | 2026-12-04 05:44 | success | 10/0 | 1457 | 9560 | 9398 | true | 100/0/0/0 | u26:20261122.9.1\|u26:20261129.15.1 / v22.23.5 / 1.62.1 | `9330a1f1ac2d3db04fa81eb7ace9de3fab3ef487` | `a67e11aa17f41f9bf2c6fc656119377ef729085c` |
| [47268705795](https://github.com/5gmt/mind-forever-voyaging/actions/runs/47268705795) | 1 | `R4-apt-cancel` | 2026-12-04 04:43 | cancelled | 10/0 | 2251 | 11906 | 11780 | false/skip+true | 99/0/0/1 | u26:20261122.9.1\|u26:20261129.15.1 / v22.23.5 / 1.62.1 | `9330a1f1ac2d3db04fa81eb7ace9de3fab3ef487` | `a67e11aa17f41f9bf2c6fc656119377ef729085c` |
| [47236892473](https://github.com/5gmt/mind-forever-voyaging/actions/runs/47236892473) | 1 | `R4-fail-rerun` | 2026-12-04 00:31 | failure | 10/0 | 1788 | 11007 | 10819 | true | 95/5/0/0 | u26:20261122.9.1\|u26:20261129.15.1 / v22.23.5 / 1.62.1 | `9bae092cc9c7a79b3d48626cc9e6d59dc310f2f8` | `a67e11aa17f41f9bf2c6fc656119377ef729085c` |
| [47236892473](https://github.com/5gmt/mind-forever-voyaging/actions/runs/47236892473) | 2* | `R4-fail-rerun` | 2026-12-04 02:40 | failure | 4/6 | 1206 | 4295 | 4289 | true | 58/2/0/0 | u26:20261122.9.1\|u26:20261129.15.1 / v22.23.5 / 1.62.1 | `9bae092cc9c7a79b3d48626cc9e6d59dc310f2f8` | `a67e11aa17f41f9bf2c6fc656119377ef729085c` |
| [47091690455](https://github.com/5gmt/mind-forever-voyaging/actions/runs/47091690455) | 1 | `R4-image-hold` | 2026-12-03 11:00 | success | 10/0 | 1691 | 10126 | 9976 | true | 100/0/0/0 | u26:20261122.9.1\|u26:20261129.15.1 / v22.23.5 / 1.62.1 | `e572fdaba967a0fb6ae9af5aff7fb1f0e00aae78` | `a67e11aa17f41f9bf2c6fc656119377ef729085c` |
| [47083370633](https://github.com/5gmt/mind-forever-voyaging/actions/runs/47083370633) | 1 | `R4-fail-1` | 2026-12-03 10:10 | failure | 10/0 | 1338 | 9102 | 8939 | true | 96/4/0/0 | u26:20261122.9.1\|u26:20261129.15.1 / v22.23.5 / 1.62.1 | `b693e1955dc0ca66ef00258d76cf36a7c2d36b71` | `a67e11aa17f41f9bf2c6fc656119377ef729085c` |
| [46840393955](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46840393955) | 1 | `R3-accepted` | 2026-12-02 08:20 | success | 10/0 | 1390 | 9247 | 9123 | false/skip | 97/0/0/0 | u26:20261122.9.1\|u26:20261129.15.1 / v22.23.5 / 1.62.1 | `866089d7b360baef8d992690f37eb620b1065329` | `c19069c41a09c4c9190a5117d49da54fdc1d775c` |
| [46833132509](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46833132509) | 1 | `R2-accepted` | 2026-12-02 07:30 | success | 10/0 | 1569 | 9634 | 9501 | false/skip | 97/0/0/0 | u26:20261122.9.1\|u26:20261129.15.1 / v22.23.5 / 1.62.1 | `8f7ee44d989e76059cc86c29fe914925c22b0814` | `58a8ee56fd3b6263b50dfb294529d1170c6a4711` |
| [46819762823](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46819762823) | 1 | `R2-fail` | 2026-12-02 05:48 | failure | 10/0 | 1592 | 9213 | 9064 | false/skip | 87/10/0/0 | u26:20261122.9.1\|u26:20261129.15.1 / v22.23.5 / 1.62.1 | `9d01be3d120d82947cc17076ed013bcd1222e09b` | `58a8ee56fd3b6263b50dfb294529d1170c6a4711` |
| [46787586194](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46787586194) | 1 | `R1-accepted` | 2026-12-02 01:29 | success | 10/0 | 1317 | 8846 | 8723 | false/skip | 95/0/0/0 | u26:20261122.9.1\|u26:20261129.15.1 / v22.23.5 / 1.62.1 | `f7419b9ac1bd8311e11e576476937e38aea33952` | `a575a92412b3da5209b0e07775011f8f80bd55fb` |
| [46606624596](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46606624596) | 1 | `PR135-accepted` | 2026-12-01 08:24 | success | 10/0 | 1434 | 9133 | 8981 | true | 95/0/0/0 | u26:20261122.9.1 / v22.23.5 / 1.62.1 | `5d2800be094c7cfbb2817c8478d85271e4140f8d` | `e761b3422736fbfe700cb4ce96d130d7324f2319` |
| [46598471418](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46598471418) | 1 | `PR135-transit-diag` | 2026-12-01 07:27 | success | 1/0 | 511 | 511 | 511 | none | 1/0/0/0 | u26:20261122.9.1 / v22.23.5 / — | `f100f0e497bae2c424f4e59c9202b1caaf39694c` | `e761b3422736fbfe700cb4ce96d130d7324f2319` |
| [46394252788](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46394252788) | 1 | `PR135-fail-2` | 2026-11-30 09:49 | failure | 10/0 | 1405 | 9655 | 9525 | true | 94/0/1/0 | u26:20261122.9.1 / v22.23.5 / 1.62.1 | `1d11c83991711e6c9517279a6e5aba017490c13f` | `e761b3422736fbfe700cb4ce96d130d7324f2319` |
| [46352149210](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46352149210) | 1 | `PR135-fail-1` | 2026-11-30 04:15 | failure | 10/0 | 1353 | 9056 | 8939 | true | 94/0/1/0 | u26:20261122.9.1 / v22.23.5 / 1.62.1 | `5861220ad13fed17bf3ff962d7170a68caa7caa3` | `e761b3422736fbfe700cb4ce96d130d7324f2319` |
| [46299483694](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46299483694) | 1 | `T3-accepted` | 2026-11-29 19:11 | success | 9/0 | 2158 | 9430 | 9287 | true | 95/0/0/0 | u26:20261122.9.1 / v22.23.5 / 1.62.1 | `bff062776e84c99a673208275d5b53c1488d2086` | `c217b1f105db55ee66df3bc0a2b05eec9bfbfe5e` |
| [46256992303](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46256992303) | 1 | `T3-fail` | 2026-11-29 11:23 | failure | 9/0 | 2257 | 9868 | 9734 | false/skip+true | 91/2/0/2 | u26:20261122.9.1 / v22.23.5 / 1.62.1 | `9b6eaeb44dbc97da019383672adb2bb1dbfc9e88` | `c217b1f105db55ee66df3bc0a2b05eec9bfbfe5e` |
| [46229622711](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46229622711) | 1 | `T2-accepted` | 2026-11-29 05:32 | success | 7/0 | 1281 | 6228 | 6066 | false/skip | 84/0/0/0 | u26:20261122.9.1 / v22.23.5 / 1.62.1 | `1ebfe80192f2c2ffe0d06c18ac114316be3e9f10` | `ec40d4478afdc752b1fb9e90cc739fb0cb15961b` |
| [46217567010](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46217567010) | 1 | `T1-candA-accepted` | 2026-11-29 02:49 | failure | 7/0 | 775 | 4538 | 4414 | false/skip+true | 39/0/0/8 | u26:20261122.9.1 / v22.23.5 / 1.62.1 | `f7e637b9e1990ac0a8d64cc5cafa9675748d227c` | `8ae775ffc5a7029e710a4777465e494d4bffb971` |
| [46217567010](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46217567010) | 2* | `T1-candA-accepted` | 2026-11-29 04:13 | success | 6/1 | 1061 | 5443 | 5438 | false/skip | 81/0/0/0 | u26:20261122.9.1 / v22.23.5 / 1.62.1 | `f7e637b9e1990ac0a8d64cc5cafa9675748d227c` | `8ae775ffc5a7029e710a4777465e494d4bffb971` |
| [46138318495](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46138318495) | 1 | `T1-runtime-accepted` | 2026-11-28 11:06 | success | 7/0 | 1577 | 6678 | 6543 | false/skip | 84/0/0/0 | u26:20261122.9.1 / v22.23.5 / 1.62.1 | `8e52be5d10cfea3b351b22f3725e8157402723f5` | `c960cb0cb3b72ba8ff0ce072eb3123efb28956e7` |
| [46000628519](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46000628519) | 1 | `H3-accepted` | 2026-11-27 12:40 | success | 7/0 | 1534 | 6855 | 6756 | true | 84/0/0/0 | u26:20261116.202.1\|u26:20261122.9.1 / v22.23.5 / 1.62.1 | `a2ca653dec291aceb5e3d9f0a56b2e50651d309c` | `3e190091f10a00b5532d63f597f34ffb32233b0d` |
| [45977971404](https://github.com/5gmt/mind-forever-voyaging/actions/runs/45977971404) | 1 | `H2-accepted` | 2026-11-27 09:57 | success | 5/0 | 1377 | 4553 | 4436 | false/skip | 73/0/0/0 | u26:20261116.202.1\|u26:20261116.88.1\|u26:20261122.9.1 / v22.23.5 / 1.62.1 | `68c7dcfbb2f6b66d02a939213d184efcd67b77cf` | `5a9533920b9b543ffa015809fb2ba36d5520ee41` |
| [45969606988](https://github.com/5gmt/mind-forever-voyaging/actions/runs/45969606988) | 1 | `H1-accepted` | 2026-11-27 08:56 | success | 5/0 | 1147 | 4168 | 4040 | false/skip | 73/0/0/0 | u26:20261116.202.1\|u26:20261122.9.1 / v22.23.5 / 1.62.1 | `70fce777c756e5731f684f61ef931fc33e13c9ae` | `fbb73604e7e84ab3f3ca61db04f7f1075683cd68` |
| [45964113449](https://github.com/5gmt/mind-forever-voyaging/actions/runs/45964113449) | 1 | `H1-fail` | 2026-11-27 08:14 | failure | 5/0 | 1297 | 4651 | 4518 | false/skip | 72/1/0/0 | u26:20261116.202.1\|u26:20261122.9.1 / v22.23.5 / 1.62.1 | `70fce777c756e5731f684f61ef931fc33e13c9ae` | `fbb73604e7e84ab3f3ca61db04f7f1075683cd68` |
| [44807419513](https://github.com/5gmt/mind-forever-voyaging/actions/runs/44807419513) | 1 | `PR119-accepted` | 2026-11-20 20:00 | success | 5/0 | 1282 | 4628 | 4499 | false/skip | 73/0/0/0 | u26:20261116.202.1\|u26:20261116.88.1 / v22.23.5 / 1.62.1 | `5c49da318bdf547b011d5f5abee0b92eb46058ea` | `7e32503146a9e7454c573f6ee236448663601b8f` |
| [42426358047](https://github.com/5gmt/mind-forever-voyaging/actions/runs/42426358047) | 1 | `F3-merge-push` | 2026-11-07 23:41 | success | 5/0 | 1219 | 4070 | 3970 | false/skip | 73/0/0/0 | u24:20261101.360.1 / v22.23.4 / 1.62.1 | `7e32503146a9e7454c573f6ee236448663601b8f` | — |
| [42423334707](https://github.com/5gmt/mind-forever-voyaging/actions/runs/42423334707) | 1 | `F3-dispatch` | 2026-11-07 23:01 | success | 5/0 | 1325 | 4263 | 4161 | true | 73/0/0/0 | u24:20261101.360.1 / v22.23.4 / 1.62.1 | `8ee48a69f0c33c0630a9ad7e332778c9f0348190` | — |
| [42398617202](https://github.com/5gmt/mind-forever-voyaging/actions/runs/42398617202) | 1 | `F3-pr` | 2026-11-07 17:54 | success | 5/0 | 1309 | 4571 | 4467 | false/skip | 73/0/0/0 | u24:20261101.360.1 / v22.23.4 / 1.62.1 | `8ee48a69f0c33c0630a9ad7e332778c9f0348190` | — |
| [42353902587](https://github.com/5gmt/mind-forever-voyaging/actions/runs/42353902587) | 1 | `F3-3grp-pass` | 2026-11-07 08:04 | success | 3/0 | 2312 | 4014 | 3912 | false/skip | 72/0/0/0 | u24:20261101.360.1 / v22.23.4 / 1.62.1 | `e10e692e4123c43bb8d5567e440b419f677d7386` | — |
| [42271260614](https://github.com/5gmt/mind-forever-voyaging/actions/runs/42271260614) | 1 | `PR115-3grp` | 2026-11-06 18:30 | success | 3/0 | 1087 | 2492 | 2407 | false/skip | 62/0/0/0 | u24:20261101.360.1 / v22.23.4 / 1.62.1 | `e55b1ef2bbe22c4b4c98554ab1a146d17914ea03` | — |
| [42248061774](https://github.com/5gmt/mind-forever-voyaging/actions/runs/42248061774) | 1 | `Pre115-1grp` | 2026-11-06 15:58 | success | 1/0 | 2943 | 2940 | 2855 | true | 62/0/0/0 | u24:20261101.360.1 / v22.23.4 / 1.62.1 | `22945dc75b1fbc45b8d9b5e72248870e7dda495f` | — |
| [41275168393](https://github.com/5gmt/mind-forever-voyaging/actions/runs/41275168393) | 1 | `C3-merge` | 2026-11-01 04:59 | success | 1/0 | 2373 | 2371 | 2269 | true | 62/0/0/0 | u24:20261025.353.1 / v22.23.4 / 1.62.1 | `06e6633ff2a3572959955d320ef1e9d8477a5de4` | — |
| [40855375831](https://github.com/5gmt/mind-forever-voyaging/actions/runs/40855375831) | 1 | `P3-merge` | 2026-10-29 10:10 | success | 1/0 | 1482 | 1480 | 1413 | true | 52/0/0/0 | u24:20261025.353.1 / v22.23.4 / 1.62.1 | `b1ce50995f4c44faa0dcd241177e5f0386a42868` | — |

> `*` 印は failed-only rerun（`#47236892473` att 2: browser 4 群実実行・6 群引継ぎ、`#46217567010` att 2: browser 6 群実実行・1 群引継ぎ）。全 35 attempt の Playwright は `1.62.1`、Chromium は `151.0.7922.34 (v1234)` で不変（`#46598471418` は単一診断 workflow のため `verify` job 経由の PW 出力行がなく `—` 表示だが、[transit-runtime-diagnostic.md](./transit-runtime-diagnostic.md) で同バージョンを確認済み）。

## Table B. 全実実行 browser job 工程分解（全 241 jobs、`job_id` 付き）

### B-1. 10 群時代（#135〜D1、`run_id >= 46352149210`、145 jobs）

failed-only 引継ぎ browser 6 job（`#47236892473` att 2）を除外し、単一診断 `#46598471418` を含む全 145 実実行 browser job を収録する。

| Run ID | Att | Job ID | Label | Group | 結果 | Cloud / Region | Image | Tier | setup (s) | npm ci (s) | apt (s) | DL (s) | browser (s) | pack (s) | upload (s) | post (s) | P/F/T/I |
|---:|:---:|---:|---|---|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 47526170639 | 1 | `145693832225` | `D1-pass` | `church` | success | Azure/westus3 | `20261129.15.1` | Az-Slow(>=57s) | 91.9 | 65 | 10.1 | 9.0 | 1201.6 | — | — | 0.4 | 10/0/0/0 |
| 47526170639 | 1 | `145693832236` | `D1-pass` | `home-desktop` | success | Azure/westus3 | `20261129.15.1` | Az-Fast(<47s) | 72.7 | 38 | 22.2 | 6.0 | 1000.0 | — | — | 0.3 | 8/0/0/0 |
| 47526170639 | 1 | `145693832241` | `D1-pass` | `transit-narrow` | success | Azure/westus | `20261129.15.1` | Az-Slow(>=57s) | 91.4 | 57 | 16.5 | 8.8 | 1128.7 | — | — | 0.4 | 3/0/0/0 |
| 47526170639 | 1 | `145693832246` | `D1-pass` | `transit-desktop` | success | Azure/westus | `20261129.15.1` | Az-Mid(47-56s) | 83.2 | 52 | 10.9 | 7.7 | 850.7 | — | — | 0.3 | 6/0/0/0 |
| 47526170639 | 1 | `145693832248` | `D1-pass` | `transit-desktop-actions` | success | Azure/centralus | `20261129.15.1` | Az-Mid(47-56s) | 80.7 | 53 | 12.0 | 7.6 | 790.7 | — | — | 0.3 | 2/0/0/0 |
| 47526170639 | 1 | `145693832265` | `D1-pass` | `home-narrow` | success | Azure/centralus | `20261129.15.1` | Az-Fast(<47s) | 59.0 | 37 | 8.9 | 6.6 | 523.9 | — | — | 0.3 | 3/0/0/0 |
| 47526170639 | 1 | `145693832270` | `D1-pass` | `power` | success | Azure/centralus | `20261129.15.1` | Az-Slow(>=57s) | 90.1 | 63 | 10.3 | 9.0 | 733.9 | — | — | 0.4 | 9/0/0/0 |
| 47526170639 | 1 | `145693832271` | `D1-pass` | `cinema-desktop` | success | Azure/eastus | `20261129.15.1` | Az-Slow(>=57s) | 96.8 | 63 | 17.2 | 8.5 | 1074.4 | — | — | 0.4 | 7/0/0/0 |
| 47526170639 | 1 | `145693832272` | `D1-pass` | `cinema-narrow` | success | Azure/westus3 | `20261129.15.1` | Az-Mid(47-56s) | 73.1 | 49 | 8.5 | 8.1 | 499.1 | — | — | 0.3 | 3/0/0/0 |
| 47526170639 | 1 | `145693832282` | `D1-pass` | `remaining` | success | AWS/us-east-1 | `20261129.15.1` | AWS(40-47s) | 91.6 | 45 | 22.9 | 7.4 | 929.7 | — | — | 0.2 | 49/0/0/0 |
| 47521637432 | 1 | `145679706468` | `D1-fail` | `cinema-narrow` | success | Azure/westus2 | `20261129.15.1` | Az-Mid(47-56s) | 80.6 | 54 | 10.6 | 8.0 | 496.4 | — | — | 0.3 | 3/0/0/0 |
| 47521637432 | 1 | `145679706475` | `D1-fail` | `remaining` | success | Azure/eastus | `20261129.15.1` | Az-Slow(>=57s) | 92.6 | 65 | 10.5 | 8.6 | 1195.7 | — | — | 0.4 | 49/0/0/0 |
| 47521637432 | 1 | `145679706478` | `D1-fail` | `cinema-desktop` | success | AWS/us-east-1 | `20261129.15.1` | AWS(40-47s) | 94.5 | 45 | 27.0 | 7.8 | 829.4 | — | — | 0.3 | 7/0/0/0 |
| 47521637432 | 1 | `145679706485` | `D1-fail` | `power` | success | Azure/eastus2 | `20261129.15.1` | Az-Mid(47-56s) | 76.6 | 53 | 10.8 | 7.1 | 610.0 | — | — | 0.3 | 9/0/0/0 |
| 47521637432 | 1 | `145679706497` | `D1-fail` | `home-desktop` | success | Azure/southcentralus | `20261129.15.1` | Az-Slow(>=57s) | 88.4 | 61 | 10.0 | 9.1 | 1368.5 | — | — | 0.4 | 8/0/0/0 |
| 47521637432 | 1 | `145679706501` | `D1-fail` | `transit-desktop` | failure | Azure/eastus | `20261129.15.1` | Az-Slow(>=57s) | 88.2 | 62 | 9.4 | 8.6 | 1102.9 | — | — | 0.2 | 5/0/1/0 |
| 47521637432 | 1 | `145679706509` | `D1-fail` | `transit-desktop-actions` | success | Azure/westus2 | `20261129.15.1` | Az-Slow(>=57s) | 90.0 | 63 | 10.0 | 8.8 | 932.7 | — | — | 0.4 | 2/0/0/0 |
| 47521637432 | 1 | `145679706513` | `D1-fail` | `church` | success | Azure/centralus | `20261129.15.1` | Az-Fast(<47s) | 69.9 | 46 | 9.3 | 7.2 | 943.0 | — | — | 0.3 | 10/0/0/0 |
| 47521637432 | 1 | `145679706520` | `D1-fail` | `home-narrow` | success | Azure/centralus | `20261129.15.1` | Az-Slow(>=57s) | 90.0 | 62 | 10.5 | 9.5 | 773.5 | — | — | 0.4 | 3/0/0/0 |
| 47521637432 | 1 | `145679706544` | `D1-fail` | `transit-narrow` | success | Azure/eastus2 | `20261129.15.1` | Az-Mid(47-56s) | 79.2 | 52 | 12.0 | 7.2 | 883.1 | — | — | 0.3 | 3/0/0/0 |
| 47276092256 | 1 | `144851152305` | `R4-accepted` | `home-narrow` | success | Azure/southcentralus | `20261129.15.1` | Az-Mid(47-56s) | 74.9 | 52 | 9.0 | 7.5 | 630.0 | 0.9 | 3.0 (1p) | 0.3 | 3/0/0/0 |
| 47276092256 | 1 | `144851152327` | `R4-accepted` | `church` | success | Azure/southcentralus | `20261129.15.1` | Az-Mid(47-56s) | 76.1 | 51 | 9.7 | 7.3 | 995.0 | 2.9 | 3.2 (1p) | 0.3 | 10/0/0/0 |
| 47276092256 | 1 | `144851152328` | `R4-accepted` | `cinema-narrow` | success | Azure/southcentralus | `20261129.15.1` | Az-Slow(>=57s) | 91.4 | 62 | 11.3 | 9.3 | 603.5 | 1.0 | 3.1 (1p) | 0.4 | 3/0/0/0 |
| 47276092256 | 1 | `144851152337` | `R4-accepted` | `home-desktop` | success | Azure/westus2 | `20261129.15.1` | Az-Mid(47-56s) | 90.8 | 52 | 18.6 | 7.2 | 1183.0 | 4.0 | 4.9 (1p) | 0.3 | 8/0/0/0 |
| 47276092256 | 1 | `144851152347` | `R4-accepted` | `transit-narrow` | success | Azure/eastus | `20261129.15.1` | Az-Mid(47-56s) | 75.0 | 52 | 9.2 | 7.2 | 931.0 | 1.2 | 2.2 (1p) | 0.3 | 3/0/0/0 |
| 47276092256 | 1 | `144851152350` | `R4-accepted` | `remaining` | success | Azure/westus2 | `20261129.15.1` | Az-Mid(47-56s) | 77.7 | 51 | 9.6 | 8.1 | 966.7 | 1.5 | 4.2 (1p) | 0.3 | 49/0/0/0 |
| 47276092256 | 1 | `144851152353` | `R4-accepted` | `transit-desktop-actions` | success | Azure/eastus2 | `20261122.9.1` | Az-Fast(<47s) | 63.5 | 41 | 9.6 | 6.4 | 691.2 | 2.0 | 2.1 (1p) | 0.3 | 2/0/0/0 |
| 47276092256 | 1 | `144851152367` | `R4-accepted` | `cinema-desktop` | success | Azure/westcentralus | `20261129.15.1` | Az-Slow(>=57s) | 88.2 | 62 | 8.9 | 8.8 | 1066.1 | 4.4 | 4.4 (1p) | 0.4 | 7/0/0/0 |
| 47276092256 | 1 | `144851152428` | `R4-accepted` | `transit-desktop` | success | Azure/centralus | `20261129.15.1` | Az-Fast(<47s) | 64.2 | 42 | 8.1 | 7.9 | 731.6 | 1.7 | 3.5 (1p) | 0.3 | 6/0/0/0 |
| 47276092256 | 1 | `144851152582` | `R4-accepted` | `power` | success | Azure/eastus | `20261129.15.1` | Az-Slow(>=57s) | 89.3 | 63 | 9.3 | 8.4 | 723.7 | 2.4 | 2.3 (1p) | 0.4 | 9/0/0/0 |
| 47268705795 | 1 | `144826529072` | `R4-apt-cancel` | `transit-desktop` | success | AWS/us-west-2 | `20261129.15.1` | AWS(40-47s) | 93.2 | 45 | 27.6 | 8.3 | 757.0 | 1.8 | 5.0 (1p) | 0.3 | 6/0/0/0 |
| 47268705795 | 1 | `144826529086` | `R4-apt-cancel` | `transit-narrow` | success | Azure/southcentralus | `20261129.15.1` | Az-Fast(<47s) | 58.3 | 37 | 8.2 | 6.5 | 752.8 | 0.8 | 2.8 (1p) | 0.3 | 3/0/0/0 |
| 47268705795 | 1 | `144826529092` | `R4-apt-cancel` | `transit-desktop-actions` | success | Azure/westus2 | `20261122.9.1` | Az-Mid(47-56s) | 75.8 | 51 | 9.8 | 7.3 | 778.1 | 2.4 | 4.2 (1p) | 0.3 | 2/0/0/0 |
| 47268705795 | 1 | `144826529109` | `R4-apt-cancel` | `church` | success | Azure/southcentralus | `20261129.15.1` | Az-Fast(<47s) | 57.2 | 37 | 7.2 | 6.9 | 798.7 | 2.2 | 3.1 (1p) | 0.2 | 10/0/0/0 |
| 47268705795 | 1 | `144826529126` | `R4-apt-cancel` | `remaining` | success | Azure/eastus | `20261129.15.1` | Az-Slow(>=57s) | 96.3 | 65 | 15.2 | 8.6 | 1192.2 | 1.9 | 2.1 (1p) | 0.4 | 49/0/0/0 |
| 47268705795 | 1 | `144826529133` | `R4-apt-cancel` | `home-desktop` | success | Azure/eastus | `20261129.15.1` | Az-Mid(47-56s) | 84.0 | 52 | 12.4 | 7.2 | 1183.8 | 3.9 | 2.5 (1p) | 0.3 | 8/0/0/0 |
| 47268705795 | 1 | `144826529134` | `R4-apt-cancel` | `cinema-narrow` | success | Azure/westus3 | `20261129.15.1` | Az-Fast(<47s) | 1390.3 | 37 | 1339.3 | 7.2 | 408.4 | 0.6 | 3.6 (1p) | 0.2 | 3/0/0/0 |
| 47268705795 | 1 | `144826529164` | `R4-apt-cancel` | `power` | cancelled | Azure/westus3 | `20261129.15.1` | Az-Mid(47-56s) | 1477.7 | 56 | 1404.6 | 9.7 | 634.2 | — | — | 0.4 | 8/0/0/1 |
| 47268705795 | 1 | `144826529174` | `R4-apt-cancel` | `cinema-desktop` | success | Azure/westcentralus | `20261129.15.1` | Az-Slow(>=57s) | 91.1 | 65 | 9.5 | 8.7 | 1067.7 | 4.5 | 4.9 (1p) | 0.4 | 7/0/0/0 |
| 47268705795 | 1 | `144826529227` | `R4-apt-cancel` | `home-narrow` | success | Azure/eastus2 | `20261129.15.1` | Az-Mid(47-56s) | 75.1 | 51 | 9.5 | 7.4 | 629.1 | 0.9 | 2.1 (1p) | 0.3 | 3/0/0/0 |
| 47236892473 | 1 | `144719517272` | `R4-fail-rerun` | `church` | success | Azure/eastus2 | `20261129.15.1` | Az-Mid(47-56s) | 103.4 | 53 | 10.0 | 30.5 | 1032.9 | 2.9 | 2.4 (1p) | 0.3 | 10/0/0/0 |
| 47236892473 | 1 | `144719517298` | `R4-fail-rerun` | `transit-desktop-actions` | failure | Azure/westus2 | `20261129.15.1` | Az-Mid(47-56s) | 83.3 | 53 | 13.9 | 7.3 | 847.5 | 22.9 | 23.4 (6p) | 0.2 | 1/1/0/0 |
| 47236892473 | 1 | `144719517304` | `R4-fail-rerun` | `home-desktop` | success | Azure/southcentralus | `20261129.15.1` | Az-Fast(<47s) | 60.9 | 37 | 7.5 | 6.6 | 971.8 | 3.0 | 3.6 (1p) | 0.2 | 8/0/0/0 |
| 47236892473 | 1 | `144719517310` | `R4-fail-rerun` | `cinema-narrow` | success | AWS/us-west-2 | `20261129.15.1` | AWS(40-47s) | 93.8 | 42 | 25.5 | 8.0 | 468.1 | 0.7 | 4.7 (1p) | 0.2 | 3/0/0/0 |
| 47236892473 | 1 | `144719517314` | `R4-fail-rerun` | `remaining` | failure | Azure/eastus | `20261129.15.1` | Az-Mid(47-56s) | 119.5 | 54 | 23.5 | 29.5 | 949.5 | 2.0 | 3.6 (2p) | 0.2 | 48/1/0/0 |
| 47236892473 | 1 | `144719517333` | `R4-fail-rerun` | `transit-narrow` | failure | AWS/us-east-1 | `20261129.15.1` | AWS(40-47s) | 110.2 | 43 | 24.3 | 29.7 | 852.9 | 2.8 | 3.6 (2p) | 0.1 | 2/1/0/0 |
| 47236892473 | 1 | `144719517354` | `R4-fail-rerun` | `home-narrow` | success | Azure/eastus2 | `20261129.15.1` | Az-Mid(47-56s) | 104.6 | 52 | 15.1 | 30.3 | 650.6 | 0.9 | 2.0 (1p) | 0.3 | 3/0/0/0 |
| 47236892473 | 1 | `144719517372` | `R4-fail-rerun` | `power` | success | Azure/westcentralus | `20261129.15.1` | Az-Slow(>=57s) | 90.8 | 63 | 9.8 | 9.2 | 737.4 | 2.4 | 3.7 (1p) | 0.4 | 9/0/0/0 |
| 47236892473 | 1 | `144719517375` | `R4-fail-rerun` | `cinema-desktop` | success | AWS/us-east-1 | `20261129.15.1` | AWS(40-47s) | 111.8 | 43 | 20.4 | 30.6 | 819.4 | 3.4 | 2.7 (1p) | 0.3 | 7/0/0/0 |
| 47236892473 | 1 | `144719517521` | `R4-fail-rerun` | `transit-desktop` | failure | Azure/westus3 | `20261122.9.1` | Az-Fast(<47s) | 764.0 | 38 | 712.1 | 7.6 | 764.2 | 29.7 | 30.1 (9p) | 0.2 | 4/2/0/0 |
| 47236892473 | 2 | `144774508869` | `R4-fail-rerun` | `remaining` | success | Azure/eastus2 | `20261122.9.1` | Az-Mid(47-56s) | 105.2 | 51 | 17.3 | 30.4 | 972.1 | 1.5 | 2.1 (1p) | 0.3 | 49/0/0/0 |
| 47236892473 | 2 | `144774508881` | `R4-fail-rerun` | `transit-desktop-actions` | failure | Azure/eastus2 | `20261122.9.1` | Az-Mid(47-56s) | 85.5 | 53 | 13.6 | 7.4 | 843.5 | 23.5 | 12.4 (6p) | 0.2 | 1/1/0/0 |
| 47236892473 | 2 | `144774508900` | `R4-fail-rerun` | `transit-narrow` | success | Azure/eastus | `20261122.9.1` | Az-Slow(>=57s) | 112.0 | 64 | 9.7 | 30.4 | 1079.7 | 1.5 | 2.0 (1p) | 0.4 | 3/0/0/0 |
| 47236892473 | 2 | `144774508966` | `R4-fail-rerun` | `transit-desktop` | failure | Azure/westus2 | `20261129.15.1` | Az-Mid(47-56s) | 78.1 | 53 | 9.8 | 8.1 | 918.8 | 22.1 | 21.9 (6p) | 0.2 | 5/1/0/0 |
| 47091690455 | 1 | `144203439215` | `R4-image-hold` | `church` | success | AWS/us-west-2 | `20261122.9.1` | AWS(40-47s) | 99.3 | 41 | 31.4 | 8.2 | 912.9 | 2.7 | 5.6 (1p) | 0.3 | 10/0/0/0 |
| 47091690455 | 1 | `144203439286` | `R4-image-hold` | `transit-narrow` | success | Azure/centralus | `20261122.9.1` | Az-Mid(47-56s) | 91.5 | 51 | 23.4 | 8.8 | 945.5 | 1.3 | 3.0 (1p) | 0.4 | 3/0/0/0 |
| 47091690455 | 1 | `144203439291` | `R4-image-hold` | `cinema-desktop` | success | Azure/westus | `20261129.15.1` | Az-Slow(>=57s) | 93.5 | 64 | 11.9 | 9.1 | 1090.7 | 4.3 | 5.1 (1p) | 0.4 | 7/0/0/0 |
| 47091690455 | 1 | `144203439313` | `R4-image-hold` | `home-desktop` | success | Azure/eastus2 | `20261129.15.1` | Az-Slow(>=57s) | 101.6 | 64 | 17.1 | 9.0 | 1419.8 | 4.9 | 3.1 (1p) | 0.4 | 8/0/0/0 |
| 47091690455 | 1 | `144203439340` | `R4-image-hold` | `power` | success | Azure/westus | `20261129.15.1` | Az-Slow(>=57s) | 102.2 | 63 | 11.7 | 9.1 | 728.3 | 2.4 | 4.7 (1p) | 0.4 | 9/0/0/0 |
| 47091690455 | 1 | `144203439360` | `R4-image-hold` | `remaining` | success | Azure/northcentralus | `20261122.9.1` | Az-Mid(47-56s) | 76.1 | 51 | 9.5 | 9.1 | 957.8 | 1.5 | 2.5 (1p) | 0.3 | 49/0/0/0 |
| 47091690455 | 1 | `144203439364` | `R4-image-hold` | `home-narrow` | success | Azure/westus | `20261129.15.1` | Az-Slow(>=57s) | 91.5 | 63 | 9.9 | 9.0 | 757.0 | 1.3 | 4.2 (1p) | 0.4 | 3/0/0/0 |
| 47091690455 | 1 | `144203439378` | `R4-image-hold` | `transit-desktop-actions` | success | Azure/eastus | `20261129.15.1` | Az-Slow(>=57s) | 88.8 | 63 | 9.3 | 8.6 | 931.3 | 3.0 | 2.5 (1p) | 0.4 | 2/0/0/0 |
| 47091690455 | 1 | `144203439527` | `R4-image-hold` | `cinema-narrow` | success | Azure/northcentralus | `20261122.9.1` | Az-Fast(<47s) | 67.2 | 43 | 9.2 | 7.8 | 460.5 | 0.7 | 2.7 (1p) | 0.3 | 3/0/0/0 |
| 47091690455 | 1 | `144203440017` | `R4-image-hold` | `transit-desktop` | success | AWS/us-west-2 | `20261129.15.1` | AWS(40-47s) | 102.1 | 44 | 33.4 | 8.1 | 761.8 | 1.8 | 5.1 (1p) | 0.3 | 6/0/0/0 |
| 47083370633 | 1 | `144174389874` | `R4-fail-1` | `church` | success | Azure/westus2 | `20261129.15.1` | Az-Fast(<47s) | 72.4 | 40 | 15.2 | 7.3 | 876.4 | 2.4 | 4.5 (1p) | 0.3 | 10/0/0/0 |
| 47083370633 | 1 | `144174389901` | `R4-fail-1` | `home-narrow` | success | Azure/centralus | `20261129.15.1` | Az-Fast(<47s) | 62.9 | 40 | 9.6 | 6.9 | 567.1 | 0.8 | 3.2 (1p) | 0.3 | 3/0/0/0 |
| 47083370633 | 1 | `144174389918` | `R4-fail-1` | `transit-narrow` | success | Azure/eastus3 | `20261129.15.1` | Az-Slow(>=57s) | 92.7 | 61 | 15.2 | 9.2 | 1065.8 | 1.4 | 2.3 (1p) | 0.3 | 3/0/0/0 |
| 47083370633 | 1 | `144174389925` | `R4-fail-1` | `transit-desktop` | success | Azure/westus2 | `20261122.9.1` | Az-Mid(47-56s) | 82.7 | 51 | 15.4 | 7.9 | 820.8 | 1.9 | 4.2 (1p) | 0.3 | 6/0/0/0 |
| 47083370633 | 1 | `144174389959` | `R4-fail-1` | `cinema-narrow` | success | Azure/westus2 | `20261122.9.1` | Az-Mid(47-56s) | 77.4 | 51 | 10.3 | 7.9 | 505.4 | 0.8 | 4.3 (1p) | 0.3 | 3/0/0/0 |
| 47083370633 | 1 | `144174389975` | `R4-fail-1` | `cinema-desktop` | success | Azure/centralus | `20261122.9.1` | Az-Slow(>=57s) | 84.2 | 58 | 9.6 | 9.3 | 1005.8 | 4.4 | 3.9 (1p) | 0.3 | 7/0/0/0 |
| 47083370633 | 1 | `144174390044` | `R4-fail-1` | `transit-desktop-actions` | success | Azure/southcentralus | `20261122.9.1` | Az-Fast(<47s) | 66.7 | 39 | 14.4 | 6.6 | 676.9 | 2.0 | 3.1 (1p) | 0.3 | 2/0/0/0 |
| 47083370633 | 1 | `144174390048` | `R4-fail-1` | `remaining` | failure | Azure/westus3 | `20261122.9.1` | Az-Fast(<47s) | 63.8 | 41 | 9.1 | 6.5 | 819.8 | 2.3 | 6.7 (2p) | 0.2 | 45/4/0/0 |
| 47083370633 | 1 | `144174390110` | `R4-fail-1` | `power` | success | Azure/eastus | `20261122.9.1` | Az-Slow(>=57s) | 91.9 | 64 | 10.3 | 8.8 | 745.2 | 2.4 | 2.3 (1p) | 0.4 | 9/0/0/0 |
| 47083370633 | 1 | `144174390136` | `R4-fail-1` | `home-desktop` | success | Azure/centralus | `20261129.15.1` | Az-Fast(<47s) | 77.9 | 41 | 21.7 | 7.7 | 992.8 | 3.3 | 3.4 (1p) | 0.3 | 8/0/0/0 |
| 46840393955 | 1 | `143320301461` | `R3-accepted` | `cinema-desktop` | success | Azure/centralus | `20261122.9.1` | Az-Mid(47-56s) | 98.6 | 47 | 31.4 | 8.4 | 818.4 | — | — | 0.3 | 7/0/0/0 |
| 46840393955 | 1 | `143320301503` | `R3-accepted` | `cinema-narrow` | success | Azure/eastus2 | `20261122.9.1` | Az-Mid(47-56s) | 75.3 | 50 | 10.4 | 7.1 | 464.3 | — | — | 0.3 | 3/0/0/0 |
| 46840393955 | 1 | `143320301521` | `R3-accepted` | `home-narrow` | success | Azure/eastus | `20261122.9.1` | Az-Mid(47-56s) | 76.4 | 54 | 8.5 | 7.2 | 682.0 | — | — | 0.3 | 3/0/0/0 |
| 46840393955 | 1 | `143320301556` | `R3-accepted` | `power` | success | AWS/us-west-2 | `20261122.9.1` | AWS(40-47s) | 211.8 | 42 | 144.8 | 8.2 | 555.3 | — | — | 0.3 | 9/0/0/0 |
| 46840393955 | 1 | `143320301566` | `R3-accepted` | `transit-narrow` | success | Azure/eastus2 | `20261129.15.1` | Az-Slow(>=57s) | 109.1 | 64 | 21.0 | 8.8 | 960.6 | — | — | 0.4 | 3/0/0/0 |
| 46840393955 | 1 | `143320301594` | `R3-accepted` | `transit-desktop` | success | Azure/centralus | `20261122.9.1` | Az-Mid(47-56s) | 85.7 | 51 | 20.3 | 7.7 | 707.2 | — | — | 0.3 | 6/0/0/0 |
| 46840393955 | 1 | `143320301634` | `R3-accepted` | `remaining` | success | Azure/westus2 | `20261122.9.1` | Az-Mid(47-56s) | 82.4 | 54 | 12.8 | 8.5 | 915.9 | — | — | 0.3 | 46/0/0/0 |
| 46840393955 | 1 | `143320301649` | `R3-accepted` | `church` | success | Azure/eastus2 | `20261122.9.1` | Az-Mid(47-56s) | 76.3 | 51 | 9.9 | 7.3 | 951.1 | — | — | 0.3 | 10/0/0/0 |
| 46840393955 | 1 | `143320301672` | `R3-accepted` | `home-desktop` | success | Azure/westus2 | `20261122.9.1` | Az-Mid(47-56s) | 77.9 | 51 | 10.4 | 8.3 | 1175.2 | — | — | 0.3 | 8/0/0/0 |
| 46840393955 | 1 | `143320301691` | `R3-accepted` | `transit-desktop-actions` | success | Azure/southcentralus | `20261122.9.1` | Az-Slow(>=57s) | 98.5 | 65 | 15.5 | 8.7 | 870.1 | — | — | 0.5 | 2/0/0/0 |
| 46833132509 | 1 | `143295923689` | `R2-accepted` | `home-desktop` | success | Azure/westus2 | `20261122.9.1` | Az-Slow(>=57s) | 89.2 | 62 | 9.1 | 9.8 | 1331.5 | — | — | 0.4 | 8/0/0/0 |
| 46833132509 | 1 | `143295923756` | `R2-accepted` | `remaining` | success | Azure/centralus | `20261122.9.1` | Az-Slow(>=57s) | 92.9 | 63 | 12.9 | 8.9 | 1051.9 | — | — | 0.4 | 46/0/0/0 |
| 46833132509 | 1 | `143295923770` | `R2-accepted` | `transit-desktop-actions` | success | Azure/westus | `20261122.9.1` | Az-Slow(>=57s) | 198.8 | 64 | 115.6 | 9.7 | 853.3 | — | — | 0.4 | 2/0/0/0 |
| 46833132509 | 1 | `143295923780` | `R2-accepted` | `cinema-narrow` | success | Azure/eastus2 | `20261129.15.1` | Az-Slow(>=57s) | 104.2 | 64 | 16.8 | 8.9 | 567.3 | — | — | 0.4 | 3/0/0/0 |
| 46833132509 | 1 | `143295923789` | `R2-accepted` | `transit-narrow` | success | Azure/northcentralus | `20261122.9.1` | Az-Slow(>=57s) | 92.2 | 64 | 10.1 | 9.3 | 1003.3 | — | — | 0.4 | 3/0/0/0 |
| 46833132509 | 1 | `143295923790` | `R2-accepted` | `home-narrow` | success | Azure/centralus | `20261122.9.1` | Az-Mid(47-56s) | 85.6 | 47 | 18.5 | 8.6 | 652.4 | — | — | 0.3 | 3/0/0/0 |
| 46833132509 | 1 | `143295923806` | `R2-accepted` | `church` | success | Azure/eastus2 | `20261122.9.1` | Az-Mid(47-56s) | 85.0 | 52 | 14.3 | 7.1 | 992.1 | — | — | 0.4 | 10/0/0/0 |
| 46833132509 | 1 | `143295923819` | `R2-accepted` | `transit-desktop` | success | Azure/centralus | `20261122.9.1` | Az-Fast(<47s) | 80.4 | 41 | 25.0 | 7.3 | 627.3 | — | — | 0.3 | 6/0/0/0 |
| 46833132509 | 1 | `143295923830` | `R2-accepted` | `power` | success | Azure/centralus | `20261122.9.1` | Az-Fast(<47s) | 79.6 | 41 | 24.8 | 7.2 | 540.3 | — | — | 0.3 | 9/0/0/0 |
| 46833132509 | 1 | `143295923865` | `R2-accepted` | `cinema-desktop` | success | Azure/eastus | `20261122.9.1` | Az-Mid(47-56s) | 75.6 | 52 | 8.6 | 7.3 | 867.3 | — | — | 0.3 | 7/0/0/0 |
| 46819762823 | 1 | `143251317273` | `R2-fail` | `transit-narrow` | success | Azure/eastus | `20261122.9.1` | Az-Slow(>=57s) | 91.3 | 64 | 9.7 | 9.3 | 983.0 | — | — | 0.4 | 3/0/0/0 |
| 46819762823 | 1 | `143251317312` | `R2-fail` | `church` | failure | Azure/centralus | `20261122.9.1` | Az-Fast(<47s) | 56.3 | 36 | 7.2 | 6.6 | 771.5 | — | — | 0.2 | 7/3/0/0 |
| 46819762823 | 1 | `143251317338` | `R2-fail` | `transit-desktop` | failure | Azure/eastus | `20261122.9.1` | Az-Slow(>=57s) | 89.7 | 64 | 9.0 | 8.7 | 895.5 | — | — | 0.3 | 5/1/0/0 |
| 46819762823 | 1 | `143251317344` | `R2-fail` | `cinema-desktop` | failure | Azure/centralus | `20261129.15.1` | Az-Fast(<47s) | 60.4 | 39 | 6.6 | 8.1 | 761.1 | — | — | 0.2 | 5/2/0/0 |
| 46819762823 | 1 | `143251317350` | `R2-fail` | `home-desktop` | failure | Azure/westus3 | `20261129.15.1` | Az-Mid(47-56s) | 81.9 | 56 | 8.0 | 8.1 | 1349.0 | — | — | 0.2 | 7/1/0/0 |
| 46819762823 | 1 | `143251317363` | `R2-fail` | `transit-desktop-actions` | success | Azure/westus2 | `20261122.9.1` | Az-Mid(47-56s) | 74.3 | 51 | 8.2 | 8.4 | 664.2 | — | — | 0.3 | 2/0/0/0 |
| 46819762823 | 1 | `143251317370` | `R2-fail` | `home-narrow` | success | Azure/westus2 | `20261122.9.1` | Az-Fast(<47s) | 61.5 | 40 | 7.7 | 7.1 | 555.5 | — | — | 0.3 | 3/0/0/0 |
| 46819762823 | 1 | `143251317385` | `R2-fail` | `power` | failure | Azure/westus2 | `20261122.9.1` | Az-Slow(>=57s) | 99.9 | 62 | 17.1 | 9.2 | 731.9 | — | — | 0.2 | 7/2/0/0 |
| 46819762823 | 1 | `143251317386` | `R2-fail` | `cinema-narrow` | success | Azure/eastus2 | `20261122.9.1` | Az-Mid(47-56s) | 75.1 | 51 | 9.5 | 7.1 | 468.0 | — | — | 0.3 | 3/0/0/0 |
| 46819762823 | 1 | `143251317446` | `R2-fail` | `remaining` | failure | Azure/eastus | `20261122.9.1` | Az-Slow(>=57s) | 89.4 | 63 | 9.6 | 8.7 | 1072.6 | — | — | 0.3 | 45/1/0/0 |
| 46787586194 | 1 | `143142442063` | `R1-accepted` | `home-narrow` | success | Azure/centralus | `20261122.9.1` | Az-Slow(>=57s) | 85.6 | 57 | 10.7 | 9.6 | 714.8 | — | — | 0.3 | 3/0/0/0 |
| 46787586194 | 1 | `143142442073` | `R1-accepted` | `remaining` | success | Azure/westus | `20261129.15.1` | Az-Mid(47-56s) | 82.4 | 52 | 9.7 | 8.3 | 862.2 | — | — | 0.3 | 44/0/0/0 |
| 46787586194 | 1 | `143142442078` | `R1-accepted` | `home-desktop` | success | Azure/centralus | `20261122.9.1` | Az-Mid(47-56s) | 77.2 | 51 | 10.5 | 7.7 | 1105.0 | — | — | 0.3 | 8/0/0/0 |
| 46787586194 | 1 | `143142442082` | `R1-accepted` | `cinema-desktop` | success | Azure/westus2 | `20261122.9.1` | Az-Mid(47-56s) | 85.3 | 53 | 14.7 | 8.1 | 868.9 | — | — | 0.3 | 7/0/0/0 |
| 46787586194 | 1 | `143142442110` | `R1-accepted` | `power` | success | Azure/eastus2 | `20261122.9.1` | Az-Slow(>=57s) | 82.5 | 57 | 8.6 | 8.6 | 674.2 | — | — | 0.3 | 9/0/0/0 |
| 46787586194 | 1 | `143142442114` | `R1-accepted` | `church` | success | Azure/eastus2 | `20261122.9.1` | Az-Mid(47-56s) | 76.3 | 52 | 8.6 | 7.4 | 941.6 | — | — | 0.3 | 10/0/0/0 |
| 46787586194 | 1 | `143142442123` | `R1-accepted` | `cinema-narrow` | success | Azure/centralus | `20261122.9.1` | Az-Mid(47-56s) | 75.5 | 49 | 9.3 | 8.8 | 489.5 | — | — | 0.3 | 3/0/0/0 |
| 46787586194 | 1 | `143142442143` | `R1-accepted` | `transit-desktop` | success | Azure/centralus | `20261122.9.1` | Az-Mid(47-56s) | 72.0 | 48 | 7.7 | 8.9 | 697.8 | — | — | 0.3 | 6/0/0/0 |
| 46787586194 | 1 | `143142442145` | `R1-accepted` | `transit-desktop-actions` | success | Azure/westus3 | `20261122.9.1` | Az-Mid(47-56s) | 80.3 | 52 | 9.3 | 7.8 | 713.8 | — | — | 0.3 | 2/0/0/0 |
| 46787586194 | 1 | `143142442588` | `R1-accepted` | `transit-narrow` | success | Azure/westus | `20261122.9.1` | Az-Mid(47-56s) | 86.8 | 52 | 17.8 | 8.2 | 816.8 | — | — | 0.3 | 3/0/0/0 |
| 46606624596 | 1 | `142502253428` | `PR135-accepted` | `transit-desktop-actions` | success | Azure/eastus | `20261122.9.1` | Az-Mid(47-56s) | 76.3 | 52 | 8.9 | 7.2 | 700.3 | 2.3 | 2.4 (1p) | 0.3 | 2/0/0/0 |
| 46606624596 | 1 | `142502253435` | `PR135-accepted` | `transit-narrow` | success | Azure/eastus2 | `20261122.9.1` | Az-Mid(47-56s) | 79.2 | 53 | 11.5 | 7.1 | 811.2 | 1.0 | 2.2 (1p) | 0.3 | 3/0/0/0 |
| 46606624596 | 1 | `142502253441` | `PR135-accepted` | `home-narrow` | success | Azure/centralus | `20261122.9.1` | Az-Slow(>=57s) | 105.4 | 62 | 20.0 | 11.2 | 729.7 | 1.1 | 3.5 (1p) | 0.4 | 3/0/0/0 |
| 46606624596 | 1 | `142502253469` | `PR135-accepted` | `church` | success | Azure/eastus2 | `20261122.9.1` | Az-Mid(47-56s) | 81.6 | 52 | 15.7 | 7.2 | 953.3 | 2.9 | 2.5 (1p) | 0.3 | 10/0/0/0 |
| 46606624596 | 1 | `142502253494` | `PR135-accepted` | `remaining` | success | Azure/northcentralus | `20261122.9.1` | Az-Slow(>=57s) | 94.3 | 64 | 12.5 | 9.1 | 1029.4 | 1.8 | 2.7 (1p) | 0.4 | 44/0/0/0 |
| 46606624596 | 1 | `142502253508` | `PR135-accepted` | `cinema-narrow` | success | AWS/us-west-2 | `20261122.9.1` | AWS(40-47s) | 100.3 | 41 | 32.6 | 8.5 | 456.8 | 0.7 | 4.8 (1p) | 0.3 | 3/0/0/0 |
| 46606624596 | 1 | `142502253529` | `PR135-accepted` | `transit-desktop` | success | Azure/westus3 | `20261122.9.1` | Az-Fast(<47s) | 60.7 | 40 | 7.3 | 6.7 | 582.0 | 1.4 | 3.8 (1p) | 0.3 | 6/0/0/0 |
| 46606624596 | 1 | `142502253531` | `PR135-accepted` | `home-desktop` | success | Azure/eastus2 | `20261122.9.1` | Az-Mid(47-56s) | 81.1 | 54 | 12.7 | 7.1 | 1182.1 | 3.9 | 2.7 (1p) | 0.3 | 8/0/0/0 |
| 46606624596 | 1 | `142502253538` | `PR135-accepted` | `power` | success | Azure/northcentralus | `20261122.9.1` | Az-Slow(>=57s) | 100.1 | 66 | 12.6 | 8.8 | 716.1 | 2.4 | 3.0 (1p) | 0.4 | 9/0/0/0 |
| 46606624596 | 1 | `142502253780` | `PR135-accepted` | `cinema-desktop` | success | Azure/westus2 | `20261122.9.1` | Az-Mid(47-56s) | 84.1 | 52 | 10.2 | 7.8 | 871.1 | 3.5 | 5.2 (1p) | 0.3 | 7/0/0/0 |
| 46598471418 | 1 | `142473414258` | `PR135-transit-diag` | `transit-runtime-diagnostic` | success | Azure/westus2 | `20261122.9.1` | Az-Mid(47-56s) | — | 53 | 11.5 | 8.0 | — | — | — | 0.3 | 1/0/0/0 |
| 46394252788 | 1 | `141765284066` | `PR135-fail-2` | `remaining` | success | Azure/southcentralus | `20261122.9.1` | Az-Mid(47-56s) | 76.3 | 52 | 9.5 | 7.3 | 863.3 | 1.4 | 3.1 (1p) | 0.3 | 44/0/0/0 |
| 46394252788 | 1 | `141765284070` | `PR135-fail-2` | `transit-desktop` | failure | Azure/westus3 | `20261122.9.1` | Az-Mid(47-56s) | 81.4 | 56 | 8.0 | 8.5 | 1066.9 | 19.7 | 16.7 (5p) | 0.2 | 5/0/1/0 |
| 46394252788 | 1 | `141765284072` | `PR135-fail-2` | `cinema-narrow` | success | AWS/us-west-2 | `20261122.9.1` | AWS(40-47s) | 90.5 | 43 | 25.5 | 8.2 | 468.7 | 0.7 | 4.8 (1p) | 0.3 | 3/0/0/0 |
| 46394252788 | 1 | `141765284083` | `PR135-fail-2` | `transit-desktop-actions` | success | AWS/us-east-1 | `20261122.9.1` | AWS(40-47s) | 84.3 | 44 | 20.7 | 7.4 | 734.8 | 2.6 | 2.8 (1p) | 0.3 | 2/0/0/0 |
| 46394252788 | 1 | `141765284091` | `PR135-fail-2` | `home-narrow` | success | Azure/northcentralus | `20261122.9.1` | Az-Slow(>=57s) | 93.6 | 62 | 14.2 | 9.4 | 753.1 | 1.2 | 2.7 (1p) | 0.3 | 3/0/0/0 |
| 46394252788 | 1 | `141765284097` | `PR135-fail-2` | `cinema-desktop` | success | Azure/westus3 | `20261122.9.1` | Az-Mid(47-56s) | 79.2 | 54 | 9.9 | 7.1 | 865.5 | 3.5 | 4.4 (1p) | 0.3 | 7/0/0/0 |
| 46394252788 | 1 | `141765284148` | `PR135-fail-2` | `church` | success | Azure/northcentralus | `20261122.9.1` | Az-Slow(>=57s) | 92.2 | 65 | 9.9 | 9.2 | 1163.5 | 3.7 | 3.4 (1p) | 0.4 | 10/0/0/0 |
| 46394252788 | 1 | `141765284170` | `PR135-fail-2` | `transit-narrow` | success | Azure/southcentralus | `20261122.9.1` | Az-Slow(>=57s) | 89.3 | 64 | 9.1 | 8.7 | 1103.6 | 1.4 | 3.1 (1p) | 0.4 | 3/0/0/0 |
| 46394252788 | 1 | `141765284192` | `PR135-fail-2` | `power` | success | Azure/westus3 | `20261122.9.1` | Az-Fast(<47s) | 58.1 | 38 | 6.9 | 6.7 | 497.0 | 1.5 | 3.8 (1p) | 0.3 | 9/0/0/0 |
| 46394252788 | 1 | `141765284233` | `PR135-fail-2` | `home-desktop` | success | AWS/us-west-2 | `20261122.9.1` | AWS(40-47s) | 88.4 | 43 | 19.3 | 8.4 | 1052.5 | 3.7 | 5.9 (1p) | 0.3 | 8/0/0/0 |
| 46352149210 | 1 | `141628534549` | `PR135-fail-1` | `power` | success | Azure/westus3 | `20261122.9.1` | Az-Fast(<47s) | 62.3 | 38 | 8.3 | 9.7 | 488.6 | 1.5 | 3.5 (1p) | 0.2 | 9/0/0/0 |
| 46352149210 | 1 | `141628534562` | `PR135-fail-1` | `home-desktop` | success | Azure/westus3 | `20261122.9.1` | Az-Fast(<47s) | 61.0 | 40 | 6.7 | 7.2 | 990.0 | 3.2 | 3.8 (1p) | 0.3 | 8/0/0/0 |
| 46352149210 | 1 | `141628534563` | `PR135-fail-1` | `cinema-narrow` | success | Azure/centralus | `20261122.9.1` | Az-Mid(47-56s) | 81.7 | 49 | 16.4 | 8.8 | 499.9 | 0.8 | 2.9 (1p) | 0.3 | 3/0/0/0 |
| 46352149210 | 1 | `141628534566` | `PR135-fail-1` | `home-narrow` | success | Azure/westus3 | `20261122.9.1` | Az-Mid(47-56s) | 77.6 | 53 | 9.0 | 7.7 | 652.0 | 0.9 | 3.3 (1p) | 0.3 | 3/0/0/0 |
| 46352149210 | 1 | `141628534593` | `PR135-fail-1` | `transit-desktop-actions` | failure | Azure/eastus | `20261122.9.1` | Az-Slow(>=57s) | 95.3 | 64 | 14.0 | 9.0 | 1102.5 | 19.5 | 7.8 (4p) | 0.2 | 1/0/1/0 |
| 46352149210 | 1 | `141628534599` | `PR135-fail-1` | `remaining` | success | AWS/us-west-2 | `20261122.9.1` | AWS(40-47s) | 95.0 | 44 | 25.3 | 8.0 | 838.5 | 1.3 | 5.0 (1p) | 0.3 | 44/0/0/0 |
| 46352149210 | 1 | `141628534600` | `PR135-fail-1` | `cinema-desktop` | success | Azure/westus3 | `20261122.9.1` | Az-Mid(47-56s) | 87.7 | 51 | 15.3 | 7.6 | 839.2 | 3.5 | 4.1 (1p) | 0.3 | 7/0/0/0 |
| 46352149210 | 1 | `141628534630` | `PR135-fail-1` | `transit-narrow` | success | AWS/us-west-2 | `20261122.9.1` | AWS(40-47s) | 85.1 | 42 | 21.1 | 8.1 | 866.8 | 0.9 | 4.6 (1p) | 0.3 | 3/0/0/0 |
| 46352149210 | 1 | `141628534643` | `PR135-fail-1` | `transit-desktop` | success | AWS/us-west-2 | `20261122.9.1` | AWS(40-47s) | 97.6 | 44 | 30.9 | 8.1 | 752.1 | 1.9 | 4.8 (1p) | 0.3 | 6/0/0/0 |
| 46352149210 | 1 | `141628534768` | `PR135-fail-1` | `church` | success | Azure/eastus2 | `20261122.9.1` | Az-Mid(47-56s) | 75.7 | 51 | 9.5 | 7.0 | 979.3 | 2.9 | 2.2 (1p) | 0.3 | 10/0/0/0 |

### B-2. 10 群以前（P3〜T3、`run_id < 46352149210`、96 jobs）

failed-only 引継ぎ browser 1 job（`#46217567010` att 2）を除外した全 96 実実行 browser job（早期 cancel ログ欠損 5 job を含む）。

| Run ID | Att | Job ID | Label | Group | 結果 | OS | Cloud / Region | Image | Tier | setup (s) | npm ci (s) | apt (s) | DL (s) | browser (s) | P/F/T/I |
|---:|:---:|---:|---|---|---|---|---|---|---|---:|---:|---:|---:|---:|---|
| 46299483694 | 1 | `141461555366` | `T3-accepted` | `remaining` | success | u26 | Azure/eastus2 | `20261122.9.1` | Az-Mid(47-56s) | 73.8 | 51 | 8.2 | 7.1 | 873.3 | 44/0/0/0 |
| 46299483694 | 1 | `141461555394` | `T3-accepted` | `cinema-narrow` | success | u26 | Azure/southcentralus | `20261122.9.1` | Az-Fast(<47s) | 63.6 | 41 | 8.1 | 7.2 | 448.6 | 3/0/0/0 |
| 46299483694 | 1 | `141461555398` | `T3-accepted` | `transit-desktop` | success | u26 | Azure/eastus2 | `20261122.9.1` | Az-Slow(>=57s) | 87.5 | 61 | 9.0 | 8.8 | 1917.3 | 8/0/0/0 |
| 46299483694 | 1 | `141461555417` | `T3-accepted` | `cinema-desktop` | success | u26 | AWS/us-east-1 | `20261122.9.1` | AWS(40-47s) | 80.3 | 43 | 15.6 | 7.3 | 778.8 | 7/0/0/0 |
| 46299483694 | 1 | `141461555422` | `T3-accepted` | `power` | success | u26 | Azure/westus | `20261122.9.1` | Az-Slow(>=57s) | 81.9 | 57 | 8.9 | 8.8 | 715.8 | 9/0/0/0 |
| 46299483694 | 1 | `141461555432` | `T3-accepted` | `home-narrow` | success | u26 | Azure/eastus2 | `20261122.9.1` | Az-Slow(>=57s) | 90.9 | 64 | 10.0 | 8.7 | 747.3 | 3/0/0/0 |
| 46299483694 | 1 | `141461555442` | `T3-accepted` | `transit-narrow` | success | u26 | Azure/westcentralus | `20261122.9.1` | Az-Slow(>=57s) | 90.7 | 66 | 8.8 | 8.5 | 1122.7 | 3/0/0/0 |
| 46299483694 | 1 | `141461555467` | `T3-accepted` | `home-desktop` | success | u26 | Azure/westus3 | `20261122.9.1` | Az-Mid(47-56s) | 78.1 | 53 | 9.4 | 7.2 | 1134.5 | 8/0/0/0 |
| 46299483694 | 1 | `141461555483` | `T3-accepted` | `church` | success | u26 | Azure/centralus | `20261122.9.1` | Az-Fast(<47s) | 59.8 | 38 | 7.5 | 7.1 | 816.0 | 10/0/0/0 |
| 46256992303 | 1 | `141328322805` | `T3-fail` | `cinema-desktop` | success | u26 | Azure/westus3 | `20261122.9.1` | Az-Mid(47-56s) | 72.8 | 51 | 7.9 | 7.0 | 839.6 | 7/0/0/0 |
| 46256992303 | 1 | `141328322807` | `T3-fail` | `home-narrow` | success | u26 | Azure/westus2 | `20261122.9.1` | Az-Mid(47-56s) | 77.9 | 52 | 10.3 | 7.5 | 660.1 | 3/0/0/0 |
| 46256992303 | 1 | `141328322811` | `T3-fail` | `transit-desktop` | cancelled | u26 | Azure/eastus2 | `20261122.9.1` | Az-Slow(>=57s) | 88.9 | 64 | 8.8 | 8.6 | 2023.1 | 5/1/0/2 |
| 46256992303 | 1 | `141328322814` | `T3-fail` | `cinema-narrow` | success | u26 | Azure/eastus | `20261122.9.1` | Az-Slow(>=57s) | 90.8 | 64 | 9.7 | 8.5 | 564.6 | 3/0/0/0 |
| 46256992303 | 1 | `141328322823` | `T3-fail` | `home-desktop` | failure | u26 | Azure/eastus2 | `20261122.9.1` | Az-Slow(>=57s) | 88.4 | 61 | 9.2 | 9.6 | 1383.7 | 7/1/0/0 |
| 46256992303 | 1 | `141328322829` | `T3-fail` | `power` | success | u26 | Azure/eastus2 | `20261122.9.1` | Az-Slow(>=57s) | 88.0 | 61 | 8.8 | 9.0 | 696.2 | 9/0/0/0 |
| 46256992303 | 1 | `141328322838` | `T3-fail` | `transit-narrow` | success | u26 | Azure/westus | `20261122.9.1` | Az-Mid(47-56s) | 77.4 | 53 | 8.6 | 7.8 | 937.8 | 3/0/0/0 |
| 46256992303 | 1 | `141328322850` | `T3-fail` | `remaining` | success | u26 | Azure/westus2 | `20261122.9.1` | Az-Slow(>=57s) | 91.4 | 64 | 9.2 | 9.1 | 1042.7 | 44/0/0/0 |
| 46256992303 | 1 | `141328322890` | `T3-fail` | `church` | success | u26 | Azure/centralus | `20261122.9.1` | Az-Fast(<47s) | 59.5 | 40 | 7.3 | 6.7 | 824.1 | 10/0/0/0 |
| 46229622711 | 1 | `141242875859` | `T2-accepted` | `home-desktop` | success | u26 | AWS/us-east-1 | `20261122.9.1` | AWS(40-47s) | 88.7 | 43 | 27.1 | 7.4 | 995.8 | 8/0/0/0 |
| 46229622711 | 1 | `141242875863` | `T2-accepted` | `power` | success | u26 | Azure/eastus3 | `20261122.9.1` | Az-Slow(>=57s) | 86.9 | 61 | 9.2 | 9.1 | 690.7 | 9/0/0/0 |
| 46229622711 | 1 | `141242875874` | `T2-accepted` | `cinema-desktop` | success | u26 | Azure/westus | `20261122.9.1` | Az-Slow(>=57s) | 89.0 | 63 | 8.5 | 9.5 | 1017.8 | 7/0/0/0 |
| 46229622711 | 1 | `141242875878` | `T2-accepted` | `cinema-narrow` | success | u26 | Azure/northcentralus | `20261122.9.1` | Az-Slow(>=57s) | 98.2 | 61 | 18.1 | 9.8 | 554.5 | 3/0/0/0 |
| 46229622711 | 1 | `141242875890` | `T2-accepted` | `church` | success | u26 | Azure/centralus | `20261122.9.1` | Az-Fast(<47s) | 59.5 | 38 | 7.4 | 7.0 | 779.8 | 10/0/0/0 |
| 46229622711 | 1 | `141242875909` | `T2-accepted` | `remaining` | success | u26 | AWS/us-west-2 | `20261122.9.1` | AWS(40-47s) | 89.4 | 43 | 23.6 | 8.2 | 792.7 | 44/0/0/0 |
| 46229622711 | 1 | `141242875956` | `T2-accepted` | `home-narrow` | success | u26 | Azure/eastus2 | `20261122.9.1` | Az-Mid(47-56s) | 75.7 | 52 | 8.8 | 7.0 | 626.5 | 3/0/0/0 |
| 46217567010 | 1 | `141205501467` | `T1-candA-accepted` | `remaining` | cancelled | u26 | Azure/centralus | `20261122.9.1` | Az-Mid(47-56s) | 76.8 | 53 | 8.7 | 8.0 | 596.0 | 36/0/0/8 |
| 46217567010 | 1 | `141205501482` | `T1-candA-accepted` | `cinema-narrow` | success | u26 | AWS/us-east-1 | `20261122.9.1` | AWS(40-47s) | 92.5 | 43 | 26.9 | 7.3 | 449.9 | 3/0/0/0 |
| 46217567010 | 1 | `141205501485` | `T1-candA-accepted` | `church` | cancelled | — | — | `—` | Az-Fast(<47s) | — | 44 | — | — | — | 0/0/0/0 |
| 46217567010 | 1 | `141205501497` | `T1-candA-accepted` | `cinema-desktop` | cancelled | — | — | `—` | Az-Mid(47-56s) | — | 51 | — | — | 583.0 | 0/0/0/0 |
| 46217567010 | 1 | `141205501498` | `T1-candA-accepted` | `home-narrow` | cancelled | — | — | `—` | Az-Slow(>=57s) | — | 63 | — | — | — | 0/0/0/0 |
| 46217567010 | 1 | `141205501513` | `T1-candA-accepted` | `power` | cancelled | — | — | `—` | Az-Slow(>=57s) | — | 62 | — | — | — | 0/0/0/0 |
| 46217567010 | 1 | `141205501528` | `T1-candA-accepted` | `home-desktop` | cancelled | — | — | `—` | Az-Slow(>=57s) | — | 62 | — | — | — | 0/0/0/0 |
| 46217567010 | 2 | `141224364719` | `T1-candA-accepted` | `home-narrow` | success | u26 | Azure/westus2 | `20261122.9.1` | Az-Mid(47-56s) | 86.7 | 56 | 11.1 | 8.3 | 649.7 | 3/0/0/0 |
| 46217567010 | 2 | `141224364811` | `T1-candA-accepted` | `home-desktop` | success | u26 | Azure/centralus | `20261122.9.1` | Az-Fast(<47s) | 62.2 | 40 | 8.4 | 7.0 | 987.4 | 8/0/0/0 |
| 46217567010 | 2 | `141224364819` | `T1-candA-accepted` | `power` | success | u26 | Azure/southcentralus | `20261122.9.1` | Az-Slow(>=57s) | 101.0 | 66 | 14.9 | 9.1 | 688.6 | 9/0/0/0 |
| 46217567010 | 2 | `141224364886` | `T1-candA-accepted` | `cinema-desktop` | success | u26 | Azure/southcentralus | `20261122.9.1` | Az-Mid(47-56s) | 73.3 | 51 | 8.1 | 7.3 | 813.3 | 7/0/0/0 |
| 46217567010 | 2 | `141224364899` | `T1-candA-accepted` | `remaining` | success | u26 | Azure/westus3 | `20261122.9.1` | Az-Mid(47-56s) | 77.7 | 53 | 8.6 | 7.6 | 874.0 | 44/0/0/0 |
| 46217567010 | 2 | `141224365152` | `T1-candA-accepted` | `church` | success | u26 | Azure/centralus | `20261122.9.1` | Az-Mid(47-56s) | 77.5 | 53 | 10.2 | 7.6 | 926.0 | 10/0/0/0 |
| 46138318495 | 1 | `140959013827` | `T1-runtime-accepted` | `cinema-desktop` | success | u26 | Azure/eastus2 | `20261122.9.1` | Az-Mid(47-56s) | 76.7 | 53 | 9.3 | 7.3 | 851.4 | 7/0/0/0 |
| 46138318495 | 1 | `140959013837` | `T1-runtime-accepted` | `home-narrow` | success | u26 | Azure/eastus3 | `20261122.9.1` | Az-Slow(>=57s) | 85.8 | 60 | 8.9 | 9.2 | 726.5 | 3/0/0/0 |
| 46138318495 | 1 | `140959013859` | `T1-runtime-accepted` | `home-desktop` | success | u26 | Azure/eastus | `20261122.9.1` | Az-Slow(>=57s) | 88.4 | 63 | 8.8 | 9.0 | 1343.4 | 8/0/0/0 |
| 46138318495 | 1 | `140959013870` | `T1-runtime-accepted` | `remaining` | success | u26 | Azure/eastus3 | `20261122.9.1` | Az-Slow(>=57s) | 88.1 | 62 | 9.4 | 9.1 | 1013.9 | 44/0/0/0 |
| 46138318495 | 1 | `140959013886` | `T1-runtime-accepted` | `power` | success | u26 | Azure/westus3 | `20261122.9.1` | Az-Mid(47-56s) | 75.8 | 52 | 8.9 | 7.8 | 573.6 | 9/0/0/0 |
| 46138318495 | 1 | `140959013992` | `T1-runtime-accepted` | `cinema-narrow` | success | u26 | Azure/eastus | `20261122.9.1` | Az-Slow(>=57s) | 88.2 | 63 | 8.6 | 8.5 | 534.7 | 3/0/0/0 |
| 46138318495 | 1 | `140959014003` | `T1-runtime-accepted` | `church` | success | u26 | AWS/us-east-1 | `20261122.9.1` | AWS(40-47s) | 91.8 | 44 | 24.3 | 7.4 | 887.3 | 10/0/0/0 |
| 46000628519 | 1 | `140511845561` | `H3-accepted` | `remaining` | success | u26 | Azure/eastus | `20261116.202.1` | Az-Slow(>=57s) | 87.5 | 63 | 7.3 | 8.4 | 989.7 | 44/0/0/0 |
| 46000628519 | 1 | `140511845565` | `H3-accepted` | `home-desktop` | success | u26 | Azure/westus2 | `20261122.9.1` | Az-Slow(>=57s) | 92.5 | 57 | 19.6 | 9.0 | 1330.5 | 8/0/0/0 |
| 46000628519 | 1 | `140511845587` | `H3-accepted` | `cinema-desktop` | success | u26 | Azure/eastus | `20261122.9.1` | Az-Mid(47-56s) | 90.7 | 56 | 10.0 | 14.1 | 888.3 | 7/0/0/0 |
| 46000628519 | 1 | `140511845614` | `H3-accepted` | `church` | success | u26 | Azure/westus2 | `20261116.202.1` | Az-Mid(47-56s) | 78.4 | 51 | 10.8 | 7.9 | 945.7 | 10/0/0/0 |
| 46000628519 | 1 | `140511845652` | `H3-accepted` | `cinema-narrow` | success | u26 | Azure/westus | `20261122.9.1` | Az-Slow(>=57s) | 89.7 | 62 | 9.6 | 8.8 | 525.7 | 3/0/0/0 |
| 46000628519 | 1 | `140511845667` | `H3-accepted` | `power` | success | u26 | Azure/eastus2 | `20261116.202.1` | Az-Slow(>=57s) | 109.8 | 60 | 16.1 | 21.7 | 678.5 | 9/0/0/0 |
| 46000628519 | 1 | `140511846486` | `H3-accepted` | `home-narrow` | success | u26 | Azure/eastus | `20261116.202.1` | Az-Slow(>=57s) | 93.3 | 63 | 13.2 | 8.6 | 732.3 | 3/0/0/0 |
| 45977971404 | 1 | `140435287164` | `H2-accepted` | `cinema-narrow` | success | u26 | Azure/westus | `20261122.9.1` | Az-Slow(>=57s) | 92.7 | 65 | 9.9 | 9.0 | 548.0 | 3/0/0/0 |
| 45977971404 | 1 | `140435287192` | `H2-accepted` | `remaining` | success | u26 | Azure/eastus2 | `20261116.202.1` | Az-Mid(47-56s) | 74.9 | 52 | 8.4 | 7.1 | 847.0 | 44/0/0/0 |
| 45977971404 | 1 | `140435287209` | `H2-accepted` | `cinema-desktop` | success | u26 | AWS/us-west-2 | `20261116.88.1` | AWS(40-47s) | 86.2 | 42 | 21.5 | 9.1 | 737.5 | 7/0/0/0 |
| 45977971404 | 1 | `140435287220` | `H2-accepted` | `church` | success | u26 | Azure/eastus | `20261122.9.1` | Az-Slow(>=57s) | 94.9 | 66 | 10.9 | 8.7 | 1154.8 | 10/0/0/0 |
| 45977971404 | 1 | `140435287257` | `H2-accepted` | `power` | success | u26 | Azure/eastus | `20261116.202.1` | Az-Slow(>=57s) | 91.4 | 66 | 9.0 | 8.8 | 692.0 | 9/0/0/0 |
| 45969606988 | 1 | `140407436831` | `H1-accepted` | `church` | success | u26 | Azure/centralus | `20261116.202.1` | Az-Fast(<47s) | 71.7 | 46 | 9.1 | 8.2 | 935.3 | 10/0/0/0 |
| 45969606988 | 1 | `140407436879` | `H1-accepted` | `cinema-desktop` | success | u26 | Azure/centralus | `20261116.202.1` | Az-Fast(<47s) | 70.2 | 42 | 11.8 | 8.4 | 807.6 | 7/0/0/0 |
| 45969606988 | 1 | `140407436934` | `H1-accepted` | `cinema-narrow` | success | u26 | Azure/westcentralus | `20261116.202.1` | Az-Slow(>=57s) | 88.5 | 63 | 8.1 | 8.9 | 524.9 | 3/0/0/0 |
| 45969606988 | 1 | `140407436937` | `H1-accepted` | `power` | success | u26 | Azure/westus2 | `20261116.202.1` | Az-Mid(47-56s) | 78.1 | 52 | 10.0 | 8.4 | 570.1 | 9/0/0/0 |
| 45969606988 | 1 | `140407437012` | `H1-accepted` | `remaining` | success | u26 | AWS/us-east-1 | `20261122.9.1` | AWS(40-47s) | 83.4 | 42 | 20.1 | 7.3 | 796.2 | 44/0/0/0 |
| 45964113449 | 1 | `140389443894` | `H1-fail` | `church` | success | u26 | Azure/westcentralus | `20261116.202.1` | Az-Slow(>=57s) | 86.8 | 62 | 7.5 | 8.8 | 1064.2 | 10/0/0/0 |
| 45964113449 | 1 | `140389443932` | `H1-fail` | `cinema-desktop` | success | u26 | Azure/eastus | `20261116.202.1` | Az-Slow(>=57s) | 94.7 | 64 | 13.3 | 8.6 | 1018.1 | 7/0/0/0 |
| 45964113449 | 1 | `140389443933` | `H1-fail` | `power` | success | u26 | Azure/canadaeast | `20261122.9.1` | Az-Slow(>=57s) | 90.7 | 65 | 9.1 | 9.2 | 691.3 | 9/0/0/0 |
| 45964113449 | 1 | `140389443969` | `H1-fail` | `cinema-narrow` | success | u26 | Azure/northcentralus | `20261116.202.1` | Az-Slow(>=57s) | 88.5 | 64 | 7.9 | 9.3 | 537.6 | 3/0/0/0 |
| 45964113449 | 1 | `140389443985` | `H1-fail` | `remaining` | failure | u26 | Azure/centralus | `20261116.202.1` | Az-Fast(<47s) | 64.3 | 40 | 9.7 | 7.6 | 764.8 | 43/1/0/0 |
| 44807419513 | 1 | `136536131329` | `PR119-accepted` | `power` | success | u26 | Azure/westus3 | `20261116.202.1` | Az-Slow(>=57s) | 88.6 | 62 | 8.1 | 9.0 | 681.0 | 9/0/0/0 |
| 44807419513 | 1 | `136536131332` | `PR119-accepted` | `cinema-narrow` | success | u26 | Azure/westus3 | `20261116.202.1` | Az-Fast(<47s) | 83.1 | 38 | 29.9 | 6.2 | 386.5 | 3/0/0/0 |
| 44807419513 | 1 | `136536131385` | `PR119-accepted` | `church` | success | u26 | AWS/us-west-2 | `20261116.88.1` | AWS(40-47s) | 103.6 | 43 | 31.8 | 8.6 | 861.1 | 10/0/0/0 |
| 44807419513 | 1 | `136536131406` | `PR119-accepted` | `cinema-desktop` | success | u26 | Azure/eastus | `20261116.202.1` | Az-Slow(>=57s) | 89.9 | 63 | 8.4 | 8.9 | 1053.8 | 7/0/0/0 |
| 44807419513 | 1 | `136536131729` | `PR119-accepted` | `remaining` | success | u26 | Azure/northcentralus | `20261116.202.1` | Az-Slow(>=57s) | 95.6 | 67 | 10.3 | 10.1 | 1039.5 | 44/0/0/0 |
| 42426358047 | 1 | `128565745542` | `F3-merge-push` | `cinema-narrow` | success | u24 | Azure/westus3 | `20261101.360.1` | u24 | 68.7 | 42 | 10.7 | 7.9 | 449.6 | 3/0/0/0 |
| 42426358047 | 1 | `128565745561` | `F3-merge-push` | `power` | success | u24 | Azure/eastus2 | `20261101.360.1` | u24 | 80.5 | 53 | 10.4 | 9.1 | 674.7 | 9/0/0/0 |
| 42426358047 | 1 | `128565745589` | `F3-merge-push` | `church` | success | u24 | Azure/westus2 | `20261101.360.1` | u24 | 63.3 | 31 | 13.7 | 6.9 | 743.6 | 10/0/0/0 |
| 42426358047 | 1 | `128565745603` | `F3-merge-push` | `cinema-desktop` | success | u24 | Azure/centralus | `20261101.360.1` | u24 | 53.6 | 31 | 8.8 | 7.1 | 712.2 | 7/0/0/0 |
| 42426358047 | 1 | `128565745609` | `F3-merge-push` | `remaining` | success | u24 | Azure/westus | `20261101.360.1` | u24 | 85.1 | 53 | 11.9 | 10.0 | 1021.2 | 44/0/0/0 |
| 42423334707 | 1 | `128556658863` | `F3-dispatch` | `cinema-desktop` | success | u24 | Azure/westus3 | `20261101.360.1` | u24 | 54.1 | 30 | 9.2 | 7.2 | 658.8 | 7/0/0/0 |
| 42423334707 | 1 | `128556658901` | `F3-dispatch` | `power` | success | u24 | Azure/westus2 | `20261101.360.1` | u24 | 83.9 | 55 | 12.2 | 8.9 | 696.3 | 9/0/0/0 |
| 42423334707 | 1 | `128556658905` | `F3-dispatch` | `cinema-narrow` | success | u24 | Azure/centralus | `20261101.360.1` | u24 | 83.3 | 54 | 11.2 | 9.2 | 544.9 | 3/0/0/0 |
| 42423334707 | 1 | `128556658917` | `F3-dispatch` | `church` | success | u24 | Azure/eastus3 | `20261101.360.1` | u24 | 75.6 | 48 | 11.1 | 8.8 | 1137.9 | 10/0/0/0 |
| 42423334707 | 1 | `128556658930` | `F3-dispatch` | `remaining` | success | u24 | Azure/southcentralus | `20261101.360.1` | u24 | 56.8 | 33 | 9.4 | 7.4 | 752.6 | 44/0/0/0 |
| 42398617202 | 1 | `128481747682` | `F3-pr` | `cinema-narrow` | success | u24 | Azure/centralus | `20261101.360.1` | u24 | 82.1 | 54 | 10.7 | 9.3 | 532.5 | 3/0/0/0 |
| 42398617202 | 1 | `128481747689` | `F3-pr` | `church` | success | u24 | Azure/westus | `20261101.360.1` | u24 | 91.5 | 53 | 16.8 | 9.3 | 1100.6 | 10/0/0/0 |
| 42398617202 | 1 | `128481747741` | `F3-pr` | `power` | success | u24 | Azure/westus3 | `20261101.360.1` | u24 | 69.7 | 43 | 11.0 | 7.6 | 568.2 | 9/0/0/0 |
| 42398617202 | 1 | `128481747764` | `F3-pr` | `cinema-desktop` | success | u24 | Azure/westcentralus | `20261101.360.1` | u24 | 69.0 | 43 | 11.1 | 7.4 | 858.9 | 7/0/0/0 |
| 42398617202 | 1 | `128481747765` | `F3-pr` | `remaining` | success | u24 | Azure/eastus | `20261101.360.1` | u24 | 80.8 | 53 | 10.4 | 8.8 | 996.0 | 44/0/0/0 |
| 42353902587 | 1 | `128348057745` | `F3-3grp-pass` | `power` | success | u24 | Azure/centralus | `20261101.360.1` | u24 | 83.5 | 54 | 11.5 | 9.2 | 707.7 | 9/0/0/0 |
| 42353902587 | 1 | `128348057777` | `F3-3grp-pass` | `church` | success | u24 | Azure/centralus | `20261101.360.1` | u24 | 59.7 | 35 | 10.5 | 7.5 | 851.4 | 10/0/0/0 |
| 42353902587 | 1 | `128348057827` | `F3-3grp-pass` | `remaining` | success | u24 | Azure/westus2 | `20261101.360.1` | u24 | 74.1 | 44 | 14.0 | 8.0 | 2124.0 | 53/0/0/0 |
| 42271260614 | 1 | `128076864086` | `PR115-3grp` | `church` | success | u24 | Azure/eastus | `20261101.360.1` | u24 | 70.6 | 43 | 10.5 | 7.2 | 920.3 | 10/0/0/0 |
| 42271260614 | 1 | `128076864199` | `PR115-3grp` | `power` | success | u24 | Azure/eastus2 | `20261101.360.1` | u24 | 73.8 | 43 | 12.8 | 7.5 | 579.2 | 9/0/0/0 |
| 42271260614 | 1 | `128076864392` | `PR115-3grp` | `remaining` | success | u24 | Azure/centralus | `20261101.360.1` | u24 | 59.2 | 34 | 9.9 | 7.0 | 696.2 | 43/0/0/0 |
| 42248061774 | 1 | `127996222692` | `Pre115-1grp` | `all-single-job` | success | u24 | Azure/westus | `20261101.360.1` | u24 | 91.7 | 54 | 17.6 | 10.2 | 2759.3 | 62/0/0/0 |
| 41275168393 | 1 | `124756128647` | `C3-merge` | `all-single-job` | success | u24 | Azure/eastus | `20261025.353.1` | u24 | 68.0 | 43 | 9.7 | 7.2 | 2198.1 | 62/0/0/0 |
| 40855375831 | 1 | `123385434319` | `P3-merge` | `all-single-job` | success | u24 | Azure/eastus | `20261025.353.1` | u24 | 36.1 | 9 | 11.6 | 7.5 | 1373.9 | 52/0/0/0 |

## Table C. `npm ci` 1 秒度数分布・閾値感度および `apt` リージョン母数

### C-1. `ubuntu-26.04` browser job の `npm ci` 1 秒ヒストグラム（単一診断除く n=211）

```text
Azure u26 (excl diag, n=187; 診断 #46598471418 は 53s に +1 -> incl diag n=188):
  36s:  1 #
  37s:  5 #####
  38s:  7 #######
  39s:  2 ##
  40s:  8 ########
  41s:  6 ######
  42s:  2 ##
  43s:  1 #
  44s:  0   <-- 0
  45s:  0   <-- 0
  46s:  2 ##
  47s:  2 ##
  48s:  1 #
  49s:  3 ###
  50s:  1 #
  51s: 21 #####################
  52s: 22 ######################
  53s: 15 ###############
  54s:  6 ######
  55s:  0   <-- 0
  56s:  5 #####
  57s:  5 #####
  58s:  1 #
  59s:  0   <-- 0
  60s:  2 ##
  61s:  7 #######
  62s: 12 ############
  63s: 17 #################
  64s: 19 ###################
  65s:  8 ########
  66s:  5 #####
  67s:  1 #

AWS u26 (n=24):
  41s:  2 ##
  42s:  5 #####
  43s:  9 #########
  44s:  5 #####
  45s:  3 ###
```

### C-2. Azure `npm ci` 事後閾値の感度分析（u26 単一診断除く n=187）

| 閾値案 (Fast / Mid / Slow) | Fast 件数 (%) | Mid 件数 (%) | Slow 件数 (%) | 備考 |
|---|---:|---:|---:|---|
| `<45s` / `45–56s` / `≥57s` | 32 (17.1%) | 78 (41.7%) | 77 (41.2%) | 44–45s は 0 件、46s (2件) が Mid へ移動 |
| `<46s` / `46–56s` / `≥57s` | 32 (17.1%) | 78 (41.7%) | 77 (41.2%) | 同上 |
| `<47s` / `47–56s` / `≥57s` | 34 (18.2%) | 76 (40.6%) | 77 (41.2%) | **本書採用区分**（55s が 0 件、56s 5件が Mid 上端） |
| `<48s` / `48–56s` / `≥57s` | 36 (19.3%) | 74 (39.6%) | 77 (41.2%) | 47s (2件) が Fast へ移動 |
| `<47s` / `47–55s` / `≥56s` | 34 (18.2%) | 71 (38.0%) | 82 (43.9%) | 56s (5件) が Slow へ移動 |
| `<47s` / `47–57s` / `≥58s` | 34 (18.2%) | 81 (43.3%) | 72 (38.5%) | 57s (5件) が Mid へ移動 |
| `<47s` / `47–58s` / `≥59s` | 34 (18.2%) | 82 (43.9%) | 71 (38.0%) | 57–58s (6件) が Mid へ移動、59s は 0 件 |

### C-3. Cloud / Region 別 `apt` 母数と異常件数（u26 単一診断除く n=211）

| Cloud / Region | 総 job 数 (n) | 正常 `apt` 中央値 (<100s) | 正常範囲 (s) | `apt ≥ 100s` 件数 | `apt ≥ 600s` 件数 | 注記 |
|---|---:|---:|---:|---:|---:|---|
| AWS/us-east-1 | 10 | 23.6s | 15.6–27.1 | 0 | 0 |  |
| AWS/us-west-2 | 14 | 25.5s | 19.3–33.4 | 1 | 0 | 12-02 `R3-accepted` power 144.8s |
| Azure/canadaeast | 1 | 9.1s | 9.1–9.1 | 0 | 0 |  |
| Azure/centralus | 33 | 10.2s | 6.6–31.4 | 0 | 0 |  |
| Azure/eastus | 28 | 9.6s | 7.3–23.5 | 0 | 0 |  |
| Azure/eastus2 | 31 | 10.0s | 8.2–21.0 | 0 | 0 |  |
| Azure/eastus3 | 4 | 9.3s | 8.9–15.2 | 0 | 0 |  |
| Azure/northcentralus | 10 | 10.2s | 7.9–18.1 | 0 | 0 |  |
| Azure/southcentralus | 14 | 9.3s | 7.2–15.5 | 0 | 0 |  |
| Azure/westcentralus | 6 | 8.8s | 7.5–9.8 | 0 | 0 |  |
| Azure/westus | 13 | 9.9s | 8.5–17.8 | 1 | 0 | 12-02 `R2-accepted` actions 115.6s |
| Azure/westus2 | 24 | 10.4s | 7.7–19.6 | 0 | 0 |  |
| Azure/westus3 | 23 | 8.7s | 6.7–29.9 | 3 | 3 | 通常は Azure 最速級 (8.7s)；重症 3 件は 2026-12-04 の 4.2 時間内に集中（非独立） |

## Table D. 全失敗・タイムアウト・30s teardown 内訳および `apt >= 100s` 異常一覧

### D-1. 個別テスト失敗・タイムアウト全件（27 件 / 2,812 実行）

| Run ID | Att | Job ID | Label | Group | `npm ci` (Tier) | Status | Printed | Delta (s) | Timeout 設定 | 分類 (`failure_category`) | 添付数 | ケース名 |
|---:|:---:|---:|---|---|---|---|---|---:|---:|---|---:|---|
| 47521637432 | 1 | `145679706501` | `D1-fail` | `transit-desktop` | 62s (Az-Slow(>=57s)) | `timedOut` | `9.8m` | 619.4 | 540s | `case_timeout_540000ms+teardown_30000ms` | 264 | guided records a complete Brownline ride (desktop) |
| 47236892473 | 1 | `144719517298` | `R4-fail-rerun` | `transit-desktop-actions` | 53s (Az-Mid(47-56s)) | `failed` | `7.6m` | 484.2 | 540s | `assertion_visibility_or_poll+teardown_30000ms` | 240 | actions records a complete Brownline ride (desktop) |
| 47236892473 | 1 | `144719517314` | `R4-fail-rerun` | `remaining` | 54s (Az-Mid(47-56s)) | `failed` | `13.6s` | 14.6 | 120s | `assertion_failure` | 6 | first-review phase and recovery fallback |
| 47236892473 | 1 | `144719517333` | `R4-fail-rerun` | `transit-narrow` | 43s (AWS(40-47s)) | `failed` | `3.4m` | 209.2 | 540s | `assertion_failure` | 140 | classic records a complete Brownline ride (narrow) |
| 47236892473 | 1 | `144719517521` | `R4-fail-rerun` | `transit-desktop` | 38s (Az-Fast(<47s)) | `failed` | `4.0m` | 256.3 | 540s | `assertion_visibility_or_poll` | 146 | classic records a complete Brownline ride (desktop) |
| 47236892473 | 1 | `144719517521` | `R4-fail-rerun` | `transit-desktop` | 38s (Az-Fast(<47s)) | `failed` | `6.5m` | 417.2 | 540s | `assertion_visibility_or_poll` | 242 | guided records a complete Brownline ride (desktop) |
| 47236892473 | 2 | `144774508881` | `R4-fail-rerun` | `transit-desktop-actions` | 53s (Az-Mid(47-56s)) | `failed` | `7.5m` | 479.1 | 540s | `assertion_visibility_or_poll+teardown_30000ms` | 240 | actions records a complete Brownline ride (desktop) |
| 47236892473 | 2 | `144774508966` | `R4-fail-rerun` | `transit-desktop` | 53s (Az-Mid(47-56s)) | `failed` | `8.0m` | 512.6 | 540s | `assertion_visibility_or_poll+teardown_30000ms` | 240 | guided records a complete Brownline ride (desktop) |
| 47083370633 | 1 | `144174390048` | `R4-fail-1` | `remaining` | 41s (Az-Fast(<47s)) | `failed` | `9.7s` | 10.3 | 120s | `assertion_failure` | 3 | guided completes the localized Simulation Mode and Courthouse-to-Newspaper fieldwork (desktop) |
| 47083370633 | 1 | `144174390048` | `R4-fail-1` | `remaining` | 41s (Az-Fast(<47s)) | `failed` | `11.8s` | 13.8 | 120s | `assertion_failure` | 3 | actions completes the localized Simulation Mode and Courthouse-to-Newspaper fieldwork (desktop) |
| 47083370633 | 1 | `144174390048` | `R4-fail-1` | `remaining` | 41s (Az-Fast(<47s)) | `failed` | `9.0s` | 9.3 | 120s | `assertion_failure` | 3 | guided completes the localized Simulation Mode and Courthouse-to-Newspaper fieldwork (narrow) |
| 47083370633 | 1 | `144174390048` | `R4-fail-1` | `remaining` | 41s (Az-Fast(<47s)) | `failed` | `11.1s` | 11.8 | 120s | `assertion_failure` | 3 | actions completes the localized Simulation Mode and Courthouse-to-Newspaper fieldwork (narrow) |
| 46819762823 | 1 | `143251317312` | `R2-fail` | `church` | 36s (Az-Fast(<47s)) | `failed` | `16.2s` | 17.4 | 120s | `assertion_failure` | 3 | guards church history with controlled observations |
| 46819762823 | 1 | `143251317312` | `R2-fail` | `church` | 36s (Az-Fast(<47s)) | `failed` | `18.0s` | 19.2 | 120s | `assertion_failure` | 3 | guards church input-scope with controlled observations |
| 46819762823 | 1 | `143251317312` | `R2-fail` | `church` | 36s (Az-Fast(<47s)) | `failed` | `13.0s` | 13.9 | 120s | `assertion_failure` | 3 | guards church recording with controlled observations |
| 46819762823 | 1 | `143251317338` | `R2-fail` | `transit-desktop` | 64s (Az-Slow(>=57s)) | `failed` | `10.0s` | 10.9 | 120s | `assertion_failure` | 6 | guards transit identity-history with controlled bridge reports |
| 46819762823 | 1 | `143251317344` | `R2-fail` | `cinema-desktop` | 39s (Az-Fast(<47s)) | `failed` | `13.4s` | 14.2 | 120s | `assertion_failure` | 3 | guards cinema history with controlled observations |
| 46819762823 | 1 | `143251317344` | `R2-fail` | `cinema-desktop` | 39s (Az-Fast(<47s)) | `failed` | `18.4s` | 21.3 | 120s | `assertion_failure` | 3 | guards cinema input-scope with controlled observations |
| 46819762823 | 1 | `143251317350` | `R2-fail` | `home-desktop` | 56s (Az-Mid(47-56s)) | `failed` | `12.0s` | 13.1 | 120s | `assertion_failure` | 3 | guards home history with controlled observations |
| 46819762823 | 1 | `143251317385` | `R2-fail` | `power` | 62s (Az-Slow(>=57s)) | `failed` | `11.6s` | 14.9 | 120s | `assertion_failure` | 3 | guards Power Station history with controlled observations |
| 46819762823 | 1 | `143251317385` | `R2-fail` | `power` | 62s (Az-Slow(>=57s)) | `failed` | `8.8s` | 10.0 | 120s | `assertion_failure` | 3 | guards Power Station scope with controlled observations |
| 46819762823 | 1 | `143251317446` | `R2-fail` | `remaining` | 63s (Az-Slow(>=57s)) | `failed` | `1.0m` | 66.5 | 180s | `assertion_failure` | 26 | actions records Courthouse, Newspaper and Restaurant in one fresh session (desktop) |
| 46394252788 | 1 | `141765284070` | `PR135-fail-2` | `transit-desktop` | 56s (Az-Mid(47-56s)) | `timedOut` | `9.8m` | 617.7 | 540s | `case_timeout_540000ms+teardown_30000ms` | 299 | guided records a complete Brownline ride (desktop) |
| 46352149210 | 1 | `141628534593` | `PR135-fail-1` | `transit-desktop-actions` | 64s (Az-Slow(>=57s)) | `timedOut` | `9.8m` | 619.8 | 540s | `case_timeout_540000ms+teardown_30000ms` | 299 | actions records a complete Brownline ride (desktop) |
| 46256992303 | 1 | `141328322811` | `T3-fail` | `transit-desktop` | 64s (Az-Slow(>=57s)) | `failed` | `9.8m` | 620.3 | 540s | `truncated_before_error_summary_in_cancelled_job` | — | guided records a complete Brownline ride (desktop) |
| 46256992303 | 1 | `141328322823` | `T3-fail` | `home-desktop` | 61s (Az-Slow(>=57s)) | `failed` | `5.4m` | 351.9 | 480s | `assertion_failure` | 225 | actions records the complete home fieldwork (desktop) |
| 45964113449 | 1 | `140389443985` | `H1-fail` | `remaining` | 40s (Az-Fast(<47s)) | `failed` | `7.0s` | 7.3 | 60s | `assertion_failure` | 3 | Japanese opening, Communications, and PEOF copy restores exactly to English |

### D-2. 10 群時代（#135〜D1）desktop Transit 長経路失敗全 8 ケース（7 jobs）の 30s teardown 内訳

10 群時代（`run_id >= 46352149210`）に発生した 540s 上限 desktop Transit ケースの失敗全 8 件（7 jobs）を列挙する。**全期間（#135〜D1）では 6/8 ケース（6/7 jobs）、R4〜D1 のみでは 4/6 ケース（4/5 jobs）で `Test timeout of 30000ms exceeded.` が出力された。**

| # | Run ID | Att | Job ID | Label | Group | ケース | 一次失敗 | `+30000ms` 出力 | Printed / Delta | 記録添付数 |
|---:|---:|:---:|---:|---|---|---|---|---|---|---:|
| 1 | 46352149210 | 1 | `141628534593` | `PR135-fail-1` | `transit-desktop-actions` | actions records a complete Brownline ride (desktop) | 540s case timeout | **あり** | `9.8m` / 619.8s | 299 |
| 2 | 46394252788 | 1 | `141765284070` | `PR135-fail-2` | `transit-desktop` | guided records a complete Brownline ride (desktop) | 540s case timeout | **あり** | `9.8m` / 617.7s | 299 |
| 3 | 47236892473 | 1 | `144719517521` | `R4-fail-rerun` | `transit-desktop` | classic records a complete Brownline ride (desktop) | visibility/poll assertion (5s) | なし | `4.0m` / 256.3s | 146 |
| 4 | 47236892473 | 1 | `144719517521` | `R4-fail-rerun` | `transit-desktop` | guided records a complete Brownline ride (desktop) | visibility/poll assertion (5s) | なし | `6.5m` / 417.2s | 242 |
| 5 | 47236892473 | 1 | `144719517298` | `R4-fail-rerun` | `transit-desktop-actions` | actions records a complete Brownline ride (desktop) | visibility/poll assertion (5s) | **あり** | `7.6m` / 484.2s | 240 |
| 6 | 47236892473 | 2 | `144774508966` | `R4-fail-rerun` | `transit-desktop` | guided records a complete Brownline ride (desktop) | visibility/poll assertion (5s) | **あり** | `8.0m` / 512.6s | 240 |
| 7 | 47236892473 | 2 | `144774508881` | `R4-fail-rerun` | `transit-desktop-actions` | actions records a complete Brownline ride (desktop) | visibility/poll assertion (5s) | **あり** | `7.5m` / 479.1s | 240 |
| 8 | 47521637432 | 1 | `145679706501` | `D1-fail` | `transit-desktop` | guided records a complete Brownline ride (desktop) | 540s case timeout | **あり** | `9.8m` / 619.4s | 264 |

> 注: stdout ログに出力される文字列は `Test timeout of 30000ms exceeded.` であり、teardown 内部の具体的サブ工程（trace finalization / attachment copy 等）は stdout に印字されない。trace 実体は期限切れまたは未保存のため、主因候補にとどめ確定とはしない。

### D-3. `apt >= 100s` 異常遅延全件（5 件 / 211 `ubuntu-26.04` browser jobs = 2.4%）

| Run ID | Att | Job ID | Label | Group | 開始 (UTC) | Cloud / Region | Image | `apt` 所要 (s) | 生ログ (`Fetched ...`) | Job 結果 |
|---:|:---:|---:|---|---|---|---|---|---:|---|---|
| 47268705795 | 1 | `144826529134` | `R4-apt-cancel` | `cinema-narrow` | 2026-12-04 04:46 | Azure/westus3 | `20261129.15.1` | **1339.3** | `Fetched 35.1 MB in 22min 12s (26.3 kB/s)` | success |
| 47268705795 | 1 | `144826529164` | `R4-apt-cancel` | `power` | 2026-12-04 04:46 | Azure/westus3 | `20261129.15.1` | **1404.6** | `Fetched 35.1 MB in 23min 15s (25.1 kB/s)` | cancelled |
| 47236892473 | 1 | `144719517521` | `R4-fail-rerun` | `transit-desktop` | 2026-12-04 00:34 | Azure/westus3 | `20261122.9.1` | **712.1** | `Fetched 35.1 MB in 11min 22s (51.5 kB/s)` | failure |
| 46840393955 | 1 | `143320301556` | `R3-accepted` | `power` | 2026-12-02 08:22 | AWS/us-west-2 | `20261122.9.1` | **144.8** | `Fetched 22.3 MB in 1min 57s (191 kB/s)` | success |
| 46833132509 | 1 | `143295923770` | `R2-accepted` | `transit-desktop-actions` | 2026-12-02 07:32 | Azure/westus | `20261122.9.1` | **115.6** | `Fetched 22.3 MB in 1min 47s (209 kB/s)` | success |

## Table E. 不変短期対照 16 ケース一覧と時系列（P3〜D1、33 run-attempts）

### E-1. 対象 16 ケース一覧（全期間で 25 回以上共通実行）

1. `tests/e2e/initial-look.spec.ts` — Japanese history retains localized turns when an unsupported turn falls back to English（n=34）
2. `tests/e2e/initial-look.spec.ts` — RESTORE entered directly in the canonical iframe invalidates Japanese display history（n=34）
3. `tests/e2e/introduction-localization.spec.ts` — the fresh introduction presents exact Japanese copy and all three Begin variants（n=34）
4. `tests/e2e/introduction-localization.spec.ts` — the settled introduction localizes Return and restores command focus in both directions（n=34）
5. `tests/e2e/opening.spec.ts` — Japanese opening continues into the canonical line input（n=34）
6. `tests/e2e/opening.spec.ts` — fresh Japanese Classic session reaches Communications and PEOF with canonical input（n=34）
7. `tests/e2e/package-overlay-localization.spec.ts` — the companion Package panel opens the same localized viewer and English remains exact（n=34）
8. `tests/e2e/package-overlay-localization.spec.ts` — the introduction opens the fully localized original-package viewer（n=34）
9. `tests/e2e/peof-inspection.spec.ts` — localizes LOOK, desk, and Perelman inspection from a fresh PEOF session（n=34）
10. `tests/e2e/peof-inspection.spec.ts` — localizes the decoder package notice from an isolated fresh PEOF session（n=34）
11. `tests/e2e/peof-inspection.spec.ts` — localizes the magazine article, preserves SCORE fallback, and restores canonical input（n=34）
12. `tests/e2e/peof-inspection.spec.ts` — localizes the map package notice from an isolated fresh PEOF session（n=34）
13. `tests/e2e/peof-inspection.spec.ts` — localizes the pen package notice from an isolated fresh PEOF session（n=34）
14. `tests/e2e/peof.spec.ts` — fresh Japanese session presents the observed PEOF office scene and recovers input（n=34）
15. `tests/e2e/player-measurement.spec.ts` — Parchment measurement windows cannot take the localized host or enter canonical observations（n=34）
16. `tests/e2e/player-startup.spec.ts` — recovers canonical startup notifications delivered before wrapper hydration（n=33）

### E-2. 観測帯域別要約（全帯域・`Az-Fast n=2` 含む）

| 帯域 | n | 中央値 (s) | 範囲 (min–max, s) | 注記 |
|---|---:|---:|---:|---|
| `AWS(40-47s)` | 4 | **46.5** | 44.9–47.3 | 11/20–12/05 |
| `Az-Fast(<47s)` | 2 | **44.8** | 43.1–46.4 | 小標本（H1-fail 43.1s, R4-fail-1 46.4s） |
| `Az-Mid(47-56s)` | 10 | **50.8** | 50.2–51.5 | 11/20–12/05 |
| `Az-Slow(>=57s)` | 9 | **62.6** | 60.0–64.1 | 11/20–12/05 |
| `u24` | 8 | **51.4** | 43.6–63.4 | 10/29–11/07 旧 OS |

### E-3. 時系列全件（33 run-attempts）

| Run ID | Att | Job ID | Label | 日付 (UTC) | OS / Cloud / Tier | `npm ci` (s) | 16 件合計 (s) | `remaining` browser (s) |
|---:|:---:|---:|---|---|---|---:|---:|---:|
| 40855375831 | 1 | `123385434319` | `P3-merge` | 2026-10-29 | u24 / Azure / u24 | 9 | **50.9** | 1373.9 |
| 41275168393 | 1 | `124756128647` | `C3-merge` | 2026-11-01 | u24 / Azure / u24 | 43 | **49.7** | 2198.1 |
| 42248061774 | 1 | `127996222692` | `Pre115-1grp` | 2026-11-06 | u24 / Azure / u24 | 54 | **63.4** | 2759.3 |
| 42271260614 | 1 | `128076864392` | `PR115-3grp` | 2026-11-06 | u24 / Azure / u24 | 34 | **43.7** | 696.2 |
| 42353902587 | 1 | `128348057827` | `F3-3grp-pass` | 2026-11-07 | u24 / Azure / u24 | 44 | **52.0** | 2124.0 |
| 42398617202 | 1 | `128481747765` | `F3-pr` | 2026-11-07 | u24 / Azure / u24 | 53 | **61.2** | 996.0 |
| 42423334707 | 1 | `128556658930` | `F3-dispatch` | 2026-11-07 | u24 / Azure / u24 | 33 | **43.6** | 752.6 |
| 42426358047 | 1 | `128565745609` | `F3-merge-push` | 2026-11-07 | u24 / Azure / u24 | 53 | **62.6** | 1021.2 |
| 44807419513 | 1 | `136536131729` | `PR119-accepted` | 2026-11-20 | u26 / Azure / Az-Slow(>=57s) | 67 | **64.1** | 1039.5 |
| 45964113449 | 1 | `140389443985` | `H1-fail` | 2026-11-27 | u26 / Azure / Az-Fast(<47s) | 40 | **43.1** | 764.8 |
| 45969606988 | 1 | `140407437012` | `H1-accepted` | 2026-11-27 | u26 / AWS / AWS(40-47s) | 42 | **46.0** | 796.2 |
| 45977971404 | 1 | `140435287192` | `H2-accepted` | 2026-11-27 | u26 / Azure / Az-Mid(47-56s) | 52 | **50.9** | 847.0 |
| 46000628519 | 1 | `140511845561` | `H3-accepted` | 2026-11-27 | u26 / Azure / Az-Slow(>=57s) | 63 | **60.1** | 989.7 |
| 46138318495 | 1 | `140959013870` | `T1-runtime-accepted` | 2026-11-28 | u26 / Azure / Az-Slow(>=57s) | 62 | **60.0** | 1013.9 |
| 46217567010 | 2 | `141224364899` | `T1-candA-accepted` | 2026-11-29 | u26 / Azure / Az-Mid(47-56s) | 53 | **50.8** | 874.0 |
| 46229622711 | 1 | `141242875909` | `T2-accepted` | 2026-11-29 | u26 / AWS / AWS(40-47s) | 43 | **44.9** | 792.7 |
| 46256992303 | 1 | `141328322850` | `T3-fail` | 2026-11-29 | u26 / Azure / Az-Slow(>=57s) | 64 | **62.6** | 1042.7 |
| 46299483694 | 1 | `141461555366` | `T3-accepted` | 2026-11-29 | u26 / Azure / Az-Mid(47-56s) | 51 | **50.5** | 873.3 |
| 46352149210 | 1 | `141628534599` | `PR135-fail-1` | 2026-11-30 | u26 / AWS / AWS(40-47s) | 44 | **47.3** | 838.5 |
| 46394252788 | 1 | `141765284066` | `PR135-fail-2` | 2026-11-30 | u26 / Azure / Az-Mid(47-56s) | 52 | **50.2** | 863.3 |
| 46606624596 | 1 | `142502253494` | `PR135-accepted` | 2026-12-01 | u26 / Azure / Az-Slow(>=57s) | 64 | **62.5** | 1029.4 |
| 46787586194 | 1 | `143142442073` | `R1-accepted` | 2026-12-02 | u26 / Azure / Az-Mid(47-56s) | 52 | **50.6** | 862.2 |
| 46819762823 | 1 | `143251317446` | `R2-fail` | 2026-12-02 | u26 / Azure / Az-Slow(>=57s) | 63 | **62.5** | 1072.6 |
| 46833132509 | 1 | `143295923756` | `R2-accepted` | 2026-12-02 | u26 / Azure / Az-Slow(>=57s) | 63 | **62.8** | 1051.9 |
| 46840393955 | 1 | `143320301634` | `R3-accepted` | 2026-12-02 | u26 / Azure / Az-Mid(47-56s) | 54 | **51.5** | 915.9 |
| 47083370633 | 1 | `144174390048` | `R4-fail-1` | 2026-12-03 | u26 / Azure / Az-Fast(<47s) | 41 | **46.4** | 819.8 |
| 47091690455 | 1 | `144203439360` | `R4-image-hold` | 2026-12-03 | u26 / Azure / Az-Mid(47-56s) | 51 | **50.4** | 957.8 |
| 47236892473 | 1 | `144719517314` | `R4-fail-rerun` | 2026-12-04 | u26 / Azure / Az-Mid(47-56s) | 54 | **50.8** | 949.5 |
| 47236892473 | 2 | `144774508869` | `R4-fail-rerun` | 2026-12-04 | u26 / Azure / Az-Mid(47-56s) | 51 | **51.3** | 972.1 |
| 47268705795 | 1 | `144826529126` | `R4-apt-cancel` | 2026-12-04 | u26 / Azure / Az-Slow(>=57s) | 65 | **63.2** | 1192.2 |
| 47276092256 | 1 | `144851152350` | `R4-accepted` | 2026-12-04 | u26 / Azure / Az-Mid(47-56s) | 51 | **50.8** | 966.7 |
| 47521637432 | 1 | `145679706475` | `D1-fail` | 2026-12-05 | u26 / Azure / Az-Slow(>=57s) | 65 | **62.7** | 1195.7 |
| 47526170639 | 1 | `145693832282` | `D1-pass` | 2026-12-05 | u26 / AWS / AWS(40-47s) | 45 | **47.1** | 929.7 |

## Table F. 不変 2041 自然経路 6 群（§2.3B）の基準値・群×帯域別分布・全 128 行

### F-1. 基準値テーブル（`2_T1-T3`＋`3_PR135-R1` の同一 `(group, tier)` 中央値）

| Group | Tier | 基準 n | 基準中央値 (s) | 基準範囲 (s) |
|---|---|---:|---:|---:|
| `church` | `AWS(40-47s)` | 1 | **821.6** | 821.6–821.6 |
| `church` | `Az-Fast(<47s)` | 3 | **748.9** | 720.2–756.9 |
| `church` | `Az-Mid(47-56s)` | 4 | **878.5** | 859.1–909.5 |
| `church` | `Az-Slow(>=57s)` | 1 | **1082.1** | 1082.1–1082.1 |
| `cinema-desktop` | `AWS(40-47s)` | 1 | **730.8** | 730.8–730.8 |
| `cinema-desktop` | `Az-Mid(47-56s)` | 7 | **806.7** | 771.7–827.6 |
| `cinema-desktop` | `Az-Slow(>=57s)` | 1 | **965.0** | 965.0–965.0 |
| `cinema-narrow` | `AWS(40-47s)` | 3 | **446.4** | 441.3–460.6 |
| `cinema-narrow` | `Az-Fast(<47s)` | 1 | **441.7** | 441.7–441.7 |
| `cinema-narrow` | `Az-Mid(47-56s)` | 2 | **488.3** | 485.0–491.7 |
| `cinema-narrow` | `Az-Slow(>=57s)` | 3 | **545.8** | 528.7–552.7 |
| `home-desktop` | `AWS(40-47s)` | 2 | **979.3** | 951.4–1007.3 |
| `home-desktop` | `Az-Fast(<47s)` | 2 | **941.1** | 939.8–942.4 |
| `home-desktop` | `Az-Mid(47-56s)` | 3 | **1075.9** | 1055.9–1130.9 |
| `home-desktop` | `Az-Slow(>=57s)` | 1 | **1286.3** | 1286.3–1286.3 |
| `home-narrow` | `Az-Mid(47-56s)` | 4 | **642.3** | 620.0–650.7 |
| `home-narrow` | `Az-Slow(>=57s)` | 5 | **721.1** | 706.9–744.5 |
| `power` | `Az-Fast(<47s)` | 2 | **477.7** | 473.7–481.7 |
| `power` | `Az-Mid(47-56s)` | 1 | **555.5** | 555.5–555.5 |
| `power` | `Az-Slow(>=57s)` | 6 | **668.3** | 652.9–692.6 |

### F-2. R4–D1 期間の群別・帯域別比の分布（n=39）

| Group | 全体 n | 全体中央値 [範囲] | AWS | Az-Fast | Az-Mid | Az-Slow |
|---|---:|---|---|---|---|---|
| `power` | 6 | **1.053** [`1.038`–`1.069`] | — | — | n=1: `1.054` | n=5: `1.053` [`1.038`–`1.069`] |
| `church` | 7 | **1.032** [`0.970`–`1.147`] | n=1: `1.013` | n=3: `1.067` [`0.970`–`1.147`] | n=2: `1.049` [`1.032`–`1.066`] | n=1: `1.011` |
| `cinema-desktop` | 7 | **1.046** [`0.981`–`1.064`] | n=2: `1.058` [`1.051`–`1.064`] | — | — | n=5: `1.043` [`0.981`–`1.058`] |
| `cinema-narrow` | 7 | **1.020** [`0.905`–`1.094`] | n=1: `1.024` | n=2: `0.970` [`0.905`–`1.035`] | n=3: `1.006` [`1.000`–`1.020`] | n=1: `1.094` |
| `home-desktop` | 7 | **1.015** [`0.981`–`1.054`] | — | n=3: `0.999` [`0.981`–`1.010`] | n=2: `1.046` [`1.045`–`1.046`] | n=2: `1.035` [`1.015`–`1.054`] |
| `home-narrow` | 5 | **0.994** [`0.964`–`1.063`] | — | — | n=3: `0.967` [`0.964`–`0.994`] | n=2: `1.051` [`1.039`–`1.063`] |

### F-3. 全 128 観測行（自然経路合計・制御テスト合計・基準比）

| Era | Run ID | Att | Job ID | Label | Group | Image | Tier (`nc`) | 自然経路計 (s) | 制御計 (s) | 基準中央値 (s) | 比 (`nat/base`) | 備考 |
|---|---:|:---:|---:|---|---|---|---|---:|---:|---:|---:|---|
| `1_PR119-H3` | 44807419513 | 1 | `136536131385` | `PR119-accepted` | `church` | `20261116.88.1` | `AWS(40-47s)` (43s) | **795.4** | 56.5 | 821.6 | **0.9682** |  |
| `1_PR119-H3` | 44807419513 | 1 | `136536131406` | `PR119-accepted` | `cinema-desktop` | `20261116.202.1` | `Az-Slow(>=57s)` (63s) | **1001.8** | 42.6 | 965.0 | **1.0381** |  |
| `1_PR119-H3` | 44807419513 | 1 | `136536131332` | `PR119-accepted` | `cinema-narrow` | `20261116.202.1` | `Az-Fast(<47s)` (38s) | **381.8** | 0.0 | 441.7 | **0.8643** |  |
| `1_PR119-H3` | 44807419513 | 1 | `136536131329` | `PR119-accepted` | `power` | `20261116.202.1` | `Az-Slow(>=57s)` (62s) | **658.9** | 14.3 | 668.3 | **0.9859** |  |
| `1_PR119-H3` | 45964113449 | 1 | `140389443894` | `H1-fail` | `church` | `20261116.202.1` | `Az-Slow(>=57s)` (62s) | **987.1** | 69.1 | 1082.1 | **0.9122** |  |
| `1_PR119-H3` | 45964113449 | 1 | `140389443932` | `H1-fail` | `cinema-desktop` | `20261116.202.1` | `Az-Slow(>=57s)` (64s) | **965.1** | 40.4 | 965.0 | **1.0001** |  |
| `1_PR119-H3` | 45964113449 | 1 | `140389443969` | `H1-fail` | `cinema-narrow` | `20261116.202.1` | `Az-Slow(>=57s)` (64s) | **529.9** | 0.0 | 545.8 | **0.9707** |  |
| `1_PR119-H3` | 45964113449 | 1 | `140389443933` | `H1-fail` | `power` | `20261122.9.1` | `Az-Slow(>=57s)` (65s) | **668.3** | 15.3 | 668.3 | **0.9999** |  |
| `1_PR119-H3` | 45969606988 | 1 | `140407436831` | `H1-accepted` | `church` | `20261116.202.1` | `Az-Fast(<47s)` (46s) | **865.1** | 62.9 | 748.9 | **1.1552** |  |
| `1_PR119-H3` | 45969606988 | 1 | `140407436934` | `H1-accepted` | `cinema-narrow` | `20261116.202.1` | `Az-Slow(>=57s)` (63s) | **520.3** | 0.0 | 545.8 | **0.9533** |  |
| `1_PR119-H3` | 45969606988 | 1 | `140407436937` | `H1-accepted` | `power` | `20261116.202.1` | `Az-Mid(47-56s)` (52s) | **549.4** | 12.1 | 555.5 | **0.9890** |  |
| `1_PR119-H3` | 45977971404 | 1 | `140435287220` | `H2-accepted` | `church` | `20261122.9.1` | `Az-Slow(>=57s)` (66s) | **1074.8** | 71.2 | 1082.1 | **0.9932** |  |
| `1_PR119-H3` | 45977971404 | 1 | `140435287209` | `H2-accepted` | `cinema-desktop` | `20261116.88.1` | `AWS(40-47s)` (42s) | **699.7** | 32.7 | 730.8 | **0.9574** |  |
| `1_PR119-H3` | 45977971404 | 1 | `140435287164` | `H2-accepted` | `cinema-narrow` | `20261122.9.1` | `Az-Slow(>=57s)` (65s) | **539.8** | 0.0 | 545.8 | **0.9889** |  |
| `1_PR119-H3` | 45977971404 | 1 | `140435287257` | `H2-accepted` | `power` | `20261116.202.1` | `Az-Slow(>=57s)` (66s) | **669.9** | 14.5 | 668.3 | **1.0023** |  |
| `1_PR119-H3` | 46000628519 | 1 | `140511845614` | `H3-accepted` | `church` | `20261116.202.1` | `Az-Mid(47-56s)` (51s) | **869.1** | 60.5 | 878.5 | **0.9893** |  |
| `1_PR119-H3` | 46000628519 | 1 | `140511845587` | `H3-accepted` | `cinema-desktop` | `20261122.9.1` | `Az-Mid(47-56s)` (56s) | **833.1** | 35.7 | 806.7 | **1.0328** |  |
| `1_PR119-H3` | 46000628519 | 1 | `140511845652` | `H3-accepted` | `cinema-narrow` | `20261122.9.1` | `Az-Slow(>=57s)` (62s) | **512.8** | 0.0 | 545.8 | **0.9394** |  |
| `1_PR119-H3` | 46000628519 | 1 | `140511845565` | `H3-accepted` | `home-desktop` | `20261122.9.1` | `Az-Slow(>=57s)` (57s) | **1264.6** | 45.7 | 1286.3 | **0.9832** |  |
| `1_PR119-H3` | 46000628519 | 1 | `140511846486` | `H3-accepted` | `home-narrow` | `20261116.202.1` | `Az-Slow(>=57s)` (63s) | **722.8** | 0.0 | 721.1 | **1.0023** |  |
| `1_PR119-H3` | 46000628519 | 1 | `140511845667` | `H3-accepted` | `power` | `20261116.202.1` | `Az-Slow(>=57s)` (60s) | **650.1** | 13.6 | 668.3 | **0.9728** |  |
| `2_T1-T3` | 46138318495 | 1 | `140959014003` | `T1-runtime-accepted` | `church` | `20261122.9.1` | `AWS(40-47s)` (44s) | **821.6** | 58.6 | 821.6 | **1.0000** |  |
| `2_T1-T3` | 46138318495 | 1 | `140959013827` | `T1-runtime-accepted` | `cinema-desktop` | `20261122.9.1` | `Az-Mid(47-56s)` (53s) | **806.7** | 35.0 | 806.7 | **1.0000** |  |
| `2_T1-T3` | 46138318495 | 1 | `140959013992` | `T1-runtime-accepted` | `cinema-narrow` | `20261122.9.1` | `Az-Slow(>=57s)` (63s) | **528.7** | 0.0 | 545.8 | **0.9687** |  |
| `2_T1-T3` | 46138318495 | 1 | `140959013859` | `T1-runtime-accepted` | `home-desktop` | `20261122.9.1` | `Az-Slow(>=57s)` (63s) | **1286.3** | 44.8 | 1286.3 | **1.0000** |  |
| `2_T1-T3` | 46138318495 | 1 | `140959013837` | `T1-runtime-accepted` | `home-narrow` | `20261122.9.1` | `Az-Slow(>=57s)` (60s) | **719.2** | 0.0 | 721.1 | **0.9973** |  |
| `2_T1-T3` | 46138318495 | 1 | `140959013886` | `T1-runtime-accepted` | `power` | `20261122.9.1` | `Az-Mid(47-56s)` (52s) | **555.5** | 11.4 | 555.5 | **1.0000** |  |
| `2_T1-T3` | 46217567010 | 1 | `141205501482` | `T1-candA-accepted` | `cinema-narrow` | `20261122.9.1` | `AWS(40-47s)` (43s) | **441.3** | 0.0 | 446.4 | **0.9884** |  |
| `2_T1-T3` | 46217567010 | 2 | `141224365152` | `T1-candA-accepted` | `church` | `20261122.9.1` | `Az-Mid(47-56s)` (53s) | **859.1** | 59.0 | 878.5 | **0.9779** |  |
| `2_T1-T3` | 46217567010 | 2 | `141224364886` | `T1-candA-accepted` | `cinema-desktop` | `20261122.9.1` | `Az-Mid(47-56s)` (51s) | **771.7** | 34.2 | 806.7 | **0.9566** |  |
| `2_T1-T3` | 46217567010 | 2 | `141224364811` | `T1-candA-accepted` | `home-desktop` | `20261122.9.1` | `Az-Fast(<47s)` (40s) | **939.8** | 37.8 | 941.1 | **0.9986** |  |
| `2_T1-T3` | 46217567010 | 2 | `141224364719` | `T1-candA-accepted` | `home-narrow` | `20261122.9.1` | `Az-Mid(47-56s)` (56s) | **642.5** | 0.0 | 642.3 | **1.0004** |  |
| `2_T1-T3` | 46217567010 | 2 | `141224364819` | `T1-candA-accepted` | `power` | `20261122.9.1` | `Az-Slow(>=57s)` (66s) | **664.8** | 14.9 | 668.3 | **0.9947** |  |
| `2_T1-T3` | 46229622711 | 1 | `141242875890` | `T2-accepted` | `church` | `20261122.9.1` | `Az-Fast(<47s)` (38s) | **720.2** | 54.2 | 748.9 | **0.9617** |  |
| `2_T1-T3` | 46229622711 | 1 | `141242875874` | `T2-accepted` | `cinema-desktop` | `20261122.9.1` | `Az-Slow(>=57s)` (63s) | **965.0** | 42.5 | 965.0 | **1.0000** |  |
| `2_T1-T3` | 46229622711 | 1 | `141242875878` | `T2-accepted` | `cinema-narrow` | `20261122.9.1` | `Az-Slow(>=57s)` (61s) | **545.8** | 0.0 | 545.8 | **1.0000** |  |
| `2_T1-T3` | 46229622711 | 1 | `141242875859` | `T2-accepted` | `home-desktop` | `20261122.9.1` | `AWS(40-47s)` (43s) | **951.4** | 38.4 | 979.3 | **0.9715** |  |
| `2_T1-T3` | 46229622711 | 1 | `141242875956` | `T2-accepted` | `home-narrow` | `20261122.9.1` | `Az-Mid(47-56s)` (52s) | **620.0** | 0.0 | 642.3 | **0.9653** |  |
| `2_T1-T3` | 46229622711 | 1 | `141242875863` | `T2-accepted` | `power` | `20261122.9.1` | `Az-Slow(>=57s)` (61s) | **668.8** | 14.3 | 668.3 | **1.0007** |  |
| `2_T1-T3` | 46256992303 | 1 | `141328322890` | `T3-fail` | `church` | `20261122.9.1` | `Az-Fast(<47s)` (40s) | **756.9** | 54.7 | 748.9 | **1.0107** |  |
| `2_T1-T3` | 46256992303 | 1 | `141328322805` | `T3-fail` | `cinema-desktop` | `20261122.9.1` | `Az-Mid(47-56s)` (51s) | **785.7** | 35.4 | 806.7 | **0.9741** |  |
| `2_T1-T3` | 46256992303 | 1 | `141328322814` | `T3-fail` | `cinema-narrow` | `20261122.9.1` | `Az-Slow(>=57s)` (64s) | **552.7** | 0.0 | 545.8 | **1.0126** |  |
| `2_T1-T3` | 46256992303 | 1 | `141328322807` | `T3-fail` | `home-narrow` | `20261122.9.1` | `Az-Mid(47-56s)` (52s) | **650.7** | 0.0 | 642.3 | **1.0132** |  |
| `2_T1-T3` | 46256992303 | 1 | `141328322829` | `T3-fail` | `power` | `20261122.9.1` | `Az-Slow(>=57s)` (61s) | **667.9** | 15.1 | 668.3 | **0.9993** |  |
| `2_T1-T3` | 46299483694 | 1 | `141461555483` | `T3-accepted` | `church` | `20261122.9.1` | `Az-Fast(<47s)` (38s) | **748.9** | 54.5 | 748.9 | **1.0000** |  |
| `2_T1-T3` | 46299483694 | 1 | `141461555417` | `T3-accepted` | `cinema-desktop` | `20261122.9.1` | `AWS(40-47s)` (43s) | **730.8** | 33.5 | 730.8 | **1.0000** |  |
| `2_T1-T3` | 46299483694 | 1 | `141461555394` | `T3-accepted` | `cinema-narrow` | `20261122.9.1` | `Az-Fast(<47s)` (41s) | **441.7** | 0.0 | 441.7 | **1.0000** |  |
| `2_T1-T3` | 46299483694 | 1 | `141461555467` | `T3-accepted` | `home-desktop` | `20261122.9.1` | `Az-Mid(47-56s)` (53s) | **1075.9** | 41.1 | 1075.9 | **1.0000** |  |
| `2_T1-T3` | 46299483694 | 1 | `141461555432` | `T3-accepted` | `home-narrow` | `20261122.9.1` | `Az-Slow(>=57s)` (64s) | **733.2** | 0.0 | 721.1 | **1.0167** |  |
| `2_T1-T3` | 46299483694 | 1 | `141461555422` | `T3-accepted` | `power` | `20261122.9.1` | `Az-Slow(>=57s)` (57s) | **687.0** | 15.0 | 668.3 | **1.0279** |  |
| `3_PR135-R1` | 46352149210 | 1 | `141628534768` | `PR135-fail-1` | `church` | `20261122.9.1` | `Az-Mid(47-56s)` (51s) | **909.5** | 60.9 | 878.5 | **1.0354** |  |
| `3_PR135-R1` | 46352149210 | 1 | `141628534600` | `PR135-fail-1` | `cinema-desktop` | `20261122.9.1` | `Az-Mid(47-56s)` (51s) | **794.9** | 35.2 | 806.7 | **0.9855** |  |
| `3_PR135-R1` | 46352149210 | 1 | `141628534563` | `PR135-fail-1` | `cinema-narrow` | `20261122.9.1` | `Az-Mid(47-56s)` (49s) | **491.7** | 0.0 | 488.3 | **1.0069** |  |
| `3_PR135-R1` | 46352149210 | 1 | `141628534562` | `PR135-fail-1` | `home-desktop` | `20261122.9.1` | `Az-Fast(<47s)` (40s) | **942.4** | 38.3 | 941.1 | **1.0014** |  |
| `3_PR135-R1` | 46352149210 | 1 | `141628534566` | `PR135-fail-1` | `home-narrow` | `20261122.9.1` | `Az-Mid(47-56s)` (53s) | **642.1** | 0.0 | 642.3 | **0.9996** |  |
| `3_PR135-R1` | 46352149210 | 1 | `141628534549` | `PR135-fail-1` | `power` | `20261122.9.1` | `Az-Fast(<47s)` (38s) | **473.7** | 8.9 | 477.7 | **0.9916** |  |
| `3_PR135-R1` | 46394252788 | 1 | `141765284148` | `PR135-fail-2` | `church` | `20261122.9.1` | `Az-Slow(>=57s)` (65s) | **1082.1** | 72.1 | 1082.1 | **1.0000** |  |
| `3_PR135-R1` | 46394252788 | 1 | `141765284097` | `PR135-fail-2` | `cinema-desktop` | `20261122.9.1` | `Az-Mid(47-56s)` (54s) | **820.7** | 35.7 | 806.7 | **1.0174** |  |
| `3_PR135-R1` | 46394252788 | 1 | `141765284072` | `PR135-fail-2` | `cinema-narrow` | `20261122.9.1` | `AWS(40-47s)` (43s) | **460.6** | 0.0 | 446.4 | **1.0318** |  |
| `3_PR135-R1` | 46394252788 | 1 | `141765284233` | `PR135-fail-2` | `home-desktop` | `20261122.9.1` | `AWS(40-47s)` (43s) | **1007.3** | 39.3 | 979.3 | **1.0285** |  |
| `3_PR135-R1` | 46394252788 | 1 | `141765284091` | `PR135-fail-2` | `home-narrow` | `20261122.9.1` | `Az-Slow(>=57s)` (62s) | **744.5** | 0.0 | 721.1 | **1.0324** |  |
| `3_PR135-R1` | 46394252788 | 1 | `141765284192` | `PR135-fail-2` | `power` | `20261122.9.1` | `Az-Fast(<47s)` (38s) | **481.7** | 9.4 | 477.7 | **1.0084** |  |
| `3_PR135-R1` | 46606624596 | 1 | `142502253469` | `PR135-accepted` | `church` | `20261122.9.1` | `Az-Mid(47-56s)` (52s) | **883.8** | 61.1 | 878.5 | **1.0061** |  |
| `3_PR135-R1` | 46606624596 | 1 | `142502253780` | `PR135-accepted` | `cinema-desktop` | `20261122.9.1` | `Az-Mid(47-56s)` (52s) | **827.6** | 35.5 | 806.7 | **1.0260** |  |
| `3_PR135-R1` | 46606624596 | 1 | `142502253508` | `PR135-accepted` | `cinema-narrow` | `20261122.9.1` | `AWS(40-47s)` (41s) | **446.4** | 0.0 | 446.4 | **1.0000** |  |
| `3_PR135-R1` | 46606624596 | 1 | `142502253531` | `PR135-accepted` | `home-desktop` | `20261122.9.1` | `Az-Mid(47-56s)` (54s) | **1130.9** | 41.5 | 1075.9 | **1.0511** |  |
| `3_PR135-R1` | 46606624596 | 1 | `142502253441` | `PR135-accepted` | `home-narrow` | `20261122.9.1` | `Az-Slow(>=57s)` (62s) | **721.1** | 0.0 | 721.1 | **1.0000** |  |
| `3_PR135-R1` | 46606624596 | 1 | `142502253538` | `PR135-accepted` | `power` | `20261122.9.1` | `Az-Slow(>=57s)` (66s) | **692.6** | 15.2 | 668.3 | **1.0363** |  |
| `3_PR135-R1` | 46787586194 | 1 | `143142442114` | `R1-accepted` | `church` | `20261122.9.1` | `Az-Mid(47-56s)` (52s) | **873.1** | 60.5 | 878.5 | **0.9939** |  |
| `3_PR135-R1` | 46787586194 | 1 | `143142442082` | `R1-accepted` | `cinema-desktop` | `20261122.9.1` | `Az-Mid(47-56s)` (53s) | **826.9** | 36.0 | 806.7 | **1.0250** |  |
| `3_PR135-R1` | 46787586194 | 1 | `143142442123` | `R1-accepted` | `cinema-narrow` | `20261122.9.1` | `Az-Mid(47-56s)` (49s) | **485.0** | 0.0 | 488.3 | **0.9931** |  |
| `3_PR135-R1` | 46787586194 | 1 | `143142442078` | `R1-accepted` | `home-desktop` | `20261122.9.1` | `Az-Mid(47-56s)` (51s) | **1055.9** | 40.9 | 1075.9 | **0.9814** |  |
| `3_PR135-R1` | 46787586194 | 1 | `143142442063` | `R1-accepted` | `home-narrow` | `20261122.9.1` | `Az-Slow(>=57s)` (57s) | **706.9** | 0.0 | 721.1 | **0.9802** |  |
| `3_PR135-R1` | 46787586194 | 1 | `143142442110` | `R1-accepted` | `power` | `20261122.9.1` | `Az-Slow(>=57s)` (57s) | **652.9** | 13.7 | 668.3 | **0.9769** |  |
| `4_R2-R3` | 46819762823 | 1 | `143251317312` | `R2-fail` | `church` | `20261122.9.1` | `Az-Fast(<47s)` (36s) | **714.5** | 47.2 | 748.9 | **0.9541** | 制御失敗 3 件（自然経路は全通過） |
| `4_R2-R3` | 46819762823 | 1 | `143251317386` | `R2-fail` | `cinema-narrow` | `20261122.9.1` | `Az-Mid(47-56s)` (51s) | **461.2** | 0.0 | 488.3 | **0.9446** |  |
| `4_R2-R3` | 46819762823 | 1 | `143251317350` | `R2-fail` | `home-desktop` | `20261129.15.1` | `Az-Mid(47-56s)` (56s) | **1284.2** | 54.0 | 1075.9 | **1.1936** | 制御失敗 1 件（自然経路は全通過） |
| `4_R2-R3` | 46819762823 | 1 | `143251317385` | `R2-fail` | `power` | `20261122.9.1` | `Az-Slow(>=57s)` (62s) | **698.2** | 20.4 | 668.3 | **1.0446** | 制御失敗 2 件（自然経路は全通過） |
| `4_R2-R3` | 46833132509 | 1 | `143295923806` | `R2-accepted` | `church` | `20261122.9.1` | `Az-Mid(47-56s)` (52s) | **909.5** | 74.2 | 878.5 | **1.0353** |  |
| `4_R2-R3` | 46833132509 | 1 | `143295923865` | `R2-accepted` | `cinema-desktop` | `20261122.9.1` | `Az-Mid(47-56s)` (52s) | **814.1** | 43.6 | 806.7 | **1.0092** |  |
| `4_R2-R3` | 46833132509 | 1 | `143295923780` | `R2-accepted` | `cinema-narrow` | `20261129.15.1` | `Az-Slow(>=57s)` (64s) | **556.2** | 0.0 | 545.8 | **1.0191** |  |
| `4_R2-R3` | 46833132509 | 1 | `143295923689` | `R2-accepted` | `home-desktop` | `20261122.9.1` | `Az-Slow(>=57s)` (62s) | **1270.3** | 50.5 | 1286.3 | **0.9876** |  |
| `4_R2-R3` | 46833132509 | 1 | `143295923790` | `R2-accepted` | `home-narrow` | `20261122.9.1` | `Az-Mid(47-56s)` (47s) | **646.3** | 0.0 | 642.3 | **1.0062** |  |
| `4_R2-R3` | 46833132509 | 1 | `143295923830` | `R2-accepted` | `power` | `20261122.9.1` | `Az-Fast(<47s)` (41s) | **520.4** | 13.6 | 477.7 | **1.0895** |  |
| `4_R2-R3` | 46840393955 | 1 | `143320301649` | `R3-accepted` | `church` | `20261122.9.1` | `Az-Mid(47-56s)` (51s) | **870.2** | 72.8 | 878.5 | **0.9906** |  |
| `4_R2-R3` | 46840393955 | 1 | `143320301461` | `R3-accepted` | `cinema-desktop` | `20261122.9.1` | `Az-Mid(47-56s)` (47s) | **769.7** | 41.3 | 806.7 | **0.9541** |  |
| `4_R2-R3` | 46840393955 | 1 | `143320301503` | `R3-accepted` | `cinema-narrow` | `20261122.9.1` | `Az-Mid(47-56s)` (50s) | **458.0** | 0.0 | 488.3 | **0.9380** |  |
| `4_R2-R3` | 46840393955 | 1 | `143320301672` | `R3-accepted` | `home-desktop` | `20261122.9.1` | `Az-Mid(47-56s)` (51s) | **1118.3** | 46.2 | 1075.9 | **1.0394** |  |
| `4_R2-R3` | 46840393955 | 1 | `143320301521` | `R3-accepted` | `home-narrow` | `20261122.9.1` | `Az-Mid(47-56s)` (54s) | **677.3** | 0.0 | 642.3 | **1.0546** |  |
| `5_R4-D1` | 47083370633 | 1 | `144174389874` | `R4-fail-1` | `church` | `20261129.15.1` | `Az-Fast(<47s)` (40s) | **798.8** | 70.2 | 748.9 | **1.0666** |  |
| `5_R4-D1` | 47083370633 | 1 | `144174389975` | `R4-fail-1` | `cinema-desktop` | `20261122.9.1` | `Az-Slow(>=57s)` (58s) | **946.4** | 51.2 | 965.0 | **0.9807** |  |
| `5_R4-D1` | 47083370633 | 1 | `144174389959` | `R4-fail-1` | `cinema-narrow` | `20261122.9.1` | `Az-Mid(47-56s)` (51s) | **498.1** | 0.0 | 488.3 | **1.0201** |  |
| `5_R4-D1` | 47083370633 | 1 | `144174390136` | `R4-fail-1` | `home-desktop` | `20261129.15.1` | `Az-Fast(<47s)` (41s) | **940.5** | 44.5 | 941.1 | **0.9994** |  |
| `5_R4-D1` | 47083370633 | 1 | `144174390110` | `R4-fail-1` | `power` | `20261122.9.1` | `Az-Slow(>=57s)` (64s) | **714.2** | 22.2 | 668.3 | **1.0686** |  |
| `5_R4-D1` | 47091690455 | 1 | `144203439215` | `R4-image-hold` | `church` | `20261122.9.1` | `AWS(40-47s)` (41s) | **832.3** | 71.9 | 821.6 | **1.0131** |  |
| `5_R4-D1` | 47091690455 | 1 | `144203439291` | `R4-image-hold` | `cinema-desktop` | `20261129.15.1` | `Az-Slow(>=57s)` (64s) | **1020.7** | 56.1 | 965.0 | **1.0577** |  |
| `5_R4-D1` | 47091690455 | 1 | `144203439527` | `R4-image-hold` | `cinema-narrow` | `20261122.9.1` | `Az-Fast(<47s)` (43s) | **457.3** | 0.0 | 441.7 | **1.0353** |  |
| `5_R4-D1` | 47091690455 | 1 | `144203439313` | `R4-image-hold` | `home-desktop` | `20261129.15.1` | `Az-Slow(>=57s)` (64s) | **1356.1** | 54.3 | 1286.3 | **1.0543** |  |
| `5_R4-D1` | 47091690455 | 1 | `144203439364` | `R4-image-hold` | `home-narrow` | `20261129.15.1` | `Az-Slow(>=57s)` (63s) | **749.4** | 0.0 | 721.1 | **1.0392** |  |
| `5_R4-D1` | 47091690455 | 1 | `144203439340` | `R4-image-hold` | `power` | `20261129.15.1` | `Az-Slow(>=57s)` (63s) | **696.5** | 20.8 | 668.3 | **1.0421** |  |
| `5_R4-D1` | 47236892473 | 1 | `144719517272` | `R4-fail-rerun` | `church` | `20261129.15.1` | `Az-Mid(47-56s)` (53s) | **936.7** | 80.7 | 878.5 | **1.0663** |  |
| `5_R4-D1` | 47236892473 | 1 | `144719517375` | `R4-fail-rerun` | `cinema-desktop` | `20261129.15.1` | `AWS(40-47s)` (43s) | **768.3** | 41.8 | 730.8 | **1.0513** |  |
| `5_R4-D1` | 47236892473 | 1 | `144719517310` | `R4-fail-rerun` | `cinema-narrow` | `20261129.15.1` | `AWS(40-47s)` (42s) | **457.0** | 0.0 | 446.4 | **1.0237** |  |
| `5_R4-D1` | 47236892473 | 1 | `144719517304` | `R4-fail-rerun` | `home-desktop` | `20261129.15.1` | `Az-Fast(<47s)` (37s) | **923.5** | 41.6 | 941.1 | **0.9813** |  |
| `5_R4-D1` | 47236892473 | 1 | `144719517354` | `R4-fail-rerun` | `home-narrow` | `20261129.15.1` | `Az-Mid(47-56s)` (52s) | **638.6** | 0.0 | 642.3 | **0.9942** |  |
| `5_R4-D1` | 47236892473 | 1 | `144719517372` | `R4-fail-rerun` | `power` | `20261129.15.1` | `Az-Slow(>=57s)` (63s) | **706.2** | 21.4 | 668.3 | **1.0567** |  |
| `5_R4-D1` | 47268705795 | 1 | `144826529109` | `R4-apt-cancel` | `church` | `20261129.15.1` | `Az-Fast(<47s)` (37s) | **726.1** | 66.8 | 748.9 | **0.9695** |  |
| `5_R4-D1` | 47268705795 | 1 | `144826529174` | `R4-apt-cancel` | `cinema-desktop` | `20261129.15.1` | `Az-Slow(>=57s)` (65s) | **1006.7** | 53.2 | 965.0 | **1.0431** |  |
| `5_R4-D1` | 47268705795 | 1 | `144826529134` | `R4-apt-cancel` | `cinema-narrow` | `20261129.15.1` | `Az-Fast(<47s)` (37s) | **399.8** | 0.0 | 441.7 | **0.9050** |  |
| `5_R4-D1` | 47268705795 | 1 | `144826529133` | `R4-apt-cancel` | `home-desktop` | `20261129.15.1` | `Az-Mid(47-56s)` (52s) | **1125.4** | 48.6 | 1075.9 | **1.0460** |  |
| `5_R4-D1` | 47268705795 | 1 | `144826529227` | `R4-apt-cancel` | `home-narrow` | `20261129.15.1` | `Az-Mid(47-56s)` (51s) | **619.0** | 0.0 | 642.3 | **0.9638** |  |
| `5_R4-D1` | 47276092256 | 1 | `144851152327` | `R4-accepted` | `church` | `20261129.15.1` | `Az-Mid(47-56s)` (51s) | **907.0** | 78.1 | 878.5 | **1.0325** |  |
| `5_R4-D1` | 47276092256 | 1 | `144851152367` | `R4-accepted` | `cinema-desktop` | `20261129.15.1` | `Az-Slow(>=57s)` (62s) | **1004.1** | 54.3 | 965.0 | **1.0405** |  |
| `5_R4-D1` | 47276092256 | 1 | `144851152328` | `R4-accepted` | `cinema-narrow` | `20261129.15.1` | `Az-Slow(>=57s)` (62s) | **597.1** | 0.0 | 545.8 | **1.0940** |  |
| `5_R4-D1` | 47276092256 | 1 | `144851152337` | `R4-accepted` | `home-desktop` | `20261129.15.1` | `Az-Mid(47-56s)` (52s) | **1124.6** | 47.2 | 1075.9 | **1.0452** |  |
| `5_R4-D1` | 47276092256 | 1 | `144851152305` | `R4-accepted` | `home-narrow` | `20261129.15.1` | `Az-Mid(47-56s)` (52s) | **621.3** | 0.0 | 642.3 | **0.9674** |  |
| `5_R4-D1` | 47276092256 | 1 | `144851152582` | `R4-accepted` | `power` | `20261129.15.1` | `Az-Slow(>=57s)` (63s) | **693.7** | 21.3 | 668.3 | **1.0379** |  |
| `5_R4-D1` | 47521637432 | 1 | `145679706513` | `D1-fail` | `church` | `20261129.15.1` | `Az-Fast(<47s)` (46s) | **859.0** | 76.9 | 748.9 | **1.1470** |  |
| `5_R4-D1` | 47521637432 | 1 | `145679706478` | `D1-fail` | `cinema-desktop` | `20261129.15.1` | `AWS(40-47s)` (45s) | **777.3** | 42.1 | 730.8 | **1.0637** |  |
| `5_R4-D1` | 47521637432 | 1 | `145679706468` | `D1-fail` | `cinema-narrow` | `20261129.15.1` | `Az-Mid(47-56s)` (54s) | **488.3** | 0.0 | 488.3 | **1.0000** |  |
| `5_R4-D1` | 47521637432 | 1 | `145679706497` | `D1-fail` | `home-desktop` | `20261129.15.1` | `Az-Slow(>=57s)` (61s) | **1305.9** | 53.7 | 1286.3 | **1.0152** |  |
| `5_R4-D1` | 47521637432 | 1 | `145679706520` | `D1-fail` | `home-narrow` | `20261129.15.1` | `Az-Slow(>=57s)` (62s) | **766.4** | 0.0 | 721.1 | **1.0628** |  |
| `5_R4-D1` | 47521637432 | 1 | `145679706485` | `D1-fail` | `power` | `20261129.15.1` | `Az-Mid(47-56s)` (53s) | **585.3** | 17.1 | 555.5 | **1.0537** |  |
| `5_R4-D1` | 47526170639 | 1 | `145693832225` | `D1-pass` | `church` | `20261129.15.1` | `Az-Slow(>=57s)` (65s) | **1093.9** | 98.4 | 1082.1 | **1.0109** |  |
| `5_R4-D1` | 47526170639 | 1 | `145693832271` | `D1-pass` | `cinema-desktop` | `20261129.15.1` | `Az-Slow(>=57s)` (63s) | **1009.3** | 53.9 | 965.0 | **1.0459** |  |
| `5_R4-D1` | 47526170639 | 1 | `145693832272` | `D1-pass` | `cinema-narrow` | `20261129.15.1` | `Az-Mid(47-56s)` (49s) | **491.1** | 0.0 | 488.3 | **1.0056** |  |
| `5_R4-D1` | 47526170639 | 1 | `145693832236` | `D1-pass` | `home-desktop` | `20261129.15.1` | `Az-Fast(<47s)` (38s) | **950.2** | 42.0 | 941.1 | **1.0096** |  |
| `5_R4-D1` | 47526170639 | 1 | `145693832270` | `D1-pass` | `power` | `20261129.15.1` | `Az-Slow(>=57s)` (63s) | **703.7** | 21.8 | 668.3 | **1.0529** |  |

### F-4. §2.3B から除外した行（自然経路未完 2 行・基準 `(group, tier)` 不在 6 行）

| 区分 | Run ID | Att | Job ID | Label | Group | Tier | 自然経路計 (s) | 理由 |
|---|---:|:---:|---:|---|---|---|---:|---|
| 自然経路未完 | 46256992303 | 1 | `141328322823` | `T3-fail` | `home-desktop` | `Az-Slow(>=57s)` | — | `failure`, `nat_pass=4/5` |
| 自然経路未完 | 47268705795 | 1 | `144826529164` | `R4-apt-cancel` | `power` | `Az-Mid(47-56s)` | — | `cancelled`, `nat_pass=6/7` |
| 基準不在 | 45969606988 | 1 | `140407436879` | `H1-accepted` | `cinema-desktop` | `Az-Fast(<47s)` | 768.7 | T1–R1 基準期間に同一 `(group, tier)` が 0 件 |
| 基準不在 | 46819762823 | 1 | `143251317344` | `R2-fail` | `cinema-desktop` | `Az-Fast(<47s)` | 713.0 | T1–R1 基準期間に同一 `(group, tier)` が 0 件 |
| 基準不在 | 46819762823 | 1 | `143251317370` | `R2-fail` | `home-narrow` | `Az-Fast(<47s)` | 552.0 | T1–R1 基準期間に同一 `(group, tier)` が 0 件 |
| 基準不在 | 46840393955 | 1 | `143320301556` | `R3-accepted` | `power` | `AWS(40-47s)` | 532.4 | T1–R1 基準期間に同一 `(group, tier)` が 0 件 |
| 基準不在 | 47083370633 | 1 | `144174389901` | `R4-fail-1` | `home-narrow` | `Az-Fast(<47s)` | 559.6 | T1–R1 基準期間に同一 `(group, tier)` が 0 件 |
| 基準不在 | 47526170639 | 1 | `145693832265` | `D1-pass` | `home-narrow` | `Az-Fast(<47s)` | 520.8 | T1–R1 基準期間に同一 `(group, tier)` が 0 件 |

## Table G. Transit 7 自然経路・全 3 世代の個別実行データ（全件・非通過含む）

### Classic desktop（`classic records a complete Brownline ride (desktop)`）

| 世代 | Run ID | Att | Job ID | Label | Status | 採用時間 (s) | 出典 | `pw` 生値 | 上限 (s) | 使用率 | `npm ci` (Tier) | Cloud / Region | 失敗分類 |
|---|---:|:---:|---:|---|---|---:|---|---|---:|---:|---|---|---|
| `Gen1_PreDelegation` | 46256992303 | 1 | `141328322811` | `T3-fail` | `passed` | **354.0** | `pw` | `5.9m` | 540 | 65.6% | 64s (Az-Slow(>=57s)) | Azure/eastus2 | `—` |
| `Gen1_PreDelegation` | 46299483694 | 1 | `141461555398` | `T3-accepted` | `passed` | **348.0** | `pw` | `5.8m` | 540 | 64.4% | 61s (Az-Slow(>=57s)) | Azure/eastus2 | `—` |
| `Gen1_PreDelegation` | 46352149210 | 1 | `141628534643` | `PR135-fail-1` | `passed` | **264.0** | `pw` | `4.4m` | 540 | 48.9% | 44s (AWS(40-47s)) | AWS/us-west-2 | `—` |
| `Gen1_PreDelegation` | 46394252788 | 1 | `141765284070` | `PR135-fail-2` | `passed` | **354.0** | `pw` | `5.9m` | 540 | 65.6% | 56s (Az-Mid(47-56s)) | Azure/westus3 | `—` |
| `Gen2_DelegatedPreR4` | 46606624596 | 1 | `142502253529` | `PR135-accepted` | `passed` | **198.0** | `pw` | `3.3m` | 540 | 36.7% | 40s (Az-Fast(<47s)) | Azure/westus3 | `—` |
| `Gen2_DelegatedPreR4` | 46787586194 | 1 | `143142442143` | `R1-accepted` | `passed` | **240.0** | `pw` | `4.0m` | 540 | 44.4% | 48s (Az-Mid(47-56s)) | Azure/centralus | `—` |
| `Gen2_DelegatedPreR4` | 46819762823 | 1 | `143251317338` | `R2-fail` | `passed` | **312.0** | `pw` | `5.2m` | 540 | 57.8% | 64s (Az-Slow(>=57s)) | Azure/eastus | `—` |
| `Gen2_DelegatedPreR4` | 46833132509 | 1 | `143295923819` | `R2-accepted` | `passed` | **216.0** | `pw` | `3.6m` | 540 | 40.0% | 41s (Az-Fast(<47s)) | Azure/centralus | `—` |
| `Gen2_DelegatedPreR4` | 46840393955 | 1 | `143320301594` | `R3-accepted` | `passed` | **240.0** | `pw` | `4.0m` | 540 | 44.4% | 51s (Az-Mid(47-56s)) | Azure/centralus | `—` |
| `Gen3_R4Tail` | 47083370633 | 1 | `144174389925` | `R4-fail-1` | `passed` | **282.0** | `pw` | `4.7m` | 540 | 52.2% | 51s (Az-Mid(47-56s)) | Azure/westus2 | `—` |
| `Gen3_R4Tail` | 47091690455 | 1 | `144203440017` | `R4-image-hold` | `passed` | **259.7** | `exact` | `4.3m` | 540 | 48.1% | 44s (AWS(40-47s)) | AWS/us-west-2 | `—` |
| `Gen3_R4Tail` | 47236892473 | 1 | `144719517521` | `R4-fail-rerun` | `failed` | **240.0** | `pw` | `4.0m` | 540 | 44.4% | 38s (Az-Fast(<47s)) | Azure/westus3 | `assertion_visibility_or_poll` |
| `Gen3_R4Tail` | 47236892473 | 2 | `144774508966` | `R4-fail-rerun` | `passed` | **300.0** | `pw` | `5.0m` | 540 | 55.6% | 53s (Az-Mid(47-56s)) | Azure/westus2 | `—` |
| `Gen3_R4Tail` | 47268705795 | 1 | `144826529072` | `R4-apt-cancel` | `passed` | **258.0** | `pw` | `4.3m` | 540 | 47.8% | 45s (AWS(40-47s)) | AWS/us-west-2 | `—` |
| `Gen3_R4Tail` | 47276092256 | 1 | `144851152428` | `R4-accepted` | `passed` | **250.2** | `exact` | `4.2m` | 540 | 46.3% | 42s (Az-Fast(<47s)) | Azure/centralus | `—` |
| `Gen3_R4Tail` | 47521637432 | 1 | `145679706501` | `D1-fail` | `passed` | **360.0** | `pw` | `6.0m` | 540 | 66.7% | 62s (Az-Slow(>=57s)) | Azure/eastus | `—` |
| `Gen3_R4Tail` | 47526170639 | 1 | `145693832246` | `D1-pass` | `passed` | **294.0** | `pw` | `4.9m` | 540 | 54.4% | 52s (Az-Mid(47-56s)) | Azure/westus | `—` |

### Guided desktop（`guided records a complete Brownline ride (desktop)`）

| 世代 | Run ID | Att | Job ID | Label | Status | 採用時間 (s) | 出典 | `pw` 生値 | 上限 (s) | 使用率 | `npm ci` (Tier) | Cloud / Region | 失敗分類 |
|---|---:|:---:|---:|---|---|---:|---|---|---:|---:|---|---|---|
| `Gen1_PreDelegation` | 46256992303 | 1 | `141328322811` | `T3-fail` | `failed` | **620.3** | `delta` | `9.8m` | 540 | 114.9% | 64s (Az-Slow(>=57s)) | Azure/eastus2 | `truncated_before_error_summary_in_cancelled_job` |
| `Gen1_PreDelegation` | 46299483694 | 1 | `141461555398` | `T3-accepted` | `passed` | **529.0** | `delta` | `8.8m` | 540 | 98.0% | 61s (Az-Slow(>=57s)) | Azure/eastus2 | `—` |
| `Gen1_PreDelegation` | 46352149210 | 1 | `141628534643` | `PR135-fail-1` | `passed` | **409.0** | `delta` | `6.8m` | 540 | 75.8% | 44s (AWS(40-47s)) | AWS/us-west-2 | `—` |
| `Gen1_PreDelegation` | 46394252788 | 1 | `141765284070` | `PR135-fail-2` | `timedOut` | **617.7** | `delta` | `9.8m` | 540 | 114.4% | 56s (Az-Mid(47-56s)) | Azure/westus3 | `case_timeout_540000ms+teardown_30000ms` |
| `Gen2_DelegatedPreR4` | 46598471418 | 1 | `142473414258` | `PR135-transit-diag` | `passed` | **413.1** | `exact` | `6.9m` | 540 | 76.5% | 53s (Az-Mid(47-56s)) | Azure/westus2 | `—` |
| `Gen2_DelegatedPreR4` | 46606624596 | 1 | `142502253529` | `PR135-accepted` | `passed` | **315.3** | `exact` | `5.3m` | 540 | 58.4% | 40s (Az-Fast(<47s)) | Azure/westus3 | `—` |
| `Gen2_DelegatedPreR4` | 46787586194 | 1 | `143142442143` | `R1-accepted` | `passed` | **377.1** | `delta` | `6.3m` | 540 | 69.8% | 48s (Az-Mid(47-56s)) | Azure/centralus | `—` |
| `Gen2_DelegatedPreR4` | 46819762823 | 1 | `143251317338` | `R2-fail` | `passed` | **486.9** | `delta` | `8.1m` | 540 | 90.2% | 64s (Az-Slow(>=57s)) | Azure/eastus | `—` |
| `Gen2_DelegatedPreR4` | 46833132509 | 1 | `143295923819` | `R2-accepted` | `passed` | **330.0** | `delta` | `5.5m` | 540 | 61.1% | 41s (Az-Fast(<47s)) | Azure/centralus | `—` |
| `Gen2_DelegatedPreR4` | 46840393955 | 1 | `143320301594` | `R3-accepted` | `passed` | **379.4** | `delta` | `6.3m` | 540 | 70.3% | 51s (Az-Mid(47-56s)) | Azure/centralus | `—` |
| `Gen3_R4Tail` | 47083370633 | 1 | `144174389925` | `R4-fail-1` | `passed` | **434.7** | `delta` | `7.2m` | 540 | 80.5% | 51s (Az-Mid(47-56s)) | Azure/westus2 | `—` |
| `Gen3_R4Tail` | 47091690455 | 1 | `144203440017` | `R4-image-hold` | `passed` | **405.3** | `exact` | `6.8m` | 540 | 75.0% | 44s (AWS(40-47s)) | AWS/us-west-2 | `—` |
| `Gen3_R4Tail` | 47236892473 | 1 | `144719517521` | `R4-fail-rerun` | `failed` | **390.0** | `pw` | `6.5m` | 540 | 72.2% | 38s (Az-Fast(<47s)) | Azure/westus3 | `assertion_visibility_or_poll` |
| `Gen3_R4Tail` | 47236892473 | 2 | `144774508966` | `R4-fail-rerun` | `failed` | **512.6** | `delta` | `8.0m` | 540 | 94.9% | 53s (Az-Mid(47-56s)) | Azure/westus2 | `assertion_visibility_or_poll+teardown_30000ms` |
| `Gen3_R4Tail` | 47268705795 | 1 | `144826529072` | `R4-apt-cancel` | `passed` | **401.7** | `delta` | `6.7m` | 540 | 74.4% | 45s (AWS(40-47s)) | AWS/us-west-2 | `—` |
| `Gen3_R4Tail` | 47276092256 | 1 | `144851152428` | `R4-accepted` | `passed` | **389.2** | `exact` | `6.5m` | 540 | 72.1% | 42s (Az-Fast(<47s)) | Azure/centralus | `—` |
| `Gen3_R4Tail` | 47521637432 | 1 | `145679706501` | `D1-fail` | `timedOut` | **619.4** | `delta` | `9.8m` | 540 | 114.7% | 62s (Az-Slow(>=57s)) | Azure/eastus | `case_timeout_540000ms+teardown_30000ms` |
| `Gen3_R4Tail` | 47526170639 | 1 | `145693832246` | `D1-pass` | `passed` | **452.1** | `delta` | `7.5m` | 540 | 83.7% | 52s (Az-Mid(47-56s)) | Azure/westus | `—` |

### Actions desktop（`actions records a complete Brownline ride (desktop)`）

| 世代 | Run ID | Att | Job ID | Label | Status | 採用時間 (s) | 出典 | `pw` 生値 | 上限 (s) | 使用率 | `npm ci` (Tier) | Cloud / Region | 失敗分類 |
|---|---:|:---:|---:|---|---|---:|---|---|---:|---:|---|---|---|
| `Gen1_PreDelegation` | 46256992303 | 1 | `141328322811` | `T3-fail` | `passed` | **522.0** | `pw` | `8.7m` | 540 | 96.7% | 64s (Az-Slow(>=57s)) | Azure/eastus2 | `—` |
| `Gen1_PreDelegation` | 46299483694 | 1 | `141461555398` | `T3-accepted` | `passed` | **500.0** | `delta` | `8.3m` | 540 | 92.6% | 61s (Az-Slow(>=57s)) | Azure/eastus2 | `—` |
| `Gen1_PreDelegation` | 46352149210 | 1 | `141628534593` | `PR135-fail-1` | `timedOut` | **588.0** | `pw` | `9.8m` | 540 | 108.9% | 64s (Az-Slow(>=57s)) | Azure/eastus | `case_timeout_540000ms+teardown_30000ms` |
| `Gen1_PreDelegation` | 46394252788 | 1 | `141765284083` | `PR135-fail-2` | `passed` | **390.0** | `pw` | `6.5m` | 660 | 59.1% | 44s (AWS(40-47s)) | AWS/us-east-1 | `—` |
| `Gen2_DelegatedPreR4` | 46606624596 | 1 | `142502253428` | `PR135-accepted` | `passed` | **373.4** | `exact` | `6.2m` | 660 | 56.6% | 52s (Az-Mid(47-56s)) | Azure/eastus | `—` |
| `Gen2_DelegatedPreR4` | 46787586194 | 1 | `143142442145` | `R1-accepted` | `passed` | **384.0** | `pw` | `6.4m` | 660 | 58.2% | 52s (Az-Mid(47-56s)) | Azure/westus3 | `—` |
| `Gen2_DelegatedPreR4` | 46819762823 | 1 | `143251317363` | `R2-fail` | `passed` | **354.0** | `pw` | `5.9m` | 660 | 53.6% | 51s (Az-Mid(47-56s)) | Azure/westus2 | `—` |
| `Gen2_DelegatedPreR4` | 46833132509 | 1 | `143295923770` | `R2-accepted` | `passed` | **456.0** | `pw` | `7.6m` | 660 | 69.1% | 64s (Az-Slow(>=57s)) | Azure/westus | `—` |
| `Gen2_DelegatedPreR4` | 46840393955 | 1 | `143320301691` | `R3-accepted` | `passed` | **462.0** | `pw` | `7.7m` | 660 | 70.0% | 65s (Az-Slow(>=57s)) | Azure/southcentralus | `—` |
| `Gen3_R4Tail` | 47083370633 | 1 | `144174390044` | `R4-fail-1` | `passed` | **354.0** | `pw` | `5.9m` | 540 | 65.6% | 39s (Az-Fast(<47s)) | Azure/southcentralus | `—` |
| `Gen3_R4Tail` | 47091690455 | 1 | `144203439378` | `R4-image-hold` | `passed` | **501.3** | `exact` | `8.4m` | 540 | 92.8% | 63s (Az-Slow(>=57s)) | Azure/eastus | `—` |
| `Gen3_R4Tail` | 47236892473 | 1 | `144719517298` | `R4-fail-rerun` | `failed` | **456.0** | `pw` | `7.6m` | 540 | 84.4% | 53s (Az-Mid(47-56s)) | Azure/westus2 | `assertion_visibility_or_poll+teardown_30000ms` |
| `Gen3_R4Tail` | 47236892473 | 2 | `144774508881` | `R4-fail-rerun` | `failed` | **448.4** | `exact` | `7.5m` | 540 | 83.0% | 53s (Az-Mid(47-56s)) | Azure/eastus2 | `assertion_visibility_or_poll+teardown_30000ms` |
| `Gen3_R4Tail` | 47268705795 | 1 | `144826529092` | `R4-apt-cancel` | `passed` | **414.0** | `pw` | `6.9m` | 540 | 76.7% | 51s (Az-Mid(47-56s)) | Azure/westus2 | `—` |
| `Gen3_R4Tail` | 47276092256 | 1 | `144851152353` | `R4-accepted` | `passed` | **375.6** | `exact` | `6.3m` | 540 | 69.5% | 41s (Az-Fast(<47s)) | Azure/eastus2 | `—` |
| `Gen3_R4Tail` | 47521637432 | 1 | `145679706509` | `D1-fail` | `passed` | **498.0** | `pw` | `8.3m` | 540 | 92.2% | 63s (Az-Slow(>=57s)) | Azure/westus2 | `—` |
| `Gen3_R4Tail` | 47526170639 | 1 | `145693832248` | `D1-pass` | `passed` | **438.0** | `pw` | `7.3m` | 540 | 81.1% | 53s (Az-Mid(47-56s)) | Azure/centralus | `—` |

### Omission desktop（`unrecorded Brownline ride preserves the previous eight tasks`）

| 世代 | Run ID | Att | Job ID | Label | Status | 採用時間 (s) | 出典 | `pw` 生値 | 上限 (s) | 使用率 | `npm ci` (Tier) | Cloud / Region | 失敗分類 |
|---|---:|:---:|---:|---|---|---:|---|---|---:|---:|---|---|---|
| `Gen1_PreDelegation` | 46256992303 | 1 | `141328322811` | `T3-fail` | `passed` | **460.1** | `delta` | `7.7m` | 540 | 85.2% | 64s (Az-Slow(>=57s)) | Azure/eastus2 | `—` |
| `Gen1_PreDelegation` | 46299483694 | 1 | `141461555398` | `T3-accepted` | `passed` | **435.0** | `delta` | `7.2m` | 540 | 80.6% | 61s (Az-Slow(>=57s)) | Azure/eastus2 | `—` |
| `Gen1_PreDelegation` | 46352149210 | 1 | `141628534593` | `PR135-fail-1` | `passed` | **474.0** | `pw` | `7.9m` | 540 | 87.8% | 64s (Az-Slow(>=57s)) | Azure/eastus | `—` |
| `Gen1_PreDelegation` | 46394252788 | 1 | `141765284083` | `PR135-fail-2` | `passed` | **339.6** | `delta` | `5.7m` | 540 | 62.9% | 44s (AWS(40-47s)) | AWS/us-east-1 | `—` |
| `Gen2_DelegatedPreR4` | 46606624596 | 1 | `142502253428` | `PR135-accepted` | `passed` | **318.7** | `exact` | `5.3m` | 540 | 59.0% | 52s (Az-Mid(47-56s)) | Azure/eastus | `—` |
| `Gen2_DelegatedPreR4` | 46787586194 | 1 | `143142442145` | `R1-accepted` | `passed` | **320.7** | `delta` | `5.3m` | 540 | 59.4% | 52s (Az-Mid(47-56s)) | Azure/westus3 | `—` |
| `Gen2_DelegatedPreR4` | 46819762823 | 1 | `143251317363` | `R2-fail` | `passed` | **300.3** | `delta` | `5.0m` | 540 | 55.6% | 51s (Az-Mid(47-56s)) | Azure/westus2 | `—` |
| `Gen2_DelegatedPreR4` | 46833132509 | 1 | `143295923770` | `R2-accepted` | `passed` | **387.7** | `delta` | `6.5m` | 540 | 71.8% | 64s (Az-Slow(>=57s)) | Azure/westus | `—` |
| `Gen2_DelegatedPreR4` | 46840393955 | 1 | `143320301691` | `R3-accepted` | `passed` | **395.7** | `delta` | `6.6m` | 540 | 73.3% | 65s (Az-Slow(>=57s)) | Azure/southcentralus | `—` |
| `Gen3_R4Tail` | 47083370633 | 1 | `144174390044` | `R4-fail-1` | `passed` | **312.9** | `delta` | `5.2m` | 540 | 57.9% | 39s (Az-Fast(<47s)) | Azure/southcentralus | `—` |
| `Gen3_R4Tail` | 47091690455 | 1 | `144203439378` | `R4-image-hold` | `passed` | **420.4** | `exact` | `7.0m` | 540 | 77.9% | 63s (Az-Slow(>=57s)) | Azure/eastus | `—` |
| `Gen3_R4Tail` | 47236892473 | 1 | `144719517298` | `R4-fail-rerun` | `passed` | **354.0** | `pw` | `5.9m` | 540 | 65.6% | 53s (Az-Mid(47-56s)) | Azure/westus2 | `—` |
| `Gen3_R4Tail` | 47236892473 | 2 | `144774508881` | `R4-fail-rerun` | `passed` | **354.0** | `pw` | `5.9m` | 540 | 65.6% | 53s (Az-Mid(47-56s)) | Azure/eastus2 | `—` |
| `Gen3_R4Tail` | 47268705795 | 1 | `144826529092` | `R4-apt-cancel` | `passed` | **354.6** | `delta` | `5.9m` | 540 | 65.7% | 51s (Az-Mid(47-56s)) | Azure/westus2 | `—` |
| `Gen3_R4Tail` | 47276092256 | 1 | `144851152353` | `R4-accepted` | `passed` | **308.7** | `exact` | `5.1m` | 540 | 57.2% | 41s (Az-Fast(<47s)) | Azure/eastus2 | `—` |
| `Gen3_R4Tail` | 47521637432 | 1 | `145679706509` | `D1-fail` | `passed` | **422.2** | `delta` | `7.0m` | 540 | 78.2% | 63s (Az-Slow(>=57s)) | Azure/westus2 | `—` |
| `Gen3_R4Tail` | 47526170639 | 1 | `145693832248` | `D1-pass` | `passed` | **347.1** | `delta` | `5.8m` | 540 | 64.3% | 53s (Az-Mid(47-56s)) | Azure/centralus | `—` |

### Classic narrow（`classic records a complete Brownline ride (narrow)`）

| 世代 | Run ID | Att | Job ID | Label | Status | 採用時間 (s) | 出典 | `pw` 生値 | 上限 (s) | 使用率 | `npm ci` (Tier) | Cloud / Region | 失敗分類 |
|---|---:|:---:|---:|---|---|---:|---|---|---:|---:|---|---|---|
| `Gen1_PreDelegation` | 46256992303 | 1 | `141328322838` | `T3-fail` | `passed` | **234.0** | `pw` | `3.9m` | 540 | 43.3% | 53s (Az-Mid(47-56s)) | Azure/westus | `—` |
| `Gen1_PreDelegation` | 46299483694 | 1 | `141461555442` | `T3-accepted` | `passed` | **276.0** | `pw` | `4.6m` | 540 | 51.1% | 66s (Az-Slow(>=57s)) | Azure/westcentralus | `—` |
| `Gen1_PreDelegation` | 46352149210 | 1 | `141628534630` | `PR135-fail-1` | `passed` | **210.0** | `pw` | `3.5m` | 540 | 38.9% | 42s (AWS(40-47s)) | AWS/us-west-2 | `—` |
| `Gen1_PreDelegation` | 46394252788 | 1 | `141765284170` | `PR135-fail-2` | `passed` | **276.0** | `pw` | `4.6m` | 540 | 51.1% | 64s (Az-Slow(>=57s)) | Azure/southcentralus | `—` |
| `Gen2_DelegatedPreR4` | 46606624596 | 1 | `142502253435` | `PR135-accepted` | `passed` | **198.0** | `pw` | `3.3m` | 540 | 36.7% | 53s (Az-Mid(47-56s)) | Azure/eastus2 | `—` |
| `Gen2_DelegatedPreR4` | 46787586194 | 1 | `143142442588` | `R1-accepted` | `passed` | **204.0** | `pw` | `3.4m` | 540 | 37.8% | 52s (Az-Mid(47-56s)) | Azure/westus | `—` |
| `Gen2_DelegatedPreR4` | 46819762823 | 1 | `143251317273` | `R2-fail` | `passed` | **240.0** | `pw` | `4.0m` | 540 | 44.4% | 64s (Az-Slow(>=57s)) | Azure/eastus | `—` |
| `Gen2_DelegatedPreR4` | 46833132509 | 1 | `143295923789` | `R2-accepted` | `passed` | **252.0** | `pw` | `4.2m` | 540 | 46.7% | 64s (Az-Slow(>=57s)) | Azure/northcentralus | `—` |
| `Gen2_DelegatedPreR4` | 46840393955 | 1 | `143320301566` | `R3-accepted` | `passed` | **234.0** | `pw` | `3.9m` | 540 | 43.3% | 64s (Az-Slow(>=57s)) | Azure/eastus2 | `—` |
| `Gen3_R4Tail` | 47083370633 | 1 | `144174389918` | `R4-fail-1` | `passed` | **270.0** | `pw` | `4.5m` | 540 | 50.0% | 61s (Az-Slow(>=57s)) | Azure/eastus3 | `—` |
| `Gen3_R4Tail` | 47091690455 | 1 | `144203439286` | `R4-image-hold` | `passed` | **247.9** | `exact` | `4.1m` | 540 | 45.9% | 51s (Az-Mid(47-56s)) | Azure/centralus | `—` |
| `Gen3_R4Tail` | 47236892473 | 1 | `144719517333` | `R4-fail-rerun` | `failed` | **204.0** | `pw` | `3.4m` | 540 | 37.8% | 43s (AWS(40-47s)) | AWS/us-east-1 | `assertion_failure` |
| `Gen3_R4Tail` | 47236892473 | 2 | `144774508900` | `R4-fail-rerun` | `passed` | **282.0** | `pw` | `4.7m` | 540 | 52.2% | 64s (Az-Slow(>=57s)) | Azure/eastus | `—` |
| `Gen3_R4Tail` | 47268705795 | 1 | `144826529086` | `R4-apt-cancel` | `passed` | **180.0** | `pw` | `3.0m` | 540 | 33.3% | 37s (Az-Fast(<47s)) | Azure/southcentralus | `—` |
| `Gen3_R4Tail` | 47276092256 | 1 | `144851152347` | `R4-accepted` | `passed` | **229.7** | `exact` | `3.8m` | 540 | 42.5% | 52s (Az-Mid(47-56s)) | Azure/eastus | `—` |
| `Gen3_R4Tail` | 47521637432 | 1 | `145679706544` | `D1-fail` | `passed` | **222.0** | `pw` | `3.7m` | 540 | 41.1% | 52s (Az-Mid(47-56s)) | Azure/eastus2 | `—` |
| `Gen3_R4Tail` | 47526170639 | 1 | `145693832241` | `D1-pass` | `passed` | **294.0** | `pw` | `4.9m` | 540 | 54.4% | 57s (Az-Slow(>=57s)) | Azure/westus | `—` |

### Guided narrow（`guided records a complete Brownline ride (narrow)`）

| 世代 | Run ID | Att | Job ID | Label | Status | 採用時間 (s) | 出典 | `pw` 生値 | 上限 (s) | 使用率 | `npm ci` (Tier) | Cloud / Region | 失敗分類 |
|---|---:|:---:|---:|---|---|---:|---|---|---:|---:|---|---|---|
| `Gen1_PreDelegation` | 46256992303 | 1 | `141328322838` | `T3-fail` | `passed` | **353.1** | `delta` | `5.9m` | 540 | 65.4% | 53s (Az-Mid(47-56s)) | Azure/westus | `—` |
| `Gen1_PreDelegation` | 46299483694 | 1 | `141461555442` | `T3-accepted` | `passed` | **427.1** | `delta` | `7.1m` | 540 | 79.1% | 66s (Az-Slow(>=57s)) | Azure/westcentralus | `—` |
| `Gen1_PreDelegation` | 46352149210 | 1 | `141628534630` | `PR135-fail-1` | `passed` | **331.8** | `delta` | `5.5m` | 540 | 61.5% | 42s (AWS(40-47s)) | AWS/us-west-2 | `—` |
| `Gen1_PreDelegation` | 46394252788 | 1 | `141765284170` | `PR135-fail-2` | `passed` | **422.7** | `delta` | `7.0m` | 540 | 78.3% | 64s (Az-Slow(>=57s)) | Azure/southcentralus | `—` |
| `Gen2_DelegatedPreR4` | 46606624596 | 1 | `142502253435` | `PR135-accepted` | `passed` | **311.5** | `delta` | `5.2m` | 540 | 57.7% | 53s (Az-Mid(47-56s)) | Azure/eastus2 | `—` |
| `Gen2_DelegatedPreR4` | 46787586194 | 1 | `143142442588` | `R1-accepted` | `passed` | **311.0** | `delta` | `5.2m` | 540 | 57.6% | 52s (Az-Mid(47-56s)) | Azure/westus | `—` |
| `Gen2_DelegatedPreR4` | 46819762823 | 1 | `143251317273` | `R2-fail` | `passed` | **376.2** | `delta` | `6.3m` | 540 | 69.7% | 64s (Az-Slow(>=57s)) | Azure/eastus | `—` |
| `Gen2_DelegatedPreR4` | 46833132509 | 1 | `143295923789` | `R2-accepted` | `passed` | **380.7** | `delta` | `6.3m` | 540 | 70.5% | 64s (Az-Slow(>=57s)) | Azure/northcentralus | `—` |
| `Gen2_DelegatedPreR4` | 46840393955 | 1 | `143320301566` | `R3-accepted` | `passed` | **368.3** | `delta` | `6.1m` | 540 | 68.2% | 64s (Az-Slow(>=57s)) | Azure/eastus2 | `—` |
| `Gen3_R4Tail` | 47083370633 | 1 | `144174389918` | `R4-fail-1` | `passed` | **404.9** | `delta` | `6.7m` | 540 | 75.0% | 61s (Az-Slow(>=57s)) | Azure/eastus3 | `—` |
| `Gen3_R4Tail` | 47091690455 | 1 | `144203439286` | `R4-image-hold` | `passed` | **358.7** | `exact` | `6.0m` | 540 | 66.4% | 51s (Az-Mid(47-56s)) | Azure/centralus | `—` |
| `Gen3_R4Tail` | 47236892473 | 1 | `144719517333` | `R4-fail-rerun` | `passed` | **330.0** | `pw` | `5.5m` | 540 | 61.1% | 43s (AWS(40-47s)) | AWS/us-east-1 | `—` |
| `Gen3_R4Tail` | 47236892473 | 2 | `144774508900` | `R4-fail-rerun` | `passed` | **408.4** | `delta` | `6.8m` | 540 | 75.6% | 64s (Az-Slow(>=57s)) | Azure/eastus | `—` |
| `Gen3_R4Tail` | 47268705795 | 1 | `144826529086` | `R4-apt-cancel` | `passed` | **294.7** | `delta` | `4.9m` | 540 | 54.6% | 37s (Az-Fast(<47s)) | Azure/southcentralus | `—` |
| `Gen3_R4Tail` | 47276092256 | 1 | `144851152347` | `R4-accepted` | `passed` | **352.0** | `exact` | `5.9m` | 540 | 65.2% | 52s (Az-Mid(47-56s)) | Azure/eastus | `—` |
| `Gen3_R4Tail` | 47521637432 | 1 | `145679706544` | `D1-fail` | `passed` | **338.8** | `delta` | `5.6m` | 540 | 62.7% | 52s (Az-Mid(47-56s)) | Azure/eastus2 | `—` |
| `Gen3_R4Tail` | 47526170639 | 1 | `145693832241` | `D1-pass` | `passed` | **428.1** | `delta` | `7.1m` | 540 | 79.3% | 57s (Az-Slow(>=57s)) | Azure/westus | `—` |

### Actions narrow（`actions records a complete Brownline ride (narrow)`）

| 世代 | Run ID | Att | Job ID | Label | Status | 採用時間 (s) | 出典 | `pw` 生値 | 上限 (s) | 使用率 | `npm ci` (Tier) | Cloud / Region | 失敗分類 |
|---|---:|:---:|---:|---|---|---:|---|---|---:|---:|---|---|---|
| `Gen1_PreDelegation` | 46256992303 | 1 | `141328322838` | `T3-fail` | `passed` | **342.2** | `delta` | `5.7m` | 540 | 63.4% | 53s (Az-Mid(47-56s)) | Azure/westus | `—` |
| `Gen1_PreDelegation` | 46299483694 | 1 | `141461555442` | `T3-accepted` | `passed` | **406.3** | `delta` | `6.8m` | 540 | 75.2% | 66s (Az-Slow(>=57s)) | Azure/westcentralus | `—` |
| `Gen1_PreDelegation` | 46352149210 | 1 | `141628534630` | `PR135-fail-1` | `passed` | **316.4** | `delta` | `5.3m` | 540 | 58.6% | 42s (AWS(40-47s)) | AWS/us-west-2 | `—` |
| `Gen1_PreDelegation` | 46394252788 | 1 | `141765284170` | `PR135-fail-2` | `passed` | **398.3** | `delta` | `6.6m` | 540 | 73.8% | 64s (Az-Slow(>=57s)) | Azure/southcentralus | `—` |
| `Gen2_DelegatedPreR4` | 46606624596 | 1 | `142502253435` | `PR135-accepted` | `passed` | **294.8** | `delta` | `4.9m` | 540 | 54.6% | 53s (Az-Mid(47-56s)) | Azure/eastus2 | `—` |
| `Gen2_DelegatedPreR4` | 46787586194 | 1 | `143142442588` | `R1-accepted` | `passed` | **297.2** | `delta` | `5.0m` | 540 | 55.0% | 52s (Az-Mid(47-56s)) | Azure/westus | `—` |
| `Gen2_DelegatedPreR4` | 46819762823 | 1 | `143251317273` | `R2-fail` | `passed` | **355.9** | `delta` | `5.9m` | 540 | 65.9% | 64s (Az-Slow(>=57s)) | Azure/eastus | `—` |
| `Gen2_DelegatedPreR4` | 46833132509 | 1 | `143295923789` | `R2-accepted` | `passed` | **363.8** | `delta` | `6.1m` | 540 | 67.4% | 64s (Az-Slow(>=57s)) | Azure/northcentralus | `—` |
| `Gen2_DelegatedPreR4` | 46840393955 | 1 | `143320301566` | `R3-accepted` | `passed` | **346.5** | `delta` | `5.8m` | 540 | 64.2% | 64s (Az-Slow(>=57s)) | Azure/eastus2 | `—` |
| `Gen3_R4Tail` | 47083370633 | 1 | `144174389918` | `R4-fail-1` | `passed` | **381.3** | `delta` | `6.4m` | 540 | 70.6% | 61s (Az-Slow(>=57s)) | Azure/eastus3 | `—` |
| `Gen3_R4Tail` | 47091690455 | 1 | `144203439286` | `R4-image-hold` | `passed` | **331.5** | `exact` | `5.5m` | 540 | 61.4% | 51s (Az-Mid(47-56s)) | Azure/centralus | `—` |
| `Gen3_R4Tail` | 47236892473 | 1 | `144719517333` | `R4-fail-rerun` | `passed` | **308.9** | `delta` | `5.1m` | 540 | 57.2% | 43s (AWS(40-47s)) | AWS/us-east-1 | `—` |
| `Gen3_R4Tail` | 47236892473 | 2 | `144774508900` | `R4-fail-rerun` | `passed` | **383.1** | `delta` | `6.4m` | 540 | 71.0% | 64s (Az-Slow(>=57s)) | Azure/eastus | `—` |
| `Gen3_R4Tail` | 47268705795 | 1 | `144826529086` | `R4-apt-cancel` | `passed` | **270.4** | `delta` | `4.5m` | 540 | 50.1% | 37s (Az-Fast(<47s)) | Azure/southcentralus | `—` |
| `Gen3_R4Tail` | 47276092256 | 1 | `144851152347` | `R4-accepted` | `passed` | **341.1** | `exact` | `5.7m` | 540 | 63.2% | 52s (Az-Mid(47-56s)) | Azure/eastus | `—` |
| `Gen3_R4Tail` | 47521637432 | 1 | `145679706544` | `D1-fail` | `passed` | **314.0** | `delta` | `5.2m` | 540 | 58.1% | 52s (Az-Mid(47-56s)) | Azure/eastus2 | `—` |
| `Gen3_R4Tail` | 47526170639 | 1 | `145693832241` | `D1-pass` | `passed` | **396.5** | `delta` | `6.6m` | 540 | 73.4% | 57s (Az-Slow(>=57s)) | Azure/westus | `—` |

