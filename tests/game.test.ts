import { aleTicks, attackAnimFrames, attackAnimTicks, clearLab, createGame, damageBlink, regenerate, updateGame } from '../src/game';
import { clearTerrain, generateTerrain, paint, spawnPoint } from '../src/lab';
import type { Cell, GameState } from '../src/model';
import { describe, expect, it, vi } from 'vitest';

/** an empty lab (border only) with the player standing on a cell of dirt at (x, y) */
function emptyLab(width: number, height: number, x: number, y: number): GameState {
  const game = createGame(width, height);
  clearLab(game, false);
  game.player.x = x;
  game.player.y = y;
  game.world[y + 1][x] = 'dirt';
  return game;
}

function solidShare(world: Cell[][]): number {
  let solid = 0;
  for (let y = 1; y < world.length - 1; y++) for (let x = 1; x < world[0].length - 1; x++) if (world[y][x] !== 'empty') solid++;
  return solid / ((world.length - 2) * (world[0].length - 2));
}

describe('lab terrain', () => {
  it('starts the player in an open pocket on solid ground', () => {
    const game = createGame();
    const x = Math.floor(game.player.x);
    const y = Math.floor(game.player.y);
    expect(game.world[y][x]).toBe('empty');
    expect(game.world[y - 1][x]).toBe('empty');
    expect(game.world[y + 1][x]).not.toBe('empty');
  });

  it('generates the same terrain for the same seed and follows the density', () => {
    const a = createGame(200, 120, { seed: 7, density: 0.6 });
    const b = createGame(200, 120, { seed: 7, density: 0.6 });
    expect(a.world).toEqual(b.world);
    expect(solidShare(a.world)).toBeGreaterThan(0.5);
    expect(solidShare(a.world)).toBeLessThan(0.7);
    regenerate(a, { seed: 8, density: 0.6 });
    expect(a.world).not.toEqual(b.world);
  });

  it('places stone, sand, moss and ore, not just dirt', () => {
    const world = Array.from({ length: 300 }, () => Array.from({ length: 400 }, (): Cell => 'empty'));
    generateTerrain(world, { seed: 3, density: 0.6 });
    const kinds = new Set(world.flat());
    for (const cell of ['dirt', 'stone', 'sand', 'moss', 'ore'] as const) expect(kinds.has(cell)).toBe(true);
  });

  it('keeps a stone border around the lab', () => {
    const game = createGame(60, 40, { seed: 2, density: 0.2 });
    expect(game.world[0].every((cell) => cell === 'stone')).toBe(true);
    expect(game.world.every((row) => row[0] === 'stone' && row[row.length - 1] === 'stone')).toBe(true);
  });

  it('clears everything, optionally leaving a floor', () => {
    const world = createGame(60, 40).world;
    clearTerrain(world, false);
    expect(solidShare(world)).toBe(0);
    clearTerrain(world, true);
    expect(world[world.length - 2][10]).toBe('dirt');
    expect(world[10][10]).toBe('empty');
  });

  it('paints a filled circle with the brush and erases with air', () => {
    const world = createGame(40, 40).world;
    clearTerrain(world, false);
    paint(world, 20, 20, 3, 'sand');
    expect(world[20][20]).toBe('sand');
    expect(world[20][23]).toBe('sand');
    expect(world[20][24]).toBe('empty');
    paint(world, 20, 20, 1, 'empty');
    expect(world[20][20]).toBe('empty');
    paint(world, 0, 0, 3, 'dirt');
    expect(world[0][0]).toBe('stone');
  });

  it('puts the spawn point inside the lab', () => {
    const { x, y } = spawnPoint(createGame(8, 6).world);
    expect(x).toBeGreaterThan(0);
    expect(y).toBeLessThan(5);
  });
});

