'use strict';
// Compétences des armes des expéditions (touche E) : une par arme, chacune avec son effet ; bornes de l'anti-triche
const test = require('node:test');
const assert = require('node:assert');
const GD = require('../shared/constants');
const X = require('../shared/expedition');
const AC = require('../server/anticheat');

const M = GD.MINI;
// salle de test : le héros à gauche, des monstres (immobiles : gelés) aux positions données
function arena(weapon, spots, o) {
  o = o || {};
  const room = { mode: o.mode || 'mine', room: 5, type: 'normal', tier: 0, seed: 3, decor: 0, sub: 0, entry: { x: 300, y: 300, side: null }, exit: { kind: 'hole', x: 900, y: 480, r: 30 },
    fountain: null, nodes: [], mobs: spots.map(([x, y], i) => ({ i, ...X.mobStats(o.type || 'gobelin', 5, ''), x, y, drops: [] })), exitDelay: 99, boss: -1, noReinf: true };
  for (const m of room.mobs) { m.hp = m.max = o.hp || 5000; m.beh = null; m.ranged = null; }
  const s = X.createSim({ room, weapon, hp: o.heroHp || 100, max: 100, dmg: 10, crit: 0, armor: 0, shield: 20, pets: [], potions: 0, bag: [], bagCap: 5, cart: null, killed: [], harv: {}, picked: {}, extra: [] });
  for (const m of s.mobs) { m.frozen = o.free ? 0 : 99; m.aggro = true; }
  return s;
}
const step = (s, n, inp, dt = 1 / 60) => { for (let i = 0; i < n; i++) X.stepSim(s, dt, typeof inp === 'function' ? inp(i) : inp || {}); };
const lost = (m) => m.max - m.hp;
const aim = (x, y, more) => ({ ax: x, ay: y, ...(more || {}) });

test('compétences : une par arme, toutes différentes, avec nom, icône, recharge et description', () => {
  const seen = new Set();
  for (const [id, W] of Object.entries(M.WEAPONS)) {
    const SK = GD.miniSkill(id);
    assert.ok(M.SKILLS[W.sk], `${id} : compétence ${W.sk} définie`);
    assert.strictEqual(SK.id, W.sk);
    assert.ok(!seen.has(SK.id), `${id} : compétence propre (${SK.id})`);
    seen.add(SK.id);
    assert.ok(SK.name && SK.icon && SK.desc && SK.cd >= 5, `${id} : nom, icône, description, recharge`);
    assert.ok(GD.miniSkillPeak(SK) > 0);
  }
  assert.strictEqual(GD.miniSkill('inconnue').id, 'tourbillon', 'arme inconnue : l’épée');
});

test('Tourbillon (épée) : tous les monstres autour du héros', () => {
  const s = arena('epee', [[360, 300], [300, 370], [600, 300]]);
  step(s, 1, aim(400, 300, { skill: true }));
  const [a, b, far] = s.mobs;
  assert.ok(lost(a) >= 20 && lost(b) >= 20, 'les monstres proches sont touchés');
  assert.strictEqual(lost(far), 0, 'pas celui qui est loin');
  assert.ok(s.hero.skillCd > 5.9, 'recharge');
});

test('Séisme (marteau) : une onde devant le héros, qui étourdit et interrompt les attaques préparées', () => {
  const s = arena('marteau', [[420, 300], [540, 310], [300, 420]], { free: true });
  for (const m of s.mobs) m.frozen = 0;
  s.mobs[1].cast = { kind: 'charge', phase: 0, t: 1, T: 1, a: Math.PI, len: 200, w: 30 };
  step(s, 1, aim(600, 300, { skill: true }));
  step(s, 40, aim(600, 300));
  const [a, b, side] = s.mobs;
  assert.ok(lost(a) > 0 && lost(b) > 0, 'devant : touchés');
  assert.strictEqual(lost(side), 0, 'sur le côté : épargné');
  assert.ok(b.stun > 0.5 && !b.cast, 'étourdi, sa charge interrompue');
});

