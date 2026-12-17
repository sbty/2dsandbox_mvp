import { canCraft, craft, recipes } from './crafting';
import { ignite, isTerrain, stepFluids } from './fluids';
import { clearTerrain, defaultLab, generateTerrain, hardness, mulberry32, spawnPoint } from './lab';
import { playerBody } from './model';
import type { BarrelId, Cell, EffectKind, Enemy, GameInput, GameState, GripId, Inventory, LabSettings, PartOffer, Particle, ParticleKind, Projectile, TalentId, TriggerId, WaterSpring } from './model';
import { goldDrop, merchantRange, rollOffer, rollOffers, talentEffects, talentIds, talentPrice, talents } from './shop';
import { barrels, defaultShotgunBuild, grips, shotgunStats, triggers, type ShotgunStats } from './shotgun';
import { defaultSlots, weapons } from './weapons';

const initialInventory = (): Inventory => ({ wood: 0, ore: 0, grain: 3, bomb: 1, ale: 1, weapon: 0 });
const collectable: Cell[] = ['wood', 'ore'];
const gravity = 0.055;
const jumpVelocity = -0.72;
/** the player walks up bumps this many cells high */
const stepHeight = 4;
const playerCollision = { groundProbe: 0.05, verticalStepsPerCell: 2, contactIterations: 16 };
/** projectiles leave from the player's chest, this far above the feet */
const chestHeight = 12;
/** in water: share of gravity felt, drag on vertical speed, and swim stroke strength (of a jump) */
const buoyancy = { gravity: 0.25, drag: 0.9, stroke: 0.5 };
export const maxHealth = 100;
/** damage per tick while touching fire, and the most a blast can deal right at its centre (falls off to 0 at twice its radius) */
const damage = { fire: 0.4, bomb: 45, gasBlast: 12 };
/** damage blink: how long the player sprite blinks after taking damage, and the on/off interval (60 ticks = 1 second) */
export const damageBlink = { durationTicks: 30, intervalTicks: 4 };
const gasBlastRadius = 3;
/** embers drifting up from fire: spawn chance per sampled fire cell, and the particle cap */
const emberSpawnChance = 0.2;
const maxParticles = 500;
/** ale: ticks the speed boost lasts (60 ticks = 1 second) */
export const aleTicks = 600;
/** melee swing animation: total duration in ticks and number of sprite frames (8..11 in player.png) */
export const attackAnimTicks = 8;
export const attackAnimFrames = 4;
/** ticks each effect stays on screen */
export const effectTicks: Record<EffectKind, number> = { explode: 20, hit: 6, dig: 10, pickup: 16, flash: 4 };

/** tuning table for lab goblins (positions and ranges in world cells; speeds match player speed units) */
export const goblinSpec = {
  count: 3,
  halfWidth: 4,
  height: 16,
  chestHeight: 9,
  maxHealth: 30,
  wanderSpeed: 0.35,
  chaseSpeed: 0.65,
  stepHeight: 4,
  jumpVelocity: -0.68,
  senseRange: 140,
  attackRange: 14,
  attackDamage: 12,
  attackCooldown: 45,
  attackAnimTicks: 14,
  alertMemoryTicks: 90,
  wanderMinTicks: 35,
  wanderMaxTicks: 95,
  minSpawnDistance: 140,
  minEnemyGap: 48,
} as const;

export const slingerSpec = {
  count: 1, respawnChance: 0.4, maxHealth: 30,
  minRange: 70, maxRange: 110, attackCooldown: 150,
  speed: 2, gravity: 0.06, damage: 8, lifetime: 120,
  radius: 2, power: 1,
} as const;

/** tuning table for the rare elite variant; it keeps the normal enemy body and AI */
export const eliteSpec = {
  count: 1,
  initialChance: 0.35,
  respawnChance: 0.15,
  healthMultiplier: 3,
  attackMultiplier: 1.5,
  speedMultiplier: 1.15,
  gold: { minCount: 3, maxCount: 6, valueMultiplier: 1.25 },
} as const;

/** 25 seconds at 60 ticks/s; one enemy per attempt, capped by goblinSpec.count. */
export const goblinRespawn = { intervalTicks: 1500, minMerchantDistance: 64, columnAttempts: 24 } as const;

function scaleOf(game: GameState): number {
  return Math.max(1, Math.floor(game.world.length / 60));
}

/** the lab: a closed room (stone border) filled by the terrain generator, player at the spawn point */
export function createGame(width = 768, height = 480, settings: LabSettings = defaultLab): GameState {
  const world = Array.from({ length: height }, () => Array.from({ length: width }, (): Cell => 'empty'));
  const springs: WaterSpring[] = [];
  generateTerrain(world, settings, springs);
  const spawn = spawnPoint(world);
  const game: GameState = {
    world,
    springs,
    player: { x: spawn.x, y: spawn.y, velocityX: 0, velocityY: 0, facing: 1, motion: 'idle', motionFrame: 0, animationTick: 0, attackTicks: 0, speed: 1, aleTicks: 0, weaponLevel: 0, health: maxHealth, maxHealth, hurtTicks: 0, blinkTicks: 0, slowTicks: 0, slowFactor: 1 },
    enemies: [], nextEnemyId: 1, goblinRespawnTicks: 0,
    gold: 0, nuggets: [],
    merchant: { x: spawn.x, y: spawn.y, velocityY: 0, facing: -1 },
    talents: Object.fromEntries(talentIds.map((id) => [id, 0])) as Record<TalentId, number>,
    shop: { open: false, offers: rollOffers(mulberry32(settings.seed * 104729 + 7)) },
    inventory: initialInventory(), particles: [], effects: [], projectiles: [], enemyStones: [],
    slots: [...defaultSlots], activeSlot: 0, cooldown: 0, shotgun: defaultShotgunBuild(), burst: null, lab: { ...settings }, tick: 0,
    message: '実験室: 右ドラッグで地形を描く。数字キー / ホイールで武器を切り替え。',
  };
  spawnEnemies(game);
  placeMerchant(game);
  return game;
}

function hurt(game: GameState, amount: number): void {
  if (amount <= 0) return;
  game.player.health = Math.max(0, game.player.health - amount);
  game.player.hurtTicks = Math.max(game.player.hurtTicks, 10);
  game.player.blinkTicks = damageBlink.durationTicks;
  if (game.player.health > 0) return;
  respawn(game);
  game.player.health = game.player.maxHealth;
  game.message = '倒れた… 開始地点に戻ります。';
}

/** blast damage to the player and nearby enemies: full at the centre, none beyond twice the blast radius */
function blastDamage(game: GameState, x: number, y: number, radius: number, most: number, random: () => number): void {
  const d = Math.hypot(game.player.x - x, game.player.y - chestHeight - y);
  hurt(game, most * Math.max(0, 1 - d / (2 * radius)));
  for (const enemy of game.enemies) {
    const ed = Math.hypot(enemy.x - x, enemy.y - goblinSpec.chestHeight - y);
    const amount = most * Math.max(0, 1 - ed / (2 * radius));
    if (amount > 0) hurtEnemy(game, enemy, amount, x, y, random);
  }
}

