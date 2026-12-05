'use strict';
// Revenir chaque jour : quêtes du jour / de la semaine, défis du jour à graine partagée (expédition, Bastion avec contraintes)
const test = require('node:test');
const assert = require('node:assert');
const GD = require('../shared/constants');
const BS = require('../shared/bastion');
const ach = require('../server/achievements');
const quests = require('../server/quests');
const daily = require('../server/daily');
const mini = require('../server/mini');
const bastion = require('../server/bastion');

// 3 décembre 2026, 15 h à Paris (jeudi) ; jours suivants
const T0 = Date.UTC(2026, 11, 3, 14, 0, 0), DAY = 864e5;

function setup() {
  const users = {};
  const db = { data: {}, markDirty() {}, userById: (id) => users[id] || null };
  const notes = [];
  daily.init(db, (id, t) => notes.push([id, t]));
  const mk = (id, extra = {}) => (users[id] = { id, pseudo: id, gold: 1000, glacons: 0, level: 10, stats: { kills: 0, runs: 0 }, mini: {}, ...extra });
  return { users, db, notes, mk };
}

test('heure de Paris : jour, semaine (lundi), défi du jour identique pour tous et différent chaque jour', () => {
  assert.strictEqual(GD.parisDay(T0), '2026-12-03');
  assert.strictEqual(GD.parisDay(Date.UTC(2026, 11, 3, 23, 30)), '2026-12-04', 'minuit à Paris = 23 h UTC en hiver');
  assert.strictEqual(GD.parisWeek(T0), '2026-11-30');
  assert.strictEqual(GD.parisWeek(Date.UTC(2026, 11, 6, 22, 59)), '2026-11-30', 'dimanche soir');
  assert.strictEqual(GD.parisWeek(Date.UTC(2026, 11, 6, 23, 1)), '2026-12-07', 'lundi 0 h 01');
  assert.strictEqual(GD.msToParisMidnight(T0), 9 * 3600e3);
  const a = GD.dailyDef('2026-12-03'), b = GD.dailyDef('2026-12-03'), c = GD.dailyDef('2026-12-04');
  assert.deepStrictEqual(a, b);
  assert.notStrictEqual(a.mini.mode, c.mini.mode, 'la zone de l’expédition change chaque jour');
  assert.notStrictEqual(a.bastion.zone, c.bastion.zone, 'la zone du Bastion aussi');
  assert.ok(GD.MINI.WEAPONS[a.mini.weapon] && GD.dailyMod(a.mini.mod).id === a.mini.mod && GD.dailyRule(a.bastion.rule).id === a.bastion.rule);
  // les bâtiments interdits existent
  for (const R of GD.DAILY.BASTION_RULES) for (const t of R.ban || []) assert.ok(GD.BASTION.BUILDINGS[t], t);
  // chaque quête a un compteur de succès connu et un texte
  for (const q of [...GD.QUESTS.DAY, ...GD.QUESTS.WEEK]) assert.ok(q.label(q.n).length > 5 && q.n > 0, q.id);
  for (const cat of Object.keys(GD.QUESTS.CATS)) assert.ok(GD.QUESTS.DAY.filter((q) => q.cat === cat).length >= 3, cat);
});