test('Moulinet (hache) : plusieurs frappes autour du héros, en avançant ; la roulade l’arrête', () => {
  const s = arena('hache', [[360, 300]], { hp: 1e6 });
  step(s, 1, aim(400, 300, { skill: true }));
  step(s, 140, aim(400, 300));
  const m = s.mobs[0], per = Math.round(10 * M.SKILLS.moulinet.dmg);
  assert.strictEqual(lost(m), per * M.SKILLS.moulinet.n, `${M.SKILLS.moulinet.n} frappes`);
  assert.ok(!(s.hero.spinT > 0), 'puis il s’arrête');
  const s1 = arena('hache', [[360, 300]], { hp: 1e6 });
  step(s1, 1, aim(400, 300, { skill: true }));
  step(s1, 60, aim(400, 300, { mx: 1 }));
  assert.ok(s1.hero.x > 300 + 60 && s1.hero.spinT > 0, 'il avance en tournoyant');
  const s2 = arena('hache', [[360, 300]], { hp: 1e6 });
  step(s2, 1, aim(400, 300, { skill: true }));
  step(s2, 2, aim(400, 300, { roll: true, mx: -1 }));
  assert.strictEqual(s2.hero.spinT, 0, 'roulade : moulinet arrêté');
  // pendant qu'il tournoie, une partie des coups est déviée
  const s3 = arena('hache', [[360, 300]], { hp: 1e6 }), s4 = arena('hache', [[360, 300]], { hp: 1e6 });
  step(s3, 1, aim(400, 300, { skill: true }));
  const hit = (sx) => { sx.hero.iframes = 0; return X.hurtHero(sx, 40, {}); };
  assert.ok(s3.hero.spinT > 0);
  hit(s3); hit(s4);
  assert.strictEqual(s3.hero.max - s3.hero.hp, Math.round(40 * (1 - M.SKILLS.moulinet.ward)), 'dégâts réduits en tournoyant');
  assert.strictEqual(s4.hero.max - s4.hero.hp, 40, 'dégâts normaux sinon');
});

test('Percée (lance) : ruée qui transperce une ligne de monstres, invulnérable', () => {
  const s = arena('lance', [[380, 300], [470, 305], [420, 420]]);
  step(s, 1, aim(700, 300, { skill: true }));
  assert.ok(s.hero.invT > 0, 'invulnérable');
  step(s, 30, aim(700, 300));
  const [a, b, off] = s.mobs;
  assert.ok(lost(a) === 20 && lost(b) === 20, 'les deux monstres sur la ligne, une fois chacun');
  assert.strictEqual(lost(off), 0);
  assert.ok(s.hero.x > 500, `le héros a filé (${Math.round(s.hero.x)})`);
  assert.ok(!s.hero.dash);
});

test('Pas de l’ombre (dagues) : 3 sauts dans le dos des monstres, coups critiques ; rien sans cible', () => {
  const s = arena('dagues', [[420, 300], [480, 380], [900, 300]]);
  step(s, 1, aim(420, 300, { skill: true }));
  step(s, 40, aim(420, 300));
  const [a, b, far] = s.mobs, hit = Math.round(10 * M.SKILLS.ombre.dmg * 2);
  assert.strictEqual(lost(a) + lost(b), hit * 3, '3 coups critiques');
  assert.ok(lost(a) > 0 && lost(b) > 0, 'sur les deux monstres proches');
  assert.strictEqual(lost(far), 0, 'pas sur celui hors de portée');
  assert.ok(s.events.some((e) => e.k === 'shadow'));
  const s2 = arena('dagues', [[1000, 300]]);
  step(s2, 1, aim(1000, 300, { skill: true }));
  assert.ok(s2.hero.skillCd < 1 && s2.events.some((e) => e.k === 'noTarget'), 'aucune cible : pas de recharge complète');
});

test('Moisson (faux) : grand cercle, des PV rendus par monstre touché (plafonnés)', () => {
  const s = arena('faux', [[400, 300], [300, 420], [200, 300], [300, 190], [380, 380], [230, 230], [900, 300]], { heroHp: 40 });
  step(s, 1, aim(400, 300, { skill: true }));
  assert.strictEqual(s.mobs.filter((m) => lost(m) > 0).length, 6, '6 monstres dans le cercle');
  const SK = M.SKILLS.moisson;
  assert.ok(SK.healMax < 6, 'plafond plus bas que le nombre de monstres touchés');
  assert.strictEqual(s.hero.hp, 40 + SK.healMax * Math.round(100 * SK.heal), 'PV rendus par monstre, plafonnés');
});

test('Pluie de flèches (arc court) : 6 volées sur la zone visée', () => {
  const s = arena('arc', [[600, 300], [640, 330], [600, 450]], { hp: 1e6 });
  step(s, 1, aim(600, 300, { skill: true }));
  step(s, 180, aim(600, 300));
  const per = Math.round(10 * M.SKILLS.pluie.dmg), [a, b, out] = s.mobs;
  assert.strictEqual(lost(a), per * M.SKILLS.pluie.n);
  assert.strictEqual(lost(b), per * M.SKILLS.pluie.n);
  assert.strictEqual(lost(out), 0, 'hors de la zone');
});

