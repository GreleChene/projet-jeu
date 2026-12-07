'use strict';
/*
 * Bastion : un bot joue des parties complètes (moteur shared/bastion.js) et mesure la manche atteinte, les victoires,
 * la durée des vagues et les ressources restantes. Chaque vague est aussi rejouée comme le fait le serveur
 * (même état de départ) pour vérifier que le résultat est identique.
 *   node tools/sim/bastion.js [--zone=champ|foret|mine|tous] [--n=20] [--plans=aucun|zone|tous|catapulte,archers/elite…] [--meta=aucun|tiers|moitie|max] [--dur=1] [--infini=40] [--strat=spam] [--detail]
 *   node tools/sim/bastion.js --debut [--n=40] → tour principale + 2 tours d'archers seulement : fuites des manches 1 à 3
 *   node tools/sim/bastion.js --defi[=AAAA-MM-JJ] [--n=20] [--infini=80] → défis du jour (N jours : zone, carte, arsenal imposé, contrainte, vagues)
 * Le bot (joueur moyen) : scieries et carrières près des arbres et des rochers, marchés collés à la production,
 * tours sur les cases qui couvrent le plus de chemin (et, dans les zones à volants, leur ligne de vol droit vers la tour pour les
 * archers et les mages), améliorations régulières, tour principale aux manches 3, 6, 9, 13, 17, 21,
 * 26, 31 et 37, phare dès que les camouflés arrivent, quelques barricades, spécialisations dès que possible, puis niveaux 5 et 6.
 * --strat=spam : la stratégie « tout en économie puis des tours d'archers niveau 1 à l'infini, réparation à chaque manche »
 *   (elle doit faire moins bien que le bot moyen).
 * --meta : niveaux des améliorations de la méta-progression (Runes) : aucun (nouveau joueur), tiers, moitie, max (chacune à
 *   ce niveau), ou une liste castleHp:5,archers:3…
 * Repères : sans plan ni amélioration, la clairière (1re zone) ne se gagne pas ; avec les plans des zones déjà jouées
 * (--plans=zone), chaque zone se gagne parfois sans amélioration, souvent avec la moitié, presque toujours au maximum.
 */
const GD = require('../../shared/constants');
const BS = require('../../shared/bastion');
const { args } = require('./lib');
const A = args();
const B = GD.BASTION;
// essai d'une autre difficulté : --dur=x multiplie l'écart de chaque réglage de BASTION.HARD (0 = difficulté d'origine, 1 = actuelle)
if (A.dur !== undefined) for (const H of Object.values(B.HARD)) for (const k of Object.keys(H)) H[k] = 1 + (H[k] - 1) * Number(A.dur);
const ZONES = !A.zone || A.zone === 'tous' ? Object.keys(B.ZONES) : [A.zone];
const N = Number(A.n || 20), UNTIL = Number(A.infini || 0);
// plans : aucun · zone (ceux de la zone et des zones précédentes, une progression normale) · tous · liste (catapulte,archers/elite…)
const ZORDER = Object.keys(B.ZONES);
const META = (() => {
  const M = {}, m = String(A.meta || 'aucun');
  for (const [k, D] of Object.entries(B.META)) {
    if (m === 'max') M[k] = D.max; else if (m === 'moitie') M[k] = Math.floor(D.max / 2); else if (m === 'tiers') M[k] = Math.floor(D.max / 3);
  }
  if (!['aucun', 'max', 'moitie', 'tiers'].includes(m)) for (const p of m.split(',')) { const [k, l] = p.split(':'); if (B.META[k]) M[k] = Number(l) || 0; }
  return M;
})();
const unlockedFor = (zone) => (A.plans === 'tous' ? GD.bastionPlanKeys() : A.plans === 'zone' ? ZORDER.slice(0, ZORDER.indexOf(zone) + 1).flatMap((z) => GD.bastionPlanKeys(z)) : A.plans && A.plans !== 'aucun' ? String(A.plans).split(',') : []);

