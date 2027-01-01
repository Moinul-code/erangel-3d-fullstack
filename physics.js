import initJolt from 'jolt-physics/wasm-compat';
import { WORLD_HALF, sampleTerrainHeight, sampleTerrainNormal } from '../shared/terrain.js';

const LAYER_STATIC = 0;
const LAYER_DYNAMIC = 1;

export class JoltWorld {
  constructor() {
    this.Jolt = null;
    this.physicsSystem = null;
    this.bodyInterface = null;
    this.grenadeBodies = new Map();
    this.staticBodies = [];
    this.ready = false;
  }

  async init(craters = [], colliders = []) {
    try {
      this.Jolt = await initJolt();
      const Jolt = this.Jolt;

      const settings = new Jolt.JoltSettings();
      const objFilter = new Jolt.ObjectLayerPairFilterTable(2);
      objFilter.EnableCollision(LAYER_STATIC, LAYER_DYNAMIC);
      objFilter.EnableCollision(LAYER_DYNAMIC, LAYER_DYNAMIC);

      const bpInterface = new Jolt.BroadPhaseLayerInterfaceTable(2, 2);
      bpInterface.MapObjectToBroadPhaseLayer(LAYER_STATIC, new Jolt.BroadPhaseLayer(0));
      bpInterface.MapObjectToBroadPhaseLayer(LAYER_DYNAMIC, new Jolt.BroadPhaseLayer(1));

      settings.mObjectLayerPairFilter = objFilter;
      settings.mBroadPhaseLayerInterface = bpInterface;
      settings.mObjectVsBroadPhaseLayerFilter = new Jolt.ObjectVsBroadPhaseLayerFilterTable(
        settings.mBroadPhaseLayerInterface, 2,
        settings.mObjectLayerPairFilter, 2
      );

      this.joltInterface = new Jolt.JoltInterface(settings);
      this.physicsSystem = this.joltInterface.GetPhysicsSystem();
      this.bodyInterface = this.physicsSystem.GetBodyInterface();
      this.physicsSystem.SetGravity(new Jolt.Vec3(0, -19.62, 0));

      this.buildGroundBody(craters);
      this.addWorldColliders(colliders);
      this.ready = true;
      console.log(`[JoltPhysics.js] Initialized WASM world (${this.staticBodies.length} static bodies).`);
    } catch (err) {
      console.warn('[JoltPhysics.js] Falling back to analytical physics:', err.message);
      this.ready = false;
    }
  }

  buildGroundBody() {
    if (!this.Jolt) return;
    const Jolt = this.Jolt;
    const shape = new Jolt.BoxShape(new Jolt.Vec3(WORLD_HALF, 1, WORLD_HALF), 0.05);
    const creation = new Jolt.BodyCreationSettings(
      shape,
      new Jolt.RVec3(0, -7, 0),
      Jolt.Quat.prototype.sIdentity(),
      Jolt.EMotionType_Static,
      LAYER_STATIC
    );
    const body = this.bodyInterface.CreateBody(creation);
    this.bodyInterface.AddBody(body.GetID(), Jolt.EActivation_DontActivate);
    Jolt.destroy(creation);
    this.staticBodies.push(body.GetID());
  }

  addWorldColliders(colliders = []) {
    if (!this.Jolt) return;
    const Jolt = this.Jolt;
    for (let i = 0; i < colliders.length; i++) {
      const b = colliders[i];
      if (b.kind === 'tree') continue; // keep Jolt fast; grenades pass leaves/thin trunks
      const hx = Math.max(0.08, (b.maxX - b.minX) * 0.5);
      const hy = Math.max(0.08, (b.maxY - b.minY) * 0.5);
      const hz = Math.max(0.08, (b.maxZ - b.minZ) * 0.5);
      const cx = (b.minX + b.maxX) * 0.5;
      const cy = (b.minY + b.maxY) * 0.5;
      const cz = (b.minZ + b.maxZ) * 0.5;
      const shape = new Jolt.BoxShape(new Jolt.Vec3(hx, hy, hz), 0.02);
      const creation = new Jolt.BodyCreationSettings(
        shape,
        new Jolt.RVec3(cx, cy, cz),
        Jolt.Quat.prototype.sIdentity(),
        Jolt.EMotionType_Static,
        LAYER_STATIC
      );
      creation.mRestitution = 0.45;
      creation.mFriction = 0.55;
      const body = this.bodyInterface.CreateBody(creation);
      this.bodyInterface.AddBody(body.GetID(), Jolt.EActivation_DontActivate);
      Jolt.destroy(creation);
      this.staticBodies.push(body.GetID());
    }
  }

