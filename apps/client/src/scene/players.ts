// Чужие игроки: анимированный скин (Soldier.glb) со скелетной анимацией,
// с фолбэком на low-poly кубик-аватар, если модель не загрузилась.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as skeletonClone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { NetPlayer } from '@p7/shared';
import { disposeObject } from './dispose.js';
import { loadWeapon, cloneWeapon } from './weapons.js';

interface SnapPoint {
  t: number;
  x: number; y: number; z: number;
  yaw: number;
  moving: boolean;
}

// ── предзагрузка анимированного персонажа (KayKit Rogue_Hooded, CC0) ──
let soldierAsset: { scene: THREE.Group; animations: THREE.AnimationClip[] } | null = null;
const soldierWaiters: Array<() => void> = [];
new GLTFLoader().load('/models/hero.glb', (g) => {
  soldierAsset = { scene: g.scene, animations: g.animations };
  for (const f of soldierWaiters) f();
  soldierWaiters.length = 0;
}, undefined, () => { /* не загрузилось — остаёмся на кубик-аватаре */ });

interface Avatar {
  kind: 'box' | 'soldier';
  group: THREE.Group;
  buffer: SnapPoint[];
  lastMoving: boolean;
  flash: number;
  shield: THREE.Mesh;
  toolChar: string;
  heldSlot: THREE.Group;
  actT: number;
  wasAct: boolean;
  ranged: boolean;
  name: string;
  color: THREE.Color;
  slotOnBone?: boolean;
  // кубик-аватар:
  legL?: THREE.Group; legR?: THREE.Group; armL?: THREE.Group; armR?: THREE.Group;
  phase: number;
  baseColor?: THREE.Color;
  torsoMat?: THREE.MeshStandardMaterial;
  pantsMat?: THREE.MeshStandardMaterial;
  hatMesh?: THREE.Mesh;
  bootL?: THREE.Mesh; bootR?: THREE.Mesh;
  gearStr: string;
  torso?: THREE.Mesh;
  head?: THREE.Mesh;
  // солдат:
  mixer?: THREE.AnimationMixer;
  actIdle?: THREE.AnimationAction | null;
  actWalk?: THREE.AnimationAction | null;
  actRun?: THREE.AnimationAction | null;
  actMelee?: THREE.AnimationAction | null;
  actShoot?: THREE.AnimationAction | null;
  curAnim?: string;
  flashMats?: THREE.MeshStandardMaterial[];
  modelScale?: number;
  handBone?: THREE.Object3D | null;
}

const _handV = new THREE.Vector3();

