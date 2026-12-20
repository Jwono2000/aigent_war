import Matter from 'matter-js';

export const PHYSICS_SCALE = 100; // 1 arena unit = 100 Matter.js px
const MAX_SPEED_UNITS = 14;
const MIN_COLLISION_SPEED = 0.65;

export interface CollisionEvent {
  bodyA: string;
  bodyB: string;
  speed: number;
  x: number;
  y: number;
}

export interface BodyReadout {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  mass: number;
  radius: number;
}

export class PhysicsWorld {
  private engine: Matter.Engine;
  private world: Matter.World;
  private agentBodies = new Map<string, Matter.Body>();
  private agentRadii = new Map<string, number>();
  private pendingCollisions: CollisionEvent[] = [];

  constructor(options?: { walls?: { minX: number; minY: number; maxX: number; maxY: number } }) {
    this.engine = Matter.Engine.create({
      gravity: { x: 0, y: 0, scale: 0 },
    });
    this.world = this.engine.world;

    if (options?.walls) {
      const { minX, minY, maxX, maxY } = options.walls;
      const t = 1.0 * PHYSICS_SCALE;
      const w = (maxX - minX) * PHYSICS_SCALE;
      const h = (maxY - minY) * PHYSICS_SCALE;
      const cx = ((minX + maxX) / 2) * PHYSICS_SCALE;
      const cy = ((minY + maxY) / 2) * PHYSICS_SCALE;
      const wallOpts: Matter.IChamferableBodyDefinition = {
        isStatic: true,
        restitution: 0.65,
        friction: 0.05,
        label: 'WALL',
      };
      Matter.Composite.add(this.world, [
        Matter.Bodies.rectangle(cx, minY * PHYSICS_SCALE - t / 2, w + t * 2, t, wallOpts),
        Matter.Bodies.rectangle(cx, maxY * PHYSICS_SCALE + t / 2, w + t * 2, t, wallOpts),
        Matter.Bodies.rectangle(minX * PHYSICS_SCALE - t / 2, cy, t, h + t * 2, wallOpts),
        Matter.Bodies.rectangle(maxX * PHYSICS_SCALE + t / 2, cy, t, h + t * 2, wallOpts),
      ]);
    }

    Matter.Events.on(this.engine, 'collisionStart', (ev) => {
      for (const pair of ev.pairs) {
        const a = pair.bodyA;
        const b = pair.bodyB;
        if (a.isStatic || b.isStatic) continue;
        if (!this.agentBodies.has(a.label) || !this.agentBodies.has(b.label)) continue;

        const dvx = a.velocity.x - b.velocity.x;
        const dvy = a.velocity.y - b.velocity.y;
        const relSpeed = Math.hypot(dvx, dvy) * (60 / PHYSICS_SCALE); // approx units/s
        if (relSpeed < MIN_COLLISION_SPEED) continue;

        const midX = (a.position.x + b.position.x) / 2 / PHYSICS_SCALE;
        const midY = (a.position.y + b.position.y) / 2 / PHYSICS_SCALE;

        this.pendingCollisions.push({
          bodyA: a.label,
          bodyB: b.label,
          speed: relSpeed,
          x: midX,
          y: midY,
        });
      }
    });
  }

  public addAgentBody(id: string, x: number, y: number, radiusUnits = 0.36): void {
    if (this.agentBodies.has(id)) {
      this.setPosition(id, x, y);
      return;
    }
    const body = Matter.Bodies.circle(x * PHYSICS_SCALE, y * PHYSICS_SCALE, radiusUnits * PHYSICS_SCALE, {
      restitution: 0.72,
      frictionAir: 0.08,
      friction: 0.04,
      inertia: Infinity,
      label: id,
    });
    Matter.Body.setMass(body, 1.0);
    this.agentBodies.set(id, body);
    this.agentRadii.set(id, radiusUnits);
    Matter.Composite.add(this.world, body);
  }

  public hasBody(id: string): boolean {
    return this.agentBodies.has(id);
  }

  public removeAgentBody(id: string): void {
    const body = this.agentBodies.get(id);
    if (!body) return;
    Matter.Composite.remove(this.world, body);
    this.agentBodies.delete(id);
    this.agentRadii.delete(id);
  }

