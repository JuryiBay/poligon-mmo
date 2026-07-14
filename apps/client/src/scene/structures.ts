// Отрисовка построек и призрака-чертежа. Геометрия одна и та же —
// призрак просто получает полупрозрачный материал.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { disposeObject } from './dispose.js';
import { CELL, WALL_H, DOOR_HALF, type Structure, type StructKind, type EdgeType } from '@p7/shared';

// GLB-модель кострища (CC0). База выравнивается на y=0, ширина ~1.4м. Клоны делят
// геометрию (userData.shared → dispose не трогает). Пламя/свет добавляются отдельно.
let campfireProto: THREE.Group | null = null;
const campfireWaiters: Array<(g: THREE.Group) => void> = [];
new GLTFLoader().load('/models/campfire.glb', (gl) => {
  const model = gl.scene;
  const bb0 = new THREE.Box3().setFromObject(model);
  const size = new THREE.Vector3(); bb0.getSize(size);
  const s = 1.4 / (Math.max(size.x, size.z) || 1);
  model.scale.setScalar(s);
  model.updateMatrixWorld(true);
  const bb = new THREE.Box3().setFromObject(model);
  model.position.y = -bb.min.y;
  model.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = false; m.frustumCulled = false; m.userData.shared = true; } });
  campfireProto = model;
  for (const w of campfireWaiters) w(model.clone(true) as THREE.Group);
  campfireWaiters.length = 0;
});
function onCampfireReady(cb: (g: THREE.Group) => void): void {
  if (campfireProto) { cb(campfireProto.clone(true) as THREE.Group); return; }
  campfireWaiters.push(cb);
}

const woodMat = new THREE.MeshStandardMaterial({ color: '#8a6a42', flatShading: true, roughness: 0.9 });
const woodDarkMat = new THREE.MeshStandardMaterial({ color: '#6d5233', flatShading: true, roughness: 0.9 });

export const ghostOkMat = new THREE.MeshBasicMaterial({
  color: '#4fd8e8', transparent: true, opacity: 0.35, depthWrite: false,
});
export const ghostBadMat = new THREE.MeshBasicMaterial({
  color: '#e84f4f', transparent: true, opacity: 0.35, depthWrite: false,
});

function box(w: number, h: number, d: number, mat: THREE.Material, x = 0, y = 0, z = 0, shadows = false): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = shadows;
  m.receiveShadow = shadows;
  return m;
}

const stoneMat = new THREE.MeshStandardMaterial({ color: '#77837a', flatShading: true });

/** Костёр игрока; live=true добавляет пламя и свет (у призрака их нет). */
function makeCampfire(mat: THREE.Material | null, live: boolean): THREE.Group {
  const g = new THREE.Group();
  const sm = mat ?? stoneMat;
  const lm = mat ?? woodDarkMat;
  // процедурная база (камни+брёвна) — фолбэк и ghost-превью; для реального костра
  // (mat===null) заменяется GLB-моделью, когда та загрузится.
  const rig = new THREE.Group();
  rig.name = 'proceduralRig';
  for (let i = 0; i < 7; i++) {
    const st = new THREE.Mesh(new THREE.IcosahedronGeometry(0.2, 0), sm);
    const a = (i / 7) * Math.PI * 2;
    st.position.set(Math.cos(a) * 0.65, 0.1, Math.sin(a) * 0.65);
    rig.add(st);
  }
  for (let i = 0; i < 3; i++) {
    const log = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.95, 5), lm);
    log.rotation.z = Math.PI / 2.4;
    log.rotation.y = (i / 3) * Math.PI * 2;
    log.position.y = 0.2;
    rig.add(log);
  }
  g.add(rig);
  if (mat === null) {
    onCampfireReady((model) => {
      const old = g.getObjectByName('proceduralRig');
      if (old) { g.remove(old); disposeObject(old); }
      g.add(model);
    });
  }
  if (live) {
    const outer = new THREE.Mesh(
      new THREE.ConeGeometry(0.36, 1.0, 6),
      new THREE.MeshBasicMaterial({ color: '#ff7a26', transparent: true, opacity: 0.85 }));
    outer.position.y = 0.65;
    outer.name = 'flameOuter';
    g.add(outer);
    const inner = new THREE.Mesh(
      new THREE.ConeGeometry(0.19, 0.6, 6),
      new THREE.MeshBasicMaterial({ color: '#ffd66b' }));
    inner.position.y = 0.55;
    inner.name = 'flameInner';
    g.add(inner);
    const light = new THREE.PointLight('#ff9a3d', 22, 16, 2);
    light.position.y = 0.9;
    light.name = 'fireLight';
    g.add(light);
  }
  return g;
}

