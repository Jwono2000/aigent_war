import crypto from 'crypto';
import { ConfigStore, defaultConfigStore } from './configLoader';
import { BaseGameConfig, gameModeRegistry, GameModeRegistry } from './gameMode';
import { LeaderboardStore } from './leaderboardStore';
import { Room } from './room';
import { PhysicsFrame, RoomConfigOverrides, SpectatorSnapshot } from './types';

export interface RoomSummary {
  roomId: string;
  title: string;
  gameModeId: string;
  gameModeName: string;
  phase: string;
  playerCount: number;
  maxPlayers: number;
  matchNumber: number;
  championNickname: string | null;
  requiresAdminPin: boolean;
}

export class RoomManager {
  private rooms = new Map<string, Room<any, any>>();
  private registry: GameModeRegistry;
  private configStore: ConfigStore;
  private leaderboardStore?: LeaderboardStore;
  private tickTimer: NodeJS.Timeout | null = null;
  private physicsTimer: NodeJS.Timeout | null = null;
  private lastPhysicsTickAt = 0;
  private onRoomUpdate?: (roomId: string, snapshot: SpectatorSnapshot) => void;
  private onPhysicsFrame?: (roomId: string, frame: PhysicsFrame) => void;

  constructor(params?: {
    registry?: GameModeRegistry;
    configStore?: ConfigStore;
    leaderboardStore?: LeaderboardStore;
    onRoomUpdate?: (roomId: string, snapshot: SpectatorSnapshot) => void;
  }) {
    this.registry = params?.registry ?? gameModeRegistry;
    this.configStore = params?.configStore ?? defaultConfigStore;
    this.leaderboardStore = params?.leaderboardStore;
    this.onRoomUpdate = params?.onRoomUpdate;
  }

  public getLeaderboardStore(): LeaderboardStore | undefined {
    return this.leaderboardStore;
  }

  public setOnRoomUpdate(cb: (roomId: string, snapshot: SpectatorSnapshot) => void): void {
    this.onRoomUpdate = cb;
    for (const room of this.rooms.values()) {
      room.setOnUpdate((snap) => cb(room.id, snap));
    }
  }

  public setOnPhysicsFrame(cb: (roomId: string, frame: PhysicsFrame) => void): void {
    this.onPhysicsFrame = cb;
    for (const room of this.rooms.values()) {
      room.setOnPhysicsFrame((frame) => cb(room.id, frame));
    }
  }

  public createRoom(params: {
    gameModeId: string;
    title?: string;
    overrides?: RoomConfigOverrides;
    roomId?: string;
    now?: number;
  }): { ok: boolean; error?: string; room?: Room<any, any> } {
    const mode = this.registry.get(params.gameModeId);
    if (!mode) {
      return { ok: false, error: `등록되지 않은 게임 모드입니다: ${params.gameModeId}` };
    }

    const platformCfg = this.configStore.getPlatformConfig();
    const diskGameCfg = this.configStore.getGameConfig<BaseGameConfig>(params.gameModeId);
    const gameCfg = diskGameCfg ?? mode.getDefaultConfig();

    const id = params.roomId ?? `room_${crypto.randomBytes(3).toString('hex')}`;
    if (this.rooms.has(id)) {
      return { ok: false, error: `이미 존재하는 방 ID입니다: ${id}` };
    }

    const title = params.title?.trim() || `${mode.name} 아레나`;
    const room = new Room({
      id,
      title,
      gameMode: mode,
      platformConfig: platformCfg,
      gameConfig: gameCfg,
      overrides: params.overrides,
      now: params.now,
      onUpdate: this.onRoomUpdate ? (snap) => this.onRoomUpdate!(id, snap) : undefined,
      onPhysicsFrame: this.onPhysicsFrame ? (frame) => this.onPhysicsFrame!(id, frame) : undefined,
      onMatchFinished: this.leaderboardStore
        ? (payload) => this.leaderboardStore!.recordMatch(payload)
        : undefined,
    });

    this.rooms.set(id, room);
    return { ok: true, room };
  }

  public getRoom(roomId: string): Room<any, any> | undefined {
    return this.rooms.get(roomId);
  }

  public findExternalAgentRoom(
    nickname: string,
    excludeRoomId?: string
  ): { roomId: string; title: string; phase: string } | undefined {
    const lower = nickname.trim().toLowerCase();
    if (!lower) return undefined;
    for (const room of this.rooms.values()) {
      if (excludeRoomId && room.id === excludeRoomId) continue;
      for (const agent of room.getAgents()) {
        if (!agent.isBot && agent.nickname.toLowerCase() === lower) {
          return {
            roomId: room.id,
            title: room.title,
            phase: room.getPhase(),
          };
        }
      }
    }
    return undefined;
  }

  public listRooms(): RoomSummary[] {
    return Array.from(this.rooms.values()).map((r) => {
      const snap = r.getSpectatorSnapshot();
      return {
        roomId: snap.roomId,
        title: snap.title,
        gameModeId: snap.gameModeId,
        gameModeName: snap.gameModeName,
        phase: snap.phase,
        playerCount: snap.agents.length,
        maxPlayers: snap.maxPlayers,
        matchNumber: snap.matchNumber,
        championNickname: snap.championNickname,
        requiresAdminPin: snap.requiresAdminPin,
      };
    });
  }

  public deleteRoom(roomId: string): boolean {
    return this.rooms.delete(roomId);
  }

  public startTickLoop(intervalMs = 1000): void {
    if (this.tickTimer) return;
    this.tickTimer = setInterval(() => {
      const now = Date.now();
      for (const room of this.rooms.values()) {
        room.tick(now);
      }
    }, intervalMs);
  }

  public stopTickLoop(): void {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  public startPhysicsLoop(intervalMs = 50): void {
    if (this.physicsTimer) return;
    this.lastPhysicsTickAt = Date.now();
    this.physicsTimer = setInterval(() => {
      const now = Date.now();
      const dtMs = Math.min(50, Math.max(10, now - this.lastPhysicsTickAt));
      this.lastPhysicsTickAt = now;
      for (const room of this.rooms.values()) {
        room.physicsStep(dtMs, now);
      }
    }, intervalMs);
  }

  public stopPhysicsLoop(): void {
    if (this.physicsTimer) {
      clearInterval(this.physicsTimer);
      this.physicsTimer = null;
    }
  }
}
