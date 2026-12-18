import { createSpriteBank } from './sprites.js';
import { SoundEngine } from './audio.js';
import { CryptSurvivorsGame } from './game.js';
import { WEAPONS, PASSIVES, BOSS_SPAWN_TIME } from './data.js';
import {
  HEROES,
  META_UPGRADES,
  loadProfile,
  saveProfile,
  getUpgradeCost,
  getCheapestAffordableUpgrade,
  buildLeaderboard
} from './save.js';
import { getDailySeedString } from './rng.js';

const $ = (id) => document.getElementById(id);

const canvas = $('game-canvas');
const shell = $('game-shell');
const hud = $('hud');
const xpFill = $('xp-fill');
const hudTimer = $('hud-timer');
const hudKills = $('hud-kills');
const hudGold = $('hud-gold');
const hudLevel = $('hud-level');
const hudStreak = $('hud-streak');
const hudSlots = $('hud-slots');
const dashBtn = $('btn-dash');
const bossWrap = $('boss-bar-wrap');
const bossFill = $('boss-bar-fill');

const titleOverlay = $('overlay-title');
const armoryOverlay = $('overlay-armory');
const leaderboardOverlay = $('overlay-leaderboard');
const laststandOverlay = $('overlay-laststand');
const levelupOverlay = $('overlay-levelup');
const pauseOverlay = $('overlay-pause');
const gameoverOverlay = $('overlay-gameover');

let profile = loadProfile();
const sprites = createSpriteBank();
const audio = new SoundEngine();
audio.setVolumes(profile.settings.musicVol, profile.settings.sfxVol);

let currentChoices = [];
let lbMode = 'all';
let lbReturnTo = 'title';

const TACTICAL_TIPS = [
  'TIP: Level Twin Blade to Lv5 + Crimson Might to evolve Blood Reaper (360° crit lifesteal)!',
  'TIP: Press [SPACE] to Dash with brief invulnerability through lethal enemy rings.',
  'TIP: Opening slimes spawn nearby — grab their XP gems to hit Level 2 in under 6 seconds!',
  'TIP: Every 75s an Elite Guardian drops a Treasure Chest for bonus Gold + instant Draft.',
  'TIP: Survive 05:00 to awaken The Crypt Lich, claim massive gold, and unlock Endless Mode!',
  'TIP: Chain rapid kills for 10x / 25x / 50x Streaks that award bonus Gold mid-run.'
];
let tipIndex = 0;

const game = new CryptSurvivorsGame(canvas, sprites, audio, {
  onHudUpdate: renderHud,
  onLevelUp: openLevelUp,
  onLastStand: openLastStand,
  onPauseChange: (paused) => {
    pauseOverlay.classList.toggle('hidden', !paused);
  },
  onRunEnd: openRunEnd
});

window.addEventListener('resize', () => game.resize());

function formatTime(sec) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function renderHud(data) {
  const xpPct = Math.min(100, (data.xp / Math.max(1, data.xpNeeded)) * 100);
  xpFill.style.width = `${xpPct}%`;
  hudTimer.textContent = formatTime(data.time);
  hudKills.textContent = `☠ ${data.kills}`;
  hudGold.textContent = `◈ ${data.gold}`;
  hudLevel.textContent = `LV ${data.level}`;
  if (hudStreak) {
    if (data.streak >= 5) {
      hudStreak.classList.remove('hidden');
      hudStreak.textContent = `🔥 ${data.streak}x`;
    } else {
      hudStreak.classList.add('hidden');
    }
  }

  if (data.boss) {
    bossWrap.classList.remove('hidden');
    bossFill.style.width = `${Math.max(0, (data.boss.hp / data.boss.maxHp) * 100)}%`;
  } else {
    bossWrap.classList.add('hidden');
  }

  if (data.dashCd > 0.05) {
    dashBtn.classList.add('cooling');
    dashBtn.textContent = `DASH ${data.dashCd.toFixed(1)}s`;
  } else {
    dashBtn.classList.remove('cooling');
    dashBtn.textContent = 'DASH [SPACE]';
  }

  // Render equipped weapons & passives
  const chips = [];
  for (const [id, w] of Object.entries(data.weapons)) {
    const def = WEAPONS[id];
    const label = w.evolved ? `★ ${def.evoName}` : `${def.icon} Lv${w.level}`;
    chips.push(`<span class="slot-chip ${w.evolved ? 'evolved' : ''}" title="${def.name}">${label}</span>`);
  }
  for (const [id, lv] of Object.entries(data.passives)) {
    const def = PASSIVES[id];
    chips.push(`<span class="slot-chip" title="${def.name}">${def.icon} ${lv}</span>`);
  }
  hudSlots.innerHTML = chips.join('');
}

