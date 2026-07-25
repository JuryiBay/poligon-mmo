// Сетевой слой клиента: подключение, синхронизация времени, отправка команд.
import {
  PROTOCOL_VERSION,
  type ClientMsg, type ServerMsg, type NetPlayer, type InputCmd, type Inventory,
  type Structure, type StructKind, type EdgeType, type LootBag, type Vitals, type NetAnimal, type Skills,
  type NetBoat, type NetTrader,
} from '@p7/shared';

export interface NetEvents {
  onWelcome(id: string, players: NetPlayer[], serverTime: number, depleted: number[], inv: Inventory, structures: Structure[], bags: LootBag[], hp: number, maxHp: number, vitals: Vitals, xp: number, skills: Skills, wipeAt: number): void;
  onXp(xp: number, skills: Skills): void;
  onSkillFx(id: string, which: string): void;
  onSmoke(x: number, y: number, z: number, until: number): void;
  onAirdrop(x: number, z: number, landAt: number, bagId: number): void;
  onVitals(v: Vitals): void;
  onGear(items: string[]): void;
  onChestInv(id: number, inv: Inventory): void;
  onFishMiss(): void;
  onTop(rows: Array<{ name: string; kills: number }>): void;
  onShot(fx: number, fy: number, fz: number, tx: number, ty: number, tz: number): void;
  onBuilt(s: Structure): void;
  onDoorState(id: number, open: boolean): void;
  onStructHp(id: number, hp: number, max: number): void;
  onStructGone(id: number): void;
  onHp(hp: number, max?: number): void;
  onHitmark(damage: number, head: boolean): void;
  onWound(id: string, head: boolean): void;
  onReconnecting(): void;
  onReconnected(): void;
  onDeath(by: string): void;
  onRespawn(x: number, y: number, z: number, hp: number): void;
  onKill(killer: string, victim: string): void;
  onBag(bag: LootBag): void;
  onBagGone(id: number): void;
  onJoined(p: NetPlayer): void;
  onLeft(id: string): void;
  onSnap(time: number, last: number, players: NetPlayer[], animals: NetAnimal[], boats: NetBoat[], trader: NetTrader | null): void;
  onBoom(x: number, y: number, z: number): void;
  onPlanted(id: number, at: number): void;
  onInv(inv: Inventory, gained?: { res: string; amount: number }): void;
  onNodeDep(id: number): void;
  onNodeUp(id: number): void;
  onChat(from: string, text: string): void;
  onError(message: string): void;
  onClose(): void;
}

export class Net {
  private ws: WebSocket | null = null;
  private timeOffset = 0; // serverTime - clientTime
  ping = 0;
  private creds: { name: string; token?: string; team?: string; roomId?: string; password?: string } | null = null;
  private reconnectTries = 0;
  private intentionalClose = false;
  private everWelcomed = false;

  constructor(private events: NetEvents) {}

  connect(name: string, token?: string, team?: string, roomId?: string, password?: string): void {
    this.creds = { name, token, team, roomId, password };
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    this.ws = new WebSocket(`${proto}://${location.host}/ws`);
    this.ws.onopen = () => {
      this.send({ t: 'join', v: PROTOCOL_VERSION, name, token, team, roomId, password });
      this.pingLoop();
    };
    this.ws.onmessage = (ev) => {
      let msg: ServerMsg;
      try { msg = JSON.parse(String(ev.data)) as ServerMsg; } catch { return; }
      switch (msg.t) {
        case 'welcome':
          this.reconnectTries = 0;
          if (this.everWelcomed) this.events.onReconnected();
          this.everWelcomed = true;
          this.timeOffset = msg.time - Date.now();
          this.events.onWelcome(msg.id, msg.players, msg.time, msg.depleted, msg.inv, msg.structures, msg.bags, msg.hp, msg.maxHp, msg.vitals, msg.xp, msg.skills, msg.wipeAt);
          break;
        case 'vitals': this.events.onVitals(msg.v); break;
        case 'gear': this.events.onGear(msg.items); break;
        case 'chestInv': this.events.onChestInv(msg.id, msg.inv); break;
        case 'fishmiss': this.events.onFishMiss(); break;
        case 'top': this.events.onTop(msg.rows); break;
        case 'shot': this.events.onShot(msg.fx, msg.fy, msg.fz, msg.tx, msg.ty, msg.tz); break;
        case 'built': this.events.onBuilt(msg.s); break;
        case 'doorState': this.events.onDoorState(msg.id, msg.open); break;
        case 'structHp': this.events.onStructHp(msg.id, msg.hp, msg.max); break;
        case 'structGone': this.events.onStructGone(msg.id); break;
        case 'hp': this.events.onHp(msg.hp, msg.max); break;
        case 'xp': this.events.onXp(msg.xp, msg.skills); break;
        case 'skillfx': this.events.onSkillFx(msg.id, msg.which); break;
        case 'smoke': this.events.onSmoke(msg.x, msg.y, msg.z, msg.until); break;
        case 'airdrop': this.events.onAirdrop(msg.x, msg.z, msg.landAt, msg.bagId); break;
        case 'hitmark': this.events.onHitmark(msg.damage, !!msg.head); break;
        case 'wound': this.events.onWound(msg.id, msg.head); break;
        case 'death': this.events.onDeath(msg.by); break;
        case 'respawn': this.events.onRespawn(msg.x, msg.y, msg.z, msg.hp); break;
        case 'kill': this.events.onKill(msg.killer, msg.victim); break;
        case 'bag': this.events.onBag(msg.bag); break;
        case 'bagGone': this.events.onBagGone(msg.id); break;
        case 'joined': this.events.onJoined(msg.p); break;
        case 'left': this.events.onLeft(msg.id); break;
        case 'snap': this.events.onSnap(msg.time, msg.last, msg.players, msg.animals ?? [], msg.boats ?? [], msg.trader ?? null); break;
        case 'boom': this.events.onBoom(msg.x, msg.y, msg.z); break;
        case 'planted': this.events.onPlanted(msg.id, msg.at); break;
        case 'inv': this.events.onInv(msg.inv, msg.gained); break;
        case 'nodeDep': this.events.onNodeDep(msg.id); break;
        case 'nodeUp': this.events.onNodeUp(msg.id); break;
        case 'chat': this.events.onChat(msg.from, msg.text); break;
        case 'pong': {
          this.ping = Date.now() - msg.ts;
          this.timeOffset = msg.time + this.ping / 2 - Date.now();
          break;
        }
        case 'error': this.events.onError(msg.message); break;
      }
    };
    this.ws.onclose = () => {
      if (this.intentionalClose || !this.creds) { this.events.onClose(); return; }
      if (this.reconnectTries >= 20) { this.events.onClose(); return; }
      this.reconnectTries++;
      this.events.onReconnecting();
      setTimeout(() => {
        if (this.creds) this.connect(this.creds.name, this.creds.token, this.creds.team, this.creds.roomId, this.creds.password);
      }, 1500);
    };
  }

