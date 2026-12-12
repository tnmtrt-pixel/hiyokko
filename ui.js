/* ひよっこのくせになまいきだ（マイスターの塔3）  ui.js —— 画面遷移・入力・保存・ゲームループ */
(function () {
'use strict';
const C = window.DigCore, A = window.DigAI, R = window.DigRender;
const P = C.PARAMS;
const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------- 保存
// [v2.1] 新しい設定（ひよっこのくせになまいきだ）で新規扱い。古いキー（horisugi-*）は読まない
const SAVE_KEY = 'hiyokko-v1';
// [r2] 慎重モードは初期OFF（誤タップは「↶ もどす」で直せるようになったため）。設定でONにできる
let save = { cleared: {}, stars: {}, best: {}, endlessBestWave: 0, settings: { careful: false, sound: true, confirmEveryWave: false }, tutorialDone: false, invTip: false, saveVer: 2 };
try {
  const s = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
  if (s) {
    const oldVer = s.saveVer || 1;
    save = Object.assign(save, s, { settings: Object.assign(save.settings, s.settings || {}) });
    if (oldVer < 2) { save.settings.careful = false; save.saveVer = 2; }   // 1周目の「初期ON」を引き継がない
  }
} catch (e) { /* 読めなければ初期値 */ }
function persist() { try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) { /* 保存できない環境 */ } }
// [v2] キャンペーンのセーブ（ステージ開始時点のスナップショット）。設定とは別のキーに置く（容量が大きいので）
//   { v:1, seed, snap, savedAt }。snap の数字の列は RLE で縮めてあり、ふつう 5〜15KB 程度
const CAMP_KEY = 'hiyokko-camp-v1';
let camp = null;
function loadCamp() {
  camp = null;
  try {
    const c = JSON.parse(localStorage.getItem(CAMP_KEY) || 'null');
    const GI = C.gridInfo(P);
    if (c && c.v === 1 && c.snap && c.snap.W === GI.w && c.snap.H === GI.h && P.stages.some(sd => sd.id === c.snap.stage)) camp = c;
  } catch (e) { camp = null; }
}
function persistCamp() {
  try {
    if (camp) localStorage.setItem(CAMP_KEY, JSON.stringify(camp)); else localStorage.removeItem(CAMP_KEY);
    return true;
  } catch (e) { return false; }
}
loadCamp();

// ---------------------------------------------------------------- URL パラメータ
const Q = new URLSearchParams(location.search);
const AUTO = Q.get('autoplay');            // none|random|greedy|strategic
if (Q.get('careful') === '0' || Q.get('careful') === '1') save.settings.careful = Q.get('careful') === '1';   // テスト用
if (Q.get('tut') === '0') save.tutorialDone = true;   // テスト用：チュートリアルを出さない
const UNLOCK_ALL = Q.get('unlock') === 'all';

// ---------------------------------------------------------------- 音（WebAudio 合成音のみ）
let actx = null, gestured = false;
['pointerdown', 'touchend', 'click'].forEach(t => document.addEventListener(t, () => { gestured = true; }, { capture: true, passive: true }));
function audio() {
  if (!save.settings.sound || !gestured) return null;
  try {
    if (!actx) { const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null; actx = new AC(); }
    if (actx.state === 'suspended') actx.resume();
  } catch (e) { return null; }
  return actx;
}
function beep(freq, dur, type, vol, slide) {
  const a = audio(); if (!a) return;
  const t = a.currentTime, o = a.createOscillator(), g = a.createGain();
  o.type = type || 'square'; o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + dur);
  g.gain.setValueAtTime(vol || 0.06, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(a.destination); o.start(t); o.stop(t + dur + 0.02);
}
function noise(dur, vol) {
  const a = audio(); if (!a) return;
  const len = Math.floor(a.sampleRate * dur), buf = a.createBuffer(1, len, a.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const s = a.createBufferSource(), g = a.createGain(), f = a.createBiquadFilter();
  f.type = 'lowpass'; f.frequency.value = 900;
  s.buffer = buf; g.gain.value = vol || 0.12; s.connect(f); f.connect(g); g.connect(a.destination); s.start();
}
const SFX = {
  dig: () => noise(0.09, 0.14),
  birth: () => beep(520, 0.12, 'triangle', 0.07, 1040),
  ko: () => { beep(300, 0.08, 'sine', 0.1, 600); setTimeout(() => beep(200, 0.12, 'sine', 0.08, 120), 70); },
  grab: () => { beep(220, 0.18, 'sawtooth', 0.07); setTimeout(() => beep(220, 0.18, 'sawtooth', 0.07), 260); },
  win: () => { beep(523, 0.15, 'square', 0.06); setTimeout(() => beep(659, 0.15, 'square', 0.06), 160); setTimeout(() => beep(784, 0.35, 'square', 0.06), 320); },
  lose: () => { beep(392, 0.25, 'triangle', 0.07, 300); setTimeout(() => beep(262, 0.4, 'triangle', 0.07, 180), 260); },
  skill: () => { beep(660, 0.1, 'square', 0.05, 1320); setTimeout(() => beep(990, 0.3, 'triangle', 0.06, 1980), 100); },
  ng: () => beep(140, 0.1, 'square', 0.05),
  tap: () => beep(880, 0.03, 'sine', 0.04),
};

// ---------------------------------------------------------------- 文言
const GOALS = {
  1: 'ひよっこは1人だけ。壁を壊してサビスライムを出し、宝箱は通路のおくに置こう。すぐ来るので急いで！',
  2: '力の強い戦士が1人。オカジュンの「剛拳」は前方2マスに大ダメージ。あとから斥候も来る。サビをばらけさせて、養分をためて強いサビを育てよう。',
  3: '戦士と回復役の2人組。あとからもう1人来る。回復される前に、横穴のサビで回復役をねらおう。',
  4: '強い戦士が2人。あとから重装も来る。準備時間を使って、ボルトワームやサビ犬を育てておこう。',
  5: '守りのかたい騎士2人と魔女。あとから2人来る。かたい騎士は魔法に弱いので、サビ電灯や火花小鬼の魔法でねらおう。',
  6: '魔法を使う2人組。あとから重装と回復役も来る。魔法にはボルトワームの成虫が強い。準備は短めなので手早く。',
  7: '成長した3人組がそろって来る。あとから2人も。これまでの塔を総動員して守ろう。',
  8: '最後の試練！ 伝説のマイスターは宝箱の場所を知っていて、一直線に向かってくる。あとから付き人も2人。通り道に守りを固めよう。',
  endless: `何ウェーブ耐えられるかな？ ウェーブごとに ハンマー+${P.endless.digPerWave}・新しい鉱脈が見つかる。使わない行き止まりは壁にもどって養分がたまるよ。ボスのウェーブで担当が交代！`,
};
const STATE_TX = { explore: 'たんけん中', chase: '宝箱をねらっている！', grab: '宝箱をつかんでいる！', carry: '宝箱を運んでいる！', retreat: 'やる気切れで帰るところ', follow: '仲間について歩いている' };
const MSTATE_TX = { idle: '置いてある', walk: '置いてある', grabbed: 'つかまれている！', carried: '運ばれている！', dropped: '落ちている（その場に置かれる）' };
const TRAIT_TX = {
  pinch: 'ピンチで攻撃アップ', chain: '攻撃がとなりにも当たる', gamble: 'ときどき3倍攻撃', double: '1回で2回攻撃', counter: 'ときどき反撃',
  comeback: '1回だけ大回復', slow: '当てた相手を遅くする', crit: 'ときどき2倍攻撃', stun: '当てた相手を動けなくする', burn: 'やけどで少しずつダメージ',
  pierce: 'まっすぐ3マスつらぬく', revive: '1回だけ仲間を復活', auraAtk: 'まわりの仲間の攻撃アップ', auraDef: 'まわりの仲間の守りアップ',
  dodge: 'ときどき攻撃をよける', call: `宝箱を見つけると、近く（通路${P.chars.mouse.traits.call.range}マス以内）の仲間に${Math.round(P.chars.mouse.traits.call.ticks / 10)}秒間 場所を知らせる`, firstStrike: '最初の1撃が3倍', fickle: '気まぐれに歩く',
  thorns: '攻撃してきた相手にダメージ', guts: '1回だけ倒れずにふんばる', grow: '倒すたびに強くなる',
  thunder: '雷の大技（まわりに大ダメージ）', knowsMaster: '宝箱の場所を知っている', droneStrike: 'ドローン爆撃', invert: 'まわりのサビを腹ぺこにする', regen: '自分で回復する',
};
// M8: 数値は core の PARAMS から組み立てる（調整で説明がずれないように）
const MN = (k) => P.monsters[k].name;
// [v2.4] 作り直し後の生態・能力
const PM = P.monsters;
const KIND_TX = {
  sabigoro: `壁を壊すとすぐ生まれる。まわりの壁から鉄分を吸い、歩いた先の壁に吐き出して<b>鉄分を運ぶ</b>（吸う・吐くを交互に）。1歩ごとに少し弱り、弱ると<b>つぼみ</b>→養分${PM.sabigoro.moss.bud.flowerAt}で<b>花</b>（胞子でしびれさせる）→枯れると吸った養分1につき1匹（最大${PM.sabigoro.moss.flower.spawnMax}匹）生む。${MN('nejimushi')}のごはん。`,
  nejimushi: `${MN('sabigoro')}（つぼみも。<b>成虫は花も</b>食べる）と${MN('tokage')}・${MN('golem')}の卵、${MN('lamp')}のフェロモンを食べる。鉄分が${PM.nejimushi.bug.pupaBody}以上たまり体力があると、<b>一本道</b>で<b>サナギ→成虫</b>（大きく強い・魔法に強い）。成虫は<b>幼虫を産む</b>（卵は食べない。おなかがすきすぎると幼虫を食べる）。ひよっこを倒すと体力全回復。何もしないと<b>少しずつ弱る</b>（食べると回復）。物理。`,
  tokage: `鉄分${P.dig.t3.iron}〜${P.dig.t4.iron - 1}にたまった壁（鉄の鉱脈）から生まれる（はじめは無い。サビが運んで・倒れてためる）。${MN('nejimushi')}を食べる。<b>2×3マス以上の空間</b>に巣を作り（鉄分${PM.tokage.lizard.nestCost}）、鉄分${PM.tokage.lizard.layCost}と体力があれば巣で<b>${Math.round(PM.tokage.lizard.layTicks / 10)}秒かけて</b>卵を産む（宝箱のある所では産まない）。ひよっこを見つけると<b>足が速くなる</b>。何もしないと<b>少しずつ弱る</b>（食べると回復・産卵中は弱らない）。物理・強い。`,
  hibana: `電力版の${MN('sabigoro')}。壁の電力を吸う・吐くを交互にくり返し、吸うと体力回復。体力が${PM.hibana.element.splitHp}以上になると<b>分裂</b>。攻撃（魔法）でひよっこの<b>MPを減らし</b>、まわりの壁に電力をためる。時間がたつと<b>少しずつ弱る</b>。${MN('lamp')}のごはん。`,
  lamp: `<b>まっすぐ${PM.lamp.range}マス先</b>のひよっこを見つけて雷（魔法）。体は弱い。角では必ず曲がる。${MN('hibana')}・${MN('nejimushi')}を食べる。電力が${PM.lamp.split.at}たまると<b>分裂</b>。鉄分${PM.lamp.pheromone.cost}で床に<b>ちらつき光</b>を置き、上を通ったひよっこを数秒止める（サビが通ると光が強くなる）。何もしないと<b>少しずつ弱る</b>（食べると回復）。`,
  golem: `鉄分${P.dig.t4.iron}以上にたまった壁（とても濃い鉄の鉱脈）から生まれる切り札（はじめは無い）。<b>横にしか動かず、横にしか攻撃しない</b>（上下から来られると弱い→横長の一本道がおすすめ）。となりにかみつき（物理）、横一列の2マス以上先へ<b>火炎</b>（魔法。目の前のサビも燃やす）。なんでも食べる。放っておくと少しずつ弱り、弱ると<b>卵を産んで倒れる</b>（養分の半分は土へ）。`,
  raizel: `電力${P.dig.t3.charge}以上にたまった壁（電気の鉱脈）から生まれる、${MN('golem')}の電力版（はじめは無い・とてもまれ）。<b>横にしか動かない</b>。横一列${PM.raizel.breath.range}マス先まで、ひよっこを全員つらぬく<b>雷翼ブレス</b>（魔法。サビは燃やさない）。<b>雷翼展開</b>：まわり${PM.raizel.aura.r}マスのサビの攻撃力が上がる。放っておくと少しずつ弱り、弱ると<b>卵を産んで倒れる</b>。`,
};
const CLASS_HINT = {
  warrior: '剣士 → HP・攻撃が高く、キャラごとの<b>技</b>で戦う（図鑑で確認）。魔防が低いのでサビ電灯の雷が効く。数とサビ犬の巣で。',
  mage: '魔法使い → 魔法（MPを使う）とキャラごとの<b>技</b>で戦う。MPが切れると弱い。火花小鬼でMPを減らそう。',
  priest: '僧侶 → MPを使って仲間を回復する。あきらめて帰らず、仲間が倒れると、まわりにサビがいない所で<b>詠唱して復活</b>させる（攻撃すると止まる）。火花小鬼でMPを減らそう。',
  scout: '斥候 → 足が速く「気配さがし」で宝箱の方向がわかる。体は弱いので数で囲もう。',
  tank: '重装 → 物防が最高で、小物の物理はほぼ効かない。魔防は最低。サビ電灯・火花小鬼の魔法で！',
  boss: 'ボス → 足止めしても少しずつ押し進んでくる。雷やドローンはMPを使うので、火花小鬼も効く。担当のスキルで一気に！',
};
// [v2.4] ひよっこのステータス表示
const SKILL_TX = { spin: 'まわりのサビ全部に攻撃', bolt: 'まっすぐ並んだサビをつらぬく雷', heal: '仲間のHPを回復', sense: '宝箱の方向がわかる', guard: 'しばらく物防が大きく上がる' };
function foeStatsHTML(it) {
  const sk = it.skill;
  return `<span class="lvb">Lv${it.lv || 1}</span> HP ${Math.max(0, it.hp)}/${it.maxHp}　MP ${it.mp}/${it.maxMp}<br>` +
    `攻撃 ${Math.round(it.atk)}${it.magic ? '（魔法）' : ''}　物防 ${it.pdef}${it.guardT > 0 ? `<b>+${sk.add}</b>` : ''}　魔防 ${it.mdef}　はやさ ${Math.round(60 / it.moveTicks)}` +
    (sk ? `<br>スキル：<b>${sk.name}</b>（MP${sk.mp}）${SKILL_TX[sk.id] || ''}` : '');
}
// ボス登場カットインの一言
const BOSS_SUB = { sora: '伝説のマイスター　宝箱の場所を知っている', lionex: 'ボス登場！ 雷をあやつる獅子' };

// ---------------------------------------------------------------- [v2.1] 初代マイスター（会話・カットイン・スキル）
// face：顔アイコンの切り抜き（background-position と background-size）。short：スキルボタンの短い名前
const FOUNDER = {
  soul:   { name: 'ソウル',     img: 'founder/soul',   face: ['56% 14%', '250%'], color: '#5aa8ff', short: '青い鬼火',
            win: 'ケケッ！ 楽しかったー！ またあそぼうね！', lose: 'ケケッ！ なかなかやるね！ ……でも次は 負けないよ！' },
  fairy:  { name: 'フェアリー', img: 'founder/fairy',  face: ['47% 15%', '260%'], color: '#c9b4ff', short: '光の蝶',
            win: 'サビたちも、よくがんばりました。', lose: 'なかなか やりますね……。でも、試練は ここまでです。' },
  shadow: { name: 'シャドー',   img: 'founder/shadow', face: ['46% 20%', '250%'], color: '#d0d6e2', short: '打音検査',
            win: 'フン、悪くない。俺様がほめてやろう。', lose: 'フン、なかなかやるな。……だが、次は こうはいかんぞ。' },
  kura:   { name: 'クーラ',     img: 'founder/kura',   face: ['50% 62%', '118%'], color: '#b8f040', short: 'みずたまり',
            win: 'やったぷる！ いい試練だったぷる〜！', lose: 'なかなかやるぷる！ ……でも、もう一回ぷる！' },
  tako:   { name: 'タコナイン', img: 'founder/tako',   face: ['50% 50%', '290%'], color: '#ff6a5a', short: 'タコ隊列',
            win: '見たか、隊列の力！ 9匹そろって大勝利だ！', lose: 'なかなかやるな！ 隊列を組みなおすぞ！' },
};
FOUNDER.all = { name: '初代マイスター', img: 'founder/fairy', face: FOUNDER.fairy.face, color: '#ffe08a', short: '始原の陣', team: true,
  win: 'みごとでした。……でも、まだ認めません。5人とも、そう思っています。', lose: 'なかなか やりますね。……でも、試練は ここまでです。' };
const F_IDS = ['soul', 'fairy', 'shadow', 'kura', 'tako'];
// 会話：[話す人, 本文]。生徒が読める平易な日本語（むずかしい漢字にはルビ）
const STORY = {
  opening: [
    ['fairy', 'この<ruby>塔<rt>とう</rt></ruby>は、わたしたちが<ruby>建<rt>た</rt></ruby>てました。ひとりでは、建てられなかった……。'],
    ['soul', 'ケケッ！ 今の時代のマイスターたちが、ボクらの<ruby>図面<rt>ずめん</rt></ruby>をねらって 登ってくるよ。'],
    ['shadow', 'フン。足音でわかる。まだまだ <b>ひよっこ</b> だな。'],
    ['kura', 'でも、未来の<ruby>職人<rt>しょくにん</rt></ruby>に 続きをたのみたいぷる！'],
    ['tako', 'ならば<ruby>試練<rt>しれん</rt></ruby>だ！ われらタコナイン、9匹そろって さんせい！'],
    ['fairy', '図面は <b>宝箱</b> に入れておきましょう。壁を壊して道を作って、<b>サビたち</b>に試練をまかせるの。'],
    ['shadow', '宝箱を入口まで運び出せたら、ひよっこの勝ち。……そうかんたんには 渡さんぞ。'],
    ['soul', 'さあ、試練の始まりだー！'],
  ],
  pre: {
    1: [['kura', '最初の試練は クーラが たんとうぷる！'],
        ['kura', '壁をハンマーで壊すと、サビたちが生まれるぷる。宝箱は 通路のおくに かくすぷる！'],
        ['shadow', '足音がひとつ……軽いな。もう 入口まで来ているぞ。いそげ。']],
    2: [['shadow', '次は俺様の番だ。……重い足音。工具の音もするな。'],
        ['soul', 'ケケッ、スパナをふりまわす子だって！ 壁ごと こわしに来るよ。'],
        ['shadow', 'サビたちを ばらけさせておけ。まとめて なぐられるぞ。']],
    3: [['soul', 'ケケッ！ 次はボクの番！ 前に来た あの子が、先輩をつれてきたよ。'],
        ['fairy', 'ふかふかの羽で、仲間を回復するそうです。'],
        ['soul', '回復される前に、どーん！ だね。']],
    4: [['fairy', '今度は おくれてきた天才が ふたり……ずっと力をためていたそうです。'],
        ['kura', 'ふたりとも 力がすごいぷる……！'],
        ['fairy', '準備の時間で、強いサビたちを 育てておきましょう。']],
    5: [['tako', '騎士がふたりと 魔女がひとり！ 隊列なら われらタコナインの とくいわざだ！'],
        ['shadow', '盾の音が かたい。ふつうのサビでは 歯が立たんぞ。'],
        ['tako', '9匹そろって1人！ サビたちも 力を合わせるのだ！']],
    6: [['shadow', '……この足音、知っている。昔、俺様たちの図面を 追っていた一族だ。'],
        ['fairy', 'うらみを持って 来るのですね……。'],
        ['shadow', '魔法の音がふたつ。手早く 守りを固めろ。']],
    7: [['soul', 'ケケッ……！ あの三人だよ。最初の子、先輩、魔女の子！'],
        ['kura', 'みんな、すっかり たくましくなったぷる。'],
        ['soul', 'こっちも 今までの塔、ぜんぶで むかえうつよ！']],
    8: [['shadow', '……空気が変わった。重い足音が ひとつ。……あとから、付き人の足音も。'],
        ['fairy', '伝説のマイスター……宝箱の場所も、わかっているはずです。'],
        ['kura', '最後の試練ぷる。'],
        ['tako', 'ここにいる 全員で 1つだ！'],
        ['soul', 'ケケッ、さあ、いこう！']],
    endless: [['soul', 'ケケッ！ ここからは 終わらない試練だよ。'],
        ['fairy', 'ボスのウェーブのたびに、たんとうが交代します。どこまで行けるかしら。']],
  },
  post: {
    1: [['kura', 'やったぷる！ あの子、目を回して帰っていったぷる〜。'],
        ['soul', 'ケケッ、でも 「また来る！」って言ってたよ。']],
    2: [['shadow', 'フン、工具の音も 静かになった。'],
        ['fairy', 'ひよっこたちの うわさが 広まっているみたいですね。']],
    3: [['soul', 'ケケケッ！ みんな 目を回してた！'],
        ['shadow', '……だが、あの新米の足音、前より しっかりしていた。']],
    4: [['fairy', '天才ふたりも 帰っていきました。'],
        ['kura', '次は もっと大人数が 来るって うわさぷる……！']],
    5: [['tako', '見たか、隊列の力！ ……騎士たちの隊列も、なかなかだった。'],
        ['fairy', 'あの魔女の子、帰りぎわに「また来るから」って。']],
    6: [['shadow', '……追い返したか。だが、うらみは 消えんだろうな。'],
        ['fairy', 'いつか、図面の続きを いっしょに かけたら いいのに。']],
    7: [['soul', 'ケケッ……つかれたー！ でも、楽しかった！'],
        ['shadow', 'あいつら、もう ひよっこの足音じゃなかった。'],
        ['fairy', '……次が、最後の試練ですね。']],
  },
  ending: [
    ['fairy', '……とうとう、ここまで来ましたね。'],
    ['shadow', '伝説のマイスターまで 追い返した。……で、あいつらを 認めるか？'],
    ['soul', 'ケケッ。だーめ！ 宝箱は 一度も 運び出せてないもん！'],
    ['kura', 'まだまだ ひよっこぷる！ 図面は 渡さないぷる！'],
    ['tako', 'われら9匹、全員一致で 不合格だ！ 出直してこい！'],
    ['fairy', 'ふふ……でも、あの子たちは きっと また来ます。もっと強くなって。'],
    ['shadow', 'ああ。外の塔で うでをみがいて こい。……待っていてやる。'],
    ['fairy', 'ひよっこたちへ。また、この塔で 会いましょう。'],
  ],
};
// 試練の担当（ステージの founder）。S6 は5人そろって（all）
function founderOf(gg) { return (gg && gg.founder) || 'kura'; }
// 顔アイコン（div）の HTML
function faceHTML(id, cls) {
  if (id === 'all') return `<span class="face5 ${cls || ''}">${F_IDS.map(k => faceHTML(k, 'mini')).join('')}</span>`;
  const f = FOUNDER[id] || FOUNDER.kura, fu = R.faceURL(FOUNDER[id] ? id : 'kura');   // [v2.5] 塔2の顔（img/face）を優先
  if (fu) return `<span class="fface hasface ${cls || ''}" style="background-image:url(${fu});border-color:${f.color}"></span>`;
  return `<span class="fface ${cls || ''}" style="background-image:url(img/${f.img}.webp);background-position:${f.face[0]};background-size:${f.face[1]};border-color:${f.color}"></span>`;
}

// ---------------------------------------------------------------- [v2.1] 会話ウィンドウ（顔アイコン＋名前＋本文。タップで次へ・スキップ可）
let talkQ = null;
function talk(lines, done, opts) {
  opts = opts || {};
  if (!lines || !lines.length || (Q.get('story') === '0' && !opts.force)) { if (done) done(); return; }
  talkQ = { lines, i: 0, done, opts };
  $('talk').classList.toggle('ending', !!opts.ending);
  $('talk').classList.add('show');
  talkShow();
}
function talkShow() {
  const q = talkQ; if (!q) return;
  const [who, tx] = q.lines[q.i], f = FOUNDER[who] || FOUNDER.kura;
  $('tkFace').innerHTML = faceHTML(who, 'big');
  $('tkName').textContent = f.name; $('tkName').style.color = f.color;
  $('tkText').innerHTML = tx;
  $('tkPage').textContent = `${q.i + 1}/${q.lines.length}`;
  $('tkFig').src = 'img/' + f.img + '.webp';
  $('tkFig').className = 'fig f-' + who;
  const t = $('tkText'); t.classList.remove('in'); void t.offsetWidth; t.classList.add('in');
}
function talkNext() {
  const q = talkQ; if (!q) return;
  if (++q.i >= q.lines.length) talkEnd(); else { SFX.tap(); talkShow(); }
}
function talkEnd() {
  const q = talkQ; talkQ = null;
  $('talk').classList.remove('show', 'ending');
  if (q && q.done) q.done();
}

// ---------------------------------------------------------------- 画面
let cur = null;
function show(id) {
  for (const s of document.querySelectorAll('.screen')) s.classList.toggle('active', s.id === id);
  cur = id;
  if (id === 'title') { refreshTitle(); if (typeof persistBook === 'function') persistBook(); }
  if (id === 'select') { crackReset(); crackLoad(); buildSelect(); }
}
function allStar3() { return P.stages.every(s => (save.stars[s.id] || 0) >= 3); }
function refreshTitle() {
  loadCamp();
  $('title').classList.toggle('hascamp', !!camp);
  $('contInfo').textContent = camp ? `ストーリー：ステージ${camp.snap.stage}から` : '';
}
function unlocked(id) {
  if (UNLOCK_ALL) return true;
  if (id === 'endless') return !!save.cleared[3];
  if (typeof id === 'string' && id[0] === 'c') return true;   // [v2.10] チャレンジ1〜9はいつでも
  if (typeof id === 'string' && id[0] === 't') return id === 't1' || !!save.cleared['t' + (Number(id.slice(1)) - 1)];   // [v2.15] トレーニングは順番に
  return id === 1 || !!save.cleared[id - 1];
}
// M9: ボスを先頭に（カードではボスを大きく表示）
function stageUnits(sd) { const u = []; for (const w of sd.waves) for (const x0 of w.units) { const x = x0.id || x0; if (!u.includes(x)) u.push(x); } return u.filter(c => P.chars[c].cls === 'boss').concat(u.filter(c => P.chars[c].cls !== 'boss')); }
const CARD_BG = { 1: 'tower-meister', 2: 'tower-sougi', 3: 'tower-ex', 4: 'tower-judge', 5: 'tower-halloween', 6: 'tower-sougi', 7: 'tower-ex', 8: 'tower-inf', endless: 'mode_challenge', cx: 'mode_ura' };

// [v2.8] モード：表ストーリー／裏ストーリー／トレーニング／チャレンジ（無限の試練はチャレンジの1つ）
let selMode = 'omote';
const MODES = [['omote', 'ストーリー'], ['ura', '裏ストーリー'], ['training', 'トレーニング'], ['challenge', 'チャレンジ']];
// [v2.15] ストーリーの前にトレーニングを8つクリアする（すでにストーリーを遊んでいる人はそのまま）
function trainingDone() { return UNLOCK_ALL || P.trainings.every(t => save.cleared[t.id]); }
function storyGate() { return !trainingDone() && !camp && !save.cleared[1] && !save.story8Cleared; }
let selModeTouched = false;
function storyCleared() { return UNLOCK_ALL || !!save.story8Cleared; }   // [v2.9] 8ステージ版のストーリーをクリアしたか
function buildSelect() {
  const list = $('stageList'); list.innerHTML = '';
  loadCamp(); if (storyGate() && !selModeTouched) selMode = 'training';
  const tabs = document.createElement('div'); tabs.className = 'modetabs';
  for (const [k, label] of MODES) {
    const b = document.createElement('button'); b.className = 'mtab' + (k === selMode ? ' on' : ''); b.textContent = (k === 'ura' && !storyCleared()) ? '？？？' : label;
    b.addEventListener('click', () => { SFX.tap(); selMode = k; selModeTouched = true; buildSelect(); });
    tabs.appendChild(b);
  }
  list.appendChild(tabs);
  const soon = (title, msg, bg) => { const el = document.createElement('div'); el.className = 'card locked soon'; el.style.backgroundImage = `url(img/${bg || 'tower-inf'}.webp)`;
    el.innerHTML = `<div class="inner"><div class="num">${title}</div><div class="name">じゅんび中</div></div><div class="lock">${art2('lock', 'lic')}${msg}</div>`; list.appendChild(el); };
  const mk = (id, title, name, starsN, faces, extra) => {
    const el = document.createElement('div');
    const lock = !unlocked(id);
    el.className = 'card' + (lock ? ' locked' : '') + (id === 'endless' ? ' endless' : '');
    el.style.backgroundImage = `url(img/${CARD_BG[id] || 'mode_challenge'}.webp)`;
    let st = '';
    if (id !== 'endless') for (let i = 1; i <= 3; i++) st += starHTML(i <= starsN);
    el.innerHTML = `<div class="inner"><div class="num">${title}</div><div class="name">${name}</div>` +
      (id !== 'endless' ? `<div class="stars">${st}</div>` : '') + (extra ? `<div class="best">${extra}</div>` : '') + `</div>` +
      `<div class="faces">${faces.slice(0, 5).map(f => `<div class="face${P.chars[f].cls === 'boss' ? ' boss' : ''}" style="background-image:url(img/${f}.webp);border-color:${P.chars[f].cls === 'boss' ? '#e02020' : P.classes[P.chars[f].cls].color}"></div>`).join('')}</div>` +
      (!lock && id !== 'endless' && save.cleared[id] && R.ui2URL('check') ? `<span class="clr">${art2('check')}</span>` : '') +
      (lock ? `<div class="lock">${art2('lock', 'lic')}${id === 'endless' ? 'ステージ3をクリアで解放' : String(id)[0] === 't' ? 'まえのトレーニングをクリアで解放' : 'まえのステージをクリアで解放'}</div>` : '');
    if (!lock) el.addEventListener('click', () => { SFX.tap(); startStage(id); });
    list.appendChild(el);
  };
  if (selMode === 'omote' && storyGate()) {   // [v2.15] トレーニングをぜんぶクリアするまでストーリーはおあずけ
    const n = P.trainings.filter(t => save.cleared[t.id]).length;
    const el = document.createElement('div'); el.className = 'card story locked'; el.style.backgroundImage = 'url(img/mode_story.webp)';
    el.innerHTML = `<div class="inner"><div class="num">ストーリー</div><div class="name">STAGE 1　${P.stages[0].name}</div></div><div class="lock">${art2('lock', 'lic')}トレーニングを ぜんぶクリアすると 遊べる（${n}／${P.trainings.length}）</div>`;
    el.addEventListener('click', () => { SFX.tap(); selMode = 'training'; selModeTouched = true; buildSelect(); });
    list.appendChild(el);
  }
  else if (selMode === 'omote') {   // [v2.9] ストーリーは通しで遊ぶ（ステージ1→8、塔を引き継ぐ）。セーブがあれば続きから
    loadCamp();
    const at = camp ? camp.snap.stage : 1, sd = P.stages.find(s => s.id === at) || P.stages[0];
    const el = document.createElement('div'); el.className = 'card story'; el.style.backgroundImage = 'url(img/mode_story.webp)';
    el.innerHTML = `<div class="inner"><div class="num">ストーリー　${camp ? 'さいかい' : (save.story8Cleared ? 'もう一度' : 'はじめる')}</div><div class="name">STAGE ${at}　${sd.name}</div>` +
      `<div class="best">${P.stages.map(s => `<span class="sdot${save.cleared[s.id] ? ' on' : ''}${s.id === at ? ' now' : ''}">${s.id}</span>`).join('')}</div></div>` +
      `<div class="faces">${stageUnits(sd).slice(0, 3).map(f => `<div class="face" style="background-image:url(img/${f}.webp)"></div>`).join('')}</div>`;
    el.addEventListener('click', () => { SFX.tap(); audio(); continueCampaign(); });
    list.appendChild(el);
    if (camp) { const rb = document.createElement('button'); rb.className = 'btn ghost restart'; rb.textContent = 'ストーリーを最初からやりなおす';
      rb.addEventListener('click', () => { SFX.tap(); askConfirmT(`ストーリーを<b>最初から</b>遊ぶ？<br><small>いまのセーブ（ステージ${camp.snap.stage}）は消えるよ</small>`, '最初から', newCampaign); });
      list.appendChild(rb); }
    const sx = P.challenges.find(c => c.secret);   // [v2.13.2] 隠しステージはストーリーのタブに出る
    if (sx && save.secretX) { mk(sx.id, '隠しステージ', sx.name, save.stars[sx.id] || 0, stageUnits(sx), sx.desc); list.lastChild.classList.add('secret'); secretHold(list.lastChild); if (crackJustOpened) { list.lastChild.classList.add('appear'); crackJustOpened = false; } }
  }
  else if (selMode === 'ura') soon(storyCleared() ? '裏ストーリー' : '？？？', storyCleared() ? 'もうすぐ遊べるようになるよ' : 'ストーリーをクリアすると…？', 'mode_ura');
  else if (selMode === 'training') {   // [v2.15] トレーニング8つ（順番に解放）
    if (storyGate()) { const h = document.createElement('div'); h.className = 'tnote'; h.innerHTML = `${faceHTML('kura')}<div><b>クーラ</b>「まずはここで、サビの育て方を おぼえるぷる。<b>ぜんぶクリア</b>すると ストーリーが はじまるぷる！」</div>`; list.appendChild(h); }
    for (const td of P.trainings) { mk(td.id, `トレーニング ${td.id.slice(1)}`, td.name, save.stars[td.id] || 0, stageUnits(td), td.desc); list.lastChild.style.backgroundImage = 'url(img/mode_training.webp)'; }
  }
  else {
    for (const cd of P.challenges) if (!cd.secret) mk(cd.id, `チャレンジ ${cd.id.slice(1)}`, cd.name, save.stars[cd.id] || 0, stageUnits(cd), cd.desc);
    mk('endless', 'チャレンジ 10', '無限の試練', 0, P.endless.bossOrder.slice(0, 3), save.endlessBestWave ? `ベスト ウェーブ ${save.endlessBestWave}` : 'どこまで耐えられる？');
  }
}

// ---------------------------------------------------------------- [v2.13] 隠しステージ：あそぶ画面の何もない所を10回タップ → ひび割れ → 割れて登場
let crackN = 0, crackT = 0, crackStamps = [], crackJustOpened = false, crackAnim = 0;
// [v2.13.3] ひび・破片・ひびの向こうは画像（img/crack/）。読みこめていなければ線で描く
const CRK = { img: {}, ok: false };
function crackLoad() {
  if (CRK.ok) return; CRK.ok = true;
  ['crack1', 'crack2', 'crack3', 'beyond'].concat([...Array(12).keys()].map(i => 'shard' + i)).forEach(n => { const im = new Image(); im.src = 'img/crack/' + n + '.webp?v=' + VERSION; CRK.img[n] = im; });
}
const crkReady = (n) => { const im = CRK.img[n]; return im && im.complete && im.naturalWidth > 0 ? im : null; };
function crackCanvas() {
  let cv = $('crackCv');
  if (!cv) { cv = document.createElement('canvas'); cv.id = 'crackCv'; $('select').appendChild(cv); }
  const r = $('select').getBoundingClientRect(), dpr = Math.min(3, window.devicePixelRatio || 1);
  if (cv.width !== Math.round(r.width * dpr) || cv.height !== Math.round(r.height * dpr)) { cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr); }
  return { cv, x: cv.getContext('2d'), dpr, w: r.width, h: r.height, left: r.left, top: r.top };
}
// 線のひび（画像がないときの代わり）
function crackLines(x, y, ang, len, w, out) {
  let px = x, py = y;
  while (len > 0) {
    const st = 8 + Math.random() * 14; ang += (Math.random() - .5) * .9;
    const nx = px + Math.cos(ang) * st, ny = py + Math.sin(ang) * st;
    out.push([px, py, nx, ny, w]); px = nx; py = ny; len -= st; w *= .93;
    if (Math.random() < .14 && w > .6) crackLines(px, py, ang + (Math.random() < .5 ? -1 : 1) * (.5 + Math.random() * .6), len * .5, w * .7, out);
  }
}
function crackDraw() {
  const c = crackCanvas(), x = c.x; x.setTransform(c.dpr, 0, 0, c.dpr, 0, 0); x.clearRect(0, 0, c.w, c.h);
  if (crackN >= 6) { x.fillStyle = `rgba(0,0,0,${Math.min(.35, (crackN - 5) * .07)})`; x.fillRect(0, 0, c.w, c.h); }
  for (const st of crackStamps) {
    const im = crkReady(st.n);
    if (im) { x.save(); x.translate(st.x, st.y); x.rotate(st.rot); x.globalAlpha = st.a || 1; x.drawImage(im, -st.size / 2, -st.size / 2, st.size, st.size); x.restore(); continue; }
    if (!st.segs) { st.segs = []; for (let k = 0; k < st.lines; k++) crackLines(st.x, st.y, Math.random() * 6.3, st.size * .45, 1 + st.lines * .15, st.segs); }
    x.lineCap = 'round';
    for (const pass of [0, 1]) for (const [a, b, c2, d, w] of st.segs) { x.strokeStyle = pass ? 'rgba(235,245,255,.9)' : 'rgba(0,0,0,.55)'; x.lineWidth = pass ? w : w + 2; x.beginPath(); x.moveTo(a, b); x.lineTo(c2, d); x.stroke(); }
  }
}
// [v2.13.1] 隠しステージのカードを長押し → ひびの中にもどす（もう一度10回タップで出せる）
function secretHold(el) {
  let tm = 0, held = false;
  const stop = () => { clearTimeout(tm); el.classList.remove('holding'); };
  el.addEventListener('pointerdown', () => { held = false; el.classList.add('holding'); tm = setTimeout(() => { held = true; el.classList.remove('holding'); SFX.tap();
    askConfirmT('隠しステージを<b>ひびの中にもどす？</b><br><small>あそぶ画面の何もない所を10回タップすると、また出てくるよ</small>', 'もどす', () => { save.secretX = false; persist(); buildSelect(); toast('ひびの中に もどった……', 1600); }); }, 700); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(t => el.addEventListener(t, stop));
  el.addEventListener('click', (e) => { if (held) { e.stopImmediatePropagation(); held = false; } }, true);
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}
function crackReset() { crackN = 0; crackStamps = []; const cv = $('crackCv'); if (cv) cv.getContext('2d').clearRect(0, 0, cv.width, cv.height); }
function crackTap(e) {
  if (save.secretX || crackAnim) return;
  if (e.target.closest('button, .card, .mtab, .topbar')) return;
  crackLoad();
  const now = performance.now();
  if (now - crackT > 2500) crackReset();
  crackT = now; crackN++;
  const c = crackCanvas(), px = e.clientX - c.left, py = e.clientY - c.top, D = Math.hypot(c.w, c.h);
  if (crackN >= 3) {   // 3〜5回目：小さいひび／6〜8回目：大きいひび／9回目：画面いっぱいのクモの巣
    const n = crackN >= 9 ? 'crack3' : crackN >= 6 ? 'crack2' : 'crack1';
    const size = crackN >= 9 ? D * 1.25 : crackN >= 6 ? 240 + (crackN - 6) * 60 : 150 + (crackN - 3) * 25;
    crackStamps.push({ n, x: px, y: py, rot: Math.random() * Math.PI * 2, size, lines: 2 + crackN });
    crackDraw();
    const sel = $('select'); sel.classList.remove('crk'); void sel.offsetWidth; sel.classList.add('crk');
    noise(0.05 + crackN * 0.008, 0.06 + crackN * 0.01); beep(1800 - crackN * 90, 0.04, 'square', 0.03, 900);
  }
  if (crackN >= 10) crackShatter(px, py);
}
function crackShatter(cx, cy) {
  crackAnim = 1;
  const c = crackCanvas(), x = c.x, shards = [];
  for (let i = 0; i < 22; i++) {   // ガラスのかけらが、割れた所から飛び散る
    const sx = Math.random() * c.w, sy = Math.random() * c.h, dx = sx - cx, dy = sy - cy, dl = Math.hypot(dx, dy) || 1;
    shards.push({ n: 'shard' + (i % 12), x: sx, y: sy, sz: 40 + Math.random() * 70, vx: dx / dl * (2 + Math.random() * 4), vy: dy / dl * (2 + Math.random() * 3) - 3, rot: Math.random() * 6.3, vr: (Math.random() - .5) * .25 });
  }
  noise(0.5, 0.3); beep(220, 0.4, 'sawtooth', 0.08, 60); setTimeout(() => beep(1400, 0.25, 'triangle', 0.06, 2200), 250);
  const fl = document.createElement('div'); fl.className = 'crackflash'; $('select').appendChild(fl); setTimeout(() => fl.remove(), 700);
  const t0 = performance.now(), by = crkReady('beyond');
  const step = (t) => {
    const k = (t - t0) / 1000; x.setTransform(c.dpr, 0, 0, c.dpr, 0, 0); x.clearRect(0, 0, c.w, c.h);
    if (by) {   // ひびの向こう：一瞬見えて消える
      const a = k < .15 ? k / .15 : k < 1.1 ? 1 : Math.max(0, 1 - (k - 1.1) / .5), sc = Math.max(c.w / by.naturalWidth, c.h / by.naturalHeight) * (1.08 - k * .05);
      x.globalAlpha = a; x.drawImage(by, (c.w - by.naturalWidth * sc) / 2, (c.h - by.naturalHeight * sc) / 2, by.naturalWidth * sc, by.naturalHeight * sc); x.globalAlpha = 1;
    }
    for (const s of shards) {
      s.x += s.vx; s.y += s.vy; s.vy += .45; s.rot += s.vr;
      x.save(); x.translate(s.x, s.y); x.rotate(s.rot); x.globalAlpha = Math.max(0, 1 - k * .8);
      const im = crkReady(s.n);
      if (im) { const h = s.sz * im.naturalHeight / im.naturalWidth; x.drawImage(im, -s.sz / 2, -h / 2, s.sz, h); }
      else { x.beginPath(); x.moveTo(-s.sz / 3, -s.sz / 4); x.lineTo(s.sz / 3, -s.sz / 5); x.lineTo(0, s.sz / 3); x.closePath(); x.fillStyle = 'rgba(200,225,255,.28)'; x.fill(); x.strokeStyle = 'rgba(255,255,255,.85)'; x.lineWidth = 1.2; x.stroke(); }
      x.restore();
    }
    if (k < (by ? 1.6 : 1.2)) requestAnimationFrame(step);
    else { x.clearRect(0, 0, c.w, c.h); crackStamps = []; crackN = 0; crackAnim = 0;
      save.secretX = true; persist(); crackJustOpened = true; selMode = 'omote'; buildSelect(); $('stageList').scrollTop = 0; toast('隠しステージが あらわれた！', 2200); }
  };
  requestAnimationFrame(step);
}

// ---------------------------------------------------------------- ゲーム
let g = null, ai = null, rend = null;
let speed = 1, paused = false, running = false, acc = 0, last = 0;
let endTimer = 0, demo = false, stageId = 1, introOpen = false;
let campMode = false, holding = false, confirmedWave = 0, mconf = null;   // [v2] キャンペーン中か／宝箱の位置の確認で時間を止めているか
let warnUntil = 0, sheetTarget = null, sheetRefresh = 0;
let toastTimer = 0, goAt = 0;

function toast(msg, ms) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show'); t.classList.toggle('long', msg.length > 22);
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), ms || 1400);
}

