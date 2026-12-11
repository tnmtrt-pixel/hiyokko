/* ひよっこのくせになまいきだ （マイスターの塔3）  core.js
 * [v2.1] 用語：master＝宝箱（守るもの・中身は図面）、dig＝壁を壊す、digPower＝ハンマー、monsters＝サビたち、intruders＝ひよっこ
 * DOM非依存の純粋ロジック。UMD：Node では module.exports、ブラウザでは window.DigCore
 * Math.random / Date は使用禁止（シード乱数 mulberry32 のみ）。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DigCore = factory();
}(typeof self !== 'undefined' ? self : this, function () {
'use strict';

// core.js —— すべて調整用。ロジック側はここ以外に数値を書かないこと。
const PARAMS = {
  version: 1,
  tickMs: 100,                 // ×1速度での1tick
  prepTicks: 600,              // 準備フェーズ最大
  entryInterval: 15,           // 同ウェーブ内の入場間隔
  popHistoryEvery: 50,         // 個体数の記録間隔
  maxEvents: 3000,             // events 配列の上限（UIが読まないときの保険）
  // [v2] 横長の大きな地下（原作のような広さ）。入口は上端の中央（w の半分）。両端の列と最下段は岩盤。
  //      entrance / preDug / masterStart は null なら w,h から自動（gridInfo）。小さい盤面のテストは grid.w/h を変えるだけでよい
  grid: {
    w: 100, h: 70,   // [v2.5] 依頼者の要望で 56×36 → 100×70（約3.5倍）
    entrance: null, preDug: null, masterStart: null, preDugLen: 3,
  },
  soil: {
    max: 30,   // [v3.0] 原作の大きさ（ふつうの壁 0〜9 が多い、ムシの壁 10〜16 はところどころ、鉱脈 17〜30）
    ironWeights: [5, 7, 12, 22, 26, 18, 10],   // 値0..6の重み  [v2.7.12] 3〜5中心（1回吸われても0になりにくい）。ムシの壁（10以上）は無し
    // [v2] 深さ（0＝上端〜1＝最下段の割合）で電力の重みを変える：浅い所は鉄、深い所ほど電力が多い
    chargeBands: [ { until: 0.22, w: [60, 14, 12, 9, 5] }, { until: 0.6, w: [25, 12, 18, 22, 15, 8] }, { until: 9, w: [15, 10, 18, 24, 20, 13] } ],   // [v2.7.12] 電力も3〜5中心（浅い所は少なめ）
    // 鉱脈の深さ（行の割合）。rowMin/rowMax は 0〜1
    ironVein:   { rowMin: 0.06, rowMax: 0.6,  center: [10, 16], ring: [3, 7] },   // [v2.7.6] はじめから頂点（17以上）は置かない：鉱脈はムシの壁まで
    chargeVein: { rowMin: 0.35, rowMax: 1.0,  center: [10, 16], ring: [3, 7] },
    mixVein:    { rowMin: 0.22, rowMax: 0.9,  iron: 11, charge: 11 },   // 混合鉱脈（鉄も電力も多い土。多いほうの系統が生まれる）
    // [v2] マップ全体にちらばる鉱脈（土 100マスあたりの数）。ステージの鉱脈（stages[].veins）は通路の近くに出る
    bgVeinsPer100: { iron: 0, charge: 0, mix: 0 },   // [v2.7.7] はじめは低い養分だけ（鉱脈なし）
    startVeins: false,   // [v2.7.7] ステージ開始時の鉱脈も置かない
    // ステージの鉱脈を置く場所：通路から土の中を数えて reachMin〜reachMax マス（掘って届く近さ）
    stageVeinReach: [2, 9],
    safeRadiusAroundStart: 1,
  },
  dig: {
    cost: { soil: 1, rock: 3 },
    t1: 1,           // [v3.0] 原作：1〜9 で1段目（サビスライム／火花小鬼）
    t2: 10,          // 10〜16 で2段目（ボルトワーム／サビ電灯）
    t3: { iron: 17, charge: 20 },   // [v2.4] これ以上で3段目＝鉱脈。[v2.14] 鉄の鉱脈→サビ犬（t4以上はサビゴーレム）、電気の鉱脈（20以上）→ライゼル・ラスト
    t4: { iron: 24 },               // [v2.14] 鉄がとても多い鉱脈（24以上）→サビゴーレム
    // [pr] 鉄と電力が両方多い土（混合鉱脈）は、多いほうの系統が生まれる（同じなら鉄の系統）。専用の いきもの は廃止
  },
  monsterCommon: {
    deathSpread: { mode:'square', reach:3 },   // [v2.7] 原作どおり：まわり7×7の土に決まった順で1ずつ。鉄分は土にだけ配り、配りきれない分は消える。電力は決まった場所に配り、通路に当たった分は消える   // [v2.5] 死んだときの養分：十字に3マス・通路に落ちた分は消える（null で旧方式）
    noCap: true,         // [v2.7.8+] 依頼者：ステージのいきものの上限なし（全体・種ごと・持ち越しとも）
    capTotal: 160,       // いきもの 全体の上限（種ごとの上限は monsters[id].cap）  [v2] 大マップ 80→110
    eatBelow: 80,        // まんぷく度がこれ未満なら食べる
    eatCd: 30,
    bodyMax: 60,         // body.iron / body.charge それぞれの上限  [v3.0] 原作の大きさ 18→60
    dmgRand: [0.8, 1.2],
    huntRadius: 6,
    depositSearchRadius: 2,
    depositFallbackRadius: 4,   // [r2] 距離2までに入りきらない養分は距離4まで探して返す（通路だらけの場所での消滅を減らす）
    lifeJitter: 0.15,           // [r2] 寿命を ±15% ばらつかせる（同世代がいっせいに寿命で全滅しないように）
    satietyMax: 100,
    // [mv] うろうろ移動も突き当たりまで直進し、突き当たりでランダムに向きを変える（引き返すのは他に道が無いときだけ）。
    //      junctionTurn：分かれ道で曲がる確率（0＝曲がらない）。on:false で旧方式（毎マス、直前のマス以外からランダム）
    straight: { on: true, junctionTurn: 0 },
  },
  // [pr] いきもの は「2系統×3段＝6種」。lines の並び順＝図鑑・（今後の）強化画面の6枠の並び順。
  lines: {
    iron:   ['sabigoro', 'nejimushi', 'tokage'],   // 鉄（養分）系：サビスライム → ボルトワーム → サビ犬
    charge: ['hibana',   'lamp'],                 // 電気（魔分）系：火花小鬼 → サビ電灯。[v2.16.4] 3段目は鉱脈から：鉄の鉱脈→サビ犬（24以上はサビゴーレム）、電気の鉱脈→ライゼル・ラスト
  },
  // 種ごとの数値はすべて monsters[id] にまとめる。先頭の行＝基本ステータス（強化LVはこの行の hp/atk に倍率を掛ける）、
  // 2行目以降＝その種のふるまい。cap＝この種の上限数。
  // [v2.4] 作り直し：magic:true＝魔法攻撃（ひよっこの魔防で減る。ほかは物理＝物防で減る）。pdef＝サビの物防（ひよっこの攻撃から引く）
  monsters: {
    // サビスライム（生産者・運び屋）：壁を壊すと「サビの芽」（sprout：動けない・戦えない幼体）で生まれ、sprout.ticks で成体。
    //   まわりの壁から鉄分を吸って体にため（absorb）、移動先の壁に吐き出して鉄分を運ぶ（deposit）。体の鉄分が一定で分裂（split）
    sabigoro: { name:'サビスライム', line:'iron', tier:1,
      hp:16,  atk:13, atkCd:15, range:1, moveTicks:8,  life:900,  cap:44,   // [v2.7] 原作：発生16・上限21   // [v2.5] 寿命は元の900にもどす（依頼者）。歩いて弱る仕組み（moss）もあり
      hunger:null, aggro:0,
      sprout:null,   // [v2.7.5] 原作どおり芽はなし：壁を壊すとすぐ大人のスライムで生まれる
      // [v2.5] 原作のコケの一生：移動→吸う（最大3）と吐く（1を残して全部）を交互に、1歩ごとに弱り、吸うと回復。
      //   弱って（HP≤2）養分2以上ならその場で「サビのつぼみ」（5×5から集める）→ 養分8で「サビの花」（7×7から集め、胞子でしびれ）
      //   → 花は吸うほど弱り、枯れると集めた養分に応じて新しいサビスライムを最大5匹生む（壁を壊さなくても増える）
      moss:{ absorbMax:3, keep:1, healPerAbsorb:1,   // [v2.7.2] 3→1：吸っても回復しすぎず、ちゃんと弱ってつぼみになる
        hpMax:21, moveLoss:1, moveLoss2Chance:0.5,   // [v3.0] 原作どおり、1マスの移動で体力が1〜2減る（弱るとつぼみ）。体力上限21
        budAt:{ bodyMin:2, hpMax:2 },
        bud:{ hp:8, hpMax:10, reach:2, every:20, flowerAt:8, starveEvery:60, fromMax:10 },   // [v2.7] つぼみは弱った体力（0〜2）のまま。吸うと1回復、上限10   // fromMax：養分11以上の壁からは吸わない
        flower:{ hp:18, hpMax:21, reach:3, every:12,   // [v2.7.11] 25→12：花の期間 約45秒→約22秒
            maxBody:11, atk:9, range:3, atkCd:30, stun:12, spawnMax:8, perChild:1, fromMax:10 } } },   // [v2.7.2] 枯れると養分1につき1匹（最大8）   // [v2.7] 花は発生18・上限21。胞子の回数制限はなし（原作）
    // ボルトワーム：幼虫→（eatenTotal 食べる）→サナギ→成虫（adult：大きく強い・中堅の壁役）。成虫だけが卵を産む。
    //   食べる：サビスライム（芽も）と、サビ犬の卵（eatsEgg）
    nejimushi:{ name:'ボルトワーム', line:'iron', tier:2,
      hp:23,  atk:20, atkCd:10, range:1, moveTicks:5,  life:1600, cap:27, hpMax:64, timeDecay:true, eatHeal:6,   // [v2.7.11] 食べると少し回復（胞子・時間で弱ったままサナギになれないのを防ぐ）   // [v2.7] 上限64  [v2.7.2] 食べての回復はなし
      hunger:{ start:60, ticks:12, starveTicks:10 }, aggro:3,   // [v2.7.2] おなかがすく速さ 6→12（食べすぎ対策）
      eats:{ sabigoro:60 }, eatsEgg:{ tokage:60, golem:60, raizel:60 }, eatsPhero:true,   // [v2.7] 幼虫はゴーレムの卵も食べる。フェロモンも食べる
      adult:{ hp:37, hpMax:76, atk:26, pdef:3, mres:0.5, moveTicks:6, size:1.25 },   // [v2.5] 成虫は魔法に強い（魔法のダメージ×mres）
      evolve:{ to:'nejimushi', eatenTotal:0, ageAtLeast:0, pupaTicks:100, pupaHp:44 },
      // [v2.5] 原作のムシ類：養分（鉄分）が pupaBody 以上・体力が一定以上で、上下左右のうち2マスが壁の場所（一本道）でサナギに。
      //   サナギの体力＝幼虫の体力−pupaHpLoss。成虫は鉄分 layAt 以上・体力が一定以上で、親の鉄分が keep を下回らないように幼虫を産む（数匹のことも）。
      //   成虫は卵を食べない（花も食べない＝依頼者の指示）。空腹に耐えられないと幼虫を食べる。ひよっこを倒すと体力全回復＋ひよっこの養分を取りこむ。分かれ道ではランダムに曲がる
      bug:{ pupaBody:13, pupaHpAtLeast:0.5, pupaHpLoss:20, pupaHpMax:44, layAt:13, keep:7, layHpAtLeast:0.5, perLarva:3, maxLarvae:3, starveEatLarva:15, junctionTurn:0.5 },
      breed:{ adultOnly:true, satietyAtLeast:0, eatenSince:0, eggTicks:50, eggHp:8, satietyCost:0 } },
    // サビ犬（2次消費者）：鉄の鉱脈を壊すと生まれる。ボルトワーム（幼虫・成虫）を食べる。
    //   巣（nest）：気に入った広さ（まわり3×3の通路が room 以上の部屋、または行き止まり）でだけ卵を産む。巣の場所が無いと増えない。
    //   ひよっこを見つける（aggro マス以内）と足が速くなる（dashMul）
    tokage:   { name:'サビ犬', line:'iron', tier:3,
      hp:160, atk:36, pdef:3, atkCd:12, range:1, moveTicks:6,  life:2400, cap:13, hpMax:240, eatHeal:30, timeDecay:true,
      hunger:{ start:70, ticks:12, starveTicks:10 }, aggro:5, dashMul:0.5, eatBelow:40,   // [v2.8.1] おなかがすいた時だけ食べる（ワームの食べられすぎ対策）
      eats:{ nejimushi:50 },
      // [v2.5] 原作のトカゲ：2×3以上の空間に巣を作る（養分を使う、消える）。養分と体力があれば巣で20秒かけて産卵（その間は動かない・年をとらない）。
      //   子の鉄分＝親の電力と同じ（親の電力は減らない）。親の電力が0なら子は鉄分0・電力1。孵化18秒。宝箱のある巣では産まない。1歩でたまに体力-1
      nest:{ w:2, h:3, search:10, stay:4 },
      lizard:{ nestCost:14, nestHp:2, layCost:12, layHp:40, layTicks:200, hpAtLeast:0.5, moveLossChance:0 },   // [v2.7.8] 歩いて減るのはやめ、時間で減る（原作）
      breed:{ nest:true, satietyAtLeast:0, eatenSince:0, eggTicks:180, eggHp:10, satietyCost:0 } },
    // 火花小鬼（電気の運び屋）：壁の電力を吸い（absorb）、運んで吐き出し（deposit）、たまると分裂。
    //   攻撃（魔法）でひよっこの MP を drainMp 減らす（魔法使い・僧侶に強い）
    hibana:   { name:'火花小鬼', line:'charge', tier:1,
      hp:10,  atk:10, magic:true, drainMp:2, atkCd:10, range:1, moveTicks:3,  life:600,  cap:33, timeDecay:true,
      hunger:null, aggro:0,
      // [v2.5] 原作のエレメント：魔分（電力）版のコケ。吸う（最大3）と吐く（1を残して全部）を交互に。吸うと体力回復。
      //   体力 splitHp 以上で分裂（体力−splitCost、電力は親子とも1＝電力の総量が増える）。攻撃でMP−2、体に電力＋2、ひよっこのそばの土（最大2マス）に電力＋1
      element:{ absorbMax:3, keep:1, heal:3, hpMax:54, splitHp:51, splitCost:48, gainPerHit:2, soilPerHit:1, soilCells:2 } },
    // サビ電灯（狙撃手）：上下左右の直線 range マス以内（通路ごし）のひよっこへ雷（魔法）。体は弱い。
    //   火花小鬼・ボルトワームを食べる。体の電力が breed.chargeAtLeast たまると卵を産む（増える）。
    //   体の鉄分が flicker.ironAtLeast 以上だと「ちらつき光」：となりのひよっこを ticks のあいだ動けなくする（cd ごと）
    lamp:     { name:'サビ電灯', line:'charge', tier:2,
      hp:80,  atk:26, magic:true, atkCd:14, range:9, moveTicks:5,  life:1500, cap:22, hpMax:180, eatHeal:20, missChance:0.3, timeDecay:true,   // [v2.7] ときどき1マスずれた所に撃つ
      hunger:{ start:60, ticks:12, starveTicks:10 }, aggro:0, eatBelow:40,   // [v2.8.1] 同上
      eats:{ hibana:35, nejimushi:45 },
      // [v2.5] 原作のリリス：直線9マス先まで敵を見つけて魔弾。角では必ず曲がる。電力 split.at 以上で分裂（電力−split.cost）。
      //   鉄分 pheromone.cost でフェロモン（ちらつき光）を置く：ひよっこが上を通ると数秒止まる。体力は2秒で1減り、0で消える。サビが上を通ると最大まで回復
      split:{ at:16, cost:12 },
      bolt:{ line:true }, junctionTurn:1,
      pheromone:{ ironAtLeast:5, cost:5, hp:30, decayEvery:20, stunBase:10, immune:30, spacing:3 } },
    // サビゴーレム（切り札）：電気の鉱脈を壊すと生まれる（まれ）。サビ犬・サビ電灯を食べる。まわり1マスをまとめて殴る（物理）。
    //   戦ってHPが layEgg.hpBelow を切ると、卵を産んで倒れる。卵の強さ（boost）は体の鉄分＋電力で決まる
    golem:    { name:'サビゴーレム', line:'iron', tier:3,
      hp:540, atk:60, pdef:6, atkCd:20, range:1, moveTicks:12, life:3000, cap:7, hpMax:600,
      hunger:{ start:100, ticks:20, starveTicks:15 }, aggro:0,
      // [v2.5] 原作のドラゴン：横にしか動かない・横にしか攻撃しない（上下から攻められるとひとたまりもない）。
      //   かみつき（物理・となり）と火炎（魔法・横一列の2〜fireRange マス。目の前のサビも燃やす）。なんでも食べるが回復は少ない。
      //   体力は放っておいても少しずつ減る。一定以下になると卵を産んで倒れる（数は増えない）。卵になるとき養分の半分を土に出し、半分を卵が持つ。
      //   卵の体力：自然に弱って産んだ＝eggHpNatural、ひよっこにやられて産んだ＝eggHp
      horiz:true, eatsAll:true, eats:{}, eatHeal:14, decayEvery:6,   // [v2.7.8] 13→6：寿命で倒れるのをやめ、自然に弱って卵を産む（原作）
      fire:{ range:4, atkMul:0.67, cd:30, burnMonsters:true },
      layEgg:{ hpBelow:0.3, eggTicks:120, eggHp:500, eggHpNatural:4, hurtBonus:true, boostPer:0.007, boostMax:1.6 } },
    // [v2.14] ライゼル・ラスト（錆翼竜・ゴーレムの電力版）：電気の鉱脈（電力20以上）を壊すと生まれる（とてもまれ）。強化LV・個体数グラフはサビゴーレムといっしょ。
    //   横にしか動かない。雷翼ブレス＝向いている横一列の breath.range マス先まで、ひよっこを全員つらぬく雷（魔法・サビは燃やさない）。
    //   雷翼展開＝まわり aura.r マスのサビの攻撃力 ×aura.atkMul。放っておくと弱り、弱ると卵を産んで倒れる（ゴーレムと同じ）。[v2.14.6] 強化LVは自分だけ
    raizel:   { name:'ライゼル・ラスト', line:'charge', tier:3,
      hp:480, atk:56, pdef:4, atkCd:20, range:1, moveTicks:11, life:3000, cap:7, hpMax:540,
      hunger:{ start:100, ticks:20, starveTicks:15 }, aggro:0,
      horiz:true, eatsAll:true, eats:{}, eatHeal:14, decayEvery:6,
      breath:{ range:5, atkMul:0.8, cd:36 },
      aura:{ r:3, atkMul:1.2 },
      layEgg:{ hpBelow:0.3, eggTicks:120, eggHp:450, eggHpNatural:4, hurtBonus:true, boostPer:0.007, boostMax:1.6 } },
  },
  intruderCommon: {
    stamina: 6000, vision: 5,   // [v2.8.2] 1800（3分）→6000（10分）：ひよっこの帰宅が早すぎた
    grabTicks: 20, carryMul: 1.3, bossCarryMul: 1.3,   // [pr] carryMul 1.5→1.3  [v2] bossCarryMul 1.0→1.3（大マップ・キャンペーンでボスが強すぎたので）
    scoutBlockCount: 2,
    knockoutDeposit: { iron:10, charge:10 }, bossKnockoutDeposit: { iron:20, charge:20 },
    reward: { normal:3, boss:15 },   // [r2] 4→3（侵入中に掘り続けるプレイが強すぎたので）
    // [r2] 疲れ：入ってから歩いたマス数が freeSteps を超えると、1マスごとに攻撃 -perStep（下限 minMul）。ボスは bossRate 倍の速さで疲れる
    //      → 長い通路（つづら折り・行き止まり）で挑戦者を消耗させる意味が出る
    fatigue: { freeSteps: 10, perStep: 0.015, minMul: 0.6, bossRate: 0.5 },
    // [r2] ボスの前進：射程内に敵がいても、holdTicks 続けて立ち止まって戦ったら、攻撃しながら前進を始める（移動間隔×moveMul）。
    //      1マス進むごとに holdAfterMove だけ立ち止まる（0＝射程内の敵がいなくなるまで前進し続ける）。敵がいなくなると holdTicks からやり直し
    bossMarch: { holdTicks: 40, holdAfterMove: 0, moveMul: 1.5 },
    // [v2] ボスはやる気が切れないので、大きな工房で迷い続けないよう、lostSteps マス歩いても匠を見つけられなければ匠の場所に気づく
    bossLostSteps: 300,
    // [mv] 探索中の移動は「突き当たりまで直進」（原作どおり）。on:false で旧方式（毎マス、訪問回数が最小のマスへ）
    //  突き当たり（前が通路でない）に着いたら、引き返す以外の方向から「その先のマスの訪問回数」が最小の向きを選ぶ（同点は乱数）。
    //  引き返すのは他に道が無いときだけ。分かれ道では曲がらない。
    //  revisitTurn：前のマスの訪問回数がこれ以上（もう通った道）で、横にそれより訪問の少ない道があれば、分かれ道でもそちらへ曲がる
    //               （行き止まりから引き返す帰り道で、まだ見ていない枝に入る／広間で往復し続けない。0＝無効で、完全に直進のみ）
    straight: { on: true, revisitTurn: 1 },
    // [v2.4] ステータス：ダメージ＝攻撃−防御（物理は物防 pdef、魔法は魔防 mdef。最低1）。
    //   lvGrow：ステージのLV（stages[].lv）が1上がるごとに HP・MP・攻撃 が ×(1+値)、防御は defEvery LVごとに +1（ボスは成長しない）
    //   mpRegen：every tick ごとに MP が amt もどる
    lvGrow: { hp: 0.25, mp: 0.05, atk: 0.15, defEvery: 2, defAdd: 5 },   // [v3.0] 原作の大きさに合わせて防御の伸びも ×5
    mpRegen: { every: 40, amt: 1 },
  },
  // [v2.4] 職業の基本値（LV1）。spd（はやさ）は表示用＝ 60÷moveTicks。skill＝MPを使うスキル
  //   warrior 回転斬り spin：となり（mul）のサビ全部に攻撃。minFoes 体以上いるとき
  //   mage    通常攻撃が魔法（spellMp 消費。MPが足りないと weakMul 倍の弱い杖の一撃・射程1）。スキル 貫通の雷 bolt：直線 len マスをつらぬく
  //   priest  回復 heal：MP を mp 使って仲間を回復（MPが無いと回復できない）
  //   scout   気配さがし sense：afterSteps 歩いたら、ticks のあいだ宝箱の方向へまっすぐ向かう
  //   tank    守りの構え guard：サビと戦い始めたら ticks のあいだ 物防 +add
  // [v3.0] 原作の大きさ：サビの体力・攻撃が大きくなった分、ひよっこの HP×4・攻撃×2.5・防御×5・回復×4（MP とスキルの消費は原作の大きさのまま）
  classes: {
    warrior:{ label:'剣士',   color:'#e04848', hp:184, mp:12, atk:18, pdef:5, mdef:0, atkCd:12, range:1, moveTicks:6,
      skill:{ id:'spin', name:'回転斬り', mp:4, cd:50, minFoes:2, mul:1.0 } },
    mage:   { label:'魔法使い', color:'#9a5ad8', hp:100, mp:24, atk:15, pdef:0, mdef:15, atkCd:18, range:2, moveTicks:7, aoe:1, magic:true, spellMp:2, weakMul:0.4,
      skill:{ id:'bolt', name:'貫通の雷', mp:6, cd:60, len:4, mul:1.5 } },
    priest: { label:'僧侶',   color:'#3fbf6a', hp:120, mp:30, atk:5, pdef:5, mdef:15, atkCd:15, range:1, moveTicks:7, heal:24, healCd:30, healRange:3,
              revive:{ mp:20, ticks:80, hp:0.5, safe:2 }, noTire:true,   // [v2.8.3] 回復役はあきらめて帰らない。仲間が倒れたら、まわりにサビがいない所で詠唱して復活させる（攻撃されると詠唱やりなおし）
      skill:{ id:'heal', name:'回復', mp:3 } },
    scout:  { label:'斥候',   color:'#e0b400', hp:80, mp:10, atk:8, pdef:0, mdef:0, atkCd:10, range:1, moveTicks:3, vision:8,
      skill:{ id:'sense', name:'気配さがし', mp:5, cd:200, ticks:50, afterSteps:25 } },
    tank:   { label:'重装',   color:'#8a96a6', hp:400, mp:8, atk:13, pdef:20, mdef:0, atkCd:14, range:1, moveTicks:10,
      skill:{ id:'guard', name:'守りの構え', mp:3, cd:90, ticks:50, add:20 } },
    boss:   { label:'ボス',   color:'#f0c040', mp:0, pdef:0, mdef:0 },
  },
  // 個別キャラ。指定した項目だけクラス値を上書き
  chars: {
    wolf:{cls:'warrior', name:'ウルフ', traits:{pinch:{hpBelow:0.3, atkMul:1.5}}},
    gorilla:{cls:'warrior', name:'ボルトゴリラ', traits:{chain:{mul:0.5}}},
    rocker:{cls:'warrior', name:'セブンティーン', traits:{gamble:{chance:0.2, mul:3}}},
    raika:{cls:'warrior', name:'ライカ', traits:{double:{mul:0.6}}},
    okajun:{cls:'warrior', name:'オカジュン', traits:{counter:{chance:0.3}}},
    sakamata:{cls:'warrior', name:'サカマタ', traits:{comeback:{hpBelow:0.25, heal:0.3}}},
    onmyo:{cls:'mage', name:'オンミョウ', traits:{slow:{ticks:40, mul:2}}},
    tsukiyo:{cls:'mage', name:'ツキヨ', traits:{crit:{chance:0.25, mul:2}}},
    nero:{cls:'mage', name:'ネロ', aoe:0, traits:{stun:{ticks:20}}},
    shion:{cls:'mage', name:'シオン', traits:{burn:{every:10, dmg:3, times:5}}},
    kuromio:{cls:'mage', name:'クロミオ', aoe:0, traits:{pierce:{len:3}}},
    panpi:{cls:'mage', name:'パンピ', aoe:2, atkCd:30},
    pukari:{cls:'mage', name:'ぷかり', aoe:0, traits:{stun:{ticks:20}}},
    dodo:{cls:'priest', name:'ドド先輩', hp:136, heal:20},
    seraph:{cls:'priest', name:'セラフ', heal:28},
    shiranagi:{cls:'priest', name:'シラナギ', heal:48, healCd:40},
    tsugi:{cls:'priest', name:'ツギハギ', traits:{revive:{range:3, hp:0.3}}},
    owl:{cls:'priest', name:'ホー博士', heal:0, traits:{auraAtk:{range:2, add:6}}},
    gennou:{cls:'priest', name:'ゲンノウ', heal:12, traits:{auraDef:{range:2, add:5}}},
    fox:{cls:'scout', name:'ギアフォックス', traits:{dodge:{chance:0.2}}},
    mouse:{cls:'scout', name:'チュータ', traits:{call:{range:10, ticks:200}}},   // [r2] call：通路距離10以内の仲間に20秒間 匠の位置を伝える
    hayate:{cls:'scout', name:'ハヤテ', traits:{firstStrike:{mul:3}}},
    tsubasa:{cls:'scout', name:'つばさ', traits:{counter:{chance:0.3}}},
    keta:{cls:'scout', name:'ケタケタ', traits:{fickle:{}}},
    robot:{cls:'tank', name:'メカロボ'},
    guardian:{cls:'tank', name:'ガーディアン', traits:{thorns:{dmg:3}}},   // [pr] thorns 2→1（いきもの が全滅しやすすぎたので）
    kurogane:{cls:'tank', name:'クロガネ', traits:{guts:{}}},
    raiga:{cls:'tank', name:'雷牙', hp:480, moveTicks:12},
    safegear:{cls:'tank', name:'セーフ・ギア', traits:{grow:{add:3, max:15}}},
    hakurou:{cls:'tank', name:'ハクロウ', pdef:30},
    spino:{cls:'tank', name:'スピノボーン', hp:280, atk:30, atkCd:20},
    // ボス
    // [bal] lionex hp 200→320, 雷 15→18 ／ sora hp 260→430, 移動 6→5, ドローン 80→60tick
    // [v2.4] ボスは個別のステータス（lv は表示用。ステージのLVで成長しない）。雷・ドローンは MP を mp 使う（火花小鬼で止められる）
    lionex:{cls:'boss', name:'ライオネクス', lv:5, hp:1200, mp:40,   // [v2] 420→300
      atk:20, pdef:10, mdef:5, atkCd:12, range:1, moveTicks:7,
      traits:{thunder:{every:80, radius:3, dmg:54, mp:5}}},   // [v2] 雷 60→80tick
    sora:{cls:'boss', name:'匠', lv:8, hp:1120, mp:40, atk:15, pdef:5, mdef:15, atkCd:12, range:3, moveTicks:6,   // [v2] hp 500→280, 移動 5→6
      traits:{knowsMaster:{}, droneStrike:{every:60, radius:5, dmg:36, mp:5}}},
    eclipse:{cls:'boss', name:'エクリプス', lv:9, hp:1600, mp:20, atk:25, pdef:10, mdef:10, atkCd:14, range:1, moveTicks:7,
      traits:{invert:{every:100, radius:3}}},
    nox:{cls:'boss', name:'ノクス', lv:9, hp:1200, mp:20, atk:23, pdef:20, mdef:5, atkCd:12, range:1, moveTicks:7, traits:{thorns:{dmg:12}}},
    aurum:{cls:'boss', name:'アウルム', lv:9, hp:1400, mp:20, atk:20, pdef:5, mdef:20, atkCd:12, range:2, moveTicks:8, traits:{regen:{every:30, hp:20}}},
    verdict:{cls:'boss', name:'ヴェルディクト', lv:9, hp:1120, mp:20, atk:18, pdef:10, mdef:10, atkCd:12, range:2, moveTicks:6, traits:{call:{range:10, ticks:200}}},
  },
  master: {
    confirmNear: 12,   // [v2] 侵入前の「匠はここでいい？」で、入口からの通路の距離がこれより近いと注意を出す
    // [v2.1] master は「宝箱」。自分では歩かない（walkTicks は旧仕様の名残。使わない）。落ちたらその場に置かれたまま
    walkTicks: 7, dropStunTicks: 30, prepTeleport: true,
    skillUses: 1,   // 担当スキルは1ステージ1回
  },
  // [v2.1] 初代マイスターの「試練の担当」スキル（旧：匠スキル「夜に磨く」の置き換え）。stages[].founder がそのステージの担当
  //   ticks …… 効果の長さ。monAtkMul …… サビの攻撃倍率、foeAtkMul …… ひよっこの攻撃倍率、slowMul …… ひよっこの歩く間隔の倍率
  //   healFull …… 使った瞬間にサビ全回復、healEvery/healFrac …… 効果中 healEvery tick ごとに最大HPの healFrac 回復
  //   burst …… 使った瞬間に、塔の中のひよっこ全員へ（最大HP×frac＋flat）のダメージ（ボスは bossFrac）。守りは無視
  //   migaku は旧スキル（比較用。sim --skill migaku）
  founders: {
    kura:   { name:'クーラ', skill:'切削液の水たまり', desc:'ひよっこの足もとに切削液の水たまり。歩くのがおそくなる', ticks:200, slowMul:2.2, monAtkMul:1.3,
              line:'切削液で ぬるぬるぷる！ ゆっくり歩くぷる〜！' },
    shadow: { name:'シャドー', skill:'打音検査', desc:'ひよっこの場所と宝箱までの道が全部わかる。ひよっこの攻撃が下がる', ticks:200, foeAtkMul:0.4, monAtkMul:1.3,
              line:'静かにしろ。……聞こえたぞ。俺様には 全部お見通しだ！' },
    fairy:  { name:'フェアリー', skill:'光の蝶', desc:'光の蝶がサビたちを全回復。しばらく回復が続く', ticks:150, healFull:true, healEvery:25, healFrac:0.3, monAtkMul:1.2,
              line:'光の蝶さん、みんなを元気にしてあげて……。' },
    soul:   { name:'ソウル', skill:'青い鬼火', desc:'青い鬼火が塔の中のひよっこ全員にダメージ', burst:{ frac:0.3, flat:48, bossFrac:0.15 }, ticks:60, monAtkMul:1.2,
              line:'ケケッ！ 青い鬼火、いっくよー！' },
    tako:   { name:'タコナイン', skill:'タコ隊列', desc:'隊列のかけ声で、サビたちの攻撃が大きくアップ', ticks:180, monAtkMul:1.7,
              line:'タコナイン、隊列！ 9匹そろって 1人だ！' },
    // S6（最後の試練）だけは5人そろって登場
    all:    { name:'初代マイスター', skill:'始原の陣', desc:'5人の力をあわせる。サビ全回復・攻撃アップ・ひよっこの足をおそく', ticks:170, healFull:true, monAtkMul:1.5, slowMul:1.4,
              line:'5人の技を、ひとつに！ 始原の陣！' },
    migaku: { name:'旧スキル', skill:'夜に磨く', desc:'比較用', ticks:150, healFull:true, monAtkMul:1.5, line:'' },
  },
  founderOrder: ['kura', 'fairy', 'soul', 'shadow', 'tako'],   // 無限の試練：ボスのウェーブでスキルがもどるたびに次の担当へ
  undo: { ticks: 100 },        // [r2] 準備中、掘ってから10秒以内なら直前の1回を取り消せる
  score: { kill:100, digLeft:10, monsterLeft:5, star:300, endlessWave:1000 },
  // [v2] キャンペーン（本編 S1→S6 を1本の工房で続けて遊ぶ）。数値はすべてここで調整する
  campaign: {
    // ステージとステージの間の いきもの：
    //   maxTotal をこえた分は、段の低い・年をとった順に「部品にもどる」（体の養分は土へ返す）
    //   minTotal より少なければ、足りない1匹につき powerPerMissing のほりパワーを「応援」として足す
    //   ageKeep：引き継いだ いきもの の年齢をこの割合にもどす（次のステージの始めに寿命でいっせいに減らないように）
    carry: { maxTotal: 100, minTotal: 8, powerPerMissing: 2, ageKeep: 0.5, satietyMin: 60, healFull: true },
    // リザルトのボーナス（ほりパワー）：次のステージのほりパワー ＝ のこり ＋ 工房ボーナス ＋ タイムボーナス ＋ 応援 ＋ stages[].carryDig
    bonus: { killPower: 1, monsterPer: 5, monsterPower: 1, monsterPowerMax: 8, timePowerMax: 6, starPower: 1 },
    // スコア：のこりほりパワー×digLeft ＋ 撃破×kill ＋ いきもの×monster ＋ ★×star ＋ タイム（parSec より早いほど、1秒 timePerSec）
    score: { digLeft: 10, kill: 100, monster: 5, star: 300, timePerSec: 10, timeMaxSec: 120 },
    // ランク：スコア ÷（満点の目安 ＝ 挑戦者の数×kill ＋ ★3 ＋ タイム満点）の割合
    rank: [ { r: 'S', min: 1.0 }, { r: 'A', min: 0.85 }, { r: 'B', min: 0.65 }, { r: 'C', min: 0 } ],
    // ステージ開始時に、通路の近くの土に見つかる鉱脈（そのステージの stages[].veins の数）
    stageVeins: true,
    // ステージの合間に、通路のまわり（土の中を maxDist マス以内）の土に養分がしみ出す：count マスに amount ずつ（多いほうの養分。同じなら浅い所は鉄・深い所は電力）
    //   → 前のステージで掘りつくした通路のまわりでも、また いきもの が生まれる土ができる
    regrow: { count: 14, amount: [5, 12], maxDist: 2 },
  },
  // [v2.3] 試練の強化（ステージリザルトのあとの画面）。あまったハンマーを、サビ（種ごと）とハンマーそのものに注いで LV を上げる。
  //   LV は 1 から。cost[段][LV-1] ＝ そのLVから次のLVに上げるのに必要なハンマー（上位の段ほど高い・LVが上がるほど増える）。
  //   サビ：HP・攻撃が LV1→2 ごとに hpPer / atkPer ずつ上がる（P.monsters[id] の数値に倍率）。trait＝種族の特徴が1つ伸びる
  //     key: absorb（養分を集める間隔×）／life（寿命×）／atkCd（攻撃の間隔×）／drain（電力で回復する量＋）。per は LV1 あたり
  //   ハンマー：bag＝リザルトで次のステージにもらえる基本ハンマー +per×(LV-1)（買った次のリザルトから）
  //             reward＝ひよっこを倒したときの回収 +per×(LV-1)（ボスは×bossMul）／rock＝かたい岩のコスト -per×(LV-1)（最低 min）
  //   endless：無限の試練は、ボスを倒したあとに強化画面（every ボスごと）
  upgrade: {
    on: true,
    hpPer: 0.15, atkPer: 0.15,
    maxLv: { 1: 8, 2: 6, 3: 5 },
    cost: { 1: [1, 1, 2, 2, 3, 3, 4], 2: [2, 3, 4, 5, 6], 3: [4, 6, 8, 10] },
    trait: {},   // 種族ごとの伸び（例 sabigoro:{ key:'absorb', per:-0.08, label:'…' }）。[v2.4] 作り直し後も HP・攻撃の倍率だけで目標に届いたので空のまま
    ham: {
      bag:    { name: 'ハンマー袋',   maxLv: 5, cost: [4, 6, 8, 10], per: 4, desc: 'リザルトでもらえる次のステージの基本ハンマーが増える（次のリザルトから）' },
      reward: { name: '回収ハンマー', maxLv: 4, cost: [5, 8, 12],    per: 1, bossMul: 3, desc: 'ひよっこを倒したときにもらえるハンマーが増える' },
      rock:   { name: '岩くだき',     maxLv: 3, cost: [3, 5],        per: 1, min: 1, desc: 'かたい岩を壊すハンマーが少なくてすむ' },
    },
    hamOrder: ['bag', 'reward', 'rock'],
    endless: { every: 1 },
  },
  // [pr] 6種化（混合のいきもの廃止）で S3/S4/S5 がやさしくなったので dig を S3 60→58、S4 56→52、S5 67→59
  // [mv] 直進移動の導入で S3/S5 がやさしくなったので dig を S3 80→60、S5 77→67、無限工房 dig 100→110
  // [bal] 2026-12 バランス調整：ウェーブを3〜4回に延ばし（1試合 3〜4.5分）、ほりパワーを再配分。詳細 docs/balance_report.md
  // [v2] dig＝そのステージを単独で（新しい工房で）遊ぶときのほりパワー。キャンペーンでは S1 だけ dig、S2 以降は
  //      「前のステージののこり＋ボーナス＋carryDig」。parSec＝タイムボーナスの基準（侵入開始からクリアまでの秒）
  // [v2.4] lv＝そのステージのひよっこのLV（S4 から1つ飛ばしで上がる）。carryDig を S4 62→48、S5 48→45、S6 80→60（作り直しでサビが強くなったので）。
  //   freshLv・dig＝新しい塔で1ステージだけ遊ぶとき（ステージ選択）の強化LVとハンマー（キャンペーンには関係ない）
  stages: [
    // [v2.8] 表ストーリー：原作（勇者のくせになまいきだ。）ST1〜8の人数・Lv・HP・MP・攻撃・防御・魔防・出現までの時間（prep秒）に合わせた。名前・題名・セリフはオリジナル
    //   units はステータスを直接指定（title＝肩書き、line＝登場のセリフ）。[v2.12] 準備時間を約2/3にし、2組目（at＝侵入開始からの秒）を足した（ST1以外）
    { id:1, lv:1, founder:'kura', name:'ひよっこ、塔に来る', prep:25, dig:40, carryDig:0, parSec:150, veins:{iron:2, charge:2, mix:0}, rockRate:0.05,
      waves:[ {at:0, units:[ {id:'wolf', lv:2, hp:30, mp:28, atk:6, pdef:9, mdef:0, title:'かけだしのひよっこ', line:'よーし、ここで修行だ！ 図面はおれがいただく！'} ]} ] },
    { id:2, lv:2, founder:'shadow', name:'スパナと鉄拳', prep:60, dig:60, carryDig:40, parSec:190, veins:{iron:2, charge:2, mix:0}, rockRate:0.05,
      waves:[ {at:0, units:[ {id:'okajun', lv:8, hp:88, mp:80, atk:38, pdef:16, mdef:0, title:'工業科の小さな巨人', line:'工業なめんなよ。壁ごとぶち抜いてやる！'} ]},
      {at:40, units:[ {id:'fox', lv:6, hp:60, mp:40, atk:26, pdef:8, mdef:0, title:'うわさを聞いた ひよっこ', line:'オカジュンが行ったって？ ぼくも図面ほしい！'} ]} ] },
    { id:3, lv:3, founder:'soul', name:'ふたりなら こわくない', prep:80, dig:70, carryDig:45, parSec:230, veins:{iron:2, charge:2, mix:0}, rockRate:0.05,
      waves:[ {at:0, units:[ {id:'wolf', lv:10, hp:144, mp:48, atk:68, pdef:32, mdef:0, title:'ちょっと成長したひよっこ', line:'前のおれとは ちがうぞ！ 今日は先輩もいる！'},
        {id:'dodo', lv:14, hp:132, mp:140, atk:72, pdef:29, mdef:20, title:'ふかふかの回復役', line:'ケガしたら ふかふか羽毛で なおしてあげるよ〜'} ]},
      {at:50, units:[ {id:'hayate', lv:9, hp:100, mp:40, atk:50, pdef:20, mdef:0, title:'あとから来た ひよっこ', line:'安全確認よし！ 先に行ったふたりを追いかけるぞ！'} ]} ] },
    { id:4, lv:4, founder:'fairy', name:'おそざきの天才たち', prep:70, dig:75, carryDig:45, parSec:230, veins:{iron:2, charge:2, mix:0}, rockRate:0.05,
      waves:[ {at:0, units:[ {id:'gorilla', lv:17, hp:300, mp:100, atk:100, pdef:28, mdef:10, title:'おくれてきた天才', line:'おくれたぶん、まとめて取りかえすウホ！'},
        {id:'rocker', lv:17, hp:300, mp:100, atk:100, pdef:28, mdef:10, title:'おくれてきた天才', line:'ロックンロールで 塔ごと ゆらしてやるぜ！'} ]},
      {at:50, units:[ {id:'kurogane', lv:14, hp:260, mp:60, atk:60, pdef:30, mdef:0, title:'天才たちの おともだち', line:'にゃっ！ ふたりだけに いい顔させないにゃ！'} ]} ] },
    { id:5, lv:5, founder:'tako', name:'騎士と魔女の行軍', prep:90, dig:90, carryDig:50, parSec:270, veins:{iron:2, charge:2, mix:0}, rockRate:0.05,
      waves:[ {at:0, units:[ {id:'guardian', lv:22, hp:310, mp:170, atk:92, pdef:68, mdef:0, title:'鉄壁のワニ騎士', line:'我が盾の前に、ひざまずくがいい！'},
        {id:'hakurou', lv:21, hp:290, mp:170, atk:90, pdef:67, mdef:0, title:'白銀の騎士', line:'……風が、そなたを試している。'},
        {id:'tsukiyo', lv:26, hp:240, mp:220, atk:110, pdef:62, mdef:14, title:'強気な月の魔女', line:'こんな塔、ちょちょいのちょいよ！'} ]},
      {at:60, units:[ {id:'fox', lv:18, hp:180, mp:80, atk:70, pdef:35, mdef:0, title:'行軍の先ぶれ', line:'騎士さまたちの道は、ぼくが ひらく！'},
        {id:'mouse', lv:18, hp:150, mp:60, atk:60, pdef:30, mdef:0, title:'行軍の伝令', line:'チュッ！ 宝箱のありか、みんなに知らせるチュ！'} ]} ] },
    { id:6, lv:6, founder:'shadow', name:'宝箱に、うらみあり', prep:60, dig:85, carryDig:50, parSec:225, veins:{iron:2, charge:2, mix:0}, rockRate:0.05,
      waves:[ {at:0, units:[ {id:'onmyo', lv:36, hp:380, mp:330, atk:148, pdef:56, mdef:26, title:'図面を追う陰陽師', line:'初代の図面……今度こそ 返してもらう。'},
        {id:'nero', lv:26, hp:330, mp:140, atk:170, pdef:60, mdef:21, title:'あまくない鎖使い', line:'甘いのは飴だけ。あたしは ちがうよ。'} ]},
      {at:45, units:[ {id:'robot', lv:28, hp:400, mp:60, atk:100, pdef:60, mdef:0, title:'うらみの用心棒', line:'ピピッ。宝箱ヲ 回収シマス。'},
        {id:'seraph', lv:28, hp:260, mp:200, atk:40, pdef:40, mdef:30, title:'うらみの手当て係', line:'ふたりとも、無理しないでね……。'} ]} ] },
    { id:7, lv:7, founder:'soul', name:'ひよっこ、ふたたび', prep:90, dig:100, carryDig:55, parSec:270, veins:{iron:2, charge:2, mix:0}, rockRate:0.05,
      waves:[ {at:0, units:[ {id:'wolf', lv:40, hp:400, mp:210, atk:220, pdef:64, mdef:32, title:'もう ひよっこじゃない', line:'もう ひよっことは 呼ばせない！'},
        {id:'dodo', lv:38, hp:360, mp:250, atk:138, pdef:57, mdef:41, title:'たよれる先輩', line:'みんなの体力は、ぼくが まもるよ。'},
        {id:'tsukiyo', lv:38, hp:350, mp:250, atk:120, pdef:61, mdef:42, title:'月の魔女', line:'三人なら、どこまでも 行ける。'} ]},
      {at:60, units:[ {id:'spino', lv:32, hp:320, mp:80, atk:160, pdef:55, mdef:0, title:'三人をしたう後輩', line:'先輩たちに つづけー！'},
        {id:'owl', lv:32, hp:260, mp:200, atk:60, pdef:45, mdef:35, title:'見守る博士', line:'ホッホー。若い力を 後ろから 押してやろう。'} ]} ] },
    { id:8, lv:8, founder:'all', name:'伝説のマイスター', prep:50, dig:100, carryDig:60, parSec:190, veins:{iron:2, charge:2, mix:0}, rockRate:0.05,
      waves:[ {at:0, units:[ {id:'sora', lv:46, hp:500, mp:500, atk:200, pdef:67, mdef:45, title:'伝説のマイスター', line:'……図面の続きを、見せてもらおう。'} ]},
      {at:40, units:[ {id:'seraph', lv:36, hp:300, mp:220, atk:60, pdef:50, mdef:40, title:'匠の付き人', line:'匠さまは、たおれさせません。'},
        {id:'hayate', lv:36, hp:240, mp:80, atk:150, pdef:40, mdef:0, title:'匠の付き人', line:'安全確認よし！ 匠さまの道は ぼくが守る！'} ]} ] },
  ],
  // [v2.10] チャレンジ（題名・内容はオリジナル。ステージと同じ形＋ only＝生まれるサビの種類、goal＝勝ちの条件）
  //   goal: born＝合計で生み出す数（間引いても減らない）／alive＝同時にいる数。goal があるステージはひよっこが来ず、準備時間（prep）内に達成で勝ち、時間切れで負け
  // [v2.15] トレーニング（8つ）：サビの育て方を1つずつ練習する。ストーリーの前にクリアする。
  //   goal：born（n匹出す）／alive（同時にn匹）／dig（壁をn個掘る）／bloom（花をn回さかせる）／all（list をぜんぶ）。goal なし＝ひよっこを全員たおす
  //   preset：はじめから置く壁（宝箱を置く縦穴の底 masterStart からの dx,dy。iron/charge＝養分）。ここで出会ったひよっこは図鑑に載らない
  trainings: [
    { id:'t1', lv:1, founder:'kura', veins:{iron:0, charge:0, mix:0}, rockRate:0.03, waves:[], name:'はじめての壁こわし', prep:180, dig:40, parSec:240, tip:'壁をタップして壊してみるぷる。養分のある壁を壊すと、サビスライムが生まれるぷる！',
      goal:{ type:'all', list:[ { type:'dig', n:5 }, { type:'born', kind:'sabigoro', n:1 } ] }, desc:'壁を5つ壊して、サビスライムを1匹 出そう。',
      preset:[ {dx:-2,dy:0,iron:5}, {dx:2,dy:0,iron:5}, {dx:-1,dy:1,iron:4}, {dx:1,dy:1,iron:4} ] },
    { id:'t2', lv:1, founder:'kura', veins:{iron:0, charge:0, mix:0}, rockRate:0.03, waves:[], name:'サビの花をさかせよう', only:['sabigoro'], prep:240, dig:60, parSec:300, tip:'スライムは鉄分を吸って、弱るとつぼみになるぷる。つぼみが育つと花がさくぷる！',
      goal:{ type:'bloom', n:1 }, desc:'サビの花を1つ さかせよう。',
      preset:[ {dx:-2,dy:0,iron:6}, {dx:2,dy:0,iron:6}, {dx:-2,dy:1,iron:6}, {dx:2,dy:1,iron:6}, {dx:0,dy:2,iron:6} ] },
    { id:'t3', lv:1, founder:'kura', veins:{iron:0, charge:0, mix:0}, rockRate:0.03, waves:[], name:'ワームのごはん', prep:300, dig:80, parSec:360, tip:'ボルトワームはスライムやつぼみを食べて鉄分をためるぷる。たまると一本道でサナギになって、成虫になるぷる！',
      goal:{ type:'alive', kind:'nejimushi', n:3, adult:true }, desc:'ボルトワームの成虫を 同時に3匹 そだてよう。',
      preset:[ {dx:-3,dy:1,iron:12}, {dx:3,dy:1,iron:12}, {dx:-2,dy:0,iron:6}, {dx:2,dy:0,iron:6}, {dx:-1,dy:2,iron:6}, {dx:1,dy:2,iron:6} ] },
    { id:'t4', lv:2, founder:'kura', veins:{iron:0, charge:0, mix:0}, rockRate:0.03, waves:[], name:'鉄の鉱脈をさがせ', prep:240, dig:70, parSec:300, tip:'鉄分17〜23の壁は、オレンジの結晶＝鉄の鉱脈ぷる。壊すとサビ犬が生まれるぷる！',
      goal:{ type:'born', kind:'tokage', n:2 }, desc:'鉄の鉱脈を壊して、サビ犬を2匹 出そう。',
      preset:[ {dx:-3,dy:2,iron:19}, {dx:3,dy:3,iron:18}, {dx:-2,dy:0,iron:6}, {dx:2,dy:0,iron:6} ] },
    { id:'t5', lv:2, founder:'kura', veins:{iron:0, charge:0, mix:0}, rockRate:0.03, waves:[], name:'火花と電灯', prep:300, dig:80, parSec:360, tip:'電力のある壁からは火花小鬼。電力10〜19の壁からはサビ電灯が生まれるぷる！',
      goal:{ type:'born', kind:'lamp', n:3 }, desc:'サビ電灯を3匹 出そう。',
      preset:[ {dx:-2,dy:0,charge:5}, {dx:2,dy:0,charge:5}, {dx:-3,dy:2,charge:12}, {dx:3,dy:2,charge:11}, {dx:0,dy:3,charge:11} ] },
    { id:'t6', lv:2, founder:'kura', veins:{iron:0, charge:0, mix:0}, rockRate:0.03, waves:[], name:'青い結晶のゴーレム', prep:240, dig:70, parSec:300, tip:'鉄分24以上のとても濃い壁は、青い結晶ぷる。壊すとサビゴーレムが生まれるぷる！',
      goal:{ type:'born', kind:'golem', n:1 }, desc:'濃い鉄の鉱脈を壊して、サビゴーレムを1匹 出そう。',
      preset:[ {dx:0,dy:4,iron:26}, {dx:-2,dy:0,iron:6}, {dx:2,dy:0,iron:6} ] },
    { id:'t7', lv:2, founder:'kura', veins:{iron:2, charge:2, mix:0}, rockRate:0.03, name:'詠唱をとめろ', prep:120, dig:80, parSec:240,
      tip:'回復役は、たおれた仲間を詠唱で復活させるぷる。詠唱中に攻撃すると止められるぷる！', desc:'回復役と戦士の2人組を たおそう。',
      waves:[ {at:0, units:[ {id:'wolf', lv:3, hp:60, mp:20, atk:20, pdef:6, mdef:0, title:'れんしゅう相手の戦士', line:'今日は負けないぞ！'},
        {id:'seraph', lv:3, hp:50, mp:60, atk:12, pdef:5, mdef:10, title:'れんしゅう相手の回復役', line:'たおれても、わたしが起こしてあげる！'} ]} ] },
    { id:'t8', lv:3, founder:'kura', veins:{iron:0, charge:0, mix:0}, rockRate:0.03, waves:[], name:'雷の岩、目ざめる', prep:240, dig:70, parSec:300, tip:'電力20以上の壁は、雷の岩＝電気の鉱脈ぷる。壊すとライゼル・ラストが目ざめるぷる！',
      goal:{ type:'born', kind:'raizel', n:1 }, desc:'電気の鉱脈を壊して、ライゼル・ラストを1匹 出そう。',
      preset:[ {dx:0,dy:4,charge:24}, {dx:-2,dy:0,charge:5}, {dx:2,dy:0,charge:5} ] },
  ],
  // [v2.16] ひよっこの技：マイスターの塔2のキャラごとの技（名前・攻撃の種類）をマス目向けにしたもの。
  //   交戦の外でも、技の届く所にサビがいれば自動で使う（cd＝間隔 tick、mp＝消費MP、mul＝攻撃力の倍率、r＝届く距離）
  //   剣士の回転斬り・魔法使いの貫通の雷は、技に置きかわる（回復・気配さがし・守りの構えは職業の力として残る）
  techs: {
    wolf:     { n:'牙刃連射',     type:'連射',   mp:2, cd:40, r:3, mul:0.45, hits:3 },
    fox:      { n:'まわる輪刃',   type:'周回',   mp:2, cd:45, mul:0.6 },
    dodo:     { n:'籠手の衝撃波', type:'範囲',   mp:3, cd:60, r:2, mul:0.7, push:1 },
    owl:      { n:'魔法陣の設置', type:'設置',   mp:3, cd:70, r:3, mul:0.35, ticks:50, every:10 },
    gorilla:  { n:'100万ボルト',  type:'連鎖',   mp:3, cd:55, r:3, mul:0.8, jumps:3, jr:2, decay:0.8 },
    mouse:    { n:'応急修理',     type:'回復',   mp:3, cd:70, r:2, heal:0.2 },
    robot:    { n:'メカレーザー', type:'貫通',   mp:3, cd:55, len:5, mul:1.1 },
    tsukiyo:  { n:'流れ星',       type:'降下',   mp:3, cd:55, r:4, mul:0.9, count:2 },
    onmyo:    { n:'式神',         type:'追尾',   mp:3, cd:50, r:5, mul:0.6, count:2 },
    rocker:   { n:'ギター音波',   type:'波動',   mp:3, cd:60, r:3, mul:0.55, push:1 },
    nero:     { n:'キャンディの罠', type:'罠',   mp:2, cd:70, mul:0.4, stun:25, ticks:120 },
    okajun:   { n:'剛拳',         type:'パワー', mp:3, cd:70, len:2, mul:2.0 },
    hayate:   { n:'疾風拳',       type:'スピード', mp:2, cd:35, mul:0.35, hits:3, targets:2 },
    kurogane: { n:'ニャボ隊',     type:'使い魔', mp:3, cd:60, r:3, mul:0.55, count:3 },
    lionex:   { n:'雷鳴の咆哮',   type:'大技',   mp:0, cd:120, r:5, mul:2.2, charge:60 },
    seraph:   { n:'祝福の光輪',   type:'結界',   mp:3, cd:60, mul:0.45, healOnKill:0.1 },
    hakurou:  { n:'天衣の風',     type:'防御',   mp:3, cd:120, robe:0.3, mul:0.6, push:1 },
    guardian: { n:'七色のトゲ盾', type:'反射',   mp:3, cd:120, ticks:80, reflect:0.4 },
    spino:    { n:'化石の牙',     type:'一発',   mp:3, cd:90, mul:2.2, bigMul:2 },
    raika:    { n:'黒閃ライド',   type:'突進',   mp:3, cd:60, len:3, mul:1.0 },
    tsubasa:  { n:'燕返し',       type:'ブーメラン', mp:2, cd:50, len:4, mul:0.6 },
    shiranagi:{ n:'雷のメス',     type:'切開',   mp:2, cd:45, len:3, mul:0.9 },
    safegear: { n:'指差し停止',   type:'停止',   mp:3, cd:70, r:4, stun:20, count:1 },
    gennou:   { n:'星霜の渦',     type:'引力',   mp:3, cd:65, r:2, mul:0.55, slow:40 },
    raiga:    { n:'雷鎚の焼入れ', type:'焼き',   mp:3, cd:70, r:2, mul:0.6, burn:{ every:10, n:3, mul:0.15 }, push:1 },
    kuromio:  { n:'影鏡の刃',     type:'鏡写し', mp:3, cd:55, len:4, mul:0.8 },
    shion:    { n:'狐火の切り絵', type:'軌跡',   mp:3, cd:55, mul:0.7 },
    pukari:   { n:'深雷の間合い', type:'間合い', mp:3, cd:45, mul:1.0 },
    sakamata: { n:'鯱王チェーン', type:'投げ',   mp:3, cd:70, r:2, mul:1.1, splash:0.6 },
    sora:     { n:'再生の陣',     type:'陣',     mp:0, cd:70, len:4, mul:1.2 },
  },
  challenges: [
    { id:'c1', lv:3, founder:'kura', name:'わんわん大行進', desc:'サビ犬を合計15匹 生み出そう（間引いても数は減らない）。ひよっこは来ない。', prep:420, dig:120, parSec:540, veins:{iron:2, charge:2, mix:0}, rockRate:0.05, goal:{type:'born', kind:'tokage', n:15},
      waves:[] },
    { id:'c2', lv:3, founder:'kura', name:'宝箱のゆめ', desc:'少ないハンマーで、ひよっこ2人から宝箱を守ろう。', prep:90, dig:45, parSec:210, veins:{iron:2, charge:2, mix:0}, rockRate:0.05,
      waves:[ {at:0, units:[ {id:'hayate', lv:12, hp:150, mp:60, atk:70, pdef:30, mdef:0, title:'安全第一のひよっこ', line:'安全確認よし！ 宝箱、いただきます！'},
        {id:'seraph', lv:14, hp:132, mp:140, atk:60, pdef:29, mdef:20, title:'やさしい回復役', line:'けがをしたら、わたしが なおすからね。'} ]} ] },
    { id:'c3', lv:3, founder:'kura', name:'スライムだけの塔', desc:'生まれるのはサビスライムだけ。ひよっこ1人から守ろう。', prep:120, dig:60, parSec:240, veins:{iron:2, charge:2, mix:0}, rockRate:0.05, only:['sabigoro'],
      waves:[ {at:0, units:[ {id:'kurogane', lv:10, hp:144, mp:48, atk:60, pdef:30, mdef:0, title:'九つの命の黒猫', line:'にゃっ！ スライムなんて こわくないにゃ！'} ]} ] },
    { id:'c4', lv:3, founder:'kura', name:'ゴーレムをさがせ', desc:'5分以内に サビゴーレムを1匹 生み出そう。ひよっこは来ない。', prep:300, dig:110, parSec:420, veins:{iron:2, charge:2, mix:0}, rockRate:0.05, goal:{type:'born', kind:'golem', n:1},
      preset:[ {dx:-7,dy:9,iron:25}, {dx:7,dy:11,iron:25} ],   // [v2.16.3] ゴーレムは濃い鉄の鉱脈（24以上）から。遠くに2か所かくしておく
      waves:[] },
    { id:'c5', lv:3, founder:'kura', name:'ワームの行進', desc:'ボルトワームの成虫を 同時に5匹 そろえよう（生まれるのはスライムとワームだけ）。', prep:360, dig:90, parSec:480, veins:{iron:2, charge:2, mix:0}, rockRate:0.05, only:['sabigoro','nejimushi'], goal:{type:'alive', kind:'nejimushi', adult:true, n:5},
      waves:[] },
    { id:'c6', lv:3, founder:'kura', name:'電灯まつり', desc:'サビ電灯を 同時に5匹 にしよう。ひよっこは来ない。', prep:420, dig:120, parSec:540, veins:{iron:2, charge:2, mix:0}, rockRate:0.05, goal:{type:'alive', kind:'lamp', n:5},
      waves:[] },
    { id:'c7', lv:3, founder:'kura', name:'ハンマー節約令', desc:'ハンマー25だけで、ひよっこ1人から守ろう。', prep:100, dig:25, parSec:220, veins:{iron:2, charge:2, mix:0}, rockRate:0.05,
      waves:[ {at:0, units:[ {id:'okajun', lv:10, hp:120, mp:80, atk:50, pdef:20, mdef:0, title:'工業科の小さな巨人', line:'節約？ 関係ねぇ、ぶち抜くだけだ！'} ]} ] },
    { id:'c8', lv:3, founder:'kura', name:'ふたりの騎士', desc:'守りのかたい騎士2人を倒そう。', prep:150, dig:100, parSec:270, veins:{iron:2, charge:2, mix:0}, rockRate:0.05,
      waves:[ {at:0, units:[ {id:'guardian', lv:26, hp:380, mp:170, atk:110, pdef:80, mdef:10, title:'鉄壁のワニ騎士', line:'我が盾は、二枚あるのだ。'},
        {id:'hakurou', lv:26, hp:360, mp:170, atk:108, pdef:78, mdef:10, title:'白銀の騎士', line:'……風よ、盾となれ。'} ]} ] },
    { id:'c9', lv:3, founder:'kura', name:'スライム名人', desc:'生まれるのはサビスライムだけ。ひよっこ3人から守ろう。', prep:150, dig:80, parSec:270, veins:{iron:2, charge:2, mix:0}, rockRate:0.05, only:['sabigoro'],
      waves:[ {at:0, units:[ {id:'wolf', lv:14, hp:180, mp:50, atk:70, pdef:34, mdef:0, title:'修行中のひよっこ', line:'スライム相手なら楽勝だ！'},
        {id:'dodo', lv:14, hp:132, mp:140, atk:60, pdef:29, mdef:20, title:'ふかふかの回復役', line:'回復はまかせて〜'},
        {id:'tsukiyo', lv:16, hp:150, mp:160, atk:72, pdef:30, mdef:14, title:'月の魔女', line:'ぷよぷよしてて かわいいわね。'} ]} ] },
    // [v2.13] 隠しステージ：あそぶ画面の何もない所を10回タップすると、画面がひび割れて出てくる（secret）
    { id:'cx', secret:true, lv:7, founder:'all', name:'ひびわれの向こう', desc:'ひびの向こうから、知らない獅子王がやってきた。宝箱を守りきろう。', prep:70, dig:110, parSec:270, veins:{iron:2, charge:2, mix:0}, rockRate:0.05,
      waves:[ {at:0, units:[ {id:'lionex', lv:40, hp:900, mp:200, atk:180, pdef:60, mdef:40, title:'ひびの向こうの獅子王', line:'……この塔に、ひびを入れたのは おまえか。'} ]},
      {at:45, units:[ {id:'guardian', lv:30, hp:380, mp:170, atk:120, pdef:80, mdef:10, title:'獅子王の盾', line:'王の道は、我が守る！'},
        {id:'tsukiyo', lv:30, hp:300, mp:250, atk:130, pdef:60, mdef:40, title:'迷いこんだ魔女', line:'なにこれ、ひびの中に 塔がある！？'} ]} ] },
  ],
  endless: {
    id:'endless', founder:'kura', name:'無限の試練',
    // [r2] 生態系が続く仕組みを入れたので、ウェーブは「大きめ・ゆっくり」に戻した（数字合わせの 35秒小ウェーブは廃止）
    dig:110, digPerWave:15, interval:70, veins:{iron:6, charge:6, mix:3}, rockRate:0.05,   // [mv] dig 100→110
    countBase:1, countPer2Waves:1, countMax:5, lvEvery:3, lvMax:8,   // [v2.4] ひよっこのLV：3ウェーブごとに+1（最大8）
    classWeights:(n)=>({ warrior:4, mage:3, priest:2, scout:1+Math.floor(n/4), tank:1+Math.floor(n/3) }),
    hpMulPerWave:0.04, atkMulPerWave:0.03,
    bossEvery:5, bossOrder:['verdict','eclipse','lionex','sora'],
    // [r2] 生態系の持続：
    //  newVeins …… ウェーブ開始ごとに、まだ掘っていない土に新しい鉱脈が見つかる（深いウェーブほど深い層に）
    //  spring  …… 侵入中 every tick ごとに、通路から dist 以上はなれた土1マスに養分が1わき戻る（浅い所は鉄・深い所は電力）
    newVeins:{ iron:1, charge:1, mixEvery:3, minDistFromTunnel:2 },
    spring:{ every:10, amount:3, minDistFromTunnel:1, maxDistFromTunnel:6 },
    //  refill …… 侵入中 every tick ごとに、idleTicks のあいだ だれも通らなかった「行き止まりの通路」1マスが土にもどる
    //            （養分 nutrient[0]〜[1] 入り。浅い所は鉄・深い所は電力）。匠のいる所・匠の家・入口の近くはもどらない
    refill:{ every:20, idleTicks:300, nutrient:[5, 14], minRow:3 },
    skillPerBoss:1, skillMax:1, bossHpScale:0.7,   // ボスのHPは（ウェーブ倍率×0.7）   // [r2] ボスウェーブで匠スキルが回復
    pool:{ warrior:['wolf','gorilla','rocker','raika','okajun','sakamata'],
           mage:['onmyo','tsukiyo','nero','shion','kuromio','pukari'],
           priest:['dodo','seraph','shiranagi','owl','gennou'],
           scout:['fox','mouse','hayate','tsubasa'],   // [v2.16.1] パンピ・ケタケタ・ツギハギは登場させない
           tank:['robot','guardian','kurogane','raiga','safegear','hakurou','spino'] },
  },
};

// ---------------------------------------------------------------- 定数
const T = { SURFACE:0, ENTRANCE:1, BEDROCK:2, SOIL:3, ROCK:4, DUG:5 };
const DX = [0, 1, 0, -1], DY = [-1, 0, 1, 0];   // 上→右→下→左
const KINDS = PARAMS.lines.iron.concat(PARAMS.lines.charge, ['golem', 'raizel']);   // [v2.14.6] ライゼル・ラストも強化できる（7種）   // [pr] 6種（鉄系3段 → 電気系3段の順）

function mulberry32(a) {
  a = a >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function rint(rng, a, b) { return a + Math.floor(rng() * (b - a + 1)); }
function wpick(rng, weights) {
  let s = 0; for (const w of weights) s += w;
  let r = rng() * s;
  for (let i = 0; i < weights.length; i++) { r -= weights[i]; if (r < 0) return i; }
  return weights.length - 1;
}

// ---------------------------------------------------------------- 生成
// [v2] 盤面の大きさと入口などの位置（grid の null は w,h から自動）
function gridInfo(P) {
  const G = P.grid, w = G.w, h = G.h, ex = G.entrance ? G.entrance.x : Math.floor(w / 2);
  const ent = G.entrance || { x: ex, y: 0 };
  const len = G.preDugLen || 3;
  const preDug = G.preDug || Array.from({ length: len }, (_, k) => [ent.x, k + 1]);
  const ms = G.masterStart || { x: preDug[preDug.length - 1][0], y: preDug[preDug.length - 1][1] };
  return { w, h, entrance: ent, preDug, masterStart: ms };
}
// 行の割合（0〜1）→ 行番号（1〜H-2）
function rowOf(g, f) { return Math.max(1, Math.min(g.H - 2, Math.round(1 + f * (g.H - 3)))); }
function depthOf(g, y) { return (y - 1) / Math.max(1, g.H - 3); }

function createGame(opts) {
  opts = opts || {};
  const P = opts.params || PARAMS;
  const seed = (opts.seed == null ? 1 : opts.seed) >>> 0;
  const snap = opts.snapshot || null;
  const endless = opts.stage === 'endless';
  const stageDef = endless ? P.endless : (typeof opts.stage === 'string' && opts.stage[0] === 'c') ? P.challenges.find(s => s.id === opts.stage) : (typeof opts.stage === 'string' && opts.stage[0] === 't') ? P.trainings.find(s => s.id === opts.stage) : P.stages.find(s => s.id === Number(opts.stage || 1));
  if (!stageDef) throw new Error('unknown stage ' + opts.stage);
  const GI = gridInfo(P);
  const W = GI.w, H = GI.h, N = W * H;
  const g = {
    P, seed, stageId: endless ? 'endless' : stageDef.id, stageDef, endless,
    rng: mulberry32(seed),
    W, H, N, ent: GI.entrance,
    cells: new Uint8Array(N), iron: new Uint8Array(N), charge: new Uint8Array(N),
    tick: 0, status: 'prep', digPower: stageDef.dig,
    invasionStart: -1,
    monsters: [], intruders: [], pending: [],
    nextId: 1, gridVersion: 0,
    events: [],
    master: null,
    skillLeft: P.master.skillUses, skillTicks: 0, skillKind: null,
    founder: (opts.founder && P.founders[opts.founder]) ? opts.founder : (stageDef.founder || 'kura'),   // [v2.1] 試練の担当（初代マイスター）
    waveQueue: [], waveTotal: 0, waveSpawned: 0, endlessWave: 0, endlessNextAt: 0,
    called: false, lastDig: null,
    campaign: null,   // [v2] キャンペーン中なら { stage, startDig, carried, ... }（snapshot から）
    stats: {
      kills: 0, retreats: 0, grabbed: false, grabCount: 0, popHistory: [], spawnedBy: { dig:{}, split:{}, egg:{}, evolve:{}, bloom:{} },
      maxPop: 0, popAtInv: -1, extinct: false, lossBy: null, endTick: -1, digs: 0, digSpent: 0,
      nutrientStart: 0, nutrientIn: 0, nutrientLost: 0, capHit: false, knockedBy: {},
    },
    result: null,
    _dm: new Map(), _dmVer: -1,
    _bfsStamp: new Int32Array(N), _bfsS: 0, _bfsQ: new Int32Array(N), _bfsD: new Int16Array(N), _bfsF: new Int8Array(N),
    _mark: new Int32Array(N), _markS: 0,
    lastVisit: new Int32Array(N),   // [r2] セルにだれかが最後にいた tick（無限工房の埋め戻り用）
  };
  // [v2.4] 新しい塔で1ステージだけ遊ぶとき（キャンペーンでない）は、キャンペーンで育っているはずの強化LV（stages[].freshLv）から始める
  g.upg = normUpg(P, opts.upg || (snap && snap.upg) || freshUpg(P, stageDef));   // [v2.3] 強化LV（キャンペーンはスナップショットから）
  refreshUpg(g);
  if (snap) loadSnapshot(g, snap);
  else {
    g.dotBase = (seed ^ 0x5bd1e995) >>> 0;
    genMap(g);
    const ms = GI.masterStart;
    g.master = { x: ms.x, y: ms.y, px: ms.x, py: ms.y, mvTick: 0, mvDur: 1, homeX: ms.x, homeY: ms.y,
      state: 'idle', stun: 0, moveCd: 0, grabber: 0 };
  }
  makeDotSeed(g);
  g.prepT = (!endless && stageDef.prep) ? stageDef.prep * 10 : 0;
  // ウェーブ
  if (!endless) {
    for (let wi = 0; wi < stageDef.waves.length; wi++) {
      const w = stageDef.waves[wi];
      w.units.forEach((u, k) => g.waveQueue.push({ at: w.at * 10 + k * P.entryInterval, unit: typeof u === 'string' ? u : u.id, ov: typeof u === 'string' ? null : u, wave: wi + 1, hpMul: 1, atkMul: 1, lv: (typeof u === 'object' && u.lv) || stageDef.lv || 1 }));
      g.waveTotal += w.units.length;
    }
    g.waveQueue.sort((a, b) => a.at - b.at);
  }
  // 養分合計
  g.stats.nutrientStart = nutrientTotal(g);
  g.stats.popAtStart = countAll(g);
  recordPop(g);
  return g;
}
// 見た目用のセルごとの固定シード（描画で粒・タイルの向きに使う）。ゲームの乱数は使わない（引き継いでも同じ見た目）
function makeDotSeed(g) {
  const r = mulberry32(g.dotBase);
  g.dotSeed = new Uint32Array(g.N);
  for (let i = 0; i < g.N; i++) g.dotSeed[i] = (r() * 4294967296) >>> 0;
}

function genMap(g) {
  const P = g.P, S = P.soil, W = g.W, H = g.H, rng = g.rng, sd = g.stageDef;
  const bands = S.chargeBands;
  for (let y = 0; y < H; y++) {
    const f = depthOf(g, y);
    let cw = bands[bands.length - 1].w;
    for (const b of bands) if (f < b.until) { cw = b.w; break; }
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (y === 0) g.cells[i] = T.SURFACE;
      else if (x === 0 || x === W - 1 || y === H - 1) g.cells[i] = T.BEDROCK;
      else {
        g.cells[i] = T.SOIL;
        g.iron[i] = wpick(rng, S.ironWeights);
        g.charge[i] = wpick(rng, cw);
      }
    }
  }
  const e = g.ent, GI = gridInfo(P);
  g.cells[e.y * W + e.x] = T.ENTRANCE;
  const safe = new Set();
  const R0 = S.safeRadiusAroundStart;
  for (const [x, y] of GI.preDug) {
    for (let dy = -R0; dy <= R0; dy++) for (let dx = -R0; dx <= R0; dx++)
      if (Math.abs(dx) + Math.abs(dy) <= R0) safe.add((y + dy) * W + (x + dx));
  }
  // 岩
  for (let i = 0; i < g.N; i++) if (g.cells[i] === T.SOIL && !safe.has(i) && rng() < sd.rockRate) {
    g.cells[i] = T.ROCK; g.iron[i] = 0; g.charge[i] = 0;
  }
  // マップ全体の鉱脈（広さに比例）
  const area = (W - 2) * (H - 2), BG = S.bgVeinsPer100 || { iron: 0, charge: 0, mix: 0 };
  const cnt = (k) => Math.round(area / 100 * (BG[k] || 0));
  const pickAny = (v) => {
    for (let k = 0; k < 40; k++) {
      const x = rint(rng, 1, W - 2), y = rint(rng, rowOf(g, v.rowMin), rowOf(g, v.rowMax)), i = y * W + x;
      if (g.cells[i] === T.SOIL && !safe.has(i)) return i;
    }
    return -1;
  };
  for (let k = 0; k < cnt('iron'); k++) putVein(g, g.iron, S.ironVein, pickAny(S.ironVein), rng);
  for (let k = 0; k < cnt('charge'); k++) putVein(g, g.charge, S.chargeVein, pickAny(S.chargeVein), rng);
  for (let k = 0; k < cnt('mix'); k++) putMix(g, pickAny(S.mixVein));
  for (const [x, y] of GI.preDug) g.cells[y * W + x] = T.DUG;
  for (const i of safe) { if (g.cells[i] === T.SOIL) { g.iron[i] = 0; g.charge[i] = 0; } }
  for (const [x, y] of GI.preDug) { const i = y * W + x; g.iron[i] = 0; g.charge[i] = 0; }
  // ステージの鉱脈：通路（はじめは入口の縦穴）の近くに
  if (S.startVeins !== false) stageVeins(g, sd.veins, rng, false);
  if (sd.preset) for (const q of sd.preset) {   // [v2.15] トレーニング：はじめから置く壁
    const x = GI.masterStart.x + q.dx, y = GI.masterStart.y + q.dy; if (x < 1 || y < 1 || x >= W - 1 || y >= H - 1) continue;
    const i = y * W + x; if (g.cells[i] === T.DUG) continue; g.cells[i] = T.SOIL; g.iron[i] = q.iron || 0; g.charge[i] = q.charge || 0;
  }
}
function putVein(g, arr, v, c, rng) {
  if (c < 0) return 0;
  const W = g.W, before = g.iron[c] + g.charge[c];
  let add = 0;
  arr[c] = Math.max(arr[c], rint(rng, v.center[0], v.center[1]));
  add += g.iron[c] + g.charge[c] - before;
  const cx = c % W, cy = (c / W) | 0;
  for (let d = 0; d < 4; d++) {
    const nx = cx + DX[d], ny = cy + DY[d];
    if (soilOK(g, nx, ny)) { const ni = ny * W + nx, b = arr[ni]; arr[ni] = Math.max(arr[ni], rint(rng, v.ring[0], v.ring[1])); add += arr[ni] - b; }
  }
  return add;
}
function putMix(g, c) {
  if (c < 0) return 0;
  const M = g.P.soil.mixVein, b = g.iron[c] + g.charge[c];
  g.iron[c] = Math.max(g.iron[c], M.iron); g.charge[c] = Math.max(g.charge[c], M.charge);
  return g.iron[c] + g.charge[c] - b;
}
// [v2] ステージの鉱脈：今の通路から土の中を reach[0]〜reach[1] マス（掘れば届く所）に置く。深さの帯に候補がなければ帯をゆるめる
//      count=true なら増えた養分を stats.nutrientIn に足す（キャンペーンの途中・無限工房）
function stageVeins(g, veins, rng, count, reach, evs) {
  if (!veins) return 0;
  const S = g.P.soil, W = g.W, R = reach || S.stageVeinReach || [2, 9];
  const sd = soilDepthMap(g);
  const used = new Set();
  const pick = (v, deepAdd) => {
    const r0 = rowOf(g, Math.min(0.95, v.rowMin + (deepAdd || 0))), r1 = rowOf(g, Math.min(1, v.rowMax + (deepAdd || 0)));
    for (let pass = 0; pass < 3; pass++) {
      const lo = pass === 0 ? r0 : pass === 1 ? Math.max(1, r0 - 4) : 1, hi = pass === 0 ? r1 : pass === 1 ? Math.min(g.H - 2, r1 + 4) : g.H - 2;
      const cand = [];
      for (let y = lo; y <= hi; y++) for (let x = 1; x < W - 1; x++) {
        const i = y * W + x;
        if (g.cells[i] !== T.SOIL || sd[i] < R[0] || sd[i] > R[1] || used.has(i)) continue;
        cand.push(i);
      }
      if (cand.length) { const c = cand[Math.floor(rng() * cand.length)]; used.add(c); for (let k = 0; k < 4; k++) used.add(c + DX[k] + DY[k] * W); return c; }
    }
    return -1;
  };
  let add = 0, found = 0;
  const deep = veins.deep || 0;
  const one = (arr, v, line) => { const c = pick(v, deep); if (c < 0) return; add += putVein(g, arr, v, c, rng); found++; if (evs) ev(g, { type: 'vein', x: c % W, y: (c / W) | 0, line }); };
  for (let k = 0; k < (veins.iron || 0); k++) one(g.iron, S.ironVein, 'iron');
  for (let k = 0; k < (veins.charge || 0); k++) one(g.charge, S.chargeVein, 'charge');
  for (let k = 0; k < (veins.mix || 0); k++) { const c = pick(S.mixVein, deep); if (c < 0) continue; add += putMix(g, c); found++; if (evs) ev(g, { type: 'vein', x: c % W, y: (c / W) | 0, line: 'mix' }); }
  if (count) g.stats.nutrientIn += add;
  return found;
}

// ---------------------------------------------------------------- [v2] キャンペーン（ステージをまたいで工房を引き継ぐ）
// スナップショット＝「ステージ開始時点の工房」。createGame({ stage, seed, snapshot }) で、そのまま読み込んで始める。
//   { v, stage, W, H, digPower, cells, iron, charge (数字の文字列を RLE), dotBase, nextId, master:{x,y}, monsters:[[...]], campaign:{...} }
const SNAP_V = 1;
const MON_KEYS = ['id', 'kind', 'x', 'y', 'hp', 'maxHp', 'age', 'life', 'satiety', 'bi', 'bc', 'state', 'stateTicks', 'evolveTo', 'eatenSince', 'eatenTotal', 'dir', 'form', 'boost'];
const STATE_CODE = ['normal', 'egg', 'pupa', 'sprout', 'bud', 'flower'];   // [v2.5] bud＝サビのつぼみ、flower＝サビの花   // [v2.4] sprout＝サビの芽
function rle(arr) {
  let out = '', i = 0;
  while (i < arr.length) {
    let j = i; while (j < arr.length && arr[j] === arr[i] && j - i < 9999) j++;
    const n = j - i, ch = String.fromCharCode(48 + arr[i]);
    out += n >= 4 ? '~' + ch + n + '.' : ch.repeat(n);
    i = j;
  }
  return out;
}
function unrle(str, N) {
  const a = new Uint8Array(N); let k = 0;
  for (let i = 0; i < str.length && k < N;) {
    if (str[i] === '~') { const v = str.charCodeAt(i + 1) - 48, e = str.indexOf('.', i); const n = Number(str.slice(i + 2, e)); a.fill(v, k, k + n); k += n; i = e + 1; }
    else { a[k++] = str.charCodeAt(i) - 48; i++; }
  }
  return a;
}
function exportSnapshot(g, extra) {
  const ma = g.master;
  const mons = [];
  for (const m of g.monsters.concat(g.pending.filter(e => e.isMonster))) {
    if (m.hp <= 0) continue;
    mons.push([m.id, m.kind, m.x, m.y, m.hp, m.maxHp, m.age, m.life, m.satiety, m.body.iron, m.body.charge,
      STATE_CODE.indexOf(m.state), m.stateTicks, m.evolveTo || 0, m.eatenSince, m.eatenTotal, m.dir, m.form || 0, m.boost || 1]);
  }
  return Object.assign({
    v: SNAP_V, stage: g.stageId, W: g.W, H: g.H, digPower: g.digPower,
    cells: rle(g.cells), iron: rle(g.iron), charge: rle(g.charge), dotBase: g.dotBase, nextId: g.nextId,
    master: { x: ma.homeX, y: ma.homeY }, monsters: mons, campaign: g.campaign ? JSON.parse(JSON.stringify(g.campaign)) : null,
    upg: g.upg ? JSON.parse(JSON.stringify(g.upg)) : null,
  }, extra || {});
}
function loadSnapshot(g, sn) {
  if (sn.W !== g.W || sn.H !== g.H) throw new Error('snapshot size mismatch ' + sn.W + 'x' + sn.H + ' / ' + g.W + 'x' + g.H);
  g.cells = unrle(sn.cells, g.N); g.iron = unrle(sn.iron, g.N); g.charge = unrle(sn.charge, g.N);
  g.dotBase = sn.dotBase >>> 0; g.nextId = sn.nextId; g.digPower = sn.digPower;
  g.campaign = sn.campaign ? JSON.parse(JSON.stringify(sn.campaign)) : null;
  const { x, y } = sn.master;
  g.master = { x, y, px: x, py: y, mvTick: 0, mvDur: 1, homeX: x, homeY: y, state: 'idle', stun: 0, moveCd: 0, grabber: 0 };
  for (const r of sn.monsters) {
    const o = {}; MON_KEYS.forEach((k, j) => { o[k] = r[j]; });
    const d = g.P.monsters[o.kind];
    g.monsters.push({
      id: o.id, isMonster: true, kind: o.kind, x: o.x, y: o.y, px: o.x, py: o.y, mvTick: 0, mvDur: d.moveTicks, form: o.form || 0, boost: o.boost || 1, flT: 0,
      hp: o.hp, maxHp: o.maxHp, age: o.age, satiety: o.satiety, body: { iron: o.bi, charge: o.bc },
      state: STATE_CODE[o.state] || 'normal', stateTicks: o.stateTicks, evolveTo: o.evolveTo || null,
      moveCd: d.moveTicks, atkT: 0, actT: 0, eatCd: 0, hungerT: 0, starveT: 0,
      eatenSince: o.eatenSince, eatenTotal: o.eatenTotal, lastIdx: -1, dir: o.dir,
      stun: 0, slow: 0, burnLeft: 0, burnT: 0, burnDmg: 0, burnEvery: 0, eaten: false, life: o.life,
    });
  }
  g.monsters.sort((a, b) => a.id - b.id);
}
// ステージクリア後のリザルト（キャンペーン）。g は勝った直後のゲーム
function stageResult(g) {
  const P = g.P, CP = P.campaign, B = CP.bonus, SC = CP.score, st = g.stats, sd = g.stageDef;
  const r = g.result || {};
  const left = g.digPower, kills = st.kills, mons = countAll(g), stars = r.stars || 0;
  const invSec = g.invasionStart >= 0 ? Math.round((g.tick - g.invasionStart) / 10) : 0;
  // 最後のウェーブが入りきってからの時間で比べる（ウェーブの予定より早くは終われないので）
  const lastAt = sd.waves ? Math.max(...sd.waves.map(w => w.at + (w.units.length - 1) * P.entryInterval / 10)) : 0;
  const par = (sd.parSec || 180);
  const fastSec = Math.max(0, Math.min(SC.timeMaxSec, par - invSec));
  const koboPower = kills * B.killPower + Math.min(B.monsterPowerMax, Math.floor(mons / B.monsterPer) * B.monsterPower);
  const timePower = Math.round(B.timePowerMax * fastSec / Math.max(1, SC.timeMaxSec));
  const starPower = stars * (B.starPower || 0);
  const score = left * SC.digLeft + kills * SC.kill + mons * SC.monster + stars * SC.star + fastSec * SC.timePerSec;
  const perfect = (g.waveTotal || kills) * SC.kill + 3 * SC.star + Math.max(0, Math.min(SC.timeMaxSec, par - lastAt)) * SC.timePerSec;
  const ratio = score / Math.max(1, perfect);
  let rank = 'C';
  for (const k of CP.rank) if (ratio >= k.min) { rank = k.r; break; }
  return { stage: g.stageId, won: g.status === 'won', left, kills, monsters: mons, stars, invSec, par, fastSec,
    koboPower, timePower, starPower, score, perfect, ratio, rank };
}
// 次のステージのスナップショット（勝ったゲーム g から）。いきもの の引き継ぎルール・応援・ボーナス・ステージの鉱脈をここで反映する。
//   setupSeed：鉱脈の場所などを決める乱数（ゲームの乱数とは別。同じ seed なら同じスナップショット）
function nextStageSnapshot(g, setupSeed, res) {
  const P = g.P, CP = P.campaign, CR = CP.carry;
  const next = P.stages.find(s => s.id === g.stageId + 1);
  if (!next) return null;
  res = res || stageResult(g);
  const rng = mulberry32((setupSeed ^ 0x2545f491) >>> 0);
  // 作業用のコピー（g は表示用にそのまま残す）
  const w = createGame({ stage: next.id, seed: 1, params: P, snapshot: exportSnapshot(g) });
  w.rng = rng;
  // いきもの：多すぎれば段の低い・年をとった順に部品にもどす（養分は土へ）
  const ms = w.monsters;
  let trimmed = 0;
  if (!P.monsterCommon.noCap && ms.length > CR.maxTotal) {
    const order = ms.slice().sort((a, b) => (P.monsters[a.evolveTo || a.kind].tier - P.monsters[b.evolveTo || b.kind].tier) || (b.age / b.life - a.age / a.life) || (a.id - b.id));
    const cut = new Set(order.slice(0, ms.length - CR.maxTotal).map(m => m.id));
    for (const m of ms) if (cut.has(m.id)) { returnNutrients(w, m.x, m.y, m.body.iron, m.body.charge); trimmed++; }
    w.monsters = ms.filter(m => !cut.has(m.id));
  }
  for (const m of w.monsters) {
    m.age = Math.floor(m.age * CR.ageKeep);
    if (m.state === 'normal') { if (CR.healFull) m.hp = m.maxHp; if (P.monsters[m.kind].hunger) m.satiety = Math.max(m.satiety, CR.satietyMin); }
  }
  const n = w.monsters.length;
  const cheer = n < CR.minTotal ? (CR.minTotal - n) * CR.powerPerMissing : 0;
  const bag = bagBonus(P, g.upg);   // [v2.3] ハンマー袋
  const nextDig = res.left + res.koboPower + res.timePower + res.starPower + cheer + bag + (next.carryDig || 0);
  w.digPower = nextDig;
  // ステージの鉱脈（通路の近くに見つかる）と、通路のまわりの養分のしみ出し
  let veins = 0;
  if (CP.stageVeins) veins = stageVeins(w, next.veins, rng, false);
  const regrown = regrow(w, CP.regrow, rng);
  const hist = (g.campaign && g.campaign.history ? g.campaign.history.slice() : []);
  hist.push({ stage: g.stageId, rank: res.rank, score: res.score, left: res.left, kills: res.kills, monsters: res.monsters, nextDig });
  w.campaign = { stage: next.id, startDig: nextDig, carried: n, trimmed, cheer, bag, veins, regrown,
    base: next.carryDig || 0, from: { left: res.left, kobo: res.koboPower, time: res.timePower, star: res.starPower }, history: hist,
    totalScore: hist.reduce((a, h) => a + h.score, 0) };
  return exportSnapshot(w);
}
// 通路のまわりの土に養分がしみ出す（キャンペーンのステージの合間）。返り値：しみ出したマス数
function regrow(g, R, rng) {
  if (!R || !R.count) return 0;
  const sd = soilDepthMap(g), max = g.P.soil.max, cand = [];
  for (let i = 0; i < g.N; i++) if (g.cells[i] === T.SOIL && sd[i] >= 1 && sd[i] <= R.maxDist) cand.push(i);
  let n = 0;
  for (let k = 0; k < R.count && cand.length; k++) {
    const j = Math.floor(rng() * cand.length), i = cand[j];
    cand[j] = cand[cand.length - 1]; cand.pop();
    const y = (i / g.W) | 0;
    const arr = g.iron[i] > g.charge[i] ? g.iron : g.charge[i] > g.iron[i] ? g.charge : (rng() < depthOf(g, y) ? g.charge : g.iron);
    arr[i] = Math.min(max, arr[i] + rint(rng, R.amount[0], R.amount[1]));
    n++;
  }
  return n;
}
// キャンペーンの最初（S1）のスナップショット
function campaignStart(seed, P) {
  const g = createGame({ stage: 1, seed, params: P });
  g.campaign = { stage: 1, startDig: g.digPower, carried: 0, trimmed: 0, cheer: 0, veins: 0, base: 0, from: null, history: [], totalScore: 0 };
  return exportSnapshot(g);
}

// ---------------------------------------------------------------- [v2.3] 試練の強化（サビ6種＋ハンマー）
// upg ＝ { mon:{ 種ID:{lv,pts} }, ham:{ bag/reward/rock:{lv,pts} }, spent }。pts＝今のLVに注いだ量（次のLVに必要な量に届いたら LV+1、pts は 0 から）
//   spent＝これまでに注いだハンマーの合計（スナップショットのハンマーを減らす量の計算に使う＝ハンマーは増えも消えもしない）
function newUpg(P) {
  P = P || PARAMS;
  const u = { mon: {}, ham: {}, spent: 0 };
  for (const k of KINDS) u.mon[k] = { lv: 1, pts: 0 };
  for (const k of P.upgrade.hamOrder) u.ham[k] = { lv: 1, pts: 0 };
  return u;
}
function freshUpg(P, sd) {
  const L = sd && sd.freshLv; if (!L) return null;
  const u = newUpg(P);
  for (const k of KINDS) u.mon[k].lv = Math.min(upgMax(P, 'mon', k), L);
  return u;
}
function normUpg(P, u) {
  const n = newUpg(P);
  if (!u) return n;
  for (const cat of ['mon', 'ham']) for (const k in n[cat]) {
    const e = u[cat] && u[cat][k];
    if (e) n[cat][k] = { lv: Math.max(1, Math.min(upgMax(P, cat, k), e.lv | 0)), pts: Math.max(0, e.pts | 0) };
  }
  n.spent = Math.max(0, u.spent | 0);
  return n;
}
function upgMax(P, cat, id) {
  const U = P.upgrade;
  return cat === 'mon' ? (U.maxLv[P.monsters[id].tier] || 1) : U.ham[id].maxLv;
}
// LV lv から lv+1 に上げるのに必要なハンマー（最大LVなら 0）
function upgNeed(P, cat, id, lv) {
  if (lv >= upgMax(P, cat, id)) return 0;
  const U = P.upgrade, arr = cat === 'mon' ? U.cost[P.monsters[id].tier] : U.ham[id].cost;
  return arr[Math.min(arr.length - 1, lv - 1)] || 1;
}
// n だけ注ぐ（budget があれば その範囲で）。返り値 { used, ups, lv }
function upgPour(P, u, cat, id, n) {
  const e = u[cat][id]; let used = 0, ups = 0;
  while (used < n) {
    const need = upgNeed(P, cat, id, e.lv);
    if (!need) break;
    e.pts++; used++;
    if (e.pts >= need) { e.pts = 0; e.lv++; ups++; }
  }
  u.spent += used;
  return { used, ups, lv: e.lv };
}
// サビの倍率（LV から）。hp/atk は数値に掛ける、cd＝攻撃の間隔、life＝寿命、absorb＝養分を集める間隔の倍率、drain＝電力で回復する量の加算
function monMul(P, u, kind, lvOver) {
  const U = P.upgrade, lv = lvOver || (u && u.mon[kind] ? u.mon[kind].lv : 1), k = lv - 1;
  const o = { lv, hp: 1 + U.hpPer * k, atk: 1 + U.atkPer * k, cd: 1, life: 1, absorb: 1, drain: 0 };
  const t = U.trait[kind];
  if (t && k > 0) {
    if (t.key === 'absorb') o.absorb = Math.max(0.3, 1 + t.per * k);
    else if (t.key === 'life') o.life = 1 + t.per * k;
    else if (t.key === 'atkCd') o.cd = Math.max(0.4, 1 + t.per * k);
    else if (t.key === 'drain') o.drain = t.per * k;
  }
  return o;
}
function hamLv(u, id) { return u && u.ham[id] ? u.ham[id].lv : 1; }
function bagBonus(P, u) { return P.upgrade.ham.bag.per * (hamLv(u, 'bag') - 1); }
function rewardBonus(P, u, boss) { const H = P.upgrade.ham.reward, b = H.per * (hamLv(u, 'reward') - 1); return boss ? b * (H.bossMul || 1) : b; }
function rockCostOf(P, u) { const H = P.upgrade.ham.rock; return Math.max(H.min || 1, P.dig.cost.rock - H.per * (hamLv(u, 'rock') - 1)); }
function refreshUpg(g) {
  g.um = {};
  for (const k of KINDS) g.um[k] = monMul(g.P, g.upg, k);
}
// [v2.4] 形（form：0＝ふつう・幼虫、1＝ボルトワームの成虫）と卵の強さ（boost：サビゴーレム）を入れた基本値
function hpCapOf(d, m) { return (m.form && d.adult && d.adult.hpMax) || d.hpMax || m.maxHp; }
function baseHp(P, kind, form, boost) { const d = P.monsters[kind]; return (form && d.adult ? d.adult.hp : d.hp) * (boost || 1); }
function monAtkBase(P, m) { const d = P.monsters[m.kind]; return (m.form && d.adult ? d.adult.atk : d.atk) * (m.boost || 1); }
function monDef(P, m) { const d = P.monsters[m.kind]; return m.form && d.adult ? (d.adult.pdef || 0) : (d.pdef || 0); }
function monMove(P, m) { const d = P.monsters[m.kind]; return m.form && d.adult ? d.adult.moveTicks : d.moveTicks; }
function monHpOf(g, kind, form, boost) { return Math.max(1, Math.round(baseHp(g.P, kind, form, boost) * g.um[kind].hp)); }
// 強化した LV を、今いるサビにも反映する（HP の割合は保つ）。oldUm は前の倍率
function rescaleMon(P, kind, state, hp, maxHp, life, oldM, newM, form, boost) {
  let nh = hp, nm = maxHp, nl = life;
  if (state === 'normal' && oldM.hp !== newM.hp) {
    nm = Math.max(1, Math.round(baseHp(P, kind, form, boost) * newM.hp));
    nh = Math.max(1, Math.min(nm, Math.round(hp / Math.max(1, maxHp) * nm)));
  }
  if (oldM.life !== newM.life) nl = Math.round(life * newM.life / oldM.life);
  return [nh, nm, nl];
}
// ゲーム中（無限の試練）に強化を反映。spent＝今回注いだハンマー（g.digPower から引く）
function applyUpgGame(g, u) {
  const nu = normUpg(g.P, u), spent = nu.spent - (g.upg ? g.upg.spent : 0);
  if (spent < 0 || spent > g.digPower) return { ok: false, reason: 'budget' };
  const old = g.um;
  g.upg = nu; refreshUpg(g);
  const all = g.monsters.concat(g.pending.filter(e => e.isMonster));
  for (const m of all) {
    if (m.hp <= 0) continue;
    const r = rescaleMon(g.P, m.kind, m.state, m.hp, m.maxHp, m.life, old[m.kind], g.um[m.kind], m.form, m.boost);
    m.hp = r[0]; m.maxHp = r[1]; m.life = r[2];
  }
  g.digPower -= spent;
  ev(g, { type: 'upgrade', spent });
  return { ok: true, spent };
}
// スナップショット（次のステージの開始時点）に強化を反映した新しいスナップショットを返す。注いだ分だけハンマーが減る
function upgradeSnapshot(snap, u, P) {
  P = P || PARAMS;
  const ou = normUpg(P, snap.upg), nu = normUpg(P, u);
  const spent = nu.spent - ou.spent;
  if (spent < 0 || spent > snap.digPower) throw new Error('upgrade budget ' + spent + ' / ' + snap.digPower);
  const out = JSON.parse(JSON.stringify(snap));
  out.upg = nu; out.digPower = snap.digPower - spent;
  const ki = MON_KEYS.indexOf('kind'), hi = MON_KEYS.indexOf('hp'), mi = MON_KEYS.indexOf('maxHp'), li = MON_KEYS.indexOf('life'), si = MON_KEYS.indexOf('state'),
    fi = MON_KEYS.indexOf('form'), bi = MON_KEYS.indexOf('boost');
  for (const r of out.monsters) {
    const kind = r[ki];
    const x = rescaleMon(P, kind, STATE_CODE[r[si]] || 'normal', r[hi], r[mi], r[li], monMul(P, ou, kind), monMul(P, nu, kind), r[fi] || 0, r[bi] || 1);
    r[hi] = x[0]; r[mi] = x[1]; r[li] = x[2];
  }
  if (out.campaign) out.campaign.upgSpent = (out.campaign.upgSpent || 0) + spent;
  return out;
}

function nutrientTotal(g) {
  let s = 0;
  for (let i = 0; i < g.N; i++) s += g.iron[i] + g.charge[i];
  for (const m of g.monsters) s += m.body.iron + m.body.charge;
  for (const m of g.pending) if (m.isMonster) s += m.body.iron + m.body.charge;
  return s;
}

// ---------------------------------------------------------------- ヘルパ
function inb(g, x, y) { return x >= 0 && y >= 0 && x < g.W && y < g.H; }
function cellAt(g, x, y) { return inb(g, x, y) ? g.cells[y * g.W + x] : T.BEDROCK; }
function passI(g, x, y) { const c = cellAt(g, x, y); return c === T.DUG || c === T.ENTRANCE; }   // 挑戦者
function passM(g, x, y) { return cellAt(g, x, y) === T.DUG; }                                     // モンスター・匠
function ev(g, o) { o.t = g.tick; if (g.events.length < g.P.maxEvents) g.events.push(o); }
function man(ax, ay, bx, by) { return Math.abs(ax - bx) + Math.abs(ay - by); }
function alive(e) { return e.hp > 0 && !e.gone; }

// 通路上の直線距離 r 以内（同セル含む）
function inLine(g, ax, ay, bx, by, r, pass) {
  if (ax === bx && ay === by) return true;
  if (ax !== bx && ay !== by) return false;
  const d = man(ax, ay, bx, by); if (d > r) return false;
  const sx = Math.sign(bx - ax), sy = Math.sign(by - ay);
  for (let k = 1; k <= d; k++) if (!pass(g, ax + sx * k, ay + sy * k)) return false;
  return true;
}
function inRange(g, ax, ay, bx, by, r, pass) {
  if (r <= 1) return man(ax, ay, bx, by) <= 1;
  return inLine(g, ax, ay, bx, by, r, pass);
}

// 距離マップ（target からの BFS 距離、-1 到達不可）。gridVersion ごとにキャッシュ
function distMap(g, tIdx, mode) {
  if (g._dmVer !== g.gridVersion) { g._dm.clear(); g._dmVer = g.gridVersion; }
  const key = tIdx * 2 + (mode === 'm' ? 1 : 0);
  let d = g._dm.get(key);
  if (d) return d;
  d = new Int16Array(g.N).fill(-1);
  const pass = mode === 'm' ? passM : passI;
  const q = g._bfsQ; let h = 0, t = 0;
  d[tIdx] = 0; q[t++] = tIdx;
  while (h < t) {
    const c = q[h++], cx = c % g.W, cy = (c / g.W) | 0;
    for (let k = 0; k < 4; k++) {
      const nx = cx + DX[k], ny = cy + DY[k];
      if (!pass(g, nx, ny)) continue;
      const ni = ny * g.W + nx;
      if (d[ni] >= 0) continue;
      d[ni] = d[c] + 1; q[t++] = ni;
    }
  }
  if (g._dm.size > 64) g._dm.clear();
  g._dm.set(key, d);
  return d;
}
// 距離マップで1歩近づく方向（無理なら -1）
function stepByMap(g, x, y, d, pass) {
  const cur = d[y * g.W + x];
  let best = -1, bv = cur < 0 ? 32767 : cur;
  for (let k = 0; k < 4; k++) {
    const nx = x + DX[k], ny = y + DY[k];
    if (!pass(g, nx, ny)) continue;
    const v = d[ny * g.W + nx];
    if (v >= 0 && v < bv) { bv = v; best = k; }
  }
  return best;
}
// 半径制限 BFS：isTarget(idx) を満たす最も近いセルへの最初の1歩 {dir, dist, idx}
function bfsFind(g, sx, sy, maxR, pass, isTarget) {
  const W = g.W, st = ++g._bfsS, S = g._bfsStamp, D = g._bfsD, F = g._bfsF, q = g._bfsQ;
  let h = 0, t = 0;
  const s = sy * W + sx;
  S[s] = st; D[s] = 0; F[s] = -1; q[t++] = s;
  if (isTarget(s)) return { dir: -1, dist: 0, idx: s };
  while (h < t) {
    const c = q[h++];
    if (D[c] >= maxR) continue;
    const cx = c % W, cy = (c / W) | 0;
    for (let k = 0; k < 4; k++) {
      const nx = cx + DX[k], ny = cy + DY[k];
      if (!pass(g, nx, ny)) continue;
      const ni = ny * W + nx;
      if (S[ni] === st) continue;
      S[ni] = st; D[ni] = D[c] + 1; F[ni] = F[c] < 0 ? k : F[c]; q[t++] = ni;
      if (isTarget(ni)) return { dir: F[ni], dist: D[ni], idx: ni };
    }
  }
  return null;
}

// ---------------------------------------------------------------- 養分の移動
function soilOK(g, x, y) { return inb(g, x, y) && g.cells[y * g.W + x] === T.SOIL; }
// 押し出し：上→右→下→左のラウンドロビンで1ずつ
function pushOut(g, x, y, ir, ch) {
  const max = g.P.soil.max;
  const nb = [];
  for (let k = 0; k < 4; k++) if (soilOK(g, x + DX[k], y + DY[k])) nb.push((y + DY[k]) * g.W + x + DX[k]);
  const give = (arr, amt) => {
    while (amt > 0) {
      let prog = false;
      for (const i of nb) { if (amt > 0 && arr[i] < max) { arr[i]++; amt--; prog = true; } }
      if (!prog) break;
    }
    return amt;
  };
  g.stats.nutrientLost += give(g.iron, ir) + give(g.charge, ch);
}
// [v2.7] 原作の配る順番：近い輪から。各輪は 下の列（真ん中→左→右→…）→ 左右の列（下から上へ、左→右）→ 上の列（真ん中→左→右→…）
const _spreadCache = {};
function spreadOrder(R) {
  if (_spreadCache[R]) return _spreadCache[R];
  const out = [];
  for (let r = 1; r <= R; r++) {
    const row = (y) => { out.push([0, y]); for (let k = 1; k <= r; k++) { out.push([-k, y]); out.push([k, y]); } };
    row(r);
    for (let y = r - 1; y >= -(r - 1); y--) { out.push([-r, y]); out.push([r, y]); }
    row(-r);
  }
  return (_spreadCache[R] = out);
}
// 死亡時の返却：上下左右（入らなければ距離2まで）の土のうち値の高い所へ優先して1ずつ
function returnNutrients(g, x, y, ir, ch) {
  const max = g.P.soil.max, MC = g.P.monsterCommon;
  // [v2.5] 原作どおり：上下左右それぞれ reach マス以内（十字）に1マス1ずつ配る。そこが通路・岩盤なら、その1は消える。
  //        通路を広げるほど土が減り、養分が失われやすい（広間にしすぎると生態系がやせる）。
  const DS = MC.deathSpread;
  if (DS && DS.mode === 'square') {
    const cells = spreadOrder(DS.reach);
    let lost = 0;
    // 鉄分：範囲の土にだけ1ずつ（土がいっぱい・無いなら次へ）。全部の土に配っても残った分は消える
    let a = ir;
    for (const [dx, dy] of cells) {
      if (a <= 0) break;
      const cx = x + dx, cy = y + dy;
      if (soilOK(g, cx, cy)) { const i = cy * g.W + cx; if (g.iron[i] < max) { g.iron[i]++; a--; } }
    }
    lost += a;
    // 電力：決まった場所に順に1ずつ。通路などに当たった分は消える
    a = ch;
    for (const [dx, dy] of cells) {
      if (a <= 0) break;
      const cx = x + dx, cy = y + dy; a--;
      if (soilOK(g, cx, cy)) { const i = cy * g.W + cx; if (g.charge[i] < max) g.charge[i]++; else lost++; } else lost++;
    }
    lost += a;
    g.stats.nutrientLost += lost;
    return;
  }
  if (DS && DS.mode === 'cross') {
    const cells = [];
    for (let d = 1; d <= DS.reach; d++) for (let k = 0; k < 4; k++) cells.push([x + DX[k] * d, y + DY[k] * d]);
    const spread = (arr, amt) => {
      let lost = 0;
      for (let round = 0; amt > 0 && round < (DS.rounds || 3); round++) {
        for (const [cx, cy] of cells) {
          if (amt <= 0) break;
          if (soilOK(g, cx, cy)) { const i = cy * g.W + cx; if (arr[i] < max) { arr[i]++; amt--; } }
          else if (DS.loseOnPassage) { amt--; lost++; }
        }
      }
      return lost + amt;
    };
    g.stats.nutrientLost += spread(g.iron, ir) + spread(g.charge, ch);
    return;
  }
  const R = Math.max(MC.depositSearchRadius, MC.depositFallbackRadius || 0);
  const give = (arr, amt) => {
    if (amt <= 0) return 0;
    for (let r = 1; r <= R && amt > 0; r++) {
      const nb = [];
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        if (Math.abs(dx) + Math.abs(dy) > r || (dx === 0 && dy === 0)) continue;
        if (soilOK(g, x + dx, y + dy)) nb.push((y + dy) * g.W + x + dx);
      }
      while (amt > 0) {
        let bi = -1, bv = -1;
        for (const i of nb) if (arr[i] < max && arr[i] > bv) { bv = arr[i]; bi = i; }
        if (bi < 0) break;
        arr[bi]++; amt--;
      }
    }
    return amt;
  };
  g.stats.nutrientLost += give(g.iron, ir) + give(g.charge, ch);
}

// ---------------------------------------------------------------- モンスター
function countKind(g, kind) {
  let n = 0;
  for (const m of g.monsters) if (m.hp > 0 && (m.evolveTo || m.kind) === kind) n++;
  for (const m of g.pending) if (m.isMonster && m.hp > 0 && (m.evolveTo || m.kind) === kind) n++;
  return n;
}
function countAll(g) {
  let n = 0;
  for (const m of g.monsters) if (m.hp > 0) n++;
  for (const m of g.pending) if (m.isMonster && m.hp > 0) n++;
  return n;
}
// [pr] 種ごとの上限は monsters[id].cap、全体は monsterCommon.capTotal
function capOf(P, kind) { const d = P.monsters[kind]; return d ? (d.cap || 0) : 0; }
function capOK(g, kind) {
  if (g.P.monsterCommon.noCap) return true;
  const ok = countAll(g) < g.P.monsterCommon.capTotal && countKind(g, kind) < capOf(g.P, kind);
  if (!ok) g.stats.capHit = true;
  return ok;
}
// [r2] 頂点捕食者の繁殖抑制：えさの数が（自分の種の数+1）×preyPerHead 以上のときだけ産卵
function preyOK(g, kind, d) {
  const k = d.breed.preyPerHead; if (!k) return true;
  let prey = 0;
  for (const m of g.monsters) if (m.hp > 0 && m.state === 'normal' && d.eats[m.kind]) prey++;
  return prey >= (countKind(g, kind) + 1) * k;
}
function makeMonster(g, kind, x, y, body, how) {
  const d = g.P.monsters[kind];
  const m = {
    id: g.nextId++, isMonster: true, kind, x, y, px: x, py: y, mvTick: g.tick, mvDur: d.moveTicks,
    hp: monHpOf(g, kind), maxHp: monHpOf(g, kind), age: 0, satiety: d.hunger ? d.hunger.start : 100,
    body: { iron: body.iron || 0, charge: body.charge || 0 },
    state: 'normal', stateTicks: 0, evolveTo: null,
    moveCd: d.moveTicks, atkT: 0, actT: 0, eatCd: 0, hungerT: 0, starveT: 0,
    eatenSince: 0, eatenTotal: 0, lastIdx: -1, dir: 2,
    stun: 0, slow: 0, burnLeft: 0, burnT: 0, burnDmg: 0, burnEvery: 0, eaten: false,
    life: lifeFor(g, kind), form: 0, boost: 1, flT: 0,
  };
  // [v2.4] 壁を壊して生まれたサビスライムは「サビの芽」（動けない・戦えない）から
  if (how === 'dig' && d.sprout) { m.state = 'sprout'; m.stateTicks = d.sprout.ticks; m.hp = d.sprout.hp; m.maxHp = d.sprout.hp; }
  const st = g.stats.spawnedBy[how] || (g.stats.spawnedBy[how] = {});
  st[kind] = (st[kind] || 0) + 1;
  return m;
}
// [r2] 寿命のばらつき（同世代の一斉死を防ぐ）
function lifeFor(g, kind) {
  const j = g.P.monsterCommon.lifeJitter || 0, L = g.P.monsters[kind].life * (g.um ? g.um[kind].life : 1);
  return j > 0 ? Math.round(L * (1 + j * (2 * g.rng() - 1))) : L;
}
function previewDig(g, x, y) {
  const i = y * g.W + x;
  if (!inb(g, x, y) || g.cells[i] !== T.SOIL) return null;
  return kindFor(g, g.iron[i], g.charge[i]);
}
function kindFor(g, ir, ch) {
  const k = previewVals(g.P, ir, ch);
  const only = g.stageDef && g.stageDef.only;   // [v2.10] チャレンジ：生まれるサビの種類をしぼる（ない種類は、同じ系統の下の段に）
  if (!k || !only || only.includes(k)) return k;
  const L = g.P.lines[ir >= ch ? 'iron' : 'charge'];   // [v2.16.4] 掘った壁の系統の、下の段から探す
  for (let t = (L.indexOf(k) < 0 ? L.length : L.indexOf(k)) - 1; t >= 0; t--) if (only.includes(L[t])) return L[t];
  return null;
}
// [v2.10] チャレンジの目標の進み具合 { now, n, done }
function goalOne(g, G) {
  let now = 0;
  if (G.type === 'dig') now = g.stats.digs;
  else if (G.type === 'bloom') now = g.stats.blooms || 0;
  else if (G.type === 'born') { for (const how in g.stats.spawnedBy) if (how !== 'evolve') now += g.stats.spawnedBy[how][G.kind] || 0; }
  else if (G.type === 'alive') { for (const m of g.monsters) if (m.hp > 0 && m.kind === G.kind && m.state === 'normal' && (!G.adult || m.form)) now++; }
  return { now: Math.min(now, G.n), n: G.n, done: now >= G.n };
}
function goalProgress(g) {
  const G = g.stageDef && g.stageDef.goal; if (!G) return null;
  if (G.type !== 'all') return goalOne(g, G);
  const ps = G.list.map(x => goalOne(g, x));   // [v2.15] ぜんぶ
  return { now: ps.reduce((a, p) => a + p.now, 0), n: ps.reduce((a, p) => a + p.n, 0), done: ps.every(p => p.done), parts: ps };
}
// [pr] 多いほうの養分の系統（同じなら鉄）の、量に応じた段の いきもの が生まれる。
//      鉄と電力が両方多い土（混合鉱脈）も、多いほうの系統になる
function previewVals(P, ir, ch) {
  const D = P.dig, line = ir >= ch ? 'iron' : 'charge', v = Math.max(ir, ch);
  const L = P.lines[line];
  if (D.t3 && v >= D.t3[line]) return line === 'iron' ? (D.t4 && v >= D.t4.iron ? 'golem' : L[2]) : 'raizel';   // [v2.14] 鉄の鉱脈→サビ犬（とても多いとサビゴーレム）、電気の鉱脈→ライゼル・ラスト
  if (v >= D.t2) return L[1];
  if (v >= D.t1) return L[0];
  return null;
}

function canDig(g, x, y) {
  if (g.status !== 'prep' && g.status !== 'invasion') return { ok: false, reason: 'not-playing' };
  if (!inb(g, x, y)) return { ok: false, reason: 'undiggable' };
  const c = g.cells[y * g.W + x];
  if (c !== T.SOIL && c !== T.ROCK) return { ok: false, reason: 'undiggable' };
  let adj = false;
  for (let k = 0; k < 4; k++) { const n = cellAt(g, x + DX[k], y + DY[k]); if (n === T.DUG || n === T.ENTRANCE) adj = true; }
  if (!adj) return { ok: false, reason: 'not-adjacent' };
  const cost = c === T.ROCK ? rockCostOf(g.P, g.upg) : g.P.dig.cost.soil;   // [v2.3] 岩くだき
  if (g.digPower < cost) return { ok: false, reason: 'no-power', cost };
  return { ok: true, cost };
}

function dig(g, x, y) {
  const cd = canDig(g, x, y);
  if (!cd.ok) return { ok: false, reason: cd.reason, spawned: null };
  const i = y * g.W + x, c = g.cells[i];
  g.digPower -= cd.cost;
  g.stats.digs++; g.stats.digSpent += cd.cost;
  let spawned = null;
  // [r2] 取り消し用の記録（準備中のみ）。押し出しで増えた隣の土の量を覚えておく
  const nbBefore = [];
  for (let k = 0; k < 4; k++) { const nx = x + DX[k], ny = y + DY[k]; if (inb(g, nx, ny)) { const ni = ny * g.W + nx; nbBefore.push([ni, g.iron[ni], g.charge[ni]]); } }
  const undoRec = g.status === 'prep' ? { x, y, i, cell: c, iron: g.iron[i], charge: g.charge[i], cost: cd.cost, tick: g.tick, monId: 0, kind: null, nb: null } : null;
  if (c === T.SOIL) {
    let ir = g.iron[i], ch = g.charge[i];
    g.iron[i] = 0; g.charge[i] = 0;
    g.cells[i] = T.DUG;
    const kind = kindFor(g, ir, ch);
    if (kind && capOK(g, kind)) {
      const body = { iron: 0, charge: 0 };
      if (g.P.monsters[kind].line === 'iron') { body.iron = ir; ir = 0; }
      else { body.charge = ch; ch = 0; }
      const m = makeMonster(g, kind, x, y, body, 'dig');
      g.monsters.push(m);   // step外の操作なので直接追加（id は最大なので順序は保たれる）
      spawned = kind;
      if (undoRec) { undoRec.monId = m.id; undoRec.kind = kind; }
      ev(g, { type: 'spawn', id: m.id, kind, x, y, how: 'dig' });
    }
    pushOut(g, x, y, ir, ch);
  } else {
    g.cells[i] = T.DUG;
  }
  if (undoRec) undoRec.nb = nbBefore.map(([ni, a, b]) => [ni, g.iron[ni] - a, g.charge[ni] - b]);   // 押し出しで増えた量
  g.lastDig = undoRec;
  g.lastVisit[i] = g.tick;
  g.gridVersion++;
  ev(g, { type: 'dig', x, y, spawned, rock: c === T.ROCK });
  return { ok: true, spawned };
}

// [r2] 直前1回の掘りの取り消し（準備中、掘ってから P.undo.ticks 以内）
//  生まれたいきものは消え、押し出した養分と いきものの体の養分を土にもどし、ほりパワーを返す。
//  養分は「もとの値」を上限にもどす（増えることはない＝保存則を守る）。
function canUndo(g) {
  const u = g.lastDig;
  if (g.status !== 'prep' || !u) return { ok: false, reason: 'none' };
  if (g.tick - u.tick > g.P.undo.ticks) return { ok: false, reason: 'expired' };
  const ma = g.master;
  if ((ma.x === u.x && ma.y === u.y) || (ma.homeX === u.x && ma.homeY === u.y)) return { ok: false, reason: 'occupied' };
  for (const m of g.monsters) if (m.hp > 0 && m.id !== u.monId && m.x === u.x && m.y === u.y) return { ok: false, reason: 'occupied' };
  for (const m of g.pending) if (m.isMonster && m.x === u.x && m.y === u.y) return { ok: false, reason: 'occupied' };
  // 直前の掘りなので、もどしても掘る前と同じ通路の形になる（分断は起きない）
  if (g.cells[u.i] !== T.DUG) return { ok: false, reason: 'none' };
  return { ok: true, x: u.x, y: u.y, cost: u.cost, kind: u.kind, left: g.P.undo.ticks - (g.tick - u.tick) };
}
function undoDig(g) {
  const cu = canUndo(g);
  if (!cu.ok) return cu;
  const u = g.lastDig, i = u.i;
  let ir = 0, ch = 0;
  // いきものを消す（体の養分を回収）
  if (u.monId) {
    const k = g.monsters.findIndex(m => m.id === u.monId && m.hp > 0);
    if (k >= 0) {
      const m = g.monsters[k]; ir += m.body.iron; ch += m.body.charge;
      g.monsters.splice(k, 1);
      const st = g.stats.spawnedBy.dig; if (st && st[u.kind]) st[u.kind]--;
      ev(g, { type: 'unspawn', id: m.id, kind: m.kind, x: m.x, y: m.y });
    }
  }
  // 押し出した養分を回収
  if (u.cell === T.SOIL) for (const [ni, di, dc] of u.nb) {
    if (g.cells[ni] !== T.SOIL) continue;
    const a = Math.min(di, g.iron[ni]), b = Math.min(dc, g.charge[ni]);
    g.iron[ni] -= a; g.charge[ni] -= b; ir += a; ch += b;
  }
  g.cells[i] = u.cell;
  if (u.cell === T.SOIL) {
    g.iron[i] = Math.min(u.iron, ir); g.charge[i] = Math.min(u.charge, ch);
    g.stats.nutrientLost += (ir - g.iron[i]) + (ch - g.charge[i]);
  }
  g.digPower += u.cost;
  g.stats.digs--; g.stats.digSpent -= u.cost; g.stats.undos = (g.stats.undos || 0) + 1;
  g.lastDig = null;
  g.gridVersion++;
  ev(g, { type: 'undo', x: u.x, y: u.y, cost: u.cost, kind: u.kind });
  return { ok: true, x: u.x, y: u.y, cost: u.cost };
}

// [pr] 通路ぞいに r 歩以内か（曲がり角の先もOK。サビ電灯の落雷）。r は小さい前提の深さ優先
function pathWithin(g, ax, ay, bx, by, r) {
  const d = man(ax, ay, bx, by);
  if (d === 0) return true;
  if (d > r) return false;
  if (d === 1) return true;
  for (let k = 0; k < 4; k++) {
    const nx = ax + DX[k], ny = ay + DY[k];
    if (man(nx, ny, bx, by) >= d || !passI(g, nx, ny)) continue;
    if (pathWithin(g, nx, ny, bx, by, r - 1)) return true;
  }
  return false;
}
// モンスターの射程内の挑戦者
function monsterTargets(g, m, d) {
  const out = [];
  for (const it of g.intruders) {
    if (!alive(it)) continue;
    if (d.horiz ? (it.y === m.y && Math.abs(it.x - m.x) <= d.range)   // [v2.5] ドラゴンは横にしか攻撃しない
        : d.aoe ? man(m.x, m.y, it.x, it.y) <= d.range
        : d.bolt && d.bolt.line ? inLine(g, m.x, m.y, it.x, it.y, d.range, passI)   // [v2.4] サビ電灯：上下左右の直線
        : d.bolt && d.bolt.bend ? pathWithin(g, m.x, m.y, it.x, it.y, d.range)
        : inRange(g, m.x, m.y, it.x, it.y, d.range, passI)) out.push(it);
  }
  return out;
}

function auraMul(g, m) {
  let mul = 1;
  for (const o of g.monsters) { const A = o.hp > 0 && o.state === 'normal' && g.P.monsters[o.kind].aura; if (A && o !== m && Math.abs(o.x - m.x) <= A.r && Math.abs(o.y - m.y) <= A.r) mul = Math.max(mul, A.atkMul); }
  return mul;
}
function monsterAtkValue(g, m, d) {
  const r = g.P.monsterCommon.dmgRand;
  let a = monAtkBase(g.P, m) * g.um[m.kind].atk * (r[0] + g.rng() * (r[1] - r[0]));
  if (g.skillTicks > 0) { const sk = g.P.founders[g.skillKind]; if (sk && sk.monAtkMul) a *= sk.monAtkMul; }
  if (g.auraN && !(d && d.aura)) a *= auraMul(g, m);   // [v2.14] ライゼル・ラストの雷翼展開
  return Math.round(a);
}

function auraDef(g, it) {
  let add = 0;
  for (const o of g.intruders) {
    if (!alive(o) || !o.traits.auraDef) continue;
    if (man(o.x, o.y, it.x, it.y) <= o.traits.auraDef.range) add = Math.max(add, o.traits.auraDef.add);
  }
  return add;
}
function auraAtk(g, it) {
  let add = 0;
  for (const o of g.intruders) {
    if (!alive(o) || !o.traits.auraAtk || o === it) continue;
    if (man(o.x, o.y, it.x, it.y) <= o.traits.auraAtk.range) add = Math.max(add, o.traits.auraAtk.add);
  }
  return add;
}
// [v2.4] ひよっこの防御（物防は守りの構えで上がる）
function intruderDef(g, it, magic) {
  if (magic) return it.mdef + auraDef(g, it);
  return it.pdef + (it.guardT > 0 && it.skill ? it.skill.add || 0 : 0) + auraDef(g, it);
}

// 挑戦者がダメージを受ける。opt.magic＝魔法（魔防で減る）、opt.trueDmg＝防御を無視
function hitIntruder(g, it, raw, src, opt) {
  if (!alive(it)) return 0;
  opt = opt || {};
  const tr = it.traits;
  if (tr.dodge && g.rng() < tr.dodge.chance) { ev(g, { type: 'attack', from: src ? src.id : 0, to: it.id, dmg: 0, x: it.x, y: it.y, dodge: true }); return 0; }
  let dmg = Math.max(1, Math.round(raw) - (opt.trueDmg ? 0 : intruderDef(g, it, !!opt.magic)));
  if (it.robe > 0) {   // [v2.16] 天衣の風：衣がダメージを吸う。やぶれると突風で押し返す
    const a = Math.min(it.robe, dmg); it.robe -= a; dmg -= a;
    if (it.robe <= 0) techGust(g, it);
    if (dmg <= 0) { ev(g, { type: 'attack', from: src ? src.id : 0, to: it.id, dmg: 0, x: it.x, y: it.y, guard: true }); return 0; }
  }
  if (it.thornT > 0 && src && src.isMonster && src.hp > 0 && !opt.magic && it.tech && it.tech.reflect) hitMonster(g, src, Math.max(1, Math.round(raw * it.tech.reflect)), it, { thorn: true });   // [v2.16] トゲ盾
  it.hp -= dmg;
  if (src && src.isMonster) it.killedBy = src.id;   // [v2.5] 最後に攻撃したサビ（ムシの回復用）
  if (it.hp <= 0 && tr.guts && !it.ts.guts) { it.hp = 1; it.ts.guts = true; }
  if (it.hp > 0 && tr.comeback && !it.ts.comeback && it.hp <= it.maxHp * tr.comeback.hpBelow) {
    it.ts.comeback = true; it.hp = Math.min(it.maxHp, it.hp + Math.round(it.maxHp * tr.comeback.heal));
    ev(g, { type: 'heal', to: it.id, amt: Math.round(it.maxHp * tr.comeback.heal), x: it.x, y: it.y });
  }
  ev(g, { type: 'attack', from: src ? src.id : 0, to: it.id, dmg, x: it.x, y: it.y, fx: src ? src.x : it.x, fy: src ? src.y : it.y, kind: src ? src.kind : null, magic: !!opt.magic });
  if (src && alive(src)) {
    if (tr.thorns) { src.hp -= tr.thorns.dmg; ev(g, { type: 'attack', from: it.id, to: src.id, dmg: tr.thorns.dmg, x: src.x, y: src.y, thorns: true }); }
    if (tr.counter && it.hp > 0 && it.state !== 'carry' && g.rng() < tr.counter.chance) {
      intruderHitMonster(g, it, src, 1);
    }
  }
  return dmg;
}

// モンスターがダメージを受ける（ひよっこからの物理は サビの物防 を引く。最低1）
function hitMonster(g, m, dmg, it, extra) {
  if (m.hp <= 0) return;
  // [v2.5] 産卵中のサビ犬：となりから攻撃されたら産卵を中止して戦う（遠くからの魔法では続ける）。残り時間はとっておく
  if (m.laying > 0 && it && man(it.x, it.y, m.x, m.y) <= 1 && !(extra && extra.magic)) { m.layPause = m.laying; m.laying = 0; }
  if (it && !(extra && (extra.magic || extra.thunder || extra.drone))) dmg = Math.max(1, dmg - monDef(g.P, m));
  else if (extra && extra.magic && m.form && g.P.monsters[m.kind].adult && g.P.monsters[m.kind].adult.mres) dmg = Math.max(1, Math.round(dmg * g.P.monsters[m.kind].adult.mres));   // [v2.5] ムシの成虫は魔法に強い
  m.hp -= dmg; m.lastDmgBy = it ? 'intruder' : 'other';
  ev(g, { type: 'attack', from: it ? it.id : 0, to: m.id, dmg, x: m.x, y: m.y, fx: it ? it.x : m.x, fy: it ? it.y : m.y, cls: it ? it.cls : null, ...(extra || {}) });
  if (m.hp <= 0) { m.killer = it ? it.id : 0; if (it && it.traits.grow) { it.growBonus = Math.min(it.traits.grow.max, (it.growBonus || 0) + it.traits.grow.add); } }
  else layEggCheck(g, m);
}
// [v2.4] サビゴーレム：戦ってHPが減ると、卵を産んで倒れる（体の鉄分・電力は卵へ）
function layEggCheck(g, m) {
  const d = g.P.monsters[m.kind], L = d.layEgg;
  if (!L || m.state !== 'normal' || m.hp > m.maxHp * L.hpBelow) return;
  const hp0 = m.hp; m.hp = 0;
  if (!capOK(g, m.kind)) { m.hp = hp0; return; }
  // [v2.5] 原作：卵になるとき養分の半分（切り上げ）を土に出し、半分（切り捨て）を卵が持つ
  const ki = Math.floor(m.body.iron / 2), kc = Math.floor(m.body.charge / 2);
  returnNutrients(g, m.x, m.y, m.body.iron - ki, m.body.charge - kc);
  if (L.hurtBonus && m.lastDmgBy === 'intruder') {   // [v2.7] ひよっこにやられて産んだ時は、さらに半分（切り捨て）を土に出す＝その分ふえる
    const bi = Math.floor(m.body.iron / 2), bc = Math.floor(m.body.charge / 2);
    g.stats.nutrientIn += bi + bc; returnNutrients(g, m.x, m.y, bi, bc);
  }
  const e = makeMonster(g, m.kind, m.x, m.y, { iron: ki, charge: kc }, 'egg');
  m.body.iron = 0; m.body.charge = 0; m.cause = 'egg'; m.eaten = true;
  const ehp = (m.lastDmgBy === 'natural' && L.eggHpNatural) ? L.eggHpNatural : L.eggHp;
  e.state = 'egg'; e.stateTicks = L.eggTicks; e.hp = ehp; e.maxHp = ehp;
  g.pending.push(e);
  ev(g, { type: 'egg', id: e.id, kind: m.kind, x: m.x, y: m.y, golem: true });
}

// [r2] 疲れ：歩いたマス数に応じて攻撃が下がる（1.0〜minMul）
function fatigueMul(g, it) {
  const F = g.P.intruderCommon.fatigue; if (!F) return 1;
  const over = it.steps * (it.isBoss ? F.bossRate : 1) - F.freeSteps;
  return over <= 0 ? 1 : Math.max(F.minMul, 1 - F.perStep * over);
}
function intruderAtkBase(g, it) {
  let a = (it.atk + auraAtk(g, it) + (it.growBonus || 0)) * fatigueMul(g, it);
  const tr = it.traits;
  if (tr.pinch && it.hp <= it.maxHp * tr.pinch.hpBelow) a *= tr.pinch.atkMul;
  if (tr.gamble && g.rng() < tr.gamble.chance) a *= tr.gamble.mul;
  if (tr.crit && g.rng() < tr.crit.chance) a *= tr.crit.mul;
  if (tr.firstStrike && !it.ts.first) { it.ts.first = true; a *= tr.firstStrike.mul; }
  if (g.skillTicks > 0) { const sk = g.P.founders[g.skillKind]; if (sk && sk.foeAtkMul) a *= sk.foeAtkMul; }   // [v2.1] シャドーの打音検査
  return a;
}
function rollDmg(g, a) {
  const r = g.P.monsterCommon.dmgRand;
  return Math.max(1, Math.round(a * (r[0] + g.rng() * (r[1] - r[0]))));
}
function applyOnHit(g, it, m) {
  const tr = it.traits;
  if (tr.slow) m.slow = Math.max(m.slow, tr.slow.ticks);
  if (tr.stun) m.stun = Math.max(m.stun, tr.stun.ticks);
  if (tr.burn) { m.burnLeft = tr.burn.times; m.burnEvery = tr.burn.every; m.burnDmg = tr.burn.dmg; m.burnT = tr.burn.every; m.burnBy = it.id; }
}
// [v2.4] 魔法使いは MP が spellMp 以上あるときだけ魔法（射程・範囲・貫通）。無いと弱い杖の一撃（射程1）
function canCast(it) { return !it.spellMp || it.mp >= it.spellMp; }
function rangeOf(it) { return canCast(it) ? it.range : 1; }
// 挑戦者→モンスターの1回の攻撃（範囲・貫通・連鎖を含む）
function intruderHitMonster(g, it, target, mulExtra) {
  const tr = it.traits;
  let weak = false;
  if (it.spellMp) { if (it.mp >= it.spellMp) it.mp -= it.spellMp; else weak = true; }
  const hits = tr.double ? 2 : 1;
  for (let h = 0; h < hits; h++) {
    if (target.hp <= 0 && !it.aoe && !tr.pierce) break;
    let base = intruderAtkBase(g, it) * (mulExtra || 1) * (tr.double ? tr.double.mul : 1);
    if (weak) {
      hitMonster(g, target, rollDmg(g, base * (it.weakMul || 0.4)), it, { weak: true });
      continue;
    }
    if (tr.pierce) {
      // 対象方向へ直線 len マス貫通
      const sx = Math.sign(target.x - it.x), sy = Math.sign(target.y - it.y);
      const cellsHit = new Set();
      if (sx === 0 && sy === 0) cellsHit.add(it.y * g.W + it.x);
      for (let k = 1; k <= tr.pierce.len; k++) {
        const x = it.x + sx * k, y = it.y + sy * k;
        if (!passI(g, x, y)) break;
        cellsHit.add(y * g.W + x);
        if (sx === 0 && sy === 0) break;
      }
      for (const m of g.monsters) if (m.hp > 0 && cellsHit.has(m.y * g.W + m.x)) { hitMonster(g, m, rollDmg(g, base), it, { magic: true }); applyOnHit(g, it, m); }
      ev(g, { type: 'beam', from: it.id, x: it.x, y: it.y, tx: target.x, ty: target.y });
    } else if (it.aoe > 0) {
      const tx = target.x, ty = target.y;
      for (const m of g.monsters) if (m.hp > 0 && man(m.x, m.y, tx, ty) <= it.aoe) { hitMonster(g, m, rollDmg(g, base), it, { magic: true }); applyOnHit(g, it, m); }
      ev(g, { type: 'magic', from: it.id, x: tx, y: ty, r: it.aoe });
    } else {
      hitMonster(g, target, rollDmg(g, base), it, it.magic ? { magic: true } : null);
      applyOnHit(g, it, target);
      if (tr.chain) {
        let other = null;
        for (const m of g.monsters) if (m !== target && m.hp > 0 && man(m.x, m.y, target.x, target.y) <= 1) { other = m; break; }
        if (other) hitMonster(g, other, rollDmg(g, base * tr.chain.mul), it, { chain: true });
      }
    }
  }
}
// [v2.16] ひよっこの技（マイスターの塔2の技をマス目向けに）
// [v2.16.2] 技のLv（1〜5）＝ひよっこのLVで決まる（LV10ごとに+1。ストーリー後半・裏ストーリーほど強化版）
//   Lvごとに 威力 +12%・間隔 −6%。Lv3・Lv5 で種類ごとの強化（塔2の技の強化と同じ方向：数が増える・長くなる・広がる）
function techLvOf(lv) { return Math.max(1, Math.min(5, 1 + Math.floor((lv || 1) / 10))); }
function techAt(T0, lv) {
  const L = techLvOf(lv), T = Object.assign({}, T0, { lv: L }), up = (L >= 3 ? 1 : 0) + (L >= 5 ? 1 : 0);
  if (T.mul) T.mul = T0.mul * (1 + 0.12 * (L - 1));
  T.cd = Math.round(T0.cd * (1 - 0.06 * (L - 1)));
  switch (T.type) {
    case '連射': case 'スピード': T.hits = T0.hits + up; break;
    case '範囲': case '波動': case '焼き': case '引力': if (L >= 5) T.r = T0.r + 1; break;
    case '設置': T.ticks = Math.round(T0.ticks * (1 + 0.25 * up)); break;
    case '連鎖': T.jumps = T0.jumps + up; break;
    case '回復': T.heal = T0.heal + 0.05 * (L - 1); break;
    case '貫通': case '突進': case 'ブーメラン': case '切開': case 'パワー': case '陣': case '鏡写し': T.len = T0.len + up; break;
    case '降下': case '追尾': case '使い魔': T.count = T0.count + up; break;
    case '罠': T.stun = T0.stun + 5 * (L - 1); break;
    case '防御': T.robe = T0.robe + 0.05 * (L - 1); break;
    case '反射': T.reflect = T0.reflect + 0.05 * (L - 1); break;
    case '停止': T.count = T0.count + (L >= 3 ? 1 : 0); T.stun = T0.stun + 5 * (L - 1); break;
  }
  return T;
}
function techTargets(g, it, r, cheb) { return g.monsters.filter(m => m.hp > 0 && (cheb ? Math.max(Math.abs(m.x - it.x), Math.abs(m.y - it.y)) : man(m.x, m.y, it.x, it.y)) <= r); }
function techLine(g, it, len, dir) {   // dir の方向へ、通路を len マス（壁で止まる）
  const out = []; for (let k = 1; k <= len; k++) { const x = it.x + DX[dir] * k, y = it.y + DY[dir] * k; if (!passI(g, x, y)) break; out.push([x, y]); } return out;
}
function techLineDir(g, it, len) {   // サビがいちばん多くいる向き（いなければ -1）
  let best = -1, bn = 0;
  for (let d = 0; d < 4; d++) { const c = techLine(g, it, len, d); let n = 0; for (const m of g.monsters) if (m.hp > 0 && c.some(([x, y]) => m.x === x && m.y === y)) n++; if (n > bn) { bn = n; best = d; } }
  return best;
}
function techHit(g, it, m, mul, extra) { if (m.hp > 0) { hitMonster(g, m, rollDmg(g, intruderAtkBase(g, it) * mul), it, Object.assign({ skill: true, magic: it.magic }, extra || {})); applyOnHit(g, it, m); } }
function techPush(g, it, m, n) {   // ひよっこから遠ざかる向きへ押す（通路で、だれもいないマスだけ）
  for (let k = 0; k < n; k++) {
    const dx = Math.sign(m.x - it.x), dy = Math.sign(m.y - it.y), opts = Math.abs(m.x - it.x) >= Math.abs(m.y - it.y) ? [[dx, 0], [0, dy]] : [[0, dy], [dx, 0]];
    let moved = false;
    for (const [ox, oy] of opts) { if (!ox && !oy) continue; const x = m.x + ox, y = m.y + oy; if (passI(g, x, y) && !g.monsters.some(o => o !== m && o.hp > 0 && o.x === x && o.y === y)) { m.x = x; m.y = y; m.px = x; m.py = y; moved = true; break; } }
    if (!moved) break;
  }
}
function techGust(g, it) { const T = it.tech; ev(g, { type: 'tech', id: it.id, x: it.x, y: it.y, tt: '防御', n: '突風', cells: [] }); for (const m of techTargets(g, it, 1, true)) { techHit(g, it, m, T.mul); techPush(g, it, m, T.push || 1); } }
function intruderTech(g, it) {
  const T = it.tech; if (!T) return;
  // 置いた罠・魔法陣（時間で消える）
  if (it.traps) {
    for (const tp of it.traps) {
      tp.t--; if (tp.every && tp.t % tp.every === 0) for (const m of g.monsters) if (m.hp > 0 && man(m.x, m.y, tp.x, tp.y) <= (tp.r || 0)) techHit(g, it, m, T.mul);
      if (tp.stun) for (const m of g.monsters) if (m.hp > 0 && m.x === tp.x && m.y === tp.y && !tp.used) { tp.used = true; m.stun = Math.max(m.stun || 0, tp.stun); techHit(g, it, m, T.mul); ev(g, { type: 'tech', id: it.id, x: tp.x, y: tp.y, tt: T.type, n: T.n, cells: [[tp.x, tp.y]] }); }
    }
    it.traps = it.traps.filter(tp => tp.t > 0 && !tp.used); if (!it.traps.length) it.traps = null;
  }
  if (it.charging > 0) {   // 大技：ためてから撃つ
    if (--it.charging > 0) return;
    let best = null, bn = 0;
    for (const m of techTargets(g, it, T.r)) { const n = g.monsters.filter(o => o.hp > 0 && Math.abs(o.x - m.x) <= 1 && Math.abs(o.y - m.y) <= 1).length; if (n > bn) { bn = n; best = m; } }
    if (!best) return;
    const cells = []; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) cells.push([best.x + dx, best.y + dy]);
    ev(g, { type: 'tech', id: it.id, x: it.x, y: it.y, tt: T.type, n: T.n, cells, big: true });
    for (const m of g.monsters) if (m.hp > 0 && Math.abs(m.x - best.x) <= 1 && Math.abs(m.y - best.y) <= 1) techHit(g, it, m, T.mul, { magic: true });
    return;
  }
  if (it.techCd > 0 || it.mp < T.mp || it.stunT > 0) return;
  const use = (cells, extra) => { it.mp -= T.mp; it.techCd = T.cd; ev(g, Object.assign({ type: 'tech', id: it.id, x: it.x, y: it.y, tt: T.type, n: T.n, lv: T.lv, cells }, extra || {})); };
  const near = (r, cheb) => techTargets(g, it, r, cheb);
  const at = (ms) => ms.map(m => [m.x, m.y]);
  switch (T.type) {
    case '連射': case 'スピード': {   // 近い敵へ何度も
      const ms = T.type === '連射' ? near(T.r) : near(1); if (!ms.length) return;
      ms.sort((a, b) => man(a.x, a.y, it.x, it.y) - man(b.x, b.y, it.x, it.y));
      const tg = ms.slice(0, T.targets || 1); use(at(tg));
      for (const m of tg) for (let k = 0; k < T.hits; k++) techHit(g, it, m, T.mul);
      return;
    }
    case '周回': case '結界': case '軌跡': {   // まわりを回る（軌跡はひとまわり大きい輪）
      const r = T.type === '軌跡' ? 2 : 1, ms = near(r, true).filter(m => T.type !== '軌跡' || Math.max(Math.abs(m.x - it.x), Math.abs(m.y - it.y)) === 2 || r === 1);
      if (!ms.length) return;
      const cells = []; for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (Math.max(Math.abs(dx), Math.abs(dy)) === r) cells.push([it.x + dx, it.y + dy]);
      use(cells);
      for (const m of ms) { const was = m.hp; techHit(g, it, m, T.mul); if (T.healOnKill && was > 0 && m.hp <= 0) { const h = Math.round(it.maxHp * T.healOnKill); it.hp = Math.min(it.maxHp, it.hp + h); ev(g, { type: 'heal', to: it.id, amt: h, x: it.x, y: it.y }); } }
      return;
    }
    case '範囲': case '波動': case '焼き': case '引力': {   // まわりのマスをまとめて
      const ms = near(T.r); if (!ms.length) return;
      const cells = []; for (let dy = -T.r; dy <= T.r; dy++) for (let dx = -T.r; dx <= T.r; dx++) if (Math.abs(dx) + Math.abs(dy) <= T.r && (dx || dy)) cells.push([it.x + dx, it.y + dy]);
      use(cells);
      for (const m of ms) {
        techHit(g, it, m, T.mul);
        if (T.burn && m.hp > 0) { m.burnLeft = T.burn.n; m.burnEvery = T.burn.every; m.burnT = T.burn.every; m.burnDmg = Math.max(1, Math.round(intruderAtkBase(g, it) * T.burn.mul)); m.burnBy = it.id; }
        if (T.slow && m.hp > 0) m.slow = Math.max(m.slow || 0, T.slow);
        if (T.push && m.hp > 0) techPush(g, it, m, T.push);
      }
      return;
    }
    case '設置': {   // 敵の群れに魔法陣を描く
      const ms = near(T.r); if (!ms.length) return;
      const tg = ms.reduce((a, m) => (g.monsters.filter(o => o.hp > 0 && man(o.x, o.y, m.x, m.y) <= 1).length > g.monsters.filter(o => o.hp > 0 && man(o.x, o.y, a.x, a.y) <= 1).length ? m : a), ms[0]);
      use([[tg.x, tg.y]], { trap: 'circle', ticks: T.ticks });
      (it.traps || (it.traps = [])).push({ x: tg.x, y: tg.y, r: 1, t: T.ticks, every: T.every });
      return;
    }
    case '罠': {   // 足元に飴を置く（ふれたサビを止めて削る）
      if (!near(3).length || (it.traps && it.traps.length >= 2) || (it.traps && it.traps.some(tp => tp.x === it.x && tp.y === it.y))) return;
      use([[it.x, it.y]], { trap: 'candy', ticks: T.ticks });
      (it.traps || (it.traps = [])).push({ x: it.x, y: it.y, t: T.ticks, stun: T.stun });
      return;
    }
    case '連鎖': {   // 近い敵に雷、となりの敵へ飛び移る
      const ms = near(T.r); if (!ms.length) return;
      ms.sort((a, b) => man(a.x, a.y, it.x, it.y) - man(b.x, b.y, it.x, it.y));
      const chain = [ms[0]];
      for (let k = 0; k < T.jumps; k++) { const last = chain[chain.length - 1], nx = g.monsters.find(m => m.hp > 0 && !chain.includes(m) && man(m.x, m.y, last.x, last.y) <= T.jr); if (!nx) break; chain.push(nx); }
      use(at(chain), { chain: true });
      chain.forEach((m, k) => techHit(g, it, m, T.mul * Math.pow(T.decay, k)));
      return;
    }
    case '回復': {   // ときどき自分とまわりの仲間を回復
      const allies = g.intruders.filter(o => alive(o) && man(o.x, o.y, it.x, it.y) <= T.r && o.hp < o.maxHp);
      if (!allies.length || !near(4).length && !allies.some(o => o.hp < o.maxHp * 0.7)) return;
      use(at(allies));
      for (const o of allies) { const h = Math.round(o.maxHp * T.heal); o.hp = Math.min(o.maxHp, o.hp + h); ev(g, { type: 'heal', to: o.id, amt: h, x: o.x, y: o.y }); }
      return;
    }
    case '貫通': case '突進': case 'ブーメラン': case '切開': case 'パワー': case '陣': {   // 一直線
      const d = techLineDir(g, it, T.len); if (d < 0) return;
      const cells = techLine(g, it, T.len, d); use(cells, { line: true, dir: d });
      const hits = T.type === 'ブーメラン' ? 2 : 1;
      for (const m of g.monsters) if (m.hp > 0 && cells.some(([x, y]) => m.x === x && m.y === y)) for (let k = 0; k < hits; k++) techHit(g, it, m, T.mul);
      if (T.type === '陣') { const back = techLine(g, it, T.len, (d + 2) % 4); for (const m of g.monsters) if (m.hp > 0 && back.some(([x, y]) => m.x === x && m.y === y)) techHit(g, it, m, T.mul); }
      return;
    }
    case '鏡写し': {   // 前と、反対側（影の刃）へ
      const d = techLineDir(g, it, T.len); if (d < 0) return;
      const a = techLine(g, it, T.len, d), b = techLine(g, it, T.len, (d + 2) % 4), cells = a.concat(b); use(cells, { line: true, dir: d });
      for (const m of g.monsters) if (m.hp > 0 && cells.some(([x, y]) => m.x === x && m.y === y)) techHit(g, it, m, T.mul);
      return;
    }
    case '降下': case '追尾': case '使い魔': {   // 離れた敵の上に落とす／追いかける（壁をこえて届く）
      const ms = near(T.r); if (!ms.length) return;
      const tg = []; for (let k = 0; k < T.count; k++) tg.push(T.type === '追尾' ? ms.reduce((a, m) => m.hp < a.hp ? m : a, ms[0]) : ms[Math.floor(g.rng() * ms.length)]);
      use(at(tg), { drop: T.type === '降下', seek: T.type !== '降下' });
      for (const m of tg) techHit(g, it, m, T.mul);
      return;
    }
    case '大技': {   // ためてから、敵がいちばん多い所へ巨大な雷
      if (!near(T.r).length) return;
      it.techCd = T.cd; it.charging = T.charge; ev(g, { type: 'tech', id: it.id, x: it.x, y: it.y, tt: T.type, n: T.n + '（ため）', cells: [], charge: true });
      return;
    }
    case '防御': {   // 風の衣をまとう
      if (it.robe > 0 || !near(2).length) return;
      use([]); it.robe = Math.round(it.maxHp * T.robe);
      return;
    }
    case '反射': {   // トゲ盾
      if (it.thornT > 0 || !near(1).length) return;
      use([]); it.thornT = T.ticks;
      return;
    }
    case '一発': {   // 重くかみつく（強いサビに2倍）
      const ms = near(1); if (!ms.length) return;
      const t = ms.reduce((a, m) => m.hp > a.hp ? m : a, ms[0]); use([[t.x, t.y]]);
      techHit(g, it, t, T.mul * (g.P.monsters[t.kind].tier >= 3 ? T.bigMul : 1));
      return;
    }
    case '停止': {   // いちばん近いサビを止める
      const ms = near(T.r).filter(m => !(m.stun > 0)); if (!ms.length) return;
      ms.sort((a, b) => man(a.x, a.y, it.x, it.y) - man(b.x, b.y, it.x, it.y));
      const tg = ms.slice(0, T.count); use(at(tg));
      for (const m of tg) m.stun = Math.max(m.stun || 0, T.stun);
      return;
    }
    case '間合い': {   // ちょうど2マスはなれた敵だけ
      const ms = g.monsters.filter(m => m.hp > 0 && man(m.x, m.y, it.x, it.y) === 2); if (!ms.length) return;
      const cells = []; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (Math.abs(dx) + Math.abs(dy) === 2) cells.push([it.x + dx, it.y + dy]);
      use(cells); for (const m of ms) techHit(g, it, m, T.mul);
      return;
    }
    case '投げ': {   // 強いサビを鎖で引っかけ、ほかのサビの上へ投げつける
      const ms = near(T.r); if (!ms.length) return;
      const t = ms.reduce((a, m) => m.hp > a.hp ? m : a, ms[0]), others = g.monsters.filter(m => m.hp > 0 && m !== t && man(m.x, m.y, t.x, t.y) <= 2);
      const land = others[0] || t; use([[t.x, t.y], [land.x, land.y]]);
      techHit(g, it, t, T.mul);
      for (const m of g.monsters) if (m.hp > 0 && m !== t && man(m.x, m.y, land.x, land.y) <= 1) techHit(g, it, m, T.mul * T.splash);
      return;
    }
  }
}
// [v2.4] ひよっこのスキル（交戦中、通常攻撃の代わり）。使ったら true
function intruderSkill(g, it, ms) {
  const sk = it.skill;
  if (!sk || it.skillCd > 0 || it.mp < sk.mp) return false;
  if (sk.id === 'spin') {
    const near = g.monsters.filter(m => m.hp > 0 && man(m.x, m.y, it.x, it.y) <= 1);
    if (near.length < sk.minFoes) return false;
    it.mp -= sk.mp; it.skillCd = sk.cd;
    ev(g, { type: 'spin', id: it.id, x: it.x, y: it.y });
    const base = intruderAtkBase(g, it) * sk.mul;
    for (const m of near) hitMonster(g, m, rollDmg(g, base), it, { spin: true });
    return true;
  }
  if (sk.id === 'bolt') {
    let t = null;
    for (const m of ms) if (m.x === it.x || m.y === it.y) { if (!t || m.hp > t.hp) t = m; }
    if (!t || (t.x === it.x && t.y === it.y)) return false;
    it.mp -= sk.mp; it.skillCd = sk.cd;
    const sx = Math.sign(t.x - it.x), sy = Math.sign(t.y - it.y), cells = new Set();
    let ex = it.x, ey = it.y;
    for (let k = 1; k <= sk.len; k++) { const x = it.x + sx * k, y = it.y + sy * k; if (!passI(g, x, y)) break; cells.add(y * g.W + x); ex = x; ey = y; }
    ev(g, { type: 'bolt', id: it.id, x: it.x, y: it.y, tx: ex, ty: ey });
    const base = intruderAtkBase(g, it) * sk.mul;
    for (const m of g.monsters) if (m.hp > 0 && cells.has(m.y * g.W + m.x)) { hitMonster(g, m, rollDmg(g, base), it, { magic: true, skill: true }); applyOnHit(g, it, m); }
    return true;
  }
  return false;
}

function monsterUpdate(g, m) {
  const P = g.P, C = P.monsterCommon;
  // 卵・サナギ・サビの芽
  if (m.state === 'egg' || m.state === 'pupa' || m.state === 'sprout') {
    if (--m.stateTicks <= 0) {
      if (m.state === 'pupa') {
        const to = m.evolveTo;
        const st = g.stats.spawnedBy.evolve; st[to] = (st[to] || 0) + 1;
        if (to === m.kind) m.form = 1;   // [v2.4] ボルトワームの成虫
        else { m.kind = to; m.form = 0; }
        m.evolveTo = null;
        m.age = 0; m.eatenSince = 0; m.eatenTotal = 0; m.life = lifeFor(g, m.kind);
        ev(g, { type: 'evolve', id: m.id, kind: m.kind, x: m.x, y: m.y, adult: !!m.form });
      } else if (m.state === 'egg') {
        const L = P.monsters[m.kind].layEgg;
        if (L) m.boost = Math.min(L.boostMax, 1 + L.boostPer * (m.body.iron + m.body.charge));   // [v2.4] ゴーレムの卵の強さ
        ev(g, { type: 'birth', id: m.id, kind: m.kind, x: m.x, y: m.y });
      } else ev(g, { type: 'grow', id: m.id, kind: m.kind, x: m.x, y: m.y });
      const d = P.monsters[m.kind];
      m.state = 'normal'; m.hp = monHpOf(g, m.kind, m.form, m.boost); m.maxHp = m.hp; m.satiety = d.hunger ? d.hunger.start : 100; m.moveCd = monMove(P, m);
    }
    return;
  }
  const d = P.monsters[m.kind];
  // 年齢・空腹
  m.age++;
  if (m.laying) m.age--;   // [v2.5] 産卵中は年をとらない
  // [v2.7.8] 原作どおり：サビスライム以外は「寿命で急に倒れる」のではなく、時間とともに体力が少しずつ減る（食べる・吸うと回復）
  //   減る速さ＝寿命 ÷ 生まれたときの体力 ごとに1。産卵中・サナギ・卵は減らない。ゴーレムは decayEvery で減って卵を産む
  if (d.timeDecay) {
    if (!m.laying) {
      const iv = Math.max(1, Math.round((m.life || d.life) / d.hp));
      m.tdT = (m.tdT || 0) + 1; if (m.tdT >= iv) { m.tdT = 0; m.hp--; m.lastDmgBy = 'natural'; if (m.hp <= 0) { m.hp = 0; m.cause = 'age'; return; } }
    }
  } else if (d.decayEvery) { /* ゴーレム：下の decayEvery で減る */ }
  else if (m.age >= (m.life || d.life)) { m.hp = 0; m.cause = 'age'; return; }
  if (d.hunger) {
    if (++m.hungerT >= d.hunger.ticks) { m.hungerT = 0; if (m.satiety > 0) m.satiety--; }
    if (m.satiety <= 0) { if (++m.starveT >= d.hunger.starveTicks) { m.starveT = 0; m.hp--; if (m.hp <= 0) { m.cause = 'starve'; return; } } }
  }
  if (m.burnLeft > 0 && --m.burnT <= 0) {
    m.burnT = m.burnEvery; m.burnLeft--; m.hp -= m.burnDmg;
    ev(g, { type: 'attack', from: m.burnBy || 0, to: m.id, dmg: m.burnDmg, x: m.x, y: m.y, burn: true });
    if (m.hp <= 0) return;
  }
  if (m.eatCd > 0) m.eatCd--;
  if (m.slow > 0) m.slow--;
  if (m.flT > 0) m.flT--;
  if (m.stun > 0) { m.stun--; return; }
  const slowMul = m.slow > 0 ? 2 : 1;

  // [v2.5] サビスライムの一生（つぼみ・花はここで完結）
  if (d.moss && mossUpdate(g, m, d)) return;
  if (d.element) elementUpdate(g, m, d);
  if (d.split && d.split.at && m.state === 'normal' && m.body.charge >= d.split.at && capOK(g, m.kind)) {   // [v2.5] リリスの分裂
    m.body.charge -= d.split.cost;
    const c = makeMonster(g, m.kind, m.x, m.y, { iron: 0, charge: d.split.cost }, 'split');
    c.dir = (m.dir + 2) & 3; g.pending.push(c);
    ev(g, { type: 'spawn', id: c.id, kind: c.kind, x: m.x, y: m.y, how: 'split' });
  }
  if (d.pheromone && m.state === 'normal' && m.body.iron >= d.pheromone.ironAtLeast) placePheromone(g, m, d.pheromone);
  // 種固有
  if (d.absorb) {
    if (++m.actT >= Math.max(1, Math.round(d.absorb.every * g.um[m.kind].absorb))) {
      m.actT = 0;
      const arr = d.line === 'iron' ? g.iron : g.charge, key = d.line;
      if (m.body[key] < d.absorb.bodyBelow) {
        const c = [];
        for (let k = 0; k < 4; k++) { const x = m.x + DX[k], y = m.y + DY[k]; if (soilOK(g, x, y)) { const v = arr[y * g.W + x]; if (v >= d.absorb.fromMin && v <= d.absorb.fromMax) c.push(y * g.W + x); } }
        if (c.length) { const i = c[Math.floor(g.rng() * c.length)]; arr[i]--; m.body[key]++; }
      }
      if (d.deposit && m.body[key] >= d.deposit.bodyAtLeast && g.rng() < d.deposit.chance) {
        const c = [];
        for (let k = 0; k < 4; k++) { const x = m.x + DX[k], y = m.y + DY[k]; if (soilOK(g, x, y)) { const v = arr[y * g.W + x]; if (v >= d.deposit.toMin && v <= d.deposit.toMax) c.push(y * g.W + x); } }
        if (c.length) { const i = c[Math.floor(g.rng() * c.length)]; arr[i]++; m.body[key]--; }
      }
      if (d.split && m.body[key] >= d.split.bodyAtLeast && m.age >= d.split.ageAtLeast && g.rng() < d.split.chance && capOK(g, m.kind)) {
        const half = Math.floor(m.body[key] / 2), halfO = Math.floor(m.body[key === 'iron' ? 'charge' : 'iron'] / 2);
        const body = key === 'iron' ? { iron: half, charge: halfO } : { iron: halfO, charge: half };
        m.body.iron -= body.iron; m.body.charge -= body.charge;
        const c = makeMonster(g, m.kind, m.x, m.y, body, 'split');
        g.pending.push(c);
        ev(g, { type: 'spawn', id: c.id, kind: c.kind, x: m.x, y: m.y, how: 'split' });
      }
    }
  }
  // 食事（[v2.4] サビの芽も食べられる。eatsEgg＝その種の卵も食べる）
  if (d.eats && m.satiety < (d.eatBelow || C.eatBelow) && m.eatCd <= 0) {
    let prey = null;
    for (const o of g.monsters) {
      if (o === m || o.hp <= 0 || !isPrey(d, o, m)) continue;
      if (man(o.x, o.y, m.x, m.y) <= 1) { prey = o; break; }
    }
    if (prey) {
      prey.hp = 0; prey.eaten = true; prey.cause = 'eaten';
      m.satiety = Math.min(C.satietyMax, m.satiety + ((prey.state === 'egg' ? (d.eatsEgg || {})[prey.kind] : d.eats[prey.kind]) || (d.eats.sabigoro || 30)));
      if (d.eatHeal) { const cap = hpCapOf(d, m); m.maxHp = Math.max(m.maxHp, Math.min(cap, m.hp + d.eatHeal)); m.hp = Math.min(m.maxHp, m.hp + d.eatHeal); }   // [v2.7] 食べると回復（上限＝原作の体力上限）   // [v2.5] ドラゴン：食べても回復は少し
      let exI = 0, exC = 0;
      m.body.iron += prey.body.iron; m.body.charge += prey.body.charge;
      if (m.body.iron > C.bodyMax) { exI = m.body.iron - C.bodyMax; m.body.iron = C.bodyMax; }
      if (m.body.charge > C.bodyMax) { exC = m.body.charge - C.bodyMax; m.body.charge = C.bodyMax; }
      if (exI || exC) returnNutrients(g, m.x, m.y, exI, exC);
      m.eatCd = C.eatCd; m.eatenSince++; m.eatenTotal++;
      ev(g, { type: 'eat', id: m.id, prey: prey.id, kind: m.kind, preyKind: prey.kind, x: prey.x, y: prey.y, egg: prey.state === 'egg' });
    }
  }
  // 進化（繁殖より優先）。[v2.4] ボルトワームの幼虫 → サナギ → 成虫
  const E = d.evolve;
  const bugOK = !d.bug || (m.body.iron >= d.bug.pupaBody && m.hp >= Math.min(m.maxHp, d.hp) * d.bug.pupaHpAtLeast && wallSides(g, m.x, m.y) === 2);   // [v2.5]
  if (E && bugOK && !(E.to === m.kind && m.form) && m.eatenTotal >= E.eatenTotal && m.age >= E.ageAtLeast && (E.to === m.kind || capOK(g, E.to))) {
    const ph = d.bug ? Math.max(1, Math.min(d.bug.pupaHpMax || 999, m.hp - d.bug.pupaHpLoss)) : E.pupaHp;
    m.state = 'pupa'; m.evolveTo = E.to; m.stateTicks = E.pupaTicks; m.hp = ph; m.maxHp = Math.max(ph, E.pupaHp);
    ev(g, { type: 'pupa', id: m.id, kind: m.kind, to: E.to, x: m.x, y: m.y });
    return;
  }
  const wantBreed = breedReady(g, m, d);
  if (d.lizard && lizardBreed(g, m, d, wantBreed)) return;
  if (d.bug && m.form && bugLay(g, m, d)) return;   // [v2.5] ムシの成虫は幼虫を産む
  if (!d.lizard && !d.bug && wantBreed && (!d.breed.nest || nestOK(g, m.x, m.y, d.nest)) && capOK(g, m.kind)) {
    const body = { iron: Math.floor(m.body.iron / 2), charge: Math.floor(m.body.charge / 2) };
    m.body.iron -= body.iron; m.body.charge -= body.charge;
    const e = makeMonster(g, m.kind, m.x, m.y, body, 'egg');
    e.state = 'egg'; e.stateTicks = d.breed.eggTicks; e.hp = d.breed.eggHp; e.maxHp = d.breed.eggHp;
    g.pending.push(e);
    m.satiety -= d.breed.satietyCost; m.eatenSince = 0;
    ev(g, { type: 'egg', id: e.id, kind: m.kind, x: m.x, y: m.y, nest: !!d.breed.nest });
  }
  // [v2.4] サビ電灯のちらつき光：体に鉄分がたまっていると、となりのひよっこを少しのあいだ動けなくする
  if (d.flicker && m.body.iron >= d.flicker.ironAtLeast && m.flT <= 0) {
    let hit = null;
    for (const it of g.intruders) if (alive(it) && man(it.x, it.y, m.x, m.y) <= 1 && !(it.stunT > 0)) { (hit || (hit = [])).push(it); }
    if (hit) {
      m.flT = d.flicker.cd;
      for (const it of hit) it.stunT = d.flicker.ticks;
      ev(g, { type: 'flicker', id: m.id, x: m.x, y: m.y, hits: hit.map(it => ({ id: it.id, x: it.x, y: it.y })) });
    }
  }
  // [v2.5] ドラゴン（サビゴーレム）：放っておくと少しずつ弱る／火炎（横一列）
  if (d.decayEvery && (m.decayT = (m.decayT || 0) + 1) >= d.decayEvery) {   // [v2.7.8] 初期化もれで減っていなかったのを修正
    m.decayT = 0; m.hp -= 1; m.lastDmgBy = 'natural'; layEggCheck(g, m); if (m.hp <= 0 || m.state !== 'normal') return; }
  if (d.fire) {
    if (m.fireT > 0) m.fireT--;
    if (!(m.fireT > 0)) {   // [v2.14] fireT の初期化もれで火炎が一度も出ていなかったのを修正
      for (const sx of [1, -1]) {
        let hitIt = null; const line = [];
        for (let k = 1; k <= d.fire.range; k++) { const x = m.x + sx * k; if (!passI(g, x, m.y)) break; line.push(x); for (const it of g.intruders) if (alive(it) && it.x === x && it.y === m.y && k >= 2) { hitIt = it; break; } if (hitIt) break; }
        if (!hitIt) continue;
        m.fireT = d.fire.cd; m.dir = sx > 0 ? 1 : 3;
        hitIntruder(g, hitIt, monsterAtkValue(g, m, d) * d.fire.atkMul, m, { magic: true });
        if (d.fire.burnMonsters) for (const o of g.monsters) if (o !== m && o.hp > 0 && o.y === m.y && line.includes(o.x)) hitMonster(g, o, Math.round(monsterAtkValue(g, m, d) * .5), null, { magic: true });   // 目の前のサビも燃える
        ev(g, { type: 'fire', id: m.id, x: hitIt.x, y: hitIt.y, fx: m.x, fy: m.y });
        break;
      }
    }
  }
  if (d.breath) {   // [v2.14] 雷翼ブレス：横一列 range マス先まで、ひよっこを全員つらぬく
    if (m.fireT > 0) m.fireT--;
    if (!(m.fireT > 0)) {
      for (const sx of [m.dir === 3 ? -1 : 1, m.dir === 3 ? 1 : -1]) {
        const hits = []; let end = m.x;
        for (let k = 1; k <= d.breath.range; k++) { const x = m.x + sx * k; if (!passI(g, x, m.y)) break; end = x; for (const it of g.intruders) if (alive(it) && it.x === x && it.y === m.y) hits.push(it); }
        if (!hits.length) continue;
        m.fireT = d.breath.cd; m.dir = sx > 0 ? 1 : 3;
        const a = monsterAtkValue(g, m, d) * d.breath.atkMul;
        ev(g, { type: 'breath', id: m.id, x: m.x, y: m.y, tx: end, ty: m.y });
        for (const it of hits) hitIntruder(g, it, a, m, { magic: true });
        break;
      }
    }
  }
  // 攻撃
  const targets = monsterTargets(g, m, d);
  const engaged = targets.length > 0;
  if (m.atkT > 0) m.atkT -= 1 / slowMul;
  if (engaged && m.atkT <= 0) {
    m.atkT = d.atkCd * g.um[m.kind].cd;
    const opt = { magic: !!d.magic };
    if (d.aoe) {
      for (const it of targets) hitIntruder(g, it, monsterAtkValue(g, m, d), m, opt);
      ev(g, { type: 'aoe', id: m.id, x: m.x, y: m.y });
    } else {
      let t = targets[0];
      for (const it of targets) if (it.hp < t.hp) t = it;
      if (d.missChance && g.rng() < d.missChance) {   // [v2.7] サビ電灯：ときどき1マスずれた所へ撃ってしまう
        const k = Math.floor(g.rng() * 4);
        ev(g, { type: 'attack', from: m.id, to: 0, dmg: 0, x: t.x + DX[k], y: t.y + DY[k], fx: m.x, fy: m.y, kind: m.kind, magic: true, miss: true });
      } else
      hitIntruder(g, t, monsterAtkValue(g, m, d), m, opt);
      // [v2.4] 火花小鬼：MP を減らす
      if (d.drainMp && t.maxMp > 0) {
        const a = Math.min(t.mp, d.drainMp);
        t.mp -= a;
        ev(g, { type: 'drain', id: m.id, to: t.id, amt: a, x: t.x, y: t.y, fx: m.x, fy: m.y });
      }
      if (d.element) {   // [v2.5] 攻撃のたびに体に電力＋、ひよっこのそばの土に電力＋
        const E = d.element, c0 = m.body.charge; m.body.charge = Math.min(g.P.monsterCommon.bodyMax, m.body.charge + E.gainPerHit); g.stats.nutrientIn += m.body.charge - c0;
        let n = 0;
        for (let k = 0; k < 4 && n < E.soilCells; k++) { const x = t.x + DX[(k + 2) & 3], y = t.y + DY[(k + 2) & 3]; if (soilOK(g, x, y)) { const i = y * g.W + x; if (g.charge[i] < g.P.soil.max) { g.charge[i] += E.soilPerHit; g.stats.nutrientIn += E.soilPerHit; n++; } } }
      }
    }
  }
  // 移動
  if (m.moveCd > 0) m.moveCd -= 1 / slowMul;
  if (m.moveCd > 0 || engaged) return;
  let dir = -1, dash = false;
  if (d.aggro > 0 && g.intruders.length) {
    let near = false;
    for (const it of g.intruders) if (alive(it) && man(it.x, it.y, m.x, m.y) <= d.aggro) { near = true; break; }
    if (near) {
      const r = bfsFind(g, m.x, m.y, d.aggro, passM, (i) => { for (const it of g.intruders) if (alive(it) && it.y * g.W + it.x === i) return true; return false; });
      if (r && r.dir >= 0) { dir = r.dir; dash = !!d.dashMul; }
    }
  }
  // [v2.4] サビ犬：卵を産みたいのに巣にいなければ、近くの気に入った場所へ
  if (dir < 0 && wantBreed && d.breed.nest && !nestOK(g, m.x, m.y, d.nest)) {
    const W = g.W;
    const r = bfsFind(g, m.x, m.y, d.nest.search, passM, (i) => (g.nests && g.nests.has(i)) || nestOK(g, i % W, (i / W) | 0, d.nest));
    if (r && r.dir >= 0) dir = r.dir;
  }
  if (dir < 0 && d.eats && m.satiety < (d.eatBelow || C.eatBelow)) {
    const R = C.huntRadius;
    let any = false;
    for (const o of g.monsters) if (o.hp > 0 && isPrey(d, o, m) && man(o.x, o.y, m.x, m.y) <= R) { any = true; break; }
    if (any) {
      const mark = ++g._markS, M = g._mark;
      for (const o of g.monsters) if (o.hp > 0 && isPrey(d, o, m)) M[o.y * g.W + o.x] = mark;
      const r = bfsFind(g, m.x, m.y, R, passM, (i) => M[i] === mark);
      if (r && r.dir >= 0) dir = r.dir;
    }
  }
  if (dir < 0) dir = wanderDir(g, m);
  if (d.horiz && (dir === 0 || dir === 2)) {   // [v2.5] ドラゴンは横にしか動かない：前が行けなければ折り返す
    const f = (m.dir === 1 || m.dir === 3) ? m.dir : 1;
    dir = passM(g, m.x + DX[f], m.y) ? f : passM(g, m.x + DX[(f + 2) & 3], m.y) ? (f + 2) & 3 : -1;
  }
  if (dir >= 0) {
    moveEnt(g, m, dir);
    m.moveCd = monMove(P, m) * slowMul * (dash ? d.dashMul : 1);
    m.mvDur = m.moveCd;
    if (d.lizard && g.rng() < d.lizard.moveLossChance) { m.hp -= 1; if (m.hp <= 0) { m.hp = 0; m.cause = 'wither'; } }   // [v2.5] トカゲは1歩でたまに体力-1
    if (d.moss) { m.hp -= d.moss.moveLoss + (g.rng() < d.moss.moveLoss2Chance ? 1 : 0); if (m.hp <= 0) { if (m.body.iron >= d.moss.budAt.bodyMin) m.hp = 1; else { m.hp = 0; m.cause = 'wither'; } } }   // 養分を持っていれば倒れずにつぼみへ   // [v2.5] 1歩ごとに弱る
  }
}

