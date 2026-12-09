import type { Cell, Effect, GameState, Particle, PlayerMotion, Projectile, WeaponId } from './model';
import { effectTicks, inReach, maxHealth } from './game';
import { isTerrain } from './fluids';
import { weapons } from './weapons';
import playerUrl from './assets/game/player.png';
import effectsUrl from './assets/game/world_effects.png';
import debrisUrl from './assets/game/terrain_debris.png';
import stoneUrl from './assets/game/stone_projectile.png';
import bulletUrl from './assets/game/gun_projectile.png';
import dirtUrl from './assets/game/terrain_dirt.png';
import sandUrl from './assets/game/terrain_sand.png';
import rockUrl from './assets/game/terrain_rock.png';
import mossUrl from './assets/game/terrain_moss_rock.png';

export const cellSize = 1;
const playerCell = { w: 16, h: 24, feet: 22 }; // feet = row of the soles inside a cell
const effectCell = 16;
const debrisCell = 8;
const shotCell = 8;
const background: RGB = [11, 10, 16];
const moss: readonly RGB[] = [[51, 82, 36], [74, 114, 50], [103, 147, 66], [106, 140, 62]];
const gold: RGB = [217, 164, 65];
const root: RGB = [92, 62, 38];

type RGB = readonly [number, number, number];
interface Texture { data: Uint8ClampedArray; width: number }
type Material = 'dirt' | 'sand' | 'rock' | 'moss';

function image(url: string): HTMLImageElement {
  const img = new Image();
  img.src = url;
  return img;
}

const sheets = { player: image(playerUrl), effects: image(effectsUrl), debris: image(debrisUrl), stone: image(stoneUrl), bullet: image(bulletUrl) };
const textures: Partial<Record<Material, Texture>> = {};

function loadTexture(url: string, key: Material): void {
  const img = image(url);
  img.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const g = canvas.getContext('2d');
    if (!g) return;
    g.drawImage(img, 0, 0);
    textures[key] = { data: g.getImageData(0, 0, img.width, img.height).data, width: img.width };
  };
}
loadTexture(dirtUrl, 'dirt');
loadTexture(sandUrl, 'sand');
loadTexture(rockUrl, 'rock');
loadTexture(mossUrl, 'moss');

function ready(img: HTMLImageElement): boolean {
  return img.complete && img.naturalWidth > 0;
}

