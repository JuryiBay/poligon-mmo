// Дымовая завеса: густое объёмное облако из мягких спрайт-клубов.
// Раздувается за ~1с, держится, затем рассеивается (подъём + затухание).
import * as THREE from 'three';
import { SMOKE_RADIUS } from '@p7/shared';
import { disposeObject } from './dispose.js';

let puffTex: THREE.Texture | null = null;
function smokeTexture(): THREE.Texture {
  if (puffTex) return puffTex;
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const ctx = cv.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 3, 64, 64, 62);
  g.addColorStop(0, 'rgba(214,216,216,0.98)');
  g.addColorStop(0.45, 'rgba(176,180,180,0.6)');
  g.addColorStop(1, 'rgba(150,154,154,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(64, 64, 62, 0, Math.PI * 2);
  ctx.fill();
  puffTex = new THREE.CanvasTexture(cv);
  return puffTex;
}

interface Puff { sp: THREE.Sprite; ox: number; oy: number; oz: number; spin: number; base: number; }
interface Cloud { group: THREE.Group; puffs: Puff[]; born: number; until: number; }

export class SmokeField {
  private clouds: Cloud[] = [];
  constructor(private scene: THREE.Scene) {}

  /** now/until — в серверном времени (для синхронного затухания у всех). */
  spawn(x: number, y: number, z: number, until: number, now: number): void {
    const tex = smokeTexture();
    const group = new THREE.Group();
    group.position.set(x, y, z);
    const puffs: Puff[] = [];
    const N = 44; // плотнее
    for (let i = 0; i < N; i++) {
      const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0, color: 0xb2b6b6 });
      const sp = new THREE.Sprite(mat);
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * SMOKE_RADIUS * 0.98;
      const ox = Math.cos(a) * r, oz = Math.sin(a) * r;
      const oy = (Math.random() - 0.12) * SMOKE_RADIUS * 0.8;
      const base = 3.4 + Math.random() * 3.2; // крупнее клубы
      sp.position.set(ox * 0.22, oy * 0.22, oz * 0.22); // старт кучно
      sp.scale.setScalar(base * 0.5);
      mat.rotation = Math.random() * Math.PI * 2;
      group.add(sp);
      puffs.push({ sp, ox, oy, oz, spin: (Math.random() - 0.5) * 0.6, base });
    }
    this.scene.add(group);
    this.clouds.push({ group, puffs, born: now, until });
  }

  update(now: number, dt: number): void {
    for (let i = this.clouds.length - 1; i >= 0; i--) {
      const c = this.clouds[i];
      const life = Math.max(1, c.until - c.born);
      const age = now - c.born;
      if (age > life + 300) { this.scene.remove(c.group); disposeObject(c.group); this.clouds.splice(i, 1); continue; }
      const grow = Math.min(1, age / 900);
      const fadeIn = Math.min(1, age / 450);
      const fadeOut = Math.min(1, Math.max(0, (age - (life - 1800)) / 1800));
      const op = Math.max(0, fadeIn * (1 - fadeOut)); // гуще — полная непрозрачность в пике
      for (const p of c.puffs) {
        p.sp.position.set(p.ox * grow, p.oy * grow + age * 0.00014 * SMOKE_RADIUS, p.oz * grow);
        p.sp.scale.setScalar(p.base * (0.5 + grow * 1.0));
        const m = p.sp.material as THREE.SpriteMaterial;
        m.opacity = op;
        m.rotation += p.spin * dt;
      }
    }
  }

  /** Для e2e: активные облака (кол-во клубов и непрозрачность в пике). */
  debug(): Array<{ x: number; y: number; z: number; puffs: number; opacity: number }> {
    return this.clouds.map((c) => ({
      x: Math.round(c.group.position.x * 10) / 10,
      y: Math.round(c.group.position.y * 10) / 10,
      z: Math.round(c.group.position.z * 10) / 10,
      puffs: c.puffs.length,
      opacity: Math.round(((c.puffs[0]?.sp.material as THREE.SpriteMaterial).opacity ?? 0) * 100) / 100,
    }));
  }
}
