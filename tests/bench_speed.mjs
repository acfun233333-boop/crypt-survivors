// Reproducible BEFORE vs AFTER hot-path benchmark + exact equivalence check
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { CryptSurvivorsGame, SpatialGrid } from '../js/game.js';
import { defaultProfile } from '../js/save.js';
import { SeededRNG } from '../js/rng.js';
import { WEAPONS } from '../js/data.js';

// --- Faithful baseline reference implementations from git HEAD (pre-optimization) ---
function baselineNearestEnemies(enemies, x, y, count, maxDist) {
  const list = [];
  for (const e of enemies) {
    if (e.hp <= 0) continue;
    const d = Math.hypot(e.x - x, e.y - y);
    if (d <= maxDist) list.push({ e, d });
  }
  list.sort((a, b) => a.d - b.d);
  return list.slice(0, count).map((i) => i.e);
}

function baselineUpdateProjectiles(enemies, projectiles, dt) {
  let hits = 0;
  for (let i = projectiles.length - 1; i >= 0; i--) {
    const pr = projectiles[i];
    pr.x += pr.vx * dt;
    pr.y += pr.vy * dt;
    pr.life -= dt;
    if (pr.life <= 0) { projectiles.splice(i, 1); continue; }
    let remove = false;
    for (const e of enemies) {
      if (e.hp <= 0 || pr.hitSet.has(e)) continue;
      if (Math.hypot(e.x - pr.x, e.y - pr.y) < e.radius + pr.radius) {
        pr.hitSet.add(e);
        hits++;
        pr.pierce -= 1;
        if (pr.pierce <= 0) { remove = true; break; }
      }
    }
    if (remove) projectiles.splice(i, 1);
  }
  return hits;
}

function baselineSimStep(state, dt) {
  const { enemies, projectiles, player } = state;
  state.time += dt;
  // Orbiting orbs O(5 * N) with dynamic string key `orb_${i}` & Math.hypot
  state.orbAngle += dt * 4.8;
  for (let i = 0; i < 5; i++) {
    const a = state.orbAngle + (i * Math.PI * 2) / 5;
    const ox = player.x + Math.cos(a) * 78;
    const oy = player.y + Math.sin(a) * 78;
    for (const e of enemies) {
      if (e.hp <= 0) continue;
      const key = `orb_${i}`;
      if ((e[key] || 0) > state.time) continue;
      if (Math.hypot(e.x - ox, e.y - oy) < e.radius + 14) {
        e[key] = state.time + 0.32;
        e.hp -= 1;
      }
    }
  }
  // Fire targeting query + blade/frost O(N) scans
  const targets = baselineNearestEnemies(enemies, player.x, player.y, 4, 340);
  if (targets.length) state.sink += targets.length;
  for (const e of enemies) {
    if (e.hp > 0 && Math.hypot(e.x - player.x, e.y - player.y) <= 150 + e.radius) e.flash = 0.09;
  }
  // Projectiles O(P * N)
  state.sink += baselineUpdateProjectiles(enemies, projectiles, dt);
  // Enemy movement with per-enemy Math.pow(0.001, dt) & Math.hypot
  for (let i = enemies.length - 1; i >= 0; i--) {
    const e = enemies[i];
    const dx = player.x - e.x;
    const dy = player.y - e.y;
    const dist = Math.hypot(dx, dy) || 1;
    e.vx = (dx / dist) * e.speed + e.kbX;
    e.vy = (dy / dist) * e.speed + e.kbY;
    e.kbX *= Math.pow(0.001, dt);
    e.kbY *= Math.pow(0.001, dt);
    e.x += e.vx * dt;
    e.y += e.vy * dt;
    if (i > 0) {
      const other = enemies[i - 1];
      const sx = e.x - other.x, sy = e.y - other.y;
      const sd = Math.hypot(sx, sy), minD = e.radius + other.radius;
      if (sd > 0.01 && sd < minD) {
        const push = (minD - sd) * 0.35;
        e.x += (sx / sd) * push;
        e.y += (sy / sd) * push;
      }
    }
  }
}

function baselineDrawFloor(ctx, camX, camY, width, height) {
  const WORLD_TILE = 48;
  const startX = Math.floor((camX - width / 2) / WORLD_TILE) - 1;
  const endX = Math.ceil((camX + width / 2) / WORLD_TILE) + 1;
  const startY = Math.floor((camY - height / 2) / WORLD_TILE) - 1;
  const endY = Math.ceil((camY + height / 2) / WORLD_TILE) + 1;
  for (let ty = startY; ty <= endY; ty++) {
    for (let tx = startX; tx <= endX; tx++) {
      const px = tx * WORLD_TILE, py = ty * WORLD_TILE;
      const hash = Math.abs(Math.imul(tx * 374761393 + ty * 668265263, 1274126177)) % 100;
      ctx.fillStyle = (tx + ty) % 2 === 0 ? '#141726' : '#111421';
      ctx.fillRect(px, py, WORLD_TILE, WORLD_TILE);
      ctx.strokeStyle = '#1d2236';
      ctx.lineWidth = 1;
      ctx.strokeRect(px + 0.5, py + 0.5, WORLD_TILE - 1, WORLD_TILE - 1);
      if (hash < 9) {
        ctx.fillStyle = '#232942';
        ctx.fillRect(px + 10, py + 14, 12, 2);
        ctx.fillRect(px + 20, py + 16, 6, 2);
      } else if (hash === 42) {
        ctx.fillStyle = 'rgba(139, 92, 246, 0.14)';
        ctx.fillRect(px + 18, py + 18, 12, 12);
        ctx.fillStyle = 'rgba(56, 189, 248, 0.18)';
        ctx.fillRect(px + 22, py + 22, 4, 4);
      }
    }
  }
}

