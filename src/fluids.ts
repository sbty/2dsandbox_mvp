import type { Cell, WaterSpring } from './model';

/** solid ground: what the player stands on and projectiles hit (air, water, gas, fire and smoke are not) */
export function isTerrain(cell: Cell): boolean {
  return cell !== 'empty' && cell !== 'water' && cell !== 'gas' && cell !== 'fire' && cell !== 'smoke';
}

export function isFluid(cell: Cell): boolean {
  return cell === 'water' || cell === 'gas' || cell === 'fire' || cell === 'smoke';
}

/** cells sand can fall into (and swap with) */
function sandCanEnter(cell: Cell): boolean {
  return cell === 'empty' || cell === 'water' || cell === 'gas' || cell === 'fire' || cell === 'smoke';
}

/** cells water can flow into (and swap with) */
function waterCanEnter(cell: Cell): boolean {
  return cell === 'empty' || cell === 'gas' || cell === 'smoke';
}

/** cells gas and flames can rise into (air or lingering smoke) */
function gasCanEnter(cell: Cell): boolean {
  return cell === 'empty' || cell === 'smoke';
}

export interface FluidEvents {
  /** spots where burning gas went off with a bang (at most a few per tick) */
  blasts: Array<{ x: number; y: number }>;
  /** a sample of this tick's fire cells, for ember particles (visual only) */
  fires: Array<{ x: number; y: number }>;
}

const flowReach = 6; // water looks and spreads up to this many cells sideways per tick
const burnOut = 0.12; // chance per tick a flame dies
const rootCatch = 0.03; // chance per tick a flame lights a neighbouring root
const blastChance = 0.01; // chance a cell of gas going up in flames also blasts
const maxBlasts = 3;
const maxFireSpots = 64; // cap on sampled fire cells reported per tick
const fireSpotChance = 0.3; // chance a fire cell is sampled into FluidEvents.fires

/** provisional tuning for post-fire smoke: rises slower than gas, pools under ceilings, and fades out */
export const smokeSpec = {
  spawnChance: 0.55, // chance a dying flame leaves a smoke cell behind
  riseChance: 0.45, // chance per tick smoke tries to rise (slower than gas)
  spreadChance: 0.4, // chance per tick smoke drifts sideways into empty air
  fadeChance: 0.006, // chance per tick smoke dissipates back to empty
} as const;

/** provisional tuning for rock-wall water springs: slow periodic seepage capped per spring */
export const waterSpringSpec = {
  intervalTicks: 75, // ticks between emission checks (~1.25s at 60fps)
  emitChance: 0.65, // chance to emit 1 water cell on a check (~1 cell every ~1.9s on average)
  maxOutput: 220, // total water cells one spring can ever emit before drying up
  phaseStride: 19, // tick offset per spring index so multiple springs drip out of phase
} as const;

let moved = new Uint32Array(0);

function swapCells(world: Cell[][], width: number, mark: number, x: number, y: number, nx: number, ny: number): void {
  const cell = world[y][x];
  world[y][x] = world[ny][nx];
  world[ny][nx] = cell;
  moved[ny * width + nx] = mark;
  moved[y * width + x] = mark;
}

/** one falling-sand step: sand falls and piles, water falls and levels out, gas rises and spreads under ceilings,
 * fire spreads through gas (and slowly through roots), rises a little, burns out (sometimes into smoke), and is put out by water.
 * Each cell moves at most once per tick; the scan direction alternates so nothing drifts to one side. */
