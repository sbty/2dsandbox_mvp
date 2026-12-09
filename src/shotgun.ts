import type { BarrelId, EnchantmentId, GripId, ModifierId, ShotgunBuild, TriggerId } from './model';

/**
 * Shotgun parts (wiki decision, concepts/shotgun-parts): three slots, each a base part that may
 * also carry an enchantment and an additional modifier. Barrel changes range/spread/penetration,
 * trigger changes fire rate/burst/reload, grip changes recoil/handling/movement while firing.
 * Ammunition keeps npcDamage and terrainDamage separate. Parts will come from NPC trade, elite
 * encounters and boss rewards; until those exist the lab panel swaps them freely.
 * This is a balancing-critical system, so every part trades something away.
 */

export interface ShotgunStats {
  /** pellets per shot */
  pellets: number;
  /** half-angle of the pellet cone, radians */
  spread: number;
  /** pellet speed, cells per tick */
  speed: number;
  /** downward pull per tick */
  gravity: number;
  /** cells a pellet flies before dying */
  range: number;
  /** ticks between shots (after a burst: the reload) */
  cooldown: number;
  /** shots per trigger pull */
  burst: number;
  /** ticks between burst shots */
  burstInterval: number;
  /** knockback velocity on the player, opposite the aim (at lab scale) */
  recoil: number;
  /** ticks of handling slowdown after firing */
  handling: number;
  /** movement speed multiplier during the handling slowdown */
  moveWhileFiring: number;
  /** damage per pellet against enemies (none yet; kept for when they arrive) */
  npcDamage: number;
  /** digging strength per pellet: impact breaks a circle of about this radius */
  terrainDamage: number;
  /** hardest material a pellet breaks (dirt/sand/wood 1, ore 2, stone/moss 3) */
  power: number;
  /** terrain hits a pellet passes through */
  pierce: number;
  incendiary: boolean;
}

export const shotgunBase: ShotgunStats = {
  pellets: 7, spread: 0.14, speed: 8.5, gravity: 0.03, range: 230,
  cooldown: 42, burst: 1, burstInterval: 5,
  recoil: 1.15, handling: 16, moveWhileFiring: 0.55,
  npcDamage: 6, terrainDamage: 1, power: 2, pierce: 0, incendiary: false,
};

/** how a part/enchantment/modifier bends the base stats: multipliers unless noted */
interface StatMods {
  pellets?: number; // additive
  spread?: number;
  speed?: number;
  range?: number;
  cooldown?: number;
  burst?: number; // set
  burstInterval?: number; // set
  recoil?: number;
  handling?: number;
  moveWhileFiring?: number; // additive
  npcDamage?: number;
  terrainDamage?: number; // additive
  power?: number; // additive
  pierce?: number; // additive
  incendiary?: boolean;
}

export interface PartSpec {
  name: string;
  note: string;
  mods: StatMods;
}

export const barrels: Record<BarrelId, PartSpec> = {
  standard: { name: '標準バレル', note: '癖のない標準形', mods: {} },
  long: { name: 'ロングバレル', note: '集弾・高速・岩も貫く。粒は減り間隔は長い', mods: { spread: 0.45, speed: 1.35, range: 1.5, power: 1, pellets: -2, cooldown: 1.3 } },
  short: { name: 'ショートバレル', note: '粒が増えて大きく散る。射程は短く反動は強い', mods: { spread: 1.9, pellets: 4, speed: 0.8, range: 0.55, recoil: 1.3 } },
  heavy: { name: 'ヘビーバレル', note: '地形を大きく削り反動も穏やか。重くて間隔が長い', mods: { terrainDamage: 1, recoil: 0.75, cooldown: 1.15, speed: 0.95 } },
};

export const triggers: Record<TriggerId, PartSpec> = {
  standard: { name: '標準トリガー', note: '単発で確実に', mods: {} },
  rapid: { name: 'ラピッドトリガー', note: '連射が速い代わりに散りやすく反動も増す', mods: { cooldown: 0.55, spread: 1.25, recoil: 1.15 } },
  burst: { name: 'バーストトリガー', note: '3点バースト。撃ち終わりのリロードが長い', mods: { burst: 3, burstInterval: 5, cooldown: 1.6, spread: 0.8 } },
  hair: { name: 'ヘアトリガー', note: '軽い引き金で間隔が短い。反動は跳ねる', mods: { cooldown: 0.72, recoil: 1.25, spread: 1.1 } },
};