// [ls] キャンバスは表示枠（field）いっぱい。盤面の拡大率とスクロールは rend のカメラで決める
//   reset=true（ステージ開始）：横幅いっぱいの倍率で、入口付近（いちばん上）から始める
function fitCanvas(reset) {
  if (!rend) return;
  const f = $('field');
  const w = Math.max(50, f.clientWidth), h = Math.max(50, f.clientHeight);
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  if (w !== rend.vw || h !== rend.vh || dpr !== rend.dpr) rend.resize(w, h, dpr);
  // [v2] 大きな盤面：はじめは入口のまわりが見やすい倍率（zr.init）で、入口を横の真ん中・いちばん上から
  // [pt] 縦画面（盤面が縦長）：入口付近を 1マス30〜36px で見せる
  if (reset) { const zr = rend.zoomRange(); rend.S = h > w ? Math.max(zr.min, Math.min(zr.max, Math.max(30, Math.min(36, Math.round(w / 11.5))))) : Math.floor(zr.init); rend.camX = 0; rend.camY = 0; rend.clampCam(); if (g) { rend.centerOn(g.ent.x, 0, .5, 0); rend.camY = 0; rend.clampCam(); } }
  rend.commitZoom();
  syncZoomBtns();
}
function syncZoomBtns() {
  if (!rend) return;
  const zr = rend.zoomRange();
  $('zIn').disabled = rend.S >= zr.max - .5; $('zOut').disabled = rend.S <= zr.min + .5;
}
// ズームの確定（指を離して少ししてからレイヤーを描き直す）
let zoomTimer = 0;
function zoomSoon() { clearTimeout(zoomTimer); zoomTimer = setTimeout(() => { rend.commitZoom(); syncZoomBtns(); if (tut) placeTut(); }, 160); }
function zoomBy(f) {
  const zr = rend.zoomRange();
  // 全体表示から横幅いっぱい・最大へ、だいたい3段で届く刻み
  rend.zoomAt(Math.round(rend.S * f), rend.vw / 2, rend.vh / 2); zoomSoon(); syncZoomBtns();
  return zr;
}
function zoomFit() { const zr = rend.zoomRange(); rend.zoomAt(zr.min, rend.vw / 2, rend.vh / 2); rend.commitZoom(); syncZoomBtns(); if (tut) placeTut(); }
// なめらかにスクロール（カメラ追従は控えめ：宝箱ボタンと、宝箱がつかまれて画面の外にいるときだけ）
let camAnim = null;
function panTo(x, y, fy) {
  const [px, py] = rend.cellPt(x, y);
  camAnim = { t0: performance.now(), dur: 380, sx: rend.camX, sy: rend.camY, tx: rend.camX + px - rend.vw / 2, ty: rend.camY + py - rend.vh * (fy == null ? .5 : fy) };
}
function stepCam(now) {
  if (!camAnim) return;
  const p = Math.min(1, (now - camAnim.t0) / camAnim.dur), e = 1 - Math.pow(1 - p, 3);
  rend.camX = camAnim.sx + (camAnim.tx - camAnim.sx) * e; rend.camY = camAnim.sy + (camAnim.ty - camAnim.sy) * e; rend.clampCam();
  if (p >= 1) camAnim = null;
}
function cellOnScreen(x, y, m) { const [px, py] = rend.cellPt(x, y); m = (m || 0) * rend.S; return px >= m && py >= m && px <= rend.vw - m && py <= rend.vh - m; }

function startStage(id, opts) {
  opts = opts || {};
  stageId = id;
  demo = !!opts.demo;
  const seed = Q.get('seed') ? Number(Q.get('seed')) : (Math.random() * 1e9) >>> 0;
  campMode = !!opts.campaign;
  g = C.createGame({ stage: id, seed, snapshot: opts.snapshot || null });
  holding = false; confirmedWave = 0; closeMasterConfirm(true);
  const aiName = opts.ai || null;
  ai = aiName ? A.create(aiName, g) : null;
  show('game');
  if (!rend) rend = new R.Renderer($('cv'));
  rend.view = false; rend.moveMode = false; rend.sel = null; rend.selCell = -1;
  rend.g = g;
  rend.terr = null; camAnim = null;
  fitCanvas(true);
  rend.setGame(g);
  speed = opts.speed || 1; paused = false; acc = 0; endTimer = 0; warnUntil = 0;
  hideSheet(); $('pause').classList.remove('show'); closeConfirm(); endTut(false);
  $('edgewarn').classList.remove('on'); $('warnmsg').classList.remove('show');
  $('btnView').classList.remove('on'); $('btnMove').classList.remove('on');
  hudCache = {}; lastDigTick = 0; nudgeToastAt = -1; nudgeCount = 0; $('hudPower').classList.remove('nudge');
  const sd = g.stageDef;
  $('hudName').innerHTML = id === 'endless' ? `<b>∞</b>無限の試練` : id === 'cx' ? `<b>？</b>${sd.name}` : String(id)[0] === 'c' ? `<b>C${id.slice(1)}</b>${sd.name}` : String(id)[0] === 't' ? `<b>T${id.slice(1)}</b>${sd.name}` : `<b>S${id}</b>${sd.name}`;
  $('btnGo').style.visibility = sd.goal ? 'hidden' : '';   // [v2.10] 目標つきチャレンジは侵入なし
  $('mini').classList.toggle('small', innerHeight < 360);
  syncSkillBtn();
  if (opts.skipIntro) { running = true; introOpen = false; $('intro').classList.remove('show'); }
  else {
    running = false; introOpen = true; $('intro').classList.remove('show');
    // [v2.1] ステージの前の会話（キャンペーン：はじめて入るとき・つづきから。やり直しでは出さない）→ ステージ紹介
    const pre = opts.story && !demo ? STORY.pre[id] : null;
    if (pre) talk(pre, showIntro); else showIntro();
  }
  if (demo) toast('デモプレイ中（AIが遊んでいます）', 2500);
  bookStartGame();
}
function showIntro() {
  if (!g) return;
  const id = stageId, sd = g.stageDef, fid = founderOf(g), F = FOUNDER[fid], sk = P.founders[fid];
  $('introName').textContent = id === 'endless' ? '無限の試練' : id === 'cx' ? `隠しステージ　${sd.name}` : String(id)[0] === 'c' ? `チャレンジ${id.slice(1)}　${sd.name}` : String(id)[0] === 't' ? `${id.slice(1)}. ${sd.name}` : `ステージ${id}　${sd.name}`;
  $('introPower').innerHTML = `ハンマー <b style="color:#ffe08a;font-size:20px">${g.digPower}</b>　${sd.goal ? '制限時間' : '準備'} ${C.prepOf(g) / 10}秒`;
  const cp = g.campaign;
  const noFoe = !!(sd && sd.goal && !(sd.waves && sd.waves.length)); document.body.classList.toggle('nofoe', noFoe);   // [v2.16.5] ひよっこが来ないステージ
  if (noFoe && String(id)[0] !== 't') {
    $('introGoal').innerHTML = `<div class="tgoal"><small>やること</small><b>${sd.desc}</b></div><div class="ttip">${faceHTML(fid)}<div><small>試練の担当</small><b style="color:${F.color}">${F.name}</b>「ひよっこは来ないよ。サビを育てることに集中しよう！」</div></div>`;
    $('intro').classList.add('show'); return;
  }
  if (String(id)[0] === 't') {   // [v2.15.1] トレーニング：やることとコツだけ（担当・スキルは出さない）
    $('introPower').innerHTML = `ハンマー <b style="color:#ffe08a;font-size:20px">${g.digPower}</b>　${sd.goal ? '制限時間' : '準備'} ${C.prepOf(g) / 10}秒`;
    $('introGoal').innerHTML = `<div class="tgoal"><small>やること</small><b>${sd.desc}</b></div>` +
      `<div class="ttip">${faceHTML('kura')}<div><small>クーラのコツ</small>${sd.tip}</div></div>`;
    $('intro').classList.add('show'); return;
  }
  $('introGoal').innerHTML = `<div class="tanto">${faceHTML(fid)}<div><small>試練の担当</small><b style="color:${F.color}">${F.name}</b>　スキル「${sk.skill}」<br><small>${sk.desc}（1回だけ）</small></div></div>` +
    // [v2] キャンペーンの2ステージ目から：引き継いだ塔のようす
    (campMode && cp && cp.stage > 1
    ? `<div class="carry"><b>前のステージの塔をそのまま引き継いだよ！</b><br>通路はそのまま・サビ<b>${g.monsters.length}匹</b>${cp.trimmed ? `（多すぎた${cp.trimmed}匹は部品にもどった）` : ''}・宝箱も同じ場所。` +
      `${cp.veins ? `通路の近くに<b>新しい鉱脈が${cp.veins}か所</b>見つかった。` : ''}${cp.cheer ? `サビが少ないので応援のハンマー +${cp.cheer}。` : ''}</div>` : '') + (GOALS[id] || g.stageDef.desc || '') + (sd.tip ? `<div class="ttip"><b style="color:${F.color}">${F.name}</b>「${sd.tip}」</div>` : '');
  $('intro').classList.add('show');   // M1: 自動では閉じない（タップでスタート）
}
// [v2.1] スキルボタン：担当の顔＋スキルの短い名前
function syncSkillBtn() {
  if (!g) return;
  const fid = founderOf(g);
  if (hudCache.skf === fid) return;
  hudCache.skf = fid;
  $('btnSkill').innerHTML = faceHTML(fid, 'btn') + `<span class="skn">${FOUNDER[fid].short}</span>`;
  $('btnSkill').setAttribute('aria-label', `スキル ${P.founders[fid].skill}`);
}
function closeIntro() {
  if (!introOpen || !$('intro').classList.contains('show')) return;
  introOpen = false; $('intro').classList.remove('show');
  if (stageId === 1 && !save.tutorialDone && !ai) startTut();
  else running = true;
}