const act = (G, op) => !BS.act(G, op);
const cellsWhere = (G, fn) => { const out = []; for (let r = 0; r < B.ROWS; r++) for (let c = 0; c < B.COLS; c++) if (fn(c, r)) out.push([c, r]); return out; };
const near = (G, c, r, range) => G.path.reduce((n, [pc, pr]) => n + ((pc - c) ** 2 + (pr - r) ** 2 <= range * range ? 1 : 0), 0);
const count = (G, t) => G.b.filter((b) => b.t === t).length;
const adjObst = (G, c, r, cell) => [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dc, dr]) => BS.cellAt(G, c + dc, r + dr) === cell).length;

// case libre qui maximise score(c, r) (constructible pour ce type)
function bestCell(G, t, score) {
  let best = null, bs = -Infinity;
  for (const [c, r] of cellsWhere(G, (c, r) => !BS.canBuild(G, t, c, r))) { const s = score(c, r); if (s > bs) { bs = s; best = [c, r]; } }
  return best;
}
function build(G, t, score) { const at = bestCell(G, t, score); return at ? act(G, ['b', t, at[0], at[1]]) : false; }

const CASTLE_AT = [0, 3, 6, 9, 13, 17, 21, 26, 31, 37];
const CASTLE_MAX = B.CASTLE.hp.length;
const ATK = ['archers', 'catapulte', 'mage', 'caserne'];
function decide(G) {
  const w = G.wave, max = BS.castleMax(G);
  const towers = G.b.filter((b) => ATK.includes(b.t));
  // type de la prochaine tour : catapultes limitées (elles ne touchent pas les volants), mages dès qu'ils sont là
  const fliers = !!B.ZONES[G.zone].roster.volant;
  const nCat = towers.filter((b) => b.t === 'catapulte').length, nMage = towers.filter((b) => b.t === 'mage').length, nCas = towers.filter((b) => b.t === 'caserne').length;
  // caserne : seulement dans l'arsenal d'un défi du jour (une sur quatre)
  const pick = () => (BS.isUnlocked(G, 'mage') && nMage < towers.length / 3 ? 'mage' : BS.isUnlocked(G, 'catapulte') && nCat < towers.length / (fliers ? 5 : 3) ? 'catapulte' : G.rules && BS.isUnlocked(G, 'caserne') && nCas < towers.length / 4 ? 'caserne' : 'archers');
  // tour hors de l'arsenal du défi du jour : une autre tour d'attaque disponible
  const nextKind = () => { const k = pick(); return BS.isUnlocked(G, k) ? k : ['mage', 'catapulte', 'archers', 'caserne'].find((t) => BS.isUnlocked(G, t)) || k; };
  const kinds = [nextKind()];
  const leaking = G.last ? G.last.leaked : 0;
  // volants : ils vont droit de l'entrée à la tour principale (pas sur le chemin) ; un joueur qui les a vus passer couvre aussi
  // leur ligne de vol avec les tours qui les touchent (archers, mages)
  const nearFly = (c, r, range) => {
    const f = BS.geo(G).fly, n = Math.ceil(f.len);
    let k = 0;
    for (let i = 0; i <= n; i++) { const x = f.x0 + ((f.x1 - f.x0) * i) / n - c - 0.5, y = f.y0 + ((f.y1 - f.y0) * i) / n - r - 0.5; if (x * x + y * y <= range * range) k++; }
    return k;
  };
  const tower = (extraScore) => {
    const t = kinds[0], range = B.BUILDINGS[t].lv[0].range, air = fliers && w >= 4 && B.BUILDINGS[t].atk && B.BUILDINGS[t].atk.air;
    return build(G, t, (c, r) => near(G, c, r, range) + (air ? nearFly(c, r, range) : 0) + (extraScore ? extraScore(t, c, r) : 0));
  };
  // réparer (de plus en plus cher : 2 fois par entracte, sauf si la tour principale est vraiment basse)
  if (G.castle.hp < max * 0.4 && ((G.rep || 0) < 2 || G.castle.hp < max * 0.25) && act(G, ['r'])) return true;
  // tour principale aux manches prévues
  const due = G.castle.lvl < ((G.rules && G.rules.castleLvl) || CASTLE_MAX) && w >= CASTLE_AT[G.castle.lvl];
  if (due && act(G, ['c'])) return true;
  if (towers.length < 2 && tower()) return true;
  // tours d'attaque à monter au niveau 3 (bien plus rentable que d'en construire d'autres au niveau 1)
  const upLow = () => { const l = G.b.filter((b) => ATK.includes(b.t) && b.lvl < 3 && !BS.upgradeError(G, b)).sort((a, b) => a.lvl - b.lvl); return !!(l.length && act(G, ['u', l[0].id])); };
  // des monstres sont passés : la défense d'abord (améliorations, puis tours), l'économie attendra
  if (leaking >= 3) {
    if (upLow()) return true;
    if (towers.length < 4 + w * 0.6 && tower()) return true;
    const upA = G.b.filter((b) => ATK.includes(b.t) && !BS.upgradeError(G, b)).sort((a, b) => a.lvl - b.lvl);
    if (upA.length && act(G, ['u', upA[0].id])) return true;
  }
  // économie : scieries et carrières près des obstacles, marchés collés à la production
  const farFromPath = (c, r) => -near(G, c, r, 1.6) * 2;
  const wantSaw = (w >= 1) + (w >= 8) + (w >= 16), wantQuarry = (w >= 2) + (w >= 9) + (w >= 17) + (w >= 22), wantMarket = Math.min(3, (w >= 3) + (w >= 8) + (w >= 14));
  if (count(G, 'scierie') < wantSaw && build(G, 'scierie', (c, r) => adjObst(G, c, r, BS.ARBRE) * 3 + farFromPath(c, r))) return true;
  if (count(G, 'carriere') < wantQuarry && build(G, 'carriere', (c, r) => adjObst(G, c, r, BS.ROCHER) * 3 + farFromPath(c, r))) return true;
  if (count(G, 'marche') < wantMarket && build(G, 'marche', (c, r) => BS.preview(G, 'marche', c, r).stats.prod.or + farFromPath(c, r))) return true;
  // défi du jour sans marché : banque ou taverne
  if (!BS.isUnlocked(G, 'marche') && BS.isUnlocked(G, 'banque') && count(G, 'banque') < (w >= 5) + (w >= 14) && build(G, 'banque', farFromPath)) return true;
  if (!BS.isUnlocked(G, 'marche') && BS.isUnlocked(G, 'taverne') && count(G, 'taverne') < (w >= 4) + (w >= 10) + (w >= 18) && build(G, 'taverne', (c, r) => near(G, c, r, 2.2))) return true;
  if (BS.isUnlocked(G, 'mine_or') && w >= 10 && !leaking && count(G, 'mine_or') < 1 && build(G, 'mine_or', () => 0)) return true;
  if (BS.isUnlocked(G, 'ferme') && count(G, 'ferme') < (w >= 12) + (w >= 20) && build(G, 'ferme', farFromPath)) return true;
  // économiser pour la tour principale (sauf si la dernière vague a fait beaucoup de dégâts) : pendant 2 manches à l'heure prévue,
  // puis une manche sur deux quand elle a pris du retard (sinon l'or part toujours dans les tours)
  if (due && leaking <= 3 && (w <= CASTLE_AT[G.castle.lvl] + 2 || w % 2 === 0) && !BS.canPay(G.res, B.CASTLE.cost[G.castle.lvl])) return false;
  // phare quand les camouflés arrivent
  if (w >= 11 && !count(G, 'phare') && build(G, 'phare', (c, r) => near(G, c, r, 2.6) + BS.preview(G, 'phare', c, r).given.length * 3)) return true;
  if (upLow()) return true;
  if (towers.length < 2 + w * 0.5 && tower((t, c, r) => BS.preview(G, t, c, r).stats.syn.length * 2)) return true;
  // spécialiser les tours d'attaque au niveau 3 (s'il y a le plan), avant d'améliorer le reste
  for (const b of G.b) if (ATK.includes(b.t) && b.lvl === 3 && !b.spec) for (const sp of Object.keys(B.BUILDINGS[b.t].specs)) if (act(G, ['s', b.id, sp])) return true;
  if (BS.isUnlocked(G, 'givre') && count(G, 'givre') < Math.floor(towers.length / 6) && build(G, 'givre', (c, r) => near(G, c, r, 1.6))) return true;
  if (BS.isUnlocked(G, 'banniere') && count(G, 'banniere') < Math.floor(towers.length / 5) && build(G, 'banniere', (c, r) => BS.preview(G, 'banniere', c, r).given.length * 10 - near(G, c, r, 1))) return true;
  const ups = G.b.filter((b) => !BS.upgradeError(G, b)).sort((a, b) => (ATK.includes(b.t) - ATK.includes(a.t)) || a.lvl - b.lvl);
  if (ups.length && act(G, ['u', ups[0].id])) return true;
  for (const b of G.b) if (b.lvl === 3 && !b.spec) for (const s of Object.keys(B.BUILDINGS[b.t].specs)) if (act(G, ['s', b.id, s])) return true;
  if (w >= 7 && count(G, 'barricade') < 2 && build(G, 'barricade', (c, r) => G.b.filter((b) => ATK.includes(b.t) && (b.c - c) ** 2 + (b.r - r) ** 2 <= 9).length)) return true;
  if (towers.length < 6 + w * 0.8 && tower()) return true;
  // défricher pour faire de la place près du chemin
  const clear = cellsWhere(G, (c, r) => [BS.ARBRE, BS.ROCHER].includes(BS.cellAt(G, c, r)) && BS.inTerritory(G, c, r) && near(G, c, r, 1.5) >= 3);
  if (clear.length && (G.res.or || 0) > 250 && act(G, ['d', clear[0][0], clear[0][1]])) return true;
  return false;
}

