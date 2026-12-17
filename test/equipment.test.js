'use strict';
// Équipement : équilibrage des raretés, effets secondaires, forge, fusion, recyclage, favoris, tenues,
// collection, butin des boss et effets des sets en bataille
const test = require('node:test');
const assert = require('node:assert');
const GD = require('../shared/constants');
const db = require('../server/db');
const ach = require('../server/achievements');
const Game = require('../server/game/engine');
const EQ = require('../server/equipment').create({ db, lockOf: (u, uid) => (u.lockedTest && u.lockedTest[uid]) || null, ach });

// rnd déterministe : renvoie les valeurs données, puis 0.5
const seq = (...v) => () => (v.length ? v.shift() : 0.5);
const user = (extra) => ({ id: 'u' + Math.random(), pseudo: 'Forgeron', cls: 'paladin', level: 20, gold: 10000, shards: 0, inventory: [], equip: {}, outfits: [], found: {}, ...(extra || {}) });
const item = (t, r, extra) => ({ uid: 'i' + Math.random(), t, r, a: [], ...(extra || {}) });

test('équilibrage : une rareté de plus donne toujours un objet plus puissant, quel que soit le modèle', () => {
  const bySlot = {};
  for (const [k, t] of Object.entries(GD.TEMPLATES)) if (!t.consumable && !t.jewel) (bySlot[t.slot] ||= []).push(k);
  for (const [slot, list] of Object.entries(bySlot)) {
    for (let r = 0; r < GD.RARITIES.length - 1; r++) {
      const strongest = Math.max(...list.map((k) => GD.itemPower({ t: k, r })));
      const weakest = Math.min(...list.map((k) => GD.itemPower({ t: k, r: r + 1 })));
      assert.ok(weakest > strongest, `${slot} : le plus faible des objets ${GD.RARITIES[r + 1].name} (${weakest}) > le plus fort des ${GD.RARITIES[r].name} (${strongest})`);
    }
    // les PV d'une armure ne varient pas trop d'un style à l'autre (moins qu'un écart de rareté)
    if (slot !== 'weapon') {
      const hp = list.filter((k) => !GD.TEMPLATES[k].boss).map((k) => GD.TEMPLATES[k].hp);
      assert.ok(Math.max(...hp) / Math.min(...hp) < 1.25, `${slot} : écart de PV entre styles < 25 %`);
    }
  }
  // armes : les dégâts d'une arme commune ne dépassent jamais ceux d'une arme peu commune
  const weapons = Object.keys(GD.TEMPLATES).filter((k) => GD.TEMPLATES[k].slot === 'weapon');
  const maxCommon = Math.max(...weapons.map((k) => GD.itemStats({ t: k, r: 0 }).dmg || 0));
  const minUncommon = Math.min(...weapons.map((k) => GD.itemStats({ t: k, r: 1 }).dmg || 0));
  assert.ok(minUncommon > maxCommon, 'dégâts des armes : peu commune > commune');
});