// ---------------------------------------------------------------- S1 チュートリアル（H2：操作を待つ形）
// 手順: dig1 ここを壊す → vein 鉱脈まで通路をのばして壊す → move 宝箱を奥へ → go 侵入開始 → during 侵入中も壊せる
// dig1〜move の間は時間が止まる（running=false）。壊す・宝箱いどう はそのまま使える。
let tut = null;
const TUT_STEPS = ['dig1', 'vein', 'move', 'go', 'during'];
const tapWord = () => save.settings.careful ? '<b>2回タップ</b>（1回目で選んで、2回目で壊す）' : '<b>タップ</b>';
function entDist() { return C.distMap(g, g.ent.y * g.W + g.ent.x, 'i'); }
function adjDug(x, y) { for (let k = 0; k < 4; k++) { const c = g.cells[(y + C.DY[k]) * g.W + x + C.DX[k]]; if (c === C.T.DUG || c === C.T.ENTRANCE) return true; } return false; }
// いちばん近い「want(生まれる種類) を満たす壁」までの壊す道（壁1・岩3 の重みで最短）。返り値は壊す順のセル列
// ①は「何か生まれる壁」、②は「ボルトワームが生まれる鉱脈」
function tutPath(want) {
  const W = g.W, N = g.N, dist = new Float64Array(N).fill(Infinity), prev = new Int32Array(N).fill(-1), done = new Uint8Array(N);
  for (let i = 0; i < N; i++) if (g.cells[i] === C.T.DUG || g.cells[i] === C.T.ENTRANCE) dist[i] = 0;
  for (;;) {
    let c = -1, cv = Infinity;
    for (let i = 0; i < N; i++) if (!done[i] && dist[i] < cv) { cv = dist[i]; c = i; }
    if (c < 0) return null;
    done[c] = 1;
    const cx = c % W, cy = (c / W) | 0;
    if (g.cells[c] === C.T.SOIL && want(C.previewVals(P, g.iron[c], g.charge[c]))) {
      const path = []; for (let i = c; i >= 0 && dist[i] > 0; i = prev[i]) path.unshift(i);
      return path;
    }
    for (let k = 0; k < 4; k++) {
      const nx = cx + C.DX[k], ny = cy + C.DY[k];
      if (nx < 1 || ny < 1 || nx > W - 2 || ny > g.H - 2) continue;
      const ni = ny * W + nx, t = g.cells[ni];
      if (t !== C.T.SOIL && t !== C.T.ROCK) continue;
      const w = t === C.T.ROCK ? 3 : 1;
      if (cv + w < dist[ni]) { dist[ni] = cv + w; prev[ni] = c; }
    }
  }
}
// ③：宝箱を動かす目安のマス（入口からいちばん遠い通路）
function tutDeepCell() {
  const d = entDist(); let best = -1, bv = -1;
  for (let i = 0; i < g.N; i++) if (g.cells[i] === C.T.DUG && d[i] > bv) { bv = d[i]; best = i; }
  return best;
}
const TUT_MIN_DEPTH = 5;   // 入口からこのマス数以上はなれたら「奥」とみなす
const WANT1 = (k) => k === 'sabigoro' || k === 'hibana', WANT2 = (k) => k === 'nejimushi';
function startTut() { tut = { step: 'dig1', target: -1, path: null, timer: 0 }; running = false; $('tut').classList.add('show'); tutRefresh(); }
function endTut(done) {
  if (tut) clearTimeout(tut.timer);
  tut = null; if (rend) rend.tutCell = -1;
  $('tut').classList.remove('show', 'strong');
  $('hudPower').classList.remove('nudge'); hudCache.nudge = false;
  for (const b of document.querySelectorAll('.hint')) b.classList.remove('hint');
  if (done) { save.tutorialDone = true; persist(); }
}
function tutGo(step, delay) {
  if (!tut) return;
  clearTimeout(tut.timer);
  const f = () => { if (!tut) return; tut.step = step; if (step === 'go') running = true; tutRefresh(); };
  if (delay) tut.timer = setTimeout(f, delay); else f();
}
function tutSay(html, nx) {
  const n = TUT_STEPS.indexOf(tut.step) + 1;
  const mini = tut.step === 'go' || tut.step === 'during';
  $('tutStep').textContent = mini ? `${'①②③④⑤'[n - 1]}` : `チュートリアル ${n}/${TUT_STEPS.length}`;
  $('tutSkip').textContent = tut.step === 'during' ? 'とじる' : 'スキップ';
  $('tutTx').innerHTML = html; $('tutNx').style.display = nx ? '' : 'none';
}
function tutRefresh() {
  if (!tut || !g) return;
  for (const b of document.querySelectorAll('.hint')) b.classList.remove('hint');
  rend.tutCell = -1;
  const st = tut.step;
  if (st === 'dig1') {
    tut.path = tutPath(WANT1) || tutPath((k) => !!k);
    if (!tut.path || !tut.path.length) { tutGo('vein'); return; }
    tut.target = tut.path[0];
    rend.tutCell = tut.target;
    const first = tut.path.length === 1 || !tut.started;
    tut.started = true;
    tutSay(first
      ? `まずは壊してみよう！ 矢印のマスを${tapWord()}。壊せるのは <b>通路のとなり</b> だけ。鉄のかけら（オレンジ）や電気の結晶（水色）が多い壁を壊すと <b>サビたち</b> が生まれるよ。<small>（チュートリアルのあいだは時間が止まっているよ）</small>`
      : `その調子！ 矢印のマスを壊して通路をのばそう。養分の多い壁まであと ${tut.path.length} マス。`);
  } else if (st === 'vein') {
    tut.path = tutPath(WANT2);
    if (!tut.path || !tut.path.length) { tutGo('move'); return; }
    tut.target = tut.path[0];
    rend.tutCell = tut.target;
    const left = tut.path.length;
    tutSay(left > 1
      ? `<b>色の濃い壁</b>は <b>養分の多い壁</b>ぷる。でも壊せるのは <b>通路のとなり</b>だけ。矢印のマスを順に壊して、その壁まで通路をのばそう！（あと ${left} マス）`
      : `養分の多い壁のとなりまで来た！ その壁を壊すと、強い <b>${MN('nejimushi')}</b>が生まれるよ。`);
  } else if (st === 'move') {
    $('btnMove').classList.add('hint');
    if (rend.moveMode) { tut.target = tutDeepCell(); rend.tutCell = tut.target; }
    tutSay(rend.moveMode
      ? '通路の<b>奥</b>（矢印のマス など）をタップして、宝箱をそこへ置こう。'
      : `ひよっこは <b>宝箱</b>（中は図面）を持ち上げて入口へ運ぼうとする。運ばれたら負けぷる！ <b>「宝箱いどう」</b>を押して、宝箱を通路の奥へ置こう。<small>（宝箱を動かせるのは準備中とウェーブの合間だけ）</small>`);
  } else if (st === 'go') {
    $('btnGo').classList.add('hint');
    // [QA] すぐ押すと サビ2〜3匹で侵入になり負けやすいので、先に壊すことをすすめる
    tutSay(`準備OK！ ここから時間が進むよ。<b>枠が光る壁</b>をもっと壊してサビを増やそう（5匹くらい）。準備ができたら<b>「侵入開始」</b>！`);
  } else if (st === 'during') {
    // [r2] いちばん大事なコツ：侵入中も壊して生き物を足し続ける
    tutSay(`<b>だいじ！ 侵入中も壊せる！</b> 枠が光る壁を壊してサビを足し続けよう。ピンチはクーラの「${FOUNDER.kura.short}」！`, true);
    $('hudPower').classList.add('nudge');
    tut.timer = setTimeout(() => endTut(true), 11000);
  }
  placeTut();
}
// 吹き出しが目標のマスを隠さないように上下を切り替える
function placeTut() {
  if (!tut) return;
  const el = $('tut');
  // ④⑤は盤面をふさがないよう、1行の小さな吹き出しを夜空の上に出す
  const mini = tut.step === 'go' || tut.step === 'during';
  el.classList.toggle('mini', mini);
  el.classList.toggle('strong', tut.step === 'during');
  if (mini) { el.classList.add('top'); return; }
  if (rend.tutCell < 0) { el.classList.remove('top'); return; }
  // [ls] 拡大中でも、矢印のマスが見えるようにスクロールし、吹き出しが矢印とマスを隠さない側（上 or 下）に出す。
  //      どちらでも隠れるときは、盤面をスクロールして吹き出しのない所へマスを動かす
  const tx = rend.tutCell % g.W, ty = (rend.tutCell / g.W) | 0;
  rend.ensureVisible(tx, ty, 2);
  const f = $('field').getBoundingClientRect(), S = rend.S;
  const cover = (isTop) => { el.classList.toggle('top', isTop); const r = el.getBoundingClientRect(); return r.height ? [r.top - f.top - 6, r.bottom - f.top + 6] : [0, 0]; };
  const need = () => { const [, py] = rend.cellPt(tx, ty); return [py - S * 1.45, py + S * .55]; };   // マス＋上の矢印
  const ovl = (a, b) => Math.max(0, Math.min(a[1], b[1]) - Math.max(a[0], b[0]));
  const cb = cover(false), ct = cover(true), n = need();
  const ob = ovl(n, cb), ot = ovl(n, ct);
  const useTop = ot < ob;
  const c = useTop ? ct : cb;
  el.classList.toggle('top', useTop);
  if (Math.min(ob, ot) > 0) {
    // 吹き出しの反対側へマスを動かす（盤面の端で動かせなければそのまま）
    if (useTop) rend.pan(0, c[1] - n[0]); else rend.pan(0, c[0] - n[1]);
  }
}
// 壊したあとに呼ぶ
function tutAfterDig(i, r) {
  if (!tut) return;
  if (tut.step === 'dig1') {
    if (r.spawned) { tutSay(`やった！ <b>${MN(r.spawned)}</b> が生まれた！ ${KIND_TX[r.spawned]}`); rend.tutCell = -1; tutGo('vein', 2200); }
    else tutRefresh();
  } else if (tut.step === 'vein') {
    if (r.spawned === 'nejimushi') { tutSay(`<b>${MN('nejimushi')}</b>が生まれた！ ${MN('sabigoro')}を食べて育ち、ひよっことも戦うよ。`); rend.tutCell = -1; tutGo('move', 1800); }
    else tutRefresh();
  }
}
// チュートリアル中に壊してよいか（false なら案内を出す）
function tutAllowDig(i) {
  if (!tut || (tut.step !== 'dig1' && tut.step !== 'vein')) return !tut || tut.step !== 'move';
  return i === tut.target;
}
function tutAfterMove(ok) {
  if (!tut || tut.step !== 'move') return;
  if (!ok) { tutRefresh(); return; }
  const ma = g.master, d = entDist()[ma.homeY * g.W + ma.homeX];
  if (d < TUT_MIN_DEPTH) { toast('もっと奥へ動かそう！', 1500); tutRefresh(); return; }
  tutSay('いいね！ 宝箱が奥にあると、ひよっこが見つけるまで時間がかかるぷる。'); rend.tutCell = -1;
  tutGo('go', 1500);
}

// HUD
let hudCache = {};
function setText(id, v) { if (hudCache[id] !== v) { hudCache[id] = v; $(id).innerHTML = v; } }
function fmt(sec) { sec = Math.max(0, Math.ceil(sec)); return `${(sec / 60) | 0}:${String(sec % 60).padStart(2, '0')}`; }
function updateHud() {
  const pw = g.digPower;
  if (hudCache.pw !== pw) {
    const el = $('hudPower');
    if (hudCache.pw != null && pw > hudCache.pw) { el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); }
    hudCache.pw = pw; $('hudPowerV').textContent = pw; el.classList.toggle('low', pw < 5);
  }
  let ph;
  if (g.status === 'prep') {
    const n = g.endless ? (P.endless.countBase) : (g.stageDef.waves[0] ? g.stageDef.waves[0].units.length : 0);
    const gp = C.goalProgress(g);   // [v2.10] 目標つきチャレンジ：残り時間と進み具合
    ph = gp ? `<span class="tag prep">${art2('hourglass', 'hic')}のこり</span>${fmt((C.prepOf(g) - g.tick) / 10)} ／ ${gp.parts ? gp.parts.map((q, i) => `${['壊す', 'スライム'][i] || '目標'} <b>${q.now}/${q.n}</b>`).join(' ') : `目標 <b>${gp.now}/${gp.n}</b>`}`
      : `<span class="tag prep">${art2('hourglass', 'hic')}準備</span>${holding && C.prepEndsNext(g) ? '0:00' : fmt((C.prepOf(g) - g.tick) / 10)} ／ 次のひよっこ ${n}人`;
  } else {
    const wi = C.waveInfo(g);
    if (g.endless) ph = `<span class="tag inv">WAVE ${wi.cur}</span>のこり ${art2('chick', 'hic')}${wi.left}人 ／ 次まで ${fmt((g.endlessNextAt - (g.tick - g.invasionStart)) / 10)}`;
    else {
      if (hudCache.wv !== wi.cur) { if (hudCache.wv != null && wi.cur > 1) waveBan(wi.cur); hudCache.wv = wi.cur; }
      ph = `<span class="tag inv">WAVE ${Math.max(1, wi.cur)}/${wi.total}</span>のこり ${art2('chick', 'hic')}${wi.left}人`;
    }
  }
  setText('hudPhase', ph);
  setText('hudPop', `${art2('sabi', 'hic')}サビ ${g.monsters.length}`);
  // [ls] 侵入中はひよっこの名前とHPを横に並べる（0.25秒ごとに更新）
  const nowH = performance.now();
  if (!hudCache.foeAt || nowH - hudCache.foeAt > 250) {
    hudCache.foeAt = nowH;
    const its = g.intruders.filter(it => it.hp > 0 && !it.gone);
    const html = its.slice(0, 8).map(it => {
      const col = it.isBoss ? '#f0c040' : P.classes[it.cls].color, hp = Math.max(0, Math.round(100 * it.hp / it.maxHp));
      const ci = R.uiIconURL('cls_' + it.cls), fu = R.faceURL(it.cid);   // [v2.3] 職業バッジの画像／[v2.5] 顔（img/face）があれば顔
      return `<span class="foe${it.isBoss ? ' boss' : ''}${it.state === 'grab' || it.state === 'carry' ? ' grab' : ''}">${fu ? `<i class="ci fc" style="background-image:url(${fu});border-color:${col}"></i>` : ci ? `<i class="ci" style="background-image:url(${ci});border-color:${col}"></i>` : `<i style="background:${col}"></i>`}${it.name}<small class="lvn">Lv${it.lv || 1}</small><b class="hpn" style="color:${hp > 50 ? '#7dff8a' : hp > 25 ? '#ffd24a' : '#ff6a5a'}">♥${Math.max(0, Math.ceil(it.hp))}</b></span>`;
    }).join('') + (its.length > 8 ? `<span class="foe">ほか${its.length - 8}人</span>` : '');
    setText('hudFoes', html);
  }
  const ma = g.master;
  // [v2.1] 宝箱を動かせるのは準備中と、ウェーブの合間（塔の中にひよっこがいない）だけ
  const can = (g.status === 'prep' || g.status === 'invasion') && ma.state !== 'grabbed' && ma.state !== 'carried' && C.canTeleportMaster(g);
  if (hudCache.mv !== can) { hudCache.mv = can; $('btnMove').disabled = !can; if (!can) setMoveMode(false); }
  const sk = g.status === 'invasion' && g.skillLeft > 0;
  if (hudCache.sk !== sk) { hudCache.sk = sk; $('btnSkill').disabled = !sk; }
  syncSkillBtn();
  // [r2] 準備中は「スキル」の場所に「↶ もどす」（直前1回の壊しを取り消す）
  const prep = g.status === 'prep';
  if (hudCache.prepBtn !== prep) { hudCache.prepBtn = prep; $('btnUndo').style.display = prep ? '' : 'none'; $('btnSkill').style.display = (prep || String(stageId)[0] === 't' || document.body.classList.contains('nofoe')) ? 'none' : ''; }   // [v2.15.1] トレーニングはスキルなし
  if (prep) { const u = C.canUndo(g).ok && !ai; if (hudCache.un !== u) { hudCache.un = u; $('btnUndo').disabled = !u; } }
  updateNudge();
  const go = g.status === 'prep';
  if (hudCache.go !== go) { hudCache.go = go; $('btnGo').style.display = go ? '' : 'none'; }
  setText('spdV', '×' + speed);
  const danger = ma.state === 'grabbed' || ma.state === 'carried';
  if (hudCache.danger !== danger) { hudCache.danger = danger; $('edgewarn').classList.toggle('on', danger); if (!danger) $('warnmsg').classList.remove('show'); }
  if (danger && performance.now() > warnUntil) $('warnmsg').classList.remove('show');
}

// [r2] 侵入中、ハンマーが余っていて しばらく壊していないときの さりげない促し
let lastDigTick = 0, nudgeToastAt = -1, nudgeCount = 0;
function spawnableCount() {
  let n = 0;
  for (let y = 1; y < g.H - 1; y++) for (let x = 1; x < g.W - 1; x++) if (C.previewDig(g, x, y) && C.canDig(g, x, y).ok) { if (++n >= 3) return n; }
  return n;
}
function updateNudge() {
  if (tut && tut.step === 'during') return;
  const el = $('hudPower');
  let on = false;
  if (g.status === 'invasion' && !ai && g.digPower >= NUDGE_POWER && g.tick - lastDigTick >= NUDGE_IDLE) {
    if (hudCache.nudgeT == null || g.tick - hudCache.nudgeT >= 10) { hudCache.nudgeT = g.tick; hudCache.nudgeOK = spawnableCount() > 0; }
    on = hudCache.nudgeOK;
  }
  if (hudCache.nudge !== on) { hudCache.nudge = on; el.classList.toggle('nudge', on); }
  if (on && nudgeCount < 2 && (nudgeToastAt < 0 || g.tick - nudgeToastAt >= 450)) {
    nudgeToastAt = g.tick; nudgeCount++;
    toast(`ハンマーが ${g.digPower} 残ってるよ！ 枠が光る壁を壊してサビを足そう`, 2600);
  }
}
const NUDGE_POWER = 6, NUDGE_IDLE = 150;   // 6以上残して 15秒 壊していない

function setMoveMode(on) {
  if (!rend) return;
  const was = rend.moveMode;
  rend.moveMode = on; $('btnMove').classList.toggle('on', on);
  if (on && !(mconf && mconf.moving)) toast('宝箱をどこに動かす？ 通路をタップ', 1600);
  if (tut && tut.step === 'move' && was !== on) tutRefresh();
}

function cutin(img, line, sub, boss, team) {
  const c = $('cutin');
  c.classList.remove('show', 'boss', 'founder', 'team'); void c.offsetWidth;
  c.querySelector('img').src = 'img/' + (team ? FOUNDER.fairy.img : img) + '.webp';
  c.querySelector('.team').innerHTML = team ? F_IDS.map(k => `<img src="img/${FOUNDER[k].img}.webp" alt="" class="t-${k}">`).join('') : '';
  c.querySelector('.line').innerHTML = (sub ? `<small>${sub}</small>` : '') + line;
  if (boss === true) c.classList.add('boss');
  if (boss === 'founder') c.classList.add('founder');
  if (team) c.classList.add('team');
  c.classList.add('show');
  const ms = boss === 'founder' ? 1900 : 1250;
  clearTimeout(cutin._t); cutin._t = setTimeout(() => c.classList.remove('show'), ms);
}

function handleEvents(now) {
  const evs = g.events;
  let digS = false, birthS = false;
  for (const e of evs) {
    rend.ev(e, now);
    bookEvent(e);   // [v2.5] 図鑑・きろく
    switch (e.type) {
      case 'dig': digS = true; lastDigTick = g.tick; break;
      case 'undo': SFX.tap(); break;
      case 'call': { const c = g.intruders.find(i => i.id === e.id); toast(`${c ? c.name : '斥候'}が 近くの仲間に宝箱の場所を知らせた！`, 1800); break; }
      case 'skillback': toast(`ボスのウェーブ！ 担当が${FOUNDER[e.founder] ? FOUNDER[e.founder].name : ''}に交代。スキルが1回分もどった`, 2200); syncSkillBtn(); break;
      case 'spawn': case 'birth': case 'evolve': birthS = true; break;
      case 'knockout': SFX.ko(); break;
      case 'grab':
        SFX.grab(); warnUntil = performance.now() + 2200;
        $('warnmsg').innerHTML = art2('warn', 'wic') + '宝箱がつかまった！'; $('warnmsg').classList.add('show');
        if (navigator.vibrate) try { navigator.vibrate([80, 60, 80]); } catch (er) { /* 無視 */ }
        // [ls] カメラ追従は控えめ：宝箱が画面の外にいるときだけ、そこへ1回スクロール（指で操作中はしない）
        if (!pdown && !pinch && !cellOnScreen(g.master.x, g.master.y, .5)) panTo(g.master.x, g.master.y);
        break;
      case 'drop': toast('宝箱を取りもどした！ その場に置かれたよ', 1600); break;
      case 'boss': cutin(e.cid, e.line ? '「' + e.line + '」' : P.chars[e.cid].name, (e.title ? e.title + '　' + P.chars[e.cid].name : BOSS_SUB[e.cid]) || 'ボス登場！', true); break;
      case 'chant': toast(`${e.name}が 復活の呪文を となえはじめた！ 止めるなら今！`, 2200); break;   // [v2.8.3]
      case 'chantbreak': toast('詠唱を止めた！', 1000); break;
      case 'revive': if (e.by) toast(`${e.name}が 復活した！`, 1600); break;
      case 'enter': if (e.line) cutin(e.cid, '「' + e.line + '」', (e.title ? e.title + '　' : '') + e.name, false); break;   // [v2.8] 登場のセリフ
      // [v2.1] 試練の担当のスキル：本人の絵とセリフのカットイン
      case 'skill': { SFX.skill(); const F = FOUNDER[e.founder] || FOUNDER.kura; cutin(F.img, '「' + e.line + '」', `${F.name}のスキル「${e.skill}」`, 'founder', !!F.team); break; }
      case 'thunder': { const f = $('flash'); f.classList.remove('go'); void f.offsetWidth; f.classList.add('go'); break; }
      case 'invasion':
        lastDigTick = g.tick; goAt = performance.now();
        // [r2] はじめての侵入では「侵入中も壊せる」を強く伝える（チュートリアル中は吹き出しで伝える）
        if (!save.invTip && !ai && !tut) { save.invTip = true; persist(); toast('ひよっこがやってきた！ 侵入中も壊せるよ。ハンマーでサビを足し続けよう！', 3800); }
        else toast(g.endless ? 'ウェーブ開始！' : 'ひよっこがやってきた！', 1500);
        waveBan(1); hideSheet(); closeConfirm();   // M3: 侵入開始でシートを閉じる
        if (tut) { if (tut.step !== 'during') { running = true; tutGo('during'); } }
        break;
      case 'wave': waveBan(e.n); if (e.n > 1) toast(`WAVE ${e.n}！ ハンマー +${e.bonus}` + (e.veins ? `・新しい鉱脈 +${e.veins}` : ''), 1800); break;
      case 'won': case 'lost': endTimer = now + 1600; (e.type === 'won' ? SFX.win : SFX.lose)(); break;
    }
  }
  bookScan();   // [v2.5] 塔に入ってきたひよっこを図鑑に登録
  if (digS) SFX.dig();
  if (birthS) SFX.birth();
  evs.length = 0;
}

// [v2.5] WAVE の帯（ribbon）
function waveBan(n) {
  const el = $('waveban'); if (!el) return;
  const wi = g ? C.waveInfo(g) : null;
  el.textContent = g && !g.endless && wi ? `WAVE ${n}/${wi.total}` : `WAVE ${n}`;
  el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
}
function frame(now) {
  requestAnimationFrame(frame);
  if (cur !== 'game' || !g) { last = now; return; }
  const dt = Math.min(250, now - (last || now)); last = now;
  if (running && !paused && !holding && (g.status === 'prep' || g.status === 'invasion')) {
    bookPlayTime(dt);
    acc += dt * speed;
    let n = 0;
    while (acc >= P.tickMs && n < 80) {
      // [v2] 侵入が始まる直前（準備時間が0になる／毎ウェーブ確認ONなら次のウェーブの直前）は、時間を止めて宝箱の位置を確認する
      const why = confirmNeeded();
      if (why) { acc = 0; openMasterConfirm(why); break; }
      if (ai && g.tick % 10 === 0) ai.think(g);
      C.step(g); acc -= P.tickMs; n++;
      if (g.status === 'won' || g.status === 'lost') { acc = 0; break; }
      if (g.upgDue > 0) { acc = 0; endlessUpgrade(); break; }   // [v2.3] 無限の試練：ボスを倒したら強化画面
    }
    if (n >= 80) acc = 0;
  }
  handleEvents(now);
  stepCam(now);
  const frac = (running && !paused && !holding) ? Math.min(1, acc / P.tickMs) : 0;
  rend.draw(g.tick + frac, now);
  drawMini(now);
  updateHud();
  if (sheetTarget && now > sheetRefresh) { sheetRefresh = now + 250; renderSheet(); placeSheet(); }
  if (endTimer && now > endTimer) { endTimer = 0; afterGame(); }
}

