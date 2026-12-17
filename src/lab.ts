import { isTerrain, waterSpringSpec } from './fluids';
import type { Cell, LabSettings, WaterSpring } from './model';
import { playerBody } from './model';

/** how hard a material is to break; weapons break cells up to their power */
export const hardness: Record<Cell, number> = { empty: 0, dirt: 1, sand: 1, wood: 1, ore: 2, stone: 3, moss: 3, water: 0, gas: 0, fire: 0, smoke: 0 };

/** provisional tuning for natural deep-cave gas pockets placed during terrain generation */
export const gasPocketSpec = {
  count: 4, // target number of gas pockets per generated cave
  attempts: 160, // candidate deep-cave probes
  climbSteps: 24, // ceiling-follow steps so pockets settle at local dome apexes
  rxMin: 8,
  rxMax: 13,
  ryMin: 5,
  ryMax: 8,
  minCells: 18, // minimum connected empty cells required to form a pocket
  minDepth: 0.52, // minimum y / height ratio (strictly lower half of the lab)
  minSpawnDistance: 170, // keep clear of spawn pocket and nearby merchant
  minGap: 90, // minimum distance between pocket centres
} as const;

/** provisional tuning for natural deep-cave water pools settled in sealed floor basins */
export const waterPoolSpec = {
  count: 3, // target number of water pools per generated cave
  attempts: 220, // candidate deep-cave probes
  descendSteps: 28, // floor-follow steps so pools settle at local basin bottoms
  maxWidth: 48, // maximum horizontal span of a single basin row
  minDepthRows: 2, // minimum vertical water rows in a basin
  maxDepthRows: 7, // maximum target vertical water rows in a basin
  minCells: 18, // minimum water cells required to keep a pool
  maxCells: 180, // cap per pool so caves get ponds rather than flooded halls
  minDepth: 0.54, // minimum y / height ratio (strictly lower half of the lab)
  minSpawnDistance: 180, // keep clear of player spawn pocket
  minMerchantDistance: 150, // keep clear of merchant offset zone (spawn.x + 40)
  minSpawnXOffset: 120, // exclude vertical columns above spawn and merchant on full-size labs
  minGap: 95, // minimum distance between pool centres
} as const;

/** provisional tuning for placing deep-cave rock-wall water springs */
export const waterSpringPlaceSpec = {
  count: 3, // target number of rock-wall springs per generated cave
  attempts: 320, // candidate rock-wall probes
  minDrop: 4, // minimum vertical empty cells directly below the spring outlet
  maxTraceDepth: 120, // outlet must sit above a floor or pool within this vertical distance
  minDepth: 0.52, // minimum y / height ratio (strictly lower half of the lab)
  minSpawnDistance: 180,
  minMerchantDistance: 150,
  minSpawnXOffset: 120,
  minGap: 110, // minimum distance between springs
} as const;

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
export function generateTerrain(world: Cell[][], settings: LabSettings, springs: WaterSpring[] = []): WaterSpring[] {
  springs.length = 0;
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
  placeGasPockets(world, random);
  placeWaterPools(world, random);
  placeWaterSprings(world, random, springs);
  return springs;
}

/** place small pockets of flammable gas under deep cave ceilings, well away from spawn and the merchant */
function placeGasPockets(world: Cell[][], random: () => number): void {
  const height = world.length;
  const width = world[0].length;
  if (width < 120 || height < 80) return;
  const spawn = spawnPoint(world);
  const minY = Math.max(2, Math.floor(height * gasPocketSpec.minDepth));
  const minSpawnDist = Math.min(gasPocketSpec.minSpawnDistance, Math.floor(Math.hypot(width, height) * 0.25));
  const minGap = Math.min(gasPocketSpec.minGap, Math.floor(width * 0.12));
  const centres: Array<{ x: number; y: number }> = [];

  for (let attempt = 0; attempt < gasPocketSpec.attempts && centres.length < gasPocketSpec.count; attempt++) {
    let x = 2 + Math.floor(random() * (width - 4));
    let y = minY + Math.floor(random() * (height - 2 - minY));
    if (world[y][x] !== 'empty') continue;
    while (y > 1 && world[y - 1][x] === 'empty') y--;
    for (let step = 0; step < gasPocketSpec.climbSteps; step++) {
      const leftUp = x > 2 && world[y - 1][x - 1] === 'empty';
      const rightUp = x < width - 3 && world[y - 1][x + 1] === 'empty';
      if (!leftUp && !rightUp) break;
      x += leftUp && rightUp ? (random() < 0.5 ? -1 : 1) : leftUp ? -1 : 1;
      while (y > 1 && world[y - 1][x] === 'empty') y--;
    }
    if (y < minY || world[y - 1][x] === 'empty') continue;
    if (Math.hypot(x - spawn.x, y - spawn.y) < minSpawnDist) continue;
    if (centres.some((c) => Math.hypot(x - c.x, y - c.y) < minGap)) continue;

    const rx = gasPocketSpec.rxMin + Math.floor(random() * (gasPocketSpec.rxMax - gasPocketSpec.rxMin + 1));
    const ry = gasPocketSpec.ryMin + Math.floor(random() * (gasPocketSpec.ryMax - gasPocketSpec.ryMin + 1));
    const queue: Array<[number, number]> = [[x, y]];
    const seen = new Set<number>([y * width + x]);
    for (let head = 0; head < queue.length; head++) {
      const [cx, cy] = queue[head];
      for (const [nx, ny] of [[cx - 1, cy], [cx + 1, cy], [cx, cy + 1], [cx, cy - 1]] as const) {
        if (!inside(world, nx, ny) || ny < minY || ny < y - 1) continue;
        const key = ny * width + nx;
        if (seen.has(key) || world[ny][nx] !== 'empty') continue;
        if (((nx - x) / rx) ** 2 + ((ny - y) / ry) ** 2 > 1) continue;
        if (Math.hypot(nx - spawn.x, ny - spawn.y) < minSpawnDist) continue;
        seen.add(key);
        queue.push([nx, ny]);
      }
    }
    if (queue.length < gasPocketSpec.minCells) continue;
    if (queue.some(([gx, gy]) =>
      world[gy - 1][gx] === 'fire' || world[gy + 1][gx] === 'fire' ||
      world[gy][gx - 1] === 'fire' || world[gy][gx + 1] === 'fire')) continue;
    for (const [gx, gy] of queue) world[gy][gx] = 'gas';
    centres.push({ x, y });
  }
}

