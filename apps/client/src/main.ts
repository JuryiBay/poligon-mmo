// ПОЛИГОН-7 — клиент: предсказание себя, интерполяция чужих, HUD.
import * as THREE from 'three';
import {
  simStep, EYE_HEIGHT, INPUT_SEND_MS, INTERP_DELAY_MS, HARVEST_RANGE, HARVEST_COOLDOWN_MS,
  BuildState, BUILD_COST, CELL, groundAt,
  MELEE_RANGE, MELEE_ARC_DOT, LOOT_RANGE, PLAYER_MAX_HP,
  type PlayerState, type InputCmd, type NetPlayer, type Inventory,
  type Structure, type StructKind, type EdgeType, type LootBag,
} from '@p7/shared';
import { World, nightK } from './scene/world.js';
import { RemotePlayers } from './scene/players.js';
import { StructureMeshes, buildStructureMesh, ghostOkMat, ghostBadMat } from './scene/structures.js';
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
let hp = PLAYER_MAX_HP;
const depleted = new Set<number>();

// мешки с лутом
const bagMeshes = new Map<number, THREE.Group>();
const bagData = new Map<number, LootBag>();

function addBag(bag: LootBag): void {
  if (bagMeshes.has(bag.id)) return;
  bagData.set(bag.id, bag);
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(0.55, 0.4, 0.4),
    new THREE.MeshStandardMaterial({ color: '#4a3b28', flatShading: true }));
  body.position.y = 0.2;
  g.add(body);
  const knot = new THREE.Mesh(
    new THREE.SphereGeometry(0.12, 6, 6),
    new THREE.MeshStandardMaterial({ color: '#2d2318', flatShading: true }));
  knot.position.y = 0.45;
  g.add(knot);
  g.position.set(bag.x, bag.y, bag.z);
  bagMeshes.set(bag.id, g);
  world.scene.add(g);
}

function removeBag(id: number): void {
  const g = bagMeshes.get(id);
  if (g) world.scene.remove(g);
  bagMeshes.delete(id);
  bagData.delete(id);
}

function nearestBag(): number | null {
  if (!selfState) return null;
  let best: number | null = null, bd = LOOT_RANGE - 0.4;
  for (const b of bagData.values()) {
    const d = Math.hypot(b.x - selfState.x, b.z - selfState.z);
    if (d < bd) { bd = d; best = b.id; }
  }
  return best;
}

/** Чужой игрок в радиусе и конусе удара (клиентская наводка; сервер перепроверит). */
function enemyInReach(): boolean {
  if (!selfState) return false;
  const fx = -Math.sin(controller.yaw), fz = -Math.cos(controller.yaw);
  for (const r of remotes.positions()) {
    const dx = r.x - selfState.x, dz = r.z - selfState.z;
    const dist = Math.hypot(dx, dz);
    if (dist > MELEE_RANGE || dist < 0.01) continue;
    if ((dx / dist) * fx + (dz / dist) * fz >= MELEE_ARC_DOT) return true;
  }
  return false;
}

function updateHpHud(): void {
  (document.getElementById('hp-bar') as HTMLElement).style.width = `${hp}%`;
}

// стройка
const buildState = new BuildState();
let buildMode = false;
let selectedPiece: StructKind = 'foundation';
let ghost: THREE.Group | null = null;
let ghostKey = '';
let ghostTarget: { kind: StructKind; gx: number; gz: number; et: EdgeType | null; ok: boolean } | null = null;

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

