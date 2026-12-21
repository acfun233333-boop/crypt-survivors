// Procedural 16x16 pixel-art sprite generator (zero external assets, instant load)
function makePixelCanvas(grid, palette, scale = 2) {
  const h = grid.length;
  const w = grid[0].length;
  const c = document.createElement('canvas');
  c.width = Math.round(w * scale);
  c.height = Math.round(h * scale);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  for (let y = 0; y < h; y++) {
    const row = grid[y];
    for (let x = 0; x < w; x++) {
      const col = palette[row[x]];
      if (!col) continue;
      ctx.fillStyle = col;
      ctx.fillRect(x * scale, y * scale, scale, scale);
    }
  }
  return c;
}

const KNIGHT_TOP = [
  '....kkkkkk......', '...kssssssk.....', '..ksswwwwssk....', '..ksccccccsk....', '...kssssssk.....',
  '..kkbbbbbbkk....', '.kssbggggbsskk..', '.kssbggggbssk...', '..kkbbbbbbkk....', '...kbbbbbbk.....'
];
const KNIGHT_F1 = [...KNIGHT_TOP, '...kbbkkbbk.....', '...kbb..bbk.....', '..kddk..kddk....', '..kkkk..kkkk....'];
const KNIGHT_F2 = [...KNIGHT_TOP, '..kbbk..kbbk....', '.kddk....kddk...', '.kkkk....kkkk...', '................'];

const SLIME_F1 = [
  '................', '................', '....kkkkkk......', '..kkggggggkk....', '.kggllllggggk...', '.kglwggggwlgk...',
  'kgggkggggkgggk..', 'kggggggggggggk..', 'kggddddddddggk..', '.kkkkkkkkkkkk...', '................', '................'
];
const SLIME_F2 = [
  '................', '.....kkkk.......', '...kkggggkk.....', '..kggllllggk....', '.kggwggggwggk...', '.kggkggggkggk...',
  '.kggggggggggk...', '.kggddddddggk...', '..kkkkkkkkkk....', '................', '................', '................'
];

const BAT_F1 = [
  '................', 'k..............k', 'kk....kkkk....kk', 'kpk..kppppk..kpk', 'kppkkpprrppkkppk',
  '.kppppppppppppk.', '..kkppddddppkk..', '....kppppppk....', '.....kk..kk.....', '................'
];
const BAT_F2 = [
  '................', '......kkkk......', '.....kppppk.....', '..kkkpprrppkkk..', '.kppppppppppppk.',
  'kppkppddddppkppk', 'kpk..kppppk..kpk', 'kk....kkkk....kk', '................', '................'
];

const SKEL_TOP = [
  '....kkkkkk......', '...kwwwwwwk.....', '..kwwkwwkwwk....', '..kwwwwwwwwk....',
  '...kwkwwkwk.....', '...kkkkkkkk.....', '..kwwkwwkwwk....'
];
const SKELETON_F1 = [...SKEL_TOP, '.kww.kwwk.wwk...', '..kk.kwwk.kk....', '.....kwwk.......', '....kwwkwwk.....', '...kwwk.kwwk....', '...kkk...kkk....'];
const SKELETON_F2 = [...SKEL_TOP, '..kk.kwwk.kk....', '.....kwwk.......', '....kwwkwwk.....', '...kwwk..kwwk...', '..kkk.....kkk...', '................'];