function makeEnemies(n, seed) {
  const rng = new SeededRNG(seed);
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = rng.range(0, Math.PI * 2);
    const r = rng.range(45, 520);
    out.push({
      id: i, type: 'skeleton', x: Math.cos(a) * r, y: Math.sin(a) * r,
      vx: 0, vy: 0, kbX: 0, kbY: 0, hp: 1e6, maxHp: 1e6,
      speed: 68, dmg: 0, xp: 10, radius: 13, color: '#e2e8f0',
      ranged: false, shootCd: 99, isElite: false, isBoss: false,
      flash: 0, chill: 0, anim: 0, orbHits: new Float64Array(5)
    });
  }
  return out;
}

// --- 1. Verify exact numerical/functional equivalence BEFORE benchmarking ---
{
  const enemies = makeEnemies(160, 'EQUIV-1');
  const grid = new SpatialGrid();
  grid.rebuild(enemies);
  const rng = new SeededRNG('EQUIV-Q');
  for (let q = 0; q < 200; q++) {
    const qx = rng.range(-400, 400), qy = rng.range(-400, 400);
    const k = rng.int(1, 6), maxDist = rng.range(60, 400);
    const ref = baselineNearestEnemies(enemies, qx, qy, k, maxDist);
    const opt = grid.nearestK(qx, qy, k, maxDist);
    assert.equal(opt.length, ref.length, `nearestK length mismatch on q=${q}`);
    for (let i = 0; i < ref.length; i++) {
      const dRef = (ref[i].x - qx) ** 2 + (ref[i].y - qy) ** 2;
      const dOpt = (opt[i].x - qx) ** 2 + (opt[i].y - qy) ** 2;
      assert.ok(Math.abs(dRef - dOpt) < 1e-9, `nearestK distance mismatch at rank ${i}`);
    }
    const r = rng.range(20, 220);
    const refSet = new Set(enemies.filter((e) => (e.x - qx) ** 2 + (e.y - qy) ** 2 <= (r + e.radius) ** 2));
    const optSet = new Set();
    let visits = 0;
    grid.queryCircle(qx, qy, r, true, (e) => { optSet.add(e); visits++; });
    assert.equal(visits, optSet.size, 'queryCircle visited duplicate enemy');
    assert.equal(optSet.size, refSet.size, 'queryCircle size mismatch');
    for (const e of refSet) assert.ok(optSet.has(e), 'queryCircle missed enemy');
  }
  console.log('Equivalence check: PASS (200 randomized nearestK + queryCircle oracle checks)');
}

// --- 2. Benchmark Hot Path 1: Nearest-K targeting (20,000 queries on 160 enemies) ---
{
  const enemies = makeEnemies(160, 'BENCH-NEAR');
  const grid = new SpatialGrid();
  grid.rebuild(enemies);
  const Q = 20000;

  // Warmup
  for (let i = 0; i < 500; i++) {
    baselineNearestEnemies(enemies, 0, 0, 4, 340);
    grid.nearestK(0, 0, 4, 340);
  }

  let s1 = 0;
  const t0 = performance.now();
  for (let i = 0; i < Q; i++) s1 += baselineNearestEnemies(enemies, (i & 31) - 16, ((i * 7) & 31) - 16, 4, 340).length;
  const baseMs = performance.now() - t0;

  let s2 = 0;
  const t1 = performance.now();
  for (let i = 0; i < Q; i++) s2 += grid.nearestK((i & 31) - 16, ((i * 7) & 31) - 16, 4, 340).length;
  const optMs = performance.now() - t1;

  assert.equal(s1, s2);
  console.log(`[1] nearestK (20k x 160):    BEFORE=${baseMs.toFixed(2)} ms | AFTER=${optMs.toFixed(2)} ms | Speedup=${(baseMs / optMs).toFixed(1)}x`);
}