/** fire anywhere on the player's body (about 7 cells wide, 20 tall) */
function touchingFire(game: GameState): boolean {
  const px = Math.floor(game.player.x);
  const py = Math.floor(game.player.y);
  for (let y = py - 20; y <= py; y++) for (let x = px - 3; x <= px + 3; x++) if (game.world[y]?.[x] === 'fire') return true;
  return false;
}

function respawn(game: GameState): void {
  const spawn = spawnPoint(game.world);
  game.player.x = spawn.x;
  game.player.y = spawn.y;
  game.player.velocityX = 0;
  game.player.velocityY = 0;
  game.player.blinkTicks = 0;
  game.projectiles = [];
  game.enemyStones = [];
  game.burst = null;
  for (const enemy of game.enemies) enemy.attackCooldown = Math.max(enemy.attackCooldown, 30);
}

/** regenerate the lab with new settings and put the player back at the spawn point */
export function regenerate(game: GameState, settings: LabSettings): void {
  game.lab = { ...settings };
  generateTerrain(game.world, game.lab, game.springs);
  respawn(game);
  spawnEnemies(game);
  game.nuggets = [];
  game.shop.open = false;
  placeMerchant(game);
  game.message = `地形を生成しました（シード ${settings.seed}、密度 ${Math.round(settings.density * 100)}%）。`;
}

export function clearLab(game: GameState, keepFloor: boolean): void {
  clearTerrain(game.world, keepFloor, game.springs);
  game.enemyStones = [];
  game.enemies = [];
  game.goblinRespawnTicks = 0;
  game.nuggets = [];
  game.shop.open = false;
  if (keepFloor) respawn(game);
  placeMerchant(game);
  game.message = keepFloor ? '地形を消去しました（床を残す）。' : '地形を消去しました。';
}

function inBounds(game: GameState, x: number, y: number): boolean {
  return y > 0 && y < game.world.length - 1 && x > 0 && x < game.world[0].length - 1;
}

function isSolid(game: GameState, x: number, y: number): boolean {
  return !inBounds(game, x, y) || isTerrain(game.world[y][x]);
}

/** whether a body rectangle anchored at foot (x, y) overlaps any solid terrain cell */
function rectBlocked(game: GameState, x: number, y: number, halfWidth: number, height: number): boolean {
  for (let cy = Math.floor(y + 1 - height); cy < Math.ceil(y + 1); cy++) {
    for (let cx = Math.floor(x - halfWidth); cx < Math.ceil(x + halfWidth + 1); cx++) {
      if (isSolid(game, cx, cy)) return true;
    }
  }
  return false;
}

function bodyBlocked(game: GameState, x: number, y: number): boolean {
  return rectBlocked(game, x, y, playerBody.halfWidth, playerBody.height);
}

function hasLineOfSight(game: GameState, x0: number, y0: number, x1: number, y1: number): boolean {
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
  for (let s = 1; s < steps; s++) {
    const t = s / steps;
    if (isSolid(game, Math.floor(x0 + (x1 - x0) * t), Math.floor(y0 + (y1 - y0) * t))) return false;
  }
  return true;
}

/** place one goblin at foot (x, y) and add it to the lab */
export function spawnGoblin(game: GameState, x: number, y: number, facing: -1 | 1 = -1, kind: Enemy['kind'] = 'melee', elite = false): Enemy {
  const baseHealth = kind === 'slinger' ? slingerSpec.maxHealth : goblinSpec.maxHealth;
  const maxHealth = baseHealth * (elite ? eliteSpec.healthMultiplier : 1);
  const enemy: Enemy = {
    id: game.nextEnemyId++,
    x,
    y,
    velocityY: 0,
    facing,
    kind,
    elite,
    health: maxHealth,
    maxHealth,
    state: 'wander',
    wanderMove: facing,
    wanderTicks: goblinSpec.wanderMinTicks,
    alertTicks: 0,
    attackCooldown: 0,
    attackTicks: 0,
    hurtTicks: 0,
    animationTick: 0,
    motion: 'idle',
    motionFrame: 0,
  };
  game.enemies.push(enemy);
  return enemy;
}

function enemyTouchingFire(game: GameState, x: number, y: number): boolean {
  const ex = Math.floor(x);
  const ey = Math.floor(y);
  for (let cy = ey - goblinSpec.height + 1; cy <= ey; cy++) {
    for (let cx = ex - 3; cx <= ex + 3; cx++) {
      if (game.world[cy]?.[cx] === 'fire') return true;
    }
  }
  return false;
}

function goblinCanStand(game: GameState, x: number, y: number, minGap: number): boolean {
  return isSolid(game, x, y + 1) &&
    !rectBlocked(game, x, y, goblinSpec.halfWidth, goblinSpec.height) &&
    !enemyTouchingFire(game, x, y) &&
    game.enemies.every((other) => Math.hypot(other.x - x, other.y - y) >= minGap);
}

/** spawn a small group of goblins on open cave floors away from the player's spawn point */
function spawnEnemies(game: GameState): void {
  game.enemies = [];
  game.goblinRespawnTicks = 0;
  const height = game.world.length;
  const width = game.world[0].length;
  if (height < goblinSpec.height + 6 || width < 60) return;
  const spawn = spawnPoint(game.world);
  const minDist = Math.min(goblinSpec.minSpawnDistance, Math.max(45, Math.floor(width * 0.3)));
  const minGap = Math.min(goblinSpec.minEnemyGap, Math.max(16, Math.floor(width * 0.12)));
  const targetCount = Math.min(goblinSpec.count, Math.max(1, Math.floor(width / 160)));
  const random = mulberry32(game.lab.seed * 3571 + 97);
  const minX = goblinSpec.halfWidth + 2;
  const maxX = width - goblinSpec.halfWidth - 3;
  if (maxX <= minX) return;

  const canStand = (x: number, y: number): boolean =>
    Math.hypot(x - spawn.x, y - spawn.y) >= minDist &&
    goblinCanStand(game, x, y, minGap);

  const tryColumn = (x: number, startY: number): boolean => {
    const minY = goblinSpec.height + 1;
    const spanY = height - 2 - minY;
    if (spanY <= 0) return false;
    for (let dy = 0; dy < spanY; dy++) {
      const y = minY + ((startY + dy) % spanY);
      if (canStand(x, y)) {
        const kind = game.enemies.length < slingerSpec.count ? 'slinger' : 'melee';
        const elite = game.enemies.every((enemy) => !enemy.elite) && random() < eliteSpec.initialChance;
        const g = spawnGoblin(game, x, y, random() < 0.5 ? -1 : 1, kind, elite);
        g.wanderTicks = goblinSpec.wanderMinTicks + Math.floor(random() * (goblinSpec.wanderMaxTicks - goblinSpec.wanderMinTicks + 1));
        return true;
      }
    }
    return false;
  };

  const bandStart = Math.min(maxX, Math.max(minX, Math.floor(spawn.x + minDist * 0.5)));
  const bandWidth = Math.max(1, Math.floor((maxX - bandStart + 1) / targetCount));
  for (let b = 0; b < targetCount; b++) {
    const left = bandStart + b * bandWidth;
    const right = b === targetCount - 1 ? maxX : Math.min(maxX, left + bandWidth - 1);
    if (right < left) continue;
    for (let attempt = 0; attempt < 36; attempt++) {
      const x = left + Math.floor(random() * (right - left + 1));
      if (tryColumn(x, Math.floor(random() * height))) break;
    }
  }
  for (let x = maxX; game.enemies.length < targetCount && x >= minX; x -= 4) {
    tryColumn(x, Math.floor(random() * height));
  }
}

