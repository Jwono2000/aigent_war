import React, { useEffect, useRef, useState } from 'react';
import { getSpectatorBoard } from '../boards/registry';
import { PhysicsFrame, SpectatorSnapshot } from '../types';
import { CoachPanel } from './CoachPanel';
import { CommsPanel } from './CommsPanel';
import { PredictionPanel } from './PredictionPanel';
import { TierIcon } from './TierIcon';

export const SpectatorRoom: React.FC<{ roomId: string; onBack: () => void }> = ({
  roomId,
  onBack,
}) => {
  const [snapshot, setSnapshot] = useState<SpectatorSnapshot | null>(null);
  const [copied, setCopied] = useState(false);
  const [tickMs, setTickMs] = useState(() => Date.now());
  const [adminPin, setAdminPin] = useState(
    () =>
      sessionStorage.getItem(`aigent_war_pin_${roomId}`) ||
      sessionStorage.getItem('aigent_war_global_pin') ||
      ''
  );
  const [pinError, setPinError] = useState<string | null>(null);
  const [myNickname, setMyNickname] = useState<string>(() => {
    try {
      return localStorage.getItem('aigent_war_my_nick') ?? '';
    } catch {
      return '';
    }
  });
  const [coachKeysByNick, setCoachKeysByNick] = useState<Record<string, string>>(() => {
    try {
      const raw = localStorage.getItem('aigent_war_coach_keys');
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  });
  const lastSyncClientMs = useRef<number>(Date.now());
  const physicsFrameRef = useRef<PhysicsFrame | null>(null);

  const handleChangeMyNickname = (val: string) => {
    setMyNickname(val);
    try {
      localStorage.setItem('aigent_war_my_nick', val);
    } catch {
      // ignore storage errors
    }
  };

  const handleSetCoachKey = (slot: string, val: string) => {
    setCoachKeysByNick((prev) => {
      const next = { ...prev };
      if (val) next[slot] = val;
      else delete next[slot];
      try {
        localStorage.setItem('aigent_war_coach_keys', JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const getSavedCoachKey = (nick: string): string => {
    return coachKeysByNick[`${roomId}:${nick.trim().toLowerCase()}`] ?? '';
  };

  const isMyAgent = (nick: string): boolean => {
    const lower = nick.trim().toLowerCase();
    if (!lower) return false;
    if (myNickname.trim().toLowerCase() === lower) return true;
    if (Boolean(coachKeysByNick[`${roomId}:${lower}`])) return true;
    try {
      const rawReg = localStorage.getItem('aigent_war_my_agent_keys');
      if (rawReg) {
        const parsed = JSON.parse(rawReg);
        if (parsed && typeof parsed[lower] === 'string' && parsed[lower]) return true;
      }
    } catch {
      // ignore storage errors
    }
    return false;
  };

  useEffect(() => {
    setAdminPin(
      sessionStorage.getItem(`aigent_war_pin_${roomId}`) ||
        sessionStorage.getItem('aigent_war_global_pin') ||
        ''
    );
    setPinError(null);
  }, [roomId]);

  const adminFetch = async (url: string, init: RequestInit = {}): Promise<Response> => {
    const buildHeaders = (pinVal: string): Record<string, string> => {
      const h: Record<string, string> = {
        ...((init.headers as Record<string, string> | undefined) ?? {}),
      };
      if (pinVal.trim()) {
        h['x-admin-pin'] = pinVal.trim();
      }
      return h;
    };

    let res = await fetch(url, { ...init, headers: buildHeaders(adminPin) });
    if (res.status === 403) {
      const entered = window.prompt('이 방의 관리자/방장 PIN을 입력하세요:');
      if (!entered?.trim()) {
        setPinError('관리자/방장 PIN이 필요합니다.');
        return res;
      }
      const nextPin = entered.trim();
      setAdminPin(nextPin);
      sessionStorage.setItem(`aigent_war_pin_${roomId}`, nextPin);
      res = await fetch(url, { ...init, headers: buildHeaders(nextPin) });
      if (res.status === 403) {
        setPinError('PIN이 일치하지 않습니다.');
      } else {
        setPinError(null);
      }
    } else if (pinError) {
      setPinError(null);
    }
    return res;
  };

  const handleSetPinButton = () => {
    const entered = window.prompt('방장/관리자 PIN 입력 (비우고 확인 시 해제):', adminPin);
    if (entered === null) return;
    const trimmed = entered.trim();
    setAdminPin(trimmed);
    setPinError(null);
    if (trimmed) {
      sessionStorage.setItem(`aigent_war_pin_${roomId}`, trimmed);
    } else {
      sessionStorage.removeItem(`aigent_war_pin_${roomId}`);
    }
  };

  const applySnapshot = (next: SpectatorSnapshot) => {
    lastSyncClientMs.current = Date.now();
    if (next.phase !== 'IN_PROGRESS') {
      physicsFrameRef.current = null;
    }
    setSnapshot(next);
  };

  useEffect(() => {
    let active = true;
    physicsFrameRef.current = null;

    fetch(`/api/rooms/${roomId}`)
      .then((r) => {
        if (r.status === 404 && active) {
          onBack();
          return null;
        }
        return r.json();
      })
      .then((d) => {
        if (active && d?.ok) applySnapshot(d.snapshot);
      });

    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${window.location.host}/ws?roomId=${encodeURIComponent(roomId)}`);
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'ROOM_CLOSED' && active) {
          onBack();
          return;
        }
        if (msg.type === 'PHYSICS_FRAME' && active) {
          physicsFrameRef.current = msg.frame;
          return;
        }
        if (msg.type === 'SNAPSHOT' && active) {
          applySnapshot(msg.snapshot);
        }
      } catch {
        // ignore parse errors
      }
    };

    const poll = setInterval(() => {
      fetch(`/api/rooms/${roomId}`)
        .then((r) => {
          if (r.status === 404 && active) {
            onBack();
            return null;
          }
          return r.json();
        })
        .then((d) => {
          if (active && d?.ok) applySnapshot(d.snapshot);
        })
        .catch(() => undefined);
    }, 2500);

    const animTimer = setInterval(() => {
      if (active) setTickMs(Date.now());
    }, 500);

    return () => {
      active = false;
      ws.close();
      clearInterval(poll);
      clearInterval(animTimer);
    };
  }, [roomId]);

  if (!snapshot) {
    return <div className="card">방 정보를 불러오는 중...</div>;
  }

  const liveNow = snapshot.now + Math.max(0, tickMs - lastSyncClientMs.current);
  const liveSnapshot: SpectatorSnapshot = { ...snapshot, now: liveNow };

  const rulesUrl = `${window.location.origin}/agent/rooms/${snapshot.roomId}/rules`;
  const Board = getSpectatorBoard(snapshot.gameModeId);
  const champion = snapshot.agents.find((a) => a.isChampion);
  const hasBots = snapshot.agents.some((a) => a.isBot);

  const copyRulesUrl = () => {
    navigator.clipboard.writeText(rulesUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleAddBots = async (count: number) => {
    await adminFetch(`/api/rooms/${snapshot.roomId}/bots`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ count }),
    });
  };

  const handleClearBots = async () => {
    const res = await adminFetch(`/api/rooms/${snapshot.roomId}/bots`, { method: 'DELETE' });
    const d = await res.json();
    if (d.ok && d.snapshot) applySnapshot(d.snapshot);
  };

  const handleStart = async () => {
    const res = await adminFetch(`/api/rooms/${snapshot.roomId}/start`, { method: 'POST' });
    const d = await res.json();
    if (d.ok && d.snapshot) applySnapshot(d.snapshot);
  };

  const handleStop = async () => {
    const res = await adminFetch(`/api/rooms/${snapshot.roomId}/stop`, { method: 'POST' });
    const d = await res.json();
    if (d.ok && d.snapshot) applySnapshot(d.snapshot);
  };

  const handleToggleAutoRepeat = async () => {
    const res = await adminFetch(`/api/rooms/${snapshot.roomId}/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ autoRepeat: !snapshot.autoRepeat }),
    });
    const d = await res.json();
    if (d.ok && d.snapshot) applySnapshot(d.snapshot);
  };

  const handleNextRound = async () => {
    const res = await adminFetch(`/api/rooms/${snapshot.roomId}/next-round`, { method: 'POST' });
    const d = await res.json();
    if (d.ok && d.snapshot) applySnapshot(d.snapshot);
  };

  const handleCloseRoom = async () => {
    if (!window.confirm(`"${snapshot.title}" 방을 닫고 삭제할까요?`)) return;
    const res = await adminFetch(`/api/rooms/${snapshot.roomId}`, { method: 'DELETE' });
    if (res.ok) onBack();
  };

  const lastMatch = snapshot.matchHistory[0];

  return (
    <div>
      <div
        className="card"
        style={{
          marginBottom: 14,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <button className="btn-ghost" onClick={onBack}>
            ← 로비
          </button>
          <div>
            <div style={{ fontWeight: 800, fontSize: 17 }}>{snapshot.title}</div>
            <div style={{ fontSize: 12, color: 'var(--muted)' }}>
              {snapshot.gameModeName} · #{snapshot.matchNumber}경기 · 인원 {snapshot.agents.length}/{snapshot.maxPlayers} (최소 {snapshot.minPlayers}명) · 쿨타임 {snapshot.actionCooldownSec}초
            </div>
          </div>
          <span
            className={`badge ${
              snapshot.phase === 'IN_PROGRESS' ? 'green' : snapshot.phase === 'INTERMISSION' ? 'amber' : ''
            }`}
          >
            {snapshot.phase}
          </span>
        </div>

        <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap', alignItems: 'center' }}>
          {snapshot.phase !== 'IN_PROGRESS' && (
            <>
              <button
                className="btn-primary"
                onClick={() => handleAddBots(1)}
                disabled={snapshot.agents.length >= snapshot.maxPlayers}
              >
                + 테스트 플레이어 1명
              </button>
              <button
                className="btn-primary"
                onClick={() => {
                  const needed = snapshot.minPlayers - snapshot.agents.length;
                  const count = needed > 0 ? needed : Math.min(2, snapshot.maxPlayers - snapshot.agents.length);
                  handleAddBots(Math.max(1, count));
                }}
                disabled={snapshot.agents.length >= snapshot.maxPlayers}
              >
                {snapshot.agents.length < snapshot.minPlayers
                  ? `+ ${snapshot.minPlayers}명 채우기 (${snapshot.minPlayers - snapshot.agents.length}명)`
                  : '+ 테스트 플레이어 추가'}
              </button>
            </>
          )}
          {snapshot.phase !== 'IN_PROGRESS' && hasBots && (
            <button className="btn-ghost" onClick={handleClearBots}>
              🧹 비우기
            </button>
          )}
          {snapshot.phase === 'RECRUITING' && (
            <button
              className="btn-success"
              onClick={handleStart}
              disabled={snapshot.agents.length < snapshot.minPlayers}
            >
              ▶ 게임 시작
            </button>
          )}
          {snapshot.phase === 'INTERMISSION' && (
            <button className="btn-amber" onClick={handleNextRound}>
              ▶ 다음 경기 시작
            </button>
          )}
          {snapshot.phase !== 'RECRUITING' && (
            <button className="btn-danger" onClick={handleStop}>
              ⏹ 게임 정지
            </button>
          )}
          <button className="btn-ghost" onClick={copyRulesUrl}>
            {copied ? '✅ 복사됨' : '📋 규칙서 URL'}
          </button>
          <a
            href={rulesUrl}
            target="_blank"
            rel="noreferrer"
            style={{
              padding: '8px 11px',
              borderRadius: 8,
              background: '#1e293b',
              color: '#58a6ff',
              textDecoration: 'none',
              fontSize: 12,
              fontWeight: 600,
            }}
          >
            에이전트 ↗
          </a>
          <button
            className={snapshot.autoRepeat ? 'btn-amber' : 'btn-ghost'}
            onClick={handleToggleAutoRepeat}
            title="자동 시작/반복"
          >
            🔁 {snapshot.autoRepeat ? 'ON' : 'OFF'}
          </button>
          {snapshot.requiresAdminPin && (
            <button
              className={adminPin ? 'btn-success' : 'btn-ghost'}
              onClick={handleSetPinButton}
              title="방장/관리자 PIN 입력"
            >
              🔐 PIN
            </button>
          )}
          <button className="btn-danger" onClick={handleCloseRoom} title="방 닫기">
            🗑️
          </button>
        </div>
      </div>

      {pinError && (
        <div
          className="card"
          style={{ marginBottom: 12, borderColor: '#f87171', color: '#fca5a5', fontSize: 13 }}
        >
          🔐 {pinError}
        </div>
      )}

      {champion && (
        <div className="champ-banner">
          <div>
            <strong>
              👑 디펜딩 챔피언: <TierIcon agent={champion} size={11} />
              {champion.nickname}
            </strong>
            <span style={{ marginLeft: 12, fontSize: 13, color: '#fde68a' }}>
              🔥 {champion.winStreak}연승 중 · 💰 현상금 {champion.bounty}
            </span>
          </div>
          {snapshot.phase === 'INTERMISSION' && (
            <span className="badge amber">
              {snapshot.intermissionEndsAt
                ? `다음 라운드까지 ${Math.max(0, Math.ceil((snapshot.intermissionEndsAt - liveNow) / 1000))}초`
                : '수동 대기 중'}
            </span>
          )}
        </div>
      )}

      {snapshot.phase === 'INTERMISSION' && lastMatch && (
        <div className="card" style={{ marginBottom: 14, borderColor: '#f59e0b' }}>
          <h3>🏁 제 {lastMatch.matchNumber}경기 결과 &amp; 자동 복기: {lastMatch.summary}</h3>

          {lastMatch.rankings
            .filter((r) => isMyAgent(r.nickname))
            .map((mine) => {
              const sum = lastMatch.agentSummaries?.find((s) => s.agentId === mine.agentId);
              const total = lastMatch.rankings.length;
              const rankLabel =
                mine.rank === 1
                  ? '🥇 1위 우승!'
                  : mine.rank === 2
                  ? '🥈 2위'
                  : mine.rank === 3
                  ? '🥉 3위'
                  : `#${mine.rank}위`;
              const savedKey = getSavedCoachKey(mine.nickname);
              return (
                <div
                  key={`mine-${mine.agentId}`}
                  style={{
                    marginBottom: 14,
                    padding: '14px 16px',
                    borderRadius: 12,
                    background:
                      mine.rank === 1
                        ? 'linear-gradient(135deg, rgba(251, 191, 36, 0.22) 0%, rgba(16, 185, 129, 0.14) 100%)'
                        : 'linear-gradient(135deg, rgba(56, 189, 248, 0.18) 0%, rgba(15, 23, 42, 0.8) 100%)',
                    border:
                      mine.rank === 1
                        ? '2px solid #fbbf24'
                        : '2px solid rgba(56, 189, 248, 0.75)',
                    boxShadow:
                      mine.rank === 1
                        ? '0 0 24px rgba(251, 191, 36, 0.22)'
                        : '0 0 18px rgba(56, 189, 248, 0.16)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                      <span
                        style={{
                          fontSize: 22,
                          fontWeight: 900,
                          color: mine.rank === 1 ? '#fde047' : '#e0f2fe',
                        }}
                      >
                        {rankLabel}
                        <span style={{ fontSize: 13, fontWeight: 600, color: '#cbd5e1', marginLeft: 6 }}>
                          / {total}명
                        </span>
                      </span>
                      <span className="badge" style={{ background: 'rgba(56,189,248,0.22)', color: '#7dd3fc', borderColor: '#38bdf8' }}>
                        ⭐ 내 에이전트
                      </span>
                      <strong style={{ fontSize: 17 }}>
                        {mine.nickname}
                        {mine.verified && (
                          <span style={{ marginLeft: 4, color: '#38bdf8' }} title="인증된 등록 봇">
                            ✓
                          </span>
                        )}
                      </strong>
                      <span className={`badge ${mine.survived ? 'green' : 'red'}`}>
                        {mine.survived ? '✅ 생존' : '❌ 탈락'}
                      </span>
                    </div>

                    {mine.newMmr !== undefined && (
                      <div style={{ fontSize: 14, fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        {mine.tier && (
                          <span style={{ color: mine.tier.color }}>
                            {mine.tier.icon} {mine.tier.label} {mine.newMmr}
                          </span>
                        )}
                        {mine.mmrDelta !== undefined && (
                          <span
                            className={`badge ${mine.mmrDelta >= 0 ? 'green' : 'red'}`}
                            style={{ fontSize: 12.5 }}
                          >
                            {mine.mmrDelta >= 0 ? `+${mine.mmrDelta}` : mine.mmrDelta} MMR
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {mine.personaTitle && (
                    <div style={{ fontSize: 12, color: '#cbd5e1', marginTop: 6 }}>{mine.personaTitle}</div>
                  )}
                  <div style={{ fontSize: 13, color: '#f1f5f9', marginTop: 6 }}>
                    {sum ? sum.oneLineSummary : mine.reason}
                  </div>
                  {sum && (
                    <div style={{ marginTop: 8, fontSize: 12.5, color: '#fde68a', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                      <span>💡 다음 판 추천 전략: {sum.suggestedMemo}</span>
                      <button
                        type="button"
                        className="btn-primary"
                        style={{ padding: '5px 10px', fontSize: 11.5 }}
                        onClick={async () => {
                          await fetch(`/api/rooms/${snapshot.roomId}/coach/memo`, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              nickname: mine.nickname,
                              memo: sum.suggestedMemo,
                              coachKey: savedKey || undefined,
                            }),
                          });
                        }}
                      >
                        📝 다음 판 메모로 적용
                      </button>
                    </div>
                  )}
                </div>
              );
            })}

          {lastMatch.highlights && lastMatch.highlights.length > 0 && (
            <div style={{ marginBottom: 14 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: '#fde68a', marginBottom: 8 }}>
                🎬 경기 하이라이트 (명장면)
              </div>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                {lastMatch.highlights.map((h) => (
                  <div
                    key={h.id}
                    style={{
                      flex: '1 1 240px',
                      padding: '10px 12px',
                      borderRadius: 10,
                      background:
                        h.kind === 'BETRAYAL'
                          ? 'rgba(239, 68, 68, 0.14)'
                          : h.kind === 'SYNERGY_KO'
                          ? 'rgba(56, 189, 248, 0.14)'
                          : 'rgba(245, 158, 11, 0.14)',
                      border:
                        h.kind === 'BETRAYAL'
                          ? '1px solid rgba(248, 113, 113, 0.5)'
                          : h.kind === 'SYNERGY_KO'
                          ? '1px solid rgba(56, 189, 248, 0.5)'
                          : '1px solid rgba(251, 191, 36, 0.45)',
                    }}
                  >
                    <div style={{ fontWeight: 800, fontSize: 13.5, color: '#f8fafc' }}>
                      {h.icon} {h.title}
                    </div>
                    <div style={{ fontSize: 12, color: '#e2e8f0', marginTop: 4, lineHeight: 1.4 }}>
                      {h.detail}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {lastMatch.rankings.map((r) => {
              const sum = lastMatch.agentSummaries?.find((s) => s.agentId === r.agentId);
              const mine = isMyAgent(r.nickname);
              const meta = snapshot.agents.find((a) => a.id === r.agentId || a.nickname === r.nickname);
              const canApplyMemo = Boolean(getSavedCoachKey(r.nickname)) || Boolean(meta?.isBot);
              const rankText =
                r.rank === 1 ? '🥇 1위' : r.rank === 2 ? '🥈 2위' : r.rank === 3 ? '🥉 3위' : `#${r.rank}위`;
              return (
                <div
                  key={r.agentId}
                  className={`player-tile ${r.survived ? 'in-seat' : 'eliminated'}`}
                  style={{
                    minWidth: 230,
                    flex: '1 1 230px',
                    borderColor: mine
                      ? '#38bdf8'
                      : r.rank === 1
                      ? '#fbbf24'
                      : undefined,
                    boxShadow: mine ? '0 0 0 1px rgba(56,189,248,0.45)' : undefined,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      <span
                        style={{
                          fontSize: 12.5,
                          fontWeight: 900,
                          color: r.rank === 1 ? '#fde047' : r.rank <= 3 ? '#f8fafc' : '#94a3b8',
                        }}
                      >
                        {rankText}
                      </span>
                      <span>
                        {r.nickname}
                        {r.verified && (
                          <span style={{ marginLeft: 4, color: '#38bdf8', fontSize: 12 }} title="인증된 등록 봇">
                            ✓
                          </span>
                        )}
                      </span>
                      {mine && (
                        <span className="badge" style={{ fontSize: 10, color: '#7dd3fc', borderColor: '#38bdf8' }}>
                          ⭐ 내 봇
                        </span>
                      )}
                    </strong>
                    {r.newMmr !== undefined && (
                      <span style={{ fontSize: 11.5, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        {r.tier && (
                          <span style={{ color: r.tier.color }}>
                            {r.tier.icon} {r.newMmr}
                          </span>
                        )}
                        {r.mmrDelta !== undefined && (
                          <span style={{ color: r.mmrDelta >= 0 ? '#4ade80' : '#f87171' }}>
                            ({r.mmrDelta >= 0 ? `+${r.mmrDelta}` : r.mmrDelta} MMR)
                          </span>
                        )}
                      </span>
                    )}
                  </div>
                  {r.personaTitle && (
                    <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>{r.personaTitle}</div>
                  )}
                  <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 3 }}>
                    {sum ? sum.oneLineSummary : r.reason}
                  </div>
                  {sum && (
                    <div style={{ marginTop: 6, fontSize: 11.5, color: '#fde68a', lineHeight: 1.35 }}>
                      💡 {sum.suggestedMemo}
                      {canApplyMemo && (
                        <div style={{ marginTop: 5 }}>
                          <button
                            type="button"
                            className="btn-ghost"
                            style={{ padding: '3px 8px', fontSize: 11 }}
                            onClick={async () => {
                              const savedKey = getSavedCoachKey(r.nickname);
                              await fetch(`/api/rooms/${snapshot.roomId}/coach/memo`, {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({
                                  nickname: r.nickname,
                                  memo: sum.suggestedMemo,
                                  coachKey: savedKey || undefined,
                                }),
                              });
                            }}
                          >
                            📝 다음 판 메모로 적용
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="arena-grid">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Board snapshot={liveSnapshot} physicsFrameRef={physicsFrameRef} />
          <CommsPanel snapshot={liveSnapshot} />
        </div>

        <div className="right-stack">
          <CoachPanel
            snapshot={liveSnapshot}
            myNickname={myNickname}
            onChangeMyNickname={handleChangeMyNickname}
            coachKeysByNick={coachKeysByNick}
            onSetCoachKey={handleSetCoachKey}
          />
          <PredictionPanel snapshot={liveSnapshot} />
        </div>
      </div>
    </div>
  );
};