// --- 3. Benchmark Hot Path 2: Projectile-vs-Enemy collisions (2,000 ticks x 40 proj x 160 enemies) ---
{
  const TICKS = 2000, PROJS = 40;
  const baseEnemies = makeEnemies(160, 'BENCH-PROJ');
  const makeProjs = (useSet) => Array.from({ length: PROJS }, (_, i) => {
    const a = (i / PROJS) * Math.PI * 2;
    return {
      kind: 'bolt', x: Math.cos(a) * 200, y: Math.sin(a) * 200,
      vx: 0.05, vy: 0.05, dmg: 1, radius: 5, blastRadius: 0,
      pierce: 4, life: 9999, color: '#a78bfa',
      ...(useSet ? { hitSet: new Set() } : { h0: null, h1: null, h2: null })
    };
  });

  const baseProjs = makeProjs(true);
  const t0 = performance.now();
  let bHits = 0;
  for (let t = 0; t < TICKS; t++) {
    bHits += baselineUpdateProjectiles(baseEnemies, baseProjs, 0.016);
    for (const pr of baseProjs) { pr.pierce = 4; pr.hitSet.clear(); }
  }
  const baseMs = performance.now() - t0;

  const g = new CryptSurvivorsGame();
  g.startRun(defaultProfile(), { dailySeed: 'BENCH-PROJ', headless: true });
  g.enemies = makeEnemies(160, 'BENCH-PROJ');
  g.syncGrid();
  g.projectiles = makeProjs(false);
  const t1 = performance.now();
  for (let t = 0; t < TICKS; t++) {
    g._updateProjectiles(0.016);
    for (const pr of g.projectiles) { pr.pierce = 4; pr.h0 = pr.h1 = pr.h2 = null; pr.hitSet = undefined; }
  }
  const optMs = performance.now() - t1;
  console.log(`[2] projectiles (2k x 40):   BEFORE=${baseMs.toFixed(2)} ms | AFTER=${optMs.toFixed(2)} ms | Speedup=${(baseMs / optMs).toFixed(1)}x (bHits=${bHits})`);
}

// --- 4. Benchmark Hot Path 3: Full Simulation Loop (2,000 ticks x 160 enemies x all evolved weapons) ---
{
  const TICKS = 2000;
  const baseState = {
    time: 0, orbAngle: 0, sink: 0,
    player: { x: 0, y: 0 },
    enemies: makeEnemies(160, 'BENCH-SIM'),
    projectiles: Array.from({ length: 30 }, (_, i) => ({
      kind: 'bolt', x: Math.cos(i) * 180, y: Math.sin(i) * 180,
      vx: 0.05, vy: 0.05, radius: 7, pierce: 999999, life: 9999, hitSet: new Set()
    }))
  };
  const t0 = performance.now();
  for (let t = 0; t < TICKS; t++) {
    baselineSimStep(baseState, 0.016);
    for (const pr of baseState.projectiles) pr.hitSet.clear();
  }
  const baseMs = performance.now() - t0;

  const g = new CryptSurvivorsGame();
  g.startRun(defaultProfile(), { dailySeed: 'BENCH-SIM', headless: true });
  g.enemies = makeEnemies(160, 'BENCH-SIM');
  g.syncGrid();
  g.player.weapons = Object.fromEntries(Object.keys(WEAPONS).map((k) => [k, { level: 5, cd: 0.1, evolved: true }]));
  const t1 = performance.now();
  for (let t = 0; t < TICKS; t++) {
    g.player.invuln = 9999;
    g.update(0.016);
  }
  const optMs = performance.now() - t1;
  console.log(`[3] full sim (2k x 160):     BEFORE=${baseMs.toFixed(2)} ms | AFTER=${optMs.toFixed(2)} ms | Speedup=${(baseMs / optMs).toFixed(1)}x`);
}

// --- 5. Benchmark Hot Path 4: Floor Canvas Draw-Call Reduction (1,000 frames @ 1920x1080) ---
{
  const makeCountingCtx = () => ({
    calls: 0, fillStyle: '', strokeStyle: '', lineWidth: 1,
    fillRect() { this.calls++; },
    strokeRect() { this.calls++; },
    beginPath() { this.calls++; },
    moveTo() {}, lineTo() {},
    stroke() { this.calls++; },
    createPattern(c, rep) { return { c, rep }; }
  });

  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement: () => ({ width: 0, height: 0, getContext: () => makeCountingCtx() })
  };

  const cBase = makeCountingCtx();
  const t0 = performance.now();
  for (let f = 0; f < 1000; f++) baselineDrawFloor(cBase, f * 3, f * 2, 1920, 1080);
  const baseMs = performance.now() - t0;

  const cOpt = makeCountingCtx();
  const g = new CryptSurvivorsGame();
  g.width = 1920; g.height = 1080;
  g._drawCryptFloor(cOpt); // build cached pattern once (frame 0)
  cOpt.calls = 0;
  const t1 = performance.now();
  for (let f = 0; f < 1000; f++) { g.cam.x = f * 3; g.cam.y = f * 2; g._drawCryptFloor(cOpt); }
  const optMs = performance.now() - t1;

  globalThis.document = prevDoc;
  console.log(`[4] floor render (1k @1080p): BEFORE=${baseMs.toFixed(2)} ms (${(cBase.calls / 1000).toFixed(0)} calls/f) | AFTER=${optMs.toFixed(2)} ms (${(cOpt.calls / 1000).toFixed(0)} calls/f) | Speedup=${(baseMs / optMs).toFixed(1)}x (${(cBase.calls / cOpt.calls).toFixed(0)}x fewer draw calls)`);
}
