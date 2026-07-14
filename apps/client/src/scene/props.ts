// Слияние GLB-модели заброшенной техники в ОДНУ геометрию с цветами вершин,
// чтобы рисовать сотни нод одним InstancedMesh (1 draw call на вид), а не сотнями
// отдельных мешей. Нормализация: центр по XZ, база на y=0, высота = 1 ед.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface PropAsset { geometry: THREE.BufferGeometry; material: THREE.Material; }

const loader = new GLTFLoader();
const WHITE = new THREE.Color(1, 1, 1);

export function loadProp(url: string, cb: (a: PropAsset) => void): void {
  loader.load(url, (gltf) => {
    const root = gltf.scene;
    root.updateMatrixWorld(true);
    const geos: THREE.BufferGeometry[] = [];
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.geometry) return;
      const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      g.applyMatrix4(m.matrixWorld); // запечь мировой трансформ узла
      // оставить только position (+ normal), выкинуть uv/skin и т.п. для чистого merge
      for (const name of Object.keys(g.attributes)) {
        if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
      }
      if (!g.attributes.normal) g.computeVertexNormals();
      const mat = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial | undefined;
      const col = mat?.color ?? WHITE;
      const n = g.attributes.position.count;
      const colors = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { colors[i * 3] = col.r; colors[i * 3 + 1] = col.g; colors[i * 3 + 2] = col.b; }
      g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geos.push(g);
    });
    if (!geos.length) return;
    const merged = mergeGeometries(geos, false);
    if (!merged) return;
    merged.computeBoundingBox();
    const bb = merged.boundingBox!;
    const h = Math.max(bb.max.y - bb.min.y, 0.01);
    const cx = (bb.max.x + bb.min.x) / 2, cz = (bb.max.z + bb.min.z) / 2;
    merged.translate(-cx, -bb.min.y, -cz);   // центр XZ, база на 0
    merged.scale(1 / h, 1 / h, 1 / h);        // высота → 1
    merged.computeVertexNormals();
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.85, metalness: 0.12 });
    cb({ geometry: merged, material });
  }, undefined, () => { /* нет модели — нода останется невидимой, но добываемой */ });
}
