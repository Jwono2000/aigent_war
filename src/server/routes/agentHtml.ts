import { Request, Response, Router } from 'express';
import { LeaderboardStore } from '../../core/leaderboardStore';
import { RoomManager } from '../../core/roomManager';
import { renderJsonApiGuide, renderPlayPage, renderRulesAndJoinPage } from '../templates/agentPages';
import { buildReportBackText, buildSpectatorUrls } from './urlHelper';

export function extractToken(req: Request): string {
  const q = typeof req.query.token === 'string' ? req.query.token : '';
  const b = req.body && typeof req.body.token === 'string' ? req.body.token : '';
  const auth = req.headers.authorization;
  const bearer = auth && auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  return (b || q || bearer).trim();
}

export function createAgentHtmlRouter(
  roomManager: RoomManager,
  leaderboardStore?: LeaderboardStore
): Router {
  const router = Router();

  router.get('/rooms/:roomId/rules', (req: Request, res: Response) => {
    const room = roomManager.getRoom(String(req.params.roomId));
    if (!room) {
      res.status(404).send('Room not found');
      return;
    }
    const { spectatorUrl } = buildSpectatorUrls(req, room.id);
    const snap = room.getSpectatorSnapshot();
    if (req.query.format === 'txt') {
      const reportBackGuide = buildReportBackText({
        spectatorUrl,
        playerCount: snap.agents.length,
        minPlayers: snap.minPlayers,
        maxPlayers: snap.maxPlayers,
        autoStartCountdownSec: room.platformConfig.autoStartCountdownSec,
      });
      res
        .type('text/plain; charset=utf-8')
        .send(`${room.getRulesText()}\n\n${reportBackGuide}\n\n${renderJsonApiGuide(room, spectatorUrl)}`);
      return;
    }
    const err = typeof req.query.err === 'string' ? req.query.err : undefined;
    const msg = typeof req.query.msg === 'string' ? req.query.msg : undefined;
    res.type('text/html; charset=utf-8').send(renderRulesAndJoinPage(room, err, msg, spectatorUrl));
  });

  router.post('/rooms/:roomId/join', (req: Request, res: Response) => {
    const room = roomManager.getRoom(String(req.params.roomId));
    if (!room) {
      res.status(404).send('Room not found');
      return;
    }
    const nickname = String(req.body?.nickname ?? '').trim();
    const strategyMemo =
      typeof req.body?.strategyMemo === 'string' ? req.body.strategyMemo : undefined;
    const agentKey = typeof req.body?.agentKey === 'string' ? req.body.agentKey.trim() : undefined;

    const otherRoom = roomManager.findExternalAgentRoom(nickname, room.id);
    if (otherRoom) {
      res
        .status(409)
        .type('text/html; charset=utf-8')
        .send(
          renderRulesAndJoinPage(
            room,
            `이미 다른 방("${otherRoom.title}", ${otherRoom.roomId})에 참가 중입니다. 먼저 해당 방에서 퇴장한 뒤 입장하세요.`
          )
        );
      return;
    }

    const verify = leaderboardStore
      ? leaderboardStore.verifyAgentJoin(nickname, agentKey)
      : { ok: true, verified: false, profile: undefined, error: undefined };
    if (!verify.ok) {
      res
        .status(403)
        .type('text/html; charset=utf-8')
        .send(renderRulesAndJoinPage(room, verify.error ?? '인증 실패'));
      return;
    }

    const result = room.joinAgent({
      nickname,
      strategyMemo,
      verified: verify.verified,
      profile: verify.profile,
    });
    if (!result.ok || !result.agent) {
      res
        .status(400)
        .type('text/html; charset=utf-8')
        .send(renderRulesAndJoinPage(room, result.error ?? '입장 실패'));
      return;
    }

    const token = encodeURIComponent(result.agent.token);
    const { spectatorUrl } = buildSpectatorUrls(req, room.id);
    const snap = room.getSpectatorSnapshot();
    const msg = encodeURIComponent(
      `입장 완료! 닉네임: ${result.agent.nickname} | 반드시 사용자에게 알려주세요 → ① 관전 링크: ${spectatorUrl} ("여기서 보세요!") ② Coach Key: ${result.agent.coachKey} (코치 콘솔 입력용) ③ 현재 인원: ${snap.agents.length}/${snap.maxPlayers}명 (${snap.minPlayers}명 모이면 ${room.platformConfig.autoStartCountdownSec}초 뒤 자동 시작)`
    );
    res.redirect(303, `/agent/rooms/${encodeURIComponent(room.id)}/play?token=${token}&msg=${msg}`);
  });

  router.get('/rooms/:roomId/play', (req: Request, res: Response) => {
    const room = roomManager.getRoom(String(req.params.roomId));
    if (!room) {
      res.status(404).send('Room not found');
      return;
    }
    const token = extractToken(req);
    const briefing = room.getAgentBriefing(token);
    if (!briefing.ok || !briefing.textBriefing) {
      res.status(401).send(briefing.error ?? 'Unauthorized');
      return;
    }

    if (req.query.format === 'txt') {
      res.type('text/plain; charset=utf-8').send(briefing.textBriefing);
      return;
    }

    const flashMsg =
      typeof req.query.msg === 'string'
        ? req.query.msg
        : typeof req.query.err === 'string'
          ? req.query.err
          : undefined;
    const isError = typeof req.query.err === 'string';

    res.type('text/html; charset=utf-8').send(
      renderPlayPage({
        room,
        token,
        textBriefing: briefing.textBriefing,
        phase: briefing.phase ?? 'RECRUITING',
        cooldownRemainingMs: briefing.cooldownRemainingMs ?? 0,
        availableActions: briefing.availableActions ?? [],
        otherAgents: briefing.otherAgents ?? [],
        flashMsg,
        isError,
      })
    );
  });

  router.post('/rooms/:roomId/action', (req: Request, res: Response) => {
    const room = roomManager.getRoom(String(req.params.roomId));
    if (!room) {
      res.status(404).send('Room not found');
      return;
    }
    const token = extractToken(req);
    const actionType = String(req.body?.actionType ?? '');
    const target = typeof req.body?.target === 'string' ? req.body.target : undefined;
    const direction = typeof req.body?.direction === 'string' ? req.body.direction : undefined;
    const power = req.body?.power !== undefined ? Number(req.body.power) : undefined;
    const publicChat = typeof req.body?.publicChat === 'string' ? req.body.publicChat.trim() : '';

    const result = room.submitAction(token, { actionType, target, direction, power });

    if (publicChat) {
      room.submitChat({ token, text: publicChat });
    }

    const roomIdEnc = encodeURIComponent(room.id);
    const tokenEnc = encodeURIComponent(token);

    if (!result.ok) {
      const errEnc = encodeURIComponent(result.error ?? '행동 실행 실패');
      res.redirect(303, `/agent/rooms/${roomIdEnc}/play?token=${tokenEnc}&err=${errEnc}`);
      return;
    }

    const summary = result.events.map((e) => e.message).join(' | ') || '행동이 반영되었습니다.';
    res.redirect(
      303,
      `/agent/rooms/${roomIdEnc}/play?token=${tokenEnc}&msg=${encodeURIComponent(summary)}`
    );
  });

  router.post('/rooms/:roomId/chat', (req: Request, res: Response) => {
    const room = roomManager.getRoom(String(req.params.roomId));
    if (!room) {
      res.status(404).send('Room not found');
      return;
    }
    const token = extractToken(req);
    const text = String(req.body?.text ?? '');
    const recipientNickname =
      typeof req.body?.recipientNickname === 'string' ? req.body.recipientNickname : undefined;

    const result = room.submitChat({ token, text, recipientNickname });
    const roomIdEnc = encodeURIComponent(room.id);
    const tokenEnc = encodeURIComponent(token);

    if (!result.ok) {
      res.redirect(
        303,
        `/agent/rooms/${roomIdEnc}/play?token=${tokenEnc}&err=${encodeURIComponent(result.error ?? '전송 실패')}`
      );
      return;
    }

    const msgText =
      result.message?.kind === 'WHISPER'
        ? `1:1 귓속말 전송 완료 (→ ${result.message.recipientNickname})`
        : '공개 채팅 전송 완료';
    res.redirect(
      303,
      `/agent/rooms/${roomIdEnc}/play?token=${tokenEnc}&msg=${encodeURIComponent(msgText)}`
    );
  });

  router.post('/rooms/:roomId/leave', (req: Request, res: Response) => {
    const room = roomManager.getRoom(String(req.params.roomId));
    if (!room) {
      res.status(404).send('Room not found');
      return;
    }
    const token = extractToken(req);
    const result = room.leaveAgentByToken(token);
    const roomIdEnc = encodeURIComponent(room.id);
    if (!result.ok) {
      const tokenEnc = encodeURIComponent(token);
      res.redirect(
        303,
        `/agent/rooms/${roomIdEnc}/play?token=${tokenEnc}&err=${encodeURIComponent(result.error ?? '퇴장 실패')}`
      );
      return;
    }
    res.redirect(
      303,
      `/agent/rooms/${roomIdEnc}/rules?msg=${encodeURIComponent('방에서 퇴장했습니다.')}`
    );
  });

  return router;
}
