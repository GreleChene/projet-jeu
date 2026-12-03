'use strict';
// Boss à phases (attaques annoncées au sol, phase 2, IA « esquiver le boss »), combos entre classes, modificateurs de partie
const test = require('node:test');
const assert = require('node:assert');
const GD = require('../shared/constants');
const Game = require('../server/game/engine');
const ach = require('../server/achievements');

function makeGame(users = {}) {
  const db = { data: { settings: {} }, markDirty() {}, userById(id) { return users[id] || null; }, syncAttrPoints() {}, gearOf() { return {}; } };
  const io = { to: () => ({ emit() {} }), sockets: { sockets: new Map() } };
  return new Game(db, io);
}
const SQ = GD.BOSS_PHASE.SQUASH;
const basicMob = GD.MOB_IDS.find((id) => !GD.MOBS[id].boss && !GD.MOBS[id].ally && !GD.MOBS[id].abilities);
// héros posé à un endroit précis, sans cible ni mouvement parasite
function heroAt(g, cls, x, y, ai) {
  const h = g.addBot({ cls, level: 30 });
  h.x = x; h.y = y; h.hp = h.maxHp;
  h.ai = { ...GD.DEFAULT_AI, ...(ai || {}) };
  return h;
}

test('formes annoncées : le test « dans la zone » suit les ellipses dessinées au sol', () => {
  const g = makeGame();
  g.startRun(1);
  const c = { kind: 'telegraph', x: 500, y: 500, r: 100 };
  assert.ok(g.inTele(c, 500 + 99, 500));
  assert.ok(!g.inTele(c, 500 + 101, 500));
  assert.ok(g.inTele(c, 500, 500 + 100 * SQ - 1), 'hauteur écrasée (vue de 3/4)');
  assert.ok(!g.inTele(c, 500, 500 + 100 * SQ + 1));
  const ring = { kind: 'tring', x: 500, y: 500, r: 200, ri: 100 };
  assert.ok(!g.inTele(ring, 550, 500), 'sûr tout près du boss');
  assert.ok(g.inTele(ring, 650, 500));
  assert.ok(!g.inTele(ring, 710, 500), 'sûr loin du boss');
  const cone = { kind: 'tcone', x: 500, y: 500, r: 200, a: 0, half: 0.4 };
  assert.ok(g.inTele(cone, 650, 500), 'devant le boss');
  assert.ok(!g.inTele(cone, 350, 500), 'derrière le boss');
  assert.ok(!g.inTele(cone, 600, 500 + 100 * SQ), 'hors de l’angle');
  const cross = { kind: 'tcross', x: 500, y: 500, r: 300, w: 30, a: 0 };
  assert.ok(g.inTele(cross, 750, 500) && g.inTele(cross, 500, 500 - 250 * SQ), 'sur une fissure');
  assert.ok(!g.inTele(cross, 650, 500 + 150 * SQ), 'entre deux fissures (diagonale)');
  const line = { kind: 'tline', x: 100, y: 100, x2: 500, y2: 100, r: 40 };
  assert.ok(g.inTele(line, 300, 130) && !g.inTele(line, 300, 150) && !g.inTele(line, 560, 100));
});

test('attaque annoncée : le héros resté dedans est touché, celui qui en sort compte une esquive', () => {
  const g = makeGame();
  g.startRun(1);
  g.phase = 'wave';
  const boss = g.spawnMob('yeti', 800, 500, {});
  // (mages de feu : ni parade du paladin ni garde du soldat, résultat certain)
  const stay = heroAt(g, 'feu', 820, 510, { dodge: 'never' });
  const flee = heroAt(g, 'feu', 780, 500, { dodge: 'never' });
  g.mobAbility(boss, { type: 'slam', radius: 150, dmg: 1.5, cd: 6 });
  const z = g.zones.find((x) => x.kind === 'telegraph');
  assert.ok(z && z.inside.has(stay.id) && z.inside.has(flee.id) && z.d > 0, 'zone annoncée avec les héros présents');
  flee.x = 400; // sorti à temps
  const hp = stay.hp;
  z.t = 0.01;
  g.updateZones(0.05);
  assert.ok(stay.hp < hp, 'le héros resté dans la zone est touché');
  assert.strictEqual(flee.runDodges, 1, 'le héros sorti de la zone compte une esquive');
  assert.strictEqual(stay.runDodges, 0);
  // instantané : durée de l'annonce et élément
  g.mobAbility(boss, { type: 'ring', ri: 60, ro: 220, dmg: 1, cd: 7, el: 'frost' });
  const row = g.snapshot().z.find((r) => GD.NET.ZONE_KINDS[r[0]] === 'tring');
  assert.ok(row && row[5] === 60 && row[8] === GD.BOSS_PHASE.ELEMENTS.indexOf('frost') && row[7] > 0);
});

