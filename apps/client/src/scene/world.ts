// Визуальный мир: большой остров, лес через InstancedMesh (сотни деревьев —
// единицы draw-call'ов), день/ночь от серверного времени.
import * as THREE from 'three';
import { terrainH, generatePlacements, nightK, SNOW_Z, MONUMENTS, type Placement, type PlacementKind } from '@p7/shared';
import { loadProp } from './props.js';

export { nightK } from '@p7/shared';

// заброшенная техника старого мира: GLB-модель + целевая высота (м) для ноды-инстанса
const PROP_DEFS: Array<{ kind: PlacementKind; url: string; h: number }> = [
  { kind: 'wreck', url: '/models/broken-car.glb', h: 1.5 },
  { kind: 'barrel', url: '/models/barrel.glb', h: 1.0 },
  { kind: 'transformer', url: '/models/transformer.glb', h: 1.3 },
  { kind: 'powerpole', url: '/models/powerpole.glb', h: 4.2 },
  { kind: 'machine', url: '/models/machine.glb', h: 1.7 },
  { kind: 'enginewreck', url: '/models/enginewreck.glb', h: 1.1 },
  { kind: 'junkpile', url: '/models/junkpile.glb', h: 1.1 },
];
const PROP_KINDS = new Set<PlacementKind>(PROP_DEFS.map((d) => d.kind));

interface NodeInstance {
  kind: PlacementKind;
  x: number; y: number; z: number;
  rotY: number;
  scale: number;
  extraRotZ: number;
  extraScale: number;
  visible: boolean;
  slot: number; // индекс в инстанс-мешах своего вида
}

interface NodeAnim {
  id: number;
  type: 'shake' | 'fall' | 'respawn';
  t: number;
}

const M = new THREE.Matrix4();
const Q = new THREE.Quaternion();
const E = new THREE.Euler();
const V = new THREE.Vector3();

export class World {
  readonly scene = new THREE.Scene();
  readonly placements: Placement[] = generatePlacements();
  forcedNight: number | null = null;

  private nodes = new Map<number, NodeInstance>();
  private anims: NodeAnim[] = [];
  private im: Record<string, THREE.InstancedMesh> = {};
  private dirty = new Set<string>();

  private stars!: THREE.Points;
  private sparks!: THREE.Points;
  private sparkSeeds!: Float32Array;
  private smoke: THREE.Mesh[] = [];
  private monBeacons: THREE.Mesh[] = [];
  private sun: THREE.DirectionalLight;
  private sunAnchor = new THREE.Object3D();
  private hemi: THREE.HemisphereLight;
  private water!: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>;
  private starMat!: THREE.PointsMaterial;
  private moon!: THREE.Mesh;
  private moonMat!: THREE.MeshBasicMaterial;
  private moonHalo!: THREE.Mesh;
  private moonHaloMat!: THREE.MeshBasicMaterial;
  private fireLight!: THREE.PointLight;
  private flameOuter!: THREE.Mesh<THREE.ConeGeometry, THREE.MeshBasicMaterial>;
  private flameInner!: THREE.Mesh<THREE.ConeGeometry, THREE.MeshBasicMaterial>;
  private beacon!: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;

  private DAY = {
    sky: new THREE.Color('#a9c3ce'), fogNear: 100, fogFar: 580,
    sunColor: new THREE.Color('#ffe2b8'), sunInt: 2.4, sunPos: new THREE.Vector3(140, 120, 70),
    hemiInt: 0.95, stars: 0, fire: 14, water: new THREE.Color('#2e4a52'),
  };
  private NIGHT = {
    sky: new THREE.Color('#101a2c'), fogNear: 50, fogFar: 400,
    sunColor: new THREE.Color('#8fb4d8'), sunInt: 0.4, sunPos: new THREE.Vector3(-120, 130, -50),
    hemiInt: 0.34, stars: 0.9, fire: 55, water: new THREE.Color('#0d1c24'),
  };