/** Attempt a bounded number of columns only once per interval. */
function tryRespawnGoblin(game: GameState, random: () => number): void {
  const width = game.world[0].length;
  const height = game.world.length;
  const minX = goblinSpec.halfWidth + 2;
  const maxX = width - goblinSpec.halfWidth - 3;
  const minY = goblinSpec.height + 1;
  const spanY = height - 2 - minY;
  if (maxX <= minX || spanY <= 0) return;
  const minGap = Math.min(goblinSpec.minEnemyGap, Math.max(16, Math.floor(width * 0.12)));
  for (let attempt = 0; attempt < goblinRespawn.columnAttempts; attempt++) {
    const x = minX + Math.floor(random() * (maxX - minX + 1));
    const startY = Math.floor(random() * spanY);
    for (let dy = 0; dy < spanY; dy++) {
      const y = minY + (startY + dy) % spanY;
      if (Math.hypot(x - game.player.x, y - game.player.y) < goblinSpec.minSpawnDistance ||
          Math.hypot(x - game.merchant.x, y - game.merchant.y) < goblinRespawn.minMerchantDistance ||
          !goblinCanStand(game, x, y, minGap) ||
          hasLineOfSight(game, game.player.x, game.player.y - chestHeight, x, y - goblinSpec.chestHeight)) continue;
      const available = game.enemies.filter(e => e.kind === 'slinger').length < slingerSpec.count;
      const kind = available && random() < slingerSpec.respawnChance ? 'slinger' : 'melee';
      const elite = game.enemies.every((enemy) => !enemy.elite) && random() < eliteSpec.respawnChance;
      spawnGoblin(game, x, y, random() < 0.5 ? -1 : 1, kind, elite);
      return;
    }
  }
}

/** stand the merchant on a floor near the spawn point (the carved spawn pocket, offset sideways) */
function placeMerchant(game: GameState): void {
  const spawn = spawnPoint(game.world);
  const height = game.world.length;
  for (const offset of [24, -24, 32, -32, 16, -16, 40, -40, 0]) {
    const x = spawn.x + offset;
    if (x <= playerBody.halfWidth || x >= game.world[0].length - playerBody.halfWidth - 1) continue;
    for (let y = Math.max(playerBody.height, spawn.y - 30); y < height - 1; y++) {
      if (isSolid(game, x, y + 1) && !rectBlocked(game, x, y, playerBody.halfWidth, playerBody.height)) {
        game.merchant.x = x;
        game.merchant.y = y;
        game.merchant.velocityY = 0;
        game.merchant.facing = x < spawn.x ? 1 : -1;
        return;
      }
    }
  }
  game.merchant.x = spawn.x;
  game.merchant.y = spawn.y;
  game.merchant.velocityY = 0;
}

/** whether the player is close enough to trade */
export function nearMerchant(game: GameState): boolean {
  return Math.abs(game.player.x - game.merchant.x) <= merchantRange.x &&
    Math.abs(game.player.y - game.merchant.y) <= merchantRange.y;
}

/** open the shop when near the merchant, close it when already open; returns whether it is open now */
export function toggleShop(game: GameState, random: () => number = Math.random): boolean {
  if (game.shop.open) {
    game.shop.open = false;
    return false;
  }
  if (!nearMerchant(game)) return false;
  if (game.shop.offers.length === 0) game.shop.offers = rollOffers(random);
  game.shop.open = true;
  game.message = '商人: 「金塊を持ってきたかね。パーツもタレントもあるぞ」';
  return true;
}

/** whether this offer is exactly what is already equipped in its slot */
export function offerEquipped(game: GameState, offer: PartOffer): boolean {
  return game.shotgun[offer.slot] === offer.part &&
    game.shotgun.enchantments[offer.slot] === offer.enchantment &&
    game.shotgun.modifiers[offer.slot] === offer.modifier;
}

function partName(offer: PartOffer): string {
  if (offer.slot === 'barrel') return barrels[offer.part as BarrelId].name;
  if (offer.slot === 'trigger') return triggers[offer.part as TriggerId].name;
  return grips[offer.part as GripId].name;
}

/** buy a part offer: pay gold, equip it in its slot, and restock that slot with a new roll */
export function buyOffer(game: GameState, index: number, random: () => number = Math.random): boolean {
  const offer = game.shop.offers[index];
  if (!offer || offerEquipped(game, offer)) return false;
  if (game.gold < offer.price) {
    game.message = `ゴールドが足りない（${offer.price} 必要、所持 ${game.gold}）。`;
    return false;
  }
  game.gold -= offer.price;
  if (offer.slot === 'barrel') game.shotgun.barrel = offer.part as BarrelId;
  else if (offer.slot === 'trigger') game.shotgun.trigger = offer.part as TriggerId;
  else game.shotgun.grip = offer.part as GripId;
  game.shotgun.enchantments[offer.slot] = offer.enchantment;
  game.shotgun.modifiers[offer.slot] = offer.modifier;
  game.message = `${partName(offer)}を購入して装備した（-${offer.price}G）。`;
  game.shop.offers[index] = rollOffer(offer.slot, random);
  return true;
}

/** buy the next level of a talent; vitality also raises max HP and heals by the same amount */
export function buyTalent(game: GameState, id: TalentId): boolean {
  const level = game.talents[id];
  const price = talentPrice(id, level);
  if (price === null) {
    game.message = `${talents[id].name}は最大レベルだ。`;
    return false;
  }
  if (game.gold < price) {
    game.message = `ゴールドが足りない（${price} 必要、所持 ${game.gold}）。`;
    return false;
  }
  game.gold -= price;
  game.talents[id] = level + 1;
  if (id === 'vitality') {
    game.player.maxHealth += talentEffects.vitalityHp;
    game.player.health = Math.min(game.player.maxHealth, game.player.health + talentEffects.vitalityHp);
  }
  game.message = `${talents[id].name} Lv${level + 1} を購入した（-${price}G）。`;
  return true;
}

/** scatter gold nuggets where an enemy died */
function dropGold(game: GameState, x: number, y: number, elite: boolean, random: () => number): void {
  const drop = elite ? eliteSpec.gold : goldDrop;
  const count = drop.minCount + Math.floor(random() * (drop.maxCount - drop.minCount + 1));
  for (let i = 0; i < count; i++) {
    game.nuggets.push({
      x,
      y: y - 8,
      vx: (random() - 0.5) * 1.8,
      vy: -1.1 - random() * 1.1,
      value: Math.round((goldDrop.minValue + Math.floor(random() * (goldDrop.maxValue - goldDrop.minValue + 1))) * (elite ? eliteSpec.gold.valueMultiplier : 1)),
      age: 0,
    });
  }
}

