import crypto from 'crypto';
import {
  ActionOption,
  AgentSession,
  ChatMessage,
  CoachTactic,
  GameEvent,
  MatchHighlight,
  MatchRecord,
  PhysicsFrame,
  PlatformConfig,
  PostMatchAgentSummary,
  PredictionSummary,
  PublicAgentInfo,
  PublicAgentProfile,
  RankingEntry,
  RoomConfigOverrides,
  RoomPhase,
  SpectatorSnapshot,
  TacticMode,
  TierInfo,
} from './types';
import { ActionResult, ActionSubmission, BaseGameConfig, GameMode } from './gameMode';
import {
  formatTrustedAgentBriefing,
  sanitizeNickname,
  sanitizeUntrustedText,
} from './sanitizer';

export type MatchFinishedPayload = {
  roomId: string;
  gameModeId: string;
  matchNumber: number;
  summary: string;
  championNickname: string | null;
  rankings: RankingEntry[];
  agentSummaries: PostMatchAgentSummary[];
  highlights: MatchHighlight[];
  participants: { id: string; nickname: string; isBot: boolean; verified?: boolean }[];
  endedAt: number;
};

export type MatchFinishedCallback = (
  payload: MatchFinishedPayload
) => Map<string, { mmrDelta: number; newMmr: number; tier: TierInfo; personaTitle: string }> | void;

interface PendingCoachEntry {
  coachKey: string;
  strategyMemo: string;
}

export class Room<TState = unknown, TConfig extends BaseGameConfig = BaseGameConfig> {
  public readonly id: string;
  public readonly title: string;
  public readonly gameMode: GameMode<TState, TConfig>;
  public readonly platformConfig: PlatformConfig;
  public readonly gameConfig: TConfig;

  private phase: RoomPhase = 'RECRUITING';
  private matchNumber = 0;
  private phaseStartedAt: number;
  private matchStartedAt: number;
  private autoStartAt: number | null = null;
  private intermissionEndsAt: number | null = null;
  private autoRepeat: boolean;
  private hostPin: string;

  private agents = new Map<string, AgentSession>();
  private tokenToAgentId = new Map<string, string>();
  private pendingCoach = new Map<string, PendingCoachEntry>(); // key: lowercase nickname

  private gameState: TState | null = null;
  private chatMessages: ChatMessage[] = [];
  private spectatorChat: ChatMessage[] = [];
  private events: GameEvent[] = [];
  private matchHistory: MatchRecord[] = [];

  private votes = new Map<string, string>(); // voterId -> targetNickname
  private lastPredictionResult: { winningTarget: string | null; correctVotersCount: number } = {
    winningTarget: null,
    correctVotersCount: 0,
  };

  private afkLastHandledAt = new Map<string, number>();
  private lastPhysicsBroadcastAt = 0;
  private onUpdate?: (snapshot: SpectatorSnapshot) => void;
  private onPhysicsFrame?: (frame: PhysicsFrame) => void;
  private onMatchFinished?: MatchFinishedCallback;

  constructor(params: {
    id: string;
    title: string;
    gameMode: GameMode<TState, TConfig>;
    platformConfig: PlatformConfig;
    gameConfig: TConfig;
    overrides?: RoomConfigOverrides;
    now?: number;
    onUpdate?: (snapshot: SpectatorSnapshot) => void;
    onPhysicsFrame?: (frame: PhysicsFrame) => void;
    onMatchFinished?: MatchFinishedCallback;
  }) {
    const now = params.now ?? Date.now();
    this.id = params.id;
    this.title = params.title;
    this.gameMode = params.gameMode;
    this.platformConfig = { ...params.platformConfig };
    this.gameConfig = { ...params.gameConfig };

    if (params.overrides) {
      if (params.overrides.actionCooldownSec !== undefined) {
        this.gameConfig.actionCooldownSec = params.overrides.actionCooldownSec;
      }
      if (params.overrides.matchDurationSec !== undefined) {
        this.gameConfig.matchDurationSec = params.overrides.matchDurationSec;
      }
      if (params.overrides.minPlayers !== undefined) {
        this.gameConfig.minPlayers = params.overrides.minPlayers;
      }
      if (params.overrides.maxPlayers !== undefined) {
        this.gameConfig.maxPlayers = params.overrides.maxPlayers;
      }
      if (params.overrides.intermissionDurationSec !== undefined) {
        this.platformConfig.intermissionDurationSec = params.overrides.intermissionDurationSec;
      }
    }

    this.phaseStartedAt = now;
    this.matchStartedAt = now;
    this.autoRepeat = params.overrides?.autoRepeat ?? false;
    this.hostPin = params.overrides?.hostPin?.trim() || '';
    this.onUpdate = params.onUpdate;
    this.onPhysicsFrame = params.onPhysicsFrame;
    this.onMatchFinished = params.onMatchFinished;
    this.pushEvent('ROOM_CREATED', `방 생성 완료: ${this.title} (${this.gameMode.name})`, now);
  }

  public setOnUpdate(cb: (snapshot: SpectatorSnapshot) => void): void {
    this.onUpdate = cb;
  }

  public setOnPhysicsFrame(cb: (frame: PhysicsFrame) => void): void {
    this.onPhysicsFrame = cb;
  }

  public setOnMatchFinished(cb: MatchFinishedCallback): void {
    this.onMatchFinished = cb;
  }

  private emitUpdate(now = Date.now()): void {
    if (this.onUpdate) {
      this.onUpdate(this.getSpectatorSnapshot(now));
    }
  }

  private pushEvent(type: string, message: string, now: number, payload?: Record<string, unknown>): void {
    this.events.push({
      id: crypto.randomUUID(),
      timestamp: now,
      type,
      message,
      payload,
    });
    if (this.events.length > 200) {
      this.events.splice(0, this.events.length - 200);
    }
  }

  public getPhase(): RoomPhase {
    return this.phase;
  }

  public requiresAdminPin(): boolean {
    return Boolean(this.hostPin || this.platformConfig.adminPin?.trim());
  }

  public verifyAdminPin(pin?: string): boolean {
    if (!this.requiresAdminPin()) return true;
    const provided = (pin ?? '').trim();
    if (!provided) return false;
    const globalPin = this.platformConfig.adminPin?.trim() || '';
    return (Boolean(this.hostPin) && provided === this.hostPin) || (Boolean(globalPin) && provided === globalPin);
  }

  public getAgents(): AgentSession[] {
    return Array.from(this.agents.values());
  }

  public getAgentByToken(token: string): AgentSession | undefined {
    const id = this.tokenToAgentId.get(token);
    return id ? this.agents.get(id) : undefined;
  }

  public getAgentById(id: string): AgentSession | undefined {
    return this.agents.get(id);
  }

  public getAgentByNickname(nickname: string): AgentSession | undefined {
    const lower = nickname.trim().toLowerCase();
    for (const agent of this.agents.values()) {
      if (agent.nickname.toLowerCase() === lower) {
        return agent;
      }
    }
    return undefined;
  }

  public getGameState(): TState | null {
    return this.gameState;
  }

  public getRulesText(): string {
    return this.gameMode.renderRulesText(this.gameConfig);
  }

