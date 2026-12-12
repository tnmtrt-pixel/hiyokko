#!/usr/bin/env node
/* ひよっこのくせになまいきだ  sim.js —— Node 用シミュレーター CLI
 *  [v2.1] --skill kura|shadow|fairy|soul|tako|migaku : 全ステージの試練の担当をこの人にする（スキルの強さ比較。migaku＝旧スキル）
 *  node sim.js --stage 1 --ai strategic --runs 200 --seed 1 [--csv out.csv] [--verbose]
 *  node sim.js --all [--runs 50]
 *  node sim.js --selftest
 *  node sim.js --stages 1,6,endless --ais greedy,strategic --runs 200 --diag --check
 *    --diag  : 侵入時の種別内訳・ほりパワーの余り・全試合平均時間
 *    --check : 異常検出（例外/タイムアウト/遅いstep/養分増殖/NaN/位置不正/上限超過/挑戦者のハマり/モンスター0のまま）
 */
'use strict';
const C = require('./core.js');
const A = require('./ai.js');
const fs = require('fs');

function parseArgs(argv) {
  const o = {};
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const k = a.slice(2), v = argv[i + 1];
    if (v == null || v.startsWith('--')) o[k] = true; else { o[k] = v; i++; }
  }
  return o;
}

const MAX_TICKS = { normal: 12000, endless: 40000 };

function playOne(stage, aiName, seed, opt) {
  opt = opt || {};
  const g = C.createGame({ stage, seed, params: opt.params, snapshot: opt.snapshot, founder: opt.founder });
  const ai = A.create(aiName, g);
  const max = stage === 'endless' ? MAX_TICKS.endless : MAX_TICKS.normal;
  let nutrientOK = true, nutrientMsg = '';
  const anomalies = [];
  const anom = (type, msg) => { if (anomalies.length < 20) anomalies.push({ type, msg: `tick ${g.tick}: ${msg}` }); };
  let kindsAtInv = null, wasPrep = true, invPowerSum = 0, invPowerN = 0, monsterEverInInv = false;
  const stuck = new Map();   // intruder id -> {x,y,since,state}
  const STUCK_TICKS = opt.stuckTicks || 400;
  let stepMsMax = 0, slowSteps = 0;
  while ((g.status === 'prep' || g.status === 'invasion') && g.tick < max) {
    if (g.tick % 10 === 0) ai.think(g);
    const t0 = opt.check ? process.hrtime.bigint() : 0n;
    C.step(g);
    // [v2.3] 無限の試練：ボスを倒したら強化（AI の方針で）
    if (g.upgDue > 0) { g.upgDue = 0; if (!opt.noUpg) { const u = A.planUpgrade(aiName, g.P, g.upg, g.digPower, { stage: 'endless', counts: A.countKinds(g.monsters) }, g.tick); C.applyUpgGame(g, u); } }
    if (opt.check) {
      const dt = Number(process.hrtime.bigint() - t0) / 1e6;
      if (dt > stepMsMax) stepMsMax = dt;
      // 単発の遅延はGC等でも起きるので、200ms超が3回以上でのみ異常とする（本物の無限ループは tick 上限 or ここで止まる）
      if (dt > 200 && ++slowSteps === 3) anom('slowStep', `200ms超のstepが3回（最大 ${stepMsMax.toFixed(0)}ms、無限ループ疑い）`);
    }
    if (wasPrep && g.status !== 'prep') {
      wasPrep = false;
      kindsAtInv = {};
      for (const m of g.monsters) { const k = m.evolveTo || m.kind; kindsAtInv[k] = (kindsAtInv[k] || 0) + 1; }
    }
    if (g.status === 'invasion') { invPowerSum += g.digPower; invPowerN++; if (g.monsters.length) monsterEverInInv = true; }
    if (opt.checkNutrient || opt.check) {
      const tot = C.nutrientTotal(g), lim = g.stats.nutrientStart + g.stats.nutrientIn;
      if (tot > lim && nutrientOK) { nutrientOK = false; nutrientMsg = `tick ${g.tick}: total ${tot} > ${lim}`; anom('nutrient', nutrientMsg); }
    }
    if (opt.check) checkState(g, anom, stuck, STUCK_TICKS);
    if (opt.keepLog) { if (g.events.length > 200) g.events.splice(0, g.events.length - 200); }
    else g.events.length = 0;
  }
  const timeout = g.status !== 'won' && g.status !== 'lost';
  if (opt.check && timeout) anom('timeout', `status=${g.status} intruders=${g.intruders.length} queue=${g.waveQueue.length}`);
  if (opt.check && g.invasionStart >= 0 && !monsterEverInInv && g.stats.digs > 0 && aiName !== 'none') anom('noMonster', '侵入中モンスターが一度も0より多くならなかった');
  const popMaxHitCap = g.stats.maxPop >= g.P.monsterCommon.capTotal;
  return {
    seed, stage, ai: aiName, status: g.status, timeout, tick: g.tick,
    invTicks: g.invasionStart >= 0 ? g.tick - g.invasionStart : 0,
    kills: g.stats.kills, retreats: g.stats.retreats, grabbed: g.stats.grabbed,
    popAtInv: g.stats.popAtInv, maxPop: g.stats.maxPop, extinct: g.stats.extinct, capFull: popMaxHitCap,
    lossBy: g.stats.lossBy, wave: g.endlessWave, stars: g.result ? g.result.stars : 0, score: g.result ? g.result.score : 0,
    hash: C.hashGame(g), nutrientOK, nutrientMsg, game: opt.keepGame ? g : null,
    spawnedBy: g.stats.spawnedBy, kindsAtInv: kindsAtInv || {}, digLeft: g.digPower,
    invPowerAvg: invPowerN ? invPowerSum / invPowerN : 0, digs: g.stats.digs, anomalies, stepMsMax,
    popHistory: g.stats.popHistory, invasionStart: g.invasionStart, popAtStart: g.stats.popAtStart, digStart: opt.snapshot ? opt.snapshot.digPower : g.stageDef.dig,
  };
}

