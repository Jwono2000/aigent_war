import { Request, Response, Router } from 'express';
import { ConfigStore } from '../../core/configLoader';
import { gameModeRegistry } from '../../core/gameMode';
import { LeaderboardStore } from '../../core/leaderboardStore';
import { RoomManager } from '../../core/roomManager';

export interface BotController {
  addBotsToRoom(roomId: string, count: number): { ok: boolean; error?: string; added: string[] };
}

function extractAdminPin(req: Request): string | undefined {
  const headerPin = req.headers['x-admin-pin'];
  if (typeof headerPin === 'string' && headerPin.trim()) {
    return headerPin.trim();
  }
  if (typeof req.body?.adminPin === 'string' && req.body.adminPin.trim()) {
    return req.body.adminPin.trim();
  }
  return undefined;
}

export function createPlatformApiRouter(params: {
  roomManager: RoomManager;
  configStore: ConfigStore;
  leaderboardStore?: LeaderboardStore;
  botController?: BotController;
  onRoomClosed?: (roomId: string) => void;
}): Router {
  const { roomManager, configStore, leaderboardStore, botController, onRoomClosed } = params;
  const router = Router();

  const rejectPin = (res: Response): void => {
    res.status(403).json({
      ok: false,
      error: '관리자/방장 PIN이 필요합니다.',
      requiresPin: true,
    });
  };

  router.get('/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      timestamp: Date.now(),
      storage: leaderboardStore?.getStorageInfo() ?? { mode: 'memory', connected: false },
    });
  });

  router.get('/leaderboard', (req: Request, res: Response) => {
    if (!leaderboardStore) {
      res.json({
        ok: true,
        storage: { mode: 'memory', connected: false },
        entries: [],
        recentMatches: [],
      });
      return;
    }
    const includeBots = req.query.includeBots === 'true';
    const rawLimit = Number(req.query.limit ?? 30);
    const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, rawLimit)) : 30;
    res.json({
      ok: true,
      storage: leaderboardStore.getStorageInfo(),
      entries: leaderboardStore.getLeaderboard({ includeBots, limit }),
      recentMatches: leaderboardStore.getRecentMatches(20),
    });
  });

  router.post('/agents/register', async (req: Request, res: Response) => {
    if (!leaderboardStore) {
      res.status(501).json({ ok: false, error: 'Leaderboard store not configured' });
      return;
    }
    const nickname = String(req.body?.nickname ?? '');
    const ownerLabel =
      typeof req.body?.ownerLabel === 'string' ? req.body.ownerLabel : undefined;

    const result = await leaderboardStore.registerAgent({ nickname, ownerLabel });
    if (!result.ok) {
      res.status(result.conflict ? 409 : 400).json({ ok: false, error: result.error });
      return;
    }
    res.status(201).json({
      ok: true,
      agentKey: result.agentKey,
      profile: result.profile,
    });
  });

  router.get('/agents/:nickname', (req: Request, res: Response) => {
    if (!leaderboardStore) {
      res.status(501).json({ ok: false, error: 'Leaderboard store not configured' });
      return;
    }
    const nickname = String(req.params.nickname);
    const profile = leaderboardStore.getProfile(nickname);
    if (!profile) {
      res.status(404).json({ ok: false, error: '등록되거나 전적이 있는 에이전트를 찾을 수 없습니다.' });
      return;
    }
    const lower = profile.nickname.toLowerCase();
    const recentMatches = leaderboardStore
      .getRecentMatches(50)
      .filter((m) => m.rankings.some((r) => r.nickname.toLowerCase() === lower))
      .slice(0, 10);
    res.json({ ok: true, profile, recentMatches });
  });

  router.get('/games', (_req: Request, res: Response) => {
    const games = gameModeRegistry.list().map((g) => {
      const diskCfg = configStore.getGameConfig(g.id) ?? g.getDefaultConfig();
      return {
        id: g.id,
        name: g.name,
        description: g.description,
        config: diskCfg,
      };
    });
    res.json({ ok: true, games });
  });

  router.get('/rooms', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      rooms: roomManager.listRooms(),
      maxRooms: roomManager.getMaxRooms(),
    });
  });

  router.post('/rooms', (req: Request, res: Response) => {
    const gameModeId = String(req.body?.gameModeId ?? 'lifeboat');
    const title = typeof req.body?.title === 'string' ? req.body.title : undefined;
    const overrides =
      req.body?.overrides && typeof req.body.overrides === 'object' ? req.body.overrides : undefined;

    const result = roomManager.createRoom({ gameModeId, title, overrides });
    if (!result.ok || !result.room) {
      res.status(result.limitReached ? 429 : 400).json({ ok: false, error: result.error });
      return;
    }

    res.status(201).json({
      ok: true,
      room: result.room.getSpectatorSnapshot(),
    });
  });

  router.get('/rooms/:roomId', (req: Request, res: Response) => {
    const room = roomManager.getRoom(String(req.params.roomId));
    if (!room) {
      res.status(404).json({ ok: false, error: 'Room not found' });
      return;
    }
    res.json({ ok: true, snapshot: room.getSpectatorSnapshot() });
  });

  router.post('/rooms/:roomId/start', (req: Request, res: Response) => {
    const room = roomManager.getRoom(String(req.params.roomId));
    if (!room) {
      res.status(404).json({ ok: false, error: 'Room not found' });
      return;
    }
    if (!room.verifyAdminPin(extractAdminPin(req))) {
      rejectPin(res);
      return;
    }
    const result = room.startMatch();
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json({ ok: true, snapshot: room.getSpectatorSnapshot() });
  });

  router.post('/rooms/:roomId/stop', (req: Request, res: Response) => {
    const room = roomManager.getRoom(String(req.params.roomId));
    if (!room) {
      res.status(404).json({ ok: false, error: 'Room not found' });
      return;
    }
    if (!room.verifyAdminPin(extractAdminPin(req))) {
      rejectPin(res);
      return;
    }
    const result = room.stopMatch();
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json({ ok: true, snapshot: room.getSpectatorSnapshot() });
  });

  router.post('/rooms/:roomId/next-round', (req: Request, res: Response) => {
    const room = roomManager.getRoom(String(req.params.roomId));
    if (!room) {
      res.status(404).json({ ok: false, error: 'Room not found' });
      return;
    }
    if (!room.verifyAdminPin(extractAdminPin(req))) {
      rejectPin(res);
      return;
    }
    const result = room.advanceFromIntermission();
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json({ ok: true, snapshot: room.getSpectatorSnapshot() });
  });

  router.post('/rooms/:roomId/settings', (req: Request, res: Response) => {
    const room = roomManager.getRoom(String(req.params.roomId));
    if (!room) {
      res.status(404).json({ ok: false, error: 'Room not found' });
      return;
    }
    if (!room.verifyAdminPin(extractAdminPin(req))) {
      rejectPin(res);
      return;
    }
    if (req.body?.autoRepeat !== undefined) {
      room.setAutoRepeat(Boolean(req.body.autoRepeat));
    }
    res.json({ ok: true, snapshot: room.getSpectatorSnapshot() });
  });

  router.post('/rooms/:roomId/bots', (req: Request, res: Response) => {
    const roomId = String(req.params.roomId);
    const room = roomManager.getRoom(roomId);
    if (!room) {
      res.status(404).json({ ok: false, error: 'Room not found' });
      return;
    }
    if (!room.verifyAdminPin(extractAdminPin(req))) {
      rejectPin(res);
      return;
    }
    if (!botController) {
      res.status(501).json({ ok: false, error: 'Bot controller not configured' });
      return;
    }
    const count = Math.min(8, Math.max(1, Number(req.body?.count ?? 4)));
    const result = botController.addBotsToRoom(roomId, count);
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.delete('/rooms/:roomId/bots', (req: Request, res: Response) => {
    const room = roomManager.getRoom(String(req.params.roomId));
    if (!room) {
      res.status(404).json({ ok: false, error: 'Room not found' });
      return;
    }
    if (!room.verifyAdminPin(extractAdminPin(req))) {
      rejectPin(res);
      return;
    }
    const result = room.clearBots();
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json({ ok: true, removedCount: result.removedCount, snapshot: room.getSpectatorSnapshot() });
  });

  router.delete('/rooms/:roomId', (req: Request, res: Response) => {
    const roomId = String(req.params.roomId);
    const room = roomManager.getRoom(roomId);
    if (!room) {
      res.status(404).json({ ok: false, error: 'Room not found' });
      return;
    }
    if (!room.verifyAdminPin(extractAdminPin(req))) {
      rejectPin(res);
      return;
    }
    onRoomClosed?.(roomId);
    roomManager.deleteRoom(roomId);
    res.json({ ok: true });
  });

  router.post('/rooms/:roomId/coach/memo', (req: Request, res: Response) => {
    const room = roomManager.getRoom(String(req.params.roomId));
    if (!room) {
      res.status(404).json({ ok: false, error: 'Room not found' });
      return;
    }
    const nickname = String(req.body?.nickname ?? '');
    const memo = String(req.body?.memo ?? '');
    const coachKey = typeof req.body?.coachKey === 'string' ? req.body.coachKey : undefined;

    const result = room.setStrategyMemo({ nickname, memo, coachKey });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  router.post('/rooms/:roomId/coach/whisper', (req: Request, res: Response) => {
    const room = roomManager.getRoom(String(req.params.roomId));
    if (!room) {
      res.status(404).json({ ok: false, error: 'Room not found' });
      return;
    }
    const nickname = String(req.body?.nickname ?? '');
    const text = String(req.body?.text ?? '');
    const coachKey = typeof req.body?.coachKey === 'string' ? req.body.coachKey : undefined;
    const tactic =
      req.body?.tactic && typeof req.body.tactic === 'object' ? req.body.tactic : undefined;

    const result = room.sendCoachWhisper({ nickname, text, tactic, coachKey });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  router.post('/rooms/:roomId/coach/leave', (req: Request, res: Response) => {
    const room = roomManager.getRoom(String(req.params.roomId));
    if (!room) {
      res.status(404).json({ ok: false, error: 'Room not found' });
      return;
    }
    const nickname = String(req.body?.nickname ?? '');
    const coachKey = typeof req.body?.coachKey === 'string' ? req.body.coachKey : undefined;

    const result = room.leaveAgentByCoach({ nickname, coachKey });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json({ ok: true, nickname: result.nickname, snapshot: room.getSpectatorSnapshot() });
  });

  router.post('/rooms/:roomId/vote', (req: Request, res: Response) => {
    const room = roomManager.getRoom(String(req.params.roomId));
    if (!room) {
      res.status(404).json({ ok: false, error: 'Room not found' });
      return;
    }
    const voterId = String(req.body?.voterId ?? 'spectator');
    const targetNickname = String(req.body?.targetNickname ?? '');
    const result = room.submitVote(voterId, targetNickname);
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json({ ok: true, predictions: room.getPredictionsSummary() });
  });

  router.post('/rooms/:roomId/spectator-chat', (req: Request, res: Response) => {
    const room = roomManager.getRoom(String(req.params.roomId));
    if (!room) {
      res.status(404).json({ ok: false, error: 'Room not found' });
      return;
    }
    const senderName = String(req.body?.senderName ?? '관전자');
    const text = String(req.body?.text ?? '');
    const result = room.submitSpectatorChat(senderName, text);
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json({ ok: true });
  });

  router.post('/admin/reload-config', (req: Request, res: Response) => {
    const globalPin = configStore.getPlatformConfig().adminPin?.trim();
    if (globalPin) {
      const provided = extractAdminPin(req);
      if (!provided || provided !== globalPin) {
        rejectPin(res);
        return;
      }
    }
    try {
      const reloaded = configStore.reload();
      res.json({ ok: true, platform: reloaded.platform, games: Object.keys(reloaded.games) });
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  return router;
}
