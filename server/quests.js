'use strict';
/*
 * Quêtes du jour et de la semaine (onglet 📅 Du jour) : chaque jour (heure de Paris), 3 quêtes tirées pour chaque joueur
 * (une par catégorie de GD.QUESTS.CATS) et, chaque semaine (lundi), une quête plus longue.
 *   - progression : hausse d'un compteur de succès (achievements.value) depuis l'attribution de la quête (base) ;
 *   - récompense à récupérer (claim) ; les 3 quêtes du jour récupérées donnent un bonus ;
 *   - une quête pas finie peut être changée GD.QUESTS.REROLL fois par jour (même catégorie, une autre quête) ;
 *   - au changement de jour / de semaine, les quêtes finies mais pas récupérées le sont automatiquement (notification).
 * État : u.quests = { day, list: [{ id, base, got }], rr (changements faits), all (bonus versé), week, wk: { id, base, got } }.
 */
const GD = require('../shared/constants');
const ach = require('./achievements');
const Q = GD.QUESTS;

class QuestError extends Error {}
const fail = (msg) => { throw new QuestError(msg); };
let onAuto = null; // (u, texte) : récompenses versées automatiquement au changement de jour (notification)

const progress = (u, q) => { const d = GD.questDef(q.id); return d ? Math.max(0, Math.min(d.n, ach.value(u, d.stat) - q.base)) : 0; };
const complete = (u, q) => { const d = GD.questDef(q.id); return !!d && progress(u, q) >= d.n; };
const fresh = (u, id) => ({ id, base: ach.value(u, GD.questDef(id).stat), got: 0 });

// tirage du jour : une quête par catégorie, propre au joueur et au jour (déterministe)
function drawDay(u, day) {
  const rnd = GD.seededRand(`quetes:${u.id}:${day}`);
  return Object.keys(Q.CATS).map((cat) => { const pool = Q.DAY.filter((d) => d.cat === cat); return fresh(u, pool[Math.floor(rnd() * pool.length)].id); });
}
function drawWeek(u, week) {
  const rnd = GD.seededRand(`semaine:${u.id}:${week}`);
  return fresh(u, Q.WEEK[Math.floor(rnd() * Q.WEEK.length)].id);
}

// verse une récompense { gold, glacons }
function pay(u, R, into) {
  u.gold = (u.gold || 0) + (R.gold || 0);
  u.glacons = (u.glacons || 0) + (R.glacons || 0);
  if (into) { into.gold += R.gold || 0; into.glacons += R.glacons || 0; }
}
function claimDay(u, S, q, into) {
  q.got = Date.now();
  pay(u, Q.REWARD.day, into);
  ach.add(u, 'quests');
  if (!S.all && S.list.every((x) => x.got)) { S.all = Date.now(); pay(u, Q.REWARD.all, into); into.bonus = true; }
}
function claimWeek(u, S, into) {
  S.wk.got = Date.now();
  pay(u, Q.REWARD.week, into);
  ach.add(u, 'questsWeek');
}

