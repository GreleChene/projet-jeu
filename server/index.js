'use strict';
const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');

const config = require('./config');
const db = require('./db');
const Game = require('./game/engine');
const mini = require('./mini');
const bastion = require('./bastion');
const pets = require('./pets');
const ach = require('./achievements');
const PF = require('./profile'); // notifications gardées, historique des parties, guide des débuts
const PCARD = require('./players'); // fiche publique d'un joueur
const AC = require('./anticheat');
const wardrobe = require('./wardrobe'); // garde-robe : cosmétiques
const daily = require('./daily'); // défis du jour (graine partagée, classement du jour)
const quests = require('./quests'); // quêtes du jour et de la semaine
const GD = require('../shared/constants');

db.load();
daily.init(db, (id, text) => notify(id, text));
quests.onAuto = (u, text) => notify(u.id, text);
// anti-triche : sel secret pour hacher les adresses IP (jamais enregistrées en clair)
if (!db.data.settings.ipSalt) { db.data.settings.ipSalt = require('crypto').randomBytes(16).toString('hex'); db.markDirty(); }
AC.setSalt(db.data.settings.ipSalt);

// Compte administrateur unique : « admin ». Seul ce compte a accès à l'administration.
const ADMIN_PSEUDO = 'admin';
// mot de passe par défaut (variable d'environnement ADMIN_PASSWORD pour en choisir un autre à la mise en ligne)
const ADMIN_DEFAULT_PASSWORD = process.env.ADMIN_PASSWORD || 'Malachene';
{
  const existing = db.userByPseudo(ADMIN_PSEUDO);
  if (!existing) {
    db.newUser(ADMIN_PSEUDO, bcrypt.hashSync(ADMIN_DEFAULT_PASSWORD, 10), 'admin');
    console.log(`Compte « ${ADMIN_PSEUDO} » créé (mot de passe par défaut : ${ADMIN_DEFAULT_PASSWORD}).`);
  } else if (['1234', '123456'].some((old) => bcrypt.compareSync(old, existing.passHash))) {
    // anciens mots de passe par défaut : remplacés
    existing.passHash = bcrypt.hashSync(ADMIN_DEFAULT_PASSWORD, 10);
    db.deleteUserSessions(existing.id);
    console.log(`Mot de passe du compte « ${ADMIN_PSEUDO} » mis à jour : ${ADMIN_DEFAULT_PASSWORD}.`);
  }
  // personne d'autre ne garde le rôle admin
  for (const u of db.allUsers()) {
    const role = u.pseudoLower === ADMIN_PSEUDO ? 'admin' : 'player';
    if (u.role !== role) { u.role = role; db.markDirty(); }
    if (u.pseudoLower === ADMIN_PSEUDO) u.banned = false;
  }
}
const isAdmin = (u) => !!u && u.pseudoLower === ADMIN_PSEUDO && u.role === 'admin';
// Équipement : fusion, forge, recyclage, favoris, tenues (server/equipment.js)
const EQ = require('./equipment').create({ db, lockOf: (u, uid) => lockOf(u, uid), ach });
// La salle du Conseil (tchat du site) : chaque message compte pour les succès
const { createChat, ChatError } = require('./chat');
const chat = createChat({ db, AC, isAdmin, titleOf: ach.titleOf, onPost: (u, m) => {
  const A = ach.ensure(u);
  if (m.at - (A.chatAt || 0) < 60e3) return; // un message par minute au plus compte pour les succès (pas de récompense au spam)
  A.chatAt = m.at; ach.add(u, 'chatMsgs'); ach.check(u);
} });

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 1e5 });
const game = new Game(db, io);

app.disable('x-powered-by');
if (config.TRUST_PROXY) app.set('trust proxy', config.TRUST_PROXY);
app.use(express.json({ limit: '20kb' }));
// anti-triche : limitation du débit des requêtes par adresse (avant même la connexion)
app.use('/api/', (req, res, next) => (AC.allow('ip:' + req.ip, 60, 200) ? next() : res.status(429).json({ error: 'Trop de requêtes : ralentis un peu.' })));
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});