  constructor(shadows: boolean, lowQ = false) {
    if (lowQ) {
      this.DAY.fogFar = 380;
      this.NIGHT.fogFar = 280;
    }
    this.scene.fog = new THREE.Fog(this.DAY.sky.clone(), this.DAY.fogNear, this.DAY.fogFar);
    this.scene.background = this.DAY.sky.clone();

    this.hemi = new THREE.HemisphereLight('#bcd2de', '#3c5244', 0.95);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight('#ffe2b8', 2.4);
    this.sun.position.copy(this.DAY.sunPos);
    if (shadows) {
      this.sun.castShadow = true;
      this.sun.shadow.mapSize.set(2048, 2048);
      Object.assign(this.sun.shadow.camera, { left: -120, right: 120, top: 120, bottom: -120, far: 500 });
    }
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    this.buildTerrain(shadows);
    this.buildWater();
    this.buildForestInstanced(shadows);
    this.buildProps(shadows);
    this.buildMountains();
    this.buildStars();
    this.buildLandmarks(shadows);
    this.buildMonuments(shadows);
  }

  private buildTerrain(shadows: boolean): void {
    const geo = new THREE.PlaneGeometry(1040, 1040, 200, 200);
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
      else if (h < 9) c.copy(grass).lerp(dark, (h - 0.85) / 8.15);
      else if (h < 15) c.copy(dark).lerp(rock, (h - 9) / 6);
      else c.copy(rock).lerp(snow, Math.min(1, (h - 15) / 4));
      if (zAvg < SNOW_Z && h > 1.2) c.lerp(snow, Math.min(0.6, (SNOW_Z - zAvg) / 150));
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

  private buildWater(): void {
    this.water = new THREE.Mesh(
      new THREE.PlaneGeometry(3200, 3200),
      new THREE.MeshStandardMaterial({
        color: '#2e4a52', transparent: true, opacity: 0.86, roughness: 0.35, metalness: 0.1,
      })
    );
    this.water.rotation.x = -Math.PI / 2;
    this.water.position.y = 0.55;
    this.scene.add(this.water);
  }

  /** Лес: InstancedMesh на каждую деталь — 8 draw-call'ов на тысячу объектов. */
  private buildForestInstanced(shadows: boolean): void {
    const pines: number[] = [], snows: number[] = [], rocks: number[] = [], bushes: number[] = [];
    this.placements.forEach((pl, id) => {
      if (pl.kind === 'pine') pines.push(id);
      else if (pl.kind === 'pineSnow') snows.push(id);
      else if (pl.kind === 'rock') rocks.push(id);
      else bushes.push(id);
    });
    const pineAll = [...pines, ...snows];

    const mk = (key: string, geo: THREE.BufferGeometry, mat: THREE.Material, count: number, color = false) => {
      const m = new THREE.InstancedMesh(geo, mat, Math.max(count, 1));
      m.castShadow = shadows;
      m.frustumCulled = false;
      if (color) m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
      this.scene.add(m);
      this.im[key] = m;
      return m;
    };

    // воксельная ель в стиле Veloren: ярусы квадратных «лап» + квадратный ствол
    const voxTier = (r: number, h: number, y: number): THREE.BufferGeometry => {
      const g = new THREE.BoxGeometry(r * 2, h, r * 2);
      g.translate(0, y, 0);
      return g;
    };
    mk('trunk', new THREE.BoxGeometry(0.3, 1.1, 0.3), new THREE.MeshStandardMaterial({ color: '#5d4630', flatShading: true }), pineAll.length);
    const leafMat = new THREE.MeshStandardMaterial({ color: '#ffffff', flatShading: true });
    mk('leaf1', voxTier(1.25, 0.85, 0), leafMat, pineAll.length, true);
    mk('leaf2', voxTier(0.95, 0.8, 0), leafMat, pineAll.length, true);
    mk('leaf3', voxTier(0.62, 0.75, 0), leafMat, pineAll.length, true);
    mk('cap', voxTier(0.34, 0.55, 0), new THREE.MeshStandardMaterial({ color: '#dbe4e0', flatShading: true }), snows.length);
    // воксельный валун: куб со срезом (два бокса крестом)
    const rockGeo = new THREE.BoxGeometry(1.5, 1.05, 1.3);
    rockGeo.translate(0, 0.1, 0);
    mk('rock', rockGeo, new THREE.MeshStandardMaterial({ color: '#77837a', flatShading: true }), rocks.length);
    mk('bush', new THREE.BoxGeometry(1.0, 0.75, 1.0), new THREE.MeshStandardMaterial({ color: '#3f6a3a', flatShading: true }), bushes.length);
    mk('berry', new THREE.BoxGeometry(0.09, 0.09, 0.09), new THREE.MeshStandardMaterial({ color: '#c9503e', flatShading: true }), bushes.length * 5);

    const green1 = new THREE.Color('#3d6a4a'), green2 = new THREE.Color('#4a7854');
    const paleSnow = new THREE.Color('#5f7a68');

    pineAll.forEach((id, slot) => {
      const pl = this.placements[id];
      this.nodes.set(id, {
        kind: pl.kind, x: pl.x, y: pl.y - 0.05, z: pl.z,
        rotY: pl.rot, scale: pl.scale, extraRotZ: 0, extraScale: 1, visible: true, slot,
      });
      const col = pl.kind === 'pineSnow' ? paleSnow : (pl.rot > Math.PI ? green1 : green2);
      for (const k of ['leaf1', 'leaf2', 'leaf3']) this.im[k].setColorAt(slot, col);
      this.writeNode(id);
    });
    snows.forEach((id, capSlot) => {
      const n = this.nodes.get(id)!;
      (n as NodeInstance & { capSlot?: number }).capSlot = capSlot;
      this.writeNode(id);
    });
    rocks.forEach((id, slot) => {
      const pl = this.placements[id];
      this.nodes.set(id, {
        kind: 'rock', x: pl.x, y: pl.y, z: pl.z,
        rotY: pl.rot, scale: 0.4 + pl.scale, extraRotZ: 0, extraScale: 1, visible: true, slot,
      });
      this.writeNode(id);
    });
    bushes.forEach((id, slot) => {
      const pl = this.placements[id];
      this.nodes.set(id, {
        kind: 'bush', x: pl.x, y: pl.y - 0.03, z: pl.z,
        rotY: pl.rot, scale: pl.scale, extraRotZ: 0, extraScale: 1, visible: true, slot,
      });
      this.writeNode(id);
    });
    for (const k of Object.keys(this.im)) {
      this.im[k].instanceMatrix.needsUpdate = true;
      if (this.im[k].instanceColor) this.im[k].instanceColor!.needsUpdate = true;
    }
  }

  /** Заброшенная техника: каждый вид — свой InstancedMesh из слитой GLB (грузится асинхронно). */
  private buildProps(shadows: boolean): void {
    for (const def of PROP_DEFS) {
      const ids: number[] = [];
      this.placements.forEach((pl, id) => { if (pl.kind === def.kind) ids.push(id); });
      if (!ids.length) continue;
      loadProp(def.url, (asset) => {
        const im = new THREE.InstancedMesh(asset.geometry, asset.material, ids.length);
        im.castShadow = shadows;
        im.frustumCulled = false;
        this.scene.add(im);
        this.im[def.kind] = im;
        ids.forEach((id, slot) => {
          const pl = this.placements[id];
          this.nodes.set(id, {
            kind: def.kind, x: pl.x, y: pl.y, z: pl.z,
            rotY: pl.rot, scale: def.h * pl.scale, extraRotZ: 0, extraScale: 1, visible: true, slot,
          });
          this.writeNode(id);
        });
        im.instanceMatrix.needsUpdate = true;
      });
    }
  }

  /** Пересчитать матрицы всех инстансов узла с учётом анимаций. */
  private writeNode(id: number): void {
    const n = this.nodes.get(id);
    if (!n) return;
    const s = n.visible ? n.scale * n.extraScale : 0.0001;
    const setPart = (key: string, slot: number, offY: number, partScale = 1) => {
      E.set(0, n.rotY, n.extraRotZ);
      Q.setFromEuler(E);
      // смещение части поворачивается вместе с деревом (падение — вокруг корня)
      V.set(0, offY * n.scale, 0).applyQuaternion(Q);
      M.compose(
        V.set(n.x + V.x, n.y + V.y, n.z + V.z),
        Q,
        new THREE.Vector3(s * partScale, s * partScale, s * partScale),
      );
      this.im[key].setMatrixAt(slot, M);
      this.dirty.add(key);
    };

    if (n.kind === 'pine' || n.kind === 'pineSnow') {
      setPart('trunk', n.slot, 0.55);
      setPart('leaf1', n.slot, 1.35);
      setPart('leaf2', n.slot, 2.35);
      setPart('leaf3', n.slot, 3.25);
      const capSlot = (n as NodeInstance & { capSlot?: number }).capSlot;
      if (n.kind === 'pineSnow' && capSlot !== undefined) setPart('cap', capSlot, 3.75);
    } else if (n.kind === 'rock') {
      E.set(n.rotY, n.rotY * 2, n.rotY * 0.5 + n.extraRotZ);
      Q.setFromEuler(E);
      M.compose(
        V.set(n.x, n.y, n.z),
        Q,
        new THREE.Vector3(s, s * 0.7, s),
      );
      this.im.rock.setMatrixAt(n.slot, M);
      this.dirty.add('rock');
    } else if (PROP_KINDS.has(n.kind)) {
      const im = this.im[n.kind];
      if (!im) return;
      E.set(0, n.rotY, n.extraRotZ);
      Q.setFromEuler(E);
      M.compose(V.set(n.x, n.y, n.z), Q, new THREE.Vector3(s, s, s));
      im.setMatrixAt(n.slot, M);
      this.dirty.add(n.kind);
    } else {
      // куст: тело + 5 ягод
      E.set(0, n.rotY, n.extraRotZ);
      Q.setFromEuler(E);
      M.compose(V.set(n.x, n.y + 0.32 * n.scale, n.z), Q, new THREE.Vector3(s, s * 0.62, s));
      this.im.bush.setMatrixAt(n.slot, M);
      this.dirty.add('bush');
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2 + n.rotY;
        M.compose(
          V.set(
            n.x + Math.cos(a) * 0.45 * n.scale,
            n.y + (0.4 + (i % 2) * 0.16) * n.scale,
            n.z + Math.sin(a) * 0.45 * n.scale,
          ),
          Q,
          new THREE.Vector3(s, s, s),
        );
        this.im.berry.setMatrixAt(n.slot * 5 + i, M);
      }
      this.dirty.add('berry');
    }
  }

