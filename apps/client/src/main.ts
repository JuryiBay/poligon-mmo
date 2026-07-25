// ПОЛИГОН-MMO — клиент: предсказание себя, интерполяция чужих, HUD.
import * as THREE from 'three';
import {
  simStep, EYE_HEIGHT, INPUT_SEND_MS, INTERP_DELAY_MS, HARVEST_RANGE, HARVEST_COOLDOWN_MS,
  BuildState, BUILD_COST, CELL, groundAt, terrainH,
  MELEE_ARC_DOT, LOOT_RANGE, PLAYER_MAX_HP, WATER_LEVEL,
  invGet, hasCost, TOOLS, RECIPES, RANGED, isRangedTool, FIRE_WARM_RADIUS,
  tokenTag, structureCenter, WORLD_RADIUS, MONUMENTS, SNOW_Z, riverCenterX,
  TRADES, TRADE_RANGE, BOAT_ENTER_RANGE,
  SKILLS, levelForXp, pointsAvailable, xpForLevel, boostMulFor, boostMsFor, WIPE_PERIOD_MS,
  BERSERK_CD, HEAL_CD, SPRINT_CD, DASH_CD, SMOKE_CD, type Skills,
  type PlayerState, type InputCmd, type NetPlayer, type Inventory,
  type Structure, type StructKind, type EdgeType, type LootBag, type Vitals, type ToolId,
} from '@p7/shared';
import { World, nightK } from './scene/world.js';
import { RemotePlayers, makeHeldTool } from './scene/players.js';
import { makeHeroRig, heroPose, setHeroGear } from './scene/voxrigs.js';
import { applyHotbarIcons, applyCraftIcons, prewarmItemIcons, itemIconURL } from './scene/icons.js';
import { StructureMeshes, buildStructureMesh, ghostOkMat, ghostBadMat } from './scene/structures.js';
import { Animals } from './scene/animals.js';
import { SmokeField } from './scene/smoke.js';
import { Airdrops } from './scene/airdrop.js';
import { Boats, Trader } from './scene/boats.js';
import { loadWeapon, cloneWeapon } from './scene/weapons.js';
import { disposeObject } from './scene/dispose.js';
import { Controller } from './input.js';
import { Net } from './net.js';
import { initAudio, sfx, ambient, crunch } from './sound.js';
import { t, getLang, setLang, applyI18n } from './i18n.js';

// единый адаптивный тулбар: собираем разбросанные кнопки в flex-ряд (иначе на телефоне уезжали за край)
(() => {
  const bar = document.createElement('div');
  bar.id = 'toolbar';
  document.getElementById('hud')!.appendChild(bar);
  // btn-skills был на right:900px (за краем на телефоне) — тащим в тулбар и сбрасываем абсолют
  for (const bid of ['btn-skills', 'btn-top', 'btn-inv', 'btn-map', 'btn-craft', 'btn-build', 'btn-set']) {
    const b = document.getElementById(bid);
    if (b) {
      b.style.position = 'static';
      b.style.right = 'auto';
      b.style.top = 'auto';
      bar.appendChild(b);
    }
  }
})();

const canvas = document.getElementById('game') as HTMLCanvasElement;
const infoEl = document.getElementById('info') as HTMLElement;
const startEl = document.getElementById('start') as HTMLElement;
const nameEl = document.getElementById('name') as HTMLInputElement;
const teamEl = document.getElementById('team') as HTMLInputElement;
const toastEl = document.getElementById('toast') as HTMLElement;

const controller = new Controller(canvas);

// ландшафтная ориентация: на телефоне с джойстиком играем горизонтально
function checkOrientation(): void {
  const portrait = window.innerHeight > window.innerWidth;
  document.body.classList.toggle('portrait-lock', controller.isTouch && portrait);
}
window.addEventListener('resize', checkOrientation);
window.addEventListener('orientationchange', checkOrientation);
checkOrientation();
// попытка залочить ландшафт (работает во fullscreen/PWA/Telegram)
try {
  const so = (screen as unknown as { orientation?: { lock?: (o: string) => Promise<void> } }).orientation;
  so?.lock?.('landscape').catch(() => { /* браузер не разрешил — оверлей подскажет повернуть */ });
} catch { /* нет API */ }

const LOW_Q = localStorage.getItem('p7.lowq') === '1';
const shadows = !controller.isTouch && !LOW_Q;

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(LOW_Q ? 1 : Math.min(window.devicePixelRatio, controller.isTouch ? 1.5 : 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
if (shadows) {
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
}

const world = new World(shadows, LOW_Q);
const remotes = new RemotePlayers(world.scene, shadows);

// ── вид от 3-го лица (как в Veloren): свой воксельный аватар + откат камеры ──
const selfRig = makeHeroRig();
selfRig.group.visible = false;
world.scene.add(selfRig.group);
let selfPhase = 0;
let thirdPerson = localStorage.getItem('pmmo.view3') === '1';
const TOOL2CHAR: Record<string, string> = { axe: 'a', spear: 's', bow: 'w', revolver: 'r', sniper: 'n', rifle: 'k', sword: 'd' };
const _tpDir = new THREE.Vector3();
const animalsView = new Animals(world.scene);
const smokeField = new SmokeField(world.scene);
const airdrops = new Airdrops(world.scene);
const boatsView = new Boats(world.scene);
const traderView = new Trader(world.scene);
let myBoatId: number | null = null;
let myBoatDriver = false;
let myBoatOffset = 0.25;

// онбординг: 3D-маркер над ближайшей сосной («руби дерево» — первый шаг)
const onboardMarker = (() => {
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 128;
  const ctx = cv.getContext('2d')!;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,.9)'; ctx.shadowBlur = 8;
  ctx.fillStyle = '#ffdd55'; ctx.font = '700 40px ui-monospace, monospace'; ctx.fillText('🪓 РУБИ', 128, 46);
  ctx.fillStyle = '#e8e4d8'; ctx.font = '700 26px ui-monospace, monospace'; ctx.fillText('дерево', 128, 88);
  const tex = new THREE.CanvasTexture(cv);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
  sp.scale.set(4.4, 2.2, 1);
  sp.visible = false;
  sp.renderOrder = 999;
  world.scene.add(sp);
  return sp;
})();
let onboardTargetId = -1;
let lastOnboardScan = 0;
const camera = new THREE.PerspectiveCamera(75, 2, 0.08, 1800);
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

// копьё от первого лица
const spearMesh = (() => {
  const g = new THREE.Group();
  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.022, 0.028, 1.1, 5),
    new THREE.MeshStandardMaterial({ color: '#6d5233', flatShading: true }));
  shaft.rotation.x = -1.15;
  g.add(shaft);
  const tip = new THREE.Mesh(
    new THREE.ConeGeometry(0.045, 0.18, 5),
    new THREE.MeshStandardMaterial({ color: '#8a8f88', flatShading: true, metalness: 0.5 }));
  tip.position.set(0, 0.25, -0.5);
  tip.rotation.x = -1.15;
  g.add(tip);
  g.position.set(0.32, -0.28, -0.5);
  g.visible = false;
  camera.add(g);
  return g;
})();

// лук от первого лица: гладкая изогнутая дуга + рукоять + тетива + нок-стрела
let bowStringGeo: THREE.BufferGeometry;
let bowArrow: THREE.Group;
const BOW_TIP_TOP = new THREE.Vector3(0.085, 0.46, 0);
const BOW_TIP_BOT = new THREE.Vector3(0.085, -0.46, 0);
const bowMesh = (() => {
  const g = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: '#7a5630', flatShading: true, roughness: 0.85 });
  // изгиб плеча лука (рекурв): гладкая труба по кривой
  const curve = new THREE.CatmullRomCurve3([
    BOW_TIP_TOP.clone(),
    new THREE.Vector3(-0.02, 0.24, 0),
    new THREE.Vector3(-0.055, 0, 0),
    new THREE.Vector3(-0.02, -0.24, 0),
    BOW_TIP_BOT.clone(),
  ]);
  const limb = new THREE.Mesh(new THREE.TubeGeometry(curve, 28, 0.017, 7, false), wood);
  limb.castShadow = false;
  g.add(limb);
  // обмотанная рукоять
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.17, 0.05),
    new THREE.MeshStandardMaterial({ color: '#3f2e1c', flatShading: true }));
  grip.position.set(-0.05, 0, 0);
  g.add(grip);
  // тетива (соединяет кончики через точку нока) — геометрия обновляется при натяге
  bowStringGeo = new THREE.BufferGeometry().setFromPoints([BOW_TIP_TOP.clone(), new THREE.Vector3(0.085, 0, 0), BOW_TIP_BOT.clone()]);
  g.add(new THREE.Line(bowStringGeo, new THREE.LineBasicMaterial({ color: '#efe7d2' })));
  // стрела на тетиве
  bowArrow = new THREE.Group();
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.62, 5),
    new THREE.MeshStandardMaterial({ color: '#c8b48a', flatShading: true }));
  shaft.rotation.x = Math.PI / 2;
  shaft.position.z = -0.28;
  bowArrow.add(shaft);
  const ahead = new THREE.Mesh(new THREE.ConeGeometry(0.02, 0.06, 4),
    new THREE.MeshStandardMaterial({ color: '#9aa0a0', flatShading: true, metalness: 0.6 }));
  ahead.rotation.x = -Math.PI / 2;
  ahead.position.z = -0.6;
  bowArrow.add(ahead);
  for (const s of [-1, 1]) { // оперение
    const f = new THREE.Mesh(new THREE.BoxGeometry(0.001, 0.03, 0.06),
      new THREE.MeshStandardMaterial({ color: '#b5462f', flatShading: true }));
    f.position.set(s * 0.012, 0, 0.02);
    bowArrow.add(f);
  }
  bowArrow.position.set(0.085, 0, 0);
  g.add(bowArrow);
  g.position.set(0.24, -0.2, -0.5);
  g.rotation.set(0, -0.22, 0);
  g.visible = false;
  camera.add(g);
  return g;
})();

// револьвер от первого лица
const revolverMesh = (() => {
  const g = new THREE.Group();
  const steel = new THREE.MeshStandardMaterial({ color: '#4a4f4c', flatShading: true, metalness: 0.6 });
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.16, 0.09),
    new THREE.MeshStandardMaterial({ color: '#5f462f', flatShading: true }));
  grip.position.set(0, -0.08, 0.06);
  grip.rotation.x = 0.35;
  g.add(grip);
  const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.06, 0.3), steel);
  barrel.position.set(0, 0.02, -0.12);
  g.add(barrel);
  const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.07, 6), steel);
  drum.rotation.z = Math.PI / 2;
  drum.position.set(0, 0, 0.02);
  g.add(drum);
  g.position.set(0.3, -0.22, -0.5);
  g.visible = false;
  camera.add(g);
  return g;
})();

// снайперская винтовка от первого лица (длинный ствол + оптика)
const sniperMesh = (() => {
  const g = new THREE.Group();
  const steel = new THREE.MeshStandardMaterial({ color: '#33383a', flatShading: true, metalness: 0.7, roughness: 0.4 });
  const black = new THREE.MeshStandardMaterial({ color: '#16181a', flatShading: true, metalness: 0.5 });
  const woodM = new THREE.MeshStandardMaterial({ color: '#4a3623', flatShading: true, roughness: 0.9 });
  const glass = new THREE.MeshStandardMaterial({ color: '#3a6d7a', metalness: 0.9, roughness: 0.15 });
  const box = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number) => {
    const me = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); me.position.set(x, y, z); g.add(me); return me;
  };
  box(0.05, 0.1, 0.36, woodM, 0, -0.03, 0.14);          // приклад
  box(0.055, 0.11, 0.3, black, 0, 0.01, -0.06);         // ресивер
  const grip = box(0.04, 0.12, 0.05, woodM, 0, -0.09, 0.02); grip.rotation.x = 0.3; // пистолетная рукоять
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.018, 0.66, 8), steel);
  barrel.rotation.x = Math.PI / 2; barrel.position.set(0, 0.03, -0.34); g.add(barrel);
  // оптика: труба + кольца-крепления + линзы
  const scope = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.24, 12), black);
  scope.rotation.x = Math.PI / 2; scope.position.set(0, 0.1, -0.05); g.add(scope);
  for (const z of [-0.16, 0.06]) {
    const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.012, 12), glass);
    lens.rotation.x = Math.PI / 2; lens.position.set(0, 0.1, z); g.add(lens);
  }
  for (const z of [-0.02, 0.02]) box(0.02, 0.05, 0.02, steel, 0, 0.055, z); // кольца крепления
  const bolt = box(0.015, 0.015, 0.06, steel, 0.045, 0.03, 0.0);           // затвор
  bolt.rotation.z = 0.5;
  g.position.set(0.26, -0.2, -0.5);
  g.visible = false;
  camera.add(g);
  return g;
})();

// автомат (АК-стиль) от первого лица
const rifleMesh = (() => {
  const g = new THREE.Group();
  const black = new THREE.MeshStandardMaterial({ color: '#1c1e20', flatShading: true, metalness: 0.55, roughness: 0.45 });
  const steel = new THREE.MeshStandardMaterial({ color: '#3a3f42', flatShading: true, metalness: 0.7 });
  const woodM = new THREE.MeshStandardMaterial({ color: '#6a4a28', flatShading: true, roughness: 0.9 });
  const box = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number) => {
    const me = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); me.position.set(x, y, z); g.add(me); return me;
  };
  box(0.05, 0.09, 0.34, woodM, 0, -0.02, 0.16);   // приклад (дерево)
  box(0.06, 0.1, 0.3, black, 0, 0.0, -0.02);       // ресивер
  box(0.055, 0.07, 0.16, woodM, 0, -0.01, -0.2);   // цевьё
  const grip = box(0.04, 0.11, 0.05, black, 0, -0.09, 0.06); grip.rotation.x = 0.28; // рукоять
  // изогнутый магазин (рожок)
  const mag = box(0.03, 0.16, 0.07, steel, 0, -0.12, -0.04); mag.rotation.x = -0.35;
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.4, 8), steel);
  barrel.rotation.x = Math.PI / 2; barrel.position.set(0, 0.02, -0.42); g.add(barrel);
  box(0.012, 0.045, 0.02, steel, 0, 0.06, -0.36); // мушка
  box(0.012, 0.03, 0.02, steel, 0, 0.055, -0.05); // целик
  const gas = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.18, 6), steel);
  gas.rotation.x = Math.PI / 2; gas.position.set(0, 0.05, -0.28); g.add(gas); // газовая трубка
  g.position.set(0.26, -0.2, -0.5);
  g.visible = false;
  camera.add(g);
  return g;
})();