// ---------------------------------------------------------------- 入力
// [ls] 1本指：短いタップ＝壊す／選ぶ、長押し＝中身を見る、ドラッグ＝盤面を動かす。2本指：ピンチで拡大縮小（中心が基準）
//      タップ扱いは「動いた距離が TAP_MOVE 未満、かつ TAP_MS 未満」のときだけ（ドラッグと区別）
const TAP_MOVE = 12, TAP_MS = 450;
let pdown = null, lpTimer = 0, pinch = null;
const ptrs = new Map();
function evCell(e) {
  const r = $('cv').getBoundingClientRect();
  return rend.toCell(e.clientX - r.left, e.clientY - r.top);
}
function pinchInfo() {
  const a = [...ptrs.values()], r = $('cv').getBoundingClientRect();
  return { d: Math.max(10, Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y)), cx: (a[0].x + a[1].x) / 2 - r.left, cy: (a[0].y + a[1].y) / 2 - r.top };
}
function onDown(e) {
  if (!g) return;
  e.preventDefault();
  audio();
  try { $('cv').setPointerCapture(e.pointerId); } catch (er) { /* 合成イベントなど */ }
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  camAnim = null;
  if (ptrs.size >= 2) {
    // 2本目の指：タップ・長押しは取り消してピンチへ
    clearTimeout(lpTimer); pdown = null;
    const pi = pinchInfo(); pinch = { d0: pi.d, S0: rend.S, cx: pi.cx, cy: pi.cy };
    return;
  }
  const r = $('cv').getBoundingClientRect();
  pdown = { id: e.pointerId, x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, t: performance.now(), long: false, drag: false, cell: evCell(e), px: e.clientX - r.left, py: e.clientY - r.top };
  clearTimeout(lpTimer);
  lpTimer = setTimeout(() => { if (pdown && !pdown.drag) { pdown.long = true; longPress(pdown.cell); } }, 400);
}
function onMove(e) {
  if (!ptrs.has(e.pointerId)) return;
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinch && ptrs.size >= 2) {
    const pi = pinchInfo();
    rend.pan(pi.cx - pinch.cx, pi.cy - pinch.cy);                       // 2本指の移動でスクロール
    rend.zoomAt(pinch.S0 * pi.d / pinch.d0, pi.cx, pi.cy);              // 中心を基準に拡大縮小
    pinch.cx = pi.cx; pinch.cy = pi.cy;
    syncZoomBtns();
    return;
  }
  if (!pdown || pdown.id !== e.pointerId) return;
  if (!pdown.drag && Math.hypot(e.clientX - pdown.x, e.clientY - pdown.y) >= TAP_MOVE && !pdown.long) { pdown.drag = true; clearTimeout(lpTimer); }
  if (pdown.drag) { rend.pan(e.clientX - pdown.lx, e.clientY - pdown.ly); }
  pdown.lx = e.clientX; pdown.ly = e.clientY;
}
function onUp(e) {
  ptrs.delete(e.pointerId);
  if (pinch) { if (ptrs.size < 2) { pinch = null; zoomSoon(); } return; }
  if (!pdown || pdown.id !== e.pointerId) return;
  clearTimeout(lpTimer);
  const d = Math.hypot(e.clientX - pdown.x, e.clientY - pdown.y);
  if (!pdown.long && !pdown.drag && d < TAP_MOVE && performance.now() - pdown.t < TAP_MS) tap(pdown.cell, pdown.px, pdown.py);
  pdown = null;
}
function onCancel(e) { clearTimeout(lpTimer); pdown = null; if (e) ptrs.delete(e.pointerId); if (ptrs.size < 2 && pinch) { pinch = null; zoomSoon(); } }
function onWheel(e) {
  if (!g) return;
  e.preventDefault();
  const r = $('cv').getBoundingClientRect();
  if (e.ctrlKey || Math.abs(e.deltaY) >= Math.abs(e.deltaX)) rend.zoomAt(rend.S * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - r.left, e.clientY - r.top);
  else rend.pan(-e.deltaX, 0);
  syncZoomBtns(); zoomSoon();
}
function longPress([x, y]) {
  if (x < 0 || y < 0 || x >= g.W || y >= g.H) return;
  const c = g.cells[y * g.W + x];
  if (c === C.T.SOIL || c === C.T.ROCK) { rend.selCell = y * g.W + x; openSheet({ cell: y * g.W + x }); }
  else tap([x, y]);
}
function entityAt(x, y) {
  for (const it of g.intruders) if (it.x === x && it.y === y) return it;
  for (const m of g.monsters) if (m.x === x && m.y === y) return m;
  if (g.master.x === x && g.master.y === y) return { master: true };
  return null;
}
const REASON_TX = { 'not-adjacent': '通路のとなりしか壊せないよ', 'no-power': 'ハンマーが足りない！', 'undiggable': 'そこは壊せないよ', 'not-playing': 'いまは壊せないよ' };
// タップ位置の近く（半マス弱）に描かれているキャラ（H3: となりの壁を壊してしまう誤タップ対策）
function hitEntity(px, py) {
  if (px == null || !rend.hits) return null;
  const [bx, by] = rend.toBoard(px, py);   // [ls] hits はレイヤー座標
  let best = null, bd = rend.s * .42;
  for (const h of rend.hits) { const d = Math.hypot(h.x - bx, h.y - by); if (d < bd) { bd = d; best = h.tg; } }
  return best;
}
function tap([x, y], px, py) {
  if (performance.now() - goAt < 450) return;   // [v2] 確認の札のボタンを連打したとき、下の盤面を壊さない
  if (x < 0 || y < -R.SKY || x >= g.W || y >= g.H) return;
  if (y < 0) { hideSheet(); return; }
  const i = y * g.W + x, c = g.cells[i];
  if (rend.moveMode && mconf && mconf.moving) {
    // [v2] 確認から「宝箱を動かす」：通路をタップで瞬間移動して、もう一度確認
    if (c === C.T.DUG) {
      const r = C.moveMaster(g, x, y, { teleport: true });
      if (r.ok) { SFX.tap(); setMoveMode(false); mconf.moving = false; $('mvbar').classList.remove('show'); showMasterConfirm(); }
      else toast(r.reason === 'busy' ? 'ひよっこが塔にいる間は 宝箱を動かせないよ' : 'いまは動かせないよ');
    } else toast('宝箱は通路にしか動かせないよ。通路をタップしてね', 1600);
    return;
  }
  if (rend.moveMode) {
    if (c === C.T.DUG) {
      const r = C.moveMaster(g, x, y);
      if (r.ok) { SFX.tap(); toast('宝箱をここへ置いたよ', 1200); }
      else toast(r.reason === 'busy' ? 'ひよっこが塔にいる間は 宝箱を動かせないよ' : 'いまは動かせないよ');
      setMoveMode(false);
      tutAfterMove(r.ok);
    } else toast('宝箱は通路にしか動かせないよ。通路をタップしてね', 1600);   // L6: モードは続ける
    return;
  }
  if (c === C.T.SOIL || c === C.T.ROCK) {
    const hit = hitEntity(px, py);
    if (hit) { openSheet(hit); return; }
    if (ai) return;   // L1: AI（デモ含む）のときは人の操作で壊さない
    if (!tutAllowDig(i)) {
      SFX.ng();
      toast(tut.step === 'move' ? 'まずは「宝箱いどう」を押してね' : '矢印のマスを壊してね', 1400);
      return;
    }
    if (save.settings.careful && rend.selCell !== i) {
      rend.selCell = i;
      if (tut) { SFX.tap(); toast('もう一度タップで壊す', 1000); }
      else openSheet({ cell: i });
      return;
    }
    const r = C.dig(g, x, y);
    if (!r.ok) { SFX.ng(); toast(REASON_TX[r.reason] || '壊せないよ'); rend.selCell = i; if (!tut) openSheet({ cell: i }); }
    else { rend.selCell = -1; if (sheetTarget && sheetTarget.cell === i) hideSheet(); tutAfterDig(i, r); }
    return;
  }
  // [ls] チュートリアルで壊している間は、通路のサビをタップしてもシートを出さない（2回タップで矢印のマスが隠れないように）
  if (tut && (tut.step === 'dig1' || tut.step === 'vein')) return;
  const ent = entityAt(x, y) || hitEntity(px, py);
  if (ent) { openSheet(ent.master ? { master: true } : { id: ent.id }); return; }
  hideSheet();
}

// [r2] ↶ もどす：準備中、直前1回の壊しを取り消す
const UNDO_TX = { none: 'もどせる壊しがないよ', expired: `もどせるのは 壊してから${Math.round(P.undo.ticks / 10)}秒以内だよ`, occupied: 'サビや宝箱がいるので もどせないよ', 'not-prep': '侵入が始まったら もどせないよ' };
function doUndo() {
  if (!g || ai) return;
  if (g.status !== 'prep') { toast(UNDO_TX['not-prep']); return; }
  const r = C.undoDig(g);
  if (!r.ok) { SFX.ng(); toast(UNDO_TX[r.reason] || 'もどせないよ'); return; }
  toast(`壊す前にもどしたよ（ハンマー +${r.cost}）`, 1300);
  rend.selCell = -1; hideSheet();
  if (tut) tutRefresh();
}

// ---------------------------------------------------------------- [v2] 宝箱の位置の確認（侵入の前）
// why：'go'（侵入開始を押した）／'auto'（準備時間が0になった）／'wave'（毎ウェーブ確認ONで次のウェーブの直前）
const CONFIRM_NEAR = P.master.confirmNear || 12;
function confirmNeeded() {
  if (ai || demo || !g || tut && tut.step !== 'go' && tut.step !== 'during') return null;
  if (g.status === 'prep' && C.prepEndsNext(g) && confirmedWave < 1) return 'auto';
  if (g.status === 'invasion' && save.settings.confirmEveryWave) {
    const ne = C.nextEntry(g);
    if (ne && ne.inTicks <= 1 && ne.wave > Math.max(1, confirmedWave)) return 'wave';
  }
  return null;
}
function openMasterConfirm(why) {
  if (!g) return;
  hideSheet(); closeConfirm(); setMoveMode(false);
  mconf = { why, moving: false, wave: g.status === 'prep' ? 1 : (C.nextEntry(g) || { wave: confirmedWave + 1 }).wave };
  holding = true; rend.confirmMaster = true;
  $('tut').classList.add('behind');
  showMasterConfirm();
}
function showMasterConfirm() {
  if (!mconf) return;
  const ma = g.master, d = C.masterEntDist(g);
  // 宝箱が盤面の上のほう（確認の札に隠れない所）に来るようにスクロール
  if (!pdown && !pinch) panTo(ma.homeX, ma.homeY, .36);
  const left = g.status === 'prep' ? Math.ceil((C.prepOf(g) - g.tick) / 10) : 0;
  $('mcDist').innerHTML = `入口から宝箱まで 通路 <b>${d < 0 ? '?' : d}マス</b>` +
    (mconf.why === 'auto' ? '　<small>（準備時間おわり）</small>' : left >= 5 && g.status === 'prep' ? `　<small style="white-space:nowrap">（準備時間 のこり${left}秒）</small>` : '') +
    (mconf.why === 'wave' ? `　<small>（つぎは WAVE ${mconf.wave}）</small>` : '');
  const near = d >= 0 && d < CONFIRM_NEAR;
  $('mcWarn').classList.toggle('on', near);
  $('mcWarn').textContent = near ? `入口に近すぎるよ！（${CONFIRM_NEAR}マスより近い）すぐ見つかって運び出されちゃう。「宝箱を動かす」で奥へ！` : '';
  $('mcGo').textContent = g.status === 'prep' ? 'ここで侵入開始' : 'ここでOK（つづける）';
  $('mcBack').classList.toggle('on', mconf.why === 'go');   // 自分で「侵入開始」を押したときだけ、準備にもどれる
  $('mconf').classList.add('show');
}
function closeMasterConfirm(silent) {
  $('mconf').classList.remove('show'); $('mvbar').classList.remove('show');
  if (rend) { rend.confirmMaster = false; if (mconf && mconf.moving) setMoveMode(false); }
  if (!silent) $('tut').classList.remove('behind');
  mconf = null; holding = false;
}
function masterConfirmGo() {
  if (!mconf || !g) return;
  const w = mconf.wave;
  closeMasterConfirm(); goAt = performance.now();
  confirmedWave = Math.max(confirmedWave, w);
  if (g.status === 'prep') { C.startInvasion(g); SFX.tap(); goAt = performance.now(); }
}
function masterConfirmMove() {
  if (!mconf) return;
  mconf.moving = true;
  $('mvbar').querySelector('span').textContent = '通路をタップして宝箱を置き直そう（すぐ動く）';
  $('mconf').classList.remove('show'); $('mvbar').classList.add('show');
  setMoveMode(true);
}

// ---------------------------------------------------------------- [v2] ミニマップ
let miniMap = null, miniDown = false;
function drawMini(now) {
  const cv = $('mini'); if (!cv || !rend || !g) return;
  // 盤面全体が見えているとき（全体表示）はミニマップをかくす（盤面にかぶらないように）
  // [pt] チュートリアルの①〜③（矢印のマスを壊す・宝箱を動かす）の間もかくす（入口のそばの矢印のマスに重ならないように）
  const all = rend.S <= rend.zoomRange().fit * 1.08 || !!(tut && (tut.step === 'dig1' || tut.step === 'vein' || tut.step === 'move'));
  if (cv.classList.contains('off') !== all) cv.classList.toggle('off', all);
  if (all) return;
  const w = cv.clientWidth, h = cv.clientHeight; if (!w || !h) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  miniMap = rend.drawMinimap(cv.getContext('2d'), w, h, dpr, now);
}
function miniCell(e) {
  if (!miniMap) return null;
  const r = $('mini').getBoundingClientRect();
  const x = Math.floor((e.clientX - r.left - miniMap.ox) / miniMap.k), y = Math.floor((e.clientY - r.top - miniMap.oy) / miniMap.k) - R.SKY;
  return [Math.max(0, Math.min(g.W - 1, x)), Math.max(0, Math.min(g.H - 1, y))];
}
function miniGo(e, smooth) {
  const c = miniCell(e); if (!c) return;
  if (smooth) panTo(c[0], c[1]); else { camAnim = null; rend.centerOn(c[0], c[1]); }
  if (tut) placeTut();
}

// ---------------------------------------------------------------- [v2] キャンペーン
// 将来「サビ強化画面（余ったハンマーで LV アップ）」をリザルトのあとに入れるための差し込み口。
//   HOOKS.beforeNextStage(snap, done)：次のステージを始める前に呼ぶ。中で画面を出して、終わったら done(snap) を呼ぶ（snap を書きかえてもよい）
const HOOKS = { beforeNextStage: (snap, done) => campUpgrade(snap, done) };

// ---------------------------------------------------------------- [v2.3] 試練の強化（ステージリザルトのあと／無限の試練はボスを倒したあと）
// のこりハンマーを、サビ（6種）とハンマー（袋・回収・岩くだき）に「1ずつ（タップ）／長押しで連続」注ぐ。必要量に届くと LV アップ。
// 注いだ分は戻せない。ただし画面を閉じる前なら「やり直し」で全部もどせる。決定でスナップショット（またはゲーム）に反映する
const HAM_IC = { bag: 'hammer_bag', reward: 'recover', rock: 'pickhammer' };
// アイコンの絵：img/ui の画像（R.uiIconURL）があればそれ、なければ CSS/SVG の代わりの絵
const IC_FB = {
  hammer: '<svg viewBox="0 0 24 24" width="100%" height="100%"><path d="M11 10l9 11" stroke="#b07a3a" stroke-width="3" stroke-linecap="round"/><rect x="2" y="4" width="13" height="7" rx="1.5" transform="rotate(40 8.5 7.5)" fill="#cfd8e8" stroke="#56607a" stroke-width="1"/></svg>',
  hammer_bag: '<svg viewBox="0 0 24 24" width="100%" height="100%"><path d="M5 10h14l-2 11H7z" fill="#9a5a26" stroke="#3a2210"/><path d="M8 10l1-6M12 10V3M16 10l-1-6" stroke="#cfd8e8" stroke-width="2.4"/></svg>',
  recover: '<svg viewBox="0 0 24 24" width="100%" height="100%"><path d="M5 12a7 7 0 0 1 12-5l2-2v6h-6l2-2a4.5 4.5 0 0 0-7.5 3z" fill="#5ad0ff"/><path d="M19 12a7 7 0 0 1-12 5l-2 2v-6h6l-2 2a4.5 4.5 0 0 0 7.5-3z" fill="#5ad0ff"/></svg>',
  pickhammer: '<svg viewBox="0 0 24 24" width="100%" height="100%"><path d="M10 11l9 10" stroke="#b07a3a" stroke-width="3" stroke-linecap="round"/><path d="M3 9q6-8 14-3l-3 3q-5-3-9 2z" fill="#cfd8e8" stroke="#56607a"/></svg>',
  levelup: '<svg viewBox="0 0 24 24" width="100%" height="100%"><path d="M12 2l7 9h-4v8H9v-8H5z" fill="#ffd34a" stroke="#7a4f00"/></svg>',
};
function icHTML(name, cls) {
  const u = R.uiIconURL(name);
  return u ? `<span class="uic ${cls || ''}" style="background-image:url(${u})"></span>` : `<span class="uic uic-fb ${cls || ''}">${IC_FB[name] || ''}</span>`;
}
// [v2.5] img/ui2 の小さなアイコン（読めなければ空＝今までの表示）
function art2(name, cls) { const u = R.ui2URL(name); return u ? `<span class="a2 ${cls || ''}" style="background-image:url(${u})"></span>` : ''; }
function starHTML(on, style) {
  const u = R.ui2URL(on ? 'star_on' : 'star_off');
  return u ? `<span class="${on ? 'on ' : ''}st2" style="background-image:url(${u});${style || ''}"></span>` : `<span class="${on ? 'on' : ''}" style="${style || ''}">★</span>`;
}
const MEDAL = { S: 'medal_gold', A: 'medal_silver', B: 'medal_bronze', C: 'medal_iron' };
function medalHTML(rank) {
  const u = R.ui2URL(MEDAL[rank] || 'medal_iron');
  return u ? `<div class="rank medal r-${rank}" style="background-image:url(${u})"><b>${rank}</b></div>` : `<div class="rank r-${rank}">${rank}</div>`;
}

// [v2.7.3] 枠の自動えらび：35種類の枠（img/frm）から、要素の縦横比にいちばん近いものを選んで、引き伸ばしを減らす
const FRAMES = [["f00", 570, 106, 44], ["f01", 372, 96, 39], ["f02", 248, 85, 38], ["f03", 142, 74, 35], ["f04", 77, 54, 26], ["f05", 471, 134, 44], ["f06", 301, 126, 41], ["f07", 220, 119, 41], ["f08", 154, 110, 39], ["f09", 118, 97, 37], ["f10", 86, 84, 34], ["f11", 353, 170, 45], ["f12", 278, 155, 43], ["f13", 190, 149, 42], ["f14", 145, 147, 40], ["f15", 128, 146, 40], ["f16", 118, 154, 38], ["f17", 109, 176, 39], ["f18", 258, 260, 45], ["f19", 195, 255, 44], ["f20", 177, 252, 44], ["f21", 150, 247, 42], ["f22", 142, 243, 41], ["f23", 119, 241, 41], ["f24", 111, 237, 39], ["f25", 98, 230, 39], ["f26", 228, 208, 47], ["f27", 192, 195, 45], ["f28", 177, 180, 46], ["f29", 168, 165, 44], ["f30", 131, 146, 44], ["f31", 129, 127, 43], ["f32", 114, 110, 42], ["f33", 89, 90, 39], ["f34", 80, 75, 36]];   // [名前, 幅, 高さ, 角の大きさ(px)]
const FRAME_SEL = '.art2 button.btn, .art2 .panel, .art2 .talk .tbox, .art2 .bk';
function pickFrame(w, h) {
  const a = w / h; let best = null, bs = 1e9;
  for (const f of FRAMES) {
    const k = Math.min(w / f[1], h / f[2]);
    const sc = Math.abs(Math.log((f[1] / f[2]) / a)) * 4 + Math.abs(Math.log(k / 0.5)) * 0.3;   // 縦横比を最優先、次に大きさ（高精細で半分くらいが理想）
    if (sc < bs) { bs = sc; best = f; }
  }
  return best;
}
function fitFrames() {
  if (!document.documentElement.classList.contains('art2')) return;
  for (const el of document.querySelectorAll(FRAME_SEL)) {
    const w = el.offsetWidth, h = el.offsetHeight; if (w < 8 || h < 8) continue;
    const key = w + 'x' + h; if (el.dataset.fk === key) continue; el.dataset.fk = key;
    const f = pickFrame(w, h), k = Math.min(w / f[1], h / f[2]);
    const d = Math.max(9, Math.min(26, Math.round(f[3] * k)));   // 角は絵と同じ割合で（小さすぎ・大きすぎはおさえる）
    el.style.borderImage = `url(img/frm/${f[0]}.webp?v=${VERSION}) ${f[3]} fill / ${d}px stretch`;
  }
}
let _fitQ = 0;
function queueFit() { if (_fitQ) return; _fitQ = requestAnimationFrame(() => { _fitQ = 0; fitFrames(); }); }
if (typeof MutationObserver !== 'undefined') new MutationObserver(queueFit).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
window.addEventListener('resize', () => { document.querySelectorAll('[data-fk]').forEach(e => delete e.dataset.fk); queueFit(); });
// 新しい素材が読めたら：画面の枠（9スライス）を使う印を付ける・効果音の絵
function applyArt() {
  const fr = ['frame_talk', 'frame_btn', 'frame_btn_gold', 'frame_panel', 'frame_bubble', 'ribbon'].every(n => R.ui2(n));
  document.documentElement.classList.toggle('art2', fr);
  syncSoundIc(); queueFit();
}
function syncSoundIc() {
  const el = document.querySelector('.sndic'); if (!el) return;
  const u = R.ui2URL(save.settings.sound ? 'sound_on' : 'sound_off');
  el.style.backgroundImage = u ? `url(${u})` : ''; el.style.display = u ? '' : 'none';
}
// data-ic の要素（HTML 側）に絵を入れる。下の操作ボタンなどは、画像が読めたときだけ SVG を画像に置きかえる
function applyIcons() {
  for (const el of document.querySelectorAll('[data-ic]')) {
    const n = el.dataset.ic, u = R.uiIconURL(n);
    if (el.classList.contains('uic')) { if (u) { el.style.backgroundImage = `url(${u})`; el.classList.remove('uic-fb'); el.innerHTML = ''; } else if (!el.innerHTML) { el.classList.add('uic-fb'); el.innerHTML = IC_FB[n] || ''; } continue; }
    if (!u) continue;
    const svg = el.querySelector(':scope > svg'); if (!svg) continue;
    const sp = document.createElement('span'); sp.className = 'uic bbic'; sp.style.backgroundImage = `url(${u})`;
    svg.replaceWith(sp);
  }
  // はやさ・全体表示：画像が読めたときだけアイコンを足す
  const sp = $('btnSpeed'), zf = $('zFit');
  if (R.uiIconURL('fast') && sp && !sp.querySelector('.bbic')) sp.insertAdjacentHTML('afterbegin', `<span class="uic bbic" style="background-image:url(${R.uiIconURL('fast')})"></span>`), sp.classList.add('hasic');
  if (R.uiIconURL('zoom') && zf && !zf.querySelector('.uic')) { zf.innerHTML = `<span class="uic" style="background-image:url(${R.uiIconURL('zoom')})"></span><small>全体</small>`; zf.classList.add('hasic'); }
}
let up = null, upHold = null;
function upLeft() { return up ? up.budget - (up.u.spent - up.start.spent) : 0; }
function openUpgrade(o) {
  up = { start: C.normUpg(P, o.upg), u: C.normUpg(P, o.upg), budget: o.budget, counts: o.counts || {}, done: o.done, tab: up && up.keepTab ? up.tab : 'mon', fid: o.founder || 'kura', endless: !!o.endless };
  const F = FOUNDER[up.fid] || FOUNDER.kura;
  $('upGuide').innerHTML = faceHTML(up.fid) + `<div><b>${F.name}</b>「あまったハンマーで、試練をきたえよう」<br><small>タップで1ずつ・長押しで連続。${o.endless ? '使わなかった分はこのまま使える。' : 'のこりは次のステージで壁を壊すのに使える。'}</small></div>`;
  $('upOk').innerHTML = `決定<small>${o.endless ? 'つづける' : '次のステージへ'}</small>`;
  show('upgrade');
  upTab(up.tab);
}
function upTab(t) {
  up.tab = t;
  $('upTabMon').classList.toggle('on', t === 'mon'); $('upTabHam').classList.toggle('on', t === 'ham');
  $('upTabMon').setAttribute('aria-selected', t === 'mon'); $('upTabHam').setAttribute('aria-selected', t === 'ham');
  const grid = $('upGrid'); grid.classList.toggle('ham', t === 'ham');
  const ids = t === 'mon' ? C.KINDS : P.upgrade.hamOrder;
  grid.innerHTML = ids.map(id => `<button class="ucard${t === 'ham' ? ' ham' : ''}" data-cat="${t}" data-id="${id}"></button>`).join('');
  for (const el of grid.children) renderUpCard(el);
  renderUpHead();
}
const f1 = (v) => (Math.round(v * 10) / 10).toString();
function hamEff(id, lv) {
  const H = P.upgrade.ham[id], u = { ham: { [id]: { lv } } };
  if (id === 'bag') return `次のステージの基本 +${C.bagBonus(P, u)}`;
  if (id === 'reward') return `倒すと +${P.intruderCommon.reward.normal + C.rewardBonus(P, u, false)}（ボス +${P.intruderCommon.reward.boss + C.rewardBonus(P, u, true)}）`;
  if (id === 'rock') return `かたい岩 ハンマー ${C.rockCostOf(P, u)}`;
  return H.desc;
}
function renderUpCard(el) {
  const cat = el.dataset.cat, id = el.dataset.id, e = up.u[cat][id], max = C.upgMax(P, cat, id), need = C.upgNeed(P, cat, id, e.lv);
  const isMax = !need, gp = isMax ? 100 : Math.round(100 * e.pts / need);
  let pic, nm, eff;
  if (cat === 'mon') {
    const d = P.monsters[id], a = C.monMul(P, up.u, id), b = isMax ? null : C.monMul(P, up.u, id, e.lv + 1);
    const fimg = R.FOE[id] && R.FOE[id].img;
    pic = `<span class="pic" style="background-image:url(img/${fimg}.webp)"></span>`;
    nm = `<span class="nn">${d.name}</span><small>${d.tier >= 3 ? '鉱脈' : d.tier + '段目'}・塔に${up.counts[id] || 0}匹</small>`;
    const hp = (m) => Math.round(d.hp * m.hp), at = (m) => Math.round(d.atk * m.atk);
    eff = b ? `HP ${hp(a)}→<b>${hp(b)}</b>　攻撃 ${at(a)}→<b>${at(b)}</b>` : `HP <b>${hp(a)}</b>　攻撃 <b>${at(a)}</b>（最大）`;
    const t = P.upgrade.trait[id]; if (t && t.label) eff += `<br><small>${t.label}ものびる</small>`;
  } else {
    const H = P.upgrade.ham[id];
    pic = `<span class="pic">${icHTML(HAM_IC[id] || 'hammer')}</span>`;
    nm = `<span class="nn">${H.name}</span><small>${H.desc}</small>`;
    eff = isMax ? `<b>${hamEff(id, e.lv)}</b>（最大）` : `${hamEff(id, e.lv)} → <b>${hamEff(id, e.lv + 1)}</b>`;
  }
  el.classList.toggle('max', isMax); el.classList.toggle('off', !isMax && upLeft() <= 0);
  el.setAttribute('aria-label', `${cat === 'mon' ? P.monsters[id].name : P.upgrade.ham[id].name} Lv${e.lv}`);
  el.innerHTML = `<div class="top">${pic}<div class="nm">${nm}</div></div>` +
    `<div class="lvrow"><div class="lv">Lv${e.lv}<small>/${max}</small></div><div class="gauge"><i style="width:${gp}%"></i><span>${isMax ? 'MAX' : `${e.pts}/${need}`}</span></div></div><div class="eff">${eff}</div><span class="tap">${isMax ? 'MAX' : '＋注ぐ'}</span>`;
}
function renderUpHead() {
  $('upLeft').textContent = upLeft();
  const sp = up.u.spent - up.start.spent;
  $('upNote').innerHTML = sp ? `注いだハンマー <b>${sp}</b>（決定するまでは「やり直し」でもどせる）` : (up.endless ? '使わなかったハンマーは、そのまま壁を壊すのに使える' : `のこりハンマーは <b>次のステージ</b>で使える。注ぐと減るよ`);
  $('upReset').disabled = !sp;
}
function upPour(el) {
  if (!up || !el) return false;
  const cat = el.dataset.cat, id = el.dataset.id;
  if (!C.upgNeed(P, cat, id, up.u[cat][id].lv)) { SFX.ng(); return false; }
  if (upLeft() <= 0) { SFX.ng(); toast('ハンマーが もうないよ'); return false; }
  const r = C.upgPour(P, up.u, cat, id, 1);
  if (!r.used) return false;
  SFX.tap();
  el.insertAdjacentHTML('beforeend', '<span class="plus">+1</span>');
  const pl = el.querySelectorAll('.plus'); if (pl.length > 3) pl[0].remove();
  if (r.ups) upLvFx(el, r.lv);
  for (const c of $('upGrid').children) if (c === el || r.ups || upLeft() <= 0) renderUpCard(c);
  if (r.ups) renderUpCard(el);
  renderUpHead();
  const b = $('upBudget'); b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump');
  return true;
}
function upLvFx(el, lv) {
  SFX.birth(); setTimeout(() => beep(1046, 0.18, 'triangle', 0.06, 1568), 90);
  el.classList.remove('lvup'); void el.offsetWidth; el.classList.add('lvup');
  const fx = $('upFx'), r = el.getBoundingClientRect(), pr = $('upgrade').getBoundingClientRect();
  fx.style.left = (r.left + r.width / 2 - pr.left) + 'px'; fx.style.top = (r.top + r.height / 2 - pr.top) + 'px';
  fx.innerHTML = `<div class="fx">${R.fxImg('levelup') ? '<span class="fx2 lvfx"></span>' : icHTML('levelup')}<b>LV ${lv}！</b></div>`;   // [v2.5] LVアップの演出（4コマ）
  clearTimeout(upLvFx.t); upLvFx.t = setTimeout(() => { fx.innerHTML = ''; }, 1000);
}
function upHoldStop() { if (upHold) { clearTimeout(upHold.t); if (upHold.el) upHold.el.classList.remove('pour'); upHold = null; } }
function upHoldStart(el) {
  upHoldStop();
  if (!upPour(el)) return;
  upHold = { el, n: 0 }; el.classList.add('pour');
  const tick = () => { if (!upHold) return; if (!upPour(upHold.el)) { upHoldStop(); return; } upHold.n++; upHold.t = setTimeout(tick, Math.max(45, 130 - upHold.n * 8)); };
  upHold.t = setTimeout(tick, 380);
}
function upReset() { if (!up) return; upHoldStop(); up.u = C.normUpg(P, up.start); upTab(up.tab); toast('注いだハンマーを全部もどした'); }
function upOk() { if (!up) return; upHoldStop(); const o = up; up = null; o.done(o.u); }
// キャンペーン：次のステージのスナップショットに強化を反映（ハンマーは注いだ分だけ減る）。AI のデモ・?upg=auto は自動で割り振る（?upg=show で AI でも画面を出す）
function campUpgrade(snap, done) {
  const mode = Q.get('upg');
  if (!P.upgrade.on || mode === 'skip') { if (camp && camp.upgPending) { camp.upgPending = false; persistCamp(); } done(snap); return; }
  const fin = (u) => {
    const sn = C.upgradeSnapshot(snap, u, P);
    if (camp && camp.snap && camp.snap.stage === sn.stage) { camp.snap = sn; camp.upgPending = false; camp.savedAt = Date.now(); if (!persistCamp()) toast('セーブできなかった（ブラウザの保存がいっぱい？）', 2400); }
    done(sn);
  };
  const counts = A.countKinds(snap.monsters), sd = P.stages.find(x => x.id === snap.stage);
  if ((ai && mode !== 'show') || mode === 'auto') { fin(A.planUpgrade(ai ? ai.name : 'strategic', P, snap.upg, snap.digPower, { stage: snap.stage, counts }, snap.stage)); return; }
  openUpgrade({ upg: snap.upg, budget: snap.digPower, counts, founder: sd ? sd.founder : 'kura', done: fin });
}
// 無限の試練：ボスを倒したら時間を止めて強化画面（今いるサビにもすぐ反映）
function endlessUpgrade() {
  const n = g.upgDue; g.upgDue = 0;
  if (!n || !P.upgrade.on) return;
  if (ai || Q.get('upg') === 'auto') { const u = A.planUpgrade(ai ? ai.name : 'strategic', P, g.upg, g.digPower, { stage: 'endless', counts: A.countKinds(g.monsters) }, g.tick); C.applyUpgGame(g, u); toast('サビたちを強化した！'); return; }
  const wasRunning = running; running = false; hideSheet();
  const gg = g;
  openUpgrade({ upg: g.upg, budget: g.digPower, counts: A.countKinds(g.monsters), founder: g.founder, endless: true, done: (u) => {
    if (g !== gg) return;
    const r = C.applyUpgGame(g, u);
    show('game'); fitCanvas(false); running = wasRunning || true; last = 0;
    if (r.ok && r.spent) toast(`サビたちを強化した！（ハンマー -${r.spent}）`);
  } });
}
function newCampaign() {
  const seed = Q.get('seed') ? Number(Q.get('seed')) : (Math.random() * 1e9) >>> 0;
  camp = { v: 1, seed, snap: C.campaignStart(seed), savedAt: Date.now() };
  if (!persistCamp()) toast('セーブできなかった（ブラウザの保存がいっぱい？）', 2400);
  // [v2.1] オープニングの会話 → ステージ1の前の会話 → ステージ紹介
  talk(STORY.opening, () => startStage(1, { snapshot: camp.snap, campaign: true, story: true }));
}
function continueCampaign() {
  loadCamp();
  if (!camp) { newCampaign(); return; }
  // [v2.3] リザルトのあと強化画面の途中で閉じたときは、強化画面から
  if (camp.upgPending && camp.pre && camp.pre.stage === camp.snap.stage) { HOOKS.beforeNextStage(camp.pre, (sn) => startStage(sn.stage, { snapshot: sn, campaign: true, story: true })); return; }
  startStage(camp.snap.stage, { snapshot: camp.snap, campaign: true, story: true });
}
// [v2.3] 負けたとき「強化からやり直す」：そのステージの強化の前（リザルトの直後）にもどって、強化を選び直す
function canRedoUpgrade() { return !!(P.upgrade.on && camp && camp.pre && camp.snap && camp.pre.stage === camp.snap.stage && camp.pre.stage > 1); }
function redoUpgrade() {
  if (!canRedoUpgrade()) { retryCampaignStage(); return; }
  camp.snap = camp.pre; camp.upgPending = true; persistCamp();
  HOOKS.beforeNextStage(camp.pre, (sn) => startStage(sn.stage, { snapshot: sn, campaign: true }));
}
function retryCampaignStage() {
  if (!camp) { newCampaign(); return; }
  startStage(camp.snap.stage, { snapshot: camp.snap, campaign: true });
}

