// Versioned localStorage save system with backup fallback & schema migration
const SAVE_KEY = 'crypt_survivors_profile_v1';
const BACKUP_KEY = 'crypt_survivors_profile_v1_bak';
const CURRENT_VERSION = 1;

export const META_UPGRADES = [
  {
    id: 'might',
    name: 'Bloodsteel',
    desc: '+10% Base Damage per rank',
    maxRank: 5,
    baseCost: 40,
    costScale: 1.7,
    icon: '⚔'
  },
  {
    id: 'vitality',
    name: 'Iron Heart',
    desc: '+20 Max HP per rank',
    maxRank: 5,
    baseCost: 35,
    costScale: 1.65,
    icon: '♥'
  },
  {
    id: 'swiftness',
    name: 'Shadow Boots',
    desc: '+6% Move Speed per rank',
    maxRank: 5,
    baseCost: 45,
    costScale: 1.7,
    icon: '»'
  },
  {
    id: 'magnet',
    name: 'Soul Magnet',
    desc: '+20% Pickup Range per rank',
    maxRank: 5,
    baseCost: 30,
    costScale: 1.6,
    icon: '◎'
  },
  {
    id: 'greed',
    name: 'Gilded Sigil',
    desc: '+15% Gold Earned per rank',
    maxRank: 5,
    baseCost: 50,
    costScale: 1.75,
    icon: '◈'
  },
  {
    id: 'armor',
    name: 'Crypt Ward',
    desc: '-1 Incoming Damage per rank',
    maxRank: 4,
    baseCost: 60,
    costScale: 1.85,
    icon: '⛨'
  }
];

export const HEROES = [
  {
    id: 'knight',
    name: 'Sir Alden',
    title: 'Crypt Knight',
    weapon: 'blade',
    hp: 120,
    speed: 145,
    might: 1.0,
    unlockCost: 0,
    accent: '#38bdf8',
    perk: 'Starts with Twin Blade. High HP & knockback.'
  },
  {
    id: 'pyro',
    name: 'Lyra',
    title: 'Ember Witch',
    weapon: 'fireball',
    hp: 95,
    speed: 150,
    might: 1.15,
    unlockCost: 150,
    accent: '#fb923c',
    perk: 'Starts with Fireball. +15% Base Damage.'
  },
  {
    id: 'ranger',
    name: 'Kael',
    title: 'Frost Ranger',
    weapon: 'bolt',
    hp: 100,
    speed: 168,
    might: 1.05,
    unlockCost: 220,
    accent: '#a78bfa',
    perk: 'Starts with Arcane Bolt. +16% Move Speed.'
  }
];

export function defaultProfile() {
  return {
    version: CURRENT_VERSION,
    playerName: `Slayer#${String(1000 + Math.floor(Math.random() * 9000))}`,
    gold: 0,
    selectedHero: 'knight',
    unlockedHeroes: ['knight'],
    upgrades: {
      might: 0,
      vitality: 0,
      swiftness: 0,
      magnet: 0,
      greed: 0,
      armor: 0
    },
    stats: {
      runs: 0,
      wins: 0,
      bestTime: 0,
      bestKills: 0,
      bestLevel: 1,
      totalKills: 0,
      totalPlayTime: 0,
      bestStreak: 0,
      dailyBest: {},
      dailyBestTime: {}
    },
    settings: {
      musicVol: 0.55,
      sfxVol: 0.75,
      reducedShake: false
    }
  };
}