// Подмена процедурных мешей от первого лица на GLB-модели (когда загрузятся).
// len — длина модели в метрах (по длиннейшей оси); rot/pos — доводка ориентации/смещения
// в системе mount-группы (каждый кадр анимация двигает саму группу). Лук — процедурный
// (динамический натяг тетивы), потому в списке его нет.
interface FpCfg { mount: THREE.Group; id: string; len: number; rot: [number, number, number]; pos: [number, number, number]; }
const FP_WEAPONS: FpCfg[] = [
  { mount: axe,         id: 'axe',      len: 0.62, rot: [0, -Math.PI / 2, 0], pos: [0, 0, 0] },
  { mount: spearMesh,   id: 'spear',    len: 1.15, rot: [-Math.PI / 2, 0, 0], pos: [0, 0, -0.2] },
  { mount: revolverMesh, id: 'revolver', len: 0.32, rot: [0, Math.PI / 2, 0],  pos: [0, 0, -0.05] },
  { mount: sniperMesh,  id: 'sniper',   len: 0.95, rot: [0, Math.PI / 2, 0],  pos: [0, 0.02, -0.1] },
  { mount: rifleMesh,   id: 'rifle',    len: 0.75, rot: [0, Math.PI / 2, 0],  pos: [0, 0.02, -0.05] },
];
const fpModels: Record<string, THREE.Group> = {};
for (const cfg of FP_WEAPONS) {
  loadWeapon(cfg.id, (a) => {
    for (const c of [...cfg.mount.children]) { cfg.mount.remove(c); disposeObject(c); }
    const m = cloneWeapon(a);
    m.scale.setScalar(cfg.len);
    m.rotation.set(cfg.rot[0], cfg.rot[1], cfg.rot[2]);
    m.position.set(cfg.pos[0], cfg.pos[1], cfg.pos[2]);
    cfg.mount.add(m);
    fpModels[cfg.id] = m;
  });
}
// живая доводка ориентации оружия от первого лица (для отладки через __dbg)
function tuneFpWeapon(id: string, rx: number, ry: number, rz: number, px = 0, py = 0, pz = 0): void {
  const m = fpModels[id]; if (!m) return;
  m.rotation.set(rx, ry, rz); m.position.set(px, py, pz);
}

// трассеры стрел
const tracers: Array<{ line: THREE.Line; t: number }> = [];
function addTracer(fx: number, fy: number, fz: number, tx: number, ty: number, tz: number): void {
  const geo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(fx, fy, fz), new THREE.Vector3(tx, ty, tz),
  ]);
  const line = new THREE.Line(geo, new THREE.LineBasicMaterial({
    color: '#e8dfa0', transparent: true, opacity: 0.9,
  }));
  world.scene.add(line);
  tracers.push({ line, t: 0 });
}

let swingT = 1; // 1 = удар завершён
let bowRelease = 1; // 0 = только что выпустил стрелу, →1 снова натянут

let selfId = '';
let selfState: PlayerState | null = null;
let localSprintUntil = 0; // окно активного бега (performance.now-время)
let localSprintMul = 1;   // множитель активного бега (рывок 1.5 / ускорение 1.9)
let wipeAt = 0;           // время следующего вайпа сервера (мс)
let joined = false;
let seq = 0;
let pending: InputCmd[] = [];
let outbox: InputCmd[] = [];
let lastSend = 0;
let lastSwing = 0;
let lastShotClientAt = 0;
let kick = 0;          // отдача удара в камере
let bobPhase = 0;      // фаза шага
let stepAccum = 0;     // таймер звука шагов
let inv: Inventory = { wood: 0, stone: 0 };
let hp = PLAYER_MAX_HP;
let maxHp = PLAYER_MAX_HP;
let vitals: Vitals = { hunger: 100, thirst: 100, cold: 0 };
let xp = 0;
let skills: Skills = {};
let activeTool: ToolId = 'axe';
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
  if (g) { world.scene.remove(g); disposeObject(g); }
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

/** Чужой игрок или животное в радиусе и конусе удара (сервер перепроверит). */
function enemyInReach(): boolean {
  if (!selfState) return false;
  const reach = TOOLS[activeTool].range;
  const fx = -Math.sin(controller.yaw), fz = -Math.cos(controller.yaw);
  const candidates = [
    ...remotes.positions(),
    ...animalsView.positions().map((a) => ({ x: a.x, z: a.z })),
  ];
  for (const r of candidates) {
    const dx = r.x - selfState.x, dz = r.z - selfState.z;
    const dist = Math.hypot(dx, dz);
    if (dist > reach + 0.4 || dist < 0.01) continue;
    if ((dx / dist) * fx + (dz / dist) * fz >= MELEE_ARC_DOT) return true;
  }
  return false;
}

function updateHpHud(): void {
  (document.getElementById('hp-bar') as HTMLElement).style.width = `${Math.max(0, Math.min(100, hp / maxHp * 100))}%`;
  const lvl = levelForXp(xp);
  const cur = xp - xpForLevel(lvl);
  const need = xpForLevel(lvl + 1) - xpForLevel(lvl);
  (document.getElementById('xp-bar') as HTMLElement).style.width = `${Math.min(100, cur / need * 100)}%`;
  (document.getElementById('lvl-num') as HTMLElement).textContent = `ур.${lvl}`;
  const pts = pointsAvailable({ xp, skills });
  const badge = document.getElementById('skill-badge') as HTMLElement;
  badge.style.display = pts > 0 ? 'inline' : 'none';
  badge.textContent = `+${pts}`;
}

function renderSkillTree(): void {
  const grid = document.getElementById('skill-grid') as HTMLElement;
  grid.innerHTML = '';
  const pts = pointsAvailable({ xp, skills });
  (document.getElementById('skill-pts') as HTMLElement).textContent = `Очков: ${pts} · Уровень ${levelForXp(xp)}`;
  for (const def of SKILLS) {
    const rank = (skills as Record<string, number>)[def.id] ?? 0;
    const cell = document.createElement('div');
    cell.style.cssText = `border:1px solid ${rank>0?'#e0622d':'#35443a'};background:rgba(11,15,13,.6);padding:8px 10px;display:flex;flex-direction:column;gap:2px;${pts>0 && rank<def.max ? 'cursor:pointer;' : ''}`;
    cell.innerHTML = `<div style="font-size:13px;">${def.icon} <b>${def.name}</b> <span style="color:var(--fog);">${rank}/${def.max}</span>${def.active?' <span style="color:#7fb4c9;">актив</span>':''}</div><div style="font-size:10px;color:var(--fog);">${def.desc}</div>`;
    if (pts > 0 && rank < def.max) {
      cell.addEventListener('click', () => { net.sendLearn(def.id); sfx.tick(); });
    }
    grid.appendChild(cell);
  }
}
function toggleSkillPanel(): void {
  const p = document.getElementById('skill-panel') as HTMLElement;
  const open = p.style.display !== 'flex';
  p.style.display = open ? 'flex' : 'none';
  if (open) { renderSkillTree(); releaseCursor(); }
}

/** Контекстное действие E (клавиша и тач-кнопка): лодка/торговец/лут/сундук/дверь/вода. */
function doContextAction(): void {
  if (!joined) return;
  if (openChestId !== null) { closeChestPanel(); return; }
  if (myBoatId !== null) { net.sendBoatExit(); sfx.tick(); return; }
  if (tradePanelOpen()) { closeTradePanel(); return; }
  const traderPos = traderView.pos();
  if (selfState && traderPos && Math.hypot(selfState.x - traderPos.x, selfState.z - traderPos.z) < TRADE_RANGE) {
    openTradePanel();
    return;
  }
  const boatNear = selfState ? boatsView.nearest(selfState.x, selfState.z, BOAT_ENTER_RANGE) : null;
  const bagId = nearestBag();
  const chestId = nearestChest();
  const doorId = nearestDoor();
  if (bagId !== null) { net.sendLoot(bagId); sfx.loot(); }
  else if (chestId !== null) { net.sendChestOpen(chestId); }
  else if (doorId !== null) { net.sendUse(doorId); sfx.hitWood(); }
  else if (boatNear !== null) { net.sendBoatEnter(boatNear); sfx.tick(); }
  else if (nearWater()) { net.sendDrink(); sfx.loot(); }
}

// ── панель торговца ──
function tradePanelOpen(): boolean {
  return document.getElementById('trade-panel')?.style.display === 'flex';
}
function closeTradePanel(): void {
  const el = document.getElementById('trade-panel');
  if (el) el.style.display = 'none';
}
function openTradePanel(): void {
  const el = document.getElementById('trade-panel');
  if (!el) return;
  const list = document.getElementById('trade-list')!;
  list.innerHTML = '';
  TRADES.forEach((offer, idx) => {
    const btn = document.createElement('button');
    btn.className = 'craft-item';
    btn.style.pointerEvents = 'auto';
    const can = hasCost(inv, offer.give);
    btn.disabled = !can;
    btn.style.opacity = can ? '1' : '0.45';
    btn.textContent = offer.label;
    btn.addEventListener('click', () => {
      net.sendTrade(idx);
      sfx.loot();
      setTimeout(openTradePanel, 250); // обновить доступность после обмена
    });
    list.appendChild(btn);
  });
  el.style.display = 'flex';
  releaseCursor();
}

// стройка
const buildState = new BuildState();
let myTag = '';
let buildMode = false;
let selectedPiece: StructKind = 'foundation';
let ghost: THREE.Group | null = null;
let ghostKey = '';
interface GhostTarget {
  kind: StructKind; gx: number; gz: number; et: EdgeType | null;
  ok: boolean; reason: string | null; y: number;
}
let ghostTarget: GhostTarget | null = null;

function toast(msg: string): void {
  toastEl.textContent = msg;
  toastEl.style.display = 'block';
}

function updateGoals(): void {
  const g1 = invGet(inv, 'wood') >= 100;
  const g2 = Array.from(buildState.all.values()).some((st) => st.kind === 'foundation' && st.ownerTag === myTag);
  const g3 = Array.from(buildState.all.values()).some((st) => st.kind === 'campfire' && st.ownerTag === myTag);
  const g4 = Array.from(buildState.all.values()).some((st) => st.kind === 'fence' && st.ownerTag === myTag);
  const panel = document.getElementById('goals') as HTMLElement;
  if (g1 && g2 && g3 && g4) {
    panel.style.display = 'none';
    localStorage.setItem('p7.goalsdone', '1');
    tipOnce('goals-next', '🎯 База стоит! Дальше: найди 🎒 торговца у монументов, жди ✈ авиасброс и не пропусти реку — по ней плавает 🛶 лодка (крафт у верстака).');
    return;
  }
  if (localStorage.getItem('p7.goalsdone') === '1') { panel.style.display = 'none'; return; }
  panel.style.display = 'block';
  const mark = (id: string, done: boolean, txt: string) => {
    const el = document.getElementById(id) as HTMLElement;
    el.innerHTML = (done ? '✅ ' : '⬜ ') + txt;
    el.style.color = done ? '#6fe07a' : 'var(--paper)';
  };
  mark('goal1', g1, `Собери дерево (${invGet(inv, 'wood')}/100) — руби сосны`);
  mark('goal2', g2, 'Поставь фундамент (B → 1)');
  mark('goal3', g3, 'Построй костёр (B → 5) до ночи');
  mark('goal4', g4, 'Огородись забором (B → Забор, можно прямо на землю)');
}

function updateOnboard(nowMs: number): void {
  const done = localStorage.getItem('p7.goalsdone') === '1';
  if (!joined || !selfState || done || invGet(inv, 'wood') >= 100) { onboardMarker.visible = false; return; }
  if (nowMs - lastOnboardScan > 800 || onboardTargetId < 0) {
    lastOnboardScan = nowMs;
    let best = -1, bd = 1e9;
    for (let id = 0; id < world.placements.length; id++) {
      const pl = world.placements[id];
      if (pl.kind !== 'pine' && pl.kind !== 'pineSnow') continue;
      if (depleted.has(id)) continue;
      const d = Math.hypot(pl.x - selfState.x, pl.z - selfState.z);
      if (d < bd) { bd = d; best = id; }
    }
    onboardTargetId = best;
  }
  if (onboardTargetId < 0) { onboardMarker.visible = false; return; }
  const pl = world.placements[onboardTargetId];
  const bob = Math.sin(nowMs * 0.004) * 0.3;
  onboardMarker.position.set(pl.x, (pl.y ?? terrainH(pl.x, pl.z)) + 7 + bob, pl.z);
  onboardMarker.visible = true;
}

