// Снап-стройка: сетка 2×2 м, детали щёлкают по ячейкам и рёбрам.
// Один и тот же код валидирует постройку на сервере и рисует призрак на клиенте.
import { terrainH, MIN_FLOOR, WORLD_RADIUS, WATER_LEVEL, STATIC_COLLIDERS, type Aabb } from './world.js';
import type { Cost } from './items.js';

export const CELL = 2;                 // размер ячейки, м
export const WALL_H = 2.5;             // высота стены, м
export const BUILD_RANGE = 9;          // дальность постановки от игрока, м
export const BUILD_COOLDOWN_MS = 300;
export const MAX_SLOPE = 1.6;          // максимальный перепад под фундаментом, м
export const DOOR_HALF = 0.5;          // полширины проёма, м

export type StructKind = 'foundation' | 'wall' | 'doorway' | 'ceiling' | 'campfire' | 'door' | 'cupboard' | 'workbench' | 'sleepbag' | 'chest' | 'ramp' | 'window' | 'fence';
export type EdgeType = 'h' | 'v';

export const BUILD_COST: Record<StructKind, Cost> = {
  foundation: { wood: 100 },
  wall: { wood: 50 },
  doorway: { wood: 50 },
  ceiling: { wood: 50 },
  campfire: { wood: 100, stone: 20 },
  door: { wood: 30 },
  cupboard: { wood: 300 },
  workbench: { wood: 100, stone: 50 },
  sleepbag: { wood: 40, hide: 2 },
  chest: { wood: 100 },
  ramp: { wood: 60 },
  window: { wood: 60 },
  fence: { wood: 25 },
};

/** Прочность построек (рейды: бей — сломается). */
export function structMaxHp(kind: StructKind): number {
  switch (kind) {
    case 'foundation': return 500;
    case 'wall': case 'doorway': case 'ceiling': return 250;
    case 'window': return 220;
    case 'fence': return 120;
    case 'door': return 200;
    case 'cupboard': return 300;
    case 'workbench': return 250;
    case 'sleepbag': return 80;
    case 'chest': return 200;
    case 'ramp': return 200;
    case 'campfire': return 100;
  }
}

export const CUPBOARD_RADIUS = 16;   // зона «чужим не строить», м
export const BENCH_RADIUS = 4;       // радиус работы верстака, м
export const DECAY_TICK_MS = 30_000;      // шаг гниения
export const DECAY_HP_PER_TICK = 2.5;     // 5 hp/мин: стена 250 живёт ~50 минут без ТС

export interface Structure {
  id: number;
  kind: StructKind;
  gx: number;          // ячейка (для стен/дверей — координата ребра ex/ez)
  gz: number;
  et: EdgeType | null; // только для стен/проёмов/дверей
  y: number;           // высота основания
  hp: number;
  open?: boolean;      // двери
  ownerTag?: string;   // публичный хэш владельца (двери/опорный пункт)
}

