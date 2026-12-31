// Deterministic shared Erangel world layout: buildings (with enterable doors & windows),
// containers, concrete cover, rocks, trees, loot spawns, vehicle spawns & collision/raycast math
import { WORLD_HALF, WATER_LEVEL, POI_LIST, sampleTerrainHeight, getRoadFactor } from './terrain.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeWallSegment(colliders, visuals, x1, z1, x2, z2, yBase, yTop, thick, mat, blocksSight = true) {
  const minX = Math.min(x1, x2) - (Math.abs(z1 - z2) > Math.abs(x1 - x2) ? thick * 0.5 : 0);
  const maxX = Math.max(x1, x2) + (Math.abs(z1 - z2) > Math.abs(x1 - x2) ? thick * 0.5 : 0);
  const minZ = Math.min(z1, z2) - (Math.abs(x1 - x2) >= Math.abs(z1 - z2) ? thick * 0.5 : 0);
  const maxZ = Math.max(z1, z2) + (Math.abs(x1 - x2) >= Math.abs(z1 - z2) ? thick * 0.5 : 0);
  const box = { minX, maxX, minY: yBase, maxY: yTop, minZ, maxZ, kind: 'wall', blocksSight, blocksBullet: true };
  colliders.push(box);
  visuals.push({
    type: 'box', mat,
    x: (minX + maxX) * 0.5, y: (yBase + yTop) * 0.5, z: (minZ + maxZ) * 0.5,
    w: maxX - minX, h: yTop - yBase, d: maxZ - minZ
  });
}

// Builds a wall along X or Z with optional centered door or window opening
function buildWallWithOpening(colliders, visuals, x1, z1, x2, z2, yBase, height, thick, mat, opening = 'none') {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const len = Math.hypot(dx, dz);
  if (len < 0.1) return;
  const ux = dx / len;
  const uz = dz / len;
  const yTop = yBase + height;

  if (opening === 'none' || len < 4.0) {
    makeWallSegment(colliders, visuals, x1, z1, x2, z2, yBase, yTop, thick, mat);
    return;
  }

  if (opening === 'door') {
    const doorW = Math.min(2.3, len * 0.36);
    const doorH = Math.min(2.65, height - 0.55);
    const a = (len - doorW) * 0.5;
    const b = a + doorW;
    makeWallSegment(colliders, visuals, x1, z1, x1 + ux * a, z1 + uz * a, yBase, yTop, thick, mat);
    makeWallSegment(colliders, visuals, x1 + ux * b, z1 + uz * b, x2, z2, yBase, yTop, thick, mat);
    // Lintel above door
    makeWallSegment(colliders, visuals, x1 + ux * a, z1 + uz * a, x1 + ux * b, z1 + uz * b, yBase + doorH, yTop, thick, mat);
    return;
  }

  if (opening === 'window') {
    const winW = Math.min(2.2, len * 0.38);
    const sill = 1.02;
    const lintel = Math.min(2.4, height - 0.5);
    const a = (len - winW) * 0.5;
    const b = a + winW;
    makeWallSegment(colliders, visuals, x1, z1, x1 + ux * a, z1 + uz * a, yBase, yTop, thick, mat);
    makeWallSegment(colliders, visuals, x1 + ux * b, z1 + uz * b, x2, z2, yBase, yTop, thick, mat);
    makeWallSegment(colliders, visuals, x1 + ux * a, z1 + uz * a, x1 + ux * b, z1 + uz * b, yBase, yBase + sill, thick, mat);
    makeWallSegment(colliders, visuals, x1 + ux * a, z1 + uz * a, x1 + ux * b, z1 + uz * b, yBase + lintel, yTop, thick, mat);
  }
}

