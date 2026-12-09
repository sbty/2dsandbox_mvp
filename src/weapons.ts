import type { Cell, WeaponId } from './model';

export interface WeaponSpec {
  name: string;
  /** melee hits the aimed spot directly; projectiles fly from the player towards the aim; place pours a material at the aim */
  kind: 'melee' | 'projectile' | 'place';
  /** material poured by place items */
  cell?: Cell;
  /** ticks between uses */
  cooldown: number;
  /** melee reach in player-size units (world height / 60) */
  reach: number;
  /** cells broken around the impact */
  radius: number;
  /** breaks materials up to this hardness (dirt/sand/wood 1, ore 2, stone/moss 3) */
  power: number;
  /** direct damage dealt to an enemy (bombs deal blast damage instead; shotgun pellets carry their own npcDamage) */
  npcDamage: number;
  /** projectile speed in cells per tick and downward pull per tick */
  speed: number;
  gravity: number;
}

export const weapons: Record<WeaponId, WeaponSpec> = {
  pickaxe: { name: 'つるはし', kind: 'melee', cooldown: 10, reach: 3, radius: 3, power: 2, npcDamage: 10, speed: 0, gravity: 0 },
  hammer: { name: 'ハンマー', kind: 'melee', cooldown: 18, reach: 2.5, radius: 4, power: 3, npcDamage: 18, speed: 0, gravity: 0 },
  bomb: { name: '爆弾', kind: 'projectile', cooldown: 40, reach: 0, radius: 14, power: 3, npcDamage: 0, speed: 4, gravity: 0.12 },
  gun: { name: '銃', kind: 'projectile', cooldown: 6, reach: 0, radius: 1, power: 3, npcDamage: 12, speed: 9, gravity: 0 },
  // the shotgun's real numbers come from its parts (shotgun.ts); this row is the slot's label and fallback
  shotgun: { name: 'ショットガン', kind: 'projectile', cooldown: 42, reach: 0, radius: 1, power: 2, npcDamage: 6, speed: 8.5, gravity: 0.03 },
  sling: { name: '投石', kind: 'projectile', cooldown: 16, reach: 0, radius: 2, power: 2, npcDamage: 10, speed: 5, gravity: 0.1 },
  water: { name: '水', kind: 'place', cell: 'water', cooldown: 2, reach: 6, radius: 3, power: 0, npcDamage: 0, speed: 0, gravity: 0 },
  sand: { name: '砂', kind: 'place', cell: 'sand', cooldown: 2, reach: 6, radius: 3, power: 0, npcDamage: 0, speed: 0, gravity: 0 },
  gas: { name: '可燃性ガス', kind: 'place', cell: 'gas', cooldown: 2, reach: 6, radius: 3, power: 0, npcDamage: 0, speed: 0, gravity: 0 },
  fire: { name: '火', kind: 'place', cell: 'fire', cooldown: 4, reach: 6, radius: 2, power: 0, npcDamage: 0, speed: 0, gravity: 0 },
};

export const weaponIds = Object.keys(weapons) as WeaponId[];
export const maxSlots = 9;
export const defaultSlots: Array<WeaponId | null> = ['pickaxe', 'hammer', 'bomb', 'gun', 'shotgun', 'water', 'sand', 'gas', 'fire'];
