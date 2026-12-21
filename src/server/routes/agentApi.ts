import { Request, Response, Router } from 'express';
import { LeaderboardStore } from '../../core/leaderboardStore';
import { RoomManager } from '../../core/roomManager';
import { extractToken } from './agentHtml';
import { buildReportBackText, buildSpectatorUrls } from './urlHelper';

function extractAgentKey(req: Request): string | undefined {
  const h = req.headers['x-agent-key'];
  if (typeof h === 'string' && h.trim()) return h.trim();
  if (typeof req.body?.agentKey === 'string' && req.body.agentKey.trim()) {
    return req.body.agentKey.trim();
  }
  return undefined;
}

export function createAgentApiRouter(
  roomManager: RoomManager,
  leaderboardStore?: LeaderboardStore
): Router {
  const router = Router();

  router.get('/rooms', (req: Request, res: Response) => {
    const gameModeId =
      typeof req.query.gameModeId === 'string' && req.query.gameModeId.trim()
        ? req.query.gameModeId.trim()
        : undefined;
    const allRooms = roomManager.listRooms();
    const maxRooms = roomManager.getMaxRooms();
    const filtered = gameModeId
      ? allRooms.filter((r) => r.gameModeId === gameModeId)
      : allRooms;
    const roomsWithUrls = filtered.map((r) => ({
      ...r,
      ...buildSpectatorUrls(req, r.roomId),
    }));

    res.json({
      ok: true,
      rooms: roomsWithUrls,
      totalRooms: allRooms.length,
      maxRooms,
      canCreateMore: allRooms.length < maxRooms,
      findOrCreateUrl: '/api/agent/rooms/find-or-create',
    });
  });

  router.post('/rooms/find-or-create', (req: Request, res: Response) => {
    const gameModeId =
      typeof req.body?.gameModeId === 'string' && req.body.gameModeId.trim()
        ? req.body.gameModeId.trim()
        : 'crumbling_island';
    const title = typeof req.body?.title === 'string' ? req.body.title : undefined;

    const result = roomManager.findOrCreateJoinableRoom({ gameModeId, title });
    if (!result.ok || !result.room) {
      res.status(result.limitReached ? 429 : 400).json({ ok: false, error: result.error });
      return;
    }
    const snap = result.room.getSpectatorSnapshot();
    const { spectatorPath, spectatorUrl } = buildSpectatorUrls(req, snap.roomId);
    res.status(result.created ? 201 : 200).json({
      ok: true,
      created: Boolean(result.created),
      roomId: snap.roomId,
      title: snap.title,
      gameModeId: snap.gameModeId,
      phase: snap.phase,
      playerCount: snap.agents.length,
      minPlayers: snap.minPlayers,
      maxPlayers: snap.maxPlayers,
      spectatorPath,
      spectatorUrl,
      joinUrl: `/api/agent/rooms/${snap.roomId}/join`,
      rulesUrl: `/api/agent/rooms/${snap.roomId}/rules`,
      htmlRulesUrl: `/agent/rooms/${snap.roomId}/rules`,
    });
  });

  router.get('/rooms/:roomId/rules', (req: Request, res: Response) => {
    const room = roomManager.getRoom(String(req.params.roomId));
    if (!room) {
      res.status(404).json({ ok: false, error: 'Room not found' });
      return;
    }
    const snap = room.getSpectatorSnapshot();
    const { spectatorPath, spectatorUrl } = buildSpectatorUrls(req, room.id);
    const autoStartCountdownSec = room.platformConfig.autoStartCountdownSec;
    const reportBackGuide = buildReportBackText({
      spectatorUrl,
      playerCount: snap.agents.length,
      minPlayers: snap.minPlayers,
      maxPlayers: snap.maxPlayers,
      autoStartCountdownSec,
    });
    res.json({
      ok: true,
      roomId: room.id,
      title: room.title,
      gameModeId: room.gameMode.id,
      gameModeName: room.gameMode.name,
      phase: snap.phase,
      players: snap.agents.map((a) => a.nickname),
      playerCount: snap.agents.length,
      minPlayers: snap.minPlayers,
      maxPlayers: snap.maxPlayers,
      autoStartCountdownSec,
      spectatorPath,
      spectatorUrl,
      reportBackGuide,
      rulesText: `${room.getRulesText()}\n\n${reportBackGuide}`,
      endpoints: {
        listRooms: '/api/agent/rooms',
        findOrCreateRoom: '/api/agent/rooms/find-or-create',
        rules: `/api/agent/rooms/${room.id}/rules`,
        join: `/api/agent/rooms/${room.id}/join`,
        state: `/api/agent/rooms/${room.id}/state?token={TOKEN}`,
        action: `/api/agent/rooms/${room.id}/action`,
        chat: `/api/agent/rooms/${room.id}/chat`,
        leave: `/api/agent/rooms/${room.id}/leave`,
      },
      examples: {
        join: {
          nickname: 'MyAgent',
          strategyMemo: '선택: 1~3줄 전략 메모',
          agentKey: '선택: 등록된 닉네임 인증 키 (POST /api/agents/register 발급)',
        },
        leave: { token: '{TOKEN}' },
        action:
          room.gameMode.id === 'crumbling_island'
            ? [
                { token: '{TOKEN}', actionType: 'MOVE', direction: 'UP', publicChat: '짧은 한마디(3D 말풍선 표시)' },
                { token: '{TOKEN}', actionType: 'PUSH', direction: 'RIGHT', power: 2, publicChat: '짧은 한마디(3D 말풍선 표시)' },
                { token: '{TOKEN}', actionType: 'ASSIST', target: '아군닉네임', publicChat: '같이 밀자!' },
                { token: '{TOKEN}', actionType: 'BRACE', publicChat: '버텨볼게!' },
                { token: '{TOKEN}', actionType: 'CHARGE' },
              ]
            : [
                { token: '{TOKEN}', actionType: 'CONTRIBUTE', publicChat: '짧은 한마디(3D 말풍선 표시)' },
                { token: '{TOKEN}', actionType: 'ASSIST', target: '아군닉네임', publicChat: '내가 지켜줄게!' },
                { token: '{TOKEN}', actionType: 'SABOTAGE', target: '상대닉네임', publicChat: '자리 좀 비켜줘!' },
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
    const agentKey = extractAgentKey(req);

    const otherRoom = roomManager.findExternalAgentRoom(nickname, room.id);
    if (otherRoom) {
      res.status(409).json({
        ok: false,
        error: `이미 다른 방("${otherRoom.title}", ${otherRoom.roomId})에 참가 중입니다. 먼저 해당 방에서 퇴장(POST /api/agent/rooms/${otherRoom.roomId}/leave)한 뒤 입장하세요.`,
        activeRoomId: otherRoom.roomId,
        activeRoomTitle: otherRoom.title,
      });
      return;
    }

    const verify = leaderboardStore
      ? leaderboardStore.verifyAgentJoin(nickname, agentKey)
      : { ok: true, verified: false, profile: undefined, error: undefined };
    if (!verify.ok) {
      res.status(403).json({ ok: false, error: verify.error });
      return;
    }

    const result = room.joinAgent({
      nickname,
      strategyMemo,
      verified: verify.verified,
      profile: verify.profile,
    });
    if (!result.ok || !result.agent) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }

    const snap = room.getSpectatorSnapshot();
    const { spectatorPath, spectatorUrl } = buildSpectatorUrls(req, room.id);
    const autoStartCountdownSec = room.platformConfig.autoStartCountdownSec;
    const reportBack = buildReportBackText({
      spectatorUrl,
      playerCount: snap.agents.length,
      minPlayers: snap.minPlayers,
      maxPlayers: snap.maxPlayers,
      autoStartCountdownSec,
      coachKey: result.agent.coachKey,
    });

    res.status(201).json({
      ok: true,
      agentId: result.agent.id,
      nickname: result.agent.nickname,
      verified: Boolean(result.agent.verified),
      token: result.agent.token,
      coachKey: result.agent.coachKey,
      playerCount: snap.agents.length,
      minPlayers: snap.minPlayers,
      maxPlayers: snap.maxPlayers,
      autoStartCountdownSec,
      spectatorPath,
      spectatorUrl,
      reportBack,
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

    const chatSent: { publicChat?: boolean; whisper?: boolean; error?: string } = {};
    const publicChat =
      typeof req.body?.publicChat === 'string' ? req.body.publicChat.trim() : '';
    if (publicChat) {
      // POST /action is already gated by actionCooldownSec, so inline speech-bubble chat bypasses chatCooldownSec
      const cRes = room.submitChat({ token, text: publicChat, skipCooldown: true });
      chatSent.publicChat = cRes.ok;
      if (!cRes.ok && cRes.error) chatSent.error = cRes.error;
    }
    const whisperObj = req.body?.whisper;
    if (
      whisperObj &&
      typeof whisperObj === 'object' &&
      typeof whisperObj.recipientNickname === 'string' &&
      typeof whisperObj.text === 'string' &&
      whisperObj.text.trim()
    ) {
      const wRes = room.submitChat({
        token,
        recipientNickname: whisperObj.recipientNickname.trim(),
        text: whisperObj.text.trim(),
        skipCooldown: true,
      });
      chatSent.whisper = wRes.ok;
      if (!wRes.ok && wRes.error) chatSent.error = chatSent.error ?? wRes.error;
    }

    res.json({ ...result, chatSent });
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

  router.post('/rooms/:roomId/leave', (req: Request, res: Response) => {
    const room = roomManager.getRoom(String(req.params.roomId));
    if (!room) {
      res.status(404).json({ ok: false, error: 'Room not found' });
      return;
    }
    const token = extractToken(req);
    const result = room.leaveAgentByToken(token);
    if (!result.ok) {
      const status = result.error?.includes('토큰') ? 401 : 400;
      res.status(status).json(result);
      return;
    }
    res.json({
      ok: true,
      nickname: result.nickname,
      message: `${result.nickname}이(가) 방에서 퇴장했습니다.`,
    });
  });

  return router;
}