function hash(x: number, y: number): number {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

/** pixel of one of the 16 seamless center tiles (sheet tiles 0-15), picked per 16x16 block of the world */
function texel(texture: Texture, x: number, y: number): RGB {
  const tile = hash(x >> 4, y >> 4) % 16;
  const i = (((tile >> 3) * 16 + (y & 15)) * texture.width + (tile & 7) * 16 + (x & 15)) * 4;
  return [texture.data[i], texture.data[i + 1], texture.data[i + 2]];
}

function mix(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

type Ground = Exclude<Cell, 'empty' | 'water' | 'gas' | 'fire'>;
const flat: Record<Ground, RGB> = { dirt: [70, 44, 37], sand: [143, 109, 54], stone: [45, 51, 68], moss: [44, 58, 46], wood: [118, 76, 49], ore: gold };
const textureOf: Record<Ground, Material> = { dirt: 'dirt', sand: 'sand', stone: 'rock', moss: 'moss', wood: 'dirt', ore: 'rock' };
const water = { body: [34, 88, 160] as RGB, deep: [24, 64, 128] as RGB, crest: [150, 206, 240] as RGB, under: [70, 140, 210] as RGB };
const gasTint: RGB = [128, 150, 64];
const flame: readonly RGB[] = [[255, 246, 192], [255, 211, 77], [255, 138, 42], [224, 67, 31]];

/** water: translucent blue with a light crest and a slow shimmer; gas: a faint drifting yellow-green haze; fire: flicker */
function fluidColor(cell: Cell, x: number, y: number, tick: number, above: Cell | undefined): RGB {
  if (cell === 'fire') return flame[hash(x, y + tick) & 3];
  if (cell === 'gas') return mix(background, gasTint, 0.22 + 0.04 * (hash(x >> 2, (y + (tick >> 3)) >> 2) & 3));
  if (above !== 'water' && !isTerrainCell(above)) return water.crest;
  const shimmer = 0.9 + 0.05 * (hash(x >> 1, (y + (tick >> 2)) >> 1) & 3);
  const base = mix(water.body, water.deep, Math.min(1, (hash(x >> 3, y >> 3) & 7) / 20));
  return [base[0] * shimmer, base[1] * shimmer, base[2] * shimmer];
}

function isTerrainCell(cell: Cell | undefined): boolean {
  return cell !== undefined && isTerrain(cell);
}

function materialColor(cell: Ground, x: number, y: number): RGB {
  const texture = textures[textureOf[cell]];
  if (!texture) return flat[cell];
  const base = texel(texture, x, y);
  if (cell === 'ore') return mix(base, gold, (hash(x, y) & 3) === 0 ? 0.8 : 0.55);
  if (cell === 'wood') return mix(base, root, 0.6);
  return base;
}

export function cameraOffset(game: GameState, columns: number): number {
  return Math.max(0, Math.min(game.world[0].length - columns, Math.floor(game.player.x) - Math.floor(columns * 0.35)));
}

/** terrain textured per cell; cells near air are shaded from the upper left (lit tops, dark ceilings), stone tops get moss */
function drawTerrain(image: ImageData, game: GameState, cameraX: number): void {
  const { width, height } = image;
  const m = 3;
  const sw = width + 2 * m;
  const solid = new Uint8Array(sw * (height + 2 * m));
  for (let y = -m; y < height + m; y++) {
    const row = game.world[y];
    for (let x = -m; x < width + m; x++) solid[(y + m) * sw + x + m] = isTerrain(row?.[x + cameraX] ?? 'stone') ? 1 : 0;
  }
  const air = (x: number, y: number): boolean => solid[(y + m) * sw + x + m] === 0;
  for (let y = 0; y < height; y++) {
    for (let sx = 0; sx < width; sx++) {
      const offset = (y * width + sx) * 4;
      const cell = game.world[y]?.[sx + cameraX] ?? 'stone';
      let color: RGB = background;
      if (cell !== 'empty' && !isTerrain(cell)) color = fluidColor(cell, sx + cameraX, y, game.tick, game.world[y - 1]?.[sx + cameraX]);
      else if (cell !== 'empty') {
        const x = sx + cameraX;
        color = materialColor(cell as Ground, x, y);
        let k = 1;
        if (air(sx, y + 1)) k = 0.55;
        else if (air(sx, y + 2)) k = 0.7;
        else if (air(sx, y + 3)) k = 0.85;
        if (air(sx - 1, y) || air(sx + 1, y)) k *= 0.78;
        else if (air(sx - 2, y) || air(sx + 2, y)) k *= 0.9;
        const mossy = cell === 'stone' || cell === 'moss';
        if (air(sx, y - 1)) {
          if (mossy) color = moss[2 + (hash(x, y) & 1)];
          else k *= 1.2;
        } else if (air(sx, y - 2) && mossy && (hash(x, y) & 3) !== 0) color = moss[hash(x, y) & 1];
        color = [color[0] * k, color[1] * k, color[2] * k];
      }
      image.data[offset] = color[0];
      image.data[offset + 1] = color[1];
      image.data[offset + 2] = color[2];
      image.data[offset + 3] = 255;
    }
  }
}

function playerFrame(motion: PlayerMotion, frame: number): number {
  // player.png: 0 idle, 1-4 walk, 5 rising (legs tucked), 6 falling (legs down), 7 hurt
  if (motion === 'walk') return 1 + frame;
  if (motion === 'jump') return frame === 0 ? 5 : 6;
  if (motion === 'attack') return frame === 0 ? 1 : 0;
  if (motion === 'hurt') return 7;
  return 0;
}

function drawPlayer(ctx: CanvasRenderingContext2D, game: GameState, cameraX: number): void {
  if (!ready(sheets.player)) return;
  const x = Math.floor(game.player.x - cameraX);
  const y = Math.floor(game.player.y) - playerCell.feet;
  const frame = playerFrame(game.player.motion, game.player.motionFrame);
  const sx = (frame % 4) * playerCell.w;
  const sy = Math.floor(frame / 4) * playerCell.h;
  ctx.save();
  ctx.translate(x, 0);
  if (game.player.facing < 0) ctx.scale(-1, 1);
  ctx.drawImage(sheets.player, sx, sy, playerCell.w, playerCell.h, -playerCell.w / 2, y, playerCell.w, playerCell.h);
  ctx.restore();
}

/** world_effects.png cell for an effect at its current age (0 dig dirt, 1 dig sand, 2 dig rock, 3-6 explosion, 11 pickup, 12 hit) */
function effectFrame(effect: Effect): number {
  if (effect.kind === 'explode') return 3 + Math.min(3, Math.floor(effect.age / (effectTicks.explode / 4)));
  if (effect.kind === 'dig') return effect.material === 'stone' || effect.material === 'moss' ? 2 : effect.material === 'ore' || effect.material === 'sand' ? 1 : 0;
  return effect.kind === 'pickup' ? 11 : 12;
}

function drawEffectCell(ctx: CanvasRenderingContext2D, frame: number, x: number, y: number): void {
  ctx.drawImage(sheets.effects, (frame % 4) * effectCell, Math.floor(frame / 4) * effectCell, effectCell, effectCell, x, y, effectCell, effectCell);
}

function drawEffects(ctx: CanvasRenderingContext2D, game: GameState, cameraX: number): void {
  if (!ready(sheets.effects)) return;
  for (const effect of game.effects) {
    const t = effect.age / effectTicks[effect.kind];
    const rise = effect.kind === 'pickup' ? Math.floor(effect.age * 0.5) : effect.kind === 'dig' ? Math.floor(effect.age * 0.3) : 0;
    ctx.globalAlpha = effect.kind === 'explode' ? 1 : 1 - t * t;
    drawEffectCell(ctx, effectFrame(effect), effect.x - cameraX - 8, effect.y - 8 - rise);
  }
  ctx.globalAlpha = 1;
}

/** stone_projectile.png frames 0/1 alternate (spin); gun_projectile.png frame 0 is turned along the flight; bombs use the small explosion frame */
function drawProjectiles(ctx: CanvasRenderingContext2D, shots: Projectile[], cameraX: number): void {
  for (const shot of shots) {
    const x = Math.floor(shot.x - cameraX);
    const y = Math.floor(shot.y);
    if (shot.weapon === 'gun' && ready(sheets.bullet)) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.atan2(shot.vy, shot.vx));
      ctx.drawImage(sheets.bullet, 0, 0, shotCell, shotCell, -6, -4, shotCell, shotCell);
      ctx.restore();
    } else if (shot.weapon === 'sling' && ready(sheets.stone)) {
      ctx.drawImage(sheets.stone, (Math.floor(shot.age / 4) % 2) * shotCell, 0, shotCell, shotCell, x - 4, y - 4, shotCell, shotCell);
    } else {
      ctx.fillStyle = '#2a2420';
      ctx.fillRect(x - 2, y - 2, 4, 4);
      ctx.fillStyle = (shot.age >> 2) % 2 ? '#ffd84a' : '#ff8a2a';
      ctx.fillRect(x + 1, y - 3, 1, 1); // fuse spark
    }
  }
}