function makeSoldierAvatar(p: NetPlayer, shadows: boolean): Avatar {
  const root = skeletonClone(soldierAsset!.scene) as THREE.Group;
  root.updateMatrixWorld(true); // иначе setFromObject берёт неверные матрицы → гигантский масштаб
  const bbox = new THREE.Box3().setFromObject(root);
  const rawH = bbox.max.y - bbox.min.y;
  const h = rawH > 0.01 && rawH < 1e4 ? rawH : 1.85; // защита от кривого bbox
  const scale = 1.85 / h;
  root.scale.setScalar(scale);
  root.position.y = -bbox.min.y * scale;
  root.rotation.y = Math.PI; // KayKit-герой нативно смотрит в +Z, игровой yaw=0 = -Z
  const flashMats: THREE.MeshStandardMaterial[] = [];
  root.traverse((o) => {
    if (/knife|crossbow|throwable/i.test(o.name)) o.visible = false; // встроенные пропы KayKit — прячем
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      m.castShadow = shadows;
      m.frustumCulled = false;
      const mat = m.material as THREE.MeshStandardMaterial;
      if (mat && 'emissive' in mat) flashMats.push(mat);
    }
  });
  const group = new THREE.Group();
  group.add(root);

  const mixer = new THREE.AnimationMixer(root);
  // точное имя приоритетнее подстроки (иначе 'idle' ловит '2H_Melee_Idle' и т.п.)
  const clip = (exact: string, sub: string) =>
    soldierAsset!.animations.find((c) => c.name === exact)
    ?? soldierAsset!.animations.find((c) => c.name.toLowerCase().includes(sub))
    ?? null;
  const cIdle = clip('Idle', 'idle'), cWalk = clip('Walking_A', 'walk'), cRun = clip('Running_A', 'run');
  const cMelee = clip('1H_Melee_Attack_Chop', 'melee_attack');
  const cShoot = clip('2H_Ranged_Shoot', 'ranged_shoot');
  const actIdle = cIdle ? mixer.clipAction(cIdle) : null;
  const actWalk = cWalk ? mixer.clipAction(cWalk) : null;
  const actRun = cRun ? mixer.clipAction(cRun) : null;
  const mkOnce = (c: THREE.AnimationClip | null, speed: number) => {
    if (!c) return null;
    const a = mixer.clipAction(c);
    a.setLoop(THREE.LoopOnce, 1);
    a.timeScale = speed;
    return a;
  };
  const actMelee = mkOnce(cMelee, 1.7);
  const actShoot = mkOnce(cShoot, 1.5);
  if (actIdle) { actIdle.play(); actIdle.setEffectiveWeight(1); }

  // оружие: у KayKit-рига есть спец-кость handslot.r — цепляем слот прямо к ней
  let hand: THREE.Object3D | null = null;
  // NB: GLTFLoader вырезает точки из имён узлов: 'hand.r' → 'handr'
  root.traverse((o) => { if (!hand && /^hand\.?r$|righthand$/i.test(o.name)) hand = o; });
  const heldSlot = new THREE.Group();
  let slotOnBone = false;
  if (hand) {
    (hand as THREE.Object3D).add(heldSlot);
    heldSlot.scale.setScalar(1 / scale); // компенсация масштаба root, чтобы cfg.len оставался в метрах
    slotOnBone = true;
  } else {
    heldSlot.position.set(0.24, 1.2, -0.12);
    group.add(heldSlot);
  }

  group.add(makeNameSprite(p.name));
  const shield = new THREE.Mesh(
    new THREE.SphereGeometry(1.0, 12, 10),
    new THREE.MeshBasicMaterial({ color: '#5fc9e8', transparent: true, opacity: 0.14, depthWrite: false }));
  shield.position.y = 1.0; shield.visible = false;
  group.add(shield);

  const av: Avatar = {
    kind: 'soldier', group, buffer: [], lastMoving: false, flash: 0, shield,
    toolChar: '', heldSlot, actT: 0, wasAct: false, ranged: false, phase: 0,
    name: p.name, color: new THREE.Color(p.color), gearStr: '',
    mixer, actIdle, actWalk, actRun, actMelee, actShoot, curAnim: 'idle',
    flashMats, modelScale: scale, handBone: hand, slotOnBone,
  };
  // после one-shot атаки вернуть локомоцию
  mixer.addEventListener('finished', (e) => {
    if (e.action !== actMelee && e.action !== actShoot) return;
    const loco = av.curAnim === 'run' ? av.actRun : av.actIdle;
    loco?.reset(); loco?.setEffectiveWeight(1); loco?.fadeIn(0.12); loco?.play();
  });
  return av;
}

/** Один проигрыш атаки на герое (замах/выстрел), локомоция приглушается и вернётся по finished. */
function playHeroAttack(av: Avatar): void {
  const atk = av.ranged ? av.actShoot : av.actMelee;
  if (!atk) return;
  const loco = av.curAnim === 'run' ? av.actRun : av.actIdle;
  loco?.fadeOut(0.08);
  atk.reset();
  atk.setEffectiveWeight(1);
  atk.fadeIn(0.05);
  atk.play();
}

