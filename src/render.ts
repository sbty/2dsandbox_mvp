import type { Cell, Effect, EnemyMotion, GameState, Particle, PlayerMotion, Projectile, WeaponId } from './model';
import { damageBlink, effectTicks, inReach, nearMerchant } from './game';
import { isTerrain } from './fluids';
import { talentEffects } from './shop';
import { shotgunStats } from './shotgun';
import { weapons } from './weapons';
import playerUrl from './assets/game/player.png';
import merchantUrl from './assets/game/merchant.png';
import goblinUrl from './assets/game/goblin_melee.png';
import shotgunUrl from './assets/game/shotgun.png';
import effectsUrl from './assets/game/world_effects.png';
import debrisUrl from './assets/game/terrain_debris.png';
import stoneUrl from './assets/game/stone_projectile.png';
import bulletUrl from './assets/game/gun_projectile.png';
import dirtUrl from './assets/game/terrain_dirt.png';
import sandUrl from './assets/game/terrain_sand.png';
import rockUrl from './assets/game/terrain_rock.png';
import mossUrl from './assets/game/terrain_moss_rock.png';

export const cellSize = 1;
const playerCell = { w: 16, h: 24, feet: 22 }; // feet = row of the soles inside a cell
const merchantCell = { w: 16, h: 24, feet: 22, frames: 4, ticksPerFrame: 18 };
const goblinCell = { w: 16, h: 20, feet: 18 }; // goblin_melee.json: 16x20 cells, soles at row 18..19
// characters are drawn larger than their sheet cells so they read in the dark cave;
// visual only -- collision (playerBody / goblinSpec) is unchanged, soles stay on the same point
const characterScale = 2;
/** shotgun.png: 16x8 right-facing horizontal sprite, grip pivot at (5, 4), drawn at characterScale (2x -> 32x16) */
const gunOverlay = {
  w: 16,
  h: 8,
  originX: 5,
  originY: 4,
  scale: characterScale,
  chestHeight: 12,
  recoilShotgunPx: 4,
  recoilGunPx: 2,
  recoilTicks: 6,
} as const;
const effectCell = 16;
const debrisCell = 8;
const shotCell = 8;
const background: RGB = [11, 10, 16];
const moss: readonly RGB[] = [[51, 82, 36], [74, 114, 50], [103, 147, 66], [106, 140, 62]];
const gold: RGB = [217, 164, 65];
const root: RGB = [92, 62, 38];

type RGB = readonly [number, number, number];
interface Texture { data: Uint8ClampedArray; width: number }
type Material = 'dirt' | 'sand' | 'rock' | 'moss';

/**
 * Cave lighting, Noita-style: a coarse light grid (one light cell per `cell` world cells)
 * seeded by emissive sources (the player's lantern, fire, explosions, projectiles) and
 * spread by relaxation sweeps. Light decays fast inside rock, so walls block it and only
 * surfaces near air catch the glow. `ambient` is the cool floor light: far from any source
 * the cave stays dim blue instead of pitch black.
 */
const lighting = {
  cell: 4,
  ambient: [0.26, 0.27, 0.38] as RGB,
  airDecay: 0.945, // light kept per light-cell step through air
  smokeDecay: 0.905, // ...slightly softened through lingering smoke
  solidDecay: 0.5, // ...and through solid rock
  lantern: { color: [1, 0.78, 0.5] as RGB, intensity: 1.3 },
  fire: { color: [1, 0.5, 0.2] as RGB, intensity: 0.95 },
  gas: { color: [0.55, 0.75, 0.3] as RGB, intensity: 0.16 },
  explosion: { color: [1, 0.7, 0.35] as RGB, intensity: 1.7 },
  projectile: { color: [1, 0.75, 0.45] as RGB, intensity: 0.55 },
  vignette: 0.3, // extra darkening towards the screen corners
};

function image(url: string): HTMLImageElement {
  const img = new Image();
  img.src = url;
  return img;
}

const sheets = {
  player: image(playerUrl),
  merchant: image(merchantUrl),
  goblin: image(goblinUrl),
  shotgun: image(shotgunUrl),
  effects: image(effectsUrl),
  debris: image(debrisUrl),
  stone: image(stoneUrl),
  bullet: image(bulletUrl),
};
const textures: Partial<Record<Material, Texture>> = {};

function loadTexture(url: string, key: Material): void {
  const img = image(url);
  img.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const g = canvas.getContext('2d');
    if (!g) return;
    g.drawImage(img, 0, 0);
    textures[key] = { data: g.getImageData(0, 0, img.width, img.height).data, width: img.width };
  };
}
loadTexture(dirtUrl, 'dirt');
loadTexture(sandUrl, 'sand');
loadTexture(rockUrl, 'rock');
loadTexture(mossUrl, 'moss');

function ready(img: HTMLImageElement): boolean {
  return img.complete && img.naturalWidth > 0;
}

function hash(x: number, y: number): number {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}



type Ground = Exclude<Cell, 'empty' | 'water' | 'gas' | 'fire' | 'smoke'>;
const flat: Record<Ground, RGB> = { dirt: [70, 44, 37], sand: [143, 109, 54], stone: [45, 51, 68], moss: [44, 58, 46], wood: [118, 76, 49], ore: gold };
const textureOf: Record<Ground, Material> = { dirt: 'dirt', sand: 'sand', stone: 'rock', moss: 'moss', wood: 'dirt', ore: 'rock' };
const water = { body: [34, 88, 160] as RGB, deep: [24, 64, 128] as RGB, crest: [150, 206, 240] as RGB, under: [70, 140, 210] as RGB };
const gasTint: RGB = [128, 150, 64];
const smokeTint: RGB = [182, 188, 202];
const flame: readonly RGB[] = [[255, 246, 192], [255, 211, 77], [255, 138, 42], [224, 67, 31]];


function isTerrainCell(cell: Cell | undefined): boolean {
  return cell !== undefined && isTerrain(cell);
}


/** tileable value noise for the cave back wall, built once (256x256, wraps on both axes) */
const wallNoise = ((): Float32Array => {
  const size = 256;
  const lattice = 8; // noise cells across the tile
  const step = size / lattice;
  const grid = new Float32Array((lattice + 1) * (lattice + 1));
  for (let j = 0; j <= lattice; j++) for (let i = 0; i <= lattice; i++) grid[j * (lattice + 1) + i] = (hash(i % lattice, j % lattice) % 1024) / 1024;
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const gy = Math.floor(y / step);
    const ty = (y / step - gy) ** 2 * (3 - 2 * (y / step - gy));
    for (let x = 0; x < size; x++) {
      const gx = Math.floor(x / step);
      const tx = (x / step - gx) ** 2 * (3 - 2 * (x / step - gx));
      const a = grid[gy * (lattice + 1) + gx] + (grid[gy * (lattice + 1) + gx + 1] - grid[gy * (lattice + 1) + gx]) * tx;
      const b = grid[(gy + 1) * (lattice + 1) + gx] + (grid[(gy + 1) * (lattice + 1) + gx + 1] - grid[(gy + 1) * (lattice + 1) + gx]) * tx;
      out[y * size + x] = a + (b - a) * ty;
    }
  }
  return out;
})();