/** Куда встанет деталь: снап к ячейке или ближайшему ребру перед игроком. */
function computeGhostTarget(): { kind: StructKind; gx: number; gz: number; et: EdgeType | null; ok: boolean; y: number } | null {
  if (!selfState) return null;
  const fx = -Math.sin(controller.yaw), fz = -Math.cos(controller.yaw);
  const ax = selfState.x + fx * 3.4;
  const az = selfState.z + fz * 3.4;

  let gx: number, gz: number, et: EdgeType | null = null;
  if (selectedPiece === 'wall' || selectedPiece === 'doorway') {
    const hx = Math.round(ax / CELL), hz = Math.round((az + 1) / CELL);
    const vx = Math.round((ax + 1) / CELL), vz = Math.round(az / CELL);
    const dh = Math.hypot(hx * CELL - ax, hz * CELL - 1 - az);
    const dv = Math.hypot(vx * CELL - 1 - ax, vz * CELL - az);
    if (dh <= dv) { et = 'h'; gx = hx; gz = hz; } else { et = 'v'; gx = vx; gz = vz; }
  } else {
    gx = Math.round(ax / CELL);
    gz = Math.round(az / CELL);
  }
  const yPlace = buildState.canPlace(selectedPiece, gx, gz, et);
  const ok = yPlace !== null && inv.wood >= BUILD_COST[selectedPiece];
  const y = yPlace ?? groundAt(ax, az) + 0.15;
  return { kind: selectedPiece, gx, gz, et, ok, y };
}

function setBuildMode(on: boolean): void {
  buildMode = on;
  document.getElementById('build-bar')!.classList.toggle('on', on);
  document.getElementById('btn-build')!.classList.toggle('on', on);
  if (!on && ghost) {
    world.scene.remove(ghost);
    ghost = null;
    ghostKey = '';
    ghostTarget = null;
  }
}

