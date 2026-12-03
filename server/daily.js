'use strict';
/*
 * Défis du jour (graine partagée) : chaque jour (heure de Paris), une expédition et une partie de Bastion identiques pour
 * tout le monde (GD.dailyDef : zone, graine, arme / héros imposés, contrainte). Un seul essai par défi et par jour, gratuit.
 *   - les parties elles-mêmes sont jouées dans server/mini.js et server/bastion.js (run.daily = jour du défi) ;
 *   - score : salle atteinte (expédition) ou manche survécue (Bastion), puis monstres vaincus, puis le plus tôt ;
 *     il est enregistré au fil de la partie (record) : le classement du jour ferme à minuit ;
 *   - au changement de jour (close) : podium récompensé (GD.DAILY.PODIUM) — une place n'est récompensée que si elle bat
 *     au moins un autre joueur (score > 0) —, chaque participant est prévenu de son rang, podium gardé dans l'historique.
 * État : db.data.daily = { day, def (défis du jour, figés à la création du jour), mini: { userId: entrée }, bastion: { … } } ;
 *        entrée = { p: pseudo, s, k, t, done } ;
 *        db.data.dailyHist = [{ day, mini: [entrées triées], bastion: […], n: { mini, bastion } }] (les plus récents d'abord).
 */
const GD = require('../shared/constants');
const ach = require('./achievements');
const KINDS = ['mini', 'bastion'];
const NAMES = { mini: 'expédition', bastion: 'Bastion' };

let db = null, notify = null;
function init(database, notifyFn) { db = database; notify = notifyFn || null; }

class DailyError extends Error {}
const fail = (msg) => { throw new DailyError(msg); };
const sortEntries = (list) => list.sort((a, b) => b.s - a.s || b.k - a.k || a.t - b.t);
const ranked = (D, kind) => sortEntries(Object.entries(D[kind] || {}).map(([id, e]) => ({ id, ...e })));
const fmtDay = (day) => { const [, m, d] = day.split('-'); return `${d}/${m}`; };

// État du jour (créé ou renouvelé au changement de jour : le jour précédent est clos)
function data(now = Date.now()) {
  if (!db) return null;
  const day = GD.parisDay(now);
  let D = db.data.daily;
  if (!D || D.day !== day) {
    if (D && D.day) close(D);
    D = db.data.daily = { day, def: GD.dailyDef(day), mini: {}, bastion: {} };
    db.markDirty();
  }
  if (!D.def) { D.def = GD.dailyDef(day); db.markDirty(); } // jour commencé avant ce champ
  return D;
}

// Clôture d'un jour : podium, notifications, historique
function close(D) {
  const hist = { day: D.day, n: {} };
  for (const kind of KINDS) {
    const list = ranked(D, kind), real = list.filter((e) => e.s > 0).length;
    hist[kind] = list.slice(0, GD.DAILY.BOARD).map(({ p, s, k }) => ({ p, s, k }));
    hist.n[kind] = list.length;
    list.forEach((e, i) => {
      const u = db.userById(e.id);
      if (!u) return;
      const R = i < GD.DAILY.PODIUM.length && e.s > 0 && real >= i + 2 ? GD.DAILY.PODIUM[i] : null;
      if (R) {
        u.gold = (u.gold || 0) + (R.gold || 0);
        u.glacons = (u.glacons || 0) + (R.glacons || 0);
        ach.add(u, 'dailyTop');
        if (i === 0) ach.add(u, 'dailyWins');
      }
      const what = kind === 'mini' ? `salle ${e.s}` : `manche ${e.s}`;
      if (notify) notify(u.id, `📅 Défi du jour (${NAMES[kind]}) du ${fmtDay(D.day)} : ${i + 1}${i ? 'e' : 'er'} sur ${list.length} (${what})${R ? ` 🏆 +${GD.achRewardText(R)} !` : '.'}`);
    });
  }
  db.data.dailyHist = [hist, ...(db.data.dailyHist || [])].slice(0, GD.DAILY.HIST);
}

// Début d'un défi : un seul essai par jour ; renvoie la définition du défi du jour
function begin(u, kind, now = Date.now()) {
  const D = data(now);
  if (!D) fail('Défis indisponibles');
  if (!KINDS.includes(kind)) fail('Défi inconnu');
  if (D[kind][u.id]) fail(`Tu as déjà joué le défi ${kind === 'mini' ? 'd’expédition' : 'du Bastion'} aujourd’hui : reviens demain !`);
  return D.def;
}
// Le défi a vraiment commencé (après les vérifications de mini.js / bastion.js) : l'essai est compté
function started(u, kind, day, now = Date.now()) {
  const D = data(now);
  if (!D || D.day !== day) return;
  D[kind][u.id] = { p: u.pseudo, s: 0, k: 0, t: now, done: false };
}
// Progression d'une partie de défi (score s, monstres k) ; done : partie terminée (compte pour les quêtes et les succès)
function record(u, kind, day, s, k, done, now = Date.now()) {
  if (done) ach.add(u, 'dailyPlayed');
  const D = data(now);
  if (!D || D.day !== day) return; // jour clos : le classement est figé
  const e = D[kind][u.id];
  if (!e) return;
  e.p = u.pseudo;
  if (s > e.s || (s === e.s && k > e.k)) { e.s = s; e.k = k; e.t = now; }
  if (done) e.done = true;
}

// Classement du jour d'un défi (et le rang du joueur)
function board(kind, userId, now = Date.now()) {
  const D = data(now), list = D ? ranked(D, kind) : [];
  const me = list.findIndex((e) => e.id === userId);
  return { n: list.length, top: list.slice(0, GD.DAILY.BOARD).map(({ id, p, s, k, done }) => ({ p, s, k, done, me: id === userId })), me: me >= 0 ? { rank: me + 1, ...list[me], id: undefined } : null };
}

function publicState(u, now = Date.now()) {
  const D = data(now);
  if (!D) return null;
  return {
    day: D.day, resetIn: GD.msToParisMidnight(now), def: D.def,
    played: Object.fromEntries(KINDS.map((k) => [k, !!D[k][u.id]])),
    // défi commencé et pas fini (à reprendre dans son onglet)
    running: { mini: !!(u.mini && u.mini.run && u.mini.run.daily && u.mini.run.state !== 'over'), bastion: !!(u.bastion && u.bastion.run && u.bastion.run.daily && !u.bastion.run.over) },
    boards: Object.fromEntries(KINDS.map((k) => [k, board(k, u.id, now)])),
    last: (db.data.dailyHist || [])[0] || null
  };
}

module.exports = { DailyError, init, data, close, begin, started, record, board, publicState, KINDS };
