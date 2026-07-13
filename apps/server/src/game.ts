// Игровая комната: авторитарная симуляция всех игроков.
import {
  simStep, isValidCmd, findSpawn, generatePlacements, nodeMaxHp, nodeYield,
  structureCenter, BuildState,
  MAX_CMD_DT, HARVEST_RANGE, HARVEST_COOLDOWN_MS, NODE_RESPAWN_MS,
  BUILD_COST, BUILD_RANGE, BUILD_COOLDOWN_MS,
  PLAYER_MAX_HP, MELEE_DAMAGE, MELEE_RANGE, MELEE_ARC_DOT, MELEE_COOLDOWN_MS,
  LOOT_RANGE, BAG_TTL_MS,
  type PlayerState, type InputCmd, type NetPlayer, type Inventory, type Placement,
  type Structure, type StructKind, type EdgeType, type LootBag,
} from '@p7/shared';

const MAX_PLAYERS = 40;
const QUEUE_CAP = 60;           // максимум невыполненных команд в очереди
const DT_BUDGET_CAP = 0.5;      // сек — потолок «накопленного времени» игрока
const PALETTE = [0xe0622d, 0x7fb4c9, 0xd8c93a, 0x8fbf6a, 0xc95f8e, 0x9a7ddb, 0x5fc9a7, 0xc9a15f];

export interface GamePlayer {
  id: string;
  name: string;
  color: number;
  state: PlayerState;
  queue: InputCmd[];
  lastSeq: number;
  dtBudget: number;
  moving: boolean;
  inv: Inventory;
  hp: number;
  token?: string;
  lastHitAt: number;
  lastBuildAt: number;
  lastMeleeAt: number;
}

interface NodeState {
  hp: number;
  respawnAt: number; // 0 = жива
}

export interface HitResult {
  gained: { res: string; amount: number };
  inv: Inventory;
  depleted: boolean;
}

const TOKEN_STORE_CAP = 2000;

export class Game {
  readonly players = new Map<string, GamePlayer>();
  readonly placements: Placement[] = generatePlacements();
  readonly build = new BuildState();
  readonly bags = new Map<number, LootBag & { expiresAt: number }>();
  private nodes: NodeState[] = this.placements.map((p) => ({ hp: nodeMaxHp(p.kind), respawnAt: 0 }));
  private colorIdx = 0;
  private structSeq = 0;
  private bagSeq = 0;
  /** Инвентари гостей по токену — переживают релог (персистентность на диск — этап 6). */
  private tokenStore = new Map<string, Inventory>();

  /** Восстановление построек после рестарта. */
  restoreStructures(list: Structure[]): void {
    for (const s of list) {
      this.build.add(s);
      this.structSeq = Math.max(this.structSeq, s.id);
    }
  }

  saveByToken(token: string | undefined, inv: Inventory): void {
    if (!token) return;
    if (this.tokenStore.size >= TOKEN_STORE_CAP && !this.tokenStore.has(token)) {
      const oldest = this.tokenStore.keys().next().value;
      if (oldest !== undefined) this.tokenStore.delete(oldest);
    }
    this.tokenStore.delete(token);
    this.tokenStore.set(token, inv);
  }

  loadByToken(token: string | undefined): Inventory | null {
    if (!token) return null;
    return this.tokenStore.get(token) ?? null;
  }

  addPlayer(id: string, name: string, spawnRand: number, token?: string): GamePlayer | null {
    if (this.players.size >= MAX_PLAYERS) return null;
    const sp = findSpawn(spawnRand);
    const player: GamePlayer = {
      id,
      name,
      color: PALETTE[this.colorIdx++ % PALETTE.length],
      state: { x: sp.x, y: sp.y, z: sp.z, vy: 0, yaw: Math.PI, pitch: 0, grounded: true },
      queue: [],
      lastSeq: 0,
      dtBudget: 0,
      moving: false,
      inv: this.loadByToken(token) ?? { wood: 0, stone: 0 },
      hp: PLAYER_MAX_HP,
      token,
      lastHitAt: 0,
      lastBuildAt: 0,
      lastMeleeAt: 0,
    };
    this.players.set(id, player);
    return player;
  }

  removePlayer(id: string): void {
    this.players.delete(id);
  }

