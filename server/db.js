'use strict';
/*
 * Stockage JSON minimaliste (écriture atomique, sauvegarde différée).
 * Suffisant pour quelques milliers de viewers ; remplaçable par une vraie BDD plus tard.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('./config');
const { DEFAULT_AI, PALETTE, emptyAttrs, PROGRESSION, TEMPLATES, SLOTS, GLACONS, CLASSES, SKILLS, sanitizeLook, randomLook, houseSpent, recycleValue, rollAffixes } = require('../shared/constants');

// Anciennes armures (v1) : remboursées en Grêlons
// Parchemin de mémoire retiré (reconversion sans perte de points) : Grêlons rendus pour chaque parchemin (2 glaçons)
const SCROLL_REFUND = 150;
const LEGACY_ITEMS = { head_hood: 30, head_leather: 90, head_iron: 250, head_great: 600, head_rune: 1500, body_leather: 140, body_mail: 380, body_plate: 900, body_rune: 2200 };
// Catalogue v2 (armures achetées à l'unité) : prix recalculés pour le remboursement
function legacyPrice(id) {
  if (LEGACY_ITEMS[id]) return LEGACY_ITEMS[id];
  const TIER = [0, 60, 180, 500, 1400], SW = { head: 1, body: 1.5, legs: 1.15, feet: 0.8 };
  let m = /^weapon_[a-z]+_(\d)$/.exec(id);
  if (m) return Math.round((TIER[m[1]] * 1.3) / 10) * 10;
  m = /^(head|body|legs|feet)_[a-z]+_(\d)$/.exec(id);
  if (m) return Math.round((TIER[m[2]] * SW[m[1]]) / 10) * 10;
  return 0;
}

let data = { users: {}, sessions: {}, settings: {}, market: [], trades: [] };
let dirty = false;

function load() {
  try {
    data = JSON.parse(fs.readFileSync(config.DATA_FILE, 'utf8'));
    data.users ||= {}; data.sessions ||= {}; data.settings ||= {}; data.market ||= []; data.trades ||= []; delete data.balance; // ancien onglet « Équilibrage » supprimé
    for (const u of Object.values(data.users)) migrateUser(u);
    dirty = true; // enregistre les migrations éventuelles
  } catch (e) {
    if (e.code !== 'ENOENT') { console.error('Base illisible :', e.message); process.exit(1); }
  }
}

function saveNow() {
  if (!dirty) return;
  fs.mkdirSync(path.dirname(config.DATA_FILE), { recursive: true });
  const tmp = config.DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, config.DATA_FILE);
  dirty = false;
}
function markDirty() { dirty = true; }
setInterval(saveNow, 5000).unref();
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { saveNow(); process.exit(0); });

function migrateUser(u) {
  u.ai = { ...DEFAULT_AI, ...(u.ai || {}) };
  u.look = sanitizeLook(u.look);
  u.gold ||= 0;
  // v3 : objets uniques (inventaire) + glaçons ; les anciennes armures achetées sont remboursées
  if (u.gearVersion !== 3) {
    for (const id of u.owned || []) u.gold += legacyPrice(id);
    delete u.owned;
    u.inventory = [];
    u.equip = {};
    u.glacons = (u.glacons || 0) + GLACONS.START;
    u.gearVersion = 3;
  }
  u.inventory ||= [];
  // v4 : la classe Paysan (récolte) est supprimée. Ses joueurs reviennent au centre de l'arbre sans aucune perte :
  // points de compétence rendus, Grêlons de l'habitation et objets du set Moisson remboursés.
  if (!u.noPaysanV1) {
    const h = u.house || {};
    const granary = (h.special && h.special.paysan) || 0;
    for (let i = 0; i < granary; i++) u.gold += Math.round(180 * Math.pow(1.7, i)); // ancien « Grenier »
    if (h.special) delete h.special.paysan;
    if (['paysan', 'agriculteur', 'bucheron', 'mineur'].includes(u.cls)) {
      u.gold += houseSpent(u);
      u.house = { hp: 0, heal: 0, special: {} };
      u.cls = 'habitant';
      u.skills = {};
    }
    for (const it of u.inventory) if (/^moisson_/.test(it.t)) u.gold += recycleValue(it.r);
    u.inventory = u.inventory.filter((it) => !/^moisson_/.test(it.t));
    u.noPaysanV1 = true;
  }
  // Reconversion sans perte de points (contre des Grêlons) : les points perdus en reconversion sont rendus et le
  // Parchemin de mémoire, devenu inutile, est retiré (repris contre SCROLL_REFUND Grêlons chacun). Avant le filtre des
  // objets inconnus ci-dessous, qui les supprimerait sans compensation.
  if (!u.respecFreeV1) {
    const lost = u.skillLost || 0, scrolls = u.inventory.filter((it) => it.t === 'memoire').length;
    delete u.skillLost;
    if (scrolls) { u.inventory = u.inventory.filter((it) => it.t !== 'memoire'); u.gold += scrolls * SCROLL_REFUND; }
    if (lost || scrolls) {
      require('./profile').pushNotif(u, `🔄 La reconversion ne fait plus perdre de points de compétence (elle coûte maintenant ${PROGRESSION.RESPEC_COST.toLocaleString('fr-FR')} Grêlons).`
        + (lost ? ` Tes ${lost} point${lost > 1 ? 's' : ''} perdu${lost > 1 ? 's' : ''} te ${lost > 1 ? 'sont rendus' : 'est rendu'}.` : '')
        + (scrolls ? ` Ton${scrolls > 1 ? 's' : ''} ${scrolls} 📜 Parchemin${scrolls > 1 ? 's' : ''} de mémoire ${scrolls > 1 ? 'sont repris' : 'est repris'} contre ${scrolls * SCROLL_REFUND} Grêlons.` : ''));
    }
    u.respecFreeV1 = true;
  }
  if (u.glaconsOpened === undefined) u.glaconsOpened = u.inventory.length;
  u.inventory = u.inventory.filter((it) => TEMPLATES[it.t]);
  u.equip ||= {};
  for (const s of SLOTS) if (u.equip[s] && !u.inventory.some((it) => it.uid === u.equip[s])) delete u.equip[s];
  u.level ||= 1;
  // un compte créé avant ce correctif pouvait avoir un nombre de glaçons invalide (NaN, enregistré comme null) :
  // on lui rend ses glaçons de départ
  if (!Number.isFinite(u.glacons)) u.glacons = u.levelGlacons ? GLACONS.START : 0;
  // le niveau ne donne plus de statistiques : compensation rétroactive d'un glaçon par niveau déjà gagné
  if (!u.levelGlacons) { u.glacons += (u.level - 1) * PROGRESSION.GLACONS_PER_LEVEL; u.levelGlacons = true; }
  // ancien système d'éclats de glace : converti en Grêlons
  if (u.iceShards) { u.gold += Math.round((u.iceShards / 10) * GLACONS.PRICE); delete u.iceShards; }
  if (u.inventory.some((it) => it.r >= 5)) u.mysticFound = true;
  u.stats ||= { kills: 0, runs: 0, bestWave: 0, deaths: 0, bossKills: 0 };
  u.cls ||= 'habitant';
  u.level ||= 1; u.xp ||= 0; u.gold ||= 0;
  syncAttrPoints(u);
  // arbres de compétences : un compte déjà spécialisé reçoit sa branche si ses points le permettent
  u.skills ||= {};
  for (const k of Object.keys(u.skills)) if (!SKILLS[k]) delete u.skills[k]; // compétences disparues : points rendus
  // v3 : vrai arbre (centre, branche de classe, sous-branche). Un Paysan qui a des points dans l'initiation d'une classe
  // (dès le niveau requis) devient cette classe ; ses points dans les autres initiations sont rendus.
  // Une classe de base qui a commencé une sous-branche devient cette spécialisation.
  if (!u.treeV3) {
    const c = CLASSES[u.cls] || CLASSES.habitant;
    if (c.tier === 0) {
      let best = null, br = 0;
      for (const [k, r] of Object.entries(u.skills)) if (SKILLS[k] && SKILLS[k].init && r > br) { br = r; best = SKILLS[k].base; }
      if (best && u.level >= PROGRESSION.CLASS_LEVEL) u.cls = best; else best = null;
      for (const k of Object.keys(u.skills)) if (SKILLS[k] && SKILLS[k].init && SKILLS[k].base !== best) delete u.skills[k];
    }
    if (c.tier === 1) { for (const [k, r] of Object.entries(u.skills)) if (r > 0 && SKILLS[k] && SKILLS[k].spec && SKILLS[k].base === u.cls) { u.cls = SKILLS[k].spec; break; } }
    u.treeV3 = true;
  }
  // v2 : branche de 5 compétences + ultime au niveau ULT_LEVEL ; une spécialisation déjà acquise est conservée si le niveau le permet
  if (!u.skillsV2) {
    const c = CLASSES[u.cls];
    u.skills = {};
    if (c && c.tier === 2) {
      if (u.level >= PROGRESSION.ULT_LEVEL) { for (let i = 1; i <= 5; i++) u.skills[`${u.cls}_${i}`] = 1; u.skills[`${u.cls}_ult`] = 1; }
      else u.cls = c.parent;
    }
    u.skillsV1 = u.skillsV2 = true;
  }
  // expéditions : ressources du compte, améliorations, énergie (3 charges pour commencer)
  if (!u.miniV1) {
    u.mini = { res: { pierre: 0, bois: 0, baies: 0 }, up: {}, best: {}, energy: 3, energyAt: Date.now(), run: null, ...(u.mini || {}) };
    u.miniV1 = true;
  }
  // v2 : « Récolteur aguerri » (payé avec les trois ressources) devient trois améliorations, une par ressource
  if (!u.miniV2) {
    const lvl = (u.mini.up && u.mini.up.harvest) || 0;
    if (lvl) { for (const k of ['pierre', 'bois', 'baies']) u.mini.up['harvest_' + k] = Math.max(u.mini.up['harvest_' + k] || 0, lvl); delete u.mini.up.harvest; }
    if (u.mini.run && u.mini.run.state !== 'over') u.mini.run.mobs = u.mini.run.mobs || [];
    u.miniV2 = true;
  }
  // v3 : expéditions en temps réel — butins des monstres sur le compte ; une expédition au tour par tour en cours
  // est abandonnée (sans perte : son énergie est rendue)
  if (!u.miniV3) {
    u.mini.trophies ||= {};
    if (u.mini.run && u.mini.run.v !== 2) { if (u.mini.run.state !== 'over') u.mini.energy = Math.min(99, (u.mini.energy || 0) + 1); u.mini.run = null; }
    u.miniV3 = true;
  }
  // v4 : armes d'expédition indépendantes de la classe — l'épée pour tous ; l'arc ou le bâton de l'ancienne classe est offert
  // (et équipé) pour que personne ne perde sa façon de jouer
  if (!u.miniV4) {
    u.mini.weapons ||= { have: [], cur: 'epee' };
    const w = require('../shared/expedition').weaponFromClass(u.cls);
    if (w !== 'epee' && !u.mini.weapons.have.includes(w)) { u.mini.weapons.have.push(w); u.mini.weapons.cur = w; }
    u.miniV4 = true;
  }
  // v5 : l'amélioration « Flair » (luck_<zone>, plus de points de récolte) est retirée : ses ressources sont rendues
  if (!u.miniV5) {
    const MODES = { mine: 'pierre', foret: 'bois', champ: 'baies' };
    for (const [mode, res] of Object.entries(MODES)) {
      const lvl = (u.mini.up || {})['luck_' + mode] || 0;
      let back = 0;
      for (let i = 0; i < lvl; i++) back += Math.round(80 * Math.pow(1.6, i)); // ancien coût : 80 × 1,6^niveau
      if (back) u.mini.res[res] = (u.mini.res[res] || 0) + back;
      if (u.mini.up) delete u.mini.up['luck_' + mode];
    }
    u.miniV5 = true;
  }
  // familiers des expéditions (chenil, œufs)
  if (!u.petsV1) { u.pets = { list: [], active: [], main: null, ...(u.pets || {}) }; u.petsV1 = true; }
  // équipement v5 : effets secondaires (tirés pour les objets rares et plus déjà possédés), éclats de glace (forge),
  // tenues enregistrées et collection (modèles déjà trouvés, d'après l'inventaire)
  // guide des débuts : les joueurs déjà avancés ont sans doute personnalisé leur héros
  if (!u.guideV1) { if (u.level > 1) u.guide = { ...(u.guide || {}), look: true }; u.guideV1 = true; }
  // forge ligne par ligne : les anciens niveaux (sur toutes les stats) vont sur la ligne principale de l'objet
  if (!u.gearV6) {
    for (const it of u.inventory) {
      if (!(it.f > 0) || it.fs) continue;
      const t = TEMPLATES[it.t] || {}, stats = ['dmg', 'hp', 'armor', 'speed'].filter((k) => t[k]).sort((a, b) => t[b] - t[a]);
      const line = stats[0] || ((it.a || [])[0] || [])[0];
      if (line) it.fs = { [line]: it.f };
    }
    u.gearV6 = true;
  }
  if (!u.gearV5) {
    for (const it of u.inventory) if (!it.a && TEMPLATES[it.t] && !TEMPLATES[it.t].consumable) it.a = rollAffixes(it.t, it.r, Math.random);
    u.found ||= {};
    for (const it of u.inventory) noteFound(u, it);
    u.gearV5 = true;
  }
  u.shards ||= 0;
  if (!Array.isArray(u.outfits)) u.outfits = [];
  u.found ||= {};
  // succès : ceux déjà mérités (niveau, glaçons ouverts, éliminations…) sont débloqués sans notification
  if (!u.achV1) { const ach = require('./achievements'); ach.ensure(u); ach.check(u, { silent: true }); u.title ||= null; u.achV1 = true; }
  // garde-robe : les boss de la défense de tour déjà dépassés (meilleure manche) comptent comme vaincus
  if (!u.wardrobeV1) {
    const w = require('./wardrobe').ensure(u), best = (u.stats && u.stats.bestWave) || 0;
    for (const [wave, types] of Object.entries(require('../shared/constants').BOSS_WAVES)) if (best >= Number(wave)) for (const t of types) w.boss[t] = Math.max(w.boss[t] || 0, 1);
    u.wardrobeV1 = true;
  }
  // Bastion : méta-progression (Runes). Les joueurs déjà avancés reçoivent les Runes d'une partie jusqu'à leur record dans
  // chaque zone, et la prime de victoire pour leurs autres victoires (5 au plus par zone)
  if (!u.bastionMetaV1) {
    const S = u.bastion;
    if (S && (S.best || S.wins)) {
      const GD = require('../shared/constants'), B = GD.BASTION;
      let n = 0;
      for (const z of Object.keys(B.ZONES)) {
        for (let w = 1; w <= Math.min(60, (S.best || {})[z] || 0); w++) n += GD.bastionRunes(z, w, w > B.WIN_WAVE);
        n += Math.max(0, Math.min(5, ((S.wins || {})[z] || 0) - 1)) * Math.round(B.RUNES.win * (B.RUNES.zone[z] || 1));
      }
      if (n) { S.runes = (S.runes || 0) + n; S.runesTotal = (S.runesTotal || 0) + n; u.ach ||= {}; u.ach.c ||= {}; u.ach.c.bastionRunes = (u.ach.c.bastionRunes || 0) + n; }
    }
    u.bastionMetaV1 = true;
  }
  // Bêta Testeur : la récompense donne maintenant un œuf mystère au lieu d'un œuf ordinaire ; ceux qui l'avaient déjà
  // récupérée reçoivent l'œuf mystère en plus (leur œuf ordinaire, peut-être déjà éclos, n'est pas repris)
  if (!u.betaEggV1) {
    if (u.ach && u.ach.got && u.ach.got.betaTester_1) require('./pets').addMysteryEgg(u);
    u.betaEggV1 = true;
  }
  // Cadeau aux joueurs déjà inscrits (mise à jour des compétences d'armes) : 2 énergies d’expédition, au-delà du maximum.
  // Un nouveau compte naît avec le drapeau (newUser) ; il est gardé à la réinitialisation (KEEP_ON_RESET) : jamais deux fois.
  if (!u.energyGiftV1) {
    const m = require('./mini').ensure(u);
    m.energy = Math.min(99, m.energy + 2);
    require('./profile').pushNotif(u, '🎁 Cadeau : +2 ⚡ énergies d’expédition pour la mise à jour des compétences d’armes !');
    u.energyGiftV1 = true;
  }
  // Correctif : une partie rapide gagnée (35 manches) comptait comme la manche 100 (record, succès des manches 60 et 90,
  // classement). Le record est recalculé, les succès non mérités retirés (récompense reprise si récupérée).
  if (!u.bestWaveFixV1) { fixQuickBestWave(u); u.bestWaveFixV1 = true; }
  return u;
}

// Record de manche faussé par une victoire en partie rapide : seulement les comptes à 100 sans victoire en classique.
// Nouveau record = 35 (la victoire rapide) ou la meilleure partie classique de l'historique (u.runLog).
function fixQuickBestWave(u) {
  const st = u.stats, GD = require('../shared/constants');
  if (!st || st.bestWave !== GD.MODES.classic.waves) return;
  const c = (u.ach && u.ach.c) || {};
  if ((c.wins || 0) > (c.winsQuick || 0)) return; // une victoire en classique : le record est vrai
  let best = (c.winsQuick || 0) > 0 ? GD.MODES.quick.waves : 0;
  for (const r of u.runLog || []) {
    const M = GD.MODES[r.mode] || GD.MODES.classic;
    best = Math.max(best, r.won ? M.waves : Math.max(0, (r.wave || 0) - 1));
  }
  st.bestWave = Math.min(st.bestWave, best);
  // succès qui ne sont plus mérités (manches 60 / 90, puis « Débloque N succès » s'ils tombent sous le seuil)
  const ach = require('./achievements'), A = ach.ensure(u), removed = [];
  for (let pass = 0; pass < 3; pass++) {
    let any = false;
    for (const a of GD.ACHIEVEMENTS) {
      if (!A.done[a.id] || (a.stat !== 'bestWave' && a.stat !== 'achCount') || ach.value(u, a.stat) >= a.goal) continue;
      delete A.done[a.id];
      if (A.got[a.id]) { // récompense déjà récupérée : reprise, sans descendre sous 0
        delete A.got[a.id];
        u.gold = Math.max(0, (u.gold || 0) - (a.reward.gold || 0));
        u.glacons = Math.max(0, (u.glacons || 0) - (a.reward.glacons || 0));
      }
      if (u.title === a.id) u.title = null;
      removed.push(a); any = true;
    }
    if (!any) break;
  }
  if (!removed.length) return;
  // cosmétiques liés à ces succès (Tenue de légende) : retirés, et enlevés s'ils étaient portés
  const W = GD.WARDROBE.ITEMS, ids = new Set(removed.map((a) => a.id)), w = u.wardrobe;
  if (w) {
    for (const [id, it] of Object.entries(W)) {
      if (!it.ach || !ids.has(it.ach)) continue;
      if (w.own) delete w.own[id];
      if (w.eq && w.eq[it.slot] === id) delete w.eq[it.slot];
      for (const p of w.presets || []) if (p && p.eq && p.eq[it.slot] === id) delete p.eq[it.slot];
    }
  }
  require('./profile').pushNotif(u, `🐛 Correctif : une partie rapide gagnée comptait comme la manche 100. Ton record de manche est maintenant ${st.bestWave} ; succès retirés : ${removed.map((a) => a.name).join(', ')}.`);
}

// Équipement porté sous forme { slot: {t, r} }
function gearOf(u) {
  const out = {};
  for (const s of SLOTS) {
    const it = u.equip && u.equip[s] && u.inventory.find((x) => x.uid === u.equip[s]);
    out[s] = it ? { t: it.t, r: it.r, f: it.f || 0, fs: it.fs || {}, a: it.a || [] } : null;
  }
  return out;
}

// Collection : meilleure rareté trouvée pour chaque modèle d'objet
function noteFound(u, it) {
  const t = TEMPLATES[it && it.t];
  if (!t || t.consumable) return;
  u.found ||= {};
  if (!(u.found[it.t] >= it.r)) u.found[it.t] = it.r;
}
// Donne un objet à un joueur (glaçon, fusion, butin de boss, marché, don…) : favori retiré, collection à jour
function giveItem(u, it) {
  const copy = { ...it, at: Date.now() };
  delete copy.fav;
  delete copy.ro; // effets proposés par un réenchantement : seulement pour celui qui l'a payé
  u.inventory.push(copy);
  noteFound(u, copy);
  if (copy.r >= 5) u.mysticFound = true; // la rareté secrète est découverte
  return copy;
}

// Points de stat : 1 par niveau gagné. Recalcule les points libres (et réinitialise si le niveau a baissé).
function syncAttrPoints(u) {
  u.attrs = { ...emptyAttrs(), ...(u.attrs || {}) };
  const total = (u.level - 1) * PROGRESSION.POINTS_PER_LEVEL;
  const spent = Object.values(u.attrs).reduce((a, b) => a + b, 0);
  if (spent > total) { u.attrs = emptyAttrs(); u.attrPoints = total; }
  else u.attrPoints = total - spent;
}

function newUser(pseudo, passHash, role) {
  const id = crypto.randomUUID();
  const rnd = (n) => Math.floor(Math.random() * n);
  const u = migrateUser({
    id, pseudo, pseudoLower: pseudo.toLowerCase(), passHash, role, createdAt: Date.now(), banned: false,
    look: randomLook(), energyGiftV1: true, bestWaveFixV1: true
  });
  data.users[id] = u;
  markDirty();
  return u;
}

/*
 * Réinitialisation d'un compte par l'admin : le compte reste (pseudo, mot de passe, rôle, date de création, apparence,
 * liaison Twitch et palier d'abonnement, anti-triche, sanctions) ; tout le reste repart de zéro, comme un nouveau compte :
 * niveau, classe, Grêlons, glaçons, objets, succès, records et classements, expéditions, Bastion, familiers, garde-robe,
 * quêtes… Ses annonces de la place marchande, ses échanges et ses entrées des défis du jour disparaissent aussi.
 * L'objet est vidé sur place (les autres modules gardent la même référence).
 */
