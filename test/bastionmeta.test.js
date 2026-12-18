'use strict';
// Bastion : méta-progression (Runes, Forge du bastion)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
process.env.DATA_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jeu-meta-')), 'db.json');
const GD = require('../shared/constants');
const BS = require('../shared/bastion');
const bastion = require('../server/bastion');
const B = GD.BASTION;

const user = (gold = 1000) => ({ id: 'u1', pseudo: 'Testeur', cls: 'paladin', level: 5, xp: 0, gold, attrs: GD.emptyAttrs(), skills: {}, inventory: [], equip: {},
  stats: { kills: 0, runs: 0, bestWave: 0, deaths: 0, bossKills: 0 }, mini: { res: { pierre: 0, bois: 0, baies: 0 }, up: {} } });
// une case constructible au bord du chemin
function spot(G, t) {
  for (const [c, r] of G.path) for (const [dc, dr] of [[0, -1], [0, 1], [1, 0], [-1, 0]]) if (!BS.canBuild(G, t, c + dc, r + dr)) return [c + dc, r + dr];
  return null;
}

test('méta : données (coûts croissants, effets, Runes par manche)', () => {
  for (const [k, M] of Object.entries(B.META)) {
    assert.ok(M.name && M.icon && M.desc && M.max > 0 && M.per > 0, k);
    for (let l = 1; l < M.max; l++) assert.ok(GD.bastionMetaCost(k, l) >= GD.bastionMetaCost(k, l - 1), `${k} : coût croissant`);
    assert.strictEqual(GD.bastionMetaCost(k, M.max), null, `${k} : rien après le maximum`);
    assert.ok(GD.bastionMetaText(k, 1));
  }
  assert.strictEqual(GD.bastionMetaVal({ castleHp: 3 }, 'castleHp'), 3 * B.META.castleHp.per);
  assert.strictEqual(GD.bastionMetaVal({ castleHp: 999 }, 'castleHp'), B.META.castleHp.max * B.META.castleHp.per, 'borné au maximum');
  assert.strictEqual(GD.bastionRunes('champ', 1), B.RUNES.wave);
  assert.strictEqual(GD.bastionRunes('champ', 10), B.RUNES.wave + B.RUNES.boss, 'gardien');
  assert.strictEqual(GD.bastionRunes('champ', 30), B.RUNES.wave + B.RUNES.boss + B.RUNES.win, 'victoire');
  assert.strictEqual(GD.bastionRunes('champ', 30, true), B.RUNES.wave + B.RUNES.boss, 'pas de prime de victoire en mode infini');
  assert.ok(GD.bastionRunes('mine', 10) > GD.bastionRunes('foret', 10) && GD.bastionRunes('foret', 10) > GD.bastionRunes('champ', 10), 'zones plus dures = plus de Runes');
  for (const [r, H] of Object.entries(B.HARD)) {
    assert.ok(r === 'boss' || B.ROLES[r], r);
    for (const k of ['hp', 'spd', 'leak', 'atk']) assert.ok(H[k] >= 1 && H[k] <= 1.6, `${r}.${k} : monstres plus forts, pas démesurés`);
    assert.ok(H.hp > 1 && H.spd > 1 && H.leak > 1, `${r} : PV, vitesse et dégâts à la tour relevés`);
  }
  for (const r of Object.keys(B.ROLES)) assert.ok(B.HARD[r], `${r} : difficulté réglée`);
  assert.ok(B.META.calme.max * B.META.calme.per <= 0.15, 'le sceau d’apaisement ne baisse la difficulté que légèrement');
  assert.strictEqual(GD.bastionMetaText('calme', 2), '−4 %');
});

