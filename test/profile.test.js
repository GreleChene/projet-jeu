'use strict';
// Confort du joueur : notifications gardées, historique des parties, guide des débuts, corbeille du recyclage
const test = require('node:test');
const assert = require('node:assert');
const GD = require('../shared/constants');
const db = require('../server/db');
const ach = require('../server/achievements');
const PF = require('../server/profile');
const EQ = require('../server/equipment').create({ db, lockOf: () => null, ach });

const user = (extra) => ({ id: 'p' + Math.random(), pseudo: 'Testeur', cls: 'habitant', level: 1, gold: 1000, shards: 0, glacons: 0, inventory: [], equip: {}, outfits: [], found: {}, stats: { runs: 0 }, ...(extra || {}) });

test('notifications : gardées (40 au plus), lues', () => {
  const u = user();
  for (let i = 0; i < 50; i++) PF.pushNotif(u, `message ${i}`);
  assert.strictEqual(u.notifs.length, PF.NOTIFS_KEEP);
  assert.strictEqual(u.notifs.at(-1).m, 'message 49');
  PF.markSeen(u);
  assert.ok(u.notifSeen >= u.notifs.at(-1).t);
});

test('historique des parties : 20 dernières, résumé de la partie', () => {
  const u = user();
  for (let i = 0; i < 25; i++) PF.logRun(u, { mode: 'quick', difficulty: 'normal' }, { won: i === 24, wave: i, kills: 3, xp: 10, gold: 5, glacons: 1, items: [{ t: 'hiver_head', r: 2 }] });
  assert.strictEqual(u.runLog.length, PF.RUNS_KEEP);
  const last = u.runLog.at(-1);
  assert.deepStrictEqual([last.mode, last.won, last.wave, last.items[0].t], ['quick', true, 24, 'hiver_head']);
  assert.strictEqual(last.tw, undefined, 'pas de modificateur : rien d’enregistré');
  // modificateur de partie gardé (identifiant connu seulement)
  PF.logRun(u, { mode: 'quick', difficulty: 'normal', twist: 'nuit' }, { won: false, wave: 12 });
  assert.strictEqual(u.runLog.at(-1).tw, 'nuit');
  PF.logRun(u, { mode: 'quick', difficulty: 'normal', twist: 'inconnu' }, { won: false, wave: 3 });
  assert.strictEqual(u.runLog.at(-1).tw, undefined);
});

test('guide des débuts : étapes vérifiées par le serveur, récompense une seule fois', () => {
  const u = user();
  assert.ok(PF.guideState(u).steps.every((s) => !s.done));
  assert.match(PF.guideClaim(u).error, /Termine/);
  u.guide = { look: true }; u.glaconsOpened = 1; u.inventory.push({ uid: 'x', t: 'voyageur_head', r: 0 }); u.equip.head = 'x';
  u.stats.runs = 1; u.cls = 'soldat'; ach.add(u, 'expeditions');
  assert.ok(PF.guideState(u).ready);
  const before = { g: u.gold, i: u.glacons };
  assert.ok(PF.guideClaim(u).ok);
  assert.strictEqual(u.gold - before.g, GD.GUIDE.REWARD.gold);
  assert.strictEqual(u.glacons - before.i, GD.GUIDE.REWARD.glacons);
  assert.match(PF.guideClaim(u).error, /déjà/);
});

test('corbeille : un objet recyclé se restaure en rendant ce qu’il a rapporté ; expiration', () => {
  const u = user({ gold: 0 });
  const it = { uid: 'r1', t: 'braise_legs', r: 2, a: [['crit', 0.02]] };
  u.inventory.push(it);
  const g = EQ.recycle(u, 'r1');
  assert.strictEqual(u.trash.length, 1);
  assert.strictEqual(u.ach.c.recycled, 1);
  EQ.restore(u, 'r1');
  assert.ok(u.inventory.some((x) => x.uid === 'r1' && x.a[0][0] === 'crit'));
  assert.strictEqual(u.gold, 0); assert.strictEqual(u.shards, 0);
  assert.strictEqual(u.ach.c.recycled, 0, 'pas de succès de recyclage en boucle');
  assert.ok(g.gold > 0);
  // éclats dépensés entre-temps : refus
  EQ.recycle(u, 'r1'); u.shards = 0;
  assert.throws(() => EQ.restore(u, 'all'), /éclats/);
  // au-delà de 10 minutes : plus rien
  u.trash[0].at -= GD.TRASH.MINUTES * 60000 + 1000;
  assert.throws(() => EQ.restore(u, 'all'), /Rien à restaurer/);
});