const wallDark: RGB = [18, 16, 26];
const wallLight: RGB = [46, 40, 60];


export function cameraOffset(game: GameState, columns: number): number {
  return Math.max(0, Math.min(game.world[0].length - columns, Math.floor(game.player.x) - Math.floor(columns * 0.35)));
}

// ------------------------------------------------------------------ lighting
interface LightGrid {
  gw: number;
  gh: number;
  r: Float32Array;
  g: Float32Array;
  b: Float32Array;
  decay: Float32Array;
  vignette: Float32Array;
  /** per light cell stamp of the frame it was last registered as a fire/gas spot */
  mark: Uint32Array;
  markFrame: number;
  colIndex: Int32Array;
  colFrac: Float32Array;
  /** per-row light sampled every 2px, interpolated per pixel in drawTerrain */
  rowR: Float32Array;
  rowG: Float32Array;
  rowB: Float32Array;
}
let lightGrid: LightGrid | null = null;
/** world coords of fire/gas light cells seen last frame (one frame of lag avoids a second world scan) */
let fireSpots: number[] = [];
let gasSpots: number[] = [];

function gridFor(width: number, height: number): LightGrid {
  const gw = Math.ceil(width / lighting.cell) + 2;
  const gh = Math.ceil(height / lighting.cell) + 2;
  if (lightGrid && lightGrid.gw === gw && lightGrid.gh === gh) return lightGrid;
  const vignette = new Float32Array(gw * gh);
  for (let j = 0; j < gh; j++) {
    for (let i = 0; i < gw; i++) {
      const dx = (i - gw / 2) / (gw / 2);
      const dy = (j - gh / 2) / (gh / 2);
      vignette[j * gw + i] = 1 - lighting.vignette * Math.min(1, (dx * dx + dy * dy) / 1.6);
    }
  }
  const colIndex = new Int32Array(width);
  const colFrac = new Float32Array(width);
  for (let sx = 0; sx < width; sx++) {
    const fx = sx / lighting.cell + 1;
    colIndex[sx] = Math.min(gw - 2, Math.floor(fx));
    colFrac[sx] = fx - colIndex[sx];
  }
  lightGrid = {
    gw, gh,
    r: new Float32Array(gw * gh), g: new Float32Array(gw * gh), b: new Float32Array(gw * gh),
    decay: new Float32Array(gw * gh), vignette,
    mark: new Uint32Array(gw * gh), markFrame: 0,
    colIndex, colFrac,
    rowR: new Float32Array(Math.ceil(width / 2) + 1),
    rowG: new Float32Array(Math.ceil(width / 2) + 1),
    rowB: new Float32Array(Math.ceil(width / 2) + 1),
  };
  return lightGrid;
}

/** seed the light grid from emissive sources and spread it. `solid` is drawTerrain's
 * terrain mask (screen coords plus margin m), reused to price light crossing rock. */
function buildLight(game: GameState, cameraX: number, width: number, height: number, solid: Uint8Array, solidWidth: number, m: number): LightGrid {
  const grid = gridFor(width, height);
  const { gw, gh, r, g, b, decay, vignette } = grid;
  const cell = lighting.cell;
  r.fill(lighting.ambient[0]);
  g.fill(lighting.ambient[1]);
  b.fill(lighting.ambient[2]);
  // how solid (or smoky) each light cell is decides how fast light dies crossing it (4 samples per cell)
  for (let j = 0; j < gh; j++) {
    const wy = (j - 1) * cell + cell / 2;
    const sy = wy + m;
    const rowA = (sy - 1) * solidWidth + m;
    const rowB = (sy + 1) * solidWidth + m;
    const wRowA = game.world[wy - 1];
    const wRowB = game.world[wy + 1];
    for (let i = 0; i < gw; i++) {
      const sx = (i - 1) * cell + cell / 2;
      const count = solid[rowA + sx - 1] + solid[rowA + sx + 1] + solid[rowB + sx - 1] + solid[rowB + sx + 1];
      const wx = sx + cameraX;
      const smokeCount =
        (wRowA?.[wx - 1] === 'smoke' ? 1 : 0) + (wRowA?.[wx + 1] === 'smoke' ? 1 : 0) +
        (wRowB?.[wx - 1] === 'smoke' ? 1 : 0) + (wRowB?.[wx + 1] === 'smoke' ? 1 : 0);
      decay[j * gw + i] = lighting.airDecay +
        (lighting.solidDecay - lighting.airDecay) * (count / 4) +
        (lighting.smokeDecay - lighting.airDecay) * (smokeCount / 4);
    }
  }
  const addSource = (sx: number, sy: number, color: RGB, intensity: number): void => {
    const i = Math.round(sx / cell) + 1;
    const j = Math.round(sy / cell) + 1;
    if (i < 0 || i >= gw || j < 0 || j >= gh) return;
    const at = j * gw + i;
    const sr = color[0] * intensity;
    const sg = color[1] * intensity;
    const sb = color[2] * intensity;
    if (sr > r[at]) r[at] = sr;
    if (sg > g[at]) g[at] = sg;
    if (sb > b[at]) b[at] = sb;
  };
  // the player's lantern, with a gentle flicker (the lantern talent makes it stronger)
  const flicker = 1 + 0.04 * Math.sin(game.tick * 0.35) + 0.03 * Math.sin(game.tick * 1.7);
  const lanternBoost = 1 + talentEffects.lanternLight * game.talents.lantern;
  addSource(game.player.x - cameraX, game.player.y - 12, lighting.lantern.color, lighting.lantern.intensity * lanternBoost * flicker);
  // the merchant keeps a small lamp burning so the shop is findable in the dark
  addSource(game.merchant.x - cameraX, game.merchant.y - 14, lighting.lantern.color, 0.85);
  for (let k = 0; k < fireSpots.length; k += 2) addSource(fireSpots[k] - cameraX, fireSpots[k + 1], lighting.fire.color, lighting.fire.intensity);
  for (let k = 0; k < gasSpots.length; k += 2) addSource(gasSpots[k] - cameraX, gasSpots[k + 1], lighting.gas.color, lighting.gas.intensity);
  for (const effect of game.effects) {
    if (effect.kind === 'explode') {
      addSource(effect.x - cameraX, effect.y, lighting.explosion.color, lighting.explosion.intensity * (1 - effect.age / effectTicks.explode));
    } else if (effect.kind === 'flash') {
      addSource(effect.x - cameraX, effect.y, lighting.explosion.color, 1.15 * (1 - effect.age / effectTicks.flash));
    }
  }
  for (const shot of game.projectiles) addSource(shot.x - cameraX, shot.y, lighting.projectile.color, lighting.projectile.intensity);
  // relaxation sweeps: forward reads left/top neighbours, backward reads right/bottom.
  // Two sweep pairs so light also rounds corners diagonally.
  for (let pass = 0; pass < 2; pass++) {
    for (let j = 0; j < gh; j++) {
      const row = j * gw;
      for (let i = 0; i < gw; i++) {
        const at = row + i;
        const d = decay[at];
        if (i > 0) {
          const v = r[at - 1] * d; if (v > r[at]) r[at] = v;
          const w = g[at - 1] * d; if (w > g[at]) g[at] = w;
          const u = b[at - 1] * d; if (u > b[at]) b[at] = u;
        }
        if (j > 0) {
          const v = r[at - gw] * d; if (v > r[at]) r[at] = v;
          const w = g[at - gw] * d; if (w > g[at]) g[at] = w;
          const u = b[at - gw] * d; if (u > b[at]) b[at] = u;
        }
      }
    }
    for (let j = gh - 1; j >= 0; j--) {
      const row = j * gw;
      for (let i = gw - 1; i >= 0; i--) {
        const at = row + i;
        const d = decay[at];
        if (i < gw - 1) {
          const v = r[at + 1] * d; if (v > r[at]) r[at] = v;
          const w = g[at + 1] * d; if (w > g[at]) g[at] = w;
          const u = b[at + 1] * d; if (u > b[at]) b[at] = u;
        }
        if (j < gh - 1) {
          const v = r[at + gw] * d; if (v > r[at]) r[at] = v;
          const w = g[at + gw] * d; if (w > g[at]) g[at] = w;
          const u = b[at + gw] * d; if (u > b[at]) b[at] = u;
        }
      }
    }
  }
  // vignette folded into the grid so the pixel loop does not pay for it
  for (let at = 0; at < gw * gh; at++) {
    const v = vignette[at];
    r[at] *= v;
    g[at] *= v;
    b[at] *= v;
  }
  return grid;
}

