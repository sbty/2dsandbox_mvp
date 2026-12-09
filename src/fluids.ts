import type { Cell } from './model';

/** solid ground: what the player stands on and projectiles hit (air, water, gas and fire are not) */
export function isTerrain(cell: Cell): boolean {
  return cell !== 'empty' && cell !== 'water' && cell !== 'gas' && cell !== 'fire';
}

export function isFluid(cell: Cell): boolean {
  return cell === 'water' || cell === 'gas' || cell === 'fire';
}

/** cells sand can fall into (and swap with) */
function sandCanEnter(cell: Cell): boolean {
  return cell === 'empty' || cell === 'water' || cell === 'gas' || cell === 'fire';
}

/** cells water can flow into (and swap with) */
function waterCanEnter(cell: Cell): boolean {
  return cell === 'empty' || cell === 'gas';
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

let moved = new Uint32Array(0);

/** one falling-sand step: sand falls and piles, water falls and levels out, gas rises and spreads under ceilings,
 * fire spreads through gas (and slowly through roots), rises a little, burns out, and is put out by water.
 * Each cell moves at most once per tick; the scan direction alternates so nothing drifts to one side. */
export function stepFluids(world: Cell[][], tick: number, random: () => number = Math.random): FluidEvents {
  const height = world.length;
  const width = world[0].length;
  if (moved.length !== width * height) moved = new Uint32Array(width * height);
  const mark = (tick % 0xfffffffe) + 1;
  const done = (x: number, y: number): boolean => moved[y * width + x] === mark;
  const swap = (x: number, y: number, nx: number, ny: number): void => {
    const cell = world[y][x];
    world[y][x] = world[ny][nx];
    world[ny][nx] = cell;
    moved[ny * width + nx] = mark;
    moved[y * width + x] = mark;
  };
  const inside = (x: number, y: number): boolean => x > 0 && x < width - 1 && y > 0 && y < height - 1;
  const leftToRight = tick % 2 === 0;
  const events: FluidEvents = { blasts: [], fires: [] };

  // falling things, bottom row first
  for (let y = height - 2; y > 0; y--) {
    const row = world[y];
    for (let i = 1; i < width - 1; i++) {
      const x = leftToRight ? i : width - 1 - i;
      const cell = row[x];
      if ((cell !== 'sand' && cell !== 'water') || done(x, y)) continue;
      const canEnter = cell === 'sand' ? sandCanEnter : waterCanEnter;
      if (inside(x, y + 1) && canEnter(world[y + 1][x])) {
        const fall = inside(x, y + 2) && canEnter(world[y + 2][x]) ? 2 : 1; // free fall: two cells per tick
        swap(x, y, x, y + fall);
        continue;
      }
      const d = random() < 0.5 ? -1 : 1;
      if (inside(x + d, y + 1) && canEnter(world[y + 1][x + d])) { swap(x, y, x + d, y + 1); continue; }
      if (inside(x - d, y + 1) && canEnter(world[y + 1][x - d])) { swap(x, y, x - d, y + 1); continue; }
      if (cell === 'water') {
        // look both ways; flow towards a drop (a free cell below) if there is one, else as far as it can
        const look = (dir: number): { reach: number; drop: boolean } => {
          let reach = 0;
          while (reach < flowReach && inside(x + dir * (reach + 1), y) && waterCanEnter(row[x + dir * (reach + 1)])) {
            reach++;
            if (inside(x + dir * reach, y + 1) && waterCanEnter(world[y + 1][x + dir * reach])) return { reach, drop: true };
          }
          return { reach, drop: false };
        };
        const a = look(d);
        const b = look(-d);
        const [dir, go] = a.drop || (!b.drop && a.reach >= b.reach) ? [d, a.reach] : [-d, b.reach];
        if (go > 0) swap(x, y, x + dir * go, y);
      }
    }
  }

  // rising things, top row first
  for (let y = 1; y < height - 1; y++) {
    const row = world[y];
    for (let i = 1; i < width - 1; i++) {
      const x = leftToRight ? i : width - 1 - i;
      const cell = row[x];
      if ((cell !== 'gas' && cell !== 'fire') || done(x, y)) continue;
      if (cell === 'gas') {
        if (inside(x, y - 1) && world[y - 1][x] === 'empty') { swap(x, y, x, y - 1); continue; }
        const d = random() < 0.5 ? -1 : 1;
        if (inside(x + d, y - 1) && world[y - 1][x + d] === 'empty') { swap(x, y, x + d, y - 1); continue; }
        if (inside(x + d, y) && row[x + d] === 'empty' && random() < 0.6) swap(x, y, x + d, y);
        continue;
      }
      // fire
      if (events.fires.length < maxFireSpots && random() < fireSpotChance) events.fires.push({ x, y });
      const neighbours: Array<[number, number]> = [[x, y - 1], [x, y + 1], [x - 1, y], [x + 1, y]];
      if (neighbours.some(([nx, ny]) => world[ny][nx] === 'water')) { row[x] = 'empty'; continue; }
      for (const [nx, ny] of neighbours) {
        if (!inside(nx, ny)) continue;
        const next = world[ny][nx];
        if (next === 'gas' || (next === 'wood' && random() < rootCatch)) {
          world[ny][nx] = 'fire';
          moved[ny * width + nx] = mark;
          if (next === 'gas' && events.blasts.length < maxBlasts && random() < blastChance) events.blasts.push({ x: nx, y: ny });
        }
      }
      if (random() < burnOut) { row[x] = 'empty'; continue; }
      if (inside(x, y - 1) && world[y - 1][x] === 'empty' && random() < 0.3) swap(x, y, x, y - 1);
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
