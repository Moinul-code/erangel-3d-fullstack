import * as THREE from 'three';
import { io } from 'socket.io-client';
import {
  WORLD_SIZE, WATER_LEVEL, sampleTerrainHeight, sampleTerrainNormal, getRoadFactor
} from '../../shared/terrain.js';
import { generateWorld, resolvePlayerCollisions, raycastColliders } from '../../shared/world.js';
import { WEAPONS, SCOPES, MEDS } from '../../shared/weapons.js';
import { AudioEngine } from './audio.js';
import { VFXManager } from './vfx.js';
import { UIController } from './ui.js';
import {
  buildEnvironmentMeshes, createSoldierRig, createWeaponMesh,
  preloadGLBAssets, getLoadedGLB, updateFoliageWind,
  createVehicleMesh, createPlaneMesh, createAirdropCrateMesh,
  createLootMesh, createDeathCrateMesh
} from './models.js';

const socket = io();
const audio = new AudioEngine();
const ui = new UIController();
const world = generateWorld(1337);
ui.bakeBaseMap(world);

// ===== THREE.JS SCENE & ATMOSPHERE =====
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9dc2dc);
scene.fog = new THREE.FogExp2(0xb2cddb, 0.0046);

const camera = new THREE.PerspectiveCamera(74, window.innerWidth / window.innerHeight, 0.1, 520);
scene.add(camera);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.06;
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.appendChild(renderer.domElement);

// Procedural PBR CanvasTexture helpers
function makeNoiseTex(baseHex, speck1, speck2, size = 128, repeat = 12) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.fillStyle = baseHex;
  g.fillRect(0, 0, size, size);
  for (let i = 0; i < size * 18; i++) {
    g.fillStyle = Math.random() < 0.5 ? speck1 : speck2;
    g.globalAlpha = 0.08 + Math.random() * 0.14;
    g.fillRect(Math.random() * size, Math.random() * size, 2 + Math.random() * 4, 2 + Math.random() * 4);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  return tex;
}

function makeBrickTex() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#8b634b';
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = 'rgba(255,245,230,0.16)';
  for (let y = 0; y < 128; y += 16) {
    g.fillRect(0, y, 128, 2);
    const off = (y / 16) % 2 === 0 ? 0 : 16;
    for (let x = off; x < 128; x += 32) g.fillRect(x, y, 2, 16);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 1);
  return tex;
}

