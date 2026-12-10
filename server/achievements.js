'use strict';
/*
 * Succès des joueurs : compteurs (u.ach.c), succès débloqués (u.ach.done : date) et titre équipé (u.title).
 * Les succès sont définis dans shared/constants.js (ACHIEVEMENTS). Certaines statistiques sont des compteurs
 * tenus ici (add / setMax), les autres sont lues directement sur le profil (niveau, glaçons ouverts, familiers…).
 * check() débloque ce qui est atteint et prévient le joueur (onUnlock, branché par server/index.js).
 */
const GD = require('../shared/constants');
const { ACHIEVEMENTS } = GD;
const BY_ID = Object.fromEntries(ACHIEVEMENTS.map((a) => [a.id, a]));
const STATS = [...new Set(ACHIEVEMENTS.map((a) => a.stat))];

class AchError extends Error {}
let onUnlock = null; // (u, succès) : notification au joueur et sur le stream

function ensure(u) {
  u.ach ||= {};
  u.ach.c ||= {};
  u.ach.done ||= {};
  u.ach.got ||= {}; // récompenses récupérées (date)
  return u.ach;
}

// toutes les pièces d'un même set sont portées en même temps
function fullSetNow(u) {
  const count = {};
  for (const uid of Object.values(u.equip || {})) {
    const it = (u.inventory || []).find((x) => x.uid === uid), T = it && GD.TEMPLATES[it.t];
    if (T && T.set) count[T.set] = (count[T.set] || 0) + 1;
  }
  // (les armes du Paysan, seules dans leur set, et les bijoux ne comptent pas)
  return Object.entries(count).some(([sid, n]) => GD.SETS[sid] && !GD.SETS[sid].weaponOnly && !GD.SETS[sid].jewel && n >= GD.setSize(sid)) ? 1 : 0;
}

// valeur actuelle d'une statistique de succès
function value(u, stat) {
  const c = ensure(u).c, st = u.stats || {}, list = (u.pets && u.pets.list) || [], best = (u.mini && u.mini.best) || {};
  switch (stat) {
    case 'games': return st.runs || 0;
    case 'kills': return st.kills || 0;
    case 'bossKills': return st.bossKills || 0;
    case 'deaths': return st.deaths || 0;
    case 'bestWave': return st.bestWave || 0;
    case 'level': return u.level || 1;
    case 'glacons': return u.glaconsOpened || 0;
    case 'mystic': return u.mysticFound ? 1 : 0;
    case 'bestRoom': return Math.max(0, ...Object.values(best));
    case 'best_mine': case 'best_foret': case 'best_champ': return best[stat.slice(5)] || 0;
    case 'pets': return list.length;
    case 'petLevel': return Math.max(0, ...list.map((p) => p.level || 1));
    case 'petRarity': return list.length ? Math.max(...list.map((p) => p.rarity || 0)) : -1;
    case 'twitch': return u.twitchName ? 1 : 0;
    case 'achCount': return Object.keys(ensure(u).done).length;
    case 'weapons': return GD.miniArmory(u.mini || {}).length; // armes d'expédition (de départ, fabriquées, débloquées)
    case 'bastionBest': return Math.max(0, ...Object.values((u.bastion && u.bastion.best) || {}));
    case 'bastionZones': return Object.values((u.bastion && u.bastion.wins) || {}).filter((n) => n > 0).length;
    case 'fullSet': return Math.max(c.fullSet || 0, fullSetNow(u));
    case 'goldMax': return Math.max(c.goldMax || 0, Math.floor(u.gold || 0));
    // collection : pièces différentes trouvées (u.found : modèle → meilleure rareté)
    case 'colTotal': return Object.keys(u.found || {}).filter((k) => GD.TEMPLATES[k] && !GD.TEMPLATES[k].consumable).length;
    // garde-robe : cosmétiques possédés (wr_<source> : ceux d'une source, pour les collections complètes)
    case 'cosmetics': return Object.keys((u.wardrobe && u.wardrobe.own) || {}).filter((id) => GD.WARDROBE.ITEMS[id]).length;
    // combos entre classes différents déjà déclenchés (u.comboSeen : id → 1)
    case 'comboKinds': return Object.keys(u.comboSeen || {}).filter((k) => GD.COMBOS[k]).length;
    default:
      if (stat.startsWith('wr_')) { const src = stat.slice(3); return Object.keys((u.wardrobe && u.wardrobe.own) || {}).filter((id) => GD.WARDROBE.ITEMS[id] && GD.WARDROBE.ITEMS[id].src === src).length; }
      if (stat.startsWith('col_')) { const sid = stat.slice(4); return Object.keys(u.found || {}).filter((k) => GD.TEMPLATES[k] && GD.TEMPLATES[k].set === sid).length; }
      return c[stat] || 0;
  }
}

