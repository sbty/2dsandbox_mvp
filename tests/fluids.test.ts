import { ignite, stepFluids, waterSpringSpec } from '../src/fluids';
import { clearLab, createGame, regenerate, spawnGoblin, updateGame } from '../src/game';
import { clearTerrain, gasPocketSpec, generateTerrain, mulberry32, paint, spawnPoint, waterPoolSpec, waterSpringPlaceSpec } from '../src/lab';
import type { Cell, WaterSpring } from '../src/model';
import { describe, expect, it } from 'vitest';

/** an empty room with a stone border */
function room(width: number, height: number): Cell[][] {
  const world = Array.from({ length: height }, () => Array.from({ length: width }, (): Cell => 'empty'));
  clearTerrain(world, false);
  return world;
}

function run(world: Cell[][], ticks: number): void {
  for (let tick = 0; tick < ticks; tick++) stepFluids(world, tick);
}

function count(world: Cell[][], cell: Cell): number {
  return world.flat().filter((c) => c === cell).length;
}

describe('falling sand', () => {
  it('falls straight down onto the floor', () => {
    const world = room(10, 20);
    world[2][5] = 'sand';
    run(world, 30);
    expect(world[18][5]).toBe('sand');
    expect(count(world, 'sand')).toBe(1);
  });

  it('piles up into a slope instead of a column', () => {
    const world = room(40, 30);
    for (let y = 1; y < 12; y++) world[y][20] = 'sand';
    run(world, 200);
    expect(world[28][20]).toBe('sand');
    expect(world[28][19] === 'sand' || world[28][21] === 'sand').toBe(true);
    expect(world[18][20]).toBe('empty');
  });

  it('sinks through water', () => {
    const world = room(10, 20);
    for (let y = 10; y < 19; y++) for (let x = 1; x < 9; x++) world[y][x] = 'water';
    world[9][5] = 'sand';
    run(world, 40);
    expect(world[18][5]).toBe('sand');
    expect(count(world, 'water')).toBe(72);
  });
});

describe('water', () => {
  it('flows down and levels out across the floor', () => {
    const world = room(40, 20);
    paint(world, 20, 6, 5, 'water');
    const amount = count(world, 'water');
    run(world, 300);
    expect(count(world, 'water')).toBe(amount);
    expect(world[18][2]).toBe('water');
    expect(world[18][37]).toBe('water');
    expect(world[10][20]).toBe('empty');
  });
});

describe('flammable gas', () => {
  it('rises and spreads under the ceiling', () => {
    const world = room(30, 30);
    paint(world, 15, 25, 2, 'gas');
    const amount = count(world, 'gas');
    run(world, 200);
    expect(count(world, 'gas')).toBe(amount);
    expect(world.slice(1, 4).flat().filter((c) => c === 'gas').length).toBe(amount);
  });

  it('burns away in a chain once lit', () => {
    const world = room(40, 20);
    for (let y = 2; y < 8; y++) for (let x = 2; x < 38; x++) world[y][x] = 'gas';
    ignite(world, 2, 2, 1);
    run(world, 200);
    expect(count(world, 'gas')).toBe(0);
    expect(count(world, 'fire')).toBe(0);
  });

  it('is put out by water', () => {
    const world = room(10, 10);
    for (let x = 1; x < 9; x++) world[8][x] = 'water'; // a full floor row, so the water cannot move away first
    world[7][5] = 'fire';
    stepFluids(world, 0, () => 0.99);
    expect(world[7][5]).toBe('empty');
  });
});

describe('fluids in the game', () => {
  it('lets the player fall through water and gas, slower in water', () => {
    const game = createGame(80, 120);
    clearLab(game, false);
    game.player.x = 40;
    game.player.y = 10;
    for (let y = 40; y < 119; y++) for (let x = 1; x < 79; x++) game.world[y][x] = 'water';
    for (let index = 0; index < 60; index++) updateGame(game, {});
    expect(game.player.y).toBeGreaterThan(40);
    expect(game.player.velocityY).toBeLessThan(1);
  });

  it('lights gas with a bomb blast', () => {
    const game = createGame(200, 80);
    clearLab(game, false);
    game.player.x = 20;
    game.player.y = 60;
    game.world[61][20] = 'dirt';
    game.slots[0] = 'bomb';
    for (let y = 1; y < 79; y++) for (let x = 100; x < 199; x++) game.world[y][x] = 'stone';
    for (let y = 40; y < 48; y++) for (let x = 104; x < 112; x++) game.world[y][x] = 'gas'; // sealed pocket inside the wall
    updateGame(game, { use: true, aim: { x: 100, y: 50 } });
    for (let index = 0; index < 40; index++) updateGame(game, {});
    expect(game.world.flat().filter((c) => c === 'gas').length).toBe(0);
  });
});

