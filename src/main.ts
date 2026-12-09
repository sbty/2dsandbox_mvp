import { clearLab, craftRecipe, createGame, regenerate, updateGame } from './game';
import { paint } from './lab';
import { cameraOffset, cellSize, render } from './render';
import type { Cell, GameInput, WeaponId } from './model';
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
element<HTMLButtonElement>('#slot-add').addEventListener('click', () => {
  if (game.slots.length < maxSlots) { game.slots.push(null); renderSlots(); }
});
element<HTMLButtonElement>('#slot-remove').addEventListener('click', () => {
  if (game.slots.length > 1) { game.slots.pop(); game.activeSlot = Math.min(game.activeSlot, game.slots.length - 1); renderSlots(); }
});

// ---------------------------------------------------------------- input
const typing = (target: EventTarget | null): boolean => target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;

window.addEventListener('keydown', (event) => {
  if (typing(event.target)) return;
  const key = event.key.toLowerCase();
  const controls = ['w', 'a', 'd', 'arrowup', 'arrowleft', 'arrowright', 'e', 'f', 'r', 'z', 'x', 'c', ' '];
  if (controls.includes(key) || /^[1-9]$/.test(key)) event.preventDefault();
  held.add(key);
  if (/^[1-9]$/.test(key)) pending = { ...pending, selectSlot: Number(key) - 1 };
  if (key === 'z') craftRecipe(game, 'weapon');
  if (key === 'x') craftRecipe(game, 'bomb');
  if (key === 'c') craftRecipe(game, 'ale');
  if (key === 'e') pending = { ...pending, gather: true };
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
  const moveX = (held.has('d') || held.has('arrowright') ? 1 : 0) - (held.has('a') || held.has('arrowleft') ? 1 : 0);
  const jump = held.has('w') || held.has('arrowup') || held.has(' ');
  if (painting) paint(game.world, pointer.x, pointer.y, Number(brushSize.value), brushCell.value as Cell);
  updateGame(game, { ...pending, moveX, jump, use: pending.use || firing, aim: pointer });
  pending = {};
  render(context, game, pointer);
  requestAnimationFrame(frame);
}
frame();