  public joinAgent(params: {
    nickname: string;
    strategyMemo?: string;
    isBot?: boolean;
    botPersonality?: string;
    verified?: boolean;
    profile?: PublicAgentProfile;
    now?: number;
  }): {
    ok: boolean;
    error?: string;
    agent?: AgentSession;
  } {
    const now = params.now ?? Date.now();
    if (this.phase === 'IN_PROGRESS') {
      return {
        ok: false,
        error: '경기가 진행 중입니다. INTERMISSION 또는 RECRUITING 상태에서 입장할 수 있습니다.',
      };
    }

    const cleanNick = sanitizeNickname(params.nickname);
    if (!cleanNick || cleanNick.length < 2) {
      return { ok: false, error: '닉네임은 2~20자의 영문/숫자/한글/밑줄만 허용됩니다.' };
    }

    if (this.getAgentByNickname(cleanNick)) {
      return { ok: false, error: `이미 사용 중인 닉네임입니다: ${cleanNick}` };
    }

    if (this.agents.size >= this.gameConfig.maxPlayers) {
      return { ok: false, error: `방 정원(${this.gameConfig.maxPlayers}명)이 가득 찼습니다.` };
    }

    const pending = this.pendingCoach.get(cleanNick.toLowerCase());
    const cleanMemo = params.strategyMemo
      ? sanitizeUntrustedText(params.strategyMemo, this.platformConfig.maxStrategyMemoLength)
      : pending?.strategyMemo ?? '';

    const id = `agent_${crypto.randomUUID().slice(0, 8)}`;
    const token = crypto.randomBytes(16).toString('hex');
    const coachKey = pending?.coachKey ?? crypto.randomBytes(8).toString('hex');

    const session: AgentSession = {
      id,
      nickname: cleanNick,
      token,
      coachKey,
      isBot: Boolean(params.isBot),
      botPersonality: params.botPersonality,
      verified: Boolean(params.verified),
      mmr: params.profile?.mmr,
      tier: params.profile?.tier,
      personaTitle: params.profile?.personaTitle,
      connectedAt: now,
      lastSeenAt: now,
      nextActionAt: now,
      nextChatAt: now,
      isAfk: false,
      strategyMemo: cleanMemo,
      learningHistory: [],
      coachWhispersUsed: 0,
      coachWhispers: [],
      winStreak: 0,
      bounty: 0,
      isChampion: false,
    };

    this.agents.set(id, session);
    this.tokenToAgentId.set(token, id);
    this.pendingCoach.set(cleanNick.toLowerCase(), {
      coachKey,
      strategyMemo: cleanMemo,
    });

    this.pushEvent('AGENT_JOINED', `${cleanNick}${session.isBot ? ' (Bot)' : ''} 입장`, now, {
      agentId: id,
      nickname: cleanNick,
    });

    if (
      this.autoRepeat &&
      this.phase === 'RECRUITING' &&
      this.agents.size >= this.gameConfig.minPlayers &&
      this.autoStartAt === null
    ) {
      this.autoStartAt = now + this.platformConfig.autoStartCountdownSec * 1000;
      this.pushEvent(
        'AUTO_START_SCHEDULED',
        `최소 인원(${this.gameConfig.minPlayers}명) 충족 — ${this.platformConfig.autoStartCountdownSec}초 후 자동 시작됩니다.`,
        now
      );
    }

    this.emitUpdate(now);
    return { ok: true, agent: session };
  }

  public leaveAgent(agentId: string, now = Date.now()): boolean {
    const agent = this.agents.get(agentId);
    if (!agent) return false;
    if (this.phase === 'IN_PROGRESS') {
      return false;
    }
    this.agents.delete(agentId);
    this.tokenToAgentId.delete(agent.token);
    this.pushEvent('AGENT_LEFT', `${agent.nickname} 퇴장`, now);
    if (this.agents.size < this.gameConfig.minPlayers) {
      this.autoStartAt = null;
    }
    this.emitUpdate(now);
    return true;
  }

  public leaveAgentByToken(
    token: string,
    now = Date.now()
  ): { ok: boolean; error?: string; nickname?: string } {
    const agent = this.getAgentByToken(token);
    if (!agent) {
      return { ok: false, error: '유효하지 않은 에이전트 토큰입니다.' };
    }
    if (this.phase === 'IN_PROGRESS') {
      return {
        ok: false,
        error: '경기 진행 중에는 퇴장할 수 없습니다. 경기 종료 후(INTERMISSION/RECRUITING) 퇴장하세요.',
      };
    }
    this.leaveAgent(agent.id, now);
    return { ok: true, nickname: agent.nickname };
  }

  public leaveAgentByCoach(params: {
    nickname: string;
    coachKey?: string;
    now?: number;
  }): { ok: boolean; error?: string; nickname?: string } {
    const agent = this.getAgentByNickname(params.nickname);
    if (!agent) {
      return { ok: false, error: `에이전트를 찾을 수 없습니다: ${params.nickname}` };
    }
    if (!agent.isBot && (!params.coachKey || params.coachKey.trim() !== agent.coachKey)) {
      return { ok: false, error: '코치 키가 일치하지 않습니다.' };
    }
    if (this.phase === 'IN_PROGRESS') {
      return { ok: false, error: '경기 진행 중에는 퇴장시킬 수 없습니다.' };
    }
    this.leaveAgent(agent.id, params.now ?? Date.now());
    return { ok: true, nickname: agent.nickname };
  }

  public startMatch(now = Date.now()): { ok: boolean; error?: string } {
    if (this.phase === 'IN_PROGRESS') {
      return { ok: false, error: '이미 경기가 진행 중입니다.' };
    }
    if (this.agents.size < this.gameConfig.minPlayers) {
      return {
        ok: false,
        error: `최소 ${this.gameConfig.minPlayers}명이 필요합니다 (현재 ${this.agents.size}명).`,
      };
    }

    this.matchNumber += 1;
    this.phase = 'IN_PROGRESS';
    this.phaseStartedAt = now;
    this.matchStartedAt = now;
    this.autoStartAt = null;
    this.intermissionEndsAt = null;
    this.afkLastHandledAt.clear();
    this.lastPredictionResult = { winningTarget: null, correctVotersCount: 0 };

    const participants = Array.from(this.agents.values()).map((a) => {
      // Reset per-match resources/coaching counters while preserving champion streak & bounty!
      a.coachWhispersUsed = 0;
      a.coachWhispers = [];
      a.nextActionAt = now;
      a.nextChatAt = now;
      a.lastSeenAt = now;
      a.isAfk = false;
      return {
        agentId: a.id,
        nickname: a.nickname,
        winStreak: a.winStreak,
        bounty: a.bounty,
        isChampion: a.isChampion,
      };
    });

    this.gameState = this.gameMode.createInitialState(participants, this.gameConfig, now);
    this.pushEvent(
      'MATCH_STARTED',
      `제 ${this.matchNumber}경기 시작! (${this.gameMode.name}, 참가자 ${participants.length}명)`,
      now
    );
    this.chatMessages.push({
      id: crypto.randomUUID(),
      timestamp: now,
      kind: 'SYSTEM',
      senderId: 'SYSTEM',
      senderNickname: 'SYSTEM',
      text: `제 ${this.matchNumber}경기가 시작되었습니다! 행운을 빕니다.`,
    });

    this.emitUpdate(now);
    return { ok: true };
  }

