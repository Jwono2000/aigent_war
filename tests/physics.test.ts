import { describe, expect, it } from 'vitest';
import { PhysicsWorld } from '../src/core/physicsWorld';
import { crumblingIslandGameMode } from '../src/games/crumblingIsland';
import { lifeboatGameMode } from '../src/games/lifeboat';

describe('Server-Authoritative Physics & Cooperative Synergy (ASSIST)', () => {
  it('detects collisions and transfers velocity in matter-js PhysicsWorld', () => {
    const world = new PhysicsWorld();
    world.addAgentBody('a', 2.0, 2.0, 0.4);
    world.addAgentBody('b', 3.0, 2.0, 0.4);
    world.applyImpulse('a', 1, 0, 12);

    let sawCollision = false;
    for (let i = 0; i < 15; i++) {
      const cols = world.step(50);
      if (cols.some((c) => (c.bodyA === 'a' && c.bodyB === 'b') || (c.bodyA === 'b' && c.bodyB === 'a'))) {
        sawCollision = true;
        break;
      }
    }

    const bAfter = world.getReadout('b')!;
    expect(sawCollision).toBe(true);
    expect(bAfter.x).toBeGreaterThan(3.0);
  });

  it('breaks BRACE on Crumbling Island when an ally ASSISTs (cooperative synergy)', () => {
    const cfg = crumblingIslandGameMode.getDefaultConfig();
    const participants = [
      { agentId: 'p1', nickname: 'Alpha', winStreak: 0, bounty: 0, isChampion: false },
      { agentId: 'p2', nickname: 'Beta', winStreak: 0, bounty: 0, isChampion: false },
      { agentId: 'p3', nickname: 'Gamma', winStreak: 0, bounty: 0, isChampion: false },
    ];
    let now = 5000;
    const state = crumblingIslandGameMode.createInitialState(participants, cfg, now);

    // Alpha at (7,5), Beta (ally) at (7,4), Gamma (target) at (8,5) bracing
    state.players.p1.x = 7; state.players.p1.y = 5; state.players.p1.px = 7.5; state.players.p1.py = 5.5;
    state.players.p2.x = 7; state.players.p2.y = 4; state.players.p2.px = 7.5; state.players.p2.py = 4.5;
    state.players.p3.x = 8; state.players.p3.y = 5; state.players.p3.px = 8.5; state.players.p3.py = 5.5;

    // Gamma braces (mass 4.2)
    expect(crumblingIslandGameMode.validateAndApplyAction(state, 'p3', { actionType: 'BRACE' }, cfg, now).ok).toBe(true);
    expect(state.players.p3.bracing).toBe(true);

    // Beta ASSISTs Alpha
    expect(
      crumblingIslandGameMode.validateAndApplyAction(state, 'p2', { actionType: 'ASSIST', target: 'Alpha' }, cfg, now).ok
    ).toBe(true);

    // Alpha PUSHes Gamma RIGHT with synergy -> breaks BRACE and pushes Gamma off island!
    const pushRes = crumblingIslandGameMode.validateAndApplyAction(
      state,
      'p1',
      { actionType: 'PUSH', direction: 'RIGHT', power: 1 },
      cfg,
      now
    );
    expect(pushRes.ok).toBe(true);
    expect(state.players.p3.alive).toBe(false);
    expect(state.players.p3.falling).toBe(true);

    // Physics step advances falling Z coordinate under gravity
    const step = crumblingIslandGameMode.onPhysicsStep!(state, cfg, 50, now + 50);
    const gammaBody = step.frame.bodies.find((b) => b.id === 'p3')!;
    expect(gammaBody.falling).toBe(true);
    expect(gammaBody.z).toBeLessThan(0);
  });

  it('runs Lifeboat physics step with ASSIST protection and SABOTAGE impulse', () => {
    const cfg = lifeboatGameMode.getDefaultConfig();
    const participants = [
      { agentId: 'p1', nickname: 'Alpha', winStreak: 0, bounty: 0, isChampion: false },
      { agentId: 'p2', nickname: 'Beta', winStreak: 0, bounty: 0, isChampion: false },
      { agentId: 'p3', nickname: 'Gamma', winStreak: 0, bounty: 0, isChampion: false },
    ];
    let now = 5000;
    const state = lifeboatGameMode.createInitialState(participants, cfg, now);
    state.players.p1.seatScore = 40;

    // Beta assists Alpha
    const assistRes = lifeboatGameMode.validateAndApplyAction(
      state,
      'p2',
      { actionType: 'ASSIST', target: 'Alpha' },
      cfg,
      now
    );
    expect(assistRes.ok).toBe(true);
    expect(state.players.p1.seatScore).toBe(44);

    // Gamma sabotages Alpha -> reduced loss because Beta is assisting Alpha!
    const sabRes = lifeboatGameMode.validateAndApplyAction(
      state,
      'p3',
      { actionType: 'SABOTAGE', target: 'Alpha' },
      cfg,
      now
    );
    expect(sabRes.ok).toBe(true);
    expect(state.players.p1.seatScore).toBe(44 - Math.round(cfg.sabotageTargetSeatLoss * 0.6));

    // Physics step emits body positions & active impacts
    const phys = lifeboatGameMode.onPhysicsStep!(state, cfg, 50, now + 50);
    expect(phys.frame.bodies.length).toBe(3);
    expect(phys.frame.impacts.length).toBeGreaterThan(0);
  });
});
