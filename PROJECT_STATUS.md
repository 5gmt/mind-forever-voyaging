# AMFV 日本語化プロジェクト状況

> 種別: Living roadmap / project status  
> 最終確認日: 2026-11-01

## この文書の責任範囲

この文書は、日本語化プロジェクトの現在の実装、完了した milestone、未解決課題、次の作業順を記録する。Issue や Pull Request の進行に合わせて通常の project maintenance として更新する。

これは不変条件や実装者向け規則を定める文書ではない。この文書だけで「現在どこまで進み、次に何を判断するか」を理解できることを目指す。

## 現在の到達点

日本語化は、canonical Release 79 を変更しない presentation-only localization として、opening、最初の line-input tableau、直後の `LOOK`、最初の `PEOF` Dr. Perelman office scene、同室の deterministic inspection、初回 Simulation Mode 移行、Kennedy Park の録画開始、Courthouse、新聞購入と読書、Roy’s Pagoda の食事、City Hall の会話録画、発電所の録画見学、聖ミカエル教会の長老との会話録画、映画の鑑賞録画、自宅の居間録画、公共交通の実乗車・録画・降車と公園帰着、初回 Simulation の正式評価、成功時の Part II 冒頭の最初の通常入力まで到達した。
[PR #107](https://github.com/5gmt/mind-forever-voyaging/pull/107) を merge `06e6633ff2a3572959955d320ef1e9d8477a5de4` で統合し、同じ fresh session の六課題を Classic / Guided / Actions × desktop / narrow の6経路で受け入れた。
[教会受入記録](./docs/church-fieldwork-acceptance.md)、[Sol差分レビュー](https://github.com/5gmt/mind-forever-voyaging/pull/107#pullrequestreview-5726523333)、[Work全体受入](https://github.com/5gmt/mind-forever-voyaging/pull/107#pullrequestreview-5726308616)、[#29完了報告](https://github.com/5gmt/mind-forever-voyaging/issues/29#issuecomment-6553674912)に証拠と限界を記録している。
Reading checkpoint の P2 は修正と新ZIPの独立監査を完了し、C1–C3はすべてclose済みである。
補助checklistの6/9はwrapper推定であり、原作の正式評価ではない。
PR #118では、先行六課題に続く映画館の購入、鑑賞録画、明示 OFF / LOOK、公園帰着の日本語本文と限定操作を追加した。
独立Sol通常レビュー後、[Work/Astra最終受入](https://github.com/5gmt/mind-forever-voyaging/pull/118#pullrequestreview-5815595635)と全5 ZIPの監査を完了し、merge `7e32503146a9e7454c573f6ee236448663601b8f` で統合済みである。これは既存レビュー記録の反映であり、今回のCI保守による再監査ではない。
[映画館の統合検証](./docs/cinema-fieldwork-acceptance.md)に証拠と検証状況を集約し、補助7/9を原作の正式評価と区別する。
[PR #126](https://github.com/5gmt/mind-forever-voyaging/pull/126)では同じsessionに自宅の鍵操作、居間の録画中LOOK、明示OFF、公園帰着を追加した。[独立Solレビュー](https://github.com/5gmt/mind-forever-voyaging/pull/126#pullrequestreview-6088099756)、[Work最終受入と全7 ZIP監査](https://github.com/5gmt/mind-forever-voyaging/pull/126#pullrequestreview-6091596637)を経て、merge `76f2c438e69a81d13dfba6c8fa2ab42b5598f4b9` で統合済み。H1–H3は完了し、この時点で補助8/9となった。
[PR #134](https://github.com/5gmt/mind-forever-voyaging/pull/134) は交通候補Aの実乗車・録画・降車・明示OFF・公園帰着を追加し、merge `e761b3422736fbfe700cb4ce96d130d7324f2319` で統合済み。[独立Solレビュー](https://github.com/5gmt/mind-forever-voyaging/pull/134#pullrequestreview-6104350203)、[Work最終受入・全9 ZIP監査](https://github.com/5gmt/mind-forever-voyaging/pull/134#pullrequestreview-6104721132)、[merge後確認](https://github.com/5gmt/mind-forever-voyaging/pull/134#issuecomment-7262409774)に基づきT1–T3は完了、補助9/9となった。これは既存レビュー記録の反映で、CI保守での再監査ではない。T3 の受入時点では正式九課題評価は対象外だった。

[R4 PR #144](https://github.com/5gmt/mind-forever-voyaging/pull/144) は merge `3ebd29be1ff4bedd1e0d41c6200008cc8a764d6a` で統合済み。
同じ自然 session の正式成功6経路と交通不足1経路で、承認済みの評価本文・引用・文字入力から、成功時は Part II、交通不足時は Part I の最初の通常入力までを受け入れた。
[Work 最終受入](https://github.com/5gmt/mind-forever-voyaging/pull/144#pullrequestreview-6184504182)と[完了記録](https://github.com/5gmt/mind-forever-voyaging/pull/144#issuecomment-7403641425)を正本とする。今回の CI 設計では既存監査を再実行していない。

現在到達済みの opening、Communications Mode、最初の PEOF を取り囲む wrapper UI についても、承認済みの範囲を日本語化している。これには core header、reading/play settings、introduction overlay、companion shell、PEOF SceneActions、original-package overlay、identity rail、shared story shell、visible label、accessible name が含まれる。

| 層 | 現在の日本語 coverage | 意図的に未対応の境界 |
| --- | --- | --- |
| Story presentation | opening、initial tableau、`LOOK`、PEOF arrival、7-command inspection packet、4回の `WAIT` と simulation-ready brief、security prompt、Kennedy Park entry / `LOOK`、最初の recording loop、Elm & Park 経由の 2041 Courthouse recording 往復、Main & Kennedy / Centre & Kennedy / Bodanski Square 経由の新聞購入・四段落の読書・帰着、Elm & University / Elm Underpass / Roy’s Pagoda の来店・食事・支払・公園帰着、Rockvil Centre / City Hall の到着・政府職員との会話・退場・LOOK・帰着、Elm & River / Southway & River / Bend / Wicker & River 経由の発電所到着・録画中 LOOK・明示 OFF・帰着、Main & River / Main & Church / Church Entrance 経由の聖ミカエル教会到着、長老との会話録画、退場後 LOOK、公園帰着、Museum Entrance / Cinema の購入と15分鑑賞と帰着、Southway & Park / Parkview Apartments / Hall Near Your Apartment / Living Room の開扉・居間LOOK録画・明示OFF・帰着、University駅 / Brown車内 / Junction駅での交通候補Aの乗車・録画・降車・停止・公園帰着、初回 Simulation の正式成功/交通不足評価、成功時の Poe 引用と Part II 冒頭の最初の通常入力（PR #144受入済み） | Part II 探索、再入場後の修復完走、他 fieldwork、後続年の Simulation story output |
| Wrapper UI | core header、reading/play settings、introduction、opening / Communications / PEOF companion、PEOF SceneActions、package overlay、identity rail、shared shell、初回2041年の Simulation 入場 CTA / assisted security decoder / 基本操作 / fieldwork launcher・drawer・九課題、地図の共通操作・採用経路・新聞対象操作、初回2041年 Roy’s Pagoda 限定 meal の英日 draft / 一回送信、初回2041年 City Hall の在室が確認された政府職員に限る英日 Talk・説明・draft / 一回送信、発電所往復7地点と map `power` の英日表示、教会経路4地点と map `church`、現在の在室証拠がある長老に限る main / companion の Talk と説明、初回2041年 CINEMA の入場券購入と上映室への入場、自宅経路の地名・入口map・二つの扉に限定した鍵操作・session内の居間録画推定とlive statusの言語境界、交通の限定地名・地図入口・乗降/待機操作・観測履歴と補助9/9の推定、初回正式評価の Main / companion 操作と二つの文字入力、評価本文の言語往復・読書位置の回復（PR #144受入済み） | 受入済み範囲以外の later mode / later phase 固有 UI、未承認の地名・対象・動詞、QA/debug |
| Input and actions | Guided / Action-menu の日本語表示、canonical command に解決される支援操作 | 日本語 parser input |
| Fallback | 対応済み leaf / surface の日本語表示と EN → JA → EN recovery | 未観測または未承認の内容は canonical English |

現在の実装は Parchment の raw English transcript、status、input state、表示行を観測し、wrapper 側で状態認識と presentation history の照合を行い、対応済み部分を semantic blocks として日本語表示する。入力と assisted controls は canonical English command を Parchment へ送る。

PR #19 / Issue #18 で Option 2a の host-reuse prototype を実装し、localized presentation は canonical iframe 内の live `BufferWindow` に別 DOM surface として配置されるようになった。canonical `GridWindow` と `.BufferWindowInner` は Parchment-owned のまま保持し、outer wrapper で Buffer/Grid rectangle を個別に mirror する責務は localized body path から外れた。

2a は browser/correctness gate を通過した。Parchment が `BufferWindow` 配下の child や `.BufferWindowInner` を差し替える lifecycle も、persistent host の再接続、fail-closed visual mode、accessibility ownership refresh、canonical scroll の semantic restoration として明示・テスト済みである。

PR #21 / Issue #20 では、runtime-observed の `BufferLine` 順序、input run、blank-line boundary、既存 semantic class を再利用する Option 2b を `INVENTORY` turn で検証した。plain ordinary line-input turn では、exact observed English leaf の catalog entry と fixture/browser evidence を追加する nearly data-only な expansion が可能になった。

最終方針は、Option 2a の host/window boundary を維持し、plain ordinary turn に Option 2b の observed structure を利用する **2a+2b boundary** である。opening、initial tableau、`LOOK` や structurally richer な turn は specialized projection を優先する。ordinary-turn catalog の現在の identity は exact English leaf であり、同じ English leaf に文脈依存の異なる訳が必要な場合は、より狭い identity または specialized path が必要になる。責任分界、fallback、scroll recovery、deferred alternatives の詳細は [localization presentation boundary](./docs/localization-boundary.md) に記録している。

Issue #13 で導入した Chromium Playwright acceptance は、レビューアが最終head /baseを指定した手動Fullで `verify` 成功後に10群を実行する。
PR更新とmerge後のpushは `CI fast` の短い検証を行い、Fullが必要な変更の受入は最新head /baseの `ci-gate` と全群成功を別途照合する。
説明文書は原則軽量、機械が読むcopy packet等はFullとする。監査証拠は最終Fullと同時に指定して1日保存する。

## 完了した milestone

- [PR #1](https://github.com/5gmt/mind-forever-voyaging/pull/1): canonical game を変更しない toggleable な日本語 UI/story PoC
- [PR #2](https://github.com/5gmt/mind-forever-voyaging/pull/2): canonical checksum、agent guardrails、基本 CI
- [PR #5](https://github.com/5gmt/mind-forever-voyaging/pull/5): Parchment の structured observation に基づく opening presentation
- [PR #6](https://github.com/5gmt/mind-forever-voyaging/pull/6): 最初の line-input tableau と `LOOK` までの localization
- [PR #7](https://github.com/5gmt/mind-forever-voyaging/pull/7): Playwright/Chromium real-browser harness
- [PR #11](https://github.com/5gmt/mind-forever-voyaging/pull/11): localized history、bridge v3 identity、unsupported turn fallback、RESTORE recovery
- [PR #12](https://github.com/5gmt/mind-forever-voyaging/pull/12): semantic blocks、opening enrichment、canonical status の保持
- [PR #15](https://github.com/5gmt/mind-forever-voyaging/pull/15): npm 7-day release-age cooldown、fail-closed version boundary、共通 bootstrap
- [PR #19](https://github.com/5gmt/mind-forever-voyaging/pull/19): Option 2a の canonical `BufferWindow` 内 localized host、Japanese scroll ownership、fail-closed lifecycle/accessibility handling
- [PR #21](https://github.com/5gmt/mind-forever-voyaging/pull/21): Option 2b の observed `BufferLine` / run structure を利用する plain ordinary-turn projection と runtime/browser evidence
- [PR #23](https://github.com/5gmt/mind-forever-voyaging/pull/23): Issues #22 / #17 / #14 の 2a+2b localization boundary 選定と durable decision record
- [Issue #13](https://github.com/5gmt/mind-forever-voyaging/issues/13): Chromium Playwright presentation-fidelity acceptance を独立した GitHub Actions `browser-e2e` gate として導入
- [Issue #24](https://github.com/5gmt/mind-forever-voyaging/issues/24): fresh Communications Mode の `PEOF` から Dr. Perelman office scene を exact observed-leaf catalog と既存 2a+2b path で日本語化
- [PR #28](https://github.com/5gmt/mind-forever-voyaging/pull/28) / [Issue #25](https://github.com/5gmt/mind-forever-voyaging/issues/25): header、reading/play settings、opening から最初の Communications Mode / PEOF までの wrapper-owned visible label と accessible name を EN / JA 化
- [PR #32](https://github.com/5gmt/mind-forever-voyaging/pull/32) / [Issue #30](https://github.com/5gmt/mind-forever-voyaging/issues/30): fresh PEOF baseline の deterministic inspection packet を command-qualified observed leaves と ordinary-turn projector で日本語化
- [PR #33](https://github.com/5gmt/mind-forever-voyaging/pull/33): Issue #29 の design phase を完了し、次の gameplay milestone を初回 Simulation Mode transition と最初の recording loop に選定して、4段階の execution plan を設計（Issue #29 自体は execution root として継続）
- [Issue #31](https://github.com/5gmt/mind-forever-voyaging/issues/31): 現在到達可能な四つの wrapper surface の英日 copy packet を監査、承認
- [PR #39](https://github.com/5gmt/mind-forever-voyaging/pull/39) / [Issue #34](https://github.com/5gmt/mind-forever-voyaging/issues/34): introduction overlay を日本語化
- [PR #40](https://github.com/5gmt/mind-forever-voyaging/pull/40) / [Issue #35](https://github.com/5gmt/mind-forever-voyaging/issues/35): opening、Communications、PEOF companion shell を日本語化
- [PR #41](https://github.com/5gmt/mind-forever-voyaging/pull/41) / [Issue #36](https://github.com/5gmt/mind-forever-voyaging/issues/36): PEOF-reachable SceneActions を日本語化し、canonical English command generation を保持
- [PR #42](https://github.com/5gmt/mind-forever-voyaging/pull/42) / [Issue #37](https://github.com/5gmt/mind-forever-voyaging/issues/37): original-package overlay を日本語化
- [Issue #38](https://github.com/5gmt/mind-forever-voyaging/issues/38): #31 が意図的に除外した identity rail と general story shell の英日 copy packet を監査、承認
- [PR #45](https://github.com/5gmt/mind-forever-voyaging/pull/45) / [Issue #43](https://github.com/5gmt/mind-forever-voyaging/issues/43): identity rail と shared story shell を日本語化し、最初の PEOF までの approved wrapper baseline を完成
- [PR #51](https://github.com/5gmt/mind-forever-voyaging/pull/51) / [Issue #47](https://github.com/5gmt/mind-forever-voyaging/issues/47): fresh PEOF から初回 Simulation Mode と `RECORD` → `WAIT` → `RECORD OFF` までを二つの real-browser session で capture し、9-item assignment boundary、security/date/time の dynamic fields、status/input transition を canonical English fixture として確定
- [PR #52](https://github.com/5gmt/mind-forever-voyaging/pull/52) / [Issue #48](https://github.com/5gmt/mind-forever-voyaging/issues/48): Issue #47 の runtime fixture に基づき、exact raw indentation / run identity を持つ 9-item semantic list と、rolling bridge payload の最新 turn から shell / canonical color / inner number だけを分離する active-input security prompt の narrow projection を実装
- [PR #53](https://github.com/5gmt/mind-forever-voyaging/pull/53) / [Issue #49](https://github.com/5gmt/mind-forever-voyaging/issues/49): 初回 Simulation Mode brief、security shell、Kennedy Park entry / `LOOK`、最初の recording loop の runtime-observed stable English leaves に対する日本語 copy packet を承認
- [PR #54](https://github.com/5gmt/mind-forever-voyaging/pull/54) / [Issue #50](https://github.com/5gmt/mind-forever-voyaging/issues/50): approved copy を typed catalog と二つの narrow projection に統合し、Classic / assisted の complete fresh-session route と fail-closed boundary を unit / Chromium regression coverage に追加して、初回 Simulation Mode milestone を完了
- [PR #58](https://github.com/5gmt/mind-forever-voyaging/pull/58) / [Issue #55](https://github.com/5gmt/mind-forever-voyaging/issues/55): 2041 Courthouse recording round trip を二つの fresh canonical Chromium session で capture し、stable route、optional city noise、status/input boundary、および既存 ordinary-turn structure で表現可能なことを runtime evidence として確定
- [Issue #56](https://github.com/5gmt/mind-forever-voyaging/issues/56): 2041 Courthouse 往復の exact observed leaves と wrapper-owned place name に対する日本語 copy packet を監査、承認
- [Issue #57](https://github.com/5gmt/mind-forever-voyaging/issues/57): approved copy を既存 ordinary-turn catalog と exact `currentPlace` presentation に統合し、Classic / Guided の complete fresh-session route と canonical-English fallback を browser regression で検証して、2041 Courthouse milestone を完了
- [PR #77](https://github.com/5gmt/mind-forever-voyaging/pull/77) / [Issue #67](https://github.com/5gmt/mind-forever-voyaging/issues/67): 新聞本文と初期 fieldwork UI の六作業を統合し、同一 fresh session の Courthouse → Newspaper を3 interaction modes × 2 viewports で受け入れ、N1–N3 / U1–U3 の milestone を完了

- [PR #86](https://github.com/5gmt/mind-forever-voyaging/pull/86) / [Issue #80](https://github.com/5gmt/mind-forever-voyaging/issues/80): 同一初回2041年 session の Courthouse → Newspaper → Restaurant → Kennedy Park を6経路で受け入れ、限定 meal UI と本文・地図を統合。M1–M3 / レストラン milestone を完了。

- [PR #93](https://github.com/5gmt/mind-forever-voyaging/pull/93) / [Issue #89](https://github.com/5gmt/mind-forever-voyaging/issues/89): 同一初回2041年 session の先行三課題に City Hall の会話録画、退場後 LOOK、公園帰着を追加。6経路と非録画負例、限定 actor guard、観測時 room scope を受け入れ、G1–G3 / 市役所 milestone を完了。

- [PR #100](https://github.com/5gmt/mind-forever-voyaging/pull/100) / [Issue #96](https://github.com/5gmt/mind-forever-voyaging/issues/96): 同一初回2041年 session の先行四課題に発電所の録画見学と公園帰着を追加。6経路と入口録画・施設内非録画の負例、観測時 room scope、履歴・添付実体を受け入れ、P1–P3 / 発電所 milestone を完了。

- [PR #107](https://github.com/5gmt/mind-forever-voyaging/pull/107) / [Issue #104](https://github.com/5gmt/mind-forever-voyaging/issues/104): 先行五課題に教会の会話録画と公園帰着を追加。6自然経路、非録画負例、限定人物guard、観測時room scopeを受け入れ、C1–C3 / 教会milestoneを完了。Reading証拠の不一致は修正後の実測 / PNG / accessibility と新CI ZIPで再受入した。

- [PR #118](https://github.com/5gmt/mind-forever-voyaging/pull/118) / [Issue #110](https://github.com/5gmt/mind-forever-voyaging/issues/110): 映画候補Aの先行六課題から入場券購入・15分鑑賞録画・明示OFF / LOOK・公園帰着まで、6自然正例と非録画負例を受入。F1–F3を完了し、補助7/9を正式評価と区別した。[Work最終受入と全5 ZIP監査](https://github.com/5gmt/mind-forever-voyaging/pull/118#pullrequestreview-5815595635)、[#29完了報告](https://github.com/5gmt/mind-forever-voyaging/issues/29#issuecomment-6714598772)を正本とする。

- [PR #119](https://github.com/5gmt/mind-forever-voyaging/pull/119): 説明文書の軽量分類、自動Fast / reviewer起動Full、最新head/baseのreadinessを導入。手動Fullの全5群とmerge後Fastを確認し、CI保守を完了。[最終受入](https://github.com/5gmt/mind-forever-voyaging/pull/119#pullrequestreview-5999340151)と[完了記録](https://github.com/5gmt/mind-forever-voyaging/pull/119#issuecomment-7056484992)を参照。

- [PR #126](https://github.com/5gmt/mind-forever-voyaging/pull/126) / [Issue #122](https://github.com/5gmt/mind-forever-voyaging/issues/122): 同一初回2041年sessionの先行七課題から自宅の鍵操作・居間録画・明示OFF・公園帰着まで、6自然正例と2自然負例、境界回帰を受入。H1–H3完了。[Work最終受入](https://github.com/5gmt/mind-forever-voyaging/pull/126#pullrequestreview-6091596637)と[#29完了報告](https://github.com/5gmt/mind-forever-voyaging/issues/29#issuecomment-7224587039)を正本とする。

- [PR #134](https://github.com/5gmt/mind-forever-voyaging/pull/134) / [Issue #129](https://github.com/5gmt/mind-forever-voyaging/issues/129): 同一初回2041年sessionの先行八課題から交通候補Aの録画・降車・停止・公園帰着まで、6自然正例と2自然負例、境界回帰を受入。T1–T3完了、補助9/9。正式九課題評価は含まない。[Work最終受入](https://github.com/5gmt/mind-forever-voyaging/pull/134#pullrequestreview-6104721132)と[#29完了報告](https://github.com/5gmt/mind-forever-voyaging/issues/29#issuecomment-7262404499)を正本とする。

- [PR #135](https://github.com/5gmt/mind-forever-voyaging/pull/135): Transitを10群へ再配分し、容量制限付きindex/payload輸送と厳密な復元、先行監査D1–D3の分担を整備。60 unit /95 browser /35 CI制御の成功FullとWorkによる全20 ZIPの監査、独立Sol最終判定を経てmerge済み。待ち時間24分・保存599,680,508 bytesの実測を次期計画のbaselineとする。

- [PR #144](https://github.com/5gmt/mind-forever-voyaging/pull/144) / [Issue #139](https://github.com/5gmt/mind-forever-voyaging/issues/139): 初回 Simulation の正式評価から、成功時の Part II 冒頭または交通不足時の Part I の最初の通常入力までを受入。R1–R4 完了。Sol の通常レビュー、最終 Full 100件、Work の全20 ZIP・12,534元パスの監査、merge後Fastを完了。[Work最終受入](https://github.com/5gmt/mind-forever-voyaging/pull/144#pullrequestreview-6184504182)、[完了記録](https://github.com/5gmt/mind-forever-voyaging/pull/144#issuecomment-7403641425)を正本とする。

## 現在の frontier

初回2041年の九課題の自然経路に続き、原作の正式成功評価6経路と交通不足評価1経路を受け入れた。
成功時は二つの異なる文字入力へ Space を一回ずつ送り、Poe の引用から Part II 最初の通常入力で停止する。交通不足時は Space を送らず、Part I の通常入力で停止する。
先行136/135 line入力と録画窓、同じlive VMからの ABORT → 21 × WAIT FOR 5 MINUTES → PEOF → 2 × WAIT FOR 5 MINUTES（計25 line）を保持する。
補助9/9のwrapper推定と原作の正式評価は区別する。[計画](./docs/plans/first-simulation-review.md)、[境界契約](./docs/first-review-boundary.md)、[受入索引](./docs/first-review-acceptance.md)、[Work最終受入](https://github.com/5gmt/mind-forever-voyaging/pull/144#pullrequestreview-6184504182)を参照。

機能開発の区切りとして、次は **診断CIの整備を先行**する。
[Issue #145](https://github.com/5gmt/mind-forever-voyaging/issues/145)の[試作PR #146](https://github.com/5gmt/mind-forever-voyaging/pull/146)は、[Solの最終予備レビュー](https://github.com/5gmt/mind-forever-voyaging/pull/146#pullrequestreview-6185501198)を受けて設計採択へ移行した。
[採択設計](./docs/plans/ci-diagnostic-adoption.md)に、identity、ZIP込み予算、upload/restoreの必須契約と段階別受入条件を記録した。診断は正式Fullの代替ではない。#146はDraftの研究資料、#145は追跡元としてopenを維持する。D1（[#147](https://github.com/5gmt/mind-forever-voyaging/issues/147)、[PR #154](https://github.com/5gmt/mind-forever-voyaging/pull/154) merge済み）では、`scripts/ci-diagnostic/` に厳密な対象選択、共通identity検証、非昇格reporterとlocal CLI runnerを実装し、`tests/ci/diagnostic.test.mjs` と実Playwrightプロトコル確認 `scripts/check-ci-diagnostic.mjs` を追加した。D2（[#148](https://github.com/5gmt/mind-forever-voyaging/issues/148)、[PR #155](https://github.com/5gmt/mind-forever-voyaging/pull/155) merge済み）では、D1のidentity・reporter契約に依存する小容量Tier-1中心の診断証拠pack/finalize/restore（`scripts/ci-diagnostic/evidence.mjs`・`zip.mjs`・`state-capture.mjs`）、`tests/ci/diagnostic-evidence.test.mjs`、意図的短期失敗probe `scripts/check-ci-diagnostic-evidence.mjs` を実装した。D3（[#149](https://github.com/5gmt/mind-forever-voyaging/issues/149)）では、D1/D2に依存する一件限定・Tier-1固定の独立手動workflow `.github/workflows/ci-diagnostic.yml`、`scripts/ci-diagnostic/workflow-action.mjs`、`tests/ci/diagnostic-workflow.test.mjs` と運用文書同期を実装した。M1（[#150](https://github.com/5gmt/mind-forever-voyaging/issues/150)）の実runner計測（実際のremote輸送・API ZIPサイズ/CRC・実setup時間確認）は、D3の独立レビュー・mergeおよび具体的なhead/base/case/予算に対するowner実行承認後の別段階として未着手である。

## 基本的な作業順

1. R1の原作実測・文字入力/履歴の設計、R2の英語表示と入力、R3の英日文案、R4の統合は完了。PR #141 / #143 / #142 / #144はmerge済み。R4最終判定とmergeは上記レビューを正本とし、旧失敗runを成功扱いしない。
2. [D1 / #147](https://github.com/5gmt/mind-forever-voyaging/issues/147): 診断対象の厳密選択、共通identity、reporter、local CLI runnerと非昇格試験を実装・統合済み（[PR #154](https://github.com/5gmt/mind-forever-voyaging/pull/154)）。
3. [D2 / #148](https://github.com/5gmt/mind-forever-voyaging/issues/148): D1に依存する小容量Tier-1、診断専用pack/restore、容量とreceiptの契約を実装・統合済み（[PR #155](https://github.com/5gmt/mind-forever-voyaging/pull/155)）。
4. [D3 / #149](https://github.com/5gmt/mind-forever-voyaging/issues/149): D1/D2に依存する一件限定・Tier-1の手動診断workflow、実効timeout下界から導出したsetup/browser/post-browser締切管理とscratch検査、streaming SHA-256付き一対一upload、phase/checksum・receipt照合を含む厳格summary検証、運用文書同期を実装（Draft PRで検証・レビュー中）。統合とowner実行承認後、実merge headでidentityを再計算してM1（#150）へ進む。
5. [M1 / #150](https://github.com/5gmt/mind-forever-voyaging/issues/150): D1–D3の受入・統合後、具体的なhead/base/case/予算のowner承認を得て実runner一件のupload/restore・setupを計測する。D3実装PRだけではdispatchしない。
6. [F1 / #151](https://github.com/5gmt/mind-forever-voyaging/issues/151)（正式Full失敗証拠）と[S1 / #152](https://github.com/5gmt/mind-forever-voyaging/issues/152)（setup信頼性）はM1後の別設計・別審査。正式Fullの成功証拠・readinessを保持し、timeout延長や自動retryを先行導入しない。
7. [#158](https://github.com/5gmt/mind-forever-voyaging/issues/158)（事前承認済み Full CI のコメント起動）: 協調的な担当者間の誤操作防止として C1（[段階導入計画](./docs/plans/full-ci-comment-dispatch.md)）を採択し、C1-1〜C1-4 の順で進める。F1 (#151) / S1 (#152) とは技術的な先行依存がない一方、C1 初期 profile は CI 制御変更を除外するため F1/S1 実装 PR の Full は引き続き手動経路を使う。C1-1（[PR #159](https://github.com/5gmt/mind-forever-voyaging/pull/159) merge `7632f8e94564eca70bbb7feac4b6b02f1f27c6df`）で `.github/workflows/ci.yml` を `cancel-in-progress: false`（既定の single pending queue）へ更新し、公式 `rhysd/actionlint` 固定を維持した（将来の `queue: max` は upstream 対応後に別途判断）。C1-2/C1-3（[PR #160](https://github.com/5gmt/mind-forever-voyaging/pull/160) merge `15bf3f1825eb37fb1ea1030e131a26aeb5cf96fd`、最終手動 Full [#48726702144](https://github.com/5gmt/mind-forever-voyaging/actions/runs/48726702144) / attempt 1、merge 後 Fast [#48731123972](https://github.com/5gmt/mind-forever-voyaging/actions/runs/48731123972)）で、委譲 policy・承認/取消/コメント parser・不変 diff/mode 検証・双方向閉包台帳・固定 API クライアント・bare Git 非 force CAS・default-branch 信頼実行 CLI および無効既定の controller workflow（`.github/workflows/ci-dispatch.yml`）を無効状態で統合した（**実装済み・未有効化**、`ci-dispatch-state` は未初期化）。C1-4A0（準備 PR）では既存 controller・本番 policy・正式 Full を変更せず、隔離 3 分 API/CAS probe（`.github/workflows/ci-dispatch-probe.yml`・`scripts/ci-dispatch/probe.mjs`・`tests/ci/dispatch-probe.test.mjs`）と初期化・限定 enable・履歴保持 closeout 手順を整備する。実 `GITHUB_TOKEN` 権限・実 ref CAS・実イベント拒否・本番 disabled 初期化（C1-4A1）および通常 PR 1 件の限定 pilot（C1-4B）はいずれも未実測・個別承認待ちであり、完了まで #158 を運用完了として close しない。

Part IIの調査・心理検査、他路線、再入場後の修復完走、後続年、他Communications outletは後続候補。Unknown output、RESTORE不明の英語fallbackを保持し、実saved-game RESTORE、実screen reader音声、本番配備、390pxで原作が出力しない時計や完全なPart見出しを検証済みと扱わない。[#44](https://github.com/5gmt/mind-forever-voyaging/issues/44)は独立して扱う。

## 現在の開発・配備状況

- Source of truth は GitHub repository の default branch `codex/modern-amfv` である。
- Current delivery baseline は Next.js static export と Netlify である。
- [PR #3](https://github.com/5gmt/mind-forever-voyaging/pull/3) の ChatGPT Sites adapter は、owner-only preview のための draft experiment であり、現在の baseline には含まれない。
- Repository は Node.js/npm の version boundary、committed lockfile、`npm ci`、7-day `min-release-age` を採用している。
- CIは説明文書 /Verify /Fullの必要性を分類する。新しい説明Markdownは原則軽量とし、copy packetと `docs/test-inputs/**` を実行入力として管理する。自動 `CI fast` は短い検証だけを行い、レビューアが最終head /baseの手動Fullを起動する。merge後の自動Fullと提出前の一律ローカルFullは廃止する。`ci-fast-gate` の成功とFull受入を区別し、`scripts/ci-readiness.mjs` で現行head /baseと全jobを確認する。`CI`（`ci.yml`）は同一 branch に対して `cancel-in-progress: false`・既定の single pending queue を採用し、新設定の run 同士では進行中 Full を自動キャンセルしない（pending 1 件の置換および旧設定 run 混在時の非保証は残る）。`CI fast`（`ci-fast.yml`）の `cancel-in-progress: true` は維持する。[#158](https://github.com/5gmt/mind-forever-voyaging/issues/158) のコメント起動 controller（`.github/workflows/ci-dispatch.yml`・`scripts/ci-dispatch/`・`.github/ci-dispatch-policy.json`）は [PR #160](https://github.com/5gmt/mind-forever-voyaging/pull/160) で無効状態統合済みであり、C1-4A0 で隔離 API/CAS probe（`.github/workflows/ci-dispatch-probe.yml`・`scripts/ci-dispatch/probe.mjs`）と運用手順を整備した（`ci-dispatch-state` 未初期化・受付無効で fail-closed 停止）。C1-4A1/B の実サービス検証と受入までは引き続き手動 `workflow_dispatch` が唯一の稼働 Full 経路である（[計画](./docs/plans/full-ci-comment-dispatch.md)）。
- #114 merge後の49 unit /62 browser testsを維持し、映画F3で3 unit /10 browserの回帰を追加した。さらに[CI保守の修正依頼](https://github.com/5gmt/mind-forever-voyaging/pull/118#issuecomment-6707223666)に対応し、共有Restaurant helperの描画遅延回帰1件を追加した。H1でunit回帰を1件、H3でunit回帰を2件とbrowserテストを11件追加し、アプリの検証対象は55 unit /84 browserとなった。T1 の失敗と完走の fixture 回帰、T3 の観測・録画・翻訳の回帰とブラウザー11件を加え、60 unit /95 browserとなった。R1 と R2 で unit を各2件、R2 で browser を2件追加して64 unit /97 browserとなった。R4統合後は69 unit /100 browser /36 CI制御。CI D1（#147）で診断対象の厳密選択、共通identity、local/remote偽装防止、非昇格reporterと旧Full非fallbackの回帰8件を追加し、69 unit /100 browser /44 CI制御となった。CI D2（#148）で小容量Tier-1 pack/finalize/restore、4 tier分類、予算超過・3 part境界・finalize独立検証・inventory closure・limit調停・矛盾browserOutcome救出とremote outcome必須検証、厳密single-regular-file ZIP profileとEOCD対CRC-32、remote API/ZIP検証、有界状態captureとCLIの回帰12件を追加し、69 unit /100 browser /56 CI制御となった。CI D3（#149）で手動workflowポリシー・非昇格、setup予算超過の `setup-incomplete` 遮断、一対一upload slot・streaming SHA-256・glob/混載/4 part拒否、擬似remote成功/失敗・partial upload救出・receipt欠落・index upload失敗、開始/終了ref移動・dirty拒否・cancel挙動、GNU `timeout` 実効上界からボトムアップ導出したbrowser/post-browser締切ゲート・preflight scratch容量検査、および厳格report/manifest SHA-256/receipt相互検証（raw/pre-upload fallback禁止・phase区別・stale metadata矛盾検出）の回帰8件を追加し、69 unit /100 browser /64 CI制御となった。C1-1（#158）で Full/Fast 競合方針と正式 Full 契約維持の回帰1件を追加し、69 unit /100 browser /65 CI制御となった。C1-2/C1-3（#158）で承認・取消・コメント parser と不変 diff/mode 検証、永続台帳の双方向閉包・at-most-once 状態遷移、bare Git 非 force CAS・障害注入・消費後再検証、固定 API クライアント境界、および default-branch controller workflow 信頼境界・disabled/未初期化 fail-closed・例外時非捏造/非漏洩 summary の回帰19件を追加し、69 unit /100 browser /84 CI制御となった。C1-4A0（#158）で隔離 API/CAS probe workflow 契約、method/URL/mutation body/固定 fixture ref/tree/parent/force=false allowlist、ヘッダ〜応答本文完読を通じた実タイマー締切・バイト上限、並行 CAS 間の共有予算・未解決 422 ゲート・応答不明時即時停止・root 作成不明時の read-only 照合、および完全読取り権限・親 0 件/非重複 SHA・不正入力サニタイズの回帰8件を追加し、69 unit /100 browser /92 CI制御となった。CI制御は分類、起動条件、参照先、受入判定、時間枠、証拠の分割・復元・欠損拒否、診断対象選択・共通identity・非昇格・診断pack/restore境界・手動診断workflow制御、Full/Fast 競合方針、事前承認コメント起動の契約・台帳・信頼境界・隔離 API probe 境界を検証する。Browserはchurch 10件 /power 9件 /remaining 49件 /cinema-desktop 7件 /cinema-narrow 3件 /home-desktop 8件 /home-narrow 3件 /transit-desktop 6件 /transit-desktop-actions 2件 /transit-narrow 3件で、各1 worker、retryなし。全job上限35分、Playwright全体25分、browser step28分。R4統合でdesktop Actions録画正例の暫定660秒を撤廃し、七つのTransit自然経路はいずれも540秒。未知の spec はremainingに入り、実際のPlaywright一覧照合で欠落と重複を検出する。
- R4最終[Full #47276092256](https://github.com/5gmt/mind-forever-voyaging/actions/runs/47276092256)はattempt1、13 jobs /100 browser成功。既存Work監査が全20 ZIP /619,297,818 bytes、12,534元パスを検証し、自然経路最長389.165/540秒、最長群1,180.319/1,500秒、pack/upload4–9秒を記録した。[Merge後Fast #47282203713](https://github.com/5gmt/mind-forever-voyaging/actions/runs/47282203713)も成功。これは既存受入結果の反映であり、本設計での再実行・再監査ではない。
- [診断CI採択設計](./docs/plans/ci-diagnostic-adoption.md)に基づき、D1（#147）で診断対象選択・共通identity検証・非昇格reporter・local CLI runnerを実装・統合し、D2（#148）で小容量Tier-1のpack/finalize/restore契約を実装・統合し、D3（#149）で一件限定・Tier-1の手動診断workflow（`.github/workflows/ci-diagnostic.yml`・1 job20分 / 運用19分・実効上界導出型のsetup/browser/post-browser締切管理とpreflight scratch検査・最大3 payload+1 index総量50 MiB未満・1日保存枠・manifest SHA-256とreceipt照合を含む厳格summary検証）と運用文書を整備した。現行CIの分類・受入・正式artifact保存方式とworkflowは未変更であり、実GitHub Actions runner上の輸送・API ZIPサイズ/CRC・実setup時間確認はM1（#150）の未検証範囲に残る。またD2/D3の制限は正式Full生成中のENOSPC解決やR4既知不具合の再現を主張しない。
- 通常のPR /pushは成功時も失敗時もartifactを保存しない。独立受入は最終head /baseの手動Full実行で `save_evidence=true` を指定し、同一run /attemptの全10群のindexと全payloadを1日以内に監査する。元fileをhashと索引全体の整合性検証付きで復元し、head /base /run /attempt /groupと証拠パスを照合する。診断時はexact pathの部分復元を許すが、完全受入とは区別する。Payloadは各192 MiB以下、同じ内容は重複除去し、追加npm依存なしで固定版upload-artifactを使う。初回Full #46352149210はActions個別540秒timeout、対象限定660秒を承認後のFull #46394252788はGuided desktop個別540秒timeoutで、ともに94/95成功・受入不可。失敗traceの分割輸送・hash一致復元は確認できたが、元trace ZIPは未完成で、終了処理にもtimeoutを記録した。CIはテスト合否と保存成否を分離表示し、個別timeout使用率を記録する。承認済みの監査分担を実装し、Transitの先行111入力と6地点の状態を同じ自然sessionで検証する構成にした。PR #135の先行経路監査D1–D3実装はSolの独立差分レビューで承認済み。指定環境の単一ケース診断は成功し、Solの結果監査とWorkの時間余裕の判断を完了。最終[Full #46606624596](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46606624596)は全10群95件成功し、Workが全20 ZIP、12,044元pathの厳密な復元、全6Home witnessとTransit tailを含む独立内容監査を完了した（[調査・設計記録](./docs/plans/ci-bounded-evidence.md)、[受入正本](https://github.com/5gmt/mind-forever-voyaging/pull/135)）。merge後[Fast #46657622417](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46657622417)も成功。本計画による再監査ではない。[CI運用](./docs/ci-operation.md)に分類基準と実行手順を記録した。
- [PR #119の最終手動Full](https://github.com/5gmt/mind-forever-voyaging/actions/runs/44807419513)は52 unit /73 browser /15 CI制御テストが全成功。Merge後の[Fast](https://github.com/5gmt/mind-forever-voyaging/actions/runs/44816683069)は約2分22秒で成功、artifact 0件、Fullの重複起動なし。条件付きFullは運用上のmerge gateであり、branch protectionの強制は追加していない。
- H3の[最終Full](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46000628519)は55 unit /84 browser /15 CI制御テストが全成功、全7 ZIP（991,929,960 bytes）を監査済み。Merge後の[Fast](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46042700136)も成功し、artifactは0件、Fullの重複起動なし。これは既存受入結果の反映であり、この計画変更での再実行・再監査ではない。
- T3の[最終Full](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46299483694)は60 unit /95 browser /16 CI制御成功。既存Workレビューが全9 ZIP（1,354,130,246 bytes）を監査し、merge後[Fast](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46308441794)成功、artifact 0件を記録している。旧Transit desktop job33分27秒、全体36分02秒を本保守の比較起点とする。PR #135の最終成功Fullは全体24分、全job経過時間合計9,133秒、ZIP総量599,680,508 bytes。旧Fullの9,430秒からの減少は約3.1%であり、待ち時間短縮33.4%や保存量減55.7%と同率の計算費用削減ではない。単発の実測で、課金時間・無料枠残量・usage削減量は測っていない。
- #119で未実施だったDocs-only FastはHome計画PRの[実run](https://github.com/5gmt/mind-forever-voyaging/actions/runs/45940995335)で確認済み。保存時provenanceのbaseもH3の[全7 ZIP独立監査](https://github.com/5gmt/mind-forever-voyaging/pull/126#pullrequestreview-6091596637)で確認済み。
- [PR #107最終CI](https://github.com/5gmt/mind-forever-voyaging/actions/runs/41267285902)は全件成功し、browser step38分21秒 /job39分50秒だった。初回full runのjob45分15秒を根拠として旧35分上限を50分に変更した。
- Workが監査した[artifact #13068194532](https://github.com/5gmt/mind-forever-voyaging/actions/runs/41267285902/artifacts/13068194532)は397,434,042 bytes /3,592 entries。2026-11-07の整理に先立ち、ZIPをActions外へ退避し、元のdigestとの一致とCRCを確認した。
- 2026-11-07のCI保守で、映画実装とは別に実行分類と3群分散を導入した。自然経路、assertion、添付の生成、canonical artifactは保持する。[CI保守 PR #115](https://github.com/5gmt/mind-forever-voyaging/pull/115)は全49 unit /62 browser成功と独立差分レビュー後にmerge済み。CI全体は直前の49分3秒から18分7秒となった。レビュー済みの旧artifact 36件を削除し、PR #114の証拠1件 /396,203,446 bytesを保持している。実測値と未検証事項は[CI運用](./docs/ci-operation.md)に記録した。

## 更新の契機

次の場合にこの文書を更新する。

- implemented player-facing coverage が追加、削除された
- milestone が完了、置換、または取り下げられた
- frontier となる Issue、作業順、依存関係が変わった
- current implementation、CI、dependency policy、delivery baseline の説明が実態と合わなくなった

更新責任と review timing は `AGENTS.md` の `Project status maintenance` に従う。個別 task の acceptance criteria、設計比較、検証ログはこの文書へ複製せず、その Issue、Pull Request、design note に残す。
