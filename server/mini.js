'use strict';
/*
 * Expéditions solo en temps réel, vues du dessus (onglet « Expéditions ») : caverne (pierre), forêt (bois), clairière (baies).
 *   - une expédition coûte 1 énergie (1 toutes les 6 h, 3 au plus) ; les salles s'enchaînent, la sortie apparaît après 10 s
 *     (une cavité dans la caverne, une ouverture dans un côté ailleurs) ; élite toutes les 5 salles, gardien toutes les 10,
 *     salles d'événement propres à chaque zone (wagonnets fous, marchand perdu, festival des récoltes)
 *   - la récolte est un petit mini-jeu propre à chaque zone : de ×0,4 à ×1,5 de ce que prend la récolte
 *   - le héros remplit son sac (récolte, butins des monstres) et le vide dans le seau / la charrette qui le suit ;
 *     renvoyé(e) à la base, son contenu est à l'abri et il/elle revient 2 salles plus tard ; « Rentrer » termine l'expédition
 *   - mort : tout ce qui n'a pas été renvoyé est perdu, sauf 25 % des ressources du sac (et la poche sécurisée)
 *   - armes d'expédition : indépendantes de la classe ; l'épée pour tous, les autres fabriquées au camp ou débloquées
 *   - défi du jour (server/daily.js) : sans énergie, une fois par jour ; zone, graine, arme et héros imposés (GD.DAILY.MINI_UP,
 *     run.up : ses améliorations, sans familier) et une contrainte (GD.DAILY.MINI_MODS) ; score = salle atteinte (classement
 *     du jour) ; ne compte pas pour les records des zones (m.best)
 * La page simule la salle (shared/expedition.js) et envoie des rapports : le serveur les valide (monstres de la salle,
 * ressources disponibles, butins tombés, place dans le sac, compteurs des succès) et garde l'inventaire.
 */
const GD = require('../shared/constants');
const X = require('../shared/expedition');
const pets = require('./pets');
const ach = require('./achievements');
const AC = require('./anticheat');
const daily = require('./daily');
const { MINI } = GD;
const ENERGY_MS = MINI.ENERGY_HOURS * 3600e3;
const RUN_V = 3; // version des expéditions (3 : récolte en mini-jeu, zones, événements, armes)

class MiniError extends Error {}
const fail = (msg) => { throw new MiniError(msg); };

// Range des objets à la base (compte) ; o = { res, tro } (totaux) ; into : totaux à compléter
function bank(m, o, into) {
  for (const [k, n] of Object.entries(o.res || {})) { m.res[k] = (m.res[k] || 0) + n; if (into) into.res[k] = (into.res[k] || 0) + n; }
  for (const [k, n] of Object.entries(o.tro || {})) { m.trophies[k] = (m.trophies[k] || 0) + n; if (into) into.tro[k] = (into.tro[k] || 0) + n; }
}
const addTot = (a, b) => { for (const [k, n] of Object.entries(b.res || {})) a.res[k] = (a.res[k] || 0) + n; for (const [k, n] of Object.entries(b.tro || {})) a.tro[k] = (a.tro[k] || 0) + n; return a; };

// Données expéditions du profil, avec régénération de l'énergie
function ensure(u, now = Date.now()) {
  u.mini ||= {};
  const m = u.mini;
  m.res = { pierre: 0, bois: 0, baies: 0, ...(m.res || {}) };
  m.trophies ||= {};
  m.up ||= {};
  m.best ||= {};
  m.weapons ||= { have: [], cur: 'epee' };
  m.weapons.have ||= [];
  if (!MINI.WEAPONS[m.weapons.cur]) m.weapons.cur = 'epee';
  if (m.energy === undefined) { m.energy = MINI.ENERGY_MAX; m.energyAt = now; }
  if (m.energy >= MINI.ENERGY_MAX) m.energyAt = now;
  else {
    const g = Math.floor((now - m.energyAt) / ENERGY_MS);
    if (g > 0) {
      m.energy = Math.min(MINI.ENERGY_MAX, m.energy + g);
      m.energyAt = m.energy >= MINI.ENERGY_MAX ? now : m.energyAt + g * ENERGY_MS;
    }
  }
  // expédition d'avant la récolte en mini-jeu (v2) : close sans perte — sac et seau mis à l'abri, énergie rendue
  if (m.run && m.run.v === 2 && m.run.state !== 'over') {
    bank(m, X.totals(m.run.bag));
    if (m.run.cart && !m.run.cart.back) bank(m, X.totals(m.run.cart.items));
    m.energy = Math.min(99, m.energy + 1);
    m.run = null;
  }
  // ancienne expédition au tour par tour (ou terminée sous une ancienne version) : abandonnée, l'énergie est rendue
  if (m.run && m.run.v !== RUN_V) { if (m.run.state !== 'over') m.energy = Math.min(99, m.energy + 1); m.run = null; }
  return m;
}

