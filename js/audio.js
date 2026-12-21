// Web Audio API 8-bit chiptune & SFX mixer with Master / Music / SFX buses + limiter
const BASS = [110, 110, 130.81, 110, 98, 98, 123.47, 82.41];
const ARP = [220, 261.63, 329.63, 392, 440, 392, 329.63, 261.63];
const BOSS_ARP = [293.66, 349.23, 440, 523.25, 440, 349.23, 329.63, 293.66];
const SHOOT_SFX = {
  blade: [300, 'triangle', 0.07, 0.12, 110],
  fireball: [220, 'sawtooth', 0.1, 0.13, 85],
  lightning: [920, 'square', 0.07, 0.13, 280],
  frost: [680, 'sine', 0.12, 0.14, 340],
  bolt: [620, 'square', 0.05, 0.09, 380]
};

export class SoundEngine {
  constructor() {
    Object.assign(this, {
      ctx: null, masterGain: null, musicGain: null, sfxGain: null, limiter: null,
      musicVol: 0.55, sfxVol: 0.75, muted: false, bgmTimer: null, bgmStep: 0,
      intensity: 0, lastHitSfx: 0, lastGemSfx: 0, gemPitchCombo: 0
    });
  }

  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AudioCtx = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
    if (!AudioCtx) return;
    this.ctx = new AudioCtx();
    const lim = (this.limiter = this.ctx.createDynamicsCompressor());
    lim.threshold.value = -6;
    lim.knee.value = 12;
    lim.ratio.value = 12;
    lim.attack.value = 0.003;
    lim.release.value = 0.12;
    this.masterGain = this.ctx.createGain();
    this.musicGain = this.ctx.createGain();
    this.sfxGain = this.ctx.createGain();
    this.musicGain.connect(this.masterGain);
    this.sfxGain.connect(this.masterGain);
    this.masterGain.connect(lim);
    lim.connect(this.ctx.destination);
    this.applyVolumes();
  }

  setVolumes(musicVol, sfxVol) {
    if (Number.isFinite(musicVol)) this.musicVol = Math.max(0, Math.min(1, musicVol));
    if (Number.isFinite(sfxVol)) this.sfxVol = Math.max(0, Math.min(1, sfxVol));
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
    this.musicGain.gain.setTargetAtTime(this.muted ? 0 : this.musicVol * this.musicVol * 0.35, now, 0.02);
    this.sfxGain.gain.setTargetAtTime(this.muted ? 0 : this.sfxVol * this.sfxVol * 0.65, now, 0.02);
  }

  setIntensity(level) { this.intensity = level; }

  startMusic() {
    this.init();
    if (!this.ctx || this.bgmTimer) return;
    this.bgmStep = 0;
    this.bgmTimer = setInterval(() => {
      if (!this.ctx || this.ctx.state !== 'running' || this.muted || this.musicVol <= 0.01) return;
      const now = this.ctx.currentTime;
      const step = this.bgmStep++;
      if ((step & 1) === 0) this._tone(BASS[(step >> 1) & 7], 'triangle', 0.16, 0.22, this.musicGain, now);
      const freq = (this.intensity >= 2 ? BOSS_ARP : ARP)[step & 7];
      this._tone(freq, 'square', 0.09, this.intensity >= 1 ? 0.11 : 0.06, this.musicGain, now);
      if (this.intensity >= 1 && (step & 3) === 2) this._tone(freq * 2, 'square', 0.06, 0.06, this.musicGain, now);
    }, 155);
  }

  stopMusic() {
    if (this.bgmTimer) { clearInterval(this.bgmTimer); this.bgmTimer = null; }
  }

  _tone(freq, type, dur, gainVal, bus, startTime = null, slideTo = null) {
    if (!this.ctx || !bus) return;
    const now = startTime ?? this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), now + dur);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(gainVal, now + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(g);
    g.connect(bus);
    osc.start(now);
    osc.stop(now + dur + 0.01);
  }

  _seq(notes, type, dur, gain, stepSec) {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    notes.forEach((n, i) => this._tone(n, type, dur, gain, this.sfxGain, now + i * stepSec));
  }

  _sfx(freq, type, dur, gain, slideTo) {
    if (this.ctx && !this.muted) this._tone(freq, type, dur, gain, this.sfxGain, null, slideTo);
  }

  playHit(isCrit = false) {
    if (!this.ctx || this.muted) return;
    const nowMs = performance.now();
    if (nowMs - this.lastHitSfx < 42) return;
    this.lastHitSfx = nowMs;
    const j = 0.92 + Math.random() * 0.16;
    this._sfx((isCrit ? 520 : 240) * j, isCrit ? 'square' : 'sawtooth', isCrit ? 0.09 : 0.06, isCrit ? 0.22 : 0.14, isCrit ? 180 : 95);
  }

  playGem() {
    if (!this.ctx || this.muted) return;
    const nowMs = performance.now();
    if (nowMs - this.lastGemSfx < 35) return;
    this.gemPitchCombo = nowMs - this.lastGemSfx < 350 ? Math.min(12, this.gemPitchCombo + 1) : 0;
    this.lastGemSfx = nowMs;
    const f = 520 * Math.pow(1.055, this.gemPitchCombo);
    this._sfx(f, 'sine', 0.075, 0.15, f * 1.25);
  }

  playKill() { this._sfx(190 * (0.9 + Math.random() * 0.2), 'square', 0.08, 0.16, 65); }
  playDash() { this._sfx(360, 'triangle', 0.11, 0.2, 120); }
  playPlayerHurt() { this._sfx(160, 'sawtooth', 0.16, 0.28, 55); }
  playGold() { this._seq([880, 1320], 'square', 0.085, 0.14, 0.06); }
  playLevelUp() { this._seq([440, 554.37, 659.25, 880], 'square', 0.12, 0.18, 0.065); }
  playChest() { this._seq([523.25, 659.25, 783.99, 1046.5, 1318.5], 'triangle', 0.14, 0.22, 0.07); }

  playBossSpawn() {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    this._tone(110, 'sawtooth', 0.35, 0.3, this.sfxGain, now, 55);
    this._tone(146.8, 'square', 0.35, 0.22, this.sfxGain, now + 0.18, 73.4);
  }

  playShoot(kind) {
    const [f, t, d, g, s] = SHOOT_SFX[kind] || SHOOT_SFX.bolt;
    this._sfx(f * (0.94 + Math.random() * 0.12), t, d, g, s);
  }
}
