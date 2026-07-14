// Составные воксельные фигуры в стиле Veloren: герой (человек) и звери.
// Части — сконвертированные .vox (пивоты уже в мешах), взаимные привязки — из
// anim-крейта Veloren (character/mod.rs, quadruped_medium/mod.rs), оси vox Z-up
// переведены в three Y-up: (x,y,z)vox → (x, z, -y)three. Фигура смотрит в -Z.
import * as THREE from 'three';
import { loadVoxGeo, VOX_MAT } from './voxmesh.js';

const HERO_S = 0.085; // юнитов на воксель (подгон по росту 1.85)
const WOLF_S = 0.055;

function part(id: string, scale: number): THREE.Group {
  const holder = new THREE.Group();
  loadVoxGeo(id, (g) => {
    const m = new THREE.Mesh(g, VOX_MAT);
    m.scale.setScalar(scale);
    m.userData.shared = true; // кэш-геометрия и общий материал — не dispose'ить
    holder.add(m);
  });
  return holder;
}

/** Пивот в точке (vox-коорд. Veloren: x-вбок, y-вперёд, z-вверх). */
function pivot(x: number, y: number, z: number, s: number): THREE.Group {
  const g = new THREE.Group();
  g.position.set(x * s, z * s, -y * s);
  return g;
}

export interface HeroRig {
  kind: 'hero';
  group: THREE.Group;
  chest: THREE.Group;
  head: THREE.Group;
  handL: THREE.Group;
  handR: THREE.Group;
  footL: THREE.Group;
  footR: THREE.Group;
  heldSlot: THREE.Group;
  hat: THREE.Group;
  back: THREE.Group;
  slots: { chest: THREE.Group; pants: THREE.Group; footL: THREE.Group; footR: THREE.Group };
  worn: { chest?: THREE.Group; pants?: THREE.Group; footL?: THREE.Group; footR?: THREE.Group; hat?: THREE.Group };
  gearStr: string;
  phase: number;
  swingT: number;
  aimT: number;
  testMode?: 'run' | 'swing' | 'aim';
}

/** Герой: голова/глаза/шапка + ватник(chest)/ремень/штаны/рюкзак + кисти + ступни. */
export function makeHeroRig(): HeroRig {
  const s = HERO_S;
  const group = new THREE.Group();

  // скелет Human Male из anim: chest на высоте 8 вокс от базы
  const chest = pivot(0, 0, 8.0, s);
  group.add(chest);

  const belt = pivot(0, 0, -2.0, s);
  belt.add(part('hero-belt', s));
  chest.add(belt);

  const pants = pivot(0, 0, -5.0, s);
  chest.add(pants);

  const back = pivot(0, -3.1, 7.25, s);
  back.add(part('hero-back', s));
  chest.add(back);

  const head = pivot(0, -2.3, 9.5, s);
  head.add(part('hero-head', s * 0.9)); // head_scale 0.9 из скелета Veloren
  head.add(part('hero-eyes', s * 0.9));
  const hat = pivot(0, 0, 4.0, s); // шапка = gear-слот, наполняется отдельно
  head.add(hat);
  chest.add(head);

  const handL = pivot(-7.0, -0.25, 0.5, s);
  handL.add(part('hero-hand', s));
  chest.add(handL);
  const handR = pivot(7.0, -0.25, 0.5, s);
  handR.add(part('hero-hand', s));
  const heldSlot = new THREE.Group();
  handR.add(heldSlot);
  chest.add(handR);

  const footL = pivot(-3.4, 0.5, 2.0, s);
  group.add(footL);
  const footR = pivot(3.4, 0.5, 2.0, s);
  group.add(footR);

  const rig: HeroRig = {
    kind: 'hero', group, chest, head, handL, handR, footL, footR, heldSlot,
    hat, back, slots: { chest, pants, footL, footR }, worn: {},
    gearStr: '\u0000', phase: Math.random() * 6, swingT: 0, aimT: 0,
  };
  setHeroGear(rig, ''); // база: рвань + сандалии
  return rig;
}

