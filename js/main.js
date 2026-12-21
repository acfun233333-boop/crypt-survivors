import { createSpriteBank } from './sprites.js';
import { SoundEngine } from './audio.js';
import { CryptSurvivorsGame } from './game.js';
import { WEAPONS, PASSIVES, BOSS_SPAWN_TIME } from './data.js';
import {
  HEROES, HERO_MAP, META_UPGRADES, UPGRADE_MAP,
  loadProfile, saveProfile, recordRunResult, getUpgradeCost, getCheapestAffordableUpgrade, buildLeaderboard, escapeHtml
} from './save.js';
import { getDailySeedString } from './rng.js';

export { escapeHtml };

export function formatTime(sec) {
  const s = Math.max(0, Number.isFinite(sec) ? Math.floor(sec) : 0);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export function renderLeaderboardRowsHtml(entries) {
  return entries.map((e) => `<tr class="${e.isMe ? 'is-me' : ''}">` +
    `<td>${e.rank <= 3 ? ['🥇', '🥈', '🥉'][e.rank - 1] : `#${e.rank}`}</td>` +
    `<td>${escapeHtml(e.name)}${e.isMe ? ' (YOU)' : ''}</td>` +
    `<td>${escapeHtml(e.hero)}</td><td>${e.kills}</td><td>${formatTime(e.time)}</td><td>${e.score}</td></tr>`).join('');
}

const TACTICAL_TIPS = [
  'TIP: Level Twin Blade to Lv5 + Crimson Might to evolve Blood Reaper (360° crit lifesteal)!',
  'TIP: Press [SPACE] to Dash with brief invulnerability through lethal enemy rings.',
  'TIP: Opening slimes spawn nearby — grab their XP gems to hit Level 2 in under 6 seconds!',
  'TIP: Every 75s an Elite Guardian drops a Treasure Chest for bonus Gold + instant Draft.',
  'TIP: Survive 05:00 to awaken The Crypt Lich, claim massive gold, and unlock Endless Mode!',
  'TIP: Chain rapid kills for 10x / 25x / 50x Streaks that award bonus Gold mid-run.'
];

function boot() {
  const $ = (id) => document.getElementById(id);
  const canvas = $('game-canvas');
  if (!canvas) return;

  const shell = $('game-shell'), hud = $('hud'), xpFill = $('xp-fill'), hudTimer = $('hud-timer');
  const hudKills = $('hud-kills'), hudGold = $('hud-gold'), hudLevel = $('hud-level');
  const hudStreak = $('hud-streak'), hudSlots = $('hud-slots'), dashBtn = $('btn-dash');
  const bossWrap = $('boss-bar-wrap'), bossFill = $('boss-bar-fill');
  const overlays = Object.fromEntries(
    ['title', 'armory', 'leaderboard', 'laststand', 'levelup', 'pause', 'gameover'].map((k) => [k, $(`overlay-${k}`)])
  );
  const showOverlay = (name) => Object.entries(overlays).forEach(([k, el]) => el?.classList.toggle('hidden', k !== name));

  const profile = loadProfile();
  const audio = new SoundEngine();
  audio.setVolumes(profile.settings.musicVol, profile.settings.sfxVol);

  let currentChoices = [], lbMode = 'all', lbReturnTo = 'title', tipIndex = 0;
  const hudCache = { timer: '', kills: -1, gold: -1, level: -1, streak: -1, dash: '', slots: '', xp: '' };

  function renderHud(d) {
    const xpPct = `${Math.min(100, (d.xp / Math.max(1, d.xpNeeded)) * 100).toFixed(1)}%`;
    if (xpPct !== hudCache.xp) xpFill.style.width = hudCache.xp = xpPct;
    const timer = formatTime(d.time);
    if (timer !== hudCache.timer) hudTimer.textContent = hudCache.timer = timer;
    if (d.kills !== hudCache.kills) hudKills.textContent = `☠ ${(hudCache.kills = d.kills)}`;
    if (d.gold !== hudCache.gold) hudGold.textContent = `◈ ${(hudCache.gold = d.gold)}`;
    if (d.level !== hudCache.level) hudLevel.textContent = `LV ${(hudCache.level = d.level)}`;
    if (hudStreak && d.streak !== hudCache.streak) {
      hudCache.streak = d.streak;
      hudStreak.classList.toggle('hidden', d.streak < 5);
      if (d.streak >= 5) hudStreak.textContent = `🔥 ${d.streak}x`;
    }
    bossWrap.classList.toggle('hidden', !d.boss);
    if (d.boss) bossFill.style.width = `${Math.max(0, (d.boss.hp / d.boss.maxHp) * 100)}%`;

    const cooling = d.dashCd > 0.05;
    const dashTxt = cooling ? `DASH ${d.dashCd.toFixed(1)}s` : 'DASH [SPACE]';
    if (dashTxt !== hudCache.dash) { dashBtn.classList.toggle('cooling', cooling); dashBtn.textContent = hudCache.dash = dashTxt; }

    const wEnt = Object.entries(d.weapons), pEnt = Object.entries(d.passives);
    let key = '';
    for (const [id, w] of wEnt) key += `${id}:${w.level}:${w.evolved ? 1 : 0};`;
    for (const [id, lv] of pEnt) key += `${id}:${lv};`;
    if (key !== hudCache.slots) {
      hudCache.slots = key;
      hudSlots.innerHTML = [
        ...wEnt.map(([id, w]) => `<span class="slot-chip ${w.evolved ? 'evolved' : ''}" title="${escapeHtml(WEAPONS[id].name)}">${w.evolved ? `★ ${escapeHtml(WEAPONS[id].evoName)}` : `${WEAPONS[id].icon} Lv${w.level}`}</span>`),
        ...pEnt.map(([id, lv]) => `<span class="slot-chip" title="${escapeHtml(PASSIVES[id].name)}">${PASSIVES[id].icon} ${lv}</span>`)
      ].join('');
    }
  }

  function renderTitle() {
    $('hero-grid').innerHTML = HEROES.map((h) => {
      const unlocked = profile.unlockedHeroes.includes(h.id), sel = profile.selectedHero === h.id;
      return `<button class="hero-card ${sel ? 'selected' : ''} ${unlocked ? '' : 'locked'}" data-hero="${h.id}">` +
        `<h3 style="color:${h.accent}">${escapeHtml(h.name)}</h3>` +
        `<div class="hero-role">${escapeHtml(h.title)} • ${unlocked ? (sel ? 'SELECTED' : 'READY') : `LOCKED (${h.unlockCost}g)`}</div>` +
        `<p>${escapeHtml(h.perk)}</p></button>`;
    }).join('');
    const lb = buildLeaderboard(profile, 'all');
    $('title-stats').innerHTML = `<span>Rank: <strong>#${lb.myRank}</strong></span>` +
      `<span>Gold: <strong>${profile.gold}g</strong></span>` +
      `<span>Best: <strong>${formatTime(profile.stats.bestTime)} / ${profile.stats.bestKills}☠</strong></span>` +
      `<span>Playtime: <strong>${formatTime(profile.stats.totalPlayTime || 0)}</strong></span>`;
    $('daily-seed-label').textContent = getDailySeedString();
    $('btn-shake-toggle').textContent = `Shake: ${profile.settings.reducedShake ? 'REDUCED' : 'FULL'}`;
  }

  function renderLeaderboard() {
    const dailySeed = getDailySeedString(), data = buildLeaderboard(profile, lbMode, dailySeed);
    $('btn-lb-all')?.classList.toggle('btn-primary', lbMode === 'all');
    const dailyBtn = $('btn-lb-daily');
    if (dailyBtn) { dailyBtn.classList.toggle('btn-primary', lbMode === 'daily'); dailyBtn.textContent = `★ DAILY (${dailySeed})`; }
    const gap = data.above ? `Beat ${data.beatPct}% • ${data.gapToAbove} pts behind #${data.above.rank} ${escapeHtml(data.above.name)}` : '👑 #1 Crypt Legend — Top of the Hall!';
    $('lb-summary').innerHTML = `<span>Your Rank: <strong style="color:#fbbf24">#${data.myRank}</strong> (${data.myScore} pts)</span>` +
      `<span>Total Crypt Playtime: <strong style="color:#38bdf8">${formatTime(profile.stats.totalPlayTime || 0)}</strong></span><span style="color:#94a3b8">${gap}</span>`;
    $('lb-body').innerHTML = renderLeaderboardRowsHtml(data.entries);
    const inp = $('input-callsign');
    if (inp && document.activeElement !== inp) inp.value = profile.playerName || '';
  }

  function renderArmory() {
    $('armory-gold').textContent = `${profile.gold}g`;
    $('armory-grid').innerHTML = META_UPGRADES.map((u) => {
      const rank = profile.upgrades[u.id] || 0, maxed = rank >= u.maxRank, cost = getUpgradeCost(u, rank), canBuy = !maxed && profile.gold >= cost;
      return `<div class="armory-item"><div><h4>${u.icon} ${escapeHtml(u.name)} <span style="color:#38bdf8">(${rank}/${u.maxRank})</span></h4><p>${escapeHtml(u.desc)}</p></div>` +
        `<div class="armory-footer"><span style="color:#fbbf24">${maxed ? 'MAXED' : `${cost}g`}</span>` +
        `<button class="btn ${canBuy ? 'btn-gold' : ''}" data-buy="${u.id}" ${canBuy ? '' : 'disabled'}>${maxed ? 'MAX' : 'UPGRADE'}</button></div></div>`;
    }).join('');
  }

  function pickUpgrade(idx) {
    const choice = currentChoices[idx];
    if (!choice) return;
    overlays.levelup.classList.add('hidden');
    currentChoices = [];
    game.applyUpgradeChoice(choice);
  }

  const game = new CryptSurvivorsGame(canvas, createSpriteBank(), audio, {
    onHudUpdate: renderHud,
    onPauseChange: (paused) => overlays.pause.classList.toggle('hidden', !paused),
    onLevelUp: (choices) => {
      currentChoices = choices;
      $('draft-grid').innerHTML = choices.map((c, i) => `<button class="draft-card ${c.kind === 'evolve' ? 'evo' : ''}" data-choice="${i}">` +
        `<div class="draft-badge">${escapeHtml(c.badge)}</div><h3 style="color:${c.color}">${c.icon} ${escapeHtml(c.name)}</h3>` +
        `<p>${escapeHtml(c.desc)}</p><div class="draft-key">Press [${i + 1}] or Click</div></button>`).join('');
      overlays.levelup.classList.remove('hidden');
    },
    onLastStand: (info) => {
      if (!overlays.laststand) { game.acceptDefeat(); return; }
      const rem = info.remainToBoss > 0 ? `Only ${formatTime(info.remainToBoss)} away from The Crypt Lich!` : 'The Crypt Lich is right in front of you!';
      $('laststand-sub').textContent = `${rem} (${info.kills} kills • LV ${info.level}) — Trigger Second Wind for 60% HP + Shockwave blast!`;
      overlays.laststand.classList.remove('hidden');
    },
    onRunEnd: (summary) => {
      recordRunResult(profile, summary);
      saveProfile(profile);
      const lb = buildLeaderboard(profile, summary.seed ? 'daily' : 'all', summary.seed || getDailySeedString());
      const aff = getCheapestAffordableUpgrade(profile);
      const nudge = $('gameover-nudge');
      if (nudge) {
        const parts = [];
        if (!summary.victory && summary.time < BOSS_SPAWN_TIME) parts.push(`🔥 Only ${formatTime(Math.max(0, BOSS_SPAWN_TIME - summary.time))} away from The Crypt Lich!`);
        parts.push(`🏆 Leaderboard Rank #${lb.myRank} (Beat ${lb.beatPct}% of Slayers)`);
        if (aff) parts.push(`⚒ You can afford ${aff.def.name} Lv${aff.nextRank} (${aff.cost}g) in Crypt Armory right now!`);
        nudge.textContent = parts.join(' • ');
        nudge.classList.remove('hidden');
      }
      $('gameover-title').textContent = summary.victory ? '★ CRYPT CONQUERED! ★' : 'YOU FALL IN THE CRYPT';
      $('gameover-sub').textContent = summary.victory
        ? 'The Crypt Lich is vanquished! Claim your gold or push deeper into Endless Mode.'
        : 'Your gold is saved in the Crypt Armory. Upgrade and descend again!';
      $('gameover-stats').innerHTML = `<span>Time: <strong>${formatTime(summary.time)}</strong></span>` +
        `<span>Kills: <strong>${summary.kills}</strong></span><span>Max Streak: <strong>${summary.maxStreak || 0}x</strong></span>` +
        `<span>Gold Earned: <strong>+${summary.gold}g</strong></span>`;
      $('btn-endless').classList.toggle('hidden', !summary.victory);
      overlays.gameover.classList.remove('hidden');
    }
  });

  const launch = (daily = false) => {
    showOverlay(null); hud.classList.remove('hidden'); hudCache.slots = '';
    game.resize(); game.startRun(profile, { dailySeed: daily ? getDailySeedString() : null });
  };
  const exitToTitle = () => { game.stop(); hud.classList.add('hidden'); renderTitle(); showOverlay('title'); };
  const openLb = (ret = 'title') => { lbReturnTo = ret; renderLeaderboard(); showOverlay('leaderboard'); };

  $('hero-grid').addEventListener('click', (e) => {
    const btn = e.target.closest('.hero-card');
    const hero = btn && HERO_MAP.get(btn.dataset.hero);
    if (!hero) return;
    if (profile.unlockedHeroes.includes(hero.id)) { profile.selectedHero = hero.id; saveProfile(profile); renderTitle(); }
    else if (profile.gold >= hero.unlockCost) {
      profile.gold -= hero.unlockCost; profile.unlockedHeroes.push(hero.id); profile.selectedHero = hero.id;
      saveProfile(profile); audio.init(); audio.playChest(); renderTitle();
    } else { btn.style.borderColor = '#ef4444'; setTimeout(renderTitle, 400); }
  });

  $('armory-grid').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-buy]');
    const def = btn && UPGRADE_MAP.get(btn.dataset.buy);
    if (!def) return;
    const rank = profile.upgrades[def.id] || 0;
    const cost = getUpgradeCost(def, rank);
    if (rank >= def.maxRank || profile.gold < cost) return;
    profile.gold -= cost; profile.upgrades[def.id] = rank + 1;
    saveProfile(profile); audio.init(); audio.playGold(); renderArmory(); renderTitle();
  });

  $('draft-grid').addEventListener('click', (e) => {
    const card = e.target.closest('.draft-card');
    if (card) pickUpgrade(Number(card.dataset.choice));
  });

  Object.entries({
    'btn-play': () => launch(false), 'btn-daily': () => launch(true),
    'btn-armory': () => { renderArmory(); showOverlay('armory'); },
    'btn-armory-back': () => { renderTitle(); showOverlay('title'); },
    'btn-leaderboard': () => openLb('title'), 'btn-end-lb': () => openLb('gameover'),
    'btn-lb-all': () => { lbMode = 'all'; renderLeaderboard(); },
    'btn-lb-daily': () => { lbMode = 'daily'; renderLeaderboard(); },
    'btn-lb-back': () => (lbReturnTo === 'gameover' ? showOverlay('gameover') : (renderTitle(), showOverlay('title'))),
    'btn-save-callsign': () => {
      const val = $('input-callsign')?.value?.trim();
      if (!val) return;
      profile.playerName = val.slice(0, 18); saveProfile(profile); renderLeaderboard(); renderTitle();
    },
    'btn-copy-rank': () => {
      const seed = getDailySeedString(), d = buildLeaderboard(profile, lbMode, seed), me = d.myEntry;
      const text = `⚔ Crypt Survivors (${lbMode === 'daily' ? seed : 'All-Time'}) | Rank #${d.myRank} (${me.score} Power) | ${me.kills} Kills | ${formatTime(me.time)} Best | Playtime ${formatTime(profile.stats.totalPlayTime || 0)} — Play free: https://acfun233333-boop.github.io/crypt-survivors/`;
      navigator.clipboard?.writeText(text).then(() => {
        const b = $('btn-copy-rank');
        if (b) { b.textContent = '✓ COPIED!'; setTimeout(() => { b.textContent = '📋 COPY FLEX CARD'; }, 1600); }
      }).catch(() => {});
    },
    'btn-revive-now': () => { overlays.laststand?.classList.add('hidden'); game.triggerSecondWind(); },
    'btn-accept-fate': () => { overlays.laststand?.classList.add('hidden'); game.acceptDefeat(); },
    'btn-pause': () => game.togglePause(), 'btn-resume': () => game.togglePause(), 'btn-quit': exitToTitle,
    'btn-retry': () => launch(game.isDaily),
    'btn-endless': () => { overlays.gameover.classList.add('hidden'); game.enterEndless(); },
    'btn-end-menu': exitToTitle, 'btn-dash': () => game.tryDash(),
    'btn-mute': () => { audio.init(); $('btn-mute').textContent = audio.toggleMute() ? 'SFX: OFF' : 'SFX: ON'; },
    'btn-fullscreen': () => (document.fullscreenElement ? document.exitFullscreen?.() : shell.requestFullscreen?.().catch(() => {})),
    'btn-shake-toggle': () => { profile.settings.reducedShake = !profile.settings.reducedShake; saveProfile(profile); renderTitle(); }
  }).forEach(([id, fn]) => $(id)?.addEventListener('click', fn));

  window.addEventListener('resize', () => game.resize());
  window.addEventListener('keydown', (e) => {
    if (!overlays.levelup.classList.contains('hidden') && (e.key === '1' || e.key === '2' || e.key === '3')) pickUpgrade(Number(e.key) - 1);
  });

  const tipEl = $('title-tip-ticker');
  if (tipEl) setInterval(() => { tipEl.textContent = TACTICAL_TIPS[tipIndex = (tipIndex + 1) % TACTICAL_TIPS.length]; }, 3500);

  renderTitle();
  game.render();
}

if (typeof document !== 'undefined') boot();
