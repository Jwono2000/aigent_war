import React from 'react';
import { PublicAgentInfo, TierInfo } from '../types';

export const DEFAULT_TIER: TierInfo = {
  id: 'UNRANKED',
  label: '배치 전',
  icon: '🌱',
  color: '#94a3b8',
};

export function resolveTier(agent?: Pick<PublicAgentInfo, 'tier' | 'mmr'>): {
  tier: TierInfo;
  tooltip: string;
} {
  const tier = agent?.tier ?? DEFAULT_TIER;
  const tooltip =
    agent?.tier && agent.mmr !== undefined
      ? `${tier.label} · ${agent.mmr} MMR`
      : `${tier.label} (전적 없음)`;
  return { tier, tooltip };
}

export const TierIcon: React.FC<{
  agent?: Pick<PublicAgentInfo, 'tier' | 'mmr'>;
  size?: number;
}> = ({ agent, size = 12 }) => {
  const { tier, tooltip } = resolveTier(agent);
  return (
    <span
      title={tooltip}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: size + 6,
        height: size + 6,
        borderRadius: '50%',
        fontSize: size,
        lineHeight: 1,
        background: `${tier.color}26`,
        border: `1px solid ${tier.color}88`,
        marginRight: 4,
        verticalAlign: 'middle',
        flexShrink: 0,
      }}
    >
      {tier.icon}
    </span>
  );
};