function log(run, text) {
  run.log.push(text);
  if (run.log.length > 8) run.log.shift();
}
const roomOf = (run) => X.genRoom(run.mode, run.seed, run.room, run.gen);
// améliorations de l'expédition : celles du joueur, ou celles imposées par le défi du jour
const upOf = (u, run) => run.up || u.mini.up;
const bagCapOf = (u, run) => X.bagCap(upOf(u, run), run.pets);
// défi du jour : score (salle atteinte) enregistré au fil de l'expédition
const dailyRecord = (u, run, done, now = Date.now()) => { if (run.daily) daily.record(u, 'mini', run.daily, run.room, run.kills, done, now); };
const cartHere = (run) => !run.cart.back;
const cartName = (run, cap) => (run.cart.skin === 'seau' ? (cap ? 'Le seau' : 'le seau') : cap ? 'La charrette' : 'la charrette');
// Réserve de soins des familiers (« seau à jetons ») : chaque familier soigneur rend max(1, PV max × soin) d'un coup
// toutes les 4 s. La réserve contient au plus un soin de chacun (+ marge) entre deux rapports et se remplit à ce rythme
// (×1,25 de marge) : soins disponibles pour ce rapport = réserve + remplissage depuis le dernier rapport ; ce qui reste
// après usage est gardé (plafonné) par petHealKeep.
function petHealPer(run) {
  return (run.pets || []).reduce((a, p) => { const h = GD.petPower(p.kind, p.rarity).heal || 0; return a + (h > 0 ? Math.max(1, Math.round(run.max * h)) : 0); }, 0);
}
function petHealBank(run, sinceRep) {
  const per = petHealPer(run);
  if (!per) return 0;
  return (run.healBank === undefined ? per + 2 : run.healBank) + (per / 4) * 1.25 * sinceRep;
}
const petHealKeep = (run, left) => { const per = petHealPer(run); run.healBank = per ? Math.max(0, Math.min(per + 2, left)) : 0; };
// Soins de la compétence de l'arme (Moisson de la faux : PV par monstre touché, healMax monstres au plus) : même principe,
// une utilisation au plus par recharge
function skillHealPer(run) {
  const SK = GD.miniSkill(run.weapon);
  return SK.heal ? Math.max(1, Math.round(run.max * SK.heal)) * (SK.healMax || 1) : 0;
}
function skillHealBank(run, sinceRep) {
  const per = skillHealPer(run);
  if (!per) return 0;
  return (run.skHealBank === undefined ? per + 2 : run.skHealBank) + (per / GD.miniSkill(run.weapon).cd) * 1.25 * sinceRep;
}
const skillHealKeep = (run, left) => { const per = skillHealPer(run); run.skHealBank = per ? Math.max(0, Math.min(per + 2, left)) : 0; };
const petLoot = (run) => (run.pets || []).reduce((a, p) => a + (GD.petPower(p.kind, p.rarity).loot || 0), 0);
// ce qu'un point de récolte peut donner au plus (tout parfait, outil de la zone, familiers « butin »), avec une petite marge d'arrondi
const nodeCap = (run, node) => Math.ceil(node.amt * MINI.HV.MAX * (1 + MINI.HV.TOOL * (run.tool || 0)) * (1 + Math.min(0.5, petLoot(run)))) + 2;

function newRoom(run, now) {
  run.room++;
  const R = roomOf(run);
  run.type = R.type;
  run.roomAt = now;
  run.cur = { killed: [], harv: {}, picked: {}, extra: [], zc: {}, trades: [], reward: R.boss >= 0 ? 'todo' : null };
  run.state = 'room';
  run.rewards = null;
  // le seau / la charrette renvoyé(e) revient 2 salles plus tard
  if (run.cart.back && run.room >= run.cart.back) { run.cart.back = 0; log(run, `${cartName(run, true)} ${run.cart.skin === 'seau' ? 'est revenu' : 'est revenue'} !`); }
  const RI = GD.miniRoomInfo(run.mode, R.type);
  log(run, `Salle ${run.room} · ${RI.icon} ${RI.name}`);
  return R;
}
// newRoom + score du défi du jour (u : joueur)
function enterRoom(u, run, now) { const R = newRoom(run, now); dailyRecord(u, run, false, now); return R; }

