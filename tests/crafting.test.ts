import { craft, canCraft, recipes } from '../src/crafting';
import type { Inventory } from '../src/model';
import { describe, expect, it } from 'vitest';

describe('crafting', () => {
  it('requires all ingredients before crafting', () => {
    const inventory: Inventory = { wood: 2, ore: 0, grain: 0, bomb: 0, ale: 0, weapon: 0 };
    expect(canCraft(inventory, recipes.bomb)).toBe(false);
  });

  it('converts ingredients into the chosen recipe output', () => {
    const inventory: Inventory = { wood: 2, ore: 2, grain: 2, bomb: 0, ale: 0, weapon: 0 };
    expect(craft(inventory, recipes.ale)).toEqual({ wood: 2, ore: 2, grain: 0, bomb: 0, ale: 1, weapon: 0 });
  });
});
