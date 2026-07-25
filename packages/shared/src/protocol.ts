// Протокол клиент↔сервер (JSON поверх WebSocket; бинарный формат — позже).
import type { InputCmd } from './sim.js';
import type { Structure, StructKind, EdgeType } from './build.js';
import type { Inventory, Vitals, NetAnimal } from './items.js';
import type { Skills } from './skills.js';

export type { Inventory } from './items.js';

export const PROTOCOL_VERSION = 1;
export const WIPE_PERIOD_MS = 50 * 24 * 60 * 60 * 1000; // вайп-цикл: 50 дней
export const TICK_RATE = 30;         // Гц симуляции сервера
export const SNAPSHOT_RATE = 15;     // Гц рассылки снапшотов
export const INPUT_SEND_MS = 40;     // клиент шлёт пачки команд каждые N мс
export const INTERP_DELAY_MS = 120;  // задержка интерполяции чужих игроков
export const MAX_NAME_LEN = 24;

export interface NetPlayer {
  id: string;
  name: string;
  color: number;
  x: number;
  y: number;
  z: number;
  vy: number;        // нужно себе для реконсиляции предсказания
  yaw: number;
  grounded: boolean; // нужно себе для реконсиляции предсказания
  moving: boolean;
  prot?: boolean; // grace-защита новичка
  g?: string; // одежда: буквы h(шапка) j(ватник) p(штаны) b(сапоги)
  t?: string; // оружие в руках: a(топор) s(копьё) w(лук) r(револьвер) n(снайперка)
  act?: boolean; // импульс действия (замах/выстрел/стройка) — для анимации на других
}

// ── бой ──────────────────────────────────────────
export const PLAYER_MAX_HP = 100;
export const MELEE_DAMAGE = 25;
export const MELEE_RANGE = 2.4;
export const MELEE_ARC_DOT = 0.45;   // насколько «в конусе» должен быть враг
export const MELEE_COOLDOWN_MS = 500;
export const LOOT_RANGE = 3;
export const BAG_TTL_MS = 5 * 60_000;

export interface LootBag {
  id: number;
  x: number;
  y: number;
  z: number;
  inv: Inventory;
}

export const MAX_CHAT_LEN = 120;
export const CHAT_COOLDOWN_MS = 1000;

export type ClientMsg =
  | { t: 'join'; v: number; name: string; token?: string; team?: string; roomId?: string; password?: string }
  | { t: 'input'; cmds: InputCmd[] }
  | { t: 'hit'; nodeId: number }
  | { t: 'attack' }
  | { t: 'shoot' }
  | { t: 'throw' }
  | { t: 'grenade' }
  | { t: 'fish' }
  | { t: 'top' }
  | { t: 'craft'; recipe: string }
  | { t: 'tool'; tool: string }
  | { t: 'equip'; item: string }
  | { t: 'learn'; skill: string }
  | { t: 'skill'; which: string }
  | { t: 'drop'; item: string; n: number }
  | { t: 'eat' }
  | { t: 'cook' }
  | { t: 'drink' }
  | { t: 'loot'; bagId: number }
  | { t: 'use'; id: number }
  | { t: 'chestPut'; id: number; item: string }
  | { t: 'chestTake'; id: number; item: string }
  | { t: 'boatPlace' }
  | { t: 'boatEnter'; id: number }
  | { t: 'boatExit' }
  | { t: 'trade'; idx: number }
  | { t: 'chestOpen'; id: number }
  | { t: 'smash'; id: number }
  | { t: 'bomb'; id: number }
  | { t: 'build'; kind: StructKind; gx: number; gz: number; et: EdgeType | null }
  | { t: 'chat'; text: string }
  | { t: 'dev'; key: string; tp?: string }
  | { t: 'ping'; ts: number };

export interface NetBoat {
  id: number;
  x: number;
  z: number;
  yaw: number;
  driver: string | null;
  pass: string | null;
  hp: number;
}

export interface NetTrader {
  x: number;
  z: number;
  yaw: number;
}

export type ServerMsg =
  | { t: 'welcome'; id: string; time: number; players: NetPlayer[]; depleted: number[]; inv: Inventory; structures: Structure[]; bags: LootBag[]; hp: number; maxHp: number; vitals: Vitals; xp: number; skills: Skills; wipeAt: number }
  | { t: 'joined'; p: NetPlayer }
  | { t: 'left'; id: string }
  | { t: 'snap'; time: number; last: number; players: NetPlayer[]; animals: NetAnimal[]; boats: NetBoat[]; trader: NetTrader | null }
  | { t: 'inv'; inv: Inventory; gained?: { res: string; amount: number } }
  | { t: 'nodeDep'; id: number }
  | { t: 'nodeUp'; id: number }
  | { t: 'built'; s: Structure }
  | { t: 'doorState'; id: number; open: boolean }
  | { t: 'structHp'; id: number; hp: number; max: number }
  | { t: 'structGone'; id: number }
  | { t: 'boom'; x: number; y: number; z: number }
  | { t: 'planted'; id: number; at: number }
  | { t: 'hp'; hp: number; max?: number }
  | { t: 'xp'; xp: number; skills: Skills }
  | { t: 'skillfx'; id: string; which: string }
  | { t: 'smoke'; x: number; y: number; z: number; until: number }
  | { t: 'vitals'; v: Vitals }
  | { t: 'gear'; items: string[] }
  | { t: 'chestInv'; id: number; inv: Inventory }
  | { t: 'fishmiss' }
  | { t: 'top'; rows: Array<{ name: string; kills: number }> }
  | { t: 'shot'; fx: number; fy: number; fz: number; tx: number; ty: number; tz: number }
  | { t: 'hitmark'; damage: number; head?: boolean }
  | { t: 'wound'; id: string; head: boolean }
  | { t: 'death'; by: string }
  | { t: 'respawn'; x: number; y: number; z: number; hp: number }
  | { t: 'kill'; killer: string; victim: string }
  | { t: 'bag'; bag: LootBag }
  | { t: 'bagGone'; id: number }
  | { t: 'airdrop'; x: number; z: number; landAt: number; bagId: number }
  | { t: 'boatGone'; id: number }
  | { t: 'chat'; from: string; text: string }
  | { t: 'pong'; ts: number; time: number }
  | { t: 'error'; message: string };

export function sanitizeChat(raw: unknown): string {
  return String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, MAX_CHAT_LEN);
}

export function sanitizeName(raw: unknown): string {
  const s = String(raw ?? '').replace(/[^\p{L}\p{N} _\-#]/gu, '').trim();
  return (s || 'Гражданин').slice(0, MAX_NAME_LEN);
}