/** warm radial glow sprite, drawn additively over the lit terrain */
const glowSprite = ((): HTMLCanvasElement => {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const g = canvas.getContext('2d');
  if (g) {
    const gradient = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gradient.addColorStop(0, 'rgba(255, 196, 128, 0.55)');
    gradient.addColorStop(0.4, 'rgba(255, 160, 80, 0.18)');
    gradient.addColorStop(1, 'rgba(255, 140, 60, 0)');
    g.fillStyle = gradient;
    g.fillRect(0, 0, 128, 128);
  }
  return canvas;
})();

function drawGlow(ctx: CanvasRenderingContext2D, game: GameState, cameraX: number): void {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const flicker = 1 + 0.04 * Math.sin(game.tick * 0.35);
  const lanternR = 105 * flicker * (1 + talentEffects.lanternLight * game.talents.lantern);
  ctx.globalAlpha = 0.65;
  ctx.drawImage(glowSprite, game.player.x - cameraX - lanternR, game.player.y - 12 - lanternR, lanternR * 2, lanternR * 2);
  for (const effect of game.effects) {
    if (effect.kind === 'explode') {
      const t = 1 - effect.age / effectTicks.explode;
      const radius = 90 * (1.2 - 0.4 * t);
      ctx.globalAlpha = 0.85 * t;
      ctx.drawImage(glowSprite, effect.x - cameraX - radius, effect.y - radius, radius * 2, radius * 2);
    } else if (effect.kind === 'flash') {
      const t = 1 - effect.age / effectTicks.flash;
      const radius = 58;
      ctx.globalAlpha = 0.75 * t;
      ctx.drawImage(glowSprite, effect.x - cameraX - radius, effect.y - radius, radius * 2, radius * 2);
    }
  }
  ctx.restore();
}

let solidBuffer = new Uint8Array(0);

/** terrain textured per cell and shaded by the light grid; cells near air are shaded from the
 * upper left (lit tops, dark ceilings), stone tops get moss. Also collects this frame's
 * fire/gas light cells for the next frame's light grid. Scalar colours throughout: this loop
 * runs per pixel and must not allocate. */
