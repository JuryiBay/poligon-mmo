// Предметы, инвентарь, рецепты и характеристики оружия.
export type ItemId =
  | 'wood' | 'stone' | 'berries' | 'meat' | 'cookedmeat' | 'hide' | 'gunpowder'
  | 'scrap' | 'gears' | 'spring' | 'wire' | 'electronics' | 'cloth'   // скрап старого мира
  | 'spear' | 'bow' | 'arrow' | 'bomb' | 'revolver' | 'bullet'
  | 'sniper' | 'sniperammo' | 'grenade' | 'rifle'
  | 'hat' | 'jacket' | 'pants' | 'boots' | 'sword' | 'boat';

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
  bomb: { cost: { wood: 200, gunpowder: 30 }, out: 'bomb', n: 1, label: 'Сатчель-бомба', bench: true },
  // ── огнестрел: теперь на скрапе старого мира (металлолом/пружины/шестерёнки/электроника) ──
  revolver: { cost: { wood: 40, scrap: 12, spring: 2, gunpowder: 5 }, out: 'revolver', n: 1, label: 'Револьвер', bench: true },
  bullet: { cost: { scrap: 3, gunpowder: 5 }, out: 'bullet', n: 5, label: 'Патроны ×5', bench: true },
  // ── верхушка тех-древа: порох → снайперка/граната ──
  gunpowder: { cost: { wood: 30, stone: 50 }, out: 'gunpowder', n: 10, label: 'Порох ×10', bench: true },
  grenade: { cost: { stone: 40, gunpowder: 20 }, out: 'grenade', n: 1, label: 'Граната Ф-1', bench: true },
  sniper: { cost: { wood: 60, scrap: 50, gears: 8, electronics: 4, spring: 2, gunpowder: 40 }, out: 'sniper', n: 1, label: 'Снайперская винтовка', bench: true },
  sniperammo: { cost: { scrap: 6, gunpowder: 12 }, out: 'sniperammo', n: 5, label: 'Снайп-патроны ×5', bench: true },
  rifle: { cost: { wood: 50, scrap: 40, gears: 6, spring: 3, electronics: 2, gunpowder: 30 }, out: 'rifle', n: 1, label: 'Автомат', bench: true },
  // ── одежда: ткань (ветошь) + шкуры + немного металлолома ──
  hat: { cost: { hide: 1, cloth: 2 }, out: 'hat', n: 1, label: 'Ушанка' },
  boots: { cost: { hide: 1, cloth: 2 }, out: 'boots', n: 1, label: 'Сапоги' },
  boat: { cost: { wood: 200, hide: 4 }, out: 'boat', n: 1, label: 'Лодка', bench: true },
  pants: { cost: { hide: 2, cloth: 4, scrap: 5 }, out: 'pants', n: 1, label: 'Штаны', bench: true },
  jacket: { cost: { hide: 3, cloth: 6, scrap: 8 }, out: 'jacket', n: 1, label: 'Ватник', bench: true },
};

// ── одежда ───────────────────────────────────────
export type GearSlot = 'head' | 'body' | 'legs' | 'feet';
export const GEAR_SLOT_OF: Partial<Record<ItemId, GearSlot>> = {
  hat: 'head', jacket: 'body', pants: 'legs', boots: 'feet',
};
export const GEAR_WARMTH = 0.22;      // каждый предмет −22% роста холода
export const GEAR_PROTECTION = 0.08;  // каждый предмет −8% входящего урона

// ── оружие ───────────────────────────────────────
export type ToolId = 'axe' | 'spear' | 'bow' | 'revolver' | 'sniper' | 'rifle' | 'sword';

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
  sniper: { damage: 10, range: 1.9 },  // прикладом
  rifle: { damage: 12, range: 1.9 },   // прикладом
  sword: { damage: 45, range: 2.6 },   // офицерская шашка — редкий лут монументов
};

export const isToolId = (v: unknown): v is ToolId =>
  v === 'axe' || v === 'spear' || v === 'bow' || v === 'revolver' || v === 'sniper' || v === 'rifle';

