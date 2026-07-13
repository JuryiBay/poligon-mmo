// ПОЛИГОН-7 — клиент: предсказание себя, интерполяция чужих, HUD.
import * as THREE from 'three';
import {
  simStep, EYE_HEIGHT, INPUT_SEND_MS, INTERP_DELAY_MS, HARVEST_RANGE, HARVEST_COOLDOWN_MS,
  type PlayerState, type InputCmd, type NetPlayer, type Inventory,
} from '@p7/shared';
import { World, nightK } from './scene/world.js';
import { RemotePlayers } from './scene/players.js';
import { Controller } from './input.js';
import { Net } from './net.js';
import { initAudio, sfx } from './sound.js';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const infoEl = document.getElementById('info') as HTMLElement;
const startEl = document.getElementById('start') as HTMLElement;
const nameEl = document.getElementById('name') as HTMLInputElement;
const toastEl = document.getElementById('toast') as HTMLElement;

const controller = new Controller(canvas);
const shadows = !controller.isTouch;

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, controller.isTouch ? 1.5 : 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
if (shadows) {
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
}

const world = new World(shadows);
const remotes = new RemotePlayers(world.scene, shadows);
const camera = new THREE.PerspectiveCamera(75, 2, 0.08, 400);
camera.rotation.order = 'YXZ';
world.scene.add(camera);

// топор от первого лица
const axe = (() => {
  const g = new THREE.Group();
  const handle = new THREE.Mesh(
    new THREE.BoxGeometry(0.045, 0.5, 0.045),
    new THREE.MeshStandardMaterial({ color: '#6d5233', flatShading: true }));
  handle.position.y = -0.1;
  g.add(handle);
  const head = new THREE.Mesh(
    new THREE.BoxGeometry(0.16, 0.09, 0.05),
    new THREE.MeshStandardMaterial({ color: '#8a8f88', flatShading: true, metalness: 0.5, roughness: 0.5 }));
  head.position.set(0.06, 0.14, 0);
  g.add(head);
  g.position.set(0.34, -0.3, -0.55);
  g.rotation.set(-0.25, 0.15, -0.12);
  g.visible = false;
  camera.add(g);
  return g;
})();
let swingT = 1; // 1 = удар завершён

let selfId = '';
let selfState: PlayerState | null = null;
let joined = false;
let seq = 0;
let pending: InputCmd[] = [];
let outbox: InputCmd[] = [];
let lastSend = 0;
let lastSwing = 0;
let kick = 0;          // отдача удара в камере
let bobPhase = 0;      // фаза шага
let inv: Inventory = { wood: 0, stone: 0 };
const depleted = new Set<number>();

function toast(msg: string): void {
  toastEl.textContent = msg;
  toastEl.style.display = 'block';
}

function updateResHud(): void {
  (document.getElementById('res-wood') as HTMLElement).textContent = String(inv.wood);
  (document.getElementById('res-stone') as HTMLElement).textContent = String(inv.stone);
}

function floatText(text: string): void {
  const el = document.createElement('div');
  el.className = 'floater';
  el.textContent = text;
  document.getElementById('hud')!.appendChild(el);
  setTimeout(() => el.remove(), 950);
}

/** Ближайшая живая нода в радиусе удара и в конусе взгляда. */
function pickTarget(): number | null {
  if (!selfState) return null;
  const fx = -Math.sin(controller.yaw), fz = -Math.cos(controller.yaw);
  let best = -1, bestDot = 0.55;
  for (let id = 0; id < world.placements.length; id++) {
    if (depleted.has(id)) continue;
    const pl = world.placements[id];
    const dx = pl.x - selfState.x, dz = pl.z - selfState.z;
    const dist = Math.hypot(dx, dz);
    if (dist > HARVEST_RANGE || dist < 0.01) continue;
    const dot = (dx / dist) * fx + (dz / dist) * fz;
    if (dot > bestDot) { bestDot = dot; best = id; }
  }
  return best >= 0 ? best : null;
}

