/* Musique de la vue du stream (synthétisée par le séquenceur commun GameAudio, sans fichier audio).
 * - un air par zone (ère de la carte : L'Hiver éternel, La Corruption, Les Terres brûlées, Le Chaos), chacun avec sa gamme,
 *   ses instruments et sa progression d'accords ;
 * - trois ambiances par zone : douce (attente, entracte), épique (manche), angoissante (boss en vie) ;
 * - un air de victoire et un air de défaite pour l'écran de fin.
 * Les mélodies sont composées une fois pour toutes à partir d'une graine (même musique à chaque chargement).
 * Coupée avec ?musique=0 dans l'adresse ou par l'admin (réglage « Musique sur le stream », drapeau `mu` de l'instantané).
 * Dans OBS, le volume se règle dans le mélangeur audio (source Navigateur) ; dans un navigateur, la musique démarre au premier clic. */
(function () {
  'use strict';
  const GA = window.GameAudio, GD = window.GameData;
  if (!GA) return;
  GA.noAmbient(); // pas d'ambiance « chill » de la page joueur sur le stream
  const off = /[?&]musique=0\b/.test(location.search);

  // petite graine déterministe
  function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  const _ = null;

  // Zones : tonique (MIDI), gamme (demi-tons), accords (degrés de la gamme, 1 par mesure de 8 croches), timbres
  const ERA = {
    frost: { root: 62, scale: [0, 2, 3, 5, 7, 9, 10], chords: [0, 5, 3, 4, 0, 5, 6, 4], lead: 'triangle', epicLead: 'square', bell: 0.02, seed: 11 },   // ré dorien, cloches de glace
    poison: { root: 64, scale: [0, 1, 3, 5, 7, 8, 10], chords: [0, 1, 0, 6, 0, 1, 5, 4], lead: 'square', epicLead: 'square', bell: 0.008, seed: 23 }, // mi phrygien, inquiétant
    fire: { root: 57, scale: [0, 2, 3, 5, 7, 8, 11], chords: [0, 3, 4, 0, 5, 3, 4, 4], lead: 'sawtooth', epicLead: 'sawtooth', bell: 0, seed: 37 },  // la mineur harmonique, brûlant
    mix: { root: 61, scale: [0, 1, 3, 4, 6, 8, 10], chords: [0, 3, 1, 4, 0, 6, 3, 1], lead: 'square', epicLead: 'sawtooth', bell: 0.012, seed: 51 }    // do♯ altéré, chaotique
  };
  // Ambiances : tempo, densité de la mélodie, registre, motifs de batterie
  const MOOD = {
    calme: { bpm: 74, density: 0.32, oct: 12, leadVol: 0.042, bassVol: 0.06, kick: 'x...............', snare: null, hat: 0.005, padVol: 0.02, kickVol: 0.1 },
    epique: { bpm: 128, density: 0.78, oct: 12, leadVol: 0.05, bassVol: 0.085, kick: 'x...x...x...x.x.', snare: '....x.......x...', hat: 0.013, padVol: 0.012, kickVol: 0.2, snareVol: 0.1 },
    angoisse: { bpm: 94, density: 0.42, oct: 0, leadVol: 0.034, bassVol: 0.1, kick: 'x..x....x..x..x.', snare: '............x...', hat: 0.007, padVol: 0.016, kickVol: 0.22, snareVol: 0.07 }
  };

  const note = (E, deg, oct) => E.root + 12 * Math.floor(deg / E.scale.length) + E.scale[((deg % E.scale.length) + E.scale.length) % E.scale.length] + (oct || 0);

  // compose l'air d'une zone dans une ambiance : phrase A (2 mesures), sa variante, une phrase B, puis A — 64 croches
  function compose(eraId, moodId) {
    const E = ERA[eraId] || ERA.frost, M = MOOD[moodId], r = rng(E.seed * 7 + moodId.length * 131);
    const steps = 64, mel = new Array(steps).fill(_), bas = new Array(steps).fill(_);
    const phrase = (start, len, base) => {
      let deg = base;
      for (let i = 0; i < len; i++) {
        const k = start + i, strong = i % 4 === 0, chord = E.chords[Math.floor(k / 8) % E.chords.length];
        if (r() > (strong ? Math.min(1, M.density + 0.3) : M.density)) continue;
        if (strong) deg = chord + [0, 2, 4][Math.floor(r() * 3)]; // note de l'accord sur les temps forts
        else deg += moodId === 'angoisse' ? (r() < 0.5 ? -1 : 1) : [-2, -1, 1, 1, 2][Math.floor(r() * 5)];
        deg = Math.max(-2, Math.min(9, deg));
        mel[k] = note(E, deg, M.oct);
      }
    };
    phrase(0, 16, 4);
    for (let i = 0; i < 16; i++) mel[16 + i] = mel[i]; // reprise de A…
    for (let i = 12; i < 16; i++) mel[16 + i] = _;     // … avec une fin différente
    phrase(28, 4, 2);
    phrase(32, 16, 6);                                   // B
    for (let i = 0; i < 16; i++) mel[48 + i] = mel[i];  // A
    if (moodId === 'angoisse') for (let i = 0; i < steps; i++) if (mel[i] && r() < 0.18) mel[i] += 1; // notes « fausses » (demi-ton au-dessus)
    // basse : selon l'ambiance
    for (let bar = 0; bar < 8; bar++) {
      const root = note(E, E.chords[bar % E.chords.length], -24), fifth = root + 7, o = bar * 8;
      if (moodId === 'calme') { bas[o] = root; bas[o + 4] = fifth; }
      else if (moodId === 'epique') for (let i = 0; i < 8; i++) bas[o + i] = i % 2 ? root + 12 : root;
      else { bas[o] = root - 12 < 28 ? root : root - 12; bas[o + 3] = root; bas[o + 6] = root + 1; }
    }
    // accords tenus (nappes)
    const pad = E.chords.map((d) => moodId === 'angoisse' ? [note(E, d, -12), note(E, d, -12) + 1, note(E, d, -12) + 6] : [note(E, d, -12), note(E, d + 2, -12), note(E, d + 4, -12)]);
    return {
      bpm: M.bpm, lead: moodId === 'epique' ? E.epicLead : moodId === 'angoisse' ? 'sawtooth' : E.lead, leadVol: M.leadVol,
      bass: moodId === 'calme' ? 'triangle' : 'sawtooth', bassVol: M.bassVol, mel, bas, kick: M.kick, snare: M.snare, snareVol: M.snareVol,
      kickVol: M.kickVol, hat: M.hat, bell: moodId === 'angoisse' ? 0 : E.bell, pad, padVol: M.padVol, counter: moodId !== 'angoisse'
    };
  }

  // Fins de partie : fanfare (victoire) et complainte (défaite)
  const VICTOIRE = { bpm: 112, lead: 'square', leadVol: 0.05, bass: 'triangle', bassVol: 0.08, kick: 'x.......x.......', snare: '....x.......x.x.', snareVol: 0.09, hat: 0.01, bell: 0.02,
    pad: [[60, 64, 67], [65, 69, 72], [67, 71, 74], [60, 64, 67]], padVol: 0.016,
    mel: [72, _, 72, 72, 76, _, 79, _, 77, _, 76, _, 74, _, 72, _, 74, _, 74, 76, 77, _, 79, _, 81, _, 79, _, 77, 76, 74, _, 72, _, 72, 72, 76, _, 79, _, 84, _, 81, _, 79, _, 77, _, 76, _, 77, _, 79, _, 74, _, 76, _, 72, _, _, _, _, _, _, _],
    bas: [48, _, 48, _, 55, _, 55, _, 53, _, 53, _, 55, _, 55, _, 50, _, 50, _, 53, _, 55, _, 57, _, 55, _, 53, _, 55, _] };
  const DEFAITE = { bpm: 58, lead: 'sine', leadVol: 0.045, bass: 'triangle', bassVol: 0.07, kick: 'x...............', snare: null, hat: 0, bell: 0.012,
    pad: [[57, 60, 64], [53, 57, 60], [50, 53, 57], [52, 56, 59]], padVol: 0.02,
    mel: [76, _, _, 74, _, 72, _, _, 71, _, _, 69, _, _, _, _, 72, _, _, 71, _, 69, _, _, 68, _, _, _, _, _, _, _, 69, _, _, 67, _, 65, _, _, 64, _, _, 65, _, _, _, _, 64, _, 62, _, 60, _, 59, _, 57, _, _, _, _, _, _, _],
    bas: [45, _, _, _, _, _, _, _, 41, _, _, _, _, _, _, _, 38, _, _, _, _, _, _, _, 40, _, _, _, _, _, _, _] };

  const cache = {};
  const themeFor = (era, mood) => (cache[era + mood] ||= compose(era, mood));

  // choisit l'air selon l'état du stream (appelé à chaque instantané)
  let lastKey = null;
  function update(s) {
    if (!s) return;
    if (off || s.mu === 0) { if (lastKey) { GA.stopMusic('stream'); lastKey = null; } return; }
    if (s.ps) return; // pause : on garde l'air en cours
    const mi = s.mi || { mode: 'classic' }, era = (GD.eraFor(mi.mode, Math.max(1, s.w || 1)) || { id: 'frost' }).id;
    let key, theme, boss = false;
    if (s.ph === 'victory') { key = 'stream:victoire'; theme = VICTOIRE; }
    else if (s.ph === 'gameover') { key = 'stream:defaite'; theme = DEFAITE; }
    else if (s.ph === 'wave' && s.bosses && s.bosses.length) { key = `stream:${era}:angoisse`; theme = themeFor(era, 'angoisse'); boss = true; }
    else if (s.ph === 'wave') { key = `stream:${era}:epique`; theme = themeFor(era, 'epique'); }
    else { key = `stream:${era}:calme`; theme = themeFor(era, 'calme'); } // attente, entracte
    if (key === lastKey) return;
    lastKey = key;
    GA.playMusic(key, theme, boss);
  }
  // navigateur : le son ne peut démarrer qu'après un geste (dans OBS il démarre seul)
  const unlock = () => { GA.ctx(); };
  window.addEventListener('pointerdown', unlock, { capture: true });
  window.addEventListener('keydown', unlock, { capture: true });

  window.StreamMusic = { update, current: () => lastKey, compose };
})();
