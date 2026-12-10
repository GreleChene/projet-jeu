'use strict';
/*
 * Mini-jeux en temps réel : un bot joue des expéditions complètes (moteur shared/expedition.js + serveur server/mini.js)
 * et mesure la salle atteinte, les morts, ce qui est rapporté (ressources, butins) et la durée.
 *   node tools/sim/minijeux.js [--mode=mine|foret|champ|tous] [--n=30] [--arme=epee] [--parade=0.4] [--adresse=0.6] [--esquive=0.7]
 *                              [--rapide] [--familiers=k_loup,araignee:3] [--rentrer=15] [--palier=0.5,1] [--defi[=AAAA-MM-JJ]]
 * --palier : niveaux d'amélioration joués (part du maximum ; 0, 0,25, 0,5, 0,75 et 1 par défaut).
 * --defi : défis du jour (server/daily.js) — N jours à partir de la date donnée (aujourd'hui par défaut), chacun avec son
 *   zone, son arme, son héros imposé et sa contrainte ; repère : un joueur moyen atteint ≈ salles 8-15, la mort reste probable.
 * Le bot : se bat contre le monstre le plus proche (un soutien d'abord ; un blindé, il le contourne ; compétence dès qu'elle
 * est prête), lève le bouclier au bon moment, roule (Espace) pour esquiver les attaques annoncées des gardiens ou quand ses PV
 * sont bas, sort des zones annoncées des monstres (bond, explosion, bombe, cône, charge, rayon, sortie de terre) avec la
 * probabilité --esquive (tirée une fois par attaque) et ne reste pas dans les flaques,
 * avec une probabilité --parade (habileté du joueur) ; récolte en jouant aux mini-jeux de récolte avec l'habileté --adresse
 * quand aucun monstre éveillé n'est tout près, et lâche la récolte (Espace) si un monstre, un tir, un éboulement ou un essaim
 * arrive (--rapide : réglage « récolte rapide », sans mini-jeu) ; vide le sac dans le seau, renvoie le seau presque plein,
 * évite les éboulements, les pièges et les wagonnets, poursuit les lapins voleurs, fait affaire avec le marchand,
 * prend la sortie quand il n'y a plus rien à faire (ou avant les renforts), boit une potion sous 35 % de PV
 * et rentre avec le seau quand ses PV sont bas sans potion (ou à la salle --rentrer).
 * Repères : sans amélioration ≈ salles 6-10, à mi-chemin ≈ 15-20, au maximum ≈ 25+ ; la mort doit rester un vrai risque.
 */
const GD = require('../../shared/constants');
const X = require('../../shared/expedition');
const mini = require('../../server/mini');
const { args } = require('./lib');
const A = args();
const MODES = !A.mode || A.mode === 'tous' ? Object.keys(GD.MINI.MODES) : [A.mode];
const N = Number(A.n || 30), PARRY = A.parade === undefined ? 0.4 : Number(A.parade), SKILL = A.adresse === undefined ? 0.6 : Number(A.adresse);
const DODGE = A.esquive === undefined ? 0.7 : Number(A.esquive); // chance de voir (et d'esquiver) une attaque annoncée d'un monstre
const WEAPON = A.arme || (A.classe ? X.weaponFromClass(A.classe) : 'epee'), FAST = !!A.rapide;
const HOME_AT = A.rentrer ? Number(A.rentrer) : Infinity;
const PETS = A.familiers ? String(A.familiers).split(',') : [];
// rapports réguliers comme la page (--sync=8 : toutes les 8 s) et délai réseau au hasard (--lag=0.3 s)
const SYNC = A.sync ? Number(A.sync) : 0, LAG = A.lag ? Number(A.lag) : 0;
const DT = 0.05, M = GD.MINI, HV = M.HV;
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const clone = (a) => (a || []).map((x) => ({ ...x }));
const PREF = ['hp', 'dmg', 'crit', 'potion', 'egg', 'res', 'heal', 'grelons'];
if (!M.WEAPONS[WEAPON]) { console.error(`Arme inconnue : ${WEAPON} (${Object.keys(M.WEAPONS).join(', ')})`); process.exit(1); }