function drawTerrain(image: ImageData, game: GameState, cameraX: number): void {
  const { width, height } = image;
  const data = image.data;
  const m = 3;
  const sw = width + 2 * m;
  if (solidBuffer.length < sw * (height + 2 * m)) solidBuffer = new Uint8Array(sw * (height + 2 * m));
  const solid = solidBuffer;
  for (let y = -m; y < height + m; y++) {
    const row = game.world[y];
    const base = (y + m) * sw + m;
    for (let x = -m; x < width + m; x++) solid[base + x] = isTerrain(row?.[x + cameraX] ?? 'stone') ? 1 : 0;
  }
  const grid = buildLight(game, cameraX, width, height, solid, sw, m);
  const { gw, gh, r: lightR, g: lightG, b: lightB, colIndex, colFrac, mark, rowR, rowG, rowB } = grid;
  grid.markFrame += 1;
  const frame = grid.markFrame;
  const nextFire: number[] = [];
  const nextGas: number[] = [];
  const cell = lighting.cell;
  const worldHeight = game.world.length;
  const tick = game.tick;
  for (let y = 0; y < height; y++) {
    const fy = y / cell + 1;
    const j0 = Math.min(gh - 2, Math.floor(fy));
    const ty = fy - j0;
    const rowTop = j0 * gw;
    for (let half = 0; half < rowR.length; half++) {
      const sx = Math.min(width - 1, half * 2);
      const i0 = colIndex[sx];
      const tx = colFrac[sx];
      const a = rowTop + i0;
      rowR[half] = (lightR[a] + (lightR[a + 1] - lightR[a]) * tx) * (1 - ty) + (lightR[a + gw] + (lightR[a + gw + 1] - lightR[a + gw]) * tx) * ty;
      rowG[half] = (lightG[a] + (lightG[a + 1] - lightG[a]) * tx) * (1 - ty) + (lightG[a + gw] + (lightG[a + gw + 1] - lightG[a + gw]) * tx) * ty;
      rowB[half] = (lightB[a] + (lightB[a + 1] - lightB[a]) * tx) * (1 - ty) + (lightB[a + gw] + (lightB[a + gw + 1] - lightB[a + gw]) * tx) * ty;
    }
    const worldRow = game.world[y];
    const aboveRow = game.world[y - 1];
    const solidRow = (y + m) * sw + m;
    for (let sx = 0; sx < width; sx++) {
      const offset = (y * width + sx) * 4;
      const x = sx + cameraX;
      const worldCell = worldRow?.[x] ?? 'stone';
      let cr = 0;
      let cg = 0;
      let cb = 0;
      if (worldCell === 'empty') {
        const n = wallNoise[((y & 255) << 8) | (x & 255)] * 0.7 + wallNoise[(((y >> 1) & 255) << 8) | ((x >> 1) & 255)] * 0.3;
        const depth = 1 - 0.35 * Math.min(1, y / worldHeight);
        cr = (wallDark[0] + (wallLight[0] - wallDark[0]) * n) * depth;
        cg = (wallDark[1] + (wallLight[1] - wallDark[1]) * n) * depth;
        cb = (wallDark[2] + (wallLight[2] - wallDark[2]) * n) * depth;
      } else if (!isTerrain(worldCell)) {
        if (worldCell === 'fire') {
          const f = flame[hash(x, y + tick) & 3];
          cr = f[0]; cg = f[1]; cb = f[2];
        } else if (worldCell === 'gas') {
          const t = 0.22 + 0.04 * (hash(x >> 2, (y + (tick >> 3)) >> 2) & 3);
          cr = background[0] + (gasTint[0] - background[0]) * t;
          cg = background[1] + (gasTint[1] - background[1]) * t;
          cb = background[2] + (gasTint[2] - background[2]) * t;
        } else if (worldCell === 'smoke') {
          const n = wallNoise[((y & 255) << 8) | (x & 255)] * 0.7 + wallNoise[(((y >> 1) & 255) << 8) | ((x >> 1) & 255)] * 0.3;
          const depth = 1 - 0.35 * Math.min(1, y / worldHeight);
          const wr = (wallDark[0] + (wallLight[0] - wallDark[0]) * n) * depth;
          const wg = (wallDark[1] + (wallLight[1] - wallDark[1]) * n) * depth;
          const wb = (wallDark[2] + (wallLight[2] - wallDark[2]) * n) * depth;
          const t = 0.3 + 0.06 * (hash((x + (tick >> 3)) >> 2, (y + (tick >> 2)) >> 2) & 3);
          cr = wr + (smokeTint[0] - wr) * t;
          cg = wg + (smokeTint[1] - wg) * t;
          cb = wb + (smokeTint[2] - wb) * t;
        } else {
          const above = aboveRow?.[x];
          if (above !== 'water' && !isTerrainCell(above)) {
            cr = water.crest[0]; cg = water.crest[1]; cb = water.crest[2];
          } else {
            const shimmer = 0.9 + 0.05 * (hash(x >> 1, (y + (tick >> 2)) >> 1) & 3);
            const t = Math.min(1, (hash(x >> 3, y >> 3) & 7) / 20);
            cr = (water.body[0] + (water.deep[0] - water.body[0]) * t) * shimmer;
            cg = (water.body[1] + (water.deep[1] - water.body[1]) * t) * shimmer;
            cb = (water.body[2] + (water.deep[2] - water.body[2]) * t) * shimmer;
          }
        }
        if (worldCell === 'fire' || worldCell === 'gas') {
          const at = ((y >> 2) + 1) * gw + ((sx >> 2) + 1);
          if (mark[at] !== frame) {
            mark[at] = frame;
            (worldCell === 'fire' ? nextFire : nextGas).push(x, y);
          }
        }
      } else {
        const ground = worldCell as Ground;
        const texture = textures[textureOf[ground]];
        if (texture) {
          const tile = hash(x >> 4, y >> 4) % 16;
          const ti = (((tile >> 3) * 16 + (y & 15)) * texture.width + (tile & 7) * 16 + (x & 15)) * 4;
          cr = texture.data[ti]; cg = texture.data[ti + 1]; cb = texture.data[ti + 2];
          if (ground === 'ore') {
            const t = (hash(x, y) & 3) === 0 ? 0.8 : 0.55;
            cr += (gold[0] - cr) * t; cg += (gold[1] - cg) * t; cb += (gold[2] - cb) * t;
          } else if (ground === 'wood') {
            cr += (root[0] - cr) * 0.6; cg += (root[1] - cg) * 0.6; cb += (root[2] - cb) * 0.6;
          }
        } else {
          const f = flat[ground];
          cr = f[0]; cg = f[1]; cb = f[2];
        }
        let k = 1;
        if (solid[solidRow + sw + sx] === 0) k = 0.55;
        else if (solid[solidRow + 2 * sw + sx] === 0) k = 0.7;
        else if (solid[solidRow + 3 * sw + sx] === 0) k = 0.85;
        if (solid[solidRow + sx - 1] === 0 || solid[solidRow + sx + 1] === 0) k *= 0.78;
        else if (solid[solidRow + sx - 2] === 0 || solid[solidRow + sx + 2] === 0) k *= 0.9;
        const mossy = ground === 'stone' || ground === 'moss';
        if (solid[solidRow - sw + sx] === 0) {
          if (mossy) {
            const mc = moss[2 + (hash(x, y) & 1)];
            cr = mc[0]; cg = mc[1]; cb = mc[2];
          } else k *= 1.2;
        } else if (solid[solidRow - 2 * sw + sx] === 0 && mossy && (hash(x, y) & 3) !== 0) {
          const mc = moss[hash(x, y) & 1];
          cr = mc[0]; cg = mc[1]; cb = mc[2];
        }
        cr *= k; cg *= k; cb *= k;
      }
      // light, sampled every 2px above and interpolated here
      const half = sx >> 1;
      const ht = (sx & 1) * 0.5;
      cr *= rowR[half] + (rowR[half + 1] - rowR[half]) * ht;
      cg *= rowG[half] + (rowG[half + 1] - rowG[half]) * ht;
      cb *= rowB[half] + (rowB[half + 1] - rowB[half]) * ht;
      if (worldCell === 'fire') {
        // flames are emissive: never darker than most of their own colour
        const f = flame[hash(x, y + tick) & 3];
        if (cr < f[0] * 0.9) cr = f[0] * 0.9;
        if (cg < f[1] * 0.9) cg = f[1] * 0.9;
        if (cb < f[2] * 0.9) cb = f[2] * 0.9;
      } else if (worldCell === 'smoke') {
        // keep a dim cool-grey mist floor so smoke remains readable in unlit deep caverns without emitting light
        const mist = 14 + 3 * (hash((x + (tick >> 3)) >> 2, (y + (tick >> 2)) >> 2) & 3);
        if (cr < mist) cr = mist;
        if (cg < mist + 1) cg = mist + 1;
        if (cb < mist + 5) cb = mist + 5;
      }
      data[offset] = cr;
      data[offset + 1] = cg;
      data[offset + 2] = cb;
      data[offset + 3] = 255;
    }
  }
  fireSpots = nextFire;
  gasSpots = nextGas;
}

