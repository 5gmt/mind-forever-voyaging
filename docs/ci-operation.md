# CIの実行と証拠保存

## 変更分類と実行時期

`CI fast`（`ci-fast.yml`）はPR更新とtarget branchへのpushで自動実行する。
`CI`（`ci.yml`）はレビューアが最終head /baseを指定して起動するFull専用であり、PR更新やmergeだけでは起動しない。
最初の `changes` はworkflow構文とCI制御を検査し、PRではmerge-baseからheadまで、pushではbeforeからafterまでの全差分を判定する。
削除と改名前後のパスも判定し、差分が取得できない場合はFullを要求する。

| Scope | 対象 | 自動CI | merge前のFull |
| --- | --- | --- | --- |
| Docs | `docs/**/*.md` と既知のroot文書。下記の実行入力を除く | workflow検査、CI制御テスト | 原則不要 |
| Verify | captureスクリプト、`tests/rendered-html.test.mjs`、説明文書の組合せ | Docsに加えchecksum、lint、型、build、unit、browser一覧照合 | 原則不要 |
| Full | アプリ、fixture、copy packet、依存関係、CIロジック、未分類パス | Verifyと同じ短い検証 | レビューアが手動実行 |

実行入力の例外は `docs/**/*copy-packet.md` と `docs/test-inputs/**` で管理し、説明文書のファイル名を一件ずつ登録しない。
Markdown以外の資料と、文書領域外の未知ファイルはFullのままである。
文書をコードから読み始める変更では、同じPRで実行入力の場所か分類を更新する。
CI制御テストは、現在unit /E2Eが直接読む文書がFullに分類されることも検査する。
これは全ての動的依存を解析する仕組みではなく、新しい読み込み機構はレビュー対象になる。

## 開発者とレビューアの分担

開発者はlint /型 /unitと、短い回帰・影響する既存経路を確認してDraft PRを提出する。
通常の提出前にローカルFull E2Eを一律には要求しない。広範囲の変更や未解決の失敗がある場合は必要に応じて実行する。
レビューアは差分と対象検証を確認し、修正が落ち着いた最終headでFullを起動する。
マイルストーンのZIP監査が必要なら、そのFullで証拠も保存し、通常Fullと証拠用Fullを重ねない。
手動起動はwrite権限のある担当者が行う運用であり、共有GitHub資格情報の間に技術的な役割分離を追加するものではない。

`ci-fast-gate` の成功は短い検証の成功を表す。
Full対象ではsummaryに **FULL CI REQUIRED** を表示し、Full成功やmerge承認とは扱わない。
GitHubのチェック一覧が緑でも、レビューアは次の受入確認を行う。

```sh
# matching repository checkout、Node >=22.13。必要ならread権限のGH_TOKENを使用。
node scripts/ci-readiness.mjs --pr NUMBER
# Docs /VerifyでもレビューアがFullを要求する場合
node scripts/ci-readiness.mjs --pr NUMBER --full
```

このコマンドはGitHub APIと全PR差分を使い、最新head /base、baseの包含、最新実行・attempt、全jobの期待結果を確認する。
Full未実行、古いhead /base、失敗 /cancel /skip、欠落 /重複 /別attemptの混在は `ready: false` またはエラーで非zero終了する。
最新実行が失敗している場合に古い成功へ戻らない。
検査後にPRを再取得し、途中でhead /baseが変わった場合も拒否する。
チェックとmergeの間に更新があれば再確認し、mergeには確認したhead SHAを指定する。
CLIが使えないレビュー環境では、同じhead /baseの全差分分類、対応workflow /event /run名、最新run /attemptの全job、最新base包含とmergeabilityをAPIで照合する。
この結果はCIだけの判定であり、独立レビューと必要なZIP監査は別途完了させる。

本変更はbranch protectionの設定を変更しない。
`ci-fast-gate` を全PRの必須チェックにできるが、それだけではFullを強制できない。
`ci-gate` を無条件の必須チェックにすると、Docs /VerifyにもFullが必要になる。
現行運用ではレビューアが上記の条件付き受入確認を担当する。

## 最終Fullの起動

1. PRの最新head SHAとtarget branchの最新base SHAを確認し、headがbaseを含むことを確認する。
2. Actionsの `CI` → `Run workflow` でPRのbranchを選び、40桁の `head_sha` /`base_sha` を入力する。
3. 証拠が必要なときは容量と監査日程を確認して `save_evidence=true` を指定する。通常はfalse。
4. `Full CI <head> / <base>` というrun名を確認し、受入確認コマンドで同一run / attemptの全10群と `ci-gate` の成功を確認する。

```sh
gh workflow run ci.yml --ref PR_BRANCH \
  -f head_sha=HEAD_SHA -f base_sha=BASE_SHA -F save_evidence=false
```