function makeUser(tier) {
  const up = {};
  for (const [k, U] of Object.entries(M.UPGRADES)) if (U.stat || U.trophy || U.tool) up[k] = Math.round(U.max * tier);
  for (const m of Object.keys(M.MODES)) for (const k of ['bounty', 'jackpot', 'fortune']) up[`${k}_${m}`] = Math.round(M.UPGRADES[k].max * tier);
  const now = Date.now();
  return {
    cls: 'habitant', level: 30, attrs: GD.emptyAttrs(), skills: {}, gold: 0, xp: 0,
    mini: { energy: 3, energyAt: now, up, weapons: { have: [WEAPON], cur: WEAPON } },
    pets: { list: PETS.map((s, i) => { const [kind, r] = s.split(':'); return { id: 'p' + i, kind, rarity: Number(r) || 0, level: 1, xp: 0, hp: GD.petMaxHp(kind, Number(r) || 0), at: now }; }), active: PETS.map((s, i) => 'p' + i), main: null }
  };
}

// Une expédition complète
function expedition(mode, tier, D) {
  const u = makeUser(tier);
  let now = 1e12;
  const run = D ? mini.start(u, null, {}, { now, daily: { ...D.mini, day: D.day } }) : mini.start(u, mode, {}, { now });
  const st = { deposits: 0, sends: 0, parries: 0, hurt: 0, roomTime: 0, games: 0, quality: 0, felled: 0, wrath: 0, events: 0, trades: 0, rabbits: 0, rocks: 0 };
  let s = null, roomNo = 0;
  const report = () => ({ k: [...s.killed], x: [...s.boom], ops: s.ops.splice(0), hp: Math.round(s.hero.hp), tk: Math.round(s.taken || 0), pets: s.pets.map((p) => Math.max(0, Math.round(p.hp))), zc: { ...s.zc } });
  const act = (action, extra) => mini.act(u, { action, report: report(), ...(extra || {}) }, { now: now + Math.random() * LAG * 1000, grantXp: () => 0 });
  let lastSync = 0;
  // salle simulée à partir de l'état du serveur (comme la page)
  function build() {
    const room = X.genRoom(run.mode, run.seed, run.room, run.gen);
    s = X.createSim({ room, weapon: run.weapon, tool: run.tool, hvSkip: FAST, hp: run.hp, max: run.max, dmg: run.dmg, crit: run.crit, armor: run.armor, shield: run.shield, speed: run.speed, haste: run.haste, stamina: run.stamina,
      buff: { dmg: run.buff.dmg, crit: run.buff.crit }, pets: clone(run.pets), potions: run.potions, bag: clone(run.bag), bagCap: X.bagCap(run.up || u.mini.up, run.pets),
      cart: { items: clone(run.cart.items), cap: X.cartCap(run.up || u.mini.up), here: !run.cart.back, skin: run.cart.skin },
      killed: run.cur.killed, boom: run.cur.boom, harv: run.cur.harv, picked: run.cur.picked, extra: run.cur.extra, rewardDone: run.cur.reward === 'done' });
    roomNo = run.room; lastSync = 0;
    if (room.event) st.events++;
    // marchand perdu : un échange utile s'il est abordable (le serveur fait foi)
    if (room.merchant) for (const id of room.merchant.offers) {
      if (id === 'force' || (id === 'soin' && run.hp > run.max * 0.6)) continue;
      try { act('trade', { id }); sync(); s.hero.hp = run.hp; st.trades++; } catch (e) { /* pas de quoi payer */ }
    }
  }
  // après une action : l'inventaire du serveur fait foi
  function sync() {
    s.bag.splice(0, s.bag.length, ...clone(run.bag));
    s.cart.items = clone(run.cart.items); s.cart.here = !run.cart.back;
    s.potions = run.potions; s.hero.buff = { dmg: run.buff.dmg, crit: run.buff.crit };
    if (run.cur.hpFixN && run.cur.hpFixN !== s.hpFixN) { s.hpFixN = run.cur.hpFixN; s.hero.hp = Math.min(s.hero.hp, run.cur.hpFix); st.hpFix = (st.hpFix || 0) + 1; } // comme la page
    for (const x of run.cur.extra) if (!s.drops.some((d) => d.id === x.id) && !(run.cur.picked[x.id] >= x.n)) s.drops.push({ id: x.id, r: x.res, n: x.n - (run.cur.picked[x.id] || 0), x: x.x, y: x.y });
  }
  build();
  for (let guard = 0; guard < 400000 && run.state !== 'over'; guard++) {
    if (run.state === 'reward') {
      const id = run.hp < run.max * 0.5 && run.rewards.includes('heal') ? 'heal' : PREF.find((k) => run.rewards.includes(k));
      act('reward', { id });
      s.hero.max = run.max; s.hero.hp = run.hp; sync();
      X.openExit(s);
      continue;
    }
    if (run.room !== roomNo) build();
    const h = s.hero, C = s.cart;
    // rentrer avec le seau (PV bas sans potion, ou salle visée atteinte)
    if (!s.hv && C.here && X.startMobsLeft(s) === 0 && ((h.hp < h.max * 0.3 && s.potions === 0) || run.room >= HOME_AT)) { act('home'); break; }
    // vider le sac dans le seau, renvoyer le seau presque plein
    if (!s.hv && X.nearCart(s) && s.bag.length >= s.bagCap - 1 && C.items.length < C.cap) { act('deposit', { slot: 'all' }); sync(); st.deposits++; }
    if (!s.hv && C.here && C.items.length >= C.cap - 1) { act('send'); sync(); st.sends++; }
    X.stepSim(s, DT, decide(s));
    now += DT * 1000; st.roomTime += DT;
    for (const e of s.events.splice(0)) {
      if (e.k === 'parry') st.parries++; if (e.k === 'hurt') st.hurt++; if (e.k === 'rock') st.rocks++;
      if (e.k === 'hvEnd') { st.games++; st.quality += e.q; } if (e.k === 'treeFall') st.felled++; if (e.k === 'wrath') st.wrath += e.n; if (e.k === 'rabbitCaught') st.rabbits++;
    }
    if (s.needReward) { s.needReward = false; act('sync'); }
    if (SYNC && s.t - lastSync > SYNC) { lastSync = s.t; act('sync'); sync(); }
    if (s.dead) { act('die'); break; }
    if (s.exitReached) { act('exit'); sync(); }
  }
  if (run.state !== 'over') act('die'); // garde-fou
  // anti-triche : un bot qui joue honnêtement ne doit déclencher aucune alerte
  const alerts = ((u.cheat && u.cheat.log) || []).map((l) => `${l.kind} (${l.detail})`);
  return { ...run.over, ...st, minutes: st.roomTime / 60, alerts };
}