const net = new Net({
  onWelcome(id, players, _time, depletedIds, myInv) {
    selfId = id;
    for (const p of players) {
      if (p.id === id) {
        selfState = {
          x: p.x, y: p.y, z: p.z, vy: p.vy,
          yaw: controller.yaw, pitch: controller.pitch, grounded: p.grounded,
        };
      } else {
        remotes.add(p);
      }
    }
    for (const nid of depletedIds) {
      depleted.add(nid);
      world.depleteNode(nid, true);
    }
    inv = myInv;
    updateResHud();
    joined = true;
    startEl.style.display = 'none';
  },
  onJoined(p: NetPlayer) { remotes.add(p); },
  onLeft(id: string) { remotes.remove(id); },
  onSnap(time, last, players) {
    remotes.onSnap(time, players, selfId);
    const me = players.find((p) => p.id === selfId);
    if (!me || !selfState) return;
    // реконсиляция: откат к серверу + повтор непринятых команд
    pending = pending.filter((c) => c.seq > last);
    let st: PlayerState = {
      x: me.x, y: me.y, z: me.z, vy: me.vy,
      yaw: controller.yaw, pitch: controller.pitch, grounded: me.grounded,
    };
    for (const c of pending) st = simStep(st, c);
    selfState = st;
  },
  onInv(newInv, gained) {
    inv = newInv;
    updateResHud();
    if (gained) floatText(`+${gained.amount} ${gained.res === 'wood' ? '🪵' : '🪨'}`);
  },
  onNodeDep(id) {
    depleted.add(id);
    world.depleteNode(id);
    sfx.fall();
  },
  onNodeUp(id) {
    depleted.delete(id);
    world.respawnNode(id);
  },
  onChat(from, text) {
    const log = document.getElementById('chat-log') as HTMLElement;
    const line = document.createElement('div');
    line.style.cssText = 'background:rgba(11,15,13,.55);padding:2px 8px;border-left:2px solid #e0622d;text-shadow:0 1px 3px #000;';
    const b = document.createElement('b');
    b.textContent = from;
    b.style.color = '#d8c93a';
    line.append(b, `: ${text}`);
    log.appendChild(line);
    while (log.children.length > 6) log.firstChild?.remove();
    setTimeout(() => { line.style.transition = 'opacity 1s'; line.style.opacity = '0'; }, 9000);
    setTimeout(() => line.remove(), 10500);
  },
  onError(message) { toast(`⚠ ${message}`); },
  onClose() { if (joined) toast('Связь с полигоном потеряна.\nОбнови страницу.'); },
});

// чат: Enter — открыть/отправить, Esc — закрыть, 💬 — на таче
const chatInput = document.getElementById('chat-input') as HTMLInputElement;
function openChat(): void {
  chatInput.style.display = 'block';
  chatInput.focus();
}
function closeChat(send: boolean): void {
  const text = chatInput.value.trim();
  chatInput.value = '';
  chatInput.style.display = 'none';
  chatInput.blur();
  if (send && text) net.sendChat(text);
}
window.addEventListener('keydown', (e) => {
  if (!joined) return;
  if (e.key === 'Enter' && document.activeElement !== chatInput) {
    e.preventDefault();
    openChat();
  }
});
chatInput.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Enter') closeChat(true);
  if (e.key === 'Escape') closeChat(false);
});
document.getElementById('btn-chat')!.addEventListener('click', () => {
  if (chatInput.style.display === 'block') closeChat(true);
  else openChat();
});

// Telegram Mini App: разворачиваемся и подставляем имя из аккаунта
interface TgWebApp {
  ready(): void;
  expand(): void;
  initDataUnsafe?: { user?: { first_name?: string; username?: string } };
}
const tg = (window as unknown as { Telegram?: { WebApp?: TgWebApp } }).Telegram?.WebApp;
if (tg) {
  tg.ready();
  tg.expand();
}

// стартовый экран
nameEl.value = localStorage.getItem('p7.name')
  ?? tg?.initDataUnsafe?.user?.username
  ?? tg?.initDataUnsafe?.user?.first_name
  ?? '';
// постоянный гостевой токен: инвентарь переживает перезаход
let guestToken = localStorage.getItem('p7.token');
if (!guestToken) {
  guestToken = crypto.randomUUID();
  localStorage.setItem('p7.token', guestToken);
}

document.getElementById('play')!.addEventListener('click', () => {
  const name = nameEl.value.trim() || `Гражданин-${Math.floor(Math.random() * 900 + 100)}`;
  localStorage.setItem('p7.name', name);
  initAudio();
  net.connect(name, guestToken ?? undefined);
});
nameEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') (document.getElementById('play') as HTMLButtonElement).click();
  e.stopPropagation();
});