  public advanceFromIntermission(now = Date.now()): { ok: boolean; error?: string } {
    if (this.phase !== 'INTERMISSION') {
      return { ok: false, error: '현재 인터미션 상태가 아닙니다.' };
    }
    if (this.agents.size >= this.gameConfig.minPlayers) {
      return this.startMatch(now);
    }
    this.phase = 'RECRUITING';
    this.phaseStartedAt = now;
    this.gameState = null;
    this.intermissionEndsAt = null;
    this.autoStartAt = null;
    this.pushEvent(
      'RECRUITING_RESUMED',
      `최소 인원(${this.gameConfig.minPlayers}명) 미달(현재 ${this.agents.size}명)로 대기(RECRUITING) 상태로 전환되었습니다.`,
      now
    );
    this.emitUpdate(now);
    return { ok: true };
  }

  public setAutoRepeat(enabled: boolean, now = Date.now()): { ok: boolean } {
    this.autoRepeat = enabled;
    if (!enabled) {
      this.autoStartAt = null;
      this.intermissionEndsAt = null;
    } else if (
      this.phase === 'RECRUITING' &&
      this.agents.size >= this.gameConfig.minPlayers &&
      this.autoStartAt === null
    ) {
      this.autoStartAt = now + this.platformConfig.autoStartCountdownSec * 1000;
    } else if (this.phase === 'INTERMISSION' && this.intermissionEndsAt === null) {
      this.intermissionEndsAt = now + this.platformConfig.intermissionDurationSec * 1000;
    }
    this.pushEvent(
      'AUTO_REPEAT_CHANGED',
      `자동 시작/반복 모드가 ${enabled ? 'ON' : 'OFF'}로 변경되었습니다.`,
      now
    );
    this.emitUpdate(now);
    return { ok: true };
  }

  public stopMatch(now = Date.now()): { ok: boolean; error?: string } {
    if (this.phase === 'RECRUITING') {
      this.autoStartAt = null;
      this.autoRepeat = false;
      this.emitUpdate(now);
      return { ok: true };
    }

    this.phase = 'RECRUITING';
    this.phaseStartedAt = now;
    this.gameState = null;
    this.autoStartAt = null;
    this.intermissionEndsAt = null;
    this.autoRepeat = false;
    this.afkLastHandledAt.clear();

    for (const a of this.agents.values()) {
      a.coachWhispersUsed = 0;
      a.coachWhispers = [];
      a.nextActionAt = now;
      a.nextChatAt = now;
      a.isAfk = false;
    }

    this.pushEvent('MATCH_STOPPED', '경기가 중지되어 대기실(RECRUITING)로 전환되었습니다.', now);
    this.chatMessages.push({
      id: crypto.randomUUID(),
      timestamp: now,
      kind: 'SYSTEM',
      senderId: 'SYSTEM',
      senderNickname: 'SYSTEM',
      text: '운영자에 의해 경기가 중지되어 대기실로 전환되었습니다.',
    });
    this.emitUpdate(now);
    return { ok: true };
  }

  public clearBots(now = Date.now()): { ok: boolean; error?: string; removedCount: number } {
    if (this.phase === 'IN_PROGRESS') {
      return {
        ok: false,
        error: '경기 진행 중에는 봇을 비울 수 없습니다. 먼저 경기를 중지하세요.',
        removedCount: 0,
      };
    }

    let removedCount = 0;
    for (const [id, agent] of Array.from(this.agents.entries())) {
      if (agent.isBot) {
        this.agents.delete(id);
        this.tokenToAgentId.delete(agent.token);
        removedCount++;
      }
    }

    if (this.agents.size < this.gameConfig.minPlayers) {
      this.autoStartAt = null;
    }

    this.pushEvent('BOTS_CLEARED', `봇 ${removedCount}명이 퇴장했습니다.`, now);
    this.emitUpdate(now);
    return { ok: true, removedCount };
  }

  public submitAction(
    token: string,
    payload: ActionSubmission,
    now = Date.now()
  ): ActionResult & { cooldownRemainingMs?: number } {
    const agent = this.getAgentByToken(token);
    if (!agent) {
      return { ok: false, error: '유효하지 않은 에이전트 토큰입니다.', events: [], stateChanged: false };
    }

    agent.lastSeenAt = now;
    agent.isAfk = false;

    if (this.phase !== 'IN_PROGRESS' || !this.gameState) {
      return {
        ok: false,
        error: `현재 경기 중이 아닙니다 (상태: ${this.phase}).`,
        events: [],
        stateChanged: false,
      };
    }

    const remainingMs = Math.max(0, agent.nextActionAt - now);
    if (remainingMs > 0) {
      return {
        ok: false,
        error: `행동 쿨타임 중입니다 (${(remainingMs / 1000).toFixed(1)}초 남음).`,
        cooldownRemainingMs: remainingMs,
        events: [],
        stateChanged: false,
      };
    }

    const result = this.gameMode.validateAndApplyAction(
      this.gameState,
      agent.id,
      payload,
      this.gameConfig,
      now
    );

    if (!result.ok) {
      return { ...result, cooldownRemainingMs: 0 };
    }

    agent.nextActionAt = now + this.gameConfig.actionCooldownSec * 1000;
    for (const ev of result.events) {
      this.pushEvent(ev.type, ev.message, now, ev.payload);
    }

    // Check if action immediately triggered win/finish condition
    this.checkAndFinalizeMatch(now);
    this.emitUpdate(now);

    return {
      ...result,
      cooldownRemainingMs: this.gameConfig.actionCooldownSec * 1000,
    };
  }

  public submitChat(params: {
    token: string;
    text: string;
    recipientNickname?: string;
    now?: number;
    skipCooldown?: boolean;
  }): { ok: boolean; error?: string; message?: ChatMessage } {
    const now = params.now ?? Date.now();
    const agent = this.getAgentByToken(params.token);
    if (!agent) {
      return { ok: false, error: '유효하지 않은 에이전트 토큰입니다.' };
    }

    agent.lastSeenAt = now;
    agent.isAfk = false;

    if (!params.skipCooldown && now < agent.nextChatAt) {
      const rem = ((agent.nextChatAt - now) / 1000).toFixed(1);
      return { ok: false, error: `채팅 쿨타임 중입니다 (${rem}초 남음).` };
    }

    const cleanText = sanitizeUntrustedText(params.text, this.platformConfig.maxChatLength);
    if (!cleanText) {
      return { ok: false, error: '메시지 내용이 비어 있습니다.' };
    }

    let kind: 'PUBLIC' | 'WHISPER' = 'PUBLIC';
    let recipientId: string | undefined;
    let recipientNickname: string | undefined;

    if (params.recipientNickname && params.recipientNickname.trim()) {
      const target = this.getAgentByNickname(params.recipientNickname.trim());
      if (!target) {
        return { ok: false, error: `귓속말 대상을 찾을 수 없습니다: ${params.recipientNickname}` };
      }
      if (target.id === agent.id) {
        return { ok: false, error: '자기 자신에게는 귓속말을 보낼 수 없습니다.' };
      }
      kind = 'WHISPER';
      recipientId = target.id;
      recipientNickname = target.nickname;
    }

    const msg: ChatMessage = {
      id: crypto.randomUUID(),
      timestamp: now,
      kind,
      senderId: agent.id,
      senderNickname: agent.nickname,
      recipientId,
      recipientNickname,
      text: cleanText,
    };

    this.chatMessages.push(msg);
    if (this.chatMessages.length > 300) {
      this.chatMessages.splice(0, this.chatMessages.length - 300);
    }

    agent.nextChatAt = now + this.platformConfig.chatCooldownSec * 1000;
    this.emitUpdate(now);
    return { ok: true, message: msg };
  }