test('effets secondaires : nombre selon la rareté, bijoux, plafonds, forge', () => {
  assert.strictEqual(GD.rollAffixes('rempart_body', 0).length, 0, 'commun : aucun');
  assert.strictEqual(GD.rollAffixes('rempart_body', 2).length, 1, 'rare : 1');
  assert.strictEqual(GD.rollAffixes('rempart_body', 4).length, 2, 'légendaire : 2');
  assert.strictEqual(GD.rollAffixes('bijou_anneau', 0).length, 1, 'bijou commun : 1');
  assert.strictEqual(GD.rollAffixes('bijou_anneau', 5).length, 3, 'bijou mystique : 3');
  const a = GD.rollAffixes('bijou_amulette', 3);
  assert.strictEqual(new Set(a.map(([k]) => k)).size, a.length, 'jamais deux fois le même effet');
  // vol de vie plafonné, portée appliquée
  const gear = { jewel: { t: 'bijou_anneau', r: 5, a: [['leech', 0.5], ['range', 0.1]] } };
  const st = GD.computeStats({ cls: 'paladin', level: 20, gear, attrs: GD.emptyAttrs() });
  assert.strictEqual(st.mods.leech, GD.AFFIXES.leech.cap, 'vol de vie plafonné');
  const base = GD.computeStats({ cls: 'paladin', level: 20, gear: {}, attrs: GD.emptyAttrs() });
  assert.ok(st.range > base.range, 'portée augmentée');
  // forge : +15 % par niveau sur la seule ligne choisie
  const hp0 = GD.itemStats({ t: 'rempart_body', r: 0 });
  const f5 = GD.itemStats({ t: 'rempart_body', r: 0, f: 5, fs: { hp: 5 } });
  assert.ok(Math.abs(f5.hp - hp0.hp * 1.75) < 1e-3);
  assert.strictEqual(f5.armor, hp0.armor, 'les autres lignes ne bougent pas');
  assert.ok(Math.abs(GD.itemAffixes({ t: 'bijou_anneau', r: 0, f: 2, fs: { crit: 2 }, a: [['crit', 0.02]] })[0][1] - 0.026) < 1e-6);
  assert.deepStrictEqual(GD.forgeLines({ t: 'rempart_body', a: [['leech', 0.02]] }), ['hp', 'armor', 'leech']);
  assert.strictEqual(GD.itemName({ t: 'bijou_anneau', a: [['leech', 0.02]] }), 'Anneau du vampire');
});

test('réenchantement : 3 effets proposés (utiles à la classe d’abord), même qualité, forge gardée, une seule ligne, prix croissant', () => {
  // paladin : ni invocation… mais un ultime ; Paysan : ni l'un ni l'autre
  assert.ok(GD.affixUseless('summonHp', 'paladin') && !GD.affixUseless('ult', 'paladin'));
  assert.ok(GD.affixUseless('summonHp', 'habitant') && GD.affixUseless('ult', 'habitant'));
  assert.ok(!GD.affixUseless('summonHp', 'dompteur') && !GD.affixUseless('summonHp', 'eleveur') && !GD.affixUseless('crit', 'habitant'));
  const u = user({ shards: 1000 });
  // légendaire : PV des invocations en haut de sa fourchette (qualité 1), forgé 2 fois
  const top = GD.affixValue('rempart_body', 4, 'summonHp', 1);
  const it = item('rempart_body', 4, { a: [['harvest', GD.affixValue('rempart_body', 4, 'harvest', 0)], ['summonHp', top]], f: 2, fs: { summonHp: 2 } });
  u.inventory.push(it);
  const before = { g: u.gold, s: u.shards }, cost = GD.reenchantCost(it);
  assert.deepStrictEqual(cost, { gold: 250, shards: 15 });
  const r = EQ.reenchant(u, it.uid, 'summonHp');
  assert.strictEqual(before.g - u.gold, 250);
  assert.strictEqual(before.s - u.shards, 15);
  assert.strictEqual(r.choices.length, GD.REENCHANT.CHOICES);
  for (const [k, v] of r.choices) {
    assert.ok(!['harvest', 'summonHp'].includes(k), 'jamais un effet que l’objet a déjà');
    assert.ok(!GD.affixUseless(k, 'paladin'), 'les effets inutiles à la classe ne sont proposés qu’en dernier recours');
    assert.strictEqual(v, GD.affixValue('rempart_body', 4, k, 1), 'même qualité que l’ancien effet');
  }
  assert.throws(() => EQ.reenchant(u, it.uid, 'summonHp'), /déjà proposés/, 'un seul tirage en attente');
  const pick = r.choices[1][0];
  EQ.reenchantPick(u, it.uid, pick);
  assert.deepStrictEqual(it.a[1], r.choices[1]);
  assert.deepStrictEqual(it.fs, { [pick]: 2 }, 'la forge de la ligne passe au nouvel effet');
  assert.strictEqual(it.ro, undefined);
  assert.throws(() => EQ.reenchantPick(u, it.uid, pick), /Aucun effet/);
  // seule la ligne déjà réenchantée peut encore changer ; prix ×1,5
  assert.throws(() => EQ.reenchant(u, it.uid, 'harvest'), /seul l’effet/);
  assert.deepStrictEqual(GD.reenchantCost(it), { gold: 375, shards: 23 });
  const r2 = EQ.reenchant(u, it.uid, pick);
  assert.ok(r2.choices.every(([k]) => k !== pick && k !== 'harvest'));
  EQ.reenchantPick(u, it.uid, 'keep');
  assert.strictEqual(it.a[1][0], pick, 'garder l’ancien effet');
  assert.strictEqual(u.ach.c.reenchants, 2);
  // refus : objet en vente, effet absent, pas assez d'éclats ; l'offre en attente ne suit pas l'objet donné
  const it2 = item('rempart_body', 2, { a: [['crit', 0.02]] }); u.inventory.push(it2);
  assert.throws(() => EQ.reenchant(u, it2.uid, 'leech'), /effet secondaire/);
  u.lockedTest = { [it2.uid]: 'vente' };
  assert.throws(() => EQ.reenchant(u, it2.uid, 'crit'), /vente/);
  u.lockedTest = {};
  const poor = user({ shards: 0 }), it3 = item('rempart_body', 2, { a: [['crit', 0.02]] }); poor.inventory.push(it3);
  assert.throws(() => EQ.reenchant(poor, it3.uid, 'crit'), /éclats/);
  assert.strictEqual(it3.rn, undefined, 'rien n’est compté sans paiement');
  EQ.reenchant(u, it2.uid, 'crit');
  const other = user();
  db.giveItem(other, it2);
  assert.strictEqual(other.inventory[0].ro, undefined);
  assert.strictEqual(other.inventory[0].rl, 0, 'la ligne choisie et le prix suivent l’objet');
});