function drawParticles(ctx: CanvasRenderingContext2D, particles: Particle[], cameraX: number): void {
  particles.forEach((particle, index) => {
    const x = Math.floor(particle.x - cameraX);
    const y = Math.floor(particle.y);
    if (particle.kind === 'spark' || !ready(sheets.debris)) {
      ctx.globalAlpha = 0.3;
      ctx.fillStyle = particle.color;
      ctx.fillRect(x - 1, y - 1, 3, 3);
      ctx.globalAlpha = 1;
      ctx.fillRect(x, y, 1, 1);
      return;
    }
    // terrain_debris.png rows: 0 dirt, 1 sand, 2 rock, 3 moss rock
    const row = particle.kind === 'rock' ? 2 : particle.kind === 'ore' ? 1 : 0;
    ctx.drawImage(sheets.debris, (index % 8) * debrisCell, row * debrisCell, debrisCell, debrisCell, x - 4, y - 4, debrisCell, debrisCell);
  });
}

/** tiny pixel icons for the slot bar (pickaxe and hammer have no sprite of their own) */
function drawWeaponIcon(ctx: CanvasRenderingContext2D, id: WeaponId, x: number, y: number): void {
  const px = (color: string, cells: Array<[number, number, number?, number?]>): void => {
    ctx.fillStyle = color;
    for (const [cx, cy, w = 1, h = 1] of cells) ctx.fillRect(x + cx, y + cy, w, h);
  };
  if (id === 'pickaxe') { px('#8a5a32', [[7, 4, 1, 10]]); px('#a9aeb8', [[3, 3, 9, 1], [2, 4], [12, 4]]); }
  else if (id === 'hammer') { px('#8a5a32', [[7, 6, 1, 8]]); px('#a9aeb8', [[4, 3, 7, 3]]); px('#d6dae2', [[4, 3, 7, 1]]); }
  else if (id === 'bomb') { px('#2a2420', [[5, 6, 6, 6], [6, 5, 4, 8], [4, 7, 8, 4]]); px('#ffd84a', [[10, 3]]); px('#8a7a50', [[9, 4]]); }
  else if (id === 'gun' && ready(sheets.bullet)) { px('#5a5f6a', [[3, 6, 9, 3], [4, 9, 3, 4]]); px('#ffd84a', [[13, 7]]); }
  else if (id === 'sling' && ready(sheets.stone)) ctx.drawImage(sheets.stone, 0, 0, shotCell, shotCell, x + 4, y + 4, shotCell, shotCell);
  else if (id === 'water') { px('#3a78c8', [[6, 6, 4, 6], [5, 8, 6, 3], [7, 4, 2, 2]]); px('#a6dcff', [[6, 7]]); }
  else if (id === 'sand') { px('#a8823e', [[3, 10, 10, 3], [5, 8, 6, 2], [7, 6, 2, 2]]); px('#d4b272', [[7, 6], [5, 8]]); }
  else if (id === 'gas') { px('#7a8c3a', [[4, 7, 8, 4], [5, 5, 4, 2], [9, 6, 2, 1]]); px('#a8b85a', [[5, 5, 2, 1]]); }
  else if (id === 'fire') { px('#e0431f', [[5, 7, 6, 6], [6, 5, 3, 2]]); px('#ff8a2a', [[6, 8, 4, 4], [8, 4]]); px('#ffd34d', [[7, 9, 2, 3]]); }
}

