// Парсер формата MagicaVoxel .vox (VOX 150/200): SIZE/XYZI/RGBA.
// Возвращает { size:{x,y,z}, voxels: Uint8Array-подобный список [x,y,z,ci], palette: [[r,g,b,a]x256] }.
// Берём первую модель файла (у Veloren части тела — отдельные файлы по одной модели).
import { readFileSync } from 'fs';

export function parseVox(path) {
  const buf = readFileSync(path);
  if (buf.toString('ascii', 0, 4) !== 'VOX ') throw new Error(`${path}: не VOX`);
  let off = 8; // 'VOX ' + version
  const chunks = [];
  function readChunk(o) {
    const id = buf.toString('ascii', o, o + 4);
    const contentLen = buf.readUInt32LE(o + 4);
    const childLen = buf.readUInt32LE(o + 8);
    return { id, contentLen, childLen, contentAt: o + 12, next: o + 12 + contentLen + childLen };
  }
  const main = readChunk(off);
  if (main.id !== 'MAIN') throw new Error(`${path}: нет MAIN`);
  let o = main.contentAt + main.contentLen;
  const end = main.next;
  while (o < end) {
    const c = readChunk(o);
    chunks.push(c);
    o = c.contentAt + c.contentLen; // дети у SIZE/XYZI не встречаются
  }

  let size = null;
  let voxels = null;
  let palette = null;
  for (const c of chunks) {
    if (c.id === 'SIZE' && !size) {
      size = { x: buf.readUInt32LE(c.contentAt), y: buf.readUInt32LE(c.contentAt + 4), z: buf.readUInt32LE(c.contentAt + 8) };
    } else if (c.id === 'XYZI' && !voxels) {
      const n = buf.readUInt32LE(c.contentAt);
      voxels = new Array(n);
      for (let i = 0; i < n; i++) {
        const b = c.contentAt + 4 + i * 4;
        voxels[i] = [buf[b], buf[b + 1], buf[b + 2], buf[b + 3]];
      }
    } else if (c.id === 'RGBA') {
      palette = new Array(256);
      // индекс цвета i в XYZI соответствует palette[i-1] по спецификации
      for (let i = 0; i < 256; i++) {
        const b = c.contentAt + i * 4;
        palette[i] = [buf[b], buf[b + 1], buf[b + 2], buf[b + 3]];
      }
    }
  }
  if (!size || !voxels) throw new Error(`${path}: нет SIZE/XYZI`);
  if (!palette) {
    palette = new Array(256).fill(0).map((_, i) => [200, 200, 200, 255]);
    console.warn(`${path}: нет RGBA — серая палитра`);
  }
  return { size, voxels, palette };
}
