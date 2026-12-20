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

type CameraPreset = 'quarter' | 'top' | 'dynamic';

interface IslandTile {
  x: number;
  y: number;
  status: 'SAFE' | 'WARNING' | 'COLLAPSED';
}

interface IslandPlayer {
  id: string;
  nickname: string;
  symbol: string;
  x: number;
  y: number;
  px?: number;
  py?: number;
  z?: number;
  energy: number;
  maxEnergy: number;
  bracing: boolean;
  alive: boolean;
  falling?: boolean;
  kills: number;
  eliminatedReason?: string;
  lastActionDetail?: { type: string; label: string; timestamp: number };
}

export const CrumblingIslandBoard: React.FC<BoardProps> = ({ snapshot, physicsFrameRef }) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;

  const [camPreset, setCamPreset] = useState<CameraPreset>('quarter');
  const camPresetRef = useRef<CameraPreset>('quarter');
  camPresetRef.current = camPreset;

  const gs = snapshot.gameState as {
    gridSize: number;
    safeMin: number;
    safeMax: number;
    suddenDeath: boolean;
    nextShrinkInSec: number;
    matchTimeLeftSec: number;
    tiles: IslandTile[][];
    players: IslandPlayer[];
    recentActions?: string[];
  } | null;

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const width = container.clientWidth || 720;
    const height = 450;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b1626);
    scene.fog = new THREE.Fog(0x0b1626, 18, 38);

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100);
    camera.position.set(0, 12.5, 11.2);
    camera.lookAt(0, -0.3, 0);

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    // Lighting
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.85);
    scene.add(hemi);
    const dir = new THREE.DirectionalLight(0xffffff, 1.15);
    dir.position.set(8, 16, 10);
    dir.castShadow = true;
    dir.shadow.mapSize.set(1024, 1024);
    scene.add(dir);

    // Ocean plane
    const ocean = new THREE.Mesh(
      new THREE.PlaneGeometry(60, 60, 16, 16),
      new THREE.MeshStandardMaterial({
        color: 0x0c3c60,
        roughness: 0.35,
        metalness: 0.2,
      })
    );
    ocean.rotation.x = -Math.PI / 2;
    ocean.position.y = -1.65;
    scene.add(ocean);

    // 10x10 3D island blocks
    const blockGeo = new THREE.BoxGeometry(0.95, 1.2, 0.95);
    const blocks: THREE.Mesh[][] = [];
    for (let y = 0; y < 10; y++) {
      const row: THREE.Mesh[] = [];
      for (let x = 0; x < 10; x++) {
        const mat = new THREE.MeshStandardMaterial({
          color: (x + y) % 2 === 0 ? 0x2b5d6e : 0x244e5e,
          roughness: 0.65,
        });
        const mesh = new THREE.Mesh(blockGeo, mat);
        mesh.position.set(x - 4.5, -0.6, y - 4.5);
        mesh.receiveShadow = true;
        scene.add(mesh);
        row.push(mesh);
      }
      blocks.push(row);
    }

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
    const clockStart = lastTime;

    const animate = (tNow: number) => {
      rafId = requestAnimationFrame(animate);
      const dtSec = Math.min(0.05, (tNow - lastTime) / 1000);
      lastTime = tNow;
      const elapsed = (tNow - clockStart) / 1000;

      const snap = snapshotRef.current;
      const liveNow = snap.now;
      const frame = physicsFrameRef.current;
      const curGs = snap.gameState as any;

      // Update ocean bob
      ocean.position.y = -1.65 + Math.sin(elapsed * 1.4) * 0.08;

      // Update 10x10 blocks
      for (let y = 0; y < 10; y++) {
        for (let x = 0; x < 10; x++) {
          const mesh = blocks[y][x];
          const mat = mesh.material as THREE.MeshStandardMaterial;
          const tileStatus: string = curGs?.tiles?.[y]?.[x]?.status ?? 'SAFE';

          if (tileStatus === 'COLLAPSED') {
            mesh.position.y = THREE.MathUtils.lerp(mesh.position.y, -4.8, dtSec * 3.5);
            mat.color.setHex(0x1e293b);
          } else if (tileStatus === 'WARNING') {
            const vib = Math.sin(elapsed * 18 + x * 2 + y) * 0.03;
            mesh.position.y = -0.6 + vib;
            mat.color.setHex(Math.sin(elapsed * 6) > 0 ? 0xd97706 : 0xb45309);
          } else {
            mesh.position.y = THREE.MathUtils.lerp(mesh.position.y, -0.6, dtSec * 6);
            mat.color.setHex((x + y) % 2 === 0 ? 0x2b6f82 : 0x235c6e);
          }
        }
      }

      // Build unified player draw list (uses 20Hz physicsFrame when IN_PROGRESS, otherwise snapshot!)
      const activeIds = new Set<string>();
      const screenCoords = new Map<string, { x: number; y: number; visible: boolean }>();

      const agentMetaMap = new Map(snap.agents.map((a, idx) => [a.id, { a, idx }]));
      const drawList =
        frame && frame.bodies.length > 0
          ? frame.bodies
          : curGs?.players
            ? curGs.players.map((p: IslandPlayer) => ({
                id: p.id,
                nickname: p.nickname,
                x: p.px ?? p.x + 0.5,
                y: p.py ?? p.y + 0.5,
                z: p.z ?? 0,
                vx: 0,
                vy: 0,
                angle: 0,
                bracing: p.bracing,
                alive: p.alive,
                falling: p.falling ?? false,
                intentType: undefined,
                assistTargetId: undefined,
              }))
            : snap.agents.map((a, idx) => ({
                id: a.id,
                nickname: a.nickname,
                x: 2.5 + (idx % 4) * 1.6,
                y: 3.5 + Math.floor(idx / 4) * 2.5,
                z: 0,
                vx: 0,
                vy: 0,
                angle: 0,
                bracing: false,
                alive: true,
                falling: false,
                intentType: undefined,
                assistTargetId: undefined,
              }));

      const w = container.clientWidth || 720;

      // Latest public speech per agent (9s window)
      const speechByAgent = new Map<string, string>();
      for (const m of snap.chatMessages) {
        if (m.kind === 'PUBLIC' && liveNow - m.timestamp <= 9000) {
          speechByAgent.set(m.senderId, m.text);
        }
      }

      // Action pop per agent (4.5s)
      const actionByAgent = new Map<string, { type: string; label: string }>();
      if (curGs?.players) {
        for (const p of curGs.players as IslandPlayer[]) {
          if (p.lastActionDetail && liveNow - p.lastActionDetail.timestamp <= 4500) {
            actionByAgent.set(p.id, p.lastActionDetail);
          }
        }
      }

      // Handle physics impacts -> shockwaves & camera shake
      if (frame?.impacts) {
        for (const imp of frame.impacts) {
          if (seenImpacts.has(imp.id)) continue;
          seenImpacts.add(imp.id);
          const color =
            imp.kind === 'SYNERGY'
              ? 0x22d3ee
              : imp.kind === 'SPLASH'
                ? 0x38bdf8
                : 0xf97316;
          shockwaves.spawn(imp.x - 5, imp.kind === 'SPLASH' ? -1.4 : 0.08, imp.y - 5, color, 2.2 + imp.intensity * 1.4);
          if (imp.intensity > 0.7) {
            camShake = Math.min(0.42, camShake + imp.intensity * 0.22);
          }
          if (imp.targetId && pawns.has(imp.targetId)) {
            pawns.get(imp.targetId)!.squash = 0.45;
          }
        }
      }

      for (const b of drawList) {
        activeIds.add(b.id);
        const info = agentMetaMap.get(b.id);
        const colorNum = AVATAR_COLORS[(info?.idx ?? 0) % AVATAR_COLORS.length];
        const colorHex = AVATAR_HEX[(info?.idx ?? 0) % AVATAR_HEX.length];

        let rig = pawns.get(b.id);
        if (!rig) {
          rig = createAgentPawn(colorNum, Boolean(info?.a.isChampion));
          rig.group.position.set(b.x - 5, b.z, b.y - 5);
          scene.add(rig.group);
          pawns.set(b.id, rig);
        }

        const tx = b.x - 5;
        const tz = b.y - 5;
        const ty = b.z;
        rig.group.position.x = THREE.MathUtils.lerp(rig.group.position.x, tx, Math.min(1, dtSec * 14));
        rig.group.position.z = THREE.MathUtils.lerp(rig.group.position.z, tz, Math.min(1, dtSec * 14));
        rig.group.position.y = THREE.MathUtils.lerp(rig.group.position.y, ty, Math.min(1, dtSec * 14));

        // Facing & lean into velocity
        const spd = Math.hypot(b.vx ?? 0, b.vy ?? 0);
        if (spd > 0.3) {
          rig.group.rotation.y = Math.atan2(b.vx ?? 0, b.vy ?? 0);
        }
        rig.bodyMesh.rotation.x = Math.min(0.35, spd * 0.045);

        // Squash & stretch recovery
        rig.squash = Math.max(0, rig.squash - dtSec * 2.2);
        const sq = rig.squash;
        rig.bodyMesh.scale.set(1 + sq * 0.5, 1 - sq * 0.45, 1 + sq * 0.5);

        rig.braceDome.visible = Boolean(b.bracing);
        rig.assistRing.visible = b.intentType === 'ASSIST';
        rig.crown.visible = Boolean(info?.a.isChampion);
        rig.group.visible = b.alive || b.falling;

        const proj = projectToScreen(
          new THREE.Vector3(rig.group.position.x, rig.group.position.y + 1.35, rig.group.position.z),
          camera,
          w,
          height
        );
        screenCoords.set(b.id, proj);

        const lbl = getOrCreateLabel(b.id, colorHex);
        if (lbl) {
          if (!proj.visible || (!b.alive && !b.falling)) {
            lbl.style.display = 'none';
          } else {
            lbl.style.display = 'flex';
            lbl.style.left = `${proj.x}px`;
            lbl.style.top = `${proj.y}px`;
            const nameEl = lbl.querySelector('.three-name') as HTMLDivElement;
            const { tier } = resolveTier(info?.a);
            nameEl.textContent = `${tier.icon} ${info?.a.isChampion ? '👑 ' : ''}${b.nickname}`;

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

      // Clean up removed pawns
      for (const [id, rig] of pawns.entries()) {
        if (!activeIds.has(id)) {
          scene.remove(rig.group);
          pawns.delete(id);
          const el = labelEls.get(id);
          el?.remove();
          labelEls.delete(id);
        }
      }

      // Render SVG 1:1 whisper arcs & co-op assist links!
      const svg = svgRef.current;
      if (svg) {
        svg.setAttribute('viewBox', `0 0 ${w} ${height}`);
        const paths: string[] = [];

        // Active co-op ASSIST beams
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

        // Active 1:1 whispers within last 9s
        const whispers = snap.chatMessages.filter(
          (m) => m.kind === 'WHISPER' && liveNow - m.timestamp <= 9000 && m.recipientId
        );
        for (const wh of whispers.slice(-3)) {
          const p1 = screenCoords.get(wh.senderId);
          const p2 = wh.recipientId ? screenCoords.get(wh.recipientId) : undefined;
          if (!p1?.visible || !p2?.visible) continue;
          const mx = (p1.x + p2.x) / 2;
          const my = Math.min(p1.y, p2.y) - 36;
          paths.push(
            `<path d="M ${p1.x} ${p1.y + 10} Q ${mx} ${my} ${p2.x} ${p2.y + 10}" fill="none" stroke="#c084fc" stroke-width="2.5" stroke-dasharray="6 4" />`
          );
        }

        svg.innerHTML = paths.join('');
      }

      // Camera presets + shake
      const preset = camPresetRef.current;
      let targetCamX = 0;
      let targetCamY = 12.2;
      let targetCamZ = 10.6;
      if (preset === 'top') {
        targetCamX = 0;
        targetCamY = 15.8;
        targetCamZ = 2.2;
      } else if (preset === 'dynamic') {
        targetCamX = Math.sin(elapsed * 0.25) * 6.5;
        targetCamY = 10.2;
        targetCamZ = Math.cos(elapsed * 0.25) * 10.5;
      }

      camShake = Math.max(0, camShake - dtSec * 1.4);
      const sx = (Math.random() - 0.5) * camShake;
      const sy = (Math.random() - 0.5) * camShake;

      camera.position.x = THREE.MathUtils.lerp(camera.position.x, targetCamX, dtSec * 3.5) + sx;
      camera.position.y = THREE.MathUtils.lerp(camera.position.y, targetCamY, dtSec * 3.5) + sy;
      camera.position.z = THREE.MathUtils.lerp(camera.position.z, targetCamZ, dtSec * 3.5);
      camera.lookAt(0, -0.35, 0);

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

  const latestTicker =
    gs?.recentActions?.[0] ??
    snapshot.events[snapshot.events.length - 1]?.message ??
    '테스트 플레이어를 추가하고 ▶ 게임 시작 버튼을 눌러주세요.';

  return (
    <div className="card">
      <h3>
        <span>🏝️ 무너지는 섬 3D 물리 아레나 (Three.js + matter-js)</span>
        <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          {gs?.suddenDeath && <span className="badge red">🚨 서든데스</span>}
          {gs && (
            <>
              <span className="badge amber">다음 붕괴 {gs.nextShrinkInSec}초</span>
              <span className="badge">남은 {gs.matchTimeLeftSec}초</span>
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
          <button
            className={camPreset === 'dynamic' ? 'btn-primary' : 'btn-ghost'}
            style={{ padding: '4px 8px', fontSize: 11 }}
            onClick={() => setCamPreset('dynamic')}
          >
            🎬 다이나믹
          </button>
        </span>
      </h3>

      <div style={{ position: 'relative', width: '100%', height: 450, borderRadius: 12, overflow: 'hidden', border: '1px solid #2a3c55' }}>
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
        {(gs?.players ?? snapshot.agents.map((a) => ({
          id: a.id,
          nickname: a.nickname,
          symbol: '?',
          x: 0,
          y: 0,
          energy: 2,
          maxEnergy: 4,
          bracing: false,
          alive: true,
          kills: 0,
        }))).map((p, idx) => {
          const meta = snapshot.agents.find((a) => a.id === p.id);
          return (
            <div
              key={p.id}
              className={`player-tile ${!p.alive ? 'eliminated' : ''} ${meta?.isChampion ? 'champion' : ''}`}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                  <span style={{ color: AVATAR_HEX[idx % AVATAR_HEX.length], marginRight: 2 }}>●</span>
                  <TierIcon agent={meta} size={10} />
                  {meta?.isChampion ? '👑 ' : ''}
                  {p.nickname}
                </strong>
                <span className={`badge ${p.alive ? 'green' : 'red'}`}>
                  {p.alive ? (p.bracing ? '🛡️ 방어' : '생존') : '추락'}
                </span>
              </div>
              <div style={{ fontSize: 11.5, marginTop: 4, color: 'var(--muted)' }}>
                {p.alive
                  ? `기력 ${p.energy}/${p.maxEnergy} · 처치 ${p.kills}회`
                  : (p as IslandPlayer).eliminatedReason ?? '탈락'}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
