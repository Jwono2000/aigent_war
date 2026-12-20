export type RoomPhase = 'RECRUITING' | 'IN_PROGRESS' | 'INTERMISSION';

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

export interface PublicAgentInfo {
  id: string;
  nickname: string;
  isBot: boolean;
  botPersonality?: string;
  verified?: boolean;
  mmr?: number;
  tier?: TierInfo;
  personaTitle?: string;
  isAfk: boolean;
  cooldownRemainingMs: number;
  strategyMemoSet: boolean;
  coachWhispersUsed: number;
  maxCoachWhispers: number;
  winStreak: number;
  bounty: number;
  isChampion: boolean;
}

export interface ChatMessage {
  id: string;
  timestamp: number;
  kind: 'PUBLIC' | 'WHISPER' | 'SYSTEM' | 'SPECTATOR';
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

export type TacticMode = 'AUTO' | 'DEFEND' | 'TARGET' | 'ASSIST' | 'CONTRIBUTE' | 'REST';

export interface CoachTactic {
  mode: TacticMode;
  targetNickname?: string;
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
  gameState: any;
  chatMessages: ChatMessage[];
  spectatorChat: ChatMessage[];
  events: GameEvent[];
  predictions: PredictionSummary;
  matchHistory: MatchRecord[];
}

export interface RoomSummary {
  roomId: string;
  title: string;
  gameModeId: string;
  gameModeName: string;
  phase: RoomPhase;
  playerCount: number;
  minPlayers: number;
  maxPlayers: number;
  joinable: boolean;
  matchNumber: number;
  championNickname: string | null;
  requiresAdminPin: boolean;
}

export interface GameInfo {
  id: string;
  name: string;
  description: string;
  config: Record<string, unknown>;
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
