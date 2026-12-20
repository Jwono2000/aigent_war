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
  minPlayers: number;
  maxPlayers: number;
  joinable: boolean;
  matchNumber: number;
  championNickname: string | null;
  requiresAdminPin: boolean;
}

export class RoomManager {
  private rooms = new Map<string, Room<any, any>>();
  private permanentRoomIds = new Set<string>();
  private emptySince = new Map<string, number>();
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

  public getMaxRooms(): number {
    return this.configStore.getPlatformConfig().maxRooms ?? 10;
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
    permanent?: boolean;
    now?: number;
  }): { ok: boolean; error?: string; limitReached?: boolean; room?: Room<any, any> } {
    const mode = this.registry.get(params.gameModeId);
    if (!mode) {
      return { ok: false, error: `등록되지 않은 게임 모드입니다: ${params.gameModeId}` };
    }

    const platformCfg = this.configStore.getPlatformConfig();
    const maxRooms = platformCfg.maxRooms ?? 10;
    if (this.rooms.size >= maxRooms) {
      return {
        ok: false,
        limitReached: true,
        error: `최대 개설 가능 방 수(${maxRooms}개)에 도달했습니다. 기존 방의 경기가 끝나거나 자리가 날 때까지 기다려 주세요.`,
      };
    }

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
    if (params.permanent) {
      this.permanentRoomIds.add(id);
    }
    return { ok: true, room };
  }

  public getRoom(roomId: string): Room<any, any> | undefined {
    return this.rooms.get(roomId);
  }

  public findJoinableRoom(gameModeId?: string): Room<any, any> | undefined {
    const candidates = Array.from(this.rooms.values()).filter((r) => {
      if (gameModeId && r.gameMode.id !== gameModeId) return false;
      return r.getPhase() !== 'IN_PROGRESS' && r.getAgents().length < r.gameConfig.maxPlayers;
    });
    if (candidates.length === 0) return undefined;
    // Prefer populated waiting rooms so agents congregate to hit 6 players faster
    candidates.sort((a, b) => b.getAgents().length - a.getAgents().length);
    return candidates[0];
  }

  public findOrCreateJoinableRoom(params: {
    gameModeId: string;
    title?: string;
    overrides?: RoomConfigOverrides;
    now?: number;
  }): {
    ok: boolean;
    created?: boolean;
    limitReached?: boolean;
    error?: string;
    room?: Room<any, any>;
  } {
    const existing = this.findJoinableRoom(params.gameModeId);
    if (existing) {
      return { ok: true, created: false, room: existing };
    }
    const created = this.createRoom({
      gameModeId: params.gameModeId,
      title: params.title,
      overrides: { autoRepeat: true, ...params.overrides },
      now: params.now,
    });
    if (!created.ok || !created.room) {
      return { ok: false, limitReached: created.limitReached, error: created.error };
    }
    return { ok: true, created: true, room: created.room };
  }

  public cleanupEmptyExtraRooms(
    now = Date.now(),
    emptyTtlMs = 10 * 60 * 1000,
    onClosed?: (roomId: string) => void
  ): string[] {
    const removed: string[] = [];
    for (const [id, room] of this.rooms.entries()) {
      if (this.permanentRoomIds.has(id)) continue;
      if (room.getPhase() === 'RECRUITING' && room.getAgents().length === 0) {
        const since = this.emptySince.get(id);
        if (since === undefined) {
          this.emptySince.set(id, now);
        } else if (now - since >= emptyTtlMs) {
          this.rooms.delete(id);
          this.emptySince.delete(id);
          removed.push(id);
          onClosed?.(id);
        }
      } else {
        this.emptySince.delete(id);
      }
    }
    return removed;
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
      const joinable = snap.phase !== 'IN_PROGRESS' && snap.agents.length < snap.maxPlayers;
      return {
        roomId: snap.roomId,
        title: snap.title,
        gameModeId: snap.gameModeId,
        gameModeName: snap.gameModeName,
        phase: snap.phase,
        playerCount: snap.agents.length,
        minPlayers: snap.minPlayers,
        maxPlayers: snap.maxPlayers,
        joinable,
        matchNumber: snap.matchNumber,
        championNickname: snap.championNickname,
        requiresAdminPin: snap.requiresAdminPin,
      };
    });
  }

  public deleteRoom(roomId: string): boolean {
    this.permanentRoomIds.delete(roomId);
    this.emptySince.delete(roomId);
    return this.rooms.delete(roomId);
  }

  public startTickLoop(intervalMs = 1000, onRoomAutoClosed?: (roomId: string) => void): void {
    if (this.tickTimer) return;
    this.tickTimer = setInterval(() => {
      const now = Date.now();
      for (const room of this.rooms.values()) {
        room.tick(now);
      }
      this.cleanupEmptyExtraRooms(now, 10 * 60 * 1000, onRoomAutoClosed);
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
