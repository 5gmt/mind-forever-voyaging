# Transit実装受入後の時間余裕の判断

現在の状態: [単一ケース診断 #46598471418](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46598471418)は成功し、[Solの結果監査](https://github.com/5gmt/mind-forever-voyaging/pull/135#pullrequestreview-6127088433)を通過した。Workは下記の完了判断により性能設計を閉じ、追加のO1/O2や診断反復を行わず、通常PRの最終Fullへ進む。以下の設計時の保留記述は履歴として保存する。

## 診断結果とWorkの完了判断（2026-12-01 JST）

| 項目 | 結果 |
| --- | --- |
| 実行 | run `46598471418` / attempt 1、単一diagnostic job成功、wall 8分37秒 |
| source / reviewed PR / diagnostic | `d8b851e028589ddd389e24b1f36ad67f360a3728` / `f0185144bec091c70dca1dbaee3953da2fd67ff5` / `f100f0e497bae2c424f4e59c9202b1caaf39694c` |
| base | `e761b3422736fbfe700cb4ce96d130d7324f2319` |
| 実runtime | Node22.23.5 / npm11.17.0 / Playwright1.62.1 / 既定headless-shell Chromium151.0.7922.34 rev1234 / ubuntu26 image20261122.9.1 |
| 対象case | Guided desktop録画正例1件、passed / retry0 / 個別上限540秒 |
| case時間 | **413.110秒、使用率76.50%、上限まで126.890秒（23.5%）** |
| 設計目標との比較 | 432秒を18.890秒下回った |
| phase | throughPower106.910、Church46.580、Cinema48.448、Home53.239、Transit157.707秒。prefix255.177秒、D1–D3のaudit29.269秒 |
| 診断artifact | ID `15462338862`、1,208,403 bytes、1 artifact / 1日保持 |
| API / 実ZIP SHA-256 | `e9edad0c0aaaea79d167538bd96a322b8e24016e5493ce257bb76680f9f2f2c8` |

Workはrun/job/stepとartifactのGitHub API、実行ログのruntime・成功・upload receiptを直接確認した。ZIPの実取得、CRC、9 exact files、manifest内8 fileのsize/hash、6地点のsource/raw/要求列/ID/録画/日本語/M17/focus/draft/panel/PNG前後の記録の監査は、上記Solレビューに帰属する。Workが同じZIPを再取得・再監査したとは扱わない。

診断JSONにPNG/traceや完全なruntime observation、Home6委譲先の内容は含まれない。229添付 / 41,769,255 bytesはrunnerの添付報告であり、1.2 MBのZIPが全証拠を保存した意味ではない。Solが確認したnormalized requestのhash一致は、fixture全体の独立再取得・replayの代わりではない。これらの意味内容と全原本は最終Fullで監査する。

同じ実行コードのCloud計測より約103–104秒短いが、browserとrunner等の環境差を合わせた結果であり、追加最適化による短縮ではない。一回の成功で再現性を保証しない。一方、指定環境で設計目標を満たし126.890秒の余裕が得られたため、**現時点の実行時間を理由とするFull保留を解除するのに十分**と判断する。最終head/base/Fast確認後に通常Fullを1回行う。O1/O2、先行監査の追加委譲、変更なし診断の再実行は行わない。

### Actions例外の再評価

**desktop Actions録画正例の660秒例外は、本PRの最終Fullとmerge後の当面の運用でも維持する。** 非録画負例と他の個別上限は変更しない。代表的なActionsの指定環境での新実測はまだなく、旧Cloud測定482.934秒は540秒の89.4%だった。Guidedの良好な結果を別caseの解除根拠にしない。これは既にOwner承認された例外の継続判断であり、新たな延長ではない。

最終FullではActionsについて660秒に対する使用率だけでなく、540秒換算の余裕も記録する。解除は次の自然経路拡張前に見直し、通常の次の検証機会へ組み込む。成功Full直後に上限一行だけを変更して同じFullを取り直す運用にはしない。near-limit / 超過時は再延長・無変更rerunで救済せず、原因と設計を再評価する。

### 最終Fullの条件

- 本完了記録を通常PRへ反映し、`d8b851e` 以降は説明文書だけであること、診断workflowが混入していないこと、current baseを含むこと、mergeableと最新Fast成功を確認する。exact final head/baseとWorkの実行可判断はPR本文に記録する。
- 起動先は `codex/ci-bounded-evidence` の通常 `.github/workflows/ci.yml`。診断branchではない。保存余力と1日以内の監査を確保し、`head_sha` / `base_sha` / `save_evidence=true` で1回実行する。
- 全13 job・10群95件が同じphysical run/attemptで成功し、skip/retryなし、最終gateまで完了すること。未測定のClassic・非録画や全6Home witnessも含めて判定する。
- 全index/payload ZIPの実size/digest/CRC、厳密な全原本復元とidentity、R/D対応表、Homeの既定full監査、Transit tailのraw/fixture/PNG/accessibilityを独立監査する。wall / case / group時間と総runner経過時間、実保存量、個別上限使用率を記録する。
- 診断・旧失敗run・別attemptの証拠を混ぜない。Full失敗または証拠不備ならmergeせず原因別に対応する。**この完了判断はFull実行可であり、merge可ではない。**

## Work判断（2026-12-01 JST）

[Solの実装レビュー](https://github.com/5gmt/mind-forever-voyaging/pull/135#pullrequestreview-6124902425)はhead `d8b851e028589ddd389e24b1f36ad67f360a3728` / base `e761b3422736fbfe700cb4ce96d130d7324f2319` のD1–D3実装を承認し、実行時間を理由にFullを保留した。Workもこの切り分けを支持する。既存の実装は維持し、**次はCI指定環境でGuided desktopの自然正例1件だけを診断する**案を提出する。これを新たな監査削減より先に行う。

本書は診断機構の設計レビュー用であり、診断branch/workflowはまだ作成・実行していない。Solの機構レビュー後に実装し、差分を確認してから1回だけdispatchする。Full・mergeは引き続き保留。既定のCI dispatch契約、10群95件、各25/28/35分、retry0 / worker1、既存の保存契約を変更しない。

## 確認済み事項と測定の限界

Workは実装差分、scope / checkpoint、既定full経路、raw readerとTransit tailの呼出しを確認した。今回、Codexのローカル原本を取得・再監査したという主張ではない。以下の新実装の数値とHD-Gの106原本照合は[Codexの実装報告](https://github.com/5gmt/mind-forever-voyaging/pull/135#issuecomment-7300113478)およびPR本文に帰属する。Fast [#46566976361](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46566976361)は成功。成功Fullはまだない。

| 項目 | Codexのローカル実測 | 判断 |
| --- | --- | --- |
| Guided desktop | 516.411 / 517.369秒、上限540秒 | 最大使用率95.8%、最小余裕22.631秒。432秒目標は未達 |
| 同prefix | 旧406.558秒→314.012 / 317.343秒 | 約89–93秒の短縮は有効。旧全体はtimeoutなので総時間の完走比較は不可 |
| 同D1–D3 | 120.678秒→35.856 / 35.291秒 | 承認範囲の監査分担が主な短縮要因 |
| Transit tail | 202.053 / 199.680秒 | 従来の監査が残っている。勝手に削減しない |
| Actions desktop | 482.934秒、上限660秒 | 540秒換算では89.4%。現時点では660秒の既存例外を保持 |
| Guided narrow / HD-G | 390.740 / 389.508秒 | 成功だが全controls・全6委譲先の受入ではない |

ローカルはNode 22だが、ネットワーク制限によりPlaywright指定のChromium 151の代わりに156を使用したとの報告がある。host差もあり、この結果だけでGitHub runnerの余裕を推定しない。少なくとも個別timeout延長、D対象拡大、同じFullの再試行を次の一手にはしない。

## 既存traceから確認した観測コスト

Workが既に取得した[旧Full #46394252788 attempt 1](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46394252788)のGuided失敗traceから、完結した `test.trace` entryを再集計した。headは旧 `1d11c83`。抽出entry SHA-256は `c2b06c565c5efdb9c56e690da98346f51acdbe1afc7768b6ebeceb809745396a`。元ZIPの未完成という制限は変わらない。

集計方法は `before/after` をcallIdで対応させ、子stepを持たない完結leafだけを選択し、`endTime <= monotonicTime + 540000` に限定する。終了処理・timeout後の記録を除外する。先頭stack frameのfile/functionで分類し、下表のinterval unionも計算した。各値はPlaywright API経過時間であり、CPU時間やすべて除去可能な費用ではない。

| 読出し（旧ソースの先頭frame） | 完結leaf回数 | API秒合計 |
| --- | ---: | ---: |
| Restaurant `snapshot` | 507 | 42.369 |
| City Hall `canonicalSnapshot` | 376 | 15.958 |
| City Hall `rawTrace` のinputs取得 | 201 | 37.245 |
| City Hall `requests` | 223 | 6.785 |
| Transit `snapshotFrame` | 97 | 6.324 |
| 上記区間のunion | — | 108.682 |

Transit開始364.586秒以降、timeoutまでの175.414秒区間だけでも、`rawTrace` のinputs取得135回/26.271秒、Restaurant `snapshot` 100回/12.507秒、City Hall `canonicalSnapshot` 117回/5.261秒、Transit `snapshotFrame` 97回/6.324秒を含む。旧データのため、これを新版の費用や削減予測として外挿しない。

現行コードでも以下の構造を確認できる。

- `city-hall-acceptance.ts:192–196` の `rawTrace()` は全inputsと全requestsを取得する。一方、`transit-acceptance.ts:289–294,316–324,389–407,412,506`、Homeの複数地点はrequestsだけを使う。全inputsの転送が不要な呼出しがある。
- `restaurant-acceptance.ts:41–62` の `send` はID確認のpollでも全linesを取得する。Church/Cinema/Home/Transitのactive ID確認も完全presentationを得てからIDだけを読む。
- `transit-acceptance.ts:135–141,500,508` では、statusだけが必要な箇所にも完全presentationの抽出が含まれる。

このため、もし指定環境でも余裕が足りなければ、**検証対象を変えず、必要な観測値だけを読み出す最適化**を次の候補とする。108.682秒を丸ごと節約できるとは考えない。full raw/fixture照合・runtime JSONに必要な完全取得は残り、DOMの抽出そのものにも費用がある。

## 単一ケース診断の具体的な境界

PR #135の通常CIは変更せず、レビューしたPR headから一時的な診断branchを派生させる。変更可能なpathを既存 `.github/workflows/ci.yml` だけに限定する。既に存在するworkflowのbranch指定dispatchを使用する案で、新しい恒久モードやコメント起動は導入しない。受入branchへこの診断用workflowをmergeしない。

| 項目 | 診断契約 |
| --- | --- |
| 対象source | `d8b851e028589ddd389e24b1f36ad67f360a3728`。後続の文書更新headから派生する場合も、これとの差分が説明文書と診断workflowだけであることを機械照合 |
| 対象case | `tests/e2e/transit-fieldwork.spec.ts` / `guided records a complete Brownline ride (desktop)` / project `chromium` / 1440×900 / recorded |
| 選択 | 固定file・固定grep・固定projectで実一覧を取得し、spec/title/projectが完全一致する**1件だけ**であることを実行前に検証。同じ引数で実行。ユーザー入力の任意grep/commandは受け付けない |
| 環境 | Fullと同じubuntu-latest、Node22、bootstrap-npm、committed lockfileでnpm ci、Playwright指定Chromiumをinstall。実Node/npm/Playwright/browserの版を記録し、Chromiumの代替実行ファイル・global channelは使わない。取得失敗なら診断失敗として終了 |
| アプリ | 同じPlaywright設定のnext dev。実操作・自然session・D1–D3・Transit tail・trace設定・個別540秒・worker1/retry0は変更しない |
| 実行枠 | 1 job、job20分 / browser step12分 / 単一実行global10分。個別540秒と終了処理をこの枠内に置く。これは診断専用の上限で、通常Fullの25/28/35分を変更しない |
| 回数 | 初回1実行・1attemptのみ。失敗/near-limit/取得制限でも自動retry・無変更再実行なし。host実測を得てから次の判断をする |
| identity | source SHA、診断head SHA、base、run/attempt、case、実runtime版を区別。現行 `ci-reviewed-ref.mjs` 相当のhead/base/祖先照合を前後で行う。PR sourceと診断headが違うことを明示 |
| 表示と権限 | run-nameは `Transit diagnostic ...`、job名は `transit-runtime-diagnostic`。`Full CI ...`、`browser-e2e (...)`、`ci-gate`を名乗らず、contents:read、既存固定SHA Actionsを使用 |
| 結果 | exit statusはテスト失敗を保持し、診断report生成/upload失敗も別に表示。後処理のために捕捉した元失敗を成功で上書きしない。branchが進んだら失敗扱い |

機構のレビューでは、正常な診断runを `evaluateRun()` に渡しても、head/title/job集合の相違によってFull受入を拒否することを小さな単体確認で示す。テスト一覧0件/複数件/別title、source差分違反、browser不一致、レポート欠損・容量超過、browser非zeroの保持も確認する。自然テストを回さずに検証できる部分を先に終える。

診断結果はFullの証拠へ昇格できない。Home6委譲先もこのrunでは実行しないので、成功しても95件受入・独立証拠監査・mergeの条件には使わない。最終Fullは依然として通常PRの最終head/base、同一成功run/attemptの全10群と全原本監査が必要。

## 保存量と回収

runner上では既存テストのPNG/JSON/trace生成を維持し、その費用も含めて計測する。GitHubへは診断専用の小さいallowlistだけを保存する。

- 診断provenance＋結果/区間/添付件数・bytes summary、JSON reporter、`transit-prefix-audit.json`、6地点の `transit-prefix-{stage}.json`、失敗時のerror-context（存在する場合）。実case directoryからexact pathで選び、再帰的な全test-results uploadはしない。
- 元ファイルとsize/hashを列挙し、総データ8 MiB以下・輸送ZIP16 MiB未満・1 artifact・保持1日とする。上限超過時に資料を黙って切り詰めず、診断の保存失敗を明示する。最小の数値概要はjob Summaryにも残す。
- PNGとtraceの巨大なuploadはこの診断の目的に含めない。そのためこのallowlistの保存成功は既存の全証拠輸送テストを代替しない。失敗が新しい機能不具合を示した場合は、その時点で必要な診断資料の追加取得方法を判断する。
- GitHub APIのartifact size/digestを実取得ZIPと照合し、case identity、runtime、6stage完了/部分失敗、phaseとtail、テスト状態、skip/retryなしを読む。旧証拠の削除を前提にしない。

1 runnerを最大20分に制限する。旧失敗Fullの全13 job経過時間の和161分に比べて小さい診断枠だが、これは課金分数や無料枠残量の保証ではない。

## 結果に応じた次の作業

432秒は設計目標であり、新しい合否assertionにはしない。単一runnerの一回の成功で速度の分散や将来の余裕を保証しない。

| 結果 | 次の判断 |
| --- | --- |
| 正常完走し432秒以下、6stage/route/tailも整合 | 指定環境の実測と既存ローカル2回の限界を添えてSol/Workで余裕を評価。これだけで自動的にFullを解禁しない。未測定Classic/非録画と全6witnessは最終レビュー/Fullで確認する |
| 432秒超、90%以上、または540秒timeout | 同一診断を繰り返さず下記O1/O2の観測最適化を具体化して差分レビューへ。追加timeoutやD対象拡大は行わない |
| 機能assertion・inventory・環境構築が失敗 | 速度の成功資料に使わない。短い再現/環境限界の確認を優先し、診断ができなければ既存測定に基づきO1/O2へ進む |

O1は「requestsを使う箇所では実requests配列のみ取得」、O2は「ID/statusだけの読出しでは同じlive DOM/bridgeから必要項目を返す」を候補とする。request全配列の不変確認をcountだけに減らさず、IDのkind/terminal/echo、native statusの読み方、pollの待機条件、UI操作順とfresh前後測定を維持する。完全trace/fixture/警告照合とruntime JSONは全量のまま。過去のsnapshotをcacheして次の操作へ持ち越さず、observerに合成状態を注入しない。R0/R1の詳細UI監査委譲や、per-leaf assertionの削除/まとめ直しはこの案に含めない。

最適化する場合は先に対応する全callsite、旧/新の返却値とassertion、遅延・extra request・ID/echo/recordingの短い負例を列挙する。旧/新を同一DOM・同一ledgerで比較し、同じ誤りを拒否することを確認する。その後に新しい対象自然経路を測り、既存d8の測定を比較起点にする。全旧経路を再計測することを一律の前提にしない。具体的なO1/O2実装範囲も独立レビューにかける。

Actions660秒例外はこのGuided診断だけでは解消しない。Actionsの指定環境の測定・代表性が得られた段階で540秒へ戻す可否を最終head確定前に判断する。追加延長は行わない。