test('IA « esquiver le boss » : le héros sort de la zone (ou roule) avant l’impact ; réglage selon les PV', () => {
  for (const [mode, safe] of [['always', true], ['never', false]]) {
    const g = makeGame();
    g.startRun(1);
    g.phase = 'wave';
    const boss = g.spawnMob('yeti', 700, 700, {});
    boss.maxHp = boss.hp = 1e9;
    const h = heroAt(g, 'feu', 730, 705, { dodge: mode });
    g.mobHash.build(g.mobs);
    g.mobAbility(boss, { type: 'slam', radius: 150, dmg: 1.5, cd: 6 });
    const z = g.zones.find((x) => x.kind === 'telegraph');
    assert.ok(z && z.inside.has(h.id));
    const hp = h.hp;
    for (let i = 0; i < 30 && g.zones.includes(z); i++) { g.time += 0.05; g.updateHeroes(0.05); g.updateZones(0.05); }
    assert.ok(!g.zones.includes(z), 'impact résolu');
    if (safe) { assert.strictEqual(h.hp, hp, 'esquive : aucun dégât'); assert.strictEqual(h.runDodges, 1); }
    else assert.ok(h.hp < hp, 'sans esquive : touché');
  }
  const g = makeGame();
  g.startRun(1);
  const h = heroAt(g, 'glace', 700, 700, { dodge: 'always' });
  h.ai.dodge = 'hurt'; h.hp = h.maxHp;
  assert.ok(!g.dodgeOn(h), 'PV pleins : pas d’esquive');
  h.hp = h.maxHp * 0.3;
  assert.ok(g.dodgeOn(h), 'blessé : esquive');
  h.ai.dodge = 'never';
  assert.ok(!g.dodgeOn(h));
  assert.ok(GD.AI_OPTIONS.dodge.always && GD.DEFAULT_AI.dodge === 'always');
});

test('phase 2 à 50 % des PV : plus rapide, nouvelles attaques, cri annoncé, drapeau sur le stream', () => {
  for (const id of GD.MOB_IDS.filter((x) => GD.MOBS[x].boss)) {
    const p2 = GD.MOBS[id].p2;
    assert.ok(p2 && p2.name, `${id} : phase 2 nommée`);
    for (const ab of [...GD.MOBS[id].abilities, ...(p2.add || [])]) assert.ok(['slam', 'rain', 'ring', 'cone', 'cross', 'leap', 'summon', 'volley', 'charge'].includes(ab.type), `${id} : attaque ${ab.type}`);
  }
  const g = makeGame();
  g.startRun(1);
  g.phase = 'wave';
  heroAt(g, 'paladin', 900, 500);
  const m = g.spawnMob('yeti', 960, 520, {});
  const speed = m.speed, n = m.abil.length;
  g.damageMob(m, m.maxHp * 0.4, null);
  assert.ok(!m.phase2, 'encore en phase 1 à 60 %');
  g.damageMob(m, m.maxHp * 0.15, null);
  assert.ok(m.phase2 && m.speed > speed, 'phase 2 : plus rapide');
  assert.strictEqual(m.abil.length, n + GD.MOBS.yeti.p2.add.length, 'nouvelles attaques');
  assert.ok(g.zones.some((z) => z.kind === 'telegraph' && z.src === m), 'cri de rage annoncé');
  const s = g.snapshot();
  assert.strictEqual(s.bosses[0][4], 2, 'barre de vie : phase 2');
  const row = s.m.find((r) => r[0] === m.nid);
  assert.ok(row && row[5] & GD.NET.MF.ENRAGE, 'drapeau « enragé »');
  // la mort du boss efface ses attaques annoncées
  g.damageMob(m, m.maxHp, null);
  assert.ok(!g.zones.some((z) => z.src === m));
});