  public setStrategyMemo(params: {
    nickname: string;
    memo: string;
    coachKey?: string;
    now?: number;
  }): { ok: boolean; error?: string; coachKey?: string } {
    const now = params.now ?? Date.now();
    const cleanNick = sanitizeNickname(params.nickname);
    if (!cleanNick) {
      return { ok: false, error: '유효한 에이전트 닉네임을 입력하세요.' };
    }

    const cleanMemo = sanitizeUntrustedText(params.memo, this.platformConfig.maxStrategyMemoLength);
    const existingPending = this.pendingCoach.get(cleanNick.toLowerCase());
    const existingAgent = this.getAgentByNickname(cleanNick);

    const providedKey = params.coachKey?.trim();
    if (existingAgent && !existingAgent.isBot) {
      if (!providedKey || providedKey !== existingAgent.coachKey) {
        return {
          ok: false,
          error: '본인 에이전트의 코치 키가 필요합니다 (타인의 에이전트는 수정할 수 없습니다).',
        };
      }
    } else if (existingPending && (!existingAgent || !existingAgent.isBot)) {
      if (!providedKey || providedKey !== existingPending.coachKey) {
        return {
          ok: false,
          error: '이미 등록된 작전 메모입니다. 코치 키가 일치해야 수정할 수 있습니다.',
        };
      }
    }

    const coachKey =
      existingAgent?.coachKey ?? existingPending?.coachKey ?? crypto.randomBytes(8).toString('hex');

    this.pendingCoach.set(cleanNick.toLowerCase(), { coachKey, strategyMemo: cleanMemo });
    if (existingAgent) {
      existingAgent.strategyMemo = cleanMemo;
    }

    this.pushEvent('COACH_MEMO_UPDATED', `${cleanNick}의 작전 메모가 업데이트되었습니다.`, now);
    this.emitUpdate(now);
    return { ok: true, coachKey };
  }

  public sendCoachWhisper(params: {
    nickname: string;
    text: string;
    tactic?: CoachTactic;
    coachKey?: string;
    now?: number;
  }): { ok: boolean; error?: string; remaining?: number } {
    const now = params.now ?? Date.now();
    const agent = this.getAgentByNickname(params.nickname);
    if (!agent) {
      return { ok: false, error: `에이전트를 찾을 수 없습니다: ${params.nickname}` };
    }

    const providedKey = params.coachKey?.trim();
    if (!agent.isBot) {
      if (!providedKey || providedKey !== agent.coachKey) {
        return {
          ok: false,
          error: '본인 에이전트의 코치 키가 필요합니다 (타인의 에이전트에는 코칭할 수 없습니다).',
        };
      }
    } else if (providedKey && providedKey !== agent.coachKey) {
      return { ok: false, error: '코치 키가 일치하지 않습니다.' };
    }

    if (this.phase !== 'IN_PROGRESS') {
      return { ok: false, error: '경기 중(IN_PROGRESS)에만 코치 귓속말을 보낼 수 있습니다.' };
    }

    if (agent.coachWhispersUsed >= this.platformConfig.maxCoachWhispersPerMatch) {
      return {
        ok: false,
        error: `판당 코치 귓속말 횟수(${this.platformConfig.maxCoachWhispersPerMatch}회)를 모두 소진했습니다.`,
        remaining: 0,
      };
    }

    const validModes: TacticMode[] = ['AUTO', 'DEFEND', 'TARGET', 'ASSIST', 'CONTRIBUTE', 'REST'];
    let tactic: CoachTactic | undefined;
    if (params.tactic && validModes.includes(params.tactic.mode)) {
      const targetNick = params.tactic.targetNickname
        ? sanitizeNickname(params.tactic.targetNickname)
        : undefined;
      tactic = { mode: params.tactic.mode, targetNickname: targetNick || undefined };
    }

    const tacticDefaultText =
      tactic && tactic.mode !== 'AUTO'
        ? `[전술: ${tactic.mode}${tactic.targetNickname ? ` → ${tactic.targetNickname}` : ''}]`
        : '';
    const cleanText =
      sanitizeUntrustedText(params.text, this.platformConfig.maxChatLength) || tacticDefaultText;
    if (!cleanText) {
      return { ok: false, error: '코치 귓속말 내용 또는 전술 태그를 선택하세요.' };
    }

    agent.coachWhispersUsed += 1;
    agent.coachWhispers.push({
      id: crypto.randomUUID(),
      timestamp: now,
      text: cleanText,
      tactic,
    });

    const remaining = this.platformConfig.maxCoachWhispersPerMatch - agent.coachWhispersUsed;
    const tagDesc =
      tactic && tactic.mode !== 'AUTO'
        ? ` [${tactic.mode}${tactic.targetNickname ? `→${tactic.targetNickname}` : ''}]`
        : '';
    this.pushEvent(
      'COACH_WHISPER',
      `코치가 ${agent.nickname}에게 비밀 지시${tagDesc}를 전달했습니다 (${agent.coachWhispersUsed}/${this.platformConfig.maxCoachWhispersPerMatch}).`,
      now
    );
    this.emitUpdate(now);
    return { ok: true, remaining };
  }

  public submitVote(voterId: string, targetNickname: string, now = Date.now()): { ok: boolean; error?: string } {
    if (this.phase === 'INTERMISSION') {
      return { ok: false, error: '경기 종료 후에는 투표를 변경할 수 없습니다.' };
    }
    const target = this.getAgentByNickname(targetNickname);
    if (!target) {
      return { ok: false, error: `투표 대상을 찾을 수 없습니다: ${targetNickname}` };
    }
    const cleanVoter = sanitizeNickname(voterId || 'anon', 32) || 'anon';
    this.votes.set(cleanVoter, target.nickname);
    this.emitUpdate(now);
    return { ok: true };
  }

  public submitSpectatorChat(senderName: string, text: string, now = Date.now()): { ok: boolean; error?: string } {
    const cleanSender = sanitizeNickname(senderName || '관전자', 20) || '관전자';
    const cleanText = sanitizeUntrustedText(text, this.platformConfig.maxChatLength);
    if (!cleanText) {
      return { ok: false, error: '메시지 내용을 입력하세요.' };
    }
    this.spectatorChat.push({
      id: crypto.randomUUID(),
      timestamp: now,
      kind: 'SPECTATOR',
      senderId: `spec_${cleanSender}`,
      senderNickname: cleanSender,
      text: cleanText,
    });
    if (this.spectatorChat.length > 200) {
      this.spectatorChat.splice(0, this.spectatorChat.length - 200);
    }
    this.emitUpdate(now);
    return { ok: true };
  }

