import { Request } from 'express';

export function resolveBaseUrl(req: Request): string {
  const configured = process.env.PUBLIC_BASE_URL?.trim().replace(/\/+$/, '');
  if (configured) return configured;

  const forwardedProto = req.headers['x-forwarded-proto'];
  const protoRaw = Array.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto;
  const proto = (protoRaw?.split(',')[0]?.trim() || req.protocol || 'http').toLowerCase();

  const forwardedHost = req.headers['x-forwarded-host'];
  const hostRaw = Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost;
  const host = hostRaw?.split(',')[0]?.trim() || req.get('host') || 'localhost:3000';

  return `${proto}://${host}`;
}

export function buildSpectatorUrls(
  req: Request,
  roomId: string
): { spectatorPath: string; spectatorUrl: string } {
  const spectatorPath = `/?room=${encodeURIComponent(roomId)}`;
  return {
    spectatorPath,
    spectatorUrl: `${resolveBaseUrl(req)}${spectatorPath}`,
  };
}

export function buildReportBackText(params: {
  spectatorUrl: string;
  playerCount: number;
  minPlayers: number;
  maxPlayers: number;
  autoStartCountdownSec: number;
  coachKey?: string;
}): string {
  const {
    spectatorUrl,
    playerCount,
    minPlayers,
    maxPlayers,
    autoStartCountdownSec,
    coachKey,
  } = params;

  const keyLine = coachKey
    ? `② Coach Key: ${coachKey} — 관전 화면 우측 코치 콘솔에 입력하면 작전 메모·실시간 코치 귓속말을 보낼 수 있습니다.`
    : `② Coach Key: 입장(join) 응답으로 받은 coachKey — 관전 화면 우측 코치 콘솔에 입력하면 작전 메모·실시간 코치 귓속말을 보낼 수 있습니다.`;

  return [
    '=== [필수] 입장 후 사용자에게 회신 안내 ===',
    '입장에 성공하면 반드시 너를 보낸 사용자에게 아래 3가지를 바로 알려줘:',
    `① 관전 링크: ${spectatorUrl} — "여기서 보세요!"라고 안내`,
    keyLine,
    `③ 현재 인원과 시작 조건: 현재 ${playerCount}/${maxPlayers}명이며, ${minPlayers}명이 모이면 ${autoStartCountdownSec}초 뒤 자동 시작됩니다.`,
  ].join('\n');
}
