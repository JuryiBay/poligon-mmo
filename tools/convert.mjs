// Конвертация всех ассетов из asset-list: .vox → apps/client/public/vox/<id>.json
// Запуск: node tools/convert.mjs
import { mkdirSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { parseVox } from './vox.mjs';
import { greedyMesh } from './greedy.mjs';
import { ASSETS, VOX_ROOT } from './asset-list.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, '..', 'apps', 'client', 'public', 'vox');
mkdirSync(outDir, { recursive: true });

let totalTris = 0;
const index = [];
for (const a of ASSETS) {
  const model = parseVox(join(VOX_ROOT, a.vox));
  const mesh = greedyMesh(model, a.off);
  const out = {
    v: mesh.v.map((x) => Math.round(x * 100) / 100),
    c: mesh.c.map((x) => Math.round(x * 1000) / 1000),
    n: mesh.n,
    i: mesh.i,
  };
  writeFileSync(join(outDir, `${a.id}.json`), JSON.stringify(out));
  totalTris += mesh.tris;
  index.push({ id: a.id, tris: mesh.tris, size: [model.size.x, model.size.y, model.size.z] });
  console.log(`${a.id}: ${mesh.tris} tris, ${model.size.x}x${model.size.y}x${model.size.z}`);
}
writeFileSync(join(outDir, 'index.json'), JSON.stringify(index));
console.log(`ИТОГО: ${ASSETS.length} моделей, ${totalTris} треугольников`);
