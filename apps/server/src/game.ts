// Игровая комната: авторитарная симуляция всех игроков.
import {
  simStep, isValidCmd, findSpawn, generatePlacements, nodeMaxHp, nodeYield,
  structureCenter, BuildState, nightK, structMaxHp, tokenTag,
  invGet, invAdd, hasCost, applyCost, RECIPES, TOOLS, isToolId,
  MAX_CMD_DT, HARVEST_RANGE, HARVEST_COOLDOWN_MS, NODE_RESPAWN_MS,
  BUILD_COST, BUILD_RANGE, BUILD_COOLDOWN_MS,
  PLAYER_MAX_HP, MELEE_ARC_DOT, MELEE_COOLDOWN_MS,
  LOOT_RANGE, BAG_TTL_MS,
  ARROW_DAMAGE, BOW_MAX_DIST, BOW_HIT_RADIUS, BOW_COOLDOWN_MS,
  HUNGER_PER_SEC, THIRST_PER_SEC, COLD_GAIN_NIGHT, COLD_GAIN_NORTH, COLD_DECAY,
  FIRE_WARM_RADIUS, COLD_DAMAGE_AT, STARVE_DPS, COLD_DPS,
  EAT_BERRIES_GAIN, EAT_MEAT_GAIN, DRINK_GAIN, NORTH_Z, WATER_LEVEL, terrainH, groundAt,
  ISLAND_RADIUS, DEER_HP, WOLF_HP, DEER_MEAT, WOLF_MEAT, DEER_HIDE, WOLF_HIDE,
  BEAR_HP, BEAR_DMG, BEAR_AGGRO, BEAR_MEAT, BEAR_HIDE,
  GEAR_SLOT_OF, GEAR_WARMTH, GEAR_PROTECTION,
  DEER_FLEE_DIST, WOLF_AGGRO_DIST,
  WOLF_BITE_RANGE, WOLF_BITE_DMG, WOLF_BITE_COOLDOWN_MS, ANIMAL_RESPAWN_MS,
  BOMB_FUSE_MS, BOMB_DAMAGE, BOMB_SPLASH_DAMAGE, BOMB_SPLASH_RADIUS, BOMB_PLANT_RANGE,
  REVOLVER_DAMAGE, REVOLVER_MAX_DIST, REVOLVER_HIT_RADIUS, REVOLVER_COOLDOWN_MS,
  SPEAR_THROW_DMG, SPEAR_THROW_DIST, SPEAR_THROW_COOLDOWN_MS, FISH_CHANCE, FISH_COOLDOWN_MS,
  EAT_COOKED_GAIN, COOK_COOLDOWN_MS, FIRE_WARM_RADIUS as COOK_RADIUS,
  DECAY_HP_PER_TICK, MONUMENTS, RADIATION_DPS, CRATE_SPOTS, CRATE_RESPAWN_MS,
  maxHpFor, dmgReduction, harvestMul, coldMul, drainMul, pointsAvailable, levelForXp,
  SKILLS, BERSERK_MS, BERSERK_CD, BERSERK_MUL, HEAL_AMOUNT, HEAL_CD,
  XP_HARVEST, XP_CRAFT, XP_BUILD, XP_KILL_PLAYER, XP_ANIMAL,
  type PlayerState, type InputCmd, type NetPlayer, type Inventory, type Placement,
  type Structure, type StructKind, type EdgeType, type LootBag, type Vitals, type ToolId,
  type AnimalKind, type NetAnimal, type GearSlot, type Progress, type SkillId,
} from '@p7/shared';

const QUEUE_CAP = 60;           // максимум невыполненных команд в очереди
const DT_BUDGET_CAP = 0.5;      // сек — потолок «накопленного времени» игрока
const PALETTE = [0xe0622d, 0x7fb4c9, 0xd8c93a, 0x8fbf6a, 0xc95f8e, 0x9a7ddb, 0x5fc9a7, 0xc9a15f];

/** Настройки сервера-комнаты: создатель выбирает при создании. */
export interface GameConfig {
  maxPlayers: number;
  resMul: number;    // множитель добычи (насыщенность ресурсов)
  animalMul: number; // множитель плотности зверей (сложность)
  xpMul: number;     // множитель опыта (скорость прокачки)
}
export const DEFAULT_CONFIG: GameConfig = { maxPlayers: 40, resMul: 1, animalMul: 1, xpMul: 1 };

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
  vitals: Vitals;
  vitalsDirty: boolean;
  tool: ToolId;
  gear: Partial<Record<GearSlot, string>>;
  tag: string; // метка владения: свой токен или общий код отряда
  token?: string;
  lastHitAt: number;
  lastBuildAt: number;
  lastMeleeAt: number;
  lastShotAt: number;
  lastConsumeAt: number;
  lastFishAt: number;
  kills: number;
  protUntil: number;       // grace-период: до этого времени PvP-урон не проходит
  disconnected: boolean;   // ждём реконнекта
  disconnectedAt: number;
  progress: Progress;      // опыт + навыки
  maxHp: number;
  berserkUntil: number;
  berserkCdUntil: number;
  healCdUntil: number;
  xpDirty: boolean;
}

export const GRACE_MS = 60_000;       // защита новичка/после респавна, мс
export const RECONNECT_TTL_MS = 45_000; // держим сессию при обрыве связи

interface AnimalState {
  id: number;
  kind: AnimalKind;
  x: number; y: number; z: number;
  yaw: number;
  hp: number;
  dirX: number; dirZ: number;
  wanderT: number;
  lastBiteAt: number;
}

export interface DamageOutcome {
  victimId: string;
  victimName: string;
  hp: number;
  died: boolean;
  bag: LootBag | null;
  respawn: PlayerState | null;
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
  constructor(readonly config: GameConfig = DEFAULT_CONFIG) {}
  readonly players = new Map<string, GamePlayer>();
  readonly placements: Placement[] = generatePlacements();
  readonly build = new BuildState();
  readonly bags = new Map<number, LootBag & { expiresAt: number }>();
  private nodes: NodeState[] = this.placements.map((p) => ({ hp: nodeMaxHp(p.kind), respawnAt: 0 }));
  private colorIdx = 0;
  private structSeq = 0;
  private bagSeq = 0;
  private animals = new Map<number, AnimalState>();
  private animalSeq = 0;
  private animalsSpawned = false;
  private animalRespawns: Array<{ kind: AnimalKind; at: number }> = [];
  private bombs: Array<{ structId: number; at: number; x: number; y: number; z: number }> = [];
  readonly chestStorage = new Map<number, Inventory>();
  /** Инвентари гостей по токену — переживают релог (персистентность на диск — этап 6). */
  private tokenStore = new Map<string, Inventory>();
  private progressStore = new Map<string, Progress>();

