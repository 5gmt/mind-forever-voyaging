# Transit先行経路の監査分担と状態引継ぎ

## 状態・判断の境界

現在の状態: 本設計は[Sol](https://github.com/5gmt/mind-forever-voyaging/pull/135#pullrequestreview-6123422915)が承認し、Codexの実装 `d8b851e` も[独立差分レビュー](https://github.com/5gmt/mind-forever-voyaging/pull/135#pullrequestreview-6124902425)を通過した。[単一ケース診断の結果とWork判断](./transit-runtime-diagnostic.md)で時間余裕を確認し、追加の監査変更は行わず最終Fullへ進む。以下は設計提出時の契約を保存したもので、実装前保留という記述は当時の状態を示す。

2026-12-01 JST、Ownerは同じ自然sessionを維持して先行milestoneの重複監査を整理する方針を承認した。[Solの設計レビュー](https://github.com/5gmt/mind-forever-voyaging/pull/135#pullrequestreview-6119516504)は方向性を承認し、**詳細対応表のレビューまで実装を保留**している。本書は[PR #135](https://github.com/5gmt/mind-forever-voyaging/pull/135)内の設計チェックポイントであり、以下は実装済みの挙動ではない。Draft/Openを維持し、Fullの再実行とmergeは保留する。

照合したソースはhead `1d11c83991711e6c9517279a6e5aba017490c13f`、base `e761b3422736fbfe700cb4ce96d130d7324f2319`。本書の行番号はこのheadに固定する。実装差分のレビュー時には新しい行・証拠パスとの対応を更新する。

初回変更は、Transitから呼ぶChurch・Cinema・Homeの各2地点にある詳細な読み直し監査に限定する。Newspaper・Restaurant・City Hall・Power Stationは全監査を保持し、Transit本体も変更しない。6地点×4回の英日切替、繰り返すパネル監査、HomeのS/Lサイズ比較を、同条件のHome専用自然経路に割り当てる。Transit内では各地点で日本語の状態を1回実測して引き継ぐ。

これは保証の割当変更である。「Transitと同じsessionで先行地点の全UI操作を繰り返す」保証を、「Transitでは自然進行・基本表示・状態引継ぎを検証し、同一Fullの同条件の別sessionで詳細UI操作を検証する」保証へ変更する。時間短縮の量は未測定であり、達成できなければ対象を黙って拡大せず設計へ戻る。

## 同じ録画経路を通る委譲先

全委譲先はproject `chromium`、`recordHome=true`、既定の全監査を使う次の6件とする。

| ID | spec（`tests/e2e/` 以下） | 正確なtest title | controls | viewport | group |
| --- | --- | --- | --- | --- | --- |
| HD-C | `home-fieldwork.spec.ts` | `classic records the complete home fieldwork (desktop)` | classic | 1440×900 | home-desktop |
| HD-G | `home-fieldwork.spec.ts` | `guided records the complete home fieldwork (desktop)` | guided | 1440×900 | home-desktop |
| HD-A | `home-fieldwork.spec.ts` | `actions records the complete home fieldwork (desktop)` | actions | 1440×900 | home-desktop |
| HN-C | `home-narrow.spec.ts` | `classic records the complete home fieldwork (narrow)` | classic | 390×844 | home-narrow |
| HN-G | `home-narrow.spec.ts` | `guided records the complete home fieldwork (narrow)` | guided | 390×844 | home-narrow |
| HN-A | `home-narrow.spec.ts` | `actions records the complete home fieldwork (narrow)` | actions | 390×844 | home-narrow |

呼出しは `acceptHomeMilestone(true)` → `acceptCinemaMilestone(true)` → `acceptChurchMilestone(true, { courtRecording: "cinema-on-site" })` → Power Station → City Hall → Restaurant。`cinema-acceptance.ts:42` がこのvariantを指定し、`restaurant-acceptance.ts:81–90` のCourthouse録画窓と同:92のNewspaper on-site録画へ伝える。Home専用正例とTransit先行経路の双方がこの経路を通り、Home帰着までの111入力を同じfixtureと照合する。

旧Church単独正例などのhistorical recorded round tripを代替証拠にしない。名称が同じhelperでも録画窓が違えば同等ではない。Cinema専用正例も候補になり得るが、初回はHome正例に統一して経路の混在を避ける。

| Transitのspec | 正確なtest title | 委譲先 |
| --- | --- | --- |
| `transit-fieldwork.spec.ts` | `classic records a complete Brownline ride (desktop)` | HD-C |
| `transit-fieldwork.spec.ts` | `guided records a complete Brownline ride (desktop)` | HD-G |
| `transit-fieldwork-actions.spec.ts` | `actions records a complete Brownline ride (desktop)` | HD-A |
| `transit-fieldwork-actions.spec.ts` | `unrecorded Brownline ride preserves the previous eight tasks` | HD-A |
| `transit-narrow.spec.ts` | `classic records a complete Brownline ride (narrow)` | HN-C |
| `transit-narrow.spec.ts` | `guided records a complete Brownline ride (narrow)` | HN-G |
| `transit-narrow.spec.ts` | `actions records a complete Brownline ride (narrow)` | HN-A |

各行のproject・controls・viewportは対応するH行と同じ。Transit非録画負例も先行Homeまでは録画正例（`transit-acceptance.ts:235`）なのでHD-Aに対応し、Transit内の非録画検証は全て保持する。Home自体の非録画負例、Church/Cinemaの非録画負例、各controlled probe、他phase、直接呼出しの既定動作は全監査のまま。

## 保持する検証

以下のR行はTransitのsession内に残す。Fは機能・操作・録画、Lは基本的な翻訳・lang・表示確定、Iはraw入力・出力と連続性、Dは詳細な表示監査を表す。明記したD行以外を一括省略する分岐は設けない。

| ID / ソース（`tests/e2e/` 以下） | 保持するassertion・操作 | 保持する証拠 |
| --- | --- | --- |
| R0: `newspaper-acceptance.ts:33–308`、`restaurant-acceptance.ts:15–253` | F/L/I/D全体。fresh開始、decoder、Courthouse cinema-on-site窓、Newspaper on-site、記事全文・段落・空行、食事、実UI操作、全言語/scroll/reading監査、録画停止・帰着 | 両helperの全添付を現状どおり生成。`newspaper-{controls}-turns.json`、`restaurant-turns.json`、`restaurant-meal-status.json`、全PNG/accessibility/scroll添付を含む |
| R1: `city-hall-acceptance.ts:158–384`、`power-station-acceptance.ts:41–267` | F/L/I/D全体。live bridge observer、会話/施設の録画、表示確定、実controls、地図/進捗、英日/reading監査、全入力列・ID、警告と帰着 | 両helperの全添付。特に `city-hall-runtime-observations.json`、`power-station-runtime-observations.json`、return PNGと各reading/recovery添付を保持 |
| R2: `church-acceptance.ts:74–231,295–306,308–328`（D1を除く） | F/L/I。実OUT/talk/OFF/LOOK/BACK、1操作1要求、settled echo、raw会話/退場・空行、承認済み日本語と英語fallback、場所/lang、録画遷移、時計の観測限界、arrivalの英日4回actor監査、talk後/LOOK後のactor不在、初回scroll、全4回map、81入力と全prefixのID/echo/警告検証 | `church-talk-controls-accessibility.txt`、`church-talk-controls.png`、`church-runtime-observations.json`、`church-return.png`、下記C-map / C-actorの保持分 |
| R3: `cinema-acceptance.ts:59–163,199–206,208–224`（D2を除く） | F/L/I。OUT/BUY TICKET/RECORD/IN/OFF/LOOK/BACKを実controlsで操作。Guidedの編集可能な下書きと非送信、main購入/companion入場、arrival英日controls、購入だけでは6/9、鑑賞で7/9、raw映画と翻訳、15分/narrow時計なし、帰着と履歴、96入力・ID/echo/容量検証 | `cinema-arrival-{English,日本語}-{main,companion}-accessibility.txt`（assisted）、before-purchase / purchase-onlyのM-map、`cinema-runtime-observations.json`、`cinema-return.png` |
| R4: `home-acceptance.ts:126–260,351–387`（D3を除く） | F/L/I。全15追加入力、building main/apartment companionの鍵操作、英日keys/help/lang、Guidedの下書き編集、original-package overlay、居間LOOKのraw/full leaf・翻訳・録画、OFFで7→8/9、帰着中も居間履歴保持。111入力・decoder例外・別名正規化・ID/echo・容量/警告・narrow時計なし | `home-entrance-map-accessibility.txt`、`home-entrance-map.png`、`home-{building,apartment}-{en,ja}-{main,companion}-accessibility.txt`（assisted）、`home-return-brief-accessibility.txt`、`home-return-brief.png`、`home-runtime-observations.json` |
| R5: `transit-acceptance.ts:234` 以降 | Home終了後の全F/L/I/D、recordTransit=false負例、bounded waits、実乗降/帰着、lang/reading/scroll/focus/PNG/accessibility。controlled probesは呼出しも実装も変更しない | Transit本体の全既存添付。prefix最終requests=112（開始space＋111入力）と最終IDの照合も保持 |

R2のC-mapは `church-before-route`、`church-arrival-off`、`church-conversation-inference`、`church-return-map` の4地点。各地点の `-route-accessibility.txt` / `-route.png` / `-checklist-accessibility.txt` / `-checklist.png`、narrowの `-drawer-bottom.json` を保持する。Classicでは現行の補助UI不在assertionを実行し、存在しない添付を要求しない。

R2のC-actorは `assertActors`（163–197）の `church-{main,companion}-actor-{audit}-{present,departed}-{English,日本語}-accessibility.txt`。arrivalの4回present、talk直後とLOOK直後の日本語departedは保持する。D1の反復内は下記に分ける。`audit` は実呼出し順のcounterなので、scoped時の後続番号を既存番号と同一と仮定しない。inventoryに呼出し地点と実ファイル名を対応させ、上書きや欠落を拒否する。

R3のM-mapは `cinema-{stage}-route-accessibility.txt` / `-route.png` / `-brief-accessibility.txt` / `-brief.png` / `-drawer-bottom.json`。既存stage `before-purchase` / `purchase-only` を保持し、D2の内側にあった鑑賞後・帰着後の7/9確認も下記の日本語checkpointでそれぞれ1回保持する。Classicでは補助UI不在を検証する。

補助進捗は原作の正式な課題評価とは区別する。既存のruntime JSONは重複しても削除しない。各stageでlive rawを保持し、全prefixを検証するために必要な情報を残す。

## 委譲する反復監査と残す日本語checkpoint

全D行の委譲先は上のTransit→H対応によって一意に選ぶ。委譲先では**同じソースの同じstageを既定full動作で実行**し、以下の既存証拠を全て残す。有限集合の `{...}` は該当値の展開であり、未知の添付を無条件に省略してよいwildcardではない。

| ID / ソースcheckpoint | Home専用正例へ委譲する詳細検証と証拠 | Transit内で引き続き実測する内容 |
| --- | --- | --- |
| D1: `church-acceptance.ts:232–294`、`recover(conversation)` / `recover(return)` | 各地点のEN→JA→EN→JA、各言語owner/inert、履歴不変、下書き保持、末尾scroll、nested actor監査、panel前後状態、single owner、PNG前後同一状態とlifecycle。`church-{conversation,return}-recovery-{1,2,3,4}-accessibility.txt` / `.png`、`church-{conversation,return}-reading.json`、各反復のC-actor departed添付 | 各地点でJAを1回確認。`assertActors(false, 日本語)`を1回行いmain/companion不在・closeを実測。会話末尾/公園見出しの可視性、JA owner/lang、履歴・raw・ID・要求不変、入力focus/draft、panel前後・PNG前後を新prefix名で測る |
| D2: `cinema-acceptance.ts:164–197`、`recover(movie)` / `recover(return)` | 各地点の英日4回、各言語controls/main/companion、JA反復内map、末尾scroll・履歴・draft・owner、panel/PNG前後とlifecycle。`cinema-{movie,return}-recovery-{1,2,3,4}-accessibility.txt` / `.png`、`cinema-{movie,return}-reading.json`。nested `cinema-{stage}-recovery-{i}-{language}-{main,companion}-accessibility.txt`（i=1/3はEnglish、2/4は日本語）。M-mapはstage=`{movie,return}-recovery-{2,4}` | JA `auditControls`を1回ずつ、`map(true,7,prefix-movie)` / `map(false,7,prefix-return)`を各1回実行。既存mapの先行6項目、映画項目、全9件、label/route/最下段可視性を保持。raw映画/公園・JA owner、履歴とsource不変、draft/focus、panel/PNG前後を測る |
| D3: `home-acceptance.ts:262–347`、`recoverReading(living-room)` / `recoverReading(return)` | 各地点のS15/L20実測と大小比較/M復帰、英日4回、manual scroll up→panel→tail、各言語owner/inert・active prompt・history、JA map、PNG前後・lifecycle。`home-{living-room,return}-reading-{1,2,3,4}-accessibility.txt` / `.png`、`home-{living-room,return}-reading.json` のsmall/large/evidence4件 | JA末尾を1回確認し、companion open/closeを1回実測。`inspectMap(false,7,prefix-living-room)` / `inspectMap(false,8,return)`を1回ずつ実行。後者は既存return-briefのPNG/a11yも保持。M17、JA owner/inert・active prompt・history、source不変、draft/focus、panel/PNG前後を測る |

日本語checkpointは単なる待機短縮ではなく、実測した引継ぎ状態を確立する処理とする。既存の実操作・copy検証を迂回しない。panel監査前と終了後の観測を取り、意図したpanel操作を終えた後に末尾を表示して入力へfocusする。PNG直前/直後の測定一致、fresh accessibilityとPNG、reading lifecycleを同じcheckpointに紐付ける。英日往復やS/Lを実行した形の空配列・成功flagを生成しない。

新規添付は6地点それぞれ `transit-prefix-{church-conversation,church-return,cinema-movie,cinema-return,home-living-room,home-return}.json` / `.png` / `-accessibility.txt`。JSONにはmode、D行ID、source snapshot、before/after panel、before/after screenshot、draft、reading metrics、lifecycle、witness case identityを記録する。日本語で実行したactor / controls / mapの添付もinventoryへ記録する。Cinemaの新M-mapは `prefix-movie` / `prefix-return`、controlsは同stage＋日本語を使い、full recoveryと名乗らない。

`church-return.png` / `cinema-return.png` はそのsessionの新しい日本語checkpointから取得した画像として保持する。同じ画像byte列の再添付は現行packerで重複除去できるが、意味は「帰着時の実状態」であり「英日4反復を完了」ではない。runtime JSONにscopeと対応D行を明記する。Cinemaの `audits` 等は実行したものだけを残し、委譲した反復の結果をコピーしない。

## 状態の引継ぎ契約

全変更地点で、locale=日本語、controls/viewportはcase指定のまま。開始時の読書サイズM17を測り、HomeのS/L往復を省いてもMのままであることを検証する。見出し固有のfont-sizeまで17pxに固定する意味ではない。reading mode・contrast・reduced motionも前後の実状態を記録して不変を確認する。予期せぬ設定をstorage操作で上書きして通さない。既存コード上のfont既定値は `app/PrismEdition.tsx:425,652`、Homeの従来M復帰は `home-acceptance.ts:270–281` にある。

common checkpointの必須条件は、通常line promptが1個、入力が有効・画面内・focus済み、settled Japanese history、canonical raw不変、同じactive input ID、要求列に増減なし。日本語presentationのlang/owner、canonicalのaria-hidden/inert、last textの実可視性を確認する。drawer・companion・settings・package overlayは閉じ、意図したclose操作後のcompanion opacity=0 / activeAnimations=0を実測する。期待外に開いているものを無条件closeして不具合を隠さない。

| 境界 / anchor | 録画・補助進捗 | 下書きと次の処理 | その他の意味 |
| --- | --- | --- | --- |
| Restaurant→City Hall（変更なし） | OFF、従来の3/9 | Restaurant247–252は`LOOK`を残しfocus。City Hall191がclear | 既存reading状態・証拠をそのまま保持 |
| City Hall→Power（変更なし） | OFF、4/9 | City Hall358の`LOOK`をPower48がclear | live observerと前のIDを継続 |
| Power→Church（変更なし） | OFF、5/9 | Power205以降の`LOOK`をChurch54がclear | 先行67入力・警告を保持 |
| Church conversation / 日本語の退場文末 | ON、6/9 | checkpointでは`LOOK`、既存295でclear→OFF | actor不在、会話と退場の履歴を保持 |
| Church return / Kennedy Park見出し | OFF、6/9 | `LOOK`を残す。既存Cinema44がclear | 81入力、先行67＋教会経路。公園への帰着 |
| Cinema movie / 日本語映画段落末 | ON、7/9 | 計測中`LOOK`、完了時clear→既存OFF | raw映画・15分/narrow時計なしを保持 |
| Cinema return / Kennedy Park見出し | OFF、7/9 | 計測中`LOOK`、完了時空・focus | 96入力、映画履歴と公園見出しを保持 |
| Home living-room / 最終居間leaf | ON、**7/9** | 計測中`LOOK`、完了時clear→既存OFF | S/Lは委譲、実際のM17と居間末尾可視性を確認 |
| Home OFF直後（既存inspectMap） | OFF、**8/9** | 次は実compass帰路。現行どおりmap launcherへfocus | 居間LOOKだけで先走って8/9にしない |
| Home return→Transit / 最終公園leaf | OFF、8/9 | 空・focusのままTransitの最初の操作へ | 111入力＋開始space、履歴を保持。完了項目0/1/2/3/5/6/7/8、Transit項目4は未完 |

Classicでは補助地図/checklistは不在を検証し、表示上の8/9を捏造しない。live command・録画・rawとfixture照合で同じ自然進行を検証する。補助進捗はGuided/Actionsの実UIで確認する。

source不変は各session内のUI操作前後でraw/ID/要求列を直接比較する。旧/新の別fresh session間では、既存normalizeとdecoder位置6の扱いを使って実コマンド列と観測意味を比較する。decoderの実応答は各session内で正しい入力とechoを照合し、異なるsessionのrandom ID・decoder回答・時刻のbyte一致は要求しない。注入、saved-game、runtime復元による経路省略は行わない。

## 明示scopeと失敗条件

実装はtest helper内の型付きscopeとして提案する。名称は `TransitPrefixAuditScope`、mode literalは `transit-prefix-v1`。生成入口を `acceptTransitMilestone` の上表7自然caseに限定し、TestInfoのspec basename / title / project、実viewport、controls、recordTransitを表に照合する。未知の組合せ・stage・version、改変されたscope、重複/欠落stageを例外にし、暗黙full fallbackでscoped検証の未実行を隠さない。

scopeはモジュール内factoryのbrand/登録とruntime validationを併用する。TypeScript castだけで検証済みと扱わない。tokenには当該TestInfo/sessionとの対応、witness identity、対象stage集合を持たせ、別caseへの再利用を拒否する。これはテスト誤配線の検出であり、秘密情報による認可機構ではない。通常のscope未指定は今までどおりfull。

伝播はTransit→Home→Cinema→Churchまでとし、Power以前には渡さない。各helperのrecord引数はtrue、Churchのvariantはcinema-on-siteを要求する。recordHome/movie/conversation=falseとscopeの併用は拒否する。Transit自身のrecordTransit=falseは上表の負例として許可し、先行経路のみscopeを使う。環境変数・global fast flag・test titleの部分一致・広いifによるhelper全体skipは使わない。

full/scopedの分岐はD1/D2/D3の読み直し処理に限定する。R行のコマンド送信、localized/raw検証、runtime JSON、全経路照合を共通の無条件経路に残す。既存full処理は順序とassertion・添付を維持する。未知の変更が必要なら対応表を改訂してレビューする。

## 証拠パス、inventory、時間測定

添付の原本は `testInfo.outputPath(name + extension)` に出力される。完全なディレクトリ名/hashは実行から得る。最終Fullの `ci-test-report.json` のcase（spec/title/project）とattachment参照、index manifestの原本pathを解決し、対応するH caseのD行の添付まで照合する。過去runの切り詰められたcaseディレクトリ名を推測して固定しない。restored rootはtest-resultsで、manifest内pathはその相対path。report側の複製attachmentも全て復元対象にする。

各scoped Transitは `transit-prefix-audit.json` を生成し、次を記録する。部分失敗でも到達済みstageと未到達を区別し、欠けたstageを成功扱いにしない。

- scope/version、originとwitnessのspec/title/project/controls/viewport/variant、R/D行ID、stageの完了状況。
- retained/delegated/new添付のlogical checkpointと実path。D行ごとの委譲先の期待添付集合。Classicの正当なUI不在も明示する。
- fresh開始→Power終了、Church、Cinema、Home、Transit tailの経過ms。Church/Cinema/Homeはcoreとauditの内訳を重複なく測り、setup/teardownは別記する。全体とprefix/tailを両方比較できるようにする。
- 各境界の実要求数、正規化列照合結果、raw/IDのsession内不変、locale/settings/draft/focus/anchor/panelの観測値。常にtrueの定数で観測を代用しない。

このJSONは委譲先成功の証明ではなく、解決すべき参照を宣言する。最終受入は全10群の完全復元後、**同一head/base/run/attempt**のH caseがpassed/retry0/skipなしで、既定full mode・同条件・全D証拠を持つことを照合する。6地点のprefix checkpointとH caseの詳細証拠を意味まで読む。欠落、別variant、別controls/viewport、失敗case、過去runへの参照は受入不可。汎用packer/restoreの欠損拒否を弱めず、coverage監査は通常readinessに追加して行う。

## 実装前後の検証順序と受入

1. **本対応表の独立設計レビュー。** R/D、6委譲先、7呼出し元、引継ぎの変更を承認してから実装する。未対応assertionが見つかればTransit内に残す。新しいcaseが必要なら95件維持に固執せず追加数と保証を明示して再レビューする。
2. **小さな失敗検出を先に確認。** scope selector/validatorの単体試験で未指定full、7組合せ、誤spec/controls/viewport/variant/record flag、未知stage、別case流用を検証。短いbrowser probeで既存rendererにcontrolled観測を渡し、共通checkpointがmissing recording、誤raw/誤lang、extra requestをそれぞれ拒否することを確認する。controlledは自然経路の代替証拠にしない。runtimeからassertionを独立させ過ぎてmockの自己確認だけにならないよう、実DOM・実共通validatorを通す。
3. **既定とscopedの実行確認。** 短い専用probe/configを通常95件の列挙と分けて実行し、fullが従来の4言語反復とS/L/M・添付を実行し、scopedは6地点の日本語checkpointとR行を実行することをinventoryで確認する。default処理の実装差分も比較する。各probeに小さい上限を設け、長い自然経路を毎回再生しない。modeだけを記録して実行確認の代わりにしない。
4. **対象自然経路をローカルで測る。** Node 22、committed npm/lockfile、CIと同じPlaywright config・Chromium・1 worker / retry0 / trace設定を可能な範囲で揃え、appの起動方法もCIと一致させる（現在はPlaywright webServerのdev起動。production起動と誤記しない）。CI同等のbuild検証を別途実施する。まずGuided desktopを旧/新の別fresh sessionで各1回、環境制限があれば明記する。旧側は同一条件の測定用instrumentationだけを加え、auditを変えない。旧側が540秒で止まればtailは打切り値として記録し、完走時間を推定して成功扱いしない。比較後に旧側の再計測を漫然と繰り返さない。
5. **性能と引継ぎを評価。** 機能のREDがあれば修正後その原因に関係する短い確認を優先する。新Guided desktopが正しく完走したら必要な変動評価として同条件でもう1回、Actions desktop正例、Guided narrowも各1回を目安に測る。旧/新のprefix各phaseとTransit tail、証拠件数/bytesを比較し、tailの不自然な減少や省略を検出する。専用Home full正例は既定挙動と委譲証拠の確認に使う。影響に応じて残りのcontrolsを追加し、全local Fullは一律に要求しない。
6. **実装差分の独立レビュー。** lint/TypeScript/unit/CI制御/reporter、全95件の同一identityと10群完全分配、canonical SHA、inventory・短い負例・自然経路の実測を提出する。目標は代表的な長い正例で540秒の80%以下（432秒）。これは性能の設計目標で、flakyな時間assertionを追加しない。最大値と変動幅、tailと終了処理の余裕を評価し、足りなければFullを起動せず設計へ戻る。
7. **Actions例外を判断してheadを確定。** 実測と差分レビューに基づき660→540秒へ戻す可否を判断する。戻すなら最終Full前に変更し、CI制御と列挙を確認する。暫定660を残す場合は実測根拠・見直し期限を記録する。追加延長で解決しない。
8. **証拠付き最終Fullを1回。** 最終head/current baseの同一physical run/attemptで全10群95件とgate成功後、全index/payload ZIPの実size/digest/CRC、厳密な完全復元、改訂coverage mapと意味内容を独立監査する。wall/case/group時間、総runner経過時間、実bytes、最大payloadを報告する。失敗runや別attemptを混ぜず、成功した変更なしFullを証拠の取り直しだけで反復しない。

25分global / 28分step / 35分job、1 worker / retry0、10群、既存95件、trace設定、保存条件・容量・保持期間は本設計で変更しない。90%注意表示は引き続きadvisory。アプリ、canonical story、historical source、依存・lockfileも対象外。

比較起点は[Full #46394252788 attempt 1](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46394252788)の失敗調査。Guided desktopのTransit開始は約364.586秒、540秒到達時は帰着後の確認だった。Church/Cinema/Homeの最初の観測間隔は約70/84/90秒だが、これは各phase全体の間隔であり、省略対象auditだけの費用ではない。完結したtrace entryの部分解析なので成功証拠にしない。24 ZIP / 1,257,682,173 bytesは失敗diagnosticを含み、正常時の削減率を確定する基準にも使わない。詳細と監査範囲は[PR調査記録](https://github.com/5gmt/mind-forever-voyaging/pull/135)を参照する。
