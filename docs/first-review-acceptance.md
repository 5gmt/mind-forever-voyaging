# 初回 Simulation の正式評価の受入

R4 は、ケネディ公園に帰着した初回 2041 年のセッションを継続し、原作の帰還、審査通知、呼出し、評価を順に確認する。
成功経路の終点は二つの文字入力を経た Part II 最初の Communications Mode の通常入力である。
交通だけを録画しなかった経路は、原作が交通の不足を報告した Part I の通常入力で終わる。 [Issue #139](https://github.com/5gmt/mind-forever-voyaging/issues/139) [計画](plans/first-simulation-review.md)

原作の英語応答、現在と直前の入力 ID、状態欄、セッションの世代を照合して評価を受理する。
補助チェックの件数は評価判定に使わない。
承認済みの原文と段階に一致した本文だけを日本語で表示し、履歴には受理した時点の段階を保存する。
Guided は編集できる英語コマンドを用意し、Actions は明示操作ごとに一回送信する。
両方の審査操作は予約の直前に Document と native input を照合し、既存の line parser に同期して渡す。
Classic の文字入力では原作の Buffer と native input を表示し、受理済みの日本語履歴は通常入力に復帰したときに表示する。 [観測と履歴の契約](first-review-boundary.md) [承認文案](first-review-copy-packet.md)

## 経路と保存ファイル

以下のケースはすべて `chromium` project で実行する。
各ファイルのパスは、同じ群の `test-results/ci-test-report.json` にある `expected[].id` と `results[].id` を照合し、該当結果の `attachments[].path` から解決する。
復元時は索引に記録された実パスを保持する。

| Spec（`tests/e2e/`） | 実ケース名 | 群 | 原作の停止点 |
| --- | --- | --- | --- |
| `transit-fieldwork.spec.ts` | `classic records a complete Brownline ride (desktop)` | transit-desktop | Part II 最初の line |
| 同上 | `guided records a complete Brownline ride (desktop)` | transit-desktop | Part II 最初の line |
| `transit-fieldwork-actions.spec.ts` | `actions records a complete Brownline ride (desktop)` | transit-desktop-actions | Part II 最初の line |
| 同上 | `unrecorded Brownline ride preserves the previous eight tasks` | transit-desktop-actions | Part I の交通不足 line |
| `transit-narrow.spec.ts` | `classic records a complete Brownline ride (narrow)` | transit-narrow | Part II 最初の line |
| 同上 | `guided records a complete Brownline ride (narrow)` | transit-narrow | Part II 最初の line |
| 同上 | `actions records a complete Brownline ride (narrow)` | transit-narrow | Part II 最初の line |

| 受入条件 | 同一ケースで照合する証拠 |
| --- | --- |
| 新規の同じセッションと 136 / 135 通常入力、先行八課題と交通の録画窓 | `transit-runtime-observations.json` の最終 ID と、`first-review-runtime-observations.json` の `returnId`。先行要求列は同じ時点で固定した `transit-prefix-audit.json` と各先行 milestone の runtime 添付で照合する。 |
| 帰還 | `first-review-aborted-ja.json`、`.png`、`-accessibility.txt`。同じ ID の通常入力、原作の終了応答、現時点の Communications Mode、初回 Simulation の録画案内の消失を確認する。 |
| 通知と入室 | `first-review-runtime-observations.json` の時系列と `nativeSubmissions`。照合対象は通知二件、英語 `PEOF` の echo、オフィスの見出しと状態欄。待機回数と、原作が時計を出した通常入力間の時刻差を記録する。 |
| 成功、引用、通常入力への復帰 | `first-review-{success,quote,part-ii-line}-{ja,en,ja-return}.json`、`.png`、`-accessibility.txt`。各言語で同じ停止点を測る。要求列は二つの連続する異なる char ID とそれぞれの Space を保持する。Classic の翻訳確認時には Guided に切り替え、Classic に戻して native Space で進む。 |
| 成功時の読書と所有者 | `first-review-runtime-observations.json` の `panels` と、成功時の各言語の画像・アクセシビリティ。S/L/M、手動スクロールから companion の開閉と末尾復帰、同じ入力 ID、表示の所有者と inert、フォーカスを照合する。 |
| 交通不足 | `first-review-missing-transit-{ja,en,ja-return}.json`、`.png`、`-accessibility.txt`。先行交通の補助 8/9 と、原作本文の交通一件の不足をそれぞれ確認する。このケースの最終要求は評価を受け取った WAIT である。 |

原作が時刻を出力しない幅では、ログに経過分数を補わない。
文字入力に中断された WAIT の経過も記録対象外とする。

## 制御ブラウザーと単体テスト

| ケース | 固定する境界 | 添付接頭辞 |
| --- | --- | --- |
| `first-review observation boundaries` | 通常の処理待ち、実 bridge の busy、同一 ID の重複と矛盾、古い呼出し、入力の種別と表示の所有者 | `first-review-observation-boundaries` |
| `first-review assisted controls` | Main と companion、Guided の編集可能な下書き、Actions の一回送信、Classic、古い下書き、フォーカス中に切り替わった送信先の拒否 | `first-review-assisted-controls` |
| `first-review phase and recovery fallback` | 交通不足、言語往復、RESTORE、再入場、欠落、失効後の古い報告、別章、QA 往復、引用をスクロールした後の Part II 通常本文の可視性 | `first-review-phase-and-recovery-fallback`、`first-review-line-viewport` |

上の三件は `first-review-boundaries.spec.ts` の `remaining` 群に含む。
各ケースは JSON、PNG と `-accessibility.txt` を保存する。
実ブラウザーの通常アプリと bridge を起動し、原作の opening 後に制御した DOM から v3 の応答を再現する。
前段の構造・同期送信の短い二件は `first-review-presentation.spec.ts` に保持する。
自然経路の正式評価には、同じ Release 79 のインタープリタが入力に対して出力した証拠を使う。

単体テストは `tests/rendered-html.test.mjs` の `first review observes canonical results independently of the auxiliary checklist`、`first review scope expires on ambiguous recovery and later phases`、`first review copy respects event and input kind`。
実測 fixture の受理結果、prefix の伸長と古い報告、失効、適用する葉と入力の種別を照合する。

## 先行検証と監査の分担

`codex/modern-amfv` の R3 統合時点にある 97 件の Playwright ID を保持し、三件を `remaining` に追加した。
交通の各ケースは既存の帰着時点の全 assertion と添付を完了してから、同じページ、VM、trace で評価を始める。
D1–D3 は従来どおり教会の会話と帰着、映画の鑑賞と帰着、自宅の居間と帰着の反復監査に限る。
`transit-prefix-audit.json` の各 stage が元の証拠と委譲先を指す。
評価と Transit の証拠は同じケースで取得する。 [D1–D3 の保持集合と実ファイル](plans/transit-prefix-audit-scope.md)

委譲先は同じ Full の head、base、run、attempt の Home 正例六件。
`home-fieldwork.spec.ts` と `home-narrow.spec.ts` の `{classic,guided,actions} records the complete home fieldwork ({desktop,narrow})` のうち、交通ケースと同じ幅および操作方式を解決する。
非録画交通ケースの委譲先は録画あり Actions desktop Home。
正確な対応と条件は各 prefix inventory の witness を使用する。

Release 79 の `.z4`、historical ZIL、QA story、既存 fixture、bridge の message protocol を保持する。
本番の保存データでの RESTORE、実スクリーンリーダー音声、再入場後の修復経路、Part II の探索、後年の Simulation は今回の受入対象外である。

## ローカル検証

比較 base は、R3 を統合した `a67e11aa17f41f9bf2c6fc656119377ef729085c`。
単体三件の失敗を実装前に確認した。
Node 22 と Chromium 151.0.7922.34 で `npm run lint`、`npx tsc --noEmit`、`npm test`（67件）、短いブラウザー五件、CI 制御35件を実行した。
workflow lint と Playwright reporter の制御も通過した。
Playwright 一覧の spec、title、project、ID を比較し、base の97件と新規三件が10群に一度ずつ含まれることを確認した。
Release 79 の SHA-256 はリポジトリ、ビルド出力ともに `14e2fd1872c9487e2ca51a7975590358f5ca42a4b439abc39c60b6653511216d`。

試行時に審査操作が本文の高さを詰め、発電所の段落の最終行が表示領域からはみ出した。
Main の操作を既存のショートカット列に移し、交通支援と区別できる要素名を使った。
先行の可視性とアクセシビリティの assertion を自然経路に保持した。
短い制御試験は受理済みの char の重複、フォーカス前と途中の送信先の変更、メッセージを伴わない処理待ちと実際の busy を再現する。

## 個別時間と Full 前の判断

Node 22、指定 Chromium、開発サーバー、1 worker、retry 0、trace `retain-on-failure` で計測した。
全体は Playwright reporter の終了処理込みの秒数。
先行は開始から Home 帰着までの prefix inventory、交通は Transit の開始から帰着、審査はその直後の runtime 証拠から集計した。

| 自然ケース | 全体 / 上限 | 使用率 | 先行 | 交通 | 審査 | 終点 |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| Actions desktop 録画 | 534.033 / 540秒 | 98.9% | 309.741秒 | 187.428秒 | 36.587秒 | Part II 最初の line |
| Actions desktop 非録画 | 449.002 / 540秒 | 83.1% | 307.717秒 | 116.019秒 | 24.994秒 | Part I の交通不足 line |

Actions desktop 録画正例は136通常入力と補助9/9を保持し、23回の待機、25件の審査通常入力、二回の Space で原作の成功評価を経て Part II の通常入力に到達した。
10組の JSON、PNG、accessibility と連続する実入力 ID を照合した。
540秒までの実測余裕は5.967秒で、設計目標の80%以下と CI の注意水準90%を超えた。
この時点で Full の起動判断を Work に引き渡す。
先行の録画窓、テストの上限540秒、assertion、再試行なしは採択条件どおりとする。

上の二件は表示位置を修正する前の実測（`9adcb97073780d9926ec654aeb8d8cf5848f55bb`）。
Actions 正例の最初の通常入力で、画像が直前の引用の表示位置を保っていた。
短い制御試験で通信本文の可視率0を再現し、最初の通常入力を受理した際に表示位置を新しい本文へ進めるよう修正した。
新しい自然ケースは通信本文の末尾が画面内にあることを各言語で検証する。

## レビュー後の受入

Codex Cloud は実装とローカル検証を担当する。
独立 Chat Sol の通常レビューと修正が終わったら、最新 head と current base で `save_evidence=true` を指定した Full を一回実行する。
保存期間は一日。
Work が全十群の同一 attempt の index と全 payload を取得し、ZIP のサイズと digest、CRC、全量復元後の provenance と全元パス、六つの Home witness と自然経路の内容を監査する。
readiness、`behind=0`、mergeable を確認した Work が最終受入と merge を行う。
最終 head/base、CI と merge SHA、merge 後 Fast、#29 への完了報告は PR のレビュー記録に残す。 [CI 運用](ci-operation.md)
