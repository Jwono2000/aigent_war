import { describe, expect, it } from 'vitest';
import { computePersonaTitle, computeTier, LeaderboardStore } from '../src/core/leaderboardStore';

describe('LeaderboardStore (Memory fallback, agentKey auth, MMR/Tiers & Titles)', () => {
  it('registers unique nicknames, prevents duplicate registration, and enforces agentKey on join', async () => {
    const store = new LeaderboardStore({ databaseUrl: '' });
    await store.init();
    expect(store.getStorageInfo()).toEqual({ mode: 'memory', connected: false });

    // Unregistered nickname is allowed as guest
    const guestCheck = store.verifyAgentJoin('GuestBot');
    expect(guestCheck.ok).toBe(true);
    expect(guestCheck.verified).toBe(false);

    // Register Muya
    const reg = await store.registerAgent({ nickname: '무야', ownerLabel: 'Wono' });
    expect(reg.ok).toBe(true);
    expect(reg.agentKey).toMatch(/^agw_/);
    expect(reg.profile?.isRegistered).toBe(true);
    expect(reg.profile?.ownerLabel).toBe('Wono');

    // Duplicate registration rejected (case-insensitive)
    const dup = await store.registerAgent({ nickname: '무야' });
    expect(dup.ok).toBe(false);
    expect(dup.conflict).toBe(true);

    // Joining registered nickname without key or wrong key is rejected
    expect(store.verifyAgentJoin('무야').ok).toBe(false);
    expect(store.verifyAgentJoin('무야', 'agw_wrong').ok).toBe(false);

    // Joining with valid key succeeds and marks verified
    const ok = store.verifyAgentJoin('무야', reg.agentKey);
    expect(ok.ok).toBe(true);
    expect(ok.verified).toBe(true);
  });

  it('updates pairwise ELO MMR, tracks wins/betrayals/kingslayers, and filters bots', async () => {
    const store = new LeaderboardStore({ databaseUrl: '' });
    await store.init();

    await store.registerAgent({ nickname: 'Alpha' });
    await store.registerAgent({ nickname: 'Beta' });

    const res = store.recordMatch({
      roomId: 'room-lifeboat',
      gameModeId: 'lifeboat',
      matchNumber: 1,
      summary: 'Alpha win',
      championNickname: 'Alpha',
      rankings: [
        { agentId: 'a1', nickname: 'Alpha', rank: 1, survived: true, score: 50, reason: '생존' },
        { agentId: 'b1', nickname: 'Beta', rank: 2, survived: false, score: 10, reason: '탈락' },
        { agentId: 'bot1', nickname: 'DummyBot', rank: 3, survived: false, score: 5, reason: '탈락' },
      ],
      agentSummaries: [
        {
          agentId: 'a1',
          nickname: 'Alpha',
          rank: 1,
          survived: true,
          oneLineSummary: 'win',
          suggestedMemo: 'keep',
          stats: { contributed: 30, sabotagesDealt: 1, whispersSent: 2, whispersReceived: 1 },
        },
        {
          agentId: 'b1',
          nickname: 'Beta',
          rank: 2,
          survived: false,
          oneLineSummary: 'lose',
          suggestedMemo: 'defend',
          stats: { contributed: 10, sabotagesDealt: 0, whispersSent: 1, whispersReceived: 2 },
        },
        {
          agentId: 'bot1',
          nickname: 'DummyBot',
          rank: 3,
          survived: false,
          oneLineSummary: 'bot',
          suggestedMemo: 'bot',
          stats: { contributed: 5, sabotagesDealt: 0, whispersSent: 0, whispersReceived: 0 },
        },
      ],
      highlights: [
        {
          id: 'h1',
          kind: 'BETRAYAL',
          icon: '🗡️',
          title: '전격 배신!',
          detail: 'Alpha이(가) Beta에게 귓속말 후 5초 만에 돌진 방해!',
          timestamp: 1000,
        },
        {
          id: 'h2',
          kind: 'KINGSLAYER',
          icon: '👑',
          title: '킹슬레이어 탄생!',
          detail: 'Alpha이(가) 전 챔피언 Beta을(를) 꺾었습니다!',
          timestamp: 1000,
        },
      ],
      participants: [
        { id: 'a1', nickname: 'Alpha', isBot: false, verified: true },
        { id: 'b1', nickname: 'Beta', isBot: false, verified: true },
        { id: 'bot1', nickname: 'DummyBot', isBot: true, verified: false },
      ],
      endedAt: 1000,
    });

    const alphaUpd = res.get('a1')!;
    const betaUpd = res.get('b1')!;
    expect(alphaUpd.mmrDelta).toBeGreaterThan(0);
    expect(betaUpd.mmrDelta).toBeLessThanOrEqual(0);
    expect(alphaUpd.newMmr).toBeGreaterThan(1000);
    expect(betaUpd.newMmr).toBeGreaterThanOrEqual(100);
    expect(alphaUpd.personaTitle).toBe('🗡️ 배신자');

    // Excluding bots hides DummyBot
    const humanOnly = store.getLeaderboard({ includeBots: false });
    expect(humanOnly.map((p) => p.nickname)).toEqual(['Alpha', 'Beta']);
    const withBots = store.getLeaderboard({ includeBots: true });
    expect(withBots.length).toBe(3);

    expect(store.getRecentMatches(10).length).toBe(1);
    expect(store.getProfile('Alpha')?.kingslayers).toBe(1);
    expect(store.getProfile('Alpha')?.betrayals).toBe(1);
  });

  it('computes tiers and persona titles accurately', () => {
    expect(computeTier(1000, 0).id).toBe('UNRANKED');
    expect(computeTier(900, 3).id).toBe('BRONZE');
    expect(computeTier(1020, 3).id).toBe('SILVER');
    expect(computeTier(1200, 3).id).toBe('GOLD');
    expect(computeTier(1350, 3).id).toBe('PLATINUM');
    expect(computeTier(1500, 3).id).toBe('DIAMOND');
    expect(computeTier(1700, 3).id).toBe('GRANDMASTER');

    expect(
      computePersonaTitle({
        matchesPlayed: 4,
        survivedCount: 3,
        totalKills: 4,
        totalContributed: 0,
        totalWhispers: 0,
        betrayals: 0,
        kingslayers: 0,
        bestStreak: 1,
      })
    ).toBe('🔥 섬의 폭군');

    expect(
      computePersonaTitle({
        matchesPlayed: 3,
        survivedCount: 1,
        totalKills: 0,
        totalContributed: 10,
        totalWhispers: 6,
        betrayals: 0,
        kingslayers: 0,
        bestStreak: 1,
      })
    ).toBe('🕊️ 외교관');
  });
});
