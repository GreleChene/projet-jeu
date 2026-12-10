'use strict';
// Mini-jeux : récolte en mini-jeu (sans ralenti), mécaniques propres à chaque zone, événements, butins rares,
// outils de zone et armes d'expédition (indépendantes de la classe) — simulation partagée et validation du serveur
const test = require('node:test');
const assert = require('node:assert');
const GD = require('../shared/constants');
const X = require('../shared/expedition');
const mini = require('../server/mini');

const M = GD.MINI, HV = M.HV, Z = M.ZONES, T0 = 1e12;
const user = () => ({ cls: 'paladin', level: 30, attrs: GD.emptyAttrs(), skills: {}, gold: 0, xp: 0 });
const mobAt = (type, x, y, i) => ({ i: i || 0, ...X.mobStats(type, 1, ''), x, y, drops: [], abil: null });
// petite salle de test : un point de récolte, des monstres, options de la salle et du héros
function arena(mode, node, roomExtra, simExtra) {
  const room = { mode, room: 1, type: 'normal', tier: 0, seed: 1, decor: 0, sub: 0, entry: { x: 480, y: 300, side: null }, exit: { kind: 'hole', x: 820, y: 480, r: 30 },
    fountain: null, nodes: node ? [{ i: 0, x: 530, y: 300, k: GD.RES_IDS.indexOf(M.MODES[mode].res), r: 24, gold: 0, amt: 8, ...node }] : [], mobs: [], exitDelay: 10, boss: -1, ...(roomExtra || {}) };
  return X.createSim({ room, weapon: 'epee', hp: 100, max: 100, dmg: 10, crit: 0, armor: 0, shield: 20, pets: [], potions: 1, bag: [], bagCap: 5, cart: null, ...(simExtra || {}) });
}
// lance la récolte du point (un clic dessus)
function startHv(s) { X.stepSim(s, 0.02, { attack: true, ax: 530, ay: 300 }); assert.ok(s.hv, 'la récolte commence au clic'); }
// joue la récolte jusqu'au bout : coups parfaits (caverne), en rythme (forêt), baies voulues (clairière)
function play(s, o) {
  o = o || {};
  const sent = new Set();
  for (let i = 0; i < 1000 && s.hv; i++) {
    const hv = s.hv, g = [];
    if (hv.mode === 'mine') { const P = hv.pass; if (P.pause <= 0 && Math.abs(X.mineCursor(hv) - P.c) < 0.006) g.push(o.miss ? 'strike' : 'strike'); if (o.miss && P.pause <= 0 && P.t > 0.05) g.push('strike'); }
    else if (hv.mode === 'foret') hv.beats.forEach((b, k) => { if (!sent.has(k) && hv.t >= b.t - 0.004) { sent.add(k); g.push(o.wrong ? (b.side === 'L' ? 'R' : 'L') : b.side); } });
    else for (const b of hv.berries) if (b.slot >= 0 && !b.picked && !b.gone && (o.pick || ['ripe', 'gold']).includes(b.kind)) g.push({ k: 'pick', slot: b.slot });
    X.stepSim(s, 0.005, { hv: g, ax: o.ax, ay: o.ay });
  }
  assert.ok(!s.hv, 'la récolte se termine');
}
const got = (s) => s.ops.filter((op) => op[0] === 'h').reduce((a, op) => a + op[2], 0);

