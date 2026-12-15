'use strict';
/*
 * Part des dégâts de chaque spécialisation : une équipe mixte (un bot par spécialisation), partie classique normale.
 * ×1,00 = la moyenne ; au-dessus de ≈ ×1,5, la classe domine. Résultats dispersés : au moins 6 parties.
 *   node tools/sim/parts.js [--niveau=60] [--parties=6] [--minutes=40]
 */
const { GD, makeGame, botVotes, run, args } = require('./lib');
const A = args();
const level = Number(A.niveau || 60), games = Number(A.parties || 6), minutes = Number(A.minutes || 40);
const specs = Object.keys(GD.CLASSES).filter((c) => GD.CLASSES[c].tier === 2);
const tot = {}, waves = [];
for (let i = 0; i < games; i++) {
  const g = makeGame();
  for (const c of specs) g.addBot({ cls: c, level });
  g.startRun(1, { mode: 'classic', difficulty: 'normal' });
  botVotes(g);
  waves.push(run(g, minutes).wave);
  let sum = 0;
  for (const h of g.heroes.values()) sum += h.runDmg || 0;
  for (const h of g.heroes.values()) tot[h.cls] = (tot[h.cls] || 0) + (h.runDmg || 0) / (sum || 1) / games;
}
console.log(`niveau ${level} · ${games} parties · manches ${waves.join(' / ')}`);
for (const [c, v] of Object.entries(tot).sort((a, b) => b[1] - a[1])) console.log(`${GD.CLASSES[c].name.padEnd(16)} ${(v * 100).toFixed(1).padStart(5)} %  ×${(v * specs.length).toFixed(2)}`);