/* opts.daily : défi du jour (définition GD.dailyDef(jour).mini + jour) — zone, graine, arme et héros imposés, sans énergie */
function start(u, mode, gear, opts = {}) {
  const now = opts.now || Date.now(), rnd = opts.rnd || Math.random, D = opts.daily || null;
  const m = ensure(u, now);
  if (D) mode = D.mode;
  if (!MINI.MODES[mode]) fail('Expédition inconnue');
  if (m.run && m.run.state !== 'over') fail(D ? 'Termine d’abord ton expédition en cours' : 'Une expédition est déjà en cours');
  if (AC.blocked(u)) fail('Expéditions suspendues : activité anormale détectée. Contacte l’administrateur.');
  if (!D) {
    if (m.energy < 1) fail('Plus d’énergie : reviens plus tard');
    if (m.energy >= MINI.ENERGY_MAX) m.energyAt = now;
    m.energy--;
  }
  const up = D ? { ...GD.DAILY.MINI_UP } : m.up, M = MINI.MODES[mode], st = GD.miniStats(up);
  const weapon = D ? D.weapon : GD.miniArmory(m).includes(m.weapons.cur) ? m.weapons.cur : 'epee';
  m.run = {
    v: RUN_V, mode, seed: D ? D.seed : Math.floor(rnd() * 1e9), room: 0, state: 'room', weapon, tool: D ? GD.DAILY.MINI_TOOL : GD.miniToolLvl(mode, m.up),
    gen: D ? { bounty: 0, jackpot: 0, fortune: 0 } : { bounty: m.up['bounty_' + mode] || 0, jackpot: m.up['jackpot_' + mode] || 0, fortune: m.up['fortune_' + mode] || 0 },
    hp: st.hp, max: st.hp, baseMax: st.hp, dmg: st.dmg, crit: st.crit, armor: st.armor, shield: st.shield, speed: st.speed, haste: st.haste, stamina: st.stamina,
    buff: { dmg: 0, hp: 0, crit: 0 }, potions: MINI.POTIONS + (up.potion || 0),
    xp: 0, xpMul: GD.SOLO_XP, kills: 0, grelons: 0, log: [], // xpMul : taux d'XP figé au lancement
    bag: [], cart: { items: [], back: 0, skin: M.cart }, sent: { res: {}, tro: {} },
    pets: D ? [] : pets.forRun(u)
  };
  if (D) { // défi du jour : améliorations imposées et contrainte du jour
    const run = m.run, Mod = GD.dailyMod(D.mod);
    run.daily = D.day; run.mod = Mod.id; run.up = up;
    if (Mod.hp) { run.hp = run.max = run.baseMax = Math.round(run.max * Mod.hp); }
    if (Mod.dmg) run.dmg = Math.round(run.dmg * Mod.dmg * 10) / 10;
    if (Mod.speed) run.speed = Math.round(run.speed * Mod.speed);
    if (Mod.haste) run.haste += Mod.haste;
    if (Mod.crit) run.crit += Mod.crit;
    if (Mod.potions !== undefined) run.potions = Mod.potions;
    daily.started(u, 'mini', D.day, now);
    log(run, `📅 Défi du jour · ${Mod.icon} ${Mod.name}`);
  }
  log(m.run, `${M.icon} ${M.verb}… (${MINI.WEAPONS[weapon].icon} ${MINI.WEAPONS[weapon].name})`);
  enterRoom(u, m.run, now);
  return m.run;
}

// compteurs de la zone envoyés par la page (cumulés dans la salle) → succès, bornés par ce que la salle permet
const ZC_STAT = { pf: 'perfectStrikes', ln: 'lanterns', th: 'treeHits', rb: 'rabbits', gb: 'goldBerries' };

/* Rapport de la page (depuis le dernier envoi) :
 *   k : index des monstres tués dans la salle (liste complète, petits des diviseurs et sbires du gardien compris)
 *   x : index des monstres qui ont explosé d'eux-mêmes (liste complète)
 *   ops : opérations dans l'ordre — ['h', point, n] récolte · ['p', butin, n] ramassage · ['pot'] potion
 *   hp : PV du héros · pets : PV des familiers · pa / ro : parades et roulades · zc : compteurs de la zone (cumulés) */