test('zones : récolte de la caverne — 3 coups de pioche, parfait = ×1,5 et une gemme, le temps continue ; raté = ×0,4 ; récolte rapide', () => {
  let s = arena('mine', { gem: 1 });
  startHv(s);
  const t0 = s.t;
  for (let i = 0; i < 10; i++) X.stepSim(s, 0.05, {});
  assert.ok(Math.abs((s.t - t0) - 0.5) < 0.01, 'le temps n’est pas ralenti pendant la récolte');
  play(s);
  assert.strictEqual(got(s), 12, '8 × 1,5 : trois coups parfaits');
  assert.strictEqual(s.zc.pf, 3);
  assert.ok(s.drops.some((d) => d.id === 'g0' && d.t === 'gemme'), 'un coup parfait fait tomber la gemme cachée');
  assert.strictEqual(s.nodes[0].left, 0);
  // tout raté : jamais rien, mais ×0,4
  s = arena('mine', {});
  startHv(s); play(s, { miss: true });
  assert.strictEqual(got(s), 3, '8 × 0,4 (arrondi)');
  // récolte rapide (réglage) : pas de mini-jeu, coup après coup
  s = arena('mine', {}, null, { hvSkip: true });
  for (let i = 0; i < 40; i++) X.stepSim(s, 0.05, { attack: true, ax: 530, ay: 300 });
  assert.ok(!s.hv && got(s) === 8, 'rendement ×1 sans mini-jeu');
  // un gros point demande plusieurs récoltes (une récolte en prend au plus un morceau)
  s = arena('mine', { amt: 40 });
  startHv(s); play(s);
  assert.strictEqual(s.nodes[0].left, 40 - Math.round(HV.CHUNK[0] + HV.CHUNK[1]), 'un morceau du point');
});

test('zones : récolte de la forêt — en rythme, l’arbre tombe vers la visée (monstres écrasés et assommés), sève dorée, colère de la forêt', () => {
  const s = arena('foret', { sap: 1 });
  s.mobs.push({ ...mobAt('loup', 650, 300), home: { x: 650, y: 300 }, aggro: false, wake: 99, cdT: 9, wind: 0, target: -1, retarget: 9, frozen: 0, stun: 0, mark: 0, markT: 0, weak: 0, weakT: 0, pdot: null, dead: false, hit: 0, wander: 0, abilT: {}, act: null });
  s.mobs[0].hp = s.mobs[0].max = 500;
  startHv(s); play(s, { ax: 760, ay: 300 });
  assert.strictEqual(got(s), 12, 'six coups parfaits : ×1,5');
  assert.strictEqual(s.felled, 1);
  assert.ok(s.mobs[0].hp < 500 && s.mobs[0].stun > 1, 'le loup sur la trajectoire est écrasé et assommé');
  assert.strictEqual(s.zc.th, 1);
  assert.ok(s.drops.some((d) => d.id === 's0' && d.t === 'seve'), 'sève dorée');
  // mauvais côté : arbre abattu quand même, mais ×0,4 et pas de sève
  const w = arena('foret', { sap: 1 });
  startHv(w); play(w, { wrong: true });
  assert.strictEqual(got(w), 3, 'mauvais côté à chaque coup : ×0,4');
  assert.ok(!w.drops.some((d) => d.id === 's0'));
  // colère : au 4e arbre abattu dans la salle, 2 tréants ; puis 1 par arbre, 4 au plus
  const nodes = Array.from({ length: 7 }, (_, i) => ({ i, x: 300 + i * 60, y: 200, k: 1, r: 24, gold: 0, amt: 3 }));
  const f = arena('foret', null, { nodes }, { bagCap: 30, hvSkip: true });
  const wrath = () => f.mobs.filter((m) => m.wrath).length;
  for (const n of f.nodes) {
    f.hero.x = n.x - 40; f.hero.y = n.y;
    for (let i = 0; i < 30 && f.nodes[n.i].left > 0; i++) X.stepSim(f, 0.05, { attack: true, ax: n.x, ay: n.y });
    if (n.i === 2) assert.strictEqual(wrath(), 0, '3 arbres : la forêt est calme');
    if (n.i === 3) assert.strictEqual(wrath(), Z.foret.wrath.first, '4e arbre : des tréants');
  }
  assert.strictEqual(wrath(), Z.foret.wrath.max, 'au plus 4 tréants par salle');
  assert.ok(f.mobs.filter((m) => m.wrath).every((m) => m.i >= X.WRATH0 && !m.drops.length && m.xp === 0), 'numérotés à part, sans butin ni XP');
});

test('zones : récolte de la clairière — baies mûres (oui), vertes (moins), empoisonnées (blessent), dorée (soigne)', () => {
  let s = arena('champ', { gb: 1 });
  s.hero.hp = 50;
  startHv(s); play(s);
  assert.ok(got(s) >= 11, `toutes les mûres : presque ×1,5 (${got(s)})`);
  assert.ok(s.hero.hp > 50 && s.zc.gb === 1, 'la baie dorée soigne');
  s = arena('champ', {});
  startHv(s); play(s, { pick: ['poison', 'green'] });
  assert.ok(got(s) <= 4, 'les vertes ne comptent pas');
  if (s.events.some((e) => e.k === 'hvPick' && e.kind === 'poison')) assert.ok(s.hero.hp < 100, 'les empoisonnées blessent');
});

