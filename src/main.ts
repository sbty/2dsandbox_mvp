import { buyOffer, buyTalent, clearLab, craftRecipe, createGame, nearMerchant, offerEquipped, regenerate, toggleShop, updateGame } from './game';
import { paint } from './lab';
import { cameraOffset, cellSize, render } from './render';
import type { BarrelId, Cell, EnchantmentId, GameInput, GripId, ModifierId, PartOffer, PartSlot, TriggerId, WeaponId } from './model';
import { talentIds, talentPrice, talents } from './shop';
import { barrels, enchantments, grips, modifiers, shotgunStats, triggers, type PartSpec } from './shotgun';
import { maxSlots, weaponIds, weapons } from './weapons';
import './style.css';

function element<T extends HTMLElement>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`${selector} was not found`);
  return found;
}

const canvas = element<HTMLCanvasElement>('#game');
const ctx = canvas.getContext('2d');
if (!ctx) throw new Error('Canvas 2D context is unavailable');
const context: CanvasRenderingContext2D = ctx;
const game = createGame(canvas.width, canvas.height);
const held = new Set<string>();
let pending: GameInput = {};
let pointer = { x: Math.floor(game.player.x) + 8, y: Math.floor(game.player.y) };
let firing = false;
let painting = false;

// ---------------------------------------------------------------- lab panel
const seedInput = element<HTMLInputElement>('#seed');
const densityInput = element<HTMLInputElement>('#density');
const densityValue = element<HTMLOutputElement>('#density-value');
const keepFloor = element<HTMLInputElement>('#keep-floor');
const brushCell = element<HTMLSelectElement>('#brush-cell');
const brushSize = element<HTMLInputElement>('#brush-size');
const brushSizeValue = element<HTMLOutputElement>('#brush-size-value');
const slotList = element<HTMLDivElement>('#slots');

seedInput.value = String(game.lab.seed);
densityInput.value = String(game.lab.density);
const showDensity = (): void => { densityValue.value = `${Math.round(Number(densityInput.value) * 100)}%`; };
showDensity();
densityInput.addEventListener('input', showDensity);
brushSize.addEventListener('input', () => { brushSizeValue.value = brushSize.value; });
element<HTMLButtonElement>('#seed-random').addEventListener('click', () => {
  seedInput.value = String(1 + Math.floor(Math.random() * 99999));
  regenerate(game, { seed: Number(seedInput.value), density: Number(densityInput.value) });
});
element<HTMLButtonElement>('#generate').addEventListener('click', () => {
  regenerate(game, { seed: Math.max(1, Math.floor(Number(seedInput.value) || 1)), density: Number(densityInput.value) });
});
element<HTMLButtonElement>('#clear').addEventListener('click', () => clearLab(game, keepFloor.checked));

/** one select per slot; changing it puts that weapon (or nothing) in the slot */
function renderSlots(): void {
  slotList.replaceChildren(...game.slots.map((id, index) => {
    const label = document.createElement('label');
    label.textContent = `${index + 1} `;
    const select = document.createElement('select');
    for (const value of ['', ...weaponIds]) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = value ? weapons[value as WeaponId].name : '（空き）';
      option.selected = (id ?? '') === value;
      select.append(option);
    }
    select.addEventListener('change', () => { game.slots[index] = (select.value || null) as WeaponId | null; select.blur(); });
    label.append(select);
    return label;
  }));
}
renderSlots();

// ---------------------------------------------------------------- shotgun parts panel
const shotgunParts = element<HTMLDivElement>('#shotgun-parts');
const shotgunStatsOut = element<HTMLOutputElement>('#shotgun-stats');

function showShotgunStats(): void {
  const stats = shotgunStats(game.shotgun);
  const spreadDeg = Math.round(stats.spread * 180 / Math.PI);
  const burst = stats.burst > 1 ? `${stats.burst}点バースト（間隔${stats.burstInterval}）・リロード${stats.cooldown}` : `間隔${stats.cooldown}`;
  const extras = [stats.pierce > 0 ? `貫通${stats.pierce}` : '', stats.incendiary ? '炎上' : ''].filter(Boolean).join('・');
  shotgunStatsOut.value = `ペレット${stats.pellets} / 拡散±${spreadDeg}° / ${burst} / 反動${stats.recoil.toFixed(2)} / 対人${stats.npcDamage.toFixed(1)}×${stats.pellets} / 地形${stats.terrainDamage}（威力${stats.power}）${extras ? ` / ${extras}` : ''}`;
}