// [v2.5] 火花小鬼（原作のエレメント）：吸う・吐くを交互に、吸うと回復、体力が多いと分裂
function elementUpdate(g, m, d) {
  if (m.state !== 'normal') return;
  const E = d.element, W = g.W, max = g.P.soil.max, arr = g.charge, idx = m.y * W + m.x;
  if (m.mossIdx !== idx) {
    const nb = []; for (let k = 0; k < 4; k++) { const x = m.x + DX[k], y = m.y + DY[k]; if (soilOK(g, x, y)) nb.push(y * W + x); }
    if (m.body.charge <= E.keep) {
      const c = nb.filter(i => arr[i] >= 1);
      if (c.length) { const i = c[Math.floor(g.rng() * c.length)], t = Math.min(E.absorbMax, arr[i]); arr[i] -= t; m.body.charge += t; m.maxHp = Math.max(m.maxHp, E.hpMax); m.hp = Math.min(E.hpMax, m.hp + E.heal); m.mossIdx = idx; }
    } else {
      const c = nb.filter(i => arr[i] >= 1 && arr[i] < max);
      if (c.length) { const i = c[Math.floor(g.rng() * c.length)], t = Math.min(m.body.charge - E.keep, max - arr[i]); arr[i] += t; m.body.charge -= t; m.mossIdx = idx; }
    }
  }
  if (m.hp >= E.splitHp && capOK(g, m.kind)) {
    const before = m.body.charge;
    m.hp -= E.splitCost; m.body.charge = 1;
    if (2 - before > 0) g.stats.nutrientIn += 2 - before;   // 原作どおり電力の総量が増えることがある
    const c = makeMonster(g, m.kind, m.x, m.y, { iron: 0, charge: 1 }, 'split');
    c.dir = (m.dir + 2) & 3; g.pending.push(c);
    ev(g, { type: 'spawn', id: c.id, kind: c.kind, x: m.x, y: m.y, how: 'split' });
  }
}
// [v2.5] サビ電灯のフェロモン（ちらつき光）
function placePheromone(g, m, F) {
  if (!g.pheros) g.pheros = new Map();
  for (const [i] of g.pheros) { const x = i % g.W, y = (i / g.W) | 0; if (man(x, y, m.x, m.y) < F.spacing) return; }
  m.body.iron -= F.cost;   // 使った鉄分は消える
  g.pheros.set(m.y * g.W + m.x, { hp: F.hp, t: 0 });
  ev(g, { type: 'phero', x: m.x, y: m.y });
}
function pheroTick(g) {
  if (!g.pheros || !g.pheros.size) return;
  const F = g.P.monsters.lamp.pheromone, W = g.W;
  for (const [i, ph] of g.pheros) {
    if (++ph.t >= F.decayEvery) { ph.t = 0; ph.hp--; }
    if (ph.hp <= 0) { g.pheros.delete(i); continue; }
    let eaten = false;
    for (const m of g.monsters) if (m.hp > 0 && m.state === 'normal' && m.y * W + m.x === i) {
      const d = g.P.monsters[m.kind];
      if (d.eatsPhero && m.satiety < g.P.monsterCommon.eatBelow) {   // [v2.7] ボルトワームはフェロモンを食べる
        m.satiety = Math.min(g.P.monsterCommon.satietyMax, m.satiety + 20); eaten = true;
        ev(g, { type: 'eat', id: m.id, prey: 0, kind: m.kind, preyKind: 'phero', x: m.x, y: m.y });
        break;
      }
      ph.hp = F.hp; break;   // サビが上を通ると回復
    }
    if (eaten) { g.pheros.delete(i); continue; }
    for (const it of g.intruders) if (alive(it) && it.y * W + it.x === i && !(it.stunT > 0) && !((it.pheroImm || 0) > g.tick)) {
      it.stunT = F.stunBase + ph.hp; it.pheroImm = g.tick + it.stunT + F.immune;   // 生命力が多いほど長く止まる
      ev(g, { type: 'flicker', id: 0, x: it.x, y: it.y, hits: [{ id: it.id, x: it.x, y: it.y }] });
    }
  }
}
// [v2.5] サビスライム（原作のコケ）の一生。つぼみ・花のときは true を返して、ふつうの行動（攻撃・移動）をしない
function mossUpdate(g, m, d) {
  const M = d.moss, W = g.W, max = g.P.soil.max, arr = g.iron;
  const soilAround = (reach, pred) => {
    const c = [];
    for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
      const x = m.x + dx, y = m.y + dy;
      if ((dx || dy) && soilOK(g, x, y) && pred(arr[y * W + x])) c.push(y * W + x);
    }
    return c;
  };
  if (m.state === 'bud') {
    if (++m.actT >= M.bud.every) {
      m.actT = 0;
      const c = soilAround(M.bud.reach, v => v >= 1 && v <= (M.bud.fromMax || 99));
      if (c.length) { const i = c[Math.floor(g.rng() * c.length)]; arr[i]--; m.body.iron++; m.starveT = 0; m.hp = Math.min(m.maxHp, m.hp + 1); }
      else if (++m.starveT * M.bud.every >= M.bud.starveEvery) { m.starveT = 0; m.hp--; if (m.hp <= 0) { m.hp = 0; m.cause = 'wither'; } }
      if (m.body.iron >= M.bud.flowerAt) {
        m.state = 'flower'; m.hp = M.flower.hp; m.maxHp = M.flower.hpMax || M.flower.hp; m.atkT = 0;
        ev(g, { type: 'bloom', id: m.id, kind: m.kind, x: m.x, y: m.y }); g.stats.blooms = (g.stats.blooms || 0) + 1;
      }
    }
    return true;
  }
  if (m.state === 'flower') {
    // 胞子：ボルトワーム（成虫・幼虫）を優先、次にひよっこ。しびれさせる
    if (m.atkT > 0) m.atkT--;
    if (m.atkT <= 0 && !(M.flower.spores && (m.spores || 0) >= M.flower.spores)) {   // [v3.0] 胞子は spores 発まで
      let t = null;
      for (const o of g.monsters) if (o !== m && o.hp > 0 && o.kind === 'nejimushi' && o.state === 'normal' && man(o.x, o.y, m.x, m.y) <= M.flower.range) { t = o; break; }
      if (t) { const dm = Math.min(M.flower.atk, t.hp - 1); if (dm > 0) hitMonster(g, t, dm, null); t.stun = Math.max(t.stun || 0, M.flower.stun); }   // [v2.7.3] 胞子はムシをしびれさせるだけで倒さない（原作で倒すのは上位種の花だけ）
      else {
        for (const it of g.intruders) if (alive(it) && man(it.x, it.y, m.x, m.y) <= M.flower.range) { t = it; break; }
        if (t) { hitIntruder(g, t, M.flower.atk * g.um[m.kind].atk, m, { magic: true }); t.stunT = Math.max(t.stunT || 0, M.flower.stun); }
      }
      if (t) { m.atkT = M.flower.atkCd; m.spores = (m.spores || 0) + 1; ev(g, { type: 'spore', id: m.id, to: t.id, x: t.x, y: t.y, fx: m.x, fy: m.y }); }
    }
    // 吸うほど弱る。枯れたら、集めた養分に応じて新しいサビスライムを生む
    if (++m.actT >= M.flower.every) {
      m.actT = 0;
      if (m.body.iron < M.flower.maxBody) {
        const c = soilAround(M.flower.reach, v => v >= 1 && v <= (M.flower.fromMax || 99));
        if (c.length) { const i = c[Math.floor(g.rng() * c.length)]; arr[i]--; m.body.iron++; }
      }
      m.hp--;
      if (m.hp <= 0) {
        const n = Math.min(M.flower.spawnMax, Math.floor(m.body.iron / M.flower.perChild));
        let born = 0;
        for (let k = 0; k < n; k++) {
          if (!capOK(g, m.kind)) break;
          const share = Math.floor(m.body.iron / (n - k));
          m.body.iron -= share;
          const c = makeMonster(g, m.kind, m.x, m.y, { iron: share, charge: 0 }, 'bloom');
          c.dir = k % 4; g.pending.push(c); born++;
          ev(g, { type: 'spawn', id: c.id, kind: c.kind, x: m.x, y: m.y, how: 'bloom' });
        }
        m.hp = 0; m.cause = 'wither';
        ev(g, { type: 'wither', id: m.id, kind: m.kind, x: m.x, y: m.y, born });
      }
    }
    return true;
  }
  if (m.state !== 'normal') return false;
  // ふつうのサビスライム：新しいマスに着いたら、吸うか吐く（同じマスでくり返さない）
  const idx = m.y * W + m.x;
  if (m.mossIdx !== idx) {
    if (m.body.iron <= M.keep) {
      const c = soilAround(1, v => v >= 1).filter(i => Math.abs((i % W) - m.x) + Math.abs(((i / W) | 0) - m.y) === 1);
      if (c.length) {
        const i = c[Math.floor(g.rng() * c.length)], t = Math.min(M.absorbMax, arr[i]);
        arr[i] -= t; m.body.iron += t; m.maxHp = Math.max(m.maxHp, M.hpMax); m.hp = Math.min(M.hpMax, m.hp + M.healPerAbsorb); m.mossIdx = idx;
      }
    } else {
      const c = soilAround(1, v => v >= 1 && v < max).filter(i => Math.abs((i % W) - m.x) + Math.abs(((i / W) | 0) - m.y) === 1);
      if (c.length) {
        const i = c[Math.floor(g.rng() * c.length)], t = Math.min(m.body.iron - M.keep, max - arr[i]);
        arr[i] += t; m.body.iron -= t; m.mossIdx = idx;
      }
    }
  }
  // 弱ったら、その場でつぼみに
  if (m.body.iron >= M.budAt.bodyMin && m.hp > 0 && m.hp <= M.budAt.hpMax) {
    m.state = 'bud'; if (M.bud.keepHp === false) { m.hp = M.bud.hp; m.maxHp = M.bud.hp; } else { m.hp = Math.max(1, m.hp); m.maxHp = M.bud.hpMax || M.bud.hp; }   // [v2.7] 体力はそのまま m.actT = 0; m.starveT = 0;
    ev(g, { type: 'bud', id: m.id, kind: m.kind, x: m.x, y: m.y });
    return true;
  }
  return false;
}
// [v2.5] サビ犬（原作のトカゲ）の巣作りと産卵。産卵中は true（ほかの行動をしない）
function lizardBreed(g, m, d, want) {
  const L = d.lizard, W = g.W, idx = m.y * W + m.x;
  if (!g.nests) g.nests = new Set();
  if (m.laying > 0) {
    if (--m.laying <= 0) {
      m.laying = 0; m.layPause = 0;
      if (!capOK(g, m.kind)) return true;
      const body = m.body.charge > 0 ? { iron: Math.min(g.P.monsterCommon.bodyMax, m.body.charge), charge: 0 } : { iron: 0, charge: 1 };
      m.body.iron = Math.max(0, m.body.iron - L.layCost);   // 産卵で使った鉄分は消える
      const e = makeMonster(g, m.kind, m.x, m.y, body, 'egg');
      e.state = 'egg'; e.stateTicks = d.breed.eggTicks; e.hp = d.breed.eggHp; e.maxHp = d.breed.eggHp;
      g.pending.push(e);
      m.hp -= L.layHp; if (m.hp <= 0) { m.hp = 0; m.cause = 'wither'; }   // 体力に関係なく産むので、産んで倒れることもある
      ev(g, { type: 'egg', id: e.id, kind: m.kind, x: m.x, y: m.y, nest: true });
    }
    return true;
  }
  if (!want) return false;
  if (!g.nests.has(idx) && !nestOK(g, m.x, m.y, d.nest)) return false;
  if (!g.nests.has(idx)) {   // 巣を作る（鉄分を使う、消える）
    if (m.body.iron < L.nestCost + L.layCost) return false;
    m.body.iron -= L.nestCost; m.hp -= L.nestHp; g.nests.add(idx); m.nestIdx = idx;
    ev(g, { type: 'nest', id: m.id, x: m.x, y: m.y });
    if (m.hp <= 0) { m.hp = 0; m.cause = 'wither'; return true; }
  }
  if (g.master && g.master.x === m.x && g.master.y === m.y) return false;   // 宝箱のある巣では産まない
  m.nestIdx = idx;
  m.laying = m.layPause > 0 ? m.layPause : L.layTicks;   // 産卵開始（20秒）
  ev(g, { type: 'laying', id: m.id, x: m.x, y: m.y });
  return true;
}
function isPrey(d, o, m) {
  if (d.eatsAll && m) return o !== m && o.kind !== m.kind && o.hp > 0 && o.state !== 'flower';   // [v2.5] ドラゴンはなんでも食べる（同じ種族と花はのぞく）
  if (d.bug && m) {   // [v2.5] ムシ類
    if (o === m) return false;
    if (m.form) {   // 成虫：コケ（芽・つぼみ）を食べ、花と卵は食べない。空腹に耐えられないと幼虫も
      if (o.kind === 'sabigoro' && (o.state === 'normal' || o.state === 'bud' || o.state === 'flower')) return true;   // [v2.7.4] 原作：成虫はコケ・つぼみ・花を食べる（芽は食べない）
      return o.kind === 'nejimushi' && o.state === 'normal' && !o.form && m.satiety < d.bug.starveEatLarva;
    }
    if (o.state === 'egg') return !!(d.eatsEgg && d.eatsEgg[o.kind]);
    return o.kind === 'sabigoro' && (o.state === 'normal' || o.state === 'bud');   // [v2.7.4] 原作：幼虫はコケ・つぼみを食べる（花・芽は食べない）
  }
  if (o.state === 'egg') return !!(d.eatsEgg && d.eatsEgg[o.kind]);
  return (o.state === 'normal' || o.state === 'sprout' || o.state === 'bud') && !!d.eats[o.kind];
}
// [v2.5] 上下左右のうち壁（通路でない）の数
function wallSides(g, x, y) { let n = 0; for (let k = 0; k < 4; k++) if (!passM(g, x + DX[k], y + DY[k])) n++; return n; }
// [v2.5] ムシの成虫が幼虫を産む（親の鉄分は keep を下回らない）
function bugLay(g, m, d) {
  const B = d.bug;
  if (m.body.iron < B.layAt || m.hp < m.maxHp * B.layHpAtLeast || !capOK(g, m.kind)) return false;
  const give = m.body.iron - B.keep;
  const n = Math.max(1, Math.min(B.maxLarvae, Math.floor(give / B.perLarva)));
  let born = 0;
  for (let k = 0; k < n && capOK(g, m.kind); k++) {
    const share = Math.floor(give / n);
    m.body.iron -= share;
    const c = makeMonster(g, m.kind, m.x, m.y, { iron: share, charge: 0 }, 'egg');
    c.dir = (m.dir + 1 + k) & 3; g.pending.push(c); born++;
  }
  if (born) ev(g, { type: 'larva', id: m.id, kind: m.kind, x: m.x, y: m.y, n: born });
  return false;
}
// [v2.4] 卵を産める状態か（巣の場所は別に見る）
function breedReady(g, m, d) {
  const B = d.breed; if (!B) return false;
  if (B.adultOnly && !m.form) return false;
  if (m.satiety < B.satietyAtLeast) return false;
  if (B.chargeAtLeast) return m.body.charge >= B.chargeAtLeast;   // サビ電灯：電力がたまると増える
  if (d.lizard) return m.body.iron >= d.lizard.layCost + (m.nestIdx == null ? d.lizard.nestCost : 0) && m.hp >= m.maxHp * d.lizard.hpAtLeast;   // [v2.5] 養分と体力
  return m.eatenSince >= B.eatenSince && preyOK(g, m.kind, d);
}
// [v2.4] サビ犬の巣：まわり3×3の通路が room マス以上（部屋）か、行き止まり
function nestOK(g, x, y, N) {
  if (!N) return true;
  if (N.w) {   // [v2.5] 2×3（または3×2）以上の通路の空間の中。宝箱が入っていたらだめ
    const mx = g.master ? g.master.x : -9, my = g.master ? g.master.y : -9;
    for (const [w, h] of [[N.w, N.h], [N.h, N.w]]) {
      for (let ox = x - w + 1; ox <= x; ox++) for (let oy = y - h + 1; oy <= y; oy++) {
        let ok = true;
        for (let yy = oy; yy < oy + h && ok; yy++) for (let xx = ox; xx < ox + w; xx++) if (!passM(g, xx, yy) || (xx === mx && yy === my)) { ok = false; break; }
        if (ok) return true;
      }
    }
    return false;
  }
  let open = 0, adj = 0;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (passM(g, x + dx, y + dy)) open++;
  for (let k = 0; k < 4; k++) if (passI(g, x + DX[k], y + DY[k])) adj++;
  return open >= N.room || (N.deadEnd && adj === 1);
}
function wanderDir(g, m) {
  const c = [];
  for (let k = 0; k < 4; k++) if (passM(g, m.x + DX[k], m.y + DY[k])) c.push(k);
  if (!c.length) return -1;
  const S = g.P.monsterCommon.straight;
  if (S && S.on) {
    // [mv] 突き当たりまで直進。突き当たりでは、引き返す以外の向きからランダム
    const fwd = m.dir, back = (fwd + 2) & 3;
    const side = c.filter(k => k !== fwd && k !== back);
    if (c.includes(fwd)) {
      const jt = (g.P.monsters[m.kind].bug && g.P.monsters[m.kind].bug.junctionTurn) || g.P.monsters[m.kind].junctionTurn || S.junctionTurn;   // [v2.5] ムシは分かれ道でランダム
      if (jt > 0 && side.length && g.rng() < jt) return side[Math.floor(g.rng() * side.length)];
      return fwd;
    }
    if (side.length) return side[Math.floor(g.rng() * side.length)];
    return c[0];
  }
  if (c.length > 1 && m.lastIdx >= 0) {
    const f = c.filter(k => (m.y + DY[k]) * g.W + m.x + DX[k] !== m.lastIdx);
    if (f.length) return f[Math.floor(g.rng() * f.length)];
  }
  return c[Math.floor(g.rng() * c.length)];
}
function moveEnt(g, e, dir) {
  e.lastIdx = e.y * g.W + e.x;
  e.px = e.x; e.py = e.y; e.mvTick = g.tick;
  e.x += DX[dir]; e.y += DY[dir]; e.dir = dir;
  g.lastVisit[e.y * g.W + e.x] = g.tick;
}