export function generateWorld(seed = 1337) {
  const rand = mulberry32(seed);
  const colliders = [];
  const buildings = [];
  const containers = [];
  const props = [];
  const rocks = [];
  const trees = [];
  const lootSpawns = [];
  const vehicleSpawns = [];
  const buildingFootprints = [];

  function addHouse(cx, cz, w, d, h, style = 'plaster', doorSide = 0, extraDoors = []) {
    const groundY = sampleTerrainHeight(cx, cz);
    const floorY = groundY + 0.12;
    const t = 0.28;
    const hw = w * 0.5;
    const hd = d * 0.5;
    const visuals = [];

    const wallMat = style === 'brick' ? 'wallBrick' : style === 'concrete' ? 'wallConcrete' : style === 'wood' ? 'wallWood' : 'wallPlaster';
    const roofMat = style === 'concrete' ? 'roofFlat' : style === 'brick' ? 'roofRed' : 'roofSlate';

    // Foundation slab
    visuals.push({ type: 'box', mat: 'foundation', x: cx, y: groundY - 0.65, z: cz, w: w + 0.4, h: 1.54, d: d + 0.4 });
    // Interior wooden floor
    visuals.push({ type: 'box', mat: 'floorWood', x: cx, y: floorY - 0.04, z: cz, w: w - 0.1, h: 0.08, d: d - 0.1 });

    // Sides: 0 = south (+z), 1 = north (-z), 2 = east (+x), 3 = west (-x)
    const op = side => (side === doorSide || extraDoors.includes(side)) ? 'door' : (w >= 6 && d >= 6 ? 'window' : 'none');

    buildWallWithOpening(colliders, visuals, cx - hw, cz + hd, cx + hw, cz + hd, floorY, h, t, wallMat, op(0));
    buildWallWithOpening(colliders, visuals, cx - hw, cz - hd, cx + hw, cz - hd, floorY, h, t, wallMat, op(1));
    buildWallWithOpening(colliders, visuals, cx + hw, cz - hd, cx + hw, cz + hd, floorY, h, t, wallMat, op(2));
    buildWallWithOpening(colliders, visuals, cx - hw, cz - hd, cx - hw, cz + hd, floorY, h, t, wallMat, op(3));

    // Roof (blocks grenades / vertical cover, slightly overhanging)
    const roofY = floorY + h;
    visuals.push({ type: 'roof', mat: roofMat, x: cx, y: roofY, z: cz, w: w + 0.9, d: d + 0.9, h: style === 'concrete' ? 0.35 : 1.85 });
    colliders.push({
      minX: cx - hw - 0.25, maxX: cx + hw + 0.25,
      minY: roofY - 0.1, maxY: roofY + 0.45,
      minZ: cz - hd - 0.25, maxZ: cz + hd + 0.25,
      kind: 'roof', blocksSight: true, blocksBullet: true
    });

    // Optional interior crate for tactical cover
    if (w >= 8 && d >= 7) {
      const ix = cx + (rand() > 0.5 ? hw * 0.38 : -hw * 0.38);
      const iz = cz + (rand() > 0.5 ? hd * 0.28 : -hd * 0.28);
      visuals.push({ type: 'box', mat: 'crateWood', x: ix, y: floorY + 0.55, z: iz, w: 1.2, h: 1.1, d: 1.2 });
      colliders.push({ minX: ix - 0.6, maxX: ix + 0.6, minY: floorY, maxY: floorY + 1.1, minZ: iz - 0.6, maxZ: iz + 0.6, kind: 'prop', blocksSight: false, blocksBullet: true });
    }

    buildings.push({ cx, cz, w, d, h, floorY, style, visuals });
    buildingFootprints.push({ minX: cx - hw - 3.5, maxX: cx + hw + 3.5, minZ: cz - hd - 3.5, maxZ: cz + hd + 3.5 });

    // Rich interior loot spawn points
    const nLoot = w >= 10 ? 3 : 2;
    for (let i = 0; i < nLoot; i++) {
      const lx = cx + (rand() - 0.5) * (w - 3.0);
      const lz = cz + (rand() - 0.5) * (d - 3.0);
      lootSpawns.push({ x: lx, y: floorY + 0.05, z: lz, tier: style === 'concrete' ? 'high' : 'normal' });
    }
  }

  function addContainer(cx, cz, length = 7.2, width = 2.6, height = 2.7, axis = 'x', color = 'blue') {
    const y = sampleTerrainHeight(cx, cz);
    const w = axis === 'x' ? length : width;
    const d = axis === 'x' ? width : length;
    containers.push({ x: cx, y, z: cz, w, h: height, d, color });
    colliders.push({
      minX: cx - w * 0.5, maxX: cx + w * 0.5,
      minY: y - 0.4, maxY: y + height,
      minZ: cz - d * 0.5, maxZ: cz + d * 0.5,
      kind: 'container', blocksSight: true, blocksBullet: true
    });
    buildingFootprints.push({ minX: cx - w * 0.5 - 2.0, maxX: cx + w * 0.5 + 2.0, minZ: cz - d * 0.5 - 2.0, maxZ: cz + d * 0.5 + 2.0 });
    // Nearby loot
    const offset = axis === 'x' ? { x: 0, z: width * 0.5 + 1.3 } : { x: width * 0.5 + 1.3, z: 0 };
    lootSpawns.push({ x: cx + offset.x, y: sampleTerrainHeight(cx + offset.x, cz + offset.z) + 0.05, z: cz + offset.z, tier: 'high' });
  }

  function addBarrier(cx, cz, w, h, d, mat = 'concrete') {
    const y = sampleTerrainHeight(cx, cz);
    props.push({ type: 'barrier', x: cx, y, z: cz, w, h, d, mat });
    colliders.push({
      minX: cx - w * 0.5, maxX: cx + w * 0.5,
      minY: y - 0.4, maxY: y + h,
      minZ: cz - d * 0.5, maxZ: cz + d * 0.5,
      kind: 'cover', blocksSight: h > 1.5, blocksBullet: true
    });
  }

  // ===== 1. POCHINKI (Central Icon Town) =====
  addHouse(-12, -14, 10, 8, 3.8, 'plaster', 0, [2]);
  addHouse(13, -15, 11, 8.5, 4.0, 'brick', 0, [3]);
  addHouse(-14, 13, 9.5, 8, 3.7, 'wood', 1, [2]);
  addHouse(12, 14, 10.5, 8, 3.8, 'plaster', 1, [3]);
  addHouse(0, -28, 12, 8, 4.1, 'brick', 0);
  addHouse(0, 26, 11, 8, 3.8, 'plaster', 1);
  // Central square cover & crates
  addBarrier(-3.5, 2, 4.0, 1.15, 0.7, 'sandbag');
  addBarrier(3.5, -2.5, 4.0, 1.15, 0.7, 'sandbag');
  addBarrier(0, 6.5, 1.8, 1.2, 1.8, 'crateWood');
  lootSpawns.push({ x: 0, y: sampleTerrainHeight(0, 0) + 0.05, z: 0, tier: 'high' });

  // ===== 2. SCHOOL (North High-Ground Compound) =====
  addHouse(6, -74, 22, 11, 4.6, 'concrete', 0, [1, 2, 3]);
  addHouse(-15, -72, 9, 7, 3.8, 'concrete', 2);
  addBarrier(6, -61, 6.5, 1.2, 0.7, 'concrete');
  addBarrier(-3, -61, 4.0, 1.2, 0.7, 'concrete');
  addBarrier(15, -61, 4.0, 1.2, 0.7, 'concrete');

  // ===== 3. MILITARY BASE (South High-Tier Barracks) =====
  addHouse(-11, 78, 14, 8, 4.2, 'concrete', 1, [2]);
  addHouse(18, 78, 14, 8, 4.2, 'concrete', 1, [3]);
  addHouse(4, 92, 18, 8.5, 4.5, 'concrete', 1, [0]);
  addContainer(4, 67, 7.6, 2.7, 2.8, 'x', 'green');
  addBarrier(-6, 65, 4.5, 1.2, 0.7, 'sandbag');
  addBarrier(14, 65, 4.5, 1.2, 0.7, 'sandbag');

  // ===== 4. GEORGOPOL (West Shipping Yard) =====
  addContainer(-88, -14, 8.0, 2.8, 2.8, 'x', 'blue');
  addContainer(-74, -14, 8.0, 2.8, 2.8, 'x', 'red');
  addContainer(-88, -2,  8.0, 2.8, 2.8, 'x', 'red');
  addContainer(-74, -2,  8.0, 2.8, 2.8, 'x', 'blue');
  addContainer(-88, 10,  8.0, 2.8, 2.8, 'x', 'green');
  addHouse(-97, -6, 9, 8, 3.8, 'concrete', 2);

  // ===== 5. ROZHOK (East Ridge Village) =====
  addHouse(78, -16, 10, 7.5, 3.8, 'brick', 0, [3]);
  addHouse(92, -6,  9.5, 7.5, 3.8, 'plaster', 3);
  addHouse(78, 6,   10, 8, 3.9, 'wood', 1, [2]);
  addBarrier(68, -6, 0.7, 1.2, 4.2, 'sandbag');

  // ===== 6. MYLTA (SE Hamlet) =====
  addHouse(68, 62, 9.5, 7.5, 3.7, 'plaster', 0, [3]);
  addHouse(78, 72, 9, 7, 3.6, 'wood', 1);

  // ===== 7. GATKA (SW Hamlet) =====
  addHouse(-68, 56, 9.5, 7.5, 3.7, 'plaster', 0, [2]);
  addHouse(-58, 65, 8.5, 7, 3.6, 'brick', 3);

  // Scattered roadside / sniper shacks
  addHouse(-40, -42, 7.5, 6.5, 3.5, 'wood', 0);
  addHouse(42, -40, 7.5, 6.5, 3.5, 'wood', 0);
  addHouse(-40, 34, 7.5, 6.5, 3.5, 'plaster', 1);
  addHouse(42, 36, 7.5, 6.5, 3.5, 'plaster', 1);

  // ===== 8. VEHICLE SPAWNS (along highways & POIs) =====
  const vehSpots = [
    { x: -26, z: -6,  yaw: Math.PI * 0.5, kind: 'uaz' },
    { x: 30,  z: -8,  yaw: -Math.PI * 0.5, kind: 'buggy' },
    { x: 2,   z: -44, yaw: 0, kind: 'uaz' },
    { x: 4,   z: 48,  yaw: Math.PI, kind: 'buggy' },
    { x: -64, z: -6,  yaw: Math.PI * 0.5, kind: 'buggy' },
    { x: 64,  z: -8,  yaw: -Math.PI * 0.5, kind: 'uaz' },
    { x: 54,  z: 58,  yaw: 0.9, kind: 'buggy' },
    { x: -50, z: 54,  yaw: -0.9, kind: 'uaz' }
  ];
  for (const v of vehSpots) {
    vehicleSpawns.push({ ...v, y: sampleTerrainHeight(v.x, v.z) + 0.5 });
  }

  function isClearForNature(x, z, pad = 2.0) {
    if (sampleTerrainHeight(x, z) < WATER_LEVEL + 0.9) return false;
    if (getRoadFactor(x, z) > 0.25) return false;
    if (Math.hypot(x, z) > WORLD_HALF * 0.84) return false;
    for (let i = 0; i < buildingFootprints.length; i++) {
      const f = buildingFootprints[i];
      if (x >= f.minX - pad && x <= f.maxX + pad && z >= f.minZ - pad && z <= f.maxZ + pad) return false;
    }
    return true;
  }

  // ===== 9. BOULDER ROCKS (great natural cover!) =====
  let attempts = 0;
  while (rocks.length < 44 && attempts < 500) {
    attempts++;
    const x = (rand() - 0.5) * WORLD_HALF * 1.65;
    const z = (rand() - 0.5) * WORLD_HALF * 1.65;
    if (!isClearForNature(x, z, 1.5)) continue;
    const radius = 1.4 + rand() * 1.8;
    const height = 1.4 + rand() * 1.9;
    const y = sampleTerrainHeight(x, z);
    rocks.push({ x, y, z, r: radius, h: height, rot: rand() * Math.PI * 2 });
    colliders.push({
      minX: x - radius * 0.78, maxX: x + radius * 0.78,
      minY: y - 0.5, maxY: y + height * 0.88,
      minZ: z - radius * 0.78, maxZ: z + radius * 0.78,
      kind: 'rock', blocksSight: true, blocksBullet: true
    });
  }

  // ===== 10. ERANGEL PINE & BROADLEAF TREES =====
  attempts = 0;
  while (trees.length < 135 && attempts < 1400) {
    attempts++;
    const x = (rand() - 0.5) * WORLD_HALF * 1.66;
    const z = (rand() - 0.5) * WORLD_HALF * 1.66;
    if (!isClearForNature(x, z, 1.2)) continue;
    // Slight spacing from other trees
    let tooClose = false;
    for (let i = 0; i < trees.length; i++) {
      if (Math.hypot(trees[i].x - x, trees[i].z - z) < 5.4) { tooClose = true; break; }
    }
    if (tooClose) continue;
    const kind = rand() < 0.58 ? 'pine' : 'broad';
    const scale = 0.85 + rand() * 0.65;
    const y = sampleTerrainHeight(x, z);
    trees.push({ x, y, z, kind, scale, rot: rand() * Math.PI * 2 });
    const tr = 0.34 * scale;
    colliders.push({
      minX: x - tr, maxX: x + tr,
      minY: y - 0.4, maxY: y + 4.2 * scale,
      minZ: z - tr, maxZ: z + tr,
      kind: 'tree', blocksSight: false, blocksBullet: true
    });
  }

  return { buildings, containers, props, rocks, trees, colliders, lootSpawns, vehicleSpawns, pois: POI_LIST };
}