/* ============================== Sessions ============================== */
function parseCookies(str) {
  const out = {};
  for (const part of (str || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function setSessionCookie(res, token) {
  const parts = [`sid=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${config.SESSION_DAYS * 86400}`];
  if (config.SECURE_COOKIES) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}
function auth(req, res, next) {
  const token = parseCookies(req.headers.cookie).sid;
  const u = db.sessionUser(token);
  if (!u) return res.status(401).json({ error: 'Non connecté' });
  // anti-triche : débit par compte (l'admin n'est pas limité) et adresse hachée (comptes liés)
  if (!isAdmin(u) && !AC.allow('u:' + u.id, 15, 45)) { AC.flag(u, 'debit', req.method + ' ' + req.path); return res.status(429).json({ error: 'Trop de requêtes : ralentis un peu.' }); }
  if (AC.seen(u, req.ip)) db.markDirty();
  req.user = u; req.token = token;
  next();
}
function admin(req, res, next) {
  auth(req, res, () => (isAdmin(req.user) ? next() : res.status(403).json({ error: 'Réservé à l’administrateur' })));
}

// limitation simple des tentatives de connexion
const attempts = new Map();
function rateLimited(key) {
  const now = Date.now();
  const a = attempts.get(key) || { n: 0, t: now };
  if (now - a.t > 60_000) { a.n = 0; a.t = now; }
  a.n++;
  attempts.set(key, a);
  return a.n > 10;
}

// pastilles « à faire » : énergie des mini-jeux pleine, œufs prêts à éclore (calculé sans modifier le profil)
function todoOf(u) {
  const now = Date.now(), M = GD.MINI, m = u.mini || {};
  const energy = m.energy === undefined ? M.ENERGY_MAX : Math.min(M.ENERGY_MAX, m.energy + Math.floor((now - (m.energyAt || now)) / (M.ENERGY_HOURS * 3600e3)));
  const eggsReady = ((u.pets && u.pets.eggs) || []).filter((e) => e.hatchAt <= now).length;
  return { energyFull: energy >= M.ENERGY_MAX, energy, eggsReady, quests: quests.ready(u, now), daily: dailyTodo(u, now) };
}
// quêtes du joueur (nouveau tirage au changement de jour : enregistré tout de suite, sinon la progression repartirait de zéro)
function questsOf(u) {
  const key = (q) => (q ? `${q.day}|${q.week}` : '');
  const before = key(u.quests), out = quests.publicState(u);
  if (key(u.quests) !== before) db.markDirty();
  return out;
}
// défis du jour pas encore joués aujourd'hui (pastille de l'onglet 📅 Du jour)
function dailyTodo(u, now) {
  const D = daily.data(now);
  return D ? daily.KINDS.filter((k) => !D[k][u.id]).length : 0;
}
// Garde-robe : cosmétiques mérités (succès, boss, abonnement) débloqués, une notification groupée
function wardrobeSync(u) {
  const got = wardrobe.sync(u);
  if (got.length) notify(u.id, `👗 Nouveau${got.length > 1 ? 'x' : ''} cosmétique${got.length > 1 ? 's' : ''} dans la garde-robe (Héros → Garde-robe) : ${got.map(wardrobe.itemName).join(', ')} !`);
  return got;
}
function publicUser(u) {
  ach.check(u); // succès atteints depuis la dernière réponse (glaçons, marché, mini-jeux, niveau…)
  if (wardrobeSync(u).length) ach.check(u); // les cosmétiques débloqués comptent pour les succès de la garde-robe
  return {
    id: u.id, resetAt: u.resetAt || 0, pseudo: u.pseudo, role: isAdmin(u) ? 'admin' : 'player', cls: u.cls, level: u.level, xp: u.xp, xpNext: GD.PROGRESSION.xpForLevel(u.level),
    gold: u.gold, look: u.look, inventory: u.inventory, equip: u.equip, glacons: u.glacons, glaconsOpened: u.glaconsOpened || 0, ai: u.ai, stats: u.stats, inRun: game.heroes.has(u.id),
    shards: u.shards || 0, outfits: (u.outfits || []).slice(0, 3), found: u.found || {},
    attrs: u.attrs, attrPoints: u.attrPoints, skills: u.skills || {}, house: GD.houseOf(u), skillLost: u.skillLost || 0, twitchName: u.twitchName || null, mysticFound: !!u.mysticFound,
    locked: Object.fromEntries(u.inventory.map((it) => [it.uid, lockOf(u, it.uid)]).filter(([, l]) => l)),
    incomingTrades: db.data.trades.filter((t) => t.toId === u.id).length,
    todo: todoOf(u), notifs: (u.notifs || []).slice(-30), notifSeen: u.notifSeen || 0, runLog: (u.runLog || []).slice(-20), guide: PF.guideState(u),
    trash: (EQ.purgeTrash(u), u.trash).map((x) => ({ ...x.it, gold: x.gold, shards: x.shards, trashAt: x.at })),
    ach: ach.publicState(u), title: ach.titleOf(u), wardrobe: wardrobe.publicState(u), quests: questsOf(u)
  };
}

/* ============================== Comptes ============================== */
const PSEUDO_RE = /^[A-Za-z0-9_\-]{3,20}$/;

app.post('/api/register', async (req, res) => {
  const { pseudo, password } = req.body || {};
  if (rateLimited('reg:' + req.ip)) return res.status(429).json({ error: 'Trop de tentatives, réessaie dans une minute.' });
  if (!PSEUDO_RE.test(pseudo || '')) return res.status(400).json({ error: 'Pseudo : 3 à 20 caractères (lettres, chiffres, _ et -).' });
  if (typeof password !== 'string' || password.length < 6 || password.length > 100) return res.status(400).json({ error: 'Mot de passe : 6 caractères minimum.' });
  if (pseudo.toLowerCase() === ADMIN_PSEUDO || db.userByPseudo(pseudo)) return res.status(409).json({ error: 'Ce pseudo est déjà pris.' });
  const u = db.newUser(pseudo, await bcrypt.hash(password, 10), 'player');
  setSessionCookie(res, db.createSession(u.id));
  res.json({ user: publicUser(u) });
});

app.post('/api/login', async (req, res) => {
  const { pseudo, password } = req.body || {};
  if (rateLimited('login:' + req.ip)) return res.status(429).json({ error: 'Trop de tentatives, réessaie dans une minute.' });
  const u = db.userByPseudo(pseudo || '');
  if (!u || !(await bcrypt.compare(String(password || ''), u.passHash))) return res.status(401).json({ error: 'Pseudo ou mot de passe incorrect.' });
  if (u.banned) return res.status(403).json({ error: 'Ce compte est banni.' });
  setSessionCookie(res, db.createSession(u.id));
  res.json({ user: publicUser(u) });
});

app.post('/api/logout', auth, (req, res) => {
  db.deleteSession(req.token);
  res.setHeader('Set-Cookie', 'sid=; Path=/; Max-Age=0');
  res.json({ ok: true });
});

app.get('/api/me', auth, (req, res) => res.json({ user: publicUser(req.user) }));

app.post('/api/me/password', auth, async (req, res) => {
  const { current, next: nw } = req.body || {};
  if (!(await bcrypt.compare(String(current || ''), req.user.passHash))) return res.status(400).json({ error: 'Mot de passe actuel incorrect.' });
  if (typeof nw !== 'string' || nw.length < 6) return res.status(400).json({ error: 'Nouveau mot de passe : 6 caractères minimum.' });
  req.user.passHash = await bcrypt.hash(nw, 10);
  db.markDirty();
  res.json({ ok: true });
});

/* ============================== Personnalisation ============================== */
function afterProfileChange(u) {
  db.markDirty();
  const h = game.heroes.get(u.id);
  if (h) game.refreshHero(h);
}

// Récompense d'un succès (ou de tous : id = 'tous')
app.post('/api/me/ach/claim', auth, (req, res) => {
  const id = String((req.body || {}).id || '');
  let reward;
  try { reward = ach.claim(req.user, id); } catch (e) {
    if (e instanceof ach.AchError) return res.status(400).json({ error: e.message });
    throw e;
  }
  db.markDirty();
  res.json({ user: publicUser(req.user), reward });
});

// Titre (succès débloqué) affiché au-dessus du héros sur le stream, dans le classement et en haut de la page
app.post('/api/me/title', auth, (req, res) => {
  const id = (req.body || {}).id;
  try { ach.setTitle(req.user, id ? String(id) : null); } catch (e) {
    if (e instanceof ach.AchError) return res.status(400).json({ error: e.message });
    throw e;
  }
  afterProfileChange(req.user);
  res.json({ user: publicUser(req.user) });
});

// Garde-robe : acheter (Grêlons), porter / retirer, styles enregistrés
function wardrobeReply(res, u, fn) {
  try { fn(); } catch (e) {
    if (e instanceof wardrobe.WardrobeError) return res.status(400).json({ error: e.message });
    throw e;
  }
  afterProfileChange(u);
  res.json({ user: publicUser(u) });
}
app.post('/api/me/wardrobe/buy', auth, (req, res) => wardrobeReply(res, req.user, () => {
  const it = wardrobe.buy(req.user, String((req.body || {}).id || ''));
  if (it.price >= 2000) game.pushFeed(`👗 ${req.user.pseudo} s’offre « ${it.name} » !`);
}));
app.post('/api/me/wardrobe/equip', auth, (req, res) => wardrobeReply(res, req.user, () => { const b = req.body || {}; wardrobe.equip(req.user, String(b.slot || ''), b.id ? String(b.id) : null); }));
app.post('/api/me/wardrobe/preset', auth, (req, res) => wardrobeReply(res, req.user, () => { const b = req.body || {}; wardrobe.preset(req.user, String(b.action || ''), b.i, b.name); }));

app.put('/api/me/look', auth, (req, res) => {
  const b = req.body || {};
  const clean = GD.sanitizeLook(b);
  // toute valeur envoyée doit être valide (pas de correction silencieuse côté client)
  for (const k of Object.keys(clean)) if (b[k] !== undefined && b[k] !== clean[k]) return res.status(400).json({ error: 'Apparence invalide' });
  req.user.look = clean;
  req.user.guide = { ...(req.user.guide || {}), look: true }; // guide des débuts
  afterProfileChange(req.user);
  res.json({ user: publicUser(req.user) });
});

app.put('/api/me/ai', auth, (req, res) => {
  const b = req.body || {};
  const O = GD.AI_OPTIONS;
  const ai = { ...req.user.ai };
  // seulement une option connue (pas une propriété héritée comme « toString »)
  const known = (opts, v) => typeof v === 'string' && Object.prototype.hasOwnProperty.call(opts, v);
  for (const k of ['stance', 'target', 'ult', 'zone', 'dodge']) if (known(O[k], b[k])) ai[k] = b[k];
  req.user.ai = ai;
  afterProfileChange(req.user);
  res.json({ user: publicUser(req.user) });
});

/* ============================== Mini-jeux (expéditions solo) ============================== */
function miniReply(res, u, fn) {
  try {
    fn();
    db.markDirty();
    res.json({ mini: mini.publicState(u), user: publicUser(u) });
  } catch (e) {
    // refus : le rapport de la page a pu être pris en compte avant l'action, on renvoie l'état à jour
    if (e instanceof mini.MiniError || e instanceof pets.PetError) { db.markDirty(); return res.status(400).json({ error: e.message, mini: mini.publicState(u) }); }
    throw e;
  }
}
app.get('/api/mini', auth, (req, res) => res.json({ mini: mini.publicState(req.user) }));
app.post('/api/mini/start', auth, (req, res) => miniReply(res, req.user, () => mini.start(req.user, String((req.body || {}).mode), db.gearOf(req.user))));
app.post('/api/mini/act', auth, (req, res) => {
  if (!AC.allow('mini:' + req.user.id, 6, 20)) { AC.flag(req.user, 'debit', 'actions d’expédition'); return res.status(429).json({ error: 'Trop d’actions : ralentis un peu.' }); }
  const b = req.body || {};
  const report = b.report && typeof b.report === 'object' ? b.report : null;
  miniReply(res, req.user, () => mini.act(req.user, { action: String(b.action), report, slot: b.slot === 'all' ? 'all' : Number(b.slot) || 0, id: String(b.id || '') }, { grantXp: (u, xp) => game.grantXp(u, xp) }));
});
// Familiers : chenil (Grêlons), familiers actifs (2 au plus), familier principal (stream, niveau 10+)
app.post('/api/pets/buy', auth, (req, res) => miniReply(res, req.user, () => pets.buy(req.user, String((req.body || {}).kind))));
app.post('/api/pets/active', auth, (req, res) => miniReply(res, req.user, () => pets.setActive(req.user, Array.isArray((req.body || {}).ids) ? req.body.ids : [])));
app.post('/api/pets/hatch', auth, (req, res) => {
  try {
    const hatch = pets.hatchEgg(req.user, String((req.body || {}).id));
    db.markDirty();
    res.json({ hatch, mini: mini.publicState(req.user), user: publicUser(req.user) });
  } catch (e) {
    if (e instanceof pets.PetError) return res.status(400).json({ error: e.message });
    throw e;
  }
});
app.post('/api/pets/heal', auth, (req, res) => miniReply(res, req.user, () => pets.heal(req.user, String((req.body || {}).id))));
app.post('/api/pets/main', auth, (req, res) => miniReply(res, req.user, () => { pets.setMain(req.user, (req.body || {}).id ? String(req.body.id) : null); afterProfileChange(req.user); }));
app.post('/api/mini/upgrade', auth, (req, res) => miniReply(res, req.user, () => { mini.buyUpgrade(req.user, String((req.body || {}).id)); afterProfileChange(req.user); }));
// armes d'expédition : équiper (id) ou fabriquer (id, craft)
app.post('/api/mini/weapon', auth, (req, res) => miniReply(res, req.user, () => { const b = req.body || {}; if (b.craft) mini.craftWeapon(req.user, String(b.id)); else mini.setWeapon(req.user, String(b.id)); }));

/* ============================== Bastion (défense de tour solo) ============================== */
// La page joue ; le serveur applique les mêmes actions et rejoue chaque vague (shared/bastion.js)
function bastionReply(res, u, fn, light) {
  try {
    const out = fn() || {};
    db.markDirty();
    if (out.wait) return res.status(409).json({ wait: out.wait });
    // actions fréquentes (construction, capacités) : réponse courte
    if (light) { const run = u.bastion && u.bastion.run; return res.json({ ok: true, nops: run ? run.nops : 0 }); }
    res.json({ bastion: bastion.publicState(u), user: publicUser(u) });
  } catch (e) {
    if (e instanceof bastion.BastionError) { db.markDirty(); return res.status(400).json({ error: e.message, bastion: bastion.publicState(u) }); }
    throw e;
  }
}
app.get('/api/bastion', auth, (req, res) => res.json({ bastion: bastion.publicState(req.user) }));
app.get('/api/bastion/ladder', auth, (req, res) => res.json({ ladder: bastion.ladder(db.allUsers()) }));
// classement des mini-jeux : meilleure salle atteinte dans chaque mini-jeu (10 premiers), puis nombre d'expéditions ;
// et la spécialité de chaque zone (gemmes trouvées, arbres abattus, lapins rattrapés)
const MINI_SPECIALTY = { mine: 'gems', foret: 'felled', champ: 'rabbits' };
app.get('/api/mini/ladder', auth, (req, res) => {
  const users = db.allUsers().filter((u) => !u.banned && u.mini && u.mini.best);
  res.json({ ladder: Object.fromEntries(Object.keys(GD.MINI.MODES).map((k) => [k, users.filter((u) => (u.mini.best[k] || 0) > 0)
    .sort((a, b) => b.mini.best[k] - a.mini.best[k] || ach.value(b, 'expeditions') - ach.value(a, 'expeditions'))
    .slice(0, 10).map((u) => ({ pseudo: u.pseudo, title: ach.titleOf(u), room: u.mini.best[k], runs: ach.value(u, 'expeditions'), spec: ach.value(u, MINI_SPECIALTY[k]) }))])) });
});
app.post('/api/bastion/start', auth, (req, res) => bastionReply(res, req.user, () => { bastion.start(req.user, String((req.body || {}).zone)); }));
// méta-progression : acheter le niveau suivant d'une amélioration avec des Runes
app.post('/api/bastion/meta', auth, (req, res) => bastionReply(res, req.user, () => { bastion.buyMeta(req.user, String((req.body || {}).key)); }));
app.post('/api/bastion/act', auth, (req, res) => {
  const u = req.user, b = req.body || {}, a = String(b.action || '');
  if (!AC.allow('bastion:' + u.id, 8, 30)) { AC.flag(u, 'debit', 'actions du Bastion'); return res.status(429).json({ error: 'Trop d’actions : ralentis un peu.' }); }
  const opts = { grantXp: (pu, xp) => game.grantXp(pu, xp) };
  if (a === 'ops') return bastionReply(res, u, () => { bastion.applyOps(u, Number(b.from), b.ops); }, true);
  if (a === 'ability') return bastionReply(res, u, () => { bastion.ability(u, b.a); }, true);
  if (a === 'launch') return bastionReply(res, u, () => { bastion.applyOps(u, Number(b.from), Array.isArray(b.ops) ? b.ops : []); bastion.launch(u); }, true);
  if (a === 'end') return bastionReply(res, u, () => bastion.endWave(u, opts));
  bastionReply(res, u, () => { bastion.act(u, a, opts); });
});

/* ============================== Du jour : défis à graine partagée, quêtes ============================== */
app.get('/api/daily', auth, (req, res) => res.json({ daily: daily.publicState(req.user) }));
// lancer un défi du jour (kind : mini | bastion) : un seul essai par jour ; la partie se joue ensuite dans son onglet
app.post('/api/daily/start', auth, (req, res) => {
  const u = req.user, kind = String((req.body || {}).kind || '');
  try {
    const def = daily.begin(u, kind);
    if (kind === 'mini') mini.start(u, null, db.gearOf(u), { daily: { ...def.mini, day: def.day } });
    else bastion.start(u, null, { daily: { ...def.bastion, day: def.day } });
    db.markDirty();
    res.json({ ok: true, kind, daily: daily.publicState(u), user: publicUser(u) });
  } catch (e) {
    if (e instanceof daily.DailyError || e instanceof mini.MiniError || e instanceof bastion.BastionError) return res.status(400).json({ error: e.message });
    throw e;
  }
});
function questReply(res, u, fn) {
  try {
    const out = fn();
    db.markDirty();
    res.json({ ...(out || {}), user: publicUser(u) });
  } catch (e) {
    if (e instanceof quests.QuestError) return res.status(400).json({ error: e.message });
    throw e;
  }
}
// récupérer une quête : which = 0-2 (quêtes du jour), 'week' ou 'tous'
app.post('/api/quests/claim', auth, (req, res) => questReply(res, req.user, () => {
  const w = (req.body || {}).which;
  return { gain: quests.claim(req.user, w === 'week' || w === 'tous' ? w : Number(w)) };
}));
app.post('/api/quests/reroll', auth, (req, res) => questReply(res, req.user, () => ({ quest: quests.reroll(req.user, Number((req.body || {}).i)) })));
// changement de jour : le classement du jour se ferme à minuit (heure de Paris), même sans visite
setInterval(() => { try { daily.data(); } catch (e) { console.warn('Défis du jour :', e.message); } }, 30e3).unref();

/* ============================== Améliorations d'habitation ============================== */
app.post('/api/me/house', auth, (req, res) => {
  const u = req.user;
  const key = (req.body || {}).key;
  const fam = GD.familyOf(u.cls);
  const def = key === 'special' ? GD.HOUSE_SPECIALS[fam] : GD.HOUSE_UPGRADES[key];
  if (!def) return res.status(400).json({ error: 'Amélioration inconnue' });
  const h = GD.houseOf(u);
  const lvl = key === 'special' ? h.special[fam] || 0 : h[key];
  if (lvl >= def.max) return res.status(400).json({ error: 'Niveau maximum atteint.' });
  const cost = GD.houseCost(def, lvl);
  if (u.gold < cost) return res.status(400).json({ error: 'Pas assez de Grêlons' });
  u.gold -= cost;
  if (key === 'special') h.special[fam] = lvl + 1; else h[key] = lvl + 1;
  u.house = h;
  afterProfileChange(u);
  res.json({ user: publicUser(u) });
});

/* ============================== Arbre de compétences ============================== */
app.post('/api/me/skill', auth, (req, res) => {
  const u = req.user;
  const n = GD.SKILLS[(req.body || {}).id];
  if (!n) return res.status(400).json({ error: 'Compétence inconnue' });
  const PR = GD.PROGRESSION;
  const cur = GD.CLASSES[u.cls];
  const base = GD.familyOf(u.cls);
  u.skills ||= {};
  if (n.core) {
    // centre de l'arbre : toujours disponible
  } else if (n.init) {
    // branche de classe : le premier point fait devenir cette classe
    if (cur.tier === 0) { if (u.level < PR.CLASS_LEVEL) return res.status(400).json({ error: `Les branches de classe s’ouvrent au niveau ${PR.CLASS_LEVEL}.` }); }
    else if (n.base !== base) return res.status(400).json({ error: `Tu as choisi la branche ${GD.CLASSES[base].name} : les autres sont bloquées (reconversion possible).` });
  } else {
    if (cur.tier === 0 || n.base !== base) return res.status(400).json({ error: `Entre d’abord dans la branche ${GD.CLASSES[n.base].name}.` });
    const started = GD.startedBranch(u.skills);
    if (started && started !== n.spec) return res.status(400).json({ error: `Tu as choisi la voie ${GD.CLASSES[started].name} : les autres branches sont bloquées (reconversion possible).` });
    if (n.step === 1 && (u.skills[`init_${n.base}`] || 0) < GD.SKILL_MAX_RANK) return res.status(400).json({ error: `Maîtrise d’abord « ${GD.SKILLS[`init_${n.base}`].name} » (${GD.SKILL_MAX_RANK}/${GD.SKILL_MAX_RANK}).` });
    if (n.ult && u.level < PR.ULT_LEVEL) return res.status(400).json({ error: `L’ultime se débloque au niveau ${PR.ULT_LEVEL}.` });
  }
  const rank = u.skills[n.id] || 0;
  if (rank >= n.max) return res.status(400).json({ error: 'Rang maximum atteint.' });
  if (n.requires && (u.skills[n.requires] || 0) < GD.requiredRank(n.requires)) return res.status(400).json({ error: GD.SKILLS[n.requires].ult ? 'Débloque d’abord l’ultime.' : `Place au moins ${GD.requiredRank(n.requires)} points dans « ${GD.SKILLS[n.requires].name} ».` });
  if (GD.skillPoints(u).free < 1) return res.status(400).json({ error: 'Pas assez de points de compétence.' });
  u.skills[n.id] = rank + 1;
  if (n.init && cur.tier === 0) u.cls = n.base; // entrée dans la branche de classe
  if (n.spec && GD.CLASSES[u.cls].tier === 1) u.cls = n.spec; // entrée dans la sous-branche : spécialisation
  afterProfileChange(u);
  res.json({ user: publicUser(u) });
});

// Reconversion : remise à zéro de l'arbre, en perdant un quart des points attribués. Le joueur revient au
// centre de l'arbre (Paysan) et choisit à nouveau sa branche dans l'onglet « Classe & compétences ».
app.post('/api/me/respec', auth, (req, res) => {
  const u = req.user;
  if (GD.CLASSES[u.cls].tier === 0 && !Object.keys(u.skills || {}).length) return res.status(400).json({ error: 'Ton arbre est déjà vide.' });
  const { spent } = GD.skillPoints(u);
  const lost = Math.floor(spent * GD.PROGRESSION.SKILL_RESPEC_LOSS);
  u.skillLost = (u.skillLost || 0) + lost;
  u.skills = {};
  // les améliorations d'habitation sont remises à zéro, 75 % des Grêlons dépensés sont remboursés
  const refund = Math.floor(GD.houseSpent(u) * GD.HOUSE_RESPEC_REFUND);
  u.gold += refund;
  u.house = { hp: 0, heal: 0, special: {} };
  u.cls = 'habitant';
  afterProfileChange(u);
  res.json({ user: publicUser(u), lost, refund });
});

/* ============================== Points de statistiques ============================== */
app.post('/api/me/attrs', auth, (req, res) => {
  const u = req.user;
  const { attr } = req.body || {};
  const n = Math.max(1, Math.min(100, Math.floor(Number((req.body || {}).n) || 1)));
  if (!GD.ATTRIBUTES[attr]) return res.status(400).json({ error: 'Statistique inconnue' });
  db.syncAttrPoints(u);
  if (u.attrPoints < n) return res.status(400).json({ error: 'Pas assez de points de stat.' });
  u.attrs[attr] += n;
  u.attrPoints -= n;
  afterProfileChange(u);
  res.json({ user: publicUser(u) });
});

app.post('/api/me/attrs/reset', auth, (req, res) => {
  const u = req.user;
  u.attrs = GD.emptyAttrs();
  db.syncAttrPoints(u);
  afterProfileChange(u);
  res.json({ user: publicUser(u) });
});

/* ============================== Équipement & glaçons ============================== */
// Un objet en vente ou proposé dans un échange est « verrouillé » : ni équipable, ni recyclable
function lockOf(u, uid) {
  if (db.data.market.some((l) => l.sellerId === u.id && l.uid === uid)) return 'vente';
  if (db.data.trades.some((t) => (t.fromId === u.id && t.give === uid) || (t.toId === u.id && t.want === uid))) return 'échange';
  return null;
}
function findItem(u, uid) { return u.inventory.find((x) => x.uid === uid) || null; }
function isWorn(u, uid) { return Object.values(u.equip).includes(uid); }
// Retire un objet d'un inventaire (et le déséquipe)
function takeItem(u, uid) {
  const it = findItem(u, uid);
  if (!it) return null;
  u.inventory = u.inventory.filter((x) => x !== it);
  for (const s of GD.SLOTS) if (u.equip[s] === uid) delete u.equip[s];
  return it;
}
function giveItem(u, it) { return db.giveItem(u, it); } // collection à jour, favori retiré
function refreshUser(u) { const h = game.heroes.get(u.id); if (h) game.refreshHero(h); }
// Annule ventes et échanges qui concernent un objet qui a changé de main
function purgeItem(uid) {
  db.data.market = db.data.market.filter((l) => l.uid !== uid);
  db.data.trades = db.data.trades.filter((t) => t.give !== uid && t.want !== uid);
}

app.put('/api/me/equip', auth, (req, res) => {
  const u = req.user;
  const { uid, slot } = req.body || {};
  if (uid === null && GD.SLOTS.includes(slot)) {
    delete u.equip[slot];
  } else {
    const it = findItem(u, uid);
    if (!it) return res.status(400).json({ error: 'Objet introuvable' });
    if (GD.isConsumable(it.t)) return res.status(400).json({ error: 'Cet objet ne s’équipe pas : utilise-le.' });
    if (!GD.canUse(it.t, u.cls)) return res.status(400).json({ error: 'Cet objet n’est pas fait pour ta classe.' });
    const lock = lockOf(u, uid);
    if (lock) return res.status(400).json({ error: `Cet objet est en ${lock}.` });
    u.equip[GD.TEMPLATES[it.t].slot] = it.uid;
  }
  afterProfileChange(u);
  res.json({ user: publicUser(u) });
});

// Parchemin de mémoire : rend 1 point de compétence perdu en reconversion
app.post('/api/inventory/use', auth, (req, res) => {
  const u = req.user;
  const it = findItem(u, (req.body || {}).uid);
  if (!it || !GD.isConsumable(it.t)) return res.status(400).json({ error: 'Objet introuvable' });
  const lock = lockOf(u, it.uid);
  if (lock) return res.status(400).json({ error: `Cet objet est en ${lock}.` });
  if (GD.TEMPLATES[it.t].consumable === 'skill') {
    if (!(u.skillLost > 0)) return res.status(400).json({ error: 'Tu n’as aucun point de compétence perdu à récupérer.' });
    u.skillLost--;
  }
  takeItem(u, it.uid);
  afterProfileChange(u);
  res.json({ user: publicUser(u) });
});

// Actions d'équipement : erreur « joueur » → 400 avec le message
function eqReply(res, u, fn) {
  let out;
  try { out = fn(); } catch (e) {
    if (e instanceof EQ.EquipError) return res.status(400).json({ error: e.message });
    throw e;
  }
  afterProfileChange(u);
  res.json({ user: publicUser(u), ...(out || {}) });
}
app.post('/api/inventory/recycle', auth, (req, res) => eqReply(res, req.user, () => { const g = EQ.recycle(req.user, String((req.body || {}).uid || '')); return { gain: g.gold, shards: g.shards }; }));
// recyclage groupé des objets communs et peu communs (ni portés, ni favoris, ni en vente, ni dans une tenue)
app.post('/api/inventory/recycle-bulk', auth, (req, res) => eqReply(res, req.user, () => EQ.recycleBulk(req.user, 1)));
// corbeille : restaurer un objet recyclé (uid) ou tout ('all'), en rendant les Grêlons et éclats gagnés
app.post('/api/inventory/restore', auth, (req, res) => eqReply(res, req.user, () => EQ.restore(req.user, String((req.body || {}).uid || ''))));
// notifications lues ; guide des débuts
app.post('/api/me/notifs/seen', auth, (req, res) => { PF.markSeen(req.user); db.markDirty(); res.json({ user: publicUser(req.user) }); });
app.post('/api/me/guide/claim', auth, (req, res) => {
  const r = PF.guideClaim(req.user);
  if (r.error) return res.status(400).json({ error: r.error });
  db.markDirty();
  res.json({ user: publicUser(req.user) });
});
// favori ⭐ : protège un objet du recyclage et de la fusion
app.post('/api/inventory/fav', auth, (req, res) => eqReply(res, req.user, () => ({ fav: EQ.toggleFav(req.user, String((req.body || {}).uid || '')) })));
// forge : +1 niveau (Grêlons + éclats de glace)
app.post('/api/inventory/forge', auth, (req, res) => eqReply(res, req.user, () => { const r = EQ.forge(req.user, String((req.body || {}).uid || ''), String((req.body || {}).line || '')); return { level: r.item.f, cost: r.cost }; }));
// fusion de 3 objets de même rareté
app.post('/api/inventory/fuse', auth, (req, res) => eqReply(res, req.user, () => {
  const u = req.user, r = EQ.fuse(u, ((req.body || {}).uids || []).slice(0, 3));
  if (r.ok && r.item.r >= 4) game.pushFeed(r.item.r >= 5 ? `🌌 ${u.pseudo} obtient quelque chose d’inconnu par fusion…` : `⚗️ ${u.pseudo} fusionne un objet légendaire : ${GD.itemName(r.item, u.cls)} !`);
  return { fusion: r };
}));
// fusion en série : n fusions d'objets de rareté r tirés au hasard (ni portés, ni favoris, ni en vente, ni dans une tenue)
app.post('/api/inventory/fuse-series', auth, (req, res) => eqReply(res, req.user, () => {
  const u = req.user, b = req.body || {}, s = EQ.fuseSeries(u, b.r, b.n);
  const top = s.results.filter((x) => x.ok && x.item.r >= 4);
  if (top.some((x) => x.item.r >= 5)) game.pushFeed(`🌌 ${u.pseudo} obtient quelque chose d’inconnu par fusion…`);
  else if (top.length === 1) game.pushFeed(`⚗️ ${u.pseudo} fusionne un objet légendaire : ${GD.itemName(top[0].item, u.cls)} !`);
  else if (top.length > 1) game.pushFeed(`⚗️ ${u.pseudo} fusionne ${top.length} objets légendaires !`);
  return { series: s };
}));
// tenues enregistrées : enregistrer / porter / renommer / supprimer
app.post('/api/me/outfit', auth, (req, res) => eqReply(res, req.user, () => { const b = req.body || {}; return EQ.outfit(req.user, String(b.action || ''), b.i, b.name); }));

app.post('/api/glacons/buy', auth, (req, res) => {
  const u = req.user;
  const n = Math.max(1, Math.min(10, Math.floor(Number((req.body || {}).n) || 1)));
  const cost = n * GD.GLACONS.PRICE;
  if (u.gold < cost) return res.status(400).json({ error: 'Pas assez de Grêlons' });
  u.gold -= cost;
  u.glacons += n;
  db.markDirty();
  res.json({ user: publicUser(u) });
});

app.post('/api/glacons/open', auth, (req, res) => {
  const u = req.user;
  if (u.glacons < 1) return res.status(400).json({ error: 'Tu n’as aucun glaçon.' });
  if (u.inventory.length >= 300) return res.status(400).json({ error: 'Inventaire plein (300 objets) : recycle des objets.' });
  u.glacons--;
  u.glaconsOpened = (u.glaconsOpened || 0) + 1;
  const item = giveItem(u, EQ.rollItem(u.cls));
  if (!GD.isConsumable(item.t)) { if (item.r >= 3) ach.add(u, 'epic'); if (item.r >= 4) ach.add(u, 'legendary'); }
  // garde-robe : parfois un cosmétique rare en plus (jamais en double)
  const cosmetic = wardrobe.glaconDrop(u);
  if (cosmetic) game.pushFeed(`🧊✨ ${u.pseudo} trouve un cosmétique rare dans un glaçon : ${wardrobe.itemName(cosmetic)} !`);
  db.markDirty();
  // la rareté secrète n'est jamais nommée publiquement
  if (GD.isConsumable(item.t)) game.pushFeed(`📜 ${u.pseudo} trouve un ${GD.TEMPLATES[item.t].name} dans un glaçon !`);
  else if (item.r === 5) game.pushFeed(`🌌 ${u.pseudo} a trouvé quelque chose d’inconnu dans un glaçon…`);
  else if (item.r === 4) game.pushFeed(`✨ ${u.pseudo} obtient un objet légendaire : ${GD.itemName(item, u.cls)} !`);
  res.json({ user: publicUser(u), item, cosmetic });
});

/* ============================== Place marchande ============================== */
const pubItem = (it) => (it ? { uid: it.uid, t: it.t, r: it.r, f: it.f || 0, fs: it.fs || {}, a: it.a || [] } : null);
const pseudoOf = (id) => (db.userById(id) || {}).pseudo || '?';

app.get('/api/market', auth, (req, res) => {
  const u = req.user;
  const listings = [];
  for (const l of db.data.market) {
    if (l.reservedFor && l.reservedFor !== u.id && l.sellerId !== u.id) continue;
    const s = db.userById(l.sellerId);
    const it = s && !s.banned && findItem(s, l.uid);
    if (!it) continue;
    listings.push({ id: l.id, item: pubItem(it), price: l.price, seller: s.pseudo, mine: l.sellerId === u.id, reservedFor: l.reservedFor ? pseudoOf(l.reservedFor) : null, at: l.at });
  }
  const trades = db.data.trades.filter((t) => t.fromId === u.id || t.toId === u.id).map((t) => {
    const from = db.userById(t.fromId), to = db.userById(t.toId);
    return {
      id: t.id, incoming: t.toId === u.id, from: pseudoOf(t.fromId), to: pseudoOf(t.toId), gold: t.gold,
      give: pubItem(from && findItem(from, t.give)), want: t.want ? pubItem(to && findItem(to, t.want)) : null, at: t.at
    };
  });
  res.json({ listings: listings.sort((a, b) => b.at - a.at), trades });
});

// Vitrine d'un joueur (pour lui proposer un échange)
app.get('/api/players/:pseudo/items', auth, (req, res) => {
  const o = db.userByPseudo(req.params.pseudo);
  if (!o || o.banned) return res.status(404).json({ error: 'Joueur introuvable' });
  res.json({ pseudo: o.pseudo, cls: o.cls, items: o.inventory.filter((it) => !isWorn(o, it.uid) && !lockOf(o, it.uid)).map(pubItem) });
});

app.post('/api/market/sell', auth, (req, res) => {
  const u = req.user;
  const { uid, reservedFor } = req.body || {};
  const price = Math.floor(Number((req.body || {}).price));
  const it = findItem(u, uid);
  if (!it) return res.status(400).json({ error: 'Objet introuvable' });
  if (!(price >= 1 && price <= 1_000_000)) return res.status(400).json({ error: 'Prix invalide (1 à 1 000 000 Grêlons).' });
  if (lockOf(u, uid)) return res.status(400).json({ error: 'Objet déjà en vente ou en échange.' });
  if (db.data.market.filter((l) => l.sellerId === u.id).length >= 20) return res.status(400).json({ error: '20 objets en vente maximum.' });
  let reserved = null;
  if (reservedFor) {
    const o = db.userByPseudo(reservedFor);
    if (!o || o.id === u.id) return res.status(400).json({ error: 'Joueur introuvable.' });
    reserved = o.id;
  }
  for (const s of GD.SLOTS) if (u.equip[s] === uid) delete u.equip[s];
  db.data.market.push({ id: crypto.randomUUID(), sellerId: u.id, uid, price, reservedFor: reserved, at: Date.now() });
  afterProfileChange(u);
  res.json({ user: publicUser(u) });
});

app.post('/api/market/cancel', auth, (req, res) => {
  const u = req.user;
  const id = (req.body || {}).id;
  const n = db.data.market.length;
  db.data.market = db.data.market.filter((l) => !(l.id === id && l.sellerId === u.id));
  if (db.data.market.length === n) return res.status(404).json({ error: 'Annonce introuvable' });
  db.markDirty();
  res.json({ user: publicUser(u) });
});

// Comptes liés (même connexion ces 30 derniers jours) : pas de don, d'échange ni d'achat entre eux, sauf autorisation de l'admin
const LINK_MSG = 'Impossible : ce joueur utilise la même connexion que toi (comptes liés). Si vous êtes de la même famille, demande à l’admin d’autoriser les échanges entre vos comptes.';
const linkBlocked = (a, b) => !isAdmin(a) && !isAdmin(b) && AC.transferBlocked(a, b, players());

// Paris en Grêlons (avant une manche de boss) : { market: 'tower' | 'dmg', pick: 'tient' | 'tombe' | id du héros, amount }
app.post('/api/me/bet', auth, (req, res) => {
  const b = req.body || {};
  const r = game.placeBet(req.user, String(b.market || ''), String(b.pick || ''), b.amount === 'max' ? 'max' : Number(b.amount));
  if (r.error) return res.status(400).json({ error: r.error });
  res.json({ ok: true, text: r.text, user: publicUser(req.user), bets: game.betsState(req.user.id) });
});

app.post('/api/market/buy', auth, (req, res) => {
  const u = req.user;
  const l = db.data.market.find((x) => x.id === (req.body || {}).id);
  if (!l) return res.status(404).json({ error: 'Cette annonce n’existe plus.' });
  if (l.sellerId === u.id) return res.status(400).json({ error: 'C’est ta propre annonce.' });
  if (l.reservedFor && l.reservedFor !== u.id) return res.status(403).json({ error: 'Annonce réservée à un autre joueur.' });
  if (u.gold < l.price) return res.status(400).json({ error: 'Pas assez de Grêlons' });
  if (u.inventory.length >= 300) return res.status(400).json({ error: 'Inventaire plein.' });
  const seller = db.userById(l.sellerId);
  if (seller && linkBlocked(u, seller)) return res.status(403).json({ error: LINK_MSG });
  const it = seller && takeItem(seller, l.uid);
  if (!it) { purgeItem(l.uid); db.markDirty(); return res.status(410).json({ error: 'Objet plus disponible.' }); }
  purgeItem(l.uid);
  u.gold -= l.price;
  seller.gold += l.price;
  giveItem(u, it);
  ach.add(u, 'bought'); ach.add(seller, 'sold'); ach.check(seller);
  refreshUser(seller);
  afterProfileChange(u);
  notify(seller.id, `💰 ${u.pseudo} a acheté ${GD.itemName(it, seller.cls)} pour ${l.price} Grêlons.`);
  res.json({ user: publicUser(u), item: pubItem(it) });
});

app.post('/api/market/gift', auth, (req, res) => {
  const u = req.user;
  const { uid, to } = req.body || {};
  const o = db.userByPseudo(to || '');
  if (!o || o.banned || o.id === u.id) return res.status(400).json({ error: 'Joueur introuvable.' });
  if (linkBlocked(u, o)) return res.status(403).json({ error: LINK_MSG });
  if (!findItem(u, uid)) return res.status(400).json({ error: 'Objet introuvable' });
  if (lockOf(u, uid)) return res.status(400).json({ error: 'Objet en vente ou en échange.' });
  if (o.inventory.length >= 300) return res.status(400).json({ error: 'L’inventaire de ce joueur est plein.' });
  const it = takeItem(u, uid);
  purgeItem(uid);
  giveItem(o, it);
  ach.add(u, 'gifts');
  afterProfileChange(u);
  refreshUser(o);
  notify(o.id, `🎁 ${u.pseudo} t’a offert ${GD.itemName(it, o.cls)} !`);
  res.json({ user: publicUser(u) });
});

// Échange : mon objet (+ Grêlons éventuels) contre un objet d'un autre joueur
app.post('/api/market/trade', auth, (req, res) => {
  const u = req.user;
  const { give, want, to } = req.body || {};
  const gold = Math.max(0, Math.floor(Number((req.body || {}).gold) || 0));
  const o = db.userByPseudo(to || '');
  if (!o || o.banned || o.id === u.id) return res.status(400).json({ error: 'Joueur introuvable.' });
  if (linkBlocked(u, o)) return res.status(403).json({ error: LINK_MSG });
  if (!findItem(u, give) || lockOf(u, give)) return res.status(400).json({ error: 'Ton objet est introuvable, en vente ou déjà proposé.' });
  if (!findItem(o, want) || lockOf(o, want) || isWorn(o, want)) return res.status(400).json({ error: 'L’objet demandé n’est pas disponible.' });
  if (gold > u.gold) return res.status(400).json({ error: 'Pas assez de Grêlons.' });
  if (db.data.trades.filter((t) => t.fromId === u.id).length >= 10) return res.status(400).json({ error: '10 propositions en attente maximum.' });
  for (const s of GD.SLOTS) if (u.equip[s] === give) delete u.equip[s];
  db.data.trades.push({ id: crypto.randomUUID(), fromId: u.id, toId: o.id, give, want, gold, at: Date.now() });
  afterProfileChange(u);
  notify(o.id, `🔄 ${u.pseudo} te propose un échange (place marchande).`);
  res.json({ user: publicUser(u) });
});

app.post('/api/market/trade/:id/:action', auth, (req, res) => {
  const u = req.user;
  const t = db.data.trades.find((x) => x.id === req.params.id);
  if (!t || (t.fromId !== u.id && t.toId !== u.id)) return res.status(404).json({ error: 'Proposition introuvable' });
  const action = req.params.action;
  if (action === 'cancel' || action === 'refuse') {
    db.data.trades = db.data.trades.filter((x) => x !== t);
    db.markDirty();
    if (action === 'refuse') notify(t.fromId, `❌ ${u.pseudo} a refusé ton échange.`);
    return res.json({ user: publicUser(u) });
  }
  if (action !== 'accept' || t.toId !== u.id) return res.status(400).json({ error: 'Action impossible' });
  const from = db.userById(t.fromId);
  if (!from || !findItem(from, t.give) || !findItem(u, t.want)) { db.data.trades = db.data.trades.filter((x) => x !== t); db.markDirty(); return res.status(410).json({ error: 'Un des objets n’est plus disponible.' }); }
  if (from.gold < t.gold) return res.status(400).json({ error: `${from.pseudo} n’a plus assez de Grêlons.` });
  if (linkBlocked(u, from)) return res.status(403).json({ error: LINK_MSG });
  const a = takeItem(from, t.give), b = takeItem(u, t.want);
  purgeItem(t.give); purgeItem(t.want);
  giveItem(u, a); giveItem(from, b);
  from.gold -= t.gold; u.gold += t.gold;
  ach.add(u, 'trades'); ach.add(from, 'trades'); ach.check(from);
  afterProfileChange(u);
  refreshUser(from);
  notify(from.id, `✅ ${u.pseudo} a accepté ton échange !`);
  res.json({ user: publicUser(u) });
});

// Notification en direct au joueur connecté
function notify(userId, text) {
  const u = db.userById(userId);
  if (u) { PF.pushNotif(u, text); db.markDirty(); } // gardée pour la cloche 🔔, même hors ligne
  for (const s of io.sockets.sockets.values()) if (s.data.userId === userId) s.emit('notify', text);
}

app.get('/api/leaderboard', (req, res) => {
  const top = db.allUsers().filter((u) => !u.banned)
    .sort((a, b) => b.stats.bestWave - a.stats.bestWave || b.level - a.level || b.stats.kills - a.stats.kills)
    .slice(0, 20)
    .map((u) => ({ pseudo: u.pseudo, title: ach.titleOf(u), cls: u.cls, level: u.level, bestWave: u.stats.bestWave, kills: u.stats.kills }));
  res.json({ top });
});

// fiche publique d'un joueur (clic sur un pseudo) : apparence, records, succès rares, familier
app.get('/api/players/:pseudo', auth, (req, res) => {
  const u = db.userByPseudo(String(req.params.pseudo || '').slice(0, 20));
  if (!u || u.banned) return res.status(404).json({ error: 'Joueur introuvable.' });
  res.json({ player: PCARD.profile(u, db.allUsers().filter((x) => !x.banned), { inRun: game.heroes.has(u.id), admin: isAdmin(u) }) });
});

app.get('/api/info', (req, res) => res.json({ publicUrl: config.PUBLIC_URL, twitch: twitch.settings.channel, twitchOk: twitch.connected(), subGrelons: twitch.settings.subGrelons, giftGrelons: twitch.settings.giftGrelons, run: game.publicRunInfo() }));

/* ============================== Twitch ============================== */
app.post('/api/me/twitch/code', auth, (req, res) => res.json({ code: twitch.newCode(req.user.id), channel: twitch.settings.channel, ok: twitch.connected() }));
app.post('/api/me/twitch/unlink', auth, (req, res) => {
  delete req.user.twitchLogin; delete req.user.twitchName;
  db.markDirty();
  res.json({ user: publicUser(req.user) });
});
app.get('/api/admin/twitch', admin, (req, res) => res.json(twitch.info()));
app.post('/api/admin/twitch', admin, (req, res) => { twitch.configure(req.body || {}); res.json(twitch.info()); });
// simule un message du chat (tests sans être en live)
app.post('/api/admin/twitch/test', admin, (req, res) => {
  const { user, text } = req.body || {};
  const login = String(user || '').toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 25);
  if (!login) return res.status(400).json({ error: 'Pseudo Twitch requis' });
  const event = (req.body || {}).event;
  if (['sub', 'sub2', 'sub3', 'prime', 'gift'].includes(event)) { twitch.simulate(login, String(user), event, Number((req.body || {}).count) || 1); return res.json(twitch.info()); }
  if (!text) return res.status(400).json({ error: 'Pseudo Twitch et message requis' });
  twitch.onChat(login, String(user), String(text).slice(0, 200));
  res.json(twitch.info());
});

/* ============================== Administration ============================== */
app.get('/api/admin/state', admin, (req, res) => {
  const heroes = [...game.heroes.values()].map((h) => ({
    id: h.id, name: h.name, bot: h.isBot, cls: h.cls, level: h.level, alive: h.alive, hp: Math.ceil(h.hp), maxHp: h.maxHp,
    kills: h.runKills, online: !h.isBot && isOnline(h.userId)
  }));
  res.json({ run: game.publicRunInfo(), settings: game.settings, heroes, feed: game.feed.slice(-15) });
});

app.post('/api/admin/game/:action', admin, (req, res) => {
  const b = req.body || {};
  switch (req.params.action) {
    case 'start': {
      // modificateur : aucun, au hasard (« random ») ou un modificateur précis
      const twist = b.twist === 'random' ? GD.pickTwist(game.settings.lastTwist) : GD.isTwist(b.twist) ? b.twist : null;
      if (twist) { game.settings.lastTwist = twist; game.saveSettings(); }
      game.startRun(b.wave || 1, { mode: b.mode, difficulty: b.difficulty, twist });
      break;
    }
    case 'stop': game.stopRun(); break;
    case 'pause': game.paused = true; break;
    case 'ack': if (!game.endRunAck()) return res.status(400).json({ error: 'Aucun écran de fin à valider.' }); break;
    case 'resume': game.paused = false; break;
    case 'speed': game.speed = [1, 2, 3].includes(Number(b.speed)) ? Number(b.speed) : 1; break;
    case 'skip': game.skipWave(); break;
    case 'wave': game.setWave(b.wave); break;
    case 'next': if (game.phase === 'intermission') game.run.timer = 0; break;
    case 'openJoin': game.openJoin(b.seconds === undefined ? game.settings.joinWindow : b.seconds); break;
    case 'closeJoin': game.closeJoin(); break;
    case 'upgrade': if (!game.forceUpgrade(String(b.id))) return res.status(400).json({ error: 'Amélioration impossible (inconnue ou au maximum).' }); break;
    case 'treasury': for (const k of GD.RES_IDS) game.addRes(k, Number(b.amount) || 0); break;
    case 'healTower': game.run.tower.hp = game.run.tower.max; break;
    case 'bots': {
      const cls = GD.CLASSES[b.cls] ? b.cls : null;
      const level = b.level ? Math.min(GD.PROGRESSION.MAX_LEVEL, Math.max(1, Math.floor(Number(b.level) || 1))) : null;
      for (let i = 0; i < Math.min(50, Number(b.count) || 1); i++) game.addBot({ cls, level });
      break;
    }
    case 'clearBots': for (const h of [...game.heroes.values()]) if (h.isBot) game.removeHero(h.id); break;
    case 'kick': game.removeHero(String(b.id)); break;
    case 'announce': game.announce(String(b.text || '').slice(0, 80), String(b.sub || '').slice(0, 120)); break;
    case 'settings': {
      const s = game.settings;
      const num = (k, a, z) => { if (b[k] !== undefined && !isNaN(b[k])) s[k] = Math.min(z, Math.max(a, Number(b[k]))); };
      num('difficulty', 0.2, 5); num('intermission', 2, 120); num('bossIntermission', 2, 180);
      num('maxHeroes', 1, 500); num('maxAliveMobs', 20, 600); num('voteEvery', 1, 20); num('joinWindow', 0, 7200); num('prepTime', 5, 600);
      if (b.autoNext !== undefined) s.autoNext = !!b.autoNext;
      if (b.autoRestart !== undefined) s.autoRestart = !!b.autoRestart;
      if (b.streamChat !== undefined) s.streamChat = !!b.streamChat;
      if (b.streamMusic !== undefined) s.streamMusic = !!b.streamMusic;
      if (b.dailyStart !== undefined) s.dailyStart = !!b.dailyStart;
      if (b.dailyTime !== undefined && /^([01]\d|2[0-3]):[0-5]\d$/.test(String(b.dailyTime))) s.dailyTime = String(b.dailyTime);
      if (b.autoEvery !== undefined && GD.AUTO_EVERY.includes(Number(b.autoEvery))) s.autoEvery = Number(b.autoEvery);
      num('endDelay', 0, 120); num('autoWait', 30, 1800); num('autoMinHeroes', 0, 20);
      if (b.twistEvery !== undefined && [0, 1, 2, 3].includes(Number(b.twistEvery))) s.twistEvery = Number(b.twistEvery);
      game.saveSettings();
      break;
    }
    default: return res.status(400).json({ error: 'Action inconnue' });
  }
  res.json({ ok: true, run: game.publicRunInfo(), settings: game.settings });
});

// Lancements automatiques : une partie de défense de tour à l'heure de référence puis toutes les autoEvery heures (heure
// de Paris, quel que soit le fuseau du serveur). Pendant 30 min après chaque horaire (moins si les horaires sont rapprochés),
// tant qu'aucune partie n'est en cours ; une seule fois par horaire.
const PARIS = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
function parisNow(d = new Date()) {
  const p = Object.fromEntries(PARIS.formatToParts(d).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, minutes: (Number(p.hour) % 24) * 60 + Number(p.minute) };
}
function dailyCheck(now = new Date()) {
  const s = game.settings;
  const slots = s.dailyStart ? GD.autoSlots(s.dailyTime, s.autoEvery) : [];
  if (!slots.length) return false;
  const { minutes } = parisNow(now);
  // horaire le plus récent (éventuellement la veille) et minutes écoulées depuis
  let late = Infinity, slot = 0;
  for (const t of slots) { const d = (minutes - t + 1440) % 1440; if (d < late) { late = d; slot = t; } }
  const every = GD.AUTO_EVERY.includes(Number(s.autoEvery)) ? Number(s.autoEvery) : 24;
  if (late > Math.min(30, every * 30)) return false;
  const key = `${parisNow(new Date(now.getTime() - late * 60e3)).day} ${GD.hhmm(slot)}`;
  if (s.lastDaily === key) return false;
  if (!['lobby', 'gameover', 'victory'].includes(game.phase)) return false; // une partie est déjà en cours
  s.lastDaily = key;
  // modificateur de partie (« twist ») : une partie automatique sur twistEvery, jamais le même deux fois de suite
  s.autoCount = (s.autoCount || 0) + 1;
  const tEvery = Number(s.twistEvery) || 0;
  const twist = tEvery > 0 && s.autoCount % tEvery === 0 ? GD.pickTwist(s.lastTwist) : null;
  if (twist) s.lastTwist = twist;
  game.saveSettings();
  // partie rapide ; préparation et inscriptions autoWait secondes ; recrues ou annulation au début de la 1re manche
  game.startRun(1, { mode: 'quick', difficulty: 'normal', auto: true, prep: s.autoWait, join: s.autoWait, twist });
  console.log(`Lancement automatique d’une partie rapide (${GD.hhmm(slot)}, heure de Paris)${twist ? ` avec le modificateur ${GD.TWISTS[twist].name}` : ''}.`);
  return true;
}
setInterval(() => { try { dailyCheck(); } catch (e) { console.warn('Lancement automatique :', e.message); } }, 20e3).unref();

// Anti-triche : comptes avec des alertes ou liés à d'autres comptes (même connexion)
// comptes des joueurs (sans l'admin, qui teste souvent depuis la même connexion)
const players = () => db.allUsers().filter((u) => !isAdmin(u));
app.get('/api/admin/anticheat', admin, (req, res) => {
  const all = players();
  const list = all.map((u) => ({ id: u.id, pseudo: u.pseudo, banned: !!u.banned, online: isOnline(u.id), ...AC.publicState(u, all) }))
    .filter((x) => x.score > 0 || x.log.length || x.linked.length)
    .sort((a, b) => b.score - a.score || b.log.length - a.log.length);
  res.json({ list, suspect: AC.SUSPECT, block: AC.BLOCK, kinds: Object.fromEntries(Object.entries(AC.KINDS).map(([k, v]) => [k, v.name])) });
});
// exception : autoriser (ou non) les échanges entre deux comptes liés (même famille, colocataires…)
app.post('/api/admin/anticheat/:id/allow', admin, (req, res) => {
  const u = db.userById(req.params.id), o = db.userById(String((req.body || {}).other || ''));
  if (!u || !o || u.id === o.id) return res.status(404).json({ error: 'Utilisateur introuvable' });
  AC.setLinkAllowed(u, o, !!(req.body || {}).on);
  db.markDirty();
  res.json({ ok: true });
});
app.post('/api/admin/anticheat/:id/clear', admin, (req, res) => {
  const u = db.userById(req.params.id);
  if (!u) return res.status(404).json({ error: 'Utilisateur introuvable' });
  AC.clear(u);
  db.markDirty();
  res.json({ ok: true });
});

app.get('/api/admin/users', admin, (req, res) => {
  res.json({
    users: db.allUsers().map((u) => ({ id: u.id, pseudo: u.pseudo, role: isAdmin(u) ? 'admin' : 'player', banned: !!u.banned, cls: u.cls, level: u.level, gold: u.gold, glacons: u.glacons, energy: mini.ensure(u).energy, beta: !!(u.ach && u.ach.done && u.ach.done.betaTester_1), twitch: u.twitchName || null, stats: u.stats, createdAt: u.createdAt, online: isOnline(u.id), cheat: Math.round(AC.score(u)) }))
  });
});

app.post('/api/admin/users/:id', admin, async (req, res) => {
  const u = db.userById(req.params.id);
  if (!u) return res.status(404).json({ error: 'Utilisateur introuvable' });
  const b = req.body || {};
  if (b.banned !== undefined) {
    if (u.id === req.user.id) return res.status(400).json({ error: 'Impossible de te bannir toi-même.' });
    u.banned = !!b.banned;
    if (u.banned) { db.deleteUserSessions(u.id); game.removeHero(u.id); }
  }
  if (b.gold !== undefined) u.gold = Math.max(0, Math.floor(Number(b.gold) || 0));
  if (b.addGold !== undefined) u.gold = Math.max(0, u.gold + Math.floor(Number(b.addGold) || 0));
  if (b.addGlacons !== undefined) u.glacons = Math.max(0, u.glacons + Math.min(1000, Math.floor(Number(b.addGlacons) || 0)));
  // énergie des mini-jeux (peut dépasser le maximum, pour les tests)
  if (b.addEnergy !== undefined) {
    const m = mini.ensure(u);
    m.energy = Math.max(0, Math.min(99, m.energy + Math.floor(Number(b.addEnergy) || 0)));
    if (m.energy >= GD.MINI.ENERGY_MAX) m.energyAt = Date.now();
  }
  // test : faire éclore un œuf de familier (zone choisie, rareté au hasard)
  if (b.giveEgg !== undefined) {
    const [mode, tier] = String(b.giveEgg).split(':');
    if (!GD.MINI.MODES[mode]) return res.status(400).json({ error: 'Mini-jeu inconnu' });
    mini.ensure(u);
    // l'œuf de test est prêt à éclore tout de suite (sans les 30 min d'incubation) ; « :incuber » pour garder l'attente
    const wait = String(b.giveEgg).includes('incub');
    pets.addEgg(u, mode, Math.max(0, Math.min(2, Number(tier) || 0)), Date.now(), wait ? undefined : 0);
    afterProfileChange(u);
    return res.json({ ok: true, text: `œuf ${GD.MINI.MODES[mode].name.toLowerCase()} ${wait ? `en incubation (${GD.PETS.INCUBATION_MIN} min)` : 'prêt à éclore'} : onglet Mini-jeux → Familiers` });
  }
  // remise à zéro de toutes les données du compte (le compte, son pseudo et son mot de passe restent)
  if (b.reset) {
    game.removeHero(u.id); // quitte la bataille en cours (ses gains de la partie sont effacés avec le reste)
    db.resetUser(u);
    wardrobe.sync(u);
    afterProfileChange(u);
    notify(u.id, '🔄 Ton compte a été réinitialisé par l’admin : ton héros repart de zéro.');
    return res.json({ ok: true, text: `compte de ${u.pseudo} réinitialisé` });
  }
  // succès « Bêta Testeur » (sa récompense est à récupérer par le joueur dans l'onglet Succès)
  if (b.beta !== undefined) {
    if (ach.ensure(u).done.betaTester_1) return res.json({ ok: true, text: `${u.pseudo} est déjà bêta-testeur` });
    ach.add(u, 'betaTester');
    ach.check(u);
    afterProfileChange(u);
    return res.json({ ok: true, text: `succès « Bêta Testeur » donné à ${u.pseudo} (récompense à récupérer dans son onglet Succès)` });
  }
  // test : tous les cosmétiques de la garde-robe
  if (b.addCosmetics !== undefined) {
    const n = wardrobe.giveAll(u);
    afterProfileChange(u);
    return res.json({ ok: true, text: n ? `${n} cosmétique(s) ajoutés à sa garde-robe` : 'il possède déjà tous les cosmétiques' });
  }
  // test : Runes du Bastion (méta-progression)
  if (b.addRunes !== undefined) {
    const n = Math.max(0, Math.min(100000, Math.floor(Number(b.addRunes) || 0)));
    const total = bastion.giveRunes(u, n);
    afterProfileChange(u);
    return res.json({ ok: true, text: `+${n} ${GD.BASTION.RUNES.icon} Runes (solde : ${total})` });
  }
  // test : plans du Bastion au hasard (nombre), ou tous (« tous »)
  if (b.addPlans !== undefined) {
    const given = bastion.givePlans(u, String(b.addPlans).trim() === 'tous' ? 'tous' : Math.max(0, Math.min(60, Math.floor(Number(b.addPlans) || 0))));
    afterProfileChange(u);
    return res.json({ ok: true, text: given.length ? `${given.length} plan(s) : ${given.map((k) => GD.bastionPlanName(k)).join(', ')}` : 'aucun plan à donner (tous trouvés)' });
  }
  if (b.addXp !== undefined) {
    const n = Math.floor(Number(b.addXp) || 0);
    if (n <= 0 || n > 10_000_000) return res.status(400).json({ error: 'Quantité d’XP invalide.' });
    game.grantXp(u, n);
  }
  if (b.level !== undefined) { u.level = Math.min(GD.PROGRESSION.MAX_LEVEL, Math.max(1, Math.floor(Number(b.level) || 1))); u.xp = 0; db.syncAttrPoints(u); }
  if (b.resetClass) { u.cls = 'habitant'; u.skills = {}; u.skillLost = 0; }
  if (b.password) {
    if (String(b.password).length < 6) return res.status(400).json({ error: 'Mot de passe : 6 caractères minimum.' });
    u.passHash = await bcrypt.hash(String(b.password), 10);
    db.deleteUserSessions(u.id);
  }
  afterProfileChange(u);
  res.json({ ok: true });
});

app.delete('/api/admin/users/:id', admin, (req, res) => {
  if (req.params.id === req.user.id) return res.status(400).json({ error: 'Impossible de supprimer ton propre compte ici.' });
  game.removeHero(req.params.id);
  db.deleteUser(req.params.id);
  res.json({ ok: true });
});

/* ============================== Fichiers statiques ============================== */
// La page d'administration n'est servie qu'au compte « admin »
app.get(['/admin', '/admin.html'], (req, res) => {
  const u = db.sessionUser(parseCookies(req.headers.cookie).sid);
  if (!isAdmin(u)) return res.redirect('/');
  res.sendFile(path.join(__dirname, '..', 'public', 'admin.html'));
});
app.use('/shared', express.static(path.join(__dirname, '..', 'shared')));
app.use(express.static(path.join(__dirname, '..', 'public'), { extensions: ['html'] }));

/* ============================== Temps réel ============================== */
function isOnline(userId) {
  for (const s of io.sockets.sockets.values()) if (s.data.userId === userId) return true;
  return false;
}

io.on('connection', (socket) => {
  const token = parseCookies(socket.handshake.headers.cookie).sid;
  const u = db.sessionUser(token);
  socket.data.userId = u ? u.id : null;

  // L'écran du stream (OBS) est public, en lecture seule
  socket.on('watch', () => {
    socket.join('stream');
    // le stream affiche aussi les derniers messages de la salle du Conseil
    socket.join('chat');
    socket.emit('chat:hist', chat.history().slice(-GD.CHAT.STREAM));
    socket.emit('roster', game.rosterPayload());
  });

  if (!u) return;
  // anti-triche : un événement de jeu toutes les 250 ms au plus (rafales de 8 tolérées)
  const okRate = () => AC.allow('s:' + socket.id, 4, 8);
  socket.emit('state', game.playerState(u.id));

  socket.on('join', (ack) => {
    if (!okRate()) return;
    const user = db.userById(socket.data.userId);
    if (!user || user.banned) return;
    const h = game.joinUser(user);
    if (typeof ack === 'function') ack(h && !h.error ? { ok: true } : { error: (h && h.error) || 'Impossible de rejoindre.' });
  });
  socket.on('vote', (opt) => { if (okRate()) game.castVote(socket.data.userId, String(opt)); });
  // contrôle manuel du héros (page /stream) : prendre / rendre la main, puis commandes (20 par seconde au plus)
  socket.on('ctl:on', (on, ack) => {
    if (!okRate()) return;
    const err = game.setControl(socket.data.userId, !!on);
    if (!err) socket.data.ctl = !!on;
    if (typeof ack === 'function') ack(err ? { error: err } : { ok: true });
  });
  socket.on('ctl', (input) => { if (socket.data.ctl && AC.allow('c:' + socket.id, 20, 30)) game.controlInput(socket.data.userId, input); });
  socket.on('disconnect', () => { if (socket.data.ctl) game.setControl(socket.data.userId, false); });

  // La salle du Conseil (tchat)
  socket.join('chat');
  socket.emit('chat:hist', chat.history());
  const reply = (ack, v) => { if (typeof ack === 'function') ack(v); };
  socket.on('chat:send', (text, ack) => {
    const user = db.userById(socket.data.userId);
    try {
      if (typeof text !== 'string' || text.length > 2000) throw new ChatError('Message trop long.');
      const m = chat.post(user, text);
      io.to('chat').emit('chat:msg', m);
      reply(ack, { ok: true });
    } catch (e) {
      if (!(e instanceof ChatError)) { console.error('Tchat :', e); return reply(ack, { error: 'Erreur du tchat.' }); }
      reply(ack, { error: e.message });
    }
  });
  // modération (admin) : { id, action: 'del' | 'mute' | 'unmute' }
  socket.on('chat:mod', (b, ack) => {
    const user = db.userById(socket.data.userId);
    if (!isAdmin(user) || !b || typeof b.id !== 'string') return reply(ack, { error: 'Réservé à l’admin.' });
    if (b.action === 'del') {
      if (chat.remove(b.id)) io.to('chat').emit('chat:del', b.id);
      return reply(ack, { ok: true });
    }
    if (b.action === 'mute' || b.action === 'unmute') {
      const target = chat.mute(b.id, b.action === 'mute' ? GD.CHAT.MUTE_HOURS : 0);
      if (!target) return reply(ack, { error: 'Impossible.' });
      if (b.action === 'mute') notify(target.id, `🔇 L’admin t’a réduit au silence dans la salle du Conseil pour ${GD.CHAT.MUTE_HOURS} h.`);
      return reply(ack, { ok: true, pseudo: target.pseudo });
    }
    reply(ack, { error: 'Action inconnue.' });
  });
});

// récompenses de fin de partie : notification au joueur
// Bastion : parties commencées sur l'ancienne carte (plus petite) arrêtées proprement au démarrage
for (const u of db.allUsers()) { const msg = bastion.legacyCheck(u, (pu, xp) => game.grantXp(pu, xp)); if (msg) { PF.pushNotif(u, msg); db.markDirty(); } }
// récompenses restées en attente (serveur arrêté en pleine partie) : versées au redémarrage
for (const u of db.allUsers()) if (u.pending) game.settlePending(u);
game.onPayout = (u, r) => notify(u.id, `🎁 Fin de partie : +${r.xp} XP, +${r.gold} Grêlons, +${r.glacons} glaçon(s)${r.levels ? ` · +${r.levels} niveau(x) !` : ''}`);
// récapitulatif détaillé de fin de partie sur la page joueur
AC.onFlag = (u, f) => { console.warn(`[anti-triche] ${u.pseudo} : ${f.name} — ${f.detail}`); db.markDirty(); };
ach.onUnlock = (u, a) => {
  notify(u.id, `🏅 Succès débloqué : ${a.name} — 🎁 ${GD.achRewardText(a.reward)} à récupérer et titre « ${a.title} » dans l’onglet Succès !`);
  game.pushFeed(`🏅 ${u.pseudo} débloque le succès « ${a.name} » !`);
};
// morts de la défense de tour : un message du jeu dans la salle du Conseil (historique des morts)
game.onHeroDeath = (h, d) => {
  const m = chat.system(`💀 Manche ${d.w} · ${d.n}${d.bot ? ' (bot)' : ''} tombe au combat${d.by ? ` — coup fatal : ${d.by}` : ''}`);
  io.to('chat').emit('chat:msg', m);
};
// garde-robe : boss vaincus (tenues et effets des boss), débloqués tout de suite
game.onBossDefeated = (u, types) => {
  for (const t of types) wardrobe.bossDefeated(u, t);
  wardrobeSync(u);
  db.markDirty();
};
// paris : notifications (cloche + direct) et comptes liés (pas de choix opposés entre comptes de la même connexion)
game.notifyUser = notify;
game.betLinked = linkBlocked;
game.onRunEnd = (userId, r) => {
  PF.logRun(db.userById(userId), game.run || {}, r); // « Mes dernières parties »
  for (const s of io.sockets.sockets.values()) if (s.data.userId === userId) s.emit('runEnd', r);
};
game.start();
const Twitch = require('./twitch');
const twitch = new Twitch(db, game, notify);
twitch.start();
server.listen(config.PORT, () => {
  console.log(`⚔️  Serveur prêt sur http://localhost:${config.PORT}`);
  console.log(`   Joueurs : /   ·   Stream (OBS) : /stream   ·   Admin : /admin`);
});

module.exports = { app, server, game };
