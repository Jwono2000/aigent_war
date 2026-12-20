export type RoomPhase = 'RECRUITING' | 'IN_PROGRESS' | 'INTERMISSION';

export type ChatKind = 'PUBLIC' | 'WHISPER' | 'SYSTEM' | 'SPECTATOR';

export type TacticMode = 'AUTO' | 'DEFEND' | 'TARGET' | 'ASSIST' | 'CONTRIBUTE' | 'REST';

export interface CoachTactic {
  mode: TacticMode;
  targetNickname?: string;
}

export interface CoachWhisper {
  id: string;
  timestamp: number;
  text: string;
  tactic?: CoachTactic;
}

export interface PostMatchAgentSummary {
  agentId: string;
  nickname: string;
  rank: number;
  survived: boolean;
  oneLineSummary: string;
  suggestedMemo: string;
  stats: {
    contributed?: number;
    sabotagesDealt?: number;
    sabotagesReceived?: number;
    restCount?: number;
    kills?: number;
    energyLeft?: number;
    whispersSent: number;
    whispersReceived: number;
  };
}

export interface TierInfo {
  id: 'UNRANKED' | 'BRONZE' | 'SILVER' | 'GOLD' | 'PLATINUM' | 'DIAMOND' | 'GRANDMASTER';
  label: string;
  icon: string;
  color: string;
}

export interface PublicAgentProfile {
  nickname: string;
  ownerLabel: string;
  isRegistered: boolean;
  isBot: boolean;
  mmr: number;
  peakMmr: number;
  tier: TierInfo;
  personaTitle: string;
  matchesPlayed: number;
  wins: number;
  winRate: number;
  survivedCount: number;
  totalKills: number;
  totalContributed: number;
  totalSabotages: number;
  totalWhispers: number;
  betrayals: number;
  kingslayers: number;
  bestStreak: number;
  currentStreak: number;
  updatedAt: number;
}

export interface StoredMatchLog {
  id: string;
  roomId: string;
  gameModeId: string;
  matchNumber: number;
  summary: string;
  championNickname: string | null;
  highlights: MatchHighlight[];
  rankings: RankingEntry[];
  endedAt: number;
}

export interface AgentSession {
  id: string;
  nickname: string;
  token: string;
  coachKey: string;
  isBot: boolean;
  botPersonality?: string;
  verified?: boolean;
  mmr?: number;
  tier?: TierInfo;
  personaTitle?: string;
  connectedAt: number;
  lastSeenAt: number;
  nextActionAt: number;
  nextChatAt: number;
  isAfk: boolean;
  strategyMemo: string;
  learningHistory: string[];
  coachWhispersUsed: number;
  coachWhispers: CoachWhisper[];
  winStreak: number;
  bounty: number;
  isChampion: boolean;
}

export interface ChatMessage {
  id: string;
  timestamp: number;
  kind: ChatKind;
  senderId: string;
  senderNickname: string;
  recipientId?: string;
  recipientNickname?: string;
  text: string;
}

export interface GameEvent {
  id: string;
  timestamp: number;
  type: string;
  message: string;
  payload?: Record<string, unknown>;
}

export interface ActionFieldOption {
  value: string;
  label: string;
}

export interface ActionFieldDescriptor {
  name: string;
  label: string;
  type: 'select' | 'text' | 'number';
  options?: ActionFieldOption[];
  required?: boolean;
  placeholder?: string;
}

export interface ActionOption {
  actionType: string;
  label: string;
  description: string;
  enabled: boolean;
  disabledReason?: string;
  fields: ActionFieldDescriptor[];
}

export interface RankingEntry {
  agentId: string;
  nickname: string;
  rank: number;
  survived: boolean;
  score: number;
  reason: string;
  mmrDelta?: number;
  newMmr?: number;
  tier?: TierInfo;
  personaTitle?: string;
  verified?: boolean;
}

export interface MatchHighlight {
  id: string;
  kind: 'BETRAYAL' | 'SYNERGY_KO' | 'MULTI_KILL' | 'KINGSLAYER' | 'STREAK' | 'MVP';
  icon: string;
  title: string;
  detail: string;
  timestamp: number;
}

export interface MatchRecord {
  matchNumber: number;
  startedAt: number;
  endedAt: number;
  gameModeId: string;
  winners: string[];
  championNickname: string | null;
  summary: string;
  rankings: RankingEntry[];
  agentSummaries?: PostMatchAgentSummary[];
  highlights?: MatchHighlight[];
}

export interface PredictionSummary {
  totalVotes: number;
  counts: Record<string, number>;
  percentages: Record<string, number>;
  winningTarget?: string | null;
  correctVotersCount?: number;
}

export interface PublicAgentInfo {
  id: string;
  nickname: string;
  isBot: boolean;
  botPersonality?: string;
  isAfk: boolean;
  cooldownRemainingMs: number;
  strategyMemoSet: boolean;
  coachWhispersUsed: number;
  maxCoachWhispers: number;
  winStreak: number;
  bounty: number;
  isChampion: boolean;
  verified?: boolean;
  mmr?: number;
  tier?: TierInfo;
  personaTitle?: string;
}

export interface SpectatorSnapshot {
  roomId: string;
  title: string;
  gameModeId: string;
  gameModeName: string;
  phase: RoomPhase;
  matchNumber: number;
  now: number;
  phaseStartedAt: number;
  autoStartAt: number | null;
  intermissionEndsAt: number | null;
  minPlayers: number;
  maxPlayers: number;
  actionCooldownSec: number;
  autoRepeat: boolean;
  requiresAdminPin: boolean;
  championNickname: string | null;
  agents: PublicAgentInfo[];
  gameState: unknown;
  chatMessages: ChatMessage[];
  spectatorChat: ChatMessage[];
  events: GameEvent[];
  predictions: PredictionSummary;
  matchHistory: MatchRecord[];
}

export interface PlatformConfig {
  port: number;
  defaultActionCooldownSec: number;
  chatCooldownSec: number;
  afkTimeoutSec: number;
  afkAutoActionIntervalSec: number;
  intermissionDurationSec: number;
  autoStartCountdownSec: number;
  maxCoachWhispersPerMatch: number;
  maxStrategyMemoLength: number;
  maxChatLength: number;
  bountyBase: number;
  bountyIncrementPerWin: number;
  maxRooms: number;
  adminPin?: string;
}

export interface RoomConfigOverrides {
  actionCooldownSec?: number;
  matchDurationSec?: number;
  minPlayers?: number;
  maxPlayers?: number;
  intermissionDurationSec?: number;
  autoRepeat?: boolean;
  hostPin?: string;
}

export interface PhysicsBodySnapshot {
  id: string;
  nickname: string;
  symbol?: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  angle: number;
  radius: number;
  mass: number;
  bracing: boolean;
  alive: boolean;
  falling: boolean;
  intentType?: string;
  assistTargetId?: string;
  energy?: number;
  seatScore?: number;
  rank?: number;
  inSeat?: boolean;
}

export interface PhysicsImpact {
  id: string;
  x: number;
  y: number;
  intensity: number;
  kind: 'COLLISION' | 'SYNERGY' | 'SPLASH' | 'SABOTAGE' | 'CONTRIBUTE';
  actorId?: string;
  targetId?: string;
  label?: string;
  timestamp: number;
}

export interface PhysicsFrame {
  roomId?: string;
  now: number;
  bodies: PhysicsBodySnapshot[];
  impacts: PhysicsImpact[];
  gauge?: number;
  safeMin?: number;
  safeMax?: number;
}
