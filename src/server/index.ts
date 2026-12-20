import { BotRunner } from '../bots/botRunner';
import { createServerApp } from './app';

async function main() {
  const holder: { runner: BotRunner | null } = { runner: null };

  const ctx = createServerApp({
    botControllerFactory: (roomManager) => {
      const runner = new BotRunner(roomManager);
      holder.runner = runner;
      return runner;
    },
  });

  await ctx.leaderboardStore.init();

  const port = Number(process.env.PORT) || ctx.configStore.getPlatformConfig().port || 3000;

  ctx.roomManager.startTickLoop(1000, (closedId) => ctx.wsHub.notifyRoomClosed(closedId));
  ctx.roomManager.startPhysicsLoop(50); // 20Hz server-authoritative matter-js physics
  holder.runner?.start(800);

  // Seed 2 permanent public rooms (1 per game mode), auto-starting when 6 players gather
  ctx.roomManager.createRoom({
    roomId: 'room-island',
    gameModeId: 'crumbling_island',
    title: '🏝️ 무너지는 섬 3D 물리 테스트 방',
    permanent: true,
    overrides: { autoRepeat: true },
  });

  ctx.roomManager.createRoom({
    roomId: 'room-lifeboat',
    gameModeId: 'lifeboat',
    title: '🚤 구명보트 3D 물리 테스트 방',
    permanent: true,
    overrides: { autoRepeat: true },
  });

  ctx.server.listen(port, () => {
    console.log(`[aigent_war] Server listening on http://localhost:${port}`);
  });
}

void main();
