import express from 'express';
import http from 'http';
import cors from 'cors';
import { Server } from 'socket.io';
import {
  WEAPONS, AMMO_PACKS, SCOPES, MEDS, THROWABLES,
  HELM_MAX_HP, VEST_MAX_HP, ZONE_PHASES, computeDamage
} from '../shared/weapons.js';
import { WORLD_HALF, WATER_LEVEL, sampleTerrainHeight } from '../shared/terrain.js';
import {
  generateWorld, segmentHitColliders, hasLineOfSight, resolvePlayerCollisions
} from '../shared/world.js';
import { JoltWorld } from './physics.js';
import { RecastCrowdManager } from './navigation.js';

const PORT = Number(process.env.PORT || 3000);
const TICK_RATE = Number(process.env.TICK_RATE || 20);
const MATCH_SIZE = Number(process.env.MAX_PLAYERS || 24);
const BOT_FILL = process.env.BOT_FILL !== 'false';

const app = express();
app.use(cors());
app.use(express.json());

const httpServer = http.createServer(app);
const io = new Server(httpServer, { cors: { origin: '*' } });

const world = generateWorld(1337);
const physics = new JoltWorld();
const nav = new RecastCrowdManager(MATCH_SIZE + 8);

const BOT_NAMES = [
  'Viper', 'Kestrel', 'Drift', 'Echo', 'Nova', 'Warden', 'Bolt', 'Onyx',
  'Sable', 'Ghost', 'Rook', 'Mako', 'Apex', 'Frost', 'Nyx', 'Stryker',
  'Cinder', 'Kilo', 'Raven', 'Jax', 'Atlas', 'Vex', 'Orion', 'Talon', 'Brim', 'Zed'
];

let seq = 1;
const nextId = (prefix) => `${prefix}_${seq++}`;

function createInitialZone() {
  const angle = Math.random() * Math.PI * 2;
  const shift = 18 + Math.random() * 24;
  return {
    x: 0, z: 0, r: 152,
    tx: Math.cos(angle) * shift,
    tz: Math.sin(angle) * shift,
    tr: ZONE_PHASES[0].targetR,
    phase: 1,
    wait: ZONE_PHASES[0].wait,
    shrinking: false,
    speed: ZONE_PHASES[0].speed,
    dps: ZONE_PHASES[0].dps,
    startX: 0, startZ: 0, startR: 152
  };
}

const match = {
  phase: 'LOBBY', // LOBBY | PLANE | ACTIVE | ENDED
  elapsed: 0,
  totalParticipants: 0,
  winnerId: null,
  winnerName: null,
  endTimer: 0,
  plane: null,
  airdropPlane: null,
  airdropTimer: 36,
  airdropSpawned: false,
  redZoneTimer: 120,
  redZone: null,
  players: new Map(),
  loot: new Map(),
  vehicles: new Map(),
  projectiles: [],
  grenades: [],
  smokeClouds: [],
  airdrops: [],
  craters: [],
  zone: createInitialZone(),
  killFeed: []
};

function makeEmptyInventory() {
  return {
    weapons: [
      null, // slot 0: primary 1
      null, // slot 1: primary 2
      { id: 'p92', mag: WEAPONS.p92.mag, scope: 'iron', auto: false } // slot 2: pistol
    ],
    activeSlot: 2,
    ammo: { '9mm': 30, '12g': 0, '556': 0, '762': 0, '300': 0 },
    scopes: ['iron'],
    meds: { bandage: 2, firstaid: 0, medkit: 0, energydrink: 1, painkiller: 0 },
    throwables: { frag: 1, smoke: 1, flash: 0 },
    helmLv: 0, helmHp: 0,
    vestLv: 0, vestHp: 0,
    bagLv: 0
  };
}

function makePlayer(id, name, isBot, x, y, z) {
  const inv = makeEmptyInventory();
  return {
    id, name: String(name || 'Survivor').slice(0, 14), isBot,
    x, y, z, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0,
    stance: 'stand', // stand | crouch | prone
    hp: 100, maxHp: 100, boost: 0,
    alive: true, kills: 0, dmgDealt: 0, headshots: 0, survivedSec: 0, distTraveled: 0, placement: 0,
    mode: 'ground', // plane | chute | ground | vehicle
    vehicleId: null,
    chuteOpen: false,
    jumpDelay: 0,
    inv,
    lastFireTime: 0,
    reloading: null, // { slot, finishAt, duration }
    healing: null,   // { itemId, finishAt, duration }
    // Bot AI state
    ai: isBot ? {
      state: 'loot',
      targetId: null,
      goalX: 0, goalZ: 0,
      nextDecision: 0,
      nextShot: 0,
      strafeDir: 1,
      strafeTimer: 0,
      grenadeCd: 38 + Math.random() * 32,
      skill: 0.48 + Math.random() * 0.36
    } : null
  };
}

function pickLootForSpot(spot) {
  const items = [];
  const high = spot.tier === 'high';
  const r = Math.random();

  if (r < (high ? 0.56 : 0.42)) {
    const wRoll = Math.random();
    let wid = 'ump45';
    if (high) {
      if (wRoll < 0.28) wid = 'm416';
      else if (wRoll < 0.50) wid = 'akm';
      else if (wRoll < 0.68) wid = 'scarl';
      else if (wRoll < 0.84) wid = 'kar98k';
      else if (wRoll < 0.94) wid = 'vector';
      else wid = 's1897';
    } else {
      if (wRoll < 0.18) wid = 'm416';
      else if (wRoll < 0.34) wid = 'akm';
      else if (wRoll < 0.48) wid = 'scarl';
      else if (wRoll < 0.66) wid = 'ump45';
      else if (wRoll < 0.80) wid = 'vector';
      else if (wRoll < 0.92) wid = 's1897';
      else wid = 'kar98k';
    }
    const w = WEAPONS[wid];
    items.push({ kind: 'weapon', itemId: wid, qty: 1, label: w.name });
    items.push({ kind: 'ammo', itemId: w.ammoType, qty: AMMO_PACKS[w.ammoType].qty, label: AMMO_PACKS[w.ammoType].name });
  } else if (r < 0.64) {
    const gearRoll = Math.random();
    const lv = high ? (Math.random() < 0.35 ? 3 : 2) : (Math.random() < 0.15 ? 3 : Math.random() < 0.55 ? 2 : 1);
    if (gearRoll < 0.38) items.push({ kind: 'helmet', itemId: `helm_${lv}`, level: lv, label: `Lv.${lv} Helmet` });
    else if (gearRoll < 0.76) items.push({ kind: 'vest', itemId: `vest_${lv}`, level: lv, label: `Lv.${lv} Vest` });
    else items.push({ kind: 'bag', itemId: `bag_${lv}`, level: lv, label: `Lv.${lv} Bag` });
  } else if (r < 0.80) {
    const mr = Math.random();
    const mid = mr < 0.28 ? 'bandage' : mr < 0.56 ? 'firstaid' : mr < 0.66 ? 'medkit' : mr < 0.86 ? 'energydrink' : 'painkiller';
    items.push({ kind: 'med', itemId: mid, qty: mid === 'bandage' ? 3 : 1, label: MEDS[mid].name });
  } else if (r < 0.90) {
    const sr = Math.random();
    const sid = sr < 0.42 ? 'reddot' : sr < 0.70 ? 'scope2x' : sr < 0.92 ? 'scope4x' : 'scope8x';
    items.push({ kind: 'scope', itemId: sid, qty: 1, label: SCOPES[sid].name });
  } else {
    const tr = Math.random();
    const tid = tr < 0.52 ? 'frag' : tr < 0.82 ? 'smoke' : 'flash';
    items.push({ kind: 'throwable', itemId: tid, qty: tid === 'frag' ? 2 : 1, label: THROWABLES[tid].name });
  }

  return items;
}