// char → id модели + длина(м)/поворот для крепления в кисти (mount уже повёрнут на x=π/2)
const HELD_GLB: Record<string, { id: string; len: number; rot: [number, number, number] }> = {
  a: { id: 'axe',      len: 0.55, rot: [-Math.PI / 2, 0, 0] },
  s: { id: 'spear',    len: 0.95, rot: [0, 0, 0] },
  w: { id: 'bow',      len: 0.62, rot: [-Math.PI / 2, Math.PI / 2, 0] },
  r: { id: 'revolver', len: 0.28, rot: [-Math.PI / 2, Math.PI / 2, 0] },
  n: { id: 'sniper',   len: 0.85, rot: [-Math.PI / 2, Math.PI / 2, 0] },
  k: { id: 'rifle',    len: 0.72, rot: [-Math.PI / 2, Math.PI / 2, 0] },
};

// посадка в кисти KayKit-героя (кость handr): рукоять вдоль Y слота, остриё/ствол вперёд
const HERO_GRIP: Record<string, { rot: [number, number, number]; pos: [number, number, number] }> = {
  a: { rot: [0, Math.PI / 2, 0], pos: [0, -0.12, 0] },
  s: { rot: [0, Math.PI / 2, Math.PI], pos: [0, 0.1, 0] },
  w: { rot: [0, Math.PI / 2, 0], pos: [0, 0, 0] },
  r: { rot: [0, Math.PI / 2, 0], pos: [0, 0, 0] },
  n: { rot: [0, Math.PI / 2, 0], pos: [0, 0, -0.1] },
  k: { rot: [0, Math.PI / 2, 0], pos: [0, 0, -0.08] },
};

/** Маленькая модель оружия в руке (для вида на других игроков). Процедурный фолбэк + GLB-замена. */
function makeHeldTool(char: string, heroGrip = false): THREE.Group {
  const g = new THREE.Group();
  const cfg = HELD_GLB[char];
  if (cfg) {
    loadWeapon(cfg.id, (a) => {
      for (const c of [...g.children]) { g.remove(c); disposeObject(c); }
      const m = cloneWeapon(a);
      m.scale.setScalar(cfg.len);
      const grip = heroGrip ? HERO_GRIP[char] : undefined;
      // временный хук подбора посадки (hero-test): window.__toolRot/__toolPos
      const ov = (window as unknown as { __toolRot?: [number, number, number]; __toolPos?: [number, number, number] });
      const rot = ov.__toolRot ?? grip?.rot ?? cfg.rot;
      m.rotation.set(rot[0], rot[1], rot[2]);
      const pos = ov.__toolPos ?? grip?.pos;
      if (pos) m.position.set(pos[0], pos[1], pos[2]);
      g.add(m);
    });
  }
  const steel = new THREE.MeshStandardMaterial({ color: '#42474a', flatShading: true, metalness: 0.6 });
  const wood = new THREE.MeshStandardMaterial({ color: '#6d5233', flatShading: true });
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, rz = 0) => {
    const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.z = rz; g.add(m);
  };
  if (char === 'a') { // топор
    add(new THREE.BoxGeometry(0.04, 0.5, 0.04), wood, 0, -0.1, 0);
    add(new THREE.BoxGeometry(0.06, 0.14, 0.2), steel, 0, 0.12, -0.02);
  } else if (char === 's') { // копьё
    add(new THREE.BoxGeometry(0.035, 0.9, 0.035), wood, 0, -0.05, 0);
    add(new THREE.ConeGeometry(0.05, 0.16, 4), steel, 0, 0.42, 0);
  } else if (char === 'w') { // лук (изогнутая дуга + тетива)
    const bow = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.018, 5, 10, Math.PI * 1.15), wood);
    bow.rotation.z = Math.PI * 0.93; g.add(bow);
    const strGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0.27, 0), new THREE.Vector3(0, -0.27, 0)]);
    g.add(new THREE.Line(strGeo, new THREE.LineBasicMaterial({ color: '#efe7d2' })));
  } else if (char === 'r') { // револьвер
    add(new THREE.BoxGeometry(0.05, 0.06, 0.26), steel, 0, 0.02, -0.08);
    add(new THREE.BoxGeometry(0.05, 0.14, 0.07), wood, 0, -0.07, 0.04);
  } else if (char === 'n') { // снайперка
    const black = new THREE.MeshStandardMaterial({ color: '#16181a', flatShading: true });
    add(new THREE.BoxGeometry(0.05, 0.09, 0.28), wood, 0, -0.02, 0.18);   // приклад
    add(new THREE.BoxGeometry(0.05, 0.08, 0.34), black, 0, 0.0, -0.06);   // ресивер
    add(new THREE.BoxGeometry(0.026, 0.05, 0.4), steel, 0, 0.02, -0.32);  // ствол
    add(new THREE.BoxGeometry(0.05, 0.05, 0.22), black, 0, 0.09, -0.04);  // оптика
  } else if (char === 'k') { // автомат (АК)
    const black = new THREE.MeshStandardMaterial({ color: '#1c1e20', flatShading: true });
    add(new THREE.BoxGeometry(0.06, 0.1, 0.28), black, 0, 0, -0.04);      // ресивер
    add(new THREE.BoxGeometry(0.05, 0.08, 0.26), wood, 0, 0, 0.2);        // приклад
    add(new THREE.BoxGeometry(0.05, 0.06, 0.14), wood, 0, -0.01, -0.2);   // цевьё
    add(new THREE.BoxGeometry(0.026, 0.045, 0.34), steel, 0, 0.02, -0.34); // ствол
    const mag = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.15, 0.06), steel); mag.position.set(0, -0.11, -0.05); mag.rotation.x = -0.35; g.add(mag);
  }
  g.position.set(0, -0.62, 0.05); // в кисти
  g.rotation.x = Math.PI / 2;     // ствол/лезвие вперёд
  return g;
}

