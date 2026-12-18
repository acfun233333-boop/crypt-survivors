// Core 2D Pixel Roguelike Survivor Game Engine (fixed-step simulation + juicy feedback)
import { WEAPONS, PASSIVES, ENEMY_TYPES, BOSS_SPAWN_TIME } from './data.js';
import { HEROES } from './save.js';
import { SeededRNG } from './rng.js';

const WORLD_TILE = 48;
const MAX_ENEMIES = 160;

export class CryptSurvivorsGame {
  constructor(canvas, sprites, audio, callbacks) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.sprites = sprites;
    this.audio = audio;
    this.callbacks = callbacks;

    this.width = 960;
    this.height = 540;
    this.running = false;
    this.paused = false;
    this.rafId = null;
    this.lastFrameTime = 0;

    // Input state
    this.keys = new Set();
    this.touchStick = { active: false, id: null, startX: 0, startY: 0, dx: 0, dy: 0 };

    // Camera & Juice
    this.cam = { x: 0, y: 0, trauma: 0, shakeT: 0 };
    this.hitStopTimer = 0;
    this.reducedShake = false;

    this._bindInputs();
    this.resize();
  }

  _bindInputs() {
    this._onKeyDown = (e) => {
      const code = e.code;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) {
        if (this.running) e.preventDefault();
      }
      this.keys.add(code);
      if ((code === 'Space' || code === 'ShiftLeft' || code === 'ShiftRight') && this.running && !this.paused) {
        this.tryDash();
      }
      if (code === 'Escape' && this.running && !this.levelUpOpen && !this.runEnded) {
        this.togglePause();
      }
    };
    this._onKeyUp = (e) => {
      this.keys.delete(e.code);
    };
    this._onBlur = () => {
      this.keys.clear();
      this.touchStick.active = false;
      this.touchStick.dx = 0;
      this.touchStick.dy = 0;
    };

    window.addEventListener('keydown', this._onKeyDown, { passive: false });
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('blur', this._onBlur);

    // Touch / pointer virtual joystick on canvas
    this.canvas.addEventListener('pointerdown', (e) => {
      if (!this.running || this.paused) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      this.audio.init();
      const rect = this.canvas.getBoundingClientRect();
      this.touchStick.active = true;
      this.touchStick.id = e.pointerId;
      this.touchStick.startX = e.clientX - rect.left;
      this.touchStick.startY = e.clientY - rect.top;
      this.touchStick.dx = 0;
      this.touchStick.dy = 0;
    });
    window.addEventListener('pointermove', (e) => {
      if (!this.touchStick.active || e.pointerId !== this.touchStick.id) return;
      const rect = this.canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const vx = x - this.touchStick.startX;
      const vy = y - this.touchStick.startY;
      const dist = Math.hypot(vx, vy);
      if (dist > 6) {
        const clamped = Math.min(dist, 56) / 56;
        this.touchStick.dx = (vx / dist) * clamped;
        this.touchStick.dy = (vy / dist) * clamped;
      } else {
        this.touchStick.dx = 0;
        this.touchStick.dy = 0;
      }
    });
    const endPointer = (e) => {
      if (this.touchStick.active && e.pointerId === this.touchStick.id) {
        this.touchStick.active = false;
        this.touchStick.dx = 0;
        this.touchStick.dy = 0;
      }
    };
    window.addEventListener('pointerup', endPointer);
    window.addEventListener('pointercancel', endPointer);
  }

  resize() {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const rect = parent.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = Math.max(480, Math.floor(rect.width));
    this.height = Math.max(320, Math.floor(rect.height));
    this.canvas.width = Math.floor(this.width * dpr);
    this.canvas.height = Math.floor(this.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.ctx.imageSmoothingEnabled = false;
  }

  startRun(profile, options = {}) {
    this.profile = profile;
    this.reducedShake = Boolean(profile.settings?.reducedShake);
    this.isDaily = Boolean(options.dailySeed);
    this.rng = new SeededRNG(options.dailySeed || `RUN-${Date.now()}-${Math.random()}`);

    const hero = HEROES.find((h) => h.id === profile.selectedHero) || HEROES[0];
    const up = profile.upgrades || {};

    this.time = 0;
    this.kills = 0;
    this.goldEarned = 0;
    this.streak = 0;
    this.streakTimer = 0;
    this.maxStreak = 0;
    this.reviveUsed = false;
    this.lastStandOpen = false;
    this.endless = false;
    this.bossSpawned = false;
    this.bossDefeated = false;
    this.bossRef = null;
    this.nextEliteTime = 75;
    this.spawnAccum = 0;
    this.levelUpOpen = false;
    this.runEnded = false;
    this.bannerText = '';
    this.bannerTimer = 0;

    const maxHp = hero.hp + (up.vitality || 0) * 20;
    this.player = {
      heroId: hero.id,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      facingX: 1,
      facingY: 0,
      hp: maxHp,
      maxHp,
      baseSpeed: hero.speed * (1 + (up.swiftness || 0) * 0.06),
      baseMight: hero.might * (1 + (up.might || 0) * 0.1),
      baseMagnet: 76 * (1 + (up.magnet || 0) * 0.2),
      baseGreed: 1 + (up.greed || 0) * 0.15,
      armor: up.armor || 0,
      level: 1,
      xp: 0,
      xpNeeded: 12,
      invuln: 0,
      dashCd: 0,
      dashTime: 0,
      dashDirX: 1,
      dashDirY: 0,
      animTime: 0,
      radius: 12,
      weapons: { [hero.weapon]: { level: 1, cd: 0.2, evolved: false } },
      passives: {}
    };

    this.enemies = [];
    this.projectiles = [];
    this.enemyBullets = [];
    this.slashes = [];
    this.bolts = [];
    this.rings = [];
    this.pickups = [];
    this.particles = [];
    this.floaters = [];
    this.afterimages = [];
    this.orbAngle = 0;

    this.cam.x = 0;
    this.cam.y = 0;
    this.cam.trauma = 0;
    this.hitStopTimer = 0;

    this.running = true;
    this.paused = false;
    this.keys.clear();

    this.audio.init();
    this.audio.setIntensity(0);
    this.audio.startMusic();

    this.showBanner(this.isDaily ? `DAILY CRYPT • ${this.rng.seedLabel}` : 'SURVIVE 5:00 — DEFEAT THE LICH', 3.2);
    // First-5-second hook: spawn an immediate welcoming arc so combat & Level 2 hit within seconds
    this._spawnOpeningSwarm();
    this._emitHud();

    this.lastFrameTime = performance.now();
    if (this.rafId) cancelAnimationFrame(this.rafId);
    const tick = (now) => {
      const rawDt = Math.min(0.05, Math.max(0, (now - this.lastFrameTime) / 1000));
      this.lastFrameTime = now;
      if (this.running && !this.paused) {
        if (this.hitStopTimer > 0) {
          this.hitStopTimer -= rawDt;
          this._updateCamera(rawDt * 0.35);
        } else {
          this.update(rawDt);
        }
      }
      this.render();
      if (this.running) {
        this.rafId = requestAnimationFrame(tick);
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  stop() {
    this.running = false;
    this.paused = false;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.audio.stopMusic();
  }

  togglePause() {
    if (!this.running || this.levelUpOpen || this.lastStandOpen || this.runEnded) return;
    this.paused = !this.paused;
    this.callbacks.onPauseChange?.(this.paused);
  }

  triggerSecondWind() {
    if (!this.lastStandOpen || this.reviveUsed) return;
    const p = this.player;
    this.reviveUsed = true;
    this.lastStandOpen = false;
    this.paused = false;
    p.hp = Math.max(1, Math.round(p.maxHp * 0.6));
    p.invuln = 2.4;
    this.audio.playChest();
    this.addTrauma(0.65);
    this.rings.push({ x: p.x, y: p.y, r: 18, maxR: 210, color: '#38bdf8', life: 0.45, maxLife: 0.45 });
    this._spawnParticles(p.x, p.y, '#38bdf8', 24, 190);
    // Blast nearby horde away so the player gets a dramatic breathing pocket
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      const dx = e.x - p.x;
      const dy = e.y - p.y;
      const d = Math.hypot(dx, dy) || 1;
      if (d < 230) {
        const push = e.isBoss ? 140 : 320;
        e.kbX += (dx / d) * push;
        e.kbY += (dy / d) * push;
        if (!e.isBoss) {
          this._damageEnemy(e, Math.round(28 * this.getStat('might')), (dx / d) * 260, (dy / d) * 260, '#38bdf8');
        }
      }
    }
    this.enemyBullets = [];
    this.showBanner('⚡ SECOND WIND! FIGHT ON!', 2.5);
    this._emitHud();
  }

  acceptDefeat() {
    if (!this.lastStandOpen) return;
    this.lastStandOpen = false;
    this._finalizeDefeat();
  }

  _finalizeDefeat() {
    const p = this.player;
    this.runEnded = true;
    this.paused = true;
    this.audio.stopMusic();
    this._emitHud();
    this.callbacks.onRunEnd?.({
      victory: false,
      time: this.time,
      kills: this.kills,
      level: p.level,
      gold: this.goldEarned,
      maxStreak: this.maxStreak,
      heroId: p.heroId,
      seed: this.isDaily ? this.rng.seedLabel : null
    });
  }

  _spawnOpeningSwarm() {
    const count = 6;
    const baseAngle = this.rng.range(0, Math.PI * 2);
    for (let i = 0; i < count; i++) {
      const angle = baseAngle + (i / count) * Math.PI * 2 + this.rng.range(-0.18, 0.18);
      const dist = this.rng.range(185, 245);
      const def = ENEMY_TYPES.slime;
      const hp = Math.max(8, Math.round(def.hp * 0.72));
      this.enemies.push({
        type: 'slime',
        x: this.player.x + Math.cos(angle) * dist,
        y: this.player.y + Math.sin(angle) * dist,
        vx: 0,
        vy: 0,
        kbX: 0,
        kbY: 0,
        hp,
        maxHp: hp,
        speed: def.speed * 1.12,
        dmg: def.dmg,
        xp: def.xp + 1,
        radius: def.radius,
        color: def.color,
        ranged: false,
        shootCd: 2.5,
        isElite: false,
        isBoss: false,
        flash: 0,
        chill: 0,
        anim: this.rng.range(0, 10)
      });
    }
  }

  setPaused(val) {
    this.paused = val;
  }

  enterEndless() {
    this.endless = true;
    this.runEnded = false;
    this.paused = false;
    this.player.hp = Math.min(this.player.maxHp, this.player.hp + Math.round(this.player.maxHp * 0.5));
    this.showBanner('ENDLESS CRYPT UNLOCKED!', 3.0);
    this.audio.setIntensity(1);
    this._emitHud();
  }

  showBanner(text, duration = 2.4) {
    this.bannerText = text;
    this.bannerTimer = duration;
  }

  addTrauma(amount) {
    if (this.reducedShake) amount *= 0.25;
    this.cam.trauma = Math.min(1, this.cam.trauma + amount);
  }

  triggerHitStop(sec) {
    if (sec > this.hitStopTimer) this.hitStopTimer = sec;
  }

  getStat(name) {
    const p = this.player;
    const lv = (id) => p.passives[id] || 0;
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
    p.dashTime = 0.16;
    p.dashCd = 2.4;
    p.invuln = Math.max(p.invuln, 0.28);
    const mag = Math.hypot(p.vx, p.vy);
    if (mag > 1) {
      p.dashDirX = p.vx / mag;
      p.dashDirY = p.vy / mag;
    } else {
      p.dashDirX = p.facingX;
      p.dashDirY = p.facingY;
    }
    this.audio.playDash();
    this.addTrauma(0.14);
    this._spawnParticles(p.x, p.y, '#38bdf8', 8, 90);
  }

  update(dt) {
    this.time += dt;
    if (this.bannerTimer > 0) this.bannerTimer -= dt;
    if (this.streakTimer > 0) {
      this.streakTimer -= dt;
      if (this.streakTimer <= 0) this.streak = 0;
    }

    this._updatePlayer(dt);
    this._updateWaves(dt);
    this._updateWeapons(dt);
    this._updateProjectiles(dt);
    this._updateEnemyBullets(dt);
    this._updateEnemies(dt);
    this._updatePickups(dt);
    this._updateEffects(dt);
    this._updateCamera(dt);

    this._hudAccum = (this._hudAccum || 0) + dt;
    if (this._hudAccum >= 0.1) {
      this._hudAccum = 0;
      this._emitHud();
    }
  }

  _updatePlayer(dt) {
    const p = this.player;
    if (p.invuln > 0) p.invuln -= dt;
    if (p.dashCd > 0) p.dashCd = Math.max(0, p.dashCd - dt);

    let ix = 0;
    let iy = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) iy -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) iy += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) ix -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) ix += 1;

    if (this.touchStick.active && (Math.abs(this.touchStick.dx) > 0.05 || Math.abs(this.touchStick.dy) > 0.05)) {
      ix = this.touchStick.dx;
      iy = this.touchStick.dy;
    }

    const len = Math.hypot(ix, iy);
    if (len > 0.01) {
      ix /= Math.max(1, len);
      iy /= Math.max(1, len);
      p.facingX = ix / Math.hypot(ix, iy);
      p.facingY = iy / Math.hypot(ix, iy);
    }

    const speed = this.getStat('speed');
    if (p.dashTime > 0) {
      p.dashTime -= dt;
      p.vx = p.dashDirX * speed * 2.9;
      p.vy = p.dashDirY * speed * 2.9;
      this.afterimages.push({ x: p.x, y: p.y, life: 0.18, maxLife: 0.18, flip: p.facingX < 0 });
    } else {
      p.vx = ix * speed;
      p.vy = iy * speed;
    }

    p.x += p.vx * dt;
    p.y += p.vy * dt;

    if (Math.hypot(p.vx, p.vy) > 5) {
      p.animTime += dt * 7;
    }
  }

  _updateWaves(dt) {
    // Spawn Boss at 5:00
    if (!this.bossSpawned && this.time >= BOSS_SPAWN_TIME) {
      this.bossSpawned = true;
      this._spawnBoss();
      return;
    }

    // Spawn Elite Mini-Boss every 75s
    if (this.time >= this.nextEliteTime && (!this.bossRef || this.endless)) {
      this.nextEliteTime += 75;
      const pool = this.time < 120 ? ['slime', 'skeleton'] : ['skeleton', 'cultist', 'brute'];
      this._spawnEnemy(this.rng.pick(pool), true);
      this.showBanner('⚠ ELITE GUARDIAN APPROACHES!', 2.5);
      this.audio.setIntensity(1);
    }

    // Dynamic spawn rate (stronger opening 15s pulse so the arena stays action-packed)
    const minutes = this.time / 60;
    const earlyPulse = this.time < 18 ? 0.75 : 0;
    const rate = Math.min(8.5, 1.45 + earlyPulse + minutes * 1.15);
    this.spawnAccum += dt * rate;

    while (this.spawnAccum >= 1) {
      this.spawnAccum -= 1;
      if (this.enemies.length >= MAX_ENEMIES) break;
      const type = this._pickEnemyType(minutes);
      this._spawnEnemy(type, false);
    }
  }

  _pickEnemyType(minutes) {
    const r = this.rng.next();
    if (minutes < 1.0) return r < 0.72 ? 'slime' : 'bat';
    if (minutes < 2.2) return r < 0.35 ? 'slime' : r < 0.7 ? 'bat' : 'skeleton';
    if (minutes < 3.6) return r < 0.25 ? 'bat' : r < 0.58 ? 'skeleton' : r < 0.85 ? 'cultist' : 'brute';
    return r < 0.2 ? 'bat' : r < 0.45 ? 'skeleton' : r < 0.72 ? 'cultist' : 'brute';
  }

  _spawnEnemy(typeKey, isElite = false) {
    const def = ENEMY_TYPES[typeKey];
    const angle = this.rng.range(0, Math.PI * 2);
    const dist = Math.max(this.width, this.height) * 0.58 + 50;
    const x = this.player.x + Math.cos(angle) * dist;
    const y = this.player.y + Math.sin(angle) * dist;
    const scale = 1 + (this.time / 60) * 0.22 + (this.endless ? 0.4 : 0);
    const hp = Math.round(def.hp * scale * (isElite ? 4.8 : 1));
    this.enemies.push({
      type: typeKey,
      x,
      y,
      vx: 0,
      vy: 0,
      kbX: 0,
      kbY: 0,
      hp,
      maxHp: hp,
      speed: def.speed * (isElite ? 1.08 : 1) * (1 + Math.min(0.35, this.time / 600)),
      dmg: Math.round(def.dmg * (1 + (this.time / 300) * 0.35)),
      xp: isElite ? def.xp * 5 : def.xp,
      radius: def.radius * (isElite ? 1.45 : 1),
      color: def.color,
      ranged: Boolean(def.ranged),
      shootCd: this.rng.range(1.6, 3.0),
      isElite,
      isBoss: false,
      flash: 0,
      chill: 0,
      anim: this.rng.range(0, 10)
    });
  }

  _spawnBoss() {
    const def = ENEMY_TYPES.boss;
    const angle = this.rng.range(0, Math.PI * 2);
    const dist = 360;
    const boss = {
      type: 'boss',
      x: this.player.x + Math.cos(angle) * dist,
      y: this.player.y + Math.sin(angle) * dist,
      vx: 0,
      vy: 0,
      kbX: 0,
      kbY: 0,
      hp: def.hp,
      maxHp: def.hp,
      speed: def.speed,
      dmg: def.dmg,
      xp: def.xp,
      radius: def.radius,
      color: def.color,
      isElite: false,
      isBoss: true,
      flash: 0,
      chill: 0,
      anim: 0,
      patternCd: 2.6,
      patternIdx: 0
    };
    this.enemies.push(boss);
    this.bossRef = boss;
    this.showBanner('☠ THE CRYPT LICH HAS AWAKENED!', 3.5);
    this.audio.playBossSpawn();
    this.audio.setIntensity(2);
    this.addTrauma(0.65);
  }

  _updateWeapons(dt) {
    const p = this.player;
    const haste = this.getStat('haste');
    const might = this.getStat('might');

    // Orbiting Orbs always spin
    if (p.weapons.orbs) {
      const w = p.weapons.orbs;
      const count = w.evolved ? 5 : 1 + w.level;
      const orbitR = w.evolved ? 78 : 58 + w.level * 4;
      const rotSpeed = w.evolved ? 4.8 : 2.8 + w.level * 0.25;
      this.orbAngle += dt * rotSpeed;
      const dmg = Math.round((WEAPONS.orbs.baseDamage + w.level * 6) * might * (w.evolved ? 1.55 : 1));
      for (let i = 0; i < count; i++) {
        const a = this.orbAngle + (i * Math.PI * 2) / count;
        const ox = p.x + Math.cos(a) * orbitR;
        const oy = p.y + Math.sin(a) * orbitR;
        for (const e of this.enemies) {
          if (e.hp <= 0) continue;
          const orbHitKey = `orb_${i}`;
          if ((e[orbHitKey] || 0) > this.time) continue;
          const d = Math.hypot(e.x - ox, e.y - oy);
          if (d < e.radius + (w.evolved ? 14 : 10)) {
            e[orbHitKey] = this.time + 0.32;
            this._damageEnemy(e, dmg, (e.x - p.x) * 2, (e.y - p.y) * 2, w.evolved ? '#fbbf24' : '#22d3ee');
          }
        }
      }
    }

    for (const [id, state] of Object.entries(p.weapons)) {
      if (id === 'orbs') continue;
      state.cd -= dt;
      if (state.cd > 0) continue;

      const def = WEAPONS[id];
      const levelCdScale = Math.max(0.55, 1 - (state.level - 1) * 0.08);
      state.cd = def.baseCooldown * levelCdScale * haste * (state.evolved ? 0.78 : 1);

      if (id === 'blade') this._fireBlade(state, might);
      else if (id === 'bolt') this._fireBolt(state, might);
      else if (id === 'lightning') this._fireLightning(state, might);
      else if (id === 'fireball') this._fireFireball(state, might);
      else if (id === 'frost') this._fireFrost(state, might);
    }
  }

  _fireBlade(w, might) {
    const p = this.player;
    const range = WEAPONS.blade.baseRange + w.level * 10 + (w.evolved ? 26 : 0);
    const dmg = Math.round((WEAPONS.blade.baseDamage + w.level * 9) * might * (w.evolved ? 1.5 : 1));
    const baseAngle = Math.atan2(p.facingY, p.facingX);
    const arc = w.evolved ? Math.PI * 2 : Math.PI * 0.85;

    this.slashes.push({
      x: p.x,
      y: p.y,
      angle: baseAngle,
      arc,
      range,
      life: 0.18,
      maxLife: 0.18,
      color: w.evolved ? WEAPONS.blade.evoColor : WEAPONS.blade.color,
      evolved: w.evolved
    });
    this.audio.playShoot('blade');

    for (const e of this.enemies) {
      if (e.hp <= 0) continue;
      const dx = e.x - p.x;
      const dy = e.y - p.y;
      const d = Math.hypot(dx, dy);
      if (d > range + e.radius) continue;
      if (!w.evolved) {
        let diff = Math.atan2(dy, dx) - baseAngle;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        if (Math.abs(diff) > arc * 0.55) continue;
      }
      const kb = e.isBoss ? 25 : 190;
      const nx = d > 0 ? dx / d : 1;
      const ny = d > 0 ? dy / d : 0;
      const wasCrit = this._damageEnemy(e, dmg, nx * kb, ny * kb, w.evolved ? '#f43f5e' : '#38bdf8');
      if (w.evolved && wasCrit && p.hp < p.maxHp) {
        p.hp = Math.min(p.maxHp, p.hp + 1);
      }
    }
  }

  _fireBolt(w, might) {
    const p = this.player;
    const count = w.evolved ? 4 : Math.min(3, 1 + Math.floor(w.level / 2));
    const targets = this._nearestEnemies(p.x, p.y, count, 340);
    const dmg = Math.round((WEAPONS.bolt.baseDamage + w.level * 7) * might * (w.evolved ? 1.35 : 1));
    this.audio.playShoot('bolt');

    for (let i = 0; i < count; i++) {
      const t = targets[i % targets.length];
      const angle = t
        ? Math.atan2(t.y - p.y, t.x - p.x) + (i - (count - 1) / 2) * 0.12
        : Math.atan2(p.facingY, p.facingX) + (i - (count - 1) / 2) * 0.18;
      this.projectiles.push({
        kind: 'bolt',
        x: p.x,
        y: p.y,
        vx: Math.cos(angle) * (w.evolved ? 470 : 380),
        vy: Math.sin(angle) * (w.evolved ? 470 : 380),
        dmg,
        radius: w.evolved ? 7 : 5,
        pierce: w.evolved ? 4 : 1 + Math.floor(w.level / 3),
        life: 1.3,
        color: w.evolved ? WEAPONS.bolt.evoColor : WEAPONS.bolt.color,
        hitSet: new Set()
      });
    }
  }

  _fireFireball(w, might) {
    const p = this.player;
    const count = w.evolved ? 3 : 1 + (w.level >= 4 ? 1 : 0);
    const targets = this._nearestEnemies(p.x, p.y, count, 360);
    const dmg = Math.round((WEAPONS.fireball.baseDamage + w.level * 10) * might * (w.evolved ? 1.5 : 1));
    this.audio.playShoot('fireball');

    for (let i = 0; i < count; i++) {
      const t = targets[i % targets.length];
      const angle = t
        ? Math.atan2(t.y - p.y, t.x - p.x) + (i - (count - 1) / 2) * 0.25
        : Math.atan2(p.facingY, p.facingX) + (i - (count - 1) / 2) * 0.3;
      this.projectiles.push({
        kind: 'fireball',
        x: p.x,
        y: p.y,
        vx: Math.cos(angle) * 270,
        vy: Math.sin(angle) * 270,
        dmg,
        radius: w.evolved ? 11 : 8,
        blastRadius: w.evolved ? 86 : 54 + w.level * 6,
        pierce: 1,
        life: 1.8,
        color: w.evolved ? WEAPONS.fireball.evoColor : WEAPONS.fireball.color,
        hitSet: new Set()
      });
    }
  }

  _fireLightning(w, might) {
    const p = this.player;
    const strikes = w.evolved ? 5 : 1 + w.level;
    const targets = this._nearestEnemies(p.x, p.y, strikes, 290);
    if (!targets.length) return;
    const dmg = Math.round((WEAPONS.lightning.baseDamage + w.level * 11) * might * (w.evolved ? 1.55 : 1));
    this.audio.playShoot('lightning');

    for (const t of targets) {
      this.bolts.push({
        x1: t.x + this.rng.range(-18, 18),
        y1: t.y - 180,
        x2: t.x,
        y2: t.y,
        life: 0.22,
        maxLife: 0.22,
        color: w.evolved ? WEAPONS.lightning.evoColor : WEAPONS.lightning.color
      });
      this._damageEnemy(t, dmg, 0, 0, '#fde047', 0.35);
      if (w.evolved) {
        this.rings.push({ x: t.x, y: t.y, r: 8, maxR: 52, life: 0.2, maxLife: 0.2, color: '#67e8f9' });
        for (const e of this.enemies) {
          if (e !== t && e.hp > 0 && Math.hypot(e.x - t.x, e.y - t.y) < 52) {
            this._damageEnemy(e, Math.round(dmg * 0.5), 0, 0, '#67e8f9');
          }
        }
      }
    }
  }

  _fireFrost(w, might) {
    const p = this.player;
    const radius = WEAPONS.frost.baseRange + w.level * 18 + (w.evolved ? 55 : 0);
    const dmg = Math.round((WEAPONS.frost.baseDamage + w.level * 8) * might * (w.evolved ? 1.55 : 1));
    this.audio.playShoot('frost');
    this.rings.push({
      x: p.x,
      y: p.y,
      r: 14,
      maxR: radius,
      life: 0.32,
      maxLife: 0.32,
      color: w.evolved ? '#e0f2fe' : '#7dd3fc'
    });
    for (const e of this.enemies) {
      if (e.hp <= 0) continue;
      const d = Math.hypot(e.x - p.x, e.y - p.y);
      if (d <= radius + e.radius) {
        e.chill = Math.max(e.chill, w.evolved ? 3.0 : 1.8);
        this._damageEnemy(e, dmg, 0, 0, '#7dd3fc');
      }
    }
  }

  _nearestEnemies(x, y, count, maxDist) {
    const list = [];
    for (const e of this.enemies) {
      if (e.hp <= 0) continue;
      const d = Math.hypot(e.x - x, e.y - y);
      if (d <= maxDist) list.push({ e, d });
    }
    list.sort((a, b) => a.d - b.d);
    return list.slice(0, count).map((i) => i.e);
  }

  _updateProjectiles(dt) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      pr.x += pr.vx * dt;
      pr.y += pr.vy * dt;
      pr.life -= dt;
      if (pr.life <= 0) {
        this.projectiles.splice(i, 1);
        continue;
      }

      if (pr.kind === 'fireball' && Math.random() < 0.45) {
        this.particles.push({
          x: pr.x, y: pr.y, vx: (Math.random() - 0.5) * 30, vy: (Math.random() - 0.5) * 30,
          life: 0.22, maxLife: 0.22, size: 3, color: '#fb923c'
        });
      }

      let remove = false;
      for (const e of this.enemies) {
        if (e.hp <= 0 || pr.hitSet.has(e)) continue;
        if (Math.hypot(e.x - pr.x, e.y - pr.y) < e.radius + pr.radius) {
          pr.hitSet.add(e);
          if (pr.kind === 'fireball') {
            this._explodeFireball(pr);
            remove = true;
            break;
          } else {
            const len = Math.hypot(pr.vx, pr.vy) || 1;
            this._damageEnemy(e, pr.dmg, (pr.vx / len) * 65, (pr.vy / len) * 65, pr.color);
            pr.pierce -= 1;
            if (pr.pierce <= 0) {
              remove = true;
              break;
            }
          }
        }
      }
      if (remove) this.projectiles.splice(i, 1);
    }
  }

  _explodeFireball(pr) {
    this.rings.push({ x: pr.x, y: pr.y, r: 8, maxR: pr.blastRadius, life: 0.24, maxLife: 0.24, color: pr.color });
    this._spawnParticles(pr.x, pr.y, '#fb923c', 12, 140);
    this.addTrauma(0.18);
    for (const e of this.enemies) {
      if (e.hp <= 0) continue;
      const dx = e.x - pr.x;
      const dy = e.y - pr.y;
      const d = Math.hypot(dx, dy);
      if (d <= pr.blastRadius + e.radius) {
        const nx = d > 0 ? dx / d : 0;
        const ny = d > 0 ? dy / d : 0;
        this._damageEnemy(e, pr.dmg, nx * 120, ny * 120, '#fb923c');
      }
    }
  }

  _updateEnemyBullets(dt) {
    const p = this.player;
    for (let i = this.enemyBullets.length - 1; i >= 0; i--) {
      const b = this.enemyBullets[i];
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.life -= dt;
      if (b.life <= 0) {
        this.enemyBullets.splice(i, 1);
        continue;
      }
      if (Math.hypot(b.x - p.x, b.y - p.y) < p.radius + b.radius) {
        this._damagePlayer(b.dmg);
        this.enemyBullets.splice(i, 1);
      }
    }
  }

  _updateEnemies(dt) {
    const p = this.player;
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (e.hp <= 0) {
        this.enemies.splice(i, 1);
        continue;
      }

      e.anim += dt * 5;
      if (e.flash > 0) e.flash -= dt;
      if (e.chill > 0) e.chill -= dt;

      const dx = p.x - e.x;
      const dy = p.y - e.y;
      const dist = Math.hypot(dx, dy) || 1;
      const slowMult = e.chill > 0 ? 0.45 : 1;

      // Cultist shoots at mid-range
      if (e.ranged && dist < 260) {
        e.shootCd -= dt;
        if (e.shootCd <= 0) {
          e.shootCd = 2.6;
          this.enemyBullets.push({
            x: e.x,
            y: e.y,
            vx: (dx / dist) * 165,
            vy: (dy / dist) * 165,
            dmg: Math.max(8, Math.round(e.dmg * 0.85)),
            radius: 5,
            life: 2.6,
            color: '#f43f5e'
          });
        }
      }

      // Boss special patterns
      if (e.isBoss) {
        e.patternCd -= dt;
        if (e.patternCd <= 0) {
          e.patternCd = 3.0;
          e.patternIdx = (e.patternIdx + 1) % 2;
          if (e.patternIdx === 0) {
            // Radial cursed orb ring
            const bolts = 12;
            const offset = this.time * 0.7;
            for (let k = 0; k < bolts; k++) {
              const a = offset + (k * Math.PI * 2) / bolts;
              this.enemyBullets.push({
                x: e.x,
                y: e.y,
                vx: Math.cos(a) * 155,
                vy: Math.sin(a) * 155,
                dmg: 16,
                radius: 6,
                life: 3.4,
                color: '#c084fc'
              });
            }
            this.addTrauma(0.25);
          } else {
            // Summon 3 skeletons
            for (let k = 0; k < 3; k++) {
              if (this.enemies.length < MAX_ENEMIES) this._spawnEnemy('skeleton', false);
            }
          }
        }
      }

      const desiredSpeed = e.ranged && dist < 150 ? e.speed * 0.25 : e.speed;
      e.vx = (dx / dist) * desiredSpeed * slowMult + e.kbX;
      e.vy = (dy / dist) * desiredSpeed * slowMult + e.kbY;
      e.kbX *= Math.pow(0.001, dt);
      e.kbY *= Math.pow(0.001, dt);

      e.x += e.vx * dt;
      e.y += e.vy * dt;

      // Soft separation from neighbors (fast O(n) sampled check)
      if (i > 0) {
        const other = this.enemies[i - 1];
        const sx = e.x - other.x;
        const sy = e.y - other.y;
        const sd = Math.hypot(sx, sy);
        const minD = e.radius + other.radius;
        if (sd > 0.01 && sd < minD) {
          const push = (minD - sd) * 0.35;
          e.x += (sx / sd) * push;
          e.y += (sy / sd) * push;
        }
      }

      // Contact damage with player
      if (dist < e.radius + p.radius) {
        this._damagePlayer(e.dmg);
      }
    }
  }

  _damageEnemy(e, rawDmg, kbX, kbY, color = '#ffffff', critBonus = 0) {
    const isCrit = Math.random() < 0.14 + critBonus;
    const dmg = Math.max(1, Math.round(rawDmg * (isCrit ? 1.75 : 1) * (0.92 + Math.random() * 0.16)));
    e.hp -= dmg;
    e.flash = 0.09;
    if (!e.isBoss) {
      e.kbX += kbX;
      e.kbY += kbY;
    }

    this.floaters.push({
      x: e.x + (Math.random() - 0.5) * 14,
      y: e.y - e.radius,
      vy: isCrit ? -68 : -46,
      text: isCrit ? `${dmg}!` : `${dmg}`,
      color: isCrit ? '#fde047' : color,
      scale: isCrit ? 1.35 : 1.0,
      life: 0.58,
      maxLife: 0.58
    });

    this.audio.playHit(isCrit);

    if (e.hp <= 0) {
      this._onEnemyKilled(e);
    } else if (isCrit && (e.isElite || e.isBoss)) {
      this.triggerHitStop(0.032);
    }
    return isCrit;
  }

  _onEnemyKilled(e) {
    this.kills += 1;
    this.streak += 1;
    this.streakTimer = 2.8;
    if (this.streak > this.maxStreak) this.maxStreak = this.streak;
    if (this.streak === 10 || this.streak === 25 || this.streak === 50 || this.streak === 100) {
      const label = this.streak >= 100 ? '🔥 100x GODLIKE!' : this.streak >= 50 ? '⚡ 50x UNSTOPPABLE!' : this.streak >= 25 ? '🔥 25x RAMPAGE!' : '✦ 10x STREAK!';
      this.floaters.push({ x: this.player.x, y: this.player.y - 34, vy: -45, text: label, color: '#fbbf24', scale: 1.35, life: 1.0, maxLife: 1.0 });
      this.goldEarned += Math.max(3, Math.round(this.streak * 0.25));
    }
    this.audio.playKill();
    this._spawnParticles(e.x, e.y, e.color, e.isBoss ? 36 : e.isElite ? 18 : 7, e.isBoss ? 220 : 120);

    // XP Gem
    this.pickups.push({
      kind: 'xp',
      x: e.x,
      y: e.y,
      value: e.xp,
      color: e.xp >= 20 ? '#c084fc' : e.xp >= 10 ? '#38bdf8' : '#34d399',
      magnetized: false
    });

    // Gold drop chance
    if (e.isBoss || e.isElite || Math.random() < 0.22) {
      this.pickups.push({
        kind: 'gold',
        x: e.x + 8,
        y: e.y - 6,
        value: e.isBoss ? 120 : e.isElite ? 28 : 4,
        color: '#fbbf24',
        magnetized: false
      });
    }

    // Occasional meat heal drop
    if (!e.isBoss && Math.random() < 0.018) {
      this.pickups.push({ kind: 'heal', x: e.x - 8, y: e.y + 6, value: 25, color: '#fb7185', magnetized: false });
    }

    // Elite drops Treasure Chest
    if (e.isElite) {
      this.pickups.push({ kind: 'chest', x: e.x, y: e.y, value: 1, color: '#f59e0b', magnetized: false });
      this.addTrauma(0.45);
      this.triggerHitStop(0.055);
    }

    // Boss Defeated!
    if (e.isBoss) {
      this.bossRef = null;
      this.bossDefeated = true;
      this.addTrauma(0.85);
      this.triggerHitStop(0.09);
      this.audio.playChest();
      this.audio.setIntensity(0);
      this.goldEarned += Math.round(150 * this.getStat('greed'));
      this.runEnded = true;
      this.paused = true;
      this._emitHud();
      this.callbacks.onRunEnd?.({
        victory: true,
        time: this.time,
        kills: this.kills,
        level: this.player.level,
        gold: this.goldEarned,
        maxStreak: this.maxStreak,
        heroId: this.player.heroId,
        seed: this.isDaily ? this.rng.seedLabel : null
      });
    }
  }

  _damagePlayer(rawDmg) {
    const p = this.player;
    if (p.invuln > 0 || this.runEnded) return;
    const dmg = Math.max(1, rawDmg - p.armor);
    p.hp = Math.max(0, p.hp - dmg);
    p.invuln = 0.55;
    this.audio.playPlayerHurt();
    this.addTrauma(0.42);
    this._spawnParticles(p.x, p.y, '#ef4444', 10, 120);
    this.floaters.push({
      x: p.x, y: p.y - 22, vy: -50, text: `-${dmg}`, color: '#ef4444', scale: 1.2, life: 0.65, maxLife: 0.65
    });

    if (p.hp <= 0) {
      if (!this.reviveUsed && this.time >= 20 && typeof this.callbacks.onLastStand === 'function') {
        this.lastStandOpen = true;
        this.paused = true;
        this._emitHud();
        this.callbacks.onLastStand({
          time: this.time,
          kills: this.kills,
          level: p.level,
          remainToBoss: Math.max(0, BOSS_SPAWN_TIME - this.time)
        });
        return;
      }
      this._finalizeDefeat();
    }
  }

  _updatePickups(dt) {
    const p = this.player;
    const magnetR = this.getStat('magnet');
    const greed = this.getStat('greed');

    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const item = this.pickups[i];
      const dx = p.x - item.x;
      const dy = p.y - item.y;
      const d = Math.hypot(dx, dy);

      if (item.kind !== 'chest' && d < magnetR) {
        item.magnetized = true;
      }

      if (item.magnetized) {
        const pullSpeed = 420;
        item.x += (dx / (d || 1)) * pullSpeed * dt;
        item.y += (dy / (d || 1)) * pullSpeed * dt;
      }

      if (d < p.radius + 14) {
        this.pickups.splice(i, 1);
        if (item.kind === 'xp') {
          this.audio.playGem();
          p.xp += item.value * greed;
          while (p.xp >= p.xpNeeded) {
            p.xp -= p.xpNeeded;
            p.level += 1;
            p.xpNeeded = Math.round(18 + p.level * 12 + Math.pow(p.level, 1.45) * 4);
            this._triggerLevelUp();
          }
        } else if (item.kind === 'gold') {
          const g = Math.max(1, Math.round(item.value * greed));
          this.goldEarned += g;
          this.audio.playGold();
          this.floaters.push({ x: p.x, y: p.y - 20, vy: -40, text: `+${g}g`, color: '#fbbf24', scale: 1.0, life: 0.6, maxLife: 0.6 });
        } else if (item.kind === 'heal') {
          p.hp = Math.min(p.maxHp, p.hp + item.value);
          this.audio.playGold();
          this.floaters.push({ x: p.x, y: p.y - 20, vy: -40, text: `+${item.value} HP`, color: '#34d399', scale: 1.1, life: 0.7, maxLife: 0.7 });
        } else if (item.kind === 'chest') {
          this.audio.playChest();
          const bonusGold = Math.round(35 * greed);
          this.goldEarned += bonusGold;
          this.showBanner(`TREASURE CHEST! +${bonusGold} GOLD & FREE UPGRADE`, 2.6);
          this._triggerLevelUp();
        }
      }
    }
  }

  _triggerLevelUp() {
    const choices = this._rollUpgradeChoices(3);
    if (!choices.length) {
      // All maxed: grant heal + gold
      this.player.hp = Math.min(this.player.maxHp, this.player.hp + 20);
      this.goldEarned += 25;
      return;
    }
    this.levelUpOpen = true;
    this.paused = true;
    this.audio.playLevelUp();
    this._emitHud();
    this.callbacks.onLevelUp?.(choices);
  }

  _rollUpgradeChoices(count) {
    const p = this.player;
    const pool = [];

    // 1. Check weapon evolutions first (high priority!)
    for (const [id, w] of Object.entries(p.weapons)) {
      const def = WEAPONS[id];
      if (!w.evolved && w.level >= def.maxLevel && (p.passives[def.evoPassive] || 0) >= 1) {
        pool.push({
          kind: 'evolve',
          id,
          name: def.evoName,
          icon: def.icon,
          color: def.evoColor,
          badge: '★ EVOLVE!',
          desc: def.evoDesc,
          weight: 99
        });
      }
    }

    // 2. Existing & new weapons (up to 4 weapon slots)
    const weaponCount = Object.keys(p.weapons).length;
    for (const def of Object.values(WEAPONS)) {
      const cur = p.weapons[def.id];
      if (cur) {
        if (cur.level < def.maxLevel) {
          pool.push({
            kind: 'weapon',
            id: def.id,
            name: def.name,
            icon: def.icon,
            color: def.color,
            badge: `LV ${cur.level} → ${cur.level + 1}`,
            desc: `${def.desc} (+Damage & Speed)`,
            weight: 10
          });
        }
      } else if (weaponCount < 4) {
        pool.push({
          kind: 'weapon',
          id: def.id,
          name: def.name,
          icon: def.icon,
          color: def.color,
          badge: 'NEW WEAPON',
          desc: def.desc,
          weight: 8
        });
      }
    }

    // 3. Passives (up to 4 passive slots)
    const passiveCount = Object.keys(p.passives).length;
    for (const def of Object.values(PASSIVES)) {
      const cur = p.passives[def.id] || 0;
      if (cur > 0) {
        if (cur < def.maxLevel) {
          pool.push({
            kind: 'passive',
            id: def.id,
            name: def.name,
            icon: def.icon,
            color: def.color,
            badge: `LV ${cur} → ${cur + 1}`,
            desc: def.desc,
            weight: 9
          });
        }
      } else if (passiveCount < 4) {
        pool.push({
          kind: 'passive',
          id: def.id,
          name: def.name,
          icon: def.icon,
          color: def.color,
          badge: 'NEW PASSIVE',
          desc: def.desc,
          weight: 7
        });
      }
    }

    // Weighted pick without duplicates
    const chosen = [];
    const copy = [...pool];
    // Evolutions always appear first if available
    const evos = copy.filter((c) => c.kind === 'evolve');
    for (const ev of evos) {
      if (chosen.length < count) {
        chosen.push(ev);
        copy.splice(copy.indexOf(ev), 1);
      }
    }

    while (chosen.length < count && copy.length > 0) {
      const totalW = copy.reduce((s, c) => s + c.weight, 0);
      let roll = this.rng.range(0, totalW);
      let idx = 0;
      for (let i = 0; i < copy.length; i++) {
        roll -= copy[i].weight;
        if (roll <= 0) {
          idx = i;
          break;
        }
      }
      chosen.push(copy.splice(idx, 1)[0]);
    }
    return chosen;
  }

  applyUpgradeChoice(choice) {
    const p = this.player;
    if (choice.kind === 'evolve') {
      p.weapons[choice.id].evolved = true;
      this.showBanner(`★ EVOLVED: ${choice.name.toUpperCase()}!`, 2.6);
      this.addTrauma(0.35);
    } else if (choice.kind === 'weapon') {
      if (p.weapons[choice.id]) {
        p.weapons[choice.id].level += 1;
      } else {
        p.weapons[choice.id] = { level: 1, cd: 0.2, evolved: false };
      }
    } else if (choice.kind === 'passive') {
      p.passives[choice.id] = (p.passives[choice.id] || 0) + 1;
      if (choice.id === 'vitality') {
        p.maxHp += 25;
        p.hp = Math.min(p.maxHp, p.hp + 30);
      }
    }
    this.levelUpOpen = false;
    this.paused = false;
    this._emitHud();
  }

  _spawnParticles(x, y, color, count, speed) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = speed * (0.35 + Math.random() * 0.75);
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        life: 0.28 + Math.random() * 0.22,
        maxLife: 0.5,
        size: 2 + Math.floor(Math.random() * 3),
        color
      });
    }
  }

  _updateEffects(dt) {
    for (let i = this.slashes.length - 1; i >= 0; i--) {
      this.slashes[i].life -= dt;
      if (this.slashes[i].life <= 0) this.slashes.splice(i, 1);
    }
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      this.bolts[i].life -= dt;
      if (this.bolts[i].life <= 0) this.bolts.splice(i, 1);
    }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.life -= dt;
      const t = 1 - Math.max(0, r.life / r.maxLife);
      r.r = r.maxR * (1 - Math.pow(1 - t, 3));
      if (r.life <= 0) this.rings.splice(i, 1);
    }
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vx *= 0.92;
      pt.vy *= 0.92;
      pt.life -= dt;
      if (pt.life <= 0) this.particles.splice(i, 1);
    }
    for (let i = this.floaters.length - 1; i >= 0; i--) {
      const f = this.floaters[i];
      f.y += f.vy * dt;
      f.vy *= 0.92;
      f.life -= dt;
      if (f.life <= 0) this.floaters.splice(i, 1);
    }
    for (let i = this.afterimages.length - 1; i >= 0; i--) {
      this.afterimages[i].life -= dt;
      if (this.afterimages[i].life <= 0) this.afterimages.splice(i, 1);
    }
  }

  _updateCamera(dt) {
    const p = this.player;
    this.cam.x += (p.x - this.cam.x) * Math.min(1, dt * 8.5);
    this.cam.y += (p.y - this.cam.y) * Math.min(1, dt * 8.5);
    if (this.cam.trauma > 0) {
      this.cam.trauma = Math.max(0, this.cam.trauma - dt * 1.8);
      this.cam.shakeT += dt * 36;
    }
  }

  _emitHud() {
    const p = this.player;
    this.callbacks.onHudUpdate?.({
      hp: Math.ceil(p.hp),
      maxHp: p.maxHp,
      xp: p.xp,
      xpNeeded: p.xpNeeded,
      level: p.level,
      time: this.time,
      kills: this.kills,
      gold: this.goldEarned,
      streak: this.streak,
      dashCd: p.dashCd,
      weapons: p.weapons,
      passives: p.passives,
      boss: this.bossRef ? { name: 'THE CRYPT LICH', hp: Math.max(0, this.bossRef.hp), maxHp: this.bossRef.maxHp } : null
    });
  }

  render() {
    const ctx = this.ctx;
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#0d0f1a';
    ctx.fillRect(0, 0, this.width, this.height);

    if (!this.player) return;

    const shake = this.cam.trauma * this.cam.trauma;
    const shakeX = shake * 12 * Math.sin(this.cam.shakeT * 1.7);
    const shakeY = shake * 9 * Math.sin(this.cam.shakeT * 2.3);
    const ox = Math.round(this.width / 2 - this.cam.x + shakeX);
    const oy = Math.round(this.height / 2 - this.cam.y + shakeY);

    ctx.save();
    ctx.translate(ox, oy);

    // 1. Tiled pixel stone crypt floor
    this._drawCryptFloor(ctx);

    // 2. Ground rings & slashes
    for (const r of this.rings) {
      const a = Math.max(0, r.life / r.maxLife);
      ctx.save();
      ctx.globalAlpha = a * 0.7;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    for (const s of this.slashes) {
      const a = Math.max(0, s.life / s.maxLife);
      ctx.save();
      ctx.globalAlpha = a * 0.85;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.evolved ? 14 : 10;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.range * 0.85, s.angle - s.arc * 0.5, s.angle + s.arc * 0.5);
      ctx.stroke();
      ctx.restore();
    }

    // 3. Pickups
    for (const item of this.pickups) {
      if (item.kind === 'chest') {
        const img = this.sprites.chest;
        const bob = Math.sin(this.time * 5) * 3;
        ctx.drawImage(img, Math.round(item.x - img.width / 2), Math.round(item.y - img.height / 2 + bob));
      } else if (item.kind === 'xp') {
        ctx.fillStyle = item.color;
        ctx.fillRect(Math.round(item.x - 3), Math.round(item.y - 4), 6, 8);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(Math.round(item.x - 1), Math.round(item.y - 2), 2, 2);
      } else if (item.kind === 'gold') {
        ctx.fillStyle = '#fbbf24';
        ctx.fillRect(Math.round(item.x - 4), Math.round(item.y - 4), 8, 8);
        ctx.fillStyle = '#fef08a';
        ctx.fillRect(Math.round(item.x - 2), Math.round(item.y - 2), 3, 3);
      } else if (item.kind === 'heal') {
        ctx.fillStyle = '#fb7185';
        ctx.fillRect(Math.round(item.x - 5), Math.round(item.y - 5), 10, 10);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(Math.round(item.x - 1), Math.round(item.y - 3), 2, 6);
        ctx.fillRect(Math.round(item.x - 3), Math.round(item.y - 1), 6, 2);
      }
    }

    // 4. Dash afterimages
    const heroFrames = this.sprites.heroes[this.player.heroId] || this.sprites.heroes.knight;
    for (const ai of this.afterimages) {
      ctx.save();
      ctx.globalAlpha = (ai.life / ai.maxLife) * 0.45;
      this._drawSprite(ctx, heroFrames[0], ai.x, ai.y, ai.flip, 1);
      ctx.restore();
    }

    // 5. Enemies
    for (const e of this.enemies) {
      const frames = this.sprites.enemies[e.type] || this.sprites.enemies.slime;
      const img = frames[Math.floor(e.anim) % frames.length];
      const flip = e.x > this.player.x;
      const scale = e.isElite ? 1.45 : 1;

      // Ground shadow
      ctx.fillStyle = 'rgba(0,0,0,0.42)';
      ctx.beginPath();
      ctx.ellipse(e.x, e.y + e.radius * 0.85, e.radius * 0.85, e.radius * 0.35, 0, 0, Math.PI * 2);
      ctx.fill();

      // Elite golden aura
      if (e.isElite) {
        ctx.strokeStyle = 'rgba(251,191,36,0.7)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.radius + 5, 0, Math.PI * 2);
        ctx.stroke();
      }

      this._drawSprite(ctx, img, e.x, e.y, flip, scale);

      if (e.flash > 0) {
        ctx.fillStyle = 'rgba(255,255,255,0.65)';
        ctx.fillRect(Math.round(e.x - e.radius), Math.round(e.y - e.radius), e.radius * 2, e.radius * 2);
      } else if (e.chill > 0) {
        ctx.fillStyle = 'rgba(125,211,252,0.32)';
        ctx.fillRect(Math.round(e.x - e.radius), Math.round(e.y - e.radius), e.radius * 2, e.radius * 2);
      }

      // Mini HP bar for elites
      if (e.isElite && e.hp < e.maxHp) {
        const bw = 36;
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(e.x - bw / 2, e.y - e.radius - 10, bw, 5);
        ctx.fillStyle = '#f59e0b';
        ctx.fillRect(e.x - bw / 2 + 1, e.y - e.radius - 9, (bw - 2) * Math.max(0, e.hp / e.maxHp), 3);
      }
    }

    // 6. Player
    const p = this.player;
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath();
    ctx.ellipse(p.x, p.y + 12, 11, 5, 0, 0, Math.PI * 2);
    ctx.fill();

    if (!(p.invuln > 0 && Math.floor(this.time * 24) % 2 === 0)) {
      const pFrame = heroFrames[Math.floor(p.animTime) % heroFrames.length];
      this._drawSprite(ctx, pFrame, p.x, p.y, p.facingX < 0, 1);
    }

    // Player inline HP bar
    const hpW = 30;
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(Math.round(p.x - hpW / 2), Math.round(p.y + 19), hpW, 5);
    ctx.fillStyle = p.hp / p.maxHp > 0.35 ? '#22c55e' : '#ef4444';
    ctx.fillRect(Math.round(p.x - hpW / 2 + 1), Math.round(p.y + 20), Math.round((hpW - 2) * (p.hp / p.maxHp)), 3);

    // 7. Orbiting orbs
    if (p.weapons.orbs) {
      const w = p.weapons.orbs;
      const count = w.evolved ? 5 : 1 + w.level;
      const orbitR = w.evolved ? 78 : 58 + w.level * 4;
      for (let i = 0; i < count; i++) {
        const a = this.orbAngle + (i * Math.PI * 2) / count;
        const ox2 = p.x + Math.cos(a) * orbitR;
        const oy2 = p.y + Math.sin(a) * orbitR;
        ctx.fillStyle = w.evolved ? '#fbbf24' : '#22d3ee';
        ctx.beginPath();
        ctx.arc(ox2, oy2, w.evolved ? 9 : 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(ox2 - 2, oy2 - 2, 4, 4);
      }
    }

    // 8. Projectiles & enemy bullets
    for (const pr of this.projectiles) {
      ctx.fillStyle = pr.color;
      ctx.beginPath();
      ctx.arc(pr.x, pr.y, pr.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(pr.x - 2, pr.y - 2, 4, 4);
    }
    for (const b of this.enemyBullets) {
      ctx.fillStyle = b.color;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffe4e6';
      ctx.fillRect(b.x - 1.5, b.y - 1.5, 3, 3);
    }

    // 9. Lightning bolts
    for (const b of this.bolts) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, b.life / b.maxLife);
      ctx.strokeStyle = b.color;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(b.x1, b.y1);
      const midX = (b.x1 + b.x2) / 2 + (Math.random() - 0.5) * 26;
      const midY = (b.y1 + b.y2) / 2;
      ctx.lineTo(midX, midY);
      ctx.lineTo(b.x2, b.y2);
      ctx.stroke();
      ctx.restore();
    }

    // 10. Particles
    for (const pt of this.particles) {
      ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
      ctx.fillStyle = pt.color;
      ctx.fillRect(Math.round(pt.x), Math.round(pt.y), pt.size, pt.size);
    }
    ctx.globalAlpha = 1;

    // 11. Floating damage numbers
    ctx.textAlign = 'center';
    for (const f of this.floaters) {
      const a = Math.max(0, f.life / f.maxLife);
      ctx.globalAlpha = a;
      ctx.font = `bold ${Math.round(13 * f.scale)}px "Courier New", monospace`;
      ctx.fillStyle = '#090b12';
      ctx.fillText(f.text, Math.round(f.x + 1), Math.round(f.y + 1));
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, Math.round(f.x), Math.round(f.y));
    }
    ctx.globalAlpha = 1;

    ctx.restore();

    // 12. Subtle torchlit vignette
    const grad = ctx.createRadialGradient(
      this.width / 2, this.height / 2, Math.min(this.width, this.height) * 0.28,
      this.width / 2, this.height / 2, Math.max(this.width, this.height) * 0.72
    );
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, 'rgba(5,6,14,0.62)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, this.width, this.height);

    // 13. Event banner
    if (this.bannerTimer > 0 && this.bannerText) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, this.bannerTimer);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
      ctx.fillRect(this.width / 2 - 220, 68, 440, 34);
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 2;
      ctx.strokeRect(this.width / 2 - 220, 68, 440, 34);
      ctx.fillStyle = '#fef08a';
      ctx.font = 'bold 15px "Courier New", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(this.bannerText, this.width / 2, 90);
      ctx.restore();
    }

    // 14. Touch joystick visual indicator
    if (this.touchStick.active) {
      ctx.save();
      ctx.strokeStyle = 'rgba(148,163,184,0.45)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(this.touchStick.startX, this.touchStick.startY, 44, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(56,189,248,0.6)';
      ctx.beginPath();
      ctx.arc(
        this.touchStick.startX + this.touchStick.dx * 44,
        this.touchStick.startY + this.touchStick.dy * 44,
        16, 0, Math.PI * 2
      );
      ctx.fill();
      ctx.restore();
    }
  }

  _drawCryptFloor(ctx) {
    const startX = Math.floor((this.cam.x - this.width / 2) / WORLD_TILE) - 1;
    const endX = Math.ceil((this.cam.x + this.width / 2) / WORLD_TILE) + 1;
    const startY = Math.floor((this.cam.y - this.height / 2) / WORLD_TILE) - 1;
    const endY = Math.ceil((this.cam.y + this.height / 2) / WORLD_TILE) + 1;

    for (let ty = startY; ty <= endY; ty++) {
      for (let tx = startX; tx <= endX; tx++) {
        const px = tx * WORLD_TILE;
        const py = ty * WORLD_TILE;
        const hash = Math.abs(Math.imul(tx * 374761393 + ty * 668265263, 1274126177)) % 100;
        ctx.fillStyle = (tx + ty) % 2 === 0 ? '#141726' : '#111421';
        ctx.fillRect(px, py, WORLD_TILE, WORLD_TILE);
        ctx.strokeStyle = '#1d2236';
        ctx.lineWidth = 1;
        ctx.strokeRect(px + 0.5, py + 0.5, WORLD_TILE - 1, WORLD_TILE - 1);

        if (hash < 9) {
          // Subtle cracked stone pixel detail
          ctx.fillStyle = '#232942';
          ctx.fillRect(px + 10, py + 14, 12, 2);
          ctx.fillRect(px + 20, py + 16, 6, 2);
        } else if (hash === 42) {
          // Faint arcane floor rune
          ctx.fillStyle = 'rgba(139, 92, 246, 0.14)';
          ctx.fillRect(px + 18, py + 18, 12, 12);
          ctx.fillStyle = 'rgba(56, 189, 248, 0.18)';
          ctx.fillRect(px + 22, py + 22, 4, 4);
        }
      }
    }
  }

  _drawSprite(ctx, img, x, y, flip, scale = 1) {
    const w = img.width * scale;
    const h = img.height * scale;
    ctx.save();
    ctx.translate(Math.round(x), Math.round(y));
    if (flip) ctx.scale(-1, 1);
    ctx.drawImage(img, Math.round(-w / 2), Math.round(-h / 2), Math.round(w), Math.round(h));
    ctx.restore();
  }
}