function spawnWorldLoot() {
  match.loot.clear();
  for (let i = 0; i < world.lootSpawns.length; i++) {
    const spot = world.lootSpawns[i];
    const items = pickLootForSpot(spot);
    for (let j = 0; j < items.length; j++) {
      const id = nextId('loot');
      const ox = j === 0 ? 0 : (Math.random() - 0.5) * 1.1;
      const oz = j === 0 ? 0 : (Math.random() - 0.5) * 1.1;
      match.loot.set(id, { id, x: spot.x + ox, y: spot.y, z: spot.z + oz, ...items[j] });
    }
  }
}

function spawnWorldVehicles() {
  match.vehicles.clear();
  for (const s of world.vehicleSpawns) {
    const id = nextId('veh');
    match.vehicles.set(id, {
      id, kind: s.kind,
      x: s.x, y: sampleTerrainHeight(s.x, s.z), z: s.z,
      yaw: s.yaw, speed: 0, hp: s.kind === 'uaz' ? 1400 : 850,
      maxHp: s.kind === 'uaz' ? 1400 : 850,
      driverId: null, destroyed: false
    });
  }
}

function createFlightPath() {
  const angle = Math.random() * Math.PI * 2;
  const dist = WORLD_HALF * 1.05;
  const offset = (Math.random() - 0.5) * 44;
  const px = -Math.sin(angle) * offset;
  const pz = Math.cos(angle) * offset;
  const sx = -Math.cos(angle) * dist + px;
  const sz = -Math.sin(angle) * dist + pz;
  const ex = Math.cos(angle) * dist + px;
  const ez = Math.sin(angle) * dist + pz;
  const dur = 19;
  return {
    sx, sz, ex, ez, y: 72,
    x: sx, z: sz,
    yaw: Math.atan2(-(ex - sx), -(ez - sz)),
    progress: 0, duration: dur
  };
}

function resetMatch(startNow = false) {
  match.craters = [];
  match.projectiles = [];
  match.grenades = [];
  match.smokeClouds = [];
  match.airdrops = [];
  match.killFeed = [];
  match.zone = createInitialZone();
  match.elapsed = 0;
  match.winnerId = null;
  match.winnerName = null;
  match.endTimer = 0;
  match.airdropPlane = null;
  match.airdropTimer = 34 + Math.random() * 14;
  match.airdropSpawned = false;
  match.redZoneTimer = 120 + Math.random() * 30;
  match.redZone = null;

  physics.clearGrenades();
  nav.clearAgents();
  spawnWorldLoot();
  spawnWorldVehicles();

  // Keep human sockets, remove old bots
  for (const [id, p] of match.players) {
    if (p.isBot) {
      match.players.delete(id);
    } else {
      const fresh = makePlayer(id, p.name, false, 0, 72, 0);
      match.players.set(id, fresh);
    }
  }

  if (BOT_FILL) {
    const humans = Array.from(match.players.values()).filter(p => !p.isBot).length;
    const needed = Math.max(8, MATCH_SIZE - humans);
    for (let i = 0; i < needed; i++) {
      const id = `bot_${i}`;
      const name = BOT_NAMES[i % BOT_NAMES.length] + (i >= BOT_NAMES.length ? `${i}` : '');
      const bot = makePlayer(id, name, true, 0, 72, 0);
      // Bots jump at staggered points along the plane route
      bot.jumpDelay = 0.08 + Math.random() * 0.65;
      match.players.set(id, bot);
    }
  }

  match.totalParticipants = match.players.size;

  if (startNow) {
    beginPlanePhase();
  } else {
    match.phase = 'LOBBY';
    match.plane = null;
  }

  io.emit('match_reset', {
    phase: match.phase,
    craters: match.craters,
    zone: match.zone,
    loot: Array.from(match.loot.values()),
    vehicles: Array.from(match.vehicles.values()),
    total: match.totalParticipants
  });
}

function beginPlanePhase() {
  match.phase = 'PLANE';
  match.plane = createFlightPath();
  for (const p of match.players.values()) {
    p.mode = 'plane';
    p.x = match.plane.sx;
    p.y = match.plane.y;
    p.z = match.plane.sz;
    p.chuteOpen = false;
  }
  io.emit('phase_change', { phase: 'PLANE', plane: match.plane, total: match.totalParticipants });
}

function ejectFromPlane(p) {
  if (p.mode !== 'plane') return;
  p.mode = 'chute';
  p.chuteOpen = false;
  p.x = match.plane ? match.plane.x : 0;
  p.z = match.plane ? match.plane.z : 0;
  p.y = match.plane ? match.plane.y - 3 : 68;
  p.vy = -8;
  if (p.isBot) {
    // Pick a landing POI / safe spot
    const poi = world.pois[Math.floor(Math.random() * world.pois.length)];
    p.ai.goalX = poi.x + (Math.random() - 0.5) * 24;
    p.ai.goalZ = poi.z + (Math.random() - 0.5) * 24;
  }
}

function dropDeathCrate(victim) {
  const bx = victim.x;
  const bz = victim.z;
  const by = sampleTerrainHeight(bx, bz, match.craters) + 0.08;
  const items = [];
  // Best weapon
  const w0 = victim.inv.weapons[0] || victim.inv.weapons[1];
  if (w0) {
    items.push({ kind: 'weapon', itemId: w0.id, qty: 1, label: WEAPONS[w0.id].name });
    items.push({ kind: 'ammo', itemId: WEAPONS[w0.id].ammoType, qty: 30, label: AMMO_PACKS[WEAPONS[w0.id].ammoType].name });
  }
  if (victim.inv.helmLv > 0) items.push({ kind: 'helmet', itemId: `helm_${victim.inv.helmLv}`, level: victim.inv.helmLv, label: `Lv.${victim.inv.helmLv} Helmet` });
  if (victim.inv.vestLv > 0) items.push({ kind: 'vest', itemId: `vest_${victim.inv.vestLv}`, level: victim.inv.vestLv, label: `Lv.${victim.inv.vestLv} Vest` });
  if (victim.inv.meds.firstaid > 0) items.push({ kind: 'med', itemId: 'firstaid', qty: victim.inv.meds.firstaid, label: 'First Aid Kit' });
  else items.push({ kind: 'med', itemId: 'bandage', qty: 3, label: 'Bandage' });
  if (victim.inv.throwables.frag > 0) items.push({ kind: 'throwable', itemId: 'frag', qty: victim.inv.throwables.frag, label: 'Frag Grenade' });

  const spawned = [];
  for (let i = 0; i < items.length; i++) {
    const id = nextId('loot');
    const a = (i / Math.max(1, items.length)) * Math.PI * 2;
    const item = { id, x: bx + Math.cos(a) * 0.75, y: by, z: bz + Math.sin(a) * 0.75, fromCrate: true, ...items[i] };
    match.loot.set(id, item);
    spawned.push(item);
  }
  io.emit('crate_spawned', { x: bx, y: by, z: bz, owner: victim.name, loot: spawned });
}

function getAliveCount() {
  let c = 0;
  for (const p of match.players.values()) if (p.alive) c++;
  return c;
}

