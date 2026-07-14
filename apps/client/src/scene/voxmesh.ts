// Загрузка сконвертированных воксель-мешей (public/vox/*.json) → BufferGeometry с кэшем.
// Формат: { v:number[], c:number[], n:number[], i:number[] } — three-пространство,
// 1 воксель = 1 юнит, пивот уже применён конвертером.
import * as THREE from 'three';

const geoCache = new Map<string, THREE.BufferGeometry>();
const pending = new Map<string, Array<(g: THREE.BufferGeometry) => void>>();

export const VOX_MAT = new THREE.MeshLambertMaterial({ vertexColors: true });

export function loadVoxGeo(id: string, cb: (g: THREE.BufferGeometry) => void): void {
  const ready = geoCache.get(id);
  if (ready) { cb(ready); return; }
  const waiters = pending.get(id);
  if (waiters) { waiters.push(cb); return; }
  pending.set(id, [cb]);
  fetch(`/vox/${id}.json`)
    .then((r) => { if (!r.ok) throw new Error(`vox ${id}: ${r.status}`); return r.json(); })
    .then((d: { v: number[]; c: number[]; n: number[]; i: number[] }) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(d.v, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(d.c, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(d.n, 3));
      g.setIndex(d.i);
      geoCache.set(id, g);
      for (const w of pending.get(id) ?? []) w(g);
      pending.delete(id);
    })
    .catch(() => { pending.delete(id); /* нет модели — вызывающий остаётся на фолбэке */ });
}

/** Меш по id: пустая группа, наполняется по загрузке. scale — юнитов на воксель. */
export function makeVoxMesh(id: string, scale: number): THREE.Group {
  const holder = new THREE.Group();
  loadVoxGeo(id, (g) => {
    const m = new THREE.Mesh(g, VOX_MAT);
    m.scale.setScalar(scale);
    m.castShadow = false;
    m.userData.shared = true; // геометрия в кэше, материал общий — disposeObject их пропустит
    holder.add(m);
  });
  return holder;
}

/** Предзагрузка набора моделей. */
export function preloadVox(ids: string[]): void {
  for (const id of ids) loadVoxGeo(id, () => {});
}
