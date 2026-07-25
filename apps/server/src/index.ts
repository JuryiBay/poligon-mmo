// ПОЛИГОН-MMO: сервер. Статика + лобби серверов-комнат + WebSocket-игра.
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
import { RoomManager, parseRoomConfig, type Room } from './rooms.js';
import { AuthDb } from './authdb.js';
import {
  signToken, verifyToken, hashPassword, verifyPassword, validEmail, validPassword,
  verifyGoogle, verifyTelegram, authProviders,
} from './auth.js';

const PORT = Number(process.env.PORT ?? 8790);
const HOST = process.env.HOST ?? '0.0.0.0';
const DB_PATH = process.env.DB_PATH ?? './p7.db';
const DB_DIR = DB_PATH.includes('/') ? path.dirname(DB_PATH) : null;

// аккаунты — отдельная БД, переживает вайпы комнат
let auth: AuthDb | null = null;
try { auth = new AuthDb(DB_DIR ? path.join(DB_DIR, 'auth.db') : ':memory:'); }
catch (err) { console.warn('auth db fail', err); auth = new AuthDb(':memory:'); }

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientDist = path.resolve(__dirname, '../../client/dist');

const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' } });

if (existsSync(clientDist)) {
  await app.register(fastifyStatic, { root: clientDist });
} else {
  app.log.warn(`клиент не собран (${clientDist} нет) — отдаю только WS`);
}

const rooms = new RoomManager(DB_DIR, DB_PATH, app.log);

// ── лобби (список серверов + создание) ──────────────────────
app.get('/rooms', async () => ({ rooms: rooms.list() }));
app.post('/rooms', async (req) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const name = sanitizeChat(b.name).slice(0, 28) || 'Мой сервер';
  const password = typeof b.password === 'string' ? b.password.slice(0, 32) : '';
  const creatorToken = typeof b.token === 'string' ? b.token.slice(0, 64) : '';
  const config = parseRoomConfig(b);
  const wipeDaysRaw = Number(b.wipeDays);
  const wipeDays = Number.isFinite(wipeDaysRaw) ? Math.min(50, Math.max(1, Math.round(wipeDaysRaw))) : 50;
  const res = rooms.create(name, config, password, creatorToken, wipeDays * 86_400_000);
  if ('error' in res) return { error: res.error };
  return { id: res.room.id };
});

app.post('/rooms/delete', async (req) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const roomId = typeof b.id === 'string' ? b.id : '';
  const token = typeof b.token === 'string' ? b.token : '';
  const r = rooms.get(roomId);
  if (!r || r.official) return { error: 'нельзя удалить' };
  if (!token || r.creatorToken !== token) return { error: 'это не твой сервер' };
  // выкинуть игроков и удалить
  for (const [sid, s] of sockets) {
    if (s.roomId === roomId) { send(s.ws, { t: 'error', message: 'Сервер закрыт создателем' }); s.ws.close(); sockets.delete(sid); }
  }
  r.db?.close();
  rooms.rooms.delete(roomId);
  return { ok: true };
});

// ── авторизация ──────────────────────────────────────────────
app.get('/auth/config', async () => authProviders());

/** Гость: сервер выдаёт подписанный токен со стабильным (namespaced) uid. */
app.post('/auth/guest', async (req) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const cid = typeof b.cid === 'string' && /^[a-zA-Z0-9_-]{6,64}$/.test(b.cid) ? b.cid : randomUUID();
  const uid = 'g:' + cid;
  return { token: signToken(uid), uid, name: null };
});

app.post('/auth/register', async (req) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  if (!validEmail(b.email) || !validPassword(b.password)) return { error: 'Некорректный email или пароль (мин. 6 символов)' };
  if (auth!.findByEmail(b.email)) return { error: 'Почта уже занята — войди' };
  const name = sanitizeName(typeof b.name === 'string' && b.name ? b.name : b.email.split('@')[0]);
  const u = auth!.createEmailUser(b.email, hashPassword(b.password), name);
  return { token: signToken('u:' + u.id), uid: 'u:' + u.id, name: u.name };
});

