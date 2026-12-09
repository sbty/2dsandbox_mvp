export type Cell = 'empty' | 'dirt' | 'sand' | 'stone' | 'moss' | 'wood' | 'ore' | 'water' | 'gas' | 'fire';
export type Item = 'wood' | 'ore' | 'grain' | 'bomb' | 'ale' | 'weapon';
export type PlayerMotion = 'idle' | 'walk' | 'jump' | 'attack' | 'hurt';
export type WeaponId = 'pickaxe' | 'hammer' | 'bomb' | 'gun' | 'sling' | 'water' | 'sand' | 'gas' | 'fire';

export type Inventory = Record<Item, number>;

export interface Player {
  x: number;
  y: number;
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
  /** ticks left of the hurt pose after taking damage */
  hurtTicks: number;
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
export type EffectKind = 'explode' | 'hit' | 'dig' | 'pickup';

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
}

/** terrain generator settings: seed, and density = share of the lab filled with terrain (0-1) */
export interface LabSettings {
  seed: number;
  density: number;
}

export interface GameState {
  world: Cell[][];
  player: Player;
  inventory: Inventory;
  particles: Particle[];
  effects: Effect[];
  projectiles: Projectile[];
  /** weapon in each slot (null = empty slot) */
  slots: Array<WeaponId | null>;
  activeSlot: number;
  /** ticks until the active weapon can be used again */
  cooldown: number;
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
