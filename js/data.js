// Weapons, Passives, Evolutions & Enemy definitions
const toMap = (rows, fn) => Object.fromEntries(rows.map((r) => [r[0], fn(...r)]));

export const MAX_WEAPONS = 4;
export const MAX_PASSIVES = 4;
export const BOSS_SPAWN_TIME = 300; // 5:00 main run climax (then Endless Mode!)

export function xpForLevel(level) {
  const lv = Math.max(1, Math.floor(Number.isFinite(level) ? level : 1));
  return lv <= 1 ? 12 : Math.round(18 + lv * 12 + Math.pow(lv, 1.45) * 4);
}

export const WEAPONS = toMap([
  ['blade', 'Twin Blade', 'Blood Reaper', 'might', '#38bdf8', '#f43f5e', '⚔',
    'Sweeping slash in your facing direction with heavy knockback.',
    '360° crimson crescent slash that heals 1 HP on crits.', 1.05, 24, 74],
  ['bolt', 'Arcane Bolt', 'Storm Barrage', 'haste', '#a78bfa', '#38bdf8', '✦',
    'Fires homing arcane missiles at the nearest enemy.',
    'Rapid piercing 4-bolt barrage that tears through swarms.', 0.85, 18, 280],
  ['orbs', 'Orbiting Orbs', 'Solar Halo', 'swiftness', '#22d3ee', '#fbbf24', '❂',
    'Protective energy orbs spinning around you.',
    '5 blazing solar orbs spinning at lethal speed.', 0.1, 15, 64],
  ['lightning', 'Chain Lightning', 'Thunderstorm', 'magnet', '#fde047', '#67e8f9', '⚡',
    'Zaps random nearby enemies with high-crit lightning.',
    'Calls down twin thunderbolts with explosive shockwaves.', 1.65, 30, 240],
  ['fireball', 'Fireball', 'Hellfire Nova', 'greed', '#fb923c', '#ef4444', '🔥',
    'Launches explosive fireballs that splash damage in an area.',
    'Massive triple hellfire bombs with huge blast radius.', 1.8, 34, 260],
  ['frost', 'Frost Nova', 'Absolute Zero', 'vitality', '#7dd3fc', '#e0f2fe', '❄',
    'Emits a freezing pulse that chills and slows nearby foes.',
    'Enormous cryo ring that freezes and shatters enemies.', 2.5, 20, 105]
], (id, name, evoName, evoPassive, color, evoColor, icon, desc, evoDesc, baseCooldown, baseDamage, baseRange) => ({
  id, name, evoName, evoPassive, color, evoColor, icon, desc, evoDesc,
  maxLevel: 5, baseCooldown, baseDamage, baseRange
}));

export const PASSIVES = toMap([
  ['might', 'Crimson Might', '▲', '#f87171', '+15% All Weapon Damage (Evolves Twin Blade)'],
  ['haste', 'Chrono Tome', '⏱', '#c084fc', '-10% Weapon Cooldown (Evolves Arcane Bolt)'],
  ['swiftness', 'Wind Boots', '»', '#34d399', '+12% Move Speed (Evolves Orbiting Orbs)'],
  ['magnet', 'Lodestone', '◎', '#60a5fa', '+35% XP & Gold Pickup Range (Evolves Chain Lightning)'],
  ['greed', 'Gilded Crown', '◈', '#fbbf24', '+25% XP & Gold Gain (Evolves Fireball)'],
  ['vitality', 'Aegis Heart', '♥', '#fb7185', '+25 Max HP & Instant Heal (Evolves Frost Nova)']
], (id, name, icon, color, desc) => ({ id, name, icon, color, desc, maxLevel: 5 }));

export const ENEMY_TYPES = toMap([
  ['slime', 'Crypt Slime', 22, 54, 8, 5, 13, '#22c55e'],
  ['bat', 'Vampire Bat', 16, 96, 7, 6, 11, '#a855f7'],
  ['skeleton', 'Bone Stalker', 46, 68, 12, 10, 13, '#e2e8f0'],
  ['cultist', 'Blood Cultist', 58, 56, 13, 14, 13, '#9333ea', { ranged: true }],
  ['brute', 'Demon Brute', 135, 52, 20, 24, 18, '#ef4444'],
  ['boss', 'The Crypt Lich', 3200, 62, 26, 200, 30, '#fbbf24', { isBoss: true }]
], (_id, name, hp, speed, dmg, xp, radius, color, extra) => ({
  name, hp, speed, dmg, xp, radius, color, ...extra
}));