app.post('/auth/login', async (req) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  if (!validEmail(b.email) || typeof b.password !== 'string') return { error: 'Введи email и пароль' };
  const u = auth!.findByEmail(b.email);
  if (!u || !u.passhash || !verifyPassword(b.password, u.passhash)) return { error: 'Неверная почта или пароль' };
  return { token: signToken('u:' + u.id), uid: 'u:' + u.id, name: u.name };
});

app.post('/auth/google', async (req) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const g = await verifyGoogle(b.credential);
  if (!g) return { error: 'Google-вход недоступен или токен неверен' };
  const u = auth!.upsertGoogle(g.sub, g.email, sanitizeName(g.name));
  return { token: signToken('u:' + u.id), uid: 'u:' + u.id, name: u.name };
});

app.post('/auth/telegram', async (req) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const t = verifyTelegram(b);
  if (!t) return { error: 'Telegram-вход недоступен или данные неверны' };
  const u = auth!.upsertTelegram(t.id, sanitizeName(t.name));
  return { token: signToken('u:' + u.id), uid: 'u:' + u.id, name: u.name };
});

app.get('/healthz', async () => ({ ok: true, rooms: rooms.rooms.size }));
app.get('/admin/stats', async (req) => {
  const key = (req.query as Record<string, string>).key;
  if (!process.env.ADMIN_KEY || key !== process.env.ADMIN_KEY) return { error: 'нет доступа' };
  return {
    rooms: rooms.list(),
  };
});

// ── связь ────────────────────────────────────────────────────
interface Sock { ws: WebSocket; roomId: string }
const sockets = new Map<string, Sock>();
const wsOf = (id: string): WebSocket | undefined => sockets.get(id)?.ws;

function send(ws: WebSocket, msg: ServerMsg): void {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}
function broadcastRoom(roomId: string, msg: ServerMsg, exceptId?: string): void {
  const raw = JSON.stringify(msg);
  for (const [sid, s] of sockets) {
    if (s.roomId === roomId && sid !== exceptId && s.ws.readyState === WebSocket.OPEN) s.ws.send(raw);
  }
}
function persist(room: Room, tok: string | undefined, inv: Inventory): void {
  room.game.saveByToken(tok, inv);
  if (room.db && tok) room.db.savePlayer(tok, inv);
}

function handleDamageOutcome(room: Room, attackerId: string, res: import('./game.js').DamageOutcome, damage = 0, head = false): void {
  const { game, db } = room;
  const attackerWs = wsOf(attackerId);
  if (attackerWs) send(attackerWs, { t: 'hitmark', damage: damage || 25, head });
  if (!res.victimId.startsWith('animal:')) broadcastRoom(room.id, { t: 'wound', id: res.victimId, head });
  const victimWs = wsOf(res.victimId);
  if (victimWs) send(victimWs, { t: 'hp', hp: res.hp });
  if (res.died) {
    const killer = game.players.get(attackerId)?.name ?? '???';
    if (victimWs) {
      send(victimWs, { t: 'death', by: killer });
      if (res.respawn) send(victimWs, { t: 'respawn', x: res.respawn.x, y: res.respawn.y, z: res.respawn.z, hp: 100 });
    }
    broadcastRoom(room.id, { t: 'kill', killer, victim: res.victimName });
    if (res.bag) broadcastRoom(room.id, { t: 'bag', bag: res.bag });
    const victim = game.players.get(res.victimId);
    if (victim) persist(room, victim.token, victim.inv);
    const att = game.players.get(attackerId);
    if (att) {
      att.kills += 1;
      if (db && att.token) db.addKill(att.token, att.name);
    }
    app.log.info({ room: room.id, killer, victim: res.victimName }, 'убийство');
  }
}