  private flushDirty(): void {
    for (const k of this.dirty) this.im[k].instanceMatrix.needsUpdate = true;
    this.dirty.clear();
  }

  // ── анимации нод ────────────────────────────────
  shakeNode(id: number): void {
    if (this.nodes.has(id)) this.anims.push({ id, type: 'shake', t: 0 });
  }

  depleteNode(id: number, instant = false): void {
    const n = this.nodes.get(id);
    if (!n) return;
    if (instant) { n.visible = false; this.writeNode(id); return; }
    this.anims = this.anims.filter((a) => a.id !== id);
    this.anims.push({ id, type: 'fall', t: 0 });
  }

  respawnNode(id: number): void {
    const n = this.nodes.get(id);
    if (!n) return;
    this.anims = this.anims.filter((a) => a.id !== id);
    n.visible = true;
    n.extraRotZ = 0;
    this.anims.push({ id, type: 'respawn', t: 0 });
  }

  private stepAnims(dt: number): void {
    const done: NodeAnim[] = [];
    for (const a of this.anims) {
      const n = this.nodes.get(a.id);
      if (!n) { done.push(a); continue; }
      a.t += dt;
      if (a.type === 'shake') {
        const k = Math.min(a.t / 0.2, 1);
        n.extraScale = 1 + Math.sin(k * Math.PI * 3) * 0.07 * (1 - k);
        if (k >= 1) { n.extraScale = 1; done.push(a); }
      } else if (a.type === 'fall') {
        const k = Math.min(a.t / 0.9, 1);
        if (n.kind === 'pine' || n.kind === 'pineSnow') {
          n.extraRotZ = k * k * 1.5; // деревья заваливаются
        } else {
          n.extraScale = Math.max(0.02, 1 - k); // камни/техника оседают
        }
        if (k >= 1) {
          n.visible = false;
          n.extraRotZ = 0;
          n.extraScale = 1;
          done.push(a);
        }
      } else {
        const k = Math.min(a.t / 0.45, 1);
        n.extraScale = Math.max(0.02, 1 - Math.pow(1 - k, 3));
        if (k >= 1) { n.extraScale = 1; done.push(a); }
      }
      this.writeNode(a.id);
    }
    if (done.length) this.anims = this.anims.filter((a) => !done.includes(a));
  }