test('Carreau explosif (arbalète) : explose au premier monstre touché, dégâts autour', () => {
  const s = arena('arbalete', [[560, 300], [610, 330], [560, 460]], { hp: 1e6 });
  step(s, 1, aim(560, 300, { skill: true }));
  step(s, 60, aim(560, 300));
  const d = Math.round(10 * M.SKILLS.explosif.dmg), [a, b, out] = s.mobs;
  assert.strictEqual(lost(a), d, 'la cible : l’explosion seulement');
  assert.strictEqual(lost(b), d, 'son voisin aussi');
  assert.strictEqual(lost(out), 0);
  assert.ok(s.events.some((e) => e.k === 'heroBoom'));
});

test('Tir chargé (arc long) : bien bandé, la flèche transperce tout et frappe plus fort ; le bouclier détend l’arc', () => {
  const run = (frames) => {
    const s = arena('arclong', [[560, 300], [700, 300], [840, 300]], { hp: 1e6 });
    step(s, 1, aim(900, 300, { skill: true, skillHold: true }));
    step(s, frames, aim(900, 300, { skillHold: true }));
    step(s, 60, aim(900, 300));
    return s;
  };
  const full = run(90), quick = run(1), SK = M.SKILLS.tircharge;
  assert.ok(full.mobs.every((m) => lost(m) === Math.round(10 * SK.max)), 'pleine charge : les 3 monstres, dégâts max');
  assert.ok(quick.mobs[0].max - quick.mobs[0].hp < 10 * SK.max * 0.4, 'à peine bandé : faible');
  assert.ok(full.hero.skillCd > SK.cd - 1.2, 'recharge au relâchement');
  const s = arena('arclong', [[560, 300]]);
  step(s, 1, aim(900, 300, { skill: true, skillHold: true }));
  step(s, 10, aim(900, 300, { skillHold: true }));
  assert.ok(s.hero.charge > 0, 'il bande l’arc');
  step(s, 1, aim(900, 300, { skillHold: true, shield: true }));
  assert.strictEqual(s.hero.charge, null, 'bouclier : arc détendu');
  assert.strictEqual(s.projs.length, 0, 'sans tirer');
});

test('Nova (bâton arcanique) : explosion à la visée', () => {
  const s = arena('baton', [[520, 300], [560, 320], [520, 480]]);
  step(s, 1, aim(520, 300, { skill: true }));
  const d = Math.round(10 * M.SKILLS.nova.dmg);
  assert.deepStrictEqual(s.mobs.map(lost), [d, d, 0]);
});

test('Blizzard (bâton de givre) : ralentit, puis gèle ceux qui y restent', () => {
  const s = arena('givre', [[560, 300], [560, 520]], { free: true, hp: 1e6 });
  step(s, 1, aim(560, 300, { skill: true }));
  step(s, 30, aim(560, 300));
  const [a, out] = s.mobs;
  assert.ok(a.chillT > 0 && a.chillK < 1, 'ralenti');
  assert.ok(!(out.chillT > 0), 'hors de la zone : rien');
  step(s, 70, aim(560, 300));
  assert.ok(a.frozen > 0, 'gelé après 1,5 s dans la tempête');
  step(s, 120, aim(560, 300));
  assert.ok(lost(a) > 0 && s.heroFx.length === 0, 'dégâts, puis la tempête se dissipe');
});

test('Météore (bâton de feu) : annoncé au sol, puis impact et brûlure', () => {
  const s = arena('feu', [[560, 300], [560, 500]], { hp: 1e6 });
  step(s, 1, aim(560, 300, { skill: true }));
  assert.ok(s.heroFx.some((f) => f.k === 'meteor'), 'zone annoncée');
  step(s, 30, aim(560, 300));
  assert.strictEqual(lost(s.mobs[0]), 0, 'pas encore tombé');
  step(s, 30, aim(560, 300));
  assert.ok(lost(s.mobs[0]) >= Math.round(10 * M.SKILLS.meteore.dmg) && s.mobs[0].pdot, 'impact et brûlure');
  assert.strictEqual(lost(s.mobs[1]), 0);
});

test('anti-triche : la borne de dégâts par seconde couvre chaque compétence (rythme maximal)', () => {
  for (const id of Object.keys(M.WEAPONS)) {
    const SK = GD.miniSkill(id), L = AC.miniLimits({ weapon: id, dmg: 10, pets: [], mode: 'mine' }, null);
    assert.ok(L.dps >= (10 * GD.miniSkillPeak(SK)) / SK.cd, `${id} : borne ${L.dps.toFixed(1)}`);
    // ruée et sauts de l'ombre : un monstre peut tomber dès l'entrée dans la salle, sans s'approcher à pied
    assert.strictEqual(L.contact, ['percee', 'ombre'].includes(SK.id) ? 0 : 0.4, `${id} : temps d'approche`);
  }
});
