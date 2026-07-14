// Тест-стенд воксель-моделей: ?stand=1 — сетка всех моделей на вертушке, без игры.
// ?stand=1&only=id1,id2 — подмножество. window.__standReady когда всё загружено.
import * as THREE from 'three';
import { makeVoxMesh } from './scene/voxmesh.js';
import { makeHeroRig, makeWolfRig, makeAnimalRig, animalPose, setHeroGear, tickRig, type AnimalRig, type WolfRig } from './scene/voxrigs.js';
import { makeHeldTool } from './scene/players.js';

export function runStand(): void {
  const canvas = document.getElementById('game') as HTMLCanvasElement;
  for (const id of ['landing', 'auth', 'start', 'hud']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#26323c');
  scene.add(new THREE.AmbientLight(0xffffff, 0.9));
  const sun = new THREE.DirectionalLight(0xfff3d9, 2.2);
  sun.position.set(4, 7, -3);
  scene.add(sun);
  scene.add(new THREE.GridHelper(30, 30, 0x4a6a55, 0x33463b));
  const cam = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 100);

  const q = new URLSearchParams(location.search);
  const spin = q.get('spin') !== '0';

  interface Entry { obj: THREE.Object3D; rig?: ReturnType<typeof makeHeroRig> | AnimalRig | WolfRig }
  const entries: Entry[] = [];
  const label = (text: string, x: number, z: number) => {
    const cv = document.createElement('canvas');
    cv.width = 256; cv.height = 48;
    const ctx = cv.getContext('2d')!;
    ctx.font = '700 26px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#e8e4d8';
    ctx.shadowColor = '#000'; ctx.shadowBlur = 5;
    ctx.fillText(text, 128, 32);
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), transparent: true }));
    sp.scale.set(2.4, 0.45, 1);
    sp.position.set(x, 2.5, z);
    scene.add(sp);
  };

  const items: Array<{ name: string; make: () => Entry }> = [
    { name: 'hero', make: () => { const r = makeHeroRig(); r.heldSlot.add(makeHeldTool('a')); return { obj: r.group, rig: r }; } },
    { name: 'hero-run', make: () => { const r = makeHeroRig(); r.testMode = 'run'; r.heldSlot.add(makeHeldTool('s')); return { obj: r.group, rig: r }; } },
    { name: 'hero-swing', make: () => { const r = makeHeroRig(); r.testMode = 'swing'; r.heldSlot.add(makeHeldTool('a')); return { obj: r.group, rig: r }; } },
    { name: 'wolf', make: () => { const r = makeWolfRig(); r.testMode = 'run'; return { obj: r.group, rig: r }; } },
    { name: 'hero-gear', make: () => { const r = makeHeroRig(); setHeroGear(r, 'hjpb'); r.heldSlot.add(makeHeldTool('d')); return { obj: r.group, rig: r }; } },
    { name: 'rabbit', make: () => { const r = makeAnimalRig('rabbit'); r.testMode = 'run'; return { obj: r.group, rig: r }; } },
    { name: 'raccoon', make: () => { const r = makeAnimalRig('raccoon'); r.testMode = 'run'; return { obj: r.group, rig: r }; } },
    { name: 'sword', make: () => ({ obj: makeVoxMesh('tool-sword', 0.05) }) },
    { name: 'bear', make: () => { const r = makeAnimalRig('bear'); r.testMode = 'run'; return { obj: r.group, rig: r }; } },
    { name: 'deer', make: () => { const r = makeAnimalRig('deer'); r.testMode = 'run'; return { obj: r.group, rig: r }; } },
    { name: 'boar', make: () => { const r = makeAnimalRig('boar'); r.testMode = 'run'; return { obj: r.group, rig: r }; } },
    { name: 'fox', make: () => { const r = makeAnimalRig('fox'); r.testMode = 'run'; return { obj: r.group, rig: r }; } },
    { name: 'axe', make: () => ({ obj: makeVoxMesh('tool-axe', 0.05) }) },
    { name: 'spear', make: () => ({ obj: makeVoxMesh('tool-spear', 0.045) }) },
    { name: 'bow', make: () => ({ obj: makeVoxMesh('tool-bow', 0.05) }) },
    { name: 'arrow', make: () => ({ obj: makeVoxMesh('tool-arrow', 0.05) }) },
    { name: 'revolver', make: () => ({ obj: makeVoxMesh('gun-revolver', 0.05) }) },
    { name: 'sniper', make: () => ({ obj: makeVoxMesh('gun-sniper', 0.05) }) },
    { name: 'rifle', make: () => ({ obj: makeVoxMesh('gun-rifle', 0.05) }) },
    { name: 'grenade', make: () => ({ obj: makeVoxMesh('gun-grenade', 0.06) }) },
    { name: 'bomb', make: () => ({ obj: makeVoxMesh('gun-bomb', 0.06) }) },
    { name: 'smoke', make: () => ({ obj: makeVoxMesh('gun-smoke', 0.06) }) },
  ];
  const only = q.get('only')?.split(',');
  const shown = only ? items.filter((it) => only.includes(it.name)) : items;

  const cols = Math.ceil(Math.sqrt(shown.length));
  shown.forEach((it, idx) => {
    const gx = (idx % cols - (cols - 1) / 2) * 5.0;
    const gz = Math.floor(idx / cols) * 5.0;
    const e = it.make();
    e.obj.position.set(gx, it.name.startsWith('hero') || it.name === 'wolf' ? 0 : 1.1, gz);
    scene.add(e.obj);
    label(it.name, gx, gz);
    entries.push(e);
  });
  const rows = Math.ceil(shown.length / cols);
  cam.position.set(0, 4.5, -(rows * 2.5 + 8));
  cam.lookAt(0, 0.9, (rows - 1) * 2.5);

  let t = 0;
  const clock = new THREE.Clock();
  function frame(): void {
    const dt = Math.min(0.05, clock.getDelta());
    t += dt;
    for (const e of entries) {
      if (spin && !e.rig) e.obj.rotation.y = t * 0.7;
      if (e.rig && (e.rig.kind === 'hero' || e.rig.kind === 'wolf')) tickRig(e.rig as never, dt, t);
      else if (e.rig) { e.rig.phase += dt * 11; animalPose(e.rig, Math.sin(e.rig.phase), true); }
    }
    renderer.render(scene, cam);
    const w = window as unknown as { __standReady?: boolean; __standInfo?: string };
    if (entries[0]) {
      const bb = new THREE.Box3().setFromObject(entries[0].obj);
      w.__standInfo = `h=${(bb.max.y - bb.min.y).toFixed(2)} w=${(bb.max.x - bb.min.x).toFixed(2)}`;
    }
    w.__standReady = true;
    requestAnimationFrame(frame);
  }
  frame();
}