test('forge : coût en Grêlons et éclats, +5 au plus, succès', () => {
  const u = user({ shards: 1000 });
  const it = item('rempart_body', 2); u.inventory.push(it);
  for (let L = 1; L <= 5; L++) {
    const before = { g: u.gold, s: u.shards }, cost = GD.forgeCost(2, L);
    EQ.forge(u, it.uid, L <= 3 ? 'hp' : 'armor');
    assert.strictEqual(it.f, L);
    assert.strictEqual(before.g - u.gold, cost.gold);
    assert.strictEqual(before.s - u.shards, cost.shards);
  }
  assert.deepStrictEqual(it.fs, { hp: 3, armor: 2 });
  assert.throws(() => EQ.forge(u, it.uid, 'hp'), /maximal/);
  const it3 = item('rempart_body', 2); u.inventory.push(it3);
  assert.throws(() => EQ.forge(u, it3.uid, 'dmg'), /ligne/, 'une ligne absente de l’objet est refusée');
  assert.strictEqual(u.ach.c.forged5, 1);
  const poor = user({ shards: 0 }), it2 = item('rempart_body', 0); poor.inventory.push(it2);
  assert.throws(() => EQ.forge(poor, it2.uid, 'hp'), /éclats/);
});

test('forge : coût progressif (rang × niveau²), plus cher qu’avant', () => {
  assert.deepStrictEqual(GD.forgeCost(0, 1), { gold: 25, shards: 2 });
  assert.deepStrictEqual(GD.forgeCost(4, 5), { gold: 3125, shards: 50 });
  for (let r = 0; r < 5; r++) for (let L = 2; L <= 5; L++) {
    const a = GD.forgeCost(r, L - 1), c = GD.forgeCost(r, L);
    assert.ok(c.gold > a.gold && c.shards > a.shards, 'chaque niveau coûte plus que le précédent');
    assert.ok(c.gold > GD.forgeCost(Math.max(0, r - 1), L).gold || r === 0, 'une rareté plus haute coûte plus');
  }
  assert.strictEqual(GD.forgeShardsSpent(4, 5), [1, 2, 3, 4, 5].reduce((s, L) => s + GD.forgeCost(4, L).shards, 0));
});