// Quêtes à jour (nouveau jour / nouvelle semaine : quêtes finies récupérées automatiquement, puis nouveau tirage)
function ensure(u, now = Date.now()) {
  u.quests ||= {};
  const S = u.quests, day = GD.parisDay(now), week = GD.parisWeek(now);
  const auto = { gold: 0, glacons: 0, n: 0 };
  if (S.day !== day) {
    for (const q of S.list || []) if (!q.got && complete(u, q)) { claimDay(u, S, q, auto); auto.n++; }
    S.day = day; S.list = drawDay(u, day); S.rr = 0; S.all = 0;
  }
  // quête du jour retirée du jeu (ex. les paris) : remplacée par une autre de la catégorie manquante (récupérée si elle l'était)
  if (Array.isArray(S.list) && S.list.some((q) => !GD.questDef(q.id))) {
    const rnd = GD.seededRand(`quetes-remplace:${u.id}:${day}`);
    S.list = S.list.map((q) => {
      if (GD.questDef(q.id)) return q;
      const used = S.list.map((x) => GD.questDef(x.id)).filter(Boolean).map((d) => d.cat);
      const cat = Object.keys(Q.CATS).find((c) => !used.includes(c)) || Object.keys(Q.CATS)[0];
      const pool = Q.DAY.filter((d) => d.cat === cat && !S.list.some((x) => x.id === d.id));
      const list = pool.length ? pool : Q.DAY.filter((d) => !S.list.some((x) => x.id === d.id));
      const id = list[Math.floor(rnd() * list.length)].id;
      return { ...fresh(u, id), got: q.got || 0 };
    });
  }
  if (S.week !== week) {
    if (S.wk && !S.wk.got && complete(u, S.wk)) { claimWeek(u, S, auto); auto.n++; }
    S.week = week; S.wk = drawWeek(u, week);
  }
  if (auto.n && onAuto) onAuto(u, `📅 ${auto.n} quête${auto.n > 1 ? 's' : ''} terminée${auto.n > 1 ? 's' : ''} récupérée${auto.n > 1 ? 's' : ''} automatiquement : +${GD.achRewardText(auto)}.`);
  return S;
}

// Récupérer : index d'une quête du jour (0-2), 'week', ou 'tous'
function claim(u, which, now = Date.now()) {
  const S = ensure(u, now), out = { gold: 0, glacons: 0, n: 0, bonus: false };
  const todo = which === 'tous' ? [...S.list.map((q, i) => i), 'week'] : [which];
  for (const w of todo) {
    if (w === 'week') {
      if (S.wk.got || !complete(u, S.wk)) { if (which === 'tous') continue; fail(S.wk.got ? 'Récompense déjà récupérée' : 'Quête de la semaine pas encore finie'); }
      claimWeek(u, S, out); out.n++;
      continue;
    }
    const q = S.list[w];
    if (!q) fail('Quête inconnue');
    if (q.got || !complete(u, q)) { if (which === 'tous') continue; fail(q.got ? 'Récompense déjà récupérée' : 'Quête pas encore finie'); }
    claimDay(u, S, q, out); out.n++;
  }
  if (!out.n) fail('Aucune quête à récupérer');
  return out;
}

// Changer une quête du jour pas finie (une autre quête de la même catégorie)
function reroll(u, i, now = Date.now()) {
  const S = ensure(u, now), q = S.list[i];
  if (!q) fail('Quête inconnue');
  if ((S.rr || 0) >= Q.REROLL) fail('Tu as déjà changé une quête aujourd’hui');
  if (q.got || complete(u, q)) fail('Cette quête est finie : récupère sa récompense');
  const cat = GD.questDef(q.id).cat, taken = S.list.map((x) => x.id);
  const pool = Q.DAY.filter((d) => d.cat === cat && !taken.includes(d.id));
  if (!pool.length) fail('Aucune autre quête dans cette catégorie');
  S.list[i] = fresh(u, pool[Math.floor(Math.random() * pool.length)].id);
  S.rr = (S.rr || 0) + 1;
  return S.list[i];
}

const view = (u, q) => { const d = GD.questDef(q.id); return { id: q.id, cat: d.cat || null, icon: d.icon, label: d.label(d.n), n: d.n, p: progress(u, q), got: q.got || 0 }; };
function publicState(u, now = Date.now()) {
  const S = ensure(u, now);
  return {
    day: S.day, week: S.week, resetIn: GD.msToParisMidnight(now), weekIn: GD.msToParisMonday(now),
    list: S.list.map((q) => view(u, q)), wk: view(u, S.wk), rr: Math.max(0, Q.REROLL - (S.rr || 0)), all: S.all || 0
  };
}
// quêtes finies à récupérer (pastille de l'onglet)
function ready(u, now = Date.now()) {
  const S = ensure(u, now);
  return S.list.filter((q) => !q.got && complete(u, q)).length + (S.wk && !S.wk.got && complete(u, S.wk) ? 1 : 0);
}

module.exports = { QuestError, ensure, claim, reroll, publicState, ready, progress, set onAuto(f) { onAuto = f; } };
