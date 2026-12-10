'use strict';
/*
 * Garde-robe : cosmétiques purement visuels (catalogue : shared/constants.js, WARDROBE).
 * État dans u.wardrobe :
 *   own     { id: date }          cosmétiques possédés (jamais perdus)
 *   eq      { emplacement: id }   portés (tenue, arme, cape, visage, tete, trace, aura, ultime, entree, monture)
 *           + dyeMain / dyeTrim   teintures (couleur principale / bordures de l'armure)
 *   presets [{ name, eq, look }]  styles enregistrés (WARDROBE.PRESETS), apparence comprise
 *   boss    { type: n }           boss de la défense de tour vaincus (en étant dans la partie)
 *   sub     palier d'abonnement Twitch le plus haut (1 à 3 ; tous les cosmétiques des abonnés sont au palier 1)
 * Déblocages : succès (champ ach), boss (boss), abonnement (sub), toutes les autres pièces de l'emplacement
 * (allSlot : la licorne s'obtient avec toutes les autres montures) → sync() ; boutique et saison
 * d'hiver → buy() en Grêlons ; glaçons → glaconDrop() (tirage rare à l'ouverture, côté serveur).
 */
const GD = require('../shared/constants');
const W = GD.WARDROBE;
const IDS = Object.keys(W.ITEMS);
const WEAR = Object.keys(W.SLOTS).filter((k) => k !== 'teinture'); // emplacements portés directement
const DYES = ['dyeMain', 'dyeTrim'];

class WardrobeError extends Error {}

function ensure(u) {
  const w = (u.wardrobe ||= {});
  w.own ||= {};
  w.eq ||= {};
  w.boss ||= {};
  w.sub = Math.max(0, Math.min(3, Number(w.sub) || 0));
  if (!Array.isArray(w.presets)) w.presets = [];
  return w;
}

const owns = (u, id) => !!ensure(u).own[id];

// cosmétique gagné sans achat (succès, boss, abonnement) : remplit-il sa condition ?
function earned(u, it) {
  const w = ensure(u);
  if (it.allSlot && IDS.some((id) => W.ITEMS[id] !== it && W.ITEMS[id].slot === it.slot && !w.own[id])) return false;
  if (it.ach) return !!(u.ach && u.ach.done && u.ach.done[it.ach]);
  if (it.boss) return (w.boss[it.boss] || 0) > 0;
  if (it.sub) return w.sub >= it.sub;
  return !!it.allSlot;
}

// Débloque ce qui est mérité ; renvoie les nouveaux cosmétiques (pour les notifications)
function sync(u) {
  const w = ensure(u), out = [];
  for (let pass = 0, any = true; any && pass < 3; pass++) {
    any = false;
    for (const id of IDS) {
      if (w.own[id] || !earned(u, W.ITEMS[id])) continue;
      w.own[id] = Date.now();
      out.push(id);
      any = true;
    }
  }
  return out;
}

// Boss vaincu en défense de tour (le héros était dans la partie)
function bossDefeated(u, type) {
  if (!u || !GD.MOBS[type]) return;
  const w = ensure(u);
  w.boss[type] = (w.boss[type] || 0) + 1;
}

// Palier d'abonnement Twitch (Prime = 1) : on garde le plus haut
function grantSub(u, tier) {
  const w = ensure(u);
  w.sub = Math.max(w.sub, Math.max(1, Math.min(3, Math.floor(Number(tier) || 1))));
}

// Achat en Grêlons : boutique toute l'année, cosmétiques d'hiver seulement pendant l'hiver
function buy(u, id, now = new Date()) {
  const it = W.ITEMS[id];
  if (!it) throw new WardrobeError('Cosmétique inconnu');
  if (owns(u, id)) throw new WardrobeError('Tu possèdes déjà ce cosmétique');
  if (it.src === 'saison') { if (GD.wardrobeSeason(now) !== 'hiver') throw new WardrobeError('Ce cosmétique d’hiver revient en boutique de décembre à février'); }
  else if (it.src !== 'boutique') throw new WardrobeError('Ce cosmétique ne s’achète pas');
  if (!(it.price > 0) || (u.gold || 0) < it.price) throw new WardrobeError('Pas assez de Grêlons');
  u.gold -= it.price;
  ensure(u).own[id] = Date.now();
  return it;
}

