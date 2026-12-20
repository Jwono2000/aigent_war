import React, { useState } from 'react';
import { SpectatorSnapshot } from '../types';
import { TierIcon } from './TierIcon';

type TabKind = 'ALL' | 'PUBLIC' | 'WHISPER' | 'EVENTS' | 'SPECTATOR';

export const CommsPanel: React.FC<{ snapshot: SpectatorSnapshot }> = ({ snapshot }) => {
  const [tab, setTab] = useState<TabKind>('ALL');
  const [specName, setSpecName] = useState('관전자1');
  const [specText, setSpecText] = useState('');
  const [sending, setSending] = useState(false);

  const sendSpectatorChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!specText.trim()) return;
    setSending(true);
    try {
      await fetch(`/api/rooms/${snapshot.roomId}/spectator-chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ senderName: specName, text: specText }),
      });
      setSpecText('');
    } finally {
      setSending(false);
    }
  };

  const renderFeed = () => {
    if (tab === 'EVENTS') {
      const evs = [...snapshot.events].reverse();
      return evs.map((ev) => (
        <div key={ev.id} className="msg-item SYSTEM">
          <span style={{ color: 'var(--muted)', marginRight: 6 }}>
            {new Date(ev.timestamp).toLocaleTimeString()}
          </span>
          {ev.message}
        </div>
      ));
    }

    if (tab === 'SPECTATOR') {
      return [...snapshot.spectatorChat].reverse().map((m) => (
        <div key={m.id} className="msg-item SPECTATOR">
          <span style={{ color: 'var(--muted)', marginRight: 6 }}>
            {new Date(m.timestamp).toLocaleTimeString()}
          </span>
          <strong>{m.senderNickname}:</strong> {m.text}
        </div>
      ));
    }

    const filtered = snapshot.chatMessages.filter((m) => {
      if (tab === 'PUBLIC') return m.kind === 'PUBLIC' || m.kind === 'SYSTEM';
      if (tab === 'WHISPER') return m.kind === 'WHISPER';
      return true;
    });

    if (filtered.length === 0) {
      return <div style={{ color: 'var(--muted)', fontSize: 12 }}>아직 메시지가 없습니다.</div>;
    }

    const findAgent = (id?: string, nickname?: string) =>
      snapshot.agents.find(
        (a) => (id && a.id === id) || (nickname && a.nickname === nickname)
      );

    return [...filtered].reverse().map((m) => (
      <div key={m.id} className={`msg-item ${m.kind}`}>
        <span style={{ color: 'var(--muted)', marginRight: 6 }}>
          {new Date(m.timestamp).toLocaleTimeString()}
        </span>
        {m.kind === 'WHISPER' ? (
          <>
            <span className="badge purple" style={{ marginRight: 6 }}>
              🔒 1:1 귓속말
            </span>
            <strong>
              <TierIcon agent={findAgent(m.senderId, m.senderNickname)} size={9} />
              {m.senderNickname} ➔{' '}
              <TierIcon agent={findAgent(m.recipientId, m.recipientNickname)} size={9} />
              {m.recipientNickname}:
            </strong>{' '}
            {m.text}
          </>
        ) : m.kind === 'SYSTEM' ? (
          <>
            <span className="badge amber" style={{ marginRight: 6 }}>
              SYSTEM
            </span>
            {m.text}
          </>
        ) : (
          <>
            <strong>
              <TierIcon agent={findAgent(m.senderId, m.senderNickname)} size={9} />
              {m.senderNickname}:
            </strong>{' '}
            {m.text}
          </>
        )}
      </div>
    ));
  };

  return (
    <div className="card">
      <h3>
        <span>💬 실시간 소통 & 1:1 귓속말 로그 (관전자 전용 도청)</span>
      </h3>
      <div className="comms-tabs">
        <button className={tab === 'ALL' ? 'active' : ''} onClick={() => setTab('ALL')}>
          전체 ({snapshot.chatMessages.length})
        </button>
        <button className={tab === 'PUBLIC' ? 'active' : ''} onClick={() => setTab('PUBLIC')}>
          공개 채팅
        </button>
        <button className={tab === 'WHISPER' ? 'active' : ''} onClick={() => setTab('WHISPER')}>
          🔒 1:1 귓속말 ({snapshot.chatMessages.filter((m) => m.kind === 'WHISPER').length})
        </button>
        <button className={tab === 'EVENTS' ? 'active' : ''} onClick={() => setTab('EVENTS')}>
          경기 로그 ({snapshot.events.length})
        </button>
        <button className={tab === 'SPECTATOR' ? 'active' : ''} onClick={() => setTab('SPECTATOR')}>
          관전 채팅 ({snapshot.spectatorChat.length})
        </button>
      </div>

      <div className="log-feed">{renderFeed()}</div>

      <form onSubmit={sendSpectatorChat} style={{ display: 'flex', gap: 6, marginTop: 10 }}>
        <input
          value={specName}
          onChange={(e) => setSpecName(e.target.value)}
          placeholder="관전자 닉네임"
          style={{ width: 110 }}
        />
        <input
          value={specText}
          onChange={(e) => setSpecText(e.target.value)}
          placeholder="관전 채팅 입력..."
          style={{ flex: 1 }}
        />
        <button type="submit" className="btn-ghost" disabled={sending}>
          전송
        </button>
      </form>
    </div>
  );
};