  private buildMountains(): void {
    const mtn = new THREE.MeshStandardMaterial({ color: '#48565c', flatShading: true });
    const cap = new THREE.MeshStandardMaterial({ color: '#d7e0dd', flatShading: true });
    const list: Array<[number, number, number, number]> = [
      [-760, -480, 130, 160], [-450, -860, 180, 210], [260, -880, 160, 180],
      [760, -540, 120, 150], [900, 90, 100, 120], [-880, 210, 95, 110],
    ];
    for (const [x, z, r, h] of list) {
      const m = new THREE.Mesh(new THREE.ConeGeometry(r, h, 7), mtn);
      m.position.set(x, h / 2 - 15, z);
      this.scene.add(m);
      const cp = new THREE.Mesh(new THREE.ConeGeometry(r * 0.34, h * 0.3, 7), cap);
      cp.position.set(x, h - h * 0.16 - 15, z);
      this.scene.add(cp);
    }
  }

  private buildStars(): void {
    const geo = new THREE.BufferGeometry();
    const pts: number[] = [];
    for (let i = 0; i < 500; i++) {
      const a = (i * 2.399963) % (Math.PI * 2);
      const e = ((i * 73) % 100) / 100 * Math.PI * 0.48;
      const R = 1400;
      pts.push(Math.cos(a) * Math.cos(e) * R, Math.sin(e) * R + 5, Math.sin(a) * Math.cos(e) * R);
    }
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    this.starMat = new THREE.PointsMaterial({ color: '#cfe2ff', size: 2.2, sizeAttenuation: false, transparent: true, opacity: 0 });
    this.stars = new THREE.Points(geo, this.starMat);
    this.stars.visible = false;
    this.scene.add(this.stars);
    // луна: светящийся диск в стороне ночного света + мягкое гало
    const moonDir = this.NIGHT.sunPos.clone().normalize();
    this.moonMat = new THREE.MeshBasicMaterial({ color: '#e8eefc', transparent: true, opacity: 0, fog: false });
    this.moon = new THREE.Mesh(new THREE.CircleGeometry(38, 24), this.moonMat);
    this.moon.position.copy(moonDir.multiplyScalar(1350));
    this.moon.lookAt(0, 0, 0);
    this.moon.visible = false;
    this.scene.add(this.moon);
    const haloMat = new THREE.MeshBasicMaterial({ color: '#9db8e8', transparent: true, opacity: 0, fog: false });
    this.moonHalo = new THREE.Mesh(new THREE.CircleGeometry(64, 24), haloMat);
    this.moonHalo.position.copy(this.moon.position.clone().multiplyScalar(1.001));
    this.moonHalo.lookAt(0, 0, 0);
    this.moonHalo.renderOrder = -1;
    this.moonHaloMat = haloMat;
    this.scene.add(this.moonHalo);
  }

