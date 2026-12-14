'use strict';
// Bastion : rééquilibrage (difficulté progressive, surcoût des exemplaires, plafond de l'économie, réparation limitée,
// capacités selon les PV des monstres, niveaux 5 et 6, gardiens plus lents)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
process.env.DATA_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jeu-equilibre-')), 'db.json');
const GD = require('../shared/constants');
const BS = require('../shared/bastion');
const bastion = require('../server/bastion');
const sim = require('../tools/sim/bastion');
const B = GD.BASTION;

const user = (gold = 1000) => ({ id: 'u1', pseudo: 'Testeur', cls: 'paladin', level: 5, xp: 0, gold, attrs: GD.emptyAttrs(), skills: {}, inventory: [], equip: {},
  stats: { kills: 0, runs: 0, bestWave: 0, deaths: 0, bossKills: 0 }, mini: { res: { pierre: 0, bois: 0, baies: 0 }, up: {} } });
// une partie riche (tous les plans), pour tester les règles sans se soucier des ressources
const rich = (zone = 'champ', seed = 1234, meta) => { const G = BS.newGame(zone, seed, GD.bastionPlanKeys(), null, meta); G.res = { or: 99999, bois: 9999, pierre: 9999 }; return G; };
// cases où ce bâtiment peut se construire (les plus proches du chemin d'abord)
function free(G, t) {
  const out = [];
  for (const [c, r] of G.path) for (const [dc, dr] of [[0, -1], [0, 1], [1, 0], [-1, 0], [0, -2], [0, 2], [2, 0], [-2, 0]]) {
    const cc = c + dc, rr = r + dr;
    if (!BS.canBuild(G, t, cc, rr) && !out.some(([a, b]) => a === cc && b === rr)) out.push([cc, rr]);
  }
  for (let r = 0; r < B.ROWS; r++) for (let c = 0; c < B.COLS; c++) if (!BS.canBuild(G, t, c, r) && !out.some(([a, b]) => a === c && b === r)) out.push([c, r]);
  return out;
}
const build = (G, t) => { const at = free(G, t)[0]; assert.ok(at, `place pour ${t}`); assert.strictEqual(BS.act(G, ['b', t, at[0], at[1]]), null); return G.b[G.b.length - 1]; };
const spent = (G, fn) => { const r0 = { ...G.res }; fn(); return Object.fromEntries(Object.keys(r0).map((k) => [k, r0[k] - G.res[k]]).filter(([, n]) => n)); };
const scale = (cost, k) => Object.fromEntries(Object.entries(cost).map(([r, n]) => [r, Math.round(n * k)]));

test('équilibrage : chaque exemplaire en plus coûte plus cher (+10 % par tour d’attaque, +30 % production et richesse), la Forge réduit le surcoût', () => {
  const G = rich();
  G.castle.lvl = 5; // place et plafond
  const arch = GD.bastionCost('archers', 1), mar = GD.bastionCost('marche', 1);
  for (let n = 0; n < 4; n++) {
    assert.deepStrictEqual(BS.buildCost(G, 'archers'), scale(arch, 1 + 0.1 * n), `archers n° ${n + 1}`);
    assert.deepStrictEqual(spent(G, () => build(G, 'archers')), scale(arch, 1 + 0.1 * n));
  }
  for (let n = 0; n < 3; n++) assert.deepStrictEqual(spent(G, () => build(G, 'marche')), scale(mar, 1 + 0.3 * n), `marché n° ${n + 1}`);
  // un autre type de tour d'attaque ne paie pas le surcoût des archers
  assert.deepStrictEqual(BS.buildCost(G, 'catapulte'), GD.bastionCost('catapulte', 1));
  // vente juste après : tout ce qui a été payé est rendu (surcoût compris), et le suivant redevient moins cher
  const last = G.b[G.b.length - 1];
  assert.deepStrictEqual(BS.sellValue(last), scale(mar, 1.6));
  assert.strictEqual(BS.act(G, ['x', last.id]), null);
  assert.deepStrictEqual(BS.buildCost(G, 'marche'), scale(mar, 1.6));
  // Forge : « Ateliers d’armes » au maximum = plus aucun surcoût ; « Urbanisme » au maximum = +10 % par exemplaire
  const M = rich('champ', 1234, { atkCost: B.META.atkCost.max, ecoCost: B.META.ecoCost.max });
  M.castle.lvl = 5;
  assert.strictEqual(BS.extraOf(M, 'archers'), 0);
  assert.strictEqual(BS.extraOf(M, 'marche'), 0.1);
  for (let n = 0; n < 3; n++) { assert.deepStrictEqual(spent(M, () => build(M, 'archers')), arch); }
  for (let n = 0; n < 3; n++) assert.deepStrictEqual(spent(M, () => build(M, 'marche')), scale(mar, 1 + 0.1 * n));
  assert.match(GD.bastionMetaText('atkCost', B.META.atkCost.max), /\+0 %/);
  assert.match(GD.bastionMetaText('ecoCost', B.META.ecoCost.max), /\+10 %/);
});

