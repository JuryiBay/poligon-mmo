// Визуальный мир: рельеф/лес из общего детерминированного кода + ориентиры.
// День/ночь считаются от СЕРВЕРНОГО времени — у всех игроков одно небо.
import * as THREE from 'three';
import { terrainH, generatePlacements, nightK, type Placement, type PlacementKind } from '@p7/shared';

// день/ночь считаются в @p7/shared — сервер и клиент видят одно небо
export { nightK } from '@p7/shared';

interface NodeVisual {
  obj: THREE.Object3D;
  kind: PlacementKind;
  baseScale: THREE.Vector3;
  baseRotZ: number;
}

interface NodeAnim {
  id: number;
  type: 'shake' | 'fall' | 'respawn';
  t: number;
}

export class World {
  readonly scene = new THREE.Scene();
  readonly placements: Placement[] = generatePlacements();
  /** Отладка: форс времени суток (0 день … 1 ночь), null = серверное время. */
  forcedNight: number | null = null;
  private nodeVisuals = new Map<number, NodeVisual>();
  private anims: NodeAnim[] = [];
  private stars!: THREE.Points;
  private sparks!: THREE.Points;
  private sparkSeeds!: Float32Array;
  private smoke: THREE.Mesh[] = [];
  private sun: THREE.DirectionalLight;
  private hemi: THREE.HemisphereLight;
  private water: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>;
  private starMat: THREE.PointsMaterial;
  private fireLight: THREE.PointLight;
  private flameOuter: THREE.Mesh<THREE.ConeGeometry, THREE.MeshBasicMaterial>;
  private flameInner: THREE.Mesh<THREE.ConeGeometry, THREE.MeshBasicMaterial>;
  private beacon: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;

  private DAY = {
    sky: new THREE.Color('#a9c3ce'), fogNear: 55, fogFar: 190,
    sunColor: new THREE.Color('#ffe2b8'), sunInt: 2.4, sunPos: new THREE.Vector3(45, 38, 22),
    hemiInt: 0.75, stars: 0, fire: 14, water: new THREE.Color('#2e4a52'),
  };
  private NIGHT = {
    sky: new THREE.Color('#0a1322'), fogNear: 30, fogFar: 150,
    sunColor: new THREE.Color('#8fb4d8'), sunInt: 0.4, sunPos: new THREE.Vector3(-38, 42, -15),
    hemiInt: 0.24, stars: 0.9, fire: 55, water: new THREE.Color('#0d1c24'),
  };

  constructor(shadows: boolean) {
    this.scene.fog = new THREE.Fog(this.DAY.sky.clone(), 55, 190);
    this.scene.background = this.DAY.sky.clone();

    this.hemi = new THREE.HemisphereLight('#bcd2de', '#33473a', 0.75);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight('#ffe2b8', 2.4);
    this.sun.position.copy(this.DAY.sunPos);
    if (shadows) {
      this.sun.castShadow = true;
      this.sun.shadow.mapSize.set(2048, 2048);
      Object.assign(this.sun.shadow.camera, { left: -50, right: 50, top: 50, bottom: -50, far: 170 });
    }
    this.scene.add(this.sun);

    this.buildTerrain(shadows);
    this.water = this.buildWater();
    this.buildForest(shadows);
    this.buildMountains();
    this.starMat = this.buildStars();
    const fire = this.buildLandmarks(shadows);
    this.fireLight = fire.light;
    this.flameOuter = fire.outer;
    this.flameInner = fire.inner;
    this.beacon = fire.beacon;
  }

  private buildTerrain(shadows: boolean): void {
    const geo = new THREE.PlaneGeometry(120, 120, 72, 72);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) pos.setY(i, terrainH(pos.getX(i), pos.getZ(i)));
    const flat = geo.toNonIndexed();
    flat.computeVertexNormals();

