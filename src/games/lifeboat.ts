import crypto from 'crypto';
import { defaultConfigStore, LifeboatConfig, renderRulesTemplate } from '../core/configLoader';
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

export interface LifeboatActionDetail {
  type: 'CONTRIBUTE' | 'REST' | 'SABOTAGE' | 'ASSIST';
  actorId: string;
  actorNickname: string;
  targetId?: string;
  targetNickname?: string;
  value?: number;
  synergy?: boolean;
  timestamp: number;
  label: string;
}

export interface LifeboatIntent {
  type: 'CONTRIBUTE' | 'SABOTAGE' | 'ASSIST' | 'REST';
  targetId?: string;
  until: number;
}

export interface LifeboatPlayerState {
  id: string;
  nickname: string;
  px: number;
  py: number;
  vx: number;
  vy: number;
  energy: number;
  maxEnergy: number;
  seatScore: number;
  totalContributed: number;
  sabotagesDealt: number;
  sabotagesReceived: number;
  restCount: number;
  actionsTaken: number;
  lastAssistTargetId?: string;
  alive: boolean;
  lastAction?: string;
  lastActionDetail?: LifeboatActionDetail;
  intent?: LifeboatIntent;
}

export interface LifeboatState {
  gauge: number;
  gaugeTarget: number;
  escapeSeats: number;
  startedAt: number;
  matchDurationMs: number;
  suddenDeath: boolean;
  suddenDeathStartedAt: number | null;
  lastSuddenDeathTickAt: number | null;
  players: Record<string, LifeboatPlayerState>;
  recentActions: string[];
  lastGlobalAction?: LifeboatActionDetail;
  pendingImpacts: PhysicsImpact[];
}

const ARENA_W = 10;
const ARENA_H = 6;
const ENGINE_POS = { x: 8.7, y: 3.0 };

const SEAT_ANCHORS = [
  { x: 7.4, y: 1.75 },
  { x: 6.45, y: 3.15 },
  { x: 7.45, y: 4.45 },
];

const DECK_ANCHORS = [
  { x: 1.6, y: 1.5 },
  { x: 3.4, y: 1.7 },
  { x: 1.7, y: 3.1 },
  { x: 3.6, y: 3.2 },
  { x: 1.6, y: 4.5 },
  { x: 3.4, y: 4.6 },
  { x: 2.5, y: 2.4 },
  { x: 2.6, y: 3.9 },
];

const physicsWorlds = new WeakMap<LifeboatState, PhysicsWorld>();

function ensureWorld(state: LifeboatState): PhysicsWorld {
  let world = physicsWorlds.get(state);
  if (!world) {
    world = new PhysicsWorld({ walls: { minX: 0.4, minY: 0.4, maxX: ARENA_W - 0.4, maxY: ARENA_H - 0.4 } });
    physicsWorlds.set(state, world);
  }
  for (const p of Object.values(state.players)) {
    if (!world.hasBody(p.id)) {
      world.addAgentBody(p.id, p.px, p.py, 0.36);
    }
  }
  return world;
}

function rankPlayers(players: LifeboatPlayerState[]): LifeboatPlayerState[] {
  return [...players].sort((a, b) => {
    const aActive = (a.actionsTaken ?? 0) > 0;
    const bActive = (b.actionsTaken ?? 0) > 0;
    if (aActive !== bActive) return aActive ? -1 : 1;
    if (b.seatScore !== a.seatScore) return b.seatScore - a.seatScore;
    if (b.totalContributed !== a.totalContributed) return b.totalContributed - a.totalContributed;
    if (b.energy !== a.energy) return b.energy - a.energy;
    return a.nickname.localeCompare(b.nickname);
  });
}

function pushRecentAction(state: LifeboatState, text: string): void {
  state.recentActions.unshift(text);
  if (state.recentActions.length > 12) {
    state.recentActions.pop();
  }
}

function pushImpact(state: LifeboatState, impact: Omit<PhysicsImpact, 'id'>): void {
  state.pendingImpacts.push({
    ...impact,
    id: crypto.randomUUID().slice(0, 8),
  });
  if (state.pendingImpacts.length > 24) {
    state.pendingImpacts.splice(0, state.pendingImpacts.length - 24);
  }
}