// ---------------------------------------------------------------- 挑戦者
// [v2.4] lv：ステージのLV（ボスは chars[].lv で固定・成長しない）。HP・MP・攻撃は lvGrow で伸び、防御は defEvery ごとに +1
function intruderStats(P, cid, lv, hpMul, atkMul) {
  const ch = P.chars[cid], cl = P.classes[ch.cls];
  const base = Object.assign({}, cl);
  for (const k in ch) if (k !== 'cls' && k !== 'name' && k !== 'traits') base[k] = ch[k];
  if (base.def != null && ch.pdef == null) base.pdef = base.def;   // 旧データ（def）は物防
  const isBoss = ch.cls === 'boss';
  const L = isBoss ? (ch.lv || 1) : Math.max(1, lv || 1), k = isBoss ? 0 : L - 1, G = P.intruderCommon.lvGrow || { hp: 0, mp: 0, atk: 0, defEvery: 0 };
  const dAdd = G.defEvery ? Math.floor(k / G.defEvery) * (G.defAdd || 1) : 0;
  return { base, isBoss, lv: L,
    hp: Math.max(1, Math.round(base.hp * (1 + G.hp * k) * (hpMul || 1))),
    mp: Math.round((base.mp || 0) * (1 + G.mp * k)),
    atk: base.atk * (1 + G.atk * k) * (atkMul == null ? 1 : atkMul),
    pdef: (base.pdef || 0) + dAdd, mdef: (base.mdef || 0) + dAdd, spd: Math.round(60 / base.moveTicks) };
}
// [v2.5] 同じキャラが同時に塔の中にいるときは、同じ職業の別のキャラに入れかえる（ボスは入れかえない）。
// 倒されて帰ったキャラが後のウェーブでまた来る（リベンジ）のはOK。候補は無限の試練の職業別リスト。
function noDupUnit(g, cid) {
  const P = g.P, ch = P.chars[cid];
  if (!ch || ch.cls === 'boss') return cid;
  const here = new Set();
  for (const o of g.intruders) if (alive(o)) here.add(o.cid);
  for (const o of g.pending) if (o.isIntruder) here.add(o.cid);
  if (!here.has(cid)) return cid;
  const pool = ((P.endless && P.endless.pool && P.endless.pool[ch.cls]) || []).filter(c => P.chars[c] && !here.has(c));
  if (!pool.length) return cid;
  return pool[Math.floor(g.rng() * pool.length)];
}