function partSelect<T extends string>(table: Record<T, PartSpec>, current: T, onChange: (value: T) => void): HTMLSelectElement {
  const select = document.createElement('select');
  for (const [value, spec] of Object.entries(table) as Array<[T, PartSpec]>) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = spec.name;
    option.title = spec.note;
    option.selected = value === current;
    select.append(option);
  }
  select.addEventListener('change', () => { onChange(select.value as T); showShotgunStats(); select.blur(); });
  return select;
}

function optionalSelect<T extends string>(table: Record<T, PartSpec>, current: T | undefined, onChange: (value: T | undefined) => void): HTMLSelectElement {
  const select = document.createElement('select');
  const none = document.createElement('option');
  none.value = '';
  none.textContent = '（なし）';
  none.selected = current === undefined;
  select.append(none);
  for (const [value, spec] of Object.entries(table) as Array<[T, PartSpec]>) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = spec.name;
    option.title = spec.note;
    option.selected = value === current;
    select.append(option);
  }
  select.addEventListener('change', () => { onChange((select.value || undefined) as T | undefined); showShotgunStats(); select.blur(); });
  return select;
}

const partSlots: Array<{ slot: PartSlot; label: string }> = [
  { slot: 'barrel', label: 'バレル' },
  { slot: 'trigger', label: 'トリガー' },
  { slot: 'grip', label: 'グリップ' },
];
for (const { slot, label } of partSlots) {
  const wrap = document.createElement('label');
  wrap.textContent = `${label} `;
  if (slot === 'barrel') wrap.append(partSelect<BarrelId>(barrels, game.shotgun.barrel, (value) => { game.shotgun.barrel = value; }));
  if (slot === 'trigger') wrap.append(partSelect<TriggerId>(triggers, game.shotgun.trigger, (value) => { game.shotgun.trigger = value; }));
  if (slot === 'grip') wrap.append(partSelect<GripId>(grips, game.shotgun.grip, (value) => { game.shotgun.grip = value; }));
  wrap.append(optionalSelect<EnchantmentId>(enchantments, game.shotgun.enchantments[slot], (value) => { game.shotgun.enchantments[slot] = value; }));
  wrap.append(optionalSelect<ModifierId>(modifiers, game.shotgun.modifiers[slot], (value) => { game.shotgun.modifiers[slot] = value; }));
  shotgunParts.append(wrap);
}
showShotgunStats();
element<HTMLButtonElement>('#slot-add').addEventListener('click', () => {
  if (game.slots.length < maxSlots) { game.slots.push(null); renderSlots(); }
});
element<HTMLButtonElement>('#slot-remove').addEventListener('click', () => {
  if (game.slots.length > 1) { game.slots.pop(); game.activeSlot = Math.min(game.activeSlot, game.slots.length - 1); renderSlots(); }
});

// ---------------------------------------------------------------- merchant shop
const shopEl = element<HTMLDivElement>('#shop');
const shopGold = element<HTMLSpanElement>('#shop-gold');
const shopParts = element<HTMLDivElement>('#shop-parts');
const shopTalents = element<HTMLDivElement>('#shop-talents');
const shopMessage = element<HTMLParagraphElement>('#shop-message');
const slotLabels: Record<PartSlot, string> = { barrel: 'バレル', trigger: 'トリガー', grip: 'グリップ' };

function offerText(offer: PartOffer): { name: string; note: string } {
  const spec = offer.slot === 'barrel' ? barrels[offer.part as BarrelId]
    : offer.slot === 'trigger' ? triggers[offer.part as TriggerId]
    : grips[offer.part as GripId];
  const extras = [
    offer.enchantment ? `エンチャント: ${enchantments[offer.enchantment].name}` : '',
    offer.modifier ? `モディファイア: ${modifiers[offer.modifier].name}` : '',
  ].filter(Boolean).join(' / ');
  return { name: `${slotLabels[offer.slot]}: ${spec.name}`, note: extras ? `${spec.note}（${extras}）` : spec.note };
}

function shopItem(name: string, note: string, buttonText: string, disabled: boolean, onBuy: () => void): HTMLDivElement {
  const row = document.createElement('div');
  row.className = 'shop-item';
  const grow = document.createElement('span');
  grow.className = 'grow';
  const title = document.createElement('span');
  title.className = 'name';
  title.textContent = name;
  const sub = document.createElement('span');
  sub.className = 'note';
  sub.textContent = note;
  grow.append(title, sub);
  const button = document.createElement('button');
  button.type = 'button';
  button.innerHTML = buttonText;
  button.disabled = disabled;
  button.addEventListener('click', () => { onBuy(); renderShop(); showShotgunStats(); });
  row.append(grow, button);
  return row;
}

