// Versioned localStorage save system with backup fallback, strict validation & leaderboard
import { hashString } from './rng.js';

const SAVE_KEY = 'crypt_survivors_profile_v1';
const BACKUP_KEY = 'crypt_survivors_profile_v1_bak';
const CURRENT_VERSION = 1;
const MAX_STAT = 1e9;
const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const HTML_ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => HTML_ESC[c]);

const clampNum = (v, lo, hi, fb = lo) => {
  const n = typeof v === 'boolean' || v === null || v === '' ? NaN : Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fb;
};
const clampInt = (v, lo, hi, fb = lo) => Math.floor(clampNum(v, lo, hi, fb));

function sanitizeSeedMap(obj) {
  const out = {};
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out;
  for (const [k, v] of Object.entries(obj)) {
    if (BAD_KEYS.has(k) || !k || k.length > 48) continue;
    const n = clampInt(v, 0, MAX_STAT, -1);
    if (n >= 0) out[k] = n;
  }
  return out;
}

export const META_UPGRADES = [
  ['might', 'Bloodsteel', '+10% Base Damage per rank', 5, 40, 1.7, '⚔'],
  ['vitality', 'Iron Heart', '+20 Max HP per rank', 5, 35, 1.65, '♥'],
  ['swiftness', 'Shadow Boots', '+6% Move Speed per rank', 5, 45, 1.7, '»'],
  ['magnet', 'Soul Magnet', '+20% Pickup Range per rank', 5, 30, 1.6, '◎'],
  ['greed', 'Gilded Sigil', '+15% Gold Earned per rank', 5, 50, 1.75, '◈'],
  ['armor', 'Crypt Ward', '-1 Incoming Damage per rank', 4, 60, 1.85, '⛨']
].map(([id, name, desc, maxRank, baseCost, costScale, icon]) => ({
  id, name, desc, maxRank, baseCost, costScale, icon
}));

export const HEROES = [
  ['knight', 'Sir Alden', 'Crypt Knight', 'blade', 120, 145, 1.0, 0, '#38bdf8', 'Starts with Twin Blade. High HP & knockback.'],
  ['pyro', 'Lyra', 'Ember Witch', 'fireball', 95, 150, 1.15, 150, '#fb923c', 'Starts with Fireball. +15% Base Damage.'],
  ['ranger', 'Kael', 'Frost Ranger', 'bolt', 100, 168, 1.05, 220, '#a78bfa', 'Starts with Arcane Bolt. +16% Move Speed.']
].map(([id, name, title, weapon, hp, speed, might, unlockCost, accent, perk]) => ({
  id, name, title, weapon, hp, speed, might, unlockCost, accent, perk
}));

export const HERO_MAP = new Map(HEROES.map((h) => [h.id, h]));
export const UPGRADE_MAP = new Map(META_UPGRADES.map((u) => [u.id, u]));

export function defaultProfile() {
  return {
    version: CURRENT_VERSION,
    playerName: `Slayer#${1000 + Math.floor(Math.random() * 9000)}`,
    gold: 0,
    selectedHero: 'knight',
    unlockedHeroes: ['knight'],
    upgrades: { might: 0, vitality: 0, swiftness: 0, magnet: 0, greed: 0, armor: 0 },
    stats: {
      runs: 0, wins: 0, bestTime: 0, bestKills: 0, bestLevel: 1,
      totalKills: 0, totalPlayTime: 0, bestStreak: 0, dailyBest: {}, dailyBestTime: {}
    },
    settings: { musicVol: 0.55, sfxVol: 0.75, reducedShake: false }
  };
}

