import { clearLab, createGame, updateGame } from '../src/game';
import type { GameState } from '../src/model';
import { defaultShotgunBuild, shotgunBase, shotgunStats } from '../src/shotgun';
import { describe, expect, it } from 'vitest';

/** an empty lab (border only) with the player standing on a cell of dirt at (x, y), shotgun in slot 1 */
function shotgunLab(width: number, height: number, x: number, y: number): GameState {
  const game = createGame(width, height);
  clearLab(game, false);
  game.player.x = x;
  game.player.y = y;
  game.world[y + 1][x] = 'dirt';
  game.slots[0] = 'shotgun';
  game.activeSlot = 0;
  return game;
}

describe('shotgun stats from parts', () => {
  it('returns the base stats for the standard build', () => {
    const stats = shotgunStats(defaultShotgunBuild());
    expect(stats.pellets).toBe(shotgunBase.pellets);
    expect(stats.spread).toBeCloseTo(shotgunBase.spread);
    expect(stats.cooldown).toBe(shotgunBase.cooldown);
    expect(stats.burst).toBe(1);
    expect(stats.incendiary).toBe(false);
  });

  it('long barrel tightens spread, speeds pellets and breaks stone, at a cost', () => {
    const stats = shotgunStats({ ...defaultShotgunBuild(), barrel: 'long' });
    expect(stats.spread).toBeLessThan(shotgunBase.spread * 0.6);
    expect(stats.speed).toBeGreaterThan(shotgunBase.speed);
    expect(stats.power).toBe(3);
    expect(stats.pellets).toBe(shotgunBase.pellets - 2);
    expect(stats.cooldown).toBeGreaterThan(shotgunBase.cooldown);
  });

  it('short barrel adds pellets and spread but loses range', () => {
    const stats = shotgunStats({ ...defaultShotgunBuild(), barrel: 'short' });
    expect(stats.pellets).toBe(shotgunBase.pellets + 4);
    expect(stats.spread).toBeGreaterThan(shotgunBase.spread * 1.5);
    expect(stats.range).toBeLessThan(shotgunBase.range);
    expect(stats.recoil).toBeGreaterThan(shotgunBase.recoil);
  });

  it('burst trigger fires three shots with a long reload', () => {
    const stats = shotgunStats({ ...defaultShotgunBuild(), trigger: 'burst' });
    expect(stats.burst).toBe(3);
    expect(stats.cooldown).toBeGreaterThan(shotgunBase.cooldown);
  });

  it('recoil pad and stock tame recoil; light grip keeps movement', () => {
    const pad = shotgunStats({ ...defaultShotgunBuild(), grip: 'pad' });
    expect(pad.recoil).toBeLessThan(shotgunBase.recoil * 0.6);
    const light = shotgunStats({ ...defaultShotgunBuild(), grip: 'light' });
    expect(light.moveWhileFiring).toBeGreaterThan(shotgunBase.moveWhileFiring);
    expect(light.handling).toBeLessThan(shotgunBase.handling);
  });

  it('enchantments trade npcDamage against terrainDamage', () => {
    const build = defaultShotgunBuild();
    const excavating = shotgunStats({ ...build, enchantments: { barrel: 'excavating' } });
    expect(excavating.terrainDamage).toBe(shotgunBase.terrainDamage + 1);
    expect(excavating.npcDamage).toBeLessThan(shotgunBase.npcDamage);
    const hunter = shotgunStats({ ...build, enchantments: { barrel: 'hunter' } });
    expect(hunter.npcDamage).toBeGreaterThan(shotgunBase.npcDamage * 1.5);
    expect(hunter.terrainDamage).toBeLessThan(shotgunBase.terrainDamage);
  });

  it('enchantments and modifiers stack on top of parts', () => {
    const stats = shotgunStats({
      barrel: 'long', trigger: 'rapid', grip: 'stock',
      enchantments: { barrel: 'piercing', trigger: 'lightweight' },
      modifiers: { grip: 'precise' },
    });
    expect(stats.pierce).toBe(1);
    expect(stats.spread).toBeLessThan(shotgunBase.spread * 0.45);
    expect(stats.cooldown).toBeLessThan(shotgunBase.cooldown);
  });
});