const wss = new WebSocketServer({ server: app.server, path: '/ws', maxPayload: 16 * 1024 });

wss.on('connection', (ws) => {
  const id = randomUUID();
  let joined = false;
  let token: string | undefined;
  let room: Room | null = null;
  let lastChatAt = 0;

  ws.on('message', (data) => {
    let msg: ClientMsg;
    try { msg = JSON.parse(String(data)) as ClientMsg; } catch { return; }

    if (msg.t === 'join' && !joined) {
      if (msg.v !== PROTOCOL_VERSION) {
        send(ws, { t: 'error', message: 'Версия клиента устарела — обнови страницу' });
        ws.close();
        return;
      }
      const r = rooms.get(typeof msg.roomId === 'string' && msg.roomId ? msg.roomId : 'official');
      if (!r) { send(ws, { t: 'error', message: 'Сервер не найден — обнови список' }); ws.close(); return; }
      if (r.password && r.password !== (typeof msg.password === 'string' ? msg.password : '')) {
        send(ws, { t: 'error', message: 'Неверный пароль сервера' }); ws.close(); return;
      }
      // идентичность — из ПОДПИСАННОГО сервером токена (клиент не может подделать uid)
      const sess = verifyToken(msg.token);
      if (!sess) { send(ws, { t: 'error', message: 'Сессия истекла — обнови страницу и войди заново' }); ws.close(); return; }
      token = sess.uid;
      const team = typeof msg.team === 'string' ? msg.team.slice(0, 24) : undefined;
      const game = r.game;

      // реконнект/антидюп внутри выбранной комнаты
      const prev = game.activePlayerByToken(token);
      let resumeState: import('./game.js').GamePlayer | null = null;
      if (prev) {
        resumeState = prev.disconnected ? prev : null;
        const oldWs = wsOf(prev.id);
        if (oldWs && !prev.disconnected) { send(oldWs, { t: 'error', message: 'Вход с другого устройства' }); oldWs.close(); }
        game.removePlayer(prev.id);
        sockets.delete(prev.id);
        broadcastRoom(r.id, { t: 'left', id: prev.id });
      }
      const player = game.addPlayer(id, sanitizeName(msg.name), Math.random(), token, team);
      if (!player) { send(ws, { t: 'error', message: 'Сервер полон' }); ws.close(); return; }
      if (resumeState) {
        player.state = resumeState.state;
        player.hp = resumeState.hp;
        player.vitals = resumeState.vitals;
        player.gear = resumeState.gear;
        player.tool = resumeState.tool;
        player.inv = resumeState.inv;
        player.kills = resumeState.kills;
        player.protUntil = resumeState.protUntil;
      }
      joined = true;
      room = r;
      sockets.set(id, { ws, roomId: r.id });
      send(ws, {
        t: 'welcome', id, time: Date.now(),
        players: game.snapshotPlayers(),
        depleted: game.depletedNodeIds(),
        inv: player.inv,
        structures: game.build.list(),
        bags: game.listBags(),
        hp: player.hp,
        maxHp: player.maxHp,
        vitals: player.vitals,
        xp: player.progress.xp,
        skills: player.progress.skills,
        wipeAt: r.wipeAt,
      });
      const [me] = game.snapshotPlayers().filter((p) => p.id === id);
      broadcastRoom(r.id, { t: 'joined', p: me }, id);
      app.log.info({ room: r.id, id, name: player.name }, 'игрок вошёл');
      return;
    }

    if (!joined || !room) return;
    const game = room.game;
    const db = room.db;
    const bc = (m: ServerMsg, ex?: string): void => broadcastRoom(room!.id, m, ex);
    const pst = (inv: Inventory): void => persist(room!, token, inv);

    if (msg.t === 'input') {
      game.queueInputs(id, msg.cmds);
    } else if (msg.t === 'hit') {
      const res = game.hit(id, msg.nodeId, Date.now());
      if (res) { send(ws, { t: 'inv', inv: res.inv, gained: res.gained }); if (res.depleted) bc({ t: 'nodeDep', id: msg.nodeId }); pst(res.inv); }
    } else if (msg.t === 'attack') {
      const res = game.melee(id, Date.now());
      if (res) handleDamageOutcome(room, id, res);
    } else if (msg.t === 'shoot') {
      const res = game.shoot(id, Date.now());
      if (res) {
        const p = game.players.get(id);
        if (p) send(ws, { t: 'inv', inv: p.inv });
        bc({ t: 'shot', fx: res.from.x, fy: res.from.y, fz: res.from.z, tx: res.to.x, ty: res.to.y, tz: res.to.z });
        if (res.outcome) handleDamageOutcome(room, id, res.outcome, res.head ? 80 : 40, res.head);
      }
    } else if (msg.t === 'throw') {
      const res = game.throwSpear(id, Date.now());
      if (res) {
        const p = game.players.get(id);
        if (p) send(ws, { t: 'inv', inv: p.inv });
        bc({ t: 'shot', fx: res.from.x, fy: res.from.y, fz: res.from.z, tx: res.to.x, ty: res.to.y, tz: res.to.z });
        bc({ t: 'bag', bag: res.bag });
        if (res.outcome) handleDamageOutcome(room, id, res.outcome, 60);
      }
    } else if (msg.t === 'grenade') {
      const res = game.throwGrenade(id, Date.now());
      if (res) {
        send(ws, { t: 'inv', inv: res.inv });
        bc({ t: 'shot', fx: res.from.x, fy: res.from.y, fz: res.from.z, tx: res.to.x, ty: res.to.y, tz: res.to.z });
      }
    } else if (msg.t === 'fish') {
      const res = game.fish(id, Date.now());
      if (res === 'miss') send(ws, { t: 'fishmiss' });
      else if (res) { send(ws, { t: 'inv', inv: res.inv, gained: { res: 'meat', amount: 1 } }); pst(res.inv); }
    } else if (msg.t === 'top') {
      send(ws, { t: 'top', rows: db ? db.topKills() : [] });
    } else if (msg.t === 'craft') {
      const res = game.craft(id, msg.recipe);
      if (res) { send(ws, { t: 'inv', inv: res.inv }); pst(res.inv); }
    } else if (msg.t === 'tool') {
      game.setTool(id, msg.tool);
    } else if (msg.t === 'learn') {
      const pr = game.learn(id, msg.skill);
      if (pr) {
        send(ws, { t: 'xp', xp: pr.xp, skills: pr.skills });
        const p2 = game.players.get(id);
        if (p2) send(ws, { t: 'hp', hp: p2.hp, max: p2.maxHp });
      }
    } else if (msg.t === 'skill') {
      const res = game.useSkill(id, msg.which, Date.now());
      if (res) {
        bc({ t: 'skillfx', id, which: res.which });
        if (res.which === 'smoke' && res.until !== undefined) {
          bc({ t: 'smoke', x: res.x!, y: res.y!, z: res.z!, until: res.until });
        }
        const p2 = game.players.get(id);
        if (res.hp !== undefined && p2) send(ws, { t: 'hp', hp: res.hp, max: p2.maxHp });
      }
    } else if (msg.t === 'equip') {
      const items = game.equip(id, msg.item);
      if (items) send(ws, { t: 'gear', items });
    } else if (msg.t === 'eat') {
      const res = game.eat(id, Date.now());
      if (res) { send(ws, { t: 'inv', inv: res.inv }); send(ws, { t: 'vitals', v: res.vitals }); pst(res.inv); }
    } else if (msg.t === 'cook') {
      const res = game.cook(id, Date.now());
      if (res) { send(ws, { t: 'inv', inv: res.inv }); pst(res.inv); }
    } else if (msg.t === 'drink') {
      const v = game.drink(id, Date.now());
      if (v) send(ws, { t: 'vitals', v });
    } else if (msg.t === 'bomb') {
      const res = game.plantBomb(id, msg.id, Date.now());
      if (res) { send(ws, { t: 'inv', inv: res.inv }); bc({ t: 'planted', id: typeof msg.id === 'number' ? msg.id : 0, at: res.at }); pst(res.inv); }
    } else if (msg.t === 'chestOpen') {
      const acc = game.chestAccess(id, msg.id);
      if (acc) send(ws, { t: 'chestInv', id: acc.chest.id, inv: game.chestStorage.get(acc.chest.id) ?? {} });
    } else if (msg.t === 'chestPut') {
      const res = game.chestPut(id, msg.id, msg.item);
      if (res) { send(ws, { t: 'inv', inv: res.inv }); send(ws, { t: 'chestInv', id: res.chestId, inv: res.chest }); pst(res.inv); if (db) db.saveChestStorage(res.chestId, res.chest); }
    } else if (msg.t === 'chestTake') {
      const res = game.chestTake(id, msg.id, msg.item);
      if (res) { send(ws, { t: 'inv', inv: res.inv }); send(ws, { t: 'chestInv', id: res.chestId, inv: res.chest }); pst(res.inv); if (db) db.saveChestStorage(res.chestId, res.chest); }
    } else if (msg.t === 'boatPlace') {
      if (game.boatPlace(id)) {
        const p = game.players.get(id);
        if (p) { send(ws, { t: 'inv', inv: p.inv }); pst(p.inv); }
      }
    } else if (msg.t === 'boatEnter') {
      game.boatEnter(id, msg.id);
    } else if (msg.t === 'boatExit') {
      game.boatExit(id);
    } else if (msg.t === 'trade') {
      if (game.trade(id, msg.idx)) {
        const p = game.players.get(id);
        if (p) { send(ws, { t: 'inv', inv: p.inv }); pst(p.inv); }
      }
    } else if (msg.t === 'use') {
      const res = game.use(id, msg.id);
      if (res) { bc({ t: 'doorState', id: res.id, open: res.open }); const st = game.build.all.get(res.id); if (db && st) db.updateStructure(res.id, st.hp, !!st.open); }
    } else if (msg.t === 'drop') {
      const res = game.drop(id, msg.item, msg.n, Date.now());
      if (res) { send(ws, { t: 'inv', inv: res.inv }); bc({ t: 'bag', bag: res.bag }); pst(res.inv); }
    } else if (msg.t === 'smash') {
      const res = game.smash(id, msg.id, Date.now());
      if (res) {
        if (res.repaired && res.inv) { send(ws, { t: 'inv', inv: res.inv }); pst(res.inv); }
        if (res.gone) { bc({ t: 'structGone', id: res.id }); if (db) db.deleteStructure(res.id); }
        else { send(ws, { t: 'structHp', id: res.id, hp: res.hp, max: res.max }); if (db) db.updateStructure(res.id, res.hp, !!game.build.all.get(res.id)?.open); }
      }
    } else if (msg.t === 'loot') {
      const res = game.loot(id, msg.bagId);
      if (res) { send(ws, { t: 'inv', inv: res.inv }); bc({ t: 'bagGone', id: res.bagId }); pst(res.inv); }
    } else if (msg.t === 'build') {
      const res = game.place(id, msg.kind, msg.gx, msg.gz, msg.et, Date.now());
      if (res) { bc({ t: 'built', s: res.s }); if (db) db.saveStructure(res.s); send(ws, { t: 'inv', inv: res.inv }); pst(res.inv); }
    } else if (msg.t === 'chat') {
      const now = Date.now();
      if (now - lastChatAt < CHAT_COOLDOWN_MS) return;
      const text = sanitizeChat(msg.text);
      if (!text) return;
      lastChatAt = now;
      bc({ t: 'chat', from: game.players.get(id)?.name ?? '???', text });
    } else if (msg.t === 'dev') {
      if (process.env.ADMIN_KEY && msg.key === process.env.ADMIN_KEY) {
        if (msg.tp === 'water') {
          game.devTeleportToWater(id);
        } else {
          const res = game.devGiveAll(id);
          if (res) { send(ws, { t: 'inv', inv: res.inv }); send(ws, { t: 'gear', items: res.gear }); pst(res.inv); }
        }
      }
    } else if (msg.t === 'ping') {
      send(ws, { t: 'pong', ts: msg.ts, time: Date.now() });
    }
  });

  ws.on('close', () => {
    if (joined && room) {
      const p = room.game.players.get(id);
      if (p) persist(room, token, p.inv);
      room.game.markDisconnected(id, Date.now());
      sockets.delete(id);
    }
  });
  ws.on('error', (err) => app.log.warn({ err }, 'ws error'));
});

