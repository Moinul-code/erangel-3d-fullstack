// Tactical PUBG HUD, live compass, minimap/fullmap, scope SVG reticles, kill feed & inventory UI
import { WORLD_SIZE, WORLD_HALF, WATER_LEVEL, POI_LIST, ROAD_SEGMENTS, sampleTerrainHeight } from '../../shared/terrain.js';
import { WEAPONS, SCOPES, MEDS } from '../../shared/weapons.js';

export class UIController {
  constructor() {
    this.el = {
      titleScreen: document.getElementById('titleScreen'),
      nameInput: document.getElementById('nameInput'),
      btnPlay: document.getElementById('btnPlay'),
      pillJolt: document.getElementById('pillJolt'),
      pillRecast: document.getElementById('pillRecast'),
      hudRoot: document.getElementById('hudRoot'),
      compassCanvas: document.getElementById('compassCanvas'),
      aliveNum: document.getElementById('aliveNum'),
      killsNum: document.getElementById('killsNum'),
      zoneBanner: document.getElementById('zoneBanner'),
      killFeed: document.getElementById('killFeed'),
      bannerMsg: document.getElementById('bannerMsg'),
      reticle: document.getElementById('reticle'),
      chTop: document.getElementById('chTop'),
      chBottom: document.getElementById('chBottom'),
      chLeft: document.getElementById('chLeft'),
      chRight: document.getElementById('chRight'),
      hitmarker: document.getElementById('hitmarker'),
      scopeOverlay: document.getElementById('scopeOverlay'),
      zoneVignette: document.getElementById('zoneVignette'),
      flashOverlay: document.getElementById('flashOverlay'),
      dmgArc: document.getElementById('dmgArc'),
      actionBar: document.getElementById('actionBar'),
      actionLabel: document.getElementById('actionLabel'),
      actionFill: document.getElementById('actionFill'),
      interactPrompt: document.getElementById('interactPrompt'),
      flightHud: document.getElementById('flightHud'),
      flightMode: document.getElementById('flightMode'),
      flightAlt: document.getElementById('flightAlt'),
      flightHint: document.getElementById('flightHint'),
      vehicleHud: document.getElementById('vehicleHud'),
      vehName: document.getElementById('vehName'),
      vehSpeed: document.getElementById('vehSpeed'),
      vehHpFill: document.getElementById('vehHpFill'),
      wName: document.getElementById('wName'),
      wMeta: document.getElementById('wMeta'),
      camBadge: document.getElementById('camBadge'),
      wAmmo: document.getElementById('wAmmo'),
      wRes: document.getElementById('wRes'),
      badgeHelm: document.getElementById('badgeHelm'),
      badgeVest: document.getElementById('badgeVest'),
      badgeBag: document.getElementById('badgeBag'),
      boostFill: document.getElementById('boostFill'),
      hpFill: document.getElementById('hpFill'),
      hpText: document.getElementById('hpText'),
      slot0: document.getElementById('slot0'),
      slot1: document.getElementById('slot1'),
      slot2: document.getElementById('slot2'),
      slotG: document.getElementById('slotG'),
      minimapCanvas: document.getElementById('minimapCanvas'),
      poiLabel: document.getElementById('poiLabel'),
      zoneDistLabel: document.getElementById('zoneDistLabel'),
      fullMapModal: document.getElementById('fullMapModal'),
      fullMapCanvas: document.getElementById('fullMapCanvas'),
      invModal: document.getElementById('invModal'),
      invNearby: document.getElementById('invNearby'),
      invLoadout: document.getElementById('invLoadout'),
      pauseModal: document.getElementById('pauseModal'),
      endScreen: document.getElementById('endScreen'),
      endKicker: document.getElementById('endKicker'),
      endTitle: document.getElementById('endTitle'),
      endRank: document.getElementById('endRank'),
      stKills: document.getElementById('stKills'),
      stDmg: document.getElementById('stDmg'),
      stHs: document.getElementById('stHs'),
      stTime: document.getElementById('stTime'),
      stDist: document.getElementById('stDist')
    };

    this.killFeedItems = [];
    this.gunshotPings = [];
    this.bannerTimer = 0;
    this.hitTimer = 0;
    this.dmgTimer = 0;
    this.flashAlpha = 0;

    // Pre-bake base Erangel minimap texture once (super crisp & 0 FPS cost per frame!)
    this.baseMapCanvas = document.createElement('canvas');
    this.baseMapCanvas.width = 256;
    this.baseMapCanvas.height = 256;
  }

