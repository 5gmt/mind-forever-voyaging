# Full CI 実行時間調査 — 抽出データセット（P3–D1 / 35 run-attempts）

- **本体レポート:** [Full CI 実行時間の長期傾向と同一 head のばらつき調査報告](./ci-full-timing-investigation.md)
- **依頼元:** [Issue #145 コメント #7439696324](https://github.com/5gmt/mind-forever-voyaging/issues/145#issuecomment-7439696324)
- **参照時点:** `codex/modern-amfv` `2315108c113ac12d3747fa7532f27a7f08b5e0c6`（D1 #154 merge 後、read-only 抽出）
- **データ形式の補足:** 現行 [`scripts/ci-scope.mjs`](../../scripts/ci-scope.mjs) では `docs/**/*.md` 以外の非 Markdown ファイル（`.csv` 等）は `full` 分類となるため、本 PR では CI 分類や workflow を変更せず、独立監査に必要な全 run・全 10 群工程・全失敗/apt 異常・対照 16 件・Transit 3 世代全件を本 Markdown 表として収録する。

## 凡例・計測品質の注記

- **Wall clock:** 当該 attempt で**実際に実行された**最初 job 開始〜最後 job 終了の経過秒（failed-only 引継ぎ job を除く）。
- **Runner 積算:** 当該 attempt で**実際に実行された**全 job（および browser job のみ）の `(completed_at - started_at)` 合計。failed-only 引継ぎ job（`carried_over=True`）は二重計上を避けるため除外。
- **duration 出典（`src`）:**
  - `exact`: Work 監査の復元 `ci-test-report.json` 記録値（ミリ秒精度）
  - `delta`: GitHub Actions ログ行の RFC3339 タイムスタンプ差（群内 2 件目以降かつ直前非失敗のケースのみ採用）
  - `pw`: Playwright `list` reporter 出力値（60s 未満は `±0.05s`、60s 以上は `0.1m = ±3.0s` 丸め）
- **runner 速度帯域（`ubuntu-26.04` `npm ci` 秒数による事後分類）:** `AWS`（`us-east-1`/`us-west-2`、全 24 件実測 41–45s；表中の帯域ラベルは `AWS(40-47s)`）、`Az-Fast(<47s)`（実測 36–46s）、`Az-Mid(47-56s)`、`Az-Slow(>=57s)`（実測 57–67s）。物理 CPU/VM 仕様はログ未出力のため断定しない。

## Table A. 全 35 run-attempts 一覧（P3 merge 〜 D1 pass）

| Run ID | Att | Label | Head (8) | Base (8) | 開始 (UTC) | 結果 | 群 (実/継) | Wall (s) | Runner全 (s) | Browser積算 (s) | 証拠設定 | P/F/T/I | Image / Node / PW |
|---:|:---:|---|---|---|---|---|---:|---:|---:|---:|---|---|---|
| [47526170639](https://github.com/5gmt/mind-forever-voyaging/actions/runs/47526170639) | 1 | `D1-pass` | `0f205b57` | `971b8f68` | 2026-12-05 13:39 | success | 10/0 | 1466 | 9759 | 9598 | false/skip | 100/0/0/0 | u26:20261129.15.1 / v22.23.5 / 1.62.1 |
| [47521637432](https://github.com/5gmt/mind-forever-voyaging/actions/runs/47521637432) | 1 | `D1-fail` | `0f205b57` | `971b8f68` | 2026-12-05 12:48 | failure | 10/0 | 1609 | 10158 | 10017 | false/skip | 99/0/1/0 | u26:20261129.15.1 / v22.23.5 / 1.62.1 |
| [47276092256](https://github.com/5gmt/mind-forever-voyaging/actions/runs/47276092256) | 1 | `R4-accepted` | `9330a1f1` | `a67e11aa` | 2026-12-04 05:44 | success | 10/0 | 1457 | 9560 | 9398 | true | 100/0/0/0 | u26:20261122.9.1\|u26:20261129.15.1 / v22.23.5 / 1.62.1 |
| [47268705795](https://github.com/5gmt/mind-forever-voyaging/actions/runs/47268705795) | 1 | `R4-apt-cancel` | `9330a1f1` | `a67e11aa` | 2026-12-04 04:43 | cancelled | 10/0 | 2251 | 11906 | 11780 | false/skip+true | 99/0/0/1 | u26:20261122.9.1\|u26:20261129.15.1 / v22.23.5 / 1.62.1 |
| [47236892473](https://github.com/5gmt/mind-forever-voyaging/actions/runs/47236892473) | 1 | `R4-fail-rerun` | `9bae092c` | `a67e11aa` | 2026-12-04 00:31 | failure | 10/0 | 1788 | 11007 | 10819 | true | 95/5/0/0 | u26:20261122.9.1\|u26:20261129.15.1 / v22.23.5 / 1.62.1 |
| [47236892473](https://github.com/5gmt/mind-forever-voyaging/actions/runs/47236892473) | 2* | `R4-fail-rerun` | `9bae092c` | `a67e11aa` | 2026-12-04 02:40 | failure | 4/6 | 1206 | 4295 | 4289 | true | 58/2/0/0 | u26:20261122.9.1\|u26:20261129.15.1 / v22.23.5 / 1.62.1 |
| [47091690455](https://github.com/5gmt/mind-forever-voyaging/actions/runs/47091690455) | 1 | `R4-image-hold` | `e572fdab` | `a67e11aa` | 2026-12-03 11:00 | success | 10/0 | 1691 | 10126 | 9976 | true | 100/0/0/0 | u26:20261122.9.1\|u26:20261129.15.1 / v22.23.5 / 1.62.1 |
| [47083370633](https://github.com/5gmt/mind-forever-voyaging/actions/runs/47083370633) | 1 | `R4-fail-1` | `b693e195` | `a67e11aa` | 2026-12-03 10:10 | failure | 10/0 | 1338 | 9102 | 8939 | true | 96/4/0/0 | u26:20261122.9.1\|u26:20261129.15.1 / v22.23.5 / 1.62.1 |
| [46840393955](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46840393955) | 1 | `R3-accepted` | `866089d7` | `c19069c4` | 2026-12-02 08:20 | success | 10/0 | 1390 | 9247 | 9123 | false/skip | 97/0/0/0 | u26:20261122.9.1\|u26:20261129.15.1 / v22.23.5 / 1.62.1 |
| [46833132509](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46833132509) | 1 | `R2-accepted` | `8f7ee44d` | `58a8ee56` | 2026-12-02 07:30 | success | 10/0 | 1569 | 9634 | 9501 | false/skip | 97/0/0/0 | u26:20261122.9.1\|u26:20261129.15.1 / v22.23.5 / 1.62.1 |
| [46819762823](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46819762823) | 1 | `R2-fail` | `9d01be3d` | `58a8ee56` | 2026-12-02 05:48 | failure | 10/0 | 1592 | 9213 | 9064 | false/skip | 87/10/0/0 | u26:20261122.9.1\|u26:20261129.15.1 / v22.23.5 / 1.62.1 |
| [46787586194](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46787586194) | 1 | `R1-accepted` | `f7419b9a` | `a575a924` | 2026-12-02 01:29 | success | 10/0 | 1317 | 8846 | 8723 | false/skip | 95/0/0/0 | u26:20261122.9.1\|u26:20261129.15.1 / v22.23.5 / 1.62.1 |
| [46606624596](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46606624596) | 1 | `PR135-accepted` | `5d2800be` | `e761b342` | 2026-12-01 08:24 | success | 10/0 | 1434 | 9133 | 8981 | true | 95/0/0/0 | u26:20261122.9.1 / v22.23.5 / 1.62.1 |
| [46598471418](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46598471418) | 1 | `PR135-transit-diag` | `f100f0e4` | `e761b342` | 2026-12-01 07:27 | success | 1/0 | 511 | 511 | 511 | none | 1/0/0/0 | u26:20261122.9.1 / v22.23.5 / — |
| [46394252788](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46394252788) | 1 | `PR135-fail-2` | `1d11c839` | `e761b342` | 2026-11-30 09:49 | failure | 10/0 | 1405 | 9655 | 9525 | true | 94/0/1/0 | u26:20261122.9.1 / v22.23.5 / 1.62.1 |
| [46352149210](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46352149210) | 1 | `PR135-fail-1` | `5861220a` | `e761b342` | 2026-11-30 04:15 | failure | 10/0 | 1353 | 9056 | 8939 | true | 94/0/1/0 | u26:20261122.9.1 / v22.23.5 / 1.62.1 |
| [46299483694](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46299483694) | 1 | `T3-accepted` | `bff06277` | `c217b1f1` | 2026-11-29 19:11 | success | 9/0 | 2158 | 9430 | 9287 | true | 95/0/0/0 | u26:20261122.9.1 / v22.23.5 / 1.62.1 |
| [46256992303](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46256992303) | 1 | `T3-fail` | `9b6eaeb4` | `c217b1f1` | 2026-11-29 11:23 | failure | 9/0 | 2257 | 9868 | 9734 | false/skip+true | 91/2/0/2 | u26:20261122.9.1 / v22.23.5 / 1.62.1 |
| [46229622711](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46229622711) | 1 | `T2-accepted` | `1ebfe801` | `ec40d447` | 2026-11-29 05:32 | success | 7/0 | 1281 | 6228 | 6066 | false/skip | 84/0/0/0 | u26:20261122.9.1 / v22.23.5 / 1.62.1 |
| [46217567010](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46217567010) | 1 | `T1-candA-accepted` | `f7e637b9` | `8ae775ff` | 2026-11-29 02:49 | failure | 7/0 | 775 | 4538 | 4414 | false/skip+true | 39/0/0/8 | u26:20261122.9.1 / v22.23.5 / 1.62.1 |
| [46217567010](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46217567010) | 2* | `T1-candA-accepted` | `f7e637b9` | `8ae775ff` | 2026-11-29 04:13 | success | 6/1 | 1061 | 5443 | 5438 | false/skip | 81/0/0/0 | u26:20261122.9.1 / v22.23.5 / 1.62.1 |
| [46138318495](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46138318495) | 1 | `T1-runtime-accepted` | `8e52be5d` | `c960cb0c` | 2026-11-28 11:06 | success | 7/0 | 1577 | 6678 | 6543 | false/skip | 84/0/0/0 | u26:20261122.9.1 / v22.23.5 / 1.62.1 |
| [46000628519](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46000628519) | 1 | `H3-accepted` | `a2ca653d` | `3e190091` | 2026-11-27 12:40 | success | 7/0 | 1534 | 6855 | 6756 | true | 84/0/0/0 | u26:20261116.202.1\|u26:20261122.9.1 / v22.23.5 / 1.62.1 |
| [45977971404](https://github.com/5gmt/mind-forever-voyaging/actions/runs/45977971404) | 1 | `H2-accepted` | `68c7dcfb` | `5a953392` | 2026-11-27 09:57 | success | 5/0 | 1377 | 4553 | 4436 | false/skip | 73/0/0/0 | u26:20261116.202.1\|u26:20261116.88.1\|u26:20261122.9.1 / v22.23.5 / 1.62.1 |
| [45969606988](https://github.com/5gmt/mind-forever-voyaging/actions/runs/45969606988) | 1 | `H1-accepted` | `70fce777` | `fbb73604` | 2026-11-27 08:56 | success | 5/0 | 1147 | 4168 | 4040 | false/skip | 73/0/0/0 | u26:20261116.202.1\|u26:20261122.9.1 / v22.23.5 / 1.62.1 |
| [45964113449](https://github.com/5gmt/mind-forever-voyaging/actions/runs/45964113449) | 1 | `H1-fail` | `70fce777` | `fbb73604` | 2026-11-27 08:14 | failure | 5/0 | 1297 | 4651 | 4518 | false/skip | 72/1/0/0 | u26:20261116.202.1\|u26:20261122.9.1 / v22.23.5 / 1.62.1 |
| [44807419513](https://github.com/5gmt/mind-forever-voyaging/actions/runs/44807419513) | 1 | `PR119-accepted` | `5c49da31` | `7e325031` | 2026-11-20 20:00 | success | 5/0 | 1282 | 4628 | 4499 | false/skip | 73/0/0/0 | u26:20261116.202.1\|u26:20261116.88.1 / v22.23.5 / 1.62.1 |
| [42426358047](https://github.com/5gmt/mind-forever-voyaging/actions/runs/42426358047) | 1 | `F3-merge-push` | `7e325031` | `—` | 2026-11-07 23:41 | success | 5/0 | 1219 | 4070 | 3970 | false/skip | 73/0/0/0 | u24:20261101.360.1 / v22.23.4 / 1.62.1 |
| [42423334707](https://github.com/5gmt/mind-forever-voyaging/actions/runs/42423334707) | 1 | `F3-dispatch` | `8ee48a69` | `—` | 2026-11-07 23:01 | success | 5/0 | 1325 | 4263 | 4161 | true | 73/0/0/0 | u24:20261101.360.1 / v22.23.4 / 1.62.1 |
| [42398617202](https://github.com/5gmt/mind-forever-voyaging/actions/runs/42398617202) | 1 | `F3-pr` | `8ee48a69` | `—` | 2026-11-07 17:54 | success | 5/0 | 1309 | 4571 | 4467 | false/skip | 73/0/0/0 | u24:20261101.360.1 / v22.23.4 / 1.62.1 |
| [42353902587](https://github.com/5gmt/mind-forever-voyaging/actions/runs/42353902587) | 1 | `F3-3grp-pass` | `e10e692e` | `—` | 2026-11-07 08:04 | success | 3/0 | 2312 | 4014 | 3912 | false/skip | 72/0/0/0 | u24:20261101.360.1 / v22.23.4 / 1.62.1 |
| [42271260614](https://github.com/5gmt/mind-forever-voyaging/actions/runs/42271260614) | 1 | `PR115-3grp` | `e55b1ef2` | `—` | 2026-11-06 18:30 | success | 3/0 | 1087 | 2492 | 2407 | false/skip | 62/0/0/0 | u24:20261101.360.1 / v22.23.4 / 1.62.1 |
| [42248061774](https://github.com/5gmt/mind-forever-voyaging/actions/runs/42248061774) | 1 | `Pre115-1grp` | `22945dc7` | `—` | 2026-11-06 15:58 | success | 1/0 | 2943 | 2940 | 2855 | true | 62/0/0/0 | u24:20261101.360.1 / v22.23.4 / 1.62.1 |
| [41275168393](https://github.com/5gmt/mind-forever-voyaging/actions/runs/41275168393) | 1 | `C3-merge` | `06e6633f` | `—` | 2026-11-01 04:59 | success | 1/0 | 2373 | 2371 | 2269 | true | 62/0/0/0 | u24:20261025.353.1 / v22.23.4 / 1.62.1 |
| [40855375831](https://github.com/5gmt/mind-forever-voyaging/actions/runs/40855375831) | 1 | `P3-merge` | `b1ce5099` | `—` | 2026-10-29 10:10 | success | 1/0 | 1482 | 1480 | 1413 | true | 52/0/0/0 | u24:20261025.353.1 / v22.23.4 / 1.62.1 |

> `*` 印は failed-only rerun（`#47236892473` att 2: 4 群実実行・6 群引継ぎ、`#46217567010` att 2: 6 群実実行・1 群引継ぎ）。全 35 attempt の Playwright は `1.62.1`、Chromium は `151.0.7922.34 (v1234)` で不変（`#46598471418` は単一診断 workflow のため `verify` job 経由の PW バージョン出力行がなく `—` 表示だが、[transit-runtime-diagnostic.md](./transit-runtime-diagnostic.md) で同バージョンを確認済み）。

## Table B. 10 群時代（#135〜D1）の全実実行 browser job 工程分解（145 jobs）

failed-only 引継ぎ browser 6 job（`#47236892473` att 2）を除外し、実実行された全 browser job（単一診断 `#46598471418` 含む）の setup / npm ci / apt / Chromium DL / browser / pack / upload / teardown を記録する。

| Run ID | Att | Label | Group | 結果 | Cloud / Region | Image | Tier | setup (s) | npm ci (s) | apt (s) | DL (s) | browser (s) | pack (s) | upload (s) | post (s) | P/F/T/I |
|---:|:---:|---|---|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 47526170639 | 1 | `D1-pass` | `church` | success | Azure/westus3 | `20261129.15.1` | Az-Slow(>=57s) | 91.9 | 65 | 10.1 | 9.0 | 1201.6 | — | — | 0.4 | 10/0/0/0 |
| 47526170639 | 1 | `D1-pass` | `home-desktop` | success | Azure/westus3 | `20261129.15.1` | Az-Fast(<47s) | 72.7 | 38 | 22.2 | 6.0 | 1000.0 | — | — | 0.3 | 8/0/0/0 |
| 47526170639 | 1 | `D1-pass` | `transit-narrow` | success | Azure/westus | `20261129.15.1` | Az-Slow(>=57s) | 91.4 | 57 | 16.5 | 8.8 | 1128.7 | — | — | 0.4 | 3/0/0/0 |
| 47526170639 | 1 | `D1-pass` | `transit-desktop` | success | Azure/westus | `20261129.15.1` | Az-Mid(47-56s) | 83.2 | 52 | 10.9 | 7.7 | 850.7 | — | — | 0.3 | 6/0/0/0 |
| 47526170639 | 1 | `D1-pass` | `transit-desktop-actions` | success | Azure/centralus | `20261129.15.1` | Az-Mid(47-56s) | 80.7 | 53 | 12.0 | 7.6 | 790.7 | — | — | 0.3 | 2/0/0/0 |
| 47526170639 | 1 | `D1-pass` | `home-narrow` | success | Azure/centralus | `20261129.15.1` | Az-Fast(<47s) | 59.0 | 37 | 8.9 | 6.6 | 523.9 | — | — | 0.3 | 3/0/0/0 |
| 47526170639 | 1 | `D1-pass` | `power` | success | Azure/centralus | `20261129.15.1` | Az-Slow(>=57s) | 90.1 | 63 | 10.3 | 9.0 | 733.9 | — | — | 0.4 | 9/0/0/0 |
| 47526170639 | 1 | `D1-pass` | `cinema-desktop` | success | Azure/eastus | `20261129.15.1` | Az-Slow(>=57s) | 96.8 | 63 | 17.2 | 8.5 | 1074.4 | — | — | 0.4 | 7/0/0/0 |
| 47526170639 | 1 | `D1-pass` | `cinema-narrow` | success | Azure/westus3 | `20261129.15.1` | Az-Mid(47-56s) | 73.1 | 49 | 8.5 | 8.1 | 499.1 | — | — | 0.3 | 3/0/0/0 |
| 47526170639 | 1 | `D1-pass` | `remaining` | success | AWS/us-east-1 | `20261129.15.1` | AWS(40-47s) | 91.6 | 45 | 22.9 | 7.4 | 929.7 | — | — | 0.2 | 49/0/0/0 |
| 47521637432 | 1 | `D1-fail` | `cinema-narrow` | success | Azure/westus2 | `20261129.15.1` | Az-Mid(47-56s) | 80.6 | 54 | 10.6 | 8.0 | 496.4 | — | — | 0.3 | 3/0/0/0 |
| 47521637432 | 1 | `D1-fail` | `remaining` | success | Azure/eastus | `20261129.15.1` | Az-Slow(>=57s) | 92.6 | 65 | 10.5 | 8.6 | 1195.7 | — | — | 0.4 | 49/0/0/0 |
| 47521637432 | 1 | `D1-fail` | `cinema-desktop` | success | AWS/us-east-1 | `20261129.15.1` | AWS(40-47s) | 94.5 | 45 | 27.0 | 7.8 | 829.4 | — | — | 0.3 | 7/0/0/0 |
| 47521637432 | 1 | `D1-fail` | `power` | success | Azure/eastus2 | `20261129.15.1` | Az-Mid(47-56s) | 76.6 | 53 | 10.8 | 7.1 | 610.0 | — | — | 0.3 | 9/0/0/0 |
| 47521637432 | 1 | `D1-fail` | `home-desktop` | success | Azure/southcentralus | `20261129.15.1` | Az-Slow(>=57s) | 88.4 | 61 | 10.0 | 9.1 | 1368.5 | — | — | 0.4 | 8/0/0/0 |
| 47521637432 | 1 | `D1-fail` | `transit-desktop` | failure | Azure/eastus | `20261129.15.1` | Az-Slow(>=57s) | 88.2 | 62 | 9.4 | 8.6 | 1102.9 | — | — | 0.2 | 5/0/1/0 |
| 47521637432 | 1 | `D1-fail` | `transit-desktop-actions` | success | Azure/westus2 | `20261129.15.1` | Az-Slow(>=57s) | 90.0 | 63 | 10.0 | 8.8 | 932.7 | — | — | 0.4 | 2/0/0/0 |
| 47521637432 | 1 | `D1-fail` | `church` | success | Azure/centralus | `20261129.15.1` | Az-Fast(<47s) | 69.9 | 46 | 9.3 | 7.2 | 943.0 | — | — | 0.3 | 10/0/0/0 |
| 47521637432 | 1 | `D1-fail` | `home-narrow` | success | Azure/centralus | `20261129.15.1` | Az-Slow(>=57s) | 90.0 | 62 | 10.5 | 9.5 | 773.5 | — | — | 0.4 | 3/0/0/0 |
| 47521637432 | 1 | `D1-fail` | `transit-narrow` | success | Azure/eastus2 | `20261129.15.1` | Az-Mid(47-56s) | 79.2 | 52 | 12.0 | 7.2 | 883.1 | — | — | 0.3 | 3/0/0/0 |
| 47276092256 | 1 | `R4-accepted` | `home-narrow` | success | Azure/southcentralus | `20261129.15.1` | Az-Mid(47-56s) | 74.9 | 52 | 9.0 | 7.5 | 630.0 | 0.9 | 3.0 (1p) | 0.3 | 3/0/0/0 |
| 47276092256 | 1 | `R4-accepted` | `church` | success | Azure/southcentralus | `20261129.15.1` | Az-Mid(47-56s) | 76.1 | 51 | 9.7 | 7.3 | 995.0 | 2.9 | 3.2 (1p) | 0.3 | 10/0/0/0 |
| 47276092256 | 1 | `R4-accepted` | `cinema-narrow` | success | Azure/southcentralus | `20261129.15.1` | Az-Slow(>=57s) | 91.4 | 62 | 11.3 | 9.3 | 603.5 | 1.0 | 3.1 (1p) | 0.4 | 3/0/0/0 |
| 47276092256 | 1 | `R4-accepted` | `home-desktop` | success | Azure/westus2 | `20261129.15.1` | Az-Mid(47-56s) | 90.8 | 52 | 18.6 | 7.2 | 1183.0 | 4.0 | 4.9 (1p) | 0.3 | 8/0/0/0 |
| 47276092256 | 1 | `R4-accepted` | `transit-narrow` | success | Azure/eastus | `20261129.15.1` | Az-Mid(47-56s) | 75.0 | 52 | 9.2 | 7.2 | 931.0 | 1.2 | 2.2 (1p) | 0.3 | 3/0/0/0 |
| 47276092256 | 1 | `R4-accepted` | `remaining` | success | Azure/westus2 | `20261129.15.1` | Az-Mid(47-56s) | 77.7 | 51 | 9.6 | 8.1 | 966.7 | 1.5 | 4.2 (1p) | 0.3 | 49/0/0/0 |
| 47276092256 | 1 | `R4-accepted` | `transit-desktop-actions` | success | Azure/eastus2 | `20261122.9.1` | Az-Fast(<47s) | 63.5 | 41 | 9.6 | 6.4 | 691.2 | 2.0 | 2.1 (1p) | 0.3 | 2/0/0/0 |
| 47276092256 | 1 | `R4-accepted` | `cinema-desktop` | success | Azure/westcentralus | `20261129.15.1` | Az-Slow(>=57s) | 88.2 | 62 | 8.9 | 8.8 | 1066.1 | 4.4 | 4.4 (1p) | 0.4 | 7/0/0/0 |
| 47276092256 | 1 | `R4-accepted` | `transit-desktop` | success | Azure/centralus | `20261129.15.1` | Az-Fast(<47s) | 64.2 | 42 | 8.1 | 7.9 | 731.6 | 1.7 | 3.5 (1p) | 0.3 | 6/0/0/0 |
| 47276092256 | 1 | `R4-accepted` | `power` | success | Azure/eastus | `20261129.15.1` | Az-Slow(>=57s) | 89.3 | 63 | 9.3 | 8.4 | 723.7 | 2.4 | 2.3 (1p) | 0.4 | 9/0/0/0 |
| 47268705795 | 1 | `R4-apt-cancel` | `transit-desktop` | success | AWS/us-west-2 | `20261129.15.1` | AWS(40-47s) | 93.2 | 45 | 27.6 | 8.3 | 757.0 | 1.8 | 5.0 (1p) | 0.3 | 6/0/0/0 |
| 47268705795 | 1 | `R4-apt-cancel` | `transit-narrow` | success | Azure/southcentralus | `20261129.15.1` | Az-Fast(<47s) | 58.3 | 37 | 8.2 | 6.5 | 752.8 | 0.8 | 2.8 (1p) | 0.3 | 3/0/0/0 |
| 47268705795 | 1 | `R4-apt-cancel` | `transit-desktop-actions` | success | Azure/westus2 | `20261122.9.1` | Az-Mid(47-56s) | 75.8 | 51 | 9.8 | 7.3 | 778.1 | 2.4 | 4.2 (1p) | 0.3 | 2/0/0/0 |
| 47268705795 | 1 | `R4-apt-cancel` | `church` | success | Azure/southcentralus | `20261129.15.1` | Az-Fast(<47s) | 57.2 | 37 | 7.2 | 6.9 | 798.7 | 2.2 | 3.1 (1p) | 0.2 | 10/0/0/0 |
| 47268705795 | 1 | `R4-apt-cancel` | `remaining` | success | Azure/eastus | `20261129.15.1` | Az-Slow(>=57s) | 96.3 | 65 | 15.2 | 8.6 | 1192.2 | 1.9 | 2.1 (1p) | 0.4 | 49/0/0/0 |
| 47268705795 | 1 | `R4-apt-cancel` | `home-desktop` | success | Azure/eastus | `20261129.15.1` | Az-Mid(47-56s) | 84.0 | 52 | 12.4 | 7.2 | 1183.8 | 3.9 | 2.5 (1p) | 0.3 | 8/0/0/0 |
| 47268705795 | 1 | `R4-apt-cancel` | `cinema-narrow` | success | Azure/westus3 | `20261129.15.1` | Az-Fast(<47s) | 1390.3 | 37 | 1339.3 | 7.2 | 408.4 | 0.6 | 3.6 (1p) | 0.2 | 3/0/0/0 |
| 47268705795 | 1 | `R4-apt-cancel` | `power` | cancelled | Azure/westus3 | `20261129.15.1` | Az-Mid(47-56s) | 1477.7 | 56 | 1404.6 | 9.7 | 634.2 | — | — | 0.4 | 8/0/0/1 |
| 47268705795 | 1 | `R4-apt-cancel` | `cinema-desktop` | success | Azure/westcentralus | `20261129.15.1` | Az-Slow(>=57s) | 91.1 | 65 | 9.5 | 8.7 | 1067.7 | 4.5 | 4.9 (1p) | 0.4 | 7/0/0/0 |
| 47268705795 | 1 | `R4-apt-cancel` | `home-narrow` | success | Azure/eastus2 | `20261129.15.1` | Az-Mid(47-56s) | 75.1 | 51 | 9.5 | 7.4 | 629.1 | 0.9 | 2.1 (1p) | 0.3 | 3/0/0/0 |
| 47236892473 | 1 | `R4-fail-rerun` | `church` | success | Azure/eastus2 | `20261129.15.1` | Az-Mid(47-56s) | 103.4 | 53 | 10.0 | 30.5 | 1032.9 | 2.9 | 2.4 (1p) | 0.3 | 10/0/0/0 |
| 47236892473 | 1 | `R4-fail-rerun` | `transit-desktop-actions` | failure | Azure/westus2 | `20261129.15.1` | Az-Mid(47-56s) | 83.3 | 53 | 13.9 | 7.3 | 847.5 | 22.9 | 23.4 (6p) | 0.2 | 1/1/0/0 |
| 47236892473 | 1 | `R4-fail-rerun` | `home-desktop` | success | Azure/southcentralus | `20261129.15.1` | Az-Fast(<47s) | 60.9 | 37 | 7.5 | 6.6 | 971.8 | 3.0 | 3.6 (1p) | 0.2 | 8/0/0/0 |
| 47236892473 | 1 | `R4-fail-rerun` | `cinema-narrow` | success | AWS/us-west-2 | `20261129.15.1` | AWS(40-47s) | 93.8 | 42 | 25.5 | 8.0 | 468.1 | 0.7 | 4.7 (1p) | 0.2 | 3/0/0/0 |
| 47236892473 | 1 | `R4-fail-rerun` | `remaining` | failure | Azure/eastus | `20261129.15.1` | Az-Mid(47-56s) | 119.5 | 54 | 23.5 | 29.5 | 949.5 | 2.0 | 3.6 (2p) | 0.2 | 48/1/0/0 |
| 47236892473 | 1 | `R4-fail-rerun` | `transit-narrow` | failure | AWS/us-east-1 | `20261129.15.1` | AWS(40-47s) | 110.2 | 43 | 24.3 | 29.7 | 852.9 | 2.8 | 3.6 (2p) | 0.1 | 2/1/0/0 |
| 47236892473 | 1 | `R4-fail-rerun` | `home-narrow` | success | Azure/eastus2 | `20261129.15.1` | Az-Mid(47-56s) | 104.6 | 52 | 15.1 | 30.3 | 650.6 | 0.9 | 2.0 (1p) | 0.3 | 3/0/0/0 |
| 47236892473 | 1 | `R4-fail-rerun` | `power` | success | Azure/westcentralus | `20261129.15.1` | Az-Slow(>=57s) | 90.8 | 63 | 9.8 | 9.2 | 737.4 | 2.4 | 3.7 (1p) | 0.4 | 9/0/0/0 |
| 47236892473 | 1 | `R4-fail-rerun` | `cinema-desktop` | success | AWS/us-east-1 | `20261129.15.1` | AWS(40-47s) | 111.8 | 43 | 20.4 | 30.6 | 819.4 | 3.4 | 2.7 (1p) | 0.3 | 7/0/0/0 |
| 47236892473 | 1 | `R4-fail-rerun` | `transit-desktop` | failure | Azure/westus3 | `20261122.9.1` | Az-Fast(<47s) | 764.0 | 38 | 712.1 | 7.6 | 764.2 | 29.7 | 30.1 (9p) | 0.2 | 4/2/0/0 |
| 47236892473 | 2 | `R4-fail-rerun` | `remaining` | success | Azure/eastus2 | `20261122.9.1` | Az-Mid(47-56s) | 105.2 | 51 | 17.3 | 30.4 | 972.1 | 1.5 | 2.1 (1p) | 0.3 | 49/0/0/0 |
| 47236892473 | 2 | `R4-fail-rerun` | `transit-desktop-actions` | failure | Azure/eastus2 | `20261122.9.1` | Az-Mid(47-56s) | 85.5 | 53 | 13.6 | 7.4 | 843.5 | 23.5 | 12.4 (6p) | 0.2 | 1/1/0/0 |
| 47236892473 | 2 | `R4-fail-rerun` | `transit-narrow` | success | Azure/eastus | `20261122.9.1` | Az-Slow(>=57s) | 112.0 | 64 | 9.7 | 30.4 | 1079.7 | 1.5 | 2.0 (1p) | 0.4 | 3/0/0/0 |
| 47236892473 | 2 | `R4-fail-rerun` | `transit-desktop` | failure | Azure/westus2 | `20261129.15.1` | Az-Mid(47-56s) | 78.1 | 53 | 9.8 | 8.1 | 918.8 | 22.1 | 21.9 (6p) | 0.2 | 5/1/0/0 |
| 47091690455 | 1 | `R4-image-hold` | `church` | success | AWS/us-west-2 | `20261122.9.1` | AWS(40-47s) | 99.3 | 41 | 31.4 | 8.2 | 912.9 | 2.7 | 5.6 (1p) | 0.3 | 10/0/0/0 |
| 47091690455 | 1 | `R4-image-hold` | `transit-narrow` | success | Azure/centralus | `20261122.9.1` | Az-Mid(47-56s) | 91.5 | 51 | 23.4 | 8.8 | 945.5 | 1.3 | 3.0 (1p) | 0.4 | 3/0/0/0 |
| 47091690455 | 1 | `R4-image-hold` | `cinema-desktop` | success | Azure/westus | `20261129.15.1` | Az-Slow(>=57s) | 93.5 | 64 | 11.9 | 9.1 | 1090.7 | 4.3 | 5.1 (1p) | 0.4 | 7/0/0/0 |
| 47091690455 | 1 | `R4-image-hold` | `home-desktop` | success | Azure/eastus2 | `20261129.15.1` | Az-Slow(>=57s) | 101.6 | 64 | 17.1 | 9.0 | 1419.8 | 4.9 | 3.1 (1p) | 0.4 | 8/0/0/0 |
| 47091690455 | 1 | `R4-image-hold` | `power` | success | Azure/westus | `20261129.15.1` | Az-Slow(>=57s) | 102.2 | 63 | 11.7 | 9.1 | 728.3 | 2.4 | 4.7 (1p) | 0.4 | 9/0/0/0 |
| 47091690455 | 1 | `R4-image-hold` | `remaining` | success | Azure/northcentralus | `20261122.9.1` | Az-Mid(47-56s) | 76.1 | 51 | 9.5 | 9.1 | 957.8 | 1.5 | 2.5 (1p) | 0.3 | 49/0/0/0 |
| 47091690455 | 1 | `R4-image-hold` | `home-narrow` | success | Azure/westus | `20261129.15.1` | Az-Slow(>=57s) | 91.5 | 63 | 9.9 | 9.0 | 757.0 | 1.3 | 4.2 (1p) | 0.4 | 3/0/0/0 |
| 47091690455 | 1 | `R4-image-hold` | `transit-desktop-actions` | success | Azure/eastus | `20261129.15.1` | Az-Slow(>=57s) | 88.8 | 63 | 9.3 | 8.6 | 931.3 | 3.0 | 2.5 (1p) | 0.4 | 2/0/0/0 |
| 47091690455 | 1 | `R4-image-hold` | `cinema-narrow` | success | Azure/northcentralus | `20261122.9.1` | Az-Fast(<47s) | 67.2 | 43 | 9.2 | 7.8 | 460.5 | 0.7 | 2.7 (1p) | 0.3 | 3/0/0/0 |
| 47091690455 | 1 | `R4-image-hold` | `transit-desktop` | success | AWS/us-west-2 | `20261129.15.1` | AWS(40-47s) | 102.1 | 44 | 33.4 | 8.1 | 761.8 | 1.8 | 5.1 (1p) | 0.3 | 6/0/0/0 |
| 47083370633 | 1 | `R4-fail-1` | `church` | success | Azure/westus2 | `20261129.15.1` | Az-Fast(<47s) | 72.4 | 40 | 15.2 | 7.3 | 876.4 | 2.4 | 4.5 (1p) | 0.3 | 10/0/0/0 |
| 47083370633 | 1 | `R4-fail-1` | `home-narrow` | success | Azure/centralus | `20261129.15.1` | Az-Fast(<47s) | 62.9 | 40 | 9.6 | 6.9 | 567.1 | 0.8 | 3.2 (1p) | 0.3 | 3/0/0/0 |
| 47083370633 | 1 | `R4-fail-1` | `transit-narrow` | success | Azure/eastus3 | `20261129.15.1` | Az-Slow(>=57s) | 92.7 | 61 | 15.2 | 9.2 | 1065.8 | 1.4 | 2.3 (1p) | 0.3 | 3/0/0/0 |
| 47083370633 | 1 | `R4-fail-1` | `transit-desktop` | success | Azure/westus2 | `20261122.9.1` | Az-Mid(47-56s) | 82.7 | 51 | 15.4 | 7.9 | 820.8 | 1.9 | 4.2 (1p) | 0.3 | 6/0/0/0 |
| 47083370633 | 1 | `R4-fail-1` | `cinema-narrow` | success | Azure/westus2 | `20261122.9.1` | Az-Mid(47-56s) | 77.4 | 51 | 10.3 | 7.9 | 505.4 | 0.8 | 4.3 (1p) | 0.3 | 3/0/0/0 |
| 47083370633 | 1 | `R4-fail-1` | `cinema-desktop` | success | Azure/centralus | `20261122.9.1` | Az-Slow(>=57s) | 84.2 | 58 | 9.6 | 9.3 | 1005.8 | 4.4 | 3.9 (1p) | 0.3 | 7/0/0/0 |
| 47083370633 | 1 | `R4-fail-1` | `transit-desktop-actions` | success | Azure/southcentralus | `20261122.9.1` | Az-Fast(<47s) | 66.7 | 39 | 14.4 | 6.6 | 676.9 | 2.0 | 3.1 (1p) | 0.3 | 2/0/0/0 |
| 47083370633 | 1 | `R4-fail-1` | `remaining` | failure | Azure/westus3 | `20261122.9.1` | Az-Fast(<47s) | 63.8 | 41 | 9.1 | 6.5 | 819.8 | 2.3 | 6.7 (2p) | 0.2 | 45/4/0/0 |
| 47083370633 | 1 | `R4-fail-1` | `power` | success | Azure/eastus | `20261122.9.1` | Az-Slow(>=57s) | 91.9 | 64 | 10.3 | 8.8 | 745.2 | 2.4 | 2.3 (1p) | 0.4 | 9/0/0/0 |
| 47083370633 | 1 | `R4-fail-1` | `home-desktop` | success | Azure/centralus | `20261129.15.1` | Az-Fast(<47s) | 77.9 | 41 | 21.7 | 7.7 | 992.8 | 3.3 | 3.4 (1p) | 0.3 | 8/0/0/0 |
| 46840393955 | 1 | `R3-accepted` | `cinema-desktop` | success | Azure/centralus | `20261122.9.1` | Az-Mid(47-56s) | 98.6 | 47 | 31.4 | 8.4 | 818.4 | — | — | 0.3 | 7/0/0/0 |
| 46840393955 | 1 | `R3-accepted` | `cinema-narrow` | success | Azure/eastus2 | `20261122.9.1` | Az-Mid(47-56s) | 75.3 | 50 | 10.4 | 7.1 | 464.3 | — | — | 0.3 | 3/0/0/0 |
| 46840393955 | 1 | `R3-accepted` | `home-narrow` | success | Azure/eastus | `20261122.9.1` | Az-Mid(47-56s) | 76.4 | 54 | 8.5 | 7.2 | 682.0 | — | — | 0.3 | 3/0/0/0 |
| 46840393955 | 1 | `R3-accepted` | `power` | success | AWS/us-west-2 | `20261122.9.1` | AWS(40-47s) | 211.8 | 42 | 144.8 | 8.2 | 555.3 | — | — | 0.3 | 9/0/0/0 |
| 46840393955 | 1 | `R3-accepted` | `transit-narrow` | success | Azure/eastus2 | `20261129.15.1` | Az-Slow(>=57s) | 109.1 | 64 | 21.0 | 8.8 | 960.6 | — | — | 0.4 | 3/0/0/0 |
| 46840393955 | 1 | `R3-accepted` | `transit-desktop` | success | Azure/centralus | `20261122.9.1` | Az-Mid(47-56s) | 85.7 | 51 | 20.3 | 7.7 | 707.2 | — | — | 0.3 | 6/0/0/0 |
| 46840393955 | 1 | `R3-accepted` | `remaining` | success | Azure/westus2 | `20261122.9.1` | Az-Mid(47-56s) | 82.4 | 54 | 12.8 | 8.5 | 915.9 | — | — | 0.3 | 46/0/0/0 |
| 46840393955 | 1 | `R3-accepted` | `church` | success | Azure/eastus2 | `20261122.9.1` | Az-Mid(47-56s) | 76.3 | 51 | 9.9 | 7.3 | 951.1 | — | — | 0.3 | 10/0/0/0 |
| 46840393955 | 1 | `R3-accepted` | `home-desktop` | success | Azure/westus2 | `20261122.9.1` | Az-Mid(47-56s) | 77.9 | 51 | 10.4 | 8.3 | 1175.2 | — | — | 0.3 | 8/0/0/0 |
| 46840393955 | 1 | `R3-accepted` | `transit-desktop-actions` | success | Azure/southcentralus | `20261122.9.1` | Az-Slow(>=57s) | 98.5 | 65 | 15.5 | 8.7 | 870.1 | — | — | 0.5 | 2/0/0/0 |
| 46833132509 | 1 | `R2-accepted` | `home-desktop` | success | Azure/westus2 | `20261122.9.1` | Az-Slow(>=57s) | 89.2 | 62 | 9.1 | 9.8 | 1331.5 | — | — | 0.4 | 8/0/0/0 |
| 46833132509 | 1 | `R2-accepted` | `remaining` | success | Azure/centralus | `20261122.9.1` | Az-Slow(>=57s) | 92.9 | 63 | 12.9 | 8.9 | 1051.9 | — | — | 0.4 | 46/0/0/0 |
| 46833132509 | 1 | `R2-accepted` | `transit-desktop-actions` | success | Azure/westus | `20261122.9.1` | Az-Slow(>=57s) | 198.8 | 64 | 115.6 | 9.7 | 853.3 | — | — | 0.4 | 2/0/0/0 |
| 46833132509 | 1 | `R2-accepted` | `cinema-narrow` | success | Azure/eastus2 | `20261129.15.1` | Az-Slow(>=57s) | 104.2 | 64 | 16.8 | 8.9 | 567.3 | — | — | 0.4 | 3/0/0/0 |
| 46833132509 | 1 | `R2-accepted` | `transit-narrow` | success | Azure/northcentralus | `20261122.9.1` | Az-Slow(>=57s) | 92.2 | 64 | 10.1 | 9.3 | 1003.3 | — | — | 0.4 | 3/0/0/0 |
| 46833132509 | 1 | `R2-accepted` | `home-narrow` | success | Azure/centralus | `20261122.9.1` | Az-Mid(47-56s) | 85.6 | 47 | 18.5 | 8.6 | 652.4 | — | — | 0.3 | 3/0/0/0 |
| 46833132509 | 1 | `R2-accepted` | `church` | success | Azure/eastus2 | `20261122.9.1` | Az-Mid(47-56s) | 85.0 | 52 | 14.3 | 7.1 | 992.1 | — | — | 0.4 | 10/0/0/0 |
| 46833132509 | 1 | `R2-accepted` | `transit-desktop` | success | Azure/centralus | `20261122.9.1` | Az-Fast(<47s) | 80.4 | 41 | 25.0 | 7.3 | 627.3 | — | — | 0.3 | 6/0/0/0 |
| 46833132509 | 1 | `R2-accepted` | `power` | success | Azure/centralus | `20261122.9.1` | Az-Fast(<47s) | 79.6 | 41 | 24.8 | 7.2 | 540.3 | — | — | 0.3 | 9/0/0/0 |
| 46833132509 | 1 | `R2-accepted` | `cinema-desktop` | success | Azure/eastus | `20261122.9.1` | Az-Mid(47-56s) | 75.6 | 52 | 8.6 | 7.3 | 867.3 | — | — | 0.3 | 7/0/0/0 |
| 46819762823 | 1 | `R2-fail` | `transit-narrow` | success | Azure/eastus | `20261122.9.1` | Az-Slow(>=57s) | 91.3 | 64 | 9.7 | 9.3 | 983.0 | — | — | 0.4 | 3/0/0/0 |
| 46819762823 | 1 | `R2-fail` | `church` | failure | Azure/centralus | `20261122.9.1` | Az-Fast(<47s) | 56.3 | 36 | 7.2 | 6.6 | 771.5 | — | — | 0.2 | 7/3/0/0 |
| 46819762823 | 1 | `R2-fail` | `transit-desktop` | failure | Azure/eastus | `20261122.9.1` | Az-Slow(>=57s) | 89.7 | 64 | 9.0 | 8.7 | 895.5 | — | — | 0.3 | 5/1/0/0 |
| 46819762823 | 1 | `R2-fail` | `cinema-desktop` | failure | Azure/centralus | `20261129.15.1` | Az-Fast(<47s) | 60.4 | 39 | 6.6 | 8.1 | 761.1 | — | — | 0.2 | 5/2/0/0 |
| 46819762823 | 1 | `R2-fail` | `home-desktop` | failure | Azure/westus3 | `20261129.15.1` | Az-Mid(47-56s) | 81.9 | 56 | 8.0 | 8.1 | 1349.0 | — | — | 0.2 | 7/1/0/0 |
| 46819762823 | 1 | `R2-fail` | `transit-desktop-actions` | success | Azure/westus2 | `20261122.9.1` | Az-Mid(47-56s) | 74.3 | 51 | 8.2 | 8.4 | 664.2 | — | — | 0.3 | 2/0/0/0 |
| 46819762823 | 1 | `R2-fail` | `home-narrow` | success | Azure/westus2 | `20261122.9.1` | Az-Fast(<47s) | 61.5 | 40 | 7.7 | 7.1 | 555.5 | — | — | 0.3 | 3/0/0/0 |
| 46819762823 | 1 | `R2-fail` | `power` | failure | Azure/westus2 | `20261122.9.1` | Az-Slow(>=57s) | 99.9 | 62 | 17.1 | 9.2 | 731.9 | — | — | 0.2 | 7/2/0/0 |
| 46819762823 | 1 | `R2-fail` | `cinema-narrow` | success | Azure/eastus2 | `20261122.9.1` | Az-Mid(47-56s) | 75.1 | 51 | 9.5 | 7.1 | 468.0 | — | — | 0.3 | 3/0/0/0 |
| 46819762823 | 1 | `R2-fail` | `remaining` | failure | Azure/eastus | `20261122.9.1` | Az-Slow(>=57s) | 89.4 | 63 | 9.6 | 8.7 | 1072.6 | — | — | 0.3 | 45/1/0/0 |
| 46787586194 | 1 | `R1-accepted` | `home-narrow` | success | Azure/centralus | `20261122.9.1` | Az-Slow(>=57s) | 85.6 | 57 | 10.7 | 9.6 | 714.8 | — | — | 0.3 | 3/0/0/0 |
| 46787586194 | 1 | `R1-accepted` | `remaining` | success | Azure/westus | `20261129.15.1` | Az-Mid(47-56s) | 82.4 | 52 | 9.7 | 8.3 | 862.2 | — | — | 0.3 | 44/0/0/0 |
| 46787586194 | 1 | `R1-accepted` | `home-desktop` | success | Azure/centralus | `20261122.9.1` | Az-Mid(47-56s) | 77.2 | 51 | 10.5 | 7.7 | 1105.0 | — | — | 0.3 | 8/0/0/0 |
| 46787586194 | 1 | `R1-accepted` | `cinema-desktop` | success | Azure/westus2 | `20261122.9.1` | Az-Mid(47-56s) | 85.3 | 53 | 14.7 | 8.1 | 868.9 | — | — | 0.3 | 7/0/0/0 |
| 46787586194 | 1 | `R1-accepted` | `power` | success | Azure/eastus2 | `20261122.9.1` | Az-Slow(>=57s) | 82.5 | 57 | 8.6 | 8.6 | 674.2 | — | — | 0.3 | 9/0/0/0 |
| 46787586194 | 1 | `R1-accepted` | `church` | success | Azure/eastus2 | `20261122.9.1` | Az-Mid(47-56s) | 76.3 | 52 | 8.6 | 7.4 | 941.6 | — | — | 0.3 | 10/0/0/0 |
| 46787586194 | 1 | `R1-accepted` | `cinema-narrow` | success | Azure/centralus | `20261122.9.1` | Az-Mid(47-56s) | 75.5 | 49 | 9.3 | 8.8 | 489.5 | — | — | 0.3 | 3/0/0/0 |
| 46787586194 | 1 | `R1-accepted` | `transit-desktop` | success | Azure/centralus | `20261122.9.1` | Az-Mid(47-56s) | 72.0 | 48 | 7.7 | 8.9 | 697.8 | — | — | 0.3 | 6/0/0/0 |
| 46787586194 | 1 | `R1-accepted` | `transit-desktop-actions` | success | Azure/westus3 | `20261122.9.1` | Az-Mid(47-56s) | 80.3 | 52 | 9.3 | 7.8 | 713.8 | — | — | 0.3 | 2/0/0/0 |
| 46787586194 | 1 | `R1-accepted` | `transit-narrow` | success | Azure/westus | `20261122.9.1` | Az-Mid(47-56s) | 86.8 | 52 | 17.8 | 8.2 | 816.8 | — | — | 0.3 | 3/0/0/0 |
| 46606624596 | 1 | `PR135-accepted` | `transit-desktop-actions` | success | Azure/eastus | `20261122.9.1` | Az-Mid(47-56s) | 76.3 | 52 | 8.9 | 7.2 | 700.3 | 2.3 | 2.4 (1p) | 0.3 | 2/0/0/0 |
| 46606624596 | 1 | `PR135-accepted` | `transit-narrow` | success | Azure/eastus2 | `20261122.9.1` | Az-Mid(47-56s) | 79.2 | 53 | 11.5 | 7.1 | 811.2 | 1.0 | 2.2 (1p) | 0.3 | 3/0/0/0 |
| 46606624596 | 1 | `PR135-accepted` | `home-narrow` | success | Azure/centralus | `20261122.9.1` | Az-Slow(>=57s) | 105.4 | 62 | 20.0 | 11.2 | 729.7 | 1.1 | 3.5 (1p) | 0.4 | 3/0/0/0 |
| 46606624596 | 1 | `PR135-accepted` | `church` | success | Azure/eastus2 | `20261122.9.1` | Az-Mid(47-56s) | 81.6 | 52 | 15.7 | 7.2 | 953.3 | 2.9 | 2.5 (1p) | 0.3 | 10/0/0/0 |
| 46606624596 | 1 | `PR135-accepted` | `remaining` | success | Azure/northcentralus | `20261122.9.1` | Az-Slow(>=57s) | 94.3 | 64 | 12.5 | 9.1 | 1029.4 | 1.8 | 2.7 (1p) | 0.4 | 44/0/0/0 |
| 46606624596 | 1 | `PR135-accepted` | `cinema-narrow` | success | AWS/us-west-2 | `20261122.9.1` | AWS(40-47s) | 100.3 | 41 | 32.6 | 8.5 | 456.8 | 0.7 | 4.8 (1p) | 0.3 | 3/0/0/0 |
| 46606624596 | 1 | `PR135-accepted` | `transit-desktop` | success | Azure/westus3 | `20261122.9.1` | Az-Fast(<47s) | 60.7 | 40 | 7.3 | 6.7 | 582.0 | 1.4 | 3.8 (1p) | 0.3 | 6/0/0/0 |
| 46606624596 | 1 | `PR135-accepted` | `home-desktop` | success | Azure/eastus2 | `20261122.9.1` | Az-Mid(47-56s) | 81.1 | 54 | 12.7 | 7.1 | 1182.1 | 3.9 | 2.7 (1p) | 0.3 | 8/0/0/0 |
| 46606624596 | 1 | `PR135-accepted` | `power` | success | Azure/northcentralus | `20261122.9.1` | Az-Slow(>=57s) | 100.1 | 66 | 12.6 | 8.8 | 716.1 | 2.4 | 3.0 (1p) | 0.4 | 9/0/0/0 |
| 46606624596 | 1 | `PR135-accepted` | `cinema-desktop` | success | Azure/westus2 | `20261122.9.1` | Az-Mid(47-56s) | 84.1 | 52 | 10.2 | 7.8 | 871.1 | 3.5 | 5.2 (1p) | 0.3 | 7/0/0/0 |
| 46598471418 | 1 | `PR135-transit-diag` | `transit-runtime-diagnostic` | success | Azure/westus2 | `20261122.9.1` | Az-Mid(47-56s) | — | 53 | 11.5 | 8.0 | — | — | — | 0.3 | 1/0/0/0 |
| 46394252788 | 1 | `PR135-fail-2` | `remaining` | success | Azure/southcentralus | `20261122.9.1` | Az-Mid(47-56s) | 76.3 | 52 | 9.5 | 7.3 | 863.3 | 1.4 | 3.1 (1p) | 0.3 | 44/0/0/0 |
| 46394252788 | 1 | `PR135-fail-2` | `transit-desktop` | failure | Azure/westus3 | `20261122.9.1` | Az-Mid(47-56s) | 81.4 | 56 | 8.0 | 8.5 | 1066.9 | 19.7 | 16.7 (5p) | 0.2 | 5/0/1/0 |
| 46394252788 | 1 | `PR135-fail-2` | `cinema-narrow` | success | AWS/us-west-2 | `20261122.9.1` | AWS(40-47s) | 90.5 | 43 | 25.5 | 8.2 | 468.7 | 0.7 | 4.8 (1p) | 0.3 | 3/0/0/0 |
| 46394252788 | 1 | `PR135-fail-2` | `transit-desktop-actions` | success | AWS/us-east-1 | `20261122.9.1` | AWS(40-47s) | 84.3 | 44 | 20.7 | 7.4 | 734.8 | 2.6 | 2.8 (1p) | 0.3 | 2/0/0/0 |
| 46394252788 | 1 | `PR135-fail-2` | `home-narrow` | success | Azure/northcentralus | `20261122.9.1` | Az-Slow(>=57s) | 93.6 | 62 | 14.2 | 9.4 | 753.1 | 1.2 | 2.7 (1p) | 0.3 | 3/0/0/0 |
| 46394252788 | 1 | `PR135-fail-2` | `cinema-desktop` | success | Azure/westus3 | `20261122.9.1` | Az-Mid(47-56s) | 79.2 | 54 | 9.9 | 7.1 | 865.5 | 3.5 | 4.4 (1p) | 0.3 | 7/0/0/0 |
| 46394252788 | 1 | `PR135-fail-2` | `church` | success | Azure/northcentralus | `20261122.9.1` | Az-Slow(>=57s) | 92.2 | 65 | 9.9 | 9.2 | 1163.5 | 3.7 | 3.4 (1p) | 0.4 | 10/0/0/0 |
| 46394252788 | 1 | `PR135-fail-2` | `transit-narrow` | success | Azure/southcentralus | `20261122.9.1` | Az-Slow(>=57s) | 89.3 | 64 | 9.1 | 8.7 | 1103.6 | 1.4 | 3.1 (1p) | 0.4 | 3/0/0/0 |
| 46394252788 | 1 | `PR135-fail-2` | `power` | success | Azure/westus3 | `20261122.9.1` | Az-Fast(<47s) | 58.1 | 38 | 6.9 | 6.7 | 497.0 | 1.5 | 3.8 (1p) | 0.3 | 9/0/0/0 |
| 46394252788 | 1 | `PR135-fail-2` | `home-desktop` | success | AWS/us-west-2 | `20261122.9.1` | AWS(40-47s) | 88.4 | 43 | 19.3 | 8.4 | 1052.5 | 3.7 | 5.9 (1p) | 0.3 | 8/0/0/0 |
| 46352149210 | 1 | `PR135-fail-1` | `power` | success | Azure/westus3 | `20261122.9.1` | Az-Fast(<47s) | 62.3 | 38 | 8.3 | 9.7 | 488.6 | 1.5 | 3.5 (1p) | 0.2 | 9/0/0/0 |
| 46352149210 | 1 | `PR135-fail-1` | `home-desktop` | success | Azure/westus3 | `20261122.9.1` | Az-Fast(<47s) | 61.0 | 40 | 6.7 | 7.2 | 990.0 | 3.2 | 3.8 (1p) | 0.3 | 8/0/0/0 |
| 46352149210 | 1 | `PR135-fail-1` | `cinema-narrow` | success | Azure/centralus | `20261122.9.1` | Az-Mid(47-56s) | 81.7 | 49 | 16.4 | 8.8 | 499.9 | 0.8 | 2.9 (1p) | 0.3 | 3/0/0/0 |
| 46352149210 | 1 | `PR135-fail-1` | `home-narrow` | success | Azure/westus3 | `20261122.9.1` | Az-Mid(47-56s) | 77.6 | 53 | 9.0 | 7.7 | 652.0 | 0.9 | 3.3 (1p) | 0.3 | 3/0/0/0 |
| 46352149210 | 1 | `PR135-fail-1` | `transit-desktop-actions` | failure | Azure/eastus | `20261122.9.1` | Az-Slow(>=57s) | 95.3 | 64 | 14.0 | 9.0 | 1102.5 | 19.5 | 7.8 (4p) | 0.2 | 1/0/1/0 |
| 46352149210 | 1 | `PR135-fail-1` | `remaining` | success | AWS/us-west-2 | `20261122.9.1` | AWS(40-47s) | 95.0 | 44 | 25.3 | 8.0 | 838.5 | 1.3 | 5.0 (1p) | 0.3 | 44/0/0/0 |
| 46352149210 | 1 | `PR135-fail-1` | `cinema-desktop` | success | Azure/westus3 | `20261122.9.1` | Az-Mid(47-56s) | 87.7 | 51 | 15.3 | 7.6 | 839.2 | 3.5 | 4.1 (1p) | 0.3 | 7/0/0/0 |
| 46352149210 | 1 | `PR135-fail-1` | `transit-narrow` | success | AWS/us-west-2 | `20261122.9.1` | AWS(40-47s) | 85.1 | 42 | 21.1 | 8.1 | 866.8 | 0.9 | 4.6 (1p) | 0.3 | 3/0/0/0 |
| 46352149210 | 1 | `PR135-fail-1` | `transit-desktop` | success | AWS/us-west-2 | `20261122.9.1` | AWS(40-47s) | 97.6 | 44 | 30.9 | 8.1 | 752.1 | 1.9 | 4.8 (1p) | 0.3 | 6/0/0/0 |
| 46352149210 | 1 | `PR135-fail-1` | `church` | success | Azure/eastus2 | `20261122.9.1` | Az-Mid(47-56s) | 75.7 | 51 | 9.5 | 7.0 | 979.3 | 2.9 | 2.2 (1p) | 0.3 | 10/0/0/0 |

## Table C. 全失敗・タイムアウト・打切りケースおよび `apt >= 100s` 異常一覧

### C-1. 個別テスト失敗・タイムアウト全件（27 件 / 2,812 実行）

| Run ID | Att | Label | Group | `npm ci` (Tier) | Status | Printed | Delta (s) | Timeout 設定 | 分類 (`failure_category`) | 添付数 | ケース名 |
|---:|:---:|---|---|---|---|---|---:|---:|---|---:|---|
| 47521637432 | 1 | `D1-fail` | `transit-desktop` | 62s (Az-Slow(>=57s)) | `timedOut` | `9.8m` | 619.4 | 540s | `case_timeout_540000ms+teardown_30000ms` | 264 | guided records a complete Brownline ride (desktop) |
| 47236892473 | 1 | `R4-fail-rerun` | `transit-desktop-actions` | 53s (Az-Mid(47-56s)) | `failed` | `7.6m` | 484.2 | 540s | `assertion_visibility_or_poll+teardown_30000ms` | 240 | actions records a complete Brownline ride (desktop) |
| 47236892473 | 1 | `R4-fail-rerun` | `remaining` | 54s (Az-Mid(47-56s)) | `failed` | `13.6s` | 14.6 | 120s | `assertion_failure` | 6 | first-review phase and recovery fallback |
| 47236892473 | 1 | `R4-fail-rerun` | `transit-narrow` | 43s (AWS(40-47s)) | `failed` | `3.4m` | 209.2 | 540s | `assertion_failure` | 140 | classic records a complete Brownline ride (narrow) |
| 47236892473 | 1 | `R4-fail-rerun` | `transit-desktop` | 38s (Az-Fast(<47s)) | `failed` | `4.0m` | 256.3 | 540s | `assertion_visibility_or_poll` | 146 | classic records a complete Brownline ride (desktop) |
| 47236892473 | 1 | `R4-fail-rerun` | `transit-desktop` | 38s (Az-Fast(<47s)) | `failed` | `6.5m` | 417.2 | 540s | `assertion_visibility_or_poll` | 242 | guided records a complete Brownline ride (desktop) |
| 47236892473 | 2 | `R4-fail-rerun` | `transit-desktop-actions` | 53s (Az-Mid(47-56s)) | `failed` | `7.5m` | 479.1 | 540s | `assertion_visibility_or_poll+teardown_30000ms` | 240 | actions records a complete Brownline ride (desktop) |
| 47236892473 | 2 | `R4-fail-rerun` | `transit-desktop` | 53s (Az-Mid(47-56s)) | `failed` | `8.0m` | 512.6 | 540s | `assertion_visibility_or_poll+teardown_30000ms` | 240 | guided records a complete Brownline ride (desktop) |
| 47083370633 | 1 | `R4-fail-1` | `remaining` | 41s (Az-Fast(<47s)) | `failed` | `9.7s` | 10.3 | 120s | `assertion_failure` | 3 | guided completes the localized Simulation Mode and Courthouse-to-Newspaper fieldwork (desktop) |
| 47083370633 | 1 | `R4-fail-1` | `remaining` | 41s (Az-Fast(<47s)) | `failed` | `11.8s` | 13.8 | 120s | `assertion_failure` | 3 | actions completes the localized Simulation Mode and Courthouse-to-Newspaper fieldwork (desktop) |
| 47083370633 | 1 | `R4-fail-1` | `remaining` | 41s (Az-Fast(<47s)) | `failed` | `9.0s` | 9.3 | 120s | `assertion_failure` | 3 | guided completes the localized Simulation Mode and Courthouse-to-Newspaper fieldwork (narrow) |
| 47083370633 | 1 | `R4-fail-1` | `remaining` | 41s (Az-Fast(<47s)) | `failed` | `11.1s` | 11.8 | 120s | `assertion_failure` | 3 | actions completes the localized Simulation Mode and Courthouse-to-Newspaper fieldwork (narrow) |
| 46819762823 | 1 | `R2-fail` | `church` | 36s (Az-Fast(<47s)) | `failed` | `16.2s` | 17.4 | 120s | `assertion_failure` | 3 | guards church history with controlled observations |
| 46819762823 | 1 | `R2-fail` | `church` | 36s (Az-Fast(<47s)) | `failed` | `18.0s` | 19.2 | 120s | `assertion_failure` | 3 | guards church input-scope with controlled observations |
| 46819762823 | 1 | `R2-fail` | `church` | 36s (Az-Fast(<47s)) | `failed` | `13.0s` | 13.9 | 120s | `assertion_failure` | 3 | guards church recording with controlled observations |
| 46819762823 | 1 | `R2-fail` | `transit-desktop` | 64s (Az-Slow(>=57s)) | `failed` | `10.0s` | 10.9 | 120s | `assertion_failure` | 6 | guards transit identity-history with controlled bridge reports |
| 46819762823 | 1 | `R2-fail` | `cinema-desktop` | 39s (Az-Fast(<47s)) | `failed` | `13.4s` | 14.2 | 120s | `assertion_failure` | 3 | guards cinema history with controlled observations |
| 46819762823 | 1 | `R2-fail` | `cinema-desktop` | 39s (Az-Fast(<47s)) | `failed` | `18.4s` | 21.3 | 120s | `assertion_failure` | 3 | guards cinema input-scope with controlled observations |
| 46819762823 | 1 | `R2-fail` | `home-desktop` | 56s (Az-Mid(47-56s)) | `failed` | `12.0s` | 13.1 | 120s | `assertion_failure` | 3 | guards home history with controlled observations |
| 46819762823 | 1 | `R2-fail` | `power` | 62s (Az-Slow(>=57s)) | `failed` | `11.6s` | 14.9 | 120s | `assertion_failure` | 3 | guards Power Station history with controlled observations |
| 46819762823 | 1 | `R2-fail` | `power` | 62s (Az-Slow(>=57s)) | `failed` | `8.8s` | 10.0 | 120s | `assertion_failure` | 3 | guards Power Station scope with controlled observations |
| 46819762823 | 1 | `R2-fail` | `remaining` | 63s (Az-Slow(>=57s)) | `failed` | `1.0m` | 66.5 | 180s | `assertion_failure` | 26 | actions records Courthouse, Newspaper and Restaurant in one fresh session (desktop) |
| 46394252788 | 1 | `PR135-fail-2` | `transit-desktop` | 56s (Az-Mid(47-56s)) | `timedOut` | `9.8m` | 617.7 | 540s | `case_timeout_540000ms+teardown_30000ms` | 299 | guided records a complete Brownline ride (desktop) |
| 46352149210 | 1 | `PR135-fail-1` | `transit-desktop-actions` | 64s (Az-Slow(>=57s)) | `timedOut` | `9.8m` | 619.8 | 540s | `case_timeout_540000ms+teardown_30000ms` | 299 | actions records a complete Brownline ride (desktop) |
| 46256992303 | 1 | `T3-fail` | `transit-desktop` | 64s (Az-Slow(>=57s)) | `failed` | `9.8m` | 620.3 | 540s | `truncated_before_error_summary_in_cancelled_job` | — | guided records a complete Brownline ride (desktop) |
| 46256992303 | 1 | `T3-fail` | `home-desktop` | 61s (Az-Slow(>=57s)) | `failed` | `5.4m` | 351.9 | 480s | `assertion_failure` | 225 | actions records the complete home fieldwork (desktop) |
| 45964113449 | 1 | `H1-fail` | `remaining` | 40s (Az-Fast(<47s)) | `failed` | `7.0s` | 7.3 | 60s | `assertion_failure` | 3 | Japanese opening, Communications, and PEOF copy restores exactly to English |

### C-2. `apt >= 100s` 異常遅延全件（5 件 / 211 `ubuntu-26.04` browser jobs = 2.4%）

| Run ID | Att | Label | Group | 開始 (UTC) | Cloud / Region | Image | `apt` 所要 (s) | 生ログ (`Fetched ...`) | Job 結果 |
|---:|:---:|---|---|---|---|---|---:|---|---|
| 47268705795 | 1 | `R4-apt-cancel` | `cinema-narrow` | 2026-12-04 04:46 | Azure/westus3 | `20261129.15.1` | **1339.3** | `Fetched 35.1 MB in 22min 12s (26.3 kB/s)` | success |
| 47268705795 | 1 | `R4-apt-cancel` | `power` | 2026-12-04 04:46 | Azure/westus3 | `20261129.15.1` | **1404.6** | `Fetched 35.1 MB in 23min 15s (25.1 kB/s)` | cancelled |
| 47236892473 | 1 | `R4-fail-rerun` | `transit-desktop` | 2026-12-04 00:34 | Azure/westus3 | `20261122.9.1` | **712.1** | `Fetched 35.1 MB in 11min 22s (51.5 kB/s)` | failure |
| 46840393955 | 1 | `R3-accepted` | `power` | 2026-12-02 08:22 | AWS/us-west-2 | `20261122.9.1` | **144.8** | `Fetched 22.3 MB in 1min 57s (191 kB/s)` | success |
| 46833132509 | 1 | `R2-accepted` | `transit-desktop-actions` | 2026-12-02 07:32 | Azure/westus | `20261122.9.1` | **115.6** | `Fetched 22.3 MB in 1min 47s (209 kB/s)` | success |

## Table D. 不変短期対照 16 ケース合計の時系列（P3〜D1、33 run-attempts）

対象 16 ケース（全期間で 25 回以上共通実行）: `player-startup` (1), `opening` (2), `initial-look` (2), `peof` (1), `peof-inspection` (5), `introduction-localization` (2), `package-overlay-localization` (2), `player-measurement` (1)。

| Run ID | Att | Label | 日付 (UTC) | OS / Cloud / Tier | `npm ci` (s) | 16 件合計 (s) | `remaining` browser (s) |
|---:|:---:|---|---|---|---:|---:|---:|
| 40855375831 | 1 | `P3-merge` | 2026-10-29 | u24 / Azure / u24 | 9 | **50.9** | 1373.9 |
| 41275168393 | 1 | `C3-merge` | 2026-11-01 | u24 / Azure / u24 | 43 | **49.7** | 2198.1 |
| 42248061774 | 1 | `Pre115-1grp` | 2026-11-06 | u24 / Azure / u24 | 54 | **63.4** | 2759.3 |
| 42271260614 | 1 | `PR115-3grp` | 2026-11-06 | u24 / Azure / u24 | 34 | **43.7** | 696.2 |
| 42353902587 | 1 | `F3-3grp-pass` | 2026-11-07 | u24 / Azure / u24 | 44 | **52.0** | 2124.0 |
| 42398617202 | 1 | `F3-pr` | 2026-11-07 | u24 / Azure / u24 | 53 | **61.2** | 996.0 |
| 42423334707 | 1 | `F3-dispatch` | 2026-11-07 | u24 / Azure / u24 | 33 | **43.6** | 752.6 |
| 42426358047 | 1 | `F3-merge-push` | 2026-11-07 | u24 / Azure / u24 | 53 | **62.6** | 1021.2 |
| 44807419513 | 1 | `PR119-accepted` | 2026-11-20 | u26 / Azure / Az-Slow(>=57s) | 67 | **64.1** | 1039.5 |
| 45964113449 | 1 | `H1-fail` | 2026-11-27 | u26 / Azure / Az-Fast(<47s) | 40 | **43.1** | 764.8 |
| 45969606988 | 1 | `H1-accepted` | 2026-11-27 | u26 / AWS / AWS(40-47s) | 42 | **46.0** | 796.2 |
| 45977971404 | 1 | `H2-accepted` | 2026-11-27 | u26 / Azure / Az-Mid(47-56s) | 52 | **50.9** | 847.0 |
| 46000628519 | 1 | `H3-accepted` | 2026-11-27 | u26 / Azure / Az-Slow(>=57s) | 63 | **60.1** | 989.7 |
| 46138318495 | 1 | `T1-runtime-accepted` | 2026-11-28 | u26 / Azure / Az-Slow(>=57s) | 62 | **60.0** | 1013.9 |
| 46217567010 | 2 | `T1-candA-accepted` | 2026-11-29 | u26 / Azure / Az-Mid(47-56s) | 53 | **50.8** | 874.0 |
| 46229622711 | 1 | `T2-accepted` | 2026-11-29 | u26 / AWS / AWS(40-47s) | 43 | **44.9** | 792.7 |
| 46256992303 | 1 | `T3-fail` | 2026-11-29 | u26 / Azure / Az-Slow(>=57s) | 64 | **62.6** | 1042.7 |
| 46299483694 | 1 | `T3-accepted` | 2026-11-29 | u26 / Azure / Az-Mid(47-56s) | 51 | **50.5** | 873.3 |
| 46352149210 | 1 | `PR135-fail-1` | 2026-11-30 | u26 / AWS / AWS(40-47s) | 44 | **47.3** | 838.5 |
| 46394252788 | 1 | `PR135-fail-2` | 2026-11-30 | u26 / Azure / Az-Mid(47-56s) | 52 | **50.2** | 863.3 |
| 46606624596 | 1 | `PR135-accepted` | 2026-12-01 | u26 / Azure / Az-Slow(>=57s) | 64 | **62.5** | 1029.4 |
| 46787586194 | 1 | `R1-accepted` | 2026-12-02 | u26 / Azure / Az-Mid(47-56s) | 52 | **50.6** | 862.2 |
| 46819762823 | 1 | `R2-fail` | 2026-12-02 | u26 / Azure / Az-Slow(>=57s) | 63 | **62.5** | 1072.6 |
| 46833132509 | 1 | `R2-accepted` | 2026-12-02 | u26 / Azure / Az-Slow(>=57s) | 63 | **62.8** | 1051.9 |
| 46840393955 | 1 | `R3-accepted` | 2026-12-02 | u26 / Azure / Az-Mid(47-56s) | 54 | **51.5** | 915.9 |
| 47083370633 | 1 | `R4-fail-1` | 2026-12-03 | u26 / Azure / Az-Fast(<47s) | 41 | **46.4** | 819.8 |
| 47091690455 | 1 | `R4-image-hold` | 2026-12-03 | u26 / Azure / Az-Mid(47-56s) | 51 | **50.4** | 957.8 |
| 47236892473 | 1 | `R4-fail-rerun` | 2026-12-04 | u26 / Azure / Az-Mid(47-56s) | 54 | **50.8** | 949.5 |
| 47236892473 | 2 | `R4-fail-rerun` | 2026-12-04 | u26 / Azure / Az-Mid(47-56s) | 51 | **51.3** | 972.1 |
| 47268705795 | 1 | `R4-apt-cancel` | 2026-12-04 | u26 / Azure / Az-Slow(>=57s) | 65 | **63.2** | 1192.2 |
| 47276092256 | 1 | `R4-accepted` | 2026-12-04 | u26 / Azure / Az-Mid(47-56s) | 51 | **50.8** | 966.7 |
| 47521637432 | 1 | `D1-fail` | 2026-12-05 | u26 / Azure / Az-Slow(>=57s) | 65 | **62.7** | 1195.7 |
| 47526170639 | 1 | `D1-pass` | 2026-12-05 | u26 / AWS / AWS(40-47s) | 45 | **47.1** | 929.7 |

## Table E. Transit 7 自然経路・全 3 世代の個別実行データ（全件・非通過含む）

### Classic desktop（`classic records a complete Brownline ride (desktop)`）

| 世代 | Run ID | Att | Label | Status | 採用時間 (s) | 出典 | `pw` 生値 | 上限 (s) | 使用率 | `npm ci` (Tier) | Cloud / Region | 失敗分類 |
|---|---:|:---:|---|---|---:|---|---|---:|---:|---|---|---|
| `Gen1_PreDelegation` | 46256992303 | 1 | `T3-fail` | `passed` | **354.0** | `pw` | `5.9m` | 540 | 65.6% | 64s (Az-Slow(>=57s)) | Azure/eastus2 | `—` |
| `Gen1_PreDelegation` | 46299483694 | 1 | `T3-accepted` | `passed` | **348.0** | `pw` | `5.8m` | 540 | 64.4% | 61s (Az-Slow(>=57s)) | Azure/eastus2 | `—` |
| `Gen1_PreDelegation` | 46352149210 | 1 | `PR135-fail-1` | `passed` | **264.0** | `pw` | `4.4m` | 540 | 48.9% | 44s (AWS(40-47s)) | AWS/us-west-2 | `—` |
| `Gen1_PreDelegation` | 46394252788 | 1 | `PR135-fail-2` | `passed` | **354.0** | `pw` | `5.9m` | 540 | 65.6% | 56s (Az-Mid(47-56s)) | Azure/westus3 | `—` |
| `Gen2_DelegatedPreR4` | 46606624596 | 1 | `PR135-accepted` | `passed` | **198.0** | `pw` | `3.3m` | 540 | 36.7% | 40s (Az-Fast(<47s)) | Azure/westus3 | `—` |
| `Gen2_DelegatedPreR4` | 46787586194 | 1 | `R1-accepted` | `passed` | **240.0** | `pw` | `4.0m` | 540 | 44.4% | 48s (Az-Mid(47-56s)) | Azure/centralus | `—` |
| `Gen2_DelegatedPreR4` | 46819762823 | 1 | `R2-fail` | `passed` | **312.0** | `pw` | `5.2m` | 540 | 57.8% | 64s (Az-Slow(>=57s)) | Azure/eastus | `—` |
| `Gen2_DelegatedPreR4` | 46833132509 | 1 | `R2-accepted` | `passed` | **216.0** | `pw` | `3.6m` | 540 | 40.0% | 41s (Az-Fast(<47s)) | Azure/centralus | `—` |
| `Gen2_DelegatedPreR4` | 46840393955 | 1 | `R3-accepted` | `passed` | **240.0** | `pw` | `4.0m` | 540 | 44.4% | 51s (Az-Mid(47-56s)) | Azure/centralus | `—` |
| `Gen3_R4Tail` | 47083370633 | 1 | `R4-fail-1` | `passed` | **282.0** | `pw` | `4.7m` | 540 | 52.2% | 51s (Az-Mid(47-56s)) | Azure/westus2 | `—` |
| `Gen3_R4Tail` | 47091690455 | 1 | `R4-image-hold` | `passed` | **259.7** | `exact` | `4.3m` | 540 | 48.1% | 44s (AWS(40-47s)) | AWS/us-west-2 | `—` |
| `Gen3_R4Tail` | 47236892473 | 1 | `R4-fail-rerun` | `failed` | **240.0** | `pw` | `4.0m` | 540 | 44.4% | 38s (Az-Fast(<47s)) | Azure/westus3 | `assertion_visibility_or_poll` |
| `Gen3_R4Tail` | 47236892473 | 2 | `R4-fail-rerun` | `passed` | **300.0** | `pw` | `5.0m` | 540 | 55.6% | 53s (Az-Mid(47-56s)) | Azure/westus2 | `—` |
| `Gen3_R4Tail` | 47268705795 | 1 | `R4-apt-cancel` | `passed` | **258.0** | `pw` | `4.3m` | 540 | 47.8% | 45s (AWS(40-47s)) | AWS/us-west-2 | `—` |
| `Gen3_R4Tail` | 47276092256 | 1 | `R4-accepted` | `passed` | **250.2** | `exact` | `4.2m` | 540 | 46.3% | 42s (Az-Fast(<47s)) | Azure/centralus | `—` |
| `Gen3_R4Tail` | 47521637432 | 1 | `D1-fail` | `passed` | **360.0** | `pw` | `6.0m` | 540 | 66.7% | 62s (Az-Slow(>=57s)) | Azure/eastus | `—` |
| `Gen3_R4Tail` | 47526170639 | 1 | `D1-pass` | `passed` | **294.0** | `pw` | `4.9m` | 540 | 54.4% | 52s (Az-Mid(47-56s)) | Azure/westus | `—` |

### Guided desktop（`guided records a complete Brownline ride (desktop)`）

| 世代 | Run ID | Att | Label | Status | 採用時間 (s) | 出典 | `pw` 生値 | 上限 (s) | 使用率 | `npm ci` (Tier) | Cloud / Region | 失敗分類 |
|---|---:|:---:|---|---|---:|---|---|---:|---:|---|---|---|
| `Gen1_PreDelegation` | 46256992303 | 1 | `T3-fail` | `failed` | **620.3** | `delta` | `9.8m` | 540 | 114.9% | 64s (Az-Slow(>=57s)) | Azure/eastus2 | `truncated_before_error_summary_in_cancelled_job` |
| `Gen1_PreDelegation` | 46299483694 | 1 | `T3-accepted` | `passed` | **529.0** | `delta` | `8.8m` | 540 | 98.0% | 61s (Az-Slow(>=57s)) | Azure/eastus2 | `—` |
| `Gen1_PreDelegation` | 46352149210 | 1 | `PR135-fail-1` | `passed` | **409.0** | `delta` | `6.8m` | 540 | 75.8% | 44s (AWS(40-47s)) | AWS/us-west-2 | `—` |
| `Gen1_PreDelegation` | 46394252788 | 1 | `PR135-fail-2` | `timedOut` | **617.7** | `delta` | `9.8m` | 540 | 114.4% | 56s (Az-Mid(47-56s)) | Azure/westus3 | `case_timeout_540000ms+teardown_30000ms` |
| `Gen2_DelegatedPreR4` | 46598471418 | 1 | `PR135-transit-diag` | `passed` | **413.1** | `exact` | `6.9m` | 540 | 76.5% | 53s (Az-Mid(47-56s)) | Azure/westus2 | `—` |
| `Gen2_DelegatedPreR4` | 46606624596 | 1 | `PR135-accepted` | `passed` | **315.3** | `exact` | `5.3m` | 540 | 58.4% | 40s (Az-Fast(<47s)) | Azure/westus3 | `—` |
| `Gen2_DelegatedPreR4` | 46787586194 | 1 | `R1-accepted` | `passed` | **377.1** | `delta` | `6.3m` | 540 | 69.8% | 48s (Az-Mid(47-56s)) | Azure/centralus | `—` |
| `Gen2_DelegatedPreR4` | 46819762823 | 1 | `R2-fail` | `passed` | **486.9** | `delta` | `8.1m` | 540 | 90.2% | 64s (Az-Slow(>=57s)) | Azure/eastus | `—` |
| `Gen2_DelegatedPreR4` | 46833132509 | 1 | `R2-accepted` | `passed` | **330.0** | `delta` | `5.5m` | 540 | 61.1% | 41s (Az-Fast(<47s)) | Azure/centralus | `—` |
| `Gen2_DelegatedPreR4` | 46840393955 | 1 | `R3-accepted` | `passed` | **379.4** | `delta` | `6.3m` | 540 | 70.3% | 51s (Az-Mid(47-56s)) | Azure/centralus | `—` |
| `Gen3_R4Tail` | 47083370633 | 1 | `R4-fail-1` | `passed` | **434.7** | `delta` | `7.2m` | 540 | 80.5% | 51s (Az-Mid(47-56s)) | Azure/westus2 | `—` |
| `Gen3_R4Tail` | 47091690455 | 1 | `R4-image-hold` | `passed` | **405.3** | `exact` | `6.8m` | 540 | 75.0% | 44s (AWS(40-47s)) | AWS/us-west-2 | `—` |
| `Gen3_R4Tail` | 47236892473 | 1 | `R4-fail-rerun` | `failed` | **390.0** | `pw` | `6.5m` | 540 | 72.2% | 38s (Az-Fast(<47s)) | Azure/westus3 | `assertion_visibility_or_poll` |
| `Gen3_R4Tail` | 47236892473 | 2 | `R4-fail-rerun` | `failed` | **512.6** | `delta` | `8.0m` | 540 | 94.9% | 53s (Az-Mid(47-56s)) | Azure/westus2 | `assertion_visibility_or_poll+teardown_30000ms` |
| `Gen3_R4Tail` | 47268705795 | 1 | `R4-apt-cancel` | `passed` | **401.7** | `delta` | `6.7m` | 540 | 74.4% | 45s (AWS(40-47s)) | AWS/us-west-2 | `—` |
| `Gen3_R4Tail` | 47276092256 | 1 | `R4-accepted` | `passed` | **389.2** | `exact` | `6.5m` | 540 | 72.1% | 42s (Az-Fast(<47s)) | Azure/centralus | `—` |
| `Gen3_R4Tail` | 47521637432 | 1 | `D1-fail` | `timedOut` | **619.4** | `delta` | `9.8m` | 540 | 114.7% | 62s (Az-Slow(>=57s)) | Azure/eastus | `case_timeout_540000ms+teardown_30000ms` |
| `Gen3_R4Tail` | 47526170639 | 1 | `D1-pass` | `passed` | **452.1** | `delta` | `7.5m` | 540 | 83.7% | 52s (Az-Mid(47-56s)) | Azure/westus | `—` |

### Actions desktop（`actions records a complete Brownline ride (desktop)`）

| 世代 | Run ID | Att | Label | Status | 採用時間 (s) | 出典 | `pw` 生値 | 上限 (s) | 使用率 | `npm ci` (Tier) | Cloud / Region | 失敗分類 |
|---|---:|:---:|---|---|---:|---|---|---:|---:|---|---|---|
| `Gen1_PreDelegation` | 46256992303 | 1 | `T3-fail` | `passed` | **522.0** | `pw` | `8.7m` | 540 | 96.7% | 64s (Az-Slow(>=57s)) | Azure/eastus2 | `—` |
| `Gen1_PreDelegation` | 46299483694 | 1 | `T3-accepted` | `passed` | **500.0** | `delta` | `8.3m` | 540 | 92.6% | 61s (Az-Slow(>=57s)) | Azure/eastus2 | `—` |
| `Gen1_PreDelegation` | 46352149210 | 1 | `PR135-fail-1` | `timedOut` | **588.0** | `pw` | `9.8m` | 540 | 108.9% | 64s (Az-Slow(>=57s)) | Azure/eastus | `case_timeout_540000ms+teardown_30000ms` |
| `Gen1_PreDelegation` | 46394252788 | 1 | `PR135-fail-2` | `passed` | **390.0** | `pw` | `6.5m` | 660 | 59.1% | 44s (AWS(40-47s)) | AWS/us-east-1 | `—` |
| `Gen2_DelegatedPreR4` | 46606624596 | 1 | `PR135-accepted` | `passed` | **373.4** | `exact` | `6.2m` | 660 | 56.6% | 52s (Az-Mid(47-56s)) | Azure/eastus | `—` |
| `Gen2_DelegatedPreR4` | 46787586194 | 1 | `R1-accepted` | `passed` | **384.0** | `pw` | `6.4m` | 660 | 58.2% | 52s (Az-Mid(47-56s)) | Azure/westus3 | `—` |
| `Gen2_DelegatedPreR4` | 46819762823 | 1 | `R2-fail` | `passed` | **354.0** | `pw` | `5.9m` | 660 | 53.6% | 51s (Az-Mid(47-56s)) | Azure/westus2 | `—` |
| `Gen2_DelegatedPreR4` | 46833132509 | 1 | `R2-accepted` | `passed` | **456.0** | `pw` | `7.6m` | 660 | 69.1% | 64s (Az-Slow(>=57s)) | Azure/westus | `—` |
| `Gen2_DelegatedPreR4` | 46840393955 | 1 | `R3-accepted` | `passed` | **462.0** | `pw` | `7.7m` | 660 | 70.0% | 65s (Az-Slow(>=57s)) | Azure/southcentralus | `—` |
| `Gen3_R4Tail` | 47083370633 | 1 | `R4-fail-1` | `passed` | **354.0** | `pw` | `5.9m` | 540 | 65.6% | 39s (Az-Fast(<47s)) | Azure/southcentralus | `—` |
| `Gen3_R4Tail` | 47091690455 | 1 | `R4-image-hold` | `passed` | **501.3** | `exact` | `8.4m` | 540 | 92.8% | 63s (Az-Slow(>=57s)) | Azure/eastus | `—` |
| `Gen3_R4Tail` | 47236892473 | 1 | `R4-fail-rerun` | `failed` | **456.0** | `pw` | `7.6m` | 540 | 84.4% | 53s (Az-Mid(47-56s)) | Azure/westus2 | `assertion_visibility_or_poll+teardown_30000ms` |
| `Gen3_R4Tail` | 47236892473 | 2 | `R4-fail-rerun` | `failed` | **448.4** | `exact` | `7.5m` | 540 | 83.0% | 53s (Az-Mid(47-56s)) | Azure/eastus2 | `assertion_visibility_or_poll+teardown_30000ms` |
| `Gen3_R4Tail` | 47268705795 | 1 | `R4-apt-cancel` | `passed` | **414.0** | `pw` | `6.9m` | 540 | 76.7% | 51s (Az-Mid(47-56s)) | Azure/westus2 | `—` |
| `Gen3_R4Tail` | 47276092256 | 1 | `R4-accepted` | `passed` | **375.6** | `exact` | `6.3m` | 540 | 69.5% | 41s (Az-Fast(<47s)) | Azure/eastus2 | `—` |
| `Gen3_R4Tail` | 47521637432 | 1 | `D1-fail` | `passed` | **498.0** | `pw` | `8.3m` | 540 | 92.2% | 63s (Az-Slow(>=57s)) | Azure/westus2 | `—` |
| `Gen3_R4Tail` | 47526170639 | 1 | `D1-pass` | `passed` | **438.0** | `pw` | `7.3m` | 540 | 81.1% | 53s (Az-Mid(47-56s)) | Azure/centralus | `—` |

### Omission desktop（`unrecorded Brownline ride preserves the previous eight tasks`）

| 世代 | Run ID | Att | Label | Status | 採用時間 (s) | 出典 | `pw` 生値 | 上限 (s) | 使用率 | `npm ci` (Tier) | Cloud / Region | 失敗分類 |
|---|---:|:---:|---|---|---:|---|---|---:|---:|---|---|---|
| `Gen1_PreDelegation` | 46256992303 | 1 | `T3-fail` | `passed` | **460.1** | `delta` | `7.7m` | 540 | 85.2% | 64s (Az-Slow(>=57s)) | Azure/eastus2 | `—` |
| `Gen1_PreDelegation` | 46299483694 | 1 | `T3-accepted` | `passed` | **435.0** | `delta` | `7.2m` | 540 | 80.6% | 61s (Az-Slow(>=57s)) | Azure/eastus2 | `—` |
| `Gen1_PreDelegation` | 46352149210 | 1 | `PR135-fail-1` | `passed` | **474.0** | `pw` | `7.9m` | 540 | 87.8% | 64s (Az-Slow(>=57s)) | Azure/eastus | `—` |
| `Gen1_PreDelegation` | 46394252788 | 1 | `PR135-fail-2` | `passed` | **339.6** | `delta` | `5.7m` | 540 | 62.9% | 44s (AWS(40-47s)) | AWS/us-east-1 | `—` |
| `Gen2_DelegatedPreR4` | 46606624596 | 1 | `PR135-accepted` | `passed` | **318.7** | `exact` | `5.3m` | 540 | 59.0% | 52s (Az-Mid(47-56s)) | Azure/eastus | `—` |
| `Gen2_DelegatedPreR4` | 46787586194 | 1 | `R1-accepted` | `passed` | **320.7** | `delta` | `5.3m` | 540 | 59.4% | 52s (Az-Mid(47-56s)) | Azure/westus3 | `—` |
| `Gen2_DelegatedPreR4` | 46819762823 | 1 | `R2-fail` | `passed` | **300.3** | `delta` | `5.0m` | 540 | 55.6% | 51s (Az-Mid(47-56s)) | Azure/westus2 | `—` |
| `Gen2_DelegatedPreR4` | 46833132509 | 1 | `R2-accepted` | `passed` | **387.7** | `delta` | `6.5m` | 540 | 71.8% | 64s (Az-Slow(>=57s)) | Azure/westus | `—` |
| `Gen2_DelegatedPreR4` | 46840393955 | 1 | `R3-accepted` | `passed` | **395.7** | `delta` | `6.6m` | 540 | 73.3% | 65s (Az-Slow(>=57s)) | Azure/southcentralus | `—` |
| `Gen3_R4Tail` | 47083370633 | 1 | `R4-fail-1` | `passed` | **312.9** | `delta` | `5.2m` | 540 | 57.9% | 39s (Az-Fast(<47s)) | Azure/southcentralus | `—` |
| `Gen3_R4Tail` | 47091690455 | 1 | `R4-image-hold` | `passed` | **420.4** | `exact` | `7.0m` | 540 | 77.9% | 63s (Az-Slow(>=57s)) | Azure/eastus | `—` |
| `Gen3_R4Tail` | 47236892473 | 1 | `R4-fail-rerun` | `passed` | **354.0** | `pw` | `5.9m` | 540 | 65.6% | 53s (Az-Mid(47-56s)) | Azure/westus2 | `—` |
| `Gen3_R4Tail` | 47236892473 | 2 | `R4-fail-rerun` | `passed` | **354.0** | `pw` | `5.9m` | 540 | 65.6% | 53s (Az-Mid(47-56s)) | Azure/eastus2 | `—` |
| `Gen3_R4Tail` | 47268705795 | 1 | `R4-apt-cancel` | `passed` | **354.6** | `delta` | `5.9m` | 540 | 65.7% | 51s (Az-Mid(47-56s)) | Azure/westus2 | `—` |
| `Gen3_R4Tail` | 47276092256 | 1 | `R4-accepted` | `passed` | **308.7** | `exact` | `5.1m` | 540 | 57.2% | 41s (Az-Fast(<47s)) | Azure/eastus2 | `—` |
| `Gen3_R4Tail` | 47521637432 | 1 | `D1-fail` | `passed` | **422.2** | `delta` | `7.0m` | 540 | 78.2% | 63s (Az-Slow(>=57s)) | Azure/westus2 | `—` |
| `Gen3_R4Tail` | 47526170639 | 1 | `D1-pass` | `passed` | **347.1** | `delta` | `5.8m` | 540 | 64.3% | 53s (Az-Mid(47-56s)) | Azure/centralus | `—` |

### Classic narrow（`classic records a complete Brownline ride (narrow)`）

| 世代 | Run ID | Att | Label | Status | 採用時間 (s) | 出典 | `pw` 生値 | 上限 (s) | 使用率 | `npm ci` (Tier) | Cloud / Region | 失敗分類 |
|---|---:|:---:|---|---|---:|---|---|---:|---:|---|---|---|
| `Gen1_PreDelegation` | 46256992303 | 1 | `T3-fail` | `passed` | **234.0** | `pw` | `3.9m` | 540 | 43.3% | 53s (Az-Mid(47-56s)) | Azure/westus | `—` |
| `Gen1_PreDelegation` | 46299483694 | 1 | `T3-accepted` | `passed` | **276.0** | `pw` | `4.6m` | 540 | 51.1% | 66s (Az-Slow(>=57s)) | Azure/westcentralus | `—` |
| `Gen1_PreDelegation` | 46352149210 | 1 | `PR135-fail-1` | `passed` | **210.0** | `pw` | `3.5m` | 540 | 38.9% | 42s (AWS(40-47s)) | AWS/us-west-2 | `—` |
| `Gen1_PreDelegation` | 46394252788 | 1 | `PR135-fail-2` | `passed` | **276.0** | `pw` | `4.6m` | 540 | 51.1% | 64s (Az-Slow(>=57s)) | Azure/southcentralus | `—` |
| `Gen2_DelegatedPreR4` | 46606624596 | 1 | `PR135-accepted` | `passed` | **198.0** | `pw` | `3.3m` | 540 | 36.7% | 53s (Az-Mid(47-56s)) | Azure/eastus2 | `—` |
| `Gen2_DelegatedPreR4` | 46787586194 | 1 | `R1-accepted` | `passed` | **204.0** | `pw` | `3.4m` | 540 | 37.8% | 52s (Az-Mid(47-56s)) | Azure/westus | `—` |
| `Gen2_DelegatedPreR4` | 46819762823 | 1 | `R2-fail` | `passed` | **240.0** | `pw` | `4.0m` | 540 | 44.4% | 64s (Az-Slow(>=57s)) | Azure/eastus | `—` |
| `Gen2_DelegatedPreR4` | 46833132509 | 1 | `R2-accepted` | `passed` | **252.0** | `pw` | `4.2m` | 540 | 46.7% | 64s (Az-Slow(>=57s)) | Azure/northcentralus | `—` |
| `Gen2_DelegatedPreR4` | 46840393955 | 1 | `R3-accepted` | `passed` | **234.0** | `pw` | `3.9m` | 540 | 43.3% | 64s (Az-Slow(>=57s)) | Azure/eastus2 | `—` |
| `Gen3_R4Tail` | 47083370633 | 1 | `R4-fail-1` | `passed` | **270.0** | `pw` | `4.5m` | 540 | 50.0% | 61s (Az-Slow(>=57s)) | Azure/eastus3 | `—` |
| `Gen3_R4Tail` | 47091690455 | 1 | `R4-image-hold` | `passed` | **247.9** | `exact` | `4.1m` | 540 | 45.9% | 51s (Az-Mid(47-56s)) | Azure/centralus | `—` |
| `Gen3_R4Tail` | 47236892473 | 1 | `R4-fail-rerun` | `failed` | **204.0** | `pw` | `3.4m` | 540 | 37.8% | 43s (AWS(40-47s)) | AWS/us-east-1 | `assertion_failure` |
| `Gen3_R4Tail` | 47236892473 | 2 | `R4-fail-rerun` | `passed` | **282.0** | `pw` | `4.7m` | 540 | 52.2% | 64s (Az-Slow(>=57s)) | Azure/eastus | `—` |
| `Gen3_R4Tail` | 47268705795 | 1 | `R4-apt-cancel` | `passed` | **180.0** | `pw` | `3.0m` | 540 | 33.3% | 37s (Az-Fast(<47s)) | Azure/southcentralus | `—` |
| `Gen3_R4Tail` | 47276092256 | 1 | `R4-accepted` | `passed` | **229.7** | `exact` | `3.8m` | 540 | 42.5% | 52s (Az-Mid(47-56s)) | Azure/eastus | `—` |
| `Gen3_R4Tail` | 47521637432 | 1 | `D1-fail` | `passed` | **222.0** | `pw` | `3.7m` | 540 | 41.1% | 52s (Az-Mid(47-56s)) | Azure/eastus2 | `—` |
| `Gen3_R4Tail` | 47526170639 | 1 | `D1-pass` | `passed` | **294.0** | `pw` | `4.9m` | 540 | 54.4% | 57s (Az-Slow(>=57s)) | Azure/westus | `—` |

### Guided narrow（`guided records a complete Brownline ride (narrow)`）

| 世代 | Run ID | Att | Label | Status | 採用時間 (s) | 出典 | `pw` 生値 | 上限 (s) | 使用率 | `npm ci` (Tier) | Cloud / Region | 失敗分類 |
|---|---:|:---:|---|---|---:|---|---|---:|---:|---|---|---|
| `Gen1_PreDelegation` | 46256992303 | 1 | `T3-fail` | `passed` | **353.1** | `delta` | `5.9m` | 540 | 65.4% | 53s (Az-Mid(47-56s)) | Azure/westus | `—` |
| `Gen1_PreDelegation` | 46299483694 | 1 | `T3-accepted` | `passed` | **427.1** | `delta` | `7.1m` | 540 | 79.1% | 66s (Az-Slow(>=57s)) | Azure/westcentralus | `—` |
| `Gen1_PreDelegation` | 46352149210 | 1 | `PR135-fail-1` | `passed` | **331.8** | `delta` | `5.5m` | 540 | 61.5% | 42s (AWS(40-47s)) | AWS/us-west-2 | `—` |
| `Gen1_PreDelegation` | 46394252788 | 1 | `PR135-fail-2` | `passed` | **422.7** | `delta` | `7.0m` | 540 | 78.3% | 64s (Az-Slow(>=57s)) | Azure/southcentralus | `—` |
| `Gen2_DelegatedPreR4` | 46606624596 | 1 | `PR135-accepted` | `passed` | **311.5** | `delta` | `5.2m` | 540 | 57.7% | 53s (Az-Mid(47-56s)) | Azure/eastus2 | `—` |
| `Gen2_DelegatedPreR4` | 46787586194 | 1 | `R1-accepted` | `passed` | **311.0** | `delta` | `5.2m` | 540 | 57.6% | 52s (Az-Mid(47-56s)) | Azure/westus | `—` |
| `Gen2_DelegatedPreR4` | 46819762823 | 1 | `R2-fail` | `passed` | **376.2** | `delta` | `6.3m` | 540 | 69.7% | 64s (Az-Slow(>=57s)) | Azure/eastus | `—` |
| `Gen2_DelegatedPreR4` | 46833132509 | 1 | `R2-accepted` | `passed` | **380.7** | `delta` | `6.3m` | 540 | 70.5% | 64s (Az-Slow(>=57s)) | Azure/northcentralus | `—` |
| `Gen2_DelegatedPreR4` | 46840393955 | 1 | `R3-accepted` | `passed` | **368.3** | `delta` | `6.1m` | 540 | 68.2% | 64s (Az-Slow(>=57s)) | Azure/eastus2 | `—` |
| `Gen3_R4Tail` | 47083370633 | 1 | `R4-fail-1` | `passed` | **404.9** | `delta` | `6.7m` | 540 | 75.0% | 61s (Az-Slow(>=57s)) | Azure/eastus3 | `—` |
| `Gen3_R4Tail` | 47091690455 | 1 | `R4-image-hold` | `passed` | **358.7** | `exact` | `6.0m` | 540 | 66.4% | 51s (Az-Mid(47-56s)) | Azure/centralus | `—` |
| `Gen3_R4Tail` | 47236892473 | 1 | `R4-fail-rerun` | `passed` | **330.0** | `pw` | `5.5m` | 540 | 61.1% | 43s (AWS(40-47s)) | AWS/us-east-1 | `—` |
| `Gen3_R4Tail` | 47236892473 | 2 | `R4-fail-rerun` | `passed` | **408.4** | `delta` | `6.8m` | 540 | 75.6% | 64s (Az-Slow(>=57s)) | Azure/eastus | `—` |
| `Gen3_R4Tail` | 47268705795 | 1 | `R4-apt-cancel` | `passed` | **294.7** | `delta` | `4.9m` | 540 | 54.6% | 37s (Az-Fast(<47s)) | Azure/southcentralus | `—` |
| `Gen3_R4Tail` | 47276092256 | 1 | `R4-accepted` | `passed` | **352.0** | `exact` | `5.9m` | 540 | 65.2% | 52s (Az-Mid(47-56s)) | Azure/eastus | `—` |
| `Gen3_R4Tail` | 47521637432 | 1 | `D1-fail` | `passed` | **338.8** | `delta` | `5.6m` | 540 | 62.7% | 52s (Az-Mid(47-56s)) | Azure/eastus2 | `—` |
| `Gen3_R4Tail` | 47526170639 | 1 | `D1-pass` | `passed` | **428.1** | `delta` | `7.1m` | 540 | 79.3% | 57s (Az-Slow(>=57s)) | Azure/westus | `—` |

### Actions narrow（`actions records a complete Brownline ride (narrow)`）

| 世代 | Run ID | Att | Label | Status | 採用時間 (s) | 出典 | `pw` 生値 | 上限 (s) | 使用率 | `npm ci` (Tier) | Cloud / Region | 失敗分類 |
|---|---:|:---:|---|---|---:|---|---|---:|---:|---|---|---|
| `Gen1_PreDelegation` | 46256992303 | 1 | `T3-fail` | `passed` | **342.2** | `delta` | `5.7m` | 540 | 63.4% | 53s (Az-Mid(47-56s)) | Azure/westus | `—` |
| `Gen1_PreDelegation` | 46299483694 | 1 | `T3-accepted` | `passed` | **406.3** | `delta` | `6.8m` | 540 | 75.2% | 66s (Az-Slow(>=57s)) | Azure/westcentralus | `—` |
| `Gen1_PreDelegation` | 46352149210 | 1 | `PR135-fail-1` | `passed` | **316.4** | `delta` | `5.3m` | 540 | 58.6% | 42s (AWS(40-47s)) | AWS/us-west-2 | `—` |
| `Gen1_PreDelegation` | 46394252788 | 1 | `PR135-fail-2` | `passed` | **398.3** | `delta` | `6.6m` | 540 | 73.8% | 64s (Az-Slow(>=57s)) | Azure/southcentralus | `—` |
| `Gen2_DelegatedPreR4` | 46606624596 | 1 | `PR135-accepted` | `passed` | **294.8** | `delta` | `4.9m` | 540 | 54.6% | 53s (Az-Mid(47-56s)) | Azure/eastus2 | `—` |
| `Gen2_DelegatedPreR4` | 46787586194 | 1 | `R1-accepted` | `passed` | **297.2** | `delta` | `5.0m` | 540 | 55.0% | 52s (Az-Mid(47-56s)) | Azure/westus | `—` |
| `Gen2_DelegatedPreR4` | 46819762823 | 1 | `R2-fail` | `passed` | **355.9** | `delta` | `5.9m` | 540 | 65.9% | 64s (Az-Slow(>=57s)) | Azure/eastus | `—` |
| `Gen2_DelegatedPreR4` | 46833132509 | 1 | `R2-accepted` | `passed` | **363.8** | `delta` | `6.1m` | 540 | 67.4% | 64s (Az-Slow(>=57s)) | Azure/northcentralus | `—` |
| `Gen2_DelegatedPreR4` | 46840393955 | 1 | `R3-accepted` | `passed` | **346.5** | `delta` | `5.8m` | 540 | 64.2% | 64s (Az-Slow(>=57s)) | Azure/eastus2 | `—` |
| `Gen3_R4Tail` | 47083370633 | 1 | `R4-fail-1` | `passed` | **381.3** | `delta` | `6.4m` | 540 | 70.6% | 61s (Az-Slow(>=57s)) | Azure/eastus3 | `—` |
| `Gen3_R4Tail` | 47091690455 | 1 | `R4-image-hold` | `passed` | **331.5** | `exact` | `5.5m` | 540 | 61.4% | 51s (Az-Mid(47-56s)) | Azure/centralus | `—` |
| `Gen3_R4Tail` | 47236892473 | 1 | `R4-fail-rerun` | `passed` | **308.9** | `delta` | `5.1m` | 540 | 57.2% | 43s (AWS(40-47s)) | AWS/us-east-1 | `—` |
| `Gen3_R4Tail` | 47236892473 | 2 | `R4-fail-rerun` | `passed` | **383.1** | `delta` | `6.4m` | 540 | 71.0% | 64s (Az-Slow(>=57s)) | Azure/eastus | `—` |
| `Gen3_R4Tail` | 47268705795 | 1 | `R4-apt-cancel` | `passed` | **270.4** | `delta` | `4.5m` | 540 | 50.1% | 37s (Az-Fast(<47s)) | Azure/southcentralus | `—` |
| `Gen3_R4Tail` | 47276092256 | 1 | `R4-accepted` | `passed` | **341.1** | `exact` | `5.7m` | 540 | 63.2% | 52s (Az-Mid(47-56s)) | Azure/eastus | `—` |
| `Gen3_R4Tail` | 47521637432 | 1 | `D1-fail` | `passed` | **314.0** | `delta` | `5.2m` | 540 | 58.1% | 52s (Az-Mid(47-56s)) | Azure/eastus2 | `—` |
| `Gen3_R4Tail` | 47526170639 | 1 | `D1-pass` | `passed` | **396.5** | `delta` | `6.6m` | 540 | 73.4% | 57s (Az-Slow(>=57s)) | Azure/westus | `—` |