export function stepFluids(world: Cell[][], tick: number, random: () => number = Math.random, springs?: WaterSpring[]): FluidEvents {
  const height = world.length;
  const width = world[0].length;
  const maxX = width - 1;
  const maxY = height - 1;
  if (moved.length !== width * height) moved = new Uint32Array(width * height);
  const mark = (tick % 0xfffffffe) + 1;
  const leftToRight = tick % 2 === 0;
  const events: FluidEvents = { blasts: [], fires: [] };

  // falling things, bottom row first
  for (let y = height - 2; y > 0; y--) {
    const row = world[y];
    const downRow = world[y + 1];
    const rowOffset = y * width;
    for (let i = 1; i < maxX; i++) {
      const x = leftToRight ? i : maxX - i;
      const cell = row[x];
      if ((cell !== 'sand' && cell !== 'water') || moved[rowOffset + x] === mark) continue;
      const canEnter = cell === 'sand' ? sandCanEnter : waterCanEnter;
      if (y + 1 < maxY && canEnter(downRow[x])) {
        const fall = y + 2 < maxY && canEnter(world[y + 2][x]) ? 2 : 1; // free fall: two cells per tick
        swapCells(world, width, mark, x, y, x, y + fall);
        continue;
      }
      if (y + 1 < maxY) {
        const leftDiag = x > 1 && canEnter(downRow[x - 1]);
        const rightDiag = x < maxX - 1 && canEnter(downRow[x + 1]);
        if (leftDiag || rightDiag) {
          const dx = leftDiag && rightDiag ? (random() < 0.5 ? -1 : 1) : leftDiag ? -1 : 1;
          swapCells(world, width, mark, x, y, x + dx, y + 1);
          continue;
        }
      }
      if (cell === 'water') {
        const leftOpen = x > 1 && waterCanEnter(row[x - 1]);
        const rightOpen = x < maxX - 1 && waterCanEnter(row[x + 1]);
        if (!leftOpen && !rightOpen) continue;
        const d = leftOpen && rightOpen ? (random() < 0.5 ? -1 : 1) : leftOpen ? -1 : 1;
        // look both ways; flow towards a drop (a free cell below) if there is one, else as far as it can
        let reachA = 0;
        let dropA = false;
        while (reachA < flowReach) {
          const tx = x + d * (reachA + 1);
          if (tx <= 0 || tx >= maxX || !waterCanEnter(row[tx])) break;
          reachA++;
          if (y + 1 < maxY && waterCanEnter(downRow[tx])) { dropA = true; break; }
        }
        let reachB = 0;
        let dropB = false;
        while (reachB < flowReach) {
          const tx = x - d * (reachB + 1);
          if (tx <= 0 || tx >= maxX || !waterCanEnter(row[tx])) break;
          reachB++;
          if (y + 1 < maxY && waterCanEnter(downRow[tx])) { dropB = true; break; }
        }
        const useA = dropA || (!dropB && reachA >= reachB);
        const dir = useA ? d : -d;
        const go = useA ? reachA : reachB;
        if (go > 0) swapCells(world, width, mark, x, y, x + dir * go, y);
      }
    }
  }

  // rising things, top row first
  for (let y = 1; y < maxY; y++) {
    const row = world[y];
    const rowOffset = y * width;
    for (let i = 1; i < maxX; i++) {
      const x = leftToRight ? i : maxX - i;
      const cell = row[x];
      if ((cell !== 'gas' && cell !== 'fire' && cell !== 'smoke') || moved[rowOffset + x] === mark) continue;
      if (cell === 'gas') {
        if (y > 1 && gasCanEnter(world[y - 1][x])) { swapCells(world, width, mark, x, y, x, y - 1); continue; }
        const d = random() < 0.5 ? -1 : 1;
        const xd = x + d;
        if (y > 1 && xd > 0 && xd < maxX && gasCanEnter(world[y - 1][xd])) { swapCells(world, width, mark, x, y, xd, y - 1); continue; }
        if (xd > 0 && xd < maxX && row[xd] === 'empty' && random() < 0.6) swapCells(world, width, mark, x, y, xd, y);
        continue;
      }
      if (cell === 'smoke') {
        if (random() < smokeSpec.fadeChance) { row[x] = 'empty'; continue; }
        const d = random() < 0.5 ? -1 : 1;
        const xd = x + d;
        if (random() < smokeSpec.riseChance && y > 1) {
          if (world[y - 1][x] === 'empty') { swapCells(world, width, mark, x, y, x, y - 1); continue; }
          if (xd > 0 && xd < maxX && world[y - 1][xd] === 'empty') { swapCells(world, width, mark, x, y, xd, y - 1); continue; }
        }
        if (xd > 0 && xd < maxX && row[xd] === 'empty' && random() < smokeSpec.spreadChance) swapCells(world, width, mark, x, y, xd, y);
        continue;
      }
      // fire
      if (events.fires.length < maxFireSpots && random() < fireSpotChance) events.fires.push({ x, y });
      if (world[y - 1][x] === 'water' || world[y + 1][x] === 'water' || row[x - 1] === 'water' || row[x + 1] === 'water') {
        row[x] = 'empty';
        continue;
      }
      const neighbours: Array<[number, number]> = [[x, y - 1], [x, y + 1], [x - 1, y], [x + 1, y]];
      for (const [nx, ny] of neighbours) {
        if (nx <= 0 || nx >= maxX || ny <= 0 || ny >= maxY) continue;
        const next = world[ny][nx];
        if (next === 'gas' || (next === 'wood' && random() < rootCatch)) {
          world[ny][nx] = 'fire';
          moved[ny * width + nx] = mark;
          if (next === 'gas' && events.blasts.length < maxBlasts && random() < blastChance) events.blasts.push({ x: nx, y: ny });
        }
      }
      if (random() < burnOut) {
        row[x] = random() < smokeSpec.spawnChance ? 'smoke' : 'empty';
        if (row[x] === 'smoke') moved[rowOffset + x] = mark;
        continue;
      }
      if (y > 1 && gasCanEnter(world[y - 1][x]) && random() < 0.3) swapCells(world, width, mark, x, y, x, y - 1);
    }
  }

  if (springs && springs.length > 0) {
    for (let i = 0; i < springs.length; i++) {
      const spring = springs[i];
      if (spring.remaining <= 0) continue;
      if (!isTerrain(world[spring.y]?.[spring.x] ?? 'empty')) {
        spring.remaining = 0;
        continue;
      }
      if ((tick + i * waterSpringSpec.phaseStride) % waterSpringSpec.intervalTicks !== 0) continue;
      if (spring.outX <= 0 || spring.outX >= maxX || spring.outY <= 0 || spring.outY >= maxY) continue;
      if (world[spring.outY][spring.outX] !== 'empty') continue;
      if (random() >= waterSpringSpec.emitChance) continue;
      world[spring.outY][spring.outX] = 'water';
      spring.remaining -= 1;
    }
  }
  return events;
}

/** set gas within radius of (cx, cy) on fire (explosions, bullet sparks) */
export function ignite(world: Cell[][], cx: number, cy: number, radius: number): void {
  for (let y = Math.max(1, Math.floor(cy - radius)); y <= Math.min(world.length - 2, Math.ceil(cy + radius)); y++) {
    for (let x = Math.max(1, Math.floor(cx - radius)); x <= Math.min(world[0].length - 2, Math.ceil(cx + radius)); x++) {
      if (world[y][x] === 'gas' && (x - cx) ** 2 + (y - cy) ** 2 <= radius * radius) world[y][x] = 'fire';
    }
  }
}