// 情報シート
function openSheet(tg) { sheetTarget = tg; sheetRefresh = 0; rend.sel = tg.cell != null ? null : tg; if (tg.cell == null) rend.selCell = -1; $('sheet').classList.add('show'); $('tut').classList.add('behind'); placeSheet(); renderSheet(); }
// M3: 対象が盤面の下半分にあればシートを上側に出す（対象を隠さない）
function sheetTargetY() {
  const tg = sheetTarget; if (!tg || !g) return null;
  let gx, gy;
  if (tg.cell != null) { gx = tg.cell % g.W; gy = (tg.cell / g.W) | 0; }
  else if (tg.master) { gx = g.master.x; gy = g.master.y; }
  else { const e = g.monsters.find(o => o.id === tg.id) || g.intruders.find(o => o.id === tg.id); if (!e) return null; gx = e.x; gy = e.y; }
  const r = $('cv').getBoundingClientRect(), p = rend.cellPt(gx, gy);
  return [r.left + p[0], r.top + p[1]];
}
function placeSheet() {
  const pt = sheetTargetY(); if (pt == null) return;
  const f = $('field').getBoundingClientRect();
  const sh = $('sheet');
  // [ls] 横画面：対象と左右反対側に、細めのシートを出す（盤面の上下が短いので上下では逃げにくい）
  const land = innerWidth > innerHeight;
  const side = land ? (pt[0] < f.left + f.width * .5 ? 'r' : 'l') : '';
  const top = !land && pt[1] > f.top + f.height * .5;
  sh.classList.toggle('top', top); sh.classList.toggle('side-l', side === 'l'); sh.classList.toggle('side-r', side === 'r');
}
function hideSheet() { sheetTarget = null; if (rend) { rend.sel = null; rend.selCell = -1; } $('sheet').classList.remove('show'); $('tut').classList.remove('behind'); }   // シート中はチュートリアルの吹き出しを隠す
function renderSheet() {
  const tg = sheetTarget; if (!tg || !g) return;
  const ic = $('sheetIc'), x = ic.getContext('2d'), now = performance.now();
  x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, 112, 112);
  let html = '';
  if (tg.cell != null) {
    const i = tg.cell, c = g.cells[i], gx = i % g.W, gy = (i / g.W) | 0;
    x.fillStyle = c === C.T.ROCK ? '#6f7378' : '#5a3e28'; x.fillRect(16, 16, 80, 80);
    if (c === C.T.ROCK) R.drawTileSample(x, 'rock', 16, 16, 80);
    else if (c === C.T.SOIL && R.drawTileSample(x, R.soilTile(P, g.iron[i], g.charge[i]), 16, 16, 80)) { x.fillStyle = 'rgba(0,0,0,.25)'; x.fillRect(16, 16, 80, 80); }
    if (c === C.T.ROCK) html = `<div class="t">かたい岩</div>何も生まれない。壊すのに ハンマー ${C.rockCostOf(P, g.upg)}。` + (save.settings.careful && C.canDig(g, gx, gy).ok ? '<br><span class="again">もう一度タップで壊す</span>' : '');
    else if (c === C.T.SOIL) {
      const k = C.previewDig(g, gx, gy);
      if (k) R.drawMonster(x, k, 56, 56, 80, { kind: k, body: { iron: g.iron[i], charge: g.charge[i] }, dir: 1, id: 1, state: 'normal' }, now);
      const cd = C.canDig(g, gx, gy);
      const vein = !!k && P.monsters[k].tier >= 3;   // [v2.4] 鉱脈＝3段目
      html = `<div class="t">${vein ? '鉱脈（大きな結晶）' : '壁'}</div>鉄分 <b style="color:#ffb35a">${g.iron[i]}</b> ／ 電力 <b style="color:#8fe6ff">${g.charge[i]}</b><br>` +
        (k ? `→ <b>${P.monsters[k].name}</b>が生まれそう！` : '→ 何も生まれない') +
        (save.settings.careful && cd.ok ? `<br><span class="again">もう一度タップで壊す（ハンマー ${cd.cost}）</span>` : '');
      if (!cd.ok && cd.reason === 'not-adjacent') html += '<br><small>まだ壊せない（通路のとなりではない）</small>';
    } else { hideSheet(); return; }
  } else if (tg.master) {
    R.drawChest(x, 56, 92, 70, 'idle', now);
    html = `<div class="t">宝箱<span class="mtag">守</span></div>中には初代マイスターの<b>図面</b>。<b>守るもの</b>。入口まで運ばれたら負け。自分では動かない。<br>状態：${MSTATE_TX[g.master.state]}`;
  } else {
    const m = g.monsters.find(o => o.id === tg.id), it = g.intruders.find(o => o.id === tg.id);
    if (m) {
      R.drawMonster(x, m.kind, 56, 56, 80, m, now);
      const d = P.monsters[m.kind];
      const st = m.state === 'egg' ? (m.kind === 'tokage' ? 'たまご（巣の中）' : 'たまご') : m.state === 'pupa' ? (m.evolveTo === m.kind ? 'サナギ（成虫になる）' : 'サナギ（進化中）') : m.state === 'bud' ? 'つぼみ（動かない）' : m.state === 'flower' ? '花（胞子）' : m.form ? '成虫' : m.kind === 'nejimushi' ? '幼虫' : 'げんき';
      const mlv = g.um && g.um[m.kind] ? g.um[m.kind].lv : 1, mdf = C.monDef(P, m);
      html = `<div class="t">${d.name} <span class="lvb">Lv${mlv}</span></div>HP ${Math.max(0, m.hp)}/${m.maxHp}　攻撃 ${f1(C.monAtkBase(P, m) * (g.um ? g.um[m.kind].atk : 1))}${d.magic ? '（魔法）' : '（物理）'}` + (mdf ? `　物防 ${mdf}` : '') + (d.hunger ? `　まんぷく ${m.satiety}` : '') + `　${(m.age / 10) | 0}秒<br>` +
        `状態：${st}　体の鉄${m.body.iron}/電${m.body.charge}<br><small>${KIND_TX[m.kind]}</small>`;
    } else if (it) {
      x.drawImage(R.faceIcon(it.cid, 96), 8, 8, 96, 96);   // [v2.5] 塔2の顔を優先
      const cl = P.classes[it.cls];
      const tr = Object.keys(it.traits).map(k => TRAIT_TX[k] || k).join('、');
      const ci = R.uiIconURL('cls_' + it.cls);
      html = `<div class="t">${it.name} ${ci ? `<span class="uic clsic" style="background-image:url(${ci})"></span>` : ''}<small style="color:${it.isBoss ? '#ff6a6a' : cl.color}">【${cl.label}】</small>${it.cid === 'sora' ? '<br><small>宝箱の場所を知っている大物</small>' : ''}</div>${foeStatsHTML(it)}` +
        `<br>状態：${it.stunT > 0 ? 'しびれて動けない！　' : ''}${it.state === 'chase' && it.callT > 0 && !it.saw ? `仲間に聞いた宝箱の場所へ（あと${Math.ceil(it.callT / 10)}秒）` : STATE_TX[it.state]}` + (it.stamina > 0 ? `　やる気 ${Math.ceil(it.stamina / 10)}秒` : '') +
        (C.fatigueMul(g, it) < 1 ? `<br>つかれ：攻撃 ×${C.fatigueMul(g, it).toFixed(2)}（${it.steps}マス歩いた）` : '') + (tr ? `<br><small>特性：${tr}</small>` : '');
    } else { hideSheet(); return; }
  }
  $('sheetTx').innerHTML = html;
}

// ---------------------------------------------------------------- [v2.1] 決着のあと：キャンペーンで勝ったら、クリア後の会話（S6 はエンディング）→ リザルト
function afterGame() {
  const r = g && g.result; if (!r) return;
  if (campMode && r.won && !demo) {
    if (stageId === P.stages.length) { talk(STORY.ending, () => showEnding(showResult), { ending: true }); return; }
    if (STORY.post[stageId]) { talk(STORY.post[stageId], showResult); return; }
  }
  showResult();
}
// エンディングの札（塔2の「未来の職人へ、続きをたのむ」につながる記録の言葉）
function showEnding(done) {
  const el = $('ending');
  el.querySelector('.efig').innerHTML = F_IDS.map(k => `<img src="img/${FOUNDER[k].img}.webp" alt="" class="e-${k}">`).join('');
  // [v2.3] 図面を託す場面：開いた宝箱と図面の画像（読めなければ文字だけ）
  const et = el.querySelector('.etitle'); et.querySelectorAll('.uic').forEach(e => e.remove());
  if (R.uiIconURL('chest_closed') || R.uiIconURL('chest')) et.insertAdjacentHTML('afterbegin', icHTML(R.uiIconURL('chest_closed') ? 'chest_closed' : 'chest', 'eic'));   // [v2.16.5] 図面はまだ渡さない＝閉じた宝箱
  if (R.uiIconURL('blueprint')) et.insertAdjacentHTML('beforeend', icHTML('blueprint', 'eic'));
  el.classList.add('show');
  showEnding._done = done;
}
function closeEnding() { $('ending').classList.remove('show'); const f = showEnding._done; showEnding._done = null; if (f) f(); }

// ---------------------------------------------------------------- リザルト
function showResult() {
  const r = g.result; if (!r) return;
  const el = $('result');
  el.classList.toggle('lose', !r.won && !g.endless);
  if (g.endless) $('rTitle').textContent = `ウェーブ ${r.wave} まで耐えた！`;
  else $('rTitle').textContent = r.won ? 'クリア！' : g.stats.timeUp ? '時間切れ！' : '宝箱を運び出された！';
  let st = '';
  if (!g.endless) for (let i = 1; i <= 3; i++) st += starHTML(i <= r.stars, `animation-delay:${i * .25}s`);
  $('rStars').innerHTML = st;
  const tk = $('rTak');
  tk.style.display = '';
  const hints = (r.won || g.stats.timeUp) ? [] : lossHints();
  // [v2.1] 試練の担当（初代マイスター）のひとこと。負けたときは「まだ渡すには早い！」＋ヒント
  const fid = founderOf(g), F = FOUNDER[fid];
  $('rFace').innerHTML = faceHTML(fid, 'res');
  if (r.won || g.endless) { $('rSay').innerHTML = `<b style="color:#8a5a00">${F.name}</b>「${r.won ? F.win : F.lose}」`; }
  else {
    const cls = g.stats.lossBy && P.chars[g.stats.lossBy] ? P.chars[g.stats.lossBy].cls : null;
    $('rSay').innerHTML = `<b style="color:#8a5a00">${F.name}</b>「${g.stats.timeUp ? '時間切れ……。でも、サビは ちゃんと育っていたよ。もう一回！' : F.lose}」<br><small>${g.stats.timeUp ? (() => { const gp = C.goalProgress(g); return gp && gp.now >= gp.n * 0.6 ? '目標まで あと少し！ 養分の集め方を工夫してみよう。' : '養分の多い壁を見つけて、ねらったサビを生ませよう。'; })() : cls ? 'ヒント：' + CLASS_HINT[cls] : 'つぎは もっと通路をのばしてみよう！'}</small>`;
  }
  $('rHints').innerHTML = hints.length ? `<div class="h">つぎは ここを直してみよう</div><ul>${hints.map(h => `<li>${h}</li>`).join('')}</ul>` : '';
  $('rHints').style.display = hints.length ? '' : 'none';
  const noFoe = !(g.stageDef && g.stageDef.waves && g.stageDef.waves.length) && !g.endless;   // [v2.16.4] ひよっこが来ないステージは撃破を出さない
  const items = [
    ...(noFoe ? [] : [['撃破', g.stats.kills + '人'], ['やる気切れ', g.stats.retreats + '人']]),
    ['残りハンマー', g.digPower], ['サビ', g.monsters.length + '匹'],
    ['最大サビ数', g.stats.maxPop + '匹'], ['時間', fmt(g.tick / 10)],
  ];
  $('rStats').innerHTML = items.map(([a, b]) => `<div>${a}<b>${b}</b></div>`).join('');
  campaignResult(r);
  // L3: 負けたときはスコアを出さない（「壊さないほど高い」誤解の防止）
  $('rScore').textContent = (r.won || g.endless) ? `スコア ${r.score}` : 'スコアはクリアしたときに出るよ';
  $('rScore').classList.toggle('dim', !(r.won || g.endless));
  bookResult(r);   // [v2.5] きろく
  // 保存
  if (!ai) {
    if (g.endless) { if (r.wave > (save.endlessBestWave || 0)) save.endlessBestWave = r.wave; }
    else if (r.won) {
      save.cleared[stageId] = true;
      save.stars[stageId] = Math.max(save.stars[stageId] || 0, r.stars);
      save.best[stageId] = Math.max(save.best[stageId] || 0, r.score);
    }
    persist();
  }
  const tNext = String(stageId)[0] === 't' && r.won ? P.trainings[P.trainings.findIndex(t => t.id === stageId) + 1] : null;   // [v2.15] 次のトレーニング
  const hasNext = (!g.endless && r.won && stageId < P.stages.length && unlocked(stageId + 1)) || !!tNext;   // L2
  $('rNext').style.display = hasNext ? '' : 'none';
  if (!ai && r.won && String(stageId)[0] === 't' && !tNext && !save.story8Cleared && !camp) setTimeout(() => toast('トレーニング ぜんぶクリア！ ストーリーが 遊べるようになった！', 3200), 900);
  $('rNext').textContent = '次へ'; $('rRetry').textContent = 'もう一度'; $('rSelect').textContent = 'あそぶ画面へ';
  $('rRetry').style.display = ''; $('rRestart').style.display = 'none'; $('rUpg').style.display = 'none';
  if (campMode) {
    // [v2] キャンペーン：勝ったら「次のステージへ」（塔を引き継ぐ）、負けたら「このステージをやり直す」（ステージ開始の時点から）
    $('rSelect').textContent = 'タイトルへ';
    if (r.won) { $('rRetry').style.display = 'none'; $('rNext').style.display = campNext ? '' : 'none'; $('rNext').textContent = '次のステージへ'; }
    else {   // [v2.11.2] 負けたらストーリーは最初から（セーブも消す）
      $('rRetry').style.display = 'none'; $('rUpg').style.display = 'none'; $('rRestart').style.display = ''; $('rRestart').textContent = 'ストーリーを最初から';
      if (!ai) { loadCamp(); camp = null; persistCamp(); }
    }
  }
  show('result');
  $('result').querySelector('.scroll').scrollTop = 0;
  drawGraph();
}
// [v2] キャンペーンのステージリザルト（ハンマーボーナス・試練ボーナス・タイムボーナス → スコアとランク → 次のステージのハンマー）
let campNext = null, campRes = null;
function campaignResult(r) {
  const box = $('rCamp');
  campNext = null; campRes = null;
  if (!campMode || !r.won) { box.classList.remove('show'); box.innerHTML = ''; return; }
  const res = C.stageResult(g);
  campRes = res;
  const setup = ((camp ? camp.seed : g.seed) * 7 + g.stageId) >>> 0;
  const next = C.nextStageSnapshot(g, setup, res);
  campNext = next;
  const cp = next ? next.campaign : null;
  const row = (a, b, cls) => `<tr${cls ? ` class="${cls}"` : ''}><td>${a}</td><td>${b}</td></tr>`;
  let html = `<div class="rk"><div><b>ステージリザルト</b><br>ステージスコア <b style="font-size:20px;color:#ffe08a">${res.score}</b></div>${medalHTML(res.rank)}</div>`;
  html += '<table>' + row(`のこりハンマー（ハンマーボーナス）`, `+${res.left}`) +
    row(`試練ボーナス（撃破 ${res.kills}人・サビ${res.monsters}匹）`, `+${res.koboPower}`) +
    row(`タイムボーナス（${res.fastSec > 0 ? `目安より${res.fastSec}秒はやい` : '目安どおり'}）`, `+${res.timePower}`) +
    (res.starPower ? row(`★ボーナス（★${res.stars}）`, `+${res.starPower}`) : '');
  if (cp) {
    if (cp.cheer) html += row('応援（サビが少ないとき）', `+${cp.cheer}`);
    if (cp.bag) html += row(`${icHTML('hammer_bag', 'tic')}ハンマー袋（強化）`, `+${cp.bag}`);
    html += row(`ステージ${cp.stage}の基本`, `+${cp.base}`) + row(`次のステージのハンマー`, `${next.digPower}`, 'next') + '</table>';
    html += `<div class="note">塔（通路・サビ${next.monsters.length}匹・宝箱の場所）はそのまま次のステージへ。${cp.trimmed ? `サビが多すぎたので ${cp.trimmed}匹は部品にもどって壁の養分になった。` : ''}</div>`;
  } else {
    const total = (g.campaign && g.campaign.totalScore || 0) + res.score;
    html += row('ストーリー合計スコア', total, 'sum') + `</table><div class="note">${R.uiIconURL('chest') ? icHTML('chest', 'rcic') + icHTML('scroll', 'rcic') : ''}全ステージクリア！ ひよっこたちを 認める？ ……まだ認めない！ 出直してこい！ 無限の試練でも遊んでみよう。</div>`;
  }
  box.innerHTML = html; box.classList.add('show');
  // セーブ：次のステージの開始時点（最後なら消す）
  if (camp) {
    if (next) { camp.snap = next; camp.pre = next; camp.upgPending = !!P.upgrade.on; camp.savedAt = Date.now(); }   // [v2.3] pre＝強化の前（強化からやり直す用）
    else { if (counting()) { book.rec.campClears++; persistBook(); } save.campaignCleared = true; save.story8Cleared = true; save.campaignBest = Math.max(save.campaignBest || 0, (g.campaign && g.campaign.totalScore || 0) + res.score); camp = null; }
    if (!persistCamp()) toast('セーブできなかった（ブラウザの保存がいっぱい？）', 2400);
  }
  if (!next) $('rTitle').textContent = '試練クリア！';
}
// H2: 負けたときの状況別ヒント（多くても3つ）
function lossHints() {
  const out = [], st = g.stats, ma = g.master;
  const popInv = st.popAtInv >= 0 ? st.popAtInv : g.monsters.length;
  const dig = st.spawnedBy.dig || {};
  const tier1Only = Object.keys(dig).length > 0 && Object.keys(dig).every(k => P.monsters[k].tier === 1) && !Object.keys(st.spawnedBy.evolve || {}).length;
  if (popInv < 8) out.push(`侵入のとき サビが ${popInv ? `<b>${popInv}匹</b> しかいなかった` : '<b>1匹もいなかった</b>'}。通路のとなりの壁をもっと壊して、仲間を増やそう。`);
  if (tier1Only) out.push(`${MN('sabigoro')}や${MN('hibana')}しか生まれなかった。<b>養分の多い壁</b>（鉄分・電力10以上）まで通路をのばして壊すと、強い ${MN('nejimushi')}・${MN('lamp')} が生まれるよ。`);
  const hd = C.masterEntDist(g);   // 宝箱の「家」マスの入口からの通路距離
  if (hd >= 0 && hd < 6) out.push(`宝箱が入口に近かった（入口から <b>${hd}マス</b>）。「宝箱いどう」で通路の奥へ動かそう。`);
  else if (hd >= 0 && hd < 16) out.push(`宝箱まで通路 <b>${hd}マス</b> だった。通路を長く（つづら折りや行き止まり。ひよっこは突き当たりまでまっすぐ進む）すると、ひよっこが<b>歩きつかれて弱くなる</b>よ。`);
  if (g.digPower >= (g.endless ? 30 : 10)) out.push(`ハンマーが <b>${g.digPower}</b> 残っていたよ。<b>侵入中も壊せる！</b> ひよっこが来てからも壊してサビを生み出そう。`);
  if (g.invasionStart >= 0 && g.invasionStart < C.prepOf(g) - 200) out.push(`準備時間が <b>${Math.round((C.prepOf(g) - g.invasionStart) / 10)}秒</b> 残っていたよ。あわてず準備しよう。`);
  return out.slice(0, 3);
}
const GRAPH_COL = { sabigoro: '#f0a050', nejimushi: '#ffd08a', tokage: '#c06010', hibana: '#bff4ff', lamp: '#5ad0ff', golem: '#2a7ad0', raizel: '#ffd23a' };
function drawGraph() {
  const cv = $('graph'), dpr = Math.min(3, window.devicePixelRatio || 1);
  const w = cv.clientWidth || 340, h = cv.clientHeight || 150;
  cv.width = w * dpr; cv.height = h * dpr;
  const x = cv.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0);
  const H = g.stats.popHistory; if (!H.length) return;
  const maxT = Math.max(1, H[H.length - 1].t);
  let maxV = 4; for (const p of H) for (const k of C.KINDS) maxV = Math.max(maxV, p[k]);
  maxV = Math.ceil(maxV / 4) * 4;   // [QA] 目盛りを整数に（0,2,3,5,6 のようにならない）
  const L = 26, B = 18, gw = w - L - 6, gh = h - B - 6;
  x.strokeStyle = 'rgba(255,255,255,.2)'; x.lineWidth = 1; x.fillStyle = 'rgba(255,255,255,.6)'; x.font = '10px sans-serif';
  for (let i = 0; i <= 4; i++) { const yy = 6 + gh * (1 - i / 4); x.beginPath(); x.moveTo(L, yy); x.lineTo(L + gw, yy); x.stroke(); x.fillText(Math.round(maxV * i / 4), 2, yy + 3); }
  if (g.invasionStart >= 0) {
    const xx = L + gw * g.invasionStart / maxT;
    x.strokeStyle = 'rgba(255,90,90,.8)'; x.setLineDash([4, 3]); x.beginPath(); x.moveTo(xx, 6); x.lineTo(xx, 6 + gh); x.stroke(); x.setLineDash([]);
    x.fillStyle = '#ff9a9a'; x.fillText('侵入', Math.min(xx + 3, L + gw - 30), 16);
  }
  x.fillStyle = 'rgba(255,255,255,.6)'; x.fillText('0', L, h - 4); x.fillText(fmt(maxT / 10), L + gw - 24, h - 4);
  for (const k of C.KINDS) {
    if (!H.some(p => p[k] > 0)) continue;
    x.strokeStyle = GRAPH_COL[k]; x.lineWidth = 2; x.beginPath();
    H.forEach((p, i) => { const xx = L + gw * p.t / maxT, yy = 6 + gh * (1 - p[k] / maxV); if (i) x.lineTo(xx, yy); else x.moveTo(xx, yy); });
    x.stroke();
  }
  // L4: 出てきた種類だけ
  $('legend').innerHTML = C.KINDS.filter(k => H.some(p => p[k] > 0)).map(k => `<span><i style="background:${GRAPH_COL[k]}"></i>${P.monsters[k].name}</span>`).join('');
}

