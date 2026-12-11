/* ひよっこのくせになまいきだ（マイスターの塔3）  render.js —— Canvas 描画（モンスターの図形・地形・エフェクト） */
(function (root) {
'use strict';
const C = root.DigCore;
const T = C.T;
const TAU = Math.PI * 2;
const SKY = 1;   // 地上行の上に足す夜空の行数（H3: マスを大きくするため 2→1）
const EDGE_K = 0.16;   // 両端の岩盤列・最下段の岩盤行は、この割合（×マス）だけ見せる

const KIND_COLOR = { sabigoro:'#d0782e', nejimushi:'#c9d2de', tokage:'#8fa0b4', hibana:'#ffe14a', lamp:'#5ad0ff', golem:'#ff8a30', raizel:'#ffd23a' };
// [foe] サビの画像（マイスターの塔2の敵）。読めなかった種は図形で描く
const FOE = {
  sabigoro:  { img: 'foe/slime',    size: 0.80, face: 1,  bob: 0.07 },   // サビスライム（T1：小さめ）
  nejimushi: { img: 'foe/boltworm', size: 0.98, face: -1, bob: 0.06 },   // ボルトワーム（T2）
  tokage:    { img: 'foe/dog',      size: 1.30, face: -1, bob: 0.05 },   // サビ犬（T3：大きめ）
  hibana:    { img: 'foe/sparkimp', size: 0.80, face: 1,  bob: 0.09 },   // 火花小鬼（T1）
  lamp:      { img: 'foe/lamp',     size: 0.98, face: 1,  bob: 0.03, hang: true },   // サビ電灯（T2）：天井からぶら下がって浮かぶ
  golem:     { img: 'foe/golem',    size: 1.40, face: 1,  bob: 0.04 },   // サビゴーレム（T3）
  raizel:    { img: 'foe/raizel',   size: 1.55, face: 1,  bob: 0.05 },   // [v2.14] ライゼル・ラスト（ゴーレムの電力版）
};
const FOE_IDS = Object.keys(FOE).map(k => FOE[k].img);
const FOE_CACHE = {};        // 'kind:px' -> 縮小ずみ canvas（毎フレーム160pxから縮めない）
const FACE = new WeakMap();  // 個体 -> 最後に左右どちらを向いたか（上下に動いたときは向きを保つ）
function foeSprite(kind, px) {
  const f = FOE[kind], im = f && IMG[f.img];
  if (!im) return null;
  px = Math.max(8, Math.round(px));
  const key = kind + ':' + px;
  let cv = FOE_CACHE[key];
  if (!cv) {
    cv = document.createElement('canvas'); cv.width = cv.height = px;
    const x = cv.getContext('2d'); x.imageSmoothingQuality = 'high';
    x.drawImage(im, 0, 0, px, px);
    FOE_CACHE[key] = cv;
  }
  return cv;
}
const CLASS_MARK = { warrior:'sword', mage:'star', priest:'cross', scout:'arrow', tank:'shield', boss:'crown' };

// ---------------------------------------------------------------- 画像
const IMG = {};
const HEAD = {};
function loadImages(ids, done) {
  let left = ids.length;
  if (!left) { done && done(); return; }
  const fin = () => { if (--left === 0 && done) done(); };
  for (const id of ids) {
    if (IMG[id]) { fin(); continue; }
    const im = new Image();
    im.onload = () => { IMG[id] = im; fin(); };
    im.onerror = () => { IMG[id] = null; fin(); };
    IMG[id] = undefined;
    im.src = 'img/' + id + '.webp';
  }
}
// [v2.3] UIアイコン（依頼者の画像 img/ui/*.webp）。アイコンはここ1か所で管理する。
//   UI_ICONS の名前だけ読む（無い名前は読まない＝404を出さない）。読めなかったら uiIcon() は null → 呼ぶ側は今までの Canvas/SVG の絵で描く
const UI_ICONS = ['hammer', 'hammer_bag', 'pickhammer', 'recover', 'levelup', 'chest', 'chest_open', 'chest_move', 'scroll', 'blueprint',
  'egg_iron', 'egg_charge', 'pupa', 'pause', 'fast', 'eye', 'undo', 'zoom', 'cls_warrior', 'cls_mage', 'cls_priest', 'cls_scout', 'cls_tank', 'cls_boss'];
const UI_ICON_ON = !/[?&]uiimg=0/.test((typeof location !== 'undefined' && location.search) || '');   // ?uiimg=0 で画像を使わない（フォールバックの確認用）
function loadUiIcons(done) { if (!UI_ICON_ON) { done && done(); return; } loadImages(UI_ICONS.map(n => 'ui/' + n), done); }
function uiIcon(name) { return IMG['ui/' + name] || null; }
function uiIconURL(name) { return uiIcon(name) ? 'img/ui/' + name + '.webp' : null; }
// [v2.4] 戦闘エフェクト（依頼者の画像 img/fx/*.webp）。横4コマ（1コマ192×144）の帯。読めなければ今までの Canvas の絵
const FX_NAMES = ['slash', 'spin', 'bolt', 'drain', 'heal', 'stun', 'impact', 'dizzy'];
const FX_FW = 192, FX_FH = 144;
// add：'lighter'（光を足す）で描くか。煙や岩の入った impact と、目を回す dizzy はふつうに重ねる方が見やすかった
const FX_ADD = { slash: true, spin: true, bolt: true, drain: true, heal: true, stun: true, impact: false, dizzy: false };
function loadFx(done) { loadImages(FX_NAMES.map(n => 'fx/' + n), done); }
function fxImg(name) { return IMG['fx/' + name] || IMG['fx2/' + name] || IMG['eco/' + name] || null; }
// [v2.11] サビのつぼみ・花・胞子・ゴーレムの卵・フェロモン・復活の詠唱の絵
const ECO_NAMES = ['bud_s', 'bud_l', 'flower', 'flower_wilt', 'spore', 'stunspark', 'golem_egg', 'phero', 'chant_circle', 'chant_pillar', 'revive_burst', 'chant_break', 'raizel_egg'];
function ecoImg(n) { return IMG['eco/' + n] || null; }
function drawEco(x, n, cx, cy, w, alpha) { const im = ecoImg(n); if (!im) return false; const h = w * im.height / im.width; if (alpha != null) x.globalAlpha *= alpha; x.drawImage(im, cx - w / 2, cy - h / 2, w, h); if (alpha != null) x.globalAlpha /= alpha; return true; }
// 1コマ描く。k＝0..1（4コマのどこか）、w,h＝表示の大きさ、rot＝回転
function drawFxFrame(x, name, cx, cy, w, h, k, rot, alpha) {
  const im = fxImg(name); if (!im) return false;
  const f = Math.min(3, Math.max(0, Math.floor(k * 4)));
  x.save();
  if (FX_ADD[name]) x.globalCompositeOperation = 'lighter';
  x.globalAlpha = alpha == null ? 1 : alpha;
  x.translate(cx, cy); if (rot) x.rotate(rot);
  x.drawImage(im, f * FX_FW, 0, FX_FW, FX_FH, -w / 2, -h / 2, w, h);
  x.restore();
  return true;
}
// [v2.5] 新しい素材（img/walk・img/face・img/fx2・img/ui2）。名前の一覧にあるものだけ読む（404を出さない）。読めなければ今までの絵
//   walk：マイスターの塔2の4方向の歩き絵（128px）。初代5人（soul/fairy/shadow/kura/tako）の歩き絵は盤面では使わない
const WALK_IDS = ['dodo', 'fox', 'gennou', 'gorilla', 'guardian', 'hakurou', 'hayate', 'kurogane', 'kuromio', 'lionex', 'mouse', 'nero', 'okajun', 'onmyo', 'owl', 'pukari',
  'raiga', 'raika', 'robot', 'rocker', 'safegear', 'sakamata', 'seraph', 'shion', 'shiranagi', 'sora', 'spino', 'tsubasa', 'tsukiyo', 'wolf'];
const WALK_DIRS = ['down', 'up', 'left', 'right'];
const FACE_IDS = ['aurum', 'dodo', 'fairy', 'fox', 'gennou', 'gorilla', 'guardian', 'hakurou', 'hayate', 'kura', 'kurogane', 'kuromio', 'lionex', 'mouse', 'nero', 'nox', 'okajun',
  'onmyo', 'owl', 'pukari', 'raiga', 'raika', 'robot', 'rocker', 'safegear', 'sakamata', 'seraph', 'shadow', 'shion', 'shiranagi', 'sora', 'soul', 'spino', 'tako', 'tsubasa', 'tsukiyo', 'wolf'];
const FX2_NAMES = ['onibi', 'butterfly', 'puddle', 'soundwave', 'aura', 'jin', 'levelup', 'spawn'];
const UI2_NAMES = ['sprout_iron', 'sprout_charge', 'nest', 'egg_big', 'star_on', 'star_off', 'medal_gold', 'medal_silver', 'medal_bronze', 'medal_iron', 'lock', 'check',
  'hourglass', 'chick', 'sabi', 'warn', 'sound_on', 'sound_off', 'frame_talk', 'frame_btn', 'frame_btn_gold', 'frame_panel', 'frame_bubble', 'ribbon'];
const ART_ON = !/[?&]art=0/.test((typeof location !== 'undefined' && location.search) || '');   // ?art=0 で新しい素材を使わない（フォールバックの確認用）
Object.assign(FX_ADD, { onibi: true, butterfly: true, puddle: false, soundwave: true, aura: true, jin: true, levelup: true, spawn: false });
function loadArt(done) {
  if (!ART_ON) { done && done(); return; }
  const ids = FACE_IDS.map(n => 'face/' + n).concat(FX2_NAMES.map(n => 'fx2/' + n), UI2_NAMES.map(n => 'ui2/' + n), ECO_NAMES.map(n => 'eco/' + n));
  for (const id of WALK_IDS) for (const d of WALK_DIRS) ids.push('walk/' + id + '_' + d);
  loadImages(ids, done);
}
function faceImg(cid) { return IMG['face/' + cid] || null; }
function faceURL(cid) { return faceImg(cid) ? 'img/face/' + cid + '.webp' : null; }
function ui2(name) { return IMG['ui2/' + name] || null; }
function ui2URL(name) { return ui2(name) ? 'img/ui2/' + name + '.webp' : null; }
function walkImg(cid, dir) { return IMG['walk/' + cid + '_' + (dir || 'down')] || null; }
// 顔アイコン（塔2の顔があれば、それを丸の中に。なければ今の丸く切り抜いた立ち絵）
function faceIcon(cid, size) {
  size = size || 96;
  const im = faceImg(cid); if (!im) return headIcon(cid, size);
  const key = 'F:' + cid + ':' + size; if (HEAD[key]) return HEAD[key];
  const cv = document.createElement('canvas'); cv.width = cv.height = size;
  const x = cv.getContext('2d'), ch = C.PARAMS.chars[cid];
  x.beginPath(); x.arc(size / 2, size / 2, size / 2, 0, TAU); x.clip();
  const g = x.createRadialGradient(size / 2, size * .4, 2, size / 2, size / 2, size / 2);
  g.addColorStop(0, '#fff8e8'); g.addColorStop(1, ch ? C.PARAMS.classes[ch.cls].color : '#bcc8e0');
  x.fillStyle = g; x.fillRect(0, 0, size, size);
  x.imageSmoothingQuality = 'high'; x.drawImage(im, 0, 0, size, size);
  HEAD[key] = cv; return cv;
}
// 歩き絵の縮小キャッシュ（毎フレーム128pxから縮めない）
const WALK_CACHE = {};
function walkSprite(cid, dir, px) {
  const im = walkImg(cid, dir); if (!im) return null;
  px = Math.max(8, Math.round(px));
  const key = cid + dir + ':' + px;
  let cv = WALK_CACHE[key];
  if (!cv) { cv = document.createElement('canvas'); cv.width = cv.height = px; const x = cv.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(im, 0, 0, px, px); WALK_CACHE[key] = cv; }
  return cv;
}
// 1コマを番号で描く（水たまりのように、コマを選んでくり返す用）
function ui2Sprite(name, px) {
  const im = ui2(name); if (!im) return null;
  px = Math.max(8, Math.round(px));
  const key = 'u2' + name + ':' + px;
  let cv = UI_CACHE[key];
  if (!cv) { cv = document.createElement('canvas'); cv.width = cv.height = px; const x = cv.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(im, 0, 0, px, px); UI_CACHE[key] = cv; }
  return cv;
}
function drawFxCell(x, name, cx, cy, w, h, f, alpha) {
  const im = fxImg(name); if (!im) return false;
  x.save();
  if (FX_ADD[name]) x.globalCompositeOperation = 'lighter';
  x.globalAlpha = alpha == null ? 1 : alpha;
  x.drawImage(im, (f | 0) * FX_FW, 0, FX_FW, FX_FH, cx - w / 2, cy - h / 2, w, h);
  x.restore();
  return true;
}
const UI_CACHE = {};
function uiSprite(name, px) {   // 縮小ずみ（盤面で毎フレーム192pxから縮めない）
  const im = uiIcon(name); if (!im) return null;
  px = Math.max(8, Math.round(px));
  const key = name + ':' + px;
  let cv = UI_CACHE[key];
  if (!cv) { cv = document.createElement('canvas'); cv.width = cv.height = px; const x = cv.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(im, 0, 0, px, px); UI_CACHE[key] = cv; }
  return cv;
}
// キャラの顔アイコン（丸く切り抜き）を作ってキャッシュ
function headIcon(cid, size) {
  size = size || 96;
  const key = cid + ':' + size;
  if (HEAD[key]) return HEAD[key];
  const cv = document.createElement('canvas'); cv.width = cv.height = size;
  const x = cv.getContext('2d');
  const im = IMG[cid];
  x.save(); x.beginPath(); x.arc(size / 2, size / 2, size / 2, 0, TAU); x.clip();
  const ch = C.PARAMS.chars[cid];
  const col = ch ? C.PARAMS.classes[ch.cls].color : '#888';
  if (im) {
    const g = x.createRadialGradient(size / 2, size * .4, 2, size / 2, size / 2, size / 2);
    g.addColorStop(0, '#fff8e8'); g.addColorStop(1, '#bcc8e0');
    x.fillStyle = g; x.fillRect(0, 0, size, size);
    const w = im.naturalWidth, h = im.naturalHeight;
    const side = Math.min(w * 0.7, h * 0.46);
    const sx = (w - side) / 2, sy = h * 0.015;
    x.drawImage(im, sx, sy, side, side, 0, 0, size, size);
  } else {
    x.fillStyle = col; x.fillRect(0, 0, size, size);
    x.fillStyle = '#fff'; x.font = `900 ${size * .5}px sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(ch ? ch.name[0] : '?', size / 2, size / 2 + 2);
  }
  x.restore();
  HEAD[key] = cv;
  return cv;
}

// ---------------------------------------------------------------- 小道具
function lerpColor(a, b, k) {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  const r = ((pa >> 16) & 255) + (((pb >> 16) & 255) - ((pa >> 16) & 255)) * k;
  const g = ((pa >> 8) & 255) + (((pb >> 8) & 255) - ((pa >> 8) & 255)) * k;
  const bl = (pa & 255) + ((pb & 255) - (pa & 255)) * k;
  return `rgb(${r | 0},${g | 0},${bl | 0})`;
}
function rrect(x, ax, ay, w, h, r) {
  x.beginPath(); x.moveTo(ax + r, ay); x.lineTo(ax + w - r, ay); x.quadraticCurveTo(ax + w, ay, ax + w, ay + r);
  x.lineTo(ax + w, ay + h - r); x.quadraticCurveTo(ax + w, ay + h, ax + w - r, ay + h); x.lineTo(ax + r, ay + h);
  x.quadraticCurveTo(ax, ay + h, ax, ay + h - r); x.lineTo(ax, ay + r); x.quadraticCurveTo(ax, ay, ax + r, ay); x.closePath();
}
function eyes(x, dx, y, r, col) {
  x.fillStyle = col || '#fff';
  x.beginPath(); x.arc(-dx, y, r, 0, TAU); x.arc(dx, y, r, 0, TAU); x.fill();
  x.fillStyle = '#111';
  x.beginPath(); x.arc(-dx + r * .2, y + r * .15, r * .5, 0, TAU); x.arc(dx + r * .2, y + r * .15, r * .5, 0, TAU); x.fill();
}
function gearPath(x, r, teeth, tw) {
  x.beginPath(); x.arc(0, 0, r, 0, TAU); x.fill();
  for (let i = 0; i < teeth; i++) {
    x.save(); x.rotate(i / teeth * TAU); x.fillRect(-tw / 2, -r - tw * .9, tw, tw * 1.2); x.restore();
  }
}
function drawMark(x, kind, r) {
  x.strokeStyle = '#fff'; x.fillStyle = '#fff'; x.lineWidth = Math.max(1.2, r * .28); x.lineCap = 'round';
  if (kind === 'sword') { x.beginPath(); x.moveTo(-r * .55, r * .55); x.lineTo(r * .55, -r * .55); x.moveTo(-r * .55, r * .05); x.lineTo(-r * .05, r * .55); x.stroke(); }
  else if (kind === 'star') { x.beginPath(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * .35 : r * .78; x.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); } x.closePath(); x.fill(); }
  else if (kind === 'cross') { x.fillRect(-r * .18, -r * .62, r * .36, r * 1.24); x.fillRect(-r * .62, -r * .18, r * 1.24, r * .36); }
  else if (kind === 'arrow') { x.beginPath(); x.moveTo(-r * .55, r * .3); x.lineTo(r * .45, r * .3); x.moveTo(r * .1, -r * .1); x.lineTo(r * .55, r * .3); x.lineTo(r * .1, r * .7); x.stroke(); x.beginPath(); x.moveTo(-r * .55, -r * .3); x.lineTo(r * .2, -r * .3); x.stroke(); }
  else if (kind === 'shield') { x.beginPath(); x.moveTo(0, -r * .7); x.lineTo(r * .6, -r * .4); x.quadraticCurveTo(r * .55, r * .4, 0, r * .72); x.quadraticCurveTo(-r * .55, r * .4, -r * .6, -r * .4); x.closePath(); x.fill(); }
  else if (kind === 'crown') { x.beginPath(); x.moveTo(-r * .65, r * .45); x.lineTo(-r * .65, -r * .35); x.lineTo(-r * .3, r * .05); x.lineTo(0, -r * .55); x.lineTo(r * .3, r * .05); x.lineTo(r * .65, -r * .35); x.lineTo(r * .65, r * .45); x.closePath(); x.fill(); }
}

// ---------------------------------------------------------------- モンスター描画
// cx,cy=中心(px) s=セル(px) m=個体(または {kind, body, dir, state}) t=ms時刻 mv=移動中の進み(0..1)
function drawMonster(x, kind, cx, cy, s, m, t, mv) {
  m = m || { body: { iron: 4, charge: 4 }, dir: 1, id: 1, state: 'normal' };
  const id = m.id || 1;
  x.save(); x.translate(cx, cy);
  if (m.state === 'egg') { if (kind === 'tokage') drawNest(x, s); if ((kind === 'golem' || kind === 'raizel') && drawEco(x, kind === 'raizel' ? 'raizel_egg' : 'golem_egg', 0, Math.sin(t * .004 + id) * s * .03, s * 1.05)) { x.restore(); return; } drawEgg(x, kind, s, t, id); x.restore(); return; }
  if (m.state === 'pupa') { drawPupa(x, kind, s, t, m); x.restore(); return; }
  if (m.state === 'sprout') { drawSprout(x, kind, s, t, id); x.restore(); return; }
  // [v2.5] サビのつぼみ（芽の絵を少し大きく）／サビの花（さらに大きく、金色の光がゆれる）
  if (m.state === 'bud' || m.state === 'flower') {
    const fl = m.state === 'flower', k = fl ? 1.45 : 1.15;
    // [v2.11] 絵があれば：つぼみ（小→大）・花・枯れかけの花
    const MM = C.PARAMS.monsters[kind] && C.PARAMS.monsters[kind].moss;
    const en = !fl ? ((MM && m.body && m.body.iron >= MM.bud.flowerAt / 2) ? 'bud_l' : 'bud_s') : (m.maxHp && m.hp < m.maxHp * .35 ? 'flower_wilt' : 'flower');
    if (ecoImg(en)) {
      if (fl && en === 'flower') { const r = s * (.55 + Math.sin(t * .005 + id) * .05); const gr = x.createRadialGradient(0, 0, r * .1, 0, 0, r); gr.addColorStop(0, 'rgba(255,214,90,.45)'); gr.addColorStop(1, 'rgba(255,214,90,0)'); x.fillStyle = gr; x.beginPath(); x.arc(0, 0, r, 0, TAU); x.fill(); }
      drawEco(x, en, 0, -s * .05, s * (fl ? 1.25 : en === 'bud_l' ? 1.05 : .9)); x.restore(); return;
    }
    if (fl) {
      const r = s * (.5 + Math.sin(t * .005 + id) * .05);
      const gr = x.createRadialGradient(0, s * .05, r * .1, 0, s * .05, r);
      gr.addColorStop(0, 'rgba(255,214,90,.55)'); gr.addColorStop(1, 'rgba(255,214,90,0)');
      x.fillStyle = gr; x.beginPath(); x.arc(0, s * .05, r, 0, TAU); x.fill();
    }
    x.save(); x.scale(k, k); drawSprout(x, kind, s, t, id); x.restore();
    x.restore(); return;
  }
  const moving = mv != null && mv < 1;
  const MD = C.PARAMS.monsters[kind];
  if (MD && MD.moss && m.body && m.body.iron >= 2) x.scale(1.12, 1.12);   // [v2.5] 原作：養分を含んでいるコケは少し大きくなる
  // [v2.4] サビ電灯：体に鉄分がたまると「ちらつき光」（足もとがちらちら光る）
  if (MD && MD.flicker && m.body && m.body.iron >= MD.flicker.ironAtLeast) {
    const fl = (Math.sin(t * .05 + id * 3) > .3 ? .55 : .15) + .1 * Math.sin(t * .013);
    const gr = x.createRadialGradient(0, s * .1, 1, 0, s * .1, s * .62);
    gr.addColorStop(0, `rgba(255,250,190,${fl})`); gr.addColorStop(1, 'rgba(255,250,190,0)');
    x.fillStyle = gr; x.beginPath(); x.arc(0, s * .1, s * .62, 0, TAU); x.fill();
  }
  // [foe] 画像があれば画像で描く（種族ごとの大きさ・向きで左右反転・歩くと上下に揺れる）
  {
    const f = FOE[kind], dpr = (typeof devicePixelRatio === 'number' ? devicePixelRatio : 1) || 1;
    // [v2.4] ボルトワームの成虫は大きく、卵から強く生まれたゴーレムも少し大きく
    const big = (m.form && MD && MD.adult ? MD.adult.size : 1) * (m.boost > 1 ? 1 + (m.boost - 1) * .25 : 1);
    const sz = s * (f ? f.size : 1) * big;
    const sp = f && foeSprite(kind, sz * Math.min(2, dpr));
    if (sp && f.hang) {
      // [pr] サビ電灯：マスの天井からコードでぶら下がり、ゆらゆら揺れる（影は床にうすく）。移動中は少し大きく揺れる
      const sw = (moving ? 0.16 : 0.07) * Math.sin(t * 0.004 + id * 1.7);
      const top = -s * 0.5, len = s * 0.22;
      x.fillStyle = 'rgba(0,0,0,.16)'; x.beginPath(); x.ellipse(0, s * 0.4, sz * 0.22, sz * 0.05, 0, 0, TAU); x.fill();
      x.translate(0, top); x.rotate(sw);
      x.strokeStyle = '#2a2420'; x.lineWidth = Math.max(1.2, s * 0.04);
      x.beginPath(); x.moveTo(0, 0); x.lineTo(0, len); x.stroke();
      x.fillStyle = '#6a5a4a'; x.fillRect(-s * 0.06, -s * 0.01, s * 0.12, s * 0.05);   // 天井の金具
      const glow = 0.25 + 0.15 * Math.sin(t * 0.007 + id);
      const gr = x.createRadialGradient(0, len + sz * 0.5, 1, 0, len + sz * 0.5, sz * 0.6);
      gr.addColorStop(0, `rgba(255,236,140,${glow})`); gr.addColorStop(1, 'rgba(255,236,140,0)');
      x.fillStyle = gr; x.beginPath(); x.arc(0, len + sz * 0.5, sz * 0.6, 0, TAU); x.fill();
      x.drawImage(sp, -sz / 2, len - sz * 0.08, sz, sz);
      x.restore();
      return;
    }
    if (sp) {
      let face = FACE.get(m);
      if (m.dir === 1) face = 1; else if (m.dir === 3) face = -1; else if (face == null) face = 1;
      if (typeof m === 'object' && m.id && m.isMonster) FACE.set(m, face);
      const bob = moving ? -Math.abs(Math.sin(mv * Math.PI)) * s * f.bob : Math.sin(t * 0.003 + id) * s * 0.012;
      const flip = face * f.face < 0 ? -1 : 1;   // 画像の向き（f.face）と進む向きが逆なら反転
      x.translate(0, bob - (sz - s) * 0.18);     // 大きい種は少し上にずらして、マスの下にはみ出しにくく
      x.fillStyle = 'rgba(0,0,0,.28)'; x.beginPath(); x.ellipse(0, sz * 0.36 - bob, sz * 0.3, sz * 0.08, 0, 0, TAU); x.fill();
      if (flip < 0) x.scale(-1, 1);
      x.drawImage(sp, -sz / 2, -sz / 2, sz, sz);
      x.restore();
      return;
    }
  }
  switch (kind) {
    case 'sabigoro': {
      const r = (0.22 + 0.02 * Math.min(9, m.body.iron)) * s * 0.92;
      const sq = moving ? Math.sin(mv * Math.PI) * 0.14 : Math.sin(t * 0.004 + id) * 0.03;
      x.scale(1 - sq * 0.6, 1 + sq); x.translate(0, -sq * r * 0.5);
      const gr = x.createRadialGradient(-r * .35, -r * .4, r * .1, 0, 0, r);
      gr.addColorStop(0, '#f2a564'); gr.addColorStop(1, '#a0501c');
      x.fillStyle = gr; x.beginPath(); x.arc(0, 0, r, 0, TAU); x.fill();
      x.fillStyle = '#5a2c10';
      x.beginPath(); x.arc(-r * .5, r * .25, r * .14, 0, TAU); x.arc(r * .45, r * .45, r * .11, 0, TAU); x.arc(r * .1, -r * .6, r * .1, 0, TAU); x.fill();
      x.fillStyle = '#fff'; x.beginPath(); x.arc(-r * .3, -r * .1, r * .17, 0, TAU); x.arc(r * .3, -r * .1, r * .17, 0, TAU); x.fill();
      x.fillStyle = '#222'; x.beginPath(); x.arc(-r * .27, -r * .07, r * .08, 0, TAU); x.arc(r * .33, -r * .07, r * .08, 0, TAU); x.fill();
      break;
    }
    case 'nejimushi': {
      const ang = [-Math.PI / 2, 0, Math.PI / 2, Math.PI][m.dir == null ? 1 : m.dir];
      x.rotate(ang);
      if (Math.abs(ang) > 2) x.scale(1, -1);
      const r = s * 0.14, wig = moving ? Math.sin(mv * TAU) * s * 0.03 : 0;
      for (let k = 2; k >= 0; k--) {
        const px = (1 - k) * s * 0.2, py = k === 1 ? wig : -wig * 0.5;
        const gr = x.createRadialGradient(px - r * .4, py - r * .4, 1, px, py, r);
        gr.addColorStop(0, '#ffffff'); gr.addColorStop(1, k === 0 ? '#8d97a8' : '#7b8596');
        x.fillStyle = gr; x.beginPath(); x.arc(px, py, k === 0 ? r * 1.12 : r, 0, TAU); x.fill();
        x.strokeStyle = '#4d5566'; x.lineWidth = 1; x.stroke();
        if (k === 0) {
          x.strokeStyle = '#111'; x.lineWidth = Math.max(1.5, s * 0.05);
          x.beginPath(); x.moveTo(px - r * .1, py - r * .75); x.lineTo(px + r * .1, py + r * .75); x.stroke();
          x.strokeStyle = '#6b7383'; x.lineWidth = 1.2;
          x.beginPath(); x.moveTo(px + r * .7, py - r * .5); x.quadraticCurveTo(px + r * 1.6, py - r * 1.2, px + r * 1.9, py - r * .9);
          x.moveTo(px + r * .7, py + r * .5); x.quadraticCurveTo(px + r * 1.6, py + r * 1.2, px + r * 1.9, py + r * .9); x.stroke();
          x.fillStyle = '#ffd24a'; x.beginPath(); x.arc(px + r * 1.9, py - r * .9, 1.6, 0, TAU); x.arc(px + r * 1.9, py + r * .9, 1.6, 0, TAU); x.fill();
          x.fillStyle = '#fff'; x.beginPath(); x.arc(px + r * .45, py - r * .45, r * .22, 0, TAU); x.arc(px + r * .45, py + r * .45, r * .22, 0, TAU); x.fill();
          x.fillStyle = '#111'; x.beginPath(); x.arc(px + r * .55, py - r * .45, r * .11, 0, TAU); x.arc(px + r * .55, py + r * .45, r * .11, 0, TAU); x.fill();
        }
      }
      break;
    }
    case 'tokage': {
      const flip = m.dir === 3 ? -1 : 1;
      x.scale(flip, 1);
      const bob = moving ? Math.sin(mv * TAU) * s * 0.025 : 0;
      x.translate(0, s * 0.08 + bob);
      // しっぽ
      x.fillStyle = '#5f6c7c';
      x.beginPath(); x.moveTo(-s * .3, -s * .04); x.lineTo(-s * .52, s * .1 + Math.sin(t * .006) * s * .04); x.lineTo(-s * .28, s * .1); x.closePath(); x.fill();
      // 足
      x.fillStyle = '#4a5462';
      x.fillRect(-s * .22, s * .08, s * .09, s * .1); x.fillRect(s * .12, s * .08, s * .09, s * .1);
      // 歯車（背中）
      x.save(); x.translate(-s * .02, -s * .14); x.rotate(t * 0.003);
      x.fillStyle = '#d9a640'; gearPath(x, s * .13, 8, s * .06);
      x.fillStyle = '#6b4a10'; x.beginPath(); x.arc(0, 0, s * .045, 0, TAU); x.fill();
      x.restore();
      // 胴
      const gr = x.createLinearGradient(0, -s * .15, 0, s * .15);
      gr.addColorStop(0, '#b9c6d6'); gr.addColorStop(1, '#5e6b7d');
      x.fillStyle = gr; x.beginPath(); x.ellipse(0, 0, s * .36, s * .14, 0, 0, TAU); x.fill();
      x.strokeStyle = '#3c4654'; x.lineWidth = 1; x.stroke();
      // 頭
      x.fillStyle = '#8796a8'; x.beginPath(); x.ellipse(s * .32, -s * .03, s * .14, s * .1, 0, 0, TAU); x.fill();
      x.fillStyle = '#ffe14a'; x.beginPath(); x.arc(s * .36, -s * .06, s * .045, 0, TAU); x.fill();
      x.fillStyle = '#111'; x.fillRect(s * .36, -s * .085, s * .015, s * .05);
      break;
    }
    case 'hibana': {
      const fl = 0.7 + 0.3 * Math.abs(Math.sin(t * 0.017 + id * 1.7) * Math.sin(t * 0.011 + id));
      x.globalAlpha = fl;
      const gr = x.createRadialGradient(0, 0, 1, 0, 0, s * .42);
      gr.addColorStop(0, 'rgba(255,250,170,.85)'); gr.addColorStop(1, 'rgba(255,220,60,0)');
      x.fillStyle = gr; x.beginPath(); x.arc(0, 0, s * .42, 0, TAU); x.fill();
      const R = s * (0.26 + 0.01 * Math.min(6, m.body.charge)), r2 = R * 0.3;
      x.fillStyle = '#ffd21e';
      x.beginPath(); x.moveTo(0, -R); x.lineTo(r2, 0); x.lineTo(0, R); x.lineTo(-r2, 0); x.closePath(); x.fill();
      x.beginPath(); x.moveTo(-R, 0); x.lineTo(0, -r2); x.lineTo(R, 0); x.lineTo(0, r2); x.closePath(); x.fill();
      x.save(); x.rotate(Math.PI / 4); x.fillStyle = '#fff3a0';
      const R2 = R * .55;
      x.beginPath(); x.moveTo(0, -R2); x.lineTo(r2 * .7, 0); x.lineTo(0, R2); x.lineTo(-r2 * .7, 0); x.closePath(); x.fill();
      x.beginPath(); x.moveTo(-R2, 0); x.lineTo(0, -r2 * .7); x.lineTo(R2, 0); x.lineTo(0, r2 * .7); x.closePath(); x.fill();
      x.restore();
      x.fillStyle = '#fff'; x.beginPath(); x.arc(0, 0, r2 * .9, 0, TAU); x.fill();
      x.globalAlpha = 1;
      x.fillStyle = '#5a3a00'; x.beginPath(); x.arc(-r2 * .35, -r2 * .1, r2 * .2, 0, TAU); x.arc(r2 * .35, -r2 * .1, r2 * .2, 0, TAU); x.fill();
      break;
    }
    case 'lamp': {
      // 画像が読めないとき：天井からぶら下がる電灯の図形
      const sw = Math.sin(t * 0.004 + id) * 0.08;
      x.translate(0, -s * .5); x.rotate(sw);
      x.strokeStyle = '#2a2420'; x.lineWidth = Math.max(1.2, s * .04); x.beginPath(); x.moveTo(0, 0); x.lineTo(0, s * .3); x.stroke();
      x.fillStyle = '#7a5a3a'; x.beginPath(); x.moveTo(-s * .26, s * .52); x.lineTo(-s * .1, s * .3); x.lineTo(s * .1, s * .3); x.lineTo(s * .26, s * .52); x.closePath(); x.fill();
      const gr = x.createRadialGradient(0, s * .58, 1, 0, s * .58, s * .16);
      gr.addColorStop(0, '#fffbe0'); gr.addColorStop(1, '#ffd24a');
      x.fillStyle = gr; x.beginPath(); x.arc(0, s * .6, s * .14, 0, TAU); x.fill();
      x.translate(0, s * .44); eyes(x, s * .07, 0, s * .04);
      break;
    }
    case 'golem': {
      const w = s * 0.78, h = s * 0.72;
      const bob = moving ? Math.abs(Math.sin(mv * Math.PI)) * s * 0.03 : 0;
      x.translate(0, -bob);
      x.fillStyle = '#15161a'; x.fillRect(-w * .38, h * .42, w * .25, h * .12); x.fillRect(w * .13, h * .42, w * .25, h * .12);
      const gr = x.createLinearGradient(0, -h / 2, 0, h / 2);
      gr.addColorStop(0, '#4a4e58'); gr.addColorStop(1, '#1f2127');
      x.fillStyle = gr; rrect(x, -w / 2, -h / 2, w, h, s * .12); x.fill();
      x.strokeStyle = '#6c7280'; x.lineWidth = 1; x.stroke();
      // リベット
      x.fillStyle = '#8a909c';
      for (const [a, b] of [[-.4, -.4], [.4, -.4], [-.4, .38], [.4, .38]]) { x.beginPath(); x.arc(w * a, h * b, 1.3, 0, TAU); x.fill(); }
      // 炉の窓
      const fl = 0.6 + 0.4 * Math.abs(Math.sin(t * 0.009 + id));
      x.fillStyle = `rgba(255,${120 + 60 * fl | 0},30,${fl})`;
      rrect(x, -w * .26, h * .02, w * .52, h * .26, 2); x.fill();
      x.fillStyle = `rgba(255,240,160,${fl * .8})`; x.fillRect(-w * .18, h * .1, w * .36, h * .06);
      eyes(x, w * .18, -h * .2, s * .06, '#fff');
      break;
    }
  }
  x.restore();
}
// [v2.4] サビの芽：小さなスライムの頭に芽が出ている（動けない）
function drawSprout(x, kind, s, t, id) {
  // [v2.5] 芽の画像（鉄系／電気系）
  const sim = ui2(C.PARAMS.monsters[kind].line === 'iron' ? 'sprout_iron' : 'sprout_charge');
  if (sim) {
    const w = s * .78, dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    x.fillStyle = 'rgba(0,0,0,.25)'; x.beginPath(); x.ellipse(0, s * .32, w * .32, w * .08, 0, 0, TAU); x.fill();
    x.save(); x.translate(0, s * .34); x.rotate(Math.sin(t * .004 + id) * .06); x.scale(1, 1 + Math.sin(t * .006 + id) * .04);
    x.drawImage(ui2Sprite(C.PARAMS.monsters[kind].line === 'iron' ? 'sprout_iron' : 'sprout_charge', w * dpr), -w / 2, -w * .95, w, w);
    x.restore(); return;
  }
  const sz = s * .5, sp = foeSprite(kind, sz * Math.min(2, (typeof devicePixelRatio === 'number' ? devicePixelRatio : 1) || 1));
  x.fillStyle = 'rgba(0,0,0,.25)'; x.beginPath(); x.ellipse(0, s * .28, sz * .4, sz * .1, 0, 0, TAU); x.fill();
  const sw = Math.sin(t * .004 + id) * .12;
  x.save(); x.translate(0, s * .1);
  if (sp) x.drawImage(sp, -sz / 2, -sz / 2, sz, sz);
  else { x.fillStyle = KIND_COLOR[kind]; x.beginPath(); x.arc(0, 0, sz * .4, 0, TAU); x.fill(); }
  x.rotate(sw); x.strokeStyle = '#5fbf4a'; x.lineWidth = Math.max(1.5, s * .05); x.lineCap = 'round';
  x.beginPath(); x.moveTo(0, -sz * .35); x.lineTo(0, -sz * .75); x.stroke();
  x.fillStyle = '#7ee05a';
  x.beginPath(); x.ellipse(-s * .07, -sz * .78, s * .08, s * .04, -.5, 0, TAU); x.ellipse(s * .07, -sz * .82, s * .08, s * .04, .5, 0, TAU); x.fill();
  x.restore();
}
// [v2.4] サビ犬の巣（卵の下に、ねじや針金を集めた巣）
function drawNest(x, s) {
  if (ui2('nest')) { const w = s * .95, dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1; x.drawImage(ui2Sprite('nest', w * dpr), -w / 2, s * .2 - w * .55, w, w); return; }   // [v2.5] 巣の画像
  x.save(); x.translate(0, s * .2);
  x.fillStyle = '#4a3420'; x.beginPath(); x.ellipse(0, 0, s * .4, s * .14, 0, 0, TAU); x.fill();
  x.strokeStyle = '#9a8a70'; x.lineWidth = Math.max(1, s * .03);
  for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI; x.beginPath(); x.moveTo(-s * .38 * Math.cos(a), -s * .05); x.lineTo(s * .38 * Math.cos(a + .6), s * .07); x.stroke(); }
  x.restore();
}
function drawEgg(x, kind, s, t, id) {
  const line = C.PARAMS.monsters[kind].line;
  x.rotate(Math.sin(t * 0.008 + id) * 0.15);
  if ((kind === 'golem' || kind === 'raizel') && ui2('egg_big')) { const w = s * .9; x.drawImage(ui2Sprite('egg_big', w * (window.devicePixelRatio || 1)), -w / 2, -w / 2, w, w); return; }   // [v2.5] サビゴーレムの卵
  const sp = uiSprite(line === 'iron' ? 'egg_iron' : 'egg_charge', s * .72 * (window.devicePixelRatio || 1));   // [v2.3] 卵の画像
  if (sp) { const w = s * .72; x.drawImage(sp, -w / 2, -w / 2, w, w); return; }
  const r = s * 0.2;
  x.fillStyle = line === 'iron' ? '#b8c0cc' : '#8fe0ff';
  x.beginPath(); for (let i = 0; i < 6; i++) { const a = i / 6 * TAU + Math.PI / 6; x.lineTo(Math.cos(a) * r, Math.sin(a) * r); } x.closePath(); x.fill();
  x.strokeStyle = '#4a5466'; x.lineWidth = 1.2; x.stroke();
  x.fillStyle = '#1c1410'; x.beginPath(); x.arc(0, 0, r * .42, 0, TAU); x.fill();
  x.fillStyle = 'rgba(255,255,255,.5)'; x.beginPath(); x.arc(-r * .4, -r * .4, r * .15, 0, TAU); x.fill();
}
function drawPupa(x, kind, s, t, m) {
  if (m.evolveTo === 'golem') {
    // 充電中：バッテリー
    const w = s * .32, h = s * .56;
    x.fillStyle = '#e8f6ff'; rrect(x, -w / 2, -h / 2, w, h, 3); x.fill();
    x.fillRect(-w * .2, -h / 2 - s * .06, w * .4, s * .07);
    const p = 1 - m.stateTicks / ((C.PARAMS.monsters.lamp.evolve || { pupaTicks: 150 }).pupaTicks);
    x.fillStyle = '#3fdc6a'; x.fillRect(-w / 2 + 3, h / 2 - 3 - (h - 6) * p, w - 6, (h - 6) * p);
    x.fillStyle = '#ffe14a'; x.beginPath(); x.moveTo(s * .04, -s * .14); x.lineTo(-s * .06, s * .02); x.lineTo(0, s * .02); x.lineTo(-s * .04, s * .15); x.lineTo(s * .07, -s * .02); x.lineTo(0, -s * .02); x.closePath(); x.fill();
  } else {
    x.rotate(Math.sin(t * 0.006) * 0.1);
    const sp = uiSprite('pupa', s * .78 * (window.devicePixelRatio || 1));   // [v2.3] サナギの画像
    if (sp) { const w = s * .78; x.drawImage(sp, -w / 2, -w / 2, w, w); return; }
    const gr = x.createLinearGradient(-s * .2, 0, s * .2, 0);
    gr.addColorStop(0, '#6c7686'); gr.addColorStop(.5, '#d6dce6'); gr.addColorStop(1, '#6c7686');
    x.fillStyle = gr; x.beginPath(); x.ellipse(0, 0, s * .2, s * .32, 0, 0, TAU); x.fill();
    x.strokeStyle = '#3c4454'; x.lineWidth = 1.5;
    for (let k = -2; k <= 2; k++) { x.beginPath(); x.moveTo(-s * .18, k * s * .1); x.quadraticCurveTo(0, k * s * .1 + s * .05, s * .18, k * s * .1); x.stroke(); }
    x.save(); x.translate(0, -s * .04); x.rotate(t * .002); x.fillStyle = '#d9a640'; gearPath(x, s * .07, 6, s * .04); x.restore();
  }
}

// ---------------------------------------------------------------- [v2.1] 宝箱（守るもの。中身は図面＝青焼きの紙）
// 画像ができたら img/chest.webp を置いて CHEST_IMG を true にする（または URL に ?chestimg=1）。
//   自動で探すと、画像がないときに 404 が出るので、スイッチで切り替える。読めなければ Canvas の絵のまま
// [v2.3] img/ui/chest.webp（UIアイコンとして読む）があれば使う。CHEST_IMG / ?chestimg=1 は旧スイッチ（img/chest.webp）
const CHEST_IMG = false;
function chestImgOn() { try { return CHEST_IMG || /[?&]chestimg=1/.test(location.search); } catch (e) { return CHEST_IMG; } }
function chestImage() { return uiIcon('chest') || (chestImgOn() ? IMG.chest : null); }
// footY：宝箱の底の位置。state：idle / dropped / carried / grabbed。tag：守るもののしるし（青い光と「守」）
function drawChest(x, cx, footY, s, state, t, tag) {
  const w = s * .88, bh = s * .38, lh = s * .17;
  const lift = state === 'carried' ? Math.sin(t * .02) * .12 : 0;
  x.save();
  // 足もとの光（守るもの）／影
  if (tag) {
    const gr = x.createRadialGradient(cx, footY, 1, cx, footY, s * .62);
    gr.addColorStop(0, 'rgba(120,200,255,.8)'); gr.addColorStop(1, 'rgba(120,200,255,0)');
    x.fillStyle = gr; x.beginPath(); x.ellipse(cx, footY, s * .62, s * .2, 0, 0, TAU); x.fill();
  } else if (state !== 'carried') { x.fillStyle = 'rgba(0,0,0,.35)'; x.beginPath(); x.ellipse(cx, footY, w * .55, s * .09, 0, 0, TAU); x.fill(); }
  if (lift) { x.translate(cx, footY - bh * .5); x.rotate(lift); x.translate(-cx, -(footY - bh * .5)); }
  const im = chestImage();
  if (im) {
    // 画像は正方形（透明の余白込み）。盤面では小さいので、白い縁取り（8方向に少しずらした影）と黒い影で見やすく
    const h = s * 1.0, dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    const top = footY - h * .9;
    const sp = s < 40 ? chestOutlined(Math.round(h * dpr)) : (uiSprite('chest', h * dpr) || im);
    x.drawImage(sp || im, cx - h / 2, top, h, h);
  } else {
    const L = cx - w / 2, top = footY - bh, lw = Math.max(1, s * .03);
    // ふた（開いて後ろに立っている：内側が見える）
    x.fillStyle = '#5a3214'; x.strokeStyle = '#2e1808'; x.lineWidth = lw;
    x.beginPath(); x.moveTo(L + w * .03, top); x.lineTo(L + w * .1, top - lh * 2.1); x.quadraticCurveTo(cx, top - lh * 2.9, L + w * .9, top - lh * 2.1); x.lineTo(L + w * .97, top); x.closePath(); x.fill(); x.stroke();
    x.fillStyle = '#8a5020'; x.beginPath(); x.moveTo(L + w * .1, top - lh * 2.1); x.quadraticCurveTo(cx, top - lh * 2.9, L + w * .9, top - lh * 2.1); x.quadraticCurveTo(cx, top - lh * 2.5, L + w * .1, top - lh * 2.1); x.fill();
    x.fillStyle = '#8d98aa';
    for (const fx of [.22, .78]) { x.beginPath(); x.moveTo(L + w * fx - s * .035, top); x.lineTo(L + w * (fx + (fx < .5 ? .03 : -.03)) - s * .035, top - lh * 2.25); x.lineTo(L + w * (fx + (fx < .5 ? .03 : -.03)) + s * .035, top - lh * 2.25); x.lineTo(L + w * fx + s * .035, top); x.fill(); }
    // 中の光
    const gg = x.createRadialGradient(cx, top, 1, cx, top, w * .5);
    gg.addColorStop(0, 'rgba(255,240,170,.85)'); gg.addColorStop(1, 'rgba(255,220,120,0)');
    x.fillStyle = gg; x.beginPath(); x.ellipse(cx, top, w * .5, lh * 1.4, 0, Math.PI, TAU); x.fill();
    // 図面（青焼き）：2枚が箱から のぞく
    const sheet = (ox, rot, hh) => {
      x.save(); x.translate(cx + ox, top + s * .04); x.rotate(rot);
      const sw = w * .32, sh = s * hh;
      x.fillStyle = '#2d6bd0'; x.strokeStyle = '#173a78'; x.lineWidth = Math.max(1, s * .015);
      x.beginPath(); x.rect(-sw / 2, -sh, sw, sh); x.fill(); x.stroke();
      x.strokeStyle = 'rgba(220,236,255,.55)'; x.lineWidth = Math.max(.6, s * .008); x.beginPath();
      for (let k = 1; k < 4; k++) { x.moveTo(-sw / 2 + sw * k / 4, -sh + 1); x.lineTo(-sw / 2 + sw * k / 4, -1); }
      for (let k = 1; k < 3; k++) { x.moveTo(-sw / 2 + 1, -sh + sh * k / 3); x.lineTo(sw / 2 - 1, -sh + sh * k / 3); }
      x.stroke();
      x.strokeStyle = '#fff'; x.lineWidth = Math.max(1, s * .02);
      x.beginPath(); x.arc(-sw * .08, -sh * .62, sw * .17, 0, TAU); x.moveTo(sw * .12, -sh * .82); x.lineTo(sw * .38, -sh * .82); x.lineTo(sw * .38, -sh * .5); x.stroke();
      x.restore();
    };
    sheet(-w * .13, -.22, .3); sheet(w * .14, .17, .25);
    // 箱（木）
    const gb = x.createLinearGradient(0, top, 0, footY);
    gb.addColorStop(0, '#b97a34'); gb.addColorStop(1, '#6e3c16');
    x.fillStyle = gb; x.strokeStyle = '#2e1808'; x.lineWidth = lw;
    x.beginPath(); x.rect(L, top, w, bh); x.fill(); x.stroke();
    x.strokeStyle = 'rgba(40,20,6,.5)'; x.lineWidth = Math.max(1, s * .015);
    x.beginPath(); x.moveTo(L, top + bh * .55); x.lineTo(L + w, top + bh * .55); x.stroke();
    x.fillStyle = '#4a2a10'; x.fillRect(L, top, w, Math.max(1.5, s * .045));   // 箱のふち
    // 鉄の帯
    for (const fx of [.22, .78]) {
      const bx = L + w * fx - s * .04;
      x.fillStyle = '#97a3b6'; x.fillRect(bx, top, s * .08, bh);
      x.fillStyle = 'rgba(30,36,50,.5)'; x.fillRect(bx + s * .06, top, s * .02, bh);
      x.fillStyle = '#e8eef6'; x.beginPath(); x.arc(bx + s * .04, top + bh * .3, s * .016 + .4, 0, TAU); x.arc(bx + s * .04, top + bh * .75, s * .016 + .4, 0, TAU); x.fill();
    }
    x.fillStyle = '#5c6678'; x.fillRect(L, footY - s * .05, w, s * .05);
    // 金の錠前
    x.fillStyle = '#ffd34a'; x.strokeStyle = '#6a4a00'; x.lineWidth = Math.max(1, s * .02);
    x.beginPath(); x.rect(cx - s * .08, top + s * .02, s * .16, s * .16); x.fill(); x.stroke();
    x.fillStyle = '#3a2600'; x.beginPath(); x.arc(cx, top + s * .08, s * .025 + .3, 0, TAU); x.fill(); x.fillRect(cx - s * .01, top + s * .08, s * .02 + .3, s * .06);
  }
  x.restore();
  // 守るもの のしるし（ボスの赤い枠と見分ける青）
  if (tag) nameTag(x, cx + w * .5, footY - bh - lh * 1.8, s * .66, '守', '#1f6fe0', '#cfe6ff', true);
  if (state === 'dropped') {
    // 落ちたばかり：きらっと光る（そのまま置かれる）
    const a = (t * .01) % TAU;
    x.save(); x.fillStyle = '#fff6a8';
    for (let k = 0; k < 3; k++) { const aa = a + k * TAU / 3; x.save(); x.translate(cx + Math.cos(aa) * w * .6, footY - bh - lh + Math.sin(aa) * s * .12); drawMarkStar(x, s * .1); x.restore(); }
    x.restore();
  }
}
// 白い縁取りつきの宝箱（盤面で小さいとき用）。大きさごとに1回だけ作る（毎フレーム filter を使うと重い）
function chestOutlined(px) {
  const key = 'chestO:' + px; if (UI_CACHE[key]) return UI_CACHE[key];
  const base = uiSprite('chest', px); if (!base) return null;
  const cv = document.createElement('canvas'); cv.width = cv.height = px;
  const x = cv.getContext('2d'), o = Math.max(1, Math.round(px * .03));
  const w = document.createElement('canvas'); w.width = w.height = px;
  const wx = w.getContext('2d'); wx.drawImage(base, 0, 0); wx.globalCompositeOperation = 'source-in'; wx.fillStyle = 'rgba(255,255,255,.9)'; wx.fillRect(0, 0, px, px);
  for (const [dx, dy] of [[-o, 0], [o, 0], [0, -o], [0, o]]) x.drawImage(w, dx, dy);
  x.drawImage(base, 0, 0);
  UI_CACHE[key] = cv; return cv;
}
// 旧名（互換）：drawMaster(x, cx, footY, s, state, t, tag)
function drawMaster(x, cx, footY, s, state, t, tag) { drawChest(x, cx, footY, s, state, t, tag); }

// ---------------------------------------------------------------- ひよっこ
// [v2.5] 進む向き（4方向）。上下に動いたあとも、止まっている間は最後の向きを保つ
const WDIR = new WeakMap();
function walkDir(it) {
  let d = WDIR.get(it) || 'down';
  if (it.px != null && (it.px !== it.x || it.py !== it.y)) {
    const dx = it.x - it.px, dy = it.y - it.py;
    d = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
    WDIR.set(it, d);
  }
  return d;
}
// 歩き絵で描いたときの体の大きさ（頭の上・足もとの位置をほかの表示で使う）
function walkH(it, s) { return s * (it.isBoss ? 1.75 : 1.3); }
function hasWalk(it) { return !!walkImg(it.cid, 'down'); }
function drawIntruder(x, it, cx, cy, s, t, tag, moving) {
  const boss = !!it.isBoss;
  const col = C.PARAMS.classes[it.cls].color;
  if (hasWalk(it)) { drawIntruderWalk(x, it, cx, cy, s, t, tag, moving, boss, col); return; }
  const d = s * (boss ? 1.5 : 1.2), r = d / 2;   // M7: ボスは大きく
  x.save();
  if (boss) {
    // M5: ボスは赤い二重枠（宝箱の青と反対の色）
    x.shadowColor = '#ff2a2a'; x.shadowBlur = 10;
    x.fillStyle = '#d01818'; x.beginPath(); x.arc(cx, cy, r + 4, 0, TAU); x.fill();
    x.shadowBlur = 0;
  }
  x.fillStyle = col; x.beginPath(); x.arc(cx, cy, r + 2, 0, TAU); x.fill();
  x.drawImage(headIcon(it.cid, 96), cx - r, cy - r, d, d);
  x.lineWidth = boss ? 3 : 2; x.strokeStyle = col; x.beginPath(); x.arc(cx, cy, r, 0, TAU); x.stroke();
  // 職業マーク（M7: 大きく。形でも見分けられるよう、バッジの外形も職業ごとに変える）
  const br = s * (boss ? .3 : .27), bx = cx + r * .74, by = cy + r * .74;
  const bimg = uiSprite('cls_' + it.cls, br * 2.6 * ((typeof window !== 'undefined' && window.devicePixelRatio) || 1));   // [v2.3] 職業バッジの画像
  if (bimg) {
    const bw = br * 2.6;
    x.fillStyle = col; x.beginPath(); x.arc(bx, by, bw * .5, 0, TAU); x.fill();   // 職業の色の縁（画像の歯車の外側にのぞく）
    x.drawImage(bimg, bx - bw / 2, by - bw / 2, bw, bw);
  } else {
    x.fillStyle = col; badgeShape(x, it.cls, bx, by, br); x.fill();
    x.strokeStyle = '#fff'; x.lineWidth = 1.5; x.stroke();
    x.translate(bx, by); drawMark(x, CLASS_MARK[it.cls], br * .85);
  }
  x.restore();
  if (boss) {
    x.save(); x.translate(cx, cy - r - s * .14); x.fillStyle = '#ffd24a'; x.strokeStyle = '#5a3a00'; x.lineWidth = 1; drawMark(x, 'crown', s * .3); x.restore();
    if (tag) { const ch = C.PARAMS.chars[it.cid]; nameTag(x, cx, cy + r + s * .2, s, ch ? ch.name : 'ボス', '#c01818', '#fff'); }
  }
}
// [v2.5] 歩き絵のひよっこ：全身（4方向）。歩くと軽く上下に揺れる。職業バッジは右下（体の外側寄り）
function drawIntruderWalk(x, it, cx, cy, s, t, tag, moving, boss, col) {
  const h = walkH(it, s), dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
  const dir = walkDir(it), foot = cy + s * .42;
  const hop = moving ? Math.abs(Math.sin(t * .014 + (it.id || 0))) * s * .07 : 0;
  x.save();
  // 足もとの影（ボスは赤い光の輪：宝箱の青と反対の色）
  if (boss) {
    const gr = x.createRadialGradient(cx, foot, 1, cx, foot, h * .42);
    gr.addColorStop(0, 'rgba(255,40,40,.75)'); gr.addColorStop(1, 'rgba(255,40,40,0)');
    x.fillStyle = gr; x.beginPath(); x.ellipse(cx, foot, h * .42, h * .14, 0, 0, TAU); x.fill();
  }
  x.fillStyle = 'rgba(0,0,0,.35)'; x.beginPath(); x.ellipse(cx, foot, h * .22 * (1 - hop / s), h * .07, 0, 0, TAU); x.fill();
  // 職業の色の細い輪（足もと。だれの職業かを色でも見分けられる）
  x.strokeStyle = col; x.lineWidth = Math.max(1.5, s * .05); x.beginPath(); x.ellipse(cx, foot, h * .26, h * .085, 0, 0, TAU); x.stroke();
  const sp = walkSprite(it.cid, dir, h * Math.min(3, dpr));
  if (boss) { x.shadowColor = '#ff2a2a'; x.shadowBlur = Math.max(4, s * .3); }
  // 画像（128px）の足もとは下から約2%。足が foot に来るように置く
  x.drawImage(sp, cx - h / 2, foot - h * .98 - hop, h, h);
  x.shadowBlur = 0;
  // 職業バッジ（右下・体に重なりすぎない位置）
  const br = s * (boss ? .3 : .25), bx = cx + h * .3, by = foot - br * .9;
  const bimg = uiSprite('cls_' + it.cls, br * 2.6 * dpr);
  if (bimg) {
    const bw = br * 2.6;
    x.fillStyle = col; x.beginPath(); x.arc(bx, by, bw * .5, 0, TAU); x.fill();
    x.drawImage(bimg, bx - bw / 2, by - bw / 2, bw, bw);
  } else {
    x.fillStyle = col; badgeShape(x, it.cls, bx, by, br); x.fill();
    x.strokeStyle = '#fff'; x.lineWidth = 1.5; x.stroke();
    x.translate(bx, by); drawMark(x, CLASS_MARK[it.cls], br * .85);
  }
  x.restore();
  if (boss) {
    x.save(); x.translate(cx, foot - h * .98 - hop - s * .02); x.fillStyle = '#ffd24a'; x.strokeStyle = '#5a3a00'; x.lineWidth = 1; drawMark(x, 'crown', s * .3); x.restore();
    if (tag) { const ch = C.PARAMS.chars[it.cid]; nameTag(x, cx, foot + s * .3, s, ch ? ch.name : 'ボス', '#c01818', '#fff'); }
  }
}
// 職業バッジの外形：剣士=丸、魔法使い=ひし形、僧侶=四角、斥候=三角、重装=六角、ボス=丸
function badgeShape(x, cls, bx, by, r) {
  x.beginPath();
  if (cls === 'mage') { x.moveTo(bx, by - r * 1.15); x.lineTo(bx + r * 1.15, by); x.lineTo(bx, by + r * 1.15); x.lineTo(bx - r * 1.15, by); x.closePath(); }
  else if (cls === 'priest') { rrect(x, bx - r, by - r, r * 2, r * 2, r * .3); }
  else if (cls === 'scout') { x.moveTo(bx, by - r * 1.2); x.lineTo(bx + r * 1.15, by + r * .85); x.lineTo(bx - r * 1.15, by + r * .85); x.closePath(); }
  else if (cls === 'tank') { for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; x.lineTo(bx + Math.cos(a) * r * 1.1, by + Math.sin(a) * r * 1.1); } x.closePath(); }
  else x.arc(bx, by, r, 0, TAU);
}
// 名前ラベル（小さな丸角の札）
function nameTag(x, cx, cy, s, text, bg, fg, round) {
  x.save();
  const fs = Math.max(10, s * .42);
  x.font = `900 ${fs}px sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle';
  const w = round ? fs * 1.35 : x.measureText(text).width + fs * .7, h = fs * 1.35;
  x.fillStyle = bg; x.strokeStyle = '#fff'; x.lineWidth = 1.5;
  if (round) { x.beginPath(); x.arc(cx, cy, w / 2, 0, TAU); } else rrect(x, cx - w / 2, cy - h / 2, w, h, h / 2);
  x.fill(); x.stroke();
  x.fillStyle = fg; x.fillText(text, cx, cy + 1);
  x.restore();
}
// 鉱脈の宝石マーク
const GEM_COL = { nejimushi: ['#ffcf7a', '#e07a1c', '#7a3a00'], lamp: ['#c8f4ff', '#2aa6dc', '#0a4a6a'] };
GEM_COL.tokage = GEM_COL.nejimushi; GEM_COL.golem = GEM_COL.lamp; GEM_COL.raizel = ['#fff6a0', '#ffc81e', '#7a4a00'];   // [v2.4] 鉱脈は3段目
function drawGem(x, cx, cy, r, kind) {
  const [hi, mid, dk] = GEM_COL[kind] || GEM_COL.nejimushi;
  x.save(); x.translate(cx, cy);
  x.shadowColor = mid; x.shadowBlur = r * .8;
  x.beginPath(); x.moveTo(-r, -r * .3); x.lineTo(-r * .55, -r * .8); x.lineTo(r * .55, -r * .8); x.lineTo(r, -r * .3); x.lineTo(0, r * .95); x.closePath();
  x.fillStyle = mid; x.fill(); x.shadowBlur = 0;
  x.lineWidth = Math.max(1, r * .12); x.strokeStyle = dk; x.stroke();
  x.beginPath(); x.moveTo(-r, -r * .3); x.lineTo(r, -r * .3); x.moveTo(-r * .35, -r * .3); x.lineTo(0, r * .95); x.lineTo(r * .35, -r * .3); x.lineWidth = Math.max(.8, r * .07); x.stroke();
  x.fillStyle = hi; x.beginPath(); x.moveTo(-r * .55, -r * .8); x.lineTo(-r * .2, -r * .8); x.lineTo(-r * .4, -r * .3); x.lineTo(-r * .85, -r * .3); x.closePath(); x.fill();
  x.restore();
}
function lvTag(x, cx, cy, s, lv) {
  const fs = Math.max(8, s * .26), t = 'Lv' + lv;
  x.font = `900 ${fs}px sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle';
  const w = x.measureText(t).width + fs * .5, h = fs * 1.15;
  x.fillStyle = 'rgba(20,14,0,.78)'; x.beginPath(); x.roundRect ? x.roundRect(cx - w / 2, cy - h / 2, w, h, h / 2) : x.rect(cx - w / 2, cy - h / 2, w, h); x.fill();
  x.fillStyle = '#ffe08a'; x.fillText(t, cx, cy + fs * .05);
  x.textBaseline = 'alphabetic';
}
function hpBar(x, cx, top, w, k, col, fixed) {
  x.fillStyle = 'rgba(0,0,0,.7)'; x.fillRect(cx - w / 2 - 1, top - 1, w + 2, 5);
  x.fillStyle = fixed ? col : k > .5 ? (col || '#5ee36a') : k > .25 ? '#ffd24a' : '#ff5a4a';
  x.fillRect(cx - w / 2, top, w * Math.max(0, k), 3);
}

function hpNum(x, cx, by, s, hp, max) {
  const k = hp / max, v = Math.max(0, Math.ceil(hp));
  const fs = Math.max(10, Math.min(18, s * .42));
  x.font = `900 ${fs}px sans-serif`; x.textAlign = 'center'; x.textBaseline = 'alphabetic';
  x.lineJoin = 'round'; x.lineWidth = Math.max(2.5, fs * .28); x.strokeStyle = 'rgba(0,0,0,.85)';
  x.strokeText(v, cx, by + fs * .3);
  x.fillStyle = k > .5 ? '#7dff8a' : k > .25 ? '#ffd24a' : '#ff6a5a';
  x.fillText(v, cx, by + fs * .3);
}

// ---------------------------------------------------------------- [tile] 地形タイル画像
// 画像生成で作った 192×192 のタイル。全部読めたときだけタイルで描き、1枚でも欠けたら今までの図形で描く（フォールバック）
const TILE_NAMES = ['soil0', 'iron1', 'iron2', 'iron3', 'charge1', 'charge2', 'charge3', 'mix3', 'rock', 'bedrock',
  'dug1', 'dug2', 'crack', 'floor', 'vein_iron', 'vein_charge', 'vein_raizel', 'entrance'];
const TILE_IDS = TILE_NAMES.map(n => 'tile/' + n).concat(['tile/sky']);
const SKY_TOWER_X = 771;          // sky.webp の塔（扉）の中心 x（元画像 1498px 中）
const TILE = { ok: false, sky: false };
const TILE_CACHE = {};            // 'name:variant:px' -> 縮小ずみ canvas
const RENDERERS = [];
// 見た目の調整（生き物・ひよっこが埋もれないよう、地形は少し暗く・彩度を下げる）
//   dark: 黒を重ねる濃さ / gray: 彩度を下げる強さ / src: 元画像の切り出し [sx, sy, sw, sh]
const TILE_LOOK = {
  soil:    { dark: .24, gray: .3, flat: true },    // ふつうの壁：くすませる
  ore:     { dark: .18, gray: 0, flat: true },     // 鉄の入った壁：色を残して、ふつうの壁と見分けやすく
  chg:     { dark: .22, gray: .22, flat: true },   // 電力の入った壁：壁はくすませて水色の結晶を目立たせる
  vein:    { dark: .08, gray: 0, flat: true },
  rock:    { dark: .26, gray: .15, flat: true },
  bedrock: { dark: .34, gray: .1 },
  dug:     { dark: .62, gray: .4, src: [54, 44, 84, 84] },     // dug1 の奥の壁だけ（アーチを繰り返さない）
  pipe:    { dark: .56, gray: .3, src: [50, 26, 124, 124] },   // dug2 のパイプのあたり
  ground:  { dark: .55, gray: .35, src: [30, 142, 132, 22] },    // dug1 の足もとの壁（通路の床）
  floor:   { dark: .25, gray: .1, src: [92, 78, 100, 34] },   // しま模様の床板の上のほう
  crack:   { dark: .15, gray: .1, flat: true },
  plain:   { dark: 0, gray: 0 },
};
function tileImg(n) { return IMG['tile/' + n]; }
// 縮小・色調整ずみのタイル（px は実ピクセル）。毎回 192px から縮めない
function tileSprite(name, look, px, flip) {
  const im = tileImg(name); if (!im) return null;
  px = Math.max(4, Math.round(px));
  const key = name + ':' + look + ':' + px + (flip ? 'f' : '');
  let cv = TILE_CACHE[key];
  if (cv) return cv;
  const L = TILE_LOOK[look] || TILE_LOOK.plain;
  const [sx, sy, sw, sh] = L.src || [0, 0, im.naturalWidth, im.naturalHeight];
  const ph = Math.max(2, Math.round(px * sh / sw));
  cv = document.createElement('canvas'); cv.width = px; cv.height = ph;
  const x = cv.getContext('2d');
  x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
  if (flip & 1) { x.translate(px, 0); x.scale(-1, 1); }
  if (flip & 2) { x.translate(0, ph); x.scale(1, -1); }
  // 大きく縮めるときは2段階で（ギザギザ・ちらつきをおさえる）
  if (sw > px * 3) {
    const mid = document.createElement('canvas'); mid.width = px * 2; mid.height = ph * 2;
    const m = mid.getContext('2d'); m.imageSmoothingQuality = 'high';
    m.drawImage(im, sx, sy, sw, sh, 0, 0, px * 2, ph * 2);
    x.drawImage(mid, 0, 0, px, ph);
  } else x.drawImage(im, sx, sy, sw, sh, 0, 0, px, ph);
  x.setTransform(1, 0, 0, 1, 0, 0);
  if (L.flat) flatten(x, px, ph);
  if (L.gray) { x.globalCompositeOperation = 'saturation'; x.fillStyle = `rgba(128,128,128,${L.gray})`; x.fillRect(0, 0, px, ph); }
  if (L.dark) { x.globalCompositeOperation = 'source-atop'; x.fillStyle = `rgba(14,8,4,${L.dark})`; x.fillRect(0, 0, px, ph); }
  x.globalCompositeOperation = 'source-over';
  TILE_CACHE[key] = cv;
  return cv;
}
// タイルの上が明るく下が暗い（光の向き）ので、並べると段ごとに縞が出る。行・列ごとの明るさをそろえて目立たなくする
function flatten(x, w, h) {
  let d;
  try { d = x.getImageData(0, 0, w, h); } catch (e) { return; }   // file:// などで読めなければそのまま
  const a = d.data, row = new Float32Array(h), col = new Float32Array(w);
  let tot = 0;
  for (let y = 0; y < h; y++) for (let i = 0; i < w; i++) {
    const k = (y * w + i) * 4, l = a[k] * .3 + a[k + 1] * .59 + a[k + 2] * .11;
    row[y] += l; col[i] += l; tot += l;
  }
  const avg = tot / (w * h);
  const smooth = (v, n) => { const r = Math.max(1, Math.round(v.length / 10)), o = new Float32Array(v.length);
    for (let i = 0; i < v.length; i++) { let s = 0, c = 0; for (let j = Math.max(0, i - r); j <= Math.min(v.length - 1, i + r); j++) { s += v[j]; c++; } o[i] = s / c / n; } return o; };
  const R = smooth(row, w), Cc = smooth(col, h);
  for (let y = 0; y < h; y++) for (let i = 0; i < w; i++) {
    const g = Math.min(1.5, Math.max(.7, avg / Math.max(1, R[y]))) * Math.min(1.3, Math.max(.8, avg / Math.max(1, Cc[i])));
    const k = (y * w + i) * 4;
    a[k] = Math.min(255, a[k] * g); a[k + 1] = Math.min(255, a[k + 1] * g); a[k + 2] = Math.min(255, a[k + 2] * g);
  }
  x.putImageData(d, 0, 0);
}
// 壁のタイル：鉄・電力（0〜30）と「生き物が生まれる条件」（PARAMS.dig.t1 / t2 / t3）から選ぶ  [v3.0] 原作の大きさ
//   多いほう < t1（何も生まれない）→ soil0
//   多いほう ≥ t3（3段目が生まれる）→ 鉱脈 vein_iron / vein_charge（大きな結晶）
//   t2 ≤ 多いほう < t3（2段目）→ 3段（両方とも t2 以上なら mix3）
//   t1 ≤ 多いほう < t2（1段目）→ t1〜t2 の前半は1段、後半は2段
function soilTile(P, iv, cv) {
  const D = P.dig, v = Math.max(iv, cv), line = iv >= cv ? 'iron' : 'charge';
  if (v < D.t1) return 'soil0';
  if (v >= (D.t3 ? D.t3[line] : D.t2)) return line === 'iron' ? (D.t4 && v >= D.t4.iron ? 'vein_charge' : 'vein_iron') : 'vein_raizel';   // [v2.14.3] 鉄の鉱脈＝オレンジの結晶（サビ犬）、濃い鉄の鉱脈＝青い結晶（サビゴーレム）、電気の鉱脈＝雷の岩（ライゼル・ラスト）
  if (Math.min(iv, cv) >= D.t2) return 'mix3';
  if (v >= D.t2) return line + 3;
  return line + (v >= D.t1 + (D.t2 - D.t1) / 2 ? 2 : 1);
}
function loadTiles(done) {
  loadImages(TILE_IDS, () => {
    TILE.ok = TILE_NAMES.every(n => !!tileImg(n));
    TILE.sky = !!tileImg('sky');
    for (const r of RENDERERS) if (r.g && r.terr) r.buildLayers();
    if (done) done(TILE.ok);
  });
}
// 遊び方などの見本（読めていなければ false）
function drawTileSample(x, name, ax, ay, size) {
  const im = TILE.ok && tileImg(name); if (!im) return false;
  x.save(); x.imageSmoothingQuality = 'high';
  rrect(x, ax, ay, size, size, size * .12); x.clip();
  x.drawImage(tileSprite(name, name.startsWith('vein') ? 'vein' : name === 'soil0' ? 'soil' : name === 'rock' ? 'rock' : name.startsWith('charge') ? 'chg' : 'ore', size * 2), ax, ay, size, size);
  x.restore();
  return true;
}
function hash32(i) { i = Math.imul(i ^ (i >>> 16), 0x45d9f3b); i = Math.imul(i ^ (i >>> 16), 0x45d9f3b); return (i ^ (i >>> 16)) >>> 0; }

// ---------------------------------------------------------------- Renderer
// [v2] 大きな盤面（56×36 など）に合わせた作り：
//   ・地形の下絵は「チャンク」（CH×CH マスの小さなキャンバス）に分けてキャッシュし、画面に見えるチャンクだけを作る・描く
//     （拡大しても1枚の巨大なキャンバスにならない。iPhone のキャンバスのメモリ上限対策）。変わったマスはそのチャンクだけ描き直す
//   ・サビ・ひよっこ・光る枠なども、画面の外にあるものは描かない
//   ・ミニマップ（drawMinimap）：1マス1pxの全体図を、通路が変わったときだけ作り直す
const ZOOM_MAX_PX = 64;          // 拡大の上限（1マスの CSS px）
const CHUNK_PX = 1024;           // チャンク1枚の実ピクセルの目安（これを超えないマス数にする）
function Renderer(canvas) {
  RENDERERS.push(this);
  this.cv = canvas; this.ctx = canvas.getContext('2d');
  this.g = null; this.s = 20; this.dpr = 1;
  this.fx = { parts: [], texts: [], rings: [], bolts: [], ghosts: [], beams: [], cracks: [], flames: [], sprites: [] };
  this.born = new Map(); this.anim = new Map();
  this.view = false; this.moveMode = false; this.sel = null; this.selCell = -1;
  this.tutCell = -1; this.hits = []; this.ox = 0; this.edge = 0;
  // カメラ：キャンバスは表示枠いっぱい。S＝表示中の1マスのCSS px、s＝下絵を描いた1マスの px。
  //      ピンチ中は S だけ変えて下絵を拡大縮小して描き、指を離したら commitZoom() で s=S に描き直す（くっきり）
  this.vw = 300; this.vh = 300; this.S = 20; this.camX = 0; this.camY = 0; this.ldpr = 1;
  this.hiCache = { ver: -1, tick: -1, list: [] };
  this.chunks = new Map(); this.CH = 16; this.terr = null;
  this.stats = { chunkBuilds: 0, chunks: 0, drawn: 0 };
}
Renderer.prototype.W = function () { return this.g ? this.g.W : 17; };
Renderer.prototype.H = function () { return this.g ? this.g.H : 24; };
Renderer.prototype.setGame = function (g) {
  this.g = g;
  this.fx = { parts: [], texts: [], rings: [], bolts: [], ghosts: [], beams: [], cracks: [], flames: [], sprites: [] };
  this.born = new Map(); this.anim = new Map();
  for (const m of g.monsters) this.born.set(m.id, -1e9);
  this.prevT = null; this.hiCache.ver = -1; this.mini = null;
  this.buildLayers();
};
// 表示枠（キャンバス）の大きさ。盤面の拡大率とスクロールはカメラ（S, camX, camY）で決める
Renderer.prototype.resize = function (vw, vh, dpr) {
  this.vw = vw; this.vh = vh; this.dpr = dpr;
  this.cv.width = Math.round(vw * dpr); this.cv.height = Math.round(vh * dpr);
  this.cv.style.width = vw + 'px'; this.cv.style.height = vh + 'px';
  this.clampCam();
};
// 盤面の大きさ（1マス S のとき）。両端の岩盤列と最下段は細く描く
Renderer.prototype.boardSize = function (S) {
  S = S == null ? this.S : S;
  const e = Math.max(3, Math.round(S * EDGE_K));
  return [(this.W() - 2) * S + e * 2, (this.H() - 1 + SKY) * S + e];
};
// 拡大率の範囲：全体が見える倍率（全体表示）〜 1マス ZOOM_MAX_PX（全体の3倍のほうが大きければそちら）
//   init＝ステージ開始時の倍率（入口付近が見やすい大きさ）
Renderer.prototype.zoomRange = function () {
  const cw = this.W() - 2 + 2 * EDGE_K, ch = this.H() - 1 + SKY + EDGE_K;
  const fit = Math.min(this.vw / cw, this.vh / ch);
  const wide = this.vw / cw;
  const max = Math.max(fit * 1.5, Math.min(Math.max(fit * 3, ZOOM_MAX_PX), Math.max(ZOOM_MAX_PX, wide * 1.25)));
  const init = Math.min(Math.round(max * .7), Math.max(fit, Math.round(this.vh / 11)));
  return { min: Math.max(4, fit), max, fit, wide, init };
};
Renderer.prototype.clampCam = function () {
  const zr = this.zoomRange();
  this.S = Math.min(zr.max, Math.max(zr.min, this.S));
  const [bw, bh] = this.boardSize(this.S);
  this.camX = bw <= this.vw ? -(this.vw - bw) / 2 : Math.min(bw - this.vw, Math.max(0, this.camX));
  this.camY = bh <= this.vh ? -(this.vh - bh) / 2 : Math.min(bh - this.vh, Math.max(0, this.camY));
};
// 画面上の点 (px,py) を動かさずに拡大縮小
Renderer.prototype.zoomAt = function (S, px, py) {
  const zr = this.zoomRange(); S = Math.min(zr.max, Math.max(zr.min, S));
  const k = S / this.S;
  this.camX = (px + this.camX) * k - px; this.camY = (py + this.camY) * k - py;
  this.S = S; this.clampCam();
};
Renderer.prototype.pan = function (dx, dy) { this.camX -= dx; this.camY -= dy; this.clampCam(); };
// セル (x,y) が画面の (fx,fy)（0〜1）の位置に来るようにスクロール
Renderer.prototype.centerOn = function (x, y, fx, fy) {
  const [bx, by] = this.boardPt(x, y, this.S);
  this.camX = bx - this.vw * (fx == null ? .5 : fx); this.camY = by - this.vh * (fy == null ? .5 : fy); this.clampCam();
};
// セル (x,y) が見えていなければ見える所までスクロール（margin＝端から何マス分あけるか）
Renderer.prototype.ensureVisible = function (x, y, margin) {
  const m = (margin == null ? 1 : margin) * this.S;
  const [px, py] = this.cellPt(x, y);
  let dx = 0, dy = 0;
  if (px < m) dx = m - px; else if (px > this.vw - m) dx = this.vw - m - px;
  if (py < m) dy = m - py; else if (py > this.vh - m) dy = this.vh - m - py;
  if (dx || dy) this.pan(dx, dy);
  return !!(dx || dy);
};
// 1マス S のときのセル中心（盤面左上が原点）
Renderer.prototype.boardPt = function (x, y, S) { const e = Math.max(3, Math.round(S * EDGE_K)); return [(x + .5) * S + e - S, (y + SKY + .5) * S]; };
// 拡大率を確定して下絵を描き直す（整数のマスに丸める）
Renderer.prototype.commitZoom = function () {
  const S = Math.round(this.S);
  if (S !== this.S) this.zoomAt(S, this.vw / 2, this.vh / 2);
  if (this.S !== this.s || !this.terr) this.setLayerCell(this.S);
};
Renderer.prototype.setLayerCell = function (cell) {
  this.s = cell;
  this.edge = Math.max(3, Math.round(cell * EDGE_K));
  this.ox = this.edge - cell;
  this.cssW = (this.W() - 2) * cell + this.edge * 2; this.cssH = (this.H() - 1 + SKY) * cell + this.edge;
  this.ldpr = Math.max(1, Math.min(this.dpr, 2));
  this.CH = Math.max(4, Math.min(32, Math.floor(CHUNK_PX / (cell * this.ldpr))));
  if (this.g) this.buildLayers();
};
// 下絵（チャンク）を全部捨てる。見えるものから順に作り直す
Renderer.prototype.buildLayers = function () {
  const g = this.g; if (!g) return;
  this.chunks = new Map();
  this.terr = true;   // （互換）下絵の準備ができている印
  this.prevType = new Int16Array(g.N).fill(-1);
  this.prevI = new Int16Array(g.N).fill(-1);
  this.prevC = new Int16Array(g.N).fill(-1);
  for (let i = 0; i < g.N; i++) { this.prevType[i] = g.cells[i]; this.prevI[i] = g.iron[i]; this.prevC[i] = g.charge[i]; }
  this.prevView = this.view;
  this.prevHome = g.master ? g.master.homeY * g.W + g.master.homeX : -1;
  this.mini = null;
};
// チャンク (cx, cy)：マス x∈[cx*CH, cx*CH+CH)、盤面の行 r＝y+SKY ∈[cy*CH, cy*CH+CH)
Renderer.prototype.chunk = function (cx, cy, build) {
  const key = cy * 4096 + cx;
  let c = this.chunks.get(key);
  if (c || !build) { if (c) c.used = this.frameNo; return c; }
  const s = this.s, CH = this.CH, L = this.ldpr, W = this.W(), RH = this.H() + SKY;
  const cols = Math.min(CH, W - cx * CH), rows = Math.min(CH, RH - cy * CH);
  if (cols <= 0 || rows <= 0) return null;
  const cv = document.createElement('canvas');
  cv.width = Math.ceil(cols * s * L); cv.height = Math.ceil(rows * s * L);
  const x = cv.getContext('2d');
  c = { cx, cy, cv, x, cols, rows, used: this.frameNo };
  this.chunks.set(key, c);
  this.stats.chunkBuilds++;
  const sv = this.tx;
  this.tx = x;
  x.setTransform(L, 0, 0, L, -cx * CH * s * L, -cy * CH * s * L);
  if (cy * CH <= SKY) { x.save(); this.drawSky(); x.restore(); }
  const g = this.g, y0 = Math.max(0, cy * CH - SKY), y1 = Math.min(g.H - 1, cy * CH + rows - 1 - SKY);
  for (let y = y0; y <= y1; y++) for (let xx = cx * CH; xx < cx * CH + cols; xx++) this.drawCellRaw(y * W + xx);
  this.tx = sv;
  return c;
};
// 古いチャンクを捨てる（見えていないものを、多すぎるときだけ）
Renderer.prototype.gcChunks = function (keep) {
  if (this.chunks.size <= keep) return;
  const arr = [...this.chunks.entries()].sort((a, b) => a[1].used - b[1].used);
  for (let i = 0; i < arr.length - keep; i++) if (arr[i][1].used < this.frameNo) this.chunks.delete(arr[i][0]);
};
Renderer.prototype.drawSky = function () {
  if (TILE.sky) this.drawSkyImg(); else this.drawSkyShape();
  if (TILE.ok) {
    // 入口マス：塔のアーチ扉（上は丸く切り抜いて、夜空になじませる）
    const x = this.tx, s = this.s, e = this.g.ent, ax = e.x * s, ay = (e.y + SKY) * s;
    const sp = tileSprite('entrance', 'plain', s * this.ldpr);
    x.save();
    x.beginPath(); x.moveTo(ax, ay + s); x.lineTo(ax, ay + s * .5); x.arc(ax + s / 2, ay + s * .5, s / 2, Math.PI, 0); x.lineTo(ax + s, ay + s); x.closePath(); x.clip();
    x.drawImage(sp, ax, ay, s, s);
    x.restore();
  }
};
// [tile] 夜景パノラマを夜空の行に敷く。塔が入口の真上に来るよう横位置を合わせ、下端（草の線）を地面にそろえる。
//   [v2] 横長の盤面では、高さに合わせた倍率で中央に1枚置き、左右は塔の入っていない端の部分を左右反転しながらつないでのばす
Renderer.prototype.drawSkyImg = function () {
  const x = this.tx, s = this.s, im = tileImg('sky'), h = (SKY + 1) * s, W = this.W();
  const iw = im.naturalWidth, ih = im.naturalHeight;
  const L = s - this.edge, R = (W - 1) * s + this.edge;            // 見えている横の範囲（セル座標）
  const cx = (this.g.ent.x + .5) * s;
  const tx = SKY_TOWER_X * iw / 1498;
  const kCover = Math.max((cx - L) / tx, (R - cx) / (iw - tx), h / ih) * 1.002;
  x.save();
  x.beginPath(); x.rect(0, 0, W * s, h); x.clip();
  x.fillStyle = '#0a1238'; x.fillRect(0, 0, W * s, h);
  x.imageSmoothingQuality = 'high';
  if (kCover <= h / ih * 1.6) {
    // 小さい盤面：今までどおり cover
    x.drawImage(im, cx - tx * kCover, h - ih * kCover, iw * kCover, ih * kCover);
  } else {
    const k = h / ih * 1.15, dh = ih * k, top = h - dh;
    const x0 = cx - tx * k;
    x.drawImage(im, x0, top, iw * k, dh);
    // 左：元画像の左端 [0, segL)、右：右端 [segR, iw) を左右反転しながら並べる
    const segL = iw * .4, segR = iw * .76;   // 右は月より右（月がくり返さないように）
    let px = x0, flip = true;
    while (px > L) {
      const w = segL * k;
      x.save(); x.translate(px - w, top);
      if (flip) { x.translate(w, 0); x.scale(-1, 1); }
      x.drawImage(im, 0, 0, segL, ih, 0, 0, w, dh); x.restore();
      px -= w; flip = !flip;
    }
    px = x0 + iw * k; flip = true;
    while (px < R) {
      const w = (iw - segR) * k;
      x.save(); x.translate(px, top);
      if (flip) { x.translate(w, 0); x.scale(-1, 1); }
      x.drawImage(im, segR, 0, iw - segR, ih, 0, 0, w, dh); x.restore();
      px += w; flip = !flip;
    }
  }
  x.restore();
};
Renderer.prototype.drawSkyShape = function () {
  const x = this.tx, s = this.s, W = this.W() * s, h = (SKY + 1) * s;
  const gr = x.createLinearGradient(0, 0, 0, h);
  gr.addColorStop(0, '#060a24'); gr.addColorStop(1, '#22306a');
  x.fillStyle = gr; x.fillRect(0, 0, W, h);
  const rng = C.mulberry32(77);
  for (let i = 0; i < 40 * this.W() / 17; i++) { x.fillStyle = `rgba(255,255,255,${.3 + rng() * .7})`; x.fillRect(rng() * W, rng() * h * .8, rng() < .2 ? 2 : 1, rng() < .2 ? 2 : 1); }
  // 月
  x.fillStyle = '#fff6c8'; x.beginPath(); x.arc(W * .8, s * .6, s * .38, 0, TAU); x.fill();
  x.fillStyle = '#0a1030'; x.beginPath(); x.arc(W * .8 + s * .15, s * .5, s * .33, 0, TAU); x.fill();
  // 塔のシルエット（夜空の高さに合わせて縦を縮める）
  const cx = (this.g.ent.x + .5) * s, base = h, vk = h / (3 * s);
  x.fillStyle = '#0b0f22';
  x.beginPath();
  const V = s * vk;
  x.moveTo(cx - s * 2.6, base); x.lineTo(cx - s * 2.2, base - V * 1.6); x.lineTo(cx - s * 1.5, base - V * 1.6); x.lineTo(cx - s * 1.3, base - V * 2.5);
  x.lineTo(cx - s * .5, base - V * 2.5); x.lineTo(cx, 2); x.lineTo(cx + s * .5, base - V * 2.5); x.lineTo(cx + s * 1.3, base - V * 2.5);
  x.lineTo(cx + s * 1.5, base - V * 1.6); x.lineTo(cx + s * 2.2, base - V * 1.6); x.lineTo(cx + s * 2.6, base); x.closePath(); x.fill();
  x.fillStyle = '#ffcf5a';
  for (const [a, b] of [[-1.8, 1.2], [1.6, 1.2], [-.8, 2.0], [.7, 2.0], [0, 2.4]]) x.fillRect(cx + a * s - 2, base - b * V, 4, 4);
  // 遠景の歯車
  x.save(); x.translate(s * 2.6, h - s * .3); x.fillStyle = '#141a3a'; gearPath(x, s * .8, 10, s * .28); x.restore();
  x.save(); x.translate(W - s * 3, h - s * .2); x.fillStyle = '#141a3a'; gearPath(x, s * .6, 8, s * .24); x.restore();
  // 地面
  x.fillStyle = '#2a3a2a'; x.fillRect(0, h - s * .18, W, s * .18);
  x.fillStyle = '#3e5a36'; x.fillRect(0, h - s * .18, W, 2);
  // 入口アーチ
  const e = this.g.ent, ax = e.x * s, ay = (e.y + SKY) * s;
  x.fillStyle = '#1c1410'; x.beginPath(); x.moveTo(ax + s * .12, ay + s); x.lineTo(ax + s * .12, ay + s * .45); x.arc(ax + s / 2, ay + s * .45, s * .38, Math.PI, 0); x.lineTo(ax + s * .88, ay + s); x.closePath(); x.fill();
  x.strokeStyle = '#c9a05a'; x.lineWidth = 2; x.beginPath(); x.moveTo(ax + s * .08, ay + s); x.lineTo(ax + s * .08, ay + s * .45); x.arc(ax + s / 2, ay + s * .45, s * .42, Math.PI, 0); x.lineTo(ax + s * .92, ay + s); x.stroke();
};
// 変わったマス（とそのまわり8マス）を、作ってあるチャンクだけ描き直す
Renderer.prototype.syncTerrain = function () {
  const g = this.g, N = g.N, W = g.W, H = g.H;
  if (this.prevView !== this.view) { this.prevView = this.view; }
  const dirty = [];
  let typeChanged = false;
  for (let i = 0; i < N; i++) {
    const t = g.cells[i];
    if (t !== this.prevType[i] || g.iron[i] !== this.prevI[i] || g.charge[i] !== this.prevC[i]) {
      if (t !== this.prevType[i]) {
        typeChanged = true;
        const x = i % W, y = (i / W) | 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const nx = x + dx, ny = y + dy; if ((dx || dy) && nx >= 0 && ny >= 0 && nx < W && ny < H) dirty.push(ny * W + nx); }
      }
      this.prevType[i] = t; this.prevI[i] = g.iron[i]; this.prevC[i] = g.charge[i];
      dirty.push(i);
    }
  }
  // [tile] 宝箱の家（床の鉄板）が動いたら、前と今のマスを描き直す
  const ma = g.master, hi = ma ? ma.homeY * W + ma.homeX : -1;
  if (hi !== this.prevHome) { if (this.prevHome >= 0) dirty.push(this.prevHome); if (hi >= 0) dirty.push(hi); this.prevHome = hi; }
  if (dirty.length) {
    this.miniDirty = true;
    const seen = new Set();
    for (const i of dirty) if (!seen.has(i)) { seen.add(i); this.drawCell(i); }
  }
  return typeChanged;
};
// マス i を、そのマスが入っているチャンク（作ってあれば）に描き直す
Renderer.prototype.drawCell = function (i) {
  const g = this.g, CH = this.CH, gx = i % g.W, gy = (i / g.W) | 0;
  const c = this.chunk((gx / CH) | 0, ((gy + SKY) / CH) | 0, false);
  if (!c) return;
  const sv = this.tx, s = this.s, L = this.ldpr;
  this.tx = c.x;
  c.x.setTransform(L, 0, 0, L, -c.cx * CH * s * L, -c.cy * CH * s * L);
  const px = gx * s, py = (gy + SKY) * s;
  c.x.save(); c.x.beginPath(); c.x.rect(px, py, s, s); c.x.clip();
  if (g.cells[i] === T.SURFACE || g.cells[i] === T.ENTRANCE) this.drawSky();
  else { c.x.clearRect(px, py, s, s); this.drawCellRaw(i); }
  c.x.restore();
  this.tx = sv;
};
// マス i を this.tx に描く（セル座標。チャンクの変換は呼ぶ側で設定ずみ）
Renderer.prototype.drawCellRaw = function (i) {
  const g = this.g, s = this.s, x = this.tx;
  const gx = i % g.W, gy = (i / g.W) | 0, px = gx * s, py = (gy + SKY) * s;
  const t = g.cells[i];
  if (t === T.SURFACE || t === T.ENTRANCE) return;   // 空は drawSky で描画済み
  if (TILE.ok) { this.drawCellTile(i, gx, gy, px, py, t); return; }
  const rng = C.mulberry32(g.dotSeed[i]);
  const dk = gy / Math.max(1, g.H - 1);
  if (t === T.BEDROCK) {
    x.fillStyle = '#231d1a'; x.fillRect(px, py, s, s);
    x.fillStyle = '#2f2723'; x.fillRect(px + 1, py + 1, s * .45, s * .4); x.fillRect(px + s * .5, py + s * .5, s * .45, s * .45);
    return;
  }
  if (t === T.DUG) {
    x.fillStyle = '#1c1410'; x.fillRect(px, py, s, s);
    x.fillStyle = '#251a14'; x.fillRect(px, py + s * .8, s, s * .2);
    x.fillStyle = '#8a6a48';
    for (let k = 0; k < 4; k++) {
      const nt = C.passI(g, gx + C.DX[k], gy + C.DY[k]);
      if (nt) continue;
      if (k === 0) x.fillRect(px, py, s, 1);
      if (k === 1) x.fillRect(px + s - 1, py, 1, s);
      if (k === 2) x.fillRect(px, py + s - 1, s, 1);
      if (k === 3) x.fillRect(px, py, 1, s);
    }
    return;
  }
  if (t === T.ROCK) {
    x.fillStyle = '#6f7378'; x.fillRect(px, py, s, s);
    x.fillStyle = '#868b91'; x.fillRect(px + 1, py + 1, s - 2, s * .25);
    x.fillStyle = '#55595e'; x.fillRect(px, py + s * .8, s, s * .2);
    x.strokeStyle = '#3a3d42'; x.lineWidth = 1;
    x.beginPath(); x.moveTo(px + s * (.2 + rng() * .2), py + s * .15); x.lineTo(px + s * .5, py + s * .5); x.lineTo(px + s * (.35 + rng() * .3), py + s * .9);
    x.moveTo(px + s * .5, py + s * .5); x.lineTo(px + s * .85, py + s * (.4 + rng() * .3)); x.stroke();
    return;
  }
  // SOIL
  x.fillStyle = lerpColor('#6b4a2f', '#3e2a1c', dk); x.fillRect(px, py, s, s);
  x.fillStyle = 'rgba(0,0,0,.12)';
  for (let k = 0; k < 3; k++) x.fillRect(px + rng() * s, py + rng() * s, 2, 2);
  x.fillStyle = 'rgba(255,255,255,.05)'; x.fillRect(px, py, s, 1);
  const iv0 = g.iron[i], cv0 = g.charge[i], S9 = (v) => v > 0 ? Math.min(9, Math.ceil(v * 9 / (g.P.soil.max || 9))) : 0;   // [v3.0] 0〜30 を 0〜9 粒に
  const iv = S9(iv0), cv = S9(cv0);
  const pos = [];
  for (let k = 0; k < 9; k++) pos.push([(k % 3 + .5 + (rng() - .5) * .5) / 3, (((k / 3) | 0) + .5 + (rng() - .5) * .5) / 3]);
  for (let k = pos.length - 1; k > 0; k--) { const j = Math.floor(rng() * (k + 1)); const tmp = pos[k]; pos[k] = pos[j]; pos[j] = tmp; }
  if (iv > 0) {
    x.fillStyle = `rgba(232,${140 + iv * 6},44,${.55 + iv * .05})`;
    const r = s * (0.065 + iv * 0.005);
    for (let k = 0; k < iv; k++) { x.beginPath(); x.arc(px + pos[k][0] * s, py + pos[k][1] * s, r, 0, TAU); x.fill(); }
  }
  if (cv > 0) {
    x.fillStyle = `rgba(110,220,255,${.6 + cv * .045})`;
    const r = s * (0.08 + cv * 0.005);
    for (let k = 0; k < cv; k++) {
      const q = pos[8 - k], ax = px + (1 - q[0]) * s, ay = py + q[1] * s;
      x.beginPath(); x.moveTo(ax, ay - r); x.lineTo(ax + r * .6, ay); x.lineTo(ax, ay + r); x.lineTo(ax - r * .6, ay); x.closePath(); x.fill();
    }
  }
  // 鉱脈（壊すと Tier2 以上が生まれる壁）は宝石マークで示す
  const vk = C.previewVals(g.P, iv0, cv0);
  if (vk && C.PARAMS.monsters[vk].tier >= 3) drawGem(x, px + s * .5, py + s * .5, s * .3, vk);
};
// 養分ビュー：数値を上に重ねる（毎フレーム、見えているマスだけ。マスが小さいときは色の点だけ）
Renderer.prototype.drawInfo = function (ix, px, py, s, iv, cv, vk, small) {
  ix.fillStyle = 'rgba(0,0,0,.5)'; ix.fillRect(px, py, s, s);
  const big = Math.max(iv, cv), isI = iv >= cv;
  if (small) {
    if (big > 0) { ix.fillStyle = isI ? '#ffb35a' : '#8fe6ff'; ix.globalAlpha = Math.min(1, .25 + big * .72 / (C.PARAMS.soil.max || 9)); ix.fillRect(px + s * .2, py + s * .2, s * .6, s * .6); ix.globalAlpha = 1; }
    return;
  }
  // M6: 1マスに数字は1つ（多いほう）。色で鉄（オレンジ）か電（水色）かを示す
  ix.font = `900 ${Math.max(11, s * .6)}px sans-serif`; ix.textBaseline = 'middle'; ix.textAlign = 'center';
  ix.lineWidth = 3; ix.strokeStyle = 'rgba(0,0,0,.9)';
  ix.strokeText(big, px + s * .42, py + s * .55);
  ix.fillStyle = big === 0 ? 'rgba(255,255,255,.35)' : isI ? '#ffb35a' : '#8fe6ff'; ix.fillText(big, px + s * .42, py + s * .55);
  if (vk) { ix.fillStyle = KIND_COLOR[vk]; ix.strokeStyle = '#fff'; ix.lineWidth = 1; ix.beginPath(); ix.arc(px + s * .8, py + s * .2, s * .14, 0, TAU); ix.fill(); ix.stroke(); }
};

// [tile] タイル画像でマスを描く
function openAt(g, x, y) { if (x < 0 || y < 0 || x >= g.W || y >= g.H) return false; const c = g.cells[y * g.W + x]; return c === T.DUG || c === T.ENTRANCE || c === T.SURFACE; }
Renderer.prototype.drawCellTile = function (i, gx, gy, px, py, t) {
  const g = this.g, s = this.s, x = this.tx, P = g.P, rp = s * this.ldpr;
  const put = (name, look, flip) => x.drawImage(tileSprite(name, look, rp, flip), px, py, s, s);
  const dk = gy / Math.max(1, g.H - 1);
  const depth = (a) => { x.fillStyle = `rgba(0,0,0,${a * dk})`; x.fillRect(px, py, s, s); };   // 深いほど少し暗く
  const h = hash32(g.dotSeed[i] ^ (i * 2654435761));
  if (t === T.BEDROCK) { put('bedrock', 'bedrock'); return; }
  if (t === T.ROCK) { put('rock', 'rock', h & 3); depth(.18); return; }
  if (t === T.SOIL) {
    const iv = g.iron[i], cv = g.charge[i], name = soilTile(P, iv, cv), vein = name.startsWith('vein');
    put(name, vein ? 'vein' : name === 'soil0' ? 'soil' : name.startsWith('charge') ? 'chg' : 'ore', vein ? (h & 1) : (h & 3));
    depth(vein ? .1 : .2);
    return;
  }
  // DUG：dug1 の奥の壁だけを地のテクスチャにして（アーチを繰り返さない）、壁に面した辺に壁のふちと影をつける
  const ma = g.master;
  const home = ma && ma.homeX === gx && ma.homeY === gy;
  const up = openAt(g, gx, gy - 1), dn = openAt(g, gx, gy + 1), lf = openAt(g, gx - 1, gy), rt = openAt(g, gx + 1, gy);
  if (h % 9 === 0 && !up) put('dug2', 'pipe', (h >> 4) & 1);   // パイプは時々（座標ハッシュで固定。天井がある所だけ）
  else put('dug1', 'dug', (h >> 4) & 1);
  if (home) { const fs = tileSprite('floor', 'floor', rp); x.drawImage(fs, px, py + s * .74, s, s * .26); }
  else if (!dn) { const gs = tileSprite('dug1', 'ground', rp); x.drawImage(gs, px, py + s * .8, s, s * .2); }
  const lip = Math.max(1, s * .06), sh = s * .22;
  const edge = (open, x0, y0, x1, y1, rx, ry, rw, rh) => {
    if (open) return;
    const gr = x.createLinearGradient(x0, y0, x1, y1);
    gr.addColorStop(0, 'rgba(0,0,0,.45)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = gr; x.fillRect(px, py, s, s);
    x.fillStyle = '#4a3220'; x.fillRect(rx, ry, rw, rh);
  };
  edge(up, 0, py, 0, py + sh, px, py, s, lip);
  edge(lf, px, 0, px + sh, 0, px, py, lip, s);
  edge(rt, px + s, 0, px + s - sh, 0, px + s - lip, py, lip, s);
  if (!dn) { x.fillStyle = 'rgba(0,0,0,.25)'; x.fillRect(px, py + s - lip, s, lip); }
  const cl = lip * 1.6;
  x.fillStyle = '#4a3220';
  if (up && lf && !openAt(g, gx - 1, gy - 1)) x.fillRect(px, py, cl, cl);
  if (up && rt && !openAt(g, gx + 1, gy - 1)) x.fillRect(px + s - cl, py, cl, cl);
  if (dn && lf && !openAt(g, gx - 1, gy + 1)) x.fillRect(px, py + s - cl, cl, cl);
  if (dn && rt && !openAt(g, gx + 1, gy + 1)) x.fillRect(px + s - cl, py + s - cl, cl, cl);
  depth(.15);
};

// cellCenter は描画座標（左端のずれ ox を含まない。ctx 側で translate 済み）
Renderer.prototype.cellCenter = function (x, y) { return [(x + .5) * this.s, (y + SKY + .5) * this.s]; };
// toCell / cellPt はキャンバス上の CSS px（カメラの拡大・スクロールを含む）。toBoard は画面→下絵の座標（ox を含む）
Renderer.prototype.toBoard = function (px, py) { const k = this.S / this.s; return [(px + this.camX) / k, (py + this.camY) / k]; };
Renderer.prototype.toCell = function (px, py) { const [bx, by] = this.toBoard(px, py); return [Math.floor((bx - this.ox) / this.s), Math.floor(by / this.s) - SKY]; };
Renderer.prototype.cellPt = function (x, y) { const k = this.S / this.s; return [((x + .5) * this.s + this.ox) * k - this.camX, (y + SKY + .5) * this.s * k - this.camY]; };
// 画面に見えているマスの範囲（margin マス広げる）
Renderer.prototype.visibleCells = function (margin) {
  const m = margin || 0, [ax, ay] = this.toCell(0, 0), [bx, by] = this.toCell(this.vw, this.vh);
  return [Math.max(0, ax - m), Math.max(-SKY, ay - m), Math.min(this.W() - 1, bx + m), Math.min(this.H() - 1, by + m)];
};

function interp(e, rt) {
  const k = e.mvDur > 0 ? Math.min(1, Math.max(0, (rt - e.mvTick) / e.mvDur)) : 1;
  return [e.px + (e.x - e.px) * k, e.py + (e.y - e.py) * k, k];
}
const OFFS = [[0, 0], [-.2, -.14], [.2, .12], [-.18, .16], [.18, -.16]];
// [v2.4] キャラ側の動き：攻撃した側は相手へ踏み込み、受けた側はのけぞって点滅する（マス単位のずれと、点滅中か）
const LUNGE_MS = 200, HIT_MS = 240;
Renderer.prototype.motion = function (id, now) {
  const a = this.anim.get(id); if (!a) return null;
  let dx = 0, dy = 0, blink = false, live = false;
  if (a.l) { const p = (now - a.l.t0) / LUNGE_MS; if (p < 1) { const k = Math.sin(Math.PI * p) * a.l.amp; dx += a.l.dx * k; dy += a.l.dy * k; live = true; } }
  if (a.h) { const p = (now - a.h.t0) / HIT_MS; if (p < 1) { const k = (1 - p) * .14; dx += a.h.dx * k + Math.sin(now * .09) * .03 * (1 - p); dy += a.h.dy * k; blink = Math.floor(p * 6) % 2 === 0; live = true; } }
  if (!live) { this.anim.delete(id); return null; }
  return { dx, dy, blink };
};
Renderer.prototype.kick = function (from, to, fx, fy, tx, ty, now, ranged) {
  let dx = tx - fx, dy = ty - fy; const L = Math.hypot(dx, dy) || 1; dx /= L; dy /= L;
  if (!L || (dx === 0 && dy === 0)) { dx = 0; dy = -1; }
  if (from) { const a = this.anim.get(from) || {}; a.l = { t0: now, dx, dy, amp: ranged ? .1 : .3 }; this.anim.set(from, a); }
  if (to) { const a = this.anim.get(to) || {}; a.h = { t0: now, dx, dy }; this.anim.set(to, a); }
};

Renderer.prototype.draw = function (rt, now) {
  const g = this.g, x = this.ctx, s = this.s; if (!g) return;
  const W = g.W;
  this.frameNo = (this.frameNo || 0) + 1;
  this.syncTerrain();
  const d = this.dpr, k = this.S / s;
  const I = () => x.setTransform(d * k, 0, 0, d * k, -this.camX * d, -this.camY * d);                 // 下絵の合成用
  const O = () => x.setTransform(d * k, 0, 0, d * k, (this.ox * k - this.camX) * d, -this.camY * d);  // セル座標用
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.clearRect(0, 0, this.cv.width, this.cv.height);
  // 見えているチャンクだけ（なければ作る）
  O();
  const CH = this.CH, [vx0, vy0, vx1, vy1] = this.visibleCells(0);
  const cx0 = Math.max(0, (vx0 / CH) | 0), cx1 = (vx1 / CH) | 0, cy0 = Math.max(0, ((vy0 + SKY) / CH) | 0), cy1 = ((vy1 + SKY) / CH) | 0;
  let nVis = 0;
  // 盤面の外（両端の岩盤列・最下段の見せない部分）は切り取る
  x.save(); x.beginPath(); x.rect(s - this.edge, 0, (W - 2) * s + this.edge * 2, (g.H - 1 + SKY) * s + this.edge); x.clip();
  for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) {
    const c = this.chunk(cx, cy, true); if (!c) continue;
    nVis++;
    x.drawImage(c.cv, cx * CH * s, cy * CH * s, c.cols * s, c.rows * s);
  }
  x.restore();
  this.gcChunks(Math.max(12, nVis * 2));
  this.stats.chunks = this.chunks.size;
  // 見えている範囲（マス）。少し広めに
  const [ex0, ey0, ex1, ey1] = this.visibleCells(2);
  const inView = (gx, gy) => gx >= ex0 && gx <= ex1 && gy >= ey0 && gy <= ey1;
  // [tile] 壊した瞬間：ひび割れの壁を一瞬見せてから通路へ
  if (this.fx.cracks.length) {
    const dt = now - (this.prevCrackT || now); this.prevCrackT = now;
    this.fx.cracks = this.fx.cracks.filter(c => (c.life += Math.min(50, dt)) < c.max);
    for (const c of this.fx.cracks) {
      const a = c.life < 110 ? 1 : 1 - (c.life - 110) / (c.max - 110);
      x.globalAlpha = Math.max(0, a);
      x.drawImage(tileSprite(c.rock ? 'rock' : 'crack', c.rock ? 'rock' : 'crack', s * this.ldpr), c.gx * s, (c.gy + SKY) * s, s, s);
    }
    x.globalAlpha = 1;
  } else this.prevCrackT = now;
  this.hits = [];
  // 壊せる場所の光（生まれる壁）
  if (g.status === 'prep' || g.status === 'invasion') {
    if (this.hiCache.ver !== g.gridVersion || g.tick - this.hiCache.tick >= 10 || this.hiCache.tick > g.tick) {
      const list = [];
      for (let y = 1; y < g.H - 1; y++) for (let gx = 1; gx < W - 1; gx++) {
        const i = y * W + gx; if (g.cells[i] !== T.SOIL) continue;
        let adj = false; for (let q = 0; q < 4; q++) { const n = g.cells[(y + C.DY[q]) * W + gx + C.DX[q]]; if (n === T.DUG || n === T.ENTRANCE) adj = true; }
        if (!adj) continue;
        const kd = C.previewVals(g.P, g.iron[i], g.charge[i]);
        if (kd) list.push([gx, y, kd]);
      }
      this.hiCache = { ver: g.gridVersion, tick: g.tick, list };
    }
    const a = .35 + .3 * Math.sin(now * .005);
    x.lineWidth = 2;
    for (const [gx, y, kd] of this.hiCache.list) {
      if (!inView(gx, y)) continue;
      x.strokeStyle = KIND_COLOR[kd]; x.globalAlpha = a;
      x.strokeRect(gx * s + 2, (y + SKY) * s + 2, s - 4, s - 4);
    }
    x.globalAlpha = 1;
  }
  // 養分ビュー（見えている壁だけ）
  if (this.view) {
    const small = s * k < 15;
    for (let y = Math.max(1, ey0); y <= Math.min(g.H - 2, ey1); y++) for (let gx = Math.max(1, ex0); gx <= Math.min(W - 2, ex1); gx++) {
      const i = y * W + gx; if (g.cells[i] !== T.SOIL) continue;
      this.drawInfo(x, gx * s, (y + SKY) * s, s, g.iron[i], g.charge[i], C.previewVals(g.P, g.iron[i], g.charge[i]), small);
    }
  }
  // 宝箱いどうモード：通路を光らせる
  if (this.moveMode) {
    x.fillStyle = `rgba(90,176,255,${.18 + .12 * Math.sin(now * .008)})`;
    for (let y = Math.max(0, ey0); y <= ey1; y++) for (let gx = ex0; gx <= ex1; gx++) if (g.cells[y * W + gx] === T.DUG) x.fillRect(gx * s + 1, (y + SKY) * s + 1, s - 2, s - 2);
    x.strokeStyle = '#8fd0ff'; x.lineWidth = 2;
    const ma = g.master; x.setLineDash([3, 3]); x.strokeRect(ma.homeX * s + 1, (ma.homeY + SKY) * s + 1, s - 2, s - 2); x.setLineDash([]);
  }
  if (this.selCell >= 0) {
    const sx = this.selCell % W, sy = (this.selCell / W) | 0;
    x.strokeStyle = '#fff'; x.lineWidth = 2; x.setLineDash([4, 3]); x.lineDashOffset = -now * .02;
    x.strokeRect(sx * s + 1, (sy + SKY) * s + 1, s - 2, s - 2); x.setLineDash([]);
  }
  // チュートリアル：壊してほしいマス（太い黄色の枠＋はねる矢印）
  if (this.tutCell >= 0) {
    const tx = this.tutCell % W, ty = (this.tutCell / W) | 0, kk = .5 + .5 * Math.sin(now * .008);
    x.strokeStyle = `rgba(255,230,80,${.6 + .4 * kk})`; x.lineWidth = 3 + kk * 2;
    x.strokeRect(tx * s + 1.5, (ty + SKY) * s + 1.5, s - 3, s - 3);
    const ax = (tx + .5) * s, up = ty < 3, ay = up ? (ty + SKY + 1) * s + 2 + kk * s * .25 : (ty + SKY) * s - 2 - kk * s * .25;
    x.save(); x.translate(ax, ay); if (up) x.scale(1, -1);
    x.fillStyle = '#ffe14a'; x.strokeStyle = '#3a2a00'; x.lineWidth = 2;
    x.beginPath(); x.moveTo(0, 0); x.lineTo(-s * .38, -s * .42); x.lineTo(-s * .14, -s * .42); x.lineTo(-s * .14, -s * .85);
    x.lineTo(s * .14, -s * .85); x.lineTo(s * .14, -s * .42); x.lineTo(s * .38, -s * .42); x.closePath(); x.fill(); x.stroke();
    x.restore();
  }
  // 位置の重なり
  const occ = new Map();
  const slot = (cxI) => { const n = occ.get(cxI) || 0; occ.set(cxI, n + 1); return OFFS[Math.min(n, OFFS.length - 1)]; };
  let drawn = 0;
  // [v2.5] サビ電灯のフェロモン（ちらつき光）：床の上でちらちら光る。体力が少ないほど薄い
  if (g.pheros && g.pheros.size) {
    const PH = C.PARAMS.monsters.lamp.pheromone;
    for (const [i, ph] of g.pheros) {
      const px = i % g.W, py = (i / g.W) | 0;
      if (!inView(px, py)) continue;
      const [cx, cy] = this.cellCenter(px, py);
      const a = .25 + .5 * (ph.hp / PH.hp) * (.7 + .3 * Math.sin(now * .012 + i));
      if (drawEco(x, 'phero', cx, cy - s * .05 + Math.sin(now * .004 + i) * s * .05, s * .95, Math.min(1, a + .3))) continue;   // [v2.11]
      const gr = x.createRadialGradient(cx, cy + s * .25, 1, cx, cy + s * .25, s * .55);
      gr.addColorStop(0, `rgba(255,246,150,${a})`); gr.addColorStop(1, 'rgba(255,246,150,0)');
      x.fillStyle = gr; x.beginPath(); x.ellipse(cx, cy + s * .25, s * .55, s * .28, 0, 0, TAU); x.fill();
    }
  }
  // モンスター（画面の外は描かない）
  const SK = g.skillTicks > 0 ? C.PARAMS.founders[g.skillKind] : null, skMon = !!(SK && SK.monAtkMul && SK.monAtkMul > 1);
  for (const m of g.monsters) {
    if (!this.born.has(m.id)) this.born.set(m.id, now);
    if (!inView(m.x, m.y)) continue;
    drawn++;
    const [fx, fy, kk] = interp(m, rt);
    const o = slot(m.y * W + m.x), mo = this.anim.size ? this.motion(m.id, now) : null;
    const [cx, cy] = this.cellCenter(fx + o[0] * .7 + (mo ? mo.dx : 0), fy + o[1] * .7 + (mo ? mo.dy : 0));
    const age = now - this.born.get(m.id);
    let sc = 1;
    if (age < 380) { const p = age / 380; sc = 1 + 2.70158 * Math.pow(p - 1, 3) + 1.70158 * Math.pow(p - 1, 2); sc = Math.max(.05, sc); }
    if (sc !== 1) { x.save(); x.translate(cx, cy); x.scale(sc, sc); x.translate(-cx, -cy); }
    const auraOn = g.skillTicks > 0 && m.state === 'normal' && skMon && (g.skillKind === 'tako' || g.skillKind === 'all') && drawFxFrame(x, 'aura', cx, cy + s * .05, s * 1.3, s * .98, ((now * .0015 + m.id * .29) % 1), 0, .85);
    if (mo && mo.blink) x.globalAlpha = .4;
    drawMonster(x, m.kind, cx, cy, s, m, now, kk);
    x.globalAlpha = 1;
    if (sc !== 1) x.restore();
    this.hits.push({ x: cx + this.ox, y: cy, tg: { id: m.id } });
    if (auraOn) { /* [v2.5] 隊列の気合い（足もと。サビの下に描いた） */ }
    else if (g.skillTicks > 0 && m.state === 'normal' && skMon) { x.strokeStyle = `rgba(255,220,80,${.5 + .4 * Math.sin(now * .02 + m.id)})`; x.lineWidth = 1.5; x.beginPath(); x.arc(cx, cy, s * .42, 0, TAU); x.stroke(); }
    if (m.stun > 0) { x.fillStyle = '#fff'; x.font = `900 ${s * .4}px sans-serif`; x.textAlign = 'center'; x.fillText('★', cx + Math.sin(now * .01) * s * .2, cy - s * .4); }
    if (m.hp < m.maxHp) hpBar(x, cx, cy - s * .5, s * .7, m.hp / m.maxHp);
    // [v2.3] 強化LV（Lv2以上・1マス18px以上のときだけ。全体表示では省略）
    if (s >= 18 && m.state === 'normal' && g.um && g.um[m.kind] && g.um[m.kind].lv > 1) lvTag(x, cx, cy + s * .46, s, g.um[m.kind].lv);
    if (this.sel && this.sel.id === m.id) { x.strokeStyle = '#fff'; x.lineWidth = 2; x.setLineDash([3, 3]); x.beginPath(); x.arc(cx, cy, s * .5, 0, TAU); x.stroke(); x.setLineDash([]); }
  }
  // [v2.1] 初代マイスターのスキルの演出（効果中）
  if (g.skillTicks > 0 && SK) this.drawSkillAura(g, SK, now, inView, interp, rt);
  // 運搬経路（赤い点線）
  const ma = g.master;
  const carrier = ma.grabber ? g.intruders.find(it => it.id === ma.grabber) : null;
  if (carrier) {
    const e = g.ent, dm = C.distMap(g, e.y * W + e.x, 'i');
    let px = carrier.x, py = carrier.y, guard = 0;
    x.strokeStyle = `rgba(255,60,60,${.6 + .3 * Math.sin(now * .015)})`; x.lineWidth = 3; x.setLineDash([5, 5]); x.lineDashOffset = now * .03;
    x.beginPath(); x.moveTo(...this.cellCenter(px, py));
    while (guard++ < 600) {
      const cur = dm[py * W + px]; if (cur <= 0) break;
      let mv = false;
      for (let q = 0; q < 4; q++) { const nx = px + C.DX[q], ny = py + C.DY[q]; if (C.passI(g, nx, ny) && dm[ny * W + nx] === cur - 1) { px = nx; py = ny; mv = true; break; } }
      if (!mv) break;
      x.lineTo(...this.cellCenter(px, py));
    }
    x.stroke(); x.setLineDash([]);
  }
  // 宝箱
  if (ma.state !== 'carried' && ma.state !== 'grabbed') {
    const [fx, fy] = interp(ma, rt);
    const [cx, cy] = this.cellCenter(fx, fy);
    drawChest(x, cx, cy + s * .42, s, ma.state, now, true);
    this.hits.push({ x: cx + this.ox, y: cy, tg: { master: true } });
    if (this.sel && this.sel.master) { x.strokeStyle = '#fff'; x.lineWidth = 2; x.setLineDash([3, 3]); x.strokeRect(cx - s * .55, cy - s * .9, s * 1.1, s * 1.4); x.setLineDash([]); }
    if (this.confirmMaster) {
      // 宝箱の位置の確認中：宝箱のまわりに大きな光の輪
      const r = s * (1.1 + .15 * Math.sin(now * .006));
      x.strokeStyle = 'rgba(120,200,255,.9)'; x.lineWidth = 3; x.beginPath(); x.arc(cx, cy, r, 0, TAU); x.stroke();
      x.strokeStyle = 'rgba(255,255,255,.5)'; x.lineWidth = 1.5; x.beginPath(); x.arc(cx, cy, r * 1.25, 0, TAU); x.stroke();
    }
  }
  // [v2.16] ひよっこの置いた罠（飴）・魔法陣
  for (const it of g.intruders) if (it.traps) for (const tp of it.traps) {
    if (!inView(tp.x, tp.y)) continue;
    const [tx, ty] = this.cellCenter(tp.x, tp.y);
    x.save(); x.globalAlpha = .75;
    if (tp.stun) { x.fillStyle = '#ff7ac0'; x.beginPath(); x.arc(tx, ty + s * .2, s * .16, 0, TAU); x.fill(); x.strokeStyle = '#fff'; x.lineWidth = 2; x.stroke(); }
    else { x.translate(tx, ty); x.scale(1, .5); x.rotate(now * .003); x.strokeStyle = '#8fd0ff'; x.lineWidth = 3; x.beginPath(); x.arc(0, 0, s * 1.2, 0, TAU); x.stroke(); x.beginPath(); for (let k = 0; k <= 5; k++) { const a = k * TAU * 2 / 5; x[k ? 'lineTo' : 'moveTo'](Math.cos(a) * s * 1.1, Math.sin(a) * s * 1.1); } x.stroke(); }
    x.restore();
  }
  // ひよっこ
  for (const it of g.intruders) {
    if (!inView(it.x, it.y)) continue;
    drawn++;
    const [fx, fy] = interp(it, rt);
    const o = slot(it.y * W + it.x), mo = this.anim.size ? this.motion(it.id, now) : null;
    const [cx, cy] = this.cellCenter(fx + o[0] * .5 + (mo ? mo.dx : 0), fy + o[1] * .5 + (mo ? mo.dy : 0));
    let bob = 0;
    if (it.state === 'grab') bob = Math.sin(now * .05) * 1.5;
    if (it.stunT > 0) bob = Math.sin(now * .08) * s * .04;
    if (mo && mo.blink) x.globalAlpha = .4;
    const wk = hasWalk(it), top = wk ? cy + s * .42 - walkH(it, s) * .9 : null;   // [v2.5] 歩き絵：頭の上の高さ
    const carry = it.state === 'carry';
    if (it.chantT > 0) { x.save(); x.globalAlpha = .85; x.translate(cx, cy + s * .3); x.scale(1, .45); x.rotate(now * .002); drawEco(x, 'chant_circle', 0, 0, s * 1.5); x.restore(); }   // [v2.11] 復活の詠唱：足もとの魔法陣
    drawIntruder(x, it, cx + bob, cy, s, now, true, fy !== it.y || fx !== it.x);
    if (it.robe > 0 || it.thornT > 0 || it.charging > 0) { x.save(); x.strokeStyle = it.charging > 0 ? 'rgba(255,230,80,.95)' : it.robe > 0 ? 'rgba(200,240,255,.85)' : 'rgba(255,140,200,.9)'; x.lineWidth = 3; x.setLineDash(it.thornT > 0 ? [4, 4] : []); x.beginPath(); x.arc(cx, cy, s * (.62 + .06 * Math.sin(now * .012)), 0, TAU); x.stroke(); x.restore(); }   // [v2.16] 天衣・トゲ盾・大技のため
    if (it.chantT > 0) drawEco(x, 'chant_pillar', cx, cy - s * .35, s * 1.1, .55 + .25 * Math.sin(now * .01));
    x.globalAlpha = 1;
    // [v2.4] 守りの構え（青い盾の輪）・しびれ（ちらつき光）
    if (it.guardT > 0) { x.strokeStyle = `rgba(120,190,255,${.55 + .3 * Math.sin(now * .012)})`; x.lineWidth = Math.max(2, s * .08); x.beginPath(); x.arc(cx, cy, s * .7, 0, TAU); x.stroke(); }
    if (it.stunT > 0 && !drawFxFrame(x, 'stun', cx, cy - s * .55, s * 1.3, s * .98, (now % 400) / 400, 0, .9)) { x.fillStyle = '#ffe14a'; x.font = `900 ${s * .4}px sans-serif`; x.textAlign = 'center'; x.fillText('⚡', cx, cy - s * .7); }
    // [v2.4] LV（HPの数字の横）と MP（減っていたら青い棒）
    // 歩き絵のときは、頭の上（宝箱を運ぶときは宝箱の上）に HP・LV
    const hy = wk ? (carry ? top - s * .62 : top - s * .12) : cy - s * (it.isBoss ? 1.02 : .78);
    if (s >= 14) lvTag(x, cx + s * (it.isBoss ? .85 : .66), hy - s * .02, s * .9, it.lv || 1);
    if (it.maxMp > 0 && it.mp < it.maxMp) hpBar(x, cx, wk ? cy + s * .58 : cy + s * (it.isBoss ? .82 : .66), s * .7, it.mp / it.maxMp, '#5ab0ff', true);
    this.hits.push({ x: cx + this.ox, y: cy, tg: { id: it.id } });
    if (carry) drawChest(x, cx, wk ? top + s * .12 : cy - s * .38, s * (wk ? .72 : .8), 'carried', now);   // [v2.1] 宝箱を頭の上に持ち上げて運ぶ
    hpNum(x, cx, hy, s, it.hp, it.maxHp);   // ひよっこのHPは数字で表示
    if (it.state === 'grab' || it.state === 'carry') {
      x.fillStyle = '#ff3a3a'; x.font = `900 ${s * .8}px sans-serif`; x.textAlign = 'center'; x.textBaseline = 'alphabetic';
      x.strokeStyle = '#fff'; x.lineWidth = 3; x.strokeText('!', cx + s * .55, cy - s * .55); x.fillText('!', cx + s * .55, cy - s * .55);
    } else if (it.state === 'retreat') {
      x.fillStyle = '#9fd8ff'; x.font = `800 ${s * .4}px sans-serif`; x.textAlign = 'center'; x.fillText('…', cx, cy - s * .85);
    } else if (it.state === 'chase') {
      x.fillStyle = it.callT > 0 && !it.saw ? '#ffb14a' : '#ffdf4a'; x.font = `900 ${s * .42}px sans-serif`; x.textAlign = 'center'; x.fillText('!?', cx - s * .55, cy - s * .55);
    }
    // [r2] 疲れ：汗のしずく（攻撃が下がっている）
    const fm = C.fatigueMul(g, it);
    if (fm < .9 && it.state !== 'carry') {
      const kq = (1 - fm) / (1 - C.PARAMS.intruderCommon.fatigue.minMul), dy = (now * .02) % (s * .3);
      x.globalAlpha = .55 + .45 * kq; x.fillStyle = '#8fd8ff';
      const sx = cx + s * .5, sy = cy - s * .35 + dy;
      x.beginPath(); x.moveTo(sx, sy - s * .16); x.quadraticCurveTo(sx + s * .1, sy, sx, sy + s * .06); x.quadraticCurveTo(sx - s * .1, sy, sx, sy - s * .16); x.fill();
      x.globalAlpha = 1;
    }
    if (this.sel && this.sel.id === it.id) { x.strokeStyle = '#fff'; x.lineWidth = 2; x.setLineDash([3, 3]); x.beginPath(); x.arc(cx, cy, s * .75, 0, TAU); x.stroke(); x.setLineDash([]); }
  }
  this.stats.drawn = drawn;
  this.drawFx(now);
};

// ---------------------------------------------------------------- [v2] ミニマップ
// 1マス1px の全体図（通路が変わったとき・養分が変わったときに作り直す）に、見ている範囲の枠と、ひよっこ・宝箱の点を重ねる
const MINI_COL = { 0: [16, 22, 52], 1: [210, 170, 90], 2: [26, 22, 20], 3: [92, 64, 40], 4: [110, 114, 120], 5: [16, 11, 8] };
Renderer.prototype.minimapImage = function () {
  const g = this.g; if (!g) return null;
  if (this.mini && !this.miniDirty && this.miniVer === g.gridVersion) return this.mini;
  if (!this.mini || this.mini.width !== g.W) { this.mini = document.createElement('canvas'); this.mini.width = g.W; this.mini.height = g.H + SKY; }
  const x = this.mini.getContext('2d'), id = x.createImageData(g.W, g.H + SKY), a = id.data;
  const put = (j, c) => { a[j * 4] = c[0]; a[j * 4 + 1] = c[1]; a[j * 4 + 2] = c[2]; a[j * 4 + 3] = 255; };
  for (let j = 0; j < g.W * SKY; j++) put(j, MINI_COL[0]);
  for (let i = 0; i < g.N; i++) {
    const t = g.cells[i], j = i + g.W * SKY;
    if (t === T.SOIL) {
      const kd = C.previewVals(g.P, g.iron[i], g.charge[i]);
      if (!kd) { const y = (i / g.W) | 0, dk = 1 - .35 * y / g.H; put(j, [92 * dk, 64 * dk, 40 * dk]); }
      else put(j, g.P.monsters[kd].line === 'iron' ? (g.P.monsters[kd].tier >= 2 ? [255, 170, 70] : [176, 110, 50]) : (g.P.monsters[kd].tier >= 2 ? [110, 220, 255] : [70, 130, 160]));
    } else put(j, MINI_COL[t]);
  }
  x.putImageData(id, 0, 0);
  this.miniDirty = false; this.miniVer = g.gridVersion;
  return this.mini;
};
// ミニマップを ctx（w×h の CSS px）に描く。戻り値：盤面→ミニマップの変換 { k, ox, oy }（タップ位置からマスを求めるのに使う）
Renderer.prototype.drawMinimap = function (ctx, w, h, dpr, now) {
  const g = this.g; if (!g) return null;
  const im = this.minimapImage();
  const k = Math.min(w / g.W, h / (g.H + SKY)), ow = g.W * k, oh = (g.H + SKY) * k, ox = (w - ow) / 2, oy = (h - oh) / 2;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(im, ox, oy, ow, oh);
  ctx.imageSmoothingEnabled = true;
  const P = (cx, cy) => [ox + (cx + .5) * k, oy + (cy + SKY + .5) * k];
  //サビ（小さな点）
  ctx.fillStyle = 'rgba(255,225,120,.85)';
  for (const m of g.monsters) { const [px, py] = P(m.x, m.y); ctx.fillRect(px - .8, py - .8, 1.6, 1.6); }
  // 見ている範囲
  const [vx0, vy0] = this.toCell(0, 0), [vx1, vy1] = this.toCell(this.vw, this.vh);
  const rx = ox + Math.max(0, vx0) * k, ry = oy + Math.max(0, vy0 + SKY) * k;
  const rw = (Math.min(g.W - 1, vx1) - Math.max(0, vx0) + 1) * k, rh = (Math.min(g.H - 1, vy1) - Math.max(-SKY, vy0) + 1) * k;
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.strokeRect(rx, ry, rw, rh);
  // 宝箱（青＋白ふち、確認中は点滅を大きく）
  const ma = g.master, [mx, my] = P(ma.x, ma.y), pr = 3.2 + (this.confirmMaster ? 1.5 * Math.abs(Math.sin(now * .006)) : 0);
  ctx.fillStyle = '#4ab0ff'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(mx, my, pr, 0, TAU); ctx.fill(); ctx.stroke();
  // ひよっこ（赤、ボスは大きく金ふち）
  for (const it of g.intruders) {
    const [px, py] = P(it.x, it.y);
    ctx.fillStyle = it.state === 'carry' || it.state === 'grab' ? '#ff2020' : '#ff5a4a';
    ctx.beginPath(); ctx.arc(px, py, it.isBoss ? 3.6 : 2.4, 0, TAU); ctx.fill();
    if (it.isBoss) { ctx.strokeStyle = '#ffd24a'; ctx.lineWidth = 1.2; ctx.stroke(); }
    // [v2.1] シャドーの打音検査中：ひよっこの場所を水色の輪で目立たせる
    if (g.skillTicks > 0 && g.skillKind === 'shadow') { ctx.strokeStyle = 'rgba(140,230,255,' + (.6 + .4 * Math.sin(now * .01)) + ')'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(px, py, 5.5, 0, TAU); ctx.stroke(); }
  }
  // 入口
  const [ex, ey] = P(g.ent.x, g.ent.y); ctx.fillStyle = '#ffd98a'; ctx.fillRect(ex - 1.5, ey - 1.5, 3, 3);
  return { k, ox, oy };
};

// ---------------------------------------------------------------- エフェクト
Renderer.prototype.ev = function (e, now) {
  const s = this.s, F = this.fx;
  const P = (gx, gy) => this.cellCenter(gx, gy);
  const R = Math.random;   // 見た目だけ（ロジックには使わない）
  if (F.parts.length > 260) F.parts.splice(0, 60);
  if (F.texts.length > 60) F.texts.splice(0, 20);
  switch (e.type) {
    case 'dig': {
      const [cx, cy] = P(e.x, e.y);
      if (TILE.ok) { F.cracks = F.cracks.filter(c => c.gx !== e.x || c.gy !== e.y); F.cracks.push({ gx: e.x, gy: e.y, rock: !!e.rock, life: 0, max: 300 }); }
      for (let i = 0; i < 12; i++) F.parts.push({ x: cx + (R() - .5) * s * .6, y: cy + (R() - .5) * s * .6, vx: (R() - .5) * 3, vy: -R() * 3 - 1, life: 0, max: 500 + R() * 300, size: 2 + R() * 3, color: e.rock ? '#9a9ea4' : (R() < .5 ? '#7a5534' : '#4e3522'), shape: 'sq', grav: .15 });
      break;
    }
    case 'spawn': case 'birth': case 'evolve': {
      const [cx, cy] = P(e.x, e.y);
      this.born.set(e.id, now);
      if (e.type !== 'evolve' && fxImg('spawn')) F.sprites.push({ name: 'spawn', x: cx, y: cy, w: s * 1.5, h: s * 1.12, rot: 0, life: 0, max: 380 });   // [v2.5] サビ誕生の「ぽん」
      for (let i = 0; i < 8; i++) { const a = i / 8 * TAU; F.parts.push({ x: cx, y: cy, vx: Math.cos(a) * 2, vy: Math.sin(a) * 2, life: 0, max: 450, size: 3, color: KIND_COLOR[e.kind] || '#fff', shape: 'star', grav: 0 }); }
      if (e.type === 'evolve') { F.rings.push({ x: cx, y: cy, r0: s * .2, r1: s * 1.2, color: '#ffe14a', life: 0, max: 600, w: 3 }); F.texts.push({ x: cx, y: cy - s * .5, text: e.adult ? '成虫に！' : 'しんか！', color: '#ffe14a', life: 0, max: 1000, size: s * .5 }); }
      break;
    }
    case 'attack': {
      const [cx, cy] = P(e.x, e.y);
      const toIntr = this.g && this.g.intruders.some(it => it.id === e.to);
      if (e.miss) {   // [v2.7] サビ電灯のはずれ弾
        F.texts.push({ x: cx, y: cy - s * .3, text: 'はずれ', color: '#cfd8ff', life: 0, max: 600, size: s * .38 });
        if (fxImg('impact') && e.fx != null) { const [ax, ay] = P(e.fx, e.fy), L = Math.hypot(cx - ax, cy - ay) || s;
          F.sprites.push({ name: 'bolt', x: (ax + cx) / 2, y: (ay + cy) / 2, w: L * 1.15 + s * .5, h: s * .9, rot: Math.atan2(cy - ay, cx - ax), life: 0, max: 320 }); }
        break;
      }
      if (e.dodge) { F.texts.push({ x: cx, y: cy - s * .3, text: 'ミス', color: '#cfd8ff', life: 0, max: 700, size: s * .42 }); break; }
      F.texts.push({ x: cx + (R() - .5) * s * .4, y: cy - s * .3, text: String(e.dmg), color: toIntr ? '#ffe45a' : '#ff8a8a', life: 0, max: 750, size: s * (toIntr ? .55 : .45) });
      // [v2.4] 踏み込み・のけぞり（やけど・雷・ドローン・トゲは動きなし）
      if (e.fx != null && !e.burn && !e.thorns && !e.thunder && !e.drone) {
        const far = Math.abs(e.fx - e.x) + Math.abs(e.fy - e.y) > 1;
        this.kick(e.spin || e.skill ? 0 : e.from, e.to, e.fx, e.fy, e.x, e.y, now, far || e.kind === 'lamp' || !!e.magic);
      }
      // [v2.4] エフェクト画像（読めていれば）：サビ→ひよっこ、ひよっこ→サビ
      if (fxImg('impact') && !e.burn && !e.thunder && !e.drone && !e.spin) {
        const sp = (name, w, h, extra) => F.sprites.push(Object.assign({ name, x: cx, y: cy, w: s * w, h: s * h, rot: 0, life: 0, max: 300 }, extra || {}));
        if (toIntr) {
          if (e.kind === 'lamp' && e.fx != null) {
            const [ax, ay] = P(e.fx, e.fy), L = Math.hypot(cx - ax, cy - ay) || s;
            sp('bolt', 0, 0, { x: (ax + cx) / 2, y: (ay + cy) / 2, w: L * 1.15 + s * .5, h: s * .9, rot: Math.atan2(cy - ay, cx - ax), max: 320 });
            sp('impact', .9, .68, { y: cy - s * .05, max: 260 });
          } else if (e.kind === 'tokage') sp('slash', 1.25, .94, { rot: R() < .5 ? 0 : Math.PI * .5, max: 260 });
          else if (e.kind === 'hibana') sp('drain', 1.1, .82, { max: 320 });
          else sp('impact', (e.kind === 'golem' || e.kind === 'raizel') ? 1.5 : 1.0, (e.kind === 'golem' || e.kind === 'raizel') ? 1.12 : .75, { max: 280 });
          break;
        }
        if (e.thorns || e.chain) { sp('impact', .7, .52, { max: 220 }); break; }
        if (e.cls === 'warrior' || (e.cls === 'boss' && !e.magic)) sp('slash', 1.2, .9, { rot: (R() - .5) * 1.2, max: 260 });
        else if (!e.magic) sp('impact', .85, .64, { max: 260 });
        else sp('impact', .6, .45, { max: 200, a: .7 });
        break;
      }
      if (e.kind === 'lamp' && e.fx != null) {
        // [pr] 落雷：電灯から相手の頭上へ、上から落ちる稲妻＋足元の光
        const [ax, ay] = P(e.fx, e.fy);
        F.bolts.push({ x1: ax, y1: ay - s * .1, x2: cx, y2: cy - s * .55, life: 0, max: 140, color: '#fff36a' });
        F.bolts.push({ x1: cx, y1: cy - s * .55, x2: cx, y2: cy + s * .2, life: 0, max: 160, color: '#ffe14a' });
        F.rings.push({ x: cx, y: cy + s * .2, r0: s * .1, r1: s * .45, color: '#ffe14a', life: 0, max: 260, w: 2 });
      }
      else if (!e.magic && !e.burn && !e.thunder && !e.drone) F.parts.push({ x: cx, y: cy, vx: 0, vy: 0, life: 0, max: 200, size: s * .5, color: '#fff', shape: 'slash', rot: R() * 3, grav: 0 });
      if (e.burn) F.parts.push({ x: cx, y: cy, vx: 0, vy: -1, life: 0, max: 400, size: 4, color: '#ff7a2a', shape: 'circ', grav: -.02 });
      break;
    }
    case 'magic': { const [cx, cy] = P(e.x, e.y); F.rings.push({ x: cx, y: cy, r0: s * .2, r1: s * (e.r + .5), color: '#b07aff', life: 0, max: 450, w: 4 }); break; }
    case 'beam': { const [ax, ay] = P(e.x, e.y), [bx, by] = P(e.tx, e.ty); F.beams.push({ x1: ax, y1: ay, x2: bx + (bx - ax) * 1.5, y2: by + (by - ay) * 1.5, life: 0, max: 250, color: '#c48aff' }); break; }
    case 'aoe': { const [cx, cy] = P(e.x, e.y); F.rings.push({ x: cx, y: cy, r0: s * .3, r1: s * 1.5, color: '#5ad0ff', life: 0, max: 500, w: 3 }); break; }
    case 'thunder': {
      const [cx, cy] = P(e.x, e.y);
      F.rings.push({ x: cx, y: cy, r0: s * .5, r1: s * (e.r + .5), color: '#ffe14a', life: 0, max: 600, w: 5 });
      for (let i = 0; i < 6; i++) { const a = R() * TAU, r = s * (1 + R() * e.r); F.bolts.push({ x1: cx + Math.cos(a) * r, y1: cy - s * 3, x2: cx + Math.cos(a) * r, y2: cy + Math.sin(a) * r, life: 0, max: 220, color: '#fff36a' }); }
      break;
    }
    case 'drone': { const [ax, ay] = P(e.fx, e.fy), [bx, by] = P(e.x, e.y); F.beams.push({ x1: ax, y1: ay - s, x2: bx, y2: by, life: 0, max: 300, color: '#ff6a3a' }); F.rings.push({ x: bx, y: by, r0: 2, r1: s * .9, color: '#ff8a3a', life: 0, max: 400, w: 4 }); break; }
    case 'heal': {
      const [cx, cy] = P(e.x, e.y);
      if (fxImg('heal')) F.sprites.push({ name: 'heal', x: cx, y: cy - s * .1, w: s * 1.3, h: s * .98, rot: 0, life: 0, max: 520 });
      for (let i = 0; i < 3; i++) F.parts.push({ x: cx + (R() - .5) * s * .6, y: cy, vx: 0, vy: -.7 - R() * .5, life: 0, max: 700, size: s * .2, color: '#5eea7a', shape: 'plus', grav: 0 });
      if (e.amt) F.texts.push({ x: cx, y: cy - s * .5, text: '+' + e.amt, color: '#7dff9a', life: 0, max: 700, size: s * .4 });
      break;
    }
    case 'death': {
      const [cx, cy] = P(e.x, e.y);
      if (e.cause === 'eaten') { F.texts.push({ x: cx, y: cy - s * .2, text: 'パクッ', color: '#fff', life: 0, max: 600, size: s * .38 }); break; }
      for (let i = 0; i < 7; i++) F.parts.push({ x: cx, y: cy, vx: (R() - .5) * 4, vy: -R() * 3 - 1, life: 0, max: 700, size: s * .14, color: i % 2 ? '#c9d2de' : '#7ad8ff', shape: i % 2 ? 'screw' : 'spring', rot: R() * 6, vr: (R() - .5) * .4, grav: .15 });
      break;
    }
    case 'knockout': {
      const [cx, cy] = P(e.x, e.y);
      const cls = C.PARAMS.chars[e.cid].cls;
      F.ghosts.push({ cid: e.cid, cls, x: cx, y: cy, life: 0, max: 1200, isBoss: e.boss });
      F.texts.push({ x: cx, y: cy - s * .9, text: '+' + e.reward, color: '#ffe08a', life: 0, max: 1100, size: s * .5 });
      break;
    }
    case 'grab': { const [cx, cy] = P(e.x, e.y); F.rings.push({ x: cx, y: cy, r0: s * .3, r1: s * 1.6, color: '#ff3a3a', life: 0, max: 600, w: 4 }); break; }
    case 'drop': { const [cx, cy] = P(e.x, e.y); F.texts.push({ x: cx, y: cy - s, text: '取りもどした！', color: '#8fe0ff', life: 0, max: 1400, size: s * .5 }); break; }
    case 'tired': { const [cx, cy] = P(e.x, e.y); F.texts.push({ x: cx, y: cy - s * .8, text: 'やる気切れ…', color: '#9fd8ff', life: 0, max: 1200, size: s * .38 }); break; }
    case 'call': { const [cx, cy] = P(e.x, e.y); F.texts.push({ x: cx, y: cy - s, text: '宝箱を見つけたぞー！', color: '#ffdf4a', life: 0, max: 1600, size: s * .45 });
      F.rings.push({ x: cx, y: cy, r0: s * .5, r1: s * Math.min(6, (e.r || 6) * .6), color: '#ffdf4a', life: 0, max: 900, w: 3 });
      if (this.g && e.told) for (const id of e.told) { const o = this.g.intruders.find(i => i.id === id); if (o) { const [ox, oy] = P(o.x, o.y); F.texts.push({ x: ox, y: oy - s * .9, text: 'わかった！', color: '#ffb14a', life: 0, max: 1200, size: s * .36 }); } }
      break; }
    case 'vein': { const [cx, cy] = P(e.x, e.y); const col = e.line === 'iron' ? '#ffb35a' : e.line === 'charge' ? '#8fe6ff' : '#d08aff';
      F.rings.push({ x: cx, y: cy, r0: s * .2, r1: s * 1.4, color: col, life: 0, max: 1200, w: 3 });
      const lo = this.cellCenter(3, e.y)[0], hi = this.cellCenter(this.W() - 4, e.y)[0];
      F.texts.push({ x: Math.max(lo, Math.min(hi, cx)), y: cy - s * .6, text: '新しい鉱脈！', color: col, life: 0, max: 1800, size: s * .42 }); break; }
    case 'refill': { const [cx, cy] = P(e.x, e.y); for (let i = 0; i < 6; i++) F.parts.push({ x: cx + (R() - .5) * s * .8, y: cy - s * .6, vx: 0, vy: 1 + R(), life: 0, max: 500, size: 2 + R() * 2, color: '#7a5534', shape: 'sq', grav: .1 }); break; }
    case 'undo': { const [cx, cy] = P(e.x, e.y); F.rings.push({ x: cx, y: cy, r0: s * .9, r1: s * .2, color: '#bfe0ff', life: 0, max: 400, w: 3 }); F.texts.push({ x: cx, y: cy - s * .5, text: 'もどした', color: '#bfe0ff', life: 0, max: 900, size: s * .4 }); break; }
    case 'egg': case 'pupa': { const [cx, cy] = P(e.x, e.y); F.rings.push({ x: cx, y: cy, r0: 2, r1: s * .6, color: '#fff', life: 0, max: 350, w: 2 }); break; }
    case 'skill': {
      // [v2.1] ソウルの青い鬼火：当たったひよっこに青い炎
      // [v2.5] S6 始原の陣：見ている範囲のまん中に大きく
      if (e.founder === 'all' && fxImg('jin')) {
        const [vx, vy] = this.toCell(this.vw / 2, this.vh / 2), [jx, jy] = P(vx, vy), jw = Math.min(this.vw * 1.1, this.vh * 1.4);
        F.sprites.push({ name: 'jin', x: jx, y: jy, w: jw, h: jw * .75, rot: 0, life: 0, max: 1600 });
      }
      for (const h of (e.hits || [])) {
        const [cx, cy] = P(h.x, h.y);
        F.flames.push({ x: cx, y: cy, life: 0, max: 1100 });
        F.rings.push({ x: cx, y: cy, r0: s * .2, r1: s * 1.3, color: '#5aa8ff', life: 0, max: 700, w: 4 });
      }
      break;
    }
    // [v2.4] スキル・新しい能力の演出
    case 'tech': {   // [v2.16] ひよっこの技（塔2の技）
      const COL = { '連射':'#ffd27a','周回':'#ffd27a','範囲':'#ffb060','設置':'#8fd0ff','連鎖':'#fff06a','回復':'#7dffa0','貫通':'#ff6a6a','降下':'#ffe9a0','追尾':'#d6b4ff','波動':'#ffa0e0',
        '罠':'#ff7ac0','パワー':'#ff8a50','スピード':'#ffe07a','使い魔':'#c0c0ff','大技':'#fff06a','結界':'#fff6c0','防御':'#c8f0ff','反射':'#ff8ac8','一発':'#ff9a7a',
        '突進':'#9a8aff','ブーメラン':'#a0e0ff','切開':'#a0f0ff','停止':'#7ac8ff','引力':'#c08aff','焼き':'#ff7a3a','鏡写し':'#b0b0ff','軌跡':'#ffb0e0','間合い':'#a0e8ff','投げ':'#80c0ff','陣':'#8fe0ff' };
      const c = COL[e.tt] || '#fff', [ax, ay] = P(e.x, e.y);
      if (e.line && e.cells.length) { const l = e.cells[e.cells.length - 1], [bx, by] = P(l[0], l[1]); F.beams.push({ x1: ax, y1: ay, x2: bx, y2: by, life: 0, max: 360, color: c }); }
      if (e.chain) { let px = ax, py = ay; for (const [cx2, cy2] of e.cells) { const [bx, by] = P(cx2, cy2); F.beams.push({ x1: px, y1: py, x2: bx, y2: by, life: 0, max: 360, color: c }); px = bx; py = by; } }
      for (const [cx2, cy2] of e.cells) { const [bx, by] = P(cx2, cy2);
        if (e.drop) F.parts.push({ x: bx, y: by - s * 1.6, vx: 0, vy: s * .09, life: 0, max: 300, size: 7, color: c, grav: 0 });
        F.rings.push({ x: bx, y: by, r0: s * .1, r1: s * (e.big ? .9 : .45), color: c, life: 0, max: 380, w: 3 }); }
      if (!e.cells.length || e.tt === '範囲' || e.tt === '波動' || e.tt === '周回' || e.tt === '結界' || e.tt === '軌跡') F.rings.push({ x: ax, y: ay, r0: s * .3, r1: s * (e.tt === '軌跡' || e.tt === '波動' ? 2.6 : 1.5), color: c, life: 0, max: 450, w: 5 });
      F.texts.push({ x: ax, y: ay - s * .95, text: e.n + (e.lv > 1 ? ` 技Lv${e.lv}` : '') + '！', color: c, life: 0, max: 900, size: s * .36 }); break; }
    case 'spin': { const [cx, cy] = P(e.x, e.y); if (!fxImg('spin')) { F.rings.push({ x: cx, y: cy, r0: s * .3, r1: s * 1.3, color: '#ffd27a', life: 0, max: 400, w: 5 }); }
      else F.sprites.push({ name: 'spin', x: cx, y: cy, w: s * 2.6, h: s * 1.95, rot: 0, life: 0, max: 420 });
      F.texts.push({ x: cx, y: cy - s * .9, text: '回転斬り！', color: '#ffd27a', life: 0, max: 900, size: s * .38 }); break; }
    case 'bolt': { const [ax, ay] = P(e.x, e.y), [bx, by] = P(e.tx, e.ty), L = Math.hypot(bx - ax, by - ay) || s;
      if (fxImg('bolt')) F.sprites.push({ name: 'bolt', x: (ax + bx) / 2, y: (ay + by) / 2, w: L + s * .8, h: s * 1.1, rot: Math.atan2(by - ay, bx - ax), life: 0, max: 380 });
      else F.beams.push({ x1: ax, y1: ay, x2: bx, y2: by, life: 0, max: 300, color: '#c48aff' });
      F.texts.push({ x: ax, y: ay - s * .9, text: '貫通の雷！', color: '#d6b4ff', life: 0, max: 900, size: s * .38 }); break; }
    case 'drain': { const [cx, cy] = P(e.x, e.y); if (e.amt > 0) F.texts.push({ x: cx + s * .3, y: cy - s * .55, text: 'MP-' + e.amt, color: '#7ac4ff', life: 0, max: 800, size: s * .36 }); break; }
    case 'flicker': {
      const [lx, ly] = P(e.x, e.y); F.rings.push({ x: lx, y: ly, r0: s * .2, r1: s * 1.2, color: '#fff6a0', life: 0, max: 380, w: 4 });
      for (const h of (e.hits || [])) { const [cx, cy] = P(h.x, h.y); if (fxImg('stun')) F.sprites.push({ name: 'stun', x: cx, y: cy, w: s * 1.5, h: s * 1.12, rot: 0, life: 0, max: 450 }); F.texts.push({ x: cx, y: cy - s * .8, text: 'しびれた！', color: '#fff36a', life: 0, max: 900, size: s * .36 }); }
      break; }
    case 'spore': {   // [v2.5] サビの花の胞子：ねらった相手にしびれ
      const [cx, cy] = P(e.x, e.y);
      if (ecoImg('spore')) { F.sprites.push({ name: 'spore', x: cx, y: cy, w: s * .9, h: s * .9, rot: 0, life: 0, max: 300 }); F.sprites.push({ name: 'stunspark', x: cx, y: cy - s * .3, w: s * 1.1, h: s * .95, rot: 0, life: 0, max: 600 }); break; }   // [v2.11]
      if (fxImg('stun')) F.sprites.push({ name: 'stun', x: cx, y: cy, w: s * 1.2, h: s * .9, rot: 0, life: 0, max: 420 });
      for (let i = 0; i < 6; i++) F.parts.push({ x: cx, y: cy, vx: (R() - .5) * 2, vy: (R() - .5) * 2, life: 0, max: 450, size: 3, color: '#ffd65a', grav: 0 });
      break; }
    case 'breath': {   // [v2.14] ライゼル・ラストの雷翼ブレス（横一列をつらぬく）
      const [ax, ay] = P(e.x, e.y), [bx, by] = P(e.tx, e.ty), L = Math.hypot(bx - ax, by - ay) || s;
      if (fxImg('bolt')) F.sprites.push({ name: 'bolt', x: (ax + bx) / 2, y: (ay + by) / 2, w: L + s * .8, h: s * 1.5, rot: Math.atan2(by - ay, bx - ax), life: 0, max: 450 });
      F.beams.push({ x1: ax, y1: ay, x2: bx, y2: by, life: 0, max: 380, color: '#ffe14a' });
      for (let i = 0; i < 10; i++) { const t = R(); F.parts.push({ x: ax + (bx - ax) * t, y: ay + (by - ay) * t, vx: (R() - .5) * 2, vy: (R() - .5) * 2, life: 0, max: 420, size: 4, color: R() < .5 ? '#fff6a0' : '#ffd23a', grav: 0 }); }
      F.texts.push({ x: ax, y: ay - s * 1.0, text: '雷翼ブレス！', color: '#ffe14a', life: 0, max: 900, size: s * .4 }); break; }
    case 'fire': {   // [v2.5] サビゴーレムの火炎（横一列）
      const [ax, ay] = P(e.fx, e.fy), [bx, by] = P(e.x, e.y), n = Math.max(2, Math.round(Math.abs(bx - ax) / (s * .5)));
      for (let i = 1; i <= n; i++) { const t = i / n; F.parts.push({ x: ax + (bx - ax) * t, y: ay + (by - ay) * t, vx: (R() - .5), vy: -R(), life: 0, max: 380, size: 5, color: R() < .5 ? '#ff8a3a' : '#ffd24a', grav: 0 }); }
      if (fxImg('impact')) F.sprites.push({ name: 'impact', x: bx, y: by, w: s * 1.2, h: s * .9, rot: 0, life: 0, max: 400 });
      break; }
    case 'chantbreak': { const [cx, cy] = P(e.x, e.y); if (ecoImg('chant_break')) F.sprites.push({ name: 'chant_break', x: cx, y: cy + s * .2, w: s * 1.4, h: s * 1.4, rot: 0, life: 0, max: 500 }); F.texts.push({ x: cx, y: cy - s * .9, text: '詠唱をとめた！', color: '#9cff8a', life: 0, max: 900, size: s * .34 }); break; }   // [v2.11]
    case 'revive': { if (!e.by) break; const [cx, cy] = P(e.x, e.y); if (ecoImg('revive_burst')) F.sprites.push({ name: 'revive_burst', x: cx, y: cy - s * .2, w: s * 1.8, h: s * 1.8, rot: 0, life: 0, max: 900 }); F.texts.push({ x: cx, y: cy - s, text: '復活！', color: '#ffffff', life: 0, max: 1000, size: s * .38 }); break; }
    case 'bloom': { const [cx, cy] = P(e.x, e.y); F.rings.push({ x: cx, y: cy, r0: s * .2, r1: s * 1.1, color: '#ffd65a', life: 0, max: 500, w: 3 }); F.texts.push({ x: cx, y: cy - s * .9, text: 'サビの花がさいた！', color: '#ffd65a', life: 0, max: 1100, size: s * .34 }); break; }
    case 'guard': { const [cx, cy] = P(e.x, e.y); F.rings.push({ x: cx, y: cy, r0: s * .9, r1: s * .5, color: '#8cc8ff', life: 0, max: 450, w: 4 }); F.texts.push({ x: cx, y: cy - s * .9, text: '守りの構え', color: '#8cc8ff', life: 0, max: 900, size: s * .36 }); break; }
    case 'sense': { const [cx, cy] = P(e.x, e.y); F.rings.push({ x: cx, y: cy, r0: s * .3, r1: s * 2.2, color: '#ffe08a', life: 0, max: 700, w: 3 }); F.texts.push({ x: cx, y: cy - s * .9, text: '気配さがし…', color: '#ffe08a', life: 0, max: 1000, size: s * .36 }); break; }
    case 'grow': { const [cx, cy] = P(e.x, e.y); for (let i = 0; i < 5; i++) F.parts.push({ x: cx, y: cy, vx: (R() - .5) * 2, vy: -1 - R(), life: 0, max: 400, size: 3, color: '#ffb35a', shape: 'star', grav: 0 }); break; }
    case 'upgrade': {   // [v2.5] 盤面のLVアップ（無限の試練の強化のあと）：見えているサビに光
      if (!fxImg('levelup') || !this.g) break;
      let n = 0;
      for (const m of this.g.monsters) { if (m.state !== 'normal' || ++n > 30) continue; const [cx, cy] = P(m.x, m.y); F.sprites.push({ name: 'levelup', x: cx, y: cy - s * .2, w: s * 1.4, h: s * 1.05, rot: 0, life: -n * 30, max: 700 }); }
      break; }
    case 'invert': { const [cx, cy] = P(e.x, e.y); F.rings.push({ x: cx, y: cy, r0: s * .3, r1: s * (e.r + .5), color: '#ffffff', life: 0, max: 600, w: 6 }); break; }
  }
};
Renderer.prototype.drawFx = function (now) {
  const x = this.ctx, F = this.fx, s = this.s;
  const dt = this.prevT == null ? 16 : Math.min(50, now - this.prevT); this.prevT = now;
  const step = dt / 16.7;
  // パーティクル
  F.parts = F.parts.filter(p => (p.life += dt) < p.max);
  for (const p of F.parts) {
    p.x += p.vx * step; p.y += p.vy * step; p.vy += p.grav * step; if (p.vr) p.rot += p.vr * step;
    const a = 1 - p.life / p.max;
    x.globalAlpha = Math.max(0, a);
    x.fillStyle = p.color; x.strokeStyle = p.color;
    if (p.shape === 'sq') x.fillRect(p.x, p.y, p.size, p.size);
    else if (p.shape === 'circ') { x.beginPath(); x.arc(p.x, p.y, p.size, 0, TAU); x.fill(); }
    else if (p.shape === 'star') { x.save(); x.translate(p.x, p.y); drawMarkStar(x, p.size * 1.4); x.restore(); }
    else if (p.shape === 'plus') { x.fillRect(p.x - p.size / 2, p.y - p.size / 6, p.size, p.size / 3); x.fillRect(p.x - p.size / 6, p.y - p.size / 2, p.size / 3, p.size); }
    else if (p.shape === 'slash') { x.lineWidth = 3; x.lineCap = 'round'; x.beginPath(); const k = p.life / p.max; x.moveTo(p.x - p.size * .5, p.y - p.size * .5); x.lineTo(p.x - p.size * .5 + p.size * Math.min(1, k * 3), p.y - p.size * .5 + p.size * Math.min(1, k * 3)); x.stroke(); }
    else if (p.shape === 'screw') { x.save(); x.translate(p.x, p.y); x.rotate(p.rot); x.fillRect(-p.size * .2, -p.size, p.size * .4, p.size * 2); x.fillRect(-p.size * .6, -p.size, p.size * 1.2, p.size * .4); x.restore(); }
    else if (p.shape === 'spring') { x.save(); x.translate(p.x, p.y); x.rotate(p.rot); x.lineWidth = 1.5; x.beginPath(); for (let k = 0; k <= 4; k++) x.lineTo((k % 2 ? 1 : -1) * p.size * .6, -p.size + k * p.size * .5); x.stroke(); x.restore(); }
  }
  x.globalAlpha = 1;
  // リング
  F.rings = F.rings.filter(r => (r.life += dt) < r.max);
  for (const r of F.rings) {
    const k = r.life / r.max;
    x.globalAlpha = 1 - k; x.strokeStyle = r.color; x.lineWidth = r.w;
    x.beginPath(); x.arc(r.x, r.y, r.r0 + (r.r1 - r.r0) * Math.sqrt(k), 0, TAU); x.stroke();
  }
  x.globalAlpha = 1;
  // 稲妻
  F.bolts = F.bolts.filter(b => (b.life += dt) < b.max);
  for (const b of F.bolts) {
    x.strokeStyle = b.color; x.lineWidth = 2.5; x.beginPath(); x.moveTo(b.x1, b.y1);
    const n = 6;
    for (let i = 1; i < n; i++) { const k = i / n; x.lineTo(b.x1 + (b.x2 - b.x1) * k + (Math.random() - .5) * s * .35, b.y1 + (b.y2 - b.y1) * k + (Math.random() - .5) * s * .35); }
    x.lineTo(b.x2, b.y2); x.stroke();
  }
  F.beams = F.beams.filter(b => (b.life += dt) < b.max);
  for (const b of F.beams) { x.globalAlpha = 1 - b.life / b.max; x.strokeStyle = b.color; x.lineWidth = 5; x.lineCap = 'round'; x.beginPath(); x.moveTo(b.x1, b.y1); x.lineTo(b.x2, b.y2); x.stroke(); x.strokeStyle = '#fff'; x.lineWidth = 2; x.stroke(); }
  x.globalAlpha = 1;
  // [v2.4] エフェクト画像（4コマ）
  F.sprites = F.sprites.filter(p => (p.life += dt) < p.max);
  for (const p of F.sprites) if (p.life >= 0) drawFxFrame(x, p.name, p.x, p.y, p.w, p.h, p.life / p.max, p.rot, p.a);
  // 目を回して帰っていくひよっこ
  F.ghosts = F.ghosts.filter(g => (g.life += dt) < g.max);
  for (const gh of F.ghosts) {
    const k = gh.life / gh.max;
    x.save(); x.globalAlpha = 1 - k;
    x.translate(gh.x, gh.y - k * s * .8); x.rotate(Math.sin(k * 20) * .25);
    drawIntruder(x, { cid: gh.cid, cls: gh.cls, isBoss: gh.isBoss }, 0, 0, s, now, false);
    if (fxImg('dizzy')) { x.rotate(-Math.sin(k * 20) * .25); drawFxFrame(x, 'dizzy', 0, -s * (gh.isBoss ? .95 : .7), s * 1.5, s * 1.12, (gh.life % 480) / 480, 0, 1 - k * .5); x.restore(); continue; }
    x.fillStyle = '#fff'; x.strokeStyle = '#333'; x.lineWidth = 3; x.font = `900 ${s * .55}px sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.rotate(k * 12);
    x.strokeText('@', 0, -s * .1); x.fillText('@', 0, -s * .1);
    x.restore();
  }
  // [v2.1] 青い鬼火
  F.flames = F.flames.filter(f => (f.life += dt) < f.max);
  for (const f of F.flames) { const k = f.life / f.max; if (!drawFxFrame(x, 'onibi', f.x, f.y - k * s * .5, s * 1.5, s * 1.12, (f.life % 400) / 400, 0, 1 - k * k)) drawOnibi(x, f.x, f.y - k * s * .6, s * (.7 - k * .2), 1 - k, now); }   // [v2.5] 鬼火の画像
  // 文字
  F.texts = F.texts.filter(t => (t.life += dt) < t.max);
  x.textAlign = 'center'; x.textBaseline = 'middle';
  for (const t of F.texts) {
    const k = t.life / t.max;
    const yy = t.y - k * s * .9;
    x.globalAlpha = k < .7 ? 1 : 1 - (k - .7) / .3;
    x.font = `900 ${t.size}px sans-serif`;
    x.lineWidth = 3; x.strokeStyle = 'rgba(0,0,0,.85)'; x.strokeText(t.text, t.x, yy);
    x.fillStyle = t.color; x.fillText(t.text, t.x, yy);
  }
  x.globalAlpha = 1;
};
// 青い鬼火（ソウル）
function drawOnibi(x, cx, cy, r, a, t) {
  x.save(); x.globalAlpha = Math.max(0, a);
  const gr = x.createRadialGradient(cx, cy, 1, cx, cy, r);
  gr.addColorStop(0, 'rgba(220,240,255,1)'); gr.addColorStop(.4, 'rgba(90,168,255,.9)'); gr.addColorStop(1, 'rgba(40,80,255,0)');
  x.fillStyle = gr;
  x.beginPath(); x.moveTo(cx, cy - r * 1.4 - Math.sin(t * .02) * r * .2);
  x.quadraticCurveTo(cx + r * .9, cy - r * .2, cx + r * .55, cy + r * .5); x.quadraticCurveTo(cx, cy + r * .9, cx - r * .55, cy + r * .5);
  x.quadraticCurveTo(cx - r * .9, cy - r * .2, cx, cy - r * 1.4 - Math.sin(t * .02) * r * .2); x.fill();
  x.restore();
}
// 光の蝶（フェアリー）
function drawButterfly(x, cx, cy, r, t, ph) {
  const f = Math.abs(Math.sin(t * .012 + ph));
  x.save(); x.translate(cx, cy);
  x.fillStyle = 'rgba(120,200,255,.85)'; x.shadowColor = '#bfe6ff'; x.shadowBlur = 6;
  for (const sg of [-1, 1]) { x.beginPath(); x.ellipse(sg * r * .5 * (.4 + .6 * f), -r * .15, r * .5 * (.4 + .6 * f), r * .45, 0, 0, TAU); x.fill(); x.beginPath(); x.ellipse(sg * r * .35 * (.4 + .6 * f), r * .3, r * .3 * (.4 + .6 * f), r * .28, 0, 0, TAU); x.fill(); }
  x.fillStyle = '#fff'; x.fillRect(-r * .05, -r * .4, r * .1, r * .8);
  x.restore();
}
// [v2.1] スキル効果中の演出：クーラ＝ひよっこの足もとに切削液の水たまり／シャドー＝ひよっこの位置と宝箱までの道／フェアリー＝光の蝶／5人＝全部少しずつ
Renderer.prototype.drawSkillAura = function (g, SK, now, inView, interp, rt) {
  const x = this.ctx, s = this.s, W = g.W, ma = g.master;
  if (SK.slowMul) {
    for (const it of g.intruders) {
      if (!inView(it.x, it.y)) continue;
      const [fx, fy] = interp(it, rt), [cx, cy] = this.cellCenter(fx, fy), yy = cy + s * .38;
      // [v2.5] 切削液の水たまりの画像：はじめに1コマ目→効果が続く間は2〜3コマ目をくり返す→終わりぎわに4コマ目
      const el = (SK.ticks || 200) - g.skillTicks, pf = el < 4 ? 0 : g.skillTicks < 8 ? 3 : 1 + (((now / 260) + it.id) | 0) % 2;
      if (drawFxCell(x, 'puddle', cx, yy - s * .05, s * 1.5, s * 1.12, pf, .9)) continue;
      x.fillStyle = 'rgba(170,240,60,.45)'; x.beginPath(); x.ellipse(cx, yy, s * .58, s * .17, 0, 0, TAU); x.fill();
      const k = (now * .002 + it.id * .3) % 1;
      x.strokeStyle = `rgba(220,255,140,${.8 * (1 - k)})`; x.lineWidth = 1.5; x.beginPath(); x.ellipse(cx, yy, s * .58 * k + 2, s * .17 * k + 1, 0, 0, TAU); x.stroke();
    }
  }
  if (SK.foeAtkMul) {
    // 打音検査：ひよっこ全員から宝箱までの道（水色の点線）と、足音の輪
    const dm = C.distMap(g, ma.y * W + ma.x, 'i');
    x.save(); x.strokeStyle = 'rgba(150,235,255,.95)'; x.lineWidth = Math.max(3, s * .16); x.lineCap = 'round'; x.shadowColor = '#5ad8ff'; x.shadowBlur = 8;
    x.setLineDash([s * .3, s * .22]); x.lineDashOffset = -now * .04;
    for (const it of g.intruders) {
      if (it.hp <= 0 || it.gone) continue;
      let px = it.x, py = it.y, guard = 0;
      x.beginPath(); x.moveTo(...this.cellCenter(px, py));
      while (guard++ < 400) {
        const cur = dm[py * W + px]; if (cur <= 0) break;
        let mv = false;
        for (let q = 0; q < 4; q++) { const nx = px + C.DX[q], ny = py + C.DY[q]; if (C.passI(g, nx, ny) && dm[ny * W + nx] === cur - 1) { px = nx; py = ny; mv = true; break; } }
        if (!mv) break;
        x.lineTo(...this.cellCenter(px, py));
      }
      x.stroke();
    }
    x.setLineDash([]); x.shadowBlur = 0;
    for (const it of g.intruders) {
      if (it.hp <= 0 || it.gone) continue;
      const [cx, cy] = this.cellCenter(it.x, it.y);
      if (drawFxFrame(x, 'soundwave', cx, cy, s * 2.2, s * 1.65, ((now * .0012 + it.id * .2) % 1), 0, .9)) continue;   // [v2.5] 打音の波紋の画像
      for (const ph of [0, .5]) { const k = (now * .0012 + it.id * .2 + ph) % 1; x.strokeStyle = `rgba(200,245,255,${1 - k})`; x.lineWidth = 3; x.beginPath(); x.arc(cx, cy, s * (.45 + k * 1.1), 0, TAU); x.stroke(); }
    }
    x.restore();
  }
  if (SK.healEvery || SK.healFull) {
    let n = 0;
    for (const m of g.monsters) {
      if (m.state !== 'normal' || !inView(m.x, m.y) || (m.id % 3 && !SK.healEvery)) continue;
      if (++n > 40) break;
      const [fx, fy] = interp(m, rt), [cx, cy] = this.cellCenter(fx, fy);
      const bx = cx + Math.sin(now * .002 + m.id) * s * .3, by = cy - s * .5 + Math.cos(now * .003 + m.id) * s * .15;
      if (!drawFxFrame(x, 'butterfly', bx, by, s * 1.0, s * .75, ((now * .002 + m.id * .37) % 1), 0, .95)) drawButterfly(x, bx, by, s * .22, now, m.id);   // [v2.5] 光の蝶の画像
    }
  }
};
function drawMarkStar(x, r) { x.beginPath(); for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4, rr = i % 2 ? r * .35 : r; x.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); } x.closePath(); x.fill(); }

root.DigRender = { loadArt, faceImg, faceURL, faceIcon, ui2, ui2URL, walkImg, WALK_IDS, FX2_NAMES, drawFxCell, FX_NAMES, loadFx, fxImg, drawFxFrame, UI_ICONS, loadUiIcons, uiIcon, uiIconURL, uiSprite, SKY, EDGE_K, KIND_COLOR, IMG, FOE, FOE_IDS, TILE, TILE_IDS, loadTiles, soilTile, drawTileSample, loadImages, headIcon, drawMonster, drawMaster, drawChest, chestImgOn, drawIntruder, drawMark, drawGem, badgeShape, Renderer };
})(typeof self !== 'undefined' ? self : this);