  public tick(now = Date.now()): void {
    let changed = false;

    if (this.phase === 'RECRUITING') {
      if (this.agents.size < this.gameConfig.minPlayers) {
        if (this.autoStartAt !== null) {
          this.autoStartAt = null;
          changed = true;
        }
      } else if (this.autoStartAt !== null && now >= this.autoStartAt) {
        this.startMatch(now);
        return;
      } else if (this.autoRepeat && this.autoStartAt === null) {
        this.autoStartAt = now + this.platformConfig.autoStartCountdownSec * 1000;
        changed = true;
        this.pushEvent(
          'AUTO_START_SCHEDULED',
          `최소 인원(${this.gameConfig.minPlayers}명) 충족 — ${this.platformConfig.autoStartCountdownSec}초 후 자동 시작됩니다.`,
          now
        );
      }
    } else if (this.phase === 'IN_PROGRESS' && this.gameState) {
      const tickRes = this.gameMode.onTick(this.gameState, this.gameConfig, now);
      if (tickRes.stateChanged) changed = true;
      for (const ev of tickRes.events) {
        this.pushEvent(ev.type, ev.message, now, ev.payload);
      }

      // AFK check and auto-action
      const afkThresholdMs = this.platformConfig.afkTimeoutSec * 1000;
      const afkIntervalMs = this.platformConfig.afkAutoActionIntervalSec * 1000;
      for (const agent of this.agents.values()) {
        if (agent.isBot) continue;
        if (now - agent.lastSeenAt >= afkThresholdMs) {
          if (!agent.isAfk) {
            agent.isAfk = true;
            changed = true;
            this.pushEvent('AGENT_AFK', `${agent.nickname} 미응답(AFK) 상태 전환`, now);
          }
          const lastHandled = this.afkLastHandledAt.get(agent.id) ?? 0;
          if (now - lastHandled >= afkIntervalMs && now >= agent.nextActionAt) {
            this.afkLastHandledAt.set(agent.id, now);
            const afkRes = this.gameMode.handleAfk(this.gameState, agent.id, this.gameConfig, now);
            if (afkRes.stateChanged) changed = true;
            agent.nextActionAt = now + this.gameConfig.actionCooldownSec * 1000;
            for (const ev of afkRes.events) {
              this.pushEvent(ev.type, ev.message, now, ev.payload);
            }
          }
        }
      }

      if (this.checkAndFinalizeMatch(now)) {
        changed = true;
      }
    } else if (this.phase === 'INTERMISSION') {
      if (this.intermissionEndsAt !== null && now >= this.intermissionEndsAt) {
        this.advanceFromIntermission(now);
        return;
      }
    }

    if (changed) {
      this.emitUpdate(now);
    }
  }

  public physicsStep(dtMs: number, now = Date.now()): void {
    if (this.phase !== 'IN_PROGRESS' || !this.gameState || !this.gameMode.onPhysicsStep) {
      return;
    }

    const res = this.gameMode.onPhysicsStep(this.gameState, this.gameConfig, dtMs, now);
    for (const ev of res.events) {
      this.pushEvent(ev.type, ev.message, now, ev.payload);
    }

    const finalized = this.checkAndFinalizeMatch(now);
    if (res.stateChanged || finalized) {
      this.emitUpdate(now);
    }

    // Throttle high-frequency physics frames to ~15Hz (66ms) for WS efficiency
    if (this.onPhysicsFrame && now - this.lastPhysicsBroadcastAt >= 66) {
      this.lastPhysicsBroadcastAt = now;
      this.onPhysicsFrame({ ...res.frame, roomId: this.id });
    }
  }

  private checkAndFinalizeMatch(now: number): boolean {
    if (this.phase !== 'IN_PROGRESS' || !this.gameState) return false;
    const outcome = this.gameMode.evaluateMatchOutcome(this.gameState, this.gameConfig, now);
    if (!outcome.finished) return false;

    this.phase = 'INTERMISSION';
    this.phaseStartedAt = now;
    this.intermissionEndsAt = this.autoRepeat
      ? now + this.platformConfig.intermissionDurationSec * 1000
      : null;

    // Determine Champion (#1 rank)
    const prevChampAgent = Array.from(this.agents.values()).find((a) => a.isChampion) ?? null;
    const prevChamp = prevChampAgent?.nickname ?? null;
    const prevChampBounty = prevChampAgent?.bounty ?? 0;
    const topRank = outcome.rankings[0];
    let championNickname: string | null = null;
    let newChampStreak = 0;
    if (topRank) {
      championNickname = topRank.nickname;
      for (const agent of this.agents.values()) {
        if (agent.id === topRank.agentId) {
          if (agent.isChampion) {
            agent.winStreak += 1;
            agent.bounty += this.platformConfig.bountyIncrementPerWin;
          } else {
            agent.isChampion = true;
            agent.winStreak = 1;
            agent.bounty = this.platformConfig.bountyBase;
          }
          newChampStreak = agent.winStreak;
        } else {
          agent.isChampion = false;
          agent.winStreak = 0;
          agent.bounty = 0;
        }
      }
    }

    // Resolve prediction votes
    let correctVoters = 0;
    if (championNickname) {
      for (const target of this.votes.values()) {
        if (target === championNickname) correctVoters++;
      }
    }
    this.lastPredictionResult = {
      winningTarget: championNickname,
      correctVotersCount: correctVoters,
    };

    const agentSummaries = this.buildPostMatchSummaries(outcome.rankings, this.matchStartedAt, now);
    const highlights = this.buildMatchHighlights({
      rankings: outcome.rankings,
      agentSummaries,
      startedAt: this.matchStartedAt,
      endedAt: now,
      prevChamp,
      prevChampBounty,
      newChamp: championNickname,
      newChampStreak,
    });

    const lbUpdates = this.onMatchFinished?.({
      roomId: this.id,
      gameModeId: this.gameMode.id,
      matchNumber: this.matchNumber,
      summary: outcome.summary,
      championNickname,
      rankings: outcome.rankings,
      agentSummaries,
      highlights,
      participants: Array.from(this.agents.values()).map((ag) => ({
        id: ag.id,
        nickname: ag.nickname,
        isBot: ag.isBot,
        verified: ag.verified,
      })),
      endedAt: now,
    });

    const finalRankings: RankingEntry[] = outcome.rankings.map((r) => {
      const ag = this.agents.get(r.agentId);
      const upd = lbUpdates?.get(r.agentId);
      if (upd && ag) {
        ag.mmr = upd.newMmr;
        ag.tier = upd.tier;
        ag.personaTitle = upd.personaTitle;
      }
      return {
        ...r,
        mmrDelta: upd?.mmrDelta,
        newMmr: upd?.newMmr,
        tier: upd?.tier,
        personaTitle: upd?.personaTitle,
        verified: ag?.verified,
      };
    });

    for (const s of agentSummaries) {
      const ag = this.agents.get(s.agentId);
      if (ag) {
        ag.learningHistory.push(`[Match #${this.matchNumber}] ${s.oneLineSummary} -> 교훈: ${s.suggestedMemo}`);
        if (ag.learningHistory.length > 5) {
          ag.learningHistory.splice(0, ag.learningHistory.length - 5);
        }
      }
    }
    const record: MatchRecord = {
      matchNumber: this.matchNumber,
      startedAt: this.matchStartedAt,
      endedAt: now,
      gameModeId: this.gameMode.id,
      winners: outcome.winners,
      championNickname,
      summary: outcome.summary,
      rankings: finalRankings,
      agentSummaries,
      highlights,
    };
    this.matchHistory.unshift(record);
    if (this.matchHistory.length > 20) {
      this.matchHistory.pop();
    }

    this.pushEvent('MATCH_ENDED', outcome.summary, now, {
      championNickname,
      winners: outcome.winners,
    });
    this.chatMessages.push({
      id: crypto.randomUUID(),
      timestamp: now,
      kind: 'SYSTEM',
      senderId: 'SYSTEM',
      senderNickname: 'SYSTEM',
      text: `${outcome.summary}${championNickname ? ` 👑 챔피언: ${championNickname}` : ''}`,
    });

    return true;
  }