// Stratégie « spam » (retour d'un joueur, avant le rééquilibrage) : toute l'économie d'abord (marchés, scieries, carrières, autant
// que possible), puis des tours d'archers niveau 1 partout, réparation à chaque entracte ; aucune amélioration de bâtiment
function decideSpam(G) {
  const w = G.wave, leaking = G.last ? G.last.leaked : 0;
  if (G.castle.hp < BS.castleMax(G) && act(G, ['r'])) return true;
  if (G.castle.lvl < CASTLE_MAX && w >= CASTLE_AT[G.castle.lvl] && act(G, ['c'])) return true;
  const archer = () => build(G, 'archers', (c, r) => near(G, c, r, 2.6));
  if (count(G, 'archers') < 2 && archer()) return true;
  const farFromPath = (c, r) => -near(G, c, r, 1.6) * 2;
  const eco = () => ['marche', 'scierie', 'carriere'].some((t) => build(G, t, (c, r) => (t === 'marche' ? BS.preview(G, t, c, r).stats.prod.or : adjObst(G, c, r, t === 'scierie' ? BS.ARBRE : BS.ROCHER) * 3) + farFromPath(c, r)));
  if (w < 12) { if (leaking >= 3 && archer()) return true; return eco(); }
  if (archer()) return true;
  if (eco()) return true;
  const clear = cellsWhere(G, (c, r) => [BS.ARBRE, BS.ROCHER].includes(BS.cellAt(G, c, r)) && BS.inTerritory(G, c, r) && near(G, c, r, 1.5) >= 3);
  return !!(clear.length && (G.res.or || 0) > 150 && act(G, ['d', clear[0][0], clear[0][1]]));
}