function updateResHud(): void {
  checkResourceTips();
  updateGoals();
  (document.getElementById('res-wood') as HTMLElement).textContent = String(invGet(inv, 'wood'));
  (document.getElementById('res-stone') as HTMLElement).textContent = String(invGet(inv, 'stone'));
  (document.getElementById('arrow-n') as HTMLElement).textContent = String(invGet(inv, 'arrow'));
  (document.getElementById('bullet-n') as HTMLElement).textContent = String(invGet(inv, 'bullet'));
  const snEl = document.getElementById('sniper-n'); if (snEl) snEl.textContent = String(invGet(inv, 'sniperammo'));
  const rfEl = document.getElementById('rifle-n'); if (rfEl) rfEl.textContent = String(invGet(inv, 'bullet'));
  (document.getElementById('berry-n') as HTMLElement).textContent = String(invGet(inv, 'berries'));
  document.querySelectorAll('#hotbar .hslot[data-tool]').forEach((el) => {
    const tool = (el as HTMLElement).dataset.tool as ToolId;
    el.classList.toggle('none', tool !== 'axe' && invGet(inv, tool) <= 0);
  });
  const edibleN = invGet(inv, 'berries') + invGet(inv, 'meat') + invGet(inv, 'cookedmeat');
  (document.getElementById('berry-n') as HTMLElement).textContent = String(edibleN);
  (document.getElementById('btn-eat') as HTMLElement).classList.toggle('none', edibleN <= 0);
  const invPanel = document.getElementById('inv-panel') as HTMLElement;
  if (invPanel.style.display === 'flex') refreshInvPanel();
  if (openChestId !== null) renderChestPanel();
  const benchOk = selfState ? buildState.benchNear(selfState.x, selfState.z) : false;
  const have = document.getElementById('craft-have');
  if (have) have.textContent = `у тебя: 🪵${invGet(inv, 'wood')} 🪨${invGet(inv, 'stone')} 🐾${invGet(inv, 'hide')}`;
  document.querySelectorAll('#craft-panel .craft-item').forEach((el) => {
    const r = (el as HTMLElement).dataset.recipe ?? '';
    const recipe = RECIPES[r];
    if (!recipe) return;
    const ok = hasCost(inv, recipe.cost) && (!recipe.bench || benchOk);
    el.classList.toggle('can', ok);
    let lack = el.querySelector('.lack') as HTMLElement | null;
    if (!lack) {
      lack = document.createElement('span');
      lack.className = 'lack';
      lack.style.cssText = 'display:block;font-size:10px;color:#c9503e;';
      el.appendChild(lack);
    }
    if (ok) { lack.textContent = ''; }
    else if (recipe.bench && !benchOk) { lack.textContent = '⚙ подойди к верстаку'; }
    else {
      const parts: string[] = [];
      for (const [it, n] of Object.entries(recipe.cost)) {
        const missing = (n ?? 0) - invGet(inv, it as keyof typeof inv);
        if (missing > 0) parts.push(`${ICONS[it] ?? it} ещё ${missing}`);
      }
      lack.textContent = parts.length ? 'не хватает: ' + parts.join(' · ') : '';
    }
  });
  const benchNote = document.getElementById('bench-note');
  if (benchNote) benchNote.style.display = benchOk ? 'none' : 'block';
  const bombBtn = document.getElementById('btn-bomb');
  if (bombBtn) {
    (bombBtn.querySelector('i') as HTMLElement).textContent = String(invGet(inv, 'bomb'));
    bombBtn.classList.toggle('none', invGet(inv, 'bomb') <= 0);
  }
  const grenBtn = document.getElementById('btn-grenade');
  if (grenBtn) {
    (grenBtn.querySelector('i') as HTMLElement).textContent = String(invGet(inv, 'grenade'));
    grenBtn.classList.toggle('none', invGet(inv, 'grenade') <= 0);
  }
  // если активное оружие потеряно (смерть) — в руки топор
  if (activeTool !== 'axe' && invGet(inv, activeTool) <= 0) selectTool('axe');
}

function updateWipeHud(): void {
  const el = document.getElementById('wipe-timer');
  if (!el || !wipeAt) return;
  const left = wipeAt - net.serverNow();
  const days = Math.floor(left / 86_400_000);
  const hours = Math.floor((left % 86_400_000) / 3_600_000);
  el.textContent = left <= 0 ? 'ВАЙП…' : `♻ вайп: ${days}д ${hours}ч`;
}

function updateVitalsHud(): void {
  (document.getElementById('v-hunger') as HTMLElement).style.width = `${vitals.hunger}%`;
  (document.getElementById('v-thirst') as HTMLElement).style.width = `${vitals.thirst}%`;
  (document.getElementById('v-cold') as HTMLElement).style.width = `${vitals.cold}%`;
}

function selectTool(tool: ToolId): void {
  if (tool !== 'axe' && invGet(inv, tool) <= 0) return;
  activeTool = tool;
  net.sendTool(tool);
  document.querySelectorAll('#hotbar .hslot[data-tool]').forEach((el) => {
    el.classList.toggle('sel', (el as HTMLElement).dataset.tool === tool);
  });
  const fp = joined && !thirdPerson;
  axe.visible = fp && tool === 'axe';
  spearMesh.visible = fp && tool === 'spear';
  bowMesh.visible = fp && tool === 'bow';
  revolverMesh.visible = fp && tool === 'revolver';
  sniperMesh.visible = fp && tool === 'sniper';
  rifleMesh.visible = fp && tool === 'rifle';
  // прицел снайперки: оптика-оверлей + зум только со снайперкой
  const scopeEl = document.getElementById('scope');
  if (scopeEl) scopeEl.classList.toggle('on', joined && tool === 'sniper');
  // инструмент в кисти своего аватара (для 3-го лица)
  for (const c of [...selfRig.heldSlot.children]) selfRig.heldSlot.remove(c);
  selfRig.heldSlot.add(makeHeldTool(TOOL2CHAR[tool] ?? 'a'));
}

/** Переключение вида 1-е/3-е лицо (клавиша O / кнопка 👁). */
function setThirdPerson(on: boolean): void {
  thirdPerson = on;
  localStorage.setItem('pmmo.view3', on ? '1' : '0');
  selfRig.group.visible = on && joined;
  selectTool(activeTool); // перегейтит видимость оружия 1-го лица
  document.getElementById('btn-view')?.classList.toggle('on', on);
}

/** Рядом ли горящий костёр (жарка). */
function nearFire(): boolean {
  if (!selfState) return false;
  return buildState.firePositions().some((f) =>
    Math.hypot(f.x - selfState!.x, f.z - selfState!.z) <= FIRE_WARM_RADIUS);
}

/** У воды ли игрок (можно пить). */
function nearWater(): boolean {
  return !!selfState && terrainH(selfState.x, selfState.z) <= WATER_LEVEL + 0.35;
}

function floatText(text: string): void {
  const el = document.createElement('div');
  el.className = 'floater';
  el.textContent = text;
  document.getElementById('hud')!.appendChild(el);
  setTimeout(() => el.remove(), 950);
}

/** Куда встанет деталь: точка, куда смотришь (наклон камеры двигает дальность). */
function computeGhostTarget(): GhostTarget | null {
  if (!selfState) return null;
  const fx = -Math.sin(controller.yaw), fz = -Math.cos(controller.yaw);
  const down = Math.max(0.12, -Math.sin(controller.pitch)); // смотришь ниже — ближе
  const dist = Math.min(8.5, Math.max(2.2, (EYE_HEIGHT + 0.3) / down));
  const ax = selfState.x + fx * dist;
  const az = selfState.z + fz * dist;

  let gx: number, gz: number, et: EdgeType | null = null;
  if (selectedPiece === 'wall' || selectedPiece === 'doorway' || selectedPiece === 'door' || selectedPiece === 'ramp') {
    // магнит: перебираем рёбра вокруг прицела, валидные притягивают сильнее
    const cgx = Math.round(ax / CELL), cgz = Math.round(az / CELL);
    let best: { et: EdgeType; ex: number; ez: number } | null = null;
    let bestScore = 1e9;
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        const cx = cgx + dx, cz = cgz + dz;
        const cands: Array<{ et: EdgeType; ex: number; ez: number; px: number; pz: number }> = [
          { et: 'h', ex: cx, ez: cz, px: cx * CELL, pz: cz * CELL - 1 },
          { et: 'v', ex: cx, ez: cz, px: cx * CELL - 1, pz: cz * CELL },
        ];
        for (const c of cands) {
          const d = Math.hypot(c.px - ax, c.pz - az);
          if (d > 4.5) continue;
          const valid = buildState.canPlace(selectedPiece, c.ex, c.ez, c.et) !== null;
          const score = d + (valid ? 0 : 6);
          if (score < bestScore) { bestScore = score; best = c; }
        }
      }
    }
    if (best) { et = best.et; gx = best.ex; gz = best.ez; }
    else { et = 'h'; gx = cgx; gz = cgz; }
  } else {
    gx = Math.round(ax / CELL);
    gz = Math.round(az / CELL);
  }
  const yPlace = buildState.canPlace(selectedPiece, gx, gz, et);
  const center = structureCenter(selectedPiece, gx, gz, et);
  const claim = buildState.claimOwner(center.x, center.z);
  const zoneOk = claim === null || claim === myTag;
  const costOk = hasCost(inv, BUILD_COST[selectedPiece]);
  const ok = yPlace !== null && zoneOk && costOk;
  let reason: string | null = null;
  if (!ok) {
    if (!zoneOk) reason = 'чужая территория (Опорный пункт)';
    else if (yPlace === null) reason = buildState.placeHint(selectedPiece, gx, gz, et);
    else if (!costOk) reason = 'не хватает ресурсов';
  }
  const y = yPlace ?? groundAt(ax, az) + 0.15;
  return { kind: selectedPiece, gx, gz, et, ok, reason, y };
}

// подсветка точек снапа в режиме стройки
const MAX_SNAP_SEG = 500;
function makeSnapLines(color: string): THREE.LineSegments {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_SNAP_SEG * 6), 3));
  const l = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({
    color, transparent: true, opacity: 0.85, depthTest: false,
  }));
  l.frustumCulled = false;
  l.visible = false;
  l.renderOrder = 5;
  world.scene.add(l);
  return l;
}
const snapCells = makeSnapLines('#6fe07a');   // клетки (фундамент/потолок/станки)
const snapEdges = makeSnapLines('#ffd648');   // рёбра (стены/проёмы/двери)
let snapTimer = 0;

function updateSnapGuides(dt: number): void {
  if (!buildMode || !selfState) {
    snapCells.visible = false;
    snapEdges.visible = false;
    return;
  }
  snapTimer -= dt;
  if (snapTimer > 0) return;
  snapTimer = 0.25;
  const cellsPos = snapCells.geometry.attributes.position as THREE.BufferAttribute;
  const edgesPos = snapEdges.geometry.attributes.position as THREE.BufferAttribute;
  let ci = 0, ei = 0;
  const pgx = Math.round(selfState.x / CELL), pgz = Math.round(selfState.z / CELL);
  const R = 5;
  const pushSeg = (attr: THREE.BufferAttribute, i: number, x1: number, y1: number, z1: number, x2: number, y2: number, z2: number) => {
    attr.setXYZ(i * 2, x1, y1, z1);
    attr.setXYZ(i * 2 + 1, x2, y2, z2);
  };
  for (let dx = -R; dx <= R; dx++) {
    for (let dz = -R; dz <= R; dz++) {
      const cx = pgx + dx, cz = pgz + dz;
      if (selectedPiece === 'wall' || selectedPiece === 'doorway' || selectedPiece === 'door' || selectedPiece === 'ramp') {
        for (const c of [
          { et: 'h' as EdgeType, x1: cx * CELL - 1, z1: cz * CELL - 1, x2: cx * CELL + 1, z2: cz * CELL - 1 },
          { et: 'v' as EdgeType, x1: cx * CELL - 1, z1: cz * CELL - 1, x2: cx * CELL - 1, z2: cz * CELL + 1 },
        ]) {
          const y = buildState.canPlace(selectedPiece, cx, cz, c.et);
          if (y === null || ei >= MAX_SNAP_SEG - 2) continue;
          pushSeg(edgesPos, ei++, c.x1, y + 0.06, c.z1, c.x2, y + 0.06, c.z2);
          const mx = (c.x1 + c.x2) / 2, mz = (c.z1 + c.z2) / 2;
          pushSeg(edgesPos, ei++, mx, y + 0.06, mz, mx, y + 0.5, mz);
        }
      } else {
        const y = buildState.canPlace(selectedPiece, cx, cz, null);
        if (y === null || ci >= MAX_SNAP_SEG - 4) continue;
        const x1 = cx * CELL - 0.92, x2 = cx * CELL + 0.92;
        const z1 = cz * CELL - 0.92, z2 = cz * CELL + 0.92;
        const yy = y + 0.06;
        pushSeg(cellsPos, ci++, x1, yy, z1, x2, yy, z1);
        pushSeg(cellsPos, ci++, x2, yy, z1, x2, yy, z2);
        pushSeg(cellsPos, ci++, x2, yy, z2, x1, yy, z2);
        pushSeg(cellsPos, ci++, x1, yy, z2, x1, yy, z1);
      }
    }
  }
  snapCells.geometry.setDrawRange(0, ci * 2);
  snapEdges.geometry.setDrawRange(0, ei * 2);
  cellsPos.needsUpdate = true;
  edgesPos.needsUpdate = true;
  snapCells.visible = ci > 0;
  snapEdges.visible = ei > 0;
}

function setBuildMode(on: boolean): void {
  buildMode = on;
  document.getElementById('build-bar')!.classList.toggle('on', on);
  (document.getElementById('build-help') as HTMLElement).style.display = on ? 'block' : 'none';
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

/** Ближайшая постройка в радиусе удара и конусе взгляда (для сноса/рейда). */
function pickStruct(): number | null {
  if (!selfState) return null;
  const fx = -Math.sin(controller.yaw), fz = -Math.cos(controller.yaw);
  let best: number | null = null, bestDot = 0.35;
  for (const st of buildState.all.values()) {
    const c = structureCenter(st.kind, st.gx, st.gz, st.et);
    const dx = c.x - selfState.x, dz = c.z - selfState.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 3.2 || dist < 0.01) continue;
    const dot = (dx / dist) * fx + (dz / dist) * fz;
    if (dot > bestDot) { bestDot = dot; best = st.id; }
  }
  return best;
}

