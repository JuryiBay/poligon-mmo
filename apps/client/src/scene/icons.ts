// Иконки предметов: авторендер воксель-моделей в PNG (offscreen) вместо эмодзи.
import * as THREE from 'three';
import { loadVoxGeo, VOX_MAT } from './voxmesh.js';

let renderer: THREE.WebGLRenderer | null = null;
const cache = new Map<string, string>();

/** Рендер модели в dataURL 64×64 (кэшируется). cb вызывается по готовности. */
export function voxIcon(id: string, cb: (url: string) => void): void {
  const hit = cache.get(id);
  if (hit) { cb(hit); return; }
  loadVoxGeo(id, (geo) => {
    if (!renderer) {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
      renderer.setSize(64, 64);
    }
    const scene = new THREE.Scene();
    scene.add(new THREE.AmbientLight(0xffffff, 1.4));
    const sun = new THREE.DirectionalLight(0xffffff, 2.0);
    sun.position.set(2, 3, 2);
    scene.add(sun);
    const mesh = new THREE.Mesh(geo, VOX_MAT);
    geo.computeBoundingSphere();
    const bs = geo.boundingSphere!;
    mesh.position.set(-bs.center.x, -bs.center.y, -bs.center.z);
    const holder = new THREE.Group();
    holder.add(mesh);
    holder.rotation.set(0.42, -0.75, 0);
    scene.add(holder);
    const cam = new THREE.OrthographicCamera(-bs.radius, bs.radius, bs.radius, -bs.radius, 0.01, bs.radius * 6);
    cam.position.set(0, 0, bs.radius * 3);
    cam.lookAt(0, 0, 0);
    renderer.render(scene, cam);
    const url = renderer.domElement.toDataURL('image/png');
    cache.set(id, url);
    cb(url);
  });
}

/** Подмена эмодзи в хотбаре на рендеры воксель-моделей. */
export function applyHotbarIcons(): void {
  const MAP: Record<string, string> = {
    axe: 'tool-axe', spear: 'tool-spear', bow: 'tool-bow',
    revolver: 'gun-revolver', sniper: 'gun-sniper', rifle: 'gun-rifle',
  };
  for (const [tool, id] of Object.entries(MAP)) {
    const slot = document.querySelector(`#hotbar .hslot[data-tool="${tool}"]`) as HTMLElement | null;
    if (!slot) continue;
    voxIcon(id, (url) => {
      // текст слота: "N <эмодзи>" + спаны-счётчики — заменяем ТОЛЬКО текстовый узел
      const textNode = Array.from(slot.childNodes).find(
        (n) => n.nodeType === Node.TEXT_NODE && /\d/.test(n.textContent ?? ''));
      if (!textNode) return;
      const num = textNode.textContent!.trim().match(/^\d+/)?.[0] ?? '';
      textNode.textContent = `${num} `;
      const img = document.createElement('img');
      img.src = url;
      img.alt = '';
      img.style.cssText = 'width:22px;height:22px;vertical-align:-5px;image-rendering:pixelated;';
      slot.insertBefore(img, textNode.nextSibling);
    });
  }
}

// ── иконки предметов инвентаря/крафта ──
const ITEM_VOX: Record<string, string> = {
  spear: 'tool-spear', bow: 'tool-bow', arrow: 'tool-arrow',
  revolver: 'gun-revolver', sniper: 'gun-sniper', rifle: 'gun-rifle',
  bomb: 'gun-bomb', grenade: 'gun-grenade', sword: 'tool-sword',
};

/** dataURL иконки предмета из кэша (или null — вызывающий падает на эмодзи). */
export function itemIconURL(id: string): string | null {
  const vox = ITEM_VOX[id];
  if (!vox) return null;
  const hit = cache.get(vox);
  if (hit) return hit;
  voxIcon(vox, () => {}); // прогрев — появится к следующему открытию панели
  return null;
}

/** Прогрев всех предметных иконок (вызывать на старте). */
export function prewarmItemIcons(): void {
  for (const vox of Object.values(ITEM_VOX)) voxIcon(vox, () => {});
}

/** Подмена эмодзи в кнопках крафта на 3D-иконки (сохраняя спаны). */
export function applyCraftIcons(): void {
  document.querySelectorAll('#craft-panel .craft-item').forEach((el) => {
    const recipe = (el as HTMLElement).dataset.recipe ?? '';
    const item = recipe === 'arrow' ? 'arrow' : recipe; // out-предмет = имя рецепта в наших кейсах
    const vox = ITEM_VOX[item];
    if (!vox) return;
    voxIcon(vox, (url) => {
      const textNode = Array.from(el.childNodes).find((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim());
      if (!textNode) return;
      textNode.textContent = ` ${textNode.textContent!.replace(/^[^\wА-Яа-я]+\s*/u, '')}`;
      const img = document.createElement('img');
      img.src = url;
      img.alt = '';
      img.style.cssText = 'width:20px;height:20px;vertical-align:-4px;image-rendering:pixelated;';
      el.insertBefore(img, textNode);
    });
  });
}
