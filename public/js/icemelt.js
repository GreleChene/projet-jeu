'use strict';
/*
 * Ouverture d'un glaçon (onglet Équipement de la page joueur) : un glaçon en pixel art qui FOND et dévoile l'objet.
 *
 *   const melt = IceMelt.create(canvas, { w, h });
 *   melt.reset();                         glaçon entier, vide (en attendant la réponse du serveur)
 *   melt.setArt(petit, grand);            l'objet pris dans la glace (petit), puis libéré au-dessus de la flaque (grand)
 *   await melt.play({ rarity, color, duration, onDrip });   la fonte ; la promesse se termine quand la glace a disparu
 *   melt.finish();                        « Passer l'animation » : tout fond d'un coup
 *   melt.stop();                          fenêtre fermée
 *
 * Dessin sur une grille de « gros pixels » (P px), contour foncé #120c0a comme le reste du jeu : glaçon vu de trois quarts
 * (face avant, dessus, côté), translucide (on devine l'objet derrière la glace dépolie). Il s'affaisse, s'arrondit et
 * s'étale à la base ; des filets d'eau coulent sur la face avant, des gouttes tombent des bords, une flaque s'élargit
 * (ondes à chaque goutte). La lueur intérieure prend la couleur de la rareté et grandit avec le suspense ; à la fin,
 * l'objet surgit au-dessus de la flaque dans une gerbe d'étincelles.
 */
