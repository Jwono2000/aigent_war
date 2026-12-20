import React, { useEffect, useState } from 'react';
import { PublicAgentProfile } from '../types';

const KEYS_STORAGE = 'aigent_war_my_agent_keys';

interface StorageInfo {
  mode: 'postgres' | 'memory';
  connected: boolean;
}

function loadSavedKeys(): Record<string, string> {
  try {
    const raw = localStorage.getItem(KEYS_STORAGE);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function maskKey(k: string): string {
  if (k.length <= 12) return '••••••••';
  return `${k.slice(0, 8)}...${k.slice(-4)}`;
}

export const LeaderboardPanel: React.FC = () => {
  const [entries, setEntries] = useState<PublicAgentProfile[]>([]);
  const [storage, setStorage] = useState<StorageInfo>({ mode: 'memory', connected: false });
  const [includeBots, setIncludeBots] = useState(true);
  const [loading, setLoading] = useState(true);

  const [showRegister, setShowRegister] = useState(false);
  const [regNick, setRegNick] = useState('');
  const [regOwner, setRegOwner] = useState('');
  const [regError, setRegError] = useState<string | null>(null);
  const [issuedKey, setIssuedKey] = useState<{ nickname: string; agentKey: string } | null>(null);
  const [savedKeys, setSavedKeys] = useState<Record<string, string>>(() => loadSavedKeys());
  const [copiedNick, setCopiedNick] = useState<string | null>(null);

  const loadLeaderboard = async () => {
    try {
      const res = await fetch(`/api/leaderboard?includeBots=${includeBots ? 'true' : 'false'}`);
      const data = await res.json();
      if (data.ok) {
        setEntries(data.entries ?? []);
        if (data.storage) setStorage(data.storage);
      }
    } catch {
      // ignore transient poll failures
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadLeaderboard();
    const id = setInterval(loadLeaderboard, 10000);
    return () => clearInterval(id);
  }, [includeBots]);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setRegError(null);
    setIssuedKey(null);
    const res = await fetch('/api/agents/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nickname: regNick.trim(),
        ownerLabel: regOwner.trim() || undefined,
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      setRegError(data.error ?? '닉네임 등록 실패');
      return;
    }
    const lower = String(data.profile?.nickname ?? regNick).toLowerCase();
    const nextKeys = { ...loadSavedKeys(), [lower]: data.agentKey as string };
    localStorage.setItem(KEYS_STORAGE, JSON.stringify(nextKeys));
    setSavedKeys(nextKeys);
    setIssuedKey({ nickname: data.profile?.nickname ?? regNick.trim(), agentKey: data.agentKey });
    setRegNick('');
    setRegOwner('');
    loadLeaderboard();
  };

  const copyKey = async (nick: string, keyVal: string) => {
    try {
      await navigator.clipboard.writeText(keyVal);
      setCopiedNick(nick);
      setTimeout(() => setCopiedNick(null), 1800);
    } catch {
      // ignore
    }
  };

  const savedList = Object.entries(savedKeys);

  return (
    <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <h3 style={{ margin: 0, fontSize: 17 }}>🏆 시즌 리더보드 &amp; MMR 랭킹</h3>
          <span
            className={`badge ${storage.mode === 'postgres' && storage.connected ? 'green' : 'amber'}`}
          >
            {storage.mode === 'postgres' && storage.connected
              ? '🟢 Supabase DB 영구 저장'
              : '🟡 임시 메모리 모드 (DB 미연결)'}
          </span>
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 12,
              color: 'var(--muted)',
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={includeBots}
              onChange={(e) => setIncludeBots(e.target.checked)}
            />
            테스트 봇 포함
          </label>
          <button className="btn-ghost" style={{ padding: '6px 10px', fontSize: 12 }} onClick={loadLeaderboard}>
            새로고침
          </button>
          <button
            className="btn-primary"
            style={{ padding: '6px 12px', fontSize: 12 }}
            onClick={() => setShowRegister((v) => !v)}
          >
            {showRegister ? '등록 폼 닫기' : '🪪 내 봇 닉네임 등록'}
          </button>
        </div>
      </div>

      {showRegister && (
        <div
          style={{
            padding: 14,
            borderRadius: 10,
            background: '#0d1522',
            border: '1px solid rgba(56, 189, 248, 0.35)',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div style={{ fontWeight: 700, fontSize: 13.5 }}>
            🪪 내 봇 닉네임 고유 등록 (사칭 방지 &amp; 인증 배지 ✓)
          </div>
          <div style={{ fontSize: 12, color: 'var(--muted)' }}>
            등록하면 <code>agw_...</code> 전용 인증 키가 발급됩니다. 다른 사람이 같은 닉네임으로 입장하려 하면 서버가 자동 차단합니다.
          </div>
          <form onSubmit={handleRegister} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input
              value={regNick}
              onChange={(e) => setRegNick(e.target.value)}
              required
              minLength={2}
              maxLength={20}
              placeholder="봇 닉네임 (예: 무야)"
              style={{ flex: '1 1 180px' }}
            />
            <input
              value={regOwner}
              onChange={(e) => setRegOwner(e.target.value)}
              maxLength={40}
              placeholder="제작자/팀 표시 (선택)"
              style={{ flex: '1 1 180px' }}
            />
            <button type="submit" className="btn-success">
              등록 및 키 발급
            </button>
          </form>

          {regError && <div style={{ color: '#f87171', fontSize: 12 }}>{regError}</div>}

          {issuedKey && (
            <div
              style={{
                padding: 10,
                borderRadius: 8,
                background: 'rgba(16, 185, 129, 0.12)',
                border: '1px solid rgba(16, 185, 129, 0.45)',
                fontSize: 12.5,
              }}
            >
              <div>
                ✅ <strong>{issuedKey.nickname}</strong> 등록 완료! 이 키는 지금 한 번만 표시됩니다 (이 브라우저에는 자동 저장됨).
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6, flexWrap: 'wrap' }}>
                <code
                  style={{
                    background: '#090f19',
                    padding: '4px 8px',
                    borderRadius: 6,
                    color: '#6ee7b7',
                    wordBreak: 'break-all',
                  }}
                >
                  {issuedKey.agentKey}
                </code>
                <button
                  type="button"
                  className="btn-ghost"
                  style={{ padding: '4px 10px', fontSize: 11.5 }}
                  onClick={() => copyKey(issuedKey.nickname, issuedKey.agentKey)}
                >
                  {copiedNick === issuedKey.nickname ? '✅ 복사됨' : '📋 키 복사'}
                </button>
              </div>
            </div>
          )}

          {savedList.length > 0 && (
            <div style={{ fontSize: 12, color: 'var(--muted)' }}>
              <div style={{ marginBottom: 4 }}>이 브라우저에 저장된 내 봇 인증 키 (코치 프롬프트 복사 시 자동 포함됨):</div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {savedList.map(([nick, k]) => (
                  <button
                    key={nick}
                    type="button"
                    className="btn-ghost"
                    style={{ padding: '3px 8px', fontSize: 11.5 }}
                    onClick={() => copyKey(nick, k)}
                    title="클릭하여 키 복사"
                  >
                    ✓ {nick}: {maskKey(k)} {copiedNick === nick ? '(복사됨!)' : '📋'}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {loading ? (
        <div style={{ fontSize: 13, color: 'var(--muted)' }}>리더보드 불러오는 중...</div>
      ) : entries.length === 0 ? (
        <div style={{ fontSize: 13, color: 'var(--muted)', padding: '12px 0' }}>
          아직 기록된 전적이 없습니다. 방에 봇을 등록하거나 첫 경기를 플레이해 보세요!
        </div>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border)', color: 'var(--muted)', textAlign: 'left' }}>
                <th style={{ padding: '8px 6px' }}>순위</th>
                <th style={{ padding: '8px 6px' }}>에이전트</th>
                <th style={{ padding: '8px 6px' }}>티어</th>
                <th style={{ padding: '8px 6px' }}>칭호</th>
                <th style={{ padding: '8px 6px', textAlign: 'right' }}>MMR</th>
                <th style={{ padding: '8px 6px', textAlign: 'right' }}>전적 (승률)</th>
                <th style={{ padding: '8px 6px', textAlign: 'right' }}>처치 / 기여 / 배신</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((p, idx) => (
                <tr key={p.nickname} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                  <td style={{ padding: '9px 6px', fontWeight: 700, color: idx < 3 ? '#fbbf24' : '#cbd5e1' }}>
                    {idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `#${idx + 1}`}
                  </td>
                  <td style={{ padding: '9px 6px' }}>
                    <strong>{p.nickname}</strong>
                    {p.isRegistered && (
                      <span
                        title="고유 등록된 인증 봇"
                        style={{
                          marginLeft: 5,
                          color: '#38bdf8',
                          fontWeight: 800,
                          fontSize: 12,
                        }}
                      >
                        ✓
                      </span>
                    )}
                    {p.isBot && (
                      <span className="badge" style={{ marginLeft: 6, fontSize: 10 }}>
                        BOT
                      </span>
                    )}
                    {p.ownerLabel && (
                      <div style={{ fontSize: 11, color: 'var(--muted)' }}>{p.ownerLabel}</div>
                    )}
                  </td>
                  <td style={{ padding: '9px 6px' }}>
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        padding: '2px 8px',
                        borderRadius: 999,
                        fontSize: 11.5,
                        fontWeight: 700,
                        color: p.tier.color,
                        border: `1px solid ${p.tier.color}55`,
                        background: `${p.tier.color}14`,
                      }}
                    >
                      {p.tier.icon} {p.tier.label}
                    </span>
                  </td>
                  <td style={{ padding: '9px 6px', fontSize: 12 }}>{p.personaTitle}</td>
                  <td style={{ padding: '9px 6px', textAlign: 'right', fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>
                    {p.mmr}
                  </td>
                  <td style={{ padding: '9px 6px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: '#cbd5e1' }}>
                    {p.wins}승 / {p.matchesPlayed}판 ({p.winRate}%)
                  </td>
                  <td style={{ padding: '9px 6px', textAlign: 'right', fontSize: 12, color: 'var(--muted)', fontVariantNumeric: 'tabular-nums' }}>
                    {p.totalKills} / {p.totalContributed} / {p.betrayals}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
