import { clearLab, createGame, eliteSpec, goblinRespawn, goblinSpec, maxHealth, regenerate, slingerSpec, spawnGoblin, updateGame } from '../src/game';
import { isTerrain } from '../src/fluids';
import { paint, spawnPoint } from '../src/lab';
import type { GameState } from '../src/model';
import { shotgunStats } from '../src/shotgun';
import { describe, expect, it } from 'vitest';

/** flat dirt floor across the room at floorY, player at (playerX, floorY - 1), no auto-spawned enemies */
function arena(width: number, height: number, playerX: number, floorY: number): GameState {
  const game = createGame(width, height);
  clearLab(game, false);
  for (let x = 1; x < width - 1; x++) game.world[floorY][x] = 'dirt';
  game.player.x = playerX;
  game.player.y = floorY - 1;
  return game;
}

describe('goblin spawning and lifecycle', () => {
  it('respawns one hidden goblin after the interval and respects the cap', () => {
    const game = arena(400, 80, 30, 60);
    for (let y = 1; y < 60; y++) game.world[y][160] = 'stone';
    game.merchant.x = 40;
    game.merchant.y = 59;
    game.goblinRespawnTicks = goblinRespawn.intervalTicks - 2;
    updateGame(game, {}, () => 0.75);
    expect(game.enemies).toHaveLength(0);
    updateGame(game, {}, () => 0.75);
    expect(game.enemies).toHaveLength(1);
    const enemy = game.enemies[0];
    expect(Math.hypot(enemy.x - game.player.x, enemy.y - game.player.y)).toBeGreaterThanOrEqual(goblinSpec.minSpawnDistance);
    expect(Math.hypot(enemy.x - game.merchant.x, enemy.y - game.merchant.y)).toBeGreaterThanOrEqual(goblinRespawn.minMerchantDistance);
    spawnGoblin(game, 220, 59);
    spawnGoblin(game, 250, 59);
    game.goblinRespawnTicks = goblinRespawn.intervalTicks - 1;
    updateGame(game, {}, () => 0.75);
    expect(game.enemies).toHaveLength(goblinSpec.count);
  });

  it('rejects visible, nearby, and merchant-adjacent spawn locations', () => {
    const visible = arena(400, 80, 30, 60);
    visible.goblinRespawnTicks = goblinRespawn.intervalTicks - 1;
    updateGame(visible, {}, () => 0.75);
    expect(visible.enemies).toHaveLength(0);

    const nearby = arena(400, 80, 220, 60);
    for (let y = 1; y < 60; y++) nearby.world[y][245] = 'stone';
    nearby.goblinRespawnTicks = goblinRespawn.intervalTicks - 1;
    updateGame(nearby, {}, () => 0.75);
    expect(nearby.enemies).toHaveLength(0);

    const merchant = arena(400, 80, 30, 60);
    for (let y = 1; y < 60; y++) merchant.world[y][160] = 'stone';
    merchant.merchant.x = 295;
    merchant.merchant.y = 59;
    merchant.goblinRespawnTicks = goblinRespawn.intervalTicks - 1;
    updateGame(merchant, {}, () => 0.75);
    expect(merchant.enemies).toHaveLength(0);
  });

  it('resets the respawn timer on clearing and regenerating terrain', () => {
    const game = arena(400, 80, 30, 60);
    game.goblinRespawnTicks = goblinRespawn.intervalTicks - 1;
    clearLab(game, false);
    expect(game.goblinRespawnTicks).toBe(0);
    game.goblinRespawnTicks = goblinRespawn.intervalTicks - 1;
    regenerate(game, game.lab);
    expect(game.goblinRespawnTicks).toBe(0);
  });
  it('spawns goblins on solid ground away from the player without burying them, and clears or regenerates cleanly', () => {
    const game = createGame();
    const spawn = spawnPoint(game.world);
    expect(game.enemies.length).toBeGreaterThan(0);
    expect(game.enemies.length).toBeLessThanOrEqual(goblinSpec.count);

    for (const enemy of game.enemies) {
      expect(Math.hypot(enemy.x - spawn.x, enemy.y - spawn.y)).toBeGreaterThanOrEqual(goblinSpec.minSpawnDistance);
      const ex = Math.floor(enemy.x);
      const ey = Math.floor(enemy.y);
      expect(isTerrain(game.world[ey + 1][ex])).toBe(true);
      for (let cy = ey - goblinSpec.height + 1; cy <= ey; cy++) {
        for (let cx = ex - goblinSpec.halfWidth; cx <= ex + goblinSpec.halfWidth; cx++) {
          expect(isTerrain(game.world[cy][cx])).toBe(false);
        }
      }
    }

    regenerate(game, { seed: 42, density: 0.55 });
    expect(game.enemies.length).toBeGreaterThan(0);
    expect(game.enemies.length).toBeLessThanOrEqual(goblinSpec.count);

    clearLab(game, false);
    expect(game.enemies).toHaveLength(0);
  });
});