// ---------------------------------------------------------------- 遊び方
let howIdx = 0, howFrom = 'title';
function monCanvas(kind, state) {
  const c = document.createElement('canvas'); c.width = c.height = 104;
  const x = c.getContext('2d');
  R.drawMonster(x, kind, 52, 54, 74, { kind, body: { iron: 5, charge: 5 }, dir: 1, id: 3, state: state || 'normal', evolveTo: kind, stateTicks: 60 }, 500);
  return c;
}
function buildHowto() {
  const sl = $('slides'); sl.innerHTML = '';
  const pages = [];
  // 1
  {
    const d = document.createElement('div'); d.className = 'slide';
    const D = P.dig;
    // L10: 1ページ目に目的と勝ち負けを置く
    d.innerHTML = `<div class="goalbox"><b>目的</b>：塔に来るひよっこから <b>宝箱</b> を守る！<br><b>勝ち</b>：全員倒す（やる気切れで帰らせてもOK）<br><b>負け</b>：宝箱を入口まで運ばれる</div>` +
      `<h3>① 壊すと生まれる</h3><p>通路のとなりの壁をタップすると壊せる（ハンマーを使う。壁${D.cost.soil}・岩${D.cost.rock}）。壁には <b style="color:#ffb35a">鉄分（オレンジの鉄のかけら）</b> と <b style="color:#8fe6ff">電力（水色の電気の粒）</b> が入っていて、多いほうのサビが生まれる。とくに濃い鉱脈は <b>オレンジの結晶＝サビ犬・青い大きな結晶＝サビゴーレム・雷の岩＝ライゼル・ラスト</b>。</p>` +
      `<div class="gemrow"><canvas class="gem" width="64" height="64"></canvas><canvas class="tiles" width="672" height="140"></canvas><div><b>鉱脈</b>：養分たっぷりの壁。強いサビが生まれる（オレンジの結晶＝サビ犬、青い結晶＝サビゴーレム、雷の岩＝ライゼル・ラスト）。<br><b>点滅する枠</b>：いま壊せて、何か生まれるマス。</div></div>` +
      `<p>まちがえて壊したら、準備中なら <b>「↶ もどす」</b>で直前の1回を取り消せる（壊してから${Math.round(P.undo.ticks / 10)}秒以内。生まれたサビも消えて、ハンマーも もどる）。<br><small>1回目で選んで2回目で壊す「慎重モード」は、ポーズ画面でONにできるよ。</small></p>`;
    // [tile] 壁の見本（タイル画像が読めていなければ図形の宝石マークと見本なし）
    {
      const tc = d.querySelector('canvas.tiles'), tx = tc.getContext('2d'), gem = d.querySelector('canvas.gem');
      const smp = [['soil0', 'ふつうの壁'], ['iron2', '鉄分'], ['charge2', '電力'], ['vein_iron', '鉄の鉱脈'], ['vein_charge', '濃い鉄'], ['vein_raizel', '電気の鉱脈']];
      let ok = true;
      smp.forEach(([n, t], k) => {
        if (!ok || !R.drawTileSample(tx, n, 8 + k * 112, 2, 96)) { ok = false; return; }
        tx.fillStyle = '#fff'; tx.font = '800 22px sans-serif'; tx.textAlign = 'center'; tx.fillText(t, 56 + k * 112, 128);
      });
      if (ok) gem.remove();
      else { tc.remove(); R.drawGem(gem.getContext('2d'), 32, 32, 22, 'nejimushi'); }
    }
    const rows = [['sabigoro', `鉄分 ${D.t1}〜${D.t2 - 1}`], ['nejimushi', `鉄分 ${D.t2}〜${D.t3.iron - 1}`], ['tokage', `鉄の鉱脈（鉄分 ${D.t3.iron}〜${D.t4.iron - 1}）`],
      ['hibana', `電力 ${D.t1}〜${D.t2 - 1}`], ['lamp', `電力 ${D.t2}〜${D.t3.charge - 1}`], ['golem', `とても濃い鉄の鉱脈（鉄分 ${D.t4.iron} 以上）`], ['raizel', `電気の鉱脈（電力 ${D.t3.charge} 以上）`]];
    for (const [k, t] of rows) { const r = document.createElement('div'); r.className = 'mrow'; r.appendChild(monCanvas(k)); r.insertAdjacentHTML('beforeend', `<div><b>${P.monsters[k].name}</b>　${t}<br>${KIND_TX[k]}</div>`); d.appendChild(r); }
    d.insertAdjacentHTML('beforeend', '<p>鉄分も電力も多い壁（混合鉱脈）は、<b>多いほう</b>のサビが生まれる（同じなら鉄）。</p><p>長押しすると、何が生まれそうか見られるよ。「養分」ボタンで数字も見える。浅いところは鉄、深いところは電気が多い。</p>');
    pages.push(d);
  }
  // 2 食物連鎖
  {
    const d = document.createElement('div'); d.className = 'slide';
    d.innerHTML = '<h3>② 食べて育つ（食物連鎖）</h3>';
    const c = document.createElement('canvas'); c.className = 'chain'; c.width = 680; c.height = 860; d.appendChild(c);
    const x = c.getContext('2d');
    const node = (k, cx, cy) => { x.fillStyle = 'rgba(255,255,255,.08)'; x.beginPath(); x.arc(cx, cy, 50, 0, Math.PI * 2); x.fill(); R.drawMonster(x, k, cx, cy, 80, { kind: k, body: { iron: 5, charge: 5 }, dir: 1, id: 2, state: 'normal' }, 300); x.fillStyle = '#fff'; x.font = '800 24px sans-serif'; x.textAlign = 'center'; x.fillText(P.monsters[k].name, cx, cy + 78); };
    const arrow = (x1, y1, x2, y2, col) => { x.strokeStyle = col; x.fillStyle = col; x.lineWidth = 5; x.beginPath(); x.moveTo(x1, y1); x.lineTo(x2, y2); x.stroke(); const a = Math.atan2(y2 - y1, x2 - x1); x.beginPath(); x.moveTo(x2, y2); x.lineTo(x2 - 18 * Math.cos(a - .5), y2 - 18 * Math.sin(a - .5)); x.lineTo(x2 - 18 * Math.cos(a + .5), y2 - 18 * Math.sin(a + .5)); x.closePath(); x.fill(); };
    const label = (t, lx, ly, col, al) => { x.fillStyle = col; x.font = '700 20px sans-serif'; x.textAlign = al || 'left'; x.fillText(t, lx, ly); };
    x.font = '900 28px sans-serif'; x.textAlign = 'center';
    x.fillStyle = '#ffb35a'; x.fillText('鉄の系統', 170, 32); x.fillStyle = '#8fe6ff'; x.fillText('電気の系統', 510, 32);
    x.fillStyle = '#e08a2c'; x.fillRect(90, 48, 160, 26); x.fillStyle = '#2aa6dc'; x.fillRect(430, 48, 160, 26);
    x.fillStyle = '#fff'; x.font = '700 19px sans-serif'; x.fillText('壁の鉄分', 170, 68); x.fillText('壁の電力', 510, 68);
    node('sabigoro', 170, 150); node('hibana', 510, 150);
    node('nejimushi', 170, 355); node('lamp', 510, 355);
    node('tokage', 170, 560); node('golem', 510, 560);
    arrow(170, 76, 170, 96, '#e08a2c'); arrow(510, 76, 510, 96, '#2aa6dc');
    label('吸って運ぶ', 154, 92, '#ffb35a', 'right'); label('吸って運ぶ', 526, 92, '#8fe6ff');
    // [v2.4] 食べる矢印（食べられる → 食べる）
    arrow(170, 240, 170, 298, '#ffe08a'); arrow(510, 240, 510, 298, '#ffe08a');
    label('食べられる', 154, 276, '#ffe08a', 'right'); label('食べられる', 526, 276, '#ffe08a');
    arrow(170, 444, 170, 504, '#ffe08a'); label('食べられる', 154, 482, '#ffe08a', 'right');
    arrow(236, 380, 446, 380, '#ffe08a'); label('電灯も食べる', 341, 368, '#ffe08a', 'center');
    arrow(232, 556, 452, 556, '#ff9a7a'); arrow(510, 444, 510, 504, '#ff9a7a');
    label('ゴーレムのごはん', 341, 544, '#ff9a7a', 'center'); label('食べられる', 526, 482, '#ff9a7a');
    x.setLineDash([8, 6]); arrow(214, 512, 214, 420, '#7dff9a'); x.setLineDash([]);
    label('卵を食べる', 226, 470, '#7dff9a');
    label('幼虫→サナギ→成虫', 240, 330, '#c9d2de');
    // [v2.5] 原作のルールに合わせた追加
    label('つぼみ→花→ふえる', 240, 140, '#ffd65a');
    x.setLineDash([4, 6]); arrow(214, 300, 214, 236, '#ffd65a'); x.setLineDash([]);
    label('花の胞子でしびれ', 226, 262, '#ffd65a');
    label('体力が多いと分裂', 444, 178, '#8fe6ff', 'right');
    label('電力で分裂', 446, 410, '#8fe6ff', 'right');
    label('2×3の巣で卵', 240, 604, '#ffb35a');
    label('横にしか', 566, 548, '#ff9a7a'); label('動かない', 566, 572, '#ff9a7a');
    // [v2.14.1] 切り札：サビゴーレムとライゼル・ラスト（上位種）。どちらもなんでも食べる
    node('raizel', 340, 770);   // [v2.14.2] 上位種のライゼル・ラストをいちばん下（頂点）に
    arrow(205, 625, 290, 720, '#ff9a7a'); arrow(475, 625, 390, 720, '#ff9a7a');
    label('食べられる', 200, 690, '#ff9a7a', 'right'); label('食べられる', 480, 690, '#ff9a7a');
    label('電気の鉱脈から', 280, 752, '#8fe6ff', 'right'); label('生まれる上位種', 280, 776, '#8fe6ff', 'right');
    label('雷翼ブレス', 280, 806, '#ff9a7a', 'right');
    label('なんでも食べる', 400, 776, '#ff9a7a');
    label('濃い鉄の鉱脈から', 670, 662, '#ffb35a', 'right');
    d.insertAdjacentHTML('beforeend', `<div class="goalbox"><b>ふえ方</b>：${MN('sabigoro')}は1歩ごとに少し弱り、弱ると<b>つぼみ</b>→養分${PM.sabigoro.moss.bud.flowerAt}で<b>花</b>→枯れると養分1につき1匹（最大${PM.sabigoro.moss.flower.spawnMax}匹）生む。${MN('nejimushi')}は一本道で<b>サナギ</b>になり、<b>成虫が幼虫を産む</b>。${MN('tokage')}は<b>2×3以上の空間</b>に巣を作って${Math.round(PM.tokage.lizard.layTicks / 10)}秒かけて卵を産む。${MN('hibana')}は<b>体力が多いと分裂</b>。${MN('lamp')}は<b>電力がたまると分裂</b>。${MN('golem')}は弱ると<b>卵を産んで倒れる</b>（数は増えない）。</div>`);
    d.insertAdjacentHTML('beforeend', `<div class="goalbox"><b>食べる・食べられる</b>：${MN('nejimushi')}は${MN('sabigoro')}とつぼみ・卵・フェロモンを食べる（<b>成虫は花も</b>）。${MN('tokage')}は${MN('nejimushi')}を食べる。${MN('lamp')}は${MN('hibana')}と${MN('nejimushi')}を食べる。${MN('golem')}と${MN('raizel')}は<b>なんでも食べる</b>（サビの花と、自分と同じ種類はのぞく）。${MN('sabigoro')}の花は胞子で${MN('nejimushi')}をしびれさせる。</div>`);
    d.insertAdjacentHTML('beforeend', '<p>サビやひよっこが倒れると、体の養分を<b>まわり7×7マスの壁</b>に1マス1ずつ返す（近い所から）。<b>その壁を壊すと、また生まれる！</b>（循環）　鉄分は壁が足りないと配りきれずに消え、電力は通路に落ちた分が消える。広間の作りすぎに注意。</p>');
    pages.push(d);
  }
  // 3 ひよっこ
  {
    const d = document.createElement('div'); d.className = 'slide';
    d.innerHTML = '<h3>③ ひよっこと対策</h3>';
    const ex = { warrior: 'wolf', mage: 'tsukiyo', priest: 'seraph', scout: 'fox', tank: 'guardian', boss: 'lionex' };
    for (const cls of Object.keys(ex)) {
      const cl = P.classes[cls];
      d.insertAdjacentHTML('beforeend', `<div class="crow"><div class="badge" style="border-color:${cls === 'boss' ? '#e02020' : cl.color};background-image:url(img/${ex[cls]}.webp)"><canvas class="cb" width="44" height="44" data-cls="${cls}"></canvas></div><div><b style="color:${cl.color}">${cl.label}</b><br>${CLASS_HINT[cls].split('→')[1]}</div></div>`);
    }
    const IC = P.intruderCommon;
    {
      const CL5 = ['warrior', 'mage', 'priest', 'scout', 'tank'];
      const rowH = (c) => { const k = P.classes[c]; return `<tr><td style="color:${k.color}">${k.label}</td><td>${k.hp}</td><td>${k.mp}</td><td>${k.atk}${k.magic ? '魔' : ''}</td><td>${k.pdef}</td><td>${k.mdef}</td><td>${Math.round(60 / k.moveTicks)}</td><td>${(c === 'warrior' || c === 'mage') ? 'キャラごとの技' : k.skill.name}</td></tr>`; };
      d.insertAdjacentHTML('beforeend', `<div class="goalbox"><b>ステータス</b>：ひよっこは <b>HP・MP・攻撃・物防・魔防・はやさ</b> と、MPを使う<b>スキル</b>を持つ。<b>ダメージ ＝ 攻撃 − 防御</b>（物理は物防、魔法は魔防。最低1）。ステージが進むと<b>LV</b>が上がって強くなる（名前の横の「Lv」）。</div>` +
        `<table class="stt"><tr><th></th><th>HP</th><th>MP</th><th>攻撃</th><th>物防</th><th>魔防</th><th>はやさ</th><th>スキル</th></tr>${CL5.map(rowH).join('')}</table>` +
        `<p><small>LV1の値。サビの攻撃：${['sabigoro', 'nejimushi', 'tokage', 'golem'].map(MN).join('・')}は<b>物理</b>（${MN('golem')}の火炎は魔法）、${MN('hibana')}・${MN('lamp')}・${MN('raizel')}は<b>魔法</b>。重装には電気系、魔法使い・僧侶には${MN('hibana')}、剣士には数と${MN('tokage')}の巣。</small></p>`);
    }
    const FT = IC.fatigue, BM = IC.bossMarch, CL = P.chars.mouse.traits.call;
    const ST = IC.straight;
    if (ST && ST.on) d.insertAdjacentHTML('beforeend', `<div class="goalbox"><b>ひよっこは突き当たりまで まっすぐ進む！</b> 分かれ道でも曲がらず、行き止まりに着いてから向きを変える（まだ行っていない道を選ぶ）。→ <b>曲がり角や行き止まりの作り方がカギ</b>。サビも突き当たりまでまっすぐ歩くよ。</div>`);
    d.insertAdjacentHTML('beforeend', `<div class="goalbox"><b>長い通路は武器になる！</b> ひよっこは${FT.freeSteps}マスより多く歩くと <b>つかれて攻撃が弱くなる</b>（汗のしずく、最大で×${FT.minMul}）。つづら折りや行き止まりで遠回りさせよう。</div>` +
      `<p><b>ボス</b>はサビに囲まれても、${Math.round(BM.holdTicks / 10)}秒たつと <b>戦いながら押し進んでくる</b>。足止めだけでなく、通り道にサビを重ねて倒しきろう。</p>` +
      `<p><b>チュータ</b>（斥候）は宝箱を見つけると、通路${CL.range}マス以内の仲間に${Math.round(CL.ticks / 10)}秒間だけ宝箱の場所を知らせる。</p>`);
    d.insertAdjacentHTML('beforeend', `<p>職業は <b>枠の色</b> と <b>右下のバッジ</b> で見分けよう（剣士＝剣・魔法使い＝杖・僧侶＝葉っぱ・斥候＝望遠鏡・重装＝盾・ボス＝王冠）。ボスは大きくて <b style="color:#ff6a6a">赤い枠</b>＋王冠。</p><p>ひよっこを倒すと「目を回して帰っていった」。ハンマーが ${IC.reward.normal}（ボスは${IC.reward.boss}）もらえて、壁に養分が残る。ひよっこは${Math.round(IC.stamina / 10)}秒で やる気が切れて帰ってしまう（★2にならない）。</p>`);
    for (const cv of d.querySelectorAll('canvas.cb')) {
      const x = cv.getContext('2d'), cls = cv.dataset.cls, col = P.classes[cls].color;
      const bi = R.uiIcon('cls_' + cls);   // [v2.3] 職業バッジの画像
      if (bi) { x.fillStyle = col; x.beginPath(); x.arc(22, 22, 21, 0, Math.PI * 2); x.fill(); x.drawImage(bi, 2, 2, 40, 40); continue; }
      x.fillStyle = col; R.badgeShape(x, cls, 22, 22, 15); x.fill(); x.strokeStyle = '#fff'; x.lineWidth = 2; x.stroke();
      x.translate(22, 22); R.drawMark(x, { warrior: 'sword', mage: 'star', priest: 'cross', scout: 'arrow', tank: 'shield', boss: 'crown' }[cls], 13);
    }
    pages.push(d);
  }
  // 4 宝箱と初代マイスター
  {
    const d = document.createElement('div'); d.className = 'slide';
    const ch = document.createElement('canvas'); ch.width = 200; ch.height = 150; ch.className = 'chestpic';
    const fl = F_IDS.map(k => { const sk = P.founders[k]; return `<div class="frow">${faceHTML(k)}<div><b style="color:${FOUNDER[k].color}">${FOUNDER[k].name}</b>「${sk.skill}」<br><small>${sk.desc}</small></div></div>`; }).join('');
    const tanto = P.stages.map(sd => `S${sd.id} ${FOUNDER[sd.founder].name}`).join('・');
    d.innerHTML = `<h3>④ 宝箱を守る</h3><div class="chestbox"></div>
      <p><b>宝箱</b>の中には、初代マイスターの<b>図面</b>が入っている。ひよっこが宝箱を持ち上げて <b>入口まで運んだら負け</b>。運んでいる途中でも、そのひよっこを倒せば宝箱はその場に落ちて、<b>そこに置かれたまま</b>になる（宝箱は自分では動かない）。</p>
      <p>「宝箱いどう」で、宝箱を通路の奥へ置こう。動かせるのは <b>準備中</b>と、ウェーブの合間（塔の中にひよっこがいないとき）だけ。</p>
      <div class="goalbox"><b>いちばんのコツ：侵入中も壊せる！</b><br>ひよっこが来てからも、ハンマーで枠が光る壁を壊してサビを足し続けよう。ひよっこを倒すと ハンマーが もらえる（${P.intruderCommon.reward.normal}、ボス${P.intruderCommon.reward.boss}）。</div>
      <p>★1 クリア　★2 全員倒す　★3 一度も宝箱をつかまれない</p>
      <div class="goalbox"><b>侵入の前に「宝箱はここでいい？」</b><br>侵入開始を押したとき（準備時間が0になったときも、時間が止まって）カメラが宝箱へ移動して、入口からの通路の長さを教えてくれる。近すぎるときは「宝箱を動かす」で奥の通路へ。ポーズ画面の設定で、ウェーブの前に毎回たしかめることもできる。</div>
      <h3>⑤ 初代マイスターのスキル</h3>
      <p>この塔を建てた<b>初代マイスター</b>5人が、ステージごとに1人ずつ<b>「試練の担当」</b>になる。担当のスキルは<b>1ステージ1回</b>。侵入中に「スキル」ボタン（担当の顔）を押そう。</p>
      ${fl}
      <p><small>担当：${tanto}（S${P.stages.length}は5人そろって「${P.founders.all.skill}」）。無限の試練では、ボスのウェーブでスキルがもどるたびに担当が交代する。</small></p>
      <h3>⑥ ストーリー（塔を引き継ぐ）</h3>
      <p>ストーリーは、ステージ1〜${P.stages.length}を<b>1つの塔</b>で続けて遊ぶ。壊した通路・壁の養分・サビ（たまご・サナギも）・宝箱の場所は、そのまま次のステージへ。ステージをクリアするとリザルトで <b>のこりハンマー＋試練ボーナス（倒したひよっこ・サビの数）＋タイムボーナス</b> がもらえて、ステージの基本の分と合わせて次のステージのハンマーになる。</p>
      <p>サビの数に上限はない。少ないときは応援のハンマーがもらえる。ステージの合間には、通路のまわりの壁に養分がしみ出して、新しい鉱脈も見つかる。</p>
      <p><b>負けたら、ストーリーはステージ1から</b>やり直し。途中でやめたときは、「あそぶ」→「ストーリー」で、止めたステージのはじめから遊べるよ。</p>
      <p><b>ミニマップ</b>（左上）：塔全体の図。白い枠が今見ているところ。赤い点＝ひよっこ、青い点＝宝箱。タップでその場所へ移動できる。</p>
      <p><b>無限の試練</b>：ストーリーとは別のモード（チャレンジ）。ウェーブごとに新しい鉱脈が見つかり、使わない行き止まりの通路は少しずつ壁にもどって養分がたまる。じっくり育てよう！</p>`;
    d.querySelector('.chestbox').appendChild(ch);
    R.drawChest(ch.getContext('2d'), 100, 132, 110, 'idle', 0);
    pages.push(d);
  }
  // [v2.3] 試練の強化
  if (P.upgrade.on) {
    const d = document.createElement('div'); d.className = 'slide';
    const U = P.upgrade, H = U.ham;
    const cur = camp && camp.snap && camp.snap.upg ? C.normUpg(P, camp.snap.upg) : null;
    d.innerHTML = `<h3>⑦ 試練の強化</h3><div class="goalbox"><b>ステージをクリアしたら、あまったハンマーで試練をきたえよう！</b><br>リザルトのあとの「試練の強化」画面で、サビやハンマーを <b>タップ（1ずつ）／長押し（連続）</b>。ゲージがいっぱいになると <b>LVアップ</b>。</div>` +
      `<p><b>サビ</b>：LVが1上がるごとに HP と攻撃が <b>${Math.round(U.hpPer * 100)}%</b> ずつアップ（今いるサビも、これから生まれるサビも）。必要なハンマーは 1段目 ${U.cost[1][0]}〜、2段目 ${U.cost[2][0]}〜、3段目 ${U.cost[3][0]}〜（LVが上がるほど増える）。盤面のサビの足もとに「Lv3」のように出るよ。</p>` +
      `<div class="uhow">${U.hamOrder.map(k => `<div>${icHTML(HAM_IC[k] || 'hammer')}<span><b>${H[k].name}</b>：${H[k].desc}</span></div>`).join('')}</div>` +
      `<p><b>なやみどころ</b>：注いだハンマーは、次のステージで壁を壊すのに使えなくなる。今すぐ守りを強くする？ あとで得するハンマーを育てる？</p>` +
      `<p><small>決定するまでは「やり直し」で全部もどせる。無限の試練では、ボスを倒したあとに強化できる。</small></p>` +
      (cur ? `<p>いまのストーリーのLV：${C.KINDS.map(k => `${P.monsters[k].name} <b>Lv${cur.mon[k].lv}</b>`).join('・')}／${U.hamOrder.map(k => `${H[k].name} <b>Lv${cur.ham[k].lv}</b>`).join('・')}</p>` : '');
    pages.push(d);
  }
  pages.forEach(p => sl.appendChild(p));
  $('howDots').innerHTML = pages.map(() => '<span></span>').join('');
}
function howGo(i) {
  const ps = document.querySelectorAll('#slides .slide');
  howIdx = Math.max(0, Math.min(ps.length - 1, i));
  ps.forEach((p, k) => p.classList.toggle('active', k === howIdx));
  document.querySelectorAll('#howDots span').forEach((p, k) => p.classList.toggle('on', k === howIdx));
  $('howPrev').disabled = howIdx === 0;
  $('howNext').textContent = howIdx === ps.length - 1 ? 'とじる' : 'つぎへ';
}
function openHowto(from) { howFrom = from; show('howto'); howGo(0); }
function closeHowto() { if (howFrom === 'game') { show('game'); } else if (howFrom === 'book') { show('book'); $('bookDetail').classList.remove('show'); } else show('title'); }