const KEEP_ON_RESET = ['id', 'pseudo', 'pseudoLower', 'passHash', 'role', 'createdAt', 'banned', 'look', 'cheat', 'iph', 'linkOk', 'chatMute', 'energyGiftV1', 'bestWaveFixV1'];
function resetUser(u) {
  const keep = {};
  for (const k of Object.keys(u)) if (KEEP_ON_RESET.includes(k) || k.startsWith('twitch')) keep[k] = u[k];
  const sub = u.wardrobe && u.wardrobe.sub; // abonnement Twitch : ses cosmétiques reviennent tout seuls
  for (const k of Object.keys(u)) delete u[k];
  Object.assign(u, migrateUser(keep));
  if (sub) u.wardrobe = { sub };
  u.resetAt = Date.now(); // la page oublie ce qu'elle retenait (guide replié, tutoriel vu…) : voir forgetAfterReset (player.js)
  const id = u.id;
  data.market = (data.market || []).filter((l) => l.sellerId !== id && l.reservedFor !== id);
  data.trades = (data.trades || []).filter((t) => t.fromId !== id && t.toId !== id);
  if (data.daily) for (const k of ['mini', 'bastion']) if (data.daily[k]) delete data.daily[k][id];
  markDirty();
  return u;
}

const db = {
  load, saveNow, markDirty, newUser, resetUser, syncAttrPoints, gearOf, giveItem, noteFound,
  get data() { return data; },
  userById: (id) => data.users[id] || null,
  userByPseudo: (p) => Object.values(data.users).find((u) => u.pseudoLower === String(p).toLowerCase()) || null,
  allUsers: () => Object.values(data.users),
  deleteUser(id) {
    delete data.users[id];
    data.market = data.market.filter((l) => l.sellerId !== id && l.reservedFor !== id);
    data.trades = data.trades.filter((t) => t.fromId !== id && t.toId !== id);
    for (const [t, s] of Object.entries(data.sessions)) if (s.userId === id) delete data.sessions[t];
    markDirty();
  },
  createSession(userId) {
    const token = crypto.randomBytes(32).toString('hex');
    data.sessions[token] = { userId, expires: Date.now() + config.SESSION_DAYS * 86400e3 };
    markDirty();
    return token;
  },
  sessionUser(token) {
    const s = token && data.sessions[token];
    if (!s) return null;
    if (s.expires < Date.now()) { delete data.sessions[token]; markDirty(); return null; }
    const u = data.users[s.userId];
    return u && !u.banned ? u : null;
  },
  deleteSession(token) { delete data.sessions[token]; markDirty(); },
  deleteUserSessions(userId) {
    for (const [t, s] of Object.entries(data.sessions)) if (s.userId === userId) delete data.sessions[t];
    markDirty();
  }
};
module.exports = db;