describe('firing the shotgun', () => {
  it('sits next to the gun in the default slots', () => {
    const game = createGame(80, 60);
    expect(game.slots.indexOf('shotgun')).toBe(game.slots.indexOf('gun') + 1);
    expect(game.slots).toHaveLength(9);
  });

  it('spawns a cone of pellets within the spread', () => {
    const game = shotgunLab(200, 60, 20, 30);
    let seed = 42;
    const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    updateGame(game, { use: true, aim: { x: 120, y: 18 } }, random);
    const pellets = game.projectiles.filter((shot) => shot.weapon === 'shotgun');
    expect(pellets).toHaveLength(shotgunBase.pellets);
    for (const pellet of pellets) {
      const angle = Math.atan2(pellet.vy, pellet.vx);
      expect(Math.abs(angle)).toBeLessThanOrEqual(shotgunBase.spread + 0.001);
      expect(pellet.npcDamage).toBe(shotgunBase.npcDamage);
      expect(pellet.terrainDamage).toBe(shotgunBase.terrainDamage);
    }
    expect(game.effects.some((effect) => effect.kind === 'flash')).toBe(true);
    expect(game.cooldown).toBeGreaterThan(0);
  });

  it('kicks the player back opposite the aim and slows handling', () => {
    const game = shotgunLab(240, 480, 120, 400);
    for (let x = 1; x < 239; x++) game.world[401][x] = 'dirt';
    const startX = game.player.x;
    updateGame(game, { use: true, aim: { x: 220, y: 388 } }, () => 0.5);
    expect(game.player.velocityX).toBeLessThan(0);
    expect(game.player.slowTicks).toBeGreaterThan(0);
    for (let index = 0; index < 10; index++) updateGame(game, {}, () => 0.5);
    expect(game.player.x).toBeLessThan(startX - 1);
  });

  it('burst trigger fires its shots over time, then reloads', () => {
    const game = shotgunLab(300, 60, 20, 30);
    game.shotgun.trigger = 'burst';
    let shots = 0;
    updateGame(game, { use: true, aim: { x: 200, y: 18 } }, () => 0.5);
    shots += game.projectiles.length;
    for (let index = 0; index < 30; index++) {
      const before = game.projectiles.length;
      updateGame(game, { aim: { x: 200, y: 18 } }, () => 0.5);
      shots += Math.max(0, game.projectiles.length - before);
    }
    expect(shots).toBe(3 * shotgunBase.pellets);
    expect(game.burst).toBeNull();
    expect(game.cooldown).toBeGreaterThan(shotgunBase.cooldown);
  });

  it('pellets break dirt but not stone; the long barrel breaks stone', () => {
    const wall = (barrel: 'standard' | 'long'): GameState => {
      const game = shotgunLab(200, 60, 20, 30);
      game.shotgun.barrel = barrel;
      for (let y = 1; y < 59; y++) { game.world[y][80] = 'dirt'; game.world[y][120] = 'stone'; }
      updateGame(game, { use: true, aim: { x: 150, y: 18 } }, () => 0.5);
      for (let index = 0; index < 40 && game.projectiles.length > 0; index++) updateGame(game, {}, () => 0.5);
      return game;
    };
    const standard = wall('standard');
    expect(standard.world[18][80]).toBe('empty');
    expect(standard.world[18][120]).toBe('stone');
    const long = wall('long');
    expect(long.world[18][120]).toBe('empty');
  });

  it('piercing pellets pass through a thin wall', () => {
    const game = shotgunLab(200, 60, 20, 30);
    game.shotgun.enchantments.barrel = 'piercing';
    for (let y = 1; y < 59; y++) { game.world[y][60] = 'dirt'; game.world[y][100] = 'stone'; }
    updateGame(game, { use: true, aim: { x: 150, y: 18 } }, () => 0.5);
    for (let index = 0; index < 40 && game.projectiles.length > 0; index++) updateGame(game, {}, () => 0.5);
    expect(game.world[18][60]).toBe('empty');
    // pellets reached the stone wall and dug at it (hit effects there), stone itself holds
    expect(game.world[18][100]).toBe('stone');
    expect(game.effects.length + game.particles.length).toBeGreaterThan(0);
  });

  it('incendiary pellets light gas at the impact', () => {
    const game = shotgunLab(200, 60, 20, 30);
    game.shotgun.enchantments.barrel = 'incendiary';
    for (let y = 1; y < 59; y++) game.world[y][80] = 'dirt';
    for (let y = 10; y < 26; y++) for (let x = 72; x < 80; x++) game.world[y][x] = 'gas';
    updateGame(game, { use: true, aim: { x: 80, y: 18 } }, () => 0.5);
    for (let index = 0; index < 15; index++) updateGame(game, {}, () => 0.5);
    const burning = game.world.flat().some((cell) => cell === 'fire');
    expect(burning).toBe(true);
  });
});