function applyReport(u, run, rep, rnd = Math.random, now = Date.now()) {
  if (!rep || run.state === 'over') return;
  const R = roomOf(run), cur = run.cur, cap = bagCapOf(u, run), res = MINI.MODES[run.mode].res;
  cur.zc ||= {};
  // anti-triche : ce qu'un héros peut faire au plus depuis son entrée dans la salle (et depuis le dernier rapport)
  const elapsed = Math.max(0, (now - run.roomAt) / 1000), sinceRep = Math.max(0, (now - (cur.repAt || run.roomAt)) / 1000);
  const L = AC.miniLimits(run, R), GRACE = 0.3;
  const ops = Array.isArray(rep.ops) ? rep.ops.slice(0, 2000) : [];
  // arbres déjà entamés (dans ce rapport compris) : la colère de la forêt fait venir des tréants
  const felled = R.mode === 'foret' ? R.nodes.filter((n) => (cur.harv[n.i] || 0) > 0 || ops.some((op) => Array.isArray(op) && op[0] === 'h' && (op[1] | 0) === n.i && (op[2] | 0) > 0)).length : 0;
  // --- monstres tués : pas plus vite que les dégâts possibles du héros, et un renfort pas avant d'être apparu ---
  cur.boom ||= [];
  // un monstre de la salle par son numéro : { mob, t0 : moment le plus tôt où il peut exister, parent (petit d'un diviseur) } ou null
  const specOf = (i) => {
    if (i < X.REINF0) return R.mobs[i] ? { mob: R.mobs[i], t0: 0 } : null;
    if (i >= X.SPLIT0) { // petit d'un diviseur : son parent (pas lui-même un petit) doit être un diviseur, et être mort avant
      const p = X.splitParent(i), P = p < X.SPLIT0 ? specOf(p) : null;
      return P && P.mob.beh === 'split' && !P.mob.child && i - X.SPLIT0 - 2 * p < MINI.BEHAVIORS.split.n ? { mob: X.splitSpec(R, i), t0: P.t0 + P.mob.max / L.dps, parent: p } : null;
    }
    if (i >= X.MINION0) { // sbire d'un gardien : seulement une fois le gardien à la moitié de ses PV (phase 2)
      const c = X.minionSpec(R, i), B = R.mobs[0];
      return c ? { mob: c, t0: (B.max * (1 - GD.MINI.GUARD.AT)) / L.dps } : null;
    }
    if (i >= X.WRATH0) { // tréant en colère : seulement après assez d'arbres abattus dans la salle
      const j = i - X.WRATH0;
      return R.mode === 'foret' && j < GD.MINI.ZONES.foret.wrath.max && felled >= X.wrathNeed(j) ? { mob: X.mobAt(R, i), t0: X.wrathNeed(j) } : null;
    }
    const j = i - X.REINF0, t0 = AC.reinfEarliest(R, j, X);
    return j < 800 && isFinite(t0) ? { mob: X.mobAt(R, i), t0 } : null;
  };
  const ids = (l) => [...new Set((Array.isArray(l) ? l : []).filter(Number.isInteger))].filter((i) => i >= 0 && !cur.killed.includes(i)).slice(0, 300);
  let bad = 0, refused = 0;
  // monstres qui ont explosé d'eux-mêmes (champignons) : la salle en est débarrassée, mais ni XP ni butin
  for (const i of ids(rep.x)) {
    const c = specOf(i);
    if (!c || c.mob.beh !== 'bomb' || c.mob.elite || c.mob.boss) { bad++; continue; }
    if (c.t0 + MINI.BEHAVIORS.bomb.fuse > elapsed + GRACE) { refused++; continue; } // la mèche dure au moins ça
    cur.killed.push(i); cur.boom.push(i);
  }
  const want = ids(rep.k);
  const cand = want.map((i) => { const c = specOf(i); return c ? { i, ...c } : null; }).filter(Boolean);
  bad += want.length - cand.length;
  // les petits des diviseurs après leurs parents, puis du plus fragile au plus solide
  cand.sort((a, b) => (a.parent !== undefined) - (b.parent !== undefined) || a.mob.max - b.mob.max);
  let sumHp = cur.killed.filter((i) => !cur.boom.includes(i)).reduce((a, i) => a + X.mobAt(R, i).max, 0);
  for (const c of cand) {
    if (c.parent !== undefined && !cur.killed.includes(c.parent)) { if (want.includes(c.parent)) refused++; else bad++; continue; } // parent pas (encore) tué
    // le plus tôt possible : son apparition + ses PV au rythme maximal ; et tous les PV tués, au plus 4 monstres touchés à la fois
    const need = L.contact + Math.max(c.t0 + c.mob.max / L.dps, (sumHp + c.mob.max) / (L.dps * L.aoe));
    if (need > elapsed + GRACE) { refused++; continue; } // refusé pour l'instant (la page le renverra)
    sumHp += c.mob.max;
    cur.killed.push(c.i); run.kills++; run.xp += c.mob.xp * (run.xpMul ?? 1); // partie d'avant : ×1
    ach.add(u, 'miniKills'); if (c.mob.boss) ach.add(u, 'guardians'); else if (c.mob.elite) ach.add(u, 'elites');
  }
  if (bad) AC.flag(u, 'rapport', `${bad} monstre(s) inexistant(s), salle ${run.room}`, now);
  if (refused) AC.flag(u, 'kills', `${refused} monstre(s) tué(s) trop vite (${elapsed.toFixed(1)} s dans la salle ${run.room})`, now);
  // --- opérations : récolte (pas plus vite que possible, ni plus que ce que donne le point), ramassages, potions ---
  let harvested = Object.values(cur.harv).reduce((a, n) => a + n, 0), capped = 0, pots = 0;
  const maxHarvest = L.harvestRate * Math.max(0, elapsed - L.contact) + 2;
  // ressources d'un point de récolte (mini-jeu, récolte rapide, ou baies rendues par un lapin voleur)
  const fromNode = (node, n) => {
    let want2 = Math.min(Math.max(0, n | 0), nodeCap(run, node) - (cur.harv[node.i] || 0));
    const room = Math.floor(maxHarvest - harvested);
    if (want2 > room) { capped += want2 - Math.max(0, room); want2 = Math.max(0, room); }
    if (want2 <= 0) return;
    const got = X.addRes(run.bag, cap, res, want2);
    if (got > 0 && !(cur.harv[node.i] > 0) && R.mode === 'foret') ach.add(u, 'felled');
    cur.harv[node.i] = (cur.harv[node.i] || 0) + got; harvested += got;
  };
  const trophy = (id, t, stat) => { if (cur.picked[id]) return; if (X.addTrophy(run.bag, cap, t)) { cur.picked[id] = 1; if (stat) ach.add(u, stat); } };
  for (const op of ops) {
    if (!Array.isArray(op)) continue;
    if (op[0] === 'h') { const node = R.nodes[op[1] | 0]; if (node) fromNode(node, op[2]); }
    else if (op[0] === 'p') { // ramassage : butin d'un monstre tué, tas de ressources, butin de la zone, baies d'un lapin
      const id = String(op[1]);
      let mm;
      if ((mm = /^m(\d+)_(\d+)$/.exec(id))) {
        const mi = mm[1] | 0, mob = cur.killed.includes(mi) && !cur.boom.includes(mi) ? X.mobAt(R, mi) : null, t = mob && mob.drops[mm[2] | 0];
        if (!t || !cur.killed.includes(mob.i) || cur.picked[id]) continue;
        if (X.addTrophy(run.bag, cap, t)) cur.picked[id] = 1;
      } else if ((mm = /^g(\d+)$/.exec(id))) { // gemme d'un point de récolte de la caverne (coup parfait)
        const node = R.nodes[mm[1] | 0];
        if (node && node.gem && (cur.harv[node.i] || 0) > 0) trophy(id, MINI.MODES[run.mode].loot, 'gems');
      } else if ((mm = /^s(\d+)$/.exec(id))) { // sève dorée d'un arbre abattu en rythme
        const node = R.nodes[mm[1] | 0];
        if (node && node.sap && (cur.harv[node.i] || 0) > 0) trophy(id, MINI.MODES[run.mode].loot, 'saps');
      } else if ((mm = /^ruche(\d+)$/.exec(id))) { // rayon de miel d'une ruche brisée
        if ((R.hives || [])[mm[1] | 0] && elapsed >= 1) trophy(id, MINI.MODES[run.mode].loot, 'honey');
      } else if ((mm = /^r(\d+)$/.exec(id))) { // baies rattrapées sur un lapin voleur : elles viennent d'un buisson
        const node = R.nodes[mm[1] | 0];
        if (node && (R.rabbits || []).length) fromNode(node, op[2]);
      } else if ((mm = /^o(\d+)$/.exec(id))) { // wagonnets fous : tas de minerai et gemme entre les voies
        const pile = (R.piles || [])[mm[1] | 0];
        if (!pile) continue;
        if (pile.t) trophy(id, pile.t, pile.t === 'gemme' ? 'gems' : null);
        else { const w = Math.min(Math.max(0, op[2] | 0), pile.n - (cur.picked[id] || 0)); if (w > 0) cur.picked[id] = (cur.picked[id] || 0) + X.addRes(run.bag, cap, pile.res, w); }
      } else {
        const pile = cur.extra.find((x) => x.id === id);
        if (!pile) continue;
        const want3 = Math.min(Math.max(0, op[2] | 0), pile.n - (cur.picked[id] || 0));
        if (want3 > 0) cur.picked[id] = (cur.picked[id] || 0) + X.addRes(run.bag, cap, pile.res, want3);
      }
    } else if (op[0] === 'pot') { if (run.potions > 0) { run.potions--; pots++; } }
  }
  if (capped > 3) AC.flag(u, 'recolte', `${capped} ressources de trop (${elapsed.toFixed(1)} s dans la salle ${run.room})`, now);
  // --- parades parfaites et roulades depuis le dernier rapport (succès), bornées par le temps ---
  let pa = Math.max(0, rep.pa | 0), ro = Math.max(0, rep.ro | 0);
  const paMax = Math.ceil(sinceRep * 4) + 5, roMax = Math.ceil(sinceRep * 0.6) + 5;
  if (pa > paMax || ro > roMax) { AC.flag(u, 'compteurs', `${pa} parades / ${ro} roulades en ${sinceRep.toFixed(1)} s`, now); pa = Math.min(pa, paMax); ro = Math.min(ro, roMax); }
  ach.add(u, 'parries', Math.min(60, pa)); ach.add(u, 'rolls', Math.min(60, ro));
  // --- compteurs de la zone (cumulés dans la salle) : coups parfaits, lanternes, arbres qui écrasent, lapins, baies dorées ---
  let heal = 0;
  if (rep.zc && typeof rep.zc === 'object') {
    const started = R.nodes.filter((n) => (cur.harv[n.i] || 0) > 0);
    // récoltes possibles sur ces points : un gros point en demande plusieurs (une récolte en prend au plus un morceau)
    const chunk = Math.round(MINI.HV.CHUNK[0] + MINI.HV.CHUNK[1] * run.room), games = started.reduce((a, n) => a + Math.ceil(n.amt / chunk) + 2, 0);
    const bound = {
      pf: run.mode === 'mine' ? MINI.HV.mine.strikes * games : 0, ln: (R.lanterns || []).length,
      // baie dorée : une par buisson doré de la salle, même si ses baies ne sont pas encore rapportées (elle soigne pendant
      // la cueillette, les baies ne comptent qu'à la fin — sac plein ou cueillette interrompue : aucune)
      th: run.mode === 'foret' ? 6 * started.length : 0, rb: (R.rabbits || []).length, gb: R.nodes.filter((n) => n.gb).length
    };
    let over = 0;
    for (const [k, stat] of Object.entries(ZC_STAT)) {
      const v0 = Math.max(0, Number(rep.zc[k]) | 0);
      if (v0 > bound[k] + 2) over++;
      const v = Math.min(v0, bound[k]), d = v - (cur.zc[k] || 0);
      if (d <= 0) continue;
      cur.zc[k] = v;
      ach.add(u, stat, d);
      if (k === 'gb') heal += d * Math.round(run.max * MINI.HV.champ.goldHeal); // baies dorées : du soin
    }
    if (over) AC.flag(u, 'compteurs', `compteurs de zone impossibles (salle ${run.room})`, now);
  }
  // --- PV : ils ne remontent qu'avec les potions, la fontaine, les baies dorées et les soins des familiers ---
  if (typeof rep.hp === 'number' && isFinite(rep.hp)) {
    let hp = Math.max(0, Math.min(run.max, Math.round(rep.hp)));
    let allowed = run.hp + pots * Math.round(run.max * MINI.POTION_HEAL) + heal + 2;
    const fountain = R.type === 'repos' ? MINI.FOUNTAIN.hps * MINI.FOUNTAIN.time - (cur.fountain || 0) : 0;
    if (hp > allowed && fountain > 0) { const use = Math.min(fountain, hp - allowed); cur.fountain = (cur.fountain || 0) + use; allowed += use; }
    // soins des familiers : d'un coup toutes les 4 s (pas en continu) → réserve qui se remplit avec le temps
    const bank = petHealBank(run, sinceRep);
    const use = hp > allowed ? Math.min(bank, hp - allowed) : 0;
    petHealKeep(run, bank - use); allowed += use;
    // soins de la compétence de l'arme (Moisson) : de même, une réserve qui se remplit au rythme de sa recharge
    const skBank = skillHealBank(run, sinceRep), skUse = hp > allowed ? Math.min(skBank, hp - allowed) : 0;
    skillHealKeep(run, skBank - skUse); allowed += skUse;
    if (hp > allowed) {
      if (hp - allowed > Math.max(5, run.max * 0.05)) AC.flag(u, 'pv', `${Math.round(allowed)} → ${hp} PV sans soin (salle ${run.room})`, now);
      hp = Math.floor(allowed);
      // la page reprend ces PV (sinon le même écart reviendrait à chaque rapport)
      cur.hpFix = hp; cur.hpFixN = (cur.hpFixN || 0) + 1;
    }
    if (hp < run.hp) run.dmgTaken = (run.dmgTaken || 0) + (run.hp - hp);
    // dégâts subis dans la salle selon la page (tk) : seulement avec un familier soigneur ou la Moisson de la faux, dont les soins peuvent effacer
    // les coups entre deux rapports ; ne sert qu'à l'alerte « aucun dégât subi » (borné, ne rend jamais de PV)
    const tk = Number(rep.tk);
    if ((petHealPer(run) > 0 || skillHealPer(run) > 0) && isFinite(tk) && tk > (cur.tk || 0)) { const v = Math.min(tk, (cur.tk || 0) + run.max * 20); run.dmgTaken = (run.dmgTaken || 0) + v - (cur.tk || 0); cur.tk = v; }
    run.hp = Math.max(0, Math.min(run.max, hp));
  }
  // héros qui ne prend jamais le moindre coup, même en profondeur : très improbable
  if (!run.acInv && run.room >= 30 && run.kills >= 100 && !(run.dmgTaken > 0)) { run.acInv = true; AC.flag(u, 'invulnerable', `salle ${run.room}, ${run.kills} monstres, aucun dégât subi`, now); }
  cur.repAt = now;
  if (Array.isArray(rep.pets)) run.pets.forEach((p, i) => { const v = Number(rep.pets[i]); if (isFinite(v)) p.hp = Math.max(0, Math.min(p.hp, Math.round(v))); });
  // élite / gardien vaincu : choix de récompense
  if (cur.reward === 'todo' && R.mobs[0] && (R.mobs[0].boss || R.mobs[0].elite) && cur.killed.includes(0)) {
    const keys = Object.keys(MINI.ELITE_REWARDS).filter((k) => k !== 'egg').sort(() => rnd() - 0.5).slice(0, 3);
    if (rnd() < GD.PETS.EGG_CHANCE) keys[Math.floor(rnd() * 3)] = 'egg'; // œuf mystérieux : 10 % de chances
    run.rewards = keys; run.state = 'reward'; cur.reward = 'pending';
    log(run, `${R.mobs[0].name} est vaincu ! Choisis une récompense.`);
  }
}

