// Предметы, инвентарь, рецепты и характеристики оружия.
export type ItemId =
  | 'wood' | 'stone' | 'berries' | 'meat' | 'cookedmeat' | 'hide'
  | 'spear' | 'bow' | 'arrow' | 'bomb' | 'revolver' | 'bullet'
  | 'hat' | 'jacket' | 'pants' | 'boots';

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
  bench?: boolean; // требуется верстак рядом
}

export const RECIPES: Record<string, Recipe> = {
  spear: { cost: { wood: 80, stone: 10 }, out: 'spear', n: 1, label: 'Копьё' },
  bow: { cost: { wood: 200 }, out: 'bow', n: 1, label: 'Лук', bench: true },
  arrow: { cost: { wood: 25, stone: 10 }, out: 'arrow', n: 5, label: 'Стрелы ×5', bench: true },
  bomb: { cost: { wood: 200, stone: 150 }, out: 'bomb', n: 1, label: 'Сатчель-бомба', bench: true },
  revolver: { cost: { wood: 100, stone: 250 }, out: 'revolver', n: 1, label: 'Револьвер', bench: true },
  bullet: { cost: { wood: 20, stone: 60 }, out: 'bullet', n: 5, label: 'Патроны ×5', bench: true },
  hat: { cost: { hide: 1, wood: 10 }, out: 'hat', n: 1, label: 'Ушанка' },
  boots: { cost: { hide: 1, wood: 10 }, out: 'boots', n: 1, label: 'Сапоги' },
  pants: { cost: { hide: 2, wood: 15 }, out: 'pants', n: 1, label: 'Штаны', bench: true },
  jacket: { cost: { hide: 3, wood: 20 }, out: 'jacket', n: 1, label: 'Ватник', bench: true },
};

// ── одежда ───────────────────────────────────────
export type GearSlot = 'head' | 'body' | 'legs' | 'feet';
export const GEAR_SLOT_OF: Partial<Record<ItemId, GearSlot>> = {
  hat: 'head', jacket: 'body', pants: 'legs', boots: 'feet',
};
export const GEAR_WARMTH = 0.22;      // каждый предмет −22% роста холода
export const GEAR_PROTECTION = 0.08;  // каждый предмет −8% входящего урона

// ── оружие ───────────────────────────────────────
export type ToolId = 'axe' | 'spear' | 'bow' | 'revolver';

export interface ToolStats {
  damage: number;
  range: number;
}

/** Ближний бой; топор есть у всех с рождения. */
export const TOOLS: Record<ToolId, ToolStats> = {
  axe: { damage: 25, range: 2.4 },
  spear: { damage: 40, range: 3.1 },
  bow: { damage: 5, range: 1.8 },      // в упор бьют слабо
  revolver: { damage: 8, range: 1.8 }, // рукоятью
};

export const isToolId = (v: unknown): v is ToolId =>
  v === 'axe' || v === 'spear' || v === 'bow' || v === 'revolver';

export const ARROW_DAMAGE = 40;
export const BOW_MAX_DIST = 45;
export const BOW_HIT_RADIUS = 1.0;   // максимальный промах луча от центра жертвы, м
export const BOW_COOLDOWN_MS = 1000;
export const REVOLVER_DAMAGE = 55;
export const REVOLVER_MAX_DIST = 60;
export const REVOLVER_HIT_RADIUS = 0.9;
export const REVOLVER_COOLDOWN_MS = 600;
export const SPEAR_THROW_DMG = 60;
export const SPEAR_THROW_DIST = 28;
export const SPEAR_THROW_COOLDOWN_MS = 1200;
export const FISH_CHANCE = 0.35;
export const FISH_COOLDOWN_MS = 3000;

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
export const EAT_MEAT_GAIN = 15;      // сырое — на крайний случай
export const EAT_COOKED_GAIN = 50;    // жареное у костра — главная еда
export const COOK_COOLDOWN_MS = 1500;

// ── животные ─────────────────────────────────────
export type AnimalKind = 'deer' | 'wolf' | 'bear';
export const DEER_HP = 40;
export const WOLF_HP = 60;
export const DEER_MEAT = 5;
export const WOLF_MEAT = 3;
export const DEER_HIDE = 2;
export const WOLF_HIDE = 3;
export const BEAR_HP = 220;
export const BEAR_DMG = 25;
export const BEAR_AGGRO = 20;
export const BEAR_MEAT = 10;
export const BEAR_HIDE = 6;
export const DEER_FLEE_DIST = 14;
export const WOLF_AGGRO_DIST = 16;
export const WOLF_BITE_RANGE = 1.7;
export const WOLF_BITE_DMG = 10;
export const WOLF_BITE_COOLDOWN_MS = 1300;
export const ANIMAL_RESPAWN_MS = 120_000;

export interface NetAnimal {
  id: number;
  kind: AnimalKind;
  x: number;
  y: number;
  z: number;
  yaw: number;
}

// ── взрывчатка ───────────────────────────────────
export const BOMB_FUSE_MS = 5000;
export const BOMB_DAMAGE = 350;
export const BOMB_SPLASH_DAMAGE = 150;
export const BOMB_SPLASH_RADIUS = 3.5;
export const BOMB_PLANT_RANGE = 4;
export const DRINK_GAIN = 40;
export const NORTH_Z = -180;                    // севернее — снега

export interface Vitals {
  hunger: number;
  thirst: number;
  cold: number;
}