/** Очистка солдат-аватара БЕЗ dispose общей модели (геометрия/материалы клонов общие). */
function disposeSoldierExtras(av: Avatar): void {
  av.group.traverse((o) => {
    const sp = o as THREE.Sprite;
    if (sp.isSprite) { const m = sp.material; m.map?.dispose(); m.dispose(); }
  });
  av.shield.geometry.dispose();
  (av.shield.material as THREE.Material).dispose();
  for (const c of [...av.heldSlot.children]) disposeObject(c);
}

function makeNameSprite(name: string): THREE.Sprite {
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 64;
  const ctx = cv.getContext('2d')!;
  ctx.font = '700 30px ui-monospace, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,0.9)';
  ctx.shadowBlur = 6;
  ctx.fillStyle = '#e8e4d8';
  ctx.fillText(name.slice(0, 16), 128, 34);
  const tex = new THREE.CanvasTexture(cv);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true }));
  sp.scale.set(1.9, 0.48, 1);
  sp.position.y = 2.05;
  return sp;
}

function makeAvatar(p: NetPlayer, shadows: boolean): Avatar {
  const color = new THREE.Color(p.color);
  const colorDark = color.clone().multiplyScalar(0.7);
  const bodyMat = new THREE.MeshStandardMaterial({ color, flatShading: true });
  const limbMat = new THREE.MeshStandardMaterial({ color: colorDark, flatShading: true });
  const pantsMat = new THREE.MeshStandardMaterial({ color: '#3a3f3a', flatShading: true });
  const skinMat = new THREE.MeshStandardMaterial({ color: '#d9b48f', flatShading: true });

  const box = (w: number, h: number, d: number, mat: THREE.Material, x = 0, y = 0, z = 0) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = shadows;
    return m;
  };

  const darkMat = new THREE.MeshStandardMaterial({ color: '#1a1c1a', flatShading: true });

  const group = new THREE.Group();
  const torso = box(0.46, 0.56, 0.26, bodyMat, 0, 1.08);   // корпус
  group.add(torso);
  const belt = box(0.5, 0.09, 0.3, darkMat, 0, 0.82);       // ремень
  group.add(belt);
  const shoulders = box(0.6, 0.16, 0.3, bodyMat, 0, 1.34);  // плечи
  group.add(shoulders);
  // рюкзак за спиной
  const pack = box(0.34, 0.4, 0.16, new THREE.MeshStandardMaterial({ color: '#4a4033', flatShading: true }), 0, 1.12, 0.2);
  group.add(pack);
  const headMesh = box(0.3, 0.32, 0.3, skinMat, 0, 1.55);   // голова
  group.add(headMesh);
  // лицо: глаза
  group.add(box(0.05, 0.05, 0.02, darkMat, -0.07, 1.58, -0.16));
  group.add(box(0.05, 0.05, 0.02, darkMat, 0.07, 1.58, -0.16));
  const hatMesh = box(0.36, 0.16, 0.36,
    new THREE.MeshStandardMaterial({ color: '#6b4f35', flatShading: true }), 0, 1.75);
  hatMesh.visible = false;                                   // ушанка — когда надета
  group.add(hatMesh);
  const bootMat = new THREE.MeshStandardMaterial({ color: '#3a2e20', flatShading: true });
  const bootL = box(0.17, 0.14, 0.22, bootMat, -0.13, 0.07, 0.02);
  const bootR = box(0.17, 0.14, 0.22, bootMat, 0.13, 0.07, 0.02);
  bootL.visible = false;
  bootR.visible = false;
  group.add(bootL, bootR);

  const mkLimb = (x: number, y: number, h: number, mat: THREE.Material, hand: boolean) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, y, 0);
    pivot.add(box(0.14, h, 0.14, mat, 0, -h / 2));
    if (hand) pivot.add(box(0.13, 0.13, 0.13, skinMat, 0, -h - 0.02)); // кисть
    group.add(pivot);
    return pivot;
  };
  const legL = mkLimb(-0.13, 0.8, 0.8, pantsMat, false);
  const legR = mkLimb(0.13, 0.8, 0.8, pantsMat, false);
  const armL = mkLimb(-0.3, 1.34, 0.62, limbMat, true);
  const armR = mkLimb(0.3, 1.34, 0.62, limbMat, true);
  // слот оружия в правой кисти
  const heldSlot = new THREE.Group();
  armR.add(heldSlot);

  group.add(makeNameSprite(p.name));
  // аура защиты новичка
  const shield = new THREE.Mesh(
    new THREE.SphereGeometry(1.0, 12, 10),
    new THREE.MeshBasicMaterial({ color: '#5fc9e8', transparent: true, opacity: 0.14, depthWrite: false }));
  shield.position.y = 1.0;
  shield.visible = false;
  group.add(shield);
  return {
    kind: 'box', group, legL, legR, armL, armR, phase: 0, buffer: [], lastMoving: false,
    baseColor: color, torsoMat: bodyMat, pantsMat, hatMesh, bootL, bootR, gearStr: '',
    torso, head: headMesh, flash: 0, shield,
    toolChar: '', heldSlot, actT: 0, wasAct: false, ranged: false,
    name: p.name, color,
  };
}

