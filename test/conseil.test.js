'use strict';
// La salle du Conseil (tchat), lancements automatiques, fin de partie automatique, IA « Garder le nord / sud / est / ouest »
const test = require('node:test');
const assert = require('node:assert');
const GD = require('../shared/constants');
const { createChat, ChatError, clean } = require('../server/chat');
const AC = require('../server/anticheat');
const Game = require('../server/game/engine');

function makeChat() {
  const users = {};
  const db = { data: {}, markDirty() {}, userById: (id) => users[id] || null };
  const posted = [];
  const chat = createChat({ db, AC, isAdmin: (u) => u.role === 'admin', titleOf: () => 'Conseiller', onPost: (u) => posted.push(u.id) });
  const mk = (id, extra) => (users[id] = { id, pseudo: id, cls: 'habitant', ...(extra || {}) });
  return { chat, db, mk, posted };
}

test('tchat : texte nettoyé et borné, débit limité, pas de doublon immédiat', () => {
  assert.strictEqual(clean('  salut\u0000 \n\n tout   le monde​ '), 'salut tout le monde');
  assert.strictEqual([...clean('é'.repeat(500))].length, GD.CHAT.MAX_LEN);
  const { chat, mk, posted } = makeChat();
  const u = mk('Alice' + Math.random());
  const t0 = Date.now();
  const m = chat.post(u, '<b>bonjour</b>', t0);
  assert.strictEqual(m.x, '<b>bonjour</b>', 'le texte est gardé tel quel (affiché comme du texte par la page)');
  assert.strictEqual(m.t, 'Conseiller');
  assert.deepStrictEqual(posted, [u.id], 'compté pour les succès');
  assert.throws(() => chat.post(u, '<b>bonjour</b>', t0 + 1000), ChatError, 'même message juste après : refusé');
  assert.throws(() => chat.post(u, '   ', t0 + 1000), ChatError, 'message vide');
  chat.post(u, 'deux', t0 + 1100);
  chat.post(u, 'trois', t0 + 1200);
  assert.throws(() => chat.post(u, 'quatre', t0 + 1300), /Doucement/, 'rafale trop rapide');
  chat.post(u, 'cinq', t0 + 1300 + 2100);
  assert.strictEqual(chat.history().length, 4);
});

test('tchat : seuls les derniers messages sont gardés ; banni et muet ne peuvent pas écrire ; modération', () => {
  const { chat, mk } = makeChat();
  let t = Date.now();
  for (let i = 0; i < GD.CHAT.KEEP + 20; i++) chat.post(mk('U' + i + Math.random()), 'message ' + i, (t += 10));
  const h = chat.history();
  assert.strictEqual(h.length, GD.CHAT.KEEP);
  assert.strictEqual(h[h.length - 1].x, `message ${GD.CHAT.KEEP + 19}`);
  assert.throws(() => chat.post(mk('Banni', { banned: true }), 'coucou'), ChatError);
  const b = mk('Bavard' + Math.random()), adm = mk('admin' + Math.random(), { role: 'admin' });
  const m = chat.post(b, 'spam');
  assert.strictEqual(chat.post(adm, 'calme-toi').a, true, 'message de l’admin signalé');
  assert.ok(chat.mute(m.id), 'l’admin rend muet l’auteur');
  assert.throws(() => chat.post(b, 'encore'), /silence/);
  chat.mute(m.id, 0);
  assert.ok(chat.post(b, 'pardon'), 'la parole est rendue');
  assert.ok(chat.remove(m.id));
  assert.ok(!chat.history().some((x) => x.id === m.id), 'message supprimé');
  assert.strictEqual(chat.remove('inconnu'), false);
});

