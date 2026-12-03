'use strict';
// Défense de tour : entracte (15 s, 30 s avant un boss), MVP de la manche, moments forts, paris en Grêlons du chat
const test = require('node:test');
const assert = require('node:assert');
const GD = require('../shared/constants');
const Game = require('../server/game/engine');

function setup(extra = {}) {
  const users = {};
  const mk = (id, gold = 1000) => (users[id] = { id, pseudo: id, cls: 'habitant', level: 10, xp: 0, gold, glacons: 0, look: GD.randomLook(), ai: { ...GD.DEFAULT_AI }, attrs: GD.emptyAttrs(), skills: {}, house: {}, inventory: [], equip: {}, stats: { kills: 0, bossKills: 0, deaths: 0, runs: 0, bestWave: 0 } });
  const db = { data: { settings: {}, ...extra }, markDirty() {}, userById: (id) => users[id] || null, syncAttrPoints() {}, gearOf() { return {}; }, giveItem(p, it) { (p.inventory ||= []).push(it); return it; } };
  const g = new Game(db, { to: () => ({ emit() {} }), sockets: { sockets: new Map() } });
  const notes = [];
  g.notifyUser = (id, t) => notes.push([id, t]);
  return { g, db, users, mk, notes };
}
// termine la manche en cours sans combat
const clear = (g) => { g.mobs = []; g.run.queue = []; g.run.bossPending = []; g.waveCleared(); };

test('entracte : 15 s, 30 s avant une manche de boss ; ancien réglage de 4 s remplacé', () => {
  const { g } = setup({ settings: { game: { intermission: 4, timingV2: true, timingV3: true } } });
  assert.strictEqual(g.settings.intermission, 15);
  assert.strictEqual(g.settings.bossIntermission, 30);
  g.startRun(1);
  g.startWave(3); clear(g);
  assert.strictEqual(g.run.timer, 15, 'manche 4 : pas de boss');
  g.startWave(4); clear(g);
  assert.ok(GD.BOSS_WAVES[5]);
  assert.strictEqual(g.run.timer, 30, 'manche 5 : boss');
});

test('MVP de la manche : joueurs seulement (2 au moins), dégâts / soins / récolte, puis remis à zéro', () => {
  const { g, mk, users } = setup();
  g.startRun(1);
  const a = g.joinUser(mk('a')), b = g.joinUser(mk('b'));
  const bot = g.addBot({ level: 10 });
  g.startWave(1);
  g.credit(a, 'dmg', 500); g.credit(b, 'dmg', 200); g.credit(bot, 'dmg', 9999);
  g.credit(b, 'heal', 80);
  g.credit(a, 'hv', 5); g.credit(b, 'hv', 12);
  // une invocation compte pour son maître
  g.credit({ ownerId: 'b' }, 'dmg', 400);
  clear(g);
  const snap = g.snapshot();
  assert.deepStrictEqual(snap.mv[1].map((x) => x && x[0]), ['b', 'b', 'b'], 'b : 600 dégâts, seul soigneur, meilleur récolteur ; le bot ne compte pas');
  assert.strictEqual(snap.mv[1][0][2], 600);
  assert.strictEqual(users.b.ach.c.mvp, 1, 'compté une fois par manche');
  assert.ok(!users.a.ach || !(users.a.ach.c || {}).mvp);
  assert.strictEqual(a.ws, null, 'statistiques de la manche remises à zéro');
  assert.strictEqual(b.runMvp, 1);
  // pendant la manche suivante, plus de bandeau
  g.startWave(2);
  assert.strictEqual(g.snapshot().mv, undefined);
  // un seul joueur : pas de MVP
  const solo = setup();
  solo.g.startRun(1);
  const s = solo.g.joinUser(solo.mk('s'));
  solo.g.startWave(1); solo.g.credit(s, 'dmg', 50); clear(solo.g);
  assert.strictEqual(solo.g.mvp, null);
});

test('dégâts réels comptés dans damageMob, soins du soigneur dans healHero ; moments forts à la fin', () => {
  const { g, mk } = setup();
  g.startRun(1);
  const a = g.joinUser(mk('a')), b = g.joinUser(mk('b'));
  g.startWave(1);
  const m = { hp: 100, maxHp: 100, status: {}, size: 10, x: 0, y: 0, type: GD.MOB_IDS[0], boss: true };
  g.damageMob(m, 30, a);
  g.damageMob(m, 500, b); // coup fatal : seuls les 70 PV restants comptent
  assert.strictEqual(a.ws.dmg, 30);
  assert.strictEqual(b.ws.dmg, 70);
  assert.strictEqual(b.runBossDmg, 70);
  assert.strictEqual(b.runBigHit, 70);
  a.hp = 1;
  g.healHero(a, 40, b);
  assert.strictEqual(b.ws.heal, 40);
  g.healHero(a, 40); // soin sans soigneur (entracte, bâtiment…) : pas compté
  assert.strictEqual(b.runHeal, 40);
  g.gameOver();
  const hl = g.snapshot().hl;
  assert.ok(hl.some((x) => x[1] === 'Destructeur' && x[2] === 'b' && x[4] === 70));
  assert.ok(hl.some((x) => x[1] === 'Ange gardien' && x[2] === 'b'));
});

