// Чужие игроки: составной воксельный герой в стиле Veloren (части .vox, анимации кодом).
// Интерполяция по буферу снапшотов, замах/выстрел по act-импульсу, оружие в кисти.
import * as THREE from 'three';
import type { NetPlayer } from '@p7/shared';
import { disposeObject } from './dispose.js';
import { makeHeroRig, heroPose, setHeroGear, type HeroRig } from './voxrigs.js';
import { makeVoxMesh, preloadVox } from './voxmesh.js';

interface SnapPoint {
  t: number;
  x: number; y: number; z: number;
  yaw: number;
  moving: boolean;
}

preloadVox([
  'hero-head', 'hero-eyes', 'hero-chest', 'hero-belt', 'hero-pants',
  'hero-hand', 'hero-foot', 'hero-back',
  'tool-axe', 'tool-spear', 'tool-bow',
]);

interface Avatar {
  rig: HeroRig;
  group: THREE.Group;
  buffer: SnapPoint[];
  lastMoving: boolean;
  flash: number;
  flashMat: THREE.MeshBasicMaterial;
  shield: THREE.Mesh;
  toolChar: string;
  actT: number;
  actDur: number;
  wasAct: boolean;
  ranged: boolean;
  name: string;
  gearStr: string;
  phase: number;
}

// char → воксель-модель инструмента в кисти: масштаб (юнит/воксель) и поза в ладони
const HELD_VOX: Record<string, { id: string; s: number; rot: [number, number, number]; pos: [number, number, number] }> = {
  a: { id: 'tool-axe', s: 0.045, rot: [-Math.PI / 2, 0, 0], pos: [0, -0.06, -0.1] },
  s: { id: 'tool-spear', s: 0.04, rot: [-Math.PI / 2, 0, 0], pos: [0, 0, 0] },
  w: { id: 'tool-bow', s: 0.05, rot: [-Math.PI / 2, 0, Math.PI / 2], pos: [0, 0, -0.05] },
  r: { id: 'gun-revolver', s: 0.05, rot: [-Math.PI / 2, 0, 0], pos: [0, -0.02, -0.12] },
  n: { id: 'gun-sniper', s: 0.05, rot: [-Math.PI / 2, 0, 0], pos: [0, 0, -0.2] },
  d: { id: 'tool-sword', s: 0.05, rot: [-Math.PI / 2, 0, 0], pos: [0, 0.06, -0.1] },
  k: { id: 'gun-rifle', s: 0.05, rot: [-Math.PI / 2, 0, 0], pos: [0, 0, -0.16] },
};

export function makeHeldTool(char: string): THREE.Group {
  const g = new THREE.Group();
  const cfg = HELD_VOX[char];
  if (!cfg) return g;
  const m = makeVoxMesh(cfg.id, cfg.s);
  m.rotation.set(cfg.rot[0], cfg.rot[1], cfg.rot[2]);
  m.position.set(cfg.pos[0], cfg.pos[1], cfg.pos[2]);
  g.add(m);
  return g;
}

function makeNameSprite(name: string): THREE.Sprite {
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 64;
  const ctx = cv.getContext('2d')!;
  ctx.font = '700 30px ui-monospace, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,0.9)';
  ctx.shadowBlur = 6;
  ctx.fillStyle = '#e8e4d8';
  ctx.fillText(name.slice(0, 16), 128, 34);
  const tex = new THREE.CanvasTexture(cv);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true }));
  sp.scale.set(1.9, 0.48, 1);
  sp.position.y = 2.05;
  return sp;
}

function makeAvatar(p: NetPlayer, shadows: boolean): Avatar {
  const rig = makeHeroRig();
  const group = rig.group;
  group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.castShadow = shadows; });
  group.add(makeNameSprite(p.name));

  // вспышка урона: полупрозрачная красная капсула по корпусу
  const flashMat = new THREE.MeshBasicMaterial({ color: '#ff2b18', transparent: true, opacity: 0, depthWrite: false });
  const flashMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.42, 1.0, 3, 8), flashMat);
  flashMesh.position.y = 1.0;
  group.add(flashMesh);

  const shield = new THREE.Mesh(
    new THREE.SphereGeometry(1.0, 12, 10),
    new THREE.MeshBasicMaterial({ color: '#5fc9e8', transparent: true, opacity: 0.14, depthWrite: false }));
  shield.position.y = 1.0;
  shield.visible = false;
  group.add(shield);

  return {
    rig, group, buffer: [], lastMoving: false, flash: 0, flashMat, shield,
    toolChar: '', actT: 0, actDur: 0.32, wasAct: false, ranged: false,
    name: p.name, gearStr: '', phase: Math.random() * 6,
  };
}

interface FallGhost { group: THREE.Group; t: number; }

export class RemotePlayers {
  private avatars = new Map<string, Avatar>();
  private ghosts: FallGhost[] = [];

  constructor(private scene: THREE.Scene, private shadows: boolean) {}

  /** Упавший «призрак» на месте смерти: копия героя в позе лёжа, тает 1.4 c. */
  private spawnFallGhost(x: number, y: number, z: number, yaw: number, gear: string): void {
    const rig = makeHeroRig();
    setHeroGear(rig, gear);
    rig.group.position.set(x, y + 0.25, z);
    rig.group.rotation.set(-Math.PI / 2, yaw, 0);
    this.scene.add(rig.group);
    this.ghosts.push({ group: rig.group, t: 1.4 });
  }

  get count(): number { return this.avatars.size; }