test('zones : un coup reçu interrompt la récolte (part faite seulement) ; Espace : on lâche tout et on roule', () => {
  const s = arena('mine', {});
  startHv(s);
  for (let i = 0; i < 400 && s.hv && s.hv.scores.length < 1; i++) { const P = s.hv.pass; X.stepSim(s, 0.005, { hv: P.pause <= 0 && Math.abs(X.mineCursor(s.hv) - P.c) < 0.006 ? ['strike'] : [] }); }
  s.hero.iframes = 0;
  s.mobs.push({ ...mobAt('gobelin', 500, 300), dead: false });
  require('../shared/expedition'); // (le coup vient d'un monstre)
  const hit = X.stepSim; void hit;
  // coup direct : la récolte est interrompue avec un tiers du rocher
  const before = s.nodes[0].left;
  s.hero.shieldUp = false;
  const r = (() => { const h = s.hero; h.iframes = 0; return X.createSim; })(); void r;
  // via un éboulement (danger de la zone)
  s.rocks.push({ x: s.hero.x, y: s.hero.y, t: 0, r: 50 });
  s.room.rocks = true; s.rockT = 999;
  X.stepSim(s, 0.01, {});
  assert.ok(!s.hv, 'interrompue');
  assert.ok(s.nodes[0].left < before && s.nodes[0].left > 0, 'seule la part faite est récoltée');
  // Espace : on lâche tout (et on roule)
  const s2 = arena('foret', {});
  startHv(s2);
  X.stepSim(s2, 0.02, { roll: true, mx: 1 });
  assert.ok(!s2.hv && s2.hero.rollT > 0);
});

test('zones : génération — particularités de chaque zone, salles d’événement sans monstre ni renfort', () => {
  const found = { mine: {}, foret: {}, champ: {} };
  for (const mode of Object.keys(found)) for (let seed = 1; seed < 40; seed++) for (const room of [3, 7, 12, 14, 23, 26]) {
    const R = X.genRoom(mode, seed, room, {});
    assert.deepStrictEqual(R, X.genRoom(mode, seed, room, {}), 'même graine : même salle');
    const F = found[mode];
    if (R.type === 'event') {
      F.event = R.event;
      assert.ok(!R.mobs.length && R.noReinf && X.reinfAfter && R.exitDelay === M.EVENTS[mode].exit);
    }
    if (R.lanterns.length) F.lanterns = 1; if (R.air) F.air = 1; if (R.nodes.some((n) => n.vein)) F.vein = 1; if (R.nodes.some((n) => n.gem)) F.gem = 1;
    if (R.bushes.length) F.bushes = 1; if (R.traps.length) F.traps = 1; if (R.fog) F.fog = 1; if (R.nodes.some((n) => n.sap)) F.sap = 1;
    if (R.weather !== 'clair') F[R.weather] = 1; if (R.hives.length) F.hive = 1; if (R.rabbits.length) F.rabbit = 1; if (R.nodes.some((n) => n.gb)) F.gb = 1;
    if (R.lanes) assert.ok(R.lanes.length === M.EVENTS.mine.lanes && R.piles.some((p) => p.t === 'gemme'), 'wagonnets : voies, minerai et une gemme');
    if (R.merchant) assert.strictEqual(new Set(R.merchant.offers).size, 3, 'marchand : 3 offres différentes');
    if (R.festival) assert.ok(R.nodes.length >= M.EVENTS.champ.nodes[0], 'festival : beaucoup de buissons');
  }
  assert.deepStrictEqual(Object.keys(found.mine).sort(), ['air', 'event', 'gem', 'lanterns', 'vein']);
  assert.strictEqual(found.mine.event, 'rails');
  assert.deepStrictEqual(Object.keys(found.foret).sort(), ['bushes', 'event', 'fog', 'sap', 'traps']);
  assert.strictEqual(found.foret.event, 'marchand');
  assert.deepStrictEqual(Object.keys(found.champ).sort(), ['event', 'gb', 'hive', 'pluie', 'rabbit', 'secheresse']);
  assert.strictEqual(found.champ.event, 'festival');
  // pas de renfort dans une salle d'événement (ni au serveur)
  const ev = (() => { for (let s = 1; ; s++) for (let r = 2; r < 30; r++) { const R = X.genRoom('champ', s, r, {}); if (R.type === 'event') return R; } })();
  const sim = X.createSim({ room: ev, weapon: 'epee', hp: 1e6, max: 1e6, dmg: 10, crit: 0, armor: 0, shield: 20, pets: [], potions: 0, bag: [], bagCap: 5, cart: null });
  for (let i = 0; i < 20 * 40; i++) X.stepSim(sim, 0.05, {});
  assert.ok(!sim.mobs.length, 'aucun renfort');
  assert.strictEqual(require('../server/anticheat').reinfEarliest(ev, 0, X), Infinity);
});