/** fill sealed floor basins in the deep half of the cave with calm underground water pools */
function placeWaterPools(world: Cell[][], random: () => number): void {
  const height = world.length;
  const width = world[0].length;
  if (width < 120 || height < 80) return;
  const spawn = spawnPoint(world);
  const merchantAnchorX = Math.min(width - 2, spawn.x + 40);
  const minY = Math.max(2, Math.floor(height * waterPoolSpec.minDepth));
  const minSpawnDist = Math.min(waterPoolSpec.minSpawnDistance, Math.floor(Math.hypot(width, height) * 0.25));
  const minMerchantDist = Math.min(waterPoolSpec.minMerchantDistance, Math.floor(Math.hypot(width, height) * 0.22));
  const minX = width >= 300 ? Math.min(width - 20, spawn.x + waterPoolSpec.minSpawnXOffset) : 2;
  const minGap = Math.min(waterPoolSpec.minGap, Math.floor(width * 0.15));
  const centres: Array<{ x: number; y: number }> = [];

  const safeCell = (tx: number, ty: number): boolean =>
    inside(world, tx, ty) &&
    ty >= minY &&
    tx >= minX &&
    Math.hypot(tx - spawn.x, ty - spawn.y) >= minSpawnDist &&
    Math.hypot(tx - merchantAnchorX, ty - spawn.y) >= minMerchantDist &&
    world[ty - 1][tx] !== 'fire' && world[ty + 1][tx] !== 'fire' &&
    world[ty][tx - 1] !== 'fire' && world[ty][tx + 1] !== 'fire';

  for (let attempt = 0; attempt < waterPoolSpec.attempts && centres.length < waterPoolSpec.count; attempt++) {
    let x = minX + Math.floor(random() * Math.max(1, width - 2 - minX));
    let y = minY + Math.floor(random() * Math.max(1, height - 2 - minY));
    if (world[y]?.[x] !== 'empty') continue;
    while (y < height - 2 && world[y + 1][x] === 'empty') y++;
    for (let step = 0; step < waterPoolSpec.descendSteps; step++) {
      const leftDown = x > minX && world[y + 1][x - 1] === 'empty';
      const rightDown = x < width - 3 && world[y + 1][x + 1] === 'empty';
      if (!leftDown && !rightDown) break;
      x += leftDown && rightDown ? (random() < 0.5 ? -1 : 1) : leftDown ? -1 : 1;
      while (y < height - 2 && world[y + 1][x] === 'empty') y++;
    }
    if (!safeCell(x, y) || !isTerrain(world[y + 1][x])) continue;
    if (centres.some((c) => Math.hypot(x - c.x, y - c.y) < minGap)) continue;

    const targetRows = waterPoolSpec.minDepthRows +
      Math.floor(random() * (waterPoolSpec.maxDepthRows - waterPoolSpec.minDepthRows + 1));
    const poolCells: Array<[number, number]> = [];
    const poolSet = new Set<number>();
    let prevRowXs: number[] = [];
    let filledRows = 0;

    for (let rowIdx = 0; rowIdx < targetRows; rowIdx++) {
      const ry = y - rowIdx;
      if (ry < minY) break;
      const seeds = rowIdx === 0 ? [x] : prevRowXs.filter((tx) => world[ry][tx] === 'empty');
      if (seeds.length === 0) break;
      const rowXs: number[] = [];
      const covered = new Set<number>();
      let rowSealed = true;

      for (const sx of seeds) {
        if (covered.has(sx)) continue;
        let lx = sx;
        while (lx > 1 && world[ry][lx - 1] === 'empty' && sx - (lx - 1) <= waterPoolSpec.maxWidth) lx--;
        let rx = sx;
        while (rx < width - 2 && world[ry][rx + 1] === 'empty' && (rx + 1) - lx + 1 <= waterPoolSpec.maxWidth) rx++;
        if (rx - lx + 1 > waterPoolSpec.maxWidth || !isTerrain(world[ry][lx - 1]) || !isTerrain(world[ry][rx + 1])) {
          rowSealed = false;
          break;
        }
        for (let tx = lx; tx <= rx; tx++) {
          if (!safeCell(tx, ry) || (!isTerrain(world[ry + 1][tx]) && !poolSet.has((ry + 1) * width + tx))) {
            rowSealed = false;
            break;
          }
          covered.add(tx);
          rowXs.push(tx);
        }
        if (!rowSealed) break;
      }

      if (!rowSealed || rowXs.length === 0 || poolCells.length + rowXs.length > waterPoolSpec.maxCells) break;
      for (const tx of rowXs) {
        poolCells.push([tx, ry]);
        poolSet.add(ry * width + tx);
      }
      prevRowXs = rowXs;
      filledRows++;
    }

    if (filledRows < waterPoolSpec.minDepthRows || poolCells.length < waterPoolSpec.minCells) continue;
    for (const [wx, wy] of poolCells) world[wy][wx] = 'water';
    centres.push({ x, y });
  }
}

