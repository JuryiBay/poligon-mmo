// Мир ПОЛИГОН-MMO: детерминированный рельеф и расстановка объектов.
// Один и тот же код исполняется на сервере (коллизии, спавн) и клиенте (рендер).

export const WORLD_RADIUS = 500;     // радиус игровой зоны, м (площадь ×11 от прежней)
export const ISLAND_RADIUS = 480;    // радиус суши
export const WATER_LEVEL = 0.55;     // уровень воды, м
export const MIN_FLOOR = 0.35;       // ниже не заходим (брод у берега)

// ── горы: заснеженные пики в глубине острова (клиент красит >15м в скалу/снег) ──
// Расставлены вдали от базы (5,3), спавна (юг, +z) и монументов — их не задевают.
interface Peak { x: number; z: number; h: number; r: number }
export const PEAKS: Peak[] = [
  { x: -60, z: -235, h: 52, r: 78 },   // главный массив «Седой»
  { x: 30, z: -300, h: 40, r: 60 },    // северный пик за реактором
  { x: 165, z: -190, h: 42, r: 60 },   // восточный «Двузубец» A
  { x: 215, z: -150, h: 32, r: 46 },   // «Двузубец» B
  { x: -255, z: -55, h: 38, r: 66 },   // западный хребет A
  { x: -235, z: -160, h: 32, r: 56 },  // западный хребет B
  { x: -150, z: 210, h: 26, r: 52 },   // южная сопка (в стороне от спавна)
];
/** Сумма гауссовых пиков — плавные горы, спадающие к 0 на радиусе. */
function mountains(x: number, z: number): number {
  let m = 0;
  for (const p of PEAKS) {
    const dx = x - p.x, dz = z - p.z;
    m += p.h * Math.exp(-(dx * dx + dz * dz) / (2 * p.r * p.r));
  }
  return m;
}

// ── река: извилистое русло с севера на юг западнее центра (вид Veloren + вода в глубине) ──
export const RIVER = { x0: -90, amp: 60, freq: 0.004, halfW: 9, depth: 2.6 };
/** Центр русла реки на данной широте. */
export function riverCenterX(z: number): number {
  return RIVER.x0 + Math.sin(z * RIVER.freq) * RIVER.amp;
}
function riverCut(x: number, z: number): number {
  const d = Math.abs(x - riverCenterX(z));
  if (d > RIVER.halfW * 3) return 0;
  const t = d / RIVER.halfW;
  return RIVER.depth * Math.exp(-t * t);
}

/** Рельеф огромного острова: нагорье, гряды холмов, долины, длинные пляжи + горы + река. */
export function terrainH(x: number, z: number): number {
  const r = Math.sqrt(x * x + z * z);
  const base = Math.max(-0.45, 1 - r / ISLAND_RADIUS);
  const hills =
    Math.sin(x * 0.015) * Math.cos(z * 0.017) * 3.6 +
    Math.sin(x * 0.031 + z * 0.024) * 2.2 +
    Math.sin(x * 0.0072 - z * 0.0088) * 3.0;
  const detail =
    Math.sin(x * 0.09 + z * 0.07) * 0.7 +
    Math.sin(x * 0.3) * Math.cos(z * 0.28) * 0.35;
  const land = base * 13 + (hills + detail) * Math.max(0, base + 0.1) * 1.4 + mountains(x, z);
  // река прорезает сушу, но не океанское дно (глубже — без выреза)
  return land > -0.2 ? land - riverCut(x, z) : land;
}

/** Детерминированный PRNG (mulberry32) — одинаковый мир у всех. */
export function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type PlacementKind =
  | 'pine' | 'pineSnow' | 'rock' | 'bush'
  // заброшенная техника старого мира — ломается на скрап
  | 'wreck' | 'barrel' | 'transformer' | 'powerpole' | 'machine' | 'enginewreck' | 'junkpile';

export interface Placement {
  kind: PlacementKind;
  x: number;
  z: number;
  y: number;
  scale: number;
  rot: number;
}

export const WORLD_SEED = 7;

/** Расстановка деревьев и валунов. Позже станет источником нод добычи. */
export const SNOW_Z = -180; // севернее — снега