test('quêtes du jour : une par catégorie, progression, récompense, bonus des 3, changement une fois par jour', () => {
  const { mk } = setup();
  const u = mk('q1');
  const S = quests.ensure(u, T0);
  assert.deepStrictEqual(S.list.map((q) => GD.questDef(q.id).cat), Object.keys(GD.QUESTS.CATS));
  assert.deepStrictEqual(quests.ensure(mk('q1b'), T0).list.length, 3);
  // même joueur, même jour : mêmes quêtes
  assert.deepStrictEqual(quests.ensure(u, T0 + 3600e3).list.map((q) => q.id), S.list.map((q) => q.id));
  assert.throws(() => quests.claim(u, 0, T0), /pas encore finie/);
  // changer une quête : une fois par jour, même catégorie
  const cat0 = GD.questDef(S.list[0].id).cat, old = S.list[0].id;
  const nq = quests.reroll(u, 0, T0);
  assert.strictEqual(GD.questDef(nq.id).cat, cat0);
  assert.notStrictEqual(nq.id, old);
  assert.throws(() => quests.reroll(u, 1, T0), /déjà changé/);
  // faire progresser les 3 quêtes : leurs compteurs augmentent
  const bump = (q) => { const d = GD.questDef(q.id); if (d.stat === 'kills') u.stats.kills += d.n; else if (d.stat === 'games') u.stats.runs += d.n; else if (d.stat === 'glacons') u.glaconsOpened = (u.glaconsOpened || 0) + d.n; else ach.add(u, d.stat, d.n); };
  S.list.forEach(bump);
  assert.strictEqual(quests.ready(u, T0), 3 + (quests.progress(u, S.wk) >= GD.questDef(S.wk.id).n ? 1 : 0));
  const g0 = u.gold, i0 = u.glacons;
  const r1 = quests.claim(u, 0, T0);
  assert.strictEqual(r1.gold, GD.QUESTS.REWARD.day.gold);
  assert.throws(() => quests.claim(u, 0, T0), /déjà récupérée/);
  const r2 = quests.claim(u, 'tous', T0);
  assert.ok(r2.bonus, 'bonus des 3 quêtes');
  assert.strictEqual(u.glacons, i0 + GD.QUESTS.REWARD.all.glacons + (r2.glacons - GD.QUESTS.REWARD.all.glacons));
  assert.ok(u.gold >= g0 + 3 * GD.QUESTS.REWARD.day.gold);
  assert.strictEqual(ach.value(u, 'quests'), 3);
  assert.throws(() => quests.reroll(u, 2, T0), /finie|déjà changé/);
});

test('quêtes : récupérées automatiquement au changement de jour, nouveau tirage ; quête de la semaine', () => {
  const { mk } = setup();
  const u = mk('q2');
  const autos = [];
  quests.onAuto = (pu, t) => autos.push([pu.id, t]);
  const S = quests.ensure(u, T0);
  const d0 = GD.questDef(S.list[1].id);
  ach.add(u, d0.stat, d0.n); // la quête d'expédition est finie, pas récupérée
  const g0 = u.gold;
  const S2 = quests.ensure(u, T0 + DAY);
  assert.strictEqual(S2.day, '2026-12-04');
  assert.strictEqual(u.gold, g0 + GD.QUESTS.REWARD.day.gold, 'récupérée automatiquement');
  assert.strictEqual(autos.length, 1);
  assert.ok(S2.list.every((q) => !q.got) && S2.rr === 0);
  assert.strictEqual(quests.progress(u, S2.list[1]), 0, 'la progression repart de zéro');
  // semaine : quête plus longue, récompense de la semaine
  const wk = GD.questDef(S2.wk.id);
  ach.add(u, wk.stat, wk.n); u.stats.kills += wk.n; u.stats.runs += wk.n;
  const r = quests.claim(u, 'week', T0 + DAY);
  assert.strictEqual(r.gold, GD.QUESTS.REWARD.week.gold);
  assert.strictEqual(ach.value(u, 'questsWeek'), 1);
  // lundi : nouvelle quête de la semaine
  assert.strictEqual(quests.ensure(u, T0 + 4 * DAY).week, '2026-12-07');
  quests.onAuto = null;
});