  /** Принять пачку команд от клиента (уже провалидированных по одной). */
  queueInputs(id: string, cmds: unknown[]): void {
    const p = this.players.get(id);
    if (!p || !Array.isArray(cmds)) return;
    for (const raw of cmds.slice(0, 20)) {
      if (!isValidCmd(raw)) continue;
      if (raw.seq <= p.lastSeq && p.queue.length === 0) continue; // повтор/старьё
      if (p.queue.length >= QUEUE_CAP) break;
      p.queue.push(raw);
    }
  }

  /**
   * Тик симуляции. Бюджет времени: игрок не может просимулировать больше
   * времени, чем реально прошло (антиспидхак), с небольшим допуском на джиттер.
   */
  tick(realDt: number): void {
    const colliders = this.build.colliders();
    for (const p of this.players.values()) {
      p.dtBudget = Math.min(p.dtBudget + realDt * 1.15, DT_BUDGET_CAP);
      let movedThisTick = false;
      while (p.queue.length > 0) {
        const cmd = p.queue[0];
        const cost = Math.min(Math.max(cmd.dt, 0.001), MAX_CMD_DT);
        if (p.dtBudget < cost) break;
        p.dtBudget -= cost;
        p.queue.shift();
        p.state = simStep(p.state, cmd, colliders);
        p.lastSeq = Math.max(p.lastSeq, cmd.seq);
        if (Math.abs(cmd.mx) > 0.01 || Math.abs(cmd.my) > 0.01) movedThisTick = true;
      }
      p.moving = movedThisTick;
    }
  }

  /** Удар по ноде. Сервер проверяет всё: ноду, дистанцию, кулдаун. */
  hit(playerId: string, nodeId: unknown, now: number): HitResult | null {
    const p = this.players.get(playerId);
    if (!p) return null;
    if (typeof nodeId !== 'number' || !Number.isInteger(nodeId)) return null;
    const pl = this.placements[nodeId];
    const node = this.nodes[nodeId];
    if (!pl || !node || node.respawnAt > 0) return null;
    if (now - p.lastHitAt < HARVEST_COOLDOWN_MS) return null;
    const dist = Math.hypot(pl.x - p.state.x, pl.z - p.state.z);
    if (dist > HARVEST_RANGE) return null;

    p.lastHitAt = now;
    node.hp -= 1;
    const y = nodeYield(pl.kind);
    p.inv = { ...p.inv, [y.res]: p.inv[y.res] + y.amount };
    const depleted = node.hp <= 0;
    if (depleted) node.respawnAt = now + NODE_RESPAWN_MS;
    return { gained: { res: y.res, amount: y.amount }, inv: p.inv, depleted };
  }

  /** Поставить деталь. Сервер проверяет: тип, кулдаун, дальность, правила, цену. */
  place(playerId: string, kind: unknown, gx: unknown, gz: unknown, et: unknown, now: number):
    { s: Structure; inv: Inventory } | null {
    const p = this.players.get(playerId);
    if (!p) return null;
    if (kind !== 'foundation' && kind !== 'wall' && kind !== 'doorway' && kind !== 'ceiling') return null;
    if (typeof gx !== 'number' || typeof gz !== 'number') return null;
    const edge = et === 'h' || et === 'v' ? et : null;
    if ((kind === 'wall' || kind === 'doorway') && !edge) return null;
    if (now - p.lastBuildAt < BUILD_COOLDOWN_MS) return null;

    const cost = BUILD_COST[kind as StructKind];
    if (p.inv.wood < cost) return null;

    const center = structureCenter(kind as StructKind, gx, gz, edge as EdgeType | null);
    if (Math.hypot(center.x - p.state.x, center.z - p.state.z) > BUILD_RANGE + 2) return null;

    const y = this.build.canPlace(kind as StructKind, gx, gz, edge as EdgeType | null);
    if (y === null) return null;

    p.lastBuildAt = now;
    p.inv = { ...p.inv, wood: p.inv.wood - cost };
    const s: Structure = { id: ++this.structSeq, kind: kind as StructKind, gx, gz, et: edge as EdgeType | null, y };
    this.build.add(s);
    return { s, inv: p.inv };
  }

