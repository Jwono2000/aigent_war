import * as THREE from 'three';

export const AVATAR_COLORS = [
  0x38bdf8,
  0xf472b6,
  0x34d399,
  0xfbbf24,
  0xa78bfa,
  0xfb7185,
  0x2dd4bf,
  0xfb923c,
];

export const AVATAR_HEX = [
  '#38bdf8',
  '#f472b6',
  '#34d399',
  '#fbbf24',
  '#a78bfa',
  '#fb7185',
  '#2dd4bf',
  '#fb923c',
];

export interface AgentPawnRig {
  group: THREE.Group;
  bodyMesh: THREE.Mesh;
  braceDome: THREE.Mesh;
  assistRing: THREE.Mesh;
  crown: THREE.Mesh;
  squash: number;
  lastX: number;
  lastZ: number;
}

export function createAgentPawn(colorHex: number, isChampion: boolean): AgentPawnRig {
  const group = new THREE.Group();

  // Contact shadow disc
  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.4, 20),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35 })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.02;
  group.add(shadow);

  // Body capsule
  const bodyGeo = new THREE.CapsuleGeometry(0.27, 0.38, 6, 12);
  const bodyMat = new THREE.MeshStandardMaterial({
    color: colorHex,
    roughness: 0.38,
    metalness: 0.12,
  });
  const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
  bodyMesh.position.y = 0.48;
  bodyMesh.castShadow = true;
  group.add(bodyMesh);

  // Head visor so facing direction is readable
  const visor = new THREE.Mesh(
    new THREE.BoxGeometry(0.32, 0.12, 0.14),
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.2, emissive: 0x1e293b })
  );
  visor.position.set(0, 0.66, 0.21);
  bodyMesh.add(visor);

  // Golden champion crown
  const crown = new THREE.Mesh(
    new THREE.ConeGeometry(0.18, 0.24, 5),
    new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: 0x92400e,
      roughness: 0.25,
      metalness: 0.65,
    })
  );
  crown.position.set(0, 1.12, 0);
  crown.visible = isChampion;
  group.add(crown);

  // Translucent golden BRACE shield dome
  const braceDome = new THREE.Mesh(
    new THREE.SphereGeometry(0.56, 18, 14),
    new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: 0xd97706,
      transparent: true,
      opacity: 0.32,
      roughness: 0.1,
    })
  );
  braceDome.position.y = 0.52;
  braceDome.visible = false;
  group.add(braceDome);

  // Glowing cyan/gold ASSIST ring at feet
  const assistRing = new THREE.Mesh(
    new THREE.RingGeometry(0.45, 0.62, 24),
    new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
    })
  );
  assistRing.rotation.x = -Math.PI / 2;
  assistRing.position.y = 0.05;
  assistRing.visible = false;
  group.add(assistRing);

  return {
    group,
    bodyMesh,
    braceDome,
    assistRing,
    crown,
    squash: 0,
    lastX: 0,
    lastZ: 0,
  };
}

interface ShockwaveItem {
  mesh: THREE.Mesh;
  age: number;
  maxAge: number;
  maxScale: number;
}

export class ShockwavePool {
  private scene: THREE.Scene;
  private active: ShockwaveItem[] = [];

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  public spawn(x: number, y: number, z: number, colorHex: number, maxScale = 2.2, maxAge = 0.55): void {
    const mesh = new THREE.Mesh(
      new THREE.RingGeometry(0.28, 0.42, 24),
      new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide,
      })
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, y, z);
    this.scene.add(mesh);
    this.active.push({ mesh, age: 0, maxAge, maxScale });
  }

  public update(dtSec: number): void {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const item = this.active[i];
      item.age += dtSec;
      const t = item.age / item.maxAge;
      if (t >= 1) {
        this.scene.remove(item.mesh);
        item.mesh.geometry.dispose();
        (item.mesh.material as THREE.Material).dispose();
        this.active.splice(i, 1);
      } else {
        const s = 1 + t * item.maxScale;
        item.mesh.scale.set(s, s, 1);
        (item.mesh.material as THREE.MeshBasicMaterial).opacity = 1 - t;
      }
    }
  }

  public dispose(): void {
    for (const item of this.active) {
      this.scene.remove(item.mesh);
      item.mesh.geometry.dispose();
      (item.mesh.material as THREE.Material).dispose();
    }
    this.active = [];
  }
}

export function projectToScreen(
  worldPos: THREE.Vector3,
  camera: THREE.Camera,
  width: number,
  height: number
): { x: number; y: number; visible: boolean } {
  const v = worldPos.clone().project(camera);
  return {
    x: (v.x * 0.5 + 0.5) * width,
    y: (-v.y * 0.5 + 0.5) * height,
    visible: v.z >= -1 && v.z <= 1,
  };
}