  bakeBaseMap(world) {
    const c = this.baseMapCanvas;
    const ctx = c.getContext('2d');
    const size = c.width;
    const img = ctx.createImageData(size, size);
    const d = img.data;

    for (let py = 0; py < size; py++) {
      const wz = -WORLD_HALF + (py / size) * WORLD_SIZE;
      for (let px = 0; px < size; px++) {
        const wx = -WORLD_HALF + (px / size) * WORLD_SIZE;
        const h = sampleTerrainHeight(wx, wz);
        const i = (py * size + px) * 4;
        if (h < WATER_LEVEL) {
          d[i] = 35; d[i + 1] = 74; d[i + 2] = 98; d[i + 3] = 255;
        } else if (h < WATER_LEVEL + 1.0) {
          d[i] = 176; d[i + 1] = 158; d[i + 2] = 114; d[i + 3] = 255;
        } else {
          const shade = Math.max(-16, Math.min(28, h * 2.2));
          d[i] = 88 + shade;
          d[i + 1] = 108 + shade;
          d[i + 2] = 62 + shade * 0.6;
          d[i + 3] = 255;
        }
      }
    }
    ctx.putImageData(img, 0, 0);

    const toPx = (wx, wz) => [
      ((wx + WORLD_HALF) / WORLD_SIZE) * size,
      ((wz + WORLD_HALF) / WORLD_SIZE) * size
    ];

    // Roads
    ctx.strokeStyle = 'rgba(205, 190, 155, 0.72)';
    ctx.lineWidth = 3;
    for (const s of ROAD_SEGMENTS) {
      const [x1, y1] = toPx(s.x1, s.z1);
      const [x2, y2] = toPx(s.x2, s.z2);
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    }

    // Buildings footprints
    ctx.fillStyle = 'rgba(220, 210, 185, 0.9)';
    for (const b of world.buildings) {
      const [bx, by] = toPx(b.cx, b.cz);
      const bw = Math.max(2, (b.w / WORLD_SIZE) * size);
      const bd = Math.max(2, (b.d / WORLD_SIZE) * size);
      ctx.fillRect(bx - bw * 0.5, by - bd * 0.5, bw, bd);
    }

    // Containers
    ctx.fillStyle = '#60a5fa';
    for (const k of world.containers) {
      const [kx, ky] = toPx(k.x, k.z);
      ctx.fillRect(kx - 2, ky - 1, 4, 2);
    }
  }

  setServerBadges(jolt, recast) {
    this.el.pillJolt.textContent = jolt ? 'JOLT WASM ✓' : 'JOLT FALLBACK';
    this.el.pillJolt.classList.toggle('ok', Boolean(jolt));
    this.el.pillRecast.textContent = recast ? 'RECAST NAV ✓' : 'RECAST FALLBACK';
    this.el.pillRecast.classList.toggle('ok', Boolean(recast));
  }

  showHUD() {
    this.el.titleScreen.classList.add('hidden');
    this.el.endScreen.classList.add('hidden');
    this.el.hudRoot.classList.remove('hidden');
  }

  showBanner(text, isRed = false, dur = 3.2) {
    this.el.bannerMsg.textContent = text;
    this.el.bannerMsg.classList.toggle('red', isRed);
    this.el.bannerMsg.classList.add('show');
    this.bannerTimer = dur;
  }

  triggerHitmarker(isHeadshot = false, isKill = false) {
    const color = isKill ? '#ef4444' : isHeadshot ? '#f59e0b' : '#ffffff';
    const path = this.el.hitmarker.querySelector('path');
    if (path) path.setAttribute('stroke', color);
    this.el.hitmarker.style.opacity = '1';
    this.hitTimer = isKill ? 0.24 : 0.14;
  }