// Porter / retirer : slot = emplacement (ou dyeMain / dyeTrim), id = cosmétique possédé ou null
function equip(u, slot, id) {
  const w = ensure(u);
  const isDye = DYES.includes(slot);
  if (!isDye && !WEAR.includes(slot)) throw new WardrobeError('Emplacement inconnu');
  if (!id) { delete w.eq[slot]; return null; }
  const it = W.ITEMS[id];
  if (!it || it.slot !== (isDye ? 'teinture' : slot)) throw new WardrobeError('Ce cosmétique ne va pas à cet emplacement');
  if (!w.own[id]) throw new WardrobeError('Tu ne possèdes pas ce cosmétique');
  w.eq[slot] = id;
  return it;
}

// Cosmétiques portés (uniquement ceux possédés et à leur place)
function cleanEq(u, eq) {
  const w = ensure(u), out = {};
  for (const [k, id] of Object.entries(eq || {})) {
    const it = W.ITEMS[id];
    if (!it || !w.own[id]) continue;
    if (DYES.includes(k) ? it.slot === 'teinture' : WEAR.includes(k) && it.slot === k) out[k] = id;
  }
  return out;
}

// Styles enregistrés : save / load / rename / delete (i : 0 à PRESETS - 1)
function preset(u, action, i, name) {
  const w = ensure(u);
  i = Math.floor(Number(i));
  if (!(i >= 0 && i < W.PRESETS)) throw new WardrobeError('Emplacement de style invalide');
  const cleanName = (s, def) => String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 24) || def;
  if (action === 'save') {
    w.presets[i] = { name: cleanName(name, (w.presets[i] && w.presets[i].name) || `Style ${i + 1}`), eq: cleanEq(u, w.eq), look: { ...(u.look || {}) } };
    return w.presets[i];
  }
  const p = w.presets[i];
  if (!p) throw new WardrobeError('Aucun style enregistré à cet emplacement');
  if (action === 'load') {
    w.eq = cleanEq(u, p.eq);
    if (p.look) u.look = GD.sanitizeLook({ ...(u.look || {}), ...p.look });
    return p;
  }
  if (action === 'rename') { p.name = cleanName(name, p.name); return p; }
  if (action === 'delete') { w.presets[i] = null; return null; }
  throw new WardrobeError('Action inconnue');
}

// Ouverture d'un glaçon : parfois un cosmétique rare pas encore possédé (rng : hasard du serveur)
function glaconDrop(u, rng = Math.random) {
  if (rng() >= W.GLACON_CHANCE) return null;
  const left = IDS.filter((id) => W.ITEMS[id].src === 'glacon' && !owns(u, id));
  if (!left.length) return null;
  const id = left[Math.floor(rng() * left.length)];
  ensure(u).own[id] = Date.now();
  return id;
}

// Admin (tests) : tous les cosmétiques
function giveAll(u) {
  const w = ensure(u);
  let n = 0;
  for (const id of IDS) if (!w.own[id]) { w.own[id] = Date.now(); n++; }
  return n;
}

// Nombre de cosmétiques possédés (succès), d'une source ou de toutes
function count(u, src) {
  const own = ensure(u).own;
  return Object.keys(own).filter((id) => W.ITEMS[id] && (!src || W.ITEMS[id].src === src)).length;
}

// Cosmétiques portés, en version compacte pour le dessin (stream, expéditions)
const streamCos = (u) => GD.wardrobeCos(cleanEq(u, ensure(u).eq));

// État envoyé à la page joueur
function publicState(u) {
  const w = ensure(u);
  return { own: w.own, eq: cleanEq(u, w.eq), presets: w.presets.slice(0, W.PRESETS), boss: w.boss, sub: w.sub, season: GD.wardrobeSeason() };
}

const itemName = (id) => (W.ITEMS[id] ? W.ITEMS[id].name : id);

module.exports = { WardrobeError, ensure, sync, bossDefeated, grantSub, buy, equip, preset, glaconDrop, giveAll, count, streamCos, publicState, cleanEq, itemName, owns };