// Fin de l'expédition : mort (tout le non-renvoyé est perdu, sauf 25 % des ressources du sac) ou retour à la base
function finish(u, m, run, dead, grantXp, now = Date.now()) {
  const banked = addTot({ res: {}, tro: {} }, run.sent), lost = { res: {}, tro: {} }; // déjà renvoyé : à l'abri
  if (dead) {
    const sp = X.deathSplit(run.bag, X.hasPocket(upOf(u, run)));
    bank(m, sp.kept, banked);
    addTot(lost, sp.lost);
    if (cartHere(run)) addTot(lost, X.totals(run.cart.items));
  } else {
    bank(m, X.totals(run.bag), banked);
    if (cartHere(run)) bank(m, X.totals(run.cart.items), banked);
  }
  run.bag = [];
  if (cartHere(run)) run.cart.items = [];
  // succès : expéditions, ressources et butins mis à l'abri, chutes
  ach.add(u, 'expeditions'); if (dead) ach.add(u, 'miniDeaths');
  ach.add(u, 'banked', Object.values(banked.res).reduce((a, n) => a + n, 0)); ach.add(u, 'trophies', Object.values(banked.tro).reduce((a, n) => a + n, 0));
  run.xp = Math.round(run.xp);
  const levels = grantXp ? grantXp(u, run.xp) || 0 : 0;
  if (!run.daily) m.best[run.mode] = Math.max(m.best[run.mode] || 0, run.room); // le défi du jour ne compte pas pour les records
  const petUps = pets.afterRun(u, run);
  dailyRecord(u, run, true, now);
  run.state = 'over';
  run.over = { dead, room: run.room, kills: run.kills, xp: run.xp, grelons: run.grelons, levels, banked, lost, petUps };
  log(run, dead ? 'Ton héros est tombé…' : 'De retour à la base !');
}

