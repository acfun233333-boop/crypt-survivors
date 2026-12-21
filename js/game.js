// Core 2D Pixel Roguelike Survivor Engine (Spatial Hash Grid + Deterministic Sim + Batched Render)
import { WEAPONS, PASSIVES, ENEMY_TYPES, BOSS_SPAWN_TIME, MAX_WEAPONS, MAX_PASSIVES, xpForLevel } from './data.js';
import { HEROES, HERO_MAP } from './save.js';
import { SeededRNG } from './rng.js';

const WORLD_TILE = 48, MAX_ENEMIES = 160, MAX_PICKUPS = 300, MAX_PARTICLES = 240, MAX_FLOATERS = 80;
const CELL_SIZE = 64, INV_CELL = 1 / CELL_SIZE, GRID_BUCKETS = 256, GRID_MASK = GRID_BUCKETS - 1;
const NOOP = () => {};
const NOOP_AUDIO = {
  init: NOOP, setIntensity: NOOP, startMusic: NOOP, stopMusic: NOOP, playShoot: NOOP,
  playHit: NOOP, playKill: NOOP, playGem: NOOP, playGold: NOOP, playChest: NOOP,
  playLevelUp: NOOP, playDash: NOOP, playPlayerHurt: NOOP, playBossSpawn: NOOP
};

function swapRemove(arr, i) {
  const last = arr.length - 1;
  if (i !== last) arr[i] = arr[last];
  arr.pop();
}

function cellHash(cx, cy) {
  return (Math.imul(cx | 0, 73856093) ^ Math.imul(cy | 0, 19349663)) & GRID_MASK;
}

function projHasHit(pr, e) {
  return pr.hitSet ? pr.hitSet.has(e) : (pr.h0 === e || pr.h1 === e || pr.h2 === e);
}

function projMarkHit(pr, e) {
  if (pr.hitSet) pr.hitSet.add(e);
  else if (!pr.h0) pr.h0 = e;
  else if (!pr.h1) pr.h1 = e;
  else if (!pr.h2) pr.h2 = e;
  else pr.hitSet = new Set([pr.h0, pr.h1, pr.h2, e]);
}

// Flat zero-allocation uniform spatial hash grid for O(1) range & expanding-ring nearest-K queries
export class SpatialGrid {
  constructor(cap = 512) {
    this.heads = new Int32Array(GRID_BUCKETS);
    this.next = new Int32Array(cap);
    this.cellX = new Float64Array(cap);
    this.cellY = new Float64Array(cap);
    this.items = null;
    this.count = 0;
    this.maxRadius = 0;
    this._topD2 = new Float64Array(32);
    this._topE = new Array(32);
  }

  rebuild(list) {
    const n = list.length;
    if (n > this.next.length) {
      let cap = this.next.length;
      while (cap < n) cap <<= 1;
      this.next = new Int32Array(cap);
      this.cellX = new Float64Array(cap);
      this.cellY = new Float64Array(cap);
    }
    const { heads, next, cellX, cellY } = this;
    heads.fill(-1);
    let maxR = 0;
    for (let i = 0; i < n; i++) {
      const e = list[i];
      if (e.hp <= 0 || !Number.isFinite(e.x) || !Number.isFinite(e.y)) continue;
      if (e.radius > maxR) maxR = e.radius;
      const cx = Math.floor(e.x * INV_CELL), cy = Math.floor(e.y * INV_CELL);
      const h = cellHash(cx, cy);
      cellX[i] = cx; cellY[i] = cy;
      next[i] = heads[h];
      heads[h] = i;
    }
    this.items = list;
    this.count = n;
    this.maxRadius = maxR;
  }

  queryCircle(x, y, radius, includeEntityRadius, cb, arg) {
    const n = this.count;
    if (!n || !Number.isFinite(x) || !Number.isFinite(y) || !(radius >= 0)) return;
    const list = this.items;
    const pad = radius + (includeEntityRadius ? this.maxRadius : 0);
    const minCx = Math.floor((x - pad) * INV_CELL), maxCx = Math.floor((x + pad) * INV_CELL);
    const minCy = Math.floor((y - pad) * INV_CELL), maxCy = Math.floor((y + pad) * INV_CELL);

    if ((maxCx - minCx + 1) * (maxCy - minCy + 1) > n) {
      for (let i = 0; i < n; i++) {
        const e = list[i];
        if (e.hp <= 0) continue;
        const dx = e.x - x, dy = e.y - y, r = includeEntityRadius ? radius + e.radius : radius;
        const d2 = dx * dx + dy * dy;
        if (d2 <= r * r && cb(e, dx, dy, d2, arg) === false) return;
      }
      return;
    }

    const { heads, next, cellX, cellY } = this;
    for (let cy = minCy; cy <= maxCy; cy++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        for (let idx = heads[cellHash(cx, cy)]; idx !== -1; idx = next[idx]) {
          if (cellX[idx] !== cx || cellY[idx] !== cy) continue;
          const e = list[idx];
          if (e.hp <= 0) continue;
          const dx = e.x - x, dy = e.y - y, r = includeEntityRadius ? radius + e.radius : radius;
          const d2 = dx * dx + dy * dy;
          if (d2 <= r * r && cb(e, dx, dy, d2, arg) === false) return;
        }
      }
    }
  }

  _pushTopK(e, d2, maxD2, cap, found) {
    const { _topD2, _topE } = this;
    if (!(d2 <= maxD2) || (found === cap && d2 >= _topD2[cap - 1])) return found;
    let pos = found < cap ? found++ : cap - 1;
    while (pos > 0 && d2 < _topD2[pos - 1]) {
      _topD2[pos] = _topD2[pos - 1];
      _topE[pos] = _topE[pos - 1];
      pos--;
    }
    _topD2[pos] = d2;
    _topE[pos] = e;
    return found;
  }

  _scanTopKCell(cx, cy, x, y, maxD2, cap, found) {
    const { heads, next, cellX, cellY, items } = this;
    for (let idx = heads[cellHash(cx, cy)]; idx !== -1; idx = next[idx]) {
      if (cellX[idx] !== cx || cellY[idx] !== cy) continue;
      const e = items[idx];
      if (e.hp <= 0) continue;
      const dx = e.x - x, dy = e.y - y;
      found = this._pushTopK(e, dx * dx + dy * dy, maxD2, cap, found);
    }
    return found;
  }

  nearestK(x, y, k, maxDist) {
    const n = this.count;
    if (!n || k <= 0 || !Number.isFinite(x) || !Number.isFinite(y) || !(maxDist >= 0)) return [];
    const cap = Math.min(Math.floor(k), n);
    if (cap > this._topD2.length) { this._topD2 = new Float64Array(cap); this._topE = new Array(cap); }
    const maxD2 = maxDist * maxDist;
    const cx0 = Math.floor(x * INV_CELL), cy0 = Math.floor(y * INV_CELL);
    const maxRing = Math.ceil(maxDist * INV_CELL) + 1;
    let found = 0;

    if ((2 * maxRing + 1) * (2 * maxRing + 1) > n * 2) {
      for (let i = 0; i < n; i++) {
        const e = this.items[i];
        if (e.hp <= 0) continue;
        const dx = e.x - x, dy = e.y - y;
        found = this._pushTopK(e, dx * dx + dy * dy, maxD2, cap, found);
      }
    } else {
      const minEdge = Math.min(x - cx0 * CELL_SIZE, (cx0 + 1) * CELL_SIZE - x, y - cy0 * CELL_SIZE, (cy0 + 1) * CELL_SIZE - y);
      for (let ring = 0; ring <= maxRing; ring++) {
        if (ring === 0) found = this._scanTopKCell(cx0, cy0, x, y, maxD2, cap, found);
        else {
          for (let cx = cx0 - ring; cx <= cx0 + ring; cx++) {
            found = this._scanTopKCell(cx, cy0 - ring, x, y, maxD2, cap, found);
            found = this._scanTopKCell(cx, cy0 + ring, x, y, maxD2, cap, found);
          }
          for (let cy = cy0 - ring + 1; cy <= cy0 + ring - 1; cy++) {
            found = this._scanTopKCell(cx0 - ring, cy, x, y, maxD2, cap, found);
            found = this._scanTopKCell(cx0 + ring, cy, x, y, maxD2, cap, found);
          }
        }
        if (found === cap && this._topD2[cap - 1] <= (ring * CELL_SIZE + minEdge) ** 2) break;
      }
    }
    return this._topE.slice(0, found);
  }
}