test('lancements automatiques : horaires toutes les N heures à partir de l’heure de référence', () => {
  assert.deepStrictEqual(GD.autoSlots('23:00', 2).map(GD.hhmm), ['01:00', '03:00', '05:00', '07:00', '09:00', '11:00', '13:00', '15:00', '17:00', '19:00', '21:00', '23:00']);
  assert.deepStrictEqual(GD.autoSlots('23:00', 24).map(GD.hhmm), ['23:00']);
  assert.deepStrictEqual(GD.autoSlots('20:30', 6).map(GD.hhmm), ['02:30', '08:30', '14:30', '20:30']);
  assert.deepStrictEqual(GD.autoSlots('23:00', 5).map(GD.hhmm), ['23:00'], 'intervalle invalide : une fois par jour');
  assert.deepStrictEqual(GD.autoSlots('n’importe quoi', 2), []);
  assert.deepStrictEqual(GD.nextAutoSlot('23:00', 2, 22 * 60), { at: 23 * 60, tomorrow: false });
  assert.deepStrictEqual(GD.nextAutoSlot('23:00', 2, 23 * 60 + 5), { at: 60, tomorrow: true });
  assert.deepStrictEqual(GD.nextAutoSlot('23:00', 2, 9 * 60), { at: 11 * 60, tomorrow: false });
});

function makeGame() {
  const db = { data: { settings: {} }, markDirty() {}, userById() { return null; }, syncAttrPoints() {}, gearOf() { return {}; } };
  const io = { to: () => ({ emit() {} }), sockets: { sockets: new Map() } };
  return new Game(db, io);
}

test('fin de partie : retour automatique à l’attente endDelay minutes après la défaite', () => {
  const g = makeGame();
  assert.strictEqual(g.settings.endDelay, 5);
  g.addBot();
  g.startRun(1);
  g.gameOver();
  assert.strictEqual(g.phase, 'gameover');
  const left = g.publicRunInfo().endsIn;
  assert.ok(left > 290 && left <= 300, 'environ 5 min affichées');
  g.tick(0.05);
  assert.strictEqual(g.phase, 'gameover', 'l’écran de fin reste affiché');
  g.run.endAt = Date.now() - 1;
  g.tick(0.05);
  assert.strictEqual(g.phase, 'lobby', 'retour à l’attente');
  // 0 : l'écran reste jusqu'à la validation de l'admin
  g.settings.endDelay = 0;
  g.startRun(1);
  g.gameOver();
  assert.strictEqual(g.run.endAt, null);
});

test('IA « Garder un côté » : le héros vise les monstres de son côté et s’y promène', () => {
  const { WORLD } = GD;
  assert.strictEqual(GD.sectorOf(WORLD.CX, 40), 'nord');
  assert.strictEqual(GD.sectorOf(WORLD.CX, WORLD.H - 40), 'sud');
  assert.strictEqual(GD.sectorOf(WORLD.W - 40, WORLD.CY), 'est');
  assert.strictEqual(GD.sectorOf(40, WORLD.CY), 'ouest');
  const g = makeGame();
  const h = g.addBot({ level: 10 });
  g.startRun(1);
  h.x = WORLD.CX; h.y = WORLD.CY + 60;
  const mob = (x, y) => ({ hp: 100, maxHp: 100, x, y, size: 10, status: {} });
  const west = mob(WORLD.CX - 330, WORLD.CY + 40), north = mob(WORLD.CX + 30, WORLD.CY - 380);
  g.mobs = [west, north];
  h.ai = { ...GD.DEFAULT_AI, stance: 'offensive', zone: 'libre' };
  assert.strictEqual(g.chooseTarget(h), west, 'sans côté : le plus proche');
  h.ai = { ...h.ai, zone: 'nord' };
  assert.strictEqual(g.chooseTarget(h), north, 'garde le nord : le monstre du nord');
  g.mobs = [west];
  assert.strictEqual(g.chooseTarget(h), null, 'rien de son côté : il ne part pas à l’ouest');
  west.x = h.x - 60; west.y = h.y;
  assert.strictEqual(g.chooseTarget(h), west, 'mais il se défend contre un monstre tout proche');
  // promenade dans son côté
  g.mobs = [];
  for (let i = 0; i < 30; i++) {
    h.wander = null;
    g.heroIdle(h, 0.05, 1);
    assert.strictEqual(GD.sectorOf(h.wander.x, h.wander.y), 'nord', 'point de promenade au nord');
  }
});