// Marchand perdu (forêt) : une offre de la salle, payée avec le contenu du sac
function trade(u, run, id) {
  const R = roomOf(run), Mc = R.merchant, cur = run.cur, M = MINI.MODES[run.mode];
  cur.trades ||= [];
  if (!Mc || R.event !== 'marchand') fail('Pas de marchand dans cette salle');
  const O = MINI.MERCHANT.find((o) => o.id === id);
  if (!O || !Mc.offers.includes(id)) fail('Offre inconnue');
  if (cur.trades.includes(id)) fail('Le marchand a déjà fait cet échange');
  const bag = run.bag.map((s) => ({ ...s })), G = O.give;
  const ok = (!G.common || X.takeTrophies(bag, (t) => M.trophies.common.includes(t), G.common))
    && (!G.rare || X.takeTrophies(bag, (t) => t === M.trophies.rare, G.rare))
    && (!G.res || X.takeRes(bag, M.res, G.res));
  if (!ok) fail('Il te manque de quoi payer (dans le sac)');
  const W = O.get;
  if (W.trophy && !X.addTrophy(bag, bagCapOf(u, run), W.trophy)) fail('Plus de place dans le sac');
  run.bag = bag;
  if (W.res) cur.extra.push({ id: 'x' + cur.extra.length, res: M.res, n: W.res + (W.per || 0) * run.room, x: Mc.x, y: Mc.y + 46 });
  if (W.potion) run.potions += W.potion;
  if (W.heal) run.hp = Math.min(run.max, run.hp + Math.round(run.max * W.heal));
  if (W.dmg) run.buff.dmg += W.dmg;
  cur.trades.push(id);
  ach.add(u, 'merchant');
  log(run, `🧙 Échange avec le marchand : ${O.icon} ${O.name}`);
}

