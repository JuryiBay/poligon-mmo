// Животные: анимированные GLB-модели (Quaternius CC0) со скелетной анимацией
// (Idle / Gallop), плавная интерполяция к серверным позициям. Фолбэк — простой бокс.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as skeletonClone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { NetAnimal } from '@p7/shared';
import { disposeObject } from './dispose.js';

// целевой рост модели (м) по виду
const TARGET_H: Record<string, number> = { deer: 1.5, wolf: 1.0, fox: 0.6, bear: 1.7, boar: 1.35 };
const FILES: Record<string, string> = {
  deer: '/models/deer.glb', wolf: '/models/wolf.glb', fox: '/models/fox.glb',
  bear: '/models/bear.glb', boar: '/models/boar.glb',
};

interface Asset { scene: THREE.Group; animations: THREE.AnimationClip[]; }
const assets: Record<string, Asset | undefined> = {};
const loader = new GLTFLoader();
for (const [kind, url] of Object.entries(FILES)) {
  loader.load(url, (g) => { assets[kind] = { scene: g.scene, animations: g.animations }; }, undefined, () => { /* фолбэк-бокс */ });
}

interface AnimalView {
  group: THREE.Group;
  kind: string;
  glb: boolean;
  mixer?: THREE.AnimationMixer;
  actIdle?: THREE.AnimationAction | null;
  actMove?: THREE.AnimationAction | null;
  curAnim?: string;
  legs: THREE.Object3D[]; // для бокс-фолбэка
  tx: number; ty: number; tz: number; tyaw: number;
  phase: number;
}

function boxFallback(kind: string): { group: THREE.Group; legs: THREE.Object3D[] } {
  const col = kind === 'wolf' ? '#6a7074' : kind === 'bear' ? '#4c3826' : kind === 'fox' ? '#c8622a' : '#8a6644';
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 1), new THREE.MeshStandardMaterial({ color: col, flatShading: true }));
  body.position.y = 0.7; g.add(body);
  return { group: g, legs: [] };
}

function buildGlb(kind: string): AnimalView {
  const a = assets[kind]!;
  const root = skeletonClone(a.scene) as THREE.Group;
  root.updateMatrixWorld(true);
  const bb = new THREE.Box3().setFromObject(root);
  const h = bb.max.y - bb.min.y;
  const scale = (TARGET_H[kind] ?? 1.2) / (h > 0.01 ? h : 1.2);
  root.scale.setScalar(scale);
  root.position.y = -bb.min.y * scale;
  root.rotation.y = Math.PI; // Quaternius смотрят в +Z → развернуть к -Z
  root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = false; m.frustumCulled = false; } });
  const group = new THREE.Group();
  group.add(root);
  const mixer = new THREE.AnimationMixer(root);
  const clip = (re: RegExp) => a.animations.find((c) => re.test(c.name));
  const idle = clip(/idle/i) ?? a.animations[0];
  const move = clip(/gallop/i) ?? clip(/walk|run/i) ?? idle;
  const actIdle = idle ? mixer.clipAction(idle) : null;
  const actMove = move ? mixer.clipAction(move) : null;
  if (actIdle) actIdle.play();
  return { group, kind, glb: true, mixer, actIdle, actMove, curAnim: 'idle', legs: [], tx: 0, ty: 0, tz: 0, tyaw: 0, phase: 0 };
}

export class Animals {
  private views = new Map<number, AnimalView>();
  constructor(private scene: THREE.Scene) {}

  sync(list: { id: number; kind: string; x: number; y: number; z: number; yaw: number }[]): void {
    const seen = new Set<number>();
    for (const a of list) {
      seen.add(a.id);
      let v = this.views.get(a.id);
      if (!v) {
        v = assets[a.kind] ? buildGlb(a.kind) : (() => {
          const made = boxFallback(a.kind);
          return { group: made.group, kind: a.kind, glb: false, legs: made.legs, tx: a.x, ty: a.y, tz: a.z, tyaw: a.yaw, phase: 0 } as AnimalView;
        })();
        v.group.position.set(a.x, a.y, a.z);
        v.tx = a.x; v.ty = a.y; v.tz = a.z; v.tyaw = a.yaw;
        this.scene.add(v.group);
        this.views.set(a.id, v);
      }
      v.tx = a.x; v.ty = a.y; v.tz = a.z; v.tyaw = a.yaw;
    }
    for (const [id, v] of this.views) {
      if (!seen.has(id)) {
        this.scene.remove(v.group);
        if (!v.glb) disposeObject(v.group); // GLB-клоны делят геометрию — не dispose'ить
        v.mixer?.stopAllAction();
        this.views.delete(id);
      }
    }
  }

  positions(): Array<{ id: number; x: number; z: number }> {
    return Array.from(this.views.entries()).map(([id, v]) => ({ id, x: v.group.position.x, z: v.group.position.z }));
  }

  update(dt: number): void {
    const k = Math.min(1, dt * 8);
    for (const v of this.views.values()) {
      const p = v.group.position;
      const moving = Math.hypot(v.tx - p.x, v.tz - p.z) > 0.05;
      p.x += (v.tx - p.x) * k;
      p.y += (v.ty - p.y) * k;
      p.z += (v.tz - p.z) * k;
      let dy = v.tyaw - v.group.rotation.y;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      v.group.rotation.y += dy * k;

      if (v.glb) {
        v.mixer!.update(dt);
        const want = moving ? 'move' : 'idle';
        if (want !== v.curAnim) {
          v.curAnim = want;
          const to = want === 'move' ? v.actMove : v.actIdle;
          const from = want === 'move' ? v.actIdle : v.actMove;
          if (to && to !== from) { to.enabled = true; to.setEffectiveWeight(1); to.reset(); to.fadeIn(0.2); to.play(); }
          if (from && from !== to) from.fadeOut(0.2);
        }
      } else {
        if (moving) v.phase += dt * 11;
        const swing = moving ? Math.sin(v.phase) * 0.5 : 0;
        v.legs.forEach((leg, i) => { leg.rotation.x = i % 2 === 0 ? swing : -swing; });
      }
    }
  }
}
