// ПОЛИГОН-7: сервер. Статика клиента + WebSocket-игра на одном порту.
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { WebSocketServer, WebSocket } from 'ws';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  TICK_RATE, SNAPSHOT_RATE, PROTOCOL_VERSION, sanitizeName, sanitizeChat, CHAT_COOLDOWN_MS,
  type ClientMsg, type ServerMsg, type Inventory,
} from '@p7/shared';
import { Game } from './game.js';
import { Db } from './db.js';

const PORT = Number(process.env.PORT ?? 8790);
const HOST = process.env.HOST ?? '0.0.0.0';
const DB_PATH = process.env.DB_PATH ?? './p7.db';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientDist = path.resolve(__dirname, '../../client/dist');

const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' } });

if (existsSync(clientDist)) {
  await app.register(fastifyStatic, { root: clientDist });
} else {
  app.log.warn(`клиент не собран (${clientDist} нет) — отдаю только WS`);
}
app.get('/healthz', async () => ({ ok: true, players: game.players.size }));
app.get('/admin/stats', async (req) => {
  const key = (req.query as Record<string, string>).key;
  if (!process.env.ADMIN_KEY || key !== process.env.ADMIN_KEY) return { error: 'нет доступа' };
  return {
    players: game.players.size,
    structures: game.build.list().length,
    bags: game.listBags().length,
    animals: game.snapshotAnimals().length,
    top: db ? db.topKills() : [],
  };
});

const game = new Game();
const sockets = new Map<string, WebSocket>();

// персистентность: игроки и постройки переживают рестарт сервера
let db: Db | null = null;
try {
  db = new Db(DB_PATH);
  for (const [tok, savedInv] of db.loadPlayers()) game.saveByToken(tok, savedInv);
  const structs = db.loadStructures();
  game.restoreStructures(structs);
  for (const [cid, cinv] of db.loadChestStorages()) game.chestStorage.set(cid, cinv);
  app.log.info({ path: DB_PATH, structures: structs.length }, 'SQLite подключён');
} catch (err) {
  app.log.error({ err }, 'SQLite недоступен — работаю без сохранений');
}

function persist(tok: string | undefined, savedInv: Inventory): void {
  game.saveByToken(tok, savedInv);
  if (db && tok) db.savePlayer(tok, savedInv);
}