// Action de la page : sync · exit · deposit · send · home · die · reward · trade · close
function act(u, body, opts = {}) {
  const now = opts.now || Date.now();
  const m = ensure(u, now);
  const run = m.run;
  if (!run) fail('Aucune expédition en cours');
  const a = body.action;
  if (a === 'close') { if (run.state !== 'over') fail('L’expédition n’est pas terminée'); m.run = null; return null; }
  if (run.state === 'over') fail('L’expédition est terminée');
  applyReport(u, run, body.report, opts.rnd, now);
  if (a === 'sync') return run;
  if (a === 'die') { run.hp = 0; finish(u, m, run, true, opts.grantXp, now); return run; }
  if (a === 'reward') {
    if (run.state !== 'reward' || !run.rewards.includes(body.id)) fail('Récompense inconnue');
    const k = body.id, RW = MINI.ELITE_REWARDS[k];
    if (k === 'dmg') run.buff.dmg += 0.2;
    else if (k === 'crit') run.buff.crit += 0.1;
    else if (k === 'hp') { run.buff.hp += 0.2; const nm = Math.round(run.baseMax * (1 + run.buff.hp)); run.hp += nm - run.max; run.max = nm; }
    else if (k === 'heal') run.hp = run.max;
    else if (k === 'res') { // tas de ressources à ramasser à l'entrée de la salle (toujours dégagée)
      const n = Math.round(20 + run.room * 4), E = roomOf(run).entry;
      run.cur.extra.push({ id: 'x' + run.cur.extra.length, res: MINI.MODES[run.mode].res, n, x: Math.round(E.x), y: Math.round(E.y) });
    } else if (k === 'grelons') { const n = GD.miniGrelons(run.room); run.grelons += n; u.gold = (u.gold || 0) + n; }
    else if (k === 'potion') run.potions++;
    else if (k === 'egg') pets.addEgg(u, run.mode, Math.min(2, Math.floor((run.room - 1) / MINI.DECOR_ROOMS)), now);
    log(run, `Récompense : ${RW.icon} ${RW.name}${k === 'egg' ? ` (éclosion dans ${GD.PETS.INCUBATION_MIN} min)` : ''}`);
    run.state = 'room'; run.cur.reward = 'done'; run.rewards = null;
    return run;
  }
  if (run.state === 'reward') fail('Choisis d’abord ta récompense');
  if (a === 'trade') { trade(u, run, body.id); return run; }
  const ccap = X.cartCap(upOf(u, run));
  if (a === 'deposit') { // sac → seau / charrette (une case, ou tout)
    if (!cartHere(run)) fail(`${cartName(run, true)} n’est pas là`);
    if (body.slot === 'all') X.moveAll(run.bag, run.cart.items, ccap);
    else if (!X.moveSlot(run.bag, body.slot | 0, run.cart.items, ccap)) fail(`Plus de place dans ${cartName(run)}`);
    return run;
  }
  if (a === 'send') { // renvoyer à la base : le contenu est à l'abri, retour 2 salles plus tard
    if (!cartHere(run)) fail(`${cartName(run, true)} n’est pas là`);
    if (!run.cart.items.length) fail(`${cartName(run, true)} est vide`);
    bank(m, X.totals(run.cart.items), run.sent);
    run.cart.items = []; run.cart.back = run.room + MINI.CART.away;
    log(run, `${cartName(run, true)} repart à la base : retour dans ${MINI.CART.away} salles`);
    return run;
  }
  if (a === 'home') { // rentrer avec le seau / la charrette
    if (!cartHere(run)) fail(`Il faut ${cartName(run)} pour rentrer`);
    const left = roomOf(run).mobs.filter((x) => !run.cur.killed.includes(x.i)).length;
    if (left) fail(`Élimine d’abord les monstres de la salle pour rentrer (encore ${left})`);
    finish(u, m, run, false, opts.grantXp, now);
    return run;
  }
  if (a === 'exit') {
    const R = roomOf(run);
    if (R.boss >= 0) { if (run.cur.reward !== 'done') fail('La sortie n’est pas encore ouverte'); }
    else if (now - run.roomAt < (R.exitDelay - 1) * 1000) fail('La sortie n’est pas encore ouverte');
    if (R.event === 'rails') ach.add(u, 'rails');
    if (R.event === 'festival') ach.add(u, 'festivals');
    enterRoom(u, run, now);
    return run;
  }
  fail('Action inconnue');
}

