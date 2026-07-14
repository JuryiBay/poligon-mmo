import { describe, expect, test } from 'vitest';
import {
  simStep, isValidCmd, terrainH, generatePlacements, findSpawn, groundAt,
  WALK_SPEED, RUN_SPEED, MAX_CMD_DT, WORLD_RADIUS,
  type PlayerState, type InputCmd,
} from '../src/index.js';

const baseState = (): PlayerState => ({
  x: 0, y: groundAt(0, 0), z: 0, vy: 0, yaw: 0, pitch: 0, grounded: true,
});

const cmd = (over: Partial<InputCmd> = {}): InputCmd => ({
  seq: 1, mx: 0, my: 0, yaw: 0, pitch: 0, jump: false, run: false, dt: 1 / 60, ...over,
});

describe('мир', () => {
  test('рельеф детерминирован', () => {
    expect(terrainH(5, 3)).toBe(terrainH(5, 3));
    expect(terrainH(-13, -9)).toBe(terrainH(-13, -9));
    expect(Number.isFinite(terrainH(100, 100))).toBe(true);
  });

  test('расстановка объектов детерминирована при одном сиде', () => {
    const a = generatePlacements(7);
    const b = generatePlacements(7);
    expect(a).toEqual(b);
    expect(a.length).toBeGreaterThan(40);
  });

  test('другой сид — другой мир', () => {
    expect(generatePlacements(7)).not.toEqual(generatePlacements(8));
  });

  test('спавн на суше в южной части', () => {
    for (const r of [0.1, 0.5, 0.9]) {
      const sp = findSpawn(r);
      expect(sp.y).toBeGreaterThan(0.5);
      expect(sp.z).toBeGreaterThan(0); // юг = +z
      expect(Math.hypot(sp.x, sp.z)).toBeLessThanOrEqual(WORLD_RADIUS);
    }
  });
});

describe('симуляция движения', () => {
  test('вперёд при yaw=0 двигает в -Z', () => {
    const s2 = simStep(baseState(), cmd({ my: 1 }));
    expect(s2.z).toBeLessThan(0);
    expect(Math.abs(s2.x)).toBeLessThan(1e-9);
  });

  test('вход не мутируется', () => {
    const s = baseState();
    const snapshot = { ...s };
    simStep(s, cmd({ my: 1, jump: true }));
    expect(s).toEqual(snapshot);
  });

  test('скорость ходьбы и бега соблюдаются', () => {
    let walk = baseState();
    let run = baseState();
    for (let i = 0; i < 60; i++) {
      walk = simStep(walk, cmd({ my: 1 }));
      run = simStep(run, cmd({ my: 1, run: true }));
    }
    const wd = Math.abs(walk.z);
    const rd = Math.abs(run.z);
    expect(wd).toBeGreaterThan(WALK_SPEED * 0.8);
    expect(wd).toBeLessThan(WALK_SPEED * 1.2);
    expect(rd).toBeGreaterThan(RUN_SPEED * 0.8);
  });

  test('рывок (boost) ускоряет движение', () => {
    let normal = baseState();
    let boosted = baseState();
    for (let i = 0; i < 60; i++) {
      normal = simStep(normal, cmd({ my: 1 }));
      boosted = simStep(boosted, cmd({ my: 1, boost: 1.5 }));
    }
    expect(Math.abs(boosted.z)).toBeGreaterThan(Math.abs(normal.z) * 1.3);
  });

  test('диагональ не быстрее прямой', () => {
    let diag = baseState();
    let straight = baseState();
    for (let i = 0; i < 60; i++) {
      diag = simStep(diag, cmd({ mx: 1, my: 1 }));
      straight = simStep(straight, cmd({ my: 1 }));
    }
    const dd = Math.hypot(diag.x, diag.z);
    const sd = Math.hypot(straight.x, straight.z);
    expect(dd).toBeLessThanOrEqual(sd * 1.01);
  });

  test('прыжок отрывает от земли и возвращает на рельеф', () => {
    let s = simStep(baseState(), cmd({ jump: true }));
    expect(s.grounded).toBe(false);
    expect(s.vy).toBeGreaterThan(0);
    for (let i = 0; i < 300 && !s.grounded; i++) s = simStep(s, cmd({ seq: i + 2 }));
    expect(s.grounded).toBe(true);
    expect(s.y).toBeCloseTo(groundAt(s.x, s.z), 3);
  });

  test('в воздухе прыгнуть нельзя', () => {
    let s = simStep(baseState(), cmd({ jump: true }));
    const vyAfterFirst = s.vy;
    s = simStep(s, cmd({ jump: true }));
    expect(s.vy).toBeLessThan(vyAfterFirst); // гравитация, а не второй прыжок
  });

  test('гигантский dt зажимается (антителепорт)', () => {
    const s2 = simStep(baseState(), cmd({ my: 1, run: true, dt: 10 }));
    const dist = Math.hypot(s2.x, s2.z);
    expect(dist).toBeLessThanOrEqual(RUN_SPEED * MAX_CMD_DT * 1.001);
  });

  test('NaN в команде не ломает состояние', () => {
    const s2 = simStep(baseState(), cmd({ mx: NaN, yaw: NaN, pitch: NaN }));
    expect(Number.isFinite(s2.x)).toBe(true);
    expect(Number.isFinite(s2.yaw)).toBe(true);
  });

  test('за границу мира не выйти', () => {
    let s: PlayerState = { ...baseState(), x: WORLD_RADIUS - 1, z: 0 };
    for (let i = 0; i < 400; i++) {
      s = simStep(s, cmd({ mx: 1, my: 0, yaw: -Math.PI / 2, run: true, seq: i }));
    }
    expect(Math.hypot(s.x, s.z)).toBeLessThanOrEqual(WORLD_RADIUS + 1e-6);
  });
});

