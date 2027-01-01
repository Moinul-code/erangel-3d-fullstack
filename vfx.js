// EffekseerForWebGL integration wrapper + rich procedural Three.js combat VFX
export class VFXManager {
  constructor(renderer, scene) {
    this.renderer = renderer;
    this.scene = scene;
    this.ctx = null;
    this.effects = new Map();
    this.particles = [];
    this.tracers = [];
    this.flashes = [];
    this.smokeClouds = [];
    this.craterDecals = [];
    this.redSmokeTimers = [];
  }

  async tryInitEffekseer(wasmUrl = '/effekseer/effekseer.wasm', effectMap = {}) {
    if (typeof window.effekseer === 'undefined') return false;
    return new Promise(resolve => {
      window.effekseer.initRuntime(wasmUrl, () => {
        this.ctx = window.effekseer.createContext();
        this.ctx.init(this.renderer.getContext());
        for (const [name, url] of Object.entries(effectMap)) {
          this.effects.set(name, this.ctx.loadEffect(url, 1.0));
        }
        resolve(true);
      });
    });
  }

  spawnMuzzleFlash(THREE, x, y, z) {
    const light = new THREE.PointLight(0xffb347, 5, 11);
    light.position.set(x, y, z);
    this.scene.add(light);
    this.flashes.push({ light, life: 0.055 });
  }