function buyUpgrade(u, id) {
  const m = ensure(u);
  const U = MINI.UPGRADES[id.split('_')[0]];
  const lvl = m.up[id] || 0;
  if (!U || !GD.miniUpgradeIds().includes(id)) fail('Amélioration inconnue');
  if (lvl >= U.max) fail('Déjà au niveau maximum');
  const cost = GD.miniUpgradeCost(id, lvl);
  if (!cost) fail('Amélioration inconnue');
  if (!GD.miniCanPay(m, cost)) fail(U.trophy ? 'Pas assez de butins' : U.tool ? `Il faut ${GD.miniCostText(cost)}` : 'Pas assez de ressources');
  for (const [k, n] of Object.entries(cost)) (GD.RESOURCES[k] ? m.res : m.trophies)[k] -= n;
  m.up[id] = lvl + 1;
  return m;
}

// Armes d'expédition : équiper une arme disponible, ou fabriquer une arme (ressources + butins des monstres)
function setWeapon(u, id) {
  const m = ensure(u);
  if (!MINI.WEAPONS[id]) fail('Arme inconnue');
  if (m.run && m.run.state !== 'over') fail('Impossible de changer d’arme pendant une expédition');
  if (!GD.miniArmory(m).includes(id)) fail('Tu n’as pas encore cette arme');
  m.weapons.cur = id;
  return m;
}
function craftWeapon(u, id) {
  const m = ensure(u), W = MINI.WEAPONS[id];
  if (!W) fail('Arme inconnue');
  if (GD.miniArmory(m).includes(id)) fail('Tu as déjà cette arme');
  if (!W.craft) fail(`Cette arme ne se fabrique pas : ${GD.miniUnlockText(W)} pour la débloquer`);
  if (!GD.miniCanPay(m, W.craft)) fail(`Il faut ${GD.miniCostText(W.craft)}`);
  for (const [k, n] of Object.entries(W.craft)) (GD.RESOURCES[k] ? m.res : m.trophies)[k] -= n;
  m.weapons.have.push(id);
  if (!(m.run && m.run.state !== 'over')) m.weapons.cur = id;
  return m;
}

// État envoyé à la page (la graine sert à générer les salles à l'identique)
function publicState(u, now = Date.now()) {
  const m = ensure(u, now);
  const run = m.run;
  return {
    energy: m.energy, max: MINI.ENERGY_MAX,
    nextIn: m.energy >= MINI.ENERGY_MAX ? null : Math.max(0, m.energyAt + ENERGY_MS - now),
    res: m.res, trophies: m.trophies, up: m.up, best: m.best,
    weapons: { cur: m.weapons.cur, armory: GD.miniArmory(m) },
    run: run ? { ...run, bagCap: bagCapOf(u, run), cartCap: X.cartCap(upOf(u, run)), pocket: X.hasPocket(upOf(u, run)), roomAge: now - run.roomAt } : null,
    pets: pets.publicState(u, now)
  };
}

module.exports = { MiniError, RUN_V, ensure, start, act, buyUpgrade, setWeapon, craftWeapon, publicState };
