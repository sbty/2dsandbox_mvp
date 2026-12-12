import type { BarrelId, EnchantmentId, GripId, ModifierId, PartOffer, PartSlot, TalentId, TriggerId } from './model';

/**
 * Gold economy: enemies drop gold nuggets, the merchant near the spawn point sells shotgun
 * parts and passive talents for gold. Prices are first-pass prototype numbers, kept in these
 * tables so balancing is a one-place edit. A goblin drops on average about 20 gold
 * (1-3 nuggets worth 5-15 each), a part costs roughly 100-220, talents start at 40-60
 * and grow by `priceGrowth` per level.
 */

export const goldDrop = {
  /** nuggets per dead goblin: min..max inclusive */
  minCount: 1,
  maxCount: 3,
  /** gold value of one nugget: min..max inclusive */
  minValue: 5,
  maxValue: 15,
} as const;

/** how close (cells) the player must be to trade with the merchant */
export const merchantRange = { x: 30, y: 26 } as const;

export interface TalentSpec {
  name: string;
  note: string;
  /** price of the first level; each next level multiplies by priceGrowth */
  basePrice: number;
  priceGrowth: number;
  maxLevel: number;
}

export const talents: Record<TalentId, TalentSpec> = {
  vitality: { name: '体力強化', note: '最大HP+20（購入時に20回復）', basePrice: 50, priceGrowth: 1.6, maxLevel: 5 },
  swift: { name: '脚力強化', note: '移動速度+10%', basePrice: 50, priceGrowth: 1.6, maxLevel: 5 },
  jump: { name: '跳躍強化', note: 'ジャンプ力+8%', basePrice: 40, priceGrowth: 1.6, maxLevel: 5 },
  lantern: { name: 'ランタン強化', note: 'ランタンの光が強く広くなる', basePrice: 40, priceGrowth: 1.6, maxLevel: 5 },
  recoil: { name: '反動軽減', note: 'ショットガンの反動-15%', basePrice: 60, priceGrowth: 1.6, maxLevel: 5 },
  digging: { name: '掘削強化', note: 'つるはし・ハンマーの掘削範囲が広がる', basePrice: 60, priceGrowth: 1.6, maxLevel: 5 },
};

export const talentIds = Object.keys(talents) as TalentId[];

/** per-level effect sizes, read by game.ts (movement, jump, recoil, digging) and render.ts (lantern) */
export const talentEffects = {
  vitalityHp: 20,
  swiftSpeed: 0.1, // +10% move speed per level
  jumpPower: 0.08, // +8% jump velocity per level
  lanternLight: 0.15, // +15% lantern intensity and glow radius per level
  recoilCut: 0.85, // recoil multiplier per level
  diggingRadius: 0.5, // +0.5 cells of melee digging radius per level
} as const;

/** price of the next level, or null when already at max level */
export function talentPrice(id: TalentId, level: number): number | null {
  const spec = talents[id];
  if (level >= spec.maxLevel) return null;
  return Math.round((spec.basePrice * spec.priceGrowth ** level) / 10) * 10;
}

const partPools: Record<PartSlot, Array<BarrelId | TriggerId | GripId>> = {
  barrel: ['long', 'short', 'heavy'],
  trigger: ['rapid', 'burst', 'hair'],
  grip: ['pad', 'light', 'stock'],
};
const enchantmentPool: EnchantmentId[] = ['incendiary', 'piercing', 'excavating', 'hunter', 'lightweight', 'extraPellets'];
const modifierPool: ModifierId[] = ['precise', 'hotLoad', 'steady'];

/** part pricing: base part, plus a premium for an enchantment / modifier, with a little jitter */
export const partPrice = { base: 100, enchantment: 60, modifier: 40, jitter: 20 } as const;

function pick<T>(pool: readonly T[], random: () => number): T {
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
}

/** roll one part for sale in a slot: a non-standard base part, often with an enchantment */
export function rollOffer(slot: PartSlot, random: () => number): PartOffer {
  const part = pick(partPools[slot], random);
  const enchantment = random() < 0.5 ? pick(enchantmentPool, random) : undefined;
  const modifier = random() < 0.3 ? pick(modifierPool, random) : undefined;
  const jitter = Math.round((random() * 2 - 1) * partPrice.jitter / 10) * 10;
  const price = partPrice.base + (enchantment ? partPrice.enchantment : 0) + (modifier ? partPrice.modifier : 0) + jitter;
  return { slot, part, enchantment, modifier, price };
}

/** the shop stock: one offer per part slot */
export function rollOffers(random: () => number): PartOffer[] {
  return (['barrel', 'trigger', 'grip'] as const).map((slot) => rollOffer(slot, random));
}