export function playerFrame(motion: PlayerMotion, frame: number): number {
  // player.png: 0 idle, 1-4 walk, 5 rising (legs tucked), 6 falling (legs down), 7 hurt, 8-11 attack
  if (motion === 'walk') return 1 + frame;
  if (motion === 'jump') return frame === 0 ? 5 : 6;
  if (motion === 'attack') return 8 + Math.max(0, Math.min(3, frame));
  if (motion === 'hurt') return 7;
  return 0;
}

function goblinFrame(motion: EnemyMotion, frame: number): number {
  // goblin_melee.png (goblin_melee.json): 0 idle, 1-4 walk (0/2/4/6), 5-6 attack (2/5), 7 die/hurt
  if (motion === 'walk') return 1 + frame;
  if (motion === 'attack') return 5 + frame;
  if (motion === 'hurt') return 7;
  return 0;
}

let slingerSheet: HTMLCanvasElement | undefined;
let eliteSheet: HTMLCanvasElement | undefined;

function tintedSlingerSheet(): HTMLCanvasElement {
  if (slingerSheet) return slingerSheet;
  const sheet = document.createElement('canvas');
  sheet.width = sheets.goblin.naturalWidth;
  sheet.height = sheets.goblin.naturalHeight;
  const ctx = sheet.getContext('2d')!;
  ctx.drawImage(sheets.goblin, 0, 0);
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = 'rgba(65, 207, 255, 0.55)';
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  slingerSheet = sheet;
  return sheet;
}

function tintedEliteSheet(): HTMLCanvasElement {
  if (eliteSheet) return eliteSheet;
  const sheet = document.createElement('canvas');
  sheet.width = sheets.goblin.naturalWidth;
  sheet.height = sheets.goblin.naturalHeight;
  const ctx = sheet.getContext('2d')!;
  ctx.drawImage(sheets.goblin, 0, 0);
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = 'rgba(204, 74, 154, 0.62)';
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  eliteSheet = sheet;
  return sheet;
}

function drawEnemies(ctx: CanvasRenderingContext2D, game: GameState, cameraX: number): void {
  for (const stone of game.enemyStones) {
    const x = Math.floor(stone.x) - cameraX;
    const y = Math.floor(stone.y);
    ctx.fillStyle = '#503c38'; ctx.fillRect(x - 3, y - 3, 7, 7);
    ctx.fillStyle = '#edbd74'; ctx.fillRect(x - 2, y - 2, 5, 5);
    ctx.fillStyle = '#fff1cb'; ctx.fillRect(x - 2, y - 2, 3, 2);
  }
  if (!ready(sheets.goblin)) return;
  for (const enemy of game.enemies) {
    const x = Math.floor(enemy.x - cameraX);
    const w = goblinCell.w * characterScale;
    const h = goblinCell.h * characterScale;
    const y = Math.floor(enemy.y) - goblinCell.feet * characterScale;
    const frame = goblinFrame(enemy.motion, enemy.motionFrame);
    const sx = (frame % 4) * goblinCell.w;
    const sy = Math.floor(frame / 4) * goblinCell.h;
    ctx.save();
    ctx.translate(x, 0);
    if (enemy.facing < 0) ctx.scale(-1, 1);
    const sheet = enemy.elite ? tintedEliteSheet() : enemy.kind === 'slinger' ? tintedSlingerSheet() : sheets.goblin;
    ctx.drawImage(sheet, sx, sy, goblinCell.w, goblinCell.h, -w / 2, y, w, h);
    ctx.restore();
    if (enemy.health < enemy.maxHealth) {
      const barWidth = 12 * characterScale;
      ctx.fillStyle = '#2a1418';
      ctx.fillRect(x - barWidth / 2, y - 3, barWidth, 2);
      ctx.fillStyle = enemy.hurtTicks > 5 ? '#ffffff' : enemy.elite ? '#cc4a9a' : '#d84a38';
      ctx.fillRect(x - barWidth / 2, y - 3, Math.max(1, Math.ceil(barWidth * (enemy.health / enemy.maxHealth))), 2);
    }
  }
}

/** rock-wall water springs: a damp blue stain hugging neighbouring rock cells, a dark fissure lip, and a swelling water bead */
function drawSprings(ctx: CanvasRenderingContext2D, game: GameState, cameraX: number): void {
  if (!game.springs || game.springs.length === 0) return;
  for (const spring of game.springs) {
    if (!isTerrain(game.world[spring.y]?.[spring.x] ?? 'empty')) continue;
    const sx = Math.floor(spring.x - cameraX);
    const sy = Math.floor(spring.y);
    if (sx < -6 || sx > ctx.canvas.width + 6) continue;
    const active = spring.remaining > 0;
    // damp stain only on actual neighbouring terrain cells so it never bleeds into empty air
    ctx.fillStyle = active ? 'rgba(28, 76, 132, 0.65)' : 'rgba(20, 48, 82, 0.32)';
    for (let dy = -2; dy <= 2; dy++) {
      const row = game.world[spring.y + dy];
      if (!row) continue;
      for (let dx = -2; dx <= 2; dx++) {
        if (Math.abs(dx) + Math.abs(dy) > 3) continue;
        if (isTerrain(row[spring.x + dx] ?? 'empty')) ctx.fillRect(sx + dx, sy + dy, 1, 1);
      }
    }
    // fissure mouth between host rock (sx, sy) and outlet (ox, oy)
    const ox = Math.floor(spring.outX - cameraX);
    const oy = Math.floor(spring.outY);
    ctx.fillStyle = '#091524';
    ctx.fillRect(sx, sy, 1, 1);
    if (!active) continue;
    ctx.fillStyle = '#4e9fe6';
    if (isTerrain(game.world[spring.y - 1]?.[spring.x] ?? 'empty')) ctx.fillRect(sx, sy - 1, 1, 1);
    ctx.fillStyle = '#9cd8ff';
    ctx.fillRect(sx + Math.sign(ox - sx), sy + Math.sign(oy - sy), 1, 1);
    const phase = (game.tick + spring.x * 17 + spring.y * 7) % 48;
    if (phase < 32) {
      // swelling bead at the outlet lip
      ctx.fillStyle = '#5bb0f0';
      ctx.fillRect(ox, oy, 1, phase > 16 ? 2 : 1);
      if (phase > 10) {
        ctx.fillStyle = '#cbeeff';
        ctx.fillRect(ox, oy, 1, 1);
      }
    } else {
      const dropOffset = Math.min(3, Math.floor((phase - 32) / 4) + 1);
      if (game.world[spring.outY + dropOffset]?.[spring.outX] === 'empty') {
        ctx.fillStyle = '#8ad0ff';
        ctx.fillRect(ox, oy + dropOffset, 1, 1);
      }
    }
  }
}

