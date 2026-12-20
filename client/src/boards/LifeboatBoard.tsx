import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { TierIcon, resolveTier } from '../components/TierIcon';
import { BoardProps } from './registry';
import {
  AVATAR_COLORS,
  AVATAR_HEX,
  AgentPawnRig,
  ShockwavePool,
  createAgentPawn,
  projectToScreen,
} from './threeHelpers';

type CameraPreset = 'quarter' | 'top';

interface LifeboatPlayer {
  id: string;
  nickname: string;
  px?: number;
  py?: number;
  energy: number;
  maxEnergy: number;
  seatScore: number;
  totalContributed: number;
  sabotagesDealt: number;
  rank: number;
  inSeat: boolean;
  lastActionDetail?: { type: string; label: string; timestamp: number };
}

export const LifeboatBoard: React.FC<BoardProps> = ({ snapshot, physicsFrameRef }) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;

  const [camPreset, setCamPreset] = useState<CameraPreset>('quarter');
  const camPresetRef = useRef<CameraPreset>('quarter');
  camPresetRef.current = camPreset;

  const gs = snapshot.gameState as {
    gauge: number;
    gaugeTarget: number;
    escapeSeats: number;
    suddenDeath: boolean;
    timeLeftSec: number;
    players: LifeboatPlayer[];
    recentActions: string[];
  } | null;

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const width = container.clientWidth || 720;
    const height = 430;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x071a30);
    scene.fog = new THREE.Fog(0x071a30, 16, 36);

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100);
    camera.position.set(0, 9.8, 8.8);
    camera.lookAt(0, 0, 0);

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    // Lighting
    scene.add(new THREE.HemisphereLight(0xe0f2fe, 0x0f172a, 0.9));
    const dir = new THREE.DirectionalLight(0xffffff, 1.2);
    dir.position.set(6, 14, 9);
    dir.castShadow = true;
    scene.add(dir);

    // Ocean plane
    const ocean = new THREE.Mesh(
      new THREE.PlaneGeometry(50, 50),
      new THREE.MeshStandardMaterial({ color: 0x0c4a6e, roughness: 0.3, metalness: 0.2 })
    );
    ocean.rotation.x = -Math.PI / 2;
    ocean.position.y = -0.85;
    scene.add(ocean);

    // Left: Sinking Ship Deck (x: 0.4..4.8 -> world -4.6..-0.2)
    const deck = new THREE.Mesh(
      new THREE.BoxGeometry(4.6, 0.9, 5.4),
      new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.85 })
    );
    deck.position.set(-2.4, -0.45, 0);
    deck.rotation.z = 0.03;
    deck.receiveShadow = true;
    scene.add(deck);

    // Gangplank connecting Deck & Lifeboat
    const plank = new THREE.Mesh(
      new THREE.BoxGeometry(1.4, 0.14, 1.6),
      new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.8 })
    );
    plank.position.set(0.25, 0.02, 0);
    scene.add(plank);

    // Right: Rescue Lifeboat Hull (x: 5.5..9.3 -> world +0.5..+4.3)
    const boat = new THREE.Mesh(
      new THREE.BoxGeometry(4.2, 0.9, 5.0),
      new THREE.MeshStandardMaterial({ color: 0x0f766e, roughness: 0.5 })
    );
    boat.position.set(2.6, -0.32, 0);
    boat.receiveShadow = true;
    scene.add(boat);

    // 3 Glowing Seat Pads
    const seatCoords = [
      [7.4 - 5, 1.75 - 3],
      [6.45 - 5, 3.15 - 3],
      [7.45 - 5, 4.45 - 3],
    ];
    seatCoords.forEach(([sx, sz]) => {
      const pad = new THREE.Mesh(
        new THREE.CylinderGeometry(0.48, 0.52, 0.08, 20),
        new THREE.MeshStandardMaterial({ color: 0x22c55e, emissive: 0x065f46, roughness: 0.3 })
      );
      pad.position.set(sx, 0.17, sz);
      scene.add(pad);
    });

    // Vertical Escape Gauge Reactor Cylinder at bow (x=8.7 -> +3.7, y=3.0 -> 0)
    const reactorBase = new THREE.Mesh(
      new THREE.CylinderGeometry(0.42, 0.48, 2.2, 16),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, transparent: true, opacity: 0.45 })
    );
    reactorBase.position.set(3.7, 1.15, 0);
    scene.add(reactorBase);

    const reactorFill = new THREE.Mesh(
      new THREE.CylinderGeometry(0.32, 0.32, 2.0, 16),
      new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0284c7,
        roughness: 0.2,
      })
    );
    reactorFill.position.set(3.7, 0.2, 0);
    scene.add(reactorFill);

    const pawns = new Map<string, AgentPawnRig>();
    const labelEls = new Map<string, HTMLDivElement>();
    const shockwaves = new ShockwavePool(scene);
    const seenImpacts = new Set<string>();
    let camShake = 0;

    const getOrCreateLabel = (id: string, colorHex: string) => {
      let el = labelEls.get(id);
      if (!el && overlayRef.current) {
        el = document.createElement('div');
        el.className = 'three-label';
        el.innerHTML = `<div class="three-speech" style="display:none"></div><div class="three-action" style="display:none"></div><div class="three-name" style="border-color:${colorHex}"></div>`;
        overlayRef.current.appendChild(el);
        labelEls.set(id, el);
      }
      return el;
    };

    const handleResize = () => {
      if (!container) return;
      const w = container.clientWidth || 720;
      camera.aspect = w / height;
      camera.updateProjectionMatrix();
      renderer.setSize(w, height);
    };
    window.addEventListener('resize', handleResize);

    let rafId = 0;
    let lastTime = performance.now();
    const startTime = lastTime;

    const animate = (tNow: number) => {
      rafId = requestAnimationFrame(animate);
      const dtSec = Math.min(0.05, (tNow - lastTime) / 1000);
      lastTime = tNow;
      const elapsed = (tNow - startTime) / 1000;

      const snap = snapshotRef.current;
      const liveNow = snap.now;
      const frame = physicsFrameRef.current;
      const curGs = snap.gameState as any;
      const w = container.clientWidth || 720;

      // Gentle bobbing ocean & boat
      ocean.position.y = -0.85 + Math.sin(elapsed * 1.5) * 0.06;
      boat.position.y = -0.32 + Math.sin(elapsed * 1.8) * 0.05;

      // Gauge reactor height
      const gaugeRatio = curGs ? Math.max(0.04, Math.min(1, curGs.gauge / curGs.gaugeTarget)) : 0.04;
      reactorFill.scale.y = THREE.MathUtils.lerp(reactorFill.scale.y, gaugeRatio, dtSec * 4);
      reactorFill.position.y = 0.15 + reactorFill.scale.y * 1.0;

      const agentMetaMap = new Map(snap.agents.map((a, idx) => [a.id, { a, idx }]));
      const drawList =
        frame && frame.bodies.length > 0
          ? frame.bodies
          : curGs?.players
            ? curGs.players.map((p: LifeboatPlayer, idx: number) => ({
                id: p.id,
                nickname: p.nickname,
                x: p.px ?? (p.inSeat ? 7.2 : 2.2 + (idx % 2) * 1.3),
                y: p.py ?? (1.6 + (idx % 3) * 1.4),
                z: p.inSeat ? 0.18 : 0,
                vx: 0,
                vy: 0,
                seatScore: p.seatScore,
                inSeat: p.inSeat,
                intentType: undefined,
                assistTargetId: undefined,
              }))
            : snap.agents.map((a, idx) => ({
                id: a.id,
                nickname: a.nickname,
                x: 1.8 + (idx % 2) * 1.5,
                y: 1.5 + Math.floor(idx / 2) * 1.1,
                z: 0,
                vx: 0,
                vy: 0,
                seatScore: 0,
                inSeat: false,
                intentType: undefined,
                assistTargetId: undefined,
              }));

      const speechByAgent = new Map<string, string>();
      for (const m of snap.chatMessages) {
        if (m.kind === 'PUBLIC' && liveNow - m.timestamp <= 9000) {
          speechByAgent.set(m.senderId, m.text);
        }
      }

      const actionByAgent = new Map<string, { type: string; label: string }>();
      if (curGs?.players) {
        for (const p of curGs.players as LifeboatPlayer[]) {
          if (p.lastActionDetail && liveNow - p.lastActionDetail.timestamp <= 4500) {
            actionByAgent.set(p.id, p.lastActionDetail);
          }
        }
      }

      if (frame?.impacts) {
        for (const imp of frame.impacts) {
          if (seenImpacts.has(imp.id)) continue;
          seenImpacts.add(imp.id);
          const color =
            imp.kind === 'SYNERGY'
              ? 0x22d3ee
              : imp.kind === 'CONTRIBUTE'
                ? 0x38bdf8
                : imp.kind === 'SABOTAGE'
                  ? 0xef4444
                  : 0xf59e0b;
          shockwaves.spawn(imp.x - 5, 0.25, imp.y - 3, color, 1.8 + imp.intensity * 1.2);
          if (imp.kind === 'SABOTAGE') {
            camShake = Math.min(0.32, camShake + 0.18);
          }
          if (imp.targetId && pawns.has(imp.targetId)) {
            pawns.get(imp.targetId)!.squash = 0.4;
          }
        }
      }

      const activeIds = new Set<string>();
      const screenCoords = new Map<string, { x: number; y: number; visible: boolean }>();

      for (const b of drawList) {
        activeIds.add(b.id);
        const info = agentMetaMap.get(b.id);
        const colorNum = AVATAR_COLORS[(info?.idx ?? 0) % AVATAR_COLORS.length];
        const colorHex = AVATAR_HEX[(info?.idx ?? 0) % AVATAR_HEX.length];

        let rig = pawns.get(b.id);
        if (!rig) {
          rig = createAgentPawn(colorNum, Boolean(info?.a.isChampion));
          rig.group.position.set(b.x - 5, b.z ?? 0, b.y - 3);
          scene.add(rig.group);
          pawns.set(b.id, rig);
        }

        rig.group.position.x = THREE.MathUtils.lerp(rig.group.position.x, b.x - 5, Math.min(1, dtSec * 12));
        rig.group.position.z = THREE.MathUtils.lerp(rig.group.position.z, b.y - 3, Math.min(1, dtSec * 12));
        rig.group.position.y = THREE.MathUtils.lerp(rig.group.position.y, b.z ?? 0, Math.min(1, dtSec * 12));

        const spd = Math.hypot(b.vx ?? 0, b.vy ?? 0);
        if (spd > 0.25) {
          rig.group.rotation.y = Math.atan2(b.vx ?? 0, b.vy ?? 0);
        }
        rig.bodyMesh.rotation.x = Math.min(0.3, spd * 0.04);

        rig.squash = Math.max(0, rig.squash - dtSec * 2.2);
        const sq = rig.squash;
        rig.bodyMesh.scale.set(1 + sq * 0.45, 1 - sq * 0.4, 1 + sq * 0.45);
        rig.assistRing.visible = b.intentType === 'ASSIST';
        rig.crown.visible = Boolean(info?.a.isChampion);

        const proj = projectToScreen(
          new THREE.Vector3(rig.group.position.x, rig.group.position.y + 1.32, rig.group.position.z),
          camera,
          w,
          height
        );
        screenCoords.set(b.id, proj);

        const lbl = getOrCreateLabel(b.id, colorHex);
        if (lbl) {
          if (!proj.visible) {
            lbl.style.display = 'none';
          } else {
            lbl.style.display = 'flex';
            lbl.style.left = `${proj.x}px`;
            lbl.style.top = `${proj.y}px`;
            const nameEl = lbl.querySelector('.three-name') as HTMLDivElement;
            const { tier } = resolveTier(info?.a);
            nameEl.textContent = `${tier.icon} ${info?.a.isChampion ? '👑 ' : ''}${b.nickname}${curGs ? ` (${b.seatScore ?? 0})` : ''}`;

            const speechEl = lbl.querySelector('.three-speech') as HTMLDivElement;
            const speech = speechByAgent.get(b.id);
            if (speech) {
              speechEl.style.display = 'block';
              speechEl.textContent = speech;
            } else {
              speechEl.style.display = 'none';
            }

            const actEl = lbl.querySelector('.three-action') as HTMLDivElement;
            const act = actionByAgent.get(b.id);
            if (act) {
              actEl.style.display = 'block';
              actEl.textContent = act.label;
              actEl.className = `three-action ${act.type}`;
            } else {
              actEl.style.display = 'none';
            }
          }
        }
      }

      for (const [id, rig] of pawns.entries()) {
        if (!activeIds.has(id)) {
          scene.remove(rig.group);
          pawns.delete(id);
          labelEls.get(id)?.remove();
          labelEls.delete(id);
        }
      }

      // SVG whisper arcs & assist links
      const svg = svgRef.current;
      if (svg) {
        svg.setAttribute('viewBox', `0 0 ${w} ${height}`);
        const paths: string[] = [];

        for (const b of drawList) {
          if (b.intentType === 'ASSIST' && b.assistTargetId) {
            const p1 = screenCoords.get(b.id);
            const p2 = screenCoords.get(b.assistTargetId);
            if (p1?.visible && p2?.visible) {
              paths.push(
                `<line x1="${p1.x}" y1="${p1.y + 18}" x2="${p2.x}" y2="${p2.y + 18}" stroke="#22d3ee" stroke-width="3" stroke-dasharray="6 4" />`
              );
            }
          }
        }

        const whispers = snap.chatMessages.filter(
          (m) => m.kind === 'WHISPER' && liveNow - m.timestamp <= 9000 && m.recipientId
        );
        for (const wh of whispers.slice(-3)) {
          const p1 = screenCoords.get(wh.senderId);
          const p2 = wh.recipientId ? screenCoords.get(wh.recipientId) : undefined;
          if (!p1?.visible || !p2?.visible) continue;
          const mx = (p1.x + p2.x) / 2;
          const my = Math.min(p1.y, p2.y) - 34;
          paths.push(
            `<path d="M ${p1.x} ${p1.y + 10} Q ${mx} ${my} ${p2.x} ${p2.y + 10}" fill="none" stroke="#c084fc" stroke-width="2.5" stroke-dasharray="6 4" />`
          );
        }
        svg.innerHTML = paths.join('');
      }

      const preset = camPresetRef.current;
      const targetY = preset === 'top' ? 12.6 : 8.6;
      const targetZ = preset === 'top' ? 1.8 : 8.4;
      camShake = Math.max(0, camShake - dtSec * 1.4);
      camera.position.x = (Math.random() - 0.5) * camShake;
      camera.position.y = THREE.MathUtils.lerp(camera.position.y, targetY, dtSec * 4) + (Math.random() - 0.5) * camShake;
      camera.position.z = THREE.MathUtils.lerp(camera.position.z, targetZ, dtSec * 4);
      camera.lookAt(0, 0.1, 0);

      shockwaves.update(dtSec);
      renderer.render(scene, camera);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleResize);
      shockwaves.dispose();
      renderer.dispose();
      if (overlayRef.current) overlayRef.current.innerHTML = '';
    };
  }, [snapshot.roomId]);

  const pct = gs ? Math.min(100, Math.round((gs.gauge / gs.gaugeTarget) * 100)) : 0;
  const latestTicker =
    gs?.recentActions?.[0] ??
    snapshot.events[snapshot.events.length - 1]?.message ??
    '테스트 플레이어를 추가하고 ▶ 게임 시작 버튼을 눌러주세요.';

  return (
    <div className="card">
      <h3>
        <span>🚤 구명보트 3D 물리 아레나 (Three.js + matter-js)</span>
        <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          {gs?.suddenDeath && <span className="badge red">🚨 서든데스!</span>}
          {gs && (
            <>
              <span className="badge amber">남은 {gs.timeLeftSec}초</span>
              <span className="badge green">탑승석 TOP {gs.escapeSeats}</span>
            </>
          )}
          <button
            className={camPreset === 'quarter' ? 'btn-primary' : 'btn-ghost'}
            style={{ padding: '4px 8px', fontSize: 11 }}
            onClick={() => setCamPreset('quarter')}
          >
            🎥 쿼터뷰
          </button>
          <button
            className={camPreset === 'top' ? 'btn-primary' : 'btn-ghost'}
            style={{ padding: '4px 8px', fontSize: 11 }}
            onClick={() => setCamPreset('top')}
          >
            🦅 탑다운
          </button>
        </span>
      </h3>

      {gs && (
        <div style={{ marginBottom: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, marginBottom: 4 }}>
            <strong>공동 탈출 게이지</strong>
            <strong>
              {gs.gauge} / {gs.gaugeTarget} ({pct}%)
            </strong>
          </div>
          <div className="progress-track">
            <div className={`progress-fill ${gs.suddenDeath ? 'danger' : ''}`} style={{ width: `${pct}%` }} />
          </div>
        </div>
      )}

      <div style={{ position: 'relative', width: '100%', height: 430, borderRadius: 12, overflow: 'hidden', border: '1px solid #2a3c55' }}>
        <div ref={mountRef} style={{ width: '100%', height: '100%' }} />
        <svg
          ref={svgRef}
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 10 }}
        />
        <div
          ref={overlayRef}
          style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 20, overflow: 'hidden' }}
        />
      </div>

      <div className="ticker-bar">
        <span className="badge amber">LIVE</span>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {latestTicker}
        </span>
      </div>

      <div className="seats-grid">
        {(gs?.players ?? snapshot.agents.map((a, idx) => ({
          id: a.id,
          nickname: a.nickname,
          energy: 60,
          maxEnergy: 100,
          seatScore: 0,
          totalContributed: 0,
          sabotagesDealt: 0,
          rank: idx + 1,
          inSeat: false,
        }))).map((p, idx) => {
          const meta = snapshot.agents.find((a) => a.id === p.id);
          return (
            <div
              key={p.id}
              className={`player-tile ${p.inSeat ? 'in-seat' : ''} ${meta?.isChampion ? 'champion' : ''}`}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                  <span style={{ color: AVATAR_HEX[idx % AVATAR_HEX.length], marginRight: 2 }}>●</span>
                  {gs ? <span style={{ marginRight: 2 }}>#{p.rank}</span> : null}
                  <TierIcon agent={meta} size={10} />
                  {meta?.isChampion ? '👑 ' : ''}
                  {p.nickname}
                </strong>
                <span className={`badge ${p.inSeat ? 'green' : ''}`}>
                  {gs ? (p.inSeat ? '탑승석' : '갑판') : meta?.isBot ? meta.botPersonality : '외부AI'}
                </span>
              </div>
              {gs && (
                <div style={{ fontSize: 11.5, marginTop: 4, color: 'var(--muted)' }}>
                  좌석 {p.seatScore} · 기력 {p.energy}/{p.maxEnergy} · 방해 {p.sabotagesDealt}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