describe('goblin AI', () => {
  it('wanders when the player is beyond sense range and chases when within range', () => {
    const game = arena(320, 60, 20, 45);
    const farGoblin = spawnGoblin(game, 240, 44, -1);
    farGoblin.wanderTicks = 2;

    // first tick walks left, second tick rolls > 0.625 so it switches to walking right (+1)
    updateGame(game, {}, () => 0.9);
    updateGame(game, {}, () => 0.9);
    expect(farGoblin.state).toBe('wander');
    expect(farGoblin.wanderMove).toBe(1);
    const beforeWanderRight = farGoblin.x;
    updateGame(game, {}, () => 0.9);
    expect(farGoblin.x).toBeGreaterThan(beforeWanderRight);

    // bring player within senseRange: goblin switches to chase and moves left toward player
    game.player.x = farGoblin.x - 80;
    const beforeChaseX = farGoblin.x;
    for (let tick = 0; tick < 15; tick++) updateGame(game, {}, () => 0.5);
    expect(farGoblin.state).toBe('chase');
    expect(farGoblin.x).toBeLessThan(beforeChaseX - 0.5);
    expect(farGoblin.facing).toBe(-1);
  });

  it('climbs small steps and jumps over taller obstacles while chasing', () => {
    const game = arena(240, 480, 40, 400);
    // 3-cell bump at x = 85..92, then an 8-cell wall at x = 70..73 (taller than stepHeight = 4)
    for (let y = 397; y <= 399; y++) for (let x = 85; x <= 92; x++) game.world[y][x] = 'dirt';
    for (let y = 392; y <= 399; y++) for (let x = 70; x <= 73; x++) game.world[y][x] = 'dirt';
    const goblin = spawnGoblin(game, 105, 399, -1);

    for (let tick = 0; tick < 120; tick++) updateGame(game, {}, () => 0.5);
    expect(goblin.x).toBeLessThan(68);
  });

  it('attacks within range on a cooldown without melting player health, and never attacks through a wall', () => {
    const game = arena(160, 60, 50, 45);
    const goblin = spawnGoblin(game, 58, 44, -1);

    updateGame(game, {}, () => 0.5);
    expect(goblin.state).toBe('attack');
    expect(game.player.health).toBe(maxHealth - goblinSpec.attackDamage);

    // during cooldown ticks, player health does not drop further
    for (let tick = 0; tick < goblinSpec.attackCooldown - 1; tick++) {
      updateGame(game, {}, () => 0.5);
    }
    expect(game.player.health).toBe(maxHealth - goblinSpec.attackDamage);

    // once cooldown expires, the next swing lands
    updateGame(game, {}, () => 0.5);
    expect(game.player.health).toBe(maxHealth - goblinSpec.attackDamage * 2);

    // build a stone wall between player and a fresh goblin within attack distance
    const walled = arena(160, 60, 50, 45);
    for (let y = 20; y <= 44; y++) walled.world[y][55] = 'stone';
    spawnGoblin(walled, 60, 44, -1);
    for (let tick = 0; tick < 60; tick++) updateGame(walled, {}, () => 0.5);
    expect(walled.player.health).toBe(maxHealth);
  });

  it('climbs out when buried in painted terrain instead of staying stuck underground', () => {
    const game = arena(160, 80, 20, 60);
    const goblin = spawnGoblin(game, 100, 59, -1);
    paint(game.world, 100, 56, 6, 'dirt');

    updateGame(game, {}, () => 0.5);
    const ex = Math.floor(goblin.x);
    const ey = Math.floor(goblin.y);
    expect(ey).toBeLessThan(56);
    expect(isTerrain(game.world[ey][ex])).toBe(false);
  });
});