function renderTitle() {
  const heroGrid = $('hero-grid');
  heroGrid.innerHTML = HEROES.map((h) => {
    const unlocked = profile.unlockedHeroes.includes(h.id);
    const selected = profile.selectedHero === h.id;
    return `
      <button class="hero-card ${selected ? 'selected' : ''} ${unlocked ? '' : 'locked'}" data-hero="${h.id}">
        <h3 style="color:${h.accent}">${h.name}</h3>
        <div class="hero-role">${h.title} • ${unlocked ? (selected ? 'SELECTED' : 'READY') : `LOCKED (${h.unlockCost}g)`}</div>
        <p>${h.perk}</p>
      </button>
    `;
  }).join('');

  heroGrid.querySelectorAll('.hero-card').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.hero;
      const hero = HEROES.find((h) => h.id === id);
      if (!hero) return;
      if (profile.unlockedHeroes.includes(id)) {
        profile.selectedHero = id;
        saveProfile(profile);
        renderTitle();
      } else if (profile.gold >= hero.unlockCost) {
        profile.gold -= hero.unlockCost;
        profile.unlockedHeroes.push(id);
        profile.selectedHero = id;
        saveProfile(profile);
        audio.init();
        audio.playChest();
        renderTitle();
      } else {
        btn.style.borderColor = '#ef4444';
        setTimeout(() => renderTitle(), 400);
      }
    });
  });

  const lb = buildLeaderboard(profile, 'all');
  $('title-stats').innerHTML = `
    <span>Rank: <strong>#${lb.myRank}</strong></span>
    <span>Gold: <strong>${profile.gold}g</strong></span>
    <span>Best: <strong>${formatTime(profile.stats.bestTime)} / ${profile.stats.bestKills}☠</strong></span>
    <span>Playtime: <strong>${formatTime(profile.stats.totalPlayTime || 0)}</strong></span>
  `;

  $('daily-seed-label').textContent = getDailySeedString();
  $('btn-shake-toggle').textContent = `Shake: ${profile.settings.reducedShake ? 'REDUCED' : 'FULL'}`;
}