  /** Начислить опыт (с учётом множителя сервера). */
  addXp(p: GamePlayer, base: number): void {
    const before = levelForXp(p.progress.xp);
    p.progress.xp += Math.round(base * this.config.xpMul);
    p.xpDirty = true;
    this.saveProgress(p.token, p.progress);
    if (levelForXp(p.progress.xp) > before) p.maxHp = maxHpFor(p.progress.skills);
  }

  /** Вкачать навык (если есть очки и не максимум). */
  learn(playerId: string, skillId: unknown): Progress | null {
    const p = this.players.get(playerId);
    if (!p || typeof skillId !== 'string') return null;
    const def = SKILLS.find((d) => d.id === skillId);
    if (!def) return null;
    if (pointsAvailable(p.progress) <= 0) return null;
    const cur = p.progress.skills[def.id as SkillId] ?? 0;
    if (cur >= def.max) return null;
    p.progress.skills = { ...p.progress.skills, [def.id]: cur + 1 };
    p.maxHp = maxHpFor(p.progress.skills);
    if (p.hp > p.maxHp) p.hp = p.maxHp;
    this.saveProgress(p.token, p.progress);
    return p.progress;
  }

  /** Активный навык: берсерк / лечение. */
  useSkill(playerId: string, which: unknown, now: number): { which: string; hp?: number } | null {
    const p = this.players.get(playerId);
    if (!p || typeof which !== 'string') return null;
    if (which === 'berserk') {
      if ((p.progress.skills.berserk ?? 0) < 1 || now < p.berserkCdUntil) return null;
      p.berserkUntil = now + BERSERK_MS;
      p.berserkCdUntil = now + BERSERK_CD;
      return { which: 'berserk' };
    }
    if (which === 'heal') {
      if ((p.progress.skills.heal ?? 0) < 1 || now < p.healCdUntil) return null;
      p.healCdUntil = now + HEAL_CD;
      p.hp = Math.min(p.maxHp, p.hp + HEAL_AMOUNT);
      return { which: 'heal', hp: p.hp };
    }
    return null;
  }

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
    const stored = this.tokenStore.get(token);
    return stored ? { ...stored } : null; // копия — иначе две сессии делят один объект (дюп)
  }

  saveProgress(token: string | undefined, p: Progress): void {
    if (token) this.progressStore.set(token, { xp: p.xp, skills: { ...p.skills } });
  }
  loadProgress(token: string | undefined): Progress {
    const st = token ? this.progressStore.get(token) : undefined;
    return st ? { xp: st.xp, skills: { ...st.skills } } : { xp: 0, skills: {} };
  }

  /** Активный игрок с таким токеном (для запрета двойного входа). */
  activePlayerByToken(token: string | undefined): GamePlayer | undefined {
    if (!token) return undefined;
    for (const p of this.players.values()) {
      if (p.token === token) return p;
    }
    return undefined;
  }

  addPlayer(id: string, name: string, spawnRand: number, token?: string, team?: string): GamePlayer | null {
    if (this.players.size >= this.config.maxPlayers) return null;
    const sp = findSpawn(spawnRand);
    const player: GamePlayer = {
      id,
      name,
      color: PALETTE[this.colorIdx++ % PALETTE.length],
      state: { x: sp.x, y: sp.y, z: sp.z, vy: 0, yaw: Math.atan2(sp.x, sp.z), pitch: 0, grounded: true },
      queue: [],
      lastSeq: 0,
      dtBudget: 0,
      moving: false,
      inv: this.loadByToken(token) ?? { wood: 0, stone: 0 },
      hp: PLAYER_MAX_HP,
      vitals: { hunger: 100, thirst: 100, cold: 0 },
      vitalsDirty: false,
      tool: 'axe',
      gear: {},
      tag: tokenTag(team && team.length >= 3 ? `team:${team}` : token),
      token,
      lastHitAt: 0,
      lastBuildAt: 0,
      lastMeleeAt: 0,
      lastShotAt: 0,
      lastConsumeAt: 0,
      lastFishAt: 0,
      kills: 0,
      protUntil: Date.now() + GRACE_MS,
      disconnected: false,
      disconnectedAt: 0,
      progress: this.loadProgress(token),
      maxHp: PLAYER_MAX_HP,
      berserkUntil: 0,
      berserkCdUntil: 0,
      healCdUntil: 0,
      xpDirty: false,
    };
    player.maxHp = maxHpFor(player.progress.skills);
    player.hp = player.maxHp;
    this.players.set(id, player);
    return player;
  }

  removePlayer(id: string): void {
    this.players.delete(id);
  }

  /** Пометить сессию оборванной — держим её RECONNECT_TTL_MS для реконнекта. */
  markDisconnected(id: string, now: number): void {
    const p = this.players.get(id);
    if (p) { p.disconnected = true; p.disconnectedAt = now; p.queue = []; }
  }

  /** Найти оборванную сессию по токену (для бесшовного возврата). */
  disconnectedByToken(token: string | undefined): GamePlayer | undefined {
    if (!token) return undefined;
    for (const p of this.players.values()) {
      if (p.disconnected && p.token === token) return p;
    }
    return undefined;
  }

  /** Удалить сессии, не вернувшиеся за TTL. Возвращает id для broadcast left. */
  sweepDisconnected(now: number): string[] {
    const gone: string[] = [];
    for (const [id, p] of this.players) {
      if (p.disconnected && now - p.disconnectedAt > RECONNECT_TTL_MS) {
        this.players.delete(id);
        gone.push(id);
      }
    }
    return gone;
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
    p.inv = invAdd(p.inv, y.res, Math.round(y.amount * this.config.resMul * harvestMul(p.progress.skills)));
    this.addXp(p, XP_HARVEST);
    const depleted = node.hp <= 0;
    if (depleted) node.respawnAt = now + NODE_RESPAWN_MS;
    return { gained: { res: y.res, amount: y.amount }, inv: p.inv, depleted };
  }

  /** Поставить деталь. Сервер проверяет: тип, кулдаун, дальность, правила, цену. */
  place(playerId: string, kind: unknown, gx: unknown, gz: unknown, et: unknown, now: number):
    { s: Structure; inv: Inventory } | null {
    const p = this.players.get(playerId);
    if (!p) return null;
    if (kind !== 'foundation' && kind !== 'wall' && kind !== 'doorway' && kind !== 'ceiling'
      && kind !== 'campfire' && kind !== 'door' && kind !== 'cupboard' && kind !== 'workbench'
      && kind !== 'sleepbag' && kind !== 'chest' && kind !== 'ramp') return null;
    if (typeof gx !== 'number' || typeof gz !== 'number') return null;
    const edge = et === 'h' || et === 'v' ? et : null;
    if ((kind === 'wall' || kind === 'doorway') && !edge) return null;
    if (now - p.lastBuildAt < BUILD_COOLDOWN_MS) return null;

    const cost = BUILD_COST[kind as StructKind];
    if (!hasCost(p.inv, cost)) return null;

    const center = structureCenter(kind as StructKind, gx, gz, edge as EdgeType | null);
    if (Math.hypot(center.x - p.state.x, center.z - p.state.z) > BUILD_RANGE + 2) return null;

    const y = this.build.canPlace(kind as StructKind, gx, gz, edge as EdgeType | null);
    if (y === null) return null;

    // зона чужого «Опорного пункта» — строить нельзя
    const myTag = p.tag;
    const claim = this.build.claimOwner(center.x, center.z);
    if (claim !== null && claim !== myTag) return null;

    // стену/дверь/проём нельзя ставить сквозь игрока (иначе выталкивает внутрь базы)
    if (kind === 'wall' || kind === 'doorway' || kind === 'door') {
      for (const other of this.players.values()) {
        if (other.id === playerId) continue;
        if (Math.hypot(other.state.x - center.x, other.state.z - center.z) < 0.9
          && Math.abs(other.state.y - y) < 2.5) return null;
      }
    }

    p.lastBuildAt = now;
    p.inv = applyCost(p.inv, cost);
    const s: Structure = {
      id: ++this.structSeq, kind: kind as StructKind, gx, gz,
      et: edge as EdgeType | null, y,
      hp: structMaxHp(kind as StructKind),
      open: kind === 'door' ? false : undefined,
      ownerTag: myTag,
    };
    this.build.add(s);
    this.addXp(p, XP_BUILD);
    return { s, inv: p.inv };
  }

  /** Нанести урон; при смерти — мешок с лутом и респавн. */
  applyDamage(victim: GamePlayer, damage: number, now: number): DamageOutcome {
    const gearN = Object.keys(victim.gear).length;
    const reduce = Math.min(0.85, GEAR_PROTECTION * gearN + dmgReduction(victim.progress.skills));
    victim.hp = Math.max(0, victim.hp - damage * (1 - reduce));
    if (victim.hp > 0) {
      return { victimId: victim.id, victimName: victim.name, hp: victim.hp, died: false, bag: null, respawn: null };
    }
    let bag: LootBag | null = null;
    if (Object.values(victim.inv).some((n) => (n ?? 0) > 0)) {
      bag = {
        id: ++this.bagSeq,
        x: victim.state.x, y: victim.state.y, z: victim.state.z,
        inv: victim.inv,
      };
      this.bags.set(bag.id, { ...bag, expiresAt: now + BAG_TTL_MS });
    }
    victim.inv = { wood: 0, stone: 0 };
    victim.tool = 'axe';
    victim.gear = {};
    victim.vitals = { hunger: 100, thirst: 100, cold: 0 };
    victim.vitalsDirty = true;
    // респавн: свой спальник, иначе южный берег
    const bag2 = this.build.mySleepbag(victim.tag);
    const sp = bag2
      ? { x: bag2.gx * 2 + 1.2, y: bag2.y + 0.1, z: bag2.gz * 2, yaw: Math.atan2(bag2.gx * 2, bag2.gz * 2) }
      : (() => { const s2 = findSpawn(Math.random()); return { x: s2.x, y: s2.y, z: s2.z, yaw: Math.atan2(s2.x, s2.z) }; })();
    victim.state = { x: sp.x, y: sp.y, z: sp.z, vy: 0, yaw: sp.yaw, pitch: 0, grounded: true };
    victim.hp = victim.maxHp;
    victim.protUntil = now + GRACE_MS; // защита после респавна
    victim.queue = [];
    victim.dtBudget = 0;
    return { victimId: victim.id, victimName: victim.name, hp: 0, died: true, bag, respawn: victim.state };
  }

  /** PvP-урон с учётом grace-периода. null = защищён (урона нет). Атака снимает свою защиту. */
  private pvpDamage(attacker: GamePlayer, victim: GamePlayer, damage: number, now: number): DamageOutcome | null {
    attacker.protUntil = 0; // напал — потерял защиту новичка
    if (victim.protUntil > now) return null; // жертва под защитой
    const out = this.applyDamage(victim, damage, now);
    if (out.died) this.addXp(attacker, XP_KILL_PLAYER);
    return out;
  }

  /**
   * Удар по игроку: сервер сам ищет жертву в радиусе и конусе по yaw атакующего.
   * Урон и дальность зависят от инструмента в руках.
   */
  melee(attackerId: string, now: number): DamageOutcome | null {
    const a = this.players.get(attackerId);
    if (!a) return null;
    if (now - a.lastMeleeAt < MELEE_COOLDOWN_MS) return null;
    a.lastMeleeAt = now;

    const stats = TOOLS[a.tool];
    const bers = now < a.berserkUntil ? BERSERK_MUL : 1;
    const fx = -Math.sin(a.state.yaw), fz = -Math.cos(a.state.yaw);
    let victim: GamePlayer | null = null;
    let bestDist = stats.range;
    for (const p of this.players.values()) {
      if (p.id === attackerId) continue;
      if (a.tag && p.tag === a.tag) continue; // отряд своих не бьёт (пустой тег — не отряд)
      const dx = p.state.x - a.state.x, dz = p.state.z - a.state.z;
      const dist = Math.hypot(dx, dz);
      if (dist > stats.range || Math.abs(p.state.y - a.state.y) > 2.2) continue;
      const dot = dist < 0.01 ? 1 : (dx / dist) * fx + (dz / dist) * fz;
      if (dot < MELEE_ARC_DOT) continue;
      if (dist < bestDist + 0.001) { bestDist = dist; victim = p; }
    }
    if (!victim) {
      const animalId = this.animalInMelee(attackerId);
      if (animalId === null) return null;
      const r = this.damageAnimal(animalId, stats.damage * bers, now);
      if (!r) return null;
      if (r.died) this.addXp(a, XP_ANIMAL[r.name === 'Олень' ? 'deer' : r.name === 'МЕДВЕДЬ' ? 'bear' : 'wolf'] ?? 12);
      return {
        victimId: `animal:${animalId}`, victimName: r.name,
        hp: 0, died: r.died, bag: r.bag, respawn: null,
      };
    }
    return this.pvpDamage(a, victim, stats.damage * bers, now);
  }

  /**
   * Выстрел из лука: hitscan по yaw/pitch стрелка. Стрела тратится всегда.
   * Возвращает null если стрелять нечем; outcome null = промах.
   */
  shoot(shooterId: string, now: number):
    | { outcome: DamageOutcome | null; from: { x: number; y: number; z: number }; to: { x: number; y: number; z: number }; head: boolean }
    | null {
    const a = this.players.get(shooterId);
    if (!a) return null;
    if (a.tool !== 'bow' && a.tool !== 'revolver') return null;
    const gun = a.tool === 'revolver';
    const ammo = gun ? 'bullet' as const : 'arrow' as const;
    if (invGet(a.inv, ammo) <= 0) return null;
    if (now - a.lastShotAt < (gun ? REVOLVER_COOLDOWN_MS : BOW_COOLDOWN_MS)) return null;
    a.lastShotAt = now;
    a.inv = invAdd(a.inv, ammo, -1);
    const maxDist = gun ? REVOLVER_MAX_DIST : BOW_MAX_DIST;
    const hitR = gun ? REVOLVER_HIT_RADIUS : BOW_HIT_RADIUS;
    const dmg = gun ? REVOLVER_DAMAGE : ARROW_DAMAGE;

    const { yaw, pitch } = a.state;
    const dir = {
      x: -Math.sin(yaw) * Math.cos(pitch),
      y: Math.sin(pitch),
      z: -Math.cos(yaw) * Math.cos(pitch),
    };
    const from = { x: a.state.x, y: a.state.y + 1.5, z: a.state.z };

    let victim: GamePlayer | null = null;
    let animalHit: AnimalState | null = null;
    let bestT = maxDist;
    const ray = (tx: number, ty: number, tz: number): number | null => {
      const cx = tx - from.x, cy = ty - from.y, cz = tz - from.z;
      const t = cx * dir.x + cy * dir.y + cz * dir.z;
      if (t < 0.5 || t > maxDist) return null;
      const px = cx - dir.x * t, py = cy - dir.y * t, pz = cz - dir.z * t;
      if (Math.sqrt(px * px + py * py + pz * pz) > hitR) return null;
      return t;
    };
    // хедшот: попадание близко к голове (y+1.55) даёт ×2
    let head = false;
    const headTest = (tx: number, tz: number, ty: number): boolean => {
      const cx = tx - from.x, cy = ty - from.y, cz = tz - from.z;
      const t = cx * dir.x + cy * dir.y + cz * dir.z;
      if (t < 0.5 || t > maxDist) return false;
      const px = cx - dir.x * t, py = cy - dir.y * t, pz = cz - dir.z * t;
      return Math.sqrt(px * px + py * py + pz * pz) < 0.32;
    };
    for (const p of this.players.values()) {
      if (p.id === shooterId) continue;
      if (a.tag && p.tag === a.tag) continue; // своих не подстрелишь
      const t = ray(p.state.x, p.state.y + 1.0, p.state.z);
      if (t !== null && t < bestT) { bestT = t; victim = p; animalHit = null; }
    }
    for (const an of this.animals.values()) {
      const t = ray(an.x, an.y + 0.6, an.z);
      if (t !== null && t < bestT) { bestT = t; victim = null; animalHit = an; }
    }

    const to = victim
      ? { x: victim.state.x, y: victim.state.y + 1.0, z: victim.state.z }
      : animalHit
        ? { x: animalHit.x, y: animalHit.y + 0.6, z: animalHit.z }
        : { x: from.x + dir.x * maxDist, y: from.y + dir.y * maxDist, z: from.z + dir.z * maxDist };
    let outcome: DamageOutcome | null = null;
    if (victim) {
      head = headTest(victim.state.x, victim.state.z, victim.state.y + 1.55);
      outcome = this.pvpDamage(a, victim, dmg * (head ? 2 : 1), now);
    } else if (animalHit) {
      const r = this.damageAnimal(animalHit.id, dmg, now);
      if (r) outcome = { victimId: `animal:${animalHit.id}`, victimName: r.name, hp: 0, died: r.died, bag: r.bag, respawn: null };
    }
    return { outcome, from, to, head };
  }

  /** Метнуть копьё: летит по взгляду, падает мешком в точке (можно подобрать). */
  throwSpear(shooterId: string, now: number):
    | { outcome: DamageOutcome | null; from: { x: number; y: number; z: number }; to: { x: number; y: number; z: number }; bag: LootBag }
    | null {
    const a = this.players.get(shooterId);
    if (!a || a.tool !== 'spear') return null;
    if (invGet(a.inv, 'spear') <= 0) return null;
    if (now - a.lastShotAt < SPEAR_THROW_COOLDOWN_MS) return null;
    a.lastShotAt = now;
    a.inv = invAdd(a.inv, 'spear', -1);
    if (invGet(a.inv, 'spear') <= 0) a.tool = 'axe'; // копьё улетело — в руках топор

    const { yaw, pitch } = a.state;
    const dir = {
      x: -Math.sin(yaw) * Math.cos(pitch),
      y: Math.sin(pitch),
      z: -Math.cos(yaw) * Math.cos(pitch),
    };
    const from = { x: a.state.x, y: a.state.y + 1.5, z: a.state.z };
    const ray = (tx: number, ty: number, tz: number): number | null => {
      const cx = tx - from.x, cy = ty - from.y, cz = tz - from.z;
      const t = cx * dir.x + cy * dir.y + cz * dir.z;
      if (t < 0.5 || t > SPEAR_THROW_DIST) return null;
      const px = cx - dir.x * t, py = cy - dir.y * t, pz = cz - dir.z * t;
      if (Math.sqrt(px * px + py * py + pz * pz) > 1.1) return null;
      return t;
    };
    let victim: GamePlayer | null = null;
    let animalHit: number | null = null;
    let bestT = SPEAR_THROW_DIST;
    for (const p of this.players.values()) {
      if (p.id === shooterId || (a.tag && p.tag === a.tag)) continue;
      const t = ray(p.state.x, p.state.y + 1.0, p.state.z);
      if (t !== null && t < bestT) { bestT = t; victim = p; animalHit = null; }
    }
    for (const an of this.animals.values()) {
      const t = ray(an.x, an.y + 0.6, an.z);
      if (t !== null && t < bestT) { bestT = t; victim = null; animalHit = an.id; }
    }
    const lx = from.x + dir.x * bestT;
    const lz = from.z + dir.z * bestT;
    const ly = Math.max(groundAt(lx, lz, this.build.colliders()), 0.35);
    let outcome: DamageOutcome | null = null;
    if (victim) outcome = this.pvpDamage(a, victim, SPEAR_THROW_DMG, now);
    else if (animalHit !== null) {
      const r = this.damageAnimal(animalHit, SPEAR_THROW_DMG, now);
      if (r) outcome = { victimId: `animal:${animalHit}`, victimName: r.name, hp: 0, died: r.died, bag: r.bag, respawn: null };
    }
    // копьё воткнулось — лежит мешком
    const bag: LootBag = { id: ++this.bagSeq, x: lx, y: ly, z: lz, inv: { spear: 1 } };
    this.bags.set(bag.id, { ...bag, expiresAt: now + BAG_TTL_MS });
    return { outcome, from, to: { x: lx, y: ly + 1, z: lz }, bag };
  }

  /** Рыбалка: копьём у воды. Иногда клюёт. */
  fish(playerId: string, now: number): { inv: Inventory } | 'miss' | null {
    const p = this.players.get(playerId);
    if (!p || p.tool !== 'spear') return null;
    if (now - p.lastFishAt < FISH_COOLDOWN_MS) return null;
    if (terrainH(p.state.x, p.state.z) > WATER_LEVEL + 0.35) return null;
    p.lastFishAt = now;
    if (Math.random() > FISH_CHANCE) return 'miss';
    p.inv = invAdd(p.inv, 'meat', 1);
    return { inv: p.inv };
  }

  /** Крафт по рецепту. */
  craft(playerId: string, recipeId: unknown): { inv: Inventory; label: string } | null {
    const p = this.players.get(playerId);
    if (!p || typeof recipeId !== 'string') return null;
    const r = RECIPES[recipeId];
    if (!r) return null;
    if (r.bench && !this.build.benchNear(p.state.x, p.state.z)) return null;
    if (!hasCost(p.inv, r.cost)) return null;
    p.inv = invAdd(applyCost(p.inv, r.cost), r.out, r.n);
    this.addXp(p, XP_CRAFT);
    return { inv: p.inv, label: r.label };
  }

  /** Надеть/снять одежду (переключатель). */
  equip(playerId: string, item: unknown): string[] | null {
    const p = this.players.get(playerId);
    if (!p || typeof item !== 'string') return null;
    const slot = GEAR_SLOT_OF[item as keyof typeof GEAR_SLOT_OF];
    if (!slot) return null;
    if (p.gear[slot] === item) {
      delete p.gear[slot]; // снять
    } else {
      if (invGet(p.inv, item as Parameters<typeof invGet>[1]) <= 0) return null;
      p.gear[slot] = item;
    }
    return Object.values(p.gear) as string[];
  }

  /** Выбросить предметы мешком под ноги (поделиться с другом). */
  drop(playerId: string, item: unknown, n: unknown, now: number): { inv: Inventory; bag: LootBag } | null {
    const p = this.players.get(playerId);
    if (!p || typeof item !== 'string' || typeof n !== 'number') return null;
    const count = Math.min(Math.max(1, Math.floor(n)), invGet(p.inv, item as keyof typeof p.inv));
    if (count <= 0) return null;
    p.inv = invAdd(p.inv, item as keyof typeof p.inv, -count);
    const bag: LootBag = {
      id: ++this.bagSeq,
      x: p.state.x + Math.sin(p.state.yaw) * -1.2,
      y: p.state.y,
      z: p.state.z + Math.cos(p.state.yaw) * -1.2,
      inv: { [item]: count },
    };
    this.bags.set(bag.id, { ...bag, expiresAt: now + BAG_TTL_MS });
    return { inv: p.inv, bag };
  }

  /** Смена инструмента в руках (нужно владеть предметом). */
  setTool(playerId: string, tool: unknown): boolean {
    const p = this.players.get(playerId);
    if (!p || !isToolId(tool)) return false;
    if (tool !== 'axe' && invGet(p.inv, tool) <= 0) return false;
    p.tool = tool;
    return true;
  }

  /** Съесть ягоды. */
  eat(playerId: string, now: number): { inv: Inventory; vitals: Vitals } | null {
    const p = this.players.get(playerId);
    if (!p) return null;
    if (now - p.lastConsumeAt < 700) return null;
    const menu: Array<[ 'cookedmeat' | 'berries' | 'meat', number ]> = [
      ['cookedmeat', EAT_COOKED_GAIN], ['berries', EAT_BERRIES_GAIN], ['meat', EAT_MEAT_GAIN],
    ];
    const dish = menu.find(([item]) => invGet(p.inv, item) > 0);
    if (!dish) return null;
    p.lastConsumeAt = now;
    p.inv = invAdd(p.inv, dish[0], -1);
    p.vitals = { ...p.vitals, hunger: Math.min(100, p.vitals.hunger + dish[1]) };
    return { inv: p.inv, vitals: p.vitals };
  }

  /** Пожарить мясо: нужен горящий костёр рядом. */
  cook(playerId: string, now: number): { inv: Inventory } | null {
    const p = this.players.get(playerId);
    if (!p || invGet(p.inv, 'meat') <= 0) return null;
    if (now - p.lastConsumeAt < COOK_COOLDOWN_MS) return null;
    const nearFire = this.build.firePositions().some((f) =>
      Math.hypot(f.x - p.state.x, f.z - p.state.z) <= COOK_RADIUS);
    if (!nearFire) return null;
    p.lastConsumeAt = now;
    const n = invGet(p.inv, 'meat');
    p.inv = invAdd(invAdd(p.inv, 'meat', -n), 'cookedmeat', n);
    return { inv: p.inv };
  }

  /** Попить: нужно стоять у воды. */
  drink(playerId: string, now: number): Vitals | null {
    const p = this.players.get(playerId);
    if (!p) return null;
    if (now - p.lastConsumeAt < 700) return null;
    if (terrainH(p.state.x, p.state.z) > WATER_LEVEL + 0.35) return null;
    p.lastConsumeAt = now;
    p.vitals = { ...p.vitals, thirst: Math.min(100, p.vitals.thirst + DRINK_GAIN) };
    return p.vitals;
  }

  /**
   * Виталы: раз в секунду. Голод/жажда тают; холод растёт ночью и на севере,
   * костёр и день отогревают. На нулях — урон, возможна смерть от среды.
   */
  private vitalsAccum = 0;
  tickVitals(realDt: number, now: number):
    Array<{ id: string; vitals: Vitals; damage: number; death: DamageOutcome | null; cause: string }> {
    this.vitalsAccum += realDt;
    if (this.vitalsAccum < 1) return [];
    const step = Math.min(this.vitalsAccum, 3);
    this.vitalsAccum = 0;

    const night = nightK(now) > 0.5;
    const fires = this.build.firePositions();
    const out: Array<{ id: string; vitals: Vitals; damage: number; death: DamageOutcome | null; cause: string }> = [];

    for (const p of this.players.values()) {
      const v = p.vitals;
      const dm = drainMul(p.progress.skills);
      const hunger = Math.max(0, v.hunger - HUNGER_PER_SEC * step * dm);
      const thirst = Math.max(0, v.thirst - THIRST_PER_SEC * step * dm);

      const nearFire = fires.some((f) =>
        Math.hypot(f.x - p.state.x, f.z - p.state.z) <= FIRE_WARM_RADIUS);
      const warmth = 1 - GEAR_WARMTH * Object.keys(p.gear).length;
      let coldGain = 0;
      if (p.state.z < NORTH_Z) coldGain += COLD_GAIN_NORTH * warmth;
      if (night) coldGain += COLD_GAIN_NIGHT * warmth;
      if (nearFire) coldGain = -COLD_DECAY * 1.6;
      else if (coldGain === 0) coldGain = -COLD_DECAY;
      const coldGainAdj = coldGain > 0 ? coldGain * coldMul(p.progress.skills) : coldGain;
      const cold = Math.min(100, Math.max(0, v.cold + coldGainAdj * step));

      let damage = 0;
      let cause = '';
      for (const m of MONUMENTS) {
        if (m.rad && Math.hypot(p.state.x - m.x, p.state.z - m.z) < m.r) {
          const gearN = Object.keys(p.gear).length;
          damage += RADIATION_DPS * step * (1 - 0.15 * gearN);
          cause = 'радиация';
        }
      }
      if (hunger <= 0) { damage += STARVE_DPS * step; cause = 'голод'; }
      if (thirst <= 0) { damage += STARVE_DPS * step; cause = 'жажда'; }
      if (cold >= COLD_DAMAGE_AT) { damage += COLD_DPS * step; cause = 'холод'; }

      const changed = Math.abs(hunger - v.hunger) > 0.01 || Math.abs(thirst - v.thirst) > 0.01 || Math.abs(cold - v.cold) > 0.01;
      p.vitals = { hunger, thirst, cold };
      let death: DamageOutcome | null = null;
      if (damage > 0) {
        const res = this.applyDamage(p, damage, now);
        if (res.died) death = res;
      }
      if (changed || damage > 0 || p.vitalsDirty) {
        p.vitalsDirty = false;
        out.push({ id: p.id, vitals: p.vitals, damage, death, cause });
      }
    }
    return out;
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
    for (const [item, n] of Object.entries(bag.inv)) {
      p.inv = invAdd(p.inv, item as keyof typeof bag.inv, n ?? 0);
    }
    this.bags.delete(bagId);
    return { inv: p.inv, bagId };
  }

  /** Гниение: постройки вне зоны любого Опорного пункта теряют hp. */
  tickDecay(): { gone: number[]; changed: Structure[] } {
    const gone: number[] = [];
    const changed: Structure[] = [];
    for (const st of Array.from(this.build.all.values())) {
      const c = structureCenter(st.kind, st.gx, st.gz, st.et);
      if (this.build.claimOwner(c.x, c.z) !== null) continue; // под защитой ТС
      st.hp -= DECAY_HP_PER_TICK;
      if (st.hp <= 0) {
        this.build.remove(st.id);
        gone.push(st.id);
      } else {
        changed.push(st);
      }
    }
    return { gone, changed };
  }

  private crateState: Array<{ bagId: number | null; nextAt: number }> =
    CRATE_SPOTS.map(() => ({ bagId: null, nextAt: 0 }));

  /** Ролл содержимого лут-ящика. rich (реактор) — два предмета. */
  private rollLoot(rich: boolean): Inventory {
    const table: Array<[Inventory, number]> = [
      [{ wood: 80 }, 18], [{ stone: 60 }, 18], [{ arrow: 5 }, 14], [{ bullet: 5 }, 12],
      [{ cookedmeat: 3 }, 10], [{ hide: 3 }, 8], [{ berries: 10 }, 6],
      [{ bomb: 1 }, 5], [{ jacket: 1 }, 4], [{ revolver: 1 }, 3], [{ bow: 1 }, 2],
    ];
    const roll = (): Inventory => {
      const total = table.reduce((a, [, w]) => a + w, 0);
      let r = Math.random() * total;
      for (const [inv2, w] of table) {
        r -= w;
        if (r <= 0) return inv2;
      }
      return { wood: 50 };
    };
    let loot = roll();
    if (rich) {
      for (const [it, n] of Object.entries(roll())) {
        loot = invAdd(loot, it as keyof typeof loot, n ?? 0);
      }
    }
    return loot;
  }

  /** Спавн лут-мешков на монументах. Возвращает новые мешки для broadcast. */
  tickCrates(now: number): LootBag[] {
    const out: LootBag[] = [];
    for (let i = 0; i < CRATE_SPOTS.length; i++) {
      const st = this.crateState[i];
      if (st.bagId !== null && this.bags.has(st.bagId)) continue; // ящик ещё лежит
      if (st.bagId !== null) { st.bagId = null; st.nextAt = now + CRATE_RESPAWN_MS; }
      if (st.nextAt === 0) st.nextAt = now + 5000; // первый спавн вскоре после старта
      if (now < st.nextAt) continue;
      const spot = CRATE_SPOTS[i];
      const bag: LootBag = {
        id: ++this.bagSeq,
        x: spot.x, y: Math.max(terrainH(spot.x, spot.z), 0.35), z: spot.z,
        inv: this.rollLoot(spot.rich),
      };
      this.bags.set(bag.id, { ...bag, expiresAt: now + CRATE_RESPAWN_MS * 2 });
      st.bagId = bag.id;
      out.push(bag);
    }
    return out;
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

  /** Сундук: положить/взять весь стак (только владелец, рядом). */
  chestAccess(playerId: string, id: unknown): { chest: Structure } | null {
    const p = this.players.get(playerId);
    if (!p || typeof id !== 'number') return null;
    const st = this.build.all.get(id);
    if (!st || st.kind !== 'chest') return null;
    if ((st.ownerTag ?? '') !== p.tag) return null;
    if (Math.hypot(st.gx * 2 - p.state.x, st.gz * 2 - p.state.z) > 3.5) return null;
    return { chest: st };
  }

  chestPut(playerId: string, id: unknown, item: unknown): { inv: Inventory; chest: Inventory; chestId: number } | null {
    const acc = this.chestAccess(playerId, id);
    if (!acc || typeof item !== 'string') return null;
    const p = this.players.get(playerId)!;
    const n = invGet(p.inv, item as keyof Inventory);
    if (n <= 0) return null;
    const store = this.chestStorage.get(acc.chest.id) ?? {};
    p.inv = invAdd(p.inv, item as keyof Inventory, -n);
    const updated = invAdd(store, item as keyof Inventory, n);
    this.chestStorage.set(acc.chest.id, updated);
    return { inv: p.inv, chest: updated, chestId: acc.chest.id };
  }

  chestTake(playerId: string, id: unknown, item: unknown): { inv: Inventory; chest: Inventory; chestId: number } | null {
    const acc = this.chestAccess(playerId, id);
    if (!acc || typeof item !== 'string') return null;
    const p = this.players.get(playerId)!;
    const store = this.chestStorage.get(acc.chest.id) ?? {};
    const n = invGet(store, item as keyof Inventory);
    if (n <= 0) return null;
    const updated = invAdd(store, item as keyof Inventory, -n);
    this.chestStorage.set(acc.chest.id, updated);
    p.inv = invAdd(p.inv, item as keyof Inventory, n);
    return { inv: p.inv, chest: updated, chestId: acc.chest.id };
  }

  /** Дверь: открыть/закрыть может только владелец. */
  use(playerId: string, id: unknown): { id: number; open: boolean } | null {
    const p = this.players.get(playerId);
    if (!p || typeof id !== 'number') return null;
    const st = this.build.all.get(id);
    if (!st || st.kind !== 'door') return null;
    if ((st.ownerTag ?? '') !== p.tag) return null;
    const c = structureCenter(st.kind, st.gx, st.gz, st.et);
    if (Math.hypot(c.x - p.state.x, c.z - p.state.z) > 3) return null;
    const willClose = !!st.open;
    // не захлопнуть дверь, если в проёме стоит чужой (иначе втолкнёт за дверь)
    if (willClose) {
      for (const other of this.players.values()) {
        if (other.id === playerId || other.tag === p.tag) continue;
        if (Math.hypot(other.state.x - c.x, other.state.z - c.z) < 0.8
          && Math.abs(other.state.y - st.y) < 2.5) return null;
      }
    }
    this.build.setOpen(id, !st.open);
    return { id, open: !!st.open };
  }

  /** Удар по постройке: рейд. Урон зависит от инструмента. */
  smash(playerId: string, id: unknown, now: number):
    { id: number; hp: number; max: number; gone: boolean; repaired?: boolean; inv?: Inventory } | null {
    const p = this.players.get(playerId);
    if (!p || typeof id !== 'number') return null;
    if (now - p.lastMeleeAt < MELEE_COOLDOWN_MS) return null;
    const st = this.build.all.get(id);
    if (!st) return null;
    const c = structureCenter(st.kind, st.gx, st.gz, st.et);
    if (Math.hypot(c.x - p.state.x, c.z - p.state.z) > 3.6) return null;
    p.lastMeleeAt = now;
    const max = structMaxHp(st.kind);
    // своя постройка + топор = РЕМОНТ (5 дерева → +25 прочности)
    if (st.ownerTag === p.tag && p.tool === 'axe' && st.hp < max) {
      if (invGet(p.inv, 'wood') < 5) return { id, hp: st.hp, max, gone: false };
      p.inv = invAdd(p.inv, 'wood', -5);
      st.hp = Math.min(max, st.hp + 25);
      return { id, hp: st.hp, max, gone: false, repaired: true, inv: p.inv };
    }
    const dmg = p.tool === 'axe' ? 8 : p.tool === 'spear' ? 4 : 2;
    st.hp = Math.max(0, st.hp - dmg);
    const gone = st.hp <= 0;
    if (gone) this.build.remove(id);
    return { id, hp: st.hp, max, gone };
  }

  private spawnAnimal(kind: AnimalKind): void {
    for (let i = 0; i < 40; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 40 + Math.random() * (ISLAND_RADIUS - 70);
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (kind === 'wolf' && z > 60) continue; // волки — центр и север
      if (kind === 'bear' && z > -120) continue; // медведи — только снега
      const y = terrainH(x, z);
      if (y < 1.2) continue;
      this.animals.set(++this.animalSeq, {
        id: this.animalSeq, kind, x, y, z, yaw: a,
        hp: kind === 'deer' ? DEER_HP : kind === 'bear' ? BEAR_HP : WOLF_HP,
        dirX: 0, dirZ: 0, wanderT: 0, lastBiteAt: 0,
      });
      return;
    }
  }

  /** AI животных: олени пасутся и бегут, волки охотятся. */
  tickAnimals(dt: number, now: number): Array<{ victimId: string; outcome: DamageOutcome }> {
    if (!this.animalsSpawned) {
      this.animalsSpawned = true;
      const m = this.config.animalMul;
      for (let i = 0; i < Math.round(14 * m); i++) this.spawnAnimal('deer');
      for (let i = 0; i < Math.round(9 * m); i++) this.spawnAnimal('wolf');
      for (let i = 0; i < Math.round(3 * m); i++) this.spawnAnimal('bear');
    }
    const bites: Array<{ victimId: string; outcome: DamageOutcome }> = [];
    const colliders = this.build.colliders();
    for (const a of this.animals.values()) {
      let nearest: GamePlayer | null = null;
      let nd = 1e9;
      for (const p of this.players.values()) {
        const d = Math.hypot(p.state.x - a.x, p.state.z - a.z);
        if (d < nd) { nd = d; nearest = p; }
      }
      let speed = a.kind === 'deer' ? 1.3 : a.kind === 'bear' ? 0.9 : 1.1;
      if (a.kind === 'deer' && nearest && nd < DEER_FLEE_DIST) {
        const inv = 1 / Math.max(nd, 0.01);
        a.dirX = (a.x - nearest.state.x) * inv;
        a.dirZ = (a.z - nearest.state.z) * inv;
        speed = 6.5;
      } else if (a.kind === 'bear' && nearest && nd < BEAR_AGGRO) {
        const inv2 = 1 / Math.max(nd, 0.01);
        a.dirX = (nearest.state.x - a.x) * inv2;
        a.dirZ = (nearest.state.z - a.z) * inv2;
        speed = 5.2;
        if (nd < WOLF_BITE_RANGE + 0.5 && now - a.lastBiteAt > 1700) {
          a.lastBiteAt = now;
          bites.push({ victimId: nearest.id, outcome: this.applyDamage(nearest, BEAR_DMG, now) });
        }
      } else if (a.kind === 'wolf' && nearest && nd < WOLF_AGGRO_DIST) {
        const inv = 1 / Math.max(nd, 0.01);
        a.dirX = (nearest.state.x - a.x) * inv;
        a.dirZ = (nearest.state.z - a.z) * inv;
        speed = 5.8;
        if (nd < WOLF_BITE_RANGE && now - a.lastBiteAt > WOLF_BITE_COOLDOWN_MS) {
          a.lastBiteAt = now;
          bites.push({ victimId: nearest.id, outcome: this.applyDamage(nearest, WOLF_BITE_DMG, now) });
        }
      } else {
        a.wanderT -= dt;
        if (a.wanderT <= 0) {
          const ang = Math.random() * Math.PI * 2;
          a.dirX = Math.cos(ang);
          a.dirZ = Math.sin(ang);
          a.wanderT = 2 + Math.random() * 5;
        }
      }
      let nx = a.x + a.dirX * speed * dt;
      let nz = a.z + a.dirZ * speed * dt;
      const rr = Math.hypot(nx, nz);
      if (rr > ISLAND_RADIUS - 15) { a.dirX = -nx / rr; a.dirZ = -nz / rr; nx = a.x; nz = a.z; }
      a.x = nx; a.z = nz;
      a.y = groundAt(nx, nz, colliders);
      if (Math.abs(a.dirX) + Math.abs(a.dirZ) > 0.01) a.yaw = Math.atan2(-a.dirX, -a.dirZ);
    }
    return bites;
  }

  tickAnimalRespawns(now: number): void {
    const due = this.animalRespawns.filter((r) => r.at <= now);
    this.animalRespawns = this.animalRespawns.filter((r) => r.at > now);
    for (const r of due) this.spawnAnimal(r.kind);
  }

  snapshotAnimals(): NetAnimal[] {
    return Array.from(this.animals.values()).map((a) => ({
      id: a.id, kind: a.kind,
      x: Math.round(a.x * 100) / 100, y: Math.round(a.y * 100) / 100, z: Math.round(a.z * 100) / 100,
      yaw: Math.round(a.yaw * 100) / 100,
    }));
  }

  /** Урон животному; смерть — мясо мешком и таймер возрождения. */
  damageAnimal(id: number, dmg: number, now: number):
    { name: string; died: boolean; bag: LootBag | null } | null {
    const a = this.animals.get(id);
    if (!a) return null;
    a.hp -= dmg;
    const name = a.kind === 'deer' ? 'Олень' : a.kind === 'bear' ? 'МЕДВЕДЬ' : 'Волк';
    if (a.hp > 0) return { name, died: false, bag: null };
    const bag: LootBag = {
      id: ++this.bagSeq, x: a.x, y: a.y, z: a.z,
      inv: {
        meat: a.kind === 'deer' ? DEER_MEAT : a.kind === 'bear' ? BEAR_MEAT : WOLF_MEAT,
        hide: a.kind === 'deer' ? DEER_HIDE : a.kind === 'bear' ? BEAR_HIDE : WOLF_HIDE,
      },
    };
    this.bags.set(bag.id, { ...bag, expiresAt: now + BAG_TTL_MS });
    this.animals.delete(id);
    this.animalRespawns.push({ kind: a.kind, at: now + ANIMAL_RESPAWN_MS });
    return { name, died: true, bag };
  }

  /** Ближайшее животное в конусе удара. */
  animalInMelee(attackerId: string): number | null {
    const a = this.players.get(attackerId);
    if (!a) return null;
    const stats = TOOLS[a.tool];
    const fx = -Math.sin(a.state.yaw), fz = -Math.cos(a.state.yaw);
    let best: number | null = null, bd = stats.range + 0.4;
    for (const an of this.animals.values()) {
      const dx = an.x - a.state.x, dz = an.z - a.state.z;
      const dist = Math.hypot(dx, dz);
      if (dist > stats.range + 0.4 || dist < 0.01) continue;
      const dot = (dx / dist) * fx + (dz / dist) * fz;
      if (dot < MELEE_ARC_DOT) continue;
      if (dist < bd) { bd = dist; best = an.id; }
    }
    return best;
  }

  /** Заложить бомбу на постройку. */
  plantBomb(playerId: string, structId: unknown, now: number):
    { at: number; inv: Inventory; x: number; y: number; z: number } | null {
    const p = this.players.get(playerId);
    if (!p || typeof structId !== 'number') return null;
    if (invGet(p.inv, 'bomb') <= 0) return null;
    const st = this.build.all.get(structId);
    if (!st) return null;
    const c = structureCenter(st.kind, st.gx, st.gz, st.et);
    if (Math.hypot(c.x - p.state.x, c.z - p.state.z) > BOMB_PLANT_RANGE + 1) return null;
    p.inv = invAdd(p.inv, 'bomb', -1);
    const at = now + BOMB_FUSE_MS;
    this.bombs.push({ structId, at, x: c.x, y: st.y + 1, z: c.z });
    return { at, inv: p.inv, x: c.x, y: st.y + 1, z: c.z };
  }

  /** Сработавшие бомбы: урон цели и соседям. */
  tickBombs(now: number):
    Array<{ x: number; y: number; z: number; gone: number[]; hurt: Array<{ id: number; hp: number; max: number }> }> {
    const due = this.bombs.filter((b) => b.at <= now);
    if (due.length === 0) return [];
    this.bombs = this.bombs.filter((b) => b.at > now);
    const out = [];
    for (const b of due) {
      const gone: number[] = [];
      const hurt: Array<{ id: number; hp: number; max: number }> = [];
      const hitOne = (st: Structure, dmg: number) => {
        st.hp = Math.max(0, st.hp - dmg);
        if (st.hp <= 0) { this.build.remove(st.id); gone.push(st.id); }
        else hurt.push({ id: st.id, hp: st.hp, max: structMaxHp(st.kind) });
      };
      const target = this.build.all.get(b.structId);
      if (target) hitOne(target, BOMB_DAMAGE);
      for (const st of Array.from(this.build.all.values())) {
        if (st.id === b.structId) continue;
        const c = structureCenter(st.kind, st.gx, st.gz, st.et);
        if (Math.hypot(c.x - b.x, c.z - b.z) <= BOMB_SPLASH_RADIUS) hitOne(st, BOMB_SPLASH_DAMAGE);
      }
      out.push({ x: b.x, y: b.y, z: b.z, gone, hurt });
    }
    return out;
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
    const nowMs = Date.now();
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
        prot: p.protUntil > nowMs,
        g: (p.gear.head ? 'h' : '') + (p.gear.body ? 'j' : '') + (p.gear.legs ? 'p' : '') + (p.gear.feet ? 'b' : ''),
      });
    }
    return out;
  }
}

const round3 = (v: number) => Math.round(v * 1000) / 1000;