  spawnTracer(THREE, origin, dir, length = 42, color = 0xfef08a) {
    const len = Math.hypot(dir.x, dir.y, dir.z) || 1;
    const end = new THREE.Vector3(
      origin.x + (dir.x / len) * length,
      origin.y + (dir.y / len) * length,
      origin.z + (dir.z / len) * length
    );
    const geo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(origin.x, origin.y, origin.z),
      end
    ]);
    const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.85 });
    const line = new THREE.Line(geo, mat);
    this.scene.add(line);
    this.tracers.push({ line, life: 0.075, maxLife: 0.075 });
  }

  spawnImpact(THREE, x, y, z, kind = 'dirt') {
    const color = kind === 'blood' ? 0xb91c1c : kind === 'metal' ? 0xfbbf24 : kind === 'wall' ? 0xd6d3d1 : 0x785a3a;
    const count = kind === 'blood' ? 7 : 5;
    const geo = new THREE.SphereGeometry(kind === 'blood' ? 0.09 : 0.08, 5, 5);
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9 }));
      m.position.set(x, y, z);
      this.scene.add(m);
      this.particles.push({
        m,
        vx: (Math.random() - 0.5) * 6.5,
        vy: 1.5 + Math.random() * 4.5,
        vz: (Math.random() - 0.5) * 6.5,
        grav: kind === 'blood' ? 12 : 16,
        life: 0.34, maxLife: 0.34, grow: 0.5
      });
    }
  }

  spawnExplosion(THREE, x, y, z, radius = 10) {
    if (this.ctx && this.effects.has('explosion')) {
      const handle = this.ctx.play(this.effects.get('explosion'));
      handle.setLocation(x, y, z);
    }

    // Dynamic blast flash
    const light = new THREE.PointLight(0xff7722, 16, radius * 4);
    light.position.set(x, y + 2, z);
    this.scene.add(light);
    this.flashes.push({ light, life: 0.25 });

    // Expanding shockwave ring
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.4, 1.1, 24),
      new THREE.MeshBasicMaterial({ color: 0xfde047, side: THREE.DoubleSide, transparent: true, opacity: 0.8 })
    );
    ring.rotation.x = -Math.PI * 0.5;
    ring.position.set(x, y + 0.25, z);
    this.scene.add(ring);
    this.particles.push({ m: ring, vx: 0, vy: 0, vz: 0, grav: 0, life: 0.42, maxLife: 0.42, grow: 14, isRing: true });

    // Scorched crater decal
    const scorch = new THREE.Mesh(
      new THREE.CircleGeometry(Math.min(5.2, radius * 0.48), 18),
      new THREE.MeshBasicMaterial({ color: 0x1c1917, transparent: true, opacity: 0.55, depthWrite: false })
    );
    scorch.rotation.x = -Math.PI * 0.5;
    scorch.position.set(x, y + 0.08, z);
    this.scene.add(scorch);
    this.craterDecals.push(scorch);
    if (this.craterDecals.length > 30) {
      const old = this.craterDecals.shift();
      this.scene.remove(old);
    }

    // Fireball & rising smoke debris
    const fireGeo = new THREE.DodecahedronGeometry(0.65, 0);
    for (let i = 0; i < 20; i++) {
      const isFire = i < 11;
      const mat = new THREE.MeshBasicMaterial({
        color: isFire ? (i % 2 === 0 ? 0xf97316 : 0xfacc15) : 0x374151,
        transparent: true, opacity: 0.92
      });
      const m = new THREE.Mesh(fireGeo, mat);
      m.position.set(x, y + 0.5, z);
      this.scene.add(m);
      this.particles.push({
        m,
        vx: (Math.random() - 0.5) * (isFire ? 15 : 9),
        vy: (isFire ? 5 : 7) + Math.random() * 11,
        vz: (Math.random() - 0.5) * (isFire ? 15 : 9),
        grav: isFire ? 14 : -2,
        life: isFire ? 0.55 : 1.25,
        maxLife: isFire ? 0.55 : 1.25,
        grow: isFire ? 1.8 : 2.6
      });
    }
  }

  spawnSmokeCloud(THREE, x, y, z, radius = 7.2, duration = 18, color = 0xdbe2e8) {
    const group = new THREE.Group();
    group.position.set(x, y, z);
    const geo = new THREE.IcosahedronGeometry(1.9, 1);
    const mat = new THREE.MeshStandardMaterial({ color, transparent: true, opacity: 0.62, roughness: 1.0, depthWrite: false });
    for (let i = 0; i < 10; i++) {
      const puff = new THREE.Mesh(geo, mat);
      const a = (i / 10) * Math.PI * 2;
      const r = (i === 0 ? 0 : 1.8 + Math.random() * radius * 0.45);
      puff.position.set(Math.cos(a) * r, 0.8 + Math.random() * 2.4, Math.sin(a) * r);
      puff.scale.setScalar(1.0 + Math.random() * 0.8);
      group.add(puff);
    }
    this.scene.add(group);
    this.smokeClouds.push({ group, mat, life: duration, maxLife: duration, age: 0 });
  }

  spawnRedSmokePuff(THREE, x, y, z) {
    const geo = new THREE.IcosahedronGeometry(0.65, 0);
    const mat = new THREE.MeshBasicMaterial({ color: 0xdc2626, transparent: true, opacity: 0.55, depthWrite: false });
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x + (Math.random() - 0.5) * 0.4, y + 1.0, z + (Math.random() - 0.5) * 0.4);
    this.scene.add(m);
    this.particles.push({ m, vx: 0.8, vy: 5.5, vz: 0.4, grav: -0.5, life: 2.2, maxLife: 2.2, grow: 2.4 });
  }

  clearCraterDecals() {
    for (const d of this.craterDecals) this.scene.remove(d);
    this.craterDecals = [];
  }

  update(dt, camera) {
    if (this.ctx) {
      this.ctx.update(dt * 60);
      this.ctx.setProjectionMatrix(camera.projectionMatrix.elements);
      this.ctx.setCameraMatrix(camera.matrixWorldInverse.elements);
      this.ctx.draw();
      this.renderer.resetState();
    }

    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i];
      f.life -= dt;
      if (f.life <= 0) { this.scene.remove(f.light); this.flashes.splice(i, 1); }
    }

    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i];
      t.life -= dt;
      t.line.material.opacity = Math.max(0, t.life / t.maxLife);
      if (t.life <= 0) {
        this.scene.remove(t.line);
        t.line.geometry.dispose();
        t.line.material.dispose();
        this.tracers.splice(i, 1);
      }
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.isRing) {
        const s = 1 + (1 - p.life / p.maxLife) * p.grow;
        p.m.scale.setScalar(s);
      } else {
        p.vy -= p.grav * dt;
        p.m.position.x += p.vx * dt;
        p.m.position.y += p.vy * dt;
        p.m.position.z += p.vz * dt;
        const t = 1 - p.life / p.maxLife;
        p.m.scale.setScalar(1 + t * p.grow);
      }
      p.m.material.opacity = Math.max(0, (p.life / p.maxLife) * 0.9);
      if (p.life <= 0) {
        this.scene.remove(p.m);
        p.m.material.dispose();
        this.particles.splice(i, 1);
      }
    }

    for (let i = this.smokeClouds.length - 1; i >= 0; i--) {
      const sc = this.smokeClouds[i];
      sc.age += dt;
      sc.life -= dt;
      const grow = Math.min(1, sc.age / 1.4);
      sc.group.scale.setScalar(0.35 + grow * 0.85);
      sc.mat.opacity = Math.min(0.62, (sc.life / 3) * 0.62) * Math.min(1, sc.age / 0.8);
      if (sc.life <= 0) {
        this.scene.remove(sc.group);
        sc.mat.dispose();
        this.smokeClouds.splice(i, 1);
      }
    }
  }
}
