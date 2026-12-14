/* Onglet « Expéditions » : expéditions solo en temps réel, vues du dessus (caverne, forêt, clairière).
 * La salle est simulée dans la page (shared/expedition.js) ; le serveur valide les rapports et garde l'inventaire.
 * Commandes : ZQSD / flèches, clic gauche = attaquer, ou lancer la récolte du point visé (mini-jeu propre à la zone),
 * clic droit = bouclier (parade), Maj = sprint, Espace = roulade (invulnérable 1 s ; pendant une récolte : on lâche tout),
 * E = compétence, A = potion, F = seau / charrette (ou le marchand), Échap = pause. Sur téléphone : joystick et boutons.
 * Au camp : améliorations, outils de zone, armurerie (armes d'expédition à fabriquer ou à débloquer), familiers. */
(function () {
  'use strict';
  const GD = window.GameData, M = GD.MINI, A = window.Art, X = window.Expedition, D = window.MiniDecor;
  const { api, $, el, toast, ask } = window.UI;
  const PT = GD.PETS;
  const AW = M.ARENA.W, AH = M.ARENA.H, TAU = Math.PI * 2, OL = '#120c0a';
  const FONT = 'Nunito, system-ui, sans-serif';

  let state = null, busy = false;
  let G = null; // expédition affichée : salle simulée, entrées, effets, panneaux

  /* ============================== Sons et musique (synthétisés, sans fichier) ==============================
   * Deux volumes réglables (musique, effets) + coupure générale, retenus dans le navigateur.
   * Chaque zone a sa petite musique en boucle (caverne : mineur et lente ; forêt : flûte folk ; clairière : gaie). */
  const Sound = (() => {
    // sorties et réglages communs à tout le site (public/js/audio.js : bouton 🔊 du haut de page)
    const GA = window.GameAudio, prefs = GA.prefs;
    let sfxBus = null;
    const last = {}; // dernier déclenchement de chaque effet (pour ne pas saturer)
    function audio() { const c = GA.ctx(); if (c) sfxBus = GA.sfxOut(); return c; }
    // note : fréquence, durée, forme, volume, décalage, glissement de fréquence, sortie
    function tone(c, f, dur, type, vol, when, slide, out) {
      const o = c.createOscillator(), g = c.createGain(), t0 = c.currentTime + (when || 0);
      o.type = type || 'sine'; o.frequency.setValueAtTime(f, t0);
      if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, f + slide), t0 + dur);
      g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(vol, t0 + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g).connect(out || sfxBus); o.start(t0); o.stop(t0 + dur + 0.02);
    }
    // bruit filtré (choc, craquement, froissement, percussions)
    function noise(c, dur, vol, when, freq, ftype, out) {
      const n = Math.max(1, Math.floor(c.sampleRate * dur)), buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
      const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(), t0 = c.currentTime + (when || 0);
      s.buffer = buf; f.type = ftype || 'bandpass'; f.frequency.value = freq || 1000; g.gain.value = vol;
      s.connect(f).connect(g).connect(out || sfxBus); s.start(t0);
    }
    const r = () => 0.92 + Math.random() * 0.16; // petite variation de hauteur
    const SFX = {
      // récolte
      pierre: (c) => { const p = r(); tone(c, 1900 * p, 0.14, 'triangle', 0.2); tone(c, 2900 * p, 0.07, 'square', 0.04, 0.005); noise(c, 0.07, 0.35, 0, 3500, 'highpass'); },
      bois: (c) => { const p = r(); tone(c, 170 * p, 0.14, 'sine', 0.45, 0, -90); noise(c, 0.1, 0.45, 0, 800 * p, 'bandpass'); noise(c, 0.05, 0.2, 0.03, 2200, 'bandpass'); },
      baies: (c) => { const p = r(); tone(c, 520 * p, 0.08, 'sine', 0.3, 0, 600); noise(c, 0.12, 0.12, 0, 3000, 'bandpass'); },
      gain: (c) => { [784, 988, 1319].forEach((f, i) => tone(c, f, 0.22, 'triangle', 0.13, i * 0.07)); },
      jackpot: (c) => { [659, 784, 988, 1319, 1568].forEach((f, i) => tone(c, f, 0.3, 'triangle', 0.12, i * 0.06)); tone(c, 2093, 0.5, 'sine', 0.06, 0.32); },
      pickup: (c) => { tone(c, 988 * r(), 0.1, 'triangle', 0.1); tone(c, 1319, 0.14, 'triangle', 0.08, 0.06); },
      full: (c) => { tone(c, 180, 0.18, 'square', 0.07); tone(c, 150, 0.22, 'square', 0.07, 0.12); },
      cart: (c) => { noise(c, 0.22, 0.16, 0, 900, 'bandpass'); tone(c, 260, 0.12, 'triangle', 0.08, 0.05); tone(c, 330, 0.12, 'triangle', 0.06, 0.12); },
      // combat
      swing: (c) => { noise(c, 0.12, 0.18, 0, 1800 * r(), 'bandpass'); },
      shoot: (c) => { tone(c, 520 * r(), 0.12, 'triangle', 0.1, 0, -300); noise(c, 0.08, 0.2, 0, 2600, 'highpass'); },
      hit: (c, w) => { const p = r(); noise(c, 0.08, 0.4, w, 1400 * p, 'lowpass'); tone(c, 160 * p, 0.1, 'square', 0.12, w, -60); },
      crit: (c, w) => { noise(c, 0.1, 0.5, w, 2200, 'bandpass'); tone(c, 880, 0.12, 'square', 0.1, w); tone(c, 1320, 0.16, 'triangle', 0.1, (w || 0) + 0.05); },
      skill: (c) => { tone(c, 330, 0.35, 'sawtooth', 0.08, 0, 660); noise(c, 0.25, 0.25, 0.05, 1200, 'bandpass'); tone(c, 990, 0.2, 'triangle', 0.1, 0.18); },
      roll: (c) => { noise(c, 0.24, 0.3, 0, 700, 'bandpass'); tone(c, 200, 0.2, 'sine', 0.14, 0, 240); tone(c, 1046, 0.3, 'triangle', 0.05, 0.12); tone(c, 1568, 0.3, 'sine', 0.035, 0.18); },
      block: (c) => { noise(c, 0.07, 0.3, 0, 2400, 'bandpass'); tone(c, 330, 0.1, 'triangle', 0.1); },
      parry: (c) => { tone(c, 1568, 0.18, 'triangle', 0.16); tone(c, 2093, 0.3, 'sine', 0.1, 0.05); noise(c, 0.08, 0.3, 0, 5000, 'highpass'); },
      breakShield: (c) => { noise(c, 0.3, 0.4, 0, 1800, 'bandpass'); [660, 440, 300].forEach((f, i) => tone(c, f, 0.15, 'square', 0.06, i * 0.06)); },
      potion: (c) => { for (let i = 0; i < 4; i++) tone(c, 400 + i * 140 + Math.random() * 60, 0.09, 'sine', 0.14, i * 0.06, 200); tone(c, 1046, 0.3, 'triangle', 0.08, 0.26); },
      hurt: (c, w) => { tone(c, 240, 0.22, 'sawtooth', 0.12, w, -140); noise(c, 0.1, 0.3, w, 700, 'lowpass'); },
      kill: (c, w) => { tone(c, 300, 0.25, 'square', 0.08, w, -220); noise(c, 0.2, 0.2, w, 500, 'lowpass'); },
      slam: (c) => { tone(c, 70, 0.4, 'sine', 0.4, 0, -30); noise(c, 0.4, 0.4, 0, 300, 'lowpass'); },
      warn: (c) => { tone(c, 880, 0.1, 'square', 0.06); tone(c, 880, 0.1, 'square', 0.06, 0.15); },
      // salles
      room: (c) => { noise(c, 0.25, 0.12, 0, 600, 'lowpass'); tone(c, 196, 0.2, 'triangle', 0.08, 0.05); },
      exit: (c) => { [392, 523, 659, 784].forEach((f, i) => tone(c, f, 0.25, 'triangle', 0.1, i * 0.08)); },
      reinforce: (c) => { [220, 196].forEach((f, i) => tone(c, f, 0.3, 'sawtooth', 0.1, i * 0.18)); noise(c, 0.4, 0.12, 0, 400, 'lowpass'); },
      elite: (c) => { [110, 104, 98].forEach((f, i) => tone(c, f, 0.4, 'sawtooth', 0.12, i * 0.22)); noise(c, 0.6, 0.15, 0, 300, 'lowpass'); },
      victory: (c) => { [523, 659, 784, 1046].forEach((f, i) => tone(c, f, 0.3, 'square', 0.08, i * 0.11)); tone(c, 1046, 0.6, 'triangle', 0.1, 0.44); },
      death: (c) => { [392, 349, 311, 262].forEach((f, i) => tone(c, f, 0.45, 'triangle', 0.13, i * 0.25)); },
      // récolte en mini-jeu et zones
      strike: (c) => { const p = r(); tone(c, 1500 * p, 0.12, 'square', 0.1); noise(c, 0.08, 0.4, 0, 2800, 'highpass'); },
      perfect: (c) => { [1047, 1319, 1568].forEach((f, i) => tone(c, f, 0.16, 'triangle', 0.13, i * 0.045)); noise(c, 0.06, 0.3, 0, 5000, 'highpass'); },
      miss: (c) => { tone(c, 140, 0.16, 'sine', 0.3, 0, -60); noise(c, 0.1, 0.25, 0, 500, 'lowpass'); },
      chop: (c) => { const p = r(); tone(c, 220 * p, 0.1, 'triangle', 0.3, 0, -120); noise(c, 0.09, 0.5, 0, 1200 * p, 'bandpass'); },
      pop: (c) => { tone(c, 700 * r(), 0.07, 'sine', 0.25, 0, 500); },
      fall: (c) => { noise(c, 0.5, 0.35, 0, 600, 'lowpass'); [300, 240, 170].forEach((f, i) => tone(c, f, 0.12, 'triangle', 0.12, i * 0.1)); tone(c, 60, 0.5, 'sine', 0.45, 0.35, -20); noise(c, 0.4, 0.5, 0.35, 250, 'lowpass'); },
      snap: (c) => { noise(c, 0.06, 0.6, 0, 3200, 'highpass'); tone(c, 900, 0.06, 'square', 0.1); tone(c, 300, 0.12, 'square', 0.08, 0.04); },
      buzz: (c) => { for (let i = 0; i < 3; i++) tone(c, 210 + Math.random() * 40, 0.35, 'sawtooth', 0.035, i * 0.05, 20); },
      rumble: (c) => { noise(c, 0.9, 0.3, 0, 140, 'lowpass'); tone(c, 48, 0.9, 'sine', 0.3, 0, -10); },
      crash: (c) => { noise(c, 0.35, 0.6, 0, 400, 'lowpass'); tone(c, 70, 0.3, 'sine', 0.4, 0, -40); noise(c, 0.15, 0.3, 0.05, 2500, 'bandpass'); },
      lantern: (c) => { noise(c, 0.25, 0.18, 0, 900, 'bandpass'); [523, 784].forEach((f, i) => tone(c, f, 0.25, 'sine', 0.08, 0.08 + i * 0.07)); },
      squeak: (c) => { tone(c, 1300, 0.08, 'sine', 0.12, 0, 600); tone(c, 1500, 0.08, 'sine', 0.1, 0.1, 500); },
      wrath: (c) => { tone(c, 82, 0.9, 'sawtooth', 0.12, 0, -20); tone(c, 87, 0.9, 'sawtooth', 0.08, 0.05, -25); noise(c, 0.8, 0.2, 0, 300, 'lowpass'); },
      // gardiens : entrée en scène, puis cri (fin de l'entrée, phase 2)
      boss: (c) => { [98, 92, 82, 73].forEach((f, i) => tone(c, f, 0.5, 'sawtooth', 0.12, i * 0.2)); noise(c, 1.1, 0.18, 0, 260, 'lowpass'); tone(c, 49, 1.2, 'sine', 0.3, 0.5, -10); },
      roar: (c) => { tone(c, 110, 1.0, 'sawtooth', 0.14, 0, -55); tone(c, 165, 0.8, 'sawtooth', 0.07, 0.04, -80); noise(c, 0.9, 0.32, 0, 320, 'lowpass'); noise(c, 0.5, 0.12, 0.05, 1400, 'bandpass'); },
      trade: (c) => { [880, 1175, 1480].forEach((f, i) => tone(c, f, 0.14, 'triangle', 0.1, i * 0.06)); noise(c, 0.08, 0.2, 0.05, 6000, 'highpass'); }
    };

    /* ---- musique : séquenceur simple (mélodie + basse + percussions) ---- */
    const N = (n) => 440 * Math.pow(2, (n - 69) / 12); // note MIDI → Hz
    // _ = silence ; chaque thème : tempo, timbres, mélodie (2 × 16 pas), basse (16 pas), motif de percussions
    const _ = null;
    const THEMES = {
      mine: { bpm: 84, lead: 'square', leadVol: 0.05, bass: 'triangle', bassVol: 0.12, hat: 0, kick: 'x...x...x...x.x.',
        mel: [69, _, 72, _, 76, _, 74, 72, 69, _, _, _, 67, _, 69, _, 69, _, 72, _, 77, _, 76, 74, 72, _, 71, _, 69, _, _, _],
        bas: [45, _, _, _, 45, _, _, _, 41, _, _, _, 43, _, _, _] },
      foret: { bpm: 100, lead: 'sine', leadVol: 0.09, bass: 'triangle', bassVol: 0.1, hat: 0.03, kick: 'x.....x...x.....',
        mel: [74, _, 76, 77, 79, _, 77, 76, 74, _, 72, _, 74, _, _, _, 69, _, 72, 74, 76, _, 74, 72, 71, _, 72, 71, 69, _, _, _],
        bas: [50, _, 57, _, 48, _, 55, _, 50, _, 57, _, 45, _, 52, _] },
      champ: { bpm: 124, lead: 'square', leadVol: 0.045, bass: 'square', bassVol: 0.05, hat: 0.04, kick: 'x...x...x...x...',
        mel: [72, _, 76, _, 79, _, 76, _, 81, 79, 76, _, 74, _, 72, _, 74, _, 77, _, 81, _, 79, 77, 76, _, 74, _, 72, _, _, _],
        bas: [48, _, 55, _, 53, _, 55, _, 48, _, 55, _, 50, _, 55, _] }
    };
    // la musique passe par le séquenceur commun (elle remplace l'ambiance du site pendant l'expédition)
    let musicMode = null;
    function startMusic(mode) { if (!THEMES[mode]) return; musicMode = mode; GA.playMusic('mini:' + mode, THEMES[mode]); }
    function stopMusic() { musicMode = null; GA.stopMusic('mini:'); }

    return {
      // gap : délai minimal (s) entre deux déclenchements du même effet
      play(k, gap) {
        const now = performance.now() / 1000;
        if (gap && last[k] && now - last[k] < gap) return;
        last[k] = now;
        const c = audio(); if (c && SFX[k] && !prefs.muted) SFX[k](c, 0);
      },
      startMusic, stopMusic,
      musicMode: () => musicMode,
      prefs,
      set: (key, v) => GA.set(key, v),
      toggle: () => GA.toggle(),
      muted: () => GA.muted()
    };
  })();

  /* ============================== Outils ============================== */
  // Couleurs des éclats selon la ressource
  const CHIPS = { pierre: ['#9aa3ae', '#c4cbd4', '#6b7480', '#e8eef5'], bois: ['#d9b07a', '#a8703f', '#e6c08a', '#83532c'], baies: ['#5a4fd6', '#c0306a', '#7a6ae6', '#4f9e3a'] };
  const resIcon = (r) => (GD.RESOURCES[r] || { icon: '?' }).icon;
  const clone = (a) => (a || []).map((x) => ({ ...x }));
  const runKey = (r) => `${r.mode}:${r.seed}`;
  const fmtTime = (ms) => { const s = Math.ceil(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? `${h} h ${String(m).padStart(2, '0')}` : `${m} min ${String(s % 60).padStart(2, '0')}`; };
  const fmtMs = (ms) => { const s = Math.ceil(ms / 1000), m = Math.floor(s / 60); return m ? `${m} min ${String(s % 60).padStart(2, '0')}` : `${s} s`; };
  const fmtH = (ms) => { const m = Math.ceil(ms / 60000); return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m} min`; };
  // « 🪨 45 · 🦴 2 » à partir de totaux { res, tro }
  const totText = (o) => [...Object.entries((o && o.res) || {}).filter(([, n]) => n > 0).map(([k, n]) => `${resIcon(k)} ${n}`),
    ...Object.entries((o && o.tro) || {}).filter(([, n]) => n > 0).map(([k, n]) => `${(M.TROPHIES[k] || { icon: k }).icon} ${n}`)].join(' · ');
  const cartWord = (skin) => (skin === 'seau' ? { icon: '🪣', name: 'Seau', the: 'le seau', of: 'du seau' } : { icon: '🛒', name: 'Charrette', the: 'la charrette', of: 'de la charrette' });
  const isTouch = () => { try { return 'ontouchstart' in window && window.matchMedia('(pointer: coarse)').matches; } catch (e) { return false; } };
  // réglage « récolte rapide » : pas de mini-jeu de récolte (rendement ×1, coup après coup)
  const hvSkip = () => { try { return localStorage.getItem('miniHvSkip') === '1'; } catch (e) { return false; } };
  function setHvSkip(on) { try { localStorage.setItem('miniHvSkip', on ? '1' : '0'); } catch (e) { /* */ } if (G && G.sim) G.sim.hvSkip = !!on; }
  const ZN = M.ZONES, HVC = M.HV;
  const WEAPON_STYLE = { melee: 'Corps à corps', shot: 'Tir', magic: 'Magie' };
  // ce qui rend chaque zone différente (camp et aide)
  const ZONE_LINES = {
    mine: ['⛏️ Récolte : 3 coups de pioche au bon moment (un coup parfait fait parfois tomber une 💎 gemme)', '🏮 Obscurité : seule ta torche éclaire ; allume les lanternes en passant à côté', '🪨 Éboulements : une ombre annonce la chute des pierres (elles blessent aussi les monstres)', '✨ Filons cachés qui brillent à peine contre les murs ; 🫧 air limité dans les salles profondes', '🛤️ Événement : les wagonnets fous'],
    foret: ['🪓 Récolte : coups de hache en rythme (Q / D ou clic gauche / droit), l’arbre tombe vers ta souris et écrase les monstres', '💧 Les arbres à sève dorée, abattus en rythme, donnent de la sève', '🌳 Colère de la forêt : au 4e arbre abattu dans une salle, des tréants arrivent', '🍃 Buissons où se cacher, 🪤 pièges de chasseur, 🌫️ brouillard', '🧙 Événement : le marchand perdu'],
    champ: ['🫐 Récolte : cueille les baies mûres qui apparaissent (pas les vertes ni les empoisonnées) ; les 🌟 baies dorées soignent', '🌧️ Météo : la pluie charge les buissons mais ralentit ; la sécheresse fait faner les baies', '🍯 Ruches : du miel… et un essaim qui pique tout le monde', '🐰 Lapins voleurs : rattrape-les pour récupérer les baies', '🎪 Événement : le festival des récoltes']
  };
  // cases de la poche sécurisée (les plus précieuses du sac, comme au serveur)
  function safeSlots(bag) {
    const val = (s) => (s.t ? (M.TROPHIES[s.t] && M.TROPHIES[s.t].rare ? 1e4 : 1e3) : s.n);
    return new Set(bag.map((s, i) => i).sort((a, b) => val(bag[b]) - val(bag[a])).slice(0, M.BAG.pocket));
  }

  /* ============================== Données ============================== */
  async function load() {
    try { state = (await api('/api/mini')).mini; render(); } catch (e) { /* hors ligne */ }
  }
  // Actions du camp (départ, améliorations, familiers)
  async function send(path, body) {
    if (busy) return;
    busy = true;
    try {
      const r = await api(path, { body });
      state = r.mini;
      if (r.user && window.PlayerApp) window.PlayerApp.setUser(r.user);
      busy = false; render();
    } catch (e) { busy = false; toast(e.message); render(); }
  }

  /* Actions d'expédition : chaque appel emporte le rapport de la salle (monstres tués, opérations sur le sac,
   * PV). Les appels passent l'un après l'autre ; les opérations faites pendant un appel sont rejouées sur
   * l'inventaire renvoyé par le serveur. */
  let queue = Promise.resolve();
  function call(action, extra, opts) {
    const p = queue.then(() => doCall(action, extra, opts || {}));
    queue = p.catch(() => {});
    return p;
  }
  async function doCall(action, extra, opts) {
    const g = G, s = g && g.sim;
    const body = { action, ...(extra || {}) };
    let ops = [];
    if (s && action !== 'close') {
      ops = s.ops.splice(0);
      body.report = { k: [...s.killed], x: [...s.boom], ops, hp: Math.round(s.hero.hp), tk: Math.round(s.taken || 0), pets: s.pets.map((p) => Math.max(0, Math.round(p.hp))), pa: g.parries || 0, ro: g.rolls || 0 };
      g.parries = 0; g.rolls = 0;
      g.sentKills = s.killed.size + s.boom.size;
    }
    try {
      const r = await api('/api/mini/act', { body });
      if (r.user && window.PlayerApp && ['reward', 'die', 'home', 'close'].includes(action)) window.PlayerApp.setUser(r.user);
      if (G === g && g) applyServer(r.mini, action); else state = r.mini;
      return r;
    } catch (e) {
      if (e.data && e.data.mini) { if (G === g && g) applyServer(e.data.mini, null); else state = e.data.mini; } // rapport pris en compte, action refusée
      else { // pas de réponse : ces opérations (et les compteurs de succès) repartiront au prochain appel
        if (s && ops.length) s.ops.unshift(...ops);
        if (g && body.report) { g.parries = (g.parries || 0) + body.report.pa; g.rolls = (g.rolls || 0) + body.report.ro; }
      }
      if (!opts.silent) toast(e.message);
      throw e;
    }
  }
  // rejoue sur le sac les opérations pas encore envoyées
  function replayOps(bag, cap, ops, room, run) {
    const res = M.MODES[run.mode].res;
    for (const op of ops) {
      if (op[0] === 'h') X.addRes(bag, cap, res, op[2]);
      else if (op[0] === 'p') {
        const mm = /^m(\d+)_(\d+)$/.exec(op[1]);
        if (mm) { const mob = X.mobAt(room, +mm[1]); if (mob && mob.drops[+mm[2]]) X.addTrophy(bag, cap, mob.drops[+mm[2]]); }
        else { const pile = (run.cur.extra || []).find((x) => x.id === op[1]); if (pile) X.addRes(bag, cap, pile.res, op[2]); }
      }
    }
  }
  // Réponse du serveur pendant une expédition
  function applyServer(mini, action) {
    state = mini;
    const run = mini.run;
    if (!run || !G || G.key !== runKey(run)) { render(); return; }
    if (run.state === 'over') { updateLog(); openOver(); return; }
    if (run.room !== G.roomNo) { startRoom(run); updateLog(); return; }
    const s = G.sim, pend = s.ops;
    // PV corrigés par le serveur (soin qu'il n'a pas pu vérifier) : on les reprend une fois
    if (run.cur && run.cur.hpFixN && run.cur.hpFixN !== G.hpFixN) { G.hpFixN = run.cur.hpFixN; s.hero.hp = Math.min(s.hero.hp, run.cur.hpFix); }
    s.bag.splice(0, s.bag.length, ...clone(run.bag));
    replayOps(s.bag, run.bagCap, pend, G.room, run);
    s.bagCap = run.bagCap;
    if (s.cart) {
      s.cart.items = clone(run.cart.items);
      const here = !run.cart.back;
      if (s.cart.here && !here) cartLeaves();
      s.cart.here = here;
    }
    s.potions = Math.max(0, run.potions - pend.filter((o) => o[0] === 'pot').length);
    s.hero.buff = { dmg: run.buff.dmg || 0, crit: run.buff.crit || 0 };
    if (action === 'reward') {
      s.hero.max = run.max; s.hero.hp = Math.min(run.max, run.hp);
      for (const x of run.cur.extra || []) {
        const left = x.n - ((run.cur.picked || {})[x.id] || 0);
        if (left > 0 && !s.drops.some((d) => d.id === x.id)) s.drops.push({ id: x.id, r: x.res, n: left, x: x.x, y: x.y });
      }
      X.openExit(s);
    }
    if (action === 'trade') { // échange : PV, potions, bonus et tas de ressources posés près du marchand
      s.hero.max = run.max; s.hero.hp = Math.min(run.max, run.hp);
      for (const x of run.cur.extra || []) {
        const left = x.n - ((run.cur.picked || {})[x.id] || 0);
        if (left > 0 && !s.drops.some((d) => d.id === x.id)) s.drops.push({ id: x.id, r: x.res, n: left, x: x.x, y: x.y });
      }
    }
    if (run.state === 'reward' && G.panel !== 'reward') openReward();
    updateLog();
    if (G.panel === 'cart') renderCart();
    if (G.panel === 'trade') renderTrade();
  }

  /* ============================== Interface du camp ============================== */
  function render() {
    const root = $('#miniRoot');
    if (!root || !state) return;
    if (state.run) {
      if (!G || G.key !== runKey(state.run)) startGame(state.run);
      else if (G.roomNo !== state.run.room && state.run.state !== 'over') startRoom(state.run);
      root.replaceChildren(header(), runView());
      if (state.run.state === 'over') openOver();
      else Sound.startMusic(state.run.mode);
    } else {
      G = null;
      root.replaceChildren(header(), lobby());
      Sound.stopMusic();
    }
  }

  function header() {
    const bolts = Array.from({ length: state.max }, (_, i) => el('span', { class: 'mini-bolt' + (i < state.energy ? ' on' : '') }, '⚡'));
    const tro = Object.entries(state.trophies || {}).filter(([, n]) => n > 0);
    return el('div', { class: 'panel mini-head' },
      el('div', {}, el('b', {}, 'Énergie '), ...bolts,
        el('span', { class: 'small muted', id: 'miniTimer' }, state.nextIn !== null ? ` · prochaine dans ${fmtTime(state.nextIn)}` : ' · au maximum')),
      el('div', { class: 'mini-res' }, ...GD.RES_IDS.map((k) => el('span', { class: 'chip' }, `${GD.RESOURCES[k].icon} ${state.res[k] || 0} ${GD.RESOURCES[k].name.toLowerCase()}`)),
        ...tro.map(([k, n]) => el('span', { class: 'chip', title: M.TROPHIES[k].name }, `${M.TROPHIES[k].icon} ${n}`))));
  }

  const statText = (k, v) => (k === 'armor' || k === 'crit' ? `${Math.round(v * 100)} %` : k === 'haste' ? `+${Math.round(v * 100)} %` : String(Math.round(v)));
  function upgradeRow(id) {
    const key = id.split('_')[0], U = M.UPGRADES[key], lvl = state.up[id] || 0;
    const cost = GD.miniUpgradeCost(id, lvl), max = lvl >= U.max;
    const ok = !max && cost && GD.miniCanPay(state, cost);
    let cur = '';
    if (U.stat) cur = statText(U.stat, GD.miniStats(state.up)[U.stat]) + (max ? '' : ` → ${statText(U.stat, GD.miniStats({ ...state.up, [id]: lvl + 1 })[U.stat])}`);
    else if (key === 'sac') cur = `${X.bagCap(state.up)} cases${max ? ' + poche sécurisée' : ` → ${X.bagCap({ ...state.up, sac: lvl + 1 })}${lvl + 1 >= U.max ? ' + poche' : ''}`}`;
    else if (key === 'chariot') cur = `${X.cartCap(state.up)} cases${max ? '' : ` → ${X.cartCap({ ...state.up, chariot: lvl + 1 })}`}`;
    const name = U.perRes ? `${U.name} (${GD.RESOURCES[id.split('_')[1]].icon} ${GD.RESOURCES[id.split('_')[1]].name.toLowerCase()})` : U.name;
    return el('div', { class: 'mini-up' },
      el('span', {}, `${U.icon} ${name} `, cur ? el('b', {}, cur + ' ') : '', el('span', { class: 'small muted' }, `niv. ${lvl}/${U.max} — ${U.desc}`)),
      el('button', { disabled: !ok || busy, title: U.trophy ? 'Payé avec les butins des monstres' : U.tool ? 'Payé avec le butin rare de la zone et sa ressource' : '', onclick: () => send('/api/mini/upgrade', { id }) }, max ? 'Max' : GD.miniCostText(cost)));
  }

  /* ============================== Armurerie ============================== */
  // vignette : le héros tenant l'arme (dessinée une fois)
  function weaponThumb(W) {
    const c = el('canvas', { class: 'pet-thumb', width: 96, height: 72 });
    requestAnimationFrame(() => {
      const me = window.PlayerApp && window.PlayerApp.me(), x = c.getContext('2d');
      if (me) A.drawHero(x, 48, 66, { cls: me.cls, look: me.look, gear: window.PlayerApp.myGear(), cos: window.PlayerApp.myCos(), t: 0, scale: 1.25, facing: 0, moving: false, weaponPx: W.px, weaponCol: W.tint });
    });
    return c;
  }
  function armoryPanel() {
    const W0 = state.weapons || { cur: 'epee', armory: ['epee'] }, inRun = !!(state.run && state.run.state !== 'over');
    const cards = Object.entries(M.WEAPONS).map(([id, W]) => {
      const have = W0.armory.includes(id), on = W0.cur === id;
      const stats = [`⚔️ ×${String(W.dmg).replace('.', ',')}`, `⏱️ ${(1 / W.cd).toFixed(1).replace('.', ',')} coup/s`,
        W.style === 'melee' ? `📏 portée ${W.reach}` : `🎯 portée ${W.range}`].join(' · ');
      let btn;
      if (have) btn = el('button', { class: on ? 'selected' : 'primary', disabled: on || busy || inRun, title: inRun ? 'Impossible pendant une expédition' : '', onclick: () => send('/api/mini/weapon', { id }) }, on ? '✓ Équipée' : 'Équiper');
      else if (W.craft) btn = el('button', { disabled: busy || !GD.miniCanPay(state, W.craft), title: 'Fabriquer (ressources et butins du compte)', onclick: () => send('/api/mini/weapon', { id, craft: true }) }, `🔨 ${GD.miniCostText(W.craft)}`);
      else btn = el('button', { disabled: true, title: 'À débloquer' }, `🔒 ${GD.miniUnlockText(W)}`);
      return el('div', { class: 'pet-card' + (on ? ' on' : '') + (have ? '' : ' shop') },
        weaponThumb(W),
        el('div', { class: 'pet-name' }, el('b', {}, `${W.icon} ${W.name}`)),
        el('div', { class: 'small muted' }, WEAPON_STYLE[W.style]),
        el('div', { class: 'small wpn-skill', title: GD.miniSkill(id).desc }, `✨ ${GD.miniSkill(id).icon} ${GD.miniSkill(id).name} (E) : ${GD.miniSkill(id).desc}`),
        el('div', { class: 'small' }, stats),
        el('div', { class: 'small muted' }, W.desc),
        el('div', { class: 'pet-btns' }, btn));
    });
    return el('div', { class: 'panel' }, el('h2', {}, '🗡️ Armurerie'),
      el('p', { class: 'small muted' }, 'En expédition, ton arme ne dépend pas de ta classe : choisis-la ici. L’épée est donnée à tous ; les autres se fabriquent avec tes ressources et les butins des monstres, ou se débloquent en allant assez loin. Chaque arme a sa propre compétence (E).'),
      el('div', { class: 'pet-grid' }, ...cards));
  }

  // Vignette d'une expédition : une salle vue du dessus (dessinée une fois)
  const NODE_SC = [0.8, 0.6, 0.82];
  const thumbs = {};
  function thumbCanvas(mode) {
    const c = el('canvas', { class: 'mini-thumb', width: 480, height: 300 });
    const wpx = GD.miniWeapon((state.weapons || {}).cur).px, key = mode + ':' + wpx;
    requestAnimationFrame(() => {
      if (!thumbs[key]) {
        const room = X.genRoom(mode, 4242, 1, {}), cv = document.createElement('canvas');
        cv.width = 480; cv.height = 300;
        const x = cv.getContext('2d');
        x.scale(0.5, 0.5); x.drawImage(D.drawRoomBg(room), 0, 0);
        D.drawExit(x, room, 0.5);
        const me = window.PlayerApp && window.PlayerApp.me(), MD = M.MODES[mode];
        const L = room.nodes.map((n) => [n.y, () => { x.save(); x.translate(n.x, n.y + 8); x.scale(NODE_SC[n.k], NODE_SC[n.k]); A.drawResNode(x, n.k, 0, 0, 100, 0.5, n.i); x.restore(); }]);
        room.mobs.forEach((m) => L.push([m.y, () => A.drawMob(x, m.type, m.x, m.y, { size: A.mobFit(m.type, m.r * 3.3, m.r * 3.4), t: 0.3 + m.i, facing: m.x > room.entry.x ? Math.PI : 0 })]));
        L.push([room.cart.y, () => A.drawCart(x, room.cart.x, room.cart.y, { skin: MD.cart, fill: 0.6, res: MD.res, t: 0 })]);
        if (me) L.push([room.entry.y, () => A.drawHero(x, room.entry.x, room.entry.y, { cls: me.cls, look: me.look, gear: window.PlayerApp.myGear(), cos: window.PlayerApp.myCos(), t: 0, scale: 1.2, facing: 0, moving: false, weaponPx: wpx })]);
        L.sort((a, b) => a[0] - b[0]).forEach((e) => e[1]());
        thumbs[key] = cv;
      }
      c.getContext('2d').drawImage(thumbs[key], 0, 0);
    });
    return c;
  }

  // Sous-onglets du camp : expéditions, armurerie, familiers, améliorations (retenu par le navigateur)
  const SECTIONS = { exp: { icon: '🗺️', name: 'Zones' }, arm: { icon: '🗡️', name: 'Armurerie' }, pets: { icon: '🐾', name: 'Familiers' }, up: { icon: '⬆️', name: 'Améliorations' } };
  let section = (() => { try { const v = localStorage.getItem('miniSection'); return SECTIONS[v] ? v : 'exp'; } catch (e) { return 'exp'; } })();
  function setSection(k) { section = k; try { localStorage.setItem('miniSection', k); } catch (e) { /* */ } render(); }
  // améliorations payables maintenant (pastille du sous-onglet)
  const affordableUps = () => GD.miniUpgradeIds().filter((id) => { const U = M.UPGRADES[id.split('_')[0]], l = state.up[id] || 0, c = GD.miniUpgradeCost(id, l); return l < U.max && c && GD.miniCanPay(state, c); }).length;
  function sectionNav() {
    const W0 = state.weapons || { cur: 'epee', armory: ['epee'] }, P = state.pets || { list: [], active: [] }, CW = GD.miniWeapon(W0.cur);
    const craft = Object.entries(M.WEAPONS).filter(([id, W]) => !W0.armory.includes(id) && W.craft && GD.miniCanPay(state, W.craft)).length;
    const eggs = (P.eggs || []).filter((e) => e.readyIn <= 0).length, ups = affordableUps();
    const info = {
      exp: [`⚡ ${state.energy} / ${state.max}`, 0],
      arm: [`${CW.icon} ${CW.name}`, craft],
      pets: [`${P.active.length} / ${PT.ACTIVE_MAX} actifs${(P.eggs || []).length ? ` · 🥚 ${P.eggs.length}` : ''}`, eggs],
      up: [ups ? `${ups} possible${ups > 1 ? 's' : ''}` : 'statistiques, sac, récolte', ups]
    };
    return el('nav', { class: 'mini-sections' }, ...Object.entries(SECTIONS).map(([k, S]) => el('button', { class: section === k ? 'active' : '', onclick: () => setSection(k) },
      el('span', { class: 'ms-ic' }, S.icon), el('span', { class: 'ms-txt' }, el('b', {}, S.name), el('span', { class: 'small' }, info[k][0])),
      info[k][1] ? el('span', { class: 'badge' }, String(info[k][1])) : '')));
  }

  // Carte d'une expédition : l'essentiel (image, record, bouton) ; le détail des mécaniques est replié
  function modeCard(k, m) {
    const R = GD.RESOURCES[m.res], rare = M.TROPHIES[m.loot], cw = cartWord(m.cart);
    return el('div', { class: 'panel mini-card' },
      el('div', { class: 'mini-card-pic' }, thumbCanvas(k)),
      el('div', { class: 'mini-card-main' },
        el('h3', {}, `${m.icon} ${m.name}`),
        el('p', { class: 'small' }, m.desc),
        el('div', { class: 'mini-card-tags' },
          el('span', { class: 'chip' }, `🏆 Salle ${state.best[k] || 0}`),
          el('span', { class: 'chip', title: `Rapporte surtout : ${R.name.toLowerCase()}` }, `${R.icon} ${R.name}`),
          el('span', { class: 'chip', title: `${rare.name} : butin rare de la zone (outil de la zone)` }, `${rare.icon} ${(state.trophies || {})[m.loot] || 0}`),
          el('span', { class: 'chip' }, `${cw.icon} ${cw.name}`)),
        el('button', { class: 'primary', disabled: state.energy < 1 || busy, onclick: () => send('/api/mini/start', { mode: k }) }, `${m.verb} (1 ⚡)`),
        el('details', { class: 'mini-more small' }, el('summary', {}, 'Ce qui t’attend'),
          el('p', { class: 'muted' }, `Butins : ${m.trophies.common.map((t) => `${M.TROPHIES[t].icon} ${M.TROPHIES[t].name.toLowerCase()}`).join(', ')}, ${M.TROPHIES[m.trophies.rare].icon} ${M.TROPHIES[m.trophies.rare].name.toLowerCase()} (rare) · sortie : ${m.exit === 'hole' ? 'cavité dans le sol' : 'ouverture sur un côté'}`),
          el('ul', { class: 'mini-zone' }, ...ZONE_LINES[k].map((t2) => el('li', {}, t2))),
          el('ul', { class: 'mini-zone' }, ...mobLines(k).map((t2) => el('li', {}, t2)), el('li', {}, eliteLine()), el('li', {}, guardLine(k))))));
  }

  function lobby() {
    const T = state.trophies || {};
    const body = section === 'arm' ? [armoryPanel()] : section === 'pets' ? [petsPanel()] : section === 'up' ? [upgradesPanel(T)] : expeditions();
    return el('div', {}, sectionNav(), ...body);
  }
  function expeditions() {
    const skip = el('input', { type: 'checkbox', checked: hvSkip(), onchange: (e) => setHvSkip(e.target.checked) });
    return [
      el('div', { class: 'panel row bs-daily' }, el('span', {}, '📅 Défi d’expédition du jour : les mêmes salles pour tout le monde, gratuit, un essai.'),
        el('span', { class: 'spacer' }), el('button', { class: 'small', onclick: () => $('#tabs [data-tab="daily"]').click() }, 'Voir le défi du jour')),
      el('div', { class: 'mini-cards' }, ...Object.entries(M.MODES).map(([k, m]) => modeCard(k, m))),
      el('div', { class: 'panel small' }, el('label', { class: 'fz-skip' }, skip, ' ⚡ Récolte rapide (sans mini-jeu) : un clic maintenu récolte coup après coup, rendement normal (×1), sans bonus — pratique sur téléphone')),
      howTo()];
  }
  function upgradesPanel(T) {
    return el('div', { class: 'panel' }, el('h2', {}, '⬆️ Améliorations'),
      el('h3', { class: 'mini-sub' }, 'Statistiques d’expédition'),
      el('p', { class: 'small muted' }, 'Dans les expéditions, ton héros n’utilise pas ses statistiques de bataille : il a ses propres statistiques d’expédition, améliorées ici avec tes ressources.'),
      ...Object.keys(M.UPGRADES).filter((k) => M.UPGRADES[k].stat && !M.UPGRADES[k].trophy).map((k) => upgradeRow(k)),
      el('h3', { class: 'mini-sub' }, 'Vitesse, sac et seau / charrette (butins des monstres)'),
      el('div', { class: 'mini-res' }, ...Object.entries(M.TROPHIES).map(([k, t]) => el('span', { class: 'chip' + ((T[k] || 0) > 0 ? '' : ' muted'), title: `${t.name} (${t.zone ? M.MODES[t.zone].name : 'élites et gardiens, toutes zones'})` }, `${t.icon} ${T[k] || 0} ${t.name.toLowerCase()}${t.rare ? ' ★' : ''}`))),
      upgradeRow('vitesse'), upgradeRow('endurance'), upgradeRow('cadence'), upgradeRow('sac'), upgradeRow('chariot'),
      el('h3', { class: 'mini-sub' }, 'Par zone : outil et récolte'),
      el('div', { class: 'mini-zone-ups' }, ...Object.entries(M.MODES).map(([k, m]) => el('div', { class: 'mini-ups' },
        el('div', { class: 'mini-ups-title' }, `${m.icon} ${m.name}`), upgradeRow(m.tool), ...['bounty', 'jackpot', 'fortune'].map((u) => upgradeRow(`${u}_${k}`))))),
      el('h3', { class: 'mini-sub' }, 'Équipement et récolte en défense de tour'),
      upgradeRow('potion'), ...GD.RES_IDS.map((k) => upgradeRow('harvest_' + k)));
  }
  function howTo() {
    return el('details', { class: 'panel small mini-howto' }, el('summary', {}, el('b', {}, '❓ Comment ça marche (commandes, salles, sac, mort)')),
        el('ul', {},
          el('li', {}, `Une expédition coûte 1 ⚡ (1 énergie toutes les ${M.ENERGY_HOURS} h, ${M.ENERGY_MAX} au plus). Tu diriges ton héros en temps réel, vu du dessus, avec ses statistiques d’expédition (et jusqu’à ${PT.ACTIVE_MAX} familiers).`),
          el('li', {}, `Commandes : ZQSD ou flèches pour bouger (Maj pour sprinter) · clic gauche (maintenu) pour attaquer vers la souris ; un clic sur un point de récolte lance son mini-jeu · clic droit (maintenu) pour le bouclier · E : compétence · A : potion · Maj : sprint · Espace : roulade (un bond, puis ${M.ROLL.invuln} s d’invulnérabilité, ${M.ROLL.cost} d’endurance) · F : seau / charrette (ou le marchand) · Échap : pause. Sur téléphone : joystick et boutons.`),
          el('li', {}, `Récolte : chaque zone a son mini-jeu (les monstres, eux, continuent d’avancer : choisis le bon moment) — caverne : coups de pioche au bon moment ; forêt : coups de hache en rythme ; clairière : cueillette des baies mûres. Rendement de ×${String(HVC.MIN).replace('.', ',')} (tout raté) à ×${String(HVC.MAX).replace('.', ',')} (tout parfait), +${Math.round(HVC.TOOL * 100)} % par niveau de l’outil de la zone (pioche, hache, panier, payés avec le butin rare de la zone). Un coup reçu interrompt la récolte ; bouton ✖ Arrêter (ou Espace, avec une roulade) pour lâcher tout ; un monstre tout près : le clic attaque au lieu de lancer la récolte.`),
          el('li', {}, `Environ une salle sur ${Math.round(1 / M.ROOMS.event.chance)} est un événement : les wagonnets fous (caverne), le marchand perdu (forêt), le festival des récoltes (clairière).`),
          el('li', {}, `Bouclier : il encaisse les coups avec ses points. Levé juste avant un coup (${Math.round(M.SHIELD.parryWindow * 1000)} ms), c’est une parade parfaite : aucun dégât et le coup est renvoyé (les projectiles repartent vers les monstres).`),
          el('li', {}, `Chaque salle contient des points de récolte et des monstres. La sortie apparaît au bout de ${M.ROOMS.normal.exit} s (une cavité dans la caverne, une ouverture sur un côté ailleurs) ; ${M.REINFORCE.after} s après ton entrée (un peu plus en profondeur), des renforts arrivent toutes les ${M.REINFORCE.every} s, sauf dans les salles d’élite et de gardien. Salles riches (beaucoup de récolte, sortie à ${M.ROOMS.riche.exit} s), salles de repos (fontaine de soin), élite toutes les ${M.ELITE_EVERY} salles et gardien de zone toutes les ${M.BOSS_EVERY} : la sortie ne s’ouvre qu’une fois vaincus, avec une récompense au choix (${Math.round(PT.EGG_CHANCE * 100)} % de chances d’un œuf de familier).`),
          el('li', {}, `Sac : ${M.BAG.base} cases (+${M.BAG.per} par niveau) ; une case = ${M.HARVEST.slot} ressources ou 1 butin de monstre. Vide-le dans le seau (caverne) ou la charrette (forêt, clairière) : ${M.CART.base} cases (+${M.CART.per} par niveau), il ou elle t’attend à un endroit différent de chaque salle (et te rejoint d’une salle à l’autre avec son contenu). « Renvoyer » met son contenu à l’abri à la base (retour ${M.CART.away} salles plus tard) ; « Rentrer » termine l’expédition avec tout, une fois les monstres de départ de la salle éliminés.`),
          el('li', {}, `Si ton héros tombe, tout ce qui n’a pas été renvoyé est perdu (butins compris), sauf ${Math.round(M.DEATH_KEEP * 100)} % des ressources du sac — et la poche sécurisée (sac au niveau max : ses ${M.BAG.pocket} cases les plus précieuses sont gardées).`),
          el('li', {}, 'Les ressources améliorent les statistiques d’expédition et ta récolte en défense de tour ; les butins des monstres agrandissent le sac et le seau / la charrette.')));
  }

  /* ============================== Familiers ============================== */
  const petSize = (kind) => (PT.KINDS[kind] && PT.KINDS[kind].size) || (GD.MOBS[kind] ? GD.MOBS[kind].size : 13);
  const rarityOf = (r) => GD.RARITIES[r || 0];
  // vignette d'un familier (dessinée une fois)
  function petThumb(kind, stage, w = 96, h = 72) {
    const c = el('canvas', { class: 'pet-thumb', width: w, height: h });
    requestAnimationFrame(() => { const x = c.getContext('2d'); A.drawPet(x, GD.petSprite(kind), w / 2, h - 10, { size: petSize(kind) * 1.4, maxH: h - 22, t: 0.3, facing: 0, stage, moving: false }); });
    return c;
  }
  // Œuf (couleur selon la zone) ; il tremble quand il est prêt à éclore
  const EGG_COL = { mine: ['#d8d2c4', '#8a8f96'], foret: ['#e8f0d8', '#5aa04a'], champ: ['#efe6f5', '#7a4fd6'], mystere: ['#ffd86b', '#2fd6e0'] };
  function eggCanvas(e) {
    const c = el('canvas', { class: 'pet-thumb', width: 96, height: 72, 'data-egg': e.id });
    const [base, spot] = EGG_COL[e.mode] || EGG_COL.mine;
    let t = Math.random() * 5;
    (function loop() {
      if (!c.isConnected && t > 6) return;
      t += 1 / 60;
      const x = c.getContext('2d'); x.clearRect(0, 0, 96, 72);
      const ready = c.dataset.ready === '1';
      x.save(); x.translate(48, 62);
      A.shadow(x, 0, 2, 18, 5);
      x.rotate(ready ? Math.sin(t * 14) * 0.12 * (Math.sin(t * 2) > 0.3 ? 1 : 0.2) : Math.sin(t * 1.5) * 0.03);
      x.beginPath(); x.ellipse(0, -24, 17, 23, 0, 0, Math.PI * 2); x.fillStyle = base; x.fill(); x.lineWidth = 2.5; x.strokeStyle = '#120c0a'; x.stroke();
      x.fillStyle = spot; for (const [sx, sy, r] of [[-7, -32, 4], [6, -20, 5], [-4, -12, 3], [8, -36, 3]]) { x.beginPath(); x.arc(sx, sy, r, 0, Math.PI * 2); x.fill(); }
      x.fillStyle = 'rgba(255,255,255,.5)'; x.beginPath(); x.ellipse(-7, -34, 3, 6, -0.4, 0, Math.PI * 2); x.fill();
      if (ready) { x.strokeStyle = '#120c0a'; x.lineWidth = 2; x.beginPath(); x.moveTo(-12, -26); x.lineTo(-5, -21); x.lineTo(1, -27); x.lineTo(7, -21); x.lineTo(13, -26); x.stroke(); }
      x.restore();
      if (ready) { x.save(); x.translate(48, 38); x.globalAlpha = 0.35 + 0.2 * Math.sin(t * 4); A.glow(x, '#ffd23a', 30); x.restore(); }
      requestAnimationFrame(loop);
    })();
    return c;
  }
  async function hatchEgg(id) {
    if (busy) return;
    busy = true;
    try {
      const r = await api('/api/pets/hatch', { body: { id } });
      state = r.mini;
      if (r.user && window.PlayerApp) window.PlayerApp.setUser(r.user);
      busy = false; render(); showHatch(r.hatch);
    } catch (e) { busy = false; toast(e.message); render(); }
  }
  function petsPanel() {
    const P = state.pets || { list: [], active: [] }, me = window.PlayerApp && window.PlayerApp.me();
    const inRun = !!(state.run && state.run.state !== 'over'), fioles = (state.trophies || {}).fiole || 0;
    const toggle = (id) => {
      const on = P.active.includes(id);
      const ids = on ? P.active.filter((x) => x !== id) : [...P.active, id].slice(-PT.ACTIVE_MAX);
      send('/api/pets/active', { ids });
    };
    const mine = P.list.map((p) => {
      const R = rarityOf(p.rarity), K = PT.KINDS[p.kind], on = P.active.includes(p.id), main = P.main === p.id;
      const hpPct = Math.max(0, Math.min(100, (100 * p.hp) / p.max));
      return el('div', { class: 'pet-card' + (on ? ' on' : ''), style: `border-color:${R.color};--rc:${R.color}`, 'data-rk': K && K.kennel ? null : GD.rarMark(p.rarity) },
        petThumb(p.kind, p.stage),
        el('div', { class: 'pet-name' }, el('b', {}, GD.petName(p.kind)), K && K.kennel ? '' : el('span', { class: 'small', style: `color:${R.color}` }, ` ${UI.rarText(p.rarity, R.name)}`)),
        el('div', { class: 'small muted' }, `Niv. ${p.level}${p.level < PT.MAX_LEVEL ? ` · ${p.xp}/${p.xpNext} XP` : ' (max)'}${p.stage ? ` · ${['', '✨ évolué', '👑 évolution finale'][p.stage]}` : ''}`),
        el('div', { class: 'bar pet-hp' }, el('span', { style: `width:${hpPct}%;background:${p.ko ? '#8a8494' : hpPct > 40 ? '#5cb84a' : '#e2504c'}` })),
        el('div', { class: 'small' }, p.ko ? `💤 Au repos : ${p.hp}/${p.max} PV · prêt dans ${fmtH(p.readyIn)}` : `❤️ ${p.hp}/${p.max} PV`),
        el('ul', { class: 'pet-fx small' }, ...GD.petFxText(p.kind, p.rarity).map((t) => el('li', {}, t))),
        el('div', { class: 'pet-btns' },
          el('button', { class: on ? 'primary' : '', disabled: busy || inRun || (p.ko && !on), title: inRun ? 'Impossible pendant une expédition' : '', onclick: () => toggle(p.id) }, on ? '✓ Actif' : 'Activer'),
          p.hp < p.max || p.ko ? el('button', { disabled: busy || inRun || !(fioles > 0), title: fioles > 0 ? 'Utilise une potion de familier : PV au maximum, fin du repos' : 'Pas de potion de familier (butin rare des élites et des gardiens)', onclick: () => send('/api/pets/heal', { id: p.id }) }, `🧴 Soigner (${fioles})`) : '',
          el('button', { class: main ? 'selected' : '', disabled: busy || p.level < PT.MAIN_LEVEL, title: `Familier principal : t’accompagne à côté de ton héros en défense de tour (niveau ${PT.MAIN_LEVEL} minimum, purement esthétique)`, onclick: () => send('/api/pets/main', { id: main ? null : p.id }) }, main ? '⭐ Principal' : '☆ Principal')));
    });
    const kennel = Object.entries(PT.KINDS).filter(([, K]) => K.kennel).map(([kind, K]) => {
      const owned = P.list.some((p) => p.kind === kind), gold = me ? me.gold || 0 : 0;
      return el('div', { class: 'pet-card shop' + (owned ? ' owned' : '') },
        petThumb(kind, 0),
        el('div', { class: 'pet-name' }, el('b', {}, `${K.icon} ${K.name}`)),
        el('div', { class: 'small muted' }, `❤️ ${GD.petMaxHp(kind, 0)} PV`),
        el('ul', { class: 'pet-fx small' }, ...GD.petFxText(kind, 0).map((t) => el('li', {}, t))),
        el('button', { class: owned ? '' : 'primary', disabled: owned || busy || gold < PT.KENNEL_PRICE,
          onclick: async () => { if (await ask(`Adopter ${K.name} pour ${PT.KENNEL_PRICE} Grêlons ?`, { title: '🐾 Chenil', ok: 'Adopter' })) send('/api/pets/buy', { kind }); } },
        owned ? '✓ Adopté' : `🌨️ ${PT.KENNEL_PRICE} Grêlons`));
    });
    return el('div', { class: 'panel' }, el('h2', {}, '🐾 Familiers'),
      el('p', { class: 'small muted' }, `Jusqu’à ${PT.ACTIVE_MAX} familiers t’accompagnent en expédition : ils te suivent et se battent seuls (l’écureuil et le mulot récoltent les points proches, l’ours porte des cases de sac en plus). Les monstres ont ${Math.round(PT.HIT_CHANCE * 100)} % de chances de les viser. Leurs PV ne remontent qu’avec le temps (${Math.round(PT.REGEN_PER_HOUR * 100)} % par heure) ; un familier K.-O. se repose jusqu’à ${Math.round(PT.REST_PCT * 100)} % de ses PV. Une 🧴 potion de familier (butin rare : ${Math.round(M.DROPS.petPotion.elite * 100)} % des élites, ${Math.round(M.DROPS.petPotion.boss * 100)} % des gardiens) le soigne entièrement, même K.-O. Ils gagnent de l’XP à chaque expédition et évoluent (en apparence) aux niveaux ${PT.EVOLVE.join(' et ')}.`),
      (P.eggs || []).length ? el('h3', { class: 'mini-sub' }, '🥚 Œufs en incubation') : '',
      (P.eggs || []).length ? el('div', { class: 'pet-grid' }, ...P.eggs.map((e) => {
        const M2 = M.MODES[e.mode], dec = M2 ? M2.decors[e.tier] || M2.decors[0] : null, ready = e.readyIn <= 0, cv = eggCanvas(e);
        cv.dataset.ready = ready ? '1' : '0';
        return el('div', { class: 'pet-card egg' + (e.mystery ? ' mystery' : '') },
          cv,
          el('div', { class: 'pet-name' }, el('b', {}, e.mystery ? '✨ Œuf mystère' : 'Œuf mystérieux')),
          e.mystery ? el('div', { class: 'small muted' }, '🏅 Récompense de succès · un familier de n’importe quelle zone, avec des probabilités de rareté démultipliées')
            : el('div', { class: 'small muted' }, `${M2.icon} ${M2.name} — ${dec.name}`),
          el('div', { class: 'small', 'data-egg-timer': e.id }, ready ? 'Prêt à éclore !' : `Éclosion dans ${fmtMs(e.readyIn)}`),
          el('button', { class: 'primary', 'data-egg-btn': e.id, disabled: !ready || busy, onclick: () => hatchEgg(e.id) }, '🐣 Faire éclore'));
      })) : '',
      el('h3', { class: 'mini-sub' }, `Mes familiers (${P.active.length}/${PT.ACTIVE_MAX} actifs)`),
      P.list.length ? el('div', { class: 'pet-grid' }, ...mine) : el('p', { class: 'small' }, 'Aucun familier pour l’instant : adopte-en un au chenil, ou trouve un œuf !'),
      el('h3', { class: 'mini-sub' }, '🏠 Chenil'),
      el('div', { class: 'pet-grid' }, ...kennel),
      el('p', { class: 'small muted' }, `🥚 Œufs : une élite ou un gardien vaincu a ${Math.round(PT.EGG_CHANCE * 100)} % de chances de proposer un « Œuf mystérieux ». Il éclot ${PT.INCUBATION_MIN} minutes plus tard (gardé même si tu tombes) et contient un monstre de la zone, avec une rareté (commune = puissance du chenil, puis de plus en plus fort). En double, il devient une meilleure rareté de ton familier, ou des ressources de la zone (${PT.DUP_RES.join(' / ')} selon la rareté).`));
  }

  // Éclosion d'un œuf : fenêtre avec le familier obtenu
  function showHatch(h) {
    const R = rarityOf(h.rarity);
    const c = el('canvas', { width: 220, height: 150, class: 'pet-hatch' });
    let t = 0;
    (function loop() {
      if (!c.isConnected && t > 0.1) return;
      t += 1 / 60;
      const x = c.getContext('2d'); x.clearRect(0, 0, 220, 150);
      x.save(); x.translate(110, 90); A.glow(x, R.color, 50 + Math.sin(t * 3) * 6); x.restore();
      A.drawPet(x, GD.petSprite(h.kind), 110, 128, { size: petSize(h.kind) * 2, maxH: 100, t, facing: 0, moving: false });
      requestAnimationFrame(loop);
    })();
    Sound.play('jackpot');
    const txt = h.result === 'new' ? `${GD.petName(h.kind)} rejoint tes familiers !`
      : h.result === 'upgrade' ? `Ton ${GD.petName(h.kind)} devient ${R.name} !`
        : `Tu as déjà ce familier : il est converti en ${h.amount} ${GD.RESOURCES[h.res].icon} ${GD.RESOURCES[h.res].name.toLowerCase()}.`;
    ask(el('div', { style: 'text-align:center' }, c, el('div', { style: `color:${R.color};font-weight:700` }, `${GD.petName(h.kind)} · ${UI.rarText(h.rarity, R.name)}`), el('div', {}, txt)),
      { title: h.mystery ? '✨ L’œuf mystère éclot !' : '🥚 L’œuf éclot !', ok: 'Super !', noCancel: true });
  }

  /* ============================== Expédition ============================== */
  function startGame(run) {
    const k = Math.min(2, Math.max(1, Math.round((window.devicePixelRatio || 1) * 2) / 2));
    const cv = el('canvas', { class: 'mini-canvas', width: AW * k, height: AH * k });
    const touch = isTouch();
    G = { key: runKey(run), mode: run.mode, cv, ctx: cv.getContext('2d'), k, overlay: el('div', { class: 'mini-overlay hidden' }), t: 0, roomT: 0,
      keys: {}, touch: {}, joy: { x: 0, y: 0 }, mouse: { x: AW / 2, y: AH / 2, in: false }, lastDir: 0, hover: null,
      fx: [], parts: [], floats: [], trail: [], banner: null, shake: 0, flash: 0, fade: 1, panel: null, busy: false,
      lastSync: 0, sentKills: 0, prevBest: (state.best || {})[run.mode] || 0, touchMode: touch, sim: null, hvq: [] };
    G.wrap = el('div', { class: 'mini-game' + (touch ? ' touch' : '') }, cv, G.overlay, touchControls());
    bindCanvas(cv);
    startRoom(run);
    try { if (run.state === 'room' && !localStorage.getItem('miniTutoRt')) { localStorage.setItem('miniTutoRt', '1'); openHelp(true); } } catch (e) { /* */ }
  }

  function startRoom(run) {
    const room = X.genRoom(run.mode, run.seed, run.room, run.gen);
    const wasAway = !!(G.sim && G.sim.cart && !G.sim.cart.here);
    const sim = X.createSim({
      room, weapon: run.weapon, tool: run.tool || 0, hvSkip: hvSkip(), hp: run.hp, max: run.max, dmg: run.dmg, crit: run.crit, armor: run.armor, shield: run.shield, speed: run.speed, haste: run.haste, stamina: run.stamina,
      buff: { dmg: run.buff.dmg || 0, crit: run.buff.crit || 0 }, pets: clone(run.pets), potions: run.potions,
      bag: clone(run.bag), bagCap: run.bagCap,
      cart: { items: clone(run.cart.items), cap: run.cartCap, here: !run.cart.back, skin: run.cart.skin },
      killed: run.cur.killed, boom: run.cur.boom, harv: run.cur.harv, picked: run.cur.picked, extra: run.cur.extra, rewardDone: run.cur.reward === 'done'
    });
    // salle reprise (page rechargée) : la sortie tient compte du temps déjà passé
    if (room.boss < 0) { sim.exitAt = Math.max(0, room.exitDelay - (run.roomAge || 0) / 1000); if (sim.exitAt <= 0) X.openExit(sim); }
    sim.events.length = 0;
    // PV corrigés par le serveur : compteur propre à chaque salle (sinon la 1re correction d'une salle était ignorée)
    G.hpFixN = (run.cur && run.cur.hpFixN) || 0;
    Object.assign(G, { room, sim, roomNo: run.room, bg: D.drawRoomBg(room, G.k), amb: makeAmbient(run.mode, room.decor), vig: makeVignette(run.mode, room.decor), roomT: 0, fade: 1, fadeOut: 0, exitCalled: false, deadAt: 0, dieCalled: false,
      fx: [], parts: [], floats: [], trail: [], leaving: null, bossBn: null, bossTip: null, sentKills: sim.killed.size + sim.boom.size, lastSync: G.t, retryAt: 0, hvq: [], hvFx: null,
      fog: room.fog ? Array.from({ length: 9 }, () => ({ x: Math.random() * AW, y: Math.random() * AH, r: 90 + Math.random() * 90, v: 6 + Math.random() * 10, a: 0.16 + Math.random() * 0.12 })) : null,
      rain: room.weather === 'pluie' ? Array.from({ length: 90 }, () => ({ x: Math.random() * AW, y: Math.random() * AH, v: 520 + Math.random() * 200 })) : null });
    const RT = GD.miniRoomInfo(run.mode, room.type), dec = M.MODES[run.mode].decors[room.decor];
    banner(`Salle ${run.room}`, `${RT.icon} ${RT.name} · ${dec.name} — ${dec.subs[room.sub]}`, room.type === 'gardien' ? 1.7 : 2.6, roomNote(room));
    if (wasAway && sim.cart.here) floatTxt(sim.cart.x, sim.cart.y - 50, `${cartWord(run.cart.skin).icon} De retour !`, '#b8ffb0', 17, 2);
    if (G.decorEl) G.decorEl.textContent = decorText(run, room);
    Sound.play(room.type === 'gardien' ? 'boss' : room.type === 'elite' ? 'elite' : 'room');
    closePanel(true);
    if (run.state === 'reward') openReward();
    else if (run.state === 'over') openOver();
  }
  const decorText = (run, room) => { const dec = M.MODES[run.mode].decors[room.decor]; return `· ${dec.name} — ${dec.subs[room.sub]}`; };
  // particularités de la salle (bandeau d'entrée)
  function roomNote(room) {
    if (room.event) return M.EVENTS[room.mode].desc;
    const L = [];
    if (room.weather === 'pluie') L.push('🌧️ Il pleut : buissons bien chargés, tout le monde avance moins vite');
    if (room.weather === 'secheresse') L.push('☀️ Sécheresse : les baies fanent, ne traîne pas');
    if (room.fog) L.push('🌫️ Brouillard : les monstres te repèrent de moins loin');
    if (room.air) L.push(`🫧 Air raréfié : ${room.air} s avant de suffoquer`);
    if ((room.hives || []).length) L.push('🍯 Une ruche…');
    const elite = room.type === 'elite' ? room.mobs.find((m) => m.elite && m.emod) : null;
    if (elite) L.push(`${EM[elite.emod].icon} Élite ${EM[elite.emod].name} : ${EM[elite.emod].desc}`);
    return L.join(' · ');
  }

  function runView() {
    const r = state.run, mode = M.MODES[r.mode];
    G.decorEl = el('span', { class: 'small muted' }, decorText(r, G.room));
    G.logEl = el('ul', { class: 'mini-log small' });
    updateLog();
    return el('div', { class: 'panel mini-run' },
      el('div', { class: 'mini-runbar' },
        el('b', {}, `${mode.icon} ${mode.name}`), G.decorEl,
        r.daily ? el('span', { class: 'chip gold', title: `Défi du jour (un seul essai, score = salle atteinte) : ${GD.dailyMod(r.mod).desc}` }, `📅 Défi · ${GD.dailyMod(r.mod).icon} ${GD.dailyMod(r.mod).name}`)
          : el('span', { class: 'small muted' }, `🏆 record : salle ${G.prevBest}`),
        el('span', { class: 'spacer' }),
        el('button', { onclick: () => { if (G.panel === 'help') closePanel(); else if (!G.panel) openHelp(false); } }, '⏸️ Pause · commandes'),
        el('button', { title: 'Plein écran', onclick: fullscreen }, '⛶')),
      G.wrap, G.logEl);
  }
  function updateLog() {
    if (!G || !G.logEl || !state.run) return;
    G.logEl.replaceChildren(...state.run.log.slice().reverse().map((l, i) => el('li', { style: i ? 'opacity:.7' : 'font-weight:700' }, l)));
  }
  function fullscreen() {
    const w = G && G.wrap;
    if (!w) return;
    if (document.fullscreenElement) document.exitFullscreen();
    else if (w.requestFullscreen) w.requestFullscreen().catch(() => toast('Plein écran indisponible'));
  }

  /* ============================== Panneaux (seau, récompense, pause, fin) ============================== */
  function showOverlay(node) { G.overlay.replaceChildren(node); G.overlay.classList.remove('hidden'); }
  function closePanel(force) {
    if (!G || (G.panel === 'over' && !force)) return;
    G.panel = null;
    G.overlay.classList.add('hidden'); G.overlay.replaceChildren();
    if (G.sim) G.sim.timeScale = 1;
    releaseKeys();
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  }
  function toggleCart() {
    if (!G || !G.sim) return;
    if (G.panel === 'cart' || G.panel === 'trade') return closePanel();
    if (G.panel || G.sim.hv) return;
    if (X.nearMerchant(G.sim) && !X.nearCart(G.sim)) return openTrade();
    const s = G.sim, run = state.run, cw = cartWord(run.cart.skin), h = s.hero;
    if (!s.cart || !s.cart.here) return floatTxt(h.x, h.y - 70, `${cw.icon} ${cw.name} parti${run.cart.skin === 'seau' ? '' : 'e'} · retour salle ${run.cart.back}`, '#ffd0a0', 15);
    if (!X.nearCart(s)) return floatTxt(h.x, h.y - 70, `Approche-toi ${cw.of}`, '#ffffff', 15);
    G.panel = 'cart'; releaseKeys(); renderCart(); Sound.play('cart');
  }
  function renderCart() {
    if (!G || G.panel !== 'cart') return;
    const s = G.sim, run = state.run, cw = cartWord(run.cart.skin), safe = run.pocket ? safeSlots(s.bag) : new Set();
    const slot = (it, i, onClick, isSafe) => el('button', {
      class: 'mini-slot' + (it && it.t ? ' tro' + (M.TROPHIES[it.t] && M.TROPHIES[it.t].rare ? ' rare' : '') : '') + (isSafe ? ' safe' : ''),
      disabled: !onClick || G.busy, title: it ? (it.t ? M.TROPHIES[it.t].name : `${it.n} ${GD.RESOURCES[it.r].name.toLowerCase()}`) : 'Case vide',
      onclick: onClick ? () => onClick(i) : null
    }, it ? (it.t ? M.TROPHIES[it.t].icon : resIcon(it.r)) : '', it && !it.t ? el('span', { class: 'n' }, String(it.n)) : '');
    const bag = Array.from({ length: s.bagCap }, (_, i) => slot(s.bag[i], i, s.bag[i] ? depositSlot : null, safe.has(i)));
    const cart = Array.from({ length: run.cartCap }, (_, i) => slot(s.cart.items[i], i, null, false));
    showOverlay(el('div', { class: 'mini-panel' },
      el('h3', {}, `${cw.icon} ${cw.name}`),
      el('p', { class: 'small muted' }, `Le temps est ralenti. Clique une case du sac pour la déposer dans ${cw.the}. « Renvoyer » : le contenu ${cw.of} part à l’abri à la base, retour ${M.CART.away} salles plus tard. Sinon, ${cw.the} t’attend dans la salle suivante avec son contenu.`),
      el('div', { class: 'mini-cols' },
        el('div', {}, el('b', {}, `🎒 Sac ${s.bag.length} / ${s.bagCap}`), run.pocket ? el('span', { class: 'small muted' }, ' · cases dorées : poche sécurisée') : '',
          el('div', { class: 'mini-slots' }, ...bag), el('div', { class: 'small muted' }, totText(X.totals(s.bag)) || 'Vide')),
        el('div', {}, el('b', {}, `${cw.icon} ${cw.name} ${s.cart.items.length} / ${run.cartCap}`),
          el('div', { class: 'mini-slots' }, ...cart), el('div', { class: 'small muted' }, totText(X.totals(s.cart.items)) || 'Vide'))),
      el('div', { class: 'mini-panel-btns' },
        el('button', { class: 'primary', disabled: G.busy || !s.bag.length, onclick: () => depositSlot('all') }, '⬇️ Tout déposer'),
        el('button', { disabled: G.busy || !s.cart.items.length, title: `Le contenu est à l’abri ; retour ${M.CART.away} salles plus tard`, onclick: sendCart }, '🚚 Renvoyer'),
        el('button', { disabled: G.busy || X.startMobsLeft(s) > 0, title: X.startMobsLeft(s) ? `Élimine d’abord les monstres de la salle (encore ${X.startMobsLeft(s)})` : 'Termine l’expédition : le sac et son contenu sont mis à l’abri', onclick: goHome }, X.startMobsLeft(s) ? `🏠 Rentrer (${X.startMobsLeft(s)} 👹)` : '🏠 Rentrer'),
        el('span', { class: 'spacer' }),
        el('button', { onclick: () => closePanel() }, 'Fermer (F)'))));
  }
  /* --- marchand perdu (forêt) : 3 échanges, payés avec le contenu du sac --- */
  function openTrade() { G.panel = 'trade'; releaseKeys(); renderTrade(); Sound.play('trade'); }
  function canTrade(O) {
    const s = G.sim, MD = M.MODES[state.run.mode], g = O.give, tro = (ok) => s.bag.filter((x) => x.t && ok(x.t)).length;
    return (!g.common || tro((t) => MD.trophies.common.includes(t)) >= g.common) && (!g.rare || tro((t) => t === MD.trophies.rare) >= g.rare)
      && (!g.res || X.totals(s.bag).res[MD.res] >= g.res);
  }
  function tradeText(O) {
    const MD = M.MODES[state.run.mode], g = O.give, w = O.get, run = state.run;
    const give = [g.common ? `${g.common} butins de la forêt (${MD.trophies.common.map((t) => M.TROPHIES[t].icon).join(' / ')})` : '', g.rare ? `${g.rare} ${M.TROPHIES[MD.trophies.rare].icon} ${M.TROPHIES[MD.trophies.rare].name.toLowerCase()}` : '', g.res ? `${g.res} ${resIcon(MD.res)}` : ''].filter(Boolean).join(' + ');
    const get = w.res ? `${w.res + (w.per || 0) * run.room} ${resIcon(MD.res)} (tas à ramasser)` : w.potion ? '+1 🧪 potion de soin' : w.trophy ? `1 ${M.TROPHIES[w.trophy].icon} ${M.TROPHIES[w.trophy].name.toLowerCase()}` : w.heal ? `soigne ${Math.round(w.heal * 100)} % de tes PV` : `+${Math.round(w.dmg * 100)} % de dégâts (expédition)`;
    return { give, get };
  }
  function renderTrade() {
    if (!G || G.panel !== 'trade') return;
    const run = state.run, Mc = G.room.merchant, done = (run.cur && run.cur.trades) || [];
    showOverlay(el('div', { class: 'mini-panel' },
      el('h3', {}, '🧙 Le marchand perdu'),
      el('p', { class: 'small muted' }, '« Je me suis égaré… Faisons affaire ! » Chaque échange ne se fait qu’une fois ; on paie avec ce qu’il y a dans le sac. Le temps est ralenti.'),
      el('div', { class: 'mini-rewards' }, ...(Mc ? Mc.offers : []).map((id) => {
        const O = M.MERCHANT.find((o) => o.id === id), T2 = tradeText(O), used = done.includes(id);
        return el('button', { class: 'mini-reward', disabled: used || G.busy || !canTrade(O), onclick: () => doTrade(id) },
          el('b', {}, `${O.icon} ${O.name}`), el('span', { class: 'small' }, `Donne : ${T2.give}`), el('span', { class: 'small' }, `Reçois : ${T2.get}`), used ? el('span', { class: 'small muted' }, '✓ fait') : '');
      })),
      el('div', { class: 'mini-panel-btns' }, el('span', { class: 'spacer' }), el('button', { onclick: () => closePanel() }, 'Fermer (F)'))));
  }
  async function doTrade(id) {
    if (!G || G.busy) return;
    const g = G;
    g.busy = true; renderTrade();
    try { await call('trade', { id }); Sound.play('trade'); } catch (e) { /* message affiché */ }
    g.busy = false; if (G === g) renderTrade();
  }
  async function depositSlot(i) {
    if (!G || G.busy) return;
    const g = G;
    g.busy = true; renderCart();
    try { await call('deposit', { slot: i }); Sound.play('cart'); } catch (e) { /* message affiché */ }
    g.busy = false; if (G === g) renderCart();
  }
  async function sendCart() {
    if (!G || G.busy) return;
    const g = G;
    g.busy = true; renderCart();
    try { await call('send'); if (G === g && G.panel === 'cart') closePanel(); } catch (e) { /* message affiché */ }
    g.busy = false; if (G === g) renderCart();
  }
  async function goHome() {
    if (!G || G.busy) return;
    const g = G, cw = cartWord(state.run.cart.skin);
    if (!(await ask(`Rentrer à la base avec ${cw.the} ? L’expédition se termine : le contenu du sac et ${cw.of} est mis à l’abri.`, { title: '🏠 Rentrer', ok: 'Rentrer' }))) return;
    g.busy = true;
    try { await call('home'); } catch (e) { /* message affiché */ }
    g.busy = false;
  }
  // le seau / la charrette repart à la base (animation)
  function cartLeaves() {
    const C = G.sim.cart, run = state.run, cw = cartWord(run.cart.skin);
    G.leaving = { x: C.x, y: C.y, t: 0, a: Math.atan2(C.y > AH / 2 ? 1 : -1, 0.4) };
    banner(`${cw.icon} ${cw.name} renvoyé${run.cart.skin === 'seau' ? '' : 'e'} à la base`, `Contenu à l’abri · retour salle ${run.cart.back}`, 2);
    Sound.play('cart');
  }

  function openReward() {
    const r = state.run, B = G.room.mobs[0];
    G.panel = 'reward'; releaseKeys();
    Sound.play('victory');
    showOverlay(el('div', { class: 'mini-panel' },
      el('h3', {}, B && B.boss ? `👑 Gardien vaincu : ${B.name} !` : `⚔️ Élite vaincue : ${B ? B.name : ''} !`),
      el('p', { class: 'small' }, 'Choisis une récompense (la sortie s’ouvre ensuite) :'),
      el('div', { class: 'mini-rewards' }, ...(r.rewards || []).map((k) => {
        const RW = M.ELITE_REWARDS[k];
        return el('button', { class: 'mini-reward' + (k === 'egg' ? ' egg' : ''), onclick: (e) => pickReward(k, e.currentTarget) }, el('b', {}, `${RW.icon} ${RW.name}`), el('span', { class: 'small' }, k === 'grelons' ? `+${GD.miniGrelons(r.room)} Grêlons tout de suite (gardés même en cas de mort)` : RW.desc));
      }))));
  }
  async function pickReward(k, btn) {
    if (!G || G.busy) return;
    const g = G;
    g.busy = true; if (btn) btn.disabled = true;
    try {
      await call('reward', { id: k });
      if (G === g) {
        closePanel();
        if (k === 'egg') { Sound.play('jackpot'); toast(`🥚 Œuf trouvé ! Il éclora dans ${PT.INCUBATION_MIN} min (voir les familiers).`); }
        else Sound.play('gain');
      }
    } catch (e) { if (btn) btn.disabled = false; }
    g.busy = false;
  }

  function openHelp(first) {
    if (!G || !state.run) return;
    G.panel = 'help'; releaseKeys();
    const cw = cartWord(state.run.cart.skin), MD = M.MODES[state.run.mode];
    const li = (k, t) => el('li', {}, el('b', {}, k), ' : ', t);
    showOverlay(el('div', { class: 'mini-panel mini-help' },
      el('h3', {}, first ? '🎮 Bienvenue dans l’expédition !' : '⏸️ Pause'),
      el('ul', { class: 'small' },
        li('ZQSD / flèches', 'se déplacer'),
        li('Maj (maintenue)', `sprint (vitesse ×${String(M.SPRINT.mult).replace('.', ',')}) tant qu’il reste de l’endurance`),
        li('Clic gauche (maintenu)', 'attaquer vers la souris — vise un point de récolte pour récolter'),
        li('Clic droit (maintenu)', 'bouclier ; levé juste avant un coup, c’est une parade parfaite : les dégâts sont renvoyés'),
        li('E', (() => { const SK = GD.miniSkill(state.run.weapon); return `${SK.icon} ${SK.name} : ${SK.desc}`; })()),
        li('A', `potion de soin (${Math.round(M.POTION_HEAL * 100)} % des PV)`),
        li('Espace', `roulade : un bond rapide, puis ${M.ROLL.invuln} s d’invulnérabilité (coûte ${M.ROLL.cost} d’endurance, qui ne remonte pas pendant ce temps)`),
        li('F', `ouvrir ${cw.the} quand tu es à côté (le temps ralentit)${MD.res === 'bois' ? ' — ou parler au marchand perdu' : ''}`),
        li('Récolte', ({ mine: 'clique sur un rocher : 3 coups de pioche, clique (ou Q / D) quand le curseur passe dans le vert — au centre doré : coup parfait', foret: 'clique sur un arbre : frappe en rythme, Q (ou clic gauche) sur ◀ et D (ou clic droit) sur ▶ ; l’arbre tombe vers ta souris', champ: 'clique sur un buisson : cueille vite les baies mûres (violettes) et les dorées, pas les vertes ni les empoisonnées (noires)' })[state.run.mode] + ' · les monstres continuent d’avancer · ✖ Arrêter ou Espace : tout lâcher · monstre tout près : le clic attaque'),
        li('Échap', 'pause'),
        G.touchMode ? li('Téléphone', `joystick pour bouger, touche la scène ou ⚔️ pour attaquer, 🔰 bouclier, ✨ compétence, 🧪 potion, ${cw.icon} ${cw.the}`) : ''),
      el('ul', { class: 'small muted' },
        el('li', {}, `La sortie apparaît au bout de ${M.ROOMS.normal.exit} s : ${MD.exit === 'hole' ? 'une cavité dans le sol' : 'une ouverture sur un côté'}. ${M.REINFORCE.after} s après ton entrée (un peu plus en profondeur), des renforts arrivent, sauf dans les salles d’élite et de gardien.`),
        el('li', {}, `Sac : 1 case = ${M.HARVEST.slot} ressources ou 1 butin de monstre. Vide-le dans ${cw.the}, posé${cw.the === 'le seau' ? '' : 'e'} à un endroit au hasard dans chaque salle.`),
        el('li', {}, `« Renvoyer » met le contenu ${cw.of} à l’abri (retour ${M.CART.away} salles plus tard) ; « Rentrer » termine l’expédition, une fois les monstres de la salle éliminés.`),
        el('li', {}, `Si ton héros tombe : tout ce qui n’a pas été renvoyé est perdu, sauf ${Math.round(M.DEATH_KEEP * 100)} % des ressources du sac.`),
        ...ZONE_LINES[state.run.mode].map((t2) => el('li', {}, t2))),
      helpMobs(),
      el('label', { class: 'small fz-skip' }, el('input', { type: 'checkbox', checked: hvSkip(), onchange: (e) => setHvSkip(e.target.checked) }), ' ⚡ Récolte rapide (sans mini-jeu, rendement ×1)'),
      el('div', { class: 'mini-panel-btns' }, el('span', { class: 'spacer' }), el('button', { class: 'primary', onclick: () => closePanel() }, first ? 'C’est parti !' : 'Reprendre'))));
  }

  // aide : les monstres de la zone et ce qu'ils font (toute attaque dangereuse est annoncée au sol)
  function helpMobs() {
    const MD = M.MODES[state.run.mode], seen = new Set(), rows = [];
    for (const pool of MD.mobs) for (const ty of pool) {
      const E = M.MOB_BEHAVIOR[ty];
      if (!E || seen.has(ty)) continue;
      seen.add(ty);
      rows.push(el('li', {}, el('b', {}, GD.MOBS[ty].name), ` — ${behLabel(ty)} : ${BH[E.b].desc}`));
    }
    for (const b of MD.bosses) rows.push(el('li', {}, el('b', {}, '👑 ' + GD.MOBS[b.type].name), ' — ' + guardText(b.type)));
    return el('details', { class: 'small mini-more' }, el('summary', {}, '👹 Les monstres de la zone (toute attaque dangereuse est annoncée au sol : sors de la zone rouge)'),
      el('ul', { class: 'mini-zone' }, ...rows, el('li', {}, eliteLine())));
  }

  function openOver() {
    const r = state.run, o = r && r.over;
    if (!G || !o || G.panel === 'over') return;
    G.panel = 'over'; releaseKeys();
    Sound.stopMusic();
    if (!o.dead) Sound.play('victory');
    const part = (title, tot) => { const t = totText(tot); return t ? el('div', { class: 'small' }, el('b', {}, title), ' ', t) : ''; };
    showOverlay(el('div', { class: 'mini-panel' },
      el('h3', {}, o.dead ? '💀 Ton héros est tombé' : '🏁 De retour à la base !'),
      el('div', { class: 'small' }, `Salle ${o.room} · ${o.kills} monstre${o.kills > 1 ? 's' : ''} vaincu${o.kills > 1 ? 's' : ''} · +${o.xp} XP${o.grelons ? ` · +${o.grelons} 🌨️` : ''}${o.levels ? ` · +${o.levels} niveau${o.levels > 1 ? 'x' : ''} !` : ''}`),
      r.daily ? el('div', { class: 'small', style: 'color:var(--gold)' }, `📅 Défi du jour : salle ${o.room} enregistrée au classement du jour.`)
        : o.room > G.prevBest ? el('div', { class: 'small', style: 'color:var(--gold)' }, `🏆 Nouveau record de profondeur : salle ${o.room} !`) : '',
      part('Mis à l’abri :', o.banked) || el('div', { class: 'small muted' }, 'Rien n’a été mis à l’abri.'),
      part('Perdu :', o.lost),
      ...(o.petUps || []).map((u) => el('div', { class: 'small', style: 'color:var(--gold)' }, `🐾 ${u.name} passe niveau ${u.level}${u.evolved ? ' et évolue !' : ' !'}`)),
      el('div', { class: 'mini-panel-btns' }, el('span', { class: 'spacer' }),
        r.daily ? el('button', { onclick: async () => { await closeRun(); $('#tabs [data-tab="daily"]').click(); } }, '📅 Classement du jour') : '',
        el('button', { class: 'primary', onclick: closeRun }, 'Retour au camp'))));
  }
  async function closeRun() {
    try {
      const r = await api('/api/mini/act', { body: { action: 'close' } });
      state = r.mini;
      if (r.user && window.PlayerApp) window.PlayerApp.setUser(r.user);
    } catch (e) { toast(e.message); return load(); }
    G = null; render();
  }

  /* ============================== Commandes ============================== */
  const KEYMAP = { z: 'up', w: 'up', arrowup: 'up', s: 'down', arrowdown: 'down', q: 'left', arrowleft: 'left', d: 'right', arrowright: 'right' };
  function releaseKeys() { if (!G) return; G.keys = {}; G.touch = {}; }
  function playing() {
    const v = $('[data-view="mini"]');
    return !!(G && G.cv.isConnected && v && !v.classList.contains('hidden') && state && state.run && state.run.state !== 'over');
  }
  window.addEventListener('keydown', (e) => {
    if (!playing() || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target && /^(input|textarea|select)$/i.test(e.target.tagName)) return;
    if (document.querySelector('.game-dialog-overlay')) return;
    const k = e.key.toLowerCase();
    if (k === 'escape' || k === 'p') { e.preventDefault(); if (G.panel === 'cart' || G.panel === 'help' || G.panel === 'trade') closePanel(); else if (!G.panel) openHelp(false); return; }
    // récolte en cours : les touches deviennent les gestes du mini-jeu
    const hv = G.sim && G.sim.hv;
    if (hv && !G.panel && !e.repeat) {
      if (hv.mode === 'foret' && (k === 'q' || k === 'arrowleft')) { G.hvq.push('L'); e.preventDefault(); return; }
      if (hv.mode === 'foret' && (k === 'd' || k === 'arrowright')) { G.hvq.push('R'); e.preventDefault(); return; }
      if (hv.mode === 'mine' && ['q', 'd', 'arrowleft', 'arrowright', 'e', 'enter'].includes(k)) { G.hvq.push('strike'); e.preventDefault(); return; }
      if (hv.mode === 'champ' && /^[1-8]$/.test(k)) { G.hvq.push({ k: 'pick', slot: Number(k) - 1 }); e.preventDefault(); return; }
    }
    if (k === 'f') { e.preventDefault(); if (!e.repeat) toggleCart(); return; }
    if (k === ' ') { e.preventDefault(); if (!e.repeat && !G.panel) G.keys.roll = true; return; }
    if (G.panel) return;
    if (k === 'shift') { G.keys.sprint = true; return; }
    if (KEYMAP[k]) { G.keys[KEYMAP[k]] = true; e.preventDefault(); return; }
    if (e.repeat) return;
    if (k === 'e') { G.keys.skill = true; G.keys.skillHold = true; } // maintenu : tir chargé de l'arc long
    else if (k === 'a') G.keys.potion = true;
  });
  window.addEventListener('keyup', (e) => { const k = e.key.toLowerCase(); if (!G) return; if (k === 'shift') G.keys.sprint = false; if (k === 'e') G.keys.skillHold = false; if (KEYMAP[k]) G.keys[KEYMAP[k]] = false; });
  window.addEventListener('blur', releaseKeys);

  function setMouse(e) {
    const b = G.cv.getBoundingClientRect();
    G.mouse.x = ((e.clientX - b.left) / b.width) * AW; G.mouse.y = ((e.clientY - b.top) / b.height) * AH; G.mouse.in = true;
  }
  function overCart() {
    const C = G.sim && G.sim.cart;
    return !!(C && C.here && C.x !== undefined && Math.abs(G.mouse.x - C.x) < 34 && G.mouse.y > C.y - 46 && G.mouse.y < C.y + 12);
  }
  function bindCanvas(cv) {
    cv.addEventListener('contextmenu', (e) => e.preventDefault());
    const buttons = (e) => { if (e.pointerType === 'mouse' && G && !G.panel) { G.keys.attack = !!(e.buttons & 1); G.keys.shield = !!(e.buttons & 2); } };
    cv.addEventListener('pointerdown', (e) => {
      if (!G) return;
      setMouse(e); e.preventDefault();
      if (G.panel) return;
      if (G.sim && G.sim.hv && inStop(G.mouse.x, G.mouse.y)) { G.hvq.push('stop'); return; } // bouton « ✖ Arrêter » (sans attaquer)
      if (G.sim && G.sim.hv) { hvPointer(e); try { cv.setPointerCapture(e.pointerId); } catch (err) { /* */ } if (e.pointerType === 'mouse') buttons(e); return; }
      if ((e.pointerType !== 'mouse' || e.button === 0) && overCart() && X.nearCart(G.sim)) { toggleCart(); return; }
      try { cv.setPointerCapture(e.pointerId); } catch (err) { /* */ }
      if (e.pointerType === 'mouse') buttons(e);
      else { G.touchPtr = e.pointerId; G.keys.attack = true; } // toucher la scène : attaquer / récolter vers ce point
    });
    cv.addEventListener('pointermove', (e) => { if (!G) return; setMouse(e); buttons(e); });
    const up = (e) => { if (!G) return; buttons(e); if (e.pointerType !== 'mouse' && e.pointerId === G.touchPtr) { G.keys.attack = false; G.touchPtr = null; } };
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    cv.addEventListener('pointerleave', (e) => { if (G && e.pointerType === 'mouse' && !e.buttons) G.mouse.in = false; });
  }
  // geste du mini-jeu de récolte au clic / toucher : coup de pioche, coup de hache (gauche / droite), baie cueillie
  function hvPointer(e) {
    const hv = G.sim.hv;
    if (hv.mode === 'mine') G.hvq.push('strike');
    else if (hv.mode === 'foret') G.hvq.push(e.pointerType === 'mouse' ? (e.button === 2 ? 'R' : 'L') : G.mouse.x < AW / 2 ? 'L' : 'R');
    else { const slot = champSlotAt(G.mouse.x, G.mouse.y); if (slot >= 0) G.hvq.push({ k: 'pick', slot }); }
  }
  // Contrôles tactiles : joystick + boutons (sous la scène)
  function touchControls() {
    const knob = el('div', { class: 'mini-knob' }), joy = el('div', { class: 'mini-joy' }, knob);
    let jid = null;
    const setJ = (e) => {
      const b = joy.getBoundingClientRect(), R = b.width / 2;
      let dx = e.clientX - (b.left + R), dy = e.clientY - (b.top + R);
      const d = Math.hypot(dx, dy);
      if (d > R) { dx *= R / d; dy *= R / d; }
      G.joy.x = dx / R; G.joy.y = dy / R; knob.style.transform = `translate(${dx}px, ${dy}px)`;
    };
    joy.addEventListener('pointerdown', (e) => { if (!G) return; e.preventDefault(); jid = e.pointerId; try { joy.setPointerCapture(jid); } catch (err) { /* */ } setJ(e); });
    joy.addEventListener('pointermove', (e) => { if (G && e.pointerId === jid) setJ(e); });
    const endJ = (e) => { if (e.pointerId !== jid || !G) return; jid = null; G.joy.x = G.joy.y = 0; knob.style.transform = ''; };
    joy.addEventListener('pointerup', endJ); joy.addEventListener('pointercancel', endJ);
    const hold = (label, key, title) => {
      const b = el('button', { class: 'mini-tbtn', title }, label);
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        if (G && !G.panel) { G.touch[key] = true; if (key === 'attack' && G.sim && G.sim.hv && G.sim.hv.mode === 'mine') G.hvq.push('strike'); }
        try { b.setPointerCapture(e.pointerId); } catch (err) { /* */ }
      });
      const off = () => { if (G) G.touch[key] = false; };
      b.addEventListener('pointerup', off); b.addEventListener('pointercancel', off);
      return b;
    };
    const tap = (label, fn, title) => { const b = el('button', { class: 'mini-tbtn', title }, label); b.addEventListener('pointerdown', (e) => { e.preventDefault(); if (G) fn(); }); return b; };
    // compétence : un appui la lance ; maintenu, il bande l'arc long (tir chargé)
    const skillBtn = () => {
      const b = el('button', { class: 'mini-tbtn', title: 'Compétence (maintenir : tir chargé)' }, '✨');
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); if (G && !G.panel) { G.keys.skill = true; G.touch.skillHold = true; } try { b.setPointerCapture(e.pointerId); } catch (err) { /* */ } });
      const off = () => { if (G) G.touch.skillHold = false; };
      b.addEventListener('pointerup', off); b.addEventListener('pointercancel', off);
      return b;
    };
    return el('div', { class: 'mini-touch' }, joy,
      el('div', { class: 'mini-tbtns' },
        hold('⚔️', 'attack', 'Attaquer / récolter (cible la plus proche)'), hold('🔰', 'shield', 'Bouclier (maintenir)'), hold('🏃', 'sprint', 'Sprint (maintenir)'),
        skillBtn(), tap('🧪', () => { if (!G.panel) G.keys.potion = true; }, 'Potion'),
        tap('🤸', () => { if (!G.panel) G.keys.roll = true; }, 'Roulade'), tap('🛒', toggleCart, 'Seau / charrette'), tap('⏸️', () => { if (G.panel === 'help') closePanel(); else if (!G.panel) openHelp(false); }, 'Pause')));
  }
  // cible survolée par la souris : un monstre ou un point de récolte (on vise ses pieds)
  function hoverTarget() {
    if (!G.mouse.in) return null;
    const s = G.sim, mx = G.mouse.x, my = G.mouse.y;
    let best = null, bd = 1e9;
    for (const m of s.mobs) {
      if (!X.hittable(m)) continue; // sous terre, en plein bond ou en téléportation : on ne peut pas le viser
      const hh = m.r * 3.3;
      if (Math.abs(mx - m.x) < m.r * 1.7 + 4 && my > m.y - hh && my < m.y + m.r * 0.7) { const d = Math.hypot(mx - m.x, my - (m.y - hh / 2)); if (d < bd) { bd = d; best = { x: m.x, y: m.y, m }; } }
    }
    if (best) return best;
    for (const n of s.nodes) {
      if (n.left <= 0) continue;
      const hh = nodeH(n);
      if (Math.abs(mx - n.x) < n.r * 1.3 && my > n.y - hh && my < n.y + n.r * 0.7) return { x: n.x, y: n.y, n };
    }
    return null;
  }
  // taille d'un monstre à l'écran : sprite tenu dans (3,3 × rayon) de haut et (3,4 × rayon) de large
  const MOB_BOX = (m) => (m.boss ? [4.2, 4.6] : [3.3, 3.4]); // cadre du dessin (× rayon) : les gardiens sont bien plus grands
  const mobSize = (m) => A.mobFit(m.type, m.r * MOB_BOX(m)[0], m.r * MOB_BOX(m)[1]);
  const NODE_TOP = [36, 92, 40];
  const nodeH = (n) => NODE_TOP[n.k] * 1.3 * NODE_SC[n.k] * (0.6 + (0.4 * n.left) / Math.max(1, n.amt)) + 10;
  // visée automatique (bouton ⚔️ du téléphone) : monstre proche, sinon point de récolte à portée
  function autoAim() {
    const s = G.sim, h = s.hero;
    let best = null, bd = 1e9;
    for (const m of s.mobs) if (X.hittable(m)) { const d = Math.hypot(m.x - h.x, m.y - h.y); if (d < bd && d < 420) { bd = d; best = m; } }
    if (best && (bd < 190 || s.style !== 'melee')) return { x: best.x, y: best.y };
    for (const n of s.nodes) if (n.left > 0 && Math.hypot(n.x - h.x, n.y - h.y) < M.HERO.harvestReach + n.r) return { x: n.x, y: n.y };
    if (best) return { x: best.x, y: best.y };
    return { x: h.x + Math.cos(G.lastDir) * 90, y: h.y + Math.sin(G.lastDir) * 90 };
  }
  function input() {
    const K = G.keys, T = G.touch;
    const mx = (K.right ? 1 : 0) - (K.left ? 1 : 0) + G.joy.x, my = (K.down ? 1 : 0) - (K.up ? 1 : 0) + G.joy.y;
    if (Math.hypot(mx, my) > 0.2) G.lastDir = Math.atan2(my, mx);
    G.hover = hoverTarget();
    const o = { mx, my, attack: !!(K.attack || T.attack), shield: !!(K.shield || T.shield), sprint: !!(K.sprint || T.sprint), roll: !!K.roll, skill: !!K.skill, skillHold: !!(K.skillHold || T.skillHold), potion: !!K.potion, hv: G.hvq.splice(0) };
    if (G.sim.hv) { if (G.mouse.in) { o.ax = G.mouse.x; o.ay = G.mouse.y; } } // récolte : la souris oriente la chute de l'arbre
    else if (T.attack || (G.touchMode && (K.skill || T.skillHold || T.shield) && !K.attack)) { const p = autoAim(); o.ax = p.x; o.ay = p.y; }
    else if (G.mouse.in) { o.ax = G.hover ? G.hover.x : G.mouse.x; o.ay = G.hover ? G.hover.y : G.mouse.y; }
    return o;
  }

  /* ============================== Boucle de jeu ============================== */
  let lastT = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, Math.max(0, (now - lastT) / 1000));
    lastT = now;
    if (!G || !G.sim || !G.cv.isConnected) return;
    const view = $('[data-view="mini"]');
    if (!view || view.classList.contains('hidden')) { if (Sound.musicMode()) Sound.stopMusic(); releaseKeys(); return; }
    if (state && state.run && state.run.state !== 'over' && !Sound.musicMode()) Sound.startMusic(state.run.mode);
    update(dt);
    draw(now / 1000, dt);
  }
  requestAnimationFrame(frame);

  function update(dt) {
    const s = G.sim, run = state.run;
    G.t += dt; G.roomT += dt;
    const frozen = !run || run.state === 'over' || G.panel === 'reward' || G.panel === 'help' || G.panel === 'over' || G.fadeOut > 0;
    if (!frozen && !s.dead && !s.exitReached) {
      s.timeScale = G.panel === 'cart' || G.panel === 'trade' ? 0.2 : 1;
      X.stepSim(s, dt, G.panel ? {} : input());
      G.keys.skill = false; G.keys.potion = false; G.keys.roll = false;
      // traînée de silhouettes pendant le bond d'une roulade
      const hh = s.hero;
      if (hh.rollT > 0) { G.trail.push({ x: hh.x, y: hh.y, face: hh.face, rot: (1 - hh.rollT / M.ROLL.dash) * TAU * (hh.rollDx >= 0 ? 1 : -1), a: 0.42 }); if (G.trail.length > 6) G.trail.shift(); }
      else if (hh.dash) { G.trail.push({ x: hh.x, y: hh.y, face: hh.face, rot: 0, a: 0.5 }); if (G.trail.length > 6) G.trail.shift(); } // ruée de la lance
    }
    for (const n of s.nodes) if (n.shake > 0) n.shake = Math.max(0, n.shake - dt);
    for (const g of G.trail) g.a -= dt * 2.4;
    G.trail = G.trail.filter((g) => g.a > 0);
    for (const p of s.pets) { // mouvement et orientation des familiers (pour le dessin)
      const dx = p.x - (p._px === undefined ? p.x : p._px), dy = p.y - (p._py === undefined ? p.y : p._py);
      p._mv = Math.hypot(dx, dy) > 0.15; if (dx > 0.15) p._face = 0; else if (dx < -0.15) p._face = Math.PI;
      p._px = p.x; p._py = p.y;
    }
    onEvents(s.events.splice(0));
    G.shake = Math.max(0, G.shake - dt * 30); G.flash = Math.max(0, G.flash - dt * 2);
    if (G.fade > 0 && !G.fadeOut) G.fade = Math.max(0, G.fade - dt * 3);
    if (G.fadeOut > 0) G.fadeOut = Math.min(1, G.fadeOut + dt * 3);
    if (!run || run.state === 'over') return;
    // élite / gardien vaincu : le serveur propose les récompenses
    if (s.needReward && G.t >= G.retryAt) { s.needReward = false; call('sync', null, { silent: true }).catch(() => { s.needReward = true; G.retryAt = G.t + 3; }); }
    // mort : petite pause, puis fin de l'expédition
    if (s.dead && !G.deadAt) G.deadAt = G.t;
    if (G.deadAt && !G.dieCalled && G.t - G.deadAt > 1.5 && G.t >= G.retryAt) {
      G.dieCalled = true;
      call('die', null, { silent: true }).catch(() => { G.dieCalled = false; G.retryAt = G.t + 3; });
    }
    // sortie atteinte : salle suivante
    if (s.exitReached && !G.exitCalled) {
      G.exitCalled = true; G.fadeOut = 0.01; Sound.play('room');
      const g = G;
      call('exit').catch(() => { if (G !== g) return; G.exitCalled = false; G.fadeOut = 0; G.fade = 1; s.exitReached = false; stepBack(s); });
    }
    // synchronisation régulière (le serveur garde la progression si la page se ferme)
    if (!frozen && G.t - G.lastSync > 8 && (s.ops.length || s.killed.size + s.boom.size !== G.sentKills)) { G.lastSync = G.t; call('sync', null, { silent: true }).catch(() => {}); }
  }
  // sortie refusée : le héros recule d'un pas
  function stepBack(s) {
    const h = s.hero, e = s.room.exit;
    if (e.kind === 'hole') { const a = Math.atan2(h.y - e.y, h.x - e.x) || 0; h.x = e.x + Math.cos(a) * (e.r + 30); h.y = e.y + Math.sin(a) * (e.r + 30); }
    else { h.x = Math.min(AW - M.ARENA.WALL - 30, Math.max(M.ARENA.WALL + 30, h.x)); h.y = Math.min(AH - M.ARENA.WALL - 30, Math.max(M.ARENA.WALL + 30, h.y)); }
  }

  /* ============================== Effets ============================== */
  function floatTxt(x, y, s, col, size, life) { G.floats.push({ x, y, s, c: col, size: size || 16, t: 0, life: life || 1.1 }); if (G.floats.length > 60) G.floats.shift(); }
  function banner(text, sub, life, sub2) { G.banner = { text, sub, sub2, t: 0, life: life || 2 }; }
  function chips(x, y, res, n, gold) {
    const cols = gold ? ['#ffd23a', '#fff1a8', ...CHIPS[res]] : CHIPS[res] || CHIPS.pierre;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU, v = 50 + Math.random() * 110;
      G.parts.push({ x, y, z: 6, vx: Math.cos(a) * v, vy: Math.sin(a) * v * 0.6, vz: 160 + Math.random() * 160, life: 0.6 + Math.random() * 0.5, t: 0, c: cols[i % cols.length], s: 3 + Math.random() * 3, round: res === 'baies' && i % 2 === 0 });
    }
  }
  const EL_PUFF = { frost: '#e8f6ff', poison: '#9be35a', lava: '#ff8a3a', fire: '#ffb04a', earth: '#a8865a', hit: '#d8c8a8' };
  const elPuff = (x, y, el, n) => puff(x, y, EL_PUFF[el] || EL_PUFF.hit, n);
  function puff(x, y, col, n) {
    for (let i = 0; i < n; i++) { const a = Math.random() * TAU, v = 30 + Math.random() * 90; G.parts.push({ x, y, z: 8, vx: Math.cos(a) * v, vy: Math.sin(a) * v * 0.6, vz: 60 + Math.random() * 120, life: 0.4 + Math.random() * 0.4, t: 0, c: col, s: 3 + Math.random() * 4, round: true, soft: true }); }
  }
  const IMPACT = { arrow: '#e8e0d0', bolt: '#c8ccd4', fire: '#ffb02e', fireball: '#ff7a1a', poison: '#7fd13b', frost: '#bfe8ff', ice: '#bfe8ff', orb: '#c9a8ff', holy: '#fff3a0', note: '#ffd34d', charm: '#ff7ad9', flask: '#7fd13b', rock: '#a8a29a' };
  function onEvents(evs) {
    const s = G.sim, h = s.hero;
    for (const e of evs) {
      switch (e.k) {
        case 'dmg': // 🔰 absorbé par le bouclier d'un soutien, 🛡️ arrêté par le bouclier de face d'un blindé
          floatTxt(e.x + (Math.random() - 0.5) * 14, e.y, (e.parry ? '↩ ' : e.shield ? '🔰 ' : e.blocked ? '🛡️ ' : '') + e.n + (e.crit ? ' !' : ''), e.parry ? '#ffd23a' : e.shield ? '#9fd8ff' : e.blocked ? '#c8d4e0' : e.crit ? '#ffe066' : e.pet ? '#c8f0a8' : '#ffffff', e.crit ? 24 : e.pet || e.blocked ? 14 : 18, 0.9);
          Sound.play(e.shield || e.blocked ? 'block' : e.crit ? 'crit' : 'hit', 0.05); break;
        case 'kill': puff(e.x, e.y - 8, '#efe6d6', e.boss ? 26 : 12); Sound.play('kill', 0.06); if (e.boss) G.shake = 10; break;
        case 'hurt': floatTxt(e.x, e.y - 62, ({ air: '🫧 ', sting: '🐝 ', poison: '☠️ ', fire: '🔥 ', lava: '🌋 ', rock: '🪨 ', trap: '🪤 ', cart: '🛤️ ' }[e.env] || '') + '-' + e.n, '#ff6a5a', e.env === 'air' ? 15 : 20); G.shake = Math.max(G.shake, e.env === 'air' ? 1 : 6); G.flash = e.env === 'air' ? 0.12 : 0.35; Sound.play('hurt', e.env === 'air' ? 0.9 : 0.08); break;
        case 'hvStart': G.hvMsg = null; Sound.play('cart', 0.2); break;
        case 'hvNear': if (!(G.nearAt > G.t - 1.2)) { G.nearAt = G.t; floatTxt(s.hero.x, s.hero.y - 46, '⚠️ Monstre trop près : tu attaques', '#ffd23a', 15, 1); } break;
        case 'hvHit': {
          const q = e.q, word = e.wrong ? 'Mauvais côté !' : e.late ? 'Trop tard…' : q >= 1 ? 'PARFAIT !' : q > 0 ? 'Bien !' : 'Raté…';
          floatTxt(e.x + (e.side === 'R' ? 18 : e.side === 'L' ? -18 : 0), e.y - (e.mode === 'mine' ? 52 : 74), word, q >= 1 ? '#ffd23a' : q > 0 ? '#b8ffb0' : '#ff9a8a', q >= 1 ? 20 : 16, 0.7);
          chips(e.x, e.y - (e.mode === 'mine' ? 14 : 24), e.mode === 'mine' ? 'pierre' : 'bois', q >= 1 ? 8 : q > 0 ? 5 : 1);
          Sound.play(q > 0 ? (e.mode === 'mine' ? 'strike' : 'chop') : 'miss', 0.03); if (q >= 1) Sound.play('perfect', 0.05);
          G.shake = Math.max(G.shake, q >= 1 ? 4 : q > 0 ? 2 : 0); G.hvFlash = { q, t: 0 };
          break;
        }
        case 'hvFumble': floatTxt(e.x, e.y - 74, 'Trop tôt !', '#ffd0a0', 14, 0.6); Sound.play('miss', 0.1); break;
        case 'hvPick': if (e.kind === 'ripe') Sound.play('pop', 0.02); else if (e.kind === 'green') { Sound.play('miss', 0.1); G.hvMsg = { s: 'Pas mûre !', c: '#b8ffb0', t: 0 }; } else if (e.kind === 'poison') G.hvMsg = { s: 'Empoisonnée !', c: '#ff9a8a', t: 0 }; if (e.combo >= 3 && e.kind === 'ripe') G.hvMsg = { s: `Combo ×${e.combo} !`, c: '#ffe066', t: 0 }; break;
        case 'hvEnd': if (e.interrupted) floatTxt(e.x, e.y - 74, e.hurt ? 'Récolte interrompue !' : 'Récolte abandonnée', '#ffd0a0', 15, 1); break;
        case 'zoneLoot': floatTxt(e.x, e.y - 30, `${M.TROPHIES[e.t].icon} ${e.t === 'gemme' ? 'Une gemme !' : 'De la sève dorée !'}`, '#e0b8ff', 18, 1.4); Sound.play('jackpot'); break;
        case 'treeFall': G.fx.push({ k: 'fall', x: e.x, y: e.y, a: e.a, len: e.len, t: 0, life: 1, soft: e.soft }); Sound.play('fall'); G.shake = Math.max(G.shake, e.soft ? 3 : 8); if (e.hits) floatTxt(e.x + Math.cos(e.a) * e.len * 0.6, e.y + Math.sin(e.a) * e.len * 0.6 - 40, `Timber ! ×${e.hits}`, '#ffd23a', 21, 1.3); break;
        case 'wrath': banner('🌳 La forêt se met en colère !', e.n > 1 ? 'Des tréants surgissent…' : 'Encore un tréant…', 1.6); Sound.play('wrath', 1); G.shake = Math.max(G.shake, 6); break;
        case 'rumble': Sound.play('rumble', 0.5); G.shake = Math.max(G.shake, 2); break;
        case 'rock': G.fx.push({ k: 'rockfx', x: e.x, y: e.y, r: e.r, t: 0, life: 0.5 }); puff(e.x, e.y, '#a8a29a', 14); chips(e.x, e.y, 'pierre', 6); G.shake = Math.max(G.shake, 7); Sound.play('crash', 0.05); break;
        case 'lantern': puff(e.x, e.y - 20, '#ffd27a', 8); floatTxt(e.x, e.y - 54, '🏮 Lanterne allumée', '#ffe9a0', 14, 0.9); Sound.play('lantern'); break;
        case 'trap': Sound.play('snap'); floatTxt(e.x, e.y - 50, e.hero ? '🪤 Piège !' : '🪤 Pris au piège !', e.hero ? '#ffb0a0' : '#b8ffb0', e.hero ? 18 : 15); break;
        case 'hiveHit': Sound.play('hit', 0.05); Sound.play('buzz', 0.4); break;
        case 'hive': banner('🐝 La ruche est brisée !', 'Ramasse le miel… et fuis l’essaim !', 1.4); Sound.play('buzz'); puff(e.x, e.y - 20, '#ffd23a', 12); break;
        case 'rabbit': floatTxt(e.x, e.y - 40, '🐰 Un lapin voleur !', '#ffffff', 16); Sound.play('squeak'); break;
        case 'rabbitSteal': floatTxt(e.x, e.y - 40, `🐰 vole ${e.n} ${resIcon('baies')} !`, '#ffb0a0', 16); Sound.play('squeak'); break;
        case 'rabbitCaught': floatTxt(e.x, e.y - 40, e.n ? `Attrapé ! ${resIcon('baies')} ×${e.n}` : 'Attrapé !', '#b8ffb0', 17); Sound.play('gain'); puff(e.x, e.y, '#ffffff', 8); break;
        case 'rabbitGone': if (e.n) floatTxt(Math.min(AW - 80, Math.max(80, e.x)), Math.min(AH - 40, Math.max(60, e.y)) - 30, 'Le lapin s’est enfui…', '#ffd0a0', 14); break;
        case 'goldBerry': floatTxt(e.x, e.y - 66, `🌟 +${e.n} PV`, '#ffe066', 18); Sound.play('potion'); break;
        case 'cartHit': G.shake = Math.max(G.shake, 10); Sound.play('crash'); floatTxt(e.x, e.y - 70, 'Renversé !', '#ff9a8a', 18); break;
        case 'festivalEnd': banner('🎪 Fin du festival !', 'Les buissons fanent…', 1.6); Sound.play('victory'); break;
        case 'block': floatTxt(e.x, e.y - 62, '🔰 ' + e.n, '#9fd8ff', 15, 0.8); Sound.play('block', 0.06); break;
        case 'parry': G.parries = (G.parries || 0) + 1; G.fx.push({ k: 'parry', x: e.x, y: e.y - 22, t: 0, life: 0.45 }); floatTxt(e.x, e.y - 74, 'Parade parfaite !', '#ffd23a', 19); G.shake = Math.max(G.shake, 4); Sound.play('parry'); break;
        case 'shieldBreak': floatTxt(e.x, e.y - 74, 'Bouclier brisé !', '#c8d8e8', 16); Sound.play('breakShield'); break;
        case 'guard': floatTxt(e.x, e.y - 62, '🛡️ ' + e.n, '#e8f0b0', 14); break;
        case 'death': Sound.play('death'); puff(e.x, e.y - 20, '#b0a8b8', 20); break;
        case 'roll': G.rolls = (G.rolls || 0) + 1; for (let i = 0; i < 9; i++) G.parts.push({ x: e.x, y: e.y, z: 2, vx: -Math.cos(e.a) * (40 + Math.random() * 70) + (Math.random() - 0.5) * 50, vy: -Math.sin(e.a) * 30 + (Math.random() - 0.5) * 30, vz: 40 + Math.random() * 60, life: 0.5, t: 0, c: '#e8dcc0', s: 4 + Math.random() * 3, round: true, soft: true }); Sound.play('roll'); break;
        case 'tired': floatTxt(e.x, e.y - 74, 'Pas assez d’endurance', '#ffd0a0', 15, 0.9); Sound.play('full', 0.5); break;
        case 'swing': G.fx.push({ k: 'slash', x: e.x, y: e.y - 18, a: e.a, reach: e.reach, arc: e.arc, t: 0, life: 0.18 }); Sound.play('swing', 0.05); break;
        case 'shoot': Sound.play('shoot', e.pet ? 0.25 : 0.06); break;
        case 'mobShoot': Sound.play('shoot', 0.18); break;
        case 'skill': skillFx(e); break;
        case 'spinHit': G.fx.push({ k: 'whirl', x: e.x, y: e.y - 16, r: e.r, t: 0, life: 0.32 }); Sound.play('swing', 0.03); break;
        case 'shadow': puff(e.x0, e.y0 - 16, '#4a3a6a', 10); puff(e.x, e.y - 16, '#8a6aff', 8); G.fx.push({ k: 'streak', x0: e.x0, y0: e.y0 - 22, x: e.x, y: e.y - 22, t: 0, life: 0.28, col: '#a88aff' }); Sound.play('swing', 0.02); break;
        case 'dashEnd': puff(e.x, e.y, '#e8dcc0', 6); break;
        case 'skillHeal': floatTxt(e.x, e.y - 66, `🌙 +${e.n} PV`, '#7fe07a', 18); for (let i = 0; i < 8; i++) G.parts.push({ x: e.x + (Math.random() - 0.5) * 30, y: e.y, z: 10 + Math.random() * 30, vx: 0, vy: 0, vz: 60 + Math.random() * 50, life: 0.6, t: 0, c: '#7fe07a', s: 4, round: true, float: true }); break;
        case 'noTarget': floatTxt(e.x, e.y - 74, 'Aucun monstre à portée', '#ffd0a0', 15, 0.9); Sound.play('full', 0.5); break;
        case 'chargeStart': Sound.play('cart', 0.1); break;
        case 'chargeCancel': floatTxt(e.x, e.y - 74, 'Tir annulé', '#ffd0a0', 14, 0.7); break;
        case 'rainHit': for (let i = 0; i < 6; i++) { const a = Math.random() * TAU, r = Math.sqrt(Math.random()) * e.r; G.fx.push({ k: 'arrowfall', x: e.x + Math.cos(a) * r, y: e.y + Math.sin(a) * r * 0.8, t: 0, life: 0.22 + Math.random() * 0.08 }); } Sound.play('shoot', 0.03); break;
        case 'heroBoom': G.fx.push({ k: 'ring', x: e.x, y: e.y, r: e.r, t: 0, life: 0.45, col: '#ffb04a', fill: true }); puff(e.x, e.y - 10, '#ffb04a', 16); puff(e.x, e.y - 10, '#5a4a40', 8); G.shake = Math.max(G.shake, 8); Sound.play('crash', 0.05); break;
        case 'meteor': G.fx.push({ k: 'ring', x: e.x, y: e.y, r: e.r, t: 0, life: 0.55, col: '#ff6a1a', fill: true }); puff(e.x, e.y - 10, '#ff8a2a', 20); puff(e.x, e.y - 10, '#3a2a24', 10); chips(e.x, e.y, 'pierre', 8); G.shake = Math.max(G.shake, 12); G.flash = Math.max(G.flash || 0, 0.15); Sound.play('crash'); break;
        case 'potion': floatTxt(e.x, e.y - 66, `+${Math.round(h.max * M.POTION_HEAL)} PV`, '#7fe07a', 18); for (let i = 0; i < 10; i++) G.parts.push({ x: e.x + (Math.random() - 0.5) * 30, y: e.y, z: 10 + Math.random() * 40, vx: 0, vy: 0, vz: 60 + Math.random() * 60, life: 0.7, t: 0, c: '#7fe07a', s: 4, round: true, float: true }); Sound.play('potion'); break;
        case 'heal': G.parts.push({ x: e.x + (Math.random() - 0.5) * 26, y: e.y, z: 10, vx: 0, vy: 0, vz: 50, life: 0.7, t: 0, c: '#9fffd6', s: 4, round: true, float: true }); break;
        case 'petHeal': floatTxt(e.x, e.y - 66, '+' + e.n + ' PV', '#7fe07a', 15); break;
        case 'pickup': floatTxt(e.x, e.y - 24, e.t ? `+1 ${M.TROPHIES[e.t].icon}` : `+${e.n} ${resIcon(e.r)}`, e.t && M.TROPHIES[e.t].rare ? '#e0b8ff' : '#ffffff', 16); Sound.play(e.t && M.TROPHIES[e.t].rare ? 'jackpot' : 'pickup', 0.08); break;
        case 'bagfull': floatTxt(e.x, e.y - 74, '🎒 Sac plein !', '#ffb0a0', 17); Sound.play('full', 0.8); break;
        case 'harvest': chips(e.x, e.y - 14, e.r, e.pet ? 3 : 7, e.gold); floatTxt(e.x + (Math.random() - 0.5) * 10, e.y - 46, `+${e.n} ${resIcon(e.r)}`, e.gold ? '#ffd23a' : '#ffffff', e.pet ? 13 : 16, 0.9); Sound.play(e.r, 0.04); if (e.gold) Sound.play('gain', 0.3); break;
        case 'depleted': puff(e.x, e.y, '#d8d0c0', 10); break;
        case 'exit': banner(M.MODES[G.mode].exit === 'hole' ? 'Une cavité s’est ouverte !' : 'Un passage s’est ouvert !', M.MODES[G.mode].exit === 'hole' ? 'Saute dedans pour descendre plus loin' : 'Sors par là pour rejoindre la salle suivante', 1.8); Sound.play('exit'); break;
        case 'reinforce': banner('⚠️ Des renforts arrivent !', 'Ne traîne pas trop…', 1.5); Sound.play('reinforce', 2); break;
        case 'telegraph': Sound.play('warn', e.mob ? 0.6 : 0.3); break;
        // comportements des monstres
        case 'dash': puff(e.x, e.y, '#d8c8a8', 8); Sound.play('swing', 0.1); break;
        case 'wallHit': puff(e.x, e.y - 10, '#d8d0c0', 14); floatTxt(e.x, e.y - 50, '💫 Sonné !', '#ffe066', 16); G.shake = Math.max(G.shake, 5); Sound.play('crash', 0.1); break;
        case 'land': G.fx.push({ k: 'ring', x: e.x, y: e.y, r: e.r, t: 0, life: 0.4, col: EL_COL[e.el] || '#ffb08a', fill: true }); puff(e.x, e.y, e.el === 'poison' ? '#9be35a' : e.el === 'frost' ? '#d8f0ff' : '#d8c8a8', e.boss ? 18 : 10); G.shake = Math.max(G.shake, e.boss ? 10 : 4); Sound.play('slam', 0.1); break;
        case 'boom': G.fx.push({ k: 'ring', x: e.x, y: e.y, r: e.r, t: 0, life: 0.5, col: EL_COL.boom, fill: true }); puff(e.x, e.y - 10, '#ffb04a', 18); puff(e.x, e.y - 10, '#5a4a40', 10); G.shake = Math.max(G.shake, 10); G.flash = Math.max(G.flash || 0, 0.2); Sound.play('crash', 0.05); break;
        case 'cone': G.fx.push({ k: 'cone', x: e.x, y: e.y, a: e.a, len: e.len, half: e.half, t: 0, life: 0.35, col: e.boss ? EL_COL[e.el] : null }); G.shake = Math.max(G.shake, e.boss ? 8 : 5); Sound.play('slam', 0.1); break;
        case 'buff': G.fx.push({ k: 'links', x: e.x, y: e.y, to: e.to || [], col: e.kind === 'haste' ? '#7ff0ff' : '#ffd23a', t: 0, life: 0.6 }); floatTxt(e.x, e.y - 50, e.kind === 'haste' ? '⚡ Hâte !' : '🔰 Boucliers !', e.kind === 'haste' ? '#aef6ff' : '#ffe9a0', 15, 0.9); Sound.play('lantern', 0.3); break;
        case 'dig': puff(e.x, e.y, '#8a5a30', 12); Sound.play('rumble', 0.3); break;
        case 'erupt': G.fx.push({ k: 'ring', x: e.x, y: e.y, r: e.r, t: 0, life: 0.4, col: EL_COL.earth, fill: true }); puff(e.x, e.y, '#8a5a30', 16); chips(e.x, e.y, 'pierre', 5); G.shake = Math.max(G.shake, 6); Sound.play('crash', 0.1); break;
        case 'beam': G.fx.push({ k: 'beam', x: e.x, y: e.y, a: e.a, len: e.len, w: e.w, t: 0, life: 0.3 }); G.shake = Math.max(G.shake, 4); Sound.play('slam', 0.1); break;
        case 'blinkOut': puff(e.x, e.y - 14, '#ffb05a', 10); Sound.play('pop', 0.1); break;
        case 'blink': puff(e.x, e.y - 14, '#ffd08a', 12); G.fx.push({ k: 'ring', x: e.x, y: e.y, r: 34, t: 0, life: 0.3, col: '#ffd08a' }); break;
        case 'blast':
          if (e.el === 'web') { puff(e.x, e.y, '#ffffff', 10); Sound.play('pop', 0.1); break; }
          G.fx.push({ k: 'ring', x: e.x, y: e.y, r: e.r, t: 0, life: 0.4, col: EL_COL[e.el] || EL_COL.hit, fill: true });
          puff(e.x, e.y, e.el === 'bomb' ? '#5a4a40' : '#ffb04a', e.el === 'bomb' || e.el === 'lava' ? 12 : 8);
          G.shake = Math.max(G.shake, e.el === 'bomb' || e.el === 'lava' ? 6 : 3); Sound.play('crash', 0.08); break;
        case 'split': puff(e.x, e.y - 8, '#9be35a', 12); Sound.play('pop', 0.05); break;
        case 'rage': floatTxt(e.x, e.y - 10, '😡 Enragé !', '#ff7a5a', 17); Sound.play('warn', 0.3); break;
        case 'mobShield': floatTxt(e.x, e.y, '🔰 Bouclier brisé', '#c8e8ff', 14, 0.8); Sound.play('breakShield', 0.2); break;
        case 'slowed': if (!G.slowMsgT || G.t - G.slowMsgT > 1.5) { G.slowMsgT = G.t; floatTxt(e.x, e.y - 76, '🐌 Ralenti', '#c8e8ff', 15, 0.8); } break;
        case 'slam': G.fx.push({ k: 'ring', x: e.x, y: e.y, r: e.r, t: 0, life: 0.5, col: EL_COL[e.el] || '#ff8a5a', fill: true }); elPuff(e.x, e.y, e.el, 14); G.shake = Math.max(G.shake, 9); Sound.play('slam'); break;
        // gardiens
        case 'bossIntro': { // entrée en scène : son nom et son surnom en grand
          const D = M.GUARD.BOSSES[e.type] || {};
          G.bossBn = { text: `👑 ${(GD.MOBS[e.type] || {}).name || ''}`, sub: D.title || '', t: G.roomT < 0.5 ? -0.9 : 0, life: 2.6 };
          puff(e.x, e.y, '#d8c8a8', 16); G.shake = Math.max(G.shake, 3); break;
        }
        case 'bossRoar': G.fx.push({ k: 'shock', x: e.x, y: e.y, r: 170, t: 0, life: 0.7, col: '#ffd0a0' }); G.shake = Math.max(G.shake, 6); Sound.play('roar', 0.5); break;
        case 'roar': // phase 2 : cri, ondes de choc, nom de sa rage
          G.bossBn = { text: `💢 ${e.name}`, sub: 'Phase 2 : plus rapide, une nouvelle attaque… et ses sbires arrivent !', t: 0, life: 2.4, p2: true };
          G.fx.push({ k: 'shock', x: e.x, y: e.y, r: 240, t: 0, life: 0.9, col: '#ff8a2a' });
          puff(e.x, e.y - 30, '#ff9a5a', 18); G.shake = Math.max(G.shake, 12); Sound.play('roar'); break;
        case 'minions':
          for (const [x, y] of e.to || []) { puff(x, y - 10, e.role === 'shield' ? '#9fd8ff' : '#9fffb0', 14); G.fx.push({ k: 'ring', x, y, r: 40, t: 0, life: 0.45, col: e.role === 'shield' ? '#9fd8ff' : '#7fe07a' }); }
          G.bossTip = { s: e.role === 'shield' ? '🔰 Ses protecteurs le rendent plus solide : tue-les d’abord !' : '💚 Ses soigneurs le guérissent : tue-les d’abord !', col: e.role === 'shield' ? '#9fd8ff' : '#7fe07a', at: G.t, life: 6 };
          Sound.play('reinforce', 0.5); break;
        case 'bossHeal': floatTxt(e.x + (Math.random() - 0.5) * 20, e.y, `💚 +${e.n}`, '#7fe07a', 15, 0.9); break;
        case 'flee': puff(e.x, e.y - 10, '#d8d0c0', 10); floatTxt(e.x, e.y - 44, '💨 S’enfuit !', '#e8e0f0', 14, 0.9); break;
        case 'ring': G.fx.push({ k: 'annulus', x: e.x, y: e.y, r0: e.r0, r1: e.r1, t: 0, life: 0.45, col: EL_COL[e.el] || EL_COL.hit }); elPuff(e.x + e.r1 * 0.8, e.y, e.el, 6); elPuff(e.x - e.r1 * 0.8, e.y, e.el, 6); G.shake = Math.max(G.shake, 8); Sound.play('slam'); break;
        case 'xcross': for (let k = 0; k < 4; k++) G.fx.push({ k: 'lane', x: e.x, y: e.y, a: e.a + (k * Math.PI) / 2, len: e.len, w: e.w, t: 0, life: 0.4, col: EL_COL[e.el] || EL_COL.hit }); G.shake = Math.max(G.shake, 7); Sound.play('slam', 0.1); break;
        case 'line':
          G.fx.push({ k: 'lane', x: e.x, y: e.y, a: e.a, len: e.len, w: e.w, t: 0, life: 0.45, col: EL_COL[e.el] || EL_COL.hit });
          for (let j = 1; j <= 5; j++) chips(e.x + Math.cos(e.a) * e.len * j / 5.5, e.y + Math.sin(e.a) * e.len * j / 5.5, e.el === 'earth' ? 'bois' : 'pierre', 2);
          G.shake = Math.max(G.shake, 6); Sound.play('crash', 0.1); break;
        case 'petHurt': floatTxt(e.x, e.y - 44, '-' + e.n, '#ffb070', 14, 0.8); if (e.ko) floatTxt(e.x, e.y - 62, 'K.-O.', '#d8d0e0', 15); break;
        case 'petAoe': G.fx.push({ k: 'ring', x: e.x, y: e.y, r: e.r, t: 0, life: 0.35, col: '#c8f0a8' }); break;
        case 'status': floatTxt(e.x, e.y, e.s, '#ffffff', 18, 0.9); break;
        case 'impact': puff(e.x, e.y, IMPACT[e.kind] || '#ffffff', 4); break;
        default: break;
      }
    }
  }

  /* ============================== Ambiance : lumière et particules ============================== */
  // obscurité aux bords (caverne : la torche du héros éclaire autour de lui) ; [opacité, couleur] par décor
  const LIGHT = {
    mine: [[0.45, '10,6,4'], [0.5, '10,6,26'], [0.42, '34,6,2']],
    foret: [[0.34, '6,24,6'], [0.46, '4,18,10'], [0.5, '22,6,34']],
    champ: [[0.05, '90,60,0'], [0.07, '40,50,10'], [0.28, '56,16,56']]
  };
  // vignette fixe des décors en plein air (dessinée une fois par salle)
  function makeVignette(mode, decor) {
    if (mode === 'mine') return null;
    const [a, col] = LIGHT[mode][Math.min(2, decor)], c = document.createElement('canvas');
    c.width = AW / 2; c.height = AH / 2;
    const x = c.getContext('2d'), g = x.createRadialGradient(AW / 4, AH / 4, AH * 0.16, AW / 4, AH / 4, AW * 0.3);
    g.addColorStop(0, `rgba(${col},0)`); g.addColorStop(1, `rgba(${col},${a})`);
    x.fillStyle = g; x.fillRect(0, 0, c.width, c.height);
    return c;
  }
  // sources de lumière de la caverne : torche du héros, lanternes allumées, torche du seau, cavité ouverte
  function lights(t) {
    const s = G.sim, h = s.hero, fl = 1 + Math.sin(t * 9) * 0.025 + Math.sin(t * 23) * 0.015, L = [[h.x, h.y - 20, 215 * fl, 1]];
    for (const l of s.lanterns) if (l.lit) L.push([l.x, l.y - 18, ZN.mine.lanternR * fl, 1]);
    const C = s.cart;
    if (C && C.here && C.x !== undefined) L.push([C.x + 30, C.y - 26, 130 * fl, 0.9]);
    if (s.exitOpen && G.room.exit.kind === 'hole') L.push([G.room.exit.x, G.room.exit.y, 110, 0.9]);
    for (const m of s.mobs) if (m.boss && !m.dead) L.push([m.x, m.y - (m.z || 0) - 40, 160 * fl, 0.65]); // le gardien luit : on voit toujours le combat
    for (const f of G.fx) if (f.k === 'rockfx' || (f.k === 'ring' && f.fill)) L.push([f.x, f.y, 100, 0.6 * (1 - f.t / f.life)]);
    return L;
  }
  // éclairement d'un point (0 : dans le noir, 1 : en pleine lumière)
  const lightAt = (L, x, y) => L.reduce((m, [lx, ly, r, k]) => Math.max(m, k * Math.max(0, Math.min(1, (r - Math.hypot(x - lx, y - ly)) / (r * 0.55)))), 0);
  function drawLight(ctx, t, dt) {
    const s = G.sim, h = s.hero;
    if (G.mode !== 'mine') { if (G.vig) ctx.drawImage(G.vig, 0, 0, AW, AH); drawFog(ctx, dt); drawWeather(ctx, dt); return; }
    // caverne : il fait noir, seules les lumières éclairent
    const col = LIGHT.mine[Math.min(2, G.room.decor)][1], a = G.room.lanes ? 0.5 : ZN.mine.dark[Math.min(2, G.room.decor)], L = lights(t); // wagonnets : on doit les voir arriver
    if (!G.dark) { G.dark = document.createElement('canvas'); G.dark.width = AW / 2; G.dark.height = AH / 2; }
    const d = G.dark.getContext('2d');
    d.setTransform(0.5, 0, 0, 0.5, 0, 0); d.globalCompositeOperation = 'source-over'; d.clearRect(0, 0, AW, AH);
    d.fillStyle = `rgba(${col},${a})`; d.fillRect(0, 0, AW, AH);
    d.globalCompositeOperation = 'destination-out';
    for (const [x, y, r, k] of L) { const q = d.createRadialGradient(x, y, r * 0.38, x, y, r); q.addColorStop(0, `rgba(0,0,0,${k})`); q.addColorStop(1, 'rgba(0,0,0,0)'); d.fillStyle = q; d.fillRect(x - r, y - r, 2 * r, 2 * r); }
    ctx.drawImage(G.dark, 0, 0, AW, AH);
    ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.07; glowAt(ctx, h.x, h.y - 24, '#ffb84a', 110); ctx.restore();
    // dans le noir : les yeux des monstres brillent, les filons cachés scintillent à peine
    for (const m of s.mobs) {
      if (m.dead) continue;
      const k = 1 - lightAt(L, m.x, m.y);
      if (k < 0.2) continue;
      const ey = m.y - Math.min(m.r * 2.4, 44), dir = h.x < m.x ? -1 : 1;
      ctx.save(); ctx.globalAlpha = k * (0.75 + 0.25 * Math.sin(t * 3 + m.i));
      glowAt(ctx, m.x + dir * 3, ey, m.boss || m.elite ? '#ff3a2a' : '#ffb03a', 10);
      ctx.fillStyle = m.boss || m.elite ? '#ff5a4a' : '#ffe27a';
      ctx.fillRect(m.x + dir * 3 - 5, ey - 1.5, 3, 3); ctx.fillRect(m.x + dir * 3 + 2, ey - 1.5, 3, 3);
      ctx.restore();
    }
    for (const n of s.nodes) {
      if (!n.vein || n.left <= 0) continue;
      const k = 1 - lightAt(L, n.x, n.y), tw = Math.max(0, Math.sin(t * 2.2 + n.i * 1.7));
      if (k < 0.2) continue;
      ctx.save(); ctx.globalAlpha = k * (0.18 + 0.32 * tw); ctx.fillStyle = '#d8f0ff';
      ctx.fillRect(n.x - 1, n.y - 22, 2, 10); ctx.fillRect(n.x - 5, n.y - 18, 10, 2); glowAt(ctx, n.x, n.y - 17, '#9fd8ff', 12);
      ctx.restore();
    }
  }
  // brouillard de la forêt : des nappes qui dérivent lentement
  function drawFog(ctx, dt) {
    if (!G.fog) return;
    for (const f of G.fog) {
      f.x += f.v * dt; if (f.x - f.r > AW) f.x = -f.r;
      const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.r);
      g.addColorStop(0, `rgba(232,238,232,${f.a})`); g.addColorStop(1, 'rgba(232,238,232,0)');
      ctx.fillStyle = g; ctx.fillRect(f.x - f.r, f.y - f.r, f.r * 2, f.r * 2);
    }
  }
  // météo de la clairière : pluie (gouttes et ciel gris-bleu) ou sécheresse (lumière chaude)
  function drawWeather(ctx, dt) {
    const w = G.room.weather;
    if (w === 'pluie' && G.rain) {
      ctx.fillStyle = 'rgba(40,70,120,0.15)'; ctx.fillRect(0, 0, AW, AH);
      ctx.strokeStyle = 'rgba(215,232,255,0.75)'; ctx.lineWidth = 2; ctx.beginPath();
      for (const r of G.rain) { r.y += r.v * dt; r.x += r.v * 0.16 * dt; if (r.y > AH) { r.y = -12; r.x = Math.random() * AW; } if (r.x > AW) r.x -= AW; ctx.moveTo(r.x, r.y); ctx.lineTo(r.x - 3, r.y - 13); }
      ctx.stroke();
    } else if (w === 'secheresse') { ctx.fillStyle = 'rgba(255,170,60,0.11)'; ctx.fillRect(0, 0, AW, AH); }
  }
  // éboulements annoncés : l'ombre grandit, puis la pierre tombe (dessinés au-dessus de l'obscurité pour rester visibles)
  function drawRockWarn(ctx, t) {
    for (const r of G.sim.rocks) {
      const k = 1 - Math.max(0, r.t) / ZN.mine.rocks.warn;
      ctx.save();
      ctx.globalAlpha = 0.25 + 0.45 * k; ctx.fillStyle = '#120c0a'; ctx.beginPath(); ctx.ellipse(r.x, r.y, r.r * (0.4 + 0.6 * k), r.r * 0.5 * (0.4 + 0.6 * k), 0, 0, TAU); ctx.fill();
      ctx.globalAlpha = 0.5 + 0.5 * Math.abs(Math.sin(t * 10)); ctx.strokeStyle = '#ff5a3a'; ctx.lineWidth = 2.5; ctx.setLineDash([7, 5]); ctx.beginPath(); ctx.ellipse(r.x, r.y, r.r, r.r * 0.5, 0, 0, TAU); ctx.stroke();
      ctx.restore();
      if (r.t < 0.35) { const fy = r.y - (r.t / 0.35) * 260 - 10; A.shadow(ctx, r.x, r.y, 14, 5); A.circle(ctx, r.x, fy, 14, '#8a7a6a', 2.5); A.circle(ctx, r.x - 4, fy - 4, 5, '#a8988a', 0.01); }
    }
  }
  // particules : poussière, éclats de cristal, braises (caverne) ; feuilles, lucioles (forêt) ; pollen, papillons, lucioles (clairière)
  const AMB = { mine: ['dust', 'sparkle', 'ember'], foret: ['leaf', 'leaf', 'firefly'], champ: ['butterfly', 'butterfly', 'firefly'] };
  function makeAmbient(mode, decor) {
    const kind = AMB[mode][Math.min(2, decor)], n = kind === 'butterfly' ? 8 : kind === 'leaf' ? 22 : 34;
    const cols = { leaf: ['#5cb84a', '#e8a04a', '#c97b3a', '#8fd06a'], butterfly: ['#ffd23a', '#ff9fd0', '#ffffff', '#9fd8ff'], sparkle: ['#c9e6ff', '#e0c8ff'] }[kind] || ['#ffffff'];
    return Array.from({ length: n }, (_, i) => ({ kind, x: Math.random() * AW, y: Math.random() * AH, ph: Math.random() * 10, v: 0.5 + Math.random(), c: cols[i % cols.length] }));
  }
  function drawAmbient(ctx, t, dt) {
    for (const p of G.amb || []) {
      const w = Math.sin(t * 1.3 + p.ph);
      ctx.save();
      switch (p.kind) {
        case 'dust': p.x += w * 6 * dt; p.y -= 5 * p.v * dt; ctx.globalAlpha = 0.25 + 0.2 * w; ctx.fillStyle = '#fff4d8'; ctx.fillRect(p.x, p.y, 2, 2); break;
        case 'sparkle': { const k = Math.max(0, Math.sin(t * 2 * p.v + p.ph)); ctx.globalAlpha = k; ctx.fillStyle = p.c; ctx.fillRect(p.x - 1, p.y - 4, 2, 8); ctx.fillRect(p.x - 4, p.y - 1, 8, 2); break; }
        case 'ember': p.y -= 24 * p.v * dt; p.x += w * 12 * dt; ctx.globalAlpha = 0.5 + 0.4 * w; glowAt(ctx, p.x, p.y, '#ff8a2a', 5); ctx.fillStyle = '#ffd23a'; ctx.fillRect(p.x - 1, p.y - 1, 3, 3); break;
        case 'leaf': p.y += 22 * p.v * dt; p.x += (14 + w * 20) * dt; ctx.translate(p.x, p.y); ctx.rotate(t * 2 * p.v + p.ph); ctx.globalAlpha = 0.9; ctx.fillStyle = p.c; ctx.fillRect(-3, -2, 6, 4); ctx.fillStyle = 'rgba(18,12,10,.35)'; ctx.fillRect(-3, 1, 6, 1); break;
        case 'firefly': p.x += Math.cos(t * 0.7 + p.ph) * 16 * dt; p.y += Math.sin(t * 0.9 + p.ph * 1.3) * 14 * dt; ctx.globalAlpha = 0.35 + 0.45 * Math.max(0, Math.sin(t * 3 + p.ph)); glowAt(ctx, p.x, p.y, G.mode === 'foret' ? '#9fffd6' : '#eaff7a', 9); break;
        case 'pollen': p.y -= 7 * p.v * dt; p.x += w * 10 * dt; ctx.globalAlpha = 0.55; ctx.fillStyle = '#fffbe0'; ctx.fillRect(p.x, p.y, 2, 2); break;
        case 'butterfly': {
          p.x += (Math.cos(t * 0.5 + p.ph) * 40) * dt + 10 * dt; p.y += Math.sin(t * 1.7 + p.ph) * 30 * dt;
          const f = Math.abs(Math.sin(t * 14 + p.ph)) * 5 + 1;
          ctx.fillStyle = p.c; ctx.fillRect(p.x - f, p.y - 3, f, 5); ctx.fillRect(p.x + 1, p.y - 3, f, 5);
          ctx.fillStyle = OL; ctx.fillRect(p.x, p.y - 3, 1, 6); break;
        }
        default: break;
      }
      ctx.restore();
      if (p.y < -12) p.y = AH + 10; else if (p.y > AH + 12) p.y = -10;
      if (p.x < -12) p.x = AW + 10; else if (p.x > AW + 12) p.x = -10;
    }
  }

  /* ============================== Dessin ============================== */
  function txt(ctx, s, x, y, size, col, align, lw) {
    ctx.font = `800 ${size}px ${FONT}`; ctx.textAlign = align || 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    const w = lw === undefined ? Math.max(3, size / 4.5) : lw;
    if (w > 0) { ctx.lineWidth = w; ctx.strokeStyle = OL; ctx.strokeText(s, x, y); }
    ctx.fillStyle = col; ctx.fillText(s, x, y);
  }
  const textW = (ctx, s, size) => { ctx.font = `800 ${size}px ${FONT}`; return ctx.measureText(s).width; };
  function rr(ctx, x, y, w, h, r) { ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h); }
  function box(ctx, x, y, w, h) { ctx.fillStyle = 'rgba(18,12,10,.6)'; rr(ctx, x, y, w, h, 10); ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,255,255,.12)'; ctx.stroke(); }
  function bar(ctx, x, y, w, h, pct, col, label) {
    ctx.fillStyle = '#2a1f2b'; rr(ctx, x, y, w, h, h / 2); ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = OL; ctx.stroke();
    const p = Math.max(0, Math.min(1, pct || 0));
    if (p > 0) { ctx.fillStyle = col; rr(ctx, x + 2, y + 2, Math.max(h - 4, (w - 4) * p), h - 4, (h - 4) / 2); ctx.fill(); ctx.fillStyle = 'rgba(255,255,255,.22)'; ctx.fillRect(x + 4, y + 3, Math.max(0, (w - 8) * p), Math.max(1, (h - 6) / 3)); }
    if (label) txt(ctx, label, x + w / 2, y + h / 2 + 0.5, Math.max(9, Math.min(12, h - 2)), '#ffffff', 'center', 2.5);
  }
  const glowAt = (ctx, x, y, col, r) => { ctx.save(); ctx.translate(x, y); A.glow(ctx, col, r); ctx.restore(); };

  function draw(t, dt) {
    const ctx = G.ctx, s = G.sim;
    ctx.setTransform(G.k, 0, 0, G.k, 0, 0);
    ctx.save();
    G.shk = G.shake > 0.3 ? [(Math.random() - 0.5) * G.shake, (Math.random() - 0.5) * G.shake] : null;
    if (G.shk) ctx.translate(G.shk[0], G.shk[1]);
    drawWorld(ctx, t);
    drawEffects(ctx, t, dt);
    drawAmbient(ctx, t, dt);
    ctx.restore();
    drawLight(ctx, t, dt);
    if (G.mode === 'mine') drawTeleOver(ctx, t);
    drawRockWarn(ctx, t);
    // flash rouge quand le héros est touché
    if (G.flash > 0) { const g = ctx.createRadialGradient(AW / 2, AH / 2, AH * 0.3, AW / 2, AH / 2, AW * 0.62); g.addColorStop(0, 'rgba(255,40,30,0)'); g.addColorStop(1, `rgba(255,40,30,${G.flash * 0.55})`); ctx.fillStyle = g; ctx.fillRect(0, 0, AW, AH); }
    drawHud(ctx, t);
    // bandeau (numéro de salle, sortie, renforts)
    const b = G.banner;
    if (b) {
      b.t += dt;
      if (b.t > b.life) G.banner = null;
      else { ctx.save(); ctx.globalAlpha = Math.max(0, Math.min(1, b.t * 4, (b.life - b.t) * 3)); txt(ctx, b.text, AW / 2, AH * 0.4, 34, '#f2c14e'); if (b.sub) txt(ctx, b.sub, AW / 2, AH * 0.4 + 34, 17, '#ffffff'); if (b.sub2) txt(ctx, b.sub2, AW / 2, AH * 0.4 + 60, 14, '#ffe9a0'); ctx.restore(); }
    }
    // gardien : entrée en scène et phase 2 (bande sombre, nom qui arrive en grand puis se pose)
    const bb = G.bossBn;
    if (bb) {
      bb.t += dt;
      if (bb.t > bb.life) G.bossBn = null;
      else {
        const a = Math.max(0, Math.min(1, bb.t * 5, (bb.life - bb.t) * 3)), y = AH * 0.72, sc = 1 + 0.35 * Math.max(0, 1 - bb.t * 4);
        ctx.save(); ctx.globalAlpha = a;
        ctx.fillStyle = 'rgba(18,8,10,.62)'; ctx.fillRect(0, y - 40, AW, 80);
        ctx.fillStyle = bb.p2 ? '#ff8a2a' : '#e2504c'; ctx.fillRect(0, y - 40, AW, 3); ctx.fillRect(0, y + 37, AW, 3);
        ctx.save(); ctx.translate(AW / 2, y - 8); ctx.scale(sc, sc); txt(ctx, bb.text, 0, 0, 32, bb.p2 ? '#ffb070' : '#ffd0a0'); ctx.restore();
        if (bb.sub) txt(ctx, bb.sub, AW / 2, y + 22, 15, '#ffffff');
        ctx.restore();
      }
    }
    // mort
    if (s.dead) { const k = Math.min(1, (G.t - (G.deadAt || G.t)) / 1.2); ctx.fillStyle = `rgba(40,0,0,${0.5 * k})`; ctx.fillRect(0, 0, AW, AH); ctx.globalAlpha = k; txt(ctx, 'Ton héros est tombé…', AW / 2, AH / 2, 36, '#ff8a7a'); ctx.globalAlpha = 1; }
    // fondu entre deux salles
    const f = Math.max(G.fade, G.fadeOut);
    if (f > 0) { ctx.fillStyle = `rgba(10,6,8,${f})`; ctx.fillRect(0, 0, AW, AH); }
  }

  function drawWorld(ctx, t) {
    const s = G.sim, room = G.room, h = s.hero;
    ctx.drawImage(G.bg, 0, 0, AW, AH);
    if (room.fountain) D.drawFountain(ctx, room.fountain, t, s.fountainLeft / M.FOUNTAIN.time);
    if (s.exitOpen) D.drawExit(ctx, room, t);
    else if (room.exit.kind === 'hole' && isFinite(s.exitAt) && s.exitAt - s.t < 2.5) { // le sol se fissure avant l'ouverture
      const k = 1 - Math.max(0, s.exitAt - s.t) / 2.5, e = room.exit;
      ctx.save(); ctx.strokeStyle = 'rgba(20,10,6,.8)'; ctx.lineWidth = 2.5; ctx.lineCap = 'round';
      for (let i = 0; i < 7; i++) { const a = (i / 7) * TAU + 0.3; ctx.beginPath(); ctx.moveTo(e.x, e.y); ctx.lineTo(e.x + Math.cos(a) * e.r * 1.3 * k, e.y + Math.sin(a) * e.r * 0.9 * k); ctx.stroke(); }
      ctx.restore();
    }
    // sol : voies des wagonnets, pièges de chasseur, guirlandes du festival
    if (room.lanes) drawRails(ctx);
    for (const tp of s.traps) drawTrap(ctx, tp);
    // flaques (feu, poison, lave) et toiles ; aura de l'élite protectrice ; zones annoncées (bombes, boules de feu, lave)
    for (const z of s.hazards) drawHazard(ctx, z, t);
    drawHeroFx(ctx, t, true); // zones des compétences du héros (au sol)
    G.prot = room.type === 'elite' ? s.mobs.find((m) => !m.dead && m.emod === 'protecteur') || null : null;
    if (G.prot) drawProtAura(ctx, G.prot, t);
    // attaques annoncées des monstres et des gardiens, au sol (dans la caverne : par-dessus l'obscurité, voir drawTeleOver)
    if (G.mode !== 'mine') drawTeles(ctx, t);
    // récolte de la forêt : où l'arbre va tomber
    if (s.hv && s.hv.mode === 'foret') drawFallAim(ctx, s.hv.node, t);
    // repère de visée au sol
    if (G.hover && !G.panel) { const p = G.hover.m || G.hover.n; ctx.save(); ctx.strokeStyle = G.hover.m ? 'rgba(255,90,70,.9)' : 'rgba(255,230,120,.9)'; ctx.lineWidth = 2.5; ctx.setLineDash([6, 5]); ctx.beginPath(); ctx.ellipse(p.x, p.y + 2, p.r + 6, (p.r + 6) * 0.5, 0, 0, TAU); ctx.stroke(); ctx.restore(); }
    // sbires d'un gardien : un lien vers lui (dans la caverne : par-dessus l'obscurité, voir drawTeleOver)
    G.minN = { shield: 0, heal: 0 };
    for (const m of s.mobs) if (m.minion && !m.dead) G.minN[m.minion]++;
    if (G.mode !== 'mine') drawTethers(ctx, t);
    // corps triés par profondeur (y)
    const L = [];
    for (const n of s.nodes) L.push([n.y, () => drawNode(ctx, n, t)]);
    for (const d of s.drops) L.push([d.y, () => drawDrop(ctx, d, t)]);
    if (s.cart && s.cart.here && s.cart.x !== undefined) L.push([s.cart.y, () => drawCartU(ctx, t)]);
    if (G.leaving) L.push([G.leaving.y, () => drawLeaving(ctx, t)]);
    for (const p of s.pets) L.push([p.y, () => drawPetU(ctx, p, t)]);
    for (const m of s.mobs) if (!m.dead) L.push([m.y, () => drawMobU(ctx, m, t)]);
    L.push([h.y, () => drawHeroU(ctx, t)]);
    for (const l of s.lanterns) L.push([l.y, () => drawLantern(ctx, l, t)]);
    for (const b of room.bushes || []) L.push([b.y + 12, () => drawBush(ctx, b, t)]);
    for (const hv of s.hives) L.push([hv.y, () => drawHive(ctx, hv, t)]);
    for (const rb of s.rabbits) if (rb.state === 'run' || rb.state === 'steal' || rb.state === 'flee') L.push([rb.y, () => drawRabbit(ctx, rb, t)]);
    if (room.merchant) L.push([room.merchant.y, () => drawMerchant(ctx, room.merchant, t)]);
    for (const ln of room.lanes || []) for (const y of X.cartsAt(ln, s.t)) if (y > -60 && y < AH + 60) L.push([y + 10, () => { ctx.save(); ctx.translate(ln.x, y + 10); ctx.scale(1.35, 1.35); A.drawCart(ctx, 0, 0, { skin: 'seau', fill: 0.9, res: 'pierre', t, moving: true }); ctx.restore(); }]);
    L.sort((a, b) => a[0] - b[0]);
    for (const e of L) e[1]();
    // dans les airs : bombes et boules lancées en cloche, essaims, guirlandes du festival, wagonnets qui arrivent
    if (G.mode !== 'mine') for (const b of s.blasts) if (b.x0 !== undefined) drawLob(ctx, b, t); else if (b.fall) drawFalling(ctx, b, t);
    for (const w of s.swarms) drawSwarm(ctx, w, t);
    if (G.mode !== 'mine') drawHeroFx(ctx, t, false); // flèches, flocons, météore (caverne : par-dessus l'obscurité)
    if (room.festival) drawBunting(ctx, t);
    if (room.lanes) drawCartWarn(ctx, t);
    // projectiles
    for (const q of s.projs) {
      ctx.save();
      if (q.reflected) glowAt(ctx, q.x, q.y, '#ffd23a', 14);
      else if (q.owner === 'pet') glowAt(ctx, q.x, q.y, PET_COL, 12); // tirs des familiers : lueur verte
      if (q.scale && q.scale !== 1) { ctx.translate(q.x, q.y); ctx.scale(q.scale, q.scale); A.drawProjectile(ctx, q.kind, 0, 0, Math.atan2(q.vy, q.vx), t); }
      else A.drawProjectile(ctx, q.kind, q.x, q.y, Math.atan2(q.vy, q.vx), t);
      ctx.restore();
    }
  }

  /* ============================== Comportements des monstres : annonces au sol, flaques, effets ==============================
   * Toute attaque dangereuse est annoncée au sol : zone rouge pâle qui se remplit de la couleur de l'élément, contour blanc
   * juste avant l'impact (comme les boss du stream). Un héros visiblement hors de la zone n'est jamais touché. */
  const BH = M.BEHAVIORS, SH = M.SHOTS, EM = M.ELITE_MODS;
  const EL_COL = { fire: '#ff7a1a', lava: '#ff4a1a', poison: '#7fd13b', web: '#eef3fb', frost: '#9fd8ff', bomb: '#ffb02e', boom: '#ff6a3a', earth: '#c98a4a', hit: '#ff8a5a', beam: '#c98aff' };
  const k01 = (v) => Math.max(0, Math.min(1, v));
  // contour d'une zone annoncée : un trait sombre dessous (lisible sur les sols clairs), rouge puis blanc juste avant l'impact
  function teleEdge(ctx, k, dash) {
    ctx.setLineDash([]); ctx.lineWidth = 4.5; ctx.strokeStyle = 'rgba(18,12,10,.45)'; ctx.stroke();
    if (dash && k < 0.8) ctx.setLineDash([9, 6]);
    ctx.lineWidth = 2.5; ctx.strokeStyle = k >= 0.8 ? '#ffffff' : '#ff4a3a'; ctx.stroke();
    ctx.setLineDash([]);
  }
  function teleCircle(ctx, x, y, r, k, col) {
    ctx.save();
    ctx.fillStyle = 'rgba(255,50,40,.16)'; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
    ctx.globalAlpha = 0.45; ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x, y, r * k01(k), 0, TAU); ctx.fill();
    ctx.globalAlpha = 1; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); teleEdge(ctx, k);
    ctx.restore();
  }
  // couloir (charge, rayon) : depuis (x, y) dans la direction a, longueur len, demi-largeur w ; arrow : flèche au bout
  function teleRect(ctx, x, y, a, len, w, k, col, arrow) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(a);
    ctx.fillStyle = 'rgba(255,50,40,.16)'; ctx.fillRect(0, -w, len, w * 2);
    ctx.globalAlpha = 0.45; ctx.fillStyle = col; ctx.fillRect(0, -w, len * k01(k), w * 2);
    ctx.globalAlpha = 1; ctx.beginPath(); ctx.rect(0, -w, len, w * 2); teleEdge(ctx, k, true);
    if (arrow) A.poly(ctx, [len, -w - 7, len + 22, 0, len, w + 7], k >= 0.8 ? '#ffffff' : '#ff5a3a', 2);
    ctx.restore();
  }
  // anneau : la zone dangereuse est entre r0 et r1 (à l'abri tout près du gardien, ou loin de lui)
  function teleRing(ctx, x, y, r0, r1, k, col) {
    const path = (ra, rb) => { ctx.beginPath(); ctx.arc(x, y, rb, 0, TAU); ctx.arc(x, y, ra, 0, TAU, true); };
    ctx.save();
    ctx.fillStyle = 'rgba(255,50,40,.16)'; path(r0, r1); ctx.fill();
    ctx.globalAlpha = 0.45; ctx.fillStyle = col; path(r0, r0 + (r1 - r0) * k01(k)); ctx.fill();
    ctx.globalAlpha = 1; ctx.beginPath(); ctx.arc(x, y, r1, 0, TAU); teleEdge(ctx, k); ctx.beginPath(); ctx.arc(x, y, r0, 0, TAU); teleEdge(ctx, k);
    ctx.restore();
  }
  function teleCone(ctx, x, y, a, len, half, k, col) {
    const path = (r) => { ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y, r, a - half, a + half); ctx.closePath(); };
    ctx.save();
    ctx.fillStyle = 'rgba(255,50,40,.16)'; path(len); ctx.fill();
    ctx.globalAlpha = 0.45; ctx.fillStyle = col; path(len * k01(k)); ctx.fill();
    ctx.globalAlpha = 1; path(len); teleEdge(ctx, k);
    ctx.restore();
  }
  // zones annoncées : bombes, boules de feu, lave, puis capacités des monstres et des gardiens
  function drawTeles(ctx, t) {
    const s = G.sim;
    for (const b of s.blasts) drawBlastZone(ctx, b);
    for (const m of s.mobs) if (!m.dead && m.cast) drawCast(ctx, m, t);
  }
  // caverne : l'obscurité ne cache jamais une attaque annoncée (ni le bord d'une flaque, ni une bombe lancée)
  function drawTeleOver(ctx, t) {
    const s = G.sim;
    ctx.save();
    if (G.shk) ctx.translate(G.shk[0], G.shk[1]);
    for (const z of s.hazards) {
      ctx.save(); ctx.globalAlpha = 0.75 * k01(z.life / 0.8); ctx.setLineDash(z.web ? [5, 5] : []); ctx.lineWidth = 2;
      ctx.strokeStyle = z.web ? '#eef3fb' : ({ fire: '#ff9a3a', lava: '#ff6a2a', poison: '#8fe04a' })[z.el] || '#ff9a3a';
      ctx.beginPath(); ctx.arc(z.x, z.y, z.r, 0, TAU); ctx.stroke(); ctx.restore();
    }
    drawTethers(ctx, t);
    drawTeles(ctx, t);
    for (const b of s.blasts) if (b.x0 !== undefined) drawLob(ctx, b, t); else if (b.fall) drawFalling(ctx, b, t);
    ctx.globalAlpha = 0.7; drawHeroFx(ctx, t, true); ctx.globalAlpha = 1; drawHeroFx(ctx, t, false); // compétences du héros, visibles dans le noir
    ctx.restore();
  }
  function drawCast(ctx, m, t) {
    const c = m.cast, k = c.T ? 1 - c.t / c.T : 0;
    switch (c.kind) {
      case 'slam': teleCircle(ctx, c.x, c.y, c.r, c.T ? k : 1 - Math.max(0, c.t) / 0.9, EL_COL[c.el] || EL_COL.hit); break; // gardien : onde de choc
      case 'charge': // couloir de la charge (la flèche montre le sens) ; un gardien fauche toute sa largeur, derrière lui compris
        if (c.phase !== 0) break;
        if (m.boss) teleRect(ctx, m.x - Math.cos(c.a) * c.w / 2, m.y - Math.sin(c.a) * c.w / 2, c.a, c.len + c.w, c.w / 2, k, EL_COL[c.el] || EL_COL.hit, true);
        else teleRect(ctx, m.x, m.y, c.a, (c.len || 300) + m.r, c.w || m.r, c.T ? k : 1 - Math.max(0, c.t) / 0.7, c.fire ? EL_COL.fire : EL_COL.hit, true);
        break;
      // gardiens : anneau (à l'abri tout près de lui ou loin), souffle en cône, croix de couloirs, ligne vers sa cible
      case 'ring': teleRing(ctx, c.x, c.y, c.r0, c.r1, k, EL_COL[c.el] || EL_COL.hit); break;
      case 'gcone': teleCone(ctx, m.x, m.y, c.a, c.len, c.half, k, EL_COL[c.el] || EL_COL.hit); break;
      case 'gcross': for (let i = 0; i < 4; i++) teleRect(ctx, c.x, c.y, c.a + (i * Math.PI) / 2, c.len, c.w / 2, k, EL_COL[c.el] || EL_COL.hit); break;
      case 'line': teleRect(ctx, c.x, c.y, c.a, c.len, c.w / 2, k, EL_COL[c.el] || EL_COL.hit, true); break;
      case 'roar': { // cri de la phase 2 : il gonfle, des ondes partent de lui
        ctx.save(); ctx.globalAlpha = 0.35 + 0.4 * (1 - k); ctx.strokeStyle = '#ff8a2a'; ctx.lineWidth = 4;
        for (let j = 0; j < 2; j++) { const q = ((1 - k) * 2 + j * 0.5) % 1; ctx.beginPath(); ctx.ellipse(m.x, m.y, m.r * (1.2 + q * 2.4), m.r * (0.5 + q), 0, 0, TAU); ctx.stroke(); }
        ctx.restore(); break;
      }
      case 'channel': glowAt(ctx, m.x, m.y - m.r * 2.6, EL_COL[c.el] || '#ffd0a0', 26 + 10 * Math.sin(t * 20)); break; // il appelle la pluie de rochers
      case 'leap': teleCircle(ctx, c.x, c.y, c.r, k, EL_COL[c.el] || EL_COL.hit); break;
      case 'fuse': teleCircle(ctx, m.x, m.y, c.r, k, EL_COL.boom); break;
      case 'cone': teleCone(ctx, m.x, m.y, c.a, c.len, c.half, k, EL_COL.hit); break;
      case 'dig': if (c.phase === 2) teleCircle(ctx, c.x, c.y, c.r, 1 - c.t / c.T2, EL_COL.earth); break; // le sol tremble : il va sortir
      case 'beam': { // la sentinelle vise (trait fin qui suit sa cible), puis se fige : la ligne entière va être frappée
        const L = SH.beam.lock;
        if (c.t > L) {
          ctx.save(); ctx.globalAlpha = 0.45 + 0.35 * Math.sin(t * 20); ctx.strokeStyle = EL_COL.beam; ctx.lineWidth = 2; ctx.setLineDash([12, 8]); ctx.lineDashOffset = -t * 60;
          ctx.beginPath(); ctx.moveTo(m.x, m.y); ctx.lineTo(m.x + Math.cos(c.a) * c.len, m.y + Math.sin(c.a) * c.len); ctx.stroke(); ctx.restore();
        } else teleRect(ctx, m.x, m.y, c.a, c.len, c.w / 2 + 3, 1 - c.t / L, EL_COL.beam);
        break;
      }
      case 'cross': { // 4 tirs en croix (ou en X) : les lignes s'allument
        ctx.save(); ctx.globalAlpha = 0.3 + 0.55 * k; ctx.strokeStyle = EL_COL.frost; ctx.lineWidth = 3; ctx.setLineDash([8, 8]); ctx.lineDashOffset = -t * 40;
        for (let i = 0; i < 4; i++) { const a = c.a + (i * Math.PI) / 2; ctx.beginPath(); ctx.moveTo(m.x, m.y - m.r); ctx.lineTo(m.x + Math.cos(a) * 240, m.y - m.r + Math.sin(a) * 240); ctx.stroke(); }
        ctx.restore();
        break;
      }
      case 'blink': // une lueur annonce où il va réapparaître
        ctx.save(); ctx.globalAlpha = 0.3 + 0.6 * k; glowAt(ctx, c.x, c.y - 14, '#ffb05a', 16 + 18 * k);
        ctx.strokeStyle = '#ffd08a'; ctx.lineWidth = 2; ctx.setLineDash([4, 5]); ctx.beginPath(); ctx.ellipse(c.x, c.y + 2, 18, 7, 0, 0, TAU); ctx.stroke(); ctx.restore();
        break;
      case 'buff': { // le soutien appelle à l'aide : un anneau grandit autour de lui
        ctx.save(); ctx.globalAlpha = 0.25 + 0.5 * k; ctx.strokeStyle = c.buff === 'haste' ? '#7ff0ff' : '#ffd23a'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(m.x, m.y, BH.support.r * (0.15 + 0.85 * k), 0, TAU); ctx.stroke(); ctx.restore();
        break;
      }
    }
  }
  // zone d'une bombe, d'une boule de feu ou d'une coulée de lave (une toile ne blesse pas : cercle blanc)
  function drawBlastZone(ctx, b) {
    const k = 1 - b.t / b.T;
    if (b.dmg > 0) { teleCircle(ctx, b.x, b.y, b.r, k, EL_COL[b.el] || EL_COL.hit); return; }
    ctx.save(); ctx.globalAlpha = 0.45 + 0.45 * k; ctx.fillStyle = 'rgba(238,243,251,.14)'; ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, TAU); ctx.fill();
    ctx.strokeStyle = '#eef3fb'; ctx.lineWidth = 2.5; ctx.setLineDash([6, 6]); ctx.stroke(); ctx.restore();
  }
  // projectile lancé en cloche (bombe du gobelin, boule de feu de la salamandre, toile de l'araignée), avec son ombre au sol
  function drawLob(ctx, b, t) {
    const k = k01(1 - b.t / b.T), gx = b.x0 + (b.x - b.x0) * k, gy = b.y0 + (b.y - b.y0) * k, z = Math.sin(k * Math.PI) * (40 + Math.hypot(b.x - b.x0, b.y - b.y0) * 0.3);
    A.shadow(ctx, gx, gy, 9, 3.5);
    const y = gy - z;
    if (b.el === 'fire') { A.drawProjectile(ctx, 'fireball', gx, y, Math.atan2(b.y - b.y0, b.x - b.x0), t); return; }
    if (b.el === 'web') { A.circle(ctx, gx, y, 8, '#eef3fb', 2); ctx.save(); ctx.strokeStyle = '#a8b0c0'; ctx.lineWidth = 1; for (let i = 0; i < 3; i++) { const a = i + t * 4; ctx.beginPath(); ctx.moveTo(gx - Math.cos(a) * 7, y - Math.sin(a) * 7); ctx.lineTo(gx + Math.cos(a) * 7, y + Math.sin(a) * 7); ctx.stroke(); } ctx.restore(); return; }
    // bombe : boule noire, reflet, mèche qui crépite
    A.circle(ctx, gx, y, 8, '#2a2430', 2); A.circle(ctx, gx - 2.5, y - 2.5, 2.2, '#8a8094', 0.01);
    A.line(ctx, gx + 4, y - 6, gx + 7, y - 10, '#c8a060', 2);
    if (Math.floor(t * 20) % 2) { glowAt(ctx, gx + 8, y - 11, '#ffd23a', 7); A.circle(ctx, gx + 8, y - 11, 2, '#fff3a0', 0.01); }
  }
  // liens des sbires vers leur gardien (bleu : ils le protègent ; vert : ils le soignent, l'énergie file vers lui)
  function drawTethers(ctx, t) {
    const s = G.sim;
    for (const m of s.mobs) {
      if (!m.minion || m.dead) continue;
      const B = s.mobs.find((o) => o.i === m.master && !o.dead);
      if (!B) continue;
      const col = m.minion === 'shield' ? '#9fd8ff' : '#7fe07a', y0 = m.y - 16, y1 = B.y - (B.z || 0) - 30;
      ctx.save(); ctx.lineCap = 'round';
      ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(18,12,10,.35)'; ctx.beginPath(); ctx.moveTo(m.x, y0); ctx.lineTo(B.x, y1); ctx.stroke();
      ctx.lineWidth = 2.5; ctx.strokeStyle = col; ctx.setLineDash([8, 7]); ctx.lineDashOffset = -t * 40; ctx.stroke(); ctx.setLineDash([]);
      for (let j = 0; j < 3; j++) { const q = (t * 0.9 + j / 3) % 1; A.circle(ctx, m.x + (B.x - m.x) * q, y0 + (y1 - y0) * q, 3, col, 1); }
      ctx.restore();
    }
  }
  // chute annoncée par un gardien (rocher, glaçon, roche en fusion, poison) : l'objet tombe du ciel sur la zone marquée
  function drawFalling(ctx, b, t) {
    const k = 1 - b.t / b.T;
    if (k < 0.4) return;
    const q = (k - 0.4) / 0.6, y = b.y - (1 - q) * (1 - q) * 300, x = b.x;
    A.shadow(ctx, x, b.y + 1, 6 + 12 * q, 3 + 4 * q);
    ctx.save();
    if (b.el === 'frost') { A.poly(ctx, [x - 9, y - 30, x + 9, y - 30, x, y], '#bfe8ff', 2); ctx.fillStyle = '#ffffff'; ctx.fillRect(x - 4, y - 28, 3, 13); }
    else if (b.el === 'lava' || b.el === 'fire') {
      ctx.globalAlpha = 0.45; ctx.fillStyle = '#ffb04a'; ctx.fillRect(x - 4, y - 46, 8, 34); ctx.globalAlpha = 1;
      glowAt(ctx, x, y - 10, '#ff7a1a', 20); A.circle(ctx, x, y - 10, 11, '#5a2a1a', 2); A.circle(ctx, x - 3, y - 13, 5, '#ff7a1a', 0.01); A.circle(ctx, x + 4, y - 6, 2.5, '#ffd23f', 0.01);
    } else if (b.el === 'poison') { A.circle(ctx, x, y - 10, 10, '#7fd13b', 2); A.circle(ctx, x - 3, y - 13, 3, '#d8ff9a', 0.01); }
    else { A.poly(ctx, [x - 12, y - 6, x - 8, y - 18, x + 4, y - 22, x + 12, y - 12, x + 9, y - 2, x - 4, y], '#8a8278', 2); ctx.fillStyle = '#b8b0a4'; ctx.fillRect(x - 6, y - 16, 6, 4); }
    ctx.restore();
  }
  // flaque (feu, lave, poison : dégâts tant qu'on reste dedans) ou toile (ralentit)
  function drawHazard(ctx, z, t) {
    const born = k01((z.T - z.life) / 0.25), r = z.r * (0.6 + 0.4 * born), seed = (z.x * 7 + z.y * 13) % 97;
    ctx.save(); ctx.globalAlpha = k01(z.life / 0.8);
    if (z.web) {
      ctx.strokeStyle = 'rgba(238,243,251,.9)'; ctx.lineWidth = 1.6;
      for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU + seed; ctx.beginPath(); ctx.moveTo(z.x, z.y); ctx.lineTo(z.x + Math.cos(a) * r, z.y + Math.sin(a) * r); ctx.stroke(); }
      for (const f of [0.35, 0.65, 0.95]) {
        ctx.beginPath();
        for (let i = 0; i <= 8; i++) { const a = (i / 8) * TAU + seed, px = z.x + Math.cos(a) * r * f, py = z.y + Math.sin(a) * r * f; if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py); }
        ctx.stroke();
      }
    } else {
      const C = { fire: ['rgba(255,110,30,.36)', '#ff9a3a', '#ffe27a'], lava: ['rgba(220,50,15,.48)', '#ff5a1a', '#ffd23a'], poison: ['rgba(110,200,60,.36)', '#6fbf2e', '#d8ff9a'] }[z.el] || ['rgba(255,110,30,.36)', '#ff9a3a', '#ffe27a'];
      ctx.fillStyle = C[0]; ctx.beginPath(); ctx.arc(z.x, z.y, r, 0, TAU); ctx.fill();
      ctx.lineWidth = 2.5; ctx.strokeStyle = C[1]; ctx.stroke();
      const a0 = ctx.globalAlpha;
      for (let i = 0; i < 5; i++) { // petites flammes ou bulles qui crèvent
        const a = seed + i * 2.4, d = r * (0.2 + 0.55 * (((i * 37 + seed) % 10) / 10)), px = z.x + Math.cos(a) * d, py = z.y + Math.sin(a) * d;
        if (z.el === 'poison') { const ph = (t * 1.3 + i * 0.37) % 1; ctx.globalAlpha = a0 * (1 - ph); ctx.strokeStyle = C[2]; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(px, py - ph * 6, 2 + ph * 3, 0, TAU); ctx.stroke(); ctx.globalAlpha = a0; }
        else { const f = Math.sin(t * 9 + i * 1.7) * 2; A.poly(ctx, [px - 4, py, px, py - 9 - f, px + 4, py], C[1], 1); A.poly(ctx, [px - 2, py, px, py - 5 - f * 0.5, px + 2, py], C[2], 0.01); }
      }
    }
    ctx.restore();
  }
  // élite protectrice : les monstres dans ce cercle prennent moins de dégâts
  function drawProtAura(ctx, e, t) {
    ctx.save(); ctx.globalAlpha = 0.07; ctx.fillStyle = '#ffd23a'; ctx.beginPath(); ctx.arc(e.x, e.y, EM.protecteur.r, 0, TAU); ctx.fill();
    ctx.globalAlpha = 0.6; ctx.strokeStyle = '#ffd23a'; ctx.lineWidth = 2.5; ctx.setLineDash([10, 8]); ctx.lineDashOffset = -t * 20; ctx.stroke(); ctx.restore();
  }
  const isProtected = (m) => !!G.prot && m !== G.prot && !m.boss && Math.hypot(m.x - G.prot.x, m.y - G.prot.y) <= EM.protecteur.r;
  // comportement d'un monstre en quelques mots, avec son icône (aide, survol, « Ce qui t'attend »)
  const BEH_SHORT = { charge: 'charge', leap: 'bondit', bomb: 'explose', split: 'se divise', guard: 'bouclier de face', support: 'renforce les autres', burrow: 'creuse sous terre', skirmish: 'mord puis recule', rage: 'enrage', blink: 'se téléporte' };
  function behLabel(type) {
    const E = M.MOB_BEHAVIOR[type], B = E && BH[E.b];
    if (!B) return '';
    let w = BEH_SHORT[E.b] || B.name.toLowerCase();
    if (E.b === 'zone') w = ({ fire: 'flaques de feu', web: 'toiles collantes', lava: 'fait jaillir la lave' })[E.el] || 'flaques';
    else if (E.b === 'shooter') w = E.sh === 'lob' ? 'lance des bombes' : 'tire ' + SH[E.sh].name;
    else if (E.b === 'charge' && E.dive) w = 'pique sur toi';
    else if (E.b === 'leap' && E.el) w += ({ poison: ' (poison)', frost: ' (gel)' })[E.el] || '';
    else if (E.b === 'support') w = E.buff === 'haste' ? 'accélère les autres' : 'protège les autres';
    return `${B.icon} ${w}`;
  }
  // monstres de la zone par profondeur, avec leur comportement
  const mobLines = (k) => M.MODES[k].mobs.map((pool, i) => `${['👹 Salles 1-10', '👹 Salles 11-20', '👹 Salles 21 et plus'][i]} : ${pool.map((ty) => `${GD.MOBS[ty].name.toLowerCase()} (${behLabel(ty)})`).join(', ')}`);
  // gardiens de la zone (un par décor : salle 10, salle 20, puis salles 30, 40…) avec les icônes de leurs attaques
  const guardLine = (k) => `👑 Gardiens : ${M.MODES[k].bosses.map((b, i) => `${i < 2 ? `salle ${M.BOSS_EVERY * (i + 1)}` : `salles ${M.BOSS_EVERY * 3}, ${M.BOSS_EVERY * 4}…`} : ${GD.MOBS[b.type].name.toLowerCase()} (${M.GUARD.BOSSES[b.type].atk.map((a) => M.GUARD.ATTACKS[a].icon).join(' ')})`).join(' · ')} — à mi-vie, phase 2 et 2 sbires`;
  // gardien : ses attaques, sa phase 2 et ses sbires, en une phrase
  function guardText(type) {
    const GU = M.GUARD, D = GU.BOSSES[type], GA = GU.ATTACKS, P2 = (GD.MOBS[type] || {}).p2;
    if (!D) return '';
    const atk = (k) => `${GA[k].icon} ${GA[k].name}`;
    return `« ${D.title} » : ${D.atk.map(atk).join(', ')} ; à la moitié de ses PV, 💢 ${P2 ? P2.name : 'rage'} : plus rapide, ${atk(D.p2)} en plus, et 2 sbires (${GD.MOBS[D.minion].name.toLowerCase()}) qui le ${D.role === 'shield' ? '🔰 protègent' : '💚 soignent'} tant qu’ils vivent`;
  }
  const eliteLine = () => `⭐ Chaque élite a un atout : ${Object.values(EM).map((e) => `${e.icon} ${e.name} (${e.desc})`).join(', ')}`;

  function drawNode(ctx, n, t) {
    const pct = n.amt ? (100 * n.left) / n.amt : 0, sc = NODE_SC[n.k], sx = n.shake > 0 ? Math.sin(t * 90) * 3 : 0;
    if (n.gold && n.left > 0) { ctx.save(); ctx.globalAlpha = 0.55 + 0.2 * Math.sin(t * 4 + n.i); glowAt(ctx, n.x, n.y - 10, '#ffd23a', 34); ctx.restore(); }
    if (n.sap && n.left > 0) { ctx.save(); ctx.globalAlpha = 0.35 + 0.15 * Math.sin(t * 3 + n.i); glowAt(ctx, n.x, n.y - 30, '#ffc83a', 30); ctx.restore(); }
    ctx.save(); ctx.translate(n.x + sx, n.y + 8); ctx.scale(sc, sc); A.drawResNode(ctx, n.k, 0, 0, pct, t, n.i); ctx.restore();
    if (n.sap && n.left > 0) for (let i = 0; i < 2; i++) { const yy = ((t * 18 + i * 13 + n.i * 7) % 26); A.circle(ctx, n.x + 3 - i * 6, n.y - 22 + yy, 2.4, '#ffc83a', 1); }
    if (n.gb && !n.gbOut && n.left > 0 && Math.sin(t * 2 + n.i * 3) > 0.7) { ctx.fillStyle = '#fff3a0'; ctx.fillRect(n.x + 10, n.y - 30, 2, 6); ctx.fillRect(n.x + 8, n.y - 28, 6, 2); }
    const hv = G.sim.hv;
    if (hv && hv.node === n) { // récolte en cours : le point est entouré, le rocher se fend à chaque coup
      ctx.save(); ctx.strokeStyle = '#ffe27a'; ctx.lineWidth = 3; ctx.setLineDash([8, 5]); ctx.lineDashOffset = -t * 30;
      ctx.beginPath(); ctx.ellipse(n.x, n.y + 6, n.r + 14, (n.r + 14) * 0.5, 0, 0, TAU); ctx.stroke(); ctx.restore();
      if (hv.mode === 'mine') for (let i = 0; i < hv.scores.length; i++) { const a = -2.4 + i * 1.2; A.line(ctx, n.x, n.y - 12, n.x + Math.cos(a) * 18, n.y - 12 + Math.sin(a) * 14, OL, 2.2); }
    }
    if (n.gold && n.left > 0) for (let i = 0; i < 3; i++) { const a = t * 2 + i * 2.1 + n.i; ctx.fillStyle = '#fff6b0'; ctx.fillRect(n.x + Math.cos(a) * 22 - 1.5, n.y - 24 + Math.sin(a * 1.3) * 16 - 1.5, 3, 3); }
  }
  function drawDrop(ctx, d, t) {
    const bob = Math.sin(t * 4 + d.x * 0.1) * 2.5;
    A.shadow(ctx, d.x, d.y + 2, 10, 3.5);
    if (d.t) {
      const T = M.TROPHIES[d.t] || { icon: '?' };
      glowAt(ctx, d.x, d.y - 12 + bob, T.rare ? '#c9a0ff' : '#fff3c0', T.rare ? 20 : 14);
      ctx.font = `22px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#000'; ctx.fillText(T.icon, d.x, d.y - 12 + bob);
    } else { // tas de ressources (récompense)
      const cols = CHIPS[d.r] || CHIPS.pierre;
      for (let i = 0; i < 9; i++) A.circle(ctx, d.x - 16 + (i % 5) * 8 + (i >= 5 ? 4 : 0), d.y - (i >= 5 ? 8 : 0), 5.5, cols[i % cols.length], 1.4);
      txt(ctx, `×${d.n}`, d.x, d.y - 26 + bob, 13, '#ffffff');
    }
  }
  function drawCartU(ctx, t) {
    const s = G.sim, C = s.cart, run = state.run;
    drawTorch(ctx, C.x + 30, C.y - 2, t);
    A.drawCart(ctx, C.x, C.y, { skin: C.skin, fill: C.items.length / Math.max(1, run.cartCap), res: M.MODES[run.mode].res, t, moving: C.moving });
    if (X.nearCart(s) && !G.panel) {
      const y = C.y - 52 + Math.sin(t * 4) * 2;
      ctx.fillStyle = '#fff8e8'; rr(ctx, C.x - 13, y - 12, 26, 22, 6); ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = OL; ctx.stroke();
      txt(ctx, G.touchMode ? '🛒' : 'F', C.x, y, 14, '#120c0a', 'center', 0);
    }
  }
  // petite torche plantée à côté du seau / de la charrette (pour le repérer de loin)
  function drawTorch(ctx, x, y, t) {
    const f = Math.sin(t * 13) * 1.5 + Math.sin(t * 7.3) * 1;
    ctx.save(); ctx.globalAlpha = 0.55 + 0.1 * Math.sin(t * 9); glowAt(ctx, x, y - 26, '#ffb84a', 30 + f * 2); ctx.restore();
    A.shadow(ctx, x, y + 1, 5, 2);
    A.line(ctx, x, y, x, y - 20, '#6b4424', 3);
    A.rrect(ctx, x - 4, y - 24, 8, 6, 2, '#4a3828', 1.5);
    A.poly(ctx, [x - 5, y - 26, x, y - 40 - f, x + 5, y - 26], '#ff8a2a', 1.5);
    A.poly(ctx, [x - 2.5, y - 27, x, y - 34 - f * 0.6, x + 2.5, y - 27], '#ffe27a', 0.01);
  }
  function drawLeaving(ctx, t) {
    const L = G.leaving, run = state.run;
    L.t += 1 / 60; L.x += Math.cos(L.a) * 2.2; L.y += Math.sin(L.a) * 2.2;
    if (L.t > 1.4) { G.leaving = null; return; }
    ctx.save(); ctx.globalAlpha = Math.max(0, 1 - L.t / 1.4);
    A.drawCart(ctx, L.x, L.y, { skin: run.cart.skin, fill: 0.8, res: M.MODES[run.mode].res, t, moving: true });
    ctx.restore();
  }
  // repère au sol : vert sous les familiers, rouge sous les monstres (on les distingue d'un coup d'œil)
  function groundRing(ctx, x, y, rx, col, fill) {
    ctx.save(); ctx.fillStyle = fill; ctx.beginPath(); ctx.ellipse(x, y + 1, rx, rx * 0.38, 0, 0, TAU); ctx.fill();
    ctx.lineWidth = 4.5; ctx.strokeStyle = 'rgba(18,12,10,.55)'; ctx.stroke(); ctx.lineWidth = 2.5; ctx.strokeStyle = col; ctx.stroke(); ctx.restore();
  }
  const PET_COL = '#5cff7a';
  function drawPetU(ctx, p, t) {
    const info = ((state.pets && state.pets.list) || []).find((q) => q.id === p.id);
    const sx = p.hurt > 0 ? Math.sin(t * 80) * 3 : 0, sprite = GD.petSprite(p.kind), size = A.mobFit(sprite, 40, 54), stage = GD.petStage(info ? info.level : 1), alive = p.hp > 0;
    if (alive) groundRing(ctx, p.x, p.y, size * 1.25 + 4, PET_COL, 'rgba(92,255,122,.22)');
    A.drawPet(ctx, sprite, p.x + sx, p.y, { size, t: t + p.idx, facing: p._face || 0, stage, moving: !!p._mv, attack: p.swing > 0 ? 1 : 0, ko: !alive, ring: PET_COL });
    if (!alive) return;
    // 🐾 et barre de vie verte, toujours affichées (les monstres ont une barre rouge)
    const top = p.y - size * [1, 1.12, 1.25][stage] * (A.mobTop(sprite) || 2.2) - (stage === 2 ? 16 : 9);
    bar(ctx, p.x - 11, top - 3, 32, 7, p.hp / p.max, '#5cb84a');
    pawBadge(ctx, p.x - 19, top);
  }
  // petite pastille verte avec une patte blanche
  function pawBadge(ctx, x, y) {
    A.circle(ctx, x, y, 7.5, '#2fae4e', 2);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.ellipse(x, y + 1.9, 2.7, 2.1, 0, 0, TAU); ctx.fill();
    for (const [dx, dy] of [[-3.3, -1], [-1.2, -3.3], [1.2, -3.3], [3.3, -1]]) { ctx.beginPath(); ctx.arc(x + dx, y + dy, 1.2, 0, TAU); ctx.fill(); }
  }
  function drawMobU(ctx, m, t) {
    const h = G.sim.hero, size = mobSize(m), hh = Math.min(m.r * MOB_BOX(m)[0], size * (A.mobTop(m.type) || 2.2)), c = m.cast;
    if (m.under) { drawMound(ctx, m, t); return; } // sous terre : une bosse de terre file vers sa cible
    const z = m.z || 0, sx = m.hit > 0 ? Math.sin(t * 90) * 2.5 : 0;
    ctx.save();
    if (m.phase && c && c.T) ctx.globalAlpha = k01(c.t / c.T); // téléportation : il s'efface
    if (z > 0) A.shadow(ctx, m.x, m.y + 1, size * 1.1 * (1 - z / 160), size * 0.38 * (1 - z / 160)); // en l'air : son ombre au sol
    else if (!m.elite && !m.boss) groundRing(ctx, m.x, m.y, size * 1.15 + 2, 'rgba(240,60,45,.9)', 'rgba(220,40,30,.2)');
    if (m.chillT > 0 && !(m.frozen > 0) && !z) { // ralenti par le blizzard : givre bleu à ses pieds
      ctx.save(); ctx.strokeStyle = 'rgba(120,200,255,.95)'; ctx.lineWidth = 3; ctx.setLineDash([5, 4]);
      ctx.beginPath(); ctx.ellipse(m.x, m.y + 1, size * 1.3 + 4, (size * 1.3 + 4) * 0.4, 0, 0, TAU); ctx.stroke(); ctx.restore();
    }
    if (m.boss && m.intro > 0) { ctx.save(); ctx.globalAlpha = 0.35 + 0.25 * Math.sin(t * 9); glowAt(ctx, m.x, m.y - hh * 0.45, '#ff3d2a', hh * 0.9); ctx.restore(); } // il s'éveille
    if (m.boss && m.p2 && !z) { // phase 2 : cercle de rage
      const p = 0.5 + 0.5 * Math.sin(t * 8);
      ctx.save(); ctx.strokeStyle = `rgba(255,122,30,${0.55 + 0.4 * p})`; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.ellipse(m.x, m.y + 1, m.r * (1.6 + 0.15 * p), m.r * (0.6 + 0.05 * p), 0, 0, TAU); ctx.stroke(); ctx.restore();
    }
    let sc = 1;
    if (c && c.kind === 'fuse') { // mèche allumée : il gonfle et clignote de plus en plus vite
      const k = 1 - c.t / c.T;
      sc = 1 + 0.3 * k + 0.04 * Math.sin(t * 40);
      if (Math.sin(t * (10 + 30 * k)) > 0) glowAt(ctx, m.x, m.y - size * 0.8, '#ff5a3a', size * 1.7);
    }
    // il regarde sa cible ; le blindé et le monstre qui prépare une charge, un cône ou un rayon regardent où ils vont frapper
    const aim = c && c.a !== undefined && (c.kind === 'charge' || c.kind === 'cone' || c.kind === 'beam') ? c.a : m.beh === 'guard' ? m.face : null;
    const facing = aim !== null ? (Math.cos(aim) < 0 ? Math.PI : 0) : h.x < m.x ? Math.PI : 0;
    ctx.translate(m.x + sx, m.y - z);
    if (sc !== 1) ctx.scale(sc, sc);
    A.drawMob(ctx, m.type, 0, 0, { size, t: t * (m.aggro ? 1 : 0.5) + (m.i + 1) * 0.37 + (m.reinf ? 0.5 : 0), facing, elite: m.elite, boss: m.boss, attack: m.act > 0 || m.wind > 0 || (c && c.kind !== 'dig') ? 1 : 0, frozen: m.frozen > 0, noShadow: z > 0 });
    ctx.restore();
    if (m.boss && G.minN) {
      if (G.minN.shield) { // ses protecteurs : une bulle dorée qui l'enveloppe
        ctx.save(); ctx.globalAlpha = 0.16 + 0.06 * G.minN.shield + 0.06 * Math.sin(t * 5); ctx.fillStyle = '#ffe9a0';
        ctx.beginPath(); ctx.ellipse(m.x, m.y - z - hh * 0.45, size * 1.5, hh * 0.62, 0, 0, TAU); ctx.fill();
        ctx.globalAlpha = 0.8; ctx.strokeStyle = '#9fd8ff'; ctx.lineWidth = 2.5; ctx.setLineDash([10, 6]); ctx.lineDashOffset = -t * 20; ctx.stroke(); ctx.restore();
      }
      if (G.minN.heal && m.hp < m.max) for (let i = 0; i < 4; i++) { // ses soigneurs : des croix vertes qui montent
        const q = (t * 0.8 + i * 0.25) % 1, sx2 = m.x + Math.sin(i * 2.3 + t) * size * 0.8, sy2 = m.y - z - hh * (0.2 + q * 0.9);
        ctx.save(); ctx.globalAlpha = 1 - q; ctx.fillStyle = '#7fe07a'; ctx.fillRect(sx2 - 1.5, sy2 - 5, 3, 10); ctx.fillRect(sx2 - 5, sy2 - 1.5, 10, 3); ctx.restore();
      }
    }
    // bouclier d'un soutien : une bulle bleue
    if (m.shieldHp > 0) {
      ctx.save(); ctx.globalAlpha = 0.22 + 0.08 * Math.sin(t * 6); ctx.fillStyle = '#9fd8ff'; ctx.beginPath(); ctx.arc(m.x, m.y - z - size * 0.75, size * 1.25, 0, TAU); ctx.fill();
      ctx.globalAlpha = 0.85; ctx.strokeStyle = '#d8f0ff'; ctx.lineWidth = 2; ctx.stroke(); ctx.restore();
    }
    // blindé : son bouclier couvre l'avant (il frappe fort, puis reste exposé un instant : 💢)
    if (m.beh === 'guard' && !(m.openT > 0)) {
      const cy = m.y - size * 0.6, R = size * 1.3, F = BH.guard.front;
      ctx.save(); ctx.lineCap = 'round';
      ctx.lineWidth = 8; ctx.strokeStyle = OL; ctx.beginPath(); ctx.arc(m.x, cy, R, m.face - F, m.face + F); ctx.stroke();
      ctx.lineWidth = 4.5; ctx.strokeStyle = '#c8d4e0'; ctx.stroke();
      for (const d of [-0.6, 0, 0.6]) { const a = m.face + d * F; A.circle(ctx, m.x + Math.cos(a) * R, cy + Math.sin(a) * R, 2.2, '#f2c14e', 1); }
      ctx.restore();
    }
    // hâte : petites traînées derrière lui
    if (m.hasteT > 0 && !m.dead) { ctx.save(); ctx.globalAlpha = 0.6; ctx.strokeStyle = '#7ff0ff'; ctx.lineWidth = 2; const dx = h.x < m.x ? 1 : -1; for (let i = 0; i < 3; i++) { const yy = m.y - z - size * (0.3 + i * 0.35), o = (t * 60 + i * 9) % 14; ctx.beginPath(); ctx.moveTo(m.x + dx * (size * 0.9 + o), yy); ctx.lineTo(m.x + dx * (size * 0.9 + o + 10), yy); ctx.stroke(); } ctx.restore(); }
    const headY = m.y - z - hh - 8;
    if (m.elite && !m.boss) {
      const E = EM[m.emod];
      txt(ctx, (E ? E.icon + ' ' : '') + m.name, m.x, headY - 12, 12, '#f2c14e');
      bar(ctx, m.x - 30, headY - 4, 60, 8, m.hp / m.max, '#f2c14e');
      if (m.shieldHp > 0) bar(ctx, m.x - 30, headY - 9, 60, 4, m.shieldHp / Math.max(1, m.max * BH.support.shield), '#9fd8ff');
    } else if (!m.boss && (m.hp < m.max || m.shieldHp > 0)) {
      bar(ctx, m.x - 17, headY, 34, 6, m.hp / m.max, '#e2504c');
      if (m.shieldHp > 0) bar(ctx, m.x - 17, headY - 5, 34, 4, m.shieldHp / Math.max(1, m.max * BH.support.shield), '#9fd8ff');
    }
    const st = [m.stun > 0 ? '💫' : '', m.frozen > 0 ? '❄️' : '', m.pdot ? (m.pdot.k === 'burn' ? '🔥' : '☠️') : '', m.mark > 0 ? '🎯' : '',
      m.hasteT > 0 ? '⚡' : '', m.rage ? '😡' : '', m.openT > 0 ? '💢' : '', isProtected(m) ? '🛡️' : '', m.minion === 'shield' ? '🔰' : m.minion === 'heal' ? '💚' : ''].filter(Boolean).join('');
    if (st) { ctx.font = `13px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#000'; ctx.fillText(st, m.x, headY - (m.elite ? 26 : 10)); }
    if (m.wind > 0) txt(ctx, '!', m.x + m.r + 6, headY + 4, 24, '#ff4a3a');
    // survol : ce que fait ce monstre (et l'atout de l'élite)
    if (G.hover && G.hover.m === m && !m.boss) {
      const E = EM[m.emod], lab = [m.child ? '' : behLabel(m.type), E ? `${E.icon} ${E.name} : ${E.desc}` : ''].filter(Boolean).join(' · ');
      if (lab) txt(ctx, lab, m.x, m.y + 24, 12, '#fff3c0');
    }
  }
  // fouisseur sous terre : une bosse de terre qui avance (elle tremble avant qu'il ne sorte)
  function drawMound(ctx, m, t) {
    const w = Math.max(18, m.r * 1.7), shake = m.cast && m.cast.phase === 2 ? Math.sin(t * 70) * 2 : 0, x = m.x + shake;
    if (Math.sin(t * 9 + m.i) > 0.6) { ctx.fillStyle = '#8a5a30'; ctx.fillRect(x - w - 4 + ((t * 40) % 8), m.y - 4, 3, 3); ctx.fillRect(x + w - ((t * 30) % 8), m.y - 6, 3, 3); } // terre projetée
    ctx.save();
    ctx.fillStyle = '#6e4a2c'; ctx.beginPath(); ctx.ellipse(x, m.y, w, w * 0.5, 0, 0, TAU); ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = OL; ctx.stroke();
    ctx.fillStyle = '#9a6a3c'; ctx.beginPath(); ctx.ellipse(x - w * 0.2, m.y - w * 0.14, w * 0.5, w * 0.2, 0, 0, TAU); ctx.fill();
    for (let i = 0; i < 3; i++) A.circle(ctx, x - w * 0.6 + i * w * 0.55, m.y + w * 0.12 - (i % 2) * 3, 2, '#5a3a22', 0.8);
    ctx.restore();
  }
  function drawHeroU(ctx, t) {
    const s = G.sim, h = s.hero, me = window.PlayerApp && window.PlayerApp.me();
    if (h.dead) { A.drawGrave(ctx, h.x, h.y, t); return; }
    const perfect = h.shieldUp && s.t - h.shieldAt <= M.SHIELD.parryWindow;
    const look = me ? { cls: me.cls, look: me.look, gear: window.PlayerApp.myGear(), cos: window.PlayerApp.myCos(), t, scale: 1.2, weaponPx: s.weapon.px } : null;
    const spin = (x, y, rot, sq) => { const cy = y - 26; ctx.translate(x, cy); ctx.rotate(rot); ctx.scale(1, sq); ctx.translate(-x, -cy); };
    // invulnérabilité (roulade) : lueur et anneau au sol qui se vide avec le temps restant
    if (h.invT > 0) {
      const k = h.invT / M.ROLL.invuln;
      ctx.save(); ctx.globalAlpha = 0.28 + 0.14 * Math.sin(t * 12); glowAt(ctx, h.x, h.y - 26, '#9fe8ff', 36); ctx.restore();
      ctx.save(); ctx.lineCap = 'round';
      ctx.lineWidth = 6; ctx.strokeStyle = 'rgba(18,12,10,.45)'; ctx.beginPath(); ctx.ellipse(h.x, h.y + 3, 24, 10, 0, -Math.PI / 2, -Math.PI / 2 + TAU * k); ctx.stroke();
      ctx.lineWidth = 3; ctx.strokeStyle = '#bff0ff'; ctx.stroke(); ctx.restore();
    }
    // silhouettes laissées par le bond
    if (look) for (const g of G.trail) { ctx.save(); ctx.globalAlpha = g.a; spin(g.x, g.y, g.rot, 0.85); A.drawHero(ctx, g.x, g.y, { ...look, facing: g.face, moving: true }); ctx.restore(); }
    ctx.save();
    if (h.iframes > 0 && Math.floor(t * 30) % 2) ctx.globalAlpha = 0.55;
    if (h.rollT > 0) { const k = 1 - h.rollT / M.ROLL.dash; spin(h.x, h.y, k * TAU * (h.rollDx >= 0 ? 1 : -1), 0.8 + 0.2 * Math.cos(k * TAU)); }
    if (s.hidden) ctx.globalAlpha *= 0.6; // caché dans un buisson
    const chop = s.hv && G.hvFlash && G.hvFlash.t < 0.15; // coup de pioche / de hache
    const spinning = h.spinT > 0, bent = h.charge !== null; // moulinet : il tourne sur lui-même ; tir chargé : arc bandé
    if (look) A.drawHero(ctx, h.x, h.y, { ...look, weaponCol: s.weapon.tint, facing: h.rollT > 0 ? Math.atan2(h.rollDy, h.rollDx) : spinning ? t * 16 : h.face, moving: h.moving, attack: h.swing > 0 || chop || spinning || bent ? 0.3 : 0 });
    else A.circle(ctx, h.x, h.y - 20, 14, '#f2c14e', 2);
    ctx.restore();
    if (bent) { // arc bandé : la ligne de visée s'allonge et dore quand il est plein
      const k = Math.min(1, h.charge / s.sk.full), a = h.face, L = 90 + 170 * k, cx = h.x + Math.cos(a) * 18, cy = h.y - 18 + Math.sin(a) * 18;
      ctx.save(); ctx.globalAlpha = 0.35 + 0.45 * k; ctx.setLineDash([8, 6]); ctx.lineDashOffset = -t * 40; ctx.lineCap = 'round';
      ctx.lineWidth = 2 + 2 * k; ctx.strokeStyle = k >= 1 ? '#ffd23a' : '#fff3c0'; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(h.x + Math.cos(a) * L, h.y - 18 + Math.sin(a) * L); ctx.stroke();
      ctx.setLineDash([]); ctx.globalAlpha = k >= 1 ? 0.45 + 0.2 * Math.sin(t * 14) : 0.25 * k; glowAt(ctx, cx, cy, '#ffd23a', 14 + 10 * k); ctx.restore();
    }
    if (h.invT > 0) for (let i = 0; i < 3; i++) { const a = t * 5 + (i * TAU) / 3, sx = h.x + Math.cos(a) * 20, sy = h.y - 30 + Math.sin(a) * 26; ctx.fillStyle = '#ffffff'; ctx.fillRect(sx - 1, sy - 4, 2, 8); ctx.fillRect(sx - 4, sy - 1, 8, 2); }
    // bouclier levé : arc devant le héros (doré pendant la fenêtre de parade parfaite)
    if (h.shieldUp) {
      const k = h.shield / Math.max(1, h.shieldMax), cy = h.y - 22;
      ctx.save();
      ctx.globalAlpha = 0.18 + 0.2 * k; ctx.fillStyle = perfect ? '#ffe9a0' : '#9fd8ff'; ctx.beginPath(); ctx.arc(h.x, cy, 34, 0, TAU); ctx.fill();
      ctx.globalAlpha = 1; ctx.lineCap = 'round';
      ctx.lineWidth = 9; ctx.strokeStyle = OL; ctx.beginPath(); ctx.arc(h.x, cy, 34, h.face - 0.9, h.face + 0.9); ctx.stroke();
      ctx.lineWidth = 5.5; ctx.strokeStyle = perfect ? '#ffd23a' : '#7fd0ff'; ctx.stroke();
      ctx.restore();
    }
    if (h.dot) { ctx.font = `13px ${FONT}`; ctx.textAlign = 'center'; ctx.fillStyle = '#000'; ctx.fillText(h.dot.k === 'burn' ? '🔥' : '☠️', h.x + 16, h.y - 62); }
    const slow = (s.webbed ? '🕸️' : '') + (h.slowT > 0 ? '🐌' : ''); // ralenti (gel, rayon) ou englué (toile)
    if (slow) { ctx.font = `13px ${FONT}`; ctx.textAlign = 'center'; ctx.fillStyle = '#000'; ctx.fillText(slow, h.x - 16, h.y - 62); }
  }

  // compétence lancée (E) : effet et son selon l'arme
  function skillFx(e) {
    switch (e.kind) {
      case 'seisme': puff(e.x + Math.cos(e.a) * 30, e.y + Math.sin(e.a) * 30, '#c9a070', 12); G.shake = Math.max(G.shake, 9); Sound.play('slam'); break;
      case 'moulinet': Sound.play('skill'); break;
      case 'percee': Sound.play('roll'); Sound.play('swing', 0.02); break;
      case 'ombre': puff(e.x, e.y - 16, '#4a3a6a', 12); Sound.play('skill'); break;
      case 'moisson': G.fx.push({ k: 'ring', x: e.x, y: e.y, r: e.r, t: 0, life: 0.5, col: '#c8f0a8', fill: true }); G.fx.push({ k: 'slash', x: e.x, y: e.y - 18, a: 0, reach: e.r * 1.2, arc: Math.PI, t: 0, life: 0.3 }); G.shake = Math.max(G.shake, 5); Sound.play('skill'); break;
      case 'pluie': Sound.play('shoot'); break;
      case 'explosif': Sound.play('shoot'); G.shake = Math.max(G.shake, 2); break;
      case 'tircharge': Sound.play('shoot'); if (e.k >= 1) { floatTxt(G.sim.hero.x, G.sim.hero.y - 74, 'Tir parfait !', '#ffd23a', 16, 0.7); G.shake = Math.max(G.shake, 4); } break;
      case 'nova': G.fx.push({ k: 'ring', x: e.x, y: e.y, r: e.r, t: 0, life: 0.45, col: '#c9a8ff', fill: true }); G.shake = Math.max(G.shake, 5); Sound.play('skill'); break;
      case 'blizzard': puff(e.x, e.y - 10, '#eef6ff', 12); Sound.play('skill'); break;
      case 'meteore': Sound.play('skill'); break;
      default: G.fx.push({ k: 'ring', x: e.x, y: e.y, r: e.r || 95, t: 0, life: 0.45, col: '#ffffff', fill: true }); G.shake = Math.max(G.shake, 5); Sound.play('skill'); // tourbillon
    }
  }
  /* Zones des compétences du héros (s.heroFx) : couleurs dorées / bleutées, jamais le rouge des attaques des monstres.
   * ground : au sol (sous les corps) ; sinon dans les airs (flèches, flocons, météore qui tombe). */
  function drawHeroFx(ctx, t, ground) {
    const s = G.sim;
    for (const f of s.heroFx) {
      ctx.save();
      if (f.k === 'quake' && ground) { // onde du séisme : un front de poussière et des fissures
        const a0 = f.a - f.half, a1 = f.a + f.half, d0 = Math.max(0, f.d - 34);
        ctx.globalAlpha = 0.55; ctx.fillStyle = '#d8b880'; ctx.beginPath(); ctx.arc(f.x, f.y, f.d, a0, a1); ctx.arc(f.x, f.y, d0, a1, a0, true); ctx.closePath(); ctx.fill();
        ctx.globalAlpha = 0.9; ctx.strokeStyle = '#5a3a1e'; ctx.lineWidth = 3; ctx.lineCap = 'round';
        for (let i = -2; i <= 2; i++) { const a = f.a + (i / 2) * f.half * 0.8; ctx.beginPath(); ctx.moveTo(f.x, f.y); ctx.lineTo(f.x + Math.cos(a + 0.1) * f.d * 0.5, f.y + Math.sin(a + 0.1) * f.d * 0.5); ctx.lineTo(f.x + Math.cos(a) * f.d, f.y + Math.sin(a) * f.d); ctx.stroke(); }
      } else if (f.k === 'rain') {
        const on = f.t >= 0;
        if (ground) heroZone(ctx, f.x, f.y, f.r, on ? 1 : k01(1 + f.t / 0.35), '#ffd96a', t);
        else if (on) for (let i = 0; i < 7; i++) { // flèches qui tombent
          const ph = (t * 3.2 + i * 0.37) % 1, a = i * 2.4 + Math.floor(t * 3.2 + i * 0.37) * 1.7, r = f.r * (0.2 + 0.75 * ((i * 0.61) % 1));
          const x = f.x + Math.cos(a) * r, y = f.y + Math.sin(a) * r * 0.8, z = (1 - ph) * 140;
          ctx.globalAlpha = 0.9; A.line(ctx, x, y - z - 18, x, y - z, OL, 3.2); A.line(ctx, x, y - z - 18, x, y - z, '#f2e6c8', 1.6);
        }
      } else if (f.k === 'blizzard') {
        const fade = k01(Math.min(f.t * 4, (f.dur - f.t) * 3));
        if (ground) { ctx.globalAlpha = fade; heroZone(ctx, f.x, f.y, f.r, 1, '#bfe6ff', t); }
        else for (let i = 0; i < 18; i++) { // flocons qui tourbillonnent (cernés : lisibles aussi sur l'herbe claire)
          const a = t * (1.4 + (i % 3) * 0.3) + i * 0.9, r = f.r * (0.15 + 0.8 * ((i * 0.37) % 1)), x = Math.round(f.x + Math.cos(a) * r), y = Math.round(f.y + Math.sin(a) * r * 0.75 - 10 - (i % 4) * 6);
          ctx.globalAlpha = 0.9 * fade; ctx.fillStyle = 'rgba(18,12,10,.45)'; ctx.fillRect(x - 3, y - 3, 6, 6);
          ctx.fillStyle = '#ffffff'; ctx.fillRect(x - 2, y - 2, 4, 4); ctx.fillStyle = '#7cc4ff'; ctx.fillRect(x - 1, y - 1, 2, 2);
        }
      } else if (f.k === 'meteor') {
        const k = 1 - f.t / f.T;
        if (ground) heroZone(ctx, f.x, f.y, f.r, k, '#ff9a3a', t, true);
        else { // le météore tombe en biais, de plus en plus gros
          const z = (1 - k) * 420, x = f.x - (1 - k) * 160, y = f.y - z, rr = 10 + 14 * k;
          ctx.globalAlpha = 0.5; glowAt(ctx, x, y, '#ffb04a', rr * 2.2); ctx.globalAlpha = 1;
          A.line(ctx, x, y, x - 40 * (1 - k * 0.5), y - 70 * (1 - k * 0.5), '#ff8a2a', 6);
          A.circle(ctx, x, y, rr, '#7a3a22', 2.5); A.circle(ctx, x - rr * 0.3, y - rr * 0.3, rr * 0.45, '#ff9a3a', 0.01);
        }
      }
      ctx.restore();
    }
  }
  // zone d'une compétence du héros : disque coloré, contour pointillé qui tourne ; k : remplissage (météore : annonce)
  function heroZone(ctx, x, y, r, k, col, t, tele) {
    ctx.save();
    ctx.globalAlpha *= 0.22; ctx.fillStyle = col; ctx.beginPath(); ctx.ellipse(x, y, r, r * 0.8, 0, 0, TAU); ctx.fill();
    if (tele) { ctx.globalAlpha /= 0.22; ctx.globalAlpha *= 0.4; ctx.beginPath(); ctx.ellipse(x, y, r * k01(k), r * k01(k) * 0.8, 0, 0, TAU); ctx.fill(); }
    ctx.restore(); ctx.save();
    ctx.lineWidth = 4.5; ctx.strokeStyle = 'rgba(18,12,10,.4)'; ctx.beginPath(); ctx.ellipse(x, y, r, r * 0.8, 0, 0, TAU); ctx.stroke();
    ctx.setLineDash([10, 7]); ctx.lineDashOffset = -t * 30; ctx.lineWidth = 2.5; ctx.strokeStyle = tele && k >= 0.8 ? '#ffffff' : col; ctx.stroke();
    ctx.restore();
  }
  function drawEffects(ctx, t, dt) {
    for (let i = G.fx.length - 1; i >= 0; i--) {
      const f = G.fx[i];
      f.t += dt;
      if (f.t > f.life) { G.fx.splice(i, 1); continue; }
      const k = f.t / f.life;
      ctx.save();
      if (f.k === 'ring') {
        const r = f.r * (0.35 + 0.65 * Math.min(1, k * 1.4));
        if (f.fill) { ctx.globalAlpha = 0.25 * (1 - k); ctx.fillStyle = f.col; ctx.beginPath(); ctx.arc(f.x, f.y, r, 0, TAU); ctx.fill(); }
        ctx.globalAlpha = 1 - k; ctx.strokeStyle = f.col; ctx.lineWidth = 2 + 6 * (1 - k); ctx.beginPath(); ctx.arc(f.x, f.y, r, 0, TAU); ctx.stroke();
      } else if (f.k === 'slash') { // coup d'arme : arc blanc qui balaie devant le héros
        const arc = Math.min(3, f.arc || M.HERO.meleeArc), a0 = f.a - arc, a1 = a0 + 2 * arc * Math.min(1, k * 1.8);
        ctx.globalAlpha = 1 - k * 0.8; ctx.lineCap = 'round';
        ctx.lineWidth = 10; ctx.strokeStyle = 'rgba(18,12,10,.55)'; ctx.beginPath(); ctx.arc(f.x, f.y, (f.reach || M.HERO.meleeRange) * 0.72, a0, a1); ctx.stroke();
        ctx.lineWidth = 6; ctx.strokeStyle = '#ffffff'; ctx.stroke();
      } else if (f.k === 'fall') { // arbre abattu : le tronc s'abat vers la visée, puis s'efface dans les feuilles
        const k2 = Math.min(1, f.t / 0.3), L2 = f.len * k2, ex = f.x + Math.cos(f.a) * L2, ey = f.y + Math.sin(f.a) * L2 - 10;
        ctx.globalAlpha = f.t < 0.6 ? 1 : Math.max(0, 1 - (f.t - 0.6) / 0.4);
        ctx.lineCap = 'round'; ctx.lineWidth = 16; ctx.strokeStyle = OL; ctx.beginPath(); ctx.moveTo(f.x, f.y - 10); ctx.lineTo(ex, ey); ctx.stroke();
        ctx.lineWidth = 11; ctx.strokeStyle = '#8a5a30'; ctx.stroke();
        A.circle(ctx, ex, ey, 20 * (0.5 + 0.5 * k2), '#e8902e', 2.5); A.circle(ctx, ex - 8, ey - 6, 10 * k2, '#f2b04a', 0.01);
        if (k2 >= 1 && !f.done) { f.done = true; puff(ex, ey + 10, '#e8902e', f.soft ? 6 : 16); for (let i = 0; i < 8; i++) puff(f.x + Math.cos(f.a) * f.len * (i / 8), f.y + Math.sin(f.a) * f.len * (i / 8), '#c9b28a', 1); }
      } else if (f.k === 'rockfx') { // éboulement : nuage de poussière
        ctx.globalAlpha = (1 - k) * 0.6; ctx.fillStyle = '#c9c0b0'; ctx.beginPath(); ctx.ellipse(f.x, f.y, f.r * (0.6 + k * 0.6), f.r * 0.45 * (0.6 + k * 0.6), 0, 0, TAU); ctx.fill();
      } else if (f.k === 'cone') { // grosse frappe du blindé
        ctx.globalAlpha = 0.55 * (1 - k); ctx.fillStyle = f.col || '#ffd0a0'; ctx.beginPath(); ctx.moveTo(f.x, f.y); ctx.arc(f.x, f.y, f.len * (0.6 + 0.4 * k), f.a - f.half, f.a + f.half); ctx.closePath(); ctx.fill();
      } else if (f.k === 'beam') { // rayon de la sentinelle
        const ex = f.x + Math.cos(f.a) * f.len, ey = f.y + Math.sin(f.a) * f.len;
        ctx.globalAlpha = 1 - k; ctx.lineCap = 'round';
        ctx.lineWidth = f.w * 2.2 * (1 - k) + 4; ctx.strokeStyle = '#a86aff'; ctx.beginPath(); ctx.moveTo(f.x, f.y); ctx.lineTo(ex, ey); ctx.stroke();
        ctx.lineWidth = f.w * (1 - k) + 2; ctx.strokeStyle = '#ffffff'; ctx.stroke();
      } else if (f.k === 'links') { // renfort d'un soutien : un lien vers chaque monstre renforcé
        ctx.globalAlpha = 1 - k; ctx.strokeStyle = f.col; ctx.lineWidth = 3; ctx.setLineDash([6, 5]);
        for (const [x, y] of f.to) { ctx.beginPath(); ctx.moveTo(f.x, f.y - 20); ctx.lineTo(x, y - 20); ctx.stroke(); }
        ctx.setLineDash([]);
        for (const [x, y] of f.to) { ctx.beginPath(); ctx.arc(x, y - 20, 10 + 12 * k, 0, TAU); ctx.stroke(); }
      } else if (f.k === 'lane') { // couloir frappé par un gardien (croix, racines, jet) : bande colorée qui s'efface
        ctx.translate(f.x, f.y); ctx.rotate(f.a);
        ctx.globalAlpha = 0.6 * (1 - k); ctx.fillStyle = f.col; ctx.fillRect(0, -f.w / 2, f.len, f.w);
        ctx.globalAlpha = 1 - k; ctx.fillStyle = '#ffffff'; ctx.fillRect(0, -f.w * 0.15 * (1 - k), f.len * Math.min(1, k * 3), f.w * 0.3 * (1 - k));
      } else if (f.k === 'annulus') { // anneau frappé autour d'un gardien
        ctx.globalAlpha = 0.55 * (1 - k); ctx.fillStyle = f.col; ctx.beginPath(); ctx.arc(f.x, f.y, f.r1, 0, TAU); ctx.arc(f.x, f.y, f.r0, 0, TAU, true); ctx.fill();
        ctx.globalAlpha = 1 - k; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(f.x, f.y, f.r0 + (f.r1 - f.r0) * k, 0, TAU); ctx.stroke();
      } else if (f.k === 'shock') { // cri d'un gardien : trois ondes qui s'élargissent
        for (let j = 0; j < 3; j++) {
          const kk = k * 1.5 - j * 0.2;
          if (kk <= 0 || kk >= 1) continue;
          ctx.globalAlpha = 1 - kk; ctx.strokeStyle = f.col; ctx.lineWidth = 6 * (1 - kk) + 1;
          ctx.beginPath(); ctx.ellipse(f.x, f.y - 20, f.r * kk, f.r * kk * 0.62, 0, 0, TAU); ctx.stroke();
        }
      } else if (f.k === 'whirl') { // moulinet : deux arcs qui tournent autour du héros
        ctx.globalAlpha = 1 - k; ctx.lineCap = 'round';
        for (let j = 0; j < 2; j++) { const a0 = k * TAU * 1.2 + j * Math.PI; ctx.lineWidth = 9; ctx.strokeStyle = 'rgba(18,12,10,.5)'; ctx.beginPath(); ctx.ellipse(f.x, f.y, f.r * 0.8, f.r * 0.55, 0, a0, a0 + 2); ctx.stroke(); ctx.lineWidth = 5; ctx.strokeStyle = '#ffffff'; ctx.stroke(); }
      } else if (f.k === 'streak') { // saut de l'ombre : trait violet entre les deux positions
        ctx.globalAlpha = 1 - k; ctx.lineCap = 'round'; ctx.lineWidth = 8 * (1 - k) + 2; ctx.strokeStyle = f.col;
        ctx.beginPath(); ctx.moveTo(f.x0, f.y0); ctx.lineTo(f.x, f.y); ctx.stroke();
      } else if (f.k === 'arrowfall') { // pluie de flèches : une flèche plantée
        ctx.globalAlpha = 1 - k * 0.5; A.line(ctx, f.x, f.y - 16 * (1 - k), f.x, f.y, OL, 3); A.line(ctx, f.x, f.y - 16 * (1 - k), f.x, f.y, '#f2e6c8', 1.5);
        if (k < 0.3) puff(f.x, f.y, '#d8c8a8', 1);
      } else if (f.k === 'parry') {
        ctx.globalAlpha = 1 - k; ctx.strokeStyle = '#ffd23a'; ctx.lineWidth = 4;
        for (let j = 0; j < 8; j++) { const a = (j / 8) * TAU, r0 = 18 + k * 20, r1 = 30 + k * 34; ctx.beginPath(); ctx.moveTo(f.x + Math.cos(a) * r0, f.y + Math.sin(a) * r0); ctx.lineTo(f.x + Math.cos(a) * r1, f.y + Math.sin(a) * r1); ctx.stroke(); }
        glowAt(ctx, f.x, f.y, '#ffe9a0', 30 * (1 - k) + 6);
      }
      ctx.restore();
    }
    // éclats (avec une hauteur simulée : ils sautent puis retombent)
    for (let i = G.parts.length - 1; i >= 0; i--) {
      const p = G.parts[i];
      p.t += dt;
      if (p.t > p.life) { G.parts.splice(i, 1); continue; }
      p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.float) p.z += p.vz * dt;
      else { p.vz -= 900 * dt; p.z += p.vz * dt; if (p.z < 0) { p.z = 0; p.vz *= -0.35; p.vx *= 0.6; p.vy *= 0.6; } }
      ctx.globalAlpha = Math.max(0, Math.min(1, (p.life - p.t) * 3)) * (p.soft ? 0.7 : 1);
      ctx.fillStyle = p.c;
      if (p.round) { ctx.beginPath(); ctx.arc(p.x, p.y - p.z, p.s / 2 + 0.5, 0, TAU); ctx.fill(); if (!p.soft) { ctx.strokeStyle = OL; ctx.lineWidth = 1; ctx.stroke(); } }
      else { ctx.fillRect(p.x - p.s / 2, p.y - p.z - p.s / 2, p.s, p.s); ctx.strokeStyle = OL; ctx.lineWidth = 1; ctx.strokeRect(p.x - p.s / 2, p.y - p.z - p.s / 2, p.s, p.s); }
    }
    ctx.globalAlpha = 1;
    // nombres et textes flottants
    for (let i = G.floats.length - 1; i >= 0; i--) {
      const f = G.floats[i];
      f.t += dt;
      if (f.t > f.life) { G.floats.splice(i, 1); continue; }
      ctx.globalAlpha = Math.max(0, Math.min(1, (f.life - f.t) * 3));
      txt(ctx, f.s, f.x, f.y - f.t * 38, f.size, f.c);
    }
    ctx.globalAlpha = 1;
  }

  // barre du gardien en haut : nom et surnom, phase, encoche à la moitié des PV (phase 2), effet de ses sbires
  function drawBossBar(ctx, B, t) {
    const GU = M.GUARD, D = GU.BOSSES[B.type] || {}, P2 = (GD.MOBS[B.type] || {}).p2, w = 330, x = AW / 2 - w / 2, y = 46;
    const n = G.minN || { shield: 0, heal: 0 }, tip = n.shield ? `🔰 ×${n.shield} : il subit −${Math.round(GU.shield * n.shield * 100)} % de dégâts` : n.heal ? `💚 ×${n.heal} : il regagne ${String(+(GU.heal * n.heal * 100).toFixed(1)).replace('.', ',')} % de PV par seconde` : '';
    box(ctx, x - 10, y - 3, w + 20, tip ? 56 : 42);
    const name = `👑 ${B.name}`, ph = B.p2 ? `💢 ${P2 ? P2.name : 'Phase 2'}` : 'Phase 1', free = w - textW(ctx, name, 14) - textW(ctx, ph, 12) - 18;
    txt(ctx, name, x, y + 8, 14, '#ffd0c0', 'left');
    if (D.title && textW(ctx, `· ${D.title}`, 11) <= free) txt(ctx, `· ${D.title}`, x + textW(ctx, name, 14) + 6, y + 8, 11, '#c8c0d8', 'left');
    txt(ctx, ph, x + w, y + 8, 12, B.p2 ? (Math.sin(t * 6) > 0 ? '#ffb070' : '#ff8a2a') : '#e8e0f0', 'right');
    bar(ctx, x, y + 17, w, 16, B.hp / B.max, B.p2 ? '#ff8a2a' : '#e2504c', `${Math.ceil(B.hp)} / ${B.max}`);
    const nx = Math.round(x + 2 + (w - 4) * GU.AT); // encoche : la phase 2
    ctx.fillStyle = OL; ctx.fillRect(nx - 1.5, y + 14, 3, 22); ctx.fillStyle = B.p2 ? '#ffb070' : '#ffffff'; ctx.fillRect(nx - 0.5, y + 16, 1, 18);
    if (tip) txt(ctx, tip, AW / 2, y + 44, 12, n.shield ? '#9fd8ff' : '#7fe07a');
    const T = G.bossTip; // conseil quand ses sbires arrivent
    if (T) { const age = G.t - T.at; if (age > T.life || !(n.shield || n.heal)) G.bossTip = null; else { const a = Math.min(1, (T.life - age) * 2); ctx.save(); ctx.globalAlpha = a; const tw = textW(ctx, T.s, 14) + 24; box(ctx, AW / 2 - tw / 2, y + 58, tw, 26); txt(ctx, T.s, AW / 2, y + 71, 14, T.col); ctx.restore(); } }
  }
  function drawHud(ctx, t) {
    const s = G.sim, h = s.hero, room = G.room, RT = GD.miniRoomInfo(G.mode, room.type), run = state.run;
    if (!run) return;
    // en haut à gauche : salle (numéro + type), PV, bouclier, potions, compétence, sac
    box(ctx, 10, 10, 300, 112);
    txt(ctx, `Salle ${G.roomNo}`, 22, 29, 19, '#f2c14e', 'left');
    txt(ctx, `${RT.icon} ${RT.name}`, 30 + textW(ctx, `Salle ${G.roomNo}`, 19), 29, 15, room.type === 'gardien' ? '#ff9a8a' : room.type === 'elite' ? '#f2c14e' : room.type === 'riche' ? '#ffe9a0' : room.type === 'repos' ? '#9fffd6' : '#ffffff', 'left');
    bar(ctx, 20, 42, 280, 18, h.hp / h.max, h.hp / h.max > 0.4 ? '#5cb84a' : '#e2504c', `${Math.ceil(h.hp)} / ${h.max} PV`);
    bar(ctx, 20, 64, 280, 14, h.broken > 0 ? 0 : h.shield / Math.max(1, h.shieldMax), h.shieldUp ? '#bfe8ff' : '#5ab4f0', h.broken > 0 ? `Bouclier brisé (${Math.ceil(h.broken)} s)` : `Bouclier ${Math.round(h.shield)} / ${h.shieldMax}`);
    bar(ctx, 20, 81, 280, 11, h.stamina / h.staminaMax, h.sprinting ? '#ffe27a' : h.stamina >= M.ROLL.cost ? '#e8c46a' : '#a8884a');
    const rx = 22 + 276 * Math.min(1, M.ROLL.cost / h.staminaMax); // repère : endurance d'une roulade
    ctx.fillStyle = OL; ctx.fillRect(rx - 1.5, 80, 3, 13); ctx.fillStyle = '#ffffff'; ctx.fillRect(rx - 0.5, 82, 1, 9);
    txt(ctx, `Endurance ${Math.round(h.stamina)} / ${h.staminaMax}`, 294, 87, 9, '#ffffff', 'right', 2.5);
    let x = 22;
    const item = (s1, col) => { txt(ctx, s1, x, 108, 14, col, 'left'); x += textW(ctx, s1, 14) + 16; };
    item(`🧪 ${s.potions} (A)`, s.potions ? '#ffffff' : '#9a90a8');
    const SK = s.sk, bent = h.charge !== null; // arc bandé : la charge en %
    item(`${SK.icon} ${bent ? `${Math.round(Math.min(1, h.charge / SK.full) * 100)} %` : h.skillCd > 0 ? Math.ceil(h.skillCd) + ' s' : `${SK.name} (E)`}`, bent ? (h.charge >= SK.full ? '#ffd23a' : '#ffe9a0') : h.skillCd > 0 ? '#b8b0c8' : '#ffe9a0');
    item(`🎒 ${s.bag.length} / ${s.bagCap}`, s.bag.length >= s.bagCap ? '#ff9a8a' : '#ffffff');
    // en haut au centre : la sortie (et les renforts)
    let msg, col = '#ffffff';
    if (s.exitOpen) {
      const left = X.reinfAfter(G.roomNo) - s.t;
      if (room.boss < 0 && !room.noReinf && left <= 0) { msg = '⚠️ Renforts en approche !'; col = '#ffb0a0'; }
      else if (room.boss < 0 && !room.noReinf && left <= 10) { msg = `⚠️ Renforts dans ${Math.ceil(left)} s`; col = '#ffd0a0'; }
      else { msg = room.exit.kind === 'hole' ? '➡️ Cavité ouverte : saute dedans !' : '➡️ Passage ouvert !'; col = '#b8ffb0'; }
    } else if (room.boss >= 0) msg = room.type === 'gardien' ? '👑 Vaincs le gardien pour ouvrir la sortie' : '⚔️ Vaincs l’élite pour ouvrir la sortie';
    else msg = `⏳ Sortie dans ${Math.max(1, Math.ceil(s.exitAt - s.t))} s`;
    if (room.festival && !s.festivalOver) { msg = `🎪 Festival : encore ${Math.max(0, Math.ceil(room.festival - s.t))} s pour cueillir !`; col = '#ffe066'; }
    else if (room.lanes && !s.exitOpen) { msg = '🛤️ Gare aux wagonnets ! La sortie est de l’autre côté'; col = '#ffd0a0'; }
    else if (room.merchant && !s.exitOpen) { msg = `🧙 Le marchand t’attend (${G.touchMode ? '🛒' : 'F'} à côté de lui)`; col = '#ffe9a0'; }
    const mw = textW(ctx, msg, 15) + 28;
    box(ctx, AW / 2 - mw / 2, 10, mw, 30);
    txt(ctx, msg, AW / 2, 26, 15, col);
    // barre du gardien
    const B = room.boss >= 0 ? s.mobs[0] : null;
    if (B && !B.dead && B.boss) drawBossBar(ctx, B, t);
    // en haut à droite : seau / charrette et familiers
    const C = s.cart, cw = cartWord(run.cart.skin), pets = s.pets;
    const bh = 54 + pets.length * 20;
    box(ctx, AW - 250, 10, 240, bh);
    txt(ctx, `${cw.icon} ${cw.name} ${C ? C.items.length : 0} / ${run.cartCap}`, AW - 238, 29, 15, '#ffffff', 'left');
    const sub = C && C.here ? (X.nearCart(s) ? (G.touchMode ? '🛒 : ouvrir' : 'F : ouvrir') : 'quelque part dans la salle') : `parti${run.cart.skin === 'seau' ? '' : 'e'} · retour salle ${run.cart.back}`;
    txt(ctx, sub, AW - 238, 49, 12, C && C.here ? '#c8c0d8' : '#ffd0a0', 'left');
    pets.forEach((p, i) => {
      const y = 70 + i * 20;
      txt(ctx, `🐾 ${p.name}`, AW - 238, y, 12, p.hp > 0 ? '#ffffff' : '#9a90a8', 'left');
      if (p.hp > 0) bar(ctx, AW - 120, y - 6, 100, 12, p.hp / p.max, '#5cb84a', `${p.hp}/${p.max}`);
      else txt(ctx, 'K.-O.', AW - 70, y, 12, '#9a90a8');
    });
    // réserve d'air (salles profondes de la caverne)
    if (s.airMax) {
      const low = s.air < 15;
      box(ctx, 10, 126, 300, 26);
      bar(ctx, 20, 132, 280, 14, s.air / s.airMax, low ? (Math.sin(G.t * 10) > 0 ? '#ff6a5a' : '#ffb0a0') : '#7fd0ff', s.air > 0 ? `🫧 Air : ${Math.ceil(s.air)} s` : '🫧 Plus d’air ! Trouve la sortie');
    }
    if (s.hidden) txt(ctx, '🍃 Caché', h.x, h.y - 84, 14, '#b8ffb0');
    drawHarvestUI(ctx, t);
    // aide des commandes au début de la première salle
    if (G.roomNo === 1 && G.roomT < 15 && !G.panel && !s.hv) {
      const hint = G.touchMode ? 'Joystick : bouger · touche la scène ou ⚔️ : attaquer · touche un point de récolte : mini-jeu · 🔰 : bouclier · ✨ : compétence'
        : 'ZQSD : bouger · Maj : sprint · Espace : roulade · clic : attaquer · clic sur un point de récolte : mini-jeu · clic droit : bouclier · E : compétence · F : seau';
      ctx.save(); ctx.globalAlpha = Math.min(1, (15 - G.roomT) / 2);
      const w2 = textW(ctx, hint, 13) + 24;
      box(ctx, AW / 2 - w2 / 2, AH - 44, w2, 28); txt(ctx, hint, AW / 2, AH - 30, 13, '#ffffff');
      ctx.restore();
    }
  }

  /* ============================== Zones et événements ============================== */
  // voies des wagonnets fous
  function drawRails(ctx) {
    for (const L of G.room.lanes) {
      ctx.fillStyle = 'rgba(40,26,16,.45)'; ctx.fillRect(L.x - 24, 0, 48, AH);
      for (let y = 6; y < AH; y += 24) A.rrect(ctx, L.x - 19, y, 38, 7, 2, '#6b4a2a', 1.2);
      A.line(ctx, L.x - 10, 0, L.x - 10, AH, '#b0b8c4', 3); A.line(ctx, L.x + 10, 0, L.x + 10, AH, '#b0b8c4', 3);
    }
  }
  // un wagonnet va surgir : ⚠️ au bout de la voie
  function drawCartWarn(ctx, t) {
    const s = G.sim;
    for (const L of G.room.lanes) {
      const now = X.cartsAt(L, s.t).filter((y) => y > -40 && y < AH + 40).length, soon = X.cartsAt(L, s.t + 0.9).filter((y) => y > -40 && y < AH + 40).length;
      if (soon > now && Math.sin(t * 14) > -0.3) txt(ctx, '⚠️', L.x, L.dir > 0 ? 64 : AH - 24, 20, '#ffd23a', 'center', 0);
    }
  }
  function drawTrap(ctx, tp) {
    ctx.save(); ctx.translate(tp.x, tp.y);
    A.shadow(ctx, 0, 2, 13, 4);
    if (tp.armed) { // mâchoires ouvertes
      ctx.lineWidth = 3; ctx.strokeStyle = OL; ctx.beginPath(); ctx.ellipse(0, 0, 13, 6, 0, 0, TAU); ctx.stroke();
      ctx.lineWidth = 2; ctx.strokeStyle = '#9aa3ae'; ctx.stroke();
      ctx.fillStyle = '#d8dde3'; for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU; ctx.fillRect(Math.cos(a) * 9 - 1, Math.sin(a) * 4 - 2, 2, 3); }
      A.circle(ctx, 0, 0, 3, '#6b7480', 1.2);
    } else { A.line(ctx, -12, 0, 12, 0, OL, 4); A.line(ctx, -12, 0, 12, 0, '#9aa3ae', 2); }
    ctx.restore();
  }
  function drawLantern(ctx, l, t) {
    const f = Math.sin(t * 11 + l.k) * 1.2;
    if (l.lit) { ctx.save(); ctx.globalAlpha = 0.5 + 0.1 * Math.sin(t * 7 + l.k); glowAt(ctx, l.x, l.y - 18, '#ffb84a', 34 + f * 2); ctx.restore(); }
    A.shadow(ctx, l.x, l.y + 1, 7, 2.5);
    A.rrect(ctx, l.x - 6, l.y - 4, 12, 5, 2, '#5a5a62', 1.5);
    A.rrect(ctx, l.x - 6, l.y - 22, 12, 18, 3, l.lit ? '#ffd76a' : '#3a3440', 2);
    A.line(ctx, l.x - 6, l.y - 13, l.x + 6, l.y - 13, '#2a2430', 1.2);
    A.line(ctx, l.x, l.y - 26, l.x, l.y - 22, OL, 2);
    if (l.lit) A.poly(ctx, [l.x - 2.5, l.y - 8, l.x, l.y - 17 - f, l.x + 2.5, l.y - 8], '#ff8a2a', 1);
  }
  function drawBush(ctx, b, t) {
    const inside = G.sim.hidden && Math.hypot(G.sim.hero.x - b.x, G.sim.hero.y - b.y) < b.r;
    ctx.save(); if (inside) ctx.globalAlpha = 0.55;
    A.shadow(ctx, b.x, b.y + 6, b.r, b.r * 0.35);
    const g = '#2f6b2a', sw = Math.sin(t * 1.2 + b.k) * 1.5;
    for (const [dx, dy, r] of [[-18, -6, 20], [18, -6, 20], [0, -18, 24], [-8, 2, 16], [10, 2, 16]]) A.circle(ctx, b.x + dx + sw * (dy < -10 ? 1 : 0), b.y + dy, r, dy < -10 ? '#3f8a35' : g, 2.5);
    for (let i = 0; i < 4; i++) A.circle(ctx, b.x - 14 + i * 9, b.y - 14 + (i % 2) * 8, 2.5, '#7fc24a', 0.01);
    ctx.restore();
  }
  function drawHive(ctx, hv, t) {
    const sx = hv.shake > 0 ? Math.sin(t * 80) * 2.5 : 0, x = hv.x + sx, y = hv.y;
    A.shadow(ctx, x, y + 3, 16, 5);
    A.line(ctx, x, y, x, y - 14, '#6b4424', 4);
    if (hv.broken) { // ruche brisée : deux moitiés et du miel qui coule
      A.poly(ctx, [x - 18, y - 12, x - 4, y - 38, x - 2, y - 12], '#c98a2a', 2); A.poly(ctx, [x + 2, y - 12, x + 6, y - 34, x + 18, y - 12], '#c98a2a', 2);
      A.circle(ctx, x, y - 10, 4, '#ffb02e', 1.2);
      return;
    }
    ctx.save(); ctx.beginPath(); ctx.ellipse(x, y - 28, 17, 20, 0, 0, TAU); ctx.fillStyle = '#f2b23a'; ctx.fill(); ctx.lineWidth = 2.5; ctx.strokeStyle = OL; ctx.stroke();
    ctx.clip(); ctx.fillStyle = '#c98a2a'; for (const yy of [-40, -30, -20]) ctx.fillRect(x - 20, y + yy, 40, 3); ctx.restore();
    A.circle(ctx, x, y - 18, 4, '#3a2410', 1.2);
    for (let i = 0; i < 4; i++) { const a = t * 3 + i * 1.6; ctx.fillStyle = '#ffd23a'; ctx.fillRect(x + Math.cos(a) * 24 - 1.5, y - 30 + Math.sin(a * 1.4) * 14 - 1.5, 3, 3); ctx.fillStyle = OL; ctx.fillRect(x + Math.cos(a) * 24 - 0.5, y - 30 + Math.sin(a * 1.4) * 14 - 1.5, 1, 3); }
  }
  function drawSwarm(ctx, w, t) {
    ctx.save(); ctx.globalAlpha = Math.min(1, w.t);
    for (let i = 0; i < 16; i++) {
      const a = t * (4 + (i % 3)) + i * 2.3, r = 6 + (i % 5) * 4, bx = w.x + Math.cos(a) * r, by = w.y + Math.sin(a * 1.3) * r * 0.7;
      ctx.fillStyle = '#ffd23a'; ctx.fillRect(bx - 2, by - 1.5, 4, 3); ctx.fillStyle = OL; ctx.fillRect(bx - 0.5, by - 1.5, 1, 3);
      ctx.fillStyle = 'rgba(255,255,255,.7)'; ctx.fillRect(bx - 1, by - 3, 2, 1.5);
    }
    ctx.restore();
  }
  function drawRabbit(ctx, rb, t) {
    A.drawPet(ctx, 'pet_rabbit', rb.x, rb.y, { size: A.mobFit('pet_rabbit', 30, 34), t: t * 1.6, facing: rb.face || 0, moving: rb.state !== 'steal' });
    if (rb.carry > 0) txt(ctx, `${resIcon('baies')}×${rb.carry}`, rb.x, rb.y - 40, 12, '#ffffff');
  }
  const MERCHANT_LOOK = { cape: 5, skin: 1, hair: 6, hairStyle: 2, eyes: 1, nose: 4, mouth: 1 };
  function drawMerchant(ctx, Mc, t) {
    const near = X.nearMerchant(G.sim) && !G.panel;
    A.drawHero(ctx, Mc.x, Mc.y - 4, { cls: 'habitant', look: MERCHANT_LOOK, t, scale: 1.15, facing: G.sim.hero.x < Mc.x ? Math.PI : 0, moving: false });
    // étal : auvent rayé et comptoir chargé de marchandises
    A.line(ctx, Mc.x - 32, Mc.y - 46, Mc.x - 32, Mc.y + 6, '#5e3a1f', 3); A.line(ctx, Mc.x + 32, Mc.y - 46, Mc.x + 32, Mc.y + 6, '#5e3a1f', 3);
    for (let i = 0; i < 4; i++) A.rrect(ctx, Mc.x - 36 + i * 18, Mc.y - 58, 18, 13, 2, i % 2 ? '#fff3d6' : '#d94a4a', 1.5);
    A.rrect(ctx, Mc.x - 34, Mc.y - 6, 68, 16, 3, '#8a5a30', 2);
    for (const [dx, c2] of [[-22, '#7fd13b'], [-8, '#b066ff'], [6, '#ffd23a'], [20, '#5a4fd6']]) A.circle(ctx, Mc.x + dx, Mc.y - 9, 4, c2, 1.2);
    if (near) { const y = Mc.y - 76 + Math.sin(t * 4) * 2; ctx.fillStyle = '#fff8e8'; rr(ctx, Mc.x - 46, y - 12, 92, 22, 6); ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = OL; ctx.stroke(); txt(ctx, G.touchMode ? '🛒 : échanger' : 'F : échanger', Mc.x, y, 13, '#120c0a', 'center', 0); }
  }
  function drawBunting(ctx, t) {
    for (const [y0, x0, x1] of [[150, 60, 460], [150, 500, 900]]) {
      ctx.strokeStyle = '#6b4424'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x0, y0); ctx.quadraticCurveTo((x0 + x1) / 2, y0 + 30, x1, y0); ctx.stroke();
      const cols = ['#e2504c', '#ffd23a', '#5ab4f0', '#5cb84a', '#ff9fd0'];
      for (let i = 0; i < 12; i++) {
        const u = (i + 0.5) / 12, x = x0 + (x1 - x0) * u, y = y0 + 30 * 2 * u * (1 - u) * 2 * 0.5 + Math.sin(t * 2 + i) * 1.5;
        A.poly(ctx, [x - 8, y, x + 8, y, x, y + 16], cols[i % cols.length], 1.5);
      }
    }
  }
  // forêt : zone où l'arbre va tomber (vers la souris, sinon à l'opposé du héros)
  function drawFallAim(ctx, n, t) {
    const a = X.fallAngle(G.sim, n), F = HVC.foret.fall;
    ctx.save(); ctx.translate(n.x, n.y); ctx.rotate(a);
    ctx.globalAlpha = 0.22 + 0.1 * Math.sin(t * 6); ctx.fillStyle = '#ff9a3a'; ctx.fillRect(0, -F.w, F.len, F.w * 2);
    ctx.globalAlpha = 0.9; ctx.strokeStyle = '#ffd27a'; ctx.lineWidth = 2.5; ctx.setLineDash([9, 6]); ctx.strokeRect(0, -F.w, F.len, F.w * 2);
    ctx.setLineDash([]); A.poly(ctx, [F.len, -F.w - 8, F.len + 26, 0, F.len, F.w + 8], '#ffd27a', 2);
    ctx.restore();
  }

  /* ============================== Mini-jeux de récolte ============================== */
  // panneau de la zone (le même rectangle sert au dessin et aux clics)
  const hvRect = (mode) => (mode === 'champ' ? { x: AW / 2 - 170, y: AH / 2 - 160, w: 340, h: 270 } : { x: AW / 2 - 215, y: AH - 136, w: 430, h: 110 });
  // bouton « ✖ Arrêter » de la récolte, au-dessus du coin droit du panneau
  const stopRect = (r) => ({ x: r.x + r.w - 104, y: r.y - 36, w: 104, h: 30 });
  const inStop = (mx, my) => { const hv = G && G.sim && G.sim.hv; if (!hv) return false; const b = stopRect(hvRect(hv.mode)); return mx >= b.x && mx <= b.x + b.w && my >= b.y && my <= b.y + b.h; };
  const bushRect = (r) => ({ x: r.x + 34, y: r.y + 46, w: r.w - 68, h: r.h - 96 });
  function champSlotAt(mx, my) {
    const B = bushRect(hvRect('champ'));
    let best = -1, bd = 40;
    X.BERRY_SLOTS.forEach(([u, v], i) => { const d = Math.hypot(mx - (B.x + u * B.w), my - (B.y + v * B.h)); if (d < bd) { bd = d; best = i; } });
    return best;
  }
  const scoreCol = (q) => (q >= 1 ? '#ffd23a' : q > 0 ? '#7fe07a' : '#ff6a5a');
  function drawHarvestUI(ctx, t) {
    const s = G.sim, hv = s.hv;
    if (G.hvFlash) G.hvFlash.t += 1 / 60;
    if (G.hvMsg) G.hvMsg.t += 1 / 60;
    if (!hv || G.panel) return;
    const r = hvRect(hv.mode), keysTxt = G.touchMode ? '' : ' · Espace : tout lâcher';
    box(ctx, r.x, r.y, r.w, r.h);
    { // bouton « ✖ Arrêter » (clic ou toucher : la récolte s'arrête, sans roulade)
      const b = stopRect(r), over = !G.touchMode && inStop(G.mouse.x, G.mouse.y);
      ctx.fillStyle = over ? '#ff8a7a' : '#e8604f'; rr(ctx, b.x, b.y, b.w, b.h, 8); ctx.fill(); ctx.lineWidth = 2.5; ctx.strokeStyle = OL; ctx.stroke();
      txt(ctx, '✖ Arrêter', b.x + b.w / 2, b.y + b.h / 2 + 1, 15, '#ffffff');
    }
    if (hv.mode === 'mine') {
      txt(ctx, '⛏️ Frappe quand le curseur passe dans le vert', r.x + 16, r.y + 18, 15, '#ffe9a0', 'left');
      for (let i = 0; i < hv.total; i++) A.circle(ctx, r.x + r.w - 72 + i * 24, r.y + 18, 8, i < hv.scores.length ? scoreCol(hv.scores[i]) : '#4a4050', 2);
      const P = hv.pass, bx = r.x + 20, by = r.y + 38, bw = r.w - 40, bh = 30;
      ctx.fillStyle = '#2a1f2b'; rr(ctx, bx, by, bw, bh, 8); ctx.fill(); ctx.lineWidth = 2.5; ctx.strokeStyle = OL; ctx.stroke();
      ctx.fillStyle = '#4f9e3a'; ctx.fillRect(bx + (P.c - P.good) * bw, by + 3, 2 * P.good * bw, bh - 6);
      ctx.fillStyle = '#ffd23a'; ctx.fillRect(bx + (P.c - P.perfect) * bw, by + 3, 2 * P.perfect * bw, bh - 6);
      if (P.pause <= 0) {
        const cx = bx + X.mineCursor(hv) * bw;
        ctx.fillStyle = OL; ctx.fillRect(cx - 4, by - 6, 8, bh + 12); ctx.fillStyle = '#ffffff'; ctx.fillRect(cx - 2, by - 4, 4, bh + 8);
        A.poly(ctx, [cx - 8, by - 14, cx + 8, by - 14, cx, by - 4], '#ffffff', 2);
      } else if (G.hvFlash) txt(ctx, G.hvFlash.q >= 1 ? 'PARFAIT !' : G.hvFlash.q > 0 ? 'Bien !' : 'Raté…', r.x + r.w / 2, by + bh / 2, 20, scoreCol(G.hvFlash.q));
      txt(ctx, `${G.touchMode ? 'Touche l’écran ou ⚔️' : 'Clic gauche, Q ou D'} au bon moment · centre doré : coup parfait${keysTxt}`, r.x + r.w / 2, r.y + r.h - 16, 12, '#ffffff');
    } else if (hv.mode === 'foret') {
      txt(ctx, `🪓 Frappe en rythme : ◀ ${G.touchMode ? 'gauche de l’écran' : 'Q / clic gauche'} · ▶ ${G.touchMode ? 'droite' : 'D / clic droit'}`, r.x + 16, r.y + 18, 14, '#ffe9a0', 'left');
      const ty = r.y + 58, hx = r.x + 78, pps = 260;
      A.line(ctx, r.x + 20, ty, r.x + r.w - 20, ty, '#6b5a70', 4);
      ctx.save(); ctx.globalAlpha = 0.35; ctx.fillStyle = '#7fe07a'; ctx.fillRect(hx - hv.win * pps, ty - 22, 2 * hv.win * pps, 44); ctx.fillStyle = '#ffd23a'; ctx.fillRect(hx - hv.pwin * pps, ty - 22, 2 * hv.pwin * pps, 44); ctx.restore();
      A.circle(ctx, hx, ty, 22, 'rgba(255,255,255,.08)', 3);
      for (const b of hv.beats) {
        const x = hx + (b.t - hv.t) * pps;
        if (x < r.x + 14 || x > r.x + r.w - 14) continue;
        const done = b.score !== null;
        ctx.save(); if (done) ctx.globalAlpha = 0.45;
        A.circle(ctx, x, ty, 16, done ? scoreCol(b.score) : b.side === 'L' ? '#7fd0ff' : '#ffb05a', 2.5);
        txt(ctx, b.side === 'L' ? '◀' : '▶', x, ty + 1, 16, '#120c0a', 'center', 0);
        ctx.restore();
      }
      txt(ctx, `L’arbre tombera vers ta souris et écrasera les monstres${keysTxt}`, r.x + r.w / 2, r.y + r.h - 14, 12, '#ffffff');
    } else {
      txt(ctx, '🫐 Cueille les baies mûres !', r.x + 16, r.y + 20, 16, '#ffe9a0', 'left');
      if (hv.combo >= 2) txt(ctx, `Combo ×${hv.combo}`, r.x + r.w - 16, r.y + 20, 15, '#ffe066', 'right');
      const B = bushRect(r);
      for (const [dx, dy, rr2, c2] of [[0.25, 0.55, 0.3, '#3f8a35'], [0.75, 0.55, 0.3, '#3f8a35'], [0.5, 0.4, 0.38, '#4f9e3a'], [0.5, 0.72, 0.3, '#3f8a35']]) A.circle(ctx, B.x + dx * B.w, B.y + dy * B.h, rr2 * B.h, c2, 2.5);
      for (const b of hv.berries) {
        if (b.slot < 0 || b.gone || b.picked) continue;
        const [u, v] = X.BERRY_SLOTS[b.slot], age = hv.t - b.at, life = hv.life * (b.kind === 'gold' ? 0.7 : 1), k = Math.min(1, age / 0.12), fade = Math.min(1, (life - age) / 0.25);
        const x = B.x + u * B.w, y = B.y + v * B.h;
        ctx.save(); ctx.globalAlpha = Math.max(0.15, fade);
        if (b.kind === 'gold') glowAt(ctx, x, y, '#ffd23a', 28);
        A.circle(ctx, x, y, 17 * k, { ripe: '#5a4fd6', green: '#8fd06a', poison: '#2a1030', gold: '#ffd23a' }[b.kind], 2.5);
        A.circle(ctx, x - 5 * k, y - 5 * k, 4.5 * k, b.kind === 'poison' ? '#6a3a7a' : 'rgba(255,255,255,.7)', 0.01);
        if (b.kind === 'poison') txt(ctx, '☠', x, y + 1, 15, '#e8d8f0', 'center', 0);
        // baies à cueillir : un anneau montre le temps qu'il leur reste
        if (b.kind === 'ripe' || b.kind === 'gold') {
          ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(255,255,255,.85)';
          ctx.beginPath(); ctx.arc(x, y, 22 * k, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0, (life - age) / life)); ctx.stroke();
        }
        if (!G.touchMode) txt(ctx, String(b.slot + 1), x + 17, y - 17, 11, '#ffffff', 'center', 2);
        ctx.restore();
      }
      bar(ctx, r.x + 20, r.y + r.h - 42, r.w - 40, 10, 1 - hv.t / hv.dur, '#7fd0ff');
      if (G.hvMsg && G.hvMsg.t < 0.7) txt(ctx, G.hvMsg.s, r.x + r.w / 2, r.y + 46, 18, G.hvMsg.c);
      txt(ctx, `${G.touchMode ? 'Touche' : 'Clic (ou 1-8) :'} les violettes et les dorées${keysTxt}`, r.x + r.w / 2, r.y + r.h - 24, 12, '#ffffff');
      txt(ctx, 'pas les vertes (pas mûres) ni les noires (empoisonnées)', r.x + r.w / 2, r.y + r.h - 9, 11, '#ffd0a0');
    }
  }

  /* ============================== Minuteurs ============================== */
  // Œufs en incubation
  setInterval(() => {
    const eggs = state && state.pets && state.pets.eggs;
    if (!eggs || !eggs.length) return;
    for (const e of eggs) {
      if (e.readyIn <= 0) continue;
      e.readyIn = Math.max(0, e.readyIn - 1000);
      const tm = document.querySelector(`[data-egg-timer="${e.id}"]`);
      if (tm) tm.textContent = e.readyIn > 0 ? `Éclosion dans ${fmtMs(e.readyIn)}` : 'Prêt à éclore !';
      if (e.readyIn <= 0) {
        const bt = document.querySelector(`[data-egg-btn="${e.id}"]`); if (bt) bt.disabled = false;
        const cv = document.querySelector(`[data-egg="${e.id}"]`); if (cv) cv.dataset.ready = '1';
        Sound.play('gain');
      }
    }
  }, 1000);
  // Énergie (au camp seulement : pendant une expédition, la page n'est pas redessinée)
  setInterval(() => {
    if (!state || state.nextIn === null) return;
    state.nextIn -= 1000;
    if (state.nextIn <= 0) { if (!state.run || state.run.state === 'over') load(); return; }
    const tm = $('#miniTimer');
    if (tm) tm.textContent = ` · prochaine dans ${fmtTime(state.nextIn)}`;
  }, 1000);

  // ouverture de l'onglet
  // debug : accès à la partie affichée (captures et tests automatiques)
  window.MiniGames = { open: load, showHatch, debug: () => G };
})();