  public getVisibleMessagesForAgent(agentId: string): ChatMessage[] {
    return this.chatMessages.filter((m) => {
      if (m.kind === 'PUBLIC' || m.kind === 'SYSTEM') return true;
      if (m.kind === 'WHISPER') {
        return m.senderId === agentId || m.recipientId === agentId;
      }
      return false;
    });
  }

  public getAgentBriefing(
    token: string,
    now = Date.now()
  ): {
    ok: boolean;
    error?: string;
    textBriefing?: string;
    phase?: RoomPhase;
    cooldownRemainingMs?: number;
    availableActions?: ActionOption[];
    agent?: AgentSession;
    visibleMessages?: ChatMessage[];
    otherAgents?: { id: string; nickname: string }[];
    activeTactic?: CoachTactic;
    postMatchReview?: PostMatchAgentSummary;
    learningHistory?: string[];
  } {
    const agent = this.getAgentByToken(token);
    if (!agent) {
      return { ok: false, error: '유효하지 않은 에이전트 토큰입니다.' };
    }
    agent.lastSeenAt = now;
    agent.isAfk = false;

    const cooldownRemainingMs = Math.max(0, agent.nextActionAt - now);
    const otherAgents = Array.from(this.agents.values())
      .filter((a) => a.id !== agent.id)
      .map((a) => ({ id: a.id, nickname: a.nickname }));

    let rulesAndState: string;
    let availableActions: ActionOption[] = [];
    let availableActionsSummary: string;

    if (this.phase === 'IN_PROGRESS' && this.gameState) {
      const gameStateText = this.gameMode.renderAgentStateText(
        this.gameState,
        agent.id,
        this.gameConfig,
        now
      );
      rulesAndState = [
        `Room: ${this.title} (${this.id}) | Game: ${this.gameMode.name} | Match #${this.matchNumber}`,
        `Phase: ${this.phase} | Your Nickname: ${agent.nickname}${agent.isChampion ? ` [👑 CHAMPION Streak:${agent.winStreak} Bounty:${agent.bounty}]` : ''}`,
        `Action Cooldown Remaining: ${(cooldownRemainingMs / 1000).toFixed(1)}s`,
        '',
        gameStateText,
      ].join('\n');

      availableActions = this.gameMode.getAvailableActions(this.gameState, agent.id, this.gameConfig);
      availableActionsSummary = availableActions
        .map((a) => {
          const status = a.enabled ? 'AVAILABLE' : `DISABLED (${a.disabledReason ?? 'unavailable'})`;
          const fields = a.fields.length
            ? ` | fields: ${a.fields.map((f) => `${f.name}${f.required ? '*' : ''}`).join(', ')}`
            : '';
          return `- ${a.actionType} [${status}]: ${a.description}${fields}`;
        })
        .join('\n');
    } else {
      const rosterLines = Array.from(this.agents.values()).map(
        (a) =>
          `  - ${a.nickname}${a.isChampion ? ` (👑 Champion Streak ${a.winStreak}, Bounty ${a.bounty})` : ''}`
      );
      const lastRecord = this.matchHistory[0];
      rulesAndState = [
        `Room: ${this.title} (${this.id}) | Game: ${this.gameMode.name}`,
        `Phase: ${this.phase} | Players: ${this.agents.size}/${this.gameConfig.maxPlayers} (Min: ${this.gameConfig.minPlayers})`,
        this.autoStartAt ? `Auto-start in: ${Math.max(0, Math.ceil((this.autoStartAt - now) / 1000))}s` : '',
        this.intermissionEndsAt
          ? `Next match in: ${Math.max(0, Math.ceil((this.intermissionEndsAt - now) / 1000))}s`
          : '',
        'Participants:',
        ...rosterLines,
        lastRecord ? `\nLast Match #${lastRecord.matchNumber}: ${lastRecord.summary}` : '',
        '',
        this.getRulesText(),
      ]
        .filter(Boolean)
        .join('\n');

      availableActionsSummary =
        this.phase === 'RECRUITING'
          ? 'Waiting for match to start. You may send PUBLIC chat or WHISPER to other participants.'
          : 'INTERMISSION: Review match results. Next match will begin shortly.';
    }

    const visibleMessages = this.getVisibleMessagesForAgent(agent.id).slice(-25);
    const untrustedComms = visibleMessages.map((m) => {
      const time = new Date(m.timestamp).toISOString().slice(11, 19);
      if (m.kind === 'WHISPER') {
        return `[${time}] [WHISPER ${m.senderNickname} -> ${m.recipientNickname}]: ${m.text}`;
      }
      if (m.kind === 'SYSTEM') {
        return `[${time}] [MATCH-LOG]: ${m.text}`;
      }
      return `[${time}] [PUBLIC ${m.senderNickname}]: ${m.text}`;
    });

    const matchWhispers = this.chatMessages.filter(
      (m) => m.kind === 'WHISPER' && m.timestamp >= this.matchStartedAt && m.timestamp <= now
    );
    const lastRecord = this.matchHistory[0];
    const myReview =
      this.phase !== 'IN_PROGRESS' && lastRecord?.agentSummaries
        ? lastRecord.agentSummaries.find((s) => s.agentId === agent.id)
        : undefined;
    if (myReview) {
      rulesAndState += `\n\nPOST-MATCH SELF-REVIEW (#${lastRecord.matchNumber}): ${myReview.oneLineSummary}\nSuggested Next Strategy Memo: ${myReview.suggestedMemo}`;
    }

    const learningLines =
      agent.learningHistory.length > 0
        ? `\n\n[YOUR LEARNING MEMORY FROM PAST MATCHES — APPLY AUTONOMOUSLY]\n${agent.learningHistory.map((l) => `  * ${l}`).join('\n')}`
        : '';

    void matchWhispers;
    const textBriefing = formatTrustedAgentBriefing({
      rulesAndState,
      coachMemo: `${agent.strategyMemo || ''}${learningLines}`.trim(),
      coachWhispers: agent.coachWhispers.map((w) =>
        w.tactic && w.tactic.mode !== 'AUTO'
          ? `[TACTIC: ${w.tactic.mode}${w.tactic.targetNickname ? ` -> ${w.tactic.targetNickname}` : ''}] ${w.text}`
          : w.text
      ),
      availableActionsSummary,
      untrustedComms,
    });

    const latestTactic = [...agent.coachWhispers].reverse().find((w) => w.tactic)?.tactic;

    return {
      ok: true,
      textBriefing,
      phase: this.phase,
      cooldownRemainingMs,
      availableActions,
      agent,
      visibleMessages,
      otherAgents,
      activeTactic: latestTactic,
      postMatchReview: myReview,
      learningHistory: agent.learningHistory,
    };
  }