test('équilibrage : production et richesse plafonnées au niveau de la tour principale + 5 par type', () => {
  const G = rich('foret', 777);
  G.castle.lvl = 3; // territoire assez grand
  const cap = G.castle.lvl + B.ECO_CAP;
  assert.strictEqual(BS.capOf(G, 'scierie'), cap);
  assert.strictEqual(BS.capOf(G, 'banque'), cap);
  assert.strictEqual(BS.capOf(G, 'archers'), null, 'pas de plafond pour les tours d’attaque');
  for (let i = 0; i < cap; i++) build(G, 'scierie');
  const at = free(G, 'archers')[0];
  assert.match(BS.canBuild(G, 'scierie', at[0], at[1]), new RegExp(`Au plus ${cap} `));
  assert.strictEqual(BS.canBuild(G, 'carriere', at[0], at[1]), null, 'chaque type a son propre plafond');
  assert.strictEqual(BS.act(G, ['c']), null);
  assert.strictEqual(BS.canBuild(G, 'scierie', at[0], at[1]), null, 'tour principale améliorée : un de plus');
});

test('équilibrage : réparation limitée à 4 par entracte, ×1,2 à chaque fois, +3 pierre par manche', () => {
  const G = rich();
  G.castle.lvl = B.CASTLE.hp.length; // la tour principale tient seule la vague
  G.wave = 5; G.castle.hp = 50;
  const R = B.CASTLE.repair, costs = [];
  for (let i = 0; i < R.max; i++) {
    const c = BS.repairCost(G);
    costs.push(c.pierre);
    assert.deepStrictEqual(spent(G, () => assert.strictEqual(BS.act(G, ['r']), null)), c);
  }
  assert.deepStrictEqual(costs, [30, 36, 43, 52], '(15 + 3 × 5) × 1,2 à chaque réparation');
  assert.strictEqual(G.castle.hp, 50 + R.max * R.hp);
  assert.match(BS.act(G, ['r']), /Déjà 4 réparations/);
  // après la manche : de nouveau possible, au prix de la manche suivante
  BS.launch(G);
  while (G.phase === 'wave') BS.step(G);
  assert.strictEqual(G.phase, 'build'); assert.strictEqual(G.wave, 6);
  assert.strictEqual(G.rep, 0);
  G.castle.hp = 50;
  assert.deepStrictEqual(BS.repairCost(G), { pierre: 15 + 3 * 6 });
  G.castle.hp = BS.castleMax(G);
  assert.match(BS.repairError(G), /intacte/);
  G.castle.hp = 1; G.res.pierre = 0;
  assert.match(BS.act(G, ['r']), /pierre/);
});

