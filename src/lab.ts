import type { Cell, LabSettings } from './model';
import { playerBody } from './model';

/** how hard a material is to break; weapons break cells up to their power */
export const hardness: Record<Cell, number> = { empty: 0, dirt: 1, sand: 1, wood: 1, ore: 2, stone: 3, moss: 3, water: 0, gas: 0, fire: 0 };

export const defaultLab: LabSettings = { seed: 1, density: 0.5 };

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** smooth value noise (several octaves, 0-1) sampled on the whole width x height */
function fractalNoise(width: number, height: number, random: () => number, cell: number, octaves: number): Float32Array {
  const out = new Float32Array(width * height);
  let amplitude = 1;
  let total = 0;
  for (let o = 0; o < octaves; o++, cell = Math.max(2, cell / 2), amplitude *= 0.5) {
    const gw = Math.ceil(width / cell) + 2;
    const gh = Math.ceil(height / cell) + 2;
    const grid = Float32Array.from({ length: gw * gh }, random);
    for (let y = 0; y < height; y++) {
      const fy = y / cell;
      const y0 = Math.floor(fy);
      const ty = (fy - y0) * (fy - y0) * (3 - 2 * (fy - y0));
      for (let x = 0; x < width; x++) {
        const fx = x / cell;
        const x0 = Math.floor(fx);
        const tx = (fx - x0) * (fx - x0) * (3 - 2 * (fx - x0));
        const a = grid[y0 * gw + x0] + (grid[y0 * gw + x0 + 1] - grid[y0 * gw + x0]) * tx;
        const b = grid[(y0 + 1) * gw + x0] + (grid[(y0 + 1) * gw + x0 + 1] - grid[(y0 + 1) * gw + x0]) * tx;
        out[y * width + x] += (a + (b - a) * ty) * amplitude;
      }
    }
    total += amplitude;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

function isBorder(world: Cell[][], x: number, y: number): boolean {
  return x === 0 || y === 0 || x === world[0].length - 1 || y === world.length - 1;
}

/** where the player starts: left side, a little above the floor */
export function spawnPoint(world: Cell[][]): { x: number; y: number } {
  const height = world.length;
  return { x: Math.min(world[0].length - 2, Math.max(Math.min(playerBody.halfWidth + 1, world[0].length - 2), Math.floor(world[0].length * 0.06))), y: Math.max(1, height - Math.max(2, Math.floor(height * 0.08))) };
}

/** fill the lab with caves: density sets the share of solid cells; depth turns dirt into stone,
 * with sand pockets, moss patches, ore veins and roots. The spawn pocket is kept open with a ledge under it. */
export function generateTerrain(world: Cell[][], settings: LabSettings): void {
  const height = world.length;
  const width = world[0].length;
  const random = mulberry32(settings.seed * 7919 + 17);
  const cave = fractalNoise(width, height, random, 64, 4);
  const layer = fractalNoise(width, height, random, 48, 3);
  const pocket = fractalNoise(width, height, random, 24, 2);
  const vein = fractalNoise(width, height, random, 10, 2);
  const sorted = Float32Array.from(cave).sort();
  const threshold = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * Math.min(1, Math.max(0, settings.density))))];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (isBorder(world, x, y)) { world[y][x] = 'stone'; continue; }
      if (cave[i] >= threshold) { world[y][x] = 'empty'; continue; }
      const depth = y / height;
      let cell: Cell = layer[i] + depth * 0.6 > 0.82 ? 'stone' : 'dirt';
      if (cell === 'dirt' && pocket[i] > 0.66) cell = 'sand';
      if (cell === 'stone' && pocket[i] < 0.3) cell = 'moss';
      if (vein[i] > 0.78) cell = 'ore';
      world[y][x] = cell;
    }
  }
  // roots: short strands hanging from dirt ceilings
  for (let n = 0; n < (width * height) / 4000; n++) {
    const x = 1 + Math.floor(random() * (width - 2));
    const y = 1 + Math.floor(random() * (height - 2));
    if (world[y][x] !== 'dirt') continue;
    for (let k = 0; k < 6 && y + k < height - 1 && world[y + k][x] === 'dirt'; k++) world[y + k][x] = 'wood';
  }
  carveSpawn(world);
}

function carveSpawn(world: Cell[][]): void {
  const { x, y } = spawnPoint(world);
  const rx = Math.max(playerBody.halfWidth + 1, Math.floor(world[0].length * 0.05));
  const ry = Math.max(Math.ceil(playerBody.height / 2), Math.floor(world.length * 0.06));
  for (let yy = y - 2 * ry; yy <= y; yy++) for (let xx = x - rx; xx <= x + rx; xx++) if (inside(world, xx, yy)) world[yy][xx] = 'empty';
  for (let yy = y + 1; yy <= y + 3; yy++) for (let xx = x - rx; xx <= x + rx; xx++) if (inside(world, xx, yy)) world[yy][xx] = 'dirt';
}

function inside(world: Cell[][], x: number, y: number): boolean {
  return y > 0 && y < world.length - 1 && x > 0 && x < world[0].length - 1;
}

/** empty the lab; keepFloor leaves a dirt floor along the bottom */
export function clearTerrain(world: Cell[][], keepFloor: boolean): void {
  const floor = world.length - 1 - Math.max(1, Math.floor(world.length * 0.04));
  for (let y = 0; y < world.length; y++) {
    for (let x = 0; x < world[0].length; x++) {
      world[y][x] = isBorder(world, x, y) ? 'stone' : keepFloor && y >= floor ? 'dirt' : 'empty';
    }
  }
}

/** brush: set every cell within radius of (cx, cy) to cell (the border stays) */
export function paint(world: Cell[][], cx: number, cy: number, radius: number, cell: Cell): void {
  const r = Math.max(0, radius);
  for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
    for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
      if (inside(world, x, y) && (x - cx) ** 2 + (y - cy) ** 2 <= r * r + 0.5) world[y][x] = cell;
    }
  }
}