function killPlayer(victim, attacker, weaponName, isHeadshot = false, dist = 0) {
  if (!victim.alive) return;
  const aliveBefore = getAliveCount();
  victim.alive = false;
  victim.hp = 0;
  victim.placement = aliveBefore;
  victim.healing = null;
  victim.reloading = null;

  if (victim.vehicleId) {
    const v = match.vehicles.get(victim.vehicleId);
    if (v && v.driverId === victim.id) v.driverId = null;
    victim.vehicleId = null;
  }
  if (victim.isBot) nav.removeAgent(victim.id);

  if (attacker && attacker.id !== victim.id) {
    attacker.kills += 1;
    if (isHeadshot) attacker.headshots += 1;
  }

  dropDeathCrate(victim);

  const entry = {
    id: nextId('kf'),
    killer: attacker ? attacker.name : 'BLUE ZONE',
    killerId: attacker ? attacker.id : null,
    victim: victim.name,
    victimId: victim.id,
    weapon: weaponName,
    hs: isHeadshot,
    dist: Math.round(dist),
    aliveLeft: aliveBefore - 1
  };
  match.killFeed.unshift(entry);
  if (match.killFeed.length > 6) match.killFeed.pop();
  io.emit('kill', entry);

  // Send personal result to eliminated human
  if (!victim.isBot) {
    io.to(victim.id).emit('eliminated', {
      placement: victim.placement,
      total: match.totalParticipants,
      kills: victim.kills,
      dmgDealt: Math.round(victim.dmgDealt),
      headshots: victim.headshots,
      survivedSec: Math.round(victim.survivedSec),
      distTraveled: Math.round(victim.distTraveled),
      killer: entry.killer,
      weapon: weaponName
    });
  }

  // Check victory
  checkMatchWinner();
}

function checkMatchWinner() {
  if (match.phase !== 'ACTIVE' && match.phase !== 'PLANE') return;
  const alive = [];
  for (const p of match.players.values()) if (p.alive) alive.push(p);
  if (alive.length <= 1 && match.totalParticipants > 1) {
    match.phase = 'ENDED';
    match.endTimer = 25;
    const winner = alive[0] || null;
    match.winnerId = winner ? winner.id : null;
    match.winnerName = winner ? winner.name : 'Nobody';
    if (winner) winner.placement = 1;
    io.emit('match_end', {
      winnerId: match.winnerId,
      winnerName: match.winnerName,
      total: match.totalParticipants,
      stats: winner ? {
        kills: winner.kills,
        dmgDealt: Math.round(winner.dmgDealt),
        headshots: winner.headshots,
        survivedSec: Math.round(winner.survivedSec),
        distTraveled: Math.round(winner.distTraveled)
      } : null
    });
  }
}

function applyDamage(victim, amount, attacker, weaponName, isHeadshot = false, armorDmg = 0, dist = 0, srcPos = null) {
  if (!victim.alive || amount <= 0) return;
  // Armor durability wear
  if (isHeadshot && victim.inv.helmLv > 0) {
    victim.inv.helmHp = Math.max(0, victim.inv.helmHp - armorDmg);
    if (victim.inv.helmHp <= 0) victim.inv.helmLv = 0;
  } else if (!isHeadshot && victim.inv.vestLv > 0) {
    victim.inv.vestHp = Math.max(0, victim.inv.vestHp - armorDmg);
    if (victim.inv.vestHp <= 0) victim.inv.vestLv = 0;
  }

  const dealt = Math.min(victim.hp, amount);
  victim.hp -= amount;
  if (attacker && attacker.id !== victim.id) attacker.dmgDealt += dealt;

  const isKill = victim.hp <= 0;
  if (attacker && !attacker.isBot && attacker.id !== victim.id) {
    io.to(attacker.id).emit('hit_confirm', { hs: isHeadshot, kill: isKill, dmg: Math.round(dealt) });
  }
  if (!victim.isBot && srcPos) {
    io.to(victim.id).emit('damaged', { x: srcPos.x, y: srcPos.y, z: srcPos.z, dmg: Math.round(dealt), isZone: !attacker });
  }

  if (isKill) killPlayer(victim, attacker, weaponName, isHeadshot, dist);
}

function getBestScopeForWeapon(inv, weaponId) {
  const w = WEAPONS[weaponId];
  if (!w || w.slotType === 'pistol') return 'iron';
  let best = 'iron';
  for (const s of inv.scopes) {
    if (SCOPES[s] && SCOPES[s].rank > SCOPES[best].rank) best = s;
  }
  return best;
}

function pickupLootItem(p, loot) {
  if (!p.alive || !loot) return false;
  if (loot.kind === 'weapon') {
    const w = WEAPONS[loot.itemId];
    if (!w) return false;
    const slotObj = { id: w.id, mag: w.mag, scope: getBestScopeForWeapon(p.inv, w.id), auto: w.auto };
    if (w.slotType === 'pistol') {
      p.inv.weapons[2] = slotObj;
    } else {
      if (!p.inv.weapons[0]) {
        p.inv.weapons[0] = slotObj;
        p.inv.activeSlot = 0;
      } else if (!p.inv.weapons[1]) {
        p.inv.weapons[1] = slotObj;
        p.inv.activeSlot = 1;
      } else {
        const active = (p.inv.activeSlot === 0 || p.inv.activeSlot === 1) ? p.inv.activeSlot : 0;
        const old = p.inv.weapons[active];
        // Drop old weapon back onto ground
        if (old) {
          const dropId = nextId('loot');
          match.loot.set(dropId, { id: dropId, x: p.x + 0.5, y: p.y + 0.05, z: p.z, kind: 'weapon', itemId: old.id, qty: 1, label: WEAPONS[old.id].name });
        }
        p.inv.weapons[active] = slotObj;
        p.inv.activeSlot = active;
      }
    }
    p.reloading = null;
    p.inv.ammo[w.ammoType] = (p.inv.ammo[w.ammoType] || 0) + Math.round(w.mag * 1.0);
    return true;
  }
  if (loot.kind === 'ammo') {
    p.inv.ammo[loot.itemId] = Math.min(360, (p.inv.ammo[loot.itemId] || 0) + (loot.qty || 30));
    return true;
  }
  if (loot.kind === 'helmet') {
    if (loot.level >= p.inv.helmLv) {
      p.inv.helmLv = loot.level;
      p.inv.helmHp = HELM_MAX_HP[loot.level];
      return true;
    }
    return false;
  }
  if (loot.kind === 'vest') {
    if (loot.level >= p.inv.vestLv) {
      p.inv.vestLv = loot.level;
      p.inv.vestHp = VEST_MAX_HP[loot.level];
      return true;
    }
    return false;
  }
  if (loot.kind === 'bag') {
    if (loot.level > p.inv.bagLv) {
      p.inv.bagLv = loot.level;
      return true;
    }
    return false;
  }
  if (loot.kind === 'scope') {
    if (!p.inv.scopes.includes(loot.itemId)) p.inv.scopes.push(loot.itemId);
    // Auto-equip onto current primary if better
    const cur = p.inv.weapons[p.inv.activeSlot];
    if (cur && WEAPONS[cur.id].slotType === 'primary') {
      if (SCOPES[loot.itemId].rank > SCOPES[cur.scope || 'iron'].rank) cur.scope = loot.itemId;
    }
    return true;
  }
  if (loot.kind === 'med') {
    p.inv.meds[loot.itemId] = (p.inv.meds[loot.itemId] || 0) + (loot.qty || 1);
    return true;
  }
  if (loot.kind === 'throwable') {
    p.inv.throwables[loot.itemId] = (p.inv.throwables[loot.itemId] || 0) + (loot.qty || 1);
    return true;
  }
  return false;
}