test('équilibrage : niveaux 2 et 3 bien plus forts, spécialisation = niveau 4, puis niveaux 5 et 6 ; sans plan, niveau 3 au plus', () => {
  assert.deepStrictEqual(B.BUILDINGS.archers.lv.map((l) => l.dmg), [6, 14, 28]);
  const G = rich();
  G.castle.lvl = 1;
  const b = build(G, 'archers');
  assert.strictEqual(BS.act(G, ['u', b.id]), null);
  assert.match(BS.act(G, ['u', b.id]), /tour principale \(niveau 2\)/);
  G.castle.lvl = 3;
  assert.strictEqual(BS.act(G, ['u', b.id]), null);
  assert.match(BS.act(G, ['u', b.id]), /spécialisation/);
  assert.deepStrictEqual(spent(G, () => assert.strictEqual(BS.act(G, ['s', b.id, 'elite']), null)), GD.bastionCost('archers', 4));
  assert.strictEqual(b.lvl, 4); assert.strictEqual(b.spec, 'elite');
  const s4 = BS.stats(G, b);
  assert.match(BS.act(G, ['u', b.id]), new RegExp(`tour principale \\(niveau ${BS.castleLvlFor(5)}\\)`));
  G.castle.lvl = BS.castleLvlFor(5);
  assert.deepStrictEqual(spent(G, () => assert.strictEqual(BS.act(G, ['u', b.id]), null)), scale(GD.bastionCost('archers', 4), B.HIGH.cost[0]));
  assert.strictEqual(b.lvl, 5);
  assert.ok(Math.abs(BS.stats(G, b).dmg - s4.dmg * B.HIGH.mul[0]) < 1e-9, 'niveau 5 : dégâts × 1,5');
  assert.ok(BS.stats(G, b).range > s4.range);
  G.castle.lvl = BS.castleLvlFor(6);
  assert.strictEqual(BS.act(G, ['u', b.id]), null);
  assert.strictEqual(b.lvl, 6);
  assert.ok(Math.abs(BS.stats(G, b).dmg - s4.dmg * B.HIGH.mul[1]) < 1e-9, 'niveau 6 : dégâts × 2,1');
  assert.match(BS.act(G, ['u', b.id]), /maximum/);
  // production : les niveaux 5 et 6 produisent plus
  const sc = build(G, 'scierie');
  for (let i = 0; i < 2; i++) BS.act(G, ['u', sc.id]);
  BS.act(G, ['s', sc.id, 'bucherons']);
  const p4 = BS.stats(G, sc).prod.bois;
  BS.act(G, ['u', sc.id]); BS.act(G, ['u', sc.id]);
  assert.strictEqual(sc.lvl, 6);
  assert.ok(BS.stats(G, sc).prod.bois > p4 * 1.9, 'scierie niveau 6');
  // sans plan de spécialisation : bloqué au niveau 3
  const N = BS.newGame('champ', 1234, []);
  N.res = { or: 99999, bois: 9999, pierre: 9999 }; N.castle.lvl = 10;
  const a = build(N, 'archers');
  BS.act(N, ['u', a.id]); BS.act(N, ['u', a.id]);
  assert.strictEqual(a.lvl, 3);
  assert.match(BS.act(N, ['u', a.id]), /spécialisation/);
  for (const sp of Object.keys(B.BUILDINGS.archers.specs)) assert.match(BS.specError(N, a, sp), /Plan à trouver/);
  // coûts des niveaux
  assert.strictEqual(GD.bastionCost('archers', 7), null);
  assert.deepStrictEqual(GD.bastionCost('archers', 6), scale(B.BUILDINGS.archers.specCost, B.HIGH.cost[1]));
});