// Mini-jeu de récolte : gestes du bot (habileté --adresse : coups parfaits, bons ou ratés)
const plan = () => { const r = Math.random(); return r < SKILL * 0.6 ? 'perfect' : r < SKILL * 0.6 + 0.35 ? 'good' : 'miss'; };
// compétence de l'arme (E), chacune à son moment (la visée est déjà sur la cible)
function useSkill(s, inp, tg, bd, mobs) {
  const h = s.hero, SK = s.sk;
  if (h.charge !== null) { if (h.charge < SK.full) inp.skillHold = true; return; } // arc bandé : on relâche une fois bien chargé
  if (h.skillCd > 0) return;
  const near = (r) => mobs.some((m) => X.hittable(m) && dist(m, h) <= r + m.r);
  switch (SK.id) {
    case 'tourbillon': case 'moulinet': case 'moisson': if (near(SK.r * 0.9)) inp.skill = true; break;
    case 'seisme': if (bd < SK.len * 0.7) inp.skill = true; break;
    case 'percee': if (bd > 40 && bd < SK.len * 0.9) inp.skill = true; break;
    case 'ombre': if (bd < SK.range * 0.9) inp.skill = true; break;
    case 'tircharge': if (bd < SK.range * 0.7) { inp.skill = true; inp.skillHold = true; } break;
    default: if (bd < Math.min(SK.range || 300, 320)) inp.skill = true; // pluie, carreau explosif, nova, blizzard, météore : sur la cible
  }
}
function harvestGestures(s) {
  const hv = s.hv, g = [];
  if (hv.mode === 'mine') {
    const P = hv.pass;
    if (P.pause > 0) return g;
    P._plan ||= plan();
    // le geste est évalué au pas suivant : le curseur aura avancé de DT
    const x = Math.min(1, (P.t + DT) / HV.mine.pass), aim = P._plan === 'perfect' ? P.c : P._plan === 'good' ? P.c + (P.perfect + P.good) / 2 : P.c - P.good - 0.05;
    if (x >= aim - 0.02) g.push('strike');
  } else if (hv.mode === 'foret') {
    for (const b of hv.beats) {
      if (b.score !== null || b._sent) continue;
      b._plan ||= plan();
      const off = b._plan === 'perfect' ? 0 : b._plan === 'good' ? (hv.pwin + hv.win) / 2 : null;
      if (off === null) { if (hv.t > b.t + hv.win) b._sent = true; continue; }
      if (hv.t + DT >= b.t + off - 0.02) { g.push(b.side); b._sent = true; } // évalué au pas suivant
    }
  } else {
    for (const b of hv.berries) {
      if (b.slot < 0 || b.picked || b.gone || b._seen) continue;
      if (hv.t - b.at < 0.28) continue; // temps de réaction
      b._seen = true;
      const good = b.kind === 'ripe' || b.kind === 'gold';
      if (good ? Math.random() < 0.5 + 0.5 * SKILL : Math.random() < (1 - SKILL) * 0.25) g.push({ k: 'pick', slot: b.slot });
    }
  }
  return g;
}