/** Одежда по gear-буквам: h ушанка, j ватник, p штаны, b сапоги. Свап части = замена холдера. */
export function setHeroGear(rig: HeroRig, g: string): void {
  if (g === rig.gearStr) return;
  rig.gearStr = g;
  const s = HERO_S;
  const put = (slot: keyof HeroRig['slots'] | 'hat', target: THREE.Group, id: string | null): void => {
    const old = rig.worn[slot];
    if (old) { target.remove(old); }
    rig.worn[slot] = undefined;
    if (id) {
      const holder = part(id, s);
      target.add(holder);
      rig.worn[slot] = holder;
    }
  };
  put('chest', rig.slots.chest, g.includes('j') ? 'hero-chest' : 'hero-chest-rugged');
  put('pants', rig.slots.pants, g.includes('p') ? 'hero-pants' : 'hero-pants-rugged');
  put('footL', rig.slots.footL, g.includes('b') ? 'hero-foot' : 'hero-sandal');
  put('footR', rig.slots.footR, g.includes('b') ? 'hero-foot' : 'hero-sandal');
  put('hat', rig.hat, g.includes('h') ? 'gear-hat' : null);
}

export interface WolfRig {
  kind: 'wolf';
  group: THREE.Group;
  torsoF: THREE.Group;
  torsoB: THREE.Group;
  head: THREE.Group;
  tail: THREE.Group;
  legs: THREE.Group[]; // fl, fr, bl, br
  phase: number;
  testMode?: 'run';
}

/** Волк: торс перед/зад + шея/голова/челюсть/уши + хвост + 4 ноги со ступнями. */
export function makeWolfRig(): WolfRig {
  const s = WOLF_S;
  const group = new THREE.Group();

  const torsoF = pivot(0, 12.0 - 12.0, 13.0, s); // центр тела
  group.add(torsoF);
  torsoF.add(part('wolf-torso-front', s));

  const torsoB = pivot(0, -12.5, 1.0, s);
  torsoB.add(part('wolf-torso-back', s));
  torsoF.add(torsoB);

  const neck = pivot(0, -4.5 + 9.0, 2.0, s);
  neck.add(part('wolf-neck', s));
  torsoF.add(neck);

  const head = pivot(0, 1.5 + 2.0, 3.0 - 1.0, s);
  head.add(part('wolf-head', s));
  const jaw = pivot(0, 5.0, -2.5, s);
  jaw.add(part('wolf-jaw', s));
  head.add(jaw);
  const ears = pivot(0, 3.0 - 2.0, 2.5 + 2.0, s);
  ears.add(part('wolf-ears', s));
  head.add(ears);
  neck.add(head);

  const tail = pivot(0, -11.0 + 2.0, 0.0, s);
  tail.add(part('wolf-tail', s));
  torsoB.add(tail);

  const legs: THREE.Group[] = [];
  const mkLeg = (side: number, front: boolean): THREE.Group => {
    const a = front ? [4.5, -6.5, -1.5] : [5.0, -6.5, -3.0];
    const leg = pivot(side * a[0], a[1], a[2], s);
    leg.add(part(front ? 'wolf-leg-f' : 'wolf-leg-b', s));
    const foot = pivot(front ? 0.5 : 0.0, front ? 0.0 : -1.0, front ? -2.0 : -1.5, s);
    foot.add(part(front ? 'wolf-foot-f' : 'wolf-foot-b', s));
    leg.add(foot);
    (front ? torsoF : torsoB).add(leg);
    legs.push(leg);
    return leg;
  };
  mkLeg(-1, true); mkLeg(1, true); mkLeg(-1, false); mkLeg(1, false);

  return { kind: 'wolf', group, torsoF, torsoB, head: neck, tail, legs, phase: Math.random() * 6 };
}

/** Тик анимаций для стенда (в игре — свои вызовы с реальными состояниями). */
export function tickRig(rig: HeroRig | WolfRig, dt: number, t: number): void {
  if (rig.kind === 'hero') {
    const moving = rig.testMode === 'run';
    if (moving) rig.phase += dt * 10;
    const sw = moving ? Math.sin(rig.phase) : 0;
    heroPose(rig, dt, moving, sw, rig.testMode === 'swing' ? (t % 0.9) / 0.9 : -1, false);
  } else {
    rig.phase += dt * 11;
    wolfPose(rig, Math.sin(rig.phase), true);
  }
}

