import { canCraft, craft, recipes } from './crafting';
import { ignite, isTerrain, stepFluids } from './fluids';
import { clearTerrain, defaultLab, generateTerrain, hardness, spawnPoint } from './lab';
import type { Cell, EffectKind, GameInput, GameState, Inventory, LabSettings, Particle, ParticleKind, Projectile } from './model';
import { defaultShotgunBuild, shotgunStats, type ShotgunStats } from './shotgun';
import { defaultSlots, weapons } from './weapons';

const initialInventory = (): Inventory => ({ wood: 0, ore: 0, grain: 3, bomb: 1, ale: 1, weapon: 0 });
const collectable: Cell[] = ['wood', 'ore'];
const gravity = 0.055;
const jumpVelocity = -0.72;
/** the player walks up bumps this many cells high */
const stepHeight = 4;
/** projectiles leave from the player's chest, this far above the feet */
const chestHeight = 12;
/** in water: share of gravity felt, drag on vertical speed, and swim stroke strength (of a jump) */
const buoyancy = { gravity: 0.25, drag: 0.9, stroke: 0.5 };
export const maxHealth = 100;
/** damage per tick while touching fire, and the most a blast can deal right at its centre (falls off to 0 at twice its radius) */
const damage = { fire: 0.4, bomb: 45, gasBlast: 12 };
const gasBlastRadius = 3;
/** embers drifting up from fire: spawn chance per sampled fire cell, and the particle cap */
const emberSpawnChance = 0.2;
const maxParticles = 500;
/** ale: ticks the speed boost lasts (60 ticks = 1 second) */
export const aleTicks = 600;
/** ticks each effect stays on screen */
export const effectTicks: Record<EffectKind, number> = { explode: 20, hit: 6, dig: 10, pickup: 16, flash: 4 };

function scaleOf(game: GameState): number {
  return Math.max(1, Math.floor(game.world.length / 60));
}

/** the lab: a closed room (stone border) filled by the terrain generator, player at the spawn point */
export function createGame(width = 768, height = 480, settings: LabSettings = defaultLab): GameState {
  const world = Array.from({ length: height }, () => Array.from({ length: width }, (): Cell => 'empty'));
  generateTerrain(world, settings);
  const spawn = spawnPoint(world);
  return {
    world,
    player: { x: spawn.x, y: spawn.y, velocityX: 0, velocityY: 0, facing: 1, motion: 'idle', motionFrame: 0, animationTick: 0, attackTicks: 0, speed: 1, aleTicks: 0, weaponLevel: 0, health: maxHealth, hurtTicks: 0, slowTicks: 0, slowFactor: 1 },
    inventory: initialInventory(), particles: [], effects: [], projectiles: [],
    slots: [...defaultSlots], activeSlot: 0, cooldown: 0, shotgun: defaultShotgunBuild(), burst: null, lab: { ...settings }, tick: 0,
    message: '実験室: 右ドラッグで地形を描く。数字キー / ホイールで武器を切り替え。',
  };
}

function hurt(game: GameState, amount: number): void {
  if (amount <= 0) return;
  game.player.health = Math.max(0, game.player.health - amount);
  game.player.hurtTicks = Math.max(game.player.hurtTicks, 10);
  if (game.player.health > 0) return;
  respawn(game);
  game.player.health = maxHealth;
  game.message = '倒れた… 開始地点に戻ります。';
}

/** blast damage to the player: full at the centre, none beyond twice the blast radius (measured to the chest) */
function blastDamage(game: GameState, x: number, y: number, radius: number, most: number): void {
  const d = Math.hypot(game.player.x - x, game.player.y - chestHeight - y);
  hurt(game, most * Math.max(0, 1 - d / (2 * radius)));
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
  game.projectiles = [];
  game.burst = null;
}

/** regenerate the lab with new settings and put the player back at the spawn point */
export function regenerate(game: GameState, settings: LabSettings): void {
  game.lab = { ...settings };
  generateTerrain(game.world, game.lab);
  respawn(game);
  game.message = `地形を生成しました（シード ${settings.seed}、密度 ${Math.round(settings.density * 100)}%）。`;
}

export function clearLab(game: GameState, keepFloor: boolean): void {
  clearTerrain(game.world, keepFloor);
  if (keepFloor) respawn(game);
  game.message = keepFloor ? '地形を消去しました（床を残す）。' : '地形を消去しました。';
}

function inBounds(game: GameState, x: number, y: number): boolean {
  return y > 0 && y < game.world.length - 1 && x > 0 && x < game.world[0].length - 1;
}

