/* ひよっこのくせになまいきだ  ai.js —— 自動プレイAI（DOM非依存、UMD）
 * DigAI.create(name, game, core?) -> ai ;  ai.think(game) を 10tick ごとに呼ぶ
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./core.js'));
  else root.DigAI = factory(root.DigCore);
}(typeof self !== 'undefined' ? self : this, function (C) {
'use strict';
const T = C.T, DX = C.DX, DY = C.DY;
const NAMES = ['none', 'random', 'greedy', 'strategic'];

function diggables(g) {
  const out = [];
  for (let y = 1; y < g.H - 1; y++) for (let x = 1; x < g.W - 1; x++) {
    const c = g.cells[y * g.W + x];
    if (c !== T.SOIL && c !== T.ROCK) continue;
    if (C.canDig(g, x, y).ok) out.push([x, y]);
  }
  return out;
}
function farthestCell(g) {
  const e = g.ent;
  const d = C.distMap(g, e.y * g.W + e.x, 'i');
  let bi = -1, bv = -1;
  for (let i = 0; i < g.N; i++) if (g.cells[i] === T.DUG && d[i] > bv) { bv = d[i]; bi = i; }
  return bi < 0 ? null : [bi % g.W, (bi / g.W) | 0];
}
function playing(g) { return g.status === 'prep' || g.status === 'invasion'; }

function create(name, g) {
  const rng = C.mulberry32((g.seed ^ 0x9e3779b9) >>> 0);
  const ai = { name, rng, think() {} };
  if (name === 'none') return ai;

  if (name === 'random') {
    ai.think = function (g) {
      if (!playing(g)) return;
      const c = diggables(g);
      if (c.length) { const [x, y] = c[Math.floor(rng() * c.length)]; C.dig(g, x, y); }
    };
    return ai;
  }

  if (name === 'greedy') {
    let moved = false;
    ai.think = function (g) {
      if (!playing(g)) return;
      const c = diggables(g);
      let best = null, bv = -1;
      for (const [x, y] of c) {
        const i = y * g.W + x;
        const v = g.cells[i] === T.SOIL ? g.iron[i] + g.charge[i] : -0.5;
        if (v > bv || (v === bv && best && y < best[1])) { bv = v; best = [x, y]; }
      }
      if (best) C.dig(g, best[0], best[1]);
      if (!moved && g.status === 'prep' && g.tick >= g.P.prepTicks - 10) {
        moved = true;
        const f = farthestCell(g); if (f) C.moveMaster(g, f[0], f[1]);
      }
      if (!moved && g.status === 'invasion') {
        moved = true;
        const f = farthestCell(g); if (f) C.moveMaster(g, f[0], f[1]);
      }
    };
    return ai;
  }

  if (name === 'strategic') return strategic(g, rng);
  throw new Error('unknown ai ' + name);
}

const ENV = (typeof process !== 'undefined' && process.env) || {};
const NO_SHORTCUT = ENV.NOSHORT === '1', SHORTCUT_GAP = Number(ENV.SHORTGAP || 4), NO_POCKET = ENV.NOPOCKET === '1', SHORT_PEN = Number(ENV.SHORTPEN || 0), LOOP_PEN = Number(ENV.LOOPPEN || 2);
function strategic(g, rng) {
  // 「上手な人間」の代理。方針：
  //  準備：つづら折り通路（予算の約45%）→ 匠を最奥へ → 生態系を20tickごとに掘る（〜予算の75%）
  //  侵入：余ったほりパワーで生態系を補強し続ける（予備を残す）。種族バランスを見て掘る土を選ぶ。
  //        ボスが来るステージはボス用の予備を多めに残し、ボスの通り道（入口→匠）に湧かせる。
  //        匠がつかまれたら運搬経路の先回りでボルトワーム/サビ電灯等を湧かせ、スキルで総攻撃。
  const P = g.P;
  const start = g.digPower;
  // [v2] キャンペーンの2ステージ目からは通路がすでにあるので、通路にかける割合を下げる
  const carried = !!(g.campaign && g.campaign.stage > 1);
  const tunnelBudget = Math.floor(start * Number(carried ? (ENV.TUNNEL2 || 0.25) : (ENV.TUNNEL || 0.45)));
  const ecoLimit = Math.floor(start * 0.75);
  const stageBoss = !g.endless && g.stageDef.waves.some(w => w.units.some(u => { u = u.id || u; return P.chars[u] && P.chars[u].cls === 'boss'; }));
  const knowsBoss = !g.endless && g.stageDef.waves.some(w => w.units.some(u => { u = u.id || u; return P.chars[u] && P.chars[u].traits && P.chars[u].traits.knowsMaster; }));
  const PRE_BOSS = Number(ENV.PREBOSS || 200);
  const plan = [];
  const e = g.ent;
  // [v2] 大マップ：入口の左右 HALF マスの幅で、つづら折りを下へのばしていく（キャンペーンでは前のステージの続きから）
  const STUB = ENV.STUB || 'mid', OVER = Number(ENV.OVERSHOOT || 2), POCKET_EVERY = Number(ENV.POCKET_EVERY || 4);
  const HALF = Number(ENV.HALF || 11), ROW0 = 6, ROWSTEP = Number(ENV.ROWSTEP || 5);
  const XL = Math.max(2, e.x - HALF), XR = Math.min(g.W - 3, e.x + HALF);
  for (let y = 4; y <= ROW0; y++) plan.push([e.x, y]);
  const rows = [];
  if (ENV.PLAN === 'compact') rows.push(ROW0);
  else for (let y = ROW0; y <= g.H - 4; y += ROWSTEP) rows.push(y);
  let x = e.x, goLeft = true;
  rows.forEach((ry, ri) => {
    if (ri > 0) { for (let y = rows[ri - 1] + 1; y <= ry; y++) plan.push([x, y]); }
    if (STUB === 'corner') for (let k = 1; k <= OVER; k++) if (ry + k < g.H - 1) plan.push([x, ry + k, 'b']);
    const tx = goLeft ? XL : XR, sx = goLeft ? -1 : 1;
    const xs = [];
    while (x !== tx) { x += sx; xs.push(x); }
    const mid = xs[Math.floor(xs.length / 2)];
    xs.forEach((cx, j) => {
      plan.push([cx, ry]);
      if (STUB === 'pockets' && j % POCKET_EVERY === 2 && j < xs.length - 1) plan.push([cx, ry + ((j / POCKET_EVERY) % 2 ? -1 : 1), 'b']);
    });
    if (STUB === 'corner') { const ex = x + sx; if (ex >= 1 && ex <= g.W - 2) plan.push([ex, ry, 'b']); }
    if (STUB === 'mid' && mid != null && ry + 2 < g.H - 1) { plan.push([mid, ry + 1, 'b']); plan.push([mid, ry + 2, 'b']); }
    goLeft = !goLeft;
  });
  const planSet = new Set(plan.map(([px, py]) => py * g.W + px));
  let confirmed = false;
  const CONFIRM_NEAR = Number(ENV.CONFIRM_NEAR || 12);
  let tunnelSpent = 0, tunnelDone = false, placed = false, replaced = false, lastEco = -100, lastInvDig = -100;
  const ai = { name: 'strategic', rng, plan };

  function soilLeft(g) { let n = 0; for (let i = 0; i < g.N; i++) if (g.cells[i] === T.SOIL) n++; return n; }
  // 無限工房：土（＝養分のたまる壁）を残す。土が少ないときは「何も生まれない土」を掘って通路をのばさない
  const LOW_SOIL = Number((typeof process !== 'undefined' && process.env && process.env.LOWSOIL) || 140);
  function lowSoil(g) { return g.endless && soilLeft(g) < LOW_SOIL; }
  function costOf(x, y) { return g.cells[y * g.W + x] === T.ROCK ? C.rockCostOf(P, g.upg) : P.dig.cost.soil; }

  function doTunnel(g) {
    for (const [px, py] of plan) {
      const c = g.cells[py * g.W + px];
      if (c === T.DUG) continue;
      if (c !== T.SOIL && c !== T.ROCK) continue;
      const cost = costOf(px, py);
      if (tunnelSpent + cost > tunnelBudget) break;
      const r = C.dig(g, px, py);
      if (!r.ok) break;
      tunnelSpent += cost;
    }
    tunnelDone = true;
  }
  // [mv] 匠の置き場所：挑戦者は突き当たりまで直進するので、入口からの近さ（BFS）より「歩く道すじで何歩目に見つかるか」が大事。
  //      core.simulateExplore で探索の道すじを下見し、いちばん遅く見つかるマス（＋運び出しの距離）を選ぶ。MASTER=far で旧方式
  const NO_PREDICT = ENV.NOPREDICT === '1', PREDICT = Number(ENV.PREDICT || 30);
  const HIDE_W = Number(ENV.HIDE_W || 0.15), HIDE_CAP = Number(ENV.HIDE_CAP || 60), MIN_DE = Number(ENV.MIN_DE || 0.7), NO_REPLACE = ENV.REPLACE !== '1';   // 準備の最後の置き直しは試したが弱かった（既定OFF、REPLACE=1で有効）
  const MASTER_FAR = ENV.MASTER === 'far' || !(P.intruderCommon.straight && P.intruderCommon.straight.on);
  function hiddenCell(g) {
    const W = g.W, V = P.intruderCommon.vision;
    const de = C.distMap(g, e.y * W + e.x, 'i');
    const paths = [C.simulateExplore(g, 500, 11), C.simulateExplore(g, 500, 23)];
    let best = null, bs = -1;
    const cand = [];
    for (let i = 0; i < g.N; i++) {
      if (g.cells[i] !== T.DUG || de[i] < 0) continue;
      const x = i % W, y = (i / W) | 0;
      if (y < 2) continue;
      let sum = 0;
      for (const path of paths) {
        let t = path.length + 20;
        for (let k = 0; k < path.length; k++) {
          const px = path[k] % W, py = (path[k] / W) | 0;
          if (Math.abs(px - x) + Math.abs(py - y) <= 1 || C.inLine(g, px, py, x, y, V, C.passI)) { t = k; break; }
        }
        sum += t;
      }
      // [v2] 大マップでは「探索の下見で一度も見つからない横穴」が入口の近くにもできるので、見つかるまでの歩数は上限つきで加点し、
      //      入口からの通路の距離（運び出す道のり）を主にする。いちばん遠い所の MIN_DE 割より近い所は選ばない
      const sc = Math.min(HIDE_CAP, sum / paths.length) * HIDE_W + de[i];
      cand.push([sc, x, y, de[i]]);
    }
    let maxDe = 0; for (const c of cand) if (c[3] > maxDe) maxDe = c[3];
    for (const [sc, x, y, d] of cand) if (d >= maxDe * MIN_DE && sc > bs) { bs = sc; best = [x, y]; }
    return best;
  }
  function placeMaster(g) {
    const f = MASTER_FAR ? farthestCell(g) : (hiddenCell(g) || farthestCell(g));
    if (f && (f[0] !== g.master.x || f[1] !== g.master.y)) C.moveMaster(g, f[0], f[1]);
    placed = true;
  }
  // (x,y) から target への BFS 経路上のセル集合
  function pathSet(g, sx, sy, tIdx, maxLen) {
    const set = new Set();
    const d = C.distMap(g, tIdx, 'i');
    let x = sx, y = sy, guard = 0;
    if (d[y * g.W + x] < 0) return set;
    while (guard++ < (maxLen || 400)) {
      set.add(y * g.W + x);
      const cur = d[y * g.W + x]; if (cur <= 0) break;
      let moved = false;
      for (let k = 0; k < 4; k++) {
        const nx = x + DX[k], ny = y + DY[k];
        if (!C.passI(g, nx, ny)) continue;
        if (d[ny * g.W + nx] === cur - 1) { x = nx; y = ny; moved = true; break; }
      }
      if (!moved) break;
    }
    return set;
  }
  function masterPathSet(g) {
    const ma = g.master;
    return pathSet(g, ma.x, ma.y, e.y * g.W + e.x);
  }
  function counts(g) {
    const n = {};
    for (const k of C.KINDS) n[k] = 0;
    for (const m of g.monsters) n[m.evolveTo || m.kind]++;
    return n;
  }
  // 種族の価値：上位種ほど高く、すでに多い種・上限近い種は下げる（バランス）
  // [v2.4] これから来る（と今いる）ひよっこの職業の割合 → 系統の好み（重装が多い→電気系、魔法使い・僧侶→火花小鬼）
  function foeMix(g) {
    const o = { warrior: 0, mage: 0, priest: 0, scout: 0, tank: 0, boss: 0, n: 0 };
    for (const q of g.waveQueue) { const c = P.chars[q.unit].cls; o[c]++; o.n++; }
    for (const it of g.intruders) { o[it.cls]++; o.n++; }
    return o;
  }
  function mixBonus(g, k) {
    const f = foeMix(g); if (!f.n) return 0;
    const tank = f.tank / f.n, caster = (f.mage + f.priest) / f.n;
    let b = 0;
    if (P.monsters[k].line === 'charge') b += 6 * tank;
    if (k === 'hibana') b += 6 * caster;
    if (k === 'lamp') b += 3 * caster;
    return b;
  }
  function kindValue(k, n) {
    const cap = C.capOf(P, k) || 1;
    if (n[k] >= cap) return -100;
    let v = { tokage: 12, golem: 12, raizel: 12, nejimushi: 10, lamp: 9, sabigoro: 5, hibana: 3 }[k] || 0;
    v += mixBonus(g, k);
    if (k === 'sabigoro' && n.sabigoro < 4 && (n.nejimushi + n.tokage) > 0) v += 4;     // 捕食者のえさを補充
    if (k === 'hibana' && n.hibana < 3 && n.lamp > 0) v += 3;
    if (k === 'nejimushi' && n.sabigoro >= 4) v += 2;                                  // えさがあるなら捕食者
    if (k === 'lamp' && n.hibana >= 4) v += 2;
    v -= 6 * (n[k] / cap);
    return v;
  }
  // 掘る候補を選ぶ。near: 隣接すると加点する通路セル集合。onlyNear: 隣接必須
  function ecoPick(g, near, opts) {
    opts = opts || {};
    const de = C.distMap(g, e.y * g.W + e.x, 'i');
    const n = counts(g);
    let best = null, bs = -1e9;
    for (let y = 1; y < g.H - 1; y++) for (let x = 1; x < g.W - 1; x++) {
      const i = y * g.W + x;
      if (g.cells[i] !== T.SOIL) continue;
      if (planSet.has(i) && !tunnelDone) continue;
      const k = C.previewDig(g, x, y); if (!k) continue;
      if (!C.canDig(g, x, y).ok) continue;
      let adjNear = false, minE = 999, maxE = -1, dugAdj = 0;
      for (let q = 0; q < 4; q++) {
        const nx = x + DX[q], ny = y + DY[q], ni = ny * g.W + nx;
        if (near && near.has(ni)) adjNear = true;
        if (de[ni] >= 0 && de[ni] < minE) minE = de[ni];
        if (de[ni] > maxE) maxE = de[ni];
        if (C.passI(g, nx, ny)) dugAdj++;
      }
      if (opts.onlyNear && !adjNear) continue;
      if (NO_SHORTCUT && maxE - minE > SHORTCUT_GAP) continue;   // 近道（入口からの距離が大きく違う通路どうしをつなぐ）を作らない
      let s = kindValue(k, n);
      if (opts.kindBonus && opts.kindBonus[k]) s += opts.kindBonus[k];
      if (adjNear) s += opts.nearBonus || 3;
      if (minE <= 4) s -= 5;               // 入口のすぐそばは挑戦者に即やられる
      if (dugAdj >= 2) s -= LOOP_PEN;       // 近道（ループ）を作りにくくする
      if (maxE - minE > SHORTCUT_GAP) s -= SHORT_PEN;   // [v2] 入口からの距離が大きくちがう通路どうしをつなぐ近道は強く避ける（つづら折りを残す）
      s += rng() * 0.5;
      if (s > bs) { bs = s; best = [x, y]; }
    }
    return bs > -50 ? best : null;
  }
  function reserveFor(g) {
    // ボス戦用の予備（ボスがまだ来ていないステージ）
    if (stageBoss && !g.intruders.some(it => it.isBoss) && g.waveQueue.some(q => P.chars[q.unit].cls === 'boss')) {
      // [v2] 匠の場所を知っているボス（匠空）は一直線に来るので、来る少し前に予備を使って匠の通り道に守りを固める
      const bq = g.waveQueue.find(q => P.chars[q.unit].cls === 'boss');
      if (knowsBoss && g.status === 'invasion' && bq.at - (g.tick - g.invasionStart) < PRE_BOSS) return 4;
      return 18;
    }
    if (g.endless) {
      // 次のボスウェーブに備える
      const E = P.endless, n = g.endlessWave;
      const nextBoss = Math.ceil((n + 1) / E.bossEvery) * E.bossEvery;
      if (!g.intruders.some(it => it.isBoss) && nextBoss - n <= 1) return 20;
      return 6;
    }
    return 4;
  }
  // 掘っても何も生まれない土を掘って通路を延ばし、養分の多い土（=次の湧き場所）に手を届かせる。
  // ループ（近道）を作らないよう、通路に1面だけ接する土に限る。
  function frontierPick(g) {
    const de = C.distMap(g, e.y * g.W + e.x, 'i');
    let best = null, bs = 0;
    for (let y = 2; y < g.H - 1; y++) for (let x = 1; x < g.W - 1; x++) {
      const i = y * g.W + x;
      if (g.cells[i] !== T.SOIL) continue;
      if (!C.canDig(g, x, y).ok) continue;
      let dugAdj = 0, minE = 999;
      for (let q = 0; q < 4; q++) {
        const nx = x + DX[q], ny = y + DY[q];
        if (C.passI(g, nx, ny)) { dugAdj++; const d = de[ny * g.W + nx]; if (d >= 0 && d < minE) minE = d; }
      }
      if (dugAdj !== 1 || minE <= 6) continue;
      // 掘った後に新しく隣接する土のうち、湧く土の価値
      let v = 0;
      for (let q = 0; q < 4; q++) {
        const nx = x + DX[q], ny = y + DY[q];
        if (!(nx > 0 && ny > 0 && nx < g.W - 1 && ny < g.H - 1)) continue;
        const ni = ny * g.W + nx;
        if (g.cells[ni] !== T.SOIL) continue;
        let alreadyAdj = false;
        for (let r = 0; r < 4; r++) if (C.passI(g, nx + DX[r], ny + DY[r])) alreadyAdj = true;
        if (alreadyAdj) continue;
        const k = C.previewDig(g, nx, ny);
        if (k) v += { tokage: 4, golem: 4, raizel: 4, nejimushi: 3, lamp: 3, sabigoro: 1.5, hibana: 1 }[k] || 0;
        else v += (g.iron[ni] + g.charge[ni]) * 0.1;
      }
      // 押し出しで周りの土を育てる分も少し
      v += (g.iron[i] + g.charge[i]) * 0.05 + rng() * 0.1;
      if (v > bs) { bs = v; best = [x, y]; }
    }
    return bs >= 1 ? best : null;
  }

  // [v2] 通り道のとなりの「何も生まれない土」を1マス掘って、その奥の湧く土を通路のとなりにする（引き継いだ工房では通路ぞいの土を掘りつくしているので）
  function pocketPick(g, near) {
    if (!near || !near.size) return null;
    const W = g.W, n = counts(g);
    let best = null, bs = 0;
    for (const ci of near) {
      const cx = ci % W, cy = (ci / W) | 0;
      for (let k = 0; k < 4; k++) {
        const x = cx + DX[k], y = cy + DY[k];
        if (x < 1 || y < 2 || x > W - 2 || y > g.H - 2) continue;
        const i = y * W + x;
        if (g.cells[i] !== T.SOIL || C.previewDig(g, x, y)) continue;
        let dugAdj = 0;
        for (let q = 0; q < 4; q++) if (C.passI(g, x + DX[q], y + DY[q])) dugAdj++;
        if (dugAdj !== 1) continue;   // 近道を作らない
        let v = 0;
        for (let q = 0; q < 4; q++) {
          const nx = x + DX[q], ny = y + DY[q];
          if (nx < 1 || ny < 1 || nx > W - 2 || ny > g.H - 2 || g.cells[ny * W + nx] !== T.SOIL) continue;
          let adj = false; for (let r = 0; r < 4; r++) if (C.passI(g, nx + DX[r], ny + DY[r])) adj = true;
          if (adj) continue;
          const kd = C.previewDig(g, nx, ny); if (kd) v += Math.max(0.5, kindValue(kd, n) + 2);
        }
        if (v > bs) { bs = v; best = [x, y]; }
      }
    }
    return bs > 0 ? best : null;
  }

  // 遠征：通路から土の中を BFS して「湧く土」まで掘り進む（1回に1マス）。コスト=掘る距離
  function expeditionPick(g) {
    const W = g.W, N = g.N;
    const de = C.distMap(g, e.y * W + e.x, 'i');
    const dist = new Int16Array(N).fill(-1), first = new Int32Array(N).fill(-1);
    const q = [];
    for (let i = 0; i < N; i++) {
      if (g.cells[i] !== T.SOIL && g.cells[i] !== T.ROCK) continue;
      const x = i % W, y = (i / W) | 0;
      if (y < 2 || !C.canDig(g, x, y).ok) continue;
      let minE = 999;
      for (let k = 0; k < 4; k++) { const d = de[(y + DY[k]) * W + x + DX[k]]; if (d >= 0 && d < minE) minE = d; }
      if (minE <= 6) continue;
      dist[i] = g.cells[i] === T.ROCK ? 3 : 1; first[i] = i; q.push(i);
    }
    const n = counts(g);
    let best = -1, bs = 0;
    for (let h = 0; h < q.length; h++) {
      const c = q[h], cx = c % W, cy = (c / W) | 0;
      if (dist[c] > 12) continue;
      if (g.cells[c] === T.SOIL) {
        const k = C.previewDig(g, cx, cy);
        if (k && dist[c] >= 2) { const v = (kindValue(k, n) + 2) / dist[c]; if (v > bs) { bs = v; best = first[c]; } }
      }
      for (let k = 0; k < 4; k++) {
        const nx = cx + DX[k], ny = cy + DY[k];
        if (nx < 1 || ny < 2 || nx > W - 2 || ny > g.H - 2) continue;
        const ni = ny * W + nx;
        if (dist[ni] >= 0 || (g.cells[ni] !== T.SOIL && g.cells[ni] !== T.ROCK)) continue;
        // 通過セルは何も生まれない土のみ（湧く土は終点として扱う）
        dist[ni] = dist[c] + (g.cells[ni] === T.ROCK ? 3 : 1); first[ni] = first[c];
        if (g.cells[c] === T.SOIL && C.previewDig(g, cx, cy)) continue;
        q.push(ni);
      }
    }
    return best >= 0 && bs > 0.4 ? [best % W, (best / W) | 0] : null;
  }

  // 匠の先の行き止まりを延ばして匠をさらに奥へ（運び出しの道のりを長くする）
  function lengthen(g) {
    const ma = g.master;
    if (ma.state !== 'idle' || !C.canTeleportMaster(g)) return;   // [v2.1] 宝箱を置き直せるのは、塔の中にひよっこがいないときだけ
    const de = C.distMap(g, e.y * g.W + e.x, 'i');
    const md = de[ma.y * g.W + ma.x];
    const dmm = C.distMap(g, ma.y * g.W + ma.x, 'i');
    for (const it of g.intruders) { const d = dmm[it.y * g.W + it.x]; if (d >= 0 && d <= 8) return; }
    let best = null, bs = -1;
    for (let k = 0; k < 4; k++) {
      const x = ma.x + DX[k], y = ma.y + DY[k];
      if (y < 2 || x < 1 || x > g.W - 2 || y > g.H - 2) continue;
      const i = y * g.W + x;
      if (g.cells[i] !== T.SOIL && g.cells[i] !== T.ROCK) continue;
      let dugAdj = 0;
      for (let q = 0; q < 4; q++) if (C.passI(g, x + DX[q], y + DY[q])) dugAdj++;
      if (dugAdj !== 1) continue;
      const s = (g.cells[i] === T.ROCK ? 0 : 2) + rng();
      if (s > bs) { bs = s; best = [x, y]; }
    }
    if (best && C.dig(g, best[0], best[1]).ok) {
      const nd = C.distMap(g, e.y * g.W + e.x, 'i')[best[1] * g.W + best[0]];
      if (nd > md) C.moveMaster(g, best[0], best[1]);
    }
  }

  ai.think = function (g) {
    if (!playing(g)) return;
    const W = g.W, ma = g.master;
    if (!tunnelDone) doTunnel(g);
    if (!placed) placeMaster(g);
    if (g.status === 'prep') {
      // [mv] 準備の最後に、掘り終えた通路で匠の置き場所を選び直す（準備中は瞬間移動）
      if (!replaced && !MASTER_FAR && !NO_REPLACE && g.tick >= P.prepTicks - 20) { replaced = true; placeMaster(g); }
      // [v2] 匠の位置の確認：侵入の直前に、入口から近すぎたら置き直す
      if (!confirmed && g.tick >= P.prepTicks - 20) {
        confirmed = true;
        const d = C.masterEntDist(g);
        if (d >= 0 && d < CONFIRM_NEAR) placeMaster(g);
      }
      if (g.tick - lastEco >= 20) {
        lastEco = g.tick;
        const spent = start - g.digPower;
        if (spent < ecoLimit) {
          const p = ecoPick(g, masterPathSet(g));
          if (p) C.dig(g, p[0], p[1]);
        }
      }
      return;
    }
    // ---- 侵入中
    const carrier = ma.grabber ? g.intruders.find(it => it.id === ma.grabber) : null;
    if (carrier) {
      // 運搬経路の先回り：ボルトワーム/サビ電灯
      const route = pathSet(g, carrier.x, carrier.y, e.y * W + e.x);
      const p = ecoPick(g, route, { onlyNear: true, nearBonus: 0, kindBonus: { nejimushi: 4, lamp: 4, tokage: 4, golem: 4, raizel: 4 } });
      if (p) C.dig(g, p[0], p[1]);
      if (g.skillLeft > 0) {
        let near = 0;
        for (const m of g.monsters) if (m.state === 'normal' && Math.abs(m.x - carrier.x) + Math.abs(m.y - carrier.y) <= 2) near++;
        const de = C.distMap(g, e.y * W + e.x, 'i');
        if (near >= 2 || de[carrier.y * W + carrier.x] <= 8) C.useSkill(g);
      }
      return;
    }
    // ボス：通り道（ボス→匠）に湧かせる
    const boss = g.intruders.find(it => it.isBoss && it.hp > 0);
    if (boss) {
      const route = pathSet(g, boss.x, boss.y, ma.y * W + ma.x);
      // ボスの少し先（2マス以上先）
      const ahead = new Set();
      const dm = C.distMap(g, ma.y * W + ma.x, 'i');
      const bd = dm[boss.y * W + boss.x];
      for (const ci of route) if (dm[ci] <= bd - 2) ahead.add(ci);
      let dug = false;
      if (g.digPower > 0) {
        const p = ecoPick(g, ahead, { onlyNear: true, nearBonus: 0, kindBonus: { nejimushi: 3, lamp: 3, tokage: 3, golem: 3, raizel: 3 } });
        if (p) dug = C.dig(g, p[0], p[1]).ok;
        else if (g.digPower > 2 && !NO_POCKET) { const q = pocketPick(g, ahead); if (q) dug = C.dig(g, q[0], q[1]).ok; }
      }
      // 通り道に湧く土がなく、パワーが余っているなら全体の生態系を補強
      if (!dug && g.digPower > 12 && g.tick - lastInvDig >= 10) {
        lastInvDig = g.tick;
        const p = ecoPick(g, route, { nearBonus: 4 });
        if (p) C.dig(g, p[0], p[1]);
        else if (g.digPower > 20 && !lowSoil(g)) { const f = frontierPick(g) || expeditionPick(g); if (f) C.dig(g, f[0], f[1]); }
      }
      if (g.skillLeft > 0) {
        let n = 0;
        for (const m of g.monsters) if (m.state === 'normal' && Math.abs(m.x - boss.x) + Math.abs(m.y - boss.y) <= 2) n++;
        // [r2] ボスは前進してくるので、匠に近づいたら（通路距離6以内）出し惜しみせず使う
        const near = dm[boss.y * W + boss.x] >= 0 && dm[boss.y * W + boss.x] <= 6 && n >= 1;
        if (n >= 4 || (n >= 2 && boss.hp < boss.maxHp * 0.6) || near) C.useSkill(g);
      }
      return;
    }
    // 平時：予備を残して生態系を補強（20tickに1回）。最前列の挑戦者の行く手を優先
    const pace = g.digPower > reserveFor(g) + 20 ? 10 : 20;   // パワーが余っていれば手を速める
    if (g.tick - lastInvDig >= pace && g.digPower > reserveFor(g)) {
      lastInvDig = g.tick;
      const dm = C.distMap(g, ma.y * W + ma.x, 'i');
      let front = null, fd = 1e9;
      for (const it of g.intruders) { const d = dm[it.y * W + it.x]; if (d >= 0 && d < fd) { fd = d; front = it; } }
      let near = null;
      if (front) {
        near = new Set();
        if (front.state === 'explore' && !NO_PREDICT) {
          // [mv] 探索中の挑戦者は突き当たりまで直進する＝この先の道すじが読める。3〜PREDICT 歩先に湧かせる（匠への最短経路ではなく）
          const pp = C.simulateExplore(g, PREDICT, 7, front);
          for (let k = 3; k < pp.length; k++) near.add(pp[k]);
        } else {
          const route = pathSet(g, front.x, front.y, ma.y * W + ma.x);
          for (const ci of route) if (dm[ci] <= fd - 3) near.add(ci);
        }
      } else near = masterPathSet(g);
      const bq = knowsBoss ? g.waveQueue.find(q => P.chars[q.unit].cls === 'boss') : null;
      if (bq && bq.at - (g.tick - g.invasionStart) < PRE_BOSS) near = masterPathSet(g);   // 匠空が来る前：匠の通り道を固める
      const p = ecoPick(g, near, { nearBonus: 4 });
      const q = !p && !NO_POCKET && g.digPower > reserveFor(g) + 2 ? pocketPick(g, near) : null;
      if (p) C.dig(g, p[0], p[1]);
      else if (q) C.dig(g, q[0], q[1]);
      else if (g.digPower > reserveFor(g) + 6 && !lowSoil(g)) {
        const f = frontierPick(g);
        if (f) C.dig(g, f[0], f[1]);
        else {
          const x = g.digPower > reserveFor(g) + 10 ? expeditionPick(g) : null;
          if (x) C.dig(g, x[0], x[1]);
          else if (g.digPower > reserveFor(g) + 15) lengthen(g);
        }
      }
    }
    if (g.skillLeft > 0) {
      // 囲まれた匠の近くで乱戦（3人以上が匠から5以内）なら使う
      const dm = C.distMap(g, ma.y * W + ma.x, 'i');
      let close = 0;
      for (const it of g.intruders) { const d = dm[it.y * W + it.x]; if (d >= 0 && d <= 5) close++; }
      if (close >= 3 && !stageBoss) C.useSkill(g);
    }
  };
  return ai;
}


// ---------------------------------------------------------------- [v2.3] 試練の強化の割り振り
// planUpgrade(name, P, upg, budget, info, seed) -> 新しい upg（upg は書きかえない）
//   info = { stage: 次のステージ（無限の試練は 'endless'）, counts: { 種ID: 数 } }
//   strategic：ステージの前半はハンマー袋・回収（長く得をする投資）→ 残りは「いる数×段」の多い系統のサビに（ハンマーは spendFrac だけ使い、残りは壊す分にとっておく）
//   greedy：spendFrac の半分を、いる数の多いサビへ均等に。random：ランダムな量をランダムな所へ。none：何もしない
const UPG_POLICY = { spendFrac: Number(ENV.UPGFRAC || 0.3), bagUntil: 3, rewardUntil: 4 };
function planUpgrade(name, P, upg, budget, info, seed) {
  const u = C.normUpg(P, upg), rng = C.mulberry32(((seed || 1) ^ 0x51ed27) >>> 0);
  info = info || {}; const counts = info.counts || {};
  if (!P.upgrade || !P.upgrade.on || name === 'none' || budget <= 0) return u;
  const items = [];
  for (const k of C.KINDS) items.push(['mon', k]);
  for (const k of P.upgrade.hamOrder) items.push(['ham', k]);
  const canPour = ([c, k]) => C.upgNeed(P, c, k, u[c][k].lv) > 0;
  if (name === 'random') {
    let left = Math.floor(budget * rng() * 0.6);
    while (left > 0) { const av = items.filter(canPour); if (!av.length) break; const it = av[Math.floor(rng() * av.length)]; left -= C.upgPour(P, u, it[0], it[1], 1 + Math.floor(rng() * 3)).used; }
    return u;
  }
  const frac = name === 'greedy' ? UPG_POLICY.spendFrac / 2 : UPG_POLICY.spendFrac;
  let left = Math.floor(budget * frac);
  const stg = info.stage === 'endless' ? 99 : (info.stage || 1);
  const pourTo = (c, k, lv) => { while (left > 0 && u[c][k].lv < lv && C.upgNeed(P, c, k, u[c][k].lv) > 0) left -= C.upgPour(P, u, c, k, 1).used; };
  if (name === 'strategic') {
    if (stg <= UPG_POLICY.bagUntil && P.upgrade.ham.bag) pourTo('ham', 'bag', 2);
    if (stg <= UPG_POLICY.rewardUntil && P.upgrade.ham.reward) pourTo('ham', 'reward', 2);
  }
  // [v2.4] 次のステージのひよっこの職業 → 重装が多いなら電気系、魔法使い・僧侶が多いなら火花小鬼を重く
  const sd = P.stages.find(x => x.id === stg), mix = { tank: 0, caster: 0, n: 0 };
  if (sd) for (const w of sd.waves) for (const u0 of w.units) { const c = P.chars[u0.id || u0].cls; mix.n++; if (c === 'tank') mix.tank++; if (c === 'mage' || c === 'priest') mix.caster++; }
  const lineMul = (k) => {
    if (!mix.n) return 1;
    let m = 1;
    if (P.monsters[k].line === 'charge') m += 2 * mix.tank / mix.n;
    if (k === 'hibana') m += 1.5 * mix.caster / mix.n;
    return m;
  };
  // サビ：重み（いる数×段）÷ 次のLVまでの残り、の大きい種から1ずつ
  while (left > 0) {
    let best = null, bv = 0;
    for (const k of C.KINDS) {
      const e = u.mon[k], need = C.upgNeed(P, 'mon', k, e.lv); if (!need) continue;
      const n = counts[k] || 0; if (!n) continue;
      const w = name === 'strategic' ? n * P.monsters[k].tier * lineMul(k) / (need - e.pts) : n / (e.lv);
      if (w > bv) { bv = w; best = k; }
    }
    if (!best) break;
    left -= C.upgPour(P, u, 'mon', best, 1).used;
  }
  return u;
}
function countKinds(list) {   // スナップショットの monsters の行 or ゲームの monsters
  const o = {};
  for (const m of list) { const k = Array.isArray(m) ? (m[13] || m[1]) : (m.evolveTo || m.kind); o[k] = (o[k] || 0) + 1; }
  return o;
}

return { NAMES, create, diggables, farthestCell, planUpgrade, countKinds, UPG_POLICY };
}));
