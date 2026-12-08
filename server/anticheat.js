'use strict';
/*
 * Anti-triche. Le serveur a toujours le dernier mot ; ce module l'aide à repérer et à limiter les abus :
 *  - journal d'alertes par joueur (u.cheat : score qui baisse avec le temps + dernières alertes), consultable
 *    et effaçable par l'admin ; au-delà d'un seuil, les mini-jeux sont suspendus jusqu'à décision de l'admin ;
 *  - limitation du débit des requêtes (seaux à jetons) ;
 *  - comptes liés : adresses IP enregistrées seulement sous forme hachée (jamais en clair) ; les transferts
 *    d'objets ou de Grêlons (don, échange, achat) entre comptes d'une même connexion des 30 derniers jours sont
 *    refusés, sauf si l'admin a autorisé ces deux comptes (u.linkOk) ;
 *  - limites de vraisemblance des expéditions (mini-jeux simulés par la page) : dégâts par seconde,
 *    récolte par seconde, soins possibles ; server/mini.js refuse ce qui les dépasse.
 */
const crypto = require('crypto');
const GD = require('../shared/constants');
const { MINI } = GD;

// libellés et poids des alertes
const KINDS = {
  kills: { name: 'Monstres tués trop vite', w: 3 },
  recolte: { name: 'Récolte trop rapide', w: 2 },
  pv: { name: 'PV remontés sans soin', w: 3 },
  // simple indice (un joueur très fort qui pare tout peut y arriver) : trop léger pour suspendre un compte à lui seul
  invulnerable: { name: 'Aucun dégât subi en profondeur (à vérifier)', w: 0.5 },
  compteurs: { name: 'Parades ou roulades impossibles', w: 1 },
  rapport: { name: 'Rapport invalide', w: 1 },
  debit: { name: 'Trop de requêtes', w: 0.5 },
  transfert: { name: 'Transfert entre comptes liés', w: 2 },
  bastion: { name: 'Bastion : action ou vague impossible', w: 0.5 }
};
const DECAY_PER_DAY = 2;   // le score baisse de 2 points par jour sans nouvelle alerte
const SUSPECT = 10;        // affiché « suspect » chez l'admin
const BLOCK = 30;          // mini-jeux suspendus (jusqu'à ce que l'admin efface les alertes)
const SHARED_IP_MAX = 6;   // une adresse partagée par plus de comptes (réseau public, proxy) n'est pas un lien
const LINK_DAYS = 30;      // seule une connexion partagée ces 30 derniers jours lie deux comptes
let onFlag = null;         // (u, alerte) : journal du serveur / admin

function ensure(u) {
  u.cheat ||= { score: 0, at: Date.now(), log: [] };
  return u.cheat;
}
// score actuel (avec la baisse dans le temps)
function score(u, now = Date.now()) {
  const C = ensure(u);
  C.score = Math.max(0, C.score - (Math.max(0, now - (C.at || now)) / 864e5) * DECAY_PER_DAY);
  C.at = now;
  return C.score;
}
// Enregistre une alerte ; les alertes identiques rapprochées (moins de 30 s) ne comptent qu'une fois
function flag(u, kind, detail, now = Date.now()) {
  if (!u) return;
  const C = ensure(u), K = KINDS[kind] || { name: kind, w: 1 };
  score(u, now);
  const last = C.log[C.log.length - 1];
  if (last && last.kind === kind && now - last.t < 30e3) { last.n = (last.n || 1) + 1; last.detail = detail; return; }
  C.score += K.w;
  C.log.push({ t: now, kind, detail: String(detail || '').slice(0, 200) });
  if (C.log.length > 40) C.log.shift();
  if (onFlag) onFlag(u, { kind, name: K.name, detail });
}
const blocked = (u) => !!u && score(u) >= BLOCK;
function clear(u) { u.cheat = { score: 0, at: Date.now(), log: [] }; }

/* ---------------- Limitation du débit (seau à jetons) ---------------- */
const buckets = new Map();
// rate : jetons par seconde ; burst : réserve ; renvoie false si la requête doit être refusée
function allow(key, rate, burst, now = Date.now()) {
  let b = buckets.get(key);
  if (!b) { b = { tok: burst, t: now }; buckets.set(key, b); }
  b.tok = Math.min(burst, b.tok + ((now - b.t) / 1000) * rate);
  b.t = now;
  if (b.tok < 1) return false;
  b.tok -= 1;
  return true;
}
// ménage des seaux inactifs
setInterval(() => { const now = Date.now(); for (const [k, b] of buckets) if (now - b.t > 600e3) buckets.delete(k); }, 300e3).unref();