// ---------------------------------------------------------------- [v2] キャンペーン（S1→S6 を1本の工房で）
//  各ステージで負けたら、そのステージ開始時点のスナップショットから最大 maxRetry 回やり直す（ゲームの乱数 seed は変える）
function playCampaign(aiName, seed, opt) {
  opt = opt || {};
  const P = opt.params || C.PARAMS, maxRetry = opt.maxRetry == null ? 2 : opt.maxRetry;
  let snap = C.campaignStart(seed, P);
  const out = { seed, ai: aiName, reached: 0, cleared: false, stages: [], anomalies: [] };
  for (const sd of P.stages) {
    let tries = 0, r = null;
    for (;;) {
      const playSeed = (seed * 1000 + sd.id * 31 + tries * 7919) >>> 0;
      r = playOne(sd.id, aiName, playSeed, Object.assign({}, opt, { snapshot: snap, keepGame: true }));
      out.anomalies.push(...r.anomalies.map(a => Object.assign({ stage: sd.id }, a)));
      out.stages.push({ stage: sd.id, try: tries, won: r.status === 'won', tick: r.tick, invTicks: r.invTicks, digStart: snap.digPower,
        monStart: snap.monsters.length, popAtInv: r.popAtInv, digLeft: r.digLeft, monEnd: r.game.monsters.length, kills: r.kills, lossBy: r.lossBy,
        maxPop: r.maxPop, timeout: r.timeout, dugCells: countDug(r.game) });
      if (r.status === 'won' || tries >= maxRetry) break;
      tries++;
    }
    out.reached = sd.id;
    if (r.status !== 'won') return out;
    const g = r.game, res = C.stageResult(g);
    const last = out.stages[out.stages.length - 1]; last.rank = res.rank; last.score = res.score;
    snap = C.nextStageSnapshot(g, (seed * 7 + sd.id) >>> 0, res);
    // [v2.3] 試練の強化：リザルトのあと、AI の方針でのこりハンマーを割り振る（--noupg で強化なし）
    if (snap && !opt.noUpg && P.upgrade.on) {
      const before = snap.digPower;
      const u = A.planUpgrade(aiName, P, snap.upg, snap.digPower, { stage: snap.stage, counts: A.countKinds(snap.monsters) }, seed * 13 + sd.id);
      snap = C.upgradeSnapshot(snap, u, P);
      last.upgSpent = before - snap.digPower;
      out.upg = u;
    }
    if (snap) { last.nextDig = snap.digPower; last.carried = snap.monsters.length; last.trimmed = snap.campaign.trimmed; last.cheer = snap.campaign.cheer; }
  }
  out.cleared = true;
  return out;
}
// [v2] 速さの計測：大きな盤面に いきもの n 匹＋挑戦者を置いて、1tick の時間を測る（node sim.js --bench 150）
function bench(n) {
  const P = makeParams('monsterCommon.capTotal=400;monsters.sabigoro.cap=80;monsters.hibana.cap=80;monsters.nejimushi.cap=60;monsters.lamp.cap=60;monsters.tokage.cap=30;monsters.golem.cap=20');
  const g = C.createGame({ stage: 'endless', seed: 3, params: P });
  g.digPower = 99999;
  // つづら折りの通路（約 600 マス）
  const ex = g.ent.x;
  for (let y = 4; y <= 6; y++) C.dig(g, ex, y);
  let x = ex, left = true;
  for (let ry = 6; ry <= g.H - 4; ry += 3) {
    const tx = left ? 2 : g.W - 3;
    while (x !== tx) { x += left ? -1 : 1; C.dig(g, x, ry); }
    for (let y = ry + 1; y <= Math.min(g.H - 2, ry + 3); y++) C.dig(g, x, y);
    left = !left;
  }
  const dug = []; for (let i = 0; i < g.N; i++) if (g.cells[i] === C.T.DUG) dug.push(i);
  g.monsters.length = 0;
  const kinds = ['sabigoro', 'hibana', 'nejimushi', 'lamp', 'tokage', 'golem'], w = [40, 40, 25, 25, 12, 8];
  const rng = C.mulberry32(9);
  for (let k = 0; k < n; k++) {
    let r = rng() * 150, kd = 0; for (let j = 0; j < w.length; j++) { r -= w[j]; if (r < 0) { kd = j; break; } }
    const i = dug[Math.floor(rng() * dug.length)], kind = kinds[kd], d = P.monsters[kind];
    g.monsters.push({ id: g.nextId++, isMonster: true, kind, x: i % g.W, y: (i / g.W) | 0, px: i % g.W, py: (i / g.W) | 0, mvTick: 0, mvDur: d.moveTicks, hp: d.hp, maxHp: d.hp, age: 0, life: 999999, satiety: 70,
      body: { iron: 3, charge: 3 }, state: 'normal', stateTicks: 0, evolveTo: null, moveCd: 1 + (k % d.moveTicks), satiety: 100, atkT: 0, actT: 0, eatCd: 0, hungerT: 0, starveT: 0, eatenSince: 0, eatenTotal: 0, lastIdx: -1, dir: 2, stun: 0, slow: 0, burnLeft: 0, burnT: 0, burnDmg: 0, burnEvery: 0, eaten: false });
  }
  C.moveMaster(g, x, Math.min(g.H - 2, g.H - 4));
  C.startInvasion(g);
  g.waveQueue = [];
  for (let k = 0; k < 10; k++) g.waveQueue.push({ at: k * 20, unit: ['wolf', 'tsukiyo', 'seraph', 'fox', 'guardian'][k % 5], wave: 1, hpMul: 50, atkMul: 0.3 });
  const T = 600, times = []; let popSum = 0;
  for (let t = 0; t < T && g.status === 'invasion'; t++) {
    popSum += g.monsters.length;
    const t0 = process.hrtime.bigint();
    C.step(g);
    times.push(Number(process.hrtime.bigint() - t0) / 1e6);
    g.events.length = 0;
  }
  times.sort((a, b) => a - b);
  const avgT = times.reduce((a, b) => a + b, 0) / times.length;
  console.log(`盤面 ${g.W}x${g.H}（通路 ${dug.length}マス）いきもの ${n}匹（平均 ${(popSum / times.length).toFixed(0)}匹）・挑戦者 ${g.intruders.length}人：` +
    `1tick 平均 ${avgT.toFixed(3)}ms／中央 ${times[times.length >> 1].toFixed(3)}ms／99% ${times[Math.floor(times.length * .99)].toFixed(3)}ms／最大 ${times[times.length - 1].toFixed(2)}ms（${times.length}tick）`);
}
function countDug(g) { let n = 0; for (let i = 0; i < g.N; i++) if (g.cells[i] === C.T.DUG) n++; return n; }
function summarizeCampaign(aiName, outs) {
  const P = C.PARAMS, lines = [];
  const n = outs.length;
  lines.push(`キャンペーン ai=${aiName} runs=${n}：全クリア ${(100 * outs.filter(o => o.cleared).length / n).toFixed(1)}%  到達ステージ ` +
    P.stages.map(sd => `S${sd.id}:${outs.filter(o => o.reached >= sd.id).length}`).join(' ') + `  異常 ${outs.reduce((a, o) => a + o.anomalies.length, 0)}件`);
  lines.push(['stage', '到達', '初回勝率', '込み勝率', 'やり直し', 'ほりP開始', '生き物開始', '侵入時', '終了時', '残P', '通路', '分(全)', '分(勝)', 'rank', 'TO', '負け原因'].map((h, i) => i ? h.padStart(7) : h.padEnd(5)).join(' '));
  const row = {};
  for (const sd of P.stages) {
    const recs = []; for (const o of outs) for (const s of o.stages) if (s.stage === sd.id) recs.push(s);
    const first = recs.filter(s => s.try === 0), wonAny = new Set(), reachedSeeds = new Set();
    for (const o of outs) { if (o.stages.some(s => s.stage === sd.id)) reachedSeeds.add(o.seed); if (o.stages.some(s => s.stage === sd.id && s.won)) wonAny.add(o.seed); }
    const avgk = (a, k) => a.length ? a.reduce((x, y) => x + (y[k] || 0), 0) / a.length : 0;
    const wins = recs.filter(s => s.won);
    const ranks = {}; for (const s of wins) if (s.rank) ranks[s.rank] = (ranks[s.rank] || 0) + 1;
    const lc = {}; for (const s of recs) if (!s.won && s.lossBy) lc[s.lossBy] = (lc[s.lossBy] || 0) + 1;
    const retries = recs.length - first.length;
    row[sd.id] = { reached: reachedSeeds.size, first: first.length ? 100 * first.filter(s => s.won).length / first.length : 0, any: reachedSeeds.size ? 100 * wonAny.size / reachedSeeds.size : 0 };
    lines.push([('S' + sd.id).padEnd(5), String(reachedSeeds.size).padStart(7), row[sd.id].first.toFixed(1).padStart(7), row[sd.id].any.toFixed(1).padStart(7),
      (reachedSeeds.size ? retries / reachedSeeds.size : 0).toFixed(2).padStart(7), avgk(first, 'digStart').toFixed(1).padStart(7), avgk(first, 'monStart').toFixed(1).padStart(7),
      avgk(recs, 'popAtInv').toFixed(1).padStart(7), avgk(recs, 'monEnd').toFixed(1).padStart(7), avgk(wins, 'digLeft').toFixed(1).padStart(7), avgk(recs, 'dugCells').toFixed(0).padStart(7),
      (avgk(recs, 'tick') / 600).toFixed(2).padStart(7), (avgk(wins, 'tick') / 600).toFixed(2).padStart(7),
      Object.entries(ranks).sort().map(([k, v]) => k + v).join(',').padStart(7), String(recs.filter(s => s.timeout).length).padStart(7),
      ' ' + Object.entries(lc).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => k + ':' + v).join(' ')].join(' '));
  }
  // [v2.3] 強化に使ったハンマー（ステージのあと・平均）と最後の LV の平均
  const sp = P.stages.map(sd => { const a = []; for (const o of outs) for (const s of o.stages) if (s.stage === sd.id && s.won && s.upgSpent != null) a.push(s.upgSpent); return a.length ? (a.reduce((x, y) => x + y, 0) / a.length).toFixed(1) : '-'; });
  const ups = outs.filter(o => o.upg);
  if (ups.length) {
    const lv = (cat, k) => (ups.reduce((a, o) => a + o.upg[cat][k].lv, 0) / ups.length).toFixed(1);
    lines.push(`強化に使ったハンマー（リザルトのあと平均）S1〜S5: ${sp.slice(0, 5).join(' / ')}　最後のLV平均: ` + C.KINDS.map(k => `${P.monsters[k].name}${lv('mon', k)}`).join(' ') + ' ' + P.upgrade.hamOrder.map(k => `${P.upgrade.ham[k].name}${lv('ham', k)}`).join(' '));
  }
  return { text: lines.join('\n'), row, cleared: 100 * outs.filter(o => o.cleared).length / n };
}

// 異常検出（--check）：NaN、位置不正、上限超過、ID重複、匠の状態不整合、挑戦者のハマり
function checkState(g, anom, stuck, STUCK_TICKS) {
  const T = C.T, W = g.W;
  const bad = (v) => typeof v !== 'number' || !Number.isFinite(v);
  if (bad(g.digPower) || g.digPower < 0) anom('digPower', `digPower=${g.digPower}`);
  const ids = new Set();
  for (const m of g.monsters) {
    if (ids.has(m.id)) anom('dupId', `monster id ${m.id}`); ids.add(m.id);
    if (bad(m.hp) || bad(m.x) || bad(m.y) || bad(m.satiety)) anom('nan', `monster ${m.kind}#${m.id} hp=${m.hp} x=${m.x} y=${m.y}`);
    if (g.cells[m.y * W + m.x] !== T.DUG) anom('badPos', `monster ${m.kind}#${m.id} on cell type ${g.cells[m.y * W + m.x]} (${m.x},${m.y})`);
    if (m.body.iron < 0 || m.body.charge < 0 || m.body.iron > g.P.monsterCommon.bodyMax || m.body.charge > g.P.monsterCommon.bodyMax) anom('body', `monster ${m.kind}#${m.id} body ${m.body.iron}/${m.body.charge}`);
  }
  if (!g.P.monsterCommon.noCap && g.monsters.length > g.P.monsterCommon.capTotal) anom('cap', `monsters ${g.monsters.length} > ${g.P.monsterCommon.capTotal}`);
  if (!g.P.monsterCommon.noCap) for (const k of C.KINDS) { let n = 0; for (const m of g.monsters) if ((m.evolveTo || m.kind) === k) n++; if (n > C.capOf(g.P, k)) anom('cap', `${k} ${n} > ${C.capOf(g.P, k)}`); }
  for (let i = 0; i < g.N; i++) if (g.iron[i] > g.P.soil.max || g.charge[i] > g.P.soil.max) { anom('soil', `cell ${i} ${g.iron[i]}/${g.charge[i]}`); break; }
  const ma = g.master;
  if (ma.state === 'grabbed' || ma.state === 'carried') {
    const c = g.intruders.find(it => it.id === ma.grabber);
    if (!c) anom('master', `state=${ma.state} だが grabber ${ma.grabber} がいない`);
    else if (ma.state === 'carried' && (c.x !== ma.x || c.y !== ma.y)) anom('master', `carried だが位置が運搬者とずれている`);
  } else if (g.cells[ma.y * W + ma.x] !== T.DUG) anom('master', `匠が通路外 (${ma.x},${ma.y}) state=${ma.state}`);
  // 挑戦者のハマり：同じセルに STUCK_TICKS 以上、かつ周囲に交戦相手がいない
  const seen = new Set();
  for (const it of g.intruders) {
    if (it.hp <= 0 || it.gone) continue;
    seen.add(it.id);
    if (bad(it.hp) || bad(it.x) || bad(it.y)) anom('nan', `intruder ${it.cid} hp=${it.hp}`);
    const c = g.cells[it.y * W + it.x];
    if (c !== T.DUG && c !== T.ENTRANCE) anom('badPos', `intruder ${it.cid} on cell type ${c}`);
    let s = stuck.get(it.id);
    let fighting = false;
    for (const m of g.monsters) if (m.hp > 0 && Math.abs(m.x - it.x) + Math.abs(m.y - it.y) <= Math.max(1, it.range)) { fighting = true; break; }
    // 交戦中・つかみ中・僧侶が味方の隣で待機・匠のセルで他者のつかみ待ち は「動かなくて正常」
    const okIdle = fighting || it.state === 'grab' || it.state === 'follow' || (it.state === 'chase' && it.x === ma.x && it.y === ma.y);
    if (!s || s.x !== it.x || s.y !== it.y || okIdle) { stuck.set(it.id, { x: it.x, y: it.y, since: g.tick, rep: s ? s.rep : false }); continue; }
    if (!s.rep && g.tick - s.since >= STUCK_TICKS) { s.rep = true; anom('stuck', `intruder ${it.cid}(${it.state}) が (${it.x},${it.y}) で ${g.tick - s.since}tick 交戦せず停止`); }
  }
  for (const id of stuck.keys()) if (!seen.has(id)) stuck.delete(id);
}

