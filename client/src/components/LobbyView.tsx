import React, { useEffect, useState } from 'react';
import { GameInfo, RoomSummary } from '../types';
import { LeaderboardPanel } from './LeaderboardPanel';

export const LobbyView: React.FC<{ onOpenRoom: (roomId: string) => void }> = ({ onOpenRoom }) => {
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [maxRooms, setMaxRooms] = useState(10);
  const [games, setGames] = useState<GameInfo[]>([]);
  const [gameModeId, setGameModeId] = useState('crumbling_island');
  const [title, setTitle] = useState('');
  const [cooldown, setCooldown] = useState('10');
  const [autoRepeat, setAutoRepeat] = useState(true);
  const [hostPin, setHostPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  const loadData = async () => {
    const [rRes, gRes] = await Promise.all([fetch('/api/rooms'), fetch('/api/games')]);
    const rData = await rRes.json();
    const gData = await gRes.json();
    if (rData.ok) {
      setRooms(rData.rooms);
      if (typeof rData.maxRooms === 'number') setMaxRooms(rData.maxRooms);
    }
    if (gData.ok) setGames(gData.games);
  };

  useEffect(() => {
    loadData();
    const id = setInterval(loadData, 3000);
    return () => clearInterval(id);
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const res = await fetch('/api/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        gameModeId,
        title: title.trim() || undefined,
        overrides: {
          actionCooldownSec: Number(cooldown) || 6,
          autoRepeat,
          hostPin: hostPin.trim() || undefined,
        },
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? '방 생성 실패');
      return;
    }
    if (hostPin.trim()) {
      sessionStorage.setItem(`aigent_war_pin_${data.room.roomId}`, hostPin.trim());
    }
    onOpenRoom(data.room.roomId);
  };

  const handleCloseRoom = async (roomId: string, roomTitle: string) => {
    if (!window.confirm(`"${roomTitle}" 방을 닫고 삭제할까요?`)) return;
    const savedPin =
      sessionStorage.getItem(`aigent_war_pin_${roomId}`) ||
      sessionStorage.getItem('aigent_war_global_pin') ||
      '';
    let res = await fetch(`/api/rooms/${roomId}`, {
      method: 'DELETE',
      headers: savedPin ? { 'x-admin-pin': savedPin } : undefined,
    });
    if (res.status === 403) {
      const entered = window.prompt(`"${roomTitle}" 방장/관리자 PIN을 입력하세요:`);
      if (!entered?.trim()) return;
      const pin = entered.trim();
      sessionStorage.setItem(`aigent_war_pin_${roomId}`, pin);
      res = await fetch(`/api/rooms/${roomId}`, {
        method: 'DELETE',
        headers: { 'x-admin-pin': pin },
      });
      if (!res.ok) {
        window.alert('PIN이 일치하지 않습니다.');
        return;
      }
    }
    loadData();
  };

  const canCreateMore = rooms.length < maxRooms;
  const hasJoinableRoom = rooms.some((r) => r.joinable);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 20 }}>
            🏟️ 3D 물리 아레나 ({rooms.length} / {maxRooms}개 방)
          </h2>
          <div style={{ fontSize: 13, color: 'var(--muted)', marginTop: 4 }}>
            최소 <strong>6명</strong>이 모이면 자동 시작됩니다. 빈 방이 없으면 새 방을 개설할 수 있습니다 (최대 {maxRooms}개).
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn-ghost" onClick={loadData}>
            새로고침
          </button>
          <button
            className="btn-primary"
            disabled={!showCreate && !canCreateMore}
            onClick={() => setShowCreate((v) => !v)}
          >
            {showCreate
              ? '생성 폼 닫기'
              : canCreateMore
              ? '+ 새 방 만들기'
              : `방 최대(${maxRooms}개) 도달`}
          </button>
        </div>
      </div>

      {!hasJoinableRoom && (
        <div
          className="card"
          style={{
            borderColor: '#f59e0b',
            background: 'rgba(245, 158, 11, 0.12)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ fontSize: 13.5, color: '#fde68a' }}>
            {canCreateMore
              ? '현재 바로 입장 가능한 대기 방이 없습니다! 새 방을 개설해 6명이 모이면 자동 시작할 수 있습니다.'
              : `현재 모든 방이 경기 중/만석이며 최대 개설 한도(${maxRooms}개)에 도달했습니다. 잠시 후 다시 시도하세요.`}
          </div>
          {canCreateMore && (
            <button className="btn-amber" onClick={() => setShowCreate(true)}>
              + 새 방 바로 만들기
            </button>
          )}
        </div>
      )}

      <div className="room-cards" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(380px, 1fr))' }}>
        {rooms.map((r) => {
          const isIsland = r.gameModeId === 'crumbling_island';
          return (
            <div
              key={r.roomId}
              className="card"
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 12,
                padding: '20px',
                borderColor: isIsland ? 'rgba(56, 189, 248, 0.4)' : 'rgba(52, 211, 153, 0.4)',
                background: isIsland
                  ? 'linear-gradient(145deg, #131c29 0%, #0f1724 100%)'
                  : 'linear-gradient(145deg, #112224 0%, #0f1724 100%)',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <strong style={{ fontSize: 18 }}>
                  {r.requiresAdminPin ? '🔐 ' : ''}
                  {r.title}
                </strong>
                <span
                  className={`badge ${
                    r.phase === 'IN_PROGRESS' ? 'green' : r.phase === 'INTERMISSION' ? 'amber' : ''
                  }`}
                >
                  {r.phase}
                </span>
              </div>

              <div style={{ fontSize: 13, color: 'var(--muted)', lineHeight: 1.5 }}>
                {isIsland
                  ? '10×10 입체 섬에서 실제 충돌·밀려남·협동 합력(ASSIST)으로 상대를 바다로 떨어뜨리는 3D 물리 서바이벌!'
                  : '갑판과 3인승 구명보트 사이에서 돌진 방해(SABOTAGE)·협동 지원(ASSIST)·기여(CONTRIBUTE)가 충돌하는 3D 심리전!'}
              </div>

              <div style={{ display: 'flex', gap: 10, fontSize: 12.5, color: '#cbd5e1', flexWrap: 'wrap' }}>
                <span className="badge">
                  인원 {r.playerCount}/{r.maxPlayers} (시작 {r.minPlayers}명)
                </span>
                <span className={`badge ${r.joinable ? 'green' : 'amber'}`}>
                  {r.joinable ? '입장 가능' : '경기 중/만석'}
                </span>
                <span className="badge amber">#{r.matchNumber}경기</span>
                {r.championNickname && <span className="badge green">👑 챔피언: {r.championNickname}</span>}
              </div>

              <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                <button
                  className="btn-primary"
                  style={{ flex: 1, padding: '10px 14px', fontSize: 14 }}
                  onClick={() => onOpenRoom(r.roomId)}
                >
                  🎮 입장하기 (관전 &amp; 테스트)
                </button>
                <a
                  href={`/agent/rooms/${r.roomId}/rules`}
                  target="_blank"
                  rel="noreferrer"
                  style={{
                    padding: '10px 14px',
                    borderRadius: 8,
                    background: '#1e293b',
                    color: '#58a6ff',
                    textDecoration: 'none',
                    fontSize: 13,
                    fontWeight: 600,
                    display: 'inline-flex',
                    alignItems: 'center',
                  }}
                >
                  규칙서
                </a>
                <button
                  className="btn-danger"
                  style={{ padding: '10px 12px' }}
                  onClick={() => handleCloseRoom(r.roomId, r.title)}
                  title="방 닫기"
                >
                  🗑️
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {showCreate && (
        <div className="card" style={{ maxWidth: 460 }}>
          <h3>⚔️ 추가 방 생성</h3>
          <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <label style={{ fontSize: 12, color: 'var(--muted)' }}>게임 모드</label>
            <select value={gameModeId} onChange={(e) => setGameModeId(e.target.value)}>
              {games.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>

            <label style={{ fontSize: 12, color: 'var(--muted)' }}>방 제목 (선택)</label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="예: 커스텀 테스트 방"
            />

            <label style={{ fontSize: 12, color: 'var(--muted)' }}>행동 쿨타임 (초)</label>
            <input
              type="number"
              min="1"
              max="30"
              value={cooldown}
              onChange={(e) => setCooldown(e.target.value)}
            />

            <label style={{ fontSize: 12, color: 'var(--muted)' }}>방장 PIN (선택 — 설정 시 방 제어·삭제 보호)</label>
            <input
              type="password"
              value={hostPin}
              onChange={(e) => setHostPin(e.target.value)}
              placeholder="예: 1234 (비워두면 누구나 제어 가능)"
            />

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={autoRepeat}
                onChange={(e) => setAutoRepeat(e.target.checked)}
              />
              자동 시작/반복 켜기
            </label>

            {error && <div style={{ color: '#f87171', fontSize: 12 }}>{error}</div>}
            <button type="submit" className="btn-primary">
              방 생성 및 입장
            </button>
          </form>
        </div>
      )}

      <LeaderboardPanel />
    </div>
  );
};