/** HP meter: red bar over a dark track, white flash while hurt, numbers to the right */
function drawHealth(ctx: CanvasRenderingContext2D, game: GameState, x: number, y: number): void {
  const width = 200;
  const height = 10;
  const share = game.player.health / maxHealth;
  ctx.fillStyle = '#2a1418';
  ctx.fillRect(x, y, width, height);
  ctx.fillStyle = game.player.hurtTicks > 6 ? '#ffffff' : share > 0.3 ? '#c8402e' : '#ff7a3a';
  ctx.fillRect(x, y, Math.ceil(width * share), height);
  ctx.fillStyle = 'rgba(255, 255, 255, .25)';
  ctx.fillRect(x, y, Math.ceil(width * share), 2);
  ctx.strokeStyle = '#5a3a40';
  ctx.strokeRect(x - 0.5, y - 0.5, width + 1, height + 1);
  ctx.fillStyle = '#f6dfb1';
  ctx.font = 'bold 11px monospace';
  ctx.fillText(`HP ${Math.ceil(game.player.health)}/${maxHealth}`, x + width + 8, y + 9);
}

function drawSlots(ctx: CanvasRenderingContext2D, game: GameState): void {
  const size = 18;
  const gap = 2;
  const total = game.slots.length * (size + gap) - gap;
  const left = Math.floor((ctx.canvas.width - total) / 2);
  const top = ctx.canvas.height - size - 6;
  game.slots.forEach((id, index) => {
    const x = left + index * (size + gap);
    const active = index === game.activeSlot;
    ctx.fillStyle = active ? 'rgba(60, 48, 30, .9)' : 'rgba(12, 11, 18, .8)';
    ctx.fillRect(x, top, size, size);
    ctx.strokeStyle = active ? '#ffd84a' : '#3c3546';
    ctx.strokeRect(x + 0.5, top + 0.5, size - 1, size - 1);
    if (id) drawWeaponIcon(ctx, id, x + 1, top + 1);
    ctx.fillStyle = active ? '#ffd84a' : '#8a8090';
    ctx.font = '7px monospace';
    ctx.fillText(String(index + 1), x + 2, top + 7);
  });
  if (game.cooldown > 0) {
    const id = game.slots[game.activeSlot];
    const full = id ? weapons[id].cooldown : 1;
    ctx.fillStyle = '#ffd84a';
    ctx.fillRect(left + game.activeSlot * (size + gap), top + size + 1, Math.ceil((size * game.cooldown) / full), 1);
  }
}

export function render(ctx: CanvasRenderingContext2D, game: GameState, aim?: { x: number; y: number }): void {
  const width = ctx.canvas.width;
  const height = ctx.canvas.height;
  const cameraX = cameraOffset(game, width);
  const image = ctx.createImageData(width, height);
  drawTerrain(image, game, cameraX);
  ctx.putImageData(image, 0, 0);
  ctx.imageSmoothingEnabled = false;
  drawPlayer(ctx, game, cameraX);
  drawProjectiles(ctx, game.projectiles, cameraX);
  drawParticles(ctx, game.particles, cameraX);
  drawEffects(ctx, game, cameraX);
  if (aim && ready(sheets.effects)) {
    ctx.globalAlpha = inReach(game, aim) ? 1 : 0.35; // dim when the melee weapon cannot reach
    drawEffectCell(ctx, 10, aim.x - cameraX - 7, aim.y - 8);
    ctx.globalAlpha = 1;
  }
  const id = game.slots[game.activeSlot];
  ctx.fillStyle = 'rgba(8, 9, 14, .82)'; ctx.fillRect(8, 8, 300, 70);
  drawHealth(ctx, game, 16, 16);
  ctx.fillStyle = '#f6dfb1'; ctx.font = 'bold 13px monospace';
  ctx.fillText(`WOOD ${game.inventory.wood}  ORE ${game.inventory.ore}  ALE ${game.inventory.ale}`, 16, 50);
  ctx.fillStyle = '#d8ad61'; ctx.fillText(`武器 ${game.activeSlot + 1}: ${id ? weapons[id].name : '(空き)'}`, 16, 70);
  drawSlots(ctx, game);
  ctx.fillStyle = '#ffffff'; ctx.font = '12px monospace'; ctx.fillText(game.message, 12, height - 32);
}
