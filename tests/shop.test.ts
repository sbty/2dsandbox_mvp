import { buyOffer, buyTalent, clearLab, createGame, nearMerchant, offerEquipped, spawnGoblin, toggleShop, updateGame } from '../src/game';
import { isTerrain } from '../src/fluids';
import { spawnPoint } from '../src/lab';
import type { GameState } from '../src/model';
import { talentPrice } from '../src/shop';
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

describe('gold nuggets', () => {
  it('a dead goblin drops nuggets that pay out gold on touch', () => {
    const game = arena(320, 60, 20, 45);
    const goblin = spawnGoblin(game, 60, 44, -1);
    goblin.health = 10; // one gun bullet (npcDamage 12) kills it
    // constant random: 2 nuggets worth 10 gold each
    updateGame(game, { selectSlot: 3, use: true, aim: { x: 80, y: 35 } }, () => 0.5);
    for (let i = 0; i < 20 && game.enemies.length > 0; i++) updateGame(game, {}, () => 0.5);
    expect(game.enemies).toHaveLength(0);
    expect(game.nuggets).toHaveLength(2);
    expect(game.nuggets.every((n) => n.value === 10)).toBe(true);
    expect(game.gold).toBe(0);

    // walk onto the drop: nuggets are collected and gold increases
    game.player.x = 60;
    for (let i = 0; i < 60 && game.nuggets.length > 0; i++) updateGame(game, {}, () => 0.5);
    expect(game.nuggets).toHaveLength(0);
    expect(game.gold).toBe(20);
  });

  it('nuggets fall, land on terrain, and wait there until touched', () => {
    const game = arena(320, 60, 20, 45);
    game.nuggets.push({ x: 150, y: 10, vx: 0, vy: 0, value: 7, age: 0 });
    for (let i = 0; i < 80; i++) updateGame(game, {}, () => 0.5);
    expect(game.nuggets).toHaveLength(1);
    expect(game.nuggets[0].y).toBeGreaterThan(40);
    expect(game.nuggets[0].y).toBeLessThan(43);
    expect(game.gold).toBe(0);

    game.player.x = 150;
    for (let i = 0; i < 10 && game.nuggets.length > 0; i++) updateGame(game, {}, () => 0.5);
    expect(game.gold).toBe(7);
  });
});

describe('merchant', () => {
  it('stands on solid ground near the spawn point and trades only up close', () => {
    const game = createGame();
    const spawn = spawnPoint(game.world);
    expect(Math.abs(game.merchant.x - spawn.x)).toBeLessThanOrEqual(40);
    expect(isTerrain(game.world[Math.floor(game.merchant.y) + 1][Math.floor(game.merchant.x)])).toBe(true);

    expect(nearMerchant(game)).toBe(true); // player starts at the spawn point
    expect(toggleShop(game, () => 0.5)).toBe(true);
    expect(game.shop.open).toBe(true);
    expect(toggleShop(game, () => 0.5)).toBe(false);

    game.player.x = game.merchant.x + 200;
    expect(nearMerchant(game)).toBe(false);
    expect(toggleShop(game, () => 0.5)).toBe(false);
    expect(game.shop.open).toBe(false);
  });

  it('stocks one part per slot at a sane price', () => {
    const game = createGame();
    expect(game.shop.offers.map((o) => o.slot)).toEqual(['barrel', 'trigger', 'grip']);
    for (const offer of game.shop.offers) {
      expect(offer.price).toBeGreaterThanOrEqual(80);
      expect(offer.price).toBeLessThanOrEqual(220);
      expect(offer.part).not.toBe('standard');
    }
  });
});