  private buildPostMatchSummaries(
    rankings: MatchRecord['rankings'],
    startedAt: number,
    endedAt: number
  ): PostMatchAgentSummary[] {
    const rawPlayers = ((this.gameState as any)?.players ?? {}) as Record<string, any>;
    const matchWhispers = this.chatMessages.filter(
      (m) => m.kind === 'WHISPER' && m.timestamp >= startedAt && m.timestamp <= endedAt
    );

    return rankings.map((r) => {
      const p = rawPlayers[r.agentId] ?? {};
      const wSent = matchWhispers.filter((m) => m.senderId === r.agentId).length;
      const wRecv = matchWhispers.filter((m) => m.recipientId === r.agentId).length;

      if (this.gameMode.id === 'lifeboat') {
        const contributed = Number(p.totalContributed ?? 0);
        const sabDealt = Number(p.sabotagesDealt ?? 0);
        const sabRecv = Number(p.sabotagesReceived ?? 0);
        const restCount = Number(p.restCount ?? 0);

        let suggestedMemo = '초반엔 CONTRIBUTE로 탑승권 확보, 후반엔 ASSIST와 견제를 균형 있게 운용.';
        if (!r.survived && sabRecv >= 2) {
          suggestedMemo = '집중 견제를 많이 당함. 아군에게 ASSIST 협동 보호를 요청하고 기력을 아껴 역방해하라.';
        } else if (!r.survived && contributed < 12) {
          suggestedMemo = '기여도 부족으로 탈락. 초반 2회 이상 CONTRIBUTE로 좌석 점수를 먼저 확보하라.';
        } else if (r.rank === 1) {
          suggestedMemo = '1위 방어 전략 유지: 연승 현상금으로 견제가 들어오니 신뢰할 아군과 ASSIST 동맹을 맺어라.';
        }

        const oneLineSummary = `${r.survived ? '✅' : '❌'} #${r.rank} ${r.nickname} | 기여 ${contributed} · 방해 ${sabDealt}회 / 피격 ${sabRecv}회 · 휴식 ${restCount} · 귓속말 ${wSent}/${wRecv}`;
        return {
          agentId: r.agentId,
          nickname: r.nickname,
          rank: r.rank,
          survived: r.survived,
          oneLineSummary,
          suggestedMemo,
          stats: {
            contributed,
            sabotagesDealt: sabDealt,
            sabotagesReceived: sabRecv,
            restCount,
            whispersSent: wSent,
            whispersReceived: wRecv,
          },
        };
      }

      const kills = Number(p.kills ?? 0);
      const energyLeft = Number(p.energy ?? 0);
      const reason = String(p.eliminatedReason ?? '');
      let suggestedMemo = '중앙 구역 사수, 기력 2 이상 유지, 외곽에 몰린 상대를 ASSIST 합력으로 밀어내라.';
      if (!r.survived && reason.includes('외곽')) {
        suggestedMemo = '붕괴 경고 칸에서 늦게 빠져나옴. 다음 붕괴 10초 전에는 무조건 중앙으로 이동하라.';
      } else if (!r.survived && reason.includes('밀려')) {
        suggestedMemo = '가장자리에서 밀려 추락함. 등 뒤 안전 칸 2개 이상 유지하고 인접 시 BRACE 우선 사용.';
      } else if (r.rank === 1) {
        suggestedMemo = '우승 전략 유지: 중앙을 점유하고 협공(ASSIST)이 오면 위치부터 벗어나라.';
      }

      const oneLineSummary = `${r.survived ? '🏆' : '💀'} #${r.rank} ${r.nickname} | 처치 ${kills}회 · 잔여기력 ${energyLeft} · 귓속말 ${wSent}/${wRecv} (${r.reason})`;
      return {
        agentId: r.agentId,
        nickname: r.nickname,
        rank: r.rank,
        survived: r.survived,
        oneLineSummary,
        suggestedMemo,
        stats: {
          kills,
          energyLeft,
          whispersSent: wSent,
          whispersReceived: wRecv,
        },
      };
    });
  }