describe('damaging and defeating goblins', () => {
  it('applies shotgun npcDamage (not terrainDamage), stops non-piercing pellets on the enemy, and removes defeated goblins', () => {
    const game = arena(240, 60, 30, 45);
    game.activeSlot = game.slots.indexOf('shotgun');
    const goblin = spawnGoblin(game, 70, 44, -1);
    // dirt wall behind the goblin: pellets absorbed by the goblin must not dig the wall behind it
    for (let y = 20; y <= 44; y++) game.world[y][80] = 'dirt';
    goblin.health = 100;
    goblin.maxHealth = 100;

    const stats = shotgunStats(game.shotgun);
    // random = () => 0.5 fires every pellet straight along the aim angle with zero spread
    updateGame(game, { use: true, aim: { x: 70, y: 35 } }, () => 0.5);
    for (let tick = 0; tick < 15 && game.projectiles.length > 0; tick++) {
      updateGame(game, {}, () => 0.5);
    }

    expect(goblin.health).toBe(100 - stats.pellets * stats.npcDamage);
    expect(game.world[35][80]).toBe('dirt');

    // a normal-health goblin dies to a clean close-range shotgun blast and spawns hit effects + particles
    const killLab = arena(240, 60, 30, 45);
    killLab.activeSlot = killLab.slots.indexOf('shotgun');
    spawnGoblin(killLab, 65, 44, -1);
    killLab.effects = [];
    killLab.particles = [];

    updateGame(killLab, { use: true, aim: { x: 65, y: 35 } }, () => 0.5);
    for (let tick = 0; tick < 15 && killLab.projectiles.length > 0; tick++) {
      updateGame(killLab, {}, () => 0.5);
    }
    expect(killLab.enemies).toHaveLength(0);
    expect(killLab.effects.some((effect) => effect.kind === 'hit')).toBe(true);
    expect(killLab.particles.length).toBeGreaterThan(0);
  });

  it('lets piercing pellets pass through an enemy once without hitting the same enemy twice', () => {
    const game = arena(240, 60, 30, 45);
    game.activeSlot = game.slots.indexOf('shotgun');
    game.shotgun.enchantments.barrel = 'piercing';
    const goblin = spawnGoblin(game, 65, 44, -1);
    goblin.health = 200;
    goblin.maxHealth = 200;
    for (let y = 20; y <= 44; y++) game.world[y][90] = 'dirt';

    const stats = shotgunStats(game.shotgun);
    updateGame(game, { use: true, aim: { x: 90, y: 35 } }, () => 0.5);
    for (let tick = 0; tick < 20 && game.projectiles.length > 0; tick++) {
      updateGame(game, {}, () => 0.5);
    }

    // each piercing pellet hits the goblin once, then continues into the dirt wall behind it
    expect(goblin.health).toBe(200 - stats.pellets * stats.npcDamage);
    expect(game.world[35][90]).toBe('empty');
  });

  it('damages goblins with melee swings within reach', () => {
    const game = arena(120, 60, 30, 45);
    game.slots[0] = 'hammer';
    game.activeSlot = 0;
    const goblin = spawnGoblin(game, 32, 44, -1);

    updateGame(game, { use: true, aim: { x: 32, y: 44 } }, () => 0.5);
    expect(goblin.health).toBeLessThan(goblinSpec.maxHealth);
  });
});

