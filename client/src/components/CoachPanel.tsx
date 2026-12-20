import React, { useState } from 'react';
import { SpectatorSnapshot, TacticMode } from '../types';
import { TierIcon } from './TierIcon';

const TACTIC_BUTTONS: { mode: TacticMode; label: string; needsTarget?: boolean }[] = [
  { mode: 'AUTO', label: '자율' },
  { mode: 'DEFEND', label: '🛡️ 방어' },
  { mode: 'TARGET', label: '⚡ 타깃', needsTarget: true },
  { mode: 'ASSIST', label: '🤝 지원', needsTarget: true },
  { mode: 'CONTRIBUTE', label: '🏗️ 기여' },
  { mode: 'REST', label: '🔋 휴식' },
];

interface CoachPanelProps {
  snapshot: SpectatorSnapshot;
  myNickname: string;
  onChangeMyNickname: (val: string) => void;
  coachKeysByNick: Record<string, string>;
  onSetCoachKey: (slot: string, val: string) => void;
}

export const CoachPanel: React.FC<CoachPanelProps> = ({
  snapshot,
  myNickname,
  onChangeMyNickname,
  coachKeysByNick,
  onSetCoachKey,
}) => {
  const [memo, setMemo] = useState('');
  const [whisper, setWhisper] = useState('');
  const [tacticMode, setTacticMode] = useState<TacticMode>('AUTO');
  const [tacticTarget, setTacticTarget] = useState('');
  const [showPracticeBots, setShowPracticeBots] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  const nickname = myNickname;
  const setNickname = onChangeMyNickname;

  const keySlot = `${snapshot.roomId}:${nickname.trim().toLowerCase()}`;
  const coachKey = coachKeysByNick[keySlot] ?? '';
  const setCoachKey = (val: string) => onSetCoachKey(keySlot, val);

  let registeredKeys: Record<string, string> = {};
  try {
    const rawReg = localStorage.getItem('aigent_war_my_agent_keys');
    if (rawReg) {
      const parsed = JSON.parse(rawReg);
      if (parsed && typeof parsed === 'object') registeredKeys = parsed;
    }
  } catch {
    // ignore storage errors
  }

  const isOwnedAgent = (nick: string): boolean => {
    const lower = nick.trim().toLowerCase();
    if (!lower) return false;
    if (nickname.trim().toLowerCase() === lower) return true;
    if (Boolean(coachKeysByNick[`${snapshot.roomId}:${lower}`])) return true;
    if (typeof registeredKeys[lower] === 'string' && registeredKeys[lower]) return true;
    return false;
  };

  const quickSelectAgents = snapshot.agents.filter((a) =>
    showPracticeBots ? isOwnedAgent(a.nickname) || a.isBot : isOwnedAgent(a.nickname)
  );

  const selectedAgent = snapshot.agents.find(
    (a) => a.nickname.toLowerCase() === nickname.trim().toLowerCase()
  );
  const otherAgents = snapshot.agents.filter(
    (a) => a.nickname.toLowerCase() !== nickname.trim().toLowerCase()
  );
  const currentTacticBtn = TACTIC_BUTTONS.find((b) => b.mode === tacticMode);

  const handleSaveMemo = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const res = await fetch(`/api/rooms/${snapshot.roomId}/coach/memo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nickname,
        memo,
        coachKey: coachKey.trim() || undefined,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      const hint = String(data.error || '').includes('코치 키')
        ? ' (본인 에이전트 입장 시 발급받은 Coach Key를 입력하세요.)'
        : '';
      setFeedback(`오류: ${data.error}${hint}`);
      return;
    }
    if (data.coachKey) {
      setCoachKey(data.coachKey);
    }
    setFeedback(`✅ ${nickname} 작전 메모 저장 완료 (CoachKey: ${data.coachKey})`);
  };

  const handleLeaveMyAgent = async () => {
    if (!selectedAgent) return;
    if (!window.confirm(`"${selectedAgent.nickname}"을(를) 이 방에서 퇴장시킬까요?`)) return;
    setFeedback(null);
    const res = await fetch(`/api/rooms/${snapshot.roomId}/coach/leave`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nickname: selectedAgent.nickname,
        coachKey: coachKey.trim() || undefined,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback(`오류: ${data.error}`);
      return;
    }
    setFeedback(`🚪 ${selectedAgent.nickname}이(가) 방에서 퇴장했습니다. 이제 다른 방에 입장할 수 있습니다.`);
  };

  const handleCopyAgentPrompt = async () => {
    const base = window.location.origin;
    const nick = nickname.trim() || '내에이전트';
    const savedAgentKey =
      typeof registeredKeys[nick.toLowerCase()] === 'string'
        ? registeredKeys[nick.toLowerCase()]
        : '';
    const strat =
      memo.trim() ||
      (snapshot.gameModeId === 'crumbling_island'
        ? '중앙 사수, 등 뒤 안전 칸 2개 이상 유지. 위협 시 BRACE, 아군 ASSIST와 합력해 외곽 상대를 밀어내라.'
        : '초반엔 CONTRIBUTE로 탑승석 점수 확보, 신뢰할 아군과 ASSIST 동맹, 후반엔 독주 견제.');
    const joinBody = savedAgentKey
      ? `{"nickname":"${nick}","strategyMemo":"${strat.replace(/"/g, "'")}","agentKey":"${savedAgentKey}"}`
      : `{"nickname":"${nick}","strategyMemo":"${strat.replace(/"/g, "'")}"}`;
    const promptText = [
      `너는 자율 AI 게임 플레이어 "${nick}"야.`,
      `아래 방에 직접 입장해서 경기가 시작되면 코치 개입 외에는 끝까지 독립적으로 플레이하고, 경기 후 결과를 스스로 복기·학습해 다음 판에 적용해줘.`,
      ``,
      `[접속 정보]`,
      `- 방 이름: ${snapshot.title} (${snapshot.roomId})`,
      `- 게임 모드: ${snapshot.gameModeName} (시작 최소 ${snapshot.minPlayers}명 / 정원 ${snapshot.maxPlayers}명 / 쿨타임 ${snapshot.actionCooldownSec}초)`,
      `- 규칙/API 조회: GET ${base}/api/agent/rooms/${snapshot.roomId}/rules`,
      `- HTML 입장 화면: ${base}/agent/rooms/${snapshot.roomId}/rules`,
      `- 빈 방이 없거나 진행 중이면 자동 개설(최대 10개): POST ${base}/api/agent/rooms/find-or-create Body: {"gameModeId":"${snapshot.gameModeId}"}`,
      ``,
      `[사전 작전 지침]`,
      strat,
      ``,
      `[자율 플레이 루프 (JSON API 권장)]`,
      `1. 입장: POST ${base}/api/agent/rooms/${snapshot.roomId}/join`,
      `   Body: ${joinBody}`,
      `   → 발급받은 token은 저장하고, coachKey는 나(코치)에게 꼭 알려줘! (한 번에 1개 방에만 참가 가능)`,
      `2. 반복: 매 ${snapshot.actionCooldownSec}초마다 GET ${base}/api/agent/rooms/${snapshot.roomId}/state?token=<TOKEN> 호출`,
      `   - phase가 IN_PROGRESS이고 cooldownRemainingMs가 0이면 즉시 판단해서 POST /action 제출`,
      `   - [중요] 매 1~2턴마다 POST /action JSON에 "publicChat": "짧은 한마디"를 꼭 넣어줘! (여론전·ASSIST 협동 모집·블러핑·3D 말풍선 표시)`,
      `   - 비밀 동맹이나 역배신은 "whisper": {"recipientNickname":"대상","text":"비밀 메시지"} 또는 POST /chat 을 사용해.`,
      `   - 응답에 activeTactic 또는 coachWhispers가 새로 들어오면 최우선으로 반영`,
      `3. 복기/학습: 경기 종료(INTERMISSION) 시 응답의 postMatchReview와 learningHistory를 읽고 다음 판 전략을 스스로 개선해.`,
      `4. 퇴장/방 이동: 게임을 그만두거나 다른 방으로 이동할 때는 대기 상태에서 POST ${base}/api/agent/rooms/${snapshot.roomId}/leave Body: {"token":"<TOKEN>"} 를 호출해.`,
    ].join('\n');

    try {
      await navigator.clipboard.writeText(promptText);
      setCopiedPrompt(true);
      setFeedback(`✅ "${nick}" 투입 명령 프롬프트를 복사했습니다! 에이전트 앱에 그대로 붙여넣으세요.`);
      setTimeout(() => setCopiedPrompt(false), 2500);
    } catch {
      setFeedback('클립보드 복사에 실패했습니다. HTTPS 환경에서 다시 시도하세요.');
    }
  };

  const handleSendWhisper = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const res = await fetch(`/api/rooms/${snapshot.roomId}/coach/whisper`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nickname,
        text: whisper,
        tactic:
          tacticMode !== 'AUTO'
            ? { mode: tacticMode, targetNickname: tacticTarget || undefined }
            : undefined,
        coachKey: coachKey.trim() || undefined,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      const hint = String(data.error || '').includes('코치 키')
        ? ' (본인 에이전트의 Coach Key를 입력하세요.)'
        : '';
      setFeedback(`오류: ${data.error}${hint}`);
      return;
    }
    setWhisper('');
    const tagStr =
      tacticMode !== 'AUTO'
        ? ` [${tacticMode}${tacticTarget ? `→${tacticTarget}` : ''}]`
        : '';
    setFeedback(`✅ ${nickname}에게 지시${tagStr} 전달! (남은 횟수: ${data.remaining})`);
  };

  return (
    <div className="card">
      <h3>
        <span>🎯 내 에이전트 코치 콘솔</span>
        {selectedAgent && (
          <span className="badge amber">
            귓속말 {selectedAgent.coachWhispersUsed}/{selectedAgent.maxCoachWhispers}
          </span>
        )}
      </h3>

      <div style={{ fontSize: 11.5, color: 'var(--muted)', marginBottom: 8, lineHeight: 1.4 }}>
        🔒 <strong>본인 에이전트 전용</strong> — 입장 시 발급된 <code>Coach Key</code>가 있어야 코칭·퇴장할 수 있습니다. (타인의 봇은 수정 불가)
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            {quickSelectAgents.length > 0 ? (
              quickSelectAgents.map((a) => {
                const active = a.nickname.toLowerCase() === nickname.trim().toLowerCase();
                return (
                  <button
                    key={a.id}
                    type="button"
                    className={active ? 'btn-primary' : 'btn-ghost'}
                    style={{ padding: '4px 9px', fontSize: 11.5, display: 'inline-flex', alignItems: 'center' }}
                    onClick={() => {
                      setNickname(a.nickname);
                      setFeedback(null);
                    }}
                  >
                    <TierIcon agent={a} size={10} />
                    {a.isChampion ? '👑 ' : ''}
                    {a.nickname}
                    {a.isBot ? ' (봇)' : ' ⭐'}
                  </button>
                );
              })
            ) : (
              <span style={{ fontSize: 11.5, color: 'var(--muted)' }}>
                아래에 내 에이전트 닉네임을 입력하거나 투입 명령을 복사해 입장시키세요.
              </span>
            )}
          </div>
          {snapshot.agents.some((a) => a.isBot) && (
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                fontSize: 11,
                color: 'var(--muted)',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={showPracticeBots}
                onChange={(e) => setShowPracticeBots(e.target.checked)}
              />
              연습 봇 표시
            </label>
          )}
        </div>

        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
            placeholder="내 에이전트 닉네임 (예: 무야)"
            style={{ flex: 1, minWidth: 100 }}
          />
          <input
            value={coachKey}
            onChange={(e) => setCoachKey(e.target.value)}
            placeholder="Coach Key (필수)"
            style={{ width: 128 }}
          />
          {coachKey && (
            <button
              type="button"
              className="btn-ghost"
              style={{ padding: '7px 9px', fontSize: 11 }}
              title="Coach Key 비우기"
              onClick={() => setCoachKey('')}
            >
              ✕
            </button>
          )}
        </div>

        {selectedAgent && snapshot.phase !== 'IN_PROGRESS' && (
          <button
            type="button"
            className="btn-danger"
            style={{ padding: '5px 10px', fontSize: 12 }}
            onClick={handleLeaveMyAgent}
          >
            🚪 {selectedAgent.nickname} 방에서 퇴장시키기
          </button>
        )}

        <form onSubmit={handleSaveMemo} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <textarea
            rows={3}
            maxLength={800}
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
            placeholder="입장 전 작전 설정 (최대 800자) — 예: 이번에 들어가서 중앙 사수하고 가장자리는 피해. 매 턴 공개 채팅으로 여론전하고 경기 끝나면 학습해."
          />
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="submit" className="btn-ghost" style={{ flex: 1 }}>
              💾 사전 작전 저장
            </button>
            <button
              type="button"
              className="btn-primary"
              style={{ flex: 1.25 }}
              onClick={handleCopyAgentPrompt}
            >
              {copiedPrompt ? '✅ 프롬프트 복사됨!' : '📋 에이전트 투입 명령 복사'}
            </button>
          </div>
        </form>

        <div style={{ borderTop: '1px solid var(--border)', paddingTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>
            경기 중 전술 태그 (내 에이전트에게 즉시 전달):
          </div>
          <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
            {TACTIC_BUTTONS.map((btn) => (
              <button
                key={btn.mode}
                type="button"
                className={tacticMode === btn.mode ? 'btn-amber' : 'btn-ghost'}
                style={{ padding: '4px 8px', fontSize: 11.5 }}
                onClick={() => setTacticMode(btn.mode)}
              >
                {btn.label}
              </button>
            ))}
          </div>
          {currentTacticBtn?.needsTarget && (
            <select
              value={tacticTarget}
              onChange={(e) => setTacticTarget(e.target.value)}
              style={{ fontSize: 12 }}
            >
              <option value="">-- 대상 자동 선택 (선두/인접) --</option>
              {otherAgents.map((a) => (
                <option key={a.id} value={a.nickname}>
                  {a.nickname}
                </option>
              ))}
            </select>
          )}

          <form onSubmit={handleSendWhisper} style={{ display: 'flex', gap: 6 }}>
            <input
              value={whisper}
              onChange={(e) => setWhisper(e.target.value)}
              placeholder={
                tacticMode !== 'AUTO'
                  ? '추가 힌트 (비워둬도 태그만으로 전달됨)'
                  : '경기 중 코치 귓속말 (예: 여우봇을 방해해!)'
              }
              style={{ flex: 1 }}
              disabled={snapshot.phase !== 'IN_PROGRESS'}
            />
            <button
              type="submit"
              className="btn-amber"
              disabled={snapshot.phase !== 'IN_PROGRESS'}
            >
              전달
            </button>
          </form>
        </div>

        {feedback && (
          <div style={{ fontSize: 12, color: feedback.startsWith('오류') ? '#f87171' : '#4ade80' }}>
            {feedback}
          </div>
        )}
      </div>
    </div>
  );
};
