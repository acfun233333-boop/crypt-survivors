// Deterministic Zero-Dependency Property-Based Test Suite (Mulberry32 PRNG + Counterexample Shrinker)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { hashString, getDailySeedString, SeededRNG } from '../js/rng.js';
import { WEAPONS, PASSIVES, ENEMY_TYPES, BOSS_SPAWN_TIME, MAX_WEAPONS, MAX_PASSIVES, xpForLevel } from '../js/data.js';
import {
  HEROES, META_UPGRADES, defaultProfile, validateAndMigrate, loadProfile, saveProfile,
  recordRunResult, getUpgradeCost, getCheapestAffordableUpgrade, calcPowerScore, buildLeaderboard, escapeHtml
} from '../js/save.js';
import { CryptSurvivorsGame, SpatialGrid } from '../js/game.js';
import { createSpriteBank } from '../js/sprites.js';
import { SoundEngine } from '../js/audio.js';
import { formatTime, renderLeaderboardRowsHtml } from '../js/main.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// --- Minimal zero-dependency Property-Based Testing engine with deterministic PRNG & shrinking ---
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shrinkNum(n) {
  if (!Number.isFinite(n) || n === 0) return [];
  const cands = [0];
  if (n < 0) cands.push(-n);
  const half = Math.trunc(n / 2);
  if (half !== n && half !== 0) cands.push(half);
  const step = n > 0 ? n - 1 : n + 1;
  if (step !== n && step !== 0) cands.push(step);
  return cands;
}

function shrinkArray(arr) {
  const out = [];
  if (arr.length > 0) {
    out.push([]);
    if (arr.length > 1) {
      out.push(arr.slice(0, arr.length >> 1));
      out.push(arr.slice(arr.length >> 1));
      out.push(arr.slice(0, -1));
    }
  }
  return out;
}

function forAll({ seed = 0xC0FFEE, trials = 120, gen, shrink = () => [] }, prop) {
  const rand = mulberry32(seed);
  for (let i = 0; i < trials; i++) {
    const sample = gen(rand, i);
    try {
      prop(sample, i);
    } catch (err) {
      let minimal = sample;
      let minErr = err;
      for (let round = 0; round < 32; round++) {
        let improved = false;
        for (const cand of shrink(minimal)) {
          try {
            prop(cand, i);
          } catch (e2) {
            minimal = cand;
            minErr = e2;
            improved = true;
            break;
          }
        }
        if (!improved) break;
      }
      throw new Error(`Property failed on trial ${i} (shrunk counterexample: ${JSON.stringify(minimal)}): ${minErr.message}`);
    }
  }
}

function makeMemoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    deleteKey: (k) => m.delete(k),
    corruptKey: (k, raw) => m.set(k, raw)
  };
}

// =========================================================================
// 1. SeededRNG & Hash Determinism, Edge Seeds (0, negative, Unicode, wrap)
// =========================================================================
test('PBT-1: SeededRNG determinism, [0,1) bounds, int ordering, empty pick, and 0-seed fix', () => {
  // Explicit regression: seed 0 must be deterministic (historical bug: 0 || Date.now())
  const r0a = new SeededRNG(0);
  const r0b = new SeededRNG(0);
  assert.equal(r0a.seedLabel, '0');
  for (let i = 0; i < 50; i++) assert.equal(r0a.next(), r0b.next());

  // Empty / undefined / null seeds fall back gracefully without throwing
  for (const s of ['', null, undefined]) {
    const r = new SeededRNG(s);
    const v = r.next();
    assert.ok(v >= 0 && v < 1);
  }
  assert.equal(new SeededRNG('empty').pick([]), undefined);

  // Property: arbitrary ASCII + Unicode + numeric seeds produce identical streams in [0,1)
  const alphabet = 'abcXYZ0123-_=+!@#中文⚔🔥\u0000\uffff';
  forAll({
    seed: 101,
    trials: 150,
    gen: (r, i) => {
      if (i === 0) return 0;
      if (i === 1) return -0;
      if (i === 2) return -999999;
      if (i === 3) return Number.MAX_SAFE_INTEGER;
      const len = 1 + Math.floor(r() * 24);
      let s = '';
      for (let k = 0; k < len; k++) s += alphabet[Math.floor(r() * alphabet.length)];
      return s;
    }
  }, (seedVal) => {
    const a = new SeededRNG(seedVal);
    const b = new SeededRNG(seedVal);
    assert.equal(hashString(String(seedVal)) >>> 0, hashString(String(seedVal)));
    for (let step = 0; step < 30; step++) {
      const va = a.next(), vb = b.next();
      assert.equal(va, vb);
      assert.ok(Number.isFinite(va) && va >= 0 && va < 1);
    }
    const lo = -50 + Math.floor(a.next() * 100);
    const hi = -50 + Math.floor(a.next() * 100);
    const iv = a.int(lo, hi); // must work even when lo > hi
    assert.ok(Number.isInteger(iv) && iv >= Math.min(lo, hi) && iv <= Math.max(lo, hi));
  });

  // 32-bit state wrap safety across 100k draws
  const rw = new SeededRNG('WRAP-CHECK');
  for (let i = 0; i < 100000; i++) {
    const v = rw.next();
    assert.ok(v >= 0 && v < 1);
    assert.ok(rw.state >= -2147483648 && rw.state <= 2147483647);
  }

  // getDailySeedString format & invalid Date safety
  assert.equal(getDailySeedString(new Date('2026-12-21T23:59:59Z')), 'CRYPT-2026-12-21');
  assert.match(getDailySeedString(new Date('invalid')), /^CRYPT-\d{4}-\d{2}-\d{2}$/);
});