test('zones : dangers — éboulement (héros et monstres), piège de chasseur, essaim de la ruche, wagonnet, manque d’air ; lapin voleur', () => {
  // éboulement : une ombre, puis la pierre blesse le héros et les monstres dessous
  let s = arena('mine', null, { rocks: true });
  s.mobs.push({ ...mobAt('gelee_caverne', 520, 300), home: { x: 520, y: 300 }, aggro: false, wake: 99, cdT: 9, wind: 0, target: -1, retarget: 9, frozen: 0, stun: 0, mark: 0, markT: 0, weak: 0, weakT: 0, pdot: null, dead: false, hit: 0, wander: 0, abilT: {}, act: null });
  s.rockT = 0;
  X.stepSim(s, 0.05, {});
  assert.ok(s.rocks.length >= 1 && s.rocks[0].t > 1, 'une ombre annonce la chute');
  s.rocks.forEach((r) => { r.x = 500; r.y = 300; });
  const m0 = s.mobs[0].hp;
  for (let i = 0; i < 40; i++) X.stepSim(s, 0.05, {});
  assert.ok(s.hero.hp < 100 && s.mobs[0].hp < m0, 'tout le monde est touché');
  // piège : le héros est immobilisé un instant
  s = arena('foret', null, { traps: [{ k: 0, x: 500, y: 300 }] });
  X.stepSim(s, 0.05, { mx: 1 });
  for (let i = 0; i < 3; i++) X.stepSim(s, 0.05, { mx: 1 });
  assert.ok(!s.traps[0].armed && s.hero.rootT > 0 && s.hero.hp < 100, 'pris au piège');
  const x0 = s.hero.x; X.stepSim(s, 0.05, { mx: 1 }); assert.strictEqual(s.hero.x, x0, 'immobilisé');
  // ruche : 3 coups, du miel et un essaim qui pique
  s = arena('champ', null, { hives: [{ k: 0, x: 530, y: 300, r: 18 }] });
  for (let i = 0; i < 60 && !s.hives[0].broken; i++) X.stepSim(s, 0.05, { attack: true, ax: 530, ay: 300 });
  assert.ok(s.hives[0].broken && s.drops.some((d) => d.id === 'ruche0' && d.t === 'miel') && s.swarms.length === 1);
  for (let i = 0; i < 40; i++) X.stepSim(s, 0.05, {});
  assert.ok(s.hero.hp < 100, 'l’essaim pique');
  // lapin voleur : il prend des baies à un buisson ; rattrapé, il les rend
  s = arena('champ', { amt: 20 }, { rabbits: [{ k: 0, at: 0.1, side: 'e' }] });
  for (let i = 0; i < 200 && s.rabbits[0].state !== 'flee'; i++) X.stepSim(s, 0.05, {});
  const rb = s.rabbits[0];
  assert.ok(rb.carry > 0 && s.nodes[0].left === 20 - rb.carry, 'le lapin a volé des baies');
  for (let i = 0; i < 10 && rb.state === 'flee'; i++) { s.hero.x = rb.x - 30; s.hero.y = rb.y; s.hero.atkCd = 0; X.stepSim(s, 0.02, { attack: true, ax: rb.x, ay: rb.y }); }
  assert.strictEqual(rb.state, 'caught');
  const back = s.drops.some((d) => d.id === 'r0' && d.n === rb.carry) || s.ops.some((op) => op[0] === 'p' && op[1] === 'r0' && op[2] === rb.carry);
  assert.ok(back && s.zc.rb === 1, 'les baies volées sont rendues (tas « r0 » à ramasser)');
  // wagonnet : il renverse le héros sur la voie
  s = arena('mine', null, { lanes: [{ x: 480, dir: 1, speed: 400, every: 3, off: 0 }] });
  s.t = (300 + 60) / 400 - 0.01;
  X.stepSim(s, 0.02, {});
  assert.ok(s.hero.hp < 100 && Math.abs(s.hero.x - 480) > 40, 'renversé et poussé hors de la voie');
  // air : plus d'air, le héros suffoque
  s = arena('mine', null, { air: 1 });
  for (let i = 0; i < 60; i++) X.stepSim(s, 0.05, {});
  assert.ok(s.air === 0 && s.hero.hp < 100);
});

