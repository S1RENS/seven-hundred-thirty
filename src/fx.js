// Small motion on the live plate. Two kinds, listed per plate in plates.json:
// - drawn here on a canvas over the engraving: a lamp's flicker (glow),
//   positioned in fractions of the treated image;
// - loops: heat or water engraved frame by frame by tools/treat.py, so the line
//   screen stays still, laid over the plate as an animated image.
// Nothing moves for readers who ask for reduced motion; ?test draws one still
// frame so screenshots show where everything sits.
(function (G) {
  const TEST = /[?&]test\b/.test(location.search);
  const FRAME_MS = 1000 / 30;
  let live = null;

  // object-fit: cover, centred: image fraction -> CSS px inside the plate
  function geometry(art, img) {
    const W = art.clientWidth, H = art.clientHeight, iw = img.naturalWidth, ih = img.naturalHeight;
    const s = Math.max(W / iw, H / ih);
    return { W, H, iw, ih, s, ox: (W - iw * s) / 2, oy: (H - ih * s) / 2, dpr: Math.min(G.devicePixelRatio || 1, 2) };
  }
  const at = (g, x, y) => [g.ox + x * g.iw * g.s, g.oy + y * g.ih * g.s];

  const EFFECTS = {
    // a lamp: warm light that breathes and now and then gutters. Screen-blended,
    // so it lifts the hatching around the flame the way light would
    glow: {
      layer: 'light',
      init: () => ({ v: 1, target: 1, next: 0 }),
      draw(ctx, g, f, st, t, dt) {
        if (dt && t > st.next) {
          st.target = Math.random() < 0.06 ? 0.45 : 0.72 + Math.random() * 0.28;
          st.next = t + 0.06 + Math.random() * 0.18;
        }
        if (dt) st.v += (st.target - st.v) * 0.35;
        const [x, y] = at(g, f.at[0], f.at[1]);
        const r = (f.r || 0.04) * g.iw * g.s * (0.92 + 0.08 * st.v), a = (f.strength || 0.6) * st.v;
        const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
        grad.addColorStop(0, `rgba(240, 196, 92, ${a})`);
        grad.addColorStop(0.25, `rgba(216, 170, 70, ${a * 0.6})`);
        grad.addColorStop(1, 'rgba(216, 180, 64, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
        const k = Math.max(1.2, r * 0.07);  // the flame itself
        const core = ctx.createRadialGradient(x, y, 0, x, y, k * 2.5);
        core.addColorStop(0, `rgba(255, 244, 205, ${Math.min(1, 0.6 + 0.4 * st.v)})`);
        core.addColorStop(1, 'rgba(255, 230, 160, 0)');
        ctx.fillStyle = core;
        ctx.fillRect(x - k * 2.5, y - k * 2.5, k * 5, k * 5);
      },
    },
  };

  function frame(L, t, dt) {
    if (!L.img.naturalWidth) return;
    const g = geometry(L.art, L.img);
    if (!g.W) return;
    const w = Math.round(g.W * g.dpr), h = Math.round(g.H * g.dpr);
    for (const c of Object.values(L.layers)) {
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
      const ctx = c.getContext('2d');
      ctx.setTransform(g.dpr, 0, 0, g.dpr, 0, 0);
      ctx.clearRect(0, 0, g.W, g.H);
    }
    L.list.forEach((f, i) => {
      const E = EFFECTS[f.type];
      E.draw(L.layers[E.layer].getContext('2d'), g, f, L.state[i], t, dt, L.img);
    });
  }

  function tick(now) {
    const L = live;
    if (!L) return;
    if (!L.art.isConnected) return detach();
    L.raf = requestAnimationFrame(tick);
    if (!L.seen || now - L.last < FRAME_MS) return;
    const dt = L.last ? Math.min((now - L.last) / 1000, 0.1) : 0;
    L.last = now;
    frame(L, (now - L.t0) / 1000, dt);
  }

  function attach(art, img, list) {
    detach();
    list = list || [];
    if (!list.length || (!TEST && matchMedia('(prefers-reduced-motion: reduce)').matches)) return;
    const nodes = [];
    for (const f of list.filter(f => f.type === 'loop')) {
      const v = document.createElement('img');
      v.className = 'fx loop';
      v.alt = '';
      v.setAttribute('aria-hidden', 'true');
      v.sizes = img.sizes;
      v.srcset = `img/${f.src}-800.webp 800w, img/${f.src}-1600.webp 1600w`;
      art.appendChild(v);
      nodes.push(v);
    }
    list = list.filter(f => EFFECTS[f.type]);
    const layers = {};
    if (list.length) for (const [k, cls] of [['light', 'fx light']]) {
      const c = layers[k] = document.createElement('canvas');
      c.className = cls;
      c.setAttribute('aria-hidden', 'true');
      art.appendChild(c);
      nodes.push(c);
    }
    const L = live = { art, img, list, layers, nodes, state: list.map(f => EFFECTS[f.type].init(f)), seen: true, t0: performance.now(), last: 0, raf: 0 };
    if (!list.length) return;  // loops play by themselves
    L.io = new IntersectionObserver(([e]) => { L.seen = e.isIntersecting; });
    L.io.observe(art);
    if (TEST) {
      const still = () => frame(L, 1.7, 0);
      if (img.complete) still(); else img.addEventListener('load', still, { once: true });
    } else {
      L.raf = requestAnimationFrame(tick);
    }
  }

  function detach() {
    if (!live) return;
    cancelAnimationFrame(live.raf);
    if (live.io) live.io.disconnect();
    for (const n of live.nodes) n.remove();
    live = null;
  }

  G.FX = { attach, detach, EFFECTS };
})(globalThis);
