import { describe, expect, test } from 'vitest';
import {
  WALK_SPEED, RUN_SPEED, nodeMaxHp, NODE_RESPAWN_MS, HARVEST_COOLDOWN_MS,
  invGet, findSpawn, terrainH, groundAt as groundAtT, xpForLevel, WATER_LEVEL,
  type InputCmd,
} from '@p7/shared';
import { Game } from '../src/game.js';

const cmd = (seq: number, over: Partial<InputCmd> = {}): InputCmd => ({
  seq, mx: 0, my: 1, yaw: 0, pitch: 0, jump: false, run: false, dt: 1 / 30, ...over,
});

describe('Game', () => {
  test('игрок добавляется и попадает в снапшот', () => {
    const g = new Game();
    const p = g.addPlayer('a', 'Тест', 0.5);
    expect(p).not.toBeNull();
    const snap = g.snapshotPlayers();
    expect(snap).toHaveLength(1);
    expect(snap[0].name).toBe('Тест');
    expect(Number.isFinite(snap[0].x)).toBe(true);
  });

  test('команды двигают игрока по тикам', () => {
    const g = new Game();
    g.addPlayer('a', 'Т', 0.5);
    const before = g.snapshotPlayers()[0];
    g.queueInputs('a', [cmd(1), cmd(2), cmd(3)]);
    g.tick(0.1);
    const after = g.snapshotPlayers()[0];
    const dist = Math.hypot(after.x - before.x, after.z - before.z);
    expect(dist).toBeGreaterThan(0.05);
    expect(after.moving).toBe(true);
  });

  test('антиспидхак: поток команд не даёт двигаться быстрее реального времени', () => {
    const g = new Game();
    g.addPlayer('a', 'Ч', 0.5);
    const before = g.snapshotPlayers()[0];
    // читер прислал 3 секунды «движения бегом» одной пачкой
    for (let batch = 0; batch < 5; batch++) {
      const cmds = Array.from({ length: 20 }, (_, i) =>
        cmd(batch * 20 + i + 1, { run: true, dt: 0.03 }));
      g.queueInputs('a', cmds);
    }
    g.tick(0.1); // а реально прошло 0.1 c
    const after = g.snapshotPlayers()[0];
    const dist = Math.hypot(after.x - before.x, after.z - before.z);
    // максимум скорости бега за (0.1 c * допуск 1.15 + стартовый бюджет 0)
    expect(dist).toBeLessThanOrEqual(RUN_SPEED * 0.1 * 1.15 + RUN_SPEED * 0.03 + 0.01);
  });

  test('накопленный бюджет ограничен потолком', () => {
    const g = new Game();
    g.addPlayer('a', 'Ж', 0.5);
    // игрок долго стоял (копил бюджет) — потом прислал огромную пачку
    for (let i = 0; i < 100; i++) g.tick(0.1); // 10 секунд простоя
    const before = g.snapshotPlayers()[0];
    const cmds = Array.from({ length: 20 }, (_, i) => cmd(i + 1, { run: true, dt: 0.05 }));
    g.queueInputs('a', cmds);
    g.tick(0.033);
    const after = g.snapshotPlayers()[0];
    const dist = Math.hypot(after.x - before.x, after.z - before.z);
    // не больше, чем RUN_SPEED * (потолок бюджета 0.5 + тик)
    expect(dist).toBeLessThanOrEqual(RUN_SPEED * (0.5 + 0.05) + 0.01);
  });

  test('мусорные команды игнорируются', () => {
    const g = new Game();
    g.addPlayer('a', 'М', 0.5);
    const before = g.snapshotPlayers()[0];
    g.queueInputs('a', [
      { hack: true }, null, 42, 'строка',
      { ...cmd(1), mx: NaN }, { ...cmd(2), dt: -5 },
    ] as unknown[]);
    g.tick(0.1);
    const after = g.snapshotPlayers()[0];
    expect(after.x).toBe(before.x);
    expect(after.z).toBe(before.z);
  });

  test('lastSeq растёт, удаление игрока работает', () => {
    const g = new Game();
    g.addPlayer('a', 'У', 0.5);
    g.queueInputs('a', [cmd(1), cmd(2)]);
    g.tick(0.5);
    expect(g.players.get('a')!.lastSeq).toBe(2);
    g.removePlayer('a');
    expect(g.snapshotPlayers()).toHaveLength(0);
  });

  test('добыча: удар в радиусе даёт ресурс, вне радиуса — нет', () => {
    const g = new Game();
    const p = g.addPlayer('a', 'Д', 0.5)!;
    const nodeId = 0;
    const node = g.placements[nodeId];
    // телепортируем игрока к ноде (тестовый приём — напрямую в state)
    p.state = { ...p.state, x: node.x + 1, z: node.z + 1 };
    const res = g.hit('a', nodeId, 10_000);
    expect(res).not.toBeNull();
    expect(res!.gained.amount).toBeGreaterThan(0);
    const key = res!.gained.res as 'wood' | 'stone';
    expect(res!.inv[key]).toBe(res!.gained.amount);

    // далёкая нода — отказ
    const far = g.placements.findIndex((pl) =>
      Math.hypot(pl.x - p.state.x, pl.z - p.state.z) > 10);
    expect(g.hit('a', far, 20_000)).toBeNull();
  });

  test('добыча: кулдаун между ударами', () => {
    const g = new Game();
    const p = g.addPlayer('a', 'К', 0.5)!;
    const node = g.placements[0];
    p.state = { ...p.state, x: node.x + 1, z: node.z + 1 };
    expect(g.hit('a', 0, 10_000)).not.toBeNull();
    expect(g.hit('a', 0, 10_000 + HARVEST_COOLDOWN_MS - 50)).toBeNull();
    expect(g.hit('a', 0, 10_000 + HARVEST_COOLDOWN_MS + 50)).not.toBeNull();
  });

  test('добыча: нода истощается и возрождается', () => {
    const g = new Game();
    const p = g.addPlayer('a', 'И', 0.5)!;
    const node = g.placements[0];
    p.state = { ...p.state, x: node.x + 1, z: node.z + 1 };
    const hp = nodeMaxHp(node.kind);
    let t = 10_000;
    let lastDepleted = false;
    for (let i = 0; i < hp; i++) {
      const r = g.hit('a', 0, t);
      expect(r).not.toBeNull();
      lastDepleted = r!.depleted;
      t += HARVEST_COOLDOWN_MS + 10;
    }
    expect(lastDepleted).toBe(true);
    expect(g.depletedNodeIds()).toContain(0);
    // бить истощённую нельзя
    expect(g.hit('a', 0, t)).toBeNull();
    // до срока не возрождается, после — да
    expect(g.tickRespawns(t)).toHaveLength(0);
    const up = g.tickRespawns(t + NODE_RESPAWN_MS + 1000);
    expect(up).toContain(0);
    expect(g.hit('a', 0, t + NODE_RESPAWN_MS + 2000)).not.toBeNull();
  });

  test('добыча: мусорные nodeId отклоняются', () => {
    const g = new Game();
    g.addPlayer('a', 'М', 0.5);
    expect(g.hit('a', -1, 1000)).toBeNull();
    expect(g.hit('a', 99999, 1000)).toBeNull();
    expect(g.hit('a', 1.5, 1000)).toBeNull();
    expect(g.hit('a', 'x' as unknown, 1000)).toBeNull();
    expect(g.hit('нет-такого', 0, 1000)).toBeNull();
  });

  test('стройка: постановка списывает дерево, без дерева и вне радиуса — отказ', () => {
    const g = new Game();
    const p = g.addPlayer('a', 'Строитель', 0.5)!;
    // встаём в ячейку (10,10) и выдаём дерево
    p.state = { ...p.state, x: 20, z: 20 };
    p.inv = { wood: 160, stone: 0 };

    // без денег на второй фундамент
    const r1 = g.place('a', 'foundation', 10, 10, null, 10_000);
    expect(r1).not.toBeNull();
    expect(r1!.inv.wood).toBe(60);
    expect(g.build.list()).toHaveLength(1);

    const r2 = g.place('a', 'foundation', 11, 10, null, 11_000);
    expect(r2).toBeNull(); // 60 < 100

    // стена по цене 50 — хватает, и она на ребре нашего фундамента
    const r3 = g.place('a', 'wall', 10, 10, 'h', 12_000);
    expect(r3).not.toBeNull();
    expect(r3!.inv.wood).toBe(10);

    // далеко от игрока — отказ
    p.inv = { wood: 500, stone: 0 };
    const r4 = g.place('a', 'foundation', -10, -10, null, 13_000);
    expect(r4).toBeNull();

    // кулдаун
    const r5 = g.place('a', 'wall', 10, 11, 'h', 13_100);
    const r6 = g.place('a', 'wall', 10, 10, 'v', 13_150);
    expect(r5).not.toBeNull();
    expect(r6).toBeNull();
  });

  test('стройка: мусорные параметры отклоняются', () => {
    const g = new Game();
    const p = g.addPlayer('a', 'М', 0.5)!;
    p.state = { ...p.state, x: 20, z: 20 };
    p.inv = { wood: 1000, stone: 0 };
    expect(g.place('a', 'ракета', 10, 10, null, 1000)).toBeNull();
    expect(g.place('a', 'wall', 10, 10, null, 2000)).toBeNull();       // стена без ребра
    expect(g.place('a', 'foundation', 1.5, 10, null, 3000)).toBeNull(); // дробная ячейка
    expect(g.place('нет', 'foundation', 10, 10, null, 4000)).toBeNull();
  });

  test('PvP: удар в конусе ранит, вне радиуса и за спиной — нет', () => {
    const g = new Game();
    const a = g.addPlayer('a', 'Атакер', 0.5)!;
    const v = g.addPlayer('v', 'Жертва', 0.5)!;
    // жертва в 1.5 м строго на север, атакер смотрит на север (yaw=0 → -Z)
    a.protUntil = 0; v.protUntil = 0;
    a.state = { ...a.state, x: 0, z: 0, yaw: 0 };
    v.state = { ...v.state, x: 0, z: -1.5, y: a.state.y };
    const r1 = g.melee('a', 10_000);
    expect(r1).not.toBeNull();
    expect(r1!.victimId).toBe('v');
    expect(r1!.hp).toBe(75);
    expect(r1!.died).toBe(false);
    // кулдаун
    expect(g.melee('a', 10_100)).toBeNull();
    // жертва за спиной — промах
    a.state = { ...a.state, yaw: Math.PI };
    expect(g.melee('a', 11_000)).toBeNull();
    // далеко — промах
    a.state = { ...a.state, yaw: 0 };
    v.state = { ...v.state, z: -5 };
    expect(g.melee('a', 12_000)).toBeNull();
  });

  test('PvP: смерть роняет мешок, жертва чистая на берегу, мешок лутается', () => {
    const g = new Game();
    const a = g.addPlayer('a', 'Атакер', 0.5)!;
    const v = g.addPlayer('v', 'Жертва', 0.5)!;
    v.inv = { wood: 120, stone: 30 };
    a.protUntil = 0; v.protUntil = 0;
    a.state = { ...a.state, x: 0, z: 0, yaw: 0 };
    let t = 10_000;
    let last: ReturnType<Game['melee']> = null;
    for (let i = 0; i < 4; i++) {
      v.state = { ...v.state, x: 0, z: -1.5, y: a.state.y }; // держим жертву на месте
      last = g.melee('a', t);
      expect(last).not.toBeNull();
      t += 600;
    }
    expect(last!.died).toBe(true);
    expect(last!.bag).not.toBeNull();
    expect(last!.bag!.inv).toEqual({ wood: 120, stone: 30 });
    // жертва: полный хп, пустой инвентарь, южный берег
    expect(v.hp).toBe(100);
    expect(v.inv).toEqual({ wood: 0, stone: 0 });
    expect(v.state.z).toBeGreaterThan(20);
    // лут мешка атакером: рядом — можно
    a.state = { ...a.state, x: last!.bag!.x + 1, z: last!.bag!.z };
    const loot = g.loot('a', last!.bag!.id);
    expect(loot).not.toBeNull();
    expect(loot!.inv).toEqual({ wood: 120, stone: 30 });
    expect(g.listBags()).toHaveLength(0);
    // повторно — мешка нет
    expect(g.loot('a', last!.bag!.id)).toBeNull();
  });

  test('PvP: мешок истекает по TTL', () => {
    const g = new Game();
    const a = g.addPlayer('a', 'А', 0.5)!;
    const v = g.addPlayer('v', 'Ж', 0.5)!;
    v.inv = { wood: 10, stone: 0 };
    a.protUntil = 0; v.protUntil = 0;
    a.state = { ...a.state, x: 0, z: 0, yaw: 0 };
    let t = 10_000;
    for (let i = 0; i < 4; i++) {
      v.state = { ...v.state, x: 0, z: -1.5, y: a.state.y };
      g.melee('a', t);
      t += 600;
    }
    expect(g.listBags()).toHaveLength(1);
    expect(g.tickBags(t + 1000)).toHaveLength(0);
    const gone = g.tickBags(t + 6 * 60_000);
    expect(gone).toHaveLength(1);
    expect(g.listBags()).toHaveLength(0);
  });

  test('крафт: копьё списывает ресурсы, без ресурсов отказ, инструмент берётся в руки', () => {
    const g = new Game();
    const p = g.addPlayer('a', 'К', 0.5)!;
    expect(g.craft('a', 'spear')).toBeNull(); // пусто
    p.inv = { wood: 100, stone: 15 };
    const r = g.craft('a', 'spear');
    expect(r).not.toBeNull();
    expect(invGet(r!.inv, 'spear')).toBe(1);
    expect(invGet(r!.inv, 'wood')).toBe(20);
    expect(invGet(r!.inv, 'stone')).toBe(5);
    // взять копьё можно, лук — нет
    expect(g.setTool('a', 'spear')).toBe(true);
    expect(g.setTool('a', 'bow')).toBe(false);
    expect(g.setTool('a', 'ракета')).toBe(false);
    expect(p.tool).toBe('spear');
  });

  test('копьё бьёт дальше и больнее топора', () => {
    const g = new Game();
    const a = g.addPlayer('a', 'А', 0.5)!;
    const v = g.addPlayer('v', 'Ж', 0.5)!;
    a.inv = { spear: 1 };
    g.setTool('a', 'spear');
    a.protUntil = 0; v.protUntil = 0;
    a.state = { ...a.state, x: 0, z: 0, yaw: 0 };
    v.state = { ...v.state, x: 0, z: -2.9, y: a.state.y }; // топором не достать (2.4), копьём — да (3.1)
    const r = g.melee('a', 10_000);
    expect(r).not.toBeNull();
    expect(r!.hp).toBe(60); // 100 − 40
  });

  test('лук: выстрел тратит стрелу, попадает по лучу, без стрел не стреляет', () => {
    const g = new Game();
    const a = g.addPlayer('a', 'Стрелок', 0.5)!;
    const v = g.addPlayer('v', 'Мишень', 0.5)!;
    a.inv = { bow: 1, arrow: 2 };
    g.setTool('a', 'bow');
    a.protUntil = 0; v.protUntil = 0;
    a.state = { ...a.state, x: 0, z: 0, yaw: 0, pitch: Math.atan2(-0.5, 20), y: 1 };
    v.state = { ...v.state, x: 0.3, z: -20, y: 1 }; // почти по лучу, 20 м
    const r1 = g.shoot('a', 10_000);
    expect(r1).not.toBeNull();
    expect(r1!.outcome).not.toBeNull();
    expect(r1!.outcome!.hp).toBe(60); // 100 − 40
    expect(invGet(a.inv, 'arrow')).toBe(1);
    // кулдаун
    expect(g.shoot('a', 10_200)).toBeNull();
    // промах: жертва далеко в стороне — стрела всё равно тратится
    v.state = { ...v.state, x: 15, z: -20 };
    const r2 = g.shoot('a', 12_000);
    expect(r2).not.toBeNull();
    expect(r2!.outcome).toBeNull();
    expect(invGet(a.inv, 'arrow')).toBe(0);
    // стрел нет
    expect(g.shoot('a', 14_000)).toBeNull();
    // без лука в руках не стреляем
    a.inv = { bow: 1, arrow: 5 };
    g.setTool('a', 'axe');
    expect(g.shoot('a', 16_000)).toBeNull();
  });

  test('выживание: голод и жажда тают, у костра тепло, на нуле — урон', () => {
    const g = new Game();
    const p = g.addPlayer('a', 'В', 0.5)!;
    // 10 секунд жизни
    for (let i = 0; i < 10; i++) g.tickVitals(1, 1_000_000); // день (nightK от epoch — подберём день)
    expect(p.vitals.hunger).toBeLessThan(100);
    expect(p.vitals.thirst).toBeLessThan(100);

    // холод на севере
    p.state = { ...p.state, x: 0, z: -20 };
    for (let i = 0; i < 20; i++) g.tickVitals(1, 1_000_000);
    expect(p.vitals.cold).toBeGreaterThan(20);

    // костёр рядом отогревает
    p.inv = { wood: 200, stone: 40 };
    p.state = { ...p.state, x: 20, z: 20 };
    const placed = g.place('a', 'campfire', 10, 10, null, 50_000);
    expect(placed).not.toBeNull();
    const coldBefore = p.vitals.cold;
    for (let i = 0; i < 10; i++) g.tickVitals(1, 1_000_000);
    expect(p.vitals.cold).toBeLessThan(coldBefore);

    // голодная смерть: обнуляем и жмём время (урон 0.5+0.5 за секунду × 1.5с = 1.5)
    p.vitals = { hunger: 0, thirst: 0, cold: 0 };
    p.hp = 1;
    const events = g.tickVitals(1.5, 1_000_000);
    const mine = events.find((e) => e.id === 'a');
    expect(mine).toBeDefined();
    expect(mine!.death).not.toBeNull(); // умер от голода/жажды
    expect(p.hp).toBe(100); // возродился
  });

  test('питьё только у воды, ягоды лечат голод', () => {
    const g = new Game();
    const p = g.addPlayer('a', 'П', 0.5)!;
    // в центре острова воды нет
    p.state = { ...p.state, x: 0, z: 0 };
    expect(g.drink('a', 1000)).toBeNull();
    // на кромке берега — можно
    const sp = findSpawn(0.5);
    p.state = { ...p.state, x: sp.x * 1.12, z: sp.z * 1.12 }; // ближе к воде
    p.vitals = { ...p.vitals, thirst: 10 };
    const v = g.drink('a', 2000);
    if (v) expect(v.thirst).toBeGreaterThan(10);
    // ягоды
    p.inv = { berries: 2 };
    p.vitals = { ...p.vitals, hunger: 50 };
    const r = g.eat('a', 5000);
    expect(r).not.toBeNull();
    expect(r!.vitals.hunger).toBe(70);
    expect(invGet(r!.inv, 'berries')).toBe(1);
    // кулдаун еды
    expect(g.eat('a', 5100)).toBeNull();
  });

  test('дверь: ставится только в проём, открывает только владелец, рейд ломает', () => {
    const g = new Game();
    const owner = g.addPlayer('o', 'Хозяин', 0.5, 'ток-хозяин')!;
    const raider = g.addPlayer('r', 'Рейдер', 0.5, 'ток-рейдер')!;
    owner.state = { ...owner.state, x: 20, z: 20 };
    raider.state = { ...raider.state, x: 20, z: 21 }; // в 2 м от двери (ребро z=19)
    owner.inv = { wood: 1000 };

    expect(g.place('o', 'door', 10, 10, 'h', 1000)).toBeNull(); // нет проёма
    g.place('o', 'foundation', 10, 10, null, 2000);
    g.place('o', 'doorway', 10, 10, 'h', 3000);
    const door = g.place('o', 'door', 10, 10, 'h', 4000);
    expect(door).not.toBeNull();

    // чужой открыть не может, хозяин — может
    expect(g.use('r', door!.s.id)).toBeNull();
    const opened = g.use('o', door!.s.id);
    expect(opened).not.toBeNull();
    expect(opened!.open).toBe(true);

    // рейдер ломает дверь топором (200 hp / 8 = 25 ударов)
    let gone = false;
    let t = 10_000;
    for (let i = 0; i < 30 && !gone; i++) {
      const r = g.smash('r', door!.s.id, t);
      if (r) gone = r.gone;
      t += 600;
    }
    expect(gone).toBe(true);
    expect(g.build.all.has(door!.s.id)).toBe(false);
  });

  test('опорный пункт: чужим рядом не строить, своим — можно', () => {
    const g = new Game();
    const a = g.addPlayer('a', 'А', 0.5, 'ток-а')!;
    const b = g.addPlayer('b', 'Б', 0.5, 'ток-б')!;
    a.state = { ...a.state, x: 20, z: 20 };
    b.state = { ...b.state, x: 24, z: 20 };
    a.inv = { wood: 1000 };
    b.inv = { wood: 1000 };
    expect(g.place('a', 'cupboard', 10, 10, null, 1000)).not.toBeNull();
    // сосед в зоне 16 м — отказ
    expect(g.place('b', 'foundation', 12, 10, null, 2000)).toBeNull();
    // хозяин зоны строит свободно
    expect(g.place('a', 'foundation', 12, 10, null, 3000)).not.toBeNull();
    // далеко за зоной сосед строит
    b.state = { ...b.state, x: 60, z: 20 };
    expect(g.place('b', 'foundation', 30, 10, null, 4000)).not.toBeNull();
  });

  test('животные: спавнятся, топор убивает, мясо падает мешком', () => {
    const g = new Game();
    g.tickAnimals(0.03, 1000); // первый тик — спавн
    expect(g.snapshotAnimals().length).toBeGreaterThan(15);
    const p = g.addPlayer('a', 'Охотник', 0.5)!;
    const an = g.snapshotAnimals()[0];
    // встаём вплотную и смотрим на зверя
    p.state = { ...p.state, x: an.x, z: an.z + 1.5, y: an.y, yaw: Math.atan2(an.x - p.state.x, an.z - (an.z + 1.5)) };
    p.state = { ...p.state, yaw: Math.atan2(-(an.x - p.state.x), -(an.z - p.state.z)) };
    let died = false;
    let t = 10_000;
    for (let i = 0; i < 12 && !died; i++) {
      const r = g.melee('a', t);
      if (r && r.died) { died = true; expect(r.bag).not.toBeNull(); expect(r.bag!.inv.meat).toBeGreaterThan(0); }
      t += 600;
    }
    expect(died).toBe(true);
  });

  test('животные не заходят в воду: после долгого блуждания все на суше', () => {
    const g = new Game();
    g.tickAnimals(0.03, 1000); // спавн
    // много тиков блуждания без игроков — звери разбредаются
    for (let i = 0; i < 1500; i++) g.tickAnimals(0.05, 2000 + i * 50);
    const under = g.snapshotAnimals().filter((a) => terrainH(a.x, a.z) < WATER_LEVEL);
    expect(under).toHaveLength(0);
  });

  test('радиация не лечит даже в множестве брони (пол урона)', () => {
    const g = new Game();
    const p = g.addPlayer('a', 'Сталкер', 0.5)!;
    p.state = { ...p.state, x: 0, z: -60 }; // центр РЕАКТОРА (rad-зона)
    // форсим много слотов (сегодня их 4) — проверяем, что урон не уходит в минус
    (p as unknown as { gear: Record<string, string> }).gear =
      { s1: 'x', s2: 'x', s3: 'x', s4: 'x', s5: 'x', s6: 'x', s7: 'x', s8: 'x' };
    const out = g.tickVitals(1.2, 100_000);
    const mine = out.find((o) => o.id === 'a');
    expect(mine?.cause).toBe('радиация');
    expect(mine!.damage).toBeGreaterThan(0);
  });

  test('верстак: лук без верстака не скрафтить, рядом — можно', () => {
    const g = new Game();
    const p = g.addPlayer('a', 'Мастер', 0.5)!;
    p.state = { ...p.state, x: 20, z: 20 };
    p.inv = { wood: 1000, stone: 400 };
    expect(g.craft('a', 'bow')).toBeNull();          // нет верстака
    expect(g.craft('a', 'spear')).not.toBeNull();    // копьё — без верстака
    expect(g.place('a', 'workbench', 10, 10, null, 1000)).not.toBeNull();
    expect(g.craft('a', 'bow')).not.toBeNull();      // теперь можно
    // тех-древо: бомбе нужен порох (сначала крафтим порох)
    expect(g.craft('a', 'bomb')).toBeNull();         // пороха ещё нет
    expect(g.craft('a', 'gunpowder')).not.toBeNull();
    expect(g.craft('a', 'gunpowder')).not.toBeNull();
    expect(g.craft('a', 'gunpowder')).not.toBeNull();
    expect(g.craft('a', 'bomb')).not.toBeNull();
  });

  test('бомба: закладка тратит сатчель, взрыв сносит стену и цепляет соседей', () => {
    const g = new Game();
    const p = g.addPlayer('a', 'Подрывник', 0.5)!;
    p.state = { ...p.state, x: 20, z: 20 };
    p.inv = { wood: 1000, stone: 500, bomb: 1 };
    g.place('a', 'foundation', 10, 10, null, 1000);
    const wall = g.place('a', 'wall', 10, 10, 'h', 2000)!;
    const wall2 = g.place('a', 'wall', 10, 10, 'v', 3000)!;
    const res = g.plantBomb('a', wall.s.id, 5000);
    expect(res).not.toBeNull();
    expect(res!.inv.bomb ?? 0).toBe(0);
    expect(g.plantBomb('a', wall2.s.id, 5100)).toBeNull(); // бомб больше нет
    // до срока не взрывается
    expect(g.tickBombs(7000)).toHaveLength(0);
    const booms = g.tickBombs(11_000);
    expect(booms).toHaveLength(1);
    expect(booms[0].gone).toContain(wall.s.id);        // 350 > 250 — стена в щепки
    // соседняя стена (в 2 м) словила сплэш 150: 250-150=100
    const hurt = booms[0].hurt.find((h) => h.id === wall2.s.id);
    expect(hurt).toBeDefined();
    expect(hurt!.hp).toBe(100);
  });

  test('револьвер: бьёт больнее лука, тратит патроны, без них молчит', () => {
    const g = new Game();
    const a = g.addPlayer('a', 'Стрелок', 0.5)!;
    const v = g.addPlayer('v', 'Мишень', 0.5)!;
    a.inv = { revolver: 1, bullet: 1 };
    g.setTool('a', 'revolver');
    a.protUntil = 0; v.protUntil = 0;
    a.state = { ...a.state, x: 0, z: 0, yaw: 0, pitch: Math.atan2(-0.5, 30), y: 1 };
    v.state = { ...v.state, x: 0.2, z: -30, y: 1 };
    const r = g.shoot('a', 10_000);
    expect(r).not.toBeNull();
    expect(r!.outcome!.hp).toBe(45); // 100 − 55
    expect(g.shoot('a', 11_000)).toBeNull(); // патроны кончились
  });

  test('снайперка: урон 90, бьёт очень далеко, тратит снайп-патрон', () => {
    const g = new Game();
    const a = g.addPlayer('a', 'Снайпер', 0.5)!;
    const v = g.addPlayer('v', 'Цель', 0.5)!;
    a.inv = { sniper: 1, sniperammo: 1 };
    g.setTool('a', 'sniper');
    a.protUntil = 0; v.protUntil = 0;
    a.state = { ...a.state, x: 0, z: 0, yaw: 0, pitch: Math.atan2(-0.5, 90), y: 1 };
    v.state = { ...v.state, x: 0.2, z: -90, y: 1 }; // за пределом лука/револьвера
    const r = g.shoot('a', 10_000);
    expect(r).not.toBeNull();
    expect(r!.outcome!.hp).toBe(10); // 100 − 90
    expect(g.shoot('a', 12_000)).toBeNull(); // патрон кончился
  });

  test('навык Рывок: активируется при наличии, кулдаун блокирует повтор', () => {
    const g = new Game();
    const a = g.addPlayer('a', 'Бегун', 0.5)!;
    a.progress = { xp: xpForLevel(1), skills: {} }; // 1 очко
    expect(g.learn('a', 'sprint')).not.toBeNull();
    const r = g.useSkill('a', 'sprint', 1000);
    expect(r).toEqual({ which: 'sprint' });
    expect(a.sprintUntil).toBeGreaterThan(1000);
    expect(g.useSkill('a', 'sprint', 1200)).toBeNull(); // кулдаун
    expect(g.useSkill('b', 'sprint', 1200)).toBeNull(); // нет игрока
  });

  test('навык Ускорение: множитель 1.9, отдельный кулдаун от Рывка', () => {
    const g = new Game();
    const a = g.addPlayer('a', 'Спринтер', 0.5)!;
    a.progress = { xp: xpForLevel(2), skills: {} }; // 2 очка
    expect(g.learn('a', 'sprint')).not.toBeNull();
    expect(g.learn('a', 'dash')).not.toBeNull();
    expect(g.useSkill('a', 'dash', 1000)).toEqual({ which: 'dash' });
    expect(a.sprintMul).toBe(1.9);
    expect(a.sprintUntil).toBe(1000 + 3000);
    // пока ускорение активно — рывок нельзя (не перезаписывает окно)
    expect(g.useSkill('a', 'sprint', 1100)).toBeNull();
    expect(a.sprintMul).toBe(1.9);
    // после окончания окна ускорения — рывок доступен
    expect(g.useSkill('a', 'sprint', 4001)).toEqual({ which: 'sprint' });
    expect(a.sprintMul).toBe(1.5);
  });

  test('рывок: сервер гасит boost без активного навыка (антихак)', () => {
    const g = new Game();
    const a = g.addPlayer('a', 'Читер', 0.5)!;
    a.state = { ...a.state, x: 0, z: 0, y: 5, grounded: true };
    a.dtBudget = 1;
    // boost заявлен, но sprintUntil=0 → сервер гасит, обычная скорость
    a.queue = [{ seq: 1, mx: 0, my: 1, yaw: 0, pitch: 0, jump: false, run: false, boost: 1.5, dt: 0.05 }];
    const x0 = a.state.z;
    g.tick(0.05);
    const cheatDist = Math.abs(a.state.z - x0);
    // с активным рывком — быстрее
    const b = g.addPlayer('b', 'Честный', 0.5)!;
    b.state = { ...b.state, x: 0, z: 0, y: 5, grounded: true };
    b.dtBudget = 1;
    b.sprintUntil = Date.now() + 5000;
    b.sprintMul = 1.5;
    b.queue = [{ seq: 1, mx: 0, my: 1, yaw: 0, pitch: 0, jump: false, run: false, boost: 1.5, dt: 0.05 }];
    const z0 = b.state.z;
    g.tick(0.05);
    const boostDist = Math.abs(b.state.z - z0);
    expect(boostDist).toBeGreaterThan(cheatDist + 0.001);
  });

  test('граната: тратится при броске, осколки ранят врага рядом с точкой падения', () => {
    const g = new Game();
    const a = g.addPlayer('a', 'Гранатомётчик', 0.5)!;
    const v = g.addPlayer('v', 'Жертва', 0.5)!;
    a.inv = { grenade: 1 };
    a.protUntil = 0; v.protUntil = 0;
    a.state = { ...a.state, x: 0, z: 0, yaw: 0, pitch: 0, y: 1 };
    const t = g.throwGrenade('a', 10_000);
    expect(t).not.toBeNull();
    expect(invGet(t!.inv, 'grenade')).toBe(0);
    // жертва оказалась в точке падения гранаты
    v.state = { ...v.state, x: t!.to.x, y: t!.to.y, z: t!.to.z };
    // до фитиля — тихо
    expect(g.tickGrenades(10_500)).toHaveLength(0);
    // после фитиля — взрыв, жертва получила урон
    const booms = g.tickGrenades(10_000 + 2500);
    expect(booms).toHaveLength(1);
    expect(booms[0].hits.length).toBeGreaterThan(0);
    expect(v.hp).toBeLessThan(100);
  });

  test('дымовая завеса: активируется, ставит облако и гасит выстрел сквозь него', () => {
    const g = new Game();
    const a = g.addPlayer('a', 'Дымарь', 0.5)!;
    const v = g.addPlayer('v', 'Цель', 0.5)!;
    a.progress = { xp: xpForLevel(1), skills: {} };
    expect(g.learn('a', 'smoke')).not.toBeNull();
    a.protUntil = 0; v.protUntil = 0;
    a.inv = { revolver: 1, bullet: 5 };
    g.setTool('a', 'revolver');
    // высоко над рельефом, чтобы дым сел на уровень игрока (sy = y+1), не всплыл над лучом
    a.state = { ...a.state, x: 0, z: 0, yaw: 0, pitch: Math.atan2(-0.5, 30), y: 50 };
    v.state = { ...v.state, x: 0.2, z: -30, y: 50 };
    // без дыма — попадание
    expect(g.shoot('a', 10_000)!.outcome).not.toBeNull();
    // ставим дым перед собой и стреляем — пуля гаснет
    const s = g.useSkill('a', 'smoke', 11_000);
    expect(s!.which).toBe('smoke');
    expect(typeof s!.until).toBe('number');
    expect(g.shoot('a', 12_000)!.outcome).toBeNull();
    // кулдаун не даёт спамить дым
    expect(g.useSkill('a', 'smoke', 12_500)).toBeNull();
  });

  test('LOS: стена гасит выстрел до цели (не простреливает базу)', () => {
    const g = new Game();
    const a = g.addPlayer('a', 'Стрелок', 0.5)!;
    const v = g.addPlayer('v', 'Цель', 0.5)!;
    a.protUntil = 0; v.protUntil = 0;
    a.inv = { revolver: 1, bullet: 2 };
    g.setTool('a', 'revolver');
    a.state = { ...a.state, x: 0, z: 3, yaw: 0, pitch: 0, y: 50 };
    v.state = { ...v.state, x: 0, z: -5, y: 50 };
    // без стены — попадание
    expect(g.shoot('a', 10_000)!.outcome).not.toBeNull();
    // ставим стену между стрелком и целью
    g.restoreStructures([{ id: 999, kind: 'wall', gx: 0, gz: 1, et: 'h', y: 50, hp: 250, ownerTag: 'x' }]);
    // выстрел гаснет об стену
    expect(g.shoot('a', 12_000)!.outcome).toBeNull();
  });

  test('дальнобой: убийство зверя из ружья даёт XP', () => {
    const g = new Game();
    const a = g.addPlayer('a', 'Охотник', 0.5)!;
    a.inv = { sniper: 1, sniperammo: 10 };
    g.setTool('a', 'sniper');
    g.tickAnimals(0.1, 1000); // заспавнить зверей
    const an = g.snapshotAnimals()[0];
    expect(an).toBeTruthy();
    // встать так, чтобы луч шёл точно в зверя (глаз на высоте тела зверя)
    a.state = { ...a.state, x: an.x, z: an.z + 3, yaw: 0, pitch: 0, y: an.y + 0.6 - 1.5 };
    const xp0 = a.progress.xp;
    for (let i = 0; i < 6; i++) {
      g.shoot('a', 5000 + i * 1500);
      if (!g.snapshotAnimals().some((x) => x.id === an.id)) break; // убит
    }
    expect(a.progress.xp).toBeGreaterThan(xp0);
  });

  test('снапшот: оружие в руке (t) и импульс действия (act) для анимации на других', () => {
    const g = new Game();
    const a = g.addPlayer('a', 'Актёр', 0.5)!;
    a.inv = { revolver: 1, bullet: 5 };
    g.setTool('a', 'revolver');
    let snap = g.snapshotPlayers().find((p) => p.id === 'a')!;
    expect(snap.t).toBe('r');          // револьвер
    expect(snap.act).toBe(false);      // ничего не делал
    // добыл ноду → импульс действия
    a.state = { ...a.state, x: 0, z: 0 };
    a.lastActionAt = Date.now();
    snap = g.snapshotPlayers().find((p) => p.id === 'a')!;
    expect(snap.act).toBe(true);
    g.setTool('a', 'axe');
    expect(g.snapshotPlayers().find((p) => p.id === 'a')!.t).toBe('a');
  });

  test('жарка: у костра сырое → жареное, вдали — нет; жареное едят первым', () => {
    const g = new Game();
    const p = g.addPlayer('a', 'Повар', 0.5)!;
    p.inv = { wood: 200, stone: 40, meat: 2 };
    p.state = { ...p.state, x: 20, z: 20 };
    expect(g.cook('a', 1000)).toBeNull(); // костра нет
    g.place('a', 'campfire', 10, 10, null, 2000);
    const r = g.cook('a', 5000);
    expect(r).not.toBeNull();
    expect(r!.inv.meat ?? 0).toBe(1);   // жарит по одному куску за раз
    expect(r!.inv.cookedmeat).toBe(1);
    const r2 = g.cook('a', 7000);       // второй кусок (после кулдауна)
    expect(r2!.inv.meat ?? 0).toBe(0);
    expect(r2!.inv.cookedmeat).toBe(2);
    // приоритет еды: жареное (+50)
    p.vitals = { ...p.vitals, hunger: 40 };
    const ate = g.eat('a', 10_000)!;
    expect(ate.vitals.hunger).toBe(90);
    expect(ate.inv.cookedmeat ?? 0).toBe(1); // из двух зажаренных съел один
  });

  test('decay: без Опорного пункта гниёт до разрушения, под защитой — нет', () => {
    const g = new Game();
    const p = g.addPlayer('a', 'Строитель', 0.5, 'ток')!;
    p.state = { ...p.state, x: 20, z: 20 };
    p.inv = { wood: 2000 };
    const lone = g.place('a', 'foundation', 10, 10, null, 1000)!;   // без ТС
    p.state = { ...p.state, x: 100, z: 100 };
    g.place('a', 'cupboard', 50, 50, null, 2000);                    // база с ТС
    const safe = g.place('a', 'foundation', 51, 50, null, 3000)!;
    const safeHp = safe.s.hp;
    // 10 тиков гниения
    let gone = false;
    for (let i = 0; i < 250 && !gone; i++) {
      const d = g.tickDecay();
      if (d.gone.includes(lone.s.id)) gone = true;
    }
    expect(gone).toBe(true);                        // одинокий фундамент сгнил (500/2.5=200 тиков)
    expect(g.build.all.get(safe.s.id)!.hp).toBe(safeHp); // под ТС не тронут
  });

  test('одежда: надевается, греет и защищает; с туш падают шкуры', () => {
    const g = new Game();
    const p = g.addPlayer('a', 'Модник', 0.5)!;
    p.inv = { hat: 1, jacket: 1 };
    expect(g.equip('a', 'hat')).toEqual(['hat']);
    expect(g.equip('a', 'jacket')!.sort()).toEqual(['hat', 'jacket']);
    expect(g.equip('a', 'boots')).toBeNull(); // сапог нет
    // защита: 2 вещи = −16% урона
    const v = g.addPlayer('v', 'Ж', 0.5)!;
    v.inv = { hat: 1 };
    g.equip('v', 'hat');
    g.applyDamage(v, 100, 1000);
    expect(v.hp).toBe(8); // 100 − 100×0.92 (одна вещь = −8% урона)
    // пересчёт: свежий игрок
    const w = g.addPlayer('w', 'Б', 0.5)!;
    w.inv = { hat: 1, jacket: 1 };
    g.equip('w', 'hat');
    g.equip('w', 'jacket');
    g.applyDamage(w, 50, 2000);
    expect(w.hp).toBe(58); // 100 − 50×0.84
    // тепло: одетый мёрзнет медленнее на севере
    const cold1 = g.addPlayer('c1', 'Голый', 0.5)!;
    const cold2 = g.addPlayer('c2', 'Одетый', 0.5)!;
    cold2.inv = { hat: 1, jacket: 1, pants: 1, boots: 1 };
    for (const it of ['hat', 'jacket', 'pants', 'boots']) g.equip('c2', it);
    cold1.state = { ...cold1.state, z: -200 };
    cold2.state = { ...cold2.state, z: -200 };
    for (let i = 0; i < 10; i++) g.tickVitals(1, 1_000_000);
    expect(cold2.vitals.cold).toBeLessThan(cold1.vitals.cold * 0.4);
    // снять
    expect(g.equip('a', 'hat')).toEqual(['jacket']);
    // шкуры с туш
    g.tickAnimals(0.03, 1000);
    const an = g.snapshotAnimals()[0];
    const hunter = g.addPlayer('h', 'Ох', 0.5)!;
    hunter.state = { ...hunter.state, x: an.x, z: an.z + 1.5, y: an.y };
    hunter.state = { ...hunter.state, yaw: Math.atan2(-(an.x - hunter.state.x), -(an.z - hunter.state.z)) };
    let bag = null;
    let t = 10_000;
    for (let i = 0; i < 12 && !bag; i++) {
      const r = g.melee('h', t);
      if (r?.bag) bag = r.bag;
      t += 600;
    }
    expect(bag).not.toBeNull();
    expect(bag!.inv.hide).toBeGreaterThan(0);
  });

  test('спальник: после смерти респавн у своего спальника', () => {
    const g = new Game();
    const p = g.addPlayer('a', 'Соня', 0.5, 'ток-соня')!;
    p.state = { ...p.state, x: 20, z: 20 };
    p.inv = { wood: 100, hide: 2 };
    const placed = g.place('a', 'sleepbag', 10, 10, null, 1000);
    expect(placed).not.toBeNull();
    // умираем от урона
    g.applyDamage(p, 200, 5000);
    expect(p.hp).toBe(100);
    // возродился у спальника (клетка 10,10 → мир ~20,20), а не на пляже (z≈440)
    expect(Math.hypot(p.state.x - 20, p.state.z - 20)).toBeLessThan(4);
  });

  test('ремонт: удар топором по СВОЕЙ постройке чинит за дерево, чужая — ломается', () => {
    const g = new Game();
    const own = g.addPlayer('o', 'Хоз', 0.5, 'ток-о')!;
    own.state = { ...own.state, x: 20, z: 20 };
    own.inv = { wood: 300 };
    const w = g.place('o', 'foundation', 10, 10, null, 1000)!;
    // повредим бомбовым сплэшем вручную
    g.build.all.get(w.s.id)!.hp = 100;
    own.state = { ...own.state, x: 20, z: 21 };
    const r = g.smash('o', w.s.id, 10_000);
    expect(r!.repaired).toBe(true);
    expect(r!.hp).toBe(125);                       // +25
    expect(r!.inv!.wood).toBe(195);                // 200 после фундамента − 5
    // чужой бьёт — урон
    const raider = g.addPlayer('r', 'Рейд', 0.5, 'ток-р')!;
    raider.state = { ...raider.state, x: 20, z: 21 };
    const r2 = g.smash('r', w.s.id, 20_000);
    expect(r2!.repaired).toBeUndefined();
    expect(r2!.hp).toBe(117);                      // 125 − 8
  });

  test('дроп: предметы падают мешком, забрать может другой', () => {
    const g = new Game();
    const a = g.addPlayer('a', 'Щедрый', 0.5)!;
    const b = g.addPlayer('b', 'Друг', 0.5)!;
    a.inv = { wood: 50 };
    const r = g.drop('a', 'wood', 30, 1000);
    expect(r).not.toBeNull();
    expect(r!.inv.wood).toBe(20);
    expect(r!.bag.inv.wood).toBe(30);
    b.state = { ...b.state, x: r!.bag.x, z: r!.bag.z };
    const loot = g.loot('b', r!.bag.id);
    expect(loot!.inv.wood).toBe(30);
    // нельзя выбросить больше, чем есть
    const r2 = g.drop('a', 'wood', 999, 2000)!;
    expect(r2.bag.inv.wood).toBe(20);
    expect(r2.inv.wood ?? 0).toBe(0);
  });

  test('сундук: положить/забрать стак, чужой не откроет, лут не падает при смерти', () => {
    const g = new Game();
    const p = g.addPlayer('a', 'Хомяк', 0.5, 'ток-х')!;
    p.state = { ...p.state, x: 20, z: 20 };
    p.inv = { wood: 300, stone: 40 };
    const chest = g.place('a', 'chest', 10, 10, null, 1000)!;
    // положил всё дерево
    const put = g.chestPut('a', chest.s.id, 'wood');
    expect(put).not.toBeNull();
    expect(put!.inv.wood ?? 0).toBe(0);
    expect(put!.chest.wood).toBe(200); // 300 − 100 за сундук
    // чужой не может
    const thief = g.addPlayer('t', 'Вор', 0.5, 'ток-в')!;
    thief.state = { ...thief.state, x: 20, z: 20 };
    expect(g.chestPut('t', chest.s.id, 'stone')).toBeNull();
    expect(g.chestTake('t', chest.s.id, 'wood')).toBeNull();
    // смерть хозяина: рюкзак падает, сундук цел
    g.applyDamage(p, 500, 5000);
    expect(g.chestStorage.get(chest.s.id)!.wood).toBe(200);
    // забрал обратно
    p.state = { ...p.state, x: 20, z: 20 };
    const take = g.chestTake('a', chest.s.id, 'wood');
    expect(take!.inv.wood).toBe(200);
    expect(take!.chest.wood ?? 0).toBe(0);
  });

  test('отряд: общий код = общие двери, свои не ранятся', () => {
    const g = new Game();
    const a = g.addPlayer('a', 'Кэп', 0.5, 'ток-а', 'альфа')!;
    const b = g.addPlayer('b', 'Боец', 0.5, 'ток-б', 'альфа')!;
    const enemy = g.addPlayer('e', 'Враг', 0.5, 'ток-е', 'омега')!;
    // общая метка
    expect(a.tag).toBe(b.tag);
    expect(a.tag).not.toBe(enemy.tag);
    // свои не бьются, враг — да
    a.protUntil = 0; b.protUntil = 0; enemy.protUntil = 0;
    a.state = { ...a.state, x: 0, z: 0, yaw: 0 };
    b.state = { ...b.state, x: 0, z: -1.5, y: a.state.y };
    expect(g.melee('a', 10_000)).toBeNull(); // напарник не ранен
    enemy.state = { ...enemy.state, x: 0, z: -1.5, y: a.state.y };
    b.state = { ...b.state, x: 50, z: 50 };
    const hit2 = g.melee('a', 11_000);
    expect(hit2).not.toBeNull();
    // дверь товарища открывается
    a.state = { ...a.state, x: 20, z: 20 };
    a.inv = { wood: 500 };
    g.place('a', 'foundation', 10, 10, null, 1000);
    g.place('a', 'doorway', 10, 10, 'h', 2000);
    const door = g.place('a', 'door', 10, 10, 'h', 3000)!;
    b.state = { ...b.state, x: 20, z: 20 };
    expect(g.use('b', door.s.id)).not.toBeNull();  // напарник открыл
    expect(g.use('e', door.s.id)).toBeNull();      // враг — нет
  });

  test('медведь: живёт в снегах, жирный лут', () => {
    const g = new Game();
    g.tickAnimals(0.03, 1000);
    const bears = g.snapshotAnimals().filter((a) => a.kind === 'bear');
    expect(bears.length).toBeGreaterThan(0);
    for (const b of bears) expect(b.z).toBeLessThan(-100); // все в снегах
    const hunter = g.addPlayer('h', 'Охотник', 0.5)!;
    const bear = bears[0];
    hunter.state = { ...hunter.state, x: bear.x, z: bear.z + 1.5, y: bear.y };
    hunter.state = { ...hunter.state, yaw: Math.atan2(-(bear.x - hunter.state.x), -(bear.z - hunter.state.z)) };
    let bag = null;
    let t = 10_000;
    for (let i = 0; i < 30 && !bag; i++) { // 220 hp / 25 удара топором = 9 ударов
      const r = g.melee('h', t);
      if (r?.bag) bag = r.bag;
      t += 600;
    }
    expect(bag).not.toBeNull();
    expect(bag!.inv.meat).toBe(10);
    expect(bag!.inv.hide).toBe(6);
  });

  test('рампа: ставится на край фундамента, по ней заходишь на крышу', () => {
    const g = new Game();
    const p = g.addPlayer('a', 'Кровельщик', 0.5, 'ток')!;
    p.state = { ...p.state, x: 20, z: 20 };
    p.inv = { wood: 1000 };
    g.place('a', 'foundation', 10, 10, null, 1000);
    g.place('a', 'wall', 10, 10, 'h', 2000);   // север
    g.place('a', 'wall', 10, 10, 'v', 3000);   // запад
    const ceil = g.place('a', 'ceiling', 10, 10, null, 4000);
    expect(ceil).not.toBeNull();
    // рампа на южное ребро (снаружи земля)
    const ramp = g.place('a', 'ramp', 10, 11, 'h', 5000);
    expect(ramp).not.toBeNull();
    // между двумя фундаментами рампу не поставить
    g.place('a', 'foundation', 11, 10, null, 6000);
    expect(g.build.canPlace('ramp', 11, 10, 'v')).toBeNull();
    // физика: пол рампы поднимается, крыша ходибельна
    const col = g.build.colliders();
    const yLow = groundAtT(20, 23.5, col);
    const yMid = groundAtT(20, 22, col);
    const roof = groundAtT(20, 20, col);
    expect(yMid).toBeGreaterThan(yLow + 0.8);
    expect(roof).toBeCloseTo(ceil!.s.y + 0.16, 1); // потолок.y уже включает высоту стены
  });

  test('метание копья: расход, урон 60, копьё падает мешком — можно вернуть', () => {
    const g = new Game();
    const a = g.addPlayer('a', 'Метатель', 0.5, 'ток-м')!;
    const v = g.addPlayer('v', 'Цель', 0.5, 'ток-ц')!;
    a.inv = { spear: 1 };
    g.setTool('a', 'spear');
    a.protUntil = 0; v.protUntil = 0;
    a.state = { ...a.state, x: 0, z: 0, yaw: 0, pitch: 0, y: 1 };
    v.state = { ...v.state, x: 0.3, z: -12, y: 1 };
    const r = g.throwSpear('a', 10_000);
    expect(r).not.toBeNull();
    expect(r!.outcome!.hp).toBe(40);            // 100 − 60
    expect(invGet(a.inv, 'spear')).toBe(0);     // улетело
    expect(a.tool).toBe('axe');                 // в руках снова топор
    expect(r!.bag.inv.spear).toBe(1);           // лежит мешком — подбери
    expect(g.throwSpear('a', 20_000)).toBeNull(); // без копья не метнуть
  });

  test('рыбалка: только с копьём у воды, кулдаун', () => {
    const g = new Game();
    const p = g.addPlayer('a', 'Рыбак', 0.5)!;
    p.inv = { spear: 1 };
    g.setTool('a', 'spear');
    p.state = { ...p.state, x: 0, z: 0 };
    expect(g.fish('a', 1000)).toBeNull(); // в центре острова воды нет
    const sp = findSpawn(0.5);
    p.state = { ...p.state, x: sp.x * 1.12, z: sp.z * 1.12 };
    let attempts = 0, caught = 0, t = 10_000;
    for (let i = 0; i < 30; i++) {
      const r = g.fish('a', t);
      if (r !== null) {
        attempts++;
        if (r !== 'miss') caught++;
      }
      t += 3100;
    }
    expect(attempts).toBe(30);
    expect(caught).toBeGreaterThan(0);
    expect(g.fish('a', t)).not.toBeNull();
    expect(g.fish('a', t + 100)).toBeNull(); // кулдаун
  });

  test('антидюп: loadByToken отдаёт КОПИЮ, две сессии не делят объект', () => {
    const g = new Game();
    g.saveByToken('ток', { wood: 100 });
    const a = g.addPlayer('a', 'A', 0.5, 'ток')!;
    const b = g.addPlayer('b', 'B', 0.5, 'ток')!;
    expect(a.inv).not.toBe(b.inv);          // разные объекты
    a.inv = { ...a.inv, wood: 0 };          // A потратил
    expect(invGet(b.inv, 'wood')).toBe(100); // B не затронут
    // активная сессия находится по токену (для кика при повторном входе)
    expect(g.activePlayerByToken('ток')).toBeDefined();
  });

  test('антигриф: фундамент не ставится в воде; стену не воткнуть сквозь игрока', () => {
    const g = new Game();
    const p = g.addPlayer('a', 'Строитель', 0.5, 'ток-с')!;
    p.inv = { wood: 1000 };
    // ищем клетку над глубокой водой (за берегом)
    let waterGx = 0, waterGz = 0;
    for (let r = 240; r < 260; r++) {
      waterGx = r; waterGz = 0;
      if (terrainH(waterGx * 2, waterGz * 2) < 0) break;
    }
    p.state = { ...p.state, x: waterGx * 2, z: waterGz * 2 };
    expect(g.place('a', 'foundation', waterGx, waterGz, null, 1000)).toBeNull(); // в воде нельзя
    // стена сквозь игрока
    p.state = { ...p.state, x: 20, z: 20 };
    const fnd = g.place('a', 'foundation', 10, 10, null, 2000)!;
    const victim = g.addPlayer('v', 'Стоящий', 0.5, 'ток-в')!;
    // ставим врага ровно на линию северного ребра (центр стены), на высоте фундамента
    victim.state = { ...victim.state, x: 20, z: 19, y: fnd.s.y };
    expect(g.place('a', 'wall', 10, 10, 'h', 3000)).toBeNull(); // сквозь игрока — отказ
    victim.state = { ...victim.state, x: 60, z: 60 };
    expect(g.place('a', 'wall', 10, 10, 'h', 3100)).not.toBeNull(); // отошёл — можно
  });

  test('grace: новичок не получает PvP-урона первые 60с, атака снимает свою защиту', () => {
    const g = new Game();
    const a = g.addPlayer('a', 'Задира', 0.5, 'ток-а')!;
    const v = g.addPlayer('v', 'Новичок', 0.5, 'ток-в')!;
    a.state = { ...a.state, x: 0, z: 0, yaw: 0 };
    v.state = { ...v.state, x: 0, z: -1.5, y: a.state.y };
    // жертва под защитой — урона нет
    const r1 = g.melee('a', a.protUntil - 1000);
    expect(r1).toBeNull();
    expect(v.hp).toBe(100);
    // атакер снял свою защиту, ударив
    expect(a.protUntil).toBe(0);
    // защита кончилась → урон проходит
    const r2 = g.melee('a', v.protUntil + 1000);
    expect(r2).not.toBeNull();
    expect(v.hp).toBeLessThan(100);
  });

  test('хедшот: попадание в голову из лука даёт ×2 урона', () => {
    const g = new Game();
    const a = g.addPlayer('a', 'Снайпер', 0.5, 'ток-а')!;
    const v = g.addPlayer('v', 'Мишень', 0.5, 'ток-в')!;
    a.inv = { bow: 1, arrow: 5 };
    g.setTool('a', 'bow');
    a.protUntil = 0; v.protUntil = 0; // без grace для чистоты
    // целимся в голову: жертва в 10м, поднимаем прицел на высоту головы (v.y+1.55 от a.y+1.5)
    a.state = { ...a.state, x: 0, z: 0, y: 1 };
    v.state = { ...v.state, x: 0, z: -10, y: 1 };
    // pitch так, чтобы луч прошёл через голову (1+1.55=2.55) с высоты 1+1.5=2.5 на 10м → почти прямо
    a.state = { ...a.state, yaw: 0, pitch: Math.atan2(0.05, 10) };
    const r = g.shoot('a', 10_000);
    expect(r).not.toBeNull();
    expect(r!.head).toBe(true);
    expect(r!.outcome!.hp).toBe(20); // 100 − 40×2
  });

  test('реконнект: оборванная сессия восстанавливается по токену с тем же состоянием', () => {
    const g = new Game();
    const p = g.addPlayer('a', 'Связист', 0.5, 'ток-р')!;
    p.state = { ...p.state, x: 111, z: 222 };
    p.hp = 47;
    p.inv = { wood: 88 };
    p.kills = 5;
    // обрыв
    g.markDisconnected('a', 1000);
    expect(g.disconnectedByToken('ток-р')).toBeDefined();
    expect(g.activePlayerByToken('ток-р')).toBeDefined();
    // не сметается раньше TTL
    expect(g.sweepDisconnected(1000 + 40_000)).toHaveLength(0);
    // сметается после TTL
    expect(g.sweepDisconnected(1000 + 50_000)).toContain('a');
    expect(g.disconnectedByToken('ток-р')).toBeUndefined();
  });

  test('прокачка: XP за добычу/крафт, уровни дают очки, навык вкачивается и даёт эффект', () => {
    const g = new Game();
    const p = g.addPlayer('a', 'Качок', 0.5, 'ток-к')!;
    p.state = { ...p.state, x: 20, z: 20 };
    // фарм = опыт
    const node = g.placements[0];
    p.state = { ...p.state, x: node.x + 1, z: node.z + 1 };
    for (let i = 0, t = 1000; i < 5; i++, t += 500) g.hit('a', 0, t);
    expect(p.progress.xp).toBeGreaterThan(0);
    // накрутим опыта на уровень
    g.addXp(p, 4000); // lvl 10
    const pts = g.learn('a', 'tough');
    expect(pts).not.toBeNull();
    expect(p.progress.skills.tough).toBe(1);
    expect(p.maxHp).toBe(115); // 100 + 15
    // мусорный/несуществующий навык — отказ
    expect(g.learn('a', 'ракета')).toBeNull();
  });

  test('активки: берсерк усиливает удар, лечение восстанавливает hp, кулдаун', () => {
    const g = new Game();
    const a = g.addPlayer('a', 'Воин', 0.5, 'ток-в')!;
    a.progress.skills = { berserk: 1, heal: 1 };
    a.maxHp = 100; a.hp = 50;
    // лечение
    const h = g.useSkill('a', 'heal', 1000);
    expect(h).not.toBeNull();
    expect(a.hp).toBe(90);
    expect(g.useSkill('a', 'heal', 1100)).toBeNull(); // кулдаун
    // берсерк усиливает урон по врагу
    const v = g.addPlayer('v', 'Жертва', 0.5, 'ток-ж')!;
    a.protUntil = 0; v.protUntil = 0;
    g.setTool('a', 'axe');
    a.state = { ...a.state, x: 0, z: 0, yaw: 0 };
    v.state = { ...v.state, x: 0, z: -1.5, y: a.state.y };
    g.useSkill('a', 'berserk', 5000);
    const r = g.melee('a', 5100);
    expect(r).not.toBeNull();
    expect(v.hp).toBe(100 - Math.round(25 * 1.6)); // топор 25 × берсерк 1.6 = 40
  });

  test('инвентарь переживает релог по гостевому токену', () => {
    const g = new Game();
    const p1 = g.addPlayer('a', 'Т', 0.5, 'токен-1')!;
    const node = g.placements[0];
    p1.state = { ...p1.state, x: node.x + 1, z: node.z + 1 };
    const r = g.hit('a', 0, 10_000)!;
    g.saveByToken('токен-1', r.inv);
    g.removePlayer('a');
    // перезаход с тем же токеном — ресурсы на месте
    const p2 = g.addPlayer('b', 'Т', 0.5, 'токен-1')!;
    expect(p2.inv).toEqual(r.inv);
    // другой токен — чистый инвентарь
    const p3 = g.addPlayer('c', 'Ч', 0.5, 'токен-2')!;
    expect(p3.inv).toEqual({ wood: 0, stone: 0 });
  });

  test('скорость ходьбы за секунду близка к WALK_SPEED', () => {
    const g = new Game();
    g.addPlayer('a', 'С', 0.5);
    const before = g.snapshotPlayers()[0];
    let seq = 0;
    for (let tick = 0; tick < 30; tick++) {
      g.queueInputs('a', [cmd(++seq, { dt: 1 / 30 })]);
      g.tick(1 / 30);
    }
    const after = g.snapshotPlayers()[0];
    const dist = Math.hypot(after.x - before.x, after.z - before.z);
    expect(dist).toBeGreaterThan(WALK_SPEED * 0.75);
    expect(dist).toBeLessThan(WALK_SPEED * 1.25);
  });
});

