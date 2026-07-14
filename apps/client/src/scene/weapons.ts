// Загрузчик GLB-моделей оружия (CC0). Нормализует модель: центр в начале координат,
// длиннейшая сторона = 1 ед. Вызывающий сам масштабирует/поворачивает под своё крепление
// (вид от первого лица или руку солдата). Геометрия у клонов общая — их НЕ dispose'ить.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export interface WeaponAsset {
  proto: THREE.Group;   // holder: внутри центрированная модель, longest-dim = 1
  size: THREE.Vector3;  // габариты после нормализации (для понимания ориентации)
}

const FILES: Record<string, string> = {
  axe: '/models/axe.glb', spear: '/models/spear.glb', bow: '/models/bow.glb',
  revolver: '/models/revolver.glb', sniper: '/models/sniper.glb', rifle: '/models/rifle.glb',
  grenade: '/models/grenade.glb',
};

const loader = new GLTFLoader();
const cache: Record<string, WeaponAsset | undefined> = {};
const waiters: Record<string, Array<(a: WeaponAsset) => void>> = {};

/** Загрузить (или взять из кэша) модель оружия; cb вызывается с нормализованным ассетом. */
export function loadWeapon(id: string, cb: (a: WeaponAsset) => void): void {
  const ready = cache[id];
  if (ready) { cb(ready); return; }
  (waiters[id] ??= []).push(cb);
  if (waiters[id].length > 1) return; // загрузка уже идёт
  const url = FILES[id];
  if (!url) return;
  loader.load(url, (g) => {
    const model = g.scene;
    model.updateMatrixWorld(true);
    const bb = new THREE.Box3().setFromObject(model);
    const size = new THREE.Vector3(); bb.getSize(size);
    const center = bb.getCenter(new THREE.Vector3());
    const longest = Math.max(size.x, size.y, size.z) || 1;
    const inv = 1 / longest;
    model.position.sub(center);
    model.position.multiplyScalar(inv);
    model.scale.setScalar(inv);
    model.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = false; m.frustumCulled = false; } });
    const holder = new THREE.Group();
    holder.add(model);
    const asset: WeaponAsset = { proto: holder, size: size.clone().multiplyScalar(inv) };
    cache[id] = asset;
    // eslint-disable-next-line no-console
    console.log(`[wpn] ${id} size=(${asset.size.x.toFixed(2)},${asset.size.y.toFixed(2)},${asset.size.z.toFixed(2)})`);
    for (const w of waiters[id] ?? []) w(asset);
    waiters[id] = [];
  }, undefined, () => { /* нет модели — вызывающий оставит процедурный фолбэк */ });
}

/** Клон модели (общая геометрия/материалы — dispose запрещён; помечаем userData.shared). */
export function cloneWeapon(a: WeaponAsset): THREE.Group {
  const g = a.proto.clone(true) as THREE.Group;
  g.traverse((o) => { o.userData.shared = true; });
  return g;
}