// ── монументы: опасность = награда ──────────────────────────
export interface Monument {
  key: string;
  label: string;
  x: number;
  z: number;
  r: number;      // радиус зоны
  rad: boolean;   // радиация
}
export const MONUMENTS: Monument[] = [
  { key: 'reactor', label: 'РЕАКТОР', x: 0, z: -60, r: 22, rad: true },
  { key: 'antenna', label: 'АНТЕННЫ', x: -160, z: 90, r: 16, rad: false },
  { key: 'depot', label: 'ДЕПО', x: 180, z: 60, r: 16, rad: false },
];
export const RADIATION_DPS = 2;

/** Точки лут-ящиков (мешки респавнятся тут сами). */
export const CRATE_SPOTS: Array<{ x: number; z: number; rich: boolean }> = [
  { x: -6, z: -66, rich: true }, { x: 7, z: -55, rich: true }, { x: 2, z: -70, rich: true },
  { x: -164, z: 86, rich: false }, { x: -155, z: 95, rich: false },
  { x: 184, z: 55, rich: false }, { x: 175, z: 66, rich: false },
  // схроны у гор (награда за подъём) и в дикой природе
  { x: -95, z: -215, rich: true }, { x: -30, z: -255, rich: false },
  { x: 130, z: -215, rich: true }, { x: 195, z: -120, rich: false },
  { x: -215, z: -30, rich: true }, { x: -270, z: -95, rich: false },
  { x: -120, z: 225, rich: false }, { x: 60, z: -320, rich: true },
];
export const CRATE_RESPAWN_MS = 180_000;

export function generatePlacements(seed: number = WORLD_SEED): Placement[] {
  const rng = makeRng(seed);
  const out: Placement[] = [];
  const clear = (x: number, z: number) =>
    (Math.abs(x - 5) < 7 && Math.abs(z - 3) < 7) ||   // поляна базы-ориентира
    (Math.abs(x + 13) < 5 && Math.abs(z + 9) < 5) ||  // поляна вышки
    MONUMENTS.some((m) => Math.hypot(x - m.x, z - m.z) < m.r + 5); // поляны монументов

  for (let i = 0; i < 6500; i++) {
    const a = rng() * Math.PI * 2;
    const r = 10 + rng() * 455;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const s = 0.8 + rng() * 1.0;
    const rot = rng() * Math.PI * 2;
    if (clear(x, z)) continue;
    const y = terrainH(x, z);
    if (y < 1.0) continue;
    const snowy = z < SNOW_Z && y > 1.2;
    out.push({ kind: snowy ? 'pineSnow' : 'pine', x, z, y, scale: s, rot });
  }
  for (let i = 0; i < 1200; i++) {
    const a = rng() * Math.PI * 2;
    const r = 8 + rng() * 460;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const s = 0.4 + rng() * 1.2;
    const rot = rng() * Math.PI * 2;
    if (clear(x, z)) continue;
    const y = terrainH(x, z);
    if (y < 0.7) continue;
    out.push({ kind: 'rock', x, z, y, scale: s, rot });
  }
  // ягодные кусты — еда; в снегах не растут
  for (let i = 0; i < 1600; i++) {
    const a = rng() * Math.PI * 2;
    const r = 10 + rng() * 440;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const s = 0.6 + rng() * 0.5;
    const rot = rng() * Math.PI * 2;
    if (clear(x, z)) continue;
    const y = terrainH(x, z);
    if (y < 0.8 || z < -120) continue;
    out.push({ kind: 'bush', x, z, y, scale: s, rot });
  }
  // гигантские валуны-ориентиры и укрытия — на возвышенностях
  for (let i = 0; i < 220; i++) {
    const a = rng() * Math.PI * 2;
    const r = 30 + rng() * 445;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const s = 2.4 + rng() * 2.4; // ×2.4..4.8 — заметные глыбы
    const rot = rng() * Math.PI * 2;
    if (clear(x, z)) continue;
    const y = terrainH(x, z);
    if (y < 2.2) continue; // только на суше повыше
    out.push({ kind: 'rock', x, z, y, scale: s, rot });
  }
  // каменные осыпи у подножий гор — богатые камнем нагорья
  for (let i = 0; i < 900; i++) {
    const p = PEAKS[Math.floor(rng() * PEAKS.length)];
    const a = rng() * Math.PI * 2;
    const rr = p.r * (0.35 + rng() * 0.95);
    const x = p.x + Math.cos(a) * rr;
    const z = p.z + Math.sin(a) * rr;
    const s = 0.6 + rng() * 1.8;
    const rot = rng() * Math.PI * 2;
    if (clear(x, z)) continue;
    const y = terrainH(x, z);
    if (y < 1.2) continue;
    out.push({ kind: 'rock', x, z, y, scale: s, rot });
  }
  // заброшенная техника старого мира — источники скрапа (по редкости)
  const scatter = (kind: PlacementKind, count: number, sMin: number, sMax: number) => {
    for (let i = 0; i < count; i++) {
      const a = rng() * Math.PI * 2;
      const r = 14 + rng() * 452;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const scale = sMin + rng() * (sMax - sMin);
      const rot = rng() * Math.PI * 2;
      if (clear(x, z)) continue;
      const y = terrainH(x, z);
      if (y < 0.75) continue; // не в воде
      out.push({ kind, x, z, y, scale, rot });
    }
  };
  scatter('wreck', 170, 0.9, 1.25);       // ржавые машины → металлолом (часто)
  scatter('barrel', 150, 0.85, 1.2);      // бочки → металлолом (часто)
  scatter('junkpile', 130, 0.9, 1.3);     // мусорные баки → ветошь (часто)
  scatter('powerpole', 95, 1.0, 1.35);    // столбы ЛЭП → провода (средне)
  scatter('enginewreck', 90, 0.9, 1.25);  // баллоны/двигатели → пружины (средне)
  scatter('machine', 48, 0.9, 1.2);       // станки/контейнеры → шестерёнки (редко)
  scatter('transformer', 48, 0.9, 1.2);   // трансформаторы → электроника (редко)
  return out;
}