function fireWeapon(shooter, origin, dir, isAds = false) {
  if (!shooter.alive || shooter.mode !== 'ground' || shooter.reloading) return;
  const slot = shooter.inv.weapons[shooter.inv.activeSlot];
  if (!slot) return;
  const w = WEAPONS[slot.id];
  if (!w) return;
  const now = match.elapsed;
  if (now - shooter.lastFireTime < w.rate * 0.92) return;
  if (slot.mag <= 0) {
    startReload(shooter);
    return;
  }

  shooter.healing = null;
  shooter.lastFireTime = now;
  slot.mag -= 1;

  const baseLen = Math.hypot(dir.x, dir.y, dir.z) || 1;
  const bx = dir.x / baseLen, by = dir.y / baseLen, bz = dir.z / baseLen;
  const spread = isAds ? w.spreadAds : w.spreadHip;

  for (let i = 0; i < w.pellets; i++) {
    const sx = bx + (Math.random() - 0.5) * 2 * spread;
    const sy = by + (Math.random() - 0.5) * 2 * spread;
    const sz = bz + (Math.random() - 0.5) * 2 * spread;
    const sl = Math.hypot(sx, sy, sz) || 1;
    match.projectiles.push({
      id: seq++,
      ownerId: shooter.id,
      ownerName: shooter.name,
      weaponId: w.id,
      weaponName: w.name,
      origin: { x: origin.x, y: origin.y, z: origin.z },
      pos: { x: origin.x, y: origin.y, z: origin.z },
      vel: { x: (sx / sl) * w.speed, y: (sy / sl) * w.speed, z: (sz / sl) * w.speed },
      drop: w.drop,
      baseDmg: w.dmg,
      hsMult: w.hsMult,
      range: w.range,
      life: w.range / w.speed + 0.35
    });
  }

  io.emit('shot', { ownerId: shooter.id, origin, dir: { x: bx, y: by, z: bz }, weaponId: w.id });
  if (slot.mag <= 0) startReload(shooter);
}

function startReload(p) {
  if (!p.alive || p.reloading) return;
  const slot = p.inv.weapons[p.inv.activeSlot];
  if (!slot) return;
  const w = WEAPONS[slot.id];
  if (!w || slot.mag >= w.mag) return;
  if ((p.inv.ammo[w.ammoType] || 0) <= 0) return;
  p.healing = null;
  p.reloading = { slot: p.inv.activeSlot, finishAt: match.elapsed + w.reload, duration: w.reload };
  if (!p.isBot) io.to(p.id).emit('reload_start', { duration: w.reload, weaponId: w.id });
}

function throwGrenadeItem(shooter, origin, vel, kind = 'frag') {
  if (!shooter.alive || shooter.mode !== 'ground') return;
  const cfg = THROWABLES[kind];
  if (!cfg) return;
  if ((shooter.inv.throwables[kind] || 0) <= 0) return;
  shooter.healing = null;
  shooter.inv.throwables[kind] -= 1;
  const id = nextId('g');
  physics.spawnGrenade(id, origin, vel, kind);
  match.grenades.push({ id, kind, ownerId: shooter.id, ownerName: shooter.name, fuse: cfg.fuse });
  io.emit('grenade_spawned', { id, kind, origin, vel });
}

function detonateExplosion(x, y, z, radius, maxDmg, attacker, weaponName, makeCrater = true) {
  let crater = null;
  if (makeCrater) {
    crater = { x, z, r: Math.min(5.8, radius * 0.52), depth: 1.5 };
    if (match.craters.length < 36) match.craters.push(crater);
  }
  for (const p of match.players.values()) {
    if (!p.alive || p.mode === 'plane') continue;
    const d = Math.hypot(p.x - x, p.y + 0.9 - y, p.z - z);
    if (d < radius) {
      const dmg = maxDmg * (1 - d / radius);
      applyDamage(p, dmg, attacker, weaponName, false, dmg * 0.3, d, { x, y, z });
    }
  }
  // Vehicle blast damage
  for (const v of match.vehicles.values()) {
    if (v.destroyed) continue;
    const d = Math.hypot(v.x - x, v.z - z);
    if (d < radius * 1.1) {
      damageVehicle(v, 360 * (1 - d / (radius * 1.1)), attacker);
    }
  }
  io.emit('explosion', { x, y, z, radius, crater });
}

function damageVehicle(v, amount, attacker) {
  if (v.destroyed) return;
  v.hp -= amount;
  if (v.hp <= 0) {
    v.hp = 0;
    v.destroyed = true;
    if (v.driverId) {
      const drv = match.players.get(v.driverId);
      if (drv) {
        drv.vehicleId = null;
        drv.mode = 'ground';
        applyDamage(drv, 95, attacker, 'VEHICLE BLAST', false, 0, 0, { x: v.x, y: v.y + 1, z: v.z });
      }
      v.driverId = null;
    }
    detonateExplosion(v.x, v.y + 1.0, v.z, 12, 130, attacker, 'VEHICLE BLAST', true);
  }
}

function spawnAirdrop() {
  const z = match.zone;
  const ang = Math.random() * Math.PI * 2;
  const rad = Math.random() * Math.max(8, z.tr * 0.65);
  const dx = Math.max(-WORLD_HALF * 0.7, Math.min(WORLD_HALF * 0.7, z.tx + Math.cos(ang) * rad));
  const dz = Math.max(-WORLD_HALF * 0.7, Math.min(WORLD_HALF * 0.7, z.tz + Math.sin(ang) * rad));
  const id = nextId('drop');
  match.airdropSpawned = true;
  match.airdrops.push({
    id, x: dx, y: 88, z: dz, targetY: sampleTerrainHeight(dx, dz, match.craters) + 0.6,
    landed: false, looted: false
  });
  match.airdropPlane = {
    sx: dx - 180, sz: dz - 40, ex: dx + 180, ez: dz + 40,
    x: dx - 180, z: dz - 40, y: 86, progress: 0, duration: 16, dropped: true,
    yaw: Math.atan2(-360, -80)
  };
  io.emit('airdrop_inbound', { id, x: dx, z: dz });
}

function spawnAirdropLoot(drop) {
  const items = [
    { kind: 'weapon', itemId: 'awm', qty: 1, label: 'AWM .300' },
    { kind: 'ammo', itemId: '300', qty: 20, label: '.300 Magnum' },
    { kind: 'scope', itemId: 'scope8x', qty: 1, label: '8X SCOPE' },
    { kind: 'helmet', itemId: 'helm_3', level: 3, label: 'Lv.3 Helmet' },
    { kind: 'vest', itemId: 'vest_3', level: 3, label: 'Lv.3 Vest' },
    { kind: 'med', itemId: 'medkit', qty: 1, label: 'Med Kit' },
    { kind: 'med', itemId: 'painkiller', qty: 2, label: 'Painkiller' }
  ];
  for (let i = 0; i < items.length; i++) {
    const a = (i / items.length) * Math.PI * 2;
    const id = nextId('loot');
    match.loot.set(id, {
      id, x: drop.x + Math.cos(a) * 1.4, y: drop.targetY - 0.5, z: drop.z + Math.sin(a) * 1.4,
      fromAirdrop: true, ...items[i]
    });
  }
}