function validateAndMigrate(raw) {
  const base = defaultProfile();
  if (!raw || typeof raw !== 'object') return base;
  const v = Number(raw.version || 1);
  if (v > CURRENT_VERSION) return base;

  base.gold = Math.max(0, Math.floor(Number(raw.gold) || 0));
  if (typeof raw.playerName === 'string' && raw.playerName.trim()) {
    base.playerName = raw.playerName.trim().slice(0, 18);
  }
  if (Array.isArray(raw.unlockedHeroes)) {
    const validIds = new Set(HEROES.map((h) => h.id));
    const cleaned = raw.unlockedHeroes.filter((id) => validIds.has(id));
    base.unlockedHeroes = Array.from(new Set(['knight', ...cleaned]));
  }
  if (base.unlockedHeroes.includes(raw.selectedHero)) {
    base.selectedHero = raw.selectedHero;
  }
  if (raw.upgrades && typeof raw.upgrades === 'object') {
    for (const u of META_UPGRADES) {
      const rank = Math.floor(Number(raw.upgrades[u.id]) || 0);
      base.upgrades[u.id] = Math.max(0, Math.min(u.maxRank, rank));
    }
  }
  if (raw.stats && typeof raw.stats === 'object') {
    base.stats.runs = Math.max(0, Math.floor(Number(raw.stats.runs) || 0));
    base.stats.wins = Math.max(0, Math.floor(Number(raw.stats.wins) || 0));
    base.stats.bestTime = Math.max(0, Number(raw.stats.bestTime) || 0);
    base.stats.bestKills = Math.max(0, Math.floor(Number(raw.stats.bestKills) || 0));
    base.stats.bestLevel = Math.max(1, Math.floor(Number(raw.stats.bestLevel) || 1));
    base.stats.totalKills = Math.max(0, Math.floor(Number(raw.stats.totalKills) || 0));
    base.stats.totalPlayTime = Math.max(0, Number(raw.stats.totalPlayTime) || 0);
    base.stats.bestStreak = Math.max(0, Math.floor(Number(raw.stats.bestStreak) || 0));
    if (raw.stats.dailyBest && typeof raw.stats.dailyBest === 'object') {
      base.stats.dailyBest = { ...raw.stats.dailyBest };
    }
    if (raw.stats.dailyBestTime && typeof raw.stats.dailyBestTime === 'object') {
      base.stats.dailyBestTime = { ...raw.stats.dailyBestTime };
    }
  }
  if (raw.settings && typeof raw.settings === 'object') {
    base.settings.musicVol = Math.max(0, Math.min(1, Number(raw.settings.musicVol ?? 0.55)));
    base.settings.sfxVol = Math.max(0, Math.min(1, Number(raw.settings.sfxVol ?? 0.75)));
    base.settings.reducedShake = Boolean(raw.settings.reducedShake);
  }
  return base;
}

export function loadProfile() {
  for (const key of [SAVE_KEY, BACKUP_KEY]) {
    try {
      const text = localStorage.getItem(key);
      if (!text) continue;
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object') {
        return validateAndMigrate(parsed);
      }
    } catch {
      // Fall back to backup or default
    }
  }
  return defaultProfile();
}

export function saveProfile(profile) {
  try {
    const prev = localStorage.getItem(SAVE_KEY);
    if (prev) {
      localStorage.setItem(BACKUP_KEY, prev);
    }
    const payload = JSON.stringify({ ...profile, version: CURRENT_VERSION });
    localStorage.setItem(SAVE_KEY, payload);
    return true;
  } catch {
    return false;
  }
}

export function getUpgradeCost(upgradeDef, currentRank) {
  return Math.round(upgradeDef.baseCost * Math.pow(upgradeDef.costScale, currentRank));
}

export function getCheapestAffordableUpgrade(profile) {
  let best = null;
  for (const u of META_UPGRADES) {
    const rank = profile.upgrades[u.id] || 0;
    if (rank >= u.maxRank) continue;
    const cost = getUpgradeCost(u, rank);
    if (profile.gold >= cost && (!best || cost < best.cost)) {
      best = { def: u, nextRank: rank + 1, cost };
    }
  }
  return best;
}