test('IA « Ceux qui attaquent la tour » : garde sa cible jusqu’à sa mort, même si elle se retourne contre un héros', () => {
  const { WORLD } = GD;
  const g = makeGame();
  const h = g.addBot({ level: 10 });
  g.startRun(1);
  g.phase = 'wave';
  h.ai = { ...GD.DEFAULT_AI, stance: 'balanced', target: 'tower', zone: 'libre' };
  h.x = WORLD.CX; h.y = WORLD.CY + 80;
  const mob = (x, y, targetId) => ({ hp: 100, maxHp: 100, x, y, size: 10, status: {}, targetId, type: 'gobelin' });
  const atTower = mob(WORLD.CX + 200, WORLD.CY, 'tower'), other = mob(WORLD.CX - 60, WORLD.CY + 80, 'x');
  g.mobs = [atTower, other];
  const C = GD.CLASSES[h.cls];
  h.retargetT = 0; g.heroAI(h, C, 0.05, 1);
  assert.strictEqual(h.target, atTower, 'vise le monstre qui attaque la tour');
  atTower.targetId = h.id; // il se retourne contre un héros
  for (let i = 0; i < 5; i++) { h.retargetT = 0; g.heroAI(h, C, 0.05, 1); }
  assert.strictEqual(h.target, atTower, 'garde le focus');
  atTower.hp = 0; g.mobs = [other];
  h.retargetT = 0; g.heroAI(h, C, 0.05, 1);
  assert.strictEqual(h.target, other, 'nouvelle cible après la mort');
  assert.strictEqual(h.targetLock, false, 'pas de verrou sur un monstre qui n’attaque pas la tour');
});

test('recrues des parties automatiques : arbre de compétences valide tiré au hasard, Paysan sous le niveau 7', () => {
  const PR = GD.PROGRESSION;
  for (const level of [1, 2, 6, 7, 12, 25, 30, 45, 100]) {
    for (let k = 0; k < 30; k++) {
      const { cls, skills } = Game.randomTree(level);
      const spent = Object.values(skills).reduce((a, b) => a + b, 0);
      assert.ok(spent <= Math.floor(level / PR.SKILL_EVERY), `niv. ${level} : points dépensés`);
      if (level < PR.CLASS_LEVEL) assert.strictEqual(cls, 'habitant', `niv. ${level} : Paysan`);
      else assert.notStrictEqual(cls, 'habitant', `niv. ${level} : une classe`);
      for (const [id, rank] of Object.entries(skills)) {
        const n = GD.SKILLS[id];
        assert.ok(rank <= n.max);
        if (n.ult) assert.ok(level >= PR.ULT_LEVEL, 'ultime au niveau 30');
        if (n.requires) assert.ok((skills[n.requires] || 0) >= GD.requiredRank(n.requires), `${id} : nœud précédent`);
        if (!n.core && GD.CLASSES[cls].tier) assert.strictEqual(n.base, GD.familyOf(cls), 'une seule branche');
      }
    }
  }
});

