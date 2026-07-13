// Игровая комната: авторитарная симуляция всех игроков.
import {
  simStep, isValidCmd, findSpawn, MAX_CMD_DT,
  type PlayerState, type InputCmd, type NetPlayer,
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
}

export class Game {
  readonly players = new Map<string, GamePlayer>();
  private colorIdx = 0;

  addPlayer(id: string, name: string, spawnRand: number): GamePlayer | null {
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
    for (const p of this.players.values()) {
      p.dtBudget = Math.min(p.dtBudget + realDt * 1.15, DT_BUDGET_CAP);
      let movedThisTick = false;
      while (p.queue.length > 0) {
        const cmd = p.queue[0];
        const cost = Math.min(Math.max(cmd.dt, 0.001), MAX_CMD_DT);
        if (p.dtBudget < cost) break;
        p.dtBudget -= cost;
        p.queue.shift();
        p.state = simStep(p.state, cmd);
        p.lastSeq = Math.max(p.lastSeq, cmd.seq);
        if (Math.abs(cmd.mx) > 0.01 || Math.abs(cmd.my) > 0.01) movedThisTick = true;
      }
      p.moving = movedThisTick;
    }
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