  public setPosition(id: string, x: number, y: number): void {
    const body = this.agentBodies.get(id);
    if (!body) return;
    Matter.Body.setPosition(body, { x: x * PHYSICS_SCALE, y: y * PHYSICS_SCALE });
  }

  public setVelocity(id: string, vxUnitsPerSec: number, vyUnitsPerSec: number): void {
    const body = this.agentBodies.get(id);
    if (!body) return;
    const scale = PHYSICS_SCALE / 60;
    Matter.Body.setVelocity(body, { x: vxUnitsPerSec * scale, y: vyUnitsPerSec * scale });
  }

  public setAgentBrace(id: string, bracing: boolean): void {
    const body = this.agentBodies.get(id);
    if (!body) return;
    Matter.Body.setMass(body, bracing ? 4.2 : 1.0);
    body.frictionAir = bracing ? 0.28 : 0.08;
  }

  public setFrictionAir(id: string, frictionAir: number): void {
    const body = this.agentBodies.get(id);
    if (!body) return;
    body.frictionAir = frictionAir;
  }

  public applySteering(id: string, targetX: number, targetY: number, strength = 1.0): void {
    const body = this.agentBodies.get(id);
    if (!body) return;
    const tx = targetX * PHYSICS_SCALE;
    const ty = targetY * PHYSICS_SCALE;
    const dx = tx - body.position.x;
    const dy = ty - body.position.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 4) return;
    const nx = dx / dist;
    const ny = dy / dist;
    // Scale smoothly so far agents accelerate briskly and close agents settle nicely
    const ramp = Math.min(1, dist / (PHYSICS_SCALE * 0.85));
    const speedPerStep = (strength * ramp * PHYSICS_SCALE) / 60;
    const nextVx = body.velocity.x * 0.78 + nx * speedPerStep * 0.55;
    const nextVy = body.velocity.y * 0.78 + ny * speedPerStep * 0.55;
    Matter.Body.setVelocity(body, { x: nextVx, y: nextVy });
  }

  public applyImpulse(id: string, dirX: number, dirY: number, magnitudeUnitsPerSec: number): void {
    const body = this.agentBodies.get(id);
    if (!body) return;
    const len = Math.hypot(dirX, dirY);
    if (len < 1e-6) return;
    const nx = dirX / len;
    const ny = dirY / len;
    const invMass = 1 / Math.max(0.5, body.mass);
    const dv = (magnitudeUnitsPerSec * invMass * PHYSICS_SCALE) / 60;
    Matter.Body.setVelocity(body, {
      x: body.velocity.x + nx * dv,
      y: body.velocity.y + ny * dv,
    });
    this.clampSpeed(body);
  }

  private clampSpeed(body: Matter.Body): void {
    const maxPxPerStep = (MAX_SPEED_UNITS * PHYSICS_SCALE) / 60;
    const spd = Math.hypot(body.velocity.x, body.velocity.y);
    if (spd > maxPxPerStep) {
      const ratio = maxPxPerStep / spd;
      Matter.Body.setVelocity(body, {
        x: body.velocity.x * ratio,
        y: body.velocity.y * ratio,
      });
    }
  }

  public getReadout(id: string): BodyReadout | null {
    const body = this.agentBodies.get(id);
    if (!body) return null;
    const vx = body.velocity.x * (60 / PHYSICS_SCALE);
    const vy = body.velocity.y * (60 / PHYSICS_SCALE);
    return {
      id,
      x: body.position.x / PHYSICS_SCALE,
      y: body.position.y / PHYSICS_SCALE,
      vx,
      vy,
      angle: Math.hypot(vx, vy) > 0.15 ? Math.atan2(vy, vx) : body.angle,
      mass: body.mass,
      radius: this.agentRadii.get(id) ?? 0.36,
    };
  }

  public step(dtMs: number): CollisionEvent[] {
    this.pendingCollisions = [];
    let remaining = Math.min(50, Math.max(10, dtMs));
    const maxSubStep = 16;
    while (remaining > 0) {
      const stepDt = Math.min(maxSubStep, remaining);
      Matter.Engine.update(this.engine, stepDt);
      remaining -= stepDt;
    }
    for (const body of this.agentBodies.values()) {
      this.clampSpeed(body);
    }
    return this.pendingCollisions;
  }
}
