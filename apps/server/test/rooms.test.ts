import { describe, expect, test } from 'vitest';
import { RoomManager } from '../src/rooms.js';
import { DEFAULT_CONFIG } from '../src/game.js';

describe('RoomManager', () => {
  test('короткий вайп-сервер: wipeAt ≈ сейчас + выбранный период', () => {
    const rm = new RoomManager(null, ':memory:');
    const res = rm.create('Выходные', DEFAULT_CONFIG, '', 'tok1', 2 * 86_400_000);
    expect('room' in res).toBe(true);
    if ('room' in res) {
      const dt = res.room.wipeAt - Date.now();
      expect(dt).toBeGreaterThan(1.5 * 86_400_000);
      expect(dt).toBeLessThan(2.5 * 86_400_000);
      expect(res.room.wipePeriodMs).toBe(2 * 86_400_000);
    }
  });

  test('вайп комнаты переносит срок на новый период', () => {
    const rm = new RoomManager(null, ':memory:');
    const res = rm.create('Неделя', DEFAULT_CONFIG, '', 'tok3', 7 * 86_400_000);
    if (!('room' in res)) throw new Error('комната не создана');
    const id = res.room.id;
    const now = Date.now() + 8 * 86_400_000; // как будто срок вышел
    rm.wipeRoom(id, now);
    const r = rm.get(id)!;
    expect(r.wipeAt).toBe(now + 7 * 86_400_000);
  });

  test('1 создатель = 1 сервер', () => {
    const rm = new RoomManager(null, ':memory:');
    rm.create('A', DEFAULT_CONFIG, '', 'tok2', 86_400_000);
    const second = rm.create('B', DEFAULT_CONFIG, '', 'tok2', 86_400_000);
    expect('error' in second).toBe(true);
  });
});
