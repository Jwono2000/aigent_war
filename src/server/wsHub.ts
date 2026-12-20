import http from 'http';
import { WebSocket, WebSocketServer } from 'ws';
import { RoomManager } from '../core/roomManager';
import { PhysicsFrame, SpectatorSnapshot } from '../core/types';

export class WsHub {
  private wss: WebSocketServer;
  private subscribers = new Map<string, Set<WebSocket>>();

  constructor(server: http.Server, roomManager: RoomManager) {
    this.wss = new WebSocketServer({ server, path: '/ws' });

    this.wss.on('connection', (ws, req) => {
      const url = new URL(req.url ?? '/ws', 'http://localhost');
      const roomId = url.searchParams.get('roomId') ?? '';

      if (!roomId) {
        ws.close(1008, 'roomId required');
        return;
      }

      const room = roomManager.getRoom(roomId);
      if (!room) {
        ws.close(1008, 'Room not found');
        return;
      }

      if (!this.subscribers.has(roomId)) {
        this.subscribers.set(roomId, new Set());
      }
      this.subscribers.get(roomId)!.add(ws);

      // Send initial snapshot immediately
      ws.send(JSON.stringify({ type: 'SNAPSHOT', snapshot: room.getSpectatorSnapshot() }));

      ws.on('close', () => {
        this.subscribers.get(roomId)?.delete(ws);
      });
    });
  }

  public broadcast(roomId: string, snapshot: SpectatorSnapshot): void {
    const clients = this.subscribers.get(roomId);
    if (!clients || clients.size === 0) return;

    const payload = JSON.stringify({ type: 'SNAPSHOT', snapshot });
    for (const ws of clients) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(payload);
      }
    }
  }

  public broadcastPhysicsFrame(roomId: string, frame: PhysicsFrame): void {
    const clients = this.subscribers.get(roomId);
    if (!clients || clients.size === 0) return;

    const payload = JSON.stringify({ type: 'PHYSICS_FRAME', frame });
    for (const ws of clients) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(payload);
      }
    }
  }

  public notifyRoomClosed(roomId: string): void {
    const clients = this.subscribers.get(roomId);
    if (!clients) return;

    const payload = JSON.stringify({ type: 'ROOM_CLOSED', roomId });
    for (const ws of clients) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(payload);
      }
      ws.close(1000, 'Room closed');
    }
    this.subscribers.delete(roomId);
  }

  public close(): void {
    this.wss.close();
  }
}
