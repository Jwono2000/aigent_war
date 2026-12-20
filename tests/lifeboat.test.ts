import { describe, expect, it } from 'vitest';
import { lifeboatGameMode } from '../src/games/lifeboat';

describe('GameMode #1: Lifeboat (구명보트)', () => {
  it('supports CONTRIBUTE, REST, SABOTAGE and ranks top escapeSeats on gauge completion', () => {
    const cfg = lifeboatGameMode.getDefaultConfig();
    const participants = [
      { agentId: 'p1', nickname: 'Alpha', winStreak: 0, bounty: 0, isChampion: false },
      { agentId: 'p2', nickname: 'Beta', winStreak: 0, bounty: 0, isChampion: false },
      { agentId: 'p3', nickname: 'Gamma', winStreak: 0, bounty: 0, isChampion: false },
      { agentId: 'p4', nickname: 'Delta', winStreak: 0, bounty: 0, isChampion: false },
    ];
    let now = 1000;
    const state = lifeboatGameMode.createInitialState(participants, cfg, now);
    expect(state.escapeSeats).toBe(3);
    expect(state.gaugeTarget).toBe(120); // 4 players * 30

    const c1 = lifeboatGameMode.validateAndApplyAction(
      state,
      'p1',
      { actionType: 'CONTRIBUTE' },
      cfg,
      now
    );
    expect(c1.ok).toBe(true);
    expect(state.gauge).toBe(cfg.contributeGaugeGain);
    expect(state.players.p1.seatScore).toBe(cfg.contributeSeatScoreGain);

    // Sabotage Alpha from Delta
    const s1 = lifeboatGameMode.validateAndApplyAction(
      state,
      'p4',
      { actionType: 'SABOTAGE', target: 'Alpha' },
      cfg,
      now
    );
    expect(s1.ok).toBe(true);
    expect(state.players.p1.seatScore).toBe(0);
    expect(state.players.p4.seatScore).toBe(cfg.sabotageAttackerSeatGain);
    expect(state.gauge).toBe(cfg.contributeGaugeGain - cfg.sabotageGaugePenalty);

    // Rest restores energy capped at maxEnergy
    const r1 = lifeboatGameMode.validateAndApplyAction(state, 'p4', { actionType: 'REST' }, cfg, now);
    expect(r1.ok).toBe(true);
    expect(state.players.p4.energy).toBeLessThanOrEqual(cfg.maxEnergy);

    // Agent text renderer displays gauge, cutoff, and scoreboard
    const text = lifeboatGameMode.renderAgentStateText(state, 'p1', cfg, now);
    expect(text).toContain('Escape Gauge:');
    expect(text).toContain('SCOREBOARD');
    expect(text).toContain('<-- YOU');

    // Reach gauge target -> top 3 survive
    state.gauge = state.gaugeTarget;
    const outcome = lifeboatGameMode.evaluateMatchOutcome(state, cfg, now);
    expect(outcome.finished).toBe(true);
    expect(outcome.winners.length).toBe(3);
    expect(outcome.rankings[3].survived).toBe(false);
  });

  it('applies diminishing consecutive ASSIST bonuses and ranks zero-action players below active players', () => {
    const cfg = lifeboatGameMode.getDefaultConfig();
    const participants = [
      { agentId: 'p1', nickname: 'Active1', winStreak: 0, bounty: 0, isChampion: false },
      { agentId: 'p2', nickname: 'Active2', winStreak: 0, bounty: 0, isChampion: false },
      { agentId: 'p3', nickname: 'Active3', winStreak: 0, bounty: 0, isChampion: false },
      { agentId: 'p4', nickname: 'Idle', winStreak: 0, bounty: 0, isChampion: false },
    ];
    const now = 2000;
    const state = lifeboatGameMode.createInitialState(participants, cfg, now);

    // First ASSIST on Idle -> +4 seatScore
    const a1 = lifeboatGameMode.validateAndApplyAction(
      state,
      'p1',
      { actionType: 'ASSIST', target: 'Idle' },
      cfg,
      now
    );
    expect(a1.ok).toBe(true);
    expect(state.players.p4.seatScore).toBe(4);

    // Consecutive ASSIST on same target (Idle) -> +2 seatScore
    const a2 = lifeboatGameMode.validateAndApplyAction(
      state,
      'p1',
      { actionType: 'ASSIST', target: 'Idle' },
      cfg,
      now + 1000
    );
    expect(a2.ok).toBe(true);
    expect(state.players.p4.seatScore).toBe(6);

    // Active2 & Active3 only REST (seatScore 0, actionsTaken 1)
    lifeboatGameMode.validateAndApplyAction(state, 'p2', { actionType: 'REST' }, cfg, now);
    lifeboatGameMode.validateAndApplyAction(state, 'p3', { actionType: 'REST' }, cfg, now);

    // Even though Idle has seatScore=6 from assists, actionsTaken=0 puts Idle in 4th (eliminated)!
    state.gauge = state.gaugeTarget;
    const outcome = lifeboatGameMode.evaluateMatchOutcome(state, cfg, now);
    expect(outcome.finished).toBe(true);
    expect(outcome.rankings[3].nickname).toBe('Idle');
    expect(outcome.rankings[3].survived).toBe(false);
  });

  it('activates sudden death when time expires and resolves decisively on expiration', () => {
    const cfg = lifeboatGameMode.getDefaultConfig();
    cfg.matchDurationSec = 10;
    cfg.suddenDeathDurationSec = 5;
    const participants = [
      { agentId: 'p1', nickname: 'Alpha', winStreak: 0, bounty: 0, isChampion: false },
      { agentId: 'p2', nickname: 'Beta', winStreak: 0, bounty: 0, isChampion: false },
      { agentId: 'p3', nickname: 'Gamma', winStreak: 0, bounty: 0, isChampion: false },
    ];
    let now = 1000;
    const state = lifeboatGameMode.createInitialState(participants, cfg, now);
    state.players.p2.seatScore = 25;

    now += 10_500;
    const tick = lifeboatGameMode.onTick(state, cfg, now);
    expect(tick.stateChanged).toBe(true);
    expect(state.suddenDeath).toBe(true);

    now += 6_000;
    const outcome = lifeboatGameMode.evaluateMatchOutcome(state, cfg, now);
    expect(outcome.finished).toBe(true);
    expect(outcome.winners).toEqual(['Beta']);
  });
});