/** gold nuggets: bright unlit gold so they read in the dark, with a soft additive glow and sparkle */
function drawNuggets(ctx: CanvasRenderingContext2D, game: GameState, cameraX: number): void {
  for (const nugget of game.nuggets) {
    const x = Math.floor(nugget.x - cameraX);
    const y = Math.floor(nugget.y);
    const bob = Math.round(Math.sin((game.tick + nugget.age) * 0.15));
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.35 + 0.1 * Math.sin(game.tick * 0.2 + nugget.x);
    ctx.drawImage(glowSprite, x - 14, y - 14 + bob, 28, 28);
    ctx.restore();
    ctx.fillStyle = '#8a5f14';
    ctx.fillRect(x - 4, y - 2 + bob, 8, 5);
    ctx.fillStyle = '#e8b93a';
    ctx.fillRect(x - 4, y - 4 + bob, 8, 4);
    ctx.fillStyle = '#ffd84a';
    ctx.fillRect(x - 2, y - 5 + bob, 4, 2);
    ctx.fillStyle = '#fff3c8';
    ctx.fillRect(x - 3, y - 4 + bob, 2, 1);
    if ((game.tick + Math.floor(nugget.x)) % 40 < 3) ctx.fillRect(x + 3, y - 8 + bob, 1, 3);
  }
}

export function merchantFrame(tick: number): number {
  // merchant.png: 0-3 gentle breathing/lantern-sway idle loop
  return Math.floor(Math.max(0, tick) / merchantCell.ticksPerFrame) % merchantCell.frames;
}

function drawMerchant(ctx: CanvasRenderingContext2D, game: GameState, cameraX: number): void {
  const x = Math.floor(game.merchant.x - cameraX);
  const w = merchantCell.w * characterScale;
  const h = merchantCell.h * characterScale;
  const y = Math.floor(game.merchant.y) - merchantCell.feet * characterScale;
  if (ready(sheets.merchant)) {
    const frame = merchantFrame(game.tick);
    const sx = (frame % merchantCell.frames) * merchantCell.w;
    ctx.save();
    ctx.translate(x, 0);
    if (game.merchant.facing < 0) ctx.scale(-1, 1);
    ctx.drawImage(sheets.merchant, sx, 0, merchantCell.w, merchantCell.h, -w / 2, y, w, h);
    ctx.restore();
  }
  // a little pile of gold at his feet and a name label, so he reads as a shop, not an enemy
  ctx.fillStyle = '#e8b93a';
  ctx.fillRect(x + 10, Math.floor(game.merchant.y) - 3, 7, 3);
  ctx.fillStyle = '#ffd84a';
  ctx.fillRect(x + 12, Math.floor(game.merchant.y) - 5, 4, 2);
  ctx.font = 'bold 11px monospace';
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(8, 9, 14, .75)';
  const label = nearMerchant(game) && !game.shop.open ? '商人（E: 取引）' : '商人';
  const labelWidth = ctx.measureText(label).width + 10;
  ctx.fillRect(x - labelWidth / 2, y - 18, labelWidth, 15);
  ctx.fillStyle = '#ffd84a';
  ctx.fillText(label, x, y - 6);
  ctx.textAlign = 'left';
}

function activeFirearm(game: GameState): 'shotgun' | 'gun' | null {
  const id = game.slots[game.activeSlot];
  return id === 'shotgun' || id === 'gun' ? id : null;
}

function playerDisplayFacing(game: GameState, aim?: { x: number; y: number }): -1 | 1 {
  if (activeFirearm(game) && aim && Math.abs(aim.x - game.player.x) > 0.5) {
    return aim.x < game.player.x ? -1 : 1;
  }
  return game.player.facing;
}

function gunRecoilPx(game: GameState, weapon: 'shotgun' | 'gun'): number {
  if (game.cooldown <= 0) return 0;
  if (weapon === 'shotgun') {
    if (game.player.slowTicks <= 0) return 0;
    const stats = shotgunStats(game.shotgun);
    const full = game.burst ? stats.burstInterval : stats.cooldown;
    const elapsed = Math.max(0, full - game.cooldown);
    return elapsed < gunOverlay.recoilTicks
      ? gunOverlay.recoilShotgunPx * (1 - elapsed / gunOverlay.recoilTicks)
      : 0;
  }
  const elapsed = Math.max(0, weapons.gun.cooldown - game.cooldown);
  return elapsed < gunOverlay.recoilTicks
    ? gunOverlay.recoilGunPx * (1 - elapsed / gunOverlay.recoilTicks)
    : 0;
}

function drawPlayer(ctx: CanvasRenderingContext2D, game: GameState, cameraX: number, aim?: { x: number; y: number }): void {
  if (!ready(sheets.player)) return;
  const x = Math.floor(game.player.x - cameraX);
  const w = playerCell.w * characterScale;
  const h = playerCell.h * characterScale;
  const y = Math.floor(game.player.y) - playerCell.feet * characterScale;
  const frame = playerFrame(game.player.motion, game.player.motionFrame);
  const sx = (frame % 4) * playerCell.w;
  const sy = Math.floor(frame / 4) * playerCell.h;
  const facing = playerDisplayFacing(game, aim);
  ctx.save();
  // damage blink: fade the sprite in and out while blinkTicks runs (phase from animationTick so continuous fire damage keeps blinking)
  if (game.player.blinkTicks > 0 && Math.floor(game.player.animationTick / damageBlink.intervalTicks) % 2 === 1) ctx.globalAlpha = 0.2;
  ctx.translate(x, 0);
  if (facing < 0) ctx.scale(-1, 1);
  ctx.drawImage(sheets.player, sx, sy, playerCell.w, playerCell.h, -w / 2, y, w, h);
  ctx.restore();
}

