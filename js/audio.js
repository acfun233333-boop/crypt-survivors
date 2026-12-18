// Web Audio API 8-bit chiptune & SFX mixer with Master / Music / SFX buses + limiter
export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.musicGain = null;
    this.sfxGain = null;
    this.limiter = null;
    this.musicVol = 0.55;
    this.sfxVol = 0.75;
    this.muted = false;
    this.bgmTimer = null;
    this.bgmStep = 0;
    this.intensity = 0; // 0 = normal, 1 = swarm/elite, 2 = boss
    this.lastHitSfx = 0;
    this.lastGemSfx = 0;
    this.gemPitchCombo = 0;
  }

  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    this.ctx = new AudioCtx();

    // Limiter on Master to prevent clipping when many SFX stack
    this.limiter = this.ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -6;
    this.limiter.knee.value = 12;
    this.limiter.ratio.value = 12;
    this.limiter.attack.value = 0.003;
    this.limiter.release.value = 0.12;

    this.masterGain = this.ctx.createGain();
    this.musicGain = this.ctx.createGain();
    this.sfxGain = this.ctx.createGain();

    this.musicGain.connect(this.masterGain);
    this.sfxGain.connect(this.masterGain);
    this.masterGain.connect(this.limiter);
    this.limiter.connect(this.ctx.destination);

    this.applyVolumes();
  }

  setVolumes(musicVol, sfxVol) {
    this.musicVol = Math.max(0, Math.min(1, musicVol));
    this.sfxVol = Math.max(0, Math.min(1, sfxVol));
    this.applyVolumes();
  }

  toggleMute() {
    this.muted = !this.muted;
    this.applyVolumes();
    return this.muted;
  }

  applyVolumes() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    // Quadratic slider-to-gain curve so volume changes feel even
    const m = this.muted ? 0 : this.musicVol * this.musicVol * 0.35;
    const s = this.muted ? 0 : this.sfxVol * this.sfxVol * 0.65;
    this.musicGain.gain.setTargetAtTime(m, now, 0.02);
    this.sfxGain.gain.setTargetAtTime(s, now, 0.02);
  }

  setIntensity(level) {
    this.intensity = level;
  }

  startMusic() {
    this.init();
    if (!this.ctx || this.bgmTimer) return;
    this.bgmStep = 0;
    const bassNotes = [110, 110, 130.81, 110, 98, 98, 123.47, 82.41];
    const arpNotes = [220, 261.63, 329.63, 392, 440, 392, 329.63, 261.63];
    const bossArp = [293.66, 349.23, 440, 523.25, 440, 349.23, 329.63, 293.66];

    this.bgmTimer = setInterval(() => {
      if (!this.ctx || this.ctx.state !== 'running' || this.muted || this.musicVol <= 0.01) return;
      const now = this.ctx.currentTime;
      const step = this.bgmStep++;

      // Bassline every 2 steps
      if (step % 2 === 0) {
        const freq = bassNotes[(step >> 1) % bassNotes.length];
        this._tone(freq, 'triangle', 0.16, 0.22, this.musicGain, now);
      }

      // Pulse arp layer (intensity >= 0 subtle, louder at 1+)
      const melody = this.intensity >= 2 ? bossArp : arpNotes;
      const arpFreq = melody[step % melody.length];
      const arpGain = this.intensity >= 1 ? 0.11 : 0.06;
      this._tone(arpFreq, 'square', 0.09, arpGain, this.musicGain, now);

      // Extra high octave stinger on boss/swarm intensity
      if (this.intensity >= 1 && step % 4 === 2) {
        this._tone(arpFreq * 2, 'square', 0.06, 0.06, this.musicGain, now);
      }
    }, 155);
  }

  stopMusic() {
    if (this.bgmTimer) {
      clearInterval(this.bgmTimer);
      this.bgmTimer = null;
    }
  }

  _tone(freq, type, duration, gainVal, bus, startTime = null, slideTo = null) {
    if (!this.ctx || !bus) return;
    const now = startTime ?? this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), now + duration);
    }
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(gainVal, now + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(g);
    g.connect(bus);
    osc.start(now);
    osc.stop(now + duration + 0.01);
  }

  playHit(isCrit = false) {
    if (!this.ctx || this.muted) return;
    const nowMs = performance.now();
    if (nowMs - this.lastHitSfx < 42) return; // polyphony throttle
    this.lastHitSfx = nowMs;
    const jitter = 0.92 + Math.random() * 0.16;
    if (isCrit) {
      this._tone(520 * jitter, 'square', 0.09, 0.22, this.sfxGain, null, 180);
    } else {
      this._tone(240 * jitter, 'sawtooth', 0.06, 0.14, this.sfxGain, null, 95);
    }
  }

  playKill() {
    if (!this.ctx || this.muted) return;
    const jitter = 0.9 + Math.random() * 0.2;
    this._tone(190 * jitter, 'square', 0.08, 0.16, this.sfxGain, null, 65);
  }

  playGem() {
    if (!this.ctx || this.muted) return;
    const nowMs = performance.now();
    if (nowMs - this.lastGemSfx < 35) return;
    if (nowMs - this.lastGemSfx < 350) {
      this.gemPitchCombo = Math.min(12, this.gemPitchCombo + 1);
    } else {
      this.gemPitchCombo = 0;
    }
    this.lastGemSfx = nowMs;
    const freq = 520 * Math.pow(1.055, this.gemPitchCombo);
    this._tone(freq, 'sine', 0.075, 0.15, this.sfxGain, null, freq * 1.25);
  }

  playGold() {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    this._tone(880, 'square', 0.07, 0.14, this.sfxGain, now);
    this._tone(1320, 'square', 0.1, 0.14, this.sfxGain, now + 0.06);
  }

  playDash() {
    if (!this.ctx || this.muted) return;
    this._tone(360, 'triangle', 0.11, 0.2, this.sfxGain, null, 120);
  }

  playPlayerHurt() {
    if (!this.ctx || this.muted) return;
    this._tone(160, 'sawtooth', 0.16, 0.28, this.sfxGain, null, 55);
  }

  playLevelUp() {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const notes = [440, 554.37, 659.25, 880];
    notes.forEach((n, i) => {
      this._tone(n, 'square', 0.12, 0.18, this.sfxGain, now + i * 0.065);
    });
  }

  playChest() {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    notes.forEach((n, i) => {
      this._tone(n, 'triangle', 0.14, 0.22, this.sfxGain, now + i * 0.07);
    });
  }

  playBossSpawn() {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    this._tone(110, 'sawtooth', 0.35, 0.3, this.sfxGain, now, 55);
    this._tone(146.8, 'square', 0.35, 0.22, this.sfxGain, now + 0.18, 73.4);
  }

  playShoot(kind) {
    if (!this.ctx || this.muted) return;
    const j = 0.94 + Math.random() * 0.12;
    if (kind === 'blade') {
      this._tone(300 * j, 'triangle', 0.07, 0.12, this.sfxGain, null, 110);
    } else if (kind === 'fireball') {
      this._tone(220 * j, 'sawtooth', 0.1, 0.13, this.sfxGain, null, 85);
    } else if (kind === 'lightning') {
      this._tone(920 * j, 'square', 0.07, 0.13, this.sfxGain, null, 280);
    } else if (kind === 'frost') {
      this._tone(680 * j, 'sine', 0.12, 0.14, this.sfxGain, null, 340);
    } else {
      this._tone(620 * j, 'square', 0.05, 0.09, this.sfxGain, null, 380);
    }
  }
}