function renderLeaderboard() {
  const dailySeed = getDailySeedString();
  const data = buildLeaderboard(profile, lbMode, dailySeed);
  const btnAll = $('btn-lb-all');
  const btnDaily = $('btn-lb-daily');
  if (btnAll && btnDaily) {
    btnAll.classList.toggle('btn-primary', lbMode === 'all');
    btnDaily.classList.toggle('btn-primary', lbMode === 'daily');
    btnDaily.textContent = `★ DAILY (${dailySeed})`;
  }
  const gapStr = data.above
    ? `Beat ${data.beatPct}% • ${data.gapToAbove} pts behind #${data.above.rank} ${data.above.name}`
    : '👑 #1 Crypt Legend — Top of the Hall!';
  $('lb-summary').innerHTML = `
    <span>Your Rank: <strong style="color:#fbbf24">#${data.myRank}</strong> (${data.myScore} pts)</span>
    <span>Total Crypt Playtime: <strong style="color:#38bdf8">${formatTime(profile.stats.totalPlayTime || 0)}</strong></span>
    <span style="color:#94a3b8">${gapStr}</span>
  `;
  $('lb-body').innerHTML = data.entries.map((e) => `
    <tr class="${e.isMe ? 'is-me' : ''}">
      <td>${e.rank <= 3 ? ['🥇', '🥈', '🥉'][e.rank - 1] : `#${e.rank}`}</td>
      <td>${e.name}${e.isMe ? ' (YOU)' : ''}</td>
      <td>${e.hero}</td>
      <td>${e.kills}</td>
      <td>${formatTime(e.time)}</td>
      <td>${e.score}</td>
    </tr>
  `).join('');
  const input = $('input-callsign');
  if (input && document.activeElement !== input) {
    input.value = profile.playerName || '';
  }
}

function openLeaderboard(returnTarget = 'title') {
  lbReturnTo = returnTarget;
  titleOverlay.classList.add('hidden');
  gameoverOverlay.classList.add('hidden');
  armoryOverlay.classList.add('hidden');
  renderLeaderboard();
  leaderboardOverlay?.classList.remove('hidden');
}

function openLastStand(info) {
  if (!laststandOverlay) {
    game.acceptDefeat();
    return;
  }
  const remainTxt = info.remainToBoss > 0
    ? `Only ${formatTime(info.remainToBoss)} away from The Crypt Lich!`
    : 'The Crypt Lich is right in front of you!';
  $('laststand-sub').textContent = `${remainTxt} (${info.kills} kills • LV ${info.level}) — Trigger Second Wind for 60% HP + Shockwave blast!`;
  laststandOverlay.classList.remove('hidden');
}

function renderArmory() {
  $('armory-gold').textContent = `${profile.gold}g`;
  const grid = $('armory-grid');
  grid.innerHTML = META_UPGRADES.map((u) => {
    const rank = profile.upgrades[u.id] || 0;
    const maxed = rank >= u.maxRank;
    const cost = getUpgradeCost(u, rank);
    const canBuy = !maxed && profile.gold >= cost;
    return `
      <div class="armory-item">
        <div>
          <h4>${u.icon} ${u.name} <span style="color:#38bdf8">(${rank}/${u.maxRank})</span></h4>
          <p>${u.desc}</p>
        </div>
        <div class="armory-footer">
          <span style="color:#fbbf24">${maxed ? 'MAXED' : `${cost}g`}</span>
          <button class="btn ${canBuy ? 'btn-gold' : ''}" data-buy="${u.id}" ${canBuy ? '' : 'disabled'}>
            ${maxed ? 'MAX' : 'UPGRADE'}
          </button>
        </div>
      </div>
    `;
  }).join('');

  grid.querySelectorAll('[data-buy]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.buy;
      const def = META_UPGRADES.find((u) => u.id === id);
      const rank = profile.upgrades[id] || 0;
      if (!def || rank >= def.maxRank) return;
      const cost = getUpgradeCost(def, rank);
      if (profile.gold < cost) return;
      profile.gold -= cost;
      profile.upgrades[id] = rank + 1;
      saveProfile(profile);
      audio.init();
      audio.playGold();
      renderArmory();
      renderTitle();
    });
  });
}

function openLevelUp(choices) {
  currentChoices = choices;
  const grid = $('draft-grid');
  grid.innerHTML = choices.map((c, idx) => `
    <button class="draft-card ${c.kind === 'evolve' ? 'evo' : ''}" data-choice="${idx}">
      <div class="draft-badge">${c.badge}</div>
      <h3 style="color:${c.color}">${c.icon} ${c.name}</h3>
      <p>${c.desc}</p>
      <div class="draft-key">Press [${idx + 1}] or Click</div>
    </button>
  `).join('');

  grid.querySelectorAll('.draft-card').forEach((card) => {
    card.addEventListener('click', () => pickUpgrade(Number(card.dataset.choice)));
  });

  levelupOverlay.classList.remove('hidden');
}

function pickUpgrade(idx) {
  const choice = currentChoices[idx];
  if (!choice) return;
  levelupOverlay.classList.add('hidden');
  currentChoices = [];
  game.applyUpgradeChoice(choice);
}

window.addEventListener('keydown', (e) => {
  if (!levelupOverlay.classList.contains('hidden')) {
    if (e.key === '1') pickUpgrade(0);
    if (e.key === '2') pickUpgrade(1);
    if (e.key === '3') pickUpgrade(2);
  }
});

function openRunEnd(summary) {
  profile.gold += summary.gold;
  profile.stats.runs += 1;
  if (summary.victory) profile.stats.wins += 1;
  profile.stats.bestTime = Math.max(profile.stats.bestTime, summary.time);
  profile.stats.bestKills = Math.max(profile.stats.bestKills, summary.kills);
  profile.stats.bestLevel = Math.max(profile.stats.bestLevel, summary.level);
  profile.stats.totalKills += summary.kills;
  profile.stats.totalPlayTime = (profile.stats.totalPlayTime || 0) + Math.round(summary.time);
  profile.stats.bestStreak = Math.max(profile.stats.bestStreak || 0, summary.maxStreak || 0);
  if (summary.seed) {
    const prev = profile.stats.dailyBest[summary.seed] || 0;
    profile.stats.dailyBest[summary.seed] = Math.max(prev, summary.kills);
    profile.stats.dailyBestTime = profile.stats.dailyBestTime || {};
    const prevT = profile.stats.dailyBestTime[summary.seed] || 0;
    profile.stats.dailyBestTime[summary.seed] = Math.max(prevT, Math.round(summary.time));
  }
  saveProfile(profile);

  const lb = buildLeaderboard(profile, summary.seed ? 'daily' : 'all', summary.seed || getDailySeedString());
  const affordable = getCheapestAffordableUpgrade(profile);
  const nudgeEl = $('gameover-nudge');
  if (nudgeEl) {
    const parts = [];
    if (!summary.victory && summary.time < BOSS_SPAWN_TIME) {
      parts.push(`🔥 Only ${formatTime(Math.max(0, BOSS_SPAWN_TIME - summary.time))} away from The Crypt Lich!`);
    }
    parts.push(`🏆 Leaderboard Rank #${lb.myRank} (Beat ${lb.beatPct}% of Slayers)`);
    if (affordable) {
      parts.push(`⚒ You can afford ${affordable.def.name} Lv${affordable.nextRank} (${affordable.cost}g) in Crypt Armory right now!`);
    }
    nudgeEl.textContent = parts.join(' • ');
    nudgeEl.classList.remove('hidden');
  }

  $('gameover-title').textContent = summary.victory ? '★ CRYPT CONQUERED! ★' : 'YOU FALL IN THE CRYPT';
  $('gameover-sub').textContent = summary.victory
    ? 'The Crypt Lich is vanquished! Claim your gold or push deeper into Endless Mode.'
    : 'Your gold is saved in the Crypt Armory. Upgrade and descend again!';
  $('gameover-stats').innerHTML = `
    <span>Time: <strong>${formatTime(summary.time)}</strong></span>
    <span>Kills: <strong>${summary.kills}</strong></span>
    <span>Max Streak: <strong>${summary.maxStreak || 0}x</strong></span>
    <span>Gold Earned: <strong>+${summary.gold}g</strong></span>
  `;
  $('btn-endless').classList.toggle('hidden', !summary.victory);
  gameoverOverlay.classList.remove('hidden');
}