test('sets à 6 pièces : un bijou par set, bonus à 2, 4 et 6 pièces', () => {
  for (const [sid, S] of Object.entries(GD.SETS)) {
    if (S.weaponOnly || S.jewel) continue;
    const list = GD.setTemplates(sid);
    assert.strictEqual(list.length, 6, `${sid} : 6 pièces`);
    const jewels = list.filter((k) => GD.TEMPLATES[k].slot === 'jewel');
    assert.strictEqual(jewels.length, 1, `${sid} : un bijou`);
    assert.ok(GD.TEMPLATES[jewels[0]].setJewel && GD.TEMPLATES[jewels[0]].jewel);
    assert.deepStrictEqual(Object.keys(S.bonus).map(Number), [2, 4, 6], `${sid} : bonus à 2, 4 et 6 pièces`);
    // nom fixe, sans statistiques
    assert.strictEqual(GD.itemName({ t: jewels[0], a: [['leech', 0.02]] }), GD.TEMPLATES[jewels[0]].name);
    assert.deepStrictEqual(GD.itemStats({ t: jewels[0], r: 4 }), {});
  }
  // 5 pièces ne suffisent pas pour le bonus à 6 ; le bijou du set le complète
  const gear = {};
  for (const k of GD.setTemplates('rempart')) gear[GD.TEMPLATES[k].slot] = { t: k, r: 0 };
  assert.ok(GD.setBonuses(gear).bonus.thorns > 0);
  delete gear.jewel;
  assert.ok(!GD.setBonuses(gear).bonus.thorns, 'pas de renvoi avec 5 pièces');
  gear.jewel = { t: 'bijou_anneau', r: 4 };
  assert.ok(!GD.setBonuses(gear).bonus.thorns, 'un bijou universel ne compte pas pour le set');
  // effets d'un bijou de set : comme ceux d'une armure (×1), ceux d'un bijou universel ×1,5
  const one = (t) => GD.rollAffixes(t, 2, seq(0, 0.5))[0][1];
  assert.ok(Math.abs(one('bijou_anneau') / one('rempart_jewel') - GD.JEWEL_AFFIX_MUL) < 1e-3);
  assert.strictEqual(GD.rollAffixes('rempart_jewel', 0, Math.random).length, 1);
  // collection : 6 pièces par set, succès de set complet porté seulement avec les 6
  const u = user();
  for (const k of GD.setTemplates('rempart')) { const it = item(k, 0); u.inventory.push(it); if (GD.TEMPLATES[k].slot !== 'jewel') u.equip[GD.TEMPLATES[k].slot] = it.uid; }
  assert.strictEqual(ach.value(u, 'fullSet'), 0);
  u.equip.jewel = u.inventory.find((x) => x.t === 'rempart_jewel').uid;
  assert.strictEqual(ach.value(u, 'fullSet'), 1);
});

test('fusion en série : objets tirés au hasard, jamais portés / favoris / en vente / dans une tenue ; arrêt sans objets ou Grêlons', () => {
  const u = user({ gold: 1000 });
  for (let i = 0; i < 10; i++) u.inventory.push(item('voyageur_head', 0));
  const keep = u.inventory.slice(0, 4);
  keep[0].fav = true; u.equip.head = keep[1].uid; u.lockedTest = { [keep[2].uid]: 'vente' }; u.outfits = [{ name: 'T', items: { legs: keep[3].uid } }];
  assert.strictEqual(EQ.seriesPool(u, 0).length, 6);
  const s = EQ.fuseSeries(u, 0, 10, () => 0.99); // tirage 0,99 : jamais d'échec → 2 fusions réussies, puis plus d'objets
  assert.strictEqual(s.results.length, 2);
  assert.ok(s.results.every((x) => x.ok && x.item.r === 1));
  assert.strictEqual(s.stop, 'objets');
  for (const k of keep) assert.ok(u.inventory.includes(k), 'les objets protégés sont gardés');
  assert.strictEqual(u.gold, 1000 - 2 * GD.FUSION.cost[1]);
  // arrêt faute de Grêlons ; bornes
  const poor = user({ gold: GD.FUSION.cost[1] });
  for (let i = 0; i < 9; i++) poor.inventory.push(item('voyageur_feet', 0));
  const p = EQ.fuseSeries(poor, 0, 3, () => 0.99);
  assert.strictEqual(p.results.length, 1); assert.strictEqual(p.stop, 'grelons');
  assert.throws(() => EQ.fuseSeries(poor, 4, 1), /ne se fusionne pas/);
  assert.throws(() => EQ.fuseSeries(user(), 0, 1), /au moins 3 objets/);
  const many = user({ gold: 1e6 });
  for (let i = 0; i < 300; i++) many.inventory.push(item('braise_legs', 0));
  assert.strictEqual(EQ.fuseSeries(many, 0, 999, () => 0.99).results.length, GD.FUSION.SERIES);
});