describe('health and placing materials', () => {
  it('starts at full health', () => {
    expect(createGame(80, 60).player.health).toBe(100);
  });

  it('hurts the player standing in fire', () => {
    const game = createGame(80, 60);
    clearLab(game, false);
    game.player.x = 40;
    game.player.y = 50;
    game.world[51][40] = 'stone';
    for (let index = 0; index < 5; index++) {
      for (let x = 37; x <= 43; x++) game.world[45][x] = 'fire';
      updateGame(game, {});
    }
    expect(game.player.health).toBeLessThan(100);
    expect(game.player.motion).toBe('hurt');
  });

  it('hurts the player caught in their own bomb blast, and respawns at 0 with full health', () => {
    const game = createGame(200, 80);
    clearLab(game, false);
    game.player.x = 30;
    game.player.y = 60;
    game.world[61][30] = 'stone';
    game.slots[0] = 'bomb';
    for (let y = 1; y < 79; y++) game.world[y][40] = 'stone';
    updateGame(game, { use: true, aim: { x: 40, y: 50 } });
    for (let index = 0; index < 20; index++) updateGame(game, {});
    expect(game.player.health).toBeLessThan(100);
    game.player.health = 1;
    for (let x = 27; x <= 33; x++) game.world[Math.floor(game.player.y) - 5][x] = 'fire';
    for (let index = 0; index < 5; index++) updateGame(game, {});
    expect(game.player.health).toBeGreaterThan(90);
  });

  it('pours water at the aim without overwriting ground', () => {
    const game = createGame(80, 60);
    clearLab(game, false);
    game.player.x = 20;
    game.player.y = 30;
    game.world[31][20] = 'stone';
    game.world[30][24] = 'dirt';
    game.slots[0] = 'water';
    updateGame(game, { use: true, aim: { x: 24, y: 30 } });
    expect(game.world.flat().filter((c) => c === 'water').length).toBeGreaterThan(10);
    expect(game.world[30][24]).toBe('dirt');
  });

  it('sets gas alight when pouring fire into it', () => {
    const game = createGame(80, 60);
    clearLab(game, false);
    game.player.x = 20;
    game.player.y = 30;
    game.world[31][20] = 'stone';
    for (let y = 28; y <= 32; y++) for (let x = 22; x <= 26; x++) game.world[y][x] = 'gas';
    game.slots[0] = 'fire';
    updateGame(game, { use: true, aim: { x: 24, y: 30 } });
    expect(game.world.flat().filter((c) => c === 'gas').length).toBeLessThan(25);
  });
});