/** nuggets fall, land on terrain, drift towards a nearby player, and pay out on touch */
function stepNuggets(game: GameState): void {
  game.nuggets = game.nuggets.filter((nugget) => {
    nugget.age += 1;
    const dx = game.player.x - nugget.x;
    const dy = (game.player.y - 10) - nugget.y;
    const dist = Math.hypot(dx, dy);
    if (nugget.age > 8 && dist < 30 && dist > 0.01) {
      nugget.vx += (dx / dist) * 0.12;
      nugget.vy += (dy / dist) * 0.12;
    }
    nugget.vy = Math.min(3.2, nugget.vy + 0.09);
    const nx = nugget.x + nugget.vx;
    if (!isSolid(game, Math.floor(nx + Math.sign(nugget.vx) * 2), Math.floor(nugget.y))) nugget.x = nx;
    else nugget.vx = 0;
    // step at most one cell at a time so a fast nugget cannot tunnel through a thin floor
    const steps = Math.max(1, Math.ceil(Math.abs(nugget.vy)));
    for (let s = 0; s < steps; s++) {
      const ny = nugget.y + nugget.vy / steps;
      if (nugget.vy > 0 && isSolid(game, Math.floor(nugget.x), Math.floor(ny + 2))) {
        nugget.y = Math.floor(ny + 2) - 2 - 0.01;
        nugget.vy = 0;
        nugget.vx *= 0.7;
        break;
      }
      if (nugget.vy < 0 && isSolid(game, Math.floor(nugget.x), Math.floor(ny - 2))) {
        nugget.vy = 0;
        break;
      }
      nugget.y = ny;
    }
    if (Math.abs(nugget.x - game.player.x) <= 9 && nugget.y >= game.player.y - 26 && nugget.y <= game.player.y + 3) {
      game.gold += nugget.value;
      addEffect(game, 'pickup', nugget.x, nugget.y);
      burst(game, nugget.x, nugget.y, '#ffd84a', 'spark', 5);
      game.message = `金塊を回収（+${nugget.value}G、所持 ${game.gold}G）。`;
      return false;
    }
    return true;
  });
}

/** the merchant just stands there (falling if the floor is dug away) and faces the player */
function stepMerchant(game: GameState): void {
  const merchant = game.merchant;
  if (rectBlocked(game, merchant.x, merchant.y, playerBody.halfWidth, playerBody.height)) {
    for (let y = Math.floor(merchant.y); y > playerBody.height; y--) {
      if (!rectBlocked(game, merchant.x, y, playerBody.halfWidth, playerBody.height)) { merchant.y = y; break; }
    }
  }
  if (!isSolid(game, Math.floor(merchant.x), Math.floor(merchant.y) + 1)) {
    merchant.velocityY = Math.min(3.2, merchant.velocityY + gravity * scaleOf(game));
    const ny = merchant.y + merchant.velocityY;
    if (rectBlocked(game, merchant.x, ny, playerBody.halfWidth, playerBody.height)) {
      merchant.y = Math.floor(ny);
      merchant.velocityY = 0;
    } else merchant.y = ny;
  } else merchant.velocityY = 0;
  if (game.player.x !== merchant.x) merchant.facing = game.player.x < merchant.x ? -1 : 1;
}

function particleKind(cell: Cell): ParticleKind {
  return cell === 'ore' ? 'ore' : cell === 'stone' || cell === 'moss' ? 'rock' : 'dirt';
}

function burst(game: GameState, x: number, y: number, color: string, kind: ParticleKind, count = 12): void {
  for (let i = 0; i < count; i++) game.particles.push({ x: x + 0.5, y: y + 0.5, vx: ((i * 17) % 10 - 5) / 45, vy: -0.08 - ((i * 11) % 10) / 100, life: 22 + (i % 8), color, kind });
}

function addEffect(game: GameState, kind: EffectKind, x: number, y: number, material: Cell = 'empty'): void {
  game.effects.push({ kind, x, y, age: 0, material });
}

function clearTile(game: GameState, x: number, y: number): void {
  if (!inBounds(game, x, y) || game.world[y][x] === 'empty') return;
  const tile = game.world[y][x];
  game.world[y][x] = 'empty';
  burst(game, x, y, tile === 'ore' ? '#e1a75b' : '#8e6242', particleKind(tile), 3);
}

/** break every cell within radius that is no harder than power; ore and wood go to the inventory.
 * Returns the material broken most (or 'empty'). */
function breakCircle(game: GameState, cx: number, cy: number, radius: number, power: number, collect = true): Cell {
  const counts = new Map<Cell, number>();
  for (let y = Math.floor(cy - radius); y <= Math.ceil(cy + radius); y++) {
    for (let x = Math.floor(cx - radius); x <= Math.ceil(cx + radius); x++) {
      if (!inBounds(game, x, y) || (x - cx) ** 2 + (y - cy) ** 2 > radius * radius + 0.5) continue;
      const cell = game.world[y][x];
      if (!isTerrain(cell) || hardness[cell] > power) continue;
      game.world[y][x] = 'empty';
      counts.set(cell, (counts.get(cell) ?? 0) + 1);
      if (collect && (cell === 'ore' || cell === 'wood')) game.inventory[cell] += 1;
    }
  }
  let main: Cell = 'empty';
  let best = 0;
  for (const [cell, n] of counts) if (n > best) { main = cell; best = n; }
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  if (main !== 'empty') burst(game, cx, cy, main === 'ore' ? '#e1a75b' : '#8e6242', particleKind(main), Math.min(12, 2 + Math.floor(total / 6)));
  return main;
}

function target(input: GameInput, game: GameState): { x: number; y: number } {
  return input.aim ?? { x: Math.floor(game.player.x) + game.player.facing, y: Math.floor(game.player.y) };
}

function withinRange(game: GameState, point: { x: number; y: number }, range: number): boolean {
  return Math.abs(point.x - game.player.x) + Math.abs(point.y - game.player.y) <= range;
}

/** whether the active melee weapon reaches the aimed point (used by the renderer to dim the crosshair) */
export function inReach(game: GameState, aim: { x: number; y: number }): boolean {
  const id = game.slots[game.activeSlot];
  if (!id) return false;
  const spec = weapons[id];
  return spec.kind === 'projectile' || withinRange(game, aim, spec.reach * scaleOf(game));
}

function selectSlot(game: GameState, index: number): void {
  if (index < 0 || index >= game.slots.length) return;
  game.activeSlot = index;
  const id = game.slots[index];
  game.message = id ? `${index + 1}: ${weapons[id].name}` : `${index + 1}: (空き)`;
}