/** Дальнобойное оружие (hitscan): пуля/стрела. Ключ — инструмент в руках. */
export interface RangedStats {
  ammo: 'arrow' | 'bullet' | 'sniperammo';
  damage: number;
  maxDist: number;
  hitRadius: number;
  cooldownMs: number;
  auto?: boolean; // полный автоогонь по удержанию
}
export const RANGED: Record<'bow' | 'revolver' | 'sniper' | 'rifle', RangedStats> = {
  bow: { ammo: 'arrow', damage: 40, maxDist: 45, hitRadius: 1.0, cooldownMs: 1000 },
  revolver: { ammo: 'bullet', damage: 55, maxDist: 60, hitRadius: 0.9, cooldownMs: 600 },
  sniper: { ammo: 'sniperammo', damage: 90, maxDist: 120, hitRadius: 0.8, cooldownMs: 1400 },
  rifle: { ammo: 'bullet', damage: 30, maxDist: 85, hitRadius: 0.9, cooldownMs: 135, auto: true },
};
export const isRangedTool = (t: ToolId): t is 'bow' | 'revolver' | 'sniper' | 'rifle' =>
  t === 'bow' || t === 'revolver' || t === 'sniper' || t === 'rifle';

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

// ── граната (метаемая, противопехотная) ──────────
export const GRENADE_FUSE_MS = 2200;      // время до подрыва после броска
export const GRENADE_DIRECT_DMG = 75;     // прямое попадание по игроку
export const GRENADE_SPLASH_DMG = 45;     // осколки по площади
export const GRENADE_SPLASH_RADIUS = 5;   // радиус поражения игроков, м
export const GRENADE_STRUCT_DMG = 40;     // слабо ломает постройки (это не сатчель)
export const GRENADE_THROW_DIST = 22;     // дальность броска, м
export const GRENADE_COOLDOWN_MS = 1200;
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
export type AnimalKind = 'deer' | 'wolf' | 'bear' | 'boar' | 'fox' | 'rabbit' | 'raccoon';
export const DEER_HP = 40;
export const WOLF_HP = 60;
export const DEER_MEAT = 5;
export const WOLF_MEAT = 3;
export const DEER_HIDE = 2;
export const WOLF_HIDE = 3;
// ── лодка ──
export const BOAT_SPEED = 6.5;      // м/с по воде
export const BOAT_TURN = 1.7;       // рад/с руль
export const BOAT_HP = 200;
export const BOAT_ENTER_RANGE = 3.5;

// ── странствующий торговец: фикс-обмены ──
export interface TradeOffer { give: Partial<Record<ItemId, number>>; get: Partial<Record<ItemId, number>>; label: string }
export const TRADES: TradeOffer[] = [
  { give: { hide: 5 }, get: { gunpowder: 10 }, label: '5 шкур → 10 пороха' },
  { give: { meat: 10 }, get: { bullet: 8 }, label: '10 мяса → 8 патронов' },
  { give: { berries: 20 }, get: { cloth: 3 }, label: '20 ягод → 3 ткани' },
  { give: { hide: 12 }, get: { sword: 1 }, label: '12 шкур → шашка' },
];
export const TRADE_RANGE = 4.5;
export const TRADER_SPEED = 1.25;
export const TRADER_PAUSE_MS = 60_000;

export const RABBIT_HP = 15;
export const RABBIT_MEAT = 1;
export const RABBIT_HIDE = 1;
export const RACCOON_HP = 30;
export const RACCOON_MEAT = 2;
export const RACCOON_HIDE = 2;
export const BEAR_HP = 220;
export const BEAR_DMG = 25;
export const BEAR_AGGRO = 20;
export const BEAR_MEAT = 10;
export const BEAR_HIDE = 6;
// кабан: злой при приближении, крепкий, много мяса
export const BOAR_HP = 100;
export const BOAR_DMG = 16;
export const BOAR_AGGRO = 11;
export const BOAR_MEAT = 8;
export const BOAR_HIDE = 3;
export const BOAR_BITE_RANGE = 1.9;
export const BOAR_BITE_COOLDOWN_MS = 1500;
// лиса: мелкая, пугливая, шкурка
export const FOX_HP = 25;
export const FOX_MEAT = 2;
export const FOX_HIDE = 2;
export const FOX_FLEE_DIST = 12;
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