function makeIntruder(g, cid, hpMul, atkMul, lv) {
  const P = g.P, ch = P.chars[cid];
  const S = intruderStats(P, cid, lv, hpMul, atkMul), base = S.base, isBoss = S.isBoss;
  const e = g.ent;
  const it = {
    id: g.nextId++, isIntruder: true, cid, cls: ch.cls, name: ch.name, isBoss, lv: S.lv,
    x: e.x, y: e.y, px: e.x, py: e.y - 1, mvTick: g.tick, mvDur: base.moveTicks, dir: 2,
    hp: S.hp, maxHp: S.hp, mp: S.mp, maxMp: S.mp,
    atk: S.atk, atkCd: base.atkCd, range: base.range || 1, moveTicks: base.moveTicks, pdef: S.pdef, mdef: S.mdef,
    aoe: base.aoe || 0, heal: base.heal || 0, healCd: base.healCd || 0, healRange: base.healRange || 0,
    magic: !!base.magic, spellMp: base.spellMp || 0, weakMul: base.weakMul || 0.4,
    skill: (P.techs[cid] && base.skill && (base.skill.id === 'spin' || base.skill.id === 'bolt')) ? null : (base.skill || null), skillCd: 0, guardT: 0, stunT: 0, mpT: 0,
    tech: P.techs[cid] ? techAt(P.techs[cid], S.lv) : null, techCd: P.techs[cid] ? Math.round(P.techs[cid].cd / 2) : 0, robe: 0, thornT: 0, traps: null,
    vision: base.vision || P.intruderCommon.vision,
    traits: ch.traits || {}, ts: {}, growBonus: 0,
    state: ch.cls === 'priest' ? 'follow' : 'explore',
    stamina: (isBoss || base.noTire) ? -1 : P.intruderCommon.stamina,
    moveCd: base.moveTicks, atkT: 0, healT: base.healCd || 0, grabT: 0, timers: {},
    visits: new Uint8Array(g.N), lastIdx: -1,
    steps: 0, holdT: 0, callT: 0, saw: false, numb: 0, numbMul: 1,
  };
  it.visits[e.y * g.W + e.x] = 1;
  if (it.traits.knowsMaster) { it.state = 'chase'; it.saw = true; }
  return it;
}

