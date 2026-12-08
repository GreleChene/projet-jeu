'use strict';
// Gardiens des expéditions : attaques annoncées au sol, phase 2 à 50 % des PV, 2 sbires une seule fois, validation du serveur
const test = require('node:test');
const assert = require('node:assert');
const GD = require('../shared/constants');
const X = require('../shared/expedition');
const mini = require('../server/mini');

const M = GD.MINI, G = M.GUARD, T0 = 1e12;
const user = () => ({ cls: 'paladin', level: 30, attrs: GD.emptyAttrs(), skills: {}, gold: 0, xp: 0 });
const fixed = (v) => () => v;
// salle de gardien de test : le gardien au centre, le héros à (hx, hy)
function bossRoom(type, hx, hy, extra) {
  const room = { mode: 'mine', room: 10, type: 'gardien', tier: 0, seed: 1, decor: 0, sub: 0, entry: { x: hx, y: hy, side: null }, exit: { kind: 'hole', x: 820, y: 480, r: 30 },
    fountain: null, nodes: [], mobs: [{ i: 0, ...X.mobStats(type, 10, 'boss'), x: 480, y: 300, drops: [] }], exitDelay: 10, boss: 0 };
  const s = X.createSim({ room, cls: 'paladin', hp: 1e6, max: 1e6, dmg: 10, crit: 0, armor: 0, shield: 0, pets: [], potions: 0, bag: [], bagCap: 5, cart: null, killed: [], harv: {}, picked: {}, extra: [], ...(extra || {}) });
  const B = s.mobs[0];
  B.intro = 0; B.aggro = true;
  return { s, B };
}
const step = (s, n, dt = 0.02) => { for (let i = 0; i < n; i++) X.stepSim(s, dt, {}); };

test('gardiens : chacun a ses attaques, une phase 2 et des sbires de sa zone (jamais diviseurs ni explosifs)', () => {
  for (const [mode, MD] of Object.entries(M.MODES)) {
    const zoneMobs = new Set(MD.mobs.flat());
    for (const b of MD.bosses) {
      const D = G.BOSSES[b.type];
      assert.ok(D, `${b.type} : gardien défini`);
      assert.ok(D.atk.length >= 2 && D.atk.length <= 3, `${b.type} : 2 ou 3 attaques`);
      for (const k of [...D.atk, D.p2]) assert.ok(G.ATTACKS[k], `${b.type} : attaque ${k}`);
      assert.ok(!D.atk.includes(D.p2), `${b.type} : la phase 2 ajoute une attaque nouvelle`);
      assert.ok(G.ELEMENTS[D.el], `${b.type} : élément ${D.el}`);
      assert.ok(zoneMobs.has(D.minion), `${b.type} : sbire de la zone ${mode}`);
      const beh = M.MOB_BEHAVIOR[D.minion].b;
      assert.ok(beh !== 'split' && beh !== 'bomb', `${b.type} : sbire ni diviseur ni explosif`);
      assert.ok(['shield', 'heal'].includes(D.role));
      assert.ok(GD.MOBS[b.type].p2 && GD.MOBS[b.type].p2.name, `${b.type} : phase 2 nommée (défense de tour)`);
      assert.ok(D.title, `${b.type} : surnom`);
    }
  }
});

// coup de dégâts fixes sur le gardien (projectile du héros posé sur lui)
function hitBoss(s, B, dmg) {
  s.projs.push({ owner: 'hero', x: B.x, y: B.y - B.r, vx: 0, vy: 0, life: 1, dmg, kind: 'arrow', r: 8, scale: 1 });
  X.stepSim(s, 0.02, {});
}
// phase 2 déclenchée par un coup, puis les sbires (immobiles : gelés)
function toPhase2(s, B) {
  B.hp = Math.round(B.max * G.AT) + 5;
  hitBoss(s, B, 20);
  step(s, Math.ceil(G.roar / 0.02) + 5);
  for (const m of s.mobs) m.frozen = 99;
  return s.mobs.filter((m) => m.minion);
}

