/*
 * Expéditions (vue du dessus, temps réel) — partagé serveur / page / outils.
 *  - genRoom : contenu d'une salle, déterministe (même graine → même salle côté serveur et côté page), avec les
 *    mécaniques propres à chaque zone (caverne : lanternes, filons cachés, gemmes, éboulements, air ; forêt : arbres,
 *    sève dorée, buissons, pièges de chasseur, brouillard ; clairière : météo, ruches, lapins voleurs, baies dorées)
 *    et les salles d'événement (wagonnets fous, marchand perdu, festival des récoltes)
 *  - sac / seau-charrette : cases de 15 ressources ou d'un butin de monstre
 *  - createSim / stepSim : simulation d'une salle (héros et son arme, parade, monstres, gardiens, projectiles,
 *    familiers, récolte en mini-jeu, dangers de la zone, renforts). Utilisée par la page (le jeu)
 *    et par tools/sim/minijeux.js (bot).
 * Le serveur ne simule pas : il valide les rapports (monstres tués, récoltes, ramassages) et garde l'inventaire.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./constants'), require('./terrain'));
  else root.Expedition = factory(root.GameData, root.Terrain);
})(typeof self !== 'undefined' ? self : this, function (GD, T) {
  'use strict';
  const { MINI, MOBS } = GD;
  const A = MINI.ARENA, H = MINI.HERO, HV = MINI.HV, Z = MINI.ZONES;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
  const rngFor = (seed, room, salt) => T.mulberry32(((seed | 0) ^ Math.imul(room + 7, 2654435761) ^ Math.imul(salt + 3, 40503)) | 0);
  const SIDES = ['n', 'e', 's', 'w'];
  const OPP = { n: 's', s: 'n', e: 'w', w: 'e' };
  const IN = { x0: A.WALL + 18, x1: A.W - A.WALL - 18, y0: A.WALL + 18, y1: A.H - A.WALL - 18 }; // intérieur jouable
  const BH = MINI.BEHAVIORS, SH = MINI.SHOTS, EM = MINI.ELITE_MODS, GU = MINI.GUARD, GA = MINI.GUARD.ATTACKS;
  const rnd2 = (a) => a[0] + Math.random() * (a[1] - a[0]);
  const angDiff = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  // un monstre qu'on peut toucher (ni sous terre, ni en l'air, ni en pleine téléportation)
  const hittable = (m) => !m.dead && !m.under && !m.phase && !m.air;

  /* ============================== Génération des salles ============================== */
  // monstres de départ d'une salle normale ou riche, et délai des renforts (un peu plus long en profondeur)
  const startMobs = (room) => Math.min(MINI.MOBS_MAX, MINI.START_MOBS + Math.floor((room - 1) / MINI.MOBS_EVERY));
  const reinfAfter = (room) => MINI.REINFORCE.after + MINI.REINF_PER_MOB * (startMobs(room) - MINI.START_MOBS);
  function roomType(seed, room) {
    if (room % MINI.BOSS_EVERY === 0) return 'gardien';
    if (room % MINI.ELITE_EVERY === 0) return 'elite';
    if (room <= 1) return 'normal';
    const r = rngFor(seed, room, 11)(), RO = MINI.ROOMS;
    if (r < RO.repos.chance) return 'repos';
    if (r < RO.repos.chance + RO.riche.chance) return 'riche';
    if (r < RO.repos.chance + RO.riche.chance + RO.event.chance) return 'event';
    return 'normal';
  }
  // Ouvertures (forêt, clairière) : on entre par le côté opposé à la sortie de la salle précédente
  function sidesFor(seed, room) {
    let entry = null, exit = null;
    for (let r = 1; r <= room; r++) {
      entry = r > 1 ? OPP[exit] : null;
      const opts = SIDES.filter((s) => s !== entry);
      exit = opts[Math.floor(rngFor(seed, r, 5)() * opts.length)];
    }
    return { entry, exit };
  }
  const sidePoint = (side, off, inset) => {
    const cx = A.W / 2 + off, cy = A.H / 2 + off * 0.6;
    if (side === 'n') return { x: cx, y: inset };
    if (side === 's') return { x: cx, y: A.H - inset };
    if (side === 'w') return { x: inset, y: cy };
    return { x: A.W - inset, y: cy };
  };
  const resKind = (mode) => GD.RES_IDS.indexOf(MINI.MODES[mode].res);

  // Statistiques d'un monstre selon la profondeur (les monstres du jeu servent de modèles)
  // beh : comportement (MINI.MOB_BEHAVIOR, jamais pour un gardien) ; le lanceur de bombes tire « à distance »
  function mobStats(type, room, kind) {
    const d = MOBS[type];
    const boss = kind === 'boss', elite = kind === 'elite';
    const hpW = boss ? 1.4 : clamp(Math.sqrt(d.hp / 60), 0.6, 2), dmgW = boss ? 1.3 : clamp(Math.sqrt(d.dmg / 8), 0.7, 1.6);
    const hp = Math.round(30 * (1 + 0.16 * (room - 1)) * hpW * (boss ? 9 : elite ? 2.5 : 1));
    const MB = boss ? null : MINI.MOB_BEHAVIOR[type] || null;
    // melee : un monstre qui tire dans la défense de tour, mais se bat au corps à corps ici (le crapaud sauteur)
    const ranged = boss || (MB && MB.melee) ? null : d.ranged || (MB && MB.sh === 'lob' ? 'bomb' : null);
    // un tireur qui a aussi une capacité (zone, téléportation, tir en croix…) tire un peu moins souvent
    const busy = !!(ranged && MB && ((MINI.BEHAVIORS[MB.b] || {}).every || (MB.sh && (MINI.SHOTS[MB.sh] || {}).every)));
    return {
      type, name: d.name + (elite ? ' d’élite' : ''), hp, max: hp, elite, boss, beh: MB ? MB.b : null,
      dmg: Math.round(9 * (1 + 0.09 * (room - 1)) * dmgW * (boss ? 1.4 : elite ? 1.3 : 1)),
      speed: Math.round(clamp(d.speed || 60, 50, 130) * 1.15 * (boss ? 0.85 : 1)),
      ranged,
      // tir plus lent selon sa façon de tirer (SHOTS[].cd : bombes, éventail, rafale), ou s'il a une capacité en plus
      cd: Math.max(0.75, d.cd || 1) * ((MB && MB.sh && (MINI.SHOTS[MB.sh] || {}).cd) || (busy ? 1.3 : 1)),
      r: boss ? 30 : Math.round(clamp(d.size || 12, 9, 22) * (elite ? 1.35 : 1.05)),
      dot: d.onHit && (d.onHit.poison || d.onHit.burn) ? (d.onHit.burn ? 'burn' : 'poison') : null,
      xp: Math.round((boss ? 150 : d.xp || 5) * (1 + 0.12 * room) * (elite ? 5 : 1))
    };
  }

  // Contenu d'une salle. gen = améliorations figées au départ { luck, bounty, jackpot, fortune }
  function genRoom(mode, seed, room, gen) {
    gen = gen || {};
    const R = rngFor(seed, room, 1), RZ = rngFor(seed, room, 77), M = MINI.MODES[mode], type = roomType(seed, room), RT = MINI.ROOMS[type];
    const EV = type === 'event' ? MINI.EVENTS[mode] : null, ZM = Z[mode], plain = type === 'normal' || type === 'riche';
    const tier = Math.min(2, Math.floor((room - 1) / MINI.DECOR_ROOMS));
    const { decor, sub } = GD.miniDecor(room, seed);
    const rnd = (a, b) => a + R() * (b - a);
    const sides = sidesFor(seed, room);
    const rails = !!(EV && EV.key === 'rails');
    const entry = rails ? { x: A.WALL + 60, y: A.H / 2, side: null }
      : M.exit === 'side' && sides.entry ? { ...sidePoint(sides.entry, 0, A.WALL + 46), side: sides.entry } : { x: A.W / 2, y: A.H / 2, side: null };
    // l'entrée, et les panneaux d'informations de la page (en haut à gauche, au centre et à droite) restent dégagés
    const taken = [{ x: entry.x, y: entry.y, r: 110 }, { x: 165, y: 75, r: 150, ui: true }, { x: A.W / 2, y: 40, r: 70, ui: true }, { x: A.W - 130, y: 55, r: 110, ui: true }];
    const free = (r, minEntry) => {
      for (let k = 0; k < 80; k++) {
        const p = { x: rnd(IN.x0 + r + 10, IN.x1 - r - 10), y: rnd(IN.y0 + r + 10, IN.y1 - r - 10) };
        if (dist(p, entry) < (minEntry || 0)) continue;
        if (taken.some((q) => dist(p, q) < q.r + r + 14)) continue;
        taken.push({ ...p, r });
        return p;
      }
      const p = { x: rnd(IN.x0 + 40, IN.x1 - 40), y: rnd(IN.y0 + 40, IN.y1 - 40) };
      taken.push({ ...p, r });
      return p;
    };
    // wagonnets fous : voies verticales (rien n'y est posé), sortie de l'autre côté
    let lanes = null, piles = null;
    if (rails) {
      const n = EV.lanes, xs = Array.from({ length: n }, (_, k) => Math.round(225 + (k * 520) / (n - 1)));
      lanes = xs.map((x, k) => ({ x, dir: k % 2 ? 1 : -1, speed: Math.round(rnd(EV.carts.speed[0], EV.carts.speed[1])), every: +rnd(EV.carts.every[0], EV.carts.every[1]).toFixed(2), off: +rnd(0, 2).toFixed(2) }));
      for (const x of xs) taken.push({ x, y: A.H / 2, r: 0, lane: true });
      piles = [];
      const gemGap = Math.floor(R() * (n - 1));
      for (let k = 0; k < n - 1; k++) {
        const x = Math.round((xs[k] + xs[k + 1]) / 2), y = Math.round(rnd(IN.y0 + 50, IN.y1 - 50));
        piles.push({ id: 'o' + piles.length, res: M.res, n: 6 + room, x, y });
        if (k === gemGap) piles.push({ id: 'o' + piles.length, t: M.loot, x, y: y > A.H / 2 ? y - 170 : y + 170 });
      }
    }
    // sortie : une cavité au sol (caverne) ou une ouverture dans un des côtés (forêt, clairière)
    let exit;
    if (rails) { exit = { kind: 'hole', x: A.W - A.WALL - 66, y: Math.round(A.H / 2 + rnd(-140, 140)), r: 30 }; taken.push({ ...exit, r: 50 }); }
    else if (M.exit === 'hole') { const p = free(34, 260); exit = { kind: 'hole', x: p.x, y: p.y, r: 30 }; }
    else { const off = Math.round(rnd(-150, 150)); exit = { kind: 'side', side: sides.exit, off, ...sidePoint(sides.exit, off, A.WALL / 2), w: 110 }; taken.push({ ...sidePoint(sides.exit, off, A.WALL + 40), r: 70 }); }
    // fontaine (salle de repos)
    const fountain = type === 'repos' ? { ...free(40, 160), r: 34 } : null;
    // marchand perdu (forêt) : 3 offres différentes
    let merchant = null;
    if (EV && EV.key === 'marchand') {
      const p = free(42, 150), ids = MINI.MERCHANT.map((o) => o.id), offers = [];
      for (let k = 0; k < 40 && offers.length < 3; k++) { const id = ids[Math.floor(R() * ids.length)]; if (!offers.includes(id)) offers.push(id); }
      merchant = { x: Math.round(p.x), y: Math.round(p.y), r: 26, offers };
    }
    // météo (clairière) : pluie (buissons plus chargés, tout le monde ralenti) ou sécheresse (les baies sèchent)
    let weather = 'clair';
    if (mode === 'champ' && !EV && type !== 'repos') { const w = RZ(), W = ZM.weather; weather = w < W.pluie ? 'pluie' : w < W.pluie + W.secheresse ? 'secheresse' : 'clair'; }
    // points de récolte (forêt : plus d'arbres, un peu moins de bois chacun)
    const nr = EV ? EV.nodes : RT.nodes, forest = mode === 'foret';
    let nN = Math.round(Math.floor(rnd(nr[0], nr[1] + 1)) * (1 + 0.08 * (gen.luck || 0)));
    if (forest && !EV) nN = Math.round(nN * ZM.trees);
    const base = (3.2 + 0.32 * (room - 1)) * (1 + 0.15 * (gen.bounty || 0));
    const nodes = [];
    for (let i = 0; i < nN; i++) {
      const p = free(26, 90);
      const gold = R() < 0.04 * (gen.jackpot || 0) ? 1.5 + 0.5 * (gen.fortune || 0) : 0;
      const n = { i, x: Math.round(p.x), y: Math.round(p.y), k: resKind(mode), r: 24, gold,
        amt: Math.max(2, Math.round(base * (gold || 1) * (forest ? ZM.treeAmt : 1) * (weather === 'pluie' ? Z.champ.rain.amt : 1))) };
      if (mode === 'mine' && RZ() < ZM.gem) n.gem = 1;                          // une gemme cachée (coup parfait)
      if (forest && RZ() < ZM.sap) n.sap = 1;                                   // arbre à sève dorée (abattu en rythme)
      if (mode === 'champ' && RZ() < (EV ? EV.goldBerry : ZM.goldBerry)) n.gb = 1; // baie dorée (soin)
      nodes.push(n);
    }
    // monstres déjà présents dans la salle (avec leurs butins tirés d'avance)
    const T3 = M.trophies, pickC = () => T3.common[Math.floor(R() * T3.common.length)];
    const pool = M.mobs[tier], mobs = [], RE = rngFor(seed, room, 55), EMODS = Object.keys(MINI.ELITE_MODS);
    const add = (type2, kind) => {
      const st = mobStats(type2, room, kind), p = free(st.r + 6, kind === 'boss' ? 300 : 240);
      if (kind === 'elite') st.emod = EMODS[Math.floor(RE() * EMODS.length)]; // atout de l'élite (tirage à part : le reste de la salle ne change pas)
      const D = MINI.DROPS;
      const drops = kind === 'boss' ? [T3.rare, ...Array.from({ length: D.bossCommons }, pickC)]
        : kind === 'elite' ? [...Array.from({ length: D.eliteCommons }, pickC), ...(R() < D.eliteRare ? [T3.rare] : [])]
          : R() < D.normal ? [pickC()] : [];
      if ((kind === 'boss' || kind === 'elite') && R() < D.petPotion[kind]) drops.push('fiole'); // potion de familier (rare)
      // gardien : PV × GUARD.hp (ses attaques, sa phase 2 et ses sbires : MINI.GUARD)
      if (kind === 'boss') st.hp = st.max = Math.round(st.hp * GU.hp);
      mobs.push({ i: mobs.length, ...st, x: Math.round(p.x), y: Math.round(p.y), drops });
    };
    if (type === 'gardien') add(M.bosses[tier].type, 'boss');
    if (type === 'elite') add(pool[Math.floor(R() * pool.length)], 'elite');
    const nM = type === 'repos' || EV ? 0 : type === 'gardien' ? 2 : type === 'elite' ? Math.min(3, 1 + Math.floor(room / 10)) : startMobs(room);
    for (let k = 0; k < nM; k++) add(pool[Math.floor(R() * pool.length)], '');
    const out = { lanterns: [], bushes: [], traps: [], hives: [], rabbits: [], rocks: false, air: 0, fog: false };
    // près d'un mur, sans chevaucher le reste (lanternes, filon caché)
    const nearWall = (inset, r) => {
      for (let k = 0; k < 30; k++) {
        const side = Math.floor(RZ() * 4), t = 0.08 + RZ() * 0.84;
        const p = side === 0 ? { x: IN.x0 + t * (IN.x1 - IN.x0), y: IN.y0 + inset } : side === 1 ? { x: IN.x0 + t * (IN.x1 - IN.x0), y: IN.y1 - inset }
          : side === 2 ? { x: IN.x0 + inset, y: IN.y0 + t * (IN.y1 - IN.y0) } : { x: IN.x1 - inset, y: IN.y0 + t * (IN.y1 - IN.y0) };
        if (dist(p, entry) < 90 || taken.some((q) => !q.lane && dist(p, q) < q.r + r + 8)) continue;
        taken.push({ ...p, r });
        return { x: Math.round(p.x), y: Math.round(p.y) };
      }
      return null;
    };
    if (mode === 'mine' && !EV) {
      // filon caché contre un mur : plus de pierre et toujours une gemme (il ne brille que de près)
      if (plain && RZ() < ZM.vein.chance) { const p = nearWall(8, 26); if (p) nodes.push({ i: nodes.length, ...p, k: resKind(mode), r: 24, gold: 0, amt: Math.max(3, Math.round(base * ZM.vein.amt)), gem: 1, vein: 1 }); }
      const nl = ZM.lanterns[0] + Math.floor(RZ() * (ZM.lanterns[1] - ZM.lanterns[0] + 1));
      for (let k = 0; k < nl; k++) { const p = nearWall(22, 14); if (p) out.lanterns.push({ k, ...p }); }
      out.rocks = type !== 'repos';
      out.air = room >= ZM.air.from && type !== 'repos' ? ZM.air.time[tier] || 0 : 0;
    }
    if (forest && !EV && type !== 'repos') {
      for (let k = 0; k < ZM.bushes; k++) { const p = free(ZM.bushR, 120); out.bushes.push({ k, x: Math.round(p.x), y: Math.round(p.y), r: ZM.bushR }); }
      if (plain) { const nt = ZM.traps[0] + Math.floor(RZ() * (ZM.traps[1] - ZM.traps[0] + 1)); for (let k = 0; k < nt; k++) { const p = free(12, 150); out.traps.push({ k, x: Math.round(p.x), y: Math.round(p.y) }); } }
      out.fog = RZ() < ZM.fog[tier];
    }
    if (mode === 'champ' && plain) {
      if (RZ() < ZM.hive.chance) { const p = free(ZM.hive.r + 8, 170); out.hives.push({ k: 0, x: Math.round(p.x), y: Math.round(p.y), r: ZM.hive.r }); }
      if (RZ() < ZM.rabbit.chance) out.rabbits.push({ k: 0, at: +(ZM.rabbit.at[0] + RZ() * (ZM.rabbit.at[1] - ZM.rabbit.at[0])).toFixed(1), side: SIDES[Math.floor(RZ() * 4)] });
    }
    // seau / charrette (wagonnets : à gauche, avant les voies)
    let cart;
    if (rails) cart = { x: 120, y: Math.round(A.H / 2 + (R() < 0.5 ? -1 : 1) * rnd(90, 160)) };
    else { const cp = free(30, 130); cart = { x: Math.round(cp.x), y: Math.round(cp.y) }; }
    return { mode, room, type, decor, sub, tier, seed, entry, exit, fountain, nodes, mobs, cart,
      exitDelay: EV ? EV.exit : RT.exit, boss: type === 'gardien' || type === 'elite' ? 0 : -1,
      event: EV ? EV.key : null, noReinf: !!EV, weather, ...out, lanes, piles, merchant, festival: EV && EV.key === 'festival' ? EV.exit : 0 };
  }

  // Renforts (et invocations des gardiens) : déterministes, numérotés à partir de REINF0 ; ils ne lâchent jamais de butin
  const REINF0 = 100;
  function reinfSpec(mode, seed, room, tier, idx) {
    const R = rngFor(seed, room, 1000 + idx), M = MINI.MODES[mode], pool = M.mobs[tier];
    const type = pool[Math.floor(R() * pool.length)];
    const p = sidePoint(SIDES[Math.floor(R() * 4)], (R() - 0.5) * 300, A.WALL + 30);
    return { i: REINF0 + idx, ...mobStats(type, room, ''), xp: 0, drops: [], reinf: true, x: Math.round(p.x), y: Math.round(p.y) };
  }
  // Colère de la forêt : tréants numérotés à partir de WRATH0 (jamais de butin ni d'XP)
  const WRATH0 = 1000;
  function wrathSpec(mode, seed, room, idx) {
    const R = rngFor(seed, room, 3000 + idx);
    const p = sidePoint(SIDES[Math.floor(R() * 4)], (R() - 0.5) * 300, A.WALL + 30);
    return { i: WRATH0 + idx, ...mobStats('treant', room, ''), name: 'Tréant en colère', xp: 0, drops: [], reinf: true, wrath: true, x: Math.round(p.x), y: Math.round(p.y) };
  }
  // nombre d'arbres abattus dans la salle pour que le tréant numéro j apparaisse
  const wrathNeed = (j) => { const W = Z.foret.wrath; return j < W.first ? W.at : W.at + (j - W.first + 1); };
  // Diviseurs : à leur mort, 2 petits numérotés SPLIT0 + 2 × (numéro du parent) + k (sans butin ; ils ne se divisent plus)
  const SPLIT0 = 5000;
  const splitParent = (i) => (i - SPLIT0) >> 1;
  function splitSpec(R, i) {
    const P = mobAt(R, splitParent(i)), B = MINI.BEHAVIORS.split;
    if (!P) return null;
    const MB = MINI.MOB_BEHAVIOR[P.type] || {};
    const hp = Math.max(4, Math.round(P.max * B.hp));
    return { i, type: P.type, name: MB.child || 'Petit ' + P.name, hp, max: hp, elite: false, boss: false, beh: null, child: true, reinf: true,
      dmg: Math.max(1, Math.round(P.dmg * B.dmg)), speed: Math.round(P.speed * 1.15), ranged: null, cd: P.cd, r: Math.max(8, Math.round(P.r * B.size)),
      dot: P.dot, xp: Math.round(P.xp * 0.25), drops: [], x: P.x, y: P.y };
  }
  // Sbires d'un gardien : 2, appelés une seule fois à sa phase 2, numérotés MINION0 + k (ni butin ni XP ; ils s'enfuient à sa mort)
  const MINION0 = 2000;
  function minionSpec(R, i) {
    const B = R.mobs[0], D = B && B.boss ? GU.BOSSES[B.type] : null;
    if (!D || i < MINION0 || i >= MINION0 + GU.minions) return null;
    return { i, ...mobStats(D.minion, R.room, ''), xp: 0, drops: [], reinf: true, minion: D.role, master: B.i, x: B.x, y: B.y };
  }
  // monstre d'une salle par son numéro (renforts, tréants et petits des diviseurs compris)
  function mobAt(R, i) {
    if (i >= SPLIT0) return splitSpec(R, i);
    if (i >= MINION0) return minionSpec(R, i);
    return i >= WRATH0 ? wrathSpec(R.mode, R.seed, R.room, i - WRATH0) : i >= REINF0 ? reinfSpec(R.mode, R.seed, R.room, R.tier, i - REINF0) : R.mobs[i];
  }

  // Wagonnets fous : positions (y) des wagonnets d'une voie au temps t
  function cartsAt(lane, t) {
    const span = A.H + 120, travel = span / lane.speed, out = [];
    const n1 = Math.floor((t - lane.off) / lane.every);
    for (let n = n1; n >= 0 && n >= n1 - Math.ceil(travel / lane.every) - 1; n--) {
      const age = t - lane.off - n * lane.every;
      if (age < 0 || age > travel) continue;
      out.push(lane.dir > 0 ? -60 + age * lane.speed : A.H + 60 - age * lane.speed);
    }
    return out;
  }

  /* ============================== Sac et seau / charrette ============================== */
  const SLOT = MINI.HARVEST.slot;
  const carrySlots = (pets) => Math.round((pets || []).reduce((s, p) => s + (GD.petPower(p.kind, p.rarity).carry || 0), 0) * 30);
  const bagCap = (up, pets) => MINI.BAG.base + MINI.BAG.per * ((up || {}).sac || 0) + carrySlots(pets);
  const cartCap = (up) => MINI.CART.base + MINI.CART.per * ((up || {}).chariot || 0);
  const hasPocket = (up) => ((up || {}).sac || 0) >= MINI.UPGRADES.sac.max;
  // ajoute des ressources (piles de 15) ; renvoie la quantité réellement rangée
  function addRes(items, cap, res, n) {
    let left = n;
    for (const s of items) if (s.r === res && s.n < SLOT && left > 0) { const k = Math.min(SLOT - s.n, left); s.n += k; left -= k; }
    while (left > 0 && items.length < cap) { const k = Math.min(SLOT, left); items.push({ r: res, n: k }); left -= k; }
    return n - left;
  }
  const resRoom = (items, cap, res) => items.reduce((s, x) => s + (x.r === res ? SLOT - x.n : 0), 0) + (cap - items.length) * SLOT;
  function addTrophy(items, cap, t) { if (items.length >= cap) return false; items.push({ t }); return true; }
  // retire n ressources (des plus petites piles d'abord) ; renvoie false (et ne touche à rien) s'il n'y en a pas assez
  function takeRes(items, res, n) {
    if (items.reduce((a, s) => a + (s.r === res ? s.n : 0), 0) < n) return false;
    let left = n;
    const idx = items.map((s, i) => i).filter((i) => items[i].r === res).sort((a, b) => items[a].n - items[b].n);
    for (const i of idx) { const k = Math.min(items[i].n, left); items[i].n -= k; left -= k; if (!left) break; }
    for (let i = items.length - 1; i >= 0; i--) if (items[i].r && items[i].n <= 0) items.splice(i, 1);
    return true;
  }
  // retire n butins choisis par ok(t) ; renvoie false (et ne touche à rien) s'il n'y en a pas assez
  function takeTrophies(items, ok, n) {
    const idx = items.map((s, i) => i).filter((i) => items[i].t && ok(items[i].t));
    if (idx.length < n) return false;
    for (const i of idx.slice(0, n).sort((a, b) => b - a)) items.splice(i, 1);
    return true;
  }
  // déplace une case (ou ce qui rentre) d'un contenant à l'autre
  function moveSlot(from, i, to, cap) {
    const s = from[i];
    if (!s) return false;
    if (s.t) { if (to.length >= cap) return false; to.push({ t: s.t }); from.splice(i, 1); return true; }
    const moved = addRes(to, cap, s.r, s.n);
    s.n -= moved;
    if (s.n <= 0) from.splice(i, 1);
    return moved > 0;
  }
  function moveAll(from, to, cap) { let any = false; for (let i = from.length - 1; i >= 0; i--) any = moveSlot(from, i, to, cap) || any; return any; }
  function totals(items) {
    const o = { res: {}, tro: {} };
    for (const s of items || []) { if (s.t) o.tro[s.t] = (o.tro[s.t] || 0) + 1; else o.res[s.r] = (o.res[s.r] || 0) + s.n; }
    return o;
  }
  // Mort : tout le non-renvoyé est perdu, sauf 25 % des ressources du sac (et la poche sécurisée en entier)
  function deathSplit(bag, pocket) {
    const kept = { res: {}, tro: {} }, lost = { res: {}, tro: {} };
    const val = (s) => (s.t ? (MINI.TROPHIES[s.t] && MINI.TROPHIES[s.t].rare ? 1e4 : 1e3) : s.n);
    const order = bag.map((s, i) => i).sort((a, b) => val(bag[b]) - val(bag[a]));
    const safe = new Set(pocket ? order.slice(0, MINI.BAG.pocket) : []);
    const resLeft = {};
    bag.forEach((s, i) => {
      if (safe.has(i)) { if (s.t) kept.tro[s.t] = (kept.tro[s.t] || 0) + 1; else kept.res[s.r] = (kept.res[s.r] || 0) + s.n; return; }
      if (s.t) { lost.tro[s.t] = (lost.tro[s.t] || 0) + 1; return; }
      resLeft[s.r] = (resLeft[s.r] || 0) + s.n;
    });
    for (const [r, n] of Object.entries(resLeft)) {
      const k = Math.floor(n * MINI.DEATH_KEEP);
      if (k) kept.res[r] = (kept.res[r] || 0) + k;
      if (n - k) lost.res[r] = (lost.res[r] || 0) + n - k;
    }
    return { kept, lost };
  }

  /* ============================== Simulation d'une salle ============================== */
  // ancien style d'attaque selon la classe (pour les anciennes expéditions et les outils) : épée, arc ou bâton
  function heroStyle(cls) {
    const C = GD.CLASSES[cls] || GD.CLASSES.habitant, fam = GD.familyOf(cls);
    if (fam === 'mage' || fam === 'menestrel') return { style: 'magic', proj: C.projectile || 'orb' };
    if (C.projectile) return { style: 'shot', proj: C.projectile };
    return { style: 'melee', proj: null };
  }
  const weaponFromClass = (cls) => { const st = heroStyle(cls).style; return st === 'shot' ? 'arc' : st === 'magic' ? 'baton' : 'epee'; };
  // o : { room, weapon (ou cls), hp, max, dmg, crit, armor, shield, buff, pets, potions, bag, bagCap, cart, killed, harv, picked, extra,
  //       rewardDone, tool (niveau de l'outil de la zone), hvSkip (récolte rapide, sans mini-jeu) }
  // état d'un monstre pendant la simulation (o : valeurs de départ)
  function liveMob(m, o) {
    return { ...m, home: { x: m.x, y: m.y }, aggro: false, wake: 0, cdT: 1, wind: 0, target: -1, retarget: 0, frozen: 0, stun: 0,
      mark: 0, markT: 0, weak: 0, weakT: 0, pdot: null, dead: false, hit: 0, wander: 0, abilT: {}, act: null,
      // comportements : capacité en cours (cast), sous terre, en téléportation, en l'air, orientation du bouclier, renforts reçus, rage, repli
      cast: null, under: false, phase: false, air: false, z: 0, face: 0, openT: 0, hasteT: 0, chillT: 0, chillK: 1, shieldHp: 0, shieldT: 0, buffCd: 0, rage: false, retreat: null, burst: null,
      // gardien : entrée en scène, phase 2, recharges de ses attaques, pause entre deux attaques, soins de ses sbires
      intro: m.boss ? GU.intro : 0, p2: false, gt: null, gcd: 0, healAcc: 0, healShow: 0, healT: 0, ...o };
  }
  function createSim(o) {
    const R = o.room, W = GD.miniWeapon(o.weapon || weaponFromClass(o.cls));
    const killed = new Set(o.killed || []), boom = new Set(o.boom || []), picked = o.picked || {}, harv = o.harv || {};
    const s = {
      t: 0, taken: 0, room: R, mode: R.mode, weapon: W, sk: GD.miniSkill(W), style: W.style, proj: W.proj || null, timeScale: 1, tool: o.tool || 0, hvSkip: !!o.hvSkip, hv: null, prevAtk: false,
      hero: { x: R.entry.x, y: R.entry.y, r: H.radius, hp: o.hp, max: o.max, dmg: o.dmg, crit: o.crit, armor: o.armor, buff: o.buff || { dmg: 0, crit: 0 },
        speed: o.speed || MINI.BASE.speed, haste: o.haste || 0, staminaMax: o.stamina || MINI.BASE.stamina, stamina: o.stamina || MINI.BASE.stamina, sprinting: false, restT: 9, rollT: 0, invT: 0, rollDx: 1, rollDy: 0, shieldMax: o.shield, shield: o.shield, shieldUp: false, shieldAt: -9, broken: 0, idle: 9, atkCd: 0.3, skillCd: 0, face: 0, aimX: R.entry.x + 1, aimY: R.entry.y,
        iframes: 0, swing: 0, hurt: 0, moving: false, dead: false, guardUsed: false, lootFrac: 0, rootT: 0, lastAtk: -9, slowT: 0, slowK: 1,
        // compétence en cours : moulinet (spinT, spinN, spinTick), ruée (dash), sauts de l'ombre (blink), arc bandé (charge, en s)
        spinT: 0, spinN: 0, spinTick: 0, dash: null, blink: null, charge: null },
      mobs: R.mobs.map((m) => liveMob(m, { wake: 0.6 + m.i * 0.25, cdT: 0.5 + Math.random() * 0.6, dead: killed.has(m.i) || boom.has(m.i), wander: Math.random() * 6 })),
      nodes: R.nodes.map((n) => ({ ...n, left: Math.max(0, n.amt - (harv[n.i] || 0)), shake: 0, gemOut: !!picked['g' + n.i], sapOut: !!picked['s' + n.i] })),
      drops: [], pets: [], projs: [], events: [], ops: [],
      // attaques annoncées au sol (bombes lancées, zones qui vont exploser), flaques et toiles, monstres qui ont explosé d'eux-mêmes
      blasts: [], hazards: [], boom, hzAcc: 0, hzTick: 0,
      // zones des compétences du héros (onde du séisme, pluie de flèches, blizzard, météore)
      heroFx: [],
      exitOpen: false, exitAt: R.boss >= 0 ? (o.rewardDone ? 0 : Infinity) : R.exitDelay, exitOpenedAt: 0, reinfT: 0, reinfN: 0,
      fountainLeft: R.fountain ? MINI.FOUNTAIN.time : 0,
      bag: o.bag, bagCap: o.bagCap, cart: o.cart, potions: o.potions || 0, killed,
      needReward: false, dead: false, exitReached: false,
      // zone : lanternes, éboulements, air, pièges, ruches et essaims, lapins, arbres abattus (colère), compteurs (succès)
      lanterns: (R.lanterns || []).map((l) => ({ ...l, lit: false })), rocks: [], rockT: R.rocks ? Z.mine.rocks.first[0] + Math.random() * (Z.mine.rocks.first[1] - Z.mine.rocks.first[0]) : Infinity,
      airMax: R.air || 0, air: R.air || 0, airHurt: 0,
      traps: (R.traps || []).map((t) => ({ ...t, armed: true })), hidden: false,
      hives: (R.hives || []).map((hv) => ({ ...hv, hp: Z.champ.hive.hp, broken: !!picked['ruche' + hv.k] })), swarms: [],
      rabbits: (R.rabbits || []).map((rb) => ({ ...rb, state: 'wait', x: -99, y: -99, carry: 0, from: -1 })),
      slow: R.weather === 'pluie' ? Z.champ.rain.slow : 1, felled: 0, wrathN: 0, festivalOver: false,
      zc: { pf: 0, ln: 0, th: 0, rb: 0, gb: 0 }
    };
    // butins des monstres déjà tués (pas encore ramassés) et tas de ressources des récompenses
    for (const m of R.mobs) if (killed.has(m.i) && !boom.has(m.i)) m.drops.forEach((t, j) => { const id = `m${m.i}_${j}`; if (!picked[id]) s.drops.push({ id, t, x: m.x + (j - 1) * 18, y: m.y + 10 }); });
    for (const i of killed) if (i >= REINF0 && i < MINION0 && !boom.has(i)) {
      const m = mobAt(R, i);
      if (i >= WRATH0) s.wrathN = Math.max(s.wrathN, i - WRATH0 + 1);
      else s.reinfN = Math.max(s.reinfN, i - REINF0 + 1);
      m.drops.forEach((t, j) => { const id = `m${i}_${j}`; if (!picked[id]) s.drops.push({ id, t, x: m.x, y: m.y + 10 }); });
    }
    for (const x of o.extra || []) { const left = x.n - (picked[x.id] || 0); if (left > 0) s.drops.push({ id: x.id, r: x.res, n: left, x: x.x, y: x.y }); }
    // tas de minerai des wagonnets fous (et la gemme)
    for (const p of R.piles || []) {
      if (p.t) { if (!picked[p.id]) s.drops.push({ id: p.id, t: p.t, x: p.x, y: p.y }); }
      else { const left = p.n - (picked[p.id] || 0); if (left > 0) s.drops.push({ id: p.id, r: p.res, n: left, x: p.x, y: p.y }); }
    }
    // page rechargée : arbres déjà abattus (colère de la forêt)
    for (const n of s.nodes) if (n.left <= 0 && R.mode === 'foret') s.felled++;
    for (const hv of s.hives) if (hv.broken) hv.hp = 0;
    // familiers
    (o.pets || []).forEach((p, i) => {
      const fx = GD.petPower(p.kind, p.rarity), M2 = MOBS[p.kind];
      s.pets.push({ ...p, idx: i, x: R.entry.x - 40 - i * 30, y: R.entry.y + 20, fx, ranged: !!fx.ranged, proj: fx.ranged ? (M2 && M2.ranged) || 'arrow' : null,
        atkCd: 1 + i * 0.4, healT: 4, aoeT: 3, harvT: 2, hurt: 0, swing: 0 });
    });
    // seau / charrette (s'il est là)
    if (s.cart) { const cp = R.cart || { x: R.entry.x - 60, y: R.entry.y + 30 }; s.cart.x = cp.x; s.cart.y = cp.y; s.cart.moving = false; }
    if (s.exitAt <= 0) openExit(s);
    return s;
  }
  const ev = (s, k, o) => { s.events.push({ k, ...(o || {}) }); };
  const petsAlive = (s) => s.pets.filter((p) => p.hp > 0);
  const fxSum = (s, k) => petsAlive(s).reduce((a, p) => a + (p.fx[k] || 0), 0);
  const heroDmg = (s) => s.hero.dmg * (1 + (s.hero.buff.dmg || 0) + fxSum(s, 'rally'));
  function openExit(s) { if (s.exitOpen) return; s.exitOpen = true; s.exitOpenedAt = s.t; ev(s, 'exit'); }
  // butin rare de la zone (gemme, sève) posé au sol près du point de récolte
  function dropZoneLoot(s, n, t, id, x, y) {
    if (s.drops.some((d) => d.id === id)) return;
    if (t === 'gemme') n.gemOut = true; else n.sapOut = true;
    s.drops.push({ id, t, x: Math.round(clamp(x, IN.x0, IN.x1)), y: Math.round(clamp(y, IN.y0, IN.y1)), zone: true });
    ev(s, 'zoneLoot', { x, y, t });
  }

  // o : { crit, pet, parry, env, from (position de l'attaquant : le bouclier d'un blindé arrête les coups de face) }
  function damageMob(s, m, dmg, o) {
    if (!hittable(m)) return;
    o = o || {};
    let k = 1 + (m.mark || 0), blocked = false;
    if (m.beh === 'guard' && o.from && !(m.openT > 0)) {
      const dx = o.from.x - m.x, dy = o.from.y - m.y;
      if (dx * dx + dy * dy > 64 && angDiff(Math.atan2(dy, dx), m.face) <= BH.guard.front) { k *= 1 - BH.guard.cut; blocked = true; }
    }
    if (protectedBy(s, m)) k *= 1 - EM.protecteur.cut; // élite protectrice à côté
    let guarded = false;
    if (m.boss && m.p2) { const n = minionsAlive(s, m, 'shield'); if (n) { k *= Math.max(0.1, 1 - GU.shield * n); guarded = true; } } // sbires protecteurs
    let d = Math.max(1, Math.round(dmg * k));
    m.hit = 0.15; m.aggro = true;
    if (m.shieldHp > 0) { // bouclier d'un soutien : il prend les coups d'abord
      const a = Math.min(m.shieldHp, d);
      m.shieldHp -= a; d -= a;
      if (m.shieldHp <= 0) { m.shieldT = 0; ev(s, 'mobShield', { x: m.x, y: m.y - m.r * 2 }); }
      if (d <= 0) { ev(s, 'dmg', { x: m.x, y: m.y - m.r * 2, n: a, shield: true }); return; }
    }
    m.hp -= d;
    ev(s, 'dmg', { x: m.x, y: m.y - m.r * 2, n: d, crit: o.crit, pet: o.pet, parry: o.parry, env: o.env, blocked: blocked || guarded });
    if (m.hp <= 0) killMob(s, m);
    else if (m.boss && !m.p2 && m.hp <= m.max * GU.AT) bossPhase2(s, m);
  }
  function killMob(s, m) {
    m.dead = true; m.hp = 0; m.cast = null;
    ev(s, 'kill', { x: m.x, y: m.y, boss: m.boss || m.elite });
    s.killed.add(m.i);
    m.drops.forEach((t, j) => s.drops.push({ id: `m${m.i}_${j}`, t, x: m.x + (j - (m.drops.length - 1) / 2) * 20, y: m.y + 8 }));
    if ((m.boss || m.elite) && s.room.boss >= 0) s.needReward = true;
    if (m.beh === 'split' && !m.child) spawnSplit(s, m);
    if (m.emod === 'volatile') { const V = EM.volatile; addBlast(s, { x: m.x, y: m.y, r: V.r, t: V.fuse, dmg: m.dmg * V.dmg, src: m, el: 'boom' }); }
    if (m.boss) for (const o of s.mobs) if (o.minion && o.master === m.i && !o.dead) { o.dead = true; o.fled = true; o.cast = null; ev(s, 'flee', { x: o.x, y: o.y }); } // ses sbires s'enfuient
  }
  // Coup reçu par le héros (src : { mob } ou { proj })
  function hurtHero(s, raw, src) {
    const h = s.hero;
    if (h.dead || h.iframes > 0 || h.invT > 0) return 'none'; // roulade : invulnérable
    if (h.shieldUp) {
      if (s.t - h.shieldAt <= MINI.SHIELD.parryWindow) { // parade parfaite : aucun dégât, coup renvoyé
        ev(s, 'parry', { x: h.x, y: h.y });
        if (src.mob && !src.proj) damageMob(s, src.mob, raw, { parry: true, from: h });
        return 'parry';
      }
      const b = Math.min(h.shield, raw);
      h.shield -= b; raw -= b; h.idle = 0;
      ev(s, 'block', { x: h.x, y: h.y, n: b });
      if (h.shield <= 0) { h.shieldUp = false; h.broken = MINI.SHIELD.breakTime; ev(s, 'shieldBreak', { x: h.x, y: h.y }); }
      if (raw <= 0) return 'block';
    }
    let d = Math.max(1, Math.round(raw * (1 - h.armor)));
    if (h.spinT > 0 && s.sk.ward) d = Math.max(1, Math.round(d * (1 - s.sk.ward))); // moulinet : la hache qui tournoie dévie une partie des coups
    if (!h.guardUsed) {
      const g = Math.min(1, fxSum(s, 'guard'));
      if (g > 0) { h.guardUsed = true; const a = Math.round(d * g); d -= a; ev(s, 'guard', { x: h.x, y: h.y, n: a }); }
    }
    if (d <= 0) return 'guard';
    h.hp -= d; s.taken += d; h.iframes = 0.25; h.hurt = 0.25; // taken : dégâts subis dans la salle (rapport)
    ev(s, 'hurt', { x: h.x, y: h.y, n: d, by: src.mob ? src.mob.type : null });
    if (src.mob && src.mob.dot && Math.random() < 0.5) h.dot = { k: src.mob.dot, dps: Math.max(1, src.mob.dmg * 0.15), t: 2 };
    if (s.hv) finishHarvest(s, true, true); // un coup interrompt la récolte
    if (h.hp <= 0) { h.hp = 0; h.dead = true; s.dead = true; ev(s, 'death', { x: h.x, y: h.y }); }
    return 'hit';
  }
  // Dangers de la zone (éboulement, piège, essaim, wagonnet, manque d'air) : ni bouclier ni parade, la roulade les évite
  // o : { kind, keep (ne coupe pas la récolte), raw (sans armure) }
  function envHurt(s, raw, o) {
    const h = s.hero;
    o = o || {};
    if (h.dead || h.invT > 0) return false;
    const d = Math.max(1, Math.round(raw * (o.raw ? 1 : 1 - h.armor * 0.5)));
    h.hp -= d; s.taken += d; h.hurt = 0.25;
    ev(s, 'hurt', { x: h.x, y: h.y, n: d, env: o.kind || 'env' });
    if (s.hv && !o.keep) finishHarvest(s, true, true);
    if (h.hp <= 0) { h.hp = 0; h.dead = true; s.dead = true; ev(s, 'death', { x: h.x, y: h.y }); }
    return true;
  }
  function hurtPet(s, p, raw) {
    if (p.hp <= 0) return;
    p.hp = Math.max(0, Math.round(p.hp - raw)); p.hurt = 0.25;
    ev(s, 'petHurt', { x: p.x, y: p.y, n: Math.round(raw), ko: p.hp <= 0 });
  }
  // cible d'un monstre : le héros, ou parfois un familier (20 %, plus avec la provocation ; à distance : seulement les tireurs)
  function chooseTarget(s, m) {
    const ok = petsAlive(s).filter((p) => !p.ranged || m.ranged);
    const chance = Math.min(0.6, GD.PETS.HIT_CHANCE + ok.reduce((a, p) => a + (p.fx.taunt || 0), 0));
    if (ok.length && Math.random() < chance) {
      const w = ok.map((p) => 1 + 4 * (p.fx.taunt || 0));
      let x = Math.random() * w.reduce((a, b) => a + b, 0);
      for (let i = 0; i < ok.length; i++) { x -= w[i]; if (x <= 0) return ok[i].idx; }
      return ok[ok.length - 1].idx;
    }
    return -1;
  }
  const targetOf = (s, m) => (m.target >= 0 && s.pets[m.target] && s.pets[m.target].hp > 0 ? s.pets[m.target] : s.hero);
  function moveToward(u, tx, ty, sp, dt, stop) {
    const dx = tx - u.x, dy = ty - u.y, d = Math.hypot(dx, dy);
    if (d <= (stop || 0) || d < 0.5) return false;
    const k = Math.min(d - (stop || 0), sp * dt) / d;
    u.x += dx * k; u.y += dy * k;
    return true;
  }
  // garde les corps dans l'arène et hors des obstacles (points de récolte, seau, ruches, étal du marchand)
  function keepIn(s, u, r) {
    u.x = clamp(u.x, IN.x0 + r - 18, IN.x1 - r + 18); u.y = clamp(u.y, IN.y0 + r - 18, IN.y1 - r + 18);
    const push = (ox, oy, or) => {
      const dx = u.x - ox, dy = u.y - oy, d = Math.hypot(dx, dy), m = or + r - 4;
      if (d < m && d > 0.01) { u.x = ox + (dx / d) * m; u.y = oy + (dy / d) * m; }
    };
    const C = s.cart;
    if (C && C.here && C.x !== undefined && u !== C) push(C.x, C.y, 20);
    for (const n of s.nodes) if (n.left > 0) push(n.x, n.y, n.r);
    for (const hv of s.hives) if (!hv.broken) push(hv.x, hv.y, hv.r);
    const Mc = s.room.merchant;
    if (Mc) push(Mc.x, Mc.y, Mc.r);
  }
  function shoot(s, owner, x, y, tx, ty, o) {
    const a = Math.atan2(ty - y, tx - x), sp = o.speed;
    s.projs.push({ owner, x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: o.range / sp, dmg: o.dmg, kind: o.kind, crit: o.crit, src: o.src, pet: o.pet, r: o.r || 8, scale: o.scale || 1,
      pierce: o.pierce || 0, splash: o.splash || 0, freeze: o.freeze || 0, burn: o.burn || 0, boom: o.boom || null, charged: o.charged || 0 });
  }
  function spawnReinf(s, n) {
    for (let k = 0; k < n; k++) s.mobs.push(liveMob(reinfSpec(s.mode, s.room.seed, s.room.room, s.room.tier, s.reinfN++), { aggro: true }));
    ev(s, 'reinforce');
  }
  // colère de la forêt : des tréants surgissent des bords de la salle
  function spawnWrath(s, n) {
    if (n <= 0) return;
    for (let k = 0; k < n; k++) s.mobs.push(liveMob(wrathSpec(s.mode, s.room.seed, s.room.room, s.wrathN++), { aggro: true }));
    ev(s, 'wrath', { n });
  }
  // diviseur tué : ses 2 petits jaillissent de part et d'autre (un court instant sonnés)
  function spawnSplit(s, m) {
    const B = MINI.BEHAVIORS.split;
    for (let k = 0; k < B.n; k++) {
      const c = splitSpec(s.room, SPLIT0 + m.i * 2 + k), a = (k / B.n) * Math.PI * 2 + Math.random();
      if (!c) return;
      s.mobs.push(liveMob(c, { x: m.x + Math.cos(a) * m.r, y: m.y + Math.sin(a) * m.r * 0.7, aggro: true, stun: B.pop, cdT: 0.6 + k * 0.3 }));
    }
    ev(s, 'split', { x: m.x, y: m.y });
  }

  // input : { mx, my (déplacement -1..1), ax, ay (visée, coordonnées de l'arène), attack, shield (maintenus), skill, potion, roll (appuis),
  //           hv : liste des gestes du mini-jeu de récolte ('strike' ; 'L' / 'R' ; { k: 'pick', slot }) }
  function stepSim(s, dtReal, input) {
    const dr = Math.min(0.05, dtReal), ts = s.timeScale == null ? 1 : s.timeScale;
    const dt = dr * ts; // (le panneau du seau ralentit le jeu ; la récolte, non : les monstres continuent d'avancer)
    if (dt <= 0 || s.dead || s.exitReached) return;
    let inp = input || {};
    // nouveau clic (le bouton d'attaque n'était pas déjà enfoncé) : lance une récolte sur un point visé
    const press = !!inp.attack && !s.prevAtk;
    s.prevAtk = !!inp.attack;
    // récolte en mini-jeu : elle avance en temps réel ; le héros reste sur place (Espace : il lâche tout et roule)
    if (s.hv) {
      stepHarvest(s, dr, inp);
      if (s.hv) inp = { ax: inp.ax, ay: inp.ay, potion: inp.potion };
      if (s.dead) return;
    }
    s.t += dt;
    const h = s.hero;
    /* --- héros --- */
    h.iframes = Math.max(0, h.iframes - dt); h.hurt = Math.max(0, h.hurt - dt); h.swing = Math.max(0, h.swing - dt);
    h.atkCd -= dt; h.skillCd -= dt; h.broken = Math.max(0, h.broken - dt);
    h.rollT = Math.max(0, h.rollT - dt); h.invT = Math.max(0, h.invT - dt); h.rootT = Math.max(0, h.rootT - dt); h.slowT = Math.max(0, h.slowT - dt);
    if (h.dot) { h.dot.t -= dt; if (h.invT <= 0) { h.hp -= h.dot.dps * dt; s.taken += h.dot.dps * dt; } if (h.dot.t <= 0) h.dot = null; if (h.hp <= 0) { h.hp = 0; h.dead = true; s.dead = true; ev(s, 'death', { x: h.x, y: h.y }); return; } }
    const SK = s.sk, busy = !!(h.dash || h.blink); // ruée, sauts de l'ombre : le héros ne fait rien d'autre
    // arc bandé (tir chargé) : il se charge tant que E est maintenu, la flèche part quand on relâche
    if (h.charge !== null) { if (inp.skillHold && !busy) h.charge = Math.min(SK.full * 2, h.charge + dt); else releaseCharge(s); }
    // déplacement demandé (piège de chasseur : immobilisé un instant)
    let mx = busy ? 0 : inp.mx || 0, my = busy ? 0 : inp.my || 0;
    if (h.rootT > 0) { mx = 0; my = 0; }
    const ml = Math.hypot(mx, my);
    if (ml > 1) { mx /= ml; my /= ml; }
    // roulade (Espace) : bond dans la direction du déplacement (ou vers la visée), puis invulnérable
    const RO = MINI.ROLL;
    if (inp.roll && h.rollT <= 0 && h.rootT <= 0 && !busy) {
      if (h.stamina >= RO.cost) {
        if (h.spinT > 0) h.spinT = 0; // la roulade arrête le moulinet…
        if (h.charge !== null) cancelCharge(s); // … et détend l'arc
        let dx = mx, dy = my;
        if (ml < 0.1) { dx = Math.cos(h.face); dy = Math.sin(h.face); }
        const dl = Math.hypot(dx, dy) || 1;
        h.rollDx = dx / dl; h.rollDy = dy / dl; h.rollT = RO.dash; h.invT = RO.invuln;
        h.stamina -= RO.cost; h.restT = 0; h.shieldUp = false; h.sprinting = false;
        ev(s, 'roll', { x: h.x, y: h.y, a: Math.atan2(h.rollDy, h.rollDx) });
      } else ev(s, 'tired', { x: h.x, y: h.y });
    }
    const rolling = h.rollT > 0;
    // bouclier (clic droit maintenu) : parade parfaite si un coup arrive juste après l'avoir levé
    if (inp.shield && h.charge !== null) cancelCharge(s); // lever le bouclier détend l'arc
    if (inp.shield && h.broken <= 0 && h.shield > 0 && !rolling && !busy && h.spinT <= 0) { if (!h.shieldUp) { h.shieldUp = true; h.shieldAt = s.t; ev(s, 'raise'); } }
    else h.shieldUp = false;
    if (!h.shieldUp) { h.idle += dt; if (h.idle > MINI.SHIELD.regenDelay) h.shield = Math.min(h.shieldMax, h.shield + h.shieldMax * MINI.SHIELD.regen * dt); }
    // sprint (Maj) : ×1,5 tant qu'il reste de l'endurance ; elle remonte après une courte pause (pas pendant l'invulnérabilité d'une roulade)
    const SP = MINI.SPRINT;
    h.sprinting = !rolling && !!inp.sprint && ml > 0.1 && !h.shieldUp && h.stamina > (h.sprinting ? 0 : SP.min);
    if (h.sprinting || h.invT > 0) { if (h.sprinting) h.stamina = Math.max(0, h.stamina - SP.drain * dt); h.restT = 0; }
    else { h.restT += dt; if (h.restT > SP.delay) h.stamina = Math.min(h.staminaMax, h.stamina + SP.regen * dt); }
    if (h.dash) dashStep(s, dt); // ruée de la lance
    else if (rolling) { h.x += h.rollDx * RO.speed * dt; h.y += h.rollDy * RO.speed * dt; h.moving = true; }
    else {
      const skMove = h.spinT > 0 || h.charge !== null ? SK.move : 1; // moulinet, arc bandé : plus lent
      const sp = h.speed * skMove * (h.shieldUp ? MINI.SHIELD.slow : 1) * (h.sprinting ? SP.mult : 1) * s.slow * heroSlow(s); // (gel, toile : ralenti)
      h.x += mx * sp * dt; h.y += my * sp * dt; h.moving = ml > 0.1;
    }
    // la sortie (ouverture d'un côté) permet de franchir le mur
    const ex = s.room.exit;
    if (s.exitOpen && ex.kind === 'side') {
      const along = ex.side === 'n' || ex.side === 's' ? Math.abs(h.x - ex.x) : Math.abs(h.y - ex.y);
      const out = ex.side === 'n' ? h.y < A.WALL : ex.side === 's' ? h.y > A.H - A.WALL : ex.side === 'w' ? h.x < A.WALL : h.x > A.W - A.WALL;
      if (along < ex.w / 2 - 8 && out) { s.exitReached = true; ev(s, 'leave'); return; }
      if (along < ex.w / 2 - 8) { h.x = clamp(h.x, 4, A.W - 4); h.y = clamp(h.y, 4, A.H - 4); } else keepIn(s, h, h.r);
    } else keepIn(s, h, h.r);
    if (s.exitOpen && ex.kind === 'hole' && dist(h, ex) < ex.r - 4) { s.exitReached = true; ev(s, 'leave'); return; }
    if (inp.ax !== undefined && !busy) { h.aimX = inp.ax; h.aimY = inp.ay; }
    h.face = s.hv ? Math.atan2(s.hv.node.y - h.y, s.hv.node.x - h.x) : h.dash ? h.dash.a : Math.atan2(h.aimY - h.y, h.aimX - h.x);
    // attaque / récolte (même bouton) : un nouveau clic sur un point de récolte lance le mini-jeu de récolte
    if (inp.attack && !h.shieldUp && !rolling && !s.hv && !busy && h.spinT <= 0 && h.charge === null) {
      const node = harvestTarget(s);
      // un monstre tout près : le clic attaque au lieu de lancer le mini-jeu de récolte (pas de récolte lancée par erreur)
      const near = node && !s.hvSkip && s.mobs.some((m) => hittable(m) && dist(h, m) < h.r + (m.r || 0) + HV.SAFE);
      if (near && press) ev(s, 'hvNear');
      if (node && !s.hvSkip && !near) { if (press) startHarvest(s, node); }
      else if (h.atkCd <= 0) { if (node && !near) harvest(s, node); else attack(s); }
    }
    // compétence (E) ; celles qui durent (moulinet, ruée, sauts de l'ombre) avancent ici
    if (inp.skill && h.skillCd <= 0 && !h.shieldUp && !rolling && !s.hv && !busy && h.spinT <= 0 && h.charge === null) skill(s);
    if (h.spinT > 0) spinStep(s, dt);
    if (h.blink) blinkStep(s, dt);
    if (s.dead) return;
    // potion (A)
    if (inp.potion && s.potions > 0 && h.hp < h.max) {
      s.potions--; h.hp = Math.min(h.max, h.hp + Math.round(h.max * MINI.POTION_HEAL)); s.ops.push(['pot']);
      ev(s, 'potion', { x: h.x, y: h.y });
    }
    // fontaine (salle de repos)
    const F = s.room.fountain;
    if (F && s.fountainLeft > 0 && dist(h, F) < F.r + 40 && h.hp < h.max) {
      const k = Math.min(dt, s.fountainLeft);
      s.fountainLeft -= k; h.hp = Math.min(h.max, h.hp + MINI.FOUNTAIN.hps * k);
      if (Math.random() < dt * 4) ev(s, 'heal', { x: h.x, y: h.y });
    }
    // ramassage des butins et des tas de ressources (pas pendant une récolte)
    if (!s.hv) for (let i = s.drops.length - 1; i >= 0; i--) {
      const d = s.drops[i];
      if (dist(h, d) > h.r + 16) continue;
      if (d.t) {
        if (addTrophy(s.bag, s.bagCap, d.t)) { s.ops.push(['p', d.id, 1]); s.drops.splice(i, 1); ev(s, 'pickup', { x: d.x, y: d.y, t: d.t }); }
        else bagFull(s);
      } else {
        const got = addRes(s.bag, s.bagCap, d.r, d.n);
        if (got > 0) { s.ops.push(['p', d.id, got]); d.n -= got; ev(s, 'pickup', { x: d.x, y: d.y, r: d.r, n: got }); if (d.n <= 0) s.drops.splice(i, 1); }
        else bagFull(s);
      }
    }
    /* --- monstres --- */
    s.hidden = heroHidden(s);
    for (const m of s.mobs) if (!m.dead) stepMob(s, m, dt);
    // les monstres ne s'empilent pas (ceux qui sont sous terre, en l'air ou en téléportation passent)
    const alive = s.mobs.filter(hittable);
    for (let i = 0; i < alive.length; i++) for (let j = i + 1; j < alive.length; j++) {
      const a = alive[i], b = alive[j], dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, m = (a.r + b.r) * 0.9;
      if (d < m) { const k = (m - d) / 2 / d; a.x -= dx * k; a.y -= dy * k; b.x += dx * k; b.y += dy * k; }
    }
    /* --- familiers --- */
    for (const p of s.pets) stepPet(s, p, dt);
    /* --- projectiles, attaques annoncées au sol, flaques et toiles --- */
    stepProjs(s, dt);
    stepHeroFx(s, dt);
    stepBlasts(s, dt);
    if (s.dead) return;
    stepHazards(s, dt);
    /* --- dangers et curiosités de la zone --- */
    stepZone(s, dt);
    if (s.dead) return;
    /* --- sortie et renforts --- */
    if (!s.exitOpen && s.t >= s.exitAt) openExit(s);
    // renforts : 20 s après l'entrée dans la salle, puis toutes les 5 s ; jamais en salle d'élite, de gardien ou d'événement
    if (s.room.boss < 0 && !s.room.noReinf && s.t >= reinfAfter(s.room.room) && s.t >= s.reinfT) { const R2 = MINI.REINFORCE; s.reinfT = s.t + R2.every; spawnReinf(s, R2.count); }
  }
  function bagFull(s) { if (!s.fullT || s.t > s.fullT) { s.fullT = s.t + 1.2; ev(s, 'bagfull', { x: s.hero.x, y: s.hero.y }); } }

  // point de récolte visé : sous le curseur, ou devant le héros, à portée
  function harvestTarget(s) {
    const h = s.hero;
    let best = null, bd = Infinity;
    for (const n of s.nodes) {
      if (n.left <= 0) continue;
      const dh = dist(h, n);
      if (dh > H.harvestReach + n.r * 0.5) continue;
      const dAim = Math.hypot(h.aimX - n.x, h.aimY - n.y);
      const ang = Math.abs(Math.atan2(Math.sin(Math.atan2(n.y - h.y, n.x - h.x) - h.face), Math.cos(Math.atan2(n.y - h.y, n.x - h.x) - h.face)));
      if (dAim > n.r + 34 && ang > 0.8) continue;
      // un monstre (ou un lapin voleur, une ruche) visé passe avant la récolte
      if (s.mobs.some((m) => hittable(m) && dist(h, m) < dh && Math.hypot(h.aimX - m.x, h.aimY - m.y) < m.r + 30)) continue;
      if (s.rabbits.some((rb) => rabbitOut(rb) && Math.hypot(h.aimX - rb.x, h.aimY - rb.y) < 34)) continue;
      if (s.hives.some((hv) => !hv.broken && Math.hypot(h.aimX - hv.x, h.aimY - hv.y) < hv.r + 16)) continue;
      if (dAim < bd) { bd = dAim; best = n; }
    }
    return best;
  }
  // Récolte rapide (réglage « sans mini-jeu ») : coup après coup, rendement ×1
  function harvest(s, n) {
    const h = s.hero, res = GD.RES_IDS[n.k];
    h.atkCd = H.atkCd / (1 + h.haste); h.swing = 0.22;
    h.lootFrac += MINI.HARVEST.perHit * (1 + fxSum(s, 'loot'));
    const want = Math.min(n.left, Math.floor(h.lootFrac));
    if (want <= 0) return;
    const got = addRes(s.bag, s.bagCap, res, want);
    if (got <= 0) { h.lootFrac = Math.min(h.lootFrac, MINI.HARVEST.perHit); return bagFull(s); }
    h.lootFrac -= got; n.left -= got; n.shake = 0.2;
    s.ops.push(['h', n.i, got]);
    ev(s, 'harvest', { x: n.x, y: n.y, r: res, n: got, gold: !!n.gold });
    if (n.left <= 0) { ev(s, 'depleted', { x: n.x, y: n.y }); if (s.mode === 'foret') fellTree(s, n, null); }
  }

  /* ============================== Récolte en mini-jeu ============================== */
  // emplacements des baies sur le buisson de la clairière (coordonnées 0..1 du panneau de cueillette)
  const BERRY_SLOTS = [[0.24, 0.32], [0.5, 0.2], [0.76, 0.32], [0.16, 0.6], [0.4, 0.5], [0.62, 0.52], [0.85, 0.62], [0.5, 0.8]];
  function startHarvest(s, n) {
    const h = s.hero, res = GD.RES_IDS[n.k];
    if (resRoom(s.bag, s.bagCap, res) <= 0) { bagFull(s); return false; }
    const C = HV[s.mode], lvl = s.tool || 0;
    // une récolte prend au plus un « morceau » du point (les gros points en demandent plusieurs)
    const hv = { mode: s.mode, node: n, t: 0, scores: [], total: 0, fumbles: 0, raw: Math.min(n.left, chunkOf(s)) };
    if (s.mode === 'mine') { hv.total = C.strikes; minePass(hv, lvl, 0.3); }
    else if (s.mode === 'foret') {
      hv.total = C.beats; hv.win = C.good + C.toolWin * lvl; hv.pwin = C.perfect + C.toolWin * lvl * 0.5;
      hv.beats = Array.from({ length: C.beats }, (_, i) => ({ t: C.lead + i * C.every, side: i % 2 ? 'R' : 'L', score: null }));
      hv.end = C.lead + (C.beats - 1) * C.every + hv.win;
    } else {
      // apparitions de baies : mûres, vertes, empoisonnées ; une dorée si le buisson en cache une
      hv.dur = C.time + C.toolTime * lvl; hv.life = C.life + C.toolLife * lvl;
      hv.berries = []; hv.picked = 0; hv.green = 0; hv.ripe = 0; hv.combo = 0; hv.best = 0;
      for (let t = 0.15; t < hv.dur - hv.life * 0.55; t += C.every[0] + Math.random() * (C.every[1] - C.every[0])) {
        const r = Math.random();
        hv.berries.push({ kind: r < C.ripe ? 'ripe' : r < C.ripe + C.green ? 'green' : 'poison', t0: t, slot: -1, picked: false, gone: false });
      }
      if (n.gb && !n.gbOut && hv.berries.length > 2) hv.berries[1 + Math.floor(Math.random() * (hv.berries.length - 2))].kind = 'gold';
    }
    s.hv = hv;
    h.face = Math.atan2(n.y - h.y, n.x - h.x); h.sprinting = false; h.shieldUp = false; h.swing = 0;
    ev(s, 'hvStart', { mode: s.mode, x: n.x, y: n.y });
    return true;
  }
  // caverne : nouveau passage du curseur (une zone « bon coup » au hasard, son centre « parfait »)
  function minePass(hv, lvl, pause) {
    const C = HV.mine;
    hv.pass = { t: 0, c: C.zone[0] + Math.random() * (C.zone[1] - C.zone[0]), good: C.good + C.toolGood * lvl, perfect: C.perfect + C.toolPerfect * lvl, pause: pause || 0 };
  }
  const mineCursor = (hv) => Math.min(1, hv.pass.t / HV.mine.pass); // position du curseur (0..1)
  const chunkOf = (s) => Math.round(HV.CHUNK[0] + HV.CHUNK[1] * s.room.room); // ce qu'une récolte peut prendre au plus
  // la forêt : l'arbre tombe vers la visée (curseur loin de l'arbre), sinon à l'opposé du héros
  function fallAngle(s, n) {
    const h = s.hero, dx = h.aimX - n.x, dy = h.aimY - n.y;
    return Math.hypot(dx, dy) > 44 ? Math.atan2(dy, dx) : Math.atan2(n.y - h.y, n.x - h.x);
  }
  const gestures = (inp) => (Array.isArray(inp.hv) ? inp.hv : []);
  function stepHarvest(s, dr, inp) {
    const hv = s.hv, n = hv.node, C = HV[hv.mode];
    if (inp.roll) { finishHarvest(s, true); return; } // Espace : on lâche tout (et on roule)
    if (gestures(inp).includes('stop')) { finishHarvest(s, true); return; } // bouton « ✖ Arrêter » : on lâche tout, sans rouler
    if (n.left <= 0) { finishHarvest(s, true); return; } // point vidé entre-temps (lapin voleur, sécheresse)
    hv.t += dr;
    const keys = gestures(inp);
    if (hv.mode === 'mine') {
      const P = hv.pass;
      if (P.pause > 0) { P.pause -= dr; return; }
      P.t += dr;
      const hit = keys.some((k) => k === 'strike' || (k && k.k === 'strike'));
      if (!hit && P.t < C.pass) return;
      const d = Math.abs(mineCursor(hv) - P.c);
      const sc = hit ? (d <= P.perfect ? HV.SCORE.perfect : d <= P.good ? HV.SCORE.good : HV.SCORE.miss) : HV.SCORE.miss;
      hv.scores.push(sc); n.shake = 0.22;
      ev(s, 'hvHit', { mode: 'mine', q: sc, x: n.x, y: n.y, k: hv.scores.length });
      if (sc === HV.SCORE.perfect) { s.zc.pf++; if (n.gem && !n.gemOut) dropZoneLoot(s, n, 'gemme', 'g' + n.i, n.x + 26, n.y + 18); }
      if (hv.scores.length >= hv.total) { finishHarvest(s, false); return; }
      minePass(hv, s.tool || 0, sc > 0 ? C.pause : C.missPause);
    } else if (hv.mode === 'foret') {
      for (const k of keys) {
        const side = k === 'L' || k === 'R' ? k : k && (k.k === 'L' || k.k === 'R') ? k.k : null;
        if (!side) continue;
        const b = hv.beats.find((x) => x.score === null && Math.abs(hv.t - x.t) <= hv.win);
        if (!b) { hv.fumbles++; ev(s, 'hvFumble', { x: n.x, y: n.y }); continue; }
        b.score = b.side !== side ? HV.SCORE.miss : Math.abs(hv.t - b.t) <= hv.pwin ? HV.SCORE.perfect : HV.SCORE.good;
        n.shake = 0.18;
        ev(s, 'hvHit', { mode: 'foret', q: b.score, x: n.x, y: n.y, side, wrong: b.side !== side });
      }
      for (const b of hv.beats) if (b.score === null && hv.t > b.t + hv.win) { b.score = HV.SCORE.miss; ev(s, 'hvHit', { mode: 'foret', q: 0, x: n.x, y: n.y, late: true }); }
      if (hv.t >= hv.end) { hv.scores = hv.beats.map((b) => b.score || 0); finishHarvest(s, false); }
    } else {
      for (const b of hv.berries) {
        if (b.slot < 0 && hv.t >= b.t0) {
          const used = new Set(hv.berries.filter((x) => x.slot >= 0 && !x.gone && !x.picked).map((x) => x.slot));
          const freeSlots = BERRY_SLOTS.map((_, i) => i).filter((i) => !used.has(i));
          if (!freeSlots.length) { b.t0 += 0.1; continue; }
          b.slot = freeSlots[Math.floor(Math.random() * freeSlots.length)]; b.at = hv.t;
          if (b.kind === 'ripe') hv.ripe++;
        }
        if (b.slot >= 0 && !b.gone && !b.picked && hv.t > b.at + hv.life * (b.kind === 'gold' ? 0.7 : 1)) b.gone = true;
      }
      for (const k of keys) {
        if (!k || k.k !== 'pick') continue;
        const b = hv.berries.find((x) => x.slot === k.slot && !x.gone && !x.picked && x.slot >= 0);
        if (!b) continue;
        b.picked = true;
        if (b.kind === 'ripe') { hv.picked++; hv.combo++; hv.best = Math.max(hv.best, hv.combo); }
        else if (b.kind === 'green') { hv.green++; hv.combo = 0; }
        else if (b.kind === 'poison') { hv.combo = 0; envHurt(s, C.poisonDmg * s.hero.max, { keep: true, raw: true, kind: 'poison' }); }
        else if (b.kind === 'gold') { n.gbOut = true; s.zc.gb++; const hh = s.hero, g = Math.round(hh.max * C.goldHeal); hh.hp = Math.min(hh.max, hh.hp + g); ev(s, 'goldBerry', { x: hh.x, y: hh.y, n: g }); }
        ev(s, 'hvPick', { kind: b.kind, slot: b.slot, combo: hv.combo, x: n.x, y: n.y });
        if (s.dead) return;
      }
      const pending = hv.berries.some((b) => !b.gone && !b.picked);
      if (hv.t >= hv.dur || (!pending && hv.t > 0.6)) finishHarvest(s, false);
    }
  }
  // score de la récolte (0..1)
  function harvestScore(hv) {
    if (hv.mode === 'mine') return avg(hv.scores);
    if (hv.mode === 'foret') return clamp(avg(hv.beats.filter((b) => b.score !== null).map((b) => b.score)) - 0.08 * hv.fumbles, 0, 1);
    return clamp((hv.picked - HV.champ.greenPenalty * hv.green) / Math.max(1, hv.ripe) + (hv.best >= HV.champ.combo ? 0.1 : 0), 0, 1);
  }
  // fin de la récolte : rendement selon le score (interrompue : seulement la part faite)
  function finishHarvest(s, interrupted, hurt) {
    const hv = s.hv;
    if (!hv) return;
    s.hv = null;
    const n = hv.node, h = s.hero, res = GD.RES_IDS[n.k], q = harvestScore(hv);
    let frac = 1;
    if (interrupted) frac = hv.mode === 'mine' ? hv.scores.length / hv.total : hv.mode === 'foret' ? hv.beats.filter((b) => b.score !== null).length / hv.total : Math.min(1, hv.t / hv.dur);
    h.atkCd = Math.max(h.atkCd, 0.25);
    ev(s, 'hvEnd', { mode: hv.mode, q, interrupted: !!interrupted, hurt: !!hurt, x: n.x, y: n.y });
    const raw = Math.min(n.left, Math.round(Math.min(n.left, hv.raw) * frac));
    if (raw <= 0) return;
    const mul = (HV.MIN + (HV.MAX - HV.MIN) * q) * (1 + HV.TOOL * (s.tool || 0)) * (1 + Math.min(0.5, fxSum(s, 'loot')));
    const want = Math.max(1, Math.round(raw * mul));
    const got = addRes(s.bag, s.bagCap, res, want);
    if (got <= 0) { bagFull(s); return; }
    const used = got >= want ? raw : Math.min(raw, Math.max(1, Math.ceil(got / mul)));
    n.left -= used; n.shake = 0.3;
    s.ops.push(['h', n.i, got]);
    ev(s, 'harvest', { x: n.x, y: n.y, r: res, n: got, gold: !!n.gold, q, mul });
    if (got < want) bagFull(s);
    if (n.left <= 0) {
      ev(s, 'depleted', { x: n.x, y: n.y });
      if (s.mode === 'foret') fellTree(s, n, interrupted ? null : q);
    }
  }
  // un arbre abattu : il tombe (en rythme : il écrase et assomme les monstres), la forêt se met en colère
  function fellTree(s, n, q) {
    s.felled++;
    const h = s.hero;
    if (q !== null && q !== undefined) {
      const F = HV.foret.fall, a = fallAngle(s, n), lvl = s.tool || 0;
      const dmg = heroDmg(s) * F.dmg * (1 + F.tool * lvl) * (0.6 + 0.4 * q);
      let hits = 0;
      for (const m of s.mobs) {
        if (!hittable(m)) continue;
        const dx = m.x - n.x, dy = m.y - n.y, along = dx * Math.cos(a) + dy * Math.sin(a), side = Math.abs(-dx * Math.sin(a) + dy * Math.cos(a));
        if (along > 0 && along < F.len + m.r && side < F.w + m.r) { damageMob(s, m, dmg, { env: 'tree' }); if (!m.dead) m.stun = Math.max(m.stun, F.stun); hits++; }
      }
      for (const hv of s.hives) if (!hv.broken) { const dx = hv.x - n.x, dy = hv.y - n.y, along = dx * Math.cos(a) + dy * Math.sin(a); if (along > 0 && along < F.len && Math.abs(-dx * Math.sin(a) + dy * Math.cos(a)) < F.w + hv.r) breakHive(s, hv); }
      s.zc.th += hits;
      ev(s, 'treeFall', { x: n.x, y: n.y, a, len: F.len, hits });
      if (n.sap && !n.sapOut && q >= HV.foret.sap) dropZoneLoot(s, n, 'seve', 's' + n.i, n.x + Math.cos(a) * F.len * 0.75, n.y + Math.sin(a) * F.len * 0.75);
    } else ev(s, 'treeFall', { x: n.x, y: n.y, a: Math.atan2(n.y - h.y, n.x - h.x), len: 150, hits: 0, soft: true });
    // colère de la forêt : trop d'arbres abattus dans la salle
    const W = Z.foret.wrath;
    if (s.felled === W.at) spawnWrath(s, Math.min(W.first, W.max - s.wrathN));
    else if (s.felled > W.at && s.wrathN < W.max) spawnWrath(s, 1);
  }

  /* ============================== Combat ============================== */
  // un point (x, y, rayon r) est-il dans l'arc du coup du héros ?
  function inArc(h, x, y, r, reach, arc) {
    const d = Math.hypot(x - h.x, y - h.y), a = Math.atan2(y - h.y, x - h.x), da = Math.abs(Math.atan2(Math.sin(a - h.face), Math.cos(a - h.face)));
    return d <= reach + r && (da <= arc || d < r + h.r + 6);
  }
  function attack(s) {
    const h = s.hero, W = s.weapon, crit = Math.random() < h.crit + (h.buff.crit || 0) + (W.crit || 0), dmg = heroDmg(s) * W.dmg * (crit ? 2 : 1);
    h.lastAtk = s.t;
    h.atkCd = W.cd / (1 + h.haste);
    if (W.style === 'melee') {
      h.swing = 0.22;
      ev(s, 'swing', { x: h.x, y: h.y, a: h.face, reach: W.reach, arc: W.arc });
      for (const m of s.mobs) {
        if (!hittable(m) || !inArc(h, m.x, m.y, m.r, W.reach, W.arc)) continue;
        damageMob(s, m, dmg, { crit, from: h });
        if (!m.dead && W.stun && Math.random() < W.stun) { m.stun = Math.max(m.stun, 0.8); ev(s, 'status', { x: m.x, y: m.y - m.r * 2, s: '💫' }); }
      }
      for (const hv of s.hives) if (!hv.broken && inArc(h, hv.x, hv.y, hv.r, W.reach, W.arc)) hitHive(s, hv);
      for (const rb of s.rabbits) if (rabbitOut(rb) && inArc(h, rb.x, rb.y, 12, W.reach, W.arc)) catchRabbit(s, rb);
    } else {
      h.swing = 0.18;
      ev(s, 'shoot', { x: h.x, y: h.y });
      shoot(s, 'hero', h.x + Math.cos(h.face) * 16, h.y - 18 + Math.sin(h.face) * 16, h.aimX, h.aimY - 18,
        { speed: W.speed, range: W.range, dmg, kind: W.proj, crit, pierce: W.pierce, splash: W.splash, freeze: W.freeze, burn: W.burn });
    }
  }
  /* ============================== Compétences des armes (E) ==============================
   * Une par arme (MINI.SKILLS, s.sk). Dégâts en multiples des dégâts du héros (sans le multiplicateur de l'arme) ;
   * étourdissement et gel moitié moins longs sur un gardien. */
  const ccOn = (m, v) => (m.boss ? v * 0.5 : v);
  // compétence de zone : touche les monstres (fn), les ruches et les lapins dans la zone test(x, y, r) ; renvoie le nombre de monstres
  function skillHit(s, test, fn) {
    let n = 0;
    for (const m of s.mobs) if (hittable(m) && test(m.x, m.y, m.r)) { fn(m); n++; }
    for (const hv of s.hives) if (!hv.broken && test(hv.x, hv.y, hv.r)) hitHive(s, hv);
    for (const rb of s.rabbits) if (rabbitOut(rb) && test(rb.x, rb.y, 12)) catchRabbit(s, rb);
    return n;
  }
  const inCircle = (x, y, r) => (px, py, pr) => Math.hypot(px - x, py - y) <= r + pr;
  // point visé, ramené à la portée de la compétence
  function aimAt(s, range) {
    const h = s.hero, d = Math.min(range, Math.hypot(h.aimX - h.x, h.aimY - h.y));
    return { x: clamp(h.x + Math.cos(h.face) * d, IN.x0, IN.x1), y: clamp(h.y + Math.sin(h.face) * d, IN.y0, IN.y1) };
  }
  function skill(s) {
    const h = s.hero, SK = s.sk, base = heroDmg(s);
    if (SK.id === 'ombre' && !shadowTargets(s).length) { h.skillCd = 0.4; ev(s, 'noTarget', { x: h.x, y: h.y }); return; } // personne à portée
    h.skillCd = SK.cd; h.swing = 0.3; h.lastAtk = s.t;
    switch (SK.id) {
      case 'seisme': { // une onde part devant le héros et fend le sol (voir stepHeroFx)
        s.heroFx.push({ k: 'quake', x: h.x, y: h.y, a: h.face, half: SK.half, len: SK.len, d: 0, dmg: base * SK.dmg, hit: [], hh: [] });
        ev(s, 'skill', { kind: SK.id, x: h.x, y: h.y, a: h.face, len: SK.len, half: SK.half });
        break;
      }
      case 'moulinet': // il tournoie (spinStep) : la première frappe tout de suite
        h.spinT = SK.dur; h.spinN = SK.n; h.spinTick = 0;
        ev(s, 'skill', { kind: SK.id, x: h.x, y: h.y, r: SK.r });
        break;
      case 'percee': // ruée vers la visée (dashStep), invulnérable pendant ce temps
        h.dash = { a: h.face, left: SK.len, hit: [] }; h.invT = Math.max(h.invT, SK.len / SK.speed + 0.1);
        h.shieldUp = false; h.sprinting = false;
        ev(s, 'skill', { kind: SK.id, x: h.x, y: h.y, a: h.face, len: SK.len });
        break;
      case 'ombre': // 3 sauts dans le dos des monstres proches (blinkStep), invulnérable pendant ce temps
        h.blink = { k: 0, t: 0, last: -1 }; h.invT = Math.max(h.invT, SK.gap * SK.n + 0.15);
        h.shieldUp = false; h.sprinting = false;
        ev(s, 'skill', { kind: SK.id, x: h.x, y: h.y });
        break;
      case 'moisson': { // grand cercle autour du héros ; chaque monstre touché soigne
        const n = skillHit(s, inCircle(h.x, h.y, SK.r), (m) => damageMob(s, m, base * SK.dmg, { from: h }));
        const heal = Math.min(n, SK.healMax) * Math.max(1, Math.round(h.max * SK.heal)), got = Math.min(heal, h.max - h.hp);
        if (got > 0) { h.hp += got; ev(s, 'skillHeal', { x: h.x, y: h.y, n: got }); }
        ev(s, 'skill', { kind: SK.id, x: h.x, y: h.y, r: SK.r, n });
        break;
      }
      case 'pluie': { // les flèches tombent après un court instant, plusieurs fois
        const p = aimAt(s, SK.range);
        s.heroFx.push({ k: 'rain', x: p.x, y: p.y, r: SK.r, t: -SK.delay, n: SK.n, tick: 0, dmg: base * SK.dmg });
        ev(s, 'skill', { kind: SK.id, x: p.x, y: p.y, r: SK.r });
        break;
      }
      case 'explosif': // un carreau qui explose au premier contact (stepProjs)
        ev(s, 'skill', { kind: SK.id, x: h.x, y: h.y });
        shoot(s, 'hero', h.x + Math.cos(h.face) * 16, h.y - 18 + Math.sin(h.face) * 16, h.aimX, h.aimY - 18,
          { speed: SK.speed, range: SK.range, dmg: 0, kind: 'bolt', scale: 1.5, boom: { r: SK.r, dmg: base * SK.dmg } });
        break;
      case 'tircharge': // l'arc se bande tant que E est maintenu (stepSim), la flèche part au relâchement (releaseCharge)
        h.charge = 0; h.skillCd = 0; h.swing = 0;
        ev(s, 'chargeStart', { x: h.x, y: h.y });
        break;
      case 'nova': { // explosion là où l'on vise
        const p = aimAt(s, SK.range);
        skillHit(s, inCircle(p.x, p.y, SK.r), (m) => damageMob(s, m, base * SK.dmg, { from: p }));
        ev(s, 'skill', { kind: SK.id, x: p.x, y: p.y, r: SK.r });
        break;
      }
      case 'blizzard': { // tempête de neige : ralentit, puis gèle ceux qui y restent
        const p = aimAt(s, SK.range);
        s.heroFx.push({ k: 'blizzard', x: p.x, y: p.y, r: SK.r, t: 0, dur: SK.dur, n: SK.n, tick: 0, dmg: base * SK.dmg, inT: {}, froze: [] });
        ev(s, 'skill', { kind: SK.id, x: p.x, y: p.y, r: SK.r });
        break;
      }
      case 'meteore': { // annoncé au sol, puis il s'écrase
        const p = aimAt(s, SK.range);
        s.heroFx.push({ k: 'meteor', x: p.x, y: p.y, r: SK.r, t: SK.delay, T: SK.delay, dmg: base * SK.dmg });
        ev(s, 'skill', { kind: SK.id, x: p.x, y: p.y, r: SK.r, delay: SK.delay });
        break;
      }
      default: // tourbillon autour du héros
        skillHit(s, inCircle(h.x, h.y, SK.r), (m) => damageMob(s, m, base * SK.dmg, { from: h }));
        ev(s, 'skill', { kind: 'tourbillon', x: h.x, y: h.y, r: SK.r });
    }
  }
  // moulinet : une frappe tout autour toutes les dur / n secondes, en avançant (plus lentement)
  function spinStep(s, dt) {
    const h = s.hero, SK = s.sk;
    h.spinTick -= dt;
    if (h.spinTick <= 0 && h.spinN > 0) {
      h.spinN--; h.spinTick += SK.dur / SK.n; h.swing = 0.2; h.lastAtk = s.t;
      skillHit(s, inCircle(h.x, h.y, SK.r), (m) => damageMob(s, m, heroDmg(s) * SK.dmg, { from: h }));
      ev(s, 'spinHit', { x: h.x, y: h.y, r: SK.r });
    }
    h.spinT -= dt;
    if (h.spinT <= 0 || h.spinN <= 0) { h.spinT = 0; h.spinN = 0; }
  }
  // ruée de la lance : tout droit, elle transperce les monstres sur son passage ; un mur ou un obstacle l'arrête
  function dashStep(s, dt) {
    const h = s.hero, SK = s.sk, D = h.dash, step = Math.min(D.left, SK.speed * dt);
    const x0 = h.x, y0 = h.y, ca = Math.cos(D.a), sa = Math.sin(D.a);
    h.x += ca * step; h.y += sa * step; h.moving = true;
    const onPath = (px, py, pr) => { // distance au segment parcouru pendant ce pas
      const al = clamp((px - x0) * ca + (py - y0) * sa, 0, step);
      return Math.hypot(px - (x0 + ca * al), py - (y0 + sa * al)) <= SK.w / 2 + pr;
    };
    for (const m of s.mobs) if (hittable(m) && !D.hit.includes(m.i) && onPath(m.x, m.y, m.r)) { D.hit.push(m.i); damageMob(s, m, heroDmg(s) * SK.dmg, { from: { x: x0, y: y0 } }); }
    for (const hv of s.hives) if (!hv.broken && onPath(hv.x, hv.y, hv.r)) hitHive(s, hv);
    for (const rb of s.rabbits) if (rabbitOut(rb) && onPath(rb.x, rb.y, 12)) catchRabbit(s, rb);
    D.left -= step;
    const bx = h.x, by = h.y;
    keepIn(s, h, h.r);
    if (D.left <= 0.5 || Math.hypot(h.x - bx, h.y - by) > step * 0.6) { h.dash = null; ev(s, 'dashEnd', { x: h.x, y: h.y }); }
  }
  // monstres que le Pas de l'ombre peut atteindre, du plus proche au plus loin
  function shadowTargets(s) {
    const h = s.hero, R2 = s.sk.range || 0;
    return s.mobs.filter((m) => hittable(m) && dist(m, h) <= R2).sort((a, b) => dist(a, h) - dist(b, h));
  }
  // sauts de l'ombre : dans le dos d'un monstre proche (un autre à chaque fois s'il y en a), un coup critique
  function blinkStep(s, dt) {
    const h = s.hero, SK = s.sk, B = h.blink;
    B.t -= dt;
    if (B.t > 0) return;
    const list = shadowTargets(s);
    if (!list.length) { h.blink = null; return; }
    const m = list.find((o) => o.i !== B.last) || list[0], a = Math.atan2(m.y - h.y, m.x - h.x);
    const x0 = h.x, y0 = h.y, r = m.r + h.r + 6;
    h.x = m.x + Math.cos(a) * r; h.y = m.y + Math.sin(a) * r;
    keepIn(s, h, h.r);
    h.aimX = m.x; h.aimY = m.y; h.face = Math.atan2(m.y - h.y, m.x - h.x); h.swing = 0.18; h.lastAtk = s.t;
    ev(s, 'shadow', { x0, y0, x: h.x, y: h.y });
    damageMob(s, m, heroDmg(s) * SK.dmg * 2, { crit: true, from: h }); // dans son dos : le bouclier d'un blindé ne protège pas
    B.last = m.i; B.k++; B.t = SK.gap;
    if (B.k >= SK.n) h.blink = null;
  }
  // tir chargé : la flèche part (plus forte si l'arc est bien bandé) et transperce tout sur sa ligne
  function releaseCharge(s) {
    const h = s.hero, SK = s.sk, k = clamp(h.charge / SK.full, 0, 1);
    h.charge = null; h.skillCd = SK.cd; h.swing = 0.25; h.lastAtk = s.t;
    shoot(s, 'hero', h.x + Math.cos(h.face) * 16, h.y - 18 + Math.sin(h.face) * 16, h.aimX, h.aimY - 18,
      { speed: SK.speed, range: SK.range, dmg: heroDmg(s) * (SK.min + (SK.max - SK.min) * k), kind: 'arrow', scale: 1.3 + 0.7 * k, pierce: 99, charged: k });
    ev(s, 'skill', { kind: SK.id, x: h.x, y: h.y, k: Math.round(k * 100) / 100 });
  }
  function cancelCharge(s) { s.hero.charge = null; s.hero.skillCd = Math.max(s.hero.skillCd, 1); ev(s, 'chargeCancel', { x: s.hero.x, y: s.hero.y }); }
  // carreau explosif : explosion autour de (x, y)
  function heroBoom(s, x, y, B) {
    skillHit(s, inCircle(x, y, B.r), (m) => damageMob(s, m, B.dmg, { from: { x, y } }));
    ev(s, 'heroBoom', { x, y, r: B.r });
  }
  // zones des compétences : onde du séisme, pluie de flèches, blizzard, météore
  function stepHeroFx(s, dt) {
    const SK = s.sk;
    for (let i = s.heroFx.length - 1; i >= 0; i--) {
      const f = s.heroFx[i];
      if (f.k === 'quake') { // l'onde avance : chaque monstre est touché une fois, et étourdi
        const d0 = f.d;
        f.d = Math.min(f.len, f.d + SK.speed * dt);
        const inWave = (x, y, r) => { const dd = Math.hypot(x - f.x, y - f.y); return dd - r <= f.d && dd + r >= d0 && (dd < r + 8 || angDiff(Math.atan2(y - f.y, x - f.x), f.a) <= f.half + r / Math.max(dd, 1)); };
        for (const m of s.mobs) if (hittable(m) && !f.hit.includes(m.i) && inWave(m.x, m.y, m.r)) {
          f.hit.push(m.i);
          damageMob(s, m, f.dmg, { from: { x: f.x, y: f.y } });
          if (!m.dead) { m.stun = Math.max(m.stun, ccOn(m, SK.stun)); if (m.cast && !m.boss) cancelCast(m); ev(s, 'status', { x: m.x, y: m.y - m.r * 2, s: '💫' }); }
        }
        s.hives.forEach((hv, j) => { if (!hv.broken && !f.hh.includes(j) && inWave(hv.x, hv.y, hv.r)) { f.hh.push(j); hitHive(s, hv); } });
        for (const rb of s.rabbits) if (rabbitOut(rb) && inWave(rb.x, rb.y, 12)) catchRabbit(s, rb);
        if (f.d >= f.len) s.heroFx.splice(i, 1);
      } else if (f.k === 'rain') { // une volée de flèches toutes les every secondes
        f.t += dt;
        if (f.t < 0) continue;
        f.tick -= dt;
        if (f.tick <= 0 && f.n > 0) {
          f.n--; f.tick += SK.every;
          skillHit(s, inCircle(f.x, f.y, f.r), (m) => damageMob(s, m, f.dmg));
          ev(s, 'rainHit', { x: f.x, y: f.y, r: f.r });
        }
        if (f.n <= 0) s.heroFx.splice(i, 1);
      } else if (f.k === 'blizzard') { // ralentit tout ce qui est dedans ; gèle ce qui y reste assez longtemps
        f.t += dt; f.tick -= dt;
        const tick = f.tick <= 0 && f.n > 0;
        if (tick) { f.n--; f.tick += f.dur / SK.n; }
        for (const m of s.mobs) {
          if (!hittable(m) || Math.hypot(m.x - f.x, m.y - f.y) > f.r + m.r) continue;
          m.chillT = 0.25; m.chillK = 1 - SK.slow;
          f.inT[m.i] = (f.inT[m.i] || 0) + dt;
          if (f.inT[m.i] >= SK.after && !f.froze.includes(m.i)) { f.froze.push(m.i); m.frozen = Math.max(m.frozen, ccOn(m, SK.freeze)); if (m.cast && !m.boss) cancelCast(m); ev(s, 'status', { x: m.x, y: m.y - m.r * 2, s: '❄️' }); }
        }
        if (tick) skillHit(s, inCircle(f.x, f.y, f.r), (m) => damageMob(s, m, f.dmg));
        if (f.t >= f.dur) s.heroFx.splice(i, 1);
      } else if (f.k === 'meteor') { // il s'écrase au bout de l'annonce : dégâts et brûlure
        f.t -= dt;
        if (f.t > 0) continue;
        s.heroFx.splice(i, 1);
        skillHit(s, inCircle(f.x, f.y, f.r), (m) => {
          damageMob(s, m, f.dmg, { from: { x: f.x, y: f.y } });
          if (!m.dead) m.pdot = { k: 'burn', dps: f.dmg * SK.burn, t: 2, acc: (m.pdot && m.pdot.acc) || 0 };
        });
        ev(s, 'meteor', { x: f.x, y: f.y, r: f.r });
      }
    }
  }
  // effets de l'arme à l'impact d'un projectile du héros (éclat, gel, brûlure)
  function projFx(s, q, m) {
    if (q.freeze && !m.dead && Math.random() < q.freeze) { m.frozen = Math.max(m.frozen, 0.8); ev(s, 'status', { x: m.x, y: m.y - m.r * 2, s: '❄️' }); }
    if (q.burn && !m.dead) m.pdot = { k: 'burn', dps: q.dmg * q.burn, t: 2, acc: (m.pdot && m.pdot.acc) || 0 };
    if (q.splash) for (const o of s.mobs) if (o !== m && hittable(o) && Math.hypot(o.x - m.x, o.y - m.y) <= q.splash + o.r) damageMob(s, o, q.dmg * 0.5, { from: m });
  }

  function stepMob(s, m, dt) {
    m.hit = Math.max(0, m.hit - dt);
    if (m.markT > 0 && (m.markT -= dt) <= 0) m.mark = 0;
    if (m.weakT > 0 && (m.weakT -= dt) <= 0) m.weak = 0;
    if (m.pdot) { m.pdot.t -= dt; m.pdot.acc = (m.pdot.acc || 0) + m.pdot.dps * dt; if (m.pdot.acc >= 1) { const n = Math.floor(m.pdot.acc); m.pdot.acc -= n; m.hp -= n; if (m.hp <= 0) { killMob(s, m); return; } } if (m.pdot.t <= 0) m.pdot = null; }
    // renforts d'un soutien, ouverture du blindé, rage de l'enragé
    if (m.hasteT > 0) m.hasteT -= dt;
    if (m.chillT > 0) m.chillT -= dt;
    if (m.buffCd > 0) m.buffCd -= dt;
    if (m.shieldT > 0 && (m.shieldT -= dt) <= 0) m.shieldHp = 0;
    if (m.openT > 0) m.openT -= dt;
    if (m.beh === 'rage' && !m.rage && m.hp < m.max * BH.rage.at) { m.rage = true; ev(s, 'rage', { x: m.x, y: m.y - m.r * 2 }); }
    if (m.boss) {
      if (m.p2) minionHeal(s, m, dt); // phase 2 : ses sbires soigneurs le soignent tant qu'ils vivent
      if (m.intro > 0) { // entrée en scène : il se dresse, rugit, puis attaque
        if (!m.introSeen) { m.introSeen = true; ev(s, 'bossIntro', { x: m.x, y: m.y, type: m.type }); }
        if ((m.intro -= dt) <= 0) { m.aggro = true; m.target = chooseTarget(s, m); m.face = Math.atan2(s.hero.y - m.y, s.hero.x - m.x); ev(s, 'bossRoar', { x: m.x, y: m.y }); }
        return;
      }
      if (m.gcd > 0) m.gcd -= dt;
    }
    if (m.frozen > 0 || m.stun > 0) {
      if (m.frozen > 0) m.frozen -= dt; else m.stun -= dt;
      m.wind = 0; m.burst = null;
      if (m.cast && !m.boss) cancelCast(m); // un monstre gelé ou sonné perd sa capacité en cours
      return;
    }
    const h = s.hero, sp = m.speed * s.slow * spdMul(m), fog = s.room.fog;
    if (!m.aggro) {
      // brouillard : les monstres voient moins loin ; héros caché dans un buisson : ils ne le voient pas
      const wakeR = fog ? Z.foret.fogWake : 280;
      if (!s.hidden && (dist(m, h) < wakeR || m.hit > 0 || s.t >= m.wake + (fog ? 4 : 0))) { m.aggro = true; m.target = chooseTarget(s, m); m.face = Math.atan2(h.y - m.y, h.x - m.x); ev(s, 'aggro', { x: m.x, y: m.y }); }
      else { m.wander += dt; moveToward(m, m.home.x + Math.cos(m.wander * 0.7) * 40, m.home.y + Math.sin(m.wander * 0.9) * 30, sp * 0.25, dt); keepIn(s, m, m.r); return; }
    }
    // capacité en cours (charge, bond, sous terre, téléportation… ; attaque d'un gardien) : elle va au bout
    if (m.cast) { if (m.boss) guardCast(s, m, dt); else behCast(s, m, dt); if (!m.dead) keepIn(s, m, m.r); return; }
    if ((m.retarget -= dt) <= 0) { m.retarget = 3; m.target = chooseTarget(s, m); }
    const tg = targetOf(s, m), d = dist(m, tg);
    m.cdT -= dt / cdMul(m);
    // héros caché dans un buisson : les monstres perdent sa trace (sauf s'ils sont tout près)
    if (s.hidden && tg === h && d > 75 && !m.boss) {
      if (!m.lost) m.lost = { x: h.x + (Math.random() - 0.5) * 160, y: h.y + (Math.random() - 0.5) * 120, t: 0 };
      m.lost.t += dt; m.wind = 0;
      moveToward(m, m.lost.x + Math.cos(m.lost.t * 0.8) * 50, m.lost.y + Math.sin(m.lost.t) * 30, sp * 0.45, dt);
      keepIn(s, m, m.r);
      return;
    }
    m.lost = null;
    // attaques des gardiens (annoncées au sol, sauf la salve)
    if (m.boss && guardStart(s, m, dt, tg, d)) { keepIn(s, m, m.r); return; }
    // tireur en rafale : les tirs suivants
    if (m.burst && (m.burst.t -= dt) <= 0) {
      ev(s, 'mobShoot', { x: m.x, y: m.y });
      shoot(s, 'mob', m.x, m.y - m.r, tg.x, tg.y - 16, { speed: 240, range: 520, dmg: m.burst.dmg, kind: m.ranged, src: m });
      if (--m.burst.n > 0) m.burst.t = SH.burst.gap; else m.burst = null;
    }
    // comportement du monstre : sa capacité est-elle prête ?
    if (m.beh && behStart(s, m, dt, tg, d)) { keepIn(s, m, m.r); return; }
    // blindé : il se tourne (lentement) vers sa cible ; on peut le contourner
    if (m.beh === 'guard' && !(m.openT > 0)) m.face = turnTo(m.face, Math.atan2(tg.y - m.y, tg.x - m.x), BH.guard.turn * dt);
    const reach = m.r + (tg.r || 14) + 22;
    if (m.wind > 0) {
      m.wind -= dt;
      if (m.wind <= 0) {
        // un tireur repart avec une recharge un peu au hasard : un groupe d'archers ne tire pas tous en même temps
        m.cdT = m.ranged ? m.cd * (0.85 + Math.random() * 0.3) : m.cd;
        const dmg = mobDmg(m);
        if (m.ranged) mobShot(s, m, tg, dmg);
        else if (dist(m, tg) <= reach + 18) {
          if (tg === h) hurtHero(s, dmg, { mob: m }); else hurtPet(s, tg, dmg);
          m.act = 0.2;
          if (m.beh === 'skirmish' && !m.dead) startRetreat(m, tg); // harceleur : il mord puis recule
        }
      }
    } else if (m.retreat) { // harceleur : il recule, puis revient par un autre côté
      m.retreat.t -= dt;
      moveToward(m, m.retreat.x, m.retreat.y, sp * 1.1, dt);
      if (m.retreat.t <= 0) m.retreat = null;
    } else if (m.beh === 'support' && hasAllies(s, m)) { // soutien : il garde ses distances (et tourne autour)
      const K = BH.support.keep;
      if (d < K - 30) moveToward(m, m.x + (m.x - tg.x), m.y + (m.y - tg.y), sp * BH.support.flee, dt); // il recule moins vite qu'il ne court : on le rattrape
      else if (d > K + 80) moveToward(m, tg.x, tg.y, sp * 0.8, dt, K);
      else { const a = Math.atan2(m.y - tg.y, m.x - tg.x) + 0.7 * dt * (m.i % 2 ? 1 : -1); moveToward(m, tg.x + Math.cos(a) * d, tg.y + Math.sin(a) * d, sp * 0.5, dt); }
    } else if (m.ranged) {
      if (d > 260) moveToward(m, tg.x, tg.y, sp, dt);
      else if (d < 150) moveToward(m, m.x + (m.x - tg.x), m.y + (m.y - tg.y), sp * 0.8, dt);
      if (m.cdT <= 0 && d < 420) { m.wind = 0.35; ev(s, 'windup', { x: m.x, y: m.y - m.r * 2 }); }
    } else {
      if (d > reach) moveToward(m, tg.x, tg.y, sp, dt, reach - 4);
      else if (m.cdT <= 0) { m.wind = 0.45; ev(s, 'windup', { x: m.x, y: m.y - m.r * 2 }); }
    }
    m.act = Math.max(0, (m.act || 0) - dt);
    keepIn(s, m, m.r);
    // le héros n'est pas traversé
    const dh = dist(m, h), mm = m.r + h.r;
    if (dh < mm && dh > 0.01 && hittable(m)) { m.x = h.x + ((m.x - h.x) / dh) * mm; m.y = h.y + ((m.y - h.y) / dh) * mm; }
  }

  /* ============================== Comportements des monstres ============================== */
  // (MINI.BEHAVIORS : charge, bond, explosion, division, bouclier, soutien, terrier, zones, tirs, harcèlement, rage, téléportation)
  const PET_AREA = 0.5; // les familiers ne savent pas esquiver : ils prennent la moitié des dégâts de zone
  const turnTo = (a, want, step) => a + clamp(Math.atan2(Math.sin(want - a), Math.cos(want - a)), -step, step);
  // élite rapide, hâte d'un soutien, rage : vitesse, recharges, dégâts
  const spdMul = (m) => (m.emod === 'rapide' ? EM.rapide.speed : 1) * (m.hasteT > 0 ? BH.support.haste : 1) * (m.rage ? BH.rage.speed : 1) * (m.p2 ? guardP2(m).speed : 1) * (m.chillT > 0 ? m.chillK : 1); // (blizzard : ralenti)
  const cdMul = (m) => (m.emod === 'rapide' ? EM.rapide.cd : 1) * (m.hasteT > 0 ? 1 / BH.support.haste : 1) * (m.rage ? BH.rage.cd : 1) * (m.p2 ? guardP2(m).cd : 1);
  const mobDmg = (m) => m.dmg * (1 - (m.weak || 0)) * (m.rage ? BH.rage.dmg : 1);
  const hasAllies = (s, m) => s.mobs.some((o) => o !== m && !o.dead && !o.boss && o.beh !== 'support');
  // un monstre déjà renforcé ne l'est pas de nouveau avant la fin de son renfort (+ buffCd) : plusieurs soutiens ne s'additionnent pas
  const buffable = (o) => !o.dead && !o.boss && !(o.buffCd > 0);
  // élite protectrice à côté : les monstres proches prennent moins de dégâts
  function protectedBy(s, m) {
    if (s.room.boss < 0 || s.room.type !== 'elite') return false;
    for (const e of s.mobs) if (e !== m && !e.dead && e.emod === 'protecteur' && dist(e, m) <= EM.protecteur.r) return true;
    return false;
  }
  function slowHero(s, k, t) {
    const h = s.hero;
    h.slowK = h.slowT > 0 ? Math.min(h.slowK, k) : k; h.slowT = Math.max(h.slowT, t);
    ev(s, 'slowed', { x: h.x, y: h.y });
  }
  const heroSlow = (s) => (s.hero.slowT > 0 ? s.hero.slowK : 1) * (s.webbed ? BH.zone.web : 1);
  // zone de dégâts au sol (bond, sortie de terre, explosion, bombe) : le héros (bouclier possible, roulade : évitée), les familiers,
  // et les autres monstres si o.mobs (dégâts aux monstres)
  function areaHit(s, src, x, y, r, dmg, o) {
    const h = s.hero;
    o = o || {};
    if (Math.hypot(h.x - x, h.y - y) <= r + h.r * 0.5 && hurtHero(s, dmg, { mob: src, proj: true }) === 'hit' && o.slow) slowHero(s, o.slow[0], o.slow[1]);
    for (const p of petsAlive(s)) if (Math.hypot(p.x - x, p.y - y) <= r + 8) hurtPet(s, p, dmg * PET_AREA);
    if (o.mobs) for (const mm of s.mobs) if (mm !== src && hittable(mm) && Math.hypot(mm.x - x, mm.y - y) <= r + mm.r * 0.6) damageMob(s, mm, o.mobs, { env: 'boom' });
  }
  // attaque annoncée au sol : bombe lancée (x0, y0 : d'où elle part) ou zone qui va exploser ; puddle : flaque (ou toile) laissée
  function addBlast(s, b) { b.T = b.t; s.blasts.push(b); }
  function stepBlasts(s, dt) {
    for (let i = s.blasts.length - 1; i >= 0; i--) {
      const b = s.blasts[i];
      if ((b.t -= dt) > 0) continue;
      s.blasts.splice(i, 1);
      if (b.dmg > 0) areaHit(s, b.src, b.x, b.y, b.r, b.dmg, { slow: b.slow || null });
      if (b.puddle) addHazard(s, { x: b.x, y: b.y, r: b.puddle.r, life: b.puddle.life, el: b.el, dps: b.puddle.dps, web: !!b.puddle.web });
      ev(s, 'blast', { x: b.x, y: b.y, r: b.r, el: b.el });
      if (s.dead) return;
    }
  }
  // flaques (feu, poison, lave) : dégâts tant qu'on reste dedans ; toiles : ralentissent
  function addHazard(s, z) { z.T = z.life; s.hazards.push(z); if (s.hazards.length > 40) s.hazards.shift(); }
  function stepHazards(s, dt) {
    const h = s.hero;
    let dps = 0, el = null;
    s.webbed = false;
    for (let i = s.hazards.length - 1; i >= 0; i--) {
      const z = s.hazards[i];
      if ((z.life -= dt) <= 0) { s.hazards.splice(i, 1); continue; }
      if (h.invT > 0 || Math.hypot(h.x - z.x, h.y - z.y) > z.r) continue;
      if (z.web) s.webbed = true;
      else if (z.dps > dps) { dps = z.dps; el = z.el; }
    }
    if (dps <= 0) { s.hzAcc = 0; return; }
    s.hzAcc += dps * dt;
    if ((s.hzTick -= dt) > 0 || s.hzAcc < 1) return;
    s.hzTick = 0.5;
    const k = Math.floor(s.hzAcc);
    s.hzAcc -= k;
    envHurt(s, k, { kind: el });
  }
  function cancelCast(m) { m.cast = null; m.air = false; m.z = 0; m.under = false; m.phase = false; }
  // période de la capacité d'un monstre ([min, max] secondes) ou null (déclenchée autrement)
  function everyOf(m) {
    if (m.beh === 'shooter') { const S = SH[(MINI.MOB_BEHAVIOR[m.type] || {}).sh]; return S && S.every ? S.every : null; }
    const B = BH[m.beh];
    return B && B.every ? B.every : null;
  }
  // lance la capacité du monstre si elle est prête ; renvoie true s'il ne fait rien d'autre ce pas-ci
  function behStart(s, m, dt, tg, d) {
    const b = m.beh, B = BH[b], E = MINI.MOB_BEHAVIOR[m.type] || {}, every = everyOf(m), h = s.hero;
    if (every) {
      if (m.bt === undefined) m.bt = rnd2(every) * (0.35 + Math.random() * 0.4);
      m.bt -= dt / cdMul(m);
      if (m.bt > 0 || m.wind > 0) return false;
    } else if (m.bt > 0) { m.bt -= dt; return false; }
    switch (b) {
      case 'charge': {
        if (d < B.range[0] || d > B.range[1]) return false;
        m.cast = { kind: 'charge', phase: 0, t: B.warn * (E.dive ? 0.7 : 1), a: Math.atan2(tg.y - m.y, tg.x - m.x), len: E.dive ? Math.min(B.len, d + 70) : B.len, w: m.r + 6, fire: E.el === 'fire', dive: !!E.dive };
        break;
      }
      case 'leap': {
        if (d < B.range[0] || d > B.range[1]) return false;
        m.cast = { kind: 'leap', phase: 0, t: B.warn, x: clamp(tg.x, IN.x0 + 10, IN.x1 - 10), y: clamp(tg.y, IN.y0 + 10, IN.y1 - 10), r: B.r, el: E.el || null };
        break;
      }
      case 'bomb':
        if (d > B.trigger) return false;
        m.cast = { kind: 'fuse', t: B.fuse, r: B.r };
        if (m.elite) m.bt = 3.5; // l'élite regonfle, puis recommence
        break;
      case 'guard':
        if (d < B.range[0] || d > B.range[1]) return false;
        m.cast = { kind: 'cone', t: B.warn, a: m.face, len: B.len, half: B.half };
        break;
      case 'support':
        if (!hasAllies(s, m) || !s.mobs.some((o) => o !== m && buffable(o) && dist(o, m) <= B.r)) { m.bt = 1; return false; }
        m.cast = { kind: 'buff', t: B.cast, buff: E.buff };
        break;
      case 'burrow':
        if (d > 420) return false;
        m.cast = { kind: 'dig', phase: 0, t: 0.35 };
        break;
      case 'zone': {
        if (d > 440) return false;
        if (E.el === 'lava') { // l'élémentaire fait jaillir la lave sous sa cible et autour
          const L = B.lava;
          for (let k = 0; k < L.n; k++) {
            const a = Math.random() * Math.PI * 2, r = k === 0 ? 0 : L.spread * (0.6 + Math.random() * 0.6);
            addBlast(s, { x: clamp(tg.x + Math.cos(a) * r, IN.x0, IN.x1), y: clamp(tg.y + Math.sin(a) * r * 0.75, IN.y0, IN.y1), r: L.r, t: L.warn + k * 0.18,
              dmg: m.dmg * L.dmg, src: m, el: 'lava', puddle: { r: L.r, life: L.life, dps: B.dps * m.dmg } });
          }
          m.cast = { kind: 'channel', t: 0.6 };
        } else { // boule de feu ou toile lancée sur la cible
          const web = E.el === 'web', r = web ? B.r + 10 : B.r;
          addBlast(s, { x: tg.x, y: tg.y, x0: m.x, y0: m.y - m.r * 1.5, r, t: B.warn, dmg: web ? 0 : m.dmg * B.hit, src: m, el: E.el,
            puddle: { r: web ? r : Math.round(r * B.pool), life: web ? B.life + 1.5 : B.life, dps: web ? 0 : B.dps * m.dmg, web } });
          m.cast = { kind: 'throw', t: 0.35 };
        }
        break;
      }
      case 'shooter': {
        if (d > 460) return false;
        const S = SH[E.sh];
        if (E.sh === 'cross') m.cast = { kind: 'cross', t: S.warn, a: Math.random() < 0.5 ? 0 : Math.PI / 4 };
        else if (E.sh === 'beam') m.cast = { kind: 'beam', t: S.warn, a: Math.atan2(tg.y - m.y, tg.x - m.x), len: S.len, w: S.w };
        else return false;
        break;
      }
      case 'blink': { // disparaît, et réapparaît près de sa cible (une lueur annonce où)
        if (d > 520) return false;
        let to = null;
        for (let k = 0; k < 10 && !to; k++) {
          const a = Math.random() * Math.PI * 2, r = rnd2(B.dist), x = tg.x + Math.cos(a) * r, y = tg.y + Math.sin(a) * r * 0.8;
          if (x > IN.x0 + 20 && x < IN.x1 - 20 && y > IN.y0 + 20 && y < IN.y1 - 20) to = { x, y };
        }
        if (!to) return false;
        ev(s, 'blinkOut', { x: m.x, y: m.y });
        m.cast = { kind: 'blink', t: B.warn, x: to.x, y: to.y }; m.phase = true;
        break;
      }
      default: return false;
    }
    if (every) m.bt = rnd2(every);
    m.wind = 0;
    m.cast.T = m.cast.t;
    ev(s, 'telegraph', { kind: m.cast.kind, x: m.x, y: m.y, mob: true });
    return true;
  }
  // capacité en cours d'un monstre
  function behCast(s, m, dt) {
    const c = m.cast, h = s.hero, B = BH[m.beh];
    c.t -= dt;
    switch (c.kind) {
      case 'charge': { // il fonce tout droit ; contre un mur (ou un obstacle) il reste sonné
        if (c.phase === 0) { if (c.t <= 0) { c.phase = 1; c.t = c.len / B.speed; c.hitH = false; c.hitP = []; c.trail = 0; ev(s, 'dash', { x: m.x, y: m.y, a: c.a }); } return; }
        const step = B.speed * dt;
        m.x += Math.cos(c.a) * step; m.y += Math.sin(c.a) * step;
        const bx = m.x, by = m.y;
        keepIn(s, m, m.r);
        const bump = Math.hypot(m.x - bx, m.y - by) > 2;
        if (c.fire && (c.trail += step) >= B.trail) { c.trail = 0; addHazard(s, { x: m.x, y: m.y, r: 26, life: 2.6, el: 'fire', dps: BH.zone.dps * m.dmg }); }
        if (!c.hitH && Math.hypot(h.x - m.x, h.y - m.y) < m.r + h.r + 6) { c.hitH = true; hurtHero(s, mobDmg(m) * B.dmg, { mob: m }); }
        for (const p of petsAlive(s)) if (!c.hitP.includes(p.idx) && dist(m, p) < m.r + 16) { c.hitP.push(p.idx); hurtPet(s, p, mobDmg(m) * B.dmg * PET_AREA); }
        if (m.dead) return; // parade parfaite fatale
        if (bump && !c.dive) { m.cast = null; m.stun = B.wallStun; ev(s, 'wallHit', { x: m.x, y: m.y }); }
        else if (c.t <= 0 || bump) { m.cast = null; m.cdT = Math.max(m.cdT, 0.5); }
        return;
      }
      case 'leap': { // il s'accroupit, bondit, et retombe sur la zone marquée
        if (c.phase === 0) { if (c.T - c.t >= 0.2) { c.phase = 1; m.air = true; c.fx = m.x; c.fy = m.y; c.fl = Math.max(0.1, c.t); } return; }
        const k = clamp(1 - c.t / c.fl, 0, 1);
        m.x = c.fx + (c.x - c.fx) * k; m.y = c.fy + (c.y - c.fy) * k; m.z = Math.sin(k * Math.PI) * 70;
        if (c.t > 0) return;
        cancelCast(m); m.x = c.x; m.y = c.y;
        areaHit(s, m, c.x, c.y, c.r, mobDmg(m) * B.dmg, { slow: c.el === 'frost' ? B.slow : null });
        if (c.el === 'poison') addHazard(s, { x: c.x, y: c.y, r: B.puddle, life: BH.zone.life, el: 'poison', dps: BH.zone.dps * m.dmg });
        ev(s, 'land', { x: c.x, y: c.y, r: c.r, el: c.el });
        m.cdT = Math.max(m.cdT, 0.6);
        return;
      }
      case 'fuse': { // il gonfle… et explose (les monstres autour aussi en prennent)
        if (c.t > 0) return;
        m.cast = null;
        areaHit(s, m, m.x, m.y, c.r, mobDmg(m) * B.dmg, { mobs: m.dmg * B.mobDmg });
        ev(s, 'boom', { x: m.x, y: m.y, r: c.r });
        if (m.dead) return;
        if (m.elite) { m.stun = 1.2; return; } // l'élite y survit
        m.dead = true; m.hp = 0; s.boom.add(m.i); // ni butin ni XP : il s'est fait exploser tout seul
        return;
      }
      case 'cone': { // grosse frappe devant lui, puis il reste exposé
        if (c.t > 0) return;
        m.cast = null; m.openT = B.open; m.act = 0.3;
        if (Math.hypot(h.x - m.x, h.y - m.y) <= c.len + h.r * 0.5 && angDiff(Math.atan2(h.y - m.y, h.x - m.x), c.a) <= c.half) hurtHero(s, mobDmg(m) * B.dmg, { mob: m, proj: true });
        for (const p of petsAlive(s)) if (dist(m, p) <= c.len && angDiff(Math.atan2(p.y - m.y, p.x - m.x), c.a) <= c.half) hurtPet(s, p, mobDmg(m) * B.dmg * PET_AREA);
        ev(s, 'cone', { x: m.x, y: m.y, a: c.a, len: c.len, half: c.half });
        return;
      }
      case 'buff': { // le soutien renforce les monstres autour de lui (lui compris ; jamais un gardien)
        if (c.t > 0) return;
        m.cast = null;
        const to = [];
        for (const o of s.mobs) {
          if (!buffable(o) || dist(o, m) > B.r) continue;
          if (c.buff === 'haste') o.hasteT = B.dur; else { o.shieldHp = Math.round(o.max * B.shield); o.shieldT = B.dur; }
          o.buffCd = B.dur + B.again;
          to.push([Math.round(o.x), Math.round(o.y)]);
        }
        ev(s, 'buff', { x: m.x, y: m.y, kind: c.buff, to });
        return;
      }
      case 'dig': { // il creuse, file sous terre vers sa cible, puis ressort (le sol tremble avant)
        if (c.phase === 0) { if (c.t <= 0) { c.phase = 1; c.t = B.travel; m.under = true; ev(s, 'dig', { x: m.x, y: m.y }); } return; }
        if (c.phase === 1) {
          const tg = targetOf(s, m);
          moveToward(m, tg.x, tg.y, m.speed * 1.25 * spdMul(m) * s.slow, dt, 6);
          if (c.t <= 0 || dist(m, tg) < 12) { c.phase = 2; c.t = c.T2 = B.warn; c.x = m.x; c.y = m.y; c.r = B.r; ev(s, 'telegraph', { kind: 'erupt', x: m.x, y: m.y, mob: true }); }
          return;
        }
        if (c.t > 0) return;
        cancelCast(m); m.stun = B.out;
        areaHit(s, m, m.x, m.y, B.r, mobDmg(m) * B.dmg, {});
        ev(s, 'erupt', { x: m.x, y: m.y, r: B.r });
        return;
      }
      case 'beam': { // la sentinelle suit sa cible, se fige, puis frappe toute la ligne
        const S = SH.beam;
        if (c.t > S.lock) { const tg = targetOf(s, m); c.a = turnTo(c.a, Math.atan2(tg.y - m.y, tg.x - m.x), 1.6 * dt); return; }
        if (c.t > 0) return;
        m.cast = null; m.act = 0.3; m.cdT = Math.max(m.cdT, 0.8);
        const onLine = (u, rr) => { const dx = u.x - m.x, dy = u.y - m.y, al = dx * Math.cos(c.a) + dy * Math.sin(c.a); return al > 0 && al < c.len && Math.abs(-dx * Math.sin(c.a) + dy * Math.cos(c.a)) < c.w / 2 + rr; };
        if (onLine(h, h.r * 0.6) && hurtHero(s, mobDmg(m) * S.dmg, { mob: m, proj: true }) === 'hit') slowHero(s, S.slow[0], S.slow[1]);
        for (const p of petsAlive(s)) if (onLine(p, 8)) hurtPet(s, p, mobDmg(m) * S.dmg * PET_AREA);
        ev(s, 'beam', { x: m.x, y: m.y, a: c.a, len: c.len, w: c.w });
        return;
      }
      case 'cross': { // 4 tirs en croix (ou en X)
        if (c.t > 0) return;
        m.cast = null; m.act = 0.2;
        const S = SH.cross;
        ev(s, 'mobShoot', { x: m.x, y: m.y });
        for (let k = 0; k < 4; k++) { const a = c.a + (k * Math.PI) / 2; shoot(s, 'mob', m.x, m.y - m.r, m.x + Math.cos(a) * 100, m.y - m.r + Math.sin(a) * 100, { speed: S.speed, range: 560, dmg: mobDmg(m) * S.dmg, kind: m.ranged || 'frost', src: m }); }
        return;
      }
      case 'blink': { // il réapparaît… et tire aussitôt en éventail
        if (c.t > 0) return;
        cancelCast(m); m.x = c.x; m.y = c.y;
        ev(s, 'blink', { x: m.x, y: m.y });
        fanShot(s, m, targetOf(s, m), SH.fan.n, SH.fan.spread, mobDmg(m) * B.dmg);
        m.cdT = m.cd;
        return;
      }
      default: // lancer, incantation : une courte pose
        if (c.t <= 0) m.cast = null;
    }
  }
  // tir d'un monstre à distance (le tireur a sa façon : bombe, éventail, rafale)
  function mobShot(s, m, tg, dmg) {
    const sh = m.beh === 'shooter' ? (MINI.MOB_BEHAVIOR[m.type] || {}).sh : null;
    if (sh === 'lob') { // bombe lancée en cloche : elle tombe là où était la cible (zone marquée)
      const L = SH.lob;
      ev(s, 'mobShoot', { x: m.x, y: m.y, lob: true });
      addBlast(s, { x: clamp(tg.x, IN.x0, IN.x1), y: clamp(tg.y, IN.y0, IN.y1), x0: m.x, y0: m.y - m.r * 1.6, r: L.r, t: L.flight, dmg: dmg * L.dmg, src: m, el: 'bomb' });
      m.act = 0.25;
      return;
    }
    if (sh === 'fan') { fanShot(s, m, tg, SH.fan.n, SH.fan.spread, dmg * SH.fan.dmg); return; }
    ev(s, 'mobShoot', { x: m.x, y: m.y });
    const k = sh === 'burst' ? SH.burst.dmg : 1;
    shoot(s, 'mob', m.x, m.y - m.r, tg.x, tg.y - 16, { speed: 240, range: 520, dmg: dmg * k, kind: m.ranged, src: m });
    if (sh === 'burst') m.burst = { n: SH.burst.n - 1, t: SH.burst.gap, dmg: dmg * k };
  }
  function fanShot(s, m, tg, n, spread, dmg, kind) {
    ev(s, 'mobShoot', { x: m.x, y: m.y });
    const y0 = m.y - m.r, base = Math.atan2(tg.y - 16 - y0, tg.x - m.x);
    for (let k = 0; k < n; k++) { const a = base + (k - (n - 1) / 2) * spread; shoot(s, 'mob', m.x, y0, m.x + Math.cos(a) * 100, y0 + Math.sin(a) * 100, { speed: 240, range: 520, dmg, kind: kind || m.ranged || 'fire', src: m }); }
  }
  // harceleur : après sa morsure, il recule vers un autre côté de sa cible
  function startRetreat(m, tg) {
    const B = BH.skirmish, a = Math.atan2(m.y - tg.y, m.x - tg.x) + (Math.random() < 0.5 ? -1 : 1) * (0.9 + Math.random() * 0.8), r = rnd2(B.back);
    m.retreat = { x: clamp(tg.x + Math.cos(a) * r, IN.x0 + 20, IN.x1 - 20), y: clamp(tg.y + Math.sin(a) * r, IN.y0 + 20, IN.y1 - 20), t: rnd2(B.rest) };
  }
  /* ============================== Gardiens ============================== */
  // (MINI.GUARD : attaques annoncées au sol, phase 2 à GUARD.AT des PV, 2 sbires qui protègent ou soignent le gardien)
  const guardDef = (type) => GU.BOSSES[type] || null;
  // phase 2 : nom, vitesse et recharges de la phase 2 du même boss dans la défense de tour (MOBS[type].p2)
  const guardP2 = (m) => (MOBS[m.type] && MOBS[m.type].p2) || { name: 'Rage', speed: 1.2, cd: 0.8 };
  const VOLLEY_KIND = { poison: 'poison', frost: 'ice', fire: 'fire', lava: 'fire', earth: 'rock', hit: 'rock' };
  // u dans le couloir parti de (x, y) dans la direction a (longueur len, largeur w), avec la tolérance rr
  function inLane(u, x, y, a, len, w, rr) {
    const dx = u.x - x, dy = u.y - y, al = dx * Math.cos(a) + dy * Math.sin(a);
    return al > -rr && al < len + rr && Math.abs(-dx * Math.sin(a) + dy * Math.cos(a)) < w / 2 + rr;
  }
  // dégâts d'une attaque de gardien à ceux qui sont dans la zone : test(u, tolérance) ; slow : [vitesse, durée] si touché
  function guardHit(s, m, test, dmg, slow) {
    const h = s.hero;
    if (test(h, h.r * 0.5) && hurtHero(s, dmg, { mob: m, proj: true }) === 'hit' && slow) slowHero(s, slow[0], slow[1]);
    for (const p of petsAlive(s)) if (test(p, 0)) hurtPet(s, p, dmg * PET_AREA);
  }
  // sbires vivants d'un gardien (rôle : shield, heal)
  const minionsAlive = (s, m, role) => s.mobs.reduce((a, o) => a + (o.minion === role && o.master === m.i && !o.dead ? 1 : 0), 0);
  function minionHeal(s, m, dt) {
    const n = minionsAlive(s, m, 'heal');
    if (!n || m.hp >= m.max) return;
    m.healAcc += m.max * GU.heal * n * dt;
    if (m.healAcc >= 1) { const g = Math.floor(m.healAcc); m.healAcc -= g; m.hp = Math.min(m.max, m.hp + g); m.healShow += g; }
    if ((m.healT -= dt) <= 0) { m.healT = 1; if (m.healShow) { ev(s, 'bossHeal', { x: m.x, y: m.y - m.r * 2, n: m.healShow }); m.healShow = 0; } }
  }
  // phase 2 : il rugit (sa capacité en cours est interrompue), puis appelle ses sbires ; plus rapide, recharges plus courtes
  function bossPhase2(s, m) {
    const D = guardDef(m.type);
    m.p2 = true;
    cancelCast(m);
    m.cast = { kind: 'roar', t: GU.roar, T: GU.roar };
    if (D && m.gt) m.gt[D.p2] = GA[D.p2].every * 0.35; // sa nouvelle attaque arrive vite
    ev(s, 'roar', { x: m.x, y: m.y, name: guardP2(m).name });
  }
  function spawnMinions(s, m) {
    const D = guardDef(m.type), to = [];
    if (!D) return;
    for (let k = 0; k < GU.minions; k++) {
      const i = MINION0 + k;
      if (s.killed.has(i) || s.mobs.some((o) => o.i === i)) continue;
      const c = minionSpec(s.room, i);
      if (!c) continue;
      const a = m.face + (k ? 1 : -1) * Math.PI / 2, r = m.r + 42;
      const x = clamp(m.x + Math.cos(a) * r, IN.x0 + 20, IN.x1 - 20), y = clamp(m.y + Math.sin(a) * r, IN.y0 + 20, IN.y1 - 20);
      s.mobs.push(liveMob(c, { x, y, aggro: true, stun: 0.5, cdT: 0.8 + k * 0.4 }));
      to.push([Math.round(x), Math.round(y)]);
    }
    ev(s, 'minions', { x: m.x, y: m.y, to, role: D.role, type: D.minion });
  }
  // lance une attaque prête (la plus en retard dont la cible est à bonne distance) ; renvoie true s'il ne fait rien d'autre ce pas-ci
  function guardStart(s, m, dt, tg, d) {
    const D = guardDef(m.type);
    if (!D) return false;
    const list = m.p2 ? [...D.atk, D.p2] : D.atk;
    m.gt = m.gt || {};
    for (const k of list) { if (m.gt[k] === undefined) m.gt[k] = GA[k].every * (0.3 + Math.random() * 0.45); m.gt[k] -= dt / cdMul(m); }
    if (m.gcd > 0 || m.wind > 0) return false;
    let pick = null;
    for (const k of list) if (m.gt[k] <= 0 && d >= GA[k].range[0] && d <= GA[k].range[1] && (!pick || m.gt[k] < m.gt[pick])) pick = k;
    if (!pick) return false;
    const A2 = GA[pick], E = GU.ELEMENTS[D.el] || {}, a = Math.atan2(tg.y - m.y, tg.x - m.x);
    m.gt[pick] = A2.every * (0.9 + Math.random() * 0.2);
    m.gcd = GU.gcd;
    switch (pick) {
      case 'slam': m.cast = { kind: 'slam', t: A2.warn, x: m.x, y: m.y, r: A2.r }; break;
      case 'ring': m.cast = { kind: 'ring', t: A2.warn, x: m.x, y: m.y, r0: A2.r0, r1: A2.r1 }; break;
      case 'cone': m.cast = { kind: 'gcone', t: A2.warn, a, len: A2.len, half: A2.half }; m.face = a; break;
      case 'cross': m.cast = { kind: 'gcross', t: A2.warn, x: m.x, y: m.y, a: Math.random() < 0.5 ? 0 : Math.PI / 4, len: A2.len, w: A2.w }; break;
      case 'line': m.cast = { kind: 'line', t: A2.warn, x: m.x, y: m.y, a, len: A2.len, w: A2.w }; m.face = a; break;
      case 'charge': m.cast = { kind: 'charge', phase: 0, t: A2.warn, a, len: A2.len, w: m.r * 2 + 12 }; m.face = a; break;
      case 'leap': m.cast = { kind: 'leap', phase: 0, t: A2.warn, x: clamp(tg.x, IN.x0 + 10, IN.x1 - 10), y: clamp(tg.y, IN.y0 + 10, IN.y1 - 10), r: A2.r }; break;
      case 'rocks': case 'webs': { // chutes (pierres, glaçons, lave, braises) ou toiles, autour de la cible : sors des cercles
        const web = pick === 'webs';
        for (let j = 0; j < A2.n; j++) {
          const aa = Math.random() * Math.PI * 2, rr = j === 0 ? 0 : A2.spread * (0.55 + Math.random() * 0.6);
          const x = clamp(tg.x + Math.cos(aa) * rr, IN.x0, IN.x1), y = clamp(tg.y + Math.sin(aa) * rr * 0.8, IN.y0, IN.y1);
          const pool = web ? { r: A2.r, life: A2.life, dps: 0, web: true } : E.pool ? { r: E.pool.r, life: E.pool.life, dps: E.pool.dps * m.dmg } : null;
          // toiles lancées en cloche depuis la reine (x0, y0 : d'où elles partent, pour le dessin) ; le reste tombe du ciel
          addBlast(s, { x, y, r: A2.r, t: A2.warn + j * A2.gap, dmg: mobDmg(m) * A2.dmg, src: m, el: web ? 'web' : D.el, slow: web ? null : E.slow || null, puddle: pool, fall: !web, ...(web ? { x0: Math.round(m.x), y0: Math.round(m.y - m.r) } : {}) });
        }
        m.cast = { kind: 'channel', t: 0.6 };
        break;
      }
      case 'volley': // salve en éventail (pas annoncée, comme les salves des boss du stream)
        fanShot(s, m, tg, A2.n, A2.spread, mobDmg(m) * A2.dmg, VOLLEY_KIND[D.el] || 'fire');
        m.act = 0.3;
        return true;
      default: return false;
    }
    m.cast.el = D.el; m.cast.T = m.cast.t; m.wind = 0;
    ev(s, 'telegraph', { kind: m.cast.kind, x: m.x, y: m.y, boss: true });
    return true;
  }
  // attaque en cours d'un gardien
  function guardCast(s, m, dt) {
    const c = m.cast, h = s.hero, E = GU.ELEMENTS[c.el] || {};
    c.t -= dt;
    const pool = (x, y, k) => { if (E.pool) addHazard(s, { x, y, r: Math.round(E.pool.r * (k || 1)), life: E.pool.life, el: c.el, dps: E.pool.dps * m.dmg }); };
    switch (c.kind) {
      case 'roar': // cri de la phase 2, puis les sbires
        if (c.t <= 0) { m.cast = null; spawnMinions(s, m); }
        return;
      case 'charge': { // il fonce tout droit ; contre un mur, il reste sonné (le moment de frapper)
        const A2 = GA.charge;
        if (c.phase === 0) { if (c.t <= 0) { c.phase = 1; c.t = c.len / A2.speed; c.hitH = false; c.hitP = []; c.trail = 0; ev(s, 'dash', { x: m.x, y: m.y, a: c.a, boss: true }); } return; }
        const step = A2.speed * dt;
        m.x += Math.cos(c.a) * step; m.y += Math.sin(c.a) * step;
        const bx = m.x, by = m.y;
        keepIn(s, m, m.r);
        const bump = Math.hypot(m.x - bx, m.y - by) > 2;
        if (E.pool && (c.el === 'fire' || c.el === 'lava') && (c.trail += step) >= 40) { c.trail = 0; addHazard(s, { x: m.x, y: m.y, r: 30, life: 2.6, el: c.el, dps: E.pool.dps * m.dmg }); }
        if (!c.hitH && Math.hypot(h.x - m.x, h.y - m.y) < c.w / 2 + h.r * 0.5) {
          c.hitH = true;
          if (hurtHero(s, mobDmg(m) * A2.dmg, { mob: m }) === 'hit' && E.slow) slowHero(s, E.slow[0], E.slow[1]);
        }
        for (const p of petsAlive(s)) if (!c.hitP.includes(p.idx) && dist(m, p) < c.w / 2 + 8) { c.hitP.push(p.idx); hurtPet(s, p, mobDmg(m) * A2.dmg * PET_AREA); }
        if (m.dead) return; // parade parfaite fatale
        if (bump) { m.cast = null; m.stun = A2.stun; ev(s, 'wallHit', { x: m.x, y: m.y, boss: true }); }
        else if (c.t <= 0) { m.cast = null; m.cdT = Math.max(m.cdT, 0.5); }
        return;
      }
      case 'leap': { // il s'accroupit, bondit, et retombe sur la zone marquée
        if (c.phase === 0) { if (c.T - c.t >= 0.25) { c.phase = 1; m.air = true; c.fx = m.x; c.fy = m.y; c.fl = Math.max(0.1, c.t); } return; }
        const k = clamp(1 - c.t / c.fl, 0, 1);
        m.x = c.fx + (c.x - c.fx) * k; m.y = c.fy + (c.y - c.fy) * k; m.z = Math.sin(k * Math.PI) * 95;
        if (c.t > 0) return;
        cancelCast(m); m.x = c.x; m.y = c.y;
        guardHit(s, m, (u, rr) => Math.hypot(u.x - c.x, u.y - c.y) <= c.r + rr, mobDmg(m) * GA.leap.dmg, E.slow);
        pool(c.x, c.y, 1.2);
        ev(s, 'land', { x: c.x, y: c.y, r: c.r, el: c.el, boss: true });
        m.cdT = Math.max(m.cdT, 0.7);
        return;
      }
      case 'slam': // onde de choc autour de lui
        if (c.t > 0) return;
        m.cast = null; m.act = 0.35;
        guardHit(s, m, (u, rr) => Math.hypot(u.x - c.x, u.y - c.y) <= c.r + rr, mobDmg(m) * GA.slam.dmg, E.slow);
        if (c.el === 'poison' || c.el === 'lava') pool(c.x, c.y, 1.3);
        ev(s, 'slam', { x: c.x, y: c.y, r: c.r, el: c.el });
        return;
      case 'ring': // anneau : à l'abri tout près de lui… ou loin
        if (c.t > 0) return;
        m.cast = null; m.act = 0.35;
        guardHit(s, m, (u, rr) => { const dd = Math.hypot(u.x - c.x, u.y - c.y); return dd >= c.r0 - rr && dd <= c.r1 + rr; }, mobDmg(m) * GA.ring.dmg, E.slow);
        ev(s, 'ring', { x: c.x, y: c.y, r0: c.r0, r1: c.r1, el: c.el });
        return;
      case 'gcone': // souffle en cône devant lui
        if (c.t > 0) return;
        m.cast = null; m.act = 0.35;
        guardHit(s, m, (u, rr) => Math.hypot(u.x - m.x, u.y - m.y) <= c.len + rr && angDiff(Math.atan2(u.y - m.y, u.x - m.x), c.a) <= c.half, mobDmg(m) * GA.cone.dmg, E.slow);
        if (E.pool) for (let j = 1; j <= 2; j++) pool(m.x + Math.cos(c.a) * c.len * j * 0.36, m.y + Math.sin(c.a) * c.len * j * 0.36, 0.9);
        ev(s, 'cone', { x: m.x, y: m.y, a: c.a, len: c.len, half: c.half, el: c.el, boss: true });
        return;
      case 'gcross': // croix (ou X) de 4 couloirs depuis lui
        if (c.t > 0) return;
        m.cast = null; m.act = 0.35;
        guardHit(s, m, (u, rr) => [0, 1, 2, 3].some((k) => inLane(u, c.x, c.y, c.a + (k * Math.PI) / 2, c.len, c.w, rr)), mobDmg(m) * GA.cross.dmg, E.slow);
        ev(s, 'xcross', { x: c.x, y: c.y, a: c.a, len: c.len, w: c.w, el: c.el });
        return;
      case 'line': // racines (ou jet) en ligne droite vers sa cible
        if (c.t > 0) return;
        m.cast = null; m.act = 0.35;
        guardHit(s, m, (u, rr) => inLane(u, c.x, c.y, c.a, c.len, c.w, rr), mobDmg(m) * GA.line.dmg, E.slow);
        ev(s, 'line', { x: c.x, y: c.y, a: c.a, len: c.len, w: c.w, el: c.el });
        return;
      default: // chutes, toiles : une courte pose
        if (c.t <= 0) m.cast = null;
    }
  }

  function stepPet(s, p, dt) {
    p.hurt = Math.max(0, p.hurt - dt); p.swing = Math.max(0, p.swing - dt);
    if (p.hp <= 0) return;
    const h = s.hero;
    // cible : le monstre éveillé le plus proche du héros
    let tg = null, bd = 240;
    for (const m of s.mobs) if (hittable(m) && m.aggro) { const d = dist(m, h); if (d < bd) { bd = d; tg = m; } }
    const fx = p.fx;
    const spot = { x: h.x - Math.cos(h.face) * (40 + p.idx * 34) + (p.idx ? 18 : -18), y: h.y - Math.sin(h.face) * (40 + p.idx * 34) + 12 };
    if (tg && (fx.bite || fx.poison || fx.burn || fx.mark || fx.weaken || fx.freeze || fx.stun)) {
      if (p.ranged) { const d = dist(p, tg); if (d > 220) moveToward(p, tg.x, tg.y, 190, dt); else moveToward(p, spot.x, spot.y, 150, dt, 20); }
      else moveToward(p, tg.x, tg.y, 200, dt, tg.r + 16);
      p.atkCd -= dt;
      if (p.atkCd <= 0 && dist(p, tg) <= (p.ranged ? 260 : tg.r + 30)) {
        p.atkCd = p.ranged ? 1.4 : 1.2; p.swing = 0.2;
        if (p.ranged) { ev(s, 'shoot', { x: p.x, y: p.y, pet: true }); shoot(s, 'pet', p.x, p.y - 14, tg.x, tg.y - 14, { speed: 420, range: 420, dmg: 0, kind: p.proj, pet: p, src: tg }); }
        else petHit(s, p, tg);
      }
    } else moveToward(p, spot.x, spot.y, 200, dt, 14);
    // frappe de zone
    if (fx.aoe && (p.aoeT -= dt) <= 0) { p.aoeT = 3; let any = false; for (const m of s.mobs) if (hittable(m) && dist(p, m) < 120) { any = true; damageMob(s, m, heroDmg(s) * fx.aoe, { pet: true, from: p }); } if (any) ev(s, 'petAoe', { x: p.x, y: p.y, r: 120 }); }
    // soin du héros
    if (fx.heal && (p.healT -= dt) <= 0) { p.healT = 4; if (h.hp < h.max) { const n = Math.max(1, Math.round(h.max * fx.heal)); h.hp = Math.min(h.max, h.hp + n); ev(s, 'petHeal', { x: h.x, y: h.y, n }); } }
    // récolte automatique (écureuil, mulot) : pas sur le point que le héros est en train de récolter
    if (fx.sniff && (p.harvT -= dt) <= 0) {
      p.harvT = 2;
      const n = s.nodes.find((q) => q.left > 0 && dist(q, p) < q.r + 60 && !(s.hv && s.hv.node === q));
      if (n) { const got = addRes(s.bag, s.bagCap, GD.RES_IDS[n.k], 1); if (got) { n.left -= got; n.shake = 0.15; s.ops.push(['h', n.i, got]); ev(s, 'harvest', { x: n.x, y: n.y, r: GD.RES_IDS[n.k], n: got, pet: true }); if (n.left <= 0) { ev(s, 'depleted', { x: n.x, y: n.y }); if (s.mode === 'foret') fellTree(s, n, null); } } }
    }
    keepIn(s, p, 12);
  }
  function petHit(s, p, m) {
    if (!hittable(m)) return;
    const fx = p.fx, base = heroDmg(s);
    if (fx.mark) { m.mark = Math.max(m.mark || 0, fx.mark); m.markT = 4; }
    if (fx.bite) damageMob(s, m, base * fx.bite, { pet: true, from: p });
    if (m.dead) return;
    if (fx.poison || fx.burn) m.pdot = { k: fx.burn ? 'burn' : 'poison', dps: base * (fx.poison || fx.burn), t: 2 };
    if (fx.weaken) { m.weak = Math.max(m.weak || 0, fx.weaken); m.weakT = 4; }
    if (fx.freeze && Math.random() < fx.freeze) { m.frozen = 1.2; ev(s, 'status', { x: m.x, y: m.y - m.r * 2, s: '❄️' }); }
    if (fx.stun && Math.random() < fx.stun) { m.stun = 1; ev(s, 'status', { x: m.x, y: m.y - m.r * 2, s: '💫' }); }
  }
  function stepProjs(s, dt) {
    const h = s.hero;
    for (let i = s.projs.length - 1; i >= 0; i--) {
      const q = s.projs[i];
      q.x += q.vx * dt; q.y += q.vy * dt; q.life -= dt;
      let done = q.life <= 0 || q.x < 10 || q.x > A.W - 10 || q.y < 10 || q.y > A.H - 10;
      if (!done && (q.owner === 'hero' || q.owner === 'pet')) {
        if (q.owner === 'hero') {
          for (const hv of s.hives) if (!hv.broken && Math.hypot(hv.x - q.x, hv.y - 14 - q.y) < hv.r + q.r) { hitHive(s, hv); done = true; break; }
          if (!done) for (const rb of s.rabbits) if (rabbitOut(rb) && Math.hypot(rb.x - q.x, rb.y - 8 - q.y) < 14 + q.r) { catchRabbit(s, rb); done = true; break; }
        }
        if (!done) for (const m of s.mobs) {
          if (!hittable(m) || (q.hits && q.hits.includes(m.i)) || Math.hypot(m.x - q.x, m.y - m.r - q.y) > m.r + q.r) continue;
          if (q.owner === 'pet') { petHit(s, q.pet, m); done = true; break; }
          if (q.boom) { done = true; break; } // carreau explosif : il explose au contact (plus bas)
          damageMob(s, m, q.dmg, { crit: q.crit, parry: q.reflected, from: { x: q.x - q.vx, y: q.y - q.vy } });
          projFx(s, q, m);
          if (q.pierce > 0) { q.pierce--; (q.hits || (q.hits = [])).push(m.i); continue; } // carreau qui traverse
          done = true; break;
        }
      } else if (!done) {
        if (Math.hypot(h.x - q.x, h.y - 16 - q.y) < h.r + q.r) {
          const r = hurtHero(s, q.dmg, { mob: q.src, proj: true });
          if (r === 'parry') { q.owner = 'hero'; q.vx = -q.vx * 1.3; q.vy = -q.vy * 1.3; q.life = 2; q.reflected = true; continue; } // projectile renvoyé
          done = true;
        } else {
          for (const p of petsAlive(s)) { if (Math.hypot(p.x - q.x, p.y - 12 - q.y) < 16 + q.r) { hurtPet(s, p, q.dmg); done = true; break; } }
        }
      }
      if (done) { s.projs.splice(i, 1); if (q.boom) heroBoom(s, clamp(q.x, IN.x0, IN.x1), clamp(q.y + 18, IN.y0, IN.y1), q.boom); else ev(s, 'impact', { x: q.x, y: q.y, kind: q.kind }); }
    }
  }

  /* ============================== Dangers et curiosités des zones ============================== */
  // héros caché dans un buisson (forêt), sans avoir attaqué depuis un instant
  const heroHidden = (s) => !!(s.room.bushes && s.room.bushes.length && s.t - s.hero.lastAtk > 1.2 && s.room.bushes.some((b) => dist(s.hero, b) < b.r - 6));
  const rabbitOut = (rb) => rb.state === 'run' || rb.state === 'steal' || rb.state === 'flee';
  function hitHive(s, hv) {
    if (hv.broken) return;
    hv.hp--; hv.shake = 0.25;
    ev(s, 'hiveHit', { x: hv.x, y: hv.y });
    if (hv.hp <= 0) breakHive(s, hv);
  }
  // ruche brisée : un rayon de miel… et un essaim qui pique tout le monde
  function breakHive(s, hv) {
    if (hv.broken) return;
    hv.broken = true; hv.hp = 0;
    const id = 'ruche' + hv.k;
    if (!s.drops.some((d) => d.id === id)) s.drops.push({ id, t: 'miel', x: hv.x + 6, y: hv.y + 16, zone: true });
    s.swarms.push({ x: hv.x, y: hv.y - 20, t: Z.champ.swarm.life, tick: 0.6 });
    ev(s, 'hive', { x: hv.x, y: hv.y });
  }
  function catchRabbit(s, rb) {
    if (!rabbitOut(rb)) return;
    rb.state = 'caught';
    s.zc.rb++;
    if (rb.carry > 0) s.drops.push({ id: 'r' + rb.from, r: GD.RES_IDS[s.nodes[rb.from].k], n: rb.carry, x: Math.round(clamp(rb.x, IN.x0, IN.x1)), y: Math.round(clamp(rb.y, IN.y0, IN.y1)) });
    ev(s, 'rabbitCaught', { x: rb.x, y: rb.y, n: rb.carry });
  }
  function stepZone(s, dt) {
    const h = s.hero, R = s.room;
    // --- caverne : lanternes, éboulements, air ---
    for (const l of s.lanterns) if (!l.lit && dist(h, l) < 46) { l.lit = true; s.zc.ln++; ev(s, 'lantern', { x: l.x, y: l.y }); }
    if (R.rocks) {
      const RK = Z.mine.rocks;
      if (s.t >= s.rockT) {
        s.rockT = s.t + RK.every[0] + Math.random() * (RK.every[1] - RK.every[0]);
        const n = RK.count[Math.min(RK.count.length - 1, R.tier)];
        const alive = s.mobs.filter((m) => !m.dead);
        for (let k = 0; k < n; k++) {
          const near = k === 0 || !alive.length ? h : alive[Math.floor(Math.random() * alive.length)];
          s.rocks.push({ x: clamp(near.x + (Math.random() - 0.5) * 120, IN.x0, IN.x1), y: clamp(near.y + (Math.random() - 0.5) * 100, IN.y0, IN.y1), t: RK.warn, r: RK.r });
        }
        ev(s, 'rumble');
      }
      for (let i = s.rocks.length - 1; i >= 0; i--) {
        const r = s.rocks[i];
        r.t -= dt;
        if (r.t > 0) continue;
        s.rocks.splice(i, 1);
        ev(s, 'rock', { x: r.x, y: r.y, r: r.r });
        if (Math.hypot(h.x - r.x, h.y - r.y) <= r.r + h.r * 0.5) envHurt(s, RK.hero * h.max, { kind: 'rock' });
        for (const m of s.mobs) if (hittable(m) && Math.hypot(m.x - r.x, m.y - r.y) <= r.r + m.r * 0.6) { damageMob(s, m, heroDmg(s) * RK.mob, { env: 'rock' }); if (!m.dead) m.stun = Math.max(m.stun, RK.stun); }
        if (s.dead) return;
      }
    }
    if (s.airMax) {
      s.air = Math.max(0, s.air - dt);
      if (s.air <= 0) {
        s.airHurt += Z.mine.air.dps * h.max * dt;
        if (s.airHurt >= 1) { const k = Math.floor(s.airHurt); s.airHurt -= k; envHurt(s, k, { keep: true, raw: true, kind: 'air' }); if (s.dead) return; }
      }
    }
    // --- forêt : pièges de chasseur ---
    for (const tp of s.traps) {
      if (!tp.armed) continue;
      const TR = Z.foret.trap;
      if (Math.hypot(h.x - tp.x, h.y - tp.y) < 18 && h.rollT <= 0 && h.invT <= 0) {
        tp.armed = false; h.rootT = TR.root;
        ev(s, 'trap', { x: tp.x, y: tp.y, hero: true });
        envHurt(s, TR.hero * h.max, { kind: 'trap' });
        if (s.dead) return;
        continue;
      }
      for (const m of s.mobs) if (hittable(m) && Math.hypot(m.x - tp.x, m.y - tp.y) < 18 + m.r * 0.4) {
        tp.armed = false;
        ev(s, 'trap', { x: tp.x, y: tp.y });
        damageMob(s, m, heroDmg(s) * TR.mob, { env: 'trap' });
        if (!m.dead) m.stun = Math.max(m.stun, TR.mobRoot);
        break;
      }
    }
    // --- clairière : sécheresse, essaims, lapins voleurs ---
    if (R.weather === 'secheresse') {
      const D = Z.champ.drought;
      for (const n of s.nodes) {
        if (n.left <= 0 || (s.hv && s.hv.node === n)) continue;
        const floor = Math.ceil(n.amt * D.floor);
        n.dry = (n.dry || 0) + D.rate * n.amt * dt;
        while (n.dry >= 1 && n.left > floor) { n.left--; n.dry--; }
        if (n.left <= floor) n.dry = 0;
      }
    }
    for (const hv of s.hives) if (hv.shake > 0) hv.shake = Math.max(0, hv.shake - dt);
    if (s.swarms.length) {
      const SW = Z.champ.swarm;
      for (const w of s.swarms) {
        w.t -= dt;
        moveToward(w, h.x, h.y - 10, SW.speed * s.slow, dt);
        if ((w.tick -= dt) > 0) continue;
        w.tick = SW.every;
        if (Math.hypot(w.x - h.x, w.y - h.y + 10) < SW.r) envHurt(s, SW.hero * h.max, { kind: 'sting' });
        for (const m of s.mobs) if (hittable(m) && Math.hypot(w.x - m.x, w.y - m.y) < SW.r + m.r) damageMob(s, m, heroDmg(s) * SW.mob, { env: 'sting' });
        if (s.dead) return;
      }
      s.swarms = s.swarms.filter((w) => w.t > 0);
    }
    for (const rb of s.rabbits) {
      const RB = Z.champ.rabbit;
      if (rb.state === 'wait' && s.t >= rb.at) {
        const p = sidePoint(rb.side, 0, A.WALL + 6);
        rb.x = p.x; rb.y = p.y; rb.state = 'run'; rb.face = 0;
        ev(s, 'rabbit', { x: rb.x, y: rb.y });
      }
      if (rb.state === 'run') {
        let tg = null, bd = Infinity;
        for (const n of s.nodes) if (n.left > 2 && !(s.hv && s.hv.node === n)) { const d = dist(rb, n); if (d < bd) { bd = d; tg = n; } }
        if (!tg) { rb.state = 'flee'; rb.dest = null; }
        else {
          rb.face = tg.x < rb.x ? Math.PI : 0;
          moveToward(rb, tg.x, tg.y, RB.speed * s.slow, dt, tg.r + 8);
          if (dist(rb, tg) <= tg.r + 10) { rb.state = 'steal'; rb.st = 0.7; rb.node = tg.i; }
        }
      } else if (rb.state === 'steal') {
        rb.st -= dt;
        if (rb.st <= 0) {
          const n = s.nodes[rb.node];
          const k = Math.min(Math.max(0, n.left), RB.steal + Math.floor(R.room / 4));
          if (k > 0) { n.left -= k; n.shake = 0.3; rb.carry = k; rb.from = n.i; ev(s, 'rabbitSteal', { x: rb.x, y: rb.y, n: k }); if (n.left <= 0) ev(s, 'depleted', { x: n.x, y: n.y }); }
          rb.state = 'flee'; rb.dest = null;
        }
      } else if (rb.state === 'flee') {
        if (!rb.dest) { // le côté le plus éloigné du héros
          const opts = SIDES.map((sd) => sidePoint(sd, (Math.random() - 0.5) * 200, A.WALL - 10));
          rb.dest = opts.sort((a, b) => dist(b, h) - dist(a, h))[0];
        }
        rb.face = rb.dest.x < rb.x ? Math.PI : 0;
        moveToward(rb, rb.dest.x, rb.dest.y, RB.speed * 1.05 * s.slow, dt);
        if (dist(rb, rb.dest) < 6) { rb.state = 'gone'; ev(s, 'rabbitGone', { x: rb.x, y: rb.y, n: rb.carry }); }
      }
    }
    // --- wagonnets fous : gare aux voies ! ---
    if (R.lanes && h.invT <= 0 && h.iframes <= 0) {
      for (const L of R.lanes) {
        if (Math.abs(h.x - L.x) > 28) continue;
        if (cartsAt(L, s.t).some((y) => Math.abs(h.y - y) < 34)) {
          envHurt(s, MINI.EVENTS.mine.hit * h.max, { kind: 'cart' });
          h.x += (h.x < L.x ? -1 : 1) * 52; h.iframes = 0.8;
          ev(s, 'cartHit', { x: h.x, y: h.y });
          keepIn(s, h, h.r);
          break;
        }
      }
      if (s.dead) return;
    }
    // --- festival des récoltes : au bout de 30 s, les buissons fanent ---
    if (R.festival && !s.festivalOver && s.t >= R.festival) {
      s.festivalOver = true;
      if (s.hv) finishHarvest(s, true);
      for (const n of s.nodes) n.left = 0;
      ev(s, 'festivalEnd');
    }
  }
  // monstres présents au départ de la salle encore en vie (il faut les éliminer pour pouvoir rentrer)
  const startMobsLeft = (s) => s.mobs.filter((m) => !m.dead && !m.reinf).length;
  const nearCart = (s) => !!(s.cart && s.cart.here && s.cart.x !== undefined && dist(s.hero, s.cart) < 80);
  const nearMerchant = (s) => !!(s.room.merchant && dist(s.hero, s.room.merchant) < 90);

  return { roomType, sidesFor, genRoom, mobStats, bagCap, cartCap, hasPocket, carrySlots, addRes, resRoom, addTrophy, takeRes, takeTrophies, moveSlot, moveAll, totals, deathSplit,
    heroStyle, weaponFromClass, createSim, stepSim, startMobs, reinfAfter, nearCart, nearMerchant, startMobsLeft, openExit, SLOT, REINF0, WRATH0, SPLIT0, reinfSpec, wrathSpec, wrathNeed, mobAt,
    splitSpec, splitParent, hittable, hurtHero, MINION0, minionSpec, guardDef,
    cartsAt, BERRY_SLOTS, mineCursor, fallAngle, harvestScore, startHarvest, finishHarvest, heroHidden };
});