function launchGame(daily = false) {
  titleOverlay.classList.add('hidden');
  armoryOverlay.classList.add('hidden');
  leaderboardOverlay?.classList.add('hidden');
  laststandOverlay?.classList.add('hidden');
  gameoverOverlay.classList.add('hidden');
  pauseOverlay.classList.add('hidden');
  levelupOverlay.classList.add('hidden');
  hud.classList.remove('hidden');
  game.resize();
  game.startRun(profile, { dailySeed: daily ? getDailySeedString() : null });
}

// Wire buttons
$('btn-play').addEventListener('click', () => launchGame(false));
$('btn-daily').addEventListener('click', () => launchGame(true));
$('btn-armory').addEventListener('click', () => {
  renderArmory();
  titleOverlay.classList.add('hidden');
  armoryOverlay.classList.remove('hidden');
});
$('btn-armory-back').addEventListener('click', () => {
  armoryOverlay.classList.add('hidden');
  renderTitle();
  titleOverlay.classList.remove('hidden');
});

$('btn-leaderboard')?.addEventListener('click', () => openLeaderboard('title'));
$('btn-end-lb')?.addEventListener('click', () => openLeaderboard('gameover'));
$('btn-lb-all')?.addEventListener('click', () => { lbMode = 'all'; renderLeaderboard(); });
$('btn-lb-daily')?.addEventListener('click', () => { lbMode = 'daily'; renderLeaderboard(); });
$('btn-lb-back')?.addEventListener('click', () => {
  leaderboardOverlay?.classList.add('hidden');
  if (lbReturnTo === 'gameover') {
    gameoverOverlay.classList.remove('hidden');
  } else {
    renderTitle();
    titleOverlay.classList.remove('hidden');
  }
});
$('btn-save-callsign')?.addEventListener('click', () => {
  const val = $('input-callsign')?.value?.trim();
  if (!val) return;
  profile.playerName = val.slice(0, 18);
  saveProfile(profile);
  renderLeaderboard();
  renderTitle();
});
$('btn-copy-rank')?.addEventListener('click', () => {
  const dailySeed = getDailySeedString();
  const data = buildLeaderboard(profile, lbMode, dailySeed);
  const me = data.myEntry;
  const text = `⚔ Crypt Survivors (${lbMode === 'daily' ? dailySeed : 'All-Time'}) | Rank #${data.myRank} (${me.score} Power) | ${me.kills} Kills | ${formatTime(me.time)} Best | Playtime ${formatTime(profile.stats.totalPlayTime || 0)} — Play free: https://acfun233333-boop.github.io/crypt-survivors/`;
  navigator.clipboard?.writeText(text).then(() => {
    const btn = $('btn-copy-rank');
    if (btn) {
      btn.textContent = '✓ COPIED!';
      setTimeout(() => { btn.textContent = '📋 COPY FLEX CARD'; }, 1600);
    }
  }).catch(() => {});
});