// Fast slab-method ray vs AABB
export function raycastColliders(origin, dir, maxDist, colliders, ignoreSightOnly = false) {
  let closestT = maxDist;
  let hitBox = null;
  const invX = Math.abs(dir.x) > 1e-8 ? 1 / dir.x : 1e12;
  const invY = Math.abs(dir.y) > 1e-8 ? 1 / dir.y : 1e12;
  const invZ = Math.abs(dir.z) > 1e-8 ? 1 / dir.z : 1e12;

  for (let i = 0; i < colliders.length; i++) {
    const b = colliders[i];
    if (ignoreSightOnly && !b.blocksSight) continue;
    if (!ignoreSightOnly && !b.blocksBullet) continue;

    const tx1 = (b.minX - origin.x) * invX;
    const tx2 = (b.maxX - origin.x) * invX;
    let tmin = Math.min(tx1, tx2);
    let tmax = Math.max(tx1, tx2);

    const ty1 = (b.minY - origin.y) * invY;
    const ty2 = (b.maxY - origin.y) * invY;
    tmin = Math.max(tmin, Math.min(ty1, ty2));
    tmax = Math.min(tmax, Math.max(ty1, ty2));

    const tz1 = (b.minZ - origin.z) * invZ;
    const tz2 = (b.maxZ - origin.z) * invZ;
    tmin = Math.max(tmin, Math.min(tz1, tz2));
    tmax = Math.min(tmax, Math.max(tz1, tz2));

    if (tmax >= Math.max(0, tmin) && tmin < closestT && tmin >= 0) {
      closestT = tmin;
      hitBox = b;
    }
  }
  return hitBox ? { t: closestT, box: hitBox } : null;
}

