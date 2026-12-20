import { Request, Response, Router } from 'express';
import { ConfigStore } from '../../core/configLoader';
import { gameModeRegistry } from '../../core/gameMode';
import { RoomManager } from '../../core/roomManager';

export interface BotController {
  addBotsToRoom(roomId: string, count: number): { ok: boolean; error?: string; added: string[] };
}

export function createPlatformApiRouter(params: {
  roomManager: RoomManager;
  configStore: ConfigStore;
  botController?: BotController;
  onRoomClosed?: (roomId: string) => void;
}): Router {
  const { roomManager, configStore, botController, onRoomClosed } = params;
  const router = Router();

  router.get('/health', (_req: Request, res: Response) => {
    res.json({ ok: true, timestamp: Date.now() });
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
    res.json({ ok: true, rooms: roomManager.listRooms() });
  });

  router.post('/rooms', (req: Request, res: Response) => {
    const gameModeId = String(req.body?.gameModeId ?? 'lifeboat');
    const title = typeof req.body?.title === 'string' ? req.body.title : undefined;
    const overrides = req.body?.overrides && typeof req.body.overrides === 'object' ? req.body.overrides : undefined;

    const result = roomManager.createRoom({ gameModeId, title, overrides });
    if (!result.ok || !result.room) {
      res.status(400).json({ ok: false, error: result.error });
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

  router.post('/rooms/:roomId/stop', (req: Request, res: Response) => {
    const room = roomManager.getRoom(String(req.params.roomId));
    if (!room) {
      res.status(404).json({ ok: false, error: 'Room not found' });
      return;
    }
    const result = room.stopMatch();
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
    if (req.body?.autoRepeat !== undefined) {
      room.setAutoRepeat(Boolean(req.body.autoRepeat));
    }
    res.json({ ok: true, snapshot: room.getSpectatorSnapshot() });
  });

  router.delete('/rooms/:roomId/bots', (req: Request, res: Response) => {
    const room = roomManager.getRoom(String(req.params.roomId));
    if (!room) {
      res.status(404).json({ ok: false, error: 'Room not found' });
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
    onRoomClosed?.(roomId);
    roomManager.deleteRoom(roomId);
    res.json({ ok: true });
  });

  router.post('/rooms/:roomId/start', (req: Request, res: Response) => {
    const room = roomManager.getRoom(String(req.params.roomId));
    if (!room) {
      res.status(404).json({ ok: false, error: 'Room not found' });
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
    const result = room.stopMatch();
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
    if (req.body?.autoRepeat !== undefined) {
      room.setAutoRepeat(Boolean(req.body.autoRepeat));
    }
    res.json({ ok: true, snapshot: room.getSpectatorSnapshot() });
  });

  router.delete('/rooms/:roomId/bots', (req: Request, res: Response) => {
    const room = roomManager.getRoom(String(req.params.roomId));
    if (!room) {
      res.status(404).json({ ok: false, error: 'Room not found' });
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
    onRoomClosed?.(roomId);
    roomManager.deleteRoom(roomId);
    res.json({ ok: true });
  });

  router.post('/rooms/:roomId/next-round', (req: Request, res: Response) => {
    const room = roomManager.getRoom(String(req.params.roomId));
    if (!room) {
      res.status(404).json({ ok: false, error: 'Room not found' });
      return;
    }
    const result = room.advanceFromIntermission();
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
    const result = room.stopMatch();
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
    if (req.body?.autoRepeat !== undefined) {
      room.setAutoRepeat(Boolean(req.body.autoRepeat));
    }
    res.json({ ok: true, snapshot: room.getSpectatorSnapshot() });
  });

  router.delete('/rooms/:roomId/bots', (req: Request, res: Response) => {
    const room = roomManager.getRoom(String(req.params.roomId));
    if (!room) {
      res.status(404).json({ ok: false, error: 'Room not found' });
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
    onRoomClosed?.(roomId);
    roomManager.deleteRoom(roomId);
    res.json({ ok: true });
  });

  router.post('/rooms/:roomId/bots', (req: Request, res: Response) => {
    if (!botController) {
      res.status(501).json({ ok: false, error: 'Bot controller not configured' });
      return;
    }
    const count = Math.min(8, Math.max(1, Number(req.body?.count ?? 4)));
    const result = botController.addBotsToRoom(String(req.params.roomId), count);
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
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

  router.post('/admin/reload-config', (_req: Request, res: Response) => {
    try {
      const reloaded = configStore.reload();
      res.json({ ok: true, platform: reloaded.platform, games: Object.keys(reloaded.games) });
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  return router;
}