export function validateAndMigrate(raw) {
  const base = defaultProfile();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  if (clampNum(raw.version ?? 1, 1, Infinity, 1) > CURRENT_VERSION) return base;

  base.gold = clampInt(raw.gold, 0, MAX_STAT, 0);
  if (typeof raw.playerName === 'string' && raw.playerName.trim()) {
    base.playerName = raw.playerName.trim().slice(0, 18);
  }
  if (Array.isArray(raw.unlockedHeroes)) {
    base.unlockedHeroes = [...new Set(['knight', ...raw.unlockedHeroes.filter((id) => HERO_MAP.has(id))])];
  }
  if (base.unlockedHeroes.includes(raw.selectedHero)) base.selectedHero = raw.selectedHero;

  if (raw.upgrades && typeof raw.upgrades === 'object') {
    for (const u of META_UPGRADES) base.upgrades[u.id] = clampInt(raw.upgrades[u.id], 0, u.maxRank, 0);
  }
  if (raw.stats && typeof raw.stats === 'object') {
    const s = raw.stats;
    Object.assign(base.stats, {
      runs: clampInt(s.runs, 0, MAX_STAT, 0),
      wins: clampInt(s.wins, 0, MAX_STAT, 0),
      bestTime: clampNum(s.bestTime, 0, MAX_STAT, 0),
      bestKills: clampInt(s.bestKills, 0, MAX_STAT, 0),
      bestLevel: clampInt(s.bestLevel, 1, MAX_STAT, 1),
      totalKills: clampInt(s.totalKills, 0, MAX_STAT, 0),
      totalPlayTime: clampNum(s.totalPlayTime, 0, MAX_STAT, 0),
      bestStreak: clampInt(s.bestStreak, 0, MAX_STAT, 0),
      dailyBest: sanitizeSeedMap(s.dailyBest),
      dailyBestTime: sanitizeSeedMap(s.dailyBestTime)
    });
  }
  if (raw.settings && typeof raw.settings === 'object') {
    base.settings.musicVol = clampNum(raw.settings.musicVol, 0, 1, 0.55);
    base.settings.sfxVol = clampNum(raw.settings.sfxVol, 0, 1, 0.75);
    base.settings.reducedShake = Boolean(raw.settings.reducedShake);
  }
  return base;
}

export function loadProfile(storage = globalThis.localStorage) {
  if (!storage) return defaultProfile();
  for (const key of [SAVE_KEY, BACKUP_KEY]) {
    try {
      const text = storage.getItem(key);
      if (text) {
        const parsed = JSON.parse(text);
        if (parsed && typeof parsed === 'object') return validateAndMigrate(parsed);
      }
    } catch { /* fallback to backup or default */ }
  }
  return defaultProfile();
}

export function saveProfile(profile, storage = globalThis.localStorage) {
  if (!storage) return false;
  try {
    const prev = storage.getItem(SAVE_KEY);
    if (prev) storage.setItem(BACKUP_KEY, prev);
    storage.setItem(SAVE_KEY, JSON.stringify({ ...profile, version: CURRENT_VERSION }));
    return true;
  } catch {
    return false;
  }
}

export function recordRunResult(profile, summary) {
  const gold = clampInt(summary?.gold, 0, MAX_STAT, 0);
  const kills = clampInt(summary?.kills, 0, MAX_STAT, 0);
  const time = clampNum(summary?.time, 0, MAX_STAT, 0);
  const level = clampInt(summary?.level, 1, MAX_STAT, 1);
  const streak = clampInt(summary?.maxStreak, 0, MAX_STAT, 0);
  const st = profile.stats;
  profile.gold = Math.min(MAX_STAT, (profile.gold || 0) + gold);
  st.runs += 1;
  if (summary?.victory) st.wins += 1;
  st.bestTime = Math.max(st.bestTime, time);
  st.bestKills = Math.max(st.bestKills, kills);
  st.bestLevel = Math.max(st.bestLevel, level);
  st.totalKills += kills;
  st.totalPlayTime = (st.totalPlayTime || 0) + Math.round(time);
  st.bestStreak = Math.max(st.bestStreak || 0, streak);
  if (summary?.seed && !BAD_KEYS.has(summary.seed)) {
    st.dailyBest[summary.seed] = Math.max(st.dailyBest[summary.seed] || 0, kills);
    st.dailyBestTime = st.dailyBestTime || {};
    st.dailyBestTime[summary.seed] = Math.max(st.dailyBestTime[summary.seed] || 0, Math.round(time));
  }
  return profile;
}

export function getUpgradeCost(def, rank) {
  const r = Math.max(0, Math.floor(Number.isFinite(rank) ? rank : 0));
  return Math.round(def.baseCost * Math.pow(def.costScale, r));
}