test('équilibrage : tour principale à 10 niveaux, une capacité tous les 2 niveaux, soin d’urgence par la Forge', () => {
  assert.strictEqual(B.CASTLE.hp.length, 10);
  for (const k of ['hp', 'dmg', 'range', 'territory', 'bldgMax']) assert.strictEqual(B.CASTLE[k].length, 10, k);
  assert.strictEqual(B.CASTLE.cost.length, 10);
  for (let i = 1; i < 10; i++) { assert.ok(B.CASTLE.hp[i] > B.CASTLE.hp[i - 1] && B.CASTLE.dmg[i] > B.CASTLE.dmg[i - 1], `niveau ${i + 1}`); assert.ok(i === 1 || B.CASTLE.cost[i].or > B.CASTLE.cost[i - 1].or); }
  assert.deepStrictEqual(Object.values(B.ABILITIES).filter((a) => !a.meta).map((a) => a.level), [2, 4, 6, 8, 10]);
  const G = rich();
  G.res.or = 1e7; G.res.bois = 1e6; G.res.pierre = 1e6;
  for (let l = 1; l < 10; l++) assert.strictEqual(BS.act(G, ['c']), null, `niveau ${l + 1}`);
  assert.match(BS.act(G, ['c']), /maximum/);
  // soin d'urgence : seulement avec l'Infirmerie (2 % des PV par niveau, 20 % au maximum)
  assert.strictEqual(B.META.soin.per * B.META.soin.max, 0.2);
  assert.match(GD.bastionMetaText('soin', 10), /20 %/);
});

test('équilibrage : capacités selon les PV d’un monstre normal de la manche (Pluie 40 %, Colère 100 %), sans le renforcement infini', () => {
  const G = BS.newGame('foret', 5);
  G.wave = 9; BS.launch(G);
  let m = null;
  for (let i = 0; i < 2000 && !m; i++) { BS.step(G); m = G.W.mobs.find((x) => x.role === 'normal' && BS.inside(Math.floor(x.x), Math.floor(x.y))); }
  assert.ok(m, 'un monstre normal');
  assert.strictEqual(m.max, Math.round(BS.normalHp(G, 10)), 'normalHp = PV d’un monstre normal de la manche');
  assert.ok(Math.abs(BS.abilDmg(G, 'pluie') - 0.4 * BS.normalHp(G, 10)) < 1e-9);
  assert.ok(Math.abs(BS.abilDmg(G, 'colere') - BS.normalHp(G, 10)) < 1e-9);
  assert.strictEqual(BS.abilDmg(G, 'gel'), 0);
  // la Colère frappe vraiment de ce montant (magique : l'armure ne compte pas)
  G.castle.lvl = 10;
  const hp0 = m.hp;
  assert.strictEqual(BS.useAbility(G, 'colere', Math.floor(m.x), Math.floor(m.y)), null);
  assert.ok(m.hp <= 0 || Math.abs(hp0 - m.hp - BS.abilDmg(G, 'colere')) < 1e-6, 'un monstre normal sans soin meurt d’une Colère');
  // la Forge (« Baliste royale ») renforce aussi les capacités
  const F = BS.newGame('foret', 5, [], null, { castleDmg: 4 });
  F.wave = 9;
  assert.ok(Math.abs(BS.abilDmg(F, 'pluie') - 0.4 * BS.normalHp(F, 10) * (1 + 4 * B.META.castleDmg.per)) < 1e-9);
  // les dégâts suivent la manche : bien plus forts à la manche 25 qu'à la manche 5
  const at = (w) => { const H = BS.newGame('foret', 5); H.wave = w - 1; return BS.abilDmg(H, 'pluie'); };
  assert.ok(at(25) > at(5) * 3);
  // mode infini : les monstres gagnent × (1 + hpExp) par manche après SCALE.expFrom, pas les capacités
  const I = BS.newGame('foret', 5); I.wave = 44;
  assert.ok(BS.normalHp(I, 45) > BS.normalHp(I, 45, true) * 2);
  assert.ok(Math.abs(BS.abilDmg(I, 'pluie') - 0.4 * BS.normalHp(I, 45, true)) < 1e-9);
});