function resize(): void {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

let infoAccum = 0;
const clock = new THREE.Clock();

function frame(): void {
  requestAnimationFrame(frame);
  const dt = Math.min(clock.getDelta(), 0.1);
  const t = clock.getElapsedTime();
  const serverNow = net.serverNow();

  if (joined && selfState) {
    const inp = controller.sample();
    if (inp.jump && selfState.grounded) sfx.jump();
    const cmd: InputCmd = {
      seq: ++seq,
      mx: inp.mx, my: inp.my,
      yaw: controller.yaw, pitch: controller.pitch,
      jump: inp.jump, run: inp.run,
      dt,
    };
    selfState = simStep(selfState, cmd);
    pending.push(cmd);
    outbox.push(cmd);
    if (pending.length > 240) pending.splice(0, pending.length - 240);

    const now = performance.now();
    if (now - lastSend >= INPUT_SEND_MS) {
      net.sendInputs(outbox);
      outbox = [];
      lastSend = now;
    }

    // удар: локальный отклик мгновенно, правда — за сервером
    if (controller.attackHeld && now - lastSwing >= HARVEST_COOLDOWN_MS + 50) {
      lastSwing = now;
      kick = -0.055;
      swingT = 0;
      const target = pickTarget();
      if (target !== null) {
        world.shakeNode(target);
        net.sendHit(target);
        if (world.placements[target].kind === 'rock') sfx.hitStone();
        else sfx.hitWood();
      } else {
        sfx.swing();
      }
    }
    kick *= Math.exp(-dt * 9);

    // покачивание камеры при ходьбе + разгон поля зрения на бегу
    const movingNow = (Math.abs(inp.mx) > 0.05 || Math.abs(inp.my) > 0.05) && selfState.grounded;
    if (movingNow) bobPhase += dt * (inp.run ? 13 : 9);
    const bob = movingNow ? Math.sin(bobPhase) * (inp.run ? 0.05 : 0.03) : 0;
    const targetFov = movingNow && inp.run ? 82 : 75;
    if (Math.abs(camera.fov - targetFov) > 0.1) {
      camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 6);
      camera.updateProjectionMatrix();
    }

    camera.position.set(selfState.x, selfState.y + EYE_HEIGHT + bob, selfState.z);
    camera.rotation.y = controller.yaw;
    camera.rotation.x = controller.pitch + kick;

    // анимация топора: замах-удар 0.28 c + лёгкое покачивание при ходьбе
    axe.visible = true;
    swingT = Math.min(swingT + dt / 0.28, 1);
    const sw = Math.sin(swingT * Math.PI);
    axe.rotation.x = -0.25 - sw * 1.15;
    axe.position.y = -0.3 - sw * 0.1 + bob * 0.4;
    axe.position.x = 0.34 + (movingNow ? Math.sin(bobPhase * 0.5) * 0.012 : 0);
  }

  remotes.update(serverNow - INTERP_DELAY_MS, dt);
  world.update(t, dt, serverNow);
  renderer.render(world.scene, camera);

  infoAccum += dt;
  if (infoAccum > 0.5 && joined && selfState) {
    infoAccum = 0;
    const hintEl = document.getElementById('hint') as HTMLElement;
    const target = pickTarget();
    if (target !== null) {
      const kind = world.placements[target].kind;
      hintEl.textContent = kind === 'rock'
        ? (controller.isTouch ? 'Камень — жми АТАКА' : 'Камень — бей ЛКМ')
        : (controller.isTouch ? 'Сосна — жми АТАКА' : 'Сосна — бей ЛКМ');
      hintEl.style.display = 'block';
    } else {
      hintEl.style.display = 'none';
    }
    const night = nightK(serverNow) > 0.5;
    infoEl.innerHTML =
      `ПОЛИГОН‑7 · онлайн: ${remotes.count + 1}<br>` +
      `пинг ${net.ping} мс · ${night ? '☾ ночь' : '☀ день'}`;
  }
}
frame();

// отладочные хуки для e2e-проверок
declare global {
  interface Window {
    __dbg: {
      joined(): boolean;
      players(): number;
      pos(): { x: number; y: number; z: number } | null;
      ping(): number;
      join(name: string): void;
      look(yaw: number, pitch: number): void;
      remotes(): Array<{ id: string; x: number; y: number; z: number }>;
      inv(): Inventory;
      nodes(): Array<{ id: number; x: number; z: number; kind: string; depleted: boolean }>;
      attack(on: boolean): void;
      forceNight(k: number | null): void;
    };
  }
}
window.__dbg = {
  joined: () => joined,
  players: () => remotes.count + (joined ? 1 : 0),
  pos: () => (selfState ? { x: selfState.x, y: selfState.y, z: selfState.z } : null),
  ping: () => net.ping,
  join: (name: string) => {
    nameEl.value = name;
    (document.getElementById('play') as HTMLButtonElement).click();
  },
  look: (yaw: number, pitch: number) => {
    controller.yaw = yaw;
    controller.pitch = pitch;
  },
  remotes: () => remotes.positions(),
  inv: () => inv,
  nodes: () => world.placements.map((p, id) => ({
    id, x: p.x, z: p.z, kind: p.kind, depleted: depleted.has(id),
  })),
  attack: (on: boolean) => { controller.attackHeld = on; },
  forceNight: (k: number | null) => { world.forcedNight = k; },
};