test('méta : effets dans la partie (tour principale, tours d’attaque, or, production, capacités) ', () => {
  const meta = { castleHp: 5, castleDmg: 4, archers: 3, rate: 2, range: 2, startGold: 2, waveGold: 5, prod: 4, abil: 2, inconnu: 9 };
  const G0 = BS.newGame('champ', 77), G = BS.newGame('champ', 77, [], null, meta);
  assert.ok(!G.meta.inconnu, 'clé inconnue ignorée');
  assert.strictEqual(BS.castleMax(G), Math.round(B.CASTLE.hp[0] * (1 + 5 * B.META.castleHp.per)));
  assert.strictEqual(G.castle.hp, BS.castleMax(G), 'la tour principale commence pleine');
  assert.strictEqual(G.res.or, G0.res.or + 2 * B.META.startGold.per, 'or de départ');
  assert.ok(Math.abs(BS.castleStats(G).dmg - BS.castleStats(G0).dmg * (1 + 4 * B.META.castleDmg.per)) < 1e-9);
  const [c, r] = spot(G, 'archers');
  assert.ok(!BS.act(G, ['b', 'archers', c, r]) && !BS.act(G0, ['b', 'archers', c, r]));
  const s = BS.stats(G, G.b[0]), s0 = BS.stats(G0, G0.b[0]);
  assert.ok(Math.abs(s.dmg - s0.dmg * (1 + 3 * B.META.archers.per)) < 1e-9, 'dégâts des archers');
  assert.ok(s.cd < s0.cd, 'vitesse d’attaque');
  assert.ok(Math.abs(s.range - s0.range - 2 * B.META.range.per) < 1e-9, 'portée');
  assert.ok(BS.income(G, 5).inc.or > BS.income(G0, 5).inc.or, 'or de fin de manche');
  assert.ok(Math.abs(BS.abilCd(G, 'pluie') - B.ABILITIES.pluie.cd * (1 - 2 * B.META.abil.per)) < 1e-9, 'recharge des capacités');
  // défi du jour : la Forge du jour remplace celle du joueur
  const D = GD.dailyDef('2026-12-05').bastion, DR = GD.dailyBastionRules(D);
  const Gd = BS.newGame(D.zone, D.seed, DR.plans, DR.rules, meta);
  assert.deepStrictEqual(Gd.meta, D.forge, 'Forge du jour, pas celle du joueur');
  const gm = BS.newGame(D.zone, D.seed), full = B.HARD_RAMP.full;
  assert.strictEqual(BS.hard(gm, 'blinde', 'hp', full), B.HARD.blinde.hp, 'difficulté relevée hors défi du jour');
  assert.strictEqual(BS.hard(Gd, 'blinde', 'hp', full), B.HARD.blinde.hp * (1 - BS.mv(Gd, 'calme')), 'défi du jour : même difficulté');
  // défi créé avant la Forge du jour (gardé dans la base) : ni Forge, ni difficulté relevée
  const old = { ...D }; delete old.forge;
  const OR = GD.dailyBastionRules(old), Go = BS.newGame(D.zone, D.seed, OR.plans, OR.rules, meta);
  assert.ok(!Go.meta);
  assert.strictEqual(BS.hard(Go, 'blinde', 'hp'), 1);
});

test('difficulté : PV, vitesse, dégâts à la tour et aux soldats selon le type de monstre ; le sceau d’apaisement l’adoucit', () => {
  const mob = (G, role) => { BS.launch(G); for (let i = 0; i < 400 && !G.W.mobs.some((m) => m.role === role); i++) BS.step(G); return G.W.mobs.find((m) => m.role === role); };
  const D = GD.dailyDef('2026-12-05').bastion, DR = GD.dailyBastionRules(D);
  const base = { ...DR.rules, wv: null, only: null, ban: null, castleHp: null, castleLvl: null, noClear: false, noAbil: false, noSell: false, waveGold: null, meta: null, hard: false }; // règles neutres = difficulté d'origine
  const mk = (rules, meta) => { const G = BS.newGame('champ', 31, [], rules, meta); G.wave = 0; return G; };
  const o = mob(mk(base), 'normal'), n = mob(mk(null), 'normal'), c = mob(mk(null, { calme: 5 }), 'normal');
  // manche 1 : la moitié du renforcement seulement (HARD_RAMP), tout à partir de la manche HARD_RAMP.full
  const R = BS.hardRamp(1), H = Object.fromEntries(Object.entries(B.HARD.normal).map(([q, v]) => [q, 1 + (v - 1) * R])), k = 1 - 5 * B.META.calme.per;
  assert.strictEqual(R, B.HARD_RAMP.from);
  // (PV arrondis : à 1 près, o.max étant lui-même arrondi)
  assert.ok(Math.abs(n.max - o.max * H.hp) <= 1, `PV : ${n.max} ≈ ${o.max * H.hp}`);
  assert.ok(Math.abs(n.spd - o.spd * H.spd) < 1e-9, 'vitesse');
  assert.strictEqual(n.leak, Math.round(o.leak * H.leak), 'dégâts à la tour principale');
  assert.ok(Math.abs(n.atk - o.atk * H.atk) < 1e-9, 'dégâts aux soldats et barricades');
  assert.ok(Math.abs(c.max - o.max * H.hp * k) <= 1, `sceau : PV ${c.max} ≈ ${o.max * H.hp * k}`);
  assert.ok(Math.abs(c.spd - o.spd * H.spd * k) < 1e-9, 'sceau : vitesse');
  assert.ok(c.max < n.max && c.max > o.max, 'adoucie, mais toujours plus dure qu’avant');
  // progression : de plus en plus dur jusqu'à la manche HARD_RAMP.full, puis tout le renforcement
  const G = mk(null);
  let prev = 0;
  for (let w = 1; w <= B.HARD_RAMP.full; w++) { const h = BS.hard(G, 'blinde', 'hp', w); assert.ok(h > prev, `manche ${w}`); prev = h; }
  assert.strictEqual(BS.hard(G, 'blinde', 'hp', B.HARD_RAMP.full), B.HARD.blinde.hp);
  assert.strictEqual(BS.hard(G, 'blinde', 'hp', 40), B.HARD.blinde.hp);
});

