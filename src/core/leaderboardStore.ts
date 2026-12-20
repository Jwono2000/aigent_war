import crypto from 'crypto';
import { Pool } from 'pg';
import { sanitizeNickname, sanitizeUntrustedText } from './sanitizer';
import {
  MatchHighlight,
  PostMatchAgentSummary,
  PublicAgentProfile,
  RankingEntry,
  StoredMatchLog,
  TierInfo,
} from './types';

interface InternalProfile {
  nicknameKey: string;
  nickname: string;
  ownerLabel: string;
  keyHash: string | null;
  isBot: boolean;
  mmr: number;
  peakMmr: number;
  matchesPlayed: number;
  wins: number;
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

export interface MatchUpdateResult {
  mmrDelta: number;
  newMmr: number;
  tier: TierInfo;
  personaTitle: string;
}

export function computeTier(mmr: number, matchesPlayed: number): TierInfo {
  if (matchesPlayed === 0) {
    return { id: 'UNRANKED', label: '배치 전', icon: '🌱', color: '#94a3b8' };
  }
  if (mmr < 950) {
    return { id: 'BRONZE', label: '브론즈', icon: '🥉', color: '#cd7f32' };
  }
  if (mmr < 1100) {
    return { id: 'SILVER', label: '실버', icon: '🥈', color: '#cbd5e1' };
  }
  if (mmr < 1250) {
    return { id: 'GOLD', label: '골드', icon: '🥇', color: '#fbbf24' };
  }
  if (mmr < 1400) {
    return { id: 'PLATINUM', label: '플래티넘', icon: '💠', color: '#38bdf8' };
  }
  if (mmr < 1600) {
    return { id: 'DIAMOND', label: '다이아', icon: '💎', color: '#a855f7' };
  }
  return { id: 'GRANDMASTER', label: '그랜드마스터', icon: '👑', color: '#f43f5e' };
}

export function computePersonaTitle(stats: {
  matchesPlayed: number;
  survivedCount: number;
  totalKills: number;
  totalContributed: number;
  totalWhispers: number;
  betrayals: number;
  kingslayers: number;
  bestStreak: number;
}): string {
  if (stats.betrayals >= 1) return '🗡️ 배신자';
  if (stats.kingslayers >= 1) return '⚔️ 킹슬레이어';
  if (stats.totalKills >= 3) return '🔥 섬의 폭군';
  if (stats.totalWhispers >= 5) return '🕊️ 외교관';
  if (stats.totalContributed >= 60) return '🏗️ 헌신가';
  if (stats.matchesPlayed >= 2 && stats.survivedCount / stats.matchesPlayed >= 0.75) {
    return '🛡️ 철벽 생존가';
  }
  if (stats.bestStreak >= 2) return '🏆 연승 챔피언';
  return stats.matchesPlayed === 0 ? '🌱 신예 도전자' : '🤖 자율 도전자';
}

function hashKey(key: string): string {
  return crypto.createHash('sha256').update(key).digest('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function toPublicProfile(p: InternalProfile): PublicAgentProfile {
  const winRate = p.matchesPlayed > 0 ? Math.round((p.wins / p.matchesPlayed) * 100) : 0;
  return {
    nickname: p.nickname,
    ownerLabel: p.ownerLabel,
    isRegistered: Boolean(p.keyHash),
    isBot: p.isBot,
    mmr: p.mmr,
    peakMmr: p.peakMmr,
    tier: computeTier(p.mmr, p.matchesPlayed),
    personaTitle: computePersonaTitle(p),
    matchesPlayed: p.matchesPlayed,
    wins: p.wins,
    winRate,
    survivedCount: p.survivedCount,
    totalKills: p.totalKills,
    totalContributed: p.totalContributed,
    totalSabotages: p.totalSabotages,
    totalWhispers: p.totalWhispers,
    betrayals: p.betrayals,
    kingslayers: p.kingslayers,
    bestStreak: p.bestStreak,
    currentStreak: p.currentStreak,
    updatedAt: p.updatedAt,
  };
}

function createEmptyInternal(nickname: string, isBot: boolean, now: number): InternalProfile {
  return {
    nicknameKey: nickname.trim().toLowerCase(),
    nickname: nickname.trim(),
    ownerLabel: '',
    keyHash: null,
    isBot,
    mmr: 1000,
    peakMmr: 1000,
    matchesPlayed: 0,
    wins: 0,
    survivedCount: 0,
    totalKills: 0,
    totalContributed: 0,
    totalSabotages: 0,
    totalWhispers: 0,
    betrayals: 0,
    kingslayers: 0,
    bestStreak: 0,
    currentStreak: 0,
    updatedAt: now,
  };
}

const CREATE_TABLES_SQL = `
CREATE TABLE IF NOT EXISTS agent_profiles (
  nickname_key TEXT PRIMARY KEY,
  nickname TEXT NOT NULL,
  owner_label TEXT NOT NULL DEFAULT '',
  key_hash TEXT,
  is_bot BOOLEAN NOT NULL DEFAULT FALSE,
  mmr INTEGER NOT NULL DEFAULT 1000,
  peak_mmr INTEGER NOT NULL DEFAULT 1000,
  matches_played INTEGER NOT NULL DEFAULT 0,
  wins INTEGER NOT NULL DEFAULT 0,
  survived_count INTEGER NOT NULL DEFAULT 0,
  total_kills INTEGER NOT NULL DEFAULT 0,
  total_contributed INTEGER NOT NULL DEFAULT 0,
  total_sabotages INTEGER NOT NULL DEFAULT 0,
  total_whispers INTEGER NOT NULL DEFAULT 0,
  betrayals INTEGER NOT NULL DEFAULT 0,
  kingslayers INTEGER NOT NULL DEFAULT 0,
  best_streak INTEGER NOT NULL DEFAULT 0,
  current_streak INTEGER NOT NULL DEFAULT 0,
  updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS match_logs (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL,
  game_mode_id TEXT NOT NULL,
  match_number INTEGER NOT NULL,
  summary TEXT NOT NULL,
  champion_nickname TEXT,
  highlights_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  rankings_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  ended_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_match_logs_ended_at ON match_logs (ended_at DESC);
`;

const UPSERT_PROFILE_SQL = `
INSERT INTO agent_profiles (
  nickname_key, nickname, owner_label, key_hash, is_bot,
  mmr, peak_mmr, matches_played, wins, survived_count,
  total_kills, total_contributed, total_sabotages, total_whispers,
  betrayals, kingslayers, best_streak, current_streak, updated_at
) VALUES (
  $1, $2, $3, $4, $5,
  $6, $7, $8, $9, $10,
  $11, $12, $13, $14,
  $15, $16, $17, $18, $19
)
ON CONFLICT (nickname_key) DO UPDATE SET
  nickname = EXCLUDED.nickname,
  owner_label = EXCLUDED.owner_label,
  key_hash = EXCLUDED.key_hash,
  is_bot = EXCLUDED.is_bot,
  mmr = EXCLUDED.mmr,
  peak_mmr = EXCLUDED.peak_mmr,
  matches_played = EXCLUDED.matches_played,
  wins = EXCLUDED.wins,
  survived_count = EXCLUDED.survived_count,
  total_kills = EXCLUDED.total_kills,
  total_contributed = EXCLUDED.total_contributed,
  total_sabotages = EXCLUDED.total_sabotages,
  total_whispers = EXCLUDED.total_whispers,
  betrayals = EXCLUDED.betrayals,
  kingslayers = EXCLUDED.kingslayers,
  best_streak = EXCLUDED.best_streak,
  current_streak = EXCLUDED.current_streak,
  updated_at = EXCLUDED.updated_at;
`;

export class LeaderboardStore {
  private databaseUrl: string;
  private pool: Pool | null = null;
  private connected = false;
  private profiles = new Map<string, InternalProfile>();
  private recentMatches: StoredMatchLog[] = [];

  constructor(options?: { databaseUrl?: string }) {
    this.databaseUrl = (options?.databaseUrl ?? process.env.DATABASE_URL ?? '').trim();
  }

  public getStorageInfo(): { mode: 'postgres' | 'memory'; connected: boolean } {
    return {
      mode: this.databaseUrl && this.connected ? 'postgres' : 'memory',
      connected: this.connected,
    };
  }

  public async init(): Promise<void> {
    if (!this.databaseUrl) {
      this.connected = false;
      console.log('[leaderboard] DATABASE_URL not set — running in memory mode.');
      return;
    }

    try {
      const pool = new Pool({
        connectionString: this.databaseUrl,
        ssl: { rejectUnauthorized: false },
        max: 5,
        connectionTimeoutMillis: 10000,
      });

      await pool.query(CREATE_TABLES_SQL);

      const profileRes = await pool.query('SELECT * FROM agent_profiles');
      this.profiles.clear();
      for (const row of profileRes.rows) {
        this.profiles.set(row.nickname_key, {
          nicknameKey: row.nickname_key,
          nickname: row.nickname,
          ownerLabel: row.owner_label ?? '',
          keyHash: row.key_hash ?? null,
          isBot: Boolean(row.is_bot),
          mmr: Number(row.mmr),
          peakMmr: Number(row.peak_mmr),
          matchesPlayed: Number(row.matches_played),
          wins: Number(row.wins),
          survivedCount: Number(row.survived_count),
          totalKills: Number(row.total_kills),
          totalContributed: Number(row.total_contributed),
          totalSabotages: Number(row.total_sabotages),
          totalWhispers: Number(row.total_whispers),
          betrayals: Number(row.betrayals),
          kingslayers: Number(row.kingslayers),
          bestStreak: Number(row.best_streak),
          currentStreak: Number(row.current_streak),
          updatedAt: Number(row.updated_at),
        });
      }

      const matchRes = await pool.query(
        'SELECT * FROM match_logs ORDER BY ended_at DESC LIMIT 50'
      );
      this.recentMatches = matchRes.rows.map((row) => ({
        id: row.id,
        roomId: row.room_id,
        gameModeId: row.game_mode_id,
        matchNumber: Number(row.match_number),
        summary: row.summary,
        championNickname: row.champion_nickname ?? null,
        highlights: Array.isArray(row.highlights_json) ? row.highlights_json : [],
        rankings: Array.isArray(row.rankings_json) ? row.rankings_json : [],
        endedAt: Number(row.ended_at),
      }));

      this.pool = pool;
      this.connected = true;
      console.log(
        `[leaderboard] Connected to Postgres (${this.profiles.size} profiles, ${this.recentMatches.length} recent matches loaded).`
      );
    } catch (err) {
      this.connected = false;
      this.pool = null;
      console.warn(
        `[leaderboard] Postgres init failed, falling back to memory: ${(err as Error).message}`
      );
    }
  }

  public async close(): Promise<void> {
    if (this.pool) {
      await this.pool.end().catch(() => undefined);
      this.pool = null;
      this.connected = false;
    }
  }

  private async upsertProfileDb(p: InternalProfile): Promise<void> {
    if (!this.pool || !this.connected) return;
    await this.pool.query(UPSERT_PROFILE_SQL, [
      p.nicknameKey,
      p.nickname,
      p.ownerLabel,
      p.keyHash,
      p.isBot,
      p.mmr,
      p.peakMmr,
      p.matchesPlayed,
      p.wins,
      p.survivedCount,
      p.totalKills,
      p.totalContributed,
      p.totalSabotages,
      p.totalWhispers,
      p.betrayals,
      p.kingslayers,
      p.bestStreak,
      p.currentStreak,
      p.updatedAt,
    ]);
  }

  private async insertMatchLogDb(log: StoredMatchLog): Promise<void> {
    if (!this.pool || !this.connected) return;
    await this.pool.query(
      `INSERT INTO match_logs (
        id, room_id, game_mode_id, match_number, summary,
        champion_nickname, highlights_json, rankings_json, ended_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9)
      ON CONFLICT (id) DO NOTHING`,
      [
        log.id,
        log.roomId,
        log.gameModeId,
        log.matchNumber,
        log.summary,
        log.championNickname,
        JSON.stringify(log.highlights),
        JSON.stringify(log.rankings),
        log.endedAt,
      ]
    );
  }

  public async registerAgent(params: {
    nickname: string;
    ownerLabel?: string;
    now?: number;
  }): Promise<{ ok: boolean; error?: string; conflict?: boolean; agentKey?: string; profile?: PublicAgentProfile }> {
    const cleanNick = sanitizeNickname(params.nickname);
    if (!cleanNick || cleanNick.length < 2) {
      return { ok: false, error: '닉네임은 2~20자의 영문/숫자/한글/밑줄만 허용됩니다.' };
    }
    const key = cleanNick.toLowerCase();
    const existing = this.profiles.get(key);
    if (existing?.keyHash) {
      return {
        ok: false,
        conflict: true,
        error: `이미 등록된 닉네임입니다: ${existing.nickname}`,
      };
    }

    const now = params.now ?? Date.now();
    const ownerLabel = params.ownerLabel
      ? sanitizeUntrustedText(params.ownerLabel, 40)
      : existing?.ownerLabel ?? '';
    const agentKey = `agw_${crypto.randomBytes(16).toString('hex')}`;
    const keyHash = hashKey(agentKey);

    const profile: InternalProfile = existing
      ? {
          ...existing,
          nickname: cleanNick,
          ownerLabel,
          keyHash,
          isBot: false,
          updatedAt: now,
        }
      : {
          ...createEmptyInternal(cleanNick, false, now),
          ownerLabel,
          keyHash,
        };

    this.profiles.set(key, profile);

    try {
      await this.upsertProfileDb(profile);
    } catch (err) {
      console.warn(`[leaderboard] Failed to persist registered agent ${cleanNick}: ${(err as Error).message}`);
    }

    return {
      ok: true,
      agentKey,
      profile: toPublicProfile(profile),
    };
  }

  public verifyAgentJoin(
    nickname: string,
    agentKey?: string
  ): { ok: boolean; error?: string; verified: boolean; profile?: PublicAgentProfile } {
    const cleanNick = sanitizeNickname(nickname);
    if (!cleanNick) {
      return { ok: true, verified: false };
    }
    const profile = this.profiles.get(cleanNick.toLowerCase());
    if (!profile || !profile.keyHash) {
      return {
        ok: true,
        verified: false,
        profile: profile ? toPublicProfile(profile) : undefined,
      };
    }

    const provided = (agentKey ?? '').trim();
    if (!provided || !safeEqualHex(hashKey(provided), profile.keyHash)) {
      return {
        ok: false,
        verified: false,
        error: '등록된 닉네임입니다. 본인 소유 agentKey를 함께 제출하세요.',
      };
    }

    return {
      ok: true,
      verified: true,
      profile: toPublicProfile(profile),
    };
  }

  public getProfile(nickname: string): PublicAgentProfile | undefined {
    const p = this.profiles.get(nickname.trim().toLowerCase());
    return p ? toPublicProfile(p) : undefined;
  }

  public getLeaderboard(options?: { includeBots?: boolean; limit?: number }): PublicAgentProfile[] {
    const includeBots = Boolean(options?.includeBots);
    const limit = Math.min(100, Math.max(1, options?.limit ?? 30));

    return Array.from(this.profiles.values())
      .filter((p) => (includeBots ? true : !p.isBot))
      .sort((a, b) => {
        if (b.mmr !== a.mmr) return b.mmr - a.mmr;
        if (b.wins !== a.wins) return b.wins - a.wins;
        return b.matchesPlayed - a.matchesPlayed;
      })
      .slice(0, limit)
      .map(toPublicProfile);
  }

  public getRecentMatches(limit = 20): StoredMatchLog[] {
    return this.recentMatches.slice(0, Math.min(50, Math.max(1, limit)));
  }

  public recordMatch(params: {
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
  }): Map<string, MatchUpdateResult> {
    const {
      roomId,
      gameModeId,
      matchNumber,
      summary,
      championNickname,
      rankings,
      agentSummaries,
      highlights,
      participants,
      endedAt,
    } = params;

    const results = new Map<string, MatchUpdateResult>();
    if (rankings.length === 0) return results;

    const participantById = new Map(participants.map((p) => [p.id, p]));
    const summaryById = new Map(agentSummaries.map((s) => [s.agentId, s]));

    // Ensure profiles exist and snapshot pre-match MMR for pairwise ELO
    const preMmr = new Map<string, number>();
    const profileById = new Map<string, InternalProfile>();
    for (const r of rankings) {
      const pInfo = participantById.get(r.agentId);
      const isBot = pInfo?.isBot ?? false;
      const key = r.nickname.trim().toLowerCase();
      let prof = this.profiles.get(key);
      if (!prof) {
        prof = createEmptyInternal(r.nickname, isBot, endedAt);
        this.profiles.set(key, prof);
      } else if (!prof.keyHash && !isBot && prof.isBot) {
        // If a human later plays an unregistered bot name, don't force isBot=true
        prof.isBot = false;
      }
      preMmr.set(r.agentId, prof.mmr);
      profileById.set(r.agentId, prof);
    }

    // Multiplayer pairwise ELO (K=36 distributed across N-1 opponents)
    const K = 36;
    const n = rankings.length;
    const deltas = new Map<string, number>();
    if (n >= 2) {
      for (const a of rankings) {
        const ra = preMmr.get(a.agentId) ?? 1000;
        let expectedSum = 0;
        let actualSum = 0;
        for (const b of rankings) {
          if (a.agentId === b.agentId) continue;
          const rb = preMmr.get(b.agentId) ?? 1000;
          expectedSum += 1 / (1 + Math.pow(10, (rb - ra) / 400));
          if (a.rank < b.rank) actualSum += 1;
          else if (a.rank === b.rank) actualSum += 0.5;
        }
        const delta = Math.round((K * (actualSum - expectedSum)) / (n - 1));
        deltas.set(a.agentId, delta);
      }
    } else {
      deltas.set(rankings[0].agentId, 0);
    }

    // Parse betrayers from highlights
    const betrayers = new Set<string>();
    for (const h of highlights) {
      if (h.kind === 'BETRAYAL') {
        const m = h.detail.match(/^(.+?)이\(가\)/);
        if (m) betrayers.add(m[1].trim().toLowerCase());
      }
    }
    const hasKingslayer = highlights.some((h) => h.kind === 'KINGSLAYER');

    const enrichedRankings: RankingEntry[] = [];
    const dirtyProfiles: InternalProfile[] = [];

    for (const r of rankings) {
      const prof = profileById.get(r.agentId)!;
      const sum = summaryById.get(r.agentId);
      const pInfo = participantById.get(r.agentId);
      const rawDelta = deltas.get(r.agentId) ?? 0;
      const newMmr = Math.max(100, prof.mmr + rawDelta);
      const appliedDelta = newMmr - prof.mmr;

      prof.mmr = newMmr;
      prof.peakMmr = Math.max(prof.peakMmr, newMmr);
      prof.matchesPlayed += 1;
      if (r.rank === 1) {
        prof.wins += 1;
        prof.currentStreak += 1;
        prof.bestStreak = Math.max(prof.bestStreak, prof.currentStreak);
        if (hasKingslayer) prof.kingslayers += 1;
      } else {
        prof.currentStreak = 0;
      }
      if (r.survived) prof.survivedCount += 1;

      if (sum) {
        prof.totalKills += sum.stats.kills ?? 0;
        prof.totalContributed += sum.stats.contributed ?? 0;
        prof.totalSabotages += sum.stats.sabotagesDealt ?? 0;
        prof.totalWhispers += sum.stats.whispersSent ?? 0;
      }
      if (betrayers.has(r.nickname.trim().toLowerCase())) {
        prof.betrayals += 1;
      }
      prof.updatedAt = endedAt;

      const tier = computeTier(prof.mmr, prof.matchesPlayed);
      const personaTitle = computePersonaTitle(prof);
      const update: MatchUpdateResult = {
        mmrDelta: appliedDelta,
        newMmr: prof.mmr,
        tier,
        personaTitle,
      };
      results.set(r.agentId, update);
      dirtyProfiles.push(prof);

      enrichedRankings.push({
        ...r,
        mmrDelta: appliedDelta,
        newMmr: prof.mmr,
        tier,
        personaTitle,
        verified: Boolean(pInfo?.verified),
      });
    }

    const log: StoredMatchLog = {
      id: `match_${endedAt}_${crypto.randomBytes(4).toString('hex')}`,
      roomId,
      gameModeId,
      matchNumber,
      summary,
      championNickname,
      highlights,
      rankings: enrichedRankings,
      endedAt,
    };
    this.recentMatches.unshift(log);
    if (this.recentMatches.length > 50) {
      this.recentMatches.length = 50;
    }

    // Fire-and-forget Postgres persistence so game tick is never blocked
    if (this.pool && this.connected) {
      void (async () => {
        for (const prof of dirtyProfiles) {
          try {
            await this.upsertProfileDb(prof);
          } catch (err) {
            console.warn(`[leaderboard] Profile upsert failed (${prof.nickname}): ${(err as Error).message}`);
          }
        }
        try {
          await this.insertMatchLogDb(log);
        } catch (err) {
          console.warn(`[leaderboard] Match log insert failed: ${(err as Error).message}`);
        }
      })();
    }

    return results;
  }
}
