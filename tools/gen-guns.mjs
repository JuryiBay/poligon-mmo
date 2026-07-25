// Генерация воксельного огнестрела/взрывчатки в палитре Veloren (в фэнтези их нет).
// Строим воксель-сетку кодом → greedy → public/vox/gun-*.json. Ось модели: ствол вдоль +Y (vox),
// как у оружия Veloren (конвертер повернёт в three -Z). Запуск: node tools/gen-guns.mjs
import { mkdirSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { greedyMesh } from './greedy.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, '..', 'apps', 'client', 'public', 'vox');
mkdirSync(outDir, { recursive: true });

// палитра «советский арсенал» (индексы с 1)
const P = {
  steel: 1, dark: 2, wood: 3, woodDark: 4, brass: 5, olive: 6, red: 7, canvas: 8,
};
const PALETTE = new Array(256).fill([40, 40, 40, 255]);
PALETTE[P.steel - 1] = [96, 100, 105, 255];
PALETTE[P.dark - 1] = [38, 40, 43, 255];
PALETTE[P.wood - 1] = [122, 82, 46, 255];
PALETTE[P.woodDark - 1] = [88, 58, 32, 255];
PALETTE[P.brass - 1] = [176, 141, 66, 255];
PALETTE[P.olive - 1] = [92, 99, 60, 255];
PALETTE[P.red - 1] = [156, 48, 38, 255];
PALETTE[P.canvas - 1] = [140, 126, 96, 255];

class Grid {
  constructor(sx, sy, sz) {
    this.size = { x: sx, y: sy, z: sz };
    this.map = new Map();
  }
  set(x, y, z, c) {
    if (x < 0 || y < 0 || z < 0 || x >= this.size.x || y >= this.size.y || z >= this.size.z) return;
    this.map.set(`${x},${y},${z}`, c);
  }
  box(x0, y0, z0, x1, y1, z1, c) {
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) this.set(x, y, z, c);
  }
  model() {
    const voxels = [];
    for (const [k, c] of this.map) {
      const [x, y, z] = k.split(',').map(Number);
      voxels.push([x, y, z, c]);
    }
    return { size: this.size, voxels, palette: PALETTE };
  }
}

function emit(id, grid, off) {
  const mesh = greedyMesh(grid.model(), off);
  writeFileSync(join(outDir, `${id}.json`), JSON.stringify({
    v: mesh.v.map((x) => Math.round(x * 100) / 100),
    c: mesh.c.map((x) => Math.round(x * 1000) / 1000),
    n: mesh.n, i: mesh.i,
  }));
  console.log(`${id}: ${mesh.tris} tris`);
}

// ── РЕВОЛЬВЕР (наган): ствол вдоль +Y, рукоять вниз ──
{
  const g = new Grid(3, 16, 9);
  g.box(1, 6, 5, 1, 15, 5, P.steel);           // ствол
  g.box(0, 5, 3, 2, 8, 6, P.dark);             // барабан/рамка
  g.box(1, 9, 4, 1, 14, 4, P.steel);           // подствол
  g.box(1, 15, 5, 1, 15, 6, P.steel);          // мушка
  g.box(0, 2, 0, 2, 4, 3, P.woodDark);         // рукоять
  g.box(1, 4, 3, 1, 5, 4, P.brass);            // спуск
  emit('gun-revolver', g, [-1.5, -8, -4.5]);
}

// ── СНАЙПЕРКА (мосинка с оптикой): длинная, приклад сзади ──
{
  const g = new Grid(3, 34, 10);
  g.box(1, 20, 5, 1, 33, 5, P.steel);          // ствол
  g.box(0, 8, 4, 2, 19, 6, P.wood);            // ложе
  g.box(0, 0, 2, 2, 7, 6, P.woodDark);         // приклад
  g.box(1, 12, 7, 1, 17, 7, P.dark);           // оптика
  g.box(1, 11, 7, 1, 11, 8, P.dark);
  g.box(1, 18, 7, 1, 18, 8, P.dark);
  g.box(1, 33, 5, 1, 33, 6, P.steel);          // мушка
  g.box(1, 9, 2, 1, 10, 3, P.brass);           // затвор
  emit('gun-sniper', g, [-1.5, -14, -5]);
}

