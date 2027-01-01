// Procedural 3D Models for ERANGEL-3D (buildings, containers, vehicles, soldiers, weapons, planes, loot, crates)
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { WORLD_HALF, WATER_LEVEL, sampleTerrainHeight, getRoadFactor } from '../../shared/terrain.js';

const gltfLoader = new GLTFLoader();
const GLB_CACHE = new Map();
const GLB_SLOTS = [
  'map', 'terrain', 'soldier',
  'm416', 'akm', 'ump45', 'vector', 'kar98k', 'm24', 'awm', 'p92',
  'uaz', 'buggy'
];
let glbPreloadPromise = null;

// Shared wind shader uniform for grass & tree foliage
export const FOLIAGE_WIND = { uTime: { value: 0 } };

export function updateFoliageWind(timeSec) {
  FOLIAGE_WIND.uTime.value = timeSec;
}

function attachWindSway(mat, amp = 0.09, freq = 1.65) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = FOLIAGE_WIND.uTime;
    shader.vertexShader = 'uniform float uWindTime;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
       float hMask = clamp((transformed.y) * 0.45, 0.0, 1.0);
       #ifdef USE_INSTANCING
         float phase = instanceMatrix[3][0] * 0.17 + instanceMatrix[3][2] * 0.13;
       #else
         float phase = modelMatrix[3][0] * 0.17 + modelMatrix[3][2] * 0.13;
       #endif
       float gust = sin(uWindTime * ${freq.toFixed(2)} + phase) + sin(uWindTime * ${(freq * 0.47).toFixed(2)} + phase * 1.9) * 0.4;
       transformed.x += gust * ${amp.toFixed(3)} * hMask;
       transformed.z += gust * ${(amp * 0.55).toFixed(3)} * hMask;`
    );
  };
  return mat;
}

async function tryLoadGLB(key) {
  const url = `/assets/${key}.glb`;
  try {
    const res = await fetch(url, { method: 'HEAD' });
    if (!res.ok) return null;
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('text/html')) return null; // Vite SPA fallback guard
    const gltf = await gltfLoader.loadAsync(url);
    gltf.scene.traverse((obj) => {
      if (obj.isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });
    GLB_CACHE.set(key, gltf.scene);
    return gltf.scene;
  } catch {
    return null;
  }
}

export function preloadGLBAssets(onReady) {
  if (!glbPreloadPromise) {
    glbPreloadPromise = Promise.all(GLB_SLOTS.map(tryLoadGLB)).then(() => {
      const loaded = Array.from(GLB_CACHE.keys());
      if (loaded.length) console.info('[ERANGEL-3D] Loaded optional GLB assets:', loaded);
      if (onReady) onReady(loaded);
      return loaded;
    });
  }
  return glbPreloadPromise;
}

export function getLoadedGLB(key) {
  return GLB_CACHE.get(key) || null;
}

function fitGLBToTarget(sceneObj, targetAxis = 'length', targetSize = 1.0) {
  const clone = sceneObj.clone(true);
  const box = new THREE.Box3().setFromObject(clone);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);
  const dim = targetAxis === 'height' ? size.y : Math.max(size.x, size.z, 0.001);
  const scale = targetSize / Math.max(dim, 0.001);
  clone.scale.setScalar(scale);
  clone.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
  return clone;
}


const MATS = {
  wallPlaster: new THREE.MeshStandardMaterial({ color: 0xd6cab3, roughness: 0.92 }),
  wallBrick:   new THREE.MeshStandardMaterial({ color: 0x9b5a44, roughness: 0.90 }),
  wallConcrete:new THREE.MeshStandardMaterial({ color: 0x909599, roughness: 0.88 }),
  wallWood:    new THREE.MeshStandardMaterial({ color: 0x86613e, roughness: 0.92 }),
  foundation:  new THREE.MeshStandardMaterial({ color: 0x5c5b57, roughness: 0.96 }),
  floorWood:   new THREE.MeshStandardMaterial({ color: 0x6e5034, roughness: 0.88 }),
  roofRed:     new THREE.MeshStandardMaterial({ color: 0x7b3329, roughness: 0.82 }),
  roofSlate:   new THREE.MeshStandardMaterial({ color: 0x3f4750, roughness: 0.80 }),
  roofFlat:    new THREE.MeshStandardMaterial({ color: 0x696f75, roughness: 0.88 }),
  crateWood:   new THREE.MeshStandardMaterial({ color: 0x8b6742, roughness: 0.86 }),
  sandbag:     new THREE.MeshStandardMaterial({ color: 0xa8946e, roughness: 0.96 }),
  concrete:    new THREE.MeshStandardMaterial({ color: 0x868c92, roughness: 0.88 }),
  trunk:       new THREE.MeshStandardMaterial({ color: 0x5a402a, roughness: 0.96 }),
  pineLeaf:    attachWindSway(new THREE.MeshStandardMaterial({ color: 0x2d4c2d, roughness: 0.90 }), 0.06, 1.35),
  broadLeaf:   attachWindSway(new THREE.MeshStandardMaterial({ color: 0x456b32, roughness: 0.88 }), 0.09, 1.55),
  rock:        new THREE.MeshStandardMaterial({ color: 0x707476, roughness: 0.95 })
};

const CONT_COLORS = {
  blue:  0x255a8a,
  red:   0x8c2d29,
  green: 0x2f6846
};

export function buildEnvironmentMeshes(scene, world) {
  const envGroup = new THREE.Group();

  // 1. Buildings (with framed openings, sloped roofs & foundations)
  for (const b of world.buildings) {
    for (const v of b.visuals) {
      if (v.type === 'box') {
        const mesh = new THREE.Mesh(
          new THREE.BoxGeometry(v.w, v.h, v.d),
          MATS[v.mat] || MATS.wallPlaster
        );
        mesh.position.set(v.x, v.y, v.z);
        mesh.castShadow = v.mat !== 'floorWood' && v.mat !== 'foundation';
        mesh.receiveShadow = true;
        envGroup.add(mesh);
      } else if (v.type === 'roof') {
        if (b.style === 'concrete') {
          const slab = new THREE.Mesh(new THREE.BoxGeometry(v.w, v.h, v.d), MATS.roofFlat);
          slab.position.set(v.x, v.y + v.h * 0.5, v.z);
          slab.castShadow = true;
          slab.receiveShadow = true;
          envGroup.add(slab);
          // Low parapet rim
          const rimM = MATS.foundation;
          const r1 = new THREE.Mesh(new THREE.BoxGeometry(v.w, 0.55, 0.25), rimM);
          r1.position.set(v.x, v.y + v.h + 0.27, v.z + v.d * 0.5 - 0.12);
          const r2 = r1.clone(); r2.position.z = v.z - v.d * 0.5 + 0.12;
          envGroup.add(r1, r2);
        } else {
          // Crisp pitched gable roof
          const roofShape = new THREE.Shape();
          roofShape.moveTo(-v.d * 0.5, 0);
          roofShape.lineTo(0, v.h);
          roofShape.lineTo(v.d * 0.5, 0);
          roofShape.closePath();
          const geo = new THREE.ExtrudeGeometry(roofShape, { depth: v.w, bevelEnabled: false });
          geo.translate(0, 0, -v.w * 0.5);
          geo.rotateY(Math.PI * 0.5);
          const roof = new THREE.Mesh(geo, MATS[v.mat] || MATS.roofSlate);
          roof.position.set(v.x, v.y, v.z);
          roof.castShadow = true;
          roof.receiveShadow = true;
          envGroup.add(roof);
        }
      }
    }
  }

  // 2. Shipping Containers
  for (const c of world.containers) {
    const mat = new THREE.MeshStandardMaterial({
      color: CONT_COLORS[c.color] || 0x255a8a,
      roughness: 0.55,
      metalness: 0.35
    });
    const m = new THREE.Mesh(new THREE.BoxGeometry(c.w, c.h, c.d), mat);
    m.position.set(c.x, c.y + c.h * 0.5, c.z);
    m.castShadow = true;
    m.receiveShadow = true;
    envGroup.add(m);
    // Subtle dark corner rib
    const trim = new THREE.Mesh(
      new THREE.BoxGeometry(c.w + 0.06, 0.18, c.d + 0.06),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.7 })
    );
    trim.position.set(c.x, c.y + c.h - 0.08, c.z);
    envGroup.add(trim);
  }

  // 3. Cover Barriers & Crates
  for (const p of world.props) {
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(p.w, p.h, p.d),
      MATS[p.mat] || MATS.concrete
    );
    m.position.set(p.x, p.y + p.h * 0.5, p.z);
    m.castShadow = true;
    m.receiveShadow = true;
    envGroup.add(m);
  }

  // 4. Boulder Rocks (InstancedMesh: 1 draw call)
  const dummy = new THREE.Object3D();
  const colorScratch = new THREE.Color();
  if (world.rocks.length) {
    const rockGeo = new THREE.DodecahedronGeometry(1, 0);
    const rockInst = new THREE.InstancedMesh(rockGeo, MATS.rock, world.rocks.length);
    rockInst.castShadow = true;
    rockInst.receiveShadow = true;
    for (let i = 0; i < world.rocks.length; i++) {
      const r = world.rocks[i];
      dummy.position.set(r.x, r.y + r.h * 0.34, r.z);
      dummy.rotation.set(0.2, r.rot, 0.1);
      dummy.scale.set(r.r, r.h * 0.72, r.r * 0.9);
      dummy.updateMatrix();
      rockInst.setMatrixAt(i, dummy.matrix);
      const shade = 0.86 + ((i * 37) % 100) / 350;
      colorScratch.setRGB(shade, shade * 1.01, shade * 0.99);
      rockInst.setColorAt(i, colorScratch);
    }
    rockInst.instanceMatrix.needsUpdate = true;
    if (rockInst.instanceColor) rockInst.instanceColor.needsUpdate = true;
    envGroup.add(rockInst);
  }

  // 5. Pine & Broadleaf Trees (InstancedMesh: 3 draw calls total)
  const pineTrees = world.trees.filter((t) => t.kind === 'pine');
  const broadTrees = world.trees.filter((t) => t.kind !== 'pine');

  if (world.trees.length) {
    const trunkGeo = new THREE.CylinderGeometry(0.18, 0.30, 3.6, 6);
    const trunkInst = new THREE.InstancedMesh(trunkGeo, MATS.trunk, world.trees.length);
    trunkInst.castShadow = true;
    trunkInst.receiveShadow = true;
    for (let i = 0; i < world.trees.length; i++) {
      const t = world.trees[i];
      dummy.position.set(t.x, t.y + 1.75 * t.scale, t.z);
      dummy.rotation.set(0, t.rot, 0);
      dummy.scale.setScalar(t.scale);
      dummy.updateMatrix();
      trunkInst.setMatrixAt(i, dummy.matrix);
    }
    trunkInst.instanceMatrix.needsUpdate = true;
    envGroup.add(trunkInst);
  }

  if (pineTrees.length) {
    const pineConeGeo = new THREE.ConeGeometry(1.9, 4.4, 7);
    const pineInst = new THREE.InstancedMesh(pineConeGeo, MATS.pineLeaf, pineTrees.length * 2);
    pineInst.castShadow = true;
    pineInst.receiveShadow = true;
    for (let i = 0; i < pineTrees.length; i++) {
      const t = pineTrees[i];
      dummy.position.set(t.x, t.y + 4.1 * t.scale, t.z);
      dummy.rotation.set(0, t.rot, 0);
      dummy.scale.setScalar(t.scale);
      dummy.updateMatrix();
      pineInst.setMatrixAt(i * 2, dummy.matrix);

      dummy.position.set(t.x, t.y + 5.9 * t.scale, t.z);
      dummy.rotation.set(0, t.rot + 0.65, 0);
      dummy.scale.setScalar(t.scale * 0.72);
      dummy.updateMatrix();
      pineInst.setMatrixAt(i * 2 + 1, dummy.matrix);
    }
    pineInst.instanceMatrix.needsUpdate = true;
    envGroup.add(pineInst);
  }

  if (broadTrees.length) {
    const broadGeo = new THREE.IcosahedronGeometry(2.1, 1);
    const broadInst = new THREE.InstancedMesh(broadGeo, MATS.broadLeaf, broadTrees.length);
    broadInst.castShadow = true;
    broadInst.receiveShadow = true;
    for (let i = 0; i < broadTrees.length; i++) {
      const t = broadTrees[i];
      dummy.position.set(t.x, t.y + 4.4 * t.scale, t.z);
      dummy.rotation.set(0, t.rot, 0);
      dummy.scale.set(t.scale, t.scale * 0.82, t.scale);
      dummy.updateMatrix();
      broadInst.setMatrixAt(i, dummy.matrix);
    }
    broadInst.instanceMatrix.needsUpdate = true;
    envGroup.add(broadInst);
  }

  // 6. Instanced Wind-Swaying Grass Tufts (1 draw call)
  const grassGeo = new THREE.ConeGeometry(0.18, 0.75, 4);
  grassGeo.translate(0, 0.37, 0);
  const grassMat = attachWindSway(
    new THREE.MeshStandardMaterial({ color: 0x5c7538, roughness: 0.94, metalness: 0.0 }),
    0.11,
    1.85
  );
  const grassPts = [];
  let seed = 4219;
  const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 1600 && grassPts.length < 750; i++) {
    const gx = (rng() * 2 - 1) * (WORLD_HALF * 0.82);
    const gz = (rng() * 2 - 1) * (WORLD_HALF * 0.82);
    const gy = sampleTerrainHeight(gx, gz, []);
    if (gy < WATER_LEVEL + 1.05 || gy > 9.5) continue;
    if (getRoadFactor(gx, gz) > 0.18) continue;
    grassPts.push({ x: gx, y: gy - 0.05, z: gz, s: 0.75 + rng() * 0.85, r: rng() * Math.PI * 2 });
  }
  if (grassPts.length) {
    const grassInst = new THREE.InstancedMesh(grassGeo, grassMat, grassPts.length);
    grassInst.receiveShadow = true;
    for (let i = 0; i < grassPts.length; i++) {
      const p = grassPts[i];
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, p.r, 0);
      dummy.scale.set(p.s, p.s, p.s);
      dummy.updateMatrix();
      grassInst.setMatrixAt(i, dummy.matrix);
      const tint = 0.84 + rng() * 0.28;
      colorScratch.setRGB(0.88 * tint, 1.02 * tint, 0.74 * tint);
      grassInst.setColorAt(i, colorScratch);
    }
    grassInst.instanceMatrix.needsUpdate = true;
    if (grassInst.instanceColor) grassInst.instanceColor.needsUpdate = true;
    envGroup.add(grassInst);
  }

  // Optional custom map.glb overlay if dropped into client/public/assets/map.glb
  const mapGLB = getLoadedGLB('map');
  if (mapGLB) {
    envGroup.add(mapGLB.clone(true));
  }

  scene.add(envGroup);
  return envGroup;
}

export function createWeaponMesh(weaponId = 'm416') {
  const g = new THREE.Group();
  const glb = getLoadedGLB(weaponId);
  if (glb) {
    const targetLen = { p92: 0.24, vector: 0.55, ump45: 0.62, m416: 0.78, akm: 0.82, kar98k: 1.05, m24: 1.08, awm: 1.12 }[weaponId] || 0.75;
    g.add(fitGLBToTarget(glb, 'length', targetLen));
    return g;
  }
  const dark = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45, metalness: 0.55 });
  const wood = new THREE.MeshStandardMaterial({ color: 0x6b3e22, roughness: 0.78 });
  const olive = new THREE.MeshStandardMaterial({ color: 0x455a2c, roughness: 0.55, metalness: 0.2 });

  if (weaponId === 'p92') {
    const slide = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.06, 0.26), dark);
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.14, 0.07), dark);
    grip.position.set(0, -0.07, 0.07);
    grip.rotation.x = 0.2;
    g.add(slide, grip);
    return g;
  }

  const isLong = weaponId === 'kar98k' || weaponId === 'awm' || weaponId === 's1897';
  const bodyLen = isLong ? 0.82 : weaponId === 'vector' || weaponId === 'ump45' ? 0.48 : 0.62;
  const bodyMat = weaponId === 'awm' ? olive : (weaponId === 'kar98k' || weaponId === 'akm' || weaponId === 's1897') ? wood : dark;

  const body = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.10, bodyLen), bodyMat);
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, isLong ? 0.55 : 0.34, 8), dark);
  barrel.rotation.x = Math.PI * 0.5;
  barrel.position.set(0, 0.02, -bodyLen * 0.5 - (isLong ? 0.2 : 0.12));

  const mag = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.18, 0.09), dark);
  mag.position.set(0, -0.10, -0.04);
  mag.rotation.x = weaponId === 'akm' ? 0.22 : 0;

  g.add(body, barrel, mag);

  if (weaponId === 'kar98k' || weaponId === 'awm') {
    const scope = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.028, 0.32, 8), dark);
    scope.rotation.x = Math.PI * 0.5;
    scope.position.set(0, 0.09, 0.02);
    g.add(scope);
  }
  return g;
}

export function createSoldierRig(isBot = false) {
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const skinMat = new THREE.MeshStandardMaterial({ color: 0xd4a373, roughness: 0.78 });
  const clothMat = new THREE.MeshStandardMaterial({ color: isBot ? 0x5c5346 : 0x3b4d36, roughness: 0.90 });
  const pantMat = new THREE.MeshStandardMaterial({ color: isBot ? 0x3c3a37 : 0x2f3530, roughness: 0.92 });
  const bootMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.85 });

  // Legs
  const legGeo = new THREE.BoxGeometry(0.19, 0.72, 0.20);
  const leftLeg = new THREE.Mesh(legGeo, pantMat);
  leftLeg.position.set(-0.14, 0.38, 0);
  leftLeg.castShadow = true;
  const rightLeg = new THREE.Mesh(legGeo, pantMat);
  rightLeg.position.set(0.14, 0.38, 0);
  rightLeg.castShadow = true;

  const bootL = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.14, 0.27), bootMat);
  bootL.position.set(0, -0.34, -0.04);
  leftLeg.add(bootL);
  const bootR = bootL.clone();
  rightLeg.add(bootR);

  // Torso
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.58, 0.28), clothMat);
  torso.position.set(0, 1.02, 0);
  torso.castShadow = true;

  // Vest overlay (hidden until lv > 0)
  const vestMat = new THREE.MeshStandardMaterial({ color: 0x2b3036, roughness: 0.8 });
  const vest = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.44, 0.33), vestMat);
  vest.position.set(0, 0.02, 0);
  vest.visible = false;
  torso.add(vest);

  // Backpack overlay
  const bagMat = new THREE.MeshStandardMaterial({ color: 0x4b4333, roughness: 0.9 });
  const bag = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.42, 0.22), bagMat);
  bag.position.set(0, 0.04, 0.23);
  bag.visible = false;
  torso.add(bag);

  // Head
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.29, 0.30, 0.29), skinMat);
  head.position.set(0, 1.48, 0);
  head.castShadow = true;

  // Helmet overlay (lv1/2/3 color)
  const helmMat = new THREE.MeshStandardMaterial({ color: 0x3f4e34, roughness: 0.65 });
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.21, 10, 8), helmMat);
  helmet.scale.set(1, 0.92, 1.04);
  helmet.position.set(0, 0.06, 0);
  helmet.visible = false;
  head.add(helmet);

  // Arms + Weapon mount
  const armGeo = new THREE.BoxGeometry(0.14, 0.52, 0.14);
  const leftArm = new THREE.Mesh(armGeo, clothMat);
  leftArm.position.set(-0.32, 1.06, -0.08);
  leftArm.rotation.x = 0.55;
  const rightArm = new THREE.Mesh(armGeo, clothMat);
  rightArm.position.set(0.32, 1.06, -0.14);
  rightArm.rotation.x = 1.15;

  const gunMount = new THREE.Group();
  gunMount.position.set(0.24, 1.12, -0.45);
  let curGunId = 'm416';
  let gunMesh = createWeaponMesh(curGunId);
  gunMount.add(gunMesh);

  bodyPivot.add(leftLeg, rightLeg, torso, head, leftArm, rightArm, gunMount);

  // Deployable Parachute canopy
  const chute = new THREE.Group();
  chute.position.set(0, 4.1, 0);
  const canopy = new THREE.Mesh(
    new THREE.SphereGeometry(2.6, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.45),
    new THREE.MeshStandardMaterial({ color: 0xe5e7eb, side: THREE.DoubleSide, roughness: 0.85 })
  );
  canopy.scale.set(1.25, 0.65, 0.85);
  chute.add(canopy);
  const ropeMat = new THREE.LineBasicMaterial({ color: 0x1e293b });
  const ropePts = [
    new THREE.Vector3(-2.4, 0.1, 0), new THREE.Vector3(-0.2, -3.1, 0),
    new THREE.Vector3(2.4, 0.1, 0), new THREE.Vector3(0.2, -3.1, 0)
  ];
  const ropes = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(ropePts), ropeMat);
  chute.add(ropes);
  chute.visible = false;
  root.add(chute);

  return {
    root, bodyPivot, leftLeg, rightLeg, torso, head, leftArm, rightArm,
    vest, vestMat, bag, helmet, helmMat, chute, gunMount,
    setWeapon(id) {
      if (id === curGunId) return;
      curGunId = id;
      gunMount.remove(gunMesh);
      gunMesh = createWeaponMesh(id);
      gunMount.add(gunMesh);
    },
    setGear(helmLv = 0, vestLv = 0, bagLv = 0) {
      helmet.visible = helmLv > 0;
      helmMat.color.setHex(helmLv === 3 ? 0x1e293b : helmLv === 2 ? 0x4b5c34 : 0x6b705c);
      vest.visible = vestLv > 0;
      vestMat.color.setHex(vestLv === 3 ? 0x1e293b : vestLv === 2 ? 0x475569 : 0x5c5346);
      bag.visible = bagLv > 0;
    },
    animate(dt, speed, stance, chuteOpen, time) {
      chute.visible = chuteOpen;
      if (stance === 'prone') {
        bodyPivot.rotation.x = -Math.PI * 0.48;
        bodyPivot.position.y = 0.28;
      } else if (stance === 'crouch') {
        bodyPivot.rotation.x = 0.16;
        bodyPivot.position.y = -0.34;
      } else {
        bodyPivot.rotation.x = 0;
        bodyPivot.position.y = 0;
      }
      if (speed > 0.4 && stance !== 'prone') {
        const swing = Math.sin(time * (speed > 6 ? 12 : 8.5)) * Math.min(0.65, speed * 0.08);
        leftLeg.rotation.x = swing;
        rightLeg.rotation.x = -swing;
        leftArm.rotation.x = 0.55 - swing * 0.25;
      } else {
        leftLeg.rotation.x *= 0.85;
        rightLeg.rotation.x *= 0.85;
      }
    }
  };
}

export function createVehicleMesh(kind = 'uaz') {
  const g = new THREE.Group();
  const isUaz = kind === 'uaz';
  const bodyColor = isUaz ? 0x4a573e : 0xb45309;
  const chassisMat = new THREE.MeshStandardMaterial({ color: bodyColor, roughness: 0.65, metalness: 0.22 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1e2428, roughness: 0.8 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x93c5fd, transparent: true, opacity: 0.45, roughness: 0.2 });

  const w = isUaz ? 2.15 : 1.95;
  const l = isUaz ? 4.35 : 3.65;
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(w, 0.85, l), chassisMat);
  chassis.position.y = 0.78;
  chassis.castShadow = true;
  chassis.receiveShadow = true;
  g.add(chassis);

  if (isUaz) {
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(w - 0.14, 0.92, l * 0.62), chassisMat);
    cabin.position.set(0, 1.56, 0.35);
    cabin.castShadow = true;
    g.add(cabin);
    const wind = new THREE.Mesh(new THREE.BoxGeometry(w - 0.34, 0.56, 0.12), glassMat);
    wind.position.set(0, 1.55, -l * 0.31 + 0.32);
    g.add(wind);
  } else {
    // Open-frame Buggy roll cage
    const barL = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.95, 1.9), darkMat);
    barL.position.set(-w * 0.42, 1.55, 0.1);
    const barR = barL.clone();
    barR.position.x = w * 0.42;
    const roof = new THREE.Mesh(new THREE.BoxGeometry(w * 0.88, 0.10, 1.9), darkMat);
    roof.position.set(0, 2.02, 0.1);
    g.add(barL, barR, roof);
  }

  // Headlights
  const hlMat = new THREE.MeshBasicMaterial({ color: 0xfef9c3 });
  const hlL = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.18, 0.08), hlMat);
  hlL.position.set(-w * 0.33, 0.85, -l * 0.5 - 0.02);
  const hlR = hlL.clone(); hlR.position.x = w * 0.33;
  g.add(hlL, hlR);

  // 4 Wheels
  const wheelGeo = new THREE.CylinderGeometry(0.46, 0.46, 0.34, 12);
  wheelGeo.rotateZ(Math.PI * 0.5);
  const wheels = [];
  const positions = [
    [-w * 0.52, 0.46, -l * 0.34],
    [ w * 0.52, 0.46, -l * 0.34],
    [-w * 0.52, 0.46,  l * 0.34],
    [ w * 0.52, 0.46,  l * 0.34]
  ];
  for (const [px, py, pz] of positions) {
    const wh = new THREE.Mesh(wheelGeo, darkMat);
    wh.position.set(px, py, pz);
    wh.castShadow = true;
    g.add(wh);
    wheels.push(wh);
  }

  g.userData.wheels = wheels;
  g.userData.chassisMat = chassisMat;
  return g;
}

export function createPlaneMesh(isAirdrop = false) {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: isAirdrop ? 0x64748b : 0x4b5563, roughness: 0.55, metalness: 0.4 });
  const fuselage = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.8, 17), mat);
  const wings = new THREE.Mesh(new THREE.BoxGeometry(24, 0.5, 3.6), mat);
  wings.position.set(0, 0.9, -1.0);
  const tailFin = new THREE.Mesh(new THREE.BoxGeometry(0.45, 4.2, 3.2), mat);
  tailFin.position.set(0, 2.6, 7.2);
  const tailWing = new THREE.Mesh(new THREE.BoxGeometry(8.5, 0.35, 2.2), mat);
  tailWing.position.set(0, 1.0, 7.6);
  g.add(fuselage, wings, tailFin, tailWing);
  return g;
}

export function createAirdropCrateMesh() {
  const g = new THREE.Group();
  const box = new THREE.Mesh(
    new THREE.BoxGeometry(1.75, 1.5, 1.75),
    new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.55 })
  );
  const lid = new THREE.Mesh(
    new THREE.BoxGeometry(1.85, 0.35, 1.85),
    new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.55 })
  );
  lid.position.y = 0.72;
  g.add(box, lid);

  const chute = new THREE.Mesh(
    new THREE.SphereGeometry(3.6, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.45),
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, side: THREE.DoubleSide })
  );
  chute.position.y = 4.6;
  chute.name = 'chute';
  g.add(chute);
  return g;
}

export function createLootMesh(item) {
  const g = new THREE.Group();
  let color = 0xf8fafc;
  let core;

  if (item.kind === 'weapon') {
    core = createWeaponMesh(item.itemId);
    core.scale.setScalar(1.35);
    core.position.y = 0.32;
    color = 0xf59e0b;
  } else if (item.kind === 'ammo') {
    core = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.24, 0.24), new THREE.MeshStandardMaterial({ color: 0x84cc16, roughness: 0.6 }));
    core.position.y = 0.16;
    color = 0x84cc16;
  } else if (item.kind === 'helmet') {
    core = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), new THREE.MeshStandardMaterial({ color: item.level === 3 ? 0x334155 : item.level === 2 ? 0x4b5c34 : 0x71717a }));
    core.position.y = 0.22;
    color = item.level === 3 ? 0xf59e0b : 0x38bdf8;
  } else if (item.kind === 'vest') {
    core = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.38, 0.20), new THREE.MeshStandardMaterial({ color: item.level === 3 ? 0x1e293b : 0x475569 }));
    core.position.y = 0.26;
    color = item.level === 3 ? 0xf59e0b : 0x38bdf8;
  } else if (item.kind === 'bag') {
    core = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.42, 0.22), new THREE.MeshStandardMaterial({ color: 0x6b5b43 }));
    core.position.y = 0.24;
    color = 0xa78bfa;
  } else if (item.kind === 'med') {
    core = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.24, 0.30), new THREE.MeshStandardMaterial({ color: item.itemId === 'energydrink' ? 0x38bdf8 : item.itemId === 'painkiller' ? 0xf59e0b : 0x22c55e }));
    core.position.y = 0.18;
    color = 0x22c55e;
  } else if (item.kind === 'scope') {
    core = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.10, 0.34, 10), new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.7, roughness: 0.3 }));
    core.rotation.z = Math.PI * 0.5;
    core.position.y = 0.24;
    color = 0xc084fc;
  } else {
    core = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 8), new THREE.MeshStandardMaterial({ color: item.itemId === 'smoke' ? 0x94a3b8 : 0x4d7c0f }));
    core.position.y = 0.20;
    color = 0xfde047;
  }

  // Subtle glowing base ring so loot pops crisply off floors
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.34, 0.44, 16),
    new THREE.MeshBasicMaterial({ color: item.fromAirdrop ? 0xef4444 : color, side: THREE.DoubleSide, transparent: true, opacity: 0.65 })
  );
  ring.rotation.x = -Math.PI * 0.5;
  ring.position.y = 0.04;
  g.add(core, ring);
  g.userData.core = core;
  return g;
}

export function createDeathCrateMesh() {
  const g = new THREE.Group();
  const box = new THREE.Mesh(
    new THREE.BoxGeometry(0.95, 0.52, 0.65),
    new THREE.MeshStandardMaterial({ color: 0x6b4c2e, roughness: 0.88 })
  );
  box.position.y = 0.26;
  box.castShadow = true;
  const trim = new THREE.Mesh(
    new THREE.BoxGeometry(1.0, 0.08, 0.7),
    new THREE.MeshStandardMaterial({ color: 0x1e293b })
  );
  trim.position.y = 0.52;
  g.add(box, trim);
  return g;
}