function endlessGenerate(g) {
  // 必要に応じて次のウェーブをキューに積む
  const E = g.P.endless, rng = g.rng;
  const invT = g.tick - g.invasionStart;
  while (g.endlessNextAt <= invT + 1) {
    const n = ++g.endlessWave;
    const found = n > 1 ? endlessNewVeins(g, n) : 0;
    if (n > 1) { g.digPower += E.digPerWave; ev(g, { type: 'wave', n, bonus: E.digPerWave, veins: found }); }
    else ev(g, { type: 'wave', n, bonus: 0, veins: 0 });
    const cnt = Math.min(E.countMax, E.countBase + Math.floor(n / 2) * E.countPer2Waves);
    const cw = E.classWeights(n), cls = Object.keys(cw), ws = cls.map(c => cw[c]);
    const hpMul = 1 + E.hpMulPerWave * n, atkMul = 1 + E.atkMulPerWave * n, lv = Math.min(E.lvMax || 1, 1 + Math.floor((n - 1) / (E.lvEvery || 99)));
    const at0 = g.endlessNextAt;
    let k = 0;
    for (; k < cnt; k++) {
      const c = cls[wpick(rng, ws)], pool = E.pool[c];
      g.waveQueue.push({ at: at0 + k * g.P.entryInterval, unit: pool[Math.floor(rng() * pool.length)], wave: n, hpMul, atkMul, lv });
    }
    if (n % E.bossEvery === 0) {
      const b = E.bossOrder[(n / E.bossEvery - 1) % E.bossOrder.length];
      // [r2] ボスウェーブでは匠スキルが1回分もどる（最大 skillMax 回）
      if (E.skillPerBoss && g.skillLeft < E.skillMax) {
        g.skillLeft = Math.min(E.skillMax, g.skillLeft + E.skillPerBoss);
        // [v2.1] スキルがもどるたびに、試練の担当が次の初代マイスターに交代する
        const O = g.P.founderOrder, k = O.indexOf(g.founder);
        g.founder = O[(k + 1) % O.length];
        ev(g, { type: 'skillback', n, founder: g.founder });
      }
      g.waveQueue.push({ at: at0 + k * g.P.entryInterval, unit: b, wave: n, hpMul: hpMul * (E.bossHpScale || 1), atkMul, lv });
    }
    g.endlessNextAt += E.interval * 10;
  }
}

