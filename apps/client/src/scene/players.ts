// Чужие игроки: low-poly аватар, походка, неймтег, интерполяция снапшотов.
import * as THREE from 'three';
import type { NetPlayer } from '@p7/shared';
import { disposeObject } from './dispose.js';

interface SnapPoint {
  t: number;
  x: number; y: number; z: number;
  yaw: number;
  moving: boolean;
}

interface Avatar {
  group: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  armL: THREE.Group;
  armR: THREE.Group;
  phase: number;
  buffer: SnapPoint[];
  lastMoving: boolean;
  baseColor: THREE.Color;
  torsoMat: THREE.MeshStandardMaterial;
  pantsMat: THREE.MeshStandardMaterial;
  hatMesh: THREE.Mesh;
  bootL: THREE.Mesh;
  bootR: THREE.Mesh;
  gearStr: string;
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
  const color = new THREE.Color(p.color);
  const colorDark = color.clone().multiplyScalar(0.7);
  const bodyMat = new THREE.MeshStandardMaterial({ color, flatShading: true });
  const limbMat = new THREE.MeshStandardMaterial({ color: colorDark, flatShading: true });
  const pantsMat = new THREE.MeshStandardMaterial({ color: '#3a3f3a', flatShading: true });
  const skinMat = new THREE.MeshStandardMaterial({ color: '#d9b48f', flatShading: true });

  const box = (w: number, h: number, d: number, mat: THREE.Material, x = 0, y = 0, z = 0) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = shadows;
    return m;
  };

  const group = new THREE.Group();
  group.add(box(0.46, 0.56, 0.26, bodyMat, 0, 1.08));      // корпус
  group.add(box(0.3, 0.3, 0.3, skinMat, 0, 1.52));          // голова
  const hatMesh = box(0.36, 0.16, 0.36,
    new THREE.MeshStandardMaterial({ color: '#6b4f35', flatShading: true }), 0, 1.72);
  hatMesh.visible = false;                                   // ушанка — когда надета
  group.add(hatMesh);
  const bootMat = new THREE.MeshStandardMaterial({ color: '#3a2e20', flatShading: true });
  const bootL = box(0.17, 0.14, 0.22, bootMat, -0.13, 0.07, 0.02);
  const bootR = box(0.17, 0.14, 0.22, bootMat, 0.13, 0.07, 0.02);
  bootL.visible = false;
  bootR.visible = false;
  group.add(bootL, bootR);

  const mkLimb = (x: number, y: number, h: number, mat: THREE.Material) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, y, 0);
    pivot.add(box(0.14, h, 0.14, mat, 0, -h / 2));
    group.add(pivot);
    return pivot;
  };
  const legL = mkLimb(-0.13, 0.8, 0.8, pantsMat);
  const legR = mkLimb(0.13, 0.8, 0.8, pantsMat);
  const armL = mkLimb(-0.3, 1.3, 0.62, limbMat);
  const armR = mkLimb(0.3, 1.3, 0.62, limbMat);

  group.add(makeNameSprite(p.name));
  return {
    group, legL, legR, armL, armR, phase: 0, buffer: [], lastMoving: false,
    baseColor: color, torsoMat: bodyMat, pantsMat, hatMesh, bootL, bootR, gearStr: '',
  };
}

export class RemotePlayers {
  private avatars = new Map<string, Avatar>();

  constructor(private scene: THREE.Scene, private shadows: boolean) {}

  get count(): number { return this.avatars.size; }

  /** Позиции чужих аватаров (для e2e-проверок). */
  positions(): Array<{ id: string; x: number; y: number; z: number }> {
    return Array.from(this.avatars.entries()).map(([id, av]) => ({
      id, x: av.group.position.x, y: av.group.position.y, z: av.group.position.z,
    }));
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
    if (av) { this.scene.remove(av.group); disposeObject(av.group); this.avatars.delete(id); }
  }

  onSnap(time: number, players: NetPlayer[], selfId: string): void {
    for (const p of players) {
      if (p.id === selfId) continue;
      let av = this.avatars.get(p.id);
      if (!av) { this.add(p); av = this.avatars.get(p.id)!; }
      av.buffer.push({ t: time, x: p.x, y: p.y, z: p.z, yaw: p.yaw, moving: p.moving });
      const g = p.g ?? '';
      if (g !== av.gearStr) {
        av.gearStr = g;
        av.hatMesh.visible = g.includes('h');
        av.bootL.visible = g.includes('b');
        av.bootR.visible = g.includes('b');
        av.torsoMat.color.set(g.includes('j') ? '#4a5240' : `#${av.baseColor.getHexString()}`);
        av.pantsMat.color.set(g.includes('p') ? '#5b4a33' : '#3a3f3a');
      }
      if (av.buffer.length > 40) av.buffer.splice(0, av.buffer.length - 40);
    }
  }

  /** renderTime — серверное время минус задержка интерполяции. */
  update(renderTime: number, dt: number): void {
    for (const av of this.avatars.values()) {
      const buf = av.buffer;
      if (buf.length === 0) continue;

      let a = buf[0], b = buf[buf.length - 1];
      for (let i = buf.length - 1; i >= 0; i--) {
        if (buf[i].t <= renderTime) { a = buf[i]; b = buf[Math.min(i + 1, buf.length - 1)]; break; }
      }
      const span = b.t - a.t;
      const k = span > 0 ? Math.min(1, Math.max(0, (renderTime - a.t) / span)) : 1;
      if (Math.hypot(b.x - a.x, b.z - a.z) > 8) {
        av.group.position.set(b.x, b.y, b.z); // респавн/телепорт — без скольжения
      } else {
        av.group.position.set(
          a.x + (b.x - a.x) * k,
          a.y + (b.y - a.y) * k,
          a.z + (b.z - a.z) * k,
        );
      }
      // кратчайший поворот по yaw
      let dy = b.yaw - a.yaw;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      av.group.rotation.y = a.yaw + dy * k;

      av.lastMoving = b.moving;
      if (av.lastMoving) av.phase += dt * 9;
      const swing = av.lastMoving ? Math.sin(av.phase) * 0.6 : 0;
      const target = av.lastMoving ? swing : 0;
      av.legL.rotation.x += (target - av.legL.rotation.x) * Math.min(1, dt * 14);
      av.legR.rotation.x += (-target - av.legR.rotation.x) * Math.min(1, dt * 14);
      av.armL.rotation.x += (-target * 0.7 - av.armL.rotation.x) * Math.min(1, dt * 14);
      av.armR.rotation.x += (target * 0.7 - av.armR.rotation.x) * Math.min(1, dt * 14);

      // отстающие в буфере — чистим прошлое
      while (buf.length > 2 && buf[1].t < renderTime - 1000) buf.shift();
    }
  }
}