// ---------------------------------------------------------------- イベント登録
function bind() {
  $('btnPlay').addEventListener('click', () => { audio(); SFX.tap(); show('select'); });
  $('select').addEventListener('pointerdown', crackTap);   // [v2.13] 隠しステージ
  $('btnHow').addEventListener('click', () => { SFX.tap(); openHowto('title'); });
  // [v2.1] ものがたり：オープニングの会話をもう一度
  $('btnStory').addEventListener('click', () => { SFX.tap(); talk(STORY.opening, null, { force: true }); });
  $('talk').addEventListener('click', (e) => { if (e.target.id === 'tkSkip') { SFX.tap(); talkEnd(); return; } talkNext(); });
  $('endOk').addEventListener('click', () => { SFX.tap(); closeEnding(); });
  $('btnDemo').addEventListener('click', () => startStage(1, { ai: 'strategic', demo: true, speed: 2, skipIntro: true }));
  // L9: 遊び方はスワイプでも進める
  { let sx = null, sy = 0;
    $('slides').addEventListener('touchstart', (e) => { const t = e.changedTouches[0]; sx = t.clientX; sy = t.clientY; }, { passive: true });
    $('slides').addEventListener('touchend', (e) => {
      if (sx == null) return; const t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy; sx = null;
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) howGo(howIdx + (dx < 0 ? 1 : -1));
    }, { passive: true }); }
  $('selBack').addEventListener('click', () => show('title'));
  $('howBack').addEventListener('click', closeHowto);
  $('howPrev').addEventListener('click', () => howGo(howIdx - 1));
  $('howNext').addEventListener('click', () => { if (howIdx >= document.querySelectorAll('#slides .slide').length - 1) closeHowto(); else howGo(howIdx + 1); });

  const cv = $('cv');
  cv.addEventListener('pointerdown', onDown);
  cv.addEventListener('pointermove', onMove);
  cv.addEventListener('pointerup', onUp);
  cv.addEventListener('pointercancel', onCancel);
  cv.addEventListener('wheel', onWheel, { passive: false });
  $('zIn').addEventListener('click', () => { SFX.tap(); zoomBy(1.35); });
  $('zOut').addEventListener('click', () => { SFX.tap(); zoomBy(1 / 1.35); });
  $('zFit').addEventListener('click', () => { SFX.tap(); zoomFit(); });
  $('zMaster').addEventListener('click', () => { if (!g) return; SFX.tap(); const ma = g.master; panTo(ma.x, ma.y); });
  cv.addEventListener('contextmenu', (e) => { e.preventDefault(); if (g) { clearTimeout(lpTimer); pdown = null; longPress(evCell(e)); } });

  $('btnMove').addEventListener('click', () => { SFX.tap(); setMoveMode(!rend.moveMode); });
  $('btnSkill').addEventListener('click', () => { if (g && C.useSkill(g).ok) { /* イベントで演出 */ } });
  $('btnUndo').addEventListener('click', doUndo);
  $('btnView').addEventListener('click', () => { SFX.tap(); rend.view = !rend.view; $('btnView').classList.toggle('on', rend.view); });
  // [QA] 侵入開始を連打すると、同じ場所に出てくる「はやさ」が押されてしまうので 0.6秒は無視
  $('btnSpeed').addEventListener('click', () => { if (performance.now() - goAt < 600) return; SFX.tap(); speed = speed === 1 ? 2 : speed === 2 ? 4 : 1; });
  // M2: 準備時間が多く残っているときは確認する（チュートリアルの「侵入開始」手順では確認しない）
  $('btnGo').addEventListener('click', () => {
    if (!g || g.status !== 'prep') return;
    // [v2] 侵入開始を押したら、まず宝箱の位置を確認（「ここで侵入開始」で始まる）。AI・デモのときはそのまま
    if (ai || demo) { C.startInvasion(g); SFX.tap(); goAt = performance.now(); return; }
    openMasterConfirm('go');
  });
  $('btnPause').addEventListener('click', () => openPause());
  $('pResume').addEventListener('click', () => closePause());
  $('pRetry').addEventListener('click', () => askConfirm(campMode ? 'このステージを<b>はじめから</b>やり直す？<br><small>塔はステージが始まったときの状態にもどるよ</small>' : 'はじめから<b>やり直す</b>？<br><small>いまの塔は消えるよ</small>', 'やり直す', () => { closePause(); if (campMode) retryCampaignStage(); else startStage(stageId, ai ? { ai: ai.name, demo, speed, skipIntro: true } : {}); }));
  $('pSelect').addEventListener('click', () => askConfirm(campMode ? '<b>タイトル</b>にもどる？<br><small>「あそぶ」→「ストーリー」で、このステージのはじめから遊べるよ</small>' : '<b>あそぶ画面</b>にもどる？<br><small>いまの塔は消えるよ</small>', campMode ? 'タイトルへ' : 'もどる', () => { closePause(); endTut(false); const cm = campMode; g = null; show(cm ? 'title' : 'select'); }));
  $('swConfirm').addEventListener('click', () => { save.settings.confirmEveryWave = !save.settings.confirmEveryWave; persist(); syncSwitches(); });
  $('mcGo').addEventListener('click', () => { SFX.tap(); masterConfirmGo(); });
  $('mcMove').addEventListener('click', () => { SFX.tap(); masterConfirmMove(); });
  $('mcBack').addEventListener('click', () => { SFX.tap(); closeMasterConfirm(); goAt = performance.now(); });
  $('mvBack').addEventListener('click', () => { SFX.tap(); if (mconf) { mconf.moving = false; setMoveMode(false); $('mvbar').classList.remove('show'); showMasterConfirm(); } });
  const mini = $('mini');
  mini.addEventListener('pointerdown', (e) => { if (!g) return; e.preventDefault(); e.stopPropagation(); miniDown = true; try { mini.setPointerCapture(e.pointerId); } catch (er) { /* */ } miniGo(e, true); });
  mini.addEventListener('pointermove', (e) => { if (miniDown) miniGo(e, false); });
  mini.addEventListener('pointerup', () => { miniDown = false; });
  mini.addEventListener('pointercancel', () => { miniDown = false; });
  $('cfYes').addEventListener('click', () => { const f = confirmCb; closeConfirm(); if (f) f(); });
  $('cfNo').addEventListener('click', () => closeConfirm());
  $('pHow').addEventListener('click', () => { openHowto('game'); });
  $('swCareful').addEventListener('click', () => { save.settings.careful = !save.settings.careful; persist(); syncSwitches(); });
  $('swSound').addEventListener('click', () => { save.settings.sound = !save.settings.sound; persist(); syncSwitches(); });
  $('sheetX').addEventListener('click', hideSheet);
  $('intro').addEventListener('click', () => closeIntro());
  $('tut').addEventListener('click', (e) => { if (e.target.id === 'tutSkip') { running = true; endTut(true); return; } if (tut && tut.step === 'during') endTut(true); });

  $('rRetry').addEventListener('click', () => { if (campMode) retryCampaignStage(); else startStage(stageId, ai ? { ai: ai.name, demo, speed, skipIntro: true } : {}); });
  $('rNext').addEventListener('click', () => {
    if (campMode) { if (campNext) HOOKS.beforeNextStage(campNext, (sn) => startStage(sn.stage, { snapshot: sn, campaign: true, story: true })); return; }
    if (String(stageId)[0] === 't') { const i = P.trainings.findIndex(t => t.id === stageId), nx = P.trainings[i + 1]; if (nx) startStage(nx.id); return; }
    if (unlocked(stageId + 1)) startStage(stageId + 1);
  });
  $('rSelect').addEventListener('click', () => { const cm = campMode; g = null; show(ai && demo || cm ? 'title' : 'select'); });
  $('rUpg').addEventListener('click', () => redoUpgrade());
  // [v2.3] 強化画面
  $('upTabMon').addEventListener('click', () => { upHoldStop(); upTab('mon'); });
  $('upTabHam').addEventListener('click', () => { upHoldStop(); upTab('ham'); });
  $('upReset').addEventListener('click', upReset);
  $('upOk').addEventListener('click', upOk);
  $('upGrid').addEventListener('pointerdown', (e) => { const el = e.target.closest('.ucard'); if (!el) return; e.preventDefault(); upHoldStart(el); });
  for (const t of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(t, upHoldStop);
  $('upGrid').addEventListener('pointerleave', upHoldStop);
  $('upGrid').addEventListener('contextmenu', (e) => e.preventDefault());
  $('upGrid').addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('.ucard')) { e.preventDefault(); upPour(e.target.closest('.ucard')); } });
  $('rRestart').addEventListener('click', () => { SFX.tap(); newCampaign(); });

  window.addEventListener('resize', () => { if (cur === 'game') { fitCanvas(); placeTut(); placeSheet(); } if (cur === 'result') drawGraph(); });
  // [ls] ページ自体のピンチ拡大・ダブルタップ拡大を止める（盤面のピンチはキャンバスで処理）
  document.addEventListener('touchmove', (e) => { if (e.touches && e.touches.length > 1) e.preventDefault(); }, { passive: false });
  document.addEventListener('wheel', (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });
  document.addEventListener('visibilitychange', () => { if (document.hidden && cur === 'game' && g && running && (g.status === 'prep' || g.status === 'invasion') && !AUTO) openPause(); });
  // iOS のピンチ防止。ダブルタップ拡大は CSS の touch-action: manipulation で止める
  // （H1: 以前の「300ms以内の touchend を preventDefault」は連打のクリックを消していたので削除）
  document.addEventListener('gesturestart', (e) => e.preventDefault());
}
// タイトル画面などゲーム画面の外での確認（#confirm はゲーム画面の中にあるので、一時的に外へ出して使う）
function askConfirmT(html, okLabel, cb) {
  const el = $('confirm'), outside = cur !== 'game';
  const back = () => { $('cfNo').removeEventListener('click', back); if (outside) { $('game').appendChild(el); el.style.zIndex = ''; } };
  if (outside) { $('app').appendChild(el); el.style.zIndex = 60; }
  $('cfNo').addEventListener('click', back);
  askConfirm(html, okLabel, () => { back(); cb(); });
}
// 確認ダイアログ（M2）
let confirmCb = null, confirmPaused = false;
function askConfirm(html, okLabel, cb) {
  confirmCb = cb; $('cfMsg').innerHTML = html; $('cfYes').textContent = okLabel || 'はい';
  confirmPaused = !paused; paused = true;
  $('confirm').classList.add('show');
}
function closeConfirm() {
  $('confirm').classList.remove('show');
  if (confirmPaused && !$('pause').classList.contains('show')) paused = false;
  confirmPaused = false; confirmCb = null;
}
// [pt] 縦持ちが基本・横持ちにも対応（向きの案内・自動ポーズは出さない）
function syncSwitches() { $('swCareful').classList.toggle('on', !!save.settings.careful); $('swSound').classList.toggle('on', !!save.settings.sound); $('swConfirm').classList.toggle('on', !!save.settings.confirmEveryWave); syncSoundIc(); }
function openPause() {
  if (!g) return; paused = true; syncSwitches();
  // M1: ポーズ画面にも目標を表示
  const sd = g.stageDef;
  $('pGoal').innerHTML = `<b>${stageId === 'endless' ? '無限の試練' : stageId === 'cx' ? `隠しステージ　${sd.name}` : String(stageId)[0] === 'c' ? `チャレンジ${stageId.slice(1)}　${sd.name}` : String(stageId)[0] === 't' ? `トレーニング${stageId.slice(1)}　${sd.name}` : `${campMode ? 'ストーリー ' : ''}ステージ${stageId}　${sd.name}`}</b><br>${GOALS[stageId] || sd.desc || ''}`;
  $('pSelect').textContent = campMode ? 'タイトルへ' : 'あそぶ画面へ';
  $('pRetry').textContent = 'やり直す'; $('pRetry').style.display = campMode ? 'none' : '';   // [v2.11.2] ストーリーは途中からやり直せない
  $('pause').classList.add('show');
}
function closePause() { paused = false; $('pause').classList.remove('show'); }