  spawnGrenade(id, pos, vel, kind = 'frag') {
    if (this.ready) {
      const Jolt = this.Jolt;
      const shape = new Jolt.SphereShape(0.16);
      const creation = new Jolt.BodyCreationSettings(
        shape,
        new Jolt.RVec3(pos.x, pos.y, pos.z),
        Jolt.Quat.prototype.sIdentity(),
        Jolt.EMotionType_Dynamic,
        LAYER_DYNAMIC
      );
      creation.mRestitution = kind === 'smoke' ? 0.34 : 0.48;
      creation.mFriction = 0.68;
      creation.mLinearDamping = 0.14;
      const body = this.bodyInterface.CreateBody(creation);
      this.bodyInterface.AddBody(body.GetID(), Jolt.EActivation_Activate);
      this.bodyInterface.SetLinearVelocity(body.GetID(), new Jolt.Vec3(vel.x, vel.y, vel.z));
      Jolt.destroy(creation);
      this.grenadeBodies.set(id, { bodyId: body.GetID(), pos: { ...pos }, vel: { ...vel }, bounced: false });
      return;
    }
    this.grenadeBodies.set(id, { bodyId: null, pos: { ...pos }, vel: { ...vel }, bounced: false });
  }

  step(dt, craters) {
    const bounces = [];
    if (this.ready) {
      this.joltInterface.Step(dt, 1);
      for (const [id, g] of this.grenadeBodies) {
        const p = this.bodyInterface.GetPosition(g.bodyId);
        const v = this.bodyInterface.GetLinearVelocity(g.bodyId);
        const px = p.GetX(), py = p.GetY(), pz = p.GetZ();
        const vx = v.GetX(), vy = v.GetY(), vz = v.GetZ();
        const h = sampleTerrainHeight(px, pz, craters) + 0.16;
        if (py < h) {
          const n = sampleTerrainNormal(px, pz, craters);
          const dot = vx * n.x + vy * n.y + vz * n.z;
          this.bodyInterface.SetPosition(g.bodyId, new this.Jolt.RVec3(px, h, pz), this.Jolt.EActivation_Activate);
          if (dot < -0.5) {
            const rest = 0.42;
            const rvx = (vx - (1 + rest) * dot * n.x) * 0.72;
            const rvy = Math.max(0, (vy - (1 + rest) * dot * n.y) * 0.72);
            const rvz = (vz - (1 + rest) * dot * n.z) * 0.72;
            this.bodyInterface.SetLinearVelocity(g.bodyId, new this.Jolt.Vec3(rvx, rvy, rvz));
            if (Math.hypot(vx, vy, vz) > 2.5) bounces.push({ id, x: px, y: h, z: pz });
          } else {
            this.bodyInterface.SetLinearVelocity(g.bodyId, new this.Jolt.Vec3(vx * 0.9, Math.max(0, vy), vz * 0.9));
          }
        }
        g.pos.x = px;
        g.pos.y = Math.max(h, py);
        g.pos.z = pz;
        g.vel.x = vx;
        g.vel.y = vy;
        g.vel.z = vz;
      }
      return bounces;
    }

    for (const [id, g] of this.grenadeBodies) {
      g.vel.y -= 19.62 * dt;
      g.pos.x += g.vel.x * dt;
      g.pos.y += g.vel.y * dt;
      g.pos.z += g.vel.z * dt;
      const h = sampleTerrainHeight(g.pos.x, g.pos.z, craters) + 0.16;
      if (g.pos.y < h) {
        g.pos.y = h;
        if (Math.abs(g.vel.y) > 2.2) bounces.push({ id, x: g.pos.x, y: h, z: g.pos.z });
        g.vel.y = -g.vel.y * 0.42;
        g.vel.x *= 0.68;
        g.vel.z *= 0.68;
      }
    }
    return bounces;
  }

  removeGrenade(id) {
    const g = this.grenadeBodies.get(id);
    if (!g) return;
    if (this.ready && g.bodyId) {
      this.bodyInterface.RemoveBody(g.bodyId);
      this.bodyInterface.DestroyBody(g.bodyId);
    }
    this.grenadeBodies.delete(id);
  }

  clearGrenades() {
    for (const id of Array.from(this.grenadeBodies.keys())) this.removeGrenade(id);
  }
}