test('recyclage : Grêlons + éclats (moitié de la forge rendue), favoris protégés ; recyclage groupé', () => {
  const u = user();
  const a = item('voyageur_head', 0), b = item('voyageur_body', 1), c = item('voyageur_legs', 2), fav = item('givre_feet', 0, { fav: true });
  const worn = item('givre_body', 0), kept = item('braise_head', 1), forged = item('braise_body', 3, { f: 2 });
  u.inventory.push(a, b, c, fav, worn, kept, forged, item('memoire', 3));
  u.equip.body = worn.uid;
  u.outfits = [{ name: 'Test', items: { head: kept.uid } }];
  const g = EQ.recycle(u, forged.uid);
  assert.strictEqual(g.shards, GD.SHARDS[3] + Math.floor(GD.forgeShardsSpent(3, 2) / 2));
  assert.throws(() => EQ.recycle(u, fav.uid), /favoris/);
  assert.throws(() => EQ.recycle(u, worn.uid), /Retire/);
  assert.strictEqual(EQ.toggleFav(u, fav.uid), false, 'favori retiré');
  assert.strictEqual(EQ.toggleFav(u, fav.uid), true, 'favori remis');
  const shards = u.shards, r = EQ.recycleBulk(u, 1);
  assert.strictEqual(r.n, 2, 'seulement les communs / peu communs libres (pas le favori, le porté, la tenue, le rare, le parchemin)');
  assert.strictEqual(u.shards - shards, GD.SHARDS[0] + GD.SHARDS[1]);
  for (const x of [fav, worn, kept, c]) assert.ok(u.inventory.some((it) => it.uid === x.uid));
  assert.ok(u.inventory.some((it) => it.t === 'memoire'));
});

test('fusion : même rareté obligatoire, même set → même set, rareté +1, coût, échec qui détruit 1 ou 2 objets', () => {
  const u = user();
  const mk = (t, r) => { const it = item(t, r); u.inventory.push(it); return it; };
  const x = [mk('givre_head', 1), mk('givre_body', 1), mk('givre_feet', 1)];
  assert.throws(() => EQ.fuse(u, [x[0].uid, x[1].uid]), /3 objets/);
  const other = mk('braise_head', 2);
  assert.throws(() => EQ.fuse(u, [x[0].uid, x[1].uid, other.uid]), /même rareté/);
  const legs = [mk('givre_head', 4), mk('givre_body', 4), mk('givre_legs', 4)];
  assert.throws(() => EQ.fuse(u, legs.map((i) => i.uid)), /légendaires/);
  // réussite (rnd 0.99 > risque) : même set, rareté +1, coût payé
  const gold = u.gold;
  const ok = EQ.fuse(u, x.map((i) => i.uid), seq(0.99, 0.2, 0.5, 0.5, 0.5, 0.5));
  assert.ok(ok.ok);
  assert.strictEqual(ok.item.r, 2);
  assert.strictEqual(GD.TEMPLATES[ok.item.t].set, 'givre', 'même set');
  assert.strictEqual(gold - u.gold, GD.FUSION.cost[2]);
  assert.ok(!x.some((i) => u.inventory.some((it) => it.uid === i.uid)), 'les 3 objets ont disparu');
  assert.strictEqual(ok.item.a.length, GD.AFFIX_COUNT ? 1 : 1, 'effets secondaires tirés');
  assert.strictEqual(u.ach.c.fusions, 1);
  assert.ok(u.found[ok.item.t] >= 2, 'collection à jour');
  // échec : rnd 0 → échec, puis 0.7 → 2 objets perdus
  const y = [mk('voyageur_head', 0), mk('braise_body', 0), mk('givre_legs', 0)];
  const ko = EQ.fuse(u, y.map((i) => i.uid), seq(0, 0.7, 0, 0));
  assert.strictEqual(ko.ok, false);
  assert.strictEqual(ko.lost.length, 2);
  assert.strictEqual(y.filter((i) => u.inventory.some((it) => it.uid === i.uid)).length, 1, 'un objet est rendu');
  // objets différents (sets différents) : objet au hasard, jamais de set de boss
  for (let i = 0; i < 20; i++) {
    const z = [mk('voyageur_head', 0), mk('braise_body', 0), mk('givre_legs', 0)];
    const res = EQ.fuse(u, z.map((it) => it.uid), seq(0.99));
    if (res.ok) assert.ok(!GD.TEMPLATES[res.item.t].boss && res.item.r === 1);
  }
});

