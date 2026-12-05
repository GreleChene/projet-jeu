'use strict';
// Outils de l'admin : réinitialisation d'un compte, succès « Bêta Testeur »
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
process.env.DATA_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jeu-admin-')), 'db.json');
const GD = require('../shared/constants');
const db = require('../server/db');
const ach = require('../server/achievements');
const mini = require('../server/mini');
const pets = require('../server/pets');

db.load();

test('réinitialisation : le compte reste, toutes ses données repartent de zéro', () => {
  const u = db.newUser('Testeur', 'hash-du-mot-de-passe', 'player');
  const autre = db.newUser('Autre', 'h', 'player');
  const fresh = JSON.parse(JSON.stringify(db.newUser('Neuf', 'h', 'player')));
  const created = u.createdAt, look = JSON.parse(JSON.stringify(u.look));
  // une vraie progression
  Object.assign(u, { level: 40, xp: 1234, cls: 'mage', gold: 99999, glacons: 42, title: 'wins_1', stats: { runs: 50, bestWave: 60, kills: 9000 },
    twitchLogin: 'testeur_twitch', twitchName: 'Testeur_Twitch', cheat: { s: 12, at: 1, log: [] }, iph: { abc: 1 }, linkOk: true });
  u.inventory.push({ uid: 'i1', t: 'rempart_head', r: 4 });
  u.equip.head = 'i1';
  ach.add(u, 'betaTester'); ach.check(u, { silent: true });
  mini.ensure(u).best = { mine: 30 };
  u.bastion = { unlocked: ['archers'], best: { champ: 30 }, wins: { champ: 3 } };
  pets.addMysteryEgg(u);
  u.wardrobe = { own: { t_pirate: 1 }, eq: { tenue: 't_pirate' }, sub: 1 };
  db.data.market.push({ id: 'l1', sellerId: u.id, price: 10 }, { id: 'l2', sellerId: autre.id, price: 10 });
  db.data.trades.push({ id: 't1', fromId: autre.id, toId: u.id }, { id: 't2', fromId: autre.id, toId: 'x' });
  db.data.daily = { day: '2026-12-05', mini: { [u.id]: { s: 9 }, [autre.id]: { s: 3 } }, bastion: { [u.id]: { s: 12 } } };
  db.data.bets = { m: { tower: { [u.id]: ['tient', 50], [autre.id]: ['tombe', 20] }, dmg: {} } };

  const same = db.resetUser(u);
  assert.strictEqual(same, u, 'même objet (les autres modules gardent la référence)');
  // gardé
  assert.deepStrictEqual([u.pseudo, u.pseudoLower, u.passHash, u.role, u.createdAt], ['Testeur', 'testeur', 'hash-du-mot-de-passe', 'player', created]);
  assert.deepStrictEqual(u.look, look);
  assert.deepStrictEqual([u.twitchLogin, u.twitchName, u.linkOk, u.cheat.s, u.iph.abc], ['testeur_twitch', 'Testeur_Twitch', true, 12, 1], 'liaison Twitch et anti-triche gardées');
  assert.strictEqual(u.wardrobe.sub, 1, 'palier d’abonnement gardé');
  assert.ok(!u.wardrobe.own, 'cosmétiques effacés (ceux de l’abonnement reviennent à la synchronisation)');
  // effacé : comme un compte neuf
  for (const k of ['level', 'xp', 'cls', 'gold', 'glacons', 'inventory', 'equip', 'stats', 'skills', 'attrs']) assert.deepStrictEqual(u[k], fresh[k], k);
  assert.ok(!u.title && !u.bastion, 'titre et Bastion effacés');
  assert.deepStrictEqual(Object.keys(u.ach.done), ['twitch_1'], 'succès effacés (sauf « compte Twitch lié », toujours vrai)');
  assert.deepStrictEqual(u.ach.got, {}, 'récompenses à récupérer de nouveau');
  assert.deepStrictEqual([u.mini.best, u.pets.list, u.pets.eggs || []], [{}, [], []], 'mini-jeux et familiers effacés');
  assert.strictEqual(ach.value(u, 'betaTester'), 0);
  // nettoyage autour du compte
  assert.deepStrictEqual(db.data.market.map((l) => l.id), ['l2']);
  assert.deepStrictEqual(db.data.trades.map((t) => t.id), ['t2']);
  assert.deepStrictEqual(Object.keys(db.data.daily.mini), [autre.id]);
  assert.deepStrictEqual(db.data.daily.bastion, {});
  assert.deepStrictEqual(Object.keys(db.data.bets.m.tower), [autre.id]);
  assert.strictEqual(db.userById(u.id), u, 'le compte existe toujours');
});

test('succès « Bêta Testeur » : 1000 Grêlons, 5 glaçons, un œuf de familier prêt et 2 énergie au-delà du maximum', () => {
  const a = GD.ACHIEVEMENTS.find((x) => x.id === 'betaTester_1');
  assert.ok(a && a.name === 'Bêta Testeur' && a.title === 'Bêta Testeur' && !a.hidden);
  assert.deepStrictEqual(a.reward, { gold: 1000, glacons: 5, petEgg: 1, energy: 2 });
  assert.match(GD.achRewardText(a.reward), /1000 Grêlons \+ 5 glaçons \+ 1 œuf de familier \+ 2 énergie/);
  const u = db.newUser('Beta', 'h', 'player');
  assert.deepStrictEqual(ach.check(u, { silent: true }).map((x) => x.id).filter((id) => id === 'betaTester_1'), [], 'jamais tout seul');
  ach.add(u, 'betaTester');
  assert.ok(ach.check(u, { silent: true }).some((x) => x.id === 'betaTester_1'));
  const m = mini.ensure(u);
  assert.strictEqual(m.energy, GD.MINI.ENERGY_MAX);
  const gold = u.gold, glacons = u.glacons;
  const r = ach.claim(u, 'betaTester_1');
  assert.deepStrictEqual([r.gold, r.glacons, r.petEgg, r.energy], [1000, 5, 1, 2]);
  assert.strictEqual(u.gold, gold + 1000);
  assert.strictEqual(u.glacons, glacons + 5);
  assert.strictEqual(m.energy, GD.MINI.ENERGY_MAX + 2, 'dépasse le maximum');
  assert.strictEqual(mini.ensure(u, Date.now() + 864e5).energy, GD.MINI.ENERGY_MAX + 2, 'et y reste avec le temps');
  const eggs = pets.ensure(u).eggs;
  assert.strictEqual(eggs.length, 1);
  assert.ok(GD.MINI.MODES[eggs[0].mode] && !eggs[0].mystery, 'œuf ordinaire d’une zone');
  assert.ok(eggs[0].hatchAt <= Date.now(), 'prêt à éclore');
  assert.throws(() => ach.claim(u, 'betaTester_1'), /déjà/);
});

test('réinitialisation : le guide des débuts revient et la page reçoit la date de réinitialisation', () => {
  const profile = require('../server/profile');
  const u = db.newUser('Guide', 'h', 'player');
  u.guide = { look: true, claimed: Date.now() };
  u.glaconsOpened = 3; u.cls = 'mage'; u.stats = { runs: 2 };
  assert.ok(profile.guideState(u).claimed);
  const avant = Date.now();
  db.resetUser(u);
  const g = profile.guideState(u);
  assert.ok(!g.claimed && !g.ready, 'guide à refaire');
  assert.ok(g.steps.every((s) => !s.done), 'aucune étape faite');
  assert.ok(u.resetAt >= avant, 'date de réinitialisation (la page oublie le guide replié, le tutoriel vu…)');
});
