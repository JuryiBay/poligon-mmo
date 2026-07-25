// Лодки и странствующий торговец: воксельные модели, интерполяция к серверу.
import * as THREE from 'three';
import { WATER_LEVEL, terrainH, type NetBoat, type NetTrader } from '@p7/shared';
import { makeVoxMesh } from './voxmesh.js';
import { makeHeroRig, heroPose, setHeroGear, type HeroRig } from './voxrigs.js';
import { disposeObject } from './dispose.js';

interface BoatView {
  group: THREE.Group;
  paddleL: THREE.Group;
  paddleR: THREE.Group;
  tx: number; tz: number; tyaw: number;
  moving: boolean;
  phase: number;
}

export class Boats {
  private views = new Map<number, BoatView>();
  constructor(private scene: THREE.Scene) {}

  sync(list: NetBoat[]): void {
    const seen = new Set<number>();
    for (const b of list) {
      seen.add(b.id);
      let v = this.views.get(b.id);
      if (!v) {
        const group = new THREE.Group();
        const hull = makeVoxMesh('boat', 0.09);
        group.add(hull);
        const mkPaddle = (side: number): THREE.Group => {
          const p = new THREE.Group();
          const m = makeVoxMesh('tool-paddle', 0.055);
          m.rotation.z = side * 0.5;
          m.position.set(side * 0.5, 0.25, 0);
          p.add(m);
          p.position.set(side * 0.42, 0.35, 0.1);
          group.add(p);
          return p;
        };
        v = {
          group, paddleL: mkPaddle(-1), paddleR: mkPaddle(1),
          tx: b.x, tz: b.z, tyaw: b.yaw, moving: false, phase: 0,
        };
        v.group.position.set(b.x, WATER_LEVEL - 0.06, b.z);
        v.group.rotation.y = b.yaw;
        this.scene.add(v.group);
        this.views.set(b.id, v);
      }
      v.moving = Math.hypot(b.x - v.tx, b.z - v.tz) > 0.02 || v.moving;
      v.tx = b.x; v.tz = b.z; v.tyaw = b.yaw;
      // вёсла видны только с гребцом
      const crewed = !!b.driver;
      v.paddleL.visible = crewed;
      v.paddleR.visible = crewed;
    }
    for (const [id, v] of this.views) {
      if (!seen.has(id)) {
        this.scene.remove(v.group);
        disposeObject(v.group);
        this.views.delete(id);
      }
    }
  }

  /** Интерполированная позиция лодки (для посадки своей камеры). */
  viewPos(id: number): { x: number; z: number; yaw: number } | null {
    const v = this.views.get(id);
    if (!v) return null;
    return { x: v.group.position.x, z: v.group.position.z, yaw: v.group.rotation.y };
  }

  /** Ближайшая лодка в радиусе r (для подсказки «сесть»). */
  nearest(x: number, z: number, r: number): number | null {
    let best: number | null = null;
    let bd = r;
    for (const [id, v] of this.views) {
      const d = Math.hypot(v.group.position.x - x, v.group.position.z - z);
      if (d < bd) { bd = d; best = id; }
    }
    return best;
  }

  update(dt: number): void {
    const k = Math.min(1, dt * 8);
    for (const v of this.views.values()) {
      const p = v.group.position;
      const moving = Math.hypot(v.tx - p.x, v.tz - p.z) > 0.04;
      p.x += (v.tx - p.x) * k;
      p.z += (v.tz - p.z) * k;
      p.y = WATER_LEVEL - 0.06 + Math.sin(performance.now() / 700 + v.tx) * 0.03;
      let dy = v.tyaw - v.group.rotation.y;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      v.group.rotation.y += dy * k;
      v.group.rotation.z = Math.sin(performance.now() / 900 + v.tz) * 0.02;
      if (moving) v.phase += dt * 6;
      const sw = moving ? Math.sin(v.phase) * 0.55 : 0;
      v.paddleL.rotation.x = sw;
      v.paddleR.rotation.x = -sw;
    }
  }
}

/** Странствующий торговец: воксельный NPC с большим рюкзаком. */
export class Trader {
  private rig: HeroRig | null = null;
  private group: THREE.Group | null = null;
  private tx = 0; private tz = 0; private tyaw = 0;
  private phase = 0;

  constructor(private scene: THREE.Scene) {}

  sync(t: NetTrader | null): void {
    if (!t) return;
    if (!this.rig) {
      this.rig = makeHeroRig();
      setHeroGear(this.rig, 'hjpb'); // тепло одет
      this.rig.back.scale.setScalar(1.7); // ОГРОМНЫЙ рюкзак
      const g = new THREE.Group();
      g.add(this.rig.group);
      // неймтег
      const cv = document.createElement('canvas');
      cv.width = 256; cv.height = 64;
      const ctx = cv.getContext('2d')!;
      ctx.font = '700 30px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffd77a';
      ctx.shadowColor = '#000'; ctx.shadowBlur = 6;
      ctx.fillText('🎒 Торговец', 128, 40);
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), transparent: true }));
      sp.scale.set(2.2, 0.55, 1);
      sp.position.y = 2.15;
      g.add(sp);
      this.group = g;
      this.scene.add(g);
      g.position.set(t.x, Math.max(terrainH(t.x, t.z), WATER_LEVEL), t.z);
    }
    this.tx = t.x; this.tz = t.z; this.tyaw = t.yaw;
  }

  pos(): { x: number; z: number } | null {
    return this.group ? { x: this.group.position.x, z: this.group.position.z } : null;
  }

  update(dt: number): void {
    if (!this.group || !this.rig) return;
    const p = this.group.position;
    const k = Math.min(1, dt * 6);
    const moving = Math.hypot(this.tx - p.x, this.tz - p.z) > 0.06;
    p.x += (this.tx - p.x) * k;
    p.z += (this.tz - p.z) * k;
    p.y = Math.max(terrainH(p.x, p.z), WATER_LEVEL);
    let dy = this.tyaw - this.group.rotation.y;
    while (dy > Math.PI) dy -= Math.PI * 2;
    while (dy < -Math.PI) dy += Math.PI * 2;
    this.group.rotation.y += dy * k;
    if (moving) this.phase += dt * 8;
    this.rig.phase = this.phase;
    heroPose(this.rig, dt, moving, moving ? Math.sin(this.phase) : 0, -1, false);
  }
}