/* ---------------- Comptes liés (adresses IP hachées) ---------------- */
let salt = null; // sel secret (gardé dans les réglages de la base)
const setSalt = (s) => { salt = s; };
const hashIp = (ip) => crypto.createHash('sha256').update(String(salt || 'tdv') + '|' + String(ip || '')).digest('hex').slice(0, 16);
// note l'adresse (hachée) d'un compte ; renvoie true si l'enregistrement a changé
function seen(u, ip, now = Date.now()) {
  if (!ip) return false;
  const h = hashIp(ip);
  u.iph ||= [];
  const e = u.iph.find((x) => x.h === h);
  if (e) { if (now - e.t < 3600e3) return false; e.t = now; } else u.iph.push({ h, t: now });
  u.iph.sort((a, b) => b.t - a.t);
  u.iph = u.iph.slice(0, 5);
  return true;
}
// comptes qui partagent une adresse avec u, vue des deux côtés ces 30 derniers jours (hors adresses partagées par trop de comptes)
function linked(u, allUsers, now = Date.now()) {
  const fresh = (x) => now - (x.t || 0) <= LINK_DAYS * 864e5;
  const mine = new Set((u.iph || []).filter(fresh).map((x) => x.h));
  if (!mine.size) return [];
  const byHash = {};
  for (const o of allUsers) for (const x of o.iph || []) if (mine.has(x.h) && fresh(x)) (byHash[x.h] ||= []).push(o);
  const out = new Set();
  for (const list of Object.values(byHash)) if (list.length <= SHARED_IP_MAX) for (const o of list) if (o.id !== u.id) out.add(o);
  return [...out];
}
// exception de l'admin : ces deux comptes (même famille, colocataires…) peuvent s'échanger des objets
const linkAllowed = (a, b) => !!(a && b && a.linkOk && a.linkOk[b.id]);
function setLinkAllowed(a, b, on) {
  for (const [x, y] of [[a, b], [b, a]]) {
    x.linkOk ||= {};
    if (on) x.linkOk[y.id] = Date.now(); else delete x.linkOk[y.id];
  }
}
// transfert (don, échange, achat) entre deux comptes liés et non autorisés : refusé (renvoie true)
function transferBlocked(a, b, allUsers, now = Date.now()) {
  if (!a || !b || a.id === b.id || linkAllowed(a, b)) return false;
  return linked(a, allUsers, now).some((o) => o.id === b.id);
}

/* ---------------- Vraisemblance des expéditions ---------------- */
// Limites hautes (généreuses) de ce qu'un héros peut faire en une seconde dans une expédition (R : la salle)
function miniLimits(run, R) {
  const H = MINI.HERO, HV = MINI.HV, W = GD.miniWeapon(run.weapon);
  const fx = {};
  for (const p of run.pets || []) for (const [k, v] of Object.entries(GD.petPower(p.kind, p.rarity))) fx[k] = (fx[k] || 0) + v;
  const base = (run.dmg || MINI.BASE.dmg) * (1 + ((run.buff && run.buff.dmg) || 0) + Math.min(0.3, fx.rally || 0));
  const critMul = 2; // au pire, que des coups critiques
  const markMul = 1 + Math.min(0.5, fx.mark || 0);
  const haste = 1 + (run.haste || 0);
  const atkPerSec = haste / Math.min(W.cd, H.atkCd, H.shotCd);
  // arme : dégâts par coup (au moins ceux de l'épée), brûlure et carreaux qui traversent
  const hit = base * Math.max(1, W.dmg) * critMul * markMul * (1 + (W.burn || 0) + (W.pierce ? 0.5 : 0));
  // coups, compétence de l'arme, familiers (morsure, zone, poison / brûlure), dangers de la zone (arbres, éboulements, pièges, essaims),
  // marge de sécurité ×1,5
  const pets = base * ((fx.bite || 0) / 1.2 + (fx.aoe || 0) / 3 + (fx.poison || 0) + (fx.burn || 0));
  const env = R && (R.rocks || (R.traps || []).length || (R.hives || []).length || R.mode === 'foret') ? base * 2 : 0;
  // compétence de l'arme (E) : ses dégâts au plus sur un même monstre, à chaque recharge (critiques compris)
  const SK = GD.miniSkill(W), skill = (base * critMul * markMul * GD.miniSkillPeak(SK)) / SK.cd;
  const dps = (hit * atkPerSec + skill + pets + env) * 1.5;
  // récolte : coup après coup (récolte rapide), ou un point entier par mini-jeu (×1,5 au mieux, plus avec l'outil de la zone)
  const loot = 1 + Math.min(0.5, fx.loot || 0), sniff = fx.sniff ? 0.5 * (run.pets || []).length : 0;
  const perHit = MINI.HARVEST.perHit * loot * (haste / H.atkCd);
  const capMul = HV.MAX * (1 + HV.TOOL * (run.tool || 0)) * loot;
  const nodeMax = R && R.nodes && R.nodes.length ? Math.max(...R.nodes.map((n) => n.amt)) : 6;
  const perGame = (nodeMax * capMul) / (HV.MIN_TIME[run.mode] || 2);
  const harvestRate = (Math.max(perHit, perGame) + sniff) * 1.5;
  // contact : les monstres et les points de récolte sont loin de l'entrée ; il faut au moins s'approcher ou que le tir arrive
  // (sauf avec une compétence qui traverse la salle d'un coup : ruée de la lance, sauts des dagues)
  return { dps, harvestRate, aoe: 4, contact: SK.fast ? 0 : 0.4 };
}
// Moment le plus tôt (en secondes depuis l'entrée dans la salle) où un renfort numéro j peut exister
function reinfEarliest(room, j, X) {
  if (room.noReinf) return Infinity; // salle d'événement : jamais de renfort
  if (room.boss < 0) return X.reinfAfter(room.room) + Math.floor(j / MINI.REINFORCE.count) * MINI.REINFORCE.every;
  const B = room.mobs[0];
  if (!B || !B.boss || !(B.abil || []).includes('summon')) return Infinity; // élite : jamais de renfort
  return 5 + Math.floor(j / 2) * 10; // invocations du gardien
}

function publicState(u, allUsers) {
  const C = ensure(u);
  return { score: Math.round(score(u) * 10) / 10, log: C.log.slice(-15).reverse(), linked: linked(u, allUsers).map((o) => ({ id: o.id, pseudo: o.pseudo, ok: linkAllowed(u, o) })), level: C.score >= BLOCK ? 'bloque' : C.score >= SUSPECT ? 'suspect' : 'ok' };
}

module.exports = {
  KINDS, SUSPECT, BLOCK, LINK_DAYS, ensure, score, flag, blocked, clear, allow, setSalt, hashIp, seen, linked, linkAllowed, setLinkAllowed, transferBlocked, miniLimits, reinfEarliest, publicState,
  set onFlag(f) { onFlag = f; }
};
