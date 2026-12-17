'use strict';
// Défense de tour : entracte (15 s, 30 s avant un boss), MVP de la manche, moments forts ; paris en Grêlons retirés du jeu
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


test('paris retirés : mises restées ouvertes remboursées au démarrage, plus rien sur le stream ni la page', () => {
  const PF = require('../server/profile');
  const users = {};
  const mk = (id, gold) => (users[id] = { id, pseudo: id, gold, notifs: [] });
  mk('v1', 100); mk('v2', 0);
  const bets = { wave: 5, run: 1, state: 'open', heroes: [], m: { tower: { v1: ['tient', 50], v2: ['tombe', 30] }, dmg: { v1: ['a', 20], parti: ['a', 99] } } };
  const db = { data: { settings: {}, bets }, markDirty() {}, userById: (id) => users[id] || null, syncAttrPoints() {}, gearOf() { return {}; } };
  const g = new Game(db, { to: () => ({ emit() {} }), sockets: { sockets: new Map() } });
  assert.strictEqual(users.v1.gold, 170, 'les deux mises de v1 rendues');
  assert.strictEqual(users.v2.gold, 30);
  assert.ok(users.v1.notifs.some((n) => /paris ont été retirés/.test(n.m || n.text || String(n))), 'notification de remboursement');
  assert.strictEqual(db.data.bets, undefined);
  assert.ok(PF.pushNotif);
  // plus de paris : ni méthode, ni instantané, ni état du joueur ; l'entracte avant un boss annonce le boss
  assert.strictEqual(g.placeBet, undefined);
  g.startRun(1);
  g.startWave(4); clear(g);
  assert.strictEqual(g.run.timer, 30);
  assert.strictEqual(g.snapshot().bt, undefined);
  assert.strictEqual(g.playerState('v1').bets, undefined);
  assert.strictEqual(GD.BETS, undefined);
  assert.ok(!GD.QUESTS.DAY.some((q) => q.id === 'bets'), 'plus de quête « Parie des Grêlons »');
  // succès des paris : gardés par ceux qui les ont (legacy), plus obtenables
  assert.ok(GD.ACHIEVEMENTS.filter((a) => a.stat === 'betsWon').every((a) => a.legacy));
});

test('quête du jour retirée (les paris) : remplacée par une autre de la même catégorie, déjà récupérée si elle l’était', () => {
  const quests = require('../server/quests');
  const u = { id: 'q1', pseudo: 'q1', gold: 0, glacons: 0, ach: { c: {}, done: {}, got: {} } };
  const S = quests.ensure(u);
  const tourI = S.list.findIndex((q) => GD.questDef(q.id).cat === 'tour');
  S.list[tourI] = { id: 'bets', base: 0, got: 123 };
  const pub = quests.publicState(u);
  const q = S.list[tourI];
  assert.notStrictEqual(q.id, 'bets');
  assert.strictEqual(GD.questDef(q.id).cat, 'tour');
  assert.strictEqual(q.got, 123, 'déjà récupérée : pas de seconde récompense');
  assert.strictEqual(new Set(S.list.map((x) => x.id)).size, 3);
  assert.ok(pub);
});
