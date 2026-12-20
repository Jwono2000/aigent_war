import express, { Express } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { ConfigStore, defaultConfigStore } from '../core/configLoader';
import { LeaderboardStore } from '../core/leaderboardStore';
import { RoomManager } from '../core/roomManager';
import { registerAllGames } from '../games';
import { createAgentApiRouter } from './routes/agentApi';
import { createAgentHtmlRouter } from './routes/agentHtml';
import { BotController, createPlatformApiRouter } from './routes/platformApi';
import { WsHub } from './wsHub';

export interface AppContext {
  app: Express;
  server: http.Server;
  roomManager: RoomManager;
  configStore: ConfigStore;
  leaderboardStore: LeaderboardStore;
  wsHub: WsHub;
}

export function createServerApp(options?: {
  configStore?: ConfigStore;
  leaderboardStore?: LeaderboardStore;
  botControllerFactory?: (roomManager: RoomManager) => BotController;
  publicDir?: string;
}): AppContext {
  registerAllGames();
  const configStore = options?.configStore ?? defaultConfigStore;
  const leaderboardStore = options?.leaderboardStore ?? new LeaderboardStore();
  const roomManager = new RoomManager({ configStore, leaderboardStore });
  const botController = options?.botControllerFactory
    ? options.botControllerFactory(roomManager)
    : undefined;

  const app = express();
  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-admin-pin, x-agent-key');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  const server = http.createServer(app);
  const wsHub = new WsHub(server, roomManager);

  app.use('/agent', createAgentHtmlRouter(roomManager, leaderboardStore));
  app.use('/api/agent', createAgentApiRouter(roomManager, leaderboardStore));
  app.use(
    '/api',
    createPlatformApiRouter({
      roomManager,
      configStore,
      leaderboardStore,
      botController,
      onRoomClosed: (roomId) => wsHub.notifyRoomClosed(roomId),
    })
  );

  const publicDir =
    options?.publicDir ?? path.resolve(process.cwd(), 'dist', 'public');
  if (fs.existsSync(publicDir)) {
    app.use(express.static(publicDir));
    app.get(/^(?!\/(api|agent|ws)).*/, (_req, res) => {
      res.sendFile(path.join(publicDir, 'index.html'));
    });
  }

  roomManager.setOnRoomUpdate((roomId, snapshot) => {
    wsHub.broadcast(roomId, snapshot);
  });
  roomManager.setOnPhysicsFrame((roomId, frame) => {
    wsHub.broadcastPhysicsFrame(roomId, frame);
  });

  return { app, server, roomManager, configStore, leaderboardStore, wsHub };
}