// ── единый цикл: тикаем ВСЕ комнаты ─────────────────────────
function tickRoom(room: Room, dt: number, nowMs: number): void {
  // вайп-цикл: срок вышел — сносим мир и выкидываем всех (переподключатся на свежий)
  if (nowMs >= room.wipeAt) {
    for (const [sid, s] of sockets) {
      if (s.roomId === room.id) { send(s.ws, { t: 'error', message: 'ВАЙП! Сервер обнулён — заходи заново' }); s.ws.close(); sockets.delete(sid); }
    }
    rooms.wipeRoom(room.id, nowMs);
    return;
  }
  const { game, db, id: roomId } = room;
  const bc = (m: ServerMsg, ex?: string): void => broadcastRoom(roomId, m, ex);
  game.tick(dt);

  for (const goneId of game.sweepDisconnected(nowMs)) bc({ t: 'left', id: goneId });
  for (const nodeId of game.tickRespawns(nowMs)) bc({ t: 'nodeUp', id: nodeId });
  for (const bagId of game.tickBags(nowMs)) bc({ t: 'bagGone', id: bagId });

  for (const bite of game.tickAnimals(dt, nowMs)) {
    const w = wsOf(bite.victimId);
    if (w) send(w, { t: 'hp', hp: bite.outcome.hp });
    if (bite.outcome.died) {
      if (w) {
        send(w, { t: 'death', by: 'зверь' });
        if (bite.outcome.respawn) send(w, { t: 'respawn', x: bite.outcome.respawn.x, y: bite.outcome.respawn.y, z: bite.outcome.respawn.z, hp: 100 });
      }
      bc({ t: 'kill', killer: 'Зверь', victim: bite.outcome.victimName });
      if (bite.outcome.bag) bc({ t: 'bag', bag: bite.outcome.bag });
      const v = game.players.get(bite.victimId);
      if (v) persist(room, v.token, v.inv);
    }
  }
  game.tickAnimalRespawns(nowMs);

  for (const bag of game.tickCrates(nowMs)) bc({ t: 'bag', bag });

  game.tickTrader(dt, nowMs);

  const drop = game.tickAirdrop(nowMs, room.game.playersOnline());
  if (drop.announce) bc({ t: 'airdrop', x: drop.announce.x, z: drop.announce.z, landAt: drop.announce.landAt, bagId: drop.announce.bagId });
  if (drop.landed) bc({ t: 'bag', bag: drop.landed });

  for (const boom of game.tickBombs(nowMs)) {
    bc({ t: 'boom', x: boom.x, y: boom.y, z: boom.z });
    for (const id2 of boom.gone) { bc({ t: 'structGone', id: id2 }); if (db) db.deleteStructure(id2); }
    for (const h of boom.hurt) { bc({ t: 'structHp', id: h.id, hp: h.hp, max: h.max }); if (db) db.updateStructure(h.id, h.hp, !!game.build.all.get(h.id)?.open); }
  }

  for (const ex of game.tickGrenades(nowMs)) {
    bc({ t: 'boom', x: ex.x, y: ex.y, z: ex.z });
    for (const id2 of ex.gone) { bc({ t: 'structGone', id: id2 }); if (db) db.deleteStructure(id2); }
    for (const h of ex.hurt) { bc({ t: 'structHp', id: h.id, hp: h.hp, max: h.max }); if (db) db.updateStructure(h.id, h.hp, !!game.build.all.get(h.id)?.open); }
    for (const hit of ex.hits) handleDamageOutcome(room, ex.ownerId, hit, 45);
  }

  room.decayAccum = (room.decayAccum ?? 0) + dt;
  if (room.decayAccum >= 30) {
    room.decayAccum = 0;
    const d = game.tickDecay();
    for (const id2 of d.gone) { bc({ t: 'structGone', id: id2 }); if (db) db.deleteStructure(id2); }
    if (db) db.updateStructuresBatch(d.changed.map((st) => ({ id: st.id, hp: st.hp, open: !!st.open })));
  }

  for (const ev of game.tickVitals(dt, nowMs)) {
    const w = wsOf(ev.id);
    if (!w) continue;
    send(w, { t: 'vitals', v: ev.vitals });
    if (ev.damage > 0) { const p = game.players.get(ev.id); if (p && !ev.death) send(w, { t: 'hp', hp: p.hp }); }
    if (ev.death) {
      send(w, { t: 'death', by: ev.cause });
      if (ev.death.respawn) send(w, { t: 'respawn', x: ev.death.respawn.x, y: ev.death.respawn.y, z: ev.death.respawn.z, hp: 100 });
      bc({ t: 'kill', killer: ev.cause, victim: ev.death.victimName });
      if (ev.death.bag) bc({ t: 'bag', bag: ev.death.bag });
      const v = game.players.get(ev.id);
      if (v) persist(room, v.token, v.inv);
    }
  }

  // рассылка накопленного опыта
  for (const p of game.players.values()) {
    if (p.xpDirty && !p.disconnected) {
      p.xpDirty = false;
      const w = wsOf(p.id);
      if (w) send(w, { t: 'xp', xp: p.progress.xp, skills: p.progress.skills });
      if (db && p.token) db.saveProgress(p.token, p.progress.xp, p.progress.skills);
    }
  }

  room.snapAccum = (room.snapAccum ?? 0) + dt;
  if (room.snapAccum >= 1 / SNAPSHOT_RATE) {
    room.snapAccum = 0;
    const players = game.snapshotPlayers();
    const animals = game.snapshotAnimals();
    const boats = game.snapshotBoats();
    const trader = game.snapshotTrader();
    const shared = JSON.stringify({ t: 'snap', time: nowMs, players, animals, boats, trader });
    const tail = shared.slice('{"t":"snap",'.length);
    for (const [sid, s] of sockets) {
      if (s.roomId !== roomId || s.ws.readyState !== WebSocket.OPEN) continue;
      const p = game.players.get(sid);
      s.ws.send(`{"t":"snap","last":${p?.lastSeq ?? 0},${tail}`);
    }
  }
}

let lastTick = process.hrtime.bigint();
let sweepAccum = 0;
setInterval(() => {
  const now = process.hrtime.bigint();
  const dt = Number(now - lastTick) / 1e9;
  lastTick = now;
  const nowMs = Date.now();
  for (const room of rooms.rooms.values()) tickRoom(room, dt, nowMs);
  sweepAccum += dt;
  if (sweepAccum >= 60) { sweepAccum = 0; rooms.sweep(nowMs); }
}, 1000 / TICK_RATE);

await app.listen({ port: PORT, host: HOST });
app.log.info(`ПОЛИГОН-MMO сервер: http://${HOST}:${PORT}`);