describe('slinger goblin', () => {
  const tick = (game: GameState) => updateGame(game, {}, () => 0.5);

  it('keeps one seeded slinger and never respawns a second one', () => {
    const initial = createGame();
    const positions = initial.enemies.map(({ kind, x, y }) => ({ kind, x, y }));
    expect(positions.filter(e => e.kind === 'slinger')).toHaveLength(1);
    regenerate(initial, initial.lab);
    expect(initial.enemies.map(({ kind, x, y }) => ({ kind, x, y }))).toEqual(positions);

    const game = arena(500, 80, 30, 60);
    for (let y = 1; y < 60; y++) game.world[y][160] = 'stone';
    for (const column of [0.6, 0.85]) {
      game.goblinRespawnTicks = goblinRespawn.intervalTicks - 1;
      const rolls = [column, 0, 0];
      updateGame(game, {}, () => rolls.shift() ?? 0);
    }
    expect(game.enemies.map(e => e.kind)).toEqual(['slinger', 'melee']);
  });

  it('approaches, retreats without striking, and stops throwing behind cover even when alerted', () => {
    const game = arena(240, 80, 30, 60);
    const enemy = spawnGoblin(game, 160, 59, -1, 'slinger');
    tick(game);
    expect(enemy.x).toBeLessThan(160);
    game.player.x = 150;
    const before = enemy.x;
    tick(game);
    expect(enemy.x).toBeGreaterThan(before);
    expect(game.player.health).toBe(maxHealth);
    game.player.x = 70;
    for (let y = 1; y < 60; y++) game.world[y][100] = 'stone';
    tick(game);
    expect(game.enemyStones).toHaveLength(0);
    game.world.forEach(row => { row[100] = 'empty'; });
    tick(game);
    expect(game.enemyStones).toHaveLength(1);
    expect(enemy.attackTicks).toBeGreaterThan(0);
    expect(enemy.attackCooldown).toBe(slingerSpec.attackCooldown);
  });

  it('arcs up then down and triggers damage and blinking on contact', () => {
    const game = arena(240, 80, 30, 60);
    spawnGoblin(game, 120, 59, -1, 'slinger');
    tick(game);
    const stone = game.enemyStones[0];
    const start = stone.y;
    for (let i = 0; i < 22; i++) tick(game);
    expect(stone.y).toBeLessThan(start);
    for (let i = 0; i < 30 && game.enemyStones.length; i++) tick(game);
    expect(stone.vy).toBeGreaterThan(0);
    expect(game.enemyStones).toHaveLength(0);
    expect(game.player.health).toBe(maxHealth - slingerSpec.damage);
    expect(game.player.blinkTicks).toBeGreaterThan(0);
  });

  it('hits a single-cell wall, respects hardness and does not collect wood', () => {
    const game = arena(240, 80, 30, 60);
    const wood = game.inventory.wood;
    game.world[40][90] = 'wood';
    game.world[41][90] = 'stone';
    game.world[39][90] = 'dirt';
    game.enemyStones.push({ x: 92, y: 40, vx: -4, vy: 0, age: 0 });
    tick(game);
    expect(game.enemyStones).toHaveLength(0);
    expect(game.world[40][90]).toBe('empty');
    expect(game.world[39][90]).toBe('empty');
    expect(game.world[41][90]).toBe('stone');
    expect(game.inventory.wood).toBe(wood);
  });

  it('ignores allies and the merchant and misses a moving player', () => {
    const game = arena(240, 80, 30, 60);
    spawnGoblin(game, 120, 59, -1, 'slinger');
    tick(game);
    const ally = spawnGoblin(game, 110, 59);
    game.merchant.x = 110;
    game.merchant.y = 59;
    game.player.x = 180;
    for (let i = 0; i < 10; i++) tick(game);
    expect(game.enemyStones[0].x).toBeLessThan(105);
    expect(ally.health).toBe(goblinSpec.maxHealth);
    for (let i = 0; i < 60; i++) tick(game);
    expect(game.enemyStones).toHaveLength(0);
    expect(game.player.health).toBe(maxHealth);
  });

  it('drops the same gold as a melee goblin', () => {
    function drops(kind: 'melee' | 'slinger') {
      const game = arena(240, 60, 30, 45);
      game.activeSlot = game.slots.indexOf('shotgun');
      spawnGoblin(game, 65, 44, -1, kind);
      updateGame(game, { use: true, aim: { x: 65, y: 35 } }, () => 0.5);
      for (let i = 0; i < 15 && game.enemies.length; i++) tick(game);
      expect(game.enemies).toHaveLength(0);
      return game.nuggets.map(n => n.value);
    }
    const gold = drops('slinger');
    expect(gold.length).toBeGreaterThan(0);
    expect(gold).toEqual(drops('melee'));
  });
});

