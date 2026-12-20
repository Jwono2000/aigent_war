import React from 'react';
import { PhysicsFrame, SpectatorSnapshot } from '../types';
import { CrumblingIslandBoard } from './CrumblingIslandBoard';
import { LifeboatBoard } from './LifeboatBoard';

export interface BoardProps {
  snapshot: SpectatorSnapshot;
  physicsFrameRef: React.MutableRefObject<PhysicsFrame | null>;
}

export type BoardComponent = React.FC<BoardProps>;

const BOARD_REGISTRY: Record<string, BoardComponent> = {
  lifeboat: LifeboatBoard,
  crumbling_island: CrumblingIslandBoard,
};

export function getSpectatorBoard(gameModeId: string): BoardComponent {
  return BOARD_REGISTRY[gameModeId] ?? LifeboatBoard;
}
