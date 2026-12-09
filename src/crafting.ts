import type { Inventory, Item } from './model';

export interface Recipe {
  output: Item;
  amount: number;
  ingredients: Array<{ item: Item; amount: number }>;
}

export const recipes: Record<'weapon' | 'bomb' | 'ale', Recipe> = {
  weapon: { output: 'weapon', amount: 1, ingredients: [{ item: 'wood', amount: 2 }, { item: 'ore', amount: 3 }] },
  bomb: { output: 'bomb', amount: 1, ingredients: [{ item: 'wood', amount: 1 }, { item: 'ore', amount: 1 }] },
  ale: { output: 'ale', amount: 1, ingredients: [{ item: 'grain', amount: 2 }] },
};

export function canCraft(inventory: Inventory, recipe: Recipe): boolean {
  return recipe.ingredients.every(({ item, amount }) => inventory[item] >= amount);
}

export function craft(inventory: Inventory, recipe: Recipe): Inventory {
  if (!canCraft(inventory, recipe)) return inventory;
  const next = { ...inventory };
  for (const { item, amount } of recipe.ingredients) next[item] -= amount;
  next[recipe.output] += recipe.amount;
  return next;
}