function useWeapon(game: GameState, aim: { x: number; y: number }, random: () => number): void {
  const id = game.slots[game.activeSlot];
  if (!id || game.cooldown > 0) return;
  const spec = weapons[id];
  let cooldown = spec.cooldown;
  if (spec.kind === 'melee') {
    if (!withinRange(game, aim, spec.reach * scaleOf(game))) return;
    const radius = spec.radius + talentEffects.diggingRadius * game.talents.digging;
    const broken = breakCircle(game, aim.x, aim.y, radius, spec.power);
    let hitEnemy = false;
    for (const enemy of game.enemies) {
      if (enemy.health <= 0) continue;
      const nearX = Math.max(enemy.x - goblinSpec.halfWidth, Math.min(aim.x, enemy.x + goblinSpec.halfWidth));
      const nearY = Math.max(enemy.y - goblinSpec.height, Math.min(aim.y, enemy.y));
      if (Math.hypot(aim.x - nearX, aim.y - nearY) <= radius + 1 &&
          hasLineOfSight(game, game.player.x, game.player.y - chestHeight, enemy.x, enemy.y - goblinSpec.chestHeight)) {
        hurtEnemy(game, enemy, spec.npcDamage, aim.x, aim.y, random);
        hitEnemy = true;
      }
    }
    addEffect(game, broken === 'empty' || hitEnemy ? 'hit' : 'dig', aim.x, aim.y, broken);
    game.player.attackTicks = attackAnimTicks;
  } else if (id === 'shotgun') {
    if (game.burst) return;
    const stats = fireShotgun(game, aim, random);
    if (stats.burst > 1) {
      game.burst = { left: stats.burst - 1, timer: stats.burstInterval };
      cooldown = stats.burstInterval;
    } else cooldown = stats.cooldown;
  } else if (spec.kind === 'place') {
    if (!withinRange(game, aim, spec.reach * scaleOf(game))) return;
    pour(game, aim.x, aim.y, spec.radius, spec.cell ?? 'water');
  } else {
    const ox = game.player.x;
    const oy = game.player.y - chestHeight;
    const length = Math.hypot(aim.x - ox, aim.y - oy) || 1;
    // lobbed weapons get the arc that lands on the aim: flight time from the speed, then cancel the drop
    const time = Math.max(1, length / spec.speed);
    game.projectiles.push({ weapon: id, x: ox, y: oy, vx: (aim.x - ox) / time, vy: (aim.y - oy) / time - 0.5 * spec.gravity * (time + 1), age: 0 });
  }
  if (aim.x !== game.player.x) game.player.facing = aim.x < game.player.x ? -1 : 1;
  game.cooldown = cooldown;
}

/** one shotgun shot: a cone of pellets, recoil opposite the aim, muzzle flash, handling slowdown.
 * Recoil is tuned at lab scale (world height 480) and scaled with the world like jump velocity. */
function fireShotgun(game: GameState, aim: { x: number; y: number }, random: () => number): ShotgunStats {
  const stats = shotgunStats(game.shotgun);
  const ox = game.player.x;
  const oy = game.player.y - chestHeight;
  const angle = Math.atan2(aim.y - oy, aim.x - ox);
  for (let i = 0; i < stats.pellets; i++) {
    const a = angle + (random() * 2 - 1) * stats.spread;
    const speed = stats.speed * (0.92 + random() * 0.16);
    game.projectiles.push({
      weapon: 'shotgun', x: ox, y: oy,
      vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, age: 0,
      npcDamage: stats.npcDamage, terrainDamage: stats.terrainDamage,
      power: stats.power, pierce: stats.pierce,
      maxAge: Math.round(stats.range / stats.speed),
      gravity: stats.gravity, incendiary: stats.incendiary,
    });
  }
  const kick = stats.recoil * (talentEffects.recoilCut ** game.talents.recoil) * scaleOf(game) / 8;
  game.player.velocityX -= Math.cos(angle) * kick;
  game.player.velocityY -= Math.sin(angle) * kick * 0.8;
  game.player.slowTicks = Math.max(game.player.slowTicks, stats.handling);
  game.player.slowFactor = stats.moveWhileFiring;
  const muzzleX = ox + Math.cos(angle) * 10;
  const muzzleY = oy + Math.sin(angle) * 10;
  addEffect(game, 'flash', muzzleX, muzzleY);
  burst(game, muzzleX, muzzleY, '#ffd84a', 'spark', 6);
  return stats;
}

/** fill the free cells (air, and gas for fire) within radius with a material; never overwrites ground */
function pour(game: GameState, cx: number, cy: number, radius: number, cell: Cell): void {
  for (let y = Math.floor(cy - radius); y <= Math.ceil(cy + radius); y++) {
    for (let x = Math.floor(cx - radius); x <= Math.ceil(cx + radius); x++) {
      if (!inBounds(game, x, y) || (x - cx) ** 2 + (y - cy) ** 2 > radius * radius + 0.5) continue;
      const here = game.world[y][x];
      if (here === 'empty' || (cell === 'fire' && here === 'gas')) game.world[y][x] = cell;
    }
  }
}

function impact(game: GameState, shot: Projectile, x: number, y: number, random: () => number): void {
  const spec = weapons[shot.weapon];
  const radius = shot.terrainDamage !== undefined ? Math.max(1, Math.round(shot.terrainDamage)) : spec.radius;
  const broken = breakCircle(game, x, y, radius, shot.power ?? spec.power);
  if (shot.weapon === 'bomb') {
    burst(game, x, y, '#ffdd76', 'spark', 32);
    addEffect(game, 'explode', x, y);
    ignite(game.world, x, y, spec.radius * 1.6);
    blastDamage(game, x, y, spec.radius, damage.bomb, random);
  } else {
    addEffect(game, broken === 'empty' || shot.weapon === 'gun' || shot.weapon === 'shotgun' ? 'hit' : 'dig', x, y, broken);
    if (shot.incendiary) {
      ignite(game.world, x, y, 4);
      if (inBounds(game, x, y) && game.world[y][x] === 'empty' && random() < 0.5) game.world[y][x] = 'fire';
    } else ignite(game.world, x, y, 2); // the spark of the hit lights gas right next to it
  }
}

function hurtEnemy(game: GameState, enemy: Enemy, amount: number, hitX = enemy.x, hitY = enemy.y - goblinSpec.chestHeight, random: () => number = Math.random): void {
  if (amount <= 0 || enemy.health <= 0) return;
  enemy.health = Math.max(0, enemy.health - amount);
  enemy.hurtTicks = Math.max(enemy.hurtTicks, 10);
  enemy.alertTicks = goblinSpec.alertMemoryTicks;
  if (enemy.health <= 0) {
    addEffect(game, 'hit', enemy.x, enemy.y - goblinSpec.chestHeight);
    burst(game, enemy.x, enemy.y - goblinSpec.chestHeight, '#7fa34a', 'dirt', 14);
    burst(game, hitX, hitY, '#ffd84a', 'spark', 6);
    dropGold(game, enemy.x, enemy.y, enemy.elite, random);
  }
}