test('tenues enregistrées : enregistrer, porter (objets manquants comptés), supprimer', () => {
  const u = user();
  const h = item('rempart_head', 0), b = item('rempart_body', 0), w = item('rempart_weapon', 0);
  u.inventory.push(h, b, w);
  u.equip = { head: h.uid, body: b.uid };
  EQ.outfit(u, 'save', 0, 'Tank');
  u.equip = { weapon: w.uid };
  u.inventory = u.inventory.filter((x) => x !== b); // un objet a été vendu
  const r = EQ.outfit(u, 'wear', 0);
  assert.strictEqual(r.missing, 1);
  assert.deepStrictEqual(u.equip, { head: h.uid });
  assert.strictEqual(u.outfits[0].name, 'Tank');
  EQ.outfit(u, 'delete', 0);
  assert.throws(() => EQ.outfit(u, 'wear', 0), /vide/);
  assert.throws(() => EQ.outfit(u, 'save', 3), /inconnue/);
});

test('collection et sets de boss : butin des boss, collection, succès', () => {
  for (const era of Object.keys(GD.BOSS_LOOT.SETS)) {
    const it = GD.rollBossItem(era, Math.random);
    assert.strictEqual(GD.TEMPLATES[it.t].set, GD.BOSS_LOOT.SETS[era]);
    assert.ok(GD.TEMPLATES[it.t].boss);
  }
  // les glaçons ne donnent jamais de pièce de boss
  for (let i = 0; i < 300; i++) assert.ok(!GD.TEMPLATES[EQ.rollItem('paladin').t].boss);
  // collection : toutes les pièces d'un set trouvées → succès
  const u = user();
  for (const t of GD.setTemplates('hiver')) db.giveItem(u, item(t, 0));
  assert.strictEqual(ach.value(u, 'col_hiver'), GD.setSize('hiver'));
  ach.check(u, { silent: true });
  assert.ok(u.ach.done[`col_hiver_${GD.setSize('hiver')}`]);
  assert.strictEqual(ach.value(u, 'colTotal'), GD.setSize('hiver'));
});

function makeGame(users = {}) {
  const fake = { data: { settings: {} }, markDirty() {}, userById: (id) => users[id] || null, syncAttrPoints() {}, gearOf: (u) => db.gearOf(u), giveItem: db.giveItem };
  return new Game(fake, { to: () => ({ emit() {} }), sockets: { sockets: new Map() } });
}