// =========================================================================
// 2. Save Validation, Migration, Backup Fallback, NaN/Infinity & Prototype Safety
// =========================================================================
test('PBT-2: validateAndMigrate / loadProfile / saveProfile handle hostile inputs & round-trip idempotently', () => {
  const weirdValues = [0, -1, -99999, 1e15, NaN, Infinity, -Infinity, 'abc', '', null, undefined, true, false, {}, [], '<img src=x>'];

  forAll({
    seed: 202,
    trials: 200,
    gen: (r) => {
      const pickW = () => weirdValues[Math.floor(r() * weirdValues.length)];
      return {
        version: r() < 0.15 ? pickW() : 1,
        playerName: r() < 0.5 ? '  <svg/onload=x>  ' : pickW(),
        gold: pickW(),
        selectedHero: r() < 0.3 ? 'hacker' : HEROES[Math.floor(r() * HEROES.length)].id,
        unlockedHeroes: r() < 0.3 ? pickW() : ['pyro', 'fakeHero', 123],
        upgrades: Object.fromEntries(META_UPGRADES.map((u) => [u.id, pickW()])),
        stats: {
          runs: pickW(), wins: pickW(), bestTime: pickW(), bestKills: pickW(),
          bestLevel: pickW(), totalKills: pickW(), totalPlayTime: pickW(), bestStreak: pickW(),
          dailyBest: r() < 0.2 ? ['bad'] : { 'CRYPT-2026-12-21': pickW(), __proto__: 999, constructor: 50 },
          dailyBestTime: { 'CRYPT-2026-12-21': pickW(), prototype: 99 }
        },
        settings: { musicVol: pickW(), sfxVol: pickW(), reducedShake: pickW() }
      };
    }
  }, (raw) => {
    const p = validateAndMigrate(raw);
    assert.ok(Number.isInteger(p.gold) && p.gold >= 0 && Number.isFinite(p.gold));
    assert.ok(p.unlockedHeroes.includes('knight'));
    assert.ok(p.unlockedHeroes.includes(p.selectedHero));
    assert.ok(p.playerName.length >= 1 && p.playerName.length <= 18);
    for (const u of META_UPGRADES) {
      const rk = p.upgrades[u.id];
      assert.ok(Number.isInteger(rk) && rk >= 0 && rk <= u.maxRank);
    }
    for (const k of ['runs', 'wins', 'bestTime', 'bestKills', 'totalKills', 'totalPlayTime', 'bestStreak']) {
      assert.ok(Number.isFinite(p.stats[k]) && p.stats[k] >= 0, `stat ${k} invalid: ${p.stats[k]}`);
    }
    assert.ok(Number.isInteger(p.stats.bestLevel) && p.stats.bestLevel >= 1);
    assert.ok(Number.isFinite(p.settings.musicVol) && p.settings.musicVol >= 0 && p.settings.musicVol <= 1);
    assert.ok(Number.isFinite(p.settings.sfxVol) && p.settings.sfxVol >= 0 && p.settings.sfxVol <= 1);
    for (const map of [p.stats.dailyBest, p.stats.dailyBestTime]) {
      assert.ok(!Object.hasOwn(map, 'constructor') && !Object.hasOwn(map, 'prototype'));
      for (const v of Object.values(map)) assert.ok(Number.isInteger(v) && v >= 0 && Number.isFinite(v));
    }
    // Idempotence: validate(validate(x)) === validate(x)
    assert.deepEqual(validateAndMigrate(p), p);
  });

  // Backup fallback & save/load round-trip
  const store = makeMemoryStorage();
  const p1 = defaultProfile();
  p1.gold = 777;
  p1.playerName = 'HeroOne';
  assert.equal(saveProfile(p1, store), true);
  p1.gold = 999;
  assert.equal(saveProfile(p1, store), true);
  // Corrupt primary key -> must recover previous valid save from backup key (gold=777)
  store.corruptKey('crypt_survivors_profile_v1', '{broken json');
  const recovered = loadProfile(store);
  assert.equal(recovered.gold, 777);
  assert.equal(recovered.playerName, 'HeroOne');
});