    const p = flat.attributes.position;
    const colors = new Float32Array(p.count * 3);
    const c = new THREE.Color();
    const sand = new THREE.Color('#b3a274'), grass = new THREE.Color('#4a6b41');
    const dark = new THREE.Color('#31513a'), rock = new THREE.Color('#6d7a70');
    const snow = new THREE.Color('#cfd8d4');
    for (let f = 0; f < p.count; f += 3) {
      const h = (p.getY(f) + p.getY(f + 1) + p.getY(f + 2)) / 3;
      const zAvg = (p.getZ(f) + p.getZ(f + 1) + p.getZ(f + 2)) / 3;
      if (h < 0.85) c.copy(sand);
      else if (h < 3.2) c.copy(grass).lerp(dark, (h - 0.85) / 2.35);
      else if (h < 4.6) c.copy(dark).lerp(rock, (h - 3.2) / 1.4);
      else c.copy(rock).lerp(snow, Math.min(1, (h - 4.6) / 1.2));
      if (zAvg < -14 && h > 1.2) c.lerp(snow, Math.min(0.55, (-zAvg - 14) / 18));
      const jit = 0.94 + Math.abs(Math.sin(f * 12.9898)) * 0.12;
      for (let v = 0; v < 3; v++) {
        colors[(f + v) * 3] = c.r * jit;
        colors[(f + v) * 3 + 1] = c.g * jit;
        colors[(f + v) * 3 + 2] = c.b * jit;
      }
    }
    flat.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const mesh = new THREE.Mesh(flat,
      new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 1 }));
    mesh.receiveShadow = shadows;
    this.scene.add(mesh);
  }

  private buildWater() {
    const water = new THREE.Mesh(
      new THREE.PlaneGeometry(500, 500),
      new THREE.MeshStandardMaterial({
        color: '#2e4a52', transparent: true, opacity: 0.86, roughness: 0.35, metalness: 0.1,
      })
    );
    water.rotation.x = -Math.PI / 2;
    water.position.y = 0.55;
    this.scene.add(water);
    return water;
  }

  private buildForest(shadows: boolean): void {
    const trunkMat = new THREE.MeshStandardMaterial({ color: '#5d4630', flatShading: true });
    const leafA = new THREE.MeshStandardMaterial({ color: '#2f5038', flatShading: true });
    const leafB = new THREE.MeshStandardMaterial({ color: '#3a5c40', flatShading: true });
    const leafSnow = new THREE.MeshStandardMaterial({ color: '#5f7a68', flatShading: true });
    const capSnow = new THREE.MeshStandardMaterial({ color: '#dbe4e0', flatShading: true });
    const rockMat = new THREE.MeshStandardMaterial({ color: '#77837a', flatShading: true });

    const bushMat = new THREE.MeshStandardMaterial({ color: '#3f6a3a', flatShading: true });
    const berryMat = new THREE.MeshStandardMaterial({ color: '#c9503e', flatShading: true });

    this.placements.forEach((pl, id) => {
      let obj: THREE.Object3D;
      if (pl.kind === 'bush') {
        const g = new THREE.Group();
        const body = new THREE.Mesh(new THREE.IcosahedronGeometry(0.65, 0), bushMat);
        body.scale.y = 0.62;
        body.position.y = 0.32;
        body.castShadow = shadows;
        g.add(body);
        for (let i = 0; i < 5; i++) {
          const berry = new THREE.Mesh(new THREE.SphereGeometry(0.055, 5, 5), berryMat);
          const a = (i / 5) * Math.PI * 2 + pl.rot;
          berry.position.set(Math.cos(a) * 0.45, 0.4 + (i % 2) * 0.16, Math.sin(a) * 0.45);
          g.add(berry);
        }
        g.scale.setScalar(pl.scale);
        g.rotation.y = pl.rot;
        g.position.set(pl.x, pl.y - 0.03, pl.z);
        obj = g;
        this.scene.add(obj);
        this.nodeVisuals.set(id, { obj, kind: pl.kind, baseScale: obj.scale.clone(), baseRotZ: obj.rotation.z });
        return;
      }
      if (pl.kind === 'rock') {
        const rk = new THREE.Mesh(new THREE.IcosahedronGeometry(0.4 + pl.scale, 0), rockMat);
        rk.scale.y = 0.6 + (pl.scale % 0.5);
        rk.rotation.set(pl.rot, pl.rot * 2, pl.rot * 0.5);
        rk.position.set(pl.x, pl.y, pl.z);
        rk.castShadow = shadows;
        obj = rk;
      } else {
        const g = new THREE.Group();
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.22, 1.1, 5), trunkMat);
        trunk.position.y = 0.55;
        g.add(trunk);
        const leaf = pl.kind === 'pineSnow' ? leafSnow : (pl.rot > Math.PI ? leafA : leafB);
        const tiers: Array<[number, number, number]> = [[1.35, 1.7, 1.35], [1.05, 1.5, 2.35], [0.7, 1.3, 3.25]];
        for (const [r, h, y] of tiers) {
          const cone = new THREE.Mesh(new THREE.ConeGeometry(r, h, 6), leaf);
          cone.position.y = y;
          cone.castShadow = shadows;
          g.add(cone);
        }
        if (pl.kind === 'pineSnow') {
          const cap = new THREE.Mesh(new THREE.ConeGeometry(0.55, 0.7, 6), capSnow);
          cap.position.y = 3.75;
          g.add(cap);
        }
        g.scale.setScalar(pl.scale);
        g.rotation.y = pl.rot;
        g.position.set(pl.x, pl.y - 0.05, pl.z);
        obj = g;
      }
      this.scene.add(obj);
      this.nodeVisuals.set(id, {
        obj, kind: pl.kind, baseScale: obj.scale.clone(), baseRotZ: obj.rotation.z,
      });
    });
  }

  // ── анимации нод добычи ─────────────────────────────────────
  shakeNode(id: number): void {
    if (this.nodeVisuals.has(id)) this.anims.push({ id, type: 'shake', t: 0 });
  }

  /** Нода выбита: дерево падает, камень рассыпается. instant — без анимации. */
  depleteNode(id: number, instant = false): void {
    const v = this.nodeVisuals.get(id);
    if (!v) return;
    if (instant) { v.obj.visible = false; return; }
    this.anims = this.anims.filter((a) => a.id !== id);
    this.anims.push({ id, type: 'fall', t: 0 });
  }

  respawnNode(id: number): void {
    const v = this.nodeVisuals.get(id);
    if (!v) return;
    this.anims = this.anims.filter((a) => a.id !== id);
    v.obj.visible = true;
    v.obj.rotation.z = v.baseRotZ;
    this.anims.push({ id, type: 'respawn', t: 0 });
  }

  private stepAnims(dt: number): void {
    const done: NodeAnim[] = [];
    for (const a of this.anims) {
      const v = this.nodeVisuals.get(a.id);
      if (!v) { done.push(a); continue; }
      a.t += dt;
      if (a.type === 'shake') {
        const k = Math.min(a.t / 0.2, 1);
        const pulse = 1 + Math.sin(k * Math.PI * 3) * 0.07 * (1 - k);
        v.obj.scale.copy(v.baseScale).multiplyScalar(pulse);
        if (k >= 1) { v.obj.scale.copy(v.baseScale); done.push(a); }
      } else if (a.type === 'fall') {
        const k = Math.min(a.t / 0.9, 1);
        if (v.kind === 'rock' || v.kind === 'bush') {
          v.obj.scale.copy(v.baseScale).multiplyScalar(Math.max(0.02, 1 - k));
        } else {
          v.obj.rotation.z = v.baseRotZ + k * k * 1.5; // валится с ускорением
        }
        if (k >= 1) {
          v.obj.visible = false;
          v.obj.rotation.z = v.baseRotZ;
          v.obj.scale.copy(v.baseScale);
          done.push(a);
        }
      } else {
        const k = Math.min(a.t / 0.45, 1);
        const e = 1 - Math.pow(1 - k, 3);
        v.obj.scale.copy(v.baseScale).multiplyScalar(Math.max(0.02, e));
        if (k >= 1) { v.obj.scale.copy(v.baseScale); done.push(a); }
      }
    }
    if (done.length) this.anims = this.anims.filter((a) => !done.includes(a));
  }

  private buildMountains(): void {
    const mtn = new THREE.MeshStandardMaterial({ color: '#48565c', flatShading: true });
    const cap = new THREE.MeshStandardMaterial({ color: '#d7e0dd', flatShading: true });
    const list: Array<[number, number, number, number]> = [
      [-95, -60, 22, 26], [-60, -105, 30, 34], [30, -115, 26, 30], [95, -70, 20, 24], [120, 10, 16, 20],
    ];
    for (const [x, z, r, h] of list) {
      const m = new THREE.Mesh(new THREE.ConeGeometry(r, h, 7), mtn);
      m.position.set(x, h / 2 - 3, z);
      this.scene.add(m);
      const cp = new THREE.Mesh(new THREE.ConeGeometry(r * 0.34, h * 0.3, 7), cap);
      cp.position.set(x, h - h * 0.16 - 3, z);
      this.scene.add(cp);
    }
  }

  private buildStars(): THREE.PointsMaterial {
    const geo = new THREE.BufferGeometry();
    const pts: number[] = [];
    for (let i = 0; i < 450; i++) {
      const a = (i * 2.399963) % (Math.PI * 2); // золотой угол — равномерно и детерминированно
      const e = ((i * 73) % 100) / 100 * Math.PI * 0.48;
      const R = 190;
      pts.push(Math.cos(a) * Math.cos(e) * R, Math.sin(e) * R + 5, Math.sin(a) * Math.cos(e) * R);
    }
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const mat = new THREE.PointsMaterial({ color: '#cfe2ff', size: 0.9, transparent: true, opacity: 0 });
    this.stars = new THREE.Points(geo, mat);
    this.stars.visible = false;
    this.scene.add(this.stars);
    return mat;
  }

  /** Ориентиры: недострой-база, костёр, радиовышка (как в концепте). */
  private buildLandmarks(shadows: boolean) {
    const wood = new THREE.MeshStandardMaterial({ color: '#8a6a42', flatShading: true, roughness: 0.9 });
    const woodDark = new THREE.MeshStandardMaterial({ color: '#6d5233', flatShading: true, roughness: 0.9 });
    const steel = new THREE.MeshStandardMaterial({ color: '#5a5f58', flatShading: true, metalness: 0.4, roughness: 0.6 });
    const rockMat = new THREE.MeshStandardMaterial({ color: '#77837a', flatShading: true });

    const box = (w: number, h: number, d: number, mat: THREE.Material) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.castShadow = shadows;
      m.receiveShadow = shadows;
      return m;
    };

    const base = new THREE.Group();
    const found = box(6.4, 0.5, 6.4, woodDark); found.position.y = 0.25; base.add(found);
    const wb = box(6.4, 3, 0.28, wood); wb.position.set(0, 2, -3.06); base.add(wb);
    const wl = box(0.28, 3, 6.4, wood); wl.position.set(-3.06, 2, 0); base.add(wl);
    const wr = box(0.28, 3, 6.4, wood); wr.position.set(3.06, 2, 0); base.add(wr);
    const fl = box(2.3, 3, 0.28, wood); fl.position.set(-2.05, 2, 3.06); base.add(fl);
    const fr = box(2.3, 3, 0.28, wood); fr.position.set(2.05, 2, 3.06); base.add(fr);
    const lin = box(1.8, 1.0, 0.28, wood); lin.position.set(0, 3.0, 3.06); base.add(lin);
    const door = box(1.15, 2.0, 0.12, woodDark); door.position.set(-0.28, 1.5, 3.45); door.rotation.y = -0.85; base.add(door);
    const ceil = box(6.4, 0.3, 3.2, woodDark); ceil.position.set(0, 3.65, -1.6); base.add(ceil);
    const w2 = box(6.4, 2.2, 0.28, wood); w2.position.set(0, 4.9, -3.06); base.add(w2);
    base.position.set(5, terrainH(5, 3) - 0.12, 3);
    this.scene.add(base);

    const fire = new THREE.Group();
    for (let i = 0; i < 7; i++) {
      const st = new THREE.Mesh(new THREE.IcosahedronGeometry(0.22, 0), rockMat);
      const a = (i / 7) * Math.PI * 2;
      st.position.set(Math.cos(a) * 0.75, 0.1, Math.sin(a) * 0.75);
      fire.add(st);
    }
    for (let i = 0; i < 3; i++) {
      const log = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 1.1, 5), woodDark);
      log.rotation.z = Math.PI / 2.4;
      log.rotation.y = (i / 3) * Math.PI * 2;
      log.position.y = 0.22;
      fire.add(log);
    }
    const outer = new THREE.Mesh(
      new THREE.ConeGeometry(0.42, 1.15, 6),
      new THREE.MeshBasicMaterial({ color: '#ff7a26', transparent: true, opacity: 0.85 }));
    outer.position.y = 0.75; fire.add(outer);
    const inner = new THREE.Mesh(
      new THREE.ConeGeometry(0.22, 0.7, 6),
      new THREE.MeshBasicMaterial({ color: '#ffd66b' }));
    inner.position.y = 0.62; fire.add(inner);
    const light = new THREE.PointLight('#ff9a3d', 14, 22, 2);
    light.position.y = 1.1; fire.add(light);

    // искры: летят вверх и гаснут
    const sparkGeo = new THREE.BufferGeometry();
    const sparkN = 40;
    const sparkPos = new Float32Array(sparkN * 3);
    this.sparkSeeds = new Float32Array(sparkN * 2);
    for (let i = 0; i < sparkN; i++) {
      this.sparkSeeds[i * 2] = Math.random() * Math.PI * 2;      // фаза
      this.sparkSeeds[i * 2 + 1] = 0.5 + Math.random() * 0.9;    // скорость
    }
    sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
    this.sparks = new THREE.Points(sparkGeo,
      new THREE.PointsMaterial({ color: '#ffb050', size: 0.09, transparent: true, opacity: 0.9 }));
    this.sparks.position.y = 0.6;
    fire.add(this.sparks);

    // дым: три поднимающихся клуба
    const smokeMat = new THREE.MeshBasicMaterial({ color: '#5a6058', transparent: true, opacity: 0.25, depthWrite: false });
    for (let i = 0; i < 3; i++) {
      const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(0.22, 0), smokeMat.clone());
      puff.userData.phase = i / 3;
      this.smoke.push(puff);
      fire.add(puff);
    }

    fire.position.set(9.5, terrainH(9.5, 7.5), 7.5);
    this.scene.add(fire);

    const tower = new THREE.Group();
    const TH = 11;
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const bx = Math.cos(a) * 1.5, bz = Math.sin(a) * 1.5;
      const tx = Math.cos(a) * 0.35, tz = Math.sin(a) * 0.35;
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.1, TH + 0.4, 5), steel);
      leg.position.set((bx + tx) / 2, TH / 2, (bz + tz) / 2);
      leg.rotation.z = -Math.atan2(bx - tx, TH);
      leg.rotation.x = Math.atan2(bz - tz, TH);
      tower.add(leg);
    }
    [2.8, 5.6, 8.4].forEach((y, i) => {
      const w = 2.4 - i * 0.62;
      const ring = new THREE.Mesh(new THREE.BoxGeometry(w, 0.09, w), steel);
      ring.position.y = y;
      tower.add(ring);
    });
    const cab = box(0.9, 0.7, 0.9, steel); cab.position.y = TH + 0.3; tower.add(cab);
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.14, 6, 6),
      new THREE.MeshBasicMaterial({ color: '#ff2a1e' }));
    beacon.position.y = TH + 3.0; tower.add(beacon);
    tower.position.set(-13, terrainH(-13, -9) - 0.2, -9);
    this.scene.add(tower);

    return { light, outer, inner, beacon };
  }

  /** Обновление атмосферы, огней и анимаций. t — секунды локально, serverNow — мс сервера. */
  update(t: number, dt: number, serverNow: number): void {
    this.stepAnims(dt);
    const k = this.forcedNight ?? nightK(serverNow);
    const bg = this.scene.background as THREE.Color;
    bg.copy(this.DAY.sky).lerp(this.NIGHT.sky, k);
    const fog = this.scene.fog as THREE.Fog;
    fog.color.copy(bg);
    fog.near = THREE.MathUtils.lerp(this.DAY.fogNear, this.NIGHT.fogNear, k);
    fog.far = THREE.MathUtils.lerp(this.DAY.fogFar, this.NIGHT.fogFar, k);
    this.sun.color.copy(this.DAY.sunColor).lerp(this.NIGHT.sunColor, k);
    this.sun.intensity = THREE.MathUtils.lerp(this.DAY.sunInt, this.NIGHT.sunInt, k);
    this.sun.position.copy(this.DAY.sunPos).lerp(this.NIGHT.sunPos, k);
    this.hemi.intensity = THREE.MathUtils.lerp(this.DAY.hemiInt, this.NIGHT.hemiInt, k);
    this.starMat.opacity = THREE.MathUtils.lerp(this.DAY.stars, this.NIGHT.stars, k);
    this.stars.visible = this.starMat.opacity > 0.03;
    this.water.material.color.copy(this.DAY.water).lerp(this.NIGHT.water, k);
    this.water.position.y = 0.55 + Math.sin(t * 0.5) * 0.045; // прилив дышит

    // искры костра — вверх по спирали, зацикленно
    const sp = this.sparks.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < sp.count; i++) {
      const phase = this.sparkSeeds[i * 2];
      const speed = this.sparkSeeds[i * 2 + 1];
      const life = ((t * speed + phase) % 1.6) / 1.6;
      const rr = 0.12 + life * 0.25;
      sp.setXYZ(i,
        Math.cos(phase * 7 + t * 2 + life * 4) * rr,
        life * 2.2,
        Math.sin(phase * 7 + t * 2 + life * 4) * rr);
    }
    sp.needsUpdate = true;
    // дым поднимается и рассеивается
    for (const puff of this.smoke) {
      const ph = puff.userData.phase as number;
      const life = ((t * 0.25 + ph) % 1);
      puff.position.set(Math.sin(t + ph * 9) * 0.15 * life, 0.9 + life * 3.2, 0);
      puff.scale.setScalar(0.6 + life * 2.4);
      (puff.material as THREE.MeshBasicMaterial).opacity = 0.22 * (1 - life);
    }

    const flick = 1 + Math.sin(t * 11) * 0.12 + Math.sin(t * 23 + 1) * 0.08;
    this.fireLight.intensity = THREE.MathUtils.lerp(this.DAY.fire, this.NIGHT.fire, k) * flick;
    this.flameOuter.scale.set(flick, 1 + Math.sin(t * 9) * 0.18, flick);
    this.flameInner.scale.setScalar(1 + Math.sin(t * 14 + 2) * 0.2);
    this.beacon.material.color.setHex(Math.sin(t * 2.5) > 0 ? 0xff2a1e : 0x3a0e0a);
  }
}