/** Меш детали. y детали — основание; группа ставится в мировую позицию сама. */
export function buildStructureMesh(
  kind: StructKind, gx: number, gz: number, et: EdgeType | null, y: number,
  mat: THREE.Material | null, shadows: boolean, open = false,
): THREE.Group {
  const g = new THREE.Group();
  const m1 = mat ?? woodDarkMat;
  const m2 = mat ?? woodMat;

  if (kind === 'door') {
    // дверное полотно в проёме; открытая — распахнута внутрь
    const panel = box(DOOR_HALF * 2 - 0.06, 1.95, 0.09, m1, 0, 0, 0, shadows);
    panel.position.set(DOOR_HALF - 0.03, 1.95 / 2, 0);
    const hinge = new THREE.Group();
    hinge.add(panel);
    hinge.position.x = -(DOOR_HALF - 0.03);
    hinge.rotation.y = open ? -1.75 : 0;
    g.add(hinge);
    if (et === 'h') {
      g.position.set(gx * CELL, y, gz * CELL - 1);
    } else {
      g.rotation.y = Math.PI / 2;
      g.position.set(gx * CELL - 1, y, gz * CELL);
    }
    return g;
  }
  if (kind === 'cupboard') {
    // «Опорный пункт»: железный шкаф со звездой
    const steel = mat ?? new THREE.MeshStandardMaterial({ color: '#4d5a52', flatShading: true, metalness: 0.4 });
    g.add(box(0.8, 1.5, 0.5, steel, 0, 0.75, 0, shadows));
    g.add(box(0.86, 0.08, 0.56, m1, 0, 1.54, 0, shadows));
    const star = new THREE.Mesh(
      new THREE.CircleGeometry(0.14, 5),
      mat ?? new THREE.MeshStandardMaterial({ color: '#e0622d', flatShading: true }));
    star.position.set(0, 1.05, 0.26);
    g.add(star);
    g.position.set(gx * CELL, y, gz * CELL);
    return g;
  }
  if (kind === 'workbench') {
    const steel = mat ?? new THREE.MeshStandardMaterial({ color: '#8a8f88', flatShading: true, metalness: 0.4 });
    g.add(box(1.1, 0.1, 0.7, m2, 0, 0.85, 0, shadows));   // столешница
    g.add(box(0.1, 0.85, 0.1, m1, -0.45, 0.42, -0.25, shadows));
    g.add(box(0.1, 0.85, 0.1, m1, 0.45, 0.42, -0.25, shadows));
    g.add(box(0.1, 0.85, 0.1, m1, -0.45, 0.42, 0.25, shadows));
    g.add(box(0.1, 0.85, 0.1, m1, 0.45, 0.42, 0.25, shadows));
    g.add(box(0.25, 0.18, 0.2, steel, 0.3, 0.99, 0, shadows)); // тиски
    g.position.set(gx * CELL, y, gz * CELL);
    return g;
  }
  if (kind === 'ramp') {
    // наклонный настил: от земли на кромку крыши
    const slopeLen = Math.sqrt(2 * 2 + (WALL_H + 0.16) * (WALL_H + 0.16));
    const deck = box(1.9, 0.12, slopeLen, m2, 0, 0, 0, shadows);
    deck.rotation.x = Math.atan2(WALL_H + 0.16, 2);
    deck.position.set(0, (WALL_H + 0.16) / 2, -1);
    g.add(deck);
    if (et === 'h') {
      g.position.set(gx * CELL, y, gz * CELL - 1);
    } else {
      g.rotation.y = Math.PI / 2;
      g.position.set(gx * CELL - 1, y, gz * CELL);
    }
    return g;
  }
  if (kind === 'chest') {
    const body = box(1.0, 0.6, 0.7, m1, 0, 0.3, 0, shadows);
    g.add(body);
    const lid = box(1.04, 0.14, 0.74, m2, 0, 0.64, 0, shadows);
    g.add(lid);
    const lock = box(0.12, 0.16, 0.06, mat ?? new THREE.MeshStandardMaterial({ color: '#8a8f88', flatShading: true, metalness: 0.5 }), 0, 0.5, 0.37, shadows);
    g.add(lock);
    g.position.set(gx * CELL, y, gz * CELL);
    return g;
  }
  if (kind === 'sleepbag') {
    const cloth = mat ?? new THREE.MeshStandardMaterial({ color: '#7a3b35', flatShading: true, roughness: 1 });
    const pad = box(0.8, 0.12, 1.7, cloth, 0, 0.06, 0, shadows);
    g.add(pad);
    const pillow = box(0.6, 0.16, 0.4, mat ?? new THREE.MeshStandardMaterial({ color: '#9a5b50', flatShading: true }), 0, 0.16, -0.55, shadows);
    g.add(pillow);
    g.position.set(gx * CELL, y, gz * CELL);
    return g;
  }
  if (kind === 'campfire') {
    const fire = makeCampfire(mat, mat === null);
    fire.position.set(gx * CELL, y, gz * CELL);
    return fire;
  }
  if (kind === 'foundation') {
    // дощатый настил: 4 бруса с чередованием тона (вид Veloren)
    for (let i = 0; i < 4; i++) {
      g.add(box(CELL / 4 - 0.03, 0.3, CELL, i % 2 ? m2 : m1, -CELL / 2 + CELL / 8 + (i * CELL) / 4, -0.15, 0, shadows));
    }
    g.position.set(gx * CELL, y, gz * CELL);
    return g;
  }
  if (kind === 'ceiling') {
    for (let i = 0; i < 4; i++) {
      g.add(box(CELL / 4 - 0.03, 0.16, CELL, i % 2 ? m2 : m1, -CELL / 2 + CELL / 8 + (i * CELL) / 4, 0.08, 0, shadows));
    }
    g.position.set(gx * CELL, y, gz * CELL);
    return g;
  }
  // стена или проём: строим вдоль X, затем поворачиваем для 'v'
  if (kind === 'window') {
    // сруб с оконным проёмом по центру (0.9×0.9 на высоте 1.1)
    const logs = 6;
    const lh = WALL_H / logs;
    for (let i = 0; i < logs; i++) {
      const yC = lh * i + lh / 2;
      const winLo = 1.1, winHi = 2.0;
      const mat = i % 2 ? m2 : m1;
      if (yC + lh / 2 <= winLo || yC - lh / 2 >= winHi) {
        g.add(box(CELL, lh - 0.04, 0.22 + (i % 2) * 0.04, mat, 0, yC, 0, shadows));
      } else {
        const side = CELL / 2 - 0.45;
        g.add(box(side, lh - 0.04, 0.22, mat, -(0.45 + side / 2), yC, 0, shadows));
        g.add(box(side, lh - 0.04, 0.22, mat, 0.45 + side / 2, yC, 0, shadows));
      }
    }
    g.add(box(1.0, 0.08, 0.26, m2, 0, 1.08, 0, shadows)); // подоконник
  } else if (kind === 'fence') {
    // частокол: колья + две перекладины, высота 1.2
    for (let i = 0; i < 5; i++) {
      g.add(box(0.14, 1.2 + (i % 2) * 0.12, 0.14, i % 2 ? m2 : m1, -CELL / 2 + 0.2 + i * (CELL - 0.4) / 4, 0.66, 0, shadows));
    }
    g.add(box(CELL, 0.1, 0.1, m2, 0, 0.5, 0, shadows));
    g.add(box(CELL, 0.1, 0.1, m2, 0, 1.0, 0, shadows));
  } else if (kind === 'wall') {
    // сруб: горизонтальные брусья с чередованием тона и лёгким рельефом
    const logs = 6;
    const lh = WALL_H / logs;
    for (let i = 0; i < logs; i++) {
      g.add(box(CELL, lh - 0.04, 0.22 + (i % 2) * 0.04, i % 2 ? m2 : m1, 0, lh * i + lh / 2, 0, shadows));
    }
  } else {
    const side = (CELL / 2 - DOOR_HALF);
    g.add(box(side, WALL_H, 0.22, m2, -(DOOR_HALF + side / 2), WALL_H / 2, 0, shadows));
    g.add(box(side, WALL_H, 0.22, m2, DOOR_HALF + side / 2, WALL_H / 2, 0, shadows));
    g.add(box(DOOR_HALF * 2, WALL_H - 1.9, 0.22, m2, 0, 1.9 + (WALL_H - 1.9) / 2, 0, shadows));
  }
  if (et === 'h') {
    g.position.set(gx * CELL, y, gz * CELL - 1);
  } else {
    g.rotation.y = Math.PI / 2;
    g.position.set(gx * CELL - 1, y, gz * CELL);
  }
  return g;
}

