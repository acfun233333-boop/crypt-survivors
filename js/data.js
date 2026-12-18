// Weapons, Passives, Evolutions & Enemy definitions
export const WEAPONS = {
  blade: {
    id: 'blade',
    name: 'Twin Blade',
    evoName: 'Blood Reaper',
    evoPassive: 'might',
    color: '#38bdf8',
    evoColor: '#f43f5e',
    icon: '⚔',
    desc: 'Sweeping slash in your facing direction with heavy knockback.',
    evoDesc: '360° crimson crescent slash that heals 1 HP on crits.',
    maxLevel: 5,
    baseCooldown: 1.05,
    baseDamage: 24,
    baseRange: 74
  },
  bolt: {
    id: 'bolt',
    name: 'Arcane Bolt',
    evoName: 'Storm Barrage',
    evoPassive: 'haste',
    color: '#a78bfa',
    evoColor: '#38bdf8',
    icon: '✦',
    desc: 'Fires homing arcane missiles at the nearest enemy.',
    evoDesc: 'Rapid piercing 4-bolt barrage that tears through swarms.',
    maxLevel: 5,
    baseCooldown: 0.85,
    baseDamage: 18,
    baseRange: 280
  },
  orbs: {
    id: 'orbs',
    name: 'Orbiting Orbs',
    evoName: 'Solar Halo',
    evoPassive: 'swiftness',
    color: '#22d3ee',
    evoColor: '#fbbf24',
    icon: '❂',
    desc: 'Protective energy orbs spinning around you.',
    evoDesc: '5 blazing solar orbs spinning at lethal speed.',
    maxLevel: 5,
    baseCooldown: 0.1,
    baseDamage: 15,
    baseRange: 64
  },
  lightning: {
    id: 'lightning',
    name: 'Chain Lightning',
    evoName: 'Thunderstorm',
    evoPassive: 'magnet',
    color: '#fde047',
    evoColor: '#67e8f9',
    icon: '⚡',
    desc: 'Zaps random nearby enemies with high-crit lightning.',
    evoDesc: 'Calls down twin thunderbolts with explosive shockwaves.',
    maxLevel: 5,
    baseCooldown: 1.65,
    baseDamage: 30,
    baseRange: 240
  },
  fireball: {
    id: 'fireball',
    name: 'Fireball',
    evoName: 'Hellfire Nova',
    evoPassive: 'greed',
    color: '#fb923c',
    evoColor: '#ef4444',
    icon: '🔥',
    desc: 'Launches explosive fireballs that splash damage in an area.',
    evoDesc: 'Massive triple hellfire bombs with huge blast radius.',
    maxLevel: 5,
    baseCooldown: 1.8,
    baseDamage: 34,
    baseRange: 260
  },
  frost: {
    id: 'frost',
    name: 'Frost Nova',
    evoName: 'Absolute Zero',
    evoPassive: 'vitality',
    color: '#7dd3fc',
    evoColor: '#e0f2fe',
    icon: '❄',
    desc: 'Emits a freezing pulse that chills and slows nearby foes.',
    evoDesc: 'Enormous cryo ring that freezes and shatters enemies.',
    maxLevel: 5,
    baseCooldown: 2.5,
    baseDamage: 20,
    baseRange: 105
  }
};

export const PASSIVES = {
  might: {
    id: 'might',
    name: 'Crimson Might',
    icon: '▲',
    color: '#f87171',
    desc: '+15% All Weapon Damage (Evolves Twin Blade)',
    maxLevel: 5
  },
  haste: {
    id: 'haste',
    name: 'Chrono Tome',
    icon: '⏱',
    color: '#c084fc',
    desc: '-10% Weapon Cooldown (Evolves Arcane Bolt)',
    maxLevel: 5
  },
  swiftness: {
    id: 'swiftness',
    name: 'Wind Boots',
    icon: '»',
    color: '#34d399',
    desc: '+12% Move Speed (Evolves Orbiting Orbs)',
    maxLevel: 5
  },
  magnet: {
    id: 'magnet',
    name: 'Lodestone',
    icon: '◎',
    color: '#60a5fa',
    desc: '+35% XP & Gold Pickup Range (Evolves Chain Lightning)',
    maxLevel: 5
  },
  greed: {
    id: 'greed',
    name: 'Gilded Crown',
    icon: '◈',
    color: '#fbbf24',
    desc: '+25% XP & Gold Gain (Evolves Fireball)',
    maxLevel: 5
  },
  vitality: {
    id: 'vitality',
    name: 'Aegis Heart',
    icon: '♥',
    color: '#fb7185',
    desc: '+25 Max HP & Instant Heal (Evolves Frost Nova)',
    maxLevel: 5
  }
};

export const ENEMY_TYPES = {
  slime: { name: 'Crypt Slime', hp: 22, speed: 54, dmg: 8, xp: 5, radius: 13, color: '#22c55e' },
  bat: { name: 'Vampire Bat', hp: 16, speed: 96, dmg: 7, xp: 6, radius: 11, color: '#a855f7' },
  skeleton: { name: 'Bone Stalker', hp: 46, speed: 68, dmg: 12, xp: 10, radius: 13, color: '#e2e8f0' },
  cultist: { name: 'Blood Cultist', hp: 58, speed: 56, dmg: 13, xp: 14, radius: 13, color: '#9333ea', ranged: true },
  brute: { name: 'Demon Brute', hp: 135, speed: 52, dmg: 20, xp: 24, radius: 18, color: '#ef4444' },
  boss: { name: 'The Crypt Lich', hp: 3200, speed: 62, dmg: 26, xp: 200, radius: 30, color: '#fbbf24', isBoss: true }
};

export const BOSS_SPAWN_TIME = 300; // 5:00 main run climax (then Endless Mode!)
