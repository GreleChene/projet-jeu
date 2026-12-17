'use strict';
// Contrôle manuel du héros (page /stream) : déplacement, attaque ciblée (bonus), esquive (invulnérable), retour de l'IA
const test = require('node:test');
const assert = require('node:assert');
const GD = require('../shared/constants');
const { makeGame } = require('../tools/sim/lib');

function setup() {
  const g = makeGame();
  const h = g.addBot({ cls: 'chevalier', level: 10 });
  g.startRun(1); g.phase = 'wave'; g.mobs = [];
  h.isBot = false; // un joueur (les bots ne peuvent pas être contrôlés)
  h.x = GD.WORLD.CX + 200; h.y = GD.WORLD.CY;
  return { g, h };
}

test('contrôle manuel : prendre la main, se déplacer, rendre la main ; les bots ne se contrôlent pas', () => {
  const { g, h } = setup();
  const bot = g.addBot({ cls: 'chevalier', level: 10 });
  assert.match(g.setControl(bot.id, true), /pas dans la bataille/);
  assert.strictEqual(g.setControl(h.id, true), null);
  assert.ok(h.ctl);
  const x0 = h.x;
  g.controlInput(h.id, { mx: 1, my: 0, ax: 'n’importe quoi', fire: false });
  for (let i = 0; i < 10; i++) g.updateHeroes(0.05);
  assert.ok(h.x > x0 + 5, 'le héros avance vers la droite');
  g.controlInput(h.id, { mx: 99, my: -99 }); // bornées
  assert.deepStrictEqual([h.ctl.mx, h.ctl.my], [1, -1]);
  assert.strictEqual(g.setControl(h.id, false), null);
  assert.strictEqual(h.ctl, null);
});

test('attaque ciblée : le monstre visé, avec un bonus ; sans clic : rien sur ordinateur, le plus proche sur téléphone', () => {
  const { g, h } = setup();
  g.setControl(h.id, true);
  const mob = (x, y, nid) => ({ nid, type: 'gobelin', hp: 1e6, maxHp: 1e6, x, y, size: 12, status: {}, speed: 0, dmg: 0, range: 0, cd: 99 });
  const near = mob(h.x + 20, h.y, 1), aimed = mob(h.x, h.y + 25, 2);
  g.mobs = [near, aimed]; g.mobHash.build(g.mobs);
  h.crit = 0; h.atkT = 0;
  g.controlInput(h.id, { mx: 0, my: 0, ax: aimed.x, ay: aimed.y, fire: true });
  g.updateHeroes(0.05);
  assert.strictEqual(h.target, aimed, 'clic gauche : le monstre sous le curseur');
  const hitAimed = 1e6 - aimed.hp;
  assert.ok(hitAimed > 0);
  h.atkT = 0;
  g.controlInput(h.id, { mx: 0, my: 0, fire: false });
  g.updateHeroes(0.05);
  assert.strictEqual(near.hp, 1e6, 'sur ordinateur, pas d’attaque automatique sans clic');
  h.atkT = 0;
  g.controlInput(h.id, { mx: 0, my: 0, fire: false, auto: true });
  g.updateHeroes(0.05);
  assert.strictEqual(h.target, near, 'téléphone (attaque automatique) : le plus proche');
  const hitNear = 1e6 - near.hp;
  assert.ok(Math.abs(hitAimed / hitNear - (1 + GD.CONTROL.AIM_BONUS)) < 0.05, `bonus de ${GD.CONTROL.AIM_BONUS * 100} % (${hitAimed} / ${hitNear})`);
});

test('récolte pendant l’entracte : une posture de récolte va aux points de récolte au lieu de se reposer', () => {
  const { g, h } = setup();
  g.phase = 'intermission'; g.run.begun = true; g.mobs = [];
  h.ai.stance = 'harvest_bois';
  const n = g.run.nodes.find((x) => x.res === 'bois' && x.amt > 0);
  assert.ok(n, 'un point de bois');
  const before = g.run.res.bois || 0;
  for (let i = 0; i < 20 * 40; i++) { g.updateHeroes(0.05); g.updateHarvest(0.05); }
  assert.ok((g.run.res.bois || 0) > before, 'du bois récolté pendant l’entracte');
});

test('esquive : bond, invulnérable un instant, recharge ; inactif trop longtemps : l’IA reprend la main', () => {
  const { g, h } = setup();
  g.setControl(h.id, true);
  const x0 = h.x, hp0 = h.hp;
  g.controlInput(h.id, { mx: 1, my: 0, dodge: true });
  g.updateHeroes(0.05);
  for (let i = 0; i < 6; i++) g.updateHeroes(0.05);
  assert.ok(h.x - x0 > GD.CONTROL.DODGE.dist * 0.8, 'bond de l’esquive');
  g.damageHero(h, 50, null, false);
  assert.strictEqual(h.hp, hp0, 'invulnérable pendant l’esquive');
  g.controlInput(h.id, { dodge: true });
  g.updateHeroes(0.05);
  assert.ok(!h.dodge, 'esquive en recharge');
  g.time += GD.CONTROL.DODGE.inv + 0.1;
  g.damageHero(h, 50, null, false);
  assert.ok(h.hp < hp0, 'plus invulnérable ensuite');
  g.time += GD.CONTROL.IDLE + 1;
  g.updateHeroes(0.05);
  assert.strictEqual(h.ctl, null, 'retour de l’IA après un moment sans commande');
});
