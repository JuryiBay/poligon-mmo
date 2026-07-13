// Предметы, инвентарь, рецепты и характеристики оружия.
export type ItemId = 'wood' | 'stone' | 'berries' | 'spear' | 'bow' | 'arrow';

/** Инвентарь: количество по предметам. Отсутствие ключа = 0. */
export type Inventory = Partial<Record<ItemId, number>>;

export const invGet = (inv: Inventory, id: ItemId): number => inv[id] ?? 0;

/** Иммутабельное добавление (n может быть отрицательным). */
export function invAdd(inv: Inventory, id: ItemId, n: number): Inventory {
  const next = { ...inv, [id]: Math.max(0, invGet(inv, id) + n) };
  return next;
}

export type Cost = Partial<Record<ItemId, number>>;

export function hasCost(inv: Inventory, cost: Cost): boolean {
  for (const [id, n] of Object.entries(cost)) {
    if (invGet(inv, id as ItemId) < (n ?? 0)) return false;
  }
  return true;
}

export function applyCost(inv: Inventory, cost: Cost): Inventory {
  let next = inv;
  for (const [id, n] of Object.entries(cost)) {
    next = invAdd(next, id as ItemId, -(n ?? 0));
  }
  return next;
}

export interface Recipe {
  cost: Cost;
  out: ItemId;
  n: number;
  label: string;
}

export const RECIPES: Record<string, Recipe> = {
  spear: { cost: { wood: 80, stone: 10 }, out: 'spear', n: 1, label: 'Копьё' },
  bow: { cost: { wood: 200 }, out: 'bow', n: 1, label: 'Лук' },
  arrow: { cost: { wood: 25, stone: 10 }, out: 'arrow', n: 5, label: 'Стрелы ×5' },
};

// ── оружие ───────────────────────────────────────
export type ToolId = 'axe' | 'spear' | 'bow';

export interface ToolStats {
  damage: number;
  range: number;
}

/** Ближний бой; топор есть у всех с рождения. */
export const TOOLS: Record<ToolId, ToolStats> = {
  axe: { damage: 25, range: 2.4 },
  spear: { damage: 40, range: 3.1 },
  bow: { damage: 5, range: 1.8 }, // луком в упор бьют слабо
};

export const isToolId = (v: unknown): v is ToolId => v === 'axe' || v === 'spear' || v === 'bow';

export const ARROW_DAMAGE = 40;
export const BOW_MAX_DIST = 45;
export const BOW_HIT_RADIUS = 1.0;   // максимальный промах луча от центра жертвы, м
export const BOW_COOLDOWN_MS = 1000;

// ── выживание ────────────────────────────────────
export const HUNGER_PER_SEC = 100 / (25 * 60);  // голод: ноль за 25 минут
export const THIRST_PER_SEC = 100 / (18 * 60);  // жажда: ноль за 18 минут
export const COLD_GAIN_NIGHT = 1.1;             // рост холода ночью, ед/с
export const COLD_GAIN_NORTH = 1.6;             // рост холода в снегах, ед/с
export const COLD_DECAY = 2.5;                  // отогрев днём/у костра, ед/с
export const FIRE_WARM_RADIUS = 4.5;            // радиус тепла костра, м
export const COLD_DAMAGE_AT = 80;               // с этого уровня холод ранит
export const STARVE_DPS = 0.5;                  // урон при нулевом голоде/жажде
export const COLD_DPS = 1.0;
export const EAT_BERRIES_GAIN = 20;
export const DRINK_GAIN = 40;
export const NORTH_Z = -60;                     // севернее — снега

export interface Vitals {
  hunger: number;
  thirst: number;
  cold: number;
}
