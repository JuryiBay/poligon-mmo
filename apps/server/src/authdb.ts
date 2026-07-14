// Аккаунты игроков (глобальная БД, независимая от вайпов комнат).
import Database from 'better-sqlite3';

export interface UserRow {
  id: number;
  email: string | null;
  passhash: string | null;
  google_sub: string | null;
  tg_id: string | null;
  name: string;
}

export class AuthDb {
  private db: Database.Database;

  constructor(path: string) {
    this.db = new Database(path);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT UNIQUE,
        passhash TEXT,
        google_sub TEXT UNIQUE,
        tg_id TEXT UNIQUE,
        name TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
    `);
  }

  findByEmail(email: string): UserRow | undefined {
    return this.db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase()) as UserRow | undefined;
  }
  findById(id: number): UserRow | undefined {
    return this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
  }

  createEmailUser(email: string, passhash: string, name: string): UserRow {
    const info = this.db.prepare('INSERT INTO users (email, passhash, name, created_at) VALUES (?, ?, ?, ?)')
      .run(email.toLowerCase(), passhash, name, Date.now());
    return this.findById(Number(info.lastInsertRowid))!;
  }

  /** Найти или создать по Google sub. */
  upsertGoogle(sub: string, email: string, name: string): UserRow {
    const existing = this.db.prepare('SELECT * FROM users WHERE google_sub = ?').get(sub) as UserRow | undefined;
    if (existing) return existing;
    const byEmail = email ? this.findByEmail(email) : undefined;
    if (byEmail) { this.db.prepare('UPDATE users SET google_sub = ? WHERE id = ?').run(sub, byEmail.id); return this.findById(byEmail.id)!; }
    const info = this.db.prepare('INSERT INTO users (email, google_sub, name, created_at) VALUES (?, ?, ?, ?)')
      .run(email ? email.toLowerCase() : null, sub, name, Date.now());
    return this.findById(Number(info.lastInsertRowid))!;
  }

  /** Найти или создать по Telegram id. */
  upsertTelegram(tgId: string, name: string): UserRow {
    const existing = this.db.prepare('SELECT * FROM users WHERE tg_id = ?').get(tgId) as UserRow | undefined;
    if (existing) return existing;
    const info = this.db.prepare('INSERT INTO users (tg_id, name, created_at) VALUES (?, ?, ?)')
      .run(tgId, name, Date.now());
    return this.findById(Number(info.lastInsertRowid))!;
  }
}
