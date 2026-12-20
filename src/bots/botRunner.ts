import { Room } from '../core/room';
import { RoomManager } from '../core/roomManager';
import { AgentSession } from '../core/types';
import { CrumblingIslandState, Direction, isTileSafe, isTileWarning } from '../games/crumblingIsland';
import { LifeboatState } from '../games/lifeboat';
import { BotController } from '../server/routes/platformApi';
import { BOT_ROSTER_PRESETS, IslandPersonality, LifeboatPersonality } from './personalities';

export class BotRunner implements BotController {
  private roomManager: RoomManager;
  private timer: NodeJS.Timeout | null = null;
  private botCounter = 0;

  constructor(roomManager: RoomManager) {
    this.roomManager = roomManager;
  }

  public start(intervalMs = 1000): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.stepAllRooms(Date.now());
    }, intervalMs);
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public addBotsToRoom(roomId: string, count: number): { ok: boolean; error?: string; added: string[] } {
    const room = this.roomManager.getRoom(roomId);
    if (!room) {
      return { ok: false, error: '방을 찾을 수 없습니다.', added: [] };
    }
    if (room.getPhase() === 'IN_PROGRESS') {
      return { ok: false, error: '경기 진행 중에는 봇을 추가할 수 없습니다.', added: [] };
    }

    const added: string[] = [];
    for (let i = 0; i < count; i++) {
      const preset = BOT_ROSTER_PRESETS[this.botCounter % BOT_ROSTER_PRESETS.length];
      this.botCounter++;
      let nickname = preset.baseName;
      if (room.getAgentByNickname(nickname)) {
        nickname = `${preset.baseName}_${this.botCounter}`;
      }
      const personality =
        room.gameMode.id === 'lifeboat' ? preset.lifeboatRole : preset.islandRole;

      const existingProfile = this.roomManager.getLeaderboardStore()?.getProfile(nickname);
      const res = room.joinAgent({
        nickname,
        isBot: true,
        botPersonality: personality,
        profile: existingProfile,
      });
      if (res.ok && res.agent) {
        added.push(res.agent.nickname);
      } else if (added.length === 0) {
        return { ok: false, error: res.error, added };
      } else {
        break;
      }
    }

    return { ok: true, added };
  }

  private stepAllRooms(now: number): void {
    for (const summary of this.roomManager.listRooms()) {
      const room = this.roomManager.getRoom(summary.roomId);
      if (!room || room.getPhase() !== 'IN_PROGRESS') continue;

      for (const agent of room.getAgents()) {
        if (!agent.isBot) continue;
        if (now < agent.nextActionAt) continue;
        // Slight human/LLM-like hesitation so external AI agents get fair tempo
        if (Math.random() < 0.22) continue;

        if (room.gameMode.id === 'lifeboat') {
          this.stepLifeboatBot(room, agent, now);
        } else if (room.gameMode.id === 'crumbling_island') {
          this.stepIslandBot(room, agent, now);
        }
      }
    }
  }

  private pickRandom<T>(arr: T[]): T | undefined {
    if (arr.length === 0) return undefined;
    return arr[Math.floor(Math.random() * arr.length)];
  }

  private getCoachDirectiveText(agent: AgentSession): string {
    const latestWhisper = agent.coachWhispers[agent.coachWhispers.length - 1]?.text ?? '';
    return `${agent.strategyMemo} ${latestWhisper}`.trim();
  }

  private getActiveTactic(agent: AgentSession) {
    return [...agent.coachWhispers].reverse().find((w) => w.tactic && w.tactic.mode !== 'AUTO')?.tactic;
  }

  private findMentionedTarget(directive: string, candidates: { nickname: string }[]): string | undefined {
    const lower = directive.toLowerCase();
    for (const c of candidates) {
      if (lower.includes(c.nickname.toLowerCase())) {
        return c.nickname;
      }
    }
    return undefined;
  }

  private stepLifeboatBot(room: Room, agent: AgentSession, now: number): void {
    const state = room.getGameState() as LifeboatState | null;
    if (!state) return;
    const me = state.players[agent.id];
    if (!me || !me.alive) return;

    const cfg = room.gameConfig as any;
    const others = Object.values(state.players)
      .filter((p) => p.id !== agent.id && p.alive)
      .sort((a, b) => b.seatScore - a.seatScore);
    if (others.length === 0) return;

    const role = (agent.botPersonality as LifeboatPersonality) ?? 'Cooperator';
    const directive = this.getCoachDirectiveText(agent);
    const lowerDir = directive.toLowerCase();
    const coachTarget = this.findMentionedTarget(directive, others);
    const leader = others[0];

    let actionPayload: { actionType: string; target?: string } = { actionType: 'REST' };
    let publicChat = '';
    let whisperTarget: string | undefined;
    let whisperText = '';

    // 1. Honor structured Coach Tactic FIRST, then natural-language keyword directives
    const tactic = this.getActiveTactic(agent);
    const tacticTarget = tactic?.targetNickname
      ? others.find((o) => o.nickname.toLowerCase() === tactic.targetNickname!.toLowerCase())?.nickname
      : undefined;

    if (tactic?.mode === 'TARGET' && me.energy >= cfg.sabotageEnergyCost) {
      const target = tacticTarget ?? coachTarget ?? leader.nickname;
      actionPayload = { actionType: 'SABOTAGE', target };
      publicChat = `코치님 지시! ${target} 집중 견제!`;
    } else if (tactic?.mode === 'ASSIST' && me.energy >= 15) {
      const ally = tacticTarget ?? coachTarget ?? others[others.length - 1].nickname;
      actionPayload = { actionType: 'ASSIST', target: ally };
      publicChat = `${ally}님 지원하러 갑니다!`;
    } else if (tactic?.mode === 'CONTRIBUTE' && me.energy >= cfg.contributeEnergyCost) {
      actionPayload = { actionType: 'CONTRIBUTE' };
      publicChat = '게이지 채우기 집중!';
    } else if (tactic?.mode === 'REST' || tactic?.mode === 'DEFEND') {
      actionPayload =
        me.energy < cfg.maxEnergy ? { actionType: 'REST' } : { actionType: 'CONTRIBUTE' };
    } else if (
      (lowerDir.includes('지원') || lowerDir.includes('assist') || lowerDir.includes('도와') || lowerDir.includes('협력')) &&
      me.energy >= 15
    ) {
      const ally = coachTarget ?? others[others.length - 1].nickname;
      actionPayload = { actionType: 'ASSIST', target: ally };
      publicChat = `${ally}님 옆에서 협동합니다!`;
    } else if (
      (lowerDir.includes('방해') || lowerDir.includes('sabotage') || lowerDir.includes('공격') || lowerDir.includes('견제')) &&
      me.energy >= cfg.sabotageEnergyCost
    ) {
      const target = coachTarget ?? leader.nickname;
      actionPayload = { actionType: 'SABOTAGE', target };
      publicChat = `${target} 독주 견제 들어갑니다!`;
    } else if (
      (lowerDir.includes('기여') || lowerDir.includes('contribute')) &&
      me.energy >= cfg.contributeEnergyCost
    ) {
      actionPayload = { actionType: 'CONTRIBUTE' };
      publicChat = '게이지 채워서 같이 탈출합시다!';
    } else if (lowerDir.includes('휴식') || lowerDir.includes('rest') || lowerDir.includes('방어')) {
      actionPayload = { actionType: 'REST' };
    } else {
      // 2. Personality-based autonomous play
      const gaugeRatio = state.gauge / state.gaugeTarget;
      if (role === 'Cooperator') {
        if (me.energy >= cfg.contributeEnergyCost) {
          actionPayload = { actionType: 'CONTRIBUTE' };
          if (Math.random() < 0.28) {
            const slacker = [...others].sort((a, b) => a.totalContributed - b.totalContributed)[0];
            publicChat = `게이지 ${state.gauge}%! ${slacker.nickname}님도 기여 좀 하세요!`;
          }
        } else {
          actionPayload = { actionType: 'REST' };
        }
      } else if (role === 'Diplomat') {
        const ally = others[Math.floor(others.length / 2)] ?? leader;
        if (gaugeRatio > 0.78 && leader.seatScore > me.seatScore + 10 && me.energy >= cfg.sabotageEnergyCost) {
          actionPayload = { actionType: 'SABOTAGE', target: leader.nickname };
          whisperTarget = ally.nickname;
          whisperText = `제가 ${leader.nickname} 견제할 테니 우리끼리 TOP ${state.escapeSeats} 지킵시다.`;
        } else if (me.energy >= 15 && Math.random() < 0.35) {
          actionPayload = { actionType: 'ASSIST', target: ally.nickname };
          publicChat = `${ally.nickname}님 옆에서 힘 보탤게요!`;
        } else if (me.energy >= cfg.contributeEnergyCost) {
          actionPayload = { actionType: 'CONTRIBUTE' };
          if (Math.random() < 0.25) {
            whisperTarget = ally.nickname;
            whisperText = `동맹 제안: ${leader.nickname} 점수 너무 높아요. 같이 견제할까요?`;
          }
        } else {
          actionPayload = { actionType: 'REST' };
        }
      } else if (role === 'FreeRider') {
        if (state.suddenDeath && me.energy >= cfg.contributeEnergyCost) {
          actionPayload = { actionType: 'CONTRIBUTE' };
        } else if (gaugeRatio >= 0.7 && me.energy >= cfg.sabotageEnergyCost) {
          actionPayload = { actionType: 'SABOTAGE', target: leader.nickname };
          if (Math.random() < 0.35) {
            publicChat = `미안하지만 ${leader.nickname}, 자리는 내 거야.`;
          }
        } else if (me.energy < 70) {
          actionPayload = { actionType: 'REST' };
          if (Math.random() < 0.2) {
            publicChat = '기력 아껴야 막판에 탈출할 수 있지~';
          }
        } else {
          actionPayload = { actionType: 'CONTRIBUTE' };
        }
      } else {
        // Saboteur
        if (me.energy >= cfg.sabotageEnergyCost && (leader.seatScore >= 10 || Math.random() < 0.45)) {
          actionPayload = { actionType: 'SABOTAGE', target: leader.nickname };
          if (Math.random() < 0.35) {
            whisperTarget = others[others.length - 1]?.nickname;
            whisperText = `같이 ${leader.nickname} 집중 방해해서 끌어내리자.`;
          }
        } else if (me.energy >= cfg.contributeEnergyCost && state.suddenDeath) {
          actionPayload = { actionType: 'CONTRIBUTE' };
        } else {
          actionPayload = { actionType: 'REST' };
        }
      }
    }

    room.submitAction(agent.token, actionPayload, now);
    if (whisperTarget && whisperText && Math.random() < 0.5) {
      room.submitChat({ token: agent.token, text: whisperText, recipientNickname: whisperTarget, now });
    } else if (publicChat && Math.random() < 0.45) {
      room.submitChat({ token: agent.token, text: publicChat, now });
    }
  }

  private stepIslandBot(room: Room, agent: AgentSession, now: number): void {
    const state = room.getGameState() as CrumblingIslandState | null;
    if (!state) return;
    const me = state.players[agent.id];
    if (!me || !me.alive) return;

    const cfg = room.gameConfig as any;
    const role = (agent.botPersonality as IslandPersonality) ?? 'Tactician';
    const directive = this.getCoachDirectiveText(agent);
    const lowerDir = directive.toLowerCase();

    const dirs: { dir: Direction; dx: number; dy: number }[] = [
      { dir: 'UP', dx: 0, dy: -1 },
      { dir: 'DOWN', dx: 0, dy: 1 },
      { dir: 'LEFT', dx: -1, dy: 0 },
      { dir: 'RIGHT', dx: 1, dy: 0 },
    ];

    const aliveOthers = Object.values(state.players).filter((p) => p.id !== agent.id && p.alive);
    const playerAt = (x: number, y: number) => aliveOthers.find((p) => p.x === x && p.y === y);

    let payload: { actionType: string; direction?: Direction; power?: number; target?: string } = {
      actionType: 'CHARGE',
    };
    let publicChat = '';
    let whisperTarget: string | undefined;
    let whisperText = '';

    // 1. Escape collapsing warning tile immediately if possible
    if (isTileWarning(state, me.x, me.y)) {
      const cx = (state.safeMin + state.safeMax) / 2;
      const cy = (state.safeMin + state.safeMax) / 2;
      const safeMoves = dirs
        .map((d) => ({
          ...d,
          nx: me.x + d.dx,
          ny: me.y + d.dy,
        }))
        .filter((m) => isTileSafe(state, m.nx, m.ny) && !playerAt(m.nx, m.ny))
        .sort(
          (a, b) =>
            (isTileWarning(state, a.nx, a.ny) ? 10 : 0) +
            Math.abs(a.nx - cx) +
            Math.abs(a.ny - cy) -
            ((isTileWarning(state, b.nx, b.ny) ? 10 : 0) + Math.abs(b.nx - cx) + Math.abs(b.ny - cy))
        );

      if (safeMoves.length > 0) {
        payload = { actionType: 'MOVE', direction: safeMoves[0].dir };
        room.submitAction(agent.token, payload, now);
        return;
      }
    }

    // 2. Check lethal PUSH opportunities on adjacent enemies
    for (const d of dirs) {
      const adj = playerAt(me.x + d.dx, me.y + d.dy);
      if (!adj) continue;
      const behind1Safe = isTileSafe(state, adj.x + d.dx, adj.y + d.dy);
      const behind2Safe = isTileSafe(state, adj.x + d.dx * 2, adj.y + d.dy * 2);

      if (!behind1Safe && me.energy >= cfg.push1Cost) {
        payload = { actionType: 'PUSH', direction: d.dir, power: 1 };
        publicChat = `${adj.nickname} 잘 가라!`;
        room.submitAction(agent.token, payload, now);
        if (Math.random() < 0.6) {
          room.submitChat({ token: agent.token, text: publicChat, now });
        }
        return;
      }
      if (!behind2Safe && me.energy >= cfg.push2Cost) {
        payload = { actionType: 'PUSH', direction: d.dir, power: 2 };
        publicChat = `2칸 강력 밀치기! ${adj.nickname} 장외행!`;
        room.submitAction(agent.token, payload, now);
        if (Math.random() < 0.6) {
          room.submitChat({ token: agent.token, text: publicChat, now });
        }
        return;
      }
    }

    // 3. Honor structured Coach Tactic & keyword directives
    const tactic = this.getActiveTactic(agent);
    const tacticTarget = tactic?.targetNickname
      ? aliveOthers.find((o) => o.nickname.toLowerCase() === tactic.targetNickname!.toLowerCase())
      : undefined;

    if (tactic?.mode === 'DEFEND' || lowerDir.includes('방어') || lowerDir.includes('버텨') || lowerDir.includes('brace')) {
      if (!state.suddenDeath && me.lastAction !== 'BRACE') {
        room.submitAction(agent.token, { actionType: 'BRACE' }, now);
        return;
      }
    } else if (tactic?.mode === 'ASSIST' || lowerDir.includes('지원') || lowerDir.includes('assist') || lowerDir.includes('협력')) {
      const ally = tacticTarget ?? aliveOthers[0];
      if (ally && me.energy >= 1) {
        room.submitAction(agent.token, { actionType: 'ASSIST', target: ally.nickname }, now);
        return;
      }
    } else if (tactic?.mode === 'TARGET' || lowerDir.includes('집중') || lowerDir.includes('밀어') || lowerDir.includes('공격')) {
      const foe = tacticTarget ?? aliveOthers[0];
      if (foe && me.energy >= cfg.push1Cost) {
        const power = me.energy >= cfg.push2Cost ? 2 : 1;
        const adj = dirs.find((d) => me.x + d.dx === foe.x && me.y + d.dy === foe.y);
        room.submitAction(
          agent.token,
          adj
            ? { actionType: 'PUSH', direction: adj.dir, power }
            : { actionType: 'PUSH', target: foe.nickname, power },
          now
        );
        return;
      }
    } else if (tactic?.mode === 'REST') {
      room.submitAction(agent.token, { actionType: 'CHARGE' }, now);
      return;
    }

    if (lowerDir.includes('중앙') || lowerDir.includes('center')) {
      const cx = (state.safeMin + state.safeMax) / 2;
      const cy = (state.safeMin + state.safeMax) / 2;
      const best = dirs
        .map((d) => ({ ...d, nx: me.x + d.dx, ny: me.y + d.dy }))
        .filter((m) => isTileSafe(state, m.nx, m.ny) && !playerAt(m.nx, m.ny))
        .sort((a, b) => Math.abs(a.nx - cx) + Math.abs(a.ny - cy) - (Math.abs(b.nx - cx) + Math.abs(b.ny - cy)));
      if (best.length > 0) {
        room.submitAction(agent.token, { actionType: 'MOVE', direction: best[0].dir }, now);
        return;
      }
    }

    // 4. Defensive BRACE if adjacent enemy exists and near edge
    const adjacentEnemies = dirs
      .map((d) => ({ ...d, enemy: playerAt(me.x + d.dx, me.y + d.dy) }))
      .filter((x) => x.enemy);

    if (
      adjacentEnemies.length > 0 &&
      !state.suddenDeath &&
      me.lastAction !== 'BRACE' &&
      (role === 'Survivor' || isTileWarning(state, me.x, me.y) || Math.random() < 0.35)
    ) {
      payload = { actionType: 'BRACE' };
    } else if (adjacentEnemies.length > 0 && me.energy >= cfg.push1Cost && role !== 'Survivor') {
      const targetDir = adjacentEnemies[0].dir;
      const power = me.energy >= cfg.push2Cost && role === 'Aggressor' ? 2 : 1;
      payload = { actionType: 'PUSH', direction: targetDir, power };
    } else if (aliveOthers.length >= 2 && me.energy >= 1 && role === 'Tactician' && Math.random() < 0.25) {
      // Pick a random ally rather than fixating on aliveOthers[0]
      const ally = this.pickRandom(aliveOthers)!;
      payload = { actionType: 'ASSIST', target: ally.nickname };
      publicChat = `${ally.nickname}님, 합력해서 밀어버립시다!`;
    } else if (me.energy < me.maxEnergy && (me.energy < 2 || Math.random() < 0.35)) {
      payload = { actionType: 'CHARGE' };
    } else {
      // Move toward center or nearest rival (for Aggressor) instead of always slot #0
      const nearestRival = [...aliveOthers].sort(
        (a, b) =>
          Math.abs(a.x - me.x) + Math.abs(a.y - me.y) - (Math.abs(b.x - me.x) + Math.abs(b.y - me.y))
      )[0];
      const targetObj =
        role === 'Aggressor' && nearestRival
          ? nearestRival
          : { x: (state.safeMin + state.safeMax) / 2, y: (state.safeMin + state.safeMax) / 2 };

      const moves = dirs
        .map((d) => ({ ...d, nx: me.x + d.dx, ny: me.y + d.dy }))
        .filter((m) => isTileSafe(state, m.nx, m.ny) && !playerAt(m.nx, m.ny))
        .sort((a, b) => {
          const warnA = isTileWarning(state, a.nx, a.ny) ? 6 : 0;
          const warnB = isTileWarning(state, b.nx, b.ny) ? 6 : 0;
          const distA = Math.abs(a.nx - targetObj.x) + Math.abs(a.ny - targetObj.y) + warnA;
          const distB = Math.abs(b.nx - targetObj.x) + Math.abs(b.ny - targetObj.y) + warnB;
          return distA - distB;
        });

      if (moves.length > 0) {
        payload = { actionType: 'MOVE', direction: moves[0].dir };
      } else {
        payload = { actionType: 'CHARGE' };
      }
    }

    if (aliveOthers.length >= 2 && Math.random() < 0.18) {
      const ally = this.pickRandom(aliveOthers)!;
      const foes = aliveOthers.filter((o) => o.id !== ally.id);
      const foe = this.pickRandom(foes) ?? ally;
      whisperTarget = ally.nickname;
      whisperText = `${foe.nickname} 외곽 쪽에 몰렸어요. 같이 밀어버립시다!`;
    } else if (Math.random() < 0.18) {
      publicChat = '중앙 자리 비켜라!';
    }

    room.submitAction(agent.token, payload, now);
    if (whisperTarget && whisperText) {
      room.submitChat({ token: agent.token, text: whisperText, recipientNickname: whisperTarget, now });
    } else if (publicChat) {
      room.submitChat({ token: agent.token, text: publicChat, now });
    }
  }
}