function drawGunOverlay(ctx: CanvasRenderingContext2D, game: GameState, cameraX: number, aim?: { x: number; y: number }): void {
  const weapon = activeFirearm(game);
  if (!weapon || !ready(sheets.shotgun)) return;
  const facing = playerDisplayFacing(game, aim);
  const pivotWorldX = game.player.x;
  const pivotWorldY = game.player.y - gunOverlay.chestHeight;
  const angle = aim
    ? Math.atan2(aim.y - pivotWorldY, aim.x - pivotWorldX)
    : (facing < 0 ? Math.PI : 0);
  const recoil = gunRecoilPx(game, weapon);
  const sx = Math.floor(pivotWorldX - cameraX - Math.cos(angle) * recoil);
  const sy = Math.floor(pivotWorldY - Math.sin(angle) * recoil);
  const scale = gunOverlay.scale;
  ctx.save();
  if (game.player.blinkTicks > 0 && Math.floor(game.player.animationTick / damageBlink.intervalTicks) % 2 === 1) ctx.globalAlpha = 0.2;
  ctx.translate(sx, sy);
  ctx.rotate(angle);
  if (facing < 0) ctx.scale(1, -1);
  ctx.drawImage(
    sheets.shotgun,
    0, 0, gunOverlay.w, gunOverlay.h,
    -gunOverlay.originX * scale, -gunOverlay.originY * scale,
    gunOverlay.w * scale, gunOverlay.h * scale,
  );
  ctx.restore();
}

/** world_effects.png cell for an effect at its current age (0 dig dirt, 1 dig sand, 2 dig rock, 3-6 explosion, 11 pickup, 12 hit) */
function effectFrame(effect: Effect): number {
  if (effect.kind === 'explode') return 3 + Math.min(3, Math.floor(effect.age / (effectTicks.explode / 4)));
  if (effect.kind === 'dig') return effect.material === 'stone' || effect.material === 'moss' ? 2 : effect.material === 'ore' || effect.material === 'sand' ? 1 : 0;
  return effect.kind === 'pickup' ? 11 : 12;
}

function drawEffectCell(ctx: CanvasRenderingContext2D, frame: number, x: number, y: number): void {
  ctx.drawImage(sheets.effects, (frame % 4) * effectCell, Math.floor(frame / 4) * effectCell, effectCell, effectCell, x, y, effectCell, effectCell);
}

function drawEffects(ctx: CanvasRenderingContext2D, game: GameState, cameraX: number): void {
  if (!ready(sheets.effects)) return;
  for (const effect of game.effects) {
    if (effect.kind === 'flash') continue;
    const t = effect.age / effectTicks[effect.kind];
    const rise = effect.kind === 'pickup' ? Math.floor(effect.age * 0.5) : effect.kind === 'dig' ? Math.floor(effect.age * 0.3) : 0;
    ctx.globalAlpha = effect.kind === 'explode' ? 1 : 1 - t * t;
    drawEffectCell(ctx, effectFrame(effect), effect.x - cameraX - 8, effect.y - 8 - rise);
  }
  ctx.globalAlpha = 1;
}

/** stone_projectile.png frames 0/1 alternate (spin); gun_projectile.png frame 0 is turned along the flight; bombs use the small explosion frame */
function drawProjectiles(ctx: CanvasRenderingContext2D, shots: Projectile[], cameraX: number): void {
  for (const shot of shots) {
    const x = Math.floor(shot.x - cameraX);
    const y = Math.floor(shot.y);
    if (shot.weapon === 'shotgun') {
      // a bright streak along the flight, hotter when incendiary
      ctx.strokeStyle = shot.incendiary ? '#ff9a3a' : '#ffd84a';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x - shot.vx * 0.7, y - shot.vy * 0.7);
      ctx.lineTo(x, y);
      ctx.stroke();
      ctx.fillStyle = '#fff3c8';
      ctx.fillRect(x, y, 1, 1);
    } else if (shot.weapon === 'gun' && ready(sheets.bullet)) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.atan2(shot.vy, shot.vx));
      ctx.drawImage(sheets.bullet, 0, 0, shotCell, shotCell, -6, -4, shotCell, shotCell);
      ctx.restore();
    } else if (shot.weapon === 'sling' && ready(sheets.stone)) {
      ctx.drawImage(sheets.stone, (Math.floor(shot.age / 4) % 2) * shotCell, 0, shotCell, shotCell, x - 4, y - 4, shotCell, shotCell);
    } else {
      ctx.fillStyle = '#2a2420';
      ctx.fillRect(x - 2, y - 2, 4, 4);
      ctx.fillStyle = (shot.age >> 2) % 2 ? '#ffd84a' : '#ff8a2a';
      ctx.fillRect(x + 1, y - 3, 1, 1); // fuse spark
    }
  }
}

function drawParticles(ctx: CanvasRenderingContext2D, particles: Particle[], cameraX: number): void {
  particles.forEach((particle, index) => {
    const x = Math.floor(particle.x - cameraX);
    const y = Math.floor(particle.y);
    if (particle.kind === 'ember') {
      const fade = Math.min(1, particle.life / 30);
      ctx.globalAlpha = 0.25 * fade;
      ctx.fillStyle = particle.color;
      ctx.fillRect(x - 1, y - 1, 3, 3);
      ctx.globalAlpha = fade;
      ctx.fillRect(x, y, 1, 1);
      ctx.globalAlpha = 1;
      return;
    }
    if (particle.kind === 'spark' || !ready(sheets.debris)) {
      ctx.globalAlpha = 0.3;
      ctx.fillStyle = particle.color;
      ctx.fillRect(x - 1, y - 1, 3, 3);
      ctx.globalAlpha = 1;
      ctx.fillRect(x, y, 1, 1);
      return;
    }
    // terrain_debris.png rows: 0 dirt, 1 sand, 2 rock, 3 moss rock
    const row = particle.kind === 'rock' ? 2 : particle.kind === 'ore' ? 1 : 0;
    ctx.drawImage(sheets.debris, (index % 8) * debrisCell, row * debrisCell, debrisCell, debrisCell, x - 4, y - 4, debrisCell, debrisCell);
  });
}

