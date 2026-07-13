// ПОЛИГОН-7 — клиент: предсказание себя, интерполяция чужих, HUD.
import * as THREE from 'three';
import {
  simStep, EYE_HEIGHT, INPUT_SEND_MS, INTERP_DELAY_MS,
  type PlayerState, type InputCmd, type NetPlayer,
} from '@p7/shared';
import { World, nightK } from './scene/world.js';
import { RemotePlayers } from './scene/players.js';
import { Controller } from './input.js';
import { Net } from './net.js';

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

let selfId = '';
let selfState: PlayerState | null = null;
let joined = false;
let seq = 0;
let pending: InputCmd[] = [];
let outbox: InputCmd[] = [];
let lastSend = 0;

function toast(msg: string): void {
  toastEl.textContent = msg;
  toastEl.style.display = 'block';
}

const net = new Net({
  onWelcome(id, players) {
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
  onError(message) { toast(`⚠ ${message}`); },
  onClose() { if (joined) toast('Связь с полигоном потеряна.\nОбнови страницу.'); },
});

// стартовый экран
nameEl.value = localStorage.getItem('p7.name') ?? '';
document.getElementById('play')!.addEventListener('click', () => {
  const name = nameEl.value.trim() || `Гражданин-${Math.floor(Math.random() * 900 + 100)}`;
  localStorage.setItem('p7.name', name);
  net.connect(name);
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

    camera.position.set(selfState.x, selfState.y + EYE_HEIGHT, selfState.z);
    camera.rotation.y = controller.yaw;
    camera.rotation.x = controller.pitch;
  }

  remotes.update(serverNow - INTERP_DELAY_MS, dt);
  world.update(t, serverNow);
  renderer.render(world.scene, camera);

  infoAccum += dt;
  if (infoAccum > 0.5 && joined && selfState) {
    infoAccum = 0;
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
};