function selectPiece(kind: StructKind): void {
  selectedPiece = kind;
  document.querySelectorAll('#build-bar .piece').forEach((el) => {
    el.classList.toggle('sel', (el as HTMLElement).dataset.kind === kind);
  });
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

const structMeshes = new StructureMeshes(world.scene, shadows);

function addChatLine(from: string, text: string, system = false): void {
  const log = document.getElementById('chat-log') as HTMLElement;
  const line = document.createElement('div');
  line.style.cssText = `background:rgba(11,15,13,.55);padding:2px 8px;border-left:2px solid ${system ? '#c9503e' : '#e0622d'};text-shadow:0 1px 3px #000;`;
  const b = document.createElement('b');
  b.textContent = from;
  b.style.color = system ? '#c9503e' : '#d8c93a';
  line.append(b, `${system ? ' ' : ': '}${text}`);
  log.appendChild(line);
  while (log.children.length > 6) log.firstChild?.remove();
  setTimeout(() => { line.style.transition = 'opacity 1s'; line.style.opacity = '0'; }, 9000);
  setTimeout(() => line.remove(), 10500);
}

const net = new Net({
  onWelcome(id, players, _time, depletedIds, myInv, structures, bags, myHp) {
    for (const s of structures) {
      buildState.add(s);
      structMeshes.add(s);
    }
    for (const b of bags) addBag(b);
    hp = myHp;
    updateHpHud();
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
    const colliders = buildState.colliders();
    for (const c of pending) st = simStep(st, c, colliders);
    selfState = st;
  },
  onBuilt(s: Structure) {
    buildState.add(s);
    structMeshes.add(s);
    sfx.hitWood();
  },
  onHp(newHp) {
    hp = newHp;
    updateHpHud();
    sfx.hurt();
    const flash = document.getElementById('dmg-flash') as HTMLElement;
    flash.style.opacity = '1';
    setTimeout(() => { flash.style.opacity = '0'; }, 120);
  },
  onHitmark(damage) {
    sfx.hitmark();
    floatText(`−${damage} ⚔`);
  },
  onDeath(by) {
    sfx.death();
    (document.getElementById('death-by') as HTMLElement).textContent = `тебя убил: ${by}`;
    (document.getElementById('death') as HTMLElement).style.display = 'flex';
  },
  onRespawn(x, y, z, newHp) {
    selfState = { x, y, z, vy: 0, yaw: Math.PI, pitch: 0, grounded: true };
    controller.yaw = Math.PI;
    controller.pitch = 0;
    pending = [];
    outbox = [];
    hp = newHp;
    updateHpHud();
    setTimeout(() => {
      (document.getElementById('death') as HTMLElement).style.display = 'none';
    }, 1600);
  },
  onKill(killer, victim) {
    addChatLine('⚔', `${killer} убил ${victim}`, true);
  },
  onBag(bag) { addBag(bag); },
  onBagGone(id) { removeBag(id); },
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
  onChat(from, text) { addChatLine(from, text); },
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

// режим стройки: B / кнопка 📐, детали — клик или клавиши 1-4
document.getElementById('btn-build')!.addEventListener('click', () => setBuildMode(!buildMode));
window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement) return;
  if (e.code === 'KeyB' && joined) setBuildMode(!buildMode);
  if (e.code === 'KeyE' && joined) {
    const bagId = nearestBag();
    if (bagId !== null) { net.sendLoot(bagId); sfx.loot(); }
  }
  if (buildMode) {
    const map: Record<string, StructKind> = {
      Digit1: 'foundation', Digit2: 'wall', Digit3: 'doorway', Digit4: 'ceiling',
    };
    if (map[e.code]) selectPiece(map[e.code]);
  }
});
document.querySelectorAll('#build-bar .piece').forEach((el) => {
  el.addEventListener('click', () => selectPiece((el as HTMLElement).dataset.kind as StructKind));
});
selectPiece('foundation');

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
    selfState = simStep(selfState, cmd, buildState.colliders());
    pending.push(cmd);
    outbox.push(cmd);
    if (pending.length > 240) pending.splice(0, pending.length - 240);

    const now = performance.now();
    if (now - lastSend >= INPUT_SEND_MS) {
      net.sendInputs(outbox);
      outbox = [];
      lastSend = now;
    }

    // удар/постановка: локальный отклик мгновенно, правда — за сервером
    if (controller.attackHeld && now - lastSwing >= HARVEST_COOLDOWN_MS + 50) {
      lastSwing = now;
      if (buildMode) {
        if (ghostTarget?.ok) {
          net.sendBuild(ghostTarget.kind, ghostTarget.gx, ghostTarget.gz, ghostTarget.et);
        } else {
          sfx.swing();
        }
      } else {
        kick = -0.055;
        swingT = 0;
        const target = pickTarget();
        const bagId = nearestBag();
        if (enemyInReach()) {
          net.sendAttack();          // жертву выбирает сервер по yaw
          sfx.swing();
        } else if (target !== null) {
          world.shakeNode(target);
          net.sendHit(target);
          if (world.placements[target].kind === 'rock') sfx.hitStone();
          else sfx.hitWood();
        } else if (bagId !== null) {
          net.sendLoot(bagId);
          sfx.loot();
        } else {
          net.sendAttack();
          sfx.swing();
        }
      }
    }
    kick *= Math.exp(-dt * 9);

    // призрак-чертёж в режиме стройки
    if (buildMode) {
      const t2 = computeGhostTarget();
      if (t2) {
        ghostTarget = t2;
        const key = `${t2.kind}:${t2.gx}:${t2.gz}:${t2.et}:${t2.ok}:${t2.y.toFixed(2)}`;
        if (key !== ghostKey) {
          ghostKey = key;
          if (ghost) world.scene.remove(ghost);
          ghost = buildStructureMesh(t2.kind, t2.gx, t2.gz, t2.et, t2.y, t2.ok ? ghostOkMat : ghostBadMat, false);
          world.scene.add(ghost);
        }
      }
    }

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
    const bagNear = nearestBag();
    const target = pickTarget();
    if (bagNear !== null) {
      hintEl.textContent = controller.isTouch ? 'Мешок с лутом — жми АТАКА' : 'Мешок с лутом — жми E';
      hintEl.style.display = 'block';
    } else if (target !== null) {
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
      build(on: boolean, kind?: string): void;
      structures(): number;
      ghost(): { kind: string; gx: number; gz: number; et: string | null; ok: boolean } | null;
      hp(): number;
      bags(): Array<{ id: number; x: number; z: number }>;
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
  build: (on: boolean, kind?: string) => {
    setBuildMode(on);
    if (kind) selectPiece(kind as StructKind);
  },
  structures: () => buildState.all.size,
  ghost: () => ghostTarget,
  hp: () => hp,
  bags: () => Array.from(bagData.values()),
};
