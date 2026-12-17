'use strict';
// Défense de tour : nerf des soins (Mage de soin, Bénédiction, Plaie maudite pendant les boss)
const test = require('node:test');
const assert = require('node:assert');
const GD = require('../shared/constants');
const Game = require('../server/game/engine');

function setup() {
  const db = { data: { settings: {} }, markDirty() {}, userById: () => null, syncAttrPoints() {}, gearOf() { return {}; }, giveItem() {} };
  return new Game(db, { to: () => ({ emit() {} }), sockets: { sockets: new Map() } });
}

test('Mage de soin : passif 7 % + 80 %, Bénédiction 40 %', () => {
  const h = GD.CLASSES.soin.heal;
  assert.deepStrictEqual([h.pct, h.dmg, h.every, h.ult], [0.07, 0.8, 3, 0.4]);
  assert.match(GD.CLASSES.soin.ultDesc, /40 %/);
  assert.match(GD.passiveLines('soin')[0], /7 % de ses PV max \+ 80 %/);
});

test('Plaie maudite : soins −40 % tant qu’un boss est en vie', () => {
  const g = setup();
  g.startRun(1);
  const h = { alive: true, hp: 0, maxHp: 1000, x: 0, y: 0 };
  g.tick(0.05);
  assert.strictEqual(g.bossHealMul, 1);
  g.healHero(h, 100);
  assert.strictEqual(h.hp, 100);
  g.mobs.push({ boss: true, hp: 10, x: 5000, y: 5000, status: {} });
  g.bossHealMul = g.mobs.some((m) => m.boss && m.hp > 0) ? 1 - GD.BALANCE.BOSS_HEAL_CUT : 1;
  g.healHero(h, 100);
  assert.strictEqual(Math.round(h.hp), 160);
  g.mobs = [];
  g.tick(0.05);
  assert.strictEqual(g.bossHealMul, 1, 'boss mort : soins normaux');
});

test('Tour de mage : réglages du nerf et sorts −40 % contre les boss', () => {
  const MT = GD.BALANCE.MAGE_TOWER;
  assert.deepStrictEqual([MT.fire, MT.meteor, MT.bounce, MT.amp, MT.rate, MT.boss], [20, 30, 1, 0.12, 0.06, 0.4]);
  const g = setup();
  g.startRun(1);
  const mk = (boss) => ({ boss, hp: 1000, maxHp: 1000, x: 0, y: 0, size: 20, status: {}, type: 'gobelin' });
  const boss = mk(true), mob = mk(false);
  g.damageMob(boss, 100, null, { tower: true });
  g.damageMob(mob, 100, null, { tower: true });
  assert.strictEqual(Math.round(1000 - boss.hp), 60);
  assert.strictEqual(Math.round(1000 - mob.hp), 100);
});
