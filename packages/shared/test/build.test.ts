import { describe, expect, test } from 'vitest';
import {
  BuildState, foundationSurvey, simStep, groundAt,
  WALL_H, type Structure, type PlayerState, type InputCmd,
} from '../src/index.js';

let seq = 0;
const st = (kind: Structure['kind'], gx: number, gz: number, et: Structure['et'], y: number): Structure =>
  ({ id: ++seq, kind, gx, gz, et, y, hp: 250 });

// ячейка (10,10) → мир (20,20): ровный склон в пределах острова
const GX = 10, GZ = 10;

describe('BuildState: правила постановки', () => {
  test('фундамент ставится на свободную ровную ячейку и только один раз', () => {
    const b = new BuildState();
    const y = b.canPlace('foundation', GX, GZ, null);
    expect(y).not.toBeNull();
    expect(y).toBeCloseTo(foundationSurvey(GX, GZ).top, 5);
    b.add(st('foundation', GX, GZ, null, y!));
    expect(b.canPlace('foundation', GX, GZ, null)).toBeNull(); // занято
  });

  test('фундамент нельзя ставить за миром и на поляне ориентира', () => {
    const b = new BuildState();
    expect(b.canPlace('foundation', 250, 250, null)).toBeNull(); // за WORLD_RADIUS
    expect(b.canPlace('foundation', 2, 2, null)).toBeNull();     // поляна базы-ориентира (5,3)⇒ячейка~(2,2)
  });

  test('стена требует фундамент рядом, ставится на его высоте', () => {
    const b = new BuildState();
    expect(b.canPlace('wall', GX, GZ, 'h')).toBeNull(); // нет опоры
    const y = b.canPlace('foundation', GX, GZ, null)!;
    b.add(st('foundation', GX, GZ, null, y));
    // северное ребро ячейки: h:(GX,GZ); южное: h:(GX,GZ+1); оба опираются на неё
    expect(b.canPlace('wall', GX, GZ, 'h')).toBe(y);
    expect(b.canPlace('wall', GX, GZ + 1, 'h')).toBe(y);
    expect(b.canPlace('wall', GX, GZ, 'v')).toBe(y);
    expect(b.canPlace('wall', GX + 1, GZ, 'v')).toBe(y);
    // чужое ребро — нет
    expect(b.canPlace('wall', GX + 5, GZ, 'h')).toBeNull();
    // дважды одно ребро — нет
    b.add(st('wall', GX, GZ, 'h', y));
    expect(b.canPlace('wall', GX, GZ, 'h')).toBeNull();
    expect(b.canPlace('doorway', GX, GZ, 'h')).toBeNull(); // проём на то же ребро тоже нельзя
  });

  test('потолок требует фундамент и минимум 2 стены', () => {
    const b = new BuildState();
    const y = b.canPlace('foundation', GX, GZ, null)!;
    b.add(st('foundation', GX, GZ, null, y));
    expect(b.canPlace('ceiling', GX, GZ, null)).toBeNull(); // 0 стен
    b.add(st('wall', GX, GZ, 'h', y));
    expect(b.canPlace('ceiling', GX, GZ, null)).toBeNull(); // 1 стена
    b.add(st('doorway', GX, GZ, 'v', y));
    expect(b.canPlace('ceiling', GX, GZ, null)).toBe(y + WALL_H); // 2 — можно
  });
});

describe('коллизии построек в симуляции', () => {
  const cmd = (over: Partial<InputCmd> = {}): InputCmd => ({
    seq: ++seq, mx: 0, my: 0, yaw: 0, pitch: 0, jump: false, run: false, dt: 1 / 60, ...over,
  });

  function makeHouse(): BuildState {
    const b = new BuildState();
    const y = b.canPlace('foundation', GX, GZ, null)!;
    b.add(st('foundation', GX, GZ, null, y));
    b.add(st('wall', GX, GZ, 'h', y));       // северная стена (z = GZ*2-1)
    b.add(st('doorway', GX, GZ + 1, 'h', y)); // южный проём
    return b;
  }

  test('игрок встаёт на фундамент (пол приподнят)', () => {
    const b = makeHouse();
    const col = b.colliders();
    const gTerrain = groundAt(GX * 2, GZ * 2);
    const gFloor = groundAt(GX * 2, GZ * 2, col);
    expect(gFloor).toBeGreaterThan(gTerrain);
  });

  test('сквозь построенную стену не пройти, через проём — можно', () => {
    const b = makeHouse();
    const col = b.colliders();
    // идём с юга на север через проём в центр ячейки, затем упираемся в стену
    let s: PlayerState = {
      x: GX * 2, z: GZ * 2 + 3, y: groundAt(GX * 2, GZ * 2 + 3, col),
      vy: 0, yaw: 0, pitch: 0, grounded: true,
    };
    for (let i = 0; i < 200; i++) s = simStep(s, cmd({ my: 1 }), col);
    // прошёл проём (z < GZ*2+1 — внутри), но упёрся в северную стену (z > GZ*2-1)
    expect(s.z).toBeLessThan(GZ * 2 + 1);
    expect(s.z).toBeGreaterThan(GZ * 2 - 1 - 0.5);
    // и стоит на полу фундамента
    expect(s.y).toBeCloseTo(groundAt(s.x, s.z, col), 3);
  });

  test('без построек тот же путь свободен', () => {
    let s: PlayerState = {
      x: GX * 2, z: GZ * 2 + 3, y: groundAt(GX * 2, GZ * 2 + 3),
      vy: 0, yaw: 0, pitch: 0, grounded: true,
    };
    for (let i = 0; i < 200; i++) s = simStep(s, cmd({ my: 1 }));
    expect(s.z).toBeLessThan(GZ * 2 - 1.5); // прошёл насквозь
  });
});

describe('окно и забор', () => {
  test('окно ставится на край фундамента как стена', () => {
    const b = new BuildState();
    b.add({ id: 1, kind: 'foundation', gx: 0, gz: 0, et: null, y: 1, hp: 500, ownerTag: 't' });
    expect(b.canPlace('window', 0, 0, 'h')).not.toBeNull();
  });
  test('окно без фундамента не ставится', () => {
    const b = new BuildState();
    expect(b.canPlace('window', 5, 5, 'h')).toBeNull();
  });
  test('забор ставится на ровную землю без фундамента', () => {
    const b = new BuildState();
    // берег в спавн-зоне достаточно ровный
    const y = b.canPlace('fence', 3, 3, 'h');
    expect(y).not.toBeNull();
  });
  test('забор блокирует проход (коллайдер как у стены)', () => {
    const b = new BuildState();
    b.add({ id: 2, kind: 'fence', gx: 3, gz: 3, et: 'h', y: 1, hp: 120, ownerTag: 't' });
    expect(b.colliders().aabbs.length).toBeGreaterThan(0);
  });
});