  private pingLoop(): void {
    const timer = setInterval(() => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) { clearInterval(timer); return; }
      this.send({ t: 'ping', ts: Date.now() });
    }, 2000);
  }

  sendInputs(cmds: InputCmd[]): void {
    if (cmds.length > 0) this.send({ t: 'input', cmds });
  }

  sendHit(nodeId: number): void {
    this.send({ t: 'hit', nodeId });
  }

  sendChat(text: string): void {
    this.send({ t: 'chat', text });
  }

  sendBuild(kind: StructKind, gx: number, gz: number, et: EdgeType | null): void {
    this.send({ t: 'build', kind, gx, gz, et });
  }

  sendAttack(): void {
    this.send({ t: 'attack' });
  }

  sendLoot(bagId: number): void {
    this.send({ t: 'loot', bagId });
  }

  sendShoot(): void { this.send({ t: 'shoot' }); }
  sendUse(id: number): void { this.send({ t: 'use', id }); }
  sendBomb(id: number): void { this.send({ t: 'bomb', id }); }
  sendSmash(id: number): void { this.send({ t: 'smash', id }); }
  sendCraft(recipe: string): void { this.send({ t: 'craft', recipe }); }
  sendTool(tool: string): void { this.send({ t: 'tool', tool }); }
  sendEat(): void { this.send({ t: 'eat' }); }
  sendCook(): void { this.send({ t: 'cook' }); }
  sendEquip(item: string): void { this.send({ t: 'equip', item }); }
  sendDrop(item: string, n: number): void { this.send({ t: 'drop', item, n }); }
  sendChestOpen(id: number): void { this.send({ t: 'chestOpen', id }); }
  sendChestPut(id: number, item: string): void { this.send({ t: 'chestPut', id, item }); }
  sendChestTake(id: number, item: string): void { this.send({ t: 'chestTake', id, item }); }
  sendBoatPlace(): void { this.send({ t: 'boatPlace' }); }
  sendBoatEnter(id: number): void { this.send({ t: 'boatEnter', id }); }
  sendBoatExit(): void { this.send({ t: 'boatExit' }); }
  sendTrade(idx: number): void { this.send({ t: 'trade', idx }); }
  sendThrow(): void { this.send({ t: 'throw' }); }
  sendGrenade(): void { this.send({ t: 'grenade' }); }
  sendFish(): void { this.send({ t: 'fish' }); }
  sendTop(): void { this.send({ t: 'top' }); }
  sendLearn(skill: string): void { this.send({ t: 'learn', skill }); }
  sendSkill(which: string): void { this.send({ t: 'skill', which }); }
  sendDrink(): void { this.send({ t: 'drink' }); }
  sendDev(key: string, tp?: string): void { this.send({ t: 'dev', key, tp }); }

  /** Текущее серверное время (для интерполяции и дня/ночи). */
  serverNow(): number {
    return Date.now() + this.timeOffset;
  }

  private send(msg: ClientMsg): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }
}