/** Поза героя: локомоция + замах/прицел. swingPr: 0..1 прогресс замаха, -1 = нет. */
export function heroPose(rig: HeroRig, dt: number, moving: boolean, sw: number, swingPr: number, aiming: boolean): void {
  const k = Math.min(1, dt * 14);
  rig.footL.rotation.x += ((moving ? sw * 0.9 : 0) - rig.footL.rotation.x) * k;
  rig.footR.rotation.x += ((moving ? -sw * 0.9 : 0) - rig.footR.rotation.x) * k;
  rig.handL.rotation.x += ((moving ? -sw * 0.7 : 0) - rig.handL.rotation.x) * k;
  let hrTarget = moving ? sw * 0.7 : 0;
  if (aiming) hrTarget = -1.35;
  if (swingPr >= 0) {
    // замах: занос назад-вверх → резкий удар вперёд-вниз
    hrTarget = swingPr < 0.35 ? -(swingPr / 0.35) * 1.9 : -1.9 + ((swingPr - 0.35) / 0.65) * 2.6;
  }
  rig.handR.rotation.x += (hrTarget - rig.handR.rotation.x) * Math.min(1, dt * (swingPr >= 0 ? 24 : 14));
  rig.chest.position.y = 8.0 * HERO_S + (moving ? Math.abs(Math.cos(rig.phase)) * 0.05 : 0);
  rig.chest.rotation.z = moving ? sw * 0.04 : 0;
  rig.head.rotation.x = moving ? 0.06 : 0;
}

/** Поза волка: бег — ноги крест-накрест, хвост и голова в такт. */
export function wolfPose(rig: WolfRig, sw: number, moving: boolean): void {
  const amp = moving ? 0.7 : 0;
  rig.legs[0].rotation.x = sw * amp;
  rig.legs[1].rotation.x = -sw * amp;
  rig.legs[2].rotation.x = -sw * amp * 0.9;
  rig.legs[3].rotation.x = sw * amp * 0.9;
  rig.tail.rotation.x = 0.3 + sw * 0.12;
  rig.head.rotation.x = sw * 0.05;
  rig.torsoF.rotation.x = moving ? Math.abs(sw) * 0.04 : 0;
}

// ── универсальные риги четвероногих ──
interface QuadAttrs {
  tf: [number, number]; tb: [number, number];
  neck: [number, number]; head: [number, number]; jaw: [number, number];
  ears?: [number, number]; tail: [number, number];
  legF: [number, number, number]; legB: [number, number, number];
  footF: [number, number, number]; footB: [number, number, number];
}

export interface AnimalRig {
  kind: 'quad' | 'small';
  group: THREE.Group;
  headPivot: THREE.Group;
  tail: THREE.Group;
  legs: THREE.Group[];
  phase: number;
  testMode?: 'run';
}

/** Средний четвероногий (медведь/олень): скелет из anim-крейта Veloren. */
export function makeQuadRig(prefix: string, a: QuadAttrs, s: number): AnimalRig {
  const group = new THREE.Group();
  const tf = pivot(0, 0, a.tf[1], s);
  group.add(tf);
  tf.add(part(`${prefix}-torso-front`, s));
  const tb = pivot(0, a.tb[0], a.tb[1], s);
  tb.add(part(`${prefix}-torso-back`, s));
  tf.add(tb);
  const neck = pivot(0, a.neck[0], a.neck[1], s);
  neck.add(part(`${prefix}-neck`, s));
  tf.add(neck);
  const head = pivot(0, a.head[0], a.head[1], s);
  head.add(part(`${prefix}-head`, s));
  neck.add(head);
  const jaw = pivot(0, a.jaw[0], a.jaw[1], s);
  jaw.add(part(`${prefix}-jaw`, s));
  head.add(jaw);
  if (a.ears) {
    const ears = pivot(0, a.ears[0], a.ears[1], s);
    ears.add(part(`${prefix}-ears`, s));
    head.add(ears);
  }
  const tail = pivot(0, a.tail[0], a.tail[1], s);
  tail.add(part(`${prefix}-tail`, s));
  tb.add(tail);
  const legs: THREE.Group[] = [];
  const mkLeg = (side: number, front: boolean): void => {
    const la = front ? a.legF : a.legB;
    const fa = front ? a.footF : a.footB;
    const leg = pivot(side * la[0], la[1], la[2], s);
    leg.add(part(front ? `${prefix}-leg-f` : `${prefix}-leg-b`, s));
    const foot = pivot(side * fa[0], fa[1], fa[2], s);
    foot.add(part(front ? `${prefix}-foot-f` : `${prefix}-foot-b`, s));
    leg.add(foot);
    (front ? tf : tb).add(leg);
    legs.push(leg);
  };
  mkLeg(-1, true); mkLeg(1, true); mkLeg(-1, false); mkLeg(1, false);
  return { kind: 'quad', group, headPivot: neck, tail, legs, phase: Math.random() * 6 };
}

