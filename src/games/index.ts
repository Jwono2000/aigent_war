import { gameModeRegistry } from '../core/gameMode';
import { crumblingIslandGameMode } from './crumblingIsland';
import { lifeboatGameMode } from './lifeboat';

let registered = false;

export function registerAllGames(): void {
  if (registered) return;
  gameModeRegistry.register(lifeboatGameMode);
  gameModeRegistry.register(crumblingIslandGameMode);
  registered = true;
}

export { lifeboatGameMode, crumblingIslandGameMode };