export class RemotePlayers {
  private avatars = new Map<string, Avatar>();

  constructor(private scene: THREE.Scene, private shadows: boolean) {
    if (!soldierAsset) soldierWaiters.push(() => this.upgradeAll());
  }

  get count(): number { return this.avatars.size; }

  /** Дебаг: рост + список костей рук (для крепления оружия). */
  debugSoldier(): { loaded: boolean; worldHeight?: number; scale?: number; handBones?: string[] } {
    if (!soldierAsset) return { loaded: false };
    const handBones: string[] = [];
    soldierAsset.scene.traverse((o) => { if (/hand|arm|wrist|weapon/i.test(o.name)) handBones.push(o.name); });
    const av = makeSoldierAvatar({ id: 'probe', name: '', color: 0xffffff, x: 0, y: 0, z: 0, yaw: 0, vy: 0, grounded: true, moving: false } as NetPlayer, false);
    av.group.updateMatrixWorld(true);
    const bb = new THREE.Box3().setFromObject(av.group);
    const worldHeight = Math.round((bb.max.y - bb.min.y) * 100) / 100;
    disposeSoldierExtras(av);
    return { loaded: true, worldHeight, scale: Math.round((av.modelScale ?? 0) * 1000) / 1000, handBones };
  }

  /** Позиции чужих аватаров (для e2e-проверок). */
  positions(): Array<{ id: string; x: number; y: number; z: number }> {
    return Array.from(this.avatars.entries()).map(([id, av]) => ({
      id, x: av.group.position.x, y: av.group.position.y, z: av.group.position.z,
    }));
  }