test('défi du jour : Forge du jour tirée par la graine, la même pour tous, dans le budget, utile à l’arsenal', () => {
  for (let i = 0; i < 40; i++) {
    const day = GD.dayOfNum(GD.dayNum('2026-12-05') + i), D = GD.dailyDef(day).bastion;
    assert.deepStrictEqual(GD.dailyDef(day).bastion.forge, D.forge, 'déterministe');
    let spent = 0;
    const types = D.arsenal.map((k) => k.split('/')[0]);
    for (const [k, l] of Object.entries(D.forge)) {
      const M = B.META[k];
      assert.ok(M && l >= 1 && l <= M.max, `${day} : ${k}`);
      if (M.dmg) assert.ok(types.includes(M.dmg), `${day} : ${k} seulement si la tour est dans l’arsenal`);
      for (let j = 0; j < l; j++) spent += GD.bastionMetaCost(k, j);
    }
    assert.ok(spent <= GD.DAILY.BASTION_FORGE && spent > GD.DAILY.BASTION_FORGE - 80, `${day} : budget utilisé (${spent})`);
  }
});

test('méta : la vague rejouée par le serveur (avec améliorations) donne exactement le même résultat', () => {
  const meta = Object.fromEntries(Object.entries(B.META).map(([k, M]) => [k, Math.ceil(M.max / 2)]));
  const G = BS.newGame('foret', 4242, [], null, meta);
  G.res = { or: 5000, bois: 2000, pierre: 2000 };
  let n = 0;
  for (const [c, r] of G.path.slice(2, 30)) for (const [dc, dr] of [[0, -1], [0, 1]]) if (n < 8 && !BS.act(G, ['b', n % 2 ? 'archers' : 'scierie', c + dc, r + dr])) n++;
  for (let w = 0; w < 6; w++) {
    BS.launch(G);
    const pre = BS.clone(G), used = [];
    while (G.phase === 'wave') {
      if (G.W.tick === 40 && G.castle.lvl >= 1) { if (!BS.useAbility(G, 'soin', 0, 0)) used.push(['soin', 0, 0, G.W.tick]); }
      BS.step(G);
    }
    BS.runWave(pre, used);
    assert.deepStrictEqual(pre, G, `manche ${w + 1} identique`);
    if (G.phase !== 'build') break;
  }
});

