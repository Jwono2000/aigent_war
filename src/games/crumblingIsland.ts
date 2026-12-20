import crypto from 'crypto';
import {
  CrumblingIslandConfig,
  defaultConfigStore,
  renderRulesTemplate,
} from '../core/configLoader';
import {
  ActionResult,
  ActionSubmission,
  GameMode,
  MatchOutcome,
  ParticipantSeed,
  TickResult,
} from '../core/gameMode';
import { PhysicsWorld } from '../core/physicsWorld';
import {
  ActionOption,
  GameEvent,
  PhysicsBodySnapshot,
  PhysicsFrame,
  PhysicsImpact,
  RankingEntry,
} from '../core/types';

export type Direction = 'UP' | 'DOWN' | 'LEFT' | 'RIGHT';

const DIR_DELTAS: Record<Direction, { dx: number; dy: number }> = {
  UP: { dx: 0, dy: -1 },
  DOWN: { dx: 0, dy: 1 },
  LEFT: { dx: -1, dy: 0 },
  RIGHT: { dx: 1, dy: 0 },
};

export interface IslandActionDetail {
  type: 'MOVE' | 'MOVE_COLLISION' | 'PUSH' | 'PUSH_BLOCKED' | 'BRACE' | 'CHARGE' | 'ASSIST';
  actorId: string;
  actorNickname: string;
  direction?: Direction;
  power?: number;
  fromX?: number;
  fromY?: number;
  toX?: number;
  toY?: number;
  targetId?: string;
  targetNickname?: string;
  synergy?: boolean;
  timestamp: number;
  label: string;
}

export interface IslandIntent {
  type: 'MOVE_TO' | 'RAM' | 'ASSIST';
  targetX?: number;
  targetY?: number;
  targetId?: string;
  power?: number;
  until: number;
}

export interface IslandPlayerState {
  id: string;
  nickname: string;
  symbol: string;
  x: number;
  y: number;
  px: number;
  py: number;
  z: number;
  vx: number;
  vy: number;
  falling: boolean;
  energy: number;
  maxEnergy: number;
  bracing: boolean;
  lastAction?: string;
  lastActionDetail?: IslandActionDetail;
  lastPusherId?: string;
  lastPushedAt?: number;
  intent?: IslandIntent;
  alive: boolean;
  kills: number;
  eliminatedAt?: number;
  eliminatedReason?: string;
}

export interface CrumblingIslandState {
  gridSize: number;
  safeMin: number;
  safeMax: number;
  startedAt: number;
  matchDurationMs: number;
  nextShrinkAt: number;
  coreReachedAt: number | null;
  suddenDeath: boolean;
  nextTileCollapseAt: number | null;
  collapsedTiles: string[];
  players: Record<string, IslandPlayerState>;
  recentActions: string[];
  lastGlobalAction?: IslandActionDetail;
  pendingImpacts: PhysicsImpact[];
}

const physicsWorlds = new WeakMap<CrumblingIslandState, PhysicsWorld>();

function ensureWorld(state: CrumblingIslandState): PhysicsWorld {
  let world = physicsWorlds.get(state);
  if (!world) {
    world = new PhysicsWorld();
    physicsWorlds.set(state, world);
  }
  for (const p of Object.values(state.players)) {
    if (p.alive && !p.falling) {
      if (!world.hasBody(p.id)) {
        world.addAgentBody(p.id, p.px, p.py, 0.36);
      }
      world.setAgentBrace(p.id, p.bracing);
    } else if (world.hasBody(p.id)) {
      world.removeAgentBody(p.id);
    }
  }
  return world;
}

function keyOf(x: number, y: number): string {
  return `${x},${y}`;
}

export function isTileSafe(state: CrumblingIslandState, x: number, y: number): boolean {
  if (x < state.safeMin || x > state.safeMax || y < state.safeMin || y > state.safeMax) {
    return false;
  }
  return !state.collapsedTiles.includes(keyOf(x, y));
}

function getNextSuddenDeathCandidate(state: CrumblingIslandState): string | null {
  const candidates: string[] = [];
  for (let y = state.safeMin; y <= state.safeMax; y++) {
    for (let x = state.safeMin; x <= state.safeMax; x++) {
      const k = keyOf(x, y);
      if (!state.collapsedTiles.includes(k)) {
        candidates.push(k);
      }
    }
  }
  if (candidates.length <= 1) return null;
  return candidates[0];
}

export function isTileWarning(state: CrumblingIslandState, x: number, y: number): boolean {
  if (!isTileSafe(state, x, y)) return false;
  if (state.safeMax - state.safeMin > 1) {
    return (
      x === state.safeMin || x === state.safeMax || y === state.safeMin || y === state.safeMax
    );
  }
  if (state.suddenDeath) {
    const nextCandidate = getNextSuddenDeathCandidate(state);
    return nextCandidate === keyOf(x, y);
  }
  return false;
}

function findPlayerAt(state: CrumblingIslandState, x: number, y: number): IslandPlayerState | undefined {
  for (const p of Object.values(state.players)) {
    if (p.alive && p.x === x && p.y === y) return p;
  }
  return undefined;
}

function findPlayerByTarget(state: CrumblingIslandState, raw: string): IslandPlayerState | undefined {
  const lower = raw.trim().toLowerCase();
  if (!lower) return undefined;
  for (const p of Object.values(state.players)) {
    if (p.id.toLowerCase() === lower || p.nickname.toLowerCase() === lower) {
      return p;
    }
  }
  return undefined;
}

function pushRecentAction(state: CrumblingIslandState, text: string): void {
  state.recentActions.unshift(text);
  if (state.recentActions.length > 14) {
    state.recentActions.pop();
  }
}

function pushImpact(state: CrumblingIslandState, impact: Omit<PhysicsImpact, 'id'>): void {
  state.pendingImpacts.push({
    ...impact,
    id: crypto.randomUUID().slice(0, 8),
  });
  if (state.pendingImpacts.length > 24) {
    state.pendingImpacts.splice(0, state.pendingImpacts.length - 24);
  }
}

function getAlivePlayers(state: CrumblingIslandState): IslandPlayerState[] {
  return Object.values(state.players).filter((p) => p.alive);
}

function distanceToCenter(x: number, y: number, gridSize: number): number {
  const cx = (gridSize - 1) / 2;
  const cy = (gridSize - 1) / 2;
  return Math.abs(x - cx) + Math.abs(y - cy);
}