export function hasLineOfSight(ax, ay, az, bx, by, bz, colliders, smokeClouds = []) {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 0.5) return true;
  const dir = { x: dx / dist, y: dy / dist, z: dz / dist };
  const hit = raycastColliders({ x: ax, y: ay, z: az }, dir, dist, colliders, true);
  if (hit) return false;

  // Smoke clouds block bot LOS
  for (let i = 0; i < smokeClouds.length; i++) {
    const s = smokeClouds[i];
    const t = Math.max(0, Math.min(dist, (s.x - ax) * dir.x + (s.y - ay) * dir.y + (s.z - az) * dir.z));
    const px = ax + dir.x * t;
    const py = ay + dir.y * t;
    const pz = az + dir.z * t;
    if (Math.hypot(px - s.x, py - s.y, pz - s.z) < s.r * 0.85) return false;
  }
  return true;
}

// Segment vs AABB for swept bullet steps
export function segmentHitColliders(p0, p1, colliders) {
  const dx = p1.x - p0.x, dy = p1.y - p0.y, dz = p1.z - p0.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 1e-6) return null;
  const hit = raycastColliders(p0, { x: dx / dist, y: dy / dist, z: dz / dist }, dist, colliders, false);
  if (!hit) return null;
  return {
    t: hit.t / dist,
    x: p0.x + (dx / dist) * hit.t,
    y: p0.y + (dy / dist) * hit.t,
    z: p0.z + (dz / dist) * hit.t,
    box: hit.box
  };
}