test('méta (serveur) : Runes à chaque manche, achat dans la Forge, figées au début de la partie, rien au défi du jour', () => {
  const u = user(), T = 1e12;
  const run = bastion.start(u, 'champ', { now: T, rnd: () => 0.5 });
  assert.ok(!run.G.meta, 'aucune amélioration au départ');
  run.G.castle.hp = 1e9;
  bastion.launch(u, T); bastion.endWave(u, { now: T + 600e3, rnd: () => 0.5 });
  assert.strictEqual(u.bastion.runes, GD.bastionRunes('champ', 1), 'Runes de la manche 1');
  run.G.wave = 9; run.G.castle.hp = 1e9; bastion.launch(u, T); bastion.endWave(u, { now: T + 1800e3, rnd: () => 0.5 });
  const got = GD.bastionRunes('champ', 1) + GD.bastionRunes('champ', 10);
  assert.strictEqual(u.bastion.runes, got, '+ gardien');
  assert.strictEqual(run.runes, got);
  assert.strictEqual(u.ach.c.bastionRunes, got, 'compteur du succès');
  // achat : trop cher, puis possible ; s'applique à la prochaine partie seulement
  u.bastion.runes = 5;
  assert.throws(() => bastion.buyMeta(u, 'castleHp'), /Il faut/);
  assert.throws(() => bastion.buyMeta(u, 'nimporte'), /inconnue/);
  u.bastion.runes = 1000;
  const r = bastion.buyMeta(u, 'castleHp');
  assert.deepStrictEqual([r.lvl, r.cost, r.live], [1, GD.bastionMetaCost('castleHp', 0), true]);
  assert.strictEqual(u.bastion.runes, 1000 - r.cost);
  assert.ok(!run.G.meta, 'la partie en cours ne change pas');
  assert.strictEqual(u.ach.c.bastionMeta, 1);
  bastion.act(u, 'abandon', { grantXp: () => 0 });
  assert.strictEqual(run.over.runes, got, 'récapitulatif de fin');
  bastion.act(u, 'close');
  const run2 = bastion.start(u, 'champ', { now: T + 9e6, rnd: () => 0.5 });
  assert.deepStrictEqual(run2.G.meta, { castleHp: 1 }, 'figées au début de la partie suivante');
  assert.strictEqual(bastion.publicState(u).meta.castleHp, 1);
  // jusqu'au maximum
  u.bastion.runes = 1e6;
  for (let i = 1; i < B.META.castleHp.max; i++) bastion.buyMeta(u, 'castleHp');
  assert.throws(() => bastion.buyMeta(u, 'castleHp'), /maximum/);
  bastion.act(u, 'abandon', { grantXp: () => 0 }); bastion.act(u, 'close');
  // défi du jour : la Forge du jour (pas celle du joueur), mais des Runes comme une partie normale
  const runes = u.bastion.runes, day = GD.parisDay(T + 9e6);
  const D = GD.dailyDef(day).bastion;
  const run3 = bastion.start(u, null, { now: T + 9e6, rnd: () => 0.5, daily: { ...D, day } });
  assert.deepStrictEqual(run3.G.meta, D.forge, 'Forge du jour, pas les améliorations du joueur');
  assert.ok(run3.G.rules.hard, 'même difficulté que le Bastion');
  run3.G.castle.hp = 1e9; bastion.launch(u, T + 9e6); bastion.endWave(u, { now: T + 9e6 + 600e3 });
  const won = GD.bastionRunes(D.zone, 1, false);
  assert.ok(won > 0);
  assert.strictEqual(u.bastion.runes, runes + won, 'Runes de la manche au défi du jour');
  assert.strictEqual(run3.runes, won);
});

test('méta : migration — les joueurs déjà avancés reçoivent des Runes pour leurs records et victoires', () => {
  const db = require('../server/db');
  const id = 'ancien';
  fs.writeFileSync(process.env.DATA_FILE, JSON.stringify({ users: { [id]: { id, pseudo: 'Ancien', pseudoLower: 'ancien', role: 'player',
    bastion: { best: { champ: 30, foret: 12 }, wins: { champ: 3 }, unlocked: [], games: 6, run: null } } } }));
  db.load();
  const v = db.userById(id);
  let want = 0;
  for (let w = 1; w <= 30; w++) want += GD.bastionRunes('champ', w);
  for (let w = 1; w <= 12; w++) want += GD.bastionRunes('foret', w);
  want += 2 * B.RUNES.win; // 2 autres victoires dans la clairière
  assert.strictEqual(v.bastion.runes, want);
  assert.strictEqual(v.ach.c.bastionRunes, want);
  assert.strictEqual(v.bastionMetaV1, true);
  db.saveNow(); db.load(); // une seule fois
  assert.strictEqual(db.userById(id).bastion.runes, want);
});