test('toutes les attaques de boss se déroulent sans erreur jusqu’à l’impact', () => {
  const g = makeGame();
  g.settings.difficulty = 0.05;
  g.startRun(1);
  g.phase = 'wave';
  for (let i = 0; i < 6; i++) heroAt(g, 'paladin', 860 + i * 30, 640);
  for (const id of GD.MOB_IDS.filter((x) => GD.MOBS[x].boss)) {
    const m = g.spawnMob(id, 900, 600, {});
    for (const ab of [...m.abil, ...(GD.MOBS[id].p2.add || [])]) g.mobAbility(m, { ...ab });
    for (let i = 0; i < 60; i++) { g.updateMobs(0.05); g.updateZones(0.05); }
    m.hp = 0; g.mobs = g.mobs.filter((x) => x !== m); g.zones = [];
  }
});

test('combos : toute paire de classes (hors Paysan) a un combo ; la paire de spécialisations passe avant la famille', () => {
  assert.strictEqual(GD.comboOf('glace', 'feu'), 'vapeur');
  assert.strictEqual(GD.comboOf('feu', 'glace'), 'vapeur');
  assert.strictEqual(GD.comboOf('glace', 'glace'), 'surcharge');
  assert.strictEqual(GD.comboOf('paladin', 'glace'), 'runique');
  assert.strictEqual(GD.comboOf('habitant', 'feu'), null);
  const cls = GD.CLASS_IDS.filter((c) => c !== 'habitant');
  for (const a of cls) for (const b of cls) assert.ok(GD.comboOf(a, b), `${a} + ${b}`);
  for (const id of GD.COMBO_IDS) assert.ok(GD.COMBOS[id].name && GD.COMBOS[id].icon && GD.COMBOS[id].desc, id);
});

test('combo : deux héros proches près d’un monstre déclenchent l’effet commun (une fois, puis temps de recharge)', () => {
  const u = { id: 'u1', pseudo: 'Joueur', stats: {} };
  const g = makeGame({ u1: u });
  g.startRun(1);
  g.phase = 'wave';
  const a = heroAt(g, 'glace', 700, 600);
  const b = heroAt(g, 'feu', 760, 600);
  a.isBot = false; a.userId = 'u1';
  const m = g.spawnMob(basicMob, 740, 700, {});
  m.maxHp = m.hp = 1e7;
  g.mobHash.build(g.mobs);
  const sent = [];
  const fx = g.fx.bind(g);
  g.fx = (e) => { sent.push(e); fx(e); };
  g.comboT = 0;
  g.updateCombos(0.05);
  assert.ok(m.hp < 1e7, 'le monstre subit l’explosion de vapeur');
  assert.ok(m.status.blind, 'aveuglé par la vapeur');
  assert.ok(sent.some((e) => e[0] === 'combo' && GD.COMBO_IDS[e[1]] === 'vapeur'), 'effet envoyé au stream');
  assert.strictEqual(a.runCombos, 1); assert.strictEqual(b.runCombos, 1);
  assert.strictEqual(ach.value(u, 'combos'), 1);
  assert.strictEqual(ach.value(u, 'comboKinds'), 1);
  // temps de recharge : pas de second combo tout de suite
  g.comboT = 0; g.time += 1;
  g.updateCombos(0.05);
  assert.strictEqual(a.runCombos, 1);
  // trop loin l'un de l'autre : rien
  const c = heroAt(g, 'archer', 1500, 300), d = heroAt(g, 'archer', 1500 + GD.COMBO.R + 40, 300);
  g.spawnMob(basicMob, 1550, 320, {});
  g.mobHash.build(g.mobs);
  g.comboT = 0;
  g.updateCombos(0.05);
  assert.ok(!c.runCombos && !d.runCombos);
});