  /** Позиции чужих аватаров (для e2e-проверок). */
  positions(): Array<{ id: string; x: number; y: number; z: number }> {
    return Array.from(this.avatars.entries()).map(([id, av]) => ({
      id, x: av.group.position.x, y: av.group.position.y, z: av.group.position.z,
    }));
  }

  /** Дебаг (совместимость со старым __dbg.soldier): рост собранного героя. */
  debugSoldier(): { loaded: boolean; worldHeight?: number } {
    const av = this.avatars.values().next().value as Avatar | undefined;
    if (!av) return { loaded: false };
    av.group.updateMatrixWorld(true);
    const bb = new THREE.Box3().setFromObject(av.group);
    return { loaded: true, worldHeight: Math.round((bb.max.y - bb.min.y) * 100) / 100 };
  }

  add(p: NetPlayer): void {
    if (this.avatars.has(p.id)) return;
    const av = makeAvatar(p, this.shadows);
    av.group.position.set(p.x, p.y, p.z);
    this.avatars.set(p.id, av);
    this.scene.add(av.group);
  }

  remove(id: string): void {
    const av = this.avatars.get(id);
    if (!av) return;
    this.scene.remove(av.group);
    disposeObject(av.group); // vox-меши помечены shared — кэш не пострадает
    this.avatars.delete(id);
  }

  onSnap(time: number, players: NetPlayer[], selfId: string): void {
    for (const p of players) {
      if (p.id === selfId) continue;
      let av = this.avatars.get(p.id);
      if (!av) { this.add(p); av = this.avatars.get(p.id)!; }
      av.buffer.push({ t: time, x: p.x, y: p.y, z: p.z, yaw: p.yaw, moving: p.moving });
      av.shield.visible = !!p.prot;
      const tc = p.t ?? 'a';
      if (tc !== av.toolChar) {
        av.toolChar = tc;
        av.ranged = tc === 'w' || tc === 'r' || tc === 'n' || tc === 'k';
        for (const c of [...av.rig.heldSlot.children]) { av.rig.heldSlot.remove(c); disposeObject(c); }
        av.rig.heldSlot.add(makeHeldTool(tc));
      }
      if (p.act && !av.wasAct) {
        av.actDur = av.ranged ? 0.22 : 0.32;
        av.actT = av.actDur;
      }
      av.wasAct = !!p.act;
      const g = p.g ?? '';
      if (g !== av.gearStr) { av.gearStr = g; setHeroGear(av.rig, g); }
      if (av.buffer.length > 40) av.buffer.splice(0, av.buffer.length - 40);
    }
  }

  /** Вспышка урона + флинч. */
  wound(id: string, head: boolean): void {
    const av = this.avatars.get(id);
    if (!av) return;
    av.flash = head ? 0.5 : 0.32;
    av.group.position.y -= 0.04;
  }

  update(renderTime: number, dt: number): void {
    for (const av of this.avatars.values()) {
      const buf = av.buffer;
      if (buf.length > 0) {
        let a = buf[0], b = buf[buf.length - 1];
        for (let i = buf.length - 1; i >= 0; i--) {
          if (buf[i].t <= renderTime) { a = buf[i]; b = buf[Math.min(i + 1, buf.length - 1)]; break; }
        }
        const span = b.t - a.t;
        const k = span > 0 ? Math.min(1, Math.max(0, (renderTime - a.t) / span)) : 1;
        if (Math.hypot(b.x - a.x, b.z - a.z) > 8) {
          // смерть/телепорт: падение на старом месте
          this.spawnFallGhost(av.group.position.x, av.group.position.y, av.group.position.z, av.group.rotation.y, av.gearStr);
          av.group.position.set(b.x, b.y, b.z); // респавн/телепорт — без скольжения
        } else {
          av.group.position.set(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, a.z + (b.z - a.z) * k);
        }
        let dy = b.yaw - a.yaw;
        while (dy > Math.PI) dy -= Math.PI * 2;
        while (dy < -Math.PI) dy += Math.PI * 2;
        av.group.rotation.y = a.yaw + dy * k;
        av.lastMoving = b.moving;
        while (buf.length > 2 && buf[1].t < renderTime - 1000) buf.shift();
      }

      if (av.lastMoving) av.phase += dt * 10;
      av.rig.phase = av.phase;
      const sw = av.lastMoving ? Math.sin(av.phase) : 0;
      if (av.actT > 0) av.actT = Math.max(0, av.actT - dt);
      const swingPr = av.actT > 0 && !av.ranged ? 1 - av.actT / av.actDur : -1;
      heroPose(av.rig, dt, av.lastMoving, sw, swingPr, av.ranged);
      if (av.ranged && av.actT > 0) {
        av.rig.handR.rotation.x -= Math.sin((1 - av.actT / av.actDur) * Math.PI) * 0.25; // отдача
      }

      if (av.flash > 0) {
        av.flash = Math.max(0, av.flash - dt);
        av.flashMat.opacity = (av.flash > 0.25 ? 1 : av.flash / 0.25) * 0.45;
      } else if (av.flashMat.opacity > 0) {
        av.flashMat.opacity = 0;
      }
      if (av.shield.visible) av.shield.scale.setScalar(1 + Math.sin(renderTime * 0.004) * 0.05);
    }
    for (let i = this.ghosts.length - 1; i >= 0; i--) {
      const gh = this.ghosts[i];
      gh.t -= dt;
      if (gh.t <= 0) {
        this.scene.remove(gh.group);
        disposeObject(gh.group);
        this.ghosts.splice(i, 1);
      }
    }
  }
}