test('gardiens : entrée en scène, puis phase 2 à 50 % (cri), 2 sbires une seule fois, qui s’enfuient à sa mort', () => {
  const { s, B } = bossRoom('golem_ancien', 200, 300);
  B.intro = G.intro; B.aggro = false;
  X.stepSim(s, 0.02, {});
  assert.ok(s.events.some((e) => e.k === 'bossIntro'), 'entrée en scène annoncée');
  assert.ok(!B.aggro, 'il ne bouge pas pendant son entrée');
  step(s, Math.ceil(G.intro / 0.02) + 2);
  assert.ok(B.aggro, 'puis il attaque');
  // un coup qui le fait passer sous la moitié : cri, puis 2 sbires
  s.events.length = 0;
  B.hp = Math.round(B.max * G.AT) + 5;
  hitBoss(s, B, 20);
  assert.ok(B.p2 && B.cast && B.cast.kind === 'roar', 'phase 2 : il rugit');
  assert.ok(s.events.some((e) => e.k === 'roar'));
  assert.ok(!s.mobs.some((m) => m.minion), 'les sbires arrivent après le cri');
  step(s, Math.ceil(G.roar / 0.02) + 5);
  const mins = s.mobs.filter((m) => m.minion);
  assert.strictEqual(mins.length, G.minions, '2 sbires');
  assert.deepStrictEqual(mins.map((m) => m.i), [X.MINION0, X.MINION0 + 1]);
  assert.ok(mins.every((m) => m.type === G.BOSSES.golem_ancien.minion && m.xp === 0 && m.drops.length === 0), 'ni XP ni butin');
  // soigné au-dessus de la moitié puis de nouveau dessous : pas d'autres sbires
  B.hp = B.max;
  hitBoss(s, B, Math.round(B.max * 0.7));
  step(s, 200);
  assert.strictEqual(s.mobs.filter((m) => m.minion).length, G.minions, 'une seule fois');
  // à sa mort, ses sbires s'enfuient (sans compter comme tués)
  B.hp = 1;
  hitBoss(s, B, 50);
  assert.ok(B.dead);
  assert.ok(s.mobs.filter((m) => m.minion).every((m) => m.dead && m.fled), 'sbires enfuis');
  assert.ok(![X.MINION0, X.MINION0 + 1].some((i) => s.killed.has(i)), 'pas comptés comme tués');
});

test('gardiens : sbires protecteurs (−30 % de dégâts chacun) et soigneurs (1,5 % des PV par seconde chacun)', () => {
  // protecteurs : le Loup alpha et sa meute
  let { s, B } = bossRoom('loup_alpha', 200, 300);
  assert.strictEqual(toPhase2(s, B).filter((m) => m.minion === 'shield').length, 2);
  let hp0 = B.hp;
  hitBoss(s, B, 100);
  assert.strictEqual(hp0 - B.hp, Math.round(100 * (1 - 2 * G.shield)), '2 protecteurs : −60 %');
  s.mobs.find((m) => m.i === X.MINION0).hp = 1;
  s.projs.push({ owner: 'hero', x: s.mobs.find((m) => m.i === X.MINION0).x, y: s.mobs.find((m) => m.i === X.MINION0).y - 12, vx: 0, vy: 0, life: 1, dmg: 99, kind: 'arrow', r: 8, scale: 1 });
  X.stepSim(s, 0.02, {});
  hp0 = B.hp;
  hitBoss(s, B, 100);
  assert.strictEqual(hp0 - B.hp, Math.round(100 * (1 - G.shield)), 'un protecteur tué : −30 %');
  // soigneurs : le Golem de givre ancien et ses esprits
  ({ s, B } = bossRoom('golem_ancien', 200, 300));
  assert.strictEqual(toPhase2(s, B).filter((m) => m.minion === 'heal').length, 2);
  B.hp = Math.round(B.max * 0.4);
  const before = B.hp;
  step(s, 50); // 1 s
  assert.ok(Math.abs(B.hp - before - 2 * G.heal * B.max) <= 2, `2 soigneurs : +3 % par seconde (${B.hp - before})`);
  assert.ok(s.events.some((e) => e.k === 'bossHeal'));
});