test('partie automatique : rapide, 5 min ; annulée sans joueur ; sinon recrues à la moitié du niveau du plus faible, sans armure', () => {
  const users = {};
  const mk = (id, level) => (users[id] = { id, pseudo: id, cls: 'habitant', level, xp: 0, gold: 0, glacons: 0, look: GD.randomLook(), ai: { ...GD.DEFAULT_AI }, attrs: GD.emptyAttrs(), skills: {}, house: {}, inventory: [], equip: {}, stats: { kills: 0, bossKills: 0, deaths: 0, runs: 0, bestWave: 0 } });
  const db = { data: { settings: {} }, markDirty() {}, userById: (id) => users[id] || null, syncAttrPoints() {}, gearOf() { return {}; }, giveItem(p, it) { (p.inventory ||= []).push(it); return it; } }; // butin de boss (10 % par boss)
  const g = new Game(db, { to: () => ({ emit() {} }), sockets: { sockets: new Map() } });
  const auto = () => g.startRun(1, { mode: 'quick', difficulty: 'normal', auto: true, prep: g.settings.autoWait, join: g.settings.autoWait });
  // personne : annulée au bout de la préparation
  auto();
  assert.strictEqual(g.run.mode, 'quick');
  assert.ok(g.run.timer >= 299 && g.publicRunInfo().joinEndsAt - Date.now() > 295e3, '5 min de préparation et d’inscriptions');
  g.run.timer = 0.01; g.tick(0.05);
  assert.strictEqual(g.phase, 'lobby', 'annulée');
  // deux joueurs (niveaux 4 et 9) : 3 recrues Paysannes de niveau 2 (moitié de 4), sans armure
  auto();
  g.joinUser(mk('a', 9)); g.joinUser(mk('b', 4));
  g.run.timer = 0.01; g.tick(0.05);
  assert.strictEqual(g.phase, 'wave');
  const bots = [...g.heroes.values()].filter((h) => h.autoBot);
  assert.strictEqual(bots.length, 3);
  for (const h of bots) {
    assert.strictEqual(h.level, 2);
    assert.strictEqual(h.cls, 'habitant', 'niveau 2 : Paysan');
    assert.ok(Object.values(h.bot.gear).every((x) => !x), 'sans armure');
  }
  // fin de partie : les recrues s'en vont
  g.stopRun();
  assert.strictEqual([...g.heroes.values()].filter((h) => h.autoBot).length, 0);
  // arrondi au-dessous, au moins 1 : niveau 15 → 7, niveau 1 → 1
  for (const [lv, want] of [[15, 7], [1, 1]]) {
    auto(); g.joinUser(mk('c' + lv, lv)); g.run.timer = 0.01; g.tick(0.05);
    for (const h of [...g.heroes.values()].filter((x) => x.autoBot)) assert.strictEqual(h.level, want, `joueur niveau ${lv} → recrues niveau ${want}`);
    g.stopRun();
  }
  // 5 joueurs ou plus : aucune recrue
  auto();
  for (const id of ['c', 'd', 'e', 'f', 'h']) g.joinUser(mk(id, 12));
  g.run.timer = 0.01; g.tick(0.05);
  assert.strictEqual([...g.heroes.values()].filter((h) => h.autoBot).length, 0);
});

test('recrues : ne rendent pas la partie plus difficile ; gardiens des mini-jeux : jamais d’invocations en continu', () => {
  const g = makeGame();
  g.startRun(1, { mode: 'quick' });
  g.addBot({ level: 5 });
  const alone = JSON.stringify(g.scaling(10));
  for (let i = 0; i < 4; i++) { const h = g.addBot({ level: 5, tree: Game.randomTree(5), noGear: true }); h.autoBot = true; }
  assert.strictEqual(g.scaleHeroes(), 1);
  assert.strictEqual(JSON.stringify(g.scaling(10)), alone, 'mêmes PV, dégâts et nombre de monstres qu’avec le seul vrai héros');
  g.addBot({ level: 5 });
  assert.notStrictEqual(JSON.stringify(g.scaling(10)), alone, 'un vrai héros en plus, lui, compte');
  // seulement 2 sbires, une seule fois, à la phase 2 (test complet dans gardiens.test.js)
  assert.strictEqual(GD.MINI.GUARD.minions, 2);
  for (const [mode, M] of Object.entries(GD.MINI.MODES)) for (const b of M.bosses) { const D = GD.MINI.GUARD.BOSSES[b.type]; assert.ok(![...D.atk, D.p2].includes('summon'), `${mode} : ${b.type} n’invoque pas en continu`); }
});