  /** Ориентиры: недострой-база, костёр с искрами, радиовышка. */
  private buildLandmarks(shadows: boolean): void {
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
    this.flameOuter = new THREE.Mesh(
      new THREE.ConeGeometry(0.42, 1.15, 6),
      new THREE.MeshBasicMaterial({ color: '#ff7a26', transparent: true, opacity: 0.85 }));
    this.flameOuter.position.y = 0.75; fire.add(this.flameOuter);
    this.flameInner = new THREE.Mesh(
      new THREE.ConeGeometry(0.22, 0.7, 6),
      new THREE.MeshBasicMaterial({ color: '#ffd66b' }));
    this.flameInner.position.y = 0.62; fire.add(this.flameInner);
    this.fireLight = new THREE.PointLight('#ff9a3d', 14, 22, 2);
    this.fireLight.position.y = 1.1; fire.add(this.fireLight);

    const sparkGeo = new THREE.BufferGeometry();
    const sparkN = 40;
    this.sparkSeeds = new Float32Array(sparkN * 2);
    for (let i = 0; i < sparkN; i++) {
      this.sparkSeeds[i * 2] = Math.random() * Math.PI * 2;
      this.sparkSeeds[i * 2 + 1] = 0.5 + Math.random() * 0.9;
    }
    sparkGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(sparkN * 3), 3));
    this.sparks = new THREE.Points(sparkGeo,
      new THREE.PointsMaterial({ color: '#ffb050', size: 0.09, transparent: true, opacity: 0.9 }));
    this.sparks.position.y = 0.6;
    fire.add(this.sparks);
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
    this.beacon = new THREE.Mesh(new THREE.SphereGeometry(0.14, 6, 6),
      new THREE.MeshBasicMaterial({ color: '#ff2a1e' }));
    this.beacon.position.y = TH + 3.0; tower.add(this.beacon);
    tower.position.set(-13, terrainH(-13, -9) - 0.2, -9);
    this.scene.add(tower);
  }

  /** Монументы: градирня Реактора, мачты Антенн, контейнеры Депо. */
  private buildMonuments(shadows: boolean): void {
    const concrete = new THREE.MeshStandardMaterial({ color: '#8b9088', flatShading: true, roughness: 1 });
    const concreteDark = new THREE.MeshStandardMaterial({ color: '#6a6f68', flatShading: true });
    const rust = new THREE.MeshStandardMaterial({ color: '#a34a24', flatShading: true, roughness: 0.9 });
    const rust2 = new THREE.MeshStandardMaterial({ color: '#7d3a1e', flatShading: true });
    const steel = new THREE.MeshStandardMaterial({ color: '#5a5f58', flatShading: true, metalness: 0.4 });

    // РЕАКТОР: градирня + обломки + зелёное свечение
    const rm = MONUMENTS[0];
    const ry = terrainH(rm.x, rm.z);
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(4.6, 7, 20, 12, 1, true), concrete);
    tower.position.set(rm.x, ry + 10, rm.z);
    tower.castShadow = shadows;
    (tower.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
    this.scene.add(tower);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(4.7, 0.35, 6, 12), concreteDark);
    rim.rotation.x = Math.PI / 2;
    rim.position.set(rm.x, ry + 20, rm.z);
    this.scene.add(rim);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + 0.7;
      const rubble = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.1 + (i % 3) * 0.6, 1.1), concreteDark);
      rubble.position.set(rm.x + Math.cos(a) * (10 + i), ry + 0.5, rm.z + Math.sin(a) * (9 + (i % 4)));
      rubble.rotation.y = a * 2;
      rubble.castShadow = shadows;
      this.scene.add(rubble);
    }
    const glow = new THREE.PointLight('#7aff6a', 25, 34, 2);
    glow.position.set(rm.x, ry + 2.5, rm.z);
    this.scene.add(glow);
    const pool = new THREE.Mesh(new THREE.CircleGeometry(3.2, 8),
      new THREE.MeshBasicMaterial({ color: '#4fdc46', transparent: true, opacity: 0.5 }));
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(rm.x + 8.5, ry + 0.06, rm.z + 4);
    this.scene.add(pool);

    // АНТЕННЫ: две высокие мачты с перекладинами и красными маяками
    const am = MONUMENTS[1];
    for (const [mx, mz] of [[am.x - 4.5, am.z - 4.5], [am.x + 3.5, am.z + 3.5]] as Array<[number, number]>) {
      const my = terrainH(mx, mz);
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.4, 24, 6), steel);
      mast.position.set(mx, my + 12, mz);
      mast.castShadow = shadows;
      this.scene.add(mast);
      [6, 12, 18].forEach((h, i) => {
        const bar = new THREE.Mesh(new THREE.BoxGeometry(3.2 - i * 0.8, 0.14, 0.14), steel);
        bar.position.set(mx, my + h, mz);
        bar.rotation.y = i * 0.7;
        this.scene.add(bar);
      });
      const beac = new THREE.Mesh(new THREE.SphereGeometry(0.22, 6, 6),
        new THREE.MeshBasicMaterial({ color: '#ff2a1e' }));
      beac.position.set(mx, my + 24.3, mz);
      beac.name = 'monBeacon';
      this.scene.add(beac);
      this.monBeacons.push(beac);
    }

    // ДЕПО: ржавые контейнеры, часть друг на друге
    const dm = MONUMENTS[2];
    const dy = terrainH(dm.x, dm.z);
    const boxes: Array<[number, number, number, number, THREE.Material]> = [
      [dm.x - 4, dm.z - 6, 0, 0.15, rust], [dm.x + 1.5, dm.z - 6.5, 0, -0.1, rust2],
      [dm.x - 1, dm.z - 6.2, 2.6, 0.05, rust2], [dm.x - 2, dm.z + 4, 0, 1.65, rust],
      [dm.x + 4, dm.z + 3.5, 0, 1.5, rust2],
    ];
    for (const [bx, bz, by, rot, m] of boxes) {
      const c = new THREE.Mesh(new THREE.BoxGeometry(5.4, 2.5, 2.3), m);
      c.position.set(bx, dy + 1.25 + by, bz);
      c.rotation.y = rot;
      c.castShadow = shadows;
      this.scene.add(c);
    }
  }

  update(t: number, dt: number, serverNow: number, px = 0, pz = 0, rainK = 0): void {
    this.stepAnims(dt);
    this.flushDirty();
    const k = this.forcedNight ?? nightK(serverNow);
    const bg = this.scene.background as THREE.Color;
    bg.copy(this.DAY.sky).lerp(this.NIGHT.sky, k);
    const fog = this.scene.fog as THREE.Fog;
    fog.color.copy(bg);
    const rainMul = 1 - rainK * 0.45; // в дождь видимость падает
    fog.near = THREE.MathUtils.lerp(this.DAY.fogNear, this.NIGHT.fogNear, k) * rainMul;
    fog.far = THREE.MathUtils.lerp(this.DAY.fogFar, this.NIGHT.fogFar, k) * rainMul;
    if (rainK > 0) bg.lerp(new THREE.Color('#6f7d84'), rainK * 0.35);
    this.sun.color.copy(this.DAY.sunColor).lerp(this.NIGHT.sunColor, k);
    this.sun.intensity = THREE.MathUtils.lerp(this.DAY.sunInt, this.NIGHT.sunInt, k);
    this.sun.position.copy(this.DAY.sunPos).lerp(this.NIGHT.sunPos, k).add(this.sunAnchor.position.set(px, 0, pz));
    this.sun.target.position.set(px, 0, pz);
    this.sun.target.updateMatrixWorld();
    this.hemi.intensity = THREE.MathUtils.lerp(this.DAY.hemiInt, this.NIGHT.hemiInt, k);
    this.starMat.opacity = THREE.MathUtils.lerp(this.DAY.stars, this.NIGHT.stars, k);
    this.stars.visible = this.starMat.opacity > 0.03;
    this.moonMat.opacity = k * 0.95;
    this.moonHaloMat.opacity = k * 0.16;
    this.moon.visible = k > 0.05;
    this.moonHalo.visible = k > 0.05;
    this.water.material.color.copy(this.DAY.water).lerp(this.NIGHT.water, k);
    this.water.position.y = 0.55 + Math.sin(t * 0.5) * 0.045;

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
    for (const b of this.monBeacons) {
      (b.material as THREE.MeshBasicMaterial).color.setHex(Math.sin(t * 2.1 + b.position.x) > 0 ? 0xff2a1e : 0x3a0e0a);
    }
  }
}