  /**
   * Удар по игроку: сервер сам ищет жертву в радиусе и конусе по yaw атакующего.
   * Клиент не может выбрать цель — только махнуть.
   */
  melee(attackerId: string, now: number):
    | { victimId: string; victimName: string; hp: number; died: boolean; bag: LootBag | null; respawn: PlayerState | null }
    | null {
    const a = this.players.get(attackerId);
    if (!a) return null;
    if (now - a.lastMeleeAt < MELEE_COOLDOWN_MS) return null;
    a.lastMeleeAt = now;

    const fx = -Math.sin(a.state.yaw), fz = -Math.cos(a.state.yaw);
    let victim: GamePlayer | null = null;
    let bestDist = MELEE_RANGE;
    for (const p of this.players.values()) {
      if (p.id === attackerId) continue;
      const dx = p.state.x - a.state.x, dz = p.state.z - a.state.z;
      const dist = Math.hypot(dx, dz);
      if (dist > MELEE_RANGE || Math.abs(p.state.y - a.state.y) > 2.2) continue;
      const dot = dist < 0.01 ? 1 : (dx / dist) * fx + (dz / dist) * fz;
      if (dot < MELEE_ARC_DOT) continue;
      if (dist < bestDist + 0.001) { bestDist = dist; victim = p; }
    }
    if (!victim) return null;

    victim.hp = Math.max(0, victim.hp - MELEE_DAMAGE);
    if (victim.hp > 0) {
      return { victimId: victim.id, victimName: victim.name, hp: victim.hp, died: false, bag: null, respawn: null };
    }

    // смерть: мешок с лутом, пустой инвентарь, респавн на берегу
    let bag: LootBag | null = null;
    if (victim.inv.wood > 0 || victim.inv.stone > 0) {
      bag = {
        id: ++this.bagSeq,
        x: victim.state.x, y: victim.state.y, z: victim.state.z,
        inv: victim.inv,
      };
      this.bags.set(bag.id, { ...bag, expiresAt: now + BAG_TTL_MS });
    }
    victim.inv = { wood: 0, stone: 0 };
    const sp = findSpawn(Math.random());
    victim.state = { x: sp.x, y: sp.y, z: sp.z, vy: 0, yaw: Math.PI, pitch: 0, grounded: true };
    victim.hp = PLAYER_MAX_HP;
    victim.queue = [];
    victim.dtBudget = 0;
    return { victimId: victim.id, victimName: victim.name, hp: 0, died: true, bag, respawn: victim.state };
  }

  /** Подобрать мешок. */
  loot(playerId: string, bagId: unknown):
    | { inv: Inventory; bagId: number }
    | null {
    const p = this.players.get(playerId);
    if (!p || typeof bagId !== 'number') return null;
    const bag = this.bags.get(bagId);
    if (!bag) return null;
    if (Math.hypot(bag.x - p.state.x, bag.z - p.state.z) > LOOT_RANGE) return null;
    p.inv = { wood: p.inv.wood + bag.inv.wood, stone: p.inv.stone + bag.inv.stone };
    this.bags.delete(bagId);
    return { inv: p.inv, bagId };
  }

  /** Истёкшие мешки. */
  tickBags(now: number): number[] {
    const gone: number[] = [];
    for (const [id, b] of this.bags) {
      if (b.expiresAt <= now) { this.bags.delete(id); gone.push(id); }
    }
    return gone;
  }

  listBags(): LootBag[] {
    return Array.from(this.bags.values()).map(({ expiresAt: _e, ...b }) => b);
  }

  /** Вернуть id нод, возродившихся к моменту now. */
  tickRespawns(now: number): number[] {
    const up: number[] = [];
    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      if (n.respawnAt > 0 && n.respawnAt <= now) {
        this.nodes[i] = { hp: nodeMaxHp(this.placements[i].kind), respawnAt: 0 };
        up.push(i);
      }
    }
    return up;
  }

  depletedNodeIds(): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.nodes.length; i++) {
      if (this.nodes[i].respawnAt > 0) out.push(i);
    }
    return out;
  }

  snapshotPlayers(): NetPlayer[] {
    const out: NetPlayer[] = [];
    for (const p of this.players.values()) {
      out.push({
        id: p.id,
        name: p.name,
        color: p.color,
        x: round3(p.state.x),
        y: round3(p.state.y),
        z: round3(p.state.z),
        vy: round3(p.state.vy),
        yaw: round3(p.state.yaw),
        grounded: p.state.grounded,
        moving: p.moving,
      });
    }
    return out;
  }
}

const round3 = (v: number) => Math.round(v * 1000) / 1000;
