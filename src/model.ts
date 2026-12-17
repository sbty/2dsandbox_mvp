export type Cell = 'empty' | 'dirt' | 'sand' | 'stone' | 'moss' | 'wood' | 'ore' | 'water' | 'gas' | 'fire' | 'smoke';
export type Item = 'wood' | 'ore' | 'grain' | 'bomb' | 'ale' | 'weapon';
export type PlayerMotion = 'idle' | 'walk' | 'jump' | 'attack' | 'hurt';
export type EnemyState = 'wander' | 'chase' | 'attack';
export type EnemyMotion = 'idle' | 'walk' | 'attack' | 'hurt';
export type WeaponId = 'pickaxe' | 'hammer' | 'bomb' | 'gun' | 'shotgun' | 'sling' | 'water' | 'sand' | 'gas' | 'fire';

/** shotgun part slots (wiki decision: barrel = range/spread/penetration, trigger = fire rate/burst/reload,
 * grip = recoil control/handling/movement while firing). Each slot holds a base part and may also
 * carry one enchantment and one additional modifier. */
export type PartSlot = 'barrel' | 'trigger' | 'grip';
export type BarrelId = 'standard' | 'long' | 'short' | 'heavy';
export type TriggerId = 'standard' | 'rapid' | 'burst' | 'hair';
export type GripId = 'standard' | 'pad' | 'light' | 'stock';
export type EnchantmentId = 'incendiary' | 'piercing' | 'excavating' | 'hunter' | 'lightweight' | 'extraPellets';
export type ModifierId = 'precise' | 'hotLoad' | 'steady';

export interface ShotgunBuild {
  barrel: BarrelId;
  trigger: TriggerId;
  grip: GripId;
  enchantments: Partial<Record<PartSlot, EnchantmentId>>;
  modifiers: Partial<Record<PartSlot, ModifierId>>;
}

export type Inventory = Record<Item, number>;

/** passive upgrades bought from the merchant with gold (see shop.ts for the table) */
export type TalentId = 'vitality' | 'swift' | 'jump' | 'lantern' | 'recoil' | 'digging';

/** a gold nugget dropped by a dead enemy: falls, lands, and is picked up by touching it */
export interface GoldNugget {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** gold gained on pickup */
  value: number;
  age: number;
}

/** the merchant NPC standing near the spawn point; invulnerable and never attacks */
export interface Merchant {
  x: number;
  y: number;
  velocityY: number;
  facing: -1 | 1;
}

/** one shotgun part for sale: a base part for a slot, maybe with an enchantment and a modifier */
export interface PartOffer {
  slot: PartSlot;
  part: BarrelId | TriggerId | GripId;
  enchantment?: EnchantmentId;
  modifier?: ModifierId;
  price: number;
}

export interface Player {
  x: number;
  y: number;
  velocityX: number;
  velocityY: number;
  facing: -1 | 1;
  motion: PlayerMotion;
  motionFrame: number;
  animationTick: number;
  attackTicks: number;
  speed: number;
  aleTicks: number;
  weaponLevel: number;
  health: number;
  /** raised by the vitality talent; health refills to this on respawn */
  maxHealth: number;
  /** ticks left of the hurt pose after taking damage */
  hurtTicks: number;
  /** ticks left of the damage blink (visual only for now; a future invincibility window can key off this) */
  blinkTicks: number;
  /** ticks left of the post-shot handling slowdown, and its speed multiplier */
  slowTicks: number;
  slowFactor: number;
}

export interface EnemyStone {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  /** elite slingers throw a heavier stone; omitted stones keep the normal damage */
  damage?: number;
}

export interface Enemy {
  kind: 'melee' | 'slinger';
  /** elite status is independent from the melee/slinger combat role */
  elite: boolean;
  id: number;
  x: number;
  y: number;
  velocityY: number;
  facing: -1 | 1;
  health: number;
  maxHealth: number;
  state: EnemyState;
  wanderMove: -1 | 0 | 1;
  wanderTicks: number;
  alertTicks: number;
  attackCooldown: number;
  attackTicks: number;
  hurtTicks: number;
  animationTick: number;
  motion: EnemyMotion;
  motionFrame: number;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  color: string;
  kind: ParticleKind;
}

export type ParticleKind = 'dirt' | 'rock' | 'ore' | 'spark' | 'ember';
export type EffectKind = 'explode' | 'hit' | 'dig' | 'pickup' | 'flash';

export interface Effect {
  kind: EffectKind;
  x: number;
  y: number;
  age: number;
  material: Cell;
}

export interface Projectile {
  weapon: WeaponId;
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  /** shotgun pellets carry their own stats because parts change them; other shots use the weapon table.
   * npcDamage and terrainDamage are separate on purpose (wiki decision): a load can be strong
   * against enemies without becoming a digging tool, or the reverse. */
  npcDamage?: number;
  terrainDamage?: number;
  /** hardest material the pellet breaks (see lab hardness) */
  power?: number;
  /** terrain hits the pellet passes through before stopping */
  pierce?: number;
  /** ticks before the pellet dies of old age (its range) */
  maxAge?: number;
  gravity?: number;
  incendiary?: boolean;
  /** enemy ids already hit by a piercing shot so it does not damage the same target twice */
  hitEnemies?: number[];
}

/** terrain generator settings: seed, and density = share of the lab filled with terrain (0-1) */
export interface LabSettings {
  seed: number;
  density: number;
}

/** a natural rock fissure that slowly seeps water into an adjacent cavity up to a finite cap */
export interface WaterSpring {
  x: number;
  y: number;
  outX: number;
  outY: number;
  remaining: number;
}

export interface GameState {
  world: Cell[][];
  springs: WaterSpring[];
  player: Player;
  enemies: Enemy[];
  nextEnemyId: number;
  /** simulation ticks since the last goblin respawn attempt or terrain reset */
  goblinRespawnTicks: number;
  /** gold collected from nuggets, spent at the merchant */
  gold: number;
  nuggets: GoldNugget[];
  merchant: Merchant;
  /** owned talent levels (0 = not bought) */
  talents: Record<TalentId, number>;
  /** merchant shop: whether the panel is open, and the parts currently for sale */
  shop: { open: boolean; offers: PartOffer[] };
  inventory: Inventory;
  particles: Particle[];
  effects: Effect[];
  projectiles: Projectile[];
  enemyStones: EnemyStone[];
  /** weapon in each slot (null = empty slot) */
  slots: Array<WeaponId | null>;
  activeSlot: number;
  /** ticks until the active weapon can be used again */
  cooldown: number;
  /** the shotgun's current part build */
  shotgun: ShotgunBuild;
  /** burst fire in progress: shots left and ticks until the next one */
  burst: { left: number; timer: number } | null;
  lab: LabSettings;
  /** simulation ticks since the start (drives the falling-sand update order) */
  tick: number;
  message: string;
}

export interface GameInput {
  moveX?: number;
  jump?: boolean;
  gather?: boolean;
  /** use the weapon in the active slot towards aim */
  use?: boolean;
  drink?: boolean;
  selectSlot?: number;
  cycleSlot?: -1 | 1;
  aim?: { x: number; y: number };
}
/** Collision rectangle measured in cells from the centre of the feet. */
export const playerBody = { halfWidth: 3, height: 20 } as const;