// Procedural Atmospheric Sky Dome (Rayleigh/Mie scattering + solar disc)
const SUN_DIR = new THREE.Vector3(85, 135, 65).normalize();
const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  depthWrite: false,
  fog: false,
  uniforms: {
    uSunDir: { value: SUN_DIR },
    uZenithColor: { value: new THREE.Color(0x1f528d) },
    uHorizonColor: { value: new THREE.Color(0xb2cddb) },
    uGroundColor: { value: new THREE.Color(0x7c7e6f) },
    uSunColor: { value: new THREE.Color(0xfff4d6) }
  },
  vertexShader: `
    varying vec3 vWorldDir;
    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorldDir = normalize(position);
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: `
    uniform vec3 uSunDir;
    uniform vec3 uZenithColor;
    uniform vec3 uHorizonColor;
    uniform vec3 uGroundColor;
    uniform vec3 uSunColor;
    varying vec3 vWorldDir;
    void main() {
      vec3 dir = normalize(vWorldDir);
      float h = clamp(dir.y, -1.0, 1.0);
      float upMix = pow(max(h, 0.0), 0.58);
      vec3 sky = mix(uHorizonColor, uZenithColor, upMix);
      if (h < 0.0) {
        sky = mix(uHorizonColor, uGroundColor, clamp(-h * 3.0, 0.0, 1.0));
      }
      float sunAmt = max(dot(dir, uSunDir), 0.0);
      float mieHalo = pow(sunAmt, 12.0) * 0.28 + pow(sunAmt, 128.0) * 0.45;
      float sunDisc = smoothstep(0.9985, 0.9996, sunAmt) * 2.2;
      sky += uSunColor * (mieHalo + sunDisc);
      gl_FragColor = vec4(sky, 1.0);
    }
  `
});
scene.add(new THREE.Mesh(new THREE.SphereGeometry(340, 28, 18), skyMat));

// Procedural PMREM environment map for crisp metallic speculars on rifles, scopes & vehicles
{
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.add(new THREE.Mesh(
    new THREE.SphereGeometry(10, 16, 10),
    new THREE.MeshBasicMaterial({ color: 0x99bcd4, side: THREE.BackSide })
  ));
  const groundBounce = new THREE.Mesh(
    new THREE.PlaneGeometry(24, 24),
    new THREE.MeshBasicMaterial({ color: 0x565c42, side: THREE.DoubleSide })
  );
  groundBounce.rotation.x = -Math.PI * 0.5;
  groundBounce.position.y = -2;
  envScene.add(groundBounce);
  const envRT = pmrem.fromScene(envScene, 0.04);
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.48;
  pmrem.dispose();
}

// Lights
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

scene.add(new THREE.HemisphereLight(0xdff0ff, 0x515b38, 0.88));
const sun = new THREE.DirectionalLight(0xfff1d0, 1.25);
sun.position.set(85, 135, 65);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.bias = -0.0005;
sun.shadow.normalBias = 0.035;
const SHADOW_HALF = 85;
const SHADOW_RES = 1024;
sun.shadow.camera.near = 10;
sun.shadow.camera.far = 260;
sun.shadow.camera.left = -SHADOW_HALF;
sun.shadow.camera.right = SHADOW_HALF;
sun.shadow.camera.top = SHADOW_HALF;
sun.shadow.camera.bottom = -SHADOW_HALF;
scene.add(sun);
scene.add(sun.target);

// Pre-allocated scratch objects (zero GC pressure in loop)
const _scratchColor = new THREE.Color();
const _roadScratch = new THREE.Color();
let _lastShadowX = 1e9, _lastShadowZ = 1e9;
const _shadowOffset = SUN_DIR.clone().multiplyScalar(110);
function updateSunShadowSnap(focusX, focusZ) {
  if (Math.abs(focusX - _lastShadowX) < 0.75 && Math.abs(focusZ - _lastShadowZ) < 0.75) return;
  const texelWorld = (SHADOW_HALF * 2) / SHADOW_RES;
  const sx = Math.floor(focusX / texelWorld) * texelWorld;
  const sz = Math.floor(focusZ / texelWorld) * texelWorld;
  _lastShadowX = sx; _lastShadowZ = sz;
  sun.target.position.set(sx, 0, sz);
  sun.position.set(sx + _shadowOffset.x, _shadowOffset.y, sz + _shadowOffset.z);
  sun.target.updateMatrixWorld();
}

// ===== VERTEX-COLORED ERANGEL TERRAIN =====

const craters = [];
const terGeo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, 96, 96);
terGeo.rotateX(-Math.PI / 2);
const terDetailTex = makeNoiseTex('#e8e8e4', '#c9cbbd', '#ffffff', 128, 28);
const terMat = new THREE.MeshStandardMaterial({
  vertexColors: true,
  map: terDetailTex,
  roughness: 0.94,
  metalness: 0.02
});
const terrain = new THREE.Mesh(terGeo, terMat);
terrain.receiveShadow = true;
scene.add(terrain);

const BIOME_WET_SAND = new THREE.Color(0x7a7158);
const BIOME_DRY_SAND = new THREE.Color(0xc4b383);
const BIOME_GRASS_DARK = new THREE.Color(0x4b6330);
const BIOME_GRASS_WARM = new THREE.Color(0x6e7d40);
const BIOME_ROAD = new THREE.Color(0x887d68);
const BIOME_ROAD_RUT = new THREE.Color(0x6b6456);
const BIOME_CLIFF = new THREE.Color(0x696d65);
const BIOME_SCORCH = new THREE.Color(0x2d2926);

function rebuildTerrain() {
  const pa = terGeo.attributes.position;
  const colors = new Float32Array(pa.count * 3);
  const c = _scratchColor;

  for (let i = 0; i < pa.count; i++) {
    const x = pa.getX(i);
    const z = pa.getZ(i);
    const y = sampleTerrainHeight(x, z, craters);
    pa.setY(i, y);

    const nrm = sampleTerrainNormal(x, z, craters);
    const slope = 1.0 - Math.max(0, nrm.y); // 0 flat, >0.22 steep cliff
    const road = getRoadFactor(x, z);

    // Base meadow / coastal biomes
    if (y < WATER_LEVEL - 0.15) {
      c.copy(BIOME_WET_SAND);
    } else if (y < WATER_LEVEL + 0.95) {
      const t = Math.max(0, Math.min(1, (y - (WATER_LEVEL - 0.15)) / 1.1));
      c.copy(BIOME_WET_SAND).lerp(BIOME_DRY_SAND, t);
    } else {
      const n = Math.sin(x * 0.068) * Math.cos(z * 0.072) * 0.5 + 0.5;
      c.copy(BIOME_GRASS_DARK).lerp(BIOME_GRASS_WARM, n);
      // Blend rocky cliff on steep slopes or high ridges
      const rockT = Math.max(
        Math.min(1, Math.max(0, (slope - 0.14) / 0.22)),
        Math.min(1, Math.max(0, (y - 8.2) / 4.2))
      );
      if (rockT > 0) c.lerp(BIOME_CLIFF, rockT);
    }

    // Worn dirt roads
    if (road > 0.08 && y > WATER_LEVEL + 0.35) {
      _roadScratch.copy(BIOME_ROAD).lerp(BIOME_ROAD_RUT, road * 0.45);
      c.lerp(_roadScratch, Math.min(1, road * 1.15));
    }

    // Scorched blast craters
    for (let k = 0; k < craters.length; k++) {
      const cr = craters[k];
      const d = Math.hypot(x - cr.x, z - cr.z);
      if (d < cr.r * 1.15) {
        const scorchT = Math.pow(Math.max(0, 1 - d / (cr.r * 1.15)), 1.4);
        c.lerp(BIOME_SCORCH, scorchT * 0.85);
      }
    }

    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  terGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  pa.needsUpdate = true;
  terGeo.computeVertexNormals();
}
rebuildTerrain();

function applyCraterToTerrain(cr) {
  const pa = terGeo.attributes.position;
  const ca = terGeo.attributes.color;
  if (!ca) { rebuildTerrain(); return; }
  const rPad = cr.r * 1.25;
  let dirty = false;
  for (let i = 0; i < pa.count; i++) {
    const x = pa.getX(i);
    if (Math.abs(x - cr.x) > rPad) continue;
    const z = pa.getZ(i);
    if (Math.abs(z - cr.z) > rPad) continue;
    const d = Math.hypot(x - cr.x, z - cr.z);
    if (d < rPad) {
      pa.setY(i, sampleTerrainHeight(x, z, craters));
      const scorchT = Math.pow(Math.max(0, 1 - d / rPad), 1.4) * 0.85;
      _scratchColor.fromBufferAttribute(ca, i).lerp(BIOME_SCORCH, scorchT);
      ca.setXYZ(i, _scratchColor.r, _scratchColor.g, _scratchColor.b);
      dirty = true;
    }
  }
  if (dirty) {
    pa.needsUpdate = true;
    ca.needsUpdate = true;
    terGeo.computeVertexNormals();
  }
}

// Ocean water plane
const waterMesh = new THREE.Mesh(
  new THREE.PlaneGeometry(WORLD_SIZE * 2.2, WORLD_SIZE * 2.2),
  new THREE.MeshStandardMaterial({ color: 0x265c7d, transparent: true, opacity: 0.78, roughness: 0.28, metalness: 0.12 })
);
waterMesh.rotation.x = -Math.PI * 0.5;
waterMesh.position.y = WATER_LEVEL;
scene.add(waterMesh);

// Drifting sky clouds
const cloudGroup = new THREE.Group();
const cloudMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc, transparent: true, opacity: 0.62 });
for (let i = 0; i < 16; i++) {
  const cg = new THREE.Group();
  for (let j = 0; j < 3; j++) {
    const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(7 + Math.random() * 5, 0), cloudMat);
    puff.scale.set(1.8, 0.45, 1.2);
    puff.position.set((j - 1) * 9, Math.random() * 2, (Math.random() - 0.5) * 4);
    cg.add(puff);
  }
  cg.position.set((Math.random() - 0.5) * 380, 96 + Math.random() * 14, (Math.random() - 0.5) * 380);
  cloudGroup.add(cg);
}
scene.add(cloudGroup);

// Build Erangel structures, trees, rocks, containers
const envGroupRef = buildEnvironmentMeshes(scene, world);
preloadGLBAssets((loaded) => {
  if (loaded.includes('map')) {
    const mg = getLoadedGLB('map');
    if (mg) envGroupRef.add(mg.clone(true));
  }
  if (loaded.includes('terrain')) {
    const tg = getLoadedGLB('terrain');
    if (tg) {
      terrain.visible = false;
      scene.add(tg.clone(true));
    }
  }
});

// Blue Zone electric wall cylinder
const blueZoneWall = new THREE.Mesh(
  new THREE.CylinderGeometry(1, 1, 95, 64, 1, true),
  new THREE.MeshBasicMaterial({ color: 0x1e8cff, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false })
);
blueZoneWall.position.y = 42;
scene.add(blueZoneWall);

// Red Zone warning ring
const redZoneRing = new THREE.Mesh(
  new THREE.CylinderGeometry(1, 1, 24, 36, 1, true),
  new THREE.MeshBasicMaterial({ color: 0xe53935, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false })
);
redZoneRing.visible = false;
scene.add(redZoneRing);

// VFX Manager (with real EffekseerForWebGL hook)
const vfx = new VFXManager(renderer, scene);

// Dynamic entity pools
const remoteRigs = new Map();
const lootMeshes = new Map();
const vehicleMeshes = new Map();
const grenadeMeshes = new Map();
const airdropMeshes = new Map();
const deathCrates = [];
const c130Mesh = createPlaneMesh(false);
c130Mesh.visible = false;
scene.add(c130Mesh);
const dropPlaneMesh = createPlaneMesh(true);
dropPlaneMesh.visible = false;
scene.add(dropPlaneMesh);
const tracers = [];
const killFeed = [];

// Local player soldier rig (shown in TPP)
const localRig = createSoldierRig(false);
localRig.root.visible = false;
scene.add(localRig.root);

// Local FPP viewmodel attached to camera
const fppGunPivot = new THREE.Group();
fppGunPivot.position.set(0.24, -0.22, -0.44);
camera.add(fppGunPivot);
let fppGunId = null;
let fppGunMesh = null;
function syncFppWeapon(id) {
  if (id === fppGunId) return;
  fppGunId = id;
  if (fppGunMesh) fppGunPivot.remove(fppGunMesh);
  fppGunMesh = createWeaponMesh(id);
  fppGunPivot.add(fppGunMesh);
}

// ===== GAME STATE =====
let inGame = false;
let isPaused = false;
let invOpen = false;
let mapOpen = false;
let sensitivity = 1.0;
let camMode = 'tpp'; // 'tpp' | 'fpp'

let myId = null;
let zoneState = null;
let redZoneState = null;
let planeState = null;
let airdropsState = [];
let aliveCount = 24;
let totalParticipants = 24;
let localVehicleId = null;
let localVehicleSpeed = 0;

const lootMap = new Map();
const vehicleMap = new Map();

const player = {
  x: 0, y: 12, z: 0, vy: 0, yaw: 0, pitch: 0,
  freeYawOffset: 0, lean: 0,
  hp: 100, boost: 0, kills: 0,
  stance: 'stand', mode: 'plane', chuteOpen: false,
  onGround: true, isAds: false
};

let inv = {
  weapons: [null, null, { id: 'p92', mag: 15, scope: 'iron', auto: false }],
  activeSlot: 2,
  ammo: { '9mm': 30, '12g': 0, '556': 0, '762': 0, '300': 0 },
  scopes: ['iron'],
  meds: { bandage: 2, firstaid: 0, medkit: 0, energydrink: 1, painkiller: 0 },
  throwables: { frag: 1, smoke: 1, flash: 0 },
  helmLv: 0, vestLv: 0, bagLv: 0
};

let mouseDown = false;
let fireCooldown = 0;
let recoilKick = 0;
let shakeAmt = 0;
let activeAction = null; // { label, endTime, duration }
let stepTimer = 0;
let redSmokeTimer = 0;
let lastMoveEmit = 0;
let gameTime = 0;

const keys = {};

// ===== INPUT HANDLING =====
function lockPointer() {
  if (inGame && !isPaused && !invOpen && !mapOpen) {
    renderer.domElement.requestPointerLock?.();
  }
}

window.addEventListener('contextmenu', e => e.preventDefault());

window.addEventListener('keydown', e => {
  const k = e.key.toLowerCase();
  if (!inGame) return;
  audio.unlock();

  if (k === 'escape') {
    if (invOpen) { toggleInv(false); return; }
    if (mapOpen) { toggleMap(false); return; }
    togglePause(!isPaused);
    return;
  }
  if (k === 'tab') {
    e.preventDefault();
    if (!isPaused) toggleInv(!invOpen);
    return;
  }
  if (k === 'm') {
    if (!isPaused) toggleMap(!mapOpen);
    return;
  }
  if (isPaused || invOpen || mapOpen) return;

  keys[k] = true;

  if (k === 'v') {
    camMode = camMode === 'tpp' ? 'fpp' : 'tpp';
    ui.showBanner(`CAMERA: ${camMode.toUpperCase()}`, false, 1.3);
  } else if (k === 'c' && player.mode === 'ground') {
    player.stance = player.stance === 'crouch' ? 'stand' : 'crouch';
  } else if (k === 'z' && player.mode === 'ground') {
    player.stance = player.stance === 'prone' ? 'stand' : 'prone';
  } else if (k === ' ' && player.mode === 'chute' && !player.chuteOpen) {
    player.chuteOpen = true;
  } else if (k === ' ' && player.mode === 'ground' && player.onGround) {
    player.stance = 'stand';
    player.vy = 7.4;
    player.onGround = false;
  } else if (k === '1' || k === '2' || k === '3') {
    const slotIdx = Number(k) - 1;
    if (inv.weapons[slotIdx]) {
      inv.activeSlot = slotIdx;
      activeAction = null;
      socket.emit('switch_slot', { slot: slotIdx });
    }
  } else if (k === 'b') {
    const s = inv.weapons[inv.activeSlot];
    if (s && WEAPONS[s.id].auto) {
      s.auto = !s.auto;
      socket.emit('toggle_fire_mode');
      ui.showBanner(s.auto ? 'FIRE MODE: AUTO' : 'FIRE MODE: SEMI', false, 1.0);
    }
  } else if (k === 'r' && player.mode === 'ground') {
    socket.emit('reload');
  } else if (k === 'f') {
    handleInteract();
  } else if (k === 'g') {
    throwGrenade('frag');
  } else if (k === '5') {
    throwGrenade('smoke');
  } else if (k === '6') {
    throwGrenade('flash');
  } else if (k === 'h') {
    smartHeal();
  } else if (k === '7') {
    socket.emit('use_med', { itemId: 'bandage' });
  } else if (k === '8') {
    socket.emit('use_med', { itemId: 'firstaid' });
  } else if (k === '9') {
    socket.emit('use_med', { itemId: 'medkit' });
  } else if (k === '0') {
    socket.emit('use_med', { itemId: 'energydrink' });
  }
});

window.addEventListener('keyup', e => {
  const k = e.key.toLowerCase();
  keys[k] = false;
  if (k === 'alt') player.freeYawOffset = 0;
});

window.addEventListener('wheel', e => {
  if (!inGame || isPaused || invOpen || mapOpen) return;
  if (inv.scopes.length <= 1) return;
  const slot = inv.weapons[inv.activeSlot];
  if (!slot || WEAPONS[slot.id].slotType === 'pistol') return;
  const curIdx = Math.max(0, inv.scopes.indexOf(slot.scope || 'iron'));
  const nextIdx = (curIdx + (e.deltaY > 0 ? 1 : -1) + inv.scopes.length) % inv.scopes.length;
  slot.scope = inv.scopes[nextIdx];
  socket.emit('set_scope', { scopeId: slot.scope });
});

window.addEventListener('mousemove', e => {
  if (!inGame || isPaused || invOpen || mapOpen) return;
  if (document.pointerLockElement !== renderer.domElement) return;
  const curScope = inv.weapons[inv.activeSlot]?.scope || 'iron';
  const zoomScale = player.isAds ? (curScope === 'scope8x' ? 0.25 : curScope === 'scope4x' ? 0.42 : curScope === 'scope2x' ? 0.65 : 0.82) : 1.0;
  const mult = 0.0021 * sensitivity * zoomScale;
  if (keys['alt']) {
    player.freeYawOffset = Math.max(-1.8, Math.min(1.8, player.freeYawOffset - e.movementX * mult));
  } else {
    player.yaw -= e.movementX * mult;
  }
  player.pitch = Math.max(-1.28, Math.min(1.28, player.pitch - e.movementY * mult));
});

window.addEventListener('mousedown', e => {
  if (!inGame || isPaused || invOpen || mapOpen) return;
  audio.unlock();
  if (document.pointerLockElement !== renderer.domElement) {
    lockPointer();
    return;
  }
  if (e.button === 0) {
    mouseDown = true;
    tryFireWeapon();
  } else if (e.button === 2) {
    player.isAds = true;
  }
});
window.addEventListener('contextmenu', e => e.preventDefault());

window.addEventListener('mouseup', e => {
  if (e.button === 0) mouseDown = false;
  if (e.button === 2) player.isAds = false;
});

function togglePause(show) {
  isPaused = show;
  ui.el.pauseModal.classList.toggle('hidden', !show);
  if (show) document.exitPointerLock?.();
  else lockPointer();
}

function toggleInv(show) {
  invOpen = show;
  ui.el.invModal.classList.toggle('hidden', !show);
  if (show) {
    document.exitPointerLock?.();
    refreshInvUI();
  } else {
    lockPointer();
  }
}

function toggleMap(show) {
  mapOpen = show;
  ui.el.fullMapModal.classList.toggle('hidden', !show);
  if (show) document.exitPointerLock?.();
  else lockPointer();
}

function refreshInvUI() {
  const nearby = [];
  for (const item of lootMap.values()) {
    if (Math.hypot(item.x - player.x, item.z - player.z) < 5.0) nearby.push(item);
  }
  ui.renderInventory(nearby, inv, {
    onPickup: (id) => { socket.emit('pickup_loot', { id }); setTimeout(refreshInvUI, 90); },
    onUseMed: (id) => { socket.emit('use_med', { itemId: id }); toggleInv(false); },
    onEquipScope: (sc) => {
      const slot = inv.weapons[inv.activeSlot];
      if (slot && WEAPONS[slot.id].slotType === 'primary') slot.scope = sc;
      socket.emit('set_scope', { scopeId: sc });
      refreshInvUI();
    },
    onSwitchSlot: (idx) => {
      inv.activeSlot = idx;
      socket.emit('switch_slot', { slot: idx });
      refreshInvUI();
    }
  });
}

// ===== ACTIONS =====
function findNearestLoot() {
  let best = null, bestD = 3.8;
  for (const item of lootMap.values()) {
    const d = Math.hypot(item.x - player.x, item.z - player.z);
    if (d < bestD) { bestD = d; best = item; }
  }
  return best;
}

function findNearestVehicle() {
  let best = null, bestD = 4.6;
  for (const v of vehicleMap.values()) {
    if (v.destroyed || v.driverId) continue;
    const d = Math.hypot(v.x - player.x, v.z - player.z);
    if (d < bestD) { bestD = d; best = v; }
  }
  return best;
}

function handleInteract() {
  if (player.mode === 'plane') {
    socket.emit('jump_plane');
    player.mode = 'chute';
    player.chuteOpen = false;
    player.vy = -8;
    ui.showBanner('DEPLOYED — [SPACE] TO OPEN CHUTE', false, 2.5);
    return;
  }
  if (player.mode === 'vehicle') {
    socket.emit('exit_vehicle');
    return;
  }
  const nearLoot = findNearestLoot();
  if (nearLoot) {
    socket.emit('pickup_loot', { id: nearLoot.id });
    return;
  }
  const nearVeh = findNearestVehicle();
  if (nearVeh) {
    socket.emit('enter_vehicle', { id: nearVeh.id });
  }
}

function smartHeal() {
  if (player.hp < 40 && inv.meds.medkit > 0) socket.emit('use_med', { itemId: 'medkit' });
  else if (player.hp < 70 && inv.meds.firstaid > 0) socket.emit('use_med', { itemId: 'firstaid' });
  else if (player.hp < 75 && inv.meds.bandage > 0) socket.emit('use_med', { itemId: 'bandage' });
  else if (inv.meds.painkiller > 0) socket.emit('use_med', { itemId: 'painkiller' });
  else if (inv.meds.energydrink > 0) socket.emit('use_med', { itemId: 'energydrink' });
}

function getEyeOrigin() {
  const eyeH = player.stance === 'prone' ? 0.55 : player.stance === 'crouch' ? 1.15 : 1.62;
  const leanOff = player.lean * 0.48;
  return {
    x: player.x + Math.cos(player.yaw) * leanOff,
    y: player.y + eyeH,
    z: player.z - Math.sin(player.yaw) * leanOff
  };
}

function tryFireWeapon() {
  if (player.mode !== 'ground' || fireCooldown > 0 || activeAction?.isReload) return;
  const slot = inv.weapons[inv.activeSlot];
  if (!slot) return;
  const w = WEAPONS[slot.id];
  if (!w) return;
  if (slot.mag <= 0) { socket.emit('reload'); return; }

  fireCooldown = w.rate;
  slot.mag = Math.max(0, slot.mag - 1);
  activeAction = null;

  const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
  const origin = getEyeOrigin();

  socket.emit('fire', { origin, dir: { x: dir.x, y: dir.y, z: dir.z }, isAds: player.isAds });

  // Local immediate recoil & VFX feedback
  player.pitch = Math.min(1.28, player.pitch + w.recoilP * (player.isAds ? 0.78 : 1.0));
  player.yaw += (Math.random() - 0.5) * w.recoilY * (player.isAds ? 0.7 : 1.0);
  recoilKick = Math.min(0.14, recoilKick + 0.055);
  shakeAmt = Math.min(0.08, shakeAmt + (w.sound === 'sniper' || w.sound === 'awm' ? 0.055 : 0.018));

  const muzzlePos = { x: origin.x + dir.x * 0.9, y: origin.y + dir.y * 0.9 - 0.08, z: origin.z + dir.z * 0.9 };
  vfx.spawnMuzzleFlash(THREE, muzzlePos.x, muzzlePos.y, muzzlePos.z);
  vfx.spawnTracer(THREE, muzzlePos, dir, 52, w.id === 'awm' ? 0x38bdf8 : 0xfef08a);
  audio.playShot(w.sound, 0);

  if (slot.mag <= 0) socket.emit('reload');
}

function throwGrenade(kind) {
  if (player.mode !== 'ground') return;
  if ((inv.throwables[kind] || 0) <= 0) return;
  inv.throwables[kind] -= 1;
  const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
  const origin = getEyeOrigin();
  socket.emit('throw_grenade', {
    kind,
    origin: { x: origin.x + dir.x * 0.6, y: origin.y + dir.y * 0.3, z: origin.z + dir.z * 0.6 },
    vel: { x: dir.x * 21, y: dir.y * 19 + 6.5, z: dir.z * 21 }
  });
}

// ===== SYNC HELPERS =====
function clearDynamicMeshes() {
  for (const [, m] of lootMeshes) scene.remove(m);
  lootMeshes.clear(); lootMap.clear();
  for (const [, m] of vehicleMeshes) scene.remove(m);
  vehicleMeshes.clear(); vehicleMap.clear();
  for (const [, m] of airdropMeshes) scene.remove(m);
  airdropMeshes.clear();
  for (const [, r] of remoteRigs) scene.remove(r.root);
  remoteRigs.clear();
  for (const c of deathCrates) scene.remove(c);
  deathCrates.length = 0;
  vfx.clearCraterDecals();
}

function addLootEntity(item) {
  lootMap.set(item.id, item);
  if (!lootMeshes.has(item.id)) {
    const m = createLootMesh(item);
    m.position.set(item.x, item.y, item.z);
    scene.add(m);
    lootMeshes.set(item.id, m);
  }
}

function syncVehicles(list) {
  const seen = new Set();
  for (const v of list) {
    seen.add(v.id);
    vehicleMap.set(v.id, v);
    if (!vehicleMeshes.has(v.id)) {
      const m = createVehicleMesh(v.kind);
      scene.add(m);
      vehicleMeshes.set(v.id, m);
    }
    const m = vehicleMeshes.get(v.id);
    if (v.id !== localVehicleId) {
      m.position.lerp(new THREE.Vector3(v.x, v.y - 0.45, v.z), 0.35);
      m.rotation.y = v.yaw;
    }
    if (v.destroyed) m.userData.chassisMat.color.setHex(0x1f2421);
  }
  for (const [id, m] of vehicleMeshes) {
    if (!seen.has(id)) { scene.remove(m); vehicleMeshes.delete(id); vehicleMap.delete(id); }
  }
}

// ===== UI BUTTON HOOKS =====
ui.el.btnPlay.addEventListener('click', () => {
  audio.unlock();
  const name = ui.el.nameInput.value.trim() || 'Survivor';
  socket.emit('join', { name });
});

document.getElementById('btnPlayAgain').addEventListener('click', () => {
  audio.unlock();
  const name = ui.el.nameInput.value.trim() || 'Survivor';
  socket.emit('restart_match', { name });
});

document.getElementById('btnResume').addEventListener('click', () => togglePause(false));
document.getElementById('btnRestartPause').addEventListener('click', () => {
  togglePause(false);
  socket.emit('restart_match', { name: ui.el.nameInput.value.trim() || 'Survivor' });
});
document.getElementById('btnToggleCam').addEventListener('click', () => {
  camMode = camMode === 'tpp' ? 'fpp' : 'tpp';
});
document.getElementById('optSens').addEventListener('input', e => { sensitivity = Number(e.target.value); });
document.getElementById('optVol').addEventListener('input', e => { audio.setVolume(Number(e.target.value)); });

// ===== SOCKET.IO EVENTS =====
socket.on('hello', data => {
  ui.setServerBadges(data.joltWasmReady, data.recastWasmReady);
  if (data.craters) { craters.length = 0; craters.push(...data.craters); rebuildTerrain(); }
});

socket.on('joined', data => {
  myId = data.id;
  inGame = true;
  isPaused = false;
  invOpen = false;
  mapOpen = false;
  localVehicleId = null;
  player.hp = 100; player.boost = 0; player.kills = 0; player.stance = 'stand';
  player.mode = data.phase === 'PLANE' ? 'plane' : 'chute';
  player.chuteOpen = false;
  player.x = data.plane ? data.plane.x : 0;
  player.y = data.plane ? data.plane.y : 64;
  player.z = data.plane ? data.plane.z : 0;
  if (data.inv) inv = data.inv;
  zoneState = data.zone;
  totalParticipants = data.total || 24;

  clearDynamicMeshes();
  craters.length = 0;
  if (data.craters) craters.push(...data.craters);
  rebuildTerrain();
  if (data.loot) data.loot.forEach(addLootEntity);
  if (data.vehicles) syncVehicles(data.vehicles);

  ui.showHUD();
  ui.showBanner(data.phase === 'PLANE' ? 'BOARDING C-130 — CHOOSE YOUR DROP' : 'PARACHUTING IN', false, 3.0);
  lockPointer();
});

socket.on('shot', data => spawnTracer(data.origin, data.dir));

socket.on('kill', data => {
  killFeed.unshift({ html: `<span style="color:#fde047">${data.killer}</span> eliminated <span style="color:#fca5a5">${data.victim}</span>`, life: 5 });
  if (killFeed.length > 5) killFeed.pop();
  document.getElementById('killFeed').innerHTML = killFeed.map(f => `<div class="feed">${f.html}</div>`).join('');
});

socket.on('phase_change', ({ phase, plane }) => {
  if (phase === 'PLANE' && plane) {
    planeState = plane;
    if (inGame) ui.showBanner('C-130 AIRBORNE — [F] TO JUMP', false, 3.0);
  } else if (phase === 'ACTIVE') {
    planeState = null;
    if (player.mode === 'plane') {
      player.mode = 'chute';
      player.chuteOpen = false;
    }
  }
});

socket.on('inv_update', ({ inv: newInv, picked, healed }) => {
  inv = newInv;
  activeAction = null;
  if (picked) { audio.playPickup(); ui.showBanner(`+ ${picked}`, false, 1.4); }
  if (healed) { audio.playHealComplete(); ui.showBanner(`USED ${healed}`, false, 1.5); }
});

socket.on('loot_removed', ({ id }) => {
  lootMap.delete(id);
  const m = lootMeshes.get(id);
  if (m) { scene.remove(m); lootMeshes.delete(id); }
});

socket.on('crate_spawned', ({ x, y, z, loot }) => {
  const cm = createDeathCrateMesh();
  cm.position.set(x, y, z);
  scene.add(cm);
  deathCrates.push(cm);
  if (loot) loot.forEach(addLootEntity);
});

socket.on('reload_start', ({ duration }) => {
  audio.playReload();
  activeAction = { label: 'RELOADING', endTime: gameTime + duration, duration, isReload: true };
});

socket.on('heal_start', ({ itemId, duration }) => {
  activeAction = { label: `USING ${MEDS[itemId]?.name || 'MED'}`, endTime: gameTime + duration, duration, isHeal: true };
});

socket.on('heal_cancel', () => {
  if (activeAction?.isHeal) activeAction = null;
});

socket.on('vehicle_entered', ({ id, kind }) => {
  localVehicleId = id;
  localVehicleSpeed = 0;
  player.mode = 'vehicle';
  const v = vehicleMap.get(id);
  if (v) { player.x = v.x; player.y = v.y; player.z = v.z; player.yaw = v.yaw; }
  ui.showBanner(`DRIVING ${kind.toUpperCase()} — [F] EXIT`, false, 2.0);
});

socket.on('vehicle_exited', ({ x, y, z }) => {
  localVehicleId = null;
  localVehicleSpeed = 0;
  player.mode = 'ground';
  player.x = x; player.y = y; player.z = z;
});

socket.on('shot', ({ ownerId, origin, dir, weaponId }) => {
  if (ownerId === myId) return;
  const dist = Math.hypot(origin.x - player.x, origin.z - player.z);
  const w = WEAPONS[weaponId] || WEAPONS.m416;
  audio.playShot(w.sound, dist);
  vfx.spawnMuzzleFlash(THREE, origin.x, origin.y, origin.z);
  vfx.spawnTracer(THREE, origin, dir, 44, 0xfef08a);
  if (dist < 110) ui.addGunshotPing(origin.x, origin.z);
});

socket.on('bullet_impact', ({ x, y, z, kind }) => {
  vfx.spawnImpact(THREE, x, y, z, kind);
});

socket.on('hit_confirm', ({ hs, kill }) => {
  ui.triggerHitmarker(hs, kill);
  audio.playHitmarker(hs, kill);
});

socket.on('damaged', ({ x, z, isZone }) => {
  if (!isZone) {
    const ang = Math.atan2(x - player.x, -(z - player.z)) + player.yaw;
    ui.triggerDamageDir(ang);
    shakeAmt = Math.min(0.11, shakeAmt + 0.045);
  }
});

socket.on('grenade_bounce', ({ x, y, z }) => {
  audio.playBounce(Math.hypot(x - player.x, z - player.z));
});

socket.on('explosion', ({ x, y, z, radius, crater }) => {
  const dist = Math.hypot(x - player.x, z - player.z);
  audio.playExplosion(dist);
  vfx.spawnExplosion(THREE, x, y, z, radius || 10);
  if (dist < 28) shakeAmt = Math.min(0.22, shakeAmt + (1 - dist / 28) * 0.16);
  if (crater) { craters.push(crater); applyCraterToTerrain(crater); }
});

socket.on('smoke_deployed', ({ x, y, z, r, life }) => {
  vfx.spawnSmokeCloud(THREE, x, y, z, r || 7.2, life || 18);
});

socket.on('flash_detonate', ({ x, y, z, radius }) => {
  const dist = Math.hypot(x - player.x, y - player.y, z - player.z);
  if (dist < radius) {
    ui.triggerFlash(Math.max(0.25, 1 - dist / radius));
    audio.playExplosion(dist + 40);
  }
});

socket.on('zone_alarm', ({ phase }) => {
  audio.playZoneAlarm();
  ui.showBanner(`BLUE ZONE PHASE ${phase} RESTRICTING!`, true, 3.6);
});

socket.on('airdrop_inbound', () => {
  ui.showBanner('AIRDROP INBOUND — WATCH THE SKY', false, 4.0);
});

socket.on('airdrop_landed', ({ x, y, z }) => {
  ui.showBanner('SUPPLY DROP LANDED', false, 3.0);
  vfx.spawnRedSmokePuff(THREE, x, y, z);
});

socket.on('red_zone', ({ active }) => {
  if (active) ui.showBanner('RED ZONE ARTILLERY — TAKE COVER!', true, 4.0);
});

socket.on('kill', entry => {
  ui.addKillFeed(entry, myId);
});

socket.on('eliminated', stats => {
  inGame = false;
  document.exitPointerLock?.();
  ui.showEndScreen(false, stats);
});

socket.on('match_end', data => {
  if (data.winnerId === myId && inGame) {
    inGame = false;
    document.exitPointerLock?.();
    ui.showEndScreen(true, { placement: 1, total: data.total, ...(data.stats || { kills: player.kills, dmgDealt: 0, headshots: 0, survivedSec: 0, distTraveled: 0 }) });
  }
});

socket.on('snapshot', snap => {
  zoneState = snap.zone;
  redZoneState = snap.redZone;
  planeState = snap.plane;
  airdropsState = snap.airdrops || [];
  aliveCount = snap.aliveCount ?? snap.players.length;
  totalParticipants = snap.total || totalParticipants;

  // Blue zone cylinder transform
  if (zoneState) {
    blueZoneWall.position.x = zoneState.x;
    blueZoneWall.position.z = zoneState.z;
    blueZoneWall.scale.set(Math.max(0.5, zoneState.r), 1, Math.max(0.5, zoneState.r));
  }

  // Red zone warning cylinder
  if (redZoneState) {
    redZoneRing.visible = true;
    redZoneRing.position.set(redZoneState.x, 12, redZoneState.z);
    redZoneRing.scale.set(redZoneState.r, 1, redZoneState.r);
  } else {
    redZoneRing.visible = false;
  }

  // Planes
  if (snap.plane) {
    c130Mesh.visible = true;
    c130Mesh.position.set(snap.plane.x, snap.plane.y, snap.plane.z);
    c130Mesh.rotation.y = snap.plane.yaw;
  } else {
    c130Mesh.visible = false;
  }
  if (snap.airdropPlane) {
    dropPlaneMesh.visible = true;
    dropPlaneMesh.position.set(snap.airdropPlane.x, snap.airdropPlane.y, snap.airdropPlane.z);
    dropPlaneMesh.rotation.y = snap.airdropPlane.yaw;
  } else {
    dropPlaneMesh.visible = false;
  }

  // Airdrops
  const dSeen = new Set();
  for (const drop of airdropsState) {
    dSeen.add(drop.id);
    if (!airdropMeshes.has(drop.id)) {
      const m = createAirdropCrateMesh();
      scene.add(m);
      airdropMeshes.set(drop.id, m);
    }
    const m = airdropMeshes.get(drop.id);
    m.position.set(drop.x, drop.y, drop.z);
    const ch = m.getObjectByName('chute');
    if (ch) ch.visible = !drop.landed;
  }
  for (const [id, m] of airdropMeshes) {
    if (!dSeen.has(id)) { scene.remove(m); airdropMeshes.delete(id); }
  }

  if (snap.vehicles) syncVehicles(snap.vehicles);

  // Players & Bots
  let aliveCount = 0;
  const seen = new Set();
  for (const p of snap.players) {
    if (p.id === myId) {
      player.hp = p.hp;
      player.boost = p.boost;
      player.kills = p.kills;
      localRig.setGear(p.helmLv, p.vestLv, p.bagLv);
      localRig.setWeapon(p.weapon || 'p92');
      continue;
    }
    if (p.mode === 'plane' || p.mode === 'vehicle') continue;
    seen.add(p.id);
    if (!remoteRigs.has(p.id)) {
      const rig = createSoldierRig(p.isBot);
      rig.lastPos = new THREE.Vector3(p.x, p.y, p.z);
      rig.targetPos = new THREE.Vector3(p.x, p.y, p.z);
      rig.targetYaw = p.yaw;
      rig.speed = 0;
      scene.add(rig.root);
      remoteRigs.set(p.id, rig);
    }
    const rig = remoteRigs.get(p.id);
    rig.speed = Math.hypot(p.x - rig.targetPos.x, p.z - rig.targetPos.z) * 14;
    rig.targetPos.set(p.x, p.y, p.z);
    rig.targetYaw = p.yaw;
    rig.stance = p.stance;
    rig.chuteOpen = p.chuteOpen;
    rig.setWeapon(p.weapon || 'm416');
    rig.setGear(p.helmLv, p.vestLv, p.bagLv);
  }
  for (const [id, rig] of remoteRigs) {
    if (!seen.has(id)) { scene.remove(rig.root); remoteRigs.delete(id); }
  }

  // Grenades
  const gSeen = new Set();
  for (const g of snap.grenades) {
    gSeen.add(g.id);
    if (!grenadeMeshes.has(g.id)) {
      const col = g.kind === 'smoke' ? 0x94a3b8 : g.kind === 'flash' ? 0xf8fafc : 0x4d7c0f;
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 8), new THREE.MeshStandardMaterial({ color: col }));
      scene.add(m);
      grenadeMeshes.set(g.id, m);
    }
    grenadeMeshes.get(g.id).position.set(g.pos.x, g.pos.y, g.pos.z);
  }
  for (const [id, m] of grenadeMeshes) {
    if (!gSeen.has(id)) { scene.remove(m); grenadeMeshes.delete(id); }
  }
});


// ===== F3 DEBUG OVERLAY (FPS / Draw Calls / Triangles / Ping / XYZ) =====
const dbgEl = document.createElement('div');
dbgEl.id = 'debugOverlay';
dbgEl.style.cssText = 'position:fixed;top:12px;left:12px;z-index:60;display:none;background:rgba(10,14,13,0.78);border:1px solid rgba(255,255,255,0.2);padding:8px 12px;font:12px/1.45 monospace;color:#d9f99d;pointer-events:none;white-space:pre;';
document.body.appendChild(dbgEl);
let debugVisible = false;
let dbgAccum = 0, dbgFrames = 0, lastPingMs = -1;
window.addEventListener('keydown', (e) => {
  if (e.key === 'F3') {
    e.preventDefault();
    debugVisible = !debugVisible;
    dbgEl.style.display = debugVisible ? 'block' : 'none';
  }
});
// Measure Socket.IO RTT cleanly
setInterval(() => {
  if (!socket.connected) return;
  const t0 = performance.now();
  socket.emit('pingCheck', t0, () => { lastPingMs = Math.round(performance.now() - t0); });
}, 2000);

// ===== MAIN GAME LOOP =====
let lastTime = performance.now();
function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;
  gameTime += dt;

  // Drift clouds & shimmer water
  cloudGroup.children.forEach((cg, i) => {
    cg.position.x += (1.1 + (i % 3) * 0.4) * dt;
    if (cg.position.x > 210) cg.position.x = -210;
  });
  waterMesh.position.y = WATER_LEVEL + Math.sin(gameTime * 1.4) * 0.06;
  updateFoliageWind(gameTime);

  // Gently bob loot items
  for (const [, m] of lootMeshes) {
    if (m.userData.core) m.userData.core.rotation.y += dt * 1.25;
  }

  // Red smoke beacons on landed airdrops
  redSmokeTimer -= dt;
  if (redSmokeTimer <= 0) {
    redSmokeTimer = 0.35;
    for (const drop of airdropsState) {
      if (drop.landed) vfx.spawnRedSmokePuff(THREE, drop.x, drop.y, drop.z);
    }
  }

  // Interpolate remote soldiers
  for (const [, rig] of remoteRigs) {
    rig.root.position.lerp(rig.targetPos, Math.min(1, dt * 14));
    rig.root.rotation.y = rig.targetYaw;
    rig.animate(dt, rig.speed, rig.stance, rig.chuteOpen, gameTime);
  }

  // Title screen scenic orbit over Erangel
  if (!inGame) {
    const a = gameTime * 0.11;
    camera.position.set(Math.cos(a) * 68, 28 + Math.sin(a * 0.7) * 5, Math.sin(a) * 68);
    camera.lookAt(0, 4, 0);
    updateSunShadowSnap(0, 0);
    localRig.root.visible = false;
    fppGunPivot.visible = false;
    renderer.render(scene, camera);
    vfx.update(dt, camera);
    return;
  }

  // Auto-fire while holding LMB
  fireCooldown = Math.max(0, fireCooldown - dt);
  if (mouseDown && !isPaused && !invOpen && !mapOpen && document.pointerLockElement === renderer.domElement) {
    const curSlot = inv.weapons[inv.activeSlot];
    if (curSlot && curSlot.auto && fireCooldown <= 0) tryFireWeapon();
  }

  // Lean interpolation
  const tgtLean = (!isPaused && !invOpen && !mapOpen && player.mode === 'ground') ? ((keys['e'] ? 1 : 0) - (keys['q'] ? 1 : 0)) : 0;
  player.lean += (tgtLean - player.lean) * Math.min(1, dt * 10);

  // Local player physics & movement
  const canMove = !isPaused && !invOpen && !mapOpen;
  let moveSpeed = 0;

  if (player.mode === 'plane' && planeState) {
    player.x = planeState.x;
    player.y = planeState.y;
    player.z = planeState.z;
    localRig.root.visible = false;
    fppGunPivot.visible = false;

    const camYaw = player.yaw + player.freeYawOffset;
    camera.position.set(
      player.x + Math.sin(camYaw) * 28,
      player.y + 10 - Math.sin(player.pitch) * 14,
      player.z + Math.cos(camYaw) * 28
    );
    camera.lookAt(player.x, player.y, player.z);
  } else if (player.mode === 'chute') {
    const steerSpd = player.chuteOpen ? 15 : 22;
    if (canMove) {
      if (keys['w']) { player.x -= Math.sin(player.yaw) * steerSpd * dt; player.z -= Math.cos(player.yaw) * steerSpd * dt; }
      if (keys['s']) { player.x += Math.sin(player.yaw) * steerSpd * 0.55 * dt; player.z += Math.cos(player.yaw) * steerSpd * 0.55 * dt; }
      if (keys['a']) { player.x -= Math.cos(player.yaw) * steerSpd * 0.7 * dt; player.z += Math.sin(player.yaw) * steerSpd * 0.7 * dt; }
      if (keys['d']) { player.x += Math.cos(player.yaw) * steerSpd * 0.7 * dt; player.z -= Math.sin(player.yaw) * steerSpd * 0.7 * dt; }
    }
    const gy = sampleTerrainHeight(player.x, player.z, craters);
    if (player.y - gy < 20) player.chuteOpen = true;
    const fallRate = player.chuteOpen ? 8.5 : (keys['w'] ? 21 : 15);
    player.y -= fallRate * dt;
    if (player.y <= gy) {
      player.y = gy;
      player.mode = 'ground';
      player.chuteOpen = false;
      player.onGround = true;
    }

    localRig.root.visible = true;
    localRig.root.position.set(player.x, player.y, player.z);
    localRig.root.rotation.y = player.yaw;
    localRig.animate(dt, 0, 'stand', player.chuteOpen, gameTime);
    fppGunPivot.visible = false;

    const camYaw = player.yaw + player.freeYawOffset;
    camera.position.set(
      player.x + Math.sin(camYaw) * 9.5,
      player.y + 4.2 + Math.sin(player.pitch) * 3.5,
      player.z + Math.cos(camYaw) * 9.5
    );
    camera.lookAt(player.x, player.y + 1.5, player.z);
  } else if (player.mode === 'vehicle' && localVehicleId) {
    const v = vehicleMap.get(localVehicleId);
    const vm = vehicleMeshes.get(localVehicleId);
    if (v && vm) {
      const accel = v.kind === 'buggy' ? 19 : 15;
      const maxSpd = v.kind === 'buggy' ? 27 : 22;
      if (canMove) {
        if (keys['w']) localVehicleSpeed += accel * dt;
        else if (keys['s']) localVehicleSpeed -= accel * 0.85 * dt;
        else localVehicleSpeed *= Math.pow(0.25, dt);
        if (keys[' ']) localVehicleSpeed *= Math.pow(0.06, dt);
        localVehicleSpeed = Math.max(-9, Math.min(maxSpd, localVehicleSpeed));
        const steer = (keys['a'] ? 1 : 0) - (keys['d'] ? 1 : 0);
        if (Math.abs(localVehicleSpeed) > 0.6) {
          v.yaw += steer * 1.9 * dt * Math.sign(localVehicleSpeed);
        }
      }
      const nx = v.x - Math.sin(v.yaw) * localVehicleSpeed * dt;
      const nz = v.z - Math.cos(v.yaw) * localVehicleSpeed * dt;
      const res = resolvePlayerCollisions(nx, v.y, nz, 1.35, 1.6, world.colliders);
      v.x = res.x; v.z = res.z;
      v.y = sampleTerrainHeight(v.x, v.z, craters) + 0.45;
      v.speed = localVehicleSpeed;
      vm.position.set(v.x, v.y - 0.45, v.z);
      vm.rotation.y = v.yaw;
      if (vm.userData.wheels) {
        vm.userData.wheels.forEach(wh => { wh.rotation.x -= localVehicleSpeed * dt * 2.0; });
      }
      player.x = v.x; player.y = v.y; player.z = v.z; player.yaw = v.yaw;

      localRig.root.visible = false;
      fppGunPivot.visible = false;
      const back = 9.2;
      const camYaw = v.yaw + player.freeYawOffset;
      camera.position.set(
        v.x + Math.sin(camYaw) * back,
        v.y + 3.8,
        v.z + Math.cos(camYaw) * back
      );
      camera.lookAt(v.x, v.y + 1.2, v.z);
    }
  } else {
    // On-foot tactical movement
    let ix = 0, iz = 0;
    if (canMove) {
      if (keys['w']) iz -= 1;
      if (keys['s']) iz += 1;
      if (keys['a']) ix -= 1;
      if (keys['d']) ix += 1;
    }
    const len = Math.hypot(ix, iz);
    if (len > 0) {
      ix /= len; iz /= len;
      const sprinting = keys['shift'] && iz < 0 && player.stance === 'stand' && !player.isAds;
      const boostBonus = player.boost > 60 ? 1.12 : 1.0;
      const baseSpd = player.stance === 'prone' ? 2.6 : player.stance === 'crouch' ? 4.4 : (sprinting ? 9.6 : 6.4);
      moveSpeed = baseSpd * boostBonus * (player.isAds ? 0.62 : 1.0);
      const dx = (Math.cos(player.yaw) * ix + Math.sin(player.yaw) * iz) * moveSpeed * dt;
      const dz = (-Math.sin(player.yaw) * ix + Math.cos(player.yaw) * iz) * moveSpeed * dt;
      const res = resolvePlayerCollisions(player.x + dx, player.y, player.z + dz, 0.42, player.stance === 'prone' ? 0.55 : 1.65, world.colliders);
      player.x = res.x;
      player.z = res.z;

      // Footsteps audio
      stepTimer -= dt;
      if (stepTimer <= 0 && player.onGround) {
        audio.playStep(sprinting);
        stepTimer = sprinting ? 0.30 : player.stance === 'crouch' ? 0.52 : 0.42;
      }
    }

    // Gravity & terrain / water clamp
    const gy = Math.max(WATER_LEVEL - 0.55, sampleTerrainHeight(player.x, player.z, craters));
    player.vy -= 21 * dt;
    player.y += player.vy * dt;
    if (player.y <= gy) {
      player.y = gy;
      player.vy = 0;
      player.onGround = true;
    }

    // Camera FOV smooth ADS zoom
    const slot = inv.weapons[inv.activeSlot];
    const scopeId = slot?.scope || 'iron';
    const tgtFov = player.isAds ? (SCOPES[scopeId]?.fov || 52) : (camMode === 'fpp' ? 78 : 72);
    camera.fov += (tgtFov - camera.fov) * Math.min(1, dt * 14);
    camera.updateProjectionMatrix();

    // Eye & Camera positioning (with anti-clipping raycast in TPP!)
    const eye = getEyeOrigin();
    const camYaw = player.yaw + player.freeYawOffset;
    shakeAmt *= Math.pow(0.015, dt);
    recoilKick *= Math.pow(0.02, dt);
    const sx = (Math.random() - 0.5) * shakeAmt;
    const sy = (Math.random() - 0.5) * shakeAmt;

    const showFpp = camMode === 'fpp' || player.isAds;
    localRig.root.visible = !showFpp;
    fppGunPivot.visible = showFpp && !(player.isAds && scopeId !== 'iron');
    if (slot) syncFppWeapon(slot.id);
    fppGunPivot.position.set(player.isAds ? 0 : 0.24, player.isAds ? -0.14 : -0.22, -0.44 + recoilKick);

    camera.up.set(0, 1, 0);
    camera.rotation.set(player.pitch + sy, camYaw + sx, -player.lean * 0.11, 'YXZ');

    if (showFpp) {
      camera.position.set(eye.x, eye.y, eye.z);
    } else {
      const shoulder = new THREE.Vector3(Math.cos(camYaw) * 0.62, 0.25, -Math.sin(camYaw) * 0.62);
      const backDir = new THREE.Vector3(0, 0, 1).applyEuler(new THREE.Euler(player.pitch, camYaw, 0, 'YXZ'));
      const desiredDist = 3.9;
      const start = { x: eye.x + shoulder.x, y: eye.y + shoulder.y, z: eye.z + shoulder.z };
      const hit = raycastColliders(start, backDir, desiredDist, world.colliders, true);
      const d = hit ? Math.max(0.65, hit.t - 0.25) : desiredDist;
      camera.position.set(start.x + backDir.x * d, Math.max(sampleTerrainHeight(start.x + backDir.x * d, start.z + backDir.z * d, craters) + 0.35, start.y + backDir.y * d), start.z + backDir.z * d);

      localRig.root.position.set(player.x, player.y, player.z);
      localRig.root.rotation.y = player.yaw;
      localRig.animate(dt, moveSpeed, player.stance, false, gameTime);
    }

    // Dynamic crosshair spread
    const curW = slot ? WEAPONS[slot.id] : WEAPONS.p92;
    const spreadPx = (player.isAds ? 4 : 7) + moveSpeed * 0.65 + recoilKick * 55 + (curW.id === 's1897' ? 6 : 0);
    ui.updateCrosshairSpread(spreadPx);
    ui.updateScopeOverlay(player.isAds, scopeId);
  }

  // Ambient audio update
  audio.updateAmbient({
    inVehicle: player.mode === 'vehicle',
    vehicleSpeed: localVehicleSpeed,
    airborne: player.mode === 'chute',
    inPlane: player.mode === 'plane'
  });

  // Throttled authoritative position sync (20 Hz)
  if (now - lastMoveEmit > 48) {
    lastMoveEmit = now;
    socket.emit('move', {
      x: player.x, y: player.y, z: player.z,
      yaw: player.yaw, pitch: player.pitch,
      stance: player.stance, mode: player.mode, chuteOpen: player.chuteOpen,
      speed: localVehicleSpeed
    });
  }

  // Compute action bar progress & context prompt
  let actionInfo = null;
  if (activeAction) {
    const pct = 1 - Math.max(0, (activeAction.endTime - gameTime) / activeAction.duration);
    actionInfo = { label: activeAction.label, pct };
    if (gameTime >= activeAction.endTime) activeAction = null;
  }

  let promptText = null;
  if (player.mode === 'plane') promptText = 'Jump from C-130';
  else if (player.mode === 'vehicle') promptText = 'Exit Vehicle';
  else if (player.mode === 'ground') {
    const nl = findNearestLoot();
    if (nl) promptText = `Pick up ${nl.label || nl.itemId}`;
    else {
      const nv = findNearestVehicle();
      if (nv) promptText = `Drive ${nv.kind.toUpperCase()}`;
    }
  }

  ui.updateTimers(dt, myId);
  ui.updateHUD({
    player, inv, zone: zoneState, aliveCount, kills: player.kills,
    camMode, action: actionInfo, prompt: promptText,
    vehicle: localVehicleId ? vehicleMap.get(localVehicleId) : null,
    redZone: redZoneState, airdrops: airdropsState
  });

  updateSunShadowSnap(player.x || 0, player.z || 0);
  renderer.render(scene, camera);
  vfx.update(dt, camera);

  if (debugVisible) {
    dbgAccum += dt;
    dbgFrames++;
    if (dbgAccum >= 0.25) {
      const fps = Math.round(dbgFrames / dbgAccum);
      const info = renderer.info;
      dbgEl.textContent =
        `FPS: ${fps}  (${(dbgAccum / dbgFrames * 1000).toFixed(1)} ms)\n` +
        `Draw calls: ${info.render.calls}  |  Tris: ${info.render.triangles.toLocaleString()}\n` +
        `Geometries: ${info.memory.geometries}  |  Textures: ${info.memory.textures}\n` +
        `Ping: ${lastPingMs >= 0 ? lastPingMs + ' ms' : '--'}\n` +
        `Pos: ${player.x.toFixed(1)}, ${player.y.toFixed(1)}, ${player.z.toFixed(1)}`;
      dbgAccum = 0;
      dbgFrames = 0;
    }
  }
}

requestAnimationFrame(loop);