// ===== Socket.IO Handlers =====
io.on('connection', socket => {
  socket.on('pingCheck', (_t, cb) => { if (typeof cb === 'function') cb(); });
  socket.emit('hello', {
    phase: match.phase,
    joltWasmReady: physics.ready,
    recastWasmReady: nav.ready,
    craters: match.craters,
    zone: match.zone,
    total: match.totalParticipants
  });

  socket.on('join', ({ name = 'Survivor' } = {}) => {
    // Fresh restart if joining into an empty or ended match
    const activeHumans = Array.from(match.players.values()).filter(p => !p.isBot && p.id !== socket.id);
    if (match.phase === 'ENDED' || (match.phase === 'ACTIVE' && activeHumans.length === 0)) {
      resetMatch(false);
    }

    const player = makePlayer(socket.id, name, false, 0, 72, 0);
    match.players.set(socket.id, player);

    if (match.phase === 'LOBBY') {
      resetMatch(true);
    } else if (match.phase === 'PLANE') {
      player.mode = 'plane';
      player.x = match.plane.x;
      player.y = match.plane.y;
      player.z = match.plane.z;
    } else {
      // Mid-match hot-drop parachute
      player.mode = 'chute';
      player.x = match.zone.tx + (Math.random() - 0.5) * 40;
      player.z = match.zone.tz + (Math.random() - 0.5) * 40;
      player.y = 66;
    }

    match.totalParticipants = Math.max(match.totalParticipants, match.players.size);

    socket.emit('joined', {
      id: socket.id,
      phase: match.phase,
      plane: match.plane,
      craters: match.craters,
      zone: match.zone,
      loot: Array.from(match.loot.values()),
      vehicles: Array.from(match.vehicles.values()),
      airdrops: match.airdrops,
      total: match.totalParticipants,
      inv: player.inv
    });
  });

  socket.on('restart_match', ({ name } = {}) => {
    const p = match.players.get(socket.id);
    if (p && name) p.name = String(name).slice(0, 14);
    resetMatch(true);
    for (const [id, pl] of match.players) {
      if (!pl.isBot) {
        io.to(id).emit('joined', {
          id, phase: match.phase, plane: match.plane,
          craters: match.craters, zone: match.zone,
          loot: Array.from(match.loot.values()),
          vehicles: Array.from(match.vehicles.values()),
          airdrops: match.airdrops,
          total: match.totalParticipants,
          inv: pl.inv
        });
      }
    }
  });

  socket.on('jump_plane', () => {
    const p = match.players.get(socket.id);
    if (p && p.alive) ejectFromPlane(p);
  });

  socket.on('move', (d) => {
    const p = match.players.get(socket.id);
    if (!p || !p.alive || !d) return;
    if (p.mode === 'plane') {
      p.yaw = Number(d.yaw) || 0;
      p.pitch = Number(d.pitch) || 0;
      return;
    }
    if (p.mode === 'vehicle' && p.vehicleId) {
      const v = match.vehicles.get(p.vehicleId);
      if (v && v.driverId === p.id && !v.destroyed) {
        const nx = Math.max(-WORLD_HALF + 5, Math.min(WORLD_HALF - 5, Number(d.x) || v.x));
        const nz = Math.max(-WORLD_HALF + 5, Math.min(WORLD_HALF - 5, Number(d.z) || v.z));
        const step = Math.hypot(nx - v.x, nz - v.z);
        p.distTraveled += step;
        v.x = nx; v.z = nz;
        v.y = sampleTerrainHeight(v.x, v.z, match.craters) + 0.45;
        v.yaw = Number(d.yaw) || v.yaw;
        v.speed = Number(d.speed) || 0;
        p.x = v.x; p.y = v.y; p.z = v.z; p.yaw = v.yaw;
        // Roadkill check
        if (Math.abs(v.speed) > 9) {
          for (const other of match.players.values()) {
            if (!other.alive || other.id === p.id || other.mode !== 'ground') continue;
            if (Math.hypot(other.x - v.x, other.z - v.z) < 2.2) {
              applyDamage(other, 105, p, v.kind.toUpperCase(), false, 0, 1, { x: v.x, y: v.y + 1, z: v.z });
            }
          }
        }
      }
      return;
    }

    const nx = Math.max(-WORLD_HALF + 4, Math.min(WORLD_HALF - 4, Number(d.x) || p.x));
    const nz = Math.max(-WORLD_HALF + 4, Math.min(WORLD_HALF - 4, Number(d.z) || p.z));
    const ny = Number(d.y);
    const step = Math.hypot(nx - p.x, nz - p.z);
    if (step > 0.01 && step < 4.5) p.distTraveled += step;

    // Cancel heal if moving briskly
    if (p.healing && step > 0.25) {
      p.healing = null;
      socket.emit('heal_cancel');
    }

    p.x = nx;
    p.z = nz;
    if (Number.isFinite(ny)) p.y = ny;
    p.yaw = Number(d.yaw) || 0;
    p.pitch = Number(d.pitch) || 0;
    if (d.stance === 'stand' || d.stance === 'crouch' || d.stance === 'prone') p.stance = d.stance;
    if (d.mode === 'ground' || d.mode === 'chute') {
      p.mode = d.mode;
      p.chuteOpen = Boolean(d.chuteOpen);
    }
    const groundY = sampleTerrainHeight(p.x, p.z, match.craters);
    if (p.mode === 'chute' && p.y <= groundY + 0.5) {
      p.mode = 'ground';
      p.chuteOpen = false;
      p.y = groundY;
    }
  });

  socket.on('switch_slot', ({ slot } = {}) => {
    const p = match.players.get(socket.id);
    if (!p || !p.alive) return;
    if (slot >= 0 && slot <= 2 && p.inv.weapons[slot]) {
      p.inv.activeSlot = slot;
      p.reloading = null;
    }
  });

  socket.on('set_scope', ({ scopeId } = {}) => {
    const p = match.players.get(socket.id);
    if (!p || !p.alive || !SCOPES[scopeId] || !p.inv.scopes.includes(scopeId)) return;
    const slot = p.inv.weapons[p.inv.activeSlot];
    if (slot && WEAPONS[slot.id].slotType === 'primary') slot.scope = scopeId;
  });

  socket.on('toggle_fire_mode', () => {
    const p = match.players.get(socket.id);
    if (!p || !p.alive) return;
    const slot = p.inv.weapons[p.inv.activeSlot];
    if (slot && WEAPONS[slot.id].auto) slot.auto = !slot.auto;
  });

  socket.on('fire', ({ origin, dir, isAds } = {}) => {
    const p = match.players.get(socket.id);
    if (!p || !p.alive || !origin || !dir) return;
    fireWeapon(p, origin, dir, Boolean(isAds));
  });

  socket.on('reload', () => {
    const p = match.players.get(socket.id);
    if (p) startReload(p);
  });

  socket.on('pickup_loot', ({ id } = {}) => {
    const p = match.players.get(socket.id);
    if (!p || !p.alive || p.mode !== 'ground') return;
    const loot = match.loot.get(id);
    if (!loot) return;
    if (Math.hypot(p.x - loot.x, p.z - loot.z) > 4.2) return;
    if (pickupLootItem(p, loot)) {
      match.loot.delete(id);
      io.emit('loot_removed', { id });
      socket.emit('inv_update', { inv: p.inv, picked: loot.label });
    }
  });

  socket.on('use_med', ({ itemId } = {}) => {
    const p = match.players.get(socket.id);
    const m = MEDS[itemId];
    if (!p || !p.alive || !m || p.mode !== 'ground') return;
    if ((p.inv.meds[itemId] || 0) <= 0) return;
    if (m.hp > 0 && p.hp >= m.cap) return;
    p.reloading = null;
    p.healing = { itemId, finishAt: match.elapsed + m.time, duration: m.time };
    socket.emit('heal_start', { itemId, duration: m.time });
  });

  socket.on('cancel_heal', () => {
    const p = match.players.get(socket.id);
    if (p && p.healing) {
      p.healing = null;
      socket.emit('heal_cancel');
    }
  });

  socket.on('throw_grenade', ({ origin, vel, kind = 'frag' } = {}) => {
    const p = match.players.get(socket.id);
    if (!p || !p.alive || !origin || !vel) return;
    throwGrenadeItem(p, origin, vel, kind);
  });

  socket.on('enter_vehicle', ({ id } = {}) => {
    const p = match.players.get(socket.id);
    const v = match.vehicles.get(id);
    if (!p || !p.alive || !v || v.destroyed || v.driverId || p.mode !== 'ground') return;
    if (Math.hypot(p.x - v.x, p.z - v.z) > 5.0) return;
    v.driverId = p.id;
    p.vehicleId = v.id;
    p.mode = 'vehicle';
    p.healing = null;
    socket.emit('vehicle_entered', { id: v.id, kind: v.kind });
  });

  socket.on('exit_vehicle', () => {
    const p = match.players.get(socket.id);
    if (!p || p.mode !== 'vehicle' || !p.vehicleId) return;
    const v = match.vehicles.get(p.vehicleId);
    if (v) {
      v.driverId = null;
      const ex = v.x - Math.cos(v.yaw) * 2.4;
      const ez = v.z + Math.sin(v.yaw) * 2.4;
      p.x = ex; p.z = ez;
      p.y = sampleTerrainHeight(ex, ez, match.craters);
      if (Math.abs(v.speed) > 12) applyDamage(p, Math.min(45, Math.abs(v.speed) * 1.4), null, 'FALL', false, 0, 0, null);
    }
    p.vehicleId = null;
    p.mode = 'ground';
    socket.emit('vehicle_exited', { x: p.x, y: p.y, z: p.z });
  });

  socket.on('disconnect', () => {
    const p = match.players.get(socket.id);
    if (p) {
      if (p.vehicleId) {
        const v = match.vehicles.get(p.vehicleId);
        if (v && v.driverId === p.id) v.driverId = null;
      }
      match.players.delete(socket.id);
    }
    const humansLeft = Array.from(match.players.values()).filter(pl => !pl.isBot).length;
    if (humansLeft === 0 && match.phase !== 'LOBBY') {
      resetMatch(false);
    }
  });
});