describe('elite goblins', () => {
  it('keeps at most one elite in seeded groups and respawns', () => {
    let foundElite = false;
    for (let seed = 1; seed <= 30; seed++) {
      const game = createGame(480, 100, { seed, density: 0.55 });
      const elites = game.enemies.filter((enemy) => enemy.elite);
      expect(elites.length).toBeLessThanOrEqual(eliteSpec.count);
      foundElite ||= elites.length === 1;
      expect(game.enemies.filter((enemy) => enemy.kind === 'slinger')).toHaveLength(1);
    }
    expect(foundElite).toBe(true);

    const game = arena(400, 80, 30, 60);
    for (let y = 1; y < 60; y++) game.world[y][160] = 'stone';
    game.goblinRespawnTicks = goblinRespawn.intervalTicks - 1;
    const rolls = [0.6, 0, 0, 0];
    updateGame(game, {}, () => rolls.shift() ?? 0);
    expect(game.enemies).toHaveLength(1);
    expect(game.enemies[0].elite).toBe(true);
    game.goblinRespawnTicks = goblinRespawn.intervalTicks - 1;
    updateGame(game, {}, () => 0);
    expect(game.enemies.filter((enemy) => enemy.elite)).toHaveLength(1);
    expect(game.enemies.filter((enemy) => enemy.kind === 'slinger')).toHaveLength(1);
  });

  it('has more health, heavier melee and stone attacks, and a larger gold reward', () => {
    const melee = arena(160, 60, 50, 45);
    const eliteMelee = spawnGoblin(melee, 58, 44, -1, 'melee', true);
    expect(eliteMelee.maxHealth).toBe(goblinSpec.maxHealth * eliteSpec.healthMultiplier);
    updateGame(melee, {}, () => 0.5);
    expect(melee.player.health).toBe(maxHealth - goblinSpec.attackDamage * eliteSpec.attackMultiplier);

    const slinger = arena(240, 80, 30, 60);
    spawnGoblin(slinger, 120, 59, -1, 'slinger', true);
    updateGame(slinger, {}, () => 0.5);
    expect(slinger.enemyStones[0].damage).toBe(slingerSpec.damage * eliteSpec.attackMultiplier);

    const dropValue = (elite: boolean): number => {
      const game = arena(240, 60, 30, 45);
      game.activeSlot = game.slots.indexOf('gun');
      const enemy = spawnGoblin(game, 65, 44, -1, 'melee', elite);
      enemy.health = 10;
      updateGame(game, { use: true, aim: { x: 65, y: 35 } }, () => 0.5);
      for (let tick = 0; tick < 20 && game.enemies.length; tick++) updateGame(game, {}, () => 0.5);
      return game.nuggets.reduce((total, nugget) => total + nugget.value, 0);
    };
    expect(dropValue(true)).toBeGreaterThan(dropValue(false));
  });
});