(function () {
  const OL = '#120c0a', P = 4;
  const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
  const smooth = (x) => { x = clamp01(x); return x * x * (3 - 2 * x); };
  const backOut = (x) => { x = clamp01(x); const c = 1.9; return 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2); };
  const hash = (x, y) => ((((x + 101) * 73856093) ^ ((y + 37) * 19349663)) >>> 0) % 1000;
  const rnd = (a, b) => a + Math.random() * (b - a);
  const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
  const mix = (a, b, k) => [Math.round(a[0] + (b[0] - a[0]) * k), Math.round(a[1] + (b[1] - a[1]) * k), Math.round(a[2] + (b[2] - a[2]) * k)];
  const hexA = (hex, a) => { const n = parseInt(String(hex).slice(1), 16) || 0xffffff; return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`; };
  const RAINBOW = ['#ff7ad9', '#2fd6e0', '#ffd76a', '#b48cff', '#7fe07a'];

  // glace (RVB) : face avant du haut vers le bas, côté, dessus, arêtes et reflets, eau
  const FRONT_T = [206, 239, 255], FRONT_B = [140, 200, 246], SIDE_A = [122, 182, 236], SIDE_B = [92, 152, 218];
  const TOP = [236, 250, 255], TOP_BACK = [206, 238, 255], WHITE = [255, 255, 255], LIGHT = [228, 247, 255], WET = [244, 253, 255];
  const WATER_L = [182, 228, 255], WATER = [110, 186, 246], WATER_D = [70, 142, 214];

  // polygone aux coins arrondis (rayon par sommet)
  function roundPoly(c, pts, radii) {
    const n = pts.length, len = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
    const a0 = pts[n - 1], b0 = pts[0];
    c.beginPath();
    c.moveTo((a0[0] + b0[0]) / 2, (a0[1] + b0[1]) / 2);
    for (let i = 0; i < n; i++) {
      const p = pts[i], q = pts[(i + 1) % n], o = pts[(i + n - 1) % n];
      const r = Math.max(0, Math.min(radii[i] || 0, len(o, p) / 2, len(p, q) / 2));
      c.arcTo(p[0], p[1], q[0], q[1], r);
    }
    c.closePath();
  }
  function poly(c, pts) { c.beginPath(); c.moveTo(pts[0][0], pts[0][1]); for (const p of pts.slice(1)) c.lineTo(p[0], p[1]); c.closePath(); }

  function create(cv, opt) {
    const W = opt.w, H = opt.h, GW = Math.ceil(W / P), GH = Math.ceil(H / P);
    const dpr = Math.max(1, Math.round((window.devicePixelRatio || 1) * 4) / 4);
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); cv.style.width = W + 'px'; cv.style.height = H + 'px';
    const ctx = cv.getContext('2d');
    const layer = document.createElement('canvas'); layer.width = cv.width; layer.height = cv.height; // la glace, à part (lueur « intérieure »)
    const lctx = layer.getContext('2d');
    const mk = document.createElement('canvas'); mk.width = GW; mk.height = GH; // masques des faces (1 pixel = 1 case)
    const mctx = mk.getContext('2d', { willReadFrequently: true });
    const CX = GW / 2, BASE = Math.round(GH * 0.8);
    const W0 = 26, H0 = 24, D0 = 8; // glaçon entier : largeur et hauteur de la face avant, profondeur
    const IN = { x: (CX - D0 / 2) * P, y: (BASE - H0 / 2) * P }; // centre de l'objet pris dans la glace (px CSS)
    const OUT = { x: CX * P, feet: BASE * P + 4 }; // l'objet libéré : ses pieds juste au-dessus de la flaque
    let st = null, raf = 0, last = 0, art = null, artBig = null, mask = new Uint8Array(GW * GH);

    function reset() {
      st = { phase: 'idle', t: 0, m: 0, mel: 0, dur: 1, rarity: 0, color: '#ffffff', drips: [], drops: [], ripples: [], sparks: [],
        doneT: 0, onDrip: null, resolve: null, accD: 0, accS: 0, accK: 0, accR: 0 };
      art = artBig = null;
      start();
    }
    function start() { if (!raf) { last = performance.now(); raf = requestAnimationFrame(loop); } }
    function stop() { if (raf) cancelAnimationFrame(raf); raf = 0; }
    function loop(now) {
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      update(dt); draw();
      raf = requestAnimationFrame(loop);
    }

    // forme du glaçon selon la fonte (0 → 1)
    function geo() {
      const mel = st.mel, h = H0 * (1 - mel), w = W0 * (1 - 0.22 * mel), d = D0 * (1 - 0.5 * mel);
      const x0 = CX - (w + d) / 2;
      return { h, w, d, x0, top: BASE - h, rad: Math.min(1 + 7 * mel, h / 2 + d / 3, w / 2), spread: 4.5 * mel, footRy: 0.3 + 2.6 * mel };
    }
    // flaque : centre, rayons (en cases)
    function puddle() { const k = st.mel; return { x: CX - 0.5, y: BASE + 0.3, rx: 1.5 + 25 * k, ry: 0.7 + 3.7 * k }; }
    const inPuddle = (pd, x, y) => { const dx = (x + 0.5 - pd.x) / pd.rx, dy = (y + 0.5 - pd.y) / pd.ry; return dx * dx + dy * dy <= 1; };
    const surfaceAt = (pd, x) => { const k = (x - pd.x) / pd.rx; return Math.abs(k) >= 1 ? BASE + 0.5 : pd.y - pd.ry * Math.sqrt(1 - k * k) * 0.6; };

    // masques : 0 vide, 1 face avant, 2 dessus, 3 côté (silhouette arrondie, arêtes intérieures nettes)
    function rasterize(g) {
      mctx.setTransform(1, 0, 0, 1, 0, 0);
      mctx.globalCompositeOperation = 'source-over';
      mctx.clearRect(0, 0, GW, GH);
      mask.fill(0);
      if (g.h < 0.6) return;
      const { x0, top, w, d, rad } = g, rb = Math.max(0, 1 - st.mel * 3);
      mctx.globalCompositeOperation = 'lighter';
      mctx.fillStyle = 'rgb(0,0,255)';
      roundPoly(mctx, [[x0, BASE], [x0, top], [x0 + d, top - d], [x0 + w + d, top - d], [x0 + w + d, BASE - d], [x0 + w, BASE]], [rb, rad, rad, rad, rb, rb]);
      mctx.fill();
      if (g.spread > 0.3) { mctx.beginPath(); mctx.ellipse(x0 + (w + d) / 2, BASE - 0.2, (w + d) / 2 + g.spread, g.footRy, 0, 0, Math.PI * 2); mctx.fill(); } // la base s'étale
      mctx.fillStyle = 'rgb(255,0,0)'; poly(mctx, [[x0, top], [x0 + d, top - d], [x0 + w + d, top - d], [x0 + w, top]]); mctx.fill();
      mctx.fillStyle = 'rgb(0,255,0)'; poly(mctx, [[x0 + w, top], [x0 + w + d, top - d], [x0 + w + d, BASE - d], [x0 + w, BASE - 0.01]]); mctx.fill();
      const D = mctx.getImageData(0, 0, GW, GH).data;
      for (let i = 0; i < GW * GH; i++) if (D[i * 4 + 2] > 127) mask[i] = D[i * 4] > 127 ? 2 : D[i * 4 + 1] > 127 ? 3 : 1;
    }
    const at = (x, y) => (x >= 0 && y >= 0 && x < GW && y < GH ? mask[y * GW + x] : 0);

    /* ---------------- animation ---------------- */
    function update(dt) {
      st.t += dt;
      if (st.phase === 'melt') {
        st.m = Math.min(1, st.m + dt / st.dur);
        st.mel = smooth((st.m - 0.1) / 0.9); // le glaçon « transpire » un instant avant de s'affaisser
        if (st.m >= 1) done(); else spawn(dt);
      } else if (st.phase === 'done') {
        st.doneT += dt;
        st.accR += dt * 0.9; // la flaque frémit encore
        while (st.accR >= 1) { st.accR--; const pd = puddle(); st.ripples.push({ x: pd.x + rnd(-pd.rx, pd.rx) * 0.6, y: pd.y + rnd(-0.4, 0.4) * pd.ry, r: 0.5, life: 0.8, max: 0.8 }); }
        if (st.rarity >= 3) { st.accK += dt * (st.rarity - 2) * 2; while (st.accK >= 1) { st.accK--; sparkAround(OUT.x / P, (OUT.feet - 60) / P, 9); } }
      }
      const pd = puddle();
      // filets d'eau sur la face avant
      for (const s of st.drips) s.y += s.v * dt;
      st.drips = st.drips.filter((s) => {
        if (s.y < BASE - 1) return true;
        splash(s.x, BASE + rnd(0, 0.6));
        return false;
      });
      // gouttes qui tombent des bords
      for (const d of st.drops) { d.vy += 95 * dt; d.x += d.vx * dt; d.y += d.vy * dt; }
      st.drops = st.drops.filter((d) => {
        if (d.y < surfaceAt(pd, d.x)) return true;
        splash(d.x, Math.min(BASE + 1, d.y));
        return false;
      });
      for (const r of st.ripples) { r.r += 9 * dt; r.life -= dt; }
      st.ripples = st.ripples.filter((r) => r.life > 0);
      for (const k of st.sparks) { k.life -= dt; k.y += (k.vy || 0) * dt; k.x += (k.vx || 0) * dt; }
      st.sparks = st.sparks.filter((k) => k.life > 0);
    }
    function splash(x, y) {
      st.ripples.push({ x, y, r: 0.4, life: 0.55, max: 0.55 });
      if (st.onDrip && st.phase === 'melt') st.onDrip();
    }
    function sparkAround(cx, cy, rad) {
      const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * rad, max = rnd(0.45, 0.85);
      const col = st.rarity >= 5 ? RAINBOW[Math.floor(Math.random() * RAINBOW.length)] : Math.random() < 0.45 ? '#ffffff' : st.color;
      st.sparks.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r * 0.8, life: max, max, col, big: st.rarity >= 4 && Math.random() < 0.4 });
    }
    function spawn(dt) {
      const g = geo(), mel = st.mel;
      if (g.h > 2.5) { // filets d'eau : de plus en plus nombreux
        st.accD += dt * (1.2 + 8 * mel);
        while (st.accD >= 1) { st.accD--; st.drips.push({ x: Math.floor(rnd(g.x0 + 1, g.x0 + g.w - 1)), y: g.top + rnd(0.5, Math.max(1, g.h * 0.4)), v: rnd(7, 15), len: Math.floor(rnd(2, 4)) }); }
      }
      if (g.h > 1) { // gouttes qui se détachent des bords
        st.accS += dt * (0.7 + 2.6 * mel);
        while (st.accS >= 1) {
          st.accS--;
          const left = Math.random() < 0.5;
          st.drops.push(left ? { x: g.x0 - g.spread * 0.6 - 0.5, y: rnd(g.top + g.h * 0.35, BASE - 1.5), vx: -rnd(2, 5), vy: 0 }
            : { x: g.x0 + g.w + g.d + g.spread * 0.4 + 0.5, y: rnd(g.top - g.d * 0.4 + g.h * 0.3, BASE - g.d * 0.6), vx: rnd(2, 5), vy: 0 });
        }
      }
      if (st.rarity >= 2) { // étincelles dans la glace : la rareté se devine
        st.accK += dt * (st.rarity - 1) * (0.5 + 2.6 * mel);
        while (st.accK >= 1) { st.accK--; sparkAround(IN.x / P, IN.y / P, 7 + 4 * mel); }
      }
    }
    function done() {
      if (st.phase === 'done') return;
      st.m = 1; st.mel = 1; st.phase = 'done'; st.doneT = 0; st.drips = [];
      const n = 8 + st.rarity * 6, cx = OUT.x / P, cy = (OUT.feet - 62) / P;
      for (let i = 0; i < n; i++) { // gerbe d'étincelles autour de l'objet libéré
        const a = (i / n) * Math.PI * 2 + rnd(-0.2, 0.2), v = rnd(5, 12) * (st.rarity >= 3 ? 1.4 : 1), max = rnd(0.5, 0.95);
        const col = st.rarity >= 5 ? RAINBOW[i % RAINBOW.length] : i % 3 ? st.color : '#ffffff';
        st.sparks.push({ x: cx, y: cy, vx: Math.cos(a) * v, vy: Math.sin(a) * v * 0.8, life: max, max, col, big: st.rarity >= 3 && i % 2 === 0 });
      }
      for (let i = 0; i < 3; i++) { const pd = puddle(); st.ripples.push({ x: pd.x + rnd(-6, 6), y: pd.y, r: 0.5 + i, life: 0.9, max: 0.9 }); }
      const r = st.resolve; st.resolve = null;
      if (r) r();
    }

    /* ---------------- dessin ---------------- */
    function cell(c, x, y, col) { c.fillStyle = col; c.fillRect(x, y, 1, 1); }
    function draw() {
      const g = geo(), pd = puddle(), mel = st.mel, R = st.rarity;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      // ombre au sol
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.beginPath(); ctx.ellipse(CX * P, (BASE + 0.4) * P, (W0 + D0) / 2 * P + 6, 9, 0, 0, Math.PI * 2); ctx.fill();
      // lueur de la rareté, derrière la glace (elle grandit avec le suspense)
      const pulse = R >= 3 ? 0.82 + 0.18 * Math.sin(st.t * (6 + R)) : 1;
      const lit = st.phase === 'idle' ? 0.12 : (0.18 + 0.55 * mel) * (R >= 1 ? 1 : 0.6) * pulse;
      const gc = st.phase === 'done' ? { x: OUT.x, y: OUT.feet - 60 } : IN, gr = 36 + 46 * mel + R * 7;
      const glow = ctx.createRadialGradient(gc.x, gc.y, 2, gc.x, gc.y, gr);
      glow.addColorStop(0, hexA(st.color, lit)); glow.addColorStop(0.55, hexA(st.color, lit * 0.45)); glow.addColorStop(1, hexA(st.color, 0));
      ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
      // flaque, ondes
      ctx.setTransform(dpr * P, 0, 0, dpr * P, 0, 0);
      drawPuddle(pd);
      // l'objet : pris dans la glace, puis libéré au-dessus de la flaque
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.imageSmoothingEnabled = false;
      if (st.phase === 'done' && (artBig || art)) {
        const a = artBig || art, aw = parseFloat(a.style.width) || a.width, ah = parseFloat(a.style.height) || a.height;
        const s = 0.55 + 0.45 * backOut(st.doneT / 0.4), bob = Math.sin(st.t * 2.4) * 2;
        const fx = OUT.x, fy = OUT.feet + bob;
        ctx.save(); ctx.translate(fx, fy); ctx.scale(s, s); ctx.drawImage(a, -aw / 2, -ah * 0.93, aw, ah); ctx.restore();
      } else if (art) {
        const aw = parseFloat(art.style.width) || art.width, ah = parseFloat(art.style.height) || art.height;
        ctx.drawImage(art, IN.x - aw / 2, IN.y - ah / 2, aw, ah);
      }
      // la glace (calque à part : la lueur ne colore que la glace)
      if (st.phase !== 'done') drawIce(g, R, pulse);
      // gouttes, étincelles
      ctx.setTransform(dpr * P, 0, 0, dpr * P, 0, 0);
      for (const d of st.drops) {
        const x = Math.floor(d.x), y = Math.floor(d.y);
        for (const [ox, oy] of [[-1, 0], [1, 0], [-1, -1], [1, -1], [0, -2], [0, 1]]) cell(ctx, x + ox, y + oy, OL);
        cell(ctx, x, y, '#7cc4ff'); cell(ctx, x, y - 1, '#e8f7ff');
      }
      for (const k of st.sparks) {
        const a = clamp01(k.life / k.max), x = Math.round(k.x), y = Math.round(k.y);
        ctx.globalAlpha = Math.min(1, a * 1.6);
        cell(ctx, x, y, '#ffffff');
        if (a > 0.35) { for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) cell(ctx, x + ox, y + oy, k.col); }
        if (k.big && a > 0.6) { for (const [ox, oy] of [[2, 0], [-2, 0], [0, 2], [0, -2]]) cell(ctx, x + ox, y + oy, k.col); }
      }
      ctx.globalAlpha = 1;
    }

    function drawPuddle(pd) {
      if (pd.rx < 2) return;
      const x1 = Math.floor(pd.x - pd.rx - 1), x2 = Math.ceil(pd.x + pd.rx + 1), y1 = Math.floor(pd.y - pd.ry - 1), y2 = Math.ceil(pd.y + pd.ry + 1);
      for (let y = y1; y <= y2; y++) for (let x = x1; x <= x2; x++) {
        if (inPuddle(pd, x, y)) {
          const dy = (y + 0.5 - pd.y) / pd.ry, dx = (x + 0.5 - pd.x) / pd.rx, e = dx * dx + dy * dy;
          const col = dy < -0.35 ? WATER_L : e > 0.62 && dy > 0.1 ? WATER_D : WATER;
          cell(ctx, x, y, rgba(col, 0.9));
          if (dy < -0.2 && dy > -0.6 && hash(x, 7) < 140) cell(ctx, x, y, rgba(WHITE, 0.8)); // reflets
        } else if (inPuddle(pd, x - 1, y) || inPuddle(pd, x + 1, y) || inPuddle(pd, x, y - 1) || inPuddle(pd, x, y + 1)) cell(ctx, x, y, OL);
      }
      for (const r of st.ripples) {
        const a = clamp01(r.life / r.max) * 0.9, ry = Math.max(0.5, r.r * 0.38);
        for (let y = Math.floor(r.y - ry - 1); y <= Math.ceil(r.y + ry + 1); y++) for (let x = Math.floor(r.x - r.r - 1); x <= Math.ceil(r.x + r.r + 1); x++) {
          if (!inPuddle(pd, x, y)) continue;
          const dx = (x + 0.5 - r.x) / r.r, dy = (y + 0.5 - r.y) / ry, e = Math.sqrt(dx * dx + dy * dy);
          if (Math.abs(e - 1) < 0.32) cell(ctx, x, y, rgba(WHITE, a));
        }
      }
    }

    function drawIce(g, R, pulse) {
      rasterize(g);
      lctx.setTransform(1, 0, 0, 1, 0, 0);
      lctx.globalCompositeOperation = 'source-over';
      lctx.clearRect(0, 0, layer.width, layer.height);
      if (g.h >= 0.6) {
        lctx.setTransform(dpr * P, 0, 0, dpr * P, 0, 0);
        const mel = st.mel, fh = Math.max(1, BASE - g.top), x0i = Math.floor(g.x0), topi = Math.floor(g.top);
        const wet = new Set(); // filets d'eau
        for (const s of st.drips) for (let k = 0; k < s.len; k++) wet.add(s.x + ',' + Math.floor(s.y - k));
        for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
          const t = at(x, y);
          if (!t) { // contour (sauf là où la glace trempe dans la flaque)
            if ((at(x - 1, y) || at(x + 1, y) || at(x, y - 1) || at(x, y + 1)) && !(y >= BASE && mel > 0.06)) cell(lctx, x, y, OL);
            continue;
          }
          let col, a;
          if (t === 1) { // face avant
            const v = clamp01((y - g.top) / fh), k = (x - x0i) + (y - topi);
            col = mix(FRONT_T, FRONT_B, v);
            if (!at(x - 1, y)) col = LIGHT;
            else if (at(x + 1, y) === 3) col = mix(col, SIDE_A, 0.55);
            if (((k === 3 || k === 4) && y - g.top < Math.min(7, fh * 0.55)) || (k === 8 && y - g.top >= 1 && y - g.top <= 2.5)) col = WHITE; // reflets
            else if (hash(x, y) < 22) col = LIGHT; // bulles d'air
            if (wet.has(x + ',' + y)) col = WET;
            const dx = (x + 0.5 - (g.x0 + g.w / 2)) / (g.w / 2), dy = (y + 0.5 - (g.top + fh / 2)) / (fh / 2 + 0.01);
            const core = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy)); // cœur plus clair : on devine l'objet
            a = 0.9 - 0.24 * mel - (0.14 + 0.24 * mel) * core; // la glace s'éclaircit en fondant
          } else if (t === 2) { // dessus
            col = at(x, y + 1) === 1 ? WHITE : !at(x, y - 1) ? TOP_BACK : TOP;
            if (hash(x, y) < 30) col = WHITE;
            a = 0.95 - 0.15 * mel;
          } else { // côté
            col = mix(SIDE_A, SIDE_B, clamp01((x - (g.x0 + g.w)) / Math.max(1, g.d)));
            if (!at(x, y - 1)) col = mix(col, WHITE, 0.45);
            else if (hash(x, y) < 14) col = mix(col, WHITE, 0.3);
            a = 0.92 - 0.2 * mel;
          }
          cell(lctx, x, y, rgba(col, a.toFixed(2)));
        }
        // lueur intérieure : seulement sur la glace
        lctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        lctx.globalCompositeOperation = 'source-atop';
        const lit = st.phase === 'idle' ? 0 : (0.12 + 0.42 * mel) * (R >= 1 ? 1 : 0.55) * pulse;
        const gr = lctx.createRadialGradient(IN.x, IN.y, 2, IN.x, IN.y, 40 + 30 * mel);
        gr.addColorStop(0, hexA(st.color, lit)); gr.addColorStop(1, hexA(st.color, 0));
        lctx.fillStyle = gr; lctx.fillRect(0, 0, W, H);
        lctx.globalCompositeOperation = 'source-over';
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(layer, 0, 0);
    }

    function setArt(small, big) { art = small || null; artBig = big || null; }
    function play(o) {
      return new Promise((resolve) => {
        if (!st) reset();
        Object.assign(st, { phase: 'melt', t: 0, m: 0, mel: 0, rarity: o.rarity || 0, color: o.color || '#ffffff', dur: Math.max(0.05, (o.duration || 0) / 1000), onDrip: o.onDrip || null, resolve });
        start();
        if (!(o.duration > 0)) done();
      });
    }
    function finish() { if (st && st.phase === 'melt') done(); }
    reset();
    return { reset, setArt, play, finish, stop, start };
  }

  window.IceMelt = { create };
})();
