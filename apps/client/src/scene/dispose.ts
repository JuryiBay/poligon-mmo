// Освобождение GPU-памяти: three не чистит VBO/текстуры без явного dispose.
import * as THREE from 'three';

export function disposeObject(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const mat = (mesh as unknown as { material?: THREE.Material | THREE.Material[] }).material;
    if (mat) {
      const mats = Array.isArray(mat) ? mat : [mat];
      for (const m of mats) {
        const withMap = m as THREE.Material & { map?: THREE.Texture };
        if (withMap.map) withMap.map.dispose();
        m.dispose();
      }
    }
  });
}