describe('buying parts', () => {
  it('paying gold equips the part in its slot and restocks the offer', () => {
    const game = createGame();
    game.gold = 1000;
    const offer = { ...game.shop.offers[0] };
    expect(buyOffer(game, 0, () => 0.5)).toBe(true);
    expect(game.gold).toBe(1000 - offer.price);
    expect(game.shotgun.barrel).toBe(offer.part);
    expect(game.shotgun.enchantments.barrel).toBe(offer.enchantment);
    expect(game.shotgun.modifiers.barrel).toBe(offer.modifier);
    expect(offerEquipped(game, offer)).toBe(true);
    expect(game.shop.offers[0].slot).toBe('barrel'); // restocked with a new roll
  });

  it('cannot buy without enough gold, and the build does not change', () => {
    const game = createGame();
    game.gold = 10;
    const before = { ...game.shotgun };
    expect(buyOffer(game, 1, () => 0.5)).toBe(false);
    expect(game.gold).toBe(10);
    expect(game.shotgun).toEqual(before);
  });
});

describe('talents', () => {
  it('vitality raises max HP and heals; prices grow per level', () => {
    const game = createGame();
    game.gold = 1000;
    game.player.health = 50;
    expect(talentPrice('vitality', 0)).toBe(50);
    expect(buyTalent(game, 'vitality')).toBe(true);
    expect(game.talents.vitality).toBe(1);
    expect(game.player.maxHealth).toBe(120);
    expect(game.player.health).toBe(70);
    expect(game.gold).toBe(950);
    expect(talentPrice('vitality', 1)).toBe(80);
  });

  it('cannot buy a talent without gold or past max level', () => {
    const game = createGame();
    game.gold = 10;
    expect(buyTalent(game, 'swift')).toBe(false);
    expect(game.talents.swift).toBe(0);
    game.gold = 100000;
    game.talents.swift = 5;
    expect(talentPrice('swift', 5)).toBeNull();
    expect(buyTalent(game, 'swift')).toBe(false);
    expect(game.talents.swift).toBe(5);
  });

  it('swift and jump talents change movement', () => {
    const plain = arena(320, 60, 20, 45);
    updateGame(plain, { moveX: 1 }, () => 0.5);
    const swift = arena(320, 60, 20, 45);
    swift.talents.swift = 2;
    updateGame(swift, { moveX: 1 }, () => 0.5);
    expect(plain.player.speed).toBeCloseTo(1);
    expect(swift.player.speed).toBeCloseTo(1.2);

    const jumper = arena(320, 60, 20, 45);
    jumper.talents.jump = 3;
    updateGame(plain, { jump: true }, () => 0.5);
    updateGame(jumper, { jump: true }, () => 0.5);
    expect(jumper.player.velocityY).toBeLessThan(plain.player.velocityY); // stronger upward velocity
  });

  it('recoil talent softens shotgun kickback and digging widens the pickaxe', () => {
    const plain = arena(320, 60, 60, 45);
    updateGame(plain, { selectSlot: 4, use: true, aim: { x: 200, y: 32 } }, () => 0.5);
    const steady = arena(320, 60, 60, 45);
    steady.talents.recoil = 3;
    updateGame(steady, { selectSlot: 4, use: true, aim: { x: 200, y: 32 } }, () => 0.5);
    expect(plain.player.velocityX).toBeLessThan(0);
    expect(Math.abs(steady.player.velocityX)).toBeLessThan(Math.abs(plain.player.velocityX) * 0.7);

    const dig = (level: number): number => {
      const game = arena(320, 60, 60, 45);
      for (let y = 30; y < 45; y++) for (let x = 70; x < 90; x++) game.world[y][x] = 'dirt';
      game.talents.digging = level;
      const before = game.world.flat().filter((c) => c === 'dirt').length;
      // aim within pickaxe reach (reach 3 at this world height, manhattan from the feet)
      game.player.x = 68;
      updateGame(game, { use: true, aim: { x: 70, y: 43 } }, () => 0.5);
      return before - game.world.flat().filter((c) => c === 'dirt').length;
    };
    expect(dig(4)).toBeGreaterThan(dig(0));
  });
});