// Capacités de la tour principale (comme un joueur) : sur le gardien ou sur le plus gros groupe, réparation sous 45 % de PV,
// soin d'urgence (s'il est débloqué dans la Forge) sous 30 % de PV, cor de guerre sur un gardien ou une grosse vague
function abilities(G, used) {
  const W = G.W;
  if (!W || W.tick % 10) return;
  const ready = (id) => { const A = B.ABILITIES[id]; return (A.meta ? BS.mv(G, A.meta) > 0 : G.castle.lvl >= A.level) && (W.abil[id] || 0) <= W.tick; };
  const use = (id, c, r) => { if (!BS.useAbility(G, id, c, r)) used.push([id, c, r, W.tick]); };
  if (ready('reparation') && G.castle.hp < BS.castleMax(G) * 0.45) use('reparation', 0, 0);
  if (ready('soin') && G.castle.hp < BS.castleMax(G) * 0.3 && (G.res.or || 0) >= BS.soinCost(G) + 100) use('soin', 0, 0);
  const vis = W.mobs.filter((m) => m.x >= 0 && m.x < B.COLS && m.y >= 0 && m.y < B.ROWS);
  if (!vis.length) return;
  const boss = vis.find((m) => m.boss);
  if (ready('cor') && (boss || vis.length >= 12)) use('cor', 0, 0);
  // le point le plus chargé (ou le gardien)
  let at = boss, bn = 0;
  if (!at) for (const m of vis) { const n = vis.filter((o) => (o.x - m.x) ** 2 + (o.y - m.y) ** 2 <= 2).length; if (n > bn) { bn = n; at = m; } }
  if (!boss && bn < 5) return;
  const c = Math.floor(at.x), r = Math.floor(at.y);
  for (const id of ['colere', 'pluie', 'gel']) if (ready(id)) { use(id, c, r); break; }
}