test('gardiens : un héros visiblement hors d’une zone annoncée n’est jamais touché ; dedans, il l’est', () => {
  const shapes = {
    slam: (B) => [{ x: B.x + G.ATTACKS.slam.r - 5, y: B.y }, { x: B.x + G.ATTACKS.slam.r + 16, y: B.y }],
    ring: (B) => [{ x: B.x + (G.ATTACKS.ring.r0 + G.ATTACKS.ring.r1) / 2, y: B.y }, { x: B.x + G.ATTACKS.ring.r0 - 16, y: B.y }],
    line: (B) => [{ x: B.x + 300, y: B.y + G.ATTACKS.line.w / 2 - 4 }, { x: B.x + 300, y: B.y + G.ATTACKS.line.w / 2 + 16 }],
    gcross: (B) => [{ x: B.x, y: B.y + 200 }, { x: B.x + 170, y: B.y + 170 }],
    gcone: (B) => [{ x: B.x + 200, y: B.y }, { x: B.x - 150, y: B.y }]
  };
  const cast = {
    slam: (B) => ({ kind: 'slam', t: 0.05, T: 1, x: B.x, y: B.y, r: G.ATTACKS.slam.r, el: 'hit' }),
    ring: (B) => ({ kind: 'ring', t: 0.05, T: 1, x: B.x, y: B.y, r0: G.ATTACKS.ring.r0, r1: G.ATTACKS.ring.r1, el: 'hit' }),
    line: (B) => ({ kind: 'line', t: 0.05, T: 1, x: B.x, y: B.y, a: 0, len: G.ATTACKS.line.len, w: G.ATTACKS.line.w, el: 'hit' }),
    gcross: (B) => ({ kind: 'gcross', t: 0.05, T: 1, x: B.x, y: B.y, a: 0, len: G.ATTACKS.cross.len, w: G.ATTACKS.cross.w, el: 'hit' }),
    gcone: (B) => ({ kind: 'gcone', t: 0.05, T: 1, a: 0, len: G.ATTACKS.cone.len, half: G.ATTACKS.cone.half, el: 'hit' })
  };
  for (const k of Object.keys(shapes)) {
    for (const [j, inside] of [[0, true], [1, false]]) {
      const { s, B } = bossRoom('golem_obsidienne', 100, 100);
      const p = shapes[k](B)[j];
      s.hero.x = p.x; s.hero.y = p.y;
      B.cast = cast[k](B); B.gcd = 99; B.cdT = 99;
      const hp0 = s.hero.hp;
      X.stepSim(s, 0.06, {});
      assert.strictEqual(s.hero.hp < hp0, inside, `${k} : héros ${inside ? 'dedans touché' : 'dehors épargné'}`);
    }
  }
});

test('gardiens (serveur) : sbires pas avant la moitié des PV du gardien, sans XP ; un 3e sbire n’existe pas', () => {
  const u = user();
  const run = mini.start(u, 'mine', {}, { now: T0, rnd: fixed(0.3) });
  run.room = 9; run.roomAt = 0; run.cur.reward = 'done';
  mini.act(u, { action: 'exit' }, { now: T0 + 1e9 });
  assert.strictEqual(run.type, 'gardien');
  const t = T0 + 1e9;
  // trop tôt : le gardien ne peut pas déjà être à la moitié de ses PV
  mini.act(u, { action: 'sync', report: { k: [X.MINION0] } }, { now: t + 500 });
  assert.ok(!run.cur.killed.includes(X.MINION0), 'refusé pour l’instant');
  const xp0 = run.xp, kills0 = run.kills;
  mini.act(u, { action: 'sync', report: { k: [X.MINION0, X.MINION0 + 1] } }, { now: t + 600e3 });
  assert.ok(run.cur.killed.includes(X.MINION0) && run.cur.killed.includes(X.MINION0 + 1));
  assert.strictEqual(run.kills, kills0 + 2);
  assert.strictEqual(run.xp, xp0, 'aucune XP');
  // un 3e sbire n'existe pas
  mini.act(u, { action: 'sync', report: { k: [X.MINION0 + 2] } }, { now: t + 600e3 });
  assert.ok(!run.cur.killed.includes(X.MINION0 + 2));
  assert.ok(u.cheat && u.cheat.log.some((l) => l.kind === 'rapport'), 'monstre inexistant signalé');
});
