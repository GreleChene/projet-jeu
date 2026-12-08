'use strict';
// Cadeau de la mise à jour des compétences d'armes : +2 énergies aux joueurs déjà inscrits, une seule fois
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jeu-cadeau-'));
process.env.DATA_FILE = path.join(dir, 'db.json');
const GD = require('../shared/constants');
// une base d'avant la mise à jour : un joueur à 1 énergie, un autre au maximum, sans le drapeau du cadeau
fs.writeFileSync(process.env.DATA_FILE, JSON.stringify({ users: {
  a: { id: 'a', pseudo: 'Ancien', pseudoLower: 'ancien', passHash: 'h', role: 'player', createdAt: 1, mini: { energy: 1, energyAt: Date.now() } },
  b: { id: 'b', pseudo: 'Plein', pseudoLower: 'plein', passHash: 'h', role: 'player', createdAt: 1, mini: { energy: GD.MINI.ENERGY_MAX, energyAt: Date.now() } }
} }));
const db = require('../server/db');
db.load();

test('cadeau : +2 énergies (au-delà du maximum) aux joueurs déjà inscrits, avec une notification', () => {
  const a = db.userById('a'), b = db.userById('b');
  assert.strictEqual(a.mini.energy, 3);
  assert.strictEqual(b.mini.energy, GD.MINI.ENERGY_MAX + 2, 'au-delà du maximum');
  assert.ok(a.energyGiftV1 && b.energyGiftV1);
  assert.ok(a.notifs.some((n) => /Cadeau/.test(n.m)), 'notification');
});

test('cadeau : jamais deux fois (rechargement, réinitialisation), pas pour un nouveau compte', () => {
  db.saveNow(); db.load(); // nouveau démarrage : la migration repasse sur la base enregistrée
  const a = db.userById('a'), b = db.userById('b');
  assert.strictEqual(a.mini.energy, 3, 'pas une seconde fois');
  assert.strictEqual(b.mini.energy, GD.MINI.ENERGY_MAX + 2);
  db.resetUser(a);
  assert.strictEqual(a.energyGiftV1, true, 'drapeau gardé à la réinitialisation');
  assert.ok(!(a.mini && a.mini.energy > GD.MINI.ENERGY_MAX), 'pas d’énergie en plus après la réinitialisation');
  const n = db.newUser('Nouveau', 'h', 'player');
  assert.ok(!(n.mini && n.mini.energy > GD.MINI.ENERGY_MAX), 'nouveau compte : rien en plus');
  assert.ok(!(n.notifs || []).some((x) => /Cadeau/.test(x.m)));
});