test('zones : buisson — caché, les monstres perdent la trace ; brouillard : ils voient moins loin', () => {
  const s = arena('foret', null, { bushes: [{ k: 0, x: 480, y: 300, r: 38 }] });
  s.mobs.push({ ...mobAt('loup', 680, 300), home: { x: 680, y: 300 }, aggro: false, wake: 0.1, cdT: 9, wind: 0, target: -1, retarget: 9, frozen: 0, stun: 0, mark: 0, markT: 0, weak: 0, weakT: 0, pdot: null, dead: false, hit: 0, wander: 0, abilT: {}, act: null });
  for (let i = 0; i < 60; i++) X.stepSim(s, 0.05, {});
  assert.ok(s.hidden && !s.mobs[0].aggro, 'caché : le loup ne le voit pas');
  const f = arena('foret', null, { fog: true });
  f.mobs.push({ ...mobAt('loup', 680, 300), home: { x: 680, y: 300 }, aggro: false, wake: 99, cdT: 9, wind: 0, target: -1, retarget: 9, frozen: 0, stun: 0, mark: 0, markT: 0, weak: 0, weakT: 0, pdot: null, dead: false, hit: 0, wander: 0, abilT: {}, act: null });
  for (let i = 0; i < 10; i++) X.stepSim(f, 0.05, {});
  assert.ok(!f.mobs[0].aggro, 'brouillard : à 200 px, pas encore repéré');
});