$('btn-revive-now')?.addEventListener('click', () => {
  laststandOverlay?.classList.add('hidden');
  game.triggerSecondWind();
});
$('btn-accept-fate')?.addEventListener('click', () => {
  laststandOverlay?.classList.add('hidden');
  game.acceptDefeat();
});

// Rotating tactical tip ticker on Title overlay
const tipEl = $('title-tip-ticker');
if (tipEl) {
  setInterval(() => {
    tipIndex = (tipIndex + 1) % TACTICAL_TIPS.length;
    tipEl.textContent = TACTICAL_TIPS[tipIndex];
  }, 3500);
}

$('btn-pause').addEventListener('click', () => game.togglePause());
$('btn-resume').addEventListener('click', () => game.togglePause());
$('btn-quit').addEventListener('click', () => {
  game.stop();
  pauseOverlay.classList.add('hidden');
  hud.classList.add('hidden');
  renderTitle();
  titleOverlay.classList.remove('hidden');
});

$('btn-retry').addEventListener('click', () => launchGame(game.isDaily));
$('btn-endless').addEventListener('click', () => {
  gameoverOverlay.classList.add('hidden');
  game.enterEndless();
});
$('btn-end-menu').addEventListener('click', () => {
  game.stop();
  gameoverOverlay.classList.add('hidden');
  hud.classList.add('hidden');
  renderTitle();
  titleOverlay.classList.remove('hidden');
});

dashBtn.addEventListener('click', () => game.tryDash());

$('btn-mute').addEventListener('click', () => {
  audio.init();
  const muted = audio.toggleMute();
  $('btn-mute').textContent = muted ? 'SFX: OFF' : 'SFX: ON';
});

$('btn-fullscreen').addEventListener('click', () => {
  if (!document.fullscreenElement) {
    shell.requestFullscreen?.().catch(() => {});
  } else {
    document.exitFullscreen?.();
  }
});

$('btn-shake-toggle').addEventListener('click', () => {
  profile.settings.reducedShake = !profile.settings.reducedShake;
  saveProfile(profile);
  renderTitle();
});

// Initial boot
renderTitle();
game.render();