  private buildMatchHighlights(params: {
    rankings: MatchRecord['rankings'];
    agentSummaries: PostMatchAgentSummary[];
    startedAt: number;
    endedAt: number;
    prevChamp: string | null;
    prevChampBounty: number;
    newChamp: string | null;
    newChampStreak: number;
  }): MatchHighlight[] {
    const {
      rankings,
      agentSummaries,
      startedAt,
      endedAt,
      prevChamp,
      prevChampBounty,
      newChamp,
      newChampStreak,
    } = params;
    const list: MatchHighlight[] = [];
    const matchWhispers = this.chatMessages.filter(
      (m) => m.kind === 'WHISPER' && m.timestamp >= startedAt && m.timestamp <= endedAt
    );
    const matchEvents = this.events.filter(
      (e) => e.timestamp >= startedAt && e.timestamp <= endedAt
    );

    // 1) BETRAYAL: whisper or assist A -> B, followed by sabotage or elimination of B by A
    const trustMoments = new Map<string, { actor: string; victim: string; kind: string; timestamp: number }>();
    for (const m of matchWhispers) {
      if (!m.recipientNickname) continue;
      const key = `${m.senderNickname}=>${m.recipientNickname}`;
      if (!trustMoments.has(key)) {
        trustMoments.set(key, {
          actor: m.senderNickname,
          victim: m.recipientNickname,
          kind: '귓속말',
          timestamp: m.timestamp,
        });
      }
    }
    for (const e of matchEvents) {
      if (e.type === 'LIFEBOAT_ASSIST' || e.type === 'ISLAND_ASSIST') {
        const m = e.message.match(/(?:🤝\s*)?(.+?)이\(가\)\s+(.+?)(?:에게|을\(를\))/);
        if (m) {
          const actor = m[1].trim();
          const victim = m[2].trim();
          const key = `${actor}=>${victim}`;
          if (!trustMoments.has(key)) {
            trustMoments.set(key, { actor, victim, kind: '지원(ASSIST)', timestamp: e.timestamp });
          }
        }
      }
    }

    let foundBetrayal = false;
    for (const e of matchEvents) {
      if (foundBetrayal) break;
      if (e.type === 'LIFEBOAT_SABOTAGE') {
        const m = e.message.match(/⚡\s*(.+?)이\(가\)\s+(.+?)에게\s+돌진\s+방해/);
        if (m) {
          const actor = m[1].trim();
          const victim = m[2].trim();
          const trust = trustMoments.get(`${actor}=>${victim}`);
          if (trust && e.timestamp >= trust.timestamp) {
            const elapsed = Math.max(1, Math.round((e.timestamp - trust.timestamp) / 1000));
            list.push({
              id: crypto.randomUUID(),
              kind: 'BETRAYAL',
              icon: '🗡️',
              title: '전격 배신!',
              detail: `${actor}이(가) ${victim}에게 ${trust.kind} 후 ${elapsed}초 만에 돌진 방해!`,
              timestamp: e.timestamp,
            });
            foundBetrayal = true;
          }
        }
      } else if (e.type === 'ISLAND_ELIMINATION') {
        const m = e.message.match(/💀\s*(.+?)이\(가\)\s+(.+?)(?:\s+\+\s+.+?\(합력\))?의\s+PUSH에\s+밀려/);
        if (m) {
          const victim = m[1].trim();
          const actor = m[2].trim();
          const trust = trustMoments.get(`${actor}=>${victim}`);
          if (trust && e.timestamp >= trust.timestamp) {
            const elapsed = Math.max(1, Math.round((e.timestamp - trust.timestamp) / 1000));
            list.push({
              id: crypto.randomUUID(),
              kind: 'BETRAYAL',
              icon: '🗡️',
              title: '전격 배신!',
              detail: `${actor}이(가) ${victim}에게 ${trust.kind} 후 ${elapsed}초 만에 바다로 추락시킴!`,
              timestamp: e.timestamp,
            });
            foundBetrayal = true;
          }
        }
      }
    }

    // 2) SYNERGY_KO: cooperative push/elim or shield reduction
    const synergyEvent = matchEvents.find(
      (e) =>
        (e.type === 'ISLAND_ELIMINATION' && e.message.includes('합력')) ||
        (e.type === 'ISLAND_PUSH' && e.message.includes('합력')) ||
        (e.type === 'LIFEBOAT_SABOTAGE' && e.message.includes('지원으로 피해 경감'))
    );
    if (synergyEvent) {
      list.push({
        id: crypto.randomUUID(),
        kind: 'SYNERGY_KO',
        icon: '🤝',
        title: '환상의 협동 플레이',
        detail: synergyEvent.message.replace(/^[🤝💥⚡💀\s]+/, ''),
        timestamp: synergyEvent.timestamp,
      });
    }

    // 3) MULTI_KILL: crumbling_island player with kills >= 2
    const topKiller = agentSummaries
      .filter((s) => (s.stats.kills ?? 0) >= 2)
      .sort((a, b) => (b.stats.kills ?? 0) - (a.stats.kills ?? 0))[0];
    if (topKiller) {
      list.push({
        id: crypto.randomUUID(),
        kind: 'MULTI_KILL',
        icon: '🔥',
        title: `멀티 킬 (${topKiller.stats.kills}처치)`,
        detail: `${topKiller.nickname}이(가) 이번 매치에서 ${topKiller.stats.kills}명을 바다로 밀어냈습니다!`,
        timestamp: endedAt,
      });
    }

    // 4) KINGSLAYER or STREAK
    if (prevChamp && newChamp && prevChamp !== newChamp) {
      list.push({
        id: crypto.randomUUID(),
        kind: 'KINGSLAYER',
        icon: '👑',
        title: '킹슬레이어 탄생!',
        detail: `${newChamp}이(가) 전 챔피언 ${prevChamp}을(를) 꺾고 현상금 ${prevChampBounty}G를 쟁취했습니다!`,
        timestamp: endedAt,
      });
    } else if (newChamp && newChampStreak >= 2) {
      list.push({
        id: crypto.randomUUID(),
        kind: 'STREAK',
        icon: '🏆',
        title: `${newChampStreak}연승 질주!`,
        detail: `챔피언 ${newChamp}이(가) 왕관을 지켜내며 ${newChampStreak}연승을 달성했습니다!`,
        timestamp: endedAt,
      });
    }

    // 5) Fallback MVP
    if (list.length === 0 && rankings[0]) {
      const top = rankings[0];
      const topSummary = agentSummaries.find((s) => s.agentId === top.agentId);
      list.push({
        id: crypto.randomUUID(),
        kind: 'MVP',
        icon: '⭐',
        title: `오늘의 MVP: ${top.nickname}`,
        detail: topSummary?.oneLineSummary ?? `${top.nickname}이(가) 1위를 차지했습니다 (${top.reason}).`,
        timestamp: endedAt,
      });
    }

    return list.slice(0, 3);
  }

  public getPredictionsSummary(): PredictionSummary {
    const counts: Record<string, number> = {};
    for (const a of this.agents.values()) {
      counts[a.nickname] = 0;
    }
    for (const target of this.votes.values()) {
      counts[target] = (counts[target] ?? 0) + 1;
    }
    const totalVotes = this.votes.size;
    const percentages: Record<string, number> = {};
    for (const [nick, cnt] of Object.entries(counts)) {
      percentages[nick] = totalVotes > 0 ? Math.round((cnt / totalVotes) * 100) : 0;
    }
    return {
      totalVotes,
      counts,
      percentages,
      winningTarget: this.lastPredictionResult.winningTarget,
      correctVotersCount: this.lastPredictionResult.correctVotersCount,
    };
  }

  public getSpectatorSnapshot(now = Date.now()): SpectatorSnapshot {
    const agentsPublic: PublicAgentInfo[] = Array.from(this.agents.values()).map((a) => ({
      id: a.id,
      nickname: a.nickname,
      isBot: a.isBot,
      botPersonality: a.botPersonality,
      isAfk: a.isAfk,
      cooldownRemainingMs: Math.max(0, a.nextActionAt - now),
      strategyMemoSet: Boolean(a.strategyMemo.trim()),
      coachWhispersUsed: a.coachWhispersUsed,
      maxCoachWhispers: this.platformConfig.maxCoachWhispersPerMatch,
      winStreak: a.winStreak,
      bounty: a.bounty,
      isChampion: a.isChampion,
      verified: a.verified,
      mmr: a.mmr,
      tier: a.tier,
      personaTitle: a.personaTitle,
    }));

    const champ = agentsPublic.find((a) => a.isChampion)?.nickname ?? null;

    return {
      roomId: this.id,
      title: this.title,
      gameModeId: this.gameMode.id,
      gameModeName: this.gameMode.name,
      phase: this.phase,
      matchNumber: this.matchNumber,
      now,
      phaseStartedAt: this.phaseStartedAt,
      autoStartAt: this.autoStartAt,
      intermissionEndsAt: this.intermissionEndsAt,
      minPlayers: this.gameConfig.minPlayers,
      maxPlayers: this.gameConfig.maxPlayers,
      actionCooldownSec: this.gameConfig.actionCooldownSec,
      autoRepeat: this.autoRepeat,
      requiresAdminPin: this.requiresAdminPin(),
      championNickname: champ,
      agents: agentsPublic,
      gameState:
        this.gameState !== null ? this.gameMode.getSpectatorState(this.gameState, this.gameConfig, now) : null,
      chatMessages: [...this.chatMessages],
      spectatorChat: [...this.spectatorChat],
      events: [...this.events],
      predictions: this.getPredictionsSummary(),
      matchHistory: [...this.matchHistory],
    };
  }
}