  /** Когда модель догрузилась — пересобрать кубик-аватаров в солдат. */
  private upgradeAll(): void {
    for (const [id, old] of [...this.avatars]) {
      if (old.kind !== 'box') continue;
      const buf = old.buffer;
      this.scene.remove(old.group);
      disposeObject(old.group);
      const av = makeSoldierAvatar({ id, name: old.name, color: old.color.getHex(), x: 0, y: 0, z: 0, yaw: 0, vy: 0, grounded: true, moving: old.lastMoving } as NetPlayer, this.shadows);
      av.buffer = buf;
      av.group.position.copy(old.group.position);
      av.group.rotation.y = old.group.rotation.y;
      this.avatars.set(id, av);
      this.scene.add(av.group);
    }
  }

  add(p: NetPlayer): void {
    if (this.avatars.has(p.id)) return;
    const av = soldierAsset ? makeSoldierAvatar(p, this.shadows) : makeAvatar(p, this.shadows);
    av.group.position.set(p.x, p.y, p.z);
    this.avatars.set(p.id, av);
    this.scene.add(av.group);
  }

  remove(id: string): void {
    const av = this.avatars.get(id);
    if (!av) return;
    this.scene.remove(av.group);
    if (av.kind === 'soldier') { av.mixer?.stopAllAction(); disposeSoldierExtras(av); }
    else disposeObject(av.group);
    this.avatars.delete(id);
  }

  onSnap(time: number, players: NetPlayer[], selfId: string): void {
    for (const p of players) {
      if (p.id === selfId) continue;
      let av = this.avatars.get(p.id);
      if (!av) { this.add(p); av = this.avatars.get(p.id)!; }
      av.buffer.push({ t: time, x: p.x, y: p.y, z: p.z, yaw: p.yaw, moving: p.moving });
      av.shield.visible = !!p.prot;
      // оружие в руке
      const tc = p.t ?? 'a';
      if (tc !== av.toolChar) {
        av.toolChar = tc;
        av.ranged = tc === 'w' || tc === 'r' || tc === 'n' || tc === 'k';
        for (const c of [...av.heldSlot.children]) { av.heldSlot.remove(c); disposeObject(c); }
        const tool = makeHeldTool(tc, av.kind === 'soldier' && av.slotOnBone);
        if (av.kind === 'soldier') { tool.position.set(0, 0, 0); tool.rotation.set(0, 0, 0); } // посадка задана HERO_GRIP внутри
        av.heldSlot.add(tool);
      }
      // импульс действия — запускаем анимацию замаха/выстрела
      if (p.act && !av.wasAct) {
        av.actT = av.ranged ? 0.22 : 0.32;
        if (av.kind === 'soldier') playHeroAttack(av);
      }
      av.wasAct = !!p.act;
      const g = p.g ?? '';
      if (av.kind === 'box' && g !== av.gearStr) {
        av.gearStr = g;
        av.hatMesh!.visible = g.includes('h');
        av.bootL!.visible = g.includes('b');
        av.bootR!.visible = g.includes('b');
        av.torsoMat!.color.set(g.includes('j') ? '#4a5240' : `#${av.baseColor!.getHexString()}`);
        av.pantsMat!.color.set(g.includes('p') ? '#5b4a33' : '#3a3f3a');
      }
      if (av.buffer.length > 40) av.buffer.splice(0, av.buffer.length - 40);
    }
  }

  /** Вспышка урона + флинч на конкретном игроке. */
  wound(id: string, head: boolean): void {
    const av = this.avatars.get(id);
    if (!av) return;
    av.flash = head ? 0.5 : 0.32;
    av.group.position.y -= 0.04; // микро-присед от удара
  }