// Horizontal cylinder vs AABB resolution (walk through doors, slide along walls!)
export function resolvePlayerCollisions(x, y, z, radius, height, colliders) {
  let rx = x;
  let rz = z;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < colliders.length; i++) {
      const b = colliders[i];
      if (b.kind === 'roof') continue;
      // Ignore colliders completely above head or below feet+step
      if (y + height <= b.minY + 0.05 || y >= b.maxY - 0.15) continue;
      const cx = Math.max(b.minX, Math.min(rx, b.maxX));
      const cz = Math.max(b.minZ, Math.min(rz, b.maxZ));
      const dx = rx - cx;
      const dz = rz - cz;
      const dSq = dx * dx + dz * dz;
      if (dSq < radius * radius) {
        if (dSq > 1e-6) {
          const d = Math.sqrt(dSq);
          const push = radius - d;
          rx += (dx / d) * push;
          rz += (dz / d) * push;
        } else {
          // Inside box center — push out nearest face
          const l = Math.abs(rx - b.minX);
          const r = Math.abs(b.maxX - rx);
          const f = Math.abs(rz - b.minZ);
          const bk = Math.abs(b.maxZ - rz);
          const m = Math.min(l, r, f, bk);
          if (m === l) rx = b.minX - radius;
          else if (m === r) rx = b.maxX + radius;
          else if (m === f) rz = b.minZ - radius;
          else rz = b.maxZ + radius;
        }
      }
    }
  }
  const lim = WORLD_HALF - 4;
  rx = Math.max(-lim, Math.min(lim, rx));
  rz = Math.max(-lim, Math.min(lim, rz));
  return { x: rx, z: rz };
}
