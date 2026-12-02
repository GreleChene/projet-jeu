'use strict';
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

process.env.DATA_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jeu-garderobe-')), 'db.json');
const GD = require('../shared/constants');
const wr = require('../server/wardrobe');
const ach = require('../server/achievements');
const W = GD.WARDROBE;
const IDS = Object.keys(W.ITEMS);
const user = () => ({ id: 'u1', pseudo: 'Coquet', cls: 'paladin', level: 30, gold: 0, look: GD.sanitizeLook({}), stats: { bestWave: 0 } });
const WINTER = new Date('2026-12-15T12:00:00Z'), SUMMER = new Date('2026-07-15T12:00:00Z');

test('catalogue : emplacements, sources, conditions valides ; une tenue par boss de la défense de tour', () => {
  const bosses = new Set(Object.values(GD.BOSS_WAVES).flat());
  for (const id of IDS) {
    const it = W.ITEMS[id];
    assert.ok(W.SLOTS[it.slot], `${id} : emplacement`);
    assert.ok(W.SOURCES[it.src], `${id} : source`);
    assert.ok(it.name && !/halloween|citrouille|squelette|fantôme/i.test(it.name), `${id} : nom (pas de thème d’Halloween)`);
    if (it.src === 'boutique' || it.src === 'saison') assert.ok(it.price > 0, `${id} : prix`);
    if ((it.src === 'succes' || it.src === 'solo') && !it.allSlot) assert.ok(GD.ACHIEVEMENTS.some((a) => a.id === it.ach), `${id} : succès ${it.ach}`);
    if (it.src === 'boss') assert.ok(bosses.has(it.boss) && GD.MOBS[it.boss], `${id} : boss ${it.boss}`);
    if (it.src === 'abonne') assert.strictEqual(it.sub, 1, `${id} : tous les cosmétiques des abonnés au palier 1`);
    if (it.slot === 'tenue') assert.ok(it.pieces && it.pieces.body && it.pieces.legs && it.pieces.feet, `${id} : pièces`);
    if (it.slot === 'teinture') assert.match(it.color, /^#[0-9a-f]{6}$/i);
  }
  for (const b of bosses) assert.ok(IDS.some((id) => W.ITEMS[id].slot === 'tenue' && W.ITEMS[id].boss === b), `tenue du boss ${b}`);
  for (const s of Object.keys(W.SOURCES)) assert.ok(GD.wardrobeCount(s) > 0, `source ${s} vide`);
});

test('succès de la garde-robe : cosmétiques possédés et une collection complète par source, titres uniques', () => {
  const titles = GD.ACHIEVEMENTS.map((a) => a.title);
  assert.strictEqual(new Set(titles).size, titles.length, 'titres uniques');
  assert.ok(GD.ACHIEVEMENTS.some((a) => a.stat === 'cosmetics'));
  for (const s of Object.keys(W.SOURCES)) {
    const a = GD.ACHIEVEMENTS.find((x) => x.stat === 'wr_' + s);
    assert.ok(a && a.cat === 'garderobe', s);
    assert.strictEqual(a.goal, GD.wardrobeCount(s), `collection ${s} complète`);
  }
  // le marchand perdu a son propre compteur (« trades » est celui de la place marchande)
  assert.ok(GD.ACHIEVEMENTS.some((a) => a.stat === 'merchant'));
  assert.ok(GD.ACHIEVEMENTS.filter((a) => a.stat === 'trades').every((a) => a.cat === 'marche'));
  const u = user();
  wr.ensure(u).own = { t_pirate: 1, c_rayee: 1, v_cicatrice: 1 };
  assert.strictEqual(ach.value(u, 'cosmetics'), 3);
  assert.strictEqual(ach.value(u, 'wr_boutique'), 2);
  assert.strictEqual(ach.value(u, 'wr_succes'), 1);
});

test('boutique : achat en Grêlons, jamais en double ; cosmétiques d’hiver seulement l’hiver ; les autres ne s’achètent pas', () => {
  const u = user();
  assert.throws(() => wr.buy(u, 't_pirate', WINTER), /Pas assez/);
  u.gold = 5000;
  wr.buy(u, 't_pirate', WINTER);
  assert.strictEqual(u.gold, 5000 - W.ITEMS.t_pirate.price);
  assert.ok(wr.owns(u, 't_pirate'));
  assert.throws(() => wr.buy(u, 't_pirate', WINTER), /déjà/);
  assert.throws(() => wr.buy(u, 't_pere_noel', SUMMER), /hiver/);
  const g = u.gold;
  wr.buy(u, 't_pere_noel', WINTER);
  assert.strictEqual(u.gold, g - W.ITEMS.t_pere_noel.price);
  for (const id of ['t_veteran', 't_boss_yeti', 'tr_etoiles', 'c_galaxie', 't_mineur']) assert.throws(() => wr.buy(u, id, WINTER), /ne s’achète pas/, id);
  assert.throws(() => wr.buy(u, 'inconnu', WINTER), /inconnu/);
  assert.strictEqual(GD.wardrobeSeason(WINTER), 'hiver');
  assert.strictEqual(GD.wardrobeSeason(new Date('2027-02-10T12:00:00Z')), 'hiver');
  assert.strictEqual(GD.wardrobeSeason(SUMMER), null);
});

test('porter : seulement un cosmétique possédé, à sa place ; teintures principale et bordures ; version compacte pour le dessin', () => {
  const u = user();
  u.gold = 99999;
  assert.throws(() => wr.equip(u, 'tenue', 't_pirate'), /possèdes pas/);
  wr.buy(u, 't_pirate', WINTER); wr.buy(u, 'd_rubis', WINTER); wr.buy(u, 'au_braise', WINTER); wr.buy(u, 'c_rayee', WINTER);
  assert.throws(() => wr.equip(u, 'cape', 't_pirate'), /ne va pas/);
  assert.throws(() => wr.equip(u, 'teinture', 'd_rubis'), /Emplacement/);
  assert.throws(() => wr.equip(u, 'dyeMain', 't_pirate'), /ne va pas/);
  wr.equip(u, 'tenue', 't_pirate'); wr.equip(u, 'dyeMain', 'd_rubis'); wr.equip(u, 'dyeTrim', 'd_rubis'); wr.equip(u, 'aura', 'au_braise'); wr.equip(u, 'cape', 'c_rayee');
  assert.deepStrictEqual(wr.streamCos(u), { o: 't_pirate', c: 'c_rayee', dm: '#c0392b', dt: '#c0392b', au: 'au_braise' });
  wr.equip(u, 'cape', null);
  assert.strictEqual(wr.streamCos(u).c, undefined);
  // un état bricolé (cosmétique non possédé) n'est jamais envoyé au stream
  u.wardrobe.eq.monture = 'mo_licorne';
  assert.strictEqual(wr.streamCos(u).mo, undefined);
  assert.strictEqual(wr.publicState(u).eq.monture, undefined);
  assert.strictEqual(GD.wardrobeCos({}), null);
});

test('déblocages : succès, boss vaincus, palier d’abonnement ; glaçons rares sans doublon', () => {
  const u = user();
  ach.ensure(u);
  assert.deepStrictEqual(wr.sync(u), []);
  u.ach.done.wins_10 = Date.now();
  assert.deepStrictEqual(wr.sync(u), ['t_veteran']);
  assert.deepStrictEqual(wr.sync(u), [], 'une seule fois');
  wr.bossDefeated(u, 'phenix_noir');
  assert.deepStrictEqual(wr.sync(u).sort(), ['t_boss_phenix_noir', 'ul_phenix'].sort());
  wr.grantSub(u, 1);
  assert.deepStrictEqual(wr.sync(u).sort(), ['au_abonne', 'en_fanfare', 'tr_etoiles'].sort(), 'palier 1 : tous les cosmétiques des abonnés');
  // licorne : toutes les autres montures (boutique, hiver, boss, Bastion)
  u.gold = 99999;
  wr.buy(u, 'mo_noir', WINTER); wr.buy(u, 'mo_givre', WINTER);
  wr.bossDefeated(u, 'cerbere');
  assert.ok(!wr.sync(u).includes('mo_licorne'), 'il manque le destrier doré');
  u.ach.done.bastionWins_10 = Date.now();
  assert.deepStrictEqual(wr.sync(u).sort(), ['mo_dore', 'mo_licorne'].sort(), 'la dernière monture débloque la licorne dans la foulée');
  // sans abonnement : les quatre autres montures suffisent
  const v = user(); ach.ensure(v);
  for (const id of ['mo_noir', 'mo_givre', 'mo_feu']) wr.ensure(v).own[id] = 1;
  assert.deepStrictEqual(wr.sync(v), []);
  v.wardrobe.own.mo_dore = 1;
  assert.deepStrictEqual(wr.sync(v), ['mo_licorne']);
  wr.grantSub(u, 3); wr.grantSub(u, 1);
  assert.strictEqual(u.wardrobe.sub, 3, 'le palier le plus haut est gardé');
  // glaçons : rien au-dessus de la chance, un cosmétique « glaçon » pas encore possédé sinon
  assert.strictEqual(wr.glaconDrop(u, () => 0.99), null);
  const got = new Set();
  let n = 0;
  for (let i = 0; i < 10; i++) { const id = wr.glaconDrop(u, () => (n++ % 2 ? 0.5 : 0)); if (id) { assert.ok(!got.has(id), 'pas de doublon'); got.add(id); assert.strictEqual(W.ITEMS[id].src, 'glacon'); } }
  assert.strictEqual(got.size, GD.wardrobeCount('glacon'));
  assert.strictEqual(wr.glaconDrop(u, () => 0), null, 'tout possédé');
});

test('styles enregistrés : apparence et cosmétiques portés, remis en un clic ; noms nettoyés', () => {
  const u = user();
  u.gold = 99999;
  wr.buy(u, 't_samourai', WINTER); wr.buy(u, 'h_bandeau', WINTER);
  wr.equip(u, 'tenue', 't_samourai'); wr.equip(u, 'tete', 'h_bandeau');
  u.look = GD.sanitizeLook({ ...u.look, cape: 2 });
  wr.preset(u, 'save', 0, '<b>Guerrier</b>\u0007 du soleil levant, très long nom');
  assert.strictEqual(u.wardrobe.presets[0].name.length <= 24, true);
  assert.ok(!/[<>\u0007]/.test(u.wardrobe.presets[0].name));
  wr.equip(u, 'tenue', null); wr.equip(u, 'tete', null);
  u.look = GD.sanitizeLook({ ...u.look, cape: 5 });
  wr.preset(u, 'load', 0);
  assert.deepStrictEqual(u.wardrobe.eq, { tenue: 't_samourai', tete: 'h_bandeau' });
  assert.strictEqual(u.look.cape, 2);
  wr.preset(u, 'rename', 0, 'Samouraï');
  assert.strictEqual(u.wardrobe.presets[0].name, 'Samouraï');
  wr.preset(u, 'delete', 0);
  assert.throws(() => wr.preset(u, 'load', 0), /Aucun style/);
  assert.throws(() => wr.preset(u, 'save', W.PRESETS, 'x'), /invalide/);
  assert.throws(() => wr.preset(u, 'hack', 1), /Aucun style|inconnue/);
});

test('migration : les boss déjà dépassés (meilleure manche) comptent comme vaincus ; cosmétiques des succès déjà mérités', () => {
  const db = require('../server/db');
  db.load();
  const u = db.newUser('Veteran', 'hash', 'player');
  u.stats.bestWave = 27;
  db.saveNow();
  const raw = JSON.parse(fs.readFileSync(process.env.DATA_FILE, 'utf8'));
  delete raw.users[u.id].wardrobeV1;
  delete raw.users[u.id].wardrobe;
  fs.writeFileSync(process.env.DATA_FILE, JSON.stringify(raw));
  db.load();
  const v = db.userById(u.id);
  assert.ok(v.wardrobeV1);
  assert.deepStrictEqual(Object.keys(v.wardrobe.boss).sort(), ['golem_ancien', 'loup_alpha', 'sanglier_geant', 'sorciere_givre', 'yeti'].sort());
  const got = wr.sync(v);
  assert.ok(got.includes('t_boss_yeti') && got.includes('a_givre') && !got.includes('t_boss_treant_colossal'));
});

test('Twitch : un abonnement débloque les cosmétiques des abonnés (palier gardé jusqu’à la liaison du compte)', () => {
  const Twitch = require('../server/twitch');
  const users = [];
  const notes = [];
  const fakeDb = { data: { settings: {} }, allUsers: () => users, userById: (id) => users.find((x) => x.id === id), markDirty() {} };
  const tw = new Twitch(fakeDb, { pushFeed() {} }, (id, text) => notes.push([id, text]));
  // compte pas encore lié : le palier attend
  tw.onUserNotice({ 'msg-id': 'sub', login: 'fan_un', 'display-name': 'Fan_Un', 'msg-param-sub-plan': '2000' });
  assert.strictEqual(fakeDb.data.twitchTier.fan_un, 2);
  // compte lié : débloqué tout de suite, avec une notification
  const u = { ...user(), id: 'u2', twitchLogin: 'fan_deux' };
  users.push(u);
  tw.onUserNotice({ 'msg-id': 'resub', login: 'fan_deux', 'display-name': 'Fan_Deux', 'msg-param-sub-plan': 'Prime' });
  assert.ok(wr.owns(u, 'au_abonne') && wr.owns(u, 'tr_etoiles') && wr.owns(u, 'en_fanfare') && !wr.owns(u, 'mo_licorne'), 'Prime = palier 1');
  assert.ok(notes.some(([id, t]) => id === 'u2' && /abonné/.test(t)));
  // abonnement offert : le donateur et le destinataire
  const dest = { ...user(), id: 'u3', twitchLogin: 'chanceux' };
  users.push(dest);
  tw.onUserNotice({ 'msg-id': 'subgift', login: 'fan_deux', 'display-name': 'Fan_Deux', 'msg-param-sub-plan': '1000', 'msg-param-recipient-user-name': 'Chanceux' });
  assert.ok(wr.owns(dest, 'en_fanfare') && !wr.owns(dest, 'mo_licorne'));
  for (const b of tw.batch.values()) clearTimeout(b.timer);
});