test('combos : chaque effet s’applique sans erreur (soins, renforts, volées, zones, sommeil)', () => {
  const g = makeGame();
  g.startRun(1);
  g.phase = 'wave';
  for (const id of GD.COMBO_IDS) {
    const C = GD.COMBOS[id];
    const ca = GD.CLASSES[C.a].tier === 2 ? C.a : GD.CLASS_IDS.find((k) => GD.CLASSES[k].parent === C.a);
    const cb = GD.CLASSES[C.b].tier === 2 ? C.b : GD.CLASS_IDS.filter((k) => GD.CLASSES[k].parent === C.b).pop();
    g.heroes.clear(); g.mobs = []; g.zones = []; g.projectiles = [];
    const a = heroAt(g, ca, 700, 600), b = heroAt(g, cb, 760, 600);
    a.hp = a.maxHp / 2;
    g.spawnMob(basicMob, 740, 700, {});
    g.mobHash.build(g.mobs);
    g.triggerCombo(id, a, b);
    if (C.heal) assert.ok(a.hp > a.maxHp / 2, `${id} : soin`);
    if (C.buff) for (const k of Object.keys(C.buff)) assert.ok(a.buffs[k] > 0 && b.buffs[k] > 0, `${id} : ${k}`);
    if (C.volley) assert.ok(g.projectiles.length > 0, `${id} : volée`);
    if (C.zone) assert.ok(g.zones.some((z) => z.kind === C.zone.kind), `${id} : zone`);
    for (let i = 0; i < 20; i++) g.tick(0.05);
  }
});

test('modificateurs de partie : tirage sans répétition, effets sur les monstres et les boss', () => {
  for (const id of GD.TWIST_IDS) {
    const T = GD.TWISTS[id];
    assert.ok(T.name && T.icon && T.desc && T.short, id);
    for (let i = 0; i < 20; i++) { const n = GD.pickTwist(id); assert.ok(GD.TWISTS[n] && n !== id); }
  }
  const plain = makeGame(), nuee = makeGame(), twins = makeGame();
  plain.startRun(1); nuee.startRun(1, { twist: 'nuee' }); twins.startRun(1, { twist: 'deuxboss' });
  assert.strictEqual(plain.run.twist, null);
  assert.strictEqual(nuee.run.twist, 'nuee');
  assert.strictEqual(nuee.modeInfo().twist, 'nuee');
  const bad = makeGame();
  bad.startRun(1, { twist: 'inconnu' });
  assert.strictEqual(bad.run.twist, null, 'modificateur inconnu ignoré');
  bad.startRun(1, { twist: 'constructor' });
  assert.strictEqual(bad.run.twist, null, 'propriété héritée ignorée');
  assert.ok(GD.isTwist('nuit') && !GD.isTwist('toString') && !GD.isTwist(undefined) && !GD.isTwist({}));
  // PV des monstres (hors boss) et nombre de monstres
  const hp = (g) => { const m = g.spawnMob(basicMob, 100, 100, {}); return m.maxHp; };
  assert.ok(Math.abs(hp(nuee) / hp(plain) - GD.TWISTS.nuee.mobHp) < 0.02);
  plain.buildWave(3); nuee.buildWave(3);
  assert.ok(nuee.run.waveTotal > plain.run.waveTotal * 1.3, 'plus de monstres');
  // boss en double : deux boss, chacun moins résistant
  const w = GD.MOBS.yeti ? Object.keys(GD.BOSS_WAVES).map(Number).find((x) => GD.BOSS_WAVES[x].includes('yeti')) : 5;
  plain.buildWave(w); twins.buildWave(w);
  assert.strictEqual(twins.run.bossCount, plain.run.bossCount * 2);
  const bh = (g) => g.spawnMob(g.run.bossPending[0], 100, 100, {}).maxHp;
  assert.ok(Math.abs(bh(twins) / bh(plain) - GD.TWISTS.deuxboss.bossDouble) < 0.02);
  // brouillard : les héros chassent moins loin
  const fog = makeGame();
  fog.startRun(1, { twist: 'brouillard' });
  assert.strictEqual(fog.twistVal('hunt', Infinity), GD.TWISTS.brouillard.hunt);
  assert.strictEqual(plain.twistVal('hunt', Infinity), Infinity);
});

test('succès et moments forts des nouveautés', () => {
  const ids = GD.ACHIEVEMENTS.map((a) => a.stat);
  for (const s of ['dodges', 'combos', 'comboKinds', 'winsTwist']) assert.ok(ids.includes(s), s);
  const hl = GD.MVP.HIGHLIGHTS.map((x) => x[0]);
  assert.ok(hl.includes('runDodges') && hl.includes('runCombos'));
});