describe('smoke and deep gas pockets', () => {
  it('spawns smoke when fire burns out and pools it under the ceiling', () => {
    const world = room(36, 26);
    const rng = mulberry32(101);
    // Sealed lower pocket with a gap into the upper room so gas burns completely and smoke rises to the ceiling
    for (let x = 1; x < 35; x++) if (x < 16 || x > 19) world[15][x] = 'stone';
    for (let y = 16; y <= 20; y++) for (let x = 8; x <= 27; x++) world[y][x] = 'gas';
    ignite(world, 17, 16, 2);
    for (let tick = 0; tick < 120; tick++) stepFluids(world, tick, rng);
    expect(count(world, 'fire')).toBe(0);
    const totalSmoke = count(world, 'smoke');
    expect(totalSmoke).toBeGreaterThan(0);
    const nearCeiling = world.slice(1, 6).flat().filter((c) => c === 'smoke').length;
    expect(nearCeiling).toBeGreaterThan(0);
  });

  it('leaves smoke after burning wood roots as well', () => {
    const world = room(24, 24);
    const rng = mulberry32(202);
    for (let y = 10; y <= 17; y++) for (let x = 9; x <= 14; x++) world[y][x] = 'wood';
    for (let x = 9; x <= 14; x++) world[18][x] = 'fire';
    let sawSmoke = false;
    for (let tick = 0; tick < 200; tick++) {
      stepFluids(world, tick, rng);
      if (count(world, 'smoke') > 0) sawSmoke = true;
    }
    expect(sawSmoke).toBe(true);
  });

  it('dissipates smoke back to empty over time', () => {
    const world = room(30, 20);
    const rng = mulberry32(303);
    paint(world, 15, 10, 5, 'smoke');
    expect(count(world, 'smoke')).toBeGreaterThan(40);
    for (let tick = 0; tick < 1600; tick++) stepFluids(world, tick, rng);
    expect(count(world, 'smoke')).toBe(0);
  });

  it('never ignites smoke and lets sand, water, actors and shots pass through it', () => {
    const world = room(24, 20);
    const rng = mulberry32(404);
    for (let y = 4; y <= 10; y++) for (let x = 6; x <= 18; x++) world[y][x] = 'smoke';
    const before = count(world, 'smoke');
    ignite(world, 12, 7, 6);
    expect(count(world, 'fire')).toBe(0);
    expect(count(world, 'smoke')).toBe(before);

    // Adjacent flame does not catch onto smoke
    world[7][5] = 'fire';
    stepFluids(world, 0, () => 0.99);
    expect(world[7][6]).toBe('smoke');

    // Sand sinks through smoke and water displaces smoke
    const tube = room(10, 16);
    for (let y = 6; y <= 14; y++) for (let x = 1; x < 9; x++) tube[y][x] = 'smoke';
    tube[4][5] = 'sand';
    tube[5][3] = 'water';
    for (let tick = 0; tick < 30; tick++) stepFluids(tube, tick, rng);
    expect(tube[14][5]).toBe('sand');
    expect(tube[14].includes('water')).toBe(true);

    // Player, goblin and bullet pass right through smoke without collision or damage
    const game = createGame(120, 60);
    clearLab(game, true);
    const floorY = game.world.findIndex((row, y) => y > 1 && row[20] === 'dirt') - 1;
    game.player.x = 20;
    game.player.y = floorY;
    const goblin = spawnGoblin(game, 70, floorY, -1);
    for (let y = floorY - 18; y <= floorY; y++) for (let x = 15; x <= 60; x++) game.world[y][x] = 'smoke';
    game.slots[0] = 'gun';
    updateGame(game, { moveX: 1, use: true, aim: { x: 70, y: floorY - 9 } }, rng);
    for (let tick = 0; tick < 15; tick++) updateGame(game, { moveX: 1 }, rng);
    expect(game.player.health).toBe(100);
    expect(game.player.x).toBeGreaterThan(21);
    expect(goblin.health).toBeLessThan(goblin.maxHealth);
  });

  it('places natural gas pockets in deep caves away from spawn and the merchant', () => {
    const game = createGame(768, 480, { seed: 1, density: 0.5 });
    const spawn = spawnPoint(game.world);
    const minY = Math.floor(480 * gasPocketSpec.minDepth);
    let gasCells = 0;
    for (let y = 1; y < 479; y++) {
      for (let x = 1; x < 767; x++) {
        if (game.world[y][x] !== 'gas') continue;
        gasCells++;
        expect(y).toBeGreaterThanOrEqual(minY);
        expect(Math.hypot(x - spawn.x, y - spawn.y)).toBeGreaterThanOrEqual(gasPocketSpec.minSpawnDistance);
        expect(Math.hypot(x - game.merchant.x, y - game.merchant.y)).toBeGreaterThan(100);
        expect(game.world[y - 1][x]).not.toBe('fire');
        expect(game.world[y + 1][x]).not.toBe('fire');
        expect(game.world[y][x - 1]).not.toBe('fire');
        expect(game.world[y][x + 1]).not.toBe('fire');
      }
    }
    expect(gasCells).toBeGreaterThanOrEqual(gasPocketSpec.minCells);
  });

  it('reproduces identical terrain and gas pockets for the same seed', () => {
    const a = Array.from({ length: 480 }, () => Array.from({ length: 768 }, (): Cell => 'empty'));
    const b = Array.from({ length: 480 }, () => Array.from({ length: 768 }, (): Cell => 'empty'));
    generateTerrain(a, { seed: 42, density: 0.5 });
    generateTerrain(b, { seed: 42, density: 0.5 });
    expect(a).toEqual(b);
    expect(count(a, 'gas')).toBeGreaterThan(0);
  });
});

