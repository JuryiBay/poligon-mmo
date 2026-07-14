// Животные: составные воксельные риги в стиле Veloren (части .vox, анимация ног кодом),
// плавная интерполяция к серверным позициям.
import * as THREE from 'three';
import type { NetAnimal } from '@p7/shared';
import { disposeObject } from './dispose.js';
import { makeAnimalRig, animalPose, type AnimalRig, type WolfRig } from './voxrigs.js';
import { preloadVox } from './voxmesh.js';

preloadVox([
  'wolf-head', 'wolf-neck', 'wolf-jaw', 'wolf-torso-front', 'wolf-torso-back',
  'wolf-ears', 'wolf-tail', 'wolf-leg-f', 'wolf-leg-b', 'wolf-foot-f', 'wolf-foot-b',
  'bear-head', 'bear-torso-front', 'deer-head', 'deer-torso-front',
  'boar-chest', 'fox-chest', 'rabbit-chest', 'raccoon-chest',
]);

const KINDS = new Set(['deer', 'wolf', 'bear', 'boar', 'fox', 'rabbit', 'raccoon']);

interface AnimalView {
  group: THREE.Group;
  kind: string;
  rig?: AnimalRig | WolfRig;
  tx: number; ty: number; tz: number; tyaw: number;
  phase: number;
}

function boxFallback(kind: string): THREE.Group {
  const col = kind === 'wolf' ? '#6a7074' : kind === 'bear' ? '#4c3826' : kind === 'fox' ? '#c8622a' : '#8a6644';
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 1), new THREE.MeshStandardMaterial({ color: col, flatShading: true }));
  body.position.y = 0.7;
  g.add(body);
  return g;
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
        let rig: AnimalRig | WolfRig | undefined;
        let group: THREE.Group;
        if (KINDS.has(a.kind)) {
          rig = makeAnimalRig(a.kind as 'deer' | 'wolf' | 'bear' | 'boar' | 'fox' | 'rabbit' | 'raccoon');
          group = rig.group;
        } else {
          group = boxFallback(a.kind);
        }
        v = { group, kind: a.kind, rig, tx: a.x, ty: a.y, tz: a.z, tyaw: a.yaw, phase: Math.random() * 6 };
        v.group.position.set(a.x, a.y, a.z);
        this.scene.add(v.group);
        this.views.set(a.id, v);
      }
      v.tx = a.x; v.ty = a.y; v.tz = a.z; v.tyaw = a.yaw;
    }
    for (const [id, v] of this.views) {
      if (!seen.has(id)) {
        this.scene.remove(v.group);
        disposeObject(v.group); // vox-меши shared — кэш не тронется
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

      if (v.rig) {
        if (moving) v.phase += dt * 11;
        animalPose(v.rig, moving ? Math.sin(v.phase) : 0, moving);
      }
    }
  }
}
