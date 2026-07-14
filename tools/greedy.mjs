// Greedy meshing воксельной модели → компактный меш.
// Оси: vox Z-up → three Y-up: (x,y,z)vox → (x, z, -y)three.
// Выход: { v: Float32[], c: Float32[], n: Float32[], i: Uint32[] } в three-пространстве,
// с применённым пивот-офсетом (в вокс-координатах) и масштабом 1 воксель = 1 юнит
// (финальный масштаб задаёт рантайм).

export function greedyMesh(model, offset = [0, 0, 0]) {
  const { size, voxels, palette } = model;
  const [ox, oy, oz] = offset;
  const dims = [size.x, size.y, size.z];
  const grid = new Int16Array(dims[0] * dims[1] * dims[2]).fill(0);
  const at = (x, y, z) => (x + dims[0] * (y + dims[1] * z));
  for (const [x, y, z, ci] of voxels) grid[at(x, y, z)] = ci;

  const positions = [];
  const colors = [];
  const normals = [];
  const indices = [];

  const toThree = (x, y, z) => [x + ox, z + oz, -(y + oy)];
  const pushQuad = (p0, p1, p2, p3, normalVox, ci) => {
    const base = positions.length / 3;
    for (const p of [p0, p1, p2, p3]) positions.push(...toThree(p[0], p[1], p[2]));
    const nT = toThree(normalVox[0], normalVox[1], normalVox[2]);
    const n0 = toThree(0, 0, 0);
    const n = [nT[0] - n0[0], nT[1] - n0[1], nT[2] - n0[2]];
    for (let k = 0; k < 4; k++) normals.push(...n);
    const [r, g, b] = palette[ci - 1] ?? [255, 0, 255];
    for (let k = 0; k < 4; k++) colors.push(r / 255, g / 255, b / 255);
    // ориентация треугольников по нормали (наружу)
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };

  // классический greedy: для каждой оси d и направления
  for (let d = 0; d < 3; d++) {
    const u = (d + 1) % 3;
    const v = (d + 2) % 3;
    const x = [0, 0, 0];
    const q = [0, 0, 0];
    q[d] = 1;
    const mask = new Int32Array(dims[u] * dims[v]);

    for (x[d] = -1; x[d] < dims[d];) {
      // построить маску: >0 = грань смотрит в +d (цвет), <0 = в -d (-цвет)
      let nIdx = 0;
      for (x[v] = 0; x[v] < dims[v]; x[v]++) {
        for (x[u] = 0; x[u] < dims[u]; x[u]++, nIdx++) {
          const a = x[d] >= 0 ? grid[at(x[0], x[1], x[2])] : 0;
          const b = x[d] < dims[d] - 1 ? grid[at(x[0] + q[0], x[1] + q[1], x[2] + q[2])] : 0;
          mask[nIdx] = (a !== 0) === (b !== 0) ? 0 : (a !== 0 ? a : -b);
        }
      }
      x[d]++;
      // greedy по маске
      nIdx = 0;
      for (let j = 0; j < dims[v]; j++) {
        for (let i = 0; i < dims[u];) {
          const cur = mask[nIdx];
          if (cur === 0) { i++; nIdx++; continue; }
          let w = 1;
          while (i + w < dims[u] && mask[nIdx + w] === cur) w++;
          let h = 1;
          outer: for (; j + h < dims[v]; h++) {
            for (let k = 0; k < w; k++) {
              if (mask[nIdx + k + h * dims[u]] !== cur) break outer;
            }
          }
          // вершины квада
          x[u] = i; x[v] = j;
          const du = [0, 0, 0]; du[u] = w;
          const dv = [0, 0, 0]; dv[v] = h;
          const p0 = [x[0], x[1], x[2]];
          const p1 = [x[0] + du[0], x[1] + du[1], x[2] + du[2]];
          const p2 = [x[0] + du[0] + dv[0], x[1] + du[1] + dv[1], x[2] + du[2] + dv[2]];
          const p3 = [x[0] + dv[0], x[1] + dv[1], x[2] + dv[2]];
          const nv = [0, 0, 0];
          if (cur > 0) {
            nv[d] = 1;
            pushQuad(p0, p1, p2, p3, nv, cur);
          } else {
            nv[d] = -1;
            pushQuad(p1, p0, p3, p2, nv, -cur);
          }
          // очистить маску
          for (let hh = 0; hh < h; hh++) for (let ww = 0; ww < w; ww++) mask[nIdx + ww + hh * dims[u]] = 0;
          i += w; nIdx += w;
        }
      }
    }
  }

  return {
    v: positions, c: colors, n: normals, i: indices,
    tris: indices.length / 3,
  };
}