// ---------------------------------------------------------------- [v2.5] バージョン・おしらせ・きろく・図鑑
const VERSION = window.ASSET_V || '?';   // [v2.6] 版番号は index.html の ASSET_V 1か所だけで管理する（ここは読むだけ）
// 更新のおしらせ（新しい順）。生徒が読める平易なことばで短く
const CHANGELOG = [
  { ver: '2.16.5', date: '2026-12-12', items: [ '全クリア時の担当のセリフも「まだ認めない」に統一、時間切れのセリフを別に', 'クーラの語尾「ぷる」、チュートリアル・負けたときのヒント・遊び方の表記を修正', 'ひよっこが来ないチャレンジは、担当スキルとHUDの「まだ来ていない」を出さない', 'トレーニングの準備時間を表示、強化画面の攻撃を整数に、図鑑の卵・ボスLvの説明を修正', 'リザルトの宝箱を閉じた絵に、スコア表記を整理、細かい配置のずれを修正' ] },
  { ver: '2.16.4', date: '2026-12-11', items: [ 'サビゴーレムが生まれるとき、壁の鉄分が体に入らず まわりに押し出されていたのを修正', 'スライムだけのチャレンジで、鉄分24以上の壁から何も生まれなかったのを修正', '無限の試練にアウルム・ノクスが出ないように', 'エンディング：初代マイスターは まだ認めない（出直してこい）。マイスターの塔2へのリンク', '負けたとき「宝箱を運び出された！」', '遊び方・図鑑・ヒント・会話の古い説明や数字のずれを直した', 'あそぶ画面のカードで顔アイコンが説明に重ならないように ほか見た目の修正' ] },
  { ver: '2.16.3', date: '2026-12-08', items: [ 'トレーニング2：ワームがつぼみを食べて花がさかないことがあったのを修正（スライムだけが生まれる）', 'チャレンジ4：ゴーレムが出る濃い鉄の鉱脈を、遠くに2か所かくした' ] },
  { ver: '2.16.2', date: '2026-12-08', items: [ 'ひよっこの技にLv（1〜5）。LVが高いほど強化版の技になる' ] },
  { ver: '2.16.1', date: '2026-12-08', items: [ 'ひよっこ登場のイラストが切れないように', 'パンピ・ケタケタ・ツギハギは登場しないように（図鑑からも外した）' ] },
  { ver: '2.16', date: '2026-12-08', items: [ 'ひよっこの攻撃を<b>マイスターの塔2の技</b>に（キャラごとの技・攻撃の種類。例：ウルフ「牙刃連射」、ドド先輩「籠手の衝撃波」、ツキヨ「流れ星」）', '図鑑のひよっこに技を表示' ] },
  { ver: '2.15.1', date: '2026-12-08', items: [ 'トレーニングの説明をシンプルに（やること・コツだけ。スキルは使わない）' ] },
  { ver: '2.15', date: '2026-12-08', items: [ '<b>トレーニング</b>8つを追加（順番に解放）', 'ストーリーは、トレーニングをぜんぶクリアすると遊べるように（すでに遊んでいる人はそのまま）' ] },
  { ver: '2.14.6', date: '2026-12-06', items: [ 'ライゼル・ラストを強化画面で強化できるようにした（ゴーレムとは別のLV）' ] },
  { ver: '2.14.5', date: '2026-12-06', items: [ 'ホーム画面に追加したときの名前を「マイスターの塔3」に、アイコンをひよこの絵に' ] },
  { ver: '2.14.3', date: '2026-12-06', items: [ '鉱脈の見た目を3つに：オレンジの結晶＝サビ犬、青い結晶＝サビゴーレム、雷の岩＝ライゼル・ラスト', 'ライゼル・ラストの卵の絵を追加' ] },
  { ver: '2.14.2', date: '2026-12-06', items: [ '食物連鎖の図：上位種のライゼル・ラストをいちばん下に' ] },
  { ver: '2.14.1', date: '2026-12-06', items: [ '遊び方の食物連鎖の図にサビゴーレムをもどした' ] },
  { ver: '2.14', date: '2026-12-06', items: [ '新しいサビ「<b>ライゼル・ラスト</b>」（錆翼竜）：電気の鉱脈（電力20以上）から生まれる、ゴーレムの電力版。雷翼ブレス・まわりのサビを強くする', 'サビゴーレムは、とても濃い鉄の鉱脈（鉄分24以上）から生まれるようにした', 'サビゴーレムの火炎が出ていなかったのを直した' ] },
  { ver: '2.13.3', date: '2026-12-06', items: [ 'ひみつの演出の絵を新しくした' ] },
  { ver: '2.13.2', date: '2026-12-06', items: [ 'ひみつのカードが出る場所を「ストーリー」のタブに' ] },
  { ver: '2.13.1', date: '2026-12-06', items: [ 'ひみつのカードを長押しすると、もとにもどせるようにした' ] },
  { ver: '2.13', date: '2026-12-06', items: [ '<b>ひみつ</b>：あそぶ画面の何もない所を10回タップすると……？' ] },
  { ver: '2.12.1', date: '2026-12-06', items: [ '図鑑のひよっこのステータスを、ストーリーに出るときの数値に', '回復役の「詠唱して復活」を図鑑に追加', 'サビが時間で少しずつ弱ることを図鑑に追加', '図鑑のつぼみ・花の絵を新しい絵に' ] },
  { ver: '2.12', date: '2026-12-06', items: [ 'ストーリーのステージ2〜8で、準備時間を約2/3に短くした', 'ステージ2〜8に<b>あとから来る2組目</b>を追加（1組目が来てから40〜60秒後）' ] },
  { ver: '2.11.5', date: '2026-12-06', items: [ 'タイトルのイラストを新しくした', '全ステージ★3でタイトルにソウルが出る古い演出をなくした' ] },
  { ver: '2.11.4', date: '2026-12-05', items: [ 'ひよっこが来ないチャレンジで、時間切れのときに宝箱の確認が出て画面が止まる不具合を直した（時間切れは負けになる）' ] },
  { ver: '2.11.3', date: '2026-12-04', items: [ 'iPhoneで画面が上にずれて下があく問題を直した（Safariのツールバーが隠れたときも画面いっぱいに）', '「ステージ選択」ボタンを「あそぶ画面へ」に' ] },
  { ver: '2.11.2', date: '2026-12-04', items: [ 'ストーリーは<b>負けたら最初から</b>（ステージ1から）。「このステージをやり直す」はなくした' ] },
  { ver: '2.11.1', date: '2026-12-04', items: [ '匠に<b>歩く絵</b>（マイスターの塔2の絵）と顔の絵を入れた' ] },
  { ver: '2.11', date: '2026-12-04', items: [ '新しい絵：<b>サビのつぼみ（小・大）・サビの花・枯れかけの花</b>、胞子としびれ、ゴーレムの卵、フェロモン', '回復役の<b>復活の詠唱</b>に魔法陣と光の柱、復活・詠唱を止めたときのエフェクト', 'あそぶ画面のカードの背景を新しい絵に（ストーリー／？？？／トレーニング／チャレンジ）' ] },
  { ver: '2.10.2', date: '2026-12-04', items: [ 'ステージ8のボスの名前を「匠空」から<b>「匠」</b>に（同じ人物）' ] },
  { ver: '2.10.1', date: '2026-12-04', items: [ '一時停止の「タイトルへ」の確認で、ボタンが両方「もどる」だったのを「やめる／タイトルへ」に。古い「つづきから」の説明を直した' ] },
  { ver: '2.10', date: '2026-12-04', items: [ '<b>チャレンジ1〜9</b>を追加（わんわん大行進／宝箱のゆめ／スライムだけの塔／ゴーレムをさがせ／ワームの行進／電灯まつり／ハンマー節約令／ふたりの騎士／スライム名人）', '目標つきのチャレンジは、上の帯に のこり時間と目標の進み具合が出る' ] },
  { ver: '2.9', date: '2026-12-04', items: [ 'メニューを整理：タイトルは「あそぶ」から <b>ストーリー／トレーニング／チャレンジ</b> を選ぶ', 'ストーリーは<b>通しで遊ぶ</b>（ステージ1→8）。「つづきから」「はじめから」はなくし、ストーリーを選ぶと続きから始まる', 'ストーリーをクリアすると<b>裏ストーリー</b>が出る（それまでは ？？？）' ] },
  { ver: '2.8.3', date: '2026-12-04', items: [ '回復役は<b>あきらめて帰らない</b>。仲間が倒れると、まわりにサビがいない所で立ち止まって<b>復活の呪文</b>をとなえ、仲間を復活させる（攻撃すると詠唱やりなおし）' ] },
  { ver: '2.8.2', date: '2026-12-04', items: [ 'ひよっこが<b>早く帰りすぎ</b>ないように：つかれて帰るまでの時間を 3分→10分に' ] },
  { ver: '2.8.1', date: '2026-12-04', items: [ 'ボルトワームが<b>食べられすぎ</b>ないように：サビ犬・サビ電灯は おなかがすいた時だけ食べる（おなかのすく速さも ゆっくりに）' ] },
  { ver: '2.8', date: '2026-12-04', items: [ '<b>表ストーリーを作り直した</b>：ステージ1〜8。1ステージ1回の侵入で、ひよっこは1〜3人', '配役はマイスターの塔のキャラ（vol.1中心＋vol.2）。題名・セリフ・会話はオリジナル', 'ひよっこの強さ・人数・来るまでの時間は原作の流れに合わせた（ステージごとに準備時間がちがう）', 'ひよっこが入ってくるときに、肩書きとセリフが出る' ] },
  { ver: '2.7.12', date: '2026-12-04', items: [ 'はじめの壁の養分を<b>3〜5くらい</b>に上げた（スライムに1回吸われても空っぽになりにくい）' ] },
  { ver: '2.7.11', date: '2026-12-04', items: [ '<b>花の期間を短く</b>（約45秒→約22秒）', '<b>ボルトワームが育ちやすく</b>：食べると少し回復し、サナギになれる体力を6割→5割に（胞子で弱ったまま育たなかった）' ] },
  { ver: '2.7.10', date: '2026-12-04', items: [ '上のステータス帯の高さを固定。2段目はひよっこ用にいつも空けておくので、<b>盤面が上下に動かない</b>' ] },
  { ver: '2.7.9', date: '2026-12-03', items: [ 'ステージの<b>サビの数の上限をなくした</b>（全体・種類ごと・次のステージへの持ち越しとも）' ] },
  { ver: '2.7.8', date: '2026-12-03', items: [ 'サビスライム以外は原作どおり<b>時間とともに体力が少しずつ減る</b>（寿命で急に倒れない）。食べる・吸うと回復して長生き', 'サビ犬は歩いて減るのをやめ時間で減る（産卵中は減らない）', 'サビゴーレムが自然に弱らない不具合を直した（弱ると卵を産む）' ] },
  { ver: '2.7.7', date: '2026-12-03', items: [ 'はじめの地図は<b>低い養分だけ</b>（鉱脈なし）。強いサビは、サビスライムが運んでためた壁から生まれる' ] },
  { ver: '2.7.6', date: '2026-12-03', items: [ 'はじめの壁の養分を<b>低い値（1〜3くらい）を全体にたくさん</b>に', '<b>はじめからサビ犬・サビゴーレムが生まれる壁はなし</b>。鉱脈はボルトワーム・サビ電灯まで。頂点はサビたちが養分をためて生まれる' ] },
  { ver: '2.7.5', date: '2026-12-03', items: [ '原作どおり<b>サビの芽をなくした</b>：壁を壊すとすぐサビスライムが生まれる', '図鑑に<b>サビのつぼみ・サビの花</b>を追加（芽の絵で見せ分け）' ] },
  { ver: '2.7.4', date: '2026-12-03', items: [ 'ボルトワームが<b>つぼみ</b>を食べるように（成虫は<b>花</b>も）。原作どおり' ] },
  { ver: '2.7.3', date: '2026-12-03', items: [ 'ボタン・ウィンドウ・会話・図鑑カードの枠を、<b>形に合った35種類の枠から自動でえらぶ</b>ように（横長・縦長でも引き伸ばされない）', '金色ボタンの光の線が引き伸ばされていたのを直した', '花の胞子でボルトワームが倒されないように（しびれさせて少し弱らせるだけ）' ] },
  { ver: '2.7.2', date: '2026-12-03', items: [ 'ボルトワームの<b>食べすぎ</b>をおさえた（おなかがすく速さを半分、1匹でまんぷくになりやすく、食べての回復なし）', 'サビスライムが弱ってつぼみになりやすく（吸ったときの回復を3→1）、花が枯れると<b>養分1につき1匹（最大8匹）</b>生む' ] },
  { ver: '2.7.1', date: '2026-12-03', items: [ 'ウィンドウ・ボタン・会話の枠を新しい紺と金の枠に' ] },
  { ver: '2.7', date: '2026-12-03', items: [
    '倒れたときの養分の返し方を原作どおり<b>まわり7×7マス</b>に（近い所から1マス1ずつ。電力は通路に落ちると消える）',
    'サビたちの体力を原作の<b>体力上限</b>に合わせた（サビスライム16、花18など）。食べると上限まで回復できる',
    'つぼみは弱った体力のまま。花の胞子の回数制限をなくした',
    'ボルトワームの幼虫がゴーレムの卵、フェロモンも食べるように。サビ電灯はときどき1マスずれて撃つ',
    'サビゴーレムがひよっこにやられて卵を産むと、さらに養分の半分を土に出す。卵をこわされると中身は消える',
  ] },
  { ver: '2.6', date: '2026-12-03', items: [
    'サビたちの生き方を<b>原作どおり</b>に作り直した：サビスライムは弱ると<b>つぼみ→花</b>になり、枯れると仲間を生む。ボルトワームは一本道で<b>サナギ</b>になり成虫が幼虫を産む。サビ犬は<b>2×3の巣</b>で卵を産む',
    '火花小鬼は体力が多いと分裂、サビ電灯は<b>ちらつき光</b>を床に置く、サビゴーレムは<b>横にしか動かない</b>かわりに火炎をはく',
    '壁の養分（0〜30）とサビの体力・攻撃を<b>原作の大きさ</b>にした（ひよっこも強くなった）',
    '塔の中に<b>同じひよっこが2人</b>いないようになった。遊び方の食物連鎖も新しくなった'] },
  { ver: '2.5', date: '2026-12-03', items: [
    'ひよっこが<b>歩き絵</b>で歩くようになった（向きが変わる・宝箱は頭の上に持ち上げて運ぶ）',
    '顔アイコン・スキルの演出・サビの芽や巣・ボタンや会話の枠など、<b>新しい絵</b>がたくさん',
    '<b>図鑑</b>（ひよっこ／サビ）・<b>きろく</b>・この<b>おしらせ</b>ができた'] },
  { ver: '2.4', date: '2026-12-02', items: [
    '塔が <b>100×70</b> マスの大きさに。ミニマップで動き回れる',
    '<b>サビたちを作り直し</b>：サビの芽・巣・卵・サナギ。鉱脈からサビ犬・サビゴーレム',
    'ひよっこに LV・MP・スキル（回転斬り・貫通の雷・回復 など）'] },
  { ver: '2.3', date: '2026-12-02', items: [
    'ステージのあとに<b>試練の強化</b>：のこりハンマーでサビやハンマーをLVアップ',
    'ボタンや卵・サナギに<b>アイコンの絵</b>'] },
  { ver: '2.2', date: '2026-12-02', items: [
    '<b>縦持ち</b>が基本の画面に（上にステータス、下に操作ボタン）。横持ちでも遊べる'] },
  { ver: '2.1', date: '2026-12-02', items: [
    '<b>ひよっこのくせになまいきだ</b> に生まれ変わり：初代マイスター5人の会話と、ステージごとの担当スキル',
    '守るものは図面の入った<b>宝箱</b>。入口まで運ばれたら負け'] },
  { ver: '2.0', date: '2026-12-02', items: [
    '<b>キャンペーン</b>：S1→S6 を同じ塔で続けて遊ぶ（通路・サビ・宝箱を引き継ぐ）。「つづきから」も'] },
];
const BOOK_KEY = 'hiyokko-book-v1';
let book = { seenVer: null, rec: { plays: 0, campClears: 0, stage: {}, kills: 0, births: 0, endlessBest: 0, playSec: 0 }, foes: {}, mons: {} };
let bookFresh = true;   // 記録がまだない（はじめての起動）
try {
  const b = JSON.parse(localStorage.getItem(BOOK_KEY) || 'null');
  if (b) { bookFresh = false; book = Object.assign(book, b, { rec: Object.assign(book.rec, b.rec || {}) }); }
} catch (e) { /* 読めなければ初期値 */ }
function persistBook() { try { localStorage.setItem(BOOK_KEY, JSON.stringify(book)); } catch (e) { /* 保存できない環境 */ } }
// 本当のプレイだけ数える（AI・デモは数えない）
function counting() { return !ai && !demo && String(stageId)[0] !== 't'; }   // [v2.15] トレーニングは図鑑・きろくに数えない
let bookSeen = new Set(), playAcc = 0, playSaveAt = 0;
function bookMeet(cid) {
  const f = book.foes[cid] || (book.foes[cid] = { met: 0, ko: 0 });
  f.met++;
}
function bookMon(key, n) { book.mons[key] = (book.mons[key] || 0) + (n || 0); }
// ゲームのイベントから加算（handleEvents から呼ぶ）
function bookEvent(e) {
  if (!counting()) return;
  switch (e.type) {
    case 'knockout': book.rec.kills++; (book.foes[e.cid] || (book.foes[e.cid] = { met: 1, ko: 0 })).ko++; break;
    case 'spawn': case 'birth': book.rec.births++; bookMon(e.kind, 1); if (e.how === 'dig' && P.monsters[e.kind].sprout) bookMon('sprout', 0); break;
    case 'evolve': bookMon(e.kind, 0); break;
    case 'egg': bookMon('egg', 0); break;
    case 'pupa': bookMon('pupa', 0); break;
    case 'bud': bookMon('bud', 0); break;   // [v2.7.5]
    case 'bloom': if (!e.how) bookMon('flower', 0); break;
  }
}
// 0.25秒ごと：塔に入ってきたひよっこを登録（はじめて出会う）
function bookScan() {
  if (!g || !counting()) return;
  for (const it of g.intruders) if (!bookSeen.has(it.id)) { bookSeen.add(it.id); bookMeet(it.cid); }
}
function bookStartGame() { bookSeen = new Set(); if (counting()) { book.rec.plays++; persistBook(); } }
function bookPlayTime(dt) {
  if (!counting()) return;
  playAcc += dt;
  if (playAcc >= 1000) { const s = (playAcc / 1000) | 0; book.rec.playSec += s; playAcc -= s * 1000; }
  const now = performance.now(); if (now - playSaveAt > 30000) { playSaveAt = now; persistBook(); }
}
const RANK_ORD = { S: 4, A: 3, B: 2, C: 1 };
function bookResult(r) {
  if (!counting()) return;
  if (g.endless) book.rec.endlessBest = Math.max(book.rec.endlessBest || 0, r.wave || 0);
  else if (r.won) {
    let rank = null; try { rank = C.stageResult(g).rank; } catch (e) { rank = null; }
    const sec = Math.round(g.tick / 10), o = book.rec.stage[stageId] || {};
    if (rank && (!o.rank || RANK_ORD[rank] > RANK_ORD[o.rank])) o.rank = rank;
    if (!o.sec || sec < o.sec) o.sec = sec;
    o.clears = (o.clears || 0) + 1;
    book.rec.stage[stageId] = o;
  }
  persistBook();
}
// おしらせ
function openNews(all) {
  const list = all ? CHANGELOG : CHANGELOG.slice(0, 1);
  $('newsTitle').textContent = all ? 'おしらせ（更新のきろく）' : `ver ${VERSION} になったよ！`;
  $('newsBody').innerHTML = list.map(c => `<div class="nv"><b>ver ${c.ver}</b>${c.date ? `<small>${c.date}</small>` : ''}<ul>${c.items.map(t => `<li>${t}</li>`).join('')}</ul></div>`).join('');
  $('news').classList.add('show'); $('newsBody').scrollTop = 0;
  book.seenVer = VERSION; persistBook(); $('newsDot').classList.remove('on');
}
function closeNews() { $('news').classList.remove('show'); }
// 起動時：前に見たバージョンと違えば最新版のおしらせ。はじめての起動（記録なし）は出さない（オープニングを優先）
function newsOnBoot() {
  if (bookFresh) { book.seenVer = VERSION; persistBook(); return false; }
  if (book.seenVer !== VERSION) { openNews(false); return true; }
  return false;
}
// きろく
function fmtLong(sec) { sec = sec | 0; const h = (sec / 3600) | 0, m = ((sec % 3600) / 60) | 0; return h ? `${h}時間${m}分` : `${m}分${sec % 60}秒`; }
function openRecords() {
  const r = book.rec;
  const row = (a, b) => `<div class="rr"><span>${a}</span><b>${b}</b></div>`;
  let html = row('遊んだ回数', r.plays + '回') + row('ストーリーのクリア', r.campClears + '回') + row('倒したひよっこ', r.kills + '人') +
    row('生まれたサビ', r.births + '匹') + row('無限の試練の最高WAVE', (Math.max(r.endlessBest || 0, save.endlessBestWave || 0) || '—')) + row('合計プレイ時間', fmtLong(r.playSec));
  html += '<div class="rsh">ステージの最高ランクと最速クリア</div><div class="rstg">';
  for (const sd of P.stages) {
    const o = r.stage[sd.id] || {}, u = o.rank ? R.ui2URL(MEDAL[o.rank]) : null;
    html += `<div class="rs"><span class="rn">S${sd.id}</span>` + (o.rank ? (u ? `<span class="md" style="background-image:url(${u})"><b>${o.rank}</b></span>` : `<span class="md txt"><b>${o.rank}</b></span>`) : '<span class="md none">—</span>') +
      `<small>${o.sec ? fmt(o.sec) : '--:--'}</small></div>`;
  }
  html += '</div>';
  $('recBody').innerHTML = html;
  $('recs').classList.add('show');
}
// 図鑑
const MON_BOOK = ['sabigoro', 'nejimushi', 'tokage', 'hibana', 'lamp', 'golem', 'raizel', 'bud', 'flower', 'egg', 'pupa'];
const MON_EXTRA = {
  bud: { name: 'サビのつぼみ', icon: () => 'img/eco/bud_s.webp', tx: `${MN('sabigoro')}は鉄分${PM.sabigoro.moss.budAt.bodyMin}以上で体力${PM.sabigoro.moss.budAt.hpMax}以下に弱ると<b>つぼみ</b>になる。動かず、まわり2マスの壁から鉄分を吸い、${PM.sabigoro.moss.bud.flowerAt}たまると花に。吸えないと枯れる。${MN('nejimushi')}に食べられる。` },
  flower: { name: 'サビの花', icon: () => 'img/eco/flower.webp', tx: `<b>胞子</b>で${MN('nejimushi')}（優先）とひよっこをしびれさせる。まわり3マスから鉄分を吸い、枯れると吸った養分1につき1匹（最大${PM.sabigoro.moss.flower.spawnMax}匹）の${MN('sabigoro')}を生む。${MN('nejimushi')}の成虫に食べられる。` },
  egg: { name: 'サビの卵', icon: () => R.uiIconURL('egg_iron'), tx: `サビが産む。しばらくすると生まれる。${MN('tokage')}は巣の中、${MN('golem')}と${MN('raizel')}は弱ると大きな卵を産む。${MN('nejimushi')}は${MN('tokage')}・${MN('golem')}・${MN('raizel')}の卵を食べる。` },
  pupa: { name: 'サナギ', icon: () => R.uiIconURL('pupa'), tx: `${MN('nejimushi')}の幼虫は、鉄分が${PM.nejimushi.bug.pupaBody}以上たまり体力があると、<b>一本道</b>でサナギになり、やがて成虫（大きく強い）になる。` },
};
const HOW_TX = (() => { const D = P.dig; return { sabigoro: `鉄分 ${D.t1}〜${D.t2 - 1} の壁`, nejimushi: `鉄分 ${D.t2}〜${D.t3.iron - 1} の壁`, tokage: `鉄分 ${D.t3.iron}〜${D.t4.iron - 1} にたまった壁`, hibana: `電力 ${D.t1}〜${D.t2 - 1} の壁`, lamp: `電力 ${D.t2}〜${D.t3.charge - 1} の壁`, golem: `鉄分 ${D.t4.iron} 以上にたまった壁`, raizel: `電力 ${D.t3.charge} 以上にたまった壁` }; })();   // [v3.0] 原作の大きさ
const GROW_TX = { sabigoro: 'つぼみ→花→枯れると増える', nejimushi: '一本道でサナギ→成虫が幼虫を産む', tokage: '2×3以上の空間に巣を作って卵', hibana: '体力が多くなると分裂', lamp: '電力がたまると分裂', golem: '弱ると卵を産んで倒れる（数は増えない）', raizel: '弱ると卵を産んで倒れる（数は増えない）' };
const ATK_TX = { sabigoro: '物理', nejimushi: '物理', tokage: '物理・見つけると速くなる', hibana: '魔法・MPを減らす', lamp: `魔法・まっすぐ${PM.lamp.range}マスの雷・ちらつき光`, golem: '物理・となりにかみつき＋横一列に火炎', raizel: `魔法・横一列${PM.raizel.breath.range}マスをつらぬく雷翼ブレス・まわりのサビを強くする` };
let bookTab = 'foe';
const HIDE_FOES = ['panpi', 'keta', 'tsugi', 'nox', 'aurum'];   // [v2.16.1] 登場させないキャラは図鑑にも出さない
function foeIds() { return Object.keys(P.chars).filter(k => !HIDE_FOES.includes(k)).sort((a, b) => (P.chars[a].cls === 'boss') - (P.chars[b].cls === 'boss')); }
function foeKnown(cid) { return !!(book.foes[cid] && book.foes[cid].met > 0); }
function monKnown(k) { return book.mons[k] != null; }
function foePic(cid) { return R.faceURL(cid) || `img/${cid}.webp`; }
function monPic(k) {
  if (MON_EXTRA[k]) { const u = MON_EXTRA[k].icon(); if (u) return { url: u }; return { cv: monCanvas(k === 'egg' ? 'sabigoro' : 'nejimushi', k === 'sprout' ? 'sprout' : k) }; }
  return { cv: monCanvas(k) };
}
function openBook(tab) { show('book'); bookTabGo(tab || bookTab); }
function bookTabGo(t) {
  bookTab = t; $('bkTabFoe').classList.toggle('on', t === 'foe'); $('bkTabMon').classList.toggle('on', t === 'mon');
  const gr = $('bookGrid'); gr.innerHTML = '';
  const ids = t === 'foe' ? foeIds() : MON_BOOK;
  let n = 0;
  for (const id of ids) {
    const known = t === 'foe' ? foeKnown(id) : monKnown(id); if (known) n++;
    const el = document.createElement('button'); el.className = 'bk' + (known ? '' : ' unk') + (t === 'foe' && P.chars[id].cls === 'boss' ? ' boss' : ''); el.dataset.id = id;
    const nm = known ? (t === 'foe' ? P.chars[id].name : (MON_EXTRA[id] ? MON_EXTRA[id].name : P.monsters[id].name)) : '？？？';
    if (t === 'foe') el.innerHTML = `<span class="pic" style="background-image:url(${foePic(id)})"></span><span class="nm">${nm}</span>`;
    else { const pc = monPic(id); el.innerHTML = `<span class="pic">${pc.url ? `<i style="background-image:url(${pc.url})"></i>` : ''}</span><span class="nm">${nm}</span>`; if (pc.cv) el.querySelector('.pic').appendChild(pc.cv); }
    el.addEventListener('click', () => { SFX.tap(); bookDetail(t, id); });
    gr.appendChild(el);
  }
  $('bookCount').textContent = `${t === 'foe' ? 'ひよっこ' : 'サビ'} ${n}/${ids.length}`;
}
function bookDetail(t, id) {
  const known = t === 'foe' ? foeKnown(id) : monKnown(id);
  let html;
  if (!known) html = `<div class="bdh"><span class="bpic unk" style="background-image:url(${t === 'foe' ? foePic(id) : ''})"></span><div><b class="bnm">？？？</b><br><small>${t === 'foe' ? 'まだ出会っていない。塔に来たら登録されるよ。' : 'まだ生まれていない。' + (HOW_TX[id] ? `ヒント：<b>${HOW_TX[id]}</b>を壊すと…？` : '')}</small></div></div>`;
  else if (t === 'foe') {
    const ch = P.chars[id], cl = P.classes[ch.cls], S = C.intruderStats(P, id, 1), b = S.base, f = book.foes[id] || { met: 0, ko: 0 };
    let stNote = `<p><small>ステータスはLv${S.lv || 1}のとき。</small></p>`;   // [v2.12.1] ストーリーに出るキャラは、はじめて出るステージの数値を見せる
    for (const sd of P.stages) { const o = sd.waves.flatMap(w => w.units).find(u => u.id === id); if (!o) continue;
      ['hp', 'mp', 'atk', 'pdef', 'mdef'].forEach(k => { if (o[k] != null) S[k] = o[k]; }); if (o.lv) S.lv = o.lv;
      stNote = `<p><small>ステータスはストーリー ステージ${sd.id}（Lv${o.lv || sd.lv}）のとき。</small></p>`; break; }
    const ci = R.uiIconURL('cls_' + ch.cls), wk = R.walkImg(id, 'down') ? `img/walk/${id}_down.webp` : null;
    const tr = Object.keys(ch.traits || {}).map(k => TRAIT_TX[k] || k).join('、');
    html = `<div class="bdh"><span class="bpic" style="background-image:url(${foePic(id)});border-color:${ch.cls === 'boss' ? '#e02020' : cl.color}"></span>${wk ? `<span class="bwalk" style="background-image:url(${wk})"></span>` : ''}` +
      `<div><b class="bnm">${ch.name}</b><br>${ci ? `<span class="uic clsic" style="background-image:url(${ci})"></span>` : ''}<b style="color:${ch.cls === 'boss' ? '#ff6a6a' : cl.color}">【${cl.label}】</b>${S.isBoss ? ` <span class="lvb">Lv${S.lv}</span>` : ''}</div></div>` +
      `<div class="bst"><span>HP<b>${S.hp}</b></span><span>MP<b>${S.mp}</b></span><span>攻撃<b>${f1(S.atk)}</b></span><span>物防<b>${S.pdef}</b></span><span>魔防<b>${S.mdef}</b></span><span>はやさ<b>${S.spd}</b></span></div>` +
      ((b.skill && !(P.techs[id] && (b.skill.id === 'spin' || b.skill.id === 'bolt'))) ? `<p>スキル：<b>${b.skill.name}</b>（MP${b.skill.mp}）${SKILL_TX[b.skill.id] || ''}</p>` : '') + (b.magic ? '<p>攻撃は<b>魔法</b>（MPを使う）</p>' : '') + (P.techs[id] ? `<p>技：<b>${P.techs[id].n}</b>（${P.techs[id].type}）<br><small>技レベルは、ひよっこのLv10ごとに上がる（技Lv1〜5）。${S.lv ? `このステータスのときは 技Lv${C.techLvOf(S.lv)}` : ''}</small></p>` : '') + (b.revive ? `<p>あきらめて帰らない。仲間が倒れると、まわり${b.revive.safe}マスにサビがいない所で<b>詠唱して復活</b>させる（MP${b.revive.mp}・攻撃すると止まる）</p>` : '') +
      (tr ? `<p>特性：${tr}</p>` : '') + `<p class="bcnt">出会った回数 <b>${f.met}</b>　倒した回数 <b>${f.ko}</b></p>` + stNote;
  } else if (MON_EXTRA[id]) {
    const pc = monPic(id);
    html = `<div class="bdh"><span class="bpic mon" ${pc.url ? `style="background-image:url(${pc.url})"` : ''}></span><div><b class="bnm">${MON_EXTRA[id].name}</b></div></div><p>${MON_EXTRA[id].tx}</p>`;
  } else {
    const d = P.monsters[id], eats = Object.keys(d.eats || {}).concat(Object.keys(d.eatsEgg || {}).map(k => k + ':egg'));
    html = `<div class="bdh"><span class="bpic mon" id="bkMonPic"></span><div><b class="bnm">${d.name}</b><br><b style="color:${d.line === 'iron' ? '#ffb35a' : '#8fe6ff'}">${d.line === 'iron' ? '鉄' : '電気'}の系統</b>・${d.tier >= 3 ? '鉱脈から生まれる' : d.tier + '段目'}</div></div>` +
      `<div class="btb"><div><span>食べるもの</span>${d.eatsAll ? 'なんでも食べる（サビの花と、同じ種類はのぞく）' : eats.length ? eats.map(k => k.endsWith(':egg') ? MN(k.split(':')[0]) + 'の卵' : MN(k)).join('・') : 'なし（壁の養分を運ぶ）'}</div>` +
      `<div><span>増え方</span>${GROW_TX[id]}</div><div><span>攻撃</span>${ATK_TX[id]}</div><div><span>生まれ方</span><b>${HOW_TX[id]}</b>を壊す</div></div>` +
      `<p><small>${KIND_TX[id]}</small></p><p class="bcnt">生まれた数 <b>${book.mons[id] || 0}</b></p>`;
  }
  $('bookDetailTx').innerHTML = html;
  const mp = $('bkMonPic'); if (mp) mp.appendChild(monCanvas(id));
  $('bkChain').style.display = t === 'mon' ? '' : 'none';
  $('bookDetail').classList.add('show');
}
function bookChain() {
  $('bookDetail').classList.remove('show');
  openHowto('book');
  const sl = [...$('slides').children], i = sl.findIndex(el => el.querySelector('canvas.chain'));
  if (i >= 0) howGo(i);
}
function bindBook() {
  for (const id of ['verTitle', 'verPause']) $(id).textContent = 'ver ' + VERSION;
  $('btnBook').addEventListener('click', () => { SFX.tap(); openBook(); });
  $('btnRec').addEventListener('click', () => { SFX.tap(); openRecords(); });
  $('btnNews').addEventListener('click', () => { SFX.tap(); openNews(true); });
  $('newsOk').addEventListener('click', () => { SFX.tap(); closeNews(); });
  $('recOk').addEventListener('click', () => { SFX.tap(); $('recs').classList.remove('show'); });
  $('bookBack').addEventListener('click', () => { SFX.tap(); show('title'); });
  $('bkTabFoe').addEventListener('click', () => { SFX.tap(); bookTabGo('foe'); });
  $('bkTabMon').addEventListener('click', () => { SFX.tap(); bookTabGo('mon'); });
  $('bkClose').addEventListener('click', () => { SFX.tap(); $('bookDetail').classList.remove('show'); });
  $('bkChain').addEventListener('click', () => { SFX.tap(); bookChain(); });
  $('bookDetail').addEventListener('click', (e) => { if (e.target.id === 'bookDetail') $('bookDetail').classList.remove('show'); });
  $('newsDot').classList.toggle('on', !bookFresh && book.seenVer !== VERSION);
  // 図鑑・きろくは、画面を離れるとき・タイトルにもどるときにも保存（遊んでいる間の加算を失わない）
  addEventListener('pagehide', persistBook);
  document.addEventListener('visibilitychange', () => { if (document.hidden) persistBook(); });
}

// ---------------------------------------------------------------- 起動
function boot() {
  bind(); bindBook();
  buildHowto();
  const ids = ['bg', 'title4'].concat(F_IDS.map(k => FOUNDER[k].img));
  if (R.chestImgOn()) ids.push('chest');   // [v2.1] 宝箱の画像（スイッチが入っているときだけ）
  for (const k in P.chars) ids.push(k);
  // [foe] サビの画像を先に読み、読めたら遊び方（図鑑の絵）を描き直す。読めなかった種は図形のまま
  R.loadImages(R.FOE_IDS, () => { const i = howIdx; buildHowto(); howGo(i); });
  // [tile] 地形のタイル画像。読めたら盤面（Renderer が自分で描き直す）と遊び方の見本を描き直す。欠けたら図形のまま
  R.loadTiles(() => { const i = howIdx; buildHowto(); howGo(i); });
  R.loadArt(() => { applyArt(); hudCache = {}; if (cur === 'select') buildSelect(); if (talkQ) talkShow(); if (g) syncSkillBtn(); });   // [v2.5] 歩き絵・顔・スキル演出・小物・画面の枠。読めなければ今の絵とCSS
  R.loadFx();   // [v2.4] 戦闘エフェクト（img/fx）。読めなければ今までの Canvas の絵
  R.loadUiIcons(() => { applyIcons(); const i = howIdx; buildHowto(); howGo(i); });   // [v2.3] UIアイコン（img/ui）。読めなければ今の SVG/Canvas の絵のまま
  R.loadImages(ids, () => {
    if (AUTO) {
      const st = Q.get('stage') === 'endless' ? 'endless' : Number(Q.get('stage') || 1);
      startStage(st, { ai: AUTO, speed: Number(Q.get('speed') || 1), skipIntro: true });
    }
  });
  if (!AUTO) { show('title'); if (!Q.get('debug')) newsOnBoot(); }
  // [v2.1] ?debug=ending：エンディング（会話→記録の札）を直接見る。?debug=opening：オープニング
  const DBG = Q.get('debug');
  if (DBG === 'ending') talk(STORY.ending, () => showEnding(() => show('title')), { ending: true });
  else if (DBG === 'opening') talk(STORY.opening);
  requestAnimationFrame(frame);
  // テスト用フック
  window.__horisugi = { openUpgrade: (o) => openUpgrade(o), cutin: (...a) => cutin(...a), get game() { return g; }, startStage, show, get speed() { return speed; }, set speed(v) { speed = v; },
    get tut() { return tut ? { step: tut.step, target: rend.tutCell } : null; },
    // セル中心の画面座標（テスト用）
    // [ls] 拡大・スクロールしているので、そのマスが画面の外なら見える所までスクロールしてから座標を返す
    // [v2] 右の拡大ボタン・左上のミニマップにかからないよう、端から2.5マスあける
    cellPt(x, y) { if (rend.vw) { rend.ensureVisible(x, y, 2.5); if (tut && g && rend.tutCell === y * g.W + x) placeTut(); } const r = $('cv').getBoundingClientRect(), p = rend.cellPt(x, y); return [r.left + p[0], r.top + p[1]]; },
    cellPtRaw(x, y) { const r = $('cv').getBoundingClientRect(), p = rend.cellPt(x, y); return [r.left + p[0], r.top + p[1]]; },
    get cam() { return rend ? { S: rend.S, s: rend.s, camX: rend.camX, camY: rend.camY, vw: rend.vw, vh: rend.vh, range: rend.zoomRange() } : null; },
    center(x, y) { rend.centerOn(x, y); return this.cellPtRaw(x, y); },
    zoomFit, setZoom(S, px, py) { rend.zoomAt(S, px == null ? rend.vw / 2 : px, py == null ? rend.vh / 2 : py); rend.commitZoom(); syncZoomBtns(); if (tut) placeTut(); },
    get cell() { return rend ? rend.S : 0; }, get save() { return save; },
    // [v2] キャンペーン・宝箱の確認・ミニマップのテスト用
    get camp() { return camp; }, get campMode() { return campMode; }, get holding() { return holding; }, get mconf() { return mconf ? { why: mconf.why, moving: mconf.moving } : null; },
    get talk() { return talkQ ? { i: talkQ.i, n: talkQ.lines.length, who: talkQ.lines[talkQ.i][0] } : null; }, talkNext, talkEnd, STORY, FOUNDER, showEnding,
    get rend() { return rend; }, newCampaign, continueCampaign, hooks: HOOKS, get running() { return running; },
    openSheet, hideSheet, howGo, get book() { return book; }, openBook, openRecords, openNews, VERSION,   // [v2.4] 情報シート・遊び方のテスト用
    setAI(name) { ai = name ? A.create(name, g) : null; },
    runTicks(n) { for (let i = 0; i < n && g && (g.status === 'prep' || g.status === 'invasion'); i++) { if (ai && g.tick % 10 === 0) ai.think(g); C.step(g); if (g.events.length > 1500) handleEvents(performance.now()); if (g.upgDue > 0) { endlessUpgrade(); break; } } handleEvents(performance.now()); },
    get upState() { return up ? { left: upLeft(), spent: up.u.spent - up.start.spent, u: JSON.parse(JSON.stringify(up.u)), tab: up.tab } : null; },
    miniRect() { const r = $('mini').getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; },
    miniPt(x, y) { const r = $('mini').getBoundingClientRect(); return miniMap ? [r.left + miniMap.ox + (x + .5) * miniMap.k, r.top + miniMap.oy + (y + R.SKY + .5) * miniMap.k] : null; } };
}
boot();
})();
