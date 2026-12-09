'use strict';
// Correctif du record de manche : une partie rapide gagnée (35 manches) comptait comme la manche 100
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jeu-record-'));
process.env.DATA_FILE = path.join(dir, 'db.json');
const GD = require('../shared/constants');
const now = Date.now();
const base = (id, extra) => ({ id, pseudo: id, pseudoLower: id, passHash: 'h', role: 'player', createdAt: 1, ...extra });
// r : victoire rapide (faussée à 100), succès 60 et 90 récupérés, titre et Tenue de légende portés ;
// c : victoire en classique (record vrai) ; p : record ordinaire
fs.writeFileSync(process.env.DATA_FILE, JSON.stringify({ users: {
  r: base('r', {
    gold: 100, glacons: 5, levelGlacons: true, gearVersion: 3, inventory: [], equip: {}, title: 'bestWave_90',
    stats: { kills: 0, runs: 3, bestWave: 100, deaths: 0, bossKills: 0 },
    ach: { c: { wins: 1, winsQuick: 1 }, done: { bestWave_30: now, bestWave_60: now, bestWave_90: now }, got: { bestWave_60: now, bestWave_90: now } },
    runLog: [{ t: 1, mode: 'classic', won: false, wave: 42 }, { t: 2, mode: 'quick', won: true, wave: 35 }],
    wardrobe: { own: { t_legende: now }, eq: { tenue: 't_legende' }, presets: [{ name: 'A', eq: { tenue: 't_legende' } }] }
  }),
  c: base('c', { stats: { kills: 0, runs: 3, bestWave: 100, deaths: 0, bossKills: 0 }, ach: { c: { wins: 2, winsQuick: 1 }, done: {}, got: {} } }),
  p: base('p', { stats: { kills: 0, runs: 3, bestWave: 47, deaths: 0, bossKills: 0 } })
} }));
const db = require('../server/db');
db.load();

test('record : une victoire rapide ne compte plus comme la manche 100', () => {
  const r = db.userById('r');
  assert.strictEqual(r.stats.bestWave, 41, 'meilleure partie classique de l’historique (manche 42 perdue = 41 passées)');
  assert.ok(r.ach.done.bestWave_30, 'la manche 30 reste méritée');
  assert.ok(!r.ach.done.bestWave_60 && !r.ach.done.bestWave_90, 'succès 60 et 90 retirés');
  assert.ok(!r.ach.got.bestWave_60 && !r.ach.got.bestWave_90);
  const R = GD.ACHIEVEMENTS.filter((a) => a.id === 'bestWave_60' || a.id === 'bestWave_90');
  assert.strictEqual(r.gold, Math.max(0, 100 - R.reduce((n, a) => n + (a.reward.gold || 0), 0)), 'Grêlons repris sans descendre sous 0');
  assert.strictEqual(r.glacons, Math.max(0, 5 - R.reduce((n, a) => n + (a.reward.glacons || 0), 0)));
  assert.strictEqual(r.title, null, 'titre retiré');
  assert.ok(!r.wardrobe.own.t_legende && !r.wardrobe.eq.tenue && !r.wardrobe.presets[0].eq.tenue, 'Tenue de légende retirée');
  assert.ok(r.notifs.some((n) => /Correctif/.test(n.m)));
  require('../server/achievements').check(r);
  assert.ok(!r.ach.done.bestWave_60, 'pas redébloqué');
});

test('record : intact avec une victoire en classique, ou sans le bug ; jamais deux fois', () => {
  assert.strictEqual(db.userById('c').stats.bestWave, 100);
  assert.strictEqual(db.userById('p').stats.bestWave, 47);
  const r = db.userById('r');
  r.stats.bestWave = 100; // (ne devrait pas arriver, mais la migration ne repasse pas)
  db.saveNow(); db.load();
  assert.strictEqual(db.userById('r').stats.bestWave, 100);
  assert.ok(db.newUser('Neuf', 'h', 'player').bestWaveFixV1);
});

test('record : une partie rapide gagnée compte 35 manches', () => {
  const src = fs.readFileSync(path.join(__dirname, '../server/game/engine.js'), 'utf8');
  assert.ok(/won \? this\.maxWave\(\) : this\.run\.cleared/.test(src));
  assert.strictEqual(GD.MODES.quick.waves, 35);
});

test('parties rapides gagnées : 4 succès, chacun avec son cosmétique de la garde-robe', () => {
  const tiers = GD.ACHIEVEMENTS.filter((a) => a.stat === 'winsQuick');
  assert.deepStrictEqual(tiers.map((a) => a.goal), [1, 5, 15, 30]);
  for (const a of tiers) {
    const it = Object.values(GD.WARDROBE.ITEMS).filter((x) => x.ach === a.id);
    assert.strictEqual(it.length, 1, `${a.id} : un cosmétique`);
    assert.strictEqual(it[0].src, 'succes');
  }
  // un joueur qui a déjà gagné des parties rapides les débloque tout de suite
  const u = db.newUser('Rapide', 'h', 'player');
  require('../server/achievements').add(u, 'winsQuick', 5);
  require('../server/achievements').check(u, { silent: true });
  require('../server/wardrobe').sync(u);
  assert.ok(u.ach.done.winsQuick_1 && u.ach.done.winsQuick_5 && !u.ach.done.winsQuick_15);
  assert.ok(u.wardrobe.own.tr_eclair && u.wardrobe.own.t_blitz && !u.wardrobe.own.au_foudre);
});