// [r2] 無限工房：通路からの土の距離（通路に接する土=1）。gridVersion ごとにキャッシュ
function soilDepthMap(g) {
  if (g._sdVer === g.gridVersion && g._sd) return g._sd;
  const d = g._sd || (g._sd = new Int16Array(g.N));
  d.fill(-1);
  const q = [];
  for (let i = 0; i < g.N; i++) if (g.cells[i] === T.DUG || g.cells[i] === T.ENTRANCE) { d[i] = 0; q.push(i); }
  for (let h = 0; h < q.length; h++) {
    const c = q[h], cx = c % g.W, cy = (c / g.W) | 0;
    for (let k = 0; k < 4; k++) {
      const nx = cx + DX[k], ny = cy + DY[k];
      if (!inb(g, nx, ny)) continue;
      const ni = ny * g.W + nx, t = g.cells[ni];
      if (d[ni] >= 0 || (t !== T.SOIL && t !== T.ROCK)) continue;
      d[ni] = d[c] + 1; q.push(ni);
    }
  }
  g._sdVer = g.gridVersion;
  return d;
}
// ウェーブ開始時に新しい鉱脈が見つかる（まだ掘っていない土。ウェーブが進むほど深い層に出やすい）
//  [v2] 大マップでは「通路から掘って届く範囲」（soil.stageVeinReach、最低 minDistFromTunnel）に出す
function endlessNewVeins(g, n) {
  const E = g.P.endless, V = E.newVeins;
  if (!V) return 0;
  const R = g.P.soil.stageVeinReach || [2, 9];
  const deep = Math.min(0.3, Math.floor(n / 3) * 0.05);   // 深い層へ（行の割合）
  return stageVeins(g, { iron: V.iron, charge: V.charge, mix: V.mixEvery && n % V.mixEvery === 0 ? 1 : 0, deep }, g.rng, true,
    [Math.max(R[0], V.minDistFromTunnel), R[1]], true);
}
// 侵入中、少しずつ土に養分がわき戻る（浅い所は鉄、深い所は電力）
//  [v2] 大マップでは通路から maxDistFromTunnel 以内の土だけ（遠すぎる所にわいても使えないので）
function endlessSpring(g) {
  const SP = g.P.endless.spring; if (!SP) return;
  const invT = g.tick - g.invasionStart;
  if (invT <= 0 || invT % SP.every !== 0) return;
  const sd = soilDepthMap(g), W = g.W, rng = g.rng, max = g.P.soil.max, maxD = SP.maxDistFromTunnel || 99;
  if (g._spVer !== g.gridVersion) {
    g._spVer = g.gridVersion; g._sp = [];
    for (let i = 0; i < g.N; i++) if (g.cells[i] === T.SOIL && sd[i] >= SP.minDistFromTunnel && sd[i] <= maxD) g._sp.push(i);
  }
  const L = g._sp;
  for (let k = 0; k < 30 && L.length; k++) {
    const i = L[Math.floor(rng() * L.length)], y = (i / W) | 0;
    const deepP = depthOf(g, y);              // 0(浅い)〜1(深い)
    // 多いほうの養分を増やす（同じなら 深い所は電力・浅い所は鉄）→ 混ざらずに育つ
    const arr = g.iron[i] > g.charge[i] ? g.iron : g.charge[i] > g.iron[i] ? g.charge : (rng() < deepP ? g.charge : g.iron);
    if (arr[i] >= max) continue;
    const a = Math.min(SP.amount, max - arr[i]);
    arr[i] += a; g.stats.nutrientIn += a;
    return;
  }
}