function enemyAt(game: GameState, x: number, y: number, skipIds?: number[]): Enemy | undefined {
  for (const enemy of game.enemies) {
    if (enemy.health <= 0 || skipIds?.includes(enemy.id)) continue;
    if (Math.abs(x - enemy.x) <= goblinSpec.halfWidth + 1 && y >= enemy.y - goblinSpec.height && y <= enemy.y + 1) {
      return enemy;
    }
  }
  return undefined;
}

/** move projectiles one cell at a time so fast shots cannot pass through thin walls or enemies */
function moveProjectiles(game: GameState, random: () => number): void {
  game.projectiles = game.projectiles.filter((shot) => {
    shot.vy += shot.gravity ?? weapons[shot.weapon].gravity;
    shot.age += 1;
    const steps = Math.max(1, Math.ceil(Math.hypot(shot.vx, shot.vy)));
    for (let s = 0; s < steps; s++) {
      const nx = shot.x + shot.vx / steps;
      const ny = shot.y + shot.vy / steps;
      if (isSolid(game, Math.floor(nx), Math.floor(ny))) {
        impact(game, shot, Math.floor(nx), Math.floor(ny), random);
        if ((shot.pierce ?? 0) > 0) {
          shot.pierce = (shot.pierce ?? 0) - 1;
          shot.x = nx;
          shot.y = ny;
          continue;
        }
        return false;
      }
      const hit = enemyAt(game, nx, ny, shot.hitEnemies);
      if (hit) {
        if (shot.weapon === 'bomb') {
          impact(game, shot, Math.floor(nx), Math.floor(ny), random);
          return false;
        }
        const npcDamage = shot.npcDamage ?? weapons[shot.weapon].npcDamage;
        hurtEnemy(game, hit, npcDamage, nx, ny, random);
        addEffect(game, 'hit', nx, ny);
        burst(game, nx, ny, '#ffd84a', 'spark', 4);
        const tx = Math.floor(nx);
        const ty = Math.floor(ny);
        if (shot.incendiary) {
          ignite(game.world, tx, ty, 4);
          if (inBounds(game, tx, ty) && game.world[ty][tx] === 'empty' && random() < 0.5) game.world[ty][tx] = 'fire';
        } else ignite(game.world, tx, ty, 2);
        if ((shot.pierce ?? 0) > 0) {
          shot.pierce = (shot.pierce ?? 0) - 1;
          shot.hitEnemies = [...(shot.hitEnemies ?? []), hit.id];
          shot.x = nx;
          shot.y = ny;
          continue;
        }
        return false;
      }
      shot.x = nx;
      shot.y = ny;
    }
    return shot.age < (shot.maxAge ?? 600);
  });
}

function movePlayerHorizontally(game: GameState, distance: number): boolean {
  const steps = Math.max(1, Math.ceil(Math.abs(distance)));
  for (let s = 0; s < steps; s++) {
    const nextX = game.player.x + distance / steps;
    let moved = false;
    for (let up = 0; up <= stepHeight; up++) {
      if (!bodyBlocked(game, game.player.x, game.player.y - up) && !bodyBlocked(game, nextX, game.player.y - up)) {
        game.player.x = nextX;
        game.player.y -= up;
        moved = true;
        break;
      }
    }
    if (!moved) return false;
  }
  return true;
}

function movePlayer(game: GameState, input: GameInput): void {
  const scale = scaleOf(game);
  game.player.animationTick += 1;
  game.player.aleTicks = Math.max(0, game.player.aleTicks - 1);
  game.player.slowTicks = Math.max(0, game.player.slowTicks - 1);
  game.player.speed = (game.player.aleTicks > 0 ? 1.6 : 1) * (game.player.slowTicks > 0 ? game.player.slowFactor : 1) *
    (1 + talentEffects.swiftSpeed * game.talents.swift);
  if (bodyBlocked(game, game.player.x, game.player.y)) respawnIfBuried(game);
  if (game.player.velocityX !== 0) {
    if (!movePlayerHorizontally(game, game.player.velocityX)) game.player.velocityX = 0;
    game.player.velocityX *= 0.82;
    if (Math.abs(game.player.velocityX) < 0.01) game.player.velocityX = 0;
  }
  const direction = Math.sign(input.moveX ?? 0);
  if (direction !== 0) {
    game.player.facing = direction as -1 | 1;
    movePlayerHorizontally(game, direction * game.player.speed * 0.1 * scale);
  }
  const tileX = Math.floor(game.player.x);
  const tileY = Math.floor(game.player.y);
  const swimming = game.world[tileY]?.[tileX] === 'water';
  const jumpPower = jumpVelocity * scale * (1 + talentEffects.jumpPower * game.talents.jump);
  if (input.jump && bodyBlocked(game, game.player.x, game.player.y + playerCollision.groundProbe)) game.player.velocityY = jumpPower;
  else if (input.jump && swimming) game.player.velocityY = jumpPower * buoyancy.stroke;
  game.player.velocityY += gravity * scale * (swimming ? buoyancy.gravity : 1);
  if (swimming) game.player.velocityY *= buoyancy.drag;
  const stepsY = Math.max(1, Math.ceil(Math.abs(game.player.velocityY) * playerCollision.verticalStepsPerCell));
  const dy = game.player.velocityY / stepsY;
  for (let s = 0; s < stepsY; s++) {
    if (bodyBlocked(game, game.player.x, game.player.y + dy)) {
      let free = 0;
      let blocked = 1;
      for (let i = 0; i < playerCollision.contactIterations; i++) {
        const mid = (free + blocked) / 2;
        if (bodyBlocked(game, game.player.x, game.player.y + dy * mid)) blocked = mid;
        else free = mid;
      }
      game.player.y += dy * free;
      game.player.velocityY = 0;
      break;
    }
    game.player.y += dy;
  }

  game.player.hurtTicks = Math.max(0, game.player.hurtTicks - 1);
  game.player.blinkTicks = Math.max(0, game.player.blinkTicks - 1);
  if (game.player.hurtTicks > 0) {
    game.player.motion = 'hurt';
    game.player.motionFrame = 0;
  } else if (game.player.attackTicks > 0) {
    game.player.motion = 'attack';
    game.player.motionFrame = Math.min(
      attackAnimFrames - 1,
      Math.floor(((attackAnimTicks - game.player.attackTicks) * attackAnimFrames) / attackAnimTicks),
    );
  } else if (game.player.velocityY !== 0) {
    game.player.motion = 'jump';
    game.player.motionFrame = game.player.velocityY < 0 ? 0 : 1;
  } else if (direction !== 0) {
    game.player.motion = 'walk';
    game.player.motionFrame = Math.floor(game.player.animationTick / 6) % 4;
  } else {
    game.player.motion = 'idle';
    game.player.motionFrame = 0;
  }
}

/** painted over or blown into the ground: climb out to the nearest free cell above, or respawn */
function respawnIfBuried(game: GameState): void {
  for (let y = Math.floor(game.player.y); y > 0; y--) {
    if (!bodyBlocked(game, game.player.x, y)) { game.player.y = y; game.player.velocityY = 0; return; }
  }
  respawn(game);
}