Fullは開始時と終了時にcheckout、PR branchの現行head、target branchの現行base、baseの包含を照合する。
選択branchを間違えた場合や、実行中にhead /baseが進んだ場合は受入成功にならない。
Full中は証拠に関係するcommitを追加せず、結果の追記はPR本文・レビューコメントで行う。
更新が必要ならそのheadを再レビューしてFullを起動する。
`CI`（`ci.yml`）の concurrency は同一 branch（`${{ github.workflow }}-${{ github.ref }}`）に対し `cancel-in-progress: false` とし、`queue` は既定値（`single`: 進行中 1 件 + pending 最大 1 件）を使用する。
同じ新設定を持つ Full run 同士では、後続 run が進行中の Full を自動 cancel しない。ただし旧設定（`cancel-in-progress: true`）の run と混在する間はこの抑止を保証できない。
また既定の `queue`（`single`）のため、進行中 1 件に加えて pending 1 件が待機している状態へさらに後続 run が入ると、既存の pending 1 件が cancel・置換される挙動が残る。
`scripts/lint-workflows.sh` の公式 `rhysd/actionlint` 固定を維持しており（2026-12-10 時点で公式リリースは `concurrency.queue` 未対応）、将来の `queue: max` 採用は upstream 対応後に別途判断する。
`CI fast`（`ci-fast.yml`）の更新追従用 `cancel-in-progress: true` は維持する。通常 CI（`CI fast`）と手動 Full（`CI`）は別 group のため互いを cancel しない。
[#158](https://github.com/5gmt/mind-forever-voyaging/issues/158) のコメント起点 Full 起動経路は **実装済み・未有効化**（状態 branch `ci-dispatch-state` は未初期化）であり、C1-4 の実 API 確認と限定受入が完了するまで、現行の Full 起動は引き続きレビュー担当の手動 `workflow_dispatch` のみ（設計と段階順は [Full CI コメント起動計画](plans/full-ci-comment-dispatch.md) を参照）。
ForkのPRはfast検証まで行えるが、手動Fullはbase repository内のレビュー用branchへ取り込んでから行う。

## 事前承認済み Full CI のコメント起動（#158 / C1・未有効化）

default branch 上の `.github/workflows/ci-dispatch.yml`（`CI dispatch`）と `scripts/ci-dispatch/`・`.github/ci-dispatch-policy.json` は、事前承認済みの通常 PR に対して一回限りで `CI`（`save_evidence=false` 固定）を起動する制御経路である。**初期状態では状態 branch `ci-dispatch-state` は未初期化であり、受付は常に無効（fail-closed、書込み 0 件・POST 0 件）** で停止する。コード統合によって自動初期化や自動有効化は行わない。

### 信頼境界と既定の除外条件

- 入口は `issue_comment: types: [created]` のみとし、job 起動前の粗い filter（PR かつ `/amfv full run ` 開始）の後に `scripts/ci-dispatch/cli.mjs` が Actions 環境（`GITHUB_REPOSITORY` / `GITHUB_REPOSITORY_ID` / `GITHUB_WORKFLOW_REF` / `GITHUB_WORKFLOW_SHA === GITHUB_SHA` / `GITHUB_REF` / `GITHUB_SHA`）・event repository / `default_branch`・clean checkout（`HEAD === GITHUB_SHA`）・policy 生 bytes SHA-256・`ci.yml` の `cancel-in-progress: false` を厳格照合する。PR コードの checkout・依存導入・script 実行・cache 利用は一切行わない。
- concurrency は対象 job（`dispatch-full`）単位で正式 Full とは別の repository 固定 group（`ci-dispatch-controller-${{ github.repository }}`）に `cancel-in-progress: false`・既定 `queue`（`single`）を設定する。job filter で除外される通常コメントは concurrency group に入らず pending 置換に関与しない一方、filter を通過する `/amfv full run ` コメント同士では既定の pending 1 件置換が残る。job 上限 10 分、実行 step 上限 8 分、送信応答不明時の read-only GET 照合は最大 5 分（`max_reconcile_seconds: 300`）。
- 権限は top-level `permissions: {}`、job 単位で `contents: write`（状態 branch の非 force 更新用）・`actions: write`（単発 `workflow_dispatch` POST / run 照合用）・`pull-requests: read`・`issues: read` に限定し、コメント投稿権限や長期 PAT を追加しない。
- 対象は同一リポジトリ・open・mergeable・固定 target（`codex/modern-amfv`）・base 包含済み・既存分類が `full` の通常 PR に限る。`.github/**`・`scripts/**`・`tests/ci/**`・`package.json`・`package-lock.json`・`.npmrc`・`playwright.config.*`・`next.config.*`・`eslint.config.*`・`tsconfig*.json` への追加・変更・削除・rename 前後、symlink（`120000`）、gitlink/submodule（`160000`）、不変 tree 取得の truncation や REST 突合不一致はすべて自動起動対象外（手動 `workflow_dispatch` へ戻す）。`save_evidence=true` が必要な PR も初回から手動経路を使う。

### 役割別の運用手順（C1-4 有効化後に適用）

- **レビュー担当**:
  - PR の最終 head / current base と差分を確認したうえで、既存 COMMENTED / APPROVED review 本文に専用 marker（`<!-- amfv-ci-approval:v1 ... -->`）の厳格 JSON を記載する（`decision: "authorize-full-once"`、有効期限は `submitted_at` から最大 24 時間、`evidence_required: false`、`max_dispatches: 1`、`policy_digest` は default branch の `.github/ci-dispatch-policy.json` 生 bytes SHA-256）。自然文の承認表現は解析しない。
  - 承認の取り下げは既存 review の編集ではなく、専用 marker（`<!-- amfv-ci-approval-cancel:v1 ... -->`、`decision: "revoke-approval"`、`target_review_id` 指定）を持つ新規 review で行う。
  - 同一 tuple の既存 run が終端失敗した後に再実行を認める場合は、原因調査後に直前の最新終端 run の `updated_at` より後に提出した新規 review で `previous_run_id` を明示する。
- **調整担当**:
  - 手動 Full の並走がないこと、PR の head / target base が凍結されていることを確認し、本文全体が `/amfv full run review=<review_id> digest=<raw_utf8_sha256>` と完全一致する新規コメントを 1 回投稿する（引用・前後文・編集は不可）。
  - controller の job summary は承認判定・消費判定・dispatch 判定・run 照合・次の手動操作を分離出力し、**dispatch 成功であっても `Full CI passed: false` / `Merge approved: false`** として扱う。実 Full run 完了後は従来どおり `node scripts/ci-readiness.mjs --pr NUMBER` と独立レビューで受入を判定する。
- **復旧担当（失効・取消・pending 置換・応答不明時）**:
  - 承認消費前に pending 置換等で controller が cancel された場合と、承認消費後・POST 応答不明の場合を区別する。永続台帳で未消費を確定できない限り再要求を許さない。
  - 送信応答不明（`dispatch-uncertain`）・GET 照合不一致（`dispatched-run-unverified`）・消費後 POST 前中断（`aborted-before-post`）では自動再送せず、消費済み記録と予約枠を保持したまま停止する。候補 run が 0 件でも未送信確定とみなさず、1 件でも手動起動との帰属を自動断定しない。旧 controller の終了・Actions 候補 run・手動操作有無・残余リスクを監査した個別判断として復旧を記録する（404・期限切れ・新承認だけで枠を解除せず、状態 branch 喪失時の盲目的な再初期化も禁止）。
  - 受付停止は非 force 更新で `activation.status = "disabled"` を記録し、既存の消費履歴・run ID・予約を消さず、進行中の controller / Full を自動 cancel しない。
- **C1-4 移行前提**: 状態 branch `ci-dispatch-state` の disabled 初期化、隔離 fixture での実 GitHub API 権限・非 force 競合確認、および通常 PR 1 件に限定した `pilot_restriction` 付き初回起動は、対象・回数・予算を特定した個別の実行承認後に実施する。

### C1-4 導入・検証・切戻し手順（既存純粋関数と CAS client を使用、JSON 手編集禁止）

1. **隔離 API・CAS probe（C1-4A0: `.github/workflows/ci-dispatch-probe.yml`）**
   - `workflow_dispatch` 専用（単一入力 `expected_source_sha` のみ）、1 run × 1 job × 上限 3 分（probe step 2 分・内部絶対締切 90 秒）、別 concurrency group（`ci-dispatch-probe-${{ github.repository }}`、`cancel-in-progress: false`・既定 `queue`）。
   - job の `GITHUB_TOKEN` は `contents: write`・`actions: read`・`pull-requests: read`・`issues: read` に限定（`actions: write` や長期資格情報・artifact は持たない）。本番 `.github/ci-dispatch-policy.json` は変更せず、固定 fixture branch `refs/heads/ci-dispatch-probe-158` のみ差し替えた試験用 policy copy とその digest を記録する。
   - `scripts/ci-dispatch/probe.mjs` は `GITHUB_RUN_ATTEMPT === "1"`・`GITHUB_WORKFLOW_SHA === GITHUB_SHA === expected_source_sha`・clean trusted checkout を確認し、本番 controller が使用する全読取り API（default branch ref・PR・ancestry compare・recursive immutable tree diff・reviews・files・collaborator permission・workflow runs 一覧・run・jobs）を固定履歴 PR #160 と `ci.yml` に対して検証する。transport 層 allowlist で method・URL に加えて **mutation body・固定 fixture ref・単一通常ファイル（`dispatch-ledger.json`, `100644`, `base_tree` なし）・orphan root (`parents: []`、GET で親 0 件も実検証) / CAS 単一親 S (`parents: [S]`・候補 SHA 非重複)・`force: false`** を強制し、ヘッダから応答本文完読・直接 root/parent 照会まで共有締切とバイト上限を保持する。GET 最大 128・mutation 最大 12 と絶対締切を並行 CAS A/B 間で共有し、`PATCH` の HTTP 422 は bounded GET で ref 前進を確認するまで後続の待機 mutation を止め、未前進・検証失敗・409/5xx・不正応答・transport 例外・予算超過を検知した瞬間に追加 mutation・再試行を停止する（既に送出済みの in-flight 通信は遡及取消できないため、停止は後続の新規送出遮断として扱う）。root ref 作成や CAS で応答不明となった場合も、観測済み object/ref SHA と request ID を保持したまま残余予算内で read-only GET 照合を行い、自動削除・再試行は行わない。
   - 既存 fixture ref が既に存在する場合は削除・リセット・別名再試行を行わず即停止する。試験完了後も成功・失敗にかかわらず `refs/heads/ci-dispatch-probe-158` は証跡として残す。`actions: write` による実 `workflow_dispatch` 可否は本 probe では確認せず、後続の C1-4B pilot で確認する。

2. **実イベント試験に使うコメント投稿資格情報と `GITHUB_TOKEN` 再帰抑止の違い**
   - GitHub Actions の既定 `GITHUB_TOKEN` を使って作成した `issue_comment` イベントは、GitHub 側の再帰起動抑止仕様により新しい workflow run（`.github/workflows/ci-dispatch.yml`）を起動しない。
   - したがって、C1-4A1（未初期化 `state-branch-uninitialized` / 無効 `controller-disabled` の実イベント拒否確認）および C1-4B（初回 pilot 要求・再投稿負例）で新規コメントを投稿する際は、workflow 内の `GITHUB_TOKEN` ではなく、リポジトリ権限を持つ担当者アカウントの対話的資格情報（Web UI または権限付き `gh` CLI 等）を使用する。
   - 一方、起動された controller 自身の API 読取り・状態 branch 非 force 更新・単発 dispatch は workflow 内の scoped `GITHUB_TOKEN` が実行するため、コメント投稿資格情報と controller 実行権限の検証対象を混同しない。

3. **本番台帳の disabled 初期化（C1-4A1、隔離 probe 成功後に 1 回のみ実施）**
   - 事前確認で `refs/heads/ci-dispatch-state` の不存在を確認する（既存なら停止し、再初期化しない）。
   - 信頼済み default-branch checkout から `loadPolicyFromFile` → `createDisabledLedger({ policy, policyDigest, adoptedSourceSha, now })` → `serializeLedger` で台帳を生成し、単一通常ファイル（`dispatch-ledger.json`、mode `100644`、`base_tree` なし）の tree と `parents: []` の orphan root commit を作成して `POST /repos/<owner>/<repo>/git/refs`（`ref: "refs/heads/ci-dispatch-state"`）を 1 回だけ実行する。
   - ref 作成の応答が不明な場合は、作成済みかを GET で照合するまで再 POST しない。作成後は本番 `createGitHubDispatchClient.readLedger()` で remote bytes・schema・`generation === 0`・`enabled_at === null`・`active_slot === null`・空の 3 履歴マップを照合する。

4. **限定 enable（C1-4B: 通常 PR 1 件が確定した後に実施）**
   - 本番台帳を `readLedger()` で読み出し、既存 `enableLedger(ledger, policy, { policyDigest, adoptedSourceSha, now, pilotRestriction })` を呼ぶ。初回運用では `pilotRestriction` の **5 項目すべて（`pr`・`review_id`・`head`・`base`・`mode: "full-no-evidence-v1"`）を必須指定**し、PR のみ指定や `null` を許可しない。`generation` は取得した台帳からの関数遷移に従い手動で上書きしない。
   - `validateLedger` で検証のうえ既存 `compareAndSwapLedger`（非 force）で反映し、GET で読み戻して一致を確認してから調整担当が `formatDispatchCommand({ reviewId, reviewBody })` の生成文字列を改変せず 1 回投稿する。

5. **再投稿負例と履歴保持 closeout（C1-4B）**
   - 初回 controller の終了後、同一要求の新規コメントによる再投稿負例（追加 dispatch=0、消費 review 数・既知 Full run 数の不変確認）は **可能な限り実 Full の終端後に実施**する（Full 実行中なら `known-run-still-active`、終端後なら既消費等の拒否になるため単一の reason code に決め打ちせず、元 controller の rerun は行わない）。
   - closeout は残存・待機中 controller がないことを確認したうえで本番台帳を読み直す。
     - `active_slot` が既知 run を保持したまま残っている場合: GET した exact run を `reconcileActiveSlotTerminalState` へ渡して identity・attempt・終端を検証し、続けて `disableLedger` を適用して単一の非 force `compareAndSwapLedger` で終端反映と受付停止を公開する。
     - すでに再投稿時の照合等で `active_slot === null` へ正常解放済みの場合: `tuples` / `invocations` / `consumed_reviews` に記録された終端結果と `latest_run_id` を確認したうえで、そのまま `disableLedger` を非 force `compareAndSwapLedger` で適用する。
   - いずれの経路でも `consumed_reviews`・`tuples`・`invocations`・`known_run_id` の履歴を保持し、台帳を空へ戻さない。終端確認できないまま緊急停止する必要がある場合は `disableLedger` のみを CAS し、`active_slot` と履歴を保持する（disabled 化は未解決枠の解除を意味しない）。
   - 本番台帳初期化・限定 enable・closeout の JSON は手編集せず、信頼済み checkout の `scripts/ci-dispatch/` 純粋関数（`createDisabledLedger` / `enableLedger` / `reconcileActiveSlotTerminalState` / `disableLedger` / `validateLedger` / `serializeLedger`）と `createGitHubDispatchClient` を用いて生成・検証する。

## ブラウザー検証の分配

完全検証は `verify` の成功後、独立した10 runnerで実行する。
各runnerの `workers: 1`、`fullyParallel: false`、`retries: 0` は従来どおりである。
同じ自然セッションの途中を分割したり、既存assertionを省略したりしない。

| 群 | 内容 | 件数 | T3最終Fullのjob時間 / 再配分の目安 |
| --- | --- | ---: | ---: |
| church | `church-fieldwork.spec.ts` | 10 | 14分38秒 |
| power | `power-station-fieldwork.spec.ts` | 9 | 13分22秒 |
| remaining | その他すべて。新規specも含む | 44 | 15分49秒 |
| cinema-desktop | `cinema-fieldwork.spec.ts` | 7 | 14分22秒 |
| cinema-narrow | `cinema-narrow.spec.ts` | 3 | 8分35秒 |
| home-desktop | `home-fieldwork.spec.ts` | 8 | 20分16秒 |
| home-narrow | `home-narrow.spec.ts` | 3 | 14分01秒 |
| transit-desktop | `transit-fieldwork.spec.ts`。Classic / Guided、駅のみ負例、controlled 3件 | 6 | 再配分後はテスト約16分の予測 |
| transit-desktop-actions | `transit-fieldwork-actions.spec.ts`。Actions正例 / 非録画負例 | 2 | 再配分後はテスト約15.5分の予測 |
| transit-narrow | `transit-narrow.spec.ts`。390px正例3件 | 3 | 20分17秒 |

実測の正本は [T3最終Full](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46299483694) と [Work受入記録](https://github.com/5gmt/mind-forever-voyaging/pull/134#pullrequestreview-6104721132)。旧Transit desktopは8件 / job33分27秒、全体36分02秒だった。PR #135の最終成功Full #46606624596では全体24分、全job経過時間合計9,133秒、最長Home desktopは21分13秒だった。Transit desktopは6件10分51秒、Actions群は2件13分04秒。単発の実測であり、将来の所要時間や課金額の保証ではない。

R4 では、従来の97件と追加三件を含む100件の Playwright ID を10群の一覧と照合し、欠落と重複を拒否する。
全jobの上限は35分、Playwright全体25分、browser step28分。25分でPlaywrightが終了処理に入り、28分はその外側の制限となる。setupもjob時間に含まれるので、保存の猶予を常に7分保証する意味ではない。
Matrixの `fail-fast` は無効。各自然経路は途中分割や保存状態からの再開をしない。個別ケースの上限への接近は群分配だけでは解決しない。PR #135の先行監査分担後、最終FullのGuided desktopは315.313秒 / 540秒だった。次の自然経路拡張でも余裕を測り直す。

R4 は desktop Actions 録画正例 `actions records a complete Brownline ride (desktop)` の暫定上限を660秒から540秒に戻す。
同群の非録画負例を含む七つの自然経路に 540 秒を適用する。
Actions 群の二件の個別上限の合計は 18 分で、Playwright の群上限は 25 分である。

R4 の Full 前に旧制御ケースを含む対象回帰、必要な局所確認、最終 head の Fast、独立 Sol の差分レビューと current base の取り込みを確認する。
同環境の base が 540 秒上限の 95.2% を使ったため、Work はローカル七件完走と 90% 未満の確認を Full の事前条件から外した。
Sol が修正を承認した後は、最終 head / current base の `save_evidence=true` の Full 一回で、GitHub runner の時間と受入証拠を同時に取得する。
全七自然経路の判定、各ケースと群の所要時間、終了処理、証拠の pack と upload を分けて記録する。
使用率 80% 以下を設計目標とし、90% 以上は注意表示とする。Work は終了処理と群の残余時間を含む実測を最終受入時に判断する。
Full が成功し、時間と復元証拠を受け入れられればその実行を最終証拠にする。失敗時は該当ケースと群の保存資料を調べる。 [R4 の計測手順](plans/first-simulation-review.md#時間枠) [R4 の採取結果](first-review-acceptance.md) [Work の判断](https://github.com/5gmt/mind-forever-voyaging/pull/144#pullrequestreview-6163820918)

グループ実行のreporterは期待されるcase一覧、完了結果、時間、retry、添付pathを逐次記録し、skip / retry / 期待された失敗もFull成功とは扱わない。テスト時間は保存を要求しないFullでもjob summaryに残す。通常の `npm run test:e2e` は従来の設定のまま。

```sh
node --test tests/ci/*.test.mjs
bash scripts/lint-workflows.sh
node scripts/ci-e2e.mjs --check
node scripts/ci-e2e.mjs church
# ほかの群も群名を引数に指定する。
# 従来の npm run test:e2e は全件を実行する。
```

## 診断実行の厳密選択と同一性（CI D1）

診断実行は局所的な再検証と失敗原因の切り分けのための機構であり、全群を選択した場合でも正式 Full CI や `scripts/ci-readiness.mjs` の受入へ昇格しない（`mode: "diagnostic-only"`、`acceptanceEligible: false`）。D1（[#147](https://github.com/5gmt/mind-forever-voyaging/issues/147)）では対象選択・共通 identity・reporter・local CLI runner を提供し、D2（[#148](https://github.com/5gmt/mind-forever-voyaging/issues/148)）で小容量 Tier-1 診断証拠の pack/finalize/restore を追加し、D3（[#149](https://github.com/5gmt/mind-forever-voyaging/issues/149)）で一件限定の手動診断 workflow と有界 upload を整備した。実 runner 計測（M1）は別の実行承認タスクとして分離している。

```sh
# 現行 Playwright inventory と群サマリーの一覧
node scripts/ci-diagnostic/runner.mjs --list-inventory
# 対象選択と identity 解決の dry-run（dirty ローカル作業時は --allow-dirty が必須）
node scripts/ci-diagnostic/runner.mjs --case 'player-startup.spec.ts::<title>::chromium' --allow-dirty --dry-run
# 対象を指定したローカル診断実行（新しい --output 先を指定、traceTier=tier1/tier2-lite/tier2-screens）
node scripts/ci-diagnostic/runner.mjs --group church --trace-tier tier1 --allow-dirty --output /tmp/amfv-diag-out
# zero-dependency CI 制御試験と実 Playwright プロトコル / 失敗証拠確認
node --test tests/ci/*.test.mjs
node scripts/check-ci-diagnostic.mjs
node scripts/check-ci-diagnostic-evidence.mjs
```

- **厳密な対象選択**: `scripts/ci-diagnostic/selector.mjs` は実行時の `playwright test --list --reporter=json` から `${spec.id}:${projectName}` と `file::title::project`、既存群 `groups` を解決し、固定件数を前提にしない。未知、曖昧、空、重複、group/case の重複選択、前後空白・制御文字を拒否し、元 config と一時 wrapper config の双方で直前に同一 ID 集合を再照合する。引数は argv 配列で渡し、shell 展開や remote での任意 `--config`・CLI 由来値の上書き（`--run-id` / `--run-attempt` / `--repository` / `--workflow-ref` / `--workflow-path`、不一致 `--head`/`--base`）・`--group`・複数 `--case` を許さない。
- **共通 identity と偽装防止**: `scripts/ci-diagnostic/identity.mjs` は 21 項目すべて（`schema: "ci-diagnostic-identity-v1"`、repository / head / base / actualCheckout / baseIncluded / worktreeDirty / dirtyOptIn / `executionType` / runId / runAttempt / workflowRef / workflowPath / selectorMode / `selectedIds` / `selectionCount` / `selectionDigest`（ソート済み ID 配列 JSON の UTF-8 SHA-256）/ `traceTier` / `packPolicy`）を厳格に型検証し、D2 向けに 2 KiB 上限の固定長ヘッダー射影（`buildPartHeaderIdentity`）を提供する。`traceTier` は単一入力で `packPolicy` を決定し（`tier1`→`tier1-only`、`tier2-lite` / `tier2-screens`→`tier1+bounded`）、独立 `--pack-policy` 指定は拒否する。remote 実行は信頼できる Actions 環境変数（`GITHUB_WORKFLOW_REF` / `GITHUB_REF` / `GITHUB_SHA` / `GITHUB_REPOSITORY` / `GITHUB_RUN_ID` / `GITHUB_RUN_ATTEMPT` / `REVIEWED_HEAD` / `REVIEWED_BASE`）と `origin` URL 一致へ厳格に束縛し、clean checkout・`actualCheckout === head === currentHead`・`currentBase === base`・`baseIncluded === true`・`workflow_dispatch`・通常 CI 以外の workflow path、さらに共通 identity / 2 KiB part header 双方での初期 remote profile（`tier1`・`selectorMode: "case"`・`selectionCount: 1`）を強制する。local の dirty 実行は `--allow-dirty` と provenance 記録を必須とし remote 偽装を許さない。復元・検証時の期待 identity はダウンロード済み artifact 外から独立に与える。
- **診断 reporter と非昇格**: `scripts/ci-diagnostic/reporter.mjs` は `ci-diagnostic-report.json` と `ci-diagnostic-provenance.json` のみを厳格に読み込み、壊れた診断ファイルを旧 Full の `ci-test-report.json` / `ci-provenance.json` へ fallback しない。`expected` / `results` / `selectedIds` および各ケースの `id === formatCaseId(specId, project)`・`group === groupForFile(file)`・`expected`↔`results` メタデータの一致、`expectedStatus === "passed"`、`retry === 0`、errors 空を必須とし、skip・retry・timeout・cancel・expected failure・途中終了・JSON 型不正・確定済み `outcomes.test` / `verdict` の矛盾を失敗にする。また `reportPhase`（`provisional` / `finalized`）を区別し、`provisional` が `diagnostic-passed` を名乗ることを禁止したうえで、`outcomes` に `exitStatus` / `signal` / `refCheck` / `refCheckError` / `test` / `pack` / `upload` を分離記録して runner 終了後に確定状態と verdict を永続化し、正式 `completeReport`・`evaluateRun`・`restoreEvidence` とは互換にしない。

## 小容量 Tier-1 診断証拠の pack / restore（CI D2）

D2（[#148](https://github.com/5gmt/mind-forever-voyaging/issues/148)）は本番 `scripts/ci-evidence.mjs` と独立した zero-dependency の診断証拠モジュール群（`scripts/ci-diagnostic/evidence.mjs`・`zip.mjs`・`state-capture.mjs`）であり、正式 Full の証拠削減・生成中 ENOSPC 解消（`packDiagnosticEvidence` は各 object の staging scratch を part append 直後に即時削除するが、転送/payload 上限は生成時や peak disk の上限ではない）・remote 輸送および index 自身の upload・実 remote ZIP サイズ検証（M1 の担当）に関する実検証済み主張は含まない。

```sh
# 診断証拠の pack（D1 の expected identity JSON を指定、正確な part_01..03 / index path を出力）
node scripts/ci-diagnostic/evidence.mjs pack SOURCE_DIR PACK_DIR expected-identity.json
# upload receipts とブラウザ結果の確定（独立 --expected-identity と remote --browser-outcome が必須）
node scripts/ci-diagnostic/evidence.mjs finalize PACK_DIR --expected-identity expected-identity.json --upload-results receipts.json --browser-outcome failure
# remote 復元（独立 expected identity + 外部 API metadata + ZIP digest / 実 CRC-32 / strict ZIP profile 検証が必須）
node scripts/ci-diagnostic/evidence.mjs restore --expected-identity expected-identity.json --zips-dir ZIPS_DIR --api-metadata api-artifacts.json --output NEW_OUT_DIR [--tier tier1-triage] [--path exact/path]
# local 未アップロード復元（remote identity には使用不可）
node scripts/ci-diagnostic/evidence.mjs restore --expected-identity local-expected-identity.json --index PACK_DIR/manifest.json --parts-dir PACK_DIR --allow-local-unuploaded --output NEW_OUT_DIR [--tier tier1-triage] [--path exact/path]
```

- **R4 producer 認識・4-tier 分類・添付範囲**: `scripts/ci-diagnostic/evidence.mjs` は既存の `ci-diagnostic-provenance.json` / `ci-diagnostic-report.json`・`error-context.md`・`test-failed-*.{json,png,txt}`・失敗ケースの `*-runtime-observations.json`・`*-accessibility.txt`・関連 checkpoint・`diagnostic-state*.json` と Playwright の hashed attachment copy を内容 SHA-256 で重複排除し、元パスとコピー先の双方へ復元する。D1 reporter の仕様に従い report 添付範囲を `attachmentScope: "path-backed-only"` として検証し、不正 JSON や 256 KiB 超の `diagnostic-state*.json` は `captureDiagnostics` に明示記録する。`.zip` / `.webm` は決して `tier1-triage` へ混載せず、`traceTier` の単一選択のみから packing policy を決定し、`tier1` は `tier1-only`、`tier2-lite` / `tier2-screens` は `tier1+bounded` に限る（`tier3-full` / `chunk` / `restart` / `all` / legacy Full import は対象外）。
- **有界・best-effort 状態補助**: `scripts/ci-diagnostic/state-capture.mjs` は 256 KiB ハード上限と単一 total deadline（`page.evaluate`・`writeFile`・`testInfo.attach` 全体で共有）を持ち、core metadata と `availability` を `extra` 展開による上書きから保護したうえで、`null` / `undefined` / trimmed / omitted / `timeout` を `availability`・`omittedFields` に正直に記録し（stub の最終サイズも 256 KiB 以下を自己検証）、元の assertion failure や timeout を決して上書きしない。既存 E2E 全体への hook は導入していない。
- **初期 remote profile の予算・finalize 契約・APPNOTE ZIP 上界**: payload は Tier-1 合計 16 MiB、全 payload 合計 44 MiB、最終 index 1 MiB（receipts・errors 込み）、最大 3 payload + 1 index とし、`justifyOuterZipOverhead` は pinned D3 producer 条件（commit SHA 固定 `actions/upload-artifact`、`compression-level: 0`、単一通常ファイル、`zip64ExtensibleData = 0`）の下で APPNOTE 規格由来の単一 STORE outer ZIP 上界 `262,338 + 2 * nameLen <= 262,594 B < 1 MiB` を算出し、予約総量 49 MiB 以下・実 ZIP 総量 50 MiB 未満を強制する。`buildDiagnosticUploadOutputs` は glob を使わない正確なファイル名・パスを出力し、`indexOverflow` 時または `uploadAllowed === false` 時は part 出力を空にする。`finalize` は `PACK_DIR` 外の独立した `--expected-identity`（remote は `--browser-outcome` も必須）、on-disk part の SHA/header/slice 連続性と packed provenance/report、`part_01..part_03` 以外の slot（`part_04` の `skipped` を含む）拒否、pre-upload 時の Tier-2/overflow `.bin` 掃除と `allowedBytes` headroom、receipt 後 index 更新における disk JSON と返却 manifest の完全一致を強制する（index 自体の upload と実 remote ZIP サイズ実測は M1 の対象）。`browserOutcome` が `reportSummary.verdict` と矛盾する場合、`finalize` は report verdict・step outcome・有効な part receipt（`outcomes.upload: "complete"`）を混同せず分離保持したうえで、`testComplete: false` / `uploadComplete: false` / `partial: true` と矛盾 error を記録する（意図的な failed report + `browserOutcome: "failure"` は `packComplete: true` / `uploadComplete: true` を維持）。超過時は `omitted-by-policy`・`truncated-budget`・`missing-on-disk`・`capture-error` を区別して明示的な非成功とする。
- **Strict ZIP profile、EOCD 対 CRC-32、inventory closure・部分 salvaging 境界**: index 自身は自己の receipt を埋め込まず（`receiptEmbedded: false`）、その ZIP は API metadata と実 CRC-32 で外部検証する。`scripts/ci-diagnostic/zip.mjs` の `screenZipEocd`（`screeningOnly: true, fullCrcVerified: false`）と `verifyZipCrc` / `verifyAndExtractSingleFileZip`（`zlib.crc32` 全 entry CRC-32 検証）を区別し、restore 側は strict single-regular-file ZIP profile（`versionMadeBy` / `externalFileAttributes` による Unix symlink・directory・特殊 mode 拒否、LFH/CD flags 一致、未定義 flag bit 拒否、bit-3 data descriptor 12/16/20/24 B 検証、ZIP64 EOCD `sizeOfRecord === 44`、先頭・entry 間・CD〜EOCD 間の隙間ゼロ）と呼び出し側・宣言済み `limits` の厳格調停および APPNOTE overhead 上界の再計算を強制する。完全復元時は全 entry↔object↔part 相互参照・孤立 object/part ゼロ・`compressedSize === sum(slices)`・`reportSummary`/`outcomes`/`testComplete` 完全照合・復元 report の添付再分類（`tier1-triage` 必須 file の `omitted-by-policy` 禁止）により完全 closure を証明する。remote 確定済み（receipt 保有または upload finalize 済み）および remote 復元対象の index は復元時にも明示的 `outcomes.browserOutcome` を必須とし、未指定を `success` 扱いせず拒否する（pre-upload index と区別）。また `browserOutcome` 矛盾 index は通常完全復元（`--tier` / `--path` なし）では非完全状態として拒否される一方、`--tier` / `--path` による救出復元は `bundleStatus.browserOutcomeContradiction: true` 付きで許可される。remote 復元では `--allow-local-unuploaded` や `manifest.identity` 書き換え、artifact 配下の expected identity、path traversal / symlink、未参照・重複 byte range、別 run/attempt を拒否し、失敗時は新規作成先のみ削除して既存ディレクトリには `EEXIST` で触れない。`--path` のみで metadata（provenance/report）を選択しない部分救出は他 part 欠損時でも許可し、`metadataVerification.status: "unavailable-not-selected"`・`bundleStatus.source: "manifest-unverified-report"`・`partial: true`・`acceptanceEligible: false` で区別する。

## 手動診断 workflow と有界 upload（CI D3）

D3（[#149](https://github.com/5gmt/mind-forever-voyaging/issues/149)）は正式 `CI` / `CI fast` と分離された手動専用の単一ケース診断 workflow `.github/workflows/ci-diagnostic.yml`（workflow 名 `CI diagnostic`、job ID `diagnostic-e2e`、concurrency `ci-diagnostic-${{ github.ref }}`）と支援スクリプト `scripts/ci-diagnostic/workflow-action.mjs` を追加する。

- **手動入力と権限境界**: `workflow_dispatch` のみで起動し、PR / push / comment / schedule では起動しない。入力は 40 桁の `head_sha`、`base_sha`、単一ケース指定 `case_selector`（Playwright ID または `file::title::project`）の 3 件に限る。初期 remote profile では `traceTier: "tier1"` / `packPolicy: "tier1-only"` を固定し、`trace_tier`・`pack_policy`・`group`・`selector_mode`・`config` の独立入力を受け付けない。権限は `contents: read`、action はすべて reviewed commit SHA 固定、`node-version: '22'`・`bash scripts/bootstrap-npm.sh`・`npm ci`・`fetch-depth: 0`・`persist-credentials: false` を踏襲し、`continue-on-error` や自動 retry を置かない。
- **運用締切（実効上界からの導出）・`browser` 再検査・事前 scratch 検査**: 1 job 上限 20 分、`Install Chromium` step 上限 5 分、診断 `browser` step 上限 12 分、Playwright `--global-timeout-ms 600000`（10 分・1 worker・0 retry）および post-browser 各 step（`pack` / `part_01..03` / `gate_part_02..03` / `finalize` / `upload_index` / `end_ref` / `summary`）上限 1 分とする。`job_start` から未観測の runner 初期化・終了片付けマージン 60 秒を引いた **運用予算 19 分（1,140,000 ms）** に対し、`deriveDiagnosticStagePolicy` が local step の GNU `timeout --signal=TERM --kill-after=...` 実効上界（`browser_gate` 3+2=5 秒 / `pack` 18+2=20 秒 / `gate_part_02..03` 各 3+2=5 秒 / `finalize` 13+2=15 秒 / `end_ref` 13+2=15 秒 / `summary` 8+2=10 秒）、external `actions/upload-artifact` の 1 分 YAML 上限（60 秒）、および各境界の遷移余裕 5 秒から下流残余をボトムアップで導出する。`prepare` は `5s` 遷移 + `12m` browser + `220s` post-browser = **15 分 45 秒（945,000 ms）** の残余がない場合（`setup > 3 分 15 秒 / 195,000 ms`）に `setup-incomplete` で停止し、`browser` 開始直前の `gate --stage browser` でも **940 秒** 未満なら `runner.mjs` 起動前に停止する。post-browser の必須残余は `pack` **215 秒**、`part_01` **195 秒**、`gate_part_02`/`part_02` **200 秒**、`gate_part_03`/`part_03` **190 秒**、`finalize` **115 秒**、`upload_index` **100 秒**、`end_ref` **30 秒**、`summary` **10 秒** であり、予算不足の後続 payload 等は `budget-incomplete` として打ち切りつつ `end_ref` / `summary` 用の必須テール（35 秒）を侵食しない（19 分運用予算内の有界 best-effort 制御であり、60 秒マージンを超える runner 停滞や hard cancel 時の救出は非保証）。あわせて `runPack` 開始前に isolated な preflight scratch 検査（`min(sourceBytes, 44 MiB) * 2 + 2 MiB + 128 MiB` 安全余裕）で空き容量不足（`insufficient-disk`）または sample 欠落（`scratch-check-unavailable`）を fail-closed 拒否する（時点 sample であり OS 全体の peak disk や本番 `ENOSPC` 解決を主張しない）。
- **開始/終了 ref・streaming SHA-256・失敗保持**: `start-ref` と `end-ref` の双方で `verifyRemoteGitRef`（clean worktree、`workflow_dispatch`、head/base 一致と祖先関係、`.github/workflows/ci-diagnostic.yml` の確認）を実行する。`browser` 実行起動（`browser_started=true`）後は `!cancelled()` 条件で `pack` → `part_01` → `gate_part_02`/`part_02` → `gate_part_03`/`part_03` → `finalize` → `upload_index` が動き、テスト失敗後も Tier-1 診断資料を 1 日保持で保存しつつ元の非ゼロ失敗を維持する。`verifyExactUploadSlots` と `extractDiagnosticUploadResults` は最大 3 payload + 1 index・総量 50 MiB 未満、glob 禁止・単一通常ファイル一対一指定、upload 前の streaming SHA-256 実バイト照合、`compression-level: 0`、Tier-1 混載・余剰ファイル・重複・`part_04+`・欠損/不正 receipt を拒否する。後続 payload upload が budget 不足または失敗となっても、残余が許す範囲で成功済み receipt を含む partial `manifest.json` を最後に upload するが、hard cancel や `upload_index` 予算枯渇・upload 失敗時は検証済み救出を保証しない。
- **厳格メタデータ検証（SHA-256・phase 分離・receipt 照合）と Summary 分離**: `workflow-action.mjs summary` は `expected-identity.json`・`ci-diagnostic-provenance.json`・`ci-diagnostic-report.json`（`verifyStoredVerdict: true`）・通常ファイル `manifest.json`（実サイズ・SHA-256 を finalized 経路では `finalize-meta.json` のみ、finalize 未実施時のみ `pack-meta.json` と照合し、finalized 欠落時に事前 hash へフォールバックしない／事前状態は `verified-pre-upload`・`phase: "pre-upload"` として `overallHealthy: false` に留める）および全 step outcome と part/外部 `upload_index` receipt（`artifact-id` / `artifact-digest` の構文・一致・重複・`receiptEmbedded: false`）を相互検証する。未検証・改ざん・receipt 不一致・stored verdict 矛盾・step 矛盾があれば raw report や不一致 receipt へフォールバックせず `unverified` / `null` として `summary` を非ゼロ失敗させ、自身の実行締切（`10 秒`）も `budget.postBrowser.summary` に記録する（妥当な未完了 report のみ `verified-provisional` / `diagnostic-incomplete` として誠実に報告）。`summary` は `firstUserStepToPrepareEndMs` が該当区間内の step 間ギャップを含みつつ `job_start` 前の runner 初期化や `summary` 後片付けを含まないこと（`wholeJobElapsedMs: null`）、`uniquePackedOriginalBytes` / `uniquePackedFiles`、実測・差し引き推定・未計測 `null` を分離出力する。
- **M1 実行準備と未検証範囲**: `.github/workflows/ci-diagnostic.yml` は対象 branch（`codex/modern-amfv`）へ統合されるまで `workflow_dispatch` の既定 workflow として登録されないため、未登録状態で試行しない。ローカルの policy / simulated remote 制御試験（`tests/ci/diagnostic-workflow.test.mjs`）および `actionlint` の合格は、実 GitHub Actions runner での輸送・実 API ZIP サイズ/CRC・実 `ubuntu-latest` setup 時間を検証済みと主張するものではない。D3 統合と M1（[#150](https://github.com/5gmt/mind-forever-voyaging/issues/150)）の個別 owner 実行承認後、PR head SHA を流用せず **マージ後の実際の `codex/modern-amfv` head（`HEAD_SHA`）** と `BASE_SHA` で M1 identity を再計算し、次のように単一ケース試験を起動する（対象候補 `player-startup.spec.ts`）:

```sh
gh workflow run ci-diagnostic.yml --ref codex/modern-amfv \
  -f head_sha=<MERGED_HEAD_SHA> \
  -f base_sha=<BASE_SHA> \
  -f case_selector='0b0f07da2168b059226e-40f66d13b9f11eb29103:chromium'
```


## 受入証拠が必要な実行

通常のPR /pushではbrowserを実行せず、artifactも保存しない。
手動Fullでは従来のPNG、accessibility、JSON、失敗traceを生成する。
`save_evidence=false` の場合はrunner終了後に取得できないので、必要な監査証拠は起動時に指定する。

1. 保存容量を確認し、監査担当者が1日以内に確認できる時点を選ぶ。他リポジトリとPackagesもartifact枠を使う。
2. 上記の最終Fullを `save_evidence=true` で起動する。
3. 同一成功run / attemptの全10群について、まず `playwright-<group>-<runId>-<runAttempt>-index` を取得する。中の `manifest.json` はschema、identity、全テスト結果、元fileのpath / bytes / SHA-256、重複除去したobjectと分割位置、payload artifact名 / upload ID / ZIP digestを含む。
4. `identity` のrepository / commit / base / runId / runAttempt / groupを、レビュー対象とGitHubのrun情報に照合する。索引の自己申告だけを根拠にしない。`packComplete` / `testComplete` / `uploadComplete` がすべてtrue、errorsが空であることを確認する。
5. 索引が指定する**全payload**を取得する。名前は `playwright-<group>-<runId>-<runAttempt>-<acceptanceまたはdiagnostic>-NN`。GitHub APIのsizeが256 MiB未満であること、各ZIPのSHA-256がAPI / 索引のdigestと一致すること、CRCを確認して展開する。各ZIPには同名の `.bin` が1個入る。全binをその群専用の新しいdirectoryに集める。
6. 下記コマンドで全fileを元のpathへ復元する。レビュー担当が作った期待identityと、payload hash、復元後の全file hash / sizeを検証する。報告された全添付と必須metadata、entry / object / partの相互参照・件数・byte数、全payload領域の過不足、復元したprovenance / reportと索引との一致も必須とする。未参照object / partや欠損があれば拒否し、復元開始後の検証失敗では作成した出力を削除する。復元先は存在しないdirectoryを指定し、別runのfileを混ぜない。
7. 復元した `ci-provenance.json` と各受入記録の対応表を照合し、JSON / PNG / TXT / traceなどの実体を監査する。実expiryを記録し、期限内に監査できなければ先に退避する。Transit Actions / 非録画はspec移動でPlaywrightの出力directory名が変わるので、新しい索引のcase / attachment pathを使う。過去受入記録のpathは過去runのものとして保持する。

期待identityの例（値は監査対象から独立に埋める）:

```json
{
  "repository": "5gmt/mind-forever-voyaging",
  "commit": "<reviewed 40-character head SHA>",
  "base": "<reviewed 40-character base SHA>",
  "runId": "<run ID>",
  "runAttempt": "<attempt>",
  "group": "transit-desktop-actions"
}
```

```sh
mkdir -p restored
node scripts/ci-evidence.mjs restore downloads/manifest.json downloads/parts restored/test-results expected-identity.json
# 失敗調査のみ。必要なcaseの正確なpathを1件以上指定できる。
node scripts/ci-evidence.mjs restore downloads/manifest.json downloads/parts restored/diagnostics expected-identity.json --diagnostic --path 'case-name/trace.zip' --path 'case-name/error-context.md'
```

診断用に一部だけ取得する場合は、索引の `report.results[].attachments` または `entries[].path` から必要なcaseのpathを見つける。対象entryの `object` → 一致する `objects[].id` → `slices[].part` をたどり、必要な `parts[].name` / `receipt.id` のZIPだけを取得する。各ZIPのdigest / CRCを確認して、`parts[].file` のbinをダウンロードdirectoryに置く。1つのtraceが複数partにまたがる場合、そのtraceに必要なpartはすべて取得する。

`--path` は `--diagnostic` のときだけ使える完全一致指定であり、globではない。指定file / object / upload receipt / partが欠けていれば失敗し、見つかったものだけを黙って復元しない。指定したobjectとpartの全hash、identity、headerと範囲を検証する。未選択caseの容量超過・upload失敗・ダウンロード欠損は、選択した資料の検証に影響しない。`--path` を省略すると従来どおり全diagnosticを要求するので、未完成caseがあれば失敗する。

CLIのJSON出力には `selectedPaths`、`partial`、`fullInventoryVerified`、`bundleStatus` を残す。診断は必ず `partial:true` / `fullInventoryVerified:false`。`bundleStatus` は索引に記録されたpack / test / upload状態とerrorsであり、未取得partを含めた監査完了の意味ではない。診断資料の部分復元を受入監査の代わりにはしない。

完全復元の成功は、与えられた索引と実ファイルの内部整合性を確認したという意味である。元runnerの全ファイルを索引が漏れなく記載したことを単独で証明するものではない。GitHub側のartifact ID / size / digest、ZIP CRC、全10群の対応と証拠内容の独立監査は引き続き別の受入条件とする。

失敗runでは、まず `Run browser acceptance` の最初の失敗を確認する。EvidenceのログとSummaryは `tests`、`packing`、`payload uploads` を別々に表示する。テスト不合格でも分割と全payloadのuploadは成功し得るが、finalizeは受入不可として非zeroを維持する。赤い保存stepだけを根拠にupload障害と判断しない。Summaryのpayload数はindex自身のupload成功を保証しないため、index upload stepも別途確認する。

Browser case durationsには実行時の個別timeoutと使用率を表示する。90%以上は `NEAR LIMIT` とするが、警告のために合否や上限を変えない。Elapsedは終了処理を含むため100%を超えることがある。分割はgroupの所要時間を均すものであり、1件の自然経路が個別timeoutに達する問題は解決しない。

外側の輸送ZIPと復元hashが正常でも、Playwrightが元の `trace.zip` を書き終える前に終了処理のtimeoutに達すると、元ZIP自体が未完成になる。traceを利用する前に、そのZIPの展開・CRCも確認する。回収できた個別entryによる部分調査は診断として記録し、trace全体の正常性やFull受入と混同しない。

元の `test-results/` を丸ごと1個のZIPにする方式を、索引と容量を制限したpayloadへ変更した。同じ群・資料種別内のbyte-identical fileはSHA-256で一度だけ保存し、元のすべてのpathへ復元する。各objectはgzipで圧縮し、192 MiB以下のpayloadに連続格納する。単一traceも複数payloadにまたがれる。外側の固定版upload-artifactはcompression-level 0で1ファイルだけをZIP化するため、256 MiBの輸送予算に十分な余裕を持つ。最終Fullでは実ZIPのsizeも確認する。

失敗trace、error-context、failure PNG、`test-failed-*.json` 形式の失敗時の画面計測、videoはdiagnosticのpayloadへ先に保存し、通常添付とは混載しない。保存枠は1jobにつきpayload9個＋index1個まで。一覧取得APIがページ分割される場合は全ページを取得する。Indexは16 MiB上限で、超過時は一覧を省略したことを明記する小さな失敗indexを残す。超過やupload失敗はindexに明記してjobを失敗させ、残った資料を完全な受入とは扱わない。特に1群約1.7 GiBの圧縮データに近づけば、証拠生成の測定・群の再設計が必要になる。無料枠内であることをこの上限が保証するわけではない。

保存期間は1日。失敗runでも生成済み資料とindexを可能な範囲で残すが、hard cancel、runner喪失、disk full時の保存は保証しない。診断復元は必要なdiagnostic partsだけでも行えるが、成功受入には同一run / attemptの全10群・全payload・全caseが必要。群を別attemptから寄せ集めない。必要なら全jobを再実行してattemptをそろえる。

この変更はダウンロード可能な大きさと同一fileの重複保存を扱う。`retain-on-failure` のtrace生成中のdisk使用量と、先行する長い経路を各テストが再走する計算量は別の課題として残る。旧artifactの削除は含めない。

## 2026-11-30のCI保守の運用受入

[設計・保持する保証](plans/ci-bounded-evidence.md)の運用受入は[PR #135](https://github.com/5gmt/mind-forever-voyaging/pull/135)で完了した。最終head `5d2800be094c7cfbb2817c8478d85271e4140f8d` / base `e761b3422736fbfe700cb4ce96d130d7324f2319` の[Full #46606624596 / attempt 1](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46606624596)は全13job・10群95件が成功。Workが同一attemptの全20 ZIP（599,680,508 bytes）の実取得とsize/digest/CRC、12,044元pathの全量復元、全6Home witnessと全Transit tailを含む内容監査を完了した。最大ZIPは127,378,278 bytes。独立Sol最終判定後、merge `a02d8fe80942ba2bc194236de52aa7e13b5781b8`、[merge後Fast](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46657622417)も成功。これは既存受入記録の反映で、ここでの再監査ではない。

全体24分、旧36分02秒から待ち時間約33.4%減、保存量約55.7%減。全job経過時間合計は9,430→9,133秒（約3.1%減）で、課金時間や無料枠残量の測定ではない。追加O1/O2や委譲拡大、成功済みFullの再実行は不要。当時は Actions 録画正例に660秒の暫定例外があった。R4 の評価追加後の個別上限と区間時間は [初回評価の受入](first-review-acceptance.md) を参照する。

長期的にはテスト別時間、元file / unique file / payloadのbyte数を比較する。群が20〜25分に近づくか、個別テストの上限に近づいたら原因を測る。群追加は待ち時間だけを改善し、総runner時間を減らさない。全自然経路の受入と個別境界回帰の責務を対応表に整理してから、先行経路の重複実行を減らす設計を別途審査する。

## 自動Fast導入時の確認（PR #119）

既存 `ci.yml` の手動起動を維持し、自動イベントを新しい `ci-fast.yml` へ移す。
本変更のPRでもFastが実行され、workflow構文 /policy /分配とbuild /unitを検証する。
最終のCI保守レビュー後に、このPR branchで新しいhead /base入力を指定したFullを一度実行する。
merge前にはFastだけで完了とせず、全5群と最終guardを含む実行結果を確認する。
merge後は自動Fastだけを確認し、同じ変更でFullを再起動しない。
Docs単独のfast実行とFull未実行時の受入拒否も確認し、実測をPRに残す。
変更中の短い試行にFullを挟まない。

## 2026-11-07の既存artifact整理

観測時の保存量は37件、7,032,690,456 bytesだった。
`.github/artifact-cleanup-2026-11-07.json` はそのうち36件、6,636,487,010 bytesを削除対象として固定し、独立レビューを通過したPR #114の現行artifactを保護する。
この一覧以外のartifactや、新しい実行の証拠を自動選択しない。

PR #107最終受入のZIPはActions外へ退避済みである。
397,434,042 bytes、3,592 entries、SHA-256 `a7428659eb677c88fe67699d8f34dce29bd315e3bedba8c12bef24e3e8ee3ae9` をGitHubのdigestと照合し、ZIPのCRC検査も完了した。
退避は既存の独立監査を保存する作業であり、新たな受入監査を実施したとの主張ではない。

この一覧をdefault branchへ統合したpushで `Artifact maintenance` が実行される。
削除前に全対象のID、name、run ID、size、digestを照合し、不一致なら削除開始前に停止する。
削除済みまたは失効済みの対象は再削除しないため、同じ一覧での再実行が可能である。
PRでは削除しない。
手動実行はdefault branchだけを許可し、`apply=false` が既定のdry runになる。

```sh
node scripts/cleanup-actions-artifacts.mjs
# 削除を実行する場合のみ、Actions write権限のあるGH_TOKENと --apply を使う。
```

新規保存がなければ、整理後に残る対象リポジトリの保存量は396,203,446 bytesとなる。
これはアカウント全体の無料枠残量を保証する値ではない。
削除後も既に積算されたストレージ使用量は戻らず、GitHubの使用量表示にも更新待ちが生じる。
PR #114の証拠を引き続き残す必要がなくなれば別の明示的な整理対象にする。

## 導入時の実測結果

[PR #115](https://github.com/5gmt/mind-forever-voyaging/pull/115)を2026-11-07に統合した。
以下のCI全体時間は、最初のjob開始から最後のjob終了までである。
単発の比較であり、runner性能や負荷による変動を含む。

| 実行 | CI全体 | Browser job | 結果 |
| --- | ---: | --- | --- |
| [変更前](https://github.com/5gmt/mind-forever-voyaging/actions/runs/42248061774) | 49分3秒 | 47分35秒 | 49 unit /62 browser成功 |
| [変更後](https://github.com/5gmt/mind-forever-voyaging/actions/runs/42271260614) | 18分7秒 | church 16分33秒 /power 10分55秒 /remaining 12分39秒 | 49 unit /62 browser /8 CI制御テスト成功、ci-gate成功、artifact 0件 |

変更後の検証headは `e55b1ef2bbe22c4b4c98554ab1a146d17914ea03`、mergeは `bd42170cb7e6bc2ca7bceb7d707ea53d986effec` である。
[Artifact maintenance](https://github.com/5gmt/mind-forever-voyaging/actions/runs/42276424916)は36件、6,636,487,010 bytesを削除して成功した。
処理後のAPI一覧でも、保護したPR #114のartifact `13512501098` だけが残り、1件 /396,203,446 bytesであることを確認した。

アカウント全体の課金使用量やPackagesの保存量は未確認であり、この数値は当リポジトリのartifact実容量である。
次の証拠保存前には残した#114の証拠も必要に応じて退避、整理し、次の監査に必要なZIPを保存できる容量を確保する。
明示的な手動証拠保存の実アップロードとexpiryは、今回の導入検証では未実施である。

次の容量改善候補として、退避した#107 ZIPの3,592ファイルをSHA-256で比較すると、同一内容の余分なコピーが2,465件、圧縮後合計215,875,088 bytesあった。
これは理論的な重複量であり、削除済み容量や実装済みの圧縮効果ではない。
重複除去を行う場合は、監査が参照する元の証拠パスと内容の対応を維持する別の変更として検証する。

## 映画館 F3 の負荷再配分

[CI #212](https://github.com/5gmt/mind-forever-voyaging/actions/runs/42348240196) の head `346a901acea43b6460220befb09a3c658572aa1d` は verify、power 9件、church 10件が成功した。
Remaining は53件中52件が成功し、最後のレストラン Actions /390px の実行中に35分の job 上限で打ち切られた。
Job のログは06:45:11–07:20:23 UTCで、テスト失敗の記録はない。

追加した映画館10件はすべて成功し、browser 内の所要時間は06:46:27–07:07:30 UTCの約21分4秒だった。
この時点では remaining だけ40分へ延長した。
[CI #214](https://github.com/5gmt/mind-forever-voyaging/actions/runs/42353902587)は全72件成功したが、remainingはbrowser step 35.4分 /job 36分38秒、CI全体は約38分30秒だった。
完走の確認と待ち時間の改善を分け、[CI保守の設計方針](https://github.com/5gmt/mind-forever-voyaging/pull/118#issuecomment-6707223666)に従って本PRで5群へ再配分し、40分の例外を解消する。
上表の時間は旧ログからの概算であり、新構成の実測ではない。
再配分後は全体17～20分程度への復帰を目標とするが、runnerの変動を含むため固定の合否閾値にはしない。
各群1 worker、retry 0、ci-gate、既存経路とassertion、添付、通常artifact保存なし、手動保存1日の方針を保持する。
標準public runnerの計算料金を理由に5群化を避けず、他runとの同時実行競合と手動保存容量は別途確認する。
アカウント全体の課金状況や空き枠を確認済みとは扱わない。

## ローカル対象検証の順序と保存先

Cinemaのcontrolled 3件、`restaurant-projection.spec.ts` の描画遅延回帰を先に実行し、影響する既存経路と390px経路の成功後に最終headのFull CIへ進む。
描画遅延回帰はstable bridge報告のwrapper到達だけを400ms遅らせる検証であり、自然7sessionの証拠と区別する。
再接続後は既存session /processとport 3100の終了を確認し、実行ごとに新しい `--output` を指定する。
進行中の保存先の移動、改名、削除をしない。
検証ログ、失敗時の保存先、再実行理由も残す。
