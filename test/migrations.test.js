'use strict';
// Migrations de la base (comptes chargés depuis le fichier)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
process.env.DATA_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jeu-migr-')), 'db.json');
const db = require('../server/db');

test('mini-jeux v5 : « Flair » retiré, ses ressources rendues', () => {
  const id = 'flair';
  fs.writeFileSync(process.env.DATA_FILE, JSON.stringify({ users: { [id]: { id, pseudo: 'Flair', pseudoLower: 'flair', role: 'player', miniV1: true, miniV2: true, miniV3: true, miniV4: true,
    mini: { res: { pierre: 10, bois: 0, baies: 5 }, up: { luck_mine: 3, luck_champ: 1, bounty_mine: 2 }, best: {}, trophies: {}, energy: 3, energyAt: 0, run: null, weapons: { have: [], cur: 'epee' } } } } }));
  db.load();
  const u = db.userById(id);
  assert.strictEqual(u.mini.res.pierre, 10 + 80 + 128 + 205, 'trois niveaux de la caverne : 80 + 128 + 205');
  assert.strictEqual(u.mini.res.baies, 5 + 80);
  assert.strictEqual(u.mini.res.bois, 0);
  assert.deepStrictEqual(u.mini.up, { bounty_mine: 2 }, 'les autres améliorations restent');
  db.saveNow(); db.load();
  assert.strictEqual(db.userById(id).mini.res.pierre, 423, 'une seule fois');
});

test('Bêta Testeur : un œuf mystère en plus pour ceux qui avaient déjà récupéré la récompense (œuf ordinaire)', () => {
  const pets = require('../server/pets');
  const base = { role: 'player', miniV1: true, miniV2: true, miniV3: true, miniV4: true, miniV5: true };
  fs.writeFileSync(process.env.DATA_FILE, JSON.stringify({ users: {
    beta: { ...base, id: 'beta', pseudo: 'Beta', pseudoLower: 'beta', ach: { c: { betaTester: 1 }, done: { betaTester_1: 1 }, got: { betaTester_1: 1 } } },
    rien: { ...base, id: 'rien', pseudo: 'Rien', pseudoLower: 'rien' } } }));
  db.load();
  assert.deepStrictEqual(pets.ensure(db.userById('beta')).eggs.map((e) => !!e.mystery), [true]);
  assert.strictEqual(pets.ensure(db.userById('rien')).eggs.length, 0);
  db.saveNow(); db.load();
  assert.strictEqual(pets.ensure(db.userById('beta')).eggs.length, 1, 'une seule fois');
});
