// АВИАСБРОС: падающий на парашюте ящик + дым-столб на месте приземления,
// пока лут-мешок жив. Маркер для карт отдаёт активную точку.
import * as THREE from 'three';
import { terrainH } from '@p7/shared';

interface Drop {
  bagId: number;
  x: number;
  z: number;
  landAt: number;
  crate: THREE.Group;
  chute: THREE.Group;
  smoke: THREE.Group;
  puffs: Array<{ sp: THREE.Sprite; seed: number }>;
  landed: boolean;
}

function smokeTexture(): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = 64; cv.height = 64;
  const ctx = cv.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
  g.addColorStop(0, 'rgba(230,90,40,0.85)');
  g.addColorStop(0.55, 'rgba(160,60,30,0.45)');
  g.addColorStop(1, 'rgba(120,40,20,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(cv);
}

export class Airdrops {
  private drops = new Map<number, Drop>();
  private tex = smokeTexture();

  constructor(private scene: THREE.Scene) {}

  /** Анонс: ящик начинает спуск, приземлится в landAt (серверное время). */
  spawn(x: number, z: number, landAt: number, bagId: number): void {
    if (this.drops.has(bagId)) return;
    const crate = new THREE.Group();
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(0.9, 0.9, 0.9),
      new THREE.MeshLambertMaterial({ color: '#5c6b3c' }));
    box.position.y = 0.45;
    crate.add(box);
    const stripe = new THREE.Mesh(
      new THREE.BoxGeometry(0.94, 0.18, 0.94),
      new THREE.MeshLambertMaterial({ color: '#9c3026' }));
    stripe.position.y = 0.45;
    crate.add(stripe);

    const chute = new THREE.Group();
    const canopy = new THREE.Mesh(
      new THREE.ConeGeometry(2.2, 1.6, 8, 1, true),
      new THREE.MeshLambertMaterial({ color: '#c9c2ae', side: THREE.DoubleSide }));
    canopy.rotation.x = Math.PI;
    canopy.position.y = 3.6;
    chute.add(canopy);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const pts = [new THREE.Vector3(Math.cos(a) * 1.7, 2.9, Math.sin(a) * 1.7), new THREE.Vector3(0, 0.9, 0)];
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: '#8a8272' }));
      chute.add(line);
    }
    crate.add(chute);

    const smoke = new THREE.Group();
    const puffs: Array<{ sp: THREE.Sprite; seed: number }> = [];
    for (let i = 0; i < 26; i++) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this.tex, transparent: true, opacity: 0, depthWrite: false,
      }));
      const s = 1.6 + Math.random() * 2.2;
      sp.scale.set(s, s, 1);
      smoke.add(sp);
      puffs.push({ sp, seed: Math.random() * 100 });
    }
    smoke.visible = false;

    crate.position.set(x, terrainH(x, z) + 120, z);
    smoke.position.set(x, terrainH(x, z), z);
    this.scene.add(crate);
    this.scene.add(smoke);
    this.drops.set(bagId, { bagId, x, z, landAt, crate, chute, smoke, puffs, landed: false });
  }

  /** Активные точки сброса (для маркеров на картах). */
  markers(): Array<{ x: number; z: number }> {
    return Array.from(this.drops.values()).map((d) => ({ x: d.x, z: d.z }));
  }

  /** serverNow — серверное время; bagAlive — жив ли мешок с этим id. */
  update(serverNow: number, t: number, bagAlive: (id: number) => boolean): void {
    for (const [id, d] of this.drops) {
      const ground = terrainH(d.x, d.z);
      if (!d.landed) {
        const left = Math.max(0, d.landAt - serverNow);
        const k = Math.min(1, 1 - left / 12_000);
        d.crate.position.y = ground + (1 - k) * 120;
        d.crate.rotation.y = t * 0.4;
        d.crate.position.x = d.x + Math.sin(t * 0.9 + id) * 0.6 * (1 - k);
        d.crate.position.z = d.z + Math.cos(t * 0.7 + id) * 0.6 * (1 - k);
        if (left <= 0) {
          d.landed = true;
          this.scene.remove(d.crate); // дальше ящик = штатный лут-мешок с сервера
          d.smoke.visible = true;
        }
        continue;
      }
      // дым-столб живёт, пока мешок не разграблен/не истёк
      if (!bagAlive(id)) {
        this.scene.remove(d.smoke);
        this.drops.delete(id);
        continue;
      }
      for (let i = 0; i < d.puffs.length; i++) {
        const { sp, seed } = d.puffs[i];
        const ph = ((t * 0.55 + seed + i * 0.37) % 6) / 6; // 0..1 вверх по столбу
        sp.position.set(
          Math.sin(seed + ph * 9) * (0.4 + ph * 1.4),
          0.5 + ph * 26,
          Math.cos(seed * 2 + ph * 7) * (0.4 + ph * 1.4),
        );
        (sp.material as THREE.SpriteMaterial).opacity = 0.75 * (1 - ph) + 0.08;
        const sc = (1.6 + ph * 5.5);
        sp.scale.set(sc, sc, 1);
      }
    }
  }
}