export function getCheapestAffordableUpgrade(profile) {
  let best = null;
  for (const u of META_UPGRADES) {
    const rank = profile.upgrades[u.id] || 0;
    if (rank >= u.maxRank) continue;
    const cost = getUpgradeCost(u, rank);
    if (profile.gold >= cost && (!best || cost < best.cost)) best = { def: u, nextRank: rank + 1, cost };
  }
  return best;
}

const HALL_RIVALS = [
  ['VexTheReaper', 'Lyra', 940, 438, 6], ['GrimLichBane', 'Kael', 785, 392, 4],
  ['AshenKnight99', 'Sir Alden', 640, 356, 3], ['FrostNovaPro', 'Kael', 520, 318, 2],
  ['CrimsonBlade', 'Sir Alden', 430, 304, 1], ['EmberSpark', 'Lyra', 355, 268, 0],
  ['CryptRunner', 'Sir Alden', 280, 224, 0], ['BoneCrusher7', 'Sir Alden', 215, 185, 0],
  ['ShadowDash', 'Kael', 155, 142, 0], ['SlimeHunter', 'Sir Alden', 95, 98, 0],
  ['TorchBearer', 'Sir Alden', 48, 58, 0], ['NewInitiate', 'Sir Alden', 16, 28, 0]
].map(([name, hero, kills, time, wins]) => ({ name, hero, kills, time, wins }));

export function calcPowerScore(kills, timeSec, wins = 0) {
  return Math.floor(clampNum(kills, 0, MAX_STAT, 0) * 10 + clampNum(timeSec, 0, MAX_STAT, 0) * 6 + clampNum(wins, 0, MAX_STAT, 0) * 1200);
}

const ALL_TIME_RIVALS = HALL_RIVALS.map((r) => ({ ...r, score: calcPowerScore(r.kills, r.time, r.wins), isMe: false }));

export function buildLeaderboard(profile, mode = 'all', dailySeed = '') {
  const heroObj = HERO_MAP.get(profile.selectedHero) || HEROES[0];
  const isDaily = mode === 'daily' && Boolean(dailySeed);
  const shift = isDaily ? (hashString(dailySeed) % 35) - 15 : 0;

  const entries = isDaily
    ? HALL_RIVALS.map((r, i) => {
        const kills = Math.max(12, Math.round(r.kills * 0.85 + shift * ((i % 3) + 1)));
        const time = Math.max(20, Math.round(r.time * 0.9 + (shift % 12)));
        const wins = time >= 300 ? 1 : 0;
        return { name: r.name, hero: r.hero, kills, time, wins, score: calcPowerScore(kills, time, wins), isMe: false };
      })
    : ALL_TIME_RIVALS.map((r) => ({ ...r }));

  const st = profile.stats || {};
  const myKills = clampInt(isDaily ? st.dailyBest?.[dailySeed] : st.bestKills, 0, MAX_STAT, 0);
  const myTime = clampNum(isDaily ? st.dailyBestTime?.[dailySeed] : st.bestTime, 0, MAX_STAT, 0);
  const myWins = isDaily ? (myTime >= 300 ? 1 : 0) : clampInt(st.wins, 0, MAX_STAT, 0);
  const myScore = calcPowerScore(myKills, myTime, myWins);

  entries.push({ name: profile.playerName || 'Slayer', hero: heroObj.name, kills: myKills, time: myTime, wins: myWins, score: myScore, isMe: true });
  entries.sort((a, b) => (b.score !== a.score ? b.score - a.score : (a.isMe ? -1 : b.isMe ? 1 : 0)));

  let myRank = entries.length;
  for (let i = 0; i < entries.length; i++) {
    entries[i].rank = i + 1;
    if (entries[i].isMe) myRank = i + 1;
  }
  const beatPct = Math.max(5, Math.min(99, Math.round(((entries.length - myRank) / (entries.length - 1)) * 94 + 5)));
  const above = myRank > 1 ? entries[myRank - 2] : null;
  return { entries, myRank, myScore, myEntry: entries[myRank - 1], beatPct, above, gapToAbove: above ? Math.max(1, above.score - myScore) : 0 };
}