test('défi d’expédition : héros, arme et salles imposés, sans énergie, un seul essai, ne compte pas pour les records', () => {
  const { mk, db } = setup();
  const a = mk('a', { mini: { up: { vie: 20, force: 20 }, energy: 0, energyAt: T0 } });
  const b = mk('b');
  const def = daily.begin(a, 'mini', T0);
  const run = mini.start(a, null, {}, { now: T0, daily: { ...def.mini, day: def.day } });
  assert.strictEqual(a.mini.energy, 0, 'sans énergie');
  assert.strictEqual(run.mode, def.mini.mode);
  assert.strictEqual(run.weapon, def.mini.weapon);
  assert.strictEqual(run.seed, def.mini.seed);
  assert.deepStrictEqual(run.pets, []);
  const st = GD.miniStats(GD.DAILY.MINI_UP), Mod = GD.dailyMod(def.mini.mod);
  assert.strictEqual(run.max, Math.round(st.hp * (Mod.hp || 1)), 'PV du héros du défi, pas ceux du joueur');
  // b : mêmes salles que a
  const runB = mini.start(b, null, {}, { now: T0, daily: { ...daily.begin(b, 'mini', T0).mini, day: def.day } });
  assert.deepStrictEqual([runB.seed, runB.mode, runB.weapon, runB.max], [run.seed, run.mode, run.weapon, run.max]);
  assert.strictEqual(mini.publicState(a, T0).run.bagCap, require('../shared/expedition').bagCap(GD.DAILY.MINI_UP));
  assert.throws(() => daily.begin(a, 'mini', T0), /déjà joué/);
  // progression enregistrée à chaque salle ; mort : score gardé, pas de record de zone
  db.data.daily.mini.a.s = 0;
  daily.record(a, 'mini', def.day, 7, 30, false, T0 + 60e3);
  assert.strictEqual(db.data.daily.mini.a.s, 7);
  mini.act(a, { action: 'die' }, { now: T0 + 120e3 });
  assert.strictEqual(a.mini.best[run.mode] || 0, 0, 'pas de record de zone');
  assert.strictEqual(db.data.daily.mini.a.done, true);
  assert.strictEqual(ach.value(a, 'dailyPlayed'), 1);
  // une expédition normale en cours empêche le défi (et l'essai n'est pas compté)
  const c = mk('c', { mini: { energy: 3, energyAt: T0 } });
  mini.start(c, 'mine', {}, { now: T0 });
  assert.throws(() => mini.start(c, null, {}, { now: T0, daily: { ...daily.begin(c, 'mini', T0).mini, day: def.day } }), /expédition en cours/);
  assert.strictEqual(db.data.daily.mini.c, undefined);
});

test('classement du jour : tri, podium récompensé à minuit (en battant d’autres joueurs), historique', () => {
  const { mk, db, notes, users } = setup();
  for (const id of ['p1', 'p2', 'p3', 'p4', 'p5']) mk(id);
  daily.data(T0);
  const day = '2026-12-03', E = db.data.daily;
  E.mini = { p1: { p: 'p1', s: 9, k: 40, t: 3, done: true }, p2: { p: 'p2', s: 12, k: 10, t: 2, done: true }, p3: { p: 'p3', s: 9, k: 50, t: 1, done: true }, p4: { p: 'p4', s: 4, k: 0, t: 0, done: true }, p5: { p: 'p5', s: 0, k: 0, t: 0, done: true } };
  // Bastion : p1 seul face à un joueur sans score (un éventuel second compte) : aucune récompense
  E.bastion = { p1: { p: 'p1', s: 14, k: 300, t: 1, done: true }, p5: { p: 'p5', s: 0, k: 0, t: 0, done: true } };
  const bd = daily.board('mini', 'p1', T0);
  assert.deepStrictEqual(bd.top.map((e) => e.p), ['p2', 'p3', 'p1', 'p4', 'p5'], 'salle, puis monstres vaincus');
  assert.strictEqual(bd.me.rank, 3);
  // minuit : le jour se ferme
  const g = Object.fromEntries(Object.values(users).map((u) => [u.id, u.gold]));
  daily.data(T0 + DAY);
  assert.strictEqual(db.data.daily.day, '2026-12-04');
  const P = GD.DAILY.PODIUM;
  assert.strictEqual(users.p2.gold, g.p2 + P[0].gold);
  assert.strictEqual(users.p2.glacons, P[0].glacons);
  assert.strictEqual(users.p3.gold, g.p3 + P[1].gold);
  assert.strictEqual(users.p1.gold, g.p1 + P[2].gold, '3e de l’expédition (bat p4) ; Bastion face à un score nul : rien de plus');
  assert.strictEqual(users.p4.gold, g.p4);
  assert.strictEqual(users.p5.gold, g.p5);
  assert.strictEqual(ach.value(users.p2, 'dailyWins'), 1);
  assert.strictEqual(ach.value(users.p1, 'dailyTop'), 1);
  assert.strictEqual(notes.filter(([id]) => id === 'p1').length, 2, 'prévenu pour chaque défi joué');
  assert.strictEqual(db.data.dailyHist[0].day, day);
  assert.deepStrictEqual(db.data.dailyHist[0].mini.map((e) => e.p), ['p2', 'p3', 'p1', 'p4', 'p5']);
  // un score d'une partie d'hier ne change plus le classement
  daily.record(users.p1, 'mini', day, 99, 99, true, T0 + DAY);
  assert.strictEqual(db.data.daily.mini.p1, undefined);
});

