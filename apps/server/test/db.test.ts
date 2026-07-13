import { describe, expect, test } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Db } from '../src/db.js';
import type { Structure } from '@p7/shared';

const tmpDb = () => path.join(mkdtempSync(path.join(tmpdir(), 'p7-')), 'test.db');

describe('Db', () => {
  test('инвентарь игрока переживает переоткрытие базы', () => {
    const file = tmpDb();
    const db1 = new Db(file);
    db1.savePlayer('ток-1', { wood: 120, stone: 45 });
    db1.savePlayer('ток-1', { wood: 200, stone: 45 }); // upsert
    db1.savePlayer('ток-2', { wood: 5, stone: 0 });
    db1.close();

    const db2 = new Db(file);
    const players = db2.loadPlayers();
    expect(players.get('ток-1')).toEqual({ wood: 200, stone: 45 });
    expect(players.get('ток-2')).toEqual({ wood: 5, stone: 0 });
    db2.close();
  });

  test('постройки переживают переоткрытие базы', () => {
    const file = tmpDb();
    const db1 = new Db(file);
    const list: Structure[] = [
      { id: 1, kind: 'foundation', gx: 10, gz: 10, et: null, y: 2.5 },
      { id: 2, kind: 'wall', gx: 10, gz: 10, et: 'h', y: 2.5 },
      { id: 3, kind: 'doorway', gx: 10, gz: 11, et: 'h', y: 2.5 },
    ];
    for (const s of list) db1.saveStructure(s);
    db1.saveStructure(list[0]); // дубликат id — игнорируется
    db1.close();

    const db2 = new Db(file);
    expect(db2.loadStructures()).toEqual(list);
    db2.close();
  });
});