describe('коллизии с постройками', () => {
  const at = (x: number, z: number): PlayerState => ({
    x, y: groundAt(x, z), z, vy: 0, yaw: 0, pitch: 0, grounded: true,
  });

  test('сквозь заднюю стену базы не пройти', () => {
    let s = at(5, 1.2); // внутри базы, идём на север к стене (z≈0)
    for (let i = 0; i < 120; i++) s = simStep(s, cmd({ my: 1, seq: i }));
    expect(s.z).toBeGreaterThan(0.4); // упёрся, не прошёл (стена до z=0.08 + радиус)
  });

  test('дверной проём проходим', () => {
    let s = at(5, 7.5); // снаружи, перед дверью
    for (let i = 0; i < 150; i++) s = simStep(s, cmd({ my: 1, seq: i }));
    expect(s.z).toBeLessThan(5.5); // вошёл внутрь
  });

  test('в костёр не встать', () => {
    let s = at(9.5, 9.6);
    for (let i = 0; i < 120; i++) s = simStep(s, cmd({ my: 1, seq: i }));
    expect(s.z).toBeGreaterThan(8.7);
  });

  test('пол базы приподнят фундаментом', () => {
    const outside = groundAt(5, 8);
    const inside = groundAt(5, 3);
    expect(inside).toBeGreaterThan(outside + 0.2);
  });
});

describe('валидация команд', () => {
  test('корректная команда проходит', () => {
    expect(isValidCmd(cmd())).toBe(true);
  });
  test('мусор отклоняется', () => {
    expect(isValidCmd(null)).toBe(false);
    expect(isValidCmd({})).toBe(false);
    expect(isValidCmd(cmd({ dt: -1 }))).toBe(false);
    expect(isValidCmd(cmd({ dt: 99 }))).toBe(false);
    expect(isValidCmd({ ...cmd(), mx: 'hack' })).toBe(false);
    expect(isValidCmd({ ...cmd(), seq: Infinity })).toBe(false);
  });
});