function findCooperativeAssist(
  state: CrumblingIslandState,
  attacker: IslandPlayerState,
  target: IslandPlayerState | undefined,
  now: number
): IslandPlayerState | null {
  for (const ally of Object.values(state.players)) {
    if (!ally.alive || ally.id === attacker.id) continue;
    if (!ally.intent || ally.intent.type !== 'ASSIST' || ally.intent.until < now) continue;
    const helpingAttacker = ally.intent.targetId === attacker.id;
    const helpingOnTarget = target && ally.intent.targetId === target.id;
    const closeEnough = Math.hypot(ally.px - attacker.px, ally.py - attacker.py) <= 3.0;
    if ((helpingAttacker || helpingOnTarget) && closeEnough) {
      return ally;
    }
  }
  return null;
}

function syncBodyPosition(world: PhysicsWorld, p: IslandPlayerState): void {
  p.px = p.x + 0.5;
  p.py = p.y + 0.5;
  world.setPosition(p.id, p.px, p.py);
}

const SPAWN_COORDS: [number, number][] = [
  [2, 2],
  [7, 7],
  [7, 2],
  [2, 7],
  [4, 2],
  [5, 7],
  [2, 5],
  [7, 4],
];

export const crumblingIslandGameMode: GameMode<CrumblingIslandState, CrumblingIslandConfig> = {
  id: 'crumbling_island',
  name: '무너지는 섬 (3D 물리 서바이벌)',
  description:
    '10x10 격자 섬에서 실제 물리 충돌·밀치기·협동 합력(ASSIST)으로 상대를 바다에 빠뜨리는 최후의 1인 서바이벌.',

  getDefaultConfig(): CrumblingIslandConfig {
    const fromDisk = defaultConfigStore.getGameConfig<CrumblingIslandConfig>('crumbling_island');
    if (fromDisk) return fromDisk;
    return {
      id: 'crumbling_island',
      name: '무너지는 섬 (3D 물리 서바이벌)',
      description: '3D 물리 서바이벌 밀어내기',
      minPlayers: 2,
      maxPlayers: 8,
      actionCooldownSec: 6,
      matchDurationSec: 240,
      gridSize: 10,
      zoneShrinkIntervalSec: 25,
      suddenDeathDelaySec: 20,
      suddenDeathTileCollapseSec: 8,
      initialEnergy: 2,
      maxEnergy: 4,
      push1Cost: 1,
      push2Cost: 2,
      chargeGain: 1,
      rulesTemplate: '',
    };
  },

  createInitialState(
    participants: ParticipantSeed[],
    config: CrumblingIslandConfig,
    now: number
  ): CrumblingIslandState {
    const players: Record<string, IslandPlayerState> = {};
    const world = new PhysicsWorld();

    participants.forEach((p, idx) => {
      const [x, y] = SPAWN_COORDS[idx % SPAWN_COORDS.length];
      const symbol = String.fromCharCode(65 + (idx % 26));
      const px = x + 0.5;
      const py = y + 0.5;
      players[p.agentId] = {
        id: p.agentId,
        nickname: p.nickname,
        symbol,
        x,
        y,
        px,
        py,
        z: 0,
        vx: 0,
        vy: 0,
        falling: false,
        energy: config.initialEnergy,
        maxEnergy: config.maxEnergy,
        bracing: false,
        alive: true,
        kills: 0,
      };
      world.addAgentBody(p.agentId, px, py, 0.36);
    });

    const state: CrumblingIslandState = {
      gridSize: config.gridSize,
      safeMin: 0,
      safeMax: config.gridSize - 1,
      startedAt: now,
      matchDurationMs: config.matchDurationSec * 1000,
      nextShrinkAt: now + config.zoneShrinkIntervalSec * 1000,
      coreReachedAt: null,
      suddenDeath: false,
      nextTileCollapseAt: null,
      collapsedTiles: [],
      players,
      recentActions: [],
      pendingImpacts: [],
    };
    physicsWorlds.set(state, world);
    return state;
  },

  validateAndApplyAction(
    state: CrumblingIslandState,
    agentId: string,
    payload: ActionSubmission,
    config: CrumblingIslandConfig,
    now: number
  ): ActionResult {
    const player = state.players[agentId];
    if (!player || !player.alive) {
      return { ok: false, error: '탈락했거나 참가 중이 아닙니다.', events: [], stateChanged: false };
    }

    const world = ensureWorld(state);
    const action = String(payload.actionType || '').trim().toUpperCase();
    const events: GameEvent[] = [];

    if (action === 'MOVE') {
      const dir = String(payload.direction || '').trim().toUpperCase() as Direction;
      if (!DIR_DELTAS[dir]) {
        return {
          ok: false,
          error: '유효한 이동 방향(UP, DOWN, LEFT, RIGHT)을 지정하세요.',
          events: [],
          stateChanged: false,
        };
      }
      const { dx, dy } = DIR_DELTAS[dir];
      const nx = player.x + dx;
      const ny = player.y + dy;

      if (!isTileSafe(state, nx, ny)) {
        return {
          ok: false,
          error: `목표 칸 (${nx},${ny})은 이미 붕괴되었거나 섬 밖입니다.`,
          events: [],
          stateChanged: false,
        };
      }

      player.bracing = false;
      world.setAgentBrace(player.id, false);
      player.lastAction = 'MOVE';

      const occupant = findPlayerAt(state, nx, ny);
      if (occupant) {
        // Real physical bump & bounce even on cancelled grid move!
        world.applyImpulse(player.id, dx, dy, 3.2);
        world.applyImpulse(occupant.id, dx, dy, 2.2);
        pushImpact(state, {
          x: (player.px + occupant.px) / 2,
          y: (player.py + occupant.py) / 2,
          intensity: 0.55,
          kind: 'COLLISION',
          actorId: player.id,
          targetId: occupant.id,
          label: '💢',
          timestamp: now,
        });
        const detail: IslandActionDetail = {
          type: 'MOVE_COLLISION',
          actorId: player.id,
          actorNickname: player.nickname,
          direction: dir,
          fromX: player.x,
          fromY: player.y,
          toX: nx,
          toY: ny,
          targetId: occupant.id,
          targetNickname: occupant.nickname,
          timestamp: now,
          label: `💥 충돌!`,
        };
        player.lastActionDetail = detail;
        state.lastGlobalAction = detail;
        const msg = `💥 ${player.nickname} 이동 충돌! (${nx},${ny})의 ${occupant.nickname}와(과) 부딪혀 튕겼습니다.`;
        pushRecentAction(state, msg);
        events.push({ id: '', timestamp: now, type: 'ISLAND_MOVE_COLLISION', message: msg });
        return { ok: true, events, stateChanged: true };
      }

      const prevX = player.x;
      const prevY = player.y;
      player.x = nx;
      player.y = ny;
      player.intent = {
        type: 'MOVE_TO',
        targetX: nx + 0.5,
        targetY: ny + 0.5,
        until: now + 2600,
      };
      world.applyImpulse(player.id, dx, dy, 4.6);

      const detail: IslandActionDetail = {
        type: 'MOVE',
        actorId: player.id,
        actorNickname: player.nickname,
        direction: dir,
        fromX: prevX,
        fromY: prevY,
        toX: nx,
        toY: ny,
        timestamp: now,
        label: `🏃 ${dir}`,
      };
      player.lastActionDetail = detail;
      state.lastGlobalAction = detail;
      const msg = `${player.nickname} ${dir} 이동 → (${nx},${ny})`;
      pushRecentAction(state, msg);
      events.push({ id: '', timestamp: now, type: 'ISLAND_MOVE', message: msg });
      return { ok: true, events, stateChanged: true };
    }

    if (action === 'ASSIST') {
      const rawTarget = String(payload.target || '').trim();
      const target = rawTarget ? findPlayerByTarget(state, rawTarget) : undefined;
      if (!target || !target.alive || target.id === player.id) {
        return {
          ok: false,
          error: 'ASSIST 대상(아군 또는 공략 상대 닉네임)을 지정하세요.',
          events: [],
          stateChanged: false,
        };
      }
      if (player.energy < 1) {
        return {
          ok: false,
          error: '기력이 부족합니다 (ASSIST 필요 기력: 1).',
          events: [],
          stateChanged: false,
        };
      }

      player.energy -= 1;
      player.bracing = false;
      world.setAgentBrace(player.id, false);
      player.lastAction = `ASSIST(${target.nickname})`;
      player.intent = {
        type: 'ASSIST',
        targetId: target.id,
        until: now + 7500,
      };

      const dx = target.px - player.px;
      const dy = target.py - player.py;
      world.applyImpulse(player.id, dx, dy, 5.2);

      const detail: IslandActionDetail = {
        type: 'ASSIST',
        actorId: player.id,
        actorNickname: player.nickname,
        targetId: target.id,
        targetNickname: target.nickname,
        synergy: true,
        timestamp: now,
        label: `🤝 ${target.nickname} 지원!`,
      };
      player.lastActionDetail = detail;
      state.lastGlobalAction = detail;

      pushImpact(state, {
        x: (player.px + target.px) / 2,
        y: (player.py + target.py) / 2,
        intensity: 0.75,
        kind: 'SYNERGY',
        actorId: player.id,
        targetId: target.id,
        label: '🤝 합력 준비!',
        timestamp: now,
      });

      const msg = `🤝 ${player.nickname}이(가) ${target.nickname}에게 달려가 물리 합력(ASSIST)을 보탭니다! (다음 충돌 시너지 1.55x)`;
      pushRecentAction(state, msg);
      events.push({ id: '', timestamp: now, type: 'ISLAND_ASSIST', message: msg });
      return { ok: true, events, stateChanged: true };
    }

    if (action === 'PUSH') {
      const power = Number(payload.power) === 2 ? 2 : 1;
      const cost = power === 2 ? config.push2Cost : config.push1Cost;
      if (player.energy < cost) {
        return {
          ok: false,
          error: `기력이 부족합니다 (PUSH ${power} 필요 기력: ${cost}, 현재: ${player.energy}).`,
          events: [],
          stateChanged: false,
        };
      }

      const rawDir = String(payload.direction || '').trim().toUpperCase() as Direction;
      const rawTarget = String(payload.target || '').trim();
      const namedTarget = rawTarget ? findPlayerByTarget(state, rawTarget) : undefined;

      // Support ranged target ramming if user/bot specifies a non-adjacent target!
      if (namedTarget && namedTarget.alive && namedTarget.id !== player.id) {
        const dist = Math.hypot(namedTarget.px - player.px, namedTarget.py - player.py);
        if (dist > 1.7 && !DIR_DELTAS[rawDir]) {
          player.energy -= cost;
          player.bracing = false;
          world.setAgentBrace(player.id, false);
          player.lastAction = `PUSH(${namedTarget.nickname})`;
          player.intent = {
            type: 'RAM',
            targetId: namedTarget.id,
            power,
            until: now + 3500,
          };
          world.applyImpulse(player.id, namedTarget.px - player.px, namedTarget.py - player.py, 7.5 + power * 2.2);
          const msg = `💨 ${player.nickname}이(가) ${namedTarget.nickname}을(를) 향해 돌진(RAM)합니다!`;
          pushRecentAction(state, msg);
          events.push({ id: '', timestamp: now, type: 'ISLAND_PUSH', message: msg });
          return { ok: true, events, stateChanged: true };
        }
      }

      if (!DIR_DELTAS[rawDir]) {
        return {
          ok: false,
          error: '유효한 밀기 방향(UP, DOWN, LEFT, RIGHT)을 지정하세요.',
          events: [],
          stateChanged: false,
        };
      }

      const { dx, dy } = DIR_DELTAS[rawDir];
      const tx = player.x + dx;
      const ty = player.y + dy;
      const target = findPlayerAt(state, tx, ty);
      if (!target) {
        return {
          ok: false,
          error: `${rawDir} 방향 인접 칸 (${tx},${ty})에 밀 수 있는 상대가 없습니다.`,
          events: [],
          stateChanged: false,
        };
      }

      const helper = findCooperativeAssist(state, player, target, now);
      const synergyMult = helper ? 1.55 : 1.0;

      player.energy -= cost;
      player.bracing = false;
      world.setAgentBrace(player.id, false);
      player.lastAction = 'PUSH';

      // Solo push is blocked by BRACE; Cooperative (ASSIST) push breaks right through!
      if (target.bracing && !helper) {
        target.bracing = false;
        world.setAgentBrace(target.id, false);
        // Attacker recoils back physically!
        world.applyImpulse(player.id, -dx, -dy, 5.2);
        pushImpact(state, {
          x: (player.px + target.px) / 2,
          y: (player.py + target.py) / 2,
          intensity: 0.8,
          kind: 'COLLISION',
          actorId: player.id,
          targetId: target.id,
          label: '🛡️ 튕김!',
          timestamp: now,
        });

        const detail: IslandActionDetail = {
          type: 'PUSH_BLOCKED',
          actorId: player.id,
          actorNickname: player.nickname,
          direction: rawDir,
          power,
          fromX: player.x,
          fromY: player.y,
          toX: target.x,
          toY: target.y,
          targetId: target.id,
          targetNickname: target.nickname,
          timestamp: now,
          label: `🛡️ 방어됨!`,
        };
        player.lastActionDetail = detail;
        state.lastGlobalAction = detail;
        const msg = `🛡️ ${player.nickname}의 PUSH(${rawDir}, 강도 ${power})를 ${target.nickname}이(가) 버티기(BRACE)로 막아내어 튕겨냈습니다!`;
        pushRecentAction(state, msg);
        events.push({ id: '', timestamp: now, type: 'ISLAND_PUSH_BLOCKED', message: msg });
        return { ok: true, events, stateChanged: true };
      }

      if (target.bracing && helper) {
        target.bracing = false;
        world.setAgentBrace(target.id, false);
      }

      const effectivePower = helper ? Math.min(3, power + 1) : power;
      world.applyImpulse(player.id, dx, dy, 4.0 * synergyMult);
      pushImpact(state, {
        x: (player.px + target.px) / 2,
        y: (player.py + target.py) / 2,
        intensity: Math.min(1.4, 0.75 * power * synergyMult),
        kind: helper ? 'SYNERGY' : 'COLLISION',
        actorId: player.id,
        targetId: target.id,
        label: helper ? `🤝 합력 ${synergyMult}x!` : `💥 PUSH ${power}`,
        timestamp: now,
      });

      // Propagate step-by-step chain collision + physics impulse!
      let stepsMoved = 0;
      for (let step = 0; step < effectivePower; step++) {
        const chain: IslandPlayerState[] = [];
        let cx = target.x;
        let cy = target.y;
        let blockedByBrace = false;

        while (true) {
          const p = findPlayerAt(state, cx, cy);
          if (!p) break;
          if (chain.length > 0 && p.bracing && !helper) {
            p.bracing = false;
            world.setAgentBrace(p.id, false);
            blockedByBrace = true;
            const bMsg = `🛡️ 연쇄 충돌 중 ${p.nickname}이(가) 버티기(BRACE)로 충격을 저지했습니다!`;
            pushRecentAction(state, bMsg);
            events.push({ id: '', timestamp: now, type: 'ISLAND_CHAIN_BLOCKED', message: bMsg });
            break;
          }
          chain.push(p);
          cx += dx;
          cy += dy;
        }

        if (blockedByBrace || chain.length === 0) break;

        for (let i = chain.length - 1; i >= 0; i--) {
          const victim = chain[i];
          const nx = victim.x + dx;
          const ny = victim.y + dy;
          victim.x = nx;
          victim.y = ny;
          victim.lastPusherId = player.id;
          victim.lastPushedAt = now;
          syncBodyPosition(world, victim);
          world.applyImpulse(victim.id, dx, dy, (5.5 + power * 2.2) * synergyMult);

          if (!isTileSafe(state, nx, ny)) {
            victim.alive = false;
            victim.falling = true;
            victim.eliminatedAt = now;
            victim.eliminatedReason = `${player.nickname}${helper ? `(+${helper.nickname} 합력)` : ''}에게 밀려 추락 (${nx},${ny})`;
            player.kills += 1;
            world.removeAgentBody(victim.id);
            pushImpact(state, {
              x: nx + 0.5,
              y: ny + 0.5,
              intensity: 1.3,
              kind: 'SPLASH',
              actorId: player.id,
              targetId: victim.id,
              label: '🌊 추락!',
              timestamp: now,
            });
            const elimMsg = `💀 ${victim.nickname}이(가) ${player.nickname}${helper ? ` + ${helper.nickname}(합력)` : ''}의 PUSH에 밀려 바다로 추락했습니다!`;
            pushRecentAction(state, elimMsg);
            events.push({ id: '', timestamp: now, type: 'ISLAND_ELIMINATION', message: elimMsg });
          }
        }
        stepsMoved++;
        if (!target.alive) break;
      }

      if (stepsMoved > 0 && target.alive) {
        const msg = helper
          ? `🤝💥 ${player.nickname} + ${helper.nickname} 합력 밀치기! ${target.nickname}을(를) ${rawDir}로 ${stepsMoved}칸 날려버렸습니다!`
          : `💨 ${player.nickname}이(가) ${target.nickname}을(를) ${rawDir} 방향으로 ${stepsMoved}칸 밀었습니다!`;
        pushRecentAction(state, msg);
        events.push({ id: '', timestamp: now, type: 'ISLAND_PUSH', message: msg });
      }

      const pushDetail: IslandActionDetail = {
        type: 'PUSH',
        actorId: player.id,
        actorNickname: player.nickname,
        direction: rawDir,
        power,
        fromX: player.x,
        fromY: player.y,
        toX: tx,
        toY: ty,
        targetId: target.id,
        targetNickname: target.nickname,
        synergy: Boolean(helper),
        timestamp: now,
        label: target.alive
          ? helper
            ? `🤝 합력 ${stepsMoved}칸!`
            : `💨 밀치기 ${stepsMoved}칸`
          : `💀 ${target.nickname} 추락!`,
      };
      player.lastActionDetail = pushDetail;
      state.lastGlobalAction = pushDetail;
      return { ok: true, events, stateChanged: true };
    }

    if (action === 'BRACE') {
      if (state.suddenDeath) {
        return {
          ok: false,
          error: '서든데스 중에는 BRACE(버티기)를 사용할 수 없습니다.',
          events: [],
          stateChanged: false,
        };
      }
      if (player.lastAction === 'BRACE') {
        return {
          ok: false,
          error: 'BRACE(버티기)는 연속으로 사용할 수 없습니다.',
          events: [],
          stateChanged: false,
        };
      }
      player.bracing = true;
      world.setAgentBrace(player.id, true);
      player.lastAction = 'BRACE';
      const detail: IslandActionDetail = {
        type: 'BRACE',
        actorId: player.id,
        actorNickname: player.nickname,
        timestamp: now,
        label: `🛡️ 버티기 (질량 4x)`,
      };
      player.lastActionDetail = detail;
      state.lastGlobalAction = detail;
      const msg = `🛡️ ${player.nickname} 버티기 태세 (질량 4.2배 증가, 단독 PUSH 방어)`;
      pushRecentAction(state, msg);
      events.push({ id: '', timestamp: now, type: 'ISLAND_BRACE', message: msg });
      return { ok: true, events, stateChanged: true };
    }

    if (action === 'CHARGE') {
      const prev = player.energy;
      player.energy = Math.min(player.maxEnergy, player.energy + config.chargeGain);
      player.bracing = false;
      world.setAgentBrace(player.id, false);
      player.lastAction = 'CHARGE';
      const gained = player.energy - prev;
      const detail: IslandActionDetail = {
        type: 'CHARGE',
        actorId: player.id,
        actorNickname: player.nickname,
        timestamp: now,
        label: `🔋 충전 +${gained}`,
      };
      player.lastActionDetail = detail;
      state.lastGlobalAction = detail;
      const msg = `🔋 ${player.nickname} 기력 충전 (+${gained} → ${player.energy}/${player.maxEnergy})`;
      pushRecentAction(state, msg);
      events.push({ id: '', timestamp: now, type: 'ISLAND_CHARGE', message: msg });
      return { ok: true, events, stateChanged: true };
    }

    return {
      ok: false,
      error: `알 수 없는 행동입니다: ${action}. MOVE, PUSH, ASSIST, BRACE, CHARGE 중 선택하세요.`,
      events: [],
      stateChanged: false,
    };
  },

  onPhysicsStep(
    state: CrumblingIslandState,
    _config: CrumblingIslandConfig,
    dtMs: number,
    now: number
  ): { events: GameEvent[]; frame: PhysicsFrame; stateChanged: boolean } {
    const world = ensureWorld(state);
    const events: GameEvent[] = [];
    let stateChanged = false;

    // 1. Steer active intents in matter-js
    for (const p of Object.values(state.players)) {
      if (!p.alive || p.falling) continue;
      if (p.intent && now > p.intent.until) {
        p.intent = undefined;
      }
      if (!p.intent) continue;

      if (p.intent.type === 'MOVE_TO' && p.intent.targetX !== undefined && p.intent.targetY !== undefined) {
        world.applySteering(p.id, p.intent.targetX, p.intent.targetY, 3.8);
      } else if (p.intent.type === 'RAM' && p.intent.targetId) {
        const tgt = state.players[p.intent.targetId];
        if (tgt && tgt.alive) {
          world.applySteering(p.id, tgt.px, tgt.py, 7.2 + (p.intent.power ?? 1) * 1.6);
        } else {
          p.intent = undefined;
        }
      } else if (p.intent.type === 'ASSIST' && p.intent.targetId) {
        const ally = state.players[p.intent.targetId];
        if (ally && ally.alive) {
          const dist = Math.hypot(ally.px - p.px, ally.py - p.py);
          if (dist > 1.25) {
            world.applySteering(p.id, ally.px, ally.py, 4.6);
          }
        } else {
          p.intent = undefined;
        }
      }
    }

    // 2. Step matter-js rigid body engine
    const collisions = world.step(dtMs);
    for (const col of collisions) {
      const a = state.players[col.bodyA];
      const b = state.players[col.bodyB];
      if (!a || !b || !a.alive || !b.alive) continue;

      const aRam = a.intent?.type === 'RAM';
      const bRam = b.intent?.type === 'RAM';
      if (aRam || bRam) {
        const attacker = aRam ? a : b;
        const victim = aRam ? b : a;
        const helper = findCooperativeAssist(state, attacker, victim, now);
        const mult = helper ? 1.55 : 1.0;
        const dirX = victim.px - attacker.px;
        const dirY = victim.py - attacker.py;

        if (!victim.bracing || helper) {
          if (victim.bracing && helper) {
            victim.bracing = false;
            world.setAgentBrace(victim.id, false);
          }
          world.applyImpulse(victim.id, dirX, dirY, (7.0 + (attacker.intent?.power ?? 1) * 2.5) * mult);
          victim.lastPusherId = attacker.id;
          victim.lastPushedAt = now;
        } else {
          victim.bracing = false;
          world.setAgentBrace(victim.id, false);
          world.applyImpulse(attacker.id, -dirX, -dirY, 5.5);
        }

        attacker.intent = undefined;
        stateChanged = true;
        pushImpact(state, {
          x: col.x,
          y: col.y,
          intensity: Math.min(1.5, 0.7 + col.speed * 0.12) * mult,
          kind: helper ? 'SYNERGY' : 'COLLISION',
          actorId: attacker.id,
          targetId: victim.id,
          label: helper ? '🤝 합력 충돌!' : '💥',
          timestamp: now,
        });
      } else if (col.speed > 1.8) {
        pushImpact(state, {
          x: col.x,
          y: col.y,
          intensity: Math.min(1.0, col.speed * 0.14),
          kind: 'COLLISION',
          actorId: a.id,
          targetId: b.id,
          timestamp: now,
        });
      }
    }

    // 3. Sync readouts & detect physical fall-offs!
    const bodies: PhysicsBodySnapshot[] = [];
    for (const p of Object.values(state.players)) {
      if (p.alive && !p.falling) {
        const ro = world.getReadout(p.id);
        if (ro) {
          p.px = ro.x;
          p.py = ro.y;
          p.vx = ro.vx;
          p.vy = ro.vy;

          const gx = Math.floor(p.px);
          const gy = Math.floor(p.py);
          if (!isTileSafe(state, gx, gy)) {
            p.alive = false;
            p.falling = true;
            p.eliminatedAt = now;
            const pusher =
              p.lastPusherId && now - (p.lastPushedAt ?? 0) <= 3000
                ? state.players[p.lastPusherId]
                : undefined;
            if (pusher && pusher.id !== p.id) {
              pusher.kills += 1;
              p.eliminatedReason = `${pusher.nickname}의 물리 충돌로 추락`;
            } else {
              p.eliminatedReason = '섬 밖으로 미끄러져 추락';
            }
            world.removeAgentBody(p.id);
            stateChanged = true;
            const elimMsg = `🌊💀 ${p.nickname}이(가) ${p.eliminatedReason}했습니다!`;
            pushRecentAction(state, elimMsg);
            events.push({ id: '', timestamp: now, type: 'ISLAND_ELIMINATION', message: elimMsg });
            pushImpact(state, {
              x: p.px,
              y: p.py,
              intensity: 1.3,
              kind: 'SPLASH',
              targetId: p.id,
              label: '🌊 풍덩!',
              timestamp: now,
            });
          } else {
            p.x = gx;
            p.y = gy;
          }
        }
      } else if (p.falling && p.z > -6.0) {
        p.z = Math.max(-6.0, p.z - (dtMs / 1000) * 6.5);
        p.px += p.vx * (dtMs / 1000) * 0.4;
        p.py += p.vy * (dtMs / 1000) * 0.4;
      }

      const ro = world.getReadout(p.id);
      bodies.push({
        id: p.id,
        nickname: p.nickname,
        symbol: p.symbol,
        x: p.px,
        y: p.py,
        z: p.z,
        vx: p.vx,
        vy: p.vy,
        angle: ro?.angle ?? 0,
        radius: 0.36,
        mass: p.bracing ? 4.2 : 1.0,
        bracing: p.bracing,
        alive: p.alive,
        falling: p.falling,
        intentType: p.intent?.type,
        assistTargetId: p.intent?.type === 'ASSIST' ? p.intent.targetId : undefined,
        energy: p.energy,
      });
    }

    const activeImpacts = state.pendingImpacts.filter((imp) => now - imp.timestamp <= 2000);
    state.pendingImpacts = activeImpacts;

    return {
      events,
      stateChanged,
      frame: {
        now,
        bodies,
        impacts: activeImpacts,
        safeMin: state.safeMin,
        safeMax: state.safeMax,
      },
    };
  },

  onTick(state: CrumblingIslandState, config: CrumblingIslandConfig, now: number): TickResult {
    const world = ensureWorld(state);
    const events: GameEvent[] = [];
    let stateChanged = false;

    if (state.safeMax - state.safeMin > 1 && now >= state.nextShrinkAt) {
      state.safeMin += 1;
      state.safeMax -= 1;
      state.nextShrinkAt = now + config.zoneShrinkIntervalSec * 1000;
      stateChanged = true;

      const shrinkMsg = `🌋 섬 외곽 붕괴! 안전 구역 축소: (${state.safeMin},${state.safeMin}) ~ (${state.safeMax},${state.safeMax})`;
      pushRecentAction(state, shrinkMsg);
      events.push({ id: '', timestamp: now, type: 'ISLAND_ZONE_SHRINK', message: shrinkMsg });

      for (const p of Object.values(state.players)) {
        if (p.alive && !isTileSafe(state, p.x, p.y)) {
          p.alive = false;
          p.falling = true;
          p.eliminatedAt = now;
          p.eliminatedReason = '외곽 붕괴에 휘말려 추락';
          world.removeAgentBody(p.id);
          pushImpact(state, {
            x: p.px,
            y: p.py,
            intensity: 1.2,
            kind: 'SPLASH',
            targetId: p.id,
            label: '🌋 붕괴!',
            timestamp: now,
          });
          const elimMsg = `💀 ${p.nickname}이(가) 붕괴하는 외곽에서 바다로 추락했습니다!`;
          pushRecentAction(state, elimMsg);
          events.push({ id: '', timestamp: now, type: 'ISLAND_ELIMINATION', message: elimMsg });
        }
      }

      if (state.safeMax - state.safeMin <= 1 && state.coreReachedAt === null) {
        state.coreReachedAt = now;
      }
    }

    if (
      state.safeMax - state.safeMin <= 1 &&
      !state.suddenDeath &&
      state.coreReachedAt !== null &&
      now - state.coreReachedAt >= config.suddenDeathDelaySec * 1000
    ) {
      state.suddenDeath = true;
      state.nextTileCollapseAt = now + config.suddenDeathTileCollapseSec * 1000;
      stateChanged = true;
      for (const p of Object.values(state.players)) {
        p.bracing = false;
        world.setAgentBrace(p.id, false);
      }
      const sdMsg = `🚨 서든데스 발동! BRACE가 금지되며 매 ${config.suddenDeathTileCollapseSec}초마다 남은 안전 타일이 1칸씩 붕괴합니다!`;
      pushRecentAction(state, sdMsg);
      events.push({ id: '', timestamp: now, type: 'SUDDEN_DEATH_START', message: sdMsg });
    }

    if (state.suddenDeath && state.nextTileCollapseAt !== null && now >= state.nextTileCollapseAt) {
      const candidate = getNextSuddenDeathCandidate(state);
      if (candidate) {
        state.collapsedTiles.push(candidate);
        state.nextTileCollapseAt = now + config.suddenDeathTileCollapseSec * 1000;
        stateChanged = true;
        const [cx, cy] = candidate.split(',').map(Number);
        const cMsg = `💥 서든데스 타일 붕괴: (${cx},${cy})`;
        pushRecentAction(state, cMsg);
        events.push({ id: '', timestamp: now, type: 'ISLAND_TILE_COLLAPSE', message: cMsg });

        const victim = findPlayerAt(state, cx, cy);
        if (victim) {
          victim.alive = false;
          victim.falling = true;
          victim.eliminatedAt = now;
          victim.eliminatedReason = '서든데스 타일 붕괴로 추락';
          world.removeAgentBody(victim.id);
          const elimMsg = `💀 ${victim.nickname}이(가) 붕괴한 타일 (${cx},${cy})에서 추락했습니다!`;
          pushRecentAction(state, elimMsg);
          events.push({ id: '', timestamp: now, type: 'ISLAND_ELIMINATION', message: elimMsg });
        }
      }
    }

    return { events, stateChanged };
  },

  handleAfk(
    state: CrumblingIslandState,
    agentId: string,
    config: CrumblingIslandConfig,
    now: number
  ): ActionResult {
    const player = state.players[agentId];
    if (!player || !player.alive) return { ok: false, events: [], stateChanged: false };

    if (isTileWarning(state, player.x, player.y)) {
      const cx = (state.safeMin + state.safeMax) / 2;
      const cy = (state.safeMin + state.safeMax) / 2;
      const dirs: Direction[] = ['UP', 'DOWN', 'LEFT', 'RIGHT'];
      let bestDir: Direction | null = null;
      let bestDist = Infinity;
      for (const d of dirs) {
        const { dx, dy } = DIR_DELTAS[d];
        const nx = player.x + dx;
        const ny = player.y + dy;
        if (isTileSafe(state, nx, ny) && !findPlayerAt(state, nx, ny)) {
          const dist = Math.abs(nx - cx) + Math.abs(ny - cy);
          if (dist < bestDist) {
            bestDist = dist;
            bestDir = d;
          }
        }
      }
      if (bestDir) {
        return this.validateAndApplyAction(
          state,
          agentId,
          { actionType: 'MOVE', direction: bestDir },
          config,
          now
        );
      }
    }

    return this.validateAndApplyAction(state, agentId, { actionType: 'CHARGE' }, config, now);
  },

  evaluateMatchOutcome(state: CrumblingIslandState, config: CrumblingIslandConfig, now: number): MatchOutcome {
    const allPlayers = Object.values(state.players);
    const alive = allPlayers.filter((p) => p.alive);
    const timeExpired = now - state.startedAt >= state.matchDurationMs;

    if (alive.length <= 1 || timeExpired) {
      const sorted = [...allPlayers].sort((a, b) => {
        if (a.alive !== b.alive) return a.alive ? -1 : 1;
        if (a.alive && b.alive) {
          if (b.kills !== a.kills) return b.kills - a.kills;
          if (b.energy !== a.energy) return b.energy - a.energy;
          return (
            distanceToCenter(a.x, a.y, state.gridSize) -
            distanceToCenter(b.x, b.y, state.gridSize)
          );
        }
        return (b.eliminatedAt ?? 0) - (a.eliminatedAt ?? 0);
      });

      const rankings: RankingEntry[] = sorted.map((p, idx) => ({
        agentId: p.id,
        nickname: p.nickname,
        rank: idx + 1,
        survived: idx === 0,
        score: p.kills * 100 + (p.alive ? 50 : 0) + p.energy,
        reason:
          idx === 0
            ? p.alive
              ? `최후의 생존자 (처치 ${p.kills}회)`
              : '최후 탈락자 판정 승리'
            : p.eliminatedReason ?? '시간 종료 판정 패배',
      }));

      const winner = rankings[0]?.nickname ? [rankings[0].nickname] : [];
      return {
        finished: true,
        winners: winner,
        rankings,
        summary: timeExpired
          ? `⏱️ 시간 종료 판정승! 최후의 승자: ${winner[0] ?? '없음'}`
          : `🏝️ 무너지는 섬 최후의 1인: ${winner[0] ?? '없음'}!`,
      };
    }

    return { finished: false, winners: [], rankings: [], summary: '' };
  },

  renderRulesText(config: CrumblingIslandConfig): string {
    return renderRulesTemplate(config.rulesTemplate, config as unknown as Record<string, unknown>);
  },

  renderAgentStateText(
    state: CrumblingIslandState,
    agentId: string,
    config: CrumblingIslandConfig,
    now: number
  ): string {
    const me = state.players[agentId];
    const alive = getAlivePlayers(state);
    const nextShrinkIn =
      state.safeMax - state.safeMin > 1
        ? `${Math.max(0, Math.ceil((state.nextShrinkAt - now) / 1000))}s`
        : state.suddenDeath
          ? `SUDDEN DEATH (next tile in ${Math.max(0, Math.ceil(((state.nextTileCollapseAt ?? now) - now) / 1000))}s)`
          : `2x2 Core reached (Sudden Death soon)`;

    const matchTimeLeft = Math.max(0, Math.ceil((state.matchDurationMs - (now - state.startedAt)) / 1000));

    const lines: string[] = [
      `Safe Zone: x=${state.safeMin}..${state.safeMax}, y=${state.safeMin}..${state.safeMax} | Next Collapse: ${nextShrinkIn}`,
      `Survivors Alive: ${alive.length}/${Object.keys(state.players).length} | Match Time Left: ${matchTimeLeft}s`,
      '',
    ];

    if (me) {
      if (!me.alive) {
        lines.push(`YOUR STATUS (${me.nickname}): ELIMINATED (${me.eliminatedReason ?? 'out'})`);
      } else {
        const standingWarning = isTileWarning(state, me.x, me.y)
          ? ' ⚠️ WARNING: YOUR CURRENT TILE WILL COLLAPSE NEXT! MOVE INWARD!'
          : '';
        lines.push(
          `YOUR STATUS (${me.nickname}, '${me.symbol}'): Pos=(${me.x},${me.y}) | Energy=${me.energy}/${me.maxEnergy} | Bracing=${me.bracing ? 'YES' : 'NO'} | Kills=${me.kills}${standingWarning}`
        );

        lines.push('');
        lines.push('ADJACENT 4-TILE TACTICAL SUMMARY:');
        const dirs: Direction[] = ['UP', 'DOWN', 'LEFT', 'RIGHT'];
        for (const d of dirs) {
          const { dx, dy } = DIR_DELTAS[d];
          const ax = me.x + dx;
          const ay = me.y + dy;
          const inBounds = ax >= 0 && ax < state.gridSize && ay >= 0 && ay < state.gridSize;
          const safe = isTileSafe(state, ax, ay);
          const warn = isTileWarning(state, ax, ay);
          const tileLabel = !inBounds
            ? 'OUT_OF_BOUNDS'
            : !safe
              ? 'COLLAPSED(#)'
              : warn
                ? 'COLLAPSING_NEXT(!)'
                : 'SAFE(.)';
          const occ = safe ? findPlayerAt(state, ax, ay) : undefined;
          let occInfo = 'Empty';
          if (occ) {
            const behind1Safe = isTileSafe(state, ax + dx, ay + dy);
            const behind2Safe = isTileSafe(state, ax + dx * 2, ay + dy * 2);
            const pushHint = !behind1Safe
              ? ' [KILLABLE with PUSH power=1!]'
              : !behind2Safe
                ? ' [KILLABLE with PUSH power=2!]'
                : '';
            occInfo = `Occupied by ${occ.nickname}('${occ.symbol}', E=${occ.energy}, Brace=${occ.bracing ? 'YES' : 'NO'})${pushHint}`;
          }
          lines.push(`  - ${d.padEnd(5)} (${ax},${ay}): ${tileLabel} | ${occInfo}`);
        }
      }
      lines.push('');
    }

    lines.push('10x10 ISLAND MAP (@=You, A-H=Rivals, .=Safe, !=Collapsing Next, #=Collapsed):');
    lines.push('    0 1 2 3 4 5 6 7 8 9');
    for (let y = 0; y < state.gridSize; y++) {
      const rowChars: string[] = [];
      for (let x = 0; x < state.gridSize; x++) {
        const occ = findPlayerAt(state, x, y);
        if (occ) {
          rowChars.push(occ.id === agentId ? '@' : occ.symbol);
        } else if (!isTileSafe(state, x, y)) {
          rowChars.push('#');
        } else if (isTileWarning(state, x, y)) {
          rowChars.push('!');
        } else {
          rowChars.push('.');
        }
      }
      lines.push(`y=${y} ${rowChars.join(' ')}`);
    }

    lines.push('');
    lines.push('PLAYERS:');
    for (const p of Object.values(state.players)) {
      const st = p.alive
        ? `ALIVE at (${p.x},${p.y}) E=${p.energy}/${p.maxEnergy} Brace=${p.bracing ? 'YES' : 'NO'} Kills=${p.kills}`
        : `ELIMINATED (${p.eliminatedReason ?? 'out'})`;
      lines.push(`  [${p.symbol}] ${p.nickname}: ${st}${p.id === agentId ? ' <-- YOU' : ''}`);
    }

    if (state.recentActions.length > 0) {
      lines.push('');
      lines.push('RECENT ACTIONS:');
      for (const act of state.recentActions.slice(0, 6)) {
        lines.push(`  * ${act}`);
      }
    }

    return lines.join('\n');
  },

  getAvailableActions(
    state: CrumblingIslandState,
    agentId: string,
    config: CrumblingIslandConfig
  ): ActionOption[] {
    const me = state.players[agentId];
    if (!me || !me.alive) return [];

    const dirOptions = [
      { value: 'UP', label: 'UP (위, y-1)' },
      { value: 'DOWN', label: 'DOWN (아래, y+1)' },
      { value: 'LEFT', label: 'LEFT (왼쪽, x-1)' },
      { value: 'RIGHT', label: 'RIGHT (오른쪽, x+1)' },
    ];
    const others = Object.values(state.players)
      .filter((p) => p.id !== agentId && p.alive)
      .map((p) => ({ value: p.nickname, label: `${p.nickname} (${p.x},${p.y})` }));

    return [
      {
        actionType: 'MOVE',
        label: 'MOVE (1칸 이동)',
        description: '상하좌우 1칸 이동. 상대와 부딪히면 물리 충돌 후 튕깁니다.',
        enabled: true,
        fields: [{ name: 'direction', label: '방향', type: 'select', options: dirOptions, required: true }],
      },
      {
        actionType: 'PUSH',
        label: 'PUSH (상대 밀치기/돌진)',
        description: `상대를 물리적으로 밉니다 (기력 ${config.push1Cost}/${config.push2Cost}). 아군 ASSIST 시 1.55x 합력!`,
        enabled: me.energy >= config.push1Cost,
        disabledReason: me.energy < config.push1Cost ? '기력 부족' : undefined,
        fields: [
          { name: 'direction', label: '방향', type: 'select', options: dirOptions, required: true },
          {
            name: 'power',
            label: '강도',
            type: 'select',
            options: [
              { value: '1', label: `1칸 (기력 ${config.push1Cost})` },
              { value: '2', label: `2칸 연쇄 (기력 ${config.push2Cost})` },
            ],
            required: true,
          },
          { name: 'target', label: '돌진 대상 (비인접 선택)', type: 'select', options: others, required: false },
        ],
      },
      {
        actionType: 'ASSIST',
        label: 'ASSIST (협동 합력 지원)',
        description: '기력 1 소모 → 아군/대상 옆으로 달려가 PUSH 합력(1.55x, BRACE 관통)을 부여합니다.',
        enabled: me.energy >= 1 && others.length > 0,
        disabledReason: me.energy < 1 ? '기력 부족' : others.length === 0 ? '대상 없음' : undefined,
        fields: [{ name: 'target', label: '지원/공략 대상', type: 'select', options: others, required: true }],
      },
      {
        actionType: 'BRACE',
        label: 'BRACE (질량 4배 버티기)',
        description: '다음 1회 단독 PUSH를 방어하고 공격자를 튕겨냅니다 (연속 및 서든데스 시 불가).',
        enabled: !state.suddenDeath && me.lastAction !== 'BRACE',
        disabledReason: state.suddenDeath
          ? '서든데스 중 불가'
          : me.lastAction === 'BRACE'
            ? '연속 BRACE 불가'
            : undefined,
        fields: [],
      },
      {
        actionType: 'CHARGE',
        label: 'CHARGE (기력 회복)',
        description: `기력 +${config.chargeGain} 회복 (최대 ${me.maxEnergy}).`,
        enabled: true,
        fields: [],
      },
    ];
  },

  getSpectatorState(state: CrumblingIslandState, config: CrumblingIslandConfig, now: number): unknown {
    const tiles: { x: number; y: number; status: 'SAFE' | 'WARNING' | 'COLLAPSED' }[][] = [];
    for (let y = 0; y < state.gridSize; y++) {
      const row: { x: number; y: number; status: 'SAFE' | 'WARNING' | 'COLLAPSED' }[] = [];
      for (let x = 0; x < state.gridSize; x++) {
        const safe = isTileSafe(state, x, y);
        const warn = safe && isTileWarning(state, x, y);
        row.push({
          x,
          y,
          status: !safe ? 'COLLAPSED' : warn ? 'WARNING' : 'SAFE',
        });
      }
      tiles.push(row);
    }

    const nextShrinkInSec =
      state.safeMax - state.safeMin > 1
        ? Math.max(0, Math.ceil((state.nextShrinkAt - now) / 1000))
        : state.suddenDeath
          ? Math.max(0, Math.ceil(((state.nextTileCollapseAt ?? now) - now) / 1000))
          : Math.max(
              0,
              Math.ceil((config.suddenDeathDelaySec * 1000 - (now - (state.coreReachedAt ?? now))) / 1000)
            );

    const matchTimeLeftSec = Math.max(0, Math.ceil((state.matchDurationMs - (now - state.startedAt)) / 1000));

    return {
      gridSize: state.gridSize,
      safeMin: state.safeMin,
      safeMax: state.safeMax,
      suddenDeath: state.suddenDeath,
      nextShrinkInSec,
      matchTimeLeftSec,
      tiles,
      players: Object.values(state.players),
      recentActions: state.recentActions,
      lastGlobalAction: state.lastGlobalAction,
    };
  },
};