export class CryptSurvivorsGame {
  constructor(canvas = null, sprites = {}, audio = NOOP_AUDIO, callbacks = {}) {
    Object.assign(this, {
      canvas, ctx: canvas?.getContext ? canvas.getContext('2d') : null,
      sprites: sprites || {}, audio: audio || NOOP_AUDIO, callbacks: callbacks || {},
      width: 960, height: 540, running: false, paused: false, rafId: null,
      lastFrameTime: 0, _vignetteGrad: null, _floorPattern: null, keys: new Set(),
      touchStick: { active: false, id: null, startX: 0, startY: 0, dx: 0, dy: 0 },
      cam: { x: 0, y: 0, trauma: 0, shakeT: 0 }, hitStopTimer: 0, reducedShake: false,
      grid: new SpatialGrid(), gridDirty: true,
      _orbArg: { idx: 0, dmg: 0, col: '' },
      _projArg: { pr: null, removed: false }
    });
    this._onOrbHit = (e, _dx, _dy, _d2, a) => {
      if (e.orbHits[a.idx] > this.time) return;
      e.orbHits[a.idx] = this.time + 0.32;
      this._damageEnemy(e, a.dmg, (e.x - this.player.x) * 2, (e.y - this.player.y) * 2, a.col);
    };
    this._onProjHit = (e, _dx, _dy, _d2, a) => {
      const pr = a.pr;
      if (projHasHit(pr, e)) return;
      projMarkHit(pr, e);
      if (pr.kind === 'fireball') { this._explodeFireball(pr); a.removed = true; return false; }
      const inv = 65 / (Math.hypot(pr.vx, pr.vy) || 1);
      this._damageEnemy(e, pr.dmg, pr.vx * inv, pr.vy * inv, pr.color);
      if (--pr.pierce <= 0) { a.removed = true; return false; }
    };
    if (this.canvas && typeof window !== 'undefined') { this._bindInputs(); this.resize(); }
  }

  _bindInputs() {
    const clearStick = () => Object.assign(this.touchStick, { active: false, dx: 0, dy: 0 });
    this._onKeyDown = (e) => {
      if (this.running && (e.code === 'Space' || e.code.startsWith('Arrow'))) e.preventDefault();
      this.keys.add(e.code);
      if ((e.code === 'Space' || e.code === 'ShiftLeft' || e.code === 'ShiftRight') && this.running && !this.paused) this.tryDash();
      if (e.code === 'Escape' && this.running && !this.levelUpOpen && !this.runEnded) this.togglePause();
    };
    this._onKeyUp = (e) => this.keys.delete(e.code);
    this._onBlur = () => { this.keys.clear(); clearStick(); };
    window.addEventListener('keydown', this._onKeyDown, { passive: false });
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('blur', this._onBlur);

    this.canvas.addEventListener('pointerdown', (e) => {
      if (!this.running || this.paused || (e.pointerType === 'mouse' && e.button !== 0)) return;
      this.audio.init();
      const r = this.canvas.getBoundingClientRect();
      Object.assign(this.touchStick, { active: true, id: e.pointerId, startX: e.clientX - r.left, startY: e.clientY - r.top, dx: 0, dy: 0 });
    });
    window.addEventListener('pointermove', (e) => {
      if (!this.touchStick.active || e.pointerId !== this.touchStick.id) return;
      const r = this.canvas.getBoundingClientRect();
      const vx = e.clientX - r.left - this.touchStick.startX, vy = e.clientY - r.top - this.touchStick.startY;
      const dist = Math.hypot(vx, vy), s = dist > 6 ? Math.min(dist, 56) / (56 * dist) : 0;
      this.touchStick.dx = vx * s;
      this.touchStick.dy = vy * s;
    });
    const endPtr = (e) => { if (this.touchStick.active && e.pointerId === this.touchStick.id) clearStick(); };
    window.addEventListener('pointerup', endPtr);
    window.addEventListener('pointercancel', endPtr);
  }

  resize() {
    const parent = this.canvas?.parentElement;
    if (!parent || !this.ctx) return;
    const rect = parent.getBoundingClientRect();
    const dpr = Math.min((typeof window !== 'undefined' ? window.devicePixelRatio : 1) || 1, 2);
    this.width = Math.max(480, Math.floor(rect.width));
    this.height = Math.max(320, Math.floor(rect.height));
    this.canvas.width = Math.floor(this.width * dpr);
    this.canvas.height = Math.floor(this.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.ctx.imageSmoothingEnabled = false;
    if (typeof this.ctx.createRadialGradient === 'function') {
      const g = this.ctx.createRadialGradient(this.width / 2, this.height / 2, Math.min(this.width, this.height) * 0.28, this.width / 2, this.height / 2, Math.max(this.width, this.height) * 0.72);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, 'rgba(5,6,14,0.62)');
      this._vignetteGrad = g;
    }
  }