test('équilibrage : cor de guerre (tirs 50 % plus rapides pendant 8 s), vague rejouée à l’identique', () => {
  const G = rich('champ', 4321);
  G.castle.lvl = 10; G.wave = 24;
  for (let i = 0; i < 3; i++) build(G, 'archers');
  BS.launch(G);
  // attendre que des monstres soient à portée de la tour principale
  const cs = BS.castleStats(G), cx = G.castle.c + 1, cy = G.castle.r + 1;
  for (let i = 0; i < 4000 && !G.W.mobs.some((m) => (m.x - cx) ** 2 + (m.y - cy) ** 2 <= cs.range * cs.range * 0.5); i++) BS.step(G);
  const A = BS.clone(G), H = BS.clone(G);
  assert.strictEqual(BS.useAbility(H, 'cor', 0, 0), null);
  const shots = (S) => { let n = 0; const ev = []; for (let i = 0; i < Math.round(B.ABILITIES.cor.dur / BS.DT); i++) { ev.length = 0; BS.step(S, ev); n += ev.filter((e) => e[0] === 'shot').length; } return n; };
  const n0 = shots(A), n1 = shots(H);
  assert.ok(n1 > n0 * 1.25, `plus de tirs avec le cor (${n1} contre ${n0})`);
  // rejeu (serveur) avec toutes les capacités : même résultat
  const R = rich('mine', 99);
  R.castle.lvl = 10; R.wave = 19; R.castle.hp = 200;
  for (let i = 0; i < 4; i++) build(R, i % 2 ? 'mage' : 'archers');
  BS.launch(R);
  const pre = BS.clone(R), used = [];
  const want = { 60: 'cor', 120: 'pluie', 200: 'colere', 260: 'gel', 300: 'reparation' };
  while (R.phase === 'wave') {
    const id = want[R.W.tick];
    if (id) { const m = R.W.mobs[0], c = m ? Math.floor(m.x) : 5, r = m ? Math.floor(m.y) : 5; if (!BS.useAbility(R, id, c, r)) used.push([id, c, r, R.W.tick]); }
    BS.step(R);
  }
  assert.ok(used.length >= 4, `capacités utilisées : ${used.map((u) => u[0]).join(', ')}`);
  BS.runWave(pre, used);
  assert.deepStrictEqual(pre, R);
});

test('équilibrage : PV des monstres doux au début, plus raides après la manche 15, encore plus en mode infini ; gardiens battables', () => {
  const G = BS.newGame('champ', 1);
  const hp = (w) => BS.normalHp(G, w);
  // gain moyen par manche : plus fort après la manche 15, puis encore plus en mode infini
  const d1 = (hp(10) - hp(1)) / 9, d2 = (hp(25) - hp(16)) / 9, d3 = (hp(45) - hp(36)) / 9;
  assert.ok(d2 > d1 * 3 && d3 > d2 * 3, `${d1.toFixed(1)} → ${d2.toFixed(1)} → ${d3.toFixed(1)}`);
  // début plus facile qu'avant (ancienne courbe : 1 + 0,13 x + 0,0068 x², durcissement complet dès la manche 1)
  const old = (w) => 30 * (1 + 0.13 * (w - 1) + 0.0068 * (w - 1) ** 2) * B.ZONES.champ.hp * B.HARD.normal.hp;
  for (const w of [1, 3, 5, 8]) assert.ok(hp(w) < old(w), `manche ${w} : ${hp(w).toFixed(0)} < ${old(w).toFixed(0)}`);
  // gardiens : −40 % de PV, moitié moins vite, ×1,5 de dégâts à la tour principale (par rapport à avant)
  const before = { araignee_reine: [380, 0.55, 20], golem_ancien: [800, 0.4, 35], abomination: [1000, 0.45, 50] };
  for (const [k, [h, s, l]] of Object.entries(before)) {
    assert.strictEqual(B.BOSSES[k].hp, Math.round(h * 0.6), `${k} : PV`);
    assert.ok(Math.abs(B.BOSSES[k].spd - s / 2) < 1e-9, `${k} : vitesse`);
    assert.strictEqual(B.BOSSES[k].leak, Math.round(l * 1.5), `${k} : dégâts à la tour`);
  }
  // le phénix noir vole droit vers la tour (trajet bien plus court que le chemin) : −60 % de PV, cinq fois moins vite,
  // puis (retour joueur) vitesse −35 % et renaissance à 35 % ; un avertissement l'annonce
  const P = B.BOSSES.phenix_noir;
  assert.ok(P.fly && P.hp === Math.round(1250 * 0.4) && Math.abs(P.spd - (0.6 / 5) * 0.65) < 1e-9 && P.leak === 75, JSON.stringify(P));
  assert.strictEqual(P.abil.rebirth, 0.35);
  assert.ok(P.tip && /volants/.test(P.tip), 'avertissement');
});

