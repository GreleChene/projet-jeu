'use strict';
// Historique des morts de la défense de tour : coup fatal, liste de la partie, message du jeu dans la salle du Conseil
const test = require('node:test');
const assert = require('node:assert');
const { makeGame } = require('../tools/sim/lib');
const { createChat } = require('../server/chat');

test('mort d’un héros : coup fatal retenu, liste de la partie, rappel onHeroDeath', () => {
  const g = makeGame();
  const h = g.addBot({ cls: 'chevalier', level: 10 });
  g.startRun(1); g.phase = 'wave';
  const seen = [];
  g.onHeroDeath = (hero, d) => seen.push(d);
  const mob = { nid: 1, type: 'gobelin', hp: 100, maxHp: 100, x: h.x, y: h.y, size: 12, status: {} };
  h.armor = 0;
  g.damageHero(h, 1, null, false, mob); // un coup du gobelin…
  g.damageHero(h, h.maxHp * 10, null, true); // …puis un coup fatal sans source (poison) : le gobelin reste le dernier attaquant
  assert.ok(!h.alive);
  assert.strictEqual(g.run.deaths.length, 1);
  assert.deepStrictEqual([seen[0].n, seen[0].by, seen[0].bot], [h.name, 'Gobelin', true]);
  assert.strictEqual(g.publicRunInfo().deaths.length, 1);
  // une recrue des parties automatiques : pas de message dans la salle du Conseil
  const r = g.addBot({ cls: 'chevalier', level: 10 }); r.autoBot = true;
  g.damageHero(r, r.maxHp * 10, null, true);
  assert.ok(!r.alive);
  assert.strictEqual(seen.length, 1, 'mort d’une recrue : aucun rappel onHeroDeath');
});

test('salle du Conseil : message du jeu sans auteur', () => {
  const db = { data: {}, markDirty() {}, userById: () => null };
  const chat = createChat({ db, AC: { allow: () => true }, isAdmin: () => false, titleOf: () => null });
  const m = chat.system('💀 Manche 3 · Bob tombe au combat — coup fatal : Gobelin');
  assert.ok(m.sys && !m.uid && m.p === '');
  assert.strictEqual(chat.history().at(-1).x, m.x);
  assert.strictEqual(chat.mute(m.id), null, 'personne à rendre muet');
});
