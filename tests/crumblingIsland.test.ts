import { describe, expect, it } from 'vitest';
import { crumblingIslandGameMode } from '../src/games/crumblingIsland';

describe('GameMode #2: Crumbling Island (무너지는 섬)', () => {
  it('handles MOVE collision cancel, non-consecutive BRACE, PUSH + chain collision + OOB elimination', () => {
    const cfg = crumblingIslandGameMode.getDefaultConfig();
    const participants = [
      { agentId: 'p1', nickname: 'Alpha', winStreak: 0, bounty: 0, isChampion: false },
      { agentId: 'p2', nickname: 'Beta', winStreak: 0, bounty: 0, isChampion: false },
      { agentId: 'p3', nickname: 'Gamma', winStreak: 0, bounty: 0, isChampion: false },
    ];
    const now = 1000;
    const state = crumblingIslandGameMode.createInitialState(participants, cfg, now);

    // Place Alpha at (7,5), Beta at (8,5), Gamma at (9,5)
    state.players.p1.x = 7;
    state.players.p1.y = 5;
    state.players.p2.x = 8;
    state.players.p2.y = 5;
    state.players.p3.x = 9;
    state.players.p3.y = 5;

    // Move collision: Alpha tries RIGHT into Beta -> cancelled, stays at (7,5)
    const moveCol = crumblingIslandGameMode.validateAndApplyAction(
      state,
      'p1',
      { actionType: 'MOVE', direction: 'RIGHT' },
      cfg,
      now
    );
    expect(moveCol.ok).toBe(true);
    expect(state.players.p1.x).toBe(7);

    // BRACE cannot be used consecutively
    const b1 = crumblingIslandGameMode.validateAndApplyAction(
      state,
      'p2',
      { actionType: 'BRACE' },
      cfg,
      now
    );
    expect(b1.ok).toBe(true);
    const b2 = crumblingIslandGameMode.validateAndApplyAction(
      state,
      'p2',
      { actionType: 'BRACE' },
      cfg,
      now
    );
    expect(b2.ok).toBe(false);

    // PUSH blocked by BRACE
    const pBlocked = crumblingIslandGameMode.validateAndApplyAction(
      state,
      'p1',
      { actionType: 'PUSH', direction: 'RIGHT', power: 1 },
      cfg,
      now
    );
    expect(pBlocked.ok).toBe(true);
    expect(state.players.p2.x).toBe(8);
    expect(state.players.p2.bracing).toBe(false);

    // CHARGE restores energy
    const chg = crumblingIslandGameMode.validateAndApplyAction(
      state,
      'p1',
      { actionType: 'CHARGE' },
      cfg,
      now
    );
    expect(chg.ok).toBe(true);
    expect(state.players.p1.energy).toBe(2);

    // Chain PUSH power 2: Beta at (8,5) & Gamma at (9,5) -> Step 1 pushes Gamma off to (10,5), Step 2 pushes Beta off to (10,5)!
    const pChain = crumblingIslandGameMode.validateAndApplyAction(
      state,
      'p1',
      { actionType: 'PUSH', direction: 'RIGHT', power: 2 },
      cfg,
      now
    );
    expect(pChain.ok).toBe(true);
    expect(state.players.p2.alive).toBe(false);
    expect(state.players.p3.alive).toBe(false);
    expect(state.players.p1.kills).toBe(2);
  });

  it('shrinks safe zone and renders adjacent 4-tile tactical summary', () => {
    const cfg = crumblingIslandGameMode.getDefaultConfig();
    cfg.zoneShrinkIntervalSec = 5;
    const participants = [
      { agentId: 'p1', nickname: 'Alpha', winStreak: 0, bounty: 0, isChampion: false },
      { agentId: 'p2', nickname: 'Beta', winStreak: 0, bounty: 0, isChampion: false },
    ];
    let now = 1000;
    const state = crumblingIslandGameMode.createInitialState(participants, cfg, now);
    state.players.p1.x = 1;
    state.players.p1.y = 5;
    state.players.p2.x = 0;
    state.players.p2.y = 5;

    const text = crumblingIslandGameMode.renderAgentStateText(state, 'p1', cfg, now);
    expect(text).toContain('ADJACENT 4-TILE TACTICAL SUMMARY');
    expect(text).toContain('LEFT');
    expect(text).toContain('Beta');

    now += 5000;
    crumblingIslandGameMode.onTick(state, cfg, now);
    expect(state.safeMin).toBe(1);
    expect(state.safeMax).toBe(8);
    expect(state.players.p2.alive).toBe(false);

    const outcome = crumblingIslandGameMode.evaluateMatchOutcome(state, cfg, now);
    expect(outcome.finished).toBe(true);
    expect(outcome.winners).toEqual(['Alpha']);
  });
});
