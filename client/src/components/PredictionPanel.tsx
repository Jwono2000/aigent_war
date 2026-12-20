import React, { useMemo, useState } from 'react';
import { SpectatorSnapshot } from '../types';
import { TierIcon } from './TierIcon';

export const PredictionPanel: React.FC<{ snapshot: SpectatorSnapshot }> = ({ snapshot }) => {
  const voterId = useMemo(() => {
    const key = 'aigent_war_voter_id';
    let v = localStorage.getItem(key);
    if (!v) {
      v = `spec_${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem(key, v);
    }
    return v;
  }, []);

  const [myVote, setMyVote] = useState<string | null>(null);

  const voteFor = async (targetNickname: string) => {
    const res = await fetch(`/api/rooms/${snapshot.roomId}/vote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ voterId, targetNickname }),
    });
    if (res.ok) {
      setMyVote(targetNickname);
    }
  };

  return (
    <div className="card">
      <h3>
        <span>🏆 승부 예측 투표</span>
        <span className="badge">총 {snapshot.predictions.totalVotes}표</span>
      </h3>

      {snapshot.phase === 'INTERMISSION' && snapshot.predictions.winningTarget && (
        <div
          style={{
            marginBottom: 10,
            padding: '6px 10px',
            borderRadius: 8,
            background: 'rgba(34, 197, 94, 0.14)',
            fontSize: 12,
            color: '#4ade80',
          }}
        >
          우승: <strong>{snapshot.predictions.winningTarget}</strong> · 적중 관전자{' '}
          {snapshot.predictions.correctVotersCount ?? 0}명!
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {snapshot.agents.map((a) => {
          const count = snapshot.predictions.counts[a.nickname] ?? 0;
          const pct = snapshot.predictions.percentages[a.nickname] ?? 0;
          const isMine = myVote === a.nickname;
          return (
            <div key={a.id} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <button
                className={isMine ? 'btn-success' : 'btn-ghost'}
                style={{ padding: '4px 10px', minWidth: 112, textAlign: 'left', display: 'inline-flex', alignItems: 'center' }}
                disabled={snapshot.phase === 'INTERMISSION'}
                onClick={() => voteFor(a.nickname)}
              >
                <TierIcon agent={a} size={10} />
                {a.nickname}
              </button>
              <div className="progress-track" style={{ height: 10, flex: 1 }}>
                <div className="progress-fill" style={{ width: `${pct}%` }} />
              </div>
              <span style={{ fontSize: 12, minWidth: 56, textAlign: 'right', color: 'var(--muted)' }}>
                {pct}% ({count})
              </span>
            </div>
          );
        })}
        {snapshot.agents.length === 0 && (
          <div style={{ fontSize: 12, color: 'var(--muted)' }}>참가자 입장 후 투표할 수 있습니다.</div>
        )}
      </div>
    </div>
  );
};