/** climb out when buried by brush or falling sand; remove only if completely entombed with no air pocket nearby */
function unburyEnemy(game: GameState, enemy: Enemy): boolean {
  if (!rectBlocked(game, enemy.x, enemy.y, goblinSpec.halfWidth, goblinSpec.height)) return true;
  for (let y = Math.floor(enemy.y); y > goblinSpec.height; y--) {
    if (!rectBlocked(game, enemy.x, y, goblinSpec.halfWidth, goblinSpec.height)) {
      enemy.y = y;
      enemy.velocityY = 0;
      return true;
    }
  }
  for (let offset = 1; offset <= 24; offset++) {
    for (const dir of [-1, 1] as const) {
      const nx = enemy.x + dir * offset;
      for (let y = Math.floor(enemy.y); y > goblinSpec.height; y--) {
        if (!rectBlocked(game, nx, y, goblinSpec.halfWidth, goblinSpec.height)) {
          enemy.x = nx;
          enemy.y = y;
          enemy.velocityY = 0;
          return true;
        }
      }
    }
  }
  enemy.health = 0;
  return false;
}

function ledgeAhead(game: GameState, enemy: Enemy, dir: -1 | 1): boolean {
  const probeX = Math.floor(enemy.x + dir * (goblinSpec.halfWidth + 2));
  const footY = Math.floor(enemy.y);
  for (let down = 1; down <= goblinSpec.stepHeight + 2; down++) {
    if (isSolid(game, probeX, footY + down)) return true;
  }
  return false;
}

function throwStone(game: GameState, enemy: Enemy, dx: number, dy: number): void {
  const ticks = Math.ceil(Math.hypot(dx, dy) / slingerSpec.speed);
  // Gravity is applied before each step. Aim at the current chest position without tracking.
  game.enemyStones.push({
    x: enemy.x, y: enemy.y - goblinSpec.chestHeight, age: 0,
    vx: dx / ticks, vy: dy / ticks - slingerSpec.gravity * (ticks + 1) / 2,
    damage: slingerSpec.damage * (enemy.elite ? eliteSpec.attackMultiplier : 1),
  });
  enemy.attackCooldown = slingerSpec.attackCooldown;
  enemy.attackTicks = goblinSpec.attackAnimTicks;
}

function moveEnemyStones(game: GameState): void {
  const player = game.player;
  for (const stone of game.enemyStones) {
    stone.vy += slingerSpec.gravity;
    const steps = Math.ceil(Math.hypot(stone.vx, stone.vy));
    for (let i = 0; i < steps; i++) {
      stone.x += stone.vx / steps;
      stone.y += stone.vy / steps;
      const x = Math.floor(stone.x);
      const y = Math.floor(stone.y);
      if (inBounds(game, x, y) && isTerrain(game.world[y][x])) {
        breakCircle(game, x, y, slingerSpec.radius, slingerSpec.power, false);
      } else if (Math.abs(stone.x - player.x) <= playerBody.halfWidth &&
                 stone.y >= player.y - playerBody.height && stone.y <= player.y) {
        hurt(game, stone.damage ?? slingerSpec.damage);
        if (!game.enemyStones.length) return; // respawn cleared all stones
      } else if (inBounds(game, x, y)) {
        continue;
      }
      stone.age = slingerSpec.lifetime;
      break;
    }
    stone.age++;
  }
  game.enemyStones = game.enemyStones.filter(stone => stone.age < slingerSpec.lifetime);
}

function stepEnemies(game: GameState, random: () => number): void {
  const scale = scaleOf(game);
  for (const enemy of game.enemies) {
    if (enemy.health <= 0 || !unburyEnemy(game, enemy)) continue;
    enemy.animationTick += 1;
    enemy.attackCooldown = Math.max(0, enemy.attackCooldown - 1);
    enemy.attackTicks = Math.max(0, enemy.attackTicks - 1);
    enemy.hurtTicks = Math.max(0, enemy.hurtTicks - 1);

    const dx = game.player.x - enemy.x;
    const dy = (game.player.y - chestHeight) - (enemy.y - goblinSpec.chestHeight);
    const dist = Math.hypot(dx, dy);
    const canSee = dist <= goblinSpec.senseRange &&
      hasLineOfSight(game, enemy.x, enemy.y - goblinSpec.chestHeight, game.player.x, game.player.y - chestHeight);
    if (canSee) enemy.alertTicks = goblinSpec.alertMemoryTicks;
    else enemy.alertTicks = Math.max(0, enemy.alertTicks - 1);

    const onGround = rectBlocked(game, enemy.x, enemy.y + 0.1, goblinSpec.halfWidth, goblinSpec.height);
    let moveDir: -1 | 0 | 1 = 0;
    const alerted = canSee || (enemy.alertTicks > 0 && dist <= goblinSpec.senseRange * 1.25);
    if (enemy.kind === 'slinger' && alerted) {
      const toward = dx < 0 ? -1 : 1;
      enemy.state = 'chase';
      if (dist < slingerSpec.minRange) {
        moveDir = toward === 1 ? -1 : 1;
      } else if (dist > slingerSpec.maxRange || !canSee) {
        moveDir = Math.abs(dx) > 2 ? toward : 0;
      } else {
        enemy.state = 'attack';
        enemy.facing = toward;
        if (!enemy.attackCooldown) throwStone(game, enemy, dx, dy);
      }
    } else if (dist <= goblinSpec.attackRange && canSee) {
      enemy.state = 'attack';
      if (dx !== 0) enemy.facing = dx < 0 ? -1 : 1;
      if (enemy.attackCooldown <= 0) {
        hurt(game, goblinSpec.attackDamage * (enemy.elite ? eliteSpec.attackMultiplier : 1));
        addEffect(game, 'hit', game.player.x, game.player.y - chestHeight);
        enemy.attackCooldown = goblinSpec.attackCooldown;
        enemy.attackTicks = goblinSpec.attackAnimTicks;
      }
    } else if (alerted) {
      enemy.state = 'chase';
      moveDir = Math.abs(dx) > 2 ? (dx < 0 ? -1 : 1) : 0;
    } else {
      enemy.state = 'wander';
      enemy.wanderTicks -= 1;
      if (enemy.wanderTicks <= 0) {
        enemy.wanderTicks = goblinSpec.wanderMinTicks + Math.floor(random() * (goblinSpec.wanderMaxTicks - goblinSpec.wanderMinTicks + 1));
        const roll = random();
        enemy.wanderMove = roll < 0.25 ? 0 : roll < 0.625 ? -1 : 1;
      }
      if (enemy.wanderMove !== 0 && onGround && !ledgeAhead(game, enemy, enemy.wanderMove)) {
        enemy.wanderMove = (-enemy.wanderMove) as -1 | 1;
      }
      moveDir = enemy.wanderMove;
    }

    let movedX = false;
    if (moveDir !== 0) {
      enemy.facing = moveDir;
      const baseSpeed = enemy.state === 'chase' ? goblinSpec.chaseSpeed : goblinSpec.wanderSpeed;
      const speed = baseSpeed * (enemy.elite ? eliteSpec.speedMultiplier : 1);
      const stepX = moveDir * speed * 0.1 * scale;
      for (let up = 0; up <= goblinSpec.stepHeight; up++) {
        if (!rectBlocked(game, enemy.x, enemy.y - up, goblinSpec.halfWidth, goblinSpec.height) &&
            !rectBlocked(game, enemy.x + stepX, enemy.y - up, goblinSpec.halfWidth, goblinSpec.height)) {
          enemy.x += stepX;
          enemy.y -= up;
          movedX = true;
          break;
        }
      }
      if (!movedX && enemy.state === 'wander') {
        enemy.wanderMove = (-moveDir) as -1 | 1;
        enemy.facing = enemy.wanderMove;
      }
    }

    const tileX = Math.floor(enemy.x);
    const tileY = Math.floor(enemy.y);
    const swimming = game.world[tileY]?.[tileX] === 'water';
    if (!movedX && moveDir !== 0 && enemy.state === 'chase') {
      if (onGround) enemy.velocityY = goblinSpec.jumpVelocity * scale;
      else if (swimming) enemy.velocityY = goblinSpec.jumpVelocity * scale * buoyancy.stroke;
    }
    enemy.velocityY += gravity * scale * (swimming ? buoyancy.gravity : 1);
    if (swimming) enemy.velocityY *= buoyancy.drag;
    const stepsY = Math.max(1, Math.ceil(Math.abs(enemy.velocityY) * 2));
    const stepY = enemy.velocityY / stepsY;
    for (let s = 0; s < stepsY; s++) {
      if (rectBlocked(game, enemy.x, enemy.y + stepY, goblinSpec.halfWidth, goblinSpec.height)) {
        if (stepY > 0) {
          const snapY = Math.floor(enemy.y + stepY + 0.95) - 1;
          if (!rectBlocked(game, enemy.x, snapY, goblinSpec.halfWidth, goblinSpec.height)) enemy.y = snapY;
        }
        enemy.velocityY = 0;
        break;
      }
      enemy.y += stepY;
    }

    if (enemyTouchingFire(game, enemy.x, enemy.y)) hurtEnemy(game, enemy, damage.fire, enemy.x, enemy.y - goblinSpec.chestHeight, random);

    if (enemy.hurtTicks > 0) {
      enemy.motion = 'hurt';
      enemy.motionFrame = 0;
    } else if (enemy.attackTicks > 0) {
      enemy.motion = 'attack';
      enemy.motionFrame = enemy.attackTicks > goblinSpec.attackAnimTicks / 2 ? 0 : 1;
    } else if (movedX) {
      enemy.motion = 'walk';
      enemy.motionFrame = Math.floor(enemy.animationTick / 6) % 4;
    } else {
      enemy.motion = 'idle';
      enemy.motionFrame = 0;
    }
  }
}