// --set "a.b.c=値;x.y=値" で PARAMS を一時的に上書き（core.js を書き換えずに試す）
function cloneParams(o) {
  if (typeof o === 'function' || o === null || typeof o !== 'object') return o;
  if (Array.isArray(o)) return o.map(cloneParams);
  const r = {}; for (const k in o) r[k] = cloneParams(o[k]); return r;
}
function makeParams(spec, pfile) {
  const P = cloneParams(C.PARAMS);
  // --pfile patch.js : module.exports = (P) => { ...P を直接書き換え... }（--set より先に適用）
  if (pfile) require(require('path').resolve(String(pfile)))(P);
  if (!spec) return P;
  for (const part of String(spec).split(';')) {
    if (!part.trim()) continue;
    const eq = part.indexOf('=');
    const path = part.slice(0, eq).trim().split('.'), raw = part.slice(eq + 1).trim();
    let v; try { v = JSON.parse(raw); } catch (e) { v = raw; }
    let o = P;
    for (let i = 0; i < path.length - 1; i++) o = o[path[i]];
    o[path[path.length - 1]] = v;
  }
  return P;
}

function median(a) { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; }
function avg(a) { return a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0; }

function summarize(stage, aiName, rs) {
  const wins = rs.filter(r => r.status === 'won');
  const loss = rs.filter(r => r.status === 'lost');
  const lc = {};
  for (const r of loss) lc[r.lossBy] = (lc[r.lossBy] || 0) + 1;
  const lossCause = Object.entries(lc).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}:${v}`).join(' ');
  const pop = rs.filter(r => r.popAtInv >= 0).map(r => r.popAtInv);
  return {
    stage: stage === 'endless' ? 'END' : 'S' + stage, ai: aiName, n: rs.length,
    win: 100 * wins.length / rs.length,
    avgMin: avg(wins.map(r => r.tick)) / 600,
    medTicks: median(rs.map(r => r.tick)),
    kills: avg(rs.map(r => r.kills)), retreats: avg(rs.map(r => r.retreats)),
    retreatsWin: avg(wins.map(r => r.retreats)),
    grab: 100 * rs.filter(r => r.grabbed).length / rs.length,
    popAtInv: avg(pop), maxPop: Math.max(...rs.map(r => r.maxPop)), avgMaxPop: avg(rs.map(r => r.maxPop)),
    extinct: 100 * rs.filter(r => r.extinct).length / rs.length,
    capFull: 100 * rs.filter(r => r.capFull).length / rs.length,
    timeout: rs.filter(r => r.timeout).length,
    loseSec: avg(loss.map(r => r.invTicks)) / 10,
    stars: avg(rs.map(r => r.stars)),
    medWave: median(rs.map(r => r.wave)),
    lossCause,
    avgMinAll: avg(rs.map(r => r.tick)) / 600,
    invPower: avg(rs.map(r => r.invPowerAvg)), digLeft: avg(rs.map(r => r.digLeft)),
    kindsAtInv: (() => { const o = {}; for (const r of rs) for (const k in r.kindsAtInv) o[k] = (o[k] || 0) + r.kindsAtInv[k] / rs.length; return o; })(),
    anomalies: rs.reduce((a, r) => a + r.anomalies.length, 0),
    anomalyTypes: (() => { const o = {}; for (const r of rs) for (const x of r.anomalies) o[x.type] = (o[x.type] || 0) + 1; return o; })(),
    anomalyFirst: (() => { for (const r of rs) if (r.anomalies.length) return `seed ${r.seed}: ${r.anomalies[0].type} ${r.anomalies[0].msg}`; return ''; })(),
    waveP25: (() => { const s = rs.map(r => r.wave).sort((a, b) => a - b); return s[Math.floor(s.length * 0.25)] || 0; })(),
    waveP75: (() => { const s = rs.map(r => r.wave).sort((a, b) => a - b); return s[Math.floor(s.length * 0.75)] || 0; })(),
  };
}

function pad(s, n, right) { s = String(s); return right ? s.padEnd(n) : s.padStart(n); }
function header() {
  return [pad('stage', 5, true), pad('ai', 10, true), pad('win%', 6), pad('avgMin', 7), pad('medTicks', 9), pad('kills', 6), pad('retreats', 9),
    pad('grab%', 6), pad('popAtInv', 9), pad('maxPop', 7), pad('extinct%', 9), pad('cap80%', 7), pad('loseSec', 8), pad('★avg', 5), pad('TO', 4), '  lossCause'].join(' ');
}
function row(s) {
  const isEnd = s.stage === 'END';
  return [pad(s.stage, 5, true), pad(s.ai, 10, true), pad(isEnd ? 'W' + s.medWave : s.win.toFixed(1), 6), pad(s.avgMin.toFixed(2), 7), pad(s.medTicks, 9),
    pad(s.kills.toFixed(1), 6), pad(s.retreats.toFixed(2), 9), pad(s.grab.toFixed(0) + '%', 6), pad(s.popAtInv.toFixed(1), 9), pad(s.maxPop, 7),
    pad(s.extinct.toFixed(0) + '%', 9), pad(s.capFull.toFixed(0) + '%', 7), pad(s.loseSec.toFixed(1), 8), pad(s.stars.toFixed(2), 5), pad(s.timeout, 4), '  ' + s.lossCause].join(' ');
}

function runBatch(stage, aiName, runs, seed0, opt) {
  const rs = [];
  for (let i = 0; i < runs; i++) rs.push(playOne(stage, aiName, seed0 + i, opt));
  return rs;
}

function selftest() {
  let fail = 0;
  const ok = (cond, msg) => { console.log((cond ? '  OK   ' : '  FAIL ') + msg); if (!cond) fail++; };
  const stages = [1, 2, 3, 4, 5, 6, 'endless'];
  console.log('① 決定性（同seed2回で最終ハッシュ一致）');
  for (const st of stages) for (const ai of ['random', 'strategic']) {
    const a = playOne(st, ai, 777), b = playOne(st, ai, 777);
    ok(a.hash === b.hash && a.tick === b.tick, `S${st} ${ai}: ${a.hash.toString(16)} / ${b.hash.toString(16)} (tick ${a.tick})`);
  }
  // AI の有無でゲーム側の乱数列が変わらないこと（同じ操作なら同じ結果）
  {
    const g1 = C.createGame({ stage: 3, seed: 5 }), g2 = C.createGame({ stage: 3, seed: 5 });
    A.create('random', g2); // AI を作っても game.rng を消費しない
    C.run(g1, 300); C.run(g2, 300);
    ok(C.hashGame(g1) === C.hashGame(g2), 'AI生成がゲーム乱数に影響しない');
  }
  console.log('② 養分保存（押し出し・返却で養分が増えない）');
  for (const st of stages) for (const ai of ['greedy', 'strategic']) {
    let bad = null;
    for (let s = 1; s <= 5; s++) { const r = playOne(st, ai, 100 + s, { checkNutrient: true }); if (!r.nutrientOK) { bad = `seed ${r.seed} ${r.nutrientMsg}`; break; } }
    ok(!bad, `S${st} ${ai}` + (bad ? ' ' + bad : ''));
  }
  console.log('③ none は全ステージ全敗');
  for (const st of [1, 2, 3, 4, 5, 6]) {
    const rs = runBatch(st, 'none', 30, 1);
    const w = rs.filter(r => r.status !== 'lost').length;
    ok(w === 0, `S${st} none: 負け ${30 - w}/30, 平均 侵入後${(avg(rs.map(r => r.invTicks)) / 10).toFixed(1)}秒で敗北`);
  }
  console.log('④ 例外ゼロ（全ステージ×全AI×10seed）');
  let ex = 0, first = '';
  for (const st of stages) for (const ai of A.NAMES) for (let s = 1; s <= 10; s++) {
    try { playOne(st, ai, 1000 + s); } catch (e) { ex++; if (!first) first = `S${st} ${ai} seed${1000 + s}: ${e.stack}`; }
  }
  ok(ex === 0, `例外 ${ex} 件` + (first ? '\n' + first : ''));
  // [v2] ⑤〜⑩は座標を決め打ちしたテストなので、もとの小さい盤面（17×24）で行う
  const SMALL = makeParams('grid.w=17;grid.h=24');
  console.log('⑤ API の基本動作');
  {
    const g = C.createGame({ stage: 1, seed: 3, params: SMALL });
    ok(C.canDig(g, 2, 10).reason === 'not-adjacent', 'canDig: 通路に隣接していない → not-adjacent');
    ok(C.canDig(g, 8, 0).reason === 'undiggable', 'canDig: 入口 → undiggable');
    const r = C.dig(g, 8, 4);
    ok(r.ok && g.cells[4 * g.W + 8] === C.T.DUG, 'dig(8,4) 成功して DUG に');
    ok(C.moveMaster(g, 8, 4).ok && g.master.x === 8 && g.master.y === 4, 'moveMaster（準備中は瞬間移動）');
    ok(!C.useSkill(g).ok, 'useSkill は準備中は不可');
    C.startInvasion(g);
    ok(g.status === 'invasion', 'startInvasion');
    ok(C.useSkill(g).ok && !C.useSkill(g).ok, 'useSkill は1回だけ');
    g.digPower = 0;
    ok(C.canDig(g, 8, 5).reason === 'no-power', 'ほりパワー0 → no-power');
  }
  console.log('⑥ 異常検出（--check 相当：タイムアウト/遅いstep/養分増殖/NaN/位置不正/上限超過/ハマり/モンスター0のまま）');
  {
    const types = {}; let n = 0, first = '';
    for (const st of stages) for (const ai of A.NAMES) for (let sd = 1; sd <= 5; sd++) {
      const r = playOne(st, ai, 2000 + sd, { check: true });
      for (const a of r.anomalies) { n++; types[a.type] = (types[a.type] || 0) + 1; if (!first) first = `S${st} ${ai} seed${2000 + sd}: ${a.type} ${a.msg}`; }
    }
    ok(n === 0, `異常 ${n} 件 ${n ? JSON.stringify(types) + '\n' + first : ''}`);
  }
  console.log('⑦ 異常検出そのものの確認（わざと壊した状態を検出できるか）');
  {
    const g = C.createGame({ stage: 1, seed: 9, params: SMALL });
    const found = [];
    const anom = (t) => found.push(t);
    C.dig(g, 8, 4);
    const m = g.monsters[0] || null;
    g.monsters.push({ id: 99999, kind: 'sabigoro', x: 2, y: 10, hp: NaN, satiety: 100, body: { iron: 0, charge: 0 } });  // 土の中＋NaN
    checkState(g, anom, new Map(), 400);
    ok(found.includes('badPos') && found.includes('nan'), `位置不正・NaN を検出: ${found.join(',')}`);
    const g2 = C.createGame({ stage: 1, seed: 9, params: SMALL }); g2.iron[5 * g2.W + 5] = 50;
    const f2 = []; checkState(g2, (t) => f2.push(t), new Map(), 400);
    ok(f2.includes('soil'), '土の値の上限超過を検出');
  }
  console.log('⑧ 2周目の新ルール（取り消し・call・ボスの前進・疲れ・無限工房の持続）');
  {
    // 取り消し：生まれたいきものが消え、養分は増えず、ほりパワーが戻る
    const g = C.createGame({ stage: 1, seed: 1, params: SMALL }), x = 7, y = 3;
    g.iron[y * g.W + x] = 4; g.stats.nutrientStart = C.nutrientTotal(g);   // テスト用に「サビスライムが生まれる土」を置く
    ok(!!g, '取り消しテスト用の「生まれる土」が見つかる');
    {
      const p0 = g.digPower, n0 = C.nutrientTotal(g), m0 = g.monsters.length, h0 = C.hashGame(g);
      const r = C.dig(g, x, y);
      ok(r.ok && r.spawned && g.monsters.length === m0 + 1, `dig(${x},${y}) で ${r.spawned} 誕生`);
      ok(C.canUndo(g).ok, 'canUndo: 準備中・直後は OK');
      const u = C.undoDig(g);
      ok(u.ok && g.digPower === p0 && g.monsters.length === m0 && g.cells[y * g.W + x] === C.T.SOIL, 'undoDig: いきもの消える・ほりパワー返却・土にもどる');
      ok(C.nutrientTotal(g) <= n0 && C.nutrientTotal(g) >= n0 - 2, `undoDig: 養分は増えない（${n0}→${C.nutrientTotal(g)}）`);
      ok(C.hashGame(g) === h0, 'undoDig 直後は掘る前と同じ盤面（ハッシュ一致）');
      ok(!C.undoDig(g).ok, '取り消しは直前1回だけ');
      C.dig(g, x, y); C.run(g, g.P.undo.ticks + 1);
      ok(C.canUndo(g).reason === 'expired' || C.canUndo(g).reason === 'occupied', `時間切れ後は不可（${C.canUndo(g).reason}）`);
      C.dig(g, 8, 4); C.startInvasion(g);
      ok(!C.canUndo(g).ok, '侵入中は取り消せない');
    }
    // 疲れ
    {
      const g2 = C.createGame({ stage: 1, seed: 1, params: SMALL }), F = g2.P.intruderCommon.fatigue;
      const it = { steps: 0, isBoss: false }, b = { steps: 200, isBoss: true };
      it.steps = F.freeSteps; const a = C.fatigueMul(g2, it); it.steps = 999; const z = C.fatigueMul(g2, it);
      ok(a === 1 && Math.abs(z - F.minMul) < 1e-9 && C.fatigueMul(g2, b) < 1, `疲れ：${F.freeSteps}マスまで1.0、最低 ${F.minMul}`);
    }
    // ボスの前進：通路にいきものを並べても、ボスは止まり続けない
    {
      const g3 = C.createGame({ stage: 4, seed: 2, params: SMALL });
      for (let yy = 4; yy <= 20; yy++) C.dig(g3, 8, yy);
      g3.digPower = 999;
      C.moveMaster(g3, 8, 20); C.startInvasion(g3);
      g3.waveQueue = [{ at: 0, unit: 'lionex', wave: 1, hpMul: 50, atkMul: 0 }];
      let maxY = 0;
      for (let t = 0; t < 1500; t++) {
        // ボスの1マス先に毎回いきものを湧かせ続ける（足止め戦法）
        const bo = g3.intruders.find(i => i.isBoss);
        if (bo && t % 5 === 0) { g3.monsters.push({ id: g3.nextId++, isMonster: true, kind: 'golem', x: 8, y: Math.min(20, bo.y + 1), px: 8, py: bo.y + 1, mvTick: 0, mvDur: 12, hp: 30, maxHp: 30, age: 0, life: 99999, satiety: 100, body: { iron: 0, charge: 0 }, state: 'normal', stateTicks: 0, evolveTo: null, moveCd: 9999, atkT: 0, actT: 0, eatCd: 0, hungerT: 0, starveT: 0, eatenSince: 0, eatenTotal: 0, lastIdx: -1, dir: 2, stun: 0, slow: 0, burnLeft: 0, eaten: false }); }
        C.step(g3); g3.events.length = 0;
        if (bo) maxY = Math.max(maxY, bo.y);
        if (g3.status !== 'invasion') break;
      }
      ok(maxY >= 12, `ボスは足止めされ続けず前進する（到達 y=${maxY}）`);
    }
    // call：範囲内だけ、効果は時間で切れる
    {
      const g4 = C.createGame({ stage: 4, seed: 3, params: SMALL });
      for (let yy = 4; yy <= 20; yy++) C.dig(g4, 8, yy);
      C.startInvasion(g4); g4.waveQueue = [];
      const cl = g4.P.chars.mouse.traits.call;
      const mk = (cid, y) => { const it = g4.pending.length; g4.waveQueue.push({ at: 0, unit: cid, wave: 1, hpMul: 1, atkMul: 1 }); return it; };
      mk('mouse'); mk('wolf'); mk('gorilla');
      C.step(g4);
      const [mo, near, far] = g4.intruders;
      C.dig(g4, 9, 5);
      mo.x = 8; mo.y = 5; near.x = 8; near.y = 12; far.x = 8; far.y = 5 + cl.range + 3;
      g4.master.x = 9; g4.master.y = 5; g4.master.homeX = 9; g4.master.homeY = 5;
      for (const o of [mo, near, far]) { o.state = 'explore'; o.moveCd = 99; }
      C.step(g4);
      ok(mo.state === 'chase' && near.state === 'chase' && near.callT > 0 && !near.saw, `call：通路距離${cl.range}以内の仲間が chase（callT=${near.callT}）`);
      ok(far.state === 'explore', `call：範囲外（通路距離${far.y - mo.y}）の仲間には伝わらない`);
      near.callT = 1; near.moveCd = 99; C.step(g4);
      ok(near.state === 'explore', `call の効果が切れると（自分で匠を見ていなければ）探索にもどる（state=${near.state}）`);
    }
    // 無限工房：生態系が尽きにくい（10分後も掘れる湧く土と養分が残っている）
    {
      const r = playOne('endless', 'strategic', 7, { keepGame: true });
      const g5 = r.game;
      ok((g5.stats.refills || 0) > 0 && g5.stats.nutrientIn > 0, `無限工房：通路の埋め戻り ${g5.stats.refills}回・わき戻った養分 ${g5.stats.nutrientIn}`);
    }
  }
  console.log('⑨ 突き当たりまで直進（[mv]）');
  {
    // 通路：入口から下へ (8,6) まで → 左へ (2,6) まで。途中 (5,6) から下へ (5,10) までの枝。
    // 旧方式（訪問最小・同点は下）なら (5,6) で下へ曲がるが、直進なら左の突き当たり (2,6) まで行く
    const mkT = (on) => {
      const g = C.createGame({ stage: 1, seed: 4, params: makeParams('grid.w=17;grid.h=24;intruderCommon.vision=1;intruderCommon.straight.on=' + on) });   // 匠を見つけて chase にならないよう、見える距離を1に
      g.digPower = 999;
      for (let yy = 4; yy <= 6; yy++) C.dig(g, 8, yy);
      for (let xx = 7; xx >= 2; xx--) C.dig(g, xx, 6);
      for (let yy = 7; yy <= 10; yy++) C.dig(g, 5, yy);
      g.monsters.length = 0;
      C.moveMaster(g, 5, 10);
      C.startInvasion(g);
      g.waveQueue = [{ at: g.tick, unit: 'wolf', wave: 1, hpMul: 1, atkMul: 1 }];
      const trail = [];
      for (let t = 0; t < 600 && g.status === 'invasion'; t++) {
        C.step(g); g.events.length = 0; g.monsters.length = 0;
        const it = g.intruders[0];
        if (!it || it.state !== 'explore') continue;
        const l = trail[trail.length - 1];
        if (!l || l[0] !== it.x || l[1] !== it.y) trail.push([it.x, it.y, it.dir]);
        if (it.y === 10) break;
      }
      return trail;
    };
    const tr = mkT(true), tOld = mkT(false);
    // 直進：(8,6) 以降、左の突き当たり (2,6) に着くまで、前が通路なのに向きを変えたことがない
    let turnedEarly = false, i2 = tr.findIndex(p => p[0] === 2 && p[1] === 6);
    for (let k = tr.findIndex(p => p[0] === 7 && p[1] === 6); k > 0 && k <= i2; k++) if (tr[k][2] !== 3) turnedEarly = true;
    ok(i2 > 0 && !turnedEarly, `探索中の挑戦者は通路が前に続く限り向きを変えない（分かれ道 (5,6) も直進して (2,6) の突き当たりへ）`);
    const after = tr.slice(i2 + 1);
    ok(after.length && after[0][2] === 1, '突き当たりでは向きを選び直す（ここは引き返すしかない）');
    ok(after.some(p => p[0] === 5 && p[1] === 7) && !after.some(p => p[0] > 5 && p[1] === 6), '帰り道の分かれ道 (5,6) では、通った道より未訪問の枝へ曲がる（revisitTurn）');
    ok(tOld.some(p => p[0] === 5 && p[1] === 7) && !tOld.some(p => p[0] === 2), `straight.on=false（旧方式）なら分かれ道で曲がる（テストが直進を見分けられることの確認）`);
    // 生き物のうろうろも直進：前が通路なら向きを変えない
    {
      const g2 = C.createGame({ stage: 1, seed: 5, params: SMALL });
      g2.digPower = 999;
      for (let yy = 4; yy <= 14; yy++) C.dig(g2, 8, yy);
      for (let xx = 9; xx <= 12; xx++) C.dig(g2, xx, 8);
      g2.monsters.length = 0;
      const m = { id: g2.nextId++, isMonster: true, kind: 'sabigoro', x: 8, y: 5, px: 8, py: 4, mvTick: 0, mvDur: 8, hp: 99, maxHp: 99, age: 0, life: 99999, satiety: 100, body: { iron: 0, charge: 0 }, state: 'normal', stateTicks: 0, evolveTo: null, moveCd: 0, atkT: 0, actT: 9999, eatCd: 0, hungerT: 0, starveT: 0, eatenSince: 0, eatenTotal: 0, lastIdx: -1, dir: 2, stun: 0, slow: 0, burnLeft: 0, burnT: 0, burnDmg: 0, burnEvery: 0, eaten: false };
      g2.monsters.push(m);
      let bad = false, py = m.y, reached = false;
      for (let t = 0; t < 200 && !reached; t++) { m.actT = 0; C.step(g2); g2.events.length = 0; if (m.y !== py || m.x !== 8) { if (m.x !== 8 || m.y !== py + 1) bad = true; py = m.y; } if (m.y === 14) reached = true; }
      ok(!bad && reached, `いきものも前が通路なら直進する（分かれ道 (8,8) を通りすぎて y=14 へ：y=${m.y}）`);
    }
    // ON/OFF：PARAMS で旧方式にもどせる（決定性も保つ）
    {
      const P2 = makeParams('grid.w=17;grid.h=24;intruderCommon.straight.on=false;monsterCommon.straight.on=false');
      const a = playOne(3, 'strategic', 77, { params: P2 }), b = playOne(3, 'strategic', 77, { params: P2 });
      ok(a.hash === b.hash, `straight.on=false（旧方式）でも決定性あり（${a.status}）`);
    }
  }
  console.log('⑩ いきもの 6種（2系統×3段）とサビ電灯（[pr]・[v2.4]）');
  {
    const P = C.PARAMS;
    ok(C.KINDS.length === 7 && C.KINDS.every(k => P.monsters[k] && P.monsters[k].cap > 0) && Object.keys(P.monsters).length === 7,
      `6種がそろい、上限は monsters[id].cap（${C.KINDS.map(k => k + ':' + P.monsters[k].cap).join(' ')}）`);
    ok(['iron', 'charge'].every(l => P.lines[l].every((k, i) => P.monsters[k].line === l && P.monsters[k].tier === i + 1)), '系統と段（tier）が lines の並びと一致');
    const D = P.dig;
    ok(C.previewVals(P, D.t2, D.t2) === 'nejimushi' && C.previewVals(P, D.t2, D.t2 + 1) === 'lamp' && C.previewVals(P, D.t2 + 1, D.t2) === 'nejimushi' && C.previewVals(P, D.t2 - 1, D.t2) === 'lamp' && C.previewVals(P, D.t1 + 1, D.t1) === 'sabigoro',
      '鉄と電力が両方多い土 → 多いほうの系統（同じなら鉄）');
    ok(C.previewVals(P, 0, D.t2) === 'lamp' && C.previewVals(P, 0, D.t1) === 'hibana' && C.previewVals(P, D.t1 - 1, 0) === null, '電力の量で 火花小鬼／サビ電灯');
    ok(C.previewVals(P, D.t3.iron, 0) === 'tokage' && C.previewVals(P, 0, D.t3.charge) === 'raizel' && C.previewVals(P, D.t4.iron, 0) === 'golem' && C.previewVals(P, D.t3.iron - 1, 0) === 'nejimushi', `[v2.4] 鉱脈（鉄${D.t3.iron}→サビ犬、電力${D.t3.charge}→サビゴーレム）`);
    // 直線の雷：上下左右の直線 range マス以内（通路ごし）。曲がり角の先・壁ごしには届かない
    const g = C.createGame({ stage: 1, seed: 9, params: SMALL });
    g.digPower = 999;
    for (let yy = 4; yy <= 7 + P.monsters.lamp.range + 2; yy++) C.dig(g, 8, yy);
    C.dig(g, 9, 8);
    g.monsters.length = 0;
    C.startInvasion(g); g.waveQueue = [];
    const d = P.monsters.lamp, m = { x: 8, y: 7 };
    ok(d.bolt && d.bolt.line && d.magic, 'サビ電灯は直線の雷（魔法）');
    const within = (x, y) => C.inLine(g, m.x, m.y, x, y, d.range, C.passI);
    ok(within(8, 7 + d.range) && within(8, 4) && !within(9, 8) && !within(8, 7 + d.range + 1), `直線 ${d.range} マス先に届く・曲がり角の先 (9,8) と ${d.range + 1} マス先には届かない`);
    // ちらつき光：体に鉄分がたまったサビ電灯のとなりのひよっこは動けなくなる
    const g2 = C.createGame({ stage: 1, seed: 9, params: SMALL });
    g2.digPower = 999;
    for (let yy = 4; yy <= 12; yy++) C.dig(g2, 8, yy);
    g2.monsters.length = 0;
    C.moveMaster(g2, 8, 12); C.startInvasion(g2);
    g2.waveQueue = [{ at: g2.tick, unit: 'robot', wave: 1, hpMul: 50, atkMul: 0 }];
    const lamp = { id: g2.nextId++, isMonster: true, kind: 'lamp', x: 8, y: 9, px: 8, py: 9, mvTick: 0, mvDur: 5, hp: 999, maxHp: 999, age: 0, life: 99999, satiety: 100, body: { iron: d.pheromone.ironAtLeast, charge: 0 }, state: 'normal', stateTicks: 0, evolveTo: null, moveCd: 9999, atkT: 0, actT: 0, eatCd: 0, hungerT: 0, starveT: 0, eatenSince: 0, eatenTotal: 0, lastIdx: -1, dir: 2, stun: 0, slow: 0, burnLeft: 0, burnT: 0, burnDmg: 0, burnEvery: 0, eaten: false, form: 0, boost: 1, flT: 0 };
    g2.monsters.push(lamp);
    C.step(g2); C.dig(g2, 9, 10); lamp.x = 9; lamp.y = 10; lamp.px = 9; lamp.py = 10;   // フェロモンを置いてから脇へよける
    let stunned = null;
    for (let t = 0; t < 400 && g2.status === 'invasion'; t++) { C.step(g2); g2.events.length = 0; lamp.moveCd = 9999; const s = g2.intruders.find(i => i.stunT > 0); if (s) { stunned = { x: s.x, y: s.y, t: s.stunT }; break; } }
    ok(!!stunned, `ちらつき光（フェロモン）：上を通ったひよっこが動けなくなる（${stunned ? stunned.t : 0}tick）`);
    if (stunned) { const s = g2.intruders[0]; C.run(g2, 5); ok(s.x === stunned.x && s.y === stunned.y, 'しびれている間は動かない'); }
  }
  console.log('⑮ [v2.4] 作り直し（芽・成虫・巣・MP減らし・ゴーレムの卵・ダメージ式・LV・スキル）');
  {
    const P = C.PARAMS;
    const mk = (g, kind, x, y, o) => Object.assign({ id: g.nextId++, isMonster: true, kind, x, y, px: x, py: y, mvTick: 0, mvDur: 5, hp: 99, maxHp: 99, age: 0, life: 99999, satiety: 100, body: { iron: 0, charge: 0 }, state: 'normal', stateTicks: 0, evolveTo: null, moveCd: 9999, atkT: 0, actT: 0, eatCd: 0, hungerT: 0, starveT: 0, eatenSince: 0, eatenTotal: 0, lastIdx: -1, dir: 2, stun: 0, slow: 0, burnLeft: 0, burnT: 0, burnDmg: 0, burnEvery: 0, eaten: false, form: 0, boost: 1, flT: 0 }, o || {});
    const base = () => { const g = C.createGame({ stage: 1, seed: 11, params: SMALL }); g.digPower = 999; for (let yy = 4; yy <= 14; yy++) C.dig(g, 8, yy); g.monsters.length = 0; return g; };
    // 芽
    { const g = base(); g.iron[5 * g.W + 9] = P.dig.t1; const r = C.dig(g, 9, 5); const m = g.monsters.find(o => o.kind === 'sabigoro');
      ok(r.spawned === 'sabigoro' && m && m.state === 'normal' && m.hp === P.monsters.sabigoro.hp, 'サビスライムはすぐ大人で生まれる（芽なし・原作どおり）'); }
    // ボルトワーム：幼虫→サナギ→成虫、成虫だけ産卵、サビ犬の卵を食べる
    { const g = base(); const E = P.monsters.nejimushi.evolve, A = P.monsters.nejimushi.adult;
      const w = mk(g, 'nejimushi', 8, 6, { eatenTotal: E.eatenTotal, age: E.ageAtLeast, satiety: 50, hp: 18, maxHp: 18, body: { iron: P.monsters.nejimushi.bug.pupaBody, charge: 0 } }); g.monsters.push(w);
      C.step(g); ok(w.state === 'pupa' && w.evolveTo === 'nejimushi', '幼虫は鉄分がたまると一本道でサナギに');
      C.run(g, E.pupaTicks + 1); ok(w.state === 'normal' && w.form === 1 && w.maxHp === A.hp && C.monAtkBase(P, w) === A.atk, `サナギ→成虫（HP ${w.maxHp}・攻撃 ${A.atk}）`);
      const larva = mk(g, 'nejimushi', 8, 10, { satiety: 100, eatenSince: 9, hp: 18, maxHp: 18 }); g.monsters.push(larva); C.step(g);
      ok(!g.monsters.some(o => o.state === 'egg' && o.x === 8 && o.y === 10), '幼虫は卵を産まない');
      const egg = mk(g, 'tokage', 8, 12, { state: 'egg', stateTicks: 999, hp: 15, maxHp: 15 }); const eater = mk(g, 'nejimushi', 8, 13, { satiety: 10 }); g.monsters.push(egg, eater);
      C.run(g, 2); ok(egg.hp <= 0 && egg.cause === 'eaten', 'ボルトワームはサビ犬の卵を食べる'); }
    // [v2.5] サビ犬：2×3以上の空間に巣を作り、養分と体力があれば20秒かけて産卵。子の鉄分＝親の電力
    { const g = base(); const L = P.monsters.tokage.lizard;
      for (const yy of [12, 13, 14]) C.dig(g, 9, yy);
      ok(!C.nestOK(g, 8, 8, P.monsters.tokage.nest) && C.nestOK(g, 8, 13, P.monsters.tokage.nest), '1マス幅の通路は巣にならない・2×3の空間は巣になる');
      const dg = mk(g, 'tokage', 8, 8, { hp: 60, maxHp: 60, body: { iron: L.nestCost + L.layCost, charge: 4 }, moveCd: 9999 }); g.monsters.push(dg);
      C.step(g); ok(!g.nests || !g.nests.size, '巣にならない所では巣を作らない');
      dg.y = 13; dg.py = 13; C.step(g); ok(g.nests && g.nests.size === 1 && dg.laying > 0, '2×3の空間で巣を作って産卵を始める');
      C.run(g, L.layTicks + 1); const egg = g.monsters.find(o => o.state === 'egg' && o.kind === 'tokage');
      ok(egg && egg.body.iron === 4 && dg.body.charge === 4, `20秒で卵（子の鉄分＝親の電力 ${egg ? egg.body.iron : '-'}）`); }
    // 火花小鬼：MP を減らす（魔法）
    { const g = base(); C.moveMaster(g, 8, 14); C.startInvasion(g); g.waveQueue = [{ at: g.tick, unit: 'tsukiyo', wave: 1, hpMul: 50, atkMul: 0 }];
      C.step(g); const it = g.intruders[0]; it.x = 8; it.y = 9; it.moveCd = 999;
      const imp = mk(g, 'hibana', 8, 10, { hp: 999, maxHp: 999 }); g.monsters.push(imp);
      const mp0 = it.mp; C.run(g, 3); ok(it.mp <= mp0 - P.monsters.hibana.drainMp + 1, `火花小鬼の攻撃で MP が減る（${mp0}→${it.mp}）`); }
    // ゴーレムの卵
    { const g = base(); const L = P.monsters.golem.layEgg;
      const go = mk(g, 'golem', 8, 9, { hp: 120, maxHp: 120, decayT: -1e9, body: { iron: 5, charge: 10 } }); g.monsters.push(go);
      C.startInvasion(g); g.waveQueue = [{ at: g.tick, unit: 'wolf', wave: 1, hpMul: 50, atkMul: 0 }]; C.step(g);
      const n0 = C.nutrientTotal(g); go.hp = Math.floor(go.maxHp * L.hpBelow) + 2;
      let egg = null; for (let t = 0; t < 600 && !egg; t++) { const it = g.intruders[0]; if (it) { it.x = 8; it.y = 8; it.moveCd = 99; } C.step(g); g.events.length = 0; egg = g.monsters.find(o => o.kind === 'golem' && o.state === 'egg'); }
      ok(!!egg && go.hp <= 0 && egg.body.iron === 2 && egg.body.charge === 5, 'ゴーレムは弱ると卵を産んで倒れる（養分の半分は土へ、半分は卵へ）');
      ok(C.nutrientTotal(g) <= n0 + 7 && C.nutrientTotal(g) >= n0, `ひよっこにやられて卵：さらに半分（切り捨て）を土に出す＝最大 +7（${C.nutrientTotal(g) - n0}）`);
      if (egg) { egg.stateTicks = 1; C.step(g); ok(egg.state === 'normal' && egg.boost > 1 && egg.maxHp > P.monsters.golem.hp, `卵の強さ：体の養分で強くなる（×${egg.boost.toFixed(2)}・HP ${egg.maxHp}）`); } }
    // ダメージ式・LV・スキル
    { const g = base(); C.startInvasion(g);
      const S1 = C.intruderStats(P, 'robot', 1), S5 = C.intruderStats(P, 'robot', 5), B = C.intruderStats(P, 'lionex', 5);
      ok(S5.hp > S1.hp && S5.atk > S1.atk && S5.pdef >= S1.pdef && S1.lv === 1 && S5.lv === 5, `LVで伸びる（重装 LV1 HP${S1.hp}/物防${S1.pdef} → LV5 HP${S5.hp}/物防${S5.pdef}）`);
      ok(B.lv === P.chars.lionex.lv && B.hp === P.chars.lionex.hp, 'ボスはステージのLVで伸びない');
      g.waveQueue = [{ at: g.tick, unit: 'robot', wave: 1, hpMul: 1, atkMul: 1, lv: 1 }]; C.step(g);
      const it = g.intruders[0]; const h0 = it.hp;
      ok(C.intruderDef(g, it, false) === it.pdef && C.intruderDef(g, it, true) === it.mdef, '物理は物防・魔法は魔防');
      it.hp = h0;
      it.guardT = 10; ok(C.intruderDef(g, it, false) === it.pdef + it.skill.add, `守りの構え：物防 +${it.skill.add}`);
      ok(P.classes.mage.spellMp > 0 && P.classes.priest.skill.mp > 0, '魔法・回復は MP を使う'); }
    // 魔法使いの MP 切れ：弱い通常攻撃（射程1）
    { const g = base(); C.moveMaster(g, 8, 14); C.startInvasion(g); g.waveQueue = [{ at: g.tick, unit: 'tsukiyo', wave: 1, hpMul: 50, atkMul: 1 }];
      C.step(g); const it = g.intruders[0]; it.x = 8; it.y = 7; it.moveCd = 999; it.mp = 0; it.maxMp = 0;
      const t = mk(g, 'golem', 8, 9, { hp: 999, maxHp: 999, atkT: 9999, moveCd: 9999, decayT: -1e9 }); g.monsters.push(t);
      C.run(g, 30); ok(t.hp === 999, 'MP 0 の魔法使いは射程2の魔法が使えない');
      t.y = 8; t.py = 8; C.run(g, 30); ok(t.hp < 999, 'となりなら弱い杖の一撃'); }
    // 剣士の回転斬り
    { const g = base(); C.moveMaster(g, 8, 14); C.dig(g, 9, 8); C.dig(g, 7, 8); C.startInvasion(g); g.waveQueue = [{ at: g.tick, unit: 'wolf', wave: 1, hpMul: 50, atkMul: 1 }];
      C.step(g); const it = g.intruders[0]; it.x = 8; it.y = 8; it.moveCd = 999;
      g.monsters.push(mk(g, 'sabigoro', 9, 8, { atkT: 9999 }), mk(g, 'sabigoro', 7, 8, { atkT: 9999 }), mk(g, 'sabigoro', 8, 9, { atkT: 9999 }));
      let spin = false; for (let t = 0; t < 40 && !spin; t++) { C.step(g); spin = g.events.some(e => e.type === 'spin'); g.events.length = 0; }
      ok(spin && it.mp < it.maxMp, '剣士：まわりにサビが2匹以上で回転斬り（MP を使う）'); }
  }
  console.log('⑪ キャンペーン（ステージをまたいだ引き継ぎ・スナップショット・セーブ）');
  {
    const P = C.PARAMS;
    let seed = 1, r = null, snap1 = null;
    for (; seed < 20; seed++) { snap1 = C.campaignStart(seed); r = playOne(1, 'strategic', seed, { snapshot: snap1, keepGame: true }); if (r.status === 'won') break; }
    const g = r.game, res = C.stageResult(g);
    ok(r.status === 'won' && res.rank && res.score > 0, `S1 クリア（seed ${seed}）→ リザルト：ランク ${res.rank}・スコア ${res.score}・のこり ${res.left}・工房ボーナス ${res.koboPower}・タイム ${res.timePower}`);
    const snap2 = C.nextStageSnapshot(g, 99, res);
    const g2 = C.createGame({ stage: 2, seed: 5, snapshot: snap2 });
    let dugOK = true;
    for (let i = 0; i < g.N; i++) if (g.cells[i] === C.T.DUG && g2.cells[i] !== C.T.DUG) dugOK = false;
    ok(dugOK && g2.stageId === 2, '掘った通路はすべて次のステージに残る');
    const alive = g.monsters.filter(m => m.hp > 0);
    const keep = Math.min(alive.length, P.campaign.carry.maxTotal);
    ok(g2.monsters.length === keep && g2.monsters.every(m => { const o = alive.find(a => a.id === m.id); return o && o.x === m.x && o.y === m.y && o.kind === m.kind && o.state === m.state; }),
      `いきもの（卵・サナギ含む）が同じ場所・同じ種類で引き継がれる（${alive.length}→${g2.monsters.length}匹）`);
    ok(g2.master.x === g.master.homeX && g2.master.y === g.master.homeY, `匠の位置もそのまま（${g2.master.x},${g2.master.y}）`);
    const cmp = snap2.campaign;
    ok(g2.digPower === res.left + res.koboPower + res.timePower + res.starPower + cmp.cheer + P.stages[1].carryDig,
      `次のほりパワー ${g2.digPower} ＝ のこり${res.left}＋工房${res.koboPower}＋タイム${res.timePower}＋★${res.starPower}＋応援${cmp.cheer}＋基本${P.stages[1].carryDig}`);
    // スナップショットから復元すると完全一致
    const s2 = JSON.stringify(snap2);
    const g2b = C.createGame({ stage: 2, seed: 5, snapshot: JSON.parse(s2) });
    ok(C.hashGame(g2) === C.hashGame(g2b) && JSON.stringify(C.exportSnapshot(g2)) === s2 && JSON.stringify(C.exportSnapshot(g2b)) === s2, 'スナップショットから復元した盤面が完全一致（ハッシュ・書き出し直しも同じ）');
    const a1 = A.create('strategic', g2), a2 = A.create('strategic', g2b);
    for (let t = 0; t < 1500; t++) { if (g2.tick % 10 === 0) { a1.think(g2); a2.think(g2b); } C.step(g2); C.step(g2b); g2.events.length = 0; g2b.events.length = 0; }
    ok(C.hashGame(g2) === C.hashGame(g2b), `復元したゲームは同じ操作で同じ経過をたどる（1500tick 後 ${C.hashGame(g2).toString(16)}）`);
    // セーブ→ロード（localStorage の代わりに文字列で）
    const save = JSON.stringify({ campaign: { seed: 1, snap: snap2 } }), back = JSON.parse(save);
    ok(JSON.stringify(back.campaign.snap) === s2 && save.length < 30000, `セーブ→ロードで一致（${save.length} 文字）`);
    // 卵・サナギも引き継ぐ
    {
      const gg = C.createGame({ stage: 1, seed: 3 }); C.startInvasion(gg); gg.waveQueue = []; C.step(gg);
      const W = gg.W, x = gg.ent.x, y = 3;
      gg.monsters.push({ id: gg.nextId++, isMonster: true, kind: 'nejimushi', x, y, px: x, py: y, mvTick: 0, mvDur: 5, hp: 8, maxHp: 8, age: 0, life: 1500, satiety: 100, body: { iron: 3, charge: 0 }, state: 'egg', stateTicks: 40, evolveTo: null, moveCd: 5, atkT: 0, actT: 0, eatCd: 0, hungerT: 0, starveT: 0, eatenSince: 0, eatenTotal: 0, lastIdx: -1, dir: 2, stun: 0, slow: 0, burnLeft: 0, burnT: 0, burnDmg: 0, burnEvery: 0, eaten: false });
      gg.monsters.push({ id: gg.nextId++, isMonster: true, kind: 'nejimushi', x, y: 2, px: x, py: 2, mvTick: 0, mvDur: 5, hp: 15, maxHp: 15, age: 400, life: 1500, satiety: 50, body: { iron: 9, charge: 0 }, state: 'pupa', stateTicks: 60, evolveTo: 'tokage', moveCd: 5, atkT: 0, actT: 0, eatCd: 0, hungerT: 0, starveT: 0, eatenSince: 4, eatenTotal: 4, lastIdx: -1, dir: 2, stun: 0, slow: 0, burnLeft: 0, burnT: 0, burnDmg: 0, burnEvery: 0, eaten: false });
      gg.status = 'won'; gg.result = { stars: 3 };
      const sn = C.nextStageSnapshot(gg, 1), g3 = C.createGame({ stage: 2, seed: 1, snapshot: sn });
      const egg = g3.monsters.find(m => m.state === 'egg'), pupa = g3.monsters.find(m => m.state === 'pupa');
      ok(egg && egg.stateTicks === 40 && pupa && pupa.evolveTo === 'tokage' && pupa.stateTicks === 60, '卵・サナギも状態と残り時間ごと引き継ぐ');
      ok(sn.campaign.cheer === (P.campaign.carry.minTotal - 2) * P.campaign.carry.powerPerMissing, `いきもの が少ないと応援のほりパワー（2匹 → +${sn.campaign.cheer}）`);
    }
    // 多すぎる いきもの は上限まで減らす（養分は土へ返す＝増えない）
    {
      const gg = C.createGame({ stage: 1, seed: 4 }); gg.digPower = 999;
      for (let yy = 4; yy <= 30; yy++) C.dig(gg, gg.ent.x, yy);
      gg.monsters.length = 0;
      for (let k = 0; k < P.campaign.carry.maxTotal + 20; k++) gg.monsters.push({ id: gg.nextId++, isMonster: true, kind: k % 2 ? 'sabigoro' : 'hibana', x: gg.ent.x, y: 4 + (k % 26), px: 0, py: 0, mvTick: 0, mvDur: 5, hp: 4, maxHp: 4, age: k * 5, life: 900, satiety: 100, body: { iron: 2, charge: 2 }, state: 'normal', stateTicks: 0, evolveTo: null, moveCd: 5, atkT: 0, actT: 0, eatCd: 0, hungerT: 0, starveT: 0, eatenSince: 0, eatenTotal: 0, lastIdx: -1, dir: 2, stun: 0, slow: 0, burnLeft: 0, burnT: 0, burnDmg: 0, burnEvery: 0, eaten: false });
      gg.status = 'won'; gg.result = { stars: 1 };
      const n0 = C.nutrientTotal(gg);
      const sn = C.nextStageSnapshot(gg, 1), g4 = C.createGame({ stage: 2, seed: 1, snapshot: sn });
      if (P.monsterCommon.noCap) ok(sn.campaign.trimmed === 0, '上限なし：持ち越しで減らさない'); else
      ok(g4.monsters.length === P.campaign.carry.maxTotal && sn.campaign.trimmed === 20, `多すぎる いきもの は上限 ${P.campaign.carry.maxTotal} 匹まで（${sn.campaign.trimmed}匹が部品にもどる）`);
      const PP = makeParams('campaign.stageVeins=false;campaign.regrow.count=0');
      const gq = C.createGame({ stage: 1, seed: 4, params: PP, snapshot: C.exportSnapshot(gg) }); gq.status = 'won'; gq.result = { stars: 1 };
      const g5 = C.createGame({ stage: 2, seed: 1, params: PP, snapshot: C.nextStageSnapshot(gq, 1) });
      ok(C.nutrientTotal(g5) <= n0, `減らした いきもの の養分は土に返す（養分 ${n0} → ${C.nutrientTotal(g5)}、増えない）`);
    }
    ok(C.nextStageSnapshot(Object.assign(C.createGame({ stage: 6, seed: 1 }), { status: 'won' }), 1) === null, 'S6 の次はない（キャンペーンクリア）');
  }
  console.log('⑫ 宝箱の位置の確認（侵入前）');
  {
    const g = C.createGame({ stage: 1, seed: 2 });
    ok(C.masterEntDist(g) === g.P.grid.preDugLen, `入口から匠までの通路の距離（はじめは ${C.masterEntDist(g)}）`);
    g.tick = g.P.prepTicks - 2; ok(!C.prepEndsNext(g), '準備の残り2tick：まだ');
    g.tick = g.P.prepTicks - 1; ok(C.prepEndsNext(g), '準備の残り1tick：次の step で侵入が始まる（UI はここで止めて確認を出す）');
    g.digPower = 99; for (let y = 4; y <= 12; y++) C.dig(g, g.ent.x, y);
    C.startInvasion(g); g.waveQueue = [{ at: 50, unit: 'wolf', wave: 2, hpMul: 1, atkMul: 1 }];
    const ne = C.nextEntry(g);
    ok(ne && ne.wave === 2 && ne.inTicks === 50, `ウェーブの合間：次の挑戦者（WAVE ${ne && ne.wave}、あと ${ne && ne.inTicks}tick）`);
    const r1 = C.moveMaster(g, g.ent.x, 12, { teleport: true });
    ok(r1.ok && r1.teleport && g.master.y === 12 && C.masterEntDist(g) === 12, '合間（挑戦者がいない）は確認から瞬間移動できる');
    C.run(g, 51);
    const r2 = C.moveMaster(g, g.ent.x, 6, { teleport: true });
    ok(!r2.ok && r2.reason === 'busy' && g.master.y === 12, '[v2.1] ひよっこが塔の中にいるときは宝箱を置き直せない');
  }
  console.log('⑬ [v2.1] 宝箱（自分で歩かない）と 初代マイスターのスキル');
  {
    const P = C.PARAMS;
    ok(P.stages.every(sd => P.founders[sd.founder]) && P.founders[P.endless.founder], '全ステージに試練の担当がいる');
    // 落ちた宝箱はその場に残る
    const g = C.createGame({ stage: 1, seed: 5 });
    g.digPower = 99; for (let y = 4; y <= 14; y++) C.dig(g, g.ent.x, y);
    C.moveMaster(g, g.ent.x, 14); C.startInvasion(g); g.waveQueue = [{ at: 9999, unit: 'wolf', wave: 2, hpMul: 1, atkMul: 1 }];
    const ma = g.master; ma.state = 'dropped'; ma.stun = 2; ma.x = g.ent.x; ma.y = 8; ma.px = ma.x; ma.py = 8;
    C.run(g, 40);
    ok(ma.state === 'idle' && ma.x === g.ent.x && ma.y === 8 && ma.homeY === 8, `落ちた宝箱はその場に置かれたまま（y=${ma.y}、置き場所 y=${ma.homeY}）`);
    // 各スキル
    const mk = (f) => {
      const h = C.createGame({ stage: 1, seed: 6, founder: f });
      h.digPower = 99; for (let y = 4; y <= 14; y++) C.dig(h, h.ent.x, y);
      C.startInvasion(h); h.waveQueue = [{ at: 0, unit: 'gorilla', wave: 1, hpMul: 1, atkMul: 1 }];
      C.run(h, 30); h.events.length = 0; return h;
    };
    const k = mk('kura'), it0 = k.intruders[0];
    ok(k.founder === 'kura' && it0, 'founder 指定でその人が担当');
    ok(C.useSkill(k).ok && k.skillKind === 'kura' && k.skillTicks === P.founders.kura.ticks && !C.useSkill(k).ok, 'クーラ：1回だけ使える');
    ok(k.events.some(e => e.type === 'skill' && e.founder === 'kura' && e.line), 'スキルのイベント（カットイン用：担当・セリフ）');
    const sh = mk('shadow'); const it1 = sh.intruders[0]; it1.ts.first = true;
    const a0 = (() => { let s = 0; for (let i = 0; i < 50; i++) s += C.intruderAtkBase(sh, it1); return s; })();
    C.useSkill(sh); const a1 = (() => { let s = 0; for (let i = 0; i < 50; i++) s += C.intruderAtkBase(sh, it1); return s; })();
    ok(a1 < a0 * 0.7, `シャドー：ひよっこの攻撃が下がる（${(a1 / a0).toFixed(2)}倍）`);
    const so = mk('soul'); const it2 = so.intruders[0], hp0 = it2.hp; C.useSkill(so);
    ok(it2.hp < hp0, `ソウル：鬼火でダメージ（HP ${hp0}→${it2.hp}）`);
    const fa = mk('fairy'); for (const m of fa.monsters) m.hp = 1; C.useSkill(fa);
    ok(fa.monsters.every(m => m.state !== 'normal' || m.hp === m.maxHp), 'フェアリー：サビ全回復');
    ok(C.createGame({ stage: 'endless', seed: 1 }).founder === P.endless.founder, '無限の試練の最初の担当');
  }
  // [v2.3] 試練の強化
  console.log('⑭ 試練の強化（サビのLV・ハンマー育成・セーブ・やり直し・ハンマーの保存）');
  {
    const P0 = C.PARAMS;
    // LV で数値が上がる
    const u = C.newUpg(P0);
    let r = C.upgPour(P0, u, 'mon', 'nejimushi', P0.upgrade.cost[2][0]);
    ok(r.ups === 1 && u.mon.nejimushi.lv === 2 && u.mon.nejimushi.pts === 0, `必要量（${P0.upgrade.cost[2][0]}）注ぐと LV2`);
    const ga = C.createGame({ stage: 1, seed: 3 }), gb = C.createGame({ stage: 1, seed: 3, upg: u });
    ok(gb.um.nejimushi.hp > ga.um.nejimushi.hp && gb.um.nejimushi.atk > ga.um.nejimushi.atk, `LV2 で HP・攻撃の倍率が上がる（×${gb.um.nejimushi.hp.toFixed(2)}）`);
    const tot = P0.upgrade.cost[1].reduce((a, b) => a + b, 0);
    const u2 = C.newUpg(P0); r = C.upgPour(P0, u2, 'mon', 'sabigoro', tot + 50);
    ok(u2.mon.sabigoro.lv === P0.upgrade.maxLv[1] && r.used === tot, `最大LV（${P0.upgrade.maxLv[1]}）でとまる・使ったのは ${r.used}（余りは使わない）`);
    // 新しく生まれる個体と、すでにいる個体（HP割合を保つ）
    const g1 = C.createGame({ stage: 1, seed: 5, params: makeParams('grid.w=17;grid.h=24') });
    g1.digPower = 99;
    g1.iron[5 * g1.W + g1.ent.x] = P0.dig.t2; g1.charge[5 * g1.W + g1.ent.x] = 0;
    C.dig(g1, g1.ent.x, 4); C.dig(g1, g1.ent.x, 5);
    const w0 = g1.monsters.find(m => m.kind === 'nejimushi');
    ok(!!w0 && w0.maxHp === P0.monsters.nejimushi.hp, 'LV1 のボルトワームは基本のHP');
    w0.hp = Math.round(w0.maxHp / 2);
    const pw = g1.digPower, uu = C.normUpg(P0, g1.upg); C.upgPour(P0, uu, 'mon', 'nejimushi', 2);
    const ar = C.applyUpgGame(g1, uu);
    ok(ar.ok && g1.digPower === pw - 2 && w0.maxHp === Math.round(P0.monsters.nejimushi.hp * g1.um.nejimushi.hp) && Math.abs(w0.hp / w0.maxHp - 0.5) < 0.05, `すでにいる個体も強化（HP ${w0.hp}/${w0.maxHp}・割合を保つ）、ハンマー -2`);
    ok(!C.applyUpgGame(g1, (() => { const x = C.normUpg(P0, g1.upg); C.upgPour(P0, x, 'mon', 'golem', 999); x.spent += 9999; return x; })()).ok, 'ハンマーが足りない強化は反映しない');
    // ハンマー育成
    const uh = C.newUpg(P0); C.upgPour(P0, uh, 'ham', 'rock', P0.upgrade.ham.rock.cost[0]); C.upgPour(P0, uh, 'ham', 'reward', P0.upgrade.ham.reward.cost[0]); C.upgPour(P0, uh, 'ham', 'bag', P0.upgrade.ham.bag.cost[0]);
    ok(C.rockCostOf(P0, uh) === P0.dig.cost.rock - 1 && C.rewardBonus(P0, uh, false) === 1 && C.bagBonus(P0, uh) === P0.upgrade.ham.bag.per, `岩くだきLV2：岩 ${C.rockCostOf(P0, uh)}・回収LV2：+${C.rewardBonus(P0, uh)}・袋LV2：+${C.bagBonus(P0, uh)}`);
    const gr = C.createGame({ stage: 1, seed: 5, params: makeParams('grid.w=17;grid.h=24'), upg: uh });
    gr.cells[4 * gr.W + gr.ent.x] = C.T.ROCK; gr.digPower = 10;
    ok(C.canDig(gr, gr.ent.x, 4).cost === P0.dig.cost.rock - 1, '岩のコストが下がる（canDig）');
    // キャンペーン：強化 → スナップショット → セーブ → ロードで一致、ハンマーは注いだ分だけ減る
    let s1 = null, gw = null;
    for (let sd = 1; sd < 30; sd++) { s1 = C.campaignStart(sd); const rr = playOne(1, 'strategic', sd, { snapshot: s1, keepGame: true }); if (rr.status === 'won') { gw = rr.game; break; } }
    const pre = C.nextStageSnapshot(gw, 77);
    const plan = A.planUpgrade('strategic', P0, pre.upg, pre.digPower, { stage: 2, counts: A.countKinds(pre.monsters) }, 1);
    const post = C.upgradeSnapshot(pre, plan, P0);
    const spent = plan.spent - C.normUpg(P0, pre.upg).spent;
    ok(spent > 0 && post.digPower === pre.digPower - spent, `強化でハンマーが注いだ分だけ減る（${pre.digPower} → ${post.digPower}、注いだ ${spent}。増えない）`);
    const back = JSON.parse(JSON.stringify({ v: 1, seed: 1, snap: post, pre }));
    ok(JSON.stringify(back.snap.upg) === JSON.stringify(post.upg), 'セーブ→ロードで LV が一致');
    const gL = C.createGame({ stage: 2, seed: 9, snapshot: back.snap });
    ok(C.KINDS.every(k => gL.um[k].lv === plan.mon[k].lv) && gL.upg.ham.bag.lv === plan.ham.bag.lv, 'ロードしたゲームに LV が反映される');
    const idx = { kind: 1, hp: 4, maxHp: 5, state: 11, form: 17 };
    const upK = C.KINDS.find(k => plan.mon[k].lv > 1 && !P0.monsters[k].moss && post.monsters.some(r => r[idx.kind] === k && r[idx.state] === 0 && !r[idx.form]));
    if (upK) { const row = post.monsters.find(r => r[idx.kind] === upK && r[idx.state] === 0 && !r[idx.form]); ok(row[idx.maxHp] === Math.round(P0.monsters[upK].hp * C.monMul(P0, plan, upK).hp), `引き継いだ ${P0.monsters[upK].name} の最大HPも LV${plan.mon[upK].lv} に（${row[idx.maxHp]}）`); }
    // やり直し：同じスナップショット（強化のあと）から始めると同じ LV・同じハンマー。強化の前（pre）からは LV1 とハンマー全部
    const gR = C.createGame({ stage: 2, seed: 10, snapshot: post }), gP = C.createGame({ stage: 2, seed: 10, snapshot: pre });
    ok(gR.digPower === post.digPower && JSON.stringify(gR.upg) === JSON.stringify(C.normUpg(P0, post.upg)), 'やり直し：ステージ前の強化結果のまま');
    ok(gP.digPower === pre.digPower && C.KINDS.every(k => gP.um[k].lv === 1), '強化からやり直す：強化の前にもどる（ハンマーも全部もどる）');
    // 次のステージへ：袋の分だけ基本が増える（強化は引き継ぐ）
    const pBag = C.upgradeSnapshot(pre, uh, P0);
    const gB = C.createGame({ stage: 2, seed: 4, snapshot: pBag });
    gB.status = 'won'; gB.result = { stars: 1 };
    const n3 = C.nextStageSnapshot(gB, 5), gN = C.createGame({ stage: 2, seed: 4, snapshot: pre }); gN.status = 'won'; gN.result = { stars: 1 };
    const n3b = C.nextStageSnapshot(gN, 5);
    ok(n3.campaign.bag === P0.upgrade.ham.bag.per && n3.digPower - n3b.digPower === P0.upgrade.ham.bag.per - (pre.digPower - pBag.digPower) && JSON.stringify(n3.upg) === JSON.stringify(pBag.upg), `ハンマー袋：次のステージの基本 +${n3.campaign.bag}・LV は引き継ぐ`);
    // random AI は予算を超えない・none は何もしない
    let okb = true; for (let i = 0; i < 50; i++) { const pu = A.planUpgrade('random', P0, pre.upg, 20, { stage: 2, counts: {} }, i); if (pu.spent > 20) okb = false; }
    ok(okb && A.planUpgrade('none', P0, null, 50, {}, 1).spent === 0, 'random は予算内・none は割り振らない');
    // 無限の試練：ボスを倒すと強化のフラグ
    const ge = C.createGame({ stage: 'endless', seed: 2 }); C.startInvasion(ge);
    const boss = { unit: 'verdict', at: 0, wave: 1, hpMul: 0.01, atkMul: 0 }; ge.waveQueue.unshift(boss);
    for (let t = 0; t < 5 && !ge.intruders.length; t++) C.step(ge);
    const bi = ge.intruders.find(it => it.isBoss); if (bi) bi.hp = 0; C.step(ge);
    ok(ge.upgDue === 1, '無限の試練：ボスを倒すと強化画面のフラグ');
  }
  console.log(fail ? `\nセルフテスト: ${fail} 件失敗` : '\nセルフテスト: すべて成功');
  return fail;
}

function diagLine(s) {
  const ks = Object.entries(s.kindsAtInv).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}:${v.toFixed(1)}`).join(' ');
  let t = `      ↳ 侵入時内訳 ${ks} ／ 侵入中の平均ほりパワー残 ${s.invPower.toFixed(1)} ／ 終了時残 ${s.digLeft.toFixed(1)} ／ 全試合平均 ${s.avgMinAll.toFixed(2)}分`;
  if (s.stage === 'END') t += ` ／ wave p25-p75 W${s.waveP25}-W${s.waveP75}`;
  return t;
}
function anomLine(s) {
  if (!s.anomalies) return '      ↳ 異常なし';
  return `      ↳ 異常 ${s.anomalies} 件 ${JSON.stringify(s.anomalyTypes)}  例: ${s.anomalyFirst}`;
}

