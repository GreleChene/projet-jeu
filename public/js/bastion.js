/* Onglet « Bastion » : défense de tour solo sur une carte en cases, générée au hasard à chaque partie.
 * La page joue (shared/bastion.js) : les actions de construction sont appliquées tout de suite et envoyées au serveur,
 * qui applique les mêmes ; chaque vague est rejouée par le serveur (capacités comprises) et son résultat fait foi.
 * Commandes : clic sur une case = construire / défricher / voir un bâtiment · Espace = lancer la vague (ou pause)
 * · 1, 2, 3 = vitesse · Z = afficher toutes les zones d'attaque · Échap = annuler. Sur téléphone : toucher. */
(function () {
  'use strict';
  const GD = window.GameData, B = GD.BASTION, BS = window.Bastion, A = window.Art, BA = window.BastionArt;
  const { api, $, el, toast, ask } = window.UI;
  const CELL = BA.CELL, COLS = B.COLS, ROWS = B.ROWS, DT = B.TICK, OL = '#120c0a', TAU = Math.PI * 2;
  const MW = COLS * CELL, MH = ROWS * CELL, FONT = 'Nunito, system-ui, sans-serif';

  let S = null;        // état du serveur (accueil, plans, partie)
  let V = null;        // partie affichée
  let busy = false, plansZone = Object.keys(B.ZONES)[0];
  let queue = Promise.resolve(); // requêtes envoyées une par une, dans l'ordre
  const enqueue = (fn) => (queue = queue.then(fn).catch((e) => console.warn('Bastion', e)));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const fmt = (v) => (Math.abs(v - Math.round(v)) < 0.05 ? String(Math.round(v)) : v.toFixed(1).replace('.', ','));
  const pct = (v) => `${Math.round(v * 100)} %`;
  const resIcon = (k) => B.RES[k].icon;
  const costText = (cost) => GD.bastionCostText(cost);
  const visible = () => { const v = $('[data-view="bastion"]'); return v && !v.classList.contains('hidden'); };

  /* ============================== Sons et musique (synthétisés, sans fichier) ==============================
   * Une mélodie par zone, en deux ambiances : construction (calme) et vague (plus rapide, percussions) ;
   * gardien : basse grondante en plus. Bruitages pour chaque action et chaque événement de la vague.
   * Deux volumes réglables (musique, effets) + coupure générale, retenus dans le navigateur. */
  const Sound = (() => {
    // sorties, réglages et séquenceur communs à tout le site (public/js/audio.js : bouton 🔊 du haut de page)
    const GA = window.GameAudio, prefs = GA.prefs, { tone, noise } = GA;
    const last = {};
    const r = () => 0.92 + Math.random() * 0.16; // petite variation de hauteur
    const chord = (c, notes, dur, type, vol, gap) => notes.forEach((f, i) => tone(c, f, dur, type, vol, i * (gap || 0)));
    const SFX = {
      // tirs
      arrow: (c) => { noise(c, 0.06, 0.12, 0, 3200 * r(), 'highpass'); tone(c, 760 * r(), 0.06, 'triangle', 0.03, 0, -320); },
      rock: (c) => { tone(c, 140 * r(), 0.14, 'sine', 0.12, 0, -60); noise(c, 0.12, 0.16, 0, 420, 'lowpass'); },
      orb: (c) => { tone(c, 620 * r(), 0.16, 'sine', 0.05, 0, 520); tone(c, 1240 * r(), 0.1, 'triangle', 0.02, 0.03, 300); },
      bolt: (c) => { noise(c, 0.05, 0.08, 0, 2400, 'highpass'); tone(c, 520 * r(), 0.05, 'triangle', 0.02, 0, -200); },
      boom: (c) => { tone(c, 90 * r(), 0.25, 'sine', 0.2, 0, -40); noise(c, 0.25, 0.22, 0, 500, 'lowpass'); },
      zap: (c) => { tone(c, 1400 * r(), 0.09, 'sawtooth', 0.03, 0, -900); noise(c, 0.06, 0.1, 0, 4000, 'highpass'); },
      freeze: (c) => { [1568, 2093, 2637].forEach((f, i) => tone(c, f * r(), 0.12, 'sine', 0.035, i * 0.03)); },
      // monstres
      kill: (c) => { tone(c, 420 * r(), 0.1, 'square', 0.03, 0, -200); tone(c, 1320, 0.08, 'triangle', 0.025, 0.03); },
      bigKill: (c) => { tone(c, 220, 0.4, 'sawtooth', 0.08, 0, -150); noise(c, 0.5, 0.25, 0, 400, 'lowpass'); chord(c, [523, 659, 784, 1046], 0.35, 'triangle', 0.07, 0.09); },
      leak: (c) => { tone(c, 160, 0.35, 'sawtooth', 0.1, 0, -60); noise(c, 0.3, 0.2, 0, 300, 'lowpass'); },
      alarm: (c) => { tone(c, 880, 0.12, 'square', 0.05); tone(c, 660, 0.12, 'square', 0.05, 0.15); tone(c, 880, 0.12, 'square', 0.05, 0.3); },
      heal: (c) => { tone(c, 660 * r(), 0.18, 'sine', 0.025, 0, 330); },
      stomp: (c) => { tone(c, 60, 0.5, 'sine', 0.3, 0, -25); noise(c, 0.45, 0.3, 0, 220, 'lowpass'); },
      summon: (c) => { tone(c, 220, 0.4, 'sawtooth', 0.04, 0, 220); noise(c, 0.3, 0.1, 0.05, 900, 'bandpass'); },
      rebirth: (c) => { noise(c, 0.6, 0.2, 0, 1400, 'bandpass'); chord(c, [392, 523, 659, 784], 0.4, 'sawtooth', 0.05, 0.08); },
      charge: (c) => { noise(c, 0.35, 0.18, 0, 600, 'bandpass'); tone(c, 120, 0.3, 'sawtooth', 0.05, 0, 80); },
      barricade: (c) => { noise(c, 0.35, 0.3, 0, 700, 'bandpass'); tone(c, 180, 0.2, 'square', 0.06, 0.05, -100); },
      soldier: (c) => { tone(c, 300, 0.2, 'triangle', 0.05, 0, -150); },
      enrage: (c) => { [110, 117, 110, 117].forEach((f, i) => tone(c, f, 0.2, 'sawtooth', 0.09, i * 0.18)); },
      // construction
      build: (c) => { noise(c, 0.07, 0.25, 0, 900, 'bandpass'); noise(c, 0.07, 0.22, 0.1, 750, 'bandpass'); noise(c, 0.07, 0.2, 0.2, 820, 'bandpass'); tone(c, 330, 0.12, 'triangle', 0.06, 0.22); },
      upgrade: (c) => { chord(c, [523, 659, 784], 0.16, 'triangle', 0.07, 0.06); noise(c, 0.05, 0.12, 0, 5000, 'highpass'); },
      spec: (c) => { chord(c, [392, 523, 659, 784, 1046], 0.22, 'square', 0.05, 0.07); tone(c, 1568, 0.5, 'sine', 0.05, 0.38); },
      sell: (c) => { [1319, 1568, 1319, 1760].forEach((f, i) => tone(c, f, 0.08, 'triangle', 0.05, i * 0.05)); },
      chop: (c) => { for (let i = 0; i < 3; i++) { noise(c, 0.06, 0.3, i * 0.13, 1100 * r(), 'bandpass'); tone(c, 190 * r(), 0.08, 'sine', 0.12, i * 0.13, -60); } noise(c, 0.4, 0.12, 0.4, 500, 'lowpass'); },
      crack: (c) => { for (let i = 0; i < 2; i++) noise(c, 0.08, 0.35, i * 0.16, 2600 * r(), 'bandpass'); noise(c, 0.3, 0.2, 0.32, 300, 'lowpass'); tone(c, 1900 * r(), 0.1, 'triangle', 0.04, 0.3); },
      castleUp: (c) => { chord(c, [392, 523, 659, 784], 0.3, 'square', 0.06, 0.12); chord(c, [523, 659, 784, 1046], 0.6, 'triangle', 0.05, 0); },
      repair: (c) => { for (let i = 0; i < 3; i++) { noise(c, 0.05, 0.25, i * 0.12, 2200, 'bandpass'); tone(c, 880, 0.08, 'triangle', 0.04, i * 0.12); } },
      select: (c) => { tone(c, 1046, 0.05, 'triangle', 0.025); },
      error: (c) => { tone(c, 180, 0.15, 'square', 0.05); },
      plan: (c) => { [784, 988, 1175, 1568].forEach((f, i) => tone(c, f, 0.28, 'sine', 0.07, i * 0.09)); noise(c, 0.3, 0.06, 0.1, 6000, 'highpass'); },
      // capacités de la tour principale
      pluie: (c) => { for (let i = 0; i < 8; i++) noise(c, 0.08, 0.1, i * 0.04, 3000 + Math.random() * 1500, 'highpass'); },
      gel: (c) => { noise(c, 0.4, 0.15, 0, 5000, 'highpass'); [1319, 1760, 2349, 3136].forEach((f, i) => tone(c, f, 0.3, 'sine', 0.04, i * 0.05)); },
      reparation: (c) => { chord(c, [523, 784, 1046], 0.3, 'sine', 0.06, 0.1); noise(c, 0.1, 0.2, 0, 2200, 'bandpass'); },
      colere: (c) => { tone(c, 1800, 0.5, 'sine', 0.05, 0, -1500); tone(c, 70, 0.6, 'sine', 0.35, 0.45, -30); noise(c, 0.7, 0.4, 0.45, 350, 'lowpass'); },
      soin: (c) => { [659, 880, 1175, 1568].forEach((f, i) => tone(c, f, 0.3, 'sine', 0.05, i * 0.07)); noise(c, 0.25, 0.05, 0.1, 5000, 'highpass'); },
      cor: (c) => { tone(c, 196, 0.5, 'sawtooth', 0.06, 0); tone(c, 294, 0.5, 'sawtooth', 0.05, 0.02); tone(c, 392, 0.9, 'sawtooth', 0.06, 0.45); tone(c, 587, 0.9, 'square', 0.03, 0.47); },
      // vagues
      wave: (c) => { [392, 392, 523].forEach((f, i) => tone(c, f, 0.22, 'square', 0.05, i * 0.16)); tone(c, 196, 0.5, 'sawtooth', 0.04, 0.32); },
      boss: (c) => { [110, 104, 98].forEach((f, i) => tone(c, f, 0.45, 'sawtooth', 0.1, i * 0.24)); noise(c, 0.7, 0.14, 0, 300, 'lowpass'); },
      end: (c) => { chord(c, [523, 659, 784, 1046], 0.22, 'triangle', 0.07, 0.08); },
      victory: (c) => { chord(c, [523, 659, 784, 1046], 0.3, 'square', 0.07, 0.11); chord(c, [1046, 1319, 1568], 0.8, 'triangle', 0.06, 0); },
      lose: (c) => { [392, 330, 262, 196].forEach((f, i) => tone(c, f, 0.4, 'triangle', 0.08, i * 0.2)); noise(c, 0.8, 0.15, 0.2, 250, 'lowpass'); }
    };

    /* ---- musique : séquenceur (mélodie + contre-chant + basse + percussions), une mélodie par zone ---- */
    const N = (n) => 440 * Math.pow(2, (n - 69) / 12); // note MIDI → Hz
    const _ = null;
    // mel : 32 croches ; bas : 16 croches ; kick / snare / hat : motifs de 16 ; vague : même zone, plus rapide et plus rythmée
    const THEMES = {
      champ: { // Clairière : air de fête champêtre, majeur, flûte et tambourin
        build: { bpm: 104, lead: 'triangle', leadVol: 0.09, bass: 'triangle', bassVol: 0.09, kick: 'x.......x.......', snare: '', hat: 0.015,
          mel: [72, _, 74, 76, 79, _, 76, _, 77, 76, 74, _, 72, _, _, _, 69, _, 72, 74, 76, _, 74, 72, 74, _, 67, _, 72, _, _, _],
          bas: [48, _, 55, _, 53, _, 55, _, 48, _, 55, _, 43, _, 55, _] },
        wave: { bpm: 138, lead: 'square', leadVol: 0.045, bass: 'square', bassVol: 0.05, kick: 'x...x...x...x...', snare: '....x.......x...', hat: 0.035,
          mel: [72, 76, 79, 76, 81, _, 79, 76, 77, 76, 74, 72, 74, _, 67, _, 72, 76, 79, 84, 83, _, 79, 77, 76, 74, 72, 74, 72, _, _, _],
          bas: [48, 48, 55, 55, 53, 53, 55, 55, 48, 48, 55, 55, 43, 43, 55, 55] }
      },
      foret: { // Forêt : complainte folklorique en ré dorien, flûte et bourdon
        build: { bpm: 92, lead: 'sine', leadVol: 0.1, bass: 'triangle', bassVol: 0.11, kick: 'x.......x...x...', snare: '', hat: 0.012,
          mel: [62, _, 65, _, 67, 69, 67, 65, 64, _, 62, _, 60, _, 62, _, 69, _, 72, 71, 69, _, 67, 65, 67, _, 64, _, 62, _, _, _],
          bas: [38, _, _, _, 45, _, _, _, 36, _, _, _, 43, _, 45, _] },
        wave: { bpm: 126, lead: 'triangle', leadVol: 0.08, bass: 'sawtooth', bassVol: 0.05, kick: 'x..x..x.x..x..x.', snare: '....x.......x..x', hat: 0.03,
          mel: [74, 72, 69, 72, 74, _, 77, 76, 74, 72, 69, _, 67, 69, 72, _, 74, 72, 69, 67, 65, _, 67, 69, 70, 69, 67, 65, 62, _, _, _],
          bas: [38, 38, 50, 38, 36, 36, 48, 36, 34, 34, 46, 34, 36, 36, 48, 45] }
      },
      mine: { // Caverne : mélodie grave et mystérieuse en la mineur (phrygien), échos de cristal
        build: { bpm: 76, lead: 'square', leadVol: 0.04, bass: 'triangle', bassVol: 0.13, kick: 'x...........x...', snare: '', hat: 0, bell: 0.04,
          mel: [57, _, _, 60, 58, _, 57, _, 64, _, 63, _, 60, _, _, _, 57, _, 58, 60, 62, _, 60, 58, 57, _, _, _, 52, _, _, _],
          bas: [33, _, _, _, 34, _, _, _, 33, _, _, _, 28, _, _, _] },
        wave: { bpm: 112, lead: 'sawtooth', leadVol: 0.03, bass: 'square', bassVol: 0.06, kick: 'x.x...x.x.x...x.', snare: '....x.......x...', hat: 0.025, bell: 0.03,
          mel: [69, _, 70, 69, 67, _, 65, 64, 65, _, 64, 62, 60, _, 64, _, 69, _, 72, 70, 69, _, 67, 65, 64, 65, 64, 62, 57, _, _, _],
          bas: [33, 33, 45, 33, 34, 34, 46, 34, 33, 33, 45, 33, 28, 28, 40, 31] }
      }
    };
    // musique de la zone (remplace l'ambiance du site pendant la partie)
    function startMusic(zone, mood, boss) {
      const Tz = THEMES[zone];
      if (Tz) GA.playMusic(`bastion:${zone}:${mood}${boss ? ':boss' : ''}`, Tz[mood] || Tz.build, boss);
    }
    function stopMusic() { GA.stopMusic('bastion:'); }
    return {
      // gap : délai minimal (s) entre deux déclenchements du même effet
      play(name, gap) {
        const now = performance.now() / 1000;
        if (last[name] && now - last[name] < (gap || 0.045)) return;
        last[name] = now;
        if (prefs.muted) return;
        const c = GA.ctx();
        if (c && SFX[name]) try { SFX[name](c); } catch (e) { /* audio indisponible */ }
      },
      startMusic, stopMusic, musicKey: () => GA.musicKey(),
      get muted() { return GA.muted(); }
    };
  })();
  // Réglages du son : les mêmes que le bouton 🔊 du haut de la page
  const soundControls = () => window.GameAudio.controls();
  window.GameAudio.onChange(() => { const mb = document.getElementById('bsMute'); if (mb) mb.textContent = window.GameAudio.icon(); });

  /* ============================== Chargement et synchronisation ============================== */
  async function load() {
    try { const r = await api('/api/bastion'); S = r.bastion; render(); }
    catch (e) { const root = $('#bastionRoot'); if (root) root.replaceChildren(el('div', { class: 'panel error' }, e.message)); }
  }
  const runKey = (run) => run.zone + ':' + run.G.seed;
  // Réponse complète du serveur (accueil, fin de vague, fin de partie)
  function applyState(st, user, checkSync) {
    S = st;
    if (user && window.PlayerApp) window.PlayerApp.setUser(user);
    const run = S.run;
    if (!run || !V || V.key !== runKey(run)) { render(); return; }
    // nouvelles entrées du journal (gardien vaincu, œuf, remboursement, victoire)
    for (const line of run.log.slice(V.logSeen)) { toast(line); if (line.includes('Plan trouvé')) Sound.play('plan', 0.3); }
    V.logSeen = run.log.length;
    if (run.G.phase !== 'wave') {
      const mine = V.G;
      V.G = BS.clone(run.G);
      for (const op of V.pending) BS.act(V.G, op); // actions pas encore envoyées
      // (les plans trouvés sur un gardien sont ajoutés par le serveur : on ne les compare pas)
      const same = (g) => JSON.stringify({ ...g, unlocked: 0 });
      if (checkSync && !V.pending.length && same(mine) !== same(V.G)) console.warn('Bastion : état local différent de celui du serveur, resynchronisé');
      V.acked = run.nops;
    }
    V.staticKey = ''; hudCache = '';
    const ab = $('#bsPlansBtn'); if (ab) ab.textContent = `📜 ${S.unlocked.length}`;
    if (run.over) { showOver(); return; }
    if (run.G.phase === 'won') showWon();
    renderPanel(); renderBars();
  }
  function failSync(e) {
    toast(e.message || 'Erreur');
    Sound.play('error');
    if (e.data && e.data.bastion) { S = e.data.bastion; V = null; render(); } else load();
  }
  async function send(path, body) {
    if (busy) return;
    busy = true;
    try { const r = await api(path, { body }); busy = false; applyState(r.bastion, r.user); }
    catch (e) { busy = false; toast(e.message); if (e.data && e.data.bastion) { S = e.data.bastion; render(); } }
  }

  /* ============================== Rendu de l'onglet ============================== */
  function render() {
    const root = $('#bastionRoot');
    if (!root || !S) return;
    const run = S.run;
    if (run) {
      if (!V || V.key !== runKey(run)) startView(run);
      root.replaceChildren(gameView());
      hudCache = '';
      setLand(V.land, false);
      if (!V.raf) V.raf = requestAnimationFrame(loop);
      renderPanel(); renderBars();
      if (run.over) showOver(); else if (run.G.phase === 'won') showWon();
    } else {
      V = null;
      Sound.stopMusic();
      document.body.classList.remove('bs-noscroll');
      root.replaceChildren(lobby());
    }
  }

  /* ------------------------------ accueil ------------------------------ */
  const thumbs = {};
  function thumbCanvas(zone) {
    const c = el('canvas', { class: 'bs-thumb', width: 480, height: Math.round((480 * MH) / MW) });
    requestAnimationFrame(() => {
      if (!thumbs[zone]) {
        const map = BS.genMap(zone, 20240 + zone.length), G = { zone, cells: map.cells, path: map.path, castle: { ...map.castle, lvl: 2, hp: B.CASTLE.hp[1] }, b: [] };
        const cv = document.createElement('canvas'); cv.width = MW; cv.height = MH;
        const x = cv.getContext('2d');
        BA.drawGround(x, G);
        const items = [];
        for (let r = 0; r < ROWS; r++) for (let cc = 0; cc < COLS; cc++) { const v = G.cells[r * COLS + cc]; if (v >= 2 && v <= 4) items.push([r, () => BA.drawObstacle(x, v, cc, r, zone)]); }
        items.push([G.castle.r + 1, () => BA.drawCastle(x, G, 0)]);
        // quelques bâtiments et monstres pour l'ambiance
        const demo = [['archers', 2], ['mage', 3], ['catapulte', 1], ['marche', 2]];
        let k = 0;
        for (const [pc, pr] of G.path.slice(6)) for (const [dc, dr] of [[0, -1], [0, 1]]) {
          const cc = pc + dc, rr = pr + dr;
          if (k >= demo.length || BS.cellAt(G, cc, rr) !== 0 || G.b.some((b) => b.c === cc && b.r === rr) || (k && Math.abs(cc - G.b[k - 1].c) < 3)) continue;
          const b = { id: k, t: demo[k][0], c: cc, r: rr, lvl: demo[k][1], spec: null };
          G.b.push(b); items.push([rr, () => BA.drawBuilding(x, b, 0)]); k++;
        }
        const geo = BS.geo(G), mobs = B.ZONES[zone].roster;
        [mobs.normal[0], mobs.rapide[0], (mobs.volant || mobs.blinde)[0]].forEach((mk, i) => {
          const m = { d: 3 + i * 1.6, fly: false, seg: 0 }; BS.place(geo, m);
          items.push([m.y, () => A.drawMob(x, mk, m.x * CELL, m.y * CELL + 14, { size: A.mobFit(mk, 44, 50), t: 0.4 + i, facing: 0 })]);
        });
        items.sort((a, b2) => a[0] - b2[0]).forEach((it) => it[1]());
        thumbs[zone] = cv;
      }
      c.getContext('2d').drawImage(thumbs[zone], 0, 0, c.width, c.height);
    });
    return c;
  }

  // Grêlons du joueur : les mêmes que pour acheter des glaçons (valeur à jour de la page, sinon celle du serveur)
  const myGold = () => { const me = window.PlayerApp && window.PlayerApp.me(); return me && Number.isFinite(me.gold) ? me.gold : S.gold || 0; };
  // Accueil en sous-onglets (comme le camp des expéditions), retenus d'une visite à l'autre
  const SECTIONS = { jouer: { icon: '🗺️', name: 'Parties' }, forge: { icon: '⚒️', name: 'Forge' }, plans: { icon: '📜', name: 'Plans' } };
  let section = (() => { try { const v = localStorage.getItem('bastionSection'); return SECTIONS[v] ? v : 'jouer'; } catch (e) { return 'jouer'; } })();
  function setSection(k) { section = k; try { localStorage.setItem('bastionSection', k); } catch (e) { /* stockage indisponible */ } render(); }
  // améliorations de la Forge achetables tout de suite (pastille du sous-onglet)
  const forgeReady = () => Object.keys(B.META).filter((k) => { const c = GD.bastionMetaCost(k, (S.meta || {})[k] || 0); return c !== null && (S.runes || 0) >= c; }).length;
  const forgeLevels = () => Object.entries(B.META).reduce((a, [k, M]) => a + Math.min(M.max, (S.meta || {})[k] || 0), 0);
  const forgeTotal = () => Object.values(B.META).reduce((a, M) => a + M.max, 0);
  function sectionNav() {
    const open = Object.keys(B.ZONES).filter((k) => S.open[k]).length;
    const info = {
      jouer: [`${open} / ${Object.keys(B.ZONES).length} zones ouvertes`, 0],
      forge: [`${B.RUNES.icon} ${S.runes || 0} · niv. ${forgeLevels()}/${forgeTotal()}`, forgeReady()],
      plans: [`${S.unlocked.length} / ${GD.bastionPlanKeys().length} trouvés`, 0]
    };
    return el('nav', { class: 'mini-sections bs-sections' }, ...Object.entries(SECTIONS).map(([k, X]) => el('button', { class: section === k ? 'active' : '', onclick: () => setSection(k) },
      el('span', { class: 'ms-ic' }, X.icon), el('span', { class: 'ms-txt' }, el('b', {}, X.name), el('span', { class: 'small' }, info[k][0])),
      info[k][1] ? el('span', { class: 'badge', title: 'Améliorations que tes Runes peuvent acheter' }, String(info[k][1])) : '')));
  }
  // carte d'une zone (trois côte à côte) : image, description, monstres, record, lancement
  function zoneCard(k, Z, gold) {
    const open = S.open[k], best = S.best[k] || 0, wins = S.wins[k] || 0, price = GD.bastionPrice(k);
    const roles = Object.keys(Z.roster).map((r) => B.ROLES[r].icon + ' ' + B.ROLES[r].name.toLowerCase()).join(', ');
    return el('div', { class: 'panel bs-card' + (open ? '' : ' locked') },
      thumbCanvas(k),
      el('h3', {}, `${Z.icon} ${Z.name}`),
      el('p', { class: 'small' }, Z.desc),
      el('p', { class: 'small muted' }, `Monstres : ${roles}. Gardiens aux manches 10, 20 et 30.`),
      el('p', { class: 'small' }, `🏆 Record : ${best ? `${best} manche${best > 1 ? 's' : ''}` : '—'} · victoires : ${wins}${Z.xp > 1 ? ` · XP ×${String(Z.xp).replace('.', ',')}` : ''} · 📜 plans : ${planCount(k)}`),
      open ? el('button', { class: 'primary', disabled: busy || gold < price, title: gold < price ? `Il faut ${price} Grêlons (les mêmes que pour acheter des glaçons)` : '', onclick: () => startGame(k) }, `Lancer une partie (${price} 🌨️)`)
        : el('p', { class: 'small bs-lock' }, `🔒 Gagne une partie dans la zone « ${B.ZONES[Z.unlock].name} » pour débloquer cette zone.`));
  }
  function lobby() {
    const gold = myGold();
    const head = el('div', { class: 'panel bs-head' },
      el('div', {}, el('h2', { style: 'margin:0' }, '🏰 Bastion'), el('p', { class: 'small muted', style: 'margin:4px 0 0' }, 'Défense de tour solo : une carte différente à chaque partie.')),
      el('div', { class: 'mini-res' },
        el('span', { class: 'chip gold' }, `🌨️ ${gold} Grêlons`),
        el('span', { class: 'chip bs-runes', title: `${B.RUNES.name} : méta-progression du Bastion (Forge du bastion)` }, `${B.RUNES.icon} ${S.runes || 0} ${B.RUNES.name}`),
        el('span', { class: 'chip' }, `🎮 ${S.games} partie${S.games > 1 ? 's' : ''}`)));
    const body = section === 'forge' ? [forgePanel()] : section === 'plans' ? [plansPanel()] : [
      el('div', { class: 'panel row bs-daily' }, el('span', {}, '📅 Défi du Bastion du jour : même carte, mêmes bâtiments et même Forge pour tout le monde. Gratuit, un essai.'),
        el('span', { class: 'spacer' }), el('button', { class: 'small', onclick: () => $('#tabs [data-tab="daily"]').click() }, 'Voir le défi du jour')),
      el('div', { class: 'grid three' }, ...Object.entries(B.ZONES).map(([k, Z]) => zoneCard(k, Z, gold))),
      el('p', { class: 'small muted' }, '🏆 Le classement des meilleurs bastions est dans l’onglet Classement (rubrique 👥 Communauté).'),
      rulesPanel()];
    return el('div', {}, head, sectionNav(), ...body);
  }
  async function startGame(zone) {
    if (busy) return;
    if (!(await ask(`Une partie dans la zone « ${B.ZONES[zone].name} » coûte ${GD.bastionPrice(zone)} Grêlons (${GD.bastionRefund(GD.bastionPrice(zone))} rendus si tu atteins la manche ${B.REFUND_WAVE}). La lancer ?`, { title: '🏰 Nouvelle partie', ok: 'C’est parti !' }))) return;
    Sound.play('wave');
    send('/api/bastion/start', { zone });
  }

  /* Forge du bastion : méta-progression. Les Runes gagnées à chaque manche achètent des améliorations permanentes,
   * appliquées à partir de la partie suivante (jamais au défi du jour). */
  function forgePanel() {
    const R = B.RUNES, meta = S.meta || {}, runes = S.runes || 0;
    const items = Object.entries(B.META).map(([k, M]) => {
      const lvl = meta[k] || 0, cost = GD.bastionMetaCost(k, lvl), maxed = cost === null;
      return el('div', { class: 'bs-forge-item' + (maxed ? ' maxed' : '') },
        el('div', { class: 'bs-forge-top' }, el('span', { class: 'bs-forge-icon' }, M.icon),
          el('div', {}, el('b', {}, M.name), el('div', { class: 'small muted' }, M.desc))),
        el('div', { class: 'bs-forge-pips', title: `Niveau ${lvl} / ${M.max}` }, ...Array.from({ length: M.max }, (_, i) => el('span', { class: i < lvl ? 'on' : '' }))),
        el('div', { class: 'row small', style: 'gap:6px' },
          el('span', {}, lvl ? el('b', {}, GD.bastionMetaText(k, lvl)) : el('span', { class: 'muted' }, 'aucun bonus')),
          maxed ? '' : el('span', { class: 'muted' }, `→ ${GD.bastionMetaText(k, lvl + 1)}`),
          el('span', { class: 'spacer' }),
          maxed ? el('span', { class: 'chip ok small' }, '✓ Maximum')
            : el('button', { class: 'small' + (runes >= cost ? ' primary' : ''), disabled: busy || runes < cost, title: runes < cost ? `Il te manque ${cost - runes} ${R.name}` : '', onclick: () => buyMeta(k) }, `Niv. ${lvl + 1} · ${cost} ${R.icon}`)));
    });
    const levels = forgeLevels(), total = forgeTotal();
    return el('div', { class: 'panel', id: 'bsForge' },
      el('div', { class: 'row' }, el('h2', { style: 'margin:0' }, '⚒️ Forge du bastion'), el('span', { class: 'spacer' }),
        el('span', { class: 'chip' }, `⚒️ ${levels} / ${total} niveaux`), el('span', { class: 'chip bs-runes' }, `${R.icon} ${runes} ${R.name}`)),
      el('p', { class: 'small muted' }, `Chaque manche survécue rapporte des ${R.name} ${R.icon} : elles achètent des améliorations permanentes, à partir de la partie suivante.`),
      el('details', { class: 'mini-more small' }, el('summary', {}, 'En détail'), el('p', { class: 'muted' }, `Chaque manche survécue rapporte des ${R.name} ${R.icon} (${R.wave} par manche, +${R.boss} par gardien, +${R.win} pour la victoire ; ×${String(R.zone.foret).replace('.', ',')} dans la Forêt, ×${String(R.zone.mine).replace('.', ',')} dans la Caverne), versées tout de suite, même si la partie est perdue ensuite. Elles achètent des améliorations permanentes pour toutes tes parties, à partir de la suivante. Le défi du jour en rapporte aussi (même barème), mais il impose sa propre « Forge du jour », la même pour tout le monde (tes améliorations n’y comptent pas).`)),
      S.run && !S.run.over && !S.run.daily ? el('p', { class: 'small bs-lock' }, '⏳ Une partie est en cours : ce que tu achètes maintenant s’appliquera à la prochaine.') : '',
      el('div', { class: 'bs-forge' }, ...items));
  }
  async function buyMeta(key) {
    if (busy) return;
    busy = true;
    try {
      const d = await api('/api/bastion/meta', { body: { key } });
      S = d.bastion; if (d.user && window.PlayerApp) window.PlayerApp.setUser(d.user);
      Sound.play('upgrade');
      toast(`${B.META[key].icon} ${B.META[key].name} : niveau ${(S.meta || {})[key] || 0} (${GD.bastionMetaText(key, (S.meta || {})[key] || 0)})`);
    } catch (e) { toast(e.message); if (e.data && e.data.bastion) S = e.data.bastion; }
    busy = false;
    render();
  }

  // Plans : collection par zone (les gardiens de chaque zone lâchent les plans de cette zone, jamais en double)
  const planCount = (zone) => { const all = GD.bastionPlanKeys(zone); return `${all.filter((k) => S.unlocked.includes(k)).length}/${all.length}`; };
  const planHint = (key) => { const z = B.ZONES[GD.bastionPlanZone(key)]; return z ? `plan à trouver sur les gardiens de la zone ${z.icon} ${z.name}` : 'plan à trouver'; };
  function plansPanel() {
    const tabs = el('nav', { class: 'tabs' }, ...Object.entries(B.ZONES).map(([k, Z]) => el('button', { class: plansZone === k ? 'active' : '', onclick: () => { plansZone = k; refreshPlans(); } }, `${Z.icon} ${Z.name} · ${planCount(k)}`)));
    const list = Object.entries(B.BUILDINGS).filter(([, T]) => T.zone === plansZone).map(([t, T]) => {
      const own = !T.plan || S.unlocked.includes(t);
      // plans trouvés pendant la partie en cours : utilisables seulement à partir de la partie suivante
      const fresh = (k) => !!(S.run && (S.run.found || []).includes(k));
      const status = !T.plan ? el('span', { class: 'chip ok' }, 'De base') : own && fresh(t) ? el('span', { class: 'chip gold', title: 'Trouvé pendant cette partie' }, '🆕 Prochaine partie') : own ? el('span', { class: 'chip ok' }, '✓ Plan trouvé') : el('span', { class: 'chip muted' }, '🔒 À trouver');
      const specs = Object.entries(T.specs).map(([sk, sp]) => {
        const have = S.unlocked.includes(`${t}/${sk}`);
        return el('div', { class: 'bs-spec' + (have ? ' on' : '') },
          el('span', {}, `${sp.icon} `, el('b', {}, sp.name), el('span', { class: 'small muted' }, ` — ${sp.desc}`)),
          el('span', { class: 'chip small' + (have ? (fresh(`${t}/${sk}`) ? ' gold' : ' ok') : ' muted'), title: have && fresh(`${t}/${sk}`) ? 'Trouvé pendant cette partie : utilisable à la prochaine' : '' }, have ? (fresh(`${t}/${sk}`) ? '🆕' : '✓') : '🔒'));
      });
      return el('div', { class: 'bs-atelier-item' + (own ? '' : ' locked') },
        el('div', { class: 'bs-atelier-top' }, BA.iconCanvas(t, 3, null, 56),
          el('div', { class: 'bs-atelier-txt' }, el('div', { class: 'row', style: 'gap:6px' }, el('b', {}, `${T.icon} ${T.name}`), status), el('div', { class: 'small muted' }, `${B.CATS[T.cat].icon} ${B.CATS[T.cat].name} — ${T.desc}`))),
        el('div', { class: 'small muted' }, 'Spécialisations :'), ...specs);
    });
    return el('div', { class: 'panel', id: 'bsPlans' },
      el('div', { class: 'row' }, el('h2', { style: 'margin:0' }, '📜 Plans'), el('span', { class: 'spacer' }), el('span', { class: 'chip' }, `📜 ${S.unlocked.length} / ${GD.bastionPlanKeys().length} trouvés`)),
      el('p', { class: 'small muted' }, 'Les gardiens de chaque zone lâchent ses plans (jamais en double) : un plan débloque un bâtiment ou une spécialisation à partir de la partie suivante.'),
      el('details', { class: 'mini-more small' }, el('summary', {}, 'En détail'), el('p', { class: 'muted' }, `Chaque zone a ses plans : ses gardiens (manches 10, 20, 30…) en lâchent un, tiré au hasard parmi ceux que tu n’as pas encore — jamais de doublon (${B.PLANS.final} pour le gardien de la manche ${B.WIN_WAVE}, ${B.PLANS.firstWin} de plus à la première victoire dans la zone). Chaque gardien a un nombre maximal de plans à donner (toutes parties confondues), et un œuf de familier remplace son plan. Un plan débloque un bâtiment ou une spécialisation pour toutes tes parties, à partir de la suivante ; la spécialisation d’un bâtiment à plan ne tombe qu’une fois son plan trouvé. Les bâtiments « De base » sont disponibles dès le départ : seules leurs spécialisations sont à trouver.`)),
      tabs,
      // plafond de plans de chaque gardien de la zone (toutes parties confondues)
      el('div', { class: 'bs-boss-caps small' }, '👑 Plans donnés par les gardiens : ', ...B.ZONES[plansZone].bosses.map((k, i) => {
        const cap = GD.bastionBossCap(plansZone, i), n = Math.min(cap, (S.bossPlans || {})[`${plansZone}:${i}`] || 0);
        return el('span', { class: 'chip small' + (n >= cap ? ' muted' : '') }, `${(GD.MOBS[k] || {}).name || k} (manche ${(i + 1) * 10}) ${n}/${cap}`);
      }), el('span', { class: 'muted' }, ` · 🥚 un œuf (${Math.round(B.EGG_CHANCE * 100)} %) remplace le plan`)),
      el('div', { class: 'bs-atelier' }, ...list));
  }
  // la collection est affichée à l'accueil, ou par-dessus la carte pendant une partie
  function refreshPlans() { if (V && V.plansOpen) openPlans(); else render(); }
  function openPlans() {
    if (!V) return;
    V.plansOpen = true;
    overlay([plansPanel(), el('div', { class: 'mini-panel-btns' }, el('span', { class: 'spacer' }), el('button', { class: 'primary', onclick: closeOverlay }, 'Fermer'))], true);
  }
  // Arsenal du défi du jour : bâtiments permis et leur seule spécialisation (G.unlocked = l'arsenal)
  function openArsenal() {
    const G = V && V.G;
    if (!G || !G.rules || !G.rules.only) return;
    const rule = GD.dailyRule(G.rules.id), wv = GD.dailyWave(G.rules.wave);
    const rows = G.rules.only.map((t) => {
      const T = B.BUILDINGS[t], sp = Object.keys(T.specs).find((k) => G.unlocked.includes(`${t}/${k}`)), Sp = sp && T.specs[sp];
      return el('div', { class: 'bs-atelier-item' }, el('div', { class: 'bs-atelier-top' }, BA.iconCanvas(t, Sp ? 3 : 1, sp || null, 48),
        el('div', { class: 'bs-atelier-txt' }, el('b', {}, `${T.icon} ${T.name}`), el('div', { class: 'small muted' }, `${B.CATS[T.cat].icon} ${B.CATS[T.cat].name} — ${T.desc}`),
          Sp ? el('div', { class: 'small' }, `Spécialisation : ${Sp.icon} `, el('b', {}, Sp.name), ` — ${Sp.desc}`) : '')));
    });
    overlay([el('h3', {}, '🧰 Arsenal du jour'),
      el('p', { class: 'small muted' }, 'Le même pour tout le monde, quels que soient tes plans : seuls ces bâtiments, chacun avec une seule spécialisation.'),
      el('ul', { class: 'small' }, el('li', {}, el('b', {}, `${rule.icon} ${rule.name} : `), rule.desc), wv ? el('li', {}, el('b', {}, `${wv.icon} ${wv.name} : `), wv.desc) : ''),
      el('div', { class: 'bs-atelier' }, ...rows),
      G.meta ? el('p', { class: 'small' }, el('b', {}, '⚒️ Forge du jour'), ' (la même pour tout le monde) : ',
        Object.keys(B.META).filter((k) => G.meta[k]).map((k) => `${B.META[k].icon} ${B.META[k].name} ${GD.bastionMetaText(k, G.meta[k])}`).join(' · ')) : '',
      el('div', { class: 'mini-panel-btns' }, el('span', { class: 'spacer' }), el('button', { class: 'primary', onclick: closeOverlay }, 'Fermer'))], true);
  }
  // confirmation affichée dans la partie (elle suit la rotation du mode paysage)
  function confirmIn(title, text, ok) {
    return new Promise((resolve) => {
      const done = (v) => { closeOverlay(); resolve(v); };
      overlay([el('h3', {}, title), el('p', {}, text), el('div', { class: 'mini-panel-btns' }, el('span', { class: 'spacer' }), el('button', { onclick: () => done(false) }, 'Annuler'), el('button', { class: 'danger', onclick: () => done(true) }, ok))]);
    });
  }
  function openSound() {
    overlay([el('h3', {}, '🔊 Son'), el('p', { class: 'small muted' }, `Une mélodie par zone (plus rythmée pendant les vagues, grondante quand un gardien est là) et des bruitages pour chaque action.`), soundControls(),
      el('div', { class: 'mini-panel-btns' }, el('span', { class: 'spacer' }), el('button', { class: 'primary', onclick: closeOverlay }, 'Fermer'))]);
  }
  function closeOverlay() { if (V) V.plansOpen = false; const o = $('#bsOverlay'); if (o) { o.classList.add('hidden'); o.classList.remove('bs-fixed'); o.onclick = null; } renderPanel(); }


  function rulesPanel() {
    const zones = Object.values(B.ZONES).map((z) => `${z.icon} ${z.name}`).join(', puis ');
    return el('details', { class: 'panel small mini-howto' }, el('summary', {}, el('b', {}, '❓ Comment ça marche (prix, manches, bâtiments, monstres, commandes)')),
      el('ul', {},
        el('li', {}, `Une partie coûte ${Object.keys(B.ZONES).map((z) => `${GD.bastionPrice(z)} Grêlons (${B.ZONES[z].icon} ${B.ZONES[z].name})`).join(', ')} ; atteindre la manche ${B.REFUND_WAVE} (survivre aux ${B.REFUND_WAVE - 1} premières) en rend la moitié. Survivre à la manche ${B.WIN_WAVE}, c’est la victoire : la zone suivante se débloque, et tu peux continuer en mode infini (1 glaçon 🧊 à la manche ${B.GLACON_FROM}, puis toutes les ${B.GLACON_EVERY} manches).`),
        el('li', {}, `${B.RUNES.icon} Chaque manche survécue rapporte des ${B.RUNES.name}, à dépenser dans la ⚒️ Forge du bastion (sous-onglet ⚒️ Forge) : des améliorations permanentes pour tes prochaines parties. Les monstres sont plus coriaces, plus rapides et frappent plus fort (selon leur type), de plus en plus : ${Math.round(B.HARD_RAMP.from * 100)} % de ce renforcement à la manche 1, tout à partir de la manche ${B.HARD_RAMP.full}. Sans améliorations, la victoire est rare. Le 🕊️ Sceau d’apaisement de la Forge baisse un peu la difficulté.`),
        el('li', {}, `Les PV des monstres montent doucement au début, plus vite après la manche ${B.SCALE.lateFrom}, et encore de ${Math.round(B.SCALE.hpExp * 100)} % par manche en mode infini (après la manche ${B.SCALE.expFrom}). Les gardiens sont lents mais font très mal s’ils atteignent la tour.`),
        el('li', {}, `Zones, de plus en plus difficiles : ${zones}. La carte (${B.COLS} × ${B.ROWS} cases) est tirée au hasard à chaque partie : ta tour principale est au milieu, et un chemin sinueux y mène depuis un bord, entouré d’herbe, d’arbres, de rochers et de filons d’or.`),
        el('li', {}, `Entre deux vagues, prends tout ton temps : construis, améliore (3 niveaux, une spécialisation au choix au niveau 4 — il faut son plan —, puis les niveaux 5 et 6, bien plus forts), vends (remboursé en entier tant que la vague suivante n’a pas commencé, 70 % ensuite), défriche un arbre ou un rocher (contre de l’or) et améliore la tour principale (${B.CASTLE.hp.length} niveaux) : plus de PV, un tir plus fort, un territoire plus grand, des bâtiments de plus haut niveau et une capacité à lancer pendant les vagues tous les 2 niveaux.`),
        el('li', {}, `Chaque exemplaire en plus d’un même bâtiment coûte plus cher : +${Math.round(B.EXTRA.attaque * 100)} % par tour d’attaque du même type déjà construite, +${Math.round(B.EXTRA.production * 100)} % par bâtiment de production ou de richesse du même type (le 2e marché coûte ${Math.round((1 + B.EXTRA.richesse) * 100)} %, le 3e ${Math.round((1 + 2 * B.EXTRA.richesse) * 100)} %…). La production et la richesse sont aussi limitées : au plus le niveau de la tour principale + ${B.ECO_CAP} bâtiments de chaque type. La Forge réduit ces surcoûts (🛠️ Ateliers d’armes, 🏘️ Urbanisme).`),
        el('li', {}, `🔨 Réparer (entre deux vagues) : +${B.CASTLE.repair.hp} PV contre ${B.CASTLE.repair.cost.pierre} pierre (+${B.CASTLE.repair.perWave} par manche), ×${String(B.CASTLE.repair.mul).replace('.', ',')} à chaque réparation, ${B.CASTLE.repair.max} fois au plus par entracte.`),
        el('li', {}, `✨ Capacités de la tour principale : ${Object.values(B.ABILITIES).filter((a) => !a.meta).map((a) => `${a.icon} ${a.name} (niveau ${a.level})`).join(', ')}. La Pluie de flèches et la Colère du bastion frappent selon les PV des monstres de la manche (${Math.round(B.ABILITIES.pluie.hpPct * 100)} % et ${Math.round(B.ABILITIES.colere.hpPct * 100)} % des PV d’un monstre normal, sans le renforcement du mode infini).`),
        el('li', {}, 'La tour principale tire sur une grande zone, presque tout le territoire de départ. Les bâtiments d’attaque frappent dans leur zone d’attaque (affichée quand tu les choisis). Les bâtiments de support ralentissent, révèlent les camouflés, bloquent le chemin ou soignent ; la production donne du bois et de la pierre, la richesse de l’or, après chaque vague.'),
        el('li', {}, `💗 Soin d’urgence (pendant une vague, à débloquer dans la Forge : ${B.META.soin.icon} ${B.META.soin.name}) : rend ${Math.round(B.META.soin.per * 100)} à ${Math.round(B.META.soin.per * B.META.soin.max * 100)} % des PV de la tour principale (selon la Forge) contre de l’or ; il coûte ${B.ABILITIES.soin.cost.base} or (+${B.ABILITIES.soin.cost.perWave} or à chaque manche) + ${B.ABILITIES.soin.cost.perSec} or par seconde écoulée dans la manche, ×${String(B.ABILITIES.soin.cost.mul).replace('.', ',')} à chaque nouvel usage dans la même manche.`),
        el('li', {}, 'Synergies : deux bâtiments qui se touchent (côté commun) se renforcent (une pastille sur la carte par côté partagé : ⚔ dégâts, ◎ zone, » vitesse, ♥ PV / soins, ↻ retour, + production) — bannière et phare pour les tours voisines, scierie et arbres, carrière et rochers, marché entouré de commerces, fermes et tavernes pour les casernes… Les liens actifs sont affichés sur la carte.'),
        el('li', {}, 'Monstres : normaux, rapides, blindés (armure : la magie l’ignore), volants (droit vers la tour, hors de portée des catapultes), séparateurs, soigneurs (leurs soins ne se cumulent pas, et ils ne se soignent pas entre eux) et camouflés (il faut un phare). Un gardien toutes les 10 manches. Chaque monstre qui atteint la tour lui fait perdre des PV. Avant de lancer une manche, clique sur un monstre de l’aperçu de la vague pour voir sa fiche (PV, armure, vitesse, dégâts, or, particularités).'),
        el('li', {}, `Plans : chaque zone a les siens (bâtiments et spécialisations) ; chaque gardien vaincu en lâche un, tiré au hasard parmi ceux que tu n’as pas encore (jamais de doublon). Récompenses aussi : de l’XP à chaque manche gagnée (versée en fin de partie) et parfois un œuf de familier (${Math.round(B.EGG_CHANCE * 100)} %) sur un gardien. Les ressources de la partie (or, bois, pierre) disparaissent à la fin : le Bastion ne rapporte pas de ressources des expéditions.`),
        el('li', {}, 'Commandes : clic (ou toucher) sur une case · glisser pour déplacer la carte zoomée · 🔍 / Ctrl + molette / deux doigts : zoom · ⛶ plein écran (sur téléphone : en paysage, la carte est tournée si le téléphone reste en portrait) · Espace : lancer la vague (pendant une vague : pause) · 1, 2, 3 : vitesse · Z : toutes les zones d’attaque · Échap : annuler.')));
  }

  /* ------------------------------ vue de la partie ------------------------------ */
  function startView(run) {
    V = {
      key: runKey(run), G: BS.clone(run.G), acked: run.nops, pending: [], speed: V ? V.speed : 1, paused: false,
      sel: null, hover: null, targeting: null, abilQueue: [], ev: [], fx: [], texts: [], prev: new Map(), prevP: new Map(), face: new Map(), projStart: new Map(),
      acc: 0, t: 0, last: 0, shake: 0, banner: null, ending: false, zones: false, logSeen: run.log.length, staticKey: '', raf: 0, panelKey: '',
      cam: V && V.cam ? V.cam : { z: 1, x: 0, y: 0 }, land: V ? V.land : isPhone(), k: 1
    };
    if (V.G.phase === 'wave') resumeWave(run);
  }
  // Partie reprise pendant une vague : la vague est rejouée jusqu'au moment où elle en était (capacités comprises)
  function resumeWave(run) {
    const abil = run.abil || [];
    const target = Math.max(abil.length ? abil[abil.length - 1][3] : 0, Math.floor(run.elapsed / 1000 / DT));
    let ai = 0;
    while (V.G.phase === 'wave' && V.G.W.tick < target) {
      while (ai < abil.length && abil[ai][3] === V.G.W.tick) { const a = abil[ai++]; BS.useAbility(V.G, a[0], a[1], a[2]); }
      BS.step(V.G);
    }
    if (V.G.phase !== 'wave') onWaveEnd();
    else toast('Vague reprise');
  }

  // téléphone : écran tactile et petit écran
  const isPhone = () => !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches && Math.min(window.screen.width, window.screen.height) < 700);
  function gameView() {
    const run = S.run, Z = B.ZONES[run.zone];
    const canvas = el('canvas', { class: 'bs-canvas', width: MW, height: MH });
    V.canvas = canvas; V.ctx = canvas.getContext('2d');
    bindInput(canvas);
    const rule = run.daily && run.G.rules ? GD.dailyRule(run.G.rules.id) : null, wv = rule ? GD.dailyWave(run.G.rules.wave) : null;
    const top = el('div', { class: 'bs-top' },
      el('b', { class: 'bs-zone' }, `${Z.icon} ${Z.name}`),
      rule ? el('span', { class: 'chip gold', title: `Défi du jour (un seul essai, score = manche survécue) : ${rule.desc}${wv ? ` · Vagues : ${wv.desc}` : ''}` }, `📅 Défi · ${rule.icon} ${rule.name}${wv ? ` · ${wv.icon} ${wv.name}` : ''}`) : '',
      el('span', { class: 'chip', id: 'bsWave' }), el('span', { class: 'chip gold', id: 'bsOr' }), el('span', { class: 'chip', id: 'bsBois' }), el('span', { class: 'chip', id: 'bsPierre' }),
      S.run ? el('span', { class: 'chip bs-runes', id: 'bsRunes', title: `${B.RUNES.name} gagnées pendant cette partie (méta-progression : Forge du bastion, à l’accueil)` }) : '',
      el('div', { class: 'bs-hp' }, el('span', { class: 'small' }, '🏰'), el('div', { class: 'bar' }, el('span', { id: 'bsHpBar' }), el('div', { class: 'label', id: 'bsHpLabel' }))),
      el('span', { class: 'spacer' }),
      el('button', { class: 'small', title: 'Afficher toutes les zones d’attaque (Z)', onclick: () => { V.zones = !V.zones; renderBars(); }, id: 'bsZonesBtn' }, '👁️'),
      run.daily && run.G.rules && run.G.rules.only ? el('button', { class: 'small', title: 'Arsenal du défi du jour : les seuls bâtiments et spécialisations permis', onclick: openArsenal }, '🧰')
        : el('button', { class: 'small', title: 'Plans trouvés (bâtiments et spécialisations débloqués)', onclick: openPlans, id: 'bsPlansBtn' }, `📜 ${S.unlocked.length}`),
      el('button', { class: 'small', title: 'Son : musique et bruitages', id: 'bsMute', onclick: openSound }, Sound.muted ? '🔇' : '🔊'),
      el('button', { class: 'small', title: 'Abandonner la partie', onclick: abandon }, '🏳️'));
    const bottom = el('div', { class: 'bs-bottom', id: 'bsBottom' });
    const stage = el('div', { class: 'bs-stage' }, canvas, el('div', { class: 'bs-panel hidden', id: 'bsPanel' }), el('div', { class: 'mini-overlay hidden', id: 'bsOverlay' }));
    V.stage = stage;
    // la carte suit la place disponible (barres qui changent, rotation, redimensionnement)
    if (V.ro) V.ro.disconnect();
    if (window.ResizeObserver) { V.ro = new ResizeObserver(() => fitCanvas()); V.ro.observe(stage); }
    return (V.root = el('div', { class: 'bs-game' + (V.land ? ' bs-land' : '') }, el('div', { class: 'panel bs-wrap' }, top, stage, bottom)));
  }
  // Plein écran : la partie occupe tout l'écran ; sur téléphone tenu en portrait, elle est tournée (paysage) pour de plus grandes cases
  async function setLand(on, gesture) {
    if (!V) return;
    V.land = on;
    if (V.root) V.root.classList.toggle('bs-land', on);
    document.body.classList.toggle('bs-noscroll', on);
    const btn = $('#bsLandBtn');
    if (btn) { btn.textContent = on ? '✕' : '⛶'; btn.title = on ? 'Quitter le plein écran' : 'Plein écran (en paysage sur téléphone)'; }
    if (gesture) {
      try {
        if (on && !document.fullscreenElement && document.documentElement.requestFullscreen && isPhone()) await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
        if (!on && document.fullscreenElement && document.exitFullscreen) await document.exitFullscreen();
      } catch (e) { /* plein écran refusé : la rotation CSS suffit */ }
      try { if (on && isPhone() && screen.orientation && screen.orientation.lock) await screen.orientation.lock('landscape'); } catch (e) { /* verrouillage impossible (iPhone…) */ }
    }
    if (on && isPhone() && V.cam.z < 1.6) { V.cam.z = 1.6; centerOn((V.G.castle.c + 1) * CELL, (V.G.castle.r + 1) * CELL); }
    fitCanvas();
  }
  function fitCanvas() {
    if (!V || !V.canvas) return;
    const c = V.canvas;
    if (V.land && V.stage) {
      const W = V.stage.clientWidth, H = V.stage.clientHeight;
      if (W && H) { const w = Math.min(W, (H * MW) / MH); c.style.width = Math.floor(w) + 'px'; c.style.height = Math.floor((w * MH) / MW) + 'px'; }
    } else { c.style.width = ''; c.style.height = ''; }
    V.k = MW / (c.clientWidth || MW); // pixels de la carte par pixel affiché (pour garder les textes lisibles)
  }
  window.addEventListener('resize', () => fitCanvas());
  window.addEventListener('orientationchange', () => setTimeout(fitCanvas, 300));

  /* ------------------------------ caméra (zoom, déplacement) ------------------------------ */
  function clampCam() {
    const c = V.cam;
    c.z = Math.max(1, Math.min(3, c.z));
    c.x = Math.max(0, Math.min(MW - MW / c.z, c.x)); c.y = Math.max(0, Math.min(MH - MH / c.z, c.y));
  }
  // zoom de f autour du point (sx, sy) du canvas, qui reste sous le doigt ou la souris
  function zoomAt(f, sx, sy) {
    if (!V) return;
    const c = V.cam, wx = c.x + sx / c.z, wy = c.y + sy / c.z;
    c.z = Math.max(1, Math.min(3, c.z * f));
    c.x = wx - sx / c.z; c.y = wy - sy / c.z;
    clampCam();
  }
  function centerOn(wx, wy) { V.cam.x = wx - MW / V.cam.z / 2; V.cam.y = wy - MH / V.cam.z / 2; clampCam(); }
  // point du canvas (avant la caméra) sous le pointeur ; en paysage tourné, l'image est pivotée de 90°
  function local(e) {
    const r = V.canvas.getBoundingClientRect();
    const rot = V.land && window.innerHeight > window.innerWidth;
    const fx = rot ? (e.clientY - r.top) / r.height : (e.clientX - r.left) / r.width;
    const fy = rot ? (r.right - e.clientX) / r.width : (e.clientY - r.top) / r.height;
    return { sx: fx * MW, sy: fy * MH, k: MW / ((rot ? r.height : r.width) || MW) };
  }
  const toWorld = (p) => ({ x: V.cam.x + p.sx / V.cam.z, y: V.cam.y + p.sy / V.cam.z });
  function cellOf(p) { const w = toWorld(p), c = Math.floor(w.x / CELL), r = Math.floor(w.y / CELL); return BS.inside(c, r) ? { c, r } : null; }
  // souris et doigts : toucher / cliquer = choisir une case ; glisser = déplacer la carte (zoomée) ; deux doigts = zoom
  function bindInput(canvas) {
    const ptrs = new Map();
    let g = null;
    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* */ }
      const p = local(e);
      ptrs.set(e.pointerId, p);
      if (ptrs.size === 1) g = { kind: 'tap', moved: 0 };
      else if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; g = { kind: 'pinch', d0: Math.hypot(a.sx - b.sx, a.sy - b.sy) || 1, z0: V.cam.z, mid: null }; }
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!V) return;
      const p = local(e);
      V.mouse = toWorld(p);
      if (e.pointerType === 'mouse') V.hover = cellOf(p);
      if (!ptrs.has(e.pointerId) || !g) return;
      const prev = ptrs.get(e.pointerId);
      ptrs.set(e.pointerId, p);
      if (g.kind === 'pinch' && ptrs.size >= 2) {
        const [a, b] = [...ptrs.values()];
        const d = Math.hypot(a.sx - b.sx, a.sy - b.sy) || 1, mx = (a.sx + b.sx) / 2, my = (a.sy + b.sy) / 2;
        zoomAt((g.z0 * d) / g.d0 / V.cam.z, mx, my);
        if (g.mid) { V.cam.x -= (mx - g.mid[0]) / V.cam.z; V.cam.y -= (my - g.mid[1]) / V.cam.z; clampCam(); }
        g.mid = [mx, my];
        return;
      }
      g.moved += Math.abs(p.sx - prev.sx) + Math.abs(p.sy - prev.sy);
      if (g.kind === 'tap' && g.moved > 14 * p.k) g.kind = 'pan';
      if (g.kind === 'pan') { V.cam.x -= (p.sx - prev.sx) / V.cam.z; V.cam.y -= (p.sy - prev.sy) / V.cam.z; clampCam(); }
    });
    const end = (e) => {
      const p = ptrs.get(e.pointerId);
      ptrs.delete(e.pointerId);
      if (g && g.kind === 'tap' && !ptrs.size && e.type === 'pointerup' && p) onCellClick(cellOf(p));
      if (!ptrs.size) g = null; else if (g && g.kind === 'pinch') g = { kind: 'pan', moved: 99 };
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('pointerleave', (e) => { if (V && e.pointerType === 'mouse') { V.hover = null; V.mouse = null; } });
    canvas.addEventListener('contextmenu', (e) => { e.preventDefault(); cancel(); });
    // molette : zoom avec Ctrl (pavé tactile : pincer), ou toujours en plein écran
    canvas.addEventListener('wheel', (e) => {
      if (!V || (!e.ctrlKey && !V.land)) return;
      e.preventDefault();
      const p = local(e);
      zoomAt(e.deltaY < 0 ? 1.15 : 1 / 1.15, p.sx, p.sy);
    }, { passive: false });
  }
  const isCastle = (G, c, r) => c >= G.castle.c && c <= G.castle.c + 1 && r >= G.castle.r && r <= G.castle.r + 1;

  function onCellClick(cell) {
    if (!V || !cell) return;
    const G = V.G;
    Sound.play('select');
    if (V.targeting) { // capacité visée
      V.abilQueue.push({ id: V.targeting, c: cell.c, r: cell.r });
      V.targeting = null; renderBars(); return;
    }
    const b = BS.bAt(G, cell.c, cell.r);
    if (isCastle(G, cell.c, cell.r)) V.sel = { kind: 'castle' };
    else if (b) V.sel = { kind: 'b', id: b.id };
    else V.sel = { kind: 'cell', c: cell.c, r: cell.r, build: V.sel && V.sel.kind === 'cell' && V.sel.c === cell.c && V.sel.r === cell.r ? V.sel.build : null };
    renderPanel();
  }
  function cancel() {
    if (!V) return;
    if (V.targeting) { V.targeting = null; renderBars(); return; }
    V.sel = null; renderPanel();
  }

  /* ------------------------------ actions ------------------------------ */
  let flushTimer = 0;
  function doOp(op, sound) {
    if (!V) return false;
    if (V.ending) { toast('Validation de la manche en cours…'); return false; }
    const err = BS.act(V.G, op);
    if (err) { toast(err); Sound.play('error'); return false; }
    V.pending.push(op);
    clearTimeout(flushTimer); flushTimer = setTimeout(() => enqueue(flushOps), 350);
    Sound.play(sound || 'build');
    V.staticKey = '';
    renderPanel(); renderBars();
    return true;
  }
  async function flushOps() {
    if (!V || !V.pending.length) return;
    const v = V, ops = v.pending.splice(0), from = v.acked;
    try { const r = await api('/api/bastion/act', { body: { action: 'ops', from, ops } }); if (V === v) v.acked = r.nops; }
    catch (e) { if (V === v) failSync(e); }
  }
  function launchWave() {
    if (!V || V.G.phase !== 'build' || V.ending) return;
    clearTimeout(flushTimer);
    const v = V, ops = v.pending.splice(0);
    const err = BS.launch(v.G);
    if (err) { toast(err); return; }
    v.acc = 0; v.paused = false; v.sel = v.sel && v.sel.kind === 'cell' ? null : v.sel;
    const boss = v.G.W.q.some((s) => s.role === 'boss');
    const tip = (v.G.W.q.find((s) => s.role === 'boss' && (B.BOSSES[s.k] || {}).tip) || {}).k;
    v.banner = { text: `Manche ${v.G.W.w}${boss ? ' — un gardien approche !' : ''}`, t0: v.t, boss };
    if (tip) toast(`⚠️ ${GD.MOBS[tip].name} : ${B.BOSSES[tip].tip}`);
    Sound.play(boss ? 'boss' : 'wave');
    enqueue(async () => { try { const r = await api('/api/bastion/act', { body: { action: 'launch', from: v.acked, ops } }); if (V === v) v.acked = r.nops; } catch (e) { if (V === v) failSync(e); } });
    renderPanel(); renderBars();
  }
  function sendAbility(a) {
    const v = V;
    enqueue(async () => { try { await api('/api/bastion/act', { body: { action: 'ability', a } }); } catch (e) { if (V === v) toast(e.message); } });
  }
  // Fin de la vague dans la page : le serveur la rejoue et renvoie le résultat officiel
  function onWaveEnd() {
    const v = V;
    if (!v || v.ending) return;
    v.ending = true;
    const G = v.G;
    if (G.phase === 'over') { Sound.play('lose'); v.shake = 1.5; }
    else {
      Sound.play('end');
      const L = G.last;
      if (L) v.banner = { text: `Manche ${L.w} gagnée !`, sub: `+${L.gold + (L.inc ? L.inc.or : 0)} 🪙${L.inc && L.inc.bois ? ` · +${L.inc.bois} 🪵` : ''}${L.inc && L.inc.pierre ? ` · +${L.inc.pierre} 🪨` : ''}${L.heal > 0 ? ` · +${L.heal} PV` : ''}`, t0: v.t };
    }
    renderPanel(); renderBars();
    enqueue(async () => {
      for (;;) {
        try {
          const r = await api('/api/bastion/act', { body: { action: 'end' } });
          if (V !== v) return;
          v.ending = false;
          applyState(r.bastion, r.user, true);
          return;
        } catch (e) {
          if (e.status === 409 && e.data && e.data.wait) { await sleep(Math.min(6000, e.data.wait + 250)); continue; }
          if (V === v) { v.ending = false; failSync(e); }
          return;
        }
      }
    });
  }
  async function abandon() {
    if (!V || !S.run || S.run.over) return;
    const inf = V.G.infinite;
    if (!(await confirmIn(inf ? '🏁 Terminer la partie ?' : '🏳️ Abandonner la partie ?', inf ? 'Mode infini : tes récompenses sont gardées.' : 'Les manches déjà gagnées comptent (XP, record) ; une vague en cours est perdue.', inf ? 'Terminer' : 'Abandonner'))) return;
    clearTimeout(flushTimer);
    enqueue(flushOps);
    await queue;
    send('/api/bastion/act', { action: 'abandon' });
  }

  /* ------------------------------ boucle ------------------------------ */
  function loop(now) {
    if (!V || !V.canvas || !V.canvas.isConnected) { if (V) V.raf = 0; return; }
    // onglet caché : la partie se met en pause
    if (!visible()) { Sound.stopMusic(); V.last = now; V.raf = requestAnimationFrame(loop); return; }
    if (S && S.run && !S.run.over && V.G.phase !== 'won' && V.G.phase !== 'over') {
      const W0 = V.G.W;
      Sound.startMusic(V.G.zone, V.G.phase === 'wave' ? 'wave' : 'build', !!(W0 && W0.mobs.some((m) => m.boss)));
    }
    const dt = Math.min(0.1, V.last ? (now - V.last) / 1000 : 0);
    V.last = now; V.t += dt;
    const G = V.G;
    if (G.phase === 'wave' && !V.paused && !V.ending) {
      V.acc += dt * V.speed;
      let n = 0;
      while (V.acc >= DT && G.phase === 'wave' && n++ < 16) { tick(); V.acc -= DT; }
      if (G.phase !== 'wave') onWaveEnd();
    }
    V.shake = Math.max(0, V.shake - dt * 2);
    draw();
    hud();
    V.raf = requestAnimationFrame(loop);
  }
  function tick() {
    const G = V.G, W = G.W;
    V.prev = new Map(W.mobs.map((m) => [m.id, [m.x, m.y]]));
    V.prevP = new Map(W.proj.map((p) => [p.id, [p.x, p.y]]));
    for (const q of V.abilQueue.splice(0)) {
      const tickNo = W.tick, err = BS.useAbility(G, q.id, q.c, q.r, V.ev);
      if (err) { toast(err); Sound.play('error'); } else { sendAbility([q.id, q.c, q.r, tickNo]); Sound.play(q.id); }
    }
    BS.step(G, V.ev);
    for (const e of V.ev) onEvent(e);
    V.ev.length = 0;
  }
  // Effets visuels et sons des événements de la simulation
  function onEvent(e) {
    const t = V.t, X = (v) => v * CELL;
    switch (e[0]) {
      case 'shot': Sound.play(e[2] === 'rock' ? 'rock' : e[2] === 'orb' ? 'orb' : e[2] === 'bolt' ? 'bolt' : 'arrow'); break;
      case 'boom': V.fx.push({ k: 'boom', x: X(e[1]), y: X(e[2]), r: X(e[3]), t0: t, dur: 0.45 }); Sound.play('boom'); break;
      case 'hit': if (e[4]) V.texts.push({ text: 'Critique !', x: X(e[1]), y: X(e[2]) - 30, col: '#ffd34d', t0: t, dur: 0.8 }); V.fx.push({ k: 'spark', x: X(e[1]), y: X(e[2]), t0: t, dur: 0.2, col: e[3] === 'orb' ? '#c9a8ff' : '#fff8e8' }); break;
      case 'chain': V.fx.push({ k: 'chain', x: X(e[1]), y: X(e[2]), x2: X(e[3]), y2: X(e[4]), t0: t, dur: 0.25 }); Sound.play('zap', 0.08); break;
      case 'kill': V.fx.push({ k: 'puff', x: X(e[2]), y: X(e[3]), t0: t, dur: 0.4, big: e[6] }); V.texts.push({ text: `+${e[4]} 🪙`, x: X(e[2]), y: X(e[3]) - 26, col: '#ffd34d', t0: t, dur: 0.9 }); Sound.play(e[6] ? 'bigKill' : 'kill'); if (e[6]) V.banner = { text: 'Gardien vaincu !', t0: t }; break;
      case 'leak': V.shake = Math.min(1.5, V.shake + 0.5); V.texts.push({ text: `−${e[2]} PV`, x: (V.G.castle.c + 1) * CELL, y: V.G.castle.r * CELL + 20, col: '#ff6a5a', t0: t, dur: 1.1 }); Sound.play('leak'); if (V.G.castle.hp < BS.castleMax(V.G) * 0.3) Sound.play('alarm', 4); break;
      case 'heal': V.fx.push({ k: 'ring', x: X(e[1]), y: X(e[2]), r: 1.5 * CELL, col: '#7cff8a', t0: t, dur: 0.5 }); Sound.play('heal', 0.4); break;
      case 'sheal': { // soin d'un sanctuaire : croix verte et « +PV » (une seule par case et par seconde ; e[4] = 2 : entre les vagues)
        const key = `${e[1]},${e[2]}`, n = Math.round(e[3]);
        if (n <= 0 || (V.shealAt && V.shealAt[key] > t - 0.5)) break;
        (V.shealAt ||= {})[key] = t;
        V.fx.push({ k: 'ring', x: X(e[1]), y: X(e[2]), r: 0.45 * CELL, col: '#7cff8a', t0: t, dur: 0.45 });
        V.texts.push({ text: `✚ +${n} PV`, x: X(e[1]), y: X(e[2]) - 28, col: '#5fe36f', t0: t, dur: e[4] === 2 ? 1.6 : 0.9 });
        break;
      }
      case 'stomp': V.fx.push({ k: 'ring', x: X(e[1]), y: X(e[2]), r: X(e[3]), col: '#d9a95f', t0: t, dur: 0.6, w: 6 }); Sound.play('stomp'); break;
      case 'summon': V.fx.push({ k: 'ring', x: X(e[1]), y: X(e[2]), r: 0.9 * CELL, col: '#c26bff', t0: t, dur: 0.5 }); Sound.play('summon', 0.3); break;
      case 'rebirth': V.fx.push({ k: 'ring', x: X(e[1]), y: X(e[2]), r: 1.6 * CELL, col: '#ff7a1a', t0: t, dur: 0.8, w: 8 }); V.texts.push({ text: 'Renaissance !', x: X(e[1]), y: X(e[2]) - 50, col: '#ff7a1a', t0: t, dur: 1.4 }); Sound.play('rebirth'); break;
      case 'abil': V.fx.push({ k: 'abil', id: e[1], x: X(e[2]), y: X(e[3]), r: X(e[4]), t0: t, dur: e[1] === 'colere' ? 0.9 : e[1] === 'cor' ? 1.4 : 0.7 }); break;
      case 'bar': { const b = BS.byId(V.G, e[1]); if (b) V.texts.push({ text: 'Barricade détruite', x: X(b.c + 0.5), y: X(b.r), col: '#ff9a6a', t0: t, dur: 1.4 }); Sound.play('barricade'); break; }
      case 'spawn': if (e[2]) { V.banner = { text: '👑 Le gardien arrive !', t0: t, boss: true }; Sound.play('boss'); } break;
      case 'enrage': V.banner = { text: 'Les monstres s’énervent !', t0: t }; Sound.play('enrage'); break;
      case 'charge': Sound.play('charge', 0.5); break;
      case 'sol': Sound.play('soldier', 0.2); break;
      case 'freeze': Sound.play('freeze', 0.2); break;
    }
  }

  /* ------------------------------ dessin ------------------------------ */
  let staticCv = null;
  function staticLayer() {
    const G = V.G, key = G.cells.join('') + ':' + G.castle.lvl + ':' + G.zone;
    if (staticCv && V.staticKey === key) return staticCv;
    V.staticKey = key;
    staticCv = staticCv || document.createElement('canvas');
    staticCv.width = MW; staticCv.height = MH;
    const x = staticCv.getContext('2d');
    BA.drawGround(x, G);
    // hors du territoire : assombri et hachuré, bordure dorée
    const inT = (c, r) => BS.inside(c, r) && BS.inTerritory(G, c, r);
    x.save();
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      if (inT(c, r)) continue;
      const onPath = G.cells[r * COLS + c] === BS.CHEMIN;
      x.fillStyle = onPath ? 'rgba(28,20,40,.14)' : 'rgba(28,20,40,.26)'; x.fillRect(c * CELL, r * CELL, CELL, CELL);
      if (onPath) continue;
      x.save(); x.beginPath(); x.rect(c * CELL, r * CELL, CELL, CELL); x.clip();
      x.strokeStyle = 'rgba(28,20,40,.16)'; x.lineWidth = 3;
      for (let k = -CELL; k < CELL; k += 16) { x.beginPath(); x.moveTo(c * CELL + k, r * CELL + CELL); x.lineTo(c * CELL + k + CELL, r * CELL); x.stroke(); }
      x.restore();
    }
    x.restore();
    x.fillStyle = '#ffd34d';
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      if (!inT(c, r)) continue;
      if (BS.inside(c - 1, r) && !inT(c - 1, r)) x.fillRect(c * CELL - 2, r * CELL, 4, CELL);
      if (BS.inside(c + 1, r) && !inT(c + 1, r)) x.fillRect(c * CELL + CELL - 2, r * CELL, 4, CELL);
      if (BS.inside(c, r - 1) && !inT(c, r - 1)) x.fillRect(c * CELL, r * CELL - 2, CELL, 4);
      if (BS.inside(c, r + 1) && !inT(c, r + 1)) x.fillRect(c * CELL, r * CELL + CELL - 2, CELL, 4);
    }
    return staticCv;
  }

  function rangeOf(G, b, s) {
    if (!s) return null;
    if (s.dmg) return { r: s.range, col: '255,255,255' };
    if (s.soldiers) return { r: s.range, col: '255,200,120' };
    if (b.t === 'givre') return { r: s.range, col: '159,211,255' };
    if (b.t === 'phare') return { r: s.reveal, col: '255,215,106' };
    if (b.t === 'sanctuaire') return { r: s.range, col: '124,255,138' };
    if (b.t === 'taverne') return { r: s.range, col: '255,211,77' };
    return null;
  }
  // zone d'attaque : disque + cases du chemin couvertes
  function drawZone(ctx, G, b, s, strong) {
    const R = rangeOf(G, b, s);
    if (!R) return;
    const cx = (b.c + 0.5) * CELL, cy = (b.r + 0.5) * CELL, rr = R.r * CELL;
    ctx.save();
    for (const [pc, pr] of G.path) if ((pc - b.c) ** 2 + (pr - b.r) ** 2 <= R.r * R.r) { ctx.fillStyle = `rgba(${R.col},${strong ? 0.26 : 0.12})`; ctx.fillRect(pc * CELL + 4, pr * CELL + 4, CELL - 8, CELL - 8); }
    ctx.beginPath(); ctx.arc(cx, cy, rr, 0, TAU);
    ctx.fillStyle = `rgba(${R.col},${strong ? 0.12 : 0.05})`; ctx.fill();
    ctx.setLineDash([10, 8]); ctx.lineWidth = strong ? 3 : 2; ctx.strokeStyle = `rgba(${R.col},${strong ? 0.85 : 0.45})`; ctx.stroke();
    ctx.setLineDash([]);
    if (s.soldiers) { const pi = BS.rallyCell(G, b, s.range); if (pi >= 0) { const [pc, pr] = G.path[pi]; ctx.strokeStyle = '#ffc878'; ctx.lineWidth = 4; ctx.strokeRect(pc * CELL + 6, pr * CELL + 6, CELL - 12, CELL - 12); } }
    ctx.restore();
  }
  // symbole et couleur de chaque effet de synergie (glyphes de texte, jamais d'emoji : ils ignorent la couleur)
  const SYN_ICON = { dmg: ['⚔', '#d8402e'], range: ['◎', '#2f86d8'], rate: ['»', '#c89400'], soldierHp: ['♥', '#e0457f'], soldierDmg: ['⚔', '#d8742a'], respawn: ['↻', '#2fa04a'], prod: ['+', '#c89400'], cap: ['+', '#c89400'], heal: ['♥', '#2fa04a'], obst: ['+', '#4f9a2a'] };
  // Liens de synergie : UNE pastille par côté partagé (les deux sens réunis), posée sur la jointure,
  // avec le symbole de chaque effet (au plus 3) au lieu d'une chaîne identique partout
  function drawLinks(ctx, G, focusId) {
    const pairs = new Map();
    for (const L of BS.synLinks(G)) {
      const b = BS.byId(G, L.to);
      if (!b) continue;
      const a = b.r * COLS + b.c, o = L.r * COLS + L.c, key = Math.min(a, o) + ':' + Math.max(a, o);
      let P = pairs.get(key);
      if (!P) pairs.set(key, P = { x: ((b.c + L.c) / 2 + 0.5) * CELL, y: ((b.r + L.r) / 2 + 0.5) * CELL, fx: [], ids: new Set() });
      P.ids.add(b.id); const from = BS.bAt(G, L.c, L.r); if (from) P.ids.add(from.id);
      const ic = SYN_ICON[L.fx] || ['+', '#c89400'];
      if (!P.fx.some((f) => f[0] === ic[0] && f[1] === ic[1])) P.fx.push(ic);
    }
    const sc = Math.min(1.8, Math.max(1, (V.k || 1) / V.cam.z));
    for (const P of pairs.values()) {
      const strong = focusId != null && P.ids.has(focusId);
      const fx = P.fx.slice(0, 3), n = fx.length, h = strong ? 17 : 15, step = strong ? 12 : 11, w = 7 + step * n;
      ctx.save();
      ctx.globalAlpha = focusId != null && !strong ? 0.35 : 0.95;
      ctx.translate(P.x, P.y); ctx.scale(sc, sc);
      const pill = (x, y, ww, hh) => { const r = hh / 2; ctx.beginPath(); ctx.moveTo(x + r, y); ctx.lineTo(x + ww - r, y); ctx.arc(x + ww - r, y + r, r, -Math.PI / 2, Math.PI / 2); ctx.lineTo(x + r, y + hh); ctx.arc(x + r, y + r, r, Math.PI / 2, Math.PI * 1.5); ctx.closePath(); };
      pill(-w / 2 - 1.5, -h / 2 - 1.5, w + 3, h + 3); ctx.fillStyle = OL; ctx.fill();
      pill(-w / 2, -h / 2, w, h); ctx.fillStyle = strong ? '#fff3c4' : '#fff8e8'; ctx.fill();
      ctx.font = `900 ${strong ? 13 : 12}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      fx.forEach(([sym, col], k) => { ctx.fillStyle = col; ctx.fillText(sym, -w / 2 + 3.5 + step * (k + 0.5), 1); });
      ctx.restore();
    }
  }
  function lerp(map, id, x, y, a) { const p = map.get(id); return p ? [p[0] + (x - p[0]) * a, p[1] + (y - p[1]) * a] : [x, y]; }
  const mobSizeCache = new Map();
  function mobSize(k, boss, child) {
    const key = k + (boss ? 'b' : child ? 'c' : '');
    if (!mobSizeCache.has(key)) mobSizeCache.set(key, boss ? A.mobFit(k, 96, 110) : child ? A.mobFit(k, 28, 34) : A.mobFit(k, 46, 54));
    return mobSizeCache.get(key);
  }

  function draw() {
    const ctx = V.ctx, G = V.G, W = G.W, t = V.t, a = Math.min(1, V.acc / DT), cam = V.cam;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (cam.z > 1) { ctx.fillStyle = '#120c0a'; ctx.fillRect(0, 0, MW, MH); }
    ctx.setTransform(cam.z, 0, 0, cam.z, -cam.x * cam.z, -cam.y * cam.z);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(staticLayer(), 0, 0);
    // case survolée et sélection
    const selB = V.sel && V.sel.kind === 'b' ? BS.byId(G, V.sel.id) : null;
    if (V.hover && !V.targeting) { ctx.fillStyle = 'rgba(255,255,255,.18)'; ctx.fillRect(V.hover.c * CELL, V.hover.r * CELL, CELL, CELL); }
    if (V.sel && V.sel.kind === 'cell') { ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = 4; ctx.strokeRect(V.sel.c * CELL + 2, V.sel.r * CELL + 2, CELL - 4, CELL - 4); }
    if (selB) { ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = 4; ctx.strokeRect(selB.c * CELL + 2, selB.r * CELL + 2, CELL - 4, CELL - 4); }
    if (V.sel && V.sel.kind === 'castle') { ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = 4; ctx.strokeRect(G.castle.c * CELL + 2, G.castle.r * CELL + 2, CELL * 2 - 4, CELL * 2 - 4); }
    // zones d'attaque
    const statsOf = (b, i) => (W && W.bs[i]) || BS.stats(G, b);
    if (V.zones) G.b.forEach((b, i) => drawZone(ctx, G, b, statsOf(b, i), false));
    if (selB) drawZone(ctx, G, selB, statsOf(selB, G.b.indexOf(selB)), true);
    else if (V.hover && !V.sel && !V.targeting) { const hb = BS.bAt(G, V.hover.c, V.hover.r); if (hb) drawZone(ctx, G, hb, statsOf(hb, G.b.indexOf(hb)), true); }
    if (V.sel && V.sel.kind === 'castle') { const cs = BS.castleStats(G); ctx.save(); ctx.beginPath(); ctx.arc((G.castle.c + 1) * CELL, (G.castle.r + 1) * CELL, cs.range * CELL, 0, TAU); ctx.setLineDash([10, 8]); ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(255,255,255,.8)'; ctx.stroke(); ctx.restore(); }
    let ghost = null;
    if (V.sel && V.sel.kind === 'cell' && V.sel.build && G.phase === 'build') {
      ghost = { id: -1, t: V.sel.build, c: V.sel.c, r: V.sel.r, lvl: 1, spec: null };
      const pv = BS.preview(G, ghost.t, ghost.c, ghost.r);
      drawZone(ctx, G, ghost, pv.stats, true);
    }
    // objets triés par profondeur
    const items = [];
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) { const v = G.cells[r * COLS + c]; if (v >= 2 && v <= 4 && !BS.bAt(G, c, r)) items.push([r + 0.9, () => BA.drawObstacle(ctx, v, c, r, G.zone)]); }
    // cor de guerre : cadre doré qui pulse autour de la tour principale et des bâtiments d'attaque
    const horn = !!(W && W.horn > W.tick);
    const hornFrame = (x, y, w, h, ph) => { ctx.globalAlpha = 0.55 + 0.35 * Math.sin(t * 9 + ph); ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = 3; ctx.strokeRect(x + 3, y + 3, w - 6, h - 6); ctx.globalAlpha = 1; };
    items.push([G.castle.r + 1.95, () => { BA.drawCastle(ctx, G, t, V.shake); if (horn) hornFrame(G.castle.c * CELL, G.castle.r * CELL, CELL * 2, CELL * 2, 0); }]);
    G.b.forEach((b, i) => items.push([b.r + 0.95, () => {
      if (b.t === 'barricade' && b.hp <= 0) { ctx.globalAlpha = 0.35; BA.drawBuilding(ctx, b, t); ctx.globalAlpha = 1; return; }
      const stunned = W && W.bst[i] > 0;
      BA.drawBuilding(ctx, b, t);
      if (horn && (statsOf(b, i).dmg || statsOf(b, i).soldiers)) hornFrame(b.c * CELL, b.r * CELL, CELL, CELL, b.id);
      if (stunned) for (let k = 0; k < 3; k++) { const an = t * 5 + (k * TAU) / 3; BA.star(ctx, (b.c + 0.5) * CELL + Math.cos(an) * 18, b.r * CELL - 6 + Math.sin(an) * 6, '#ffd34d'); }
      if (b.t === 'barricade') { const mx = statsOf(b, i).hp; if (b.hp < mx) hpBar(ctx, (b.c + 0.5) * CELL, b.r * CELL + 14, 44, b.hp / mx, '#d9a95f'); }
    }]));
    if (ghost) items.push([ghost.r + 0.95, () => { ctx.globalAlpha = 0.6; BA.drawBuilding(ctx, ghost, t); ctx.globalAlpha = 1; }]);
    if (W) {
      for (const m of W.mobs) {
        const [mx, my] = lerp(V.prev, m.id, m.x, m.y, a);
        items.push([my + (m.fly ? 0.5 : 0.25), () => drawMob(ctx, m, mx, my, t)]);
      }
      const g = BS.geo(G);
      for (const so of W.sol) {
        if (so.dead > 0) continue;
        const p = { d: so.rally, seg: 0, fly: false }; BS.place(g, p);
        let sx = p.x + (so.k - 1) * 0.24, sy = p.y + 0.18 - (so.k % 2) * 0.22;
        const m = so.eng ? W.mobs.find((o) => o.id === so.eng) : null;
        if (m) { const [mx, my] = lerp(V.prev, m.id, m.x, m.y, a); sx = mx - 0.32; sy = my + 0.05 + (so.k % 2) * 0.1; }
        items.push([sy + 0.2, () => {
          const B0 = G.b[so.bi];
          BA.drawSoldier(ctx, sx * CELL, sy * CELL + 16, { t, facing: m && m.x < sx ? Math.PI : 0, attack: m ? Math.max(0, Math.sin(t * 6 + so.id)) : 0, knight: B0 && B0.spec === 'chevaliers', seed: so.id });
          if (so.hp < so.max) hpBar(ctx, sx * CELL, sy * CELL - 30, 26, so.hp / so.max, '#6cc86a');
        }]);
      }
    }
    items.sort((p, q) => p[0] - q[0]).forEach((it) => it[1]());
    // liens de synergie (par-dessus les bâtiments)
    if (ghost) G.b.push(ghost);
    drawLinks(ctx, G, selB ? selB.id : ghost ? -1 : null);
    if (ghost) G.b.pop();
    // projectiles
    if (W) for (const p of W.proj) {
      const [px, py] = lerp(V.prevP, p.id, p.x, p.y, a);
      if (!V.projStart.has(p.id)) V.projStart.set(p.id, [p.x, p.y]);
      const st = V.projStart.get(p.id), trav = Math.hypot(px - st[0], py - st[1]), rem = Math.hypot(p.ex - px, p.ey - py);
      const prog = trav / (trav + rem || 1);
      const lift = p.k === 'rock' ? Math.sin(Math.PI * prog) * 46 : 10;
      const pp = V.prevP.get(p.id) || [px - 0.01, py];
      const ang = Math.atan2(py - pp[1], px - pp[0]);
      A.drawProjectile(ctx, p.k === 'orb' ? 'orb' : p.k, px * CELL, py * CELL - lift - 14, ang, t);
    }
    if (V.projStart.size > 300) V.projStart.clear();
    drawFx(ctx, t);
    // capacité visée : cercle sous la souris
    if (V.targeting && V.mouse) {
      const Ab = B.ABILITIES[V.targeting], c = Math.floor(V.mouse.x / CELL), r = Math.floor(V.mouse.y / CELL);
      ctx.save(); ctx.beginPath(); ctx.arc((c + 0.5) * CELL, (r + 0.5) * CELL, Ab.radius * CELL, 0, TAU);
      ctx.fillStyle = 'rgba(255,120,60,.18)'; ctx.fill(); ctx.setLineDash([8, 6]); ctx.lineWidth = 3; ctx.strokeStyle = '#ff9a6a'; ctx.stroke(); ctx.restore();
    }
    // bandeaux et textes dans le repère de l'écran (lisibles quelle que soit la taille d'affichage)
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const ks = Math.min(2.2, Math.max(1, V.k || 1));
    if (V.banner) {
      const k = (t - V.banner.t0) / 2.4;
      if (k > 1) V.banner = null;
      else {
        const al = Math.min(1, k * 6, (1 - k) * 4);
        ctx.save(); ctx.globalAlpha = al;
        ctx.fillStyle = V.banner.boss ? 'rgba(120,20,30,.78)' : 'rgba(18,12,10,.62)';
        ctx.fillRect(0, MH / 2 - 54 * ks, MW, (V.banner.sub ? 104 : 84) * ks);
        ctx.font = `900 ${Math.round(42 * ks)}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.lineWidth = 8 * ks; ctx.strokeStyle = OL; ctx.strokeText(V.banner.text, MW / 2, MH / 2 - 14 * ks); ctx.fillStyle = V.banner.boss ? '#ffb0a0' : '#ffd34d'; ctx.fillText(V.banner.text, MW / 2, MH / 2 - 14 * ks);
        if (V.banner.sub) { ctx.font = `800 ${Math.round(24 * ks)}px ${FONT}`; ctx.lineWidth = 6 * ks; ctx.strokeText(V.banner.sub, MW / 2, MH / 2 + 28 * ks); ctx.fillStyle = '#fff8e8'; ctx.fillText(V.banner.sub, MW / 2, MH / 2 + 28 * ks); }
        ctx.restore();
      }
    }
    if (V.paused && G.phase === 'wave') {
      ctx.fillStyle = 'rgba(18,12,10,.35)'; ctx.fillRect(0, 0, MW, MH);
      ctx.font = `900 ${Math.round(50 * ks)}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineWidth = 8 * ks; ctx.strokeStyle = OL; ctx.strokeText('Pause', MW / 2, MH / 2); ctx.fillStyle = '#fff8e8'; ctx.fillText('Pause', MW / 2, MH / 2);
    }
    if (V.ending) { ctx.font = `800 ${Math.round(18 * ks)}px ${FONT}`; ctx.textAlign = 'right'; ctx.textBaseline = 'top'; ctx.lineWidth = 5 * ks; ctx.strokeStyle = OL; ctx.strokeText('Validation de la manche…', MW - 14, 12); ctx.fillStyle = '#fff8e8'; ctx.fillText('Validation de la manche…', MW - 14, 12); }
  }
  function hpBar(ctx, x, y, w, f, col) {
    ctx.fillStyle = OL; ctx.fillRect(Math.round(x - w / 2) - 2, Math.round(y) - 2, w + 4, 8);
    ctx.fillStyle = '#3a2a30'; ctx.fillRect(Math.round(x - w / 2), Math.round(y), w, 4);
    ctx.fillStyle = col; ctx.fillRect(Math.round(x - w / 2), Math.round(y), Math.max(0, Math.round(w * Math.max(0, Math.min(1, f)))), 4);
  }
  function drawMob(ctx, m, mx, my, t) {
    const x = mx * CELL, y = my * CELL + (m.fly ? -18 : 14);
    const prev = V.prev.get(m.id);
    if (prev && Math.abs(mx - prev[0]) > 0.001) V.face.set(m.id, mx < prev[0] ? Math.PI : 0);
    const facing = V.face.get(m.id) || 0, size = mobSize(m.k, m.boss, m.child);
    ctx.save();
    if (m.stealth && !m.seen) ctx.globalAlpha = 0.33;
    if (m.fly) A.shadow(ctx, x, my * CELL + 22, size * 0.9, size * 0.3);
    if (m.aSlow > 0) { ctx.save(); ctx.globalAlpha *= 0.5; ctx.beginPath(); ctx.ellipse(x, y + 2, size * 1.3, size * 0.45, 0, 0, TAU); ctx.fillStyle = '#9fd3ff'; ctx.fill(); ctx.restore(); }
    A.drawMob(ctx, m.k, x, y, { size, t: t + m.id * 0.37, facing, boss: m.boss, attack: m.blk ? Math.max(0, Math.sin(t * 7 + m.id)) : 0, frozen: m.stunT > 0.7, seed: m.id });
    ctx.restore();
    const top = y - size * A.mobTop(m.k) - 10;
    if (m.hp < m.max) hpBar(ctx, x, top, m.boss ? 70 : 34, m.hp / m.max, m.boss ? '#ff5a6a' : '#7cff6a');
    if (m.stunT > 0 && m.stunT <= 0.7) for (let k = 0; k < 2; k++) { const an = t * 6 + k * Math.PI; BA.star(ctx, x + Math.cos(an) * 12, top - 8 + Math.sin(an) * 3, '#ffd34d'); }
    if (m.burnT > 0) { ctx.fillStyle = Math.floor(t * 10) % 2 ? '#ff7a1a' : '#ffd76a'; ctx.fillRect(x - 6, top + 8, 4, 6); ctx.fillRect(x + 4, top + 12, 4, 5); }
    if (m.markT > 0) { ctx.strokeStyle = '#c26bff'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(x, y - size, size * 0.9, 0, TAU); ctx.stroke(); }
  }
  function drawFx(ctx, t) {
    V.fx = V.fx.filter((f) => t - f.t0 <= f.dur);
    for (const f of V.fx) {
      const k = (t - f.t0) / (f.dur || 1);
      ctx.save();
      if (f.k === 'boom') { ctx.globalAlpha = 1 - k; ctx.fillStyle = '#d9c4a0'; ctx.beginPath(); ctx.arc(f.x, f.y, f.r * (0.4 + k * 0.7), 0, TAU); ctx.fill(); ctx.strokeStyle = '#8a6a44'; ctx.lineWidth = 4; ctx.stroke(); }
      else if (f.k === 'spark') { ctx.globalAlpha = 1 - k; ctx.fillStyle = f.col || '#fff'; for (let i = 0; i < 4; i++) { const an = i * 1.57 + 0.4; ctx.fillRect(f.x + Math.cos(an) * k * 16 - 2, f.y - 14 + Math.sin(an) * k * 16 - 2, 4, 4); } }
      else if (f.k === 'puff') { ctx.globalAlpha = 0.8 * (1 - k); ctx.fillStyle = '#fff8e8'; for (let i = 0; i < 6; i++) { const an = i * 1.05; ctx.fillRect(f.x + Math.cos(an) * k * (f.big ? 50 : 24) - 4, f.y + Math.sin(an) * k * (f.big ? 30 : 14) - 4, 8, 8); } }
      else if (f.k === 'chain') { ctx.globalAlpha = 1 - k; ctx.strokeStyle = '#ffe27a'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(f.x, f.y - 16); const mx = (f.x + f.x2) / 2 + 10, my = (f.y + f.y2) / 2 - 26; ctx.lineTo(mx, my); ctx.lineTo(f.x2, f.y2 - 16); ctx.stroke(); }
      else if (f.k === 'ring') { ctx.globalAlpha = 1 - k; ctx.strokeStyle = f.col; ctx.lineWidth = f.w || 4; ctx.beginPath(); ctx.ellipse(f.x, f.y + 10, f.r * (0.3 + 0.7 * k), f.r * (0.3 + 0.7 * k) * 0.55, 0, 0, TAU); ctx.stroke(); }
      else if (f.k === 'abil') drawAbilityFx(ctx, f, k, t);
      ctx.restore();
    }
    V.texts = V.texts.filter((x) => t - x.t0 <= x.dur);
    const fs = Math.round((15 * Math.min(2.2, Math.max(1, V.k || 1))) / V.cam.z);
    ctx.font = `900 ${fs}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const x of V.texts) {
      const k = (t - x.t0) / x.dur;
      ctx.globalAlpha = Math.min(1, (1 - k) * 2);
      ctx.lineWidth = 5; ctx.strokeStyle = OL; ctx.strokeText(x.text, x.x, x.y - k * 28); ctx.fillStyle = x.col; ctx.fillText(x.text, x.x, x.y - k * 28);
    }
    ctx.globalAlpha = 1;
  }
  function drawAbilityFx(ctx, f, k, t) {
    if (f.id === 'pluie') {
      ctx.strokeStyle = '#f3ead7'; ctx.lineWidth = 3;
      for (let i = 0; i < 14; i++) { const ax = f.x + Math.sin(i * 7.3) * f.r * 0.8, ay = f.y + Math.cos(i * 3.1) * f.r * 0.5, fall = ((k * 2 + i * 0.13) % 1) * 90; ctx.globalAlpha = 1 - k; ctx.beginPath(); ctx.moveTo(ax - 6, ay - 90 + fall); ctx.lineTo(ax, ay - 70 + fall); ctx.stroke(); }
    } else if (f.id === 'gel') {
      ctx.globalAlpha = 0.6 * (1 - k); ctx.fillStyle = '#bfe6ff'; ctx.beginPath(); ctx.arc(f.x, f.y, f.r * (0.5 + k * 0.5), 0, TAU); ctx.fill();
      ctx.globalAlpha = 1 - k; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3; for (let i = 0; i < 6; i++) { const an = i * 1.047; ctx.beginPath(); ctx.moveTo(f.x, f.y); ctx.lineTo(f.x + Math.cos(an) * f.r * k, f.y + Math.sin(an) * f.r * k); ctx.stroke(); }
    } else if (f.id === 'colere') {
      if (k < 0.45) { const kk = k / 0.45; A.drawProjectile(ctx, 'meteor', f.x - 200 * (1 - kk), f.y - 320 * (1 - kk), Math.atan2(320, 200), t); }
      else { const kk = (k - 0.45) / 0.55; ctx.globalAlpha = 1 - kk; ctx.fillStyle = '#ff7a1a'; ctx.beginPath(); ctx.arc(f.x, f.y, f.r * (0.4 + kk * 0.8), 0, TAU); ctx.fill(); ctx.fillStyle = '#ffd76a'; ctx.beginPath(); ctx.arc(f.x, f.y, f.r * (0.2 + kk * 0.4), 0, TAU); ctx.fill(); }
    } else if (f.id === 'cor') {
      ctx.globalAlpha = 1 - k; ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = 5;
      for (let i = 0; i < 3; i++) { const kk = (k + i * 0.33) % 1; ctx.globalAlpha = (1 - kk) * (1 - k * 0.5); ctx.beginPath(); ctx.arc(f.x, f.y, CELL * (0.8 + kk * 3), 0, TAU); ctx.stroke(); }
    } else if (f.id === 'reparation') {
      ctx.globalAlpha = 1 - k; ctx.fillStyle = '#7cff8a';
      for (let i = 0; i < 10; i++) { const an = i * 0.63; ctx.fillRect(f.x + Math.cos(an) * 70 - 3, f.y - 40 - k * 60 + Math.sin(an) * 20, 6, 6); }
    }
  }

  /* ------------------------------ barres (haut et bas) ------------------------------ */
  let hudCache = '';
  // Runes gagnées depuis le début de la partie (les mêmes que celles versées par le serveur à chaque manche)
  function runesOf(G) { let n = 0; for (let w = 1; w <= G.wave; w++) n += GD.bastionRunes(G.zone, w, w > B.WIN_WAVE); return n; }
  function hud() {
    if (!V) return;
    const G = V.G, max = BS.castleMax(G);
    const key = [G.wave, G.phase, Math.floor(G.res.or), G.res.bois, G.res.pierre, Math.ceil(G.castle.hp), max, G.W ? G.W.mobs.length : -1, V.speed, V.paused, V.ending].join('|');
    // recharges des capacités (affichées chaque dixième de seconde)
    if (G.W) for (const id of Object.keys(B.ABILITIES)) { const btn = $(`#bsAb_${id}`); if (!btn) continue; const left = Math.max(0, ((G.W.abil[id] || 0) - G.W.tick) * DT); const lab = btn.querySelector('.cd'); if (lab) lab.textContent = left > 0 ? `${Math.ceil(left)} s` : ''; btn.classList.toggle('cooling', left > 0); }
    // soin d'urgence : prix du moment (grandit avec le temps de la manche), en rouge si l'or manque
    const sc = $('#bsAb_soin .bs-soin-cost');
    if (sc && G.W) { const cost = BS.soinCost(G); sc.textContent = ` ${cost} 🪙`; sc.classList.toggle('bad', (G.res.or || 0) < cost); }
    if (key === hudCache) return;
    hudCache = key;
    const set = (id, txt) => { const e = $('#' + id); if (e && e.textContent !== txt) e.textContent = txt; };
    set('bsWave', G.phase === 'wave' ? `⚔️ Manche ${G.W.w}${G.infinite ? '' : ` / ${B.WIN_WAVE}`} · ${G.W.mobs.length + (G.W.q.length - G.W.qi)} monstres` : `🏁 Manche ${G.wave}${G.infinite ? ' (infini)' : ` / ${B.WIN_WAVE}`}`);
    set('bsOr', `${resIcon('or')} ${Math.floor(G.res.or)}`); set('bsBois', `${resIcon('bois')} ${G.res.bois}`); set('bsPierre', `${resIcon('pierre')} ${G.res.pierre}`);
    set('bsRunes', `${B.RUNES.icon} +${runesOf(G)}`);
    const bar = $('#bsHpBar'); if (bar) bar.style.width = `${Math.max(0, (G.castle.hp / max) * 100)}%`;
    set('bsHpLabel', `${Math.max(0, Math.ceil(G.castle.hp))} / ${max} PV`);
    renderBars();
  }
  function renderBars() {
    const bottom = $('#bsBottom');
    if (!bottom || !V) return;
    const G = V.G, wave = G.phase === 'wave';
    const zb = $('#bsZonesBtn'); if (zb) zb.classList.toggle('selected', V.zones);
    const mb = $('#bsMute'); if (mb) mb.textContent = Sound.muted ? '🔇' : '🔊';
    const k = [G.phase, G.wave, G.castle.lvl, V.speed, V.paused, V.ending, V.targeting, V.land].join('|');
    if (bottom.dataset.k === k) return;
    bottom.dataset.k = k;
    const speeds = el('div', { class: 'bs-speeds' },
      el('button', { class: 'small', title: 'Zoom arrière (Ctrl + molette, deux doigts)', onclick: () => zoomAt(1 / 1.35, MW / 2, MH / 2) }, '🔍−'),
      el('button', { class: 'small', title: 'Zoom avant (Ctrl + molette, deux doigts) ; glisser pour déplacer la carte', onclick: () => zoomAt(1.35, MW / 2, MH / 2) }, '🔍+'),
      el('button', { class: 'small', title: V.land ? 'Quitter le plein écran' : 'Plein écran (en paysage sur téléphone)', id: 'bsLandBtn', onclick: () => setLand(!V.land, true) }, V.land ? '✕' : '⛶'),
      ...B.SPEEDS.map((s) => el('button', { class: 'small' + (V.speed === s ? ' selected' : ''), onclick: () => { V.speed = s; renderBars(); } }, `×${s}`)),
      el('button', { class: 'small', disabled: !wave, onclick: () => { V.paused = !V.paused; renderBars(); } }, V.paused ? '▶️ Reprendre' : '⏸️ Pause'));
    // capacités interdites par le défi du jour : pas de bouton
    const abil = Object.entries(B.ABILITIES).filter(([id]) => !(G.rules && G.rules.noAbil && G.rules.noAbil.includes(id))).map(([id, Ab]) => {
      // soin d'urgence : débloqué par la Forge (pas par le niveau de la tour principale)
      const ok = Ab.meta ? BS.mv(G, Ab.meta) > 0 : G.castle.lvl >= Ab.level;
      const lock = Ab.meta ? `À débloquer dans la ⚒️ Forge du bastion (${B.META[Ab.meta].icon} ${B.META[Ab.meta].name})` : `Tour principale niveau ${Ab.level}`;
      return el('button', { class: 'small bs-ab' + (V.targeting === id ? ' selected' : '') + (id === 'soin' ? ' bs-soin' : ''), id: `bsAb_${id}`, disabled: !ok || !wave || V.ending, title: ok ? Ab.desc : lock, onclick: () => useAbility(id) },
        `${Ab.icon} ${ok ? Ab.name : Ab.meta ? '🔒 Forge' : `niv. ${Ab.level}`}`, el('span', { class: 'cd' }), id === 'soin' && ok ? el('span', { class: 'bs-soin-cost' }) : '');
    });
    const launch = G.phase === 'build'
      ? el('button', { class: 'primary bs-launch', disabled: V.ending, onclick: launchWave, title: 'Espace' }, `⚔️ Lancer la manche ${G.wave + 1}`)
      : el('span', { class: 'small muted' }, wave ? (V.targeting ? '🎯 Vise sur la carte (clic droit : annuler)' : isPhone() ? '' : 'Espace : pause · 1, 2, 3 : vitesse') : '');
    bottom.replaceChildren(launch, G.phase === 'build' ? wavePreviewEl(G) : '', el('div', { class: 'bs-abils' }, ...abil), speeds);
  }
  // Prochaine vague : monstres (vignettes), types et gardien ; un clic sur un monstre ouvre sa fiche
  // Vignette : le sprite est dessiné en grand, recadré au plus juste puis réduit (rien n'est coupé, armes et oreilles comprises)
  const mobIcons = new Map();
  function mobIcon(k, boss, px) {
    const S = 72, key = k + (boss ? '!' : '');
    if (!mobIcons.has(key)) {
      const big = document.createElement('canvas'); big.width = 220; big.height = 220;
      const bx = big.getContext('2d');
      A.drawMob(bx, k, 110, 190, { size: A.mobFit(k, 120, 140), t: 0.3, facing: 0, noShadow: true });
      const d = bx.getImageData(0, 0, 220, 220).data;
      let x0 = 220, y0 = 220, x1 = -1, y1 = -1;
      for (let y = 0; y < 220; y++) for (let x = 0; x < 220; x++) if (d[(y * 220 + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      const c = document.createElement('canvas'); c.width = S; c.height = S;
      if (x1 >= 0) {
        const w = x1 - x0 + 1, h = y1 - y0 + 1, pad = 4, sc = Math.min((S - 2 * pad) / w, (S - 2 * pad) / h);
        const cx = c.getContext('2d'); cx.imageSmoothingEnabled = false;
        cx.drawImage(big, x0, y0, w, h, Math.round((S - w * sc) / 2), Math.round(S - pad - h * sc), Math.round(w * sc), Math.round(h * sc));
      }
      mobIcons.set(key, c);
    }
    const out = document.createElement('canvas'); out.width = S; out.height = S; out.getContext('2d').drawImage(mobIcons.get(key), 0, 0);
    if (px) out.style.width = out.style.height = px + 'px';
    return out;
  }
  function wavePreviewEl(G) {
    const list = BS.wavePreview(G);
    return el('div', { class: 'bs-preview', title: 'Prochaine vague : clique sur un monstre pour voir sa fiche' },
      ...list.map((x) => el('button', { type: 'button', class: 'bs-pmob' + (x.role === 'boss' ? ' boss' : ''), title: `${GD.MOBS[x.k] ? GD.MOBS[x.k].name : x.k} — ${x.role === 'boss' ? 'Gardien' : B.ROLES[x.role].name} (clique pour voir sa fiche)`, onclick: () => showMobCard(x) },
        mobIcon(x.k, x.role === 'boss'), el('span', { class: 'small' }, x.role === 'boss' ? '👑' : `${B.ROLES[x.role].icon}×${x.n}`))),
      // gardien à part (le phénix noir vole droit vers la tour) : avertissement avant de lancer la vague
      ...list.filter((x) => x.role === 'boss' && (B.BOSSES[x.k] || {}).tip).map((x) => el('span', { class: 'small bs-ptip' }, `⚠️ ${B.BOSSES[x.k].tip}`)));
  }
  // Fiche d'un monstre de la prochaine vague : PV, armure, vitesse, dégâts, or et particularités (valeurs de la manche)
  function showMobCard(x) {
    if (!V || !V.G || V.G.phase !== 'build') return;
    const G = V.G, w = G.wave + 1, boss = x.role === 'boss', m = BS.mobInfo(G, x.k, x.role, w);
    const R = boss ? B.BOSSES[x.k] || {} : B.ROLES[x.role], name = GD.MOBS[x.k] ? GD.MOBS[x.k].name : x.k;
    const num = (v) => String(Math.round(v * 10) / 10).replace('.', ',');
    const pct = (v) => `${Math.round(v * 100)} %`;
    const mobName = (k) => (GD.MOBS[k] ? GD.MOBS[k].name : k);
    const row = (icon, label, val) => el('div', { class: 'bs-mstat' }, el('span', {}, `${icon} ${label}`), el('b', {}, val));
    const special = [];
    if (!boss) special.push(R.desc);
    if (m.split) special.push(`À sa mort : ${m.split} petits monstres avec ${pct(B.SPLIT.hp)} de ses PV, ${num(B.SPLIT.spd)}× plus rapides.`);
    const A_ = boss ? R.abil || {} : {};
    if (A_.summon) special.push(`Invoque ${A_.summon.n > 1 ? A_.summon.n + ' ×' : 'un'} ${mobName(A_.summon.k)} (${B.ROLES[A_.summon.role].icon} ${B.ROLES[A_.summon.role].name.toLowerCase()}) toutes les ${A_.summon.every} s.`);
    if (A_.stomp) special.push(`Frappe le sol toutes les ${A_.stomp.every} s : les tours dans un rayon de ${num(A_.stomp.radius)} cases sont étourdies ${A_.stomp.stun} s.`);
    if (A_.charge) special.push(`Charge toutes les ${A_.charge.every} s : vitesse ×${num(A_.charge.mult)} pendant ${num(A_.charge.dur)} s.`);
    if (A_.aura) special.push(`Aura : soigne les monstres à moins de ${num(A_.aura.radius)} cases de ${num(A_.aura.heal * 100)} % de leurs PV par seconde.`);
    if (A_.rebirth) special.push(`Renaît une fois de ses cendres avec ${pct(A_.rebirth)} de ses PV.`);
    if (boss && R.tip) special.push(`⚠️ ${R.tip}`);
    overlay([
      el('div', { class: 'bs-mhead' }, mobIcon(x.k, boss, 72),
        el('div', {}, el('h3', {}, name), el('div', { class: 'small' }, boss ? '👑 Gardien' : `${R.icon} ${R.name}`, ` · ×${x.n} dans la manche ${w}`))),
      el('div', { class: 'bs-mstats' },
        row('❤️', 'PV', String(m.max)),
        row('🛡️', 'Armure', m.armor ? `−${pct(m.armor)} des dégâts physiques` : 'aucune'),
        row(m.fly ? '🪽' : '👟', 'Vitesse', `${num(m.spd)} case${m.spd >= 2 ? 's' : ''}/s${m.fly ? ' (en vol)' : ''}`),
        row('🏰', 'Dégâts à la tour principale', `${m.leak} PV s’il l’atteint`),
        row('⚔️', 'Attaque (soldats, barricades)', m.atk > 0 ? `${num(m.atk)} par seconde` : 'aucune (passe au-dessus)'),
        row('💰', 'Or rapporté', `${m.gold} or`)),
      special.length ? el('ul', { class: 'small bs-mspec' }, ...special.map((t) => el('li', {}, t))) : '',
      el('p', { class: 'small muted' }, `Valeurs de la manche ${w}, difficulté${G.rules ? ' du défi' : ' et Forge'} comprises.`),
      el('button', { class: 'primary', onclick: closeOverlay }, 'Fermer')]);
    // par-dessus tout l'écran (la carte est petite sur téléphone) ; un clic à côté de la fiche la ferme
    const o = $('#bsOverlay');
    if (o) { o.classList.add('bs-fixed'); o.onclick = (e) => { if (e.target === o) closeOverlay(); }; }
  }
  function useAbility(id) {
    if (!V || !V.G.W) return;
    const Ab = B.ABILITIES[id];
    if ((V.G.W.abil[id] || 0) > V.G.W.tick) { toast('Capacité en recharge'); return; }
    if (Ab.target) { V.targeting = V.targeting === id ? null : id; renderBars(); }
    else V.abilQueue.push({ id, c: 0, r: 0 });
  }

  /* ------------------------------ panneau de sélection ------------------------------ */
  function renderPanel() {
    const panel = $('#bsPanel');
    if (!panel || !V) return;
    const G = V.G, sel = V.sel;
    // le panneau se place du côté opposé à la case choisie
    const col = sel ? (sel.kind === 'cell' ? sel.c : sel.kind === 'b' ? (BS.byId(G, sel.id) || { c: 0 }).c : G.castle.c) : COLS;
    void col; panel.classList.remove('left'); // toujours à droite : les boutons ne changent jamais de place
    panel.classList.toggle('hidden', !sel);
    if (!sel) { panel.replaceChildren(); return; }
    const close = el('button', { class: 'small bs-close', onclick: cancel, title: 'Fermer (Échap)' }, '✕');
    let body;
    if (sel.kind === 'castle') body = castlePanel(G);
    else if (sel.kind === 'b') { const b = BS.byId(G, sel.id); if (!b) { V.sel = null; panel.classList.add('hidden'); return; } body = buildingPanel(G, b); }
    else body = cellPanel(G, sel);
    panel.replaceChildren(close, ...[].concat(body));
  }
  const costEl = (G, cost) => el('span', { class: 'bs-cost' }, ...Object.entries(cost || {}).filter(([, n]) => n > 0).map(([k, n]) => el('span', { class: (G.res[k] || 0) >= n ? '' : 'bad' }, `${resIcon(k)} ${n} `)));
  const synText = (s, b) => {
    const v = s.v, T = B.BUILDINGS[b.t];
    switch (s.fx) {
      case 'dmg': return `+${pct(v)} de dégâts`; case 'range': return `+${fmt(v)} case de zone`; case 'rate': return `+${pct(v)} de vitesse d’attaque`;
      case 'soldierHp': return `+${pct(v)} de PV des soldats`; case 'soldierDmg': return `+${pct(v)} de dégâts des soldats`; case 'respawn': return `soldats de retour ${pct(v)} plus vite`;
      case 'prod': return `+${pct(v)} de production`; case 'cap': return `+${pct(v)} de plafond d’intérêts`; case 'heal': return `+${pct(v)} de soins`;
      case 'obst': { const L = BS.lvOf(T, b.lvl) || T.lv[0]; return `+${fmt(L.perObstacle || 0)} ${resIcon(Object.keys(L.prod || { bois: 1 })[0])}`; } // niveaux 4 à 6 : calculés (T.lv n'en a que 3)
    }
    return '';
  };
  function statLines(G, b, s) {
    const out = [];
    if (s.dmg) {
      out.push(`⚔️ ${fmt(s.dmg)} dégâts · ${fmt(1 / s.cd)} tir${1 / s.cd >= 2 ? 's' : ''}/s · zone ${fmt(s.range)} cases`);
      out.push(`${s.air ? '🪽 Sol et airs' : '🦶 Sol seulement'}${s.magic ? ' · ✨ magique (ignore l’armure)' : s.pierce ? ' · perforant (ignore l’armure)' : ''}${s.splash ? ` · 💥 explosion ${fmt(s.splash)} case` : ''}`);
      if (s.crit) out.push(`🎯 ${pct(s.crit)} de critiques (×${fmt(s.critMul)})`);
      if (s.burn) out.push(`🔥 brûlure : +${pct(s.burn)} des dégâts sur ${s.burnDur} s`);
      if (s.stun) out.push(`💫 étourdit ${fmt(s.stun)} s`);
      if (s.chain) out.push(`⚡ rebondit sur ${s.chain} monstres (${pct(s.chainMul)})`);
      if (s.mark) out.push(`🔮 marque : +${pct(s.mark)} de dégâts subis (${s.markDur} s)`);
    }
    if (s.soldiers) { out.push(`🛡️ ${s.soldiers} soldats · ${s.shp} PV · ${fmt(s.sdmg)} dégâts/s${s.sarmor ? ` · −${pct(s.sarmor)} de dégâts subis` : ''}`); out.push(`↻ retour ${fmt(s.respawn)} s après une chute · zone ${fmt(s.range)} cases`); if (BS.rallyCell(G, b, s.range) < 0) out.push('⚠️ Trop loin du chemin : aucun soldat ne peut s’y poster'); }
    if (b.t === 'givre') out.push(`❄️ ralentit de ${pct(s.slow)} · zone ${fmt(s.range)} cases${s.dps ? ` · ${s.dps} dégâts/s` : ''}${s.freezeEvery ? ` · gèle ${fmt(s.freeze)} s toutes les ${fmt(s.freezeEvery)} s` : ''}`);
    if (b.t === 'phare') out.push(`🗼 révèle les camouflés : zone ${fmt(s.reveal)} cases${s.vuln ? ` · +${pct(s.vuln)} de dégâts subis dans sa zone` : ''}`);
    if (b.t === 'sanctuaire') out.push(`⛪ pendant les vagues : soigne ${fmt(s.heal)} PV/s (soldats, barricades encore debout) · zone ${fmt(s.range)}`, `🧱 entre les vagues : barricades de sa zone +${Math.round(s.heal * B.SANCT_REST.sec)} PV (au plus ${Math.round(B.SANCT_REST.max * 100)} % de leurs PV max)`, `🏰 tour principale +${s.castleHeal} PV après chaque vague${s.castleRegen ? ` et +${s.castleRegen} PV/s pendant les vagues` : ''}`);
    if (b.t === 'barricade') out.push(`🧱 ${Math.max(0, Math.round(b.hp === undefined ? s.hp : b.hp))} / ${s.hp} PV${s.thorns ? ` · pieux : ${s.thorns} dégâts/s` : ''}`);
    if (b.t === 'ferme') out.push(`🌾 tour principale : +${s.castleHeal} PV après chaque vague`);
    if (b.t === 'taverne') out.push(`🍺 +${s.bounty} ${resIcon('or')} par monstre vaincu dans sa zone (${fmt(s.range)} cases)`);
    if (b.t === 'banque') {
      const pc = (v) => `${String(Math.round(v * 1000) / 10).replace('.', ',')} %`, res = G.res || {};
      out.push(`🏦 intérêts : ${pc(s.rate)} de l’or gardé (${s.cap} ${resIcon('or')} au plus) · ${pc(s.resRate)} du bois et de la pierre (${s.resCap} chacun au plus)`);
      out.push(`💰 prochains intérêts : +${Math.min(s.cap, Math.floor((res.or || 0) * s.rate))} ${resIcon('or')} +${Math.min(s.resCap, Math.floor((res.bois || 0) * s.resRate))} ${resIcon('bois')} +${Math.min(s.resCap, Math.floor((res.pierre || 0) * s.resRate))} ${resIcon('pierre')}`);
    }
    if (s.prod) out.push(`📦 après chaque vague : ${costText(s.prod)}`);
    return out;
  }
  function synBlock(G, b, s, given) {
    const rows = [];
    for (const x of s.syn) { const from = BS.bAt(G, x.c, x.r); rows.push(el('li', {}, `🔗 ${x.name} : ${synText(x, b)}`, el('span', { class: 'muted' }, from ? ` (${B.BUILDINGS[from.t].name})` : ''))); }
    for (const x of given || []) { const to = BS.bAt(G, x.c, x.r); if (to) rows.push(el('li', {}, `➡️ donne à ${B.BUILDINGS[to.t].name} : ${synText(x, to)}`)); }
    return rows.length ? el('ul', { class: 'bs-syn' }, ...rows) : el('p', { class: 'small muted' }, 'Aucune synergie : place-le contre des bâtiments complémentaires (côté commun).');
  }

  // coût total pour monter un bâtiment jusqu'au niveau « to » (bouton « Max » : 1 → 3, puis 4 → 6 après la spécialisation)
  function maxCost(b, to) {
    const tot = {};
    for (let l = b.lvl + 1; l <= to; l++) for (const [k, n] of Object.entries(GD.bastionCost(b.t, l) || {})) tot[k] = (tot[k] || 0) + n;
    return tot;
  }
  let sellArm = null; // vente en deux temps : un 1er clic arme le bouton, un 2e (dans les 3 s) confirme
  function buildingPanel(G, b) {
    const T = B.BUILDINGS[b.t], i = G.b.indexOf(b), s = (G.W && G.W.bs[i]) || BS.stats(G, b), wave = G.phase !== 'build';
    const head = el('div', { class: 'bs-ph' }, BA.iconCanvas(b.t, b.lvl, b.spec, 52), el('div', {}, el('h3', {}, `${T.icon} ${T.name}`), el('div', { class: 'small muted' }, `${B.CATS[T.cat].icon} ${B.CATS[T.cat].name} · niveau ${b.lvl}${b.spec ? ` · ${T.specs[b.spec].icon} ${T.specs[b.spec].name}` : ''}`)));
    // zone d'actions : toujours juste sous l'en-tête (même place pour chaque bâtiment)
    const act = el('div', { class: 'bs-actzone' });
    if (wave) act.append(el('p', { class: 'small muted' }, 'Pendant la vague : regarde, et utilise les capacités de la tour principale.'));
    else if (b.lvl < 3 || (b.spec && b.lvl < 6)) {
      // niveaux 2 et 3, puis 5 et 6 (après la spécialisation, niveau 4)
      const top = b.lvl < 3 ? 3 : 6, err = BS.upgradeError(G, b), nb = { ...b, lvl: b.lvl + 1 };
      const diff = statLines(G, nb, BS.stats(G, nb))[0];
      const two = top - b.lvl >= 2, castleOk = BS.bldgMax(G) >= top;
      const mc = maxCost(b, top), canMax = two && !err && castleOk && Object.entries(mc).every(([k, n]) => (G.res[k] || 0) >= n);
      act.append(el('div', { class: 'small' }, `Niveau ${b.lvl + 1} : ${diff || ''}`),
        el('div', { class: 'bs-actrow' },
          el('button', { class: 'primary', disabled: !!err, title: err || '', onclick: () => doOp(['u', b.id], 'upgrade') }, '⬆️ Améliorer ', costEl(G, GD.bastionCost(b.t, b.lvl + 1))),
          two ? el('button', { class: 'bs-max', disabled: !canMax, title: canMax ? `Améliorer jusqu’au niveau ${top} d’un coup` : !castleOk ? `Il faut la tour principale niveau ${BS.castleLvlFor(top)} pour le niveau ${top}` : 'Il faut les ressources des deux niveaux', onclick: () => { for (let l = b.lvl; l < top; l++) if (!doOp(['u', b.id], 'upgrade')) break; } }, '⏫ Max ', costEl(G, mc)) : ''),
        err && err !== 'Pas assez de ressources' ? el('div', { class: 'small bs-err' }, err) : '');
    } else if (!b.spec) {
      act.append(el('div', { class: 'small' }, el('b', {}, 'Spécialisation (niveau 4)'), ' — ', costEl(G, GD.bastionCost(b.t, 4))));
      for (const [k, sp] of Object.entries(T.specs)) {
        const err = BS.specError(G, b, k);
        act.append(el('div', { class: 'bs-actrow' }, el('button', { disabled: !!err, title: err || sp.desc, onclick: () => doOp(['s', b.id, k], 'spec') }, `${sp.icon} ${sp.name}`), el('span', { class: 'small' }, sp.desc)),
          err && err !== 'Pas assez de ressources' ? el('div', { class: 'small bs-err' }, err) : '');
      }
    } else act.append(el('p', { class: 'small muted' }, 'Niveau maximal atteint.'));
    // sans plan de spécialisation, un bâtiment s'arrête au niveau 3 (les niveaux 5 et 6 viennent après la spécialisation)
    const out = [head, act,
      el('p', { class: 'small' }, T.desc),
      el('ul', { class: 'bs-stats' }, ...statLines(G, b, s).map((l) => el('li', {}, l))),
      el('h4', {}, 'Synergies'), synBlock(G, b, s, BS.synergiesGiven(G, b))];
    if (!wave && G.rules && G.rules.noSell && b.w !== G.wave) out.push(el('p', { class: 'small muted bs-sell' }, '🔒 Vente interdite par le défi du jour (sauf un bâtiment construit depuis la dernière vague).'));
    else if (!wave) {
      const back = BS.sellValue(b), armed = sellArm && sellArm.id === b.id && Date.now() - sellArm.t < 3000;
      out.push(el('div', { class: 'bs-sell' }, el('button', { class: 'small' + (armed ? ' danger' : ''), onclick: () => {
        if (!armed) { sellArm = { id: b.id, t: Date.now() }; renderPanel(); setTimeout(() => { if (sellArm && sellArm.id === b.id) { sellArm = null; renderPanel(); } }, 3000); return; }
        sellArm = null; doOp(['x', b.id], 'sell'); V.sel = null; renderPanel();
      } }, armed ? '⚠️ Confirmer la vente (' : '💰 Vendre (', costText(back) || 'rien', ')')));
    }
    return out;
  }

  function castlePanel(G) {
    const C = B.CASTLE, L = G.castle.lvl, cs = BS.castleStats(G), max = BS.castleMax(G);
    const out = [
      el('h3', {}, `${C.icon} ${C.name} — niveau ${L}`),
      el('ul', { class: 'bs-stats' },
        el('li', {}, `❤️ ${Math.ceil(G.castle.hp)} / ${max} PV`),
        el('li', {}, `🏹 tire sur tout ce qui approche : ${fmt(cs.dmg)} dégâts · zone ${fmt(cs.range)} cases (révèle les camouflés)`),
        el('li', {}, `🗺️ territoire : ${BS.territory(G)} cases autour de la tour · bâtiments jusqu’au niveau ${BS.bldgMax(G) === 4 ? '3 + spécialisation' : BS.bldgMax(G)}`),
        el('li', {}, `🏘️ production et richesse : ${L + B.ECO_CAP} bâtiments au plus de chaque type (niveau de la tour + ${B.ECO_CAP})`),
        el('li', {}, `✨ capacités : ${Object.values(B.ABILITIES).filter((a) => (a.meta ? BS.mv(G, a.meta) > 0 : a.level <= L)).map((a) => `${a.icon} ${a.name}`).join(', ') || 'aucune (niveau 2)'}`))
    ];
    if (G.phase !== 'build') return out;
    const capL = (G.rules && G.rules.castleLvl) || C.hp.length;
    if (L >= capL && L < C.hp.length) out.push(el('p', { class: 'small muted' }, `🏚️ Tour principale limitée au niveau ${capL} par le défi du jour.`));
    if (L < capL) {
      const err = BS.castleUpError(G), n = L;
      const gains = [`+${Math.round((C.hp[n] - C.hp[n - 1]) * ((G.rules && G.rules.castleHp) || 1))} PV`, `dégâts ${fmt(C.dmg[n - 1] * (1 + BS.mv(G, 'castleDmg')))} → ${fmt(C.dmg[n] * (1 + BS.mv(G, 'castleDmg')))}`];
      if (C.territory[n] > C.territory[n - 1]) gains.push(`territoire ${C.territory[n - 1]} → ${C.territory[n]}`);
      if (C.bldgMax[n] > C.bldgMax[n - 1]) gains.push(C.bldgMax[n] === 4 ? 'spécialisations' : `bâtiments niveau ${C.bldgMax[n]}`);
      gains.push('+1 production / richesse de chaque type');
      const ab = Object.values(B.ABILITIES).find((a) => !a.meta && a.level === n + 1);
      if (ab) gains.push(`capacité ${ab.icon} ${ab.name}`);
      out.push(el('div', { class: 'bs-act' }, el('div', { class: 'small' }, `Niveau ${n + 1} : ${gains.join(' · ')}`),
        el('button', { class: 'primary', disabled: !!err, onclick: () => doOp(['c'], 'castleUp') }, '⬆️ Améliorer ', costEl(G, C.cost[n]))));
    }
    // réparation : au plus C.repair.max fois par entracte, de plus en plus chère (à chaque manche et à chaque réparation)
    const rerr = BS.repairError(G), left = C.repair.max - (G.rep || 0);
    out.push(el('div', { class: 'bs-act' }, el('button', { disabled: !!rerr, title: rerr || '', onclick: () => doOp(['r'], 'repair') }, `🔨 Réparer +${C.repair.hp} PV `, costEl(G, BS.repairCost(G))),
      el('div', { class: 'small muted' }, left > 0 ? `${left} réparation${left > 1 ? 's' : ''} possible${left > 1 ? 's' : ''} pendant cet entracte (×${String(C.repair.mul).replace('.', ',')} à chaque fois)` : 'Plus de réparation avant la fin de la prochaine manche')));
    return out;
  }

  // exemplaires déjà construits : surcoût du suivant et plafond (production, richesse)
  function copiesNote(G, t) {
    const n = BS.copies(G, t), x = BS.extraOf(G, t), cap = BS.capOf(G, t), parts = [];
    if (n && x) parts.push(`${n} déjà construit${n > 1 ? 's' : ''} : +${Math.round(x * n * 100)} % sur le prix (+${Math.round(x * 100)} % par exemplaire)`);
    if (cap !== null) parts.push(`${n} / ${cap} (au plus le niveau de la tour principale + ${B.ECO_CAP})`);
    return parts.length ? el('p', { class: 'small muted' }, `🏘️ ${parts.join(' · ')}`) : '';
  }
  function cellPanel(G, sel) {
    const { c, r } = sel, cell = BS.cellAt(G, c, r), inT = BS.inTerritory(G, c, r);
    const NAMES = ['Herbe', 'Chemin', G.zone === 'mine' ? 'Champignon géant' : 'Arbre', 'Rocher', 'Filon d’or'];
    const out = [el('h3', {}, `${['🌱', '🟫', G.zone === 'mine' ? '🍄' : '🌳', '🪨', '💎'][cell] || ''} ${NAMES[cell] || 'Case'}`)];
    if (G.phase !== 'build') { out.push(el('p', { class: 'small muted' }, 'On construit entre deux vagues.')); return out; }
    if (!inT) { out.push(el('p', { class: 'small' }, `Hors du territoire : améliore la tour principale pour l’agrandir (rayon actuel : ${BS.territory(G)} cases).`)); return out; }
    if (cell === BS.ARBRE || cell === BS.ROCHER) {
      const Cl = cell === BS.ARBRE ? B.CLEAR.arbre : B.CLEAR.rocher;
      out.push(el('p', { class: 'small' }, cell === BS.ARBRE ? `Une scierie qui touche ${G.zone === 'mine' ? 'ce champignon' : 'cet arbre'} produit plus de bois.` : 'Une carrière qui touche ce rocher produit plus de pierre.'));
      out.push(el('div', { class: 'bs-act' }, el('button', { class: 'primary', disabled: (G.res.or || 0) < Cl.cost, onclick: () => { if (doOp(['d', c, r], cell === BS.ARBRE ? 'chop' : 'crack')) { V.sel = { kind: 'cell', c, r, build: null }; renderPanel(); } } }, `🪓 Défricher : ${resIcon('or')} ${Cl.cost} → +${costText(Cl.gain)}`)));
      return out;
    }
    if (cell === BS.CHEMIN) out.push(el('p', { class: 'small muted' }, 'Les monstres suivent ce chemin jusqu’à ta tour. Seule une barricade peut s’y construire.'));
    if (cell === BS.FILON) out.push(el('p', { class: 'small muted' }, 'Un filon d’or : seule une mine d’or peut s’y construire.'));
    // bâtiments possibles ici (le choix s'affiche en haut ; un deuxième clic sur le même bâtiment le construit)
    const build = (t) => { if (doOp(['b', t, c, r])) { const nb = BS.bAt(V.G, c, r); V.sel = nb ? { kind: 'b', id: nb.id } : null; renderPanel(); } };
    if (sel.build) {
      const t = sel.build, T = B.BUILDINGS[t], pv = BS.preview(G, t, c, r), err = BS.canBuild(G, t, c, r);
      out.push(el('div', { class: 'bs-detail' },
        el('div', { class: 'bs-ph' }, BA.iconCanvas(t, 1, null, 44), el('div', {}, el('b', {}, `${T.icon} ${T.name}`), el('div', { class: 'small muted' }, T.desc))),
        el('ul', { class: 'bs-stats' }, ...statLines(G, { t, c, r, lvl: 1, spec: null, hp: T.lv[0].hp }, pv.stats).map((l) => el('li', {}, l))),
        synBlock(G, { t, c, r, lvl: 1 }, pv.stats, pv.given),
        copiesNote(G, t),
        el('button', { class: 'primary', disabled: !!err, onclick: () => build(t) }, '🔨 Construire ', costEl(G, BS.buildCost(G, t))),
        err ? el('div', { class: 'small bs-err' }, err) : ''));
    }
    const types = Object.entries(B.BUILDINGS).filter(([, T]) => (cell === BS.CHEMIN ? T.path : cell === BS.FILON ? T.filon : !T.path && !T.filon));
    const rows = [], locked = [];
    for (const [cat, Cat] of Object.entries(B.CATS)) {
      const list = types.filter(([t, T]) => T.cat === cat && BS.isUnlocked(G, t));
      // hors de l'arsenal du défi du jour : rien à afficher (l'arsenal est rappelé dessous)
      locked.push(...types.filter(([t, T]) => T.cat === cat && !BS.isUnlocked(G, t) && !BS.offArsenal(G, t)).map(([t, T]) => (BS.banned(G, t) ? `${T.name} (🚫 interdit par le défi du jour)` : S.unlocked.includes(t) ? `${T.name} (📜 trouvé : à la prochaine partie)` : `${T.name} (${B.ZONES[T.zone].icon} ${B.ZONES[T.zone].name})`)));
      if (!list.length) continue;
      rows.push(el('div', { class: 'bs-cat small' }, `${Cat.icon} ${Cat.name}`));
      for (const [t, T] of list) {
        const err = BS.canBuild(G, t, c, r), pv = BS.preview(G, t, c, r), syn = pv.stats.syn.length + pv.given.length;
        rows.push(el('button', { class: 'bs-opt' + (sel.build === t ? ' selected' : '') + (err ? ' dim' : ''), title: err || T.desc, onclick: () => { if (sel.build === t && !err) build(t); else { V.sel = { kind: 'cell', c, r, build: t }; renderPanel(); } } },
          BA.iconCanvas(t, 1, null, 34), el('span', { class: 'bs-opt-name' }, T.name), syn ? el('span', { class: 'bs-syn-n', title: 'Synergies avec les voisins' }, `🔗${syn}`) : '', costEl(G, BS.buildCost(G, t))));
      }
    }
    if (rows.length) out.push(el('div', { class: 'bs-opts' }, ...rows));
    if (locked.length) out.push(el('p', { class: 'small muted' }, `${G.rules ? '🔒 Indisponible' : '🔒 Plans à trouver'} : ${locked.join(', ')}.`));
    if (G.rules && G.rules.only) out.push(el('p', { class: 'small muted' }, '🧰 Arsenal du jour : ', G.rules.only.map((t) => B.BUILDINGS[t].name).join(', '), ' (', el('a', { href: '#', onclick: (e) => { e.preventDefault(); openArsenal(); } }, 'détails'), ').'));
    return out;
  }

  /* ------------------------------ fin de partie ------------------------------ */
  function overlay(content, wide) {
    const o = $('#bsOverlay');
    if (!o) return;
    o.replaceChildren(el('div', { class: 'mini-panel' + (wide ? ' bs-wide' : '') }, ...content));
    o.classList.remove('hidden', 'bs-fixed'); o.onclick = null;
  }
  function showWon() {
    const run = S.run;
    Sound.stopMusic(); Sound.play('victory');
    overlay([
      el('h3', {}, run.daily ? '🏆 Défi réussi !' : '🏆 Victoire !'),
      el('p', {}, `Ton bastion a tenu ${B.WIN_WAVE} manches dans la zone « ${B.ZONES[run.zone].name} ».`),
      run.daily ? el('p', { class: 'small' }, '📅 Défi du jour : chaque manche de plus en mode infini te fait monter au classement du jour.') : '',
      el('p', { class: 'small muted' }, 'Tu peux continuer en mode infini (les vagues deviennent de plus en plus dures, ton record compte pour le classement) ou terminer la partie et recevoir tes récompenses.'),
      el('div', { class: 'mini-panel-btns' },
        el('button', { class: 'primary', onclick: () => { $('#bsOverlay').classList.add('hidden'); send('/api/bastion/act', { action: 'continue' }); } }, '♾️ Continuer (mode infini)'),
        el('button', { onclick: () => send('/api/bastion/act', { action: 'victory' }) }, '🏁 Terminer la partie'))
    ]);
  }
  function showOver() {
    Sound.stopMusic();
    const o = S.run.over, line = (icon, label, value) => el('div', { class: 'reward-line' }, el('span', {}, `${icon} ${label}`), el('b', {}, value));
    const title = o.won ? '🏆 Partie terminée — victoire !' : o.reason === 'lost' ? '💥 La tour principale est tombée' : '🏳️ Partie abandonnée';
    overlay([
      el('h3', {}, title),
      el('p', {}, `Ton bastion a tenu ${o.wave} manche${o.wave > 1 ? 's' : ''}${o.reason === 'lost' ? ` (tombé à la manche ${o.lostAt}${o.won ? ', en mode infini' : ''})` : ''}.`),
      el('div', { class: 'reward-list' },
        line('✨', 'Expérience', `+${o.xp} XP`), o.levels ? line('⬆️', 'Niveaux gagnés', `+${o.levels}`) : '',
        line(B.RUNES.icon, B.RUNES.name, `+${o.runes || 0} (Forge du bastion, à l’accueil)`),
        o.daily ? line('📅', 'Défi du jour', `manche ${o.wave} au classement`) : line('📜', 'Plans trouvés', o.found && o.found.length ? o.found.map((k) => GD.bastionPlanName(k)).join(', ') : 'aucun'), o.eggs ? line('🥚', 'Œufs de familier', `+${o.eggs}`) : '',
        o.daily ? '' : line('🌨️', 'Grêlons', o.refunded ? `${o.refund || 0} remboursés (la moitié du prix)` : 'non remboursés'), o.glacons ? line('🧊', 'Glaçons (mode infini)', `+${o.glacons}`) : '',
        line('💀', 'Monstres vaincus', String(o.kills)), line('🔨', 'Bâtiments construits', String(o.built)), line('🔗', 'Synergies (au plus)', String(o.syn))),
      el('div', { class: 'mini-panel-btns' }, el('span', { class: 'spacer' }),
        o.daily ? el('button', { onclick: async () => { V = null; await send('/api/bastion/act', { action: 'close' }); $('#tabs [data-tab="daily"]').click(); } }, '📅 Classement du jour') : '',
        el('button', { class: 'primary', onclick: () => { V = null; send('/api/bastion/act', { action: 'close' }); } }, 'Retour au Bastion'))
    ]);
  }

  /* ------------------------------ clavier ------------------------------ */
  document.addEventListener('keydown', (e) => {
    if (!V || !visible() || !V.canvas || !V.canvas.isConnected) return;
    if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
    if (document.querySelector('.game-dialog-overlay')) return;
    const G = V.G;
    if (e.code === 'Space') { e.preventDefault(); if (G.phase === 'build') launchWave(); else if (G.phase === 'wave') { V.paused = !V.paused; renderBars(); } }
    else if (e.key === 'Escape') cancel();
    else if (['1', '2', '3'].includes(e.key)) { V.speed = B.SPEEDS[Number(e.key) - 1] || 1; renderBars(); }
    else if (e.key === 'z' || e.key === 'Z') { V.zones = !V.zones; renderBars(); }
  });

  // position à l'écran du centre d'une case (tests automatiques)
  function cellToClient(c, r) {
    const R = V.canvas.getBoundingClientRect(), rot = V.land && window.innerHeight > window.innerWidth;
    const fx = (((c + 0.5) * CELL - V.cam.x) * V.cam.z) / MW, fy = (((r + 0.5) * CELL - V.cam.y) * V.cam.z) / MH;
    return rot ? { x: R.right - fy * R.width, y: R.top + fx * R.height } : { x: R.left + fx * R.width, y: R.top + fy * R.height };
  }
  // les Grêlons ont changé ailleurs sur la page (glaçons, marché, admin…) : l'accueil se met à jour
  function userChanged() { const root = $('#bastionRoot'); if (S && !S.run && !busy && root && visible()) root.replaceChildren(lobby()); }
  window.BastionGame = { open: load, debug: () => V, cellToClient, music: () => Sound.musicKey(), userChanged };
})();