// ===== Bot Tactical AI =====
function updateBots(dt) {
  const z = match.zone;
  const now = match.elapsed;

  for (const bot of match.players.values()) {
    if (!bot.isBot || !bot.alive) continue;

    if (bot.mode === 'plane') {
      if (match.plane && match.plane.progress >= bot.jumpDelay) ejectFromPlane(bot);
      continue;
    }

    if (bot.mode === 'chute') {
      const dx = bot.ai.goalX - bot.x;
      const dz = bot.ai.goalZ - bot.z;
      const d = Math.hypot(dx, dz) || 1;
      bot.x += (dx / d) * Math.min(d, 13 * dt);
      bot.z += (dz / d) * Math.min(d, 13 * dt);
      bot.yaw = Math.atan2(-dx, -dz);
      const gy = sampleTerrainHeight(bot.x, bot.z, match.craters);
      bot.chuteOpen = (bot.y - gy) < 32;
      bot.y -= (bot.chuteOpen ? 8.5 : 17) * dt;
      if (bot.y <= gy + 0.15) {
        bot.y = gy;
        bot.mode = 'ground';
        bot.chuteOpen = false;
        nav.addAgent(bot.id, { x: bot.x, y: bot.y, z: bot.z });
      }
      continue;
    }

    // Reloading or healing
    if (bot.healing) continue;

    // Auto-loot nearby items if within 3m
    if (!bot.inv.weapons[0] || bot.inv.helmLv < 2 || bot.inv.vestLv < 2) {
      for (const [lid, loot] of match.loot) {
        if (Math.hypot(bot.x - loot.x, bot.z - loot.z) < 2.6) {
          if (pickupLootItem(bot, loot)) {
            match.loot.delete(lid);
            io.emit('loot_removed', { id: lid });
            break;
          }
        }
      }
    }

    // Switch to primary weapon when picked up
    if (bot.inv.weapons[0] && bot.inv.activeSlot !== 0) bot.inv.activeSlot = 0;

    // Heal if hurt & out of immediate danger
    if (bot.hp < 52 && !bot.healing) {
      const medId = bot.inv.meds.firstaid > 0 ? 'firstaid' : bot.inv.meds.bandage > 0 ? 'bandage' : null;
      if (medId && Math.random() < dt * 0.6) {
        const m = MEDS[medId];
        bot.stance = 'crouch';
        bot.healing = { itemId: medId, finishAt: now + m.time, duration: m.time };
        continue;
      }
    }

    // Distance to blue zone
    const distZone = Math.hypot(bot.x - z.tx, bot.z - z.tz);
    const outsideNext = distZone > z.tr * 0.85;

    // Scan for nearest visible enemy
    let target = null;
    let bestD = 95;
    for (const other of match.players.values()) {
      if (!other.alive || other.id === bot.id || other.mode !== 'ground') continue;
      const d = Math.hypot(other.x - bot.x, other.z - bot.z);
      if (d < bestD) {
        if (hasLineOfSight(bot.x, bot.y + 1.5, bot.z, other.x, other.y + 1.2, other.z, world.colliders, match.smokeClouds)) {
          bestD = d;
          target = other;
        }
      }
    }

    const npos = nav.getPosition(bot.id);
    if (npos) {
      bot.x = npos.x;
      bot.z = npos.z;
    }

    if (target) {
      const dx = target.x - bot.x;
      const dz = target.z - bot.z;
      const dy = (target.y + 1.2) - (bot.y + 1.45);
      bot.yaw = Math.atan2(-dx, -dz);
      bot.stance = bestD > 35 && bot.hp < 75 ? 'crouch' : 'stand';

      // Strafe while shooting
      bot.ai.strafeTimer -= dt;
      if (bot.ai.strafeTimer <= 0) {
        bot.ai.strafeDir = Math.random() < 0.5 ? -1 : 1;
        bot.ai.strafeTimer = 1.2 + Math.random() * 1.4;
      }
      const strafeX = bot.x + Math.cos(bot.yaw) * bot.ai.strafeDir * 4.5;
      const strafeZ = bot.z - Math.sin(bot.yaw) * bot.ai.strafeDir * 4.5;
      if (outsideNext) {
        nav.setTarget(bot.id, { x: z.tx, y: sampleTerrainHeight(z.tx, z.tz, match.craters), z: z.tz });
      } else if (bestD > 26) {
        nav.setTarget(bot.id, { x: (bot.x + target.x) * 0.5, y: target.y, z: (bot.z + target.z) * 0.5 });
      } else {
        nav.setTarget(bot.id, { x: strafeX, y: bot.y, z: strafeZ });
      }

      // Throw frag occasionally
      bot.ai.grenadeCd -= dt;
      if (bot.ai.grenadeCd <= 0 && bestD > 14 && bestD < 28 && bot.inv.throwables.frag > 0 && Math.random() < 0.06) {
        bot.ai.grenadeCd = 55;
        const dist = Math.hypot(dx, dz) || 1;
        throwGrenadeItem(
          bot,
          { x: bot.x, y: bot.y + 1.5, z: bot.z },
          { x: (dx / dist) * 16, y: 7.5, z: (dz / dist) * 16 },
          'frag'
        );
      }

      // Fire burst
      if (now >= bot.ai.nextShot) {
        const w = WEAPONS[bot.inv.weapons[bot.inv.activeSlot]?.id || 'p92'];
        const jitter = (1 - bot.ai.skill) * 0.14 + (bestD / 140) * 0.04;
        const len = Math.hypot(dx, dy, dz) || 1;
        fireWeapon(
          bot,
          { x: bot.x, y: bot.y + 1.48, z: bot.z },
          {
            x: dx / len + (Math.random() - 0.5) * jitter,
            y: dy / len + (Math.random() - 0.5) * jitter * 0.6,
            z: dz / len + (Math.random() - 0.5) * jitter
          },
          bestD > 18
        );
        bot.ai.nextShot = now + w.rate * (1.7 + (1 - bot.ai.skill) * 2.4);
      }
    } else {
      bot.stance = 'stand';
      if (now >= bot.ai.nextDecision) {
        bot.ai.nextDecision = now + 2.4 + Math.random() * 2.8;
        if (outsideNext) {
          const ang = Math.random() * Math.PI * 2;
          const r = Math.random() * Math.max(4, z.tr * 0.6);
          bot.ai.goalX = z.tx + Math.cos(ang) * r;
          bot.ai.goalZ = z.tz + Math.sin(ang) * r;
        } else {
          // Seek nearby loot or patrol
          let goalLoot = null;
          let ld = 24;
          if (!bot.inv.weapons[0]) {
            for (const loot of match.loot.values()) {
              if (loot.kind !== 'weapon') continue;
              const d = Math.hypot(loot.x - bot.x, loot.z - bot.z);
              if (d < ld) { ld = d; goalLoot = loot; }
            }
          }
          if (goalLoot) {
            bot.ai.goalX = goalLoot.x;
            bot.ai.goalZ = goalLoot.z;
          } else {
            const ang = Math.random() * Math.PI * 2;
            const r = Math.random() * Math.max(6, z.tr * 0.78);
            bot.ai.goalX = z.tx + Math.cos(ang) * r;
            bot.ai.goalZ = z.tz + Math.sin(ang) * r;
          }
        }
        const gy = sampleTerrainHeight(bot.ai.goalX, bot.ai.goalZ, match.craters);
        nav.setTarget(bot.id, { x: bot.ai.goalX, y: gy, z: bot.ai.goalZ });
      }
      if (npos) {
        const vx = bot.ai.goalX - bot.x;
        const vz = bot.ai.goalZ - bot.z;
        if (Math.hypot(vx, vz) > 0.8) bot.yaw = Math.atan2(-vx, -vz);
      }
    }

    // Clamp bot outside solid walls/rocks
    const res = resolvePlayerCollisions(bot.x, bot.y, bot.z, 0.42, 1.7, world.colliders);
    bot.x = res.x;
    bot.z = res.z;
    bot.y = sampleTerrainHeight(bot.x, bot.z, match.craters);
  }
}

