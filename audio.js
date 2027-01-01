// Procedural Web Audio synthesizer for crisp PUBG-style combat & ambient sound
export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.noiseBuf = null;
    this.volume = 0.7;
    this.muted = false;
    this.engineOsc = null;
    this.engineGain = null;
    this.windGain = null;
  }

  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : this.volume;
    this.master.connect(this.ctx.destination);

    // Pre-generate white noise buffer for gunshots, explosions, wind, footsteps
    const len = this.ctx.sampleRate * 1.5;
    this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

    // Continuous engine hum (quiet until in vehicle)
    this.engineOsc = this.ctx.createOscillator();
    this.engineOsc.type = 'sawtooth';
    this.engineOsc.frequency.value = 55;
    const ef = this.ctx.createBiquadFilter();
    ef.type = 'lowpass';
    ef.frequency.value = 180;
    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineOsc.connect(ef);
    ef.connect(this.engineGain);
    this.engineGain.connect(this.master);
    this.engineOsc.start();

    // Continuous wind/plane rush (quiet until airborne)
    const ws = this.ctx.createBufferSource();
    ws.buffer = this.noiseBuf;
    ws.loop = true;
    const wf = this.ctx.createBiquadFilter();
    wf.type = 'bandpass';
    wf.frequency.value = 420;
    wf.Q.value = 0.7;
    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0;
    ws.connect(wf);
    wf.connect(this.windGain);
    this.windGain.connect(this.master);
    ws.start();
  }

  setVolume(v) {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.master) this.master.gain.value = this.muted ? 0 : this.volume;
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.value = this.muted ? 0 : this.volume;
  }

  updateAmbient({ inVehicle = false, vehicleSpeed = 0, airborne = false, inPlane = false } = {}) {
    if (!this.ctx || !this.engineGain || !this.windGain) return;
    const now = this.ctx.currentTime;
    const tgtEng = inVehicle ? (0.06 + Math.min(0.14, Math.abs(vehicleSpeed) * 0.004)) : (inPlane ? 0.08 : 0);
    const tgtFreq = inVehicle ? (48 + Math.abs(vehicleSpeed) * 3.2) : 64;
    this.engineGain.gain.setTargetAtTime(tgtEng, now, 0.08);
    this.engineOsc.frequency.setTargetAtTime(tgtFreq, now, 0.08);

    const tgtWind = airborne ? 0.14 : (inPlane ? 0.09 : 0);
    this.windGain.gain.setTargetAtTime(tgtWind, now, 0.12);
  }

  playShot(profile = 'ar556', dist = 0) {
    if (!this.ctx || !this.noiseBuf || this.muted) return;
    const atten = Math.max(0, Math.min(1, 1 - dist / 185));
    if (atten < 0.03) return;
    const vol = atten * atten;
    const now = this.ctx.currentTime;

    const presets = {
      pistol:  { dur: 0.11, freq: 1400, punch: 240, gain: 0.30 },
      smg:     { dur: 0.08, freq: 1700, punch: 210, gain: 0.28 },
      ar556:   { dur: 0.14, freq: 1250, punch: 180, gain: 0.38 },
      ar762:   { dur: 0.17, freq: 920,  punch: 140, gain: 0.44 },
      shotgun: { dur: 0.28, freq: 680,  punch: 105, gain: 0.56 },
      sniper:  { dur: 0.42, freq: 1100, punch: 115, gain: 0.62 },
      awm:     { dur: 0.58, freq: 880,  punch: 85,  gain: 0.72 }
    };
    const p = presets[profile] || presets.ar556;

    // Noise crack
    const ns = this.ctx.createBufferSource();
    ns.buffer = this.noiseBuf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = dist > 35 ? 'lowpass' : 'bandpass';
    filter.frequency.setValueAtTime(Math.max(260, p.freq * (dist > 35 ? 0.55 : 1)), now);
    filter.Q.value = dist > 35 ? 0.8 : 0.65;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(p.gain * vol, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + p.dur);
    ns.connect(filter);
    filter.connect(ng);
    ng.connect(this.master);
    ns.start(now);
    ns.stop(now + p.dur + 0.02);

    // Sub punch body
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(p.punch, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + Math.min(0.14, p.dur));
    const og = this.ctx.createGain();
    og.gain.setValueAtTime(p.gain * 0.62 * vol, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + Math.min(0.16, p.dur));
    osc.connect(og);
    og.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  playHitmarker(isHeadshot = false, isKill = false) {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = isHeadshot ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(isHeadshot ? 1480 : 920, now);
    osc.frequency.exponentialRampToValueAtTime(isHeadshot ? 2100 : 420, now + 0.06);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(isHeadshot ? 0.24 : 0.14, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + (isHeadshot ? 0.11 : 0.06));
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.12);

    if (isKill) {
      const k = this.ctx.createOscillator();
      k.type = 'sine';
      k.frequency.setValueAtTime(520, now + 0.04);
      k.frequency.exponentialRampToValueAtTime(780, now + 0.18);
      const kg = this.ctx.createGain();
      kg.gain.setValueAtTime(0.22, now + 0.04);
      kg.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
      k.connect(kg);
      kg.connect(this.master);
      k.start(now + 0.04);
      k.stop(now + 0.28);
    }
  }

  playExplosion(dist = 0) {
    if (!this.ctx || !this.noiseBuf || this.muted) return;
    const vol = Math.max(0.04, Math.min(1, 1 - dist / 160));
    const now = this.ctx.currentTime;

    const ns = this.ctx.createBufferSource();
    ns.buffer = this.noiseBuf;
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(480, now);
    f.frequency.exponentialRampToValueAtTime(75, now + 0.85);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.85 * vol, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.95);
    ns.connect(f); f.connect(g); g.connect(this.master);
    ns.start(now); ns.stop(now + 1.0);

    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(95, now);
    osc.frequency.exponentialRampToValueAtTime(24, now + 0.5);
    const og = this.ctx.createGain();
    og.gain.setValueAtTime(0.75 * vol, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
    osc.connect(og); og.connect(this.master);
    osc.start(now); osc.stop(now + 0.58);
  }

  playBounce(dist = 0) {
    if (!this.ctx || this.muted) return;
    const vol = Math.max(0, 1 - dist / 40) * 0.22;
    if (vol < 0.02) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(420, now);
    osc.frequency.exponentialRampToValueAtTime(160, now + 0.05);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    osc.connect(g); g.connect(this.master);
    osc.start(now); osc.stop(now + 0.07);
  }

  playStep(sprint = false) {
    if (!this.ctx || !this.noiseBuf || this.muted) return;
    const now = this.ctx.currentTime;
    const ns = this.ctx.createBufferSource();
    ns.buffer = this.noiseBuf;
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = sprint ? 620 : 440;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(sprint ? 0.11 : 0.065, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    ns.connect(f); f.connect(g); g.connect(this.master);
    ns.start(now); ns.stop(now + 0.08);
  }

  playPickup() {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(520, now);
    o.frequency.setValueAtTime(760, now + 0.045);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.16, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    o.connect(g); g.connect(this.master);
    o.start(now); o.stop(now + 0.12);
  }

  playReload() {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    [0, 0.22].forEach((t, i) => {
      const o = this.ctx.createOscillator();
      o.type = 'square';
      o.frequency.setValueAtTime(i === 0 ? 320 : 540, now + t);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.08, now + t);
      g.gain.exponentialRampToValueAtTime(0.001, now + t + 0.04);
      o.connect(g); g.connect(this.master);
      o.start(now + t); o.stop(now + t + 0.05);
    });
  }

  playZoneAlarm() {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(280, now);
    o.frequency.linearRampToValueAtTime(420, now + 0.35);
    o.frequency.linearRampToValueAtTime(280, now + 0.7);
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 900;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.12, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.75);
    o.connect(f); f.connect(g); g.connect(this.master);
    o.start(now); o.stop(now + 0.78);
  }

  playHealComplete() {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    [440, 554, 659].forEach((fr, i) => {
      const o = this.ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = fr;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.1, now + i * 0.06);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.06 + 0.25);
      o.connect(g); g.connect(this.master);
      o.start(now + i * 0.06); o.stop(now + i * 0.06 + 0.28);
    });
  }
}
