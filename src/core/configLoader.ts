import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { PlatformConfig } from './types';

const PlatformConfigSchema = z.object({
  port: z.number().int().positive().default(3000),
  defaultActionCooldownSec: z.number().positive().default(6),
  chatCooldownSec: z.number().nonnegative().default(2),
  afkTimeoutSec: z.number().positive().default(45),
  afkAutoActionIntervalSec: z.number().positive().default(10),
  intermissionDurationSec: z.number().positive().default(30),
  autoStartCountdownSec: z.number().positive().default(15),
  maxCoachWhispersPerMatch: z.number().int().nonnegative().default(3),
  maxStrategyMemoLength: z.number().int().positive().default(300),
  maxChatLength: z.number().int().positive().default(240),
  bountyBase: z.number().nonnegative().default(100),
  bountyIncrementPerWin: z.number().nonnegative().default(50),
  maxRooms: z.number().int().min(1).max(50).default(10),
  adminPin: z.string().optional(),
});

export interface LifeboatConfig {
  id: 'lifeboat';
  name: string;
  description: string;
  minPlayers: number;
  maxPlayers: number;
  actionCooldownSec: number;
  matchDurationSec: number;
  suddenDeathDurationSec: number;
  gaugeTarget: number;
  escapeSeats: number;
  initialEnergy: number;
  maxEnergy: number;
  contributeEnergyCost: number;
  contributeGaugeGain: number;
  contributeSeatScoreGain: number;
  restEnergyGain: number;
  sabotageEnergyCost: number;
  sabotageTargetSeatLoss: number;
  sabotageTargetEnergyLoss: number;
  sabotageAttackerSeatGain: number;
  sabotageGaugePenalty: number;
  suddenDeathEnergyDrainPerTick: number;
  suddenDeathTickSec: number;
  suddenDeathGaugeMultiplier: number;
  rulesTemplate: string;
}

const LifeboatConfigSchema = z.object({
  id: z.literal('lifeboat'),
  name: z.string(),
  description: z.string(),
  minPlayers: z.number().int().min(2),
  maxPlayers: z.number().int().min(2),
  actionCooldownSec: z.number().positive(),
  matchDurationSec: z.number().positive(),
  suddenDeathDurationSec: z.number().positive(),
  gaugeTarget: z.number().positive(),
  escapeSeats: z.number().int().positive(),
  initialEnergy: z.number().nonnegative(),
  maxEnergy: z.number().positive(),
  contributeEnergyCost: z.number().nonnegative(),
  contributeGaugeGain: z.number().positive(),
  contributeSeatScoreGain: z.number().nonnegative(),
  restEnergyGain: z.number().positive(),
  sabotageEnergyCost: z.number().nonnegative(),
  sabotageTargetSeatLoss: z.number().nonnegative(),
  sabotageTargetEnergyLoss: z.number().nonnegative(),
  sabotageAttackerSeatGain: z.number().nonnegative(),
  sabotageGaugePenalty: z.number().nonnegative(),
  suddenDeathEnergyDrainPerTick: z.number().nonnegative(),
  suddenDeathTickSec: z.number().positive(),
  suddenDeathGaugeMultiplier: z.number().positive(),
  rulesTemplate: z.string(),
});

export interface CrumblingIslandConfig {
  id: 'crumbling_island';
  name: string;
  description: string;
  minPlayers: number;
  maxPlayers: number;
  actionCooldownSec: number;
  matchDurationSec: number;
  gridSize: number;
  zoneShrinkIntervalSec: number;
  suddenDeathDelaySec: number;
  suddenDeathTileCollapseSec: number;
  initialEnergy: number;
  maxEnergy: number;
  push1Cost: number;
  push2Cost: number;
  chargeGain: number;
  rulesTemplate: string;
}

const CrumblingIslandConfigSchema = z.object({
  id: z.literal('crumbling_island'),
  name: z.string(),
  description: z.string(),
  minPlayers: z.number().int().min(2),
  maxPlayers: z.number().int().min(2),
  actionCooldownSec: z.number().positive(),
  matchDurationSec: z.number().positive(),
  gridSize: z.number().int().min(4),
  zoneShrinkIntervalSec: z.number().positive(),
  suddenDeathDelaySec: z.number().positive(),
  suddenDeathTileCollapseSec: z.number().positive(),
  initialEnergy: z.number().nonnegative(),
  maxEnergy: z.number().positive(),
  push1Cost: z.number().nonnegative(),
  push2Cost: z.number().nonnegative(),
  chargeGain: z.number().positive(),
  rulesTemplate: z.string(),
});

export interface AllConfigs {
  platform: PlatformConfig;
  games: {
    lifeboat: LifeboatConfig;
    crumbling_island: CrumblingIslandConfig;
    [key: string]: unknown;
  };
}

function resolveConfigRoot(): string {
  const candidates = [
    path.resolve(process.cwd(), 'config'),
    path.resolve(__dirname, '../../config'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  return candidates[0];
}

export class ConfigStore {
  private configRoot: string;
  private configs: AllConfigs;

  constructor(configRoot?: string) {
    this.configRoot = configRoot ?? resolveConfigRoot();
    this.configs = this.loadAllFromDisk();
  }

  private readJson(filePath: string): unknown {
    const raw = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(raw);
  }

  private loadAllFromDisk(): AllConfigs {
    const platformRaw = this.readJson(path.join(this.configRoot, 'platform.json'));
    const platform = PlatformConfigSchema.parse(platformRaw);

    const lifeboatRaw = this.readJson(path.join(this.configRoot, 'games', 'lifeboat.json'));
    const lifeboat = LifeboatConfigSchema.parse(lifeboatRaw);

    const islandRaw = this.readJson(path.join(this.configRoot, 'games', 'crumbling_island.json'));
    const crumbling_island = CrumblingIslandConfigSchema.parse(islandRaw);

    return {
      platform,
      games: {
        lifeboat,
        crumbling_island,
      },
    };
  }

  public reload(): AllConfigs {
    this.configs = this.loadAllFromDisk();
    return this.configs;
  }

  public getPlatformConfig(): PlatformConfig {
    const envPin = process.env.ADMIN_PIN?.trim();
    return {
      ...this.configs.platform,
      adminPin: envPin || this.configs.platform.adminPin?.trim() || undefined,
    };
  }

  public getGameConfig<T extends object>(gameId: string): T | undefined {
    const cfg = this.configs.games[gameId];
    return cfg ? ({ ...(cfg as object) } as T) : undefined;
  }

  public getAll(): AllConfigs {
    return this.configs;
  }
}

export const defaultConfigStore = new ConfigStore();

export function renderRulesTemplate(template: string, config: Record<string, unknown>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => {
    const val = config[key];
    return val !== undefined ? String(val) : `{{${key}}}`;
  });
}