// 使われていない行き止まりの通路が土にもどる（掘れる土が尽きないように）
function endlessRefill(g) {
  const RF = g.P.endless.refill; if (!RF) return;
  const invT = g.tick - g.invasionStart;
  if (invT <= 0 || invT % RF.every !== 0) return;
  const W = g.W, ma = g.master, occ = g._mark, mk = ++g._markS;
  for (const m of g.monsters) occ[m.y * W + m.x] = mk;
  for (const m of g.pending) occ[m.y * W + m.x] = mk;
  for (const it of g.intruders) occ[it.y * W + it.x] = mk;
  occ[ma.y * W + ma.x] = mk; occ[ma.homeY * W + ma.homeX] = mk;
  let best = -1, bv = 1e9;
  for (let y = RF.minRow; y < g.H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x;
    if (g.cells[i] !== T.DUG || occ[i] === mk) continue;
    if (g.tick - g.lastVisit[i] < RF.idleTicks) continue;
    let n = 0;
    for (let k = 0; k < 4; k++) if (passI(g, x + DX[k], y + DY[k])) n++;
    if (n !== 1) continue;
    // 匠のとなりは埋めない（匠の家が行き止まりの奥にあるとき、その手前を残す）
    if (man(x, y, ma.homeX, ma.homeY) <= 1) continue;
    const v = g.lastVisit[i] * 4 + ((g.dotSeed[i] >>> 3) & 3);   // いちばん長く使われていない所から
    if (v < bv) { bv = v; best = i; }
  }
  if (best < 0) return;
  const x = best % W, y = (best / W) | 0;
  g.cells[best] = T.SOIL;
  const deepP = depthOf(g, y);
  const v = rint(g.rng, RF.nutrient[0], RF.nutrient[1]);
  if (g.rng() < deepP) g.charge[best] = v; else g.iron[best] = v;
  g.stats.nutrientIn += v; g.stats.refills = (g.stats.refills || 0) + 1;
  g.gridVersion++;
  ev(g, { type: 'refill', x, y });
}

function seesMaster(g, it) {
  const ma = g.master;
  if (ma.state === 'carried' || ma.state === 'grabbed') return false;
  if (man(it.x, it.y, ma.x, ma.y) <= 1) return true;
  if (it.x !== ma.x && it.y !== ma.y) return false;
  return inLine(g, it.x, it.y, ma.x, ma.y, it.vision, passI);
}

function monstersInRangeOf(g, it) {
  const out = [];
  const r = rangeOf(it);
  for (const m of g.monsters) if (m.hp > 0 && inRange(g, it.x, it.y, m.x, m.y, r, passI)) out.push(m);
  return out;
}

function exploreDir(g, it) {
  const S = g.P.intruderCommon.straight;
  if (S && S.on) return straightDir(g, it, S);
  const c = [];
  let minV = 1e9;
  for (let k = 0; k < 4; k++) {
    const nx = it.x + DX[k], ny = it.y + DY[k];
    if (!passI(g, nx, ny)) continue;
    const v = it.visits[ny * g.W + nx];
    if (v < minV) { minV = v; c.length = 0; c.push(k); } else if (v === minV) c.push(k);
  }
  if (!c.length) return -1;
  if (it.traits.fickle) {
    const all = [];
    for (let k = 0; k < 4; k++) if (passI(g, it.x + DX[k], it.y + DY[k])) all.push(k);
    return all[Math.floor(g.rng() * all.length)];
  }
  if (c.length === 1) return c[0];
  if (c.includes(2)) return 2;
  if (c.includes(it.dir)) return it.dir;
  return c[Math.floor(g.rng() * c.length)];
}

// [mv] 探索：突き当たりまで直進。突き当たりでは訪問の少ない向きへ（引き返すのは他に道が無いときだけ）
function straightDir(g, it, S, rng) {
  rng = rng || g.rng;
  const W = g.W, fwd = it.dir, back = (fwd + 2) & 3;
  const open = [];
  for (let k = 0; k < 4; k++) if (passI(g, it.x + DX[k], it.y + DY[k])) open.push(k);
  if (!open.length) return -1;
  const vis = (k) => it.visits[(it.y + DY[k]) * W + it.x + DX[k]];
  const side = open.filter(k => k !== fwd && k !== back);
  const pickMin = (ks) => {
    let minV = 1e9, c = [];
    for (const k of ks) { const v = vis(k); if (v < minV) { minV = v; c = [k]; } else if (v === minV) c.push(k); }
    return c.length === 1 ? c[0] : c[Math.floor(rng() * c.length)];
  };
  if (open.includes(fwd)) {
    // 気まぐれ（fickle）：分かれ道では向きを完全ランダムに選ぶ
    if (it.traits.fickle && side.length) { const all = open.filter(k => k !== back); return all[Math.floor(rng() * all.length)]; }
    // もう通った道を進むところで、横にそれより訪問の少ない道があれば曲がる（未訪問の枝を見に行く・広間で往復し続けない）
    if (S.revisitTurn > 0 && side.length && vis(fwd) >= S.revisitTurn) {
      const fv = vis(fwd), less = side.filter(k => vis(k) < fv);
      if (less.length) return pickMin(less);
    }
    return fwd;
  }
  if (side.length) return pickMin(side);
  return back;
}

// [mv] 探索の下見（AI・UI用）：今の通路で、探索中の挑戦者（いきもの・匠は無視）が入口から歩く道すじを返す。
//      g.rng は使わない（ゲームの乱数を消費しない）。戻り値：歩いたセル番号の配列（入口を含む）
//      from を渡すと、その挑戦者の今の位置・向き・訪問記録から先を予測する（コピーを使うので本人は変わらない）
function simulateExplore(g, maxSteps, seed, from) {
  const S = g.P.intruderCommon.straight || { on: false };
  const e = g.ent, rng = mulberry32(seed || 1);
  const it = from ? { x: from.x, y: from.y, dir: from.dir, traits: {}, visits: Uint8Array.from(from.visits) }
                  : { x: e.x, y: e.y, dir: 2, traits: {}, visits: new Uint8Array(g.N) };
  if (!from) it.visits[e.y * g.W + e.x] = 1;
  const path = [it.y * g.W + it.x];
  for (let n = 0; n < (maxSteps || 300); n++) {
    let dir;
    if (S.on) dir = straightDir(g, it, S, rng);
    else { const sv = g.rng; g.rng = rng; dir = exploreDir(g, it); g.rng = sv; }
    if (dir < 0) break;
    it.x += DX[dir]; it.y += DY[dir]; it.dir = dir;
    const vi = it.y * g.W + it.x;
    if (it.visits[vi] < 250) it.visits[vi]++;
    path.push(vi);
  }
  return path;
}

function decideIntruderDir(g, it) {
  const W = g.W, ma = g.master;
  if (it.state === 'retreat' || it.state === 'carry') {
    const e = g.ent;
    return stepByMap(g, it.x, it.y, distMap(g, e.y * W + e.x, 'i'), passI);
  }
  if (it.state === 'chase') {
    if (ma.x === it.x && ma.y === it.y) return -1;
    return stepByMap(g, it.x, it.y, distMap(g, ma.y * W + ma.x, 'i'), passI);
  }
  if (it.state === 'follow') {
    let any = false;
    for (const o of g.intruders) if (o !== it && alive(o) && o.cls !== 'priest' && o.state !== 'retreat') { any = true; break; }
    if (any) {
      const mark = ++g._markS, M = g._mark;
      for (const o of g.intruders) if (o !== it && alive(o) && o.cls !== 'priest' && o.state !== 'retreat') M[o.y * W + o.x] = mark;
      const r = bfsFind(g, it.x, it.y, 60, passI, (i) => M[i] === mark);
      if (r) { if (r.dist <= 1) return -1; return r.dir; }
    }
    // 追う相手がいない → 探索
  }
  return exploreDir(g, it);
}

