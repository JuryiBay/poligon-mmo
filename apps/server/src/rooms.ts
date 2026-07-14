// Менеджер серверов-комнат: каждый игрок может создать свой мир со своими
// настройками. Официальная комната есть всегда; кастомные — по запросу.
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { WIPE_PERIOD_MS } from '@p7/shared';
import { Game, DEFAULT_CONFIG, type GameConfig } from './game.js';
import { Db } from './db.js';

export interface Room {
  id: string;
  name: string;
  game: Game;
  db: Db | null;
  password: string;      // '' = без пароля
  creatorToken: string;  // '' = система (официальная)
  createdAt: number;
  official: boolean;
  wipeAt: number;        // время следующего вайпа (мс)
  wipePeriodMs: number;  // длина вайп-цикла комнаты
  decayAccum?: number;   // аккумуляторы тика (per-room)
  snapAccum?: number;
}

export interface RoomMeta {
  id: string;
  name: string;
  players: number;
  maxPlayers: number;
  locked: boolean;
  difficulty: string;
  official: boolean;
  wipeAt: number;
}

const IDLE_CLOSE_MS = 15 * 60_000; // пустая кастомная комната закрывается через 15 мин
const MAX_ROOMS = 60;

function difficultyLabel(c: GameConfig): string {
  if (c.animalMul >= 1.6) return 'жёстко';
  if (c.animalMul <= 0.6) return 'спокойно';
  return 'норма';
}

export class RoomManager {
  readonly rooms = new Map<string, Room>();
  private emptySince = new Map<string, number>();

  constructor(private dbDir: string | null, private officialDbPath: string, private log?: { info: (o: unknown, m?: string) => void }) {
    // официальная комната — на существующем мировом файле (тот же мир, что был)
    this.rooms.set('official', this.boot('official', 'ПОЛИГОН-MMO · Официальный', DEFAULT_CONFIG, '', '', officialDbPath, true, WIPE_PERIOD_MS));
  }

  private boot(id: string, name: string, config: GameConfig, password: string, creatorToken: string, dbPath: string | null, official: boolean, wipeMs: number): Room {
    const now = Date.now();
    let db: Db | null = null;
    try {
      db = new Db(dbPath ?? ':memory:');
      const game = new Game(config);
      for (const [tok, inv] of db.loadPlayers()) game.saveByToken(tok, inv);
      for (const [tok, pr] of db.loadProgress()) game.saveProgress(tok, pr);
      game.restoreStructures(db.loadStructures());
      for (const [cid, cinv] of db.loadChestStorages()) game.chestStorage.set(cid, cinv);
      // эпоха вайпа: у официалки — стойкая (в meta), у кастомных — от создания
      let epoch = now;
      if (official) {
        const saved = Number(db.getMeta('wipeEpoch') ?? '0');
        if (saved > 0) epoch = saved;
        else db.setMeta('wipeEpoch', String(epoch));
      }
      this.log?.info({ id, structures: game.build.list().length }, 'комната поднята');
      return { id, name, game, db, password, creatorToken, createdAt: now, official, wipeAt: epoch + wipeMs, wipePeriodMs: wipeMs };
    } catch (err) {
      this.log?.info({ id, err }, 'комната без БД (in-memory)');
      return { id, name, game: new Game(config), db: null, password, creatorToken, createdAt: now, official, wipeAt: now + wipeMs, wipePeriodMs: wipeMs };
    }
  }

  /** Вайп комнаты: свежий мир, обнулённая БД, новый отсчёт до следующего вайпа. */
  wipeRoom(id: string, now: number): void {
    const r = this.rooms.get(id);
    if (!r) return;
    r.db?.wipe();
    r.game = new Game(r.game.config);
    r.createdAt = now;
    r.wipeAt = now + r.wipePeriodMs;
    if (r.official && r.db) r.db.setMeta('wipeEpoch', String(now));
    this.log?.info({ id }, 'комната вайпнута');
  }

  /** Публичный список для лобби. */
  list(): RoomMeta[] {
    return Array.from(this.rooms.values())
      .map((r) => ({
        id: r.id,
        name: r.name,
        players: Array.from(r.game.players.values()).filter((p) => !p.disconnected).length,
        maxPlayers: r.game.config.maxPlayers,
        locked: r.password.length > 0,
        difficulty: difficultyLabel(r.game.config),
        official: r.official,
        wipeAt: r.wipeAt,
      }))
      .sort((a, b) => (b.official ? 1 : 0) - (a.official ? 1 : 0) || b.players - a.players);
  }

  get(id: string): Room | undefined {
    return this.rooms.get(id);
  }

  /** Создать комнату. 1 активная кастомная комната на создателя. */
  create(name: string, config: GameConfig, password: string, creatorToken: string, wipeMs: number = WIPE_PERIOD_MS):
    { room: Room } | { error: string } {
    if (this.rooms.size >= MAX_ROOMS) return { error: 'Слишком много серверов, попробуй позже' };
    if (creatorToken) {
      for (const r of this.rooms.values()) {
        if (!r.official && r.creatorToken === creatorToken) {
          return { error: 'У тебя уже есть свой сервер — удали или зайди в него' };
        }
      }
    }
    const id = randomUUID().slice(0, 8);
    const dbPath = this.dbDir ? path.join(this.dbDir, `room-${id}.db`) : null;
    const room = this.boot(id, name || `Сервер ${id}`, config, password, creatorToken, dbPath, false, wipeMs);
    this.rooms.set(id, room);
    this.log?.info({ id, name: room.name }, 'создан сервер');
    return { room };
  }

  /** Закрыть пустые кастомные комнаты по простою. */
  sweep(now: number): void {
    for (const [id, r] of this.rooms) {
      if (r.official) continue;
      const active = Array.from(r.game.players.values()).filter((p) => !p.disconnected).length;
      if (active > 0) { this.emptySince.delete(id); continue; }
      const since = this.emptySince.get(id) ?? now;
      this.emptySince.set(id, since);
      if (now - since > IDLE_CLOSE_MS) {
        r.db?.close();
        this.rooms.delete(id);
        this.emptySince.delete(id);
        this.log?.info({ id }, 'сервер закрыт по простою');
      }
    }
  }
}

export function parseRoomConfig(body: Record<string, unknown>): GameConfig {
  const clamp = (v: unknown, lo: number, hi: number, def: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def;
  };
  return {
    maxPlayers: Math.round(clamp(body.maxPlayers, 2, 60, 20)),
    resMul: clamp(body.resMul, 0.5, 5, 1),
    animalMul: clamp(body.animalMul, 0.2, 3, 1),
    xpMul: clamp(body.xpMul, 0.5, 5, 1),
  };
}
