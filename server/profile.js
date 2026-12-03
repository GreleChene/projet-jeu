'use strict';
/*
 * Confort du joueur : notifications gardées (même hors ligne), historique des parties de défense de tour,
 * guide des débuts (étapes à cocher + récompense). Tout est stocké sur le profil (u.notifs, u.runLog, u.guide).
 */
const GD = require('../shared/constants');
const ach = require('./achievements');

const NOTIFS_KEEP = 40, RUNS_KEEP = 20;

// notification : gardée pour la cloche 🔔 (les plus récentes d'abord à l'affichage)
function pushNotif(u, text) {
  if (!u) return;
  u.notifs ||= [];
  u.notifs.push({ t: Date.now(), m: String(text).slice(0, 300) });
  if (u.notifs.length > NOTIFS_KEEP) u.notifs.splice(0, u.notifs.length - NOTIFS_KEEP);
}
function markSeen(u) { u.notifSeen = Date.now(); }

// fin d'une partie de défense de tour : une ligne d'historique
function logRun(u, run, r) {
  if (!u) return;
  u.runLog ||= [];
  u.runLog.push({
    t: Date.now(), mode: run.mode || 'classic', diff: run.difficulty || 'normal', won: !!r.won, wave: r.wave || 0,
    kills: r.kills || 0, xp: r.xp || 0, gold: r.gold || 0, glacons: r.glacons || 0, levels: r.levels || 0,
    items: (r.items || []).slice(0, 6).map((x) => ({ t: x.t, r: x.r })),
    ...(GD.isTwist(run.twist) ? { tw: run.twist } : {}) // modificateur de partie
  });
  if (u.runLog.length > RUNS_KEEP) u.runLog.splice(0, u.runLog.length - RUNS_KEEP);
}

// guide des débuts : étapes vérifiées sur le profil
const GUIDE_CHECK = {
  look: (u) => !!(u.guide && u.guide.look),
  glacon: (u) => (u.glaconsOpened || 0) > 0,
  equip: (u) => Object.values(u.equip || {}).some(Boolean),
  battle: (u) => ((u.stats && u.stats.runs) || 0) > 0,
  classe: (u) => u.cls !== 'habitant',
  mini: (u) => ach.value(u, 'expeditions') > 0
};
function guideState(u) {
  const steps = GD.GUIDE.STEPS.map((s) => ({ id: s.id, done: !!(GUIDE_CHECK[s.id] && GUIDE_CHECK[s.id](u)) }));
  return { steps, claimed: !!(u.guide && u.guide.claimed), ready: steps.every((s) => s.done) };
}
function guideClaim(u) {
  const g = guideState(u);
  if (g.claimed) return { error: 'Récompense déjà récupérée.' };
  if (!g.ready) return { error: 'Termine d’abord toutes les étapes du guide.' };
  u.guide = { ...(u.guide || {}), claimed: Date.now() };
  u.gold = (u.gold || 0) + GD.GUIDE.REWARD.gold;
  u.glacons = (u.glacons || 0) + GD.GUIDE.REWARD.glacons;
  return { ok: true };
}

module.exports = { pushNotif, markSeen, logRun, guideState, guideClaim, NOTIFS_KEEP, RUNS_KEEP };