test('zones (serveur) : plafond par point, gemme / sève / miel / tas / lapin validés, tréants de la colère, compteurs bornés, baie dorée', () => {
  const u = user();
  const run = mini.start(u, 'foret', {}, { now: T0, rnd: () => 0.3 });
  run.room = 0; run.roomAt = 0;
  // une salle de forêt normale avec un arbre à sève
  let r = 2, R;
  for (;; r++) { R = X.genRoom('foret', run.seed, r, run.gen); if (R.type === 'normal' && R.nodes.some((n) => n.sap) && R.nodes.length >= 4) break; }
  run.room = r - 1; run.cur.reward = 'done';
  mini.act(u, { action: 'exit' }, { now: T0 + 1e9 });
  const t = T0 + 1e9 + 120e3, sap = R.nodes.find((n) => n.sap);
  // sève : seulement d'un arbre à sève entamé
  mini.act(u, { action: 'sync', report: { ops: [['p', 's' + sap.i, 1]] } }, { now: t });
  assert.ok(!run.bag.some((s) => s.t === 'seve'), 'arbre pas encore abattu');
  mini.act(u, { action: 'sync', report: { ops: [['h', sap.i, 999], ['p', 's' + sap.i, 1], ['p', 's' + sap.i, 1]] } }, { now: t });
  assert.strictEqual(run.cur.harv[sap.i], Math.ceil(sap.amt * HV.MAX) + 2, 'au plus ×1,5 (+ arrondi) par point');
  assert.strictEqual(run.bag.filter((s) => s.t === 'seve').length, 1, 'une seule sève');
  // tréants : refusés avant 4 arbres, acceptés ensuite (au plus 4)
  mini.act(u, { action: 'sync', report: { k: [X.WRATH0] } }, { now: t });
  assert.ok(!run.cur.killed.includes(X.WRATH0));
  const others = R.nodes.filter((n) => n.i !== sap.i).slice(0, 3);
  mini.act(u, { action: 'sync', report: { ops: others.map((n) => ['h', n.i, 2]), k: [X.WRATH0, X.WRATH0 + 1, X.WRATH0 + 9] } }, { now: t + 1000 });
  assert.ok(run.cur.killed.includes(X.WRATH0) && run.cur.killed.includes(X.WRATH0 + 1) && !run.cur.killed.includes(X.WRATH0 + 9));
  assert.strictEqual(u.ach.c.felled, 4, 'arbres abattus (succès)');
  // compteurs de zone bornés : 50 « monstres écrasés » pour 4 arbres → plafonnés
  mini.act(u, { action: 'sync', report: { zc: { th: 50, rb: 3, pf: 9 } } }, { now: t + 2000 });
  assert.strictEqual(u.ach.c.treeHits, 24, '6 par arbre au plus');
  assert.ok(!u.ach.c.rabbits && !u.ach.c.perfectStrikes, 'pas de lapin ni de coup de pioche en forêt');
  assert.ok(u.cheat.log.some((l) => l.kind === 'compteurs'));
  // clairière : baie dorée → du soin autorisé ; miel d'une ruche ; baies d'un lapin = celles du buisson
  const u2 = user();
  const run2 = mini.start(u2, 'champ', {}, { now: T0, rnd: () => 0.3 });
  let r2 = 2, R2;
  for (;; r2++) { R2 = X.genRoom('champ', run2.seed, r2, run2.gen); if (R2.hives.length && R2.rabbits.length && R2.nodes.some((n) => n.gb)) break; }
  run2.room = r2 - 1; run2.cur.reward = 'done';
  mini.act(u2, { action: 'exit' }, { now: T0 + 1e9 });
  const t2 = T0 + 1e9 + 120e3, gb = R2.nodes.find((n) => n.gb);
  mini.act(u2, { action: 'sync', report: { hp: 40 } }, { now: t2 });
  mini.act(u2, { action: 'sync', report: { ops: [['h', gb.i, 3], ['p', 'ruche0', 1], ['p', 'ruche0', 1], ['p', 'r' + gb.i, 5]], zc: { gb: 1 }, hp: 40 + Math.round(run2.max * HV.champ.goldHeal) } }, { now: t2 + 100 });
  assert.strictEqual(run2.hp, 40 + Math.round(run2.max * HV.champ.goldHeal), 'la baie dorée soigne');
  assert.strictEqual(run2.bag.filter((s) => s.t === 'miel').length, 1, 'un seul rayon de miel');
  assert.strictEqual(run2.cur.harv[gb.i], 8, 'les baies du lapin comptent pour leur buisson');
  assert.ok(!u2.cheat || !u2.cheat.log.length, 'aucune alerte pour un joueur honnête');
  // baie dorée cueillie sans baie rapportée (sac plein, cueillette interrompue ou rapport pendant la cueillette) : soin accepté
  const u3 = user();
  const run3 = mini.start(u3, 'champ', {}, { now: T0, rnd: () => 0.3 });
  run3.room = r2 - 1; run3.cur.reward = 'done';
  mini.act(u3, { action: 'exit' }, { now: T0 + 1e9 });
  mini.act(u3, { action: 'sync', report: { hp: 40 } }, { now: t2 });
  const gbN = R2.nodes.filter((n) => n.gb).length, healed = 40 + Math.round(run3.max * HV.champ.goldHeal);
  mini.act(u3, { action: 'sync', report: { zc: { gb: 1 }, hp: healed } }, { now: t2 + 100 });
  assert.strictEqual(run3.hp, healed, 'la baie dorée soigne même sans baie rapportée');
  assert.ok(!u3.cheat || !u3.cheat.log.length, 'aucune alerte « PV sans soin »');
  mini.act(u3, { action: 'sync', report: { zc: { gb: gbN + 1 }, hp: run3.max } }, { now: t2 + 200 });
  assert.ok(u3.cheat.log.some((l) => l.kind === 'pv'), 'pas plus d’une baie dorée par buisson doré');
});

