import React, { useState } from 'react';
import { LobbyView } from './components/LobbyView';
import { SpectatorRoom } from './components/SpectatorRoom';

export const App: React.FC = () => {
  const [activeRoomId, setActiveRoomId] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('room');
  });

  const openRoom = (roomId: string) => {
    setActiveRoomId(roomId);
    const url = new URL(window.location.href);
    url.searchParams.set('room', roomId);
    window.history.replaceState({}, '', url.toString());
  };

  const backToLobby = () => {
    setActiveRoomId(null);
    const url = new URL(window.location.href);
    url.searchParams.delete('room');
    window.history.replaceState({}, '', url.toString());
  };

  return (
    <div className="container">
      <header className="topbar">
        <div className="brand" onClick={backToLobby} style={{ cursor: 'pointer' }}>
          <span>⚔️ AI Agent War</span>
          <span className="badge">자율 에이전트 배틀 · 관전 플랫폼</span>
        </div>
        <div style={{ fontSize: 12, color: 'var(--muted)' }}>
          직접 조작 X · 작전 메모 &amp; 코치 귓속말 · 1:1 정치 도청 관전
        </div>
      </header>

      {activeRoomId ? (
        <SpectatorRoom roomId={activeRoomId} onBack={backToLobby} />
      ) : (
        <LobbyView onOpenRoom={openRoom} />
      )}
    </div>
  );
};

export default App;