/** Своя дверь рядом (для E). */
function nearestDoor(): number | null {
  if (!selfState) return null;
  let best: number | null = null, bd = 2.6;
  for (const st of buildState.all.values()) {
    if (st.kind !== 'door') continue;
    const c = structureCenter(st.kind, st.gx, st.gz, st.et);
    const d = Math.hypot(c.x - selfState.x, c.z - selfState.z);
    if (d < bd) { bd = d; best = st.id; }
  }
  return best;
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
  onWelcome(id, players, _time, depletedIds, myInv, structures, bags, myHp, myMaxHp, myVitals, myXp, mySkills, myWipeAt) {
    maxHp = myMaxHp; xp = myXp; skills = mySkills;
    wipeAt = myWipeAt; updateWipeHud();
    renderAbilityBar();
    vitals = myVitals;
    updateVitalsHud();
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
        controller.yaw = p.yaw; // лицом к острову, а не к морю
        selfState = {
          x: p.x, y: p.y, z: p.z, vy: p.vy,
          yaw: p.yaw, pitch: controller.pitch, grounded: p.grounded,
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
  onSnap(time, last, players, animalList, boats, trader) {
    animalsView.sync(animalList);
    boatsView.sync(boats);
    traderView.sync(trader);
    remotes.onSnap(time, players, selfId);
    const mine = boats.find((b) => b.driver === selfId || b.pass === selfId) ?? null;
    myBoatId = mine ? mine.id : null;
    myBoatDriver = !!mine && mine.driver === selfId;
    myBoatOffset = myBoatDriver ? 0.25 : -0.85;
    const me = players.find((p) => p.id === selfId);
    if (!me || !selfState) return;
    if (mine) {
      // на лодке пешее предсказание выключено — позицию даёт сервер (кадр сгладит по лодке)
      pending = [];
      selfState = {
        x: me.x, y: me.y, z: me.z, vy: 0,
        yaw: controller.yaw, pitch: controller.pitch, grounded: true,
      };
      return;
    }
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
  onHp(newHp, mx) {
    hp = newHp;
    if (mx) maxHp = mx;
    updateHpHud();
    sfx.hurt();
    const flash = document.getElementById('dmg-flash') as HTMLElement;
    flash.style.opacity = '1';
    setTimeout(() => { flash.style.opacity = '0'; }, 120);
  },
  onHitmark(damage, head) {
    sfx.hitmark();
    if (head) { floatText(`💥 ХЕДШОТ −${damage}!`); sfx.bang(); }
    else floatText(`−${damage} ⚔`);
  },
  onWound(wid, head) {
    remotes.wound(wid, head);
    sfx.hitmark();
  },
  onReconnecting() {
    const ov = document.getElementById('reconnect') as HTMLElement;
    ov.style.display = 'flex';
  },
  onReconnected() {
    (document.getElementById('reconnect') as HTMLElement).style.display = 'none';
  },
  onDeath(by) {
    sfx.death();
    (document.getElementById('death-by') as HTMLElement).textContent = `тебя убил: ${by}`;
    (document.getElementById('death') as HTMLElement).style.display = 'flex';
  },
  onRespawn(x, y, z, newHp) {
    const yaw = Math.atan2(x, z); // лицом к центру острова
    selfState = { x, y, z, vy: 0, yaw, pitch: 0, grounded: true };
    controller.yaw = yaw;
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
  onDoorState(id, open) {
    buildState.setOpen(id, open);
    const st = buildState.all.get(id);
    if (st) structMeshes.setOpen(st);
    sfx.hitWood();
  },
  onStructHp(_id, hpLeft, max) {
    floatText(`🧱 ${Math.ceil(hpLeft)}/${max}`);
    lastStructHp = { id: _id, hp: hpLeft };
  },
  onStructGone(id) {
    buildState.remove(id);
    structMeshes.remove(id);
    sfx.fall();
  },
  onVitals(v) {
    vitals = v;
    updateVitalsHud();
    if (v.hunger < 50) tipOnce('hunger', '🍖 <b>Голод!</b> Жми <b>F</b> — съесть еду. Ягоды на кустах, мясо — с оленей.');
    if (v.thirst < 50) tipOnce('thirst', '💧 <b>Жажда!</b> Подойди к воде у берега и жми <b>E</b>.');
    if (v.cold > 40) tipOnce('cold', '❄ <b>Замерзаешь!</b> Грейся у костра, уходи из снегов или надень одежду из шкур.');
  },
  onFishMiss() {
    floatText('🐟 сорвалась…');
  },
  onTop(rows) {
    const panel = document.getElementById('top-panel') as HTMLElement;
    const list = document.getElementById('top-list') as HTMLElement;
    list.innerHTML = '';
    if (rows.length === 0) {
      list.innerHTML = '<div style="color:var(--fog)">пока никто никого…</div>';
    }
    rows.forEach((r2, i) => {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;justify-content:space-between;gap:20px;border-bottom:1px dashed #35443a;padding:3px 0;';
      row.innerHTML = `<span>${i + 1}. ${r2.name}</span><b>⚔ ${r2.kills}</b>`;
      list.appendChild(row);
    });
    panel.style.display = 'flex';
    releaseCursor();
  },
  onChestInv(id, cInv) {
    openChestId = id;
    chestInv = cInv;
    const panel = document.getElementById('chest-panel') as HTMLElement;
    panel.style.display = 'flex';
    releaseCursor();
    renderChestPanel();
  },
  onXp(newXp, newSkills) {
    const before = levelForXp(xp);
    xp = newXp; skills = newSkills;
    updateHpHud();
    renderAbilityBar();
    const sp = document.getElementById('skill-panel') as HTMLElement;
    if (sp.style.display === 'flex') renderSkillTree();
    if (levelForXp(xp) > before) { floatText(`⭐ УРОВЕНЬ ${levelForXp(xp)}!`); sfx.loot(); }
  },
  onSkillFx(sid, which) {
    if (sid === selfId) {
      if (which === 'berserk') { floatText('⚔️ БЕРСЕРК!'); kick = -0.05; }
      else if (which === 'sprint' || which === 'dash') {
        floatText(which === 'dash' ? '⚡ УСКОРЕНИЕ!' : '💨 РЫВОК!');
        localSprintUntil = performance.now() + boostMsFor(which);
        localSprintMul = boostMulFor(which);
      }
      else if (which === 'smoke') floatText('🌫️ ДЫМ!');
      else floatText('➕ +40 HP');
      // запустить кулдаун на кнопке
      abilityCdUntil[which] = performance.now() + (ABILITY_CD[which] ?? 0);
      sfx.bang();
    } else if (which !== 'smoke') {
      remotes.wound(sid, false); // лёгкая вспышка у чужого (эффект каста)
    }
  },
  onAirdrop(x, z, landAt, bagId) {
    airdrops.spawn(x, z, landAt, bagId);
    addChatLine('✈', 'ГУЛ САМОЛЁТА — авиасброс на подходе! Ищи столб дыма.', true);
    floatText('✈ АВИАСБРОС!');
    sfx.plane();
  },
  onSmoke(x, y, z, until) {
    smokeField.spawn(x, y, z, until, net.serverNow());
    sfx.fall();
  },
  onGear(items) {
    gear = items;
    setHeroGear(selfRig, items.map((i) => i[0]).join(''));
    refreshInvPanel();
    floatText(items.length ? '🧥 надето: ' + items.length : 'снято');
  },
  onBoom(x, y, z) {
    sfx.boom();
    const flash = new THREE.PointLight('#ffcc88', 300, 40, 2);
    flash.position.set(x, y + 1, z);
    world.scene.add(flash);
    const ball = new THREE.Mesh(
      new THREE.SphereGeometry(0.6, 8, 8),
      new THREE.MeshBasicMaterial({ color: '#ffd27a', transparent: true, opacity: 0.95 }));
    ball.position.set(x, y + 0.5, z);
    world.scene.add(ball);
    let bt = 0;
    const grow = setInterval(() => {
      bt += 0.05;
      ball.scale.setScalar(1 + bt * 9);
      (ball.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.95 - bt * 1.9);
      flash.intensity = Math.max(0, 300 * (1 - bt * 2));
      if (bt > 0.6) {
        clearInterval(grow);
        world.scene.remove(ball);
        world.scene.remove(flash);
      }
    }, 50);
    if (selfState && Math.hypot(x - selfState.x, z - selfState.z) < 25) kick = -0.12;
  },
  onPlanted(_id, _at) {
    sfx.tick();
    addChatLine('💣', 'заложена бомба! 5 секунд…', true);
  },
  onShot(fx, fy, fz, tx, ty, tz) {
    addTracer(fx, fy, fz, tx, ty, tz);
  },
  onInv(newInv, gained) {
    inv = newInv;
    updateResHud();
    if (gained) {
      const ico = ICONS[gained.res] ?? '';
      floatText(`+${gained.amount} ${ico}`);
    } else if (pendingCraft && performance.now() - pendingCraft.at < 2000) {
      floatText(`✓ ${pendingCraft.label} — в рюкзаке`);
      pendingCraft = null;
    }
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
  onError(message) {
    if (message.includes('Сессия')) {
      localStorage.removeItem('p7.session'); localStorage.removeItem('p7.uid');
      sessionToken = ''; myUid = ''; guestToken = undefined;
      startEl.style.display = 'none';
      (document.getElementById('auth') as HTMLElement).style.display = 'flex';
      (document.getElementById('auth-error') as HTMLElement).textContent = t('auth.err.session');
      return;
    }
    toast(`⚠ ${message}`);
  },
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
document.getElementById('trade-close')?.addEventListener('click', () => closeTradePanel());
document.getElementById('btn-chat')!.addEventListener('click', () => {
  if (chatInput.style.display === 'block') closeChat(true);
  else openChat();
});

// вид от 3-го лица: клавиша O + кнопка 👁 в тулбаре
window.addEventListener('keydown', (e) => {
  if (!joined || document.activeElement === chatInput) return;
  if (e.code === 'KeyO') setThirdPerson(!thirdPerson);
});
applyHotbarIcons();
applyCraftIcons();
prewarmItemIcons();
{
  const ctxBtn = document.createElement('button');
  ctxBtn.id = 'btn-ctx';
  ctxBtn.textContent = '✋E';
  ctxBtn.title = 'Действие: сесть/выйти/торговать/лут [E]';
  ctxBtn.addEventListener('click', () => doContextAction());
  document.getElementById('toolbar')?.appendChild(ctxBtn);
}
{
  const viewBtn = document.createElement('button');
  viewBtn.id = 'btn-view';
  viewBtn.textContent = '👁';
  viewBtn.title = 'Вид от 3-го лица [O]';
  viewBtn.addEventListener('click', () => setThirdPerson(!thirdPerson));
  document.getElementById('toolbar')?.appendChild(viewBtn);
}

// режим стройки: B / кнопка 📐, детали — клик или клавиши 1-4
document.getElementById('btn-build')!.addEventListener('click', () => setBuildMode(!buildMode));
window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement) return;
  if (e.code === 'KeyB' && joined) setBuildMode(!buildMode);
  if (e.code === 'Tab' && joined) {
    e.preventDefault();
    toggleInvPanel();
  }
  if (e.code === 'KeyC' && joined) {
    const panel = document.getElementById('craft-panel')!;
    panel.classList.toggle('open');
    if (panel.classList.contains('open')) releaseCursor();
  }
  if (e.code === 'KeyE' && joined) doContextAction();
  if (e.code === 'Escape') closeChestPanel();
  if (e.code === 'KeyM' && joined) toggleMap();
  if (e.code === 'KeyK' && joined) toggleSkillPanel();
  if (e.code === 'KeyZ' && joined) net.sendSkill('berserk');
  if (e.code === 'KeyX' && joined) net.sendSkill('heal');
  if (e.code === 'KeyV' && joined) net.sendSkill('sprint');
  if (e.code === 'KeyR' && joined) net.sendSkill('dash');
  if (e.code === 'KeyY' && joined) net.sendSkill('smoke');
  if (e.code === 'KeyT' && joined && invGet(inv, 'grenade') > 0) {
    net.sendGrenade(); kick = -0.06; swingT = 0; sfx.swing();
  }
  if (e.code === 'KeyQ' && joined && activeTool === 'spear' && invGet(inv, 'spear') > 0) {
    net.sendThrow();
    kick = -0.08;
    swingT = 0;
    sfx.swing();
  }
  if (e.code === 'KeyL' && joined) {
    net.sendTop();
  }
  if (e.code === 'KeyG' && joined && invGet(inv, 'bomb') > 0) {
    const target = pickStruct();
    if (target !== null) { net.sendBomb(target); sfx.tick(); }
  }
  if (e.code === 'KeyH' && joined && invGet(inv, 'meat') > 0 && nearFire()) {
    net.sendCook();
    sfx.hitWood();
  }
  if (e.code === 'KeyF' && joined && invGet(inv, 'berries') + invGet(inv, 'meat') + invGet(inv, 'cookedmeat') > 0) {
    net.sendEat();
    sfx.loot();
  }
  if (buildMode) {
    const map: Record<string, StructKind> = {
      Digit1: 'foundation', Digit2: 'wall', Digit3: 'doorway', Digit4: 'ceiling', Digit5: 'campfire',
      Digit6: 'door', Digit7: 'cupboard', Digit8: 'workbench', Digit9: 'sleepbag', Digit0: 'chest', Minus: 'ramp', Equal: 'window',
    };
    if (map[e.code]) selectPiece(map[e.code]);
  } else if (joined) {
    const toolMap: Record<string, ToolId> = { Digit1: 'axe', Digit2: 'spear', Digit3: 'bow', Digit4: 'revolver', Digit5: 'sniper', Digit6: 'rifle' };
    if (toolMap[e.code]) selectTool(toolMap[e.code]);
  }
});

// сундук: панель обмена
let openChestId: number | null = null;
let chestInv: Inventory = {};

function renderChestPanel(): void {
  const cg = document.getElementById('chest-grid') as HTMLElement;
  const mg = document.getElementById('chest-my') as HTMLElement;
  cg.innerHTML = '';
  mg.innerHTML = '';
  const mkCell = (id: string | null, n: number, from: 'chest' | 'me') => {
    const cell = document.createElement('div');
    if (!id) { cell.className = 'islot empty'; return cell; }
    cell.className = 'islot';
    const curl = itemIconURL(id);
    if (curl) cell.innerHTML = `<img src="${curl}" alt="" style="width:26px;height:26px;image-rendering:pixelated;">`;
    else cell.textContent = ICONS[id] ?? '❔';
    cell.dataset.tip = ITEM_NAMES[id] ?? id;
    const cnt = document.createElement('span');
    cnt.className = 'cnt';
    cnt.textContent = `×${n}`;
    cell.appendChild(cnt);
    cell.addEventListener('click', () => {
      if (openChestId === null) return;
      if (from === 'chest') net.sendChestTake(openChestId, id);
      else net.sendChestPut(openChestId, id);
      sfx.loot();
    });
    return cell;
  };
  const chestEntries = Object.entries(chestInv).filter(([, n]) => (n ?? 0) > 0);
  for (let i = 0; i < 12; i++) {
    const e = chestEntries[i];
    cg.appendChild(mkCell(e ? e[0] : null, e ? (e[1] ?? 0) : 0, 'chest'));
  }
  const myEntries = orderedEntries();
  for (let i = 0; i < 12; i++) {
    const e = myEntries[i];
    mg.appendChild(mkCell(e ? e[0] : null, e ? e[1] : 0, 'me'));
  }
}

function closeChestPanel(): void {
  openChestId = null;
  (document.getElementById('chest-panel') as HTMLElement).style.display = 'none';
}

/** Свой сундук рядом (для E). */
function nearestChest(): number | null {
  if (!selfState) return null;
  let best: number | null = null, bd = 3.2;
  for (const st of buildState.all.values()) {
    if (st.kind !== 'chest' || st.ownerTag !== myTag) continue;
    const d = Math.hypot(st.gx * CELL - selfState.x, st.gz * CELL - selfState.z);
    if (d < bd) { bd = d; best = st.id; }
  }
  return best;
}

// карта острова (M)
let mapOpen = false;
let mapTimer: ReturnType<typeof setInterval> | null = null;

function drawMap(): void {
  const cv = document.getElementById('map-canvas') as HTMLCanvasElement;
  const ctx = cv.getContext('2d')!;
  const N = 128;
  const cell = cv.width / N;
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      const wx = (i / N - 0.5) * 2 * WORLD_RADIUS;
      const wz = (j / N - 0.5) * 2 * WORLD_RADIUS;
      const h = terrainH(wx, wz);
      let col = '#0d181d';
      if (h >= 0.55 && h < 0.85) col = '#8f815c';
      else if (h >= 0.85 && h < 5) col = '#33553a';
      else if (h >= 5 && h < 9) col = '#2b4a33';
      else if (h >= 9 && h < 15) col = '#5d6a60';
      else if (h >= 15) col = '#c3cec9';
      ctx.fillStyle = col;
      ctx.fillRect(i * cell, j * cell, cell + 1, cell + 1);
    }
  }
  const toS = (w: number) => (w / (2 * WORLD_RADIUS) + 0.5) * cv.width;
  // постройки
  for (const st of buildState.all.values()) {
    const c = structureCenter(st.kind, st.gx, st.gz, st.et);
    ctx.fillStyle = st.kind === 'cupboard' ? '#e0622d' : st.kind === 'campfire' ? '#ffa040' : '#d9cba0';
    ctx.fillRect(toS(c.x) - 2, toS(c.z) - 2, 4, 4);
  }
  // я — стрелка по направлению взгляда
  if (selfState) {
    const sx = toS(selfState.x), sy = toS(selfState.z);
    const a = Math.atan2(-Math.sin(controller.yaw), -Math.cos(controller.yaw));
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(Math.atan2(Math.sin(a), Math.cos(a)) + Math.PI / 2 - Math.PI / 2);
    ctx.rotate(Math.atan2(-Math.cos(controller.yaw), -Math.sin(controller.yaw)));
    ctx.fillStyle = '#ffdd55';
    ctx.beginPath();
    ctx.moveTo(7, 0); ctx.lineTo(-4, 4.5); ctx.lineTo(-4, -4.5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  // монументы: ромбы с подписями
  ctx.font = '11px monospace';
  for (const m of MONUMENTS) {
    const mx = toS(m.x), mz = toS(m.z);
    ctx.fillStyle = m.rad ? '#d8c93a' : '#e0622d';
    ctx.beginPath();
    ctx.moveTo(mx, mz - 6); ctx.lineTo(mx + 6, mz); ctx.lineTo(mx, mz + 6); ctx.lineTo(mx - 6, mz);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#e8e4d8';
    ctx.fillText((m.rad ? '☢ ' : '') + m.label, mx + 9, mz + 4);
  }
  // авиасбросы
  ctx.font = '12px monospace';
  for (const d of airdrops.markers()) {
    ctx.fillStyle = '#ff8844';
    ctx.fillText('📦 СБРОС', toS(d.x) + 8, toS(d.z) + 4);
    ctx.beginPath();
    ctx.arc(toS(d.x), toS(d.z), 4, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#9db3a4';
  ctx.font = '14px monospace';
  ctx.fillText('С', cv.width / 2 - 4, 16);
}

// ── постоянная мини-карта: кэш-фон острова + динамические точки ──
let miniBase: HTMLCanvasElement | null = null;
function buildMiniBase(size: number): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d')!;
  for (let i = 0; i < size; i++) {
    for (let j = 0; j < size; j++) {
      const wx = (i / size - 0.5) * 2 * WORLD_RADIUS;
      const wz = (j / size - 0.5) * 2 * WORLD_RADIUS;
      const h = terrainH(wx, wz);
      let col = '#0d181d';
      if (h >= 0.55 && h < 0.85) col = '#8f815c';
      else if (h >= 0.85 && h < 5) col = '#33553a';
      else if (h >= 5 && h < 9) col = '#2b4a33';
      else if (h >= 9 && h < 15) col = '#5d6a60';
      else if (h >= 15) col = '#c3cec9';
      ctx.fillStyle = col;
      ctx.fillRect(i, j, 1, 1);
    }
  }
  return cv;
}
let lastMini = 0;
function drawMinimap(nowMs: number): void {
  if (nowMs - lastMini < 120) return; // ~8 fps
  lastMini = nowMs;
  const cv = document.getElementById('minimap') as HTMLCanvasElement | null;
  if (!cv) return;
  const ctx = cv.getContext('2d')!;
  if (!miniBase) miniBase = buildMiniBase(cv.width);
  ctx.drawImage(miniBase, 0, 0);
  const toS = (w: number) => (w / (2 * WORLD_RADIUS) + 0.5) * cv.width;
  // свои постройки
  for (const st of buildState.all.values()) {
    const c = structureCenter(st.kind, st.gx, st.gz, st.et);
    ctx.fillStyle = st.kind === 'cupboard' ? '#e0622d' : st.kind === 'campfire' ? '#ffa040' : '#d9cba0';
    ctx.fillRect(toS(c.x) - 1, toS(c.z) - 1, 2, 2);
  }
  // монументы
  for (const m of MONUMENTS) {
    ctx.fillStyle = m.rad ? '#d8c93a' : '#e0622d';
    ctx.beginPath();
    ctx.arc(toS(m.x), toS(m.z), 2.4, 0, Math.PI * 2);
    ctx.fill();
  }
  // авиасбросы — пульсирующие маркеры
  for (const d of airdrops.markers()) {
    const r = 3 + Math.sin(nowMs / 180) * 1.2;
    ctx.strokeStyle = '#ff8844';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(toS(d.x), toS(d.z), r, 0, Math.PI * 2);
    ctx.stroke();
  }
  // я — стрелка по взгляду
  if (selfState) {
    ctx.save();
    ctx.translate(toS(selfState.x), toS(selfState.z));
    ctx.rotate(Math.atan2(-Math.sin(controller.yaw), -Math.cos(controller.yaw)) + Math.PI / 2);
    ctx.fillStyle = '#ffdd55';
    ctx.beginPath();
    ctx.moveTo(0, -5); ctx.lineTo(3.5, 4); ctx.lineTo(-3.5, 4);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  // север
  ctx.fillStyle = 'rgba(157,179,164,.9)';
  ctx.font = '9px monospace';
  ctx.fillText('С', cv.width / 2 - 3, 10);
}

function toggleMap(): void {
  mapOpen = !mapOpen;
  const cv = document.getElementById('map-canvas') as HTMLElement;
  cv.style.display = mapOpen ? 'block' : 'none';
  if (mapOpen) {
    drawMap();
    mapTimer = setInterval(drawMap, 700);
  } else if (mapTimer) {
    clearInterval(mapTimer);
    mapTimer = null;
  }
}
document.getElementById('btn-map')!.addEventListener('click', toggleMap);
(document.getElementById('map-canvas') as HTMLElement).addEventListener('click', () => { if (mapOpen) toggleMap(); });
document.getElementById('btn-top')?.addEventListener('click', () => net.sendTop());
document.getElementById('btn-skills')?.addEventListener('click', toggleSkillPanel);
document.getElementById('skill-close')?.addEventListener('click', toggleSkillPanel);
document.getElementById('btn-grenade')?.addEventListener('click', () => {
  if (invGet(inv, 'grenade') > 0) { net.sendGrenade(); kick = -0.06; swingT = 0; sfx.swing(); }
});
setInterval(() => { if (joined) updateWipeHud(); }, 60_000);
document.getElementById('minimap')?.addEventListener('click', () => { if (joined) toggleMap(); });

// ── панель активных навыков (крупные кнопки справа, только изученные) ──
const ABILITY_KEY: Record<string, string> = { berserk: 'Z', heal: 'X', sprint: 'V', dash: 'R', smoke: 'Y' };
const ABILITY_CD: Record<string, number> = { berserk: BERSERK_CD, heal: HEAL_CD, sprint: SPRINT_CD, dash: DASH_CD, smoke: SMOKE_CD };
const abilityCdUntil: Record<string, number> = {}; // performance.now-время окончания кулдауна
let abilityShown = '';

function renderAbilityBar(): void {
  const bar = document.getElementById('ability-bar');
  if (!bar) return;
  const learned = SKILLS.filter((d) => d.active && ((skills as Record<string, number>)[d.id] ?? 0) >= 1);
  const key = learned.map((d) => d.id).join(',');
  if (key === abilityShown) return; // без изменений — не пересобираем
  abilityShown = key;
  bar.innerHTML = '';
  for (const d of learned) {
    const btn = document.createElement('button');
    btn.className = 'ability ready';
    btn.dataset.skill = d.id;
    btn.title = `${d.name} (${ABILITY_KEY[d.id]})`;
    btn.innerHTML = `<span>${d.icon}</span><span class="cd"></span><span class="key">${ABILITY_KEY[d.id]}</span>`;
    btn.addEventListener('click', () => net.sendSkill(d.id));
    bar.appendChild(btn);
  }
}

function updateAbilityBar(): void {
  const now = performance.now();
  document.querySelectorAll('#ability-bar .ability').forEach((el) => {
    const sk = (el as HTMLElement).dataset.skill ?? '';
    const until = abilityCdUntil[sk] ?? 0;
    const cd = ABILITY_CD[sk] ?? 1;
    const rem = Math.max(0, until - now);
    const frac = Math.min(1, rem / cd);
    (el.querySelector('.cd') as HTMLElement).style.height = `${frac * 100}%`;
    el.classList.toggle('ready', rem <= 0);
  });
}
document.getElementById('top-close')?.addEventListener('click', () => {
  (document.getElementById('top-panel') as HTMLElement).style.display = 'none';
});
document.querySelectorAll('#quick-chat button').forEach((el) => {
  el.addEventListener('click', () => {
    net.sendChat((el as HTMLElement).dataset.msg ?? '');
    sfx.tick();
  });
});

// эмбиент: птицы днём
setInterval(() => {
  if (!joined) return;
  if (nightK(net.serverNow()) < 0.3 && Math.random() < 0.5) sfx.bird();
}, 14_000);
document.getElementById('btn-inv')!.addEventListener('click', toggleInvPanel);
document.getElementById('btn-bomb')!.addEventListener('click', () => {
  if (invGet(inv, 'bomb') > 0) {
    const target = pickStruct();
    if (target !== null) { net.sendBomb(target); sfx.tick(); }
  }
});

// драг-редактор тач-кнопок: перетащи как удобно, позиции сохраняются
const EDITABLE_BTNS = ['btn-jump', 'btn-run', 'btn-atk', 'btn-chat', 'btn-eat', 'btn-bomb'];

function applyBtnLayout(): void {
  try {
    const saved = JSON.parse(localStorage.getItem('p7.btnpos') ?? '{}') as Record<string, { l: number; t: number }>;
    for (const [bid, pos] of Object.entries(saved)) {
      const el = document.getElementById(bid);
      if (!el) continue;
      el.style.left = `${pos.l}px`;
      el.style.top = `${pos.t}px`;
      el.style.right = 'auto';
      el.style.bottom = 'auto';
    }
  } catch { /* повреждённые данные — умолчания */ }
}
applyBtnLayout();

let layoutEditing = false;
function startLayoutEditor(): void {
  layoutEditing = true;
  document.getElementById('settings')!.classList.remove('open');
  toast('✥ Тащи кнопки пальцем.\nТапни по экрану (не по кнопке) — готово.');
  const saved: Record<string, { l: number; t: number }> = JSON.parse(localStorage.getItem('p7.btnpos') ?? '{}');
  const handlers: Array<() => void> = [];
  for (const bid of EDITABLE_BTNS) {
    const el = document.getElementById(bid);
    if (!el) continue;
    el.style.outline = '2px dashed #ffd648';
    const onMove = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!t) return;
      const w = el.offsetWidth, h = el.offsetHeight;
      const l = Math.max(0, Math.min(window.innerWidth - w, t.clientX - w / 2));
      const tp = Math.max(0, Math.min(window.innerHeight - h, t.clientY - h / 2));
      el.style.left = `${l}px`;
      el.style.top = `${tp}px`;
      el.style.right = 'auto';
      el.style.bottom = 'auto';
      saved[bid] = { l, t: tp };
      e.preventDefault();
      e.stopPropagation();
    };
    const onStart = (e: TouchEvent) => { e.preventDefault(); e.stopPropagation(); };
    el.addEventListener('touchstart', onStart, { passive: false });
    el.addEventListener('touchmove', onMove, { passive: false });
    handlers.push(() => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.style.outline = '';
    });
  }
  const finish = (e: Event) => {
    if ((e.target as HTMLElement).closest('.tbtn, .hslot')) return; // тап по кнопке — продолжаем
    layoutEditing = false;
    localStorage.setItem('p7.btnpos', JSON.stringify(saved));
    handlers.forEach((h) => h());
    document.removeEventListener('touchend', finish, true);
    toastEl.style.display = 'none';
    floatText('раскладка сохранена');
  };
  setTimeout(() => document.addEventListener('touchend', finish, true), 400);
}
document.getElementById('btn-edit-layout')?.addEventListener('click', startLayoutEditor);

// панели: при открытии отпускаем захват мыши, чтобы можно было кликать
function releaseCursor(): void {
  if (document.pointerLockElement) document.exitPointerLock();
}

let gear: string[] = [];
let pendingCraft: { label: string; at: number } | null = null;
let lastStructHp: { id: number; hp: number } | null = null;
void lastStructHp;
const ICONS: Record<string, string> = {
  boat: '🛶',
  wood: '🪵', stone: '🪨', berries: '🫐', meat: '🍖', cookedmeat: '🍗', hide: '🐾',
  scrap: '🔩', gears: '⚙️', spring: '🌀', wire: '🧵', electronics: '📟', cloth: '🧶',
  spear: '🔱', bow: '🏹', arrow: '➶', bomb: '💣', revolver: '🔫', bullet: '••',
  gunpowder: '🧪', sniper: '🎯', sniperammo: '🎯', grenade: '🧨', rifle: '🔫',
  hat: '🧢', jacket: '🧥', pants: '👖', boots: '🥾',
};
const GEAR_ITEMS: Record<string, string> = { head: 'hat', body: 'jacket', legs: 'pants', feet: 'boots' };

const ITEM_DESC: Record<string, string> = {
  wood: 'Главный стройматериал. Руби сосны топором. B — стройка, C — крафт.',
  stone: 'Для копья, костра, верстака, патронов. Бей серые валуны.',
  berries: 'Еда +20 голода. F — съесть. Растут на кустах с красными ягодами.',
  meat: 'Сырое мясо +15. Лучше пожарь у костра (H) — станет +50.',
  cookedmeat: 'Жареное мясо +50 — лучшая еда. F — съесть.',
  hide: 'Шкура зверя. Сшей одежду в крафте (C): греет и защищает.',
  scrap: '🔩 Металлолом. Ломай ржавые машины и бочки. Идёт на стволы и патроны.',
  gears: '⚙️ Шестерёнки. С разбитых станков/контейнеров. Нужны для автомата и снайперки.',
  spring: '🌀 Пружины. С баллонов и двигателей. Для револьвера и винтовок.',
  wire: '🧵 Провода. Ломай столбы ЛЭП. Электрика будущих устройств.',
  electronics: '📟 Электроника. С трансформаторов. Оптика/электроника снайперки и автомата.',
  cloth: '🧶 Ветошь. Из мусорных баков. Основа одежды — сшей и утеплись.',
  spear: 'Копьё: урон 40, бьёт дальше топора. Клавиша 2 или клик — в руки.',
  bow: 'Лук: дальний бой, нужны стрелы. Клавиша 3.',
  arrow: 'Стрелы для лука. Тратятся при выстреле.',
  revolver: 'Револьвер: урон 55, дальность 60 м. Клавиша 4.',
  bullet: 'Патроны для револьвера.',
  bomb: 'Сатчель-бомба: наведись на чужую постройку и жми G. 5 сек — взрыв.',
  hat: 'Ушанка: −22% холода, −8% урона. Клик — надеть.',
  jacket: 'Ватник: −22% холода, −8% урона. Клик — надеть.',
  pants: 'Штаны: −22% холода, −8% урона. Клик — надеть.',
  boots: 'Сапоги: −22% холода, −8% урона. Клик — надеть.',
};

// ── всплывающий тултип (ПК: наведение; тач: описание флоатером по тапу) ──
const tooltipEl = () => document.getElementById('tooltip') as HTMLElement;
document.addEventListener('mouseover', (e) => {
  const t = (e.target as HTMLElement).closest('[data-tip]') as HTMLElement | null;
  const tip = tooltipEl();
  if (!t) { tip.style.display = 'none'; return; }
  tip.textContent = t.dataset.tip ?? '';
  tip.style.display = 'block';
});
document.addEventListener('mousemove', (e) => {
  const tip = tooltipEl();
  if (tip.style.display !== 'block') return;
  const x = Math.min(e.clientX + 14, window.innerWidth - 260);
  const y = Math.min(e.clientY + 16, window.innerHeight - 90);
  tip.style.left = `${x}px`;
  tip.style.top = `${y}px`;
});
document.addEventListener('mouseout', (e) => {
  if ((e.target as HTMLElement).closest('[data-tip]')) tooltipEl().style.display = 'none';
});

// ── обучающие баннеры: показываются один раз ──
const shownTips = new Set<string>(JSON.parse(localStorage.getItem('p7.tips') ?? '[]') as string[]);
let tipTimer: ReturnType<typeof setTimeout> | null = null;
function tipOnce(key: string, text: string): void {
  if (shownTips.has(key)) return;
  shownTips.add(key);
  localStorage.setItem('p7.tips', JSON.stringify([...shownTips]));
  const b = document.getElementById('tip-banner') as HTMLElement;
  b.innerHTML = text;
  b.style.display = 'block';
  if (tipTimer) clearTimeout(tipTimer);
  tipTimer = setTimeout(() => { b.style.display = 'none'; }, 7000);
}

function checkResourceTips(): void {
  if (invGet(inv, 'wood') > 0) tipOnce('wood', '🪵 <b>Первое дерево!</b> Жми <b>B</b> — стройка (фундамент → стены → дверь), <b>C</b> — крафт копья.');
  if (invGet(inv, 'stone') > 0) tipOnce('stone', '🪨 <b>Камень!</b> Нужен для копья, костра и верстака. Смотри крафт — <b>C</b>.');
  if (invGet(inv, 'hide') > 0) tipOnce('hide', '🐾 <b>Шкура!</b> Открой крафт (<b>C</b>) и сшей одежду — греет ночью и защищает в бою.');
  if (invGet(inv, 'meat') > 0) tipOnce('meat', '🍖 <b>Мясо!</b> Построй костёр (B → 5) и пожарь (<b>H</b>) — жареное в 3 раза сытнее.');
  if (invGet(inv, 'bomb') > 0) tipOnce('bomb', '💣 <b>Сатчель готов!</b> Наведись на чужую стену или дверь и жми <b>G</b>. 5 секунд — взрыв.');
  if (invGet(inv, 'bow') > 0 || invGet(inv, 'revolver') > 0) tipOnce('weapon', '🏹 <b>Оружие дальнего боя!</b> Возьми в руки (клавиши 3/4 или клик в рюкзаке) и не забудь боеприпасы.');
}

const ITEM_NAMES: Record<string, string> = {
  wood: '🪵 Дерево', stone: '🪨 Камень', berries: '🫐 Ягоды', meat: '🍖 Мясо',
  scrap: '🔩 Металлолом', gears: '⚙️ Шестерёнки', spring: '🌀 Пружины',
  wire: '🧵 Провода', electronics: '📟 Электроника', cloth: '🧶 Ветошь',
  spear: '🔱 Копьё', bow: '🏹 Лук', arrow: '➶ Стрелы', bomb: '💣 Сатчель',
  cookedmeat: '🍗 Жареное мясо', revolver: '🔫 Револьвер', bullet: '•• Патроны',
  hide: '🐾 Шкура', hat: '🧢 Ушанка', jacket: '🧥 Ватник', pants: '👖 Штаны', boots: '🥾 Сапоги',
};

const CATEGORY_ORDER = [
  'wood', 'stone', 'hide',
  'scrap', 'gears', 'spring', 'wire', 'electronics', 'cloth',
  'cookedmeat', 'meat', 'berries',
  'spear', 'bow', 'arrow', 'revolver', 'bullet', 'bomb',
  'hat', 'jacket', 'pants', 'boots',
];
let invOrder: string[] = JSON.parse(localStorage.getItem('p7.invorder') ?? '[]');

function orderedEntries(): Array<[string, number]> {
  const entries = Object.entries(inv).filter(([, n]) => (n ?? 0) > 0) as Array<[string, number]>;
  const rank = (id: string) => {
    const custom = invOrder.indexOf(id);
    if (custom >= 0) return custom;
    const cat = CATEGORY_ORDER.indexOf(id);
    return 100 + (cat >= 0 ? cat : 50);
  };
  return entries.sort((a, b) => rank(a[0]) - rank(b[0]));
}

const FOOD_ITEMS = new Set(['cookedmeat', 'berries', 'meat']);
const CLOTHES = new Set(['hat', 'jacket', 'pants', 'boots']);
const TOOL_ITEMS = new Set(['spear', 'bow', 'revolver', 'sniper', 'rifle', 'sword']);

function refreshInvPanel(): void {
  const grid = document.getElementById('inv-grid') as HTMLElement;
  grid.innerHTML = '';
  const entries = orderedEntries();
  const CELLS = 36;
  for (let i = 0; i < CELLS; i++) {
    const cell = document.createElement('div');
    const entry = entries[i];
    if (!entry) {
      cell.className = 'islot empty';
    } else {
      const [id, n] = entry;
      cell.className = 'islot' + (gear.includes(id) ? ' on' : '');
      cell.dataset.tip = `${ITEM_NAMES[id] ?? id}. ${ITEM_DESC[id] ?? ''}`;
      cell.draggable = true;
      cell.addEventListener('dragstart', (ev) => {
        (ev as DragEvent).dataTransfer?.setData('text/plain', id);
      });
      cell.addEventListener('dragover', (ev) => ev.preventDefault());
      cell.addEventListener('drop', (ev) => {
        ev.preventDefault();
        const from = (ev as DragEvent).dataTransfer?.getData('text/plain');
        if (!from || from === id) return;
        // переставляем: from встаёт на место id
        const order = orderedEntries().map(([k]) => k);
        const fi = order.indexOf(from), ti = order.indexOf(id);
        if (fi < 0 || ti < 0) return;
        order.splice(fi, 1);
        order.splice(ti, 0, from);
        invOrder = order;
        localStorage.setItem('p7.invorder', JSON.stringify(invOrder));
        refreshInvPanel();
      });
      const iurl = itemIconURL(id);
      if (iurl) cell.innerHTML = `<img src="${iurl}" alt="" style="width:26px;height:26px;image-rendering:pixelated;">`;
      else cell.textContent = ICONS[id] ?? '❔';
      const cnt = document.createElement('span');
      cnt.className = 'cnt';
      cnt.textContent = `×${n}`;
      cell.appendChild(cnt);
      cell.addEventListener('click', (ev) => {
        if ((ev as MouseEvent).shiftKey) {
          net.sendDrop(id, 10);
          floatText(`выброшено: ${ICONS[id] ?? id} — мешок под ногами`);
          sfx.loot();
          return;
        }
        if (FOOD_ITEMS.has(id)) { net.sendEat(); sfx.loot(); }
        else if (CLOTHES.has(id)) { net.sendEquip(id); sfx.hitWood(); }
        else if (id === 'boat') { net.sendBoatPlace(); sfx.hitWood(); }
        else if (TOOL_ITEMS.has(id)) { selectTool(id as ToolId); sfx.tick(); }
        else floatText(ITEM_DESC[id] ?? (ITEM_NAMES[id] ?? id));
      });
    }
    grid.appendChild(cell);
  }
  // слоты экипировки
  document.querySelectorAll('#inv-panel .gslot').forEach((el) => {
    const slot = (el as HTMLElement).dataset.slot ?? '';
    const item = GEAR_ITEMS[slot];
    const worn = gear.includes(item);
    el.classList.toggle('filled', worn);
    let icon = el.querySelector('.gicon');
    if (!icon) {
      icon = document.createElement('span');
      icon.className = 'gicon';
      el.appendChild(icon);
    }
    icon.textContent = worn ? (ICONS[item] ?? '') : '';
  });
}
document.querySelectorAll('#inv-panel .gslot').forEach((el) => {
  el.addEventListener('click', () => {
    const slot = (el as HTMLElement).dataset.slot ?? '';
    const item = GEAR_ITEMS[slot];
    if (gear.includes(item)) { net.sendEquip(item); sfx.hitWood(); }
  });
});

document.getElementById('inv-sort')?.addEventListener('click', () => {
  invOrder = [];
  localStorage.removeItem('p7.invorder');
  refreshInvPanel();
  sfx.tick();
});

function toggleInvPanel(): void {
  const panel = document.getElementById('inv-panel') as HTMLElement;
  const open = panel.style.display !== 'flex';
  panel.style.display = open ? 'flex' : 'none';
  if (open) {
    refreshInvPanel();
    releaseCursor();
  }
}

// хотбар и крафт
document.querySelectorAll('#hotbar .hslot[data-tool]').forEach((el) => {
  el.addEventListener('click', () => selectTool((el as HTMLElement).dataset.tool as ToolId));
});
document.getElementById('btn-eat')!.addEventListener('click', () => {
  if (invGet(inv, 'berries') + invGet(inv, 'meat') > 0) { net.sendEat(); sfx.loot(); }
});
document.getElementById('btn-drink')!.addEventListener('click', () => {
  net.sendDrink();
  sfx.loot();
});
document.getElementById('btn-cook')!.addEventListener('click', () => {
  net.sendCook();
  sfx.hitWood();
  floatText('🍳 всё мясо зажарено');
});
document.getElementById('btn-craft')!.addEventListener('click', () => {
  const panel = document.getElementById('craft-panel')!;
  panel.classList.toggle('open');
  if (panel.classList.contains('open')) releaseCursor();
});
document.getElementById('craft-close')!.addEventListener('click', () => {
  document.getElementById('craft-panel')!.classList.remove('open');
});
document.querySelectorAll('#craft-panel .craft-item').forEach((el) => {
  el.addEventListener('click', () => {
    const r = (el as HTMLElement).dataset.recipe;
    if (!r) return;
    if (el.classList.contains('can')) {
      const rec = RECIPES[r];
      pendingCraft = { label: rec ? rec.label : r, at: performance.now() };
      net.sendCraft(r);
      sfx.hitWood();
      return;
    }
    const recipe = RECIPES[r];
    if (!recipe) return;
    const benchOk = selfState ? buildState.benchNear(selfState.x, selfState.z) : false;
    if (recipe.bench && !benchOk) floatText('⚙ нужен верстак рядом');
    else floatText('не хватает ресурсов');
  });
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
teamEl.value = localStorage.getItem('p7.team') ?? '';
nameEl.value = localStorage.getItem('p7.name')
  ?? tg?.initDataUnsafe?.user?.username
  ?? tg?.initDataUnsafe?.user?.first_name
  ?? '';
// выбранный сервер (лобби)
let selectedRoom: { id: string; name: string; locked: boolean } = { id: 'official', name: 'ПОЛИГОН-MMO · Официальный', locked: false };

interface RoomMeta { id: string; name: string; players: number; maxPlayers: number; locked: boolean; difficulty: string; official: boolean; wipeAt: number }

async function loadRooms(): Promise<void> {
  const list = document.getElementById('lobby-list') as HTMLElement;
  list.innerHTML = '<div style="color:var(--fog)">загрузка…</div>';
  try {
    const resp = await fetch('/rooms');
    const data = await resp.json() as { rooms: RoomMeta[] };
    list.innerHTML = '';
    for (const r of data.rooms) {
      const row = document.createElement('button');
      row.style.cssText = 'text-align:left;background:#141b17;border:1px solid #35443a;color:var(--paper);font:inherit;font-size:13px;padding:9px 12px;cursor:pointer;display:flex;justify-content:space-between;gap:10px;align-items:center;pointer-events:auto;';
      const wipeDays = r.wipeAt ? Math.max(0, Math.round((r.wipeAt - Date.now()) / 86_400_000)) : null;
      const wipeStr = wipeDays !== null ? ` · ♻${wipeDays}д` : '';
      row.innerHTML = `<span>${r.official ? '⭐ ' : ''}${r.locked ? '🔒 ' : ''}${r.name}</span><span style="color:var(--fog);font-size:11px;white-space:nowrap;">${r.players}/${r.maxPlayers} · ${r.difficulty}${wipeStr}</span>`;
      row.addEventListener('click', () => {
        selectedRoom = { id: r.id, name: r.name, locked: r.locked };
        (document.getElementById('sel-server') as HTMLElement).textContent = r.name;
        (document.getElementById('lobby') as HTMLElement).style.display = 'none';
      });
      list.appendChild(row);
      if (!r.official && r.id === localStorage.getItem('p7.myroom')) {
        const del = document.createElement('button');
        del.textContent = '🗑 удалить мой сервер';
        del.style.cssText = 'background:#2a1512;border:1px solid #7d3a1e;color:#c9503e;font:inherit;font-size:12px;padding:6px 10px;cursor:pointer;pointer-events:auto;';
        del.addEventListener('click', async () => {
          await fetch('/rooms/delete', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: r.id, token: guestToken }) });
          localStorage.removeItem('p7.myroom');
          loadRooms();
        });
        list.appendChild(del);
      }
    }
    if (data.rooms.length === 0) list.innerHTML = '<div style="color:var(--fog)">пока нет серверов</div>';
  } catch {
    list.innerHTML = '<div style="color:#c9503e">не удалось загрузить список</div>';
  }
}

function initLobby(): void {
  const lobby = document.getElementById('lobby') as HTMLElement;
  document.getElementById('btn-lobby')!.addEventListener('click', () => { lobby.style.display = 'flex'; loadRooms(); });
  document.getElementById('lobby-close')!.addEventListener('click', () => { lobby.style.display = 'none'; });
  document.getElementById('lobby-refresh')!.addEventListener('click', loadRooms);
  const createBox = document.getElementById('lobby-create') as HTMLElement;
  document.getElementById('lobby-create-btn')!.addEventListener('click', () => {
    createBox.style.display = createBox.style.display === 'flex' ? 'none' : 'flex';
  });
  const bind = (rng: string, out: string, fmt: (v: number) => string) => {
    const el = document.getElementById(rng) as HTMLInputElement;
    const o = document.getElementById(out) as HTMLElement;
    const upd = () => { o.textContent = fmt(Number(el.value)); };
    el.addEventListener('input', upd); upd();
  };
  bind('cr-max', 'cr-max-v', (v) => String(v));
  bind('cr-diff', 'cr-diff-v', (v) => v >= 1.6 ? 'жёстко' : v <= 0.6 ? 'спокойно' : 'норма');
  bind('cr-res', 'cr-res-v', (v) => `×${v}`);
  bind('cr-xp', 'cr-xp-v', (v) => `×${v}`);
  bind('cr-wipe', 'cr-wipe-v', (v) => v === 1 ? '1 день' : `${v} ${v < 5 ? 'дня' : 'дней'}`);
  const wipeInput = document.getElementById('cr-wipe') as HTMLInputElement;
  document.querySelectorAll('.wipe-preset').forEach((b) => {
    b.addEventListener('click', () => {
      wipeInput.value = (b as HTMLElement).dataset.days ?? '50';
      wipeInput.dispatchEvent(new Event('input'));
    });
  });
  document.getElementById('cr-submit')!.addEventListener('click', async () => {
    const err = document.getElementById('cr-error') as HTMLElement;
    err.textContent = 'создаём…';
    try {
      const body = {
        name: (document.getElementById('cr-name') as HTMLInputElement).value,
        maxPlayers: Number((document.getElementById('cr-max') as HTMLInputElement).value),
        animalMul: Number((document.getElementById('cr-diff') as HTMLInputElement).value),
        resMul: Number((document.getElementById('cr-res') as HTMLInputElement).value),
        xpMul: Number((document.getElementById('cr-xp') as HTMLInputElement).value),
        wipeDays: Number((document.getElementById('cr-wipe') as HTMLInputElement).value),
        password: (document.getElementById('cr-pass') as HTMLInputElement).value,
        token: guestToken,
      };
      const resp = await fetch('/rooms', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const data = await resp.json() as { id?: string; error?: string };
      if (data.error) { err.textContent = data.error; return; }
      selectedRoom = { id: data.id!, name: body.name || 'Мой сервер', locked: body.password.length > 0 };
      localStorage.setItem('p7.myroom', data.id!);
      (document.getElementById('sel-server') as HTMLElement).textContent = selectedRoom.name;
      lobby.style.display = 'none';
      err.textContent = '';
    } catch {
      err.textContent = 'ошибка сети';
    }
  });
}

// ── авторизация: подписанная сервером сессия (uid) ──
let sessionToken = localStorage.getItem('p7.session') ?? '';
let myUid = localStorage.getItem('p7.uid') ?? '';
let guestToken: string | undefined = sessionToken || undefined; // передаётся как join.token

function recomputeTag(): void {
  const team = (localStorage.getItem('p7.team') ?? '').trim();
  myTag = tokenTag(team.length >= 3 ? `team:${team}` : (myUid || undefined));
}

const authOv = document.getElementById('auth') as HTMLElement;
const authErr = document.getElementById('auth-error') as HTMLElement;
let authMode: 'login' | 'reg' = 'login';

function syncAuthTexts(): void {
  const submit = document.getElementById('auth-submit');
  if (submit) submit.textContent = t(authMode === 'reg' ? 'auth.submit.reg' : 'auth.submit.login');
}

function showStart(name?: string): void {
  authOv.style.display = 'none';
  startEl.style.display = 'flex';
  if (name && !nameEl.value) nameEl.value = name;
}

async function authFetch(url: string, body: Record<string, unknown>): Promise<{ token?: string; uid?: string; name?: string | null; error?: string }> {
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return await r.json();
  } catch { return { error: 'Ошибка сети' }; }
}

function applyAuth(d: { token?: string; uid?: string; name?: string | null }): void {
  sessionToken = d.token ?? ''; myUid = d.uid ?? '';
  guestToken = sessionToken || undefined;
  localStorage.setItem('p7.session', sessionToken);
  localStorage.setItem('p7.uid', myUid);
  recomputeTag();
  showStart(d.name ?? undefined);
}

async function doGuest(): Promise<void> {
  let cid = localStorage.getItem('p7.cid');
  if (!cid) { cid = (crypto.randomUUID() as string).replace(/-/g, ''); localStorage.setItem('p7.cid', cid); }
  const d = await authFetch('/auth/guest', { cid });
  if (d.token) applyAuth(d); else authErr.textContent = d.error ?? 'Ошибка';
}

function initAuthUI(): void {
  const setMode = (m: 'login' | 'reg') => {
    authMode = m;
    document.getElementById('auth-tab-login')!.classList.toggle('sel', m === 'login');
    document.getElementById('auth-tab-reg')!.classList.toggle('sel', m === 'reg');
    (document.getElementById('auth-name') as HTMLElement).style.display = m === 'reg' ? 'block' : 'none';
    syncAuthTexts();
    authErr.textContent = '';
  };
  document.getElementById('auth-tab-login')!.addEventListener('click', () => setMode('login'));
  document.getElementById('auth-tab-reg')!.addEventListener('click', () => setMode('reg'));
  setMode('login');
  document.getElementById('auth-submit')!.addEventListener('click', async () => {
    authErr.textContent = '…';
    const email = (document.getElementById('auth-email') as HTMLInputElement).value.trim();
    const password = (document.getElementById('auth-pass') as HTMLInputElement).value;
    const name = (document.getElementById('auth-name') as HTMLInputElement).value.trim();
    const d = await authFetch(authMode === 'reg' ? '/auth/register' : '/auth/login', { email, password, name });
    if (d.token) applyAuth(d); else authErr.textContent = d.error ?? 'Ошибка';
  });
  document.getElementById('auth-guest')!.addEventListener('click', doGuest);

  // провайдеры
  fetch('/auth/config').then((r) => r.json()).then((cfg: { google?: boolean; telegram?: boolean; googleClientId?: string }) => {
    if (cfg.telegram) {
      const tg = document.getElementById('auth-tg') as HTMLElement;
      tg.style.display = 'block';
      tg.addEventListener('click', () => { authErr.textContent = 'Telegram-вход доступен из Telegram Mini App'; });
    }
    if (cfg.google && cfg.googleClientId) {
      const box = document.getElementById('auth-google') as HTMLElement;
      box.style.display = 'flex';
      const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
      s.onload = () => {
        const g = (window as unknown as { google?: { accounts: { id: { initialize: (o: unknown) => void; renderButton: (el: HTMLElement, o: unknown) => void } } } }).google;
        g?.accounts.id.initialize({
          client_id: cfg.googleClientId,
          callback: async (resp: { credential: string }) => {
            const d = await authFetch('/auth/google', { credential: resp.credential });
            if (d.token) applyAuth(d); else authErr.textContent = d.error ?? 'Ошибка Google';
          },
        });
        g?.accounts.id.renderButton(box, { theme: 'filled_black', size: 'large', text: 'continue_with' });
      };
      document.head.appendChild(s);
    }
  }).catch(() => { /* конфиг недоступен — только гость */ });
}

// ── локализация: применить + переключатель языка ──
function refreshLangButtons(): void {
  document.querySelectorAll<HTMLElement>('.lang-btn').forEach((b) => b.classList.toggle('sel', b.dataset.lang === getLang()));
}
applyI18n();
refreshLangButtons();
document.querySelectorAll<HTMLElement>('.lang-btn').forEach((b) => b.addEventListener('click', () => {
  setLang(b.dataset.lang as 'ru' | 'en');
  applyI18n();
  refreshLangButtons();
  syncAuthTexts();
}));

initAuthUI();
recomputeTag();
const landingEl = document.getElementById('landing') as HTMLElement;
document.getElementById('lnd-play')!.addEventListener('click', () => { landingEl.style.display = 'none'; initAudio(); });
// вернувшийся игрок (есть сессия) — минуем лендинг сразу в игру; новый — лендинг → вход
if (sessionToken) { landingEl.style.display = 'none'; showStart(localStorage.getItem('p7.name') ?? undefined); }
else authOv.style.display = 'flex';

initLobby();
document.getElementById('play')!.addEventListener('click', () => {
  const name = nameEl.value.trim() || `Гражданин-${Math.floor(Math.random() * 900 + 100)}`;
  localStorage.setItem('p7.name', name);
  const team = teamEl.value.trim();
  localStorage.setItem('p7.team', team);
  recomputeTag();
  let password = '';
  if (selectedRoom.locked) {
    password = prompt('Пароль сервера «' + selectedRoom.name + '»:') ?? '';
    if (!password) return;
  }
  initAudio();
  net.connect(name, guestToken ?? undefined, team || undefined, selectedRoom.id, password);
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

// дождь: детерминирован от серверного времени — у всех одинаково
const RAIN_GEO = new THREE.BufferGeometry();
RAIN_GEO.setAttribute('position', new THREE.BufferAttribute(new Float32Array(700 * 3), 3));
const rain = new THREE.Points(RAIN_GEO, new THREE.PointsMaterial({
  color: '#9db8c8', size: 0.13, transparent: true, opacity: 0.65,
}));
rain.frustumCulled = false;
rain.visible = false;
world.scene.add(rain);
const rainSeeds = new Float32Array(700 * 3);
for (let i = 0; i < 700 * 3; i++) rainSeeds[i] = Math.random();

function isRaining(serverNow: number): boolean {
  return Math.floor(serverNow / 1_800_000) % 3 === 1 && (serverNow % 1_800_000) < 360_000;
}

let lastHowl = 0;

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
      boost: performance.now() < localSprintUntil ? localSprintMul : undefined,
      dt,
    };
    if (myBoatId === null) {
      selfState = simStep(selfState, cmd, buildState.colliders());
      pending.push(cmd);
    } else {
      const bp = boatsView.viewPos(myBoatId);
      if (bp) {
        selfState = {
          ...selfState,
          x: bp.x + Math.sin(bp.yaw) * myBoatOffset,
          z: bp.z + Math.cos(bp.yaw) * myBoatOffset,
          y: WATER_LEVEL + 0.3, vy: 0, grounded: true,
        };
      }
    }
    outbox.push(cmd);
    if (pending.length > 240) pending.splice(0, pending.length - 240);

    const now = performance.now();
    if (now - lastSend >= INPUT_SEND_MS) {
      net.sendInputs(outbox);
      outbox = [];
      lastSend = now;
    }

    // удар/постановка: локальный отклик мгновенно, правда — за сервером
    // авто-оружие (автомат) стреляет по своему быстрому кулдауну, а не по общему 450мс
    const rangedStats = isRangedTool(activeTool) ? RANGED[activeTool] : null;
    const autoFire = !buildMode && !!rangedStats?.auto;
    const attackInterval = autoFire && rangedStats ? rangedStats.cooldownMs : HARVEST_COOLDOWN_MS + 50;
    if (controller.attackHeld && now - lastSwing >= attackInterval) {
      lastSwing = now;
      if (buildMode) {
        if (ghostTarget?.ok) {
          net.sendBuild(ghostTarget.kind, ghostTarget.gx, ghostTarget.gz, ghostTarget.et);
        } else {
          sfx.swing();
        }
      } else if (isRangedTool(activeTool)) {
        const rs = RANGED[activeTool];
        const gun = activeTool !== 'bow';
        if (invGet(inv, rs.ammo) > 0 && now - lastShotClientAt >= rs.cooldownMs) {
          lastShotClientAt = now;
          kick = activeTool === 'sniper' ? -0.12 : activeTool === 'rifle' ? -0.05 : gun ? -0.07 : -0.03;
          swingT = 0;
          if (activeTool === 'bow') bowRelease = 0; // спуск тетивы
          net.sendShoot();
          if (gun) sfx.bang(); else sfx.swing();
        } else {
          sfx.swing(); // сухой щелчок — боеприпасов нет
        }
      } else {
        kick = -0.055;
        swingT = 0;
        const target = pickTarget();
        const bagId = nearestBag();
        if (enemyInReach()) {
          net.sendAttack();          // жертву выбирает сервер по yaw
          sfx.swing();
        } else if (activeTool === 'spear' && nearWater() && target === null && bagId === null) {
          net.sendFish();            // рыбалка копьём у воды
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
          const structId = pickStruct();
          if (structId !== null) {
            net.sendSmash(structId);
            sfx.hitWood();
          } else {
            net.sendAttack();
            sfx.swing();
          }
        }
      }
    }
    kick *= Math.exp(-dt * 9);

    // призрак-чертёж в режиме стройки
    updateSnapGuides(dt);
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
    stepAccum += dt;
    if (movingNow && stepAccum > (inp.run ? 0.28 : 0.4)) {
      stepAccum = 0;
      if (selfState && selfState.z < SNOW_Z) crunch(!!inp.run); else sfx.step(!!inp.run);
    }
    const sprinting = performance.now() < localSprintUntil;
    const scoped = activeTool === 'sniper'; // зум оптики
    const targetFov = scoped ? 30 : sprinting && movingNow ? 90 : movingNow && inp.run ? 82 : 75;
    if (Math.abs(camera.fov - targetFov) > 0.1) {
      camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 6);
      camera.updateProjectionMatrix();
    }

    camera.position.set(selfState.x, selfState.y + EYE_HEIGHT + bob, selfState.z);
    camera.rotation.y = controller.yaw;
    camera.rotation.x = controller.pitch + kick;

    // 3-е лицо: откат камеры назад по взгляду с коллизией о рельеф
    selfRig.group.visible = thirdPerson;
    if (thirdPerson) {
      camera.getWorldDirection(_tpDir);
      let back = 4.6;
      for (let d = 0.4; d <= 4.6; d += 0.4) {
        const px = camera.position.x - _tpDir.x * d;
        const py = camera.position.y - _tpDir.y * d + 0.2;
        const pz = camera.position.z - _tpDir.z * d;
        if (py < groundAt(px, pz) + 0.35) { back = Math.max(0.6, d - 0.4); break; }
      }
      camera.position.addScaledVector(_tpDir, -back);
      camera.position.y += 0.25;
      // свой аватар: позиция/поворот/анимации
      selfRig.group.position.set(selfState.x, selfState.y, selfState.z);
      selfRig.group.rotation.y = controller.yaw;
      if (movingNow) selfPhase += dt * (inp.run ? 12 : 9);
      const selfSw = movingNow ? Math.sin(selfPhase) : 0;
      const spr = swingT < 1 && !isRangedTool(activeTool) ? swingT : -1;
      heroPose(selfRig, dt, movingNow, selfSw, spr, isRangedTool(activeTool));
    }

    // анимация оружия: замах-удар 0.28 c + покачивание при ходьбе
    if (activeTool === 'axe') axe.visible = !thirdPerson;
    swingT = Math.min(swingT + dt / 0.28, 1);
    const sw = Math.sin(swingT * Math.PI);
    axe.rotation.x = -0.25 - sw * 1.15;
    axe.position.y = -0.3 - sw * 0.1 + bob * 0.4;
    axe.position.x = 0.34 + (movingNow ? Math.sin(bobPhase * 0.5) * 0.012 : 0);
    spearMesh.position.y = -0.28 + bob * 0.4;
    spearMesh.position.z = -0.5 - sw * 0.35; // копьё колет вперёд
    // лук: натяг тетивы и стрелы, спуск на выстреле
    bowRelease = Math.min(bowRelease + dt / 0.32, 1);
    const nockZ = 0.02 + bowRelease * 0.17;
    if (bowStringGeo) {
      const p = bowStringGeo.attributes.position as THREE.BufferAttribute;
      p.setXYZ(0, BOW_TIP_TOP.x, BOW_TIP_TOP.y, BOW_TIP_TOP.z);
      p.setXYZ(1, 0.085, 0, nockZ);
      p.setXYZ(2, BOW_TIP_BOT.x, BOW_TIP_BOT.y, BOW_TIP_BOT.z);
      p.needsUpdate = true;
    }
    if (bowArrow) { bowArrow.position.set(0.085, 0, nockZ - 0.02); bowArrow.visible = bowRelease > 0.12; }
    bowMesh.position.y = -0.2 + bob * 0.3;
    // отдача винтовок/пистолета
    sniperMesh.position.set(0.26, -0.2 + bob * 0.3, -0.5 + sw * 0.1);
    sniperMesh.rotation.x = -sw * 0.07;
    rifleMesh.position.set(0.26, -0.2 + bob * 0.3, -0.5 + sw * 0.07);
    rifleMesh.rotation.x = -sw * 0.06;
    revolverMesh.position.set(0.3, -0.22 + bob * 0.3, -0.5 + sw * 0.05);
    revolverMesh.rotation.x = -sw * 0.09;
    updateAbilityBar();

    // радиация: индикатор в зоне
    const inRad = selfState != null &&
      MONUMENTS.some((m) => m.rad && Math.hypot(m.x - selfState!.x, m.z - selfState!.z) < m.r);
    const radEl = document.getElementById('rad-warn') as HTMLElement;
    radEl.style.display = inRad ? 'block' : 'none';
    if (inRad) tipOnce('rad', '☢ <b>РАДИАЦИЯ!</b> Реактор жжёт здоровье. Одежда снижает урон. Хватай лут и уходи!');

    // подсказки-кнопки по месту
    (document.getElementById('btn-drink') as HTMLElement).style.display =
      nearWater() ? 'block' : 'none';
    (document.getElementById('btn-cook') as HTMLElement).style.display =
      nearFire() && invGet(inv, 'meat') > 0 ? 'block' : 'none';
  }

  // трассеры гаснут
  for (let i = tracers.length - 1; i >= 0; i--) {
    const tr = tracers[i];
    tr.t += dt;
    (tr.line.material as THREE.LineBasicMaterial).opacity = Math.max(0, 0.9 - tr.t * 2.2);
    if (tr.t > 0.45) {
      world.scene.remove(tr.line);
      tr.line.geometry.dispose();
      (tr.line.material as THREE.Material).dispose();
      tracers.splice(i, 1);
    }
  }
  structMeshes.update(t);

  animalsView.update(dt);
  smokeField.update(serverNow, dt);
  if (selfState) {
    ambient.update(
      nightK(serverNow),
      selfState.z < SNOW_Z,
      Math.abs(selfState.x - riverCenterX(selfState.z)),
      dt * 1000,
    );
  }
  airdrops.update(serverNow, performance.now() / 1000, (id) => bagData.has(id));
  boatsView.update(dt);
  traderView.update(dt);
  if (joined) { drawMinimap(Date.now()); updateOnboard(Date.now()); }
  // дождь и вой
  const raining = isRaining(serverNow);
  rain.visible = raining && !!selfState;
  if (raining && selfState) {
    const rp = RAIN_GEO.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < 700; i++) {
      const fall = ((t * (0.7 + rainSeeds[i * 3 + 1]) * 9 + rainSeeds[i * 3] * 20) % 20);
      rp.setXYZ(i,
        selfState.x + (rainSeeds[i * 3] - 0.5) * 40,
        selfState.y + 14 - fall,
        selfState.z + (rainSeeds[i * 3 + 2] - 0.5) * 40);
    }
    rp.needsUpdate = true;
  }
  if (nightK(serverNow) > 0.5 && performance.now() - lastHowl > 35_000) {
    const wolfNear = animalsView.positions().length > 0 && selfState;
    if (wolfNear) {
      lastHowl = performance.now();
      sfx.howl();
    }
  }
  remotes.update(serverNow - INTERP_DELAY_MS, dt);
  world.update(t, dt, serverNow, selfState?.x ?? 0, selfState?.z ?? 0, raining ? 1 : 0);
  renderer.render(world.scene, camera);

  // таймер до ночи
  if (joined) {
    const nk = nightK(serverNow);
    const cyc = 10 * 60 * 1000;
    const frac = (serverNow % cyc) / cyc;
    const toNight = frac < 0.62 ? (0.62 - frac) * cyc : 0;
    const tEl = document.getElementById('night-timer') as HTMLElement;
    if (nk > 0.5) { tEl.textContent = '☾ НОЧЬ — держись у костра'; tEl.style.color = '#7fb4c9'; }
    else if (toNight > 0) { const sec = Math.ceil(toNight / 1000); tEl.textContent = `☀ до ночи ${Math.floor(sec/60)}:${String(sec%60).padStart(2,'0')}`; tEl.style.color = 'var(--fog)'; }
    else tEl.textContent = '';
  }
  infoAccum += dt;
  if (infoAccum > 0.5 && joined && selfState) {
    infoAccum = 0;
    const hintEl = document.getElementById('hint') as HTMLElement;
    if (buildMode) {
      if (ghostTarget?.reason) {
        hintEl.textContent = '✕ ' + ghostTarget.reason;
        hintEl.style.borderColor = '#c9503e';
        hintEl.style.display = 'block';
      } else if (ghostTarget?.ok) {
        hintEl.textContent = (controller.isTouch ? 'АТАКА' : 'ЛКМ') + ' — поставить';
        hintEl.style.borderColor = '#4fd8e8';
        hintEl.style.display = 'block';
      } else {
        hintEl.style.display = 'none';
      }
      // онлайн/пинг обновляем, но подсказку стройки не перетираем
      const night2 = nightK(serverNow) > 0.5;
      infoEl.innerHTML =
        `ПОЛИГОН‑MMO · онлайн: ${remotes.count + 1}<br>` +
        `пинг ${net.ping} мс · ${night2 ? '☾ ночь' : '☀ день'}`;
      return;
    }
    hintEl.style.borderColor = '#35443a';
    const bagNear = nearestBag();
    const target = pickTarget();
    const chestNear = nearestChest();
    if (chestNear !== null && bagNear === null) {
      hintEl.textContent = 'Сундук — жми E';
      hintEl.style.display = 'block';
    } else if (bagNear !== null) {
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
      `ПОЛИГОН‑MMO · онлайн: ${remotes.count + 1}<br>` +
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
      animals(): Array<{ id: number; x: number; z: number }>;
      smokes(): Array<{ x: number; y: number; z: number; puffs: number; opacity: number }>;
      giveAll(key: string, tp?: string): void;
      boatPlace(): void;
      boatEnter(): number | null;
      boatExit(): void;
      myBoat(): number | null;
      traderPos(): { x: number; z: number } | null;
      soldier(): { loaded: boolean; worldHeight?: number; scale?: number };
      vitals(): { hunger: number; thirst: number; cold: number };
      tool(t?: string): string;
      craft(r: string): void;
      eat(): void;
      drink(): void;
      wpn(id: string, rx: number, ry: number, rz: number, px?: number, py?: number, pz?: number): void;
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
  animals: () => animalsView.positions(),
  smokes: () => smokeField.debug(),
  giveAll: (key: string, tp?: string) => net.sendDev(key, tp),
  boatPlace: () => net.sendBoatPlace(),
  boatEnter: () => { const id = selfState ? boatsView.nearest(selfState.x, selfState.z, BOAT_ENTER_RANGE) : null; if (id !== null) net.sendBoatEnter(id); return id; },
  boatExit: () => net.sendBoatExit(),
  myBoat: () => myBoatId,
  traderPos: () => traderView.pos(),
  soldier: () => remotes.debugSoldier(),
  vitals: () => vitals,
  tool: (t?: string) => {
    if (t) selectTool(t as ToolId);
    return activeTool;
  },
  craft: (r: string) => net.sendCraft(r),
  eat: () => net.sendEat(),
  drink: () => net.sendDrink(),
  wpn: (id: string, rx: number, ry: number, rz: number, px = 0, py = 0, pz = 0) => tuneFpWeapon(id, rx, ry, rz, px, py, pz),
};
