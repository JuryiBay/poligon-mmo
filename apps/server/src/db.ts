// Персистентность: SQLite (better-sqlite3, синхронный — идеально для тика).
// На Railway хранится на volume (/data), локально — файл рядом.
import Database from 'better-sqlite3';
import { invGet, structMaxHp, type Inventory, type Structure, type StructKind, type EdgeType, type Skills } from '@p7/shared';

export class Db {
  private db: Database.Database;
  private upsertPlayer: Database.Statement;
  private insertStruct: Database.Statement;
  private updateStructStmt: Database.Statement;

  constructor(path: string) {
    this.db = new Database(path);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('synchronous = NORMAL'); // WAL+NORMAL: без fsync на каждый commit
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS players (
        token TEXT PRIMARY KEY,
        wood INTEGER NOT NULL DEFAULT 0,
        stone INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS structures (
        id INTEGER PRIMARY KEY,
        kind TEXT NOT NULL,
        gx INTEGER NOT NULL,
        gz INTEGER NOT NULL,
        et TEXT,
        y REAL NOT NULL
      );
      CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
    `);
    // миграции
    try { this.db.exec('ALTER TABLE players ADD COLUMN inv_json TEXT'); } catch { /* есть */ }
    try { this.db.exec('ALTER TABLE structures ADD COLUMN hp REAL'); } catch { /* есть */ }
    try { this.db.exec('ALTER TABLE structures ADD COLUMN open INTEGER DEFAULT 0'); } catch { /* есть */ }
    try { this.db.exec('ALTER TABLE structures ADD COLUMN owner TEXT'); } catch { /* есть */ }
    try { this.db.exec('ALTER TABLE structures ADD COLUMN storage TEXT'); } catch { /* есть */ }
    try { this.db.exec('ALTER TABLE players ADD COLUMN kills INTEGER DEFAULT 0'); } catch { /* есть */ }
    try { this.db.exec('ALTER TABLE players ADD COLUMN name TEXT'); } catch { /* есть */ }
    try { this.db.exec('ALTER TABLE players ADD COLUMN xp INTEGER DEFAULT 0'); } catch { /* есть */ }
    try { this.db.exec('ALTER TABLE players ADD COLUMN skills TEXT'); } catch { /* есть */ }
    this.upsertPlayer = this.db.prepare(`
      INSERT INTO players (token, wood, stone, inv_json, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(token) DO UPDATE SET wood = excluded.wood, stone = excluded.stone,
        inv_json = excluded.inv_json, updated_at = excluded.updated_at
    `);
    this.insertStruct = this.db.prepare(
      'INSERT OR IGNORE INTO structures (id, kind, gx, gz, et, y, hp, open, owner) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    this.updateStructStmt = this.db.prepare('UPDATE structures SET hp = ?, open = ? WHERE id = ?');
  }

  savePlayer(token: string, inv: Inventory): void {
    this.upsertPlayer.run(token, invGet(inv, 'wood'), invGet(inv, 'stone'), JSON.stringify(inv), Date.now());
  }

  loadPlayers(): Map<string, Inventory> {
    const rows = this.db.prepare('SELECT token, wood, stone, inv_json FROM players').all() as
      Array<{ token: string; wood: number; stone: number; inv_json: string | null }>;
    const out = new Map<string, Inventory>();
    for (const r of rows) {
      if (r.inv_json) {
        try { out.set(r.token, JSON.parse(r.inv_json) as Inventory); continue; } catch { /* падаем на колонки */ }
      }
      out.set(r.token, { wood: r.wood, stone: r.stone });
    }
    return out;
  }

  saveStructure(s: Structure): void {
    this.insertStruct.run(s.id, s.kind, s.gx, s.gz, s.et, s.y, s.hp, s.open ? 1 : 0, s.ownerTag ?? '');
  }

  updateStructure(id: number, hp: number, open: boolean): void {
    this.updateStructStmt.run(hp, open ? 1 : 0, id);
  }

  /** Пакетное обновление hp (decay) — одна транзакция вместо N fsync. */
  updateStructuresBatch(rows: Array<{ id: number; hp: number; open: boolean }>): void {
    if (rows.length === 0) return;
    const tx = this.db.transaction((list: Array<{ id: number; hp: number; open: boolean }>) => {
      for (const r of list) this.updateStructStmt.run(r.hp, r.open ? 1 : 0, r.id);
    });
    tx(rows);
  }

  saveChestStorage(id: number, inv: Inventory): void {
    this.db.prepare('UPDATE structures SET storage = ? WHERE id = ?').run(JSON.stringify(inv), id);
  }

  loadChestStorages(): Map<number, Inventory> {
    const rows = this.db.prepare("SELECT id, storage FROM structures WHERE kind = 'chest' AND storage IS NOT NULL").all() as Array<{ id: number; storage: string }>;
    const out = new Map<number, Inventory>();
    for (const r of rows) {
      try { out.set(r.id, JSON.parse(r.storage) as Inventory); } catch { /* пусто */ }
    }
    return out;
  }

  deleteStructure(id: number): void {
    this.db.prepare('DELETE FROM structures WHERE id = ?').run(id);
  }

  loadStructures(): Structure[] {
    const rows = this.db.prepare('SELECT id, kind, gx, gz, et, y, hp, open, owner FROM structures ORDER BY id').all() as
      Array<{ id: number; kind: string; gx: number; gz: number; et: string | null; y: number; hp: number | null; open: number | null; owner: string | null }>;
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind as StructKind,
      gx: r.gx,
      gz: r.gz,
      et: (r.et as EdgeType | null) ?? null,
      y: r.y,
      hp: r.hp ?? structMaxHp(r.kind as StructKind),
      open: r.kind === 'door' ? !!r.open : undefined,
      ownerTag: r.owner ?? '',
    }));
  }

  addKill(token: string, name: string): void {
    this.db.prepare(`
      INSERT INTO players (token, wood, stone, inv_json, updated_at, kills, name)
      VALUES (?, 0, 0, '{}', ?, 1, ?)
      ON CONFLICT(token) DO UPDATE SET kills = COALESCE(kills, 0) + 1, name = excluded.name
    `).run(token, Date.now(), name);
  }

  setName(token: string, name: string): void {
    this.db.prepare('UPDATE players SET name = ? WHERE token = ?').run(name, token);
  }

  topKills(): Array<{ name: string; kills: number }> {
    return this.db.prepare(
      'SELECT COALESCE(name, ?) AS name, kills FROM players WHERE kills > 0 ORDER BY kills DESC LIMIT 10'
    ).all('Гражданин') as Array<{ name: string; kills: number }>;
  }

  saveProgress(token: string, xp: number, skills: Skills): void {
    this.db.prepare(`
      INSERT INTO players (token, wood, stone, inv_json, updated_at, xp, skills)
      VALUES (?, 0, 0, '{}', ?, ?, ?)
      ON CONFLICT(token) DO UPDATE SET xp = excluded.xp, skills = excluded.skills
    `).run(token, Date.now(), xp, JSON.stringify(skills));
  }

  loadProgress(): Map<string, { xp: number; skills: Skills }> {
    const rows = this.db.prepare('SELECT token, xp, skills FROM players WHERE xp > 0').all() as Array<{ token: string; xp: number; skills: string | null }>;
    const out = new Map<string, { xp: number; skills: Skills }>();
    for (const r of rows) {
      let skills: Skills = {};
      try { if (r.skills) skills = JSON.parse(r.skills) as Skills; } catch { /* пусто */ }
      out.set(r.token, { xp: r.xp ?? 0, skills });
    }
    return out;
  }

  getMeta(key: string): string | null {
    const row = this.db.prepare('SELECT v FROM meta WHERE k = ?').get(key) as { v: string } | undefined;
    return row?.v ?? null;
  }

  setMeta(key: string, val: string): void {
    this.db.prepare('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(key, val);
  }

  /** Вайп: снести все постройки/сундуки и обнулить прогресс игроков (аккаунты остаются). */
  wipe(): void {
    this.db.exec("DELETE FROM structures; UPDATE players SET wood = 0, stone = 0, inv_json = '{}', xp = 0, skills = NULL, kills = 0;");
  }

  close(): void {
    this.db.close();
  }
}
