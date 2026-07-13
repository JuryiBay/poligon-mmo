// Животные: low-poly олени и волки, плавная интерполяция к серверным позициям.
import * as THREE from 'three';
import type { NetAnimal } from '@p7/shared';
import { disposeObject } from './dispose.js';

interface AnimalView {
  group: THREE.Group;
  legs: THREE.Object3D[];
  tx: number; ty: number; tz: number; tyaw: number;
  phase: number;
}

function makeDeer(): { group: THREE.Group; legs: THREE.Object3D[] } {
  const body = new THREE.MeshStandardMaterial({ color: '#8a6644', flatShading: true });
  const dark = new THREE.MeshStandardMaterial({ color: '#5f462f', flatShading: true });
  const g = new THREE.Group();
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 1.0), body);
  torso.position.y = 0.75;
  torso.castShadow = true;
  g.add(torso);
  const neck = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.5, 0.2), body);
  neck.position.set(0, 1.15, -0.45);
  neck.rotation.x = 0.4;
  g.add(neck);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.4), dark);
  head.position.set(0, 1.42, -0.62);
  g.add(head);
  for (const sx of [-1, 1]) {
    const antler = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.3, 0.05), dark);
    antler.position.set(sx * 0.1, 1.65, -0.55);
    antler.rotation.z = sx * 0.4;
    g.add(antler);
  }
  const legs: THREE.Object3D[] = [];
  for (const [lx, lz] of [[-0.18, -0.35], [0.18, -0.35], [-0.18, 0.35], [0.18, 0.35]]) {
    const pivot = new THREE.Group();
    pivot.position.set(lx, 0.55, lz);
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.55, 0.09), dark);
    leg.position.y = -0.27;
    pivot.add(leg);
    g.add(pivot);
    legs.push(pivot);
  }
  return { group: g, legs };
}

function makeWolf(): { group: THREE.Group; legs: THREE.Object3D[] } {
  const body = new THREE.MeshStandardMaterial({ color: '#6a7074', flatShading: true });
  const dark = new THREE.MeshStandardMaterial({ color: '#474c4f', flatShading: true });
  const g = new THREE.Group();
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.4, 0.95), body);
  torso.position.y = 0.55;
  torso.castShadow = true;
  g.add(torso);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.26, 0.42), dark);
  head.position.set(0, 0.72, -0.6);
  g.add(head);
  const tail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.4), dark);
  tail.position.set(0, 0.62, 0.62);
  tail.rotation.x = -0.5;
  g.add(tail);
  const legs: THREE.Object3D[] = [];
  for (const [lx, lz] of [[-0.15, -0.32], [0.15, -0.32], [-0.15, 0.32], [0.15, 0.32]]) {
    const pivot = new THREE.Group();
    pivot.position.set(lx, 0.4, lz);
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.42, 0.08), dark);
    leg.position.y = -0.2;
    pivot.add(leg);
    g.add(pivot);
    legs.push(pivot);
  }
  return { group: g, legs };
}

function makeBear(): { group: THREE.Group; legs: THREE.Object3D[] } {
  const fur = new THREE.MeshStandardMaterial({ color: '#4c3826', flatShading: true });
  const dark = new THREE.MeshStandardMaterial({ color: '#33251a', flatShading: true });
  const g = new THREE.Group();
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.85, 1.5), fur);
  torso.position.y = 0.85;
  torso.castShadow = true;
  g.add(torso);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.45, 0.55), dark);
  head.position.set(0, 1.15, -0.95);
  g.add(head);
  const snout = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.18, 0.22), fur);
  snout.position.set(0, 1.05, -1.28);
  g.add(snout);
  for (const sx of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.08), dark);
    ear.position.set(sx * 0.18, 1.42, -0.9);
    g.add(ear);
  }
  const legs: THREE.Object3D[] = [];
  for (const [lx, lz] of [[-0.3, -0.5], [0.3, -0.5], [-0.3, 0.5], [0.3, 0.5]]) {
    const pivot = new THREE.Group();
    pivot.position.set(lx, 0.5, lz);
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.55, 0.22), dark);
    leg.position.y = -0.27;
    pivot.add(leg);
    g.add(pivot);
    legs.push(pivot);
  }
  return { group: g, legs };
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
        const made = a.kind === 'deer' ? makeDeer() : a.kind === 'bear' ? makeBear() : makeWolf();
        made.group.position.set(a.x, a.y, a.z);
        this.scene.add(made.group);
        v = { group: made.group, legs: made.legs, tx: a.x, ty: a.y, tz: a.z, tyaw: a.yaw, phase: 0 };
        this.views.set(a.id, v);
      }
      v.tx = a.x; v.ty = a.y; v.tz = a.z; v.tyaw = a.yaw;
    }
    for (const [id, v] of this.views) {
      if (!seen.has(id)) {
        this.scene.remove(v.group);
        disposeObject(v.group);
        this.views.delete(id);
      }
    }
  }

  /** Позиции для прицеливания. */
  positions(): Array<{ id: number; x: number; z: number }> {
    return Array.from(this.views.entries()).map(([id, v]) => ({
      id, x: v.group.position.x, z: v.group.position.z,
    }));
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
      if (moving) v.phase += dt * 11;
      const swing = moving ? Math.sin(v.phase) * 0.5 : 0;
      v.legs.forEach((leg, i) => {
        leg.rotation.x = i % 2 === 0 ? swing : -swing;
      });
    }
  }
}