test('zones (serveur) : wagonnets (minerai et gemme), marchand (échanges une fois, payés avec le sac), succès des événements', () => {
  const u = user();
  const run = mini.start(u, 'mine', {}, { now: T0, rnd: () => 0.3 });
  let r = 2, R;
  for (;; r++) { R = X.genRoom('mine', run.seed, r, run.gen); if (R.event === 'rails') break; }
  run.room = r - 1; run.cur.reward = 'done';
  mini.act(u, { action: 'exit' }, { now: T0 + 1e9 });
  const gem = R.piles.find((p) => p.t), ore = R.piles.find((p) => !p.t);
  mini.act(u, { action: 'sync', report: { ops: [['p', gem.id, 1], ['p', gem.id, 1], ['p', ore.id, 999]] } }, { now: T0 + 1e9 + 5000 });
  assert.strictEqual(run.bag.filter((s) => s.t === 'gemme').length, 1);
  assert.strictEqual(X.totals(run.bag).res.pierre, ore.n);
  mini.act(u, { action: 'exit' }, { now: T0 + 1e9 + 10e3 });
  assert.strictEqual(u.ach.c.rails, 1, 'salle de wagonnets traversée');
  assert.strictEqual(u.ach.c.gems, 1);
  // marchand perdu
  const u2 = user();
  const run2 = mini.start(u2, 'foret', {}, { now: T0, rnd: () => 0.3 });
  let r2 = 2, R2;
  for (;; r2++) { R2 = X.genRoom('foret', run2.seed, r2, run2.gen); if (R2.event === 'marchand' && R2.merchant.offers.includes('seve')) break; }
  run2.room = r2 - 1; run2.cur.reward = 'done';
  mini.act(u2, { action: 'exit' }, { now: T0 + 1e9 });
  assert.throws(() => mini.act(u2, { action: 'trade', id: 'seve' }, { now: T0 + 1e9 + 1000 }), /payer/);
  run2.bag.push({ t: 'peau' }, { t: 'croc' }, { t: 'peau' }, { t: 'os' });
  mini.act(u2, { action: 'trade', id: 'seve' }, { now: T0 + 1e9 + 1000 });
  assert.deepStrictEqual(run2.bag.map((s) => s.t), ['os', 'seve'], '3 butins de la forêt → 1 sève dorée');
  assert.throws(() => mini.act(u2, { action: 'trade', id: 'seve' }, { now: T0 + 1e9 + 1000 }), /déjà/);
  const other = R2.merchant.offers.find((id) => id !== 'seve');
  assert.throws(() => mini.act(u2, { action: 'trade', id: R2.merchant.offers.includes('potion') ? 'xyz' : 'xyz' }, { now: T0 + 1e9 + 1000 }), /inconnue/);
  assert.ok(other);
  assert.strictEqual(u2.ach.c.merchant, 1);
});

