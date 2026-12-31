import { init, Crowd } from 'recast-navigation';
import { generateSoloNavMesh } from 'recast-navigation/generators';
import { buildTerrainMeshData } from '../shared/terrain.js';

export class RecastCrowdManager {
  constructor(maxAgents = 32) {
    this.maxAgents = maxAgents;
    this.navMesh = null;
    this.crowd = null;
    this.agents = new Map();
    this.ready = false;
  }

  async init(craters = []) {
    try {
      await init();
      const { positions, indices } = buildTerrainMeshData(56, craters);
      const { success, navMesh } = generateSoloNavMesh(positions, indices, {
        cs: 1.6,
        ch: 0.45,
        walkableSlopeAngle: 44,
        walkableHeight: 4,
        walkableClimb: 2,
        walkableRadius: 1
      });
      if (!success) throw new Error('NavMesh generation returned success=false');
      this.navMesh = navMesh;
      this.crowd = new Crowd(navMesh, { maxAgents: this.maxAgents, maxAgentRadius: 0.85 });
      this.ready = true;
      console.log('[RecastNavigation] Initialized NavMesh + DetourCrowd WASM.');
    } catch (err) {
      console.warn('[RecastNavigation] Falling back to steering separation AI:', err.message);
      this.ready = false;
    }
  }

  addAgent(id, pos) {
    if (!this.ready || !this.crowd) return false;
    this.removeAgent(id);
    const agent = this.crowd.addAgent(pos, {
      radius: 0.55,
      height: 1.8,
      maxAcceleration: 16,
      maxSpeed: 6.4,
      collisionQueryRange: 5.5,
      pathOptimizationRange: 12.0,
      separationWeight: 2.4
    });
    if (!agent) return false;
    this.agents.set(id, agent);
    return true;
  }

  setTarget(id, targetPos) {
    const a = this.agents.get(id);
    if (!a) return;
    try { a.requestMoveTarget(targetPos); } catch { /* ignore off-mesh */ }
  }

  removeAgent(id) {
    const a = this.agents.get(id);
    if (!a || !this.crowd) return;
    try { this.crowd.removeAgent(a); } catch { /* already removed */ }
    this.agents.delete(id);
  }

  clearAgents() {
    for (const id of Array.from(this.agents.keys())) this.removeAgent(id);
  }

  update(dt) {
    if (this.ready && this.crowd) this.crowd.update(dt);
  }

  getPosition(id) {
    const a = this.agents.get(id);
    if (!a) return null;
    try {
      const p = a.position();
      if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) return null;
      return p;
    } catch { return null; }
  }
}