/** tiny pixel icons for the slot bar (pickaxe and hammer have no sprite of their own) */
function drawWeaponIcon(ctx: CanvasRenderingContext2D, id: WeaponId, x: number, y: number): void {
  const px = (color: string, cells: Array<[number, number, number?, number?]>): void => {
    ctx.fillStyle = color;
    for (const [cx, cy, w = 1, h = 1] of cells) ctx.fillRect(x + cx, y + cy, w, h);
  };
  if (id === 'pickaxe') { px('#8a5a32', [[7, 4, 1, 10]]); px('#a9aeb8', [[3, 3, 9, 1], [2, 4], [12, 4]]); }
  else if (id === 'hammer') { px('#8a5a32', [[7, 6, 1, 8]]); px('#a9aeb8', [[4, 3, 7, 3]]); px('#d6dae2', [[4, 3, 7, 1]]); }
  else if (id === 'bomb') { px('#2a2420', [[5, 6, 6, 6], [6, 5, 4, 8], [4, 7, 8, 4]]); px('#ffd84a', [[10, 3]]); px('#8a7a50', [[9, 4]]); }
  else if (id === 'gun' && ready(sheets.bullet)) { px('#5a5f6a', [[3, 6, 9, 3], [4, 9, 3, 4]]); px('#ffd84a', [[13, 7]]); }
  else if (id === 'shotgun') { px('#8a5a32', [[1, 8, 4, 3], [4, 9, 3, 2]]); px('#5a5f6a', [[5, 6, 10, 2]]); px('#a9aeb8', [[5, 6, 10, 1]]); px('#ffd84a', [[15, 6]]); }
  else if (id === 'sling' && ready(sheets.stone)) ctx.drawImage(sheets.stone, 0, 0, shotCell, shotCell, x + 4, y + 4, shotCell, shotCell);
  else if (id === 'water') { px('#3a78c8', [[6, 6, 4, 6], [5, 8, 6, 3], [7, 4, 2, 2]]); px('#a6dcff', [[6, 7]]); }
  else if (id === 'sand') { px('#a8823e', [[3, 10, 10, 3], [5, 8, 6, 2], [7, 6, 2, 2]]); px('#d4b272', [[7, 6], [5, 8]]); }
  else if (id === 'gas') { px('#7a8c3a', [[4, 7, 8, 4], [5, 5, 4, 2], [9, 6, 2, 1]]); px('#a8b85a', [[5, 5, 2, 1]]); }
  else if (id === 'fire') { px('#e0431f', [[5, 7, 6, 6], [6, 5, 3, 2]]); px('#ff8a2a', [[6, 8, 4, 4], [8, 4]]); px('#ffd34d', [[7, 9, 2, 3]]); }
}

/** HP meter: red bar over a dark track, white flash while hurt, numbers to the right */
function drawHealth(ctx: CanvasRenderingContext2D, game: GameState, x: number, y: number): void {
  const width = 200;
  const height = 10;
  const share = game.player.health / game.player.maxHealth;
  ctx.fillStyle = '#2a1418';
  ctx.fillRect(x, y, width, height);
  ctx.fillStyle = game.player.hurtTicks > 6 ? '#ffffff' : share > 0.3 ? '#c8402e' : '#ff7a3a';
  ctx.fillRect(x, y, Math.ceil(width * share), height);
  ctx.fillStyle = 'rgba(255, 255, 255, .25)';
  ctx.fillRect(x, y, Math.ceil(width * share), 2);
  ctx.strokeStyle = '#5a3a40';
  ctx.strokeRect(x - 0.5, y - 0.5, width + 1, height + 1);
  ctx.fillStyle = '#f6dfb1';
  ctx.font = 'bold 11px monospace';
  ctx.fillText(`HP ${Math.ceil(game.player.health)}/${game.player.maxHealth}`, x + width + 8, y + 9);
}

function drawSlots(ctx: CanvasRenderingContext2D, game: GameState): void {
  const size = 18;
  const gap = 2;
  const total = game.slots.length * (size + gap) - gap;
  const left = Math.floor((ctx.canvas.width - total) / 2);
  const top = ctx.canvas.height - size - 6;
  game.slots.forEach((id, index) => {
    const x = left + index * (size + gap);
    const active = index === game.activeSlot;
    ctx.fillStyle = active ? 'rgba(60, 48, 30, .9)' : 'rgba(12, 11, 18, .8)';
    ctx.fillRect(x, top, size, size);
    ctx.strokeStyle = active ? '#ffd84a' : '#3c3546';
    ctx.strokeRect(x + 0.5, top + 0.5, size - 1, size - 1);
    if (id) drawWeaponIcon(ctx, id, x + 1, top + 1);
    ctx.fillStyle = active ? '#ffd84a' : '#8a8090';
    ctx.font = '7px monospace';
    ctx.fillText(String(index + 1), x + 2, top + 7);
  });
  if (game.cooldown > 0) {
    const id = game.slots[game.activeSlot];
    const full = id === 'shotgun' ? shotgunStats(game.shotgun).cooldown : id ? weapons[id].cooldown : 1;
    ctx.fillStyle = '#ffd84a';
    ctx.fillRect(left + game.activeSlot * (size + gap), top + size + 1, Math.ceil((size * game.cooldown) / full), 1);
  }
}

export function render(ctx: CanvasRenderingContext2D, game: GameState, aim?: { x: number; y: number }): void {
  const width = ctx.canvas.width;
  const height = ctx.canvas.height;
  const cameraX = cameraOffset(game, width);
  const image = ctx.createImageData(width, height);
  drawTerrain(image, game, cameraX);
  ctx.putImageData(image, 0, 0);
  ctx.imageSmoothingEnabled = false;
  drawGlow(ctx, game, cameraX);
  drawSprings(ctx, game, cameraX);
  drawNuggets(ctx, game, cameraX);
  drawMerchant(ctx, game, cameraX);
  drawEnemies(ctx, game, cameraX);
  drawPlayer(ctx, game, cameraX, aim);
  drawGunOverlay(ctx, game, cameraX, aim);
  drawProjectiles(ctx, game.projectiles, cameraX);
  drawParticles(ctx, game.particles, cameraX);
  drawEffects(ctx, game, cameraX);
  if (aim && ready(sheets.effects)) {
    ctx.globalAlpha = inReach(game, aim) ? 1 : 0.35; // dim when the melee weapon cannot reach
    drawEffectCell(ctx, 10, aim.x - cameraX - 7, aim.y - 8);
    ctx.globalAlpha = 1;
  }
  const id = game.slots[game.activeSlot];
  ctx.fillStyle = 'rgba(8, 9, 14, .82)'; ctx.fillRect(8, 8, 300, 70);
  drawHealth(ctx, game, 16, 16);
  ctx.fillStyle = '#f6dfb1'; ctx.font = 'bold 13px monospace';
  ctx.fillText(`WOOD ${game.inventory.wood}  ORE ${game.inventory.ore}  ALE ${game.inventory.ale}`, 16, 50);
  ctx.fillStyle = '#ffd84a';
  ctx.fillText(`GOLD ${game.gold}`, 216, 50);
  ctx.fillStyle = '#d8ad61'; ctx.fillText(`武器 ${game.activeSlot + 1}: ${id ? weapons[id].name : '(空き)'}`, 16, 70);
  drawSlots(ctx, game);
  ctx.fillStyle = '#ffffff'; ctx.font = '12px monospace'; ctx.fillText(game.message, 12, height - 32);
}