function findTargetPlayer(state: LifeboatState, rawTarget: string): LifeboatPlayerState | undefined {
  const lower = rawTarget.trim().toLowerCase();
  for (const p of Object.values(state.players)) {
    if (p.id.toLowerCase() === lower || p.nickname.toLowerCase() === lower) {
      return p;
    }
  }
  return undefined;
}

export const lifeboatGameMode: GameMode<LifeboatState, LifeboatConfig> = {
  id: 'lifeboat',
  name: '구명보트 (3D 물리 협동 & 배신)',
  description:
    '갑판과 구명보트 사이에서 실제 물리 충돌·방해·협동 지원(ASSIST)으로 탑승석 3자리를 두고 다투는 심리전 게임.',

  getDefaultConfig(): LifeboatConfig {
    const fromDisk = defaultConfigStore.getGameConfig<LifeboatConfig>('lifeboat');
    if (fromDisk) return fromDisk;
    return {
      id: 'lifeboat',
      name: '구명보트 (3D 물리 협동 & 배신)',
      description: '협동 탈출 & 배신',
      minPlayers: 6,
      maxPlayers: 8,
      actionCooldownSec: 6,
      matchDurationSec: 180,
      suddenDeathDurationSec: 30,
      gaugeTarget: 100,
      escapeSeats: 3,
      initialEnergy: 60,
      maxEnergy: 100,
      contributeEnergyCost: 20,
      contributeGaugeGain: 12,
      contributeSeatScoreGain: 10,
      restEnergyGain: 30,
      sabotageEnergyCost: 25,
      sabotageTargetSeatLoss: 18,
      sabotageTargetEnergyLoss: 15,
      sabotageAttackerSeatGain: 6,
      sabotageGaugePenalty: 6,
      suddenDeathEnergyDrainPerTick: 5,
      suddenDeathTickSec: 5,
      suddenDeathGaugeMultiplier: 2,
      rulesTemplate: '',
    };
  },

  createInitialState(participants: ParticipantSeed[], config: LifeboatConfig, now: number): LifeboatState {
    const players: Record<string, LifeboatPlayerState> = {};
    const world = new PhysicsWorld({ walls: { minX: 0.4, minY: 0.4, maxX: ARENA_W - 0.4, maxY: ARENA_H - 0.4 } });

    participants.forEach((p, idx) => {
      const anchor = DECK_ANCHORS[idx % DECK_ANCHORS.length];
      players[p.agentId] = {
        id: p.agentId,
        nickname: p.nickname,
        px: anchor.x,
        py: anchor.y,
        vx: 0,
        vy: 0,
        energy: config.initialEnergy,
        maxEnergy: config.maxEnergy,
        seatScore: 0,
        totalContributed: 0,
        sabotagesDealt: 0,
        sabotagesReceived: 0,
        restCount: 0,
        actionsTaken: 0,
        alive: true,
      };
      world.addAgentBody(p.agentId, anchor.x, anchor.y, 0.36);
    });

    const escapeSeats = Math.min(config.escapeSeats, Math.max(1, participants.length - 1));
    const scaledGaugeTarget = Math.max(config.gaugeTarget, participants.length * 30);
    const state: LifeboatState = {
      gauge: 0,
      gaugeTarget: scaledGaugeTarget,
      escapeSeats,
      startedAt: now,
      matchDurationMs: config.matchDurationSec * 1000,
      suddenDeath: false,
      suddenDeathStartedAt: null,
      lastSuddenDeathTickAt: null,
      players,
      recentActions: [],
      pendingImpacts: [],
    };
    physicsWorlds.set(state, world);
    return state;
  },

  validateAndApplyAction(
    state: LifeboatState,
    agentId: string,
    payload: ActionSubmission,
    config: LifeboatConfig,
    now = Date.now()
  ): ActionResult {
    const player = state.players[agentId];
    if (!player || !player.alive) {
      return { ok: false, error: '참가 중이 아니거나 행동 불가 상태입니다.', events: [], stateChanged: false };
    }

    const world = ensureWorld(state);
    const action = String(payload.actionType || '').trim().toUpperCase();
    const events: GameEvent[] = [];

    if (action === 'CONTRIBUTE') {
      if (player.energy < config.contributeEnergyCost) {
        return {
          ok: false,
          error: `기력이 부족합니다 (필요: ${config.contributeEnergyCost}, 현재: ${player.energy}). REST로 회복하세요.`,
          events: [],
          stateChanged: false,
        };
      }
      const mult = state.suddenDeath ? config.suddenDeathGaugeMultiplier : 1;
      const gaugeGain = config.contributeGaugeGain * mult;
      player.energy -= config.contributeEnergyCost;
      player.seatScore += config.contributeSeatScoreGain;
      player.totalContributed += gaugeGain;
      player.actionsTaken += 1;
      player.lastAssistTargetId = undefined;
      player.lastAction = 'CONTRIBUTE';
      player.intent = { type: 'CONTRIBUTE', until: now + 3500 };
      state.gauge = Math.min(state.gaugeTarget, state.gauge + gaugeGain);

      // Rush toward the Lifeboat Engine Reactor!
      world.setFrictionAir(player.id, 0.08);
      world.applyImpulse(player.id, ENGINE_POS.x - player.px, ENGINE_POS.y - player.py, 7.2);
      pushImpact(state, {
        x: ENGINE_POS.x,
        y: ENGINE_POS.y,
        intensity: 0.75,
        kind: 'CONTRIBUTE',
        actorId: player.id,
        label: `+${gaugeGain}%`,
        timestamp: now,
      });

      const detail: LifeboatActionDetail = {
        type: 'CONTRIBUTE',
        actorId: player.id,
        actorNickname: player.nickname,
        value: gaugeGain,
        timestamp: now,
        label: `🛠️ 기여 +${gaugeGain}%`,
      };
      player.lastActionDetail = detail;
      state.lastGlobalAction = detail;

      const msg = `${player.nickname} 탈출 작업 기여! (게이지 +${gaugeGain} → ${state.gauge}/${state.gaugeTarget}, 좌석점수 ${player.seatScore})`;
      pushRecentAction(state, msg);
      events.push({ id: '', timestamp: now, type: 'LIFEBOAT_CONTRIBUTE', message: msg });
      return { ok: true, events, stateChanged: true };
    }

    if (action === 'ASSIST') {
      const assistCost = 15;
      if (player.energy < assistCost) {
        return {
          ok: false,
          error: `기력이 부족합니다 (ASSIST 필요 기력: ${assistCost}, 현재: ${player.energy}).`,
          events: [],
          stateChanged: false,
        };
      }
      const rawTarget = String(payload.target || '').trim();
      const target = rawTarget ? findTargetPlayer(state, rawTarget) : undefined;
      if (!target || !target.alive || target.id === player.id) {
        return { ok: false, error: 'ASSIST 대상 아군(target)을 지정해야 합니다.', events: [], stateChanged: false };
      }

      const mult = state.suddenDeath ? config.suddenDeathGaugeMultiplier : 1;
      const gaugeGain = 8 * mult;
      const isConsecutiveSameTarget = player.lastAssistTargetId === target.id;
      const targetSeatGain = isConsecutiveSameTarget ? 2 : 4;
      player.energy -= assistCost;
      player.seatScore += 6;
      player.totalContributed += gaugeGain;
      player.actionsTaken += 1;
      player.lastAssistTargetId = target.id;
      target.seatScore += targetSeatGain;
      state.gauge = Math.min(state.gaugeTarget, state.gauge + gaugeGain);

      player.lastAction = `ASSIST(${target.nickname})`;
      player.intent = { type: 'ASSIST', targetId: target.id, until: now + 6500 };

      // Physically rush beside ally and repel nearby saboteurs!
      world.setFrictionAir(player.id, 0.08);
      world.applyImpulse(player.id, target.px - player.px, target.py - player.py, 6.2);
      for (const other of Object.values(state.players)) {
        if (other.id === player.id || other.id === target.id) continue;
        const d = Math.hypot(other.px - target.px, other.py - target.py);
        if (d < 2.2 && other.intent?.type === 'SABOTAGE') {
          world.applyImpulse(other.id, other.px - target.px, other.py - target.py, 7.5);
        }
      }

      pushImpact(state, {
        x: (player.px + target.px) / 2,
        y: (player.py + target.py) / 2,
        intensity: 0.9,
        kind: 'SYNERGY',
        actorId: player.id,
        targetId: target.id,
        label: '🤝 협동!',
        timestamp: now,
      });

      const detail: LifeboatActionDetail = {
        type: 'ASSIST',
        actorId: player.id,
        actorNickname: player.nickname,
        targetId: target.id,
        targetNickname: target.nickname,
        value: gaugeGain,
        synergy: true,
        timestamp: now,
        label: `🤝 ${target.nickname} 지원!`,
      };
      player.lastActionDetail = detail;
      state.lastGlobalAction = detail;

      const msg = `🤝 ${player.nickname}이(가) ${target.nickname}을(를) 협동 지원! (게이지 +${gaugeGain}, ${target.nickname} 좌석점수 +${targetSeatGain}${isConsecutiveSameTarget ? ' [연속감쇠]' : ''}, 내 점수 +6)`;
      pushRecentAction(state, msg);
      events.push({ id: '', timestamp: now, type: 'LIFEBOAT_ASSIST', message: msg });
      return { ok: true, events, stateChanged: true };
    }

    if (action === 'REST') {
      const prev = player.energy;
      player.energy = Math.min(config.maxEnergy, player.energy + config.restEnergyGain);
      player.restCount += 1;
      player.actionsTaken += 1;
      player.lastAssistTargetId = undefined;
      player.lastAction = 'REST';
      player.intent = { type: 'REST', until: now + 3000 };
      world.setFrictionAir(player.id, 0.35);
      const gained = player.energy - prev;

      const detail: LifeboatActionDetail = {
        type: 'REST',
        actorId: player.id,
        actorNickname: player.nickname,
        value: gained,
        timestamp: now,
        label: `💤 휴식 +${gained}`,
      };
      player.lastActionDetail = detail;
      state.lastGlobalAction = detail;

      const msg = `${player.nickname} 휴식 (기력 +${gained} → ${player.energy}/${config.maxEnergy})`;
      pushRecentAction(state, msg);
      events.push({ id: '', timestamp: now, type: 'LIFEBOAT_REST', message: msg });
      return { ok: true, events, stateChanged: true };
    }

    if (action === 'SABOTAGE') {
      if (player.energy < config.sabotageEnergyCost) {
        return {
          ok: false,
          error: `기력이 부족합니다 (필요: ${config.sabotageEnergyCost}, 현재: ${player.energy}).`,
          events: [],
          stateChanged: false,
        };
      }
      const rawTarget = String(payload.target || '').trim();
      if (!rawTarget) {
        return { ok: false, error: 'SABOTAGE 대상(target)을 지정해야 합니다.', events: [], stateChanged: false };
      }
      const target = findTargetPlayer(state, rawTarget);
      if (!target || !target.alive) {
        return { ok: false, error: `유효하지 않은 대상입니다: ${rawTarget}`, events: [], stateChanged: false };
      }
      if (target.id === player.id) {
        return { ok: false, error: '자기 자신을 방해할 수 없습니다.', events: [], stateChanged: false };
      }

      // Check if target is being protected by an assisting ally
      const defender = Object.values(state.players).find(
        (ally) => ally.id !== target.id && ally.intent?.type === 'ASSIST' && ally.intent.targetId === target.id && ally.intent.until >= now
      );
      const lossMult = defender ? 0.6 : 1.0;
      const seatLoss = Math.round(config.sabotageTargetSeatLoss * lossMult);

      player.energy -= config.sabotageEnergyCost;
      player.seatScore += config.sabotageAttackerSeatGain;
      player.sabotagesDealt += 1;
      player.actionsTaken += 1;
      player.lastAssistTargetId = undefined;
      player.lastAction = `SABOTAGE(${target.nickname})`;
      player.intent = { type: 'SABOTAGE', targetId: target.id, until: now + 3500 };

      target.seatScore = Math.max(0, target.seatScore - seatLoss);
      target.energy = Math.max(0, target.energy - config.sabotageTargetEnergyLoss);
      target.sabotagesReceived += 1;
      state.gauge = Math.max(0, state.gauge - config.sabotageGaugePenalty);

      // Physical dash + knockback toward Deck!
      world.setFrictionAir(player.id, 0.06);
      world.setFrictionAir(target.id, 0.08);
      world.applyImpulse(player.id, target.px - player.px, target.py - player.py, 9.2);
      world.applyImpulse(target.id, -1.0, (target.py - player.py) * 0.35, defender ? 4.5 : 8.8);

      pushImpact(state, {
        x: (player.px + target.px) / 2,
        y: (player.py + target.py) / 2,
        intensity: defender ? 0.85 : 1.25,
        kind: 'SABOTAGE',
        actorId: player.id,
        targetId: target.id,
        label: defender ? `🛡️ 경감!` : `⚡ -${seatLoss}점!`,
        timestamp: now,
      });

      const detail: LifeboatActionDetail = {
        type: 'SABOTAGE',
        actorId: player.id,
        actorNickname: player.nickname,
        targetId: target.id,
        targetNickname: target.nickname,
        value: seatLoss,
        timestamp: now,
        label: `⚡ ${target.nickname} 방해!`,
      };
      player.lastActionDetail = detail;
      state.lastGlobalAction = detail;

      const msg = `⚡ ${player.nickname}이(가) ${target.nickname}에게 돌진 방해!${defender ? ` (${defender.nickname} 지원으로 피해 경감)` : ''} (좌석점수 -${seatLoss} → ${target.seatScore}, 게이지 -${config.sabotageGaugePenalty})`;
      pushRecentAction(state, msg);
      events.push({ id: '', timestamp: now, type: 'LIFEBOAT_SABOTAGE', message: msg });
      return { ok: true, events, stateChanged: true };
    }

    return {
      ok: false,
      error: `알 수 없는 행동입니다: ${action}. CONTRIBUTE, ASSIST, REST, SABOTAGE 중 하나를 선택하세요.`,
      events: [],
      stateChanged: false,
    };
  },

  onPhysicsStep(
    state: LifeboatState,
    _config: LifeboatConfig,
    dtMs: number,
    now: number
  ): { events: GameEvent[]; frame: PhysicsFrame; stateChanged: boolean } {
    const world = ensureWorld(state);
    const ranked = rankPlayers(Object.values(state.players));
    const rankMap = new Map(ranked.map((p, idx) => [p.id, idx + 1]));

    let seatIdx = 0;
    let deckIdx = 0;
    for (const p of ranked) {
      if (p.intent && now > p.intent.until) {
        p.intent = undefined;
      }

      const rank = rankMap.get(p.id) ?? 1;
      const inSeat = rank <= state.escapeSeats;
      const home = inSeat
        ? SEAT_ANCHORS[seatIdx++ % SEAT_ANCHORS.length]
        : DECK_ANCHORS[deckIdx++ % DECK_ANCHORS.length];

      if (p.intent?.type === 'CONTRIBUTE') {
        world.applySteering(p.id, ENGINE_POS.x - 0.6, ENGINE_POS.y, 5.8);
      } else if (p.intent?.type === 'SABOTAGE' && p.intent.targetId) {
        const tgt = state.players[p.intent.targetId];
        if (tgt) {
          world.applySteering(p.id, tgt.px, tgt.py, 7.6);
        }
      } else if (p.intent?.type === 'ASSIST' && p.intent.targetId) {
        const ally = state.players[p.intent.targetId];
        if (ally) {
          const dist = Math.hypot(ally.px - p.px, ally.py - p.py);
          if (dist > 1.1) {
            world.applySteering(p.id, ally.px, ally.py, 4.8);
          }
        }
      } else {
        world.setFrictionAir(p.id, p.intent?.type === 'REST' ? 0.3 : 0.1);
        world.applySteering(p.id, home.x, home.y, 3.0);
      }
    }

    const collisions = world.step(dtMs);
    for (const col of collisions) {
      if (col.speed > 1.5) {
        pushImpact(state, {
          x: col.x,
          y: col.y,
          intensity: Math.min(1.1, col.speed * 0.15),
          kind: 'COLLISION',
          actorId: col.bodyA,
          targetId: col.bodyB,
          timestamp: now,
        });
      }
    }

    const bodies: PhysicsBodySnapshot[] = [];
    for (const p of ranked) {
      const ro = world.getReadout(p.id);
      if (ro) {
        p.px = ro.x;
        p.py = ro.y;
        p.vx = ro.vx;
        p.vy = ro.vy;
      }
      const rank = rankMap.get(p.id) ?? 1;
      bodies.push({
        id: p.id,
        nickname: p.nickname,
        x: p.px,
        y: p.py,
        z: rank <= state.escapeSeats ? 0.18 : 0,
        vx: p.vx,
        vy: p.vy,
        angle: ro?.angle ?? 0,
        radius: 0.36,
        mass: 1.0,
        bracing: false,
        alive: p.alive,
        falling: false,
        intentType: p.intent?.type,
        assistTargetId: p.intent?.type === 'ASSIST' ? p.intent.targetId : undefined,
        energy: p.energy,
        seatScore: p.seatScore,
        rank,
        inSeat: rank <= state.escapeSeats,
      });
    }

    const activeImpacts = state.pendingImpacts.filter((imp) => now - imp.timestamp <= 2000);
    state.pendingImpacts = activeImpacts;

    return {
      events: [],
      stateChanged: false,
      frame: {
        now,
        bodies,
        impacts: activeImpacts,
        gauge: state.gauge,
      },
    };
  },

  onTick(state: LifeboatState, config: LifeboatConfig, now: number): TickResult {
    const events: GameEvent[] = [];
    let stateChanged = false;

    const elapsed = now - state.startedAt;
    if (!state.suddenDeath && elapsed >= state.matchDurationMs && state.gauge < state.gaugeTarget) {
      state.suddenDeath = true;
      state.suddenDeathStartedAt = now;
      state.lastSuddenDeathTickAt = now;
      stateChanged = true;
      const msg = `🚨 서든데스 돌입! 제한 시간 내에 게이지를 채우지 못했습니다. 기력이 매 ${config.suddenDeathTickSec}초마다 감소하며 CONTRIBUTE 효율이 ${config.suddenDeathGaugeMultiplier}배가 됩니다!`;
      pushRecentAction(state, msg);
      events.push({ id: '', timestamp: now, type: 'SUDDEN_DEATH_START', message: msg });
    }

    if (state.suddenDeath && state.lastSuddenDeathTickAt !== null) {
      const tickMs = config.suddenDeathTickSec * 1000;
      if (now - state.lastSuddenDeathTickAt >= tickMs) {
        state.lastSuddenDeathTickAt = now;
        stateChanged = true;
        for (const p of Object.values(state.players)) {
          if (p.alive) {
            p.energy = Math.max(0, p.energy - config.suddenDeathEnergyDrainPerTick);
          }
        }
        events.push({
          id: '',
          timestamp: now,
          type: 'SUDDEN_DEATH_DRAIN',
          message: `서든데스 기력 소모 (-${config.suddenDeathEnergyDrainPerTick})`,
        });
      }
    }

    return { events, stateChanged };
  },

  handleAfk(state: LifeboatState, agentId: string, config: LifeboatConfig): ActionResult {
    const player = state.players[agentId];
    if (!player || !player.alive) return { ok: false, events: [], stateChanged: false };
    if (player.energy >= config.contributeEnergyCost) {
      return this.validateAndApplyAction(state, agentId, { actionType: 'CONTRIBUTE' }, config, Date.now());
    }
    return this.validateAndApplyAction(state, agentId, { actionType: 'REST' }, config, Date.now());
  },

  evaluateMatchOutcome(state: LifeboatState, config: LifeboatConfig, now: number): MatchOutcome {
    const ranked = rankPlayers(Object.values(state.players));

    if (state.gauge >= state.gaugeTarget) {
      const rankings: RankingEntry[] = ranked.map((p, idx) => {
        const rank = idx + 1;
        const survived = rank <= state.escapeSeats;
        return {
          agentId: p.id,
          nickname: p.nickname,
          rank,
          survived,
          score: p.seatScore,
          reason: survived ? `구명보트 탑승 성공 (${rank}위)` : '정원 초과로 탑승 실패',
        };
      });
      const winners = rankings.filter((r) => r.survived).map((r) => r.nickname);
      return {
        finished: true,
        winners,
        rankings,
        summary: `🚤 구명보트 출항! 탈출 성공: ${winners.join(', ')} (게이지 ${state.gauge}/${state.gaugeTarget})`,
      };
    }

    if (state.suddenDeath && state.suddenDeathStartedAt !== null) {
      const sdElapsed = now - state.suddenDeathStartedAt;
      if (sdElapsed >= config.suddenDeathDurationSec * 1000) {
        const rankings: RankingEntry[] = ranked.map((p, idx) => {
          const rank = idx + 1;
          const survived = rank === 1;
          return {
            agentId: p.id,
            nickname: p.nickname,
            rank,
            survived,
            score: p.seatScore,
            reason: survived ? '서든데스 최후 잔해 생존 (1위)' : '구명보트 침몰로 탈락',
          };
        });
        const winner = rankings[0]?.nickname ? [rankings[0].nickname] : [];
        return {
          finished: true,
          winners: winner,
          rankings,
          summary: `🌊 서든데스 종료 — 게이지 미달(${state.gauge}/${state.gaugeTarget})! 잔해 최후 생존자: ${winner[0] ?? '없음'}`,
        };
      }
    }

    return { finished: false, winners: [], rankings: [], summary: '' };
  },

  renderRulesText(config: LifeboatConfig): string {
    return renderRulesTemplate(config.rulesTemplate, config as unknown as Record<string, unknown>);
  },

  renderAgentStateText(state: LifeboatState, agentId: string, config: LifeboatConfig, now: number): string {
    const me = state.players[agentId];
    const ranked = rankPlayers(Object.values(state.players));
    const myRank = ranked.findIndex((p) => p.id === agentId) + 1;
    const inSeat = myRank > 0 && myRank <= state.escapeSeats;
    const cutoffPlayer = ranked[state.escapeSeats - 1];
    const cutoffScore = cutoffPlayer ? cutoffPlayer.seatScore : 0;

    const timeLeftSec = state.suddenDeath
      ? Math.max(
          0,
          Math.ceil(
            (config.suddenDeathDurationSec * 1000 - (now - (state.suddenDeathStartedAt ?? now))) / 1000
          )
        )
      : Math.max(0, Math.ceil((state.matchDurationMs - (now - state.startedAt)) / 1000));

    const lines: string[] = [
      `Escape Gauge: ${state.gauge} / ${state.gaugeTarget} (${Math.round((state.gauge / state.gaugeTarget) * 100)}%)`,
      `Escape Seats: Top ${state.escapeSeats} out of ${ranked.length} players | Current Seat Cutoff (#${state.escapeSeats}): ${cutoffScore} pts`,
      state.suddenDeath
        ? `🚨 SUDDEN DEATH ACTIVE! Time left: ${timeLeftSec}s (CONTRIBUTE x${config.suddenDeathGaugeMultiplier}, Energy drain -${config.suddenDeathEnergyDrainPerTick}/${config.suddenDeathTickSec}s)`
        : `Time Remaining: ${timeLeftSec}s`,
      '',
    ];

    if (me) {
      lines.push(
        `YOUR STATUS (${me.nickname}): Energy=${me.energy}/${me.maxEnergy} | SeatScore=${me.seatScore} | Rank=#${myRank} | In Escape Seat=${inSeat ? 'YES (SAFE IF LAUNCHED NOW)' : 'NO (OUTSIDE TOP ' + state.escapeSeats + ')'}`
      );
      lines.push('');
    }

    lines.push('SCOREBOARD (Ranked by Seat Score):');
    ranked.forEach((p, idx) => {
      const rank = idx + 1;
      const seatTag = rank <= state.escapeSeats ? '[IN-SEAT]' : '[DECK]   ';
      const selfTag = p.id === agentId ? ' <-- YOU' : '';
      lines.push(
        `  #${rank} ${seatTag} ${p.nickname}: SeatScore=${p.seatScore}, Energy=${p.energy}/${p.maxEnergy}, Contributed=${p.totalContributed}, SabotagesDealt=${p.sabotagesDealt}${selfTag}`
      );
    });

    if (state.recentActions.length > 0) {
      lines.push('');
      lines.push('RECENT ACTIONS:');
      for (const act of state.recentActions.slice(0, 6)) {
        lines.push(`  * ${act}`);
      }
    }

    return lines.join('\n');
  },

  getAvailableActions(state: LifeboatState, agentId: string, config: LifeboatConfig): ActionOption[] {
    const me = state.players[agentId];
    if (!me || !me.alive) return [];

    const others = Object.values(state.players)
      .filter((p) => p.id !== agentId && p.alive)
      .map((p) => ({ value: p.nickname, label: `${p.nickname} (좌석점수 ${p.seatScore}, 기력 ${p.energy})` }));

    return [
      {
        actionType: 'CONTRIBUTE',
        label: 'CONTRIBUTE (기여)',
        description: `기력 ${config.contributeEnergyCost} 소모 → 게이지 +${config.contributeGaugeGain * (state.suddenDeath ? config.suddenDeathGaugeMultiplier : 1)}, 좌석점수 +${config.contributeSeatScoreGain}`,
        enabled: me.energy >= config.contributeEnergyCost,
        disabledReason: me.energy < config.contributeEnergyCost ? '기력 부족' : undefined,
        fields: [],
      },
      {
        actionType: 'ASSIST',
        label: 'ASSIST (협동 지원)',
        description: `기력 15 소모 → 아군 옆으로 달려가 게이지 +${8 * (state.suddenDeath ? config.suddenDeathGaugeMultiplier : 1)}, 아군 좌석점수 +4(연속 지원 시 +2), 내 점수 +6, 방해 보호!`,
        enabled: me.energy >= 15 && others.length > 0,
        disabledReason: me.energy < 15 ? '기력 부족' : others.length === 0 ? '대상 없음' : undefined,
        fields: [{ name: 'target', label: '지원할 아군', type: 'select', options: others, required: true }],
      },
      {
        actionType: 'REST',
        label: 'REST (휴식)',
        description: `기력 +${config.restEnergyGain} 회복 (최대 ${config.maxEnergy})`,
        enabled: true,
        fields: [],
      },
      {
        actionType: 'SABOTAGE',
        label: 'SABOTAGE (돌진 방해)',
        description: `기력 ${config.sabotageEnergyCost} 소모 → 대상에게 돌진 충돌! 좌석점수 -${config.sabotageTargetSeatLoss} & 기력 -${config.sabotageTargetEnergyLoss}`,
        enabled: me.energy >= config.sabotageEnergyCost && others.length > 0,
        disabledReason:
          me.energy < config.sabotageEnergyCost
            ? '기력 부족'
            : others.length === 0
              ? '대상 없음'
              : undefined,
        fields: [
          {
            name: 'target',
            label: '방해할 대상',
            type: 'select',
            options: others,
            required: true,
          },
        ],
      },
    ];
  },

  getSpectatorState(state: LifeboatState, config: LifeboatConfig, now: number): unknown {
    const ranked = rankPlayers(Object.values(state.players));
    const timeLeftSec = state.suddenDeath
      ? Math.max(
          0,
          Math.ceil(
            (config.suddenDeathDurationSec * 1000 - (now - (state.suddenDeathStartedAt ?? now))) / 1000
          )
        )
      : Math.max(0, Math.ceil((state.matchDurationMs - (now - state.startedAt)) / 1000));

    return {
      gauge: state.gauge,
      gaugeTarget: state.gaugeTarget,
      escapeSeats: state.escapeSeats,
      suddenDeath: state.suddenDeath,
      timeLeftSec,
      players: ranked.map((p, idx) => ({
        ...p,
        rank: idx + 1,
        inSeat: idx + 1 <= state.escapeSeats,
      })),
      recentActions: state.recentActions,
      lastGlobalAction: state.lastGlobalAction,
    };
  },
};