export const grips: Record<GripId, PartSpec> = {
  standard: { name: '標準グリップ', note: '標準の握り', mods: {} },
  pad: { name: 'リコイルパッド', note: '反動を大きく吸収する。取り回しは重い', mods: { recoil: 0.45, cooldown: 1.15 } },
  light: { name: 'ライトグリップ', note: '撃ちながらよく動ける。反動は素直に来る', mods: { moveWhileFiring: 0.35, handling: 0.6, recoil: 1.2 } },
  stock: { name: 'ヘビーストック', note: '反動と散りを抑える。撃ったあとの足は重い', mods: { recoil: 0.6, spread: 0.8, moveWhileFiring: -0.15, handling: 1.3 } },
};

export const enchantments: Record<EnchantmentId, PartSpec> = {
  incendiary: { name: '炎上', note: '着弾点に火が付き、ガスにも引火しやすい', mods: { incendiary: true, npcDamage: 1.1 } },
  piercing: { name: '貫通', note: '地形を1枚貫いて飛ぶ。削る力は落ちる', mods: { pierce: 1, terrainDamage: -0.5 } },
  excavating: { name: '掘削', note: '地形を大きく削る。敵への威力は落ちる', mods: { terrainDamage: 1, npcDamage: 0.7 } },
  hunter: { name: '猟師', note: '敵への威力が大きく上がる。地形はあまり削れない', mods: { npcDamage: 1.6, terrainDamage: -0.5 } },
  lightweight: { name: '軽量', note: '間隔が短くなる。反動は少し増す', mods: { cooldown: 0.85, recoil: 1.1 } },
  extraPellets: { name: '増粒', note: 'ペレットが2粒増える。散りも増す', mods: { pellets: 2, spread: 1.15 } },
};

export const modifiers: Record<ModifierId, PartSpec> = {
  precise: { name: '精密', note: '散りが少し収まる', mods: { spread: 0.85 } },
  hotLoad: { name: '強装薬', note: '弾速と威力が上がり、反動も増す', mods: { speed: 1.15, recoil: 1.2, npcDamage: 1.1 } },
  steady: { name: '安定', note: '反動と取り回しが少し良くなる', mods: { recoil: 0.85, handling: 0.85 } },
};

export const defaultShotgunBuild = (): ShotgunBuild => ({
  barrel: 'standard', trigger: 'standard', grip: 'standard', enchantments: {}, modifiers: {},
});

function applyMods(stats: ShotgunStats, mods: StatMods): void {
  if (mods.pellets !== undefined) stats.pellets += mods.pellets;
  if (mods.spread !== undefined) stats.spread *= mods.spread;
  if (mods.speed !== undefined) stats.speed *= mods.speed;
  if (mods.range !== undefined) stats.range *= mods.range;
  if (mods.cooldown !== undefined) stats.cooldown *= mods.cooldown;
  if (mods.burst !== undefined) stats.burst = mods.burst;
  if (mods.burstInterval !== undefined) stats.burstInterval = mods.burstInterval;
  if (mods.recoil !== undefined) stats.recoil *= mods.recoil;
  if (mods.handling !== undefined) stats.handling *= mods.handling;
  if (mods.moveWhileFiring !== undefined) stats.moveWhileFiring += mods.moveWhileFiring;
  if (mods.npcDamage !== undefined) stats.npcDamage *= mods.npcDamage;
  if (mods.terrainDamage !== undefined) stats.terrainDamage += mods.terrainDamage;
  if (mods.power !== undefined) stats.power += mods.power;
  if (mods.pierce !== undefined) stats.pierce += mods.pierce;
  if (mods.incendiary !== undefined) stats.incendiary = mods.incendiary;
}

/** final stats for a build: base, then the three parts, then enchantments, then modifiers */
export function shotgunStats(build: ShotgunBuild): ShotgunStats {
  const stats: ShotgunStats = { ...shotgunBase };
  applyMods(stats, barrels[build.barrel].mods);
  applyMods(stats, triggers[build.trigger].mods);
  applyMods(stats, grips[build.grip].mods);
  for (const slot of ['barrel', 'trigger', 'grip'] as const) {
    const enchantment = build.enchantments[slot];
    if (enchantment) applyMods(stats, enchantments[enchantment].mods);
    const modifier = build.modifiers[slot];
    if (modifier) applyMods(stats, modifiers[modifier].mods);
  }
  stats.pellets = Math.max(1, Math.round(stats.pellets));
  stats.spread = Math.min(0.6, Math.max(0.01, stats.spread));
  stats.cooldown = Math.max(4, Math.round(stats.cooldown));
  stats.burst = Math.max(1, Math.round(stats.burst));
  stats.handling = Math.max(0, Math.round(stats.handling));
  stats.moveWhileFiring = Math.min(1, Math.max(0.1, stats.moveWhileFiring));
  stats.terrainDamage = Math.max(0, stats.terrainDamage);
  stats.power = Math.max(0, Math.round(stats.power));
  stats.pierce = Math.max(0, Math.round(stats.pierce));
  return stats;
}
