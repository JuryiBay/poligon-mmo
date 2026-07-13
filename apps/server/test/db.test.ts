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

  test('постройки переживают переоткрытие базы (hp/двери/владелец)', () => {
    const file = tmpDb();
    const db1 = new Db(file);
    const list: Structure[] = [
      { id: 1, kind: 'foundation', gx: 10, gz: 10, et: null, y: 2.5, hp: 500, ownerTag: 'aabbccdd' },
      { id: 2, kind: 'wall', gx: 10, gz: 10, et: 'h', y: 2.5, hp: 137, ownerTag: 'aabbccdd' },
      { id: 3, kind: 'door', gx: 10, gz: 11, et: 'h', y: 2.5, hp: 200, open: true, ownerTag: 'aabbccdd' },
    ];
    for (const s of list) db1.saveStructure(s);
    db1.saveStructure(list[0]); // дубликат id — игнорируется
    db1.updateStructure(2, 90, false); // стену побили
    db1.close();

    const db2 = new Db(file);
    const loaded = db2.loadStructures();
    expect(loaded).toHaveLength(3);
    expect(loaded[0]).toMatchObject({ id: 1, kind: 'foundation', hp: 500, ownerTag: 'aabbccdd' });
    expect(loaded[0].open).toBeUndefined();
    expect(loaded[1]).toMatchObject({ id: 2, hp: 90 });
    expect(loaded[2]).toMatchObject({ id: 3, kind: 'door', open: true });
    // разрушение
    db2.deleteStructure(2);
    expect(db2.loadStructures()).toHaveLength(2);
    db2.close();
  });
});