const CULTIST_F1 = [
  '.....kkkk.......', '....kppppk......', '...kppddppk.....', '...kpkrkrpk.....', '...kppddppk.....', '..kkppppppkk....',
  '.kpppgppgpppk...', '.kppppppppppk...', '..kppppppppk....', '..kppddddppk....', '.kpppddddpppk...', '.kkkkkkkkkkkk...'
];
const BRUTE_F1 = [
  '..kk......kk....', '.krrk.kkk.krrk..', '..krrkrrrkrrk...', '..krrrrrrrrrk...', '.krryrrrrryrrk..', '.krrrrrrrrrrrk..',
  'krrrdddddddrrrk.', 'krrrrrrrrrrrrrk.', 'krrkrrrrrrrkrrk.', '.kk.krrrrrk.kk..', '....krrkrrk.....', '...kddk.kddk....', '...kkk...kkk....'
];
const BOSS_LICH = [
  '....kk..kk..kk....', '...kggkkggkkggk...', '...kggggggggggk...', '..kkppppppppppkk..', '.kppwwwwwwwwwwppk.', '.kpwwccwwwwccwwpk.',
  '.kpwwwwwwwwwwwwpk.', '..kpwwkwwwwkwwpk..', '..kkppppppppppkk..', '.kppppggggggppppk.', 'kpppppggggggpppppk', 'kppkppppppppppkppk',
  'kpk.kppppppppk.kpk', '.k..kppddddppk..k.', '...kpppddddpppk...', '..kppppddddppppk..', '..kkkkkkkkkkkkkk..'
];
const CHEST_GRID = [
  '..kkkkkkkkkkkk..', '.kbbbbbbbbbbbbk.', 'kbbggggggggggbbk', 'kbbbbbbbbbbbbbbk', 'kkkkkkkkkkkkkkkk',
  'kbbbbbbggbbbbbbk', 'kbbbbbgyygbbbbbk', 'kbbbbbbggbbbbbbk', 'kddddddddddddddk', '.kkkkkkkkkkkkkk.'
];

const HERO_PALS = {
  knight: { k: '#0f172a', s: '#cbd5e1', w: '#f8fafc', c: '#38bdf8', b: '#1e3a8a', g: '#fbbf24', d: '#334155' },
  pyro: { k: '#1c1917', s: '#fb923c', w: '#fef08a', c: '#ef4444', b: '#7c2d12', g: '#facc15', d: '#451a03' },
  ranger: { k: '#0f172a', s: '#a78bfa', w: '#e0f2fe', c: '#22d3ee', b: '#312e81', g: '#34d399', d: '#1e1b4b' }
};

const ENEMY_SPECS = {
  slime: [[SLIME_F1, SLIME_F2], [{ k: '#052e16', g: '#22c55e', l: '#86efac', w: '#f0fdf4', d: '#15803d' }], 2],
  bat: [[BAT_F1, BAT_F2], [{ k: '#1e1b4b', p: '#a855f7', r: '#f43f5e', d: '#581c87' }], 2],
  skeleton: [[SKELETON_F1, SKELETON_F2], [{ k: '#0f172a', w: '#e2e8f0' }], 2],
  cultist: [[CULTIST_F1, CULTIST_F1], [
    { k: '#170926', p: '#7e22ce', d: '#3b0764', r: '#ef4444', g: '#fbbf24' },
    { k: '#170926', p: '#9333ea', d: '#3b0764', r: '#f97316', g: '#fde047' }
  ], 2],
  brute: [[BRUTE_F1, BRUTE_F1], [
    { k: '#1c0a0a', r: '#dc2626', y: '#fde047', d: '#7f1d1d' },
    { k: '#1c0a0a', r: '#ef4444', y: '#fef08a', d: '#991b1b' }
  ], 2.5],
  boss: [[BOSS_LICH, BOSS_LICH], [
    { k: '#090414', g: '#fbbf24', p: '#6d28d9', w: '#f1f5f9', c: '#22d3ee', d: '#2e1065' },
    { k: '#090414', g: '#fde047', p: '#7c3aed', w: '#ffffff', c: '#f43f5e', d: '#2e1065' }
  ], 4]
};

export function createSpriteBank() {
  const heroes = Object.fromEntries(
    Object.entries(HERO_PALS).map(([id, pal]) => [id, [makePixelCanvas(KNIGHT_F1, pal, 2), makePixelCanvas(KNIGHT_F2, pal, 2)]])
  );
  const enemies = Object.fromEntries(
    Object.entries(ENEMY_SPECS).map(([id, [grids, pals, scale]]) => [
      id,
      grids.map((g, i) => makePixelCanvas(g, pals[i] || pals[0], scale))
    ])
  );
  const chest = makePixelCanvas(CHEST_GRID, { k: '#1c1917', b: '#92400e', g: '#f59e0b', y: '#fef08a', d: '#451a03' }, 2);
  return { heroes, enemies, chest };
}