// Décision du bot pour un pas de simulation
function decide(s) {
  const h = s.hero, inp = { mx: 0, my: 0 };
  const traps = s.traps.filter((t) => t.armed);
  const go = (x, y, stop) => {
    const dx = x - h.x, dy = y - h.y, d = Math.hypot(dx, dy);
    if (d > (stop || 4)) {
      inp.mx = dx / d; inp.my = dy / d;
      // contourne les pièges de chasseur
      const nx = h.x + inp.mx * 30, ny = h.y + inp.my * 30;
      const tp = traps.find((t) => Math.hypot(t.x - nx, t.y - ny) < 28);
      if (tp) { const sx = -inp.my, sy = inp.mx, k = (tp.x - h.x) * sx + (tp.y - h.y) * sy > 0 ? -1 : 1; inp.mx = sx * k; inp.my = sy * k; }
      if (d > 160 && h.stamina > h.staminaMax * 0.3) inp.sprint = true;
    }
    return d;
  };
  // récolte en cours : on joue au mini-jeu (la forêt : l'arbre tombe sur le monstre le plus proche) ;
  // un monstre qui arrive, un tir, un éboulement ou un essaim : on lâche tout (Espace) en roulant à l'écart
  if (s.hv) {
    const threat = s.mobs.find((m) => X.hittable(m) && m.aggro && dist(m, h) < m.r + h.r + 70)
      || s.projs.find((q) => q.owner === 'mob' && Math.hypot(q.x - h.x, q.y - h.y + 16) < 90)
      || s.rocks.find((r) => Math.hypot(h.x - r.x, h.y - r.y) < r.r + h.r + 12) || s.swarms.find((w) => Math.hypot(w.x - h.x, w.y - h.y) < 90);
    if (threat) { const a = Math.atan2(h.y - threat.y, h.x - threat.x) || 0; inp.mx = Math.cos(a); inp.my = Math.sin(a); inp.roll = true; return inp; }
    const esc = escape(s); // une attaque annoncée (ou une flaque) sous ses pieds : il lâche tout
    if (esc) { inp.mx = esc.mx; inp.my = esc.my; inp.roll = true; return inp; }
    inp.hv = harvestGestures(s);
    if (s.hv.mode === 'foret') {
      const n = s.hv.node, m = s.mobs.filter((x) => !x.dead).sort((a, b) => dist(a, n) - dist(b, n))[0];
      if (m && dist(m, n) < 220) { inp.ax = m.x; inp.ay = m.y; }
    }
    return inp;
  }
  const mobs = s.mobs.filter((m) => !m.dead);
  // éboulement annoncé : on s'écarte de l'ombre
  const rock = s.rocks.find((r) => Math.hypot(h.x - r.x, h.y - r.y) < r.r + h.r + 12);
  if (rock) {
    const a = Math.atan2(h.y - rock.y, h.x - rock.x) || Math.random() * 6;
    inp.mx = Math.cos(a); inp.my = Math.sin(a);
    if (rock.t < 0.3 && h.stamina >= M.ROLL.cost) inp.roll = true;
    return inp;
  }
  // parade : on lève le bouclier juste avant le coup (avec la probabilité --parade, tirée une fois par coup préparé)
  for (const m of mobs) {
    if (m.wind > 0.3) m._p = Math.random() < PARRY;
    if (m.wind > 0 && m.wind < 0.12 && m._p && dist(m, h) < m.r + h.r + 50 && h.shield > 0 && h.broken <= 0) inp.shield = true;
  }
  for (const q of s.projs) if (q.owner === 'mob' && Math.hypot(q.x - h.x, q.y - h.y + 16) < 55 && (q._p === undefined ? (q._p = Math.random() < PARRY) : q._p)) inp.shield = true;
  if (h.hp < h.max * 0.35 && s.potions > 0) inp.potion = true;
  if (h.hp < h.max * 0.4 && h.stamina >= M.ROLL.cost && h.invT <= 0) {
    const th = mobs.find((m) => m.wind > 0 && m.wind < 0.15 && dist(m, h) < m.r + h.r + 50);
    if (th) { const a = Math.atan2(h.y - th.y, h.x - th.x); inp.mx = Math.cos(a); inp.my = Math.sin(a); inp.roll = true; return inp; }
  }
  // esquive des attaques annoncées des monstres et des gardiens (bond, explosion, bombe, cône, couloir de charge, rayon, onde de choc,
  // anneau, croix, racines, chutes) et des flaques
  const esc = escape(s);
  if (esc) { inp.mx = esc.mx; inp.my = esc.my; if (esc.roll && h.stamina >= M.ROLL.cost) inp.roll = true; return inp; }
  const exitOpen = s.exitOpen, reinf = s.room.boss < 0 && !s.room.noReinf ? X.reinfAfter(s.room.room) : Infinity, since = s.t + 25 - reinf; // since > 25 - n : renforts dans n s
  const melee = s.style === 'melee', W = s.weapon;
  const attackTo = (x, y, d, reach) => { inp.ax = x; inp.ay = y; if (d <= reach + 6) inp.attack = true; };
  // combat : le monstre le plus proche (éveillé ou à moins de 300 px) ; un soutien, ou un sbire du gardien, passe avant
  let tg = null, bd = 1e9, bp = 1e9;
  for (const m of mobs) { if (!X.hittable(m)) continue; const d = dist(m, h), pr = d - (m.beh === 'support' ? 160 : 0) - (m.minion ? 260 : 0); if ((m.aggro || d < 300) && pr < bp) { bp = pr; bd = d; tg = m; } }
  if (tg && !(exitOpen && since > 25 - 8 && !tg.boss && !tg.elite)) {
    const reach = melee ? tg.r + (W.reach || 64) - 20 : Math.min(230, (W.range || 380) * 0.6);
    // blindé de face : on le contourne (en courant) pour frapper sur le côté ou dans le dos
    const a = Math.atan2(h.y - tg.y, h.x - tg.x);
    if (tg.beh === 'guard' && !(tg.openT > 0) && angDiff(a, tg.face) < 1.25 && bd < reach + 90) {
      const side = Math.sin(a - tg.face) >= 0 ? 1 : -1, b = a + side * 1.1, r = Math.max(40, Math.min(reach - 8, bd));
      go(tg.x + Math.cos(b) * r, tg.y + Math.sin(b) * r, 2);
      if (h.stamina > 60) inp.sprint = true;
    } else go(tg.x, tg.y, reach - 12);
    attackTo(tg.x, tg.y, bd, reach);
    useSkill(s, inp, tg, bd, mobs);
    return inp;
  }
  // essaim : on file (en ramassant le miel s'il est tout près)
  const sw = s.swarms.find((w) => Math.hypot(w.x - h.x, w.y - h.y) < 170);
  if (sw) {
    const honey = s.drops.find((d) => d.t === 'miel' && dist(d, h) < 45);
    if (honey) { go(honey.x, honey.y, 2); return inp; }
    const a = Math.atan2(h.y - sw.y, h.x - sw.x); inp.mx = Math.cos(a); inp.my = Math.sin(a); inp.sprint = h.stamina > 20;
    return inp;
  }
  // ruche : quand la voie est libre, on la brise pour son miel (puis on fuit l'essaim)
  const hive = s.hives.find((hv) => !hv.broken);
  if (hive && h.hp > h.max * 0.5 && !mobs.some((m) => m.aggro) && since < 25 - 8) { const d = go(hive.x, hive.y, melee ? 40 : 150); attackTo(hive.x, hive.y, d, melee ? 60 : 260); return inp; }
  // lapin voleur chargé de baies : on le rattrape
  const rb = s.rabbits.find((r) => (r.state === 'flee' || r.state === 'steal') && r.carry > 0 && dist(r, h) < 320);
  if (rb) { const d = go(rb.x, rb.y, melee ? 30 : 160); attackTo(rb.x, rb.y, d, melee ? 50 : 300); return inp; }
  // butins et tas de ressources
  const roomInBag = s.bag.length < s.bagCap;
  const drop = s.drops.find((d) => roomInBag || (!d.t && s.bag.some((x) => x.r === d.r && x.n < X.SLOT)));
  if (drop && since < 25 - 5 && !(s.room.lanes && laneDanger(s, drop.x, drop.y))) { goSafe(s, inp, go, drop.x, drop.y, 2); return inp; }
  // sac plein : vers le seau s'il est là et qu'il a de la place
  if (!roomInBag && s.cart.here && s.cart.items.length < s.cart.cap) { go(s.cart.x, s.cart.y, 40); return inp; }
  // récolte : un clic sur le point (un nouveau clic à chaque fois), seulement si aucun monstre éveillé n'est tout près
  if (roomInBag && since < 25 - 6) {
    let n = null, nd = 1e9;
    for (const q of s.nodes) if (q.left > 0) { const d = dist(q, h); if (d < nd) { nd = d; n = q; } }
    const calm = FAST || !mobs.some((m) => m.aggro && dist(m, h) < 260);
    if (n) { go(n.x, n.y, 48); inp.ax = n.x; inp.ay = n.y; if (nd < 60 && calm) inp.attack = FAST || !s.prevAtk; return inp; }
  }
  // sortie
  if (exitOpen) {
    const e = s.room.exit;
    if (e.kind === 'hole') goSafe(s, inp, go, e.x, e.y, 0);
    else go(e.side === 'w' ? -40 : e.side === 'e' ? M.ARENA.W + 40 : e.x, e.side === 'n' ? -40 : e.side === 's' ? M.ARENA.H + 40 : e.y, 0);
    return inp;
  }
  // rien d'autre à faire (élite, gardien, ou sortie pas encore ouverte) : on va chercher le monstre le plus proche
  let far = null, fd = 1e9;
  for (const m of mobs) { const d = dist(m, h); if (X.hittable(m) && d < fd) { fd = d; far = m; } }
  if (far) { go(far.x, far.y, 30); inp.ax = far.x; inp.ay = far.y; }
  return inp;
}
// Attaques annoncées des monstres et des gardiens : zones au sol et temps restant (line : [x, y, angle, longueur, demi-largeur])
const angDiff = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
function threats(s) {
  const out = [];
  for (const m of s.mobs) {
    const c = m.cast;
    if (m.dead || !c) continue;
    if (c.kind === 'leap') out.push({ k: c, circle: [c.x, c.y, c.r], t: c.t });
    else if (c.kind === 'fuse') out.push({ k: c, circle: [m.x, m.y, c.r], t: c.t });
    else if (c.kind === 'dig' && c.phase === 2) out.push({ k: c, circle: [c.x, c.y, c.r], t: c.t });
    else if (c.kind === 'cone') out.push({ k: c, cone: [m.x, m.y, c.a, c.len, c.half], t: c.t });
    else if (c.kind === 'charge' && c.phase === 0) out.push({ k: c, t: c.t, line: m.boss // gardien : tout le couloir dessiné (derrière lui compris)
      ? [m.x - Math.cos(c.a) * c.w / 2, m.y - Math.sin(c.a) * c.w / 2, c.a, c.len + c.w, c.w / 2] : [m.x, m.y, c.a, c.len, c.w] });
    else if (c.kind === 'beam') out.push({ k: c, line: [m.x, m.y, c.a, c.len, c.w / 2], t: c.t });
    // gardiens
    else if (c.kind === 'slam') out.push({ k: c, circle: [c.x, c.y, c.r], t: c.t });
    else if (c.kind === 'ring') out.push({ k: c, ring: [c.x, c.y, c.r0, c.r1], t: c.t });
    else if (c.kind === 'gcone') out.push({ k: c, cone: [m.x, m.y, c.a, c.len, c.half], t: c.t });
    else if (c.kind === 'line') out.push({ k: c, line: [c.x, c.y, c.a, c.len, c.w / 2], t: c.t });
    else if (c.kind === 'gcross') for (let j = 0; j < 4; j++) out.push({ k: c, line: [c.x, c.y, c.a + (j * Math.PI) / 2, c.len, c.w / 2], t: c.t });
  }
  for (const b of s.blasts) if (b.dmg > 0 || (b.puddle && b.puddle.web)) out.push({ k: b, circle: [b.x, b.y, b.r], t: b.t });
  return out;
}
// direction pour sortir d'une zone (ou null si le héros n'y est pas)
function escapeDir(z, h) {
  const pad = h.r + 10;
  if (z.circle) { const [x, y, r] = z.circle; return Math.hypot(h.x - x, h.y - y) < r + pad ? Math.atan2(h.y - y, h.x - x) || Math.random() * 6 : null; }
  if (z.ring) { // anneau : vers le bord le plus proche (tout près du gardien, ou loin)
    const [x, y, r0, r1] = z.ring, d = Math.hypot(h.x - x, h.y - y), a = Math.atan2(h.y - y, h.x - x) || 0;
    if (d < r0 - pad || d > r1 + pad) return null;
    return d - r0 < r1 - d ? a + Math.PI : a;
  }
  if (z.cone) {
    const [x, y, a, len, half] = z.cone, ang = Math.atan2(h.y - y, h.x - x);
    if (Math.hypot(h.x - x, h.y - y) > len + pad || angDiff(ang, a) > half + 0.25) return null;
    const side = Math.sin(ang - a) >= 0 ? 1 : -1;
    return a + side * (Math.PI / 2 + 0.4); // sur le côté, un peu en arrière (vers son dos)
  }
  const [x, y, a, len, w] = z.line, dx = h.x - x, dy = h.y - y, al = dx * Math.cos(a) + dy * Math.sin(a), sd = -dx * Math.sin(a) + dy * Math.cos(a);
  return al > -10 && al < len + 20 && Math.abs(sd) < w + pad ? a + (sd >= 0 ? 1 : -1) * (Math.PI / 2) : null;
}
// esquive : le bot voit l'attaque avec la probabilité --esquive (tirée une fois par attaque), et sort des flaques
function escape(s) {
  const h = s.hero;
  for (const z of threats(s)) {
    if (z.k._d === undefined) z.k._d = Math.random() < DODGE;
    if (!z.k._d) continue;
    const e = escapeDir(z, h);
    if (e !== null) return { mx: Math.cos(e), my: Math.sin(e), roll: z.t < 0.3 };
  }
  for (const zz of s.hazards) if (!zz.web && Math.hypot(h.x - zz.x, h.y - zz.y) < zz.r + 4) { const a = Math.atan2(h.y - zz.y, h.x - zz.x) || 0; return { mx: Math.cos(a), my: Math.sin(a), roll: false }; }
  return null;
}
// wagonnets fous : un wagonnet arrive-t-il sur la voie au point (x, y) ?
function laneDanger(s, x, y) {
  for (const L of s.room.lanes || []) {
    if (Math.abs(x - L.x) > 40) continue;
    for (const t of [0, 0.25, 0.5]) if (X.cartsAt(L, s.t + t).some((cy) => Math.abs(cy - y) < 70)) return true;
  }
  return false;
}
// avance vers (x, y) en attendant que la voie suivante soit libre
function goSafe(s, inp, go, x, y, stop) {
  const h = s.hero;
  if (s.room.lanes) {
    const dir = Math.sign(x - h.x) || 1;
    const next = s.room.lanes.find((L) => (L.x - h.x) * dir > 0 && (L.x - h.x) * dir < 70);
    if (next && laneDanger(s, next.x, h.y)) { inp.mx = 0; inp.my = 0; return; }
  }
  go(x, y, stop);
}

