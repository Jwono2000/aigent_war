import { ActionOption, GameEvent, PhysicsFrame, RankingEntry } from './types';

export interface ParticipantSeed {
  agentId: string;
  nickname: string;
  winStreak: number;
  bounty: number;
  isChampion: boolean;
}

export interface ActionSubmission {
  actionType: string;
  target?: string;
  direction?: string;
  power?: number;
  [key: string]: unknown;
}

export interface ActionResult {
  ok: boolean;
  error?: string;
  events: GameEvent[];
  stateChanged: boolean;
}

export interface TickResult {
  events: GameEvent[];
  stateChanged: boolean;
}

export interface MatchOutcome {
  finished: boolean;
  winners: string[];
  rankings: RankingEntry[];
  summary: string;
}

export interface BaseGameConfig {
  id: string;
  name: string;
  description: string;
  minPlayers: number;
  maxPlayers: number;
  actionCooldownSec: number;
  matchDurationSec: number;
  rulesTemplate: string;
}

/**
 * Pluggable GameMode interface (5 core responsibilities):
 * 1. Config & initial state generation
 * 2. Action validation, state update, world tick & AFK handling
 * 3. Win / elimination / sudden-death outcome evaluation
 * 4. Agent-facing rules & intuitive text state + action options
 * 5. Spectator-facing board state DTO
 */
export interface GameMode<TState = unknown, TConfig extends BaseGameConfig = BaseGameConfig> {
  readonly id: string;
  readonly name: string;
  readonly description: string;

  // 1. Config & initial state
  getDefaultConfig(): TConfig;
  createInitialState(participants: ParticipantSeed[], config: TConfig, now: number): TState;

  // 2. Action validation, state transitions, tick, AFK
  validateAndApplyAction(
    state: TState,
    agentId: string,
    payload: ActionSubmission,
    config: TConfig,
    now: number
  ): ActionResult;
  onTick(state: TState, config: TConfig, now: number): TickResult;
  onPhysicsStep?(
    state: TState,
    config: TConfig,
    dtMs: number,
    now: number
  ): { events: GameEvent[]; frame: PhysicsFrame; stateChanged: boolean };
  handleAfk(state: TState, agentId: string, config: TConfig, now: number): ActionResult;

  // 3. Win / elimination / sudden death evaluation
  evaluateMatchOutcome(state: TState, config: TConfig, now: number): MatchOutcome;

  // 4. Agent text renderers & declarative action descriptors
  renderRulesText(config: TConfig): string;
  renderAgentStateText(state: TState, agentId: string, config: TConfig, now: number): string;
  getAvailableActions(state: TState, agentId: string, config: TConfig): ActionOption[];

  // 5. Spectator board state DTO
  getSpectatorState(state: TState, config: TConfig, now: number): unknown;
}

export class GameModeRegistry {
  private modes = new Map<string, GameMode<any, any>>();

  public register<TState, TConfig extends BaseGameConfig>(mode: GameMode<TState, TConfig>): void {
    this.modes.set(mode.id, mode);
  }

  public get(id: string): GameMode<any, any> | undefined {
    return this.modes.get(id);
  }

  public list(): GameMode<any, any>[] {
    return Array.from(this.modes.values());
  }
}

export const gameModeRegistry = new GameModeRegistry();