  /** renderTime — серверное время минус задержка интерполяции. */
  update(renderTime: number, dt: number): void {
    for (const av of this.avatars.values()) {
      const buf = av.buffer;
      if (buf.length === 0) { if (av.mixer) av.mixer.update(dt); continue; }

      let a = buf[0], b = buf[buf.length - 1];
      for (let i = buf.length - 1; i >= 0; i--) {
        if (buf[i].t <= renderTime) { a = buf[i]; b = buf[Math.min(i + 1, buf.length - 1)]; break; }
      }
      const span = b.t - a.t;
      const k = span > 0 ? Math.min(1, Math.max(0, (renderTime - a.t) / span)) : 1;
      if (Math.hypot(b.x - a.x, b.z - a.z) > 8) {
        av.group.position.set(b.x, b.y, b.z); // респавн/телепорт — без скольжения
      } else {
        av.group.position.set(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, a.z + (b.z - a.z) * k);
      }
      let dy = b.yaw - a.yaw;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      av.group.rotation.y = a.yaw + dy * k;
      av.lastMoving = b.moving;

      if (av.kind === 'soldier') {
        av.mixer!.update(dt);
        // слот на кости handslot.r едет с анимацией сам; фолбэк — фикс-позиция перед корпусом
        if (!av.slotOnBone) av.heldSlot.position.set(0.16, 1.12, -0.34);
        const want = av.lastMoving ? 'run' : 'idle';
        if (want !== av.curAnim) {
          av.curAnim = want;
          const to = want === 'run' ? av.actRun : av.actIdle;
          const from = want === 'run' ? av.actIdle : av.actRun;
          if (to) { to.enabled = true; to.setEffectiveWeight(1); to.reset(); to.fadeIn(0.2); to.play(); }
          if (from) from.fadeOut(0.2);
        }
        if (av.flash! > 0) {
          av.flash = Math.max(0, av.flash - dt);
          const kf = av.flash > 0.25 ? 1 : av.flash / 0.25;
          for (const m of av.flashMats!) m.emissive.setRGB(kf, 0, 0);
        }
      } else {
        if (av.lastMoving) av.phase += dt * 9;
        const swing = av.lastMoving ? Math.sin(av.phase) * 0.6 : 0;
        const target = av.lastMoving ? swing : 0;
        av.legL!.rotation.x += (target - av.legL!.rotation.x) * Math.min(1, dt * 14);
        av.legR!.rotation.x += (-target - av.legR!.rotation.x) * Math.min(1, dt * 14);
        av.armL!.rotation.x += (-target * 0.7 - av.armL!.rotation.x) * Math.min(1, dt * 14);
        if (av.actT > 0) av.actT = Math.max(0, av.actT - dt);
        let armRTarget: number;
        if (av.ranged) {
          armRTarget = -1.15;
          if (av.actT > 0) armRTarget += Math.sin((1 - av.actT / 0.22) * Math.PI) * 0.4;
        } else if (av.actT > 0) {
          const pr = 1 - av.actT / 0.32;
          armRTarget = pr < 0.35 ? -(pr / 0.35) * 1.5 : -1.5 + ((pr - 0.35) / 0.65) * 2.1;
        } else {
          armRTarget = target * 0.7;
        }
        av.armR!.rotation.x += (armRTarget - av.armR!.rotation.x) * Math.min(1, dt * (av.actT > 0 ? 22 : 14));
        if (av.flash > 0) {
          av.flash = Math.max(0, av.flash - dt);
          const kf = av.flash > 0.25 ? 1 : av.flash / 0.25;
          (av.torso!.material as THREE.MeshStandardMaterial).emissive.setRGB(kf, 0, 0);
          (av.head!.material as THREE.MeshStandardMaterial).emissive.setRGB(kf * 0.6, 0, 0);
        }
      }
      if (av.shield.visible) av.shield.scale.setScalar(1 + Math.sin(renderTime * 0.004) * 0.05);
      while (buf.length > 2 && buf[1].t < renderTime - 1000) buf.shift();
    }
  }
}
