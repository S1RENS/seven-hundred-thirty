// All sound is synthesised with Web Audio: no files, no licences. Quiet beds
// under the reading, plus the pawnbroker's bell, which "gave a faint tinkle
// as though it were made of tin and not of copper". No text depends on sound.
(function (G) {
  let ctx = null, master = null, bed = null, enabled = true;
  const FADE = 2.5;

  function noiseBuffer(seconds, brown) {
    const len = ctx.sampleRate * seconds, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      d[i] = brown ? (last = (last + 0.02 * w) / 1.02) * 3.5 : w;
    }
    return buf;
  }

  function loopNoise(brown, filterType, freq, q) {
    const src = ctx.createBufferSource(); src.buffer = noiseBuffer(6, brown); src.loop = true;
    const f = ctx.createBiquadFilter(); f.type = filterType; f.frequency.value = freq; if (q) f.Q.value = q;
    src.connect(f); src.start();
    return { src, out: f, nodes: [src, f] };
  }

  // each bed: a gain node fed by a few layers, plus timers for occasional events
  const BEDS = {
    street(g) {
      const hum = loopNoise(true, 'lowpass', 700); const hg = ctx.createGain(); hg.gain.value = 0.9; hum.out.connect(hg).connect(g);
      const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = 0.07; lg.gain.value = 0.35; lfo.connect(lg).connect(hg.gain); lfo.start();
      const timer = setInterval(() => rumble(g), 7000 + Math.random() * 5000);
      return { level: 0.07, stop: () => { clearInterval(timer); hum.src.stop(); lfo.stop(); } };
    },
    stairs(g) {
      const tone = loopNoise(true, 'lowpass', 260); tone.out.connect(g);
      return { level: 0.05, stop: () => tone.src.stop() };
    },
    tavern(g) {
      const murmur = loopNoise(false, 'bandpass', 420, 0.8); const mg = ctx.createGain(); mg.gain.value = 0.5; murmur.out.connect(mg).connect(g);
      const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.type = 'triangle'; lfo.frequency.value = 0.31; lg.gain.value = 0.3; lfo.connect(lg).connect(mg.gain); lfo.start();
      const room = loopNoise(true, 'lowpass', 300); room.out.connect(g);
      const timer = setInterval(() => clink(g), 4000 + Math.random() * 6000);
      return { level: 0.06, stop: () => { clearInterval(timer); murmur.src.stop(); room.src.stop(); lfo.stop(); } };
    },
  };

  function rumble(dest) {  // a cart going past, far off
    const n = loopNoise(true, 'lowpass', 140), g = ctx.createGain(), t = ctx.currentTime;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1.4, t + 1.5); g.gain.linearRampToValueAtTime(0, t + 4);
    n.out.connect(g).connect(dest); n.src.stop(t + 4.2);
  }

  function clink(dest) {  // glass on a table
    const t = ctx.currentTime, g = ctx.createGain(); g.connect(dest);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    for (const f of [2300, 3480, 5200]) { const o = ctx.createOscillator(); o.frequency.value = f * (0.97 + Math.random() * 0.06); o.connect(g); o.start(t); o.stop(t + 0.4); }
  }

  const Sound = {
    // must be called from a user gesture (the Begin button)
    unlock() {
      if (ctx) return;
      const AC = G.AudioContext || G.webkitAudioContext; if (!AC) return;
      try { ctx = new AC(); master = ctx.createGain(); master.gain.value = enabled ? 1 : 0; master.connect(ctx.destination); } catch (e) { ctx = null; }
    },
    setEnabled(on) {
      enabled = on;
      if (ctx) master.gain.setTargetAtTime(on ? 1 : 0, ctx.currentTime, 0.2);
    },
    get enabled() { return enabled; },
    ambience(id) {
      if (!ctx) return;
      const t = ctx.currentTime;
      if (bed) { const old = bed; old.gain.gain.cancelScheduledValues(t); old.gain.gain.setTargetAtTime(0, t, FADE / 3); setTimeout(() => old.stop(), FADE * 1000 + 500); bed = null; }
      if (!BEDS[id]) return;
      const g = ctx.createGain(); g.gain.value = 0; g.connect(master);
      const b = BEDS[id](g);
      g.gain.setTargetAtTime(b.level, t, FADE / 3);
      bed = { gain: g, stop: b.stop };
    },
    bell() {
      if (!ctx) return;
      const strike = (t0, amp) => {
        const g = ctx.createGain(); g.connect(master);
        g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(amp, t0 + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.9);
        // inharmonic partials, high and thin: tin, not copper
        for (const [f, a] of [[1720, 1], [2630, 0.7], [3910, 0.5], [5480, 0.35], [7200, 0.2]]) {
          const o = ctx.createOscillator(), og = ctx.createGain(); o.type = 'sine'; o.frequency.value = f; og.gain.value = a;
          o.connect(og).connect(g); o.start(t0); o.stop(t0 + 1);
        }
      };
      const t = ctx.currentTime + 0.05;
      strike(t, 0.12); strike(t + 0.16, 0.08); strike(t + 0.3, 0.05);
    },
  };
  G.Sound = Sound;
  if (typeof module !== 'undefined') module.exports = Sound;
})(globalThis);