test('défi du Bastion : arsenal imposé (le même pour tous), contraintes et vagues du jour dans le moteur', () => {
  const Bd = GD.BASTION.BUILDINGS, A = GD.DAILY.BASTION_ARSENAL;
  // arsenal : 7 bâtiments différents, scierie et carrière toujours, au moins une tour anti-volants, une spécialisation chacun
  for (let i = 0; i < 90; i++) {
    const d = GD.dailyDef(GD.dayOfNum(GD.dayNum('2026-12-01') + i)).bastion;
    const types = d.arsenal.map((k) => k.split('/')[0]);
    assert.strictEqual(new Set(types).size, 2 + 1 + (A.attaque - 1) + A.support + 1);
    assert.ok(types.includes('scierie') && types.includes('carriere'));
    assert.ok(types.some((t) => A.air.includes(t)), 'une tour qui touche les volants');
    assert.strictEqual(types.filter((t) => Bd[t].cat === 'attaque').length, A.attaque);
    assert.strictEqual(types.filter((t) => Bd[t].cat === 'support').length, A.support);
    for (const k of d.arsenal) assert.ok(Bd[k.split('/')[0]].specs[k.split('/')[1]], k);
    assert.ok(GD.dailyRule(d.rule).desc && GD.dailyWave(d.wave), 'contrainte et vagues du jour connues');
  }
  const def = GD.dailyDef('2026-12-03').bastion, DR = GD.dailyBastionRules(def);
  assert.deepStrictEqual(GD.dailyBastionRules(GD.dailyDef('2026-12-03').bastion), DR, 'le même pour tout le monde');
  const G = BS.newGame(def.zone, def.seed, DR.plans, DR.rules);
  const types = def.arsenal.map((k) => k.split('/')[0]);
  for (const k of def.arsenal) {
    const [t, sp] = k.split('/'), other = Object.keys(Bd[t].specs).find((x) => x !== sp);
    assert.ok(BS.isUnlocked(G, t) && BS.isUnlocked(G, k), k);
    assert.strictEqual(BS.isUnlocked(G, `${t}/${other}`), false, 'une seule spécialisation');
  }
  const off = Object.keys(Bd).find((t) => !types.includes(t));
  assert.strictEqual(BS.isUnlocked(G, off), false, 'hors de l’arsenal, même un bâtiment de base');
  let spot = null;
  for (let r = 0; r < GD.BASTION.ROWS && !spot; r++) for (let c = 0; c < GD.BASTION.COLS; c++) if (!BS.canBuild(G, 'scierie', c, r)) { spot = [c, r]; break; }
  const offHerb = Object.keys(Bd).find((t) => !types.includes(t) && !Bd[t].path && !Bd[t].filon);
  assert.match(BS.canBuild(G, offHerb, spot[0], spot[1]), /arsenal/);
  // spécialisation hors de l'arsenal refusée, celle du jour acceptée
  assert.strictEqual(BS.act(G, ['b', 'scierie', spot[0], spot[1]]), null);
  const b = G.b[0], sp = def.arsenal.find((k) => k.startsWith('scierie/')).split('/')[1], other = Object.keys(Bd.scierie.specs).find((x) => x !== sp);
  b.lvl = 3; G.castle.lvl = 3; G.res = { or: 9999, bois: 9999, pierre: 9999 };
  assert.match(BS.specError(G, b, other), /arsenal/);
  assert.strictEqual(BS.specError(G, b, sp), null);
  // contraintes : or de départ, tour fragile, défrichage, soin, capacités, tour modeste, vente, or de fin de vague
  const plans = GD.bastionPlanKeys(), rule = (id) => GD.dailyBastionRules({ rule: id }).rules;
  assert.strictEqual(BS.newGame('champ', 1, plans, rule('maigre')).res.or, GD.dailyRule('maigre').start.or);
  const F = BS.newGame('champ', 1, plans, rule('fragile'));
  assert.strictEqual(F.castle.hp, Math.round(GD.BASTION.CASTLE.hp[0] * GD.dailyRule('fragile').castleHp));
  assert.strictEqual(BS.castleMax(F), F.castle.hp);
  const S = BS.newGame('foret', 7, plans, rule('sacre'));
  let tree = null;
  for (let r = 0; r < GD.BASTION.ROWS && !tree; r++) for (let c = 0; c < GD.BASTION.COLS; c++) if (BS.cellAt(S, c, r) === 2 && BS.inTerritory(S, c, r)) { tree = [c, r]; break; }
  assert.ok(tree);
  assert.match(BS.act(S, ['d', tree[0], tree[1]]), /interdit/);
  const H = BS.newGame('champ', 3, plans, rule('sanssoin'));
  assert.strictEqual(BS.launch(H), null);
  H.castle.hp = 10;
  assert.match(BS.useAbility(H, 'soin', 0, 0), /interdite/);
  const Mu = BS.newGame('champ', 3, plans, rule('muette'));
  Mu.castle.lvl = 5; BS.launch(Mu);
  assert.match(BS.useAbility(Mu, 'pluie', 5, 5), /interdite/);
  const Mo = BS.newGame('champ', 3, plans, rule('modeste'));
  Mo.res = { or: 99999, bois: 9999, pierre: 9999 };
  assert.strictEqual(BS.act(Mo, ['c']), null); assert.strictEqual(BS.act(Mo, ['c']), null);
  assert.match(BS.act(Mo, ['c']), /limitée au niveau 3/);
  const V = BS.newGame('champ', 3, plans, rule('sansvente'));
  let vs = null;
  for (let r = 0; r < GD.BASTION.ROWS && !vs; r++) for (let c = 0; c < GD.BASTION.COLS; c++) if (!BS.canBuild(V, 'archers', c, r)) { vs = [c, r]; break; }
  BS.act(V, ['b', 'archers', vs[0], vs[1]]);
  assert.strictEqual(BS.act(V, ['x', V.b[0].id]), null, 'vente du bâtiment qu’on vient de poser');
  BS.act(V, ['b', 'archers', vs[0], vs[1]]);
  V.wave = 1; // une vague est passée
  assert.match(BS.act(V, ['x', V.b[0].id]), /Vente interdite/);
  const Di = BS.newGame('champ', 3, plans, rule('disette')), Nm = BS.newGame('champ', 3, plans);
  assert.strictEqual(BS.income(Di, 5).inc.or, Math.round(BS.income(Nm, 5).inc.or / 2));
  // vagues du jour : nombre, PV, vitesse, armure, gardiens, or
  const wv = (id) => GD.dailyBastionRules({ rule: 'maigre', wave: id }).rules;
  assert.ok(BS.waveSpec('champ', 12, 5, wv('nuee').wv).length > BS.waveSpec('champ', 12, 5).length);
  assert.ok(BS.waveSpec('champ', 12, 5, wv('geants').wv).length < BS.waveSpec('champ', 12, 5).length);
  assert.ok(Math.abs(BS.hpMul(BS.newGame('champ', 3, plans, wv('geants')), 9) - BS.hpMul(Nm, 9) / GD.BASTION.HP_MUL * 1.5) < 1e-9); // défi du jour : difficulté d'origine (sans HP_MUL)
  const C = BS.newGame('champ', 3, plans, wv('cuirasses'));
  BS.launch(C); BS.launch(Nm);
  for (let i = 0; i < 80; i++) { BS.step(C); BS.step(Nm); }
  assert.ok(C.W.mobs.length && C.W.mobs.every((m) => m.armor >= 0.15), 'armure de plus');
  assert.ok(Nm.W.mobs.some((m) => m.armor === 0), 'partie normale inchangée');
  // une partie normale n'a pas de contrainte
  const N = BS.newGame('champ', 3, []);
  assert.strictEqual(N.rules, undefined);
  assert.strictEqual(BS.castleMax(N), GD.BASTION.CASTLE.hp[0]);
});