// ── АВТОМАТ (АК): ствол, рожок вниз, деревянный приклад ──
{
  const g = new Grid(3, 26, 10);
  g.box(1, 16, 5, 1, 25, 5, P.steel);          // ствол
  g.box(0, 8, 4, 2, 15, 6, P.dark);            // ресивер
  g.box(0, 12, 3, 2, 15, 4, P.wood);           // цевьё
  g.box(0, 0, 3, 2, 7, 6, P.wood);             // приклад
  g.box(1, 9, 1, 1, 12, 3, P.brass);           // рожок (изгиб)
  g.box(1, 10, 0, 1, 13, 1, P.brass);
  g.box(1, 25, 5, 1, 25, 6, P.steel);          // мушка
  emit('gun-rifle', g, [-1.5, -12, -5]);
}

// ── ГРАНАТА Ф-1 ──
{
  const g = new Grid(5, 5, 8);
  g.box(1, 1, 0, 3, 3, 4, P.olive);            // корпус
  g.box(0, 2, 1, 4, 2, 3, P.olive);            // рёбра
  g.box(2, 2, 5, 2, 2, 6, P.steel);            // запал
  g.box(1, 3, 5, 1, 3, 6, P.steel);            // рычаг
  emit('gun-grenade', g, [-2.5, -2.5, -4]);
}

// ── САТЧЕЛЬ-БОМБА (брезентовая сумка + красный шнур) ──
{
  const g = new Grid(9, 9, 7);
  g.box(1, 1, 0, 7, 7, 4, P.canvas);           // сумка
  g.box(2, 2, 4, 6, 6, 5, P.olive);            // клапан
  g.box(4, 4, 5, 4, 4, 6, P.red);              // взрыватель
  g.box(0, 3, 2, 0, 5, 3, P.woodDark);         // ремень
  g.box(8, 3, 2, 8, 5, 3, P.woodDark);
  emit('gun-bomb', g, [-4.5, -4.5, -3.5]);
}

// ── ДЫМОВАЯ ШАШКА ──
{
  const g = new Grid(4, 4, 9);
  g.box(1, 1, 0, 2, 2, 6, P.steel);            // цилиндр
  g.box(1, 1, 7, 2, 2, 7, P.red);              // крышка
  g.box(1, 1, 3, 2, 2, 3, P.olive);            // полоса
  emit('gun-smoke', g, [-2, -2, -4.5]);
}
// ── УШАНКА: меховой купол + отвороты + уши-клапаны ──
{
  const g = new Grid(12, 12, 8);
  const fur = P.canvas, dark = P.woodDark;
  // купол
  g.box(2, 2, 3, 9, 9, 5, fur);
  g.box(3, 3, 6, 8, 8, 6, fur);
  g.box(4, 4, 7, 7, 7, 7, fur);
  // отворот по кругу
  g.box(1, 1, 2, 10, 10, 3, dark);
  // уши-клапаны по бокам
  g.box(0, 4, 0, 1, 7, 3, dark);
  g.box(10, 4, 0, 11, 7, 3, dark);
  emit('gear-hat', g, [-5.5, -5.5, -1.5]);
}
// ── ЛОДКА-ПЛОСКОДОНКА: корпус, борта, нос, лавки ──
{
  const g = new Grid(9, 26, 6);
  g.box(1, 1, 0, 7, 24, 0, P.woodDark);        // днище
  g.box(0, 0, 1, 8, 25, 2, P.wood);            // борта-низ
  g.box(0, 0, 3, 0, 25, 3, P.woodDark);        // планширь левый
  g.box(8, 0, 3, 8, 25, 3, P.woodDark);        // планширь правый
  g.box(1, 25, 1, 7, 25, 3, P.woodDark);       // нос
  g.box(1, 0, 1, 7, 0, 3, P.woodDark);         // корма
  g.box(1, 8, 2, 7, 9, 2, P.wood);             // лавка передняя
  g.box(1, 16, 2, 7, 17, 2, P.wood);           // лавка задняя
  // вычистим внутренность бортов
  for (let y = 1; y <= 24; y++) for (let x = 1; x <= 7; x++) for (let z = 1; z <= 2; z++) {
    if ((y >= 8 && y <= 9 && z === 2) || (y >= 16 && y <= 17 && z === 2)) continue;
    g.map.delete(`${x},${y},${z}`);
  }
  emit('boat', g, [-4.5, -13, -2]);
}

// ── ВЕСЛО ──
{
  const g = new Grid(2, 3, 22);
  g.box(0, 1, 4, 0, 1, 21, P.wood);            // черенок
  g.box(0, 0, 0, 1, 2, 4, P.woodDark);         // лопасть
  emit('tool-paddle', g, [-1, -1.5, -11]);
}
console.log('готово');