// =========================================================================
// 3. Leaderboard, Power Score Monotonicity & XSS Escaping Safety
// =========================================================================
test('PBT-3: calcPowerScore monotonicity, buildLeaderboard rank bijection & XSS-safe HTML rendering', () => {
  // Power score non-negativity & monotonicity
  forAll({
    seed: 303,
    trials: 200,
    gen: (r) => ({
      k: Math.floor(r() * 5000) - 500,
      t: r() * 1200 - 100,
      w: Math.floor(r() * 20) - 5,
      dk: Math.floor(r() * 50),
      dt: r() * 50,
      dw: Math.floor(r() * 3)
    }),
    shrink: (x) => shrinkNum(x.k).map((k) => ({ ...x, k }))
  }, ({ k, t, w, dk, dt, dw }) => {
    const s = calcPowerScore(k, t, w);
    assert.ok(Number.isInteger(s) && s >= 0 && Number.isFinite(s));
    const s2 = calcPowerScore(Math.max(0, k) + dk, Math.max(0, t) + dt, Math.max(0, w) + dw);
    assert.ok(s2 >= calcPowerScore(Math.max(0, k), Math.max(0, t), Math.max(0, w)));
  });

  // Leaderboard ordering, rank bijection, gap consistency & XSS sanitization
  const xssPayloads = [
    '<svg/onload=x>',
    '<img src=x onerror=1>',
    '" onclick="alert(1)',
    "'><script>x</script>",
    '&lt;b&gt;hi&lt;/b&gt;',
    'Normal_Slayer_99'
  ];
  forAll({
    seed: 304,
    trials: 120,
    gen: (r, i) => ({
      kills: Math.floor(r() * 1500),
      time: Math.floor(r() * 600),
      wins: Math.floor(r() * 10),
      mode: i % 2 === 0 ? 'all' : 'daily',
      seed: `CRYPT-2026-12-${String(1 + (i % 28)).padStart(2, '0')}`,
      name: xssPayloads[i % xssPayloads.length]
    })
  }, ({ kills, time, wins, mode, seed, name }) => {
    const p = defaultProfile();
    p.playerName = name.slice(0, 18);
    p.stats.bestKills = kills;
    p.stats.bestTime = time;
    p.stats.wins = wins;
    p.stats.dailyBest[seed] = kills;
    p.stats.dailyBestTime[seed] = time;

    const lb = buildLeaderboard(p, mode, seed);
    assert.equal(lb.entries.length, 13);
    assert.equal(lb.entries.filter((e) => e.isMe).length, 1);
    assert.ok(lb.myRank >= 1 && lb.myRank <= 13);
    assert.ok(lb.beatPct >= 5 && lb.beatPct <= 99);
    assert.equal(lb.myEntry, lb.entries[lb.myRank - 1]);
    for (let i = 0; i < lb.entries.length; i++) {
      assert.equal(lb.entries[i].rank, i + 1);
      if (i > 0) assert.ok(lb.entries[i - 1].score >= lb.entries[i].score);
    }
    if (lb.myRank === 1) {
      assert.equal(lb.above, null);
      assert.equal(lb.gapToAbove, 0);
    } else {
      assert.equal(lb.above, lb.entries[lb.myRank - 2]);
      assert.ok(lb.gapToAbove >= 1);
    }

    // XSS check: rendered HTML must NEVER contain raw payload tags
    const html = renderLeaderboardRowsHtml(lb.entries);
    assert.ok(!html.includes('<svg'), 'XSS <svg tag leaked');
    assert.ok(!html.includes('<img'), 'XSS <img tag leaked');
    assert.ok(!html.includes('<script'), 'XSS <script tag leaked');
    assert.ok(!html.includes('onclick="'), 'XSS attribute injection leaked');
    // escapeHtml must neutralize all 5 HTML metacharacters
    const esc = escapeHtml(name);
    assert.ok(!/[<>"']/.test(esc));
  });
});

// =========================================================================
// 4. SpatialGrid Exactness vs Brute-Force Oracle (including extreme coords & NaN)
// =========================================================================
test('PBT-4: SpatialGrid.queryCircle & nearestK match brute-force oracle across extreme coordinates', () => {
  forAll({
    seed: 404,
    trials: 120,
    gen: (r, trial) => {
      const n = Math.floor(r() * 80);
      const scale = trial % 10 === 0 ? 1e7 : 500;
      const enemies = [];
      for (let i = 0; i < n; i++) {
        const dead = r() < 0.12;
        const badCoord = trial % 15 === 0 && i === 0;
        enemies.push({
          id: i,
          x: badCoord ? NaN : (r() - 0.5) * 2 * scale,
          y: badCoord ? Infinity : (r() - 0.5) * 2 * scale,
          hp: dead ? 0 : 10,
          radius: 10 + Math.floor(r() * 25)
        });
      }
      return {
        enemies,
        qx: (r() - 0.5) * 2 * scale,
        qy: (r() - 0.5) * 2 * scale,
        radius: trial % 7 === 0 ? 0 : r() * (trial % 5 === 0 ? 1e5 : 300),
        k: 1 + Math.floor(r() * 8),
        maxDist: r() * (trial % 6 === 0 ? 1e5 : 400),
        incRad: trial % 2 === 0
      };
    },
    shrink: (s) => shrinkArray(s.enemies).map((enemies) => ({ ...s, enemies }))
  }, ({ enemies, qx, qy, radius, k, maxDist, incRad }) => {
    const grid = new SpatialGrid(16); // force dynamic capacity growth too
    grid.rebuild(enemies);

    const live = enemies.filter((e) => e.hp > 0 && Number.isFinite(e.x) && Number.isFinite(e.y));

    // Oracle for queryCircle
    const expectedSet = new Set(live.filter((e) => {
      const lim = incRad ? radius + e.radius : radius;
      return (e.x - qx) ** 2 + (e.y - qy) ** 2 <= lim * lim;
    }));
    const actualSet = new Set();
    let visits = 0;
    grid.queryCircle(qx, qy, radius, incRad, (e) => { actualSet.add(e); visits++; });
    assert.equal(visits, actualSet.size, 'Duplicate enemy visit in queryCircle');
    assert.equal(actualSet.size, expectedSet.size);
    for (const e of expectedSet) assert.ok(actualSet.has(e));

    // Oracle for nearestK
    const expectedNearest = live
      .map((e) => ({ e, d2: (e.x - qx) ** 2 + (e.y - qy) ** 2 }))
      .filter((o) => o.d2 <= maxDist * maxDist)
      .sort((a, b) => a.d2 - b.d2)
      .slice(0, k);
    const actualNearest = grid.nearestK(qx, qy, k, maxDist);
    assert.equal(actualNearest.length, expectedNearest.length);
    for (let i = 0; i < expectedNearest.length; i++) {
      const dAct = (actualNearest[i].x - qx) ** 2 + (actualNearest[i].y - qy) ** 2;
      assert.ok(Math.abs(dAct - expectedNearest[i].d2) <= 1e-6 * Math.max(1, dAct));
    }

    // NaN / negative query guard
    assert.deepEqual(grid.nearestK(NaN, 0, 4, 100), []);
    assert.deepEqual(grid.nearestK(0, 0, 0, 100), []);
    assert.deepEqual(grid.nearestK(0, 0, 4, -5), []);
  });
});

// =========================================================================
// 5. Single-Death / Kill Conservation Law (Evolved Lightning + AoE)
// =========================================================================
test('PBT-5: Kill Conservation — no enemy can ever die twice under overlapping AoE', () => {
  forAll({
    seed: 505,
    trials: 100,
    gen: (r) => ({
      count: 1 + Math.floor(r() * 25),
      spread: 5 + r() * 80,
      hp: 1 + Math.floor(r() * 40),
      seed: `KILL-${Math.floor(r() * 1e6)}`
    }),
    shrink: (x) => shrinkNum(x.count).filter((c) => c >= 1).map((count) => ({ ...x, count }))
  }, ({ count, spread, hp, seed }) => {
    const g = new CryptSurvivorsGame();
    g.startRun(defaultProfile(), { dailySeed: seed, headless: true });
    g.enemies = [];
    for (let i = 0; i < count; i++) {
      g._makeEnemy('slime', 40 + (i % 5) * (spread / 5), (Math.floor(i / 5) - 2) * (spread / 5), { hp });
    }
    g.kills = 0;
    g.syncGrid();
    // Blast with evolved lightning (historically caused kills > spawned!), blade, frost, and fireball
    g._fireLightning({ level: 5, cd: 0, evolved: true }, 2.0);
    g._fireBlade({ level: 5, cd: 0, evolved: true }, 2.0);
    g._fireFrost({ level: 5, cd: 0, evolved: true }, 2.0);
    assert.ok(g.kills <= count, `Kill conservation violated: kills=${g.kills} > spawned=${count}`);
    const alive = g.enemies.filter((e) => e.hp > 0).length;
    assert.equal(g.kills + alive, count, 'kills + alive must equal spawned');
  });
});

// =========================================================================
// 6. Multi-Level-Up Upgrade Conservation Law (pendingLevelUps queue)
// =========================================================================
test('PBT-6: Upgrade Conservation — multi-level XP gems + chests never drop level-up drafts', () => {
  forAll({
    seed: 606,
    trials: 80,
    gen: (r) => ({
      xpGems: Array.from({ length: 1 + Math.floor(r() * 4) }, () => 15 + Math.floor(r() * 400)),
      chests: Math.floor(r() * 3),
      seed: `LVL-${Math.floor(r() * 1e6)}`
    }),
    shrink: (x) => shrinkArray(x.xpGems).filter((a) => a.length > 0).map((xpGems) => ({ ...x, xpGems }))
  }, ({ xpGems, chests, seed }) => {
    let draftsOpened = 0;
    let lastChoices = null;
    const g = new CryptSurvivorsGame(null, {}, null, {
      onLevelUp: (choices) => { draftsOpened++; lastChoices = choices; }
    });
    g.startRun(defaultProfile(), { dailySeed: seed, headless: true });
    g.pickups = [];
    for (const v of xpGems) g._drop('xp', 0, 0, v, '#c084fc');
    for (let c = 0; c < chests; c++) g._drop('chest', 0, 0, 1, '#f59e0b');
    g._updatePickups(0.016);

    const levelsGained = g.player.level - 1;
    const expectedDrafts = levelsGained + chests;
    // Drain every queued draft cleanly
    let safety = 0;
    while (g.levelUpOpen && lastChoices && safety++ < 200) {
      const choice = lastChoices[0];
      lastChoices = null;
      g.applyUpgradeChoice(choice);
    }
    assert.equal(g.pendingLevelUps, 0);
    assert.equal(g.levelUpOpen, false);
    assert.equal(draftsOpened, Math.min(expectedDrafts, draftsOpened));
    // If not maxed out, every single level-up + chest opened a draft
    const maxedFallback = g._rollUpgradeChoices(3).length === 0;
    if (!maxedFallback) {
      assert.equal(draftsOpened, expectedDrafts, `Dropped upgrades: got ${draftsOpened}, expected ${expectedDrafts}`);
    }
  });
});

// =========================================================================
// 7. Daily Run Bit-for-Bit Determinism
// =========================================================================
test('PBT-7: Daily Run Determinism — identical seed & inputs produce bit-for-bit identical simulation state', () => {
  forAll({
    seed: 707,
    trials: 25,
    gen: (r, i) => ({
      dailySeed: `CRYPT-2026-12-${String(1 + (i % 28)).padStart(2, '0')}`,
      heroId: HEROES[i % HEROES.length].id,
      ticks: 180 + Math.floor(r() * 180)
    })
  }, ({ dailySeed, heroId, ticks }) => {
    const runOne = () => {
      const prof = defaultProfile();
      prof.selectedHero = heroId;
      let pending = null;
      const g = new CryptSurvivorsGame(null, {}, null, { onLevelUp: (c) => { pending = c; } });
      g.startRun(prof, { dailySeed, headless: true });
      for (let t = 0; t < ticks; t++) {
        if (t % 40 < 20) g.keys.add('KeyD'); else g.keys.delete('KeyD');
        if (t % 60 < 30) g.keys.add('KeyW'); else g.keys.delete('KeyW');
        if (t === 50) g.tryDash();
        if (!g.paused) g.update(0.016);
        while (g.levelUpOpen && pending) {
          const ch = pending[0];
          pending = null;
          g.applyUpgradeChoice(ch);
        }
      }
      return {
        x: g.player.x, y: g.player.y, hp: g.player.hp, xp: g.player.xp, level: g.player.level,
        kills: g.kills, gold: g.goldEarned, streak: g.maxStreak,
        enemies: g.enemies.map((e) => [e.type, e.x, e.y, e.hp])
      };
    };
    assert.deepEqual(runOne(), runOne());
  });
});

// =========================================================================
// 8. Weapon/Passive Caps, Evolution Prerequisites & Zero Duplicate Draft Cards
// =========================================================================
test('PBT-8: Upgrade caps (maxLevel, 4-slot cap), evolution preconditions & no duplicate draft cards', () => {
  const allWeaponIds = Object.keys(WEAPONS);
  const allPassiveIds = Object.keys(PASSIVES);
  forAll({
    seed: 808,
    trials: 100,
    gen: (r) => Array.from({ length: 35 }, () => {
      const roll = r();
      if (roll < 0.45) return { kind: 'weapon', id: allWeaponIds[Math.floor(r() * allWeaponIds.length)] };
      if (roll < 0.85) return { kind: 'passive', id: allPassiveIds[Math.floor(r() * allPassiveIds.length)] };
      return { kind: 'evolve', id: allWeaponIds[Math.floor(r() * allWeaponIds.length)] };
    })
  }, (seq) => {
    const g = new CryptSurvivorsGame();
    g.startRun(defaultProfile(), { dailySeed: 'CAP-TEST', headless: true });
    for (const choice of seq) {
      g.applyUpgradeChoice(choice);
      const p = g.player;
      assert.ok(Object.keys(p.weapons).length <= MAX_WEAPONS);
      assert.ok(Object.keys(p.passives).length <= MAX_PASSIVES);
      for (const [id, w] of Object.entries(p.weapons)) {
        assert.ok(w.level >= 1 && w.level <= WEAPONS[id].maxLevel);
        if (w.evolved) {
          assert.equal(w.level, WEAPONS[id].maxLevel);
          assert.ok((p.passives[WEAPONS[id].evoPassive] || 0) >= 1);
        }
      }
      for (const [id, lv] of Object.entries(p.passives)) {
        assert.ok(lv >= 1 && lv <= PASSIVES[id].maxLevel);
      }
      const draft = g._rollUpgradeChoices(3);
      assert.ok(draft.length <= 3);
      const keys = draft.map((c) => `${c.kind}:${c.id}`);
      assert.equal(new Set(keys).size, keys.length, 'Duplicate upgrade card rolled');
    }
  });
});

// =========================================================================
// 9. XP Conservation under Pickup Cap Overflow, Second Wind, dt Guard & Audio/Time Edge Cases
// =========================================================================
test('PBT-9: XP conservation under gem merge, Second Wind 1x limit, dt safety, recordRunResult & helpers', () => {
  // XP conservation when > 300 XP gems drop
  const g = new CryptSurvivorsGame();
  g.startRun(defaultProfile(), { dailySeed: 'XP-CONS', headless: true });
  g.pickups = [];
  let totalDroppedXp = 0;
  for (let i = 0; i < 450; i++) {
    const val = 5 + (i % 20);
    totalDroppedXp += val;
    g._drop('xp', 300 + i, 300, val, '#34d399');
  }
  assert.ok(g.pickups.length <= 300, `Pickup cap exceeded: ${g.pickups.length}`);
  const floorXp = g.pickups.reduce((s, p) => s + (p.kind === 'xp' ? p.value : 0), 0);
  assert.equal(floorXp, totalDroppedXp, 'XP not conserved during gem merge');

  // dt guards: 0, negative, NaN, Infinity never corrupt state
  const snap = { x: g.player.x, y: g.player.y, time: g.time };
  for (const badDt of [0, -0.5, NaN, Infinity, -Infinity]) g.update(badDt);
  assert.equal(g.time, snap.time);
  assert.ok(Number.isFinite(g.player.x) && Number.isFinite(g.player.y));

  // Second Wind: triggers at most 1x when time >= 20, restores 60% HP & clears enemyBullets
  let lastStandCount = 0, runEndCount = 0;
  const g2 = new CryptSurvivorsGame(null, {}, null, {
    onLastStand: () => { lastStandCount++; },
    onRunEnd: () => { runEndCount++; }
  });
  g2.startRun(defaultProfile(), { dailySeed: 'SW-TEST', headless: true });
  g2.time = 25;
  g2.enemyBullets = [{ x: 10, y: 10, vx: 0, vy: 0, dmg: 10, radius: 5, life: 2, color: '#f00' }];
  g2._damagePlayer(9999);
  assert.equal(lastStandCount, 1);
  assert.equal(g2.lastStandOpen, true);
  g2.triggerSecondWind();
  assert.equal(g2.reviveUsed, true);
  assert.equal(g2.enemyBullets.length, 0);
  assert.equal(g2.player.hp, Math.max(1, Math.round(g2.player.maxHp * 0.6)));
  // Second fatal hit after reviveUsed ends the run cleanly
  g2.player.invuln = 0;
  g2._damagePlayer(9999);
  assert.equal(lastStandCount, 1);
  assert.equal(runEndCount, 1);

  // SoundEngine NaN/Infinity volume guard
  const sfx = new SoundEngine();
  sfx.setVolumes(NaN, Infinity);
  assert.ok(sfx.musicVol >= 0 && sfx.musicVol <= 1);
  assert.ok(sfx.sfxVol >= 0 && sfx.sfxVol <= 1);

  // formatTime edge cases
  assert.equal(formatTime(-50), '00:00');
  assert.equal(formatTime(NaN), '00:00');
  assert.equal(formatTime(Infinity), '00:00');
  assert.equal(formatTime(305.9), '05:05');

  // recordRunResult monotonicity & upgrade cost positivity
  const p = defaultProfile();
  recordRunResult(p, { victory: true, time: 310, kills: 420, level: 12, gold: 200, maxStreak: 30, seed: 'CRYPT-2026-12-21' });
  assert.equal(p.stats.runs, 1);
  assert.equal(p.stats.wins, 1);
  assert.equal(p.gold, 200);
  assert.ok(getCheapestAffordableUpgrade(p) !== null);
  for (const u of META_UPGRADES) {
    let prev = 0;
    for (let rk = 0; rk < u.maxRank; rk++) {
      const c = getUpgradeCost(u, rk);
      assert.ok(c > prev);
      prev = c;
    }
  }
  // xpForLevel strictly increasing
  for (let lv = 1; lv < 200; lv++) assert.ok(xpForLevel(lv + 1) > xpForLevel(lv));
});

// =========================================================================
// 10. SEO, i18n, Ad Slots & Relative Asset Path Integrity Check
// =========================================================================
test('PBT-10: All SEO/i18n HTML pages preserve static <h1>, ads, language links & valid relative paths', () => {
  const htmlPages = ['index.html', 'zh/index.html', 'embed.html', 'guide.html', 'about.html', 'contact.html', 'privacy.html', 'terms.html'];
  const requiredRoot = ['robots.txt', 'sitemap.xml', 'llms.txt', '.nojekyll', 'manifest.json', 'google3d7322812dec8cd5.html', 'c9a7e4f1b2d84056a3c9e1f7b4d2a8e3.txt'];
  for (const f of requiredRoot) assert.ok(existsSync(resolve(ROOT, f)), `Missing required file: ${f}`);

  for (const rel of htmlPages) {
    const abs = resolve(ROOT, rel);
    assert.ok(existsSync(abs), `Missing HTML page: ${rel}`);
    const html = readFileSync(abs, 'utf8');
    // Static H1 must exist and never be "Loading..."
    const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
    assert.ok(h1 && h1[1].trim().length > 3 && !/loading/i.test(h1[1]), `Invalid static <h1> in ${rel}`);

    // Every local href/src asset (.css, .js, .json, .html) must resolve on disk!
    const dir = dirname(abs);
    for (const m of html.matchAll(/(?:src|href)="(\.\.?\/[^"?#]+)"/g)) {
      const target = m[1];
      if (target === './' || target === '../' || target.endsWith('/')) continue;
      assert.ok(existsSync(resolve(dir, target)), `Broken relative path "${target}" in ${rel}`);
    }
  }

  // Adsterra & cross-links preserved on index.html and zh/index.html
  for (const page of ['index.html', 'zh/index.html']) {
    const html = readFileSync(resolve(ROOT, page), 'utf8');
    assert.ok(html.includes('58e7ec0127e7b1b1457c7a83a70e2176'), `Adsterra 728x90 missing in ${page}`);
    assert.ok(html.includes('1bdbbdad6a2acc6546c24332c0c0223d'), `Adsterra native banner missing in ${page}`);
    assert.ok(html.includes('data-matrix-ga="1"'), `GA4 matrix script tag missing in ${page}`);
    assert.ok(html.includes('acfun233333-boop.github.io/'), `Cross-site links missing in ${page}`);
  }
});

// =========================================================================
// 11. Full Canvas Render, Sprite Bank & Audio Mixer End-to-End Smoke Check
// =========================================================================
test('PBT-11: createSpriteBank & CryptSurvivorsGame.render() execute cleanly across all entity/effect layers', () => {
  const noop = () => {};
  const makeMockCtx = () => ({
    imageSmoothingEnabled: true, fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1, font: '', textAlign: '',
    setTransform: noop, fillRect: noop, strokeRect: noop, beginPath: noop, moveTo: noop, lineTo: noop,
    arc: noop, ellipse: noop, fill: noop, stroke: noop, save: noop, restore: noop, translate: noop, scale: noop,
    drawImage: noop, fillText: noop,
    createRadialGradient: () => ({ addColorStop: noop }),
    createPattern: (c, rep) => ({ c, rep })
  });
  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement: () => ({ width: 0, height: 0, getContext: () => makeMockCtx() })
  };
  try {
    const bank = createSpriteBank();
    for (const h of HEROES) assert.equal(bank.heroes[h.id].length, 2);
    for (const k of Object.keys(ENEMY_TYPES)) assert.equal(bank.enemies[k].length, 2);
    assert.ok(bank.chest.width > 0 && bank.chest.height > 0);

    const mockCanvas = {
      width: 960, height: 540,
      parentElement: { getBoundingClientRect: () => ({ width: 960, height: 540 }) },
      getContext: () => makeMockCtx(),
      addEventListener: noop
    };
    const g = new CryptSurvivorsGame(mockCanvas, bank);
    g.resize();
    g.startRun(defaultProfile(), { dailySeed: 'RENDER-SMOKE', headless: true });
    g.player.weapons = Object.fromEntries(Object.keys(WEAPONS).map((k) => [k, { level: 5, cd: 0, evolved: true }]));
    g._spawnEnemy('cultist', true);
    g._spawnBoss();
    g._drop('xp', 10, 10, 15, '#38bdf8');
    g._drop('gold', 20, 10, 10, '#fbbf24');
    g._drop('heal', 30, 10, 25, '#fb7185');
    g._drop('chest', 40, 10, 1, '#f59e0b');
    g.tryDash();
    g.touchStick = { active: true, id: 1, startX: 100, startY: 100, dx: 0.5, dy: -0.5 };
    g.update(0.016);
    g.render();
    assert.ok(g._floorPattern !== null, 'Cached floor pattern should be created on first render');
    assert.ok(g._vignetteGrad !== null, 'Cached vignette gradient should be created on resize');
  } finally {
    globalThis.document = prevDoc;
  }
});