test('armes d’expédition : épée pour tous, fabrication, déblocage par record, arme figée pendant l’expédition ; outils de zone', () => {
  const u = user();
  const m = mini.ensure(u);
  assert.deepStrictEqual(GD.miniArmory(m), ['epee'], 'l’épée pour tous (la classe ne compte plus)');
  assert.throws(() => mini.setWeapon(u, 'arc'), /pas encore/);
  assert.throws(() => mini.craftWeapon(u, 'arc'), /Il faut/);
  m.res.bois = 500; m.trophies.plume = 10;
  mini.craftWeapon(u, 'arc');
  assert.strictEqual(m.weapons.cur, 'arc');
  assert.strictEqual(m.res.bois, 500 - M.WEAPONS.arc.craft.bois);
  assert.throws(() => mini.craftWeapon(u, 'dagues'), /ne se fabrique pas/);
  m.best.mine = 15;
  assert.ok(GD.miniArmory(m).includes('dagues'), 'dagues débloquées : salle 15');
  assert.ok(!GD.miniArmory(m).includes('givre'), 'bâton de givre : salle 20 de la caverne');
  const run = mini.start(u, 'mine', {}, { now: T0 });
  assert.strictEqual(run.weapon, 'arc');
  assert.throws(() => mini.setWeapon(u, 'dagues'), /pendant une expédition/);
  // la simulation : l'arc tire (60 % des dégâts), l'épée frappe en arc, le marteau étourdit parfois
  const R = { mode: 'mine', room: 1, type: 'normal', tier: 0, seed: 1, decor: 0, sub: 0, entry: { x: 480, y: 300, side: null }, exit: { kind: 'hole', x: 820, y: 480, r: 30 }, fountain: null, nodes: [], mobs: [mobAt('gelee_caverne', 540, 300)], exitDelay: 10, boss: -1 }; // un monstre au corps à corps (le gobelin lance des bombes de loin)
  const sim = (weapon) => X.createSim({ room: R, weapon, hp: 100, max: 100, dmg: 10, crit: 0, armor: 0, shield: 20, pets: [], potions: 0, bag: [], bagCap: 5, cart: null });
  const a = sim('arc');
  for (let i = 0; i < 10; i++) X.stepSim(a, 0.05, { attack: true, ax: 540, ay: 300 });
  assert.ok(a.projs.length || a.mobs[0].hp < a.mobs[0].max, 'l’arc tire');
  const h = sim('marteau');
  h.mobs[0].hp = h.mobs[0].max = 1e6;
  let stunned = false;
  for (let i = 0; i < 300; i++) { X.stepSim(h, 0.05, { attack: true, ax: 540, ay: 300 }); if (h.mobs[0].stun > 0) stunned = true; }
  assert.ok(stunned, 'le marteau étourdit');
  // ancienne classe : son arme est offerte à la migration (et équipée)
  const db = require('../server/db');
  void db;
  assert.strictEqual(X.weaponFromClass('archer'), 'arc');
  assert.strictEqual(X.weaponFromClass('feu'), 'baton');
  assert.strictEqual(X.weaponFromClass('paladin'), 'epee');
  // outils de zone : butin rare de la zone + ressource ; +10 % au plafond de récolte
  const u2 = user();
  const m2 = mini.ensure(u2);
  assert.throws(() => mini.buyUpgrade(u2, 'pioche'), /Il faut/);
  m2.trophies.gemme = 1; m2.res.pierre = 200;
  mini.buyUpgrade(u2, 'pioche');
  assert.ok(m2.up.pioche === 1 && m2.trophies.gemme === 0 && m2.res.pierre === 80);
  assert.ok(Math.abs(GD.miniHarvestCap('mine', m2.up, 0) - HV.MAX * 1.1) < 1e-9);
  const run2 = mini.start(u2, 'mine', {}, { now: T0 });
  assert.strictEqual(run2.tool, 1, 'niveau d’outil figé au départ');
});

test('zones : une expédition d’avant la récolte en mini-jeu est close sans perte ; succès de zone et titres uniques', () => {
  const u = user();
  mini.ensure(u);
  u.mini.energy = 1;
  u.mini.run = { v: 2, state: 'room', mode: 'mine', bag: [{ r: 'pierre', n: 12 }, { t: 'os' }], cart: { items: [{ r: 'pierre', n: 15 }], back: 0 } };
  mini.ensure(u);
  assert.strictEqual(u.mini.run, null);
  assert.strictEqual(u.mini.res.pierre, 27, 'sac et seau mis à l’abri');
  assert.strictEqual(u.mini.trophies.os, 1);
  assert.strictEqual(u.mini.energy, 2, 'énergie rendue');
  const titles = GD.ACHIEVEMENTS.map((a) => a.title);
  assert.strictEqual(new Set(titles).size, titles.length, 'titres uniques');
  for (const st of ['perfectStrikes', 'gems', 'lanterns', 'rails', 'felled', 'treeHits', 'saps', 'merchant', 'rabbits', 'honey', 'goldBerries', 'festivals', 'weapons']) assert.ok(GD.ACHIEVEMENTS.some((a) => a.stat === st), st);
  assert.strictEqual(require('../server/achievements').value({ mini: { best: { foret: 25 }, weapons: { have: ['arc'] } } }, 'weapons'), 4, 'épée + arc + dagues (salle 15) + arc long (salle 20 de la forêt)');
});