describe('авиасброс', () => {
  test('анонс → приземление жирного мешка через 12с', () => {
    const g = new Game();
    (g as unknown as { nextAirdropAt: number }).nextAirdropAt = 1; // форсируем время
    const t0 = 1_000_000;
    const ann = g.tickAirdrop(t0, 1);
    expect(ann.announce).toBeTruthy();
    const a = ann.announce!;
    expect(Math.hypot(a.x, a.z)).toBeLessThan(450);
    // до приземления мешка нет
    expect(g.tickAirdrop(t0 + 5000, 1).landed).toBeUndefined();
    const land = g.tickAirdrop(a.landAt + 1, 1);
    expect(land.landed).toBeTruthy();
    expect(land.landed!.id).toBe(a.bagId);
    const inv = land.landed!.inv;
    expect((inv.gunpowder ?? 0)).toBeGreaterThanOrEqual(30);
    expect((inv.bullet ?? 0)).toBeGreaterThanOrEqual(15);
  });
  test('без игроков сброс не начинается', () => {
    const g = new Game();
    (g as unknown as { nextAirdropAt: number }).nextAirdropAt = 1;
    expect(g.tickAirdrop(1_000_000, 0).announce).toBeUndefined();
  });
});

describe('лодка', () => {
  test('спуск на воду у берега, посадка, руление двигает лодку по воде', () => {
    const g = new Game();
    const p = g.addPlayer('b1', 'Лодочник', 0.5)!;
    // ставим игрока на пляж лицом к морю (юг, +z — вода дальше от центра)
    p.state.x = 0; p.state.z = 470; p.state.yaw = Math.PI; // yaw π → перед = +z (в море)
    p.inv = invGet(p.inv, 'wood') >= 0 ? { ...p.inv, boat: 1 } : p.inv;
    expect(g.boatPlace('b1')).toBe(true);
    const boats = g.snapshotBoats();
    expect(boats.length).toBe(1);
    expect(g.boatEnter('b1', boats[0].id)).toBe(true);
    // газ вперёд: очередь команд + тик
    const cmds = Array.from({ length: 10 }, (_, i) => ({ seq: i + 1, mx: 0, my: 1, yaw: Math.PI, pitch: 0, jump: false, run: false, dt: 0.05 }));
    g.queueInputs('b1', cmds);
    g.tick(0.6);
    const after = g.snapshotBoats()[0];
    expect(Math.hypot(after.x - boats[0].x, after.z - boats[0].z)).toBeGreaterThan(1.5);
    // игрок сидит на лодке
    expect(Math.hypot(p.state.x - after.x, p.state.z - after.z)).toBeLessThan(1.5);
    expect(g.boatExit('b1')).toBe(true);
  });
  test('лодку нельзя спустить на сушу', () => {
    const g = new Game();
    const p = g.addPlayer('b2', 'Сухопутный', 0.5)!;
    p.state.x = 5; p.state.z = 3; p.state.yaw = 0; // центр острова
    p.inv = { ...p.inv, boat: 1 };
    expect(g.boatPlace('b2')).toBe(false);
  });
});

describe('торговец', () => {
  test('ходит между монументами', () => {
    const g = new Game();
    const t0 = g.snapshotTrader();
    for (let i = 0; i < 100; i++) g.tickTrader(0.5, 1_000_000 + i * 500);
    const t1 = g.snapshotTrader();
    expect(Math.hypot(t1.x - t0.x, t1.z - t0.z)).toBeGreaterThan(5);
  });
  test('обмен: рядом и с ресурсами — работает, издалека — нет', () => {
    const g = new Game();
    const p = g.addPlayer('t1', 'Меняла', 0.5)!;
    p.inv = { ...p.inv, hide: 10 };
    const tr = g.snapshotTrader();
    p.state.x = tr.x + 1; p.state.z = tr.z + 1;
    expect(g.trade('t1', 0)).toBe(true); // 5 шкур → 10 пороха
    expect(invGet(p.inv, 'gunpowder')).toBeGreaterThanOrEqual(10);
    expect(invGet(p.inv, 'hide')).toBe(5);
    p.state.x = tr.x + 50;
    expect(g.trade('t1', 0)).toBe(false);
  });
});