// DR : défi du jour (GD.dailyBastionRules : arsenal → plans, contrainte et vagues → rules)
function play(zone, seed, DR) {
  const G = DR ? BS.newGame(zone, seed, DR.plans, DR.rules) : BS.newGame(zone, seed, unlockedFor(zone), null, META);
  let simTime = 0, diverged = 0;
  const per = [];
  for (;;) {
    for (let g = 0; g < 300 && (A.strat === 'spam' && !DR ? decideSpam(G) : decide(G)); g++);
    if (G.phase === 'won') { if (!UNTIL) break; BS.continueInfinite(G); continue; }
    if (G.phase !== 'build') break;
    if (UNTIL && G.wave >= UNTIL) break;
    BS.launch(G);
    const pre = BS.clone(G), used = [];
    while (G.phase === 'wave') { abilities(G, used); BS.step(G); }
    BS.runWave(pre, used);
    if (JSON.stringify(pre) !== JSON.stringify(G)) diverged++;
    simTime += G.last.ticks * B.TICK;
    per.push(G.last);
  }
  return { G, simTime, diverged, per };
}

if (require.main !== module) { module.exports = { play, decide, decideSpam, abilities, debut }; return; }
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
// Début de partie : la tour principale et 2 tours d'archers (sur les cases qui couvrent le plus de chemin) suffisent aux manches 1 à 3
function debut(zone, seed, waves = 3) {
  const G = BS.newGame(zone, seed);
  for (let k = 0; k < 2; k++) build(G, 'archers', (c, r) => near(G, c, r, B.BUILDINGS.archers.lv[0].range));
  let leaked = 0;
  for (let w = 0; w < waves && G.phase === 'build'; w++) { BS.launch(G); while (G.phase === 'wave') BS.step(G); leaked += G.last.leaked; }
  return { G, leaked, hp: G.castle.hp / BS.castleMax(G) };
}
if (A.debut) {
  for (const zone of ZONES) {
    const r = Array.from({ length: N }, (_, i) => debut(zone, 1000 + i * 7919));
    console.log(`${B.ZONES[zone].icon} ${B.ZONES[zone].name} : tour principale + 2 tours d’archers, manches 1 à 3 (${N} cartes) · tour tombée ${r.filter((x) => x.G.phase === 'over').length}/${N} · cartes sans aucune fuite ${r.filter((x) => !x.leaked).length}/${N} · fuites moyennes ${(r.reduce((a, x) => a + x.leaked, 0) / N).toFixed(2)} · PV restants : médiane ${Math.round(med(r.map((x) => x.hp)) * 100)} %, min ${Math.round(Math.min(...r.map((x) => x.hp)) * 100)} %`);
  }
  return;
}
if (A.defi) {
  // défis du jour : la zone, la carte, l'arsenal, la contrainte et les vagues de chaque jour ; score = manche survécue (mode infini compris)
  const d0 = GD.dayNum(A.defi === true ? GD.parisDay() : A.defi), rows = [];
  for (let i = 0; i < N; i++) {
    const D = GD.dailyDef(GD.dayOfNum(d0 + i)), R = GD.dailyRule(D.bastion.rule), Wv = GD.dailyWave(D.bastion.wave), r = play(D.bastion.zone, D.bastion.seed, GD.dailyBastionRules(D.bastion));
    const score = r.G.wave;
    rows.push({ R, Wv, score, diverged: r.diverged });
    const ars = D.bastion.arsenal.filter((k) => !/^(scierie|carriere)\//.test(k)).map((k) => k.split('/')[0]).join(',');
    console.log(`  ${D.day} ${B.ZONES[D.bastion.zone].icon} ${R.icon} ${R.name.padEnd(19)} ${Wv.icon} ${Wv.name.padEnd(18)} ${ars.padEnd(36)} → manche ${String(score).padStart(2)} · ${(r.simTime / 60).toFixed(0)} min (×1) · rejeu différent : ${r.diverged}`);
  }
  console.log(`\nDéfis du Bastion : manche médiane ${med(rows.map((r) => r.score))} (min ${Math.min(...rows.map((r) => r.score))}, max ${Math.max(...rows.map((r) => r.score))}) · rejeu serveur différent : ${rows.reduce((a, r) => a + r.diverged, 0)}`);
  for (const R of GD.DAILY.BASTION_RULES) { const l = rows.filter((r) => r.R.id === R.id).map((r) => r.score); if (l.length) console.log(`  ${R.icon} ${R.name.padEnd(20)} : manche médiane ${med(l)} (${l.length})`); }
  for (const Wv of GD.DAILY.BASTION_WAVES) { const l = rows.filter((r) => r.Wv.id === Wv.id).map((r) => r.score); if (l.length) console.log(`  ${Wv.icon} ${Wv.name.padEnd(20)} : manche médiane ${med(l)} (${l.length})`); }
  return;
}
for (const zone of ZONES) {
  const res = [];
  const t0 = Date.now();
  for (let i = 0; i < N; i++) res.push(play(zone, 1000 + i * 7919));
  const reached = res.map((r) => (r.G.phase === 'over' ? r.G.lostAt : r.G.wave + (r.G.phase === 'won' ? 0 : 1)));
  const wins = res.filter((r) => r.G.wave >= B.WIN_WAVE).length;
  const left = res.map((r) => r.G.res.or);
  const runes = res.map((r) => { let n = 0; for (let w = 1; w <= r.G.wave; w++) n += GD.bastionRunes(zone, w, w > B.WIN_WAVE); return n; });
  console.log(`\n${B.ZONES[zone].icon} ${B.ZONES[zone].name} (${N} parties, plans : ${A.plans === 'tous' ? 'tous' : A.plans === 'zone' ? `ceux des zones jusqu’ici (${unlockedFor(zone).length})` : unlockedFor(zone).length ? unlockedFor(zone).join(', ') : 'aucun'} · améliorations : ${A.meta || 'aucun'})`);
  console.log(`  Runes gagnées par partie : médiane ${med(runes)} (moyenne ${Math.round(runes.reduce((a, b) => a + b, 0) / N)})`);
  console.log(`  manche atteinte : min ${Math.min(...reached)} · médiane ${med(reached)} · max ${Math.max(...reached)} · victoires ${wins}/${N} · tombés au 1er gardien (manche 10) : ${reached.filter((w) => w === 10).length}/${N}`);
  console.log(`  durée des vagues (×1) : ${(res.reduce((a, r) => a + r.simTime, 0) / N / 60).toFixed(1)} min en moyenne (×2 : ${(res.reduce((a, r) => a + r.simTime, 0) / N / 120).toFixed(1)} min)`);
  console.log(`  or restant à la fin : médiane ${med(left)} · bâtiments : médiane ${med(res.map((r) => r.G.b.length))} · tour principale niv. ${med(res.map((r) => r.G.castle.lvl))}`);
  console.log(`  rejeu serveur différent : ${res.reduce((a, r) => a + r.diverged, 0)} vague(s) · calcul : ${Date.now() - t0} ms`);
  if (A.detail) for (const r of res.slice(0, 3)) {
    console.log('    vagues (tués/fuites) :', r.per.map((l) => `${l.w}:${l.kills}/${l.leaked}`).join(' '));
    console.log('    bâtiments :', r.G.b.map((b) => `${b.t}${b.lvl}${b.spec ? '*' : ''}`).join(' '), '· reste', JSON.stringify(r.G.res));
  }
}
