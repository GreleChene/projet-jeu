'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Game = require('../server/game/engine');
const GD = require('../shared/constants');

function makeGame() {
  const db = { data: { settings: {} }, markDirty() {}, userById() { return null; }, syncAttrPoints() {}, gearOf() { return {}; } };
  const io = { to: () => ({ emit() {} }), sockets: { sockets: new Map() } };
  return new Game(db, io);
}

test('invocations : au-delà de la 6e créature, les plus récentes frappent à 50 %', () => {
  const g = makeGame();
  const h = g.addBot({ cls: 'dompteur', level: 60, noGear: true });
  g.startRun(1);
  g.allies = [];
  const m = { nid: 9999, type: 'gobelin', hp: 1e9, maxHp: 1e9, x: h.x + 5, y: h.y, size: 10, status: {} };
  g.mobs = [m];
  for (let i = 0; i < 8; i++) {
    const a = g.spawnAlly(h, 'ally_wolf', h.x, h.y);
    a.x = m.x; a.y = m.y; a.pow = 1; a.retargetT = 1;
  }
  const hits = [];
  g.damageMob = (t, n) => { hits.push(n); return false; };
  for (const a of g.allies) { a.target = m; a.atkT = 0; }
  h.buffs.beast = 0; h.buffs.raptor = 0;
  g.updateAllies(0.01);
  assert.strictEqual(hits.length, 8);
  for (let i = 0; i < 6; i++) assert.ok(Math.abs(hits[i] - hits[0]) < 1e-9, 'les 6 premières frappent pareil');
  for (let i = 6; i < 8; i++) assert.ok(Math.abs(hits[i] - hits[0] * GD.SUMMON_OVER_MUL) < 1e-9, 'les suivantes frappent à 50 %');
  // la plus ancienne meurt : une des « en trop » reprend toute sa force
  g.allies[0].hp = 0;
  g.allies = g.allies.filter((a) => a.hp > 0);
  hits.length = 0;
  for (const a of g.allies) a.atkT = 0;
  g.updateAllies(0.01);
  assert.strictEqual(hits.filter((n) => n < hits[0] - 1e-9).length, 1);
});

test('invocations : marque de l’aigle à +50 %, PV des invocations plafonnés à 60 %', () => {
  assert.strictEqual(GD.MOBS.ally_eagle.marks.v, 0.5);
  assert.strictEqual(GD.AFFIXES.summonHp.cap, 0.6);
  // set complet du Maître-bête (+20 %) et effets secondaires « PV des invocations » : plafond commun
  const gear = {};
  for (const s of GD.SLOTS) {
    const t = Object.keys(GD.TEMPLATES).find((k) => GD.TEMPLATES[k].slot === s && GD.TEMPLATES[k].set === 'maitrebete');
    if (t) gear[s] = { t, r: 5, a: [['summonHp', 0.3]] };
  }
  const st = GD.computeStats({ cls: 'dompteur', gear, attrs: {}, skills: {} });
  assert.strictEqual(st.mods.summonHp, 0.6);
});

test('alchimiste : son venin lui est compté, même si un autre héros frappe le monstre ensuite', () => {
  const g = makeGame();
  const alch = g.addBot({ cls: 'alchimiste', level: 30, noGear: true });
  const other = g.addBot({ cls: 'chevalier', level: 30, noGear: true });
  g.startRun(1);
  g.mobs = [];
  const m = g.spawnMob('gobelin', 100, 100, {});
  m.hp = m.maxHp = 1e6;
  g.addVenom(m, alch, 5);
  g.damageMob(m, 1, other, {}); // l'autre héros frappe en dernier
  assert.strictEqual(m.lastHitBy, other);
  const before = alch.runDmg || 0, otherBefore = other.runDmg || 0;
  g.updateMobs(0.5); // la vraie boucle des monstres : le venin coule
  assert.ok((alch.runDmg || 0) > before, 'le venin compte pour l’alchimiste');
  assert.strictEqual(other.runDmg || 0, otherBefore, 'rien pour le dernier frappeur');
});

test('enchanteresse : l’ultime charme les 6 monstres les plus proches, un élite à 5 % seulement', () => {
  const g = makeGame();
  const h = g.addBot({ cls: 'enchanteresse', level: 30, noGear: true });
  g.startRun(1);
  g.mobs = []; g.allies = [];
  h.x = 500; h.y = 500;
  // 8 monstres en ligne : les plus loin ont le plus de PV (avant, l'ultime prenait les plus gros)
  const mobs = [];
  for (let i = 0; i < 8; i++) { const m = g.spawnMob('gobelin', h.x + 30 + i * 30, h.y, {}); m.hp = m.maxHp = 100 + i * 1000; mobs.push(m); }
  const elite = g.spawnMob('gobelin', h.x - 20, h.y, { elite: true }); // le plus proche de tous
  const c = GD.CLASSES.enchanteresse;
  assert.strictEqual(c.ultElite, 0.05);
  const rnd = Math.random;
  try {
    Math.random = () => 0.5; // l'élite résiste
    g.mobHash.build(g.mobs);
    g.useUlt(h, c);
    const charmed = g.allies.filter((a) => a.charmed).map((a) => a.charmed.mob);
    assert.deepStrictEqual(charmed, mobs.slice(0, 6), 'les 6 plus proches, hors élite');
    assert.ok(g.mobs.includes(elite), 'l’élite reste ennemi');
    // l'élite est envoûté avec un tirage sous 5 %
    g.mobs = [elite]; g.allies = [];
    g.mobHash.build(g.mobs);
    Math.random = () => 0.01;
    g.useUlt(h, c);
    assert.strictEqual(g.allies.filter((a) => a.charmed && a.charmed.mob === elite).length, 1);
  } finally { Math.random = rnd; }
});

test('enchanteresse : les PV restants d’un monstre envoûté lui sont comptés à la fin du charme', () => {
  const g = makeGame();
  const h = g.addBot({ cls: 'enchanteresse', level: 30, noGear: true });
  g.startRun(1);
  g.mobs = []; g.allies = [];
  const m = g.spawnMob('gobelin', h.x + 40, h.y, {});
  m.hp = m.maxHp = 5000;
  g.mobHash.build(g.mobs);
  g.useUlt(h, GD.CLASSES.enchanteresse);
  const a = g.allies.find((x) => x.charmed);
  assert.ok(a);
  a.hp = 3000; // il a pris des coups pendant le charme
  const before = h.runDmg || 0, kills = h.runKills || 0;
  a.charmed.t = 0.01;
  g.mobs = [];
  g.updateAllies(0.05);
  assert.strictEqual((h.runDmg || 0) - before, 3000);
  assert.strictEqual((h.runKills || 0) - kills, 1);
  assert.strictEqual(a.hp, 0);
});