export class StructureMeshes {
  private meshes = new Map<number, THREE.Group>();
  private fires: THREE.Group[] = [];

  constructor(private scene: THREE.Scene, private shadows: boolean) {}

  add(s: Structure): void {
    if (this.meshes.has(s.id)) return;
    const g = buildStructureMesh(s.kind, s.gx, s.gz, s.et, s.y, null, this.shadows, !!s.open);
    this.meshes.set(s.id, g);
    if (s.kind === 'campfire') this.fires.push(g);
    this.scene.add(g);
  }

  /** Дверь открылась/закрылась — поворачиваем петлю (без пересборки меша). */
  setOpen(s: Structure): void {
    const g = this.meshes.get(s.id);
    const hinge = g?.children[0] as THREE.Group | undefined;
    if (hinge) hinge.rotation.y = s.open ? -1.75 : 0;
    else { this.remove(s.id); this.add(s); }
  }

  remove(id: number): void {
    const g = this.meshes.get(id);
    if (g) {
      this.scene.remove(g);
      disposeObject(g);
      this.meshes.delete(id);
      this.fires = this.fires.filter((f) => f !== g);
    }
  }

  /** Огонь костров дышит. */
  update(t: number): void {
    for (let i = 0; i < this.fires.length; i++) {
      const g = this.fires[i];
      const flick = 1 + Math.sin(t * 11 + i * 2) * 0.13 + Math.sin(t * 23 + i) * 0.07;
      const outer = g.getObjectByName('flameOuter');
      const inner = g.getObjectByName('flameInner');
      const light = g.getObjectByName('fireLight') as THREE.PointLight | undefined;
      if (outer) outer.scale.set(flick, 1 + Math.sin(t * 9 + i) * 0.17, flick);
      if (inner) inner.scale.setScalar(1 + Math.sin(t * 14 + i + 2) * 0.2);
      if (light) light.intensity = 22 * flick;
    }
  }
}