/** place rare rock-wall water springs in the deep cave, well away from spawn and the merchant */
function placeWaterSprings(world: Cell[][], random: () => number, springs: WaterSpring[]): void {
  const height = world.length;
  const width = world[0].length;
  if (width < 120 || height < 80) return;
  const spawn = spawnPoint(world);
  const merchantAnchorX = Math.min(width - 2, spawn.x + 40);
  const minY = Math.max(2, Math.floor(height * waterSpringPlaceSpec.minDepth));
  const minSpawnDist = Math.min(waterSpringPlaceSpec.minSpawnDistance, Math.floor(Math.hypot(width, height) * 0.25));
  const minMerchantDist = Math.min(waterSpringPlaceSpec.minMerchantDistance, Math.floor(Math.hypot(width, height) * 0.22));
  const minX = width >= 300 ? Math.min(width - 20, spawn.x + waterSpringPlaceSpec.minSpawnXOffset) : 2;
  const minGap = Math.min(waterSpringPlaceSpec.minGap, Math.floor(width * 0.16));
  const dirs = [[0, 1], [-1, 0], [1, 0]] as const;

  const safePoint = (tx: number, ty: number): boolean =>
    inside(world, tx, ty) &&
    ty >= minY &&
    tx >= minX &&
    Math.hypot(tx - spawn.x, ty - spawn.y) >= minSpawnDist &&
    Math.hypot(tx - merchantAnchorX, ty - spawn.y) >= minMerchantDist;

  const maxY = height - 2 - waterSpringPlaceSpec.minDrop;
  if (maxY <= minY) return;

  for (let attempt = 0; attempt < waterSpringPlaceSpec.attempts && springs.length < waterSpringPlaceSpec.count; attempt++) {
    const x = minX + Math.floor(random() * Math.max(1, width - 3 - minX));
    const y = minY + Math.floor(random() * Math.max(1, maxY - minY));
    const host = world[y]?.[x];
    if ((host !== 'stone' && host !== 'moss') || !safePoint(x, y)) continue;
    if (springs.some((s) => Math.hypot(x - s.x, y - s.y) < minGap)) continue;

    const start = Math.floor(random() * dirs.length);
    for (let k = 0; k < dirs.length; k++) {
      const [dx, dy] = dirs[(start + k) % dirs.length];
      const outX = x + dx;
      const outY = y + dy;
      if (!safePoint(outX, outY) || world[outY][outX] !== 'empty') continue;
      if (!isTerrain(world[y - dy]?.[x - dx] ?? 'empty')) continue;
      let clearDrop = true;
      for (let d = 1; d <= waterSpringPlaceSpec.minDrop; d++) {
        const py = outY + d;
        if (!inside(world, outX, py) || world[py][outX] !== 'empty' ||
            world[py][outX - 1] === 'fire' || world[py][outX + 1] === 'fire') {
          clearDrop = false;
          break;
        }
      }
      if (!clearDrop) continue;
      let hasCatchBasin = false;
      const traceEnd = Math.min(height - 1, outY + waterSpringPlaceSpec.maxTraceDepth);
      for (let py = outY + waterSpringPlaceSpec.minDrop + 1; py <= traceEnd; py++) {
        const c = world[py][outX];
        if (c === 'fire') { hasCatchBasin = false; break; }
        if (isTerrain(c) || c === 'water') { hasCatchBasin = true; break; }
      }
      if (!hasCatchBasin) continue;
      springs.push({ x, y, outX, outY, remaining: waterSpringSpec.maxOutput });
      break;
    }
  }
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
export function clearTerrain(world: Cell[][], keepFloor: boolean, springs?: WaterSpring[]): void {
  if (springs) springs.length = 0;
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