function main() {
  const o = parseArgs(process.argv);
  if (o.selftest) { process.exit(selftest() ? 1 : 0); }
  if (o.bench) { bench(Number(o.bench) || 150); return; }
  if (o.campaign) {
    const runs = Number(o.runs || o.n || 50), seed = Number(o.seed || 1);
    const params = (o.set || o.pfile) ? makeParams(o.set, o.pfile) : undefined;
    const t0 = Date.now();
    for (const ai of String(o.ai || o.ais || 'strategic').split(',')) {
      const outs = [];
      for (let i = 0; i < runs; i++) outs.push(playCampaign(ai, seed + i, { params, founder: o.skill, check: !!o.check, noUpg: !!o.noupg, maxRetry: o.retry != null ? Number(o.retry) : 2 }));
      console.log(summarizeCampaign(ai, outs).text);
      if (o.check) { const an = []; for (const x of outs) an.push(...x.anomalies); console.log(an.length ? `異常 ${an.length} 件 例: S${an[0].stage} ${an[0].type} ${an[0].msg}` : '異常チェック: 異常なし'); }
      if (o.verbose) for (const x of outs) console.log(`  seed ${x.seed}: reached S${x.reached} ${x.cleared ? 'CLEAR' : ''} ` + x.stages.map(s => `S${s.stage}${s.try ? 'r' + s.try : ''}:${s.won ? 'W' : 'L'}(P${s.digStart}→${s.digLeft} m${s.monStart}→${s.monEnd}${s.rank ? ' ' + s.rank : ''})`).join(' '));
    }
    console.log(`(${((Date.now() - t0) / 1000).toFixed(1)}s)`);
    return;
  }
  const runs = Number(o.runs || o.n || 200), seed = Number(o.seed || 1);
  const t0 = process.hrtime.bigint();
  const lines = [];
  let params;
  if (o.set || o.pfile) {
    params = makeParams(o.set, o.pfile);
    if (o.pfile) console.log('PARAMS パッチ: ' + o.pfile);
    if (o.set) console.log('PARAMS 上書き: ' + o.set);
  }
  const opt = { check: !!o.check, params, founder: o.skill, noUpg: !!o.noupg };
  console.log(header());
  let stages, ais;
  if (o.all) { stages = [1, 2, 3, 4, 5, 6, 'endless']; ais = A.NAMES; }
  else {
    stages = String(o.stage || o.stages || 1).split(',').map(x => x === 'endless' || x === 'E' ? 'endless' : Number(x));
    ais = o.ai ? String(o.ai).split(',') : ['strategic'];
  }
  if (o.ais) ais = String(o.ais).split(',');
  if (o.stages) stages = String(o.stages).split(',').map(x => x === 'endless' || x === 'E' ? 'endless' : Number(x));
  let anomTotal = 0;
  for (const st of stages) {
    for (const ai of ais) {
      const rs = runBatch(st, ai, runs, seed, Object.assign({ keepLog: !!o.verbose }, opt));
      const s = summarize(st, ai, rs);
      console.log(row(s)); lines.push(s);
      if (o.diag) console.log(diagLine(s));
      if (o.check) { console.log(anomLine(s)); anomTotal += s.anomalies; }
      if (o.verbose) for (const r of rs) console.log(`  seed ${r.seed}: ${r.status} tick ${r.tick} kills ${r.kills} retreats ${r.retreats} popAtInv ${r.popAtInv} maxPop ${r.maxPop} lossBy ${r.lossBy || '-'} wave ${r.wave}` + (r.anomalies.length ? ' ANOM ' + r.anomalies.map(a => a.type + ':' + a.msg).join(' | ') : ''));
    }
  }
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  console.log(`(${(ms / 1000).toFixed(1)}s, runs=${runs}, seed=${seed}〜)`);
  if (o.check) console.log(anomTotal ? `異常チェック: ${anomTotal} 件` : '異常チェック: 異常なし');
  if (o.csv) {
    const keys = Object.keys(lines[0]).filter(k => typeof lines[0][k] !== 'object');
    fs.writeFileSync(o.csv, keys.join(',') + '\n' + lines.map(l => keys.map(k => JSON.stringify(l[k])).join(',')).join('\n') + '\n');
    console.log('CSV 書き出し: ' + o.csv);
  }
  if (o.check && anomTotal && o.strict) process.exit(2);
}

if (require.main === module) main();
module.exports = { playOne, summarize, runBatch, makeParams, checkState, playCampaign, summarizeCampaign };