describe('natural water pools and rock-wall springs', () => {
  it('places deep water pools and springs away from spawn and the merchant without draining out on start', () => {
    const game = createGame(768, 480, { seed: 1, density: 0.5 });
    const spawn = spawnPoint(game.world);
    const poolMinY = Math.floor(480 * waterPoolSpec.minDepth);
    const springMinY = Math.floor(480 * waterSpringPlaceSpec.minDepth);
    let waterCells = 0;

    for (let y = 1; y < 479; y++) {
      for (let x = 1; x < 767; x++) {
        if (game.world[y][x] !== 'water') continue;
        waterCells++;
        expect(y).toBeGreaterThanOrEqual(poolMinY);
        expect(Math.hypot(x - spawn.x, y - spawn.y)).toBeGreaterThanOrEqual(waterPoolSpec.minSpawnDistance);
        expect(Math.hypot(x - game.merchant.x, y - game.merchant.y)).toBeGreaterThan(100);
      }
    }
    expect(waterCells).toBeGreaterThanOrEqual(waterPoolSpec.minCells);
    expect(game.springs.length).toBeGreaterThan(0);
    expect(game.springs.length).toBeLessThanOrEqual(waterSpringPlaceSpec.count);

    for (const spring of game.springs) {
      expect(spring.y).toBeGreaterThanOrEqual(springMinY);
      expect(['stone', 'moss']).toContain(game.world[spring.y][spring.x]);
      expect(game.world[spring.outY][spring.outX]).toBe('empty');
      expect(Math.hypot(spring.x - spawn.x, spring.y - spawn.y)).toBeGreaterThanOrEqual(waterSpringPlaceSpec.minSpawnDistance);
      expect(Math.hypot(spring.x - game.merchant.x, spring.y - game.merchant.y)).toBeGreaterThan(100);
      expect(spring.remaining).toBe(waterSpringSpec.maxOutput);
    }

    // Without active springs, generated pools sit in sealed basins and keep both spawn and merchant dry
    const settled = game.world.map((row) => [...row]);
    const rng = mulberry32(909);
    for (let tick = 1; tick <= 120; tick++) stepFluids(settled, tick, rng);
    expect(count(settled, 'water')).toBe(waterCells);
    expect(settled[Math.floor(spawn.y)][Math.floor(spawn.x)]).toBe('empty');
    expect(settled[Math.floor(game.merchant.y)][Math.floor(game.merchant.x)]).toBe('empty');
  });

  it('reproduces identical water pools and springs for the same seed', () => {
    const worldA = Array.from({ length: 480 }, () => Array.from({ length: 768 }, (): Cell => 'empty'));
    const worldB = Array.from({ length: 480 }, () => Array.from({ length: 768 }, (): Cell => 'empty'));
    const springsA: WaterSpring[] = [];
    const springsB: WaterSpring[] = [];
    generateTerrain(worldA, { seed: 12, density: 0.5 }, springsA);
    generateTerrain(worldB, { seed: 12, density: 0.5 }, springsB);
    expect(worldA).toEqual(worldB);
    expect(springsA).toEqual(springsB);
    expect(count(worldA, 'water')).toBeGreaterThan(0);
    expect(springsA.length).toBeGreaterThan(0);
  });

  it('seeps water into a basin over time and stops at the per-spring cap', () => {
    const world = room(24, 20);
    world[3][12] = 'stone';
    const cap = 10;
    const springs: WaterSpring[] = [{ x: 12, y: 3, outX: 12, outY: 4, remaining: cap }];
    const rng = mulberry32(515);

    for (let tick = 1; tick <= waterSpringSpec.intervalTicks * 40; tick++) {
      stepFluids(world, tick, rng, springs);
    }
    expect(springs[0].remaining).toBe(0);
    expect(count(world, 'water')).toBe(cap);

    // Further ticks emit nothing once the cap is exhausted
    for (let tick = 1; tick <= waterSpringSpec.intervalTicks * 10; tick++) {
      stepFluids(world, tick, () => 0, springs);
    }
    expect(count(world, 'water')).toBe(cap);
    expect(world[18].includes('water')).toBe(true);
  });

  it('skips emission without displacing terrain when the outlet is blocked, and stops if host rock is broken', () => {
    const world = room(20, 16);
    world[4][10] = 'stone';
    world[5][10] = 'dirt'; // blocks the outlet
    const springs: WaterSpring[] = [{ x: 10, y: 4, outX: 10, outY: 5, remaining: 5 }];

    for (let tick = 0; tick < waterSpringSpec.intervalTicks * 6; tick++) {
      stepFluids(world, tick, () => 0, springs);
    }
    expect(world[5][10]).toBe('dirt');
    expect(count(world, 'water')).toBe(0);
    expect(springs[0].remaining).toBe(5);

    // Unblocking the outlet allows one drop, then breaking the host rock stops the spring permanently
    world[5][10] = 'empty';
    stepFluids(world, waterSpringSpec.intervalTicks, () => 0, springs);
    expect(count(world, 'water')).toBe(1);
    expect(springs[0].remaining).toBe(4);

    world[4][10] = 'empty';
    for (let tick = 1; tick <= waterSpringSpec.intervalTicks * 4; tick++) {
      stepFluids(world, tick, () => 0, springs);
    }
    expect(springs[0].remaining).toBe(0);
    expect(count(world, 'water')).toBe(1);
  });

  it('clears and replaces springs cleanly on clearLab and regenerate', () => {
    const game = createGame(768, 480, { seed: 1, density: 0.5 });
    expect(game.springs.length).toBeGreaterThan(0);

    clearLab(game, false);
    expect(game.springs).toHaveLength(0);
    for (let i = 0; i < waterSpringSpec.intervalTicks * 3; i++) updateGame(game, {}, () => 0);
    expect(count(game.world, 'water')).toBe(0);

    regenerate(game, { seed: 4, density: 0.5 });
    const fresh = createGame(768, 480, { seed: 4, density: 0.5 });
    expect(game.springs).toEqual(fresh.springs);
    expect(game.springs.length).toBeGreaterThan(0);

    clearLab(game, true);
    expect(game.springs).toHaveLength(0);
  });
});