// ── время суток (общее для сервера и клиента) ────────────────
export const DAY_CYCLE_MS = 10 * 60 * 1000;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/**
 * 0 = день, 1 = ночь. День ~70% цикла: 0..0.62 день, 0.62..0.7 закат,
 * 0.7..0.92 ночь, 0.92..1 рассвет. Привязано к мировому времени.
 */
export function nightK(serverNow: number): number {
  const f = (serverNow % DAY_CYCLE_MS) / DAY_CYCLE_MS;
  const smooth = (a: number, b: number, x: number) => {
    const k = clamp01((x - a) / (b - a));
    return k * k * (3 - 2 * k);
  };
  if (f < 0.62) return 0;
  if (f < 0.7) return smooth(0.62, 0.7, f);
  if (f < 0.92) return 1;
  return 1 - smooth(0.92, 1, f);
}

// ── статические коллайдеры (стены базы, вышка, костёр) ──────
export interface Aabb {
  minX: number; maxX: number;
  minZ: number; maxZ: number;
}

export const PLAYER_RADIUS = 0.35;

/** Мировые AABB построек-ориентиров. База в (5,3), вышка в (-13,-9), костёр (9.5,7.5). */
export const STATIC_COLLIDERS: Aabb[] = [
  { minX: 1.8, maxX: 8.2, minZ: -0.2, maxZ: 0.08 },   // задняя стена базы
  { minX: 1.8, maxX: 2.08, minZ: -0.2, maxZ: 6.2 },   // левая стена
  { minX: 7.92, maxX: 8.2, minZ: -0.2, maxZ: 6.2 },   // правая стена
  { minX: 1.8, maxX: 4.1, minZ: 5.92, maxZ: 6.2 },    // фронт слева от двери
  { minX: 5.9, maxX: 8.2, minZ: 5.92, maxZ: 6.2 },    // фронт справа от двери
  { minX: -14.6, maxX: -11.4, minZ: -10.6, maxZ: -7.4 }, // опоры вышки
  { minX: 8.6, maxX: 10.4, minZ: 6.6, maxZ: 8.4 },    // костёр — в огонь не встать
  // монументы
  { minX: -7, maxX: 7, minZ: -67, maxZ: -53 },        // градирня реактора
  { minX: -166, maxX: -163, minZ: 84, maxZ: 87 },     // мачта антенн 1
  { minX: -158, maxX: -155, minZ: 92, maxZ: 95 },     // мачта 2
  { minX: 176, maxX: 186, minZ: 52, maxZ: 57 },       // контейнеры депо ряд 1
  { minX: 174, maxX: 182, minZ: 62, maxZ: 66 },       // ряд 2
];

