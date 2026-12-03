# 初回Simulationの正式評価とPart II冒頭への移行計画

> 計画 PR と R1–R3 は merge 済み。R4 の PR #144 は Draft/Open、Issue #139 は open。Sol が `e904603` をレビューし、Work が限定的な引用識別、観測状態を確定する条件、Full 前の計測手順を採択した。修正と再検証を経て Sol が差分を確認する。Full と最終受入は保留中。 [計画 PR #140](https://github.com/5gmt/mind-forever-voyaging/pull/140) [Sol の R4 レビュー](https://github.com/5gmt/mind-forever-voyaging/pull/144#pullrequestreview-6159724100) [Work の R4 設計判断](https://github.com/5gmt/mind-forever-voyaging/pull/144#pullrequestreview-6160007883)
>
> 実装担当: Codex Cloud。実装時は `superpowers:executing-plans` に沿って各タスクの検証とPRを分ける。通常PRは独立Chat Sol、R4の最終受入はAstra / ChatGPT Work。
>
> Root: [#29](https://github.com/5gmt/mind-forever-voyaging/issues/29)

**Goal:** 初回2041年の調査を終え、原作が録画を評価する場面を日本語で読み、Part II冒頭のCommunications Modeで通常入力へ戻る。補助9/9を原作の正式判定と照合する。

**Architecture:** Release 79の実出力に基づく限定観測とexact-leaf翻訳を使う。評価文と章の引用文で止まる二つの文字入力画面は、既存のBufferWindow内hostを使う限定projectionとして扱う。初回調査の履歴を維持し、Part II以降の未承認箇所は英語に退避する。

**Tech Stack:** 現行Next.js / React / TypeScript、Parchment bridge v3、Node >=22.13.0 / npm >=11.16.0、committed lockfile、Playwrightの指定Chromium。依存関係・配備方式の変更は含まない。

**Spec:** 本書の「範囲」「観測・履歴・入力」「自然経路とCI」が設計契約。R1が作る `docs/first-review-boundary.md` に実測による識別子、遷移、projectionの適用条件を固定してからR2以降を開始する。

## 根拠と現在地

計画baseは `a02d8fe80942ba2bc194236de52aa7e13b5781b8`（CI保守PR #135のmerge）。

- [Transit PR #134](https://github.com/5gmt/mind-forever-voyaging/pull/134#pullrequestreview-6104721132)で、同じ新規sessionの先行111入力から交通候補Aを経て、公園・非録画・通常入力までの136 line submissionsを受け入れた。6自然正例、交通のみ非録画の135入力の負例、駅のみ録画の短い負例を保持する。補助9/9は正式評価の証拠ではない。
- [CI PR #135](https://github.com/5gmt/mind-forever-voyaging/pull/135)はmerge済み。[Sol最終判定](https://github.com/5gmt/mind-forever-voyaging/pull/135#pullrequestreview-6132268901)、[成功Full](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46606624596)、[merge後Fast](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46657622417)を確認した。60 unit / 95 browser / 35 CI制御、10群。全体24分、全job経過時間合計9,133秒、証拠20 ZIP / 599,680,508 bytes。既存Workの完全復元・内容監査に帰属する値であり、本計画で再実行・再監査した値ではない。
- 同FullのGuided desktopは315.313秒 / 540秒、Actions録画正例は373.351秒 / 暫定660秒、非録画は318.702秒 / 540秒。最長群はHome desktopの21分13秒。これらは新経路の所要時間を保証しない。

以下は**historical sourceの静的確認**であり、まだ新しい経路のruntime観測ではない。

| 根拠 | 計画に必要な事実 | R1で確認すること |
| --- | --- | --- |
| `source/verbs.zil` の `V-ABORT` / `JIGS-UP` | Simulationを終えてCommunicationsへ戻り、Part Iでは録画審査開始のmessageを予約する | 実出力・mode・入力kind、残る録画、実際の待機と通知順 |
| `source/prism.zil` の `I-MESSAGE-D/E` / `MESSAGE-D-F` | 録画審査開始、待機、PEOFへの呼出しがある。待機時間はbuffer等に依存する | 一律の待機数を成功条件にせず、実通知で進む経路と有限上限 |
| 同 `I-FIRST-SIMULATION-RESULT` | 原作の9項目がそろった場合と8項目・それ以下で分岐。buffer消去も原作側で行う | 採択済み136入力で正式成功するか、交通だけ未録画なら何が不足と報告されるか |
| 同成功分岐、`CHAPTER-PRINT`、`source/globals.zil` の `CONTINUE` | 成功文→文字入力→Part IIとPoe引用→文字入力→CommunicationsのLOOK。章見出しはstatus側への描画を含む | 二つのactive inputのID/kind、Buffer/Grid、clearと再接続、実行途中の履歴・focus |
| `app/presentation-history.ts` | 現在はlocalizedなchar観測を `pristineOpening` とし履歴を初期化する | 新しい二つのchar画面をopening/restartと区別する限定変更 |

## 選択肢と採択理由

| 候補 | 利点 | 今回の判断 |
| --- | --- | --- |
| Simulation終了と通信への帰還だけ | 最小の差分 | 正式判定とその直後の入力境界を残してしまう。単独milestoneに分けない |
| 正式評価からPart II冒頭の最初の通常入力まで | 最初の調査ループを完結し、補助推定を原作と照合できる | **採択案**。二つのchar画面を含め、最初の通常入力で止める |
| Part IIの新たなSimulationや他Communications outletへ進む | 遊べる範囲が広がる | 新年・新経路・割込み・課題を同時に増やすため後続へ |

計画採択後、R1 で正式成功と交通のみ非録画の不足を実測した。 [R1 の実測](../first-review-runtime-evidence.md)

## 範囲と保持する保証

- Canonical SHA-256は `14e2fd1872c9487e2ca51a7975590358f5ca42a4b439abc39c60b6653511216d`。`.z4`、historical ZIL、QA story、既存の成功・失敗fixtureを変更しない。
- 初回2041年の採択経路、先行八課題の録画窓、交通候補A、同じfresh sessionを維持する。途中saveの注入、QA jump、別sessionの録画・履歴の移植を使わない。
- 成功の停止点はPart II冒頭の**最初の安定したCommunications Modeのline input**。心理検査、追加メッセージ探索、後続年への入場・調査は開始しない。原作がその時点までに出す内容は隠さず保存する。
- 原作の評価文を日本語表示する。新しい正式scoreや成功badgeをwrapperで合成せず、既存の補助9/9とも統合しない。評価不成立は不成立として表示する。
- UI操作は明示的なABORT、採択した単位のWAIT、呼出し後のPEOF、live char promptの続行に限る。原作によるbuffer消去を妨げず、wrapperから消去・審査・次章移行を実行しない。自動待機・自動continue・審査終了までのcountdownは追加しない。
- raw Englishの観測、英語parser command、observed leaf、未知の英語fallback、Option 2aのhost/window ownership、2bの行構造とアクセシビリティの一意性を維持する。GridWindowを翻訳・複製・幾何的にmirrorしない。
- 通常のプレイUIに診断用のcase IDや審査内部状態を表示しない。元の自由入力と原文表示への退避を維持する。
- 実saved-game RESTORE、実screen reader音声、全不足項目の自然経路、他の章、再入場後のやり直し完走、本番配備は受入外。RESTORE後不明・再入場・別章の安全なfallbackは回帰対象。

## 観測・履歴・入力の契約

初回Simulationを実際に終えたこと、審査開始・呼出し・評価結果、char停止、Part II冒頭は別の観測として扱う。既存の `InitialSimulationState.complete` は「初回の範囲を出た」ことを示すもので、正式達成には流用しない。local checklist、送信意図、地名、経過時間だけで成功を推定しない。

R1 は raw turn、status、active input と受理済みのセッション文脈を観測契約に定める。
通常の処理待ちでは送信を止め、直前に受理した段階と入力を保持する。
実際の busy 拒否、安定報告の欠落や矛盾、RESTORE や未知の再接続では該当する支援と新規翻訳 scope を失効させる。
一致する古い入力の再報告は無視する。
Simulation 内の新規 2041 年 line の受理には親が認定する初回資格を使い、狭い画面で Date が欠ける場合は同じ世代の資格を引き継ぐ。
同じ世代で受理した ABORT を起点に審査文脈を引き継ぎ、帰還後の判定には Simulation 内の初回資格を適用しない。
最初の Part II line の scope を保存したら、審査の支援を終了する。

審査の前の入力、受理済みの入力記録、操作できる送信先を変える候補は、同じ Document と世代で live target、suffix、status を照合し、履歴が受理してから確定する。
この手順は event がない `first-2041`、carry、ready 復帰にも適用する。
live と異なる遅延報告は候補を破棄し、受理済みの前の入力を保ったまま再照合まで支援を止める。
現在の live 報告の矛盾や履歴で表現できない報告は失効させる。
続行操作が `unavailable` を返した場合を含め、退避や再接続を経ても `reviewPastSimulation` を保持し、正規の opening restart まで未知の後続入力を英語で表示する。

Part II の引用は、同じ Document と世代で live と履歴が受理した直前の正式成功、異なる新規 live char ID、署名付きの Poe 四行、帰属、空行と prompt がそろう場合に限って認識する。
そのときの Grid は、正規化した `* PART II *`、厳密な先頭断片、空白のみを許容する。
観測した Grid 原文を保持し、観測、projection、重複判定、送信直前で同じ引用専用の照合を使う。
同じ入力の許容形の変化は履歴や送信予約を増やさない。 [R4 の設計判断](https://github.com/5gmt/mind-forever-voyaging/pull/144#pullrequestreview-6160007883) [境界契約](../first-review-boundary.md#part-ii-の引用を識別する条件)

R2は冒頭のWilliam Marsden引用を持つ既存openingだけをrestart判定に使い、新しいchar projectionの成功をopeningの証拠にしない。受理済みの履歴とその時点のscopeを保持する。char1→char2→lineで古いcommand echoを重複表示せず、継続の入力を偽の英語commandとして履歴へ追加しない。識別不能時はcanonicalへ退避し、正しい既存履歴を別時点の本文で書き換えない。

文字入力時は line form と移動支援を止める。
R2 は二つの対象 char に限り、確定した Document、世代、terminal ID、kind、段階と署名を送信直前に live v3 presentation と照合する。
予約から対象の native input へ Space を一回送るまでを一つの同期処理に閉じる。
同じ世代で消費した ID は再送せず、宛先が変わった場合は原作の表示と操作へ戻す。
panel、locale、再描画や同一入力の再報告は入力を送らない。
Classic の文字入力では原作の Buffer と native input が表示と操作を所有する。

R1 は観測型、二つの char の識別と重複排除、履歴と recovery、同期送信のインターフェースを R2/R4 に渡す。
`sourceLines` は受理した各 presentation で行 ID から計算する。
R2 は同期 adapter と英語での構造、R3 は実測した原文の文案、R4 は production 観測と文案の統合を担当する。
v3 の観測形式と既存 message protocol を維持する。
非同期 protocol や受入保証の変更が必要になった場合は Work の設計判断に戻す。 [境界契約](../first-review-boundary.md)

## 自然経路とCIの構成

新たな長経路7件を別に作らず、既存の次の7件の**交通帰着の検証と添付をすべて終えた後**に評価tailを接続する。既存のspec/title/project、録画引数、viewport、`transit-prefix-v1` の入口7件と6Home witnessは維持する。test名を変えてscopeの検証を迂回しない。

| 現行spec（`tests/e2e/`） | 対象 | 追加する終点 | 群 |
| --- | --- | --- | --- |
| `transit-fieldwork.spec.ts` | Classic / Guidedのdesktop正例2件 | 正式成功→二つのchar→Part IIのline | transit-desktop |
| `transit-fieldwork-actions.spec.ts` | Actions desktop正例 | 同上 | transit-desktop-actions |
| 同上 | 交通のみ非録画の135入力負例 | 原作の不足報告→Part Iのline。再入場しない | transit-desktop-actions |
| `transit-narrow.spec.ts` | Classic / Guided / Actionsの390×844正例3件 | 正式成功→二つのchar→Part IIのline | transit-narrow |

`acceptTransitMilestone` は現在のtail・全assertion・添付・prefix inventoryの完了後に元のlive contextを返す。既存添付のraw traceを136/135入力の時点で固定し、後続入力を混ぜて過去の終点を変えない。新しい `acceptFirstReviewTail` は同じpage・VM・traceと帰着時のinput IDを引き継ぎ、独立した `first-review-*` の証拠を作る。helper内でgoto/reload、設定の無条件上書き、traceの再初期化をしない。

既存95ケースのidentityとassertionを保持し、R2の短い2ケース、R4の短い3ケースをremainingへ追加するため、最終想定は**100 browser / 10群**（remaining 49、他群不変）。必要なケースが増えれば追加を明記し、100を守るために統合・削除しない。新規の長い二重経路や群増設は初期案に含めない。

Church/Cinema/HomeのD1–D3委譲はPR #135の承認範囲のまま。同一head/base/run/attemptの同controls/viewport/variantの6Home正例と全詳細証拠を解決する。Transit tailや今回の評価tailへ委譲を広げない。新tailが先行入力や録画窓を変えれば同等性が壊れるため、実装を止めて対応表を見直す。

### 時間枠

R4 では Actions desktop 録画正例の暫定 660 秒を 540 秒へ戻し、七つの自然経路に同じ個別上限を適用する。
実装 `91e0d94` の計測では Guided desktop がタイムアウトし、Actions desktop 録画正例の余裕が 11.700 秒だった。
Sol と Work がレビューした head は `e904603` であり、修正後の head と current base で計測し直す。 [採取結果](../first-review-acceptance.md) [Work の R4 設計判断](https://github.com/5gmt/mind-forever-voyaging/pull/144#pullrequestreview-6160007883)

1. 引用識別と観測確定の修正および短い回帰を先に終える。出力ディスクの使用量、空き容量、runner と server の終了を確認する。新しい出力先、Node 22、指定 Chromium、dev server、worker 1、retry 0、既存 trace 条件でそろえる。ディスク枯渇の試行は時間比較と受入の集計から除く。
2. Guided desktop を同じ環境で current base と修正 head 各一回、同じ Transit 帰着点まで比較する。head の評価 tail は別に測る。起動、prefix の各区間、Transit、評価、添付と終了処理に分け、待機やポーリング、DOM/JSON 処理、描画、添付 I/O のうち時間を占める箇所を特定する。比較で説明できない遅延が残る場合は Actions desktop 録画正例も診断する。
3. 時間の修正は実測で特定した箇所に限る。136/135 入力、録画窓、同じ live VM、既存 assertion、settled JSON/PNG/AX、D1–D3、六つの Home witness、case identity を保持する。安定した画面の取得と既存の監査分担を維持し、各セッションは途中から再開せず一回で通す。
4. 修正後の同じ head と current base の組で七つの自然経路を完走し、全体、区間、終了処理の時間を記録する。懸案の二件には個別計測を追加して、複数の値から余裕を評価する。群の見積もりには完走した経路と既存四つの desktop 短期回帰を使い、Home と remaining の所要時間も記録する。

個別上限の使用率 80% 以下を設計目標とする。
今回 Full に進む条件は、全件が 540 秒以内で成功し、Guided desktop と Actions desktop 録画正例が 90% 未満に収まる具体的な余裕を説明できることである。
使用率が 80% を超え 90% 未満の場合は、終了処理を含む複数の実測と群の余裕を Sol が差分レビューで確認する。
タイムアウトや 90% 以上が残る場合、または同じ環境で base も遅くローカルの絶対値を CI へ適用できない場合は、比較と時間を占める処理を示して Work の判断に戻す。
この条件は今回のレビューに適用する。reporter は 90% 以上を注意表示し、テスト合否は既存の判定を使う。

全 job 35 分、Playwright global 25 分、browser step 28 分、10 群、retry 0、現行 packer/restore、通常 Fast の保存なし、最終 Full の保存 1 日を維持する。
個別上限と群全体の余裕をそれぞれ評価する。 [CI 運用](../ci-operation.md)

## 受入証拠

- 6自然正例は各fresh sessionの開始space・decoder実値・先行111入力・交通帰着・評価tailを連続した要求列とinput IDで保存する。自然負例1件も同様。charはline submissionsとは別に数え、buffer消去・時計・part遷移は原作の出力として記録する。390pxで出力されない時計を補完しない。
- 各正例で、ABORT後のCommunications（日本語1回）、正式成功char、Part II引用char、最初の通常line（後3地点はJA→EN→JA）のsettled JSON/PNG/accessibilityを対にする。通知の内容・順序・langはrawとDOMで検証し、未実行のlocale反復を捏造しない。
- 成功charではS/L/M、manual scroll→panel→末尾、prompt・focus・owner/inertを確認。引用charは行・帰属・promptとlocale往復、最終lineは通常入力・history・source不変と支援のscope終了を確認する。char画面にline inputの可視性を要求しない。native Grid見出しは原文のまま残す。
- narrow の三件は 390×844 の既定 M で最初の Part II line まで通す。短い実ブラウザー回帰では引用中の S/M/L と幅変更、locale 往復、所有者と focus、二つの char ID に各一回の明示 Space を照合する。新規セッションへの引用単独投入、成功未受理、閉じ星のない別章、未知 status、本文・帰属・prompt の欠落や改変、stale ID、RESTORE と Document 交換を拒否することを確かめる。
- 自然不足負例では原作の不足項目、Part Iのままであること、通常line、成功文・二つの成功char・Part II支援が出ないことを確認する。不足のJA→EN→JAも保存する。YES/NOや再入場による修復は行わない。
- Controlledの5ケースは自然証拠とは明示区分する。すべての新添付と旧添付・委譲先を、case identity / checkpoint / source raw / input / expected outcome / 実pathで結ぶ索引をR4が作る。
- 最終Fullは修正・Solレビュー確定後のhead/current baseで `save_evidence=true`。全10群のindexと索引が列挙する**全payload**を期限内に取得し、ZIP size/digest/CRC、期待identity、厳密な全量復元、全元path、各caseとHome witnessの意味内容をWorkが独立監査する。ZIP数を20に固定せず、部分復元・診断run・別attemptを代用しない。

## タスク

| タスク | Issue | 開始条件 |
| --- | --- | --- |
| R1 正式評価のruntime採取と境界確定 | [#136](https://github.com/5gmt/mind-forever-voyaging/issues/136) | 計画PRのmerge |
| R2 二つの文字入力画面と履歴の限定対応 | [#137](https://github.com/5gmt/mind-forever-voyaging/issues/137) | R1のWork設計採択とmerge |
| R3 帰還・正式評価・章冒頭の英日文案 | [#138](https://github.com/5gmt/mind-forever-voyaging/issues/138) | R1のWork設計採択とmerge |
| R4 正式評価の統合とmilestone最終受入 | [#139](https://github.com/5gmt/mind-forever-voyaging/issues/139) | R2/R3のmerge |

R2とR3は独立に作業できるが、merge順はR2→R3にそろえてcurrent baseを維持する。R4は両方のmerge後に開始する。

```mermaid
flowchart TB
  P["計画採択"] --> R1["R1 実測と境界確定"]
  R1 --> R2["R2 文字入力と履歴"]
  R1 --> R3["R3 英日文案"]
  R2 --> R4["R4 統合と最終受入"]
  R3 --> R4
```

### R1: 正式評価のruntime採取と境界確定

**Files:** Create `scripts/capture-first-review-runtime.mjs`, `tests/fixtures/parchment-first-review-runtime-observed.json`, `docs/first-review-runtime-evidence.md`, `docs/first-review-boundary.md`。Modify `tests/rendered-html.test.mjs`、本計画、`PROJECT_STATUS.md`。既存captureからの最小限の共通化は差分と旧fixture不変を示す。

**Consumes:** Transitの採択fixtureとcapture手順、PR #135のCI契約、本書。**Produces:** 正式成功2 fresh sessions（フォームと現行assisted UIを使うもの）、交通だけ非録画の不足1 fresh session、必要な短い別probes、partial failure保存、R2/R4が共有する観測・char・history契約、R3のexact English根拠。

R1 の [実測と証拠](../first-review-runtime-evidence.md) および [文字入力と履歴の契約](../first-review-boundary.md) を参照。
[Work の採択](https://github.com/5gmt/mind-forever-voyaging/pull/141#pullrequestreview-6142856614) を受け、同期送信と処理待ちの遷移を契約に反映した。
Sol の差分確認と最終 Full、readiness を経て R1 を merge した。 [R1 の完了記録](https://github.com/5gmt/mind-forever-voyaging/issues/136#issuecomment-7332250265)

- [x] sourceを読み、ABORT→審査開始/呼出し→PEOF→評価→文字入力2回→最初の通常lineという候補をcaptureする。WAITは既存parserが受ける有限単位とし、仮上限は30回・合計150 game minutes。呼出しが出たら長く待たずPEOFへ進む。上限は採取の停止条件であり、UIの予測時計にはしない。
- [x] 2成功と1不足を独立fresh sessionで採る。positiveは既存136入力、negativeは既存135入力を保持。何を不足と報告したかを保存し、9/9から成功を仮定しない。formal success不成立時は残りの成功採取とR2/R3を止め、失敗evidence-only PRとしてWork判断を求める。
- [x] line→char→char→line、二つの文字入力の実ID、Grid/Bufferのclearと再配置、本文・quote・attribution・prompt、echoと未完了WAIT、native character、最終mode/part/inputを記録。旧line専用collectorでcharを取り落とさない。
- [x] Unit `retains first review success and missing-transit evidence` と `preserves both first review character-input boundaries` で実fixtureのprefix・要求・境界・不足を固定しRED→GREENを示す。開始前abortや不足多数は短いprobeでraw拒否/fallbackを調べ、全不足経路を増やさない。
- [x] `docs/first-review-boundary.md` に必須/optional/fallbackの原文と適用表、型/signature、二つのcharの履歴設計、UI送信規則、未知/再入場/RESTOREの失効表、prefix/tailの時間を確定する。既存2a+2bでの限定構造試験を制御browserで行い、自然採取と区別する。
- [x] lint / tsc / npm test / checksum、fixture対応・リンク・diffを確認。Solの通常レビューに加え、**新しいchar/history境界だけはWorkの設計採択**を得る。これはR2以降の開始条件。最終Full/readiness後にmergeし、失敗証拠のmergeだけではR1を完了にしない。

### R2: 二つの文字入力画面と履歴の限定対応

**Files:** Create `app/first-review-presentation.ts`, `tests/e2e/first-review-presentation.spec.ts`。Modify `app/story-presentation.ts`, `app/presentation-history.ts`, `app/PrismEdition.tsx`, `public/player-bridge.js` の対象 char 向け同期 adapter と必要最小限の host/CSS、`tests/rendered-html.test.mjs`、境界文書、plan/status。

**Consumes:** Work採択済みR1のfixture、型/signature、stage/identity契約。**Produces:** 評価charとPart II引用charの限定projection、opening/restartとの区別、line復帰、English-onlyで成立する構造・入力・history保証。R3未承認の日本語を仮採用しない。

R2 は [採択済みの同期送信と履歴の契約](../first-review-boundary.md) を実装した。
自然経路の観測を R2 の表示と操作に結び付ける作業は R4 が担当する。

- [x] Unit `review character turns do not reset opening history`、`review continuation preserves identities and rejects conflicting duplicates` を追加。冒頭だけは従来のrestart/初期化、評価charは既存history保持、rolling-prefix enrichmentと矛盾する同一IDを分ける。
- [x] R1が確定した二つのstageだけに限定し、原文全量・sourceLines・blank・引用の改行/帰属・promptを保持する。構造を一般化して全charや全chapterを受理しない。翻訳前の原文で検証できる独立単位として実装する。
- [x] 短い実 Chromium 2 件 `first-review character history boundaries` / `first-review character input and recovery` を追加する。履歴側では locale、再描画、prefix の追加時の sourceLines、opening、二つの Buffer clear、WAIT echo 一回分、owner/inert を検証する。入力側では固定済みの対象に先行する native key、二重 click とキー repeat、処理待ちと消費済み ID への遅い報告、同一 Document の host 再接続、Document 交換、欠損 fallback、二つ目の char と line 復帰を検証する。古い操作が後続入力を消費しないことを実 adapter で示す。
- [x] 対象回帰、lint、tsc、npm test、checksum、全件列挙を確認する。
- [x] Sol が R1 契約との差分をレビューし、最終 Full と readiness を経て merge した。同期 adapter で保証できない場合や、非同期 protocol または受入保証の変更が必要な場合は Work へ戻す。 [R2 の完了記録](https://github.com/5gmt/mind-forever-voyaging/issues/137#issuecomment-7338856041)

### R3: 帰還・正式評価・章冒頭の英日文案

**Files:** Create `docs/first-review-copy-packet.md`。Modify plan/status。R2との同時作業では共通文書の担当箇所を調整し、PRのbaseをmerge順に更新する。

**Consumes:** 採択R1のexact English / observation ID / event / command / input kindとwrapper surface台帳。**Produces:** R4が機械的に照合できるstory/copyと操作label・accessible name・lang・動的値の承認packet。

独立 Sol が [英日文案](../first-review-copy-packet.md) を承認した。 [文案のレビュー](https://github.com/5gmt/mind-forever-voyaging/pull/142#pullrequestreview-6143718758)

- [x] 帰還、審査通知、PEOF 入室、成功と交通不足、Part II の引用と帰属、二つの続行プロンプト、最初の通信モードの葉を、実測の段階、コマンド、入力種別と結び付けた。
- [x] 共用文案の参照先を記載した。Poe の引用は新訳し、Grid と未観測の葉は英語表示とした。
- [x] ABORT、WAIT、PEOF と Continue の visible label、accessible name、表示面、入力条件を記載した。録画要項の補助件数と原作の正式評価を分けた。
- [x] 原文と fixture、適用範囲、リンク、差分を照合した。copy packet は実行入力として Full に分類する。
- [x] R2 を含む base を取り込み、共有文書に両方の結果を反映した。
- [x] Sol が取り込み差分と CI 分類を確認し、最終 Full と readiness を経て merge した。 [R3 最終レビュー](https://github.com/5gmt/mind-forever-voyaging/pull/142#pullrequestreview-6147415842)

### R4: 正式評価の統合とmilestone最終受入

**Files:** Create `app/first-review-observation.ts`, `tests/e2e/first-review-acceptance.ts`, `tests/e2e/first-review-boundaries.spec.ts`, `docs/first-review-acceptance.md`。Modify `app/localization.ts`, `app/story-presentation.ts`, `app/presentation-history.ts`, `app/PrismEdition.tsx` / `app/StoryTools.tsx`、Transit helperと既存3spec、必要なunit/CI policy、AGENTS/CI運用/plan/status。R1 の型に沿う観測を R4 で実装し、R2 の projection と同期送信へ接続する。

**Consumes:** R1契約、R2の構造・履歴・input、R3承認文案、既存live contextと95ケース。**Produces:** boundedな帰還・評価copy/UI、6正式成功と1正式不足の自然経路、3短い境界回帰、全証拠索引と完了roll-up。

[R4 の受入記録](../first-review-acceptance.md)に、実装の対象、ケースと証拠の対応、検証済み範囲、レビュー時の残件を記録する。

- [x] Unitで `first review observes canonical results independently of the auxiliary checklist`、`first review scope expires on ambiguous recovery and later phases`、`first review copy respects event and input kind` の失敗を先に確認する。raw観測以外から成功を作らない。
- [x] 初回 2041 年の安定入力から ABORT 応答を経て審査文脈を継承し、通知、live target、直前の受理済み入力を結ぶ。処理待ちと失効を分け、実測した suffix と入力から event を生成する。英語の fallback と観測時の履歴 scope を維持し、最初の Part II line を受理した時点で初回審査の支援を終了する。
- [ ] 既存7自然caseのT3証拠を終えた後にlive contextを返し、評価tailを接続する。既存95のidentity・assertion・六つのHome witness・D1–D3保持集合を比較する。Actions録画正例の上限はこの変更で540秒へ戻し、同じheadの実測で確認する。
- [x] 短い3ケース `first-review observation boundaries` / `first-review assisted controls` / `first-review phase and recovery fallback` を追加。処理待ちと実 busy 拒否、同じ ID の矛盾、欠落と既知の古い通知、8/9 の不足、char 中の line 送信抑止、Guided の下書きと Actions の一回送信、Classic、locale、QA、RESTORE 不明、再入場、別章を固定する。
- [ ] Sol の指摘を受けて引用の限定識別と event のない候補の確定境界を修正し、対象の単体と通常アプリ経由の制御 Chromium で検証する。live と異なる未受理の `first-2041` と carry、履歴拒否、拒否後の正当な応答と ABORT、Simulation 内の初回資格喪失、続行不能後の未知ターンを確認する。R1 の自然 fixture と R2 の制御試験用 scope を保持する。
- [ ] Guided desktop の同環境 base/head 比較の後、各自然 case で settled checkpoint と要求列を記録する。交通不足例は Part I で止める。七件の完走と時間枠を同じ head/current base で確かめ、追加の個別計測と群の見積もりを Sol の差分レビューに添える。
- [ ] lint / tsc / npm test / checksum、短い回帰、影響する自然経路、CI制御と完全分配を確認し、ローカルFullを一律に重ねない。受入対応表・正確なcase/path・保持と委譲の一覧・失敗/未検証事項をまとめる。
- [ ] Sol通常レビュー後、最終head/current baseで証拠付きFullを1回行う。Workが全体受入・全10群の全量復元と内容監査を行い、readiness / behind=0 / mergeableでmerge。merge後Fast、#29報告、R4 closeを行う。最終CI/merge SHAはPRレビュー記録を正本にし、自己参照commitでFullを無効にしない。

## レビューで特に確認する条件

| 条件 | 保証を固定する担当 |
| --- | --- |
| 補助9/9でも原作は不足、またはtransport未録画なのに成功と誤表示 | R1の自然不足、R4の独立した原作結果判定 |
| 新charをopeningと誤認して過去の日本語履歴を消す | R2のhistory回帰とR4の自然連続履歴 |
| clear/rolling/同一ID/遅延で二つのcontinueを取り違える | R1の実ID採取、R2の衝突拒否と単発送信 |
| locale/panel操作でnative入力を送る、char中にline commandを送る | R2 input回帰、R4 controls回帰 |
| 初回終了後も初回Simulationの地名・操作・9/9説明を別phaseへ持ち越す | R4 phase/fallback回帰、Part II最初のline観測 |

計画 PR は説明文書のみの Docs/Fast。
R1 fixture、R2 の構造、R3 packet、R4 統合は Full の対象とする。
R4 は Work が採択した修正と時間条件を満たした差分を Sol が確認し、その後に最終 Full と Work の最終受入へ進む。
#44 の provenance 方針、配備、追加 CI 最適化は別作業として扱う。
