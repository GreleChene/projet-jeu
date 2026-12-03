'use strict';
// Fiche publique d'un joueur (server/players.js)
const test = require('node:test');
const assert = require('node:assert');
const GD = require('../shared/constants');
const players = require('../server/players');

const A = GD.ACHIEVEMENTS.filter((a) => !a.hidden);
const secret = GD.ACHIEVEMENTS.find((a) => a.hidden);
const user = (pseudo, done, extra) => ({ id: 'u' + pseudo, pseudo, cls: 'guerrier', level: 12, gold: 98765, glacons: 7, twitch: 'compte_twitch', twitchName: 'compte_twitch', inventory: [], equip: {}, stats: { runs: 4, bestWave: 17, kills: 300 }, ach: { c: {}, done: Object.fromEntries(done.map((id, i) => [id, 1000 + i])) }, ...(extra || {}) });

test('succès rares : du plus rare au plus courant, secrets exclus, 6 au plus', () => {
  players.resetCache();
  const [a, b, c] = A;
  const me = user('Moi', [a.id, b.id, c.id, secret.id, ...A.slice(3, 12).map((x) => x.id)]);
  const others = [user('X', [a.id, b.id]), user('Y', [a.id]), user('Z', [a.id])];
  const all = [me, ...others];
  const rare = players.rareAchievements(me, all, 5000);
  assert.strictEqual(rare.length, players.RARE_N);
  assert.ok(!rare.some((r) => r.id === secret.id), 'un succès secret reste secret');
  for (let i = 1; i < rare.length; i++) assert.ok(rare[i].pct >= rare[i - 1].pct);
  assert.strictEqual(rare.find((r) => r.id === a.id), undefined, 'le plus courant (4/4) n’est pas dans les 6 plus rares');
  assert.strictEqual(rare[0].pct, 25);
});

test('rareté des succès : gardée une minute, recalculée ensuite ou si le nombre de joueurs change', () => {
  players.resetCache();
  const u1 = user('A', [A[0].id]), u2 = user('B', []);
  const r1 = players.achRarity([u1, u2], 0);
  assert.strictEqual(r1.has[A[0].id], 1);
  u2.ach.done[A[0].id] = 1;
  assert.strictEqual(players.achRarity([u1, u2], 30e3).has[A[0].id], 1, 'encore en cache');
  assert.strictEqual(players.achRarity([u1, u2], 61e3).has[A[0].id], 2, 'recalculé après une minute');
  assert.strictEqual(players.achRarity([u1, u2, user('C', [])], 62e3).n, 3, 'recalculé si un joueur arrive');
});

test('familier montré : le principal, sinon le plus rare puis le plus haut niveau', () => {
  const list = [{ id: 1, kind: 'k_loup', rarity: 1, level: 30 }, { id: 2, kind: 'araignee', rarity: 3, level: 2 }, { id: 3, kind: 'araignee', rarity: 3, level: 9 }];
  assert.strictEqual(players.petOf({ pets: { list: [] } }), null);
  const best = players.petOf({ pets: { list, main: null } });
  assert.deepStrictEqual([best.kind, best.level, best.main, best.count], ['araignee', 9, false, 3]);
  const main = players.petOf({ pets: { list, main: 1 } });
  assert.deepStrictEqual([main.kind, main.main, main.stage], ['k_loup', true, GD.petStage(30)]);
  assert.strictEqual(main.name, GD.petName('k_loup'));
});

test('fiche : records, apparence et rien de privé', () => {
  players.resetCache();
  const it = { uid: 'i1', t: 'rempart_head', r: 3, f: 2, a: [['x', 1]], price: 50 };
  const u = user('Fiche', [A[0].id], {
    inventory: [it], equip: { head: 'i1' },
    mini: { best: { mine: 14, foret: 3 } }, bastion: { best: { champ: 30 }, wins: { champ: 2, foret: 1 } },
    wardrobe: { eq: { tenue: 'pas_un_vrai_id' } }, createdAt: 123
  });
  const P = players.profile(u, [u], { inRun: true, admin: false });
  assert.strictEqual(P.pseudo, 'Fiche');
  assert.strictEqual(P.inRun, true);
  assert.deepStrictEqual(P.records.mini, { mine: 14, foret: 3, champ: 0 });
  assert.deepStrictEqual(P.records.bastion, { champ: 30, foret: 0, mine: 0 });
  assert.strictEqual(P.records.bastionWins, 3);
  assert.strictEqual(P.records.tour.bestWave, 17);
  assert.deepStrictEqual(P.gear.head, { t: it.t, r: 3, f: 2 });
  assert.deepStrictEqual(P.worn, [], 'un cosmétique inconnu n’est pas montré');
  const txt = JSON.stringify(P);
  for (const k of ['98765', 'compte_twitch', '"gold"', '"glacons"', '"inventory"', '"price"', '"uid"', '"id":"uFiche"']) assert.ok(!txt.includes(k), `rien de privé : ${k}`);
});