test('équilibrage : la tour principale et 2 tours d’archers tiennent les manches 1 à 3', () => {
  for (const zone of Object.keys(B.ZONES)) {
    let fell = 0, clean = 0;
    for (let i = 0; i < 12; i++) { const r = sim.debut(zone, 1000 + i * 7919); if (r.G.phase === 'over') fell++; if (!r.leaked) clean++; }
    assert.strictEqual(fell, 0, `${zone} : la tour ne tombe jamais`);
    assert.ok(clean >= 6, `${zone} : la plupart des cartes sans aucune fuite (${clean}/12)`);
  }
});

test('équilibrage : une partie commencée avant le rééquilibrage est convertie (spécialisation = niveau 4, PV de la tour)', () => {
  const u = user(1000);
  const run = bastion.start(u, 'champ', { now: 1e12 });
  const G = run.G;
  G.res = { or: 99999, bois: 9999, pierre: 9999 }; G.castle.lvl = 3;
  const b = build(G, 'archers');
  BS.act(G, ['u', b.id]); BS.act(G, ['u', b.id]);
  // ancien format : pas de version, spécialisation au niveau 3, tour principale avec plus de PV que le nouveau maximum
  b.spec = 'elite'; b.lvl = 3; delete G.v; delete G.rep; G.castle.hp = 999;
  bastion.publicState(u);
  assert.strictEqual(b.lvl, 4);
  assert.strictEqual(G.v, B.VERSION);
  assert.strictEqual(G.castle.hp, BS.castleMax(G));
  assert.strictEqual(G.rep, 0);
  assert.strictEqual(BS.upgradeState(G), false, 'une seule fois');
  // au démarrage du serveur (legacyCheck) aussi, sans arrêter la partie
  b.lvl = 3; G.v = 1;
  assert.strictEqual(bastion.legacyCheck(u, () => {}), null);
  assert.strictEqual(b.lvl, 4);
  assert.ok(u.bastion.run && !u.bastion.run.over);
});

test('page du Bastion : les niveaux 4 à 6 se lisent par lvOf (T.lv n’a que 3 niveaux — panneau vide après une spécialisation)', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../public/js/bastion.js'), 'utf8');
  assert.ok(!/\.lv\[\s*b\.lvl/.test(src), 'pas de T.lv[b.lvl - 1] dans la page');
  const T = GD.BASTION.BUILDINGS.carriere;
  for (let l = 1; l <= 6; l++) assert.ok(BS.lvOf(T, l).perObstacle > 0, `niveau ${l}`);
});