console.log(`Bot : ${M.WEAPONS[WEAPON].icon} ${M.WEAPONS[WEAPON].name}, parade réussie ${Math.round(PARRY * 100)} %, ${FAST ? 'récolte rapide (sans mini-jeu)' : `adresse aux mini-jeux de récolte ${Math.round(SKILL * 100)} %`}${PETS.length ? `, familiers ${PETS.join(' + ')}` : ''}${isFinite(HOME_AT) ? `, rentre à la salle ${HOME_AT}` : ''} · ${N} expéditions par ligne`);
if (A.defi) {
  // défis du jour : une expédition par jour (le héros, l'arme et la contrainte du jour ; tier sans effet)
  const d0 = GD.dayNum(A.defi === true ? GD.parisDay() : A.defi), rs = [];
  for (let i = 0; i < N; i++) {
    const D = GD.dailyDef(GD.dayOfNum(d0 + i)), r = expedition(D.mini.mode, 0, D);
    rs.push({ ...r, D });
    console.log(`  ${D.day} ${M.MODES[D.mini.mode].icon} ${M.WEAPONS[D.mini.weapon].icon} ${M.WEAPONS[D.mini.weapon].name.padEnd(20)} ${GD.dailyMod(D.mini.mod).name.padEnd(14)} → salle ${String(r.room).padStart(2)} ${r.dead ? '💀' : '🏠'} · ${r.kills} monstres · ${r.minutes.toFixed(1)} min${r.alerts.length ? ` · ⚠️ ${r.alerts.slice(0, 2).join(' | ')}` : ''}`);
  }
  const rooms = rs.map((r) => r.room).sort((a, b) => a - b);
  console.log(`
Défis du jour : salle moy. ${(rooms.reduce((a, b) => a + b, 0) / N).toFixed(1)} (méd. ${rooms[N >> 1]}, min ${rooms[0]}, max ${rooms[N - 1]}) · morts ${Math.round((100 * rs.filter((r) => r.dead).length) / N)} % · alertes anti-triche : ${rs.filter((r) => r.alerts.length).length}`);
  for (const id of GD.DAILY.MINI_MODS.map((m) => m.id)) { const l = rs.filter((r) => r.D.mini.mod === id).map((r) => r.room); if (l.length) console.log(`  ${GD.dailyMod(id).name.padEnd(14)} : salle moy. ${(l.reduce((a, b) => a + b, 0) / l.length).toFixed(1)} (${l.length})`); }
  return;
}
for (const mode of MODES) {
  const R = GD.MINI.MODES[mode], icon = GD.RESOURCES[R.res].icon, loot = M.TROPHIES[R.loot];
  console.log(`\n${R.icon} ${R.name}`);
  for (const tier of A.palier !== undefined ? String(A.palier).split(',').map(Number) : [0, 0.25, 0.5, 0.75, 1]) {
    const rs = Array.from({ length: N }, () => expedition(mode, tier));
    const avg = (f) => rs.reduce((a, r) => a + f(r), 0) / rs.length;
    const rooms = rs.map((r) => r.room).sort((a, b) => a - b);
    const tro = (r) => Object.entries(r.banked.tro || {}).filter(([k]) => k !== R.loot).reduce((a, [, b]) => a + b, 0);
    const extra = mode === 'mine' ? `éboulements ${avg((r) => r.rocks).toFixed(0)}` : mode === 'foret' ? `arbres ${avg((r) => r.felled).toFixed(1)} · tréants ${avg((r) => r.wrath).toFixed(1)} · échanges ${avg((r) => r.trades).toFixed(1)}` : `lapins ${avg((r) => r.rabbits).toFixed(1)}`;
    const alerts = [...new Set(rs.flatMap((r) => r.alerts))];
    console.log(`  améliorations ${String(Math.round(tier * 100)).padStart(3)} % : salle moy. ${avg((r) => r.room).toFixed(1)} (méd. ${rooms[N >> 1]}, max ${rooms[N - 1]}) · morts ${Math.round((100 * rs.filter((r) => r.dead).length) / N)} %`
      + ` · rapporté ${icon} ${Math.round(avg((r) => r.banked.res[R.res] || 0))} + ${avg(tro).toFixed(1)} butins + ${loot.icon} ${avg((r) => (r.banked.tro || {})[R.loot] || 0).toFixed(2)} · perdu ${icon} ${Math.round(avg((r) => (r.lost.res || {})[R.res] || 0))}`
      + ` · ${avg((r) => r.minutes).toFixed(1)} min · récoltes ${avg((r) => r.games).toFixed(0)} (score ${(avg((r) => r.quality) / Math.max(1, avg((r) => r.games))).toFixed(2)}) · événements ${avg((r) => r.events).toFixed(1)} · ${extra}`
      + (alerts.length ? ` · ⚠️ alertes anti-triche : ${alerts.slice(0, 4).join(' | ')} (${rs.filter((r) => r.alerts.length).length} expéditions)` : ' · aucune alerte anti-triche'));
  }
}