/** Публичная метка владельца из секретного токена (fnv1a, 8 hex). */
export function tokenTag(token: string | undefined): string {
  if (!token) return '';
  let h = 0x811c9dc5;
  for (let i = 0; i < token.length; i++) {
    h ^= token.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export interface FloorRect extends Aabb { y: number }

/** Наклонный пол рампы: высота интерполируется вдоль оси. */
export interface RampRect extends Aabb {
  axis: 'x' | 'z';
  c0: number;   // координата нижнего края
  y0: number;   // высота внизу
  y1: number;   // высота наверху
}

export interface BuildColliders {
  aabbs: Aabb[];
  floors: FloorRect[];
  ramps: RampRect[];
}

const ground = (x: number, z: number) => Math.max(terrainH(x, z), MIN_FLOOR);

/** Опора фундамента: верх плиты и перепад рельефа под углами. */
export function foundationSurvey(gx: number, gz: number): { top: number; slope: number } {
  const x = gx * CELL, z = gz * CELL;
  const hs = [
    ground(x - 1, z - 1), ground(x + 1, z - 1),
    ground(x - 1, z + 1), ground(x + 1, z + 1),
  ];
  const max = Math.max(...hs);
  return { top: max + 0.15, slope: max - Math.min(...hs) };
}

/** Мировая позиция центра детали (для дальности и призрака). */
export function structureCenter(kind: StructKind, gx: number, gz: number, et: EdgeType | null): { x: number; z: number } {
  if (kind === 'wall' || kind === 'doorway' || kind === 'door' || kind === 'ramp' || kind === 'window' || kind === 'fence') {
    return et === 'h'
      ? { x: gx * CELL, z: gz * CELL - 1 }
      : { x: gx * CELL - 1, z: gz * CELL };
  }
  return { x: gx * CELL, z: gz * CELL };
}

const intersects = (a: Aabb, b: Aabb) =>
  a.minX < b.maxX && a.maxX > b.minX && a.minZ < b.maxZ && a.maxZ > b.minZ;

export class BuildState {
  private foundations = new Map<string, Structure>();
  private walls = new Map<string, Structure>();
  private ceilings = new Map<string, Structure>();
  private campfires = new Map<string, Structure>();
  private doors = new Map<string, Structure>();
  private cupboards = new Map<string, Structure>();
  private workbenches = new Map<string, Structure>();
  private sleepbags = new Map<string, Structure>();
  private chests = new Map<string, Structure>();
  private ramps = new Map<string, Structure>();
  readonly all = new Map<number, Structure>();
  private cache: BuildColliders | null = null;

  static fKey(gx: number, gz: number): string { return `${gx}:${gz}`; }
  static wKey(et: EdgeType, ex: number, ez: number): string { return `${et}:${ex}:${ez}`; }

  add(s: Structure): void {
    this.all.set(s.id, s);
    if (s.kind === 'foundation') this.foundations.set(BuildState.fKey(s.gx, s.gz), s);
    else if (s.kind === 'ceiling') this.ceilings.set(BuildState.fKey(s.gx, s.gz), s);
    else if (s.kind === 'campfire') this.campfires.set(BuildState.fKey(s.gx, s.gz), s);
    else if (s.kind === 'cupboard') this.cupboards.set(BuildState.fKey(s.gx, s.gz), s);
    else if (s.kind === 'workbench') this.workbenches.set(BuildState.fKey(s.gx, s.gz), s);
    else if (s.kind === 'sleepbag') this.sleepbags.set(BuildState.fKey(s.gx, s.gz), s);
    else if (s.kind === 'chest') this.chests.set(BuildState.fKey(s.gx, s.gz), s);
    else if (s.kind === 'ramp') this.ramps.set(BuildState.wKey(s.et as EdgeType, s.gx, s.gz), s);
    else if (s.kind === 'door') this.doors.set(BuildState.wKey(s.et as EdgeType, s.gx, s.gz), s);
    else this.walls.set(BuildState.wKey(s.et as EdgeType, s.gx, s.gz), s);
    this.cache = null;
  }

  /** Снос/разрушение. */
  remove(id: number): void {
    const s = this.all.get(id);
    if (!s) return;
    this.all.delete(id);
    const fk = BuildState.fKey(s.gx, s.gz);
    if (s.kind === 'foundation') this.foundations.delete(fk);
    else if (s.kind === 'ceiling') this.ceilings.delete(fk);
    else if (s.kind === 'campfire') this.campfires.delete(fk);
    else if (s.kind === 'cupboard') this.cupboards.delete(fk);
    else if (s.kind === 'workbench') this.workbenches.delete(fk);
    else if (s.kind === 'sleepbag') this.sleepbags.delete(fk);
    else if (s.kind === 'chest') this.chests.delete(fk);
    else if (s.kind === 'ramp') this.ramps.delete(BuildState.wKey(s.et as EdgeType, s.gx, s.gz));
    else if (s.kind === 'door') this.doors.delete(BuildState.wKey(s.et as EdgeType, s.gx, s.gz));
    else this.walls.delete(BuildState.wKey(s.et as EdgeType, s.gx, s.gz));
    this.cache = null;
  }

  setOpen(id: number, open: boolean): void {
    const s = this.all.get(id);
    if (s && s.kind === 'door') {
      s.open = open;
      this.cache = null;
    }
  }

  doorAt(et: EdgeType, ex: number, ez: number): Structure | undefined {
    return this.doors.get(BuildState.wKey(et, ex, ez));
  }

  /** Соседний фундамент (для ровных пристроек). */
  neighborFoundation(gx: number, gz: number): Structure | undefined {
    return this.foundationAt(gx + 1, gz) ?? this.foundationAt(gx - 1, gz)
      ?? this.foundationAt(gx, gz + 1) ?? this.foundationAt(gx, gz - 1);
  }

  /**
   * Почему нельзя поставить (null = можно). Подсказка игроку;
   * сервер всё равно валидирует через canPlace.
   */
  placeHint(kind: StructKind, gx: number, gz: number, et: EdgeType | null): string | null {
    if (this.canPlace(kind, gx, gz, et) !== null) return null;
    const fk = BuildState.fKey(gx, gz);
    if (kind === 'foundation') {
      if (this.foundationAt(gx, gz)) return 'клетка занята';
      if (this.campfires.get(fk)) return 'занято костром';
      if (Math.hypot(gx * CELL, gz * CELL) > WORLD_RADIUS - 2) return 'край мира';
      const nb = this.neighborFoundation(gx, gz);
      const { top, slope } = foundationSurvey(gx, gz);
      if (nb && top - nb.y > 1.4) return 'рельеф выше пола пристройки';
      if (!nb && slope > MAX_SLOPE) return 'слишком крутой склон';
      return 'здесь нельзя строить';
    }
    if (kind === 'wall' || kind === 'doorway' || kind === 'window') {
      if (et && this.wallAt(et, gx, gz)) return 'ребро занято';
      return 'нужен фундамент — целься в его край';
    }
    if (kind === 'fence') {
      if (et && this.wallAt(et, gx, gz)) return 'ребро занято';
      return 'забор — на край фундамента или на ровную землю';
    }
    if (kind === 'ramp') {
      return 'рампа — на КРАЙ фундамента, где с другой стороны земля';
    }
    if (kind === 'door') {
      if (et && this.doorAt(et, gx, gz)) return 'дверь уже стоит';
      return 'дверь ставится в дверной проём';
    }
    if (kind === 'ceiling') {
      if (!this.foundationAt(gx, gz)) return 'нужен фундамент под потолком';
      if (this.ceilings.get(fk)) return 'потолок уже есть';
      return 'нужно минимум 2 стены на клетке';
    }
    if (this.campfires.get(fk) || this.cupboards.get(fk) || this.workbenches.get(fk)) return 'клетка занята';
    if (kind === 'campfire' && this.foundationAt(gx, gz)) return 'на деревянном полу не жгут';
    const { top, slope } = foundationSurvey(gx, gz);
    if (slope > MAX_SLOPE && !this.foundationAt(gx, gz)) return 'слишком крутой склон';
    if (top - 0.15 < 0.6) return 'слишком близко к воде';
    return 'здесь нельзя поставить';
  }

  /** Свой спальник (точка респавна). */
  mySleepbag(ownerTag: string): Structure | undefined {
    for (const b of this.sleepbags.values()) {
      if (b.ownerTag === ownerTag) return b;
    }
    return undefined;
  }

  /** Верстак рядом? (гейт крафта высокого тира) */
  benchNear(x: number, z: number): boolean {
    for (const w of this.workbenches.values()) {
      if (Math.hypot(w.gx * CELL - x, w.gz * CELL - z) <= BENCH_RADIUS) return true;
    }
    return false;
  }

  /** Чей «Опорный пункт» держит точку: тег владельца ближайшего в радиусе или null. */
  claimOwner(x: number, z: number): string | null {
    for (const c of this.cupboards.values()) {
      if (Math.hypot(c.gx * CELL - x, c.gz * CELL - z) <= CUPBOARD_RADIUS) {
        return c.ownerTag ?? '';
      }
    }
    return null;
  }

  /** Позиции костров — для тепла и света. */
  firePositions(): Array<{ x: number; z: number; y: number }> {
    return Array.from(this.campfires.values()).map((s) => ({
      x: s.gx * CELL, z: s.gz * CELL, y: s.y,
    }));
  }

  list(): Structure[] { return Array.from(this.all.values()); }

  foundationAt(gx: number, gz: number): Structure | undefined {
    return this.foundations.get(BuildState.fKey(gx, gz));
  }
  wallAt(et: EdgeType, ex: number, ez: number): Structure | undefined {
    return this.walls.get(BuildState.wKey(et, ex, ez));
  }

  /** Число стен/проёмов по рёбрам ячейки. */
  private wallsAroundCell(gx: number, gz: number): number {
    let n = 0;
    if (this.wallAt('h', gx, gz)) n++;
    if (this.wallAt('h', gx, gz + 1)) n++;
    if (this.wallAt('v', gx, gz)) n++;
    if (this.wallAt('v', gx + 1, gz)) n++;
    return n;
  }

  /** Опора стены: максимум из фундаментов по обе стороны ребра. */
  private wallBase(et: EdgeType, ex: number, ez: number): number | null {
    const cells: Array<[number, number]> = et === 'h'
      ? [[ex, ez], [ex, ez - 1]]
      : [[ex, ez], [ex - 1, ez]];
    let base: number | null = null;
    for (const [cx, cz] of cells) {
      const f = this.foundationAt(cx, cz);
      if (f) base = base === null ? f.y : Math.max(base, f.y);
    }
    return base;
  }

  /**
   * Можно ли поставить деталь. Возвращает высоту основания или null.
   * Правила: фундамент — свободная ровная ячейка в мире вне ориентиров;
   * стена/проём — свободное ребро с фундаментом рядом;
   * потолок — фундамент в ячейке + минимум 2 стены по рёбрам.
   */
  canPlace(kind: StructKind, gx: number, gz: number, et: EdgeType | null): number | null {
    if (!Number.isInteger(gx) || !Number.isInteger(gz)) return null;
    if (Math.abs(gx) > 260 || Math.abs(gz) > 260) return null;

    if (kind === 'campfire') {
      if (this.campfires.get(BuildState.fKey(gx, gz))) return null;
      if (this.foundationAt(gx, gz)) return null; // на деревянном полу не жгём
      const { top, slope } = foundationSurvey(gx, gz);
      if (slope > MAX_SLOPE) return null;
      const x = gx * CELL, z = gz * CELL;
      if (Math.hypot(x, z) > WORLD_RADIUS - 2) return null;
      if (top - 0.15 < 0.6) return null; // не в воде
      const box: Aabb = { minX: x - 0.6, maxX: x + 0.6, minZ: z - 0.6, maxZ: z + 0.6 };
      for (const c of STATIC_COLLIDERS) if (intersects(box, c)) return null;
      if (intersects(box, { minX: 1.3, maxX: 8.7, minZ: -0.7, maxZ: 6.7 })) return null;
      return top - 0.13; // на земле
    }

    if (kind === 'foundation') {
      if (this.foundationAt(gx, gz)) return null;
      if (this.campfires.get(BuildState.fKey(gx, gz))) return null;
      const { top, slope } = foundationSurvey(gx, gz);
      const x = gx * CELL, z = gz * CELL;
      if (Math.hypot(x, z) > WORLD_RADIUS - 2) return null;
      const box: Aabb = { minX: x - 1, maxX: x + 1, minZ: z - 1, maxZ: z + 1 };
      for (const c of STATIC_COLLIDERS) if (intersects(box, c)) return null;
      // поляна стартовой базы-ориентира — не застраивать
      if (intersects(box, { minX: 1.3, maxX: 8.7, minZ: -0.7, maxZ: 6.7 })) return null;
      // не в воде: реальный рельеф под центром выше уровня воды
      const groundHere = terrainH(x, z);
      const nb = this.neighborFoundation(gx, gz);
      // пристройка: наследуем высоту соседа — пол дома всегда ровный
      if (nb) {
        if (top - nb.y > 1.4) return null;        // рельеф торчит выше пола
        if (nb.y - groundHere > 3) return null;   // не парящий мост высоко над землёй/водой
        if (groundHere < WATER_LEVEL - 0.1) return null; // не над глубокой водой
        return nb.y;
      }
      if (groundHere < WATER_LEVEL - 0.1) return null;   // одиночный — не в воде
      if (slope > MAX_SLOPE) return null;
      return top;
    }

    if (kind === 'wall' || kind === 'doorway' || kind === 'window') {
      if (et !== 'h' && et !== 'v') return null;
      if (this.wallAt(et, gx, gz)) return null;
      return this.wallBase(et, gx, gz);
    }

    if (kind === 'fence') {
      if (et !== 'h' && et !== 'v') return null;
      if (this.wallAt(et, gx, gz)) return null;
      const onFound = this.wallBase(et, gx, gz);
      if (onFound !== null) return onFound;
      // на земле: обе клетки у ребра — суша, перепад мал
      const c = structureCenter('fence', gx, gz, et);
      const h1 = ground(c.x - (et === 'v' ? 0.6 : 0), c.z - (et === 'h' ? 0.6 : 0));
      const h2 = ground(c.x + (et === 'v' ? 0.6 : 0), c.z + (et === 'h' ? 0.6 : 0));
      if (Math.min(h1, h2) < WATER_LEVEL - 0.1) return null;
      if (Math.abs(h1 - h2) > MAX_SLOPE) return null;
      return Math.max(h1, h2) + 0.05;
    }

    if (kind === 'ramp') {
      if (et !== 'h' && et !== 'v') return null;
      if (this.wallAt(et, gx, gz) || this.ramps.get(BuildState.wKey(et, gx, gz))) return null;
      const cells: Array<[number, number]> = et === 'h' ? [[gx, gz], [gx, gz - 1]] : [[gx, gz], [gx - 1, gz]];
      const fA = this.foundationAt(cells[0][0], cells[0][1]);
      const fB = this.foundationAt(cells[1][0], cells[1][1]);
      if (!!fA === !!fB) return null; // нужен фундамент ровно с ОДНОЙ стороны
      return (fA ?? fB)!.y;
    }

    if (kind === 'door') {
      if (et !== 'h' && et !== 'v') return null;
      const frame = this.wallAt(et, gx, gz);
      if (!frame || frame.kind !== 'doorway') return null; // дверь только в проём
      if (this.doorAt(et, gx, gz)) return null;
      return frame.y;
    }

    if (kind === 'cupboard' || kind === 'workbench' || kind === 'sleepbag' || kind === 'chest') {
      const own = kind === 'cupboard' ? this.cupboards : kind === 'workbench' ? this.workbenches : kind === 'sleepbag' ? this.sleepbags : this.chests;
      if (own.get(BuildState.fKey(gx, gz))) return null;
      if (this.campfires.get(BuildState.fKey(gx, gz))) return null;
      const f = this.foundationAt(gx, gz);
      if (f) return f.y; // лучше всего — внутри дома на полу
      const { top, slope } = foundationSurvey(gx, gz);
      if (slope > MAX_SLOPE) return null;
      if (Math.hypot(gx * CELL, gz * CELL) > WORLD_RADIUS - 2) return null;
      if (top - 0.15 < 0.6) return null;
      return top - 0.13;
    }

    // потолок
    const f = this.foundationAt(gx, gz);
    if (!f) return null;
    if (this.ceilings.get(BuildState.fKey(gx, gz))) return null;
    if (this.wallsAroundCell(gx, gz) < 2) return null;
    return f.y + WALL_H;
  }

  /** Коллайдеры построек: стены — препятствия, фундаменты — полы. */
  colliders(): BuildColliders {
    if (this.cache) return this.cache;
    const aabbs: Aabb[] = [];
    const floors: FloorRect[] = [];
    for (const f of this.foundations.values()) {
      floors.push({
        minX: f.gx * CELL - 1, maxX: f.gx * CELL + 1,
        minZ: f.gz * CELL - 1, maxZ: f.gz * CELL + 1,
        y: f.y,
      });
    }
    for (const f of this.campfires.values()) {
      const cx = f.gx * CELL, cz = f.gz * CELL;
      aabbs.push({ minX: cx - 0.5, maxX: cx + 0.5, minZ: cz - 0.5, maxZ: cz + 0.5 });
    }
    for (const w of this.workbenches.values()) {
      const cx = w.gx * CELL, cz = w.gz * CELL;
      aabbs.push({ minX: cx - 0.55, maxX: cx + 0.55, minZ: cz - 0.35, maxZ: cz + 0.35 });
    }
    for (const c of this.chests.values()) {
      const cx = c.gx * CELL, cz = c.gz * CELL;
      aabbs.push({ minX: cx - 0.5, maxX: cx + 0.5, minZ: cz - 0.35, maxZ: cz + 0.35 });
    }
    for (const c of this.cupboards.values()) {
      const cx = c.gx * CELL, cz = c.gz * CELL;
      aabbs.push({ minX: cx - 0.45, maxX: cx + 0.45, minZ: cz - 0.45, maxZ: cz + 0.45 });
    }
    for (const w of this.workbenches.values()) {
      const cx = w.gx * CELL, cz = w.gz * CELL;
      aabbs.push({ minX: cx - 0.55, maxX: cx + 0.55, minZ: cz - 0.35, maxZ: cz + 0.35 });
    }
    for (const c of this.chests.values()) {
      const cx = c.gx * CELL, cz = c.gz * CELL;
      aabbs.push({ minX: cx - 0.5, maxX: cx + 0.5, minZ: cz - 0.35, maxZ: cz + 0.35 });
    }
    // закрытая дверь перекрывает проём
    for (const d of this.doors.values()) {
      if (d.open) continue;
      const cx = d.et === 'h' ? d.gx * CELL : d.gx * CELL - 1;
      const cz = d.et === 'h' ? d.gz * CELL - 1 : d.gz * CELL;
      const T2 = 0.1;
      aabbs.push(d.et === 'h'
        ? { minX: cx - DOOR_HALF, maxX: cx + DOOR_HALF, minZ: cz - T2, maxZ: cz + T2 }
        : { minX: cx - T2, maxX: cx + T2, minZ: cz - DOOR_HALF, maxZ: cz + DOOR_HALF });
    }
    const ramps: RampRect[] = [];
    for (const r of this.ramps.values()) {
      const topY = r.y + WALL_H + 0.16;
      const lowY = r.y - 0.1;
      if (r.et === 'h') {
        // ребро z = gz*2-1; фундамент с одной стороны — рампа в клетке без него
        const fSouth = this.foundationAt(r.gx, r.gz);
        const zEdge = r.gz * CELL - 1;
        const dir = fSouth ? -1 : 1; // рампа снаружи фундамента
        ramps.push({
          minX: r.gx * CELL - 0.95, maxX: r.gx * CELL + 0.95,
          minZ: Math.min(zEdge, zEdge + dir * 2), maxZ: Math.max(zEdge, zEdge + dir * 2),
          axis: 'z', c0: zEdge + dir * 2, y0: lowY, y1: topY,
        });
      } else {
        const fEast = this.foundationAt(r.gx, r.gz);
        const xEdge = r.gx * CELL - 1;
        const dir = fEast ? -1 : 1;
        ramps.push({
          minX: Math.min(xEdge, xEdge + dir * 2), maxX: Math.max(xEdge, xEdge + dir * 2),
          minZ: r.gz * CELL - 0.95, maxZ: r.gz * CELL + 0.95,
          axis: 'x', c0: xEdge + dir * 2, y0: lowY, y1: topY,
        });
      }
    }
    // потолки — это полы второго уровня (крыша-площадка)
    for (const c of this.ceilings.values()) {
      floors.push({
        minX: c.gx * CELL - 1, maxX: c.gx * CELL + 1,
        minZ: c.gz * CELL - 1, maxZ: c.gz * CELL + 1,
        y: c.y + 0.16,
      });
    }
    const T = 0.13; // полутолщина стены
    for (const w of this.walls.values()) {
      const cx = w.et === 'h' ? w.gx * CELL : w.gx * CELL - 1;
      const cz = w.et === 'h' ? w.gz * CELL - 1 : w.gz * CELL;
      if (w.kind === 'wall' || w.kind === 'window' || w.kind === 'fence') {
        aabbs.push(w.et === 'h'
          ? { minX: cx - 1, maxX: cx + 1, minZ: cz - T, maxZ: cz + T }
          : { minX: cx - T, maxX: cx + T, minZ: cz - 1, maxZ: cz + 1 });
      } else {
        // проём: два простенка, середина проходима
        if (w.et === 'h') {
          aabbs.push({ minX: cx - 1, maxX: cx - DOOR_HALF, minZ: cz - T, maxZ: cz + T });
          aabbs.push({ minX: cx + DOOR_HALF, maxX: cx + 1, minZ: cz - T, maxZ: cz + T });
        } else {
          aabbs.push({ minX: cx - T, maxX: cx + T, minZ: cz - 1, maxZ: cz - DOOR_HALF });
          aabbs.push({ minX: cx - T, maxX: cx + T, minZ: cz + DOOR_HALF, maxZ: cz + 1 });
        }
      }
    }
    this.cache = { aabbs, floors, ramps };
    return this.cache;
  }
}