describe('player', () => {
  it('blinks after taking fire damage and stops after the blink duration', () => {
    const game = emptyLab(80, 80, 30, 50);
    game.world[51][30] = 'stone';
    expect(game.player.blinkTicks).toBe(0);
    game.world[50][30] = 'fire';
    updateGame(game, {});
    expect(game.player.health).toBeLessThan(100);
    expect(game.player.blinkTicks).toBeGreaterThan(0);
    expect(game.player.blinkTicks).toBeLessThanOrEqual(damageBlink.durationTicks);
    // leave the fire: the blink runs out on its own
    game.world[50][30] = 'empty';
    for (let i = 0; i < damageBlink.durationTicks + 1; i++) updateGame(game, {});
    expect(game.player.blinkTicks).toBe(0);
  });

  it('keeps blinking while damage keeps coming (no invincibility window)', () => {
    const game = emptyLab(80, 80, 30, 50);
    game.world[51][30] = 'stone';
    const before = game.player.health;
    // a lone fire cell burns out, so keep re-lighting it to simulate continuous damage
    for (let i = 0; i < damageBlink.durationTicks + 10; i++) { game.world[50][30] = 'fire'; updateGame(game, {}); }
    expect(game.player.blinkTicks).toBeGreaterThan(0);
    expect(game.player.health).toBeLessThan(before - 1);
  });

  it('stops its head at a thin ceiling even at high speed', () => {
    const game = emptyLab(80, 80, 30, 50);
    for (let x = 25; x <= 35; x++) game.world[25][x] = 'stone';
    game.player.velocityY = -12;
    updateGame(game, {});
    expect(game.player.y).toBeGreaterThanOrEqual(45);
    expect(game.player.velocityY).toBe(0);
  });

  it('lands on a narrow floor under the side of its body', () => {
    const game = emptyLab(80, 80, 30, 40);
    game.world[41][30] = 'empty';
    game.world[50][33] = 'stone';
    game.player.velocityY = 15;
    updateGame(game, {});
    expect(game.player.y).toBeLessThan(50);
    expect(game.player.velocityY).toBe(0);
  });

  it('stops its side against a wall', () => {
    const game = emptyLab(80, 80, 30, 50);
    for (let y = 30; y <= 50; y++) game.world[y][34] = 'stone';
    for (let i = 0; i < 15; i++) updateGame(game, { moveX: 1 });
    expect(game.player.x).toBeLessThanOrEqual(31);
  });

  it('does not pass through a thin wall under recoil', () => {
    const game = emptyLab(80, 80, 30, 50);
    for (let y = 30; y <= 50; y++) game.world[y][38] = 'stone';
    game.player.velocityX = 12;
    updateGame(game, {});
    expect(game.player.x).toBeLessThanOrEqual(34.01);
    expect(game.player.velocityX).toBe(0);
  });

  it('cannot climb a step when the ceiling leaves no headroom', () => {
    const game = emptyLab(80, 80, 30, 50);
    for (let x = 1; x < 79; x++) game.world[51][x] = 'stone';
    for (let y = 47; y <= 50; y++) game.world[y][34] = 'stone';
    for (let x = 26; x <= 40; x++) game.world[30][x] = 'stone';
    for (let i = 0; i < 20; i++) updateGame(game, { moveX: 1 });
    expect(game.player.x).toBeLessThanOrEqual(30.01);
    expect(game.player.y).toBeGreaterThan(49);
  });

  it('jumps again after landing on a floor', () => {
    const game = emptyLab(80, 80, 30, 40);
    game.world[41][30] = 'empty';
    for (let x = 25; x <= 35; x++) game.world[50][x] = 'stone';
    game.player.velocityY = 8;
    for (let i = 0; i < 3; i++) updateGame(game, {});
    const landed = game.player.y;
    updateGame(game, { jump: true });
    expect(game.player.y).toBeLessThan(landed);
  });

  it('jumps from solid ground', () => {
    const game = createGame();
    const startY = game.player.y;
    updateGame(game, { jump: true });
    expect(game.player.y).toBeLessThan(startY);
  });

  it('cycles through four walk frames', () => {
    const game = emptyLab(80, 60, 20, 20);
    for (let x = 1; x < 79; x++) game.world[21][x] = 'dirt';
    for (let index = 0; index < 6; index++) updateGame(game, { moveX: 1 });
    expect(game.player.motion).toBe('walk');
    expect(game.player.motionFrame).toBe(1);
  });

  it('walks up a small bump', () => {
    const game = emptyLab(80, 60, 20, 40);
    for (let x = 1; x < 79; x++) game.world[41][x] = 'dirt';
    for (let y = 38; y <= 40; y++) for (let x = 24; x < 79; x++) game.world[y][x] = 'dirt';
    for (let index = 0; index < 12; index++) updateGame(game, { moveX: 1 });
    expect(game.player.x).toBeGreaterThan(21);
    expect(game.player.y).toBeLessThan(38);
  });

  it('gathers an adjacent destructible tile into inventory', () => {
    const game = emptyLab(8, 6, 2, 2);
    game.world[2][3] = 'wood';
    updateGame(game, { gather: true, aim: { x: 3, y: 2 } });
    expect(game.world[2][3]).toBe('empty');
    expect(game.inventory.wood).toBe(1);
  });

  it('does not gather a remote tile', () => {
    const game = emptyLab(8, 6, 2, 2);
    game.world[2][5] = 'wood';
    updateGame(game, { gather: true, aim: { x: 5, y: 2 } });
    expect(game.world[2][5]).toBe('wood');
    expect(game.inventory.wood).toBe(0);
  });

  it('consumes ale and applies a temporary movement boost', () => {
    const game = createGame(8, 6);
    game.inventory.ale = 1;
    updateGame(game, { drink: true });
    expect(game.inventory.ale).toBe(0);
    expect(game.player.aleTicks).toBeGreaterThan(0);
    expect(game.player.speed).toBeGreaterThan(1);
  });

  it('keeps the ale boost for 10 seconds (600 ticks) and then wears off', () => {
    const game = createGame(80, 60);
    game.inventory.ale = 1;
    updateGame(game, { drink: true });
    expect(aleTicks).toBe(600);
    for (let index = 0; index < 598; index++) updateGame(game, {});
    expect(game.player.speed).toBeGreaterThan(1);
    for (let index = 0; index < 2; index++) updateGame(game, {});
    expect(game.player.speed).toBe(1);
  });
});

