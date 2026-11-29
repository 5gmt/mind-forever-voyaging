# 2041年の公共交通の本文と乗降操作の copy packet

## 承認範囲

T1 は、先行111入力と八課題の録画窓を保つ交通候補 A を採択した。
フォームと既存 UI 併用の新規セッションで、University から Brownline に乗車し、録画中の Junction 到着と降車、明示 `RECORD OFF`、Kennedy Park への帰着を確認した。
PR #132 は最終 Full と readiness を経て `ec40d4478afdc752b1fb9e90cc739fb0cb15961b` でマージされた。 [T1 採択](https://github.com/5gmt/mind-forever-voyaging/pull/132#pullrequestreview-6098290460) [最終確認](https://github.com/5gmt/mind-forever-voyaging/pull/132#pullrequestreview-6101515121) [Full CI](https://github.com/5gmt/mind-forever-voyaging/actions/runs/46217567010)

本書は T2 の英日文言と適用条件の承認候補である。
独立 Sol の文言承認と最終 Full・readiness を経てマージした後、T3 が production に接続する。 [T2 #128](https://github.com/5gmt/mind-forever-voyaging/issues/128) [Sol の引き継ぎ](https://github.com/5gmt/mind-forever-voyaging/issues/128#issuecomment-7251043676) [Transit 計画](plans/2041-transit-fieldwork.md)

## 原文と照合条件

採択済みの Release 79 [実測 fixture](../tests/fixtures/parchment-transit-runtime-observed.json) を原文とする。
Git blob は `d60b9f38dbed6cb0033cbb1951573c565a7731ae`。
次の参照はすべてこの fixture 内の位置を示す。

| 参照 | セッション | ID |
| --- | --- | --- |
| S1 | `sessions[0]` のフォーム | `4bfe1d73-7857-4331-9739-b11ee0181a7e` |
| S2 | `sessions[1]` の既存 UI 併用 | `c4bd152c-053e-4b2e-9a44-5245f2cc228f` |
| P1 | `probes[0]` の駅のみ録画 | `21478011-5cba-4132-8df7-d86df3ec8c18` |
| P2 | `probes[1]` の走行中降車拒否 | `dcad4538-5ba4-43fc-8c05-30e067ac97d0` |

`S1:130:4` は S1 の `observations[130].presentation.lines[4].text` を示す。
observation と line は0始まりで、範囲 `S1:114–124:1` は各 observation の行1を指す。
その観測の `submittedInputId` が echo ID で、`nextInputId` が続く入力 ID である。
UI の参照 `S2:surfaceAudit.off` は `surfaceAudit` にある `name=off` の snapshot を指す。 [実測記録](transit-runtime-evidence.md)

表の新規本文は、正規の Part I の初回2041年で、照合済みの観測時 room、実 command、原文一行が一致するときに使う。
見出しは既存の `title`、本文と看板は既存の `prose` を使う。
新規本文の識別子の接頭辞は `part1.simulation.transit.` とする。
履歴では `transit2041` を観測時に保存し、後の移動や言語選択から引き直さない。
Command の大文字小文字は照合時にそろえる。
地上の `SW / SOUTHWEST`、`W / WEST`、`SE / SOUTHEAST` は既存の方向 alias を許容し、交通の新規操作は表にある英語を送る。
英語コマンドの自由入力と原作の拒否応答を保持する。

「必須」は採択経路で該当応答が出たときに使う。
任意の行は出力時だけ訳す。
別 probe の拒否や対照となる応答は、その観測条件でのみ訳す。
本文を表示する条件と、先行八課題や交通録画の達成条件は別に扱う。
観測時に翻訳の適用条件が不明な場合は、その行を英語で表示する。

## 地上から University ホームへ

| 本文 ID | Fixture | Exact English | 日本語 | 観測時 room | Command | 扱い |
| --- | --- | --- | --- | --- | --- | --- |
| `elm-park-heading` | `S1:111:1`、`S2:111:1`、`P1:7:1`、`P2:7:1` | `Elm & Park` | `エルム通りとパーク通り` | `ELM-AND-PARK` | `SW / SOUTHWEST` | 必須、既承認の見出しを再利用。 |
| `elm-park-noon` | `P1:7:2` | `This is the intersection of the north-south Park Street and the east-west Elm Street. A park entrance is on the northeast corner, and large, old-fashioned edifices occupy the other three corners of the intersection. The street is bustling with lunchtime crowds.` | `英語表示` | `ELM-AND-PARK` | `SW / SOUTHWEST` | 任意の昼食時の混雑。今回の訳文追加は行わず、観測した一行を英語で表示。 |
| `elm-park-crowded` | `P2:7:2` | `This is the intersection of the north-south Park Street and the east-west Elm Street. A park entrance is on the northeast corner, and large, old-fashioned edifices occupy the other three corners of the intersection. The sidewalks and street are crowded with people.` | `ここは南北に走るパーク通りと東西に走るエルム通りの交差点だ。北東の角には公園の入口があり、残る三つの角には古風な大建築が建っている。歩道も車道も人で混み合っている。` | `ELM-AND-PARK` | `SW / SOUTHWEST` | 任意、既承認の本文を再利用。 |
| `university-street-heading` | `S1:112:1`、`S2:112:1`、`P1:8:1`、`P2:8:1` | `Elm & University` | `エルム通りとユニバーシティ大通り` | `ELM-AND-UNIVERSITY` | `W / WEST` | 必須、既承認の見出しを再利用。 |
| `university-street` | `P1:8:2`、`P2:8:2` | `University Avenue forks off to the northwest, meandering into the campus which spans the north side of Elm Street here. A tall apartment complex is on the south side of the street. The top of some steps indicate an entrance to the Tubes.` | `ユニバーシティ大通りが北西へ枝分かれし、このあたりではエルム通りの北側に広がるキャンパスの中へ、曲がりくねって延びている。通りの南側には高層の集合住宅がある。階段の上端が、地下交通網チューブへの入口の目印になっている。` | `ELM-AND-UNIVERSITY` | `W / WEST` | 任意、既承認の本文を再利用。 |
| `university-heading` | `S1:113:1`、`S2:113:1`、`P1:9:1`、`P2:9:1` | `Tube Station` | `大学前チューブ駅` | `TUBE-AT-UNIVERSITY` | `DOWN` | 必須、見出し。直前の地上入口と同じ入力の大学側看板で照合。 |
| `university-platform` | `S1:113:2`、`S2:113:2`、`P1:9:2`、`P2:9:2` | `You are on a platform between two sets of tracks which lie to the northwest and southeast. On the wall is a brown sign which reads:` | `北西側と南東側の線路に挟まれたホームにいる。壁の茶色い看板には、こうある。` | `TUBE-AT-UNIVERSITY` | `DOWN` | 必須、看板の前の本文。 |
| `university-sign-streets` | `S1:113:3`、`S2:113:3`、`P1:9:3`、`P2:9:3` | `  Elm Street and University Avenue` | `  エルム通りとユニバーシティ大通り` | `TUBE-AT-UNIVERSITY` | `DOWN` | 必須、看板1行目、字下げ2。 |
| `university-sign-campus` | `S1:113:4`、`S2:113:4`、`P1:9:4`、`P2:9:4` | `            (Rockvil U)` | `            （ロックヴィル大学）` | `TUBE-AT-UNIVERSITY` | `DOWN` | 必須、看板2行目、字下げ12。 |
| `university-sign-terminus` | `S1:113:5`、`S2:113:5`、`P1:9:5`、`P2:9:5` | `     (Brown Tubeline Terminus)` | `     （ブラウン線終点）` | `TUBE-AT-UNIVERSITY` | `DOWN` | 必須、看板3行目、字下げ5。 |
| `university-stairs` | `S1:113:6`、`S2:113:6`、`P1:9:6`、`P2:9:6` | `A stairway leads up out of the station.` | `駅の外へ出る上り階段がある。` | `TUBE-AT-UNIVERSITY` | `DOWN` | 必須、看板の後の本文。 |
| `university-wait` | `S1:114–124:1`、`S2:114–124:1`、`P1:12–16:1`、`P2:10–14:1` | `Time passes...` | `時間が過ぎていく……` | `TUBE-AT-UNIVERSITY` | `WAIT FOR 1 MINUTE` | 必須、1分待機の応答。既承認の訳語を再利用し、この room と command に限定。 |
| `university-car-arrives` | `S1:124:3`、`S2:124:3`、`P1:14:3`、`P2:14:3` | `A brown tubecar, marked "University" whooshes into the station on the southeast set of tracks. As the sign changes to "Airport," the doors open and people begin boarding and debarking.` | `「大学前」と表示したブラウン線の車両が、南東側の線路を勢いよくホームに入ってくる。行先表示が「空港」に変わると扉が開き、人々が乗り降りを始める。` | `TUBE-AT-UNIVERSITY` | `WAIT FOR 1 MINUTE` | 必須、ホームから見た到着と開扉。 |
| `university-in-refused` | `P1:10:1` | `There's no train here at the moment.` | `いま、ここに列車は来ていない。` | `TUBE-AT-UNIVERSITY` | `IN` | 列車不在の拒否。同じホームに留まる。 |
| `university-record-on` | `P1:11:1` | `Record feature activated.` | `記録機能を起動しました。` | `TUBE-AT-UNIVERSITY` | `RECORD` | 対照のホーム録画開始。既承認の応答。 |
| `university-car-departs` | `P1:16:3` | `The doors of the brown tubecar slide shut, and it glides out of the station in the same direction that it came from.` | `ブラウン線の車両の扉がすっと閉まり、車両は来た方へ滑るように駅を出ていく。` | `TUBE-AT-UNIVERSITY` | `WAIT FOR 1 MINUTE` | 対照の発車。車内の発車とは別 identity。 |
| `university-record-off` | `P1:17:1` | `Record feature deactivated.` | `記録機能を停止しました。` | `TUBE-AT-UNIVERSITY` | `RECORD OFF` | 対照のホームでの明示停止。既承認の応答。 |

## Brown 車内の発車と Junction 到着

| 本文 ID | Fixture | Exact English | 日本語 | 観測時 room | Command | 扱い |
| --- | --- | --- | --- | --- | --- | --- |
| `brown-car-heading` | `S1:125:1`、`S2:125:1`、`P2:15:1` | `Tubecar` | `ブラウン線の車内` | `BROWN-TUBECAR` | `IN` | 必須、見出し。University からの実乗車を照合。 |
| `brown-car-open` | `S1:125:2`、`S2:125:2`、`P2:15:2` | `This is a typical tubecar, clean and free of graffiti. The doors of the car are open.` | `よくあるチューブの車両だ。車内はきれいで、落書きもない。扉は開いている。` | `BROWN-TUBECAR` | `IN` | 必須、開扉時の乗車本文。 |
| `brown-wait` | `S1:126–128:1`、`S2:126–128:1`、`S1:130:1`、`S2:130:1`、`P2:16:1` | `Time passes...` | `時間が過ぎていく……` | `BROWN-TUBECAR` | `WAIT FOR 1 MINUTE` | 必須、同一車内での1分待機。既承認の訳語を再利用。 |
| `brown-departs-university` | `S1:126:3`、`S2:126:3`、`P2:16:3` | `The doors of the brown tubecar slide shut, and it glides out of the station in the same direction that it came from.` | `ブラウン線の車両の扉がすっと閉まり、車両は来た方へ滑るように駅を出ていく。` | `BROWN-TUBECAR` | `WAIT FOR 1 MINUTE` | 必須、車内の発車。直前に車内を確定。 |
| `brown-record-on` | `S1:129:1`、`S2:129:1` | `Record feature activated.` | `記録機能を起動しました。` | `BROWN-TUBECAR` | `RECORD` | 必須、未到着の車内での開始。既承認の応答。 |
| `brown-arrival` | `S1:130:3`、`S2:130:3` | `The tubecar glides into a station, and you can make out a sign reading:` | `車両が滑るように駅に入り、看板の文字が見えてくる。` | `BROWN-TUBECAR` | `WAIT FOR 1 MINUTE` | 必須、新しい Junction 到着時の看板導入。 |
| `brown-junction-sign-terminal` | `S1:130:4`、`S2:130:4` | `          Skybus Terminal` | `          スカイバス・ターミナル` | `BROWN-TUBECAR` | `WAIT FOR 1 MINUTE` | 必須、新しい車内到着の看板1行目、字下げ10。 |
| `brown-junction-sign-transfer` | `S1:130:5`、`S2:130:5` | `  (Transfer Between Brown and Red)` | `  （ブラウン線とレッド線の乗り換え）` | `BROWN-TUBECAR` | `WAIT FOR 1 MINUTE` | 必須、新しい車内到着の看板2行目、字下げ2。 |
| `brown-junction-doors-open` | `S1:130:6`、`S2:130:6` | `The car comes to a stop and the doors slide open.` | `車両が止まり、扉がすっと開く。` | `BROWN-TUBECAR` | `WAIT FOR 1 MINUTE` | 必須、看板後の開扉。まだ車内。 |
| `brown-out-refused` | `P2:17:1` | `You can't leave the tubecar between stations!` | `駅と駅のあいだでは車両から降りられない！` | `BROWN-TUBECAR` | `OUT` | 走行中の拒否。同じ車内に留まる。 |

## Junction ホームと地上への帰路

| 本文 ID | Fixture | Exact English | 日本語 | 観測時 room | Command | 扱い |
| --- | --- | --- | --- | --- | --- | --- |
| `junction-heading` | `S1:131:1`、`S2:131:1` | `Tube Station` | `ジャンクション駅` | `TUBE-JUNCTION` | `OUT` | 必須、見出し。車内の開扉直後に実降車した応答。 |
| `junction-platform` | `S1:131:2`、`S2:131:2` | `You are on a central platform between four sets of tracks. On the wall is a sign, in brown and red:` | `4本の線路に囲まれた中央ホームにいる。壁の茶色と赤の看板には、こうある。` | `TUBE-JUNCTION` | `OUT` | 必須、降車したホームの描写。 |
| `junction-sign-terminal` | `S1:131:3`、`S2:131:3` | `          Skybus Terminal` | `          スカイバス・ターミナル` | `TUBE-JUNCTION` | `OUT` | 必須、降車後の看板1行目、字下げ10。 |
| `junction-sign-transfer` | `S1:131:4`、`S2:131:4` | `  (Transfer Between Brown and Red)` | `  （ブラウン線とレッド線の乗り換え）` | `TUBE-JUNCTION` | `OUT` | 必須、降車後の看板2行目、字下げ2。 |
| `junction-tracks` | `S1:131:5`、`S2:131:5` | `Tracks for the Brownline tubecars lie to the southeast and northwest. Another pair of tracks, for the Redline, lie down some steps to the southwest and northeast. A stairway leads up out of the station.` | `ブラウン線の線路は南東と北西にある。階段を少し下りると、南西と北東にレッド線の線路がある。駅の外へは階段を上る。` | `TUBE-JUNCTION` | `OUT` | 必須、看板後の線路と地上出口の本文。 |
| `junction-car-waiting` | `S1:131:6`、`S2:131:6` | `A tubecar is sitting on the tracks to the southeast.` | `南東側の線路に車両が停まっている。` | `TUBE-JUNCTION` | `OUT` | 任意、車両の描写。開扉や再乗車の根拠に使わない。 |
| `junction-record-off` | `S1:132:1`、`S2:132:1` | `Record feature deactivated.` | `記録機能を停止しました。` | `TUBE-JUNCTION` | `RECORD OFF` | 必須、録画中の実降車直後の明示停止。既承認の応答。 |
| `junction-car-departs` | `S1:132:3`、`S2:132:3` | `The doors of the brown tubecar slide shut, and it glides out of the station.` | `ブラウン線の車両の扉がすっと閉まり、車両は滑るように駅を出ていく。` | `TUBE-JUNCTION` | `RECORD OFF` | 任意、降車後にホームから見た発車。先行の車内発車とは文末が異なる。 |
| `skybus-heading` | `S1:133:1`、`S2:133:1` | `Skybus Terminal` | `スカイバス・ターミナル` | `SKYBUS-TERMINAL` | `UP` | 必須、地上の建物の見出し。 |
| `skybus-terminal` | `S1:133:2`、`S2:133:2` | `This is part of the Commuter Skybus System (CSS), built during the 2010's by the now-defunct Federal Energy Independence Agency. Skybuses depart from this terminal for many suburban points. The boarding platforms lie to the northwest, and the exit to the street is southeast. A stairway leads downward.` | `ここは通勤用スカイバス網（CSS）の施設だ。いまは廃止された連邦エネルギー自立庁が2010年代に建設した。このターミナルから、郊外の各地へスカイバスが出る。乗り場は北西にあり、通りへの出口は南東にある。下へ通じる階段がある。` | `SKYBUS-TERMINAL` | `UP` | 必須、地上ターミナルの本文。 |
| `main-kennedy-heading` | `S1:134:1`、`S2:134:1` | `Main & Kennedy` | `メイン通りとケネディ通り` | `MAIN-AND-KENNEDY` | `SE / SOUTHEAST` | 必須、既承認の地名を採択経路の戻りに再利用。 |
| `kennedy-park-heading` | `S1:135:1`、`S2:135:1` | `Kennedy Park` | `ケネディ公園` | `KENNEDY-PARK` | `SW / SOUTHWEST` | 必須、既承認の見出しを再利用。非録画の帰着。 |

## 看板と履歴

看板の3組は、University のホーム、車内で新しく見えた Junction の看板、降車後の Junction ホームである。
原文欄の先頭は ASCII 空白、日本語欄の先頭は表に示した個数の U+00A0 である。
コピー時に原文の先頭空白と日本語の U+00A0 を取り除かない。
既存カタログの照合に正規化したキーを使う場合も、原文を証拠として保存し、照合済みの observation の看板順、行数、字下げを検証する。
University は導入、看板3行、階段の本文の順に並ぶ。
車内到着は待機応答、空行、到着文、看板2行、開扉文の順で、降車の応答にはホームの見出しと描写、看板2行、線路の本文が続く。
既存の bridge-v3 が保持する行と空行を使う。

車内で見える `Skybus Terminal` は到着駅の看板で、その入力の現在地は `BROWN-TUBECAR` である。
実際に `OUT` した応答の看板は `TUBE-JUNCTION` に属する。
`UP` 後の同名の見出しは地上の `SKYBUS-TERMINAL` に属する。
同じ訳文を使う看板も別の本文 ID とし、同じ command や `Tube Station` の見出しだけでどの場所かを決めない。
発車文は大学側のホームからも車内からも見えるため、同じ原文でも観測時 room を照合する。
開扉済みの到着先や保管済みの看板から、その後の入力の所在・移動可否を補わない。

T1 は既存の ordinary projector と localized host の段落で U+00A0 の字下げを制御試験した。
試験用の値は採択 fixture の原文や承認済み翻訳に含まれない。
T3 のブラウザー受入で、上表の文言、行順、字下げ、`lang`、観測時の履歴 scope を JA → EN → JA で照合する。 [T1 の制御試験](transit-runtime-evidence.md#看板の字下げの制御試験) [既存 projector](../app/story-presentation.ts)

未知の看板、車両、駅、未観測の都市ノイズや異なる原文は英語に戻す。
後続年、Part II、再入場、QA、RESTORE 後の不明な状態ではこの packet の語句を適用しない。
既承認の他課題の訳文と適用範囲は維持する。
未知の英文は日本語表示でも `lang=en`。
Raw GridWindow は英語のまま原作を表示し、時刻・日付・場所・録画状態を補筆しない。

## 表示名と地図上の入口

| 対象 | English | 日本語 | 適用と根拠 |
| --- | --- | --- | --- |
| 課題 index 4 | `Ride public transportation` | `何らかの公共交通機関に乗ること` | 既承認の checklist 項目。ペレルマンの原作 brief の既承認訳も維持。 |
| 地上の現在地 `ELM-AND-UNIVERSITY` | `Elm & University` | `エルム通りとユニバーシティ大通り` | 既承認の地名。S2 の `universityStreet`。 |
| 大学側のホーム `TUBE-AT-UNIVERSITY` | `University Tube Station` | `大学前チューブ駅` | Wrapper の現在地名。原作の英語見出し `Tube Station` はそのまま。S2 の `universityPlatform`。 |
| 車内 `BROWN-TUBECAR` | `Brownline tubecar` | `ブラウン線の車内` | 乗車後から降車確認までの現在地。S2 の `record` と `onboardArrival`。 |
| 降車先ホーム `TUBE-JUNCTION` | `Junction Tube Station` | `ジャンクション駅` | `OUT` の応答で確定した現在地。S2 の `off`。 |
| 地上の建物 `SKYBUS-TERMINAL` | `Skybus Terminal` | `スカイバス・ターミナル` | `UP` 後の現在地。看板の名称と同じ訳を使う。 |
| 帰路と公園 | `Main & Kennedy` / `Kennedy Park` | `メイン通りとケネディ通り` / `ケネディ公園` | 既承認の地名。S2 の `return` は Kennedy Park。 |

初回2041年の map `transit` は、課題 index 4 と結び付いたまま地上の駅入口を案内する。
目標は `ELM-AND-UNIVERSITY`。
原版 map 900×830 px で、曲がる University Avenue が Elm Street に合流する点はおよそ `(241, 539)` px である。
左上を原点として換算した `x=26.8%, y=64.9%` をマーカー案とする。
この座標は `PARK STREET` との交点より西側にあり、地上の Skybus Terminal から離れている。
階段は原作で `DOWN` の成功によって確認する。 [原版地図](../public/package/rockvil-map-back.jpg) [現行 landmark](../app/StoryTools.tsx) [T1 実測](transit-runtime-evidence.md#現行-ui-と操作の判定)

| 表示箇所 | English | 日本語 | 表示条件 |
| --- | --- | --- | --- |
| Hotspot、選択中の経路名、compass の経路表示、companion の経路と brief の目的地 | `University Tube entrance` | `大学前チューブ駅入口` | 確実な初回2041年の `transit`。すべて同じ目的地 ID・ラベル・マーカー座標を参照する。 |
| Hotspot の accessible name | `University Tube entrance, fieldwork destination` | `大学前チューブ駅入口、調査目的地` | 上と同条件。現地点でなければこの名前。 |
| Hotspot の現在地付き accessible name | `University Tube entrance, fieldwork destination, current location` | `大学前チューブ駅入口、調査目的地、現在地` | 地上の `ELM-AND-UNIVERSITY` にいる場合。 |
| ルートの到着表示 | `You have reached the University Tube entrance.` | `大学前チューブ駅入口に着きました。` | 地上の入口到着。ホームに入る操作は別に表示する。 |
| その他の phase と不明な状態 | `Transit` | `Transit` | 現行の `SKYBUS-TERMINAL`、`x=39.5%, y=50%`、既存 suffix と到着表示。英語のラベルは `lang=en`。 |

確実な地上位置から入口まで、既存 navigator の徒歩経路と方角を使う。
入口に着いた時点で徒歩経路は完了する。
`DOWN`、乗降、`UP` は原作に一回ずつ送る明示操作で、地下の route を作らない。
現行の未接続 PackageOverlay はそのままとする。
初回2041年の scope が失効したときは旧目的地の到着や選択を入口の証拠に引き継がない。
目的地の選択や言語切替では入力を送信しない。

## Main と companion の専用操作

以下は main の command deck と companion の Explore で共用する。
区画名は `Tube travel` / `チューブでの移動` とし、区画の accessible name にも使う。
各ボタンの visible label と accessible name は同じ。
英語表示では `lang=en`、日本語表示では `lang=ja` を適用し、英語 command を添える場合はその部分を `lang=en` とする。

| Canonical command | English label / name | 日本語 label / name | 表示と実行の前提 |
| --- | --- | --- | --- |
| `DOWN` | `Go down to the University Tube Station` | `階段を下りて大学前チューブ駅に入る` | 地上の `ELM-AND-UNIVERSITY`。成功は次の所在と看板で確認。 |
| `WAIT FOR 1 MINUTE` | `Wait one minute` | `1分待つ` | University ホームで列車を待つ場面、または確定した Brown 車内で発車や到着を待つ場面。Junction の開扉を確認した入力では降車を提示する。 |
| `IN` | `Board the Brownline train` | `ブラウン線に乗る` | University ホームで同じ入力に対応する Brown 車両と開扉を確認済み。 |
| `OUT` | `Get off at Junction` | `ジャンクション駅で降りる` | Brown 車内で新しい Junction 到着、看板、開扉を確認済み。成功は次のホームの描写と status で確認。 |
| `UP` | `Go up to Skybus Terminal` | `階段を上ってスカイバス・ターミナルへ` | Junction ホームへの実降車を確認済み。成功は次の地上の status で確認。 |

Guided は既存の説明 `Choose an action to draft a command you can edit before sending.` / `操作を選ぶと英語のコマンドを入力欄に用意します。編集してから送信できます。` を使う。
押下で編集可能な英語 draft を置き、ユーザーが Send して初めて1入力を送る。
Actions は既存の説明 `Choose an action to send its command once.` / `操作を選ぶと、そのコマンドを1回送信します。` を使う。
押下ごとに表の英語 command を1回送る。
Classic は通常のフォームで同じ英語を入力する。 [既存の操作説明](../app/localization.ts)

Main、companion、方向 UI の条件付き移動に同じ観測条件を適用する。
Busy、char input、不明な所在、欠落や矛盾のある報告、新しい入力で確認できない停車証拠では専用操作を出さない。
乗降の根拠は、持ち越した確実な所在と現在の新しい raw turn の組で判定する。
発車、送信済みの input、RESTORE、再起動や新規セッションで古い乗降候補を失効させる。
汎用 compass の方向名や古い map 経路から条件付き出口を提示しない。
通常フォームでの原作の拒否応答は、該当の原文と照合して表示する。

`Record` / `録画開始` と `Stop recording` / `録画停止` は既存の手動録画操作を使う。
送信は既存の `record` / `record off`。
汎用の `Wait` / `待つ` は既存の `wait` を送る。
引数のない `WAIT` の既定値は10分で、原作の出来事で割り込まれることがある。 [原作の待機処理](../source/verbs.zil)
`1分待つ` は専用の別ボタンであり、汎用待機や他課題の動作を変えない。
T1 の UI 併用試行では `record` と `record off` を実際に各1回送り、短時間待機と乗降は通常フォームで送った。 [S2 の実測](transit-runtime-evidence.md#現行-ui-と操作の判定)

## 発車後に録画する案内

初回2041年の交通課題を参照する brief と、採択経路上の交通操作区画で用いる静的な案内である。
手順の文を選択しても command を送らない。
Main と companion は同じ案内を使う。
録画を開始する時機は、共通の録画操作とは別にこの案内で伝える。
時刻に応じて進む表示、回数のカウントダウン、自動待機・自動操作、予想到着・残容量の表示は含めない。

確実な初回2041年で交通項目（index 4）が未達の間は、交通項目に対する Actions の録画リマインダーと drawer ヘッダーの録画ショートカットを表示せず、下表の静的な案内を使う。
地上入口に着いた時点や、交通が未達のまま地上の Skybus Terminal に着いた場合にも適用する。

| 既存の表示箇所 | 交通項目が未達の間の扱い |
| --- | --- |
| Actions の main の録画リマインダー（`record-reminder`） | `Start recording` / `録画を開始` のボタン、`recordingStartHint`、録画中の `recordingCompleteHint` を表示しない。Main と companion の交通操作区画では下表の案内を使う。 |
| Drawer ヘッダー（`fieldwork-drawer-status`） | `Start RECORD` / `RECORD を開始` のショートカットを表示しない。Drawer の交通項目には同じ案内を掲載する。録画状態と件数は既存どおり表示する。 |

共通の手動 `Record` / `Stop recording` は従来の条件で各1回送信し、英語フォームの `RECORD` / `RECORD OFF` も使える。
先行八課題や他の phase では既存の録画リマインダーとショートカットの挙動を保つ。 [既存の録画リマインダーと drawer](../app/PrismEdition.tsx)

| English | 日本語 |
| --- | --- |
| `From Elm & University, go down to the Tube station. Wait for a Brownline train to arrive and open its doors, then board with recording off.` | `エルム通りとユニバーシティ大通りの交差点から、階段を下りてチューブ駅に入ります。ブラウン線の車両が着いて扉が開いたら、録画を停止したまま乗ります。` |
| `After boarding, watch for the train to depart. With recording off, wait one minute twice, using two separate commands. Count only commands sent after the departure message.` | `車内で発車を確認したあと、録画を停止したまま、1分待つ操作を別々に2回行います。発車したときの入力は、この2回に含めません。` |
| `Start recording while the train is still between stations. Then wait one more minute with a single command.` | `車両がまだ走行中のうちに録画を始めます。そのあと、1分待つ操作を1回行います。` |
| `When the train arrives at Junction and opens its doors, get off immediately with recording still on, then stop recording.` | `ジャンクション駅に着いて扉が開いたら、録画したまますぐに降ります。ホームに降りたら録画を停止します。` |
| `Go up to Skybus Terminal. Head southeast, then southwest, to return to Kennedy Park.` | `階段を上ってスカイバス・ターミナルへ出ます。南東、南西の順に進むとケネディ公園に戻ります。` |

録画開始は未到着の車内で受理されることが条件である。
録画開始より前や同じ入力で到着した場合、または次の1分待機で新しい録画中の到着を確認できない場合は、その入力で採択経路の実走検証を止める。
発車の観測は車内の応答で確認し、ホームで見た発車や時計だけで手順を進めない。
`IN` と同じ入力の発車は T1 の観測契約で扱えるが、採択 fixture では発車文を `WAIT FOR 1 MINUTE` で観測した。
`IN` の応答に未採択の発車文が出た場合は、英語で表示する。
録画窓の達成は、新しく録画中の車内到着、録画したままの実降車、明示停止を順に確認した時点で補助表示に反映する。 [承認済みの録画窓](transit-recording-window-decision.md)

## 現在地、読み上げ、録画要項

| Surface | English / 日本語 | 動的値と読み上げ |
| --- | --- | --- |
| Current place、companion の場所見出し、drawer の現在地、navigator / compass の場所名 | 上表の確認済み現在地名。 | 現在地は同じ観測時 room から選ぶ。見出しの時代は既存の `{year} · {place}`。翻訳した地名だけ日本語で読み上げ、不明な地名は英語。 |
| Identity rail | `PRISM`、`Simulation`、`2041`、`Rockvil` または既存 `ロックヴィル`、`Release 79`。 | 既存の表示・読み上げ規則。モードと観測済みの時代を表示し、到着予定や録画達成を追加しない。 |
| Wrapper live status | `Simulation Mode. {place} {year}`。例は `Simulation Mode. Brownline tubecar 2041` / `Simulation Mode. ブラウン線の車内 2041`。 | 既存の polite announcement。モードは `lang=en`、日本語の地名だけ `lang=ja` の子要素。未確定の場所や時刻を生成しない。原作の GridWindow の `Simulation Mode (recording)`、location、time、date はそのまま。 |
| Navigator / compass / companion の案内、drawer の地図 | 既存の `Route to` / `目的地への経路`、`Draft next step` / `次の移動を入力欄へ`、`Take next step` / `次の移動を実行`、`Open map & route planner` / `地図と経路案内を開く`。 | 地上では既存の歩数、次の方角と場所の組を使う。方角・command は英語。場所・目的地の各語は対応する地名の言語で読む。 |
| Drawer のタブ、見出し、要項 | 既存の `Map & recording brief` / `地図と録画要項`、`Map & route` / `地図と経路`、`Brief` / `要項`、`Fieldwork checklist` / `現地調査チェックリスト`。 | 既存のタブ名、選択状態、件数とラベルを使う。課題 index 4 は上表の既承認文。移動先は scope をそろえた `transit`。 |
| Drawer の交通項目の地図ボタン | 既存の `Show on map` / `地図で表示` と、選択後の `Route plotted` / `経路を表示中`。 | Accessible name は既存の `Plot route for Ride public transportation` / `何らかの公共交通機関に乗ることへの経路を表示`。選択する目的地だけが確実な初回2041年の大学側入口になる。 |
| 録画状態と進捗 | 既存の `Recording now` / `録画中`、`Recording is off` / `録画は停止中`、`{count}/9 recorded` / `{count}/9 録画`、`{count} of 9 recorded` / `9件中{count}件を録画`。 | 録画状態は観測された原作の状態。件数は既存8項目と交通の補助判定の合計。原作の録画バッファを表示しない。 |

交通項目には既存の要項説明 `RECORD must be active during the experience. Checkmarks are estimates based on Release 79 responses.` / `体験中は RECORD を有効にしてください。チェックは Release 79 と同じ反応を手がかりにする補助的な推定です。` と、発車後の録画案内を用いる。
先行八課題のラベルと補助判定は既存のものを使う。
原作に見える半分の警告は引き続き出た入力に残し、採択 fixture に出ていない満杯警告には英語表示を使う。
満杯や自動停止、途中 OFF、入力・状態の欠落があれば、成立前の交通録画の判定を破棄する。

交通の明示停止で補助表示が9件そろったとき、drawer の要項に次の文を添える。
Canonical session はそのまま通常入力を受け付ける。
経路到着、駅での発車観測、録画開始だけでは交通にチェックを付けない。

| English | 日本語 |
| --- | --- |
| `All nine recording tasks are marked in this reader. The checkmarks are estimates from the story’s responses. You are still in Simulation Mode.` | `このリーダーの録画要項では9件すべてにチェックが付きました。チェックは原作の応答をもとにした推定です。現在も Simulation Mode にいます。` |

補助表示は原作の正式評価や帰還許可に使わない。
`Simulation Mode` と英語 command は日本語文の中でも `lang=en` とする。
9件の補助表示をきっかけに `ABORT`、帰還、録画バッファの消去、次 phase への遷移を起こさない。 [T1 の操作台帳](transit-runtime-evidence.md#現行-ui-と操作の判定) [現行の読み上げと要項](../app/PrismEdition.tsx)

## 検証と引き継ぎ

承認時に raw fixture、原稿の英日と出力順、地図、操作、表示・読み上げの対照を独立 Sol が確認する。
`*copy-packet.md` は実装の入力なので、CI 分類は Full である。
提出前の照合では、原文39行の台帳に対応する129箇所の raw 出力、実 command、観測場所、7行の字下げを確認した。
相対リンク、差分、canonical SHA-256、lint、型チェック、ユニットテスト57件を確認した。
最終 head / base の手動 Full と readiness を経て T2 をマージする。
通常の Full は artifact を保存しない。
T3 では実際に接続した文言の表示と読み上げ、看板の字下げと履歴、初回2041年の境界をブラウザーで確認する。
Actions の実走と制御試験で、次の項目も確認する。

- 地上入口、University ホーム、乗車後の発車前、発車後の非録画待機では、main、companion、drawer のどこにも早い録画開始を促すボタンや説明が出ず、同じ英日案内を読める。
- 録画開始から明示 OFF の直前までは、汎用の完了案内を出さず、原作の録画状態を表示する。交通が未達のまま Skybus Terminal に着く場合も、汎用の開始ボタンを出さない。
- 案内を読む操作や言語切替では入力が進まず、共通の手動 `Record` / `Stop recording` は押下ごとに対応する `record` または `record off` を1回送る。先行八課題、他の phase、Classic では既存の操作と案内の範囲を保つ。

[CI 運用](ci-operation.md)