export function updateGame(game: GameState, input: GameInput, random: () => number = Math.random): void {
  const scale = scaleOf(game);
  const aim = target(input, game);
  if (input.selectSlot !== undefined) selectSlot(game, input.selectSlot);
  if (input.cycleSlot) selectSlot(game, (game.activeSlot + input.cycleSlot + game.slots.length) % game.slots.length);
  if (input.gather && withinRange(game, aim, 1.5 * scale) && inBounds(game, aim.x, aim.y) && collectable.includes(game.world[aim.y][aim.x])) {
    const tile = game.world[aim.y][aim.x];
    if (tile === 'wood' || tile === 'ore') game.inventory[tile] += 1;
    clearTile(game, aim.x, aim.y);
    addEffect(game, 'pickup', aim.x, aim.y, tile);
    game.message = `${tile === 'ore' ? '鉱石' : '木'}を採取しました。`;
  }
  game.cooldown = Math.max(0, game.cooldown - 1);
  game.player.attackTicks = Math.max(0, game.player.attackTicks - 1);
  if (input.use) useWeapon(game, aim, random);
  if (game.burst) {
    game.burst.timer -= 1;
    if (game.burst.timer <= 0) {
      const stats = fireShotgun(game, aim, random);
      game.burst.left -= 1;
      if (game.burst.left > 0) {
        game.burst.timer = stats.burstInterval;
        game.cooldown = Math.max(game.cooldown, stats.burstInterval);
      } else {
        game.burst = null;
        game.cooldown = stats.cooldown;
      }
    }
  }
  if (input.drink && game.inventory.ale > 0) { game.inventory.ale -= 1; game.player.aleTicks = aleTicks; game.player.speed = 1.6; game.message = '酒で足が速くなった。'; }
  movePlayer(game, input);
  moveProjectiles(game, random);
  if (game.enemyStones.length) moveEnemyStones(game);
  stepEnemies(game, random);
  stepMerchant(game);
  stepNuggets(game);
  game.tick += 1;
  const fluidEvents = stepFluids(game.world, game.tick, random, game.springs);
  for (const blast of fluidEvents.blasts) {
    breakCircle(game, blast.x, blast.y, gasBlastRadius, 1);
    blastDamage(game, blast.x, blast.y, gasBlastRadius, damage.gasBlast, random);
    burst(game, blast.x, blast.y, '#ffb04a', 'spark', 8);
    addEffect(game, 'explode', blast.x, blast.y);
  }
  for (const spot of fluidEvents.fires) {
    if (game.particles.length >= maxParticles || random() >= emberSpawnChance) continue;
    game.particles.push({
      x: spot.x + random(), y: spot.y,
      vx: (random() - 0.5) * 0.08, vy: -0.22 - random() * 0.25,
      life: 50 + Math.floor(random() * 60),
      color: random() < 0.5 ? '#ffb04a' : '#ffd84a', kind: 'ember',
    });
  }
  if (touchingFire(game)) hurt(game, damage.fire);
  game.enemies = game.enemies.filter((enemy) => enemy.health > 0);
  game.goblinRespawnTicks += 1;
  if (game.goblinRespawnTicks >= goblinRespawn.intervalTicks) {
    game.goblinRespawnTicks = 0;
    if (game.enemies.length < goblinSpec.count) tryRespawnGoblin(game, random);
  }
  game.effects = game.effects.filter((effect) => ++effect.age < effectTicks[effect.kind]);
  game.particles = game.particles.filter((particle: Particle) => {
    particle.x += particle.vx;
    particle.y += particle.vy;
    if (particle.kind === 'ember') { particle.vy -= 0.004; particle.vx *= 0.98; } // embers rise and drift
    else particle.vy += 0.006;
    particle.life -= 1;
    return particle.life > 0;
  });
}

export function craftRecipe(game: GameState, recipeName: keyof typeof recipes): void {
  const recipe = recipes[recipeName];
  if (!canCraft(game.inventory, recipe)) { game.message = 'Not enough materials.'; return; }
  game.inventory = craft(game.inventory, recipe);
  if (recipeName === 'weapon') game.player.weaponLevel += 1;
  game.message = `${recipeName} crafted.`;
}