describe('weapon slots', () => {
  it('selects slots by number and wraps around with the wheel', () => {
    const game = createGame(80, 60);
    updateGame(game, { selectSlot: 3 });
    expect(game.activeSlot).toBe(3);
    updateGame(game, { selectSlot: 0 });
    updateGame(game, { cycleSlot: -1 });
    expect(game.activeSlot).toBe(game.slots.length - 1);
    updateGame(game, { selectSlot: 99 });
    expect(game.activeSlot).toBe(game.slots.length - 1);
  });

  it('digs a circle with the pickaxe but cannot break stone', () => {
    const game = emptyLab(80, 60, 20, 20);
    game.slots[0] = 'pickaxe';
    // reach is 3 cells in a 60-cell-high world (it scales with world height)
    for (let y = 15; y <= 25; y++) for (let x = 21; x <= 30; x++) game.world[y][x] = 'dirt';
    game.world[20][25] = 'stone';
    updateGame(game, { use: true, aim: { x: 23, y: 20 } });
    expect(game.world[20][23]).toBe('empty');
    expect(game.world[18][22]).toBe('empty');
    expect(game.world[20][25]).toBe('stone');
    expect(game.player.motion).toBe('attack');
  });

  it('steps through all four melee attack frames in order and maps them to sprite frames 8..11', async () => {
    for (const weapon of ['pickaxe', 'hammer'] as const) {
      const game = emptyLab(100, 120, 30, 60);
      game.world[61][27] = 'stone';
      game.slots[0] = weapon;
      const frames: number[] = [];
      updateGame(game, { use: true, aim: { x: 34, y: 60 } });
      expect(game.player.motion).toBe('attack');
      frames.push(game.player.motionFrame);
      for (let tick = 1; tick < attackAnimTicks; tick++) {
        updateGame(game, {});
        expect(game.player.motion).toBe('attack');
        frames.push(game.player.motionFrame);
      }
      expect(frames).toEqual([0, 0, 1, 1, 2, 2, 3, 3]);
      expect(new Set(frames).size).toBe(attackAnimFrames);
      updateGame(game, {});
      expect(game.player.motion).toBe('idle');
    }

    vi.stubGlobal('Image', class { src = ''; complete = false; naturalWidth = 0; onload: (() => void) | null = null; });
    vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => null }) });
    try {
      const { playerFrame } = await import('../src/render');
      expect(playerFrame('idle', 0)).toBe(0);
      expect([0, 1, 2, 3].map((f) => playerFrame('walk', f))).toEqual([1, 2, 3, 4]);
      expect([playerFrame('jump', 0), playerFrame('jump', 1)]).toEqual([5, 6]);
      expect(playerFrame('hurt', 0)).toBe(7);
      expect([0, 1, 2, 3].map((f) => playerFrame('attack', f))).toEqual([8, 9, 10, 11]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('does nothing when the melee target is out of reach', () => {
    const game = emptyLab(200, 60, 20, 20);
    game.slots[0] = 'hammer';
    game.world[20][150] = 'dirt';
    updateGame(game, { use: true, aim: { x: 150, y: 20 } });
    expect(game.world[20][150]).toBe('dirt');
  });

  it('waits for the cooldown before using a weapon again', () => {
    const game = emptyLab(80, 60, 20, 20);
    game.slots[0] = 'pickaxe';
    game.world[20][24] = 'dirt';
    updateGame(game, { use: true, aim: { x: 30, y: 20 } });
    updateGame(game, { use: true, aim: { x: 24, y: 20 } });
    expect(game.world[20][24]).toBe('dirt');
  });

  it('fires a bullet that breaks terrain where it hits', () => {
    const game = emptyLab(200, 60, 20, 30);
    game.slots[0] = 'gun';
    for (let y = 1; y < 59; y++) game.world[y][120] = 'stone';
    updateGame(game, { use: true, aim: { x: 120, y: 18 } });
    expect(game.projectiles).toHaveLength(1);
    for (let index = 0; index < 30; index++) updateGame(game, {});
    expect(game.projectiles).toHaveLength(0);
    expect(game.world[18][120]).toBe('empty');
  });

  it('throws a bomb that blows a large hole', () => {
    const game = emptyLab(200, 80, 20, 60);
    game.slots[0] = 'bomb';
    for (let y = 1; y < 79; y++) for (let x = 60; x < 199; x++) game.world[y][x] = 'stone';
    updateGame(game, { use: true, aim: { x: 60, y: 48 } });
    for (let index = 0; index < 60 && game.projectiles.length > 0; index++) updateGame(game, {});
    expect(game.projectiles).toHaveLength(0);
    expect(game.effects.some((effect) => effect.kind === 'explode')).toBe(true);
    const broken = game.world.flat().filter((cell, i) => cell === 'empty' && i % 200 >= 60).length;
    expect(broken).toBeGreaterThan(200);
  });

  it('does nothing with an empty slot', () => {
    const game = emptyLab(80, 60, 20, 20);
    game.slots[0] = null;
    game.world[20][22] = 'dirt';
    updateGame(game, { use: true, aim: { x: 22, y: 20 } });
    expect(game.world[20][22]).toBe('dirt');
    expect(game.projectiles).toHaveLength(0);
  });
});

describe('embers', () => {
  it('spawns rising embers from fire cells', () => {
    const game = emptyLab(80, 60, 20, 20);
    for (let x = 30; x < 45; x++) game.world[30][x] = 'fire';
    // constant random: fire spots are sampled, flames do not burn out, embers spawn
    for (let index = 0; index < 5; index++) updateGame(game, {}, () => 0.15);
    const embers = game.particles.filter((particle) => particle.kind === 'ember');
    expect(embers.length).toBeGreaterThan(0);
    expect(embers.every((ember) => ember.vy < 0)).toBe(true);
  });

  it('does not spawn embers without fire', () => {
    const game = emptyLab(80, 60, 20, 20);
    for (let index = 0; index < 5; index++) updateGame(game, {}, () => 0.15);
    expect(game.particles.some((particle) => particle.kind === 'ember')).toBe(false);
  });
});