  startRun(profile, options = {}) {
    const hero = HERO_MAP.get(profile.selectedHero) || HEROES[0];
    const up = profile.upgrades || {};
    const maxHp = hero.hp + (up.vitality || 0) * 20;

    Object.assign(this, {
      profile, reducedShake: Boolean(profile.settings?.reducedShake), isDaily: Boolean(options.dailySeed),
      rng: new SeededRNG(options.dailySeed ?? `RUN-${Date.now()}-${Math.random()}`),
      time: 0, kills: 0, goldEarned: 0, streak: 0, streakTimer: 0, maxStreak: 0,
      reviveUsed: false, lastStandOpen: false, endless: false, bossSpawned: false, bossDefeated: false, bossRef: null,
      nextEliteTime: 75, spawnAccum: 0, levelUpOpen: false, pendingLevelUps: 0, runEnded: false,
      bannerText: '', bannerTimer: 0, _hudAccum: 0, orbAngle: 0, hitStopTimer: 0, running: true, paused: false, gridDirty: true,
      enemies: [], projectiles: [], enemyBullets: [], slashes: [], bolts: [], rings: [], pickups: [], particles: [], floaters: [], afterimages: [],
      player: {
        heroId: hero.id, x: 0, y: 0, vx: 0, vy: 0, facingX: 1, facingY: 0, hp: maxHp, maxHp,
        baseSpeed: hero.speed * (1 + (up.swiftness || 0) * 0.06), baseMight: hero.might * (1 + (up.might || 0) * 0.1),
        baseMagnet: 76 * (1 + (up.magnet || 0) * 0.2), baseGreed: 1 + (up.greed || 0) * 0.15, armor: up.armor || 0,
        level: 1, xp: 0, xpNeeded: xpForLevel(1), invuln: 0, dashCd: 0, dashTime: 0, dashDirX: 1, dashDirY: 0,
        animTime: 0, radius: 12, weapons: { [hero.weapon]: { level: 1, cd: 0.2, evolved: false } }, passives: {}
      }
    });
    Object.assign(this.cam, { x: 0, y: 0, trauma: 0 });
    this.keys.clear();

    this.audio.init();
    this.audio.setIntensity(0);
    this.audio.startMusic();
    this.showBanner(this.isDaily ? `DAILY CRYPT • ${this.rng.seedLabel}` : 'SURVIVE 5:00 — DEFEAT THE LICH', 3.2);
    this._spawnOpeningSwarm();
    this._emitHud();

    if (options.headless || typeof requestAnimationFrame !== 'function' || !this.ctx) return;
    this.lastFrameTime = performance.now();
    if (this.rafId) cancelAnimationFrame(this.rafId);
    const tick = (now) => {
      const rawDt = Math.min(0.05, Math.max(0, (now - this.lastFrameTime) / 1000));
      this.lastFrameTime = now;
      if (this.running && !this.paused) {
        if (this.hitStopTimer > 0) { this.hitStopTimer -= rawDt; this._updateCamera(rawDt * 0.35); }
        else this.update(rawDt);
      }
      this.render();
      if (this.running) this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  stop() {
    this.running = this.paused = false;
    if (this.rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.rafId);
    this.audio.stopMusic();
  }

  syncGrid() { this.grid.rebuild(this.enemies); this.gridDirty = false; }
  _ensureGrid() { if (this.gridDirty || this.grid.items !== this.enemies || this.grid.count !== this.enemies.length) this.syncGrid(); }
  setPaused(val) { this.paused = Boolean(val); }
  showBanner(text, duration = 2.4) { this.bannerText = text; this.bannerTimer = duration; }
  addTrauma(amount) { this.cam.trauma = Math.min(1, this.cam.trauma + amount * (this.reducedShake ? 0.25 : 1)); }
  triggerHitStop(sec) { if (sec > this.hitStopTimer) this.hitStopTimer = sec; }

  togglePause() {
    if (!this.running || this.levelUpOpen || this.lastStandOpen || this.runEnded) return;
    this.paused = !this.paused;
    this.callbacks.onPauseChange?.(this.paused);
  }

  _float(x, y, text, color, scale = 1, vy = -45, life = 0.6) {
    if (this.floaters.length < MAX_FLOATERS) this.floaters.push({ x, y, vy, text, color, scale, life, maxLife: life });
  }

  _drop(kind, x, y, value, color) {
    if (kind === 'xp' && this.pickups.length >= MAX_PICKUPS) {
      for (let i = 0; i < this.pickups.length; i++) {
        const ex = this.pickups[i];
        if (ex.kind === 'xp' && !ex.magnetized) {
          ex.value += value;
          ex.color = ex.value >= 20 ? '#c084fc' : ex.value >= 10 ? '#38bdf8' : '#34d399';
          return;
        }
      }
    }
    this.pickups.push({ kind, x, y, value, color, magnetized: false });
  }

  triggerSecondWind() {
    if (!this.lastStandOpen || this.reviveUsed) return;
    const p = this.player;
    Object.assign(this, { reviveUsed: true, lastStandOpen: false, paused: false });
    p.hp = Math.max(1, Math.round(p.maxHp * 0.6));
    p.invuln = 2.4;
    this.audio.playChest();
    this.addTrauma(0.65);
    this.rings.push({ x: p.x, y: p.y, r: 18, maxR: 210, color: '#38bdf8', life: 0.45, maxLife: 0.45 });
    this._spawnParticles(p.x, p.y, '#38bdf8', 24, 190);
    const dmg = Math.round(28 * this.getStat('might'));
    this._ensureGrid();
    this.grid.queryCircle(p.x, p.y, 230, false, (e, dx, dy, d2) => {
      const inv = 1 / (Math.sqrt(d2) || 1), push = e.isBoss ? 140 : 320;
      e.kbX += dx * inv * push; e.kbY += dy * inv * push;
      if (!e.isBoss) this._damageEnemy(e, dmg, dx * inv * 260, dy * inv * 260, '#38bdf8');
    });
    this.enemyBullets.length = 0;
    this.showBanner('⚡ SECOND WIND! FIGHT ON!', 2.5);
    this._emitHud();
  }

  acceptDefeat() { if (this.lastStandOpen) { this.lastStandOpen = false; this._endRun(false); } }

  _endRun(victory) {
    if (this.runEnded) return;
    this.runEnded = this.paused = true;
    if (!victory) this.audio.stopMusic();
    this._emitHud();
    this.callbacks.onRunEnd?.({
      victory, time: this.time, kills: this.kills, level: this.player.level,
      gold: this.goldEarned, maxStreak: this.maxStreak, heroId: this.player.heroId,
      seed: this.isDaily ? this.rng.seedLabel : null
    });
  }

  enterEndless() {
    Object.assign(this, { endless: true, runEnded: false, paused: false });
    this.player.hp = Math.min(this.player.maxHp, this.player.hp + Math.round(this.player.maxHp * 0.5));
    this.showBanner('ENDLESS CRYPT UNLOCKED!', 3.0);
    this.audio.setIntensity(1);
    this._emitHud();
  }

  getStat(name) {
    const p = this.player, lv = (id) => p.passives[id] || 0;
    if (name === 'might') return p.baseMight * (1 + lv('might') * 0.15);
    if (name === 'haste') return Math.max(0.45, 1 - lv('haste') * 0.1);
    if (name === 'speed') return p.baseSpeed * (1 + lv('swiftness') * 0.12);
    if (name === 'magnet') return p.baseMagnet * (1 + lv('magnet') * 0.35);
    if (name === 'greed') return p.baseGreed * (1 + lv('greed') * 0.25);
    return 1;
  }

  tryDash() {
    const p = this.player;
    if (p.dashCd > 0 || p.dashTime > 0) return;
    p.dashTime = 0.16; p.dashCd = 2.4; p.invuln = Math.max(p.invuln, 0.28);
    const mag = Math.hypot(p.vx, p.vy);
    p.dashDirX = mag > 1 ? p.vx / mag : p.facingX;
    p.dashDirY = mag > 1 ? p.vy / mag : p.facingY;
    this.audio.playDash();
    this.addTrauma(0.14);
    this._spawnParticles(p.x, p.y, '#38bdf8', 8, 90);
  }

  _makeEnemy(typeKey, x, y, opts = {}) {
    const def = ENEMY_TYPES[typeKey], isBoss = Boolean(opts.isBoss || def.isBoss), isElite = Boolean(opts.isElite);
    const scale = opts.scale ?? (1 + (this.time / 60) * 0.22 + (this.endless ? 0.4 : 0));
    const hp = opts.hp ?? Math.max(1, Math.round(def.hp * scale * (isElite ? 4.8 : 1)));
    const e = {
      type: typeKey, x, y, vx: 0, vy: 0, kbX: 0, kbY: 0, hp, maxHp: hp,
      speed: opts.speed ?? (def.speed * (isElite ? 1.08 : 1) * (isBoss ? 1 : 1 + Math.min(0.35, this.time / 600))),
      dmg: opts.dmg ?? (isBoss ? def.dmg : Math.round(def.dmg * (1 + (this.time / 300) * 0.35))),
      xp: opts.xp ?? (isElite ? def.xp * 5 : def.xp), radius: def.radius * (isElite ? 1.45 : 1),
      color: def.color, ranged: Boolean(def.ranged), shootCd: opts.shootCd ?? this.rng.range(1.6, 3.0),
      isElite, isBoss, flash: 0, chill: 0, anim: opts.anim ?? this.rng.range(0, 10), orbHits: new Float64Array(5)
    };
    if (isBoss) { e.patternCd = 2.6; e.patternIdx = 0; }
    this.enemies.push(e);
    this.gridDirty = true;
    return e;
  }

  _spawnOpeningSwarm() {
    const base = this.rng.range(0, Math.PI * 2), def = ENEMY_TYPES.slime;
    for (let i = 0; i < 6; i++) {
      const a = base + (i / 6) * Math.PI * 2 + this.rng.range(-0.18, 0.18), d = this.rng.range(185, 245);
      this._makeEnemy('slime', this.player.x + Math.cos(a) * d, this.player.y + Math.sin(a) * d, {
        hp: Math.max(8, Math.round(def.hp * 0.72)), speed: def.speed * 1.12, dmg: def.dmg, xp: def.xp + 1, shootCd: 2.5
      });
    }
  }

  _spawnEnemy(typeKey, isElite = false) {
    const a = this.rng.range(0, Math.PI * 2), d = Math.max(this.width, this.height) * 0.58 + 50;
    return this._makeEnemy(typeKey, this.player.x + Math.cos(a) * d, this.player.y + Math.sin(a) * d, { isElite });
  }

  _spawnBoss() {
    const a = this.rng.range(0, Math.PI * 2);
    this.bossRef = this._makeEnemy('boss', this.player.x + Math.cos(a) * 360, this.player.y + Math.sin(a) * 360, { isBoss: true, scale: 1, anim: 0 });
    this.showBanner('☠ THE CRYPT LICH HAS AWAKENED!', 3.5);
    this.audio.playBossSpawn();
    this.audio.setIntensity(2);
    this.addTrauma(0.65);
  }

  update(rawDt) {
    if (!Number.isFinite(rawDt) || rawDt <= 0 || this.runEnded) return;
    const dt = Math.min(rawDt, 0.25);
    this.time += dt;
    if (this.bannerTimer > 0) this.bannerTimer = Math.max(0, this.bannerTimer - dt);
    if (this.streakTimer > 0 && (this.streakTimer -= dt) <= 0) { this.streak = 0; this.streakTimer = 0; }

    this._updatePlayer(dt);
    this._updateWaves(dt);
    this._ensureGrid();
    this._updateWeapons(dt);
    this._updateProjectiles(dt);
    this._updateEnemyBullets(dt);
    this._updateEnemies(dt);
    this._updatePickups(dt);
    this._updateEffects(dt);
    this._updateCamera(dt);
    if ((this._hudAccum += dt) >= 0.1) { this._hudAccum = 0; this._emitHud(); }
  }

  _updatePlayer(dt) {
    const p = this.player;
    if (p.invuln > 0) p.invuln = Math.max(0, p.invuln - dt);
    if (p.dashCd > 0) p.dashCd = Math.max(0, p.dashCd - dt);
    let ix = (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) - (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
    let iy = (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0) - (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0);
    if (this.touchStick.active && (Math.abs(this.touchStick.dx) > 0.05 || Math.abs(this.touchStick.dy) > 0.05)) {
      ix = this.touchStick.dx; iy = this.touchStick.dy;
    }
    const len = Math.hypot(ix, iy);
    if (len > 0.01) {
      const inv = 1 / len;
      p.facingX = ix * inv; p.facingY = iy * inv;
      if (len > 1) { ix *= inv; iy *= inv; }
    }
    const speed = this.getStat('speed');
    if (p.dashTime > 0) {
      p.dashTime = Math.max(0, p.dashTime - dt);
      p.vx = p.dashDirX * speed * 2.9; p.vy = p.dashDirY * speed * 2.9;
      this.afterimages.push({ x: p.x, y: p.y, life: 0.18, maxLife: 0.18, flip: p.facingX < 0 });
    } else {
      p.vx = ix * speed; p.vy = iy * speed;
    }
    p.x += p.vx * dt; p.y += p.vy * dt;
    if (p.vx * p.vx + p.vy * p.vy > 25) p.animTime += dt * 7;
  }

  _updateWaves(dt) {
    if (!this.bossSpawned && this.time >= BOSS_SPAWN_TIME) { this.bossSpawned = true; this._spawnBoss(); return; }
    if (this.time >= this.nextEliteTime && (!this.bossRef || this.endless)) {
      this.nextEliteTime += 75;
      this._spawnEnemy(this.rng.pick(this.time < 120 ? ['slime', 'skeleton'] : ['skeleton', 'cultist', 'brute']), true);
      this.showBanner('⚠ ELITE GUARDIAN APPROACHES!', 2.5);
      this.audio.setIntensity(1);
    }
    const min = this.time / 60;
    this.spawnAccum += dt * Math.min(8.5, 1.45 + (this.time < 18 ? 0.75 : 0) + min * 1.15);
    while (this.spawnAccum >= 1) {
      this.spawnAccum -= 1;
      if (this.enemies.length >= MAX_ENEMIES) break;
      this._spawnEnemy(this._pickEnemyType(min), false);
    }
  }

  _pickEnemyType(min) {
    const r = this.rng.next();
    if (min < 1.0) return r < 0.72 ? 'slime' : 'bat';
    if (min < 2.2) return r < 0.35 ? 'slime' : r < 0.7 ? 'bat' : 'skeleton';
    if (min < 3.6) return r < 0.25 ? 'bat' : r < 0.58 ? 'skeleton' : r < 0.85 ? 'cultist' : 'brute';
    return r < 0.2 ? 'bat' : r < 0.45 ? 'skeleton' : r < 0.72 ? 'cultist' : 'brute';
  }

  _updateWeapons(dt) {
    const p = this.player, haste = this.getStat('haste'), might = this.getStat('might');
    this._ensureGrid();
    if (p.weapons.orbs) {
      const w = p.weapons.orbs, count = w.evolved ? 5 : Math.min(5, 1 + w.level);
      const orbitR = w.evolved ? 78 : 58 + w.level * 4, orbR = w.evolved ? 14 : 10;
      this.orbAngle += dt * (w.evolved ? 4.8 : 2.8 + w.level * 0.25);
      const arg = this._orbArg;
      arg.dmg = Math.round((WEAPONS.orbs.baseDamage + w.level * 6) * might * (w.evolved ? 1.55 : 1));
      arg.col = w.evolved ? '#fbbf24' : '#22d3ee';
      for (let i = 0; i < count; i++) {
        const a = this.orbAngle + (i * Math.PI * 2) / count;
        arg.idx = i;
        this.grid.queryCircle(p.x + Math.cos(a) * orbitR, p.y + Math.sin(a) * orbitR, orbR, true, this._onOrbHit, arg);
      }
    }
    for (const [id, st] of Object.entries(p.weapons)) {
      if (id === 'orbs' || (st.cd -= dt) > 0) continue;
      st.cd = WEAPONS[id].baseCooldown * Math.max(0.55, 1 - (st.level - 1) * 0.08) * haste * (st.evolved ? 0.78 : 1);
      if (id === 'blade') this._fireBlade(st, might);
      else if (id === 'bolt' || id === 'fireball') this._fireProjectileFan(id, st, might);
      else if (id === 'lightning') this._fireLightning(st, might);
      else if (id === 'frost') this._fireFrost(st, might);
    }
  }

  _fireBlade(w, might) {
    const p = this.player, range = WEAPONS.blade.baseRange + w.level * 10 + (w.evolved ? 26 : 0);
    const dmg = Math.round((WEAPONS.blade.baseDamage + w.level * 9) * might * (w.evolved ? 1.5 : 1));
    const baseAngle = Math.atan2(p.facingY, p.facingX), arc = w.evolved ? Math.PI * 2 : Math.PI * 0.85;
    const col = w.evolved ? WEAPONS.blade.evoColor : WEAPONS.blade.color;
    this.slashes.push({ x: p.x, y: p.y, angle: baseAngle, arc, range, life: 0.18, maxLife: 0.18, color: col, evolved: w.evolved });
    this.audio.playShoot('blade');
    this._ensureGrid();
    this.grid.queryCircle(p.x, p.y, range, true, (e, dx, dy, d2) => {
      if (!w.evolved) {
        let diff = Math.atan2(dy, dx) - baseAngle;
        if (diff > Math.PI) diff -= Math.PI * 2;
        else if (diff < -Math.PI) diff += Math.PI * 2;
        if (Math.abs(diff) > arc * 0.55) return;
      }
      const d = Math.sqrt(d2), kb = e.isBoss ? 25 : 190;
      const crit = this._damageEnemy(e, dmg, (d > 0 ? dx / d : 1) * kb, (d > 0 ? dy / d : 0) * kb, col);
      if (w.evolved && crit && p.hp < p.maxHp) p.hp = Math.min(p.maxHp, p.hp + 1);
    });
  }

  _fireProjectileFan(kind, w, might) {
    const p = this.player, isFire = kind === 'fireball', def = WEAPONS[kind];
    const count = isFire ? (w.evolved ? 3 : 1 + (w.level >= 4 ? 1 : 0)) : (w.evolved ? 4 : Math.min(3, 1 + (w.level >> 1)));
    const targets = this._nearestEnemies(p.x, p.y, count, isFire ? 360 : 340);
    const dmg = Math.round((def.baseDamage + w.level * (isFire ? 10 : 7)) * might * (w.evolved ? (isFire ? 1.5 : 1.35) : 1));
    const speed = isFire ? 270 : (w.evolved ? 470 : 380), face = Math.atan2(p.facingY, p.facingX);
    this.audio.playShoot(kind);
    for (let i = 0; i < count; i++) {
      const t = targets.length ? targets[i % targets.length] : null;
      const spread = isFire ? (t ? 0.25 : 0.3) : (t ? 0.12 : 0.18);
      const a = (t ? Math.atan2(t.y - p.y, t.x - p.x) : face) + (i - (count - 1) / 2) * spread;
      this.projectiles.push({
        kind, x: p.x, y: p.y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, dmg,
        radius: isFire ? (w.evolved ? 11 : 8) : (w.evolved ? 7 : 5),
        blastRadius: isFire ? (w.evolved ? 86 : 54 + w.level * 6) : 0,
        pierce: isFire ? 1 : (w.evolved ? 4 : 1 + Math.floor(w.level / 3)),
        life: isFire ? 1.8 : 1.3, color: w.evolved ? def.evoColor : def.color, h0: null, h1: null, h2: null
      });
    }
  }

  _fireLightning(w, might) {
    const p = this.player, targets = this._nearestEnemies(p.x, p.y, w.evolved ? 5 : 1 + w.level, 290);
    if (!targets.length) return;
    const dmg = Math.round((WEAPONS.lightning.baseDamage + w.level * 11) * might * (w.evolved ? 1.55 : 1));
    const col = w.evolved ? WEAPONS.lightning.evoColor : WEAPONS.lightning.color;
    this.audio.playShoot('lightning');
    for (const t of targets) {
      if (t.hp <= 0) continue;
      this.bolts.push({ x1: t.x + this.rng.range(-18, 18), y1: t.y - 180, x2: t.x, y2: t.y, life: 0.22, maxLife: 0.22, color: col });
      this._damageEnemy(t, dmg, 0, 0, '#fde047', 0.35);
      if (w.evolved) {
        this.rings.push({ x: t.x, y: t.y, r: 8, maxR: 52, life: 0.2, maxLife: 0.2, color: '#67e8f9' });
        const splash = Math.round(dmg * 0.5);
        this.grid.queryCircle(t.x, t.y, 52, false, (e) => { if (e !== t) this._damageEnemy(e, splash, 0, 0, '#67e8f9'); });
      }
    }
  }

  _fireFrost(w, might) {
    const p = this.player, radius = WEAPONS.frost.baseRange + w.level * 18 + (w.evolved ? 55 : 0);
    const dmg = Math.round((WEAPONS.frost.baseDamage + w.level * 8) * might * (w.evolved ? 1.55 : 1));
    const chill = w.evolved ? 3.0 : 1.8;
    this.audio.playShoot('frost');
    this.rings.push({ x: p.x, y: p.y, r: 14, maxR: radius, life: 0.32, maxLife: 0.32, color: w.evolved ? '#e0f2fe' : '#7dd3fc' });
    this._ensureGrid();
    this.grid.queryCircle(p.x, p.y, radius, true, (e) => { e.chill = Math.max(e.chill, chill); this._damageEnemy(e, dmg, 0, 0, '#7dd3fc'); });
  }

  _nearestEnemies(x, y, count, maxDist) { this._ensureGrid(); return this.grid.nearestK(x, y, count, maxDist); }

  _updateProjectiles(dt) {
    this._ensureGrid();
    const arg = this._projArg;
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      pr.x += pr.vx * dt; pr.y += pr.vy * dt;
      if ((pr.life -= dt) <= 0) { swapRemove(this.projectiles, i); continue; }
      if (pr.kind === 'fireball' && this.particles.length < MAX_PARTICLES && this.rng.next() < 0.45) {
        this.particles.push({ x: pr.x, y: pr.y, vx: (this.rng.next() - 0.5) * 30, vy: (this.rng.next() - 0.5) * 30, life: 0.22, maxLife: 0.22, size: 3, color: '#fb923c' });
      }
      arg.pr = pr; arg.removed = false;
      this.grid.queryCircle(pr.x, pr.y, pr.radius, true, this._onProjHit, arg);
      if (arg.removed) swapRemove(this.projectiles, i);
    }
  }

  _explodeFireball(pr) {
    this.rings.push({ x: pr.x, y: pr.y, r: 8, maxR: pr.blastRadius, life: 0.24, maxLife: 0.24, color: pr.color });
    this._spawnParticles(pr.x, pr.y, '#fb923c', 12, 140);
    this.addTrauma(0.18);
    this.grid.queryCircle(pr.x, pr.y, pr.blastRadius, true, (e, dx, dy, d2) => {
      const inv = d2 > 0 ? 120 / Math.sqrt(d2) : 0;
      this._damageEnemy(e, pr.dmg, dx * inv, dy * inv, '#fb923c');
    });
  }

  _updateEnemyBullets(dt) {
    const p = this.player;
    for (let i = this.enemyBullets.length - 1; i >= 0; i--) {
      const b = this.enemyBullets[i];
      b.x += b.vx * dt; b.y += b.vy * dt;
      if ((b.life -= dt) <= 0) { swapRemove(this.enemyBullets, i); continue; }
      const dx = b.x - p.x, dy = b.y - p.y, rr = p.radius + b.radius;
      if (dx * dx + dy * dy < rr * rr) { this._damagePlayer(b.dmg); swapRemove(this.enemyBullets, i); }
    }
  }

  _updateEnemies(dt) {
    const p = this.player, kbDecay = Math.pow(0.001, dt), enemies = this.enemies;
    for (let i = enemies.length - 1; i >= 0; i--) {
      const e = enemies[i];
      if (e.hp <= 0) { swapRemove(enemies, i); this.gridDirty = true; continue; }
      e.anim += dt * 5;
      if (e.flash > 0) e.flash = Math.max(0, e.flash - dt);
      if (e.chill > 0) e.chill = Math.max(0, e.chill - dt);

      const dx = p.x - e.x, dy = p.y - e.y, d2 = dx * dx + dy * dy, inv = 1 / (Math.sqrt(d2) || 1);
      if (e.ranged && d2 < 260 * 260 && (e.shootCd -= dt) <= 0) {
        e.shootCd = 2.6;
        this.enemyBullets.push({ x: e.x, y: e.y, vx: dx * inv * 165, vy: dy * inv * 165, dmg: Math.max(8, Math.round(e.dmg * 0.85)), radius: 5, life: 2.6, color: '#f43f5e' });
      }
      if (e.isBoss && (e.patternCd -= dt) <= 0) {
        e.patternCd = 3.0; e.patternIdx = (e.patternIdx + 1) & 1;
        if (e.patternIdx === 0) {
          for (let k = 0; k < 12; k++) {
            const a = this.time * 0.7 + (k * Math.PI * 2) / 12;
            this.enemyBullets.push({ x: e.x, y: e.y, vx: Math.cos(a) * 155, vy: Math.sin(a) * 155, dmg: 16, radius: 6, life: 3.4, color: '#c084fc' });
          }
          this.addTrauma(0.25);
        } else {
          for (let k = 0; k < 3 && enemies.length < MAX_ENEMIES; k++) this._spawnEnemy('skeleton', false);
        }
      }

      const speed = (e.ranged && d2 < 150 * 150 ? e.speed * 0.25 : e.speed) * (e.chill > 0 ? 0.45 : 1);
      e.vx = dx * inv * speed + e.kbX; e.vy = dy * inv * speed + e.kbY;
      e.kbX *= kbDecay; e.kbY *= kbDecay;
      e.x += e.vx * dt; e.y += e.vy * dt;

      if (i > 0) {
        const other = enemies[i - 1], sx = e.x - other.x, sy = e.y - other.y, minD = e.radius + other.radius, sd2 = sx * sx + sy * sy;
        if (sd2 > 0.0001 && sd2 < minD * minD) {
          const sd = Math.sqrt(sd2), push = ((minD - sd) * 0.35) / sd;
          e.x += sx * push; e.y += sy * push;
        }
      }
      if (d2 < (e.radius + p.radius) ** 2) this._damagePlayer(e.dmg);
    }
    this.gridDirty = true;
  }

  _damageEnemy(e, rawDmg, kbX, kbY, color = '#ffffff', critBonus = 0) {
    if (!e || e.hp <= 0) return false;
    const isCrit = this.rng.next() < 0.14 + critBonus;
    const dmg = Math.max(1, Math.round(rawDmg * (isCrit ? 1.75 : 1) * (0.92 + this.rng.next() * 0.16)));
    e.hp -= dmg; e.flash = 0.09;
    if (!e.isBoss) { e.kbX += kbX; e.kbY += kbY; }
    this._float(e.x + (this.rng.next() - 0.5) * 14, e.y - e.radius, isCrit ? `${dmg}!` : `${dmg}`, isCrit ? '#fde047' : color, isCrit ? 1.35 : 1, isCrit ? -68 : -46, 0.58);
    this.audio.playHit(isCrit);
    if (e.hp <= 0) this._onEnemyKilled(e);
    else if (isCrit && (e.isElite || e.isBoss)) this.triggerHitStop(0.032);
    return isCrit;
  }

  _onEnemyKilled(e) {
    this.kills += 1; this.streak += 1; this.streakTimer = 2.8;
    if (this.streak > this.maxStreak) this.maxStreak = this.streak;
    if (this.streak === 10 || this.streak === 25 || this.streak === 50 || this.streak === 100) {
      const label = this.streak >= 100 ? '🔥 100x GODLIKE!' : this.streak >= 50 ? '⚡ 50x UNSTOPPABLE!' : this.streak >= 25 ? '🔥 25x RAMPAGE!' : '✦ 10x STREAK!';
      this._float(this.player.x, this.player.y - 34, label, '#fbbf24', 1.35, -45, 1.0);
      this.goldEarned += Math.max(3, Math.round(this.streak * 0.25));
    }
    this.audio.playKill();
    this._spawnParticles(e.x, e.y, e.color, e.isBoss ? 36 : e.isElite ? 18 : 7, e.isBoss ? 220 : 120);
    this._drop('xp', e.x, e.y, e.xp, e.xp >= 20 ? '#c084fc' : e.xp >= 10 ? '#38bdf8' : '#34d399');
    if (e.isBoss || e.isElite || this.rng.next() < 0.22) this._drop('gold', e.x + 8, e.y - 6, e.isBoss ? 120 : e.isElite ? 28 : 4, '#fbbf24');
    if (!e.isBoss && this.rng.next() < 0.018) this._drop('heal', e.x - 8, e.y + 6, 25, '#fb7185');
    if (e.isElite) { this._drop('chest', e.x, e.y, 1, '#f59e0b'); this.addTrauma(0.45); this.triggerHitStop(0.055); }
    if (e.isBoss) {
      this.bossRef = null; this.bossDefeated = true; this.addTrauma(0.85); this.triggerHitStop(0.09);
      this.audio.playChest(); this.audio.setIntensity(0);
      this.goldEarned += Math.round(150 * this.getStat('greed'));
      this._endRun(true);
    }
  }

  _damagePlayer(rawDmg) {
    const p = this.player;
    if (p.invuln > 0 || this.runEnded || this.lastStandOpen) return;
    const dmg = Math.max(1, Math.round(rawDmg) - p.armor);
    p.hp = Math.max(0, p.hp - dmg); p.invuln = 0.55;
    this.audio.playPlayerHurt(); this.addTrauma(0.42);
    this._spawnParticles(p.x, p.y, '#ef4444', 10, 120);
    this._float(p.x, p.y - 22, `-${dmg}`, '#ef4444', 1.2, -50, 0.65);
    if (p.hp <= 0) {
      if (!this.reviveUsed && this.time >= 20 && typeof this.callbacks.onLastStand === 'function') {
        this.lastStandOpen = this.paused = true; this._emitHud();
        this.callbacks.onLastStand({ time: this.time, kills: this.kills, level: p.level, remainToBoss: Math.max(0, BOSS_SPAWN_TIME - this.time) });
        return;
      }
      this._endRun(false);
    }
  }

  _updatePickups(dt) {
    const p = this.player, magR2 = this.getStat('magnet') ** 2, greed = this.getStat('greed'), colR2 = (p.radius + 14) ** 2;
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const it = this.pickups[i], dx = p.x - it.x, dy = p.y - it.y, d2 = dx * dx + dy * dy;
      if (it.kind !== 'chest' && d2 < magR2) it.magnetized = true;
      if (it.magnetized) { const inv = 420 * dt / (Math.sqrt(d2) || 1); it.x += dx * inv; it.y += dy * inv; }
      if (d2 >= colR2) continue;
      swapRemove(this.pickups, i);
      if (it.kind === 'xp') {
        this.audio.playGem(); p.xp += it.value * greed;
        while (p.xp >= p.xpNeeded) { p.xp -= p.xpNeeded; p.level += 1; p.xpNeeded = xpForLevel(p.level); this.pendingLevelUps += 1; }
      } else if (it.kind === 'gold') {
        const g = Math.max(1, Math.round(it.value * greed));
        this.goldEarned += g; this.audio.playGold(); this._float(p.x, p.y - 20, `+${g}g`, '#fbbf24', 1, -40, 0.6);
      } else if (it.kind === 'heal') {
        p.hp = Math.min(p.maxHp, p.hp + it.value); this.audio.playGold(); this._float(p.x, p.y - 20, `+${it.value} HP`, '#34d399', 1.1, -40, 0.7);
      } else {
        const bonus = Math.round(35 * greed);
        this.audio.playChest(); this.goldEarned += bonus;
        this.showBanner(`TREASURE CHEST! +${bonus} GOLD & FREE UPGRADE`, 2.6);
        this.pendingLevelUps += 1;
      }
    }
    this._drainLevelUp();
  }

  _drainLevelUp() {
    if (this.levelUpOpen || this.runEnded || this.pendingLevelUps <= 0) return;
    while (this.pendingLevelUps > 0) {
      this.pendingLevelUps -= 1;
      const choices = this._rollUpgradeChoices(3);
      if (!choices.length) { this.player.hp = Math.min(this.player.maxHp, this.player.hp + 20); this.goldEarned += 25; continue; }
      this.levelUpOpen = this.paused = true;
      this.audio.playLevelUp(); this._emitHud(); this.callbacks.onLevelUp?.(choices);
      return;
    }
  }

  _rollUpgradeChoices(count) {
    const p = this.player, evos = [], pool = [];
    const wCount = Object.keys(p.weapons).length, pCount = Object.keys(p.passives).length;
    const card = (kind, def, badge, desc, weight, evo = false) => ({
      kind, id: def.id, name: evo ? def.evoName : def.name, icon: def.icon, color: evo ? def.evoColor : def.color, badge, desc, weight
    });
    for (const def of Object.values(WEAPONS)) {
      const cur = p.weapons[def.id];
      if (cur && !cur.evolved && cur.level >= def.maxLevel && (p.passives[def.evoPassive] || 0) >= 1) evos.push(card('evolve', def, '★ EVOLVE!', def.evoDesc, 99, true));
      if (cur && cur.level < def.maxLevel) pool.push(card('weapon', def, `LV ${cur.level} → ${cur.level + 1}`, `${def.desc} (+Damage & Speed)`, 10));
      else if (!cur && wCount < MAX_WEAPONS) pool.push(card('weapon', def, 'NEW WEAPON', def.desc, 8));
    }
    for (const def of Object.values(PASSIVES)) {
      const cur = p.passives[def.id] || 0;
      if (cur > 0 && cur < def.maxLevel) pool.push(card('passive', def, `LV ${cur} → ${cur + 1}`, def.desc, 9));
      else if (cur === 0 && pCount < MAX_PASSIVES) pool.push(card('passive', def, 'NEW PASSIVE', def.desc, 7));
    }
    const chosen = evos.slice(0, count);
    while (chosen.length < count && pool.length) {
      let totalW = 0, idx = pool.length - 1;
      for (let i = 0; i < pool.length; i++) totalW += pool[i].weight;
      let roll = this.rng.range(0, totalW);
      for (let i = 0; i < pool.length; i++) if ((roll -= pool[i].weight) <= 0) { idx = i; break; }
      chosen.push(pool.splice(idx, 1)[0]);
    }
    return chosen;
  }

  applyUpgradeChoice(choice) {
    const p = this.player;
    if (choice?.kind === 'evolve') {
      const def = WEAPONS[choice.id], cur = p.weapons[choice.id];
      if (def && cur && !cur.evolved && cur.level >= def.maxLevel && (p.passives[def.evoPassive] || 0) >= 1) {
        cur.evolved = true; this.showBanner(`★ EVOLVED: ${def.evoName.toUpperCase()}!`, 2.6); this.addTrauma(0.35);
      }
    } else if (choice?.kind === 'weapon' && WEAPONS[choice.id]) {
      const def = WEAPONS[choice.id];
      if (p.weapons[choice.id]) p.weapons[choice.id].level = Math.min(def.maxLevel, p.weapons[choice.id].level + 1);
      else if (Object.keys(p.weapons).length < MAX_WEAPONS) p.weapons[choice.id] = { level: 1, cd: 0.2, evolved: false };
    } else if (choice?.kind === 'passive' && PASSIVES[choice.id]) {
      const def = PASSIVES[choice.id], cur = p.passives[choice.id] || 0;
      if (cur < def.maxLevel && (cur > 0 || Object.keys(p.passives).length < MAX_PASSIVES)) {
        p.passives[choice.id] = cur + 1;
        if (choice.id === 'vitality') { p.maxHp += 25; p.hp = Math.min(p.maxHp, p.hp + 30); }
      }
    }
    this.levelUpOpen = this.paused = false;
    this._drainLevelUp();
    this._emitHud();
  }

  _spawnParticles(x, y, color, count, speed) {
    const budget = Math.min(count, MAX_PARTICLES - this.particles.length);
    for (let i = 0; i < budget; i++) {
      const a = this.rng.next() * Math.PI * 2, sp = speed * (0.35 + this.rng.next() * 0.75);
      this.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0.28 + this.rng.next() * 0.22, maxLife: 0.5, size: 2 + Math.floor(this.rng.next() * 3), color });
    }
  }

  _updateEffects(dt) {
    const decay = (arr, fn) => {
      for (let i = arr.length - 1; i >= 0; i--) {
        if ((arr[i].life -= dt) <= 0) swapRemove(arr, i);
        else if (fn) fn(arr[i]);
      }
    };
    decay(this.slashes); decay(this.bolts); decay(this.afterimages);
    decay(this.rings, (r) => { r.r = r.maxR * (1 - Math.max(0, r.life / r.maxLife) ** 3); });
    decay(this.particles, (pt) => { pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.vx *= 0.92; pt.vy *= 0.92; });
    decay(this.floaters, (f) => { f.y += f.vy * dt; f.vy *= 0.92; });
  }

  _updateCamera(dt) {
    const k = Math.min(1, dt * 8.5);
    this.cam.x += (this.player.x - this.cam.x) * k;
    this.cam.y += (this.player.y - this.cam.y) * k;
    if (this.cam.trauma > 0) { this.cam.trauma = Math.max(0, this.cam.trauma - dt * 1.8); this.cam.shakeT += dt * 36; }
  }

  _emitHud() {
    const p = this.player;
    this.callbacks.onHudUpdate?.({
      hp: Math.ceil(p.hp), maxHp: p.maxHp, xp: p.xp, xpNeeded: p.xpNeeded, level: p.level,
      time: this.time, kills: this.kills, gold: this.goldEarned, streak: this.streak, dashCd: p.dashCd,
      weapons: p.weapons, passives: p.passives,
      boss: this.bossRef ? { name: 'THE CRYPT LICH', hp: Math.max(0, this.bossRef.hp), maxHp: this.bossRef.maxHp } : null
    });
  }

  render() {
    const ctx = this.ctx;
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#0d0f1a'; ctx.fillRect(0, 0, this.width, this.height);
    if (!this.player) return;

    const shake = this.cam.trauma * this.cam.trauma;
    const ox = Math.round(this.width / 2 - this.cam.x + shake * 12 * Math.sin(this.cam.shakeT * 1.7));
    const oy = Math.round(this.height / 2 - this.cam.y + shake * 9 * Math.sin(this.cam.shakeT * 2.3));
    const minX = this.cam.x - this.width / 2 - 64, maxX = this.cam.x + this.width / 2 + 64;
    const minY = this.cam.y - this.height / 2 - 64, maxY = this.cam.y + this.height / 2 + 64;
    const inView = (x, y) => x >= minX && x <= maxX && y >= minY && y <= maxY;
    const arc = (x, y, r, s, e, col, lw) => { ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.beginPath(); ctx.arc(x, y, r, s, e); ctx.stroke(); };
    const bar = (x, y, w, h, ratio, col) => {
      ctx.fillStyle = '#0f172a'; ctx.fillRect(Math.round(x), Math.round(y), w, h);
      ctx.fillStyle = col; ctx.fillRect(Math.round(x + 1), Math.round(y + 1), Math.round((w - 2) * Math.max(0, ratio)), h - 2);
    };
    const dot = (x, y, r, col, core, sz) => {
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = core; ctx.fillRect(x - sz / 2, y - sz / 2, sz, sz);
    };

    ctx.save(); ctx.translate(ox, oy);
    this._drawCryptFloor(ctx);
    for (const r of this.rings) { ctx.globalAlpha = Math.max(0, r.life / r.maxLife) * 0.7; arc(r.x, r.y, r.r, 0, Math.PI * 2, r.color, 4); }
    for (const s of this.slashes) { ctx.globalAlpha = Math.max(0, s.life / s.maxLife) * 0.85; arc(s.x, s.y, s.range * 0.85, s.angle - s.arc * 0.5, s.angle + s.arc * 0.5, s.color, s.evolved ? 14 : 10); }
    ctx.globalAlpha = 1;

    for (const it of this.pickups) {
      if (!inView(it.x, it.y)) continue;
      const ix = Math.round(it.x), iy = Math.round(it.y);
      if (it.kind === 'chest' && this.sprites.chest) {
        const img = this.sprites.chest;
        ctx.drawImage(img, Math.round(ix - img.width / 2), Math.round(iy - img.height / 2 + Math.sin(this.time * 5) * 3));
      } else if (it.kind === 'xp') { ctx.fillStyle = it.color; ctx.fillRect(ix - 3, iy - 4, 6, 8); ctx.fillStyle = '#fff'; ctx.fillRect(ix - 1, iy - 2, 2, 2); }
      else if (it.kind === 'gold') { ctx.fillStyle = '#fbbf24'; ctx.fillRect(ix - 4, iy - 4, 8, 8); ctx.fillStyle = '#fef08a'; ctx.fillRect(ix - 2, iy - 2, 3, 3); }
      else { ctx.fillStyle = '#fb7185'; ctx.fillRect(ix - 5, iy - 5, 10, 10); ctx.fillStyle = '#fff'; ctx.fillRect(ix - 1, iy - 3, 2, 6); ctx.fillRect(ix - 3, iy - 1, 6, 2); }
    }

    const heroFrames = this.sprites.heroes?.[this.player.heroId] || this.sprites.heroes?.knight;
    if (heroFrames) {
      for (const ai of this.afterimages) { ctx.globalAlpha = (ai.life / ai.maxLife) * 0.45; this._drawSprite(ctx, heroFrames[0], ai.x, ai.y, ai.flip, 1); }
      ctx.globalAlpha = 1;
    }

    for (const e of this.enemies) {
      if (!inView(e.x, e.y)) continue;
      const frames = this.sprites.enemies?.[e.type] || this.sprites.enemies?.slime;
      ctx.fillStyle = 'rgba(0,0,0,0.42)'; ctx.beginPath(); ctx.ellipse(e.x, e.y + e.radius * 0.85, e.radius * 0.85, e.radius * 0.35, 0, 0, Math.PI * 2); ctx.fill();
      if (e.isElite) arc(e.x, e.y, e.radius + 5, 0, Math.PI * 2, 'rgba(251,191,36,0.7)', 2);
      if (frames) this._drawSprite(ctx, frames[Math.floor(e.anim) % frames.length], e.x, e.y, e.x > this.player.x, e.isElite ? 1.45 : 1);
      if (e.flash > 0 || e.chill > 0) {
        ctx.fillStyle = e.flash > 0 ? 'rgba(255,255,255,0.65)' : 'rgba(125,211,252,0.32)';
        ctx.fillRect(Math.round(e.x - e.radius), Math.round(e.y - e.radius), e.radius * 2, e.radius * 2);
      }
      if (e.isElite && e.hp < e.maxHp) bar(e.x - 18, e.y - e.radius - 10, 36, 5, e.hp / e.maxHp, '#f59e0b');
    }

    const p = this.player;
    ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.beginPath(); ctx.ellipse(p.x, p.y + 12, 11, 5, 0, 0, Math.PI * 2); ctx.fill();
    if (heroFrames && !(p.invuln > 0 && Math.floor(this.time * 24) % 2 === 0)) this._drawSprite(ctx, heroFrames[Math.floor(p.animTime) % heroFrames.length], p.x, p.y, p.facingX < 0, 1);
    bar(p.x - 15, p.y + 19, 30, 5, p.hp / p.maxHp, p.hp / p.maxHp > 0.35 ? '#22c55e' : '#ef4444');

    if (p.weapons.orbs) {
      const w = p.weapons.orbs, count = w.evolved ? 5 : Math.min(5, 1 + w.level), orbitR = w.evolved ? 78 : 58 + w.level * 4;
      for (let i = 0; i < count; i++) {
        const a = this.orbAngle + (i * Math.PI * 2) / count;
        dot(p.x + Math.cos(a) * orbitR, p.y + Math.sin(a) * orbitR, w.evolved ? 9 : 7, w.evolved ? '#fbbf24' : '#22d3ee', '#fff', 4);
      }
    }
    for (const pr of this.projectiles) if (inView(pr.x, pr.y)) dot(pr.x, pr.y, pr.radius, pr.color, '#fff', 4);
    for (const b of this.enemyBullets) if (inView(b.x, b.y)) dot(b.x, b.y, b.radius, b.color, '#ffe4e6', 3);
    for (const b of this.bolts) {
      ctx.globalAlpha = Math.max(0, b.life / b.maxLife); ctx.strokeStyle = b.color; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(b.x1, b.y1); ctx.lineTo((b.x1 + b.x2) / 2 + Math.sin(this.time * 90 + b.x2) * 12, (b.y1 + b.y2) / 2); ctx.lineTo(b.x2, b.y2); ctx.stroke();
    }
    for (const pt of this.particles) if (inView(pt.x, pt.y)) { ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife); ctx.fillStyle = pt.color; ctx.fillRect(Math.round(pt.x), Math.round(pt.y), pt.size, pt.size); }
    ctx.textAlign = 'center';
    for (const f of this.floaters) {
      if (!inView(f.x, f.y)) continue;
      ctx.globalAlpha = Math.max(0, f.life / f.maxLife); ctx.font = `bold ${Math.round(13 * f.scale)}px "Courier New", monospace`;
      ctx.fillStyle = '#090b12'; ctx.fillText(f.text, Math.round(f.x + 1), Math.round(f.y + 1));
      ctx.fillStyle = f.color; ctx.fillText(f.text, Math.round(f.x), Math.round(f.y));
    }
    ctx.globalAlpha = 1; ctx.restore();

    if (this._vignetteGrad) { ctx.fillStyle = this._vignetteGrad; ctx.fillRect(0, 0, this.width, this.height); }
    if (this.bannerTimer > 0 && this.bannerText) {
      ctx.save(); ctx.globalAlpha = Math.min(1, this.bannerTimer);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.85)'; ctx.fillRect(this.width / 2 - 220, 68, 440, 34);
      ctx.strokeStyle = '#fbbf24'; ctx.lineWidth = 2; ctx.strokeRect(this.width / 2 - 220, 68, 440, 34);
      ctx.fillStyle = '#fef08a'; ctx.font = 'bold 15px "Courier New", monospace'; ctx.textAlign = 'center';
      ctx.fillText(this.bannerText, this.width / 2, 90); ctx.restore();
    }
    if (this.touchStick.active) {
      ctx.save();
      arc(this.touchStick.startX, this.touchStick.startY, 44, 0, Math.PI * 2, 'rgba(148,163,184,0.45)', 2);
      ctx.fillStyle = 'rgba(56,189,248,0.6)'; ctx.beginPath();
      ctx.arc(this.touchStick.startX + this.touchStick.dx * 44, this.touchStick.startY + this.touchStick.dy * 44, 16, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
  }

  _buildFloorPattern(ctx) {
    if (this._floorPattern || typeof ctx.createPattern !== 'function') return this._floorPattern;
    const tiles = 8, sz = WORLD_TILE * tiles;
    const c = typeof document !== 'undefined' ? document.createElement('canvas') : null;
    if (!c) return null;
    c.width = c.height = sz;
    const g = c.getContext('2d');
    g.fillStyle = '#111421'; g.fillRect(0, 0, sz, sz);
    g.fillStyle = '#141726';
    for (let ty = 0; ty < tiles; ty++) for (let tx = 0; tx < tiles; tx++) if (((tx + ty) & 1) === 0) g.fillRect(tx * WORLD_TILE, ty * WORLD_TILE, WORLD_TILE, WORLD_TILE);
    g.strokeStyle = '#1d2236'; g.lineWidth = 1; g.beginPath();
    for (let i = 0; i <= tiles; i++) { const p = i * WORLD_TILE + 0.5; g.moveTo(p, 0); g.lineTo(p, sz); g.moveTo(0, p); g.lineTo(sz, p); }
    g.stroke();
    for (let ty = 0; ty < tiles; ty++) {
      for (let tx = 0; tx < tiles; tx++) {
        const hash = Math.abs(Math.imul(tx * 374761393 + ty * 668265263, 1274126177)) % 100;
        const px = tx * WORLD_TILE, py = ty * WORLD_TILE;
        if (hash < 9) { g.fillStyle = '#232942'; g.fillRect(px + 10, py + 14, 12, 2); g.fillRect(px + 20, py + 16, 6, 2); }
        else if (hash === 42) { g.fillStyle = 'rgba(139,92,246,0.14)'; g.fillRect(px + 18, py + 18, 12, 12); g.fillStyle = 'rgba(56,189,248,0.18)'; g.fillRect(px + 22, py + 22, 4, 4); }
      }
    }
    return (this._floorPattern = ctx.createPattern(c, 'repeat'));
  }

  _drawCryptFloor(ctx) {
    const x0 = (Math.floor((this.cam.x - this.width / 2) / WORLD_TILE) - 1) * WORLD_TILE;
    const y0 = (Math.floor((this.cam.y - this.height / 2) / WORLD_TILE) - 1) * WORLD_TILE;
    const w = Math.ceil(this.width / WORLD_TILE + 3) * WORLD_TILE;
    const h = Math.ceil(this.height / WORLD_TILE + 3) * WORLD_TILE;
    const pat = this._floorPattern || this._buildFloorPattern(ctx);
    ctx.fillStyle = pat || '#111421';
    ctx.fillRect(x0, y0, w, h);
    if (pat) return;
    ctx.strokeStyle = '#1d2236'; ctx.lineWidth = 1; ctx.beginPath();
    for (let px = x0; px <= x0 + w; px += WORLD_TILE) { ctx.moveTo(px + 0.5, y0); ctx.lineTo(px + 0.5, y0 + h); }
    for (let py = y0; py <= y0 + h; py += WORLD_TILE) { ctx.moveTo(x0, py + 0.5); ctx.lineTo(x0 + w, py + 0.5); }
    ctx.stroke();
  }

  _drawSprite(ctx, img, x, y, flip, scale = 1) {
    const w = Math.round(img.width * scale), h = Math.round(img.height * scale), rx = Math.round(x), ry = Math.round(y);
    if (!flip) { ctx.drawImage(img, rx - (w >> 1), ry - (h >> 1), w, h); return; }
    ctx.save(); ctx.translate(rx, ry); ctx.scale(-1, 1); ctx.drawImage(img, -(w >> 1), -(h >> 1), w, h); ctx.restore();
  }
}
