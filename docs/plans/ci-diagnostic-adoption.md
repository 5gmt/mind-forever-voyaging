# 診断 CI の段階導入（#145 設計採択）

設計判断: 2026-12-04、Astra / ChatGPT Work。owner の依頼に基づく設計採択とタスク分割であり、実装・remote 試験の受入記録ではない。

- 起点 target: `codex/modern-amfv` / `3ebd29be1ff4bedd1e0d41c6200008cc8a764d6a`（R4 merge 後）。各実装 PR は着手時の最新 target から作る。
- 調査: [Issue #145](https://github.com/5gmt/mind-forever-voyaging/issues/145)、[試作 PR #146](https://github.com/5gmt/mind-forever-voyaging/pull/146)、試作 head `8b06b0bede83c4b36e48274e1bd77ab4051e3743`。
- 採択の前提: [Sol 最終予備レビュー](https://github.com/5gmt/mind-forever-voyaging/pull/146#pullrequestreview-6185501198)。残件は以下の実装受入条件へ移す。試作への追加の必須改修は求めない。
- 詳細な測定方法と値: [Neon の試作報告](https://github.com/5gmt/mind-forever-voyaging/blob/8b06b0bede83c4b36e48274e1bd77ab4051e3743/docs/plans/ci-diagnostic-efficiency-spike.md)。ローカル測定・失敗プローブは Antigravity / Gemini Neon の報告として参照し、この設計判断で再実行・独立監査したとは扱わない。

## 採択する範囲

目的は、失敗した対象を小さく再検証し、小容量の証拠から原因を調べられるようにすること。診断専用 runner と証拠形式を先行し、実 GitHub runner で取得・復元まで測る。その結果から、正式 Full の失敗証拠と setup の改善を別々に審査する。

| 判断 | 採択内容 |
| --- | --- |
| 対象選択 | 現行 Playwright inventory の exact case ID / exact key、既存 group を利用。固定件数や部分一致で選ばない |
| 実行基盤 | ローカル CLI と、正式 CI から独立した手動専用 workflow。最初の remote 運用は一件のみ |
| 証拠 | Tier-1 の独立した小容量 part を最初に保存。trace は別 part、trace なしでも triage を復元できる |
| 同一性 | 共通の必須 identity を runner、reporter、packer、restore 全体に適用。remote 復元は独立に用意した expected identity と API metadata に照合 |
| 導入方法 | 小規模な三つの実装 PR と、別の実 runner 試験タスク。#146 は Draft の研究資料として保持し、一括 merge しない |
| 後続 | Full 証拠と setup は独立の設計タスク。診断の実測なしに本番の保存・timeout・image を変更しない |

診断は常に `mode=diagnostic-only`、`acceptanceEligible=false`。全件を選んだ場合でも正式受入へ昇格しない。正式 Full の workflow、readiness、成功証拠の全量保存・全量復元、同一 run/attempt の完全性は既存契約を維持する。既存自然経路・assertion・入力列・canonical story は変更しない。

本書の D1–D3 は診断導入タスク（CI D1–D3）を指し、PR #135 の先行経路監査 D1–D3 とは別である。

## D1: 対象選択、identity、reporter

一つの小さい共有モジュールで identity の型検査と比較を実装し、D2 から再利用する。packer 内の条件付き比較をコピーしない。

| 必須項目 | 契約 |
| --- | --- |
| 形式と用途 | schema/version、diagnostic-only、acceptanceEligible=false |
| ソース | repository、完全な head/base SHA、実 checkout SHA、base の祖先関係、worktreeDirty |
| 実行 | local/remote の明示的な型、runId、runAttempt、workflow path/ref（remote）。local は remote と区別できる実行 ID を持つ |
| 選択 | selector mode、非空・一意の selectedIds、selectionCount、selectionDigest。digest はソート済み ID 配列の JSON を UTF-8 で SHA-256 化 |
| 証拠設定 | traceTier と対応する pack policy。未知値・欠落・食い違いを拒否 |

remote は clean checkout、requested head=actual checkout=current branch head、current target base と祖先関係を開始時と終了時に確認する。local の dirty 実行を許す場合は明示 opt-in と provenance を必要とし、remote 用の検証を迂回できない。expected identity を復元対象の manifest/provenance からコピーして監査済みとしない。

selector は元 config の実一覧から解決し、実行直前の wrapper config の一覧と ID 集合を再照合する。Playwright の spec/runtime ID と project の対応を仕様化する。unknown、ambiguous、empty、duplicate、group/case overlap、制御文字、過剰一致、欠落を拒否。入力は引数配列で渡し、shell・任意 command/config を remote input として受け付けない。

reporter は期待集合と実結果を照合し、skip、retry、timeout、cancel、expected failure、途中終了、余剰/欠落を成功扱いしない。元の exit status、テスト判定、pack 判定、upload 判定は別項目にする。任意の JSON 型の不正も明示的に失敗する。壊れた診断 report/provenance を旧 Full のファイルへ fallback しない。初期導入では legacy Full import 自体を含めない。

検証は zero-dependency の CI 制御試験と、実 Playwright CLI の一覧・短い controlled probe を中心にする。全 inventory の列挙は行うが、採択時の 100 件/10群を固定しない。identity の各必須項目の欠落/型違い/不一致、local/remote の偽装、長い選択集合、非昇格を回帰試験にする。

## D2: 診断証拠、容量、upload/restore 契約

本番 `ci-evidence.mjs` と独立した診断モジュールとする。D1 の identity を report/provenance/manifest/part header で一致検証する。header には固定長 digest/count を格納し、selectedIds 全体は有界の index で検証する。

### Tier と取得可能性

- Tier-1 は report/provenance、実際の `test-failed-*.json/png/txt`、error-context、失敗した対象の AX・runtime observations・関連 checkpoint を、trace から独立させる。元名と attachment のハッシュ付き複製を同じ内容として格納し、元の全パスへ復元する。
- 原則は既存 R4 producer の再利用。全 E2E への新規 capture hook は導入しない。追加 helper は bounded/best effort とし、timeout/error が元の失敗を上書きしない。構造化状態の上限は 256 KiB、削った値や取得できない値は availability/omitted として明示する。
- Neon の短期プローブは実アプリ上の意図した assertion failure と production 形式の資料であり、実 R4 の JA-return 不具合の再現でも、全ケースで必要情報が得られる証明でもない。
- trace tier と pack policy は一つの選択から決定する。`tier1 → trace off / tier1-only`、`tier2-lite または tier2-screens → 対応 trace / tier1+bounded`。独立した二つの入力で生成済み trace を黙って捨てない。
- 初期 remote workflow は Tier-1 のみ。Tier-2 のローカル検証・形式は準備できるが、remote 開放は計測後の明示判断とする。Tier-3/full、chunk/restart、任意 other-attachments は初期導入の対象外。

### 最初の remote profile の上限

すべて binary MiB（1 MiB = 1,048,576 bytes）。以下は採択した制約であり、試作が既に保証した実測値ではない。

| 項目 | 上限 |
| --- | ---: |
| Tier-1 payload 合計（part header 含む） | 16 MiB |
| 全 payload 合計（全 header 含む） | 44 MiB |
| 最終 index（receipts、errors、omitted 情報を含む） | 1 MiB |
| payload 数 / index 数 | 最大3 / 1 |
| outer ZIP overhead の予約 | 各 artifact 1 MiB、最大4 MiB |
| 予約込み総量 | 最大49 MiB、実 ZIP 総量は50 MiB未満 |
| 保持 | 1日 |

「44 MiB payload + 最大16 MiB index」では50 MiB未満を保証できないため、試作の既定値をそのまま採らない。最初の upload 前に、payload 実バイト数 + final index の予約上限 + 全 ZIP overhead の保守的上界を合算し、50 MiB未満であることを検査する。receipts 追加後も index 上限を再検査する。

各 artifact は固定した短い安全な名前の一ファイルだけを、固定版 upload-artifact・compression-level 0 で輸送する。D2/D3 はこの条件で overhead の上界を説明・試験し、1 MiB 予約を正当化できなければ送信せず、profile を縮める。実 API サイズ・digest・全 ZIP CRC は M1 で独立確認する。予約を置くだけで remote 輸送を検証済みとは扱わない。

packer の maxParts と upload slot を同じ値3にし、生成可能な全 part を一対一で送る。試作の番号は全 tier 共通の連番であり、現行の命名だけで tier 混載が起きるとは判断しない。本実装では追加の防御として `*-01.bin` のような glob を使わず、manifest に記録した exact path と artifact 名を outputs へ渡す。余分なファイル、命名変更による混載、未送信 part、重複を拒否する。

容量不足は明示的な非成功とし、`omitted-by-policy` と `truncated-budget`、missing、capture error を区別する。identity と最小限の検証用 metadata の容量を先に確保する。収まる Tier-1 だけを救出する場合も、その partial manifest と upload の合計を事前に検査する。破損 identity を salvage の名目で信用しない。pack 後の制限だけで生成時 ENOSPC が解決したとは扱わない。

### Receipt と復元

Tier-1 → 後続 part → finalize receipts → index の順。後続 upload の失敗を保持しつつ、可能なら index に成功/失敗/未送信を記録する。元テストの失敗、pack 失敗、upload 失敗を最終的な成功に変換しない。hard cancel やディスク枯渇で index 自体がない場合は、検証済み復元を保証しない。

remote restore は、独立 expected identity と、API の artifact ID/name/run、サイズ、digest、実 ZIP CRC、part header、内部 hash/サイズ/範囲を検査する。index 自身の receipt を自己埋め込みせず、その ZIP の API metadata は外部から検証する。missing/malformed receipt、別 run/attempt、部分欠損、path traversal/symlink、重複パス、重複・欠落した byte range を拒否する。

無関係な後続 part の upload が失敗した場合でも、検証できる選択 Tier-1 は新規出力先へ復元できる。結果は常に diagnostic-only、部分復元は partial とする。remote は local-unuploaded bypass を一切許さず、manifest の `localExecution` だけを書き換えても通らない。EOCD 検査を CRC 検証と呼ばない。

小さな実 producer 形式の fixtures と失敗プローブで、identity、実際の予算超過、index/receipt 増加、3 part 上限と4 part 拒否、四つの非空 tier を持つ入力の拒否、失敗後の Tier-1 救出、破損 ZIP/CRC、capture timeout を試験する。大容量データや長経路の再実行を前提にしない。

## D3 と M1: 手動 workflow と実 runner 試験

D3 は `.github/workflows/ci-diagnostic.yml` 等の専用 workflow とする。名前、run-name、job、concurrency を Full/Fast から分離し、`workflow_dispatch` のみ。PR/push/comment で自動起動しない。最初の remote 入力は exact head/base と一件の case selector、Tier-1 固定。group/mixed selection は D1 のローカル CLI で先に利用できる。

- 現行の権限・SHA pin・Node/npm/lockfile 方針を踏襲する。runner/image/fonts/Chromium の変更、cache/mirror の導入は S1 へ分離。
- 1 job 上限20分、Chromium/deps install step 上限5分、診断 step 上限12分、Playwright global 上限10分、worker1/retry0。これらは診断の遮断枠であり、setup が速くなる保証でも、正式 Full の時間枠変更でもない。
- npm 等の先行 setup も計測し、残り時間が cleanup/pack/upload の予約を侵食する場合は実行を始めず setup-incomplete とする。5分+12分の指定だけで終了処理の時間が確保されたとしない。
- browser 実行と pack は分け、テスト非ゼロ終了後にも有界の pack/finalize が動くようにする。失敗を隠す continue-on-error や自動 retry は導入しない。
- 開始/終了 ref の変化、setup failure、cancel、pack/upload failure をそれぞれ判別できる summary を残す。実行時間・観測できない工程は null/未計測とし、差し引き推定値はその旨を記す。

M1 は実装 PR とは別の実行・監査タスク。D1–D3 の独立レビュー、現在の merge gate、workflow を dispatch できる配置の確認後、具体的な head/base/case/予算を確定して owner に実行承認を求める。この設計採択だけでは dispatch しない。

最初は既存 inventory の短い一ケースを一回だけ、Tier-1 で実行する。候補は player-startup の既存ケースだが、実行対象 head の一覧から ID を確定する。成功ケースなら transport/identity/setup 計測の検証に限り、remote failure triage や長経路 trace の検証済みとはしない。意図的失敗プローブや Tier-2 長経路を追加する際は、その目的・情報不足・一回の予算を別に審査する。

M1 は API ZIP の総量と digest/CRC、全 part の receipts と独立 identity による復元、元パスの byte/hash 一致、単独 Tier-1 取得量を記録する。setup、test、hooks/cleanup、pack、upload、download、restore を分離し、raw/unique/packed/ZIP bytes とサンプルしたディスク量を報告する。OS 全体の peak disk、課金時間、無料枠残量は測っていなければ未測定とする。一回の短い成功から信頼性の改善率を推定しない。

## F1 / S1: 計測後の独立設計

F1 は正式 Full の失敗証拠だけを対象に、Tier-1 分離、trace 内への attachment 重複、30秒 tracing finalization 枠を比較する。成功 Full の全量証拠、attachment closure、同一 attempt、readiness の保証と互換・移行・回帰条件を明示する。初期診断が完了しただけで自動的に本番へ転用しない。

S1 は apt/setup の遅延を対象に、bounded install、事前準備 image、依存/ブラウザー cache 等を比較する。[実 run の Sol 調査](https://github.com/5gmt/mind-forever-voyaging/pull/144#pullrequestreview-6183955378)では power の apt 取得が約23分を消費した。これは browser ケースの timeout と区別する。ブラウザー binary の cache だけで apt 遅延が解決したと扱わない。image を変える場合は digest、OS、Node/Playwright/Chromium、font/CJK/serif、geometry、供給元と更新コストを審査する。

群再分割、worker 増、既存 timeout 延長、自動 retry は今回採択しない。最終 R4 Full では自然経路の最長は389.165/540秒、最長群は1,180.319/1,500秒だった。旧 run の外れ値だけで現行配置を変更せず、setup とテスト本体を分けた計測を使う（[既存 Work 受入](https://github.com/5gmt/mind-forever-voyaging/pull/144#pullrequestreview-6184504182)を参照）。

## タスク順、レビュー、完了条件

| 段階 | タスク | 依存と完了条件 |
| --- | --- | --- |
| D1 | [#147](https://github.com/5gmt/mind-forever-voyaging/issues/147) | 本設計を起点。対象選択・共通 identity・reporter・非昇格試験を一つの PR へ |
| D2 | [#148](https://github.com/5gmt/mind-forever-voyaging/issues/148) | D1 の契約に依存。独立 pack/restore と小型 producer fixtures、予算・receipt 負例を一つの PR へ |
| D3 | [#149](https://github.com/5gmt/mind-forever-voyaging/issues/149) | D1/D2 に依存。手動 workflow、失敗時処理、運用文書を一つの PR へ。実行承認とは分離 |
| M1 | [#150](https://github.com/5gmt/mind-forever-voyaging/issues/150) | レビュー済み D1–D3 と個別の実行承認に依存。小規模 remote 計測・復元の記録 |
| F1 | [#151](https://github.com/5gmt/mind-forever-voyaging/issues/151) | M1 の結果を入力にする設計タスク。Full への実装採用は別途判断 |
| S1 | [#152](https://github.com/5gmt/mind-forever-voyaging/issues/152) | M1 の setup 計測と既存 incident を入力にする設計タスク。F1 と分離 |

実装者は各 PR に scope、受入条件、head/base、検証と未検証を記録し、その段階の status/運用文書を同期する。Sol が通常の独立レビュー、Work が設計境界の変更と M1 後の採択判断を担当する。GitHub の共通 account を独立性の根拠としない。

設計文書 PR は Docs/Fast。D1–D3 の実装は現行分類では Full scope であり、Fast や診断成功で merge gate を免除しない。変更ごとの自動 Full は追加せず、最終 head が固まってから既存手順で必要な検証を行う。診断専用コードの別分類を望む場合は、scope/readiness/AGENTS の変更として別途明示審査し、本設計に暗黙の例外を作らない。

#145 は追跡元として open、#146 は Draft のまま維持する。三つの実装 PR の受入、M1 の記録、F1/S1 の独立した追跡先が揃った時点で、#145 の完了を判断する。F1/S1 の本番最適化まで診断基盤の完了条件に含めない。