  triggerDamageDir(angleRad) {
    const deg = (angleRad * 180) / Math.PI;
    this.el.dmgArc.style.transform = `translate(-50%, -50%) rotate(${deg}deg)`;
    this.el.dmgArc.style.opacity = '1';
    this.dmgTimer = 0.65;
  }

  triggerFlash(strength = 1.0) {
    this.flashAlpha = Math.max(this.flashAlpha, strength);
  }

  addKillFeed(entry, myId) {
    this.killFeedItems.unshift({ entry, age: 0 });
    if (this.killFeedItems.length > 5) this.killFeedItems.pop();
    this.renderKillFeed(myId);
  }

  renderKillFeed(myId) {
    this.el.killFeed.innerHTML = this.killFeedItems.map(({ entry }) => {
      const mine = entry.killerId === myId || entry.victimId === myId;
      const hs = entry.hs ? '<span class="kf-hs">HS</span>' : '';
      return `<div class="kf-row ${mine ? 'mine' : ''}">${entry.killer}<span class="kf-wpn">${hs}[${entry.weapon}]</span>${entry.victim}</div>`;
    }).join('');
  }

  addGunshotPing(x, z) {
    this.gunshotPings.push({ x, z, life: 1.6 });
  }

  updateTimers(dt, myId) {
    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) this.el.bannerMsg.classList.remove('show');
    }
    if (this.hitTimer > 0) {
      this.hitTimer -= dt;
      if (this.hitTimer <= 0) this.el.hitmarker.style.opacity = '0';
    }
    if (this.dmgTimer > 0) {
      this.dmgTimer -= dt;
      if (this.dmgTimer <= 0) this.el.dmgArc.style.opacity = '0';
    }
    if (this.flashAlpha > 0) {
      this.flashAlpha = Math.max(0, this.flashAlpha - dt * 0.42);
      this.el.flashOverlay.style.opacity = String(this.flashAlpha);
    }
    for (let i = this.gunshotPings.length - 1; i >= 0; i--) {
      this.gunshotPings[i].life -= dt;
      if (this.gunshotPings[i].life <= 0) this.gunshotPings.splice(i, 1);
    }
    let changed = false;
    for (let i = this.killFeedItems.length - 1; i >= 0; i--) {
      this.killFeedItems[i].age += dt;
      if (this.killFeedItems[i].age > 7) { this.killFeedItems.splice(i, 1); changed = true; }
    }
    if (changed) this.renderKillFeed(myId);
  }

  updateScopeOverlay(isAds, scopeId) {
    const showScope = isAds && scopeId && scopeId !== 'iron';
    this.el.scopeOverlay.classList.toggle('hidden', !showScope);
    this.el.reticle.classList.toggle('hidden', showScope);
    if (!showScope) return;

    if (scopeId === 'reddot') {
      this.el.scopeOverlay.innerHTML = `
        <circle cx="500" cy="500" r="190" fill="none" stroke="rgba(12,15,14,0.85)" stroke-width="26"/>
        <circle cx="500" cy="500" r="5" fill="#ef4444"/>
      `;
    } else if (scopeId === 'scope2x') {
      this.el.scopeOverlay.innerHTML = `
        <circle cx="500" cy="500" r="240" fill="none" stroke="rgba(0,0,0,0.82)" stroke-width="64"/>
        <circle cx="500" cy="500" r="18" fill="none" stroke="#84cc16" stroke-width="2.5"/>
        <circle cx="500" cy="500" r="3" fill="#84cc16"/>
      `;
    } else if (scopeId === 'scope4x') {
      this.el.scopeOverlay.innerHTML = `
        <path d="M0 0 H1000 V1000 H0 Z M500 220 A280 280 0 1 0 499.9 220 Z" fill="rgba(5,7,6,0.92)" fill-rule="evenodd"/>
        <line x1="220" y1="500" x2="780" y2="500" stroke="#111" stroke-width="2.5"/>
        <line x1="500" y1="500" x2="500" y2="780" stroke="#111" stroke-width="3"/>
        <polygon points="500,492 490,512 510,512" fill="#ef4444"/>
        <line x1="486" y1="540" x2="514" y2="540" stroke="#111" stroke-width="2"/>
        <line x1="490" y1="580" x2="510" y2="580" stroke="#111" stroke-width="2"/>
      `;
    } else {
      // 8x Mil-Dot sniper scope
      this.el.scopeOverlay.innerHTML = `
        <path d="M0 0 H1000 V1000 H0 Z M500 200 A300 300 0 1 0 499.9 200 Z" fill="rgba(3,5,4,0.96)" fill-rule="evenodd"/>
        <line x1="200" y1="500" x2="800" y2="500" stroke="#111" stroke-width="2"/>
        <line x1="500" y1="200" x2="500" y2="800" stroke="#111" stroke-width="2"/>
        <circle cx="500" cy="500" r="3" fill="#ef4444"/>
        <circle cx="500" cy="540" r="2.2" fill="#111"/>
        <circle cx="500" cy="580" r="2.2" fill="#111"/>
        <circle cx="500" cy="620" r="2.2" fill="#111"/>
        <circle cx="460" cy="500" r="2.2" fill="#111"/>
        <circle cx="540" cy="500" r="2.2" fill="#111"/>
      `;
    }
  }

  updateCrosshairSpread(spreadPx) {
    const off = Math.round(Math.max(4, Math.min(18, spreadPx)));
    this.el.chTop.style.top = `${12 - off}px`;
    this.el.chBottom.style.bottom = `${12 - off}px`;
    this.el.chLeft.style.left = `${12 - off}px`;
    this.el.chRight.style.right = `${12 - off}px`;
  }

  updateHUD({ player, inv, zone, aliveCount, kills, camMode, action, prompt, vehicle, redZone, airdrops }) {
    this.el.aliveNum.textContent = String(aliveCount);
    this.el.killsNum.textContent = String(kills);

    // Zone banner
    if (zone) {
      const sec = Math.max(0, Math.ceil(zone.shrinking ? (zone.r - zone.tr) / Math.max(0.5, zone.speed) : zone.wait));
      const m = Math.floor(sec / 60);
      const s = String(sec % 60).padStart(2, '0');
      this.el.zoneBanner.textContent = zone.shrinking ? `SHRINKING · P${zone.phase} · ${m}:${s}` : `PHASE ${zone.phase} · ${m}:${s}`;
      const outside = Math.hypot(player.x - zone.x, player.z - zone.z) > zone.r;
      this.el.zoneBanner.classList.toggle('danger', outside || zone.shrinking);
      this.el.zoneVignette.classList.toggle('active', outside && player.mode !== 'plane');
      const dNext = Math.round(Math.hypot(player.x - zone.tx, player.z - zone.tz) - zone.tr);
      this.el.zoneDistLabel.textContent = dNext > 0 ? `${dNext}m TO ZONE` : 'INSIDE SAFE';
    }

    // Nearest POI
    let nearPoi = 'ERANGEL';
    let nearD = 42;
    for (const p of POI_LIST) {
      const d = Math.hypot(player.x - p.x, player.z - p.z);
      if (d < nearD) { nearD = d; nearPoi = p.name; }
    }
    this.el.poiLabel.textContent = nearPoi;

    // Health & Boost
    const hp = Math.max(0, Math.round(player.hp));
    this.el.hpFill.style.width = `${hp}%`;
    this.el.hpFill.classList.toggle('warn', hp <= 55 && hp > 25);
    this.el.hpFill.classList.toggle('crit', hp <= 25);
    this.el.hpText.textContent = String(hp);
    this.el.boostFill.style.width = `${Math.max(0, Math.min(100, Math.round(player.boost)))}%`;

    // Gear badges
    const setBadge = (el, lv, ch) => {
      el.className = `gear-badge ${lv > 0 ? `lv${lv}` : ''}`;
      el.textContent = lv > 0 ? `${ch}${lv}` : ch;
    };
    setBadge(this.el.badgeHelm, inv.helmLv, 'H');
    setBadge(this.el.badgeVest, inv.vestLv, 'V');
    setBadge(this.el.badgeBag, inv.bagLv, 'B');

    // Weapon & Slots
    const slot = inv.weapons[inv.activeSlot] || inv.weapons[2];
    if (slot) {
      const w = WEAPONS[slot.id];
      const sc = SCOPES[slot.scope || 'iron'];
      this.el.wName.textContent = w.name;
      this.el.wMeta.textContent = `${slot.auto ? 'AUTO' : 'SEMI'} · ${sc ? sc.label : 'IRON'}`;
      this.el.wAmmo.textContent = String(slot.mag);
      this.el.wRes.textContent = `/ ${inv.ammo[w.ammoType] || 0}`;
    }
    this.el.camBadge.textContent = camMode.toUpperCase();

    [0, 1, 2].forEach(i => {
      const el = this.el[`slot${i}`];
      const wSlot = inv.weapons[i];
      el.textContent = `${i + 1} ${wSlot ? WEAPONS[wSlot.id].name : '—'}`;
      el.classList.toggle('active', inv.activeSlot === i);
    });
    this.el.slotG.textContent = `G:${inv.throwables.frag || 0} · 5:${inv.throwables.smoke || 0} · 6:${inv.throwables.flash || 0}`;

    // Flight / Parachute HUD
    const flying = player.mode === 'plane' || player.mode === 'chute';
    this.el.flightHud.classList.toggle('hidden', !flying);
    if (flying) {
      this.el.flightMode.textContent = player.mode === 'plane' ? 'C-130 FLIGHT' : (player.chuteOpen ? 'PARACHUTING' : 'FREEFALL');
      this.el.flightAlt.textContent = `${Math.max(0, Math.round(player.y))}m`;
      this.el.flightHint.textContent = player.mode === 'plane' ? 'PRESS [F] TO JUMP' : (player.chuteOpen ? 'STEER TO POI' : '[SPACE] OPEN CHUTE');
    }

    // Vehicle HUD
    this.el.vehicleHud.classList.toggle('hidden', !vehicle);
    if (vehicle) {
      this.el.vehName.textContent = vehicle.kind.toUpperCase();
      this.el.vehSpeed.textContent = String(Math.round(Math.abs(vehicle.speed) * 3.6));
      this.el.vehHpFill.style.width = `${Math.max(0, (vehicle.hp / vehicle.maxHp) * 100)}%`;
    }

    // Action progress (reload / heal)
    if (action) {
      this.el.actionBar.classList.remove('hidden');
      this.el.actionLabel.textContent = action.label;
      this.el.actionFill.style.width = `${Math.max(0, Math.min(100, action.pct * 100))}%`;
    } else {
      this.el.actionBar.classList.add('hidden');
    }

    // Interact prompt
    if (prompt) {
      this.el.interactPrompt.classList.remove('hidden');
      this.el.interactPrompt.innerHTML = `<span>[F]</span> ${prompt}`;
    } else {
      this.el.interactPrompt.classList.add('hidden');
    }

    this.drawCompass(player.yaw, zone, airdrops, player);
    this.drawMap(this.el.minimapCanvas, { player, zone, redZone, airdrops }, false);
    if (!this.el.fullMapModal.classList.contains('hidden')) {
      this.drawMap(this.el.fullMapCanvas, { player, zone, redZone, airdrops }, true);
    }
  }

  drawCompass(yaw, zone, airdrops, player) {
    const c = this.el.compassCanvas;
    const ctx = c.getContext('2d');
    const w = c.width, h = c.height;
    ctx.clearRect(0, 0, w, h);

    // Three.js camera facing -Z at yaw=0 -> heading 0 = North (-Z), 90 = East (+X)
    const heading = ((-yaw * 180) / Math.PI % 360 + 360) % 360;
    const pxPerDeg = 2.6;
    const labels = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let deg = Math.floor(heading - 85); deg <= Math.ceil(heading + 85); deg++) {
      if (deg % 5 !== 0) continue;
      const norm = ((deg % 360) + 360) % 360;
      const x = w * 0.5 + (deg - heading) * pxPerDeg;
      if (x < -10 || x > w + 10) continue;
      const isCard = labels[norm] !== undefined;
      ctx.strokeStyle = isCard ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.32)';
      ctx.beginPath();
      ctx.moveTo(x, h - (isCard ? 10 : 6));
      ctx.lineTo(x, h);
      ctx.stroke();
      if (isCard) {
        ctx.fillStyle = norm === 0 ? '#f2a900' : '#f4f5f0';
        ctx.font = 'bold 13px "Barlow Condensed", sans-serif';
        ctx.fillText(labels[norm], x, 13);
      } else if (norm % 15 === 0) {
        ctx.fillStyle = 'rgba(255,255,255,0.58)';
        ctx.font = '11px "Barlow Condensed", sans-serif';
        ctx.fillText(String(norm), x, 13);
      }
    }

    // Airdrop indicator on compass
    if (airdrops && airdrops.length) {
      for (const drop of airdrops) {
        const ang = (Math.atan2(drop.x - player.x, -(drop.z - player.z)) * 180) / Math.PI;
        let diff = ((ang - heading + 540) % 360) - 180;
        if (Math.abs(diff) < 78) {
          const x = w * 0.5 + diff * pxPerDeg;
          ctx.fillStyle = '#ef4444';
          ctx.fillRect(x - 4, 2, 8, 8);
        }
      }
    }
  }

  drawMap(canvas, { player, zone, redZone, airdrops }, isFull) {
    const ctx = canvas.getContext('2d');
    const size = canvas.width;
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(this.baseMapCanvas, 0, 0, size, size);

    const toPx = (wx, wz) => [
      ((wx + WORLD_HALF) / WORLD_SIZE) * size,
      ((wz + WORLD_HALF) / WORLD_SIZE) * size
    ];
    const scaleR = (r) => (r / WORLD_SIZE) * size;

    // Red Zone
    if (redZone) {
      const [rx, ry] = toPx(redZone.x, redZone.z);
      ctx.fillStyle = 'rgba(229, 57, 53, 0.30)';
      ctx.strokeStyle = 'rgba(229, 57, 53, 0.9)';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(rx, ry, scaleR(redZone.r), 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }

    // Blue Zone overlay outside circle
    if (zone) {
      const [zx, zy] = toPx(zone.x, zone.z);
      const zr = scaleR(zone.r);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, size, size);
      ctx.arc(zx, zy, Math.max(0, zr), 0, Math.PI * 2, true);
      ctx.fillStyle = 'rgba(30, 120, 255, 0.25)';
      ctx.fill();
      ctx.restore();

      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = isFull ? 2.5 : 1.8;
      ctx.beginPath(); ctx.arc(zx, zy, Math.max(0, zr), 0, Math.PI * 2); ctx.stroke();

      // Next Safe Zone white ring
      const [tx, ty] = toPx(zone.tx, zone.tz);
      ctx.strokeStyle = 'rgba(255,255,255,0.92)';
      ctx.lineWidth = isFull ? 2 : 1.3;
      ctx.beginPath(); ctx.arc(tx, ty, Math.max(0, scaleR(zone.tr)), 0, Math.PI * 2); ctx.stroke();
    }

    // POI labels on full map
    if (isFull) {
      ctx.font = 'bold 14px "Barlow Condensed", sans-serif';
      ctx.textAlign = 'center';
      for (const p of POI_LIST) {
        const [px, py] = toPx(p.x, p.z);
        ctx.fillStyle = 'rgba(0,0,0,0.65)';
        ctx.fillText(p.name, px + 1, py + 1);
        ctx.fillStyle = '#f8fafc';
        ctx.fillText(p.name, px, py);
      }
    }

    // Gunshot pings
    for (const gp of this.gunshotPings) {
      const [gx, gy] = toPx(gp.x, gp.z);
      ctx.fillStyle = `rgba(249,115,22,${Math.min(1, gp.life / 1.2)})`;
      ctx.beginPath(); ctx.arc(gx, gy, isFull ? 5 : 3.2, 0, Math.PI * 2); ctx.fill();
    }

    // Airdrops
    if (airdrops) {
      for (const d of airdrops) {
        const [dx, dy] = toPx(d.x, d.z);
        ctx.fillStyle = '#ef4444';
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1.5;
        ctx.fillRect(dx - 4, dy - 4, 8, 8);
        ctx.strokeRect(dx - 4, dy - 4, 8, 8);
      }
    }

    // Player directional triangle
    const [px, py] = toPx(player.x, player.z);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-player.yaw);
    ctx.fillStyle = '#f2a900';
    ctx.strokeStyle = '#111';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, isFull ? -9 : -6);
    ctx.lineTo(isFull ? 6 : 4.2, isFull ? 7 : 5);
    ctx.lineTo(0, isFull ? 4 : 2.5);
    ctx.lineTo(isFull ? -6 : -4.2, isFull ? 7 : 5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  renderInventory(nearbyLoot, inv, { onPickup, onUseMed, onEquipScope, onSwitchSlot }) {
    this.el.invNearby.innerHTML = '';
    if (!nearbyLoot.length) {
      this.el.invNearby.innerHTML = '<div style="color:rgba(255,255,255,0.45);font-size:13px;">No loot within 5m.</div>';
    } else {
      for (const item of nearbyLoot) {
        const row = document.createElement('div');
        row.className = 'inv-item';
        row.innerHTML = `<span>${item.label || item.itemId} ${item.qty > 1 ? `×${item.qty}` : ''}</span><button class="inv-btn">LOOT</button>`;
        row.addEventListener('click', () => onPickup(item.id));
        this.el.invNearby.appendChild(row);
      }
    }

    this.el.invLoadout.innerHTML = '';
    // Weapon slots
    [0, 1, 2].forEach(i => {
      const ws = inv.weapons[i];
      if (!ws) return;
      const row = document.createElement('div');
      row.className = 'inv-item';
      row.innerHTML = `<span>[${i + 1}] ${WEAPONS[ws.id].name} (${ws.mag})</span><span style="color:var(--amber);font-size:11px;">${SCOPES[ws.scope || 'iron'].label}</span>`;
      row.addEventListener('click', () => onSwitchSlot(i));
      this.el.invLoadout.appendChild(row);
    });
    // Scopes
    if (inv.scopes.length > 1) {
      const sr = document.createElement('div');
      sr.style.cssText = 'display:flex;gap:4px;flex-wrap:wrap;margin:8px 0;';
      for (const sc of inv.scopes) {
        const b = document.createElement('button');
        b.className = 'inv-btn';
        b.textContent = SCOPES[sc].label;
        b.addEventListener('click', () => onEquipScope(sc));
        sr.appendChild(b);
      }
      this.el.invLoadout.appendChild(sr);
    }
    // Meds
    Object.entries(inv.meds).forEach(([id, qty]) => {
      if (qty <= 0) return;
      const row = document.createElement('div');
      row.className = 'inv-item';
      row.innerHTML = `<span>${MEDS[id].name} ×${qty}</span><button class="inv-btn">USE</button>`;
      row.addEventListener('click', () => onUseMed(id));
      this.el.invLoadout.appendChild(row);
    });
  }

  showEndScreen(isWin, { placement, total, kills, dmgDealt, headshots, survivedSec, distTraveled }) {
    this.el.hudRoot.classList.add('hidden');
    this.el.invModal.classList.add('hidden');
    this.el.fullMapModal.classList.add('hidden');
    this.el.endScreen.classList.remove('hidden');
    this.el.endKicker.textContent = isWin ? 'VICTORY ROYALE' : 'ELIMINATED';
    this.el.endTitle.innerHTML = isWin ? 'WINNER WINNER<br/>CHICKEN DINNER!' : 'BETTER LUCK<br/>NEXT TIME';
    this.el.endTitle.style.color = isWin ? '#f2a900' : '#f4f5f0';
    this.el.endRank.textContent = `#${placement} / ${total}`;
    this.el.stKills.textContent = String(kills);
    this.el.stDmg.textContent = String(dmgDealt);
    this.el.stHs.textContent = String(headshots);
    this.el.stTime.textContent = `${survivedSec}s`;
    this.el.stDist.textContent = `${distTraveled}m`;
  }
}