// ===== Main Server Tick =====
function tick(dt) {
  if (match.phase === 'LOBBY') return;

  match.elapsed += dt;

  // 1. Plane flight
  if (match.phase === 'PLANE' && match.plane) {
    match.plane.progress += dt / match.plane.duration;
    const t = Math.min(1, match.plane.progress);
    match.plane.x = match.plane.sx + (match.plane.ex - match.plane.sx) * t;
    match.plane.z = match.plane.sz + (match.plane.ez - match.plane.sz) * t;
    for (const p of match.players.values()) {
      if (p.mode === 'plane') {
        p.x = match.plane.x;
        p.y = match.plane.y;
        p.z = match.plane.z;
      }
    }
    if (match.plane.progress >= 1) {
      for (const p of match.players.values()) if (p.mode === 'plane') ejectFromPlane(p);
      match.phase = 'ACTIVE';
      match.plane = null;
      io.emit('phase_change', { phase: 'ACTIVE' });
    }
  }

  // 2. Match ended timer (keeps summary screen until clicked, or auto-resets if idle)
  if (match.phase === 'ENDED') {
    match.endTimer -= dt;
    return;
  }

  // 3. Blue Zone shrinking
  const z = match.zone;
  if (match.phase === 'ACTIVE') {
    if (!z.shrinking) {
      z.wait -= dt;
      if (z.wait <= 0) {
        z.shrinking = true;
        z.startX = z.x; z.startZ = z.z; z.startR = z.r;
        io.emit('zone_alarm', { phase: z.phase });
      }
    } else if (z.r > z.tr) {
      const distR = z.startR - z.tr || 1;
      const step = Math.min(z.r - z.tr, z.speed * dt);
      z.r -= step;
      const frac = 1 - Math.max(0, (z.r - z.tr) / distR);
      z.x = z.startX + (z.tx - z.startX) * frac;
      z.z = z.startZ + (z.tz - z.startZ) * frac;
    } else {
      z.shrinking = false;
      z.phase += 1;
      const cfg = ZONE_PHASES[Math.min(ZONE_PHASES.length - 1, z.phase - 1)];
      z.wait = cfg.wait;
      z.speed = cfg.speed;
      z.dps = cfg.dps;
      const ang = Math.random() * Math.PI * 2;
      const maxShift = Math.max(0, (z.r - cfg.targetR) * 0.55);
      const shift = Math.random() * maxShift;
      z.tx = Math.max(-WORLD_HALF * 0.6, Math.min(WORLD_HALF * 0.6, z.x + Math.cos(ang) * shift));
      z.tz = Math.max(-WORLD_HALF * 0.6, Math.min(WORLD_HALF * 0.6, z.z + Math.sin(ang) * shift));
      z.tr = cfg.targetR;
    }

    // Blue zone damage & boost regen / reload / heal completion
    for (const p of match.players.values()) {
      if (!p.alive) continue;
      p.survivedSec += dt;

      if (p.reloading && match.elapsed >= p.reloading.finishAt) {
        const slot = p.inv.weapons[p.reloading.slot];
        if (slot) {
          const w = WEAPONS[slot.id];
          const need = w.mag - slot.mag;
          const avail = p.inv.ammo[w.ammoType] || 0;
          const take = Math.min(need, avail);
          slot.mag += take;
          p.inv.ammo[w.ammoType] = avail - take;
        }
        p.reloading = null;
        if (!p.isBot) io.to(p.id).emit('inv_update', { inv: p.inv });
      }

      if (p.healing && match.elapsed >= p.healing.finishAt) {
        const m = MEDS[p.healing.itemId];
        if (m && (p.inv.meds[m.id] || 0) > 0) {
          p.inv.meds[m.id] -= 1;
          if (m.hp > 0) p.hp = Math.min(Math.max(p.hp, m.cap), p.hp + m.hp);
          if (m.boost > 0) p.boost = Math.min(100, p.boost + m.boost);
        }
        p.healing = null;
        if (!p.isBot) io.to(p.id).emit('inv_update', { inv: p.inv, healed: m?.name });
      }

      // Boost regen & decay
      if (p.boost > 0) {
        p.boost = Math.max(0, p.boost - dt * 1.15);
        const regen = p.boost > 60 ? 3.2 : 1.4;
        if (p.hp < 100) p.hp = Math.min(100, p.hp + regen * dt);
      }

      // Zone DPS
      if (p.mode !== 'plane' && Math.hypot(p.x - z.x, p.z - z.z) > z.r) {
        applyDamage(p, z.dps * dt, null, 'BLUE ZONE', false, 0, 0, { x: z.x, y: p.y, z: z.z });
      }
    }

    // 4. Airdrop event
    match.airdropTimer -= dt;
    if (!match.airdropSpawned && match.airdropTimer <= 0) spawnAirdrop();
    if (match.airdropPlane) {
      match.airdropPlane.progress += dt / match.airdropPlane.duration;
      const t = Math.min(1, match.airdropPlane.progress);
      match.airdropPlane.x = match.airdropPlane.sx + (match.airdropPlane.ex - match.airdropPlane.sx) * t;
      match.airdropPlane.z = match.airdropPlane.sz + (match.airdropPlane.ez - match.airdropPlane.sz) * t;
      if (match.airdropPlane.progress >= 1) match.airdropPlane = null;
    }
    for (const drop of match.airdrops) {
      if (!drop.landed) {
        drop.y = Math.max(drop.targetY, drop.y - 9.0 * dt);
        if (drop.y <= drop.targetY) {
          drop.landed = true;
          spawnAirdropLoot(drop);
          io.emit('airdrop_landed', { id: drop.id, x: drop.x, y: drop.y, z: drop.z });
        }
      }
    }

    // 5. Red Zone artillery
    match.redZoneTimer -= dt;
    if (!match.redZone && match.redZoneTimer <= 0 && z.phase <= 3) {
      const ang = Math.random() * Math.PI * 2;
      const rad = Math.random() * Math.max(10, z.r * 0.5);
      match.redZone = {
        x: z.x + Math.cos(ang) * rad,
        z: z.z + Math.sin(ang) * rad,
        r: 22,
        warn: 6.5,
        duration: 8,
        nextShell: 1.6
      };
      match.redZoneTimer = 135 + Math.random() * 35;
      io.emit('red_zone', { x: match.redZone.x, z: match.redZone.z, r: match.redZone.r, active: true });
    }
    if (match.redZone) {
      const rz = match.redZone;
      if (rz.warn > 0) {
        rz.warn -= dt;
      } else {
        rz.duration -= dt;
        rz.nextShell -= dt;
        if (rz.nextShell <= 0) {
          rz.nextShell = 1.8 + Math.random() * 0.8;
          const a = Math.random() * Math.PI * 2;
          const d = Math.random() * rz.r;
          const sx = rz.x + Math.cos(a) * d;
          const sz = rz.z + Math.sin(a) * d;
          const sy = sampleTerrainHeight(sx, sz, match.craters);
          detonateExplosion(sx, sy, sz, 11, 105, null, 'RED ZONE', false);
        }
        if (rz.duration <= 0) {
          match.redZone = null;
          io.emit('red_zone', { active: false });
        }
      }
    }
  }

  // 6. Step JoltPhysics.js world & grenades
  const bounces = physics.step(dt, match.craters);
  for (const b of bounces) io.emit('grenade_bounce', b);

  for (let i = match.grenades.length - 1; i >= 0; i--) {
    const gr = match.grenades[i];
    gr.fuse -= dt;
    const body = physics.grenadeBodies.get(gr.id);
    if (!body) { match.grenades.splice(i, 1); continue; }
    if (gr.fuse <= 0) {
      const { x, y, z: gz } = body.pos;
      const attacker = match.players.get(gr.ownerId) || null;
      if (gr.kind === 'frag') {
        detonateExplosion(x, y, gz, THROWABLES.frag.radius, THROWABLES.frag.dmg, attacker, 'FRAG', true);
      } else if (gr.kind === 'smoke') {
        const sc = { id: nextId('smk'), x, y: y + 1.0, z: gz, r: THROWABLES.smoke.radius, life: THROWABLES.smoke.duration };
        match.smokeClouds.push(sc);
        io.emit('smoke_deployed', sc);
      } else if (gr.kind === 'flash') {
        io.emit('flash_detonate', { x, y, z: gz, radius: THROWABLES.flash.radius });
      }
      physics.removeGrenade(gr.id);
      match.grenades.splice(i, 1);
    }
  }

  // Decay smoke clouds
  for (let i = match.smokeClouds.length - 1; i >= 0; i--) {
    match.smokeClouds[i].life -= dt;
    if (match.smokeClouds[i].life <= 0) match.smokeClouds.splice(i, 1);
  }

  // 7. Step ballistic projectiles (swept segment vs colliders, terrain & players)
  for (let i = match.projectiles.length - 1; i >= 0; i--) {
    const pr = match.projectiles[i];
    pr.life -= dt;
    const prev = { x: pr.pos.x, y: pr.pos.y, z: pr.pos.z };
    pr.vel.y -= pr.drop * dt;
    pr.pos.x += pr.vel.x * dt;
    pr.pos.y += pr.vel.y * dt;
    pr.pos.z += pr.vel.z * dt;

    let dead = pr.life <= 0;
    const terY = sampleTerrainHeight(pr.pos.x, pr.pos.z, match.craters);
    if (!dead && pr.pos.y <= terY) {
      io.emit('bullet_impact', { x: pr.pos.x, y: terY, z: pr.pos.z, kind: 'dirt' });
      dead = true;
    }

    // World wall/rock/tree hit
    if (!dead) {
      const hitW = segmentHitColliders(prev, pr.pos, world.colliders);
      if (hitW) {
        io.emit('bullet_impact', { x: hitW.x, y: hitW.y, z: hitW.z, kind: hitW.box.kind === 'container' ? 'metal' : 'wall' });
        dead = true;
      }
    }

    // Player hit check
    if (!dead) {
      for (const p of match.players.values()) {
        if (!p.alive || p.id === pr.ownerId || p.mode === 'plane') continue;
        const pHeight = p.stance === 'prone' ? 0.58 : p.stance === 'crouch' ? 1.24 : 1.85;
        const hsLine = p.stance === 'prone' ? 0.42 : p.stance === 'crouch' ? 0.92 : 1.38;
        const dXZ = Math.hypot(p.x - pr.pos.x, p.z - pr.pos.z);
        if (dXZ < 0.62 && pr.pos.y >= p.y - 0.1 && pr.pos.y <= p.y + pHeight) {
          const isHs = pr.pos.y >= p.y + hsLine;
          const dist = Math.hypot(pr.pos.x - pr.origin.x, pr.pos.y - pr.origin.y, pr.pos.z - pr.origin.z);
          const { dmg, armorDmg } = computeDamage(pr.baseDmg, isHs, p.inv.helmLv, p.inv.vestLv, pr.hsMult, dist, pr.range);
          const attacker = match.players.get(pr.ownerId) || null;
          applyDamage(p, dmg, attacker, pr.weaponName, isHs, armorDmg, dist, pr.origin);
          io.emit('bullet_impact', { x: pr.pos.x, y: pr.pos.y, z: pr.pos.z, kind: 'blood' });
          dead = true;
          break;
        }
      }
    }

    if (dead) match.projectiles.splice(i, 1);
  }

  // 8. Step Recast Navigation + Bot AI
  nav.update(dt);
  updateBots(dt);

  // 9. Broadcast compact authoritative snapshot
  const alivePlayers = [];
  for (const p of match.players.values()) {
    if (!p.alive) continue;
    alivePlayers.push({
      id: p.id, name: p.name, isBot: p.isBot,
      x: Math.round(p.x * 100) / 100,
      y: Math.round(p.y * 100) / 100,
      z: Math.round(p.z * 100) / 100,
      yaw: Math.round(p.yaw * 100) / 100,
      pitch: Math.round(p.pitch * 100) / 100,
      stance: p.stance,
      mode: p.mode,
      chuteOpen: p.chuteOpen,
      vehicleId: p.vehicleId,
      hp: Math.round(p.hp),
      boost: Math.round(p.boost),
      kills: p.kills,
      helmLv: p.inv.helmLv,
      vestLv: p.inv.vestLv,
      bagLv: p.inv.bagLv,
      weapon: p.inv.weapons[p.inv.activeSlot]?.id || 'p92',
      healing: Boolean(p.healing)
    });
  }

  io.emit('snapshot', {
    phase: match.phase,
    total: match.totalParticipants,
    aliveCount: alivePlayers.length,
    zone: match.zone,
    plane: match.plane,
    airdropPlane: match.airdropPlane,
    airdrops: match.airdrops,
    redZone: match.redZone,
    players: alivePlayers,
    vehicles: Array.from(match.vehicles.values()).map(v => ({
      id: v.id, kind: v.kind,
      x: Math.round(v.x * 100) / 100,
      y: Math.round(v.y * 100) / 100,
      z: Math.round(v.z * 100) / 100,
      yaw: Math.round(v.yaw * 100) / 100,
      speed: Math.round(v.speed * 10) / 10,
      hp: Math.round(v.hp),
      maxHp: v.maxHp,
      driverId: v.driverId,
      destroyed: v.destroyed
    })),
    grenades: match.grenades.map(g => {
      const b = physics.grenadeBodies.get(g.id);
      return { id: g.id, kind: g.kind, pos: b ? b.pos : { x: 0, y: 0, z: 0 } };
    })
  });
}

app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    phase: match.phase,
    players: match.players.size,
    alive: getAliveCount(),
    loot: match.loot.size,
    vehicles: match.vehicles.size,
    joltWasmReady: physics.ready,
    recastWasmReady: nav.ready,
    craters: match.craters.length
  });
});

(async () => {
  await physics.init(match.craters, world.colliders);
  await nav.init(match.craters);
  resetMatch(false);
  setInterval(() => tick(1 / TICK_RATE), 1000 / TICK_RATE);
  httpServer.listen(PORT, () => {
    console.log(`[ERANGEL-3D] Authoritative BR Server listening on http://localhost:${PORT}`);
  });
})();