function intruderUpdate(g, it) {
  const P = g.P, IC = P.intruderCommon, ma = g.master, tr = it.traits;
  // 1. ステータス
  if (it.stamina > 0) {
    it.stamina--;
    if (it.stamina <= 0 && it.state !== 'carry' && it.state !== 'grab') { it.state = 'retreat'; ev(g, { type: 'tired', id: it.id, x: it.x, y: it.y }); }
  }
  if (it.atkT > 0) it.atkT--;
  if (it.moveCd > 0) it.moveCd--;
  if (it.numb > 0) it.numb--;
  // [v2.4] MP の回復・スキルの待ち時間・守りの構え
  const MR = IC.mpRegen;
  if (MR && it.maxMp > 0 && it.mp < it.maxMp && ++it.mpT >= MR.every) { it.mpT = 0; it.mp = Math.min(it.maxMp, it.mp + MR.amt); }
  // [v2.8.3] 復活の詠唱（回復役）：倒れた仲間がいて MP が足りれば、まわりにサビがいない所で立ち止まって詠唱。攻撃されたら最初からやりなおし
  const RV = P.classes[it.cls] && P.classes[it.cls].revive;
  if (RV && g.fallen && g.fallen.length && it.state !== 'carry' && it.state !== 'grab' && !(it.stunT > 0)) {
    if (it.chantT > 0) {
      if (it.hp < (it.chantHp || it.hp)) { it.chantT = 0; ev(g, { type: 'chantbreak', id: it.id, x: it.x, y: it.y }); }   // 攻撃されたら詠唱は中断（安全になったら最初から）
      else if (--it.chantT <= 0) {
        const f = g.fallen.shift();
        const r = makeIntruder(g, f.cid, 1, 1, f.lv);
        Object.assign(r, { lv: f.lv, maxHp: f.maxHp, hp: Math.max(1, Math.round(f.maxHp * RV.hp)), maxMp: f.maxMp, mp: f.maxMp, atk: f.atk, pdef: f.pdef, mdef: f.mdef, title: f.title, line: f.line, wave: f.wave });
        r.x = r.px = it.x; r.y = r.py = it.y; r.mvTick = g.tick; r.visits[it.y * g.W + it.x] = 1;
        g.pending.push(r); it.mp -= RV.mp;
        ev(g, { type: 'revive', id: r.id, by: it.id, cid: r.cid, name: r.name, x: it.x, y: it.y });
      }
      if (it.chantT > 0) { it.chantHp = it.hp; return; }   // 詠唱中は動かない・攻撃しない
    }
    if (it.mp >= RV.mp) {
      let near = false;
      for (const m of g.monsters) if (m.hp > 0 && man(m.x, m.y, it.x, it.y) <= RV.safe) { near = true; break; }
      if (!near) { it.chantT = RV.ticks; it.chantHp = it.hp; ev(g, { type: 'chant', id: it.id, name: it.name, cid: it.cid, x: it.x, y: it.y }); return; }
    }
  } else it.chantT = 0;
  if (it.skillCd > 0) it.skillCd--;
  if (it.techCd > 0) it.techCd--; if (it.thornT > 0) it.thornT--;
  if (it.guardT > 0) it.guardT--;
  // [r2] call の効果切れ：自分で匠を見ていなければ探索にもどる
  if (it.callT > 0 && --it.callT <= 0 && !it.saw && it.state === 'chase') it.state = it.cls === 'priest' ? 'follow' : 'explore';
  // 僧侶の回復
  const healMp = it.skill && it.skill.id === 'heal' ? it.skill.mp : 0;
  if (it.heal > 0 && it.mp >= healMp && !(it.stunT > 0)) {
    if (--it.healT <= 0) {
      let best = null, br = 1;
      for (const o of g.intruders) {
        if (!alive(o) || man(o.x, o.y, it.x, it.y) > it.healRange) continue;
        const r = o.hp / o.maxHp; if (r < br) { br = r; best = o; }
      }
      if (best) {
        const amt = Math.min(it.heal, best.maxHp - best.hp);
        best.hp += amt; it.healT = it.healCd; it.mp -= healMp;
        ev(g, { type: 'heal', from: it.id, to: best.id, amt, x: best.x, y: best.y });
      } else it.healT = 0;
    }
  }
  // ボス・特技タイマー
  if (tr.thunder) {
    it.timers.thunder = (it.timers.thunder || 0) + 1;
    if (it.timers.thunder >= tr.thunder.every && it.mp >= (tr.thunder.mp || 0)) {
      const tg = g.monsters.filter(m => m.hp > 0 && man(m.x, m.y, it.x, it.y) <= tr.thunder.radius);
      if (tg.length) {
        it.timers.thunder = 0; it.mp -= tr.thunder.mp || 0;
        ev(g, { type: 'thunder', id: it.id, x: it.x, y: it.y, r: tr.thunder.radius });
        for (const m of tg) hitMonster(g, m, tr.thunder.dmg, it, { thunder: true });
      }
    }
  }
  if (tr.droneStrike) {
    it.timers.drone = (it.timers.drone || 0) + 1;
    if (it.timers.drone >= tr.droneStrike.every && it.mp >= (tr.droneStrike.mp || 0)) {
      let best = null;
      for (const m of g.monsters) if (m.hp > 0 && man(m.x, m.y, it.x, it.y) <= tr.droneStrike.radius && (!best || m.maxHp > best.maxHp)) best = m;
      if (best) {
        it.timers.drone = 0; it.mp -= tr.droneStrike.mp || 0;
        ev(g, { type: 'drone', id: it.id, x: best.x, y: best.y, fx: it.x, fy: it.y });
        hitMonster(g, best, tr.droneStrike.dmg, it, { drone: true });
      }
    }
  }
  if (tr.invert) {
    it.timers.invert = (it.timers.invert || 0) + 1;
    if (it.timers.invert >= tr.invert.every) {
      it.timers.invert = 0;
      for (const m of g.monsters) if (m.hp > 0 && man(m.x, m.y, it.x, it.y) <= tr.invert.radius) m.satiety = 0;
      ev(g, { type: 'invert', id: it.id, x: it.x, y: it.y, r: tr.invert.radius });
    }
  }
  if (tr.regen) {
    it.timers.regen = (it.timers.regen || 0) + 1;
    if (it.timers.regen >= tr.regen.every) {
      it.timers.regen = 0;
      if (it.hp < it.maxHp) { const a = Math.min(tr.regen.hp, it.maxHp - it.hp); it.hp += a; ev(g, { type: 'heal', from: it.id, to: it.id, amt: a, x: it.x, y: it.y }); }
    }
  }
  // つかみ中
  if (it.state === 'grab') {
    if (--it.grabT <= 0) {
      it.state = 'carry'; ma.state = 'carried';
      ev(g, { type: 'carry', id: it.id, x: it.x, y: it.y });
    }
    return;
  }
  // [v2.4] ちらつき光でしびれて動けない（攻撃も移動もしない）
  if (it.stunT > 0) { it.stunT--; return; }
  // [v2.4] 斥候の気配さがし：しばらく歩いたら、少しのあいだ宝箱の方向へまっすぐ
  const SK = it.skill;
  if (SK && SK.id === 'sense' && it.state === 'explore' && it.steps >= SK.afterSteps && it.skillCd <= 0 && it.mp >= SK.mp && ma.state !== 'carried' && ma.state !== 'grabbed') {
    it.mp -= SK.mp; it.skillCd = SK.cd; it.state = 'chase'; it.callT = Math.max(it.callT, SK.ticks);
    ev(g, { type: 'sense', id: it.id, x: it.x, y: it.y, tx: ma.x, ty: ma.y });
  }
  if (it.tech && it.state !== 'carry') intruderTech(g, it);   // [v2.16] 技
  // 2. 交戦
  let nextDir = null, marching = false;
  if (it.state !== 'carry') {
    const ms = monstersInRangeOf(g, it);
    // [v2.4] 重装の守りの構え（サビと戦い始めたら）
    if (ms.length && SK && SK.id === 'guard' && it.guardT <= 0 && it.skillCd <= 0 && it.mp >= SK.mp) {
      it.mp -= SK.mp; it.skillCd = SK.cd; it.guardT = SK.ticks;
      ev(g, { type: 'guard', id: it.id, x: it.x, y: it.y });
    }
    if (ms.length) {
      let fight = true;
      if (it.cls === 'scout') {
        nextDir = decideIntruderDir(g, it);
        let cnt = 0;
        const nx = nextDir >= 0 ? it.x + DX[nextDir] : it.x, ny = nextDir >= 0 ? it.y + DY[nextDir] : it.y;
        for (const m of g.monsters) if (m.hp > 0 && ((m.x === it.x && m.y === it.y) || (nextDir >= 0 && m.x === nx && m.y === ny))) cnt++;
        fight = cnt >= IC.scoutBlockCount;
      }
      if (fight) {
        if (it.atkT <= 0) {
          let t = ms[0];
          for (const m of ms) if (m.hp < t.hp) t = m;
          it.atkT = it.atkCd;
          if (!intruderSkill(g, it, ms)) intruderHitMonster(g, it, t, 1);
        }
        // [r2] ボスは holdTicks 立ち止まったら、攻撃しながら前進する
        const BM = IC.bossMarch;
        if (it.isBoss && BM && ++it.holdT >= BM.holdTicks) { marching = true; }
        else {
          // 移動しない（ただし匠の発見は行う）
          if (it.state !== 'retreat' && (it.state === 'explore' || it.state === 'follow') && seesMaster(g, it)) becomeChase(g, it);
          return;
        }
      } else it.holdT = 0;
    } else it.holdT = 0;
  }
  // 3. 匠の発見
  if (it.isBoss && it.state === 'explore' && IC.bossLostSteps && it.steps >= IC.bossLostSteps) becomeChase(g, it);
  if ((it.state === 'explore' || it.state === 'follow') && seesMaster(g, it)) {
    if (it.state === 'explore' || !hasFollowTarget(g, it)) becomeChase(g, it);
  }
  // 5. つかむ（移動前にも判定：匠が歩いてきた場合）
  if (tryGrab(g, it)) return;
  // 4. 移動
  if (it.moveCd > 0) return;
  let mul = 1;
  if (it.numb > 0) mul *= it.numbMul || 1;   // [pr] サビ電灯の落雷でしびれ中
  if (g.skillTicks > 0) { const sk = g.P.founders[g.skillKind]; if (sk && sk.slowMul) mul *= sk.slowMul; }   // [v2.1] クーラの水たまり
  if (it.state === 'carry') mul *= it.isBoss ? IC.bossCarryMul : IC.carryMul;
  if (marching) mul *= IC.bossMarch.moveMul;
  const dir = nextDir != null ? nextDir : decideIntruderDir(g, it);
  if (dir >= 0) {
    moveEnt(g, it, dir);
    it.steps++;
    if (marching) it.holdT = IC.bossMarch.holdAfterMove != null ? IC.bossMarch.holdTicks - IC.bossMarch.holdAfterMove : 0;   // 1マス進んだら、また holdAfterMove のあいだは立ち止まって戦う（押し進む）
    const vi = it.y * g.W + it.x;
    if (it.visits[vi] < 250) it.visits[vi]++;
    it.moveCd = Math.round(it.moveTicks * mul);
    it.mvDur = it.moveCd;
    if (it.state === 'carry') { ma.px = ma.x; ma.py = ma.y; ma.x = it.x; ma.y = it.y; ma.mvTick = g.tick; ma.mvDur = it.moveCd; }
  }
  // 入口到達
  const e = g.ent;
  if (it.x === e.x && it.y === e.y) {
    if (it.state === 'carry') {
      g.status = 'lost'; g.stats.lossBy = it.cid;
      ev(g, { type: 'lost', id: it.id, cid: it.cid });
      return;
    }
    if (it.state === 'retreat') {
      it.gone = true; it.left = true;
      g.stats.retreats++;
      ev(g, { type: 'leave', id: it.id, cid: it.cid, x: it.x, y: it.y });
      return;
    }
  }
  tryGrab(g, it);
}
function hasFollowTarget(g, it) {
  for (const o of g.intruders) if (o !== it && alive(o) && o.cls !== 'priest' && o.state !== 'retreat') return true;
  return false;
}
function becomeChase(g, it) {
  it.state = 'chase'; it.saw = true;
  ev(g, { type: 'spot', id: it.id, x: it.x, y: it.y });
  // [r2] call：1人1回。通路距離 range 以内にいる仲間（いま工房の中にいる者だけ）に、ticks のあいだ匠の位置を伝える
  const cl = it.traits.call;
  if (cl && !it.ts.called) {
    it.ts.called = true; g.called = true;
    const d = distMap(g, it.y * g.W + it.x, 'i');
    const told = [];
    for (const o of g.intruders) {
      if (o === it || !alive(o) || (o.state !== 'explore' && o.state !== 'follow' && !(o.state === 'chase' && o.callT > 0))) continue;
      const od = d[o.y * g.W + o.x];
      if (od < 0 || od > cl.range) continue;
      o.state = 'chase'; o.callT = Math.max(o.callT, cl.ticks); told.push(o.id);
    }
    ev(g, { type: 'call', id: it.id, x: it.x, y: it.y, r: cl.range, told });
  }
}
function tryGrab(g, it) {
  const ma = g.master;
  if (it.state !== 'chase') return false;
  if (it.x !== ma.x || it.y !== ma.y) return false;
  if (ma.state !== 'idle' && ma.state !== 'walk' && ma.state !== 'dropped') return false;
  if (ma.grabber) return false;
  it.state = 'grab'; it.grabT = g.P.intruderCommon.grabTicks;
  ma.state = 'grabbed'; ma.grabber = it.id;
  g.stats.grabbed = true; g.stats.grabCount++;
  ev(g, { type: 'grab', id: it.id, cid: it.cid, x: it.x, y: it.y });
  return true;
}

// ---------------------------------------------------------------- 匠
// [v2.1] 宝箱は自分では歩かない。運ばれている途中で落ちたら、その場に置かれたまま（そこが新しい置き場所）
function masterUpdate(g) {
  const ma = g.master;
  if (ma.state === 'grabbed' || ma.state === 'carried') return;
  if (ma.state === 'dropped') {
    if (--ma.stun > 0) return;
    ma.state = 'idle'; ma.homeX = ma.x; ma.homeY = ma.y;
  } else if (ma.state === 'walk') { ma.state = 'idle'; ma.homeX = ma.x; ma.homeY = ma.y; }
}

// [v2.1] 宝箱を置き直す（初代マイスターが置き直す）。準備中か、ウェーブの合間（塔の中にひよっこがいない）だけ。すぐその場所へ
//   opts は旧仕様の名残（teleport 指定は無視。いつも瞬間移動）
function moveMaster(g, x, y, opts) {
  const ma = g.master;
  if (g.status !== 'prep' && g.status !== 'invasion') return { ok: false, reason: 'not-playing' };
  if (!passM(g, x, y)) return { ok: false, reason: 'not-dug' };
  if (ma.state === 'grabbed' || ma.state === 'carried') return { ok: false, reason: 'grabbed' };
  if (!canTeleportMaster(g)) return { ok: false, reason: 'busy' };
  ma.homeX = x; ma.homeY = y;
  ma.px = x; ma.py = y; ma.x = x; ma.y = y; ma.state = 'idle'; ma.mvTick = g.tick;
  ev(g, { type: 'home', x, y });
  return { ok: true, teleport: true };
}
function canTeleportMaster(g) {
  const ma = g.master;
  if (g.status === 'prep') return true;
  return g.status === 'invasion' && g.intruders.length === 0 && !g.pending.some(e => e.isIntruder) && (ma.state === 'idle' || ma.state === 'walk' || ma.state === 'dropped');
}
// [v2] 匠の位置の確認（UI・AI用）
//   入口から匠の家までの通路の距離（挑戦者の歩く道。届かなければ -1）
function masterEntDist(g) {
  const ma = g.master, d = distMap(g, g.ent.y * g.W + g.ent.x, 'i');
  return d[ma.homeY * g.W + ma.homeX];
}
//   次の1tickで準備が終わって侵入が始まるか
function prepOf(g) { return g.prepT || g.P.prepTicks; }   // [v2.8] ステージごとの準備時間（原作の「出現までの時間」）
function prepEndsNext(g) { return g.status === 'prep' && !(g.stageDef && g.stageDef.goal) && g.tick + 1 >= prepOf(g); }   // [v2.11.4] 目標つきチャレンジは侵入しない（宝箱の確認を出さない＝止まらない）
//   次に入ってくる挑戦者（{ wave, inTicks }、いなければ null）。無限工房は次のウェーブ
function nextEntry(g) {
  if (g.status === 'prep') return { wave: 1, inTicks: prepOf(g) - g.tick };
  if (g.status !== 'invasion') return null;
  const invT = g.tick - g.invasionStart;
  if (g.endless) return { wave: g.endlessWave + 1, inTicks: g.endlessNextAt - invT };
  if (!g.waveQueue.length) return null;
  return { wave: g.waveQueue[0].wave, inTicks: g.waveQueue[0].at - invT };
}

function startInvasion(g) {
  if (g.status !== 'prep' || (g.stageDef && g.stageDef.goal)) return { ok: false };
  g.status = 'invasion'; g.lastDig = null;
  g.invasionStart = g.tick;
  g.stats.popAtInv = countAll(g);
  if (g.endless) endlessGenerate(g);
  ev(g, { type: 'invasion' });
  return { ok: true };
}

// [v2.1] 試練の担当（g.founder）のスキルを使う（1ステージ1回）
function useSkill(g) {
  if (g.status !== 'invasion' || g.skillLeft <= 0) return { ok: false };
  const id = g.founder, sk = g.P.founders[id];
  if (!sk) return { ok: false };
  g.skillLeft--; g.skillKind = id; g.skillTicks = sk.ticks || 0;
  if (sk.healFull) for (const m of g.monsters) if (m.hp > 0 && m.state === 'normal') m.hp = m.maxHp;
  const hits = [];
  if (sk.burst) {
    for (const it of g.intruders) {
      if (!alive(it)) continue;
      const B = sk.burst, dmg = Math.round(it.maxHp * (it.isBoss ? B.bossFrac : B.frac) + B.flat);
      hits.push({ id: it.id, x: it.x, y: it.y });
      hitIntruder(g, it, dmg, null, { trueDmg: true });
    }
  }
  ev(g, { type: 'skill', founder: id, name: sk.name, skill: sk.skill, line: sk.line, hits });
  return { ok: true };
}
// 効果中の毎tick（フェアリーの回復が続く）
function skillTick(g) {
  if (g.skillTicks <= 0) return;
  const sk = g.P.founders[g.skillKind];
  if (sk && sk.healEvery && g.skillTicks % sk.healEvery === 0) {
    for (const m of g.monsters) if (m.hp > 0 && m.state === 'normal' && m.hp < m.maxHp) m.hp = Math.min(m.maxHp, m.hp + Math.ceil(m.maxHp * sk.healFrac));
  }
  g.skillTicks--;
}

// ---------------------------------------------------------------- 死亡処理
function processDeaths(g) {
  const P = g.P, IC = P.intruderCommon, ma = g.master;
  // モンスター
  if (g.monsters.some(m => m.hp <= 0)) {
    const keep = [];
    for (const m of g.monsters) {
      if (m.hp > 0) { keep.push(m); continue; }
      if (m.state === 'egg' && P.monsters[m.kind].layEgg && m.lastDmgBy === 'intruder') g.stats.nutrientLost += m.body.iron + m.body.charge;   // [v2.7] ゴーレムの卵をこわされると中身は消える
      else if (!m.eaten) returnNutrients(g, m.x, m.y, m.body.iron, m.body.charge);
      ev(g, { type: 'death', id: m.id, kind: m.kind, x: m.x, y: m.y, cause: m.cause || 'battle', state: m.state });
    }
    g.monsters = keep;
  }
  // 挑戦者
  if (g.intruders.some(it => it.hp <= 0 || it.gone)) {
    const keep = [];
    for (const it of g.intruders) {
      if (it.gone) continue;
      if (it.hp > 0) { keep.push(it); continue; }
      // 復活
      let reviver = null;
      for (const o of g.intruders) if (o !== it && o.hp > 0 && !o.gone && o.traits.revive && !o.ts.revive && man(o.x, o.y, it.x, it.y) <= o.traits.revive.range) { reviver = o; break; }
      if (reviver) {
        reviver.ts.revive = true;
        it.hp = Math.max(1, Math.round(it.maxHp * reviver.traits.revive.hp));
        ev(g, { type: 'revive', id: it.id, by: reviver.id, x: it.x, y: it.y });
        keep.push(it); continue;
      }
      if (!it.isBoss) (g.fallen || (g.fallen = [])).push({ cid: it.cid, lv: it.lv, maxHp: it.maxHp, maxMp: it.maxMp, atk: it.atk, pdef: it.pdef, mdef: it.mdef, title: it.title || '', line: it.line || '', wave: it.wave });   // [v2.8.3] 復活の詠唱の対象
      const dep = it.isBoss ? IC.bossKnockoutDeposit : IC.knockoutDeposit;
      const bugK = it.killedBy && g.monsters.find(o => o.id === it.killedBy && o.hp > 0 && P.monsters[o.kind].bug);
      if (bugK) {   // [v2.5] ムシ類がひよっこを倒すと、体力全回復＋ひよっこの養分を体に取りこむ（あふれた分は土へ）
        bugK.hp = bugK.maxHp;
        const MCx = P.monsterCommon, ai = Math.min(dep.iron, MCx.bodyMax - bugK.body.iron), ac = Math.min(dep.charge, MCx.bodyMax - bugK.body.charge);
        bugK.body.iron += ai; bugK.body.charge += ac;
        returnNutrients(g, it.x, it.y, dep.iron - ai, dep.charge - ac);
      } else returnNutrients(g, it.x, it.y, dep.iron, dep.charge);
      g.stats.nutrientIn += dep.iron + dep.charge;
      const rw = (it.isBoss ? IC.reward.boss : IC.reward.normal) + rewardBonus(P, g.upg, it.isBoss);   // [v2.3] 回収ハンマー
      if (it.isBoss && g.endless && P.upgrade.on) g.upgDue = (g.upgDue || 0) + 1;   // [v2.3] 無限の試練：ボスを倒したら強化画面
      g.digPower += rw;
      g.stats.kills++;
      g.stats.knockedBy[it.cid] = (g.stats.knockedBy[it.cid] || 0) + 1;
      if (ma.grabber === it.id) {
        ma.grabber = 0; ma.state = 'dropped'; ma.stun = P.master.dropStunTicks; ma.x = it.x; ma.y = it.y; ma.px = it.x; ma.py = it.y;
        ev(g, { type: 'drop', x: it.x, y: it.y });
      }
      ev(g, { type: 'knockout', id: it.id, cid: it.cid, x: it.x, y: it.y, reward: rw, boss: it.isBoss });
    }
    g.intruders = keep;
  }
  if (ma.grabber && !g.intruders.some(it => it.id === ma.grabber)) {
    // 運搬者が帰ってしまった等の保険
    ma.grabber = 0; ma.state = 'dropped'; ma.stun = P.master.dropStunTicks;
  }
}

function recordPop(g) {
  const o = { t: g.tick };
  for (const k of KINDS) o[k] = 0;
  for (const m of g.monsters) { const kk = m.evolveTo || m.kind, pa = g.P.monsters[kk] && g.P.monsters[kk].popAs; o[pa || kk]++; }
  o.total = g.monsters.length;
  g.stats.popHistory.push(o);
}

// ---------------------------------------------------------------- step
function step(g) {
  if (g.status === 'won' || g.status === 'lost') return;
  const P = g.P;
  // 1
  g.tick++;
  g.auraN = 0; for (const m of g.monsters) if (m.hp > 0 && m.state === 'normal' && P.monsters[m.kind].aura) g.auraN++;   // [v2.14]
  if (g.stageDef && g.stageDef.goal && g.status === 'prep') {   // [v2.10] 目標つきチャレンジ：達成で勝ち、時間切れで負け
    const gp = goalProgress(g);
    if (gp.done) { g.status = 'won'; ev(g, { type: 'won' }); }
    else if (g.tick >= prepOf(g)) { g.status = 'lost'; g.stats.timeUp = true; ev(g, { type: 'lost', id: 0, cid: null }); }
  } else if (g.status === 'prep' && g.tick >= prepOf(g)) startInvasion(g);
  if (g.skillTicks > 0) skillTick(g);
  pheroTick(g);   // [v2.5] フェロモン
  // 2 入場
  if (g.status === 'invasion') {
    if (g.endless) { endlessGenerate(g); endlessSpring(g); endlessRefill(g); }
    const invT = g.tick - g.invasionStart;
    while (g.waveQueue.length && g.waveQueue[0].at <= invT) {
      const q = g.waveQueue.shift();
      if (!q.ov) q.unit = noDupUnit(g, q.unit);   // [v2.5] 塔の中に同じキャラが2人いないようにする（配役が決まっているステージはそのまま）
      const it = makeIntruder(g, q.unit, q.hpMul, q.atkMul, q.lv);
      if (q.ov) {   // [v2.8] ステージで決めたステータス（原作の数値）
        const o = q.ov;
        if (o.lv) it.lv = o.lv;
        if (o.hp) { it.hp = it.maxHp = o.hp; } if (o.mp != null) { it.mp = it.maxMp = o.mp; }
        if (o.atk != null) it.atk = o.atk; if (o.pdef != null) it.pdef = o.pdef; if (o.mdef != null) it.mdef = o.mdef;
        it.title = o.title || ''; it.line = o.line || '';
      }
      it.wave = q.wave;
      g.pending.push(it);
      g.waveSpawned++;
      ev(g, { type: it.isBoss ? 'boss' : 'enter', id: it.id, cid: it.cid, name: it.name, cls: it.cls, wave: q.wave, x: it.x, y: it.y, title: it.title || '', line: it.line || '' });
    }
  }
  // 3 匠
  masterUpdate(g);
  // 4 モンスター
  for (let i = 0; i < g.monsters.length; i++) { const m = g.monsters[i]; if (m.hp > 0) monsterUpdate(g, m); }
  // 5 挑戦者
  for (let i = 0; i < g.intruders.length; i++) {
    const it = g.intruders[i];
    if (it.hp > 0 && !it.gone) intruderUpdate(g, it);
    if (g.status === 'lost') break;
  }
  // 6 死亡
  processDeaths(g);
  // 7 新規追加
  if (g.pending.length) {
    for (const e of g.pending) {
      if (e.isMonster) { if (e.hp > 0) g.monsters.push(e); }
      else g.intruders.push(e);
    }
    g.pending.length = 0;
  }
  const pop = g.monsters.length;
  if (pop > g.stats.maxPop) g.stats.maxPop = pop;
  if (g.status === 'invasion' && pop === 0 && g.stats.popAtInv > 0) g.stats.extinct = true;
  // 8 勝敗
  if (g.status === 'invasion' && !g.endless && g.waveQueue.length === 0 && g.intruders.length === 0) {
    g.status = 'won'; ev(g, { type: 'won' });
  }
  if (g.tick % P.popHistoryEvery === 0) recordPop(g);
  if (g.status === 'won' || g.status === 'lost') finish(g);
}

function finish(g) {
  const S = g.P.score, st = g.stats;
  st.endTick = g.tick;
  if (g.stats.popHistory[g.stats.popHistory.length - 1].t !== g.tick) recordPop(g);
  let stars = 0;
  if (g.status === 'won') { stars = 1; if (st.retreats === 0) { stars = 2; if (!st.grabbed) stars = 3; } }
  let score;
  if (g.endless) score = g.endlessWave * S.endlessWave + st.kills * S.kill;
  else score = st.kills * S.kill + g.digPower * S.digLeft + g.monsters.length * S.monsterLeft + stars * S.star;
  g.result = { won: g.status === 'won', stars, score, kills: st.kills, retreats: st.retreats, digLeft: g.digPower,
    monsters: g.monsters.length, wave: g.endless ? g.endlessWave : null, ticks: g.tick, invTicks: g.invasionStart >= 0 ? g.tick - g.invasionStart : 0 };
}

function run(g, n) {
  for (let i = 0; i < n; i++) { step(g); if (g.status === 'won' || g.status === 'lost') break; }
  return g;
}

// 決定性チェック用ハッシュ
function hashGame(g) {
  let h = 2166136261 >>> 0;
  const mix = (v) => { h ^= (v | 0); h = Math.imul(h, 16777619) >>> 0; };
  mix(g.tick); mix(g.digPower); mix(g.status.length);
  for (let i = 0; i < g.N; i++) { mix(g.cells[i]); mix(g.iron[i]); mix(g.charge[i]); }
  for (const m of g.monsters) { mix(m.id); mix(m.x); mix(m.y); mix(m.hp); mix(m.body.iron); mix(m.body.charge); }
  for (const it of g.intruders) { mix(it.id); mix(it.x); mix(it.y); mix(it.hp); }
  mix(g.master.x); mix(g.master.y);
  return h >>> 0;
}

// UI向けの補助
function waveInfo(g) {
  if (g.endless) return { cur: g.endlessWave, total: null, left: g.waveQueue.length + g.intruders.length };
  let cur = 0;
  const invT = g.invasionStart >= 0 ? g.tick - g.invasionStart : -1;
  g.stageDef.waves.forEach((w, i) => { if (invT >= w.at * 10) cur = i + 1; });
  return { cur, total: g.stageDef.waves.length, left: g.waveQueue.length + g.intruders.length + g.pending.filter(e => e.isIntruder).length };
}

return {
  PARAMS, T, DX, DY, KINDS,
  mulberry32, createGame, step, run, intruderAtkBase, canDig, previewDig, previewVals, dig, canUndo, undoDig, moveMaster, startInvasion, useSkill, fatigueMul,
  distMap, bfsFind, passI, passM, nutrientTotal, hashGame, waveInfo, countAll, simulateExplore, inLine, capOf, pathWithin,
  techAt, techLvOf, gridInfo, exportSnapshot, stageResult, nextStageSnapshot, campaignStart, canTeleportMaster, masterEntDist, prepEndsNext, prepOf, goalProgress, nextEntry, soilDepthMap, rle, unrle,
  newUpg, normUpg, upgMax, upgNeed, upgPour, monMul, bagBonus, rewardBonus, rockCostOf, applyUpgGame, upgradeSnapshot,
  intruderStats, monAtkBase, monDef, monMove, baseHp, nestOK, intruderDef,
};
}));