interface SmallAttrs {
  chest: [number, number]; head: [number, number]; tail: [number, number];
  feetF: [number, number, number]; feetB: [number, number, number];
}

/** Малый четвероногий (лиса/кабан): тело+голова+лапки+хвост. */
export function makeSmallRig(prefix: string, a: SmallAttrs, s: number): AnimalRig {
  const group = new THREE.Group();
  const chest = pivot(0, 0, a.chest[1], s);
  group.add(chest);
  chest.add(part(`${prefix}-chest`, s));
  const head = pivot(0, a.head[0], a.head[1], s);
  head.add(part(`${prefix}-head`, s));
  chest.add(head);
  const tail = pivot(0, a.tail[0], a.tail[1], s);
  tail.add(part(`${prefix}-tail`, s));
  chest.add(tail);
  const legs: THREE.Group[] = [];
  const mkFoot = (side: number, front: boolean): void => {
    const fa = front ? a.feetF : a.feetB;
    const foot = pivot(side * fa[0], fa[1], fa[2], s);
    foot.add(part(front ? `${prefix}-foot-f` : `${prefix}-foot-b`, s));
    chest.add(foot);
    legs.push(foot);
  };
  mkFoot(-1, true); mkFoot(1, true); mkFoot(-1, false); mkFoot(1, false);
  return { kind: 'small', group, headPivot: head, tail, legs, phase: Math.random() * 6 };
}

/** Риг зверя по игровому виду. Масштабы подогнаны под игровые размеры полигона. */
export function makeAnimalRig(kind: 'deer' | 'wolf' | 'bear' | 'boar' | 'fox' | 'rabbit' | 'raccoon'): AnimalRig | WolfRig {
  switch (kind) {
    case 'wolf': return makeWolfRig();
    case 'bear': return makeQuadRig('bear', {
      tf: [7, 14.5], tb: [-11, -0.5], neck: [0.5, 0], head: [0.5, 1.5], jaw: [3.5, -2],
      ears: [1, 4], tail: [-10, -0.5], legF: [5.5, -4.5, -3.5], legB: [6.5, -6.5, -2],
      footF: [0, 2, -5.5], footB: [0.5, 0.5, -6],
    }, 0.065);
    case 'deer': return makeQuadRig('deer', {
      tf: [11, 13.5], tb: [-9, 0.5], neck: [-2.5, 1], head: [1.5, 3.5], jaw: [3.5, 2.5],
      tail: [-8.5, 0.5], legF: [3.5, -4.5, -3.5], legB: [3, -6.5, -3.5],
      footF: [-0.5, -0.5, -2.5], footB: [-1, -0.5, -2],
    }, 0.05);
    case 'boar': return makeSmallRig('boar', {
      chest: [0, 9.5], head: [7, 0], tail: [-6, 0], feetF: [3.5, 6, -5.5], feetB: [3, -3, -2.5],
    }, 0.05);
    case 'fox': return makeSmallRig('fox', {
      chest: [0, 8], head: [4, 3], tail: [-4.5, 2], feetF: [3, 5, -5.5], feetB: [3, -3, -3],
    }, 0.035);
    case 'rabbit': return makeSmallRig('rabbit', {
      chest: [-2, 6], head: [4, 3], tail: [-4, 0], feetF: [3, 3, -3], feetB: [3.5, -2, -1],
    }, 0.03);
    case 'raccoon': return makeSmallRig('raccoon', {
      chest: [0, 5.5], head: [5, 2], tail: [-4, 1], feetF: [4, 4, 0], feetB: [4.5, -3, 0.5],
    }, 0.035);
  }
}

/** Поза зверя: бег ногами крест-накрест (совместимо с animals.ts). */
export function animalPose(rig: AnimalRig | WolfRig, sw: number, moving: boolean): void {
  if (rig.kind === 'wolf') { wolfPose(rig, sw, moving); return; }
  const amp = moving ? (rig.kind === 'small' ? 0.9 : 0.65) : 0;
  rig.legs[0].rotation.x = sw * amp;
  rig.legs[1].rotation.x = -sw * amp;
  rig.legs[2].rotation.x = -sw * amp * 0.9;
  rig.legs[3].rotation.x = sw * amp * 0.9;
  rig.tail.rotation.x = sw * 0.15;
  rig.headPivot.rotation.x = sw * 0.04;
}