test('sanctuaire : soigne les barricades de sa zone entre les vagues (10 s de soin, 30 % des PV max au plus)', () => {
  const run = (near, lvl) => {
    const G = BS.newGame('champ', 42, ['sanctuaire', 'barricade', 'sanctuaire/gardiens'], null, null);
    G.castle.lvl = 6; for (const k of ['or', 'bois', 'pierre']) G.res[k] = 1e6;
    let bar = null;
    for (let pi = G.path.length - 3; pi > 5 && !bar; pi--) {
      const [c, r] = G.path[pi]; if (BS.canBuild(G, 'barricade', c, r)) continue;
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (BS.canBuild(G, 'sanctuaire', c + dc, r + dr)) continue;
        BS.act(G, ['b', 'barricade', c, r]); bar = BS.bAt(G, c, r);
        if (near) { BS.act(G, ['b', 'sanctuaire', c + dc, r + dr]); const s = BS.bAt(G, c + dc, r + dr); for (let l = 1; l < lvl; l++) BS.act(G, ['u', s.id]); if (lvl >= 4) { BS.act(G, ['s', s.id, 'gardiens']); } }
        break;
      }
    }
    BS.launch(G); const ev = [];
    for (let t = 0; G.phase !== 'build' && t < 20000; t++) { bar.hp = 0; BS.step(G, ev); }
    return { hp: bar.hp, max: BS.stats(G, bar).hp, ev };
  };
  const none = run(false, 1), one = run(true, 1), big = run(true, 4);
  assert.strictEqual(none.hp, Math.round(none.max * 0.3), 'sans sanctuaire : 30 % de réparation');
  assert.strictEqual(one.hp, Math.round(one.max * 0.3) + 4 * GD.BASTION.SANCT_REST.sec, 'sanctuaire niv. 1 : +10 s de soin');
  assert.strictEqual(big.hp, Math.round(big.max * 0.3) * 2, 'plafonné à 30 % des PV max');
  assert.ok(one.ev.some((e) => e[0] === 'sheal' && e[4] === 2), 'soin affiché sur la page');
});

test('soigneurs : les soins ne se cumulent pas, un soigneur n’en soigne jamais un autre (retour joueur)', () => {
  const G = BS.newGame('champ', 7, [], null, {});
  BS.launch(G);
  while (!G.W.mobs.length) BS.step(G);
  const m0 = G.W.mobs[0], mk = (o) => ({ ...JSON.parse(JSON.stringify(m0)), ...o });
  const target = mk({ id: 9001, heal: 0, max: 1000, hp: 100 });
  const healers = [1, 2, 3, 4, 5].map((i) => mk({ id: 9001 + i, heal: 0.04, max: 1000, hp: 100, ab: { ...m0.ab, heal: BS.DT / 2 } }));
  G.W.mobs = [target, ...healers];
  BS.step(G);
  assert.ok(target.hp > 100 && target.hp <= 100 + 40 + 1e-6, `un seul soin de 4 % malgré 5 soigneurs (PV : ${target.hp})`);
  for (const h of healers) assert.ok(h.hp <= 100, 'les soigneurs ne se soignent pas entre eux');
  // 2 s plus tard : un nouveau soin (un seul)
  for (const h of healers) h.ab.heal = BS.DT / 2;
  const hp1 = target.hp;
  BS.step(G);
  assert.ok(target.hp <= hp1 + 1e-6, 'pas de deuxième soin avant 2 s');
});

test('banque : intérêts relevés sur l’or, et un peu sur le bois et la pierre (plafonnés)', () => {
  const G = BS.newGame('champ', 7, [], null, {});
  const base = BS.income(G, 5).inc;
  G.b.push({ id: 999, t: 'banque', c: 0, r: 0, lvl: 3 });
  G.res = { or: 2000, bois: 1000, pierre: 300 };
  const r = BS.income(G, 5);
  assert.strictEqual(r.interest, 100, 'niveau 3 : 10 % de l’or, 100 au plus');
  assert.strictEqual(r.inc.bois - base.bois, 20, 'bois : 2 % de 1000');
  assert.strictEqual(r.inc.pierre - base.pierre, 6, 'pierre : 2 % de 300');
  G.res = { or: 2000, bois: 5000, pierre: 5000 };
  assert.strictEqual(BS.income(G, 5).inc.bois - base.bois, 25, 'plafond de 25 au niveau 3');
});