test('paris : ouverts avant un boss, fermés au début de la manche, pari mutuel à la fin', () => {
  const { g, mk, users, notes } = setup();
  g.startRun(1);
  const a = g.joinUser(mk('a')), b = g.joinUser(mk('b'));
  const v1 = mk('v1'), v2 = mk('v2'), v3 = mk('v3', 30);
  g.startWave(4);
  assert.ok(g.placeBet(v1, 'tower', 'tient', 50).error, 'pas encore ouverts');
  clear(g);
  assert.strictEqual(g.db.data.bets.wave, 5);
  assert.strictEqual(g.snapshot().bt.s, 1);
  // mises
  assert.ok(g.placeBet(v1, 'tower', 'tient', 100).ok);
  assert.ok(g.placeBet(v2, 'tower', 'tombe', 300).ok);
  assert.strictEqual(users.v2.gold, 700, 'mise retirée tout de suite');
  assert.ok(g.placeBet(v2, 'tower', 'tombe', 200).ok, 'nouvelle mise : remplace la précédente');
  assert.strictEqual(users.v2.gold, 800);
  assert.ok(g.placeBet(users.a, 'tower', 'tombe', 50).error, 'un défenseur ne parie pas contre sa tour');
  assert.ok(g.placeBet(users.a, 'tower', 'tient', 50).ok);
  assert.ok(g.placeBet(v3, 'tower', 'tient', 100).error, 'pas assez de Grêlons');
  assert.ok(g.placeBet(v3, 'tower', 'tient', 5).error, 'mise minimale');
  // chat : « !parie b max », « !parie tient » sans mise
  assert.ok(g.chatBet(v3, ['B', 'max']).ok);
  assert.strictEqual(users.v3.gold, 0);
  assert.ok(g.chatBet(v1, ['tient']).error);
  assert.ok(g.chatBet(v1, ['50', 'a']).ok);
  // début de la manche du boss : fermés
  g.startWave(5);
  assert.strictEqual(g.snapshot().bt.s, 2);
  assert.ok(g.placeBet(v2, 'tower', 'tient', 50).error, 'fermés');
  // b fait le plus de dégâts ; la tour tient
  g.credit(a, 'dmg', 100); g.credit(b, 'dmg', 300);
  clear(g);
  // tour : pot 100 + 200 + 50 = 350 ; gagnants v1 (100) et a (50) → 233 et 116
  assert.strictEqual(users.v1.gold, 1000 - 100 - 50 + 233);
  assert.strictEqual(users.a.gold, 1000 - 50 + 116);
  assert.strictEqual(users.v2.gold, 800, 'perdu');
  // dégâts : pot 30 (v3 sur b) + 50 (v1 sur a) = 80 ; v3 seul gagnant
  assert.strictEqual(users.v3.gold, 80);
  assert.strictEqual(users.v3.ach.c.betsWon, 1);
  assert.strictEqual(g.db.data.bets, undefined);
  const res = g.snapshot().bt;
  assert.strictEqual(res.s, 3);
  assert.deepStrictEqual(res.r.t, [1, 2, 350]);
  assert.strictEqual(res.r.d[0], 'b');
  assert.ok(notes.some(([id, t]) => id === 'v2' && /perdu/.test(t)));
});

test('paris : la tour tombe, sans gagnant tout est rendu, remboursés à l’arrêt et au redémarrage', () => {
  const { g, mk, users } = setup();
  g.startRun(1);
  g.joinUser(mk('a'));
  const v1 = mk('v1'), v2 = mk('v2');
  g.startWave(4); clear(g);
  assert.strictEqual(g.snapshot().bt.n, 0, 'un seul joueur : pas de question sur les dégâts');
  assert.ok(g.placeBet(v1, 'dmg', 'a', 50).error);
  g.placeBet(v1, 'tower', 'tombe', 100); g.placeBet(v2, 'tower', 'tombe', 100);
  g.startWave(5);
  g.gameOver();
  assert.strictEqual(users.v1.gold, 1000, 'tous gagnants : chacun récupère sa part du pot');
  assert.ok(!(users.v1.ach && users.v1.ach.c.betsWon), 'mise juste rendue : pas de succès');
  // personne n'a trouvé : remboursé
  g.startRun(1); g.joinUser(users.a);
  g.startWave(4); clear(g);
  g.placeBet(v1, 'tower', 'tombe', 100);
  g.startWave(5); clear(g);
  assert.strictEqual(users.v1.gold, 1000, 'personne n’a parié « tient » : mise rendue');
  // partie arrêtée pendant les paris
  g.startWave(9); clear(g);
  g.placeBet(v2, 'tower', 'tient', 70);
  assert.strictEqual(users.v2.gold, 930);
  g.stopRun();
  assert.strictEqual(users.v2.gold, 1000);
  // mises gardées dans la base : rendues au redémarrage du serveur
  const { g: g2, db, users: u2, mk: mk2 } = setup();
  mk2('w');
  u2.w.gold = 900;
  db.data.bets = { wave: 5, run: 1, state: 'locked', boss: [], heroes: [], m: { tower: { w: ['tient', 100] }, dmg: {} } };
  g2.initBets();
  assert.strictEqual(u2.w.gold, 1000);
  assert.strictEqual(db.data.bets, undefined);
});

test('paris : comptes liés, pas de choix opposés ; manche sautée par l’admin : remboursés', () => {
  const { g, mk, users } = setup();
  g.betLinked = (x, y) => [x.id, y.id].sort().join() === 'v1,v2';
  g.startRun(1);
  g.joinUser(mk('a'));
  const v1 = mk('v1'), v2 = mk('v2');
  g.startWave(4); clear(g);
  assert.ok(g.placeBet(v1, 'tower', 'tient', 100).ok);
  assert.ok(g.placeBet(v2, 'tower', 'tombe', 100).error, 'choix opposé d’un compte lié');
  assert.ok(g.placeBet(v2, 'tower', 'tient', 100).ok, 'même choix : permis');
  g.setWave(8);
  assert.strictEqual(users.v1.gold, 1000);
  assert.strictEqual(users.v2.gold, 1000);
});