test('défi du Bastion côté serveur : gratuit, toutes zones, score à chaque manche, ni plans ni records', () => {
  const { mk, db } = setup();
  const u = mk('bz', { gold: 0 });
  const def = daily.begin(u, 'bastion', T0);
  const run = bastion.start(u, null, { now: T0, daily: { ...def.bastion, day: def.day } });
  assert.strictEqual(u.gold, 0, 'gratuit');
  assert.strictEqual(run.zone, def.bastion.zone, 'zone imposée, même si elle n’est pas débloquée');
  assert.strictEqual(run.G.rules.id, def.bastion.rule);
  assert.strictEqual(run.G.seed, def.bastion.seed >>> 0);
  // arsenal du jour à la place des plans du joueur ; vagues du jour
  assert.deepStrictEqual(run.G.unlocked, GD.dailyBastionRules(def.bastion).plans);
  assert.deepStrictEqual(run.G.rules.only, def.bastion.arsenal.map((k) => k.split('/')[0]));
  assert.strictEqual(run.G.rules.wave, def.bastion.wave);
  // une manche : le serveur la rejoue, le score suit
  bastion.launch(u, T0);
  run.G.castle.hp = 9999; // la tour tient
  const r = bastion.endWave(u, { now: T0 + 600e3 });
  assert.ok(r.ok);
  assert.strictEqual(db.data.daily.bastion.bz.s, 1);
  assert.deepStrictEqual(u.bastion.best, {}, 'pas de record');
  assert.ok(run.xp > 0);
  // abandon : partie finie, ni plans ni Grêlons
  bastion.act(u, 'abandon', { grantXp: () => 0, now: T0 + 700e3 });
  assert.ok(run.over && run.over.daily === def.day);
  assert.deepStrictEqual(u.bastion.unlocked, []);
  assert.strictEqual(u.gold, 0);
  assert.strictEqual(db.data.daily.bastion.bz.done, true);
  assert.throws(() => daily.begin(u, 'bastion', T0), /déjà joué/);
  // une partie normale en cours empêche le défi
  const v = mk('bv');
  bastion.start(v, 'champ', { now: T0 });
  assert.throws(() => bastion.start(v, null, { now: T0, daily: { ...daily.begin(v, 'bastion', T0).bastion, day: def.day } }), /en cours/);
  assert.strictEqual(db.data.daily.bastion.bv, undefined, 'essai pas compté');
});
