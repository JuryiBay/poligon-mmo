// Отрисовка построек и призрака-чертежа. Геометрия одна и та же —
// призрак просто получает полупрозрачный материал.
import * as THREE from 'three';
import { CELL, WALL_H, DOOR_HALF, type Structure, type StructKind, type EdgeType } from '@p7/shared';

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

/** Меш детали. y детали — основание; группа ставится в мировую позицию сама. */
export function buildStructureMesh(
  kind: StructKind, gx: number, gz: number, et: EdgeType | null, y: number,
  mat: THREE.Material | null, shadows: boolean,
): THREE.Group {
  const g = new THREE.Group();
  const m1 = mat ?? woodDarkMat;
  const m2 = mat ?? woodMat;

  if (kind === 'foundation') {
    g.add(box(CELL, 0.3, CELL, m1, 0, -0.15, 0, shadows));
    g.position.set(gx * CELL, y, gz * CELL);
    return g;
  }
  if (kind === 'ceiling') {
    g.add(box(CELL, 0.16, CELL, m1, 0, 0.08, 0, shadows));
    g.position.set(gx * CELL, y, gz * CELL);
    return g;
  }
  // стена или проём: строим вдоль X, затем поворачиваем для 'v'
  if (kind === 'wall') {
    g.add(box(CELL, WALL_H, 0.22, m2, 0, WALL_H / 2, 0, shadows));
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

  constructor(private scene: THREE.Scene, private shadows: boolean) {}

  add(s: Structure): void {
    if (this.meshes.has(s.id)) return;
    const g = buildStructureMesh(s.kind, s.gx, s.gz, s.et, s.y, null, this.shadows);
    this.meshes.set(s.id, g);
    this.scene.add(g);
  }

  remove(id: number): void {
    const g = this.meshes.get(id);
    if (g) { this.scene.remove(g); this.meshes.delete(id); }
  }
}
