// Deterministic shared Erangel heightfield + POI plateaus + roads + crater deformation
export const WORLD_SIZE = 320;
export const WORLD_HALF = WORLD_SIZE / 2;
export const WATER_LEVEL = -1.35;

export const POI_LIST = [
  { id: 'pochinki',  name: 'POCHINKI',      x: 0,    z: 0,    radius: 36, targetH: 2.2 },
  { id: 'school',    name: 'SCHOOL',        x: 6,    z: -74,  radius: 26, targetH: 6.2 },
  { id: 'military',  name: 'MILITARY BASE', x: 4,    z: 78,   radius: 30, targetH: 3.1 },
  { id: 'georgopol', name: 'GEORGOPOL',     x: -82,  z: -6,   radius: 26, targetH: 1.8 },
  { id: 'rozhok',    name: 'ROZHOK',        x: 82,   z: -8,   radius: 26, targetH: 4.0 },
  { id: 'mylta',     name: 'MYLTA',         x: 70,   z: 66,   radius: 20, targetH: 1.6 },
  { id: 'gatka',     name: 'GATKA',         x: -68,  z: 58,   radius: 20, targetH: 1.9 }
];

// Simple smoothstep
function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// Road network segments (for visual blending & smoother vehicle routes)
export const ROAD_SEGMENTS = [
  { x1: -102, z1: -6,  x2: 102, z2: -8,  w: 6.5 }, // West-East highway
  { x1: 0,    z1: -98, x2: 4,   z2: 102, w: 6.5 }, // North-South highway
  { x1: -68,  z1: 58,  x2: 4,   z2: 78,  w: 5.0 }, // Gatka -> Military
  { x1: 4,    z1: 78,  x2: 70,  z2: 66,  w: 5.0 }, // Military -> Mylta
  { x1: 70,   z1: 66,  x2: 82,  z2: -8,  w: 4.8 }, // Mylta -> Rozhok
  { x1: -82,  z1: -6,  x2: -68, z2: 58,  w: 4.8 }  // Georgopol -> Gatka
];

function distToSegment(px, pz, x1, z1, x2, z2) {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const lenSq = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (pz - z1) * dz) / lenSq));
  return Math.hypot(px - (x1 + t * dx), pz - (z1 + t * dz));
}

export function getRoadFactor(x, z) {
  let best = 0;
  for (let i = 0; i < ROAD_SEGMENTS.length; i++) {
    const s = ROAD_SEGMENTS[i];
    const d = distToSegment(x, z, s.x1, s.z1, s.x2, s.z2);
    if (d < s.w) {
      const f = 1 - smoothstep(s.w * 0.48, s.w, d);
      if (f > best) best = f;
    }
  }
  return best;
}

export function sampleTerrainHeight(x, z, craters = []) {
  const r = Math.hypot(x, z);
  // Organic island shoreline mask
  const angle = Math.atan2(z, x);
  const coastNoise = Math.sin(angle * 3.0) * 6.5 + Math.cos(angle * 5.0 + 0.8) * 3.5;
  const islandR = WORLD_HALF * 0.86 + coastNoise;
  const coastMask = 1 - smoothstep(islandR * 0.68, islandR * 1.02, r);

  // Rolling Erangel hills
  const hills =
    Math.sin(x * 0.024 + 0.3) * Math.cos(z * 0.022 - 0.2) * 5.6 +
    Math.sin((x - z) * 0.048) * 2.4 +
    Math.cos(x * 0.088 + z * 0.074) * 0.85 +
    Math.max(0, (r - 22) * 0.018) * Math.sin(z * 0.015) +
    3.2;

  let h = hills * coastMask - (1 - coastMask) * 5.8;

  // Flatten POI plateaus so compounds sit flush and playable
  for (let i = 0; i < POI_LIST.length; i++) {
    const p = POI_LIST[i];
    const d = Math.hypot(x - p.x, z - p.z);
    if (d < p.radius) {
      const blend = 1 - smoothstep(p.radius * 0.56, p.radius, d);
      h = h * (1 - blend) + p.targetH * blend;
    }
  }

  // Slight elevation ridge along north-east for sniper sightlines
  const ridgeD = Math.hypot(x - 52, z + 68);
  if (ridgeD < 44) {
    h += (1 - smoothstep(10, 44, ridgeD)) * 7.2 * coastMask;
  }

  // Slight elevation ridge west-north
  const ridge2D = Math.hypot(x + 68, z + 62);
  if (ridge2D < 42) {
    h += (1 - smoothstep(10, 42, ridge2D)) * 6.0 * coastMask;
  }

  // Dynamic blast craters (voxel-style deformation)
  for (let i = 0; i < craters.length; i++) {
    const cr = craters[i];
    const d = Math.hypot(x - cr.x, z - cr.z);
    if (d < cr.r) {
      const t = 1 - d / cr.r;
      h -= t * t * cr.depth;
    }
  }
  return h;
}

export function sampleTerrainNormal(x, z, craters = []) {
  const e = 0.6;
  const hL = sampleTerrainHeight(x - e, z, craters);
  const hR = sampleTerrainHeight(x + e, z, craters);
  const hD = sampleTerrainHeight(x, z - e, craters);
  const hU = sampleTerrainHeight(x, z + e, craters);
  const nx = hL - hR;
  const ny = 2 * e;
  const nz = hD - hU;
  const len = Math.hypot(nx, ny, nz) || 1;
  return { x: nx / len, y: ny / len, z: nz / len };
}

export function isInWater(x, z, craters = []) {
  return sampleTerrainHeight(x, z, craters) < WATER_LEVEL - 0.15;
}

export function buildTerrainMeshData(segments = 64, craters = []) {
  const positions = [];
  const indices = [];
  const step = WORLD_SIZE / segments;

  for (let iz = 0; iz <= segments; iz++) {
    const z = -WORLD_HALF + iz * step;
    for (let ix = 0; ix <= segments; ix++) {
      const x = -WORLD_HALF + ix * step;
      const y = sampleTerrainHeight(x, z, craters);
      positions.push(x, y, z);
    }
  }

  const row = segments + 1;
  for (let iz = 0; iz < segments; iz++) {
    for (let ix = 0; ix < segments; ix++) {
      const a = iz * row + ix;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  return { positions, indices };
}