function renderShop(): void {
  shopGold.textContent = `所持ゴールド: ${game.gold}G`;
  shopParts.replaceChildren(...game.shop.offers.map((offer, index) => {
    const { name, note } = offerText(offer);
    const equipped = offerEquipped(game, offer);
    const afford = game.gold >= offer.price;
    const label = equipped ? '装備中' : afford ? `<span class="price">${offer.price}G</span> で買う` : `<span class="price">${offer.price}G</span>（不足）`;
    return shopItem(name, note, label, equipped || !afford, () => { buyOffer(game, index); });
  }));
  shopTalents.replaceChildren(...talentIds.map((id) => {
    const spec = talents[id];
    const level = game.talents[id];
    const price = talentPrice(id, level);
    const afford = price !== null && game.gold >= price;
    const label = price === null ? '最大' : afford ? `<span class="price">${price}G</span> で買う` : `<span class="price">${price}G</span>（不足）`;
    return shopItem(`${spec.name} Lv${level}/${spec.maxLevel}`, spec.note, label, price === null || !afford, () => { buyTalent(game, id); });
  }));
  shopMessage.textContent = game.message;
}

function syncShopUi(): void {
  shopEl.hidden = !game.shop.open;
  if (game.shop.open) renderShop();
}
element<HTMLButtonElement>('#shop-close').addEventListener('click', () => { toggleShop(game); syncShopUi(); });

// ---------------------------------------------------------------- input
const typing = (target: EventTarget | null): boolean => target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;

window.addEventListener('keydown', (event) => {
  if (typing(event.target)) return;
  const key = event.key.toLowerCase();
  const controls = ['w', 'a', 'd', 'arrowup', 'arrowleft', 'arrowright', 'e', 'f', 'r', 'z', 'x', 'c', ' '];
  if (controls.includes(key) || /^[1-9]$/.test(key)) event.preventDefault();
  held.add(key);
  if (/^[1-9]$/.test(key)) pending = { ...pending, selectSlot: Number(key) - 1 };
  if (game.shop.open) {
    if (key === 'e' || key === 'escape') { toggleShop(game); syncShopUi(); }
    return;
  }
  if (key === 'z') craftRecipe(game, 'weapon');
  if (key === 'x') craftRecipe(game, 'bomb');
  if (key === 'c') craftRecipe(game, 'ale');
  // E trades when the merchant is near, otherwise it gathers as before
  if (key === 'e') {
    if (nearMerchant(game)) { toggleShop(game); syncShopUi(); }
    else pending = { ...pending, gather: true };
  }
  if (key === 'f') pending = { ...pending, use: true };
  if (key === 'r') pending = { ...pending, drink: true };
});
window.addEventListener('keyup', (event) => held.delete(event.key.toLowerCase()));
canvas.addEventListener('mousemove', (event) => {
  const rect = canvas.getBoundingClientRect();
  const screenX = Math.floor((event.clientX - rect.left) * canvas.width / rect.width / cellSize);
  pointer = { x: screenX + cameraOffset(game, Math.ceil(canvas.width / cellSize)), y: Math.floor((event.clientY - rect.top) * canvas.height / rect.height / cellSize) };
});
canvas.addEventListener('mousedown', (event) => {
  if (event.button === 0) firing = true;
  if (event.button === 2) painting = true;
});
window.addEventListener('mouseup', (event) => {
  if (event.button === 0) firing = false;
  if (event.button === 2) painting = false;
});
canvas.addEventListener('contextmenu', (event) => event.preventDefault());
canvas.addEventListener('wheel', (event) => {
  event.preventDefault();
  pending = { ...pending, cycleSlot: event.deltaY > 0 ? 1 : -1 };
}, { passive: false });

function frame(): void {
  if (game.shop.open) {
    // trading pauses the simulation; keep the panel in sync with the game state
    pending = {};
    firing = false;
    if (shopEl.hidden) syncShopUi();
    render(context, game, pointer);
    requestAnimationFrame(frame);
    return;
  }
  if (!shopEl.hidden) shopEl.hidden = true;
  const moveX = (held.has('d') || held.has('arrowright') ? 1 : 0) - (held.has('a') || held.has('arrowleft') ? 1 : 0);
  const jump = held.has('w') || held.has('arrowup') || held.has(' ');
  if (painting) paint(game.world, pointer.x, pointer.y, Number(brushSize.value), brushCell.value as Cell);
  updateGame(game, { ...pending, moveX, jump, use: pending.use || firing, aim: pointer });
  pending = {};
  render(context, game, pointer);
  requestAnimationFrame(frame);
}
frame();