/** Пол базы приподнят фундаментом. */
const BASE_FLOOR = { minX: 1.8, maxX: 8.2, minZ: -0.2, maxZ: 6.2 };

export function floorOverride(x: number, z: number, terrain: number): number {
  if (x >= BASE_FLOOR.minX && x <= BASE_FLOOR.maxX &&
      z >= BASE_FLOOR.minZ && z <= BASE_FLOOR.maxZ) {
    return Math.max(terrain, terrainH(5, 3) - 0.12 + 0.5);
  }
  return terrain;
}

/** Вытолкнуть точку из коллайдера (по оси минимального проникновения). */
export function resolveStatics(x: number, z: number): { x: number; z: number } {
  let px = x, pz = z;
  for (const b of STATIC_COLLIDERS) {
    const minX = b.minX - PLAYER_RADIUS, maxX = b.maxX + PLAYER_RADIUS;
    const minZ = b.minZ - PLAYER_RADIUS, maxZ = b.maxZ + PLAYER_RADIUS;
    if (px > minX && px < maxX && pz > minZ && pz < maxZ) {
      const dxl = px - minX, dxr = maxX - px;
      const dzl = pz - minZ, dzr = maxZ - pz;
      const m = Math.min(dxl, dxr, dzl, dzr);
      if (m === dxl) px = minX;
      else if (m === dxr) px = maxX;
      else if (m === dzl) pz = minZ;
      else pz = maxZ;
    }
  }
  return { x: px, z: pz };
}

// ── добыча ресурсов ──────────────────────────────────────────
export const HARVEST_RANGE = 3.6;        // м до ноды
export const HARVEST_COOLDOWN_MS = 400;  // между ударами
export const NODE_RESPAWN_MS = 60_000;   // возрождение ноды

export type ResourceKind =
  | 'wood' | 'stone' | 'berries'
  | 'scrap' | 'gears' | 'spring' | 'wire' | 'electronics' | 'cloth';

/** Прочность нод: металл старого мира крепче дерева/камня. */
export function nodeMaxHp(kind: PlacementKind): number {
  switch (kind) {
    case 'rock': return 6;
    case 'bush': return 3;
    case 'wreck': return 12;
    case 'machine': return 10;
    case 'transformer': case 'powerpole': return 7;
    case 'enginewreck': return 6;
    case 'barrel': return 5;
    case 'junkpile': return 4;
    default: return 5; // pine/pineSnow — дерево
  }
}
/** Что падает с ноды (один ресурс на тип). */
export function nodeYield(kind: PlacementKind): { res: ResourceKind; amount: number } {
  switch (kind) {
    case 'rock': return { res: 'stone', amount: 8 };
    case 'bush': return { res: 'berries', amount: 5 };
    case 'wreck': return { res: 'scrap', amount: 6 };
    case 'barrel': return { res: 'scrap', amount: 4 };
    case 'transformer': return { res: 'electronics', amount: 2 };
    case 'powerpole': return { res: 'wire', amount: 5 };
    case 'machine': return { res: 'gears', amount: 2 };
    case 'enginewreck': return { res: 'spring', amount: 3 };
    case 'junkpile': return { res: 'cloth', amount: 6 };
    default: return { res: 'wood', amount: 10 }; // pine/pineSnow
  }
}

/** Точка спавна: южный берег (низкий, безопасный). */
export function findSpawn(rand: number): { x: number; y: number; z: number } {
  for (let i = 0; i < 200; i++) {
    const a = Math.PI / 2 + ((rand * 977 + i * 37) % 100) / 100 - 0.5; // юг ±0.5 рад
    const r = 408 + ((rand * 131 + i * 17) % 550) / 10;                // 408..463 м
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const y = terrainH(x, z);
    if (y > 0.6 && y < 1.8) return { x, y, z };
  }
  return { x: 0, y: terrainH(0, 440), z: 440 };
}