test('butin des boss en bataille : versé en fin de partie dans l’inventaire', () => {
  const u = { id: 'p1', pseudo: 'Pilleur', cls: 'paladin', level: 20, xp: 0, gold: 0, glacons: 0, look: GD.randomLook(), ai: { ...GD.DEFAULT_AI }, attrs: GD.emptyAttrs(), skills: {}, house: {}, inventory: [], equip: {}, found: {}, stats: { kills: 0, bossKills: 0, deaths: 0, runs: 0, bestWave: 0 } };
  const g = makeGame({ p1: u });
  g.startRun(1);
  const h = g.joinUser(u);
  const old = GD.BOSS_LOOT.CHANCE;
  GD.BOSS_LOOT.CHANCE = 1;
  try {
    g.run.wave = 10; g.mobs = []; g.run.queue = []; g.run.bossPending = []; g.phase = 'wave';
    g.waveCleared();
  } finally { GD.BOSS_LOOT.CHANCE = old; }
  assert.ok(h.runItems.length >= 1, 'pièce gagnée pendant la partie');
  assert.strictEqual(u.inventory.length, 0, 'rien avant la fin de la partie');
  const res = g.payout(h);
  assert.ok(u.inventory.length >= 1 && GD.TEMPLATES[u.inventory[0].t].boss, 'pièce de boss dans l’inventaire');
  assert.ok(res.items.length >= 1);
  assert.ok(u.ach.c.bossItems >= 1);
});

test('effets en bataille : vol de vie, dégâts aux boss, renvoi, second souffle, invisibilité, explosion de magma', () => {
  const g = makeGame();
  const h = g.addBot({ cls: 'chevalier', level: 20 }); // pas de parade (le paladin annule 15 % des coups, sans renvoi)
  g.startRun(1); g.phase = 'wave';
  const mob = (boss) => ({ nid: 999, type: 'gobelin', hp: 1000, maxHp: 1000, x: h.x + 20, y: h.y, size: 12, status: {}, boss });
  // vol de vie (effet secondaire, toutes classes)
  h.mods = { leech: 0.1 }; h.hp = 10;
  const m = mob(false); g.mobs = [m];
  g.damageMob(m, 100, h);
  assert.ok(Math.abs(h.hp - 20) < 1e-6, 'vol de vie : +10 % des dégâts');
  // dégâts aux boss
  h.mods = { bossDmg: 0.5 };
  const b = mob(true); g.mobs = [b];
  g.damageMob(b, 100, h);
  assert.strictEqual(b.hp, 850);
  // renvoi des dégâts (Rempart)
  h.mods = { thorns: 0.5 }; h.hp = h.maxHp; h.armor = 0;
  const att = mob(false); g.mobs = [att];
  g.damageHero(h, 40, null, false, att);
  assert.ok(att.hp < 1000, 'l’attaquant prend des dégâts');
  // second souffle (Voyageur) : une fois par manche, même sur un coup mortel
  h.mods = { secondWind: 0.3 }; h.hp = h.maxHp; h.windUsed = false; h.alive = true;
  g.damageHero(h, h.maxHp * 2, null, true);
  assert.ok(h.alive && h.hp > 0, 'sauvé par le second souffle');
  g.damageHero(h, h.maxHp * 2, null, true);
  assert.ok(!h.alive, 'pas deux fois dans la même manche');
  // invisibilité (Lame-nuit) et explosion de magma (sans réaction en chaîne)
  const k = g.addBot({ cls: 'paladin', level: 20 });
  k.mods = { killStealth: 2, magmaKill: 0.4 }; k.dmg = 50; k.buffs.stealth = 0;
  const near = [mob(false), mob(false)].map((x, i) => ({ ...x, nid: 1000 + i, hp: 10, maxHp: 10, x: k.x + 10 + i, y: k.y }));
  const target = { ...mob(false), nid: 1100, hp: 5, maxHp: 5, x: k.x, y: k.y };
  g.mobs = [target, ...near];
  g.mobHash.build(g.mobs);
  g.damageMob(target, 10, k);
  assert.ok(k.buffs.stealth >= 2, 'invisible après l’élimination');
  assert.ok(near.every((x) => x.hp <= 0), 'les monstres proches sont pris dans l’explosion');
});