// compteurs
function add(u, stat, n = 1) {
  if (!u || !(n > 0)) return;
  const c = ensure(u).c;
  c[stat] = (c[stat] || 0) + n;
}
function setMax(u, stat, v) {
  if (!u) return;
  const c = ensure(u).c;
  if (v > (c[stat] || 0)) c[stat] = v;
}

// Débloque les succès atteints ; renvoie les nouveaux (silent : sans notification, pour la migration des comptes)
function check(u, opts = {}) {
  if (!u) return [];
  const A = ensure(u), out = [];
  A.c.goldMax = value(u, 'goldMax'); // records gardés même si la valeur redescend
  A.c.fullSet = value(u, 'fullSet');
  for (let pass = 0; pass < 3; pass++) { // « Débloque N succès » dépend des autres
    let any = false;
    for (const a of ACHIEVEMENTS) {
      if (A.done[a.id] || value(u, a.stat) < a.goal) continue;
      A.done[a.id] = Date.now();
      out.push(a); any = true;
    }
    if (!any) break;
  }
  if (!opts.silent && onUnlock) for (const a of out) onUnlock(u, a);
  return out;
}

// Récompense d'un succès débloqué (Grêlons, glaçons), une seule fois ; ids : un succès ou 'tous'
function claim(u, id) {
  const A = ensure(u);
  const ids = id === 'tous' ? Object.keys(A.done).filter((k) => BY_ID[k] && !A.got[k]) : [id];
  if (!ids.length) throw new AchError('Aucune récompense à récupérer');
  const total = { gold: 0, glacons: 0, egg: 0, petEgg: 0, energy: 0, n: 0 };
  for (const k of ids) {
    const a = BY_ID[k];
    if (!a) throw new AchError('Succès inconnu');
    if (!A.done[k]) throw new AchError('Ce succès n’est pas encore débloqué');
    if (A.got[k]) throw new AchError('Récompense déjà récupérée');
    A.got[k] = Date.now();
    total.gold += a.reward.gold || 0; total.glacons += a.reward.glacons || 0; total.egg += a.reward.egg || 0;
    total.petEgg += a.reward.petEgg || 0; total.energy += a.reward.energy || 0; total.n++;
  }
  u.gold = (u.gold || 0) + total.gold;
  u.glacons = (u.glacons || 0) + total.glacons;
  // œufs mystère : dans les familiers (onglet Expéditions), prêts à éclore (require ici : pets.js utilise ce module)
  for (let i = 0; i < total.egg; i++) require('./pets').addMysteryEgg(u);
  // œufs de familier ordinaires : zone (mini-jeu) au hasard, prêts à éclore
  const zones = Object.keys(GD.MINI.MODES);
  for (let i = 0; i < total.petEgg; i++) require('./pets').addEgg(u, zones[Math.floor(Math.random() * zones.length)], 0, Date.now(), 0);
  // énergie des expéditions : ajoutée même au-delà du maximum (comme le don de l'admin)
  if (total.energy) { const m = require('./mini').ensure(u); m.energy = Math.min(99, m.energy + total.energy); }
  return total;
}

// Titre équipé (id d'un succès débloqué, ou null pour aucun)
function setTitle(u, id) {
  if (!id) { u.title = null; return null; }
  const a = BY_ID[id];
  if (!a) throw new AchError('Titre inconnu');
  if (!ensure(u).done[id]) throw new AchError('Ce titre n’est pas encore débloqué');
  u.title = id;
  return a.title;
}
const titleOf = (u) => (u && u.title && BY_ID[u.title] && u.ach && u.ach.done && u.ach.done[u.title] ? BY_ID[u.title].title : null);

// État envoyé à la page joueur : valeurs des statistiques, succès débloqués, titre équipé
function publicState(u) {
  ensure(u);
  return { v: Object.fromEntries(STATS.map((s) => [s, value(u, s)])), done: u.ach.done, got: u.ach.got, title: titleOf(u) ? u.title : null };
}

module.exports = {
  AchError, ensure, value, add, setMax, check, claim, setTitle, titleOf, publicState, BY_ID,
  set onUnlock(f) { onUnlock = f; }, get onUnlock() { return onUnlock; }
};