function send(ws: WebSocket, msg: ServerMsg): void {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

/** Общая обработка урона по игроку (удар/стрела): рассылка hp/смерти/мешка. */
function handleDamageOutcome(attackerId: string, res: import('./game.js').DamageOutcome, damage = 0, head = false): void {
  const attackerWs = sockets.get(attackerId);
  if (attackerWs) send(attackerWs, { t: 'hitmark', damage: damage || 25, head });
  // всем — вспышка/флинч на аватаре жертвы (только игроки, не звери)
  if (!res.victimId.startsWith('animal:')) broadcast({ t: 'wound', id: res.victimId, head });
  const victimWs = sockets.get(res.victimId);
  if (victimWs) send(victimWs, { t: 'hp', hp: res.hp });
  if (res.died) {
    const killer = game.players.get(attackerId)?.name ?? '???';
    if (victimWs) {
      send(victimWs, { t: 'death', by: killer });
      if (res.respawn) {
        send(victimWs, { t: 'respawn', x: res.respawn.x, y: res.respawn.y, z: res.respawn.z, hp: 100 });
      }
    }
    broadcast({ t: 'kill', killer, victim: res.victimName });
    if (res.bag) broadcast({ t: 'bag', bag: res.bag });
    const victim = game.players.get(res.victimId);
    if (victim) persist(victim.token, victim.inv);
    // счёт убийств (только игроки, не звери)
    if (victim) {
      const att = game.players.get(attackerId);
      if (att) {
        att.kills += 1;
        if (db && att.token) db.addKill(att.token, att.name);
      }
    }
    app.log.info({ killer, victim: res.victimName }, 'убийство');
  }
}
function broadcast(msg: ServerMsg, exceptId?: string): void {
  const raw = JSON.stringify(msg);
  for (const [id, ws] of sockets) {
    if (id !== exceptId && ws.readyState === WebSocket.OPEN) ws.send(raw);
  }
}

const wss = new WebSocketServer({ server: app.server, path: '/ws', maxPayload: 16 * 1024 });

wss.on('connection', (ws) => {
  const id = randomUUID();
  let joined = false;
  let token: string | undefined;
  let lastChatAt = 0;

  ws.on('message', (data) => {
    let msg: ClientMsg;
    try {
      msg = JSON.parse(String(data)) as ClientMsg;
    } catch {
      return;
    }
    if (msg.t === 'join' && !joined) {
      if (msg.v !== PROTOCOL_VERSION) {
        send(ws, { t: 'error', message: 'Версия клиента устарела — обнови страницу' });
        ws.close();
        return;
      }
      token = typeof msg.token === 'string' && msg.token.length <= 64 ? msg.token : undefined;
      const team = typeof msg.team === 'string' ? msg.team.slice(0, 24) : undefined;
      // реконнект: если сессия с этим токеном оборвалась — восстанавливаем состояние
      const prev = game.activePlayerByToken(token);
      let resumeState: import('./game.js').GamePlayer | null = null;
      if (prev) {
        resumeState = prev.disconnected ? prev : null; // оборванная → resume; активная → кик (антидюп)
        const oldWs = sockets.get(prev.id);
        if (oldWs && !prev.disconnected) { send(oldWs, { t: 'error', message: 'Вход с другого устройства' }); oldWs.close(); }
        game.removePlayer(prev.id);
        sockets.delete(prev.id);
        broadcast({ t: 'left', id: prev.id });
      }
      const player = game.addPlayer(id, sanitizeName(msg.name), Math.random(), token, team);
      if (player && resumeState) {
        // бесшовный возврат: та же позиция/hp/виталы/шмот/оружие/убийства
        player.state = resumeState.state;
        player.hp = resumeState.hp;
        player.vitals = resumeState.vitals;
        player.gear = resumeState.gear;
        player.tool = resumeState.tool;
        player.inv = resumeState.inv;
        player.kills = resumeState.kills;
        player.protUntil = resumeState.protUntil;
      }
      if (!player) {
        send(ws, { t: 'error', message: 'Сервер полон' });
        ws.close();
        return;
      }
      joined = true;
      sockets.set(id, ws);
      send(ws, {
        t: 'welcome', id, time: Date.now(),
        players: game.snapshotPlayers(),
        depleted: game.depletedNodeIds(),
        inv: player.inv,
        structures: game.build.list(),
        bags: game.listBags(),
        hp: player.hp,
        vitals: player.vitals,
      });
      const [me] = game.snapshotPlayers().filter((p) => p.id === id);
      broadcast({ t: 'joined', p: me }, id);
      app.log.info({ id, name: player.name }, 'игрок вошёл');
    } else if (msg.t === 'input' && joined) {
      game.queueInputs(id, msg.cmds);
    } else if (msg.t === 'hit' && joined) {
      const res = game.hit(id, msg.nodeId, Date.now());
      if (res) {
        send(ws, { t: 'inv', inv: res.inv, gained: res.gained });
        if (res.depleted) broadcast({ t: 'nodeDep', id: msg.nodeId });
        persist(token, res.inv);
      }
    } else if (msg.t === 'attack' && joined) {
      const res = game.melee(id, Date.now());
      if (res) handleDamageOutcome(id, res);
    } else if (msg.t === 'shoot' && joined) {
      const res = game.shoot(id, Date.now());
      if (res) {
        const p = game.players.get(id);
        if (p) send(ws, { t: 'inv', inv: p.inv }); // стрела потрачена
        broadcast({
          t: 'shot',
          fx: res.from.x, fy: res.from.y, fz: res.from.z,
          tx: res.to.x, ty: res.to.y, tz: res.to.z,
        });
        if (res.outcome) handleDamageOutcome(id, res.outcome, res.head ? 80 : 40, res.head);
      }
    } else if (msg.t === 'throw' && joined) {
      const res = game.throwSpear(id, Date.now());
      if (res) {
        const p = game.players.get(id);
        if (p) send(ws, { t: 'inv', inv: p.inv });
        broadcast({ t: 'shot', fx: res.from.x, fy: res.from.y, fz: res.from.z, tx: res.to.x, ty: res.to.y, tz: res.to.z });
        broadcast({ t: 'bag', bag: res.bag });
        if (res.outcome) handleDamageOutcome(id, res.outcome, 60);
      }
    } else if (msg.t === 'fish' && joined) {
      const res = game.fish(id, Date.now());
      if (res === 'miss') send(ws, { t: 'fishmiss' });
      else if (res) {
        send(ws, { t: 'inv', inv: res.inv, gained: { res: 'meat', amount: 1 } });
        persist(token, res.inv);
      }
    } else if (msg.t === 'top' && joined) {
      send(ws, { t: 'top', rows: db ? db.topKills() : [] });
    } else if (msg.t === 'craft' && joined) {
      const res = game.craft(id, msg.recipe);
      if (res) send(ws, { t: 'inv', inv: res.inv });
      if (res) persist(token, res.inv);
    } else if (msg.t === 'tool' && joined) {
      game.setTool(id, msg.tool);
    } else if (msg.t === 'equip' && joined) {
      const items = game.equip(id, msg.item);
      if (items) send(ws, { t: 'gear', items });
    } else if (msg.t === 'eat' && joined) {
      const res = game.eat(id, Date.now());
      if (res) {
        send(ws, { t: 'inv', inv: res.inv });
        send(ws, { t: 'vitals', v: res.vitals });
        persist(token, res.inv);
      }
    } else if (msg.t === 'cook' && joined) {
      const res = game.cook(id, Date.now());
      if (res) {
        send(ws, { t: 'inv', inv: res.inv });
        persist(token, res.inv);
      }
    } else if (msg.t === 'drink' && joined) {
      const v = game.drink(id, Date.now());
      if (v) send(ws, { t: 'vitals', v });
    } else if (msg.t === 'bomb' && joined) {
      const res = game.plantBomb(id, msg.id, Date.now());
      if (res) {
        send(ws, { t: 'inv', inv: res.inv });
        broadcast({ t: 'planted', id: typeof msg.id === 'number' ? msg.id : 0, at: res.at });
        persist(token, res.inv);
      }
    } else if (msg.t === 'chestOpen' && joined) {
      const acc = game.chestAccess(id, msg.id);
      if (acc) send(ws, { t: 'chestInv', id: acc.chest.id, inv: game.chestStorage.get(acc.chest.id) ?? {} });
    } else if (msg.t === 'chestPut' && joined) {
      const res = game.chestPut(id, msg.id, msg.item);
      if (res) {
        send(ws, { t: 'inv', inv: res.inv });
        send(ws, { t: 'chestInv', id: res.chestId, inv: res.chest });
        persist(token, res.inv);
        if (db) db.saveChestStorage(res.chestId, res.chest);
      }
    } else if (msg.t === 'chestTake' && joined) {
      const res = game.chestTake(id, msg.id, msg.item);
      if (res) {
        send(ws, { t: 'inv', inv: res.inv });
        send(ws, { t: 'chestInv', id: res.chestId, inv: res.chest });
        persist(token, res.inv);
        if (db) db.saveChestStorage(res.chestId, res.chest);
      }
    } else if (msg.t === 'use' && joined) {
      const res = game.use(id, msg.id);
      if (res) {
        broadcast({ t: 'doorState', id: res.id, open: res.open });
        const st = game.build.all.get(res.id);
        if (db && st) db.updateStructure(res.id, st.hp, !!st.open);
      }
    } else if (msg.t === 'drop' && joined) {
      const res = game.drop(id, msg.item, msg.n, Date.now());
      if (res) {
        send(ws, { t: 'inv', inv: res.inv });
        broadcast({ t: 'bag', bag: res.bag });
        persist(token, res.inv);
      }
    } else if (msg.t === 'smash' && joined) {
      const res = game.smash(id, msg.id, Date.now());
      if (res) {
        if (res.repaired && res.inv) {
          send(ws, { t: 'inv', inv: res.inv });
          persist(token, res.inv);
        }
        if (res.gone) {
          broadcast({ t: 'structGone', id: res.id });
          if (db) db.deleteStructure(res.id);
        } else {
          send(ws, { t: 'structHp', id: res.id, hp: res.hp, max: res.max });
          if (db) db.updateStructure(res.id, res.hp, !!game.build.all.get(res.id)?.open);
        }
      }
    } else if (msg.t === 'loot' && joined) {
      const res = game.loot(id, msg.bagId);
      if (res) {
        send(ws, { t: 'inv', inv: res.inv });
        broadcast({ t: 'bagGone', id: res.bagId });
        persist(token, res.inv);
      }
    } else if (msg.t === 'build' && joined) {
      const res = game.place(id, msg.kind, msg.gx, msg.gz, msg.et, Date.now());
      if (res) {
        broadcast({ t: 'built', s: res.s });
        if (db) db.saveStructure(res.s);
        send(ws, { t: 'inv', inv: res.inv });
        persist(token, res.inv);
      }
    } else if (msg.t === 'chat' && joined) {
      const now = Date.now();
      if (now - lastChatAt < CHAT_COOLDOWN_MS) return;
      const text = sanitizeChat(msg.text);
      if (!text) return;
      lastChatAt = now;
      const from = game.players.get(id)?.name ?? '???';
      broadcast({ t: 'chat', from, text });
    } else if (msg.t === 'ping') {
      send(ws, { t: 'pong', ts: msg.ts, time: Date.now() });
    }
  });

  ws.on('close', () => {
    if (joined) {
      const p = game.players.get(id);
      if (p) persist(token, p.inv);
      // держим сессию для реконнекта (сметётся через RECONNECT_TTL, если не вернётся)
      game.markDisconnected(id, Date.now());
      sockets.delete(id);
      app.log.info({ id }, 'связь оборвана — жду реконнект');
    }
  });
  ws.on('error', (err) => app.log.warn({ err }, 'ws error'));
});

// Игровой цикл: симуляция TICK_RATE Гц, снапшоты SNAPSHOT_RATE Гц.
let lastTick = process.hrtime.bigint();
let snapAccum = 0;
let decayAccum = 0;
setInterval(() => {
  const now = process.hrtime.bigint();
  const dt = Number(now - lastTick) / 1e9;
  lastTick = now;
  game.tick(dt);

  // подчистка не вернувшихся после обрыва связи
  for (const goneId of game.sweepDisconnected(Date.now())) {
    broadcast({ t: 'left', id: goneId });
  }

  for (const nodeId of game.tickRespawns(Date.now())) {
    broadcast({ t: 'nodeUp', id: nodeId });
  }
  for (const bagId of game.tickBags(Date.now())) {
    broadcast({ t: 'bagGone', id: bagId });
  }

  // животные: волки кусают, туши возрождаются
  for (const bite of game.tickAnimals(dt, Date.now())) {
    const ws = sockets.get(bite.victimId);
    if (ws) send(ws, { t: 'hp', hp: bite.outcome.hp });
    if (bite.outcome.died) {
      if (ws) {
        send(ws, { t: 'death', by: 'волк' });
        if (bite.outcome.respawn) {
          send(ws, { t: 'respawn', x: bite.outcome.respawn.x, y: bite.outcome.respawn.y, z: bite.outcome.respawn.z, hp: 100 });
        }
      }
      broadcast({ t: 'kill', killer: 'Волк', victim: bite.outcome.victimName });
      if (bite.outcome.bag) broadcast({ t: 'bag', bag: bite.outcome.bag });
      const victim = game.players.get(bite.victimId);
      if (victim) persist(victim.token, victim.inv);
    }
  }
  game.tickAnimalRespawns(Date.now());

  // лут-ящики монументов
  for (const bag of game.tickCrates(Date.now())) {
    broadcast({ t: 'bag', bag });
  }

  // бомбы взрываются
  for (const boom of game.tickBombs(Date.now())) {
    broadcast({ t: 'boom', x: boom.x, y: boom.y, z: boom.z });
    for (const id2 of boom.gone) {
      broadcast({ t: 'structGone', id: id2 });
      if (db) db.deleteStructure(id2);
    }
    for (const h of boom.hurt) {
      broadcast({ t: 'structHp', id: h.id, hp: h.hp, max: h.max });
      if (db) db.updateStructure(h.id, h.hp, !!game.build.all.get(h.id)?.open);
    }
  }

  // гниение брошенных построек (раз в 30 секунд)
  decayAccum += dt;
  if (decayAccum >= 30) {
    decayAccum = 0;
    const d = game.tickDecay();
    for (const id2 of d.gone) {
      broadcast({ t: 'structGone', id: id2 });
      if (db) db.deleteStructure(id2);
    }
    if (db) db.updateStructuresBatch(d.changed.map((st) => ({ id: st.id, hp: st.hp, open: !!st.open })));
  }

  // выживание: голод/жажда/холод, возможна смерть от среды
  for (const ev of game.tickVitals(dt, Date.now())) {
    const ws = sockets.get(ev.id);
    if (!ws) continue;
    send(ws, { t: 'vitals', v: ev.vitals });
    if (ev.damage > 0) {
      const p = game.players.get(ev.id);
      if (p && !ev.death) send(ws, { t: 'hp', hp: p.hp });
    }
    if (ev.death) {
      send(ws, { t: 'death', by: ev.cause });
      if (ev.death.respawn) {
        send(ws, {
          t: 'respawn',
          x: ev.death.respawn.x, y: ev.death.respawn.y, z: ev.death.respawn.z, hp: 100,
        });
      }
      broadcast({ t: 'kill', killer: ev.cause, victim: ev.death.victimName });
      if (ev.death.bag) broadcast({ t: 'bag', bag: ev.death.bag });
      const victim = game.players.get(ev.id);
      if (victim) persist(victim.token, victim.inv);
    }
  }

  snapAccum += dt;
  if (snapAccum >= 1 / SNAPSHOT_RATE) {
    snapAccum = 0;
    const players = game.snapshotPlayers();
    const animals = game.snapshotAnimals();
    const time = Date.now();
    // тяжёлый payload (игроки+звери) сериализуем ОДИН раз, per-player last вклеиваем строкой
    const shared = JSON.stringify({ t: 'snap', time, players, animals });
    const tail = shared.slice('{"t":"snap",'.length); // "time":...,"players":...,"animals":...}
    for (const [pid, ws] of sockets) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      const p = game.players.get(pid);
      ws.send(`{"t":"snap","last":${p?.lastSeq ?? 0},${tail}`);
    }
  }
}, 1000 / TICK_RATE);

await app.listen({ port: PORT, host: HOST });
app.log.info(`ПОЛИГОН-7 сервер: http://${HOST}:${PORT}`);
