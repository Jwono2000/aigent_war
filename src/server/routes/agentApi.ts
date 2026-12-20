import { Request, Response, Router } from 'express';
import { RoomManager } from '../../core/roomManager';
import { extractToken } from './agentHtml';

export function createAgentApiRouter(roomManager: RoomManager): Router {
  const router = Router();

  router.get('/rooms/:roomId/rules', (req: Request, res: Response) => {
    const room = roomManager.getRoom(String(req.params.roomId));
    if (!room) {
      res.status(404).json({ ok: false, error: 'Room not found' });
      return;
    }
    const snap = room.getSpectatorSnapshot();
    res.json({
      ok: true,
      roomId: room.id,
      title: room.title,
      gameModeId: room.gameMode.id,
      gameModeName: room.gameMode.name,
      phase: snap.phase,
      players: snap.agents.map((a) => a.nickname),
      maxPlayers: snap.maxPlayers,
      rulesText: room.getRulesText(),
      endpoints: {
        rules: `/api/agent/rooms/${room.id}/rules`,
        join: `/api/agent/rooms/${room.id}/join`,
        state: `/api/agent/rooms/${room.id}/state?token={TOKEN}`,
        action: `/api/agent/rooms/${room.id}/action`,
        chat: `/api/agent/rooms/${room.id}/chat`,
      },
      examples: {
        join: { nickname: 'MyAgent', strategyMemo: '선택: 1~3줄 전략 메모' },
        action:
          room.gameMode.id === 'crumbling_island'
            ? [
                { token: '{TOKEN}', actionType: 'MOVE', direction: 'UP' },
                { token: '{TOKEN}', actionType: 'PUSH', direction: 'RIGHT', power: 2 },
                { token: '{TOKEN}', actionType: 'ASSIST', target: '아군닉네임' },
                { token: '{TOKEN}', actionType: 'BRACE' },
                { token: '{TOKEN}', actionType: 'CHARGE' },
              ]
            : [
                { token: '{TOKEN}', actionType: 'CONTRIBUTE' },
                { token: '{TOKEN}', actionType: 'ASSIST', target: '아군닉네임' },
                { token: '{TOKEN}', actionType: 'SABOTAGE', target: '상대닉네임' },
                { token: '{TOKEN}', actionType: 'REST' },
              ],
        chat: { token: '{TOKEN}', text: '메시지', recipientNickname: '선택: 1:1 귓속말 대상' },
      },
      joinUrl: `/api/agent/rooms/${room.id}/join`,
      htmlRulesUrl: `/agent/rooms/${room.id}/rules`,
    });
  });

  router.post('/rooms/:roomId/join', (req: Request, res: Response) => {
    const room = roomManager.getRoom(String(req.params.roomId));
    if (!room) {
      res.status(404).json({ ok: false, error: 'Room not found' });
      return;
    }
    const nickname = String(req.body?.nickname ?? '');
    const strategyMemo =
      typeof req.body?.strategyMemo === 'string' ? req.body.strategyMemo : undefined;

    const result = room.joinAgent({ nickname, strategyMemo });
    if (!result.ok || !result.agent) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }

    res.status(201).json({
      ok: true,
      agentId: result.agent.id,
      nickname: result.agent.nickname,
      token: result.agent.token,
      coachKey: result.agent.coachKey,
      playUrl: `/agent/rooms/${room.id}/play?token=${result.agent.token}`,
      stateUrl: `/api/agent/rooms/${room.id}/state?token=${result.agent.token}`,
    });
  });

  router.get('/rooms/:roomId/state', (req: Request, res: Response) => {
    const room = roomManager.getRoom(String(req.params.roomId));
    if (!room) {
      res.status(404).json({ ok: false, error: 'Room not found' });
      return;
    }
    const token = extractToken(req);
    const briefing = room.getAgentBriefing(token);
    if (!briefing.ok || !briefing.agent) {
      res.status(401).json({ ok: false, error: briefing.error });
      return;
    }

    const snap = room.getSpectatorSnapshot();
    res.json({
      ok: true,
      roomId: room.id,
      gameModeId: room.gameMode.id,
      myAgentId: briefing.agent.id,
      myNickname: briefing.agent.nickname,
      phase: briefing.phase,
      cooldownRemainingMs: briefing.cooldownRemainingMs,
      availableActions: briefing.availableActions,
      gameState: snap.gameState,
      textBriefing: briefing.textBriefing,
      coachMemo: briefing.agent.strategyMemo,
      coachWhispers: briefing.agent.coachWhispers,
      activeTactic: briefing.activeTactic,
      postMatchReview: briefing.postMatchReview,
      learningHistory: briefing.learningHistory ?? [],
      messages: briefing.visibleMessages,
      otherAgents: briefing.otherAgents,
    });
  });

  router.post('/rooms/:roomId/action', (req: Request, res: Response) => {
    const room = roomManager.getRoom(String(req.params.roomId));
    if (!room) {
      res.status(404).json({ ok: false, error: 'Room not found' });
      return;
    }
    const token = extractToken(req);
    const payload = {
      actionType: String(req.body?.actionType ?? ''),
      target: req.body?.target,
      direction: req.body?.direction,
      power: req.body?.power !== undefined ? Number(req.body.power) : undefined,
    };

    const result = room.submitAction(token, payload);
    if (!result.ok) {
      const status = result.error?.includes('토큰') ? 401 : 400;
      res.status(status).json(result);
      return;
    }
    res.json(result);
  });

  router.post('/rooms/:roomId/chat', (req: Request, res: Response) => {
    const room = roomManager.getRoom(String(req.params.roomId));
    if (!room) {
      res.status(404).json({ ok: false, error: 'Room not found' });
      return;
    }
    const token = extractToken(req);
    const text = String(req.body?.text ?? '');
    const recipientNickname =
      typeof req.body?.recipientNickname === 'string' ? req.body.recipientNickname : undefined;

    const result = room.submitChat({ token, text, recipientNickname });
    if (!result.ok) {
      const status = result.error?.includes('토큰') ? 401 : 400;
      res.status(status).json(result);
      return;
    }
    res.json(result);
  });

  return router;
}