function isSolid(game: GameState, x: number, y: number): boolean {
  return !inBounds(game, x, y) || isTerrain(game.world[y][x]);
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
function breakCircle(game: GameState, cx: number, cy: number, radius: number, power: number): Cell {
  const counts = new Map<Cell, number>();
  for (let y = Math.floor(cy - radius); y <= Math.ceil(cy + radius); y++) {
    for (let x = Math.floor(cx - radius); x <= Math.ceil(cx + radius); x++) {
      if (!inBounds(game, x, y) || (x - cx) ** 2 + (y - cy) ** 2 > radius * radius + 0.5) continue;
      const cell = game.world[y][x];
      if (!isTerrain(cell) || hardness[cell] > power) continue;
      game.world[y][x] = 'empty';
      counts.set(cell, (counts.get(cell) ?? 0) + 1);
      if (cell === 'ore' || cell === 'wood') game.inventory[cell] += 1;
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
    const broken = breakCircle(game, aim.x, aim.y, spec.radius, spec.power);
    addEffect(game, broken === 'empty' ? 'hit' : 'dig', aim.x, aim.y, broken);
    game.player.attackTicks = 8;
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
  const kick = stats.recoil * scaleOf(game) / 8;
  game.player.velocityX -= Math.cos(angle) * kick;
  game.player.velocityY -= Math.sin(angle) * kick * 0.8;
  game.player.slowTicks = Math.max(game.player.slowTicks, stats.handling);
  game.player.slowFactor = stats.moveWhileFiring;
  game.player.attackTicks = 8;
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
    blastDamage(game, x, y, spec.radius, damage.bomb);
  } else {
    addEffect(game, broken === 'empty' || shot.weapon === 'gun' || shot.weapon === 'shotgun' ? 'hit' : 'dig', x, y, broken);
    if (shot.incendiary) {
      ignite(game.world, x, y, 4);
      if (inBounds(game, x, y) && game.world[y][x] === 'empty' && random() < 0.5) game.world[y][x] = 'fire';
    } else ignite(game.world, x, y, 2); // the spark of the hit lights gas right next to it
  }
}

/** move projectiles one cell at a time so fast shots cannot pass through thin walls */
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
      shot.x = nx;
      shot.y = ny;
    }
    return shot.age < (shot.maxAge ?? 600);
  });
}

function movePlayer(game: GameState, input: GameInput): void {
  const scale = scaleOf(game);
  game.player.animationTick += 1;
  game.player.aleTicks = Math.max(0, game.player.aleTicks - 1);
  game.player.slowTicks = Math.max(0, game.player.slowTicks - 1);
  game.player.speed = (game.player.aleTicks > 0 ? 1.6 : 1) * (game.player.slowTicks > 0 ? game.player.slowFactor : 1);
  if (game.player.velocityX !== 0) {
    const nextX = game.player.x + game.player.velocityX;
    const footY = Math.floor(game.player.y);
    let moved = false;
    for (let up = 0; up <= stepHeight; up++) {
      if (!isSolid(game, Math.floor(nextX), footY - up)) {
        game.player.x = nextX;
        game.player.y -= up;
        moved = true;
        break;
      }
    }
    if (!moved) game.player.velocityX = 0;
    game.player.velocityX *= 0.82;
    if (Math.abs(game.player.velocityX) < 0.01) game.player.velocityX = 0;
  }
  const direction = Math.sign(input.moveX ?? 0);
  if (direction !== 0) {
    game.player.facing = direction as -1 | 1;
    const nextX = game.player.x + direction * game.player.speed * 0.1 * scale;
    const footY = Math.floor(game.player.y);
    // walk up small bumps: find the lowest free cell within stepHeight above the feet
    for (let up = 0; up <= stepHeight; up++) {
      if (!isSolid(game, Math.floor(nextX), footY - up)) {
        game.player.x = nextX;
        game.player.y -= up;
        break;
      }
    }
  }
  const tileX = Math.floor(game.player.x);
  const tileY = Math.floor(game.player.y);
  const swimming = game.world[tileY]?.[tileX] === 'water';
  if (input.jump && isSolid(game, tileX, tileY + 1)) game.player.velocityY = jumpVelocity * scale;
  else if (input.jump && swimming) game.player.velocityY = jumpVelocity * scale * buoyancy.stroke;
  game.player.velocityY += gravity * scale * (swimming ? buoyancy.gravity : 1);
  if (swimming) game.player.velocityY *= buoyancy.drag;
  const nextY = game.player.y + game.player.velocityY;
  if (game.player.velocityY > 0 && isSolid(game, tileX, Math.floor(nextY + 0.95))) {
    game.player.y = Math.floor(nextY + 0.95) - 1;
    game.player.velocityY = 0;
  } else if (game.player.velocityY < 0 && isSolid(game, tileX, Math.floor(nextY))) {
    game.player.y = Math.floor(game.player.y);
    game.player.velocityY = 0;
  } else game.player.y = nextY;
  if (isSolid(game, tileX, Math.floor(game.player.y))) respawnIfBuried(game);

  game.player.attackTicks = Math.max(0, game.player.attackTicks - 1);
  game.player.hurtTicks = Math.max(0, game.player.hurtTicks - 1);
  if (game.player.hurtTicks > 0) {
    game.player.motion = 'hurt';
    game.player.motionFrame = 0;
  } else if (game.player.attackTicks > 0) {
    game.player.motion = 'attack';
    game.player.motionFrame = game.player.attackTicks > 4 ? 0 : 1;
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
  const x = Math.floor(game.player.x);
  for (let y = Math.floor(game.player.y); y > 0; y--) {
    if (!isSolid(game, x, y)) { game.player.y = y; game.player.velocityY = 0; return; }
  }
  respawn(game);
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
  game.tick += 1;
  const fluidEvents = stepFluids(game.world, game.tick, random);
  for (const blast of fluidEvents.blasts) {
    breakCircle(game, blast.x, blast.y, gasBlastRadius, 1);
    blastDamage(game, blast.x, blast.y, gasBlastRadius, damage.gasBlast);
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
