'use strict';
/*
 * Fiche publique d'un joueur (un clic sur un pseudo dans les classements, la salle du Conseil, les défis du jour) :
 * apparence (héros, équipement porté, cosmétiques), records, succès rares et familier.
 * Seulement des informations déjà visibles ailleurs (stream, classements) : ni Grêlons, ni inventaire, ni compte Twitch.
 */
const GD = require('../shared/constants');
const ach = require('./achievements');

const RARE_N = 6; // succès rares affichés
const CACHE_MS = 60e3; // rareté des succès recalculée au plus une fois par minute
let cache = null; // { at, n, has: { id du succès : nombre de joueurs qui l'ont } }

// part des joueurs qui ont débloqué chaque succès
function achRarity(users, now = Date.now()) {
  if (cache && now - cache.at < CACHE_MS && cache.n === users.length) return cache;
  const has = {};
  for (const u of users) for (const id of Object.keys((u.ach && u.ach.done) || {})) has[id] = (has[id] || 0) + 1;
  cache = { at: now, n: users.length, has };
  return cache;
}
const resetCache = () => { cache = null; };

// équipement porté, pour le dessin du héros (modèle et rareté seulement)
function gearOf(u) {
  const out = {};
  for (const s of GD.SLOTS) {
    const uid = u.equip && u.equip[s];
    const it = uid && (u.inventory || []).find((x) => x.uid === uid);
    out[s] = it ? { t: it.t, r: it.r || 0, f: it.f || 0 } : null;
  }
  return out;
}

// familier montré : le familier principal du stream, sinon le plus rare (puis le plus haut niveau)
function petOf(u) {
  const P = u.pets;
  if (!P || !Array.isArray(P.list) || !P.list.length) return null;
  const p = P.list.find((x) => x.id === P.main) || P.list.slice().sort((a, b) => (b.rarity || 0) - (a.rarity || 0) || (b.level || 1) - (a.level || 1))[0];
  return { kind: p.kind, name: GD.petName(p.kind), rarity: p.rarity || 0, level: p.level || 1, stage: GD.petStage(p.level || 1), main: p.id === P.main, count: P.list.length };
}

// succès les plus rares du joueur (les succès secrets restent secrets)
function rareAchievements(u, users, now) {
  const done = (u.ach && u.ach.done) || {};
  const R = achRarity(users, now), n = Math.max(1, R.n);
  return GD.ACHIEVEMENTS.filter((a) => done[a.id] && !a.hidden)
    .map((a) => ({ id: a.id, icon: a.icon, name: a.name, title: a.title, desc: a.desc, pct: Math.round((1000 * (R.has[a.id] || 1)) / n) / 10, at: done[a.id] }))
    .sort((a, b) => a.pct - b.pct || b.at - a.at)
    .slice(0, RARE_N);
}

/*
 * Fiche publique. users : les joueurs pris en compte pour la rareté des succès (non bannis) ;
 * opts : { inRun, admin } (héros en bataille, compte admin).
 */
function profile(u, users, opts = {}, now = Date.now()) {
  const st = u.stats || {}, mb = (u.mini && u.mini.best) || {}, bs = u.bastion || {};
  const eq = (u.wardrobe && u.wardrobe.eq) || {};
  const C = GD.CLASSES[u.cls] || GD.CLASSES.habitant;
  return {
    pseudo: u.pseudo, title: ach.titleOf(u), cls: u.cls, level: u.level || 1, since: u.createdAt || null,
    inRun: !!opts.inRun, admin: !!opts.admin,
    look: u.look, gear: gearOf(u), cos: GD.wardrobeCos(eq),
    mounted: !!(C.mount && GD.ultUnlocked(u.skills || {}, u.cls)),
    // cosmétiques portés : [emplacement, identifiant]
    worn: Object.keys(GD.WARDROBE.SLOTS).filter((k) => k !== 'teinture').map((k) => [k, eq[k]]).filter(([k, id]) => id && GD.WARDROBE.ITEMS[id] && GD.WARDROBE.ITEMS[id].slot === k)
      .concat(['dyeMain', 'dyeTrim'].map((k) => ['teinture', eq[k]]).filter(([, id]) => id && GD.WARDROBE.ITEMS[id] && GD.WARDROBE.ITEMS[id].slot === 'teinture')),
    records: {
      tour: { bestWave: st.bestWave || 0, runs: st.runs || 0, wins: ach.value(u, 'wins'), kills: st.kills || 0, bossKills: st.bossKills || 0, combos: ach.value(u, 'combos'), dodges: ach.value(u, 'dodges') },
      mini: Object.fromEntries(Object.keys(GD.MINI.MODES).map((k) => [k, mb[k] || 0])),
      expeditions: ach.value(u, 'expeditions'),
      bastion: Object.fromEntries(Object.keys(GD.BASTION.ZONES).map((k) => [k, (bs.best && bs.best[k]) || 0])),
      bastionWins: Object.values(bs.wins || {}).reduce((s, v) => s + (v || 0), 0),
      achDone: ach.value(u, 'achCount'), achTotal: GD.ACHIEVEMENTS.filter((a) => !a.legacy || ((u.ach && u.ach.done) || {})[a.id]).length,
      cosmetics: ach.value(u, 'cosmetics'), collection: ach.value(u, 'colTotal'), collectionTotal: GD.COLLECTION_SIZE
    },
    rare: rareAchievements(u, users, now),
    pet: petOf(u)
  };
}

module.exports = { profile, achRarity, rareAchievements, petOf, resetCache, RARE_N };