// Deterministic Hall of Fame / Daily Seed Leaderboard (zero-backend social proof + playtime visibility)
const HALL_RIVALS = [
  { name: 'VexTheReaper', hero: 'Lyra', kills: 940, time: 438, wins: 6 },
  { name: 'GrimLichBane', hero: 'Kael', kills: 785, time: 392, wins: 4 },
  { name: 'AshenKnight99', hero: 'Sir Alden', kills: 640, time: 356, wins: 3 },
  { name: 'FrostNovaPro', hero: 'Kael', kills: 520, time: 318, wins: 2 },
  { name: 'CrimsonBlade', hero: 'Sir Alden', kills: 430, time: 304, wins: 1 },
  { name: 'EmberSpark', hero: 'Lyra', kills: 355, time: 268, wins: 0 },
  { name: 'CryptRunner', hero: 'Sir Alden', kills: 280, time: 224, wins: 0 },
  { name: 'BoneCrusher7', hero: 'Sir Alden', kills: 215, time: 185, wins: 0 },
  { name: 'ShadowDash', hero: 'Kael', kills: 155, time: 142, wins: 0 },
  { name: 'SlimeHunter', hero: 'Sir Alden', kills: 95, time: 98, wins: 0 },
  { name: 'TorchBearer', hero: 'Sir Alden', kills: 48, time: 58, wins: 0 },
  { name: 'NewInitiate', hero: 'Sir Alden', kills: 16, time: 28, wins: 0 }
];

function hashSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function calcPowerScore(kills, timeSec, wins = 0) {
  return Math.floor((kills || 0) * 10 + (timeSec || 0) * 6 + (wins || 0) * 1200);
}

export function buildLeaderboard(profile, mode = 'all', dailySeed = '') {
  const heroObj = HEROES.find((h) => h.id === profile.selectedHero) || HEROES[0];
  const isDaily = mode === 'daily' && Boolean(dailySeed);
  const seedShift = isDaily ? (hashSeed(dailySeed) % 35) - 15 : 0;

  const rivals = HALL_RIVALS.map((r, i) => {
    const k = Math.max(12, Math.round(r.kills * (isDaily ? 0.85 : 1) + seedShift * ((i % 3) + 1)));
    const t = Math.max(20, Math.round(r.time * (isDaily ? 0.9 : 1) + (seedShift % 12)));
    const w = isDaily ? (t >= 300 ? 1 : 0) : r.wins;
    return {
      name: r.name,
      hero: r.hero,
      kills: k,
      time: t,
      wins: w,
      score: calcPowerScore(k, t, w),
      isMe: false
    };
  });

  const myKills = isDaily ? (profile.stats.dailyBest?.[dailySeed] || 0) : (profile.stats.bestKills || 0);
  const myTime = isDaily ? (profile.stats.dailyBestTime?.[dailySeed] || 0) : (profile.stats.bestTime || 0);
  const myWins = isDaily ? (myTime >= 300 ? 1 : 0) : (profile.stats.wins || 0);
  const myScore = calcPowerScore(myKills, myTime, myWins);

  const entries = [
    ...rivals,
    {
      name: profile.playerName || 'Slayer',
      hero: heroObj.name,
      kills: myKills,
      time: myTime,
      wins: myWins,
      score: myScore,
      isMe: true
    }
  ];

  entries.sort((a, b) => (b.score !== a.score ? b.score - a.score : (a.isMe ? -1 : 1)));
  let myRank = entries.length;
  entries.forEach((e, idx) => {
    e.rank = idx + 1;
    if (e.isMe) myRank = e.rank;
  });

  const beatPct = Math.max(5, Math.min(99, Math.round(((entries.length - myRank) / (entries.length - 1)) * 94 + 5)));
  const above = myRank > 1 ? entries[myRank - 2] : null;
  return {
    entries,
    myRank,
    myScore,
    myEntry: entries[myRank - 1],
    beatPct,
    above,
    gapToAbove: above ? Math.max(1, above.score - myScore) : 0
  };
